// Peanut Clack — 花生版键鼠同步桌宠 (macOS)
// 复刻 github.com/Chingyim/Clack-Clack 的行为：你敲键盘它也敲键盘，
// 只有花生一只狗陪班。原仓库没有源码，本实现是按行为从头写的。
//
// 隐私承诺（重要）：
// 全局输入监听只把「键码数字 + 显示用的键名标签」（例如 A / Space / ⌘）
// 发给渲染进程，用来驱动动画和浮出键名。绝不保存按键历史，
// 绝不读取剪贴板或输入法文字，绝不上传任何输入内容。
// 隐私模式下连键名标签也不显示。

const { app, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, ipcMain, screen, shell, globalShortcut, dialog, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const dns = require('dns');
const net = require('net');
const os = require('os');
const { execFile } = require('child_process');
const CONSOLE_STYLES = require('./renderer/console-styles.js');
const { SOUND_PACKS, validSoundPack } = require('./renderer/sound-packs.js');
const { scanAllAI } = require('./ai-radar.js');
const { quotaWatchNeeded } = require('./quota-watch.js');
const { createPetDay } = require('./pet-day.js');
const { createSentinel } = require('./ai-sentinel.js');
const { registerTranslation, openTranslation, resultPointerMove, resultPointerDown } = require('./translation.js');
const { createWalkController, MENU_LABEL: WALK_MENU_LABEL, WALK_NOW_LABEL, WALK_NOW_REFUSED } = require('./walk-controller.js');

function validConsoleStyle(id) {
  return CONSOLE_STYLES.some((s) => s.id === id) ? id : 'spaceship';
}

const PET_WIDTH = 460;
const PET_HEIGHT = 560; // 镂空抠图版：狗站在控制台图片上，窗口本身透明

// 原生 PeanutPet 按需拉起模式：只开设置/翻译窗，不开桌宠窗，关窗即退出释放（M3 冷热分离）
const ONLY_MODE = process.argv.includes('--only-settings') ? 'settings'
  : process.argv.includes('--only-translate') ? 'translate'
  : null;

const DEFAULT_SETTINGS = {
  guideSeen: false,
  size: 1.0,              // 0.5 - 1.5
  showKeyNames: true,
  showQuota: true,        // 直读本机 onWatch 与 MiMo 数据库显示 AI 能量环
  clickThrough: true,     // 透明空白区域鼠标穿透，不挡底层窗口点击
  trashDropEnabled: true, // 拖文件给花生，确认后放入系统废纸篓
  breakReminder: true,    // 连续活跃 45 分钟后花生打哈欠提醒喝水休息
  autoLaunch: false,      // 开机自动启动
  typingSound: true,
  aiSentinel: true,
  petClock: true,
  typingSoundPack: 'synth', // 键盘音效 id，见 renderer/sound-packs.js
  privacyMode: false,
  paused: false,
  walkEnabled: true,       // 闲置几分钟让花生沿屏幕底边出去溜达（施工单 02）
  consoleStyle: 'spaceship', // 控制台款式 id，见 renderer/console-styles.js
  hiddenProviders: [],       // 用户手动关闭的能量环 id
  pinnedProviders: [],       // 用户手动开启的近期未活跃能量环 id
  windowX: null,
  windowY: null,
  askNetRepair: true,       // 断网时花生主动问要不要修网络（只在 Windows 上生效）
};

let petWindow = null;
let settingsWindow = null;
let guideWindow = null;
let receiptWindow = null;
let trashWindow = null;
let pendingTrash = null;
let petDay;
let petHiding = false;
let outsidePointerDown = false;
let interceptingExternalDrag = false;
let petHideTimer;
let petVisibilityId = 0;
let treatBusyUntil = 0;
const shortcutHint = process.platform === 'darwin' ? '⌘⇧H' : 'Ctrl+Shift+H';
let quotaPopupWindow = null;
let quotaPopupProviderId = null;
let tray = null;
let walk = null; // 散步控制器（施工单 02）
let settings = { ...DEFAULT_SETTINGS };
let hookStatus = 'unavailable'; // ready | unavailable
let hook = null; // uiohook-napi module, if loaded
let hookListenersAttached = false; // 监听回调只挂一次，避免重检查时重复触发

function hookStatusPayload() {
  return { status: hookStatus, platform: process.platform };
}

function pushHookStatus() {
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('hook-status', hookStatusPayload());
  }
}

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    const saved = JSON.parse(raw);
    // Profiles from before the guide already belong to returning users.
    settings = { ...DEFAULT_SETTINGS, ...saved, guideSeen: saved?.guideSeen !== false };
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
  // 旧版设置里残留的换狗字段（dog / handoverAnim / confrontationSound）直接清掉。
  delete settings.dog;
  delete settings.handoverAnim;
  delete settings.confrontationSound;
  // 款式 id 不在款式表里（旧版/手改的设置）→ 回默认款，不让它指向不存在的图。
  settings.consoleStyle = validConsoleStyle(settings.consoleStyle);
  settings.typingSoundPack = validSoundPack(settings.typingSoundPack);
  return settings;
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) {
    console.error('保存设置失败:', err.message);
  }
}

function broadcastSettings() {
  const payload = { ...settings };
  if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send('settings', payload);
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('settings', payload);
}

function defaultPetPosition() {
  const primary = screen.getPrimaryDisplay();
  const { width, height } = primary.workAreaSize;
  const { x, y } = primary.workArea;
  const w = Math.round(PET_WIDTH * (settings.size || 1));
  const h = Math.round(PET_HEIGHT * (settings.size || 1));
  return {
    x: x + width - w - 24,
    y: y + height - h - 24,
  };
}

// 多屏保护：如果上次保存的坐标已不在任何活跃显示器内（例如拔掉了外接屏），自动回主屏右下角。
function resolveSafePosition(w, h) {
  if (settings.windowX == null || settings.windowY == null) return defaultPetPosition();
  const rect = { x: settings.windowX, y: settings.windowY, width: w, height: h };
  const displays = screen.getAllDisplays();
  const visible = displays.some((d) => {
    const wa = d.workArea;
    const overlapX = Math.min(rect.x + rect.width, wa.x + wa.width) - Math.max(rect.x, wa.x);
    const overlapY = Math.min(rect.y + rect.height, wa.y + wa.height) - Math.max(rect.y, wa.y);
    return overlapX >= 80 && overlapY >= 80;
  });
  return visible ? { x: settings.windowX, y: settings.windowY } : defaultPetPosition();
}

// 边缘吸附：拖动结束后如果离屏幕边 <= 24px，轻轻吸到边上对齐。
function snapWindowToEdge(win) {
  if (!win || win.isDestroyed()) return;
  const bounds = win.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const wa = display.workArea;
  const SNAP = 24;
  let nx = bounds.x;
  let ny = bounds.y;
  if (Math.abs(nx - wa.x) <= SNAP) nx = wa.x;
  else if (Math.abs((nx + bounds.width) - (wa.x + wa.width)) <= SNAP) nx = wa.x + wa.width - bounds.width;
  if (Math.abs(ny - wa.y) <= SNAP) ny = wa.y;
  else if (Math.abs((ny + bounds.height) - (wa.y + wa.height)) <= SNAP) ny = wa.y + wa.height - bounds.height;
  if (nx !== bounds.x || ny !== bounds.y) {
    win.setPosition(Math.round(nx), Math.round(ny));
  }
}

function applyAutoLaunch() {
  try {
    app.setLoginItemSettings({ openAtLogin: !!settings.autoLaunch, openAsHidden: false });
  } catch (err) {
    console.error('设置开机自启失败:', err.message);
  }
}

function createPetWindow() {
  const winW = Math.round(PET_WIDTH * (settings.size || 1));
  const winH = Math.round(PET_HEIGHT * (settings.size || 1));
  const pos = resolveSafePosition(winW, winH);

  petWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x: pos.x,
    y: pos.y,
    frame: false,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: false, // 在 Dock 中显示
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // macOS 的 screen-saver 层级高于拖放层，会使访达拖放落到花生身后。
  // floating 仍保持置顶，同时允许系统把文件交给花生。
  petWindow.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver');
  petWindow.setVisibleOnAllWorkspaces(true, { visibleOnAllWorkspaces: true });

  petWindow.webContents.on('context-menu', () => buildTrayMenu().popup({ window: petWindow }));
  petWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  petWindow.once('ready-to-show', () => { petWindow?.showInactive(); refreshTray(); });

  petWindow.webContents.on('did-finish-load', () => {
    petWindow.webContents.send('settings', { ...settings });
    petWindow.webContents.send('hook-status', hookStatusPayload());
    if (lastQuota && settings.showQuota) petWindow.webContents.send('quota-update', lastQuota);
  });

  // 拖动 / 关闭时保存窗口位置，拖动结束自动边缘吸附。
  let snapTimer = null;
  const savePosition = () => {
    if (petWindow && !petWindow.isDestroyed()) {
      const [x, y] = petWindow.getPosition();
      settings.windowX = x;
      settings.windowY = y;
      saveSettings();
    }
  };
  // 拖动窗口时把位移转给渲染端：花生身体用弹簧滞后晃动一下再回正。
  let lastPetPos = null;
  petWindow.on('move', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const [x, y] = petWindow.getPosition();
    if (lastPetPos) sendToPet({ type: 'window-move', dx: x - lastPetPos.x, dy: y - lastPetPos.y });
    lastPetPos = { x, y };
  });
  petWindow.on('moved', () => {
    if (snapTimer) clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      snapWindowToEdge(petWindow);
      savePosition();
    }, 140);
  });
  petWindow.on('close', savePosition);
  // 显隐变化时重算额度轮询：花生收起且设置窗口也不可见时停掉 15 秒轮询。
  petWindow.on('show', () => syncQuotaTimer());
  petWindow.on('hide', () => syncQuotaTimer());
  petWindow.on('closed', () => {
    cancelTrash();
    clearTimeout(petHideTimer);
    petHiding = false;
    treatBusyUntil = 0;
    petWindow = null;
    closeQuotaPopup();
  });

  return petWindow;
}

function createSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (settingsWindow.isFocused()) settingsWindow.close();
    else settingsWindow.show();
    return settingsWindow;
  }
  settingsWindow = new BrowserWindow({
    width: 416,
    height: 690,
    frame: true,
    minWidth: 320,
    minHeight: 420,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181a18' : '#f5f2eb',
    title: 'Peanut Clack 设置',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWindow.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWindow.once('ready-to-show', () => settingsWindow?.show());
  settingsWindow.webContents.on('did-finish-load', () => {
    settingsWindow.webContents.send('settings', { ...settings });
    settingsWindow.webContents.send('pet-visibility', !!petIsVisible());
  });
  settingsWindow.on('closed', () => { settingsWindow = null; syncQuotaTimer(); });
  settingsWindow.on('show', () => syncQuotaTimer());
  settingsWindow.on('hide', () => syncQuotaTimer());
  return settingsWindow;
}

function openGuide() {
  if (guideWindow && !guideWindow.isDestroyed()) {
    if (guideWindow.isVisible()) guideWindow.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 420,
    height: 625,
    minWidth: 320,
    minHeight: 550,
    center: true,
    show: false,
    title: 'Peanut Clack 新手指引',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181a18' : '#f5f2eb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  guideWindow = win;
  win.once('ready-to-show', () => {
    win.show();
    if (!settings.guideSeen) {
      settings.guideSeen = true;
      saveSettings();
    }
  });
  win.on('closed', () => { guideWindow = null; });
  win.loadFile(path.join(__dirname, 'renderer', 'guide.html')).catch(error => {
    console.error('新手指引加载失败:', error.message);
    if (!win.isDestroyed()) win.close();
  });
}

function petIsVisible() {
  return petWindow && !petWindow.isDestroyed() && petWindow.isVisible() && !petHiding;
}

function sendPetAction(type, value) {
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('pet-action', { type, value });
  }
}

function showPet() {
  if (!petWindow || petWindow.isDestroyed()) {
    createPetWindow();
    settingsWindow?.webContents.send('pet-visibility', true);
    return;
  }
  if (petIsVisible()) return;
  clearTimeout(petHideTimer);
  petHiding = false;
  petWindow.showInactive();
  settingsWindow?.webContents.send('pet-visibility', true);
  sendPetAction('visibility', { visible: true, id: ++petVisibilityId });
  refreshTray();
  syncQuotaTimer();
}

function hidePet() {
  if (!petIsVisible()) return;
  walk?.abort('hide');
  petHiding = true;
  syncQuotaTimer();
  settingsWindow?.webContents.send('pet-visibility', false);
  refreshTray();
  outsidePointerDown = false;
  interceptingExternalDrag = false;
  treatBusyUntil = 0;
  closeQuotaPopup();
  cancelTrash();
  const id = ++petVisibilityId;
  sendPetAction('visibility', { visible: false, id });
  petHideTimer = setTimeout(() => finishPetHide(id), 340);
}

function finishPetHide(id) {
  if (!petHiding || id !== petVisibilityId) return;
  clearTimeout(petHideTimer);
  petWindow?.hide();
  petHiding = false;
}

function togglePet() {
  if (petIsVisible()) hidePet();
  else showPet();
}

function openReceipt() {
  if (receiptWindow && !receiptWindow.isDestroyed()) {
    if (receiptWindow.isFocused()) receiptWindow.close();
    else receiptWindow.show();
    return;
  }
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const width = 324;
  const height = 368;
  const win = new BrowserWindow({
    width,
    height,
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  receiptWindow = win;
  win.loadFile(path.join(__dirname, 'renderer', 'receipt.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { receiptWindow = null; });
}

function feedPet() {
  if (Date.now() < treatBusyUntil) return;
  showPet();
  const win = petWindow;
  if (!win || win.isDestroyed()) return;
  treatBusyUntil = Date.now() + 1800;
  const feed = () => {
    if (!petIsVisible() || petWindow !== win || !treatBusyUntil) return;
    petDay.takeTreat();
    sendPetAction('treat');
  };
  if (win.webContents.isLoadingMainFrame()) win.webContents.once('did-finish-load', feed);
  else feed();
}

function cancelTrash() {
  if (pendingTrash?.working) return;
  const hadPending = !!pendingTrash;
  pendingTrash = null;
  if (trashWindow && !trashWindow.isDestroyed()) trashWindow.close();
  trashWindow = null;
  if (hadPending) sendPetAction('trash-cancel');
}

function openTrashConfirmation(items) {
  if (settings.trashDropEnabled === false || pendingTrash || !petIsVisible()) return false;
  const unique = [...new Set(items)];
  if (!unique.length || unique.length > 100 || unique.some((item) => typeof item !== 'string' || !path.isAbsolute(item))) {
    return false;
  }
  // 不跟随符号链接，确认后再次核对对象身份。
  const entries = [];
  try {
    for (const item of unique) {
      const resolved = path.resolve(item);
      if (resolved === path.parse(resolved).root || unique.some((other) => (
        other !== item && resolved.startsWith(path.resolve(other) + path.sep)
      ))) return false;
      const stat = fs.lstatSync(resolved);
      entries.push({ path: resolved, name: path.basename(resolved), dev: stat.dev, ino: stat.ino });
    }
  } catch {
    return false;
  }
  pendingTrash = { entries, working: false };
  const bounds = petWindow.getBounds();
  const { workArea } = screen.getDisplayMatching(bounds);
  const width = 340;
  const height = 285;
  const x = Math.max(workArea.x + 8, Math.min(workArea.x + workArea.width - width - 8, bounds.x - width - 8));
  const y = Math.max(workArea.y + 8, Math.min(workArea.y + workArea.height - height - 8, bounds.y + 40));
  const win = new BrowserWindow({
    x, y, width, height, frame: false, transparent: true, show: false,
    resizable: false, alwaysOnTop: true, skipTaskbar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  trashWindow = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnAllWorkspaces: true });
  win.loadFile(path.join(__dirname, 'renderer', 'trash-confirm.html'));
  win.once('ready-to-show', () => {
    if (win.isDestroyed() || trashWindow !== win) return;
    win.show();
    win.focus();
    setTimeout(() => {
      if (!win.isDestroyed()) win.on('blur', cancelTrash);
    }, 500);
  });
  win.on('closed', () => {
    if (trashWindow !== win) return;
    trashWindow = null;
    if (!pendingTrash?.working) {
      pendingTrash = null;
      sendPetAction('trash-cancel');
    }
  });
  sendPetAction('trash-hold');
  return true;
}

ipcMain.handle('trash-stage', (event, paths) => {
  if (event.sender !== petWindow?.webContents || !Array.isArray(paths)) return false;
  return openTrashConfirmation(paths);
});
ipcMain.handle('trash-pending', (event) => {
  if (event.sender !== trashWindow?.webContents || !pendingTrash) return null;
  return pendingTrash.entries.map(({ name }) => name);
});
ipcMain.handle('trash-cancel', (event) => {
  if (event.sender === trashWindow?.webContents) cancelTrash();
});
ipcMain.handle('trash-confirm', async (event) => {
  if (event.sender !== trashWindow?.webContents || !pendingTrash || pendingTrash.working) return null;
  const operation = pendingTrash;
  operation.working = true;
  const failed = [];
  const moved = [];
  for (const entry of operation.entries) {
    try {
      const stat = fs.lstatSync(entry.path);
      if (stat.dev !== entry.dev || stat.ino !== entry.ino) throw new Error('文件已变化');
      await shell.trashItem(entry.path);
      moved.push(entry.name);
    } catch {
      failed.push(entry.name);
    }
  }
  pendingTrash = null;
  if (trashWindow && !trashWindow.isDestroyed()) trashWindow.close();
  trashWindow = null;
  if (failed.length) {
    dialog.showMessageBox(petWindow, {
      type: 'warning',
      message: '有文件没能放进废纸篓',
      detail: failed.join('\n'),
      buttons: ['知道了'],
    });
  }
  if (moved.length) sendPetAction('trash-eat', { names: moved, failed });
  else sendPetAction('trash-failed', { names: failed });
  return { moved, failed };
});

const { resolveLanguage, translate } = require('./renderer/locale.cjs');
function currentLanguage() {
  return resolveLanguage(settings.language, app.getPreferredSystemLanguages()[0] || app.getLocale());
}
function buildTrayMenu() {
  const language = currentLanguage();
  function localize(item) {
    if (item.label) {
      const [label,suffix] = item.label.split(/(?=[（(])/u);
      item.label = translate(label.trim(),language) + (suffix ? ' '+suffix : '');
    }
    if (Array.isArray(item.submenu)) item.submenu.forEach(localize);
    return item;
  }
  return Menu.buildFromTemplate([
    {
      label: settings.paused ? '恢复同步' : '暂停同步',
      click: () => togglePause(),
    },
    {
      label: '隐私模式',
      type: 'checkbox',
      checked: !!settings.privacyMode,
      click: () => togglePrivacy(),
    },
    {
      label: '显示用量入口',
      type: 'checkbox',
      checked: settings.showQuota !== false,
      click: () => toggleShowQuota(),
    },
    {
      label: '刷新 AI 用量',
      visible: settings.showQuota,
      click: () => refreshQuotas().catch(() => pushQuotas()),
    },
    {
      label: '透明区鼠标穿透',
      type: 'checkbox',
      checked: settings.clickThrough !== false,
      click: () => toggleClickThrough(),
    },
    {
      label: WALK_MENU_LABEL[currentLanguage()] || WALK_MENU_LABEL['zh-CN'],
      type: 'checkbox',
      checked: settings.walkEnabled !== false,
      click: () => toggleWalk(),
    },
    {
      // 手动出门：不受闲置 3 分钟、冷却 10 分钟和上面的自动开关限制
      label: WALK_NOW_LABEL[currentLanguage()] || WALK_NOW_LABEL['zh-CN'],
      click: () => walkNowFromTray(),
    },
    {
      label: '开机自启',
      type: 'checkbox',
      checked: !!settings.autoLaunch,
      click: () => toggleAutoLaunch(),
    },
    {
      label: '小狗大小',
      submenu: [
        { label: '超迷你 (0.3×)', type: 'radio', checked: Math.abs((settings.size || 1) - 0.3) < 0.05, click: () => applyPetSize(0.3) },
        { label: '迷你 (0.5×)', type: 'radio', checked: Math.abs((settings.size || 1) - 0.5) < 0.05, click: () => applyPetSize(0.5) },
        { label: '小巧 (0.8×)', type: 'radio', checked: Math.abs((settings.size || 1) - 0.8) < 0.05, click: () => applyPetSize(0.8) },
        { label: '标准 (1.0×)', type: 'radio', checked: Math.abs((settings.size || 1) - 1.0) < 0.05, click: () => applyPetSize(1.0) },
        { label: '大号 (1.2×)', type: 'radio', checked: Math.abs((settings.size || 1) - 1.2) < 0.05, click: () => applyPetSize(1.2) },
        { label: '超大 (1.5×)', type: 'radio', checked: Math.abs((settings.size || 1) - 1.5) < 0.05, click: () => applyPetSize(1.5) },
      ],
    },
    {
      label: '控制台款式',
      submenu: CONSOLE_STYLES.map((s) => ({
        label: s.name,
        type: 'radio',
        checked: settings.consoleStyle === s.id,
        click: () => setConsoleStyle(s.id),
      })),
    },
    {
      label: '键盘音效',
      submenu: SOUND_PACKS.map((p) => ({
        label: p.name,
        type: 'radio',
        checked: (settings.typingSoundPack || 'synth') === p.id,
        click: () => {
          settings.typingSoundPack = p.id;
          settings.typingSound = true;
          saveSettings();
          broadcastSettings();
          refreshTray();
        },
      })),
    },
    // 修网络只有 Windows 版能用：Mac 上不显示这一项。
    ...(process.platform === 'win32' ? [{
      label: '断网时花生主动问',
      type: 'checkbox',
      checked: !!settings.askNetRepair,
      click: () => toggleAskNetRepair(),
    }] : []),
    { type: 'separator' },
    { label: '今日搬砖小票', click: openReceipt },
    ...(process.platform === 'darwin' ? [{ label: '花生翻译（⌘⇧Y）', click: () => openTranslation() }] : []),
    { label: '投喂小零食', click: feedPet },
    { label: `${petIsVisible() ? '收起花生' : '显示花生'}（${shortcutHint}）`, click: togglePet },
    { label: '设置…', click: () => createSettingsWindow() },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ].map(localize));
}

function createTray() {
  // 托盘图标用应用图标（旧的大 PNG 头像已移入备份目录，不再引用）。
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  let image = nativeImage.createFromPath(iconPath);
  if (!image.isEmpty()) image = image.resize({ width: 22, height: 22 });
  tray = new Tray(image);
  tray.setToolTip('Peanut Clack — 花生陪你上班');
  tray.setContextMenu(buildTrayMenu());
  // 点托盘图标：把小狗叫出来（显示宠窗）。
  tray.on('click', () => {
    showPet();
  });
}

function refreshTray() {
  if (tray) tray.setContextMenu(buildTrayMenu());
}

function togglePause() {
  settings.paused = !settings.paused;
  saveSettings();
  broadcastSettings();
  refreshTray();
  walk?.abort('pause');
  return settings.paused;
}

function togglePrivacy() {
  settings.privacyMode = !settings.privacyMode;
  saveSettings();
  broadcastSettings();
  refreshTray();
  return settings.privacyMode;
}

function toggleShowQuota() {
  settings.showQuota = !(settings.showQuota !== false);
  saveSettings();
  broadcastSettings();
  refreshTray();
  syncQuotaTimer();
  return settings.showQuota;
}

function toggleClickThrough() {
  settings.clickThrough = !(settings.clickThrough !== false);
  saveSettings();
  if (!settings.clickThrough && petWindow && !petWindow.isDestroyed()) {
    petWindow.setIgnoreMouseEvents(false);
  }
  broadcastSettings();
  refreshTray();
  return settings.clickThrough;
}

function toggleWalk() {
  settings.walkEnabled = settings.walkEnabled === false;
  saveSettings();
  broadcastSettings();
  refreshTray();
  if (settings.walkEnabled === false) walk?.abort('menu-off');
  return settings.walkEnabled;
}

function walkNowFromTray() {
  const res = walk?.walkNow();
  if (!res || res.ok) return;
  const lang = currentLanguage();
  const table = WALK_NOW_REFUSED[lang] || WALK_NOW_REFUSED['zh-CN'];
  const body = table[res.reason] || WALK_NOW_REFUSED['zh-CN'][res.reason] || res.reason;
  console.warn('手动带花生出门被拒:', res.reason);
  try {
    if (Notification.isSupported()) {
      new Notification({ title: '花生没出门', body }).show();
    }
  } catch (err) {
    console.error('提示弹不出来:', err && err.message);
  }
}

function toggleAutoLaunch() {
  settings.autoLaunch = !settings.autoLaunch;
  saveSettings();
  applyAutoLaunch();
  broadcastSettings();
  refreshTray();
  return settings.autoLaunch;
}

function toggleAskNetRepair() {
  settings.askNetRepair = !settings.askNetRepair;
  saveSettings();
  broadcastSettings();
  refreshTray();
  return settings.askNetRepair;
}

function applyPetSize(nextSize, opts = {}) {
  const live = !!opts.live;
  const anchor = opts.anchor || 'bottom-right';
  const clamped = Math.round(Math.min(1.5, Math.max(0.3, Number(nextSize) || 1.0)) * 100) / 100;
  walk?.abort('resize'); // 缩放原花生窗口：散步立刻收工（施工单 02 · 6.4）
  settings.size = clamped;
  if (petWindow && !petWindow.isDestroyed()) {
    const oldBounds = petWindow.getBounds();
    const display = screen.getDisplayMatching(oldBounds);
    const wa = display.workArea;
    const newW = Math.round(PET_WIDTH * clamped);
    const newH = Math.round(PET_HEIGHT * clamped);
    // 四个角拖角缩放时分别锚定对角顶点（符合原生窗口手感）；按钮/托盘/滑杆缩放锚定右下角不跳屏
    let newX;
    let newY;
    if (anchor === 'top-left') {
      newX = oldBounds.x;
      newY = oldBounds.y;
    } else if (anchor === 'top-right') {
      newX = oldBounds.x + oldBounds.width - newW;
      newY = oldBounds.y;
    } else if (anchor === 'bottom-left') {
      newX = oldBounds.x;
      newY = oldBounds.y + oldBounds.height - newH;
    } else {
      newX = oldBounds.x + oldBounds.width - newW;
      newY = oldBounds.y + oldBounds.height - newH;
    }
    newX = Math.max(wa.x, Math.min(wa.x + wa.width - newW, newX));
    newY = Math.max(wa.y, Math.min(wa.y + wa.height - newH, newY));
    petWindow.setResizable(true);
    petWindow.setMinimumSize(1, 1);
    petWindow.setMaximumSize(2400, 2400);
    petWindow.setBounds({ x: Math.round(newX), y: Math.round(newY), width: newW, height: newH }, false);
    petWindow.setResizable(false);
    settings.windowX = Math.round(newX);
    settings.windowY = Math.round(newY);
  }
  if (!live) {
    saveSettings();
    refreshTray();
  }
  broadcastSettings();
  return settings.size;
}

function notifyQuotaPopupState(providerId) {
  quotaPopupProviderId = providerId || null;
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('quota-popup-state', { providerId: quotaPopupProviderId });
  }
}

function closeQuotaPopup() {
  if (quotaPopupWindow && !quotaPopupWindow.isDestroyed()) {
    quotaPopupWindow.close();
  }
  quotaPopupWindow = null;
  notifyQuotaPopupState(null);
}

function openQuotaPopup(providerId) {
  const pid = String(providerId || '');
  // 再次点同一个胶囊：切换关闭（再按能收回）
  if (quotaPopupWindow && !quotaPopupWindow.isDestroyed() && quotaPopupProviderId === pid) {
    closeQuotaPopup();
    return;
  }
  closeQuotaPopup();
  if (!petIsVisible()) return;
  const petBounds = petWindow.getBounds();
  const display = screen.getDisplayMatching(petBounds);
  const wa = display.workArea;
  const popW = 264;
  const popH = 236;
  // 优先紧贴宠窗左侧浮出，放不下就贴右侧，始终在工作区内
  let px = petBounds.x - popW - 8;
  if (px < wa.x) px = petBounds.x + petBounds.width + 8;
  if (px + popW > wa.x + wa.width) px = wa.x + wa.width - popW - 8;
  let py = Math.max(wa.y + 8, Math.min(wa.y + wa.height - popH - 8, petBounds.y));

  const win = new BrowserWindow({
    width: popW,
    height: popH,
    x: Math.round(px),
    y: Math.round(py),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  quotaPopupWindow = win;
  notifyQuotaPopupState(pid);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnAllWorkspaces: true });
  win.loadFile(path.join(__dirname, 'renderer', 'quota-popup.html'), {
    query: { provider: pid },
  });
  win.once('ready-to-show', () => {
    if (win.isDestroyed() || quotaPopupWindow !== win) return;
    win.show();
    win.focus();
    // 延迟 450ms 再挂失焦自动关闭，避免 macOS 刚弹出尚未稳住焦点就被误关
    setTimeout(() => {
      if (win.isDestroyed() || quotaPopupWindow !== win) return;
      win.on('blur', () => {
        if (quotaPopupWindow === win) closeQuotaPopup();
      });
    }, 450);
  });
  win.on('closed', () => {
    if (quotaPopupWindow === win) {
      quotaPopupWindow = null;
      notifyQuotaPopupState(null);
    }
  });
}

function setConsoleStyle(id) {
  // 不在款式表里的 id 直接忽略，不让错误值写进设置。
  if (!CONSOLE_STYLES.some((s) => s.id === id)) return settings.consoleStyle;
  settings.consoleStyle = id;
  saveSettings();
  broadcastSettings();
  refreshTray();
  return settings.consoleStyle;
}

// ---------- 全局键鼠监听 (uiohook-napi) ----------
// 只转发键码 + 键名标签，不记录、不保存、不上传。见文件头隐私承诺。
function buildLabelMap(UiohookKey) {
  const K = UiohookKey;
  const m = new Map();
  const put = (key, label) => { if (key !== undefined) m.set(key, label); };
  // 字母 A-Z
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((ch) => put(K[ch], ch));
  // 数字 0-9
  '0123456789'.split('').forEach((d) => put(K[d], d));
  put(K.Space, 'Space');
  put(K.Enter, 'Enter');
  put(K.Tab, 'Tab');
  put(K.Backspace, 'Backspace');
  put(K.Delete, 'Delete');
  put(K.Escape, 'Esc');
  put(K.ArrowUp, '↑');
  put(K.ArrowDown, '↓');
  put(K.ArrowLeft, '←');
  put(K.ArrowRight, '→');
  put(K.Shift, 'Shift');
  put(K.ShiftRight, 'Shift');
  put(K.Ctrl, 'Ctrl');
  put(K.CtrlRight, 'Ctrl');
  put(K.Alt, 'Option');
  put(K.AltRight, 'Option');
  put(K.Meta, '⌘');
  put(K.MetaRight, '⌘');
  put(K.CapsLock, 'Caps');
  for (let i = 1; i <= 12; i++) put(K[`F${i}`], `F${i}`);
  put(K.Minus, '-');
  put(K.Equal, '=');
  put(K.BracketLeft, '[');
  put(K.BracketRight, ']');
  put(K.Semicolon, ';');
  put(K.Quote, "'");
  put(K.Comma, ',');
  put(K.Period, '.');
  put(K.Slash, '/');
  put(K.Backslash, '\\');
  put(K.Backquote, '`');
  return m;
}

function sendToPet(payload) {
  if (!settings.paused && petIsVisible()) {
    petWindow.webContents.send('input-event', payload);
  }
}

function startHook() {
  // 已经监听成功时不再重复启动。
  if (hookStatus === 'ready' && hook) { pushHookStatus(); return; }
  let uIOhook;
  let UiohookKey;
  try {
    ({ uIOhook, UiohookKey } = require('uiohook-napi'));
  } catch (err) {
    console.error('uiohook-napi 加载失败:', err.message);
    hookStatus = 'unavailable';
    pushHookStatus();
    return;
  }
  hook = uIOhook;
  const labelMap = buildLabelMap(UiohookKey || {});
  const labelFor = (keycode) => labelMap.get(keycode) || '·';

  let lastMouse = null;
  let lastMouseSent = 0;

  // 监听回调只挂一次：重新检查时不再重复挂，避免一次按键触发多次动画。
  if (!hookListenersAttached) {
    hookListenersAttached = true;

  uIOhook.on('keydown', (e) => {
    if (!settings.paused) petDay.record('key');
    walk?.noteActivity(); // 只告诉散步控制器「有动静」，不传键名、不传键码
    // 只发键码 + 标签，不发、不存任何文字内容。
    const focused = BrowserWindow.getFocusedWindow();
    if (focused && focused !== petWindow) return;
    sendToPet(settings.privacyMode ? { type: 'keydown' } : { type: 'keydown', keycode: e.keycode, label: labelFor(e.keycode) });
  });
  uIOhook.on('keyup', (e) => {
    if (!settings.privacyMode) sendToPet({ type: 'keyup' });
  });
  uIOhook.on('mousemove', (e) => {
    const now = Date.now();
    if (now - lastMouseSent < 30) return; // 节流 30ms，更跟手
    lastMouseSent = now;
    const pt = screen.getCursorScreenPoint();
    resultPointerMove(pt);
    if (!settings.paused) petDay.record('activity', now);
    walk?.noteActivity();
    if (!petIsVisible()) { lastMouse = null; return; }
    // 用 Electron 原生逻辑坐标（与窗口/显示器同一坐标系，避免 Retina 2x 偏差）
    if (outsidePointerDown && settings.trashDropEnabled !== false && settings.clickThrough !== false && !walk?.isAway()) {
      const bounds = petWindow.getBounds();
      // 提前在窗外切换，让 macOS 在指针跨过窗口边缘前识别拖放目标。
      const margin = Math.max(40, Math.round(80 * (settings.size || 1)));
      const nearPet = pt.x >= bounds.x - margin
        && pt.x <= bounds.x + bounds.width + margin
        && pt.y >= bounds.y - margin
        && pt.y <= bounds.y + bounds.height + margin;
      if (nearPet !== interceptingExternalDrag) {
        interceptingExternalDrag = nearPet;
        petWindow.setIgnoreMouseEvents(!nearPet, { forward: true });
        petWindow.webContents.send('reset-mouse-hit-test');
      }
    }
    const dx = lastMouse ? pt.x - lastMouse.x : 0;
    const dy = lastMouse ? pt.y - lastMouse.y : 0;
    lastMouse = { x: pt.x, y: pt.y };
    // 光标跟头：按「当前显示器整个工作区」相对花生眼睛位置做二维归一化（relX -1..+1，relY -1..+1）。
    // 这样鼠标在全屏上下左右绕 360° 移动时，花生都能精准、细腻地跟着转。
    let relX = 0;
    let relY = 0;
    if (petWindow && !petWindow.isDestroyed()) {
      const bounds = petWindow.getBounds();
      const display = screen.getDisplayMatching(bounds);
      const wa = display.workArea;
      const petCenterX = bounds.x + bounds.width / 2;
      const petEyeY = bounds.y + bounds.height * 0.34;
      const offsetX = pt.x - petCenterX;
      const offsetY = pt.y - petEyeY;
      if (offsetX < 0) {
        const leftSpan = Math.max(bounds.width * 0.75, petCenterX - wa.x);
        relX = Math.max(-1, offsetX / leftSpan);
      } else {
        const rightSpan = Math.max(bounds.width * 0.75, (wa.x + wa.width) - petCenterX);
        relX = Math.min(1, offsetX / rightSpan);
      }
      if (offsetY < 0) {
        const upSpan = Math.max(bounds.height * 0.55, petEyeY - wa.y);
        relY = Math.max(-1, offsetY / upSpan);
      } else {
        const downSpan = Math.max(bounds.height * 0.55, (wa.y + wa.height) - petEyeY);
        relY = Math.min(1, offsetY / downSpan);
      }
    }
    sendToPet({ type: 'mousemove', x: pt.x, y: pt.y, dx, dy, relX, relY });
  });
  uIOhook.on('mousedown', (e) => {
    resultPointerDown(screen.getCursorScreenPoint());
    if (e.button === 1 && settings.trashDropEnabled !== false && petIsVisible()) {
      const bounds = petWindow.getBounds();
      const point = screen.getCursorScreenPoint();
      outsidePointerDown = point.x < bounds.x || point.x >= bounds.x + bounds.width
        || point.y < bounds.y || point.y >= bounds.y + bounds.height;
    }
    if (!settings.paused) petDay.record('activity');
    walk?.noteActivity();
    sendToPet({ type: 'mousedown', button: e.button, x: e.x, y: e.y });
  });
  uIOhook.on('mouseup', () => {
    if (outsidePointerDown || interceptingExternalDrag) {
      outsidePointerDown = false;
      interceptingExternalDrag = false;
      if (petIsVisible()) petWindow.webContents.send('reset-mouse-hit-test');
    }
  });
  uIOhook.on('mousewheel', (e) => {
    if (!settings.paused) petDay.record('activity');
    walk?.noteActivity();
    sendToPet({ type: 'mousewheel', delta: e.rotation, x: e.x, y: e.y });
  });
  } // hookListenersAttached

  try {
    uIOhook.start();
    hookStatus = 'ready';
  } catch (err) {
    console.error('全局监听启动失败（可能缺「输入监控」权限）:', err.message);
    hookStatus = 'unavailable';
  }
  pushHookStatus();
}

// 提示条上的「重新检查」：授权后再点一次，不用退出重开。
function recheckHook() {
  startHook();
  return hookStatus;
}

function stopHook() {
  try { if (hook) hook.stop(); } catch { /* 已停 */ }
}

// ---------- 断网检查 + 修网 (Windows only) ----------
// 设计（kun 2026-11-28 定）：不后台轮询。断网由渲染进程听系统的
// online/offline 事件；这里只提供两个“按一下才跑”的动作：
// ① checkNetOnce：用户点状态灯时当场测一次；② runNetfix：用户点了
// 「好，修一下」之后才跑。修网命令全是 Windows 自带命令，不装第三方工具。
function checkNetOnce(timeoutMs = 3000) {
  // 先走系统 DNS 查一个常见域名；不行再直连 DNS 服务器 53 端口。
  return new Promise((resolve) => {
    let done = false;
    const finish = (online, via) => { if (!done) { done = true; resolve({ online, via }); } };
    const timer = setTimeout(() => finish(false, 'timeout'), timeoutMs);
    dns.lookup('www.baidu.com', (err) => {
      if (!err) { clearTimeout(timer); finish(true, 'dns'); return; }
      const sock = net.connect(53, '223.5.5.5');
      sock.setTimeout(timeoutMs);
      sock.on('connect', () => { sock.destroy(); clearTimeout(timer); finish(true, 'tcp'); });
      sock.on('timeout', () => { sock.destroy(); clearTimeout(timer); finish(false, 'timeout'); });
      sock.on('error', () => { clearTimeout(timer); finish(false, 'unreachable'); });
    });
  });
}

function netfixPaths(mode) {
  const dir = os.tmpdir();
  const tag = `peanut-netfix-${mode}`;
  return { bat: path.join(dir, tag + '.bat'), log: path.join(dir, tag + '.log') };
}

function writeNetfixBat(mode) {
  const { bat, log } = netfixPaths(mode);
  const lines = ['@echo off', `del "${log}" 2>nul`];
  const step = (name, cmds) => {
    lines.push(`echo STEP:${name}>>"${log}"`);
    cmds.forEach((c) => lines.push(`${c}>>"${log}" 2>&1`));
    lines.push(`echo STEP:${name}-done>>"${log}"`);
  };
  if (mode === 'light') {
    // 轻修：清 DNS 缓存、重新获取地址。
    step('flushdns', ['ipconfig /flushdns']);
    step('renew', ['ipconfig /release', 'ipconfig /renew']);
  } else {
    // 重修：重置 Winsock + TCP/IP，生效要重启电脑。
    step('winsock', ['netsh winsock reset']);
    step('tcpip', ['netsh int ip reset']);
  }
  lines.push(`echo DONE>>"${log}"`);
  fs.writeFileSync(bat, lines.join('\r\n'), 'utf8');
  return { bat, log };
}

function runNetfix(mode) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, error: 'unsupported', message: '修网络只有 Windows 版能用' });
      return;
    }
    const { bat, log } = writeNetfixBat(mode);
    // 批处理边跑边往日志写 STEP 标记，主进程轮询日志、把进度推给宠窗；
    // 这个轮询只在修网进行中跑，平时不存在。
    let lastStep = '';
    const poll = setInterval(() => {
      try {
        const text = fs.readFileSync(log, 'utf8');
        const marks = text.match(/STEP:[a-z-]+/g);
        if (marks && marks.length) {
          const latest = marks[marks.length - 1].replace('STEP:', '');
          if (latest !== lastStep) {
            lastStep = latest;
            if (petWindow && !petWindow.isDestroyed()) {
              petWindow.webContents.send('net-repair-progress', { step: latest });
            }
          }
        }
      } catch { /* 日志还没生成 */ }
    }, 400);
    // 提权一次跑完整批处理：整个轻修/重修只弹一次 UAC，-Wait 等它跑完。
    const ps = `Start-Process -FilePath '${bat}' -Verb RunAs -Wait -WindowStyle Hidden`;
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 120000 }, (err) => {
      clearInterval(poll);
      if (err) {
        const msg = `${err.message || ''} ${err.stderr || ''}`;
        if (/cancel/i.test(msg)) {
          resolve({ ok: false, cancelled: true });
          return;
        }
        resolve({ ok: false, error: 'launch-failed', message: '没能启动修复（可能没点允许）', bat });
        return;
      }
      resolve({ ok: true, bat, log });
    });
  });
}

// ---------- IPC ----------
ipcMain.handle('open-translation', () => openTranslation());
ipcMain.handle('get-language', currentLanguage);
ipcMain.handle('get-settings', () => ({ ...settings }));
ipcMain.handle('set-settings', (event, patch) => {
  if (event.sender !== settingsWindow?.webContents && event.sender !== petWindow?.webContents) return null;
  if (patch && typeof patch === 'object') {
    // 旧版换狗字段不再接受。
    delete patch.dog;
    delete patch.handoverAnim;
    delete patch.confrontationSound;
    // 款式 id 不在表里 → 整条忽略，保持当前款，不写坏值。
    if (typeof patch.consoleStyle === 'string'
      && !CONSOLE_STYLES.some((s) => s.id === patch.consoleStyle)) {
      delete patch.consoleStyle;
    }
    if (typeof patch.typingSoundPack === 'string') {
      patch.typingSoundPack = validSoundPack(patch.typingSoundPack);
    }
    if ('language' in patch && !['system','zh-CN','en','th'].includes(patch.language)) delete patch.language;
    settings = { ...settings, ...patch };
    if (patch.language) {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send('ui-language', currentLanguage());
    }
    if (patch.trashDropEnabled === false) {
      cancelTrash();
      outsidePointerDown = false;
      interceptingExternalDrag = false;
      if (petIsVisible()) petWindow.webContents.send('reset-mouse-hit-test');
    }
    // size 夹在 0.5–1.5，走统一的锚定右下角缩放（修复 macOS setSize 不生效问题）
    if (typeof patch.size === 'number') {
      applyPetSize(patch.size);
    } else {
      saveSettings();
      broadcastSettings();
      refreshTray();
    }
    if (typeof patch.aiSentinel === 'boolean') {
      sentinel.reset();
      sentinelGeneration++;
    }
    if (typeof patch.showQuota === 'boolean' || typeof patch.aiSentinel === 'boolean') syncQuotaTimer();
    if (Array.isArray(patch.hiddenProviders) || Array.isArray(patch.pinnedProviders)) pushQuotas();
    if (typeof patch.autoLaunch === 'boolean') applyAutoLaunch();
    if (patch.paused === true) walk?.abort('pause');
    if (patch.walkEnabled === false) walk?.abort('settings-off');
    if (patch.clickThrough === false && petWindow && !petWindow.isDestroyed()) {
      petWindow.setIgnoreMouseEvents(false);
    }
  }
  return { ...settings };
});
ipcMain.handle('step-size', (_e, delta) => {
  const cur = typeof settings.size === 'number' ? settings.size : 1.0;
  return applyPetSize(Math.round((cur + (Number(delta) || 0)) * 10) / 10);
});
ipcMain.on('resize-pet-live', (event, payload) => {
  if (!payload || (event.sender !== settingsWindow?.webContents && event.sender !== petWindow?.webContents)) return;
  applyPetSize(payload.size, { live: true, anchor: payload.anchor || 'top-left' });
});
ipcMain.handle('open-quota-popup', (_e, providerId) => openQuotaPopup(providerId));
ipcMain.handle('close-quota-popup', () => closeQuotaPopup());
ipcMain.handle('toggle-pause', () => togglePause());
ipcMain.handle('toggle-privacy', () => togglePrivacy());
ipcMain.handle('open-settings', () => { createSettingsWindow(); });
ipcMain.handle('open-guide', event => {
  if (event.sender === settingsWindow?.webContents) openGuide();
});
ipcMain.handle('hide-pet', hidePet);
ipcMain.on('pet-hid', (event, id) => {
  if (event.sender === petWindow?.webContents) finishPetHide(id);
});
ipcMain.handle('open-receipt', openReceipt);
ipcMain.handle('get-receipt', () => petDay.snapshot());
ipcMain.handle('feed-pet', feedPet);
ipcMain.handle('toggle-pet', togglePet);
ipcMain.on('record-pat', (event) => {
  if (event.sender === petWindow?.webContents && petIsVisible()) petDay.record('pat');
});
ipcMain.on('record-demo-activity', (event, key) => {
  if (event.sender !== petWindow?.webContents || hookStatus === 'ready' || settings.paused || !petIsVisible()) return;
  petDay.record(key === true ? 'key' : 'activity');
  walk?.noteActivity();
});
ipcMain.handle('claim-clock-reminder', (event, period) => (
  event.sender === petWindow?.webContents && petIsVisible() && !settings.paused
  && settings.petClock !== false && petDay.claimReminder(period)
));
ipcMain.handle('quit', () => { app.quit(); });
ipcMain.handle('recheck-hook', () => recheckHook());
ipcMain.handle('get-platform', () => process.platform);
ipcMain.handle('net-check-now', async () => checkNetOnce());
ipcMain.handle('net-repair', async (_e, mode) => {
  const m = mode === 'heavy' ? 'heavy' : 'light';
  const res = await runNetfix(m);
  if (!res.ok) return res;
  // 修完当场复查一次，告诉渲染进程到底通没通。
  const check = await checkNetOnce();
  return { ...res, onlineAfter: check.online };
});
ipcMain.handle('open-input-monitoring-settings', () => {
  // 只有 macOS 才有「输入监控」设置页；Windows / Linux 上没有这个开关。
  if (process.platform === 'darwin') {
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_InputMonitoring');
  }
});

// ---------- 内置本机 AI 自动雷达（自动识别本机 AI + 合并 onWatch，只读免密码） ----------
let quotaTimer = null;
let quotaScanRunning = false;
let quotaRefreshJob = null;
let lastQuota = null;
let sentinelGeneration = 0;
const sentinel = createSentinel();

async function readOnWatchQuotas(options = {}) {
  return scanAllAI({
    hiddenProviders: settings.hiddenProviders,
    pinnedProviders: settings.pinnedProviders,
    ...options,
  });
}

async function pushQuotas(sampleActivity = false) {
  const trackActivity = sampleActivity && settings.aiSentinel !== false;
  if ((!settings.showQuota && !trackActivity) || (sampleActivity && quotaScanRunning)) return;
  const generation = sentinelGeneration;
  const scannedAt = Date.now();
  if (sampleActivity) quotaScanRunning = true;
  try {
    const { activity, ...payload } = await readOnWatchQuotas({ trackActivity, localOnly: !settings.showQuota });
    if (activity && generation === sentinelGeneration) {
      for (const name of sentinel.observe(activity, Math.max(scannedAt, payload.updatedAt))) {
        if (petIsVisible()) sendPetAction('finished', name);
      }
    }
    if (!settings.showQuota) return;
    lastQuota = payload;
    for (const win of [petWindow, settingsWindow, quotaPopupWindow]) {
      if (win && !win.isDestroyed()) win.webContents.send('quota-update', payload);
    }
  } catch (error) {
    console.error('本机 AI 扫描失败:', error.message);
  } finally {
    if (sampleActivity) quotaScanRunning = false;
  }
}

function quotaWatchNeededNow() {
  return quotaWatchNeeded({
    showQuota: settings.showQuota,
    aiSentinel: settings.aiSentinel,
    petVisible: !!petIsVisible(),
    settingsVisible: !!(settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.isVisible()),
  });
}

function syncQuotaTimer() {
  const enabled = quotaWatchNeededNow();
  if (enabled && !quotaTimer) {
    pushQuotas(true);
    quotaTimer = setInterval(() => pushQuotas(true), 15000);
  } else if (!enabled && quotaTimer) {
    clearInterval(quotaTimer);
    quotaTimer = null;
  } else if (settings.showQuota) {
    pushQuotas();
  }
}

function refreshQuotas() {
  if (quotaRefreshJob) return quotaRefreshJob;
  quotaRefreshJob = readOnWatchQuotas().then(({ activity, ...payload }) => {
    lastQuota = payload;
    for (const win of [petWindow, settingsWindow, quotaPopupWindow]) {
      if (win && !win.isDestroyed() && settings.showQuota) win.webContents.send('quota-update', payload);
    }
    return payload;
  }).finally(() => { quotaRefreshJob = null; });
  return quotaRefreshJob;
}
ipcMain.handle('get-quota-now', () => refreshQuotas());
ipcMain.handle('get-quota-snapshot', () => lastQuota);
ipcMain.handle('open-onwatch-settings', () => {
  shell.openExternal('http://localhost:9211/settings');
});
ipcMain.on('set-ignore-mouse', (_e, ignore) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (settings.clickThrough === false || interceptingExternalDrag) {
    petWindow.setIgnoreMouseEvents(false);
    return;
  }
  petWindow.setIgnoreMouseEvents(!!ignore, { forward: true });
});

// ---------- App 生命周期 ----------
app.whenReady().then(() => {
  loadSettings();
  if (ONLY_MODE === 'settings') {
    createSettingsWindow();
    return;
  }
  if (ONLY_MODE === 'translate') {
    registerTranslation(() => hookStatus === 'ready');
    openTranslation(true);
    return;
  }
  registerTranslation(() => hookStatus === 'ready');
  petDay = createPetDay(path.join(app.getPath('userData'), 'pet-day.json'));
  createPetWindow();
  walk = createWalkController({
    getPetWindow: () => petWindow,
    getSettings: () => settings,
    petIsVisible,
    getBusyFlags: () => ({
      feeding: Date.now() < treatBusyUntil,
      fileDrop: interceptingExternalDrag,
      trashConfirm: !!pendingTrash,
    }),
  });
  walk.init();
  createTray();
  startHook();
  syncQuotaTimer();
  applyAutoLaunch();
  if (!globalShortcut.register('CommandOrControl+Shift+H', togglePet)) {
    console.error('躲猫猫快捷键已被占用，仍可从托盘和设置操作。');
  }

  if (process.platform === 'darwin' && !globalShortcut.register('CommandOrControl+Shift+Y', () => openTranslation(true))) {
    console.error('翻译快捷键已被占用，可从托盘和设置打开。');
  }

  app.on('activate', showPet);
  if (!settings.guideSeen) openGuide();
});

app.on('window-all-closed', () => {
  // only 模式（原生 PeanutPet 按需拉起）：面板一关就退出，释放全部内存
  if (ONLY_MODE) { app.quit(); return; }
  // 桌宠：关掉所有窗口也不退出，留在托盘里。
  // macOS 上本就如此；Windows 上也保持常驻。
});

app.on('before-quit', () => {
  if (quotaTimer) { clearInterval(quotaTimer); quotaTimer = null; }
  globalShortcut.unregisterAll();
  stopHook();
  walk?.dispose();
  petDay?.flush();
  if (petWindow && !petWindow.isDestroyed()) {
    const [x, y] = petWindow.getPosition();
    settings.windowX = x;
    settings.windowY = y;
    saveSettings();
  }
});
