import test from "node:test";
import assert from "node:assert/strict";
import * as sched from "../src/core/scheduler-actions.mjs";
import * as saveState from "../src/core/save-state.mjs";
import * as rules from "../src/core/rules.mjs";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

const CROPS = Object.freeze({
  wheat: Object.freeze({ n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 }),
  carrot: Object.freeze({ n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 20 }),
  strawberry: Object.freeze({ n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" }),
  tomato: Object.freeze({ n: "Domates", e: "🍅", cost: 100, sell: 300, t: 90, lv: 4, sea: "summer" })
});

const SEASONS = Object.freeze([
  Object.freeze({ k: "spring", n: "İlkbahar" }),
  Object.freeze({ k: "summer", n: "Yaz" }),
  Object.freeze({ k: "autumn", n: "Sonbahar" }),
  Object.freeze({ k: "winter", n: "Kış" })
]);

const CATALOGS = Object.freeze({ crops: CROPS, seasons: SEASONS });

function makeState(overrides = {}) {
  return {
    coins: 200,
    xp: rules.levelThreshold(4),
    set: 0,
    season: 0,
    tool: "water",
    autoOn: true,
    lastAuto: BASE_TIME,
    plots: Array.from({ length: 16 }, (_, i) => ({
      open: i < 4,
      crop: null,
      at: 0,
      dur: 0,
      wet: false
    })),
    gh: {
      own: false,
      plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true }))
    },
    hen: { own: false, eggs: 0, last: 0 },
    cow: { own: false, milk: 0, last: 0 },
    bee: { own: false, honey: 0, last: 0 },
    prod: { egg: 0, milk: 0, honey: 0 },
    up: {
      fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
      barn: 0, auto: 2, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
    },
    steward: {
      plantCrop: "wheat",
      collectEggs: true,
      collectMilk: true,
      collectHoney: true,
      autoWater: true,
      minCoins: 50
    },
    ...overrides
  };
}

test("1. Steward Sv. 2 replants independently of active tool (works when player selects water)", () => {
  const s = makeState({
    tool: "water",
    coins: 120,
    steward: { plantCrop: "carrot", fieldPlan:[["carrot",4]], collectEggs: true, collectMilk: true, collectHoney: true, autoWater: true, minCoins: 50 }
  });
  let draws = 0;
  const res = sched.runAutoReplant(s, CATALOGS, { nowMs: BASE_TIME, rng: () => { draws++; return 0.5; } });
  assert.equal(res.ok, true);
  assert.equal(res.code, "AUTO_REPLANTED");
  assert.equal(res.data.cropKey, "carrot");
  assert.equal(res.data.fieldPlanted, 4);
  assert.equal(res.changes.coins, 72); // 120 - 4*12 = 72 >= 50
  assert.equal(draws, 4);
});

test("2. Minimum coin reserve guard and insufficient funds protect player balance", () => {
  // 70 coins, minCoins=50, carrot cost=12 -> can only afford 1 plot (70-12=58 >= 50; 58-12=46 < 50!)
  const s = makeState({
    coins: 70,
    steward: { plantCrop: "carrot", fieldPlan:[["carrot",4]], collectEggs: true, collectMilk: true, collectHoney: true, autoWater: true, minCoins: 50 }
  });
  const res = sched.runAutoReplant(s, CATALOGS, { nowMs: BASE_TIME, rng: () => 0.5 });
  assert.equal(res.code, "AUTO_REPLANTED");
  assert.equal(res.data.plantedCount, 1);
  assert.equal(res.changes.coins, 58);
  assert.equal(res.data.blockedByMinCoins, true);

  // At 58 coins with minCoins=50 -> 0 planted, AUTO_REPLANT_RESERVE_GUARD, 0 RNG draws
  let draws = 0;
  const sAtReserve = makeState({
    coins: 58,
    steward: { plantCrop: "carrot", fieldPlan:[["carrot",4]], collectEggs: true, collectMilk: true, collectHoney: true, autoWater: true, minCoins: 50 }
  });
  const res2 = sched.runAutoReplant(sAtReserve, CATALOGS, { nowMs: BASE_TIME, rng: () => { draws++; return 0.5; } });
  assert.equal(res2.code, "AUTO_REPLANT_RESERVE_GUARD");
  assert.equal(res2.changes, null);
  assert.equal(draws, 0);

  // Insufficient funds even with minCoins=0 -> AUTO_REPLANT_INSUFFICIENT_COINS, 0 RNG draws
  const sPoor = makeState({
    coins: 10,
    steward: { plantCrop: "carrot", fieldPlan:[["carrot",4]], collectEggs: true, collectMilk: true, collectHoney: true, autoWater: true, minCoins: 0 }
  });
  const res3 = sched.runAutoReplant(sPoor, CATALOGS, { nowMs: BASE_TIME, rng: () => { draws++; return 0.5; } });
  assert.equal(res3.code, "AUTO_REPLANT_INSUFFICIENT_COINS");
  assert.equal(draws, 0);
});

test("3. Locked/invalid steward crops rejected safely; dynamic evolved crops supported", () => {
  // Lv 1 player with strawberry (lv 2) configured -> AUTO_REPLANT_LOCKED_CROP, 0 RNG draws
  let draws = 0;
  const sLocked = makeState({
    xp: 0,
    steward: { plantCrop: "strawberry", fieldPlan:[["strawberry",4]], collectEggs: true, collectMilk: true, collectHoney: true, autoWater: true, minCoins: 0 }
  });
  assert.equal(
    sched.runAutoReplant(sLocked, CATALOGS, { nowMs: BASE_TIME, rng: () => { draws++; return 0.5; } }).code,
    "AUTO_REPLANT_LOCKED_CROP"
  );
  assert.equal(sched.updateStewardConfig(sLocked, CATALOGS, { plantCrop: "strawberry" }).code, "LOCKED_STEWARD_CROP");
  assert.equal(sched.updateStewardConfig(sLocked, CATALOGS, { plantCrop: "unknown_seed" }).code, "INVALID_STEWARD_CROP");
  assert.equal(sched.updateStewardConfig(sLocked, CATALOGS, { minCoins: -10 }).code, "INVALID_MIN_COINS");
  assert.equal(draws, 0);

  // Dynamic evolved crop at Lv 10 works seamlessly
  const genCrop = { k: "gen0", n: "Altın Elma", e: "🍎", cost: 100, sell: 400, t: 120, lv: 10 };
  const genCatalogs = { crops: { ...CROPS, gen0: genCrop }, seasons: SEASONS };
  const sLv10 = makeState({ xp: rules.levelThreshold(10), coins: 500 });
  const upd = sched.updateStewardConfig(sLv10, genCatalogs, { plantCrop: "gen0", fieldPlan:[["gen0",4]], minCoins: 100 });
  assert.equal(upd.ok, true);
  assert.equal(upd.changes.steward.plantCrop, "gen0");

  const sWithGen = { ...sLv10, steward: upd.changes.steward };
  const plantRes = sched.runAutoReplant(sWithGen, genCatalogs, { nowMs: BASE_TIME, rng: () => 0.5 });
  assert.equal(plantRes.code, "AUTO_REPLANTED");
  assert.equal(plantRes.data.cropKey, "gen0");
  assert.equal(plantRes.data.plantedCount, 4);
  assert.equal(plantRes.changes.coins, 100); // exact minCoins=100 preserved
});

test("4. Animal collection respects tier gating, ownership, toggles, timestamps, and never double-collects", () => {
  // Sv. 1 collects ONLY hen eggs (even if cow & bee have stock)
  const sLv1 = makeState({
    up: { ...makeState().up, auto: 1 },
    hen: { own: true, eggs: 3, last: BASE_TIME - 60_000 },
    cow: { own: true, milk: 2, last: BASE_TIME - 60_000 },
    bee: { own: true, honey: 4, last: BASE_TIME - 90_000 }
  });
  const r1 = sched.runAutoCollectAnimals(sLv1, { nowMs: BASE_TIME });
  assert.equal(r1.code, "AUTO_ANIMALS_COLLECTED");
  assert.deepEqual(r1.data.byAnimal, { hen: 3, cow: 0, bee: 0 });
  assert.deepEqual(r1.changes.prodUpdates, { egg: 3 });
  assert.deepEqual(r1.changes.animalUpdates.hen, { eggs: 0, last: BASE_TIME });

  // Sv. 2 collects hen, cow, bee (respecting ownership & user toggle flags)
  const sLv2 = makeState({
    up: { ...makeState().up, auto: 2 },
    hen: { own: true, eggs: 2, last: BASE_TIME - 40_000 },
    cow: { own: false, milk: 5, last: BASE_TIME - 40_000 }, // unowned -> must NOT collect
    bee: { own: true, honey: 3, last: BASE_TIME - 70_000 },
    steward: { plantCrop: "wheat", collectEggs: true, collectMilk: true, collectHoney: false, autoWater: true, minCoins: 50 }
  });
  const r2 = sched.runAutoCollectAnimals(sLv2, { nowMs: BASE_TIME });
  assert.equal(r2.code, "AUTO_ANIMALS_COLLECTED");
  assert.deepEqual(r2.data.byAnimal, { hen: 2, cow: 0, bee: 0 });

  // Running immediately again after applying changes produces AUTO_ANIMALS_NONE (no double collection)
  const after = {
    ...sLv2,
    prod: { ...sLv2.prod, ...r2.changes.prodUpdates },
    hen: { ...sLv2.hen, ...r2.changes.animalUpdates.hen }
  };
  const r2Again = sched.runAutoCollectAnimals(after, { nowMs: BASE_TIME });
  assert.equal(r2Again.code, "AUTO_ANIMALS_NONE");
  assert.equal(r2Again.changes, null);
});

test("5. Auto-watering requires Sv. 3, respects autoWater toggle, caps at 4 plots, and skips wet/ripe plots", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 8,
    crop: i < 7 ? "carrot" : null,
    at: i === 0 ? BASE_TIME - 50_000 : BASE_TIME - 2_000, // plot 0 ripe, plots 1..6 growing
    dur: 20_000,
    wet: i === 1 // plot 1 already wet -> eligible dry growing plots are 2, 3, 4, 5, 6 (5 plots)
  }));

  // Sv. 2 cannot auto-water
  const sLv2 = makeState({ plots, up: { ...makeState().up, auto: 2 } });
  assert.equal(sched.runAutoWater(sLv2, { nowMs: BASE_TIME }).code, "AUTO_WATER_DISABLED");

  // Sv. 3 with autoWater=false does not water
  const sOff = makeState({
    plots,
    up: { ...makeState().up, auto: 3 },
    steward: { plantCrop: "wheat", collectEggs: true, collectMilk: true, collectHoney: true, autoWater: false, minCoins: 50 }
  });
  assert.equal(sched.runAutoWater(sOff, { nowMs: BASE_TIME }).code, "AUTO_WATER_DISABLED");

  // Sv. 3 with autoWater=true waters exactly 4 dry growing plots (2, 3, 4, 5) and leaves plot 6 dry
  const sLv3 = makeState({ plots, up: { ...makeState().up, auto: 3 } });
  const wRes = sched.runAutoWater(sLv3, { nowMs: BASE_TIME });
  assert.equal(wRes.code, "AUTO_WATERED");
  assert.equal(wRes.data.wateredCount, 4);
  assert.deepEqual(wRes.changes.plotPatches.map(p => p.index), [2, 3, 4, 5]);
  assert.ok(wRes.changes.plotPatches.every(p => p.patch.wet === true && p.patch.at < BASE_TIME - 2_000));
});

test("6. Save validation preserves schemaVersion: 2 backward compatibility and validates optional steward config", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 505 });
  try {
    const legacyV2 = JSON.parse(JSON.stringify(g.kf.getState()));
    delete legacyV2.steward;
    const okLegacy = g.kf.api.validateAndMigrateSave(legacyV2);
    assert.equal(okLegacy.ok, true);
    assert.equal(okLegacy.state.schemaVersion, 2);
    assert.equal(okLegacy.state.steward, undefined, "Omitted steward field remains cleanly optional");

    const withSteward = {
      ...legacyV2,
      steward: { plantCrop: "wheat", collectEggs: true, collectMilk: false, collectHoney: true, autoWater: false, minCoins: 120 }
    };
    const okSteward = g.kf.api.validateAndMigrateSave(withSteward);
    assert.equal(okSteward.ok, true);
    assert.deepEqual(okSteward.state.steward, withSteward.steward);

    // Invalid steward payloads rejected cleanly
    assert.equal(g.kf.api.validateAndMigrateSave({ ...legacyV2, steward: "bad" }).ok, false);
    assert.equal(g.kf.api.validateAndMigrateSave({ ...legacyV2, steward: { plantCrop: "nonexistent" } }).ok, false);
    assert.equal(g.kf.api.validateAndMigrateSave({ ...legacyV2, steward: { minCoins: -5 } }).ok, false);
    assert.equal(g.kf.api.validateAndMigrateSave({ ...legacyV2, steward: { autoWater: "yes" } }).ok, false);
    assert.equal(g.kf.api.validateAndMigrateSave({ ...legacyV2, steward: { unknownKey: 1 } }).ok, false);
  } finally {
    g.dispose();
  }
});

test("7. Live app end-to-end: disabled automation, Sv. 3 long-run 300ms loop, UI panel, export/import/reload, and full reset", () => {
  const storage = createMemoryStorage();
  const g1 = loadGame({ startTime: BASE_TIME, storage, seed: 606 });
  let exported;
  try {
    const S = g1.kf.getState();
    S.xp = rules.levelThreshold(6);
    S.coins = 500;
    S.up.auto = 3;
    S.autoOn = false;
    S.tool = "water"; // player holding watering can!
    S.gh.own = true;
    S.hen = { own: true, eggs: 2, last: BASE_TIME - 40_000 };
    S.cow = { own: true, milk: 1, last: BASE_TIME - 40_000 };
    S.bee = { own: true, honey: 1, last: BASE_TIME - 40_000 };
    S.plots[0] = { open: true, crop: "wheat", at: BASE_TIME - 20_000, dur: 8_000, wet: false };
    S.next = BASE_TIME + 999_999;
    S.nextBulk = BASE_TIME + 999_999;
    S.nextEv = BASE_TIME + 999_999;
    S.seasonUntil = BASE_TIME + 999_999;

    // 1. Production continues during the 40 seconds elapsed, but collection stays off.
    S.lastAuto = BASE_TIME - 10_000;
    g1.kf.api.tick();
    assert.equal(S.plots[0].crop, "wheat");
    assert.equal(S.hen.eggs, 4);
    assert.equal(S.cow.milk, 2);
    assert.equal(S.bee.honey, 2);
    assert.equal(S.lastAuto, BASE_TIME - 10_000);
    assert.equal(S.prod.egg, 0);
    assert.equal(S.prod.milk, 0);
    assert.equal(S.prod.honey, 0);

    // 2. Enable via Steward panel UI & configure independent crop + minCoins
    g1.kf.api.render();
    assert.equal(g1.document.getElementById("stewardPanel").style.display, "block");
    g1.document.getElementById("stewardExpand").click();
    assert.equal(g1.document.getElementById("stewardExpand").getAttribute("aria-expanded"), "true");
    assert.equal(g1.document.getElementById("stewardBody").getAttribute("hidden"), null);

    g1.kf.api.updateStewardConfig({ plantCrop: "carrot", fieldPlan:[["carrot",4]], minCoins: 100 });
    g1.document.getElementById("stewardToggle").click();
    assert.equal(S.autoOn, true);

    // 3. Simulate 60 seconds in real 300ms game-loop ticks (200 ticks)
    for (let step = 0; step < 200; step++) {
      g1.advance(300);
      g1.kf.api.tick();
      assert.ok(S.coins >= 100);
      if (step === 0) {
        assert.deepEqual([S.prod.egg, S.prod.milk, S.prod.honey], [4, 2, 2]);
        assert.deepEqual([S.hen.eggs, S.cow.milk, S.bee.honey], [0, 0, 0]);
      }
    }
    assert.ok(S.coins >= 100, `Min coin reserve (100) must never be violated; coins=${S.coins}`);
    assert.ok(S.stats.harvested >= 1, "Steward must harvest ripe crops");
    assert.ok(S.prod.egg >= 2 && S.prod.milk >= 1 && S.prod.honey >= 1, "Steward Sv. 3 must collect eggs, milk, and honey");
    assert.equal(S.plots.some(p => p.crop === "carrot" && p.wet), true, "Steward Sv. 3 must plant carrot (while tool=water) and auto-water it");

    exported = g1.kf.api.exportSaveCode();
  } finally {
    g1.dispose();
  }

  // 4. Reload from persisted localStorage and verify Steward preferences survived
  const g2 = loadGame({ startTime: BASE_TIME + 61_000, storage, seed: 606 });
  try {
    assert.equal(g2.kf.getStorageStatus().storageBlocked, false);
    assert.equal(g2.kf.getState().steward.plantCrop, "carrot");
    assert.equal(g2.kf.getState().steward.minCoins, 100);
    const reImp = g2.kf.api.importSaveCode(exported);
    assert.equal(reImp.ok, true);
    assert.equal(g2.kf.getState().steward.plantCrop, "carrot");

    // 5. Full reset clears steward config cleanly
    g2.kf.api.performFullReset();
    assert.equal(g2.kf.getState().steward, undefined);
    assert.equal(g2.document.getElementById("stewardPanel").style.display, "none");
  } finally {
    g2.dispose();
  }
});

test("8. Reserve edits survive a live cycle and invalid input preserves the saved value", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 607 });
  try {
    const s = g.kf.getState();
    s.up.auto = 2;
    s.autoOn = true;
    s.coins = 500;
    s.lastAuto = BASE_TIME - 3000;
    g.kf.api.updateStewardConfig({ minCoins: 100, plantCrop: "carrot" });
    g.document.getElementById("stewardExpand").click();
    const input = g.document.getElementById("stewardMinCoins");
    input.focus();
    input.value = "12";
    g.kf.api.tick();
    g.kf.api.render();
    assert.equal(s.lastAuto, BASE_TIME);
    assert.equal(input.value, "12");
    assert.equal(s.steward.minCoins, 100);
    for (const value of ["", "-5", "1.5", "1000000000001"]) {
      input.value = value;
      input.onchange({ target: input });
      assert.equal(s.steward.minCoins, 100);
      assert.equal(input.value, "100");
    }
    input.value = "0";
    input.onchange({ target: input });
    assert.equal(s.steward.minCoins, 0);
  } finally {
    g.dispose();
  }
});

test("9. Farm quotas protect manual plots, persist across import, and allow separate greenhouse planting", () => {
  const g = loadGame({startTime: BASE_TIME, seed: 608});
  try {
    const S = g.kf.getState(), api = g.kf.api;
    S.xp = rules.levelThreshold(6);
    S.coins = 20000;
    api.buyUp("auto");
    api.buyUp("auto");
    S.gh.own = true;
    const tick = () => {
      S.lastAuto = BASE_TIME - 5000;
      api.tick();
    };
    tick();
    assert.ok(S.plots.every(plot => !plot.crop));
    assert.ok(S.gh.plots.every(plot => !plot.crop));
    const el = id => g.document.getElementById(id);
    const setQuota = (key, count) => {
      el("stewardPlanCrop").value = key;
      el("stewardPlanCrop").onchange();
      el("stewardPlanCount").value = String(count);
      el("stewardPlanApply").click();
    };
    assert.equal(el("stewardExpand").getAttribute("aria-expanded"),"true");
    setQuota("wheat", 1);
    setQuota("carrot", 2);
    setQuota("carrot", 4);
    assert.match(el("stewardPlanMessage").textContent, /Açık tarla/);
    const existing = {open:true, crop:"wheat", at:BASE_TIME, dur:8000, wet:false};
    S.plots[1] = existing;
    S.tool = "water";
    tick();
    assert.equal(S.plots[0].crop, "wheat");
    assert.deepEqual(S.plots[1], existing);
    assert.equal(S.plots[2].crop, "carrot");
    assert.equal(S.plots[3].crop, null);
    S.plots[4].open = true;
    api.render();
    assert.match(el("stewardSummary").textContent, /3\/5/);
    assert.ok(S.gh.plots.every(plot => !plot.crop));
    el("stewardGreenhouse").click();
    tick();
    assert.ok(S.gh.plots.every(plot => plot.crop === "wheat"));
    assert.equal(S.plots[4].crop, null);
    assert.equal(api.importSaveCode(api.exportSaveCode()).ok, true);
    const restored = g.kf.getState().steward;
    assert.equal(JSON.stringify(restored.fieldPlan), '[["wheat",1],["carrot",2]]');
    assert.equal(restored.plantGreenhouse, true);
  } finally {
    g.dispose();
  }
});

test("10. Legacy saves never plant without explicit quotas, and pause preserves quotas and harvest", () => {
  const g = loadGame({startTime:BASE_TIME, seed:609});
  try {
    const api = g.kf.api;
    let s = g.kf.getState();
    s.xp = rules.levelThreshold(6);
    s.coins = 20000;
    s.up.auto = 2;
    s.autoOn = true;
    s.gh.own = true;
    s.steward = {plantCrop:"wheat", minCoins:50};
    assert.equal(api.importSaveCode(api.exportSaveCode()).ok,true);
    s = g.kf.getState();
    const tick = () => { s.lastAuto=BASE_TIME-10000; api.tick(); api.render(); };
    tick();
    assert.ok(s.plots.every(p=>!p.crop));
    assert.ok(s.gh.plots.every(p=>!p.crop));
    assert.equal(api.updateStewardConfig({fieldPlan:[["carrot",2]],plantCrop:"wheat",plantGreenhouse:true}).ok,true);
    const toggle = g.document.getElementById("stewardPlantPause");
    toggle.click();
    assert.equal(s.steward.plantPaused,true);
    s.plots[0] = {open:true,crop:"wheat",at:BASE_TIME-20000,dur:8000,wet:false};
    tick();
    assert.ok(s.stats.harvested>=1);
    assert.ok(s.plots.every(p=>!p.crop));
    assert.ok(s.gh.plots.every(p=>!p.crop));
    assert.equal(api.importSaveCode(api.exportSaveCode()).ok,true);
    s = g.kf.getState();
    assert.equal(s.steward.plantPaused,true);
    toggle.click();
    tick();
    assert.deepEqual(s.plots.slice(0,4).map(p=>p.crop),["carrot","carrot",null,null]);
    assert.equal(s.gh.plots.filter(p=>p.crop==="wheat").length,2);
    s.up.auto=1;
    s.plots[0]={open:true,crop:null,at:0,dur:0,wet:false};
    tick();
    assert.equal(s.plots[0].crop,null);
  } finally {g.dispose();}
});

test("11. Prestige clamps active steward fieldPlan to new open plots and overflowed saves remain editable downward", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 610 });
  try {
    const api = g.kf.api;
    const s = g.kf.getState();
    s.xp = rules.levelThreshold(6);
    s.coins = 50_000;
    s.up.auto = 2;
    s.plots.forEach(p => { p.open = true; });
    assert.equal(api.updateStewardConfig({ fieldPlan: [["wheat", 3], ["carrot", 8]] }).ok, true);

    api.landClick();
    api.landClick();
    assert.equal(s.set, 1);
    assert.equal(JSON.stringify(s.steward.fieldPlan), '[["wheat",3],["carrot",2]]');

    s.steward.fieldPlan = [["wheat", 6], ["carrot", 6]];
    assert.equal(api.updateStewardConfig({ fieldPlan: [["carrot", 6]] }).ok, true);
    assert.equal(api.updateStewardConfig({ fieldPlan: [["carrot", 7]] }).ok, false);
    assert.equal(api.updateStewardConfig({ fieldPlan: [["carrot", 5], ["wheat", 1]] }).ok, false);
  } finally {
    g.dispose();
  }
});
