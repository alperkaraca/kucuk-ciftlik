#!/usr/bin/env node
// Reproduce fixed-clock KF-02C.1 behavioral parity audit against the exact KF-02B.2b-R1 baseline (64ab84ed).
// Usage: node scripts/compare-world-baseline.mjs <extracted 64ab84ed baseline directory>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { loadGame as loadNext, createMemoryStorage as makeNextStorage } from "../tests/helpers/game-harness.mjs";

const baselinePath = process.argv[2];
if (!baselinePath) {
  throw new Error("Provide an extracted 64ab84ed99f01fbaf95e7a3db08c2d0d07eeae13 baseline directory.");
}
const root = path.resolve(baselinePath);
const expectedBlobs = {
  "index.html": "0394f349ee6e37cdc678ee8c62ca1d8ce37898d2",
  "src/core/rules.mjs": "49f4ade3114891238985ff06d9fe8b9e6a072116",
  "src/core/actions.mjs": "7ec175b01c27e7db70756a18bee71d2061905a9b",
  "src/core/economy-actions.mjs": "56819f50ea98ea023f32ce56c3555c9dc78bd5ea",
  "src/core/progression-actions.mjs": "12c0172ae05aff307e9ae10291741f3335042e03",
  "tests/helpers/game-harness.mjs": "4f53748f38d4dae42ee13ab2712d3dd2984b8609"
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

function snapshot(g, result, draws, saveLog) {
  const a = g.kf.api;
  const save = a.save();
  return clone({
    state: g.kf.getState(),
    catalogs: g.kf.getCatalogs(),
    saved: g.storage.getItem("ciftlik-v1"),
    saveLogCount: saveLog.length,
    saveLog,
    exported: a.exportSaveCode(),
    save,
    result,
    draws,
    ui: Object.fromEntries(
      ["msg", "coins", "lv", "seaN", "evT", "hotBar", "offBody"].map(id => {
        const e = g.document.getElementById(id);
        return [id, [e.textContent, e.innerHTML, e.classList.contains("on")]];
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
    const g = load({
      startTime: opts.startTime ?? T,
      storage,
      random: () => {
        const v = opts.constant !== undefined ? opts.constant : rng();
        draws.push(v);
        return v;
      }
    });
    try {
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

// 1. Season transitions & delayed tick
for (const season of [0, 1, 2, 3]) {
  for (const delta of [179_999, 180_000, 540_000]) {
    runScenario(`season-${season}-delta-${delta}`, 10 + season, (g, s, a) => {
      s.season = season;
      s.seasonUntil = T + 180_000;
      s.nextEv = T + 999_999;
      s.next = T + 999_999;
      s.nextBulk = T + 999_999;
      g.advance(delta);
      a.tick();
      a.render();
    });
  }
}

// 2. Every event type & blocked/unspawnable branches
for (const rVal of [0.05, 0.279, 0.28, 0.519, 0.52, 0.699, 0.70, 0.849, 0.85, 0.99]) {
  runScenario(`event-r-${rVal}-with-crops`, 100, (g, s, a) => {
    s.plots[0] = { open: true, crop: "wheat", at: T - 2000, dur: 10_000, wet: false };
    s.plots[1] = { open: true, crop: "carrot", at: T - 3000, dur: 20_000, wet: true };
    s.nextEv = T;
    s.seasonUntil = T + 999_999;
    s.next = T + 999_999;
    s.nextBulk = T + 999_999;
    a.tick();
    a.render();
  }, { constant: rVal });

  runScenario(`event-r-${rVal}-no-crops`, 101, (g, s, a) => {
    s.nextEv = T;
    s.seasonUntil = T + 999_999;
    s.next = T + 999_999;
    s.nextBulk = T + 999_999;
    a.tick();
    a.render();
  }, { constant: rVal });
}

// 3. Crow & event expiry + active event blocking
for (const kind of ["crow", "butterfly", "mole", undefined]) {
  runScenario(`crow-expire-${kind}`, 200, (g, s, a) => {
    s.plots[0] = { open: true, crop: "wheat", at: T, dur: 10_000, wet: true };
    s.crow = { i: 0, until: T + 1000, kind };
    s.ev = { k: "fair", until: T + 1000 };
    s.nextEv = T + 1000;
    s.seasonUntil = T + 999_999;
    s.next = T + 999_999;
    s.nextBulk = T + 999_999;
    g.advance(1000);
    a.tick();
    a.render();
  }, { constant: 0.1 });
}

// 4. Online animal production (with care & full cap)
for (const care of [0, 2, 4]) {
  for (const elapsed of [19_999, 20_000, 60_000, 200_000]) {
    runScenario(`animals-care-${care}-dt-${elapsed}`, 300 + care, (g, s, a) => {
      s.up.care = care;
      s.up.coop = 1;
      s.hen = { own: true, eggs: 8, last: T - 50_000 };
      s.cow = { own: true, milk: 1, last: T };
      s.bee = { own: true, honey: 0, last: T };
      s.seasonUntil = T + 999_999;
      s.nextEv = T + 999_999;
      s.next = T + 999_999;
      s.nextBulk = T + 999_999;
      g.advance(elapsed);
      a.tick();
      a.render();
    });
  }
}

// 5. Online & offline passive income + offline catch-up
for (const fund of [0, 1, 5]) {
  for (const awayMs of [29_999, 30_000, 120_000, 3_600_000, 100_000_000]) {
    runScenario(`offline-fund-${fund}-away-${awayMs}`, 400 + fund, (g, s, a) => {
      s.up.fund = fund;
      s.up.care = 1;
      s.hen = { own: true, eggs: 5, last: T - 50_000 };
      s.cow = { own: true, milk: 1, last: T };
      s.bee = { own: true, honey: 0, last: T };
      s.plots[0] = { open: true, crop: "wheat", at: T - 10_000, dur: 8_000, wet: false };
      s.lastSeen = T;
      s.lastPass = T;
      g.advance(awayMs);
      const offRes = a.processOffline();
      a.render();
      return offRes;
    });
  }
}

console.log(`[world-parity] Executed ${total} baseline-vs-candidate scenarios; failures: ${failures.length}`);
if (failures.length > 0) {
  console.error(JSON.stringify(failures.slice(0, 5), null, 2));
  process.exit(1);
}
