'use strict';

(function () {
  function dayKey(now) {
    const date = new Date(now);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }

  function clockPeriod(now) {
    const date = new Date(now);
    const minute = date.getHours() * 60 + date.getMinutes();
    if (minute >= 360 && minute < 660) return 'morning';
    if (minute >= 720 && minute < 750) return 'lunch';
    if (minute >= 1080 && minute < 1110) return 'dinner';
    if (minute >= 1410 || minute < 240) return 'late';
    return null;
  }

  function isLateNight(now) {
    const date = new Date(now);
    const minute = date.getHours() * 60 + date.getMinutes();
    return minute >= 1350 || minute < 240;
  }

  const clock = { dayKey, clockPeriod, isLateNight };
  if (typeof module === 'object') module.exports = clock;
  else window.PEANUT_CLOCK = clock;
})();
