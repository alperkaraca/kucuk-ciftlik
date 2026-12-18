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

export const DEFAULT_STEWARD_MIN_COINS = 50;
export const DEFAULT_STEWARD_CONFIG = Object.freeze({
  plantCrop: "wheat",
  collectEggs: true,
  collectMilk: true,
  collectHoney: true,
  autoWater: true,
  minCoins: DEFAULT_STEWARD_MIN_COINS
});

export const STEWARD_ANIMAL_FLAGS = Object.freeze({
  hen: "collectEggs",
  cow: "collectMilk",
  bee: "collectHoney"
});

export const AUTO_FARM_TIERS = Object.freeze({
  1: Object.freeze({
    enabled: true,
    level: 1,
    intervalMs: 3000,
    harvestCap: 2,
    plantCap: 0,
    waterCap: 0,
    animalKinds: Object.freeze(["hen"])
  }),
  2: Object.freeze({
    enabled: true,
    level: 2,
    intervalMs: 2000,
    harvestCap: 4,
    plantCap: 4,
    waterCap: 0,
    animalKinds: Object.freeze(["hen", "cow", "bee"])
  }),
  3: Object.freeze({
    enabled: true,
    level: 3,
    intervalMs: 1500,
    harvestCap: 8,
    plantCap: 8,
    waterCap: 4,
    animalKinds: Object.freeze(["hen", "cow", "bee"])
  })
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

// --- Automatic Farming & Steward Preferences (Kâhya, KF-UX.5A) ---

export function getAutoFarmConfig(autoLevel) {
  if (typeof autoLevel !== "number" || !Number.isFinite(autoLevel) || autoLevel <= 0) {
    return {
      enabled: false,
      level: 0,
      intervalMs: 0,
      harvestCap: 0,
      plantCap: 0,
      waterCap: 0,
      animalKinds: []
    };
  }
  if (autoLevel === 1) return AUTO_FARM_TIERS[1];
  if (autoLevel === 2) return AUTO_FARM_TIERS[2];
  return {
    enabled: true,
    level: autoLevel,
    intervalMs: AUTO_FARM_TIERS[3].intervalMs,
    harvestCap: AUTO_FARM_TIERS[3].harvestCap,
    plantCap: AUTO_FARM_TIERS[3].plantCap,
    waterCap: AUTO_FARM_TIERS[3].waterCap,
    animalKinds: AUTO_FARM_TIERS[3].animalKinds
  };
}

// Preserve row order so each quota maps to a predictable block of open plots.
export function normalizeFieldPlan(entries, crops) {
  if (!Array.isArray(entries) || entries.length > 1000) return null;
  const seen = new Set();
  const result = [];
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [key, count] = entry;
    if (!hasOwn(crops, key) || seen.has(key) || !Number.isInteger(count) || count < 1 || count > 1000) return null;
    seen.add(key);
    result.push([key, count]);
  }
  return result;
}

export function getStewardConfig(state) {
  const raw = state && state.steward && typeof state.steward === "object" ? state.steward : null;
  const plantCrop =
    raw && typeof raw.plantCrop === "string" && raw.plantCrop.length > 0
      ? raw.plantCrop
      : DEFAULT_STEWARD_CONFIG.plantCrop;
  const minCoins =
    raw && Number.isInteger(raw.minCoins) && raw.minCoins >= 0 && raw.minCoins <= 1e12
      ? raw.minCoins
      : DEFAULT_STEWARD_CONFIG.minCoins;

  return {
    plantCrop,
    collectEggs: raw && typeof raw.collectEggs === "boolean" ? raw.collectEggs : DEFAULT_STEWARD_CONFIG.collectEggs,
    collectMilk: raw && typeof raw.collectMilk === "boolean" ? raw.collectMilk : DEFAULT_STEWARD_CONFIG.collectMilk,
    collectHoney: raw && typeof raw.collectHoney === "boolean" ? raw.collectHoney : DEFAULT_STEWARD_CONFIG.collectHoney,
    autoWater: raw && typeof raw.autoWater === "boolean" ? raw.autoWater : DEFAULT_STEWARD_CONFIG.autoWater,
    minCoins,
    fieldPlan: Array.isArray(raw?.fieldPlan) ? raw.fieldPlan : [],
    plantGreenhouse: raw?.plantGreenhouse === true,
    plantPaused: raw?.plantPaused === true
  };
}

export function updateStewardConfig(state, catalogs, patch) {
  if (!state) return rejectResult("INVALID_STATE");
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return rejectResult("INVALID_STEWARD_PATCH");
  }

  const next = getStewardConfig(state);
  const crops = catalogs && catalogs.crops ? catalogs.crops : {};
  const playerLv = rules.playerLevel(state.xp || 0);

  if (hasOwn(patch, "plantCrop")) {
    const cropKey = patch.plantCrop;
    if (cropKey === "none") {
      next.plantCrop = "none";
    } else if (typeof cropKey !== "string" || !hasOwn(crops, cropKey)) {
      return rejectResult("INVALID_STEWARD_CROP", { plantCrop: cropKey });
    } else if (rules.cropLevelRequirement(cropKey, crops) > playerLv) {
      return rejectResult("LOCKED_STEWARD_CROP", {
        plantCrop: cropKey,
        requiredLevel: rules.cropLevelRequirement(cropKey, crops),
        playerLevel: playerLv
      });
    } else {
      next.plantCrop = cropKey;
    }
  }

  for (const key of ["collectEggs", "collectMilk", "collectHoney", "autoWater"]) {
    if (hasOwn(patch, key)) {
      if (typeof patch[key] !== "boolean") {
        return rejectResult("INVALID_STEWARD_FLAG", { field: key, value: patch[key] });
      }
      next[key] = patch[key];
    }
  }

  if (hasOwn(patch, "minCoins")) {
    const val = patch.minCoins;
    if (typeof val !== "number" || !Number.isInteger(val) || val < 0 || val > 1e12) {
      return rejectResult("INVALID_MIN_COINS", { minCoins: val });
    }
    next.minCoins = val;
  }

  if (hasOwn(patch, "fieldPlan")) {
    const fieldPlan = normalizeFieldPlan(patch.fieldPlan, crops);
    const open = state.plots.filter(plot => plot?.open).length;
    if (!fieldPlan || fieldPlan.reduce((sum, [, count]) => sum + count, 0) > open ||
        fieldPlan.some(([key]) => rules.cropLevelRequirement(key, crops) > playerLv)) {
      return rejectResult("INVALID_FIELD_PLAN");
    }
    next.fieldPlan = fieldPlan;
  }
  if (hasOwn(patch, "plantGreenhouse")) {
    if (typeof patch.plantGreenhouse !== "boolean") return rejectResult("INVALID_STEWARD_FLAG");
    next.plantGreenhouse = patch.plantGreenhouse;
  }

  if (hasOwn(patch, "plantPaused")) {
    if (typeof patch.plantPaused !== "boolean") return rejectResult("INVALID_STEWARD_FLAG");
    next.plantPaused = patch.plantPaused;
  }

  return okResult("STEWARD_CONFIG_UPDATED", { steward: next }, { steward: next });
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
      plantCap: 0,
      waterCap: 0,
      animalKinds: []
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
      plantCap: 0,
      waterCap: 0,
      animalKinds: []
    });
  }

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
      waterCap: cfg.waterCap,
      animalKinds: cfg.animalKinds,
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

export function runAutoWater(state, params) {
  const { nowMs } = params || {};
  if (!state || !Array.isArray(state.plots)) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const autoLevel = state.up && Number.isFinite(state.up.auto) ? state.up.auto : 0;
  const cfg = getAutoFarmConfig(autoLevel);
  const stewardCfg = getStewardConfig(state);

  if (cfg.waterCap <= 0 || !stewardCfg.autoWater) {
    return okResult("AUTO_WATER_DISABLED", null, {
      wateredCount: 0,
      waterCap: cfg.waterCap,
      enabledByUser: stewardCfg.autoWater
    });
  }

  let wCap = cfg.waterCap;
  const plotPatches = [];
  for (let i = 0; i < state.plots.length && wCap > 0; i++) {
    const res = actions.waterFieldPlot(state, { plotIndex: i, nowMs });
    if (!res.ok) continue;
    plotPatches.push(res.changes.plot);
    wCap--;
  }

  if (plotPatches.length === 0) {
    return okResult("AUTO_WATER_NONE", null, {
      wateredCount: 0,
      waterCap: cfg.waterCap,
      enabledByUser: true
    });
  }

  return okResult(
    "AUTO_WATERED",
    { plotPatches },
    {
      wateredCount: plotPatches.length,
      waterCap: cfg.waterCap,
      enabledByUser: true
    }
  );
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
  const stewardCfg = getStewardConfig(state);
  const minCoins = stewardCfg.minCoins;

  if (cfg.plantCap <= 0) {
    return okResult("AUTO_REPLANT_DISABLED", null, {
      plantedCount: 0,
      fieldPlanted: 0,
      ghPlanted: 0,
      cropKey: null,
      spentCoins: 0,
      minCoins,
      blockedByMinCoins: false,
      blockedByCoins: false
    });
  }

  const cropKey = stewardCfg.plantCrop;
  const fieldPlan = stewardCfg.fieldPlan;
  const plantGreenhouse = stewardCfg.plantGreenhouse;
  const playerLv = rules.playerLevel(state.xp || 0);
  const targets = [];
  let openIndex = 0;
  for (const [index, plot] of state.plots.entries()) {
    if (!plot?.open || stewardCfg.plantPaused) continue;
    let offset = openIndex++;
    let key = null;
    for (const [plannedCrop, count] of fieldPlan) {
      if (offset < count) {
        key = plannedCrop;
        break;
      }
      offset -= count;
    }
    if (key && !plot.crop) targets.push({ index, key, greenhouse: false });
  }
  if (!stewardCfg.plantPaused && plantGreenhouse && state.gh?.own) {
    for (const [index, plot] of state.gh.plots.entries()) {
      if (plot && !plot.crop) targets.push({ index, key: cropKey, greenhouse: true });
    }
  }

  let curCoins = state.coins;
  let blockedByMinCoins = false;
  let blockedByCoins = false;
  let blockedByCrop = null;
  const plotPatches = [];
  const ghPlotPatches = [];
  for (const { index, key, greenhouse } of targets) {
    if (plotPatches.length + ghPlotPatches.length >= cfg.plantCap) break;
    if (key === "none") continue;
    if (!hasOwn(catalogs.crops, key) || key === "water") {
      blockedByCrop = "AUTO_REPLANT_INVALID_CROP";
      continue;
    }
    if (rules.cropLevelRequirement(key, catalogs.crops) > playerLv) {
      blockedByCrop = "AUTO_REPLANT_LOCKED_CROP";
      continue;
    }
    const cost = catalogs.crops[key].cost;
    if (curCoins < cost) {
      blockedByCoins = true;
      continue;
    }
    if (curCoins - cost < minCoins) {
      blockedByMinCoins = true;
      continue;
    }
    const view = { ...state, coins: curCoins };
    const res = greenhouse
      ? actions.plantGreenhousePlot(view, catalogs, { plotIndex: index, cropKey: key, nowMs })
      : actions.plantFieldPlot(view, catalogs, { plotIndex: index, cropKey: key, nowMs, irrigationRoll: rng });
    if (!res.ok) {
      if (res.code === "INVALID_RANDOM_SAMPLE") return res;
      continue;
    }
    curCoins = res.changes.coins;
    if (greenhouse) ghPlotPatches.push(res.changes.ghPlot);
    else plotPatches.push(res.changes.plot);
  }

  const plantedCount = plotPatches.length + ghPlotPatches.length;
  const spentCoins = state.coins - curCoins;
  if (plantedCount === 0) {
    const code = blockedByMinCoins
      ? "AUTO_REPLANT_RESERVE_GUARD"
      : blockedByCoins
        ? "AUTO_REPLANT_INSUFFICIENT_COINS"
        : blockedByCrop ?? (stewardCfg.plantPaused || (!fieldPlan.length && (!plantGreenhouse || cropKey === "none")) ? "AUTO_REPLANT_PAUSED" : "AUTO_REPLANT_NONE");
    return okResult(code, null, {
      plantedCount: 0,
      fieldPlanted: 0,
      ghPlanted: 0,
      cropKey,
      spentCoins: 0,
      minCoins,
      blockedByMinCoins,
      blockedByCoins
    });
  }

  const changes = { coins: curCoins };
  if (plotPatches.length > 0) changes.plotPatches = plotPatches;
  if (ghPlotPatches.length > 0) changes.ghPlotPatches = ghPlotPatches;

  return okResult("AUTO_REPLANTED", changes, {
    plantedCount,
    fieldPlanted: plotPatches.length,
    ghPlanted: ghPlotPatches.length,
    cropKey,
    spentCoins,
    minCoins,
    blockedByMinCoins,
    blockedByCoins
  });
}

export function runAutoCollectAnimals(state, params) {
  const { nowMs } = params || {};
  if (!state) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const autoLevel = state.up && Number.isFinite(state.up.auto) ? state.up.auto : 0;
  const cfg = getAutoFarmConfig(autoLevel);
  if (!cfg.enabled || cfg.animalKinds.length === 0) {
    return okResult("AUTO_ANIMALS_DISABLED", null, {
      collectedTotal: 0,
      byAnimal: { hen: 0, cow: 0, bee: 0 }
    });
  }

  const stewardCfg = getStewardConfig(state);
  const prodUpdates = {};
  const animalUpdates = {};
  const byAnimal = { hen: 0, cow: 0, bee: 0 };
  let collectedTotal = 0;

  for (let i = 0; i < cfg.animalKinds.length; i++) {
    const animalKey = cfg.animalKinds[i];
    const flagKey = STEWARD_ANIMAL_FLAGS[animalKey];
    if (!flagKey || !stewardCfg[flagKey]) continue;

    // Preserves actions.collectAnimal semantics: resets animal.last = nowMs on collection.
    const res = actions.collectAnimal(state, { animalKey, nowMs });
    if (!res.ok) continue;

    prodUpdates[res.changes.prod.key] = res.changes.prod.value;
    animalUpdates[animalKey] = res.changes.animal.patch;
    byAnimal[animalKey] = res.data.quantity;
    collectedTotal += res.data.quantity;
  }

  if (collectedTotal === 0) {
    return okResult("AUTO_ANIMALS_NONE", null, {
      collectedTotal: 0,
      byAnimal
    });
  }

  return okResult(
    "AUTO_ANIMALS_COLLECTED",
    { prodUpdates, animalUpdates },
    { collectedTotal, byAnimal }
  );
}

export function formatStewardStatus(state, catalogs, lastCycle) {
  const autoLevel = state && state.up && Number.isFinite(state.up.auto) ? state.up.auto : 0;
  if (autoLevel <= 0) {
    return { active: false, text: "Dükkândan Çiftlik Kâhyası açılmadı." };
  }
  if (!state.autoOn) {
    return { active: false, text: "Duraklatıldı — otomasyon kapalı." };
  }

  const cfg = getStewardConfig(state);
  const crops = catalogs && catalogs.crops ? catalogs.crops : {};

  if (lastCycle) {
    const parts = [];
    if (lastCycle.harvested > 0) parts.push(`${lastCycle.harvested} hasat`);
    if (lastCycle.watered > 0) parts.push(`${lastCycle.watered} sulama`);
    if (lastCycle.planted > 0) parts.push(`${lastCycle.planted} ekim`);
    if (lastCycle.animals > 0) parts.push(`${lastCycle.animals} hayvansal ürün`);
    if (parts.length > 0) {
      return { active: true, text: `Son tur: ${parts.join(", ")}.` };
    }
    if (lastCycle.replantCode === "AUTO_REPLANT_RESERVE_GUARD") {
      return { active: true, text: `Bekliyor: Kenarda kalacak para (${cfg.minCoins.toLocaleString("tr-TR")} 🪙).` };
    }
    if (lastCycle.replantCode === "AUTO_REPLANT_INSUFFICIENT_COINS") {
      return { active: true, text: "Bekliyor: Seçili tohum için altın yetersiz." };
    }
    if (lastCycle.replantCode === "AUTO_REPLANT_LOCKED_CROP") {
      return { active: true, text: "Bekliyor: Seçili ekim ürünü henüz kilitli." };
    }
    if (lastCycle.replantCode === "AUTO_REPLANT_INVALID_CROP") {
      return { active: true, text: "Bekliyor: Geçersiz ekim ürünü seçili." };
    }
  }

  if (autoLevel >= 2 && cfg.plantPaused) {
    return { active: true, text: "Ekim duraklatıldı — hasat ve toplama devam ediyor." };
  }
  if (autoLevel >= 2 && !cfg.fieldPlan.length && (!cfg.plantGreenhouse || cfg.plantCrop === "none")) {
    return { active: true, text: "Ekim kapalı — tarla kotası veya sera ekimi ayarla." };
  }

  return { active: true, text: "Aktif — olgun ekin, boş tarla ve ürünler izleniyor." };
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
