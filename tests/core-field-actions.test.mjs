// KF-03C.1: field, greenhouse, critter, bulk, purchase and land actions, driven headlessly through
// fake ports, plus pointer dragging on the real page. Effect order against the previous release is
// pinned separately by golden-trace and effects-trace.
import test from "node:test";
import assert from "node:assert/strict";
import { loadGame } from "./helpers/game-harness.mjs";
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
const clone = value => JSON.parse(JSON.stringify(value));

const BASE = (() => {
  const g = loadGame();
  const { CROPS, PROD, RECIPES, UP, SEASONS } = g.kf.getCatalogs();
  const base = clone({
    state: g.kf.getState(),
    catalogs: { crops: CROPS, products: PROD, recipes: RECIPES, upgrades: UP, seasons: SEASONS }
  });
  g.dispose();
  return base;
})();

const empty = (open = true) => ({ open, crop: null, at: 0, dur: 0, wet: false });
const ripe = () => ({ open: true, crop: "wheat", at: 0, dur: 1000, wet: false });
const growing = (wet = false) => ({ open: true, crop: "wheat", at: NOW, dur: 1e6, wet });

// Plots: 0 empty, 1 ripe, 2 growing, 3 growing and wet, 4 and later locked.
function freshState(extra = {}) {
  const state = clone(BASE.state);
  state.plots = [empty(), ripe(), growing(), growing(true), ...Array.from({ length: 12 }, () => empty(false))];
  state.quests = [];
  state.coins = 10_000;
  return Object.assign(state, extra);
}

const boom = () => { throw new Error("boom"); };

function rig({ state = freshState(), rolls = [], random } = {}) {
  const r = { state, log: [], events: [], rolls: [...rolls] };
  r.catalogs = { ...clone(BASE.catalogs), validAchIds: new Set(["h1"]), validTrackKeys: new Set(["lvl"]) };
  r.flow = gameFlow.createGameFlow(MODULES, {
    getState: () => r.state,
    getCatalogs: () => ({ ...r.catalogs }),
    onCatalogGrowth: () => {},
    now: () => { r.log.push("now"); return NOW; },
    random: () => { r.log.push("random"); return random ? random() : r.rolls.length ? r.rolls.shift() : 0.99; },
    emit: (type, data) => {
      r.log.push(type === "outcome" ? data.code : type);
      r.events.push(type === "outcome" ? data : { code: type, ...data });
    },
    commit: () => r.log.push("commit")
  });
  r.take = () => r.log.splice(0);
  r.find = code => r.events.find(e => e.code === code);
  return r;
}

test("field actions: they run with Date.now and Math.random unavailable", t => {
  t.mock.method(Date, "now", boom);
  t.mock.method(Math, "random", boom);
  const r = rig({ state: freshState({ coins: 1e7, up: { ...clone(BASE.state.up) } }) });
  r.state.crow = { kind: "mole", i: 0, until: NOW + 1 };
  r.flow.interactPlot(0, { tool: "wheat" });
  r.flow.interactPlot(0, { tool: "wheat" });
  r.flow.buyGreenhouse();
  r.flow.interactGreenhouse(0, { tool: "wheat" });
  r.flow.plantAll("wheat");
  r.flow.waterAll();
  r.flow.harvestAll();
  r.flow.buyUpgrade("auto");
  r.flow.prestige();
  assert.equal(r.state.set, 1);
});

test("plot: every branch keeps its clock reads, early returns and end-of-action", () => {
  const tail = ["now", "commit"];
  const cases = [
    ["locked by drag", {}, 4, { tool: "wheat", drag: true }, []],
    ["locked out of order", {}, 7, { tool: "wheat" }, ["UNLOCK_OUT_OF_ORDER"]],
    ["unlock", {}, 4, { tool: "wheat" }, ["PLOT_UNLOCKED", ...tail]],
    ["unlock, short", { coins: 0 }, 4, { tool: "wheat" }, ["UNLOCK_SHORT", ...tail]],
    ["empty with water", {}, 0, { tool: "water" }, ["WATER_NOTHING"]],
    ["empty with water by drag", {}, 0, { tool: "water", drag: true }, []],
    ["plant", {}, 0, { tool: "wheat" }, ["now", "random", "PLOT_PLANTED", ...tail]],
    ["plant, unknown tool", {}, 0, { tool: "nope" }, ["now", ...tail]],
    ["plant, short by drag", { coins: 0 }, 0, { tool: "wheat", drag: true }, ["now", ...tail]],
    ["plant, short with crops growing", { coins: 0 }, 0, { tool: "wheat" }, ["now", "SEED_SHORT", ...tail]],
    ["growing", {}, 2, { tool: "wheat" }, ["now", "NOT_RIPE", ...tail]],
    ["growing by drag", {}, 2, { tool: "wheat", drag: true }, ["now", ...tail]],
    ["water", {}, 2, { tool: "water" }, ["now", "now", "PLOT_WATERED", ...tail]],
    ["water, already wet", {}, 3, { tool: "water" }, ["now", "NOT_RIPE", ...tail]],
    ["no such plot", {}, 99, { tool: "wheat" }, []]
  ];
  for (const [label, extra, index, options, log] of cases) {
    const r = rig({ state: freshState(extra) });
    r.flow.interactPlot(index, options);
    // The achievement check reads the clock once; achievements it unlocks are not the subject here.
    assert.deepEqual(r.log.filter(e => !e.startsWith("achievement")), log, label);
  }
});

test("plot: a ripe click harvests with announcement, a drag harvests quietly", () => {
  for (const drag of [false, true]) {
    const r = rig();
    r.flow.interactPlot(1, { tool: "wheat", drag });
    assert.equal(r.state.plots[1].crop, null);
    assert.equal(r.log.includes("harvested"), !drag);
  }
});

test("plot: the seed tip needs under 5 coins and nothing in the field", () => {
  const broke = rig({ state: freshState({ coins: 4 }) });
  broke.state.plots = broke.state.plots.map(p => empty(p.open));
  broke.flow.interactPlot(0, { tool: "wheat" });
  assert.equal(broke.state.coins, 14);
  assert.equal(broke.find("SEED_TIP").coins, 10);

  for (const [coins, crops] of [[5, false], [4, true]]) {
    const state = freshState({ coins });
    if (!crops) state.plots = state.plots.map(p => empty(p.open));
    const before = JSON.stringify(state);
    assert.equal(actions.claimSeedTip(state).ok, false);
    assert.equal(JSON.stringify(state), before);
  }
});

test("greenhouse: branches, and no seed tip when broke", () => {
  const cases = [
    ["water tool", {}, 0, { tool: "water" }, ["GH_SELF_WATERED"]],
    ["plant", {}, 0, { tool: "wheat" }, ["now", "GH_PLANTED", "now", "commit"]],
    ["short", { coins: 0 }, 0, { tool: "wheat" }, ["now", "GH_SEED_SHORT", "now", "commit"]],
    ["no such plot", {}, 9, { tool: "wheat" }, []]
  ];
  for (const [label, extra, index, options, log] of cases) {
    const state = freshState(extra);
    state.gh.own = true;
    const r = rig({ state });
    r.flow.interactGreenhouse(index, options);
    assert.deepEqual(r.log.filter(e => !e.startsWith("achievement")), log, label);
  }
});

test("critters: the critter leaves first, the reward follows, then XP, then the message", () => {
  const claim = (kind, rolls = []) => {
    const r = rig({ state: freshState({ crow: { kind, i: 0, until: NOW + 1 }, ev: { k: "rain", until: NOW + 1 } }), rolls });
    r.flow.interactPlot(0, { tool: "wheat" });
    return r;
  };
  const crow = claim("crow");
  assert.equal(crow.state.stats.crows, 1);
  assert.deepEqual([crow.state.crow, crow.state.plots[0].crop, crow.find("CROW_CLAIMED").xp], [null, null, 15]);
  assert.equal(crow.log.filter(e => e === "random").length, 0);

  const butterfly = claim("butterfly");
  assert.deepEqual(butterfly.state.ev, { k: "butterfly", until: NOW + 30_000 });
  assert.equal(butterfly.find("BUTTERFLY_CLAIMED").xp, 25);
  assert.equal(butterfly.log[0], "now");

  // The mole drops the last crop the player has unlocked.
  const mole = claim("mole", [0.5]);
  const { cropKey, quantity, xp } = mole.find("MOLE_CLAIMED");
  const { crops } = mole.catalogs;
  const last = Object.keys(crops).filter(k => rules.cropLevelRequirement(k, crops) <= 1).at(-1);
  assert.deepEqual([cropKey, quantity, xp], [last, 3, 20]);
  assert.equal(mole.state.inv[cropKey], 3);
  assert.equal(mole.log[0], "random");

  // A level up is announced by the flow before the critter's own message.
  const up = rig({ state: freshState({ crow: { i: 0 }, xp: rules.levelThreshold(2) - 1 }) });
  up.flow.interactPlot(0, { tool: "wheat" });
  assert.ok(up.log.indexOf("level-up") >= 0 && up.log.indexOf("level-up") < up.log.indexOf("CROW_CLAIMED"));
  assert.equal(up.find("CROW_CLAIMED").levelUp.level, 2);
});

test("critters: an invalid sample or a failing source leaves what it left before", () => {
  const state = () => freshState({ crow: { kind: "mole", i: 0, until: NOW + 1 } });
  const nan = rig({ state: state(), rolls: [NaN] });
  nan.flow.interactPlot(0, { tool: "wheat" });
  const { cropKey } = nan.find("MOLE_CLAIMED");
  assert.ok(Number.isNaN(nan.state.inv[cropKey]));
  assert.equal(nan.state.crow, null);

  const broken = rig({ state: state(), random: boom });
  assert.throws(() => broken.flow.interactPlot(0, { tool: "wheat" }), /boom/);
  assert.deepEqual([broken.state.crow, broken.state.inv[cropKey] || 0, broken.log.includes("commit")], [null, 0, false]);
});

test("critter reward: pure, and reads the clock or RNG only for the kind that needs it", () => {
  const state = freshState();
  const catalogs = clone(BASE.catalogs);
  const before = JSON.stringify([state, catalogs]);
  const reward = (kind, now = boom, rng = boom) => worldActions.claimCritter(state, catalogs, { kind, now, rng });
  assert.equal(reward("crow").code, "CROW_CLAIMED");
  assert.equal(reward(undefined).code, "CROW_CLAIMED");
  assert.equal(reward("butterfly", () => NOW).changes.ev.until, NOW + 30_000);
  assert.equal(reward("mole", boom, () => 0.99).data.quantity, 4);
  assert.equal(JSON.stringify([state, catalogs]), before);
});

test("bulk: field before greenhouse, one end per action, nothing done is not saved", () => {
  const state = freshState();
  state.gh.own = true;
  state.gh.plots = state.gh.plots.map((_, i) => (i === 0 ? { crop: "wheat", at: 0, dur: 1000, wet: true } : clone(state.gh.plots[i])));
  const r = rig({ state });
  r.flow.harvestAll();
  const harvested = r.events.filter(e => e.code === "harvest-yield").map(e => [e.greenhouse, e.index]);
  assert.deepEqual(harvested, [[false, 1], [true, 0]]);
  assert.equal(r.find("ALL_HARVESTED").count, 2);
  assert.equal(r.take().at(-1), "commit");

  // Planting reads the clock once per plot (16 field, 4 greenhouse) and checks no achievements.
  r.flow.plantAll("wheat");
  const planting = r.take();
  assert.equal(planting.filter(e => e === "now").length, 20);
  assert.deepEqual(planting.slice(-2), ["ALL_PLANTED", "commit"]);
  assert.equal(r.find("ALL_PLANTED").count, 6);

  r.flow.waterAll();
  const watering = r.take();
  assert.deepEqual(watering, ["now", "ALL_WATERED", "commit"]);

  r.flow.waterAll();
  r.flow.harvestAll();
  assert.equal(r.take().includes("commit"), false);
  r.flow.plantAll("wheat");
  assert.equal(r.take().at(-1), "PLANT_ALL_FULL");
  r.state.coins = 0;
  r.flow.plantAll("wheat");
  assert.equal(r.take().at(-1), "PLANT_ALL_SHORT");
  r.flow.plantAll("water");
  assert.deepEqual(r.take(), ["PLANT_ALL_NO_SEED"]);
  r.flow.plantAll("nope");
  assert.deepEqual(r.take(), []);
});

test("purchases: refusals change nothing, only the greenhouse short case says so", () => {
  const r = rig({ state: freshState({ coins: 0 }) });
  const before = JSON.stringify(r.state);
  r.flow.buyGreenhouse();
  assert.deepEqual(r.take(), ["GREENHOUSE_SHORT"]);
  r.flow.buyUpgrade("irrig");
  r.flow.buyUpgrade("nope");
  r.flow.prestige();
  assert.deepEqual(r.take(), []);
  assert.equal(JSON.stringify(r.state), before);

  r.state.gh.own = true;
  r.flow.buyGreenhouse();
  assert.deepEqual(r.take(), []);
});

test("purchases: the first Steward purchase starts without quotas, later ones keep them", () => {
  const r = rig({ state: freshState({ coins: 1e9, xp: rules.levelThreshold(50) }) });
  delete r.state.steward;
  r.flow.buyUpgrade("auto");
  assert.deepEqual(r.state.steward, { fieldPlan: [], plantGreenhouse: false });
  assert.deepEqual(r.take(), ["UPGRADE_BOUGHT", "commit"]);
  r.state.steward = { fieldPlan: [["wheat", 3]], plantGreenhouse: true };
  r.flow.buyUpgrade("auto");
  assert.deepEqual(r.state.steward, { fieldPlan: [["wheat", 3]], plantGreenhouse: true });
  assert.equal(r.find("UPGRADE_BOUGHT").level, 1);
});

test("land: a new set cuts the Steward quotas to the open plots", () => {
  const r = rig({ state: freshState({ coins: 1e9, steward: { fieldPlan: [["wheat", 14], ["carrot", 2]], plantGreenhouse: true } }) });
  r.flow.prestige();
  const open = r.state.plots.filter(p => p.open).length;
  const quota = r.state.steward.fieldPlan.reduce((sum, [, n]) => sum + n, 0);
  assert.equal(r.state.set, 1);
  assert.equal(quota, open);
  assert.equal(r.state.steward.plantGreenhouse, true);
  assert.equal(r.find("PRESTIGED").planClamped, true);
});

test("field actions: the state is asked again on every use", () => {
  const r = rig();
  const first = r.state;
  r.state = freshState();
  const frozen = JSON.stringify(first);
  r.flow.interactPlot(0, { tool: "wheat" });
  r.flow.plantAll("wheat");
  r.flow.waterAll();
  r.flow.harvestAll();
  assert.equal(JSON.stringify(first), frozen);
  assert.equal(r.state.plots[0].crop, "wheat");
});

// --- The real page: pointer dragging ---

test("page drag: the first plot is a click, the rest are drags, each plot once per press", () => {
  const g = loadGame();
  const S = () => g.kf.getState();
  const cell = i => g.document.getElementById("field").children[i];
  const message = () => g.document.getElementById("msg").textContent;
  let under = null;
  g.document.elementFromPoint = () => under;
  const move = el => { under = el; g.dispatchWindow("pointermove", { clientX: 1, clientY: 1 }); };
  S().coins = 1000;
  S().tool = "wheat";
  const open = S().plots.filter(p => p.open).length;
  const locked = S().plots.findIndex(p => !p.open);

  cell(0).dispatchEvent({ type: "pointerdown" });
  assert.equal(S().plots[0].crop, "wheat");
  const afterClick = message();
  move(cell(1));
  assert.equal(S().plots[1].crop, "wheat");
  assert.equal(message(), afterClick, "a dragged planting is quiet");
  move(cell(locked));
  assert.equal(S().plots.filter(p => p.open).length, open, "dragging never unlocks");
  const coins = S().coins;
  move(cell(1));
  move(cell(0));
  assert.equal(S().coins, coins);
  g.dispatchWindow("pointerup");
  move(cell(2));
  assert.equal(S().plots[2].crop, null, "no drag after release");

  S().coins = 5000;
  g.document.getElementById("btnBuyGh").onclick();
  const gh = i => g.document.getElementById("ghField").children[i];
  gh(0).dispatchEvent({ type: "pointerdown" });
  move(gh(1));
  move(cell(2));
  g.dispatchWindow("pointercancel");
  move(gh(2));
  assert.deepEqual(S().gh.plots.map(p => p.crop), ["wheat", "wheat", null, null]);
  assert.equal(S().plots[2].crop, "wheat", "one press can cross from the greenhouse to the field");
  g.dispose();
});
