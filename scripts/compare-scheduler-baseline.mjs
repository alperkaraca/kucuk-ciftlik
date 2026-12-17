#!/usr/bin/env node
// Reproduce fixed-clock KF-02C.2 behavioral parity audit against the exact KF-02C.1 baseline (9f050fae).
// Usage: node scripts/compare-scheduler-baseline.mjs <extracted 9f050fae baseline directory>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { loadGame as loadNext, createMemoryStorage as makeNextStorage } from "../tests/helpers/game-harness.mjs";
import * as rules from "../src/core/rules.mjs";

const baselinePath = process.argv[2];
if (!baselinePath) {
  throw new Error("Provide an extracted 9f050fae1f81d985fa86b19d1700f524b1f94571 baseline directory.");
}
const root = path.resolve(baselinePath);
const expectedBlobs = {
  "index.html": "f8479f2b0f92e69d8ae33fb30c53ee87d9002cf7",
  "src/core/rules.mjs": "49f4ade3114891238985ff06d9fe8b9e6a072116",
  "src/core/actions.mjs": "7ec175b01c27e7db70756a18bee71d2061905a9b",
  "src/core/economy-actions.mjs": "56819f50ea98ea023f32ce56c3555c9dc78bd5ea",
  "src/core/progression-actions.mjs": "12c0172ae05aff307e9ae10291741f3335042e03",
  "src/core/world-actions.mjs": "ed22348d98af3e654629a7e82f2a5ef06a8b12eb",
  "tests/helpers/game-harness.mjs": "48ac3a2c7a79f12b434ffeaddb825bfa3357c43f"
};

for (const [file, expected] of Object.entries(expectedBlobs)) {
  const bytes = fs.readFileSync(path.join(root, file));
  const actual = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  assert.equal(actual, expected, `Baseline Git blob mismatch: ${file}`);
}

const { loadGame: loadBase, createMulberry32, createMemoryStorage: makeBaseStorage } = await import(
  pathToFileURL(path.join(root, "tests/helpers/game-harness.mjs")).href
);

const T = 1_760_000_000_000;
const clone = x => JSON.parse(JSON.stringify(x));
let total = 0;
const failures = [];

function wrapStorage(storage, saveLog) {
  return {
    getItem: k => storage.getItem(k),
    removeItem: k => storage.removeItem(k),
    clear: () => storage.clear(),
    setItem(k, v) {
      saveLog.push(v);
      storage.setItem(k, v);
    }
  };
}

// IMPORTANT: Do NOT call a trailing save() here; preserve exact intermediate saveLog and persisted state.
function snapshot(g, result, draws, saveLog) {
  const a = g.kf.api;
  return clone({
    state: g.kf.getState(),
    catalogs: g.kf.getCatalogs(),
    persisted: g.storage.getItem("ciftlik-v1"),
    saveLogCount: saveLog.length,
    saveLog,
    exported: a.exportSaveCode(),
    result,
    draws,
    ui: Object.fromEntries(
      ["msg", "coins", "lv", "farmers", "inv", "qAuto"].map(id => {
        const e = g.document.getElementById(id);
        return [id, [e.textContent, e.innerHTML, e.disabled]];
      })
    )
  });
}

function findDiff(a, b, p = "") {
  if (Object.is(a, b)) return null;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return [p, a, b];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = findDiff(a[k], b[k], `${p}.${k}`);
    if (d) return d;
  }
  return null;
}

function runScenario(name, seed, fn, opts = {}) {
  total++;
  const pair = [];
  for (const [load, makeStore] of [[loadBase, makeBaseStorage], [loadNext, makeNextStorage]]) {
    const rng = createMulberry32(seed);
    const draws = [];
    const saveLog = [];
    const rawStore = makeStore(opts.initialStorage || {}, opts.storageOpts || {});
    const storage = wrapStorage(rawStore, saveLog);
    let g;
    g = load({
      startTime: opts.startTime ?? T,
      storage,
      random: () => {
        const v = opts.constant !== undefined ? opts.constant : rng();
        draws.push(v);
        if (g && opts.advanceOnDrawMs) g.advance(opts.advanceOnDrawMs);
        return v;
      }
    });
    try {
      // Clear boot-time logs/draws before executing the test scenario
      saveLog.length = 0;
      draws.length = 0;
      const result = fn(g, g.kf.getState(), g.kf.api);
      pair.push(snapshot(g, result, draws, saveLog));
    } catch (e) {
      pair.push({ error: String(e), stack: e.stack });
    } finally {
      g.dispose();
    }
  }
  if (pair.some(p => p.error)) {
    failures.push({ name, seed, errors: pair.map(p => p.error) });
    return;
  }
  const diff = findDiff(pair[0], pair[1]);
  if (diff) failures.push({ name, seed, diff });
}

// 1. Auto-farm levels 0..3, autoOn true/false, exact & delayed thresholds, empty vs ripe
for (const autoLv of [0, 1, 2, 3]) {
  for (const autoOn of [true, false]) {
    for (const dt of [2499, 2500, 3999, 4000, 5999, 6000, 30000]) {
      runScenario(`auto-lv${autoLv}-on${autoOn}-dt${dt}`, 10 + autoLv * 3 + (autoOn ? 1 : 0), (g, s, a) => {
        s.up.auto = autoLv;
        s.up.irrig = 2;
        s.autoOn = autoOn;
        s.gh.own = true;
        s.coins = 15;
        s.tool = "wheat";
        s.lastAuto = T;
        s.plots[0] = { open: true, crop: "wheat", at: T - 20_000, dur: 8_000, wet: false };
        s.plots[1] = { open: true, crop: "wheat", at: T - 20_000, dur: 8_000, wet: true };
        s.plots[2] = { open: true, crop: null, at: 0, dur: 0, wet: false };
        s.plots[3] = { open: true, crop: "carrot", at: T, dur: 20_000, wet: false };
        s.gh.plots[0] = { crop: "wheat", at: T - 20_000, dur: 8_000, wet: true };
        s.gh.plots[1] = { crop: null, at: 0, dur: 0, wet: true };
        s.seasonUntil = T + 999_999;
        s.nextEv = T + 999_999;
        s.nextBulk = T + 999_999;
        s.next = T + 999_999;
        g.advance(dt);
        a.tick();
        a.render();
      });
    }
  }
}

// 2. Auto-harvest triggering quest completion + Lv10 evolution + replant
for (const seed of [101, 102, 103]) {
  runScenario(`auto-harvest-quest-evolve-${seed}`, seed, (g, s, a) => {
    s.xp = rules.levelThreshold(10) - 5;
    s.coins = 10;
    s.up.auto = 3;
    s.up.luck = 2;
    s.autoOn = true;
    s.gh.own = true;
    s.tool = "wheat";
    s.lastAuto = T - 10_000;
    s.plots[0] = { open: true, crop: "wheat", at: T - 20_000, dur: 8_000, wet: false };
    s.plots[1] = { open: true, crop: "wheat", at: T - 20_000, dur: 8_000, wet: false };
    s.gh.plots[0] = { crop: "wheat", at: T - 20_000, dur: 8_000, wet: true };
    s.quests = [{ t: "harvest", k: "wheat", n: 1, p: 0, r: 100 }];
    s.seasonUntil = T + 999_999;
    s.nextEv = T + 999_999;
    s.nextBulk = T + 999_999;
    s.next = T + 999_999;
    a.tick();
    a.render();
  });
}

// 3. Auto-replant with water tool and empty/nothing-to-do cycle (lastAuto still updates, no save)
for (const tool of ["water", "wheat"]) {
  runScenario(`auto-noop-tool-${tool}`, 200, (g, s, a) => {
    s.up.auto = 2;
    s.autoOn = true;
    s.tool = tool;
    s.coins = 0;
    s.lastAuto = T - 5000;
    s.seasonUntil = T + 999_999;
    s.nextEv = T + 999_999;
    s.nextBulk = T + 999_999;
    s.next = T + 999_999;
    a.tick();
    a.render();
  });
}

// 4. Normal farmer & bulk merchant spawning across animal ownership, call levels, duplicates, capacity, and expiry
for (const callLv of [0, 1, 2]) {
  for (const animals of [false, true]) {
    for (const seed of [301, 302, 303, 304]) {
      runScenario(`orders-call${callLv}-ani${animals}-s${seed}`, seed, (g, s, a) => {
        s.up.call = callLv;
        s.xp = animals ? rules.levelThreshold(4) : 0;
        s.hen.own = animals;
        s.cow.own = animals;
        s.bee.own = animals;
        s.farmers = [
          { n: "Ayşe Teyze", e: "👩‍🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: T - 1 },
          { n: "Hasan Usta", e: "👨‍🌾", crop: "wheat", q: 1, pay: 18, dur: 120000, until: T + 60_000 }
        ];
        s.seasonUntil = T + 999_999;
        s.nextEv = T + 999_999;
        s.nextBulk = T;
        s.next = T;
        a.tick();
        // Run a second tick when bulk is already active and another farmer spawns or collides
        g.advance(20_000);
        s.nextBulk = g.now;
        s.next = g.now;
        a.tick();
        a.render();
      });
    }
  }
}

// 5. Combined full tick: expiry + season + animals + crow + event + passive + auto-farm + bulk + farmer
for (const seed of [501, 502, 503]) {
  runScenario(`full-combined-tick-${seed}`, seed, (g, s, a) => {
    s.xp = rules.levelThreshold(5);
    s.coins = 500;
    s.up.auto = 2;
    s.up.fund = 2;
    s.up.call = 1;
    s.up.care = 1;
    s.autoOn = true;
    s.hen = { own: true, eggs: 0, last: T };
    s.cow = { own: true, milk: 0, last: T };
    s.plots[0] = { open: true, crop: "wheat", at: T - 20_000, dur: 8_000, wet: false };
    s.plots[1] = { open: true, crop: "carrot", at: T, dur: 30_000, wet: false };
    s.crow = { i: 1, until: T + 5000, kind: "crow" };
    s.ev = { k: "fair", until: T + 5000 };
    s.farmers = [{ n: "Zeynep", e: "🧑‍🌾", crop: "wheat", q: 1, pay: 14, dur: 120000, until: T + 1000 }];
    s.seasonUntil = T + 5000;
    s.nextEv = T + 5000;
    s.lastPass = T;
    s.lastAuto = T;
    s.nextBulk = T + 5000;
    s.next = T + 5000;
    g.advance(25_000);
    a.tick();
    a.render();
  });
}

// 6. Advancing clock: order expiry must be sampled AFTER the creation RNG draws,
// while next/nextBulk remain anchored to tick-start time. Fixed clocks hide this regression.
for (const seed of [601, 602, 603]) {
  for (const animals of [false, true]) {
    for (const method of ["spawnBulk", "spawnFarmer"]) {
      runScenario(`advancing-clock-${method}-ani${animals}-s${seed}`, seed, (g, s, a) => {
        s.farmers = [];
        s.hen.own = s.cow.own = s.bee.own = animals;
        if (animals) s.xp = rules.levelThreshold(6);
        a[method]();
        a.render();
      }, { advanceOnDrawMs: 5 });
    }
  }
}
for (const mode of ["both", "bulk-blocked", "duplicate", "capacity"]) {
  for (const animals of [false, true]) {
    runScenario(`advancing-clock-tick-${mode}-ani${animals}`, 610, (g, s, a) => {
      s.farmers = [];
      const order = (n, bulk = false) => ({ n, e: "🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: T + 60000, ...(bulk ? { bulk: true } : {}) });
      if (mode === "bulk-blocked") s.farmers.push(order("Tüccar Cemil", true));
      if (mode === "duplicate") s.farmers.push(order("Ayşe Teyze"));
      if (mode === "capacity") s.farmers.push(order("Ayşe Teyze"), order("Hasan Usta"), order("Zeynep"));
      s.hen.own = s.cow.own = s.bee.own = animals;
      s.up.call = 0;
      s.seasonUntil = s.nextEv = T + 999999;
      s.nextBulk = s.next = T;
      a.tick();
      a.render();
    }, { constant: 0.1, advanceOnDrawMs: 5 });
  }
}

console.log(`[scheduler-parity] Executed ${total} baseline-vs-candidate scenarios; failures: ${failures.length}`);
if (failures.length > 0) {
  console.error(JSON.stringify(failures.slice(0, 5), null, 2));
  process.exit(1);
}
