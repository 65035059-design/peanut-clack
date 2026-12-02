'use strict';
const api = window.peanutAPI;
const cardEl = document.getElementById('card');
const contentEl = document.getElementById('card-content');
const cutoutEl = document.getElementById('cutout');
const toolbarEl = document.getElementById('toolbar');
const langEl = document.getElementById('lang');
const compareToggle = document.getElementById('compare-toggle');
const copyBtn = document.getElementById('copy');

let currentText = '';
let currentMode = 'compare';
let copyTimer = null;

function applyBox(el, box) {
  el.style.left = box.left + 'px';
  el.style.top = box.top + 'px';
  el.style.width = box.width + 'px';
  el.style.height = box.height + 'px';
}

function renderBlocks(data) {
  contentEl.innerHTML = '';
  if (data.error) {
    contentEl.className = 'flow';
    const d = document.createElement('div');
    d.className = 'err-text';
    d.textContent = data.error;
    contentEl.appendChild(d);
    return;
  }
  if (!data.translated) {
    contentEl.className = 'flow';
    contentEl.innerHTML = '<div class="loading-wrap"><span class="dot"></span><span>花生正在翻译…</span></div>';
    return;
  }
  const blocks = Array.isArray(data.blocks) ? data.blocks.filter(b => b && b.translated) : [];
  const cardW = data.layout?.cardBox?.width || 280;
  const cardH = data.layout?.cardBox?.height || 140;

  const needsReadableFlow = blocks.length > 40 || (data.layout?.sourceHeight || 0) > cardH * 1.4;
  if (blocks.length >= 1 && !needsReadableFlow) {
    contentEl.className = 'positioned';
    const placed = [];

    for (const b of blocks) {
      const leftPx = Math.max(4, Math.min(cardW - 28, Math.round(b.x * cardW)));
      let topPx = Math.max(2, Math.round(b.y * cardH));
      const rawW = Math.round(b.w * cardW);
      // Keep the block's real column width (with tiny breathing room) so side-by-side columns never collide
      const widthPx = Math.max(28, Math.min(cardW - leftPx - 4, rawW + 10));
      const availH = Math.max(16, Math.round(b.h * cardH));

      // Only nudge downward if an earlier block actually overlaps horizontally AND vertically
      for (const prev of placed) {
        const xOverlap = Math.min(prev.left + prev.width, leftPx + widthPx) - Math.max(prev.left, leftPx);
        if (xOverlap > 4 && topPx < prev.bottom + 2 && topPx + availH > prev.top) {
          topPx = prev.bottom + 2;
        }
      }

      const p = document.createElement('p');
      p.className = 'block-abs';
      p.style.left = leftPx + 'px';
      p.style.top = topPx + 'px';
      p.style.width = widthPx + 'px';
      p.textContent = b.translated;

      // Auto-fit font size smoothly so each translated block stays inside its exact original slot
      let fontSize = Math.min(16, Math.max(11, Math.round(availH * 0.68)));
      p.style.fontSize = fontSize + 'px';
      p.style.lineHeight = '1.32';
      contentEl.appendChild(p);

      while (fontSize > 10.5 && p.offsetHeight > availH + 6) {
        fontSize -= 0.5;
        p.style.fontSize = fontSize + 'px';
      }

      placed.push({ left: leftPx, top: topPx, width: widthPx, bottom: topPx + p.offsetHeight });
    }
    return;
  }

  contentEl.className = 'flow';
  const p = document.createElement('p');
  p.className = 'block-flow';
  p.textContent = data.translated;
  contentEl.appendChild(p);
}

api.onTranslationResult(data => {
  currentMode = data.mode === 'cover' ? 'cover' : 'compare';
  currentText = data.translated || '';
  compareToggle.classList.toggle('on', currentMode === 'compare');
  compareToggle.setAttribute('aria-pressed', String(currentMode === 'compare'));
  copyBtn.disabled = !currentText;
  if (data.direction) langEl.textContent = data.direction;

  if (data.layout) {
    applyBox(cardEl, data.layout.cardBox);
    if (data.layout.cutoutBox) {
      applyBox(cutoutEl, data.layout.cutoutBox);
      cutoutEl.classList.add('show');
    } else {
      cutoutEl.classList.remove('show');
    }
    toolbarEl.style.left = data.layout.toolbarBox.left + 'px';
    toolbarEl.style.top = data.layout.toolbarBox.top + 'px';
  }
  renderBlocks(data);
});

compareToggle.addEventListener('click', () => {
  const next = currentMode === 'compare' ? 'cover' : 'compare';
  api.translationResultMode(next);
});

copyBtn.addEventListener('click', () => {
  if (!currentText) return;
  api.translationResultCopy(currentText);
  copyBtn.textContent = '已复制';
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { copyBtn.textContent = '复制'; }, 1400);
});

document.getElementById('detail').addEventListener('click', () => api.translationResultDetail());
document.getElementById('close').addEventListener('click', () => window.close());
window.addEventListener('keydown', e => { if (e.key === 'Escape') window.close(); });
