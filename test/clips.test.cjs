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
