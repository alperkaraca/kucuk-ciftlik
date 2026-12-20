// KF-UX.5E: can the open orders plus a new one actually be delivered in time?
//
// A small earliest-deadline-first ledger, not a production simulation. It is derived
// from the current state on every call, so nothing new is saved and fulfilled,
// expired or removed orders release their share automatically.
//
// Assumes an active player: harvests, replants, waters and collects at once.
// Counts only what is certain: no double harvest, luck, events or future sales.
import * as rules from "./rules.mjs";
import { SEASON_DURATION_MS } from "./world-actions.mjs";

export const ANIMAL_STEP_MS = Object.freeze({ egg: 20_000, milk: 30_000, honey: 35_000 });
const ANIMALS = Object.freeze({
  egg: { key: "hen", stockKey: "eggs" },
  milk: { key: "cow", stockKey: "milk" },
  honey: { key: "bee", stockKey: "honey" }
});
// Watering right after planting removes 30% of the remaining growth time.
const WATERED = 0.7;

const hasOwn = (obj, key) => Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
const count = v => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * @returns a planner whose `finishTime(order)` is the time the order's ingredients are
 * ready, or null when it cannot be met by `order.until` without breaking an open order.
 */
export function createOrderPlanner(state, catalogs, nowMs) {
  const crops = catalogs.crops || {};
  const products = catalogs.products || {};
  const recipes = new Map();
  for (const r of catalogs.recipes || []) {
    if (r && r.need && !recipes.has(r.k)) recipes.set(r.k, r);
  }

  const careLevel = state.up && Number.isFinite(state.up.care) ? state.up.care : 0;
  const careMult = Math.max(0.2, 1 - 0.12 * careLevel);
  const steady = { ...state, ev: null, up: { ...state.up, fert: count(state.up && state.up.fert) } };
  // Every other season that can follow the current one.
  const seasonCount = (catalogs.seasons && catalogs.seasons.length) || 4;
  const upcoming = Array.from({ length: seasonCount - 1 }, (_, i) => ({ ...steady, season: count(state.season) + i + 1 }));
  const seasonMs = catalogs.seasonDurationMs > 0 ? catalogs.seasonDurationMs : SEASON_DURATION_MS;

  // Growth time for a new planting: the slowest of all seasons that can start before the due time.
  // A plot may free late, and late ticks only push season changes back.
  function growMs(key, greenhouse, dueMs) {
    let speed = rules.cropGrowSpeedMultiplier(key, steady, crops, catalogs.seasons, greenhouse);
    if (Number.isFinite(state.seasonUntil) && state.seasonUntil < dueMs) {
      const changes = 1 + Math.floor((dueMs - Math.max(state.seasonUntil, nowMs)) / seasonMs);
      for (let i = 0; i < Math.min(changes, upcoming.length); i++) {
        speed = Math.max(speed, rules.cropGrowSpeedMultiplier(key, upcoming[i], crops, catalogs.seasons, greenhouse));
      }
    }
    return Math.max(1000, crops[key].t * 1000 * speed * (greenhouse ? 1 : WATERED));
  }

  // Plots: when each one becomes free, and what the growing crops will yield.
  const machines = [];
  const growing = new Map();
  function addPlot(plot, greenhouse) {
    let free = nowMs;
    if (plot.crop) {
      const remaining = Math.max(0, (plot.at || 0) + (plot.dur || 0) - nowMs);
      free = nowMs + remaining * (plot.wet ? 1 : WATERED);
      if (!growing.has(plot.crop)) growing.set(plot.crop, []);
      growing.get(plot.crop).push(free);
    }
    machines.push({ greenhouse, free });
  }
  for (const p of state.plots || []) if (p && p.open) addPlot(p, false);
  if (state.gh && state.gh.own) for (const p of state.gh.plots || []) if (p) addPlot(p, true);
  for (const times of growing.values()) times.sort((a, b) => a - b);

  const stock = key => {
    const spec = ANIMALS[key];
    if (spec) {
      const animal = state[spec.key];
      return count(state.prod && state.prod[key]) + (animal && animal.own ? count(animal[spec.stockKey]) : 0);
    }
    return count(hasOwn(crops, key) ? state.inv && state.inv[key] : state.prod && state.prod[key]);
  };

  // Each take* consumes from the ledger and returns the time the last unit is ready, or null.
  function takeStock(ledger, key, qty) {
    const used = ledger.stockUsed[key] || 0;
    const taken = Math.min(qty, Math.max(0, stock(key) - used));
    if (taken) ledger.stockUsed[key] = used + taken;
    return taken;
  }

  function takeAnimal(ledger, key, qty, due) {
    const spec = ANIMALS[key];
    const animal = state[spec.key];
    if (!animal || !animal.own) return null;
    const step = ANIMAL_STEP_MS[key] * careMult;
    const elapsed = Math.min(step, Math.max(0, nowMs - (Number.isFinite(animal.last) ? animal.last : nowMs)));
    const used = (ledger.animalUsed[key] || 0) + qty;
    const ready = nowMs - elapsed + used * step;
    if (ready > due) return null;
    ledger.animalUsed[key] = used;
    return ready;
  }

  function takeCrop(ledger, key, qty, due) {
    let done = nowMs;
    const yields = growing.get(key) || [];
    let next = ledger.yieldUsed[key] || 0;
    while (qty > 0 && next < yields.length && yields[next] <= due) {
      done = Math.max(done, yields[next++]);
      qty--;
    }
    ledger.yieldUsed[key] = next;
    if (qty <= 0) return done;

    const cost = count(crops[key].cost);
    if (cost * qty > ledger.coins) return null;
    const durations = [growMs(key, false, due), growMs(key, true, due)];
    for (; qty > 0; qty--) {
      let best = -1;
      let finish = Infinity;
      for (let i = 0; i < ledger.free.length; i++) {
        const end = ledger.free[i] + durations[machines[i].greenhouse ? 1 : 0];
        if (end < finish) {
          finish = end;
          best = i;
        }
      }
      // Half a millisecond of tolerance for floating point growth factors.
      if (best < 0 || finish > due + 0.5) return null;
      ledger.free[best] = finish;
      ledger.coins -= cost;
      done = Math.max(done, finish);
    }
    return done;
  }

  function takeRaw(ledger, key, qty, due) {
    qty -= takeStock(ledger, key, qty);
    if (qty <= 0) return nowMs;
    if (hasOwn(ANIMALS, key)) return takeAnimal(ledger, key, qty, due);
    if (hasOwn(crops, key)) return takeCrop(ledger, key, qty, due);
    return null;
  }

  // Slowest crops first, so they are not queued behind quick ones.
  const sortedNeeds = new Map();
  function needsOf(recipe) {
    let needs = sortedNeeds.get(recipe);
    if (!needs) {
      const time = key => (hasOwn(crops, key) ? crops[key].t : 0);
      needs = Object.entries(recipe.need).sort((a, b) => time(b[0]) - time(a[0]));
      sortedNeeds.set(recipe, needs);
    }
    return needs;
  }

  function takeOrder(ledger, order) {
    const recipe = recipes.get(order.crop);
    if (!recipe || !hasOwn(products, order.crop)) {
      return takeRaw(ledger, order.crop, order.q, order.until);
    }
    const toCraft = order.q - takeStock(ledger, order.crop, order.q);
    if (toCraft <= 0) return nowMs;
    let done = nowMs;
    for (const [key, each] of needsOf(recipe)) {
      const ready = takeRaw(ledger, key, each * toCraft, order.until);
      if (ready === null) return null;
      done = Math.max(done, ready);
    }
    return done;
  }

  const copy = l => ({
    coins: l.coins,
    free: l.free.slice(),
    stockUsed: { ...l.stockUsed },
    animalUsed: { ...l.animalUsed },
    yieldUsed: { ...l.yieldUsed }
  });

  // Returns a finish time per order. An order that cannot be met reserves nothing.
  function run(orders) {
    let ledger = fresh();
    return orders.map(order => {
      const attempt = copy(ledger);
      const done = takeOrder(attempt, order);
      if (done !== null) ledger = attempt;
      return done;
    });
  }

  const fresh = () => ({
    coins: count(state.coins),
    free: machines.map(m => m.free),
    stockUsed: {},
    animalUsed: {},
    yieldUsed: {}
  });

  // Necessary conditions only, without touching a ledger: keeps rejecting a large catalog cheap.
  const coins = count(state.coins);
  const obtainable = key => {
    if (stock(key) > 0) return true;
    if (hasOwn(ANIMALS, key)) return Boolean(state[ANIMALS[key].key] && state[ANIMALS[key].key].own);
    return growing.has(key) || (hasOwn(crops, key) && count(crops[key].cost) <= coins);
  };
  const conceivable = order => {
    const recipe = recipes.get(order.crop);
    if (!recipe || !hasOwn(products, order.crop)) return obtainable(order.crop);
    if (stock(order.crop) >= order.q) return true;
    for (const key in recipe.need) if (!obtainable(key)) return false;
    return true;
  };

  const byDue = (a, b) => a.until - b.until;
  const open = (state.farmers || []).filter(f => f && f.until > nowMs && count(f.q) > 0).sort(byDue);
  const baseline = run(open);

  return {
    finishTime(order) {
      if (!conceivable(order)) return null;
      // Cheap rejection: what cannot be met on an idle farm cannot be met beside other orders.
      if (open.length && takeOrder(fresh(), order) === null) return null;
      const all = [...open, order].sort(byDue);
      const times = run(all);
      let finish = null;
      for (let i = 0; i < all.length; i++) {
        if (all[i] === order) {
          finish = times[i];
        } else if (times[i] === null && baseline[open.indexOf(all[i])] !== null) {
          return null;
        }
      }
      return finish;
    }
  };
}
