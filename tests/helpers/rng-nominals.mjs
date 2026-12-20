// KF-03D.0: the nominal probabilities behind every gameplay draw, classified, and the smallest one.
// Plan §11.4.5 asks 03D.0 to number the smallest nominal probability in the code (order, hot-crop and
// quest weights included) so that the later consumer-level test (10^8 draws) is sized from a fact.
//
// Constant probabilities are written here with the line of source they come from; a test greps the
// source for each literal, so a changed threshold breaks the catalog instead of silently drifting.
// Probabilities that depend on the farm (order and quest weights, pool sizes) are computed from the
// game's own functions over the synthetic saves.
import * as scheduler from "../../src/core/scheduler-actions.mjs";
import * as progression from "../../src/core/progression-actions.mjs";
import * as rules from "../../src/core/rules.mjs";

/** Unconditional-on-farm probabilities: { id, source, literal, outcomes: [{ name, p }], note } */
export const CONSTANT_NOMINALS = [
  { id: "event.type", source: "world-actions.mjs", literals: ["typeRoll < 0.28", "typeRoll < 0.52", "typeRoll < 0.7", "typeRoll < 0.85"],
    outcomes: [{ name: "rain", p: 0.28 }, { name: "fair", p: 0.24 }, { name: "butterfly", p: 0.18 }, { name: "mole", p: 0.15 }, { name: "crow", p: 0.15 }],
    note: "Butterfly and mole need an open plot, crow a growing one; otherwise a draw falls through and the next kind takes it" },
  { id: "luck.bonus", source: "economy-actions.mjs", literals: ["roll < 0.05 * luckLevel"], outcomes: [1, 2, 3, 4].map(l => ({ name: `luck ${l}`, p: 0.05 * l })), note: "luck level 0 is a draw that cannot hit" },
  { id: "irrigation.wet", source: "actions.mjs", literals: ["roll < 0.25 * irrigLevel"], outcomes: [1, 2, 3].map(l => ({ name: `irrig ${l}`, p: 0.25 * l })), note: "irrig level 0 is a draw that cannot hit" },
  { id: "harvest.double", source: "rules.mjs", literals: ["Math.min(0.8, 0.08 * state.set + 0.06 * state.up.barn"],
    outcomes: [{ name: "barn 1", p: 0.06 }, { name: "land set 1", p: 0.08 }, { name: "autumn only", p: 0.1 }, { name: "cap", p: 0.8 }], note: "smallest positive value is one barn level" },
  { id: "farmer.product", source: "scheduler-actions.mjs", literals: ["FARMER_PRODUCT_CHANCE = 0.35", "FARMER_PRODUCT_CHANCE_READY = 0.50"],
    outcomes: [{ name: "workshop item (idle)", p: scheduler.FARMER_PRODUCT_CHANCE }, { name: "workshop item (ready)", p: scheduler.FARMER_PRODUCT_CHANCE_READY }] },
  { id: "quest.kind", source: "progression-actions.mjs", literals: ["r < 0.35", "r < 0.55", "r < 0.72", "r < 0.86", "r < 0.42", "r < 0.64", "r < 0.84", "r < 0.5", "r < 0.8"],
    outcomes: [{ name: "harvest (animals+craft)", p: 0.35 }, { name: "craft", p: 0.20 }, { name: "collect", p: 0.17 }, { name: "deal", p: 0.14 }, { name: "earn", p: 0.14 },
      { name: "harvest (animals or craft)", p: 0.42 }, { name: "collect/craft", p: 0.22 }, { name: "deal", p: 0.20 }, { name: "earn", p: 0.16 },
      { name: "harvest (none)", p: 0.5 }, { name: "deal (none)", p: 0.3 }, { name: "earn (none)", p: 0.2 }] },
  { id: "mole.quantity", source: "world-actions.mjs", literals: ["2 + Math.floor(rng() * 3)"], outcomes: [2, 3, 4].map(q => ({ name: `${q}`, p: 1 / 3 })) },
  { id: "evolution.count", source: "progression-actions.mjs", literals: ["1 + Math.floor(countRoll * 3)"], outcomes: [1, 2, 3].map(q => ({ name: `${q} products`, p: 1 / 3 })) },
  { id: "evolution.base", source: "progression-actions.mjs", literals: ["Math.floor(baseRoll * bases.length)"], outcomes: [{ name: "one base of N", p: 1 / progression.EVOLUTION_BASES.length }], note: `${progression.EVOLUTION_BASES.length} bases` },
  { id: "evolution.prefix", source: "progression-actions.mjs", literals: ["Math.floor(prefRoll * prefixes.length)"], outcomes: [{ name: "one prefix of N", p: 1 / progression.EVOLUTION_PREFIXES.length }], note: `${progression.EVOLUTION_PREFIXES.length} prefixes` },
  { id: "evolution.artisan", source: "progression-actions.mjs", literals: ["Math.floor(artRoll * artisans.length)"], outcomes: [{ name: "one artisan of N", p: 1 / progression.EVOLUTION_ARTISANS.length }], note: `${progression.EVOLUTION_ARTISANS.length} artisans` },
  { id: "farmer.pick", source: "scheduler-actions.mjs", literals: ["Math.floor(farmerRoll * farmerPool.length)"], outcomes: [{ name: "one farmer of N", p: 1 / scheduler.FARMER_SPECS.length }], note: `${scheduler.FARMER_SPECS.length} farmers` },
  { id: "bulk.merchant", source: "scheduler-actions.mjs", literals: ["Math.floor(nameRoll * names.length)"], outcomes: [{ name: "one merchant of N", p: 1 / scheduler.BULK_MERCHANT_NAMES.length }], note: `${scheduler.BULK_MERCHANT_NAMES.length} merchants` },
  { id: "order.quantity", source: "scheduler-actions.mjs", literals: ["3 + Math.floor(qtyRoll * 3)", "5 + Math.floor(qtyRoll * 4)", "8 + Math.floor(qtyRoll * 7)"], outcomes: [{ name: "one of 7 bulk sizes", p: 1 / 7 }, { name: "one of 4", p: 1 / 4 }, { name: "one of 3", p: 1 / 3 }] },
  { id: "delays", source: "scheduler-actions.mjs / world-actions.mjs", literals: ["delayRoll * BULK_SCHEDULE_SPAN_MS", "delayRoll * EVENT_RANDOM_SPAN_MS"], outcomes: [], note: "continuous; not a rare-event consumer" }
];

const normalized = weights => { const t = weights.reduce((a, b) => a + b, 0); return weights.map(w => w / t); };

/**
 * Farm-dependent probabilities for one loaded game: the order item weights (crops, workshop products)
 * through the game's own weight function, and the uniform hot-crop and quest pools.
 */
export function farmDependentNominals(state, catalogs) {
  const level = rules.playerLevel(state.xp || 0);
  const crops = Object.keys(catalogs.crops).filter(k => rules.cropLevelRequirement(k, catalogs.crops) <= level);
  const profile = scheduler.getFarmProductionProfile(state, catalogs);
  const idleCropCount = Math.max(1, crops.filter(c => !((profile.activeCrops[c] || 0) > 0 || (profile.plannedCrops[c] || 0) > 0 || (state.inv?.[c] || 0) > 0)).length);
  const cropP = normalized(crops.map(c => scheduler.computeOrderItemWeight(c, false, state, catalogs, profile, { idleCropCount })));
  const prods = scheduler.getOrderableProducts(state, catalogs);
  const prodP = prods.length ? normalized(prods.map(p => scheduler.computeOrderItemWeight(p, true, state, catalogs, profile, { hasActiveProductInPool: false, idleProductCount: prods.length }))) : [];
  const minOf = a => (a.length ? Math.min(...a) : null);
  return {
    level,
    unlockedCrops: crops.length,
    orderableProducts: prods.length,
    orderCropMinP: minOf(cropP),
    orderProductMinP: minOf(prodP),
    hotCropP: crops.length ? 1 / crops.length : null,
    hotCropPairP: crops.length > 1 ? 2 / crops.length : null,
    questHarvestUniformP: crops.length ? 1 / crops.length : null,
    orderCropFloorBound: crops.length ? orderShareFloorBound(crops.length) : null
  };
}

/** The smallest nominal probability among the constants (continuous ones excluded). */
export function smallestConstantNominal() {
  let best = { p: Infinity };
  for (const e of CONSTANT_NOMINALS) for (const o of e.outcomes) if (o.p > 0 && o.p < best.p) best = { p: o.p, id: e.id, name: o.name };
  return best;
}

/** Draws needed to see probability `p` to relative precision `rel` at 99.9 % (Wilson, normal approximation). */
export const drawsForRelativePrecision = (p, rel = 0.1, z = 3.2905267) => Math.ceil((z * z * (1 - p)) / (p * rel * rel));
/** Half width of the 99.9 % interval after n draws. */
export const halfWidth = (p, n, z = 3.2905267) => z * Math.sqrt((p * (1 - p)) / n);

// Loose lower bound on the share of one order item. Weights: an idle crop weighs at least the 0.02
// clamp; an active crop at most 1 + 4.5 (stock) + 3.5 (3+ plots) + 2 (planned) = 11, hot and season
// bonuses aside. The farm has at most 24 plots (20 field + 4 greenhouse), so at most 24 crops are
// active. Everything else idles at 0.02. This is a bound, not a state anyone reaches: it needs 24
// different crops, each stocked, planned and grown, on a farm with n crops unlocked.
export function orderShareFloorBound(unlockedCrops, activePlots = 24, maxActiveWeight = 11, idleWeight = 0.02) {
  const active = Math.min(unlockedCrops, activePlots);
  return idleWeight / (idleWeight * (unlockedCrops - active) + maxActiveWeight * active);
}
