import test from "node:test";
import assert from "node:assert/strict";
import * as rules from "../src/core/rules.mjs";
import { loadGame } from "./helpers/game-harness.mjs";

const SEASONS = [
  { k: "spring", n: "İlkbahar" },
  { k: "summer", n: "Yaz" },
  { k: "autumn", n: "Sonbahar" },
  { k: "winter", n: "Kış" }
];

const CROPS = {
  wheat: { n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 },
  carrot: { n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 20 },
  pumpkin: { n: "Balkabağı", e: "🎃", cost: 40, sell: 110, t: 50, sea: "autumn" },
  strawberry: { n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" },
  melon: { n: "Karpuz", e: "🍉", cost: 1100, sell: 4500, t: 360, lv: 9, sea: "summer" },
  gen0: { n: "Altın Elma", e: "🍎", cost: 1200, sell: 5200, t: 140, lv: 10, pk: "art0", pn: "Altın Elma Reçeli", pe: "🫙", pv: 16142, need: { gen0: 2, milk: 1 } }
};

const PROD = {
  egg: { n: "Yumurta", e: "🥚", v: 8 },
  milk: { n: "Süt", e: "🥛", v: 14 },
  honey: { n: "Bal", e: "🍯", v: 22 },
  cheese: { n: "Peynir", e: "🧀", v: 140 },
  art0: { n: "Altın Elma Reçeli", e: "🫙", v: 16142 }
};

const UP = {
  fert: { base: 200, max: 5 },
  price: { base: 300, max: 5 },
  fund: { base: 4000, max: 5 }
};

function makeState(overrides = {}) {
  return {
    set: 0,
    gen: [],
    ach: {},
    achTier: { lvl: 0, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0 },
    season: 0,
    hot: [],
    ev: null,
    up: {
      fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
      barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
    },
    inv: { wheat: 0, carrot: 0, pumpkin: 0, strawberry: 0, melon: 0, gen0: 0 },
    prod: { egg: 0, milk: 0, honey: 0, cheese: 0, art0: 0 },
    ...overrides
  };
}

test("1. Progression: XP thresholds (levelThreshold) and level transitions (playerLevel)", () => {
  // Independent fixed baseline characterization values
  assert.equal(rules.levelThreshold(1), 0);
  assert.equal(rules.levelThreshold(2), 50);
  assert.equal(rules.levelThreshold(3), 283);
  assert.equal(rules.levelThreshold(6), 2795);
  assert.equal(rules.levelThreshold(7), 11023);
  assert.equal(rules.levelThreshold(10), 85050);
  assert.equal(rules.levelThreshold(20), 1730919);

  // Exact boundary transitions
  assert.equal(rules.playerLevel(0), 1);
  assert.equal(rules.playerLevel(49), 1);
  assert.equal(rules.playerLevel(50), 2);
  assert.equal(rules.playerLevel(282), 2);
  assert.equal(rules.playerLevel(283), 3);
  assert.equal(rules.playerLevel(85049), 9);
  assert.equal(rules.playerLevel(85050), 10);

  // Crop level requirements (base, generated, missing fallback)
  assert.equal(rules.cropLevelRequirement("wheat", CROPS), 1);
  assert.equal(rules.cropLevelRequirement("strawberry", CROPS), 2);
  assert.equal(rules.cropLevelRequirement("gen0", CROPS), 10);
  assert.equal(rules.cropLevelRequirement("unknown", CROPS), 1);
});

test("2. Land and upgrade costs across prestige levels and upgrade boundaries", () => {
  assert.equal(rules.plotCountForSet(0), 16);
  assert.equal(rules.plotCountForSet(1), 20);
  assert.equal(rules.plotCountForSet(5), 36);
  assert.equal(rules.plotCountForSet(9), 36); // capped at set 5

  assert.equal(rules.startingOpenPlots(0), 4);
  assert.equal(rules.startingOpenPlots(1), 5);
  assert.equal(rules.startingOpenPlots(4), 8);

  assert.equal(rules.plotUnlockCost(0, 0), 40);
  assert.equal(rules.plotUnlockCost(4, 0), 40);
  assert.equal(rules.plotUnlockCost(5, 0), 60);
  assert.equal(rules.plotUnlockCost(10, 0), 456);
  assert.equal(rules.plotUnlockCost(5, 1), 60);
  assert.equal(rules.plotUnlockCost(6, 1), 90);
  assert.equal(rules.plotUnlockCost(10, 1), 456);
  assert.equal(rules.plotUnlockCost(7, 3), 100);
  assert.equal(rules.plotUnlockCost(8, 3), 150);
  assert.equal(rules.plotUnlockCost(12, 3), 759);

  assert.equal(rules.upgradeCost("fert", 0, UP), 200);
  assert.equal(rules.upgradeCost("fert", 1, UP), 440);
  assert.equal(rules.upgradeCost("fert", 4, UP), 4685);
  assert.equal(rules.upgradeCost("fund", 3, UP), 42592);
  assert.equal(rules.upgradeCost("fert", NaN, UP), 200);

  assert.equal(rules.landSetPrice(0), 2500);
  assert.equal(rules.landSetPrice(1), 7071);
  assert.equal(rules.landSetPrice(2), 12990);
  assert.equal(rules.landSetPrice(5), 36742);
});

test("3. Fresh defaults, unit-price rounding before quantity multiplication, and XP", () => {
  const fresh = makeState();
  assert.equal(rules.achievementCount(fresh), 0);
  assert.equal(rules.achievementMultiplier(fresh), 1);
  assert.equal(rules.incomeMultiplier(fresh), 1);
  assert.equal(rules.saleMultiplier(fresh), 1);
  assert.equal(rules.productCraftMultiplier(fresh), 1);
  assert.equal(rules.itemBaseValue("wheat", CROPS, PROD), 12);
  assert.equal(rules.itemBaseValue("cheese", CROPS, PROD), 140);

  // Critical rounding parity: Math.round(12 * 0.7) = 8, 8 * 3 = 24 (NOT Math.round(12 * 0.7 * 3) = 25)
  assert.equal(rules.cropMarketUnitPrice("wheat", fresh, CROPS, PROD, SEASONS), 8);
  assert.equal(rules.cropMarketSaleTotal("wheat", 3, fresh, CROPS, PROD, SEASONS), 24);
  assert.equal(rules.productMarketUnitPrice("egg", fresh, CROPS, PROD, SEASONS), 8);
  assert.equal(rules.productMarketSaleTotal("egg", 4, fresh, CROPS, PROD, SEASONS), 32);

  assert.equal(rules.xpForSale("wheat", 3, 0.5, fresh, CROPS, PROD), 4);
  const xpState = makeState({ up: { ...makeState().up, xp: 4 } });
  assert.equal(rules.xpForSale("melon", 2, 2, xpState, CROPS, PROD), 68040);
});

test("4. All four seasons, hot market, fair event, prestige, achievements, generated crops, and farmer/bulk payments", () => {
  const rich = makeState({
    set: 2,
    gen: [{ k: "gen0" }, { k: "gen1" }, { k: "gen2" }, { k: "gen3" }, { k: "gen4" }],
    ach: { h1: 1, h50: 1 },
    achTier: { lvl: 2, harv: 1, craft: 0, deal: 0, earn: 0, evo: 0 },
    ev: { k: "fair", until: 999999 },
    up: { ...makeState().up, price: 3, stand: 2, craft: 3 }
  });

  assert.equal(rules.achievementCount(rich), 5);
  assert.ok(Math.abs(rules.achievementMultiplier(rich) - 1.1) < 1e-12);
  assert.ok(Math.abs(rules.incomeMultiplier(rich) - 1.815) < 1e-12);
  assert.ok(Math.abs(rules.saleMultiplier(rich) - 2.92578) < 1e-12);

  // Spring (season 0)
  assert.equal(rules.seasonPriceMultiplier("wheat", { ...rich, season: 0 }, CROPS, PROD, SEASONS), 1);
  // Summer (season 1) + hot strawberry
  const summerHot = { ...rich, season: 1, hot: ["strawberry"] };
  assert.ok(Math.abs(rules.seasonPriceMultiplier("strawberry", summerHot, CROPS, PROD, SEASONS) - 1.725) < 1e-12);
  assert.equal(rules.cropMarketUnitPrice("strawberry", summerHot, CROPS, PROD, SEASONS), 282);
  assert.equal(rules.cropMarketSaleTotal("strawberry", 4, summerHot, CROPS, PROD, SEASONS), 1128);

  // Autumn (season 2) pumpkin + farmer payment
  const autumn = { ...rich, season: 2 };
  assert.equal(rules.seasonPriceMultiplier("pumpkin", autumn, CROPS, PROD, SEASONS), 1.2);
  assert.equal(rules.cropMarketUnitPrice("pumpkin", autumn, CROPS, PROD, SEASONS), 332);
  assert.equal(rules.farmerOrderPayment({ crop: "pumpkin", pay: 330 }, autumn, CROPS, PROD, SEASONS), 1159);

  // Winter (season 3) + hot cheese + bulk payment
  const winterHot = { ...rich, season: 3, hot: ["cheese"] };
  assert.equal(rules.seasonPriceMultiplier("cheese", winterHot, CROPS, PROD, SEASONS), 1.875);
  assert.equal(rules.productMarketUnitPrice("cheese", winterHot, CROPS, PROD, SEASONS), 998);
  assert.equal(rules.productMarketSaleTotal("cheese", 5, winterHot, CROPS, PROD, SEASONS), 4990);
  assert.equal(rules.farmerOrderPayment({ crop: "cheese", pay: 1050, bulk: true }, winterHot, CROPS, PROD, SEASONS), 5760);

  // Season wrap-around (season 4 === spring)
  assert.equal(rules.currentSeasonKey(4, SEASONS), "spring");
});

test("5. Growth, butterfly event, greenhouse, double-harvest cap, progress boundaries, animal capacity, and crafting", () => {
  // growthMultiplier
  assert.ok(Math.abs(rules.growthMultiplier(makeState({ set: 0, season: 0 }), SEASONS) - 0.85) < 1e-12);
  assert.ok(Math.abs(rules.growthMultiplier(makeState({ set: 2, season: 1 }), SEASONS) - 0.88) < 1e-12);
  assert.equal(rules.growthMultiplier(makeState({ set: 15, season: 0 }), SEASONS), 0.35);

  // doubleHarvestChance
  assert.equal(rules.doubleHarvestChance(makeState({ set: 0, season: 0 }), SEASONS), 0);
  assert.ok(Math.abs(rules.doubleHarvestChance(makeState({ set: 2, season: 2, up: { ...makeState().up, barn: 3 } }), SEASONS) - 0.44) < 1e-12);
  assert.equal(rules.doubleHarvestChance(makeState({ set: 10, season: 2, up: { ...makeState().up, barn: 4 } }), SEASONS), 0.8);

  // cropGrowSpeedMultiplier (summer strawberry + fert 2 + set 1 + butterfly + greenhouse)
  const ghState = makeState({
    set: 1,
    season: 1,
    ev: { k: "butterfly", until: 999999 },
    up: { ...makeState().up, fert: 2 }
  });
  assert.ok(Math.abs(rules.cropGrowSpeedMultiplier("strawberry", ghState, CROPS, SEASONS, true) - 0.17766) < 1e-12);

  // cropProgress exact start, intermediate, maturity, zero-duration
  const plot = { at: 1000, dur: 8000 };
  assert.equal(rules.cropProgress(plot, 500), 0);
  assert.equal(rules.cropProgress(plot, 1000), 0);
  assert.equal(rules.cropProgress(plot, 5000), 0.5);
  assert.equal(rules.cropProgress(plot, 9000), 1);
  assert.equal(rules.cropProgress(plot, 15000), 1);
  assert.equal(rules.cropProgress({ at: 1000, dur: 0 }, 1000), 1);

  // animalCapacity
  assert.equal(rules.animalCapacity(makeState()), 5);
  assert.equal(rules.animalCapacity(makeState({ up: { ...makeState().up, coop: 5 } })), 20);

  // maxCraftableCount: base recipe, generated recipe, missing ingredients
  const craftState = makeState({
    inv: { wheat: 5, gen0: 4 },
    prod: { egg: 6, milk: 2 }
  });
  assert.equal(rules.maxCraftableCount({ k: "cake", need: { egg: 2, milk: 1, wheat: 2 } }, craftState, PROD), 2);
  assert.equal(rules.maxCraftableCount({ k: "art0", need: { gen0: 2, milk: 1 } }, craftState, PROD), 2);
  assert.equal(rules.maxCraftableCount({ k: "gozleme", need: { honey: 1, egg: 1, wheat: 2 } }, craftState, PROD), 0);
});

test("6. Purity: deterministic repeatability and strict input immutability", () => {
  const state = makeState({
    set: 1,
    season: 2,
    hot: ["pumpkin"],
    ev: { k: "fair", until: 50000 },
    inv: { pumpkin: 5 },
    prod: { cheese: 3 },
    up: { ...makeState().up, price: 2, stand: 1, craft: 2, barn: 1, fert: 1, coop: 2, xp: 1 }
  });
  const snapState = JSON.stringify(state);
  const snapCrops = JSON.stringify(CROPS);
  const snapProd = JSON.stringify(PROD);

  const a1 = rules.cropMarketUnitPrice("pumpkin", state, CROPS, PROD, SEASONS);
  const a2 = rules.cropMarketUnitPrice("pumpkin", state, CROPS, PROD, SEASONS);
  assert.equal(a1, a2);

  const b1 = rules.cropGrowSpeedMultiplier("pumpkin", state, CROPS, SEASONS, true);
  const b2 = rules.cropGrowSpeedMultiplier("pumpkin", state, CROPS, SEASONS, true);
  assert.equal(b1, b2);

  assert.equal(JSON.stringify(state), snapState, "Input state must never be mutated");
  assert.equal(JSON.stringify(CROPS), snapCrops, "CROPS catalog must never be mutated");
  assert.equal(JSON.stringify(PROD), snapProd, "PROD catalog must never be mutated");
});

test("7. Application integration parity: live app imports and executes exact src/core/rules.mjs", () => {
  const g = loadGame({ startTime: 1_760_000_000_000, seed: 2026 });
  try {
    assert.equal(g.kf.getBootInfo().bootCount, 1);
    assert.equal(g.kf.getBootInfo().booted, true);
    assert.equal(g.kf.rules.cropMarketUnitPrice, rules.cropMarketUnitPrice);
    assert.equal(g.kf.rules.productMarketSaleTotal, rules.productMarketSaleTotal);
    assert.equal(g.kf.rules.farmerOrderPayment, rules.farmerOrderPayment);

    const S = g.kf.getState();
    const { CROPS: appCrops, PROD: appProd, SEASONS: appSeasons } = g.kf.getCatalogs();
    S.hot = [];
    S.inv.wheat = 3;
    S.prod.cheese = 2;
    S.coins = 100;
    g.kf.api.render();

    // Verify crop market transaction matches rules.cropMarketSaleTotal
    const expectedCropTotal = rules.cropMarketSaleTotal("wheat", 3, S, appCrops, appProd, appSeasons);
    assert.equal(expectedCropTotal, 24);
    g.kf.api.sellMarket("wheat");
    assert.equal(S.coins, 100 + expectedCropTotal);
    assert.equal(S.inv.wheat, 0);
    assert.equal(S.xp, 4);
    assert.equal(g.kf.api.lvl(), 1);
    assert.equal(S.stats.earned, 24);

    // Verified KF-01 baseline: two cheeses yield 280 coins and 56 XP.
    // Starting at 4 XP, the sale crosses the 50 XP level-2 threshold.
    // addXp awards 2 * 20 = 40 additional coins; this is not sale revenue.
    const coinsBeforeProd = S.coins;
    const expectedProdTotal = rules.productMarketSaleTotal("cheese", 2, S, appCrops, appProd, appSeasons);
    assert.equal(expectedProdTotal, 280);
    const earnedBeforeProd = S.stats.earned;
    const questsBeforeProd = JSON.stringify(S.quests);
    const expectedLevelBonus = 40;
    g.kf.api.sellProd("cheese");
    assert.equal(S.coins, coinsBeforeProd + expectedProdTotal + expectedLevelBonus);
    assert.equal(S.coins, 444);
    assert.equal(S.prod.cheese, 0);
    assert.equal(S.xp, 60);
    assert.equal(g.kf.api.lvl(), 2);
    assert.equal(S.stats.maxSale, expectedProdTotal);
    assert.equal(S.stats.earned, earnedBeforeProd + expectedProdTotal + expectedLevelBonus);
    assert.equal(JSON.stringify(S.quests), questsBeforeProd);

    // Calling the production initializer twice must return the same game.
    assert.equal(g.window.__KF_INIT_APP__(rules), g.kf);
    assert.equal(g.kf.getBootInfo().bootCount, 1);
    assert.equal(g.kf.getBootInfo().activeLoop, true);
    assert.equal(S.coins, 444);
  } finally {
    g.dispose();
  }
});

test("8. Product sale parity without a level-up: revenue, XP, and inventory", () => {
  const g = loadGame({ startTime: 1_760_000_000_000, seed: 2026 });
  try {
    const S = g.kf.getState();
    const { CROPS: appCrops, PROD: appProd, SEASONS: appSeasons } = g.kf.getCatalogs();
    S.hot = [];
    S.prod.egg = 1;
    S.coins = 100;
    S.sellMode = "all";
    g.kf.api.render();
    const expectedSale = rules.productMarketSaleTotal("egg", 1, S, appCrops, appProd, appSeasons);
    assert.equal(expectedSale, 8);
    assert.equal(S.xp, 0);
    assert.equal(g.kf.api.lvl(), 1);
    g.kf.api.sellProd("egg");
    assert.equal(S.coins, 108);
    assert.equal(S.prod.egg, 0);
    assert.equal(S.xp, 2);
    assert.equal(g.kf.api.lvl(), 1);
    assert.equal(S.stats.earned, 8);
    assert.equal(S.stats.maxSale, 8);
  } finally {
    g.dispose();
  }
});
