'use strict';

const fs = require('fs');

const { dayKey, clockPeriod } = require('./renderer/pet-clock.js');

function nonnegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function createPetDay(file) {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 首次启动或旧数据无法读取 */ }
  const reminders = saved?.reminders;
  const state = {
    day: saved?.day,
    keys: nonnegativeInteger(saved?.keys),
    peakCpm: nonnegativeInteger(saved?.peakCpm),
    activeMinutes: nonnegativeInteger(saved?.activeMinutes),
    lastActiveMinute: Number.isSafeInteger(saved?.lastActiveMinute) ? saved.lastActiveMinute : -1,
    pats: nonnegativeInteger(saved?.pats),
    treats: nonnegativeInteger(saved?.treats),
    reminders: Object.fromEntries(['morning', 'lunch', 'dinner', 'late']
      .filter((period) => /^\d{4}-\d{2}-\d{2}$/.test(reminders?.[period] || ''))
      .map((period) => [period, reminders[period]])),
  };
  let keyTimes = [];
  let pendingSave = null;
  let dirty = false;

  function flush() {
    clearTimeout(pendingSave);
    pendingSave = null;
    if (!dirty) return;
    try {
      fs.writeFileSync(file + '.tmp', JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
      dirty = false;
    } catch (error) {
      console.error('保存花生小票失败:', error.message);
    }
  }

  function saveSoon() {
    dirty = true;
    if (!pendingSave) pendingSave = setTimeout(flush, 4000);
  }

  function rollover(now) {
    const day = dayKey(now);
    if (state.day === day) return;
    Object.assign(state, { day, keys: 0, peakCpm: 0, activeMinutes: 0, lastActiveMinute: -1, pats: 0 });
    keyTimes = [];
    saveSoon();
  }

  function record(type, now = Date.now()) {
    rollover(now);
    const minute = Math.floor(now / 60000);
    if (minute > state.lastActiveMinute) {
      state.lastActiveMinute = minute;
      state.activeMinutes++;
      saveSoon();
    }
    if (type === 'key') {
      state.keys++;
      keyTimes = keyTimes.filter((time) => now >= time && now - time < 60000);
      keyTimes.push(now);
      state.peakCpm = Math.max(state.peakCpm, keyTimes.length);
      if (state.keys % 1000 === 0) state.treats++;
      saveSoon();
    } else if (type === 'pat') {
      state.pats++;
      saveSoon();
    }
  }

  function claimReminder(period, now = Date.now()) {
    if (clockPeriod(now) !== period || !period) return false;
    const date = new Date(now);
    if (period === 'late' && date.getHours() < 4) date.setDate(date.getDate() - 1);
    const day = dayKey(date);
    if (state.reminders[period] === day) return false;
    state.reminders[period] = day;
    dirty = true;
    flush();
    return true;
  }

  return {
    record,
    claimReminder,
    flush,
    takeTreat(now = Date.now()) {
      rollover(now);
      if (state.treats > 0) {
        state.treats--;
        saveSoon();
      }
    },
    snapshot(now = Date.now()) {
      rollover(now);
      const { day, keys, peakCpm, activeMinutes, pats, treats } = state;
      return { day, keys, peakCpm, activeMinutes, pats, treats };
    },
  };
}

module.exports = { createPetDay };
