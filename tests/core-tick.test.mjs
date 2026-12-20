// KF-03C.2: one game tick, the Steward, orders and the offline return, run with nothing but the
// core modules. No page, no DOM harness: the state and catalogs below are written by hand.
import test from "node:test";
import assert from "node:assert/strict";
import * as gameFlow from "../src/core/game-flow.mjs";
import * as rules from "../src/core/rules.mjs";
import * as actions from "../src/core/actions.mjs";
import * as economyActions from "../src/core/economy-actions.mjs";
import * as progressionActions from "../src/core/progression-actions.mjs";
import * as saveState from "../src/core/save-state.mjs";
import * as worldActions from "../src/core/world-actions.mjs";
import * as schedulerActions from "../src/core/scheduler-actions.mjs";

const MODULES = { rules, actions, economyActions, progressionActions, saveState, worldActions, schedulerActions };
const NOW = 1_760_000_000_000;
const HOUR = 3_600_000;
const LATER = NOW + HOUR;

const catalogs = () => ({
  crops: {
    wheat: { n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 6 },
    carrot: { n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 14 }
  },
  products: {
    egg: { n: "Yumurta", e: "🥚", v: 25 }, milk: { n: "Süt", e: "🥛", v: 60 }, honey: { n: "Bal", e: "🍯", v: 90 }
  },
  recipes: [],
  farmers: [{ n: "Ayşe", e: "👩", m: 1.3 }],
  seasons: ["spring", "summer", "autumn", "winter"].map(k => ({ k, n: k, e: k, d: "", sell: {}, grow: {} })),
  upgrades: {},
  prefixes: ["A"], bases: [["B", "🍎"]], artisans: [["C", "🧃"]],
  validAchIds: new Set(),
  validTrackKeys: new Set(),
  seasonDurationMs: 180_000
});

const plot = (open, crop = null, ripe = true) => ({
  open, crop, at: crop ? (ripe ? 0 : NOW) : 0, dur: crop ? (ripe ? 1000 : 10 * HOUR) : 0, wet: false
});

// Nothing is due unless a test says so.
function baseState(extra = {}) {
  return {
    coins: 1000, xp: 0, set: 0, season: 0, seasonUntil: LATER, ev: null, crow: null, nextEv: LATER,
    next: LATER, nextBulk: LATER, lastPass: NOW, lastAuto: NOW, lastSeen: NOW, autoOn: false, tool: "wheat",
    plots: [plot(true), plot(true), plot(true), plot(true), plot(false), plot(false)],
    gh: { own: false, plots: [0, 1, 2, 3].map(() => plot(true)) },
    hen: { own: false, eggs: 0, last: NOW }, cow: { own: false, milk: 0, last: NOW }, bee: { own: false, honey: 0, last: NOW },
    inv: {}, prod: {}, farmers: [], quests: [], gen: [], hot: ["wheat"],
    up: {}, ach: {}, achTier: {}, stats: { harvested: 0, earned: 0, deals: 0, crows: 0, crafted: 0, maxSale: 0 },
    daily: { streak: 0, lastClaim: 0 },
    ...extra
  };
}

function rig(state = baseState(), { random = () => 0.5, nowMs = NOW, quests = false } = {}) {
  const r = { state, catalogs: catalogs(), log: [], events: [], persists: [] };
  if (!quests) r.state.quests = [1, 2, 3].map(() => ({ t: "deal", k: null, n: 99, p: 0, r: 1 }));
  r.flow = gameFlow.createGameFlow(MODULES, {
    getState: () => r.state,
    getCatalogs: () => ({ ...r.catalogs }),
    onCatalogGrowth: () => {},
    now: () => { r.log.push("now"); return nowMs; },
    random: () => { r.log.push("random"); return random(); },
    emit: (type, data) => { r.log.push(type === "outcome" ? data.code : type); r.events.push({ type, data }); },
    commit: () => r.log.push("commit"),
    persist: label => { r.log.push("persist"); r.persists.push(label); }
  });
  r.take = () => r.log.splice(0);
  r.data = type => r.events.find(e => e.type === type)?.data;
  return r;
}

const marks = log => log.filter(e => e !== "now" && e !== "random" && !e.startsWith("achievement"));
const boom = () => { throw new Error("boom"); };

// Everything is due at once.
const busy = () => baseState({
  seasonUntil: NOW, nextEv: NOW, next: NOW, nextBulk: NOW, lastPass: NOW - HOUR, lastAuto: NOW - HOUR, autoOn: true,
  up: { auto: 3, fund: 2 },
  crow: { i: 1, until: NOW },
  plots: [plot(true, "wheat"), plot(true, "carrot", false), plot(true), plot(true), plot(false), plot(false)],
  hen: { own: true, eggs: 0, last: NOW - HOUR },
  steward: {
    plantCrop: "wheat", collectEggs: true, collectMilk: true, collectHoney: true,
    autoWater: true, minCoins: 50, fieldPlan: [["wheat", 2]], plantGreenhouse: false
  }
});

test("tick: one whole tick runs without a DOM, a wall clock or Math.random", t => {
  assert.equal(typeof globalThis.document, "undefined");
  assert.equal(typeof globalThis.window, "undefined");
  t.mock.method(Date, "now", boom);
  t.mock.method(Math, "random", boom);
  const r = rig(busy());
  r.flow.tick();
  const s = r.state;
  const cap = rules.animalCapacity(s);
  assert.equal(s.season, 1);
  assert.equal(s.seasonUntil, NOW + 180_000);
  assert.equal(s.plots[1].crop, "wheat", "the crow ate the carrot and the Steward replanted the plot");
  assert.ok(s.coins > 1000, "passive income");
  assert.equal(s.lastAuto, NOW);
  assert.deepEqual(r.data("steward-cycle"), { harvested: 1, watered: 0, planted: 2, animals: cap, replantCode: "AUTO_REPLANTED" });
  assert.deepEqual([s.inv.wheat >= 1, s.prod.egg, s.hen.eggs], [true, cap, 0]);
  assert.equal(s.plots.filter(p => p.crop === "wheat").length, 2);
  assert.equal(s.farmers.length, 2, "a bulk order and a farmer order");
  assert.ok(s.next > NOW && s.nextBulk > NOW && s.nextEv > NOW);
});

test("tick: messages and saves come in the fixed order, one clock value for the due checks", () => {
  const r = rig(busy());
  r.flow.tick();
  assert.deepEqual(marks(r.log), [
    "season-changed", "persist",
    "crow-ate", "persist",
    "event-spawned", "persist",
    "harvest-yield", "steward-cycle", "persist",
    "bulk-order", "persist",
    "persist"
  ]);
  assert.equal(r.log[0], "now");
  assert.deepEqual(r.persists, Array(6).fill(undefined), "tick saves carry no label");
});

test("tick: nothing due changes nothing, saves nothing and reads the clock once", () => {
  const r = rig();
  const before = JSON.stringify(r.state);
  r.flow.tick();
  assert.deepEqual(r.log, ["now"]);
  assert.equal(JSON.stringify(r.state), before);
});

test("tick: a blocked event and refused orders are still rescheduled and saved", () => {
  const r = rig(baseState({ nextEv: NOW, crow: { i: 0, until: LATER }, next: NOW, nextBulk: NOW }));
  const orders = Array.from({ length: 8 }, (_, i) => ({ n: "x" + i, e: "x", crop: "wheat", q: 1, pay: 1, until: LATER, dur: HOUR, bulk: i === 0 }));
  r.state.farmers = orders;
  r.flow.tick();
  assert.deepEqual(marks(r.log), ["persist", "persist", "persist"]);
  assert.equal(r.state.farmers.length, 8);
  assert.ok(r.state.nextEv > NOW && r.state.next > NOW && r.state.nextBulk > NOW);
});

test("tick: an invalid sample keeps the old order time but still saves", () => {
  const r = rig(baseState({ nextBulk: NOW }), { random: () => NaN });
  r.flow.tick();
  assert.equal(r.state.nextBulk, NOW);
  assert.equal(r.persists.length, 1);
});

test("tick: a failing save port stops the tick where it was, keeping what was done", () => {
  const r = rig(busy());
  const flow = gameFlow.createGameFlow(MODULES, {
    getState: () => r.state, getCatalogs: () => ({ ...r.catalogs }), onCatalogGrowth: () => {},
    now: () => NOW, random: () => 0.5, emit: () => {}, commit: () => {}, persist: boom
  });
  assert.throws(() => flow.tick(), /boom/);
  assert.equal(r.state.season, 1);
  assert.equal(r.state.lastAuto, NOW - HOUR, "the Steward did not run");
  assert.equal(r.state.farmers.length, 0);
});

test("tick: the state is asked again on every use", () => {
  const r = rig(busy());
  const first = r.state;
  r.state = baseState({ nextBulk: NOW });
  const frozen = JSON.stringify(first);
  r.flow.tick();
  assert.equal(JSON.stringify(first), frozen);
  assert.equal(r.state.farmers.length, 1);
});

// --- Steward, checked on the state ---

const stewardState = (level, config = {}, extra = {}) => baseState({
  autoOn: true, lastAuto: NOW - HOUR, up: { auto: level },
  steward: {
    plantCrop: "wheat", collectEggs: true, collectMilk: true, collectHoney: true,
    autoWater: true, minCoins: 50, fieldPlan: [["wheat", 2], ["carrot", 1]], plantGreenhouse: true, ...config
  },
  ...extra
});

function steward(state) {
  const r = rig(state);
  r.flow.tick();
  return r;
}

test("steward: field quotas are planted and paid for, the greenhouse gets its own crop", () => {
  const state = stewardState(3);
  state.gh.own = true;
  state.gh.plots = [plot(true), plot(true), plot(true), plot(true)];
  const r = steward(state);
  assert.deepEqual(state.plots.map(p => p.crop), ["wheat", "wheat", "carrot", null, null, null]);
  assert.deepEqual(state.gh.plots.map(p => p.crop), ["wheat", "wheat", "wheat", "wheat"]);
  assert.equal(r.data("steward-cycle").planted, 7);
  assert.equal(state.coins, 1000 - 6 * 5 - 12);
});

test("steward: it never spends below the reserve, and stops planting when paused", () => {
  const reserve = stewardState(2, { minCoins: 990 });
  steward(reserve);
  assert.deepEqual(reserve.plots.filter(p => p.crop).length, 2);
  assert.equal(reserve.coins, 990);
  const paused = stewardState(2, { plantPaused: true });
  steward(paused);
  assert.equal(paused.plots.some(p => p.crop), false);
});

test("steward: level 1 harvests and collects eggs only, two plots a cycle", () => {
  const state = stewardState(1, {}, {
    plots: [plot(true, "wheat"), plot(true, "wheat"), plot(true, "wheat"), plot(true), plot(false), plot(false)],
    hen: { own: true, eggs: 2, last: NOW }, cow: { own: true, milk: 2, last: NOW }
  });
  const r = steward(state);
  assert.deepEqual(state.plots.map(p => p.crop), [null, null, "wheat", null, null, null]);
  assert.deepEqual([state.prod.egg, state.prod.milk, state.cow.milk], [2, undefined, 2]);
  assert.equal(r.data("steward-cycle").harvested, 2);
});

test("steward: only level 3 waters, and before it replants", () => {
  for (const [level, wet] of [[2, false], [3, true]]) {
    const state = stewardState(level, {}, { plots: [plot(true, "carrot", false), plot(true), plot(false), plot(false), plot(false), plot(false)] });
    steward(state);
    assert.equal(state.plots[0].wet, wet);
    assert.equal(state.plots[1].wet, false, "freshly planted crops wait a cycle");
  }
});

test("steward: every harvest candidate reads the clock until the cap is used up", () => {
  const reads = plots => {
    const r = steward(stewardState(1, { fieldPlan: [], collectEggs: false }, { plots }));
    return r.log.filter(e => e === "now").length;
  };
  const six = [plot(true), plot(true), plot(true), plot(true), plot(false), plot(false)];
  // The tick itself reads once; then one read per candidate.
  assert.equal(reads(six), 1 + 6);
});

test("steward: collected goods move the matching quests", () => {
  const r = rig(stewardState(2, { fieldPlan: [] }, { hen: { own: true, eggs: 3, last: NOW } }), { quests: true });
  r.state.quests = [
    { t: "collect", k: "egg", n: 10, p: 0, r: 1 }, { t: "deal", k: null, n: 9, p: 0, r: 1 }, { t: "deal", k: null, n: 9, p: 0, r: 1 }
  ];
  r.flow.tick();
  assert.equal(r.state.quests[0].p, 3);
});

test("steward: off, not yet due, or not owned does nothing", () => {
  const cases = [
    stewardState(3, {}, { autoOn: false }),
    stewardState(3, {}, { lastAuto: NOW }),
    stewardState(0)
  ];
  for (const state of cases) {
    const before = JSON.stringify([state.plots, state.coins, state.inv]);
    const r = steward(state);
    assert.equal(JSON.stringify([state.plots, state.coins, state.inv]), before);
    assert.equal(r.data("steward-cycle"), undefined);
    assert.equal(r.persists.length, 0);
  }
});

test("steward: an idle cycle reports but does not save", () => {
  const r = steward(stewardState(1, {}, { steward: undefined }));
  assert.equal(r.data("steward-cycle").harvested, 0);
  assert.equal(r.persists.length, 0);
});

test("steward settings: a change commits, a refused one changes nothing", () => {
  const r = rig(stewardState(2, {}, { autoOn: false }));
  r.flow.toggleSteward();
  assert.equal(r.state.autoOn, true);
  assert.deepEqual(r.take(), ["steward-changed", "commit"]);
  assert.equal(r.flow.updateSteward({ minCoins: 75 }).ok, true);
  assert.equal(r.state.steward.minCoins, 75);
  assert.deepEqual(r.take(), ["steward-changed", "commit"]);
  const before = JSON.stringify(r.state);
  assert.equal(r.flow.updateSteward({ plantCrop: "nope" }).ok, false);
  assert.deepEqual(r.take(), []);
  assert.equal(JSON.stringify(r.state), before);
});

// --- Offline return ---

test("offline: a short absence changes and saves nothing", () => {
  const r = rig(baseState({ lastSeen: NOW - 1000 }));
  const before = JSON.stringify(r.state);
  assert.deepEqual(r.flow.processOffline(), { applied: false, away: 1000 });
  assert.equal(JSON.stringify(r.state), before);
  assert.deepEqual(r.persists, []);
});

test("offline: the catch up is applied and saved once, under its own label", () => {
  const r = rig(baseState({ lastSeen: NOW - HOUR, hen: { own: true, eggs: 0, last: NOW - HOUR } }));
  const summary = r.flow.processOffline();
  assert.equal(summary.applied, true);
  assert.equal(summary.animals.hen, r.state.hen.eggs);
  assert.ok(summary.animals.hen > 0);
  assert.deepEqual(r.persists, ["Çevrimdışı ilerleme kaydı"]);
  assert.deepEqual(r.log, ["now", "persist"]);
});
