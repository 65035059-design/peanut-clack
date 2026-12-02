'use strict';
const $ = id => document.getElementById(id);
const api = window.peanutAPI;
function status(text) { $('status').textContent = text || ''; }
function showMode() { $('api-config').classList.toggle('hidden', $('mode').value !== 'api'); }
let gesture = [];
let recorded = [];
let recording = false;
const codeMap = window.PEANUT_GESTURE_KEYS;
const modifierKeys = { MetaLeft: 'Command', MetaRight: 'Command', AltLeft: 'Option', AltRight: 'Option', ControlLeft: 'Control', ControlRight: 'Control', ShiftLeft: 'Shift', ShiftRight: 'Shift' };
const modifierOrder = { Command: 1, Control: 2, Option: 3, Shift: 4 };
const labels = {
 Command: '⌘ Command', Option: '⌥ Option', Control: '⌃ Control', Shift: '⇧ Shift',
 Space: '空格', Enter: '回车', Backspace: '退格', Delete: '删除', Tab: 'Tab',
 Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
 Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
 ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓'
};
function sortKeys(keys) {
 return [...keys].sort((a, b) => (modifierOrder[a] || 99) - (modifierOrder[b] || 99));
}
function nameOf(key) {
 if (labels[key]) return labels[key];
 const code = Object.keys(codeMap).find(k => 'Key:' + codeMap[k] === key);
 return code ? (labels[code] || code.replace(/^Key/, '').replace(/^Digit/, '')) : key;
}
function formatGesture(keys) {
 return sortKeys(keys).map(nameOf).join(' + ') + ' + 鼠标拖动';
}
function refreshGesture() {
 const btn = $('gesture-record');
 btn.classList.toggle('recording', recording);
 btn.textContent = recording ? (recorded.length ? formatGesture(recorded) : '请直接按键（支持 1 或 2 个键）…') : gesture.length ? formatGesture(gesture) : '点击录入快捷键';
}
function cancelRecording(message) {
 if (!recording) return;
 recording = false; recorded = []; refreshGesture();
 if (message) status(message);
}
function applyConfig(config) {
 if (!config) return;
 $('mode').value = config.mode || 'local'; $('display-mode').value = config.displayMode || 'compact';
 $('copy-screenshot').checked = config.copyScreenshot === true;
 $('endpoint').value = config.endpoint || ''; $('model').value = config.model || '';
 gesture = Array.isArray(config.gesture) ? sortKeys(config.gesture) : []; refreshGesture();
 if (config.gestureProblem) status(config.gestureProblem);
 $('key-status').textContent = config.hasKey ? '已保存密钥，留空可保留。' : '密钥保存在本机安全存储中。'; showMode();
}
$('mode').addEventListener('change', showMode);
async function saveSettings(nextGesture = gesture, customStatus = '') {
 const ordered = sortKeys(nextGesture);
 const result = await api.translationSave({ mode: $('mode').value, endpoint: $('endpoint').value, model: $('model').value, key: $('key').value, gesture: ordered, displayMode: $('display-mode').value, copyScreenshot: $('copy-screenshot').checked });
 if (result.error) { status(result.error); refreshGesture(); return; }
 $('key').value = ''; applyConfig(result);
 if (customStatus) { status(customStatus); return; }
 status(ordered.length ? `已记住：${formatGesture(ordered)}。` : '已关闭鼠标快捷方式。');
}
$('save').addEventListener('click', () => saveSettings(gesture, '设置已保存。'));
$('gesture-record').addEventListener('click', () => {
 if (recording) { cancelRecording('已取消录入。'); return; }
 recorded = []; recording = true; refreshGesture(); status('直接按下想用的 1 个键，或同时按 2 个键，松开自动记住；按 Esc 取消。');
});
$('gesture-clear').addEventListener('click', () => { recording = false; recorded = []; saveSettings([], '已关闭鼠标快捷方式。'); });
window.addEventListener('blur', () => cancelRecording(''));
window.addEventListener('pointerdown', event => {
 if (recording && event.target !== $('gesture-record')) cancelRecording('已取消录入。');
}, true);
window.addEventListener('keydown', event => {
 if (!recording) {
  if (event.key === 'Escape') window.close();
  return;
 }
 event.preventDefault(); event.stopPropagation();
 if (event.code === 'Escape') { cancelRecording('已取消录入。'); return; }
 const key = modifierKeys[event.code] || (codeMap[event.code] !== undefined ? 'Key:' + codeMap[event.code] : null);
 if (!key) { status('暂不支持这个键，请换一个键。'); return; }
 if (!recorded.includes(key)) recorded.push(key);
 if (recorded.length > 2) { cancelRecording('最多录入两个键，请重新录入。'); return; }
 refreshGesture();
}, true);
window.addEventListener('keyup', event => {
 if (!recording || !recorded.length) return;
 event.preventDefault(); event.stopPropagation();
 recording = false;
 const next = sortKeys(recorded); recorded = [];
 const note = next.some(k => k.startsWith('Key:'))
  ? `已记住：${formatGesture(next)}（普通按键可能同时输入到当前应用）。`
  : `已记住：${formatGesture(next)}。`;
 saveSettings(next, note);
}, true);
async function runTranslation() {
 const source = $('source').value;
 $('translate').disabled = true; $('result').textContent = ''; status('花生正在翻译…');
 try {
  const result = await api.translateText(source);
  if ($('source').value !== source) return;
  if (result.error) status(result.error); else { $('result').textContent = result.text; status('翻译完成。'); }
 }
 catch { if ($('source').value === source) status('翻译失败，请重试。'); }
 finally { $('translate').disabled = false; }
}
$('translate').addEventListener('click', runTranslation);
$('source').addEventListener('input', () => { $('result').textContent = ''; status(''); });
async function captureAndTranslate() {
 $('capture').disabled = true; status('请框选要翻译的区域。');
 try { const result = await api.translationCapture(); if (result.cancelled) status('已取消框选。'); else if (result.error) status(result.error); else { $('source').value = result.text; await runTranslation(); } }
 catch { status('截图失败，请重试。'); }
 finally { $('capture').disabled = false; }
}
$('capture').addEventListener('click', captureAndTranslate);
api.onTranslationCapture(captureAndTranslate);
api.onTranslationOCR(async result => { $('source').value = result.text || ''; if (result.error) return status(result.error); if (result.translated) { $('result').textContent = result.translated; status('翻译完成。'); } else await runTranslation(); });
$('copy').addEventListener('click', async () => { if ($('result').textContent) { await navigator.clipboard.writeText($('result').textContent); status('译文已复制。'); } });
api.translationConfig().then(applyConfig);
