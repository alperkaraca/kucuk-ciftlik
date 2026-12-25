// KF-03C.3: the ordered chains in src/core/game-flow.mjs, driven headlessly through fake ports,
// plus the contract between those ports and the real page. Order of effects against the previous
// release is pinned separately by golden-trace and effects-trace.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMulberry32 } from "./helpers/game-harness.mjs";
import * as gameFlow from "../src/core/game-flow.mjs";
import { applyActionChanges } from "../src/core/apply-changes.mjs";
import * as rules from "../src/core/rules.mjs";
import * as actions from "../src/core/actions.mjs";
import * as economyActions from "../src/core/economy-actions.mjs";
import * as progressionActions from "../src/core/progression-actions.mjs";
import * as saveState from "../src/core/save-state.mjs";
import * as worldActions from "../src/core/world-actions.mjs";
import * as schedulerActions from "../src/core/scheduler-actions.mjs";
import * as farmAudio from "../src/ui/farm-audio.mjs";

const MODULES = { rules, actions, economyActions, progressionActions, saveState, worldActions, schedulerActions };
const NOW = 1_760_000_000_000;
const clone = value => JSON.parse(JSON.stringify(value));

// Real default state and catalogs, detached from the page.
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

function freshState(extra = {}) {
  const state = clone(BASE.state);
  state.plots[0] = { open: true, crop: "wheat", at: 0, dur: 1000, wet: false };
  state.quests = [];
  return Object.assign(state, extra);
}

const freshCatalogs = () => ({
  ...clone(BASE.catalogs),
  validAchIds: new Set(["h1"]),
  validTrackKeys: new Set(["lvl"])
});

// `rolls` are consumed in order; afterwards every draw is 0.99 (no double, no luck).
function rig({ state = freshState(), rolls = [], modules = {}, onEmit, onCommit } = {}) {
  const r = { state, catalogs: freshCatalogs(), log: [], events: [] };
  const queue = [...rolls];
  r.flow = gameFlow.createGameFlow({ ...MODULES, ...modules }, {
    getState: () => r.state,
    getCatalogs: () => ({ ...r.catalogs }),
    onCatalogGrowth: () => r.log.push("growth"),
    now: () => { r.log.push("now"); return NOW; },
    random: () => { r.log.push("random"); return queue.length ? queue.shift() : 0.99; },
    emit: (type, data) => {
      r.log.push(type === "outcome" ? data.code : type);
      r.events.push({ type, data });
      onEmit?.(type, data, r);
    },
    commit: () => { r.log.push("commit"); onCommit?.(r); }
  });
  return r;
}

const collapsed = log => log.filter((e, i) => e !== log[i - 1]);
const quest = (t, k, n = 1) => ({ t, k, n, p: 0, r: 40 });
const boom = () => { throw new Error("boom"); };

test("game flow: the core modules have no DOM, storage, clock, randomness or timer of their own", () => {
  const allowed = { "game-flow.mjs": ["./apply-changes.mjs", "./npc.mjs"], "apply-changes.mjs": [], "npc.mjs": ["./rules.mjs", "./order-capacity.mjs"] };
  for (const file of Object.keys(allowed)) {
    const source = fs.readFileSync(path.join(import.meta.dirname, "../src/core", file), "utf8");
    const code = source.replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /\b(document|window|localStorage|navigator|Date|Math\.random|setTimeout|setInterval|AudioContext)\b/, file);
    const imports = [...code.matchAll(/^import .* from "(.*)";$/gm)].map(m => m[1]);
    assert.deepEqual(imports, allowed[file], file);
  }
});

test("game flow: every chain runs with Date.now and Math.random unavailable", t => {
  t.mock.method(Date, "now", boom);
  t.mock.method(Math, "random", boom);
  const r = rig();
  Object.assign(r.state, { coins: 10_000, inv: { wheat: 50 }, prod: { egg: 10, milk: 10 } });
  r.state.farmers = [{ n: "Ayşe", e: "👩", crop: "wheat", q: 1, pay: 10, until: NOW + 1e6, dur: 1e6 }];
  r.flow.ensureQuests();
  assert.equal(r.flow.harvest({ greenhouse: false, index: 0, announce: true }), true);
  r.flow.sellToFarmer(0);
  r.flow.sellCrop("wheat");
  r.flow.sellProduct("egg");
  r.flow.craft(0, 1);
  r.flow.animal("hen");
  r.flow.claimDaily();
  r.flow.evolve(10);
  assert.ok(r.state.gen.length > 0);
});

test("apply changes: every change key reaches the state, unknown catalog keys are ignored", () => {
  const state = freshState({ crow: { i: 0 }, ev: { k: "rain" } });
  state.farmers = [{ n: "a" }, { n: "b" }];
  const catalogs = freshCatalogs();
  let growth = 0;
  const deps = { buildGeneratedCatalogEntry: saveState.buildGeneratedCatalogEntry, onCatalogGrowth: () => growth++ };
  const apply = ch => applyActionChanges(state, catalogs, ch, deps);
  apply(null);
  const gen = { k: "gen0", n: "Ay Elma", e: "🍎", cost: 100, sell: 500, t: 200, lv: 10, pk: "art0", pn: "Ay Elma Suyu", pe: "🧃", pv: 900, need: { gen0: 3 } };
  apply({ appendGen: [gen], invUpdates: { gen0: 2, nope: 9 }, prodUpdates: { art0: 4, nope: 9 } });
  assert.equal(growth, 1);
  assert.equal(catalogs.crops.gen0, state.gen[0], "the catalog and the save share the generated crop");
  assert.deepEqual(catalogs.recipes.at(-1), { k: "art0", need: { gen0: 3 } });
  assert.deepEqual([state.inv.gen0, state.prod.art0, state.inv.nope, state.prod.nope], [2, 4, undefined, undefined]);

  apply({
    coins: 1, xp: 2, set: 3, clearCrow: true, clearEv: true, daily: { streak: 4 }, plot: { index: 1, patch: { wet: true } },
    ghOwn: true, ghPlot: { index: 0, patch: { crop: "wheat" } }, animal: { key: "hen", patch: { eggs: 5 } },
    prod: { key: "egg", value: 6 }, upgrade: { key: "luck", level: 2 },
    stats: { harvested: 7, earned: 8, deals: 9, crafted: 10, maxSale: 11 }, removeFarmerIndex: 0,
    appendQuests: [quest("earn", null), quest("deal", null)], achUpdates: { h1: 12, bad: 1 }, achTierUpdates: { lvl: 1, bad: 1 },
    hot: ["wheat"], season: 2, seasonUntil: 13, animalUpdates: { cow: { milk: 14 }, dog: {} }, plotPatches: [{ index: 2, patch: { wet: true } }, { index: 999, patch: {} }],
    nextEv: 15, lastPass: 16, lastSeen: 17, lastAuto: 18, ghPlotPatches: [{ index: 1, patch: { crop: "carrot" } }],
    appendFarmer: { n: "c" }, nextBulk: 19, next: 20, steward: { plantCrop: "wheat" }
  });
  apply({ questPatch: { index: 0, patch: { p: 1 } }, replaceQuest: { index: 1, quest: quest("craft", "omelet") } });
  assert.deepEqual(
    [state.coins, state.xp, state.set, state.crow, state.ev, state.daily.streak, state.plots[1].wet, state.gh.own],
    [1, 2, 3, null, null, 4, true, true]
  );
  assert.deepEqual([state.gh.plots[0].crop, state.gh.plots[1].crop, state.hen.eggs, state.cow.milk], ["wheat", "carrot", 5, 14]);
  assert.deepEqual([state.prod.egg, state.up.luck, state.stats.harvested, state.stats.earned, state.stats.deals, state.stats.crafted, state.stats.maxSale], [6, 2, 7, 8, 9, 10, 11]);
  assert.deepEqual(state.farmers.map(f => f.n), ["b", "c"]);
  assert.deepEqual(state.quests.map(q => [q.t, q.p]), [["earn", 1], ["craft", 0]]);
  assert.deepEqual([state.ach.h1, state.ach.bad, state.achTier.lvl, state.achTier.bad], [12, undefined, 1, undefined]);
  assert.deepEqual([state.season, state.seasonUntil, state.hot, state.nextEv, state.lastPass, state.lastSeen, state.lastAuto, state.nextBulk, state.next], [2, 13, ["wheat"], 15, 16, 17, 18, 19, 20]);
  assert.equal(state.plots[2].wet, true);
  assert.deepEqual(state.steward, { plantCrop: "wheat" });
  apply({ crow: { i: 5 }, ev: { k: "fair" }, plots: [], farmers: [] });
  assert.deepEqual([state.crow.i, state.ev.k, state.plots.length, state.farmers.length], [5, "fair", 0, 0]);
});

test("game flow: harvest, quest reward, level up, evolution and new quest run in that order", () => {
  const r = rig({ state: freshState({ xp: rules.levelThreshold(12) - 1, quests: [quest("harvest", "wheat"), quest("harvest", "wheat", 2)] }) });
  assert.equal(r.flow.harvest({ greenhouse: false, index: 0, announce: true }), true);
  assert.deepEqual(collapsed(r.log), [
    "now", "random", "harvest-yield",
    "level-up", "random", "growth", "catalog-changed", "quest-completed", "random",
    "random", "harvested"
  ].filter((e, i, all) => e !== all[i - 1]));
  assert.equal(r.log.filter(e => e === "now").length, 1);
  assert.equal(r.state.plots[0].crop, null);
  assert.equal(r.state.quests[1].p, 1, "one call advances every matching quest");
  assert.equal(r.state.gen.length, 3);
});

test("game flow: the luck bonus pays the value captured before the quest chain", () => {
  const r = rig({
    state: freshState({ up: { ...BASE.state.up, luck: 4 }, quests: [quest("harvest", "wheat")] }),
    rolls: [0.99, 0.99, 0], // double, replacement quest, luck
    onEmit: (type, _data, self) => { if (type === "quest-completed") self.catalogs.crops.wheat.sell = 9999; }
  });
  r.flow.harvest({ greenhouse: false, index: 0, announce: false });
  const luck = r.events.find(e => e.type === "harvest-luck");
  assert.equal(luck.data.bonus, BASE.catalogs.crops.wheat.sell);
});

test("game flow: state and catalogs are asked from the ports on every use", () => {
  const first = freshState({ inv: { wheat: 3 } });
  const r = rig({ state: first });
  r.flow.sellCrop("wheat");
  const snapshot = JSON.stringify(first);
  r.state = freshState({ inv: { kiwi: 2 }, coins: 0 });
  r.catalogs = freshCatalogs();
  r.catalogs.crops = { kiwi: { n: "Kivi", e: "🥝", cost: 1, sell: 100, t: 1 } };
  r.flow.sellCrop("kiwi");
  assert.ok(r.state.coins > 0);
  assert.equal(JSON.stringify(first), snapshot, "the replaced state is never written again");
});

test("game flow: refused actions change nothing and keep their early returns", () => {
  const cases = [
    ["harvest: empty plot", r => r.flow.harvest({ greenhouse: false, index: 1, announce: true }), ["now"]],
    ["harvest: no greenhouse", r => r.flow.harvest({ greenhouse: true, index: 0, announce: true }), ["now"]],
    ["order: no such index", r => r.flow.sellToFarmer(99), []],
    ["order: short stock", r => r.flow.sellToFarmer(0), ["ORDER_SHORT"]],
    ["crop: no stock", r => r.flow.sellCrop("wheat"), []],
    ["product: no stock", r => r.flow.sellProduct("egg"), []],
    ["craft: no ingredients", r => r.flow.craft(0, 1), []],
    ["daily: already claimed", r => r.flow.claimDaily(), ["now"]],
    // A refused purchase returns early; an empty animal still checks achievements and commits.
    ["animal: cannot afford", r => r.flow.animal("hen"), ["now", "ANIMAL_REJECTED"]],
    ["animal: nothing to collect", r => r.flow.animal("cow"), ["now", "now", "commit"]]
  ];
  for (const [label, run, log] of cases) {
    const state = freshState({ coins: 0, daily: { streak: 1, lastClaim: NOW }, cow: { own: true, milk: 0, last: NOW } });
    state.plots[1] = { open: true, crop: null, at: 0, dur: 0, wet: false };
    state.farmers = [{ n: "Ayşe", e: "👩", crop: "wheat", q: 99, pay: 10, until: NOW + 1e6, dur: 1e6 }];
    const r = rig({ state });
    const before = JSON.stringify(state);
    run(r);
    assert.equal(JSON.stringify(state), before, label);
    assert.deepEqual(r.log, log, label);
  }
});

test("game flow: an invalid gameplay RNG sample stops the chain where it was drawn", async t => {
  const BAD = [NaN, 1, -0.1, undefined];

  await t.test("first harvest roll: nothing happens", () => {
    for (const bad of BAD) {
      const r = rig({ rolls: [bad] });
      const before = JSON.stringify(r.state);
      assert.equal(r.flow.harvest({ greenhouse: false, index: 0, announce: true }), false);
      assert.equal(JSON.stringify(r.state), before);
    }
  });

  // As in the previous release: the yield is kept and the plot stays planted.
  await t.test("luck roll: yield applied, plot not cleared", () => {
    for (const bad of BAD) {
      const r = rig({ rolls: [0.99, bad] });
      assert.equal(r.flow.harvest({ greenhouse: false, index: 0, announce: true }), true);
      assert.deepEqual([r.state.inv.wheat, r.state.stats.harvested, r.state.plots[0].crop], [1, 1, "wheat"]);
      assert.ok(r.log.includes("harvested"));
    }
  });

  await t.test("evolution roll: level and bonus kept, no new crop", () => {
    for (const rolls of [[NaN], [0.5, NaN], [0.5, 0.5, 0.5, NaN]]) {
      const r = rig({ state: freshState({ xp: rules.levelThreshold(10) - 1, coins: 0 }), rolls });
      const levelUp = r.flow.grantXp(1);
      assert.deepEqual([levelUp.level, levelUp.evolved, r.state.coins, r.state.gen.length], [10, [], 200, 0]);
    }
  });

  await t.test("replacement quest roll: reward paid, completed quest stays", () => {
    const r = rig({ state: freshState({ coins: 0, quests: [quest("earn", null)] }), rolls: [NaN] });
    r.flow.advanceQuests("earn", null, 1);
    assert.deepEqual([r.state.coins > 0, r.state.quests[0].p], [true, 1]);
  });

  await t.test("quest slot roll: no quest added", () => {
    const r = rig({ rolls: [0.5, 0.5, NaN] });
    r.flow.ensureQuests();
    assert.equal(r.state.quests.length, 0);
  });
});

test("game flow: an error in the middle of a chain propagates and leaves the partial state", () => {
  const harvest = r => r.flow.harvest({ greenhouse: false, index: 0, announce: true });
  const partial = [
    ["effect handler", { onEmit: type => { if (type === "harvest-yield") boom(); } }, 2, 0],
    ["quest replacement", { modules: { progressionActions: { ...progressionActions, replaceQuestAtIndex: boom } } }, 1, 1],
    ["second harvest stage", { modules: { economyActions: { ...economyActions, finishFieldHarvest: boom } } }, 2, 1]
  ];
  for (const [label, options, target, progress] of partial) {
    const r = rig({ state: freshState({ quests: [quest("harvest", "wheat", target)] }), ...options });
    assert.throws(() => harvest(r), /boom/, label);
    assert.deepEqual([r.state.inv.wheat, r.state.plots[0].crop, r.state.quests[0].p], [1, "wheat", progress], label);
    assert.ok(!r.log.includes("harvested") && !r.log.includes("commit"), label);
  }

  const sale = rig({
    state: freshState({ inv: { wheat: 5 }, coins: 0, sellMode: "all" }),
    modules: { progressionActions: { ...progressionActions, evaluateAchievements: boom } }
  });
  assert.throws(() => sale.flow.sellCrop("wheat"), /boom/);
  assert.deepEqual([sale.state.inv.wheat, sale.state.coins > 0, sale.log.includes("commit")], [0, true, false]);
});

// --- The real page's ports ---

test("page ports: effect handlers only read, and never re-enter the flow", () => {
  const seen = new Set();
  const violations = [];
  let draws = 0;
  let reads = 0;
  let inside = null;
  const watched = {
    createGameFlow(modules, ports) {
      const snapshot = () => {
        const { crops, products, recipes } = ports.getCatalogs();
        return JSON.stringify([ports.getState(), crops, products, recipes]);
      };
      const flow = gameFlow.createGameFlow(modules, {
        ...ports,
        emit(type, data) {
          const name = type === "outcome" ? data.code : type;
          seen.add(name);
          const before = [snapshot(), draws, reads];
          inside = name;
          ports.emit(type, data);
          inside = null;
          if (snapshot() !== before[0]) violations.push(`${name} changed state or catalogs`);
          if (draws !== before[1]) violations.push(`${name} drew gameplay RNG`);
          if (reads !== before[2]) violations.push(`${name} read the clock`);
        }
      });
      return Object.fromEntries(Object.entries(flow).map(([key, fn]) => [key, (...args) => {
        if (inside) violations.push(`${inside} re-entered ${key}`);
        return fn(...args);
      }]));
    }
  };
  const random = createMulberry32(5);
  const g = loadGame({ gameFlow: watched, random: () => { draws++; return random(); }, onClockRead: () => reads++ });
  const api = g.kf.api;
  const S = () => g.kf.getState();
  const click = id => g.document.getElementById(id).onclick();

  Object.assign(S(), { coins: 100_000, xp: api.T(12) - 1, up: { ...S().up, luck: 4 } });
  S().quests = [quest("harvest", "wheat"), quest("earn", null, 1e9)];
  S().tool = "wheat";
  for (let i = 0; i < 40; i++) {
    api.clickPlot(0);
    g.advance(3600_000);
    api.clickPlot(0);
  }
  S().farmers = [{ n: "Ayşe", e: "👩", crop: "wheat", q: 9999, pay: 10, until: g.now + 1e6, dur: 1e6 }];
  api.sellTo(0);
  S().farmers[0].q = 1;
  api.sellTo(0);
  api.sellMarket("wheat");
  Object.assign(S().prod, { egg: 20, milk: 20 });
  api.craft(0, 1);
  api.sellProd("egg");
  S().coins = 0;
  click("hen");
  S().coins = 100_000;
  click("hen");
  S().hen.eggs = 1;
  click("hen");
  click("btnClaimDaily");
  Object.assign(S().stats, { crows: 50, maxSale: 1e5, deals: 500 });
  api.checkAchs();

  // Field, greenhouse, critters, bulk actions, purchases and land (KF-03C.1).
  const press = id => g.document.getElementById(id).onclick();
  const ripen = () => g.advance(3600_000);
  for (const [i, kind] of ["crow", "mole", "butterfly"].entries()) {
    S().crow = { kind, i, until: g.now + 8000 };
    api.clickPlot(i);
  }
  S().ev = null;
  S().coins = 0;
  api.clickPlot(S().plots.findIndex(p => !p.open));
  api.clickPlot(S().plots.length - 1);
  press("btnBuyGh");
  S().tool = "wheat";
  api.clickPlot(5);
  S().plots.forEach(p => { p.crop = null; });
  api.clickPlot(0);
  S().coins = 100_000;
  api.clickPlot(S().plots.findIndex(p => !p.open));
  press("btnBuyGh");
  S().tool = "water";
  api.clickGh(3);
  S().tool = "wheat";
  press("qPlant");
  S().tool = "water";
  api.clickPlot(0);
  press("qPlant");
  press("qWater");
  press("qWater");
  S().plots.forEach(p => { p.wet = false; });
  api.clickPlot(0);
  api.clickPlot(0);
  api.clickGh(0);
  ripen();
  press("qHarvest");
  press("qHarvest");
  S().tool = "water";
  api.clickPlot(0);
  S().tool = "wheat";
  api.clickPlot(0);
  api.clickGh(0);
  api.clickGh(0);
  press("qPlant");
  press("qPlant");
  S().coins = 0;
  S().gh.plots[1].crop = null;
  api.clickGh(1);
  S().plots[1].crop = null;
  api.clickPlot(1);
  press("qPlant");
  S().coins = 1e7;
  api.buyUp("auto");
  S().plots.forEach(p => { p.open = true; });
  S().steward = { ...S().steward, fieldPlan: [["wheat", 16]] };
  api.landClick();
  api.landClick();
  assert.equal(S().set, 1);

  // The tick, orders and Steward settings (KF-03C.2).
  api.updateStewardConfig({ minCoins: 0, collectEggs: true });
  press("qAuto");
  if (!S().autoOn) press("qAuto");
  S().farmers = [];
  api.spawnBulk();
  Object.assign(S(), { farmers: [], next: g.now, nextBulk: g.now });
  S().seasonUntil = g.now;
  S().crow = { kind: "crow", i: 0, until: g.now };
  S().plots[0] = { open: true, crop: "wheat", at: g.now, dur: 1e9, wet: false };
  api.tick();
  for (let i = 0; i < 60; i++) {
    Object.assign(S(), { ev: null, crow: null, nextEv: g.now });
    g.advance(3000);
    api.tick();
  }
  g.dispose();

  assert.deepEqual(violations, []);
  assert.deepEqual([...seen].sort(), [
    "ALL_HARVESTED", "ALL_PLANTED", "ALL_WATERED", "ANIMAL_BOUGHT", "ANIMAL_COLLECTED", "ANIMAL_REJECTED",
    "BUTTERFLY_CLAIMED", "CRAFTED", "CROP_SOLD", "CROW_CLAIMED", "DAILY_CLAIMED", "GH_NOT_RIPE", "GH_PLANTED",
    "GH_SEED_SHORT", "GH_SELF_WATERED", "GREENHOUSE_BOUGHT", "GREENHOUSE_SHORT", "MOLE_CLAIMED",
    "NOTHING_RIPE", "NOTHING_TO_WATER", "NOT_RIPE", "ORDER_SHORT", "ORDER_SOLD", "PLANT_ALL_FULL",
    "PLANT_ALL_NO_SEED", "PLANT_ALL_SHORT", "PLOT_PLANTED", "PLOT_UNLOCKED", "PLOT_WATERED", "PRESTIGED",
    "PRODUCT_SOLD", "SEED_SHORT", "SEED_TIP", "UNLOCK_OUT_OF_ORDER", "UNLOCK_SHORT", "UPGRADE_BOUGHT",
    "WATER_NOTHING", "achievement", "achievement-tier", "achievements-changed", "catalog-changed",
    "bulk-order", "crow-ate", "event-spawned", "harvest-luck", "harvest-yield", "harvested", "level-up",
    "quest-completed", "season-changed", "steward-changed", "steward-cycle"
  ].sort());
});

test("page ports: reset and import leave the flow on the current state and catalogs", () => {
  const g = loadGame();
  const api = g.kf.api;
  const S = () => g.kf.getState();
  api.evolve(10);
  const key = S().gen[0].k;
  const code = api.exportSaveCode();
  const first = S();

  api.performFullReset();
  const second = S();
  assert.notEqual(second, first);
  assert.equal(g.kf.getCatalogs().CROPS[key], undefined);
  const frozen = JSON.stringify(first);
  second.inv.wheat = 5;
  api.sellMarket("wheat");
  assert.equal(second.inv.wheat < 5, true);
  assert.equal(JSON.stringify(first), frozen);

  assert.equal(api.importSaveCode(code).ok, true);
  const third = S();
  third.inv[key] = 2;
  const coins = third.coins;
  api.sellMarket(key);
  assert.ok(third.coins > coins, "a generated crop sells through the rebuilt catalog");
  third.plots[0] = { open: true, crop: key, at: 0, dur: 1000, wet: false };
  assert.equal(api.harvestOne(0, true), true);
  assert.equal(third.plots[0].crop, null);
  assert.equal(JSON.stringify(first), frozen);
  g.dispose();
});

test("page ports: a failing effect mid-chain leaves the change unsaved and the message untouched", () => {
  const broken = {
    ...farmAudio,
    createAudioController(options) {
      const real = farmAudio.createAudioController(options);
      return { ...real, sfx: { ...real.sfx, levelup: boom } };
    }
  };
  const g = loadGame({ farmAudio: broken });
  const S = () => g.kf.getState();
  Object.assign(S(), { inv: { wheat: 5 }, xp: g.kf.api.T(2) - 1 });
  const before = { saved: g.storage.getItem("ciftlik-v1"), message: g.document.getElementById("msg").textContent, coins: S().coins };
  assert.throws(() => g.kf.api.sellMarket("wheat"), /boom/);
  assert.ok(S().coins > before.coins);
  assert.equal(S().inv.wheat, 0);
  assert.equal(g.storage.getItem("ciftlik-v1"), before.saved);
  assert.equal(g.document.getElementById("msg").textContent, before.message);
  g.dispose();
});
