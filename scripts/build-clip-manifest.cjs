// 扫描 assets/dogs/clips/<name>/manifest.json，生成 renderer/pet/clip-manifest.js。
// 片段帧由 scripts/process-clip.py 产出；这个清单让渲染端知道有哪些片段、每段多少帧、什么帧率。
// 没有片段时生成空清单，渲染端照常工作。
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CLIPS_DIR = path.join(ROOT, 'assets/dogs/clips');
const OUT = path.join(ROOT, 'renderer/pet/clip-manifest.js');

const clips = {};
if (fs.existsSync(CLIPS_DIR)) {
  for (const name of fs.readdirSync(CLIPS_DIR).sort()) {
    const manifestPath = path.join(CLIPS_DIR, name, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;
    let def;
    try {
      def = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      console.error(`片段 ${name} 的 manifest.json 解析失败：${err.message}`);
      process.exitCode = 1;
      continue;
    }
    if (!Array.isArray(def.frames) || !def.frames.length) continue;
    const missing = def.frames.filter((file) => !fs.existsSync(path.join(CLIPS_DIR, name, file)));
    if (missing.length) {
      console.error(`片段 ${name} 缺帧：${missing.join(', ')}`);
      process.exitCode = 1;
      continue;
    }
    clips[name] = { fps: def.fps || 12, frames: def.frames };
  }
}

const body = `/* 由 scripts/build-clip-manifest.cjs 生成，不要手改。
 * 来源：assets/dogs/clips/<name>/manifest.json（scripts/process-clip.py 产出）。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_CLIP_MANIFEST = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  return ${JSON.stringify({ clips }, null, 2)};
}));
`;

fs.writeFileSync(OUT, body);
console.log(`clip-manifest.js：${Object.keys(clips).length} 个片段`);
