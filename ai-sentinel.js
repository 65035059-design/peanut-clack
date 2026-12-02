'use strict';

// 只记本机统计的进度。手动刷新与额度变化不参与判定。
function createSentinel() {
  const sources = new Map();
  let lastScan = 0;

  return {
    reset() {
      sources.clear();
      lastScan = 0;
    },
    observe(activity, now) {
      if (now - lastScan > 28000 || now < lastScan) sources.clear();
      lastScan = now;
      const finished = [];
      const sampled = new Set();
      for (const { id, name, count, tokens, latestAt } of activity) {
        sampled.add(id);
        const previous = sources.get(id);
        const recent = now - latestAt <= 120000 && latestAt <= now;
        const grew = previous && recent && (
          count > previous.count || tokens > previous.tokens || latestAt > previous.latestAt
        );
        let changedAt = grew ? now : (previous?.changedAt || 0);
        if (changedAt && now - changedAt >= 30000) {
          finished.push(name);
          changedAt = 0;
        }
        sources.set(id, { count, tokens, latestAt, changedAt });
      }
      for (const id of sources.keys()) {
        if (!sampled.has(id)) sources.delete(id);
      }
      return finished;
    },
  };
}

module.exports = { createSentinel };
