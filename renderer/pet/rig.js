/* 花生桌宠 · 骨架（v0.17.0 S1）。
 * 网格：16px 网格，只保留 alpha 覆盖 > 2% 的格子；8 根骨骼；线性混合蒙皮。
 * 网格按「所有帧的并集轮廓」生成，所以 120 帧里任何一张都能被同一套骨架变形，
 * 换图时骨架参数不断（骨架 ⊥ 纹理）。
 * 浏览器里挂到 window.PEANUT_RIG；Node 里可 require，供 test/ 下的测试使用。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_RIG = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const W = 640;
  const H = 848;
  const CELL = 16;
  const ALPHA_THRESHOLD = 24;
  const COVER = 0.02;
  const COLS = Math.ceil(W / CELL);
  const ROWS = Math.ceil(H / CELL);

  /* 骨骼锚点：由待机帧轮廓实测（图像坐标 640×848）。 */
  const P = {
    neck: [308, 400],
    face: [302, 258],
    earL: [218, 165],
    earR: [398, 170],
    tail: [468, 522],
    pawL: [150, 700],
    pawR: [322, 715],
    bottom: [300, 820],
  };
  const BONES = ['body', 'skull', 'face', 'earL', 'earR', 'tail', 'pawL', 'pawR'];
  const PARAM_KEYS = ['yaw', 'pitch', 'faceYaw', 'facePitch', 'roll', 'earL', 'earR', 'tail', 'pawL', 'pawR', 'lean', 'breath', 'bobY'];

  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ss = (a, b, v) => {
    let t = (v - a) / (b - a);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return t * t * (3 - 2 * t);
  };

  /* 2×3 仿射 [a,b,c,d,e,f]：x' = a·x + c·y + e，y' = b·x + d·y + f。 */
  const mul = (A, B) => [
    A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
    A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
  ];
  const rot = (px, py, rad) => {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [c, s, -s, c, px - c * px + s * py, py - s * px - c * py];
  };
  const tr = (tx, ty) => [1, 0, 0, 1, tx, ty];
  const sc = (px, py, sx, sy) => [sx, 0, 0, sy, px - sx * px, py - sy * py];

  /* 区域 smoothstep + 面部高斯，每顶点 8 根骨骼归一化。 */
  function weightsAt(x, y) {
    const headW = ss(430, 330, y);
    const earL = ss(215, 120, y) * ss(300, 235, x);
    const earR = ss(220, 125, y) * ss(310, 380, x);
    const faceG = Math.exp(-(((x - 302) ** 2) / (2 * 95 * 95) + ((y - 258) ** 2) / (2 * 105 * 105)));
    const tail = ss(455, 520, x) * ss(480, 520, y) * ss(720, 660, y) * (1 - headW);
    const pawL = ss(680, 740, y) * ss(250, 195, x) * (1 - headW);
    const pawR = ss(680, 740, y) * ss(235, 285, x) * (1 - headW);
    const headRemain = headW * (1 - Math.min(1, earL + earR));
    const face = headRemain * faceG * 0.9;
    const w = [0, headRemain - face, face, earL, earR, tail, pawL, pawR];
    const used = w[1] + w[2] + w[3] + w[4] + w[5] + w[6] + w[7];
    w[0] = Math.max(0, 1 - used);
    const s = w.reduce((a, b) => a + b, 0) || 1;
    return w.map((v) => v / s);
  }

  /* 并集覆盖：多帧逐张累加，格子只要在任意一帧里覆盖 > 2% 就保留。 */
  function createCoverage() {
    return new Uint8Array(COLS * ROWS);
  }

  function accumulateCoverage(acc, rgba, width, height) {
    const need = CELL * CELL * COVER;
    for (let r = 0; r < ROWS; r++) {
      const y0 = r * CELL;
      const y1 = Math.min(height, y0 + CELL);
      if (y0 >= height) break;
      for (let c = 0; c < COLS; c++) {
        if (acc[r * COLS + c]) continue;
        const x0 = c * CELL;
        const x1 = Math.min(width, x0 + CELL);
        if (x0 >= width) break;
        let n = 0;
        for (let y = y0; y < y1; y++) {
          const off = y * width;
          for (let x = x0; x < x1; x++) if (rgba[(off + x) * 4 + 3] > ALPHA_THRESHOLD) n++;
        }
        if (n > need) acc[r * COLS + c] = 1;
      }
    }
    return acc;
  }

  /* 由覆盖标记生成网格：顶点只在被保留格子的角上创建，权重按坐标算。 */
  function buildMesh(cover) {
    const vIndex = new Int32Array((COLS + 1) * (ROWS + 1)).fill(-1);
    const verts = [];
    const vAt = (c, r) => {
      const k = r * (COLS + 1) + c;
      if (vIndex[k] < 0) {
        vIndex[k] = verts.length / 2;
        verts.push(c * CELL, r * CELL);
      }
      return vIndex[k];
    };
    const tris = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!cover[r * COLS + c]) continue;
        const a = vAt(c, r), b = vAt(c + 1, r), d = vAt(c, r + 1), e = vAt(c + 1, r + 1);
        tris.push(a, b, e, a, e, d);
      }
    }
    const count = verts.length / 2;
    const w = new Float32Array(count * BONES.length);
    for (let i = 0; i < count; i++) {
      const ww = weightsAt(verts[i * 2], verts[i * 2 + 1]);
      for (let b = 0; b < BONES.length; b++) w[i * BONES.length + b] = ww[b];
    }
    return {
      verts: new Float32Array(verts),
      tris: new Uint16Array(tris),
      count,
      w,
      cells: cover.reduce((a, b) => a + b, 0),
    };
  }

  /* 单帧快捷入口（与原型一致：只按一张图的轮廓建网格）。 */
  function buildMeshFromRgba(rgba, width, height) {
    return buildMesh(accumulateCoverage(createCoverage(), rgba, width || W, height || H));
  }

  function scaleParams(p, k) {
    if (k === 1) return p;
    const out = {};
    for (const key of PARAM_KEYS) out[key] = (p[key] || 0) * k;
    return out;
  }

  /* 骨骼矩阵：body ← 根 ∘ 倾斜 ∘ 呼吸；skull ← body ∘ 绕颈旋转 ∘ 平移 ∘ 横向压缩；
   * face ← skull ∘ 视差平移；耳 ← skull ∘ 绕耳根旋转；尾/爪 ← body。 */
  function boneMatrices(params, influence) {
    const p = scaleParams(params, influence == null ? 1 : influence);
    const lean = clamp(p.lean || 0, -0.25, 0.25);
    const base = mul(
      mul(rot(P.bottom[0], P.bottom[1], lean), sc(P.bottom[0], P.bottom[1], 1 + (p.breath || 0) * 0.4, 1 + (p.breath || 0))),
      tr(0, p.bobY || 0),
    );
    const head = mul(base, mul(rot(P.neck[0], P.neck[1], p.roll || 0),
      mul(tr((p.yaw || 0) * 7, (p.pitch || 0) * 5), sc(P.neck[0], P.neck[1], 1 - Math.abs(p.yaw || 0) * 0.035, 1))));
    return [
      base,
      head,
      mul(head, tr((p.faceYaw || 0) * 13, (p.facePitch || 0) * 10)),
      mul(head, rot(P.earL[0], P.earL[1], p.earL || 0)),
      mul(head, rot(P.earR[0], P.earR[1], p.earR || 0)),
      mul(base, rot(P.tail[0], P.tail[1], p.tail || 0)),
      mul(base, mul(tr(0, (p.pawL || 0) * 10), rot(P.pawL[0], P.pawL[1], (p.pawL || 0) * 0.04))),
      mul(base, mul(tr(0, (p.pawR || 0) * 10), rot(P.pawR[0], P.pawR[1], (p.pawR || 0) * 0.04))),
    ];
  }

  /* 线性混合蒙皮：out 每顶点 4 个数 [x, y, u, v]（位置 + 原图 UV）。 */
  function deform(mesh, mats, out) {
    const n = mesh.count, src = mesh.verts, w = mesh.w, nb = BONES.length;
    for (let i = 0; i < n; i++) {
      const rx = src[i * 2], ry = src[i * 2 + 1];
      let x = 0, y = 0;
      for (let b = 0; b < nb; b++) {
        const wt = w[i * nb + b];
        if (wt <= 0) continue;
        const M = mats[b];
        x += wt * (M[0] * rx + M[2] * ry + M[4]);
        y += wt * (M[1] * rx + M[3] * ry + M[5]);
      }
      out[i * 4] = x;
      out[i * 4 + 1] = y;
      out[i * 4 + 2] = rx / W;
      out[i * 4 + 3] = ry / H;
    }
    return out;
  }

  /* 头部与身体在图像坐标里的位移（px），用于命中判定补偿：头会跟着视线动，
   * 拖窗时整个身体还会上下晃。 */
  function headShift(params, influence) {
    const p = scaleParams(params, influence == null ? 1 : influence);
    return {
      headDx: (p.yaw || 0) * 7 + (p.faceYaw || 0) * 13,
      headDy: (p.pitch || 0) * 5 + (p.facePitch || 0) * 10,
      bodyDy: p.bobY || 0,
      neckY: P.neck[1],
    };
  }

  return {
    W, H, CELL, COLS, ROWS, ALPHA_THRESHOLD, COVER, P, BONES, PARAM_KEYS, DEG,
    clamp, ss, mul, rot, tr, sc,
    weightsAt, createCoverage, accumulateCoverage, buildMesh, buildMeshFromRgba,
    scaleParams, boneMatrices, deform, headShift,
  };
}));
