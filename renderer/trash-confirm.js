'use strict';

const names = document.getElementById('trash-names');
const question = document.getElementById('trash-question');
const confirmButton = document.getElementById('trash-confirm');
const cancelButton = document.getElementById('trash-cancel');
let working = false;

async function loadFiles() {
  const pending = await window.peanutAPI.getTrashPending();
  if (!pending || !pending.length) {
    window.close();
    return;
  }
  question.textContent = pending.length === 1
    ? '要把这个文件扔进废纸篓吗？'
    : `要把这 ${pending.length} 个文件扔进废纸篓吗？`;
  for (const name of pending) {
    const item = document.createElement('li');
    item.textContent = name;
    item.title = name;
    names.appendChild(item);
  }
  cancelButton.focus();
}

cancelButton.addEventListener('click', () => window.peanutAPI.cancelTrash());
confirmButton.addEventListener('click', async () => {
  if (working) return;
  working = true;
  confirmButton.disabled = true;
  cancelButton.disabled = true;
  confirmButton.textContent = '正在放入…';
  await window.peanutAPI.confirmTrash();
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !working) window.peanutAPI.cancelTrash();
});
loadFiles();
