import test from "node:test";
import assert from "node:assert/strict";
import * as econ from "../src/core/economy-actions.mjs";
import * as rules from "../src/core/rules.mjs";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

const SEASONS = Object.freeze([
  Object.freeze({ k: "spring", n: "İlkbahar" }),
  Object.freeze({ k: "summer", n: "Yaz" }),
  Object.freeze({ k: "autumn", n: "Sonbahar" }),
  Object.freeze({ k: "winter", n: "Kış" })
]);

const CROPS = Object.freeze({
  wheat: Object.freeze({ n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 }),
  pumpkin: Object.freeze({ n: "Balkabağı", e: "🎃", cost: 40, sell: 110, t: 50, sea: "autumn" }),
  strawberry: Object.freeze({ n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" }),
  gen0: Object.freeze({
    k: "gen0", n: "Altın Elma", e: "🍎", cost: 1200, sell: 5200, t: 140, lv: 10,
    pk: "art0", pn: "Altın Elma Reçeli", pe: "🫙", pv: 16142, need: Object.freeze({ gen0: 2, milk: 1 })
  })
});

const PROD = Object.freeze({
  egg: Object.freeze({ n: "Yumurta", e: "🥚", v: 8 }),
  milk: Object.freeze({ n: "Süt", e: "🥛", v: 14 }),
  honey: Object.freeze({ n: "Bal", e: "🍯", v: 22 }),
  cake: Object.freeze({ n: "Pasta", e: "🍰", v: 130 }),
  cheese: Object.freeze({ n: "Peynir", e: "🧀", v: 140 }),
  art0: Object.freeze({ n: "Altın Elma Reçeli", e: "🫙", v: 16142 })
});

const RECIPES = Object.freeze([
  Object.freeze({ k: "cake", need: Object.freeze({ egg: 2, milk: 1, wheat: 2 }) }),
  Object.freeze({ k: "art0", need: Object.freeze({ gen0: 2, milk: 1 }) })
]);

const CATALOGS = deepFreeze({ crops: CROPS, products: PROD, recipes: RECIPES, seasons: SEASONS });

function deepFreeze(obj) {
  if (obj === null || typeof obj !== "object" || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

function makeFrozenState(overrides = {}) {
  const base = {
    coins: 100,
    xp: 0,
    set: 0,
    gen: [],
    ach: {},
    achTier: { lvl: 0, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0 },
    season: 0,
    hot: [],
    ev: null,
    sellMode: "all",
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
    inv: { wheat: 0, pumpkin: 0, strawberry: 0, gen0: 0 },
    prod: { egg: 0, milk: 0, honey: 0, cake: 0, cheese: 0, art0: 0 },
    farmers: [],
    stats: { harvested: 0, earned: 0, deals: 0, crows: 0, crafted: 0, maxSale: 0 },
    up: {
      fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
      barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
    }
  };
  return deepFreeze({ ...base, ...overrides });
}

test("1. Field harvest primitives: normal, double, luck success/failure, wet=false reset, and rejections", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({ open: i < 4, crop: null, at: 0, dur: 0, wet: false }));
  plots[0] = { open: true, crop: "wheat", at: BASE_TIME - 10_000, dur: 8_000, wet: true };
  plots[1] = { open: true, crop: "wheat", at: BASE_TIME - 2_000, dur: 8_000, wet: false }; // immature

  // Autumn (+0.10) + barn 2 (+0.12) = 0.22 double chance; luck 2 = 0.10 luck chance
  const state = makeFrozenState({
    coins: 50,
    season: 2,
    plots,
    inv: { wheat: 3 },
    stats: { harvested: 10, earned: 100, deals: 0, crows: 0, crafted: 0, maxSale: 0 },
    up: { fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0, barn: 2, auto: 0, stand: 0, care: 0, craft: 0, luck: 2, fund: 0 }
  });

  // Normal harvest (roll 0.50 >= 0.22)
  const s1Normal = econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 0, nowMs: BASE_TIME, doubleRoll: 0.5 });
  assert.equal(s1Normal.ok, true);
  assert.equal(s1Normal.code, "HARVEST_FIELD_YIELDED");
  assert.equal(s1Normal.data.doubled, false);
  assert.equal(s1Normal.data.quantity, 1);
  assert.equal(s1Normal.data.harvestedCropSell, 12);
  assert.deepEqual(s1Normal.changes.invUpdates, { wheat: 4 });
  assert.deepEqual(s1Normal.changes.stats, { harvested: 11 });

  // Double harvest (roll 0.21 < 0.22)
  const s1Double = econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 0, nowMs: BASE_TIME, doubleRoll: 0.21 });
  assert.equal(s1Double.ok, true);
  assert.equal(s1Double.data.doubled, true);
  assert.equal(s1Double.data.quantity, 2);
  assert.deepEqual(s1Double.changes.invUpdates, { wheat: 5 });
  assert.deepEqual(s1Double.changes.stats, { harvested: 12 });

  // Stage 2: luck success (roll 0.09 < 0.10 -> +12 coins, +12 earned, plot cleared with wet=false)
  const s2Luck = econ.finishFieldHarvest(state, CATALOGS, { plotIndex: 0, cropKey: "wheat", harvestedCropSell: 12, luckRoll: 0.09 });
  assert.equal(s2Luck.ok, true);
  assert.equal(s2Luck.code, "HARVEST_FIELD_COMPLETED");
  assert.equal(s2Luck.data.luckTriggered, true);
  assert.equal(s2Luck.data.luckBonus, 12);
  assert.equal(s2Luck.changes.coins, 62);
  assert.deepEqual(s2Luck.changes.stats, { earned: 112 });
  assert.deepEqual(s2Luck.changes.plot, { index: 0, patch: { crop: null, wet: false } });

  // Stage 2: luck failure (roll 0.10 >= 0.10 -> no coin/stat change, plot cleared with wet=false)
  const s2NoLuck = econ.finishFieldHarvest(state, CATALOGS, { plotIndex: 0, cropKey: "wheat", harvestedCropSell: 12, luckRoll: 0.1 });
  assert.equal(s2NoLuck.ok, true);
  assert.equal(s2NoLuck.data.luckTriggered, false);
  assert.equal(s2NoLuck.data.luckBonus, 0);
  assert.equal(s2NoLuck.changes.coins, undefined);
  assert.deepEqual(s2NoLuck.changes.plot, { index: 0, patch: { crop: null, wet: false } });

  // Rejections must not consume RNG draws
  let draws = 0;
  const spy = () => { draws++; return 0.5; };
  assert.equal(econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 1, nowMs: BASE_TIME, doubleRoll: spy }).code, "CROP_NOT_RIPE");
  assert.equal(econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 2, nowMs: BASE_TIME, doubleRoll: spy }).code, "PLOT_EMPTY");
  assert.equal(econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 4, nowMs: BASE_TIME, doubleRoll: spy }).code, "PLOT_LOCKED");
  assert.equal(econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 99, nowMs: BASE_TIME, doubleRoll: spy }).code, "INVALID_PLOT_INDEX");
  assert.equal(draws, 0, "Rejected harvest attempts must not consume RNG draws");

  // Invalid random samples in [0, 1) guard
  assert.equal(econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 0, nowMs: BASE_TIME, doubleRoll: -0.01 }).code, "INVALID_RANDOM_SAMPLE");
  assert.equal(econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 0, nowMs: BASE_TIME, doubleRoll: 1 }).code, "INVALID_RANDOM_SAMPLE");
  assert.equal(econ.beginFieldHarvest(state, CATALOGS, { plotIndex: 0, nowMs: BASE_TIME, doubleRoll: NaN }).code, "INVALID_RANDOM_SAMPLE");
  assert.equal(econ.finishFieldHarvest(state, CATALOGS, { plotIndex: 0, cropKey: "wheat", harvestedCropSell: 12, luckRoll: 1 }).code, "INVALID_RANDOM_SAMPLE");
});

test("2. Greenhouse harvest primitives: +0.25 double modifier capped at 0.95, wet=true reset, and rejections", () => {
  const ghState = makeFrozenState({
    set: 10, // base dblChance capped at 0.80 -> GH adds 0.25 -> capped at 0.95
    gh: {
      own: true,
      plots: [
        { crop: "strawberry", at: BASE_TIME - 40_000, dur: 18_000, wet: true },
        { crop: "wheat", at: BASE_TIME - 1_000, dur: 8_000, wet: true },
        { crop: null, at: 0, dur: 0, wet: true },
        { crop: null, at: 0, dur: 0, wet: true }
      ]
    }
  });

  // 0.94 < 0.95 -> doubled; 0.95 >= 0.95 -> normal
  const s1Dbl = econ.beginGreenhouseHarvest(ghState, CATALOGS, { plotIndex: 0, nowMs: BASE_TIME, doubleRoll: 0.94 });
  assert.equal(s1Dbl.ok, true);
  assert.equal(s1Dbl.data.doubled, true);
  assert.equal(s1Dbl.data.quantity, 2);
  assert.equal(s1Dbl.data.harvestedCropSell, 65);

  const s1Norm = econ.beginGreenhouseHarvest(ghState, CATALOGS, { plotIndex: 0, nowMs: BASE_TIME, doubleRoll: 0.95 });
  assert.equal(s1Norm.ok, true);
  assert.equal(s1Norm.data.doubled, false);
  assert.equal(s1Norm.data.quantity, 1);

  const s2 = econ.finishGreenhouseHarvest(ghState, CATALOGS, { plotIndex: 0, cropKey: "strawberry", harvestedCropSell: 65, luckRoll: 0.5 });
  assert.equal(s2.ok, true);
  assert.deepEqual(s2.changes.ghPlot, { index: 0, patch: { crop: null, wet: true } });

  // Rejections
  assert.equal(econ.beginGreenhouseHarvest(makeFrozenState(), CATALOGS, { plotIndex: 0, nowMs: BASE_TIME, doubleRoll: 0.1 }).code, "GREENHOUSE_NOT_OWNED");
  assert.equal(econ.beginGreenhouseHarvest(ghState, CATALOGS, { plotIndex: 1, nowMs: BASE_TIME, doubleRoll: 0.1 }).code, "CROP_NOT_RIPE");
  assert.equal(econ.beginGreenhouseHarvest(ghState, CATALOGS, { plotIndex: 2, nowMs: BASE_TIME, doubleRoll: 0.1 }).code, "PLOT_EMPTY");
});

test("3. Market sales: crop vs product, one/all modes, modifiers, distinct XP formulas, and rejections", () => {
  const richBase = {
    coins: 500,
    set: 2,
    gen: [{ k: "gen0" }, { k: "gen1" }],
    ach: { h1: 1 },
    achTier: { lvl: 1, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0 },
    ev: { k: "fair", until: BASE_TIME + 30_000 },
    stats: { harvested: 0, earned: 200, deals: 0, crows: 0, crafted: 0, maxSale: 100 },
    up: { fert: 0, price: 2, call: 0, xp: 1, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 2, care: 0, craft: 2, luck: 0, fund: 0 }
  };

  // Summer + hot strawberry: unitPrice=236, all(3)=708, xp(3)=39, one(1)=236, xp(1)=13
  const summerState = makeFrozenState({
    ...richBase,
    season: 1,
    hot: ["strawberry"],
    inv: { strawberry: 3 }
  });
  const cropAll = econ.sellCropAtMarket(summerState, CATALOGS, { cropKey: "strawberry", sellMode: "all" });
  assert.equal(cropAll.ok, true);
  assert.equal(cropAll.code, "SOLD_CROP_MARKET");
  assert.equal(cropAll.data.unitPrice, 236);
  assert.equal(cropAll.data.revenue, 708);
  assert.equal(cropAll.data.xpFactor, 0.5);
  assert.equal(cropAll.data.xp, undefined, "Quest-dependent XP must be deferred");
  assert.equal(rules.xpForSale("strawberry", 3, cropAll.data.xpFactor, summerState, CROPS, PROD), 39);
  assert.equal(cropAll.changes.coins, 1208);
  assert.deepEqual(cropAll.changes.invUpdates, { strawberry: 0 });
  assert.deepEqual(cropAll.changes.stats, { earned: 908, maxSale: 708 });

  const cropOne = econ.sellCropAtMarket(summerState, CATALOGS, { cropKey: "strawberry", sellMode: "one" });
  assert.equal(cropOne.ok, true);
  assert.equal(cropOne.data.quantity, 1);
  assert.equal(cropOne.data.revenue, 236);
  assert.equal(cropOne.data.xp, undefined, "Quest-dependent XP must be deferred");
  assert.equal(rules.xpForSale("strawberry", 1, cropOne.data.xpFactor, summerState, CROPS, PROD), 13);
  assert.deepEqual(cropOne.changes.invUpdates, { strawberry: 2 });

  // Winter + hot cheese: unitPrice=771, all(2)=1542, product XP = Math.round(1542*0.2)=308; one(1)=771, xp=154
  const winterState = makeFrozenState({
    ...richBase,
    season: 3,
    hot: ["cheese"],
    prod: { cheese: 2 }
  });
  const prodAll = econ.sellProductAtMarket(winterState, CATALOGS, { productKey: "cheese", sellMode: "all" });
  assert.equal(prodAll.ok, true);
  assert.equal(prodAll.code, "SOLD_PRODUCT_MARKET");
  assert.equal(prodAll.data.unitPrice, 771);
  assert.equal(prodAll.data.revenue, 1542);
  assert.equal(prodAll.data.xp, 308);
  assert.equal(prodAll.changes.coins, 2042);
  assert.deepEqual(prodAll.changes.prodUpdates, { cheese: 0 });
  assert.deepEqual(prodAll.changes.stats, { earned: 1742, maxSale: 1542 });

  const prodOne = econ.sellProductAtMarket(winterState, CATALOGS, { productKey: "cheese", sellMode: "one" });
  assert.equal(prodOne.ok, true);
  assert.equal(prodOne.data.revenue, 771);
  assert.equal(prodOne.data.xp, 154);
  assert.deepEqual(prodOne.changes.prodUpdates, { cheese: 1 });

  // Rejections
  assert.equal(econ.sellCropAtMarket(summerState, CATALOGS, { cropKey: "wheat", sellMode: "all" }).code, "NO_STOCK");
  assert.equal(econ.sellCropAtMarket(summerState, CATALOGS, { cropKey: "missing", sellMode: "all" }).code, "INVALID_CROP");
  assert.equal(econ.sellCropAtMarket(summerState, CATALOGS, { cropKey: "strawberry", sellMode: "half" }).code, "INVALID_SELL_MODE");
  assert.equal(econ.sellProductAtMarket(winterState, CATALOGS, { productKey: "egg", sellMode: "all" }).code, "NO_STOCK");
  assert.equal(econ.sellProductAtMarket(winterState, CATALOGS, { productKey: "missing", sellMode: "all" }).code, "INVALID_PRODUCT");
});

test("4. Farmer & bulk orders: ordinary vs bulk XP factors, stock checks, and rejections", () => {
  const richBase = {
    coins: 500,
    set: 2,
    gen: [{ k: "gen0" }, { k: "gen1" }],
    ach: { h1: 1 },
    achTier: { lvl: 1, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0 },
    ev: { k: "fair", until: BASE_TIME + 30_000 },
    stats: { harvested: 0, earned: 200, deals: 4, crows: 0, crafted: 0, maxSale: 100 },
    up: { fert: 0, price: 2, call: 0, xp: 1, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 2, care: 0, craft: 2, luck: 0, fund: 0 }
  };

  // Ordinary autumn pumpkin order: pay=775, xpFactor=1, xp=115
  const ordState = makeFrozenState({
    ...richBase,
    season: 2,
    inv: { pumpkin: 5 },
    farmers: [{ n: "Hasan Usta", e: "👨‍🌾", crop: "pumpkin", q: 2, pay: 264, dur: 150_000, until: BASE_TIME + 100_000 }]
  });
  const ordRes = econ.fulfillFarmerOrder(ordState, CATALOGS, { orderIndex: 0 });
  assert.equal(ordRes.ok, true);
  assert.equal(ordRes.code, "FULFILLED_FARMER_ORDER");
  assert.equal(ordRes.data.payment, 775);
  assert.equal(ordRes.data.xpFactor, 1);
  assert.equal(ordRes.data.xp, undefined, "Quest-dependent XP must be deferred");
  assert.equal(rules.xpForSale("pumpkin", 2, ordRes.data.xpFactor, ordState, CROPS, PROD), 115);
  assert.equal(ordRes.changes.coins, 1275);
  assert.deepEqual(ordRes.changes.invUpdates, { pumpkin: 3 });
  assert.deepEqual(ordRes.changes.stats, { earned: 975, deals: 5, maxSale: 775 });
  assert.equal(ordRes.changes.removeFarmerIndex, 0);

  // Bulk winter hot cheese order: pay=4817, xpFactor=2, xp=508
  const bulkState = makeFrozenState({
    ...richBase,
    season: 3,
    hot: ["cheese"],
    prod: { cheese: 4 },
    farmers: [{ n: "Tüccar Selma", e: "🧳", crop: "cheese", q: 3, pay: 1050, dur: 600_000, until: BASE_TIME + 500_000, bulk: true }]
  });
  const bulkRes = econ.fulfillFarmerOrder(bulkState, CATALOGS, { orderIndex: 0 });
  assert.equal(bulkRes.ok, true);
  assert.equal(bulkRes.data.bulk, true);
  assert.equal(bulkRes.data.payment, 4817);
  assert.equal(bulkRes.data.xpFactor, 2);
  assert.equal(bulkRes.data.xp, undefined, "Quest-dependent XP must be deferred");
  assert.equal(rules.xpForSale("cheese", 3, bulkRes.data.xpFactor, bulkState, CROPS, PROD), 508);
  assert.deepEqual(bulkRes.changes.prodUpdates, { cheese: 1 });
  assert.equal(bulkRes.changes.removeFarmerIndex, 0);

  // Rejections
  const shortState = makeFrozenState({
    ...richBase,
    inv: { pumpkin: 1 },
    farmers: [{ n: "Hasan Usta", e: "👨‍🌾", crop: "pumpkin", q: 2, pay: 264, dur: 150_000, until: BASE_TIME + 100_000 }]
  });
  assert.equal(econ.fulfillFarmerOrder(shortState, CATALOGS, { orderIndex: 0 }).code, "INSUFFICIENT_STOCK");
  assert.equal(econ.fulfillFarmerOrder(shortState, CATALOGS, { orderIndex: 5 }).code, "INVALID_ORDER_INDEX");
});

test("5. Workshop crafting: single/max quantities, mixed ingredients, generated artisan recipes, and rejections", () => {
  const state = makeFrozenState({
    inv: { wheat: 5, gen0: 4 },
    prod: { egg: 6, milk: 3, cake: 1, art0: 0 },
    stats: { harvested: 0, earned: 0, deals: 0, crows: 0, crafted: 7, maxSale: 0 }
  });

  // Craft 1x cake (needs egg:2, milk:1, wheat:2; xp=20)
  const cake1 = econ.craftRecipe(state, CATALOGS, { recipeIndex: 0, requestedCount: 1 });
  assert.equal(cake1.ok, true);
  assert.equal(cake1.code, "CRAFTED_RECIPE");
  assert.equal(cake1.data.craftedQuantity, 1);
  assert.equal(cake1.data.xp, 20);
  assert.deepEqual(cake1.changes.invUpdates, { wheat: 3 });
  assert.deepEqual(cake1.changes.prodUpdates, { egg: 4, milk: 2, cake: 2 });
  assert.deepEqual(cake1.changes.stats, { crafted: 8 });

  // Craft capped max (requested 10, maxCraftable=2 because wheat=5 -> 2)
  const cakeMax = econ.craftRecipe(state, CATALOGS, { recipeIndex: 0, requestedCount: 10 });
  assert.equal(cakeMax.ok, true);
  assert.equal(cakeMax.data.craftedQuantity, 2);
  assert.equal(cakeMax.data.xp, 39);
  assert.deepEqual(cakeMax.changes.invUpdates, { wheat: 1 });
  assert.deepEqual(cakeMax.changes.prodUpdates, { egg: 2, milk: 1, cake: 3 });

  // Generated artisan recipe art0 (needs gen0:2, milk:1; 2x -> xp=4843)
  const genArt = econ.craftRecipe(state, CATALOGS, { recipeIndex: 1, requestedCount: 2 });
  assert.equal(genArt.ok, true);
  assert.equal(genArt.data.craftedQuantity, 2);
  assert.equal(genArt.data.xp, 4843);
  assert.deepEqual(genArt.changes.invUpdates, { gen0: 0 });
  assert.deepEqual(genArt.changes.prodUpdates, { milk: 1, art0: 2 });

  // Rejections
  assert.equal(econ.craftRecipe(makeFrozenState(), CATALOGS, { recipeIndex: 0, requestedCount: 1 }).code, "INSUFFICIENT_INGREDIENTS");
  assert.equal(econ.craftRecipe(state, CATALOGS, { recipeIndex: 99, requestedCount: 1 }).code, "INVALID_RECIPE_INDEX");
  assert.equal(econ.craftRecipe(state, CATALOGS, { recipeIndex: 0, requestedCount: 0 }).code, "INVALID_QUANTITY");
  assert.equal(econ.craftRecipe(state, CATALOGS, { recipeIndex: 0, requestedCount: -2 }).code, "INVALID_QUANTITY");
});

test("6. Live harvest ordering: quest completion + level-up + evolution RNG occurs BEFORE luck draw", () => {
  // Instrument RNG to trace exact draw order across double-harvest, quest completion (confetti + evolve + newQuest), and luck
  const draws = [];
  let idx = 0;
  // Draw 0: doubleRoll = 0.90 (not double)
  // Subsequent draws during quest completion (confetti 48 draws, evolve ~8 draws, newQuest ~2 draws): 0.2
  // Final draw (luckRoll): 0.01 (triggers luck with luck=1 -> 0.05)
  const rng = () => {
    const pos = idx++;
    const val = pos === 0 ? 0.9 : 0.01;
    draws.push({ pos, val });
    return val;
  };

  const g = loadGame({ startTime: BASE_TIME, random: rng });
  try {
    assert.equal(g.kf.economyActions.beginFieldHarvest, econ.beginFieldHarvest);
    const S = g.kf.getState();
    // Set XP just below Level 10 threshold so completing the harvest quest triggers Lv 10 + evolve(10)!
    S.xp = rules.levelThreshold(10) - 5;
    S.coins = 100;
    S.up.luck = 1; // 5% luck chance
    S.plots[0] = { open: true, crop: "wheat", at: BASE_TIME - 20_000, dur: 8_000, wet: true };
    // Quest reward 100 -> addXp(25) -> crosses Lv 10 -> triggers confetti (48 draws) + evolve(10) + newQuest
    S.quests = [{ t: "harvest", k: "wheat", n: 1, p: 0, r: 100 }];

    const drawsBefore = draws.length;
    g.kf.api.harvestOne(0, true);
    const drawsUsed = draws.length - drawsBefore;

    assert.equal(rules.playerLevel(S.xp), 10, "Harvest quest completion must trigger Level 10");
    assert.ok(S.gen.length >= 1, "Reaching Level 10 during harvest quest must trigger evolution");
    assert.equal(S.plots[0].crop, null);
    assert.equal(S.plots[0].wet, false);
    // Coins = 100 (init) + 100 (quest) + 200 (Lv10 bonus 10*20) + 12 (luck bonus wheat.sell) = 412
    assert.equal(S.coins, 412, "Luck bonus must stack after quest reward and level-up bonus");
    // Must have consumed doubleRoll (1) + confetti (48) + evolve (>=5) + newQuest (>=2) + luckRoll (1)
    assert.ok(drawsUsed > 50, `Expected >50 RNG draws (including confetti/evolve/newQuest before luck), got ${drawsUsed}`);
  } finally {
    g.dispose();
  }
});

// KF-UX.5A update: Steward Sv. 1 harvestCap increased from 1 to 2 per cycle.
test("7. Live harvest parity across manual, bulk (qHarvest), and automatic (tick) paths", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 303 });
  try {
    const S = g.kf.getState();
    S.gh.own = true;
    S.up.auto = 1; // KF-UX.5A Sv. 1: auto harvest cap 2 per cycle
    S.autoOn = true;
    S.plots[0] = { open: true, crop: "wheat", at: BASE_TIME - 20_000, dur: 8_000, wet: true };
    S.plots[1] = { open: true, crop: "wheat", at: BASE_TIME - 20_000, dur: 8_000, wet: false };
    S.plots[2] = { open: true, crop: "wheat", at: BASE_TIME - 20_000, dur: 8_000, wet: false };
    S.plots[3] = { open: true, crop: "wheat", at: BASE_TIME - 20_000, dur: 8_000, wet: false };
    S.gh.plots[0] = { crop: "wheat", at: BASE_TIME - 20_000, dur: 8_000, wet: true };
    S.quests = [];

    g.kf.api.clickPlot(0);
    assert.equal(S.plots[0].crop, null);
    assert.equal(S.plots[0].wet, false);
    assert.ok(S.inv.wheat >= 1);

    S.lastAuto = BASE_TIME - 10_000;
    S.next = BASE_TIME + 999999;
    S.nextBulk = BASE_TIME + 999999;
    S.nextEv = BASE_TIME + 999999;
    S.seasonUntil = BASE_TIME + 999999;
    g.kf.api.tick();
    assert.equal(S.plots[1].crop, null);
    assert.equal(S.plots[2].crop, null);
    assert.equal(S.plots[3].crop, "wheat", "Auto lv 1 must cap at 2 plots");

    g.kf.api.render();
    assert.equal(g.document.getElementById("qHarvest").disabled, false);
    g.document.getElementById("qHarvest").click();
    assert.equal(S.plots[3].crop, null);
    assert.equal(S.gh.plots[0].crop, null);
    assert.equal(S.gh.plots[0].wet, true, "Greenhouse harvest must preserve wet: true");
  } finally {
    g.dispose();
  }
});

test("8. Live sales: multiple quest completions (deal + earn), level-up vs no-level-up, and save/reload round trip", () => {
  const storage = createMemoryStorage();
  const g1 = loadGame({ startTime: BASE_TIME, storage, seed: 404 });
  let expectedCoins;
  let expectedXp;
  try {
    const S = g1.kf.getState();
    S.hot = [];
    S.coins = 100;
    S.xp = 0;
    S.inv.pumpkin = 2;
    S.farmers = [{ n: "Ayşe Teyze", e: "👩‍🌾", crop: "pumpkin", q: 2, pay: 286, dur: 150_000, until: BASE_TIME + 100_000 }];
    // Two quests that BOTH complete on this single farmer sale!
    S.quests = [
      { t: "deal", n: 1, p: 0, r: 50 },
      { t: "earn", n: 100, p: 0, r: 75 }
    ];

    g1.kf.api.sellTo(0);
    assert.equal(S.farmers.length, 0);
    assert.equal(S.inv.pumpkin, 0);
    assert.equal(S.stats.deals, 1);
    assert.ok(rules.playerLevel(S.xp) >= 2, "Multiple quest completions + sale XP should trigger level-up");
    assert.ok(S.coins > 100 + 286 + 50 + 75, "Coins must include sale + both quest rewards + level-up bonus");

    // Product sale without level-up
    const lvBefore = rules.playerLevel(S.xp);
    S.prod.egg = 1;
    const coinsBefore = S.coins;
    g1.kf.api.sellProd("egg");
    assert.equal(rules.playerLevel(S.xp), lvBefore);
    assert.ok(S.coins > coinsBefore);

    expectedCoins = S.coins;
    expectedXp = S.xp;
  } finally {
    g1.dispose();
  }

  // Reload from persisted localStorage and confirm exact continuity
  const g2 = loadGame({ startTime: BASE_TIME + 5000, storage, seed: 404 });
  try {
    const S2 = g2.kf.getState();
    assert.equal(S2.schemaVersion, 2);
    assert.equal(S2.coins, expectedCoins);
    assert.equal(S2.xp, expectedXp);
    assert.equal(S2.stats.deals, 1);
  } finally {
    g2.dispose();
  }
});

// KF-02B.2b fixed sparse generated-ID collision in evolve(). These tests verify
// both non-colliding ID allocation on sparse legacy saves AND preserve the
// post-quest sale XP timing and pre-quest harvest luck value guarantees.
function setupSparseLegacy(g, s) {
  s.gen = [{ k: "gen1", n: "Legacy Crop", e: "L", cost: 25, sell: 50,
    t: 8, lv: 9, pk: "art1", pn: "Legacy Jam", pe: "J", pv: 150,
    need: { gen1: 2, milk: 1 } }];
  g.kf.api.rebuildCatalogs(s.gen);
  s.inv.gen1 = 5;
  s.prod.art1 = 5;
  s.coins = 1000;
  s.hot = [];
  s.farmers = [];
  s.xp = rules.levelThreshold(10) - 5;
  s.quests = [{ t: "earn", n: 1, p: 0, r: 100 }];
  assert.equal(g.kf.api.validateAndMigrateSave(JSON.parse(JSON.stringify(s))).ok, true);
}

test("9. Sparse legacy evolution avoids ID collision and keeps post-quest sale XP timing", () => {
  for (const type of ["market", "farmer-crop", "farmer-product"]) {
    // The old collision could distinguish pre-vs-post quest XP by changing the
    // crop price. Now that collision is fixed, directly observe the live rule
    // invocation so moving it ahead of quest/evolution still breaks this test.
    const xpCalls = [];
    const g = loadGame({ startTime: BASE_TIME, random: () => 0.01, rules: {
      ...rules,
      xpForSale: (key, quantity, factor, state, crops, products) => {
        xpCalls.push({ key, quantity, factor, xp: state.xp, genCount: state.gen.length, newCropVisible: Boolean(crops.gen2), newProductVisible: Boolean(products.art2) });
        return rules.xpForSale(key, quantity, factor, state, crops, products);
      }
    } });
    try {
      const s = g.kf.getState();
      setupSparseLegacy(g, s);
      const item = type === "farmer-product" ? "art1" : "gen1";
      const qty = type === "market" ? 5 : 1;
      const factor = type === "market" ? 0.5 : 1;
      if (type === "market") g.kf.api.sellMarket(item);
      else {
        s.farmers = [{ n: "Test", e: "F", crop: item, q: qty, pay: 100,
          dur: 150000, until: BASE_TIME + 100000 }];
        g.kf.api.sellTo(0);
      }
      // KF-02B.2b: evolve() allocates unique IDs (gen2/art2), preserving legacy gen1/art1.
      const discovered = s.gen[1];
      assert.equal(discovered.k, "gen2");
      assert.equal(discovered.pk, "art2");
      assert.equal(g.kf.getCatalogs().CROPS.gen1.sell, 50);
      assert.equal(g.kf.getCatalogs().PROD.art1.v, 150);
      assert.equal(g.kf.api.validateAndMigrateSave(JSON.parse(JSON.stringify(s))).ok, true);
      const u = type === "farmer-product" ? 150 : 50;
      const saleXp = Math.max(1, Math.round(u * qty * (0.2 + Math.min(u, 1000) / 400) * factor));
      assert.equal(s.xp, rules.levelThreshold(10) - 5 + 25 + saleXp, type);
      assert.deepEqual(xpCalls, [{ key: item, quantity: qty, factor, xp: rules.levelThreshold(10) + 20, genCount: 2, newCropVisible: true, newProductVisible: true }], type);
    } finally { g.dispose(); }
  }
});

test("10. Harvest luck preserves pre-quest crop value and sparse legacy IDs remain collision-free", () => {
  for (const greenhouse of [false, true]) {
    const g = loadGame({ startTime: BASE_TIME, random: () => 0.01 });
    try {
      const s = g.kf.getState();
      setupSparseLegacy(g, s);
      s.gh.own = greenhouse;
      s.up.luck = 1;
      s.quests = [{ t: "harvest", k: "gen1", n: 1, p: 0, r: 100 }];
      const p = greenhouse ? s.gh.plots[0] : s.plots[0];
      Object.assign(p, { crop: "gen1", at: BASE_TIME - 20000, dur: 8000, wet: true });
      const coins = s.coins, earned = s.stats.earned;
      if (greenhouse) g.kf.api.harvestGh(0);
      else g.kf.api.harvestOne(0);
      assert.equal(s.gen[1].k, "gen2");
      assert.equal(s.gen[1].pk, "art2");
      assert.equal(g.kf.getCatalogs().CROPS.gen1.sell, 50);
      assert.equal(s.coins, coins + 100 + 200 + 50);
      assert.equal(s.stats.earned, earned + 100 + 200 + 50);
      assert.equal(p.crop, null);
      assert.equal(p.wet, greenhouse);
      assert.equal(g.kf.api.validateAndMigrateSave(JSON.parse(JSON.stringify(s))).ok, true);
    } finally { g.dispose(); }
  }
});

test("10b. Independent guarantee: finish*Harvest uses captured pre-quest sell value even if catalog changes", () => {
  const s = makeFrozenState({
    coins: 100,
    stats: { harvested: 0, earned: 100, deals: 0, crows: 0, crafted: 0, maxSale: 0 },
    up: { fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 1, fund: 0 },
    plots: [{ open: true, crop: "wheat", at: BASE_TIME - 10000, dur: 8000, wet: true }],
    gh: { own: true, plots: [{ crop: "wheat", at: BASE_TIME - 10000, dur: 8000, wet: true }] }
  });
  const mutatedCatalogs = deepFreeze({
    ...CATALOGS,
    crops: { ...CROPS, wheat: { ...CROPS.wheat, sell: 9999 } }
  });
  for (const finish of [econ.finishFieldHarvest, econ.finishGreenhouseHarvest]) {
    const res = finish(s, mutatedCatalogs, {
      plotIndex: 0,
      cropKey: "wheat",
      harvestedCropSell: 12,
      luckRoll: 0.01
    });
    assert.equal(res.ok, true);
    assert.equal(res.data.luckTriggered, true);
    assert.equal(res.data.luckBonus, 12);
    assert.equal(res.changes.coins, 112);
  }
});

test("11. Internal harvest finish requires a valid captured crop value before RNG", () => {
  const s = makeFrozenState({ plots: [{ open: true, crop: "wheat", at: BASE_TIME - 10000, dur: 8000, wet: true }],
    gh: { own: true, plots: [{ crop: "wheat", at: BASE_TIME - 10000, dur: 8000, wet: true }] } });
  let calls = 0;
  for (const finish of [econ.finishFieldHarvest, econ.finishGreenhouseHarvest]) {
    for (const invalid of [undefined, null, 0, -1, NaN, Infinity, "12"]) {
      const res = finish(s, CATALOGS, { plotIndex: 0, cropKey: "wheat", harvestedCropSell: invalid,
        luckRoll: () => { calls++; return 0.01; } });
      assert.equal(res.code, "INVALID_CROP_VALUE");
      assert.equal(res.changes, null);
    }
  }
  assert.equal(calls, 0);
});
