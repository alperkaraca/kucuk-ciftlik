// Küçük Çiftlik — Pure Connected Economic Action Transitions (KF-02B.2a)
// Zero DOM, window, localStorage, Web Audio, Date.now(), Math.random(), timers, or input mutation.
// NOTE: Staged harvest functions (begin*Harvest / finish*Harvest) are internal implementation
// primitives used by the application orchestrator to preserve baseline quest/luck RNG ordering.
// They are NOT independently callable public agent commands.
import * as rules from "./rules.mjs";

const VALID_SELL_MODES = new Set(["one", "all"]);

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

function isValidRandomSample(roll) {
  return typeof roll === "number" && Number.isFinite(roll) && roll >= 0 && roll < 1;
}

function hasOwn(obj, key) {
  return Boolean(obj && typeof key === "string" && Object.prototype.hasOwnProperty.call(obj, key));
}

function safeStat(state, key) {
  return state && state.stats && Number.isFinite(state.stats[key]) ? state.stats[key] : 0;
}

function safeStock(map, key) {
  return map && Number.isFinite(map[key]) ? map[key] : 0;
}

// --- Staged Harvest Primitives (Internal Implementation Primitives) ---

export function beginFieldHarvest(state, catalogs, params) {
  const { plotIndex, nowMs, doubleRoll } = params || {};
  if (!state || !isValidIndex(plotIndex, state.plots)) {
    return rejectResult("INVALID_PLOT_INDEX", { plotIndex });
  }
  const plot = state.plots[plotIndex];
  if (!plot || !plot.open) {
    return rejectResult("PLOT_LOCKED", { plotIndex });
  }
  if (!plot.crop) {
    return rejectResult("PLOT_EMPTY", { plotIndex });
  }
  const cropKey = plot.crop;
  if (!hasOwn(catalogs && catalogs.crops, cropKey)) {
    return rejectResult("INVALID_CROP", { plotIndex, cropKey });
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP", { plotIndex, cropKey });
  }
  if (rules.cropProgress(plot, nowMs) < 1) {
    return rejectResult("CROP_NOT_RIPE", { plotIndex, cropKey });
  }

  // Capture the original crop value before quest processing can change the catalog.
  const harvestedCropSell = catalogs.crops[cropKey].sell;
  if (!Number.isFinite(harvestedCropSell) || harvestedCropSell <= 0) {
    return rejectResult("INVALID_CROP_VALUE", { plotIndex, cropKey });
  }

  const roll = typeof doubleRoll === "function" ? doubleRoll() : doubleRoll;
  if (!isValidRandomSample(roll)) {
    return rejectResult("INVALID_RANDOM_SAMPLE", { plotIndex, cropKey });
  }

  const doubleChance = rules.doubleHarvestChance(state, catalogs.seasons);
  const doubled = roll < doubleChance;
  const quantity = doubled ? 2 : 1;

  return okResult(
    "HARVEST_FIELD_YIELDED",
    {
      invUpdates: { [cropKey]: safeStock(state.inv, cropKey) + quantity },
      stats: { harvested: safeStat(state, "harvested") + quantity }
    },
    {
      plotIndex,
      cropKey,
      quantity,
      doubled,
      harvestedCropSell,
      isGreenhouse: false,
      questProgress: { type: "harvest", key: cropKey, amount: 1 }
    }
  );
}

export function finishFieldHarvest(state, catalogs, params) {
  const { plotIndex, cropKey, harvestedCropSell, luckRoll } = params || {};
  if (!state || !isValidIndex(plotIndex, state.plots)) {
    return rejectResult("INVALID_PLOT_INDEX", { plotIndex });
  }
  const plot = state.plots[plotIndex];
  if (!plot || !plot.open) {
    return rejectResult("PLOT_LOCKED", { plotIndex });
  }
  if (!hasOwn(catalogs && catalogs.crops, cropKey)) {
    return rejectResult("INVALID_CROP", { plotIndex, cropKey });
  }
  if (plot.crop !== cropKey) {
    return rejectResult("PLOT_CROP_MISMATCH", { plotIndex, cropKey, actualCrop: plot.crop });
  }

  // Internal stage contract: use the value captured by begin*Harvest, not a
  // potentially replaced catalog entry after quest-triggered evolution.
  if (!Number.isFinite(harvestedCropSell) || harvestedCropSell <= 0) {
    return rejectResult("INVALID_CROP_VALUE", { plotIndex, cropKey });
  }
  const roll = typeof luckRoll === "function" ? luckRoll() : luckRoll;
  if (!isValidRandomSample(roll)) {
    return rejectResult("INVALID_RANDOM_SAMPLE", { plotIndex, cropKey });
  }

  const luckLevel = state.up && Number.isFinite(state.up.luck) ? state.up.luck : 0;
  const luckTriggered = roll < 0.05 * luckLevel;
  const luckBonus = luckTriggered ? harvestedCropSell : 0;

  const changes = {
    plot: { index: plotIndex, patch: { crop: null, wet: false } }
  };
  if (luckTriggered) {
    changes.coins = state.coins + luckBonus;
    changes.stats = { earned: safeStat(state, "earned") + luckBonus };
  }

  return okResult(
    "HARVEST_FIELD_COMPLETED",
    changes,
    { plotIndex, cropKey, isGreenhouse: false, luckTriggered, luckBonus }
  );
}

export function beginGreenhouseHarvest(state, catalogs, params) {
  const { plotIndex, nowMs, doubleRoll } = params || {};
  if (!state || !state.gh || !state.gh.own) {
    return rejectResult("GREENHOUSE_NOT_OWNED", { plotIndex });
  }
  if (!isValidIndex(plotIndex, state.gh.plots)) {
    return rejectResult("INVALID_PLOT_INDEX", { plotIndex });
  }
  const plot = state.gh.plots[plotIndex];
  if (!plot || !plot.crop) {
    return rejectResult("PLOT_EMPTY", { plotIndex });
  }
  const cropKey = plot.crop;
  if (!hasOwn(catalogs && catalogs.crops, cropKey)) {
    return rejectResult("INVALID_CROP", { plotIndex, cropKey });
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP", { plotIndex, cropKey });
  }
  if (rules.cropProgress(plot, nowMs) < 1) {
    return rejectResult("CROP_NOT_RIPE", { plotIndex, cropKey });
  }

  // Capture the original crop value before quest processing can change the catalog.
  const harvestedCropSell = catalogs.crops[cropKey].sell;
  if (!Number.isFinite(harvestedCropSell) || harvestedCropSell <= 0) {
    return rejectResult("INVALID_CROP_VALUE", { plotIndex, cropKey });
  }

  const roll = typeof doubleRoll === "function" ? doubleRoll() : doubleRoll;
  if (!isValidRandomSample(roll)) {
    return rejectResult("INVALID_RANDOM_SAMPLE", { plotIndex, cropKey });
  }

  const doubleChance = Math.min(0.95, rules.doubleHarvestChance(state, catalogs.seasons) + 0.25);
  const doubled = roll < doubleChance;
  const quantity = doubled ? 2 : 1;

  return okResult(
    "HARVEST_GREENHOUSE_YIELDED",
    {
      invUpdates: { [cropKey]: safeStock(state.inv, cropKey) + quantity },
      stats: { harvested: safeStat(state, "harvested") + quantity }
    },
    {
      plotIndex,
      cropKey,
      quantity,
      doubled,
      harvestedCropSell,
      isGreenhouse: true,
      questProgress: { type: "harvest", key: cropKey, amount: 1 }
    }
  );
}

export function finishGreenhouseHarvest(state, catalogs, params) {
  const { plotIndex, cropKey, harvestedCropSell, luckRoll } = params || {};
  if (!state || !state.gh || !state.gh.own) {
    return rejectResult("GREENHOUSE_NOT_OWNED", { plotIndex });
  }
  if (!isValidIndex(plotIndex, state.gh.plots)) {
    return rejectResult("INVALID_PLOT_INDEX", { plotIndex });
  }
  const plot = state.gh.plots[plotIndex];
  if (!hasOwn(catalogs && catalogs.crops, cropKey)) {
    return rejectResult("INVALID_CROP", { plotIndex, cropKey });
  }
  if (!plot || plot.crop !== cropKey) {
    return rejectResult("PLOT_CROP_MISMATCH", { plotIndex, cropKey, actualCrop: plot ? plot.crop : null });
  }

  // Internal stage contract: use the value captured by begin*Harvest, not a
  // potentially replaced catalog entry after quest-triggered evolution.
  if (!Number.isFinite(harvestedCropSell) || harvestedCropSell <= 0) {
    return rejectResult("INVALID_CROP_VALUE", { plotIndex, cropKey });
  }
  const roll = typeof luckRoll === "function" ? luckRoll() : luckRoll;
  if (!isValidRandomSample(roll)) {
    return rejectResult("INVALID_RANDOM_SAMPLE", { plotIndex, cropKey });
  }

  const luckLevel = state.up && Number.isFinite(state.up.luck) ? state.up.luck : 0;
  const luckTriggered = roll < 0.05 * luckLevel;
  const luckBonus = luckTriggered ? harvestedCropSell : 0;

  const changes = {
    ghPlot: { index: plotIndex, patch: { crop: null, wet: true } }
  };
  if (luckTriggered) {
    changes.coins = state.coins + luckBonus;
    changes.stats = { earned: safeStat(state, "earned") + luckBonus };
  }

  return okResult(
    "HARVEST_GREENHOUSE_COMPLETED",
    changes,
    { plotIndex, cropKey, isGreenhouse: true, luckTriggered, luckBonus }
  );
}

// --- Market Sales ---

export function sellCropAtMarket(state, catalogs, params) {
  const { cropKey, sellMode } = params || {};
  if (!state || !hasOwn(catalogs && catalogs.crops, cropKey)) {
    return rejectResult("INVALID_CROP", { cropKey });
  }
  const mode = sellMode === undefined ? state.sellMode : sellMode;
  if (!VALID_SELL_MODES.has(mode)) {
    return rejectResult("INVALID_SELL_MODE", { cropKey, sellMode: mode });
  }
  const total = safeStock(state.inv, cropKey);
  if (total <= 0) {
    return rejectResult("NO_STOCK", { cropKey, available: total });
  }

  const quantity = mode === "one" ? 1 : total;
  const unitPrice = rules.cropMarketUnitPrice(
    cropKey,
    state,
    catalogs.crops,
    catalogs.products,
    catalogs.seasons
  );
  const revenue = rules.cropMarketSaleTotal(
    cropKey,
    quantity,
    state,
    catalogs.crops,
    catalogs.products,
    catalogs.seasons
  );
  // XP is evaluated by the application after earn-quest progression.
  const xpFactor = 0.5;

  const stats = { earned: safeStat(state, "earned") + revenue };
  if (revenue > safeStat(state, "maxSale")) {
    stats.maxSale = revenue;
  }

  return okResult(
    "SOLD_CROP_MARKET",
    {
      coins: state.coins + revenue,
      invUpdates: { [cropKey]: total - quantity },
      stats
    },
    { cropKey, quantity, sellMode: mode, unitPrice, revenue, xpFactor }
  );
}

export function sellProductAtMarket(state, catalogs, params) {
  const { productKey, sellMode } = params || {};
  if (!state || !hasOwn(catalogs && catalogs.products, productKey)) {
    return rejectResult("INVALID_PRODUCT", { productKey });
  }
  const mode = sellMode === undefined ? state.sellMode : sellMode;
  if (!VALID_SELL_MODES.has(mode)) {
    return rejectResult("INVALID_SELL_MODE", { productKey, sellMode: mode });
  }
  const total = safeStock(state.prod, productKey);
  if (total <= 0) {
    return rejectResult("NO_STOCK", { productKey, available: total });
  }

  const quantity = mode === "one" ? 1 : total;
  const unitPrice = rules.productMarketUnitPrice(
    productKey,
    state,
    catalogs.crops,
    catalogs.products,
    catalogs.seasons
  );
  const revenue = rules.productMarketSaleTotal(
    productKey,
    quantity,
    state,
    catalogs.crops,
    catalogs.products,
    catalogs.seasons
  );
  const xp = Math.round(revenue * 0.2);

  const stats = { earned: safeStat(state, "earned") + revenue };
  if (revenue > safeStat(state, "maxSale")) {
    stats.maxSale = revenue;
  }

  return okResult(
    "SOLD_PRODUCT_MARKET",
    {
      coins: state.coins + revenue,
      prodUpdates: { [productKey]: total - quantity },
      stats
    },
    { productKey, quantity, sellMode: mode, unitPrice, revenue, xp }
  );
}

// --- Farmer & Bulk-Order Transactions ---

export function fulfillFarmerOrder(state, catalogs, params) {
  const { orderIndex } = params || {};
  if (!state || !isValidIndex(orderIndex, state.farmers)) {
    return rejectResult("INVALID_ORDER_INDEX", { orderIndex });
  }
  const order = state.farmers[orderIndex];
  if (!order || typeof order !== "object") {
    return rejectResult("INVALID_ORDER", { orderIndex });
  }
  const itemKey = order.crop;
  const isProduct = hasOwn(catalogs && catalogs.products, itemKey);
  const isCrop = !isProduct && hasOwn(catalogs && catalogs.crops, itemKey);
  if (!isProduct && !isCrop) {
    return rejectResult("INVALID_ORDER_ITEM", { orderIndex, itemKey });
  }
  if (!Number.isInteger(order.q) || order.q <= 0 || typeof order.pay !== "number" || !Number.isFinite(order.pay) || order.pay <= 0) {
    return rejectResult("INVALID_ORDER", { orderIndex, itemKey });
  }

  const available = isProduct ? safeStock(state.prod, itemKey) : safeStock(state.inv, itemKey);
  if (available < order.q) {
    return rejectResult("INSUFFICIENT_STOCK", {
      orderIndex,
      farmerName: order.n,
      itemKey,
      isProduct,
      required: order.q,
      available
    });
  }

  const payment = rules.farmerOrderPayment(
    order,
    state,
    catalogs.crops,
    catalogs.products,
    catalogs.seasons
  );
  const xpFactor = order.bulk ? 2 : 1;
  // XP is evaluated after deal and earn quests have both progressed.

  const stats = {
    earned: safeStat(state, "earned") + payment,
    deals: safeStat(state, "deals") + 1
  };
  if (payment > safeStat(state, "maxSale")) {
    stats.maxSale = payment;
  }

  const changes = {
    coins: state.coins + payment,
    stats,
    removeFarmerIndex: orderIndex
  };
  if (isProduct) {
    changes.prodUpdates = { [itemKey]: available - order.q };
  } else {
    changes.invUpdates = { [itemKey]: available - order.q };
  }

  return okResult(
    "FULFILLED_FARMER_ORDER",
    changes,
    {
      orderIndex,
      farmerName: order.n,
      itemKey,
      isProduct,
      quantity: order.q,
      bulk: Boolean(order.bulk),
      ...(order.npc && { npc: order.npc }),
      payment,
      xpFactor
    }
  );
}

// --- Workshop Crafting ---

export function craftRecipe(state, catalogs, params) {
  const { recipeIndex, requestedCount = 1 } = params || {};
  if (!state || !catalogs || !Array.isArray(catalogs.recipes) || !isValidIndex(recipeIndex, catalogs.recipes)) {
    return rejectResult("INVALID_RECIPE_INDEX", { recipeIndex });
  }
  if (!Number.isInteger(requestedCount) || requestedCount <= 0) {
    return rejectResult("INVALID_QUANTITY", { recipeIndex, requestedCount });
  }
  const recipe = catalogs.recipes[recipeIndex];
  if (!recipe || typeof recipe !== "object" || !hasOwn(catalogs.products, recipe.k) || !recipe.need || typeof recipe.need !== "object") {
    return rejectResult("INVALID_RECIPE", { recipeIndex });
  }
  const needKeys = Object.keys(recipe.need);
  if (!needKeys.length) {
    return rejectResult("INVALID_RECIPE", { recipeIndex, productKey: recipe.k });
  }
  for (let i = 0; i < needKeys.length; i++) {
    const ingKey = needKeys[i];
    const reqQty = recipe.need[ingKey];
    const validRef = hasOwn(catalogs.products, ingKey) || hasOwn(catalogs.crops, ingKey);
    if (!validRef || !Number.isInteger(reqQty) || reqQty <= 0) {
      return rejectResult("INVALID_RECIPE", { recipeIndex, productKey: recipe.k, ingredientKey: ingKey });
    }
  }

  const maxCraftable = rules.maxCraftableCount(recipe, state, catalogs.products);
  const craftedQuantity = Math.min(requestedCount, maxCraftable);
  if (craftedQuantity <= 0) {
    return rejectResult("INSUFFICIENT_INGREDIENTS", {
      recipeIndex,
      productKey: recipe.k,
      requestedCount,
      maxCraftable
    });
  }

  const invUpdates = {};
  const prodUpdates = {};
  for (let i = 0; i < needKeys.length; i++) {
    const ingKey = needKeys[i];
    const consumed = recipe.need[ingKey] * craftedQuantity;
    if (hasOwn(catalogs.products, ingKey)) {
      prodUpdates[ingKey] = safeStock(state.prod, ingKey) - consumed;
    } else {
      invUpdates[ingKey] = safeStock(state.inv, ingKey) - consumed;
    }
  }
  const baseOut = Object.prototype.hasOwnProperty.call(prodUpdates, recipe.k)
    ? prodUpdates[recipe.k]
    : safeStock(state.prod, recipe.k);
  prodUpdates[recipe.k] = baseOut + craftedQuantity;

  const product = catalogs.products[recipe.k];
  const xp = Math.round(product.v * 0.15 * craftedQuantity);

  const changes = {
    prodUpdates,
    stats: { crafted: safeStat(state, "crafted") + craftedQuantity }
  };
  if (Object.keys(invUpdates).length > 0) {
    changes.invUpdates = invUpdates;
  }

  return okResult(
    "CRAFTED_RECIPE",
    changes,
    {
      recipeIndex,
      productKey: recipe.k,
      requestedCount,
      craftedQuantity,
      maxCraftable,
      xp
    }
  );
}
