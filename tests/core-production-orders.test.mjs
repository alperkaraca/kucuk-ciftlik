import test from "node:test";
import assert from "node:assert/strict";
import * as sched from "../src/core/scheduler-actions.mjs";
import * as rules from "../src/core/rules.mjs";
import { loadGame, createMemoryStorage, createMulberry32 } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

const SEASONS = Object.freeze([
  Object.freeze({ k: "spring", n: "İlkbahar" }),
  Object.freeze({ k: "summer", n: "Yaz" }),
  Object.freeze({ k: "autumn", n: "Sonbahar" }),
  Object.freeze({ k: "winter", n: "Kış" })
]);

const CROPS = Object.freeze({
  wheat: Object.freeze({ n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 }),
  carrot: Object.freeze({ n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 20 }),
  pumpkin: Object.freeze({ n: "Balkabağı", e: "🎃", cost: 40, sell: 110, t: 50, sea: "autumn" }),
  strawberry: Object.freeze({ n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" }),
  corn: Object.freeze({ n: "Mısır", e: "🌽", cost: 60, sell: 170, t: 60, lv: 3, sea: "summer" }),
  tomato: Object.freeze({ n: "Domates", e: "🍅", cost: 100, sell: 300, t: 90, lv: 4, sea: "summer" }),
  eggplant: Object.freeze({ n: "Patlıcan", e: "🍆", cost: 180, sell: 560, t: 120, lv: 5, sea: "autumn" }),
  grape: Object.freeze({ n: "Üzüm", e: "🍇", cost: 300, sell: 1000, t: 180, lv: 6, sea: "autumn" })
});

const PROD = Object.freeze({
  egg: Object.freeze({ n: "Yumurta", e: "🥚", v: 8 }),
  milk: Object.freeze({ n: "Süt", e: "🥛", v: 14 }),
  honey: Object.freeze({ n: "Bal", e: "🍯", v: 22 }),
  omelet: Object.freeze({ n: "Omlet", e: "🍳", v: 34 }),
  butter: Object.freeze({ n: "Tereyağı", e: "🧈", v: 80 }),
  cheese: Object.freeze({ n: "Peynir", e: "🧀", v: 140 }),
  icecream: Object.freeze({ n: "Dondurma", e: "🍦", v: 220 }),
  pie: Object.freeze({ n: "Balkabaklı Turta", e: "🥧", v: 320 })
});

const RECIPES = Object.freeze([
  Object.freeze({ k: "omelet", need: Object.freeze({ egg: 2 }) }),
  Object.freeze({ k: "butter", need: Object.freeze({ milk: 3 }) }),
  Object.freeze({ k: "cheese", need: Object.freeze({ milk: 4 }) }),
  Object.freeze({ k: "icecream", need: Object.freeze({ milk: 2, strawberry: 1 }) }),
  Object.freeze({ k: "pie", need: Object.freeze({ egg: 2, milk: 1, pumpkin: 1 }) })
]);

const CATALOGS = Object.freeze({
  crops: CROPS,
  products: PROD,
  recipes: RECIPES,
  seasons: SEASONS,
  farmers: sched.FARMER_SPECS
});

function makeState(overrides = {}) {
  return {
    coins: 500,
    xp: rules.levelThreshold(6),
    set: 0,
    season: 0,
    hot: [],
    tool: "wheat",
    autoOn: true,
    ev: null,
    crow: null,
    plots: Array.from({ length: 16 }, (_, i) => ({
      open: i < 8,
      crop: null,
      at: 0,
      dur: 0,
      wet: false
    })),
    gh: {
      own: false,
      plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true }))
    },
    inv: { wheat: 0, carrot: 0, pumpkin: 0, strawberry: 0, corn: 0, tomato: 0, eggplant: 0, grape: 0 },
    prod: { egg: 0, milk: 0, honey: 0, omelet: 0, butter: 0, cheese: 0, icecream: 0, pie: 0 },
    hen: { own: false, eggs: 0, last: 0 },
    cow: { own: false, milk: 0, last: 0 },
    bee: { own: false, honey: 0, last: 0 },
    farmers: [],
    up: {
      fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
      barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
    },
    ...overrides
  };
}

test("1. getFarmProductionProfile tracks open plots, greenhouse bonus, active crops, active steward plan, and animal rates", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 6,
    crop: i < 3 ? "carrot" : null,
    at: 0,
    dur: 0,
    wet: false
  }));
  const s = makeState({
    plots,
    gh: {
      own: true,
      plots: [
        { crop: "strawberry", at: 0, dur: 0, wet: true },
        { crop: null, at: 0, dur: 0, wet: true },
        { crop: null, at: 0, dur: 0, wet: true },
        { crop: null, at: 0, dur: 0, wet: true }
      ]
    },
    hen: { own: true, eggs: 1, last: 0 },
    cow: { own: true, milk: 0, last: 0 },
    up: { ...makeState().up, auto: 2, care: 2 },
    steward: {
      plantCrop: "strawberry",
      fieldPlan: [["carrot", 4], ["tomato", 4]], // clamps to 6 open -> carrot:4, tomato:2
      plantGreenhouse: true,
      plantPaused: false
    }
  });

  const p = sched.getFarmProductionProfile(s, CATALOGS);
  assert.equal(p.openPlots, 6);
  assert.equal(p.ghPlots, 4);
  assert.ok(Math.abs(p.effectivePlots - (6 + 4 * 1.4)) < 1e-9);
  assert.deepEqual(p.activeCrops, { carrot: 3, strawberry: 1 });
  assert.deepEqual(p.plannedCrops, { carrot: 4, tomato: 2, strawberry: 4 });
  assert.ok(p.animalRatePerMin.egg > 3.5);
  assert.ok(p.animalRatePerMin.milk > 2.5);
  assert.equal(p.animalRatePerMin.honey, 0);

  // Paused steward plan does not contribute plannedCrops
  const pPaused = sched.getFarmProductionProfile(
    { ...s, steward: { ...s.steward, plantPaused: true } },
    CATALOGS
  );
  assert.deepEqual(pPaused.plannedCrops, {});
});

test("2. estimateItemFeasibleQuantity caps impossible orders and scales up with stock and care upgrades", () => {
  // Single cow (care=0): 30s/milk -> 180s farmer window = 6 milk = 1 cheese; 600s bulk window = 20 milk = 5 cheese
  const sCow = makeState({ cow: { own: true, milk: 0, last: 0 } });
  assert.equal(sched.estimateItemFeasibleQuantity("cheese", 180_000, sCow, CATALOGS), 1);
  assert.equal(sched.estimateItemFeasibleQuantity("cheese", 600_000, sCow, CATALOGS), 5);

  // Existing milk stock (12 milk -> +3 cheese) + ready cheese stock (2) raises 600s feasibility to 2 + floor(32/4) = 10
  const sStock = makeState({
    cow: { own: true, milk: 0, last: 0 },
    prod: { ...makeState().prod, milk: 12, cheese: 2 }
  });
  assert.equal(sched.estimateItemFeasibleQuantity("cheese", 600_000, sStock, CATALOGS), 10);

  // Max animal care upgrade (care=4 -> 15.6s/milk -> 38 milk in 600s -> 9 cheese)
  const sCare = makeState({
    cow: { own: true, milk: 0, last: 0 },
    up: { ...makeState().up, care: 4 }
  });
  assert.equal(sched.estimateItemFeasibleQuantity("cheese", 600_000, sCare, CATALOGS), 9);

  // Farmer order for cheese with 0 stock and 1 cow (care=0) never asks for impossible 2x cheese
  const sFarmerCheese = makeState({
    cow: { own: true, milk: 0, last: 0 },
    hen: { own: false, eggs: 0, last: 0 },
    xp: 0 // Lv 1 -> orderable products: [butter, cheese] (no strawberry/hen)
  });
  // seq: farmer=0, prodChance=0.1 (<0.35), item=0.9 (cheese), qty=0.99 (baseQ=2 -> clamped to 1!)
  const seq = [0.0, 0.1, 0.9, 0.99];
  let idx = 0;
  const ord = sched.createFarmerOrder(sFarmerCheese, CATALOGS, { nowMs: BASE_TIME, rng: () => seq[idx++] });
  assert.equal(ord.ok, true);
  assert.equal(ord.data.itemKey, "cheese");
  assert.equal(ord.data.baseQuantity, 2);
  assert.equal(ord.data.feasibleCap, 1);
  assert.equal(ord.data.order.q, 1);
});

test("3. Weighted selection favors planted, stocked, and steward-planned crops and penalizes duplicate active orders", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 8,
    crop: i < 5 ? "carrot" : null,
    at: 0,
    dur: 0,
    wet: false
  }));
  const s = makeState({
    plots,
    inv: { ...makeState().inv, carrot: 6 },
    up: { ...makeState().up, auto: 2 },
    steward: { plantCrop: "carrot", fieldPlan: [["carrot", 6]], plantGreenhouse: false, plantPaused: false }
  });

  const wCarrot = sched.computeOrderItemWeight("carrot", false, s, CATALOGS);
  const wGrape = sched.computeOrderItemWeight("grape", false, s, CATALOGS);
  assert.ok(wCarrot >= wGrape * 8, `Expected actively farmed carrot (${wCarrot}) to outweigh idle grape (${wGrape})`);

  // Duplicate active order reduces weight by ORDER_DUPLICATE_ITEM_MULT (0.35)
  const sDup = {
    ...s,
    farmers: [{ n: "Ayşe Teyze", e: "👩‍🌾", crop: "carrot", q: 2, pay: 80, dur: 120_000, until: BASE_TIME + 100_000 }]
  };
  const wCarrotDup = sched.computeOrderItemWeight("carrot", false, sDup, CATALOGS);
  assert.ok(Math.abs(wCarrotDup - wCarrot * sched.ORDER_DUPLICATE_ITEM_MULT) < 1e-9);

  // Statistical deterministic check across 200 draws: carrot should dominate (>50% of 8 unlocked crops vs 12.5% uniform)
  const rng = createMulberry32(2026);
  let carrotHits = 0;
  for (let i = 0; i < 200; i++) {
    const res = sched.createFarmerOrder(s, CATALOGS, { nowMs: BASE_TIME, rng });
    assert.equal(res.ok, true);
    if (res.data.itemKey === "carrot") carrotHits++;
  }
  assert.ok(carrotHits > 100, `Expected actively farmed carrot to exceed 50% of orders, got ${carrotHits}/200`);
});

test("4. Workshop readiness lifts farmer product chance from 35% to 50% without extra RNG draws", () => {
  const sNotReady = makeState({ hen: { own: true, eggs: 0, last: 0 } });
  const sReady = makeState({ hen: { own: true, eggs: 0, last: 0 }, prod: { ...makeState().prod, egg: 4 } });

  // prodChanceRoll = 0.42 is between 0.35 and 0.50: crop when not ready, workshop omelet when ready!
  let i1 = 0;
  const seq1 = [0.0, 0.42, 0.0, 0.0];
  const rNotReady = sched.createFarmerOrder(sNotReady, CATALOGS, { nowMs: BASE_TIME, rng: () => seq1[i1++] });
  assert.equal(rNotReady.data.fromWorkshopPool, false);
  assert.equal(i1, 4);

  let i2 = 0;
  const seq2 = [0.0, 0.42, 0.0, 0.0];
  const rReady = sched.createFarmerOrder(sReady, CATALOGS, { nowMs: BASE_TIME, rng: () => seq2[i2++] });
  assert.equal(rReady.data.fromWorkshopPool, true);
  assert.equal(rReady.data.itemKey, "omelet");
  assert.equal(i2, 4);
});

test("5. Bulk orders include actively farmed crops alongside workshop products while honoring capacity", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 12,
    crop: i < 10 ? "tomato" : null,
    at: 0,
    dur: 0,
    wet: false
  }));
  const s = makeState({
    plots,
    hen: { own: true, eggs: 0, last: 0 }, // omelet unlocked
    inv: { ...makeState().inv, tomato: 12 },
    up: { ...makeState().up, auto: 2 },
    steward: { plantCrop: "tomato", fieldPlan: [["tomato", 10]], plantGreenhouse: false, plantPaused: false }
  });

  const rng = createMulberry32(777);
  let sawTomato = 0;
  let sawOmelet = 0;
  for (let i = 0; i < 100; i++) {
    const res = sched.createBulkOrder(s, CATALOGS, { nowMs: BASE_TIME, rng });
    assert.equal(res.ok, true);
    assert.ok(res.data.order.q <= res.data.feasibleCap, "Bulk order must never exceed feasibleCap");
    if (res.data.itemKey === "tomato") sawTomato++;
    if (res.data.itemKey === "omelet") sawOmelet++;
  }
  assert.ok(sawTomato > 50, `Actively farmed tomato should appear prominently in bulk orders (${sawTomato}/100)`);
  assert.ok(sawOmelet > 5, `Workshop omelet should still appear in bulk orders (${sawOmelet}/100)`);
});

test("6. Live app integration: evolved late-game farm gets relevant orders and keeps schemaVersion: 2 intact", () => {
  const storage = createMemoryStorage();
  const g = loadGame({ startTime: BASE_TIME, storage, seed: 808 });
  try {
    const S = g.kf.getState();
    S.xp = rules.levelThreshold(12);
    S.coins = 100_000;
    g.kf.api.evolve(10);
    g.kf.api.evolve(11);
    g.kf.api.evolve(12);
    const chosenGen = S.gen[0].k;
    const chosenArt = S.gen[0].pk;

    S.plots.forEach((p, idx) => {
      p.open = idx < 12;
      p.crop = idx < 10 ? chosenGen : null;
      p.at = BASE_TIME;
      p.dur = 120_000;
    });
    S.inv[chosenGen] = 8;
    S.up.auto = 2;
    assert.equal(g.kf.api.updateStewardConfig({ fieldPlan: [[chosenGen, 10]] }).ok, true);

    let relevantHits = 0;
    for (let i = 0; i < 40; i++) {
      S.farmers = [];
      g.kf.api.spawnFarmer();
      assert.equal(S.farmers.length, 1);
      if (S.farmers[0].crop === chosenGen || S.farmers[0].crop === chosenArt) relevantHits++;
    }
    assert.ok(relevantHits >= 20, `Actively farmed evolved crop ${chosenGen} (or its artisan ${chosenArt}) should dominate orders (${relevantHits}/40)`);

    // Save/export/import stays schemaVersion 2 with zero new fields
    const saved = JSON.parse(storage.getItem("ciftlik-v1"));
    assert.equal(saved.schemaVersion, 2);
    const reImp = g.kf.api.importSaveCode(g.kf.api.exportSaveCode());
    assert.equal(reImp.ok, true);
  } finally {
    g.dispose();
  }
});

test("7. Late-game dilution resistance: actively farmed crop retains majority share even among 40 unlocked crops", () => {
  const manyCrops = { ...CROPS };
  const manyInv = { ...makeState().inv };
  for (let i = 0; i < 32; i++) {
    const k = `gen${i}`;
    manyCrops[k] = { k, n: `Nadir Ürün ${i}`, e: "🍎", cost: 200, sell: 900, t: 120, lv: 10 };
    manyInv[k] = 0;
  }
  manyInv.gen0 = 10;
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 12,
    crop: i < 10 ? "gen0" : null,
    at: 0,
    dur: 120_000,
    wet: false
  }));
  const s = makeState({
    xp: rules.levelThreshold(15),
    plots,
    inv: manyInv,
    up: { ...makeState().up, auto: 2 },
    steward: { plantCrop: "gen0", fieldPlan: [["gen0", 10]], plantGreenhouse: false, plantPaused: false }
  });
  const bigCatalogs = { ...CATALOGS, crops: manyCrops, recipes: [] };
  const rng = createMulberry32(909);
  let gen0Hits = 0;
  for (let i = 0; i < 200; i++) {
    const res = sched.createFarmerOrder(s, bigCatalogs, { nowMs: BASE_TIME, rng });
    assert.equal(res.ok, true);
    if (res.data.itemKey === "gen0") gen0Hits++;
  }
  // Uniform across 40 crops would be ~5/200 (2.5%); bounded idle budget keeps gen0 > 60% (>120/200)!
  assert.ok(gen0Hits > 120, `Expected active gen0 to hold >60% share among 40 crops, got ${gen0Hits}/200`);
});
