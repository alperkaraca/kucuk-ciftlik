// Küçük Çiftlik — Pure Basic Action Transitions (KF-02B.1)
// Zero DOM, window, localStorage, Web Audio, Date.now(), Math.random(), timers, or input mutation.
import * as rules from "./rules.mjs";

export const GREENHOUSE_COST = 1500;

// A broke player with nothing growing gets just enough for a first seed.
export const SEED_TIP = Object.freeze({ below: 5, coins: 10 });

export const ANIMAL_CONFIG = Object.freeze({
  hen: Object.freeze({ cost: 150, stockKey: "eggs", prodKey: "egg" }),
  cow: Object.freeze({ cost: 400, stockKey: "milk", prodKey: "milk" }),
  bee: Object.freeze({ cost: 650, stockKey: "honey", prodKey: "honey" })
});

function okResult(code, changes, data) {
  return { ok: true, code, changes, data };
}

function rejectResult(code, data = {}) {
  return { ok: false, code, changes: null, data };
}

function isValidIndex(index, list) {
  return Array.isArray(list) && Number.isInteger(index) && index >= 0 && index < list.length;
}

function isValidTimestamp(nowMs) {
  return typeof nowMs === "number" && Number.isFinite(nowMs);
}

function getCrop(crops, cropKey) {
  if (!crops || typeof cropKey !== "string" || cropKey === "water") return null;
  return Object.prototype.hasOwnProperty.call(crops, cropKey) ? crops[cropKey] : null;
}

export function plantFieldPlot(state, catalogs, params) {
  const { plotIndex, cropKey, nowMs, irrigationRoll } = params || {};
  if (!state || !isValidIndex(plotIndex, state.plots)) {
    return rejectResult("INVALID_PLOT_INDEX", { plotIndex });
  }
  const plot = state.plots[plotIndex];
  if (!plot.open) {
    return rejectResult("PLOT_LOCKED", { plotIndex });
  }
  if (plot.crop) {
    return rejectResult("PLOT_OCCUPIED", { plotIndex, cropKey: plot.crop });
  }
  const crop = getCrop(catalogs && catalogs.crops, cropKey);
  if (!crop) {
    return rejectResult("INVALID_CROP", { plotIndex, cropKey });
  }
  if (state.coins < crop.cost) {
    return rejectResult("INSUFFICIENT_COINS", {
      plotIndex,
      cropKey,
      cost: crop.cost,
      coins: state.coins
    });
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP", { plotIndex, cropKey });
  }

  // Consume irrigation roll only after full eligibility is confirmed (even when irrig === 0).
  const roll = typeof irrigationRoll === "function" ? irrigationRoll() : irrigationRoll;
  if (typeof roll !== "number" || !Number.isFinite(roll) || roll < 0 || roll >= 1) {
    return rejectResult("INVALID_RANDOM_SAMPLE", { plotIndex, cropKey });
  }

  const irrigLevel = state.up && Number.isFinite(state.up.irrig) ? state.up.irrig : 0;
  const wet = roll < 0.25 * irrigLevel;
  const speed = rules.cropGrowSpeedMultiplier(
    cropKey,
    state,
    catalogs.crops,
    catalogs.seasons,
    false
  );
  const dur = crop.t * 1000 * speed * (wet ? 0.7 : 1);

  return okResult(
    "PLANTED_FIELD",
    {
      coins: state.coins - crop.cost,
      plot: {
        index: plotIndex,
        patch: { crop: cropKey, at: nowMs, dur, wet }
      }
    },
    { plotIndex, cropKey, cost: crop.cost, at: nowMs, dur, wet }
  );
}

export function plantGreenhousePlot(state, catalogs, params) {
  const { plotIndex, cropKey, nowMs } = params || {};
  if (!state || !state.gh || !state.gh.own) {
    return rejectResult("GREENHOUSE_NOT_OWNED", { plotIndex });
  }
  if (!isValidIndex(plotIndex, state.gh.plots)) {
    return rejectResult("INVALID_PLOT_INDEX", { plotIndex });
  }
  const plot = state.gh.plots[plotIndex];
  if (plot.crop) {
    return rejectResult("PLOT_OCCUPIED", { plotIndex, cropKey: plot.crop });
  }
  const crop = getCrop(catalogs && catalogs.crops, cropKey);
  if (!crop) {
    return rejectResult("INVALID_CROP", { plotIndex, cropKey });
  }
  if (state.coins < crop.cost) {
    return rejectResult("INSUFFICIENT_COINS", {
      plotIndex,
      cropKey,
      cost: crop.cost,
      coins: state.coins
    });
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP", { plotIndex, cropKey });
  }

  const speed = rules.cropGrowSpeedMultiplier(
    cropKey,
    state,
    catalogs.crops,
    catalogs.seasons,
    true
  );
  const dur = crop.t * 1000 * speed;

  return okResult(
    "PLANTED_GREENHOUSE",
    {
      coins: state.coins - crop.cost,
      ghPlot: {
        index: plotIndex,
        patch: { crop: cropKey, at: nowMs, dur, wet: true }
      }
    },
    { plotIndex, cropKey, cost: crop.cost, at: nowMs, dur, wet: true }
  );
}

export function waterFieldPlot(state, params) {
  const { plotIndex, nowMs } = params || {};
  if (!state || !isValidIndex(plotIndex, state.plots)) {
    return rejectResult("INVALID_PLOT_INDEX", { plotIndex });
  }
  const plot = state.plots[plotIndex];
  if (!plot.open) {
    return rejectResult("PLOT_LOCKED", { plotIndex });
  }
  if (!plot.crop) {
    return rejectResult("PLOT_EMPTY", { plotIndex });
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP", { plotIndex, cropKey: plot.crop });
  }
  if (rules.cropProgress(plot, nowMs) >= 1) {
    return rejectResult("CROP_ALREADY_RIPE", { plotIndex, cropKey: plot.crop });
  }
  if (plot.wet) {
    return rejectResult("ALREADY_WET", { plotIndex, cropKey: plot.crop });
  }

  const remainingMs = plot.dur - (nowMs - plot.at);
  const reductionMs = remainingMs * 0.3;
  const nextAt = plot.at - reductionMs;

  return okResult(
    "WATERED_FIELD",
    {
      plot: {
        index: plotIndex,
        patch: { at: nextAt, wet: true }
      }
    },
    { plotIndex, cropKey: plot.crop, previousAt: plot.at, nextAt, reductionMs }
  );
}

export function claimSeedTip(state) {
  if (!state || !Array.isArray(state.plots)) {
    return rejectResult("INVALID_STATE");
  }
  if (!(state.coins < SEED_TIP.below) || state.plots.some(plot => plot.crop)) {
    return rejectResult("TIP_NOT_DUE", { coins: state.coins });
  }
  return okResult("SEED_TIP", { coins: state.coins + SEED_TIP.coins }, { coins: SEED_TIP.coins });
}

export function unlockFieldPlot(state, params) {
  const { plotIndex } = params || {};
  if (!state || !isValidIndex(plotIndex, state.plots)) {
    return rejectResult("INVALID_PLOT_INDEX", { plotIndex });
  }
  const plot = state.plots[plotIndex];
  if (plot.open) {
    return rejectResult("PLOT_ALREADY_OPEN", { plotIndex });
  }
  const nextLockedIndex = state.plots.findIndex(q => !q.open);
  if (plotIndex !== nextLockedIndex) {
    return rejectResult("OUT_OF_ORDER_UNLOCK", { plotIndex, nextLockedIndex });
  }
  const cost = rules.plotUnlockCost(plotIndex, state.set);
  if (state.coins < cost) {
    return rejectResult("INSUFFICIENT_COINS", { plotIndex, cost, coins: state.coins });
  }

  return okResult(
    "UNLOCKED_PLOT",
    {
      coins: state.coins - cost,
      plot: {
        index: plotIndex,
        patch: { open: true }
      }
    },
    { plotIndex, cost }
  );
}

export function buyGreenhouse(state) {
  if (!state || !state.gh) {
    return rejectResult("INVALID_STATE");
  }
  if (state.gh.own) {
    return rejectResult("ALREADY_OWNED", { cost: GREENHOUSE_COST });
  }
  if (state.coins < GREENHOUSE_COST) {
    return rejectResult("INSUFFICIENT_COINS", {
      cost: GREENHOUSE_COST,
      coins: state.coins
    });
  }

  return okResult(
    "PURCHASED_GREENHOUSE",
    {
      coins: state.coins - GREENHOUSE_COST,
      ghOwn: true
    },
    { cost: GREENHOUSE_COST }
  );
}

export function buyAnimal(state, params) {
  const { animalKey, nowMs } = params || {};
  const cfg =
    typeof animalKey === "string" && Object.prototype.hasOwnProperty.call(ANIMAL_CONFIG, animalKey)
      ? ANIMAL_CONFIG[animalKey]
      : null;
  if (!cfg || !state || !state[animalKey]) {
    return rejectResult("INVALID_ANIMAL", { animalKey });
  }
  if (state[animalKey].own) {
    return rejectResult("ALREADY_OWNED", { animalKey, cost: cfg.cost });
  }
  if (state.coins < cfg.cost) {
    return rejectResult("INSUFFICIENT_COINS", {
      animalKey,
      cost: cfg.cost,
      coins: state.coins
    });
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP", { animalKey });
  }

  return okResult(
    "PURCHASED_ANIMAL",
    {
      coins: state.coins - cfg.cost,
      animal: {
        key: animalKey,
        patch: { own: true, last: nowMs }
      }
    },
    { animalKey, cost: cfg.cost, last: nowMs }
  );
}

export function collectAnimal(state, params) {
  const { animalKey, nowMs } = params || {};
  const cfg =
    typeof animalKey === "string" && Object.prototype.hasOwnProperty.call(ANIMAL_CONFIG, animalKey)
      ? ANIMAL_CONFIG[animalKey]
      : null;
  if (!cfg || !state || !state[animalKey]) {
    return rejectResult("INVALID_ANIMAL", { animalKey });
  }
  const animal = state[animalKey];
  if (!animal.own) {
    return rejectResult("ANIMAL_NOT_OWNED", { animalKey, productKey: cfg.prodKey });
  }
  const quantity = animal[cfg.stockKey] || 0;
  if (quantity <= 0) {
    return rejectResult("NOTHING_TO_COLLECT", {
      animalKey,
      productKey: cfg.prodKey,
      quantity: 0
    });
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP", { animalKey, productKey: cfg.prodKey });
  }

  const currentProd = state.prod && Number.isFinite(state.prod[cfg.prodKey]) ? state.prod[cfg.prodKey] : 0;

  return okResult(
    "COLLECTED_ANIMAL",
    {
      prod: { key: cfg.prodKey, value: currentProd + quantity },
      animal: {
        key: animalKey,
        patch: { [cfg.stockKey]: 0, last: nowMs }
      }
    },
    { animalKey, productKey: cfg.prodKey, quantity, last: nowMs }
  );
}

export function buyUpgrade(state, catalogs, params) {
  const { upgradeKey } = params || {};
  const upgrades = catalogs && catalogs.upgrades;
  const upDef =
    upgrades &&
    typeof upgradeKey === "string" &&
    Object.prototype.hasOwnProperty.call(upgrades, upgradeKey)
      ? upgrades[upgradeKey]
      : null;
  if (!state || !upDef) {
    return rejectResult("INVALID_UPGRADE", { upgradeKey });
  }

  const requiredLevel = upDef.lv || 1;
  const currentPlayerLevel = rules.playerLevel(state.xp || 0);
  if (currentPlayerLevel < requiredLevel) {
    return rejectResult("UPGRADE_LOCKED", {
      upgradeKey,
      requiredLevel,
      playerLevel: currentPlayerLevel
    });
  }

  const currentLevel = state.up && Number.isFinite(state.up[upgradeKey]) ? state.up[upgradeKey] : 0;
  if (currentLevel >= upDef.max) {
    return rejectResult("MAX_LEVEL_REACHED", {
      upgradeKey,
      level: currentLevel,
      max: upDef.max
    });
  }

  const cost = rules.upgradeCost(upgradeKey, currentLevel, upgrades);
  if (state.coins < cost) {
    return rejectResult("INSUFFICIENT_COINS", {
      upgradeKey,
      cost,
      coins: state.coins,
      level: currentLevel
    });
  }

  return okResult(
    "PURCHASED_UPGRADE",
    {
      coins: state.coins - cost,
      upgrade: { key: upgradeKey, level: currentLevel + 1 }
    },
    {
      upgradeKey,
      previousLevel: currentLevel,
      level: currentLevel + 1,
      cost
    }
  );
}
