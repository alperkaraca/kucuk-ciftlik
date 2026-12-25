// KF-03D.3: createGameFlow in seeded mode, without a page: which stream each draw comes from, the
// entry guard, the halt and the new sequence after consent. Expected numbers come from the C
// reference vectors and from tests/helpers/philox-oracle.mjs, not from src/core/rng.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as gameFlow from "../src/core/game-flow.mjs";
import { COUNTER_LIMIT, MAX_EPOCH, RNG_RESERVE, RngExhaustedError } from "../src/core/rng.mjs";
import { MODULES, NOW, clone, drawSite, freshCatalogs, freshState, loadBase } from "./helpers/core-driver.mjs";
import { STREAM_OF_SITE } from "./helpers/draw-streams.mjs";
import { drawOf, philox, STREAM_ID } from "./helpers/philox-oracle.mjs";

const V = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/rng-vectors.json"), "utf8"));
const STREAMS = Object.keys(STREAM_ID);
const SEED = [123456789, 987654321];
// `neighbour` only answers a question for the screen (KF-04.1); core-npc.test.mjs holds it to that.
const CONTROLS = new Set(["rngHalted", "prepareRng", "reseedRng", "recoverRng", "keptFarm", "neighbour"]);
const counters = (value = 0) => Object.fromEntries(STREAMS.map(name => [name, value]));
const rngBlock = (extra = {}) => ({
  v: 1, alg: "philox4x32-10/kf1", origin: "fresh", epoch: 0, seed: [...SEED], streams: counters(), history: [], ...extra
});

/** The real flow in seeded mode. `wrap` may replace a stream port, e.g. to label or break it. */
function seededFlow({ state = freshState({ rng: rngBlock() }), catalogs = freshCatalogs(), wrap, now = NOW } = {}) {
  const d = { state, catalogs, clock: { ms: now, reads: 0 }, draws: [], halts: [], events: [], log: [], seeds: 0 };
  const ports = gameFlow.createStreamPorts(() => d.state.rng);
  const random = Object.fromEntries(STREAMS.map(stream => {
    const port = wrap ? wrap(stream, ports[stream], d) : ports[stream];
    return [stream, () => {
      const site = drawSite();
      const n = d.state.rng.streams[stream];
      const value = port();
      d.draws.push({ site, stream, n, value });
      return value;
    }];
  }));
  d.flow = gameFlow.createGameFlow(MODULES, {
    getState: () => d.state,
    getCatalogs: () => ({ ...d.catalogs }),
    onCatalogGrowth: () => {},
    now: () => { d.clock.reads++; return d.clock.ms; },
    random,
    seedWords: () => { d.seeds++; return [7, 9]; },
    onRngHalt: info => d.halts.push(info),
    emit: (type, data) => d.events.push({ type, data }),
    commit: () => d.log.push("commit"),
    persist: () => d.log.push("persist")
  });
  return d;
}

/** A busy late farm: every one of the fourteen drawing functions can be reached. */
function richState(rng = rngBlock()) {
  const state = freshState({ rng });
  Object.assign(state, { coins: 1_000_000, xp: MODULES.rules.levelThreshold(12) - 1, welcomed: true });
  state.up = { ...state.up, auto: 3, irrig: 2, luck: 3 };
  state.plots = state.plots.map(() => ({ open: true, crop: null, at: 0, dur: 0, wet: false }));
  state.quests = [];
  state.gh.own = true;
  state.hen = { own: true, eggs: 0, last: NOW };
  return state;
}

function play(d, rounds = 6) {
  const { flow, state } = d;
  for (let round = 0; round < rounds; round++) {
    flow.rollHot();
    flow.plantAll("wheat");
    flow.interactGreenhouse(0, { tool: "wheat" });
    flow.waterAll();
    d.clock.ms += 3_600_000;
    flow.interactPlot(0, { tool: "wheat" });
    flow.interactGreenhouse(0, { tool: "wheat" });
    flow.harvestAll();
    flow.interactPlot(0, { tool: "wheat" });
    state.crow = { i: 1, kind: "mole", until: d.clock.ms + 1000 };
    flow.interactPlot(1, { tool: "wheat" });
    flow.grantXp(MODULES.rules.levelThreshold(13 + round) - state.xp);
    flow.spawnBulkOrder();
    flow.spawnFarmerOrder();
    for (let i = 0; i < 400; i++) { d.clock.ms += 300; flow.tick(); }
  }
}

test("oracle: the test's own Philox answers the Random123 known answers", () => {
  for (const kat of V.kat.filter(k => k.rounds === 10)) assert.deepEqual(philox(kat.counter, kat.key), kat.out);
  const byId = Object.fromEntries(Object.entries(STREAM_ID).map(([name, id]) => [id, name]));
  const known = V.draws.filter(d => byId[d.stream]);
  assert.ok(known.length > 100);
  for (const d of known) assert.equal(drawOf(d.seed, byId[d.stream], d.n), d.value);
});

test("streams: every drawing function reads its planned stream, with the reference values", () => {
  const d = seededFlow({ state: richState() });
  play(d);
  const seen = new Set(d.draws.map(x => x.site));
  assert.deepEqual([...seen].sort(), Object.keys(STREAM_OF_SITE).sort(), "all sites reached");
  for (const x of d.draws) assert.equal(x.stream, STREAM_OF_SITE[x.site], x.site);
  for (const stream of STREAMS) {
    const own = d.draws.filter(x => x.stream === stream);
    assert.deepEqual(own.map(x => x.n), own.map((_, i) => i), `${stream}: no gap and no repeat`);
    assert.deepEqual(own.map(x => x.value), own.map((_, i) => drawOf(SEED, stream, i)), stream);
    assert.equal(d.state.rng.streams[stream], own.length, `${stream}: the counter is the draw count`);
  }
  assert.deepEqual(d.halts, []);
});

test("streams: the Steward's replanting reads the plant stream", () => {
  const state = richState();
  state.steward = { plantCrop: "wheat", fieldPlan: [["wheat", 8]], collectEggs: true, collectMilk: true, collectHoney: true, autoWater: true, minCoins: 0 };
  state.autoOn = true;
  const d = seededFlow({ state });
  d.clock.ms += 3_600_000;
  d.flow.tick();
  const planted = d.draws.filter(x => x.site === "actions#plantFieldPlot");
  assert.ok(planted.length > 1, "the Steward planted");
  assert.ok(planted.every(x => x.stream === "plant"));
});

test("streams: burning harvest and plant draws moves nothing in an idle farm", () => {
  const idle = burned => {
    const streams = { ...counters(), harvest: burned, plant: burned };
    const state = freshState({ rng: rngBlock({ streams }), xp: MODULES.rules.levelThreshold(12), quests: [] });
    const d = seededFlow({ state });
    for (let i = 0; i < 3000; i++) { d.clock.ms += 300; d.flow.tick(); }
    return d;
  };
  const a = idle(0), b = idle(1000);
  assert.ok(a.state.rng.streams.world > 0 && a.state.rng.streams.orders > 0 && a.state.rng.streams.quests > 0);
  const view = d => clone({ ...d.state, rng: { ...d.state.rng, streams: { ...d.state.rng.streams, harvest: 0, plant: 0 } } });
  assert.deepEqual(view(b), view(a));
});

test("compatibility mode: one function feeds everything, state.rng is left alone and nothing is guarded", () => {
  const spent = rngBlock({ streams: counters(COUNTER_LIMIT) });
  const state = freshState({ rng: clone(spent) });
  let draws = 0, halts = 0;
  const flow = gameFlow.createGameFlow(MODULES, {
    getState: () => state, getCatalogs: () => freshCatalogs(), onCatalogGrowth: () => {},
    now: () => NOW, random: () => { draws++; return 0.5; }, onRngHalt: () => halts++,
    emit: () => {}, commit: () => {}, persist: () => {}
  });
  flow.prepareRng({ fromSave: true });
  flow.rollHot();
  flow.tick();
  flow.interactPlot(0, { tool: "wheat" });
  assert.equal(state.plots[0].crop, "wheat");
  assert.ok(draws > 0);
  assert.equal(halts, 0);
  assert.equal(flow.rngHalted(), null);
  assert.equal(flow.reseedRng(), false);
  assert.deepEqual(state.rng, spent);

  const fresh = freshState();
  const other = gameFlow.createGameFlow(MODULES, {
    getState: () => fresh, getCatalogs: () => freshCatalogs(), onCatalogGrowth: () => {},
    now: () => NOW, random: () => 0.5, emit: () => {}, commit: () => {}, persist: () => {}
  });
  other.prepareRng({ fromSave: false });
  assert.equal("rng" in fresh, false);
});

test("guard: a halted flow refuses every entry without a draw, a clock read, a change or a save", () => {
  const state = richState(rngBlock({ streams: { ...counters(), plant: COUNTER_LIMIT - RNG_RESERVE } }));
  const d = seededFlow({ state });
  const before = JSON.stringify(state);
  const names = Object.keys(d.flow).filter(name => !CONTROLS.has(name));
  assert.equal(names.length, 28, "a new entry must be added to the guard and counted here");
  for (const name of names) {
    assert.deepEqual(d.flow[name](0, { tool: "wheat" }), { ok: false, code: "RNG_HALTED" }, name);
  }
  assert.equal(JSON.stringify(state), before);
  assert.equal(d.clock.reads, 0);
  assert.equal(d.draws.length, 0);
  assert.deepEqual(d.events, []);
  assert.deepEqual(d.log, []);
  assert.deepEqual(d.halts, [{ kind: "limit", stream: "plant" }], "reported once");
});

test("guard: each stream halts from LIMIT - RESERVE on, and not one draw earlier", () => {
  for (const stream of STREAMS) {
    for (const [n, halted] of [[COUNTER_LIMIT - RNG_RESERVE - 1, false], [COUNTER_LIMIT - RNG_RESERVE, true], [COUNTER_LIMIT - 1, true], [COUNTER_LIMIT, true]]) {
      const d = seededFlow({ state: richState(rngBlock({ streams: { ...counters(), [stream]: n } })) });
      d.flow.tick();
      assert.deepEqual(d.flow.rngHalted(), halted ? { kind: "limit", stream } : null, `${stream} ${n}`);
    }
  }
});

test("guard: a stream that runs out mid-action stops the flow; other errors pass through", () => {
  const state = richState();
  state.plots[0] = { open: true, crop: "wheat", at: 0, dur: 1, wet: false };
  let harvestDraws = 0;
  const d = seededFlow({
    state,
    wrap: (stream, port) => stream !== "harvest" ? port : () => {
      if (++harvestDraws === 2) throw new RngExhaustedError("harvest", COUNTER_LIMIT);
      return port();
    }
  });
  assert.deepEqual(d.flow.interactPlot(0, { tool: "wheat" }), { ok: false, code: "RNG_HALTED" });
  assert.equal(d.state.inv.wheat, 1, "the first stage had already run");
  assert.deepEqual(d.halts, [{ kind: "fault", stream: "harvest" }]);
  assert.deepEqual(d.log, [], "no commit and no persist");
  assert.equal(d.flow.reseedRng(), false, "a fault is not reseeded");
  assert.deepEqual(d.flow.tick(), { ok: false, code: "RNG_HALTED" });

  const broken = seededFlow({ state: richState(), wrap: () => () => { throw new TypeError("other"); } });
  assert.throws(() => broken.flow.rollHot(), TypeError);
  assert.equal(broken.flow.rngHalted(), null);
});

test("reseed: consent opens the next epoch with zero counters, once", () => {
  const history = Array.from({ length: 8 }, (_, i) => ({ epoch: 8 - i, reason: "corrupt", alg: "", at: 1, ack: true }));
  const streams = { ...counters(), harvest: COUNTER_LIMIT, "npc:1": 5 };
  const d = seededFlow({ state: freshState({ rng: rngBlock({ origin: "migrated", epoch: 8, streams, history }) }) });
  d.flow.tick();
  assert.equal(d.flow.reseedRng(), true);
  const next = d.state.rng;
  assert.equal(d.flow.rngHalted(), null);
  assert.equal(next.epoch, 9);
  assert.equal(next.origin, "migrated");
  assert.deepEqual(next.streams, { ...counters(), "npc:1": 0 });
  assert.notDeepEqual(next.seed, SEED);
  assert.equal(next.history.length, 8);
  assert.deepEqual(next.history[0], { epoch: 9, reason: "exhausted", alg: "philox4x32-10/kf1", at: NOW, ack: false });
  assert.deepEqual(next.history.slice(1), history.slice(0, 7), "newest first, the oldest falls off");
  assert.deepEqual(d.events.filter(e => e.type === "rng-reseeded"), [{ type: "rng-reseeded", data: { reason: "exhausted", epoch: 9 } }]);
  const seed = [...next.seed];
  assert.equal(d.flow.reseedRng(), false, "a second click does nothing");
  assert.deepEqual(d.state.rng.seed, seed);
  d.flow.rollHot();
  assert.equal(d.draws[0].value, drawOf(seed, "world", 0));
});

test("reseed: at the last epoch the count restarts at 1 and says so", () => {
  const streams = { ...counters(), world: COUNTER_LIMIT };
  const d = seededFlow({ state: freshState({ rng: rngBlock({ epoch: MAX_EPOCH, streams }) }) });
  d.flow.tick();
  assert.equal(d.flow.reseedRng(), true);
  assert.equal(d.state.rng.epoch, 1);
  assert.equal(d.state.rng.history[0].countReset, true);
  assert.equal(gameFlow.createStreamPorts(() => d.state.rng).world(), drawOf(d.state.rng.seed, "world", 0));
});

// The plan's RESERVE rests on no single entry drawing more than a quarter of it from one stream.
// This is a measurement over heavy play, not a structural bound: a single action that crosses many
// levels draws from `evolution` once per level, and layer 3 is what covers that.
test("guard: observed draws per entry and stream stay under a quarter of the reserve", () => {
  const d = seededFlow({ state: richState() });
  const highest = counters();
  const flow = d.flow;
  d.flow = Object.fromEntries(Object.entries(flow).map(([name, fn]) => [name, (...args) => {
    const mark = d.draws.length;
    const out = fn(...args);
    const used = counters();
    for (const x of d.draws.slice(mark)) used[x.stream]++;
    for (const s of STREAMS) highest[s] = Math.max(highest[s], used[s]);
    return out;
  }]));
  play(d, 12);
  for (const stream of STREAMS) {
    assert.ok(highest[stream] > 0, `${stream} was exercised`);
    assert.ok(highest[stream] <= RNG_RESERVE / 4, `${stream}: ${highest[stream]}`);
  }
});

// The headless driver must accept what the page accepts, or a headless save/load run (and the
// KF-03D.4 comparisons) would refuse farms with achievements.
test("driver: a farm with every achievement played headlessly still loads with the driver's catalogs", () => {
  const catalogs = freshCatalogs();
  assert.ok(catalogs.validAchIds.size > 1 && catalogs.validTrackKeys.size > 1);
  for (const key of ["prefixes", "bases", "artisans", "farmers"]) assert.ok(catalogs[key].length > 0, key);
  const state = richState();
  state.ach = Object.fromEntries([...catalogs.validAchIds].map(id => [id, NOW]));
  state.achTier = Object.fromEntries([...catalogs.validTrackKeys].map(key => [key, 1]));
  const d = seededFlow({ state });
  play(d, 3);
  const res = MODULES.saveState.validateAndMigrateSave(clone(d.state), {
    ...catalogs, ...MODULES.saveState.freezeBaseCatalogs(loadBase().catalogs),
    plotCount: loadBase().constants.N, startOpen: loadBase().constants.START_OPEN
  }, { getNowMs: () => d.clock.ms });
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(res.state.rng, d.state.rng);
});
