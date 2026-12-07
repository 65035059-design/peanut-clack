/* 散步决策测试：出门门槛、路线方向、目标不出屏、可复现、DEBUG 门槛。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../walk-plan.js');

/* 1920×1080 的屏幕，花生贴底放在中间偏左。
   dogWidth = 走路的狗离坐姿帧中心最远 542 画布像素 × 显示比例 0.533 的两倍 ≈ 578（1.0 倍大小）。 */
const base = (over = {}) => ({
  now: 10_000_000,
  idleMs: 200000,
  lastWalkAt: 0,
  settings: { walkEnabled: true, paused: false },
  petVisible: true,
  reducedMotion: false,
  dragging: false,
  feeding: false,
  fileDrop: false,
  trashConfirm: false,
  debug: false,
  pet: { x: 800, y: 620, w: 300, h: 460 },
  workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  dogWidth: 578,
  seatX: 950,
  ...over,
});

test('闲置不够 3 分钟不出门', () => {
  assert.equal(W.shouldStartWalk(base({ idleMs: W.WALK_IDLE_MS - 1 })), false);
  assert.equal(W.shouldStartWalk(base({ idleMs: W.WALK_IDLE_MS })), true);
});

test('冷却中不出门', () => {
  const now = 10_000_000;
  assert.equal(W.shouldStartWalk(base({ now, lastWalkAt: now - (W.WALK_COOLDOWN_MS - 1) })), false);
  assert.equal(W.shouldStartWalk(base({ now, lastWalkAt: now - W.WALK_COOLDOWN_MS })), true);
});

test('从没散过步（lastWalkAt 为 0）不算冷却', () => {
  assert.equal(W.shouldStartWalk(base({ lastWalkAt: 0 })), true);
});

test('暂停不出门', () => {
  assert.equal(W.shouldStartWalk(base({ settings: { walkEnabled: true, paused: true } })), false);
});

test('关掉散步开关不出门', () => {
  assert.equal(W.shouldStartWalk(base({ settings: { walkEnabled: false, paused: false } })), false);
});

test('花生被隐藏不出门', () => {
  assert.equal(W.shouldStartWalk(base({ petVisible: false })), false);
});

test('减少动态效果不出门', () => {
  assert.equal(W.shouldStartWalk(base({ reducedMotion: true })), false);
});

test('拖动、投喂、文件拖放、废纸篓确认时不出门', () => {
  assert.equal(W.shouldStartWalk(base({ dragging: true })), false);
  assert.equal(W.shouldStartWalk(base({ feeding: true })), false);
  assert.equal(W.shouldStartWalk(base({ fileDrop: true })), false);
  assert.equal(W.shouldStartWalk(base({ trashConfirm: true })), false);
});

test('花生在屏幕中间（底边离 workArea 底边超过 120px）不出门', () => {
  assert.equal(W.shouldStartWalk(base({ pet: { x: 800, y: 300, w: 300, h: 460 } })), false);
  // 正好 120px 可以出门，121px 不行
  assert.equal(W.shouldStartWalk(base({ pet: { x: 800, y: 500, w: 300, h: 460 } })), true);
  assert.equal(W.shouldStartWalk(base({ pet: { x: 800, y: 499, w: 300, h: 460 } })), false);
});

test('底边距离按 workArea 底边算，不是屏幕底边', () => {
  // workArea 底边在 1000（下面有 Dock），花生底边 1080 → 距离 -80，贴底过头了也算贴底
  const s = base({ workArea: { x: 0, y: 0, width: 1920, height: 1000 }, pet: { x: 800, y: 620, w: 300, h: 460 } });
  assert.equal(W.bottomGap(s), -80);
  assert.equal(W.shouldStartWalk(s), true);
});

test('DEBUG 门槛生效：闲置 10 秒、冷却 30 秒', () => {
  const s = base({ debug: true, idleMs: W.DEBUG_IDLE_MS });
  assert.equal(W.shouldStartWalk(s), true);
  assert.equal(W.shouldStartWalk({ ...s, idleMs: W.DEBUG_IDLE_MS - 1 }), false);
  const now = 10_000_000;
  assert.equal(W.shouldStartWalk({ ...s, now, lastWalkAt: now - (W.DEBUG_COOLDOWN_MS - 1) }), false);
  assert.equal(W.shouldStartWalk({ ...s, now, lastWalkAt: now - W.DEBUG_COOLDOWN_MS }), true);
  // 同样的状态在非 DEBUG 下不出门
  assert.equal(W.shouldStartWalk({ ...s, debug: false }), false);
});

/* ---------- 手动「现在就走」：只看会真的出事的门槛 ---------- */

test('手动出门：刚动过、正在冷却、关着自动开关、开着减少动态效果，都照样能走', () => {
  const now = 10_000_000;
  const s = base({
    idleMs: 0,
    now,
    lastWalkAt: now - 1000,                                  // 冷却中
    settings: { walkEnabled: false, paused: false },         // 自动开关关着
    reducedMotion: true,
  });
  assert.equal(W.shouldStartWalk(s), false, '自动逻辑此时不该出门');
  assert.deepEqual(W.canStartWalkNow(s), { ok: true, reason: null });
});

test('手动出门：暂停、隐藏、忙的时候拒绝，并给出理由', () => {
  assert.equal(W.canStartWalkNow(base({ settings: { walkEnabled: true, paused: true } })).reason, 'paused');
  assert.equal(W.canStartWalkNow(base({ petVisible: false })).reason, 'hidden');
  assert.equal(W.canStartWalkNow(base({ dragging: true })).reason, 'busy');
  assert.equal(W.canStartWalkNow(base({ feeding: true })).reason, 'busy');
  assert.equal(W.canStartWalkNow(base({ fileDrop: true })).reason, 'busy');
  assert.equal(W.canStartWalkNow(base({ trashConfirm: true })).reason, 'busy');
  for (const r of ['paused', 'hidden', 'busy']) {
    assert.equal(W.canStartWalkNow(base({ dragging: true })).ok, false);
    assert.ok(typeof r === 'string');
  }
});

test('手动出门：花生不在屏幕底边时拒绝（避免悬空散步）', () => {
  assert.equal(W.canStartWalkNow(base({ pet: { x: 800, y: 300, w: 300, h: 460 } })).reason, 'not-on-floor');
  assert.equal(W.canStartWalkNow(base({ pet: { x: 800, y: 500, w: 300, h: 460 } })).ok, true);
});

test('两边都够远时左右都会选', () => {
  const dirs = new Set();
  for (let i = 0; i < 40; i++) dirs.add(W.planWalk(base(), W.seededRng(i)).direction);
  assert.deepEqual([...dirs].sort(), ['left', 'right']);
});

test('靠右边只往左走', () => {
  const s = base({ seatX: 1700, pet: { x: 1550, y: 620, w: 300, h: 460 } });
  const r = W.reach(s);
  assert.ok(r.maxX < r.seatX + W.WALK_MIN_DISTANCE_PX, `右边够不着：maxX=${r.maxX} seatX=${r.seatX}`);
  for (let i = 0; i < 20; i++) {
    const plan = W.planWalk(s, W.seededRng(i));
    assert.equal(plan.direction, 'left');
    assert.ok(plan.targetX < r.seatX);
  }
});

test('靠左边只往右走', () => {
  const s = base({ seatX: 300, pet: { x: 150, y: 620, w: 300, h: 460 } });
  const r = W.reach(s);
  assert.ok(r.minX > r.seatX - W.WALK_MIN_DISTANCE_PX, `左边够不着：minX=${r.minX} seatX=${r.seatX}`);
  for (let i = 0; i < 20; i++) {
    const plan = W.planWalk(s, W.seededRng(i));
    assert.equal(plan.direction, 'right');
    assert.ok(plan.targetX > r.seatX);
  }
});

test('屏幕太窄、两边都不够 250px 时不出门', () => {
  const s = base({ workArea: { x: 0, y: 0, width: 800, height: 1080 }, seatX: 400, pet: { x: 250, y: 620, w: 300, h: 460 } });
  assert.equal(W.planWalk(s, W.seededRng(1)), null);
});

test('目标点离座位至少 250px，且狗的身体全程不出屏幕（去程和回程都算）', () => {
  for (const seatX of [300, 500, 700, 950, 1300, 1500, 1700]) {
    const s = base({ seatX, pet: { x: seatX - 150, y: 620, w: 300, h: 460 } });
    const r = W.reach(s);
    for (let i = 0; i < 60; i++) {
      const plan = W.planWalk(s, W.seededRng(i));
      if (!plan) continue;
      assert.ok(Math.abs(plan.targetX - r.seatX) >= W.WALK_MIN_DISTANCE_PX - 1e-9, `距离不足 ${plan.targetX - r.seatX}`);
      assert.ok(plan.targetX >= r.minX - 1e-9, `左沿出屏 ${plan.targetX} < ${r.minX}`);
      assert.ok(plan.targetX <= r.maxX + 1e-9, `右沿出屏 ${plan.targetX} > ${r.maxX}`);
    }
  }
});

test('stayMs 在 20–60 秒之间', () => {
  for (let i = 0; i < 200; i++) {
    const plan = W.planWalk(base(), W.seededRng(i));
    assert.ok(plan.stayMs >= 20000 && plan.stayMs <= 60000, `stayMs 越界 ${plan.stayMs}`);
  }
});

test('同一种子结果一样，不同种子结果不同', () => {
  const run = (seed) => {
    const rng = W.seededRng(seed);
    const out = [];
    for (let i = 0; i < 10; i++) {
      const p = W.planWalk(base({ now: 10_000_000 + i }), rng);
      out.push(`${p.direction}:${p.targetX.toFixed(3)}:${p.stayMs}`);
    }
    return out.join('|');
  };
  assert.equal(run(42), run(42));
  assert.notEqual(run(42), run(43));
});
