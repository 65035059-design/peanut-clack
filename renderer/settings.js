// Peanut Clack 设置页逻辑。
// 所有控件改动立即生效（改完即调 setSettings），没有「保存」按钮，
// 关窗口也不会丢改动；设置窗口收到的外部变更仍实时回显。
(function () {
  'use strict';

  let settings = {
    size: 1.0, showKeyNames: true, showQuota: true,
    clickThrough: true, trashDropEnabled: true, breakReminder: true, autoLaunch: false,
    typingSound: true, typingSoundPack: 'synth', privacyMode: false, paused: false,
    consoleStyle: 'spaceship',
    hiddenProviders: [],
    pinnedProviders: [],
    askNetRepair: true,
  };
  let platform = 'darwin';
  let styleCardsBuilt = false;
  let soundCardsBuilt = false;
  let discoveredAI = [];
  let radarRenderKey = '';
  let previewAudioCtx = null;

  function getPreviewCtx() {
    if (!previewAudioCtx) {
      try { previewAudioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
    }
    if (previewAudioCtx && previewAudioCtx.state === 'suspended') previewAudioCtx.resume();
    return previewAudioCtx;
  }
  const soundPlayer = window.PEANUT_SOUNDS
    ? window.PEANUT_SOUNDS.createPlayer(getPreviewCtx, '../assets/sounds/')
    : null;

  function syncSoundGrid() {
    const grid = $('sound-grid');
    if (!grid || !window.PEANUT_SOUNDS) return;
    const list = window.PEANUT_SOUNDS.SOUND_PACKS || [];
    if (!soundCardsBuilt) {
      grid.innerHTML = '';
      list.forEach((p) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sound-card';
        btn.dataset.packId = p.id;
        btn.innerHTML = `<span class="sound-card-name">${p.name}</span><span class="sound-card-desc">${p.desc}</span>`;
        btn.addEventListener('click', () => {
          apply({ typingSoundPack: p.id, typingSound: true });
          if (soundPlayer) soundPlayer.preview(p.id);
        });
        grid.appendChild(btn);
      });
      soundCardsBuilt = true;
    }
    const curPack = settings.typingSoundPack || 'synth';
    grid.classList.toggle('is-disabled', !settings.typingSound);
    grid.querySelectorAll('.sound-card').forEach((card) => {
      const sel = card.dataset.packId === curPack;
      card.classList.toggle('selected', sel);
      card.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });
  }

  const $ = (id) => document.getElementById(id);

  function renderRadarList() {
    const box = $('ai-radar-list');
    if (!box) return;
    const renderKey = JSON.stringify([settings.showQuota !== false, discoveredAI]);
    if (renderKey === radarRenderKey) return;
    radarRenderKey = renderKey;
    if (!discoveredAI.length) {
      box.innerHTML = '<div class="radar-empty">暂未在本机发现已安装的 AI 工具日志或额度库。</div>';
      return;
    }
    const quotaEnabled = settings.showQuota !== false;
    box.innerHTML = '';
    discoveredAI.forEach((item) => {
      const row = document.createElement('label');
      row.className = 'switch-row' + (quotaEnabled ? '' : ' is-disabled');
      const textWrap = document.createElement('div');
      textWrap.className = 'row-text';
      const title = document.createElement('span');
      title.className = 'row-title';
      title.textContent = item.name;
      const sub = document.createElement('small');
      const inactiveNote = !item.activeRecently ? ' · 近7天无用量' : '';
      sub.textContent = `${item.source}${inactiveNote}`;
      textWrap.appendChild(title);
      textWrap.appendChild(sub);

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'ios-switch';
      input.checked = !!item.enabled;
      input.disabled = !quotaEnabled;
      input.addEventListener('change', () => toggleRadarItem(item.id, input.checked));

      row.appendChild(textWrap);
      row.appendChild(input);
      box.appendChild(row);
    });
  }

  function toggleRadarItem(id, checked) {
    const hidden = new Set(Array.isArray(settings.hiddenProviders) ? settings.hiddenProviders : []);
    const pinned = new Set(Array.isArray(settings.pinnedProviders) ? settings.pinnedProviders : []);
    if (checked) {
      hidden.delete(id);
      pinned.add(id);
    } else {
      hidden.add(id);
      pinned.delete(id);
    }
    discoveredAI = discoveredAI.map((d) => (d.id === id ? { ...d, enabled: checked } : d));
    apply({ hiddenProviders: Array.from(hidden), pinnedProviders: Array.from(pinned) });
  }

  async function refreshRadar(btn) {
    if (!window.peanutAPI || !peanutAPI.getQuotaNow) return;
    if (btn) { btn.disabled = true; btn.textContent = '扫描中…'; }
    try {
      const q = await peanutAPI.getQuotaNow();
      if (q && Array.isArray(q.discovered)) {
        discoveredAI = q.discovered;
        renderRadarList();
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '已更新';
        setTimeout(() => { if (btn.textContent === '已更新') btn.textContent = '重新扫描'; }, 900);
      }
    }
  }

  // 控制台款式网格：只建一次 DOM，切换时只改选中类，避免每次设置改动都闪图。
  function syncStyleGrid() {
    const grid = $('style-grid');
    const list = window.CONSOLE_STYLES || [];
    if (!styleCardsBuilt) {
      grid.innerHTML = '';
      list.forEach((s) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'style-card';
        card.dataset.styleId = s.id;
        const thumb = document.createElement('img');
        thumb.src = '../assets/desk/styles/' + s.file;
        thumb.alt = s.name;
        thumb.draggable = false;
        const label = document.createElement('span');
        label.textContent = s.name;
        card.appendChild(thumb);
        card.appendChild(label);
        card.addEventListener('click', () => apply({ consoleStyle: s.id }));
        grid.appendChild(card);
      });
      styleCardsBuilt = true;
    }
    grid.querySelectorAll('.style-card').forEach((card) => {
      const selected = card.dataset.styleId === settings.consoleStyle;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  function render() {
    const privacy = !!settings.privacyMode;
    $('opt-keynames').checked = !!settings.showKeyNames;
    $('opt-keynames').disabled = privacy;
    const rowKeynames = $('row-keynames');
    if (rowKeynames) rowKeynames.classList.toggle('is-disabled', privacy);
    const keynamesDesc = $('keynames-desc');
    if (keynamesDesc) {
      keynamesDesc.textContent = privacy
        ? '隐私模式已开启，键名气泡暂时隐藏'
        : '敲键时在爪子上方浮出键名气泡';
    }

    $('opt-quota').checked = settings.showQuota !== false;
    $('opt-clickthrough').checked = settings.clickThrough !== false;
    $('opt-trash-drop').checked = settings.trashDropEnabled !== false;
    $('opt-sentinel').checked = settings.aiSentinel !== false;
    $('opt-clock').checked = settings.petClock !== false;
    $('hide-shortcut').textContent = platform === 'darwin' ? '⌘⇧H' : 'Ctrl+Shift+H';
    $('opt-break').checked = settings.breakReminder !== false;
    $('opt-autolaunch').checked = !!settings.autoLaunch;
    $('opt-typing').checked = !!settings.typingSound;
    $('opt-privacy').checked = privacy;
    $('opt-paused').checked = !!settings.paused;
    $('opt-asknet').checked = !!settings.askNetRepair;

    // 修网络只有 Windows 版能用：Mac 上整个网络区不显示。
    $('translation-entry').style.display = platform === 'darwin' ? '' : 'none';
    const showNet = platform === 'win32';
    const netWrap = $('net-section-wrap');
    if (netWrap) netWrap.style.display = showNet ? '' : 'none';

    const sizeVal = Math.round((Number(settings.size) || 1) * 100) / 100;
    $('opt-size').value = String(sizeVal);
    const badge = $('size-label');
    badge.textContent = sizeVal.toFixed(sizeVal * 10 % 1 === 0 ? 1 : 2) + '×';
    badge.classList.toggle('is-default', Math.abs(sizeVal - 1.0) < 0.01);

    syncStyleGrid();
    syncSoundGrid();
    renderRadarList();
  }

  // 改动立即发给主进程；主进程回推的完整设置再回显（外部变更也一样）。
  async function apply(patch) {
    if (!window.peanutAPI) { settings = { ...settings, ...patch }; render(); return; }
    const next = await peanutAPI.setSettings(patch);
    if (next) { settings = { ...settings, ...next }; render(); }
  }

  $('opt-size').addEventListener('input', (e) => {
    const v = Math.round(parseFloat(e.target.value) * 100) / 100;
    settings.size = v;
    $('size-label').textContent = v.toFixed(v * 10 % 1 === 0 ? 1 : 2) + '×';
    $('size-label').classList.toggle('is-default', Math.abs(v - 1.0) < 0.01);
    apply({ size: v });
  });
  $('size-label').addEventListener('click', () => {
    if (Math.abs((settings.size || 1) - 1.0) < 0.01) return;
    apply({ size: 1.0 });
  });

  $('opt-keynames').addEventListener('change', (e) => apply({ showKeyNames: e.target.checked }));
  $('opt-quota').addEventListener('change', (e) => apply({ showQuota: e.target.checked }));
  $('opt-clickthrough').addEventListener('change', (e) => apply({ clickThrough: e.target.checked }));
  $('opt-trash-drop').addEventListener('change', (e) => apply({ trashDropEnabled: e.target.checked }));
  $('opt-sentinel').addEventListener('change', (e) => apply({ aiSentinel: e.target.checked }));
  $('opt-clock').addEventListener('change', (e) => apply({ petClock: e.target.checked }));
  $('btn-translation').addEventListener('click', () => window.peanutAPI?.openTranslation());
  $('btn-receipt').addEventListener('click', () => window.peanutAPI?.openReceipt());
  $('btn-treat').addEventListener('click', () => window.peanutAPI?.feedPet());
  $('btn-hide-toggle').addEventListener('click', () => window.peanutAPI?.togglePet());
  $('opt-break').addEventListener('change', (e) => apply({ breakReminder: e.target.checked }));
  $('opt-autolaunch').addEventListener('change', (e) => apply({ autoLaunch: e.target.checked }));
  $('opt-typing').addEventListener('change', (e) => apply({ typingSound: e.target.checked }));
  $('opt-privacy').addEventListener('change', (e) => apply({ privacyMode: e.target.checked }));
  $('opt-paused').addEventListener('change', (e) => apply({ paused: e.target.checked }));
  $('opt-asknet').addEventListener('change', (e) => apply({ askNetRepair: e.target.checked }));

  $('close-btn').addEventListener('click', () => window.close());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') window.close();
  });

  const btnRescan = $('btn-rescan-ai');
  if (btnRescan) btnRescan.addEventListener('click', () => refreshRadar(btnRescan));

  if (window.peanutAPI) {
    peanutAPI.onPetVisibility((visible) => { $('btn-hide-toggle').textContent = visible ? '收起花生' : '显示花生'; });
    peanutAPI.onSettings((s) => { settings = { ...settings, ...s }; render(); });
    if (peanutAPI.onQuota) {
      peanutAPI.onQuota((q) => {
        if (q && Array.isArray(q.discovered)) {
          discoveredAI = q.discovered;
          renderRadarList();
        }
      });
    }
    peanutAPI.getPlatform().then((p) => { if (p) { platform = p; render(); } });
    peanutAPI.getSettings().then((s) => { if (s) { settings = { ...settings, ...s }; render(); } });
    refreshRadar();
  }
  render();
})();
