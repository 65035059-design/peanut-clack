// Peanut Clack preload — 渲染进程与主进程之间的唯一桥梁。
// contextIsolation 开启，渲染进程拿不到 Node，只能用这里暴露的安全 API。
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// 只从系统实际拖入的 File 提取路径，页面只能拿到文件名和操作结果。
window.addEventListener('drop', (event) => {
  if (!event.isTrusted || !event.defaultPrevented) return;
  const files = Array.from(event.dataTransfer?.files || []);
  const paths = files.map((file) => webUtils.getPathForFile(file)).filter(Boolean);
  if (!paths.length) return;
  ipcRenderer.invoke('trash-stage', paths).then((accepted) => {
    if (!accepted) window.dispatchEvent(new CustomEvent('peanut-trash-rejected'));
  });
});

contextBridge.exposeInMainWorld('peanutAPI', {
  // 全局输入事件（主进程 uiohook 转发）：{ type, label, keycode, x, y, dx, dy, ... }
  onEvent: (cb) => ipcRenderer.on('input-event', (_e, payload) => cb(payload)),
  // 设置变更推送
  onSettings: (cb) => ipcRenderer.on('settings', (_e, s) => cb(s)),
  // 全局监听状态：{ status: 'ready' | 'unavailable', platform: 'darwin' | 'win32' | 'linux' }
  onHookStatus: (cb) => ipcRenderer.on('hook-status', (_e, payload) => cb(payload)),
  recheckHook: () => ipcRenderer.invoke('recheck-hook'),
  getPlatform: () => ipcRenderer.invoke('get-platform'),
  // 断网修网（Windows only）：点状态灯当场测一次；修网只在用户点了修之后跑。
  checkNetNow: () => ipcRenderer.invoke('net-check-now'),
  repairNet: (mode) => ipcRenderer.invoke('net-repair', mode),
  onNetRepairProgress: (cb) => ipcRenderer.on('net-repair-progress', (_e, p) => cb(p)),

  getLanguage: () => ipcRenderer.invoke('get-language'),
  onLanguage: cb => ipcRenderer.on('ui-language', (_event, language) => cb(language)),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (patch) => ipcRenderer.invoke('set-settings', patch),
  togglePause: () => ipcRenderer.invoke('toggle-pause'),
  togglePrivacy: () => ipcRenderer.invoke('toggle-privacy'),
  openSettings: () => ipcRenderer.invoke('open-settings'),
  openGuide: () => ipcRenderer.invoke('open-guide'),
  hidePet: () => ipcRenderer.invoke('hide-pet'),
  confirmPetHidden: (id) => ipcRenderer.send('pet-hid', id),
  togglePet: () => ipcRenderer.invoke('toggle-pet'),
  onPetVisibility: (cb) => ipcRenderer.on('pet-visibility', (_e, visible) => cb(visible)),
  openReceipt: () => ipcRenderer.invoke('open-receipt'),
  getReceipt: () => ipcRenderer.invoke('get-receipt'),
  feedPet: () => ipcRenderer.invoke('feed-pet'),
  recordPat: () => ipcRenderer.send('record-pat'),
  recordDemoActivity: (key) => ipcRenderer.send('record-demo-activity', key === true),
  claimClockReminder: (period) => ipcRenderer.invoke('claim-clock-reminder', period),
  getTrashPending: () => ipcRenderer.invoke('trash-pending'),
  cancelTrash: () => ipcRenderer.invoke('trash-cancel'),
  confirmTrash: () => ipcRenderer.invoke('trash-confirm'),
  onPetAction: (cb) => ipcRenderer.on('pet-action', (_e, action) => cb(action)),
  quit: () => ipcRenderer.invoke('quit'),
  openInputMonitoring: () => ipcRenderer.invoke('open-input-monitoring-settings'),
  // onWatch 本机 AI 剩余额度（只读本地 SQLite，免网页免密码）
  onQuota: (cb) => ipcRenderer.on('quota-update', (_e, payload) => cb(payload)),
  getQuotaSnapshot: () => ipcRenderer.invoke('get-quota-snapshot'),
  getQuotaNow: () => ipcRenderer.invoke('get-quota-now'),
  openOnwatchSettings: () => ipcRenderer.invoke('open-onwatch-settings'),
  openTranslation: () => ipcRenderer.invoke('open-translation'),
  translationConfig: () => ipcRenderer.invoke('translate-config-get'),
  translationSave: (config) => ipcRenderer.invoke('translate-config-save', config),
  translationCapture: () => ipcRenderer.invoke('translate-capture'),
  translateText: (text) => ipcRenderer.invoke('translate-text', text),
  cancelTextTranslation: () => ipcRenderer.send('translate-text-cancel'),
  onTranslationCapture: (cb) => ipcRenderer.on('translate-capture-start', () => cb()),
  onTranslationResult: (cb) => ipcRenderer.on('translate-result', (_event, data) => cb(data)),
  onSelectionRect: (cb) => ipcRenderer.on('selection-rect', (_event, rect) => cb(rect)),
  translationResultCopyImage: () => ipcRenderer.invoke('translate-result-copy-image'),
  translationResultCopy: (text) => ipcRenderer.send('translate-result-copy', text),
  translationResultDetail: () => ipcRenderer.send('translate-result-detail'),
  translationResultMode: (mode) => ipcRenderer.send('translate-result-mode', mode),
  onTranslationOCR: (cb) => ipcRenderer.on('translate-ocr-result', (_event, result) => cb(result)),
  // 透明区鼠标穿透控制与快捷缩放 / 独立用量浮窗
  onResetMouseHitTest: (cb) => ipcRenderer.on('reset-mouse-hit-test', cb),
  setIgnoreMouse: (ignore) => ipcRenderer.send('set-ignore-mouse', !!ignore),
  stepSize: (delta) => ipcRenderer.invoke('step-size', delta),
  resizePetLive: (size, anchor) => ipcRenderer.send('resize-pet-live', { size, anchor }),
  openQuotaPopup: (providerId) => ipcRenderer.invoke('open-quota-popup', providerId),
  closeQuotaPopup: () => ipcRenderer.invoke('close-quota-popup'),
  onQuotaPopupState: (cb) => ipcRenderer.on('quota-popup-state', (_e, payload) => cb(payload)),
  // 散步（施工单 02）：座位空/回来、散步窗口指令、散步窗口回报
  onWalkSeat: (cb) => ipcRenderer.on('walk-seat', (_e, payload) => cb(payload)),
  onWalkCommand: (cb) => ipcRenderer.on('walk-command', (_e, payload) => cb(payload)),
  walkReport: (payload) => ipcRenderer.send('walk-report', payload),
});
