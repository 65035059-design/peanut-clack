/* 花生桌宠 · 散步画面（施工单 02 第 3 段）。
 * 只做一件事：按主进程发来的指令播帧、平移、镜像。
 * 状态机在主进程；这里不自己决定什么时候走、走多远。
 * 普通 canvas 2D，不进 WebGL 骨架（骨架是按坐姿做的，侧面帧塞进去会被切或扭坏）。
 *
 * 内存策略：init 时把 44 张 webp 以压缩 Blob（合计 ~2.9MB）读入内存，绕开 Blink Image 缓存；
 * 播放期用 createImageBitmap 按阶段滑动窗口解码、用完立即 .close()，峰值同时驻留 ≤ 16 帧（~60MB），
 * 保留 1103×848 原尺寸清晰度的同时把渲染进程峰值压在 200MB 以内。 */
(function () {
  'use strict';

  const STAND_WINDOW_AHEAD = 5; // 站起/坐下预解码窗口（帧间隔 83ms，5 帧 = 416ms 缓冲）

  const canvas = document.getElementById('walk');
  const ctx = canvas.getContext('2d');

  let cfg = null;                 // init 载荷
  let sessionGen = 0;             // 每次 init / release 递增，丢弃过期异步解码
  const blobs = { standTurn: [], walkRight: [] };
  const bitmaps = { standTurn: [], walkRight: [] };
  const decoding = { standTurn: [], walkRight: [] };
  const keepSet = { standTurn: new Set(), walkRight: new Set() };
  let deferredClose = [];         // 仍被 lastDraw / crossfade 暂引用的待关位图

  let phase = null;               // 当前指令
  let phaseStart = 0;
  let lastDraw = null;            // 上一帧画了什么：{ img, anchorX, mirror }
  let lastFrameIndex = -1;        // 上一帧在片段里的序号（探针用）
  let crossfade = null;           // 镜像方向变了时的 150ms 交叉淡化
  let rafId = 0;
  let lastTick = 0;
  const perf = { frames: 0, sumMs: 0, maxMs: 0, lastReport: 0 };
  const total = { frames: 0, sumMs: 0, maxMs: 0 };   // 全程累计，探针读这个
  let mouseEvents = 0;                                // 穿透正常的话应该一直是 0
  for (const type of ['mousedown', 'mouseup', 'click', 'mousemove', 'wheel']) {
    window.addEventListener(type, () => { mouseEvents += 1; }, true);
  }

  function report(payload) {
    if (window.peanutAPI && window.peanutAPI.walkReport) window.peanutAPI.walkReport(payload);
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function clear() {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  /* 把一帧画到 anchorX（屏幕坐标）上。
     不镜像：裁切帧里 x = anchorInCrop 的那条线落在 anchorX 上（和原窗口的座位对齐）。
     镜像：绕「第 0 帧里狗自己的左右中心」翻，并且让这个中心落在它不镜像时所在的位置，
     这样第 0 帧镜像后仍然坐在原座位上。绕帧中心翻会让狗整体横移约 8.5px。 */
  function drawFrame(img, anchorX, mirror, alpha) {
    if (!img || !cfg) return;
    const s = cfg.scale;
    const w = cfg.frameW * s;
    const h = cfg.frameH * s;
    const ax = anchorX - cfg.winX;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    // 和原窗口 .pet 的 drop-shadow(0 12px 16px rgba(0,0,0,.28)) 保持一致
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 16 * cfg.size;
    ctx.shadowOffsetY = 12 * cfg.size;
    if (mirror) {
      const axis = cfg.mirrorAxisInCrop || cfg.anchorInCrop;
      const axisOnScreen = ax + (axis - cfg.anchorInCrop) * s;
      ctx.translate(axisOnScreen, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(img, -axis * s, 0, w, h);
    } else {
      ctx.drawImage(img, ax - cfg.anchorInCrop * s, 0, w, h);
    }
    ctx.restore();
  }

  function loadBlob(url) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      xhr.responseType = 'blob';
      xhr.onload = () => {
        if ((xhr.status === 200 || xhr.status === 0) && xhr.response) resolve(xhr.response);
        else reject(new Error(`load blob failed (${xhr.status}): ${url}`));
      };
      xhr.onerror = () => reject(new Error(`xhr error: ${url}`));
      xhr.send();
    });
  }

  function isInUse(bmp) {
    if (!bmp) return false;
    if (lastDraw && lastDraw.img === bmp) return true;
    if (crossfade && crossfade.from && crossfade.from.img === bmp) return true;
    return false;
  }

  function safeClose(bmp) {
    if (!bmp) return;
    try { if (bmp.close) bmp.close(); } catch { /* 忽略 */ }
  }

  function flushDeferredClose() {
    if (!deferredClose.length) return;
    const stillUsed = [];
    for (const bmp of deferredClose) {
      if (isInUse(bmp)) stillUsed.push(bmp);
      else safeClose(bmp);
    }
    deferredClose = stillUsed;
  }

  function ensureFrame(clip, idx) {
    const list = blobs[clip];
    if (!list || idx < 0 || idx >= list.length) return Promise.resolve(null);
    if (bitmaps[clip][idx]) return Promise.resolve(bitmaps[clip][idx]);
    if (decoding[clip][idx]) return decoding[clip][idx];
    const gen = sessionGen;
    const p = createImageBitmap(list[idx]).then((bmp) => {
      if (decoding[clip]) decoding[clip][idx] = null;
      if (gen !== sessionGen || !keepSet[clip].has(idx)) {
        safeClose(bmp);
        return null;
      }
      bitmaps[clip][idx] = bmp;
      return bmp;
    }).catch((err) => {
      if (decoding[clip]) decoding[clip][idx] = null;
      throw err;
    });
    decoding[clip][idx] = p;
    return p;
  }

  function syncClipWindow(clip, wantedIndices) {
    const wanted = new Set(wantedIndices);
    keepSet[clip] = wanted;
    const arr = bitmaps[clip];
    for (let i = 0; i < arr.length; i++) {
      const bmp = arr[i];
      if (bmp && !wanted.has(i)) {
        arr[i] = null;
        if (isInUse(bmp)) deferredClose.push(bmp);
        else safeClose(bmp);
      }
    }
    const jobs = [];
    for (const idx of wanted) {
      if (idx >= 0 && idx < blobs[clip].length) jobs.push(ensureFrame(clip, idx));
    }
    return Promise.all(jobs);
  }

  /* standTurn 始终钉住首帧 0 和末帧 n-1（仅 2 帧 ≈ 7.5MB），确保任意切换第 0ms 有帧可画。 */
  function standPinnedIndices() {
    const n = blobs.standTurn.length;
    if (!n) return [];
    return n > 1 ? [0, n - 1] : [0];
  }

  function updateStandWindow(curIdx, reverse) {
    const n = blobs.standTurn.length;
    if (!n) return;
    const wanted = standPinnedIndices();
    const step = reverse ? -1 : 1;
    // 留前一帧 + 当前帧 + 往前预热 STAND_WINDOW_AHEAD 帧
    const prev = curIdx - step;
    if (prev >= 0 && prev < n) wanted.push(prev);
    for (let k = 0; k <= STAND_WINDOW_AHEAD; k++) {
      const idx = curIdx + step * k;
      if (idx >= 0 && idx < n) wanted.push(idx);
    }
    syncClipWindow('standTurn', wanted).catch(() => {});

    // 正播快结束（剩 ≤ 3 帧）时提前预热 walkRight 前 6 帧，无缝衔接走路且不冲高内存峰值
    if (!reverse && n - 1 - curIdx <= 3 && blobs.walkRight.length) {
      const pre = [];
      for (let i = 0; i < Math.min(6, blobs.walkRight.length); i++) pre.push(i);
      syncClipWindow('walkRight', pre).catch(() => {});
    }
  }

  function activateWalkWindow() {
    syncClipWindow('standTurn', standPinnedIndices()).catch(() => {});
    const all = [];
    for (let i = 0; i < blobs.walkRight.length; i++) all.push(i);
    syncClipWindow('walkRight', all).catch(() => {});
  }

  function pickBitmap(clip, idx, reverse) {
    const arr = bitmaps[clip];
    if (!arr || !arr.length) return null;
    const n = arr.length;
    const target = ((idx % n) + n) % n;
    if (arr[target]) return arr[target];
    // 兜底：若目标帧仍在异步解码中，退回最近已就绪的一帧，绝不闪空
    const backStep = reverse ? 1 : -1;
    for (let d = 1; d < n; d++) {
      const cand = target + backStep * d;
      if (cand >= 0 && cand < n && arr[cand]) return arr[cand];
    }
    for (let i = 0; i < n; i++) {
      if (arr[i]) return arr[i];
    }
    return lastDraw ? lastDraw.img : null;
  }

  function releaseFrames() {
    sessionGen += 1;
    lastDraw = null;
    crossfade = null;
    for (const key of ['standTurn', 'walkRight']) {
      keepSet[key] = new Set();
      for (const bmp of bitmaps[key]) safeClose(bmp);
      bitmaps[key] = [];
      decoding[key] = [];
      blobs[key] = [];
    }
    for (const bmp of deferredClose) safeClose(bmp);
    deferredClose = [];
  }

  function beginPhase(next) {
    phase = next;
    phaseStart = performance.now();
    // 镜像方向变了（走回来时）：先用 150ms 交叉淡化，不硬切。
    if (lastDraw && typeof next.mirror === 'boolean' && lastDraw.mirror !== next.mirror) {
      crossfade = { from: lastDraw, start: phaseStart, ms: cfg ? cfg.handoverMs : 150 };
    } else {
      crossfade = null;
    }

    if (next.phase === 'handover') {
      updateStandWindow(0, false);
    } else if (next.phase === 'stand' || next.phase === 'sit') {
      // 进入坐下时立刻释放 walkRight，腾出 52MB 再滑窗解码 standTurn
      syncClipWindow('walkRight', []).catch(() => {});
      const n = blobs.standTurn.length;
      updateStandWindow(next.reverse ? Math.max(0, n - 1) : 0, !!next.reverse);
    } else if (next.phase === 'walk') {
      activateWalkWindow();
    }
    flushDeferredClose();

    if (!rafId) {
      lastTick = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    rafId = requestAnimationFrame(tick);
    const dt = now - lastTick;
    lastTick = now;
    perf.frames += 1;
    perf.sumMs += dt;
    if (dt > perf.maxMs) perf.maxMs = dt;
    total.frames += 1;
    total.sumMs += dt;
    if (dt > total.maxMs) total.maxMs = dt;
    if (now - perf.lastReport >= 1000) {
      perf.lastReport = now;
      report({
        type: 'stats',
        phase: phase ? phase.phase : null,
        frames: perf.frames,
        avgMs: perf.frames ? Number((perf.sumMs / perf.frames).toFixed(2)) : 0,
        maxMs: Number(perf.maxMs.toFixed(2)),
      });
      perf.frames = 0; perf.sumMs = 0; perf.maxMs = 0;
    }

    if (!phase || !cfg) return;
    const elapsed = now - phaseStart;
    const frameMs = 1000 / (cfg.fps || 12);
    clear();

    // 镜像切换的交叉淡化：旧帧淡出、新帧淡入
    let cross = 1;
    if (crossfade) {
      cross = Math.min(1, (now - crossfade.start) / crossfade.ms);
      if (cross >= 1) {
        crossfade = null;
        flushDeferredClose();
      }
    }

    let done = false;
    if (phase.phase === 'handover') {
      const a = Math.min(1, elapsed / cfg.handoverMs);
      const img = pickBitmap('standTurn', 0, false);
      drawFrame(img, phase.anchorX, phase.mirror, a);
      lastDraw = { img, anchorX: phase.anchorX, mirror: phase.mirror };
      done = a >= 1;
    } else if (phase.phase === 'stand' || phase.phase === 'sit') {
      const clip = phase.clip || 'standTurn';
      const n = blobs[clip] ? blobs[clip].length : 0;
      const raw = Math.min(Math.max(0, n - 1), Math.floor(elapsed / frameMs));
      const idx = phase.reverse ? n - 1 - raw : raw;
      if (idx !== lastFrameIndex) updateStandWindow(idx, !!phase.reverse);
      const img = pickBitmap(clip, idx, !!phase.reverse);
      drawFrame(img, phase.anchorX, phase.mirror, cross);
      if (cross < 1 && crossfade) drawFrame(crossfade.from.img, crossfade.from.anchorX, crossfade.from.mirror, 1 - cross);
      lastDraw = { img, anchorX: phase.anchorX, mirror: phase.mirror };
      lastFrameIndex = idx;
      flushDeferredClose();
      done = elapsed >= n * frameMs;
    } else if (phase.phase === 'walk') {
      const clip = phase.clip || 'walkRight';
      const n = blobs[clip] ? blobs[clip].length : 0;
      const dist = Math.abs(phase.toX - phase.fromX);
      const duration = phase.speedPxPerSec > 0 ? (dist / phase.speedPxPerSec) * 1000 : 0;
      const t = duration > 0 ? Math.min(1, elapsed / duration) : 1;
      const anchorX = phase.fromX + (phase.toX - phase.fromX) * t;
      const idx = n > 0 ? Math.floor(elapsed / frameMs) % n : 0;
      const img = pickBitmap(clip, idx, false);
      drawFrame(img, anchorX, phase.mirror, cross);
      if (cross < 1 && crossfade) drawFrame(crossfade.from.img, crossfade.from.anchorX, crossfade.from.mirror, 1 - cross);
      lastDraw = { img, anchorX, mirror: phase.mirror };
      lastFrameIndex = idx;
      flushDeferredClose();
      done = t >= 1;
    } else if (phase.phase === 'return') {
      const a = 1 - Math.min(1, elapsed / cfg.handoverMs);
      if (lastDraw) drawFrame(lastDraw.img, lastDraw.anchorX, lastDraw.mirror, a);
      done = a <= 0;
    }

    if (done) {
      const finished = phase;
      phase = null;
      if (finished.phase === 'sit') {
        // 坐好进入 stay 发呆期间：只保留首尾帧 + 开头预热帧，随时准备起身往回走
        updateStandWindow(0, false);
        flushDeferredClose();
      } else if (finished.phase === 'return') {
        cancelAnimationFrame(rafId);
        rafId = 0;
        clear();
        releaseFrames();
      }
      report({ type: 'phase-done', phase: finished.phase });
    }
  }

  function onCommand(payload) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.type === 'init') {
      releaseFrames();
      cfg = payload;
      const gen = sessionGen;
      resize();
      const clips = payload.clips || {};
      Promise.all([
        Promise.all((clips.standTurn || []).map(loadBlob)),
        Promise.all((clips.walkRight || []).map(loadBlob)),
      ]).then(async ([stBlobs, wrBlobs]) => {
        if (gen !== sessionGen) return;
        blobs.standTurn = stBlobs;
        blobs.walkRight = wrBlobs;
        bitmaps.standTurn = new Array(stBlobs.length).fill(null);
        bitmaps.walkRight = new Array(wrBlobs.length).fill(null);
        decoding.standTurn = new Array(stBlobs.length).fill(null);
        decoding.walkRight = new Array(wrBlobs.length).fill(null);

        // 只预解码 standTurn 开头窗口 + 首尾锚帧（7 帧 ≈ 26MB），不一次性解全部 44 帧
        const initialWanted = standPinnedIndices();
        for (let i = 0; i <= Math.min(STAND_WINDOW_AHEAD, stBlobs.length - 1); i++) initialWanted.push(i);
        await syncClipWindow('standTurn', initialWanted);
        if (gen !== sessionGen) return;

        // 先把第 0 帧画一遍，证明素材真的能画；再清掉，等主进程叫我们淡入。
        drawFrame(pickBitmap('standTurn', 0, false), cfg.anchorX, false, 1);
        clear();
        report({ type: 'ready', standTurn: blobs.standTurn.length, walkRight: blobs.walkRight.length });
      }).catch((err) => {
        report({ type: 'error', message: String((err && err.message) || err) });
      });
      return;
    }
    if (payload.type === 'phase') {
      if (!cfg) return;
      beginPhase(payload);
    }
  }

  if (window.peanutAPI && window.peanutAPI.onWalkCommand) {
    window.peanutAPI.onWalkCommand(onCommand);
  }
  window.addEventListener('resize', resize);
  resize();

  function countDecoded(key) {
    return bitmaps[key].reduce((n, b) => n + (b ? 1 : 0), 0);
  }

  // 探针用：读当前画面状态
  window.__walkProbe = {
    state: () => ({
      hasCfg: !!cfg,
      phase: phase ? phase.phase : null,
      frames: { standTurn: blobs.standTurn.length, walkRight: blobs.walkRight.length },
      decodedFrames: { standTurn: countDecoded('standTurn'), walkRight: countDecoded('walkRight') },
      lastDraw: lastDraw ? { anchorX: lastDraw.anchorX, mirror: lastDraw.mirror } : null,
      frameIndex: lastFrameIndex,
      canvas: { w: canvas.width, h: canvas.height },
      frameSize: cfg ? { w: cfg.frameW, h: cfg.frameH } : null,
      perf: { ...perf },
      total: { ...total, avgMs: total.frames ? Number((total.sumMs / total.frames).toFixed(2)) : 0 },
      mouseEvents,
    }),
  };
})();
