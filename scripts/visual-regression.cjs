// 视觉回归：渲染固定姿势表 → 截图 → 与基准 PNG 逐像素比对，差异超阈值即失败。
//
// 用法：
//   npx electron scripts/visual-regression.cjs            与基准比对（CI 用）
//   npx electron scripts/visual-regression.cjs --update   重写基准（确认画面变化是预期改动后再跑）
//
// 基准放在 test/visual-baselines/<姿势>.png。截图统一缩放到 230×280 再比，
// 这样不同机器的屏幕缩放倍数不会造成假差异。
// 判定：任一通道差值 > 24 的像素占比必须 < 0.5%。
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE_DIR = path.join(ROOT, 'test', 'visual-baselines');
const OUT_DIR = path.join(ROOT, '.tmp', 'visual-regression');
const UPDATE = process.argv.includes('--update');
const SIZE = { width: 230, height: 280 };
const CHANNEL_TOLERANCE = 24;
const MAX_DIFF_RATIO = 0.005;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 姿势表：setup 是页面里执行的准备动作。截图前会等引擎完全静止（见下方 settled 轮询）。
const POSES = [
  { name: 'idle', setup: `p.engineFrame('idle'); p.engineSetGaze(0, 0);` },
  { name: 'gaze-left', setup: `p.engineFrame('idle'); p.engineSetGaze(-1, 0);` },
  { name: 'gaze-right', setup: `p.engineFrame('idle'); p.engineSetGaze(1, 0);` },
  { name: 'gaze-up', setup: `p.engineFrame('idle'); p.engineSetGaze(0, -1);` },
  { name: 'gaze-down', setup: `p.engineFrame('idle'); p.engineSetGaze(0, 1);` },
  { name: 'gaze-diagonal', setup: `p.engineFrame('idle'); p.engineSetGaze(0.7, -0.5);` },
  { name: 'tilt-right', setup: `p.engineFrame('idle'); p.engineSetGaze(1, 0);` },
  { name: 'tilt-left', setup: `p.engineFrame('idle'); p.engineSetGaze(-1, 0);` },
  { name: 'happy', setup: `p.engineSetGaze(0, 0); p.engineFrame('happy');` },
  { name: 'yawn', setup: `p.engineSetGaze(0, 0); p.engineFrame('yawn');` },
  { name: 'scratch-ear', setup: `p.engineSetGaze(0, 0); p.engineFrame('scratch-ear');` },
];

function bitmapOf(pngBuffer) {
  const img = nativeImage.createFromBuffer(pngBuffer);
  if (img.isEmpty()) return null;
  return img.resize({ width: SIZE.width, height: SIZE.height, quality: 'best' }).toBitmap();
}

function diffRatio(a, b) {
  if (a.length !== b.length) return 1;
  let bad = 0;
  const pixels = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
      Math.abs(a[i + 3] - b[i + 3]),
    );
    if (d > CHANNEL_TOLERANCE) bad++;
  }
  return bad / pixels;
}

app.whenReady().then(async () => {
  fs.mkdirSync(BASE_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const win = new BrowserWindow({
    width: 460, height: 560, transparent: true, frame: false, show: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  const errors = [];
  win.webContents.on('console-message', (e, level, message) => {
    if (level >= 3) errors.push(message);
  });
  await win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  const ev = (code) => win.webContents.executeJavaScript(code);

  // 等引擎接管，并冻结闲时动作与眨眼，保证每次渲染的姿势完全一致
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    await sleep(250);
    ready = await ev(`!!(window.__peanutProbe && window.__peanutProbe.engineOn())`);
  }
  if (!ready) {
    console.error('引擎没有接管，无法做视觉回归');
    app.exit(2);
    return;
  }
  await ev(`window.__peanutProbe.freezeIdle(true); 'ok'`);
  // 裸窗口没有 preload，页面会进演示模式：真实光标一动就覆盖我们设定的视线，敲键还会压爪子。
  // 在捕获阶段把输入事件全部拦掉，保证每次渲染的姿势完全由姿势表决定。
  await ev(`(() => {
    const block = (e) => e.stopImmediatePropagation();
    for (const type of ['pointermove', 'mousemove', 'pointerdown', 'mousedown', 'keydown', 'keyup']) {
      window.addEventListener(type, block, true);
    }
    return 'ok';
  })()`);

  // 只截狗的画布区域：演示横幅、控制台款式、状态灯都不在比对范围内。
  const rect = await ev(`(() => {
    const r = document.getElementById('pet-gl').getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
  })()`);
  if (rect.width < 50 || rect.height < 50) {
    console.error('拿不到画布区域，无法做视觉回归', rect);
    app.exit(2);
    return;
  }

  const results = [];
  for (const pose of POSES) {
    await ev(`(() => { const p = window.__peanutProbe; ${pose.setup}; return 'ok'; })()`);
    // 等引擎自己停下来再截图：所有弹簧静止、渲染循环停掉（engineStats().running === false）。
    // 固定等 N 秒不够稳：输入后 15 秒内引擎会一直轻微呼吸、摆尾、视线微晃（idle 窗口），
    // 截到窗口内就会和基准有细微差别。所以上限给 25 秒，覆盖 15 秒窗口 + 弹簧收敛。
    let settled = false;
    for (let waited = 0; waited < 25000 && !settled; waited += 250) {
      await sleep(250);
      settled = await ev('window.__peanutProbe.engineStats().running === false');
    }
    if (!settled) console.log(`WARN    ${pose.name}  25 秒内没静止，按当前画面截图`);
    const png = (await win.webContents.capturePage(rect)).toPNG();
    fs.writeFileSync(path.join(OUT_DIR, `${pose.name}.png`), png);
    const current = bitmapOf(png);
    const basePath = path.join(BASE_DIR, `${pose.name}.png`);

    if (UPDATE) {
      // 基准存缩放后的版本：比对本来就是在这个尺寸上做的，存小图不丢信息，仓库也不臃肿。
      fs.writeFileSync(basePath, nativeImage.createFromBuffer(png).resize({ width: SIZE.width, height: SIZE.height, quality: 'best' }).toPNG());
      results.push({ name: pose.name, status: 'updated' });
      console.log(`UPDATE  ${pose.name}`);
      continue;
    }
    if (!fs.existsSync(basePath)) {
      results.push({ name: pose.name, status: 'missing-baseline' });
      console.log(`FAIL    ${pose.name}  没有基准，先跑一次 --update`);
      continue;
    }
    const baseline = bitmapOf(fs.readFileSync(basePath));
    if (!current || !baseline) {
      results.push({ name: pose.name, status: 'decode-failed' });
      console.log(`FAIL    ${pose.name}  截图或基准解不开`);
      continue;
    }
    const ratio = diffRatio(baseline, current);
    const pass = ratio < MAX_DIFF_RATIO;
    results.push({ name: pose.name, status: pass ? 'pass' : 'diff', ratio });
    console.log(`${pass ? 'PASS' : 'FAIL'}    ${pose.name}  差异像素占比 ${(ratio * 100).toFixed(3)}%`);
  }

  const failed = results.filter((r) => r.status !== 'pass' && r.status !== 'updated');
  console.log(`\n合计 ${results.length} 个姿势，${UPDATE ? '已重写基准' : `失败 ${failed.length} 个`}`);
  if (errors.length) console.log('渲染进程报错：', errors.slice(0, 5));
  app.exit(failed.length || errors.length ? 1 : 0);
});
