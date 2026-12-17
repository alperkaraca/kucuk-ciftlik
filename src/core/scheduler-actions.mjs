// Küçük Çiftlik — Pure Auto-Farming & NPC Order Scheduling Transitions (KF-02C.2)
// Zero DOM, window, localStorage, Web Audio, Date.now(), Math.random(), timers, or input mutation.
import * as rules from "./rules.mjs";
import * as actions from "./actions.mjs";

export const FARMER_SPECS = Object.freeze([
  Object.freeze({ n: "Ayşe Teyze", e: "👩‍🌾", m: 1.3 }),
  Object.freeze({ n: "Hasan Usta", e: "👨‍🌾", m: 1.5 }),
  Object.freeze({ n: "Zeynep", e: "🧑‍🌾", m: 1.2 }),
  Object.freeze({ n: "Veli Amca", e: "👴", m: 1.7 }),
  Object.freeze({ n: "Elif", e: "👩‍🍳", m: 1.4 })
]);

export const BULK_MERCHANT_NAMES = Object.freeze([
  "Tüccar Cemil",
  "Tüccar Selma",
  "Tüccar Murat"
]);

export const BULK_ORDER_DURATION_MS = 600_000;
export const BULK_SCHEDULE_MIN_MS = 150_000;
export const BULK_SCHEDULE_SPAN_MS = 120_000;
export const FARMER_SCHEDULE_MIN_MS = 10_000;
export const FARMER_SCHEDULE_SPAN_MS = 8_000;
export const FARMER_BASE_CAPACITY = 3;
export const FARMER_CALL_INTERVAL_REDUCTION = 0.12;
export const FARMER_PRODUCT_CHANCE = 0.35;

export const AUTO_FARM_TIERS = Object.freeze({
  1: Object.freeze({ enabled: true, level: 1, intervalMs: 6000, harvestCap: 1, plantCap: 0 }),
  2: Object.freeze({ enabled: true, level: 2, intervalMs: 4000, harvestCap: 2, plantCap: 2 }),
  3: Object.freeze({ enabled: true, level: 3, intervalMs: 2500, harvestCap: 4, plantCap: 4 })
});

function okResult(code, changes, data) {
  return { ok: true, code, changes, data };
}

function rejectResult(code, data = {}) {
  return { ok: false, code, changes: null, data };
}

function isValidTimestamp(nowMs) {
  return typeof nowMs === "number" && Number.isFinite(nowMs);
}

function isValidRandomSample(roll) {
  return typeof roll === "number" && Number.isFinite(roll) && roll >= 0 && roll < 1;
}

function drawRandom(rng) {
  if (typeof rng !== "function") return NaN;
  const val = rng();
  return isValidRandomSample(val) ? val : NaN;
}

function hasOwn(obj, key) {
  return Boolean(obj && typeof key === "string" && Object.prototype.hasOwnProperty.call(obj, key));
}

// --- Automatic Farming (Kâhya) ---

export function getAutoFarmConfig(autoLevel) {
  if (typeof autoLevel !== "number" || !Number.isFinite(autoLevel) || autoLevel <= 0) {
    return { enabled: false, level: 0, intervalMs: 0, harvestCap: 0, plantCap: 0 };
  }
  if (autoLevel === 1) return AUTO_FARM_TIERS[1];
  if (autoLevel === 2) return AUTO_FARM_TIERS[2];
  return {
    enabled: true,
    level: autoLevel,
    intervalMs: AUTO_FARM_TIERS[3].intervalMs,
    harvestCap: AUTO_FARM_TIERS[3].harvestCap,
    plantCap: AUTO_FARM_TIERS[3].plantCap
  };
}

export function beginAutoFarmCycle(state, params) {
  const { nowMs } = params || {};
  if (!state) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const autoLevel = state.up && Number.isFinite(state.up.auto) ? state.up.auto : 0;
  const cfg = getAutoFarmConfig(autoLevel);
  if (!cfg.enabled || !state.autoOn) {
    return okResult("AUTO_FARM_DISABLED", null, {
      due: false,
      autoLevel,
      autoOn: Boolean(state.autoOn),
      intervalMs: cfg.intervalMs,
      harvestCap: 0,
      plantCap: 0
    });
  }

  const lastAuto = Number.isFinite(state.lastAuto) ? state.lastAuto : 0;
  if (nowMs - lastAuto < cfg.intervalMs) {
    return okResult("AUTO_FARM_NOT_DUE", null, {
      due: false,
      autoLevel,
      autoOn: true,
      intervalMs: cfg.intervalMs,
      harvestCap: 0,
      plantCap: 0
    });
  }

  // Preserves single-cycle execution on delayed ticks and unconditional lastAuto update when due.
  return okResult(
    "AUTO_FARM_DUE",
    { lastAuto: nowMs },
    {
      due: true,
      autoLevel,
      autoOn: true,
      intervalMs: cfg.intervalMs,
      harvestCap: cfg.harvestCap,
      plantCap: cfg.plantCap,
      lastAuto: nowMs
    }
  );
}

export function listAutoHarvestCandidates(state) {
  const targets = [];
  if (!state) return targets;
  if (Array.isArray(state.plots)) {
    for (let i = 0; i < state.plots.length; i++) {
      targets.push({ isGreenhouse: false, index: i });
    }
  }
  if (state.gh && state.gh.own && Array.isArray(state.gh.plots)) {
    for (let i = 0; i < state.gh.plots.length; i++) {
      targets.push({ isGreenhouse: true, index: i });
    }
  }
  return targets;
}

export function runAutoReplant(state, catalogs, params) {
  const { nowMs, rng } = params || {};
  if (!state || !Array.isArray(state.plots)) {
    return rejectResult("INVALID_STATE");
  }
  if (!catalogs || !catalogs.crops) {
    return rejectResult("INVALID_CATALOGS");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }
  if (typeof rng !== "function") {
    return rejectResult("INVALID_RNG");
  }

  const autoLevel = state.up && Number.isFinite(state.up.auto) ? state.up.auto : 0;
  const cfg = getAutoFarmConfig(autoLevel);
  if (cfg.plantCap <= 0) {
    return okResult("AUTO_REPLANT_DISABLED", null, {
      plantedCount: 0,
      fieldPlanted: 0,
      ghPlanted: 0,
      cropKey: null
    });
  }

  const cropKey = state.tool;
  if (typeof cropKey !== "string" || cropKey === "water" || !hasOwn(catalogs.crops, cropKey)) {
    return okResult("AUTO_REPLANT_INVALID_TOOL", null, {
      plantedCount: 0,
      fieldPlanted: 0,
      ghPlanted: 0,
      cropKey: typeof cropKey === "string" ? cropKey : null
    });
  }

  let pCap = cfg.plantCap;
  let curCoins = state.coins;
  const plotPatches = [];
  const ghPlotPatches = [];

  for (let i = 0; i < state.plots.length && pCap > 0; i++) {
    const view = curCoins === state.coins ? state : { ...state, coins: curCoins };
    const res = actions.plantFieldPlot(view, catalogs, {
      plotIndex: i,
      cropKey,
      nowMs,
      irrigationRoll: rng
    });
    if (!res.ok) {
      if (res.code === "INVALID_RANDOM_SAMPLE") return res;
      continue;
    }
    curCoins = res.changes.coins;
    plotPatches.push(res.changes.plot);
    pCap--;
  }

  if (state.gh && state.gh.own && Array.isArray(state.gh.plots)) {
    for (let i = 0; i < state.gh.plots.length && pCap > 0; i++) {
      const view = curCoins === state.coins ? state : { ...state, coins: curCoins };
      const res = actions.plantGreenhousePlot(view, catalogs, {
        plotIndex: i,
        cropKey,
        nowMs
      });
      if (!res.ok) continue;
      curCoins = res.changes.coins;
      ghPlotPatches.push(res.changes.ghPlot);
      pCap--;
    }
  }

  const plantedCount = plotPatches.length + ghPlotPatches.length;
  if (plantedCount === 0) {
    return okResult("AUTO_REPLANT_NONE", null, {
      plantedCount: 0,
      fieldPlanted: 0,
      ghPlanted: 0,
      cropKey
    });
  }

  const changes = { coins: curCoins };
  if (plotPatches.length > 0) changes.plotPatches = plotPatches;
  if (ghPlotPatches.length > 0) changes.ghPlotPatches = ghPlotPatches;

  return okResult("AUTO_REPLANTED", changes, {
    plantedCount,
    fieldPlanted: plotPatches.length,
    ghPlanted: ghPlotPatches.length,
    cropKey
  });
}

// --- NPC Order Expiry, Eligibility & Spawning ---

export function pruneExpiredOrders(state, params) {
  const { nowMs } = params || {};
  if (!state || !Array.isArray(state.farmers)) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const active = state.farmers.filter(f => f && f.until > nowMs);
  const removedCount = state.farmers.length - active.length;
  if (removedCount === 0) {
    return okResult("ORDERS_UNCHANGED", null, {
      removedCount: 0,
      remainingCount: active.length
    });
  }

  return okResult(
    "EXPIRED_ORDERS_PRUNED",
    { farmers: active },
    { removedCount, remainingCount: active.length }
  );
}

export function getOrderableProducts(state, catalogs) {
  if (!state || !catalogs || !Array.isArray(catalogs.recipes) || !catalogs.crops) {
    return [];
  }
  const level = rules.playerLevel(state.xp || 0);
  const hasHen = Boolean(state.hen && state.hen.own);
  const hasCow = Boolean(state.cow && state.cow.own);
  const hasBee = Boolean(state.bee && state.bee.own);

  return catalogs.recipes
    .filter(r =>
      r &&
      r.need &&
      Object.keys(r.need).every(x =>
        x === "egg"
          ? hasHen
          : x === "milk"
            ? hasCow
            : x === "honey"
              ? hasBee
              : rules.cropLevelRequirement(x, catalogs.crops) <= level
      )
    )
    .map(r => r.k);
}

export function createBulkOrder(state, catalogs, params) {
  const { nowMs, readNowMs, rng } = params || {};
  if (!state || !Array.isArray(state.farmers)) {
    return rejectResult("INVALID_STATE");
  }
  if (!catalogs || !catalogs.crops || !catalogs.products || !Array.isArray(catalogs.recipes)) {
    return rejectResult("INVALID_CATALOGS");
  }
  if (readNowMs === undefined ? !isValidTimestamp(nowMs) : typeof readNowMs !== "function") {
    return rejectResult("INVALID_TIMESTAMP");
  }
  if (typeof rng !== "function") {
    return rejectResult("INVALID_RNG");
  }

  if (state.farmers.some(x => x && x.bulk)) {
    return rejectResult("BULK_ORDER_ALREADY_ACTIVE");
  }

  const level = rules.playerLevel(state.xp || 0);
  const ps = getOrderableProducts(state, catalogs);
  const pool = ps.length
    ? ps
    : Object.keys(catalogs.crops).filter(c => rules.cropLevelRequirement(c, catalogs.crops) <= level);
  if (!pool.length) {
    return rejectResult("NO_ORDERABLE_ITEMS", { level });
  }

  const itemRoll = drawRandom(rng);
  if (Number.isNaN(itemRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
  const k = pool[Math.floor(itemRoll * pool.length)];
  const u = rules.itemBaseValue(k, catalogs.crops, catalogs.products);

  const qtyRoll = drawRandom(rng);
  if (Number.isNaN(qtyRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
  const q =
    u >= 300
      ? 3 + Math.floor(qtyRoll * 3)
      : u >= 100
        ? 5 + Math.floor(qtyRoll * 4)
        : 8 + Math.floor(qtyRoll * 7);

  const names =
    Array.isArray(catalogs.bulkMerchants) && catalogs.bulkMerchants.length
      ? catalogs.bulkMerchants
      : BULK_MERCHANT_NAMES;
  const nameRoll = drawRandom(rng);
  if (Number.isNaN(nameRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
  const n = names[Math.floor(nameRoll * names.length)];

  const D = BULK_ORDER_DURATION_MS;
  const pay = Math.round(u * q * 2.5);
  // Read the injected clock only after all selection, pricing and RNG work.
  // The original order expiry begins at creation, not at action entry.
  const createdAt = readNowMs === undefined ? nowMs : readNowMs();
  if (!isValidTimestamp(createdAt)) return rejectResult("INVALID_TIMESTAMP");
  const order = { n, e: "🧳", crop: k, q, pay, dur: D, until: createdAt + D, bulk: true };

  return okResult(
    "BULK_ORDER_CREATED",
    { appendFarmer: order },
    {
      order,
      itemKey: k,
      quantity: q,
      unitValue: u,
      pay,
      merchantName: n,
      fromWorkshopPool: ps.length > 0
    }
  );
}

export function createFarmerOrder(state, catalogs, params) {
  const { nowMs, readNowMs, rng } = params || {};
  if (!state || !Array.isArray(state.farmers)) {
    return rejectResult("INVALID_STATE");
  }
  if (!catalogs || !catalogs.crops || !catalogs.products || !Array.isArray(catalogs.recipes)) {
    return rejectResult("INVALID_CATALOGS");
  }
  if (readNowMs === undefined ? !isValidTimestamp(nowMs) : typeof readNowMs !== "function") {
    return rejectResult("INVALID_TIMESTAMP");
  }
  if (typeof rng !== "function") {
    return rejectResult("INVALID_RNG");
  }

  const callLevel = state.up && Number.isFinite(state.up.call) ? state.up.call : 0;
  const maxNormal = FARMER_BASE_CAPACITY + callLevel;
  const activeNormal = state.farmers.filter(x => x && !x.bulk).length;
  if (activeNormal >= maxNormal) {
    return rejectResult("FARMER_CAPACITY_FULL", { activeNormal, maxNormal });
  }

  const farmerPool =
    Array.isArray(catalogs.farmers) && catalogs.farmers.length
      ? catalogs.farmers
      : FARMER_SPECS;

  // Baseline draws the farmer BEFORE checking for an existing duplicate name.
  const farmerRoll = drawRandom(rng);
  if (Number.isNaN(farmerRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
  const f = farmerPool[Math.floor(farmerRoll * farmerPool.length)];
  if (state.farmers.some(x => x && x.n === f.n)) {
    return rejectResult("DUPLICATE_FARMER_NAME", { farmerName: f.n });
  }

  const level = rules.playerLevel(state.xp || 0);
  const keys = Object.keys(catalogs.crops).filter(
    c => rules.cropLevelRequirement(c, catalogs.crops) <= level
  );
  const ps = getOrderableProducts(state, catalogs);

  // Preserve baseline short-circuit: only draw product-chance RNG when ps.length > 0.
  let fromWorkshopPool = false;
  if (ps.length > 0) {
    const prodChanceRoll = drawRandom(rng);
    if (Number.isNaN(prodChanceRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
    fromWorkshopPool = prodChanceRoll < FARMER_PRODUCT_CHANCE;
  }

  const itemPool = fromWorkshopPool ? ps : keys;
  if (!itemPool.length) {
    return rejectResult("NO_ORDERABLE_ITEMS", { level });
  }
  const itemRoll = drawRandom(rng);
  if (Number.isNaN(itemRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
  const k = itemPool[Math.floor(itemRoll * itemPool.length)];

  const u = rules.itemBaseValue(k, catalogs.crops, catalogs.products);
  const qtyRoll = drawRandom(rng);
  if (Number.isNaN(qtyRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
  const q = u >= 100 ? 1 + Math.floor(qtyRoll * 2) : 1 + Math.floor(qtyRoll * 4);

  const cropDef = hasOwn(catalogs.crops, k) ? catalogs.crops[k] : null;
  const D = Math.max(120, (cropDef ? cropDef.t : 60) * 3) * 1000;
  const pay = Math.round(u * q * f.m);
  // Read the injected clock only after all selection, pricing and RNG work.
  // The original order expiry begins at creation, not at action entry.
  const createdAt = readNowMs === undefined ? nowMs : readNowMs();
  if (!isValidTimestamp(createdAt)) return rejectResult("INVALID_TIMESTAMP");
  const order = { n: f.n, e: f.e, crop: k, q, pay, dur: D, until: createdAt + D };

  return okResult(
    "FARMER_ORDER_CREATED",
    { appendFarmer: order },
    {
      order,
      farmerName: f.n,
      itemKey: k,
      quantity: q,
      unitValue: u,
      pay,
      fromWorkshopPool
    }
  );
}

// --- Order Timer Scheduling ---

export function isBulkOrderDue(state, params) {
  const { nowMs } = params || {};
  return Boolean(
    state &&
      isValidTimestamp(nowMs) &&
      typeof state.nextBulk === "number" &&
      Number.isFinite(state.nextBulk) &&
      nowMs >= state.nextBulk
  );
}

export function isFarmerOrderDue(state, params) {
  const { nowMs } = params || {};
  return Boolean(
    state &&
      isValidTimestamp(nowMs) &&
      typeof state.next === "number" &&
      Number.isFinite(state.next) &&
      nowMs >= state.next
  );
}

export function scheduleNextBulkOrder(state, params) {
  const { nowMs, rng } = params || {};
  if (!state) return rejectResult("INVALID_STATE");
  if (!isValidTimestamp(nowMs)) return rejectResult("INVALID_TIMESTAMP");
  if (typeof rng !== "function") return rejectResult("INVALID_RNG");

  const delayRoll = drawRandom(rng);
  if (Number.isNaN(delayRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
  const nextBulk = nowMs + BULK_SCHEDULE_MIN_MS + delayRoll * BULK_SCHEDULE_SPAN_MS;

  return okResult("BULK_SCHEDULED", { nextBulk }, { nextBulk });
}

export function scheduleNextFarmerOrder(state, params) {
  const { nowMs, rng } = params || {};
  if (!state) return rejectResult("INVALID_STATE");
  if (!isValidTimestamp(nowMs)) return rejectResult("INVALID_TIMESTAMP");
  if (typeof rng !== "function") return rejectResult("INVALID_RNG");

  const delayRoll = drawRandom(rng);
  if (Number.isNaN(delayRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
  const callLevel = state.up && Number.isFinite(state.up.call) ? state.up.call : 0;
  const next =
    nowMs +
    (FARMER_SCHEDULE_MIN_MS + delayRoll * FARMER_SCHEDULE_SPAN_MS) *
      (1 - FARMER_CALL_INTERVAL_REDUCTION * callLevel);

  return okResult("FARMER_SCHEDULED", { next }, { next, callLevel });
}
