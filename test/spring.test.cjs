/* 弹簧模块测试：node --test test/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSpring, stepSpring, isSettled, kick } = require('../renderer/spring.js');

function run(s, seconds, dt = 1 / 60) {
  const peak = { max: -Infinity, min: Infinity };
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    stepSpring(s, dt);
    peak.max = Math.max(peak.max, s.x);
    peak.min = Math.min(peak.min, s.x);
  }
  return peak;
}

test('收敛到目标值', () => {
  const s = createSpring(2.6, 0.55);
  s.target = 1;
  run(s, 3);
  assert.ok(Math.abs(s.x - 1) < 1e-3, `x=${s.x}`);
  assert.ok(isSettled(s), '应当判定为静止');
});

test('欠阻尼会过冲，过冲量有限', () => {
  const s = createSpring(2.6, 0.55);
  s.target = 1;
  const { max } = run(s, 2);
  assert.ok(max > 1.02, `应过冲，实际峰值 ${max}`);
  assert.ok(max < 1.2, `过冲不应超过 20%，实际峰值 ${max}`);
});

test('临界阻尼不过冲', () => {
  const s = createSpring(2.6, 1.0);
  s.target = 1;
  const { max } = run(s, 3);
  assert.ok(max <= 1.0005, `临界阻尼不应过冲，实际峰值 ${max}`);
});

test('高频率弹簧在大步长下不发散', () => {
  const s = createSpring(9, 0.6);
  s.target = 1;
  run(s, 2, 1 / 20);
  assert.ok(Number.isFinite(s.x) && Math.abs(s.x - 1) < 1e-2, `x=${s.x}`);
});

test('kick 注入速度后会回到目标', () => {
  const s = createSpring(5, 0.3);
  kick(s, 6);
  const { max } = run(s, 2);
  assert.ok(max > 0.05, '冲量应产生位移');
  assert.ok(Math.abs(s.x) < 1e-2, `应回到 0，实际 ${s.x}`);
});

test('非正步长不改变状态', () => {
  const s = createSpring(3, 0.7);
  s.target = 1;
  stepSpring(s, 0);
  stepSpring(s, -1);
  stepSpring(s, NaN);
  assert.equal(s.x, 0);
  assert.equal(s.v, 0);
});
