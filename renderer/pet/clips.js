/* 花生桌宠 · 帧清单与纹理 LRU（v0.17.0 S1）。
 * 每帧的骨架影响（rigInfluence）：照片里已经带动作的帧调低，避免和骨架叠加成橡皮泥。
 * 纹理常驻上限 24 张（640×848 RGBA ≈ 2.2MB/张，显存约 53MB），超出按 LRU 淘汰。
 * 浏览器里挂到 window.PEANUT_CLIPS；Node 里可 require，供 test/ 下的测试使用。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_CLIPS = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const MAX_TEXTURES = 24;

  /* 名字 → 骨架影响。 */
  function rigInfluenceFor(name) {
    if (!name) return 1;
    if (name === 'idle') return 1;
    if (name === 'blink' || name.startsWith('extra-blink-')) return 1;
    if (name.startsWith('tilt-')) return 0.35;
    if (name === 'look-up' || name === 'head-down' || name.startsWith('look-up-') || name.startsWith('look-down-')) return 0.35;
    if (name.startsWith('extra-up-') || name.startsWith('extra-down-') || name.startsWith('extra-left-') || name.startsWith('extra-right-')) return 0.5;
    if (name === 'yawn') return 0.3;
    if (name === 'left' || name === 'right' || name === 'both') return 1;
    if (name.endsWith('-mid')) return 1;
    if (name === 'focused' || name === 'sad' || name === 'happy' || name === 'sleepy' || name === 'surprised') return 1;
    // 其余自带动作的片段（嗅闻、挠耳、舔鼻、投喂、摸头、打盹、犯困、醒来）
    return 0.45;
  }

  /* LRU：get 会计入最近使用；set 超出上限时按最久未用淘汰，pinned 的不淘汰。 */
  function createLru(max) {
    const limit = max || MAX_TEXTURES;
    const map = new Map();
    let clock = 0;
    function evict(pinned) {
      const keep = pinned || new Set();
      while (map.size > limit) {
        let victim = null;
        for (const [key, entry] of map) {
          if (keep.has(key)) continue;
          if (!victim || entry.used < victim.used) victim = entry;
        }
        if (!victim) break;
        map.delete(victim.key);
        if (victim.onEvict) victim.onEvict(victim.key, victim.value);
      }
    }
    return {
      limit,
      get size() { return map.size; },
      has: (key) => map.has(key),
      get(key) {
        const entry = map.get(key);
        if (!entry) return undefined;
        entry.used = ++clock;
        return entry.value;
      },
      peek(key) {
        const entry = map.get(key);
        return entry ? entry.value : undefined;
      },
      set(key, value, onEvict) {
        const entry = map.get(key);
        if (entry) {
          entry.value = value;
          entry.used = ++clock;
          return;
        }
        map.set(key, { key, value, used: ++clock, onEvict });
      },
      delete(key) {
        const entry = map.get(key);
        if (!entry) return false;
        map.delete(key);
        if (entry.onEvict) entry.onEvict(key, entry.value);
        return true;
      },
      touch(key) {
        const entry = map.get(key);
        if (entry) entry.used = ++clock;
      },
      evict,
      keys: () => Array.from(map.keys()),
      clear() {
        for (const entry of map.values()) if (entry.onEvict) entry.onEvict(entry.key, entry.value);
        map.clear();
      },
    };
  }

  return { MAX_TEXTURES, rigInfluenceFor, createLru };
}));
