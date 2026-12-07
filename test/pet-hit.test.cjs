/* 带位移补偿的命中测试：头跟着视线动、拖窗时身体上下晃，命中点要先反向补偿。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const PETHIT = require('../renderer/pet/hit.js');

const W = 640, H = 848;

/* 一张只在头部区域（y < 400）有狗的掩码：1/8 分辨率 80×106，头宽只有 32px。 */
function headOnlyMask() {
  const mw = 80, mh = 106;
  const mask = new Uint8Array(mw * mh);
  for (let my = 0; my < 50; my++) {
    for (let mx = 38; mx <= 41; mx++) mask[my * mw + mx] = 1;
  }
  return { mask, mw, mh };
}

test('静止：无位移时等价于直接采样', () => {
  const m = headOnlyMask();
  assert.equal(PETHIT.sampleWithShift(m, 320, 200, W, H, null), true);
  assert.equal(PETHIT.sampleWithShift(m, 320, 600, W, H, null), false);
});

test('头部：头向右移 40px 后，原来位置不再命中，新位置命中', () => {
  const m = headOnlyMask();
  const shift = { headDx: 40, headDy: 0, bodyDy: 0, neckY: 400 };
  assert.equal(PETHIT.sampleWithShift(m, 320, 200, W, H, shift), false);
  assert.equal(PETHIT.sampleWithShift(m, 360, 200, W, H, shift), true);
});

test('颈部以下：头部位移不参与补偿', () => {
  const m = headOnlyMask();
  const shift = { headDx: 40, headDy: 0, bodyDy: 0, neckY: 400 };
  assert.equal(PETHIT.sampleWithShift(m, 320, 500, W, H, shift), false);
});

test('身体：拖窗造成的整体位移对全身生效', () => {
  const mw = 80, mh = 106;
  const mask = new Uint8Array(mw * mh);
  // 身体只占 y 560–600 这一条，位移后必须重新对位置才命中。
  for (let my = 70; my <= 74; my++) for (let mx = 20; mx < 60; mx++) mask[my * mw + mx] = 1;
  const m = { mask, mw, mh };
  const shift = { headDx: 0, headDy: 0, bodyDy: -24, neckY: 400 };
  assert.equal(PETHIT.sampleWithShift(m, 320, 580, W, H, null), true);
  assert.equal(PETHIT.sampleWithShift(m, 320, 580, W, H, shift), false);
  assert.equal(PETHIT.sampleWithShift(m, 320, 556, W, H, shift), true);
});

test('越界与缺掩码：一律不命中', () => {
  const m = headOnlyMask();
  assert.equal(PETHIT.sampleWithShift(m, -5, 200, W, H, null), false);
  assert.equal(PETHIT.sampleWithShift(m, 320, 900, W, H, null), false);
  assert.equal(PETHIT.sampleWithShift(null, 320, 200, W, H, null), false);
});
