/* 花生桌宠 · 骨架引擎（v0.17.0 S1）。
 * 把「切图」换成「参数驱动的骨架」：视线连续、耳朵尾巴有速度有过冲、换帧用双纹理交叉淡入、
 * 像素级命中按当前位移补偿；全部弹簧静止且没有片段在播时停掉 rAF（待机零 CPU）。
 * 浏览器里挂到 window.PEANUT_ENGINE；拿不到 WebGL2 时 createEngine 返回 null，
 * 调用方退回 S0 的 <img> 管线。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PEANUT_ENGINE = api;
}(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function dep(globalName, path) {
    if (typeof window !== 'undefined' && window[globalName]) return window[globalName];
    return require(path);
  }

  const RIG = dep('PEANUT_RIG', './rig.js');
  const GAZE = dep('PEANUT_GAZE', './gaze.js');
  const CLIPS = dep('PEANUT_CLIPS', './clips.js');
  const GL = dep('PEANUT_GL', './gl.js');
  const SPRING = dep('PEANUT_SPRING', '../spring.js');

  const DEG = Math.PI / 180;
  // 弹簧物理与过渡收敛后立即暂停 rAF 空转，不再拖 15 秒微晃尾巴；输入/眨眼/动作随时秒唤醒。
  const IDLE_WINDOW_MS = 0;
  const COVER_BATCH = 4;
  const COVER_INTERVAL_MS = 60;
  const MESH_REBUILD_MIN_S = 0.25;
  const BLINK_IN = 60, BLINK_HOLD = 90, BLINK_OUT = 80;
  const BLINK_SINGLE = BLINK_IN + BLINK_HOLD + BLINK_OUT;
  const TILT_FADE_MS = 90;

  function createEngine(opts) {
    const canvas = opts.canvas;
    const frames = opts.frames || {};
    let renderer = GL.createRenderer(canvas, RIG.W, RIG.H);
    if (!renderer) return null;
    // 上下文恢复期间不要对旧纹理调 GL 删除（那些对象已经作废）。
    let suppressDeletes = false;

    const images = new Map();
    const requestedFrames = new Set();
    const lru = CLIPS.createLru(CLIPS.MAX_TEXTURES);
    const cover = RIG.createCoverage();
    const coveredFrames = new Set(opts.coveredFrames || []);
    const coverQueue = [];
    let coverTimer = null;
    let coverCount = 0;
    if (opts.initialCover && opts.initialCover.length === cover.length) {
      cover.set(opts.initialCover);
      coverCount = coveredFrames.size || 1;
    }

    let mesh = null;
    let vbuf = null;
    let meshDirty = false;
    let lastMeshBuildAt = -1;

    const S = {
      yaw: SPRING.createSpring(3.0, 0.9),
      pitch: SPRING.createSpring(3.0, 0.9),
      faceYaw: SPRING.createSpring(7.0, 0.9),
      facePitch: SPRING.createSpring(7.0, 0.9),
      roll: SPRING.createSpring(2.5, 0.7),
      earL: SPRING.createSpring(5.0, 0.3),
      earR: SPRING.createSpring(5.0, 0.3),
      tail: SPRING.createSpring(2.2, 0.35),
      pawL: SPRING.createSpring(9.0, 0.6),
      pawR: SPRING.createSpring(9.0, 0.6),
      lean: SPRING.createSpring(1.8, 0.6),
      bobY: SPRING.createSpring(2.2, 0.6),
    };
    const SPRING_KEYS = Object.keys(S);
    const params = {
      yaw: 0, pitch: 0, faceYaw: 0, facePitch: 0, roll: 0,
      earL: 0, earR: 0, tail: 0, pawL: 0, pawR: 0, lean: 0, breath: 0, bobY: 0,
    };

    let base = { name: 'idle', tex: null };
    let from = null;
    let mixT = 1;
    let fadeMs = 0;
    let pendingFrame = null;
    let pendingFadeMs = null;

    let blinkT = -1;
    let blinkDouble = false;
    let wagT = -1;
    let gaze = { yaw: 0, pitch: 0 };
    // 大角度回落通道：cur / prev 两张歪头帧之间做时间上的交叉淡入，amount 是整体叠加量。
    // 到位后 amount = 1，歪头照片完全替换基础帧，不留待机帧残影。
    let tiltCur = null;
    let tiltPrev = null;
    let tiltFadeT = 1;
    let tiltAmount = 0;
    let blinkTex = null;
    let blinkMix = 0;

    let breathCur = 0;
    let reducedMotion = false;
    let idleUntil = 0;
    let now = 0;
    let lastTs = 0;
    let rafId = null;
    let running = false;
    let frameCount = 0;
    let fps = 0;
    let needsDraw = false;
    // 性能埋点：drawMs = 蒙皮变形 + 提交绘制；tickMs = 整帧（目标更新 + 弹簧 + 叠加层 + 绘制）。
    let drawMsLast = 0;
    let drawMsAvg = 0;
    let drawMsMax = 0;
    let tickMsLast = 0;
    let tickMsMax = 0;
    // 纹理淘汰计数：压测时用来确认 LRU 真的在回收，而不是无限涨。
    let evictions = 0;

    const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

    function pinned() {
      const set = new Set([base.name]);
      if (from) set.add(from.name);
      if (tiltCur) set.add(tiltCur.name);
      if (tiltPrev) set.add(tiltPrev.name);
      set.add('blink');
      return set;
    }

    function tiltInfluence() {
      return 1 - GAZE.TILT_INFLUENCE_DROP * tiltAmount;
    }

    function acquire(name) {
      if (!name) return null;
      const img = images.get(name);
      if (!img) {
        if (frames[name] && opts.onNeedFrame) {
          requestedFrames.add(name);
          try { opts.onNeedFrame(name); } catch { /* 忽略 */ }
        }
        return null;
      }
      let tex = lru.get(name);
      if (tex) return tex;
      try {
        tex = renderer.uploadTexture(img);
      } catch (err) {
        tex = null;
      }
      if (!tex) return null;
      lru.set(name, tex, (key, value) => { evictions++; if (!suppressDeletes) renderer.deleteTexture(value); });
      lru.evict(pinned());
      return tex;
    }

    function releasePinned(names) {      for (const name of names) {
        if (!name || !lru.has(name)) continue;
        const pinnedNow = pinned();
        if (!pinnedNow.has(name)) lru.evict(pinnedNow);
      }
    }

    function dropFrame(name) {
      if (!name) return false;
      requestedFrames.delete(name);
      const had = images.delete(name);
      if (lru.has(name)) lru.delete(name); // onEvict 里删 GL 纹理
      if (blinkTex && name === 'blink') blinkTex = null;
      if (base.name === name) base = { name: 'idle', tex: acquire('idle') };
      if (from && from.name === name) from = null;
      if (tiltCur && tiltCur.name === name) tiltCur = null;
      if (tiltPrev && tiltPrev.name === name) tiltPrev = null;
      if (pendingFrame === name) { pendingFrame = null; pendingFadeMs = null; }
      return had;
    }

    // 引擎第一次真正可用（网格 + 基础纹理都有）时告诉外部。
    // 不能只靠「下一帧到来时顺便检查」：120 张图可能一次到齐，网格却要等覆盖率慢慢累积，
    // 等网格建成时已经没有下一帧了，开关会永久停在关。
    function notifyReady() {
      if (!mesh || !base.tex || renderer.lost) return;
      if (opts.onReady) { try { opts.onReady(); } catch { /* 忽略 */ } }
    }

    function rebuildMesh() {
      const next = RIG.buildMesh(cover);
      if (!next.count) return false;
      mesh = next;
      vbuf = new Float32Array(mesh.count * 4);
      renderer.setMesh(mesh, vbuf);
      meshDirty = false;
      lastMeshBuildAt = now;
      needsDraw = true;
      notifyReady();
      return true;
    }

    function pumpCover() {
      coverTimer = null;
      const end = Math.min(coverQueue.length, COVER_BATCH);
      for (let i = 0; i < end; i++) {
        const [name, img] = coverQueue.shift();
        if (!images.has(name)) continue;
        try {
          const c = document.createElement('canvas');
          c.width = RIG.W;
          c.height = RIG.H;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, RIG.W, RIG.H);
          const data = ctx.getImageData(0, 0, RIG.W, RIG.H).data;
          RIG.accumulateCoverage(cover, data, RIG.W, RIG.H);
          coverCount++;
          meshDirty = true;
        } catch (err) {
          // 单帧读像素失败不影响其它帧：网格按已成功的帧建。
        }
      }
      if (coverQueue.length) coverTimer = setTimeout(pumpCover, COVER_INTERVAL_MS);
      wake();
    }

    function addFrame(name, img) {
      if (!name || !img || !frames[name]) return;
      images.set(name, img);
      const wasRequested = requestedFrames.delete(name);
      if (!coveredFrames.has(name)) {
        coverQueue.push([name, img]);
        if (!coverTimer) coverTimer = setTimeout(pumpCover, 0);
      }
      if (!mesh) rebuildMesh();
      if (name === 'idle' && !base.tex) {
        base = { name: 'idle', tex: acquire('idle') };
        needsDraw = true;
        wake();
        notifyReady();
      }
      if (pendingFrame === name) {
        const next = pendingFrame;
        const nextFade = pendingFadeMs;
        pendingFrame = null;
        pendingFadeMs = null;
        setFrame(next, { fadeMs: nextFade });
      } else if (wasRequested) {
        if (name === 'blink' && blinkT >= 0 && !blinkTex) blinkTex = acquire('blink');
        needsDraw = true;
        wake();
      }
    }

    function setFrame(name, options) {
      if (!frames[name]) return false;
      const o = options || {};
      if (name === base.name) {
        pendingFrame = null;
        pendingFadeMs = null;
        return true;
      }
      const tex = acquire(name);
      if (!tex) {
        pendingFrame = name;
        pendingFadeMs = o.fadeMs;
        return false;
      }
      from = base.tex ? { name: base.name, tex: base.tex } : null;
      base = { name, tex };
      pendingFrame = null;
      pendingFadeMs = null;
      fadeMs = reducedMotion ? 0 : (o.fadeMs == null ? 68 : o.fadeMs);
      mixT = from && fadeMs > 0 ? 0 : 1;
      needsDraw = true;
      wake();
      return true;
    }

    function setGaze(relX, relY) {
      gaze = GAZE.mapGaze(relX, relY);
      idleUntil = nowMs() + IDLE_WINDOW_MS;
      wake();
    }

    function pressKey(side) {
      const which = side === 'both' ? ['pawL', 'pawR'] : side === 'right' ? ['pawR'] : ['pawL'];
      for (const key of which) {
        S[key].x = 1;
        S[key].v = 0;
      }
      idleUntil = nowMs() + IDLE_WINDOW_MS;
      wake();
    }

    function blink(options) {
      if (reducedMotion) return;
      const opts = options || {};
      blinkDouble = !!opts.double;
      blinkT = 0;
      blinkTex = acquire('blink');
      wake();
    }

    function wag() {
      if (reducedMotion) return;
      wagT = 0;
      wake();
    }

    function pat() {
      if (reducedMotion) return;
      S.earL.v += (Math.random() < 0.5 ? -1 : 1) * 7;
      S.earR.v += (Math.random() < 0.5 ? -1 : 1) * 7;
      S.roll.v += (Math.random() - 0.5) * 3;
      S.tail.v += 4;
      blink();
      wag();
      idleUntil = nowMs() + IDLE_WINDOW_MS;
      wake();
    }

    function kickLean(dx, dy) {
      if (reducedMotion) return;
      const ddx = Math.max(-40, Math.min(40, Number(dx) || 0));
      const ddy = Math.max(-40, Math.min(40, Number(dy) || 0));
      if (!ddx && !ddy) return;
      // 窗口往右拖 → 身体向左滞后；往下来 → 身体向上滞后。
      S.lean.v = Math.max(-2.5, Math.min(2.5, S.lean.v - ddx * 0.06));
      S.bobY.v = Math.max(-160, Math.min(160, S.bobY.v - ddy * 3.2));
      idleUntil = nowMs() + IDLE_WINDOW_MS;
      wake();
    }

    function setReducedMotion(flag) {
      reducedMotion = !!flag;
      if (reducedMotion) {
        SPRING_KEYS.forEach((key) => { S[key].x = S[key].target; S[key].v = 0; });
        blinkT = -1;
        wagT = -1;
        mixT = 1;
        needsDraw = true;
      }
      wake();
    }

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      const scale = Math.max(1, Math.min(3, (rect.width * dpr) / RIG.W));
      const w = Math.round(RIG.W * scale);
      const h = Math.round(RIG.H * scale);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      needsDraw = true;
      wake();
    }

    function updateTargets(dt) {
      const idleOn = !reducedMotion && nowMs() < idleUntil;
      const noiseYaw = idleOn ? 0.035 * Math.sin(now * 0.7) + 0.02 * Math.sin(now * 1.9) : 0;
      const noisePitch = idleOn ? 0.03 * Math.sin(now * 1.1) : 0;
      S.yaw.target = RIG.clamp(gaze.yaw + noiseYaw, -1, 1);
      S.pitch.target = RIG.clamp(gaze.pitch + noisePitch, -1, 1);
      // 眼睛先到，头后跟：面部弹簧频率更高。
      S.faceYaw.target = S.yaw.target;
      S.facePitch.target = S.pitch.target;
      S.roll.target = S.yaw.target * 5 * DEG;
      S.lean.target = S.yaw.target * 0.05;
      // 耳朵滞后于头部角速度。
      const lag = RIG.clamp(-S.roll.v * 0.06 - S.yaw.v * 0.02, -0.4, 0.4);
      S.earL.target = lag;
      S.earR.target = lag;
      if (wagT >= 0) {
        wagT += dt;
        S.tail.target = Math.sin(wagT * 16) * 0.38 * Math.max(0, 1 - wagT / 1.6);
        if (wagT > 1.6) {
          wagT = -1;
          S.tail.target = 0;
        }
      } else {
        S.tail.target = idleOn ? Math.sin(now * 1.3) * 0.05 : 0;
      }
      const breathTarget = idleOn ? 0.012 * (0.5 + 0.5 * Math.sin(now * 2 * Math.PI / 3.2)) : 0;
      breathCur += (breathTarget - breathCur) * Math.min(1, dt * 6);
    }

    function stepSprings(dt) {
      for (const key of SPRING_KEYS) {
        const s = S[key];
        if (reducedMotion) {
          s.x = s.target;
          s.v = 0;
        } else {
          SPRING.stepSpring(s, dt);
        }
        params[key] = s.x;
      }
      params.breath = breathCur;
      params.lean = RIG.clamp(params.lean, -0.25, 0.25);
      params.bobY = RIG.clamp(params.bobY, -8, 8);
    }

    function blinkCurve(t) {
      if (t < 0) return 0;
      if (t < BLINK_IN) return t / BLINK_IN;
      if (t < BLINK_IN + BLINK_HOLD) return 1;
      return Math.max(0, 1 - (t - BLINK_IN - BLINK_HOLD) / BLINK_OUT);
    }

    function updateOverlays(dt) {
      if (from && mixT < 1 && fadeMs > 0) mixT = Math.min(1, mixT + (dt * 1000) / fadeMs);
      if (from && (mixT >= 1 || fadeMs <= 0)) {
        const prevName = from.name;
        from = null;
        releasePinned([prevName]);
      }
      if (blinkT >= 0) {
        blinkT += dt * 1000;
        const total = blinkDouble ? BLINK_SINGLE * 2 : BLINK_SINGLE;
        if (blinkT > total) {
          blinkT = -1;
          blinkDouble = false;
        }
      }
      blinkMix = blinkT < 0 || !blinkTex ? 0 : (blinkDouble && blinkT >= BLINK_SINGLE ? blinkCurve(blinkT - BLINK_SINGLE) : blinkCurve(blinkT));
      const pick = GAZE.pickTilt(params.yaw, params.pitch, base.name, tiltCur ? tiltCur.name : null);
      const want = pick.name;
      if (want && (!tiltCur || tiltCur.name !== want)) {
        const tex = acquire(want);
        if (tex) {
          tiltPrev = tiltCur;
          tiltCur = { name: want, tex };
          tiltFadeT = tiltPrev ? 0 : 1;
        }
      }
      const step = reducedMotion ? 1 : (dt * 1000) / TILT_FADE_MS;
      const active = !!(tiltCur && want);
      tiltAmount = active ? Math.min(1, tiltAmount + step) : Math.max(0, tiltAmount - step);
      if (tiltFadeT < 1) tiltFadeT = Math.min(1, tiltFadeT + step);
      if (!active && tiltAmount === 0) {
        tiltCur = null;
        tiltPrev = null;
        tiltFadeT = 1;
      }
      if (meshDirty && now - lastMeshBuildAt >= MESH_REBUILD_MIN_S) rebuildMesh();
    }

    function drawFrame() {
      if (!mesh || !base.tex) return;
      const influence = CLIPS.rigInfluenceFor(base.name) * tiltInfluence();
      const mats = RIG.boneMatrices(params, influence);
      RIG.deform(mesh, mats, vbuf);
      const fading = from && mixT < 1;
      renderer.draw({
        a: fading ? from.tex : base.tex,
        b: base.tex,
        c: blinkTex,
        d: tiltCur ? tiltCur.tex : null,
        e: tiltPrev ? tiltPrev.tex : (tiltCur ? tiltCur.tex : null),
        mix: fading ? RIG.ss(0, 1, mixT) : 1,
        blink: blinkMix,
        tilt: tiltAmount,
        tiltMix: tiltPrev ? RIG.ss(0, 1, tiltFadeT) : 1,
        vbuf,
      });
      needsDraw = false;
    }

    function anyActive() {
      if (needsDraw) return true;
      if (from && mixT < 1 && fadeMs > 0) return true;
      if (blinkT >= 0 || wagT >= 0) return true;
      if (tiltFadeT < 1) return true;
      if ((tiltCur && tiltAmount < 1) || (!tiltCur && tiltAmount > 0)) return true;
      if (meshDirty || coverQueue.length) return true;
      if (!reducedMotion && IDLE_WINDOW_MS > 0 && nowMs() < idleUntil) return true;
      if (Math.abs(breathCur) > 0.0005) return true;
      for (const key of SPRING_KEYS) if (!SPRING.isSettled(S[key])) return true;
      return false;
    }

    function tick(ts) {
      rafId = null;
      if (!lastTs) lastTs = ts;
      const dt = Math.min(0.033, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      now += dt;
      frameCount++;
      fps = fps ? fps * 0.9 + (1 / dt) * 0.1 : 1 / dt;
      const t0 = nowMs();
      updateTargets(dt);
      stepSprings(dt);
      updateOverlays(dt);
      const t1 = nowMs();
      drawFrame();
      const t2 = nowMs();
      drawMsLast = t2 - t1;
      tickMsLast = t2 - t0;
      if (drawMsLast > drawMsMax) drawMsMax = drawMsLast;
      if (tickMsLast > tickMsMax) tickMsMax = tickMsLast;
      drawMsAvg = drawMsAvg ? drawMsAvg * 0.95 + drawMsLast * 0.05 : drawMsLast;
      if (anyActive()) rafId = requestAnimationFrame(tick);
      else {
        running = false;
        lastTs = 0;
      }
    }

    function wake() {
      needsDraw = true;
      if (rafId || typeof requestAnimationFrame !== 'function') return;
      running = true;
      lastTs = 0;
      rafId = requestAnimationFrame(tick);
    }

    function headShift() {
      return RIG.headShift(params, CLIPS.rigInfluenceFor(base.name) * tiltInfluence());
    }

    function stats() {
      return {
        running,
        frames: frameCount,
        fps: Math.round(fps * 10) / 10,
        verts: mesh ? mesh.count : 0,
        tris: mesh ? mesh.tris.length / 3 : 0,
        cells: mesh ? mesh.cells : 0,
        framesCovered: coverCount,
        textures: lru.size,
        texturesMax: CLIPS.MAX_TEXTURES,
        evictions,
        canvas: [canvas.width, canvas.height],
        base: base.name,
        mix: Math.round(mixT * 100) / 100,
        yaw: Math.round(params.yaw * 1000) / 1000,
        pitch: Math.round(params.pitch * 1000) / 1000,
        roll: Math.round((params.roll / DEG) * 100) / 100,
        earL: Math.round((params.earL / DEG) * 100) / 100,
        earR: Math.round((params.earR / DEG) * 100) / 100,
        tail: Math.round((params.tail / DEG) * 100) / 100,
        pawL: Math.round(params.pawL * 1000) / 1000,
        pawR: Math.round(params.pawR * 1000) / 1000,
        lean: Math.round((params.lean / DEG) * 100) / 100,
        bobY: Math.round(params.bobY * 100) / 100,
        breath: Math.round(params.breath * 10000) / 10000,
        tilt: tiltCur ? tiltCur.name : null,
        tiltAmount: Math.round(tiltAmount * 100) / 100,
        tiltMix: Math.round((tiltPrev ? tiltFadeT : 1) * 100) / 100,
        blinkMix: Math.round(blinkMix * 100) / 100,
        influence: Math.round(CLIPS.rigInfluenceFor(base.name) * tiltInfluence() * 100) / 100,
        drawMs: Math.round(drawMsLast * 1000) / 1000,
        drawMsAvg: Math.round(drawMsAvg * 1000) / 1000,
        drawMsMax: Math.round(drawMsMax * 1000) / 1000,
        tickMs: Math.round(tickMsLast * 1000) / 1000,
        tickMsMax: Math.round(tickMsMax * 1000) / 1000,
      };
    }

    function resetPerf() {
      drawMsLast = 0;
      drawMsAvg = 0;
      drawMsMax = 0;
      tickMsLast = 0;
      tickMsMax = 0;
      frameCount = 0;
      fps = 0;
    }

    function onContextLost() {
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
      if (opts.onLost) opts.onLost();
    }

    function onContextRestored() {
      // 上下文恢复：旧 program / 缓冲 / 纹理全部作废，重建渲染器并重新上传当前帧。
      try { renderer.dispose(); } catch { /* 忽略 */ }
      const next = GL.createRenderer(canvas, RIG.W, RIG.H);
      if (!next) { if (opts.onLost) opts.onLost(); return; }
      renderer = next;
      wireRenderer();
      suppressDeletes = true;
      try { lru.clear(); } finally { suppressDeletes = false; }
      blinkTex = null;
      from = null;
      tiltCur = null;
      tiltPrev = null;
      base = { name: base.name, tex: null };
      if (mesh) renderer.setMesh(mesh, vbuf);
      const tex = acquire(base.name);
      if (tex) base = { name: base.name, tex };
      needsDraw = true;
      wake();
      notifyReady();
      if (opts.onRestored) opts.onRestored();
    }

    function wireRenderer() {
      renderer.onLost(onContextLost);
      renderer.onRestored(onContextRestored);
    }

    wireRenderer();

    return {
      addFrame,
      dropFrame,
      setFrame,
      setGaze,
      pressKey,
      blink,
      wag,
      pat,
      kickLean,
      setReducedMotion,
      resize,
      wake,
      headShift,
      stats,
      resetPerf,
      // 上下文丢失期间旧纹理已经作废，必须报「未就绪」，否则外部会把死掉的引擎重新打开。
      isReady: () => !!(mesh && base.tex) && !renderer.lost,
      // 重建前调用：停掉 rAF 与覆盖率定时器，摘掉旧画布上的上下文监听。
      dispose() {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = null;
        running = false;
        if (coverTimer) clearTimeout(coverTimer);
        coverTimer = null;
        coverQueue.length = 0;
        try { renderer.dispose(); } catch { /* 忽略 */ }
      },
      // 排查用：网格 / 基础纹理 / 覆盖率各自的进度。
      debug: () => ({
        hasMesh: !!mesh,
        meshVerts: mesh ? mesh.count : 0,
        baseName: base.name,
        hasBaseTex: !!base.tex,
        images: images.size,
        coverCount,
        coverCells: cover && cover.length !== undefined ? cover.length : (cover && cover.size) || 0,
        meshDirty,
        running,
      }),
      isRunning: () => running,
      frameNames: () => Object.keys(frames),
      pinnedFrames: () => pinned(),
      releasePinned,
    };
  }

  return { createEngine, IDLE_WINDOW_MS };
}));
