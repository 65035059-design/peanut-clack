// Peanut Clack — 键盘音效清单与 WebAudio 切片播放引擎。
// 真实轴体录音来自 MIT 开源项目 hainguyents13/mechvibes。
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PEANUT_SOUNDS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SOUND_PACKS = [
    { id: 'synth', name: '轻柔合成', desc: '内置轻量键音', builtin: true },
    { id: 'eg-oreo', name: '奥利奥麻将音', desc: '经典 Thock 麻将声' },
    { id: 'eg-crystal-purple', name: '紫晶清脆轴', desc: '清透石子音' },
    { id: 'cherrymx-blue-pbt', name: '樱桃青轴', desc: '清脆咔哒段落' },
    { id: 'cherrymx-brown-pbt', name: '樱桃茶轴', desc: '温润办公段落' },
    { id: 'topre-purple-hybrid-pbt', name: '静电容 Topre', desc: '柔和雨滴闷响' },
  ];

  function validSoundPack(id) {
    return SOUND_PACKS.some((p) => p.id === id) ? id : 'synth';
  }

  function createPlayer(getAudioCtx, baseUrl = '../assets/sounds/') {
    const cache = new Map(); // id -> { loading, buffer, defs, fallbackKeys }

    function labelToDefKey(label) {
      if (!label) return null;
      const up = String(label).toUpperCase();
      if (up === ' ' || up === 'SPACE') return 'Space';
      if (up === 'ENTER' || up === 'RETURN') return 'Enter';
      if (up === 'BACKSPACE') return 'Backspace';
      if (up === 'TAB') return 'Tab';
      if (up === 'ESC' || up === 'ESCAPE') return 'Escape';
      if (up === 'SHIFT') return 'ShiftLeft';
      if (up === 'CTRL') return 'ControlLeft';
      if (up === 'OPTION' || up === 'ALT') return 'AltLeft';
      if (up === '⌘' || up === 'META') return 'MetaLeft';
      if (up === '↑') return 'ArrowUp';
      if (up === '↓') return 'ArrowDown';
      if (up === '←') return 'ArrowLeft';
      if (up === '→') return 'ArrowRight';
      if (/^[A-Z]$/.test(up)) return 'Key' + up;
      if (/^[0-9]$/.test(up)) return 'Digit' + up;
      return null;
    }

    function playSynth(ac) {
      const dur = 0.03;
      const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
      const src = ac.createBufferSource();
      src.buffer = buf;
      const filter = ac.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1900 + Math.random() * 280;
      filter.Q.value = 1.2;
      const gain = ac.createGain();
      gain.gain.value = 0.15;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ac.destination);
      src.start();
    }

    async function ensurePack(packId) {
      const id = validSoundPack(packId);
      if (id === 'synth') return null;
      const existing = cache.get(id);
      if (existing) {
        if (existing.promise) return existing.promise;
        return existing;
      }
      const ac = getAudioCtx();
      if (!ac) return null;
      const entry = { buffer: null, defs: {}, fallbackKeys: [] };
      const promise = (async () => {
        try {
          const [cfgRes, oggRes] = await Promise.all([
            fetch(`${baseUrl}${id}/config.json`),
            fetch(`${baseUrl}${id}/sound.ogg`),
          ]);
          const cfg = await cfgRes.json();
          const arrBuf = await oggRes.arrayBuffer();
          entry.buffer = await ac.decodeAudioData(arrBuf);
          const defs = cfg.definitions || {};
          entry.defs = defs;
          entry.fallbackKeys = Object.keys(defs).filter((k) => {
            const t = defs[k] && defs[k].timing;
            return Array.isArray(t) && t.length > 0 && Array.isArray(t[0]) && t[0].length === 2;
          });
        } catch {
          entry.buffer = null;
        }
        delete entry.promise;
        return entry;
      })();
      entry.promise = promise;
      cache.set(id, entry);
      return promise;
    }

    function play(packId, label) {
      const ac = getAudioCtx();
      if (!ac) return;
      const id = validSoundPack(packId);
      if (id === 'synth') {
        playSynth(ac);
        return;
      }
      const entry = cache.get(id);
      if (!entry || !entry.buffer || !entry.fallbackKeys.length) {
        // 首次切换尚未解码完：先用轻柔合成垫一声并异步解码，下一键即刻真轴体出声
        playSynth(ac);
        ensurePack(id);
        return;
      }
      const wanted = labelToDefKey(label);
      const defKey = (wanted && entry.defs[wanted] && entry.defs[wanted].timing)
        ? wanted
        : entry.fallbackKeys[Math.floor(Math.random() * entry.fallbackKeys.length)];
      const timing = entry.defs[defKey].timing;
      const startMs = Number(timing[0][0]);
      const endMs = timing.length > 1 && Array.isArray(timing[1])
        ? Number(timing[1][1])
        : Number(timing[0][1]);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        playSynth(ac);
        return;
      }
      const offsetSec = Math.max(0, startMs / 1000);
      const durSec = Math.min(0.28, Math.max(0.02, (endMs - startMs) / 1000));
      const src = ac.createBufferSource();
      src.buffer = entry.buffer;
      const gain = ac.createGain();
      gain.gain.value = 0.55;
      src.connect(gain);
      gain.connect(ac.destination);
      src.start(0, offsetSec, durSec);
    }

    async function preview(packId) {
      const ac = getAudioCtx();
      if (!ac) return;
      await ensurePack(packId);
      const seq = ['K', 'E', 'Space'];
      seq.forEach((lbl, idx) => {
        setTimeout(() => play(packId, lbl), idx * 105);
      });
    }

    return { ensurePack, play, preview };
  }

  return { SOUND_PACKS, validSoundPack, createPlayer };
});
