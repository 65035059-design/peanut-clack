/* 花生桌宠 · 散步决策（施工单 02 第 2 段）。
 * 纯函数：输入当前状态与随机源，输出「现在该不该出门」和「出门往哪走、走多远、待多久」。
 * 不碰 Electron、不碰 DOM、不碰定时器，方便单测与设种子复现。
 * 浏览器里挂到 window.PEANUT_WALK_PLAN；Node 里可 require。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_WALK_PLAN = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const WALK_IDLE_MS = 180000;      // 闲置满 3 分钟才出门
  const WALK_COOLDOWN_MS = 600000;  // 两次散步至少隔 10 分钟
  const DEBUG_IDLE_MS = 10000;      // PEANUT_WALK_DEBUG=1 时：闲置 10 秒
  const DEBUG_COOLDOWN_MS = 30000;  // PEANUT_WALK_DEBUG=1 时：冷却 30 秒
  const WALK_MAX_BOTTOM_GAP_PX = 120; // 花生窗口底边离屏幕 workArea 底边最多 120px
  const WALK_MIN_DISTANCE_PX = 250;   // 目标点离座位至少 250px
  const WALK_STAY_MIN_MS = 20000;     // 到了地方发呆 20–60 秒
  const WALK_STAY_MAX_MS = 60000;

  /* 读调试开关：state.debug 优先，其次看环境变量（只有 Node 里有）。 */
  function isDebug(state) {
    if (state && typeof state.debug === 'boolean') return state.debug;
    return typeof process === 'object' && process !== null && process.env
      && process.env.PEANUT_WALK_DEBUG === '1';
  }

  function num(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /* 花生窗口底边离所在屏幕 workArea 底边多少像素。 */
  function bottomGap(state) {
    const pet = state.pet || {};
    const wa = state.workArea || {};
    const petBottom = num(pet.y, 0) + num(pet.h, 0);
    const workBottom = num(wa.y, 0) + num(wa.height, 0);
    return workBottom - petBottom;
  }

  /* 现在该不该出门。以下全部满足才返回 true。 */
  function shouldStartWalk(state) {
    const s = state || {};
    const settings = s.settings || {};
    if (settings.walkEnabled === false) return false;
    if (settings.paused === true) return false;
    if (s.petVisible === false) return false;
    if (s.reducedMotion === true) return false;
    if (s.dragging || s.feeding || s.fileDrop || s.trashConfirm) return false;

    const debug = isDebug(s);
    const idleNeed = debug ? DEBUG_IDLE_MS : WALK_IDLE_MS;
    const cooldown = debug ? DEBUG_COOLDOWN_MS : WALK_COOLDOWN_MS;

    if (num(s.idleMs, 0) < idleNeed) return false;

    const lastWalkAt = num(s.lastWalkAt, 0);
    if (lastWalkAt > 0 && num(s.now, 0) - lastWalkAt < cooldown) return false;

    if (bottomGap(s) > WALK_MAX_BOTTOM_GAP_PX) return false;
    return true;
  }

  /* 手动「现在就出门」：只留会真的出事的门槛，其余（闲置、冷却、自动开关、
     减少动态效果）一律不看——用户都亲手点了，再让他等 3 分钟没有意义。
     返回 { ok, reason }，reason 给托盘用来告诉用户为什么这次没走成。 */
  function canStartWalkNow(state) {
    const s = state || {};
    const settings = s.settings || {};
    if (settings.paused === true) return { ok: false, reason: 'paused' };
    if (s.petVisible === false) return { ok: false, reason: 'hidden' };
    if (s.dragging || s.feeding || s.fileDrop || s.trashConfirm) return { ok: false, reason: 'busy' };
    // 狗走在一条贴底的横带上；花生被拖到半空时硬走会变成「悬空散步」，所以这条留着。
    if (bottomGap(s) > WALK_MAX_BOTTOM_GAP_PX) return { ok: false, reason: 'not-on-floor' };
    return { ok: true, reason: null };
  }

  /* 座位（狗的中心）离屏幕左右边还有多少可走的距离。 */
  function reach(state) {
    const s = state || {};
    const pet = s.pet || {};
    const wa = s.workArea || {};
    const dogWidth = num(s.dogWidth, num(pet.w, 0));
    const seatX = num(s.seatX, num(pet.x, 0) + num(pet.w, 0) / 2);
    const minX = num(wa.x, 0) + dogWidth / 2;                    // 狗的身体左沿不出屏
    const maxX = num(wa.x, 0) + num(wa.width, 0) - dogWidth / 2;  // 狗的身体右沿不出屏
    return {
      seatX,
      minX,
      maxX,
      leftRoom: seatX - minX,
      rightRoom: maxX - seatX,
    };
  }

  /* 规划路线。返回 { direction, targetX, stayMs }，两边都不够远时返回 null（不出门）。
   *
   * seatX 是「坐姿帧中心」在屏幕上的 x；dogWidth 是走路的狗朝两个方向各能伸出多远的两倍。
   * 目标点必须落在 [minX, maxX] 里：这样无论是去程（朝外走）还是回程（掉头走），
   * 狗的身体都不会出屏幕。 */
  function planWalk(state, rng) {
    const rand = typeof rng === 'function' ? rng : Math.random;
    const r = reach(state);
    const leftHi = Math.min(r.seatX - WALK_MIN_DISTANCE_PX, r.maxX);
    const rightLo = Math.max(r.seatX + WALK_MIN_DISTANCE_PX, r.minX);
    const canLeft = r.minX <= r.maxX && leftHi >= r.minX;
    const canRight = r.minX <= r.maxX && rightLo <= r.maxX;
    if (!canLeft && !canRight) return null;

    let direction;
    if (canLeft && canRight) direction = rand() < 0.5 ? 'left' : 'right';
    else direction = canLeft ? 'left' : 'right';

    // 距离在「够得着的那一段」里随机
    const lo = direction === 'left' ? r.minX : rightLo;
    const hi = direction === 'left' ? leftHi : r.maxX;
    const targetX = lo + rand() * (hi - lo);
    const stayMs = Math.round(WALK_STAY_MIN_MS + rand() * (WALK_STAY_MAX_MS - WALK_STAY_MIN_MS));
    return { direction, targetX, stayMs };
  }

  /* 可设种子的随机源（mulberry32），与 renderer/pet/behavior.js 同一套。 */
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
    WALK_IDLE_MS,
    WALK_COOLDOWN_MS,
    DEBUG_IDLE_MS,
    DEBUG_COOLDOWN_MS,
    WALK_MAX_BOTTOM_GAP_PX,
    WALK_MIN_DISTANCE_PX,
    WALK_STAY_MIN_MS,
    WALK_STAY_MAX_MS,
    isDebug,
    bottomGap,
    shouldStartWalk,
    canStartWalkNow,
    reach,
    planWalk,
    seededRng,
  };
}));
