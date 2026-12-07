/* 花生桌宠 · 视线（v0.17.0 S1）。
 * 光标位置 → 连续视线目标（不再分 15 档），以及大角度时回落到照片歪头帧的选择。
 * 浏览器里挂到 window.PEANUT_GAZE；Node 里可 require，供 test/ 下的测试使用。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_GAZE = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const DEADZONE = 0.03;
  const TILT_START = 0.8;
  const TILT_STEP = 0.05;
  const TILT_INFLUENCE_DROP = 0.6;
  const PITCH_START = 0.8;
  const HYSTERESIS = 0.02;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* relX/relY ∈ [-1,1]，来自主进程按当前显示器工作区归一化的光标位置。
   * 极小死区只用来避免光标停在正中时抖动，不做档位量化。 */
  function mapGaze(relX, relY) {
    const x = Number.isFinite(relX) ? relX : 0;
    const y = Number.isFinite(relY) ? relY : 0;
    return {
      yaw: Math.abs(x) < DEADZONE ? 0 : clamp(x, -1, 1),
      pitch: Math.abs(y) < DEADZONE ? 0 : clamp(y, -1, 1),
    };
  }

  function levelFor(ax) {
    return Math.max(1, Math.min(4, Math.ceil((ax - TILT_START) / TILT_STEP)));
  }

  /* 纯映射（无滞回）：当前角度下该用哪张歪头/抬头/低头帧，null 表示继续用骨架。 */
  function tiltNameFor(yaw, pitch, baseName) {
    if (baseName !== 'idle') return null;
    const ax = Math.abs(yaw);
    const ay = Math.abs(pitch);
    if (ax > TILT_START) return `tilt-${yaw < 0 ? 'left' : 'right'}-${levelFor(ax)}`;
    if (ay > PITCH_START) return pitch < 0 ? 'look-up' : 'head-down';
    return null;
  }

  function parseTiltName(name) {
    if (!name) return null;
    const m = /^tilt-(left|right)-([1-4])$/.exec(name);
    if (m) return { kind: 'tilt', side: m[1], level: Number(m[2]) };
    if (name === 'look-up' || name === 'head-down') return { kind: 'pitch', dir: name };
    return null;
  }

  /* 带滞回的选择：骨架变形超过约 ±12° 会像橡皮泥，所以大角度回落到照片歪头帧；
   * 照片本身已经带转头，骨架影响要同步降下来（由调用方按叠加量折算）。
   * 进出阈值与档位边界都留滞回，避免光标停在边界上时来回换档。
   * 只有待机帧才叠加：正在演片段时不该被静态歪头帧盖住。 */
  function pickTilt(yaw, pitch, baseName, currentName) {
    const pure = tiltNameFor(yaw, pitch, baseName);
    const cur = parseTiltName(currentName);
    if (!pure) {
      if (!cur || baseName !== 'idle') return { name: null };
      // 已在歪头帧上：只有角度退到阈值以下才退出。
      const ax = Math.abs(yaw), ay = Math.abs(pitch);
      if (cur.kind === 'tilt' && ax > TILT_START - HYSTERESIS) return { name: currentName };
      if (cur.kind === 'pitch' && ay > PITCH_START - HYSTERESIS) return { name: currentName };
      return { name: null };
    }
    const next = parseTiltName(pure);
    if (cur && cur.kind === next.kind) {
      if (cur.kind === 'tilt' && cur.side === next.side) {
        const ax = Math.abs(yaw);
        const lo = TILT_START + (cur.level - 1) * TILT_STEP - HYSTERESIS;
        const hi = TILT_START + cur.level * TILT_STEP + HYSTERESIS;
        if (ax >= lo && ax <= hi) return { name: currentName };
      } else if (cur.kind === 'pitch' && cur.dir === next.dir) {
        return { name: currentName };
      }
    }
    return { name: pure };
  }

  return {
    DEADZONE, TILT_START, TILT_STEP, TILT_INFLUENCE_DROP, PITCH_START, HYSTERESIS,
    mapGaze, levelFor, tiltNameFor, parseTiltName, pickTilt,
  };
}));
