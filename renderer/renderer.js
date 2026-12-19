// Peanut Clack 渲染进程 — 桌宠动画状态机（镂空抠图版）。
// 输入只来自主进程转发的 { type, label, keycode, x, y, dx, dy, relX }，
// 或演示模式下本窗口自己的 keydown。绝不记录按键内容。
//
// 只有花生一只狗：21 帧透明 WebP 抠图帧（待机/左/右/双爪按压、左/右/双爪半抬、
// 低头、眨眼、抬头、8 档歪头 tilt-left-1..4 / tilt-right-1..4、打哈欠、舔鼻子、挠耳朵）。
// 左右一律按观众视角：'left' = 画面左边的爪子在动，'right' = 画面右边的爪子。
// 光标跟头是 8 档：光标横向位置 → 最近的歪头帧，中间一小段死区回待机。
// 所有换帧都走 showFrame()，带一个序列号 seq：任何新输入/新动作都会
// beginSeq() 让之前排队的换帧回调失效——动画中途被打断只会 blend 到
// 新帧，绝不 snap、绝不卡在半路的帧上。
(function () {
  'use strict';

  const currentDog = 'peanut'; // 只有花生一只狗（石头/团团 2026-11-28 已删）
  const DOG_ALT = '花生';
  const FRAMES_BASE = '../assets/dogs/frames-normalized/';
  const FRAME_W = 640;
  const FRAME_H = 848;
  const SPRING = window.PEANUT_SPRING;
  const HIT = window.PEANUT_HIT;
  const BEHAVIOR = window.PEANUT_BEHAVIOR;
  const CLIPS = window.PEANUT_CLIPS;
  // 花生的帧表：名字 → 文件，共 120 帧（全 8 向 360° 视线 + 5 套高情绪帧）。
  const DOG_FRAMES = {
    'idle': 'peanut-idle.webp',
    'left': 'peanut-left.webp',
    'right': 'peanut-right.webp',
    'both': 'peanut-both.webp',
    'left-mid': 'peanut-left-mid.webp',
    'right-mid': 'peanut-right-mid.webp',
    'both-mid': 'peanut-both-mid.webp',
    'head-down': 'peanut-head-down.webp',
    'blink': 'peanut-blink.webp',
    'look-up': 'peanut-look-up.webp',
    'tilt-up-left': 'peanut-tilt-up-left.webp',
    'tilt-up-right': 'peanut-tilt-up-right.webp',
    'tilt-down-left': 'peanut-tilt-down-left.webp',
    'tilt-down-right': 'peanut-tilt-down-right.webp',
    'tilt-left-1': 'peanut-tilt-left-1.webp',
    'tilt-left-2': 'peanut-tilt-left-2.webp',
    'tilt-left-3': 'peanut-tilt-left-3.webp',
    'tilt-left-4': 'peanut-tilt-left-4.webp',
    'tilt-right-1': 'peanut-tilt-right-1.webp',
    'tilt-right-2': 'peanut-tilt-right-2.webp',
    'tilt-right-3': 'peanut-tilt-right-3.webp',
    'tilt-right-4': 'peanut-tilt-right-4.webp',
    'yawn': 'peanut-yawn.webp',
    'lick-nose': 'peanut-lick-nose.webp',
    'scratch-ear': 'peanut-scratch-ear.webp',
    'focused': 'peanut-focused.webp',
    'sad': 'peanut-sad.webp',
    'happy': 'peanut-happy.webp',
    'sleepy': 'peanut-sleepy.webp',
    'surprised': 'peanut-surprised.webp',
    'treat-track': 'peanut-treat-track.webp',
    'treat-catch': 'peanut-treat-catch.webp',
    'treat-close': 'peanut-treat-close.webp',
    'treat-chew': 'peanut-treat-chew.webp',
    'treat-lick': 'peanut-treat-lick.webp',
    'pat-ready': 'peanut-pat-ready.webp',
    'pat-lean': 'peanut-pat-lean.webp',
    'pat-soft': 'peanut-pat-soft.webp',
    'pat-release': 'peanut-pat-release.webp',
    'nap-heavy': 'peanut-nap-heavy.webp',
    'nap-nod': 'peanut-nap-nod.webp',
    'nap-settle': 'peanut-nap-settle.webp',
    'nap-lift': 'peanut-nap-lift.webp',
    'nap-startled': 'peanut-nap-startled.webp',
    'look-up-start': 'peanut-look-up-start.webp',
    'look-up-mid': 'peanut-look-up-mid.webp',
    'look-down-start': 'peanut-look-down-start.webp',
    'look-down-mid': 'peanut-look-down-mid.webp',
    'extra-blink-1': 'peanut-extra-blink-1.webp',
    'extra-blink-2': 'peanut-extra-blink-2.webp',
    'extra-blink-3': 'peanut-extra-blink-3.webp',
    'extra-blink-4': 'peanut-extra-blink-4.webp',
    'extra-blink-5': 'peanut-extra-blink-5.webp',
    'extra-blink-6': 'peanut-extra-blink-6.webp',
    'extra-ear-1': 'peanut-extra-ear-1.webp',
    'extra-ear-2': 'peanut-extra-ear-2.webp',
    'extra-ear-3': 'peanut-extra-ear-3.webp',
    'extra-ear-4': 'peanut-extra-ear-4.webp',
    'extra-ear-5': 'peanut-extra-ear-5.webp',
    'extra-ear-6': 'peanut-extra-ear-6.webp',
    'extra-smile-1': 'peanut-extra-smile-1.webp',
    'extra-smile-2': 'peanut-extra-smile-2.webp',
    'extra-smile-3': 'peanut-extra-smile-3.webp',
    'extra-smile-4': 'peanut-extra-smile-4.webp',
    'extra-smile-5': 'peanut-extra-smile-5.webp',
    'extra-smile-6': 'peanut-extra-smile-6.webp',
    'extra-sniff-1': 'peanut-extra-sniff-1.webp',
    'extra-sniff-2': 'peanut-extra-sniff-2.webp',
    'extra-sniff-3': 'peanut-extra-sniff-3.webp',
    'extra-sniff-4': 'peanut-extra-sniff-4.webp',
    'extra-sniff-5': 'peanut-extra-sniff-5.webp',
    'extra-sniff-6': 'peanut-extra-sniff-6.webp',
    'extra-drowsy-1': 'peanut-extra-drowsy-1.webp',
    'extra-drowsy-2': 'peanut-extra-drowsy-2.webp',
    'extra-drowsy-3': 'peanut-extra-drowsy-3.webp',
    'extra-drowsy-4': 'peanut-extra-drowsy-4.webp',
    'extra-drowsy-5': 'peanut-extra-drowsy-5.webp',
    'extra-drowsy-6': 'peanut-extra-drowsy-6.webp',
    'extra-up-1': 'peanut-extra-up-1.webp',
    'extra-up-2': 'peanut-extra-up-2.webp',
    'extra-up-3': 'peanut-extra-up-3.webp',
    'extra-up-4': 'peanut-extra-up-4.webp',
    'extra-up-5': 'peanut-extra-up-5.webp',
    'extra-up-6': 'peanut-extra-up-6.webp',
    'extra-down-1': 'peanut-extra-down-1.webp',
    'extra-down-2': 'peanut-extra-down-2.webp',
    'extra-down-3': 'peanut-extra-down-3.webp',
    'extra-down-4': 'peanut-extra-down-4.webp',
    'extra-down-5': 'peanut-extra-down-5.webp',
    'extra-down-6': 'peanut-extra-down-6.webp',
    'extra-left-1': 'peanut-extra-left-1.webp',
    'extra-left-2': 'peanut-extra-left-2.webp',
    'extra-left-3': 'peanut-extra-left-3.webp',
    'extra-left-4': 'peanut-extra-left-4.webp',
    'extra-left-5': 'peanut-extra-left-5.webp',
    'extra-left-6': 'peanut-extra-left-6.webp',
    'extra-right-1': 'peanut-extra-right-1.webp',
    'extra-right-2': 'peanut-extra-right-2.webp',
    'extra-right-3': 'peanut-extra-right-3.webp',
    'extra-right-4': 'peanut-extra-right-4.webp',
    'extra-right-5': 'peanut-extra-right-5.webp',
    'extra-right-6': 'peanut-extra-right-6.webp',
    'extra-pat-1': 'peanut-extra-pat-1.webp',
    'extra-pat-2': 'peanut-extra-pat-2.webp',
    'extra-pat-3': 'peanut-extra-pat-3.webp',
    'extra-pat-4': 'peanut-extra-pat-4.webp',
    'extra-pat-5': 'peanut-extra-pat-5.webp',
    'extra-pat-6': 'peanut-extra-pat-6.webp',
    'extra-treat-1': 'peanut-extra-treat-1.webp',
    'extra-treat-2': 'peanut-extra-treat-2.webp',
    'extra-treat-3': 'peanut-extra-treat-3.webp',
    'extra-treat-4': 'peanut-extra-treat-4.webp',
    'extra-treat-5': 'peanut-extra-treat-5.webp',
    'extra-treat-6': 'peanut-extra-treat-6.webp',
    'extra-wake-1': 'peanut-extra-wake-1.webp',
    'extra-wake-2': 'peanut-extra-wake-2.webp',
    'extra-wake-3': 'peanut-extra-wake-3.webp',
    'extra-wake-4': 'peanut-extra-wake-4.webp',
    'extra-wake-5': 'peanut-extra-wake-5.webp',
    'extra-wake-6': 'peanut-extra-wake-6.webp',
  };
  // 点击穿透 1/8 alpha 掩码优先直读 build:ui 离线预生成的紧凑清单（免全量解码 120 张原图）；
  // 清单未覆盖的新增帧才退回运行时 buildFrameMask 兜底。
  const frameMasks = new Map();
  let maskCanvas = null;
  const HIT_MASK_MANIFEST = window.PEANUT_HIT_MASK_MANIFEST || null;
  const PREBUILT_MASKS = (HIT_MASK_MANIFEST && HIT_MASK_MANIFEST.masks) || {};
  const PREBUILT_MW = (HIT_MASK_MANIFEST && HIT_MASK_MANIFEST.mw) || Math.floor(FRAME_W / HIT.MASK_SCALE);
  const PREBUILT_MH = (HIT_MASK_MANIFEST && HIT_MASK_MANIFEST.mh) || Math.floor(FRAME_H / HIT.MASK_SCALE);
  const INITIAL_RIG_COVER = (HIT_MASK_MANIFEST && HIT_MASK_MANIFEST.meshCover && window.PEANUT_RIG)
    ? HIT.unpackBits(HIT_MASK_MANIFEST.meshCover, window.PEANUT_RIG.COLS * window.PEANUT_RIG.ROWS)
    : null;
  // ---------- AI 动作片段（v0.18.0 S2） ----------
  // 清单由 scripts/build-clip-manifest.cjs 从 assets/dogs/clips/<name>/manifest.json 生成。
  // 片段帧与 120 张基础帧同等对待：进掩码、进引擎、参与换帧与命中判定。
  const CLIP_MANIFEST = window.PEANUT_CLIP_MANIFEST || { clips: {} };
  const CLIP_FRAMES = {}; // 帧名 → 相对 URL
  const CLIP_DEFS = []; // { id, frames, fps }
  for (const [clip, def] of Object.entries(CLIP_MANIFEST.clips || {})) {
    const names = [];
    (def.frames || []).forEach((file, index) => {
      const name = `clip-${clip}-${String(index + 1).padStart(2, '0')}`;
      CLIP_FRAMES[name] = `../assets/dogs/clips/${clip}/${file}`;
      names.push(name);
    });
    if (names.length) CLIP_DEFS.push({ id: `clip-${clip}`, frames: names, fps: def.fps || 12 });
  }
  const ALL_FRAMES = { ...DOG_FRAMES, ...CLIP_FRAMES };
  function frameUrl(name) {
    return CLIP_FRAMES[name] || (FRAMES_BASE + DOG_FRAMES[name]);
  }

  let currentFrameName = 'idle';
  let wantedFrameName = 'idle';

  function hasFrameMask(name) {
    if (!name) return false;
    if (frameMasks.has(name) || !!PREBUILT_MASKS[name]) return true;
    const resolved = resolveFrameName(name);
    return resolved !== name && (frameMasks.has(resolved) || !!PREBUILT_MASKS[resolved]);
  }

  function getFrameMask(name) {
    if (!name) return undefined;
    if (frameMasks.has(name)) return frameMasks.get(name);
    if (PREBUILT_MASKS[name]) {
      const unpacked = HIT.unpackMask(PREBUILT_MASKS[name], PREBUILT_MW, PREBUILT_MH);
      if (unpacked) {
        frameMasks.set(name, unpacked);
        return unpacked;
      }
    }
    const resolved = resolveFrameName(name);
    if (resolved !== name) return getFrameMask(resolved);
    return undefined;
  }

  let maskCtx = null;
  const maskQueue = [];
  let maskTimer = null;
  function buildFrameMask(name, img) {
    if (hasFrameMask(name) || !ALL_FRAMES[name]) return;
    try {
      if (!maskCanvas) {
        maskCanvas = document.createElement('canvas');
        maskCanvas.width = FRAME_W / HIT.MASK_SCALE;
        maskCanvas.height = FRAME_H / HIT.MASK_SCALE;
        maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
      }
      maskCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      maskCtx.drawImage(img, 0, 0, maskCanvas.width, maskCanvas.height);
      const data = maskCtx.getImageData(0, 0, maskCanvas.width, maskCanvas.height).data;
      frameMasks.set(name, HIT.buildMask(data, maskCanvas.width, maskCanvas.height, 1));
    } catch (err) {
      // 掩码生成失败时该帧退回矩形判定，不影响使用。
    }
  }
  function pumpMaskQueue() {
    maskTimer = null;
    const end = Math.min(maskQueue.length, 8);
    for (let i = 0; i < end; i++) {
      const [name, img] = maskQueue.shift();
      buildFrameMask(name, img);
    }
    if (maskQueue.length) maskTimer = setTimeout(pumpMaskQueue, 40);
  }
  function queueFrameMask(name, img) {
    if (hasFrameMask(name)) return;
    maskQueue.push([name, img]);
    if (!maskTimer) maskTimer = setTimeout(pumpMaskQueue, 40);
  }

  // 按需解码 + LRU 释放：启动仅预加载 8 张高频常驻核心帧，其余表情与片段按需解码，上限 24 张。
  const frameLoader = CLIPS.createFrameLoader({
    frames: ALL_FRAMES,
    urlFor: frameUrl,
    maxFrames: CLIPS.MAX_DECODED_FRAMES,
    coreFrames: CLIPS.CORE_FRAMES,
    getExtraPinned: () => {
      const keep = [currentFrameName, wantedFrameName, resolveFrameName(currentFrameName)];
      if (engine && typeof engine.pinnedFrames === 'function') {
        for (const k of engine.pinnedFrames()) keep.push(k);
      }
      return keep;
    },
    onReady: (name, img) => {
      queueFrameMask(name, img);
      feedEngine(name, img);
    },
    onEvict: (name) => {
      if (engine) {
        try { engine.dropFrame(name); } catch { /* 忽略 */ }
      }
    },
  });

  function preloadFrames() {
    frameLoader.preloadCore();
  }
  // 花生的落位：图层 top / 高（px，1.0 倍窗口下）。花生是竖构图 640×848。
  const DOG_LAYOUT = { top: 70, height: 452 };
  function applyLayout() {
    // 整个舞台按 settings.size 同步缩放（0.3x ~ 1.5x），小尺寸时给能量环与控件反向补足清晰度。
    const s = window.peanutAPI ? (settings.size || 1) : 1;
    document.documentElement.style.zoom = String(s);
    const boost = s < 0.72 ? Math.min(1.65, 0.72 / Math.max(0.3, s)) : 1;
    stage.style.setProperty('--ui-boost', boost.toFixed(3));
    stage.classList.toggle('mini-size', s <= 0.58);
    petWrap.style.top = DOG_LAYOUT.top + 'px';
    petWrap.style.height = DOG_LAYOUT.height + 'px';
    if (engineOn) engine.resize();
  }

  const pet = document.getElementById('pet');
  const petUnder = document.getElementById('pet-under');
  const petRig = document.getElementById('pet-rig');
  const petWrap = document.getElementById('pet-wrap');
  const bubblesBox = document.getElementById('bubbles');
  const stage = document.getElementById('stage');
  const dogShadow = document.getElementById('dog-shadow');
  const banner = document.getElementById('permission-banner');
  const statusChip = document.getElementById('status-chip');
  const consoleImg = document.getElementById('console-img');
  const typingGlow = document.getElementById('typing-glow');
  const treat = document.getElementById('pet-treat');
  const mouthFile = document.getElementById('mouth-file');
  const mouthCover = document.getElementById('mouth-cover');
  let holdingFile = false;
  let draggingFile = false;
  let holdingBlinkTimer = null;

  // ---------- 骨架引擎（v0.17.0 S1） ----------
  // 拿不到 WebGL2、初始化失败或上下文丢失时 engine 为 null / engineOn 为 false，
  // 全部走回 S0 的 <img> 管线，功能不受影响。
  let petCanvas = document.getElementById('pet-gl');
  const PET_HIT = window.PEANUT_PETHIT;
  let engine = null;
  let engineOn = false;
  let engineContextLost = false;
  let engineRecoveries = 0;
  let recoveryTimer = null;

  function createPetEngine() {
    try {
      if (!window.PEANUT_ENGINE || !petCanvas) return null;
      return window.PEANUT_ENGINE.createEngine({
        canvas: petCanvas,
        frames: ALL_FRAMES,
        initialCover: INITIAL_RIG_COVER,
        coveredFrames: Object.keys(PREBUILT_MASKS),
        onNeedFrame: (name) => { frameLoader.ensure(name); },
        onReady: () => { syncEngineOn(); },
        onLost: () => { engineContextLost = true; setEngineOn(false); scheduleEngineRecovery(); },
        onRestored: () => { engineContextLost = false; syncEngineOn(); },
      });
    } catch (err) {
      return null;
    }
  }

  let engineSyncTimer = null;
  function stopEngineSyncTimer() {
    if (engineSyncTimer) {
      clearInterval(engineSyncTimer);
      engineSyncTimer = null;
    }
  }
  function ensureEngineSyncTimer() {
    if (engineOn || engineSyncTimer) return;
    engineSyncTimer = setInterval(() => {
      syncEngineOn();
      if (engineOn) stopEngineSyncTimer();
    }, 1000);
  }

  // 引擎只要真的可用（网格 + 基础纹理）就打开开关，不依赖「下一帧到来时顺便检查」。
  function syncEngineOn() {
    if (engineContextLost) return; // 上下文丢了，等恢复或重建，不能拿旧状态重新打开
    if (engine && !engineOn && engine.isReady()) setEngineOn(true);
  }

  // 上下文丢了：先等浏览器自己恢复；2 秒后还没恢复就换一块新画布重建引擎。
  function scheduleEngineRecovery() {
    if (recoveryTimer) return;
    recoveryTimer = setTimeout(() => {
      recoveryTimer = null;
      if (engineOn || !engineContextLost) { syncEngineOn(); return; }
      rebuildPetEngine();
    }, 2000);
  }

  function rebuildPetEngine() {
    if (!petCanvas || !petCanvas.parentNode) return;
    try { if (engine && engine.dispose) engine.dispose(); } catch { /* 忽略 */ }
    const fresh = petCanvas.cloneNode(false);
    petCanvas.parentNode.replaceChild(fresh, petCanvas);
    petCanvas = fresh;
    engine = createPetEngine();
    engineContextLost = false;
    if (!engine) return;
    engineRecoveries += 1;
    for (const [name, img] of frameLoader.entries()) {
      try { engine.addFrame(name, img); } catch { /* 单帧失败不影响其它帧 */ }
    }
    syncEngineOn();
  }

  engine = createPetEngine();
  // 兜底：未开启前每秒检查一次，引擎就绪后立即停掉定时器，避免静置空转唤醒。
  ensureEngineSyncTimer();
  function setEngineOn(on) {
    engineOn = !!(on && engine && engine.isReady());
    if (petRig) petRig.classList.toggle('gl-on', engineOn);
    if (engineOn) {
      stopEngineSyncTimer();
      if (petRig) petRig.style.transform = '';
      try { engine.setReducedMotion(prefersReducedMotion()); } catch (err) { /* 保持引擎默认 */ }
      engine.resize();
    } else {
      const fallbackResolved = resolveFrameName(currentFrameName);
      if (pet && frameLoader.has(fallbackResolved)) {
        pet.src = frameUrl(fallbackResolved);
      }
      ensureEngineSyncTimer();
    }
  }
  function feedEngine(name, img) {
    if (!engine) return;
    try { engine.addFrame(name, img); } catch (err) { return; }
    if (!engineOn && engine.isReady()) setEngineOn(true);
  }
  const { dayKey, clockPeriod, isLateNight } = window.PEANUT_CLOCK;
  const netDot = document.getElementById('net-dot');
  const netBubble = document.getElementById('net-bubble');
  const quotaRings = document.getElementById('quota-rings');
  const quotaToggle = document.getElementById('quota-toggle');
  function expandQuota(expanded) {
    quotaToggle.setAttribute('aria-expanded', String(expanded));
    quotaRings.inert = !expanded;
    if (!expanded) selectedProviderId = null;
  }
  quotaRings.inert = true;
  quotaToggle.addEventListener('click', () => {
    expandQuota(quotaRings.inert);
    renderQuotaUI();
  });
  const quotaCard = document.getElementById('quota-card');
  const petToast = document.getElementById('pet-toast');

  let settings = {
    size: 1.0, showKeyNames: true, showQuota: true,
    clickThrough: true, trashDropEnabled: true, breakReminder: true, autoLaunch: false,
    aiSentinel: true, petClock: true,
    typingSound: true, typingSoundPack: 'synth', privacyMode: false, paused: false,
    consoleStyle: 'spaceship',
    askNetRepair: true, // 断网时花生主动问要不要修网络（只在 Windows 上生效）
  };
  let demoMode = false;
  let lastInputAt = Date.now();
  let typeSide = 0; // 未知键位时左右爪交替
  let mouseModeUntil = 0;
  let mouseTimer = null;
  let audioCtx = null;
  // 打字连击：2 秒内满 6 键 → 回落时低一下头。
  let keyTimes = [];
  let lastDipAt = 0;
  let dipPending = false;

  // ---------- 断网检测 + 修网（kun 2026-11-28 定） ----------
  // 不后台轮询：平时不测网、不发任何请求，只听系统 online/offline 事件。
  // 状态灯常亮（绿=通、灰=断），点一下才当场测一次；修网只在用户点了
  // 「好，修一下」之后跑。Mac 上只有灯，没有修网入口。
  let netOnline = navigator.onLine;
  let netEpisodeAsked = false; // 本轮断网里问过没有（问过就不再问，直到恢复再断）
  let netRepairRunning = false;
  let netCheckRunning = false;
  let currentPlatform = 'darwin';
  let netBubbleTimer = null;

  function updateNetDot() {
    netDot.classList.toggle('off', !netOnline);
    netDot.title = window.petText(netOnline ? '网络正常，点一下立即检查' : '网络已断开，点一下立即检查');
  }

  function hideNetBubble() {
    netBubble.classList.add('hidden');
    if (netBubbleTimer) { clearTimeout(netBubbleTimer); netBubbleTimer = null; }
  }

  function showNetBubble(html) {
    if (netBubbleTimer) { clearTimeout(netBubbleTimer); netBubbleTimer = null; }
    netBubble.innerHTML = html;
    netBubble.classList.remove('hidden');
  }

  function netBubbleAutoHide(ms) {
    if (netBubbleTimer) clearTimeout(netBubbleTimer);
    netBubbleTimer = setTimeout(hideNetBubble, ms);
  }

  function isNetRepairAvailable() {
    return !!window.peanutAPI && currentPlatform === 'win32';
  }

  function showNetOffer() {
    if (!isNetRepairAvailable() || !settings.askNetRepair || netRepairRunning) return;
    netEpisodeAsked = true;
    showNetBubble(
      '<div class="net-bubble-text">需不需要花生帮你修网络？</div>' +
      '<div class="net-bubble-btns">' +
      '<button id="net-btn-yes">好，修一下</button>' +
      '<button id="net-btn-no">不用了</button>' +
      '</div>'
    );
    document.getElementById('net-btn-yes').addEventListener('click', () => startNetRepair('light'));
    document.getElementById('net-btn-no').addEventListener('click', hideNetBubble);
  }

  const NET_STEP_TEXT = {
    'flushdns': '正在清理 DNS 缓存…',
    'flushdns-done': '正在清理 DNS 缓存…',
    'renew': '正在重新获取地址…',
    'renew-done': '正在重新获取地址…',
    'winsock': '正在重置 Winsock…',
    'winsock-done': '正在重置 Winsock…',
    'tcpip': '正在重置 TCP/IP…',
    'tcpip-done': '正在重置 TCP/IP…',
  };

  async function startNetRepair(mode) {
    if (!isNetRepairAvailable() || netRepairRunning) return;
    netRepairRunning = true;
    showNetBubble(
      '<div class="net-bubble-text">' + (mode === 'heavy' ? '正在重置网络栈…' : '正在修网络，请稍等…') + '</div>' +
      '<div class="net-bubble-sub">Windows 会弹一次确认窗口，点允许就行</div>'
    );
    try {
      const res = await peanutAPI.repairNet(mode);
      if (res.cancelled) {
        showNetBubble('<div class="net-bubble-text">你点了取消，那就先这样，有需要再叫我。</div>');
        netBubbleAutoHide(4000);
      } else if (res.error === 'unsupported') {
        showNetBubble('<div class="net-bubble-text">修网络只有 Windows 版能用。</div>');
        netBubbleAutoHide(4000);
      } else if (res.onlineAfter) {
        showNetBubble('<div class="net-bubble-text">' +
          (mode === 'heavy' ? '重置好了，重启电脑后生效。' : '修好了，花生厉害吧～') +
          '</div>');
        netBubbleAutoHide(4000);
      } else if (mode === 'light') {
        // 轻的都试了还不通：重的要重启电脑、还可能把 VPN 弄断，先问一句。
        showNetBubble(
          '<div class="net-bubble-text">轻的办法都试了，还是不通。重置网络栈要重启电脑，还可能把 VPN 弄断，要试试吗？</div>' +
          '<div class="net-bubble-btns">' +
          '<button id="net-btn-heavy">试试重的</button>' +
          '<button id="net-btn-giveup">算了</button>' +
          '</div>'
        );
        document.getElementById('net-btn-heavy').addEventListener('click', () => startNetRepair('heavy'));
        document.getElementById('net-btn-giveup').addEventListener('click', hideNetBubble);
      } else {
        showNetBubble('<div class="net-bubble-text">还是不行，可能是路由器或者宽带的问题，重启一下路由器试试。</div>');
        netBubbleAutoHide(6000);
      }
    } catch (err) {
      showNetBubble('<div class="net-bubble-text">修的时候出了点问题：' + (err && err.message ? err.message : '未知错误') + '</div>');
      netBubbleAutoHide(5000);
    } finally {
      netRepairRunning = false;
    }
  }

  function onNetOffline() {
    netOnline = false;
    updateNetDot();
    if (!prefersReducedMotion()) {
      const s = beginSeq();
      showFrame('surprised');
      after(1800, () => { if (idleNow()) showFrame('idle'); }, s);
    }
    if (isNetRepairAvailable() && settings.askNetRepair && !netEpisodeAsked && !netRepairRunning) {
      showNetOffer();
    }
  }

  function onNetOnline() {
    netOnline = true;
    netEpisodeAsked = false;
    updateNetDot();
    hideNetBubble();
  }

  // 系统要求减少动态时：关掉装饰动效（呼吸、歪头），功能性换帧保持即时。
  const reduceMotionMQ = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  function prefersReducedMotion() {
    return !!(reduceMotionMQ && reduceMotionMQ.matches);
  }

  // ---------- 帧序列：可中断的换帧 ----------
  // seq 是全局动画代号；beginSeq() 递增它，让所有旧的 after() 回调失效。
  // 任何新输入都先 beginSeq()，所以动画中途被打断只会换到新帧，不会 snap。
  let seq = 0;
  function beginSeq() { seq += 1; return seq; }
  function after(ms, fn, s) {
    setTimeout(() => { if (s === seq) fn(); }, ms);
  }
  // 每项是帧名和该姿势的停留时间。滑窗预取接下来 6 帧，既零闪烁又不撑爆 24 帧 LRU。
  function playFrames(beats, { lockGaze = false } = {}) {
    const animation = beginSeq();
    const beatNames = beats.map(([frame]) => resolveFrameName(frame));
    frameLoader.prefetchWindow(beatNames, 0, CLIPS.PREFETCH_AHEAD);
    let elapsed = 0;
    beats.forEach(([frame, hold], index) => {
      const step = () => {
        frameLoader.prefetchWindow(beatNames, index + 1, CLIPS.PREFETCH_AHEAD);
        showFrame(frame);
      };
      if (elapsed === 0) step();
      else after(elapsed, step, animation);
      elapsed += hold;
    });
    petSceneUntil = Date.now() + elapsed;
    gazeLockUntil = lockGaze ? petSceneUntil : 0;
    after(elapsed, () => {
      petSceneUntil = 0;
      gazeLockUntil = 0;
      showFrame('idle');
    }, animation);
  }

  const NAP_FRAMES = new Set(['nap-heavy', 'nap-nod', 'sleepy', 'nap-settle', 'nap-lift']);
  const NAP_BEATS = [
    ['nap-heavy', 290], ['nap-nod', 190], ['sleepy', 210], ['nap-settle', 670],
    ['nap-nod', 115], ['nap-lift', 180],
  ];
  function playLook(direction) {
    const up = direction === 'up';
    const start = up ? 'look-up-start' : 'look-down-start';
    const mid = up ? 'look-up-mid' : 'look-down-mid';
    playFrames([...extraBeats(direction, 95), [up ? 'look-up' : 'head-down', 400], [mid, 90], [start, 75]]);
  }

  function extraBeats(group, hold = 115) {
    return Array.from({ length: 6 }, (_, index) => [`extra-${group}-${index + 1}`, hold]);
  }

  // 缺帧回落：*-mid → 同侧按压帧；head-down → 2 档歪头帧；其他 → idle。
  function resolveFrameName(name) {
    if (DOG_FRAMES[name] || CLIP_FRAMES[name]) return name;
    if (name.endsWith('-mid')) {
      const press = name.slice(0, -4);
      if (DOG_FRAMES[press]) return press;
    }
    if (name === 'head-down') {
      const tilt = Math.random() < 0.5 ? 'tilt-left-2' : 'tilt-right-2';
      if (DOG_FRAMES[tilt]) return tilt;
    }
    return 'idle';
  }
  function resolveFrame(name) {
    const resolved = resolveFrameName(name);
    return ALL_FRAMES[resolved] ? frameUrl(resolved) : '';
  }
  function frameExists(name) {
    return !!ALL_FRAMES[name];
  }
  // 换帧：默认 68ms 双图层交叉淡入（旧帧垫底、新帧淡入），打字连击期间缩短到 34ms；
  // 减少动态效果时直接硬切。目标帧尚未解码完成时无缝保持当前已就绪帧，严禁白屏或闪烁。
  let crossfadeTimer = null;
  let fastFadeUntil = 0;
  function applyImgDomSwap(src, fade) {
    const prevSrc = pet.getAttribute('src') || src;
    clearTimeout(crossfadeTimer);
    if (petUnder && fade > 0 && prevSrc !== src) {
      petUnder.src = prevSrc;
      petUnder.classList.add('visible');
      pet.classList.add('fading');
      pet.style.setProperty('--frame-fade', fade + 'ms');
      pet.src = src;
      void pet.offsetWidth; // 强制回流，让新帧从透明开始过渡
      pet.classList.remove('fading');
      crossfadeTimer = setTimeout(() => { petUnder.classList.remove('visible'); }, fade + 24);
    } else {
      if (petUnder) petUnder.classList.remove('visible');
      pet.classList.remove('fading');
      pet.src = src;
    }
  }
  function showFrame(name) {
    const resolved = resolveFrameName(name);
    if (currentFrameName === name && wantedFrameName === resolved) return;
    const src = ALL_FRAMES[resolved] ? frameUrl(resolved) : '';
    if (!src) return;
    currentFrameName = name;
    wantedFrameName = resolved;
    const fade = prefersReducedMotion() ? 0 : (Date.now() < fastFadeUntil ? 34 : 68);
    const alreadyDecoded = frameLoader.has(resolved);
    frameLoader.ensure(resolved).then((img) => {
      if (!img || wantedFrameName !== resolved) return;
      if (!engineOn && !alreadyDecoded) {
        applyImgDomSwap(src, fade);
      }
      frameLoader.evictNow();
    });
    if (engineOn) {
      // 骨架引擎：已解码则换纹理交叉淡入；未解码时引擎继续画上一张已就绪纹理，解码完由 addFrame 自动切过去。
      if (petUnder) petUnder.classList.remove('visible');
      engine.setFrame(resolved, { fadeMs: fade });
      frameLoader.evictNow();
      return;
    }
    if (alreadyDecoded) {
      applyImgDomSwap(src, fade);
      frameLoader.evictNow();
    }
  }
  function idleNow() {
    return Date.now() - lastInputAt > 1000 && Date.now() > mouseModeUntil && !treatFlight && !holdingFile && !draggingFile && Date.now() >= petSceneUntil;
  }
  pet.addEventListener('animationend', (event) => {
    if (event.animationName === 'breathe') pet.classList.remove('breathing');
  });
  pet.addEventListener('animationcancel', (event) => {
    if (event.animationName === 'breathe') pet.classList.remove('breathing');
  });
  setInterval(() => {
    if (petVisible && !settings.paused && !prefersReducedMotion() && idleNow() && !engineOn) {
      pet.classList.add('breathing');
    }
  }, 15000);

  // ---------- 声音（内置合成 + Mechvibes MIT 开源真实机械轴体音效） ----------
  function ctx() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  const soundPlayer = window.PEANUT_SOUNDS
    ? window.PEANUT_SOUNDS.createPlayer(ctx, '../assets/sounds/')
    : null;
  function playClick(label) {
    if (!settings.typingSound) return;
    if (soundPlayer) {
      soundPlayer.play(settings.typingSoundPack || 'synth', label);
    }
  }

  // 狗面前的控制台现在是照片（index.html 里的 #console-img），
  // 不再手绘，也不再亮键帽——用户说过，按了哪个键没必要在虚拟键盘上显示。

  // ---------- 动画 ----------
  function spawnKeyBubble(label, side) {
    if (!settings.showKeyNames || settings.privacyMode) return;
    if (!label || label === '·') return;
    while (bubblesBox.children.length >= 6) bubblesBox.removeChild(bubblesBox.firstChild);
    const el = document.createElement('div');
    el.className = 'key-bubble';
    el.textContent = label;
    // 气泡从按下那只爪子的正上方低位浮出：爪子约在舞台 84–90% 高度，
    // 气泡顶放在 74%（刚好在爪子上方），不能飘到狗胸口、更不能挡脸。
    // 左爪 ~24%，右爪 ~45%，双爪 ~35%。
    const basePct = side === 'left' ? 24 : side === 'right' ? 45 : 35;
    el.style.left = `calc(${basePct}% + ${Math.random() * 3 - 1.5}%)`;
    el.style.top = `${74 + Math.random() * 3}%`;
    bubblesBox.appendChild(el);
    setTimeout(() => el.remove(), 720);
  }

  // 按键分边：左手键左爪，右手键右爪，空格双爪，其他键左右交替。
  const LEFT_KEYS = new Set('QWERTASDFGZXCVB12345'.split(''));
  const RIGHT_KEYS = new Set(["Y", "U", "I", "O", "P", "H", "J", "K", "L", ";", "'", "N", "M", ",", ".", "/", "6", "7", "8", "9", "0"]);
  function keySide(label) {
    if (!label) return 'left';
    if (label === ' ' || label.toUpperCase() === 'SPACE') return 'both';
    const upper = label.toUpperCase();
    if (upper === 'TAB' || upper === 'CAPS' || upper === 'CAPSLOCK') return 'left';
    if (upper === 'ENTER' || upper === 'BACKSPACE' || upper === 'DELETE') return 'right';
    if (LEFT_KEYS.has(upper)) return 'left';
    if (RIGHT_KEYS.has(upper)) return 'right';
    // 方向键、修饰键、未知键：左右交替
    typeSide = 1 - typeSide;
    return typeSide ? 'right' : 'left';
  }

  function onKeydown(ev) {
    if (settings.paused) return;
    const now = Date.now();
    lastInputAt = now;
    fastFadeUntil = now + 260; // 打字连击期间用短淡入，避免按键动画发糊
    updateTypingGlow(now);
    if (treatFlight) {
      playClick(ev.label);
      return;
    }
    const waking = NAP_FRAMES.has(currentFrameName) && !prefersReducedMotion();
    petSceneUntil = 0;
    gazeLockUntil = 0;
    const s = beginSeq();
    // 连击统计：2 秒内满 6 键，记一次低头（10 秒内只低一次）。
    keyTimes.push(now);
    keyTimes = keyTimes.filter((t) => now - t <= 2000);
    if (keyTimes.length >= 6 && now - lastDipAt > 10000) {
      dipPending = true;
      lastDipAt = now;
      keyTimes = [];
    }
    const side = keySide(ev.label);
    if (engineOn) engine.pressKey(side);
    pet.classList.remove('mouse-mode');
    if (petUnder) petUnder.classList.remove('mouse-mode');
    setRigTarget(0, 0);
    clearTimeout(mouseTimer);
    mouseModeUntil = 0;
    // 打字节奏（微动作 9）：有 mid 帧先露 60–90ms 再按到底。140ms 回落绝不拖慢；
    // 减少动态时直接按压、不等 mid。
    const midName = side + '-mid';
    const hasMid = frameExists(midName) && !prefersReducedMotion();
    const midHold = 60 + Math.random() * 30;
    const doRevert = () => {
      after(140, () => {
        if (Date.now() < mouseModeUntil) return;
        if (dipPending && !prefersReducedMotion()) {
          dipPending = false;
          // 高速连击：交替展示超专注表情或低头认真看键，更有活人陪伴感
          if (Math.random() < 0.65) {
            showFrame('focused');
            after(720, () => { if (idleNow()) showFrame('idle'); }, s);
          } else {
            playLook('down');
          }
        } else {
          dipPending = false;
          showFrame('idle');
        }
      }, s);
    };
    const press = () => {
      if (hasMid) {
        showFrame(midName);
        after(midHold, () => { showFrame(side); doRevert(); }, s);
      } else {
        showFrame(side);
        doRevert();
      }
    };
    if (waking) {
      showFrame('nap-startled');
      after(84, press, s);
    } else {
      press();
    }
    spawnKeyBubble(ev.label, side);
    playClick(ev.label);
  }

  // 360° 全向视线映射 + 2.5D 克制弹簧微倾：
  // 水平 8 档歪头 + 上方（左上真斜角 / 抬头） + 下方（低头），再叠上 ±4.5° 连续阻尼微倾，
  // 消除硬跳感；静止回中后自动停止 rAF 循环（0 CPU）。
  function tiltFrameForRelX(relX) {
    const ax = Math.abs(relX);
    if (ax < 0.12) return 'idle';
    const level = Math.max(1, Math.min(4, Math.ceil((ax - 0.12) / 0.22)));
    return (relX < 0 ? 'tilt-left-' : 'tilt-right-') + level;
  }

  function gazeFrameFor(relX, relY) {
    const x = Number.isFinite(relX) ? relX : 0;
    const y = Number.isFinite(relY) ? relY : 0;
    if (Math.hypot(x, y) < 0.14) return 'idle';
    if (y < -0.34) {
      if (x < -0.22 && frameExists('tilt-up-left')) return 'tilt-up-left';
      if (x > 0.22 && frameExists('tilt-up-right')) return 'tilt-up-right';
      if (Math.abs(x) < 0.58) return 'look-up';
    }
    if (y > 0.42) {
      if (x < -0.24 && frameExists('tilt-down-left')) return 'tilt-down-left';
      if (x > 0.24 && frameExists('tilt-down-right')) return 'tilt-down-right';
      if (Math.abs(x) < 0.52) return 'head-down';
    }
    return tiltFrameForRelX(x);
  }

  // 身体微倾：二阶弹簧（带速度与过冲），静止后自动停掉 rAF（0 CPU）。
  // 拖动窗口时主进程会发 window-move，这里转成速度冲量，身体会滞后晃动一下再回正。
  const rigX = SPRING.createSpring(2.6, 0.55);
  const rigY = SPRING.createSpring(2.6, 0.55);
  let rigRafId = null;
  let rigLastTs = 0;

  function applyRigTransform() {
    const cx = rigX.x;
    const cy = rigY.x;
    if (Math.abs(cx) < 0.002 && Math.abs(cy) < 0.002) {
      petRig.style.transform = '';
      return;
    }
    const rotY = (cx * 4.5).toFixed(2);
    const rotX = (-cy * 3.8).toFixed(2);
    const tx = (cx * 3.5).toFixed(2);
    const ty = (cy * 2.5).toFixed(2);
    petRig.style.transform = `perspective(720px) rotateY(${rotY}deg) rotateX(${rotX}deg) translate3d(${tx}px, ${ty}px, 0)`;
  }

  function stepPetRig(ts) {
    rigRafId = null;
    if (!petRig) return;
    if (prefersReducedMotion()) {
      rigX.x = rigX.target; rigX.v = 0;
      rigY.x = rigY.target; rigY.v = 0;
      petRig.style.transform = '';
      return;
    }
    const dt = rigLastTs ? Math.min(0.033, Math.max(0.001, (ts - rigLastTs) / 1000)) : 1 / 60;
    rigLastTs = ts;
    SPRING.stepSpring(rigX, dt);
    SPRING.stepSpring(rigY, dt);
    applyRigTransform();
    if (!SPRING.isSettled(rigX) || !SPRING.isSettled(rigY)) {
      rigRafId = requestAnimationFrame(stepPetRig);
    } else {
      rigLastTs = 0;
    }
  }

  function wakeRig() {
    if (engineOn) return;
    if (!rigRafId && petRig && !prefersReducedMotion()) {
      rigLastTs = 0;
      rigRafId = requestAnimationFrame(stepPetRig);
    }
  }

  function setRigTarget(x, y) {
    if (engineOn) {
      engine.setGaze(x, y);
      return;
    }
    rigX.target = Math.max(-1, Math.min(1, Number(x) || 0));
    rigY.target = Math.max(-1, Math.min(1, Number(y) || 0));
    wakeRig();
  }

  function onWindowMove(ev) {
    if (prefersReducedMotion()) return;
    const dx = Math.max(-40, Math.min(40, Number(ev.dx) || 0));
    const dy = Math.max(-40, Math.min(40, Number(ev.dy) || 0));
    if (!dx && !dy) return;
    if (engineOn) {
      engine.kickLean(dx, dy);
      return;
    }
    // 窗口往右拖 → 身体向左滞后；单位是归一化量，0.5 系数让 20px/帧的拖动产生明显但不夸张的晃动。
    SPRING.kick(rigX, -dx * 0.5);
    SPRING.kick(rigY, -dy * 0.5);
    wakeRig();
  }

  let lastGazeSwitchAt = 0;

  function onMouseMove(ev) {
    if (settings.paused || treatFlight || Date.now() < gazeLockUntil) return;
    if (Date.now() < petSceneUntil) {
      petSceneUntil = 0;
      beginSeq();
      if (prefersReducedMotion()) showFrame('idle');
    }
    const now = Date.now();
    lastInputAt = now;
    mouseModeUntil = now + 1200;
    const relX = typeof ev.relX === 'number' ? ev.relX : 0;
    const relY = typeof ev.relY === 'number' ? ev.relY : 0;
    // 光标离花生多远（屏幕像素）：行为引擎据此决定要不要多演环顾。
    if (typeof ev.x === 'number' && typeof ev.y === 'number') {
      const cx = window.screenX + window.innerWidth / 2;
      const cy = window.screenY + window.innerHeight / 2;
      lastCursorDist = Math.hypot(ev.x - cx, ev.y - cy);
    }
    if (!prefersReducedMotion()) {
      pet.classList.add('mouse-mode');
      if (petUnder) petUnder.classList.add('mouse-mode');
      if (engineOn) {
        // 骨架引擎：视线是连续的，不再切 15 档歪头帧；被打断的片段直接回待机。
        if (currentFrameName !== 'idle') showFrame('idle');
      } else {
        const nextFrame = gazeFrameFor(relX, relY);
        // 90ms 视线换帧防抖：防止光标擦在角度边界上时在两张图之间来回抽搐
        if (nextFrame !== currentFrameName && now - lastGazeSwitchAt >= 90) {
          lastGazeSwitchAt = now;
          showFrame(nextFrame);
        }
      }
      setRigTarget(relX, relY);
    }
    clearTimeout(mouseTimer);
    mouseTimer = setTimeout(() => {
      pet.classList.remove('mouse-mode');
      if (petUnder) petUnder.classList.remove('mouse-mode');
      setRigTarget(0, 0);
      if (idleNow()) showFrame('idle');
    }, 1200);
  }

  function onMouseDown() {
    if (settings.paused || treatFlight) return;
    petSceneUntil = 0;
    gazeLockUntil = 0;
    // 鼠标已经拿掉了：点按不再有画面反馈和声音，只记一次“用户还在动”，
    // 并打断正在演的闲时小表演、回待机。
    lastInputAt = Date.now();
    beginSeq();
    showFrame('idle');
  }

  function handleInput(ev) {
    if (!ev || settings.paused || holdingFile || draggingFile) return;
    if (ev.type === 'window-move') { onWindowMove(ev); return; }
    if (ev.type !== 'keyup') noteActivity();
    if (ev.type === 'keydown') onKeydown(ev);
    else if (ev.type === 'mousemove') onMouseMove(ev);
    else if (ev.type === 'mousedown') onMouseDown(ev);
    else if (ev.type === 'mousewheel') {
      lastInputAt = Date.now();
      if (!treatFlight && lastInputAt < petSceneUntil) {
        petSceneUntil = 0;
        gazeLockUntil = 0;
        beginSeq();
        showFrame('idle');
      }
    }
  }

  // ---------- 待机微动作（全是帧切换，不再整图旋转/压扁） ----------
  // 探针测量窗口里用它冻结闲时小表演，避免测量中途被换帧打断（不影响正常使用）。
  let idleFreeze = false;
  // 施工单 02：花生出去散步时座位是空的。行为引擎、摸头、文件拖放、像素命中一律当作「没有狗」。
  let walkAway = false;
  function applyWalkSeat(away) {
    walkAway = !!away;
    petWrap.style.transition = 'opacity 150ms linear';
    petWrap.style.opacity = walkAway ? '0' : '1';
    if (walkAway) {
      if (typeof behaviorTimer === 'object' && behaviorTimer) behaviorTimer.lastSkip = 'away';
      if (holdingFile || draggingFile) stopFileHold();
      mouthCover.classList.add('hidden');
      mouthFile.className = 'hidden';
    }
  }
  if (window.peanutAPI && window.peanutAPI.onWalkSeat) {
    peanutAPI.onWalkSeat((payload) => applyWalkSeat(payload && payload.away));
  }
  // (2) 眨眼：每 4–7 秒一次，blink 帧 120ms；约 1/4 概率双眨（隔 90ms 再眨一次）。
  function scheduleBlink() {
    setTimeout(() => {
      if (idleFreeze || walkAway || !petVisible || document.hidden || settings.paused) { scheduleBlink(); return; }
      if (!prefersReducedMotion() && idleNow()) {
        if (engineOn) {
          // 骨架引擎：眨眼是双纹理混合（60ms 淡入 + 90ms 保持 + 80ms 淡出），不占基础帧。
          engine.blink({ double: Math.random() < 0.25 });
          scheduleBlink();
          return;
        }
        const s = beginSeq();
        const doubleBlink = Math.random() < 0.25;
        if (Math.random() < 0.35) {
          playFrames(extraBeats('blink', 65));
          scheduleBlink();
          return;
        }
        showFrame('blink');
        if (doubleBlink) {
          after(120, () => showFrame('idle'), s);
          after(210, () => showFrame('blink'), s);
          after(330, () => { if (idleNow()) showFrame('idle'); }, s);
        } else {
          after(120, () => { if (idleNow()) showFrame('idle'); }, s);
        }
      }
      scheduleBlink();
    }, 4000 + Math.random() * 3000);
  }

  // ---------- 行为引擎（v0.18.0 S2） ----------
  // 原来有三套各自为政的闲时定时器（环顾、抬头/低头、小表演），现在统一由
  // renderer/pet/behavior.js 的纯函数 pickAction 决定演什么；冷却、不连演、
  // 深夜加权、打字时只演小动作都在那边，这里只负责把动作播出来。
  let lastCursorDist = 0;
  const behaviorLastPlayed = {};
  let behaviorLastAction = null;

  function holdPose(frame) {
    const s = beginSeq();
    const hold = 900 + Math.random() * 300;
    showFrame(frame);
    if (frame === 'scratch-ear' && petWrap && !prefersReducedMotion()) {
      petWrap.classList.remove('scratch-jiggle');
      void petWrap.offsetWidth;
      petWrap.classList.add('scratch-jiggle');
      after(hold, () => petWrap.classList.remove('scratch-jiggle'), s);
    }
    after(hold, () => { if (idleNow()) showFrame('idle'); }, s);
  }

  const BEHAVIOR_ACTIONS = {
    'look-around': () => {
      const s = beginSeq();
      const side = Math.random() < 0.5 ? 'tilt-left-' : 'tilt-right-';
      showFrame(side + (Math.random() < 0.5 ? 1 : 2));
      after(700, () => { if (idleNow()) showFrame('idle'); }, s);
    },
    'look-up': () => playLook('up'),
    'look-down': () => playLook('down'),
    'ear-flick': () => playFrames(extraBeats('ear', 145)),
    'glance-left': () => playFrames(extraBeats('left', 145)),
    'glance-right': () => playFrames(extraBeats('right', 145)),
    smile: () => playFrames(extraBeats('smile', 145)),
    sniff: () => playFrames(extraBeats('sniff', 145)),
    sleepy: () => playFrames([...extraBeats('drowsy', 125), ...NAP_BEATS, ...extraBeats('wake', 115)]),
    yawn: () => holdPose('yawn'),
    'lick-nose': () => holdPose('lick-nose'),
    'scratch-ear': () => holdPose('scratch-ear'),
  };
  // AI 动作片段：按清单帧率整段播放，滑窗预取避免 36 帧一次性撑爆内存，播完 5 秒释放剩余片段帧。
  function dropClipFrames(def) {
    for (const name of def.frames) {
      frameLoader.drop(name);
    }
  }
  for (const def of CLIP_DEFS) {
    const hold = Math.max(30, Math.round(1000 / def.fps));
    BEHAVIOR_ACTIONS[def.id] = () => {
      const s = beginSeq();
      frameLoader.prefetchWindow(def.frames, 0, CLIPS.PREFETCH_AHEAD).then(() => {
        if (s !== seq) return; // 预热期间被别的输入打断，就不演了
        playFrames(def.frames.map((frame) => [frame, hold]));
        setTimeout(() => dropClipFrames(def), def.frames.length * hold + 5000);
      });
    };
  }

  function behaviorState() {
    const now = Date.now();
    // 打字速度只数次数，不记键名、不记键码（隐私红线）；glowKeyTimes 里只有时间戳。
    const recentKeys = (typeof glowKeyTimes !== 'undefined' && glowKeyTimes)
      ? glowKeyTimes.filter((time) => now - time < 10000 && now >= time).length
      : 0;
    return {
      now,
      hour: settings.petClock !== false ? new Date().getHours() : 12,
      idleMs: now - lastInputAt,
      typingCpm: recentKeys * 6, // 10 秒窗口折算成每分钟
      cursorDist: lastCursorDist,
      aiBusy: typeof finishedNotices !== 'undefined' && finishedNotices.size > 0,
      lastPlayed: behaviorLastPlayed,
      lastAction: behaviorLastAction,
      reducedMotion: prefersReducedMotion(),
      available: null,
      extraActions: CLIP_DEFS.map((def) => ({ id: def.id, size: 'big', cooldownMs: 60000, weight: 1.2 })),
      // 供探针排查：现在能不能演（闲置满 1 秒、不在拖放/投喂/场景里）
      idleNow: idleNow(),
      petSceneUntil,
      mouseModeUntil,
      timer: { ticks: behaviorTimer.ticks, lastTickAt: behaviorTimer.lastTickAt, lastError: behaviorTimer.lastError, lastSkip: behaviorTimer.lastSkip, lastState: behaviorTimer.lastState },
    };
  }

  // 定时器链必须自己续上：任何一步抛错都不能让行为引擎永久停摆。
  // ticks / lastTickAt / lastError 只给探针看，不影响行为。
  const behaviorTimer = { ticks: 0, lastTickAt: 0, lastError: null, lastSkip: null, lastState: null };
  function scheduleBehavior() {
    let delay = 20000;
    try {
      delay = BEHAVIOR ? BEHAVIOR.nextDelayMs(behaviorState()) : 20000;
    } catch (err) {
      behaviorTimer.lastError = String((err && err.message) || err);
    }
    setTimeout(() => {
      behaviorTimer.ticks += 1;
      behaviorTimer.lastTickAt = Date.now();
      try {
        if (idleFreeze || walkAway || !petVisible || document.hidden || settings.paused) {
          behaviorTimer.lastSkip = walkAway ? 'away' : (!petVisible || document.hidden ? 'hidden' : (settings.paused ? 'paused' : 'frozen'));
        } else {
          const state = behaviorState();
          const pick = BEHAVIOR ? BEHAVIOR.pickAction(state) : null;
          behaviorTimer.lastState = {
            idleMs: state.idleMs,
            reducedMotion: state.reducedMotion,
            candidates: BEHAVIOR ? BEHAVIOR.weightsFor(state).length : -1,
            typingCpm: state.typingCpm,
            idleNow: state.idleNow,
          };
          if (!pick) {
            behaviorTimer.lastSkip = 'no-pick';
          } else if (!idleNow()) {
            behaviorTimer.lastSkip = 'busy';
          } else if (!BEHAVIOR_ACTIONS[pick.id]) {
            behaviorTimer.lastSkip = 'no-action';
          } else {
            behaviorTimer.lastSkip = null;
            behaviorLastPlayed[pick.id] = Date.now();
            behaviorLastAction = pick.id;
            BEHAVIOR_ACTIONS[pick.id]();
          }
        }
      } catch (err) {
        behaviorTimer.lastError = String((err && err.message) || err);
      }
      scheduleBehavior();
    }, delay);
  }

  // ---------- 控制台款式 ----------
  // 款式表见 console-styles.js（数据驱动）。换款只换图 + 按该款的包围盒
  // 摆位置/大小：图不同、宽高比和透明边衬都不同，不能一套布局通用。
  // 不在表里的 id 回默认款；bottom 跟着窗口大小走，狗放大时控制台不漂移。
  function consoleStyleDef(id) {
    const list = window.CONSOLE_STYLES || [];
    return list.find((s) => s.id === id)
      || list[0]
      || { id: 'spaceship', file: 'spaceship.webp', widthPct: 93.5, bottomPx: 10 };
  }
  let lastAppliedConsoleId = null;
  let consoleSwitchTimer = null;
  function applyConsoleStyle() {
    const def = consoleStyleDef(settings.consoleStyle);
    settings.consoleStyle = def.id;
    if (def.id === lastAppliedConsoleId) return;
    clearTimeout(consoleSwitchTimer);
    const targetSrc = '../assets/desk/styles/' + def.file;
    typingGlow.style.width = def.widthPct * 0.82 + '%';
    typingGlow.style.bottom = Math.max(2, def.bottomPx - 7) + 'px';
    const changed = lastAppliedConsoleId !== null;
    lastAppliedConsoleId = def.id;
    if (changed && !prefersReducedMotion()) {
      consoleImg.classList.add('switching');
      consoleSwitchTimer = setTimeout(() => {
        consoleImg.src = targetSrc;
        consoleImg.style.width = def.widthPct + '%';
        consoleImg.style.bottom = def.bottomPx + 'px';
        requestAnimationFrame(() => { if (lastAppliedConsoleId === def.id) consoleImg.classList.remove('switching'); });
      }, 90);
    } else {
      consoleImg.classList.remove('switching');
      consoleImg.src = targetSrc;
      consoleImg.style.width = def.widthPct + '%';
      consoleImg.style.bottom = def.bottomPx + 'px';
    }
  }

  // ---------- 设置应用 ----------
  let lastRenderedSize = null;
  let sizeChipTimer = null;
  let tempChipText = '';
  function updateStatusChip() {
    const chip = [];
    if (settings.paused) chip.push('已暂停');
    if (settings.privacyMode) chip.push('隐私模式');
    if (tempChipText) chip.push(tempChipText);
    statusChip.textContent = chip.map(window.petText).join(' · ');
    statusChip.classList.toggle('show', chip.length > 0);
  }

  function flashSizeChip(sizeVal) {
    if (sizeChipTimer) clearTimeout(sizeChipTimer);
    tempChipText = `${Number(sizeVal).toFixed(1)}×`;
    updateStatusChip();
    sizeChipTimer = setTimeout(() => {
      tempChipText = '';
      sizeChipTimer = null;
      updateStatusChip();
    }, 1100);
  }

  function applySettings() {
    // 落位跟着设置走：大小一改就重新算图层位置（大小滑杆经过这里）。
    const curSize = Math.round((Number(settings.size) || 1) * 100) / 100;
    if (lastRenderedSize !== null && Math.abs(curSize - lastRenderedSize) >= 0.01) {
      flashSizeChip(curSize);
    }
    lastRenderedSize = curSize;
    applyLayout();
    applyConsoleStyle();
    // 大小改动由主进程同步改窗口尺寸（renderer 不再缩放相框容器，狗不会被裁）。
    // 不在 Electron 里时（直接用浏览器看页面），保留缩放以便演示。
    if (!window.peanutAPI) {
      petWrap.style.transform = `scale(${curSize})`;
    }
    updateStatusChip();
    if (settings.paused) {
      glowKeyTimes = [];
      typingGlow.classList.remove('lit');
      activeSince = 0;
      lastActivityAt = 0;
    }
    if (settings.aiSentinel === false) finishedNotices.clear();
    if (soundPlayer && settings.typingSound && settings.typingSoundPack && settings.typingSoundPack !== 'synth') {
      soundPlayer.ensurePack(settings.typingSoundPack);
    }
    if (typeof renderQuotaUI === 'function') renderQuotaUI();
  }

  function applyIncomingSettings(next) {
    settings = { ...settings, ...next };
    applySettings();
  }

  // ---------- 与主进程连接 ----------
  const bannerText = document.getElementById('banner-text');
  const btnOpenMonitoring = document.getElementById('btn-open-monitoring');
  const btnRecheck = document.getElementById('btn-recheck');

  // 按系统给不同的提示：macOS 讲「输入监控」，Windows / Linux 不提它。
  function updateBanner(payload) {
    const status = typeof payload === 'string' ? payload : payload.status;
    const platform = typeof payload === 'string' ? 'darwin' : (payload.platform || 'darwin');
    currentPlatform = platform;
    if (status === 'ready') {
      demoMode = false;
      banner.classList.remove('show');
      return;
    }
    // 监听不可用：自动进演示模式（只在宠窗获得焦点、用户在窗里敲键盘时驱动动画），
    // 提示条只留一行说明，不挡住狗。
    demoMode = true;
    if (platform === 'darwin') {
      bannerText.textContent = window.petText('没开「输入监控」权限，小狗听不到全局键盘，现为演示模式（在宠窗里敲键盘也会动）。');
      btnOpenMonitoring.style.display = '';
    } else if (platform === 'win32') {
      bannerText.textContent = window.petText('全局监听不可用，小狗现为演示模式（在宠窗里敲键盘也会动）。以管理员身份运行一次一般就能恢复。');
      btnOpenMonitoring.style.display = 'none';
    } else {
      bannerText.textContent = window.petText('全局监听不可用，小狗现为演示模式（在宠窗里敲键盘也会动）。');
      btnOpenMonitoring.style.display = 'none';
    }
    banner.classList.add('show');
  }

  if (window.peanutAPI) {
    peanutAPI.onPetAction(({ type, value }) => {
      if (type === 'visibility') animatePetVisibility(value);
      else if (type === 'treat' && !holdingFile) dropTreat();
      else if (type === 'trash-hold') holdFile();
      else if (type === 'trash-cancel') releaseFile();
      else if (type === 'trash-eat') eatFile(value);
      else if (type === 'trash-failed') {
        releaseFile();
        showPetToast('这个文件暂时放不进废纸篓，请检查后再试。', { durationMs: 6000 });
      }
      else if (type === 'finished' && settings.aiSentinel !== false) {
        finishedNotices.set(value, Date.now() + 120000);
        scheduleNotice();
      }
    });
    peanutAPI.onEvent(handleInput);
    peanutAPI.onSettings(applyIncomingSettings);
    peanutAPI.onHookStatus(updateBanner);
    peanutAPI.getPlatform().then((p) => { if (p) currentPlatform = p; });
    // 修网进度：主进程边跑边推，气泡里实时告诉用户做到哪一步。
    peanutAPI.onNetRepairProgress((p) => {
      if (!netRepairRunning) return;
      const el = netBubble.querySelector('.net-bubble-text');
      if (el) el.textContent = NET_STEP_TEXT[p.step] || '正在修网络，请稍等…';
    });
    peanutAPI.getSettings().then((s) => {
      if (s) {
        settings = { ...settings, ...s };
        pet.src = FRAMES_BASE + DOG_FRAMES.idle;
        currentFrameName = 'idle';
        wantedFrameName = 'idle';
        pet.alt = DOG_ALT;
        applySettings();
        updateNetDot();
        // 启动时已经断网：直接当作一轮断网的开始，该问就问。
        if (!navigator.onLine) onNetOffline();
      }
    });
  } else {
    // 不在 Electron 里打开时（直接用浏览器看页面），也给个演示。
    demoMode = true;
    bannerText.textContent = window.petText('演示模式：在宠窗里敲键盘，小狗也会跟着动。');
    btnOpenMonitoring.style.display = 'none';
    banner.classList.add('show');
    // 演示模式下没有全局监听：宠窗里的光标移动也让花生跟头。
    window.addEventListener('pointermove', (e) => {
      const relX = Math.max(-1, Math.min(1, (e.clientX / window.innerWidth) * 2 - 1));
      const relY = Math.max(-1, Math.min(1, (e.clientY / window.innerHeight) * 2 - 1));
      handleInput({ type: 'mousemove', relX, relY });
    });
  }

  // 演示模式：在本窗口里敲键盘也能驱动动画（无全局监听时用）。
  window.addEventListener('keydown', (e) => {
    if (!demoMode) return;
    window.peanutAPI?.recordDemoActivity(true);
    handleInput({ type: 'keydown', label: e.key.length === 1 ? e.key.toUpperCase() : e.key });
  });

  // 浏览器要求手势后才能出声：宠窗里任意点一下就恢复音频上下文，
  // 否则第一次点宠窗之前敲键声可能是静默的。
  window.addEventListener('pointerdown', () => {
    ctx();
    if (demoMode) {
      window.peanutAPI?.recordDemoActivity(false);
      handleInput({ type: 'mousedown' });
    }
  });
  stage.addEventListener('pointermove', () => {
    if (demoMode && window.peanutAPI) {
      const now = Date.now();
      if (now - lastDemoPointerAt < 500) return;
      lastDemoPointerAt = now;
      window.peanutAPI.recordDemoActivity(false);
      noteActivity();
    }
  });

  // 断网检测：只听系统 online/offline 事件，平时不发任何请求、不测网。
  window.addEventListener('offline', onNetOffline);
  window.addEventListener('online', onNetOnline);

  // 状态灯：点一下才当场测一次（用户主动点的，不算后台偷测）。
  netDot.addEventListener('click', async () => {
    if (netRepairRunning || netCheckRunning) return;
    if (!window.peanutAPI) {
      showNetBubble('<div class="net-bubble-text">' + (navigator.onLine ? '系统说网络是通的。' : '系统说网络断了。') + '</div>');
      netBubbleAutoHide(3000);
      return;
    }
    netCheckRunning = true;
    netDot.classList.add('checking');
    showNetBubble('<div class="net-bubble-text">' + window.petText('正在检查网络…') + '</div>');
    try {
      const res = await peanutAPI.checkNetNow();
      netOnline = !!res.online;
      updateNetDot();
      if (res.online) {
        showNetBubble('<div class="net-bubble-text">' + window.petText('网络是通的。') + '</div>');
        netBubbleAutoHide(2600);
      } else if (isNetRepairAvailable() && settings.askNetRepair && !netEpisodeAsked) {
        hideNetBubble();
        showNetOffer();
      } else {
        showNetBubble('<div class="net-bubble-text">' + window.petText('现在确实断网了。') + '</div>');
        netBubbleAutoHide(4000);
      }
    } catch {
      hideNetBubble();
    } finally {
      netCheckRunning = false;
      netDot.classList.remove('checking');
    }
  });
  updateNetDot();
  if (!window.peanutAPI && !navigator.onLine) onNetOffline();

  // ---------- onWatch AI 悬浮能量环 + 详情卡片 ----------
  let latestQuota = { available: false, providers: [] };
  let selectedProviderId = null; // null = 详情卡收起；'all' 或具体 id = 展开详情

  const SHORT_PROVIDER_NAMES = {
    codex: 'Codex',
    antigravity: 'AGY',
    minimax: 'MiniMax',
    mistral: 'Mistral',
    claude: 'Claude',
    mimo: 'MiMo',
    opencode: 'OpenCode',
  };

  function quotaLevel(rem) {
    if (rem >= 40) return 'ok';
    if (rem >= 15) return 'warn';
    return 'crit';
  }

  function formatResetCountdown(iso) {
    if (!iso) return '';
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const diff = Math.floor((t - Date.now()) / 1000);
    if (diff <= 0) return '即将重置';
    const d = Math.floor(diff / 86400);
    const h = Math.floor((diff % 86400) / 3600);
    const m = Math.floor((diff % 3600) / 60);
    if (d > 0) return `${d}天${h}时`;
    if (h > 0) return `${h}时${m}分`;
    return `${Math.max(1, m)}分`;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let renderedProviderKey = '';
  let quotaRefreshing = false;
  let popupActiveProviderId = null;

  function ensureQuotaOrbs(providers, R, C) {
    const key = providers.map((p) => p.id).join(',');
    if (key === renderedProviderKey) return;
    renderedProviderKey = key;
    quotaRings.innerHTML = providers.map((p) => {
      const shortName = SHORT_PROVIDER_NAMES[p.id] || p.name;
      return `<button type="button" class="quota-orb" data-provider="${escapeHtml(p.id)}">` +
        `<div class="quota-orb-ring">` +
          `<svg viewBox="0 0 50 50">` +
            `<circle class="quota-orb-track" cx="25" cy="25" r="${R}"/>` +
            `<circle class="quota-orb-arc" cx="25" cy="25" r="${R}" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${C.toFixed(1)}"/>` +
          `</svg>` +
          `<span class="quota-orb-num"></span>` +
        `</div>` +
        `<span class="quota-orb-tag">${escapeHtml(shortName)}</span>` +
      `</button>`;
    }).join('') +
      `<button type="button" id="quota-quick-refresh" class="quota-quick-refresh" title="立即刷新 AI 额度与用量">` +
        `<span class="refresh-ico">↻</span><span class="refresh-txt">刷新</span>` +
      `</button>`;

    quotaRings.querySelectorAll('.quota-orb').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = btn.getAttribute('data-provider');
        // 当宠窗缩得较小（< 0.75x）时，弹出窗外 100% 清晰原字号独立详情卡，并同步胶囊放大高亮
        if ((settings.size || 1) < 0.75 && window.peanutAPI && peanutAPI.openQuotaPopup) {
          selectedProviderId = null;
          peanutAPI.openQuotaPopup(pid);
          return;
        }
        selectedProviderId = (selectedProviderId === pid) ? null : pid;
        renderQuotaUI();
      });
    });

    const quickRefreshBtn = document.getElementById('quota-quick-refresh');
    quickRefreshBtn?.addEventListener('click', e => { e.stopPropagation(); void refreshQuota(); });
  }

  let quotaRefreshMessage = '';
  let quotaRefreshTimer;
  function syncQuickRefresh() {
    const button = document.getElementById('quota-quick-refresh');
    if (!button) return;
    button.disabled = quotaRefreshing;
    button.classList.toggle('spinning', quotaRefreshing);
    button.classList.toggle('done', quotaRefreshMessage === '已刷新');
    button.querySelector('.refresh-txt').textContent = window.petText(quotaRefreshing ? '刷新中…' : quotaRefreshMessage || '刷新');
    button.querySelector('.refresh-ico').textContent = quotaRefreshMessage === '已刷新' ? '✓' : '↻';
  }

  async function refreshQuota() {
    if (quotaRefreshing || !window.peanutAPI) return;
    clearTimeout(quotaRefreshTimer);
    quotaRefreshing = true;
    quotaRefreshMessage = '';
    renderQuotaUI();
    try {
      latestQuota = await peanutAPI.getQuotaNow();
      quotaRefreshMessage = '已刷新';
    } catch {
      quotaRefreshMessage = '刷新失败';
    } finally {
      quotaRefreshing = false;
      renderQuotaUI();
      quotaRefreshTimer = setTimeout(() => {
        quotaRefreshMessage = '';
        renderQuotaUI();
      }, 1600);
    }
  }

  function renderQuotaUI() {
    if (!quotaRings || !quotaCard) return;
    const enabled = settings.showQuota !== false && latestQuota && latestQuota.available;
    quotaToggle.hidden = !enabled || !latestQuota.providers?.length;
    if (quotaToggle.hidden) expandQuota(false);
    if (!enabled) {
      quotaRings.classList.add('hidden');
      quotaCard.classList.add('hidden');
      selectedProviderId = null;
      return;
    }

    const providers = latestQuota.providers || [];
    if (!providers.length) {
      quotaRings.classList.add('hidden');
      quotaCard.classList.add('hidden');
      return;
    }

    const R = 20;
    const C = 2 * Math.PI * R;

    quotaRings.classList.toggle('compact', providers.length >= 5);
    ensureQuotaOrbs(providers, R, C);
    syncQuickRefresh();

    // 增量更新每个圆环的弧线、数字与激活态，让 stroke-dashoffset 真正丝滑过渡
    providers.forEach((p) => {
      const btn = quotaRings.querySelector(`.quota-orb[data-provider="${CSS.escape(p.id)}"]`);
      if (!btn) return;
      const items = p.items || [];
      const isUsage = p.kind === 'usage';
      const isActive = selectedProviderId === p.id || popupActiveProviderId === p.id;
      let lvl;
      let pct;
      let centerText;
      let titleText;
      if (isUsage) {
        lvl = 'usage';
        pct = Number.isFinite(Number(p.ringPct)) ? Number(p.ringPct) : 0;
        centerText = p.orbText != null ? String(p.orbText) : '0';
        titleText = p.orbTitle || `${p.name} 今日消耗 ${centerText}（点一下看详情）`;
      } else {
        const minRem = items.length ? Math.min(...items.map((it) => it.remaining)) : 100;
        lvl = quotaLevel(minRem);
        pct = minRem;
        centerText = `${minRem}%`;
        titleText = `${p.name} 剩余 ${minRem}%（点一下看详情）`;
      }
      const offset = C * (1 - Math.max(0, Math.min(100, pct)) / 100);
      btn.className = `quota-orb ${lvl}${isActive ? ' active' : ''}`;
      btn.title = titleText;
      btn.setAttribute('aria-expanded', isActive ? 'true' : 'false');
      const arc = btn.querySelector('.quota-orb-arc');
      if (arc) {
        arc.setAttribute('class', `quota-orb-arc ${lvl}`);
        arc.setAttribute('stroke-dashoffset', offset.toFixed(1));
      }
      const numEl = btn.querySelector('.quota-orb-num');
      if (numEl) {
        numEl.textContent = centerText;
        numEl.className = centerText.length >= 4 ? 'quota-orb-num small' : 'quota-orb-num';
      }
    });
    quotaRings.classList.remove('hidden');

    if (!selectedProviderId) {
      quotaCard.classList.add('hidden');
      return;
    }

    const activeIdx = providers.findIndex((p) => p.id === selectedProviderId);
    if (activeIdx < 0) {
      selectedProviderId = null;
      quotaCard.classList.add('hidden');
      return;
    }
    // 卡片垂直对齐到被点中的圆环，空间因果更自然，且不超过窗口安全高度
    const stepPx = providers.length >= 5 ? 66 : 74;
    const cardTop = Math.max(44, Math.min(256, 44 + activeIdx * stepPx));
    quotaCard.style.top = `${cardTop}px`;

    const listToShow = [providers[activeIdx]];
    const isUsageCard = listToShow[0].kind === 'usage';
    const bodyHtml = listToShow.map((p) => {
      const isUsage = p.kind === 'usage';
      const rows = (p.items || []).map((it) => {
        if (isUsage) {
          const barW = Math.max(0, Math.min(100, Number(it.barPct) || 0));
          return `<div class="quota-row">` +
            `<div class="quota-row-top">` +
              `<span class="quota-row-label">${escapeHtml(window.petText(it.label))}</span>` +
              `<span class="quota-row-right">` +
                (it.subText ? `<span class="quota-row-reset">${escapeHtml(it.subText)}</span>` : '') +
                `<span class="quota-row-pct usage">${escapeHtml(it.valueText || '0')}</span>` +
              `</span>` +
            `</div>` +
            `<div class="quota-bar-bg"><div class="quota-bar-fill usage" style="--quota-ratio:${barW/100}"></div></div>` +
          `</div>`;
        }
        const l = quotaLevel(it.remaining);
        const resetTxt = formatResetCountdown(it.resetsAt);
        return `<div class="quota-row">` +
          `<div class="quota-row-top">` +
            `<span class="quota-row-label">${escapeHtml(window.petText(it.label))}</span>` +
            `<span class="quota-row-right">` +
              (resetTxt ? `<span class="quota-row-reset">${escapeHtml(resetTxt)}</span>` : '') +
              `<span class="quota-row-pct ${l}">${it.remaining}%</span>` +
            `</span>` +
          `</div>` +
          `<div class="quota-bar-bg"><div class="quota-bar-fill ${l}" style="--quota-ratio:${Math.max(0, Math.min(100, Number(it.remaining) || 0))/100}"></div></div>` +
        `</div>`;
      }).join('');
      const metaHtml = p.meta ? `<div class="quota-meta">${escapeHtml(p.meta)}</div>` : '';
      return `<div class="quota-provider"><div class="quota-provider-name">${escapeHtml(p.name)}</div>${rows}${metaHtml}</div>`;
    }).join('');

    const cardHtml =
      `<div class="quota-card-head">` +
        `<span>${escapeHtml(listToShow[0].name)} ${window.petText(isUsageCard ? '消耗详情' : '额度详情')}</span>` +
        `<span class="quota-card-actions">` +
          `<button id="quota-btn-refresh" type="button"${quotaRefreshing ? ' disabled' : ''}>${window.petText(quotaRefreshing ? '刷新中…' : quotaRefreshMessage || '刷新')}</button>` +
          (isUsageCard || !latestQuota.hasOnWatch ? '' : `<button id="quota-btn-web" type="button">${window.petText('配置')}</button>`) +
          `<button id="quota-btn-close" type="button" title="收起 (Esc)">×</button>` +
        `</span>` +
      `</div>` + bodyHtml;
    quotaCard.classList.remove('hidden');
    if (quotaCard.dataset.lastHtml === cardHtml) return;
    quotaCard.dataset.lastHtml = cardHtml;
    quotaCard.innerHTML = cardHtml;

    document.getElementById('quota-btn-refresh')?.addEventListener('click', refreshQuota);
    const btnWeb = document.getElementById('quota-btn-web');
    if (btnWeb) {
      btnWeb.addEventListener('click', () => {
        if (window.peanutAPI && peanutAPI.openOnwatchSettings) peanutAPI.openOnwatchSettings();
      });
    }
    const btnClose = document.getElementById('quota-btn-close');
    if (btnClose) {
      btnClose.addEventListener('click', () => { selectedProviderId = null; renderQuotaUI(); });
    }
  }
  if (window.peanutAPI && peanutAPI.onQuotaPopupState) {
    peanutAPI.onQuotaPopupState((st) => {
      popupActiveProviderId = (st && st.providerId) ? st.providerId : null;
      renderQuotaUI();
    });
  }
  if (window.peanutAPI && peanutAPI.onQuota) {
    peanutAPI.onQuota((q) => {
      checkQuotaAlerts(q);
      latestQuota = q;
      renderQuotaUI();
    });
    peanutAPI.getQuotaSnapshot().then((q) => {
      if (!q) return;
      latestQuota = q;
      seedQuotaSnapshot(q);
      renderQuotaUI();
    }).catch(() => {});
  }

  // ---------- 花生气泡（摸头 / 额度提醒 / 久坐喝水） ----------
  let petToastTimer = null;
  function hidePetToast() {
    if (!petToast) return;
    petToast.classList.add('hidden');
    petToast.classList.remove('warn');
    if (petToastTimer) { clearTimeout(petToastTimer); petToastTimer = null; }
  }
  function showPetToast(text, opts = {}) {
    if (!petToast) return;
    if (petToastTimer) { clearTimeout(petToastTimer); petToastTimer = null; }
    petToast.textContent = window.petText(text);
    petToast.classList.toggle('warn', !!opts.warn);
    petToast.classList.remove('hidden');
    const ms = opts.durationMs || 4500;
    if (ms > 0) petToastTimer = setTimeout(hidePetToast, ms);
  }
  if (petToast) {
    petToast.addEventListener('click', hidePetToast);
  }

  // 额度主动提醒（低额度 <20% 提醒一次；从 <30% 恢复到 >=90% 报喜）
  const prevQuotaMap = new Map();
  const lowAlertedSet = new Set();
  function seedQuotaSnapshot(q) {
    if (!q || !Array.isArray(q.providers)) return;
    q.providers.forEach((p) => {
      if (p.kind === 'usage') return;
      (p.items || []).forEach((it) => {
        if (typeof it.remaining !== 'number') return;
        const k = `${p.id}:${it.label}`;
        prevQuotaMap.set(k, it.remaining);
        if (it.remaining < 20) lowAlertedSet.add(k);
      });
    });
  }
  function checkQuotaAlerts(q) {
    if (settings.showQuota === false || !q || !Array.isArray(q.providers)) return;
    q.providers.forEach((p) => {
      if (p.kind === 'usage') return;
      (p.items || []).forEach((it) => {
        if (typeof it.remaining !== 'number') return;
        const k = `${p.id}:${it.label}`;
        const prev = prevQuotaMap.get(k);
        if (it.remaining < 20 && !lowAlertedSet.has(k)) {
          lowAlertedSet.add(k);
          const s = beginSeq();
          showFrame('sad');
          after(2200, () => { if (idleNow()) showFrame('idle'); }, s);
          showPetToast(`${p.name} ${it.label}只剩 ${it.remaining}% 啦，省着点用~`, { warn: true, durationMs: 6500 });
        } else if (prev !== undefined && prev < 30 && it.remaining >= 90) {
          lowAlertedSet.delete(k);
          const s = beginSeq();
          showFrame('happy');
          after(2400, () => { if (idleNow()) showFrame('idle'); }, s);
          showPetToast(`${p.name} ${it.label}额度满血复活啦！✨`, { durationMs: 5500 });
        } else if (it.remaining >= 30) {
          lowAlertedSet.delete(k);
        }
        prevQuotaMap.set(k, it.remaining);
      });
    });
  }

  // ---------- 摸头 / 撸狗互动（双击花生触发） ----------
  const PET_LINES = [
    '汪~ 摸摸头 ✨',
    '花生陪你一起冲！',
    '别光撸我，快写代码~',
    '咕噜噜…很舒服 🐾',
    '今天也要顺顺利利！',
  ];
  function playHappyChime(notes = [587.3, 880], volume = 0.055) {
    if (!settings.typingSound) return;
    const ac = ctx();
    if (!ac) return;
    try {
      const now = ac.currentTime;
      notes.forEach((freq, idx) => {
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.07);
        gain.gain.setValueAtTime(0.001, now + idx * 0.07);
        gain.gain.exponentialRampToValueAtTime(volume, now + idx * 0.07 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.07 + 0.16);
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.18);
      });
    } catch { /* ignore */ }
  }
  let petSceneUntil = 0;
  let gazeLockUntil = 0;
  let treatFlight = null;
  let visibilityMotion = null;
  let hidingVisibilityId = null;
  reduceMotionMQ?.addEventListener('change', () => {
    if (engineOn) engine.setReducedMotion(prefersReducedMotion());
    if (!prefersReducedMotion() || !visibilityMotion) return;
    visibilityMotion.cancel();
    visibilityMotion = null;
    if (hidingVisibilityId !== null) peanutAPI.confirmPetHidden(hidingVisibilityId);
  });
  let petVisible = true;
  let glowKeyTimes = [];
  let glowFade;
  let lastDemoPointerAt = 0;
  let lastActivityAt = 0;
  let activeSince = 0;
  let noticeTimer;
  const checkedPeriods = new Map();
  const finishedNotices = new Map();

  function updateTypingGlow(now) {
    glowKeyTimes = glowKeyTimes.filter((time) => now - time < 10000 && now >= time);
    glowKeyTimes.push(now);
    if (glowKeyTimes.length < 35) return;
    typingGlow.classList.add('lit');
    clearTimeout(glowFade);
    glowFade = setTimeout(() => typingGlow.classList.remove('lit'), 900);
  }

  function bouncePet() {
    if (prefersReducedMotion()) return;
    petWrap.classList.remove('pat-bounce');
    void petWrap.offsetWidth;
    petWrap.classList.add('pat-bounce');
  }

  function playPetScene(frame, line, hold, chime) {
    petSceneUntil = Date.now() + hold;
    const animation = beginSeq();
    showFrame(frame);
    showPetToast(line, { durationMs: 3300 });
    if (chime) playHappyChime(chime, 0.025);
    after(hold, () => showFrame('idle'), animation);
  }

  function dropTreat() {
    if (treatFlight || !petVisible) return;
    const landed = () => {
      treat.setAttribute('hidden', '');
      treatFlight = null;
      setRigTarget(0, 0);
      if (prefersReducedMotion()) {
        playPetScene('happy', '啊呜！这块好吃。', 1400, [659.25, 880, 1046.5]);
        return;
      }
      showPetToast('啊呜！这块好吃。', { durationMs: 2400 });
      playHappyChime([659.25, 880, 1046.5], 0.025);
      playFrames([...extraBeats('treat', 125), ['treat-lick', 165], ['happy', 680]], { lockGaze: true });
      bouncePet();
    };
    if (prefersReducedMotion()) {
      landed();
      return;
    }
    const animation = beginSeq();
    clearTimeout(mouseTimer);
    mouseModeUntil = 0;
    pet.classList.remove('mouse-mode');
    petUnder.classList.remove('mouse-mode');
    showFrame('look-up-start');
    after(88, () => showFrame('look-up-mid'), animation);
    after(180, () => showFrame('treat-track'), animation);
    after(496, () => showFrame('treat-catch'), animation);
    setRigTarget(-0.30, -0.75);
    treat.removeAttribute('hidden');
    const flight = treat.animate([
      { transform: 'translate(-66px, -222px) rotate(-40deg)', opacity: 0 },
      { transform: 'translate(-39px, -169px) rotate(-20deg)', opacity: 1, offset: 0.28 },
      { transform: 'translate(-14px, -85px) rotate(9deg)', opacity: 1, offset: 0.63 },
      { transform: 'translate(0, 0) rotate(24deg)', opacity: 1 },
    ], { duration: 590, easing: 'cubic-bezier(.35,.1,.65,.8)' });
    treatFlight = flight;
    setTimeout(() => {
      if (treatFlight === flight) setRigTarget(-0.08, -0.22);
    }, 290);
    flight.finished.then(() => {
      if (treatFlight === flight) landed();
    }, () => {});
  }

  function animatePetVisibility({ visible, id }) {
    const previousOffset = visibilityMotion ? getComputedStyle(stage).transform : null;
    const previousOpacity = visibilityMotion ? getComputedStyle(stage).opacity : null;
    visibilityMotion?.cancel();
    visibilityMotion = null;
    petVisible = visible;
    hidingVisibilityId = visible ? null : id;
    if (!visible) {
      clearTimeout(noticeTimer);
      clearTimeout(glowFade);
      clearTimeout(mouseTimer);
      glowKeyTimes = [];
      typingGlow.classList.remove('lit');
      finishedNotices.clear();
      activeSince = 0;
      lastActivityAt = 0;
      treatFlight?.cancel();
      treatFlight = null;
      treat.setAttribute('hidden', '');
      petSceneUntil = 0;
      gazeLockUntil = 0;
      beginSeq();
      setRigTarget(0, 0);
      pet.classList.remove('mouse-mode');
      petUnder.classList.remove('mouse-mode');
      mouseModeUntil = 0;
      showFrame('idle');
      hidePetToast();
    }
    if (prefersReducedMotion()) {
      if (!visible) peanutAPI.confirmPetHidden(id);
      return;
    }
    const home = { transform: 'translateY(0)', opacity: 1 };
    const away = { transform: 'translateY(24px)', opacity: 0 };
    const start = previousOffset ? { transform: previousOffset, opacity: previousOpacity } : (visible ? away : home);
    const motion = stage.animate([start, visible ? home : away], {
      duration: visible ? 200 : 140,
      easing: getComputedStyle(stage).getPropertyValue('--motion-ease').trim(),
      fill: visible ? 'none' : 'forwards',
    });
    visibilityMotion = motion;
    motion.finished.then(() => {
      if (visibilityMotion !== motion) return;
      if (visible) visibilityMotion = null;
      else peanutAPI.confirmPetHidden(id);
    }, () => {});
  }

  function noteActivity() {
    const now = Date.now();
    if (now - lastActivityAt > 30000 || !activeSince) activeSince = now;
    lastActivityAt = now;
    if (settings.petClock !== false || finishedNotices.size) scheduleNotice();
  }

  function scheduleNotice(delay = 1350) {
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(showNextNotice, delay);
  }

  const CLOCK_SCENES = {
    morning: ['happy', '早呀！花生陪你开工。', 1600],
    lunch: ['lick-nose', '午饭时间到了，吃口热乎的吧。', 1300],
    dinner: ['lick-nose', '晚饭时间到了，先去吃饭吧。', 1300],
    late: ['yawn', '哈欠……夜深啦，早点休息。', 1500, [392, 293.66]],
  };

  async function showNextNotice() {
    if (!petVisible || document.hidden || settings.paused) return;
    const now = Date.now();
    if (now - lastActivityAt < 1300 || treatFlight || now < petSceneUntil || petToastTimer) {
      scheduleNotice();
      return;
    }
    const period = settings.petClock !== false ? clockPeriod(now) : null;
    const day = dayKey(now);
    const recentlyActive = lastActivityAt && now - lastActivityAt < 20000;
    const sustained = lastActivityAt - activeSince >= 60000;
    if (window.peanutAPI && period && recentlyActive && (period === 'morning' || sustained)
      && checkedPeriods.get(period) !== day) {
      checkedPeriods.set(period, day);
      const claimed = await peanutAPI.claimClockReminder(period);
      if (claimed && petVisible && settings.petClock !== false && !settings.paused
        && Date.now() - lastActivityAt >= 1300 && !treatFlight) {
        playPetScene(...CLOCK_SCENES[period]);
        if (finishedNotices.size) scheduleNotice(3400);
        return;
      }
    }
    for (const [name, expiry] of finishedNotices) {
      finishedNotices.delete(name);
      if (expiry < now || settings.aiSentinel === false) continue;
      playPetScene('surprised', window.petText('{name} 好像忙完啦，去看一眼？').replace('{name}',()=>name), 1400, [587.3, 783.99]);
      if (finishedNotices.size) scheduleNotice(3400);
      break;
    }
  }

  function stopFileHold() {
    clearInterval(holdingBlinkTimer);
    holdingBlinkTimer = null;
    holdingFile = false;
    draggingFile = false;
    petWrap.classList.remove('holding-file');
    petSceneUntil = 0;
    gazeLockUntil = 0;
    beginSeq();
  }

  function holdFile() {
    draggingFile = false;
    holdingFile = true;
    petWrap.classList.add('holding-file');
    clearTimeout(mouseTimer);
    setRigTarget(0, 0);
    beginSeq();
    showFrame('treat-catch');
    mouthFile.className = '';
    mouthCover.classList.remove('hidden');
    clearInterval(holdingBlinkTimer);
    if (!prefersReducedMotion()) {
      holdingBlinkTimer = setInterval(() => {
        if (!holdingFile) return;
        showFrame('extra-blink-4');
        setTimeout(() => { if (holdingFile) showFrame('treat-catch'); }, 150);
      }, 4500);
    }
  }

  function releaseFile() {
    if (!holdingFile && !draggingFile) return;
    stopFileHold();
    mouthCover.classList.add('hidden');
    mouthFile.className = 'returning';
    showFrame('look-up');
    setTimeout(() => { if (!holdingFile) mouthFile.className = 'hidden'; }, 430);
    setTimeout(() => { if (!holdingFile && idleNow()) showFrame('idle'); }, 450);
  }

  function eatFile(result) {
    stopFileHold();
    mouthCover.classList.add('hidden');
    mouthFile.className = 'eating';
    setTimeout(() => { if (!holdingFile) mouthFile.className = 'hidden'; }, 360);
    const count = result.names.length;
    const name = count === 1 ? result.names[0].replace(/\.[^.]+$/, '').slice(0, 20) : '';
    const line = count === 1 ? window.petText('这个「{name}」太难吃啦！').replace('{name}',()=>name) : window.petText('一口气吃了 {n} 个，嗝～').replace('{n}',count);
    const message = result.failed.length ? window.petText('吃掉 {n} 个，还有 {failed} 个没放进去。').replace('{n}',count).replace('{failed}',result.failed.length) : line;
    showPetToast(message, { durationMs: 6000 });
    playHappyChime([587.3, 783.99], 0.025);
    if (prefersReducedMotion()) {
      playPetScene('happy', message, 1200);
    } else {
      playFrames([['treat-close', 160], ['treat-chew', 180], ['treat-close', 130],
        ['treat-chew', 180], ['treat-lick', 220], ['happy', 680]], { lockGaze: true });
    }
  }

  function isFileDrag(event) {
    return Array.from(event.dataTransfer?.types || []).includes('Files');
  }

  stage.addEventListener('dragover', (event) => {
    if (walkAway || !isFileDrag(event) || holdingFile || settings.trashDropEnabled === false) return;
    const bounds = petWrap.getBoundingClientRect();
    if (event.clientX < bounds.left + bounds.width * .16 || event.clientX > bounds.right - bounds.width * .16
      || event.clientY < bounds.top || event.clientY > bounds.bottom) {
      if (draggingFile) releaseFile();
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setRigTarget((event.clientX - bounds.left) / bounds.width * 2 - 1,
      (event.clientY - bounds.top) / bounds.height * 2 - 1);
    if (!draggingFile) {
      draggingFile = true;
      beginSeq();
      showFrame('treat-catch');
    }
  });
  stage.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget || !stage.contains(event.relatedTarget)) releaseFile();
  });
  stage.addEventListener('drop', (event) => {
    if (walkAway) return;
    if (!isFileDrag(event)) return;
    if (settings.trashDropEnabled === false) { event.preventDefault(); event.stopPropagation(); return; }
    if (!draggingFile) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const bounds = petWrap.getBoundingClientRect();
    if (event.clientX < bounds.left + bounds.width * .16 || event.clientX > bounds.right - bounds.width * .16
      || event.clientY < bounds.top || event.clientY > bounds.bottom) {
      event.preventDefault();
      event.stopPropagation();
      releaseFile();
      return;
    }
    event.preventDefault();
    draggingFile = false;
  });
  window.addEventListener('peanut-trash-rejected', () => {
    draggingFile = true;
    releaseFile();
    showPetToast('这些文件暂时接不住，请再试一次。');
  });

  function triggerHeadPat() {
    if (walkAway || holdingFile || draggingFile) return;
    window.peanutAPI?.recordPat();
    if (treatFlight) return;
    clearTimeout(mouseTimer);
    mouseModeUntil = 0;
    pet.classList.remove('mouse-mode');
    petUnder.classList.remove('mouse-mode');
    setRigTarget(0, 0);
    if (engineOn) engine.pat();
    const line = PET_LINES[Math.floor(Math.random() * PET_LINES.length)];
    if (prefersReducedMotion()) {
      playPetScene('happy', line, 1300);
      playHappyChime();
      return;
    }
    playHappyChime();
    showPetToast(line, { durationMs: 2600 });
    playFrames([...extraBeats('pat', 145), ['pat-soft', 350], ['pat-release', 220]], { lockGaze: true });
  }
  const petHeadPat = document.getElementById('pet-head-pat');
  if (petHeadPat) {
    petHeadPat.addEventListener('click', triggerHeadPat);
  }
  stage.addEventListener('click', (e) => {
    if (!quotaRings.inert && !e.target.closest('#quota-toggle, #quota-rings, #quota-card')) {
      expandQuota(false);
      renderQuotaUI();
    }
  });
  stage.addEventListener('dblclick', (e) => {
    if (e.target.closest('#quota-toggle, #quota-rings, #quota-card, #net-dot, #net-bubble, #permission-banner, #pet-toast')) return;
    triggerHeadPat();
  });

  // ---------- 久坐喝水 / 休息提醒（连续活跃 45 分钟，无 5 分钟间歇） ----------
  let activeStreakStart = null;
  let lastBreakRemindedAt = 0;
  setInterval(() => {
    if (settings.breakReminder === false || settings.paused || !petVisible) {
      activeStreakStart = null;
      return;
    }
    const now = Date.now();
    const idleMs = now - lastInputAt;
    if (idleMs >= 5 * 60 * 1000) {
      // 休息超过 5 分钟，重置专注计时
      activeStreakStart = null;
      return;
    }
    if (idleMs <= 60 * 1000 && !activeStreakStart) {
      activeStreakStart = lastInputAt;
    }
    if (!treatFlight && activeStreakStart && (now - activeStreakStart >= 45 * 60 * 1000) && (now - lastBreakRemindedAt >= 45 * 60 * 1000)) {
      lastBreakRemindedAt = now;
      activeStreakStart = now;
      const s = beginSeq();
      showFrame('yawn');
      showPetToast('连续敲了 45 分钟啦，喝口水歇 3 分钟吧 💧', { durationMs: 9000 });
      after(1200, () => showFrame('sleepy'), s);
      after(3600, () => { if (idleNow()) showFrame('idle'); }, s);
    }
  }, 30000);

  // ---------- 透明区域智能鼠标穿透 ----------
  // 鼠标在顶部控件、卡片、或花生与控制台视觉区域内时响应交互/拖拽；
  // 滑到四周透明空白处时穿透给底层窗口，完全不挡后面软件操作。
  let lastIgnoreState = null;
  let pointerDownInside = false;
  if (window.peanutAPI?.onResetMouseHitTest) {
    peanutAPI.onResetMouseHitTest(() => { lastIgnoreState = null; });
  }
  function setIgnoreMouse(ignore) {
    if (!window.peanutAPI || !peanutAPI.setIgnoreMouse) return;
    const next = settings.clickThrough === false ? false : !!ignore;
    if (next === lastIgnoreState) return;
    lastIgnoreState = next;
    peanutAPI.setIgnoreMouse(next);
  }
  function isPointOverInteractiveArea(x, y) {
    // 1. 先检查所有可见的 UI 控件与弹窗（座位空时摸头区不算）
    const interactiveSelectors = ['#quota-toggle', '#net-dot', '#quota-rings', '#quota-card', '#pet-toast', '#net-bubble', '#permission-banner', '.resize-handle'];
    if (!walkAway) interactiveSelectors.push('#pet-head-pat');
    for (const sel of interactiveSelectors) {
      const els = document.querySelectorAll(sel);
      for (const el of els) {
        if (!el || el.classList.contains('hidden')) continue;
        if (sel === '#permission-banner' && !el.classList.contains('show')) continue;
        if (window.getComputedStyle(el).pointerEvents === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) {
          return true;
        }
      }
    }
    // 2. 控制台是整块图片，用矩形；花生本体按当前帧的 alpha 掩码逐点判定。
    //    掩码还没生成时退回旧的紧凑矩形，保证启动头几百毫秒不出错。
    const s = window.peanutAPI ? (settings.size || 1) : 1;
    const w = window.innerWidth / s;
    const h = window.innerHeight / s;
    const lx = x / s;
    const ly = y / s;
    const inConsole = (lx >= w * 0.05 && lx <= w * 0.95 && ly >= h * 0.66 && ly <= h * 0.98);
    if (inConsole) return true;
    if (walkAway) return false; // 座位空：狗的位置一律穿透到后面
    const mask = getFrameMask(currentFrameName);
    if (!mask) {
      return (lx >= w * 0.16 && lx <= w * 0.84 && ly >= h * 0.16 && ly <= h * 0.96);
    }
    const layout = {
      winW: w,
      wrapTop: DOG_LAYOUT.top,
      wrapHeight: DOG_LAYOUT.height,
      frameW: FRAME_W,
      frameH: FRAME_H,
      maxImageWidth: w,
    };
    if (engineOn && PET_HIT) {
      // 骨架引擎：头会跟着视线平移、拖窗时身体会上下晃，命中前按当前位移反向补偿。
      const p = HIT.layoutToFrame(lx, ly, layout);
      return PET_HIT.sampleWithShift(mask, p.fx, p.fy, FRAME_W, FRAME_H, engine.headShift());
    }
    return HIT.isOverDog(mask, lx, ly, layout);
  }
  window.addEventListener('mousedown', () => { pointerDownInside = true; setIgnoreMouse(false); });
  window.addEventListener('mouseup', () => { pointerDownInside = false; });
  window.addEventListener('mousemove', (e) => {
    if (pointerDownInside || settings.clickThrough === false) {
      setIgnoreMouse(false);
      return;
    }
    setIgnoreMouse(!isPointOverInteractiveArea(e.clientX, e.clientY));
  });
  window.addEventListener('mouseleave', () => {
    if (!pointerDownInside) setIgnoreMouse(true);
  });

  // ---------- 四个角直接拖角缩放 + ⌘滚轮/双指捏合缩放 ----------
  const resizeHandles = document.querySelectorAll('.resize-handle');
  if (resizeHandles.length && window.peanutAPI && peanutAPI.resizePetLive) {
    const CORNER_CFG = {
      nw: { anchor: 'bottom-right', sx: -1, sy: -1 },
      ne: { anchor: 'bottom-left', sx: 1, sy: -1 },
      sw: { anchor: 'top-right', sx: -1, sy: 1 },
      se: { anchor: 'top-left', sx: 1, sy: 1 },
    };
    let activeHandle = null;
    let activeCfg = null;
    let startX = 0;
    let startY = 0;
    let startSize = 1;
    let latestDragSize = 1;
    let lastResizeSent = 0;

    resizeHandles.forEach((handle) => {
      handle.addEventListener('mousedown', (e) => {
        const corner = handle.getAttribute('data-corner') || 'se';
        activeCfg = CORNER_CFG[corner] || CORNER_CFG.se;
        activeHandle = handle;
        e.preventDefault();
        e.stopPropagation();
        pointerDownInside = true;
        setIgnoreMouse(false);
        startX = e.screenX;
        startY = e.screenY;
        startSize = Number(settings.size) || 1;
        latestDragSize = startSize;
        handle.classList.add('dragging');
      });
    });

    window.addEventListener('mousemove', (e) => {
      if (!activeHandle || !activeCfg) return;
      const now = Date.now();
      if (now - lastResizeSent < 16) return;
      lastResizeSent = now;
      const dx = (e.screenX - startX) * activeCfg.sx;
      const dy = (e.screenY - startY) * activeCfg.sy;
      const delta = (dx / 460 + dy / 560) * 0.5;
      const next = Math.round(Math.min(1.5, Math.max(0.3, startSize + delta)) * 100) / 100;
      if (Math.abs(next - latestDragSize) >= 0.01) {
        latestDragSize = next;
        peanutAPI.resizePetLive(next, activeCfg.anchor);
      }
    });

    window.addEventListener('mouseup', () => {
      if (!activeHandle) return;
      activeHandle.classList.remove('dragging');
      activeHandle = null;
      activeCfg = null;
      pointerDownInside = false;
      peanutAPI.setSettings({ size: latestDragSize });
    });
  }

  let wheelResizeTimer = null;
  window.addEventListener('wheel', (e) => {
    if (!(e.metaKey || e.ctrlKey) || !window.peanutAPI || !peanutAPI.resizePetLive) return;
    e.preventDefault();
    const cur = Number(settings.size) || 1;
    const step = e.deltaY < 0 ? 0.04 : -0.04;
    const next = Math.round(Math.min(1.5, Math.max(0.3, cur + step)) * 100) / 100;
    if (Math.abs(next - cur) < 0.005) return;
    settings.size = next;
    peanutAPI.resizePetLive(next, 'bottom-right');
    if (wheelResizeTimer) clearTimeout(wheelResizeTimer);
    wheelResizeTimer = setTimeout(() => {
      peanutAPI.setSettings({ size: settings.size });
    }, 180);
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !quotaRings.inert) {
      expandQuota(false);
      quotaToggle.focus();
      renderQuotaUI();
      return;
    }
    if (!(e.metaKey || e.ctrlKey) || !window.peanutAPI) return;
    if (e.key === '=' || e.key === '+') { e.preventDefault(); peanutAPI.stepSize(0.1); }
    else if (e.key === '-') { e.preventDefault(); peanutAPI.stepSize(-0.1); }
    else if (e.key === '0') { e.preventDefault(); peanutAPI.setSettings({ size: 1.0 }); }
  });
  document.getElementById('btn-open-monitoring').addEventListener('click', () => {
    if (window.peanutAPI) peanutAPI.openInputMonitoring();
  });
  document.getElementById('btn-recheck').addEventListener('click', () => {
    // 授权后再点一次：主进程重新启动监听，成功了提示条自己消失，不用退出重开。
    if (window.peanutAPI) peanutAPI.recheckHook();
  });

  window.addEventListener('pet-language', () => { updateNetDot(); updateStatusChip(); renderQuotaUI(); });
  // 探针钩子（仅供 xvfb 下的自动化验证用，不影响界面与行为）：
  // 外部可通过它直接喂输入事件、读当前帧与状态。
  window.__peanutProbe = {
    handleInput,
    getState: () => ({
      dog: currentDog,
      frame: currentFrameName,
      src: pet.getAttribute('src'),
      paused: settings.paused,
      demoMode,
      consoleStyle: settings.consoleStyle,
      consoleSrc: consoleImg.getAttribute('src'),
      consoleWidth: consoleImg.style.width,
      consoleBottom: consoleImg.style.bottom,
    }),
    tiltFor: tiltFrameForRelX,
    hitTest: (x, y) => isPointOverInteractiveArea(x, y),
    masksReady: () => new Set([...frameMasks.keys(), ...Object.keys(PREBUILT_MASKS)]).size,
    maskMissing: () => Object.keys(DOG_FRAMES).filter((n) => !hasFrameMask(n)),
    maskFor: (name) => hasFrameMask(name || currentFrameName),
    frameCacheStats: () => ({
      size: frameLoader.size,
      limit: frameLoader.limit,
      evictions: frameLoader.evictions,
      inFlight: frameLoader.inFlightSize,
      keys: frameLoader.keys(),
      core: frameLoader.coreFrames(),
    }),
    crossfade: () => ({
      underVisible: !!(petUnder && petUnder.classList.contains('visible')),
      underSrc: petUnder ? petUnder.getAttribute('src') : null,
      petSrc: pet.getAttribute('src'),
      petOpacity: getComputedStyle(pet).opacity,
    }),
    rig: () => ({
      x: rigX.x, v: rigX.v, target: rigX.target,
      y: rigY.x,
      transform: petRig ? petRig.style.transform : '',
    }),
    engineOn: () => engineOn,
    freezeIdle: (on) => { idleFreeze = !!on; return 'ok'; },
    walkSeat: () => ({ away: walkAway, wrapOpacity: petWrap.style.opacity }),
    engineReady: () => !!(engine && engine.isReady()),
    engineStats: () => (engineOn && engine ? engine.stats() : null),
    engineResetPerf: () => { if (engineOn) engine.resetPerf(); return 'ok'; },
    engineSetGaze: (x, y) => { setRigTarget(x, y); return engineOn ? engine.stats() : null; },
    engineHeadShift: () => (engineOn && engine ? engine.headShift() : null),
    engineWindowMove: (dx, dy) => { handleInput({ type: 'window-move', dx, dy }); return engineOn ? engine.stats() : null; },
    enginePressKey: (side) => { if (engineOn) engine.pressKey(side); return engineOn ? engine.stats() : null; },
    engineBlink: () => { if (engineOn) engine.blink(); return engineOn ? engine.stats() : null; },
    engineFrame: (name, fadeMs) => { showFrame(name); return engineOn ? engine.stats() : null; },
    engineFrameNames: () => (engine ? engine.frameNames() : []),
    engineDebug: () => (engine && engine.debug ? engine.debug() : null),
    engineRecovery: () => ({ contextLost: engineContextLost, recoveries: engineRecoveries, images: frameLoader.size }),
    behaviorState: () => behaviorState(),
    behaviorPick: (seed) => (BEHAVIOR
      ? BEHAVIOR.pickAction(behaviorState(), seed === undefined ? undefined : BEHAVIOR.seededRng(seed))
      : null),
    behaviorPlay: (id) => { const fn = BEHAVIOR_ACTIONS[id]; if (fn) fn(); return !!fn; },
    behaviorActions: () => Object.keys(BEHAVIOR_ACTIONS),
    windowMove: (dx, dy) => { handleInput({ type: 'window-move', dx, dy }); return 'ok'; },
    playIdleAction: (action) => {
      if (treatFlight || prefersReducedMotion()) return;
      if (action === 'nap') playFrames(NAP_BEATS);
      else if (action === 'up' || action === 'down') playLook(action);
    },
    netState: () => ({
      online: netOnline,
      asked: netEpisodeAsked,
      running: netRepairRunning,
      platform: currentPlatform,
      bubbleHidden: netBubble.classList.contains('hidden'),
      bubbleText: netBubble.textContent,
      dotOff: netDot.classList.contains('off'),
    }),
    simulateOffline: () => { window.dispatchEvent(new Event('offline')); return 'ok'; },
    simulateOnline: () => { window.dispatchEvent(new Event('online')); return 'ok'; },
    clickNetDot: () => { netDot.click(); return 'ok'; },
    clickNetButton: (id) => {
      const btn = document.getElementById(id);
      if (!btn) return 'no-button';
      btn.click();
      return 'ok';
    },
    setConsoleStyle: (id) => {
      applyIncomingSettings({ consoleStyle: id });
      return consoleImg.getAttribute('src');
    },
  };

  window.addEventListener('resize', () => { if (engineOn) engine.resize(); });

  preloadFrames();
  scheduleBlink();
  scheduleBehavior();
})();
