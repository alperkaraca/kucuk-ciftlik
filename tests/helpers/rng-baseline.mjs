// KF-03D.0: starting measurements for the statistical protocol (plan §11.4.5-§11.4.7).
//   node tests/helpers/rng-baseline.mjs [--runs 100] [--json]
// 1. The smallest nominal probability in the code, farm-dependent weights included.
// 2. How many events of each kind a 30-minute scripted run produces, and so how many runs a share
//    metric needs before it may close a gate (the minimum-events rule of §11.4.5, layer 2).
import { loadGame, createMemoryStorage } from "./game-harness.mjs";
import { loadBase } from "./core-driver.mjs";
import { buildAll } from "./synthetic-saves.mjs";
import { CONSTANT_NOMINALS, smallestConstantNominal, farmDependentNominals, drawsForRelativePrecision, halfWidth, orderShareFloorBound } from "./rng-nominals.mjs";
import { runPlayer } from "./driver-bench.mjs";
import { SAVE_STORAGE_KEY } from "../../src/core/save-state.mjs";

export function farmNominalsFromSaves() {
  const rows = [];
  for (const e of buildAll().filter(x => x.meta.family === "game-state")) {
    const g = loadGame({ seed: 3, storage: createMemoryStorage({ [SAVE_STORAGE_KEY]: e.text }) });
    try {
      const { CROPS, PROD, RECIPES, SEASONS, UP } = g.kf.getCatalogs();
      rows.push({ save: e.id, ...farmDependentNominals(g.kf.getState(), { crops: CROPS, products: PROD, recipes: RECIPES, seasons: SEASONS, upgrades: UP }) });
    } finally { g.dispose(); }
  }
  return rows;
}

const CATEGORIES = {
  "event kind": ["event:rain", "event:fair", "event:butterfly", "event:mole", "event:crow"],
  "harvest yield": ["harvest:double", "harvest:single"]
};

export function eventPilot({ runs = 100, minutes = 30, steward }) {
  const totals = {};
  for (let i = 0; i < runs; i++) {
    const r = runPlayer({ seed: 5000 + i, level: 20, simHours: minutes / 60, steward });
    for (const [k, v] of Object.entries(r.events)) totals[k] = (totals[k] || 0) + v;
  }
  const perRun = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, +(v / runs).toFixed(2)]));
  const shares = [];
  for (const [category, keys] of Object.entries(CATEGORIES)) {
    const total = keys.reduce((a, k) => a + (totals[k] || 0), 0);
    for (const k of keys) {
      const p = total ? (totals[k] || 0) / total : 0;
      const margin = Math.min(0.01, 0.1 * p); // §11.4.5 layer 3
      const nGer = p > 0 ? Math.ceil((2 * 1.645 ** 2 * p * (1 - p)) / (margin / 2) ** 2) : null;
      const perRunEvents = (totals[k] || 0) / runs;
      const runsNeeded = nGer && perRunEvents ? Math.ceil(nGer / perRunEvents) : null;
      shares.push({ category, metric: k, pHat: +p.toFixed(4), margin: +margin.toFixed(4), eventsPerRun: +perRunEvents.toFixed(2), minEventsPerArm: nGer, runsNeededPerArm: runsNeeded, gate12000: runsNeeded !== null && runsNeeded <= 12000 ? "gate" : "descriptive" });
    }
  }
  return { runs, minutes, steward, perRun, shares };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const i = process.argv.indexOf("--runs");
  const runs = i > 0 ? Number(process.argv[i + 1]) : 100;
  loadBase();
  const small = smallestConstantNominal();
  const farm = farmNominalsFromSaves();
  const pilots = [eventPilot({ runs, steward: false }), eventPilot({ runs, steward: true })];
  const farmMin = Math.min(...farm.flatMap(r => [r.orderCropMinP, r.orderProductMinP, r.hotCropP, r.questHarvestUniformP].filter(x => x != null)));
  const floorShare = Math.min(...farm.map(r => orderShareFloorBound(r.unlockedCrops)));
  const out = {
    smallestConstant: small,
    farmDependent: farm,
    smallestFarmDependentObserved: farmMin,
    orderWeightFloorShareWorst: floorShare,
    consumerLevel: [small.p, farmMin, floorShare].map(p => ({ p, drawsFor10pctRelative: drawsForRelativePrecision(p), halfWidthAt1e8: halfWidth(p, 1e8) })),
    pilots
  };
  if (process.argv.includes("--json")) console.log(JSON.stringify(out, null, 1));
  else {
    console.log("constants:", CONSTANT_NOMINALS.length, "entries; smallest", small);
    console.table(farm);
    console.log("smallest farm-dependent share observed:", farmMin, " theoretical floor bound of an order item share (loose, see rng-nominals.mjs):", floorShare);
    console.table(out.consumerLevel);
    for (const p of pilots) { console.log(`\npilot: ${p.runs} runs x ${p.minutes} min, steward=${p.steward}, per-run events:`); console.table(p.perRun); console.table(p.shares); }
  }
}
