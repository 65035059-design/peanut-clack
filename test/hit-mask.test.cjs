/* 像素命中模块测试：node --test test/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMask, layoutToFrame, sampleMask, isOverDog } = require('../renderer/hit-mask.js');

// 1.0 倍窗口的真实布局：窗口 460×560，图片区 top 70 / 高 452，帧 640×848。
const LAYOUT = { winW: 460, wrapTop: 70, wrapHeight: 452, frameW: 640, frameH: 848, maxImageWidth: 460 };

// 合成一张帧：整张透明，只在中间画一块不透明方块（模拟狗）。
function syntheticFrame(width, height, box) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) rgba[(y * width + x) * 4 + 3] = 255;
  }
  return rgba;
}

test('掩码：实心区命中，透明区不命中', () => {
  const rgba = syntheticFrame(640, 848, { x0: 200, y0: 300, x1: 440, y1: 700 });
  const m = buildMask(rgba, 640, 848);
  assert.equal(m.mw, 80);
  assert.equal(m.mh, 106);
  assert.equal(sampleMask(m, 320, 500, 640, 848), true, '方块中心应命中');
  assert.equal(sampleMask(m, 40, 40, 640, 848), false, '左上角应穿透');
  assert.equal(sampleMask(m, -5, 500, 640, 848), false, '越界应穿透');
  assert.equal(sampleMask(m, 320, 900, 640, 848), false, '越界应穿透');
});

test('掩码：scale=1 时按单像素判定', () => {
  const rgba = syntheticFrame(8, 8, { x0: 3, y0: 3, x1: 5, y1: 5 });
  const m = buildMask(rgba, 8, 8, 1);
  assert.equal(m.mw, 8);
  assert.equal(sampleMask(m, 3.5, 3.5, 8, 8), true);
  assert.equal(sampleMask(m, 1.5, 1.5, 8, 8), false);
});

test('布局换算：图片水平居中，宽高按帧比例', () => {
  const p = layoutToFrame(230, 70 + 226, LAYOUT);
  assert.ok(Math.abs(p.imgW - (452 * 640) / 848) < 1e-6, `imgW=${p.imgW}`);
  assert.ok(Math.abs(p.x0 - (460 - p.imgW) / 2) < 1e-6, `x0=${p.x0}`);
  assert.ok(Math.abs(p.fx - 320) < 1e-6, `fx=${p.fx}`);
  assert.ok(Math.abs(p.fy - 424) < 1e-6, `fy=${p.fy}`);
});

test('旧矩形的空白死区现在会穿透', () => {
  // 狗只占中间一块；旧判定是 x∈[16%,84%] × y∈[16%,96%] 的矩形。
  const rgba = syntheticFrame(640, 848, { x0: 200, y0: 300, x1: 440, y1: 700 });
  const m = buildMask(rgba, 640, 848);
  // 旧矩形内的点：窗口宽 460 的 20% 处（狗左侧空白），高度 20% 处。
  const lx = 460 * 0.2;
  const ly = 560 * 0.2;
  const oldInDog = lx >= 460 * 0.16 && lx <= 460 * 0.84 && ly >= 560 * 0.16 && ly <= 560 * 0.96;
  assert.equal(oldInDog, true, '该点落在旧矩形内');
  assert.equal(isOverDog(m, lx, ly, LAYOUT), false, '按掩码应穿透');
  // 狗身上的一点：窗口中心、图片区中部。
  assert.equal(isOverDog(m, 230, 70 + 226, LAYOUT), true, '狗身上应命中');
});

test('掩码缺失时返回未命中', () => {
  assert.equal(isOverDog(null, 230, 300, LAYOUT), false);
  assert.equal(sampleMask(null, 100, 100, 640, 848), false);
});
