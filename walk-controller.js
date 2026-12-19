/* 花生桌宠 · 散步控制器（施工单 02 第 3 段）。
 * 主进程侧：建散步窗口、跑状态机、看门狗、立刻收工。
 * 决策本身在 walk-plan.js（纯函数），这里只负责把决策变成窗口和指令。
 *
 * 隐私红线：本文件只接收「有没有动静」这一个信号，不碰键名、键码。 */
'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, screen, powerMonitor } = require('electron');
const PLAN = require('./walk-plan.js');

const MANIFEST_FILE = path.join(__dirname, 'assets', 'dogs', 'walk', 'walk-manifest.json');

// 这三个数必须和 renderer/style.css 的 .pet-img-wrap、renderer/renderer.js 的 DOG_LAYOUT 一致。
// 座位对齐靠它们算出来，改了样式要同步改这里。
const DOG_TOP = 70;        // 狗图层在窗口里的 top（1.0 倍）
const DOG_HEIGHT = 452;    // 狗图层在窗口里的高度（1.0 倍）
const FRAME_W = 640;       // 待机帧宽
const FRAME_H = 848;       // 待机帧高
const SHADOW_ROOM = 40;    // 画布下方给投影留的透明高度（1.0 倍）

const HANDOVER_MS = 150;   // 交接交叉淡化时长
const IDLE_CHECK_MS = 1000;
const WATCHDOG_MS = Number(process.env.PEANUT_WALK_WATCHDOG_MS) || 120000;

let manifestCache = null;
function loadManifest() {
  if (manifestCache) return manifestCache;
  try {
    manifestCache = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
  } catch (err) {
    console.error('散步素材清单读不到，本次不散步:', err.message);
    manifestCache = null;
  }
  return manifestCache;
}

/* 托盘菜单文案。三种语言写在这里，是因为 renderer/messages.json 不在施工单允许改动的文件里。 */
const MENU_LABEL = {
  'zh-CN': '让花生出去溜达',
  en: 'Let Peanut go for a walk',
  th: 'ให้พีนัตออกไปเดินเล่น',
};

/* 手动出门的菜单项与拒绝理由。和 MENU_LABEL 一样放在这里，
   是因为 renderer/messages.json 不在施工单允许改动的文件里。 */
const WALK_NOW_LABEL = {
  'zh-CN': '现在带花生出去溜达',
  en: 'Take Peanut for a walk now',
  th: 'พาพีนัตออกไปเดินเล่นตอนนี้',
};

const WALK_NOW_REFUSED = {
  'zh-CN': {
    paused: '花生正在暂停中，先恢复同步再带它出门。',
    hidden: '花生现在是隐藏状态，先把它显示出来。',
    busy: '花生正忙（拖动 / 投喂 / 拖文件 / 废纸篓确认），等它忙完。',
    'not-on-floor': '花生得贴着屏幕底边才肯出门，把它往下拖一点。',
    'no-room': '屏幕太窄，左右都走不出 250 像素。',
    'already-walking': '花生已经在外面溜达了。',
    'no-geometry': '散步素材读不到，这次出不了门。',
  },
  en: {
    paused: 'Peanut is paused. Resume syncing first.',
    hidden: 'Peanut is hidden. Show it first.',
    busy: 'Peanut is busy (dragging / feeding / file drop / trash confirm).',
    'not-on-floor': 'Peanut only walks along the bottom edge. Drag it down a little.',
    'no-room': 'The screen is too narrow: no 250px of room either way.',
    'already-walking': 'Peanut is already out walking.',
    'no-geometry': 'Walk assets could not be read.',
  },
  th: {
    paused: 'พีนัตหยุดชั่วคราวอยู่ กรุณาเปิดการซิงค์ก่อน',
    hidden: 'พีนัตถูกซ่อนอยู่ กรุณาแสดงก่อน',
    busy: 'พีนัตกำลังยุ่งอยู่ (ลาก / ให้อาหาร / ลากไฟล์ / ยืนยันถังขยะ)',
    'not-on-floor': 'พีนัตเดินได้เฉพาะติดขอบล่างของหน้าจอ ลากลงมาอีกนิด',
    'no-room': 'หน้าจอแคบเกินไป ไม่มีที่ว่าง 250px ทั้งสองข้าง',
    'already-walking': 'พีนัตกำลังเดินเล่นอยู่แล้ว',
    'no-geometry': 'อ่านไฟล์แอนิเมชันเดินไม่ได้',
  },
};

function createWalkController(deps) {
  const {
    getPetWindow,      // () => BrowserWindow | null
    getSettings,       // () => settings
    petIsVisible,      // () => boolean
    getBusyFlags,      // () => { dragging, feeding, fileDrop, trashConfirm }
  } = deps;

  let walkWindow = null;
  let phase = 'idle';          // idle | starting | handover | stand | walk | sit | stay | return
  let plan = null;
  let geom = null;
  let away = false;            // 原窗口的狗当前是不是「座位空」
  let lastActivityAt = Date.now();
  let lastWalkAt = 0;
  let reducedMotion = false;
  let idleTimer = null;
  let stayTimer = null;
  let watchdogTimer = null;
  let startTimer = null;
  let disposed = false;
  let abortedCount = 0;
  let petDragging = false;
  let attachedPetWin = null;
  let ignoreMouseApplied = false;
  let lastDisplaySig = '';
  const stats = { frames: 0, maxFrameMs: 0, lastReportAt: 0, lastReport: null };
  const log = [];

  function note(stage, detail) {
    log.push({ at: Date.now(), stage, detail: detail === undefined ? null : detail });
    if (log.length > 200) log.shift();
  }

  // ---------- 对外：活动信号 ----------
  function noteActivity() {
    lastActivityAt = Date.now();
    if (phase === 'stay') beginReturn();
  }

  // ---------- 座位开关（原窗口的狗淡出 / 淡入） ----------
  function setAway(next) {
    const win = getPetWindow();
    if (away === next) return;
    away = next;
    if (win && !win.isDestroyed()) win.webContents.send('walk-seat', { away: next });
  }

  // ---------- 立刻收工：可重复调用，不抛异常 ----------
  function abort(reason) {
    try {
      abortedCount += 1;
      note('abort', reason);
      clearTimeout(stayTimer); stayTimer = null;
      clearTimeout(watchdogTimer); watchdogTimer = null;
      clearTimeout(startTimer); startTimer = null;
      if (walkWindow && !walkWindow.isDestroyed()) {
        walkWindow.removeAllListeners('closed');
        walkWindow.destroy();
      }
      if (phase !== 'idle') lastWalkAt = Date.now();
      walkWindow = null;
      phase = 'idle';
      plan = null;
      geom = null;
      setAway(false);
    } catch (err) {
      console.error('散步收工出错:', err && err.message);
    }
    return 'ok';
  }

  // ---------- 散步窗口 ----------
  function createWindow(g) {
    // 位置必须取整：实测给 BrowserWindow 传小数 y（例如 808.3），窗口会被甩到 y=444，
    // 狗就飘在座位上方。整数 y 落在原位。
    const win = new BrowserWindow({
      width: Math.round(g.wa.width),
      height: Math.round(g.winH),
      x: Math.round(g.wa.x),
      y: Math.round(g.seatTop),
      frame: false,
      show: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    // 置顶层级照抄原花生窗口：mac 用 floating，其他用 screen-saver。
    win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'floating' : 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnAllWorkspaces: true });
    // 全程点击穿透：第一版只看不摸。Electron 36 没有读回接口，这里只记「设过、且没被关掉」。
    win.setIgnoreMouseEvents(true);
    ignoreMouseApplied = true;
    win.webContents.on('render-process-gone', () => abort('walk-render-gone'));
    win.webContents.on('did-fail-load', () => abort('walk-load-failed'));
    win.webContents.on('did-finish-load', () => { if (walkWindow === win) sendInit(); });
    win.on('closed', () => { if (walkWindow === win) abort('walk-window-closed'); });
    return win;
  }

  function sendCommand(payload) {
    if (!walkWindow || walkWindow.isDestroyed()) return;
    walkWindow.webContents.send('walk-command', payload);
  }

  // ---------- 几何 ----------
  function computeGeometry() {
    const manifest = loadManifest();
    if (!manifest) return null;
    const petWin = getPetWindow();
    if (!petWin || petWin.isDestroyed()) return null;
    const settings = getSettings();
    const size = Number(settings.size) || 1;
    const bounds = petWin.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const wa = display.workArea;
    const scale = (DOG_HEIGHT * size) / FRAME_H;      // 画布像素 → 屏幕 DIP
    const dog = manifest.dog || {};
    const halfExtent = Number(dog.halfExtentPx) || 496;
    return {
      size,
      scale,
      wa: { x: wa.x, y: wa.y, width: wa.width, height: wa.height },
      // 狗图层的中心就是窗口水平中心（.pet-img-wrap 宽度 100%，图居中）
      anchorX: bounds.x + bounds.width / 2,
      seatTop: bounds.y + DOG_TOP * size,
      winH: Math.round((DOG_HEIGHT + SHADOW_ROOM) * size),
      dogWidth: halfExtent * 2 * scale,
      halfExtentPx: halfExtent,
      manifest,
    };
  }

  // ---------- 状态机 ----------
  function advance() {
    if (!walkWindow || walkWindow.isDestroyed()) return;
    const steps = ['handover', 'stand', 'walk', 'sit', 'stay', 'standBack', 'walkBack', 'sitBack', 'return'];
    const idx = steps.indexOf(phase);
    if (idx < 0 || idx === steps.length - 1) return;
    const next = steps[idx + 1];
    phase = next;
    note('phase', next);
    const mirrorOut = plan.direction === 'left';
    const mirrorBack = !mirrorOut;
    switch (next) {
      case 'stand':
        sendCommand({ type: 'phase', phase: 'stand', clip: 'standTurn', reverse: false, mirror: mirrorOut, anchorX: geom.anchorX });
        break;
      case 'walk':
        sendCommand({ type: 'phase', phase: 'walk', clip: 'walkRight', mirror: mirrorOut, fromX: geom.anchorX, toX: plan.targetX, speedPxPerSec: stridePxPerSec(geom) });
        break;
      case 'sit':
        sendCommand({ type: 'phase', phase: 'sit', clip: 'standTurn', reverse: true, mirror: mirrorOut, anchorX: plan.targetX });
        break;
      case 'stay':
        stayTimer = setTimeout(() => { stayTimer = null; beginReturn(); }, plan.stayMs);
        break;
      case 'standBack':
        sendCommand({ type: 'phase', phase: 'stand', clip: 'standTurn', reverse: false, mirror: mirrorBack, anchorX: plan.targetX });
        break;
      case 'walkBack':
        sendCommand({ type: 'phase', phase: 'walk', clip: 'walkRight', mirror: mirrorBack, fromX: plan.targetX, toX: geom.anchorX, speedPxPerSec: stridePxPerSec(geom) });
        break;
      case 'sitBack':
        sendCommand({ type: 'phase', phase: 'sit', clip: 'standTurn', reverse: true, mirror: mirrorBack, anchorX: geom.anchorX });
        break;
      case 'return':
        sendCommand({ type: 'phase', phase: 'return' });
        setAway(false); // 原窗口的狗淡入，散步窗口同时淡出
        break;
      default:
        break;
    }
  }

  function stridePxPerSec(g) {
    const stride = Number(g.manifest.stridePxPerSec) || 348;
    return stride * g.scale;
  }

  function beginReturn() {
    if (phase !== 'stay') return;
    clearTimeout(stayTimer); stayTimer = null;
    phase = 'standBack';
    note('phase', 'standBack');
    sendCommand({ type: 'phase', phase: 'stand', clip: 'standTurn', reverse: false, mirror: plan.direction !== 'left', anchorX: plan.targetX });
  }

  function onReport(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.type === 'stats') {
      stats.lastReport = payload;
      stats.lastReportAt = Date.now();
      return;
    }
    if (payload.type === 'error') {
      abort('walk-renderer-error:' + String(payload.message || ''));
      return;
    }
    if (payload.type === 'ready') {
      if (phase !== 'starting') return;
      clearTimeout(startTimer); startTimer = null;
      if (!walkWindow || walkWindow.isDestroyed()) return;
      walkWindow.setIgnoreMouseEvents(true);
      walkWindow.showInactive();
      walkWindow.setIgnoreMouseEvents(true);
      phase = 'handover';
      note('phase', 'handover');
      // 散步窗口先画好第一帧，再让原窗口的狗淡出；两边同时淡入淡出。
      sendCommand({ type: 'phase', phase: 'handover', clip: 'standTurn', mirror: plan.direction === 'left', anchorX: geom.anchorX });
      setAway(true);
      return;
    }
    if (payload.type === 'phase-done') {
      if (phase === 'return') {
        finishWalk();
        return;
      }
      advance();
    }
  }

  function finishWalk() {
    note('finish');
    clearTimeout(watchdogTimer); watchdogTimer = null;
    clearTimeout(stayTimer); stayTimer = null;
    if (walkWindow && !walkWindow.isDestroyed()) {
      walkWindow.removeAllListeners('closed');
      walkWindow.destroy();
    }
    lastWalkAt = Date.now();
    walkWindow = null;
    phase = 'idle';
    plan = null;
    geom = null;
    setAway(false);
  }

  function sendInit() {
    if (!walkWindow || walkWindow.isDestroyed() || !geom) return;
    const m = geom.manifest;
    sendCommand({
      type: 'init',
      size: geom.size,
      scale: geom.scale,
      winX: geom.wa.x,
      winW: geom.wa.width,
      winH: geom.winH,
      anchorX: geom.anchorX,
      frameW: m.crop.w,
      frameH: m.crop.h,
      anchorInCrop: m.dog.anchorInCrop,
      mirrorAxisInCrop: m.dog.mirrorAxisInCrop || m.dog.anchorInCrop,
      fps: m.fps,
      handoverMs: HANDOVER_MS,
      clips: {
        standTurn: m.clips.standTurn.frames.map((f) => `../../assets/dogs/walk/stand-turn/${f}`),
        walkRight: m.clips.walkRight.frames.map((f) => `../../assets/dogs/walk/walk-right/${f}`),
      },
    });
  }

  function startWalk(nextPlan) {
    const g = computeGeometry();
    if (!g) return;
    geom = g;
    // 超宽屏 + 迷你尺寸下路程耗时较长，收紧发呆时长，避免合法散步被 120 秒看门狗误杀。
    const dist = Math.abs(nextPlan.targetX - g.anchorX);
    const speed = stridePxPerSec(g);
    const walkOneWayMs = speed > 0 ? (dist / speed) * 1000 : 0;
    const turnFourTimesMs = (((g.manifest.clips && g.manifest.clips.standTurn && g.manifest.clips.standTurn.durationMs) || 2500) * 4) + HANDOVER_MS * 2;
    const maxSafeStayMs = Math.max(5000, WATCHDOG_MS - Math.ceil(walkOneWayMs * 2 + turnFourTimesMs + 12000));
    plan = { ...nextPlan, stayMs: Math.min(nextPlan.stayMs, maxSafeStayMs) };
    phase = 'starting';
    lastDisplaySig = displaySignature();
    note('start', { direction: plan.direction, targetX: Math.round(plan.targetX), stayMs: plan.stayMs });
    lastWalkAt = Date.now();
    watchdogTimer = setTimeout(() => { watchdogTimer = null; abort('watchdog'); }, WATCHDOG_MS);
    try {
      walkWindow = createWindow(g);
    } catch (err) {
      abort('create-window-failed:' + (err && err.message));
      return;
    }
    walkWindow.loadFile(path.join(__dirname, 'renderer', 'walk', 'walk.html')).catch((err) => {
      abort('walk-html-load-failed:' + (err && err.message));
    });
    // 帧迟迟加载不完（素材缺失、磁盘慢）就收工，不能让座位一直空着。
    startTimer = setTimeout(() => { startTimer = null; abort('walk-start-timeout'); }, 8000);
  }

  // ---------- 闲置检查 ----------
  function buildState(g) {
    const settings = getSettings();
    const petWin = getPetWindow();
    const bounds = petWin.getBounds();
    const busy = getBusyFlags() || {};
    return {
      now: Date.now(),
      idleMs: Date.now() - lastActivityAt,
      lastWalkAt,
      settings: { walkEnabled: settings.walkEnabled, paused: settings.paused },
      petVisible: !!petIsVisible(),
      reducedMotion,
      dragging: petDragging || !!busy.dragging,
      feeding: !!busy.feeding,
      fileDrop: !!busy.fileDrop,
      trashConfirm: !!busy.trashConfirm,
      pet: { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height },
      workArea: g.wa,
      dogWidth: g.dogWidth,
      seatX: g.anchorX,
    };
  }

  /* 原花生窗口换了一块（收起后重新显示会重建）就把监听重新挂上。 */
  function attachPetListeners() {
    const win = getPetWindow();
    if (win === attachedPetWin) return;
    attachedPetWin = win;
    petDragging = false;
    if (!win || win.isDestroyed()) return;
    // 拖动原窗口：立刻收工（6.4 第一条）
    win.on('move', () => {
      petDragging = true;
      if (phase !== 'idle') abort('pet-window-move');
    });
    win.on('moved', () => { petDragging = false; });
    win.on('closed', () => { if (phase !== 'idle') abort('pet-window-closed'); });
  }

  async function tick() {
    if (disposed || phase !== 'idle') return;
    attachPetListeners();
    const g = computeGeometry();
    if (!g) return;
    if (getSettings().walkEnabled === false) return;
    const preState = buildState(g);
    // 先做纯算术门槛判断（闲置满 3 分钟、冷却结束、贴底边），未达标时绝不每秒跨进程跑 executeJavaScript 唤醒渲染端
    if (!PLAN.shouldStartWalk({ ...preState, reducedMotion: false })) return;
    reducedMotion = await readReducedMotion();
    if (disposed || phase !== 'idle') return;
    const state = buildState(g);
    if (!PLAN.shouldStartWalk(state)) return;
    const nextPlan = PLAN.planWalk(state, Math.random);
    if (!nextPlan) return;
    startWalk(nextPlan);
  }

  async function readReducedMotion() {
    const win = getPetWindow();
    if (win && !win.isDestroyed()) {
      try {
        const value = await win.webContents.executeJavaScript(
          'window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)").matches : false',
        );
        return !!value;
      } catch { /* 渲染进程没准备好，按不减少动态处理 */ }
    }
    return false;
  }

  // ---------- 系统事件：一律立刻收工 ----------
  /* macOS 上创建 / 显示一个全宽的置顶透明窗口，偶尔会让 screen 抛出一次
     display-metrics-changed，而显示器的 bounds / scaleFactor 并没有变；
     workArea 更是会因为 Dock / 菜单栏在 969↔971 之间闪 2px。
     那种假警报会把散步反复打断，所以签名只看「有哪些显示器 + 各自的 bounds 与缩放倍数」，
     workArea 的抖动不算分辨率变化。 */
  function displaySignature() {
    try {
      return screen.getAllDisplays().map((d) => [
        d.id, d.bounds.x, d.bounds.y, d.bounds.width, d.bounds.height, d.scaleFactor,
      ].join(',')).join('|');
    } catch {
      return '';
    }
  }

  function onDisplayChange(reason) {
    return () => {
      const sig = displaySignature();
      if (sig === lastDisplaySig) {
        note('display-event-ignored', reason);
        return;
      }
      const before = lastDisplaySig;
      lastDisplaySig = sig;
      note('display-changed', { reason, before, after: sig });
      if (phase !== 'idle') abort(reason);
    };
  }

  function onSystemEvent(reason) {
    return () => { if (phase !== 'idle') abort(reason); };
  }

  function onWalkReport(event, payload) {
    // 只认散步窗口自己发来的报告。
    if (!walkWindow || walkWindow.isDestroyed()) return;
    if (event.sender !== walkWindow.webContents) return;
    onReport(payload);
  }

  const handleSuspend = onSystemEvent('power-suspend');
  const handleLockScreen = onSystemEvent('lock-screen');
  const handleDisplayAdded = onDisplayChange('display-added');
  const handleDisplayRemoved = onDisplayChange('display-removed');
  const handleDisplayMetrics = onDisplayChange('display-metrics-changed');

  function init() {
    if (idleTimer) return api;
    lastDisplaySig = displaySignature();
    idleTimer = setInterval(() => { tick().catch(() => {}); }, IDLE_CHECK_MS);
    ipcMain.on('walk-report', onWalkReport);
    powerMonitor.on('suspend', handleSuspend);
    powerMonitor.on('lock-screen', handleLockScreen);
    screen.on('display-added', handleDisplayAdded);
    screen.on('display-removed', handleDisplayRemoved);
    screen.on('display-metrics-changed', handleDisplayMetrics);
    return api;
  }

  function dispose() {
    disposed = true;
    abort('dispose');
    if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
    ipcMain.removeListener('walk-report', onWalkReport);
    powerMonitor.removeListener('suspend', handleSuspend);
    powerMonitor.removeListener('lock-screen', handleLockScreen);
    screen.removeListener('display-added', handleDisplayAdded);
    screen.removeListener('display-removed', handleDisplayRemoved);
    screen.removeListener('display-metrics-changed', handleDisplayMetrics);
  }

  function getState() {
    const win = walkWindow;
    return {
      phase,
      away,
      lastActivityAt,
      lastWalkAt,
      reducedMotion,
      abortedCount,
      watchdogMs: WATCHDOG_MS,
      plan,
      geom: geom ? { anchorX: geom.anchorX, seatTop: geom.seatTop, winH: geom.winH, scale: geom.scale, dogWidth: geom.dogWidth } : null,
      walkWindow: win && !win.isDestroyed() ? {
        exists: true,
        bounds: win.getBounds(),
        // Electron 36 没有 isIgnoringMouseEvents 读回接口：这里给的是「设过且没被关掉」
        ignoreMouseApplied,
        focusable: win.isFocusable ? win.isFocusable() : null,
        visible: win.isVisible(),
        alwaysOnTop: win.isAlwaysOnTop(),
      } : { exists: false },
      stats,
      log: log.slice(-40),
    };
  }

  // ---------- 手动：现在就走 ----------
  /* 用户在托盘点「现在带花生出去溜达」。不看闲置、不看冷却、不看自动开关。
     返回 { ok, reason }；不 ok 时 reason 是 WALK_NOW_REFUSED 里的键。 */
  function walkNow() {
    if (disposed) return { ok: false, reason: 'no-geometry' };
    if (phase !== 'idle') return { ok: false, reason: 'already-walking' };
    attachPetListeners();
    const g = computeGeometry();
    if (!g) { note('manual-refused', 'no-geometry'); return { ok: false, reason: 'no-geometry' }; }
    const state = buildState(g);
    const gate = PLAN.canStartWalkNow(state);
    if (!gate.ok) { note('manual-refused', gate.reason); return gate; }
    const nextPlan = PLAN.planWalk(state, Math.random);
    if (!nextPlan) { note('manual-refused', 'no-room'); return { ok: false, reason: 'no-room' }; }
    note('manual-start', { direction: nextPlan.direction, targetX: Math.round(nextPlan.targetX) });
    startWalk(nextPlan);
    return { ok: true, reason: null };
  }

  const api = {
    MENU_LABEL,
    WALK_NOW_LABEL,
    WALK_NOW_REFUSED,
    init,
    dispose,
    abort,
    noteActivity,
    onReport,
    getState,
    walkNow,
    isAway: () => away,
    // 探针用：走真实的窗口移动事件，验证「拖动原窗口立刻收工」
    debugMovePetWindow: (dx, dy) => {
      const win = getPetWindow();
      if (!win || win.isDestroyed()) return 'no-window';
      const [x, y] = win.getPosition();
      win.setPosition(x + dx, y + dy);
      return 'ok';
    },
    debugPetBounds: () => {
      const win = getPetWindow();
      return win && !win.isDestroyed() ? win.getBounds() : null;
    },
    /* 探针用：窗口自己画了什么（不含背后的桌面和别的 App）。
       用它量交接对齐：整屏截图会被背后正在刷新的窗口污染，量出来的差值不可信。 */
    debugCapturePet: async () => {
      const win = getPetWindow();
      if (!win || win.isDestroyed()) return null;
      const img = await win.webContents.capturePage();
      return { bounds: win.getBounds(), size: img.getSize(), dataUrl: img.toDataURL() };
    },
    debugCaptureWalk: async () => {
      const win = walkWindow;
      if (!win || win.isDestroyed()) return null;
      const img = await win.webContents.capturePage();
      return { bounds: win.getBounds(), size: img.getSize(), dataUrl: img.toDataURL() };
    },
    // 探针用：单独把座位上的狗藏起来 / 放回来，用来做交接前后的像素对比
    debugSetAway: (v) => { setAway(!!v); return 'ok'; },
    debugRestorePetPosition: (x, y) => {
      const win = getPetWindow();
      if (!win || win.isDestroyed()) return 'no-window';
      win.setPosition(x, y);
      return 'ok';
    },
    debugWalkMemory: () => {
      if (!walkWindow || walkWindow.isDestroyed()) return null;
      const pid = walkWindow.webContents.getOSProcessId();
      const m = app.getAppMetrics().find((x) => x.pid === pid);
      if (!m) return { pid, mb: null, peakMb: null };
      // workingSetSize / peakWorkingSetSize 的单位是 KB
      return {
        pid,
        mb: Math.round(m.memory.workingSetSize / 1024),
        peakMb: Math.round(m.memory.peakWorkingSetSize / 1024),
      };
    },
    // 探针用：本 App 全部进程的内存（看散步窗口的空载基线）
    debugAppMetrics: () => app.getAppMetrics().map((m) => ({
      pid: m.pid,
      type: m.type,
      name: m.name,
      mb: Math.round(m.memory.workingSetSize / 1024),
      peakMb: Math.round(m.memory.peakWorkingSetSize / 1024),
    })),
    debugDecision: () => {
      const g = computeGeometry();
      if (!g) return { error: 'no-geometry' };
      const state = buildState(g);
      return {
        state,
        bottomGap: PLAN.bottomGap(state),
        shouldStart: PLAN.shouldStartWalk(state),
        reach: PLAN.reach(state),
        plan: PLAN.planWalk(state, () => 0.5),
        settings: { walkEnabled: getSettings().walkEnabled, paused: getSettings().paused },
      };
    },
  };

  if (process.env.PEANUT_WALK_DEBUG === '1') {
    // 只有调试开关打开时才挂，探针通过主进程 inspector 读它。
    global.__peanutWalk = api;
  }
  return api;
}

module.exports = { createWalkController, MENU_LABEL, WALK_NOW_LABEL, WALK_NOW_REFUSED };
