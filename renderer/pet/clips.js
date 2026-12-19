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
  const MAX_DECODED_FRAMES = MAX_TEXTURES;
  const PREFETCH_AHEAD = 6;
  const CORE_FRAMES = Object.freeze([
    'idle',
    'blink',
    'left',
    'right',
    'both',
    'left-mid',
    'right-mid',
    'both-mid',
  ]);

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

  function detachImage(img) {
    if (!img) return;
    try {
      img.onload = null;
      img.onerror = null;
      if (typeof img.removeAttribute === 'function') img.removeAttribute('src');
      img.src = '';
    } catch { /* 忽略只读测试替身 */ }
  }

  /* 按需帧解码器 + 带上限 LRU：
   * 启动只预加载 coreFrames 并永久钉住；其余表情帧与 AI 片段帧按需加载，
   * 超出 maxFrames 时按最久未用淘汰并清理 Image 引用，让浏览器回收解码位图。 */
  function createFrameLoader(opts) {
    const o = opts || {};
    const frames = o.frames || {};
    const urlFor = o.urlFor || ((name) => String(frames[name] || ''));
    const makeImage = o.createImage || (() => new Image());
    const limit = o.maxFrames || MAX_DECODED_FRAMES;
    const coreSet = new Set((o.coreFrames || CORE_FRAMES).filter((name) => !!frames[name]));
    const getExtraPinned = o.getExtraPinned || null;
    const onReady = o.onReady || null;
    const onEvict = o.onEvict || null;

    const lru = createLru(limit);
    const inFlight = new Map();
    let evictions = 0;

    function pinnedSet() {
      const keep = new Set(coreSet);
      if (typeof getExtraPinned === 'function') {
        const extra = getExtraPinned();
        if (extra) {
          for (const name of extra) if (name) keep.add(name);
        }
      }
      return keep;
    }

    function evictNow() {
      lru.evict(pinnedSet());
    }

    function ensure(name) {
      if (!name || !frames[name]) return Promise.resolve(null);
      const cached = lru.get(name);
      if (cached) return Promise.resolve(cached);
      const pending = inFlight.get(name);
      if (pending) return pending.promise;

      let record = null;
      const promise = new Promise((resolve) => {
        const img = makeImage();
        let done = false;
        const finishOk = () => {
          if (done) return;
          done = true;
          inFlight.delete(name);
          if (record && record.cancelled) {
            detachImage(img);
            resolve(null);
            return;
          }
          lru.set(name, img, (evictedKey, evictedImg) => {
            evictions += 1;
            if (onEvict) { try { onEvict(evictedKey, evictedImg); } catch { /* 忽略 */ } }
            detachImage(evictedImg);
          });
          evictNow();
          if (onReady) { try { onReady(name, img); } catch { /* 忽略 */ } }
          resolve(img);
        };
        const finishErr = () => {
          if (done) return;
          done = true;
          inFlight.delete(name);
          detachImage(img);
          resolve(null);
        };
        record = { cancelled: false, promise: null };
        if (typeof img.addEventListener === 'function') {
          img.addEventListener('load', finishOk, { once: true });
          img.addEventListener('error', finishErr, { once: true });
        } else {
          img.onload = finishOk;
          img.onerror = finishErr;
        }
        img.src = urlFor(name);
        if (typeof img.decode === 'function') {
          img.decode().then(finishOk).catch(() => { /* 交给 load/error 兜底 */ });
        }
      });
      record.promise = promise;
      inFlight.set(name, record);
      return promise;
    }

    function preloadCore() {
      return Promise.all(Array.from(coreSet).map((name) => ensure(name)));
    }

    function prefetchWindow(names, startIndex, count) {
      if (!Array.isArray(names) || !names.length) return Promise.resolve([]);
      const start = Math.max(0, Number(startIndex) || 0);
      const span = Math.max(1, Number(count) || PREFETCH_AHEAD);
      const slice = names.slice(start, start + span);
      return Promise.all(slice.map((name) => ensure(name)));
    }

    function drop(name, options) {
      const force = !!(options && options.force);
      if (!name) return false;
      if (!force && pinnedSet().has(name)) return false;
      const pending = inFlight.get(name);
      if (pending) {
        pending.cancelled = true;
        inFlight.delete(name);
      }
      return lru.delete(name);
    }

    return {
      limit,
      coreFrames: () => Array.from(coreSet),
      get size() { return lru.size; },
      get inFlightSize() { return inFlight.size; },
      get evictions() { return evictions; },
      has: (name) => lru.has(name),
      get: (name) => lru.get(name),
      peek: (name) => lru.peek(name),
      keys: () => lru.keys(),
      entries: () => lru.keys().map((k) => [k, lru.peek(k)]),
      ensure,
      preloadCore,
      prefetchWindow,
      drop,
      evictNow,
      clear() {
        for (const rec of inFlight.values()) rec.cancelled = true;
        inFlight.clear();
        lru.clear();
      },
    };
  }

  return {
    MAX_TEXTURES,
    MAX_DECODED_FRAMES,
    PREFETCH_AHEAD,
    CORE_FRAMES,
    rigInfluenceFor,
    createLru,
    createFrameLoader,
  };
}));
