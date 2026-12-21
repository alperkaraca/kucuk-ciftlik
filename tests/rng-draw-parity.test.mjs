// KF-03D.0: how many gameplay draws every action makes today, accepted and refused, and which core
// function makes them. Plan: strategy/KF-03D_plan.md §1.2 and §9.2.
//
// This pins the CURRENT behaviour so that KF-03D.3 (binding the draws to named streams) can be
// shown not to move a single draw in compatibility mode. If a number here is wrong, fix the test,
// not the game. The sites map onto the planned streams; the map is part of the table.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createDriver, createMulberry32, freshState, NOW, clone } from "./helpers/core-driver.mjs";
import { STREAM_OF_SITE as STREAM } from "./helpers/draw-streams.mjs";

const streamTally = d => {
  const out = {};
  for (const { site } of d.rng.draws) out[STREAM[site] ?? `UNMAPPED:${site}`] = (out[STREAM[site] ?? `UNMAPPED:${site}`] || 0) + 1;
  return out;
};

const ripe_ = () => ({ open: true, crop: "wheat", at: 0, dur: 1000, wet: false });
const ripe = () => ({ open: true, crop: "wheat", at: 0, dur: 1000, wet: false });
const empty = () => ({ open: true, crop: null, at: 0, dur: 0, wet: false });
// A full quest board, so that a tick does not draw quests unless a row is about quests.
const QUEST_BOARD = (() => {
  const d = createDriver({ state: freshState({ quests: [] }), source: createMulberry32(5) });
  d.flow.ensureQuests();
  return d.state.quests;
})();
const state = (extra = {}) => freshState({ quests: clone(QUEST_BOARD), nextEv: 1e18, nextBulk: 1e18, next: 1e18, seasonUntil: 1e18, ...extra });
const withPlot = (plot, extra = {}) => { const s = state(extra); s.plots[0] = plot; return s; };
// Steward level 3 on, a plan of four wheat plots, `ripe` plots ready to harvest.
const stewardState = (ripe, extra = {}) => {
  const s = state({ coins: 1000, autoOn: true, lastAuto: 0, steward: { plantCrop: "wheat", fieldPlan: [["wheat", 4]] }, ...extra });
  s.up = { ...s.up, auto: 3 };
  for (let i = 0; i < ripe; i++) s.plots[i] = ripe_();
  return s;
};
const seeded = seed => ({ source: createMulberry32(seed) });

// Each row: an action run through the real flow with a labelled random source.
//   draws:  { site: count } exactly, in total
//   after:  checked on the driver once the action ran (what was refused or kept)
const ROWS = [
  // --- harvest -----------------------------------------------------------------------------
  { id: "harvest field, ripe", stream: "harvest",
    make: () => createDriver({ state: withPlot(ripe()) }),
    run: d => d.flow.harvest({ greenhouse: false, index: 0, announce: true }),
    draws: { "economy-actions#beginFieldHarvest": 1, "economy-actions#finishFieldHarvest": 1 },
    after: d => assert.equal(d.state.plots[0].crop, null) },
  { id: "harvest greenhouse, ripe", stream: "harvest",
    make: () => { const s = state(); s.gh.own = true; s.gh.plots[0] = { crop: "wheat", at: 0, dur: 1000, wet: true }; return createDriver({ state: s }); },
    run: d => d.flow.harvest({ greenhouse: true, index: 0, announce: true }),
    draws: { "economy-actions#beginGreenhouseHarvest": 1, "economy-actions#finishGreenhouseHarvest": 1 },
    after: d => assert.equal(d.state.gh.plots[0].crop, null) },
  { id: "harvest refused: empty plot", stream: "harvest",
    make: () => createDriver({ state: withPlot(empty()) }),
    run: d => d.flow.harvest({ greenhouse: false, index: 0, announce: true }), draws: {} },
  { id: "harvest refused: locked plot", stream: "harvest",
    make: () => createDriver({ state: withPlot({ ...ripe(), open: false }) }),
    run: d => d.flow.harvest({ greenhouse: false, index: 0, announce: true }), draws: {} },
  { id: "harvest refused: not ripe", stream: "harvest",
    make: () => createDriver({ state: withPlot({ open: true, crop: "wheat", at: NOW, dur: 1e9, wet: false }) }),
    run: d => d.flow.harvest({ greenhouse: false, index: 0, announce: true }), draws: {} },
  { id: "harvest refused: plot index out of range", stream: "harvest",
    make: () => createDriver({ state: state() }),
    run: d => d.flow.harvest({ greenhouse: false, index: 999, announce: true }), draws: {} },
  { id: "harvest: invalid first sample (begin refuses after drawing)", stream: "harvest",
    make: () => createDriver({ state: withPlot(ripe()), rolls: [Number.NaN] }),
    run: d => d.flow.harvest({ greenhouse: false, index: 0, announce: true }),
    draws: { "economy-actions#beginFieldHarvest": 1 },
    after: d => { assert.equal(d.state.plots[0].crop, "wheat"); assert.equal(d.state.inv.wheat, 0); } },
  { id: "harvest: invalid second sample (stock kept, plot not emptied)", stream: "harvest",
    make: () => createDriver({ state: withPlot(ripe()), rolls: [0.99, Number.NaN] }),
    run: d => d.flow.harvest({ greenhouse: false, index: 0, announce: true }),
    draws: { "economy-actions#beginFieldHarvest": 1, "economy-actions#finishFieldHarvest": 1 },
    after: d => { assert.equal(d.state.inv.wheat, 1); assert.equal(d.state.plots[0].crop, "wheat", "begin was applied, finish was not"); } },
  { id: "harvest: finish refused as PLOT_CROP_MISMATCH draws nothing", stream: "harvest",
    // The plot changes between the stages, as a quest-driven catalog change could do.
    make: () => createDriver({
      state: withPlot(ripe()),
      onEmit: (type, _data, d) => { if (type === "harvest-yield") d.state.plots[0].crop = "carrot"; }
    }),
    run: d => d.flow.harvest({ greenhouse: false, index: 0, announce: true }),
    draws: { "economy-actions#beginFieldHarvest": 1 },
    after: d => assert.equal(d.state.plots[0].crop, "carrot") },
  { id: "harvest all: two ripe field plots, one greenhouse plot", stream: "harvest",
    make: () => { const s = state(); s.plots[0] = ripe(); s.plots[1] = ripe(); s.gh.own = true; s.gh.plots[0] = { crop: "wheat", at: 0, dur: 1000, wet: true }; return createDriver({ state: s }); },
    run: d => d.flow.harvestAll(),
    draws: { "economy-actions#beginFieldHarvest": 2, "economy-actions#finishFieldHarvest": 2, "economy-actions#beginGreenhouseHarvest": 1, "economy-actions#finishGreenhouseHarvest": 1 } },
  { id: "harvest all: nothing ripe", stream: "harvest",
    make: () => createDriver({ state: state() }), run: d => d.flow.harvestAll(), draws: {} },

  // --- plant -------------------------------------------------------------------------------
  { id: "plant: tool on an empty open plot", stream: "plant",
    make: () => createDriver({ state: withPlot(empty(), { coins: 1000 }) }),
    run: d => d.flow.interactPlot(0, { tool: "wheat" }),
    draws: { "actions#plantFieldPlot": 1 }, after: d => assert.equal(d.state.plots[0].crop, "wheat") },
  { id: "plant refused: not enough coins", stream: "plant",
    make: () => createDriver({ state: withPlot(empty(), { coins: 0 }) }),
    run: d => d.flow.interactPlot(0, { tool: "wheat" }), draws: {}, after: d => assert.equal(d.state.plots[0].crop, null) },
  { id: "plant refused: plot locked", stream: "plant",
    make: () => createDriver({ state: withPlot({ ...empty(), open: false }, { coins: 1000 }) }),
    run: d => d.flow.interactPlot(0, { tool: "wheat" }), draws: {} },
  { id: "plant refused: plot occupied", stream: "plant",
    make: () => createDriver({ state: withPlot({ open: true, crop: "wheat", at: NOW, dur: 1e9, wet: false }, { coins: 1000 }) }),
    run: d => d.flow.interactPlot(0, { tool: "carrot" }), draws: {} },
  { id: "plant: invalid sample (drawn, then refused, plot stays empty)", stream: "plant",
    make: () => createDriver({ state: withPlot(empty(), { coins: 1000 }), rolls: [Number.NaN] }),
    run: d => d.flow.interactPlot(0, { tool: "wheat" }),
    draws: { "actions#plantFieldPlot": 1 }, after: d => { assert.equal(d.state.plots[0].crop, null); assert.equal(d.state.coins, 1000); } },
  { id: "plant all: 4 open empty plots, coins for all", stream: "plant",
    make: () => createDriver({ state: state({ coins: 1000 }) }), run: d => d.flow.plantAll("wheat"),
    draws: { "actions#plantFieldPlot": 4 } },
  { id: "plant all: coins for exactly two", stream: "plant",
    make: () => createDriver({ state: state({ coins: 10 }) }), run: d => d.flow.plantAll("wheat"),
    draws: { "actions#plantFieldPlot": 2 } },
  { id: "plant greenhouse plot: no draw", stream: "plant",
    make: () => { const s = state({ coins: 1000 }); s.gh.own = true; return createDriver({ state: s }); },
    run: d => d.flow.interactGreenhouse(0, { tool: "wheat" }), draws: {} },

  // --- steward (auto farm) -------------------------------------------------------------------
  { id: "steward tick: 2 ripe plots harvested, then 4 open plots replanted", stream: "harvest",
    make: () => createDriver({ state: stewardState(2) }), run: d => d.flow.tick(),
    draws: { "economy-actions#beginFieldHarvest": 2, "economy-actions#finishFieldHarvest": 2, "actions#plantFieldPlot": 4 },
    streams: ["harvest", "plant"] },
  { id: "steward tick: nothing ripe, 4 empty plots replanted", stream: "plant",
    make: () => createDriver({ state: stewardState(0) }), run: d => d.flow.tick(),
    draws: { "actions#plantFieldPlot": 4 } },
  { id: "steward tick: no coins -> nothing harvested or planted, nothing drawn", stream: "plant",
    make: () => createDriver({ state: stewardState(0, { coins: 0 }) }), run: d => d.flow.tick(), draws: {} },
  { id: "steward tick: planting paused -> nothing drawn", stream: "plant",
    make: () => createDriver({ state: stewardState(0, { steward: { plantCrop: "wheat", fieldPlan: [["wheat", 4]], plantPaused: true } }) }), run: d => d.flow.tick(), draws: {} },
  { id: "steward switched off -> nothing drawn even with ripe plots", stream: "harvest",
    make: () => createDriver({ state: stewardState(2, { autoOn: false }) }), run: d => d.flow.tick(), draws: {} },

  // --- orders ------------------------------------------------------------------------------
  { id: "bulk order created", stream: "orders",
    make: () => createDriver({ state: state() }), run: d => d.flow.spawnBulkOrder(),
    draws: { "scheduler-actions#createBulkOrder": 3 }, after: d => assert.ok(d.state.farmers.some(f => f.bulk)) },
  { id: "bulk order refused: one already active (nothing drawn)", stream: "orders",
    make: () => createDriver({ state: state({ farmers: [{ n: "x", bulk: true, crop: "wheat", q: 1, pay: 1, until: NOW + 1e6, dur: 1e6 }] }) }),
    run: d => d.flow.spawnBulkOrder(), draws: {} },
  { id: "bulk order refused: nothing deliverable (all three drawn first)", stream: "orders",
    make: () => createDriver({ state: state({ coins: 0, farmers: [] }) }), run: d => d.flow.spawnBulkOrder(),
    draws: { "scheduler-actions#createBulkOrder": 3 }, after: d => assert.equal(d.state.farmers.length, 0) },
  { id: "bulk order: invalid second sample", stream: "orders",
    make: () => createDriver({ state: state(), rolls: [0.5, Number.NaN] }), run: d => d.flow.spawnBulkOrder(),
    draws: { "scheduler-actions#createBulkOrder": 2 } },
  { id: "farmer order created (no workshop product: no product-chance draw)", stream: "orders",
    make: () => createDriver({ state: state({ farmers: [] }) }), run: d => d.flow.spawnFarmerOrder(),
    draws: { "scheduler-actions#createFarmerOrder": 3 }, after: d => assert.equal(d.state.farmers.length, 1) },
  { id: "farmer order created (a hen, so a workshop product is orderable: product-chance draw too)", stream: "orders",
    make: () => createDriver({ state: state({ farmers: [], hen: { own: true, eggs: 0, last: 0 }, prod: { egg: 10, milk: 10 } }) }), run: d => d.flow.spawnFarmerOrder(),
    draws: { "scheduler-actions#createFarmerOrder": 4 }, after: d => assert.equal(d.state.farmers.length, 1) },
  { id: "farmer order refused: capacity full (nothing drawn)", stream: "orders",
    make: () => createDriver({ state: state({ farmers: [{ n: "a" }, { n: "b" }, { n: "c" }] }) }), run: d => d.flow.spawnFarmerOrder(), draws: {} },
  { id: "farmer order refused: duplicate name (farmer drawn first, then refused)", stream: "orders",
    make: () => {
      // Learn which farmer a first draw of 0.25 picks, then make that farmer present.
      const probe = createDriver({ state: state({ farmers: [] }), rolls: [0.25] });
      probe.flow.spawnFarmerOrder();
      return createDriver({ state: state({ farmers: [{ n: probe.state.farmers[0].n }] }), rolls: [0.25] });
    },
    run: d => d.flow.spawnFarmerOrder(),
    draws: { "scheduler-actions#createFarmerOrder": 1 }, after: d => assert.equal(d.state.farmers.length, 1) },
  { id: "farmer order refused: nothing deliverable (all drawn first)", stream: "orders",
    make: () => createDriver({ state: state({ coins: 0, farmers: [] }) }), run: d => d.flow.spawnFarmerOrder(),
    draws: { "scheduler-actions#createFarmerOrder": 3 }, after: d => assert.equal(d.state.farmers.length, 0) },
  { id: "tick: bulk order due -> order (3) and next time (1)", stream: "orders",
    make: () => createDriver({ state: state({ nextBulk: 0 }) }), run: d => d.flow.tick(),
    draws: { "scheduler-actions#createBulkOrder": 3, "scheduler-actions#scheduleNextBulkOrder": 1 } },
  { id: "tick: bulk order due but one active -> only the next time is drawn", stream: "orders",
    make: () => createDriver({ state: state({ nextBulk: 0, farmers: [{ n: "x", bulk: true, crop: "wheat", q: 1, pay: 1, until: NOW + 1e6, dur: 1e6 }] }) }),
    run: d => d.flow.tick(), draws: { "scheduler-actions#scheduleNextBulkOrder": 1 } },
  { id: "tick: farmer order due but capacity full -> only the next time is drawn", stream: "orders",
    make: () => createDriver({ state: state({ next: 0, farmers: [{ n: "a", until: NOW + 1e9 }, { n: "b", until: NOW + 1e9 }, { n: "c", until: NOW + 1e9 }] }) }),
    run: d => d.flow.tick(), draws: { "scheduler-actions#scheduleNextFarmerOrder": 1 } },
  { id: "tick: farmer order due -> order (3) and next time (1)", stream: "orders",
    make: () => createDriver({ state: state({ next: 0, farmers: [] }) }), run: d => d.flow.tick(),
    draws: { "scheduler-actions#createFarmerOrder": 3, "scheduler-actions#scheduleNextFarmerOrder": 1 } },

  // --- world: hot crops, seasons, events, critters -----------------------------------------
  { id: "hot crops rolled (level 1: two picks)", stream: "world",
    make: () => createDriver({ state: state() }), run: d => d.flow.rollHot(),
    draws: { "world-actions#rollHotCrops": 2 }, after: d => assert.equal(d.state.hot.length, 2) },
  { id: "tick: season change -> hot crops rolled", stream: "world",
    make: () => createDriver({ state: state({ seasonUntil: 0 }) }), run: d => d.flow.tick(),
    draws: { "world-actions#rollHotCrops": 2 } },
  { id: "tick: nothing due draws nothing", stream: "world",
    make: () => createDriver({ state: state() }), run: d => d.flow.tick(), draws: {} },
  { id: "event not due: nothing drawn", stream: "world",
    make: () => createDriver({ state: state() }), run: d => d.flow.tick(), draws: {} },
  { id: "event due, blocked by an active event: delay only", stream: "world",
    make: () => createDriver({ state: state({ nextEv: 0, ev: { k: "rain", until: NOW + 1e9 } }) }), run: d => d.flow.tick(),
    draws: { "world-actions#spawnWorldEventIfDue": 1 } },
  { id: "event due, blocked by an active critter: delay only", stream: "world",
    make: () => createDriver({ state: state({ nextEv: 0, crow: { i: 1, until: NOW + 1e9, kind: "mole" } }) }), run: d => d.flow.tick(),
    draws: { "world-actions#spawnWorldEventIfDue": 1 } },
  { id: "event: rain (delay, type)", stream: "world",
    make: () => createDriver({ state: state({ nextEv: 0 }), rolls: [0.5, 0.1] }), run: d => d.flow.tick(),
    draws: { "world-actions#spawnWorldEventIfDue": 2 }, after: d => assert.equal(d.state.ev.k, "rain") },
  { id: "event: fair (delay, type)", stream: "world",
    make: () => createDriver({ state: state({ nextEv: 0 }), rolls: [0.5, 0.4] }), run: d => d.flow.tick(),
    draws: { "world-actions#spawnWorldEventIfDue": 2 }, after: d => assert.equal(d.state.ev.k, "fair") },
  { id: "event: butterfly (delay, type, target plot)", stream: "world",
    make: () => createDriver({ state: state({ nextEv: 0 }), rolls: [0.5, 0.6, 0.0] }), run: d => d.flow.tick(),
    draws: { "world-actions#spawnWorldEventIfDue": 3 }, after: d => assert.equal(d.state.crow.kind, "butterfly") },
  { id: "event: mole (delay, type, target plot)", stream: "world",
    make: () => createDriver({ state: state({ nextEv: 0 }), rolls: [0.5, 0.8, 0.0] }), run: d => d.flow.tick(),
    draws: { "world-actions#spawnWorldEventIfDue": 3 }, after: d => assert.equal(d.state.crow.kind, "mole") },
  { id: "event: crow on a growing plot (delay, type, target plot)", stream: "world",
    make: () => createDriver({ state: withPlot({ open: true, crop: "wheat", at: NOW, dur: 1e9, wet: false }, { nextEv: 0 }), rolls: [0.5, 0.9, 0.0] }), run: d => d.flow.tick(),
    draws: { "world-actions#spawnWorldEventIfDue": 3 }, after: d => assert.equal(d.state.crow.kind, "crow") },
  { id: "event: crow type but nothing growing: type drawn anyway, no spawn", stream: "world",
    make: () => createDriver({ state: state({ nextEv: 0 }), rolls: [0.5, 0.9] }), run: d => d.flow.tick(),
    draws: { "world-actions#spawnWorldEventIfDue": 2 }, after: d => { assert.equal(d.state.ev ?? null, null); assert.equal(d.state.crow ?? null, null); } },
  { id: "event: butterfly type but no open plot: falls through, no target draw", stream: "world",
    make: () => { const s = state({ nextEv: 0 }); s.plots.forEach(p => { p.open = false; }); return createDriver({ state: s, rolls: [0.5, 0.6] }); },
    run: d => d.flow.tick(), draws: { "world-actions#spawnWorldEventIfDue": 2 } },
  { id: "mole claimed", stream: "harvest",
    make: () => createDriver({ state: state({ crow: { i: 0, until: NOW + 1e9, kind: "mole" } }) }),
    run: d => d.flow.interactPlot(0, { tool: "wheat" }), draws: { "world-actions#claimCritter": 1 } },
  { id: "crow claimed: no draw", stream: "harvest",
    make: () => createDriver({ state: state({ crow: { i: 0, until: NOW + 1e9, kind: "crow" } }) }),
    run: d => d.flow.interactPlot(0, { tool: "wheat" }), draws: {} },
  { id: "butterfly claimed: no draw", stream: "harvest",
    make: () => createDriver({ state: state({ crow: { i: 0, until: NOW + 1e9, kind: "butterfly" } }) }),
    run: d => d.flow.interactPlot(0, { tool: "wheat" }), draws: {} },

  // --- quests ------------------------------------------------------------------------------
  { id: "quest slots filled from empty", stream: "quests",
    make: () => createDriver({ state: state({ quests: [] }), ...seeded(7) }), run: d => d.flow.ensureQuests(),
    draws: "pin", after: d => assert.equal(d.state.quests.length, 3) },
  { id: "quest slots already full: nothing drawn", stream: "quests",
    make: () => { const d0 = createDriver({ state: state({ quests: [] }), ...seeded(7) }); d0.flow.ensureQuests(); return createDriver({ state: d0.state, ...seeded(8) }); },
    run: d => d.flow.ensureQuests(), draws: {} },
  { id: "quest slots: invalid first sample", stream: "quests",
    make: () => createDriver({ state: state({ quests: [] }), rolls: [Number.NaN] }), run: d => d.flow.ensureQuests(),
    draws: "pin", after: d => assert.ok(d.state.quests.length < 3) },

  // --- evolution ---------------------------------------------------------------------------
  { id: "evolution at level 10 (seeded)", stream: "evolution",
    make: () => createDriver({ state: state(), ...seeded(11) }), run: d => d.flow.evolve(10),
    draws: "pin", after: d => assert.ok(d.state.gen.length > 0) },
  { id: "evolution: invalid first sample draws once and adds nothing", stream: "evolution",
    make: () => createDriver({ state: state(), rolls: [Number.NaN] }), run: d => d.flow.evolve(10),
    draws: { "progression-actions#evolveForLevel": 1 }, after: d => assert.equal(d.state.gen.length, 0) }
];

// Counts that depend on seeded content (quest kinds, evolution retries) are pinned here once,
// measured on the base commit and re-checked against the rules in the comments above.
const PINNED = {
  // Three quests: one type draw each, plus one key draw for the harvest quest (4 in all for seed 7; earn and deal pick no key).
  "quest slots filled from empty": { "progression-actions#generateQuest": 4 },
  "quest slots: invalid first sample": { "progression-actions#generateQuest": 1 },
  // 1 (count) + 5 per product (base, prefix, craft, sell, time) with no duplicate-name retry: 2 products.
  "evolution at level 10 (seeded)": { "progression-actions#evolveForLevel": 11 }
};

for (const row of ROWS) {
  test(`draw parity · ${row.stream} · ${row.id}`, () => {
    const d = row.make();
    row.run(d);
    const tally = d.rng.tally();
    if (row.draws === "pin") {
      const pinned = PINNED[row.id];
      assert.ok(pinned, `row "${row.id}" needs a pinned count`);
      assert.deepEqual(tally, pinned);
    } else {
      assert.deepEqual(tally, row.draws);
    }
    // Every draw belongs to a known site, and the whole row belongs to the stream it is filed under.
    for (const site of Object.keys(tally)) assert.ok(STREAM[site], `unmapped draw site ${site}`);
    const allowed = new Set(row.streams ?? [row.stream]);
    const foreign = Object.keys(streamTally(d)).filter(st => !allowed.has(st));
    assert.deepEqual(foreign, [], `${row.id}: draws from streams the row is not filed under`);
    row.after?.(d);
  });
}

test("draw parity: the table covers every stream and every draw site in the core", () => {
  const seenStreams = new Set(ROWS.map(r => r.stream));
  assert.deepEqual([...seenStreams].sort(), ["evolution", "harvest", "orders", "plant", "quests", "world"]);
  const core = path.join(import.meta.dirname, "../src/core");
  const callers = new Set();
  for (const file of fs.readdirSync(core).filter(f => f.endsWith(".mjs"))) {
    const code = fs.readFileSync(path.join(core, file), "utf8").replace(/^\s*\/\/.*$/gm, "");
    // A draw is a call of an injected random source: drawRandom(rng) or a *Roll() call.
    for (const m of code.matchAll(/\b(drawRandom\(rng\)|rng\(\)|irrigationRoll\(\)|doubleRoll\(\)|luckRoll\(\))/g)) callers.add(`${file}:${m[1]}`);
  }
  // The set of files that draw is fixed. A new drawing file must come with rows and a stream.
  assert.deepEqual([...callers].map(c => c.split(":")[0]).filter((f, i, a) => a.indexOf(f) === i).sort(),
    ["actions.mjs", "economy-actions.mjs", "progression-actions.mjs", "scheduler-actions.mjs", "world-actions.mjs"]);
  for (const site of Object.keys(STREAM)) {
    assert.ok(ROWS.some(r => r.draws !== "pin" ? site in r.draws : PINNED[r.id] && site in PINNED[r.id]), `no row exercises ${site}`);
  }
});
