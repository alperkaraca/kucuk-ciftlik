import test from "node:test";
import assert from "node:assert/strict";
import * as actions from "../src/core/actions.mjs";
import * as rules from "../src/core/rules.mjs";
import { loadGame } from "./helpers/game-harness.mjs";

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
  strawberry: Object.freeze({ n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" })
});

const UP = Object.freeze({
  fert: Object.freeze({ n: "Gübre", max: 5, base: 200 }),
  price: Object.freeze({ n: "Pazarlık", max: 5, base: 300 }),
  coop: Object.freeze({ n: "Kümes & Ahır", max: 5, base: 350, lv: 2 }),
  auto: Object.freeze({ n: "Çiftlik Kâhyası", max: 3, base: 1000, lv: 4 })
});

const CATALOGS = deepFreeze({ crops: CROPS, seasons: SEASONS, upgrades: UP });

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
    coins: 200,
    xp: 0,
    set: 0,
    season: 0,
    tool: "wheat",
    ev: null,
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
      barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
    }
  };
  return deepFreeze({ ...base, ...overrides });
}

test("1. Single field planting, automatic irrigation, RNG draw semantics, and immutability", () => {
  // Spring (0.85x), wheat (cost 5, t 8s -> 8000 * 0.85 = 6800ms), irrig=0
  const state0 = makeFrozenState({ coins: 20, season: 0 });
  let draws = 0;
  const res0 = actions.plantFieldPlot(state0, CATALOGS, {
    plotIndex: 0,
    cropKey: "wheat",
    nowMs: BASE_TIME,
    irrigationRoll: () => { draws++; return 0.1; }
  });
  assert.equal(res0.ok, true);
  assert.equal(res0.code, "PLANTED_FIELD");
  assert.equal(draws, 1, "Eligible field planting must consume irrigation draw even when irrig === 0");
  assert.equal(res0.changes.coins, 15);
  assert.equal(res0.changes.plot.index, 0);
  assert.equal(res0.changes.plot.patch.crop, "wheat");
  assert.equal(res0.changes.plot.patch.at, BASE_TIME);
  assert.equal(res0.changes.plot.patch.wet, false);
  assert.equal(res0.changes.plot.patch.dur, 6800);

  // Automatic irrigation: irrig=2 (50% threshold), roll=0.49 -> wet=true, 0.7x dur = 4760ms
  const stateIrrig = makeFrozenState({
    coins: 20,
    season: 0,
    up: { fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 2, barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0 }
  });
  const resWet = actions.plantFieldPlot(stateIrrig, CATALOGS, {
    plotIndex: 1,
    cropKey: "wheat",
    nowMs: BASE_TIME,
    irrigationRoll: 0.49
  });
  assert.equal(resWet.ok, true);
  assert.equal(resWet.changes.plot.patch.wet, true);
  assert.ok(Math.abs(resWet.changes.plot.patch.dur - 4760) < 1e-9);

  // Boundary: roll === 0.50 is NOT < 0.50 -> dry
  const resDry = actions.plantFieldPlot(stateIrrig, CATALOGS, {
    plotIndex: 1,
    cropKey: "wheat",
    nowMs: BASE_TIME,
    irrigationRoll: 0.5
  });
  assert.equal(resDry.ok, true);
  assert.equal(resDry.changes.plot.patch.wet, false);
  assert.equal(resDry.changes.plot.patch.dur, 6800);

  // Rejected plantings must NOT consume any RNG draw
  let rejectedDraws = 0;
  const rollSpy = () => { rejectedDraws++; return 0.1; };
  assert.equal(actions.plantFieldPlot(state0, CATALOGS, { plotIndex: 4, cropKey: "wheat", nowMs: BASE_TIME, irrigationRoll: rollSpy }).code, "PLOT_LOCKED");
  assert.equal(actions.plantFieldPlot(state0, CATALOGS, { plotIndex: 99, cropKey: "wheat", nowMs: BASE_TIME, irrigationRoll: rollSpy }).code, "INVALID_PLOT_INDEX");
  assert.equal(actions.plantFieldPlot(state0, CATALOGS, { plotIndex: 0, cropKey: "water", nowMs: BASE_TIME, irrigationRoll: rollSpy }).code, "INVALID_CROP");
  assert.equal(actions.plantFieldPlot(makeFrozenState({ coins: 2 }), CATALOGS, { plotIndex: 0, cropKey: "wheat", nowMs: BASE_TIME, irrigationRoll: rollSpy }).code, "INSUFFICIENT_COINS");
  assert.equal(rejectedDraws, 0, "Rejected field planting must not consume any RNG draw");
});

test("2. Greenhouse planting: automatic watering, 0.6x growth modifier, zero RNG draws, and rejections", () => {
  // Reject when greenhouse is not owned
  const unowned = makeFrozenState({ coins: 100 });
  assert.equal(
    actions.plantGreenhousePlot(unowned, CATALOGS, { plotIndex: 0, cropKey: "wheat", nowMs: BASE_TIME }).code,
    "GREENHOUSE_NOT_OWNED"
  );

  // Owned greenhouse, summer (season 1), strawberry (t=30, sea=summer -> 0.75 * 0.6 = 0.45 -> 13500ms)
  const owned = makeFrozenState({
    coins: 100,
    season: 1,
    gh: {
      own: true,
      plots: [
        { crop: null, at: 0, dur: 0, wet: true },
        { crop: "wheat", at: BASE_TIME, dur: 5000, wet: true },
        { crop: null, at: 0, dur: 0, wet: true },
        { crop: null, at: 0, dur: 0, wet: true }
      ]
    }
  });
  const res = actions.plantGreenhousePlot(owned, CATALOGS, {
    plotIndex: 0,
    cropKey: "strawberry",
    nowMs: BASE_TIME
  });
  assert.equal(res.ok, true);
  assert.equal(res.code, "PLANTED_GREENHOUSE");
  assert.equal(res.changes.coins, 75);
  assert.equal(res.changes.ghPlot.index, 0);
  assert.equal(res.changes.ghPlot.patch.crop, "strawberry");
  assert.equal(res.changes.ghPlot.patch.wet, true);
  assert.ok(Math.abs(res.changes.ghPlot.patch.dur - 13500) < 1e-9);

  // Rejections
  assert.equal(actions.plantGreenhousePlot(owned, CATALOGS, { plotIndex: 1, cropKey: "wheat", nowMs: BASE_TIME }).code, "PLOT_OCCUPIED");
  assert.equal(actions.plantGreenhousePlot(owned, CATALOGS, { plotIndex: 5, cropKey: "wheat", nowMs: BASE_TIME }).code, "INVALID_PLOT_INDEX");
  assert.equal(actions.plantGreenhousePlot(owned, CATALOGS, { plotIndex: 0, cropKey: "water", nowMs: BASE_TIME }).code, "INVALID_CROP");
  assert.equal(actions.plantGreenhousePlot(makeFrozenState({ coins: 10, gh: owned.gh }), CATALOGS, { plotIndex: 0, cropKey: "strawberry", nowMs: BASE_TIME }).code, "INSUFFICIENT_COINS");
});

test("3. Watering field plots: 30% remaining-time reduction and rejection of repeated/ripe/invalid plots", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 4,
    crop: null,
    at: 0,
    dur: 0,
    wet: false
  }));
  // Plot 0: planted at BASE_TIME, dur 10000ms, watered at BASE_TIME + 4000ms -> left=6000ms, reduction=1800ms
  plots[0] = { open: true, crop: "wheat", at: BASE_TIME, dur: 10_000, wet: false };
  // Plot 1: already wet
  plots[1] = { open: true, crop: "wheat", at: BASE_TIME, dur: 10_000, wet: true };
  // Plot 2: already ripe at BASE_TIME + 4000ms
  plots[2] = { open: true, crop: "wheat", at: BASE_TIME - 10_000, dur: 10_000, wet: false };
  const state = makeFrozenState({ plots });

  const nowMs = BASE_TIME + 4000;
  const res = actions.waterFieldPlot(state, { plotIndex: 0, nowMs });
  assert.equal(res.ok, true);
  assert.equal(res.code, "WATERED_FIELD");
  assert.equal(res.changes.plot.index, 0);
  assert.equal(res.changes.plot.patch.wet, true);
  assert.equal(res.changes.plot.patch.at, BASE_TIME - 1800);
  assert.equal(res.data.reductionMs, 1800);

  // Rejections
  assert.equal(actions.waterFieldPlot(state, { plotIndex: 1, nowMs }).code, "ALREADY_WET");
  assert.equal(actions.waterFieldPlot(state, { plotIndex: 2, nowMs }).code, "CROP_ALREADY_RIPE");
  assert.equal(actions.waterFieldPlot(state, { plotIndex: 3, nowMs }).code, "PLOT_EMPTY");
  assert.equal(actions.waterFieldPlot(state, { plotIndex: 4, nowMs }).code, "PLOT_LOCKED");
  assert.equal(actions.waterFieldPlot(state, { plotIndex: -1, nowMs }).code, "INVALID_PLOT_INDEX");
});

test("4. Sequential field unlocking and greenhouse acquisition", () => {
  const state = makeFrozenState({ coins: 100, set: 0 });
  // Plot 4 is first locked plot, cost = 40
  const okUnlock = actions.unlockFieldPlot(state, { plotIndex: 4 });
  assert.equal(okUnlock.ok, true);
  assert.equal(okUnlock.code, "UNLOCKED_PLOT");
  assert.equal(okUnlock.data.cost, 40);
  assert.equal(okUnlock.changes.coins, 60);
  assert.deepEqual(okUnlock.changes.plot, { index: 4, patch: { open: true } });

  // Out-of-order, already open, insufficient coins, invalid index
  assert.equal(actions.unlockFieldPlot(state, { plotIndex: 5 }).code, "OUT_OF_ORDER_UNLOCK");
  assert.equal(actions.unlockFieldPlot(state, { plotIndex: 0 }).code, "PLOT_ALREADY_OPEN");
  assert.equal(actions.unlockFieldPlot(makeFrozenState({ coins: 39 }), { plotIndex: 4 }).code, "INSUFFICIENT_COINS");
  assert.equal(actions.unlockFieldPlot(state, { plotIndex: 20 }).code, "INVALID_PLOT_INDEX");

  // Greenhouse acquisition (1500 coins)
  assert.equal(actions.buyGreenhouse(makeFrozenState({ coins: 1499 })).code, "INSUFFICIENT_COINS");
  const okGh = actions.buyGreenhouse(makeFrozenState({ coins: 1500 }));
  assert.equal(okGh.ok, true);
  assert.equal(okGh.code, "PURCHASED_GREENHOUSE");
  assert.equal(okGh.changes.coins, 0);
  assert.equal(okGh.changes.ghOwn, true);
  assert.equal(okGh.data.cost, 1500);

  // Reject duplicate greenhouse purchase
  const alreadyOwned = makeFrozenState({
    coins: 5000,
    gh: { own: true, plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true })) }
  });
  assert.equal(actions.buyGreenhouse(alreadyOwned).code, "ALREADY_OWNED");
});

test("5. Animal purchases (150/400/650) and collection", () => {
  const rich = makeFrozenState({ coins: 1000 });
  const henBuy = actions.buyAnimal(rich, { animalKey: "hen", nowMs: BASE_TIME });
  assert.equal(henBuy.ok, true);
  assert.equal(henBuy.changes.coins, 850);
  assert.deepEqual(henBuy.changes.animal, { key: "hen", patch: { own: true, last: BASE_TIME } });

  const cowBuy = actions.buyAnimal(rich, { animalKey: "cow", nowMs: BASE_TIME });
  assert.equal(cowBuy.ok, true);
  assert.equal(cowBuy.changes.coins, 600);

  const beeBuy = actions.buyAnimal(rich, { animalKey: "bee", nowMs: BASE_TIME });
  assert.equal(beeBuy.ok, true);
  assert.equal(beeBuy.changes.coins, 350);

  // Rejections on purchase
  assert.equal(actions.buyAnimal(makeFrozenState({ coins: 149 }), { animalKey: "hen", nowMs: BASE_TIME }).code, "INSUFFICIENT_COINS");
  assert.equal(actions.buyAnimal(makeFrozenState({ coins: 1000, hen: { own: true, eggs: 0, last: 0 } }), { animalKey: "hen", nowMs: BASE_TIME }).code, "ALREADY_OWNED");
  assert.equal(actions.buyAnimal(rich, { animalKey: "goat", nowMs: BASE_TIME }).code, "INVALID_ANIMAL");

  // Collection
  const readyState = makeFrozenState({
    hen: { own: true, eggs: 3, last: BASE_TIME - 60_000 },
    cow: { own: true, milk: 0, last: BASE_TIME },
    prod: { egg: 2, milk: 1, honey: 0 }
  });
  const col = actions.collectAnimal(readyState, { animalKey: "hen", nowMs: BASE_TIME });
  assert.equal(col.ok, true);
  assert.equal(col.code, "COLLECTED_ANIMAL");
  assert.equal(col.data.quantity, 3);
  assert.equal(col.data.productKey, "egg");
  assert.deepEqual(col.changes.prod, { key: "egg", value: 5 });
  assert.deepEqual(col.changes.animal, { key: "hen", patch: { eggs: 0, last: BASE_TIME } });

  // Rejections on collection
  assert.equal(actions.collectAnimal(readyState, { animalKey: "cow", nowMs: BASE_TIME }).code, "NOTHING_TO_COLLECT");
  assert.equal(actions.collectAnimal(readyState, { animalKey: "bee", nowMs: BASE_TIME }).code, "ANIMAL_NOT_OWNED");
  assert.equal(actions.collectAnimal(readyState, { animalKey: "goat", nowMs: BASE_TIME }).code, "INVALID_ANIMAL");
});

test("6. Upgrade purchases: costs, max levels, level locks, invalid keys, and insufficient coins", () => {
  const s1 = makeFrozenState({ coins: 1000, xp: 0 });
  const buyFert = actions.buyUpgrade(s1, CATALOGS, { upgradeKey: "fert" });
  assert.equal(buyFert.ok, true);
  assert.equal(buyFert.code, "PURCHASED_UPGRADE");
  assert.equal(buyFert.data.cost, 200);
  assert.equal(buyFert.changes.coins, 800);
  assert.deepEqual(buyFert.changes.upgrade, { key: "fert", level: 1 });

  // Level-locked upgrade (auto requires lv 4)
  assert.equal(actions.buyUpgrade(s1, CATALOGS, { upgradeKey: "auto" }).code, "UPGRADE_LOCKED");

  // Unlocked auto at lv 4
  const sLv4 = makeFrozenState({ coins: 5000, xp: rules.levelThreshold(4) });
  const buyAuto = actions.buyUpgrade(sLv4, CATALOGS, { upgradeKey: "auto" });
  assert.equal(buyAuto.ok, true);
  assert.equal(buyAuto.data.cost, 1000);
  assert.equal(buyAuto.changes.upgrade.level, 1);

  // Max level reached
  const sMax = makeFrozenState({
    coins: 999999,
    up: { fert: 5, price: 0, call: 0, xp: 0, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0 }
  });
  assert.equal(actions.buyUpgrade(sMax, CATALOGS, { upgradeKey: "fert" }).code, "MAX_LEVEL_REACHED");

  // Insufficient coins & invalid key
  assert.equal(actions.buyUpgrade(makeFrozenState({ coins: 199 }), CATALOGS, { upgradeKey: "fert" }).code, "INSUFFICIENT_COINS");
  assert.equal(actions.buyUpgrade(s1, CATALOGS, { upgradeKey: "nonexistent" }).code, "INVALID_UPGRADE");
});

test("7. Live application parity: bulk partial planting, field-before-greenhouse, RNG order, and emergency tip", () => {
  let rngCalls = 0;
  const sequence = [0.1, 0.9, 0.2, 0.8, 0.5, 0.5, 0.5, 0.5];
  const deterministicRng = () => {
    const val = sequence[rngCalls % sequence.length];
    rngCalls++;
    return val;
  };
  const g = loadGame({ startTime: BASE_TIME, random: deterministicRng });
  try {
    assert.equal(g.kf.actions.plantFieldPlot, actions.plantFieldPlot);
    assert.equal(g.kf.actions.waterFieldPlot, actions.waterFieldPlot);
    assert.equal(g.kf.actions.buyUpgrade, actions.buyUpgrade);

    const S = g.kf.getState();
    S.gh.own = true;
    S.up.irrig = 2; // 50% irrigation chance
    S.tool = "wheat"; // cost 5
    // Only 25 coins -> plants all 4 field plots (20 coins) + 1 greenhouse plot (5 coins), leaving 3 GH plots empty
    S.coins = 25;
    const callsBeforeBulk = rngCalls;
    g.document.getElementById("qPlant").click();

    assert.equal(S.coins, 0);
    assert.equal(S.plots.filter(p => p.crop === "wheat").length, 4, "All 4 open field plots should be planted first");
    assert.equal(S.gh.plots.filter(p => p.crop === "wheat").length, 1, "1 greenhouse plot should be planted with remaining 5 coins");
    assert.equal(rngCalls - callsBeforeBulk, 4, "Exactly 4 field RNG draws consumed; 0 for greenhouse plots");

    // Repeated qWater only waters dry growing field plots once
    const dryBefore = S.plots.filter(p => p.open && p.crop && !p.wet).length;
    assert.ok(dryBefore > 0);
    g.advance(1000);
    g.document.getElementById("qWater").click();
    assert.equal(S.plots.filter(p => p.open && p.crop && !p.wet).length, 0);
    const atsAfterFirstWater = S.plots.slice(0, 4).map(p => p.at);
    g.document.getElementById("qWater").click();
    assert.deepEqual(S.plots.slice(0, 4).map(p => p.at), atsAfterFirstWater, "Repeated watering must not alter timestamps");

    // Manual emergency 10-coin tip preserved when coins < 5 and no crops planted
    S.plots.forEach(p => { p.crop = null; p.wet = false; });
    S.coins = 2;
    S.tool = "wheat";
    g.kf.api.clickPlot(0, false);
    assert.equal(S.coins, 12, "Manual click with <5 coins and empty field must still grant +10 emergency tip");
  } finally {
    g.dispose();
  }
});

// KF-UX.5A update: Steward Sv. 2 plantCap increased from 2 to 4 (interval 2000ms) with minCoins=50 reserve.
test("8. Live application parity: automatic replanting in tick() respects capacity, field-before-GH, and tick timestamp", () => {
  let rngCalls = 0;
  const g = loadGame({
    startTime: BASE_TIME,
    random: () => {
      rngCalls++;
      return 0.6;
    }
  });
  try {
    const S = g.kf.getState();
    S.coins = 100;
    S.xp = rules.levelThreshold(5);
    S.up.auto = 2; // KF-UX.5A Sv. 2: plantCap = 4
    S.steward = {fieldPlan:[["wheat",4]],plantCrop:"wheat",plantGreenhouse:true};
    S.autoOn = true;
    S.gh.own = true;
    S.tool = "wheat";
    S.plots[0] = { open: true, crop: "carrot", at: BASE_TIME, dur: 20_000, wet: false };
    S.plots[1] = { open: true, crop: null, at: 0, dur: 0, wet: false };
    S.plots[2] = { open: true, crop: null, at: 0, dur: 0, wet: false };
    S.plots[3] = { open: true, crop: null, at: 0, dur: 0, wet: false };
    S.lastAuto = BASE_TIME - 5000;
    S.next = BASE_TIME + 999999;
    S.nextBulk = BASE_TIME + 999999;
    S.nextEv = BASE_TIME + 999999;
    S.seasonUntil = BASE_TIME + 999999;

    const tickTime = g.advance(1000);
    const callsBefore = rngCalls;
    g.kf.api.tick();

    assert.equal(S.plots[1].crop, "wheat");
    assert.equal(S.plots[1].at, tickTime, "Auto-replant must preserve tick() timestamp");
    assert.equal(S.plots[2].crop, "wheat");
    assert.equal(S.plots[2].at, tickTime);
    assert.equal(S.plots[3].crop, "wheat", "Field plots 1..3 must all be planted before greenhouse");
    assert.equal(S.gh.plots[0].crop, "wheat", "4th auto-replant slot spills into greenhouse plot 0");
    assert.equal(S.gh.plots[1].crop, null, "Auto level 2 must cap replanting at 4 plots total");
    assert.equal(rngCalls - callsBefore, 3, "Exactly 3 RNG draws for 3 auto-replanted field plots; 0 for greenhouse");
    assert.equal(S.coins, 80);
  } finally {
    g.dispose();
  }
});


test("9. Irrigation samples must be finite numbers in [0, 1)", () => {
  const state = makeFrozenState({ coins: 20 });
  const before = JSON.stringify(state);
  const params = { plotIndex: 0, cropKey: "wheat", nowMs: BASE_TIME };
  for (const roll of [-1, -0.01, 1, 2, NaN, Infinity, -Infinity, "0.5", null, undefined]) {
    const result = actions.plantFieldPlot(state, CATALOGS, { ...params, irrigationRoll: roll });
    assert.equal(result.ok, false);
    assert.equal(result.code, "INVALID_RANDOM_SAMPLE");
    assert.equal(result.changes, null);
  }
  let draws = 0;
  const invalidSampler = actions.plantFieldPlot(state, CATALOGS, {
    ...params, irrigationRoll: () => { draws++; return -1; }
  });
  assert.equal(invalidSampler.code, "INVALID_RANDOM_SAMPLE");
  assert.equal(invalidSampler.changes, null);
  assert.equal(draws, 1);
  for (const roll of [0, 0.5, 1 - Number.EPSILON]) {
    const result = actions.plantFieldPlot(state, CATALOGS, { ...params, irrigationRoll: roll });
    assert.equal(result.ok, true);
    assert.equal(result.changes.plot.patch.wet, false);
  }
  assert.equal(JSON.stringify(state), before);
});
