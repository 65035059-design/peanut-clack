'use strict';

// 额度轮询开关判定：纯函数，不碰 Electron，便于单测。
// 规则：额度展示或 AI 哨兵任一开启才轮询；花生收起且设置窗口也不可见时停轮询。
// 哨兵只在花生可见时才有意义（finished 动作受 petIsVisible 限制），
// 设置窗口可见时仍需刷新额度面板，所以这两条都要考虑。
function quotaWatchNeeded({ showQuota, aiSentinel, petVisible, settingsVisible }) {
  const enabled = !!showQuota || aiSentinel !== false;
  if (!enabled) return false;
  return !!petVisible || !!settingsVisible;
}

module.exports = { quotaWatchNeeded };
