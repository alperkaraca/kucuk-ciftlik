import test from "node:test";
import assert from "node:assert/strict";
import * as farmMusic from "../src/ui/farm-music.mjs";
import * as farmAudio from "../src/ui/farm-audio.mjs";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

function createFakeAudioContextClass(opts = {}) {
  const instances = [];

  class FakeParam {
    constructor(initial = 0) {
      this.value = initial;
      this.scheduled = [];
    }
    setValueAtTime(v, t) {
      this.value = v;
      this.scheduled.push(["set", v, t]);
    }
    linearRampToValueAtTime(v, t) {
      this.value = v;
      this.scheduled.push(["lin", v, t]);
    }
    exponentialRampToValueAtTime(v, t) {
      this.value = v;
      this.scheduled.push(["exp", v, t]);
    }
    setTargetAtTime(v, t, tc) {
      this.value = v;
      this.scheduled.push(["target", v, t, tc]);
    }
    cancelScheduledValues(t) {
      this.scheduled.push(["cancel", t]);
    }
  }

  class FakeNode {
    constructor() {
      this.connected = true;
      this.stopped = false;
      this.onended = null;
    }
    connect() { return this; }
    disconnect() { this.connected = false; }
  }

  class FakeAudioContext {
    constructor() {
      if (opts.throwOnConstruct) {
        throw new Error("AudioContext blocked");
      }
      this.state = opts.initialState || "running";
      this.currentTime = 1.0;
      this.sampleRate = 44100;
      this.destination = new FakeNode();
      this.oscillators = [];
      this.bufferSources = [];
      this.closed = false;
      this.resumeCalls = 0;
      instances.push(this);
    }
    resume() {
      this.resumeCalls++;
      if (opts.rejectResume) {
        return Promise.reject(new Error("Autoplay denied"));
      }
      this.state = "running";
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      this.state = "closed";
      return Promise.resolve();
    }
    createGain() {
      const node = new FakeNode();
      node.gain = new FakeParam(1);
      return node;
    }
    createBiquadFilter() {
      const node = new FakeNode();
      node.type = "lowpass";
      node.frequency = new FakeParam(1000);
      node.Q = new FakeParam(1);
      return node;
    }
    createOscillator() {
      const node = new FakeNode();
      node.type = "sine";
      node.frequency = new FakeParam(440);
      node.start = t => { node.startedAt = t; };
      node.stop = t => {
        node.stoppedAt = t;
        node.stopped = true;
        if (opts.autoEnd && typeof node.onended === "function") node.onended();
      };
      this.oscillators.push(node);
      return node;
    }
    createBuffer(channels, length, rate) {
      const data = new Float32Array(length);
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        duration: length / rate,
        getChannelData: () => data
      };
    }
    createBufferSource() {
      const node = new FakeNode();
      node.buffer = null;
      node.start = t => { node.startedAt = t; };
      node.stop = t => {
        node.stoppedAt = t;
        node.stopped = true;
        if (opts.autoEnd && typeof node.onended === "function") node.onended();
      };
      this.bufferSources.push(node);
      return node;
    }
  }

  return { Ctor: FakeAudioContext, instances };
}

function createFakeTimers() {
  let nextId = 1;
  const active = new Map();
  return {
    active,
    setIntervalFn(fn, ms) {
      const id = nextId++;
      active.set(id, { fn, ms });
      return id;
    },
    clearIntervalFn(id) {
      active.delete(id);
    }
  };
}

test("1. All 4 seasonal musical arrangements are valid, original, 45-90s long, with dynamics and breathing rests", () => {
  const seasons = ["spring", "summer", "autumn", "winter"];
  const titles = new Set();
  const leadVoices = new Set();

  for (const key of seasons) {
    const arr = farmMusic.getSeasonArrangement(key);
    assert.equal(arr.key, key);
    assert.ok(arr.length >= 128, `${key} should have rich multi-section length`);
    const durSec = farmMusic.getArrangementDurationSec(key);
    assert.ok(durSec >= 45 && durSec <= 90, `${key} duration ${durSec}s must be within 45-90s`);
    assert.ok(!titles.has(arr.title), `Duplicate season title: ${arr.title}`);
    titles.add(arr.title);
    leadVoices.add(arr.leadVoice);

    let melodyNotes = 0;
    let melodyRests = 0;
    let harmonyNotes = 0;
    let bassNotes = 0;
    let padChords = 0;

    for (let i = 0; i < arr.length; i++) {
      const ev = farmMusic.getStepEvents(arr, i);
      if (ev.melody) {
        melodyNotes++;
        const freq = farmMusic.midiToFreq(ev.melody.m);
        assert.ok(freq > 100 && freq < 3000, `Invalid melody freq in ${key}@${i}`);
        assert.ok(ev.melody.v > 0 && ev.melody.v <= 1);
      } else {
        melodyRests++;
      }
      if (ev.harmony) harmonyNotes++;
      if (ev.bass) bassNotes++;
      if (ev.pad && ev.pad.midis.length >= 3) padChords++;
    }

    assert.ok(melodyNotes >= 20, `${key} needs substantive melody notes`);
    assert.ok(melodyRests >= 30, `${key} needs breathing silences`);
    assert.ok(harmonyNotes >= 12 && bassNotes >= 8 && padChords >= 6, `${key} must layer melody, harmony, bass, and pad`);
  }
  assert.equal(leadVoices.size, 4, "Each season should have a distinct lead acoustic voice");
});

test("2. Independent music, SFX, and ambience controls + separate ciftlik-audio-v1 preference storage", () => {
  const { Ctor, instances } = createFakeAudioContextClass();
  const timers = createFakeTimers();
  const mem = createMemoryStorage();
  const world = { seasonKey: "spring", isRain: false, isFair: false, musicOn: true, muted: false };

  const ctrl = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctor,
    getWorldSnapshot: () => world,
    isDocumentHidden: () => false,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn,
    storageProvider: mem
  });

  // Before unlock: zero AudioContext created, zero storage reads
  assert.equal(instances.length, 0);
  assert.equal(ctrl.getDiagnostics().unlocked, false);

  ctrl.unlock();
  assert.equal(instances.length, 1);
  assert.equal(ctrl.getDiagnostics().musicTimerActive, true);
  assert.equal(ctrl.getDiagnostics().ambienceTimerActive, true);

  // Disable music independently -> ambience remains active
  world.musicOn = false;
  ctrl.syncState();
  assert.equal(ctrl.getDiagnostics().musicTimerActive, false);
  assert.equal(ctrl.getDiagnostics().ambienceTimerActive, true);

  // Disable ambience independently -> saved in ciftlik-audio-v1 only, never ciftlik-v1
  ctrl.setAmbienceEnabled(false);
  assert.equal(ctrl.getDiagnostics().ambienceTimerActive, false);
  assert.equal(mem.getItem("ciftlik-v1"), null);
  const storedAudio = JSON.parse(mem.getItem("ciftlik-audio-v1"));
  assert.equal(storedAudio.ambienceOn, false);

  // Mute SFX independently -> SFX suppressed while music can be re-enabled
  world.musicOn = true;
  world.muted = true;
  ctrl.syncState();
  assert.equal(ctrl.getDiagnostics().musicTimerActive, true);
  assert.equal(ctrl.sfx.plant(), false, "Muted SFX must not fire");

  world.muted = false;
  ctrl.syncState();
  assert.equal(ctrl.sfx.plant(), true, "Unmuted SFX fires cleanly");
  ctrl.destroy();
});

test("3. Safe volume clamping rejects out-of-range, NaN, and Infinity values cleanly", () => {
  assert.equal(farmAudio.clampVolume(-0.5), 0);
  assert.equal(farmAudio.clampVolume(0), 0);
  assert.equal(farmAudio.clampVolume(0.456), 0.46);
  assert.equal(farmAudio.clampVolume(1.8), 1);
  assert.equal(farmAudio.clampVolume(NaN, 0.7), 0.7);
  assert.equal(farmAudio.clampVolume(Infinity, 0.7), 0.7);
  assert.equal(farmAudio.clampVolume("bad", 0.7), 0.7);

  const mem = createMemoryStorage();
  const ctrl = farmAudio.createAudioController({ storageProvider: mem });
  assert.equal(ctrl.setMusicVolume(-10), 0);
  assert.equal(ctrl.setSfxVolume(5), 1);
  assert.equal(ctrl.setAmbienceVolume(0.35), 0.35);
  assert.equal(ctrl.setMusicVolume(NaN), 0); // retains previous valid clamped value
  const stored = JSON.parse(mem.getItem("ciftlik-audio-v1"));
  assert.deepEqual(stored, { ambienceOn: true, musicVol: 0, sfxVol: 1, ambienceVol: 0.35 });
  ctrl.destroy();
});

test("4. Audio synthesis, music, ambience, and SFX consume ZERO gameplay Math.random() or Date.now()", () => {
  const { Ctor, instances } = createFakeAudioContextClass();
  const timers = createFakeTimers();
  const realRand = Math.random;
  const realNow = Date.now;
  let randCalls = 0;
  let nowCalls = 0;
  Math.random = () => { randCalls++; return 0.5; };
  Date.now = () => { nowCalls++; return BASE_TIME; };

  try {
    const world = { seasonKey: "spring", isRain: false, isFair: false, musicOn: true, muted: false };
    const ctrl = farmAudio.createAudioController({
      getAudioContextCtor: () => Ctor,
      getWorldSnapshot: () => world,
      isDocumentHidden: () => false,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn
    });
    ctrl.unlock();
    const ctx = instances[0];

    for (const season of ["spring", "summer", "autumn", "winter"]) {
      world.seasonKey = season;
      for (let i = 0; i < 6; i++) {
        ctx.currentTime += 0.5;
        ctrl.musicTick();
        ctrl.ambienceTick();
      }
    }
    world.isRain = true;
    ctx.currentTime += 1.0;
    ctrl.ambienceTick();

    for (const sfxName of ["plant", "water", "harvest", "coin", "craft", "unlock", "crow", "butterfly", "mole", "levelup", "achieve", "reward", "err"]) {
      ctx.currentTime += 0.2;
      assert.equal(ctrl.sfx[sfxName](), true, `Expected sfx.${sfxName}() to play`);
    }
    ctrl.destroy();

    assert.equal(randCalls, 0, "Audio layer must NEVER call gameplay Math.random()");
    assert.equal(nowCalls, 0, "Audio layer must NEVER call Date.now()");
  } finally {
    Math.random = realRand;
    Date.now = realNow;
  }
});

test("5. Repeated toggle & sync operations never create duplicate timers or leaked voices", () => {
  const { Ctor } = createFakeAudioContextClass();
  const timers = createFakeTimers();
  const world = { seasonKey: "summer", isRain: false, isFair: false, musicOn: true, muted: false };

  const ctrl = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctor,
    getWorldSnapshot: () => world,
    isDocumentHidden: () => false,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn
  });
  ctrl.unlock();
  assert.equal(timers.active.size, 2); // 1 music + 1 ambience

  // Repeated syncState() / unlock() must NOT duplicate timers
  for (let i = 0; i < 10; i++) {
    ctrl.unlock();
    ctrl.syncState();
  }
  assert.equal(timers.active.size, 2);
  assert.equal(ctrl.getDiagnostics().musicTimerStarts, 1);
  assert.equal(ctrl.getDiagnostics().ambienceTimerStarts, 1);

  // Rapidly toggling music & ambience cleans up pending nodes each time
  for (let i = 0; i < 6; i++) {
    ctrl.musicTick();
    ctrl.ambienceTick();
    world.musicOn = false;
    ctrl.syncState();
    assert.equal(ctrl.getDiagnostics().layerVoices.music, 0);
    ctrl.setAmbienceEnabled(false);
    assert.equal(ctrl.getDiagnostics().layerVoices.ambience, 0);
    assert.equal(timers.active.size, 0);

    world.musicOn = true;
    ctrl.setAmbienceEnabled(true);
    assert.equal(timers.active.size, 2);
  }
  ctrl.destroy();
  assert.equal(timers.active.size, 0);
  assert.equal(ctrl.getDiagnostics().activeVoices, 0);
});

test("6. Tab visibility changes stop timers & active nodes when hidden and resume cleanly when visible", () => {
  const { Ctor } = createFakeAudioContextClass();
  const timers = createFakeTimers();
  let hidden = false;
  const world = { seasonKey: "autumn", isRain: false, isFair: false, musicOn: true, muted: false };

  const ctrl = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctor,
    getWorldSnapshot: () => world,
    isDocumentHidden: () => hidden,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn
  });
  ctrl.unlock();
  ctrl.musicTick();
  ctrl.ambienceTick();
  assert.equal(timers.active.size, 2);
  assert.ok(ctrl.getDiagnostics().activeVoices > 0);

  hidden = true;
  ctrl.syncState();
  assert.equal(timers.active.size, 0, "Hidden tab must stop music & ambience timers");
  assert.equal(ctrl.getDiagnostics().layerVoices.music, 0);
  assert.equal(ctrl.getDiagnostics().layerVoices.ambience, 0);

  hidden = false;
  ctrl.syncState();
  assert.equal(timers.active.size, 2, "Visible tab must safely resume timers");
  ctrl.destroy();
});

test("7. Missing AudioContext, constructor errors, and rejected resume() fail silently without interrupting gameplay", () => {
  const timers = createFakeTimers();

  // Case A: No AudioContext available
  const noCtx = farmAudio.createAudioController({
    getAudioContextCtor: () => null,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn
  });
  assert.equal(noCtx.unlock(), false);
  assert.equal(noCtx.sfx.coin(), false);
  assert.equal(timers.active.size, 0);
  noCtx.destroy();

  // Case B: AudioContext constructor throws
  const throwFake = createFakeAudioContextClass({ throwOnConstruct: true });
  const badCtor = farmAudio.createAudioController({
    getAudioContextCtor: () => throwFake.Ctor,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn
  });
  assert.equal(badCtor.unlock(), false);
  assert.equal(badCtor.sfx.levelup(), false);
  badCtor.destroy();

  // Case C: AudioContext.resume() rejects
  const rejFake = createFakeAudioContextClass({ initialState: "suspended", rejectResume: true });
  const rejCtrl = farmAudio.createAudioController({
    getAudioContextCtor: () => rejFake.Ctor,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn
  });
  assert.doesNotThrow(() => {
    rejCtrl.unlock();
    rejCtrl.musicTick();
    rejCtrl.sfx.plant();
    rejCtrl.destroy();
  });
});

test("8. Rapid interactions enforce voice polyphony cap and per-SFX cooldown rate-limiting", () => {
  const { Ctor, instances } = createFakeAudioContextClass();
  const timers = createFakeTimers();
  const ctrl = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctor,
    isDocumentHidden: () => false,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn,
    maxVoices: 6
  });
  ctrl.unlock();
  const ctx = instances[0];

  // Rapid duplicate plant calls at identical timestamp -> 1st plays, rest rate-limited
  assert.equal(ctrl.sfx.plant(), true);
  assert.equal(ctrl.sfx.plant(), false, "Immediate duplicate SFX must be rate-limited");

  // Rapid burst of many distinct SFX -> active voices never exceed maxVoices (6)
  for (let i = 0; i < 15; i++) {
    ctx.currentTime += 0.2;
    ctrl.sfx.levelup();
    ctrl.sfx.coin();
    ctrl.sfx.harvest();
    assert.ok(
      ctrl.getDiagnostics().activeVoices <= 6,
      `Active voices (${ctrl.getDiagnostics().activeVoices}) exceeded maxVoices (6)`
    );
  }
  ctrl.destroy();
});

test("9. Live application integration: save import, full reset, settings sliders, and zero schema/RNG contamination", () => {
  const storage = createMemoryStorage();
  let rngCalls = 0;
  const g = loadGame({
    startTime: BASE_TIME,
    storage,
    random: () => { rngCalls++; return 0.25; }
  });
  try {
    assert.equal(g.kf.farmAudio.createAudioController, farmAudio.createAudioController);
    assert.equal(g.kf.farmMusic.getSeasonArrangement, farmMusic.getSeasonArrangement);

    // Boot must NOT have written or read ciftlik-audio-v1 yet
    assert.equal(storage.getItem("ciftlik-audio-v1"), null);

    // Open settings and adjust sliders + toggle ambience -> persists ONLY to ciftlik-audio-v1
    const rngBeforeAudio = rngCalls;
    g.document.getElementById("btnSettings").click();
    const volM = g.document.getElementById("volMusic");
    volM.value = "35";
    volM.oninput({ target: volM });
    g.document.getElementById("modalAmbience").click();
    assert.equal(rngCalls, rngBeforeAudio, "Audio controls must consume 0 gameplay RNG");

    const audioPrefs = JSON.parse(storage.getItem("ciftlik-audio-v1"));
    assert.equal(audioPrefs.musicVol, 0.35);
    assert.equal(audioPrefs.ambienceOn, false);

    // Import save with musicOn: false, muted: true -> UI and audio state synchronize
    const baseSave = JSON.parse(JSON.stringify(g.kf.getState()));
    baseSave.musicOn = false;
    baseSave.muted = true;
    const imp = g.kf.api.importSaveCode(JSON.stringify(baseSave));
    assert.equal(imp.ok, true);
    assert.equal(g.document.getElementById("modalMusic").textContent, "Kapalı");
    assert.equal(g.document.getElementById("modalMute").textContent, "Kapalı");

    // Game save ciftlik-v1 must stay schemaVersion 2 with zero audio-slider keys
    const savedGame = JSON.parse(storage.getItem("ciftlik-v1"));
    assert.equal(savedGame.schemaVersion, 2);
    assert.equal(savedGame.musicVol, undefined);
    assert.equal(savedGame.ambienceOn, undefined);

    // Full reset restores default S.musicOn=true, S.muted=false and updates UI cleanly
    g.kf.api.performFullReset();
    assert.equal(g.kf.getState().musicOn, true);
    assert.equal(g.kf.getState().muted, false);
    assert.equal(g.document.getElementById("modalMusic").textContent, "Açık");
    assert.equal(g.document.getElementById("modalMute").textContent, "Açık");
  } finally {
    g.dispose();
  }
});

test("10. Hidden tab and mute suppress and clear queued interaction sounds", () => {
  const { Ctor, instances } = createFakeAudioContextClass();
  const timers = createFakeTimers();
  const world = { seasonKey: "spring", musicOn: true, muted: false };
  let hidden = false;
  const ctrl = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctor, getWorldSnapshot: () => world,
    isDocumentHidden: () => hidden, setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn
  });
  ctrl.unlock();
  assert.equal(ctrl.sfx.coin(), true);
  assert.ok(ctrl.getDiagnostics().layerVoices.sfx > 0);
  hidden = true;
  ctrl.syncState();
  assert.equal(ctrl.getDiagnostics().activeVoices, 0);
  assert.equal(timers.active.size, 0);
  assert.equal(ctrl.sfx.harvest(), false);
  hidden = false;
  ctrl.syncState();
  instances[0].currentTime += 1;
  assert.equal(ctrl.sfx.harvest(), true);
  world.muted = true;
  ctrl.syncState();
  assert.equal(ctrl.getDiagnostics().layerVoices.sfx, 0);
  assert.equal(ctrl.sfx.coin(), false);
  assert.equal(ctrl.getDiagnostics().musicTimerActive, true);
  ctrl.destroy();
});

test("11. Suspended context never queues stale SFX or repeatedly requests resume after denial", async () => {
  const { Ctor, instances } = createFakeAudioContextClass({ initialState: "suspended", rejectResume: true });
  const timers = createFakeTimers();
  const ctrl = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctor, isDocumentHidden: () => false,
    setIntervalFn: timers.setIntervalFn, clearIntervalFn: timers.clearIntervalFn
  });
  ctrl.unlock();
  await Promise.resolve();
  const ctx = instances[0];
  for (let i = 0; i < 5; i++) {
    assert.equal(ctrl.sfx.plant(), false);
    ctrl.musicTick();
    ctrl.ambienceTick();
    ctrl.syncState();
  }
  assert.equal(ctx.resumeCalls, 1);
  assert.equal(ctx.oscillators.length, 0);
  assert.equal(ctx.bufferSources.length, 0);
  assert.equal(timers.active.size, 0);
  assert.equal(ctrl.getDiagnostics().activeVoices, 0);
  // New user gesture succeeds after the browser grants audio permission.
  ctx.resume = () => { ctx.resumeCalls++; ctx.state = "running"; return Promise.resolve(); };
  ctrl.unlock();
  await Promise.resolve();
  assert.equal(ctx.resumeCalls, 2);
  assert.equal(timers.active.size, 2);
  assert.equal(ctrl.sfx.plant(), true);
  ctrl.destroy();
});

// iOS Safari gives no user activation on a touch `pointerdown`: the resume() asked there never settles.
function lockedController() {
  const { Ctor, instances } = createFakeAudioContextClass({ initialState: "suspended" });
  const timers = createFakeTimers();
  const gesture = { active: false };
  const ctrl = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctor, isDocumentHidden: () => false,
    hasUserActivation: () => gesture.active,
    setIntervalFn: timers.setIntervalFn, clearIntervalFn: timers.clearIntervalFn
  });
  ctrl.unlock();
  const ctx = instances[0];
  ctx.resume = () => { ctx.resumeCalls++; return new Promise(() => {}); };
  return { ctrl, ctx, timers, gesture };
}

test("12. A resume() that never settles does not block the next user gesture", async () => {
  const { Ctor, instances } = createFakeAudioContextClass({ initialState: "suspended" });
  const timers = createFakeTimers();
  let active = false;
  const proto = Ctor.prototype, resume = proto.resume;
  proto.resume = function () {
    if (!active) { this.resumeCalls++; return new Promise(() => {}); }
    return resume.call(this);
  };
  const ctrl = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctor, isDocumentHidden: () => false,
    hasUserActivation: () => active,
    setIntervalFn: timers.setIntervalFn, clearIntervalFn: timers.clearIntervalFn
  });
  ctrl.unlock(); // pointerdown: not an activation yet
  active = true;
  ctrl.unlock(); // click
  await Promise.resolve();
  assert.equal(instances[0].resumeCalls, 2);
  assert.equal(instances[0].state, "running");
  assert.equal(timers.active.size, 2);
  assert.equal(ctrl.sfx.plant(), true);
  ctrl.destroy();
});

test("13. While a resume() is pending, nothing outside a user gesture asks again", async () => {
  const { ctrl, ctx, gesture } = lockedController();
  await Promise.resolve(); // let the first resume() settle
  ctx.state = "interrupted";
  ctrl.unlock(); // this one stays pending
  const asked = ctx.resumeCalls;
  assert.equal(asked, 2);
  for (const active of [false, true]) {
    gesture.active = active; // a timer or a tab return must not ride on a recent activation
    ctrl.syncState(true);
    ctrl.syncState();
    ctrl.musicTick();
    ctrl.ambienceTick();
    ctrl.sfx.plant();
  }
  gesture.active = false;
  ctrl.unlock(); // an event without activation
  assert.equal(ctx.resumeCalls, asked);
  ctrl.destroy();
});
