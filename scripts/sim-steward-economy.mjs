#!/usr/bin/env node
// Küçük Çiftlik — KF-UX.5A Controlled Steward Economic Simulation (Real JS Core Modules)
// Executes 10-minute and 30-minute comparisons in exact 300ms game-loop ticks using the real
// production core modules (rules, actions, economy-actions, world-actions, scheduler-actions, save-state).
// Usage: node scripts/sim-steward-economy.mjs

import * as rules from "../src/core/rules.mjs";
import * as actions from "../src/core/actions.mjs";
import * as econ from "../src/core/economy-actions.mjs";
import * as world from "../src/core/world-actions.mjs";
import * as sched from "../src/core/scheduler-actions.mjs";
import * as saveState from "../src/core/save-state.mjs";

const CROPS = {
  wheat: { n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 },
  carrot: { n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 20 },
  pumpkin: { n: "Balkabağı", e: "🎃", cost: 40, sell: 110, t: 50, sea: "autumn" },
  strawberry: { n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" },
  corn: { n: "Mısır", e: "🌽", cost: 60, sell: 170, t: 60, lv: 3, sea: "summer" },
  tomato: { n: "Domates", e: "🍅", cost: 100, sell: 300, t: 90, lv: 4, sea: "summer" }
};
const PROD = {
  egg: { n: "Yumurta", e: "🥚", v: 8 },
  milk: { n: "Süt", e: "🥛", v: 14 },
  honey: { n: "Bal", e: "🍯", v: 22 }
};
const SEASONS = [
  { k: "spring", n: "İlkbahar" },
  { k: "summer", n: "Yaz" },
  { k: "autumn", n: "Sonbahar" },
  { k: "winter", n: "Kış" }
];
const UP = {
  fert: { max: 5, base: 200 }, price: { max: 5, base: 300 }, call: { max: 2, base: 400 },
  xp: { max: 5, base: 250 }, coop: { max: 5, base: 350, lv: 2 }, irrig: { max: 3, base: 500, lv: 3 },
  barn: { max: 4, base: 700, lv: 4 }, auto: { max: 3, base: 1000, lv: 4 }, stand: { max: 3, base: 900, lv: 5 },
  care: { max: 4, base: 1200, lv: 6 }, craft: { max: 4, base: 1800, lv: 7 }, luck: { max: 4, base: 2500, lv: 8 },
  fund: { max: 5, base: 4000, lv: 9 }
};
const BASE_CATALOGS = saveState.freezeBaseCatalogs({ crops: CROPS, products: PROD, recipes: [] });
const CATALOGS = { crops: CROPS, products: PROD, recipes: [], seasons: SEASONS, upgrades: UP };
const PERSIST_CATALOGS = { ...BASE_CATALOGS, upgrades: UP, plotCount: 16, startOpen: 4, seasonDurationMs: 180_000 };

function createMulberry32(seed = 1001) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function applyChanges(S, ch) {
  if (!ch) return;
  if (ch.coins !== undefined) S.coins = ch.coins;
  if (ch.lastAuto !== undefined) S.lastAuto = ch.lastAuto;
  if (ch.plot) Object.assign(S.plots[ch.plot.index], ch.plot.patch);
  if (ch.ghPlot) Object.assign(S.gh.plots[ch.ghPlot.index], ch.ghPlot.patch);
  if (Array.isArray(ch.plotPatches)) ch.plotPatches.forEach(pp => Object.assign(S.plots[pp.index], pp.patch));
  if (Array.isArray(ch.ghPlotPatches)) ch.ghPlotPatches.forEach(pp => Object.assign(S.gh.plots[pp.index], pp.patch));
  if (ch.animal) Object.assign(S[ch.animal.key], ch.animal.patch);
  if (ch.animalUpdates) Object.keys(ch.animalUpdates).forEach(k => Object.assign(S[k], ch.animalUpdates[k]));
  if (ch.prod) S.prod[ch.prod.key] = ch.prod.value;
  if (ch.invUpdates) Object.keys(ch.invUpdates).forEach(k => { S.inv[k] = ch.invUpdates[k]; });
  if (ch.prodUpdates) Object.keys(ch.prodUpdates).forEach(k => { S.prod[k] = ch.prodUpdates[k]; });
  if (ch.stats) Object.assign(S.stats, ch.stats);
}

function runScenario(opts) {
  const {
    name,
    durationSec,
    cropKey = "carrot",
    openPlots = 12,
    startCoins = 25000,
    minCoins = 50,
    autoLv = 0,
    irrigLv = 0,
    manualCadenceMs = 0,
    manualWaterImmediately = true,
    manualCollectAnimals = false,
    seed = 1001
  } = opts;

  const rng = createMulberry32(seed);
  const startTime = 1_760_000_000_000;
  const S = saveState.createDefaultState(PERSIST_CATALOGS, { nowMs: startTime });
  S.coins = startCoins;
  S.xp = rules.levelThreshold(5);
  S.tool = cropKey;
  S.up.auto = autoLv;
  S.up.irrig = irrigLv;
  S.autoOn = autoLv > 0;
  S.lastAuto = startTime;
  S.steward = {
    plantCrop: cropKey,
    fieldPlan: [[cropKey, openPlots]],
    collectEggs: true,
    collectMilk: true,
    collectHoney: true,
    autoWater: true,
    minCoins
  };
  S.plots = Array.from({ length: Math.max(16, openPlots) }, (_, i) => ({
    open: i < openPlots,
    crop: null,
    at: 0,
    dur: 0,
    wet: false
  }));
  S.hen = { own: true, eggs: 0, last: startTime };
  S.cow = { own: true, milk: 0, last: startTime };
  S.bee = { own: true, honey: 0, last: startTime };

  let cycles = 0;
  let planted = 0;
  let watered = 0;
  let spent = 0;
  let lastManualAt = startTime;

  // Initial farm planting at t=0
  for (let i = 0; i < openPlots; i++) {
    const res = actions.plantFieldPlot(S, CATALOGS, { plotIndex: i, cropKey, nowMs: startTime, irrigationRoll: rng });
    if (res.ok) {
      spent += res.data.cost;
      applyChanges(S, res.changes);
      planted++;
      if (manualCadenceMs && manualWaterImmediately) {
        const w = actions.waterFieldPlot(S, { plotIndex: i, nowMs: startTime });
        if (w.ok) { applyChanges(S, w.changes); watered++; }
      }
    }
  }

  // Exact 300ms real game-loop stepping
  const totalTicks = Math.floor((durationSec * 1000) / 300);
  for (let step = 1; step <= totalTicks; step++) {
    const now = startTime + step * 300;

    // 1. Online animal production (real world-actions.mjs)
    const aniProd = world.produceAnimalsOnline(S, { nowMs: now });
    if (aniProd.ok && aniProd.changes) applyChanges(S, aniProd.changes);

    // 2. Steward cycle (real scheduler-actions.mjs)
    const autoCycle = sched.beginAutoFarmCycle(S, { nowMs: now });
    if (autoCycle.ok && autoCycle.changes) {
      cycles++;
      applyChanges(S, autoCycle.changes);
      let hCap = autoCycle.data.harvestCap;
      for (const target of sched.listAutoHarvestCandidates(S)) {
        if (hCap <= 0) break;
        const b = econ.beginFieldHarvest(S, CATALOGS, { plotIndex: target.index, nowMs: now, doubleRoll: rng });
        if (!b.ok) continue;
        applyChanges(S, b.changes);
        const f = econ.finishFieldHarvest(S, CATALOGS, {
          plotIndex: target.index,
          cropKey: b.data.cropKey,
          harvestedCropSell: b.data.harvestedCropSell,
          luckRoll: rng
        });
        if (f.ok) applyChanges(S, f.changes);
        hCap--;
      }
      const wRes = sched.runAutoWater(S, { nowMs: now });
      if (wRes.ok && wRes.changes) {
        applyChanges(S, wRes.changes);
        watered += wRes.data.wateredCount;
      }
      const pRes = sched.runAutoReplant(S, CATALOGS, { nowMs: now, rng });
      if (pRes.ok && pRes.changes) {
        spent += pRes.data.spentCoins;
        planted += pRes.data.plantedCount;
        applyChanges(S, pRes.changes);
      }
      const cRes = sched.runAutoCollectAnimals(S, { nowMs: now });
      if (cRes.ok && cRes.changes) applyChanges(S, cRes.changes);
    }

    // 3. Optional manual player cadence (bulk harvest -> replant -> immediate water OR water-before-replant)
    if (manualCadenceMs > 0 && now - lastManualAt >= manualCadenceMs) {
      lastManualAt = now;
      for (let i = 0; autoLv === 0 && i < S.plots.length; i++) {
        const b = econ.beginFieldHarvest(S, CATALOGS, { plotIndex: i, nowMs: now, doubleRoll: rng });
        if (!b.ok) continue;
        applyChanges(S, b.changes);
        const f = econ.finishFieldHarvest(S, CATALOGS, {
          plotIndex: i,
          cropKey: b.data.cropKey,
          harvestedCropSell: b.data.harvestedCropSell,
          luckRoll: rng
        });
        if (f.ok) applyChanges(S, f.changes);
      }

      const waterAll = () => {
        for (let i = 0; i < S.plots.length; i++) {
          const w = actions.waterFieldPlot(S, { plotIndex: i, nowMs: now });
          if (w.ok) { applyChanges(S, w.changes); watered++; }
        }
      };
      const plantAll = () => {
        for (let i = 0; i < S.plots.length; i++) {
          const p = actions.plantFieldPlot(S, CATALOGS, { plotIndex: i, cropKey, nowMs: now, irrigationRoll: rng });
          if (p.ok) { spent += p.data.cost; planted++; applyChanges(S, p.changes); }
        }
      };

      if (manualWaterImmediately) {
        plantAll();
        waterAll();
      } else {
        waterAll();
        plantAll();
      }

      if (manualCollectAnimals) {
        for (const ak of ["hen", "cow", "bee"]) {
          const c = actions.collectAnimal(S, { animalKey: ak, nowMs: now });
          if (c.ok) applyChanges(S, c.changes);
        }
      }
    }
  }

  const cropUnit = rules.cropMarketUnitPrice(cropKey, S, CROPS, PROD, SEASONS);
  const invValue = (S.inv[cropKey] || 0) * cropUnit;
  const animalValue = S.prod.egg * PROD.egg.v + S.prod.milk * PROD.milk.v + S.prod.honey * PROD.honey.v;

  return {
    name,
    durMin: durationSec / 60,
    cycles,
    harvested: S.stats.harvested,
    planted,
    watered,
    spent,
    coinsLeft: S.coins,
    invCrop: S.inv[cropKey] || 0,
    eggs: S.prod.egg,
    milk: S.prod.milk,
    honey: S.prod.honey,
    invValue,
    animalValue,
    netWorth: S.coins + invValue + animalValue
  };
}

for (const durSec of [600, 1800]) {
  console.log(`\n=== ${durSec / 60}-MINUTE REAL JS CORE SIMULATION (Carrot, 12 plots, 25,000 coins, 300ms ticks) ===`);
  const rows = [
    runScenario({ name: "manual (H->P->W immediate)", durationSec: durSec, autoLv: 0, manualCadenceMs: 15000, manualWaterImmediately: true, manualCollectAnimals: true }),
    runScenario({ name: "manual (H->W->P delayed)", durationSec: durSec, autoLv: 0, manualCadenceMs: 15000, manualWaterImmediately: false, manualCollectAnimals: true }),
    runScenario({ name: "steward Sv.1 alone", durationSec: durSec, autoLv: 1 }),
    runScenario({ name: "steward Sv.1 + plant/water", durationSec: durSec, autoLv: 1, manualCadenceMs: 15000, manualWaterImmediately: true, manualCollectAnimals: false }),
    runScenario({ name: "steward Sv.2", durationSec: durSec, autoLv: 2 }),
    runScenario({ name: "steward Sv.3 (waterCap=4)", durationSec: durSec, autoLv: 3 })
  ];
  console.table(rows);
}

console.log("\n=== UP.irrig VALUE CHECK UNDER STEWARD SV.3 (36 plots, Wheat 8s, 10 min, 300ms ticks) ===");
const irrigRows = [0, 1, 2, 3].map(irrigLv =>
  runScenario({ name: `Sv.3 irrig=${irrigLv}`, durationSec: 600, cropKey: "wheat", openPlots: 36, startCoins: 50000, autoLv: 3, irrigLv })
);
console.table(irrigRows);
