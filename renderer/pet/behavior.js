/* 花生桌宠 · 行为引擎（v0.18.0 S2）。
 * 纯函数：输入当前状态与随机源，输出「现在演哪个动作」或「什么都不演」。
 * 不碰 DOM、不碰定时器，方便单测与设种子复现。
 * 浏览器里挂到 window.PEANUT_BEHAVIOR；Node 里可 require。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_BEHAVIOR = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const MIN_IDLE_MS = 8000; // 闲置不足 8 秒不演，别打断用户
  const TYPING_BUSY_CPM = 120; // 打字快时只演小动作
  const CURSOR_FAR_PX = 600;
  const LONG_IDLE_MS = 120000;

  /* 动作库。size：small = 打字时也允许；big = 打字时压到 0.2 倍。
   * cooldownMs：同一个动作两次之间的最短间隔。 */
  const ACTIONS = [
    { id: 'look-around', size: 'small', cooldownMs: 12000, weight: 1.0 },
    { id: 'look-up', size: 'small', cooldownMs: 20000, weight: 0.7 },
    { id: 'look-down', size: 'small', cooldownMs: 20000, weight: 0.4 },
    { id: 'ear-flick', size: 'small', cooldownMs: 15000, weight: 0.6 },
    { id: 'glance-left', size: 'small', cooldownMs: 15000, weight: 0.5 },
    { id: 'glance-right', size: 'small', cooldownMs: 15000, weight: 0.5 },
    { id: 'yawn', size: 'big', cooldownMs: 45000, weight: 1.0 },
    { id: 'lick-nose', size: 'big', cooldownMs: 30000, weight: 0.9 },
    { id: 'scratch-ear', size: 'big', cooldownMs: 40000, weight: 0.8 },
    { id: 'sleepy', size: 'big', cooldownMs: 90000, weight: 0.6 },
    { id: 'smile', size: 'big', cooldownMs: 30000, weight: 0.6 },
    { id: 'sniff', size: 'big', cooldownMs: 30000, weight: 0.6 },
  ];

  function isLateNight(hour) {
    return hour >= 23 || hour < 5;
  }

  /* 按状态给每个动作算权重。返回 [{ id, weight }]，已过滤掉不可用与冷却中的。 */
  function weightsFor(state) {
    const s = state || {};
    const now = Number(s.now) || 0;
    const idleMs = Number(s.idleMs) || 0;
    const typingCpm = Number(s.typingCpm) || 0;
    const cursorDist = Number(s.cursorDist) || 0;
    const available = s.available || null; // null = 全部可用
    const lastPlayed = s.lastPlayed || {};
    const lastAction = s.lastAction || null;
    const late = isLateNight(Number(s.hour) || 0);
    const typingBusy = typingCpm >= TYPING_BUSY_CPM;
    const longIdle = idleMs >= LONG_IDLE_MS;

    const out = [];
    for (const a of ACTIONS) {
      if (available && !available[a.id]) continue;
      const last = Number(lastPlayed[a.id]) || 0;
      if (last && now - last < a.cooldownMs) continue;
      let w = a.weight;
      if (late && (a.id === 'sleepy' || a.id === 'yawn')) w *= 3;
      if (longIdle && (a.id === 'sleepy' || a.id === 'yawn')) w *= 1.6;
      if (s.aiBusy && (a.id === 'smile' || a.id === 'look-up')) w *= 2;
      if (cursorDist > CURSOR_FAR_PX && a.id === 'look-around') w *= 2;
      if (typingBusy && a.size === 'big') w *= 0.2;
      if (a.id === lastAction) w *= 0.15; // 不连演同一段
      if (w > 0) out.push({ id: a.id, weight: w });
    }

    // 运行时追加的动作（AI 动作片段）：同一套冷却、不连演、打字抑制规则。
    const extra = Array.isArray(s.extraActions) ? s.extraActions : [];
    for (const a of extra) {
      if (!a || !a.id) continue;
      if (available && !available[a.id]) continue;
      const last = Number(lastPlayed[a.id]) || 0;
      if (last && now - last < (Number(a.cooldownMs) || 0)) continue;
      let w = Number(a.weight) || 1;
      if (typingBusy && a.size !== 'small') w *= 0.2;
      if (a.id === lastAction) w *= 0.15;
      if (w > 0) out.push({ id: a.id, weight: w });
    }
    return out;
  }

  /* 选一个动作。返回 { id, weight } 或 null（现在什么都不演）。 */
  function pickAction(state, rng) {
    const s = state || {};
    if (s.reducedMotion) return null;
    if ((Number(s.idleMs) || 0) < MIN_IDLE_MS) return null;
    const list = weightsFor(s);
    if (!list.length) return null;
    const rand = typeof rng === 'function' ? rng : Math.random;
    const total = list.reduce((sum, a) => sum + a.weight, 0);
    let r = rand() * total;
    for (const a of list) {
      r -= a.weight;
      if (r <= 0) return { id: a.id, weight: a.weight };
    }
    return list[list.length - 1];
  }

  /* 下一次决策的间隔（毫秒）。有 AI 在跑时更短，长闲置后更长。 */
  function nextDelayMs(state, rng) {
    const s = state || {};
    const rand = typeof rng === 'function' ? rng : Math.random;
    const base = 15000 + rand() * 25000; // 15–40 秒
    if (s.aiBusy) return Math.round(base * 0.6);
    if ((Number(s.idleMs) || 0) >= LONG_IDLE_MS) return Math.round(base * 1.3);
    return Math.round(base);
  }

  /* 可设种子的随机源（mulberry32），测试与复现用。 */
  function seededRng(seed) {
    let t = (Number(seed) || 0) >>> 0;
    return function () {
      t += 0x6D2B79F5;
      let x = t;
      x = Math.imul(x ^ (x >>> 15), x | 1);
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  return {
    ACTIONS,
    MIN_IDLE_MS,
    TYPING_BUSY_CPM,
    CURSOR_FAR_PX,
    LONG_IDLE_MS,
    isLateNight,
    weightsFor,
    pickAction,
    nextDelayMs,
    seededRng,
  };
}));
