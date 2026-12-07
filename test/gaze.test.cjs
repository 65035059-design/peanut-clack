/* 视线模块测试：连续映射、死区、大角度回落与滞回。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const GAZE = require('../renderer/pet/gaze.js');

test('视线：正中死区归零，其余保持连续不量化', () => {
  assert.deepEqual(GAZE.mapGaze(0.01, -0.02), { yaw: 0, pitch: 0 });
  assert.equal(GAZE.mapGaze(0.31, 0).yaw, 0.31);
  assert.equal(GAZE.mapGaze(0.32, 0).yaw, 0.32);
  assert.equal(GAZE.mapGaze(0.33, 0).yaw, 0.33);
});

test('视线：超出范围被钳制，非法值归零', () => {
  assert.equal(GAZE.mapGaze(9, -9).yaw, 1);
  assert.equal(GAZE.mapGaze(9, -9).pitch, -1);
  assert.equal(GAZE.mapGaze(NaN, undefined).yaw, 0);
  assert.equal(GAZE.mapGaze(NaN, undefined).pitch, 0);
});

test('视线：单调递增', () => {
  let prev = -Infinity;
  for (let x = -1; x <= 1.0001; x += 0.05) {
    const v = GAZE.mapGaze(x, 0).yaw;
    assert.ok(v >= prev, `x=${x} 出现回退`);
    prev = v;
  }
});

test('大角度：|yaw| 超过阈值才回落，档位随角度递增并封顶 4 档', () => {
  assert.equal(GAZE.tiltNameFor(0.5, 0.2, 'idle'), null);
  assert.equal(GAZE.tiltNameFor(0.79, 0, 'idle'), null);
  assert.equal(GAZE.tiltNameFor(0.82, 0, 'idle'), 'tilt-right-1');
  assert.equal(GAZE.tiltNameFor(0.87, 0, 'idle'), 'tilt-right-2');
  assert.equal(GAZE.tiltNameFor(0.92, 0, 'idle'), 'tilt-right-3');
  assert.equal(GAZE.tiltNameFor(1, 0, 'idle'), 'tilt-right-4');
  assert.equal(GAZE.tiltNameFor(-1, 0, 'idle'), 'tilt-left-4');
});

test('大角度：上下方向回落到抬头/低头帧', () => {
  assert.equal(GAZE.tiltNameFor(0, -0.95, 'idle'), 'look-up');
  assert.equal(GAZE.tiltNameFor(0, 0.95, 'idle'), 'head-down');
});

test('大角度：正在演片段时不叠加歪头帧', () => {
  assert.equal(GAZE.tiltNameFor(1, 0, 'yawn'), null);
  assert.equal(GAZE.pickTilt(1, 0, 'yawn', null).name, null);
  assert.equal(GAZE.pickTilt(1, 0, 'yawn', 'tilt-right-4').name, null);
});

test('滞回：已在歪头帧上时，退到阈值附近不退出', () => {
  assert.equal(GAZE.pickTilt(0.79, 0, 'idle', 'tilt-right-1').name, 'tilt-right-1');
  assert.equal(GAZE.pickTilt(0.77, 0, 'idle', 'tilt-right-1').name, null);
});

test('滞回：档位边界上不反复换档', () => {
  // 0.85 附近是 1 档与 2 档的边界：纯映射已给 2 档，但已在 1 档时边界+滞回内保持 1 档。
  assert.equal(GAZE.tiltNameFor(0.851, 0, 'idle'), 'tilt-right-2');
  assert.equal(GAZE.pickTilt(0.851, 0, 'idle', 'tilt-right-1').name, 'tilt-right-1');
  assert.equal(GAZE.pickTilt(0.88, 0, 'idle', 'tilt-right-1').name, 'tilt-right-2');
  // 0.90 附近是 2 档与 3 档的边界
  assert.equal(GAZE.pickTilt(0.901, 0, 'idle', 'tilt-right-2').name, 'tilt-right-2');
  assert.equal(GAZE.pickTilt(0.93, 0, 'idle', 'tilt-right-2').name, 'tilt-right-3');
});

test('滞回：左右换边立即切换', () => {
  assert.equal(GAZE.pickTilt(-0.91, 0, 'idle', 'tilt-right-3').name, 'tilt-left-3');
});

test('滞回：上下方向同理', () => {
  assert.equal(GAZE.pickTilt(0, -0.79, 'idle', 'look-up').name, 'look-up');
  assert.equal(GAZE.pickTilt(0, -0.75, 'idle', 'look-up').name, null);
  assert.equal(GAZE.pickTilt(0, 0.9, 'idle', 'look-up').name, 'head-down');
});
