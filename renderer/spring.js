/* 花生桌宠 · 二阶弹簧（真物理：带速度与过冲）。
 * 浏览器里挂到 window.PEANUT_SPRING；Node 里可 require，供 test/ 下的测试使用。
 * 积分用半隐式欧拉，并按 MAX_SUBSTEP 自动细分步长，保证高频率弹簧也稳定。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_SPRING = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const TWO_PI = Math.PI * 2;
  const MAX_SUBSTEP = 1 / 120;

  function createSpring(freqHz, dampingRatio, x0) {
    const x = Number(x0) || 0;
    return { x, v: 0, target: x, f: freqHz, zeta: dampingRatio };
  }

  function stepOnce(s, dt) {
    const w = TWO_PI * s.f;
    const a = -2 * s.zeta * w * s.v - w * w * (s.x - s.target);
    s.v += a * dt;
    s.x += s.v * dt;
  }

  function stepSpring(s, dt) {
    if (!(dt > 0)) return s;
    const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) stepOnce(s, h);
    return s;
  }

  function isSettled(s, epsX, epsV) {
    const ex = epsX == null ? 0.004 : epsX;
    const ev = epsV == null ? 0.004 : epsV;
    return Math.abs(s.x - s.target) < ex && Math.abs(s.v) < ev;
  }

  function kick(s, dv) {
    s.v += dv;
    return s;
  }

  return { createSpring, stepSpring, isSettled, kick, MAX_SUBSTEP };
}));
