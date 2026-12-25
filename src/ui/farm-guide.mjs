/**
 * First-play tips: which single hint fits the farm right now (KF-UX.6A).
 * Pure and deterministic: no DOM, storage, clock or randomness of its own.
 */

/** Tips show by themselves below this many harvests. A provisional, tunable design choice. */
export const GUIDE_AUTO_HARVEST_LIMIT = 5;

export const GUIDE_TIPS = Object.freeze({
  harvest: "💡 Olgun ürün var: tarlaya dokun ya da “Tümünü Topla”yı kullan.",
  water: "💡 Ekinin kuru: “Hepsini Sula” dersen daha hızlı büyür.",
  sell: "💡 Stoğunda ürün var: Pazar sekmesinden sat. Çiftçiler daha çok öder.",
  plant: "💡 Boş tarla var: bir tohum seçip tarlaya dokun.",
  wait: "💡 Ekinler büyüyor; olgunlaşınca toplayabilirsin."
});

/** `reopened` is this session's explicit request, which outranks the harvest limit. */
export function isGuideVisible(state, { reopened = false } = {}) {
  return !state.guideDone && (reopened || state.stats.harvested < GUIDE_AUTO_HARVEST_LIMIT);
}

/**
 * @param state farm state (read only)
 * @param progress plot => growth ratio, 1 or more when ripe
 * @param sold / watered what the player already did this session
 * @returns a key of GUIDE_TIPS
 */
export function nextGuideTip(state, { progress, sold = false, watered = false }) {
  const fields = state.plots.filter(p => p.open);
  const greenhouse = state.gh && state.gh.own ? state.gh.plots : [];
  if ([...fields, ...greenhouse].some(p => p.crop && progress(p) >= 1)) return "harvest";
  if (!watered && fields.some(p => p.crop && !p.wet)) return "water";
  const stocked = stock => Object.values(stock || {}).some(n => n > 0);
  if (!sold && state.stats.deals === 0 && (stocked(state.inv) || stocked(state.prod))) return "sell";
  if (fields.some(p => !p.crop)) return "plant";
  return "wait";
}
