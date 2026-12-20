// Küçük Çiftlik — Pure Environmental World Simulation Transitions (KF-02C.1)
// Zero DOM, window, localStorage, Web Audio, Date.now(), Math.random(), timers, or input mutation.
import * as rules from "./rules.mjs";

export const SEASON_DURATION_MS = 180_000;
export const OFFLINE_MIN_AWAY_MS = 30_000;
export const PASSIVE_TICK_MS = 10_000;
export const ONLINE_MAX_PASSIVE_TICKS = 360;
export const OFFLINE_MAX_PASSIVE_TICKS = 8640;

export const EVENT_MIN_INTERVAL_MS = 40_000;
export const EVENT_RANDOM_SPAN_MS = 40_000;
export const RAIN_DURATION_MS = 15_000;
export const FAIR_DURATION_MS = 30_000;
export const BUTTERFLY_DURATION_MS = 10_000;
export const MOLE_DURATION_MS = 9_000;
export const CROW_DURATION_MS = 9_000;
export const BUTTERFLY_BOOST_MS = 30_000;
export const CRITTER_XP = Object.freeze({ butterfly: 25, mole: 20, crow: 15 });

export const ANIMAL_PRODUCTION_SPECS = Object.freeze([
  Object.freeze({ key: "hen", stockKey: "eggs", baseStepMs: 20_000 }),
  Object.freeze({ key: "cow", stockKey: "milk", baseStepMs: 30_000 }),
  Object.freeze({ key: "bee", stockKey: "honey", baseStepMs: 35_000 })
]);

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

function safeStat(state, key) {
  return state && state.stats && Number.isFinite(state.stats[key]) ? state.stats[key] : 0;
}

// --- Hot Crops Selection ---

export function rollHotCrops(state, catalogs, params) {
  const { rng, maxCount = 2 } = params || {};
  if (!state || !catalogs || !catalogs.crops) {
    return rejectResult("INVALID_CATALOGS");
  }
  if (typeof rng !== "function") {
    return rejectResult("INVALID_RNG");
  }
  if (!Number.isInteger(maxCount) || maxCount < 0) {
    return rejectResult("INVALID_MAX_COUNT", { maxCount });
  }

  const level = rules.playerLevel(state.xp || 0);
  const pool = Object.keys(catalogs.crops).filter(
    k => rules.cropLevelRequirement(k, catalogs.crops) <= level
  );
  const pick = [];
  while (pick.length < maxCount && pool.length > 0) {
    const roll = drawRandom(rng);
    if (Number.isNaN(roll)) {
      return rejectResult("INVALID_RANDOM_SAMPLE");
    }
    const idx = Math.floor(roll * pool.length);
    pick.push(pool.splice(idx, 1)[0]);
  }

  return okResult("HOT_CROPS_ROLLED", { hot: pick }, { hot: pick, level });
}

// --- Season Cycle ---

export function advanceSeasonIfDue(state, catalogs, params) {
  const { nowMs, rng, seasonDurationMs = SEASON_DURATION_MS } = params || {};
  if (!state || !catalogs || !catalogs.crops || !Array.isArray(catalogs.seasons) || !catalogs.seasons.length) {
    return rejectResult("INVALID_CATALOGS");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }
  if (typeof rng !== "function") {
    return rejectResult("INVALID_RNG");
  }

  if (nowMs < state.seasonUntil) {
    return okResult("SEASON_UNCHANGED", null, {
      advanced: false,
      season: state.season,
      seasonUntil: state.seasonUntil
    });
  }

  // Preserves baseline single-season advancement even on delayed ticks.
  const previousSeason = state.season;
  const nextSeason = (state.season + 1) % catalogs.seasons.length;
  const nextSeasonUntil = nowMs + seasonDurationMs;
  const hotRes = rollHotCrops(state, catalogs, { rng });
  if (!hotRes.ok) return hotRes;

  return okResult(
    "SEASON_ADVANCED",
    {
      season: nextSeason,
      seasonUntil: nextSeasonUntil,
      hot: hotRes.data.hot
    },
    {
      advanced: true,
      previousSeason,
      season: nextSeason,
      seasonKey: rules.currentSeasonKey(nextSeason, catalogs.seasons),
      seasonUntil: nextSeasonUntil,
      hot: hotRes.data.hot
    }
  );
}

// --- Periodic Animal Production (Online) ---

export function produceAnimalsOnline(state, params) {
  const { nowMs } = params || {};
  if (!state) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const careLevel = state.up && Number.isFinite(state.up.care) ? state.up.care : 0;
  const careMult = 1 - 0.12 * careLevel;
  const cap = rules.animalCapacity(state);

  const animalUpdates = {};
  const produced = { hen: 0, cow: 0, bee: 0 };
  let changed = false;

  for (let i = 0; i < ANIMAL_PRODUCTION_SPECS.length; i++) {
    const spec = ANIMAL_PRODUCTION_SPECS[i];
    const animal = state[spec.key];
    if (!animal || !animal.own) continue;

    const stock = animal[spec.stockKey] || 0;
    const step = spec.baseStepMs * careMult;

    if (stock >= cap) {
      // Online behavior preserves resetting last = nowMs when already at capacity.
      if (animal.last !== nowMs) {
        animalUpdates[spec.key] = { last: nowMs };
        changed = true;
      }
    } else if (nowMs - animal.last >= step) {
      const add = Math.min(cap - stock, Math.floor((nowMs - animal.last) / step));
      const nextStock = stock + add;
      const nextLast = nextStock >= cap ? nowMs : animal.last + add * step;
      animalUpdates[spec.key] = { [spec.stockKey]: nextStock, last: nextLast };
      produced[spec.key] = add;
      changed = true;
    }
  }

  if (!changed) {
    return okResult("ANIMALS_UNCHANGED", null, { produced, cap });
  }
  return okResult("ANIMALS_UPDATED", { animalUpdates }, { produced, cap });
}

// --- World Event & Critter Lifecycle ---

// Reward for clicking the critter; the caller removes it from the field first, then applies this.
// `now` and `rng` are called only by the kind that needs them. Their values are not validated:
// an out-of-range sample gives the same partial result as before the move (KF-03C.1).
export function claimCritter(state, catalogs, params) {
  const { kind, now, rng } = params || {};
  if (!state) {
    return rejectResult("INVALID_STATE");
  }
  if (kind === "butterfly") {
    return okResult(
      "BUTTERFLY_CLAIMED",
      { ev: { k: "butterfly", until: now() + BUTTERFLY_BOOST_MS } },
      { kind, xp: CRITTER_XP.butterfly }
    );
  }
  if (kind === "mole") {
    const crops = catalogs.crops;
    const level = rules.playerLevel(state.xp);
    const unlocked = Object.keys(crops).filter(key => rules.cropLevelRequirement(key, crops) <= level);
    const cropKey = unlocked[unlocked.length - 1] || "wheat";
    const quantity = 2 + Math.floor(rng() * 3);
    return okResult(
      "MOLE_CLAIMED",
      { invUpdates: { [cropKey]: (state.inv[cropKey] || 0) + quantity } },
      { kind, xp: CRITTER_XP.mole, cropKey, quantity }
    );
  }
  return okResult(
    "CROW_CLAIMED",
    { stats: { crows: state.stats.crows + 1 } },
    { kind: "crow", xp: CRITTER_XP.crow }
  );
}

export function resolveExpiredCrow(state, params) {
  const { nowMs } = params || {};
  if (!state) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const crow = state.crow;
  if (!crow || nowMs < crow.until) {
    return okResult("NO_CROW_EXPIRED", null, {
      expired: false,
      ateCrop: false,
      plotIndex: null,
      kind: null
    });
  }

  const kind = crow.kind || "crow";
  const changes = { clearCrow: true };
  let ateCrop = false;
  let eatenPlotIndex = null;

  if (!crow.kind || crow.kind === "crow") {
    const plot = Array.isArray(state.plots) ? state.plots[crow.i] : null;
    if (plot && plot.crop) {
      changes.plot = { index: crow.i, patch: { crop: null, wet: false } };
      ateCrop = true;
      eatenPlotIndex = crow.i;
    }
  }

  return okResult("CROW_EXPIRED", changes, {
    expired: true,
    ateCrop,
    plotIndex: eatenPlotIndex,
    kind
  });
}

export function resolveExpiredEvent(state, params) {
  const { nowMs } = params || {};
  if (!state) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  if (!state.ev || nowMs < state.ev.until) {
    return okResult("NO_EVENT_EXPIRED", null, { expired: false, kind: null });
  }

  return okResult("EVENT_EXPIRED", { clearEv: true }, {
    expired: true,
    kind: state.ev.k
  });
}

export function spawnWorldEventIfDue(state, params) {
  const { nowMs, rng } = params || {};
  if (!state || !Array.isArray(state.plots)) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }
  if (typeof rng !== "function") {
    return rejectResult("INVALID_RNG");
  }

  if (nowMs < state.nextEv) {
    return okResult("EVENT_NOT_DUE", null, {
      due: false,
      spawned: false,
      eventKind: null,
      targetPlotIndex: null,
      wateredCount: 0,
      nextEv: state.nextEv
    });
  }

  // Baseline always consumes 1 RNG sample to schedule nextEv, even when ev/crow blocks spawning.
  const delayRoll = drawRandom(rng);
  if (Number.isNaN(delayRoll)) {
    return rejectResult("INVALID_RANDOM_SAMPLE");
  }
  const nextEv = nowMs + EVENT_MIN_INTERVAL_MS + delayRoll * EVENT_RANDOM_SPAN_MS;
  const changes = { nextEv };

  if (state.ev || state.crow) {
    return okResult("EVENT_BLOCKED_BY_ACTIVE", changes, {
      due: true,
      spawned: false,
      blockedByActive: true,
      eventKind: null,
      targetPlotIndex: null,
      wateredCount: 0,
      nextEv
    });
  }

  // Baseline consumes 2nd RNG sample for event type selection, even if no eligible plots exist.
  const typeRoll = drawRandom(rng);
  if (Number.isNaN(typeRoll)) {
    return rejectResult("INVALID_RANDOM_SAMPLE");
  }

  const openIdx = [];
  const growIdx = [];
  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (p && p.open) {
      openIdx.push(i);
      if (p.crop) growIdx.push(i);
    }
  }

  let spawned = false;
  let eventKind = null;
  let targetPlotIndex = null;
  let wateredCount = 0;

  if (typeRoll < 0.28) {
    changes.ev = { k: "rain", until: nowMs + RAIN_DURATION_MS };
    const plotPatches = [];
    for (let i = 0; i < state.plots.length; i++) {
      const p = state.plots[i];
      if (p && p.crop && !p.wet) {
        const nextAt = p.at - (p.dur - (nowMs - p.at)) * 0.3;
        plotPatches.push({ index: i, patch: { at: nextAt, wet: true } });
      }
    }
    if (plotPatches.length > 0) changes.plotPatches = plotPatches;
    spawned = true;
    eventKind = "rain";
    wateredCount = plotPatches.length;
  } else if (typeRoll < 0.52) {
    changes.ev = { k: "fair", until: nowMs + FAIR_DURATION_MS };
    spawned = true;
    eventKind = "fair";
  } else if (typeRoll < 0.7 && openIdx.length > 0) {
    const pickRoll = drawRandom(rng);
    if (Number.isNaN(pickRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
    targetPlotIndex = openIdx[Math.floor(pickRoll * openIdx.length)];
    changes.crow = { i: targetPlotIndex, until: nowMs + BUTTERFLY_DURATION_MS, kind: "butterfly" };
    spawned = true;
    eventKind = "butterfly";
  } else if (typeRoll < 0.85 && openIdx.length > 0) {
    const pickRoll = drawRandom(rng);
    if (Number.isNaN(pickRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
    targetPlotIndex = openIdx[Math.floor(pickRoll * openIdx.length)];
    changes.crow = { i: targetPlotIndex, until: nowMs + MOLE_DURATION_MS, kind: "mole" };
    spawned = true;
    eventKind = "mole";
  } else if (growIdx.length > 0) {
    const pickRoll = drawRandom(rng);
    if (Number.isNaN(pickRoll)) return rejectResult("INVALID_RANDOM_SAMPLE");
    targetPlotIndex = growIdx[Math.floor(pickRoll * growIdx.length)];
    changes.crow = { i: targetPlotIndex, until: nowMs + CROW_DURATION_MS, kind: "crow" };
    spawned = true;
    eventKind = "crow";
  }

  return okResult(
    spawned ? "EVENT_SPAWNED" : "EVENT_NO_ELIGIBLE_TARGET",
    changes,
    {
      due: true,
      spawned,
      blockedByActive: false,
      eventKind,
      targetPlotIndex,
      wateredCount,
      nextEv
    }
  );
}

// --- Cooperative Passive Income (Online) ---

export function collectOnlinePassiveIncome(state, params) {
  const { nowMs } = params || {};
  if (!state) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const fundLevel = state.up && Number.isFinite(state.up.fund) ? state.up.fund : 0;
  if (!fundLevel || nowMs - (state.lastPass || 0) < PASSIVE_TICK_MS) {
    return okResult("NO_PASSIVE_INCOME", null, { ticks: 0, gain: 0 });
  }

  const ticks = Math.min(
    ONLINE_MAX_PASSIVE_TICKS,
    Math.floor((nowMs - (state.lastPass || nowMs)) / PASSIVE_TICK_MS)
  );
  if (ticks <= 0) {
    return okResult("NO_PASSIVE_INCOME", null, { ticks: 0, gain: 0 });
  }

  const level = rules.playerLevel(state.xp || 0);
  const gain = Math.round(8 * fundLevel * (1 + level / 3) * rules.incomeMultiplier(state)) * ticks;

  return okResult(
    "PASSIVE_INCOME_COLLECTED",
    {
      coins: state.coins + gain,
      stats: { earned: safeStat(state, "earned") + gain },
      lastPass: nowMs
    },
    { ticks, gain, lastPass: nowMs }
  );
}

// --- Offline Catch-Up Progression ---

export function processOfflineProgress(state, params) {
  const { nowMs } = params || {};
  if (!state || !Array.isArray(state.plots)) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const away = nowMs - (state.lastSeen || nowMs);
  if (away < OFFLINE_MIN_AWAY_MS) {
    return okResult("OFFLINE_BELOW_THRESHOLD", null, {
      applied: false,
      away,
      mins: 0,
      readyCrops: 0,
      animals: { hen: 0, cow: 0, bee: 0 },
      passiveTicks: 0,
      passiveGain: 0
    });
  }

  const mins = Math.floor(away / 60_000);
  let readyCrops = 0;
  for (let i = 0; i < state.plots.length; i++) {
    const p = state.plots[i];
    if (p && p.open && p.crop && rules.cropProgress(p, nowMs) >= 1) {
      readyCrops += 1;
    }
  }

  const careLevel = state.up && Number.isFinite(state.up.care) ? state.up.care : 0;
  const careMult = 1 - 0.12 * careLevel;
  const cap = rules.animalCapacity(state);

  const animalUpdates = {};
  const animals = { hen: 0, cow: 0, bee: 0 };

  for (let i = 0; i < ANIMAL_PRODUCTION_SPECS.length; i++) {
    const spec = ANIMAL_PRODUCTION_SPECS[i];
    const animal = state[spec.key];
    // Offline behavior preserves leaving last untouched when already at or above cap.
    if (!animal || !animal.own || (animal[spec.stockKey] || 0) >= cap) continue;

    const stock = animal[spec.stockKey] || 0;
    const step = spec.baseStepMs * careMult;
    const elapsed = Math.max(0, nowMs - animal.last);
    const add = Math.min(cap - stock, Math.floor(elapsed / step));
    if (add > 0) {
      const nextStock = stock + add;
      const nextLast = nextStock >= cap ? nowMs : animal.last + add * step;
      animalUpdates[spec.key] = { [spec.stockKey]: nextStock, last: nextLast };
      animals[spec.key] = add;
    }
  }

  const changes = { lastSeen: nowMs };
  if (Object.keys(animalUpdates).length > 0) {
    changes.animalUpdates = animalUpdates;
  }

  let passiveTicks = 0;
  let passiveGain = 0;
  const fundLevel = state.up && Number.isFinite(state.up.fund) ? state.up.fund : 0;
  if (fundLevel) {
    const elapsed = Math.max(0, nowMs - (state.lastPass || nowMs));
    passiveTicks = Math.min(OFFLINE_MAX_PASSIVE_TICKS, Math.floor(elapsed / PASSIVE_TICK_MS));
    if (passiveTicks > 0) {
      const level = rules.playerLevel(state.xp || 0);
      passiveGain = Math.round(8 * fundLevel * (1 + level / 3) * rules.incomeMultiplier(state)) * passiveTicks;
      changes.coins = state.coins + passiveGain;
      changes.stats = { earned: safeStat(state, "earned") + passiveGain };
      changes.lastPass = nowMs;
    }
  }

  return okResult("OFFLINE_PROCESSED", changes, {
    applied: true,
    away,
    mins,
    readyCrops,
    animals,
    passiveTicks,
    passiveGain
  });
}
