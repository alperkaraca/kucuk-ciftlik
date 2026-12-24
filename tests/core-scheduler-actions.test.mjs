import test from "node:test";
import assert from "node:assert/strict";
import * as sched from "../src/core/scheduler-actions.mjs";
import * as rules from "../src/core/rules.mjs";
import { loadGame, createMemoryStorage, onFarmWrite } from "./helpers/game-harness.mjs";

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
  tomato: Object.freeze({ n: "Domates", e: "🍅", cost: 100, sell: 300, t: 90, lv: 4, sea: "summer" })
});

const PROD = Object.freeze({
  egg: Object.freeze({ n: "Yumurta", e: "🥚", v: 8 }),
  milk: Object.freeze({ n: "Süt", e: "🥛", v: 14 }),
  honey: Object.freeze({ n: "Bal", e: "🍯", v: 22 }),
  omelet: Object.freeze({ n: "Omlet", e: "🍳", v: 34 }),
  butter: Object.freeze({ n: "Tereyağı", e: "🧈", v: 80 }),
  cheese: Object.freeze({ n: "Peynir", e: "🧀", v: 140 }),
  icecream: Object.freeze({ n: "Dondurma", e: "🍦", v: 220 }),
  parfait: Object.freeze({ n: "Meyveli Parfe", e: "🍧", v: 310 }),
  pie: Object.freeze({ n: "Balkabaklı Turta", e: "🥧", v: 320 })
});

const RECIPES = Object.freeze([
  Object.freeze({ k: "omelet", need: Object.freeze({ egg: 2 }) }),
  Object.freeze({ k: "butter", need: Object.freeze({ milk: 3 }) }),
  Object.freeze({ k: "cheese", need: Object.freeze({ milk: 4 }) }),
  Object.freeze({ k: "icecream", need: Object.freeze({ milk: 2, strawberry: 1 }) }),
  Object.freeze({ k: "parfait", need: Object.freeze({ honey: 1, milk: 2, strawberry: 2 }) }),
  Object.freeze({ k: "pie", need: Object.freeze({ egg: 2, milk: 1, pumpkin: 1 }) })
]);

const CATALOGS = deepFreeze({
  crops: CROPS,
  products: PROD,
  recipes: RECIPES,
  seasons: SEASONS,
  farmers: sched.FARMER_SPECS
});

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
    season: 0,
    tool: "wheat",
    autoOn: true,
    lastAuto: BASE_TIME,
    next: BASE_TIME + 10_000,
    nextBulk: BASE_TIME + 60_000,
    ev: null,
    crow: null,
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
    farmers: [],
    up: {
      fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
      barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
    }
  };
  return deepFreeze({ ...base, ...overrides });
}

// KF-UX.5A update: Steward capacities upgraded (Sv.1: 3000ms/2h/hen, Sv.2: 2000ms/4h/4p/all animals, Sv.3: 1500ms/8h/8p/4w/all animals).
test("1. Auto-farm config (levels 0-3), autoOn toggle, timing thresholds, delayed single-cycle, and immutability", () => {
  assert.deepEqual(sched.getAutoFarmConfig(0), { enabled: false, level: 0, intervalMs: 0, harvestCap: 0, plantCap: 0, waterCap: 0, animalKinds: [] });
  assert.deepEqual(sched.getAutoFarmConfig(1), { enabled: true, level: 1, intervalMs: 3000, harvestCap: 2, plantCap: 0, waterCap: 0, animalKinds: ["hen"] });
  assert.deepEqual(sched.getAutoFarmConfig(2), { enabled: true, level: 2, intervalMs: 2000, harvestCap: 4, plantCap: 4, waterCap: 0, animalKinds: ["hen", "cow", "bee"] });
  assert.deepEqual(sched.getAutoFarmConfig(3), { enabled: true, level: 3, intervalMs: 1500, harvestCap: 8, plantCap: 8, waterCap: 4, animalKinds: ["hen", "cow", "bee"] });

  assert.equal(sched.beginAutoFarmCycle(makeFrozenState({ up: { ...makeFrozenState().up, auto: 0 } }), { nowMs: BASE_TIME + 10_000 }).code, "AUTO_FARM_DISABLED");
  assert.equal(sched.beginAutoFarmCycle(makeFrozenState({ autoOn: false, up: { ...makeFrozenState().up, auto: 3 } }), { nowMs: BASE_TIME + 10_000 }).code, "AUTO_FARM_DISABLED");

  const sLv1 = makeFrozenState({ lastAuto: BASE_TIME, up: { ...makeFrozenState().up, auto: 1 } });
  assert.equal(sched.beginAutoFarmCycle(sLv1, { nowMs: BASE_TIME + 2999 }).code, "AUTO_FARM_NOT_DUE");
  const due1 = sched.beginAutoFarmCycle(sLv1, { nowMs: BASE_TIME + 3000 });
  assert.equal(due1.code, "AUTO_FARM_DUE");
  assert.equal(due1.changes.lastAuto, BASE_TIME + 3000);
  assert.equal(due1.data.harvestCap, 2);
  assert.equal(due1.data.plantCap, 0);

  const delayed = sched.beginAutoFarmCycle(sLv1, { nowMs: BASE_TIME + 100_000 });
  assert.equal(delayed.code, "AUTO_FARM_DUE");
  assert.equal(delayed.changes.lastAuto, BASE_TIME + 100_000);
  assert.equal(delayed.data.harvestCap, 2, "Delayed tick must still cap at a single automation cycle");

  // Traversal order: field plots 0..15 before greenhouse plots 0..3
  const sGh = makeFrozenState({ gh: { own: true, plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true })) } });
  const cands = sched.listAutoHarvestCandidates(sGh);
  assert.equal(cands.length, 20);
  assert.equal(cands[0].isGreenhouse, false);
  assert.equal(cands[15].isGreenhouse, false);
  assert.equal(cands[16].isGreenhouse, true);
  assert.equal(cands[16].index, 0);
  assert.equal(cands[19].index, 3);
});

test("2. Auto-replant: field-before-GH, partial coins, invalid tool/crop, irrigation RNG order, and invalid RNG rejection", () => {
  // Level 1 cannot replant
  const sLv1 = makeFrozenState({ up: { ...makeFrozenState().up, auto: 1 } });
  assert.equal(sched.runAutoReplant(sLv1, CATALOGS, { nowMs: BASE_TIME, rng: () => 0.5 }).code, "AUTO_REPLANT_DISABLED");

  // KF-UX.5A: Steward replanting uses independent steward.plantCrop (not state.tool).
  let draws = 0;
  const spy = () => { draws++; return 0.5; };
  const sPaused = makeFrozenState({ steward: { plantCrop: "none", minCoins: 0 }, up: { ...makeFrozenState().up, auto: 2 } });
  assert.equal(sched.runAutoReplant(sPaused, CATALOGS, { nowMs: BASE_TIME, rng: spy }).code, "AUTO_REPLANT_PAUSED");
  const sBadCrop = makeFrozenState({ steward: { plantCrop: "missing_crop", fieldPlan:[["missing_crop",1]], minCoins: 0 }, up: { ...makeFrozenState().up, auto: 2 } });
  assert.equal(sched.runAutoReplant(sBadCrop, CATALOGS, { nowMs: BASE_TIME, rng: spy }).code, "AUTO_REPLANT_INVALID_CROP");
  assert.equal(draws, 0);

  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 4,
    crop: i === 0 || i === 2 ? "carrot" : null,
    at: i === 0 || i === 2 ? BASE_TIME : 0,
    dur: i === 0 || i === 2 ? 20_000 : 0,
    wet: false
  }));
  const sPartial = makeFrozenState({
    coins: 15,
    tool: "water",
    steward: { plantCrop: "wheat", fieldPlan:[["wheat",4]], plantGreenhouse:true, collectEggs: true, collectMilk: true, collectHoney: true, autoWater: true, minCoins: 0 },
    plots,
    gh: { own: true, plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true })) },
    up: { ...makeFrozenState().up, auto: 3, irrig: 2 }
  });
  const rolls = [0.2, 0.8]; // plot 1 wet, plot 3 dry; GH plot 0 consumes 0 RNG draws
  let rIdx = 0;
  const res = sched.runAutoReplant(sPartial, CATALOGS, { nowMs: BASE_TIME, rng: () => rolls[rIdx++] });
  assert.equal(res.ok, true);
  assert.equal(res.code, "AUTO_REPLANTED");
  assert.equal(rIdx, 2, "Only 2 field plantings consume irrigation RNG; GH planting consumes 0");
  assert.equal(res.changes.coins, 0);
  assert.equal(res.data.fieldPlanted, 2);
  assert.equal(res.data.ghPlanted, 1);
  assert.equal(res.changes.plotPatches[0].index, 1);
  assert.equal(res.changes.plotPatches[0].patch.wet, true);
  assert.equal(res.changes.plotPatches[1].index, 3);
  assert.equal(res.changes.plotPatches[1].patch.wet, false);
  assert.equal(res.changes.ghPlotPatches[0].index, 0);
  assert.equal(res.changes.ghPlotPatches[0].patch.wet, true);

  // Invalid RNG sample rejected cleanly
  for (const badVal of [-0.01, 1, NaN, Infinity]) {
    assert.equal(
      sched.runAutoReplant(sPartial, CATALOGS, { nowMs: BASE_TIME, rng: () => badVal }).code,
      "INVALID_RANDOM_SAMPLE"
    );
  }
  assert.equal(sched.runAutoReplant(sPartial, CATALOGS, { nowMs: BASE_TIME, rng: null }).code, "INVALID_RNG");
});

test("3. Orderable products: animal ownership and crop level requirements", () => {
  // Lv 1, no animals -> []
  assert.deepEqual(sched.getOrderableProducts(makeFrozenState(), CATALOGS), []);
  // Lv 1 + hen -> ["omelet"]
  assert.deepEqual(
    sched.getOrderableProducts(makeFrozenState({ hen: { own: true, eggs: 0, last: 0 } }), CATALOGS),
    ["omelet"]
  );
  // Lv 1 + hen + cow -> ["omelet", "butter", "cheese", "pie"] (pumpkin is lv 1; icecream needs strawberry lv 2)
  assert.deepEqual(
    sched.getOrderableProducts(makeFrozenState({
      hen: { own: true, eggs: 0, last: 0 },
      cow: { own: true, milk: 0, last: 0 }
    }), CATALOGS),
    ["omelet", "butter", "cheese", "pie"]
  );
  // Lv 2 + hen + cow + bee -> all 6 recipes including icecream & parfait
  assert.deepEqual(
    sched.getOrderableProducts(makeFrozenState({
      xp: rules.levelThreshold(2),
      hen: { own: true, eggs: 0, last: 0 },
      cow: { own: true, milk: 0, last: 0 },
      bee: { own: true, honey: 0, last: 0 }
    }), CATALOGS),
    ["omelet", "butter", "cheese", "icecream", "parfait", "pie"]
  );
});

test("4. Normal farmer orders: capacity (3+call), bulk exclusion, name collision RNG order, 35% short-circuit, qty & pay", () => {
  // Capacity full (3 normal orders, call=0) -> 0 RNG draws
  let draws = 0;
  const spy = () => { draws++; return 0.1; };
  const sFull = makeFrozenState({
    farmers: [
      { n: "Ayşe Teyze", e: "👩‍🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: BASE_TIME + 10000 },
      { n: "Hasan Usta", e: "👨‍🌾", crop: "wheat", q: 1, pay: 18, dur: 120000, until: BASE_TIME + 10000 },
      { n: "Zeynep", e: "🧑‍🌾", crop: "wheat", q: 1, pay: 14, dur: 120000, until: BASE_TIME + 10000 }
    ]
  });
  assert.equal(sched.createFarmerOrder(sFull, CATALOGS, { nowMs: BASE_TIME, rng: spy }).code, "FARMER_CAPACITY_FULL");
  assert.equal(draws, 0, "Capacity-full rejection must consume 0 RNG draws");

  // Bulk order does NOT count against normal farmer capacity (2 normal + 1 bulk < 3)
  // Duplicate name collision MUST consume 1 RNG draw before rejecting!
  const sWithBulk = makeFrozenState({
    farmers: [
      { n: "Ayşe Teyze", e: "👩‍🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: BASE_TIME + 10000 },
      { n: "Hasan Usta", e: "👨‍🌾", crop: "wheat", q: 1, pay: 18, dur: 120000, until: BASE_TIME + 10000 },
      { n: "Tüccar Cemil", e: "🧳", crop: "wheat", q: 8, pay: 240, dur: 600000, until: BASE_TIME + 600000, bulk: true }
    ]
  });
  draws = 0;
  const dupRes = sched.createFarmerOrder(sWithBulk, CATALOGS, { nowMs: BASE_TIME, rng: () => { draws++; return 0.0; } }); // idx 0 = Ayşe Teyze
  assert.equal(dupRes.code, "DUPLICATE_FARMER_NAME");
  assert.equal(draws, 1, "Duplicate farmer name check occurs AFTER drawing the farmer");

  // Short-circuit when ps.length === 0: consumes 3 draws (farmer, crop, qty) instead of 4
  const seqNoProd = [0.6, 0.9, 0.5]; // farmer[3]=Veli Amca (m=1.7), Lv1 crops [wheat,carrot,pumpkin] -> pumpkin (sell=110 >=100), qty=1+floor(0.5*2)=2
  let i1 = 0;
  const ordCrop = sched.createFarmerOrder(makeFrozenState(), CATALOGS, { nowMs: BASE_TIME, rng: () => seqNoProd[i1++] });
  assert.equal(ordCrop.ok, true);
  assert.equal(i1, 3, "With no orderable products, product-chance draw is short-circuited");
  assert.equal(ordCrop.data.order.n, "Veli Amca");
  assert.equal(ordCrop.data.order.crop, "pumpkin");
  assert.equal(ordCrop.data.order.q, 2);
  assert.equal(ordCrop.data.order.pay, Math.round(110 * 2 * 1.7)); // 374
  assert.equal(ordCrop.data.order.dur, 150_000); // max(120, 50*3)*1000
  assert.equal(ordCrop.data.order.until, BASE_TIME + 150_000);

  // When ps.length > 0 (hen owned -> omelet, v=34 < 100): consumes 4 draws (farmer, prodChance, item, qty)
  const seqWithProd = [0.4, 0.34, 0.0, 0.75]; // farmer[2]=Zeynep (m=1.2), 0.34<0.35 -> omelet, qty=1+floor(0.75*4)=4
  let i2 = 0;
  const ordProd = sched.createFarmerOrder(
    makeFrozenState({ hen: { own: true, eggs: 0, last: 0 } }),
    CATALOGS,
    { nowMs: BASE_TIME, rng: () => seqWithProd[i2++] }
  );
  assert.equal(ordProd.ok, true);
  assert.equal(i2, 4);
  assert.equal(ordProd.data.order.crop, "omelet");
  assert.equal(ordProd.data.order.q, 4);
  assert.equal(ordProd.data.order.pay, Math.round(34 * 4 * 1.2)); // 163
  assert.equal(ordProd.data.order.dur, 180_000); // product fallback t=60 -> 60*3*1000
});

test("5. Bulk merchant orders: single-bulk guard, pool priority, qty thresholds (300/100/<100), pay, duration & timers", () => {
  // Active bulk blocks with 0 RNG draws
  let draws = 0;
  const sActiveBulk = makeFrozenState({
    farmers: [{ n: "Tüccar Cemil", e: "🧳", crop: "wheat", q: 8, pay: 240, dur: 600000, until: BASE_TIME + 5000, bulk: true }]
  });
  assert.equal(sched.createBulkOrder(sActiveBulk, CATALOGS, { nowMs: BASE_TIME, rng: () => { draws++; return 0.1; } }).code, "BULK_ORDER_ALREADY_ACTIVE");
  assert.equal(draws, 0);

  // No workshop products -> falls back to unlocked crops: u < 100 (wheat=12 -> 8..14)
  const seqLow = [0.0, 0.5, 0.5]; // wheat, 8+floor(3.5)=11, names[1]=Tüccar Selma
  let j = 0;
  const bLow = sched.createBulkOrder(makeFrozenState(), CATALOGS, { nowMs: BASE_TIME, rng: () => seqLow[j++] });
  assert.equal(bLow.ok, true);
  assert.equal(j, 3);
  assert.equal(bLow.data.order.n, "Tüccar Selma");
  assert.equal(bLow.data.order.crop, "wheat");
  assert.equal(bLow.data.order.q, 11);
  assert.equal(bLow.data.order.pay, Math.round(12 * 11 * 2.5));
  assert.equal(bLow.data.order.dur, 600_000);
  assert.equal(bLow.data.order.until, BASE_TIME + 600_000);
  assert.equal(bLow.data.order.bulk, true);

  // Workshop products prioritized: u >= 100 (cheese=140 -> 5..8) and u >= 300 (pie=320 -> 3..5)
  const sAni = makeFrozenState({
    hen: { own: true, eggs: 0, last: 0 },
    cow: { own: true, milk: 0, last: 0 }
  }); // orderable: [omelet(34), butter(80), cheese(140), pie(320)]
  // KF-UX.5B: Single cow with care=0 produces 20 milk in 600s -> max 5 cheese (prevents impossible 8x order).
  let k1 = 0;
  const seqMid = [0.55, 0.75, 0.0]; // cheese (idx 2), baseQ=8 clamped to feasibleCap=5, Tüccar Cemil
  const bMid = sched.createBulkOrder(sAni, CATALOGS, { nowMs: BASE_TIME, rng: () => seqMid[k1++] });
  assert.equal(bMid.data.order.crop, "cheese");
  assert.equal(bMid.data.baseQuantity, 8);
  assert.equal(bMid.data.feasibleCap, 5);
  assert.equal(bMid.data.order.q, 5);
  assert.equal(bMid.data.order.pay, Math.round(140 * 5 * 2.5));

  // KF-UX.5E: 100 🪙 only buys two pumpkin seeds (40 each), so only two pies can be ordered.
  let k0 = 0;
  const bPoor = sched.createBulkOrder(sAni, CATALOGS, { nowMs: BASE_TIME, rng: () => [0.9, 0.9, 0.9][k0++] });
  assert.equal(bPoor.data.order.crop, "pie");
  assert.equal(bPoor.data.order.q, 2);
  const sRich = makeFrozenState({ coins: 1000, hen: sAni.hen, cow: sAni.cow });

  let k2 = 0;
  const seqHigh = [0.9, 0.9, 0.9]; // pie (idx 3), 3+floor(2.7)=5, Tüccar Murat
  const bHigh = sched.createBulkOrder(sRich, CATALOGS, { nowMs: BASE_TIME, rng: () => seqHigh[k2++] });
  assert.equal(bHigh.data.order.crop, "pie");
  assert.equal(bHigh.data.order.q, 5);
  assert.equal(bHigh.data.order.pay, Math.round(320 * 5 * 2.5));
  assert.equal(bHigh.data.order.n, "Tüccar Murat");

  // Scheduling timers & invalid RNG rejection
  const nextB = sched.scheduleNextBulkOrder(sAni, { nowMs: BASE_TIME, rng: () => 0.5 });
  assert.equal(nextB.changes.nextBulk, BASE_TIME + 210_000);
  const nextF = sched.scheduleNextFarmerOrder(makeFrozenState({ up: { ...makeFrozenState().up, call: 2 } }), { nowMs: BASE_TIME, rng: () => 0.5 });
  assert.equal(nextF.changes.next, BASE_TIME + (10_000 + 4_000) * (1 - 0.24));
  assert.equal(sched.scheduleNextBulkOrder(sAni, { nowMs: BASE_TIME, rng: () => 1 }).code, "INVALID_RANDOM_SAMPLE");
  assert.equal(sched.scheduleNextFarmerOrder(sAni, { nowMs: BASE_TIME, rng: () => -0.1 }).code, "INVALID_RANDOM_SAMPLE");
});

test("6. Order expiry pruning boundary (until <= now removed, until > now kept)", () => {
  const s = makeFrozenState({
    farmers: [
      { n: "A", until: BASE_TIME - 1 },
      { n: "B", until: BASE_TIME },
      { n: "C", until: BASE_TIME + 1 }
    ]
  });
  const res = sched.pruneExpiredOrders(s, { nowMs: BASE_TIME });
  assert.equal(res.code, "EXPIRED_ORDERS_PRUNED");
  assert.equal(res.data.removedCount, 2);
  assert.deepEqual(res.changes.farmers.map(x => x.n), ["C"]);

  const unchanged = sched.pruneExpiredOrders(makeFrozenState({ farmers: [{ n: "C", until: BASE_TIME + 1 }] }), { nowMs: BASE_TIME });
  assert.equal(unchanged.code, "ORDERS_UNCHANGED");
  assert.equal(unchanged.changes, null);
});

test("7. Live app: auto-harvest triggers harvest quest + Lv10 evolution, followed by replant, bulk & farmer timers, save order, and reload", () => {
  const saveLog = [];
  const baseStorage = createMemoryStorage();
  const storage = {
    getItem: k => baseStorage.getItem(k),
    removeItem: k => baseStorage.removeItem(k),
    clear: () => baseStorage.clear(),
    setItem: (k, v) => baseStorage.setItem(k, v)
  };
  onFarmWrite(storage, text => saveLog.push(JSON.parse(text)));

  const g = loadGame({ startTime: BASE_TIME, storage, random: () => 0.1 });
  let savedCoins;
  let savedGenLen;
  try {
    assert.equal(g.kf.schedulerActions.beginAutoFarmCycle, sched.beginAutoFarmCycle);
    const S = g.kf.getState();
    S.xp = rules.levelThreshold(10) - 5;
    S.coins = 50;
    S.up.auto = 2; // harvestCap=4, plantCap=4, iv=2000
    S.steward = {fieldPlan:[["wheat",4]]};
    S.up.call = 1;
    S.autoOn = true;
    S.tool = "wheat";
    S.lastAuto = BASE_TIME - 5000;
    S.plots[0] = { open: true, crop: "wheat", at: BASE_TIME - 20_000, dur: 8_000, wet: false };
    S.plots[1] = { open: true, crop: null, at: 0, dur: 0, wet: false };
    S.quests = [{ t: "harvest", k: "wheat", n: 1, p: 0, r: 100 }];
    // Expired order + existing bulk order (to verify bulk timer still advances & saves even when spawn blocked!)
    S.farmers = [
      { n: "Ayşe Teyze", e: "👩‍🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: BASE_TIME - 1 },
      { n: "Tüccar Cemil", e: "🧳", crop: "wheat", q: 8, pay: 240, dur: 600000, until: BASE_TIME + 500_000, bulk: true }
    ];
    S.seasonUntil = BASE_TIME + 999_999;
    S.nextEv = BASE_TIME + 999_999;
    S.nextBulk = BASE_TIME;
    S.next = BASE_TIME;
    saveLog.length = 0;

    g.kf.api.tick();

    // 1. Expired Ayşe Teyze pruned; Tüccar Cemil kept; new farmer spawned
    assert.equal(S.farmers.some(f => f.n === "Tüccar Cemil"), true);
    assert.equal(S.farmers.filter(f => f.bulk).length, 1, "No duplicate bulk order created");
    assert.equal(S.farmers.filter(f => !f.bulk).length, 1, "New normal farmer spawned");

    // 2. Auto-harvest triggered quest -> Lv10 -> evolution, then auto-replanted plots 0 & 1
    assert.equal(rules.playerLevel(S.xp), 10);
    assert.ok(S.gen.length >= 1, "Evolution must trigger during auto-harvest quest completion");
    assert.equal(S.plots[0].crop, "wheat");
    assert.equal(S.plots[1].crop, "wheat");
    assert.equal(S.lastAuto, BASE_TIME);

    // 3. Timers advanced & exact 3 saves recorded: (1) auto-farm, (2) bulk schedule, (3) farmer schedule
    assert.ok(S.nextBulk > BASE_TIME);
    assert.ok(S.next > BASE_TIME);
    assert.equal(saveLog.length, 3, "Expected exactly 3 saves (auto-farm, bulk timer, farmer timer)");
    assert.equal(saveLog[0].nextBulk, BASE_TIME, "Auto-farm save occurs before bulk timer advances");
    assert.ok(saveLog[1].nextBulk > BASE_TIME, "Bulk timer save captures updated nextBulk");
    assert.equal(saveLog[1].next, BASE_TIME, "Bulk timer save occurs before farmer timer advances");
    assert.ok(saveLog[2].next > BASE_TIME, "Farmer timer save captures updated next");

    savedCoins = S.coins;
    savedGenLen = S.gen.length;
  } finally {
    g.dispose();
  }

  // Reload from storage and verify persistence continuity
  const g2 = loadGame({ startTime: BASE_TIME + 1000, storage, random: () => 0.5 });
  try {
    assert.equal(g2.kf.getStorageStatus().storageBlocked, false);
    assert.equal(g2.kf.getState().coins, savedCoins);
    assert.equal(g2.kf.getState().gen.length, savedGenLen);
    assert.equal(g2.kf.getState().plots[0].crop, "wheat");
  } finally {
    g2.dispose();
  }
});

test("8. Live app: storage write failure during scheduler saves is transparently reported", () => {
  const failingStorage = createMemoryStorage({}, { failOnSet: true });
  const g = loadGame({ startTime: BASE_TIME, storage: failingStorage, random: () => 0.2 });
  try {
    const S = g.kf.getState();
    S.next = BASE_TIME;
    S.nextBulk = BASE_TIME + 999_999;
    S.nextEv = BASE_TIME + 999_999;
    S.seasonUntil = BASE_TIME + 999_999;
    g.kf.api.tick();
    assert.ok(g.kf.getStorageStatus().lastSaveError, "Persistence error on scheduler save must be reported");
  } finally {
    g.dispose();
  }
});

test("9. Order creation samples the injected clock after RNG, and never on blocked orders", () => {
  for (const create of [sched.createBulkOrder, sched.createFarmerOrder]) {
    const trace = [];
    let time = BASE_TIME;
    const params = {
      readNowMs: () => { trace.push("clock"); return time; },
      rng: () => { trace.push("rng"); time += 5; return 0.1; }
    };
    const res = create(makeFrozenState(), CATALOGS, params);
    assert.equal(res.ok, true);
    assert.deepEqual(trace, ["rng", "rng", "rng", "clock"]);
    assert.equal(res.data.order.until, BASE_TIME + 15 + res.data.order.dur);
    assert.equal(create(makeFrozenState(), CATALOGS, {rng: () => 0.1, readNowMs: () => NaN}).code, "INVALID_TIMESTAMP");
  }
  let reads = 0, draws = 0;
  const params = {readNowMs: () => { reads++; return BASE_TIME; }, rng: () => { draws++; return 0.1; }};
  const blocked = makeFrozenState({farmers: [
    {n: "Tüccar Cemil", bulk: true}, {n: "Ayşe Teyze"}, {n: "Hasan Usta"}, {n: "Zeynep"}
  ]});
  assert.equal(sched.createBulkOrder(blocked, CATALOGS, params).code, "BULK_ORDER_ALREADY_ACTIVE");
  assert.equal(sched.createFarmerOrder(blocked, CATALOGS, params).code, "FARMER_CAPACITY_FULL");
  const duplicate = makeFrozenState({farmers: [{n: "Ayşe Teyze"}]});
  assert.equal(sched.createFarmerOrder(duplicate, CATALOGS, params).code, "DUPLICATE_FARMER_NAME");
  assert.equal(reads, 0);
  assert.equal(draws, 1);
});

test("10. Live advancing clock: order expirations, tick-anchored deadlines and intermediate saves", () => {
  const raw = createMemoryStorage();
  const saves = [];
  const storage = {
    getItem: k => raw.getItem(k),
    removeItem: k => raw.removeItem(k),
    clear: () => raw.clear(),
    setItem: (k, v) => raw.setItem(k, v)
  };
  onFarmWrite(storage, text => saves.push(JSON.parse(text)));
  let g, advance = false, draws = 0;
  g = loadGame({startTime: BASE_TIME, storage, random: () => {
    if (advance) { g.advance(5); draws++; }
    return 0.1;
  }});
  try {
    const s = g.kf.getState();
    s.farmers = [];
    s.coins = 1000; // KF-UX.5E: enough seed money for both orders
    s.up.call = 1;
    s.seasonUntil = s.nextEv = BASE_TIME + 999999;
    s.nextBulk = s.next = BASE_TIME;
    saves.length = 0;
    advance = true;
    g.kf.api.tick();
    assert.equal(draws, 8);
    assert.equal(s.farmers.length, 2);
    const [bulk, normal] = s.farmers;
    assert.equal(bulk.until, BASE_TIME + 15 + bulk.dur);
    assert.equal(normal.until, BASE_TIME + 35 + normal.dur);
    assert.equal(s.nextBulk, BASE_TIME + 150000 + 0.1 * 120000);
    assert.equal(s.next, BASE_TIME + (10000 + 0.1 * 8000) * (1 - 0.12));
    assert.equal(saves.length, 2);
    assert.equal(saves[0].lastSeen, BASE_TIME + 20);
    assert.equal(saves[0].farmers.length, 1);
    assert.equal(saves[1].lastSeen, BASE_TIME + 40);
    assert.equal(saves[1].farmers.length, 2);
  } finally {
    g.dispose();
  }
});
