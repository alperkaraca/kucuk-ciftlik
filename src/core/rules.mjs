// Küçük Çiftlik — Pure Domain Rules (KF-02A)
// Zero DOM, window, localStorage, Web Audio, Date.now(), Math.random(), or state mutation.

const DEFAULT_SEASON_KEYS = Object.freeze(["spring", "summer", "autumn", "winter"]);

export function currentSeasonKey(seasonIndex, seasons) {
  const list = seasons && seasons.length ? seasons : DEFAULT_SEASON_KEYS;
  const item = list[seasonIndex % list.length];
  return typeof item === "string" ? item : item.k;
}

// --- Progression & Land Calculations ---

export function levelThreshold(level) {
  return Math.round(50 * Math.pow(level - 1, 2.5) * (level > 6 ? 1 + (level - 6) * 1.5 : 1));
}

export function playerLevel(xp) {
  if (typeof xp !== "number" || !Number.isFinite(xp) || xp < levelThreshold(2)) return 1;
  let lo = 1;
  let hi = 2;
  while (xp >= levelThreshold(hi)) {
    lo = hi;
    hi *= 2;
  }
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (xp >= levelThreshold(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function cropLevelRequirement(cropKey, crops) {
  return crops && crops[cropKey] ? (crops[cropKey].lv || 1) : 1;
}

export function plotCountForSet(setIndex) {
  return 16 + 4 * Math.min(setIndex, 5);
}

export function startingOpenPlots(setIndex) {
  return 4 + setIndex;
}

export function plotUnlockCost(plotIndex, setIndex) {
  return Math.round(
    40 * Math.pow(1.5, Math.max(0, plotIndex - startingOpenPlots(setIndex))) * (1 + 0.5 * setIndex)
  );
}

export function upgradeCost(upgradeKey, currentLevel, upgradesCatalog) {
  const levelVal = Number.isFinite(currentLevel) ? currentLevel : 0;
  return Math.round(upgradesCatalog[upgradeKey].base * Math.pow(2.2, levelVal));
}

export function landSetPrice(setIndex) {
  return Math.round(2500 * Math.pow(1 + setIndex, 1.5));
}

// --- Economy & Pricing ---

export function achievementCount(state) {
  return (
    Object.keys(state.ach || {}).length +
    Object.values(state.achTier || {}).reduce((a, b) => a + b, 0)
  );
}

export function achievementMultiplier(state) {
  return 1 + 0.02 * achievementCount(state);
}

export function incomeMultiplier(state) {
  const genCount = Array.isArray(state.gen) ? state.gen.length : 0;
  return (1 + 0.25 * state.set + 0.03 * genCount) * achievementMultiplier(state);
}

export function itemBaseValue(itemKey, crops, products) {
  return crops && crops[itemKey] ? crops[itemKey].sell : products[itemKey].v;
}

export function saleMultiplier(state) {
  return (state.ev && state.ev.k === "fair" ? 1.3 : 1) * (1 + 0.08 * state.up.price) * incomeMultiplier(state);
}

export function productCraftMultiplier(state) {
  return 1 + 0.1 * state.up.craft;
}

export function seasonPriceMultiplier(itemKey, state, crops, products, seasons) {
  const sk = currentSeasonKey(state.season, seasons);
  let m = 1;
  if (products && products[itemKey] && sk === "winter") m *= 1.25;
  if (crops && crops[itemKey]) {
    if (sk === "summer" && crops[itemKey].sea === "summer") m *= 1.15;
    if (sk === "autumn" && crops[itemKey].sea === "autumn") m *= 1.2;
  }
  if (state.hot && state.hot.includes(itemKey)) m *= 1.5;
  return m;
}

export function farmerOrderPayment(order, state, crops, products, seasons) {
  return Math.round(
    order.pay * saleMultiplier(state) * seasonPriceMultiplier(order.crop, state, crops, products, seasons)
  );
}

export function cropMarketUnitPrice(cropKey, state, crops, products, seasons) {
  return Math.round(
    crops[cropKey].sell *
      (0.7 + 0.08 * state.up.stand) *
      saleMultiplier(state) *
      seasonPriceMultiplier(cropKey, state, crops, products, seasons)
  );
}

export function cropMarketSaleTotal(cropKey, quantity, state, crops, products, seasons) {
  return cropMarketUnitPrice(cropKey, state, crops, products, seasons) * quantity;
}

export function productMarketUnitPrice(productKey, state, crops, products, seasons) {
  return Math.round(
    products[productKey].v *
      saleMultiplier(state) *
      productCraftMultiplier(state) *
      seasonPriceMultiplier(productKey, state, crops, products, seasons)
  );
}

export function productMarketSaleTotal(productKey, quantity, state, crops, products, seasons) {
  return productMarketUnitPrice(productKey, state, crops, products, seasons) * quantity;
}

export function xpForSale(itemKey, quantity, factor, state, crops, products) {
  const u = itemBaseValue(itemKey, crops, products);
  return Math.max(
    1,
    Math.round(u * quantity * (0.2 + Math.min(u, 1000) / 400) * factor * (1 + 0.1 * state.up.xp))
  );
}

// --- Growth & Production ---

export function growthMultiplier(state, seasons) {
  const sk = currentSeasonKey(state.season, seasons);
  return Math.max(0.35, (1 - 0.06 * state.set) * (sk === "spring" ? 0.85 : 1));
}

export function doubleHarvestChance(state, seasons) {
  const sk = currentSeasonKey(state.season, seasons);
  return Math.min(0.8, 0.08 * state.set + 0.06 * state.up.barn + (sk === "autumn" ? 0.1 : 0));
}

export function cropProgress(plot, nowMs) {
  return plot.dur > 0 ? Math.min(1, Math.max(0, (nowMs - plot.at) / plot.dur)) : 1;
}

export function cropGrowSpeedMultiplier(cropKey, state, crops, seasons, isGreenhouse = false) {
  const sk = currentSeasonKey(state.season, seasons);
  const sBonus = sk === "summer" && crops && crops[cropKey] && crops[cropKey].sea === "summer" ? 0.75 : 1;
  const bfly = state.ev && state.ev.k === "butterfly" ? 0.5 : 1;
  const ghBonus = isGreenhouse ? 0.6 : 1;
  return (1 - 0.08 * state.up.fert) * growthMultiplier(state, seasons) * sBonus * bfly * ghBonus;
}

export function animalCapacity(state) {
  return 5 + 3 * (state.up.coop || 0);
}

export function maxCraftableCount(recipe, state, products) {
  return Math.min(
    ...Object.keys(recipe.need).map(x => {
      const stock = (products && products[x] ? state.prod && state.prod[x] : state.inv && state.inv[x]) || 0;
      return Math.floor(stock / recipe.need[x]);
    })
  );
}
