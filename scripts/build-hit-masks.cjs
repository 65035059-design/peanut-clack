// 离线预计算 assets/dogs/ 全部基础帧与 AI 片段帧的 1/8 alpha 点击穿透掩码 + 骨架网格并集覆盖，
// 输出紧凑清单 renderer/pet/hit-mask-manifest.js，解除前端点击穿透与骨架建网对全量预解码 120 张原图的依赖。
// Mac + Windows 通用：优先比对源文件指纹跳过无变化重算；需要重算时复用 devDependencies 中的 Electron 离屏解码 WebP。
'use strict';

const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const HIT = require('../renderer/hit-mask.js');
const RIG = require('../renderer/pet/rig.js');

const ROOT = path.join(__dirname, '..');
const FRAMES_DIR = path.join(ROOT, 'assets/dogs/frames-normalized');
const CLIPS_DIR = path.join(ROOT, 'assets/dogs/clips');
const OUT = path.join(ROOT, 'renderer/pet/hit-mask-manifest.js');

const FRAME_W = RIG.W;
const FRAME_H = RIG.H;
const MASK_W = Math.floor(FRAME_W / HIT.MASK_SCALE);
const MASK_H = Math.floor(FRAME_H / HIT.MASK_SCALE);

function collectFrameEntries() {
  const entries = [];
  if (fs.existsSync(FRAMES_DIR)) {
    for (const file of fs.readdirSync(FRAMES_DIR).sort()) {
      if (!file.endsWith('.webp')) continue;
      const name = file.replace(/^peanut-/, '').replace(/\.webp$/, '');
      const fullPath = path.join(FRAMES_DIR, file);
      entries.push({ name, relPath: `assets/dogs/frames-normalized/${file}`, fullPath });
    }
  }
  if (fs.existsSync(CLIPS_DIR)) {
    for (const clip of fs.readdirSync(CLIPS_DIR).sort()) {
      const manifestPath = path.join(CLIPS_DIR, clip, 'manifest.json');
      if (!fs.existsSync(manifestPath)) continue;
      let def;
      try { def = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { continue; }
      if (!Array.isArray(def.frames)) continue;
      def.frames.forEach((file, idx) => {
        const fullPath = path.join(CLIPS_DIR, clip, file);
        if (!fs.existsSync(fullPath)) return;
        const name = `clip-${clip}-${String(idx + 1).padStart(2, '0')}`;
        entries.push({ name, relPath: `assets/dogs/clips/${clip}/${file}`, fullPath });
      });
    }
  }
  return entries;
}

function computeSourceHash(entries) {
  const h = crypto.createHash('sha256');
  h.update(`v1:${FRAME_W}x${FRAME_H}:scale=${HIT.MASK_SCALE}:th=${HIT.ALPHA_THRESHOLD}:cov=${HIT.COVERAGE}\n`);
  for (const item of entries) {
    const stat = fs.statSync(item.fullPath);
    h.update(`${item.name}|${item.relPath}|${stat.size}\n`);
  }
  return h.digest('hex').slice(0, 24);
}

function buildManifestDataFromRgbaMap(rgbaByName, sourceHash) {
  const masks = {};
  const unionCover = RIG.createCoverage();
  for (const name of Object.keys(rgbaByName).sort()) {
    const rgba = rgbaByName[name];
    const built = HIT.buildMask(rgba, FRAME_W, FRAME_H, HIT.MASK_SCALE);
    masks[name] = HIT.packMask(built);
    RIG.accumulateCoverage(unionCover, rgba, FRAME_W, FRAME_H);
  }
  return {
    version: 1,
    sourceHash: sourceHash || '',
    frameW: FRAME_W,
    frameH: FRAME_H,
    mw: MASK_W,
    mh: MASK_H,
    rigCols: RIG.COLS,
    rigRows: RIG.ROWS,
    meshCover: HIT.packBits(unionCover),
    masks,
  };
}

function serializeManifest(data) {
  return `/* 由 scripts/build-hit-masks.cjs 生成，不要手改。
 * 来源：assets/dogs/frames-normalized/*.webp 与 assets/dogs/clips/<name>/*.webp。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_HIT_MASK_MANIFEST = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  return ${JSON.stringify(data, null, 2)};
}));
`;
}

function isUpToDate(expectedHash, expectedCount) {
  if (!fs.existsSync(OUT)) return false;
  try {
    delete require.cache[require.resolve(OUT)];
    const existing = require(OUT);
    return existing
      && existing.version === 1
      && existing.sourceHash === expectedHash
      && existing.mw === MASK_W
      && existing.mh === MASK_H
      && existing.masks
      && Object.keys(existing.masks).length === expectedCount;
  } catch {
    return false;
  }
}

async function runElectronWorker() {
  const { app, BrowserWindow } = require('electron');
  if (app.dock && typeof app.dock.hide === 'function') app.dock.hide();
  await app.whenReady();
  const entries = collectFrameEntries();
  const sourceHash = computeSourceHash(entries);

  const win = new BrowserWindow({
    width: 64,
    height: 64,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });
  await win.loadURL('about:blank');

  const masks = {};
  const unionCover = RIG.createCoverage();
  const batchSize = 24;

  for (let i = 0; i < entries.length; i += batchSize) {
    const batch = entries.slice(i, i + batchSize).map((e) => ({
      name: e.name,
      b64: fs.readFileSync(e.fullPath).toString('base64'),
    }));
    const decodedBatch = await win.webContents.executeJavaScript(`(async () => {
      const items = ${JSON.stringify(batch)};
      const W = ${FRAME_W}, H = ${FRAME_H};
      const maskScale = ${HIT.MASK_SCALE};
      const alphaTh = ${HIT.ALPHA_THRESHOLD};
      const needMask = maskScale * maskScale * ${HIT.COVERAGE};
      const mw = ${MASK_W}, mh = ${MASK_H};
      const cell = ${RIG.CELL}, cols = ${RIG.COLS}, rows = ${RIG.ROWS};
      const rigTh = ${RIG.ALPHA_THRESHOLD}, needCover = cell * cell * ${RIG.COVER};
      const canvas = new OffscreenCanvas(W, H);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const out = [];
      for (const item of items) {
        const bin = atob(item.b64);
        const bytes = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(bmp, 0, 0, W, H);
        bmp.close();
        const rgba = ctx.getImageData(0, 0, W, H).data;
        const mask = new Uint8Array(mw * mh);
        for (let my = 0; my < mh; my++) {
          for (let mx = 0; mx < mw; mx++) {
            let n = 0;
            for (let dy = 0; dy < maskScale; dy++) {
              const y = my * maskScale + dy;
              const off = y * W;
              for (let dx = 0; dx < maskScale; dx++) {
                if (rgba[(off + mx * maskScale + dx) * 4 + 3] > alphaTh) n++;
              }
            }
            mask[my * mw + mx] = n > needMask ? 1 : 0;
          }
        }
        const cover = new Uint8Array(cols * rows);
        for (let r = 0; r < rows; r++) {
          const y0 = r * cell, y1 = Math.min(H, y0 + cell);
          for (let c = 0; c < cols; c++) {
            const x0 = c * cell, x1 = Math.min(W, x0 + cell);
            let n = 0;
            for (let y = y0; y < y1; y++) {
              const off = y * W;
              for (let x = x0; x < x1; x++) if (rgba[(off + x) * 4 + 3] > rigTh) n++;
            }
            if (n > needCover) cover[r * cols + c] = 1;
          }
        }
        out.push({ name: item.name, mask: Array.from(mask), cover: Array.from(cover) });
      }
      return out;
    })()`);

    for (const item of decodedBatch) {
      masks[item.name] = HIT.packBits(Uint8Array.from(item.mask));
      for (let j = 0; j < unionCover.length; j++) {
        if (item.cover[j]) unionCover[j] = 1;
      }
    }
  }

  win.destroy();
  const data = {
    version: 1,
    sourceHash,
    frameW: FRAME_W,
    frameH: FRAME_H,
    mw: MASK_W,
    mh: MASK_H,
    rigCols: RIG.COLS,
    rigRows: RIG.ROWS,
    meshCover: HIT.packBits(unionCover),
    masks,
  };
  fs.writeFileSync(OUT, serializeManifest(data));
  console.log(`hit-mask-manifest.js：${Object.keys(masks).length} 帧掩码已生成`);
  app.exit(0);
}

function runMain() {
  const force = process.argv.includes('--force');
  const entries = collectFrameEntries();
  const sourceHash = computeSourceHash(entries);
  if (!force && isUpToDate(sourceHash, entries.length)) {
    console.log(`hit-mask-manifest.js：${entries.length} 帧掩码未变化，跳过重算`);
    return;
  }
  const electronBin = require('electron');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(electronBin, [__filename, '--worker'], { stdio: 'inherit', env });
}

if (process.versions.electron && process.argv.includes('--worker')) {
  runElectronWorker().catch((err) => {
    console.error('生成点击穿透掩码失败：', err);
    require('electron').app.exit(1);
  });
} else if (require.main === module) {
  runMain();
}

module.exports = {
  FRAME_W,
  FRAME_H,
  MASK_W,
  MASK_H,
  collectFrameEntries,
  computeSourceHash,
  buildManifestDataFromRgbaMap,
  serializeManifest,
};
