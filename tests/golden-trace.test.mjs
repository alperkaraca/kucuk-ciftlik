// KF-03B golden trace. The fixture was recorded from the unmodified c82f69b game code.
//
// Each step stores a digest of the game state, of the stored save, of the status message and of the
// ordered sequence of clock reads (T) and gameplay RNG draws (R). The mocked clock advances 1 ms per
// read, so an added, removed or reordered read also changes stored timestamps.
//
// Confetti is visual. At c82f69b it shared Math.random with the game, so draws made from confetti()
// are served by a separate generator here and are not part of the trace. That keeps the reference
// about gameplay only, both before and after the random sources were split.
//
// Do not re-record to make a failing run pass. Recording refuses to overwrite an existing fixture.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { loadGame, createMemoryStorage, createMulberry32 } from "./helpers/game-harness.mjs";

const FIXTURE = path.join(import.meta.dirname, "fixtures", "golden-trace.json");
const START = 1_760_000_000_000;
const sha = x => createHash("sha256").update(x).digest("hex").slice(0, 16);

function createRun({ seed, initialSave, coverage }) {
  const game = createMulberry32(seed);
  const visual = createMulberry32(seed + 1);
  let sequence = "";
  const steps = [];
  const storage = createMemoryStorage(initialSave ? { "ciftlik-v1": JSON.stringify(initialSave) } : {});
  const g = loadGame({
    startTime: START,
    clockReadStepMs: 1,
    storage,
    onClockRead: () => { sequence += "T"; },
    random: () => {
      if (/\bat confetti\b/.test(new Error().stack)) return visual();
      sequence += "R";
      return game();
    },
    env: { visualRandom: visual }
  });
  const S = () => g.kf.getState();
  const api = g.kf.api;
  const el = id => g.document.getElementById(id);
  function mark(label) {
    steps.push({
      label,
      state: sha(JSON.stringify(S())),
      saved: sha(String(storage.getItem("ciftlik-v1"))),
      message: sha(el("msg").textContent),
      sequence: sha(sequence),
      reads: sequence.split("T").length - 1,
      draws: sequence.split("R").length - 1,
      coins: S().coins,
      xp: S().xp
    });
    sequence = "";
  }
  function ticks(count, stepMs, onTick) {
    for (let i = 0; i < count; i++) {
      g.advance(stepMs);
      api.tick();
      const s = S();
      if (s.ev) coverage.add("ev:" + s.ev.k);
      if (s.crow) coverage.add("critter:" + s.crow.kind);
      if (s.farmers.some(f => f.bulk)) coverage.add("bulk-order");
      if (s.farmers.some(f => !f.bulk)) coverage.add("farmer-order");
      if (onTick) onTick(i);
    }
  }
  mark("boot");
  return { g, S, api, el, mark, ticks, steps, coverage };
}

// A new player's first minutes.
function newGame(coverage) {
  const r = createRun({ seed: 42, coverage });
  const { S, api, el, mark, ticks } = r;
  el("okWelcome").onclick?.();
  for (let i = 0; i < 4; i++) api.clickPlot(i);
  mark("plant");
  S().tool = "water";
  for (let i = 0; i < 4; i++) api.clickPlot(i);
  S().tool = "wheat";
  mark("water");
  ticks(40, 300);
  for (let i = 0; i < 4; i++) api.clickPlot(i);
  api.sellMarket("wheat");
  mark("harvest-sell");
  for (let round = 0; round < 30; round++) {
    el("qPlant").onclick();
    el("qWater").onclick();
    ticks(34, 300);
    el("qHarvest").onclick();
    for (let i = S().farmers.length - 1; i >= 0; i--) api.sellTo(i);
    api.sellMarket("wheat");
    api.clickPlot(S().plots.findIndex(p => !p.open));
    mark("round-" + round);
  }
  r.g.dispose();
  return r.steps;
}

// An established farm returning after two hours: steward, animals, workshop, evolution, prestige.
function establishedFarm(coverage) {
  const past = START - 2 * 3600_000;
  const r = createRun({
    seed: 7,
    coverage,
    initialSave: {
      schemaVersion: 2,
      coins: 5_000_000,
      xp: 40_000,
      plots: Array.from({ length: 16 }, (_, i) => ({
        open: true, crop: i < 8 ? "carrot" : null, at: past, dur: i < 8 ? 20_000 : 0, wet: false
      })),
      gh: { own: true, plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true })) },
      hen: { own: true, eggs: 0, last: past },
      cow: { own: true, milk: 0, last: past },
      bee: { own: false, honey: 0, last: 0 },
      up: { auto: 3, irrig: 3, luck: 4, barn: 4, fund: 3, call: 2, coop: 2 },
      steward: {
        plantCrop: "wheat", collectEggs: true, collectMilk: true, collectHoney: true,
        autoWater: true, minCoins: 50, fieldPlan: [["wheat", 6], ["carrot", 4]], plantGreenhouse: true
      },
      lastSeen: past, lastPass: past, lastAuto: past,
      next: past, nextBulk: past, nextEv: past, seasonUntil: past,
      welcomed: true
    }
  });
  const { g, S, api, el, mark, ticks } = r;
  if (el("offBody").innerHTML.includes("yoktun")) coverage.add("offline");

  api.switchTab("workshop");
  el("bee").onclick();
  api.buyUp("fert");
  el("btnClaimDaily").onclick();
  coverage.add("daily:" + S().daily.streak);
  mark("setup");

  for (let round = 0; round < 60; round++) {
    const gen = S().gen.length;
    const crafted = S().stats.crafted;
    const deals = S().stats.deals;
    ticks(120, 500, () => {
      const crow = S().crow;
      // Click every other round; in the rest, let critters expire.
      if (crow && round % 2 === 0) {
        coverage.add("clicked:" + crow.kind);
        api.clickPlot(crow.i);
      }
    });
    if (round % 3 === 0) {
      S().tool = "pumpkin";
      el("qPlant").onclick();
      el("qWater").onclick();
      for (let i = 0; i < 4; i++) api.clickGh(i);
    }
    el("qHarvest").onclick();
    for (const animal of ["hen", "cow", "bee"]) el(animal).onclick();
    for (let i = 0; i < g.kf.getCatalogs().RECIPES.length; i++) api.craft(i, 1);
    for (let i = S().farmers.length - 1; i >= 0; i--) api.sellTo(i);
    if (round % 4 === 3) {
      for (const k of Object.keys(S().inv)) api.sellMarket(k);
      for (const k of Object.keys(S().prod)) api.sellProd(k);
    }
    if (S().gen.length > gen) coverage.add("evolve");
    if (S().stats.crafted > crafted) coverage.add("craft");
    if (S().stats.deals > deals) coverage.add("deal");
    mark("round-" + round);
  }

  const set = S().set;
  api.landClick();
  api.landClick();
  if (S().set > set) coverage.add("prestige");
  ticks(40, 300);
  mark("prestige");

  el("btnExport").onclick();
  const code = el("saveBox").value;
  assert.equal(api.importSaveCode(code).ok, true);
  ticks(40, 300);
  mark("import");

  api.performFullReset();
  ticks(40, 300);
  mark("reset");
  g.dispose();
  return r.steps;
}

const REQUIRED_COVERAGE = [
  "ev:rain", "ev:fair", "ev:butterfly",
  "critter:crow", "critter:butterfly", "critter:mole",
  "clicked:crow", "clicked:butterfly", "clicked:mole",
  "bulk-order", "farmer-order", "offline", "daily:1", "evolve", "craft", "deal", "prestige"
];

test("golden trace: gameplay matches the recorded c82f69b behavior", () => {
  const coverage = new Set();
  const actual = { newGame: newGame(coverage), establishedFarm: establishedFarm(coverage) };
  const missing = REQUIRED_COVERAGE.filter(k => !coverage.has(k));
  assert.deepEqual(missing, [], "the scenarios no longer exercise these paths");

  if (process.env.KF_RECORD_GOLDEN === "1") {
    fs.writeFileSync(FIXTURE, JSON.stringify(actual, null, 1) + "\n", { flag: "wx" });
    return;
  }
  const expected = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  for (const name of Object.keys(expected)) {
    assert.equal(actual[name].length, expected[name].length, `${name}: step count`);
    expected[name].forEach((step, i) => {
      assert.deepEqual(actual[name][i], step, `${name} step ${i} (${step.label})`);
    });
  }
});
