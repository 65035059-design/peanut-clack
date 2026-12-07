/* 额度轮询开关判定测试。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { quotaWatchNeeded } = require('../quota-watch.js');

test('额度与哨兵都关：不轮询', () => {
  assert.equal(quotaWatchNeeded({ showQuota: false, aiSentinel: false, petVisible: true, settingsVisible: true }), false);
});

test('花生可见：轮询', () => {
  assert.equal(quotaWatchNeeded({ showQuota: true, aiSentinel: true, petVisible: true, settingsVisible: false }), true);
  assert.equal(quotaWatchNeeded({ showQuota: false, aiSentinel: true, petVisible: true, settingsVisible: false }), true);
});

test('花生收起且设置窗口不可见：停轮询', () => {
  assert.equal(quotaWatchNeeded({ showQuota: true, aiSentinel: true, petVisible: false, settingsVisible: false }), false);
  assert.equal(quotaWatchNeeded({ showQuota: false, aiSentinel: true, petVisible: false, settingsVisible: false }), false);
});

test('花生收起但设置窗口开着：继续轮询，额度面板要刷新', () => {
  assert.equal(quotaWatchNeeded({ showQuota: true, aiSentinel: true, petVisible: false, settingsVisible: true }), true);
});

test('aiSentinel 未设置视为开启（与 settings.aiSentinel !== false 一致）', () => {
  assert.equal(quotaWatchNeeded({ showQuota: false, petVisible: true, settingsVisible: false }), true);
  assert.equal(quotaWatchNeeded({ showQuota: false, petVisible: false, settingsVisible: false }), false);
});

test('缺字段不抛错，按关闭处理可见性', () => {
  assert.equal(quotaWatchNeeded({}), false);
  assert.equal(quotaWatchNeeded({ showQuota: true }), false);
});
