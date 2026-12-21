// KF-03D.0 test infrastructure: a DOM-less driver around the real `createGameFlow`, with a
// randomness source that labels every draw by the core function that asked for it.
// Test-only. Nothing here is imported by the game.
import * as gameFlow from "../../src/core/game-flow.mjs";
import * as rules from "../../src/core/rules.mjs";
import * as actions from "../../src/core/actions.mjs";
import * as economyActions from "../../src/core/economy-actions.mjs";
import * as progressionActions from "../../src/core/progression-actions.mjs";
import * as saveState from "../../src/core/save-state.mjs";
import * as worldActions from "../../src/core/world-actions.mjs";
import * as schedulerActions from "../../src/core/scheduler-actions.mjs";
import { loadGame, createMulberry32 } from "./game-harness.mjs";

export { createMulberry32 };
export const MODULES = { rules, actions, economyActions, progressionActions, saveState, worldActions, schedulerActions };
export const NOW = 1_760_000_000_000;
export const clone = value => JSON.parse(JSON.stringify(value));

let base;
/** Real default state and catalogs, read once from the page and detached from it. */
export function loadBase() {
  if (base) return base;
  const g = loadGame();
  const { CROPS, PROD, RECIPES, UP, SEASONS } = g.kf.getCatalogs();
  base = clone({
    state: g.kf.getState(),
    catalogs: { crops: CROPS, products: PROD, recipes: RECIPES, upgrades: UP, seasons: SEASONS },
    constants: g.kf.constants
  });
  // The page's own validator, with its real catalogs; used to load synthetic saves.
  base.validate = raw => g.kf.api.validateAndMigrateSave(raw);
  return base;
}

export function freshState(extra = {}) {
  const state = clone(loadBase().state);
  return Object.assign(state, extra);
}

export function freshCatalogs() {
  return {
    ...clone(loadBase().catalogs),
    seasonDurationMs: loadBase().constants.SEASON_DUR,
    validAchIds: new Set(["h1"]),
    validTrackKeys: new Set(["lvl"])
  };
}

// The calling core function of a draw: the first stack frame inside src/core that is not the
// flow itself or a plumbing helper. "world-actions#rollHotCrops", "scheduler-actions#createBulkOrder".
const PLUMBING = new Set(["drawRandom", "random", "tagged", "next"]);
export function drawSite() {
  const lines = String(new Error().stack).split("\n").slice(1);
  for (const line of lines) {
    const m = /at (?:async )?([\w$.]+) \(.*[\\/]src[\\/]core[\\/]([\w-]+)\.mjs:\d+:\d+\)/.exec(line);
    if (!m) continue;
    if (m[2] === "game-flow" || PLUMBING.has(m[1])) continue;
    return `${m[2]}#${m[1].replace(/^Module\./, "")}`;
  }
  return "unknown";
}

/**
 * A labelled random source. `rolls` are consumed first, then `fallback` (default 0.99, no double,
 * no luck). Every draw is appended to `draws` as `{ site, value }`.
 */
export function createTaggedRandom({ rolls = [], fallback = 0.99, source } = {}) {
  const queue = [...rolls];
  const draws = [];
  const random = () => {
    const value = queue.length ? queue.shift() : source ? source() : fallback;
    draws.push({ site: drawSite(), value });
    return value;
  };
  return {
    random,
    draws,
    get count() { return draws.length; },
    sites: () => draws.map(d => d.site),
    tally: () => {
      const out = {};
      for (const d of draws) out[d.site] = (out[d.site] || 0) + 1;
      return out;
    },
    mark: () => draws.length,
    since: mark => draws.slice(mark)
  };
}

/** The real flow wired to fake ports. `clock.ms` is the single current time; reads are counted. */
export function createDriver({ state = freshState(), catalogs = freshCatalogs(), rolls, fallback, source, now = NOW, onEmit } = {}) {
  const rng = createTaggedRandom({ rolls, fallback, source });
  const d = { state, catalogs, rng, clock: { ms: now, reads: 0 }, log: [], events: [], saves: 0 };
  d.flow = gameFlow.createGameFlow(MODULES, {
    getState: () => d.state,
    getCatalogs: () => ({ ...d.catalogs }),
    onCatalogGrowth: () => d.log.push("growth"),
    now: () => { d.clock.reads++; return d.clock.ms; },
    random: rng.random,
    emit: (type, data) => {
      d.events.push({ type, data });
      d.log.push(type === "outcome" ? data.code : type);
      onEmit?.(type, data, d);
    },
    commit: () => { d.log.push("commit"); },
    persist: () => { d.saves++; d.log.push("persist"); }
  });
  return d;
}
