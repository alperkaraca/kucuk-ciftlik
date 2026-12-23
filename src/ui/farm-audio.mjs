// Küçük Çiftlik — Pastoral Audio Engine, Natural Ambience & Interaction SFX (KF-UX.2)
// Self-contained Web Audio API synthesis with independent audio PRNG (zero Math.random / Date.now).
import { midiToFreq, getSeasonArrangement, getStepEvents } from "./farm-music.mjs";

export const AUDIO_PREFS_KEY = "ciftlik-audio-v1";
export const MAX_CONCURRENT_VOICES = 20;

export const DEFAULT_AUDIO_PREFS = Object.freeze({
  ambienceOn: true,
  musicVol: 0.7,
  sfxVol: 0.8,
  ambienceVol: 0.55
});

const SFX_COOLDOWN_SEC = Object.freeze({
  plant: 0.045,
  water: 0.050,
  harvest: 0.045,
  coin: 0.055,
  craft: 0.075,
  unlock: 0.090,
  crow: 0.090,
  butterfly: 0.090,
  mole: 0.090,
  levelup: 0.140,
  achieve: 0.110,
  reward: 0.110,
  err: 0.085
});

// A clock that has not moved for this long on a visible page is stopped, not merely late.
const STALL_MS = 1000;
const MUSIC_BASE_GAIN = 0.28;
const AMBIENCE_BASE_GAIN = 0.17;
const SFX_BASE_GAIN = 0.46;

export function createAudioPrng(seed = 0x5f3759df) {
  let a = seed >>> 0;
  return function nextAudioRand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clampVolume(value, fallback = 0.7) {
  const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof num !== "number" || !Number.isFinite(num)) return fallback;
  if (num <= 0) return 0;
  if (num >= 1) return 1;
  return Math.round(num * 100) / 100;
}

export function sanitizeAudioPrefs(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    ambienceOn: typeof src.ambienceOn === "boolean" ? src.ambienceOn : DEFAULT_AUDIO_PREFS.ambienceOn,
    musicVol: clampVolume(src.musicVol, DEFAULT_AUDIO_PREFS.musicVol),
    sfxVol: clampVolume(src.sfxVol, DEFAULT_AUDIO_PREFS.sfxVol),
    ambienceVol: clampVolume(src.ambienceVol, DEFAULT_AUDIO_PREFS.ambienceVol)
  };
}

function resolveProvider(provider) {
  try {
    return typeof provider === "function" ? provider() : provider;
  } catch {
    return null;
  }
}

export function createAudioController(options = {}) {
  const getAudioContextCtor =
    typeof options.getAudioContextCtor === "function"
      ? options.getAudioContextCtor
      : () => (typeof globalThis !== "undefined" ? globalThis.AudioContext || globalThis.webkitAudioContext || null : null);
  const getWorldSnapshot =
    typeof options.getWorldSnapshot === "function"
      ? options.getWorldSnapshot
      : () => ({ seasonKey: "spring", isRain: false, isFair: false, musicOn: true, muted: false });
  const isDocumentHidden =
    typeof options.isDocumentHidden === "function"
      ? options.isDocumentHidden
      : () => Boolean(typeof document !== "undefined" && document.hidden);
  // Browsers without the User Activation API count every gesture as activating.
  const hasUserActivation =
    typeof options.hasUserActivation === "function"
      ? options.hasUserActivation
      : () => globalThis.navigator?.userActivation?.isActive !== false;
  const nowMs = typeof options.nowMs === "function" ? options.nowMs : () => globalThis.performance?.now() ?? 0;
  const setTimer = typeof options.setIntervalFn === "function" ? options.setIntervalFn : (fn, ms) => setInterval(fn, ms);
  const clearTimer = typeof options.clearIntervalFn === "function" ? options.clearIntervalFn : id => clearInterval(id);
  const storageProvider = options.storageProvider || null;
  const prefsKey = typeof options.prefsKey === "string" && options.prefsKey ? options.prefsKey : AUDIO_PREFS_KEY;
  const maxVoices = Number.isInteger(options.maxVoices) && options.maxVoices > 0 ? options.maxVoices : MAX_CONCURRENT_VOICES;

  const rand = createAudioPrng(options.seed ?? 0x5f3759df);

  let prefs = { ...DEFAULT_AUDIO_PREFS };
  let prefsLoaded = false;
  let unlocked = false;
  let destroyed = false;

  let ctx = null;
  let resumePending = false;
  // A context can read "running" and stay silent, so its clock is watched too.
  let hasRun = false;
  let wasHidden = false;
  let seenTime = null; // currentTime at the last look
  let seenAt = 0; // wall time it last moved, or a grace period began
  let holdAt = null; // schedule nothing until currentTime leaves this value
  let masterBus = null;
  let musicBus = null;
  let musicFilter = null;
  let ambienceBus = null;
  let sfxBus = null;
  let noiseBuffer = null;

  let musicTimer = null;
  let musicIntervalMs = 0;
  let ambienceTimer = null;
  let musicStep = 0;
  let currentSeasonKey = "spring";
  let currentRainState = false;
  let ambienceTickCount = 0;
  let fallbackClockSec = 0;
  let musicTimerStarts = 0;
  let ambienceTimerStarts = 0;

  const lastSfxTime = new Map();
  const activeLayers = {
    music: new Set(),
    ambience: new Set(),
    sfx: new Set()
  };

  function totalActiveVoices() {
    return activeLayers.music.size + activeLayers.ambience.size + activeLayers.sfx.size;
  }

  function getClockSec() {
    if (ctx && typeof ctx.currentTime === "number" && Number.isFinite(ctx.currentTime)) {
      return ctx.currentTime;
    }
    fallbackClockSec += 0.001;
    return fallbackClockSec;
  }

  function ensurePrefsLoaded() {
    if (prefsLoaded) return prefs;
    prefsLoaded = true;
    const store = resolveProvider(storageProvider);
    if (!store || typeof store.getItem !== "function") return prefs;
    try {
      const raw = store.getItem(prefsKey);
      if (raw !== null && raw !== undefined) {
        prefs = sanitizeAudioPrefs(JSON.parse(String(raw)));
      }
    } catch {
      prefs = { ...DEFAULT_AUDIO_PREFS };
    }
    return prefs;
  }

  function persistPrefs() {
    const store = resolveProvider(storageProvider);
    if (!store || typeof store.setItem !== "function") return false;
    try {
      store.setItem(prefsKey, JSON.stringify(prefs));
      return true;
    } catch {
      return false;
    }
  }

  function safeSetGain(param, target, now, rampSec = 0.08) {
    if (!param) return;
    try {
      const val = Math.max(0.0001, target);
      if (typeof param.cancelScheduledValues === "function") param.cancelScheduledValues(now);
      if (typeof param.setTargetAtTime === "function" && rampSec > 0) {
        param.setTargetAtTime(target, now, Math.max(0.01, rampSec / 3));
      } else if (typeof param.linearRampToValueAtTime === "function" && rampSec > 0) {
        param.setValueAtTime(param.value ?? val, now);
        param.linearRampToValueAtTime(target, now + rampSec);
      } else {
        param.value = target;
      }
    } catch {
      try { param.value = target; } catch {}
    }
  }

  function requestResume() {
    const resumingContext = ctx;
    resumePending = true;
    try {
      Promise.resolve(ctx.resume()).then(() => {
        resumePending = false;
        if (!destroyed && ctx === resumingContext && ctx.state === "running") syncState();
      }, () => { resumePending = false; }).catch(() => { resumePending = false; });
    } catch { resumePending = false; }
  }

  function startGrace() {
    seenTime = ctx.currentTime;
    seenAt = nowMs();
  }

  // Back on screen: give the clock time to start again, and schedule nothing before it does.
  function noteReturn() {
    if (!wasHidden) return;
    wasHidden = false;
    if (ctx && hasRun) {
      startGrace();
      holdAt = ctx.currentTime;
    }
  }

  function clockStalled() {
    if (!ctx || !hasRun || ctx.state === "closed") return false;
    if (ctx.currentTime !== seenTime) {
      startGrace();
      return false;
    }
    return nowMs() - seenAt >= STALL_MS;
  }

  // Voices queued on a stopped clock would all sound at once when it starts.
  function canSchedule() {
    if (!ctx || ctx.state !== "running" || clockStalled()) return false;
    if (holdAt !== null) {
      if (ctx.currentTime === holdAt) return false;
      holdAt = null;
    }
    return true;
  }

  // Safari may bring the context back on its own. This starts timers; it never resumes.
  function onContextState() {
    if (destroyed || !ctx || ctx.state !== "running") return;
    if (hasRun) {
      startGrace();
      holdAt = ctx.currentTime;
    }
    syncState();
  }

  // Measured on iPhone 13 Safari: suspend() then resume() inside one tap, without waiting in
  // between, restarts a stopped clock. Only a tap calls this, at most once per STALL_MS.
  function recover() {
    stopLayerNodes("music");
    stopLayerNodes("ambience");
    stopLayerNodes("sfx");
    startGrace();
    holdAt = ctx.currentTime;
    try { Promise.resolve(ctx.suspend()).catch(() => {}); } catch {}
    requestResume();
  }

  // `gesture` is true only when a user input handler is calling.
  function ensureContext(allowStart = false, gesture = false) {
    if (destroyed || !unlocked) return null;
    try {
      if (!ctx) {
        if (!allowStart) return null;
        const Ctor = getAudioContextCtor();
        if (!Ctor) return null;
        ctx = new Ctor();
        ctx.onstatechange = onContextState;
      }
      // Request resume only on a user gesture or visibility recovery, not from
      // background timers or gameplay actions. A pending resume blocks another one,
      // except for a gesture with user activation: iOS Safari gives none on a touch
      // pointerdown, and the resume() asked there never settles.
      if (allowStart && (!resumePending || (gesture && hasUserActivation())) &&
          (ctx.state === "suspended" || ctx.state === "interrupted") &&
          typeof ctx.resume === "function") {
        requestResume();
      }
      if (!masterBus) {
        const master = ctx.createGain();
        master.gain.value = 0.92;
        master.connect(ctx.destination);
        masterBus = master;

        const mFilter = ctx.createBiquadFilter();
        mFilter.type = "lowpass";
        mFilter.frequency.value = 2150;
        mFilter.Q.value = 0.55;
        const mGain = ctx.createGain();
        mGain.gain.value = 0;
        mFilter.connect(mGain);
        mGain.connect(masterBus);
        musicFilter = mFilter;
        musicBus = mGain;

        const aGain = ctx.createGain();
        aGain.gain.value = 0;
        aGain.connect(masterBus);
        ambienceBus = aGain;

        const sGain = ctx.createGain();
        sGain.gain.value = 0;
        sGain.connect(masterBus);
        sfxBus = sGain;

        updateBusGains(0.02);
      }
      return ctx;
    } catch {
      return null;
    }
  }

  function getNoiseBuffer() {
    if (!ctx) return null;
    if (noiseBuffer) return noiseBuffer;
    try {
      const rate = ctx.sampleRate || 44100;
      const len = Math.floor(rate * 2.0);
      const buf = ctx.createBuffer(1, len, rate);
      const ch = buf.getChannelData(0);
      // Warm pink-tinted noise using audio-local PRNG (never Math.random)
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = rand() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.030;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        ch[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.14) * 1.35));
      }
      noiseBuffer = buf;
      return buf;
    } catch {
      return null;
    }
  }

  function registerVoice(layer, stopFn) {
    const entry = { stop: stopFn };
    activeLayers[layer].add(entry);
    return () => {
      activeLayers[layer].delete(entry);
    };
  }

  function stopLayerNodes(layer) {
    const entries = [...activeLayers[layer]];
    activeLayers[layer].clear();
    for (let i = 0; i < entries.length; i++) {
      try { entries[i].stop(); } catch {}
    }
  }

  function canAllocateVoice(layer) {
    if (totalActiveVoices() < maxVoices) return true;
    // If sfx needs a voice, evict oldest ambience voice first, then oldest sfx voice.
    const victimLayer =
      layer === "sfx" && activeLayers.ambience.size > 0
        ? "ambience"
        : activeLayers[layer].size > 0
          ? layer
          : null;
    if (!victimLayer) return false;
    const oldest = activeLayers[victimLayer].values().next().value;
    if (oldest) {
      activeLayers[victimLayer].delete(oldest);
      try { oldest.stop(); } catch {}
      return true;
    }
    return false;
  }

  function updateBusGains(rampSec = 0.14) {
    if (!ctx || !musicBus || !ambienceBus || !sfxBus) return;
    const snap = getWorldSnapshot();
    const hidden = isDocumentHidden();
    const now = getClockSec();

    const mTarget = !hidden && snap.musicOn ? prefs.musicVol * MUSIC_BASE_GAIN : 0;
    const aTarget = !hidden && prefs.ambienceOn ? prefs.ambienceVol * AMBIENCE_BASE_GAIN : 0;
    const sTarget = !hidden && !snap.muted ? prefs.sfxVol * SFX_BASE_GAIN : 0;

    safeSetGain(musicBus.gain, mTarget, now, rampSec);
    safeSetGain(ambienceBus.gain, aTarget, now, rampSec);
    safeSetGain(sfxBus.gain, sTarget, now, Math.min(0.04, rampSec));
  }

  // --- Low-level acoustic synthesis primitives ---

  function playTone(layer, dest, opts) {
    if (!ctx || !dest || !opts || !opts.freq || opts.freq <= 0) return false;
    if (!canAllocateVoice(layer)) return false;

    const now = getClockSec();
    const start = now + (opts.delay || 0);
    const dur = Math.max(0.03, opts.dur || 0.35);
    const attack = Math.min(dur * 0.45, Math.max(0.004, opts.attack || 0.015));
    const peak = Math.max(0.0005, opts.vol || 0.12);

    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      let filter = null;

      osc.type = opts.type || "triangle";
      osc.frequency.setValueAtTime(opts.freq, start);
      if (opts.freqEnd && opts.freqEnd > 0) {
        osc.frequency.exponentialRampToValueAtTime(opts.freqEnd, start + dur);
      }

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      if (opts.filterHz) {
        filter = ctx.createBiquadFilter();
        filter.type = opts.filterType || "lowpass";
        filter.frequency.setValueAtTime(opts.filterHz, start);
        if (opts.filterEndHz && opts.filterEndHz > 0) {
          filter.frequency.exponentialRampToValueAtTime(opts.filterEndHz, start + dur);
        }
        if (opts.filterQ) filter.Q.value = opts.filterQ;
        osc.connect(filter);
        filter.connect(gain);
      } else {
        osc.connect(gain);
      }
      gain.connect(dest);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        unregister();
        try { osc.disconnect(); } catch {}
        if (filter) { try { filter.disconnect(); } catch {} }
        try { gain.disconnect(); } catch {}
      };
      const stopNow = () => {
        try { osc.stop(); } catch {}
        cleanup();
      };
      const unregister = registerVoice(layer, stopNow);
      osc.onended = cleanup;

      osc.start(start);
      osc.stop(start + dur + 0.03);
      return true;
    } catch {
      return false;
    }
  }

  function playFilteredNoise(layer, dest, opts) {
    if (!ctx || !dest || !opts) return false;
    if (!canAllocateVoice(layer)) return false;
    const buf = getNoiseBuffer();
    if (!buf) return false;

    const now = getClockSec();
    const start = now + (opts.delay || 0);
    const dur = Math.max(0.03, opts.dur || 0.2);
    const attack = Math.min(dur * 0.45, Math.max(0.005, opts.attack || 0.02));
    const peak = Math.max(0.0005, opts.vol || 0.06);

    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = opts.filterType || "bandpass";
      filter.frequency.setValueAtTime(opts.filterHz || 1000, start);
      if (opts.filterEndHz && opts.filterEndHz > 0) {
        filter.frequency.exponentialRampToValueAtTime(opts.filterEndHz, start + dur);
      }
      filter.Q.value = opts.filterQ || 1.2;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(dest);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        unregister();
        try { src.disconnect(); } catch {}
        try { filter.disconnect(); } catch {}
        try { gain.disconnect(); } catch {}
      };
      const stopNow = () => {
        try { src.stop(); } catch {}
        cleanup();
      };
      const unregister = registerVoice(layer, stopNow);
      src.onended = cleanup;

      const offset = rand() * Math.max(0, (buf.duration || 2.0) - dur - 0.02);
      src.start(start, offset, dur + 0.02);
      return true;
    } catch {
      return false;
    }
  }

  // --- Acoustic Instrument Voices for Music ---

  function playMusicVoice(voiceName, freq, durSec, velocity) {
    if (!ctx || !musicFilter || !freq) return;
    // Slight warm humanization via audio-local PRNG (never Math.random)
    const v = Math.max(0.05, velocity * (0.94 + rand() * 0.12));

    if (voiceName === "piano") {
      playTone("music", musicFilter, {
        freq, dur: durSec * 1.15, attack: 0.012, vol: v * 0.28,
        type: "triangle", filterHz: 2400, filterEndHz: 780
      });
      playTone("music", musicFilter, {
        freq: freq * 2, dur: durSec * 0.65, attack: 0.010, vol: v * 0.075,
        type: "sine"
      });
    } else if (voiceName === "guitar") {
      playTone("music", musicFilter, {
        freq, dur: durSec * 1.08, attack: 0.008, vol: v * 0.27,
        type: "triangle", filterHz: 2300, filterEndHz: 620
      });
      playTone("music", musicFilter, {
        freq: freq * 2, dur: durSec * 0.45, attack: 0.006, vol: v * 0.06,
        type: "triangle"
      });
    } else if (voiceName === "strings" || voiceName === "cello") {
      playTone("music", musicFilter, {
        freq, dur: durSec * 1.25, attack: voiceName === "cello" ? 0.11 : 0.08, vol: v * 0.22,
        type: "triangle", filterHz: voiceName === "cello" ? 680 : 1650
      });
    } else if (voiceName === "flute") {
      playTone("music", musicFilter, {
        freq, dur: durSec * 1.12, attack: 0.065, vol: v * 0.26,
        type: "sine", filterHz: 2100
      });
      playFilteredNoise("music", musicFilter, {
        dur: Math.min(0.18, durSec * 0.4), attack: 0.04, vol: v * 0.025,
        filterType: "bandpass", filterHz: freq * 2.2, filterQ: 3.5
      });
    } else if (voiceName === "celesta") {
      playTone("music", musicFilter, {
        freq, dur: durSec * 1.35, attack: 0.008, vol: v * 0.22,
        type: "sine"
      });
      playTone("music", musicFilter, {
        freq: freq * 3, dur: durSec * 0.55, attack: 0.006, vol: v * 0.042,
        type: "sine"
      });
    } else if (voiceName === "wood") {
      playTone("music", musicFilter, {
        freq, dur: Math.min(0.45, durSec * 0.8), attack: 0.006, vol: v * 0.20,
        type: "sine"
      });
    } else if (voiceName === "bass") {
      playTone("music", musicFilter, {
        freq, dur: durSec * 1.1, attack: 0.022, vol: v * 0.28,
        type: "sine", filterHz: 460
      });
    } else {
      // Gentle pastoral pad
      playTone("music", musicFilter, {
        freq, dur: durSec * 1.3, attack: 0.35, vol: v * 0.14,
        type: "sine", filterHz: 1100
      });
    }
  }

  function handleSeasonTransition(nextSeasonKey, isRain) {
    if (!ctx || !musicFilter || !musicBus) {
      currentSeasonKey = nextSeasonKey;
      currentRainState = isRain;
      return;
    }
    const seasonChanged = nextSeasonKey !== currentSeasonKey;
    const rainChanged = isRain !== currentRainState;
    if (!seasonChanged && !rainChanged) return;

    const now = getClockSec();
    const arr = getSeasonArrangement(nextSeasonKey);
    const targetCutoff = isRain ? Math.min(1350, arr.filterHz * 0.72) : arr.filterHz;

    if (seasonChanged) {
      currentSeasonKey = nextSeasonKey;
      // Smooth musical crossfade: gently dip bus gain, advance phrase cleanly, then swell back in
      const snap = getWorldSnapshot();
      const targetGain = !isDocumentHidden() && snap.musicOn ? prefs.musicVol * MUSIC_BASE_GAIN : 0;
      safeSetGain(musicBus.gain, targetGain * 0.22, now, 0.22);
      safeSetGain(musicFilter.frequency, targetCutoff, now, 0.55);
      // Restart interval at new seasonal tempo while keeping smooth musical continuity
      if (musicTimer && arr.stepMs !== musicIntervalMs) {
        stopMusicTimer();
        startMusicTimer(arr.stepMs);
      }
      safeSetGain(musicBus.gain, targetGain, now + 0.25, 0.50);
    } else {
      currentRainState = isRain;
      safeSetGain(musicFilter.frequency, targetCutoff, now, 0.45);
    }
    currentRainState = isRain;
  }

  function musicTick() {
    if (destroyed || !unlocked || isDocumentHidden()) return;
    const snap = getWorldSnapshot();
    if (!snap.musicOn) return;
    if (!ensureContext() || !canSchedule()) return;

    const seasonKey = snap.seasonKey || "spring";
    const isRain = Boolean(snap.isRain);
    handleSeasonTransition(seasonKey, isRain);

    const arr = getSeasonArrangement(seasonKey);
    const events = getStepEvents(arr, musicStep);
    musicStep = (musicStep + 1) % arr.length;
    const stepSec = arr.stepMs / 1000;
    const rainSoften = isRain ? 0.84 : 1.0;

    if (events.melody) {
      playMusicVoice(arr.leadVoice, midiToFreq(events.melody.m), events.melody.d * stepSec, events.melody.v * rainSoften);
    }
    if (events.harmony) {
      playMusicVoice(arr.harmonyVoice, midiToFreq(events.harmony.m), events.harmony.d * stepSec, events.harmony.v * rainSoften);
    }
    if (events.bass) {
      playMusicVoice(arr.bassVoice, midiToFreq(events.bass.m), events.bass.d * stepSec, events.bass.v);
    }
    if (events.pad && events.pad.midis) {
      for (let i = 0; i < events.pad.midis.length; i++) {
        playMusicVoice(arr.padVoice, midiToFreq(events.pad.midis[i]), events.pad.d * stepSec, events.pad.v * 0.55);
      }
    }
  }

  // --- Natural Ambience Layer (read-only season + rain) ---

  function playBirdChirp(baseHz) {
    const startHz = baseHz || (2300 + rand() * 1100);
    playTone("ambience", ambienceBus, {
      freq: startHz, freqEnd: startHz * (1.16 + rand() * 0.14),
      dur: 0.085, attack: 0.012, vol: 0.085, type: "sine"
    });
    if (rand() < 0.7) {
      playTone("ambience", ambienceBus, {
        freq: startHz * 1.12, freqEnd: startHz * 0.94,
        dur: 0.095, delay: 0.11, attack: 0.014, vol: 0.075, type: "sine"
      });
    }
  }

  function playBreezeSwell(lowHz, highHz, vol, dur) {
    playFilteredNoise("ambience", ambienceBus, {
      dur: dur || (1.1 + rand() * 0.6),
      attack: 0.35,
      vol: vol || 0.075,
      filterType: "bandpass",
      filterHz: lowHz,
      filterEndHz: highHz,
      filterQ: 2.2
    });
  }

  function playLeafRustle() {
    playFilteredNoise("ambience", ambienceBus, {
      dur: 0.32 + rand() * 0.25,
      attack: 0.06,
      vol: 0.07,
      filterType: "bandpass",
      filterHz: 2200 + rand() * 900,
      filterEndHz: 1400 + rand() * 500,
      filterQ: 2.6
    });
  }

  function playSummerShimmer() {
    const hz = 3400 + rand() * 500;
    playTone("ambience", ambienceBus, {
      freq: hz, freqEnd: hz * 0.98, dur: 0.14, attack: 0.03, vol: 0.032, type: "sine"
    });
    playTone("ambience", ambienceBus, {
      freq: hz * 1.01, freqEnd: hz * 0.99, dur: 0.14, delay: 0.18, attack: 0.03, vol: 0.028, type: "sine"
    });
  }

  function playRainTexture() {
    playFilteredNoise("ambience", ambienceBus, {
      dur: 1.05, attack: 0.18, vol: 0.11,
      filterType: "bandpass", filterHz: 1450 + rand() * 350, filterEndHz: 1200, filterQ: 0.9
    });
    const drops = 1 + Math.floor(rand() * 2);
    for (let i = 0; i < drops; i++) {
      const f = 920 + rand() * 780;
      playTone("ambience", ambienceBus, {
        freq: f, freqEnd: f * 1.32, dur: 0.045, delay: rand() * 0.55,
        attack: 0.005, vol: 0.055, type: "sine"
      });
    }
  }

  function ambienceTick() {
    if (destroyed || !unlocked || isDocumentHidden()) return;
    if (!prefs.ambienceOn) return;
    if (!ensureContext() || !canSchedule()) return;

    const snap = getWorldSnapshot();
    const seasonKey = snap.seasonKey || "spring";
    const isRain = Boolean(snap.isRain);
    ambienceTickCount++;

    if (isRain) {
      playRainTexture();
      return;
    }

    const r = rand();
    if (seasonKey === "spring") {
      if (r < 0.34) playBirdChirp();
      else if (r < 0.58) playBreezeSwell(420, 680, 0.065, 1.2);
    } else if (seasonKey === "summer") {
      if (r < 0.30) playSummerShimmer();
      else if (r < 0.50) playBirdChirp(2600 + rand() * 800);
      else if (r < 0.68) playBreezeSwell(380, 580, 0.055, 1.1);
    } else if (seasonKey === "autumn") {
      if (r < 0.36) playLeafRustle();
      else if (r < 0.62) playBreezeSwell(340, 620, 0.075, 1.3);
    } else {
      // Winter: spacious gentle breeze
      if (r < 0.44) playBreezeSwell(280, 560, 0.08, 1.45);
    }
  }

  // --- Timers (Single-timer strict guards) ---

  function startMusicTimer(stepMs) {
    if (musicTimer || destroyed) return;
    musicIntervalMs = stepMs;
    musicTimerStarts++;
    musicTimer = setTimer(musicTick, stepMs);
  }

  function stopMusicTimer() {
    if (musicTimer) {
      clearTimer(musicTimer);
      musicTimer = null;
      musicIntervalMs = 0;
    }
  }

  function startAmbienceTimer() {
    if (ambienceTimer || destroyed) return;
    ambienceTimerStarts++;
    ambienceTimer = setTimer(ambienceTick, 920);
  }

  function stopAmbienceTimer() {
    if (ambienceTimer) {
      clearTimer(ambienceTimer);
      ambienceTimer = null;
    }
  }

  // --- Interaction SFX Synthesizer ---

  function playSfx(name) {
    if (destroyed || !unlocked || isDocumentHidden()) return false;
    const snap = getWorldSnapshot();
    if (snap.muted || prefs.sfxVol <= 0) return false;
    if (!ensureContext() || !canSchedule() || !sfxBus) return false;

    const now = getClockSec();
    const cooldown = SFX_COOLDOWN_SEC[name] ?? 0.05;
    const prev = lastSfxTime.get(name);
    if (prev !== undefined && now - prev < cooldown) {
      return false;
    }
    lastSfxTime.set(name, now);

    // Subtle acoustic pitch variation via audio-local PRNG
    const jitter = 0.985 + rand() * 0.03;

    switch (name) {
      case "plant":
        playFilteredNoise("sfx", sfxBus, {
          dur: 0.085, attack: 0.008, vol: 0.24, filterType: "lowpass", filterHz: 460, filterEndHz: 180
        });
        playTone("sfx", sfxBus, {
          freq: 295 * jitter, freqEnd: 385 * jitter, dur: 0.095, delay: 0.02, attack: 0.008, vol: 0.19, type: "triangle"
        });
        return true;

      case "water":
        playFilteredNoise("sfx", sfxBus, {
          dur: 0.14, attack: 0.015, vol: 0.15, filterType: "bandpass", filterHz: 1600, filterEndHz: 950, filterQ: 1.5
        });
        playTone("sfx", sfxBus, {
          freq: 520 * jitter, freqEnd: 790 * jitter, dur: 0.07, attack: 0.006, vol: 0.17, type: "sine"
        });
        playTone("sfx", sfxBus, {
          freq: 690 * jitter, freqEnd: 980 * jitter, dur: 0.075, delay: 0.055, attack: 0.006, vol: 0.15, type: "sine"
        });
        return true;

      case "harvest":
        playFilteredNoise("sfx", sfxBus, {
          dur: 0.09, attack: 0.008, vol: 0.16, filterType: "bandpass", filterHz: 2100, filterEndHz: 1200, filterQ: 1.8
        });
        playTone("sfx", sfxBus, {
          freq: 440 * jitter, dur: 0.09, attack: 0.006, vol: 0.22, type: "triangle", filterHz: 1900
        });
        playTone("sfx", sfxBus, {
          freq: 659.25 * jitter, dur: 0.14, delay: 0.05, attack: 0.008, vol: 0.20, type: "sine"
        });
        return true;

      case "coin":
        playTone("sfx", sfxBus, {
          freq: 987.77 * jitter, dur: 0.14, attack: 0.005, vol: 0.19, type: "sine"
        });
        playTone("sfx", sfxBus, {
          freq: 1318.51 * jitter, dur: 0.22, delay: 0.055, attack: 0.005, vol: 0.21, type: "sine"
        });
        playTone("sfx", sfxBus, {
          freq: 2637.02 * jitter, dur: 0.12, delay: 0.06, attack: 0.004, vol: 0.05, type: "sine"
        });
        return true;

      case "craft":
        playFilteredNoise("sfx", sfxBus, {
          dur: 0.055, attack: 0.005, vol: 0.22, filterType: "bandpass", filterHz: 720, filterQ: 2.0
        });
        playTone("sfx", sfxBus, {
          freq: 392 * jitter, dur: 0.09, attack: 0.006, vol: 0.19, type: "triangle"
        });
        playTone("sfx", sfxBus, {
          freq: 493.88 * jitter, dur: 0.10, delay: 0.075, attack: 0.006, vol: 0.19, type: "triangle"
        });
        playTone("sfx", sfxBus, {
          freq: 587.33 * jitter, dur: 0.18, delay: 0.15, attack: 0.008, vol: 0.22, type: "sine"
        });
        return true;

      case "unlock":
        playFilteredNoise("sfx", sfxBus, {
          dur: 0.07, attack: 0.006, vol: 0.20, filterType: "lowpass", filterHz: 520
        });
        [349.23, 440, 523.25].forEach((f, idx) => {
          playTone("sfx", sfxBus, {
            freq: f * jitter, dur: 0.18, delay: 0.03 + idx * 0.065, attack: 0.008, vol: 0.20, type: "triangle"
          });
        });
        return true;

      case "crow":
        playFilteredNoise("sfx", sfxBus, {
          dur: 0.14, attack: 0.015, vol: 0.18, filterType: "bandpass", filterHz: 1100, filterEndHz: 620, filterQ: 1.6
        });
        playTone("sfx", sfxBus, {
          freq: 420 * jitter, freqEnd: 270 * jitter, dur: 0.11, attack: 0.01, vol: 0.16, type: "triangle", filterHz: 1100
        });
        playTone("sfx", sfxBus, {
          freq: 560 * jitter, freqEnd: 740 * jitter, dur: 0.10, delay: 0.09, attack: 0.008, vol: 0.15, type: "sine"
        });
        return true;

      case "butterfly":
        [659.25, 783.99, 987.77, 1318.51].forEach((f, idx) => {
          playTone("sfx", sfxBus, {
            freq: f, dur: 0.18, delay: idx * 0.055, attack: 0.008, vol: 0.16, type: "sine"
          });
        });
        return true;

      case "mole":
        playFilteredNoise("sfx", sfxBus, {
          dur: 0.11, attack: 0.01, vol: 0.24, filterType: "lowpass", filterHz: 380, filterEndHz: 140
        });
        playTone("sfx", sfxBus, {
          freq: 240 * jitter, freqEnd: 420 * jitter, dur: 0.12, delay: 0.04, attack: 0.008, vol: 0.20, type: "triangle"
        });
        return true;

      case "levelup":
        [349.23, 440, 523.25, 659.25, 698.46].forEach((f, idx) => {
          playTone("sfx", sfxBus, {
            freq: f, dur: idx === 4 ? 0.42 : 0.18, delay: idx * 0.075, attack: 0.01, vol: 0.20, type: "triangle", filterHz: 2600
          });
        });
        return true;

      case "achieve":
      case "reward":
        [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
          playTone("sfx", sfxBus, {
            freq: f, dur: idx === 3 ? 0.36 : 0.16, delay: idx * 0.065, attack: 0.008, vol: 0.19, type: "sine"
          });
        });
        return true;

      case "err":
      default:
        // Soft dull wooden knock (gentle feedback, never an electronic buzzer)
        playTone("sfx", sfxBus, {
          freq: 210, freqEnd: 155, dur: 0.09, attack: 0.006, vol: 0.17, type: "triangle", filterHz: 520
        });
        playTone("sfx", sfxBus, {
          freq: 165, freqEnd: 125, dur: 0.10, delay: 0.08, attack: 0.006, vol: 0.14, type: "triangle", filterHz: 440
        });
        return true;
    }
  }

  // --- Public Lifecycle & State Synchronization ---

  function syncState(allowResume = false) {
    if (destroyed) return;
    const snap = getWorldSnapshot();
    const hidden = isDocumentHidden();

    if (hidden) {
      wasHidden = true;
      stopMusicTimer();
      stopAmbienceTimer();
      stopLayerNodes("music");
      stopLayerNodes("ambience");
      stopLayerNodes("sfx");
      updateBusGains(0.05);
      return;
    }

    noteReturn();

    if (!unlocked) {
      stopMusicTimer();
      stopAmbienceTimer();
      return;
    }

    ensurePrefsLoaded();
    const hasCtx = Boolean(ensureContext(allowResume === true));
    if (!hasCtx || ctx.state !== "running") {
      stopMusicTimer();
      stopAmbienceTimer();
      stopLayerNodes("music");
      stopLayerNodes("ambience");
      stopLayerNodes("sfx");
      return;
    }

    if (!hasRun) {
      hasRun = true;
      startGrace();
    }

    const seasonKey = snap.seasonKey || "spring";
    const arr = getSeasonArrangement(seasonKey);
    currentSeasonKey = seasonKey;
    currentRainState = Boolean(snap.isRain);
    if (musicFilter) {
      const targetCutoff = currentRainState ? Math.min(1350, arr.filterHz * 0.72) : arr.filterHz;
      safeSetGain(musicFilter.frequency, targetCutoff, getClockSec(), 0.25);
    }

    if (snap.musicOn) {
      if (!musicTimer) {
        startMusicTimer(arr.stepMs);
      } else if (musicIntervalMs !== arr.stepMs) {
        stopMusicTimer();
        startMusicTimer(arr.stepMs);
      }
    } else {
      stopMusicTimer();
      stopLayerNodes("music");
    }

    if (prefs.ambienceOn) {
      if (!ambienceTimer) startAmbienceTimer();
    } else {
      stopAmbienceTimer();
      stopLayerNodes("ambience");
    }

    if (snap.muted || prefs.sfxVol <= 0) stopLayerNodes("sfx");
    updateBusGains(0.12);
  }

  // `eventType` names the input event. A stopped clock is not recovered on pointerdown:
  // the measured fix ran in a click, and iOS gives no activation on a touch pointerdown.
  function unlock(eventType) {
    if (destroyed) return false;
    unlocked = true;
    ensurePrefsLoaded();
    const hidden = isDocumentHidden();
    if (!hidden) noteReturn();
    if (!hidden && eventType !== "pointerdown" && typeof ctx?.suspend === "function" &&
        hasUserActivation() && clockStalled()) {
      recover();
      return true;
    }
    const ok = Boolean(ensureContext(!hidden, true));
    syncState();
    return ok;
  }

  function setAmbienceEnabled(enabled) {
    ensurePrefsLoaded();
    prefs.ambienceOn = Boolean(enabled);
    persistPrefs();
    syncState();
    return prefs.ambienceOn;
  }

  function setMusicVolume(vol) {
    ensurePrefsLoaded();
    prefs.musicVol = clampVolume(vol, prefs.musicVol);
    persistPrefs();
    updateBusGains(0.08);
    return prefs.musicVol;
  }

  function setSfxVolume(vol) {
    ensurePrefsLoaded();
    prefs.sfxVol = clampVolume(vol, prefs.sfxVol);
    if (prefs.sfxVol === 0) stopLayerNodes("sfx");
    persistPrefs();
    updateBusGains(0.05);
    return prefs.sfxVol;
  }

  function setAmbienceVolume(vol) {
    ensurePrefsLoaded();
    prefs.ambienceVol = clampVolume(vol, prefs.ambienceVol);
    persistPrefs();
    updateBusGains(0.08);
    return prefs.ambienceVol;
  }

  function getPrefs(loadIfNeeded = false) {
    if (loadIfNeeded) ensurePrefsLoaded();
    return { ...prefs };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    stopMusicTimer();
    stopAmbienceTimer();
    stopLayerNodes("music");
    stopLayerNodes("ambience");
    stopLayerNodes("sfx");
    lastSfxTime.clear();
    if (ctx) ctx.onstatechange = null;
    try { if (musicFilter) musicFilter.disconnect(); } catch {}
    try { if (musicBus) musicBus.disconnect(); } catch {}
    try { if (ambienceBus) ambienceBus.disconnect(); } catch {}
    try { if (sfxBus) sfxBus.disconnect(); } catch {}
    try { if (masterBus) masterBus.disconnect(); } catch {}
    if (ctx && typeof ctx.close === "function") {
      try {
        const p = ctx.close();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch {}
    }
    ctx = null;
    masterBus = null;
    musicBus = null;
    musicFilter = null;
    ambienceBus = null;
    sfxBus = null;
    noiseBuffer = null;
  }

  function getDiagnostics() {
    return {
      unlocked,
      destroyed,
      prefsLoaded,
      hasContext: Boolean(ctx),
      contextState: ctx ? ctx.state : "none",
      seasonKey: currentSeasonKey,
      isRain: currentRainState,
      musicTimerActive: musicTimer !== null,
      ambienceTimerActive: ambienceTimer !== null,
      musicTimerStarts,
      ambienceTimerStarts,
      activeVoices: totalActiveVoices(),
      layerVoices: {
        music: activeLayers.music.size,
        ambience: activeLayers.ambience.size,
        sfx: activeLayers.sfx.size
      },
      maxVoices,
      prefs: { ...prefs }
    };
  }

  // Backward-compatible SFX adapter + distinct natural interaction methods
  const sfx = Object.freeze({
    plant: () => playSfx("plant"),
    water: () => playSfx("water"),
    harvest: () => playSfx("harvest"),
    coin: () => playSfx("coin"),
    craft: () => playSfx("craft"),
    unlock: () => playSfx("unlock"),
    crow: () => playSfx("crow"),
    butterfly: () => playSfx("butterfly"),
    mole: () => playSfx("mole"),
    levelup: () => playSfx("levelup"),
    achieve: () => playSfx("achieve"),
    reward: () => playSfx("reward"),
    err: () => playSfx("err")
  });

  return Object.freeze({
    sfx,
    playSfx,
    unlock,
    syncState,
    ensurePrefsLoaded,
    getPrefs,
    setAmbienceEnabled,
    setMusicVolume,
    setSfxVolume,
    setAmbienceVolume,
    musicTick,
    ambienceTick,
    getDiagnostics,
    destroy
  });
}
