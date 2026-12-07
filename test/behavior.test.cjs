/* 行为引擎测试：闲置门槛、冷却、不连演、深夜加权、打字抑制、减少动态、可复现。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../renderer/pet/behavior.js');

const base = (over = {}) => ({
  now: 1_000_000,
  hour: 14,
  idleMs: 20000,
  typingCpm: 0,
  cursorDist: 100,
  aiBusy: false,
  lastPlayed: {},
  lastAction: null,
  reducedMotion: false,
  ...over,
});

test('闲置不足 8 秒不演', () => {
  assert.equal(B.pickAction(base({ idleMs: 7999 }), () => 0), null);
  assert.notEqual(B.pickAction(base({ idleMs: 8000 }), () => 0), null);
});

test('减少动态效果时一律不演', () => {
  assert.equal(B.pickAction(base({ reducedMotion: true }), () => 0), null);
});

test('冷却中的动作被剔除', () => {
  const state = base({ lastPlayed: { yawn: 1_000_000 - 1000 } });
  const ids = B.weightsFor(state).map((a) => a.id);
  assert.equal(ids.includes('yawn'), false);
  const state2 = base({ lastPlayed: { yawn: 1_000_000 - 46000 } });
  assert.equal(B.weightsFor(state2).map((a) => a.id).includes('yawn'), true);
});

test('全部动作都在冷却时返回 null', () => {
  const lastPlayed = {};
  for (const a of B.ACTIONS) lastPlayed[a.id] = 1_000_000 - 1000;
  assert.equal(B.pickAction(base({ lastPlayed }), () => 0), null);
});

test('上一次的动作用 0.15 倍压低，但不为 0', () => {
  const w = B.weightsFor(base({ lastAction: 'yawn' }));
  const yawn = w.find((a) => a.id === 'yawn');
  assert.ok(yawn, 'yawn 仍在候选里');
  assert.ok(Math.abs(yawn.weight - 1.0 * 0.15) < 1e-9);
});

test('深夜把 sleepy 与 yawn 权重乘 3', () => {
  const day = B.weightsFor(base({ hour: 14 })).find((a) => a.id === 'sleepy').weight;
  const night = B.weightsFor(base({ hour: 2 })).find((a) => a.id === 'sleepy').weight;
  assert.ok(Math.abs(night - day * 3) < 1e-9);
  assert.equal(B.isLateNight(23), true);
  assert.equal(B.isLateNight(4), true);
  assert.equal(B.isLateNight(5), false);
});

test('打字快时大动作压到 0.2 倍，小动作不变', () => {
  const calm = B.weightsFor(base({ typingCpm: 0 }));
  const busy = B.weightsFor(base({ typingCpm: 200 }));
  const big = calm.find((a) => a.id === 'yawn').weight;
  const small = calm.find((a) => a.id === 'ear-flick').weight;
  assert.ok(Math.abs(busy.find((a) => a.id === 'yawn').weight - big * 0.2) < 1e-9);
  assert.ok(Math.abs(busy.find((a) => a.id === 'ear-flick').weight - small) < 1e-9);
});

test('光标远时环顾加倍；AI 在跑时微笑与抬头加倍', () => {
  const near = B.weightsFor(base({ cursorDist: 100 })).find((a) => a.id === 'look-around').weight;
  const far = B.weightsFor(base({ cursorDist: 900 })).find((a) => a.id === 'look-around').weight;
  assert.ok(Math.abs(far - near * 2) < 1e-9);
  const idle = B.weightsFor(base()).find((a) => a.id === 'smile').weight;
  const busy = B.weightsFor(base({ aiBusy: true })).find((a) => a.id === 'smile').weight;
  assert.ok(Math.abs(busy - idle * 2) < 1e-9);
});

test('available 只放行指定动作', () => {
  const ids = B.weightsFor(base({ available: { yawn: true, smile: true } })).map((a) => a.id);
  assert.deepEqual(ids.sort(), ['smile', 'yawn']);
});

test('同一种子给出同一序列，可复现', () => {
  const run = (seed) => {
    const rng = B.seededRng(seed);
    const out = [];
    for (let i = 0; i < 20; i++) out.push(B.pickAction(base({ now: 1_000_000 + i * 60000 }), rng).id);
    return out.join(',');
  };
  assert.equal(run(42), run(42));
  assert.notEqual(run(42), run(43));
});

test('权重为 0 的动作不进候选', () => {
  const list = B.weightsFor(base({ available: { yawn: true }, typingCpm: 0 }));
  assert.equal(list.length, 1);
  const busy = B.weightsFor(base({ available: { yawn: true }, typingCpm: 300 }));
  assert.ok(busy.every((a) => a.weight > 0));
});

test('下一次间隔：15–40 秒，AI 在跑时更短，长闲置更长', () => {  const rng = () => 0.5;
  const normal = B.nextDelayMs(base(), rng);
  assert.equal(normal, 27500);
  assert.equal(B.nextDelayMs(base({ aiBusy: true }), rng), Math.round(27500 * 0.6));
  assert.equal(B.nextDelayMs(base({ idleMs: 200000 }), rng), Math.round(27500 * 1.3));
  for (let i = 0; i < 50; i++) {
    const d = B.nextDelayMs(base(), B.seededRng(i));
    assert.ok(d >= 15000 && d <= 40000, `间隔越界 ${d}`);
  }
});

test('extraActions：片段动作进入候选并遵守冷却', () => {
  const extra = [{ id: 'clip-scratch-ear', size: 'big', cooldownMs: 60000, weight: 1.2 }];
  const ids = B.weightsFor(base({ extraActions: extra })).map((a) => a.id);
  assert.equal(ids.includes('clip-scratch-ear'), true);
  const cooled = B.weightsFor(base({ extraActions: extra, lastPlayed: { 'clip-scratch-ear': 1_000_000 - 1000 } })).map((a) => a.id);
  assert.equal(cooled.includes('clip-scratch-ear'), false);
});

test('extraActions：打字快时压到 0.2 倍，不连演压到 0.15 倍', () => {
  const extra = [{ id: 'clip-yawn', size: 'big', cooldownMs: 1000, weight: 1 }];
  const calm = B.weightsFor(base({ extraActions: extra })).find((a) => a.id === 'clip-yawn').weight;
  const busy = B.weightsFor(base({ extraActions: extra, typingCpm: 300 })).find((a) => a.id === 'clip-yawn').weight;
  const repeat = B.weightsFor(base({ extraActions: extra, lastAction: 'clip-yawn' })).find((a) => a.id === 'clip-yawn').weight;
  assert.ok(Math.abs(busy - calm * 0.2) < 1e-9);
  assert.ok(Math.abs(repeat - calm * 0.15) < 1e-9);
});

test('extraActions 里的非法项被忽略', () => {
  const ids = B.weightsFor(base({ extraActions: [null, {}, { id: 'clip-ok', weight: 1 }] })).map((a) => a.id);
  assert.equal(ids.includes('clip-ok'), true);
});
