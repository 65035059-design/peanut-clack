/* 花生桌宠 · 像素级命中。
 * 每帧按 1/8 分辨率生成 alpha 掩码，鼠标命中时按掩码逐点判定，
 * 不再用写死的矩形（矩形会把狗身边的空白也变成点击死区）。
 * 浏览器里挂到 window.PEANUT_HIT；Node 里可 require，供 test/ 下的测试使用。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_HIT = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const MASK_SCALE = 8;
  const ALPHA_THRESHOLD = 60;
  const COVERAGE = 0.4;

  /* rgba：Uint8ClampedArray/Array，RGBA 连续排列。scale：每个掩码格覆盖的像素边长。 */
  function buildMask(rgba, width, height, scale, alphaThreshold) {
    const s = scale || MASK_SCALE;
    const th = alphaThreshold == null ? ALPHA_THRESHOLD : alphaThreshold;
    const mw = Math.max(1, Math.floor(width / s));
    const mh = Math.max(1, Math.floor(height / s));
    const mask = new Uint8Array(mw * mh);
    const need = s * s * COVERAGE;
    for (let my = 0; my < mh; my++) {
      for (let mx = 0; mx < mw; mx++) {
        let n = 0;
        for (let dy = 0; dy < s; dy++) {
          const y = my * s + dy;
          if (y >= height) break;
          const off = y * width;
          for (let dx = 0; dx < s; dx++) {
            const x = mx * s + dx;
            if (x >= width) break;
            if (rgba[(off + x) * 4 + 3] > th) n++;
          }
        }
        mask[my * mw + mx] = n > need ? 1 : 0;
      }
    }
    return { mask, mw, mh };
  }

  /* 布局坐标（1.0 倍窗口下的 CSS px）→ 帧图像坐标（640×848）。
   * 图片在 #pet-wrap 里水平居中，高度等于 wrapHeight，宽度按帧比例，最宽不超过窗口。 */
  function layoutToFrame(lx, ly, layout) {
    const imgW = Math.min(layout.maxImageWidth, layout.wrapHeight * layout.frameW / layout.frameH);
    const x0 = (layout.winW - imgW) / 2;
    return {
      fx: ((lx - x0) / imgW) * layout.frameW,
      fy: ((ly - layout.wrapTop) / layout.wrapHeight) * layout.frameH,
      imgW,
      x0,
    };
  }

  function sampleMask(m, fx, fy, frameW, frameH) {
    if (!m || fx < 0 || fy < 0 || fx >= frameW || fy >= frameH) return false;
    const mx = Math.min(m.mw - 1, Math.floor((fx / frameW) * m.mw));
    const my = Math.min(m.mh - 1, Math.floor((fy / frameH) * m.mh));
    return m.mask[my * m.mw + mx] === 1;
  }

  function isOverDog(m, lx, ly, layout) {
    if (!m) return false;
    const p = layoutToFrame(lx, ly, layout);
    return sampleMask(m, p.fx, p.fy, layout.frameW, layout.frameH);
  }

  return {
    MASK_SCALE, ALPHA_THRESHOLD, COVERAGE,
    buildMask, layoutToFrame, sampleMask, isOverDog,
  };
}));
