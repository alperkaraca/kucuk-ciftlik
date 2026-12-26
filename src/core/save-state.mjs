// Küçük Çiftlik — Pure Save State, Migration, Encoding & Catalog Reconstruction (KF-02C.3)
// Zero DOM, window, localStorage, Web Audio, Date.now(), Math.random(), timers, or input mutation.
import * as rules from "./rules.mjs";
import { normalizeFieldPlan } from "./scheduler-actions.mjs";
import { createRngState, describeRngReset, normalizeRngState } from "./rng.mjs";
import { normalizeNpcs } from "./npc.mjs";

export const SAVE_STORAGE_KEY = "ciftlik-v1";
export const SAVE_SCHEMA_VERSION = 2;
export const DEFAULT_PLOT_COUNT = 16;
export const DEFAULT_START_OPEN = 4;
export const DEFAULT_SEASON_DURATION_MS = 180_000;

// Freezing a Set does not prevent add/delete/clear. Keep the actual set private.
function readonlyMembership(values) {
  const members = new Set(values);
  return Object.freeze({ has: value => members.has(value) });
}

export const UNSAFE_KEYS = readonlyMembership(["__proto__", "constructor", "prototype"]);
export const VALID_TABS = readonlyMembership(["market", "workshop", "quests", "shop"]);
export const VALID_SELL_MODES = readonlyMembership(["one", "all"]);
export const VALID_TOOL_FILTERS = readonlyMembership(["all", "top", "hot"]);
export const VALID_REC_FILTERS = readonlyMembership(["all", "can"]);
export const VALID_THEMES = readonlyMembership(["auto", "light", "dark"]);
export const VALID_EV_KINDS = readonlyMembership(["rain", "fair", "butterfly"]);
export const VALID_CROW_KINDS = readonlyMembership(["crow", "butterfly", "mole"]);
export const VALID_QUEST_TYPES = readonlyMembership(["harvest", "deal", "earn", "collect", "craft"]);
export const VALID_COLLECT_QUEST_KEYS = readonlyMembership(["egg", "milk", "honey"]);

const DEFAULT_UPGRADES = Object.freeze({
  fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
  barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
});

const DEFAULT_STATS = Object.freeze({
  harvested: 0, earned: 0, deals: 0, crows: 0, crafted: 0, maxSale: 0
});

const DEFAULT_ACH_TIER = Object.freeze({
  lvl: 0, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0
});

export const DEFAULT_STEWARD_CONFIG = Object.freeze({
  plantCrop: "wheat",
  collectEggs: true,
  collectMilk: true,
  collectHoney: true,
  autoWater: true,
  minCoins: 50
});

const VALID_STEWARD_KEYS = new Set([...Object.keys(DEFAULT_STEWARD_CONFIG), "fieldPlan", "plantGreenhouse", "plantPaused"]);

function hasOwn(obj, key) {
  return Boolean(obj && typeof key === "string" && Object.prototype.hasOwnProperty.call(obj, key));
}

export function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export function hasUnsafeKeys(obj, depth = 0) {
  if (depth > 12 || obj === null || typeof obj !== "object") return false;
  if (Array.isArray(obj)) return obj.some(item => hasUnsafeKeys(item, depth + 1));
  const keys = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (UNSAFE_KEYS.has(k)) return true;
    if (hasUnsafeKeys(obj[k], depth + 1)) return true;
  }
  return false;
}

export function isSafeString(s, maxLen = 80) {
  return (
    typeof s === "string" &&
    s.length > 0 &&
    s.length <= maxLen &&
    !/[<>]/.test(s) &&
    !/[\x00-\x1f\x7f]/.test(s) &&
    !/(?:javascript:|data:text\/html|on\w+\s*=)/i.test(s)
  );
}

export function isFiniteNonNeg(n, max = 1e15) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= max;
}

export function isFiniteInt(n, min = 0, max = 1e12) {
  return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
}

function resolveNowMs(params) {
  if (!params) return NaN;
  if (typeof params.getNowMs === "function") return params.getNowMs();
  return params.nowMs;
}

// --- Base Catalog Freezing & Pure Catalog Reconstruction ---

export function freezeBaseCatalogs(rawCatalogs) {
  const crops = rawCatalogs && rawCatalogs.crops ? rawCatalogs.crops : {};
  const products = rawCatalogs && rawCatalogs.products ? rawCatalogs.products : {};
  const recipes = Array.isArray(rawCatalogs && rawCatalogs.recipes) ? rawCatalogs.recipes : [];

  const baseCrops = Object.freeze(
    Object.fromEntries(Object.entries(crops).map(([k, v]) => [k, Object.freeze({ ...v })]))
  );
  const baseProd = Object.freeze(
    Object.fromEntries(Object.entries(products).map(([k, v]) => [k, Object.freeze({ ...v })]))
  );
  const baseRecipes = Object.freeze(
    recipes.map(r => Object.freeze({ k: r.k, need: Object.freeze({ ...r.need }) }))
  );

  return Object.freeze({ baseCrops, baseProd, baseRecipes });
}

export function buildToolList(crops) {
  return [...Object.keys(crops || {}), "water"];
}

export function buildGeneratedCatalogEntry(cropDef) {
  const need = { ...(cropDef.need || { [cropDef.k]: 2, milk: 1 }) };
  return {
    cropKey: cropDef.k,
    cropEntry: { ...cropDef, need },
    prodKey: cropDef.pk,
    prodEntry: { n: cropDef.pn, e: cropDef.pe || "🫙", v: cropDef.pv },
    recipe: { k: cropDef.pk, need: { ...need } }
  };
}

export function buildCatalogs(baseCatalogs, genList) {
  const crops = {};
  Object.entries(baseCatalogs.baseCrops).forEach(([k, v]) => {
    crops[k] = { ...v };
  });

  const products = {};
  Object.entries(baseCatalogs.baseProd).forEach(([k, v]) => {
    products[k] = { ...v };
  });

  const recipes = baseCatalogs.baseRecipes.map(r => ({ k: r.k, need: { ...r.need } }));

  const list = Array.isArray(genList) ? genList : [];
  for (let i = 0; i < list.length; i++) {
    const entry = buildGeneratedCatalogEntry(list[i]);
    crops[entry.cropKey] = entry.cropEntry;
    products[entry.prodKey] = entry.prodEntry;
    if (!recipes.some(r => r.k === entry.prodKey)) {
      recipes.push(entry.recipe);
    }
  }

  return {
    crops,
    products,
    recipes,
    toolList: buildToolList(crops)
  };
}

// --- Pure Default State ---

export function createDefaultState(catalogs, params) {
  const now = resolveNowMs(params);
  if (typeof now !== "number" || !Number.isFinite(now)) {
    throw new Error("createDefaultState requires a finite nowMs timestamp.");
  }

  const baseCrops = catalogs.baseCrops;
  const baseProd = catalogs.baseProd;
  const plotCount = Number.isInteger(catalogs.plotCount) ? catalogs.plotCount : DEFAULT_PLOT_COUNT;
  const startOpen = Number.isInteger(catalogs.startOpen) ? catalogs.startOpen : DEFAULT_START_OPEN;
  const seasonDur = Number.isFinite(catalogs.seasonDurationMs)
    ? catalogs.seasonDurationMs
    : DEFAULT_SEASON_DURATION_MS;

  const inv = {};
  Object.keys(baseCrops).forEach(k => {
    inv[k] = 0;
  });

  const prod = {};
  Object.keys(baseProd).forEach(k => {
    prod[k] = 0;
  });

  const up = {};
  const upSource = catalogs.upgrades || DEFAULT_UPGRADES;
  Object.keys(upSource).forEach(k => {
    up[k] = 0;
  });

  const state = {
    schemaVersion: SAVE_SCHEMA_VERSION,
    coins: 20,
    tool: "wheat",
    plots: Array.from({ length: plotCount }, (_, i) => ({
      open: i < startOpen,
      crop: null,
      at: 0,
      dur: 0,
      wet: false
    })),
    gen: [],
    inv,
    farmers: [],
    next: 0,
    xp: 0,
    hen: { own: false, eggs: 0, last: 0 },
    cow: { own: false, milk: 0, last: 0 },
    bee: { own: false, honey: 0, last: 0 },
    nextEv: now + 30000,
    up,
    quests: [],
    set: 0,
    nextBulk: now + 60000,
    prod,
    season: 0,
    seasonUntil: now + seasonDur,
    stats: { ...DEFAULT_STATS },
    ach: {},
    achTier: { ...DEFAULT_ACH_TIER },
    daily: { streak: 0, lastClaim: 0 },
    gh: {
      own: false,
      plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true }))
    },
    hot: [],
    toolFilter: "all",
    recFilter: "all",
    autoOn: true,
    guideDone: false,
    welcomed: false,
    lastAuto: now,
    sellMode: "all",
    tab: "market",
    muted: false,
    musicOn: true,
    theme: "auto",
    lastSeen: now,
    lastPass: now
  };
  // `rng` is optional in schema 2 and appears only for an explicit seed.
  if (params.rngSeed !== undefined) state.rng = createRngState({ seed: params.rngSeed });
  return state;
}

// --- Pure Save Validation & Migration (v1 -> v2) ---

export function validateAndMigrateSave(raw, catalogs, params) {
  if (!isPlainObject(raw)) return { ok: false, error: "Kayıt nesnesi geçersiz." };
  if (hasUnsafeKeys(raw)) return { ok: false, error: "Kayıt içinde güvensiz alan adı bulundu." };

  let migratedFrom = SAVE_SCHEMA_VERSION;
  if (raw.schemaVersion === undefined) {
    migratedFrom = 1;
  } else if (raw.schemaVersion === 1 || raw.schemaVersion === 2) {
    migratedFrom = raw.schemaVersion;
  } else {
    return { ok: false, error: "Desteklenmeyen kayıt sürümü." };
  }

  if (!Array.isArray(raw.plots)) return { ok: false, error: "Tarla verisi eksik veya geçersiz." };
  const setVal = raw.set === undefined ? 0 : raw.set;
  if (!isFiniteInt(setVal, 0, 1000)) return { ok: false, error: "Arazi seti değeri geçersiz." };
  const expectedPlots = rules.plotCountForSet(setVal);
  if (raw.plots.length !== expectedPlots) return { ok: false, error: "Tarla sayısı arazi setiyle uyuşmuyor." };

  if (raw.gen !== undefined && !Array.isArray(raw.gen)) return { ok: false, error: "Üretilmiş ürün listesi geçersiz." };
  const rawGen = raw.gen || [];
  if (rawGen.length > 5000) return { ok: false, error: "Üretilmiş ürün sayısı sınırı aşıyor." };

  const baseCrops = catalogs.baseCrops;
  const baseProd = catalogs.baseProd;
  const upgrades = catalogs.upgrades;
  const validAchIds = catalogs.validAchIds;
  const validTrackKeys = catalogs.validTrackKeys;

  const tempCrops = { ...baseCrops };
  const tempProd = { ...baseProd };
  const seenCropKeys = new Set(Object.keys(baseCrops));
  const seenProdKeys = new Set(Object.keys(baseProd));
  const cleanGen = [];

  for (let i = 0; i < rawGen.length; i++) {
    const g = rawGen[i];
    if (!isPlainObject(g)) return { ok: false, error: "Üretilmiş mahsul kaydı bozuk." };
    if (typeof g.k !== "string" || !/^gen\d+$/.test(g.k) || seenCropKeys.has(g.k)) {
      return { ok: false, error: "Geçersiz veya yinelenen mahsul anahtarı." };
    }
    if (typeof g.pk !== "string" || !/^art\d+$/.test(g.pk) || seenProdKeys.has(g.pk)) {
      return { ok: false, error: "Geçersiz veya yinelenen atölye ürünü anahtarı." };
    }
    if (!isSafeString(g.n, 80) || !isSafeString(g.pn, 80)) {
      return { ok: false, error: "Üretilmiş ürün adı güvensiz veya geçersiz." };
    }
    if (!isSafeString(g.e, 16)) {
      return { ok: false, error: "Üretilmiş mahsul simgesi geçersiz." };
    }
    const pe = g.pe === undefined ? "🫙" : g.pe;
    if (!isSafeString(pe, 16)) {
      return { ok: false, error: "Üretilmiş ürün simgesi geçersiz." };
    }
    if (!isFiniteNonNeg(g.cost) || g.cost <= 0 || !isFiniteNonNeg(g.sell) || g.sell <= 0) {
      return { ok: false, error: "Üretilmiş mahsul fiyatları geçersiz." };
    }
    if (!isFiniteNonNeg(g.t, 86400) || g.t <= 0) {
      return { ok: false, error: "Üretilmiş mahsul büyüme süresi geçersiz." };
    }
    if (!isFiniteInt(g.lv, 1, 100000)) {
      return { ok: false, error: "Üretilmiş mahsul seviyesi geçersiz." };
    }
    if (!isFiniteNonNeg(g.pv) || g.pv <= 0) {
      return { ok: false, error: "Üretilmiş ürün değeri geçersiz." };
    }

    const rawNeed = g.need === undefined ? { [g.k]: 2, milk: 1 } : g.need;
    if (!isPlainObject(rawNeed)) return { ok: false, error: "Üretilmiş tarif malzemeleri geçersiz." };
    const needKeys = Object.keys(rawNeed);
    if (!needKeys.length || needKeys.length > 10) return { ok: false, error: "Üretilmiş tarif malzeme sayısı geçersiz." };
    const cleanNeed = {};
    for (let j = 0; j < needKeys.length; j++) {
      const nk = needKeys[j];
      const nv = rawNeed[nk];
      const validRef = nk === g.k || hasOwn(tempCrops, nk) || hasOwn(tempProd, nk);
      if (!validRef || !isFiniteInt(nv, 1, 1000)) {
        return { ok: false, error: "Üretilmiş tarif geçersiz malzeme içeriyor." };
      }
      cleanNeed[nk] = nv;
    }

    const cleanItem = {
      k: g.k, n: g.n, e: g.e, cost: g.cost, sell: g.sell, t: g.t, lv: g.lv,
      pk: g.pk, pn: g.pn, pe, pv: g.pv, need: cleanNeed
    };
    seenCropKeys.add(g.k);
    seenProdKeys.add(g.pk);
    tempCrops[g.k] = cleanItem;
    tempProd[g.pk] = { n: cleanItem.pn, e: cleanItem.pe, v: cleanItem.pv };
    cleanGen.push(cleanItem);
  }

  // Preserves exact baseline point where defaultState() reads timestamp (after gen validation).
  const base = createDefaultState(catalogs, params);

  const coinsVal = raw.coins === undefined ? base.coins : raw.coins;
  if (!isFiniteNonNeg(coinsVal)) return { ok: false, error: "Altın değeri geçersiz." };
  const xpVal = raw.xp === undefined ? base.xp : raw.xp;
  if (!isFiniteNonNeg(xpVal)) return { ok: false, error: "XP değeri geçersiz." };
  const seasonVal = raw.season === undefined ? 0 : raw.season;
  if (!isFiniteInt(seasonVal, 0, 1000000)) return { ok: false, error: "Mevsim değeri geçersiz." };

  const tsFields = ["seasonUntil", "lastSeen", "lastPass", "lastAuto", "next", "nextEv", "nextBulk"];
  const cleanTs = {};
  for (let i = 0; i < tsFields.length; i++) {
    const f = tsFields[i];
    if (raw[f] === undefined) {
      cleanTs[f] = base[f];
    } else {
      if (!isFiniteNonNeg(raw[f])) return { ok: false, error: `Zaman damgası (${f}) geçersiz.` };
      cleanTs[f] = raw[f];
    }
  }

  const toolVal = raw.tool === undefined ? "wheat" : raw.tool;
  if (typeof toolVal !== "string" || (toolVal !== "water" && !hasOwn(tempCrops, toolVal))) {
    return { ok: false, error: "Seçili araç/tohum geçersiz." };
  }

  const cleanPlots = [];
  for (let i = 0; i < raw.plots.length; i++) {
    const p = raw.plots[i];
    if (!isPlainObject(p) || typeof p.open !== "boolean" || typeof p.wet !== "boolean") {
      return { ok: false, error: "Tarla kaydı bozuk." };
    }
    if (p.crop !== null && (typeof p.crop !== "string" || !hasOwn(tempCrops, p.crop))) {
      return { ok: false, error: "Tarlada tanımsız ekin referansı var." };
    }
    if (!isFiniteNonNeg(p.at) || !isFiniteNonNeg(p.dur)) {
      return { ok: false, error: "Tarla büyüme zamanı geçersiz." };
    }
    cleanPlots.push({ open: p.open, crop: p.crop, at: p.at, dur: p.dur, wet: p.wet });
  }

  let cleanGh = base.gh;
  if (raw.gh !== undefined) {
    if (!isPlainObject(raw.gh) || typeof raw.gh.own !== "boolean" || !Array.isArray(raw.gh.plots) || raw.gh.plots.length !== 4) {
      return { ok: false, error: "Sera verisi geçersiz." };
    }
    const ghPlots = [];
    for (let i = 0; i < 4; i++) {
      const p = raw.gh.plots[i];
      if (!isPlainObject(p) || typeof p.wet !== "boolean") {
        return { ok: false, error: "Sera tarlası kaydı bozuk." };
      }
      if (p.crop !== null && (typeof p.crop !== "string" || !hasOwn(tempCrops, p.crop))) {
        return { ok: false, error: "Serada tanımsız ekin referansı var." };
      }
      if (!isFiniteNonNeg(p.at) || !isFiniteNonNeg(p.dur)) {
        return { ok: false, error: "Sera büyüme zamanı geçersiz." };
      }
      ghPlots.push({ crop: p.crop, at: p.at, dur: p.dur, wet: p.wet });
    }
    cleanGh = { own: raw.gh.own, plots: ghPlots };
  }

  const cleanInv = {};
  Object.keys(tempCrops).forEach(k => {
    cleanInv[k] = 0;
  });
  if (raw.inv !== undefined) {
    if (!isPlainObject(raw.inv)) return { ok: false, error: "Envanter verisi geçersiz." };
    const invKeys = Object.keys(raw.inv);
    for (let i = 0; i < invKeys.length; i++) {
      const k = invKeys[i];
      const v = raw.inv[k];
      if (!hasOwn(tempCrops, k) || !isFiniteNonNeg(v)) {
        return { ok: false, error: "Envanterde geçersiz ürün veya miktar var." };
      }
      cleanInv[k] = v;
    }
  }

  const cleanProd = {};
  Object.keys(tempProd).forEach(k => {
    cleanProd[k] = 0;
  });
  if (raw.prod !== undefined) {
    if (!isPlainObject(raw.prod)) return { ok: false, error: "Atölye stok verisi geçersiz." };
    const prodKeys = Object.keys(raw.prod);
    for (let i = 0; i < prodKeys.length; i++) {
      const k = prodKeys[i];
      const v = raw.prod[k];
      if (!hasOwn(tempProd, k) || !isFiniteNonNeg(v)) {
        return { ok: false, error: "Atölye stoğunda geçersiz ürün veya miktar var." };
      }
      cleanProd[k] = v;
    }
  }

  const cleanUp = { ...base.up };
  if (raw.up !== undefined) {
    if (!isPlainObject(raw.up)) return { ok: false, error: "Yükseltme verisi geçersiz." };
    const upKeys = Object.keys(raw.up);
    for (let i = 0; i < upKeys.length; i++) {
      const k = upKeys[i];
      const v = raw.up[k];
      if (!hasOwn(upgrades, k) || !isFiniteInt(v, 0, upgrades[k].max)) {
        return { ok: false, error: "Geçersiz yükseltme değeri." };
      }
      cleanUp[k] = v;
    }
  }

  function validateAnimal(obj, resKey, def) {
    if (obj === undefined) return { ...def };
    if (!isPlainObject(obj) || typeof obj.own !== "boolean" || !isFiniteNonNeg(obj[resKey]) || !isFiniteNonNeg(obj.last)) {
      return null;
    }
    return { own: obj.own, [resKey]: obj[resKey], last: obj.last };
  }
  const cleanHen = validateAnimal(raw.hen, "eggs", base.hen);
  const cleanCow = validateAnimal(raw.cow, "milk", base.cow);
  const cleanBee = validateAnimal(raw.bee, "honey", base.bee);
  if (!cleanHen || !cleanCow || !cleanBee) return { ok: false, error: "Hayvan verisi geçersiz." };

  const cleanFarmers = [];
  if (raw.farmers !== undefined) {
    if (!Array.isArray(raw.farmers) || raw.farmers.length > 50) {
      return { ok: false, error: "Çiftçi sipariş listesi geçersiz." };
    }
    for (let i = 0; i < raw.farmers.length; i++) {
      const f = raw.farmers[i];
      if (!isPlainObject(f)) return { ok: false, error: "Çiftçi siparişi bozuk." };
      if (!isSafeString(f.n, 60) || !isSafeString(f.e, 16)) {
        return { ok: false, error: "Çiftçi adı veya simgesi güvensiz." };
      }
      const hasCropRef = typeof f.crop === "string" && (hasOwn(tempCrops, f.crop) || hasOwn(tempProd, f.crop));
      if (!hasCropRef) return { ok: false, error: "Çiftçi siparişinde tanımsız ürün referansı var." };
      if (!isFiniteInt(f.q, 1, 100000) || !isFiniteNonNeg(f.pay) || f.pay <= 0 || !isFiniteNonNeg(f.dur) || f.dur <= 0 || !isFiniteNonNeg(f.until)) {
        return { ok: false, error: "Çiftçi siparişi sayısal değerleri geçersiz." };
      }
      if (f.bulk !== undefined && typeof f.bulk !== "boolean") {
        return { ok: false, error: "Çiftçi sipariş türü geçersiz." };
      }
      const item = { n: f.n, e: f.e, crop: f.crop, q: f.q, pay: f.pay, dur: f.dur, until: f.until };
      if (f.bulk) item.bulk = true;
      // KF-04.1: whose request this is. A malformed mark is dropped, never a reason to refuse the farm.
      else if (typeof f.npc === "string" && /^[a-z][a-z0-9]{0,15}$/.test(f.npc)) item.npc = f.npc;
      cleanFarmers.push(item);
    }
  }

  const cleanQuests = [];
  if (raw.quests !== undefined) {
    if (!Array.isArray(raw.quests) || raw.quests.length > 20) {
      return { ok: false, error: "Görev listesi geçersiz." };
    }
    for (let i = 0; i < raw.quests.length; i++) {
      const q = raw.quests[i];
      if (!isPlainObject(q) || !VALID_QUEST_TYPES.has(q.t)) {
        return { ok: false, error: "Görev kaydı geçersiz." };
      }
      if (q.t === "harvest" && (typeof q.k !== "string" || !hasOwn(tempCrops, q.k))) {
        return { ok: false, error: "Görevde tanımsız mahsul referansı var." };
      }
      if (q.t === "collect" && (typeof q.k !== "string" || !VALID_COLLECT_QUEST_KEYS.has(q.k))) {
        return { ok: false, error: "Görevde tanımsız hayvansal ürün referansı var." };
      }
      if (q.t === "craft" && (typeof q.k !== "string" || !hasOwn(tempProd, q.k))) {
        return { ok: false, error: "Görevde tanımsız atölye ürünü referansı var." };
      }
      if (!isFiniteInt(q.n, 1, 1e9) || !isFiniteNonNeg(q.p) || !isFiniteNonNeg(q.r)) {
        return { ok: false, error: "Görev sayıları geçersiz." };
      }
      const qItem = { t: q.t, n: q.n, p: q.p, r: q.r };
      if (q.t === "harvest" || q.t === "collect" || q.t === "craft") qItem.k = q.k;
      cleanQuests.push(qItem);
    }
  }

  const cleanStats = { ...base.stats };
  if (raw.stats !== undefined) {
    if (!isPlainObject(raw.stats)) return { ok: false, error: "İstatistik verisi geçersiz." };
    const stKeys = Object.keys(raw.stats);
    for (let i = 0; i < stKeys.length; i++) {
      const k = stKeys[i];
      const v = raw.stats[k];
      if (!hasOwn(base.stats, k) || !isFiniteNonNeg(v)) {
        return { ok: false, error: "İstatistik değeri geçersiz." };
      }
      cleanStats[k] = v;
    }
  }

  const cleanAch = {};
  if (raw.ach !== undefined) {
    if (!isPlainObject(raw.ach)) return { ok: false, error: "Başarım verisi geçersiz." };
    const aKeys = Object.keys(raw.ach);
    for (let i = 0; i < aKeys.length; i++) {
      const k = aKeys[i];
      const v = raw.ach[k];
      if (!validAchIds.has(k) || !(v === true || isFiniteNonNeg(v))) {
        return { ok: false, error: "Geçersiz başarım kaydı." };
      }
      cleanAch[k] = v;
    }
  }

  const cleanAchTier = { ...base.achTier };
  if (raw.achTier !== undefined) {
    if (!isPlainObject(raw.achTier)) return { ok: false, error: "Kademeli başarım verisi geçersiz." };
    const tKeys = Object.keys(raw.achTier);
    for (let i = 0; i < tKeys.length; i++) {
      const k = tKeys[i];
      const v = raw.achTier[k];
      if (!validTrackKeys.has(k) || !isFiniteInt(v, 0, 10000)) {
        return { ok: false, error: "Geçersiz başarım kademesi." };
      }
      cleanAchTier[k] = v;
    }
  }

  const cleanDaily = { ...base.daily };
  if (raw.daily !== undefined) {
    if (!isPlainObject(raw.daily)) return { ok: false, error: "Günlük bonus verisi geçersiz." };
    if (raw.daily.streak !== undefined) {
      if (!isFiniteInt(raw.daily.streak, 0, 100000)) {
        return { ok: false, error: "Günlük bonus serisi geçersiz." };
      }
      cleanDaily.streak = raw.daily.streak;
    }
    if (raw.daily.lastClaim !== undefined) {
      if (!isFiniteNonNeg(raw.daily.lastClaim)) {
        return { ok: false, error: "Günlük bonus zamanı geçersiz." };
      }
      cleanDaily.lastClaim = raw.daily.lastClaim;
    }
  }

  const cleanHot = [];
  if (raw.hot !== undefined) {
    if (!Array.isArray(raw.hot) || raw.hot.length > 10) {
      return { ok: false, error: "Günün gözdesi verisi geçersiz." };
    }
    for (let i = 0; i < raw.hot.length; i++) {
      if (typeof raw.hot[i] !== "string" || !hasOwn(tempCrops, raw.hot[i])) {
        return { ok: false, error: "Günün gözdesinde tanımsız mahsul var." };
      }
      cleanHot.push(raw.hot[i]);
    }
  }

  let cleanEv = null;
  if (raw.ev !== undefined && raw.ev !== null) {
    if (!isPlainObject(raw.ev) || !VALID_EV_KINDS.has(raw.ev.k) || !isFiniteNonNeg(raw.ev.until)) {
      return { ok: false, error: "Etkinlik verisi geçersiz." };
    }
    cleanEv = { k: raw.ev.k, until: raw.ev.until };
  }

  let cleanCrow = null;
  if (raw.crow !== undefined && raw.crow !== null) {
    if (!isPlainObject(raw.crow) || !isFiniteInt(raw.crow.i, 0, cleanPlots.length - 1) || !isFiniteNonNeg(raw.crow.until)) {
      return { ok: false, error: "Tarla olayı verisi geçersiz." };
    }
    const kind = raw.crow.kind === undefined ? "crow" : raw.crow.kind;
    if (!VALID_CROW_KINDS.has(kind)) return { ok: false, error: "Tarla olayı türü geçersiz." };
    cleanCrow = { i: raw.crow.i, until: raw.crow.until, kind };
  }

  const tabVal = raw.tab === undefined ? "market" : raw.tab;
  const sellModeVal = raw.sellMode === undefined ? "all" : raw.sellMode;
  const toolFilterVal = raw.toolFilter === undefined ? "all" : raw.toolFilter;
  const recFilterVal = raw.recFilter === undefined ? "all" : raw.recFilter;
  const themeVal = raw.theme === undefined ? "auto" : raw.theme;
  if (
    !VALID_TABS.has(tabVal) ||
    !VALID_SELL_MODES.has(sellModeVal) ||
    !VALID_TOOL_FILTERS.has(toolFilterVal) ||
    !VALID_REC_FILTERS.has(recFilterVal) ||
    !VALID_THEMES.has(themeVal)
  ) {
    return { ok: false, error: "Arayüz tercihleri geçersiz." };
  }

  const boolChecks = [["autoOn", true], ["guideDone", false], ["muted", false], ["musicOn", true]];
  const cleanBools = {};
  for (let i = 0; i < boolChecks.length; i++) {
    const [bk, defv] = boolChecks[i];
    if (raw[bk] === undefined) cleanBools[bk] = defv;
    else if (typeof raw[bk] === "boolean") cleanBools[bk] = raw[bk];
    else return { ok: false, error: `Geçersiz ayar değeri (${bk}).` };
  }

  let welcomedVal = false;
  if (raw.welcomed !== undefined) {
    if (typeof raw.welcomed !== "boolean") return { ok: false, error: "Geçersiz ayar değeri (welcomed)." };
    welcomedVal = raw.welcomed;
  } else if (xpVal > 0 || cleanStats.harvested > 0) {
    welcomedVal = true;
  }

  const state = {
    schemaVersion: SAVE_SCHEMA_VERSION,
    coins: coinsVal,
    tool: toolVal,
    plots: cleanPlots,
    gen: cleanGen,
    inv: cleanInv,
    farmers: cleanFarmers,
    next: cleanTs.next,
    xp: xpVal,
    hen: cleanHen,
    cow: cleanCow,
    bee: cleanBee,
    nextEv: cleanTs.nextEv,
    up: cleanUp,
    quests: cleanQuests,
    set: setVal,
    nextBulk: cleanTs.nextBulk,
    prod: cleanProd,
    season: seasonVal,
    seasonUntil: cleanTs.seasonUntil,
    stats: cleanStats,
    ach: cleanAch,
    achTier: cleanAchTier,
    daily: cleanDaily,
    gh: cleanGh,
    hot: cleanHot,
    toolFilter: toolFilterVal,
    recFilter: recFilterVal,
    autoOn: cleanBools.autoOn,
    guideDone: cleanBools.guideDone,
    welcomed: welcomedVal,
    lastAuto: cleanTs.lastAuto,
    sellMode: sellModeVal,
    tab: tabVal,
    muted: cleanBools.muted,
    musicOn: cleanBools.musicOn,
    theme: themeVal,
    lastSeen: cleanTs.lastSeen,
    lastPass: cleanTs.lastPass
  };
  let cleanSteward = null;
  if (raw.steward !== undefined && raw.steward !== null) {
    if (!isPlainObject(raw.steward)) {
      return { ok: false, error: "Kâhya ayar verisi geçersiz." };
    }
    const stKeys = Object.keys(raw.steward);
    for (let i = 0; i < stKeys.length; i++) {
      if (!VALID_STEWARD_KEYS.has(stKeys[i])) {
        return { ok: false, error: "Kâhya ayar verisi geçersiz." };
      }
    }
    const plantCropVal = raw.steward.plantCrop === undefined ? DEFAULT_STEWARD_CONFIG.plantCrop : raw.steward.plantCrop;
    if (typeof plantCropVal !== "string" || (plantCropVal !== "none" && !hasOwn(tempCrops, plantCropVal))) {
      return { ok: false, error: "Kâhya ekim ürünü geçersiz." };
    }
    const minCoinsVal = raw.steward.minCoins === undefined ? DEFAULT_STEWARD_CONFIG.minCoins : raw.steward.minCoins;
    if (!isFiniteInt(minCoinsVal, 0, 1e12)) {
      return { ok: false, error: "Kâhya minimum bakiye değeri geçersiz." };
    }
    const sBools = {};
    for (const bk of ["collectEggs", "collectMilk", "collectHoney", "autoWater"]) {
      if (raw.steward[bk] === undefined) sBools[bk] = DEFAULT_STEWARD_CONFIG[bk];
      else if (typeof raw.steward[bk] === "boolean") sBools[bk] = raw.steward[bk];
      else return { ok: false, error: `Kâhya ayar değeri (${bk}) geçersiz.` };
    }
    cleanSteward = {
      plantCrop: plantCropVal,
      collectEggs: sBools.collectEggs,
      collectMilk: sBools.collectMilk,
      collectHoney: sBools.collectHoney,
      autoWater: sBools.autoWater,
      minCoins: minCoinsVal
    };
    if (hasOwn(raw.steward, "fieldPlan")) {
      const plan = normalizeFieldPlan(raw.steward.fieldPlan, tempCrops);
      if (!plan) return { ok: false, error: "Kâhya tarla planı geçersiz." };
      cleanSteward.fieldPlan = plan;
    }
    if (hasOwn(raw.steward, "plantGreenhouse")) {
      if (typeof raw.steward.plantGreenhouse !== "boolean") return { ok: false, error: "Kâhya sera tercihi geçersiz." };
      cleanSteward.plantGreenhouse = raw.steward.plantGreenhouse;
    }
    if (hasOwn(raw.steward, "plantPaused")) {
      if (typeof raw.steward.plantPaused !== "boolean") return { ok: false, error: "Kâhya ekim tercihi geçersiz." };
      cleanSteward.plantPaused = raw.steward.plantPaused;
    }
  }

  if (cleanEv) state.ev = cleanEv;
  if (cleanCrow) state.crow = cleanCrow;
  if (cleanSteward) state.steward = cleanSteward;
  // KF-04.1: optional. An unusable block is left out and the neighbour starts over.
  const cleanNpcs = normalizeNpcs(raw.npcs);
  if (cleanNpcs) state.npcs = cleanNpcs;

  // Judged only after the whole farm was accepted, and never a reason to refuse it. A refused block
  // is left out of the state, and rngReset says what is known about it.
  const verdict = normalizeRngState(raw.rng);
  if (verdict.status === "ok") state.rng = verdict.rng;
  const rngReset = describeRngReset(raw.rng, verdict);

  return rngReset ? { ok: true, state, migratedFrom, rngReset } : { ok: true, state, migratedFrom };
}

// --- Pure Serialization, UTF-8 Base64 Encoding & Decoding ---

export function serializeSaveState(state) {
  if (state && state.schemaVersion === SAVE_SCHEMA_VERSION) {
    return JSON.stringify(state);
  }
  return JSON.stringify({ ...state, schemaVersion: SAVE_SCHEMA_VERSION });
}

export function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function decodeBase64Utf8(base64Str) {
  const binary = atob(base64Str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

export function encodeSaveCode(state) {
  return encodeBase64Utf8(serializeSaveState(state));
}

export function decodeSaveCode(rawInput) {
  const raw = String(rawInput || "").trim();
  if (!raw) {
    return { ok: false, error: "Önce bir kayıt kodu yapıştır." };
  }
  try {
    const json = raw.startsWith("{") ? raw : decodeBase64Utf8(raw);
    const parsed = JSON.parse(json);
    return { ok: true, parsed };
  } catch {
    return { ok: false, error: "Geçersiz kayıt kodu." };
  }
}

export function parseAndValidateSaveCode(rawInput, catalogs, params) {
  const decoded = decodeSaveCode(rawInput);
  if (!decoded.ok) return decoded;
  const res = validateAndMigrateSave(decoded.parsed, catalogs, params);
  if (!res.ok) {
    return { ok: false, error: `Geçersiz kayıt kodu: ${res.error}` };
  }
  return res;
}
