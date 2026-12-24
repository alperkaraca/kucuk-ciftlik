// KF-03B: injected clock, gameplay RNG and visual RNG.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMemoryStorage, createMulberry32 } from "./helpers/game-harness.mjs";

const T0 = 1_760_000_000_000;

function counted(seed) {
  const next = createMulberry32(seed);
  const fn = () => { fn.calls++; return next(); };
  fn.calls = 0;
  return fn;
}

test("game code reaches Date.now and Math.random only at the two runtime defaults", () => {
  const html = fs.readFileSync(path.join(import.meta.dirname, "..", "index.html"), "utf8");
  const uses = html.split("\n").map(l => l.trim()).filter(l => /Date\.now|new Date\b|Math\.random/.test(l) && !l.startsWith("//"));
  assert.deepEqual(uses, [
    "const clockNow=runtime.nowMs||(()=>Date.now());",
    // KF-03D.3 (plan A9): the one fallback of the seed entry port, when crypto is missing.
    "const seedWords=runtime.seedWords||(()=>{try{return Array.from(window.crypto.getRandomValues(new Uint32Array(2)))}catch(e){return [clockNow()>>>0,(Math.random()*0x100000000)>>>0]}});"
  ]);
});

test("confetti draws only from the visual source and never moves the gameplay stream", () => {
  function run(gameSeed, visualSeed) {
    const gameRandom = counted(gameSeed);
    const visualRandom = counted(visualSeed);
    const g = loadGame({ env: { nowMs: () => T0, gameRandom, visualRandom } });
    const before = { game: gameRandom.calls, visual: visualRandom.calls };
    g.document.getElementById("btnClaimDaily").onclick();
    const confetti = g.document.body.children
      .filter(c => c.className === "pop" && String(c.style.left).endsWith("vw"))
      .map(c => c.style.left + " " + c.style.top + " " + c.style.animationDelay);
    const out = {
      confetti,
      state: JSON.stringify(g.kf.getState()),
      gameDraws: gameRandom.calls - before.game,
      visualDraws: visualRandom.calls - before.visual,
      // The gameplay value that would be drawn next.
      nextGameValue: gameRandom()
    };
    g.dispose();
    return out;
  }
  const a = run(1, 100);
  const otherVisual = run(1, 200);
  const otherGame = run(2, 100);

  assert.equal(a.confetti.length, 24);
  assert.equal(a.visualDraws, 72, "24 pieces, 3 draws each");

  assert.notDeepEqual(otherVisual.confetti, a.confetti);
  assert.equal(otherVisual.state, a.state);
  assert.equal(otherVisual.gameDraws, a.gameDraws);
  assert.equal(otherVisual.nextGameValue, a.nextGameValue);

  assert.deepEqual(otherGame.confetti, a.confetti, "gameplay seed does not move confetti");
});

// No env here: this is what a live browser gets.
test("default sources: confetti has its own generator and leaves Math.random alone", () => {
  function run(cryptoSeed) {
    const random = counted(1);
    const crypto = cryptoSeed === undefined ? undefined : {
      getRandomValues(array) { array[0] = cryptoSeed; return array; }
    };
    const g = loadGame({ random, crypto });
    const bootDraws = random.calls;
    g.document.getElementById("btnClaimDaily").onclick();
    const confetti = g.document.body.children
      .filter(c => c.className === "pop" && String(c.style.left).endsWith("vw"))
      .map(c => c.style.left + " " + c.style.top + " " + c.style.animationDelay);
    const out = { confetti, bootDraws, claimDraws: random.calls - bootDraws };
    g.dispose();
    return out;
  }
  const injected = (() => {
    const random = counted(1);
    const g = loadGame({ random, env: { visualRandom: createMulberry32(5) } });
    const calls = random.calls;
    g.dispose();
    return calls;
  })();

  const a = run(100);
  const b = run(200);
  const withoutCrypto = run(undefined);
  for (const result of [a, b, withoutCrypto]) {
    assert.equal(result.confetti.length, 24);
    assert.equal(result.claimDraws, 0, "claiming the daily reward only draws for confetti");
    assert.equal(result.bootDraws, injected, "seeding the visual generator costs no gameplay draw");
  }
  assert.deepEqual(run(100).confetti, a.confetti);
  assert.notDeepEqual(b.confetti, a.confetti, "the seed comes from crypto");
});

// --- Replay of a timestamped action and tick log ---

function buildLog() {
  const log = [];
  let t = T0;
  const add = (ms, op, arg) => { t += ms; log.push({ t, op, arg }); };
  add(10, "claimDaily");
  for (let round = 0; round < 25; round++) {
    add(100, "button", "qPlant");
    add(100, "button", "qWater");
    // Uneven tick spacing on purpose: the log, not a fixed cadence, defines the run.
    for (let i = 0; i < 40; i++) add(i % 7 === 0 ? 1700 : 300, "tick");
    add(100, "clickCritter");
    add(100, "button", "qHarvest");
    add(100, "sellAll");
    for (const animal of ["hen", "cow", "bee"]) add(50, "button", animal);
  }
  return log;
}

function replay(log, { gameSeed = 9, visualSeed = 1, harnessStart = T0 } = {}) {
  let now = T0;
  const past = T0 - 3600_000;
  const storage = createMemoryStorage({
    "ciftlik-v1": JSON.stringify({
      schemaVersion: 2,
      coins: 100_000,
      xp: 30_000,
      plots: Array.from({ length: 16 }, () => ({ open: true, crop: null, at: 0, dur: 0, wet: false })),
      hen: { own: true, eggs: 0, last: past },
      cow: { own: true, milk: 0, last: past },
      up: { auto: 2, irrig: 2, luck: 3, barn: 2, fund: 2 },
      lastSeen: past, lastPass: past, lastAuto: past,
      next: past, nextBulk: past, nextEv: past, seasonUntil: past,
      welcomed: true
    })
  });
  const g = loadGame({
    storage,
    startTime: harnessStart,
    env: { nowMs: () => now, gameRandom: createMulberry32(gameSeed), visualRandom: createMulberry32(visualSeed) }
  });
  const api = g.kf.api;
  const el = id => g.document.getElementById(id);
  for (const { t, op, arg } of log) {
    now = t;
    const S = g.kf.getState();
    if (op === "tick") api.tick();
    else if (op === "button") el(arg).onclick();
    else if (op === "claimDaily") el("btnClaimDaily").onclick();
    else if (op === "clickCritter") { if (S.crow) api.clickPlot(S.crow.i); }
    else if (op === "sellAll") {
      for (let i = S.farmers.length - 1; i >= 0; i--) api.sellTo(i);
      for (const k of Object.keys(S.inv)) api.sellMarket(k);
    } else assert.fail("unknown op " + op);
  }
  const out = { state: JSON.stringify(g.kf.getState()), saved: storage.getItem("ciftlik-v1") };
  g.dispose();
  return out;
}

test("the same timestamped log and seed reproduce the same state", () => {
  const log = buildLog();
  const first = replay(log);
  assert.ok(JSON.parse(first.state).stats.harvested > 50, "the log exercises real play");

  assert.deepEqual(replay(log), first);
  // Neither the host clock nor the visual seed is part of the result.
  assert.deepEqual(replay(log, { harnessStart: T0 + 999_999, visualSeed: 55 }), first);

  assert.notEqual(replay(log, { gameSeed: 10 }).state, first.state, "seed is significant");
  const shifted = log.map((e, i) => (i < 200 ? e : { ...e, t: e.t + 5000 }));
  assert.notEqual(replay(shifted).state, first.state, "timestamps are significant");
});
