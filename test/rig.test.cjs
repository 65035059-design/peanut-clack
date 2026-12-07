/* 骨架模块测试：权重归一、网格生成、静止不变形、头部跟随视线、命中位移。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const RIG = require('../renderer/pet/rig.js');

function fakeMesh(points) {
  const verts = new Float32Array(points.flat());
  const w = new Float32Array(points.length * RIG.BONES.length);
  points.forEach(([x, y], i) => {
    const ww = RIG.weightsAt(x, y);
    ww.forEach((v, b) => { w[i * RIG.BONES.length + b] = v; });
  });
  return { verts, tris: new Uint16Array([]), count: points.length, w };
}

function rgbaWithRect(x0, y0, x1, y1, width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) data[(y * width + x) * 4 + 3] = 255;
  }
  return data;
}

test('权重：任意点 8 根骨骼权重和为 1 且非负', () => {
  for (let y = 0; y <= RIG.H; y += 40) {
    for (let x = 0; x <= RIG.W; x += 40) {
      const w = RIG.weightsAt(x, y);
      assert.equal(w.length, 8);
      const sum = w.reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1) < 1e-9, `(${x},${y}) 权重和 ${sum}`);
      w.forEach((v) => assert.ok(v >= 0, `(${x},${y}) 出现负权重 ${v}`));
    }
  }
});

test('权重：耳根区域主要归耳朵，面部区域主要归脸', () => {
  const ear = RIG.weightsAt(218, 120);
  assert.ok(ear[3] > 0.5, `左耳权重 ${ear[3]}`);
  const face = RIG.weightsAt(302, 258);
  assert.ok(face[2] > 0.3, `面部权重 ${face[2]}`);
  const body = RIG.weightsAt(300, 600);
  assert.ok(body[0] > 0.5, `身体权重 ${body[0]}`);
});

test('覆盖：alpha 超过阈值的格子保留，空格子不保留', () => {
  const cover = RIG.createCoverage();
  RIG.accumulateCoverage(cover, rgbaWithRect(0, 0, 160, 160, RIG.W, RIG.H), RIG.W, RIG.H);
  assert.equal(cover[0], 1);
  assert.equal(cover[RIG.COLS - 1], 0);
  assert.equal(cover[RIG.COLS * (RIG.ROWS - 1)], 0);
});

test('覆盖：多帧取并集，第二帧更宽也能进网格', () => {
  const cover = RIG.createCoverage();
  RIG.accumulateCoverage(cover, rgbaWithRect(100, 100, 300, 300, RIG.W, RIG.H), RIG.W, RIG.H);
  const before = RIG.buildMesh(cover).count;
  RIG.accumulateCoverage(cover, rgbaWithRect(100, 100, 500, 300, RIG.W, RIG.H), RIG.W, RIG.H);
  const after = RIG.buildMesh(cover).count;
  assert.ok(after > before, `并集后顶点应增加：${before} → ${after}`);
});

test('网格：三角形索引都在顶点范围内，顶点数与坐标数组一致', () => {
  const cover = RIG.createCoverage();
  RIG.accumulateCoverage(cover, rgbaWithRect(96, 96, 544, 800, RIG.W, RIG.H), RIG.W, RIG.H);
  const mesh = RIG.buildMesh(cover);
  assert.equal(mesh.verts.length, mesh.count * 2);
  assert.ok(mesh.tris.length % 3 === 0);
  for (const idx of mesh.tris) assert.ok(idx < mesh.count, `索引越界 ${idx}`);
});

test('骨骼：静止参数下所有骨骼矩阵都是单位变换', () => {
  const mats = RIG.boneMatrices({});
  mats.forEach((M, b) => {
    assert.ok(Math.abs(M[0] - 1) < 1e-9 && Math.abs(M[3] - 1) < 1e-9, `骨骼 ${b} 缩放不为 1`);
    assert.ok(Math.abs(M[1]) < 1e-9 && Math.abs(M[2]) < 1e-9, `骨骼 ${b} 有旋转`);
    assert.ok(Math.abs(M[4]) < 1e-9 && Math.abs(M[5]) < 1e-9, `骨骼 ${b} 有平移`);
  });
});

test('蒙皮：静止时顶点回到原位，UV 等于原图归一化坐标', () => {
  const mesh = fakeMesh([[302, 258], [300, 700], [150, 700]]);
  const out = new Float32Array(mesh.count * 4);
  RIG.deform(mesh, RIG.boneMatrices({}), out);
  for (let i = 0; i < mesh.count; i++) {
    assert.ok(Math.abs(out[i * 4] - mesh.verts[i * 2]) < 1e-6);
    assert.ok(Math.abs(out[i * 4 + 1] - mesh.verts[i * 2 + 1]) < 1e-6);
    assert.ok(Math.abs(out[i * 4 + 2] - mesh.verts[i * 2] / RIG.W) < 1e-6);
    assert.ok(Math.abs(out[i * 4 + 3] - mesh.verts[i * 2 + 1] / RIG.H) < 1e-6);
  }
});

test('蒙皮：视线向右时头部比身体位移大', () => {
  const mesh = fakeMesh([[302, 258], [300, 760]]);
  const out = new Float32Array(mesh.count * 4);
  RIG.deform(mesh, RIG.boneMatrices({ yaw: 1, faceYaw: 1, pitch: 0, facePitch: 0 }), out);
  const headDx = out[0] - 302;
  const bodyDx = out[4] - 300;
  assert.ok(headDx > 10, `头部位移 ${headDx}`);
  assert.ok(Math.abs(bodyDx) < 1, `身体位移 ${bodyDx}`);
});

test('影响系数：0 时骨架不起作用，1 时完全生效', () => {
  const mesh = fakeMesh([[302, 258]]);
  const out = new Float32Array(4);
  RIG.deform(mesh, RIG.boneMatrices({ yaw: 1, faceYaw: 1 }, 0), out);
  assert.ok(Math.abs(out[0] - 302) < 1e-6, `影响 0 时仍有位移 ${out[0] - 302}`);
  RIG.deform(mesh, RIG.boneMatrices({ yaw: 1, faceYaw: 1 }, 1), out);
  assert.ok(out[0] - 302 > 10);
});

test('倾斜被钳制在 ±0.25 rad', () => {
  const mats = RIG.boneMatrices({ lean: 5 });
  const c = Math.cos(0.25), s = Math.sin(0.25);
  assert.ok(Math.abs(mats[0][0] - c) < 1e-9 && Math.abs(mats[0][1] - s) < 1e-9, '倾斜未被钳制');
});

test('命中位移：静止为 0，随视线变化', () => {
  const rest = RIG.headShift({});
  assert.equal(rest.headDx, 0);
  assert.equal(rest.headDy, 0);
  assert.equal(rest.bodyDy, 0);
  const moved = RIG.headShift({ yaw: 1, faceYaw: 1, pitch: 0.5, facePitch: 0.5, bobY: -3 });
  assert.ok(moved.headDx > 15);
  assert.ok(moved.headDy > 5);
  assert.equal(moved.bodyDy, -3);
  assert.equal(moved.neckY, RIG.P.neck[1]);
});
