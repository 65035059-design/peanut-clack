'use strict';

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat('zh-CN');
const format = (value, unit) => `${number.format(value)} ${unit}`;

async function renderReceipt() {
  try {
    const day = await window.peanutAPI.getReceipt();
    $('receipt-day').dateTime = day.day;
    $('receipt-day').textContent = day.day;
    $('receipt-keys').textContent = format(day.keys, '次');
    $('receipt-peak').textContent = format(day.peakCpm, '键/分钟');
    $('receipt-active').textContent = format(day.activeMinutes, '分钟');
    $('receipt-pats').textContent = format(day.pats, '次');
    $('receipt-treats').textContent = format(day.treats, '块');
    const line = day.keys >= 1000 ? '今天的键盘很忙，花生的尾巴也是。'
      : day.pats > 0 ? '摸头收到，陪班服务继续。'
        : '今天的座位，花生帮你留着。';
    $('receipt-line').textContent = `花生说：${line}`;
  } catch {
    $('receipt-line').textContent = '小票暂时读不到，请关上再试一次。';
  }
}

$('receipt-close').addEventListener('click', () => window.close());
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.close();
});
renderReceipt();
setInterval(renderReceipt, 2000);
