(function attachAudioSynth(global) {
  'use strict';

  const KEY_ENABLED = 'cti_sound_enabled';
  const KEY_VOLUME = 'cti_sound_volume';
  let ctx = null;
  let unlocked = false;

  function isEnabled() {
    try {
      const v = global.localStorage?.getItem(KEY_ENABLED);
      return v === null ? true : v !== '0';
    } catch (_e) {
      return true;
    }
  }

  function setEnabled(enabled) {
    try {
      global.localStorage?.setItem(KEY_ENABLED, enabled ? '1' : '0');
    } catch (_e) {}
    return isEnabled();
  }

  function getVolume() {
    try {
      const raw = Number(global.localStorage?.getItem(KEY_VOLUME));
      if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
    } catch (_e) {}
    return 0.35;
  }

  function setVolume(vol) {
    const clamped = Math.max(0, Math.min(1, Number(vol || 0.35)));
    try {
      global.localStorage?.setItem(KEY_VOLUME, String(clamped));
    } catch (_e) {}
    return clamped;
  }

  function ensureContext() {
    const AudioCtor = global.AudioContext || global.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtor();
      } catch (_e) {
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      try { ctx.resume().catch(() => {}); } catch (_e) {}
    }
    return ctx;
  }

  function bindUnlockOnce() {
    if (unlocked || typeof document === 'undefined') return;
    const unlock = () => {
      unlocked = true;
      ensureContext();
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
    };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('keydown', unlock, { passive: true });
  }

  function scheduleTone(notes, opts = {}) {
    if (!isEnabled()) return false;
    const ac = ensureContext();
    if (!ac || ac.state === 'suspended') return false;

    const baseGain = getVolume() * (opts.gainScale || 0.45);
    if (baseGain <= 0.001) return false;

    const now = ac.currentTime;
    for (const n of notes) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      const start = now + (n.offset || 0);
      const dur = Math.max(0.03, n.dur || 0.14);

      osc.type = n.type || 'sine';
      osc.frequency.setValueAtTime(n.freq, start);
      if (n.freqEnd) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, n.freqEnd), start + dur);
      }

      const peak = Math.max(0.002, baseGain * (n.vel || 1));
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }
    return true;
  }

  // Novo dispositivo conectado na rede local (D5 -> A5)
  function playLanJoin() {
    return scheduleTone([
      { freq: 587.33, offset: 0, dur: 0.11, type: 'triangle', vel: 0.85 },
      { freq: 880.0, offset: 0.09, dur: 0.19, type: 'sine', vel: 0.9 }
    ]);
  }

  // Dispositivo desconectado da LAN (G4 -> D4)
  function playLanLeave() {
    return scheduleTone([
      { freq: 392.0, offset: 0, dur: 0.11, type: 'sine', vel: 0.65 },
      { freq: 293.66, offset: 0.09, dur: 0.16, type: 'sine', vel: 0.55 }
    ]);
  }

  // OS marcada como PRONTO na bancada (sino duplo E5 -> B5 -> E6)
  function playOrderReady() {
    return scheduleTone([
      { freq: 659.25, offset: 0, dur: 0.12, type: 'triangle', vel: 0.9 },
      { freq: 987.77, offset: 0.1, dur: 0.14, type: 'triangle', vel: 0.85 },
      { freq: 1318.51, offset: 0.21, dur: 0.28, type: 'sine', vel: 0.95 }
    ]);
  }

  // Nova OS registrada (C5 -> G5)
  function playOrderCreated() {
    return scheduleTone([
      { freq: 523.25, offset: 0, dur: 0.09, type: 'sine', vel: 0.75 },
      { freq: 783.99, offset: 0.075, dur: 0.14, type: 'sine', vel: 0.8 }
    ]);
  }

  // Recebimento confirmado no Caixa / PDV (F5 -> A5 -> C6)
  function playCashIn() {
    return scheduleTone([
      { freq: 698.46, offset: 0, dur: 0.08, type: 'triangle', vel: 0.8 },
      { freq: 880.0, offset: 0.07, dur: 0.09, type: 'triangle', vel: 0.85 },
      { freq: 1046.5, offset: 0.14, dur: 0.2, type: 'sine', vel: 0.9 }
    ]);
  }

  // Leitura de codigo de barras / QR USB
  function playScan() {
    return scheduleTone([
      { freq: 1240, offset: 0, dur: 0.055, type: 'sine', vel: 0.7 }
    ]);
  }

  // Erro ou bloqueio de acao
  function playError() {
    return scheduleTone([
      { freq: 220, freqEnd: 155, offset: 0, dur: 0.16, type: 'sawtooth', vel: 0.45 }
    ]);
  }

  bindUnlockOnce();

  global.CTI_AUDIO = {
    isEnabled,
    setEnabled,
    getVolume,
    setVolume,
    playLanJoin,
    playLanLeave,
    playOrderReady,
    playOrderCreated,
    playCashIn,
    playScan,
    playError
  };
})(window);
