/* 帧清单与纹理 LRU 测试。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const CLIPS = require('../renderer/pet/clips.js');

test('骨架影响：待机与眨眼为 1，照片自带动作的帧调低', () => {
  assert.equal(CLIPS.rigInfluenceFor('idle'), 1);
  assert.equal(CLIPS.rigInfluenceFor('blink'), 1);
  assert.equal(CLIPS.rigInfluenceFor('extra-blink-3'), 1);
  assert.equal(CLIPS.rigInfluenceFor('happy'), 1);
  assert.equal(CLIPS.rigInfluenceFor('left'), 1);
  assert.equal(CLIPS.rigInfluenceFor('right-mid'), 1);
  assert.equal(CLIPS.rigInfluenceFor('yawn'), 0.3);
  assert.equal(CLIPS.rigInfluenceFor('tilt-left-2'), 0.35);
  assert.equal(CLIPS.rigInfluenceFor('look-up'), 0.35);
  assert.equal(CLIPS.rigInfluenceFor('extra-sniff-4'), 0.45);
  assert.equal(CLIPS.rigInfluenceFor(undefined), 1);
});

test('LRU：超出上限时淘汰最久未用的一项并回调', () => {
  const evicted = [];
  const lru = CLIPS.createLru(2);
  lru.set('a', 1, (k) => evicted.push(k));
  lru.set('b', 2, (k) => evicted.push(k));
  lru.get('a');
  lru.set('c', 3, (k) => evicted.push(k));
  lru.evict();
  assert.equal(lru.size, 2);
  assert.deepEqual(evicted, ['b']);
  assert.equal(lru.has('a'), true);
  assert.equal(lru.has('b'), false);
});

test('LRU：被钉住的项不淘汰', () => {
  const lru = CLIPS.createLru(1);
  lru.set('base', 1);
  lru.set('other', 2);
  lru.evict(new Set(['base']));
  assert.equal(lru.has('base'), true);
  assert.equal(lru.has('other'), false);
});

test('LRU：重复 set 同一项不增加数量，delete 会回调', () => {
  const evicted = [];
  const lru = CLIPS.createLru(4);
  lru.set('a', 1, (k) => evicted.push(k));
  lru.set('a', 2, (k) => evicted.push(k));
  assert.equal(lru.size, 1);
  assert.equal(lru.get('a'), 2);
  assert.equal(lru.delete('a'), true);
  assert.deepEqual(evicted, ['a']);
  assert.equal(lru.delete('a'), false);
});

test('LRU：peek 不刷新顺序，clear 全部回调', () => {
  const evicted = [];
  const lru = CLIPS.createLru(2);
  lru.set('a', 1, (k) => evicted.push(k));
  lru.set('b', 2, (k) => evicted.push(k));
  lru.peek('a');
  lru.set('c', 3, (k) => evicted.push(k));
  lru.evict();
  assert.deepEqual(evicted, ['a']);
  lru.clear();
  assert.equal(lru.size, 0);
  assert.deepEqual(evicted.sort(), ['a', 'b', 'c']);
});

function createFakeImageFactory() {
  const created = [];
  const factory = () => {
    const listeners = {};
    const img = {
      _src: '',
      onload: null,
      onerror: null,
      removedAttr: false,
      addEventListener(type, fn) { listeners[type] = fn; },
      removeAttribute(attr) { if (attr === 'src') { this.removedAttr = true; this._src = ''; } },
      get src() { return this._src; },
      set src(val) {
        this._src = val;
        if (val) {
          queueMicrotask(() => {
            if (val.includes('broken')) {
              if (listeners.error) listeners.error();
              else if (this.onerror) this.onerror();
            } else {
              if (listeners.load) listeners.load();
              else if (this.onload) this.onload();
            }
          });
        }
      },
    };
    created.push(img);
    return img;
  };
  return { created, factory };
}

test('FrameLoader：启动仅预加载核心常驻帧，不解码百余张表情与片段帧', async () => {
  const frames = {};
  for (const k of CLIPS.CORE_FRAMES) frames[k] = `${k}.webp`;
  for (let i = 1; i <= 40; i++) frames[`extra-${i}`] = `extra-${i}.webp`;

  const { created, factory } = createFakeImageFactory();
  const ready = [];
  const loader = CLIPS.createFrameLoader({
    frames,
    createImage: factory,
    onReady: (name) => ready.push(name),
  });
  await loader.preloadCore();
  assert.equal(loader.size, CLIPS.CORE_FRAMES.length);
  assert.equal(created.length, CLIPS.CORE_FRAMES.length);
  assert.deepEqual(ready.sort(), [...CLIPS.CORE_FRAMES].sort());
});

test('FrameLoader：并发请求同一帧合并去重，超上限按 LRU 淘汰并清空 Image.src', async () => {
  const frames = {
    idle: 'idle.webp',
    blink: 'blink.webp',
    e1: 'e1.webp',
    e2: 'e2.webp',
    e3: 'e3.webp',
    e4: 'e4.webp',
  };
  const { created, factory } = createFakeImageFactory();
  const evicted = [];
  let activeFrame = 'idle';
  const loader = CLIPS.createFrameLoader({
    frames,
    coreFrames: ['idle', 'blink'],
    maxFrames: 4, // 2 张常驻 + 2 张动态槽位
    createImage: factory,
    getExtraPinned: () => [activeFrame],
    onEvict: (name, img) => evicted.push([name, img]),
  });
  await loader.preloadCore();

  // 同一帧并发 ensure 只创建 1 个 Image
  const [i1a, i1b] = await Promise.all([loader.ensure('e1'), loader.ensure('e1')]);
  assert.equal(i1a, i1b);
  assert.equal(created.length, 3);

  activeFrame = 'e2';
  await loader.ensure('e2');
  assert.equal(loader.size, 4);

  // 再加载 e3：e1 最久未用且未被 pin，应被淘汰并清空 src；idle/blink/e2 保留
  await loader.ensure('e3');
  assert.equal(loader.size, 4);
  assert.equal(loader.has('idle'), true);
  assert.equal(loader.has('blink'), true);
  assert.equal(loader.has('e2'), true);
  assert.equal(loader.has('e1'), false);
  assert.equal(evicted.length, 1);
  assert.equal(evicted[0][0], 'e1');
  assert.equal(evicted[0][1].src, '', '被淘汰的 Image 必须断开 src 以释放解码位图');
});

test('FrameLoader：36 帧动作片段滑窗预取全程不超过 24 张上限且不误杀待播窗口', async () => {
  const frames = {};
  for (const k of CLIPS.CORE_FRAMES) frames[k] = `${k}.webp`;
  const clipNames = Array.from({ length: 36 }, (_, i) => `clip-yawn-${String(i + 1).padStart(2, '0')}`);
  for (const k of clipNames) frames[k] = `${k}.webp`;

  const { factory } = createFakeImageFactory();
  let current = 'idle';
  const loader = CLIPS.createFrameLoader({
    frames,
    maxFrames: 24,
    createImage: factory,
    getExtraPinned: () => [current],
  });
  await loader.preloadCore();
  await loader.prefetchWindow(clipNames, 0, CLIPS.PREFETCH_AHEAD);

  for (let i = 0; i < clipNames.length; i++) {
    current = clipNames[i];
    assert.equal(loader.has(current), true, `第 ${i + 1} 帧播放前必须已在预取窗口内就绪`);
    await loader.prefetchWindow(clipNames, i + 1, CLIPS.PREFETCH_AHEAD);
    assert.ok(loader.size <= 24, `缓存帧数=${loader.size} 不得超过 24`);
  }
  current = 'idle';
  for (const k of clipNames) loader.drop(k);
  assert.equal(loader.size, CLIPS.CORE_FRAMES.length, '片段播完释放后回到核心常驻帧数量');
});
