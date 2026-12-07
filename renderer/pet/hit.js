/* 花生桌宠 · 带位移补偿的像素命中（v0.17.0 S1）。
 * S0 的掩码按「当前帧的静止轮廓」判定；S1 的头会跟着视线平移、身体会跟着拖窗晃动，
 * 所以命中前先把查询点按当前位移反向补偿，再去采样掩码。
 * 浏览器里挂到 window.PEANUT_PETHIT；Node 里可 require，供 test/ 下的测试使用。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_PETHIT = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function sampleMask(m, fx, fy, frameW, frameH) {
    if (!m || fx < 0 || fy < 0 || fx >= frameW || fy >= frameH) return false;
    const mx = Math.min(m.mw - 1, Math.floor((fx / frameW) * m.mw));
    const my = Math.min(m.mh - 1, Math.floor((fy / frameH) * m.mh));
    return m.mask[my * m.mw + mx] === 1;
  }

  /* shift 来自 RIG.headShift()；没有 shift 时等价于 S0 的静止判定。 */
  function sampleWithShift(m, fx, fy, frameW, frameH, shift) {
    if (!m) return false;
    let x = fx;
    let y = fy;
    if (shift) {
      y -= shift.bodyDy || 0;
      if (fy < shift.neckY) {
        x -= shift.headDx || 0;
        y -= shift.headDy || 0;
      }
    }
    return sampleMask(m, x, y, frameW, frameH);
  }

  return { sampleMask, sampleWithShift };
}));
