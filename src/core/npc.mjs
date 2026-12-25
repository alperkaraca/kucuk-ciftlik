// Küçük Çiftlik — The neighbour: a stateful, rule-based NPC (KF-04.1)
// Draws no randomness. Zero DOM, window, localStorage, Web Audio, Date.now(), Math.random(), timers or
// input mutation: time comes in as `nowMs`, and every function returns what should change.
import * as rules from "./rules.mjs";
import { createOrderPlanner } from "./order-capacity.mjs";

export const NPC_PERIOD_MS = 60_000;
/** A clock further behind than this many periods is taken as a corrected clock, not as jitter. */
export const NPC_REWIND_LIMIT = 1440;
/** The save format refuses more than 50 orders; this leaves one place for the bulk order. */
export const NPC_ORDER_LIST_LIMIT = 49;

// Times are in periods. `every` is how long one unit lasts, `start` the supply a new neighbour has and
// `firstWait` its wait before the first request: a farm that has just met it hears from it in minutes.
export const NPC_CATALOG = Object.freeze([
  Object.freeze({
    id: "nine",
    name: "Nermin Nine",
    emoji: "👵",
    priceFactor: 1.3,
    items: Object.freeze([
      Object.freeze({ key: "wheat", every: 3, max: 6, start: 12 }),
      Object.freeze({ key: "carrot", every: 5, max: 6, start: 14 })
    ]),
    garden: Object.freeze({
      wheat: Object.freeze({ grow: 8, yield: 3 }),
      carrot: Object.freeze({ grow: 12, yield: 3 })
    }),
    lowBelow: 10,
    cooldown: 10,
    firstWait: 5,
    orderMs: 300_000
  })
]);

const hasOwn = (obj, key) => Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = v => Number.isSafeInteger(v) && v >= 0;
const specOf = id => NPC_CATALOG.find(spec => spec.id === id) || null;

/** An order this release manages: marked with a known neighbour, never the bulk order. */
export const isNpcOrder = (order, id) =>
  Boolean(order) && !order.bulk && (id ? order.npc === id : specOf(order.npc) !== null);

/** How many places in the farmer list do not count against capacity: one per neighbour. */
export function npcCapacityExemption(farmers) {
  return NPC_CATALOG.filter(spec => farmers.some(f => isNpcOrder(f, spec.id))).length;
}

// --- Stored state -------------------------------------------------------------------------------
// { pantry: { item: periods of supply left }, p: last period seen, garden: null | { crop, left },
//   wait: periods until the next request, back?: { hi, done } }
// Everything but `p` counts down, so only `p` (and `back`) ever depend on the wall clock.

const createNpc = (spec, period) => ({
  pantry: Object.fromEntries(spec.items.map(item => [item.key, item.start])),
  p: period,
  garden: null,
  wait: spec.firstWait
});

// Out-of-range counters are pulled back into range rather than refused: a huge one would freeze the NPC.
function normalizeNpc(spec, raw) {
  if (!isObject(raw) || !isObject(raw.pantry) || !isCount(raw.p) || !isCount(raw.wait)) return null;
  const pantry = {};
  for (const item of spec.items) {
    const left = raw.pantry[item.key];
    if (!isCount(left)) return null;
    pantry[item.key] = Math.min(left, item.every * item.max);
  }
  let garden = null;
  if (raw.garden !== null) {
    if (!isObject(raw.garden) || !hasOwn(spec.garden, raw.garden.crop) || !isCount(raw.garden.left)) return null;
    const { crop, left } = raw.garden;
    garden = { crop, left: Math.max(1, Math.min(left, spec.garden[crop].grow)) };
  }
  const npc = { pantry, p: raw.p, garden, wait: Math.min(raw.wait, spec.cooldown) };
  const back = raw.back;
  if (isObject(back) && isCount(back.hi) && isCount(back.done) && back.hi > npc.p) {
    npc.back = { hi: back.hi, done: back.done };
  }
  return npc;
}

/** The `npcs` block of a save, or undefined when nothing in it can be used. */
export function normalizeNpcs(raw) {
  if (!isObject(raw)) return undefined;
  const out = {};
  for (const spec of NPC_CATALOG) {
    const npc = hasOwn(raw, spec.id) ? normalizeNpc(spec, raw[spec.id]) : null;
    if (npc) out[spec.id] = npc;
  }
  return Object.keys(out).length ? out : undefined;
}

// --- Time ---------------------------------------------------------------------------------------

/**
 * Moves the NPC's clock to `period` and says how many periods have newly passed.
 * A clock that is behind passes nothing and `p` stays. One that is more than NPC_REWIND_LIMIT behind
 * is followed instead of waited for; the old mark is kept in `back`. When the clock gets back there,
 * what was already counted (`hi` plus `done`) is not counted again: a jump that lands short of it
 * waits for the rest, for NPC_REWIND_LIMIT periods at most.
 */
export function advanceNpcClock(npc, period) {
  const { back } = npc;
  if (period > npc.p) {
    const next = { ...npc, p: period };
    if (!back) return { npc: next, elapsed: period - npc.p };
    const counted = back.hi + back.done;
    const jumpedBack = period - npc.p > NPC_REWIND_LIMIT && period >= back.hi - NPC_REWIND_LIMIT;
    if (jumpedBack && period < counted) {
      delete next.back;
      next.p = Math.min(counted, period + NPC_REWIND_LIMIT);
      return { npc: next, elapsed: 0 };
    }
    if (period >= back.hi) {
      delete next.back;
      return { npc: next, elapsed: Math.max(0, period - counted) };
    }
    const elapsed = period - npc.p;
    next.back = { hi: back.hi, done: back.done + elapsed };
    return { npc: next, elapsed };
  }
  if (npc.p - period > NPC_REWIND_LIMIT) {
    const next = { ...npc, p: period, back: { hi: Math.max(back ? back.hi : 0, npc.p), done: back ? back.done : 0 } };
    return { npc: next, elapsed: 0 };
  }
  return { npc, elapsed: 0 };
}

// Supply runs down, the garden ripens, the wait shortens. Splitting `elapsed` into several calls gives
// the same result, and it costs the same whatever its size.
function passTime(spec, npc, elapsed) {
  const pantry = { ...npc.pantry };
  const drain = periods => {
    for (const item of spec.items) pantry[item.key] = Math.max(0, pantry[item.key] - periods);
  };
  let { garden } = npc;
  if (garden && garden.left <= elapsed) {
    drain(garden.left);
    const item = spec.items.find(i => i.key === garden.crop);
    pantry[item.key] = Math.min(item.every * item.max, pantry[item.key] + spec.garden[item.key].yield * item.every);
    drain(elapsed - garden.left);
    garden = null;
  } else {
    drain(elapsed);
    if (garden) garden = { crop: garden.crop, left: garden.left - elapsed };
  }
  return { ...npc, pantry, garden, wait: Math.max(0, npc.wait - elapsed) };
}

// --- Decision -----------------------------------------------------------------------------------

// The largest quantity of what is missing that the player can still deliver in time.
function buildOrder(state, catalogs, spec, npc, item, nowMs) {
  if (!hasOwn(catalogs.crops, item.key)) return null;
  const missing = Math.max(1, item.max - Math.ceil(npc.pantry[item.key] / item.every));
  const planner = createOrderPlanner(state, catalogs, nowMs);
  const until = nowMs + spec.orderMs;
  for (let q = missing; q >= 1; q--) {
    if (planner.finishTime({ crop: item.key, q, until }) === null) continue;
    const pay = Math.round(rules.itemBaseValue(item.key, catalogs.crops, catalogs.products) * q * spec.priceFactor);
    return { n: spec.name, e: spec.emoji, crop: item.key, q, pay, dur: spec.orderMs, until, npc: spec.id };
  }
  return null;
}

/**
 * The first rule that applies. Returns { action, reason, item?, periods?, order? }; the page turns the
 * codes into text. `state.farmers` is the only record of whether a request is open.
 */
export function decideNpc(state, catalogs, spec, npc, nowMs) {
  if (state.farmers.some(f => isNpcOrder(f, spec.id))) return { action: "wait", reason: "ORDER_OPEN" };
  // Shortest supply first; equal supply keeps the catalog order.
  const low = spec.items.filter(i => npc.pantry[i.key] < spec.lowBelow).sort((a, b) => npc.pantry[a.key] - npc.pantry[b.key]);
  if (!low.length) return { action: "rest", reason: "STOCKED" };
  const { garden } = npc;
  if (!garden) {
    const item = low[0].key;
    return { action: "plant", reason: "LOW_STOCK", item, periods: spec.garden[item].grow };
  }
  const short = low.find(i => !(garden.crop === i.key && garden.left <= npc.pantry[i.key]));
  if (!short) return { action: "wait", reason: "OWN_HARVEST", item: garden.crop, periods: garden.left };
  if (npc.wait > 0) return { action: "wait", reason: "COOLDOWN", item: short.key, periods: npc.wait };
  if (state.farmers.length >= NPC_ORDER_LIST_LIMIT) return { action: "wait", reason: "LIST_FULL", item: short.key };
  const order = buildOrder(state, catalogs, spec, npc, short, nowMs);
  if (!order) return { action: "wait", reason: "NOT_FEASIBLE", item: short.key };
  return { action: "ask", reason: "RUNS_OUT", item: short.key, periods: npc.pantry[short.key], order };
}

// An open request can never have more time left than it was given: one that does was made while the
// clock was ahead, and would otherwise hold the NPC until the real clock caught up.
function limitDeadlines(farmers, spec, nowMs) {
  const latest = nowMs + spec.orderMs;
  if (!farmers.some(f => isNpcOrder(f, spec.id) && f.until > latest + NPC_PERIOD_MS)) return farmers;
  return farmers.map(f => (isNpcOrder(f, spec.id) && f.until > latest + NPC_PERIOD_MS ? { ...f, until: latest } : f));
}

// --- Steps --------------------------------------------------------------------------------------

/**
 * One tick. With `enabled` false only the clock of an existing block moves, so that the time switched
 * off is not charged later. Returns changes { npcs?, farmers? } and data { persist, decisions }.
 */
export function advanceNpcs(state, catalogs, params) {
  const { nowMs, enabled = false } = params || {};
  if (!state || !Array.isArray(state.farmers)) return { ok: false, code: "INVALID_STATE", changes: null, data: {} };
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0) {
    return { ok: false, code: "INVALID_TIMESTAMP", changes: null, data: {} };
  }
  const idle = { ok: true, code: "NPC_IDLE", changes: null, data: { persist: false, decisions: [] } };
  if (!enabled && !state.npcs) return idle;

  const period = Math.floor(nowMs / NPC_PERIOD_MS);
  const npcs = { ...state.npcs };
  let farmers = state.farmers;
  let changed = false;
  const decisions = [];

  for (const spec of NPC_CATALOG) {
    let npc = npcs[spec.id];
    if (!npc) {
      if (enabled) { npcs[spec.id] = createNpc(spec, period); changed = true; }
      continue;
    }
    const clock = advanceNpcClock(npc, period);
    if (clock.npc !== npc) changed = true;
    npc = clock.npc;
    if (enabled) {
      farmers = limitDeadlines(farmers, spec, nowMs);
      // At most one decision per newly passed period.
      if (clock.elapsed > 0) {
        npc = passTime(spec, npc, clock.elapsed);
        const decision = decideNpc({ ...state, farmers }, catalogs, spec, npc, nowMs);
        if (decision.action === "plant") {
          npc = { ...npc, garden: { crop: decision.item, left: decision.periods } };
        } else if (decision.action === "ask") {
          npc = { ...npc, wait: spec.cooldown };
          farmers = [...farmers, decision.order];
        }
        decisions.push({ id: spec.id, ...decision });
      }
    }
    npcs[spec.id] = npc;
  }

  const changes = {};
  if (changed) changes.npcs = npcs;
  if (farmers !== state.farmers) changes.farmers = farmers;
  if (!changes.npcs && !changes.farmers) return idle;
  // Switched off, nothing is worth a write of its own.
  return { ok: true, code: "NPC_ADVANCED", changes, data: { persist: enabled, decisions } };
}

/** A delivered request fills the pantry. Null when there is no such NPC state or item. */
export function receiveNpcDelivery(state, params) {
  const { npcId, itemKey, quantity } = params || {};
  const spec = specOf(npcId);
  const npc = spec && state && state.npcs && state.npcs[spec.id];
  const item = spec && spec.items.find(i => i.key === itemKey);
  if (!npc || !item || !isCount(quantity)) return null;
  const left = Math.min(item.every * item.max, npc.pantry[item.key] + quantity * item.every);
  return { npcs: { ...state.npcs, [spec.id]: { ...npc, pantry: { ...npc.pantry, [item.key]: left } } } };
}
