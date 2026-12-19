'use strict';
const { app, BrowserWindow, ipcMain, safeStorage, screen, clipboard, nativeImage, nativeTheme } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let windowRef = null;
const resultScreenshots = new WeakMap();
let resultWindow = null;
let resultData = null;
let resultRect = null;
let resultSequence = 0;
let resultIgnoringMouse = false;
let regionController = null;
let pointerHookReady = () => false;
let busy = false;
let gestureProcess = null;
let gestureStart = null;
let gestureBuffer = '';
let gestureProblem = '';
let textController = null;
let configWrite = Promise.resolve();
const allowedModifiers = new Set(['Command', 'Option', 'Control', 'Shift']);
const validGestureKey = key => typeof key === 'string' && (allowedModifiers.has(key) || /^Key:(?:[0-9]|[1-9][0-9]|1[01][0-9]|12[0-7])$/.test(key));
const configFile = () => path.join(app.getPath('userData'), 'translation-settings.json');
const secretFile = () => path.join(app.getPath('userData'), 'translation-key.enc');
const gestureHelper = () => app.isPackaged ? path.join(process.resourcesPath, 'PeanutGesture') : path.join(__dirname, 'native', 'PeanutGesture');
const helperPath = () => app.isPackaged ? path.join(process.resourcesPath, 'PeanutTranslate') : path.join(__dirname, 'native', 'PeanutTranslate');
function loadConfig() {
  const config = { mode: 'local', endpoint: '', model: '', gesture: [], copyScreenshot: false, hasKey: fs.existsSync(secretFile()), gestureProblem };
  let saved;
  try { saved = JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { /* first run */ }
  return { ...config, ...saved, displayMode: saved?.displayMode === 'cover' ? 'cover' : 'compare' };
}
function validSender(event) { return windowRef && !windowRef.isDestroyed() && event.sender === windowRef.webContents; }
function invokeHelperRaw(payload, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(helperPath(), [], { stdio: ['pipe', 'pipe', 'ignore'], signal });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { output += chunk; if (output.length > 500000) child.kill(); });
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', code => {
      try { const value = JSON.parse(output); if (value.error) reject(new Error(value.error)); else if (code !== 0 || typeof value.text !== 'string') reject(new Error('本机翻译组件未能运行')); else resolve(value); }
      catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}
async function invokeHelper(payload) {
  return (await invokeHelperRaw(payload)).text;
}
async function capture(win) {
  if (busy) return { error: '正在处理上一张截图。' };
  busy = true;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'peanut-translate-'));
  const image = path.join(folder, 'capture.png');
  try {
    if (!win.isDestroyed()) win.hide();
    const captureError = await new Promise(resolve => execFile('/usr/sbin/screencapture', ['-i', '-x', image], err => resolve(err)));
    if (!fs.existsSync(image)) {
      if (captureError && !String(captureError.stderr || captureError.message).includes('could not create image from rect')) {
        return { error: '截图失败，请检查系统的屏幕录制权限。' };
      }
      return { cancelled: true };
    }
    if (captureError) return { error: '截图失败，请重试。' };
    if (loadConfig().copyScreenshot) clipboard.writeImage(nativeImage.createFromPath(image));
    return { text: await invokeHelper({ action: 'ocr', image }) };
  } catch (error) { return { error: error.message || '截图或识字失败，请检查屏幕录制权限。' }; }
  finally {
    fs.rmSync(folder, { recursive: true, force: true });
    busy = false;
    if (!win.isDestroyed()) win.show();
  }
}
function isLocalHost(hostname) {
  return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
}
function isMimoHost(hostname) {
  return ['api.xiaomimimo.com', 'token-plan-cn.xiaomimimo.com'].includes(hostname);
}
function translationModelOptions(hostname, model) {
  if (isLocalHost(hostname)) return { reasoning_effort: 'none' };
  if (isMimoHost(hostname) && /^mimo-v2\.6-(flash|pro|pro-ultraspeed)$/.test(model)) {
    return { thinking: { type: 'disabled' } };
  }
  return {};
}
function stripThinkTags(text) {
  return String(text || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim();
}
function buildApiHeaders(isLocal) {
  const headers = { 'Content-Type': 'application/json' };
  if (!isLocal && fs.existsSync(secretFile())) {
    const key = safeStorage.decryptString(fs.readFileSync(secretFile()));
    if (key) headers.Authorization = `Bearer ${key}`;
  } else if (!isLocal) {
    throw new Error('请先填写 API 地址、模型名称和密钥。');
  }
  return headers;
}
async function readTranslationResponse(response, onPartial) {
  if (!onPartial || !response.body || !(response.headers.get('content-type') || '').includes('text/event-stream')) {
    const data = await response.json();
    return data?.choices?.[0]?.message?.content;
  }
  const decoder = new TextDecoder();
  let buffer = '', raw = '', lastUpdate = 0;
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      const data = JSON.parse(payload);
      const piece = data?.choices?.[0]?.delta?.content;
      if (typeof piece !== 'string') continue;
      raw += piece;
      const trimmed = raw.trimStart();
      if ((trimmed.startsWith('<think>') && !trimmed.includes('</think>')) || '<think>'.startsWith(trimmed)) continue;
      const visible = stripThinkTags(raw).replace(/<think>[\s\S]*$/i, '').trim();
      if (visible && Date.now() - lastUpdate >= 100) {
        onPartial(visible);
        lastUpdate = Date.now();
      }
    }
  }
  return raw;
}

function previewTranslations(text, count) {
  const start = text.indexOf('[');
  if (start < 0) return [];
  let rest = text.slice(start + 1);
  const items = [];
  while (items.length < count) {
    // Stop at an unfinished escape and decode only the complete characters.
    const match = rest.match(/^\s*"((?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*)(")?/);
    if (!match) break;
    items.push(JSON.parse('"' + match[1] + '"'));
    if (!match[2]) break;
    rest = rest.slice(match[0].length).trimStart();
    if (!rest.startsWith(',')) break;
    rest = rest.slice(1);
  }
  return items;
}

async function translateBlocksViaAPI(blocks, signal, onPartial) {
  const config = loadConfig();
  if (!config.endpoint || !config.model) return null;
  const url = new URL(config.endpoint);
  const local = isLocalHost(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (!local && !config.hasKey) return null;
  const headers = buildApiHeaders(local);
  const stream = isMimoHost(url.hostname) && typeof onPartial === 'function';
  const inputs = blocks.map(b => b.text);
  const prompt = 'Translate each item in the JSON array into natural Simplified Chinese (if an item is Chinese, translate into natural English). Each item represents one line or label at a fixed position. Use the surrounding items for context, keeping each translation in its own item. Keep product/brand/code names intact. Return ONLY a JSON array of translated strings with the exact same length and order.';
  const response = await fetch(url, {
    method: 'POST',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90000)]) : AbortSignal.timeout(90000),
    redirect: 'error',
    headers,
    body: JSON.stringify({
      model: config.model,
      messages: [{ role: 'system', content: prompt }, { role: 'user', content: JSON.stringify(inputs) }],
      temperature: 0.2,
      ...translationModelOptions(url.hostname, config.model),
      ...(stream ? { stream: true } : {})
    })
  });
  if (!response.ok) throw new Error(`API 返回错误（${response.status}），请检查配置。`);
  const raw = stripThinkTags(await readTranslationResponse(response, stream ? text => onPartial(previewTranslations(text, blocks.length)) : null));
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match) return null;
  const parsed = JSON.parse(match[0]);
  if (!Array.isArray(parsed) || parsed.length !== blocks.length || parsed.some(item => typeof item !== 'string' || !item.trim())) return null;
  if (stream) onPartial(parsed);
  const joined = inputs.join(' ');
  return {
    items: parsed.map(x => String(x || '')),
    direction: /[\u4e00-\u9fff]/.test(joined) ? '中文(简) ⇄ 英语' : '英语 ⇄ 中文(简)'
  };
}

async function translate(text, signal, onPartial) {
  if (typeof text !== 'string' || !text.trim()) return { error: '请输入要翻译的文字。' };
  if (text.length > 20000) return { error: '文字太长，请控制在 2 万字以内。' };
  const config = loadConfig();
  try {
    if (config.mode !== 'api') {
      const res = await invokeHelperRaw({ action: 'translate', text }, signal);
      return { text: res.text, direction: res.direction || '英语 ⇄ 中文(简)' };
    }
    if (!config.endpoint || !config.model) return { error: '请先填写 API 地址和模型名称。' };
    const url = new URL(config.endpoint);
    const local = isLocalHost(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('API 地址需要使用 HTTPS，本机服务可使用 HTTP。');
    const headers = buildApiHeaders(local);
    const stream = typeof onPartial === 'function' && isMimoHost(url.hostname);
    const response = await fetch(url, { method: 'POST', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90000)]) : AbortSignal.timeout(90000), redirect: 'error', headers, body: JSON.stringify({ model: config.model, messages: [{ role: 'system', content: 'Translate the following text into natural Simplified Chinese. If it is Chinese, translate into natural English. Keep product/brand/code names intact. Return only the translation.' }, { role: 'user', content: text }], temperature: 0.2, ...(stream ? { stream: true } : {}), ...translationModelOptions(url.hostname, config.model) }) });
    if (!response.ok) throw new Error(`API 返回错误（${response.status}），请检查配置。`);
    const result = stripThinkTags(await readTranslationResponse(response, stream ? onPartial : null));
    if (!result) throw new Error('API 没有返回译文。');
    return { text: result, direction: /[\u4e00-\u9fff]/.test(text) ? '中文(简) ⇄ 英语' : '英语 ⇄ 中文(简)' };
  } catch (error) { return { error: error.message || '翻译失败。' }; }
}

function computeResultLayout(rect, mode) {
 const area = screen.getDisplayNearestPoint({ x: rect.x, y: rect.y }).workArea;
 const pad = 16;
 const gap = 10;
 const toolbarH = 40;
 const toolbarW = 432;
 const toolbarGap = 12;
 const cardW = Math.min(area.width - pad * 2, Math.max(rect.width, 120));
 const cardH = Math.min(Math.floor(area.height * 0.48), Math.max(rect.height, 44));
 const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

 if (mode === 'cover') {
  const winW = Math.max(cardW, toolbarW) + pad * 2;
  const winH = cardH + toolbarGap + toolbarH + pad * 2;
  const winX = Math.round(clamp(rect.x - pad, area.x, area.x + area.width - winW));
  const winY = Math.round(clamp(rect.y - pad, area.y, area.y + area.height - winH));
  const cardLeft = Math.round(clamp(rect.x - winX, pad, winW - pad - cardW));
  const cardTop = Math.round(clamp(rect.y - winY, pad, winH - pad - toolbarH - toolbarGap - cardH));
  const toolbarLeft = Math.round(clamp(cardLeft + (cardW - toolbarW) / 2, pad, winW - pad - toolbarW));
  const toolbarTop = cardTop + cardH + toolbarGap;
  return {
   sourceWidth: rect.width,
   sourceHeight: rect.height,
   winBounds: { x: winX, y: winY, width: Math.round(winW), height: Math.round(winH) },
   cardBox: { left: cardLeft, top: cardTop, width: Math.round(cardW), height: Math.round(cardH) },
   cutoutBox: null,
   toolbarBox: { left: toolbarLeft, top: Math.round(toolbarTop) }
  };
 }

 // Compare mode (Youdao style): card stacked directly above original cutout (or below/beside if near screen edge)
 let cardX = rect.x;
 let cardY = rect.y - gap - cardH;
 let compareHeight = cardH;
 let toolbarAboveSource = false;
 const fitsAbove = cardY >= area.y + pad && rect.y + rect.height + toolbarGap + toolbarH + pad <= area.y + area.height;
 if (!fitsAbove) {
  const belowY = rect.y + rect.height + gap;
  if (belowY + cardH + toolbarGap + toolbarH + pad <= area.y + area.height) {
   cardY = belowY;
  } else if (rect.x + rect.width + gap + cardW + pad <= area.x + area.width) {
   cardX = rect.x + rect.width + gap;
   cardY = clamp(rect.y, area.y + pad, area.y + area.height - cardH - toolbarGap - toolbarH - pad);
  } else if (rect.x - gap - cardW >= area.x + pad) {
   cardX = rect.x - gap - cardW;
   cardY = clamp(rect.y, area.y + pad, area.y + area.height - cardH - toolbarGap - toolbarH - pad);
  } else {
   const above = rect.y - gap - (area.y + pad);
   const below = area.y + area.height - pad - belowY - toolbarGap - toolbarH;
   const toolbarFitsBelowSource = rect.y + rect.height + toolbarGap + toolbarH + pad <= area.y + area.height;
   const aboveWithToolbar = above - (toolbarFitsBelowSource ? 0 : toolbarGap + toolbarH);
   // Keep the source visible when a shorter, scrollable card can fit beside it vertically.
   if (Math.max(aboveWithToolbar, below) >= 80) {
    if (aboveWithToolbar >= below) {
     toolbarAboveSource = !toolbarFitsBelowSource;
     compareHeight = Math.min(cardH, aboveWithToolbar);
     cardY = rect.y - gap - compareHeight - (toolbarAboveSource ? toolbarGap + toolbarH : 0);
    } else {
     compareHeight = Math.min(cardH, below);
     cardY = belowY;
    }
   } else {
    cardY = Math.max(area.y + pad, rect.y - gap - cardH);
   }
  }
 }
 cardX = clamp(cardX, area.x + pad, area.x + area.width - cardW - pad);

 const minX = Math.min(rect.x, cardX);
 const maxX = Math.max(rect.x + rect.width, cardX + cardW);
 const minY = Math.min(rect.y, cardY);
 const maxY = Math.max(rect.y + rect.height, cardY + compareHeight);
 const contentW = maxX - minX;
 const winW = Math.min(area.width, Math.max(contentW, toolbarW) + pad * 2);
 const winH = Math.min(area.height, (maxY - minY) + (toolbarAboveSource ? 0 : toolbarGap + toolbarH) + pad * 2);
 const winX = Math.round(clamp(minX - pad, area.x, area.x + area.width - winW));
 const winY = Math.round(clamp(minY - pad, area.y, area.y + area.height - winH));

 const cardBox = { left: Math.round(cardX - winX), top: Math.round(cardY - winY), width: Math.round(cardW), height: Math.round(compareHeight) };
 const cutoutBox = { left: Math.round(rect.x - winX), top: Math.round(rect.y - winY), width: Math.round(rect.width), height: Math.round(rect.height) };
 const toolbarLeft = Math.round(clamp(cutoutBox.left + (cutoutBox.width - toolbarW) / 2, pad, winW - pad - toolbarW));
 const toolbarTop = toolbarAboveSource
  ? cardBox.top + cardBox.height + toolbarGap
  : Math.round(Math.min(winH - pad - toolbarH, Math.max(cardBox.top + cardBox.height, cutoutBox.top + cutoutBox.height) + toolbarGap));
 return {
  sourceWidth: rect.width,
  sourceHeight: rect.height,
  winBounds: { x: winX, y: winY, width: Math.round(winW), height: Math.round(winH) },
  cardBox,
  cutoutBox,
  toolbarBox: { left: toolbarLeft, top: toolbarTop }
 };
}

function showResult(rect, mode, controller) {
 if (resultWindow && !resultWindow.isDestroyed()) resultWindow.close();
 resultRect = rect;
 const layout = computeResultLayout(rect, mode);
 const win = new BrowserWindow({
  x: layout.winBounds.x, y: layout.winBounds.y, width: layout.winBounds.width, height: layout.winBounds.height,
  frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
  resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false,
  webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
 });
 resultWindow = win;
 resultIgnoringMouse = false;
 win.setAlwaysOnTop(true, 'floating');
 win.setVisibleOnAllWorkspaces(true, { visibleOnAllWorkspaces: true });
 win.loadFile(path.join(__dirname, 'renderer', 'translation-result.html'));
 win.once('ready-to-show', () => {
  if (win.isDestroyed() || resultWindow !== win) return;
  win.showInactive();
  if (pointerHookReady()) resultPointerMove(screen.getCursorScreenPoint());
  if (resultData) win.webContents.send('translate-result', { ...resultData, hasScreenshot: resultScreenshots.has(win) });
 });
 win.on('blur', () => { if (!win.isDestroyed()) win.close(); });
 win.on('closed', () => { resultScreenshots.delete(win); if (resultWindow === win) { resultWindow = null; resultData = null; resultRect = null; resultIgnoringMouse = false; if (regionController === controller) { controller.abort(); regionController = null; busy = false; } } });
 return { win, layout };
}
function resultContainsPoint(point) {
 if (!resultWindow || resultWindow.isDestroyed() || !resultWindow.isVisible() || !resultData?.layout) return false;
 const bounds = resultWindow.getBounds();
 const x = point.x - bounds.x, y = point.y - bounds.y;
 const { cardBox, toolbarBox } = resultData.layout;
 const inside = box => box && x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height;
 return inside(cardBox) || inside({ ...toolbarBox, width: 432, height: 40 });
}
function resultPointerMove(point) {
 if (!resultWindow || resultWindow.isDestroyed() || !resultWindow.isVisible() || !resultData?.layout) return;
 const ignore = !resultContainsPoint(point);
 if (ignore !== resultIgnoringMouse) {
  resultIgnoringMouse = ignore;
  resultWindow.setIgnoreMouseEvents(ignore, { forward: true });
 }
}
function resultPointerDown(point) {
 if (resultWindow && !resultWindow.isDestroyed() && resultWindow.isVisible() && !resultContainsPoint(point)) resultWindow.close();
}
function updateResult(win, data) {
 resultData = data;
 if (!win.isDestroyed() && resultWindow === win && !win.webContents.isLoadingMainFrame()) win.webContents.send('translate-result', { ...data, hasScreenshot: resultScreenshots.has(win) });
}
function splitLongBlocks(blocks) {
 const result = [];
 for (const [sourceIndex, block] of blocks.entries()) {
  let remaining = block.text;
  while (remaining.length > 4000) {
   let end = remaining.lastIndexOf(' ', 4000);
   if (end < 2000) end = 4000;
   const lastUnit = remaining.charCodeAt(end - 1);
   if (lastUnit >= 0xD800 && lastUnit <= 0xDBFF) end -= 1;
   result.push({ ...block, sourceIndex, text: remaining.slice(0, end) });
   remaining = remaining.slice(end).trimStart();
  }
  if (remaining) result.push({ ...block, sourceIndex, text: remaining });
 }
 return result;
}
function restoreTranslatedLines(parts, originalBlocks) {
 const lines = new Map();
 for (const part of parts) {
  const { sourceIndex, translated } = part;
  const line = lines.get(sourceIndex);
  if (line) line.translated += ' ' + translated;
  else lines.set(sourceIndex, { ...originalBlocks[sourceIndex], sourceIndex, translated });
 }
 return Array.from(lines.values());
}
async function translateRegion(rect) {
 if (busy) return;
 busy = true;
 const controller = new AbortController();
 regionController = controller;
 const sequence = ++resultSequence;
 const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'peanut-translate-'));
 const image = path.join(folder, 'capture.png');
 const configuredMode = loadConfig().displayMode;
 const mode = configuredMode === 'cover' ? 'cover' : 'compare';
 let win = null;
 let layout = null;
 try {
  const error = await new Promise(resolve => execFile('/usr/sbin/screencapture', ['-x', '-R', `${rect.x},${rect.y},${rect.width},${rect.height}`, image], err => resolve(err)));
  if (error || !fs.existsSync(image)) throw new Error('截图失败，请检查屏幕录制权限。');
  const screenshot = fs.readFileSync(image);
  if (loadConfig().copyScreenshot) clipboard.writeImage(nativeImage.createFromBuffer(screenshot));
  const shown = showResult(rect, mode, controller);
  win = shown.win;
  resultScreenshots.set(win, screenshot);
  layout = shown.layout;
  resultData = { mode, layout };
  const ocr = await invokeHelperRaw({ action: 'ocr_blocks', image }, controller.signal);
  if (sequence !== resultSequence || win.isDestroyed()) return;
  const original = ocr.text;
  const originalBlocks = Array.isArray(ocr.blocks) ? ocr.blocks : [];
  const blocks = splitLongBlocks(originalBlocks);
  updateResult(win, { mode: resultData.mode, layout: resultData.layout, original });

  let translatedText = '';
  let translatedBlocks = [];
  let direction = '英语 ⇄ 中文(简)';
  let translateError = null;

  if (blocks.length > 1) {
   let batchDone = false;
   if (loadConfig().mode === 'api') {
    let acceptingPreviews = true;
    try {
     const batches = [];
     let batch = [];
     let batchLength = 0;
     let batchStart = 0;
     for (const block of blocks) {
      if (batch.length && (batch.length >= 40 || batchLength + block.text.length > 6000)) {
       batches.push({ start: batchStart, blocks: batch });
       batchStart += batch.length;
       batch = [];
       batchLength = 0;
      }
      batch.push(block);
      batchLength += block.text.length;
     }
     if (batch.length) batches.push({ start: batchStart, blocks: batch });
     const previews = [];
     const previewDirection = /[\u4e00-\u9fff]/.test(original) ? '中文(简) ⇄ 英语' : '英语 ⇄ 中文(简)';
     const updateBatch = (batch, items) => {
      if (!acceptingPreviews || controller.signal.aborted || sequence !== resultSequence || win.isDestroyed()) return;
      items.forEach((translated, i) => {
       if (translated) previews[batch.start + i] = { ...batch.blocks[i], translated };
      });
      const ready = restoreTranslatedLines(previews.filter(Boolean), originalBlocks);
      if (!ready.length) return;
      updateResult(win, {
       mode: resultData.mode, layout: resultData.layout, original,
       translated: ready.map(block => block.translated).join('\n'),
       blocks: ready, direction: previewDirection, inProgress: true
      });
     };
     const translatedBatches = [];
     for (let i = 0; i < batches.length; i += 4) {
      const results = await Promise.all(batches.slice(i, i + 4).map(batch =>
       translateBlocksViaAPI(batch.blocks, controller.signal, items => updateBatch(batch, items))));
      translatedBatches.push(...results);
     }
     const batchResult = translatedBatches.every(Boolean) ? {
      items: translatedBatches.flatMap(result => result.items),
      direction: translatedBatches[0].direction
     } : null;
     if (sequence !== resultSequence || win.isDestroyed()) return;
     if (batchResult) {
      translatedBlocks = blocks.map((b, i) => ({ ...b, translated: batchResult.items[i] || b.text }));
      direction = batchResult.direction;
      batchDone = true;
     }
    } catch (batchErr) {
     translateError = batchErr.message || 'API 翻译失败。';
     batchDone = true;
    } finally {
     acceptingPreviews = false;
    }
   }
   if (!batchDone) {
    const results = [];
    for (let i = 0; i < blocks.length; i += 4) {
     results.push(...await Promise.all(blocks.slice(i, i + 4).map(b => translate(b.text, controller.signal))));
    }
    if (sequence !== resultSequence || win.isDestroyed()) return;
    const firstErr = results.find(r => r.error);
    if (firstErr) {
     translateError = firstErr.error;
    } else {
     translatedBlocks = blocks.map((b, i) => ({ ...b, translated: results[i].text || b.text }));
     const dirRes = results.find(r => r.direction);
     if (dirRes) direction = dirRes.direction;
    }
   }
  } else {
   const res = await translate(original, controller.signal, partial => {
    if (controller.signal.aborted || sequence !== resultSequence || win.isDestroyed()) return;
    const current = resultWindow === win ? resultData : null;
    updateResult(win, { mode: current?.mode || mode, layout: current?.layout || layout, original, translated: partial, blocks: blocks.length === 1 ? [{ ...blocks[0], translated: partial }] : [], direction: /[\u4e00-\u9fff]/.test(original) ? '中文(简) ⇄ 英语' : '英语 ⇄ 中文(简)', inProgress: true });
   });
   if (sequence !== resultSequence || win.isDestroyed()) return;
   if (res.error) translateError = res.error;
   else {
    translatedText = res.text;
    direction = res.direction || direction;
    if (blocks.length === 1) translatedBlocks = [{ ...blocks[0], translated: res.text }];
   }
  }
  if (controller.signal.aborted || sequence !== resultSequence || win.isDestroyed()) return;
  if (translatedBlocks.length) {
   translatedBlocks = restoreTranslatedLines(translatedBlocks, originalBlocks);
   translatedText = translatedBlocks.map(block => block.translated).join('\n');
  }
  const current = resultWindow === win ? resultData : null;
  updateResult(win, { mode: current?.mode || mode, layout: current?.layout || layout, original, translated: translatedText, blocks: translatedBlocks, direction, error: translateError });
 } catch (error) {
  if (controller.signal.aborted || sequence !== resultSequence) return;
  if (!win) { const shown = showResult(rect, mode, controller); win = shown.win; layout = shown.layout; }
  if (sequence === resultSequence && !win.isDestroyed()) updateResult(win, { mode, layout, error: error.message || '截图识字失败。' });
 } finally { fs.rmSync(folder, { recursive: true, force: true }); if (regionController === controller) { regionController = null; busy = false; } }
}
function onGestureEvent(event) {
 if (event.type === 'pointerdown') { resultPointerDown({ x: event.x, y: event.y }); return; }
 if (event.type === 'cancel') { gestureStart = null; return; }
 if (event.type === 'down') { gestureStart = { x: event.x, y: event.y }; return; }
 if (event.type === 'up' && gestureStart) {
  const rect = { x: Math.min(gestureStart.x, event.x), y: Math.min(gestureStart.y, event.y), width: Math.abs(gestureStart.x - event.x), height: Math.abs(gestureStart.y - event.y) };
  gestureStart = null;
  if (rect.width >= 8 && rect.height >= 8) setTimeout(() => { void translateRegion(rect); }, 30);
 }
}
function stopGesture() {
 if (gestureProcess) { gestureProcess.kill(); gestureProcess = null; }
 gestureBuffer = ''; gestureStart = null;
}
async function startGesture(keys) {
 stopGesture(); gestureProblem = '';
 if (!keys.length) return true;
 return new Promise(resolve => {
  let settled = false;
  const child = spawn(gestureHelper(), keys, { stdio: ['ignore', 'pipe', 'ignore'] });
  gestureProcess = child;
  const finish = success => { if (!settled) { settled = true; clearTimeout(timer); resolve(success); } };
  const timer = setTimeout(() => { gestureProblem = '鼠标快捷方式启动失败。'; if (gestureProcess === child) stopGesture(); finish(false); }, 3000);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
   if (gestureProcess !== child) return;
   gestureBuffer += chunk;
   let end;
   while ((end = gestureBuffer.indexOf('\n')) >= 0) {
    const line = gestureBuffer.slice(0, end); gestureBuffer = gestureBuffer.slice(end + 1);
    try { const event = JSON.parse(line); if (event.type === 'ready') finish(true); else if (event.type === 'permission') { gestureProblem = '鼠标快捷方式需要在系统设置中允许花生使用辅助功能。'; finish(false); } else onGestureEvent(event); } catch { /* ignore malformed helper output */ }
   }
  });
  child.on('error', () => { gestureProblem = '鼠标快捷方式启动失败。'; finish(false); });
  child.on('close', () => { if (gestureProcess === child) { gestureProcess = null; gestureStart = null; } if (!settled) { gestureProblem = gestureProblem || '鼠标快捷方式启动失败。'; finish(false); } });
 });
}

async function saveTranslationConfig(patch) {
 const previous = loadConfig();
 const config = { ...previous, ...patch };
 const mode = config.mode === 'api' ? 'api' : 'local';
 const endpoint = String(config.endpoint || '').trim().slice(0, 2048);
 const model = String(config.model || '').trim().slice(0, 200);
 const keys = Array.isArray(config.gesture) ? [...new Set(config.gesture)] : [];
 if (keys.length > 2 || keys.some(k => !validGestureKey(k))) return { error: '请录入一个或两个不同的键。' };
 if (patch.key && !safeStorage.isEncryptionAvailable()) return { error: '系统安全存储不可用，无法保存密钥。' };
 if (patch.mode === 'api') {
  let url;
  try { url = new URL(endpoint); } catch { return { error: '请输入完整的 API 地址。' }; }
  const local = isLocalHost(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return { error: '远程 API 地址需要使用 HTTPS。' };
  if (!model || (!local && !previous.hasKey && !patch.key)) return { error: '请填写模型名称和密钥。' };
 }
 const changesShortcut = Object.hasOwn(patch, 'gesture');
 if (changesShortcut && !await startGesture(keys)) {
  const error = gestureProblem;
  const oldKeys = Array.isArray(previous.gesture) ? previous.gesture : [];
  if (oldKeys.length <= 2 && oldKeys.every(validGestureKey)) await startGesture(oldKeys);
  gestureProblem = error;
  return { error };
 }
 try {
  if (patch.key) fs.writeFileSync(secretFile(), safeStorage.encryptString(String(patch.key)), { mode: 0o600 });
  const next = { mode, endpoint, model, gesture: keys, copyScreenshot: config.copyScreenshot === true, displayMode: config.displayMode === 'cover' ? 'cover' : 'compare' };
  const temporary = configFile() + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, configFile());
  return loadConfig();
 } catch {
  if (changesShortcut && Array.isArray(previous.gesture)) await startGesture(previous.gesture);
  return { error: '设置保存失败，请重试。' };
 }
}

function registerTranslation(isPointerHookReady = () => false) {
 pointerHookReady = isPointerHookReady;
 ipcMain.handle('translate-result-copy-image', e => {
  if (!resultWindow || resultWindow.isDestroyed() || resultWindow.webContents !== e.sender) return false;
  const buffer = resultScreenshots.get(resultWindow);
  if (!buffer) return false;
  const image = nativeImage.createFromBuffer(buffer);
  if (image.isEmpty()) return false;
  clipboard.writeImage(image);
  return true;
 });
 ipcMain.on('translate-result-copy', (e, text) => {
  if (resultWindow && !resultWindow.isDestroyed() && e.sender === resultWindow.webContents && resultData?.translated === text) clipboard.writeText(text);
 });
 ipcMain.on('translate-result-detail', e => {
  if (!resultWindow || resultWindow.isDestroyed() || e.sender !== resultWindow.webContents) return;
  const data = resultData;
  openTranslation(false, null, data?.original ? { text: data.original, translated: data.translated, error: data.error } : null);
 });
 ipcMain.on('translate-result-mode', (e, nextMode) => {
  if (!resultWindow || resultWindow.isDestroyed() || e.sender !== resultWindow.webContents || !resultRect || !resultData) return;
  const mode = nextMode === 'cover' ? 'cover' : 'compare';
  const layout = computeResultLayout(resultRect, mode);
  resultWindow.setBounds(layout.winBounds);
  updateResult(resultWindow, { ...resultData, mode, layout });
 });
 ipcMain.handle('translate-config-get', e => validSender(e) ? loadConfig() : null);
 ipcMain.handle('translate-config-save', (e, patch) => {
  if (!validSender(e) || !patch || typeof patch !== 'object') return { error: '无权更改设置。' };
  configWrite = configWrite.then(() => saveTranslationConfig(patch)).catch(() => ({ error: '设置保存失败，请重试。' }));
  return configWrite;
 });
 ipcMain.handle('translate-capture', e => validSender(e) ? capture(windowRef) : { error: '无权截图。' });
 ipcMain.handle('translate-text', async (e, text) => {
  if (!validSender(e)) return { error: '无权翻译。' };
  textController?.abort();
  const controller = new AbortController();
  textController = controller;
  try { return await translate(text, controller.signal); }
  finally { if (textController === controller) textController = null; }
 });
 ipcMain.on('translate-text-cancel', e => { if (validSender(e)) textController?.abort(); });
 const saved = loadConfig().gesture;
 if (Array.isArray(saved) && saved.length > 0 && saved.length <= 2 && saved.every(validGestureKey)) void startGesture(saved);
 app.on('before-quit', stopGesture);
}
function positionTranslation(win, rect) {
 if (!rect) return;
 const area = screen.getDisplayNearestPoint({ x: rect.x, y: rect.y }).workArea;
 const [width, height] = win.getSize();
 let x = rect.x + rect.width + 12;
 if (x + width > area.x + area.width) x = rect.x - width - 12;
 x = Math.max(area.x, Math.min(x, area.x + area.width - width));
 const y = Math.max(area.y, Math.min(rect.y, area.y + area.height - height));
 win.setPosition(Math.round(x), Math.round(y));
}
function openTranslation(captureNow = false, nearRect = null, ocrResult = null) {
 if (process.platform !== 'darwin') return;
 if (windowRef && !windowRef.isDestroyed()) { positionTranslation(windowRef, nearRect); windowRef.show(); windowRef.focus(); if (captureNow) windowRef.webContents.send('translate-capture-start'); if (ocrResult) windowRef.webContents.send('translate-ocr-result', ocrResult); return; }
 windowRef = new BrowserWindow({ width: 460, height: 580, minWidth: 320, minHeight: 400, title: '花生翻译', backgroundColor: nativeTheme.shouldUseDarkColors ? '#25231f' : '#f6f4ef', show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } });
 positionTranslation(windowRef, nearRect);
 windowRef.loadFile(path.join(__dirname, 'renderer', 'translation.html'));
 windowRef.once('ready-to-show', () => { if (windowRef && !windowRef.isDestroyed()) { windowRef.show(); if (captureNow) windowRef.webContents.send('translate-capture-start'); if (ocrResult) windowRef.webContents.send('translate-ocr-result', ocrResult); } });
 windowRef.on('closed', () => { textController?.abort(); windowRef = null; });
}
module.exports = { registerTranslation, openTranslation, resultPointerMove, resultPointerDown };
