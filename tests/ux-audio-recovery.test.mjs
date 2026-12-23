// iOS Safari can leave an AudioContext silent after a screen lock or a trip to the background: the
// state may even read "running" while currentTime no longer moves. On an iPhone 13, suspend() then
// resume() inside a click brought it back. The fake context below stands in for those states.
import test from "node:test";
import assert from "node:assert/strict";
import * as farmAudio from "../src/ui/farm-audio.mjs";
import * as farmMusic from "../src/ui/farm-music.mjs";
import { loadGame } from "./helpers/game-harness.mjs";

const invalidState = () => Object.assign(new Error("Failed to start the audio device"), { name: "InvalidStateError" });
const flush = () => new Promise(resolve => setImmediate(resolve));

function fakeAudio(init) {
  const made = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, gain: param(), frequency: param(), Q: param() });
  class Ctx {
    constructor() {
      Object.assign(this, { state: "suspended", currentTime: 0, sampleRate: 8000, destination: node(), onstatechange: null, frozen: false, calls: [], voices: 0 });
      // By default both calls work, and a suspend/resume pair restarts a stopped clock.
      this.onResume = () => { this.set("running"); return Promise.resolve(); };
      this.onSuspend = () => { this.frozen = false; this.set("suspended"); return Promise.resolve(); };
      init?.(this);
      made.push(this);
    }
    set(state) { if (state !== this.state) { this.state = state; this.onstatechange?.(); } }
    resume() { this.calls.push("resume"); return this.onResume(); }
    suspend() { this.calls.push("suspend"); return this.onSuspend(); }
    close() { this.state = "closed"; return Promise.resolve(); }
    createOscillator() { this.voices++; return node(); }
    createBufferSource() { this.voices++; return node(); }
    createGain() { return node(); }
    createBiquadFilter() { return node(); }
    createBuffer(channels, length) { return { duration: 2, getChannelData: () => new Float32Array(length) }; }
  }
  return { Ctx, made };
}

function rig(world = {}, init) {
  const { Ctx, made } = fakeAudio(init);
  const snapshot = { seasonKey: "spring", isRain: false, musicOn: true, muted: false, ...world };
  const timers = new Map();
  let wall = 0, hidden = false, active = true, nextId = 0;
  const audio = farmAudio.createAudioController({
    getAudioContextCtor: () => Ctx, getWorldSnapshot: () => snapshot, isDocumentHidden: () => hidden,
    hasUserActivation: () => active, nowMs: () => wall,
    setIntervalFn: (fn, ms) => { timers.set(++nextId, { fn, ms, due: wall + ms }); return nextId; },
    clearIntervalFn: id => timers.delete(id)
  });
  const r = {
    audio, snapshot, timers, made,
    get ctx() { return made[0]; },
    calls() { return made[0].calls.splice(0); },
    // Wall time passes; the audio clock moves only when the context runs and is not stopped.
    play(ms) {
      for (let spent = 0; spent < ms; spent += 100) {
        wall += 100;
        if (made[0]?.state === "running" && !made[0].frozen) made[0].currentTime += 0.1;
        for (const t of [...timers.values()]) if (wall >= t.due) { t.due += t.ms; t.fn(); }
      }
    },
    idle(ms) { wall += ms; if (made[0].state === "running" && !made[0].frozen) made[0].currentTime += ms / 1000; },
    hide() { hidden = true; audio.syncState(false); },
    show() { hidden = false; audio.syncState(true); },
    // A tap as iOS delivers it: pointerdown without activation, then an activating click.
    async tap() { active = false; audio.unlock("pointerdown"); active = true; audio.unlock("click"); await flush(); },
    async start() { await r.tap(); r.play(2000); r.calls(); return r; },
    setActive(value) { active = value; },
    get active() { return active; },
    oneOfEach() {
      const d = audio.getDiagnostics();
      assert.equal(made.length, 1, "one context");
      assert.equal(timers.size, Number(d.musicTimerActive) + Number(d.ambienceTimerActive), "no orphan timer");
      assert.ok(d.activeVoices <= farmAudio.MAX_CONCURRENT_VOICES);
      return d;
    }
  };
  return r;
}

// The measured failure: back from the lock screen, state "running", clock standing still.
async function frozenReturn(world) {
  const r = await rig(world).start();
  r.hide(); r.play(5000);
  r.ctx.frozen = true;
  r.show();
  r.play(1500);
  r.calls();
  return r;
}

test("recovery: a running context with a stopped clock gets suspend() then resume() in the same tap", async () => {
  const r = await frozenReturn();
  r.ctx.onSuspend = () => { r.ctx.frozen = false; return new Promise(() => {}); }; // resume() must not wait for it
  r.setActive(true);
  r.audio.unlock("click");
  assert.deepEqual(r.ctx.calls, ["suspend", "resume"]);
  await flush();
  const before = r.ctx.voices;
  r.play(3000);
  assert.ok(r.ctx.voices > before, "music is scheduled again");
  const d = r.oneOfEach();
  assert.ok(d.musicTimerActive && d.ambienceTimerActive);
  assert.equal(r.audio.sfx.plant(), true);
  r.audio.destroy();
});

test("recovery: a healthy background return is left alone, also after a short pause of the clock", async () => {
  const r = await rig().start();
  for (const pause of [0, 500, 900]) {
    r.hide(); r.play(5000);
    r.ctx.frozen = pause > 0;
    r.show();
    await r.tap();
    r.play(pause);
    await r.tap();
    r.ctx.frozen = false;
    r.play(2000);
    await r.tap();
  }
  assert.deepEqual(r.calls(), []);
  r.oneOfEach();
  r.audio.destroy();
});

test("recovery: a clock that stood still while hidden is not judged at the moment of return", async () => {
  const r = await rig().start();
  r.audio.sfx.plant(); // the last look at the clock before the screen locks
  r.hide();
  r.ctx.frozen = true;
  r.play(5000);
  r.show();
  await r.tap();
  assert.deepEqual(r.calls(), []);
  r.audio.destroy();
});

test("recovery: a long healthy stretch with every sound off needs no recovery", async () => {
  const r = await rig({ musicOn: false, muted: true }).start();
  r.audio.setAmbienceEnabled(false);
  r.idle(60000);
  await r.tap();
  r.idle(60000);
  await r.tap();
  assert.deepEqual(r.calls(), []);
  r.audio.destroy();
});

test("recovery: the first unlock never suspends, however long its resume() takes", async () => {
  const r = rig({}, ctx => { ctx.onResume = () => new Promise(() => {}); });
  r.setActive(false);
  r.audio.unlock("pointerdown");
  r.play(5000);
  await r.tap();
  r.play(5000);
  await r.tap();
  assert.ok(!r.ctx.calls.includes("suspend"), r.ctx.calls.join());
  r.audio.destroy();
});

test("recovery: interrupted with InvalidStateError asks resume() first and suspends only if that does not help", async () => {
  const r = await rig().start();
  r.hide(); r.play(3000);
  r.ctx.set("interrupted");
  r.ctx.onResume = () => Promise.reject(invalidState());
  r.show();
  await flush();
  assert.deepEqual(r.calls(), ["resume"], "the visibility change asks once");
  await r.tap();
  assert.deepEqual(r.calls(), ["resume", "resume"], "inside the grace period: pointerdown and click only resume");
  r.play(1500);
  // As on iOS: a resume() without activation stays pending, the one in the click takes.
  r.ctx.onResume = () => r.active ? (r.ctx.set("running"), Promise.resolve()) : new Promise(() => {});
  await r.tap();
  assert.deepEqual(r.calls(), ["resume", "suspend", "resume"], "the order measured on the device");
  r.play(1000);
  assert.ok(r.oneOfEach().musicTimerActive);
  r.audio.destroy();
});

test("recovery: resume() succeeds, the state reads running, the clock stays still -> next tap recovers", async () => {
  const r = await rig().start();
  r.hide(); r.play(3000);
  r.ctx.set("suspended");
  r.ctx.frozen = true;
  r.ctx.onResume = () => Promise.reject(invalidState());
  r.show();
  await flush();
  r.ctx.onResume = () => { r.ctx.set("running"); return Promise.resolve(); };
  await r.tap();
  assert.equal(r.ctx.state, "running");
  r.calls();
  r.play(1500);
  await r.tap();
  assert.deepEqual(r.calls(), ["suspend", "resume"]);
  r.play(1000);
  assert.equal(r.audio.sfx.harvest(), true);
  r.audio.destroy();
});

test("recovery: rejected or throwing suspend()/resume() stays quiet and a later tap tries again", async () => {
  const r = await frozenReturn();
  r.ctx.onSuspend = () => Promise.reject(invalidState());
  r.ctx.onResume = () => { throw invalidState(); };
  await r.tap();
  assert.deepEqual(r.calls(), ["suspend", "resume"]);
  r.play(1500);
  r.ctx.onSuspend = () => { throw invalidState(); };
  r.ctx.onResume = () => Promise.reject(invalidState());
  await r.tap();
  assert.deepEqual(r.calls(), ["suspend", "resume"]);
  r.audio.destroy();
});

test("recovery: a hung resume() does not lock recovery, concurrent taps do not stack it, late settling is harmless", async () => {
  const r = await frozenReturn();
  const settle = [];
  r.ctx.onSuspend = () => Promise.resolve(); // the clock stays stopped
  r.ctx.onResume = () => new Promise(resolve => settle.push(resolve));
  await r.tap();
  await r.tap();
  r.play(300);
  await r.tap();
  assert.equal(r.calls().filter(c => c === "suspend").length, 1, "one attempt per second");
  r.play(1500);
  await r.tap();
  assert.deepEqual(r.calls(), ["suspend", "resume"]);
  r.ctx.frozen = false;
  settle.forEach(resolve => resolve());
  await flush();
  r.play(2000);
  const d = r.oneOfEach();
  assert.ok(d.musicTimerActive && d.ambienceTimerActive);
  assert.deepEqual(r.calls(), []);
  r.audio.destroy();
});

test("recovery: repeated locks and taps keep one context, one timer each and no pile of voices", async () => {
  const r = await rig().start();
  for (let i = 0; i < 10; i++) {
    r.hide(); r.play(2000);
    r.ctx.frozen = true;
    r.show();
    const before = r.ctx.voices;
    r.play(3000);
    assert.equal(r.ctx.voices, before, "nothing is scheduled on a clock that has not moved since the return");
    r.calls();
    await r.tap();
    await r.tap();
    assert.deepEqual(r.calls(), ["suspend", "resume"], `cycle ${i}`);
    r.play(1500);
    r.oneOfEach();
  }
  r.audio.destroy();
});

test("recovery: a clock that stops while the page is visible stops new voices within a second", async () => {
  const r = await rig().start();
  r.ctx.frozen = true;
  r.play(1200);
  const before = r.ctx.voices;
  r.play(5000);
  assert.equal(r.ctx.voices, before);
  assert.equal(r.audio.sfx.coin(), false);
  assert.deepEqual(r.calls(), [], "timers never suspend or resume");
  r.audio.destroy();
});

test("recovery: a context that returns to running by itself starts sounding once its clock moves", async () => {
  const r = await rig().start();
  r.hide(); r.play(2000);
  r.ctx.set("interrupted");
  r.ctx.onResume = () => Promise.reject(invalidState());
  r.show();
  await flush();
  r.calls();
  assert.equal(r.timers.size, 0);
  r.ctx.frozen = true;
  r.ctx.set("running");
  const before = r.ctx.voices;
  r.play(2000);
  assert.ok(r.oneOfEach().musicTimerActive);
  assert.equal(r.ctx.voices, before, "still standing");
  r.ctx.frozen = false;
  r.play(3000);
  assert.ok(r.ctx.voices > before);
  assert.deepEqual(r.calls(), [], "no resume() or suspend() without a tap");
  r.hide();
  r.ctx.set("interrupted");
  r.ctx.set("running");
  assert.equal(r.timers.size, 0, "a hidden page starts nothing");
  r.audio.destroy();
});

test("recovery: switched-off sound stays off", async () => {
  const r = await frozenReturn({ musicOn: false, muted: true });
  r.audio.setAmbienceEnabled(false);
  const before = r.ctx.voices;
  await r.tap();
  r.play(3000);
  assert.equal(r.ctx.voices, before);
  assert.equal(r.timers.size, 0);
  assert.equal(r.audio.sfx.plant(), false);
  r.audio.destroy();
});

test("recovery: only an activating click or key press on a visible page may recover", async () => {
  const r = await frozenReturn();
  r.setActive(true);
  r.audio.unlock("pointerdown"); // iOS may still report activation from the previous tap
  r.setActive(false);
  r.audio.unlock("click");
  r.hide();
  r.setActive(true);
  r.audio.unlock("click");
  assert.ok(!r.ctx.calls.includes("suspend"), r.ctx.calls.join());
  r.show();
  r.play(1500);
  r.calls();
  r.audio.unlock("keydown");
  assert.deepEqual(r.ctx.calls, ["suspend", "resume"]);
  r.audio.destroy();
});

test("recovery: a destroyed controller never touches the context again", async () => {
  const r = await frozenReturn();
  r.audio.destroy();
  r.ctx.state = "running";
  r.ctx.onstatechange?.();
  await r.tap();
  assert.equal(r.ctx.onstatechange, null);
  assert.deepEqual(r.calls(), []);
  assert.equal(r.timers.size, 0);
});

test("page: the tap's event type reaches the controller, and a tab that lost the farm recovers nothing", async () => {
  const { Ctx, made } = fakeAudio();
  const events = [];
  let controller, wall = 0;
  const g = loadGame({
    farmMusic,
    farmAudio: {
      ...farmAudio,
      createAudioController: options => {
        controller = farmAudio.createAudioController({
          ...options, getAudioContextCtor: () => Ctx, hasUserActivation: () => true, nowMs: () => wall,
          setIntervalFn: () => 1, clearIntervalFn: () => {} // no real timer may outlive a failed assertion
        });
        return { ...controller, unlock: type => { events.push(type); return controller.unlock(type); } };
      }
    }
  });
  const click = () => g.dispatchWindow("click", { isTrusted: true });
  g.dispatchWindow("pointerdown", { isTrusted: true });
  click();
  g.dispatchWindow("click", { isTrusted: false });
  assert.deepEqual(events, ["pointerdown", "click"]);
  await flush();
  g.storage.setItem("ciftlik-v1", "{}"); // another tab wrote the farm
  assert.equal(g.kf.api.save().ok, false);
  assert.equal(controller.getDiagnostics().destroyed, true);
  made[0].calls.length = 0;
  wall += 5000;
  click();
  assert.deepEqual(made[0].calls, []);
  g.dispose();
});
