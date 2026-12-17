#!/usr/bin/env node
// Reproduce fixed-clock & advancing-clock KF-02C.3 behavioral parity audit against KF-02C.2-R1 baseline (6df8f7ca).
// Usage: node scripts/compare-persistence-baseline.mjs <extracted 6df8f7ca baseline directory>
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { loadGame, createMemoryStorage, createMulberry32 } from "../tests/helpers/game-harness.mjs";

const baselinePath = process.argv[2];
if (!baselinePath) {
  throw new Error("Provide an extracted 6df8f7ca4f0f31ae397d5573bda7b9650cd9a32c baseline directory.");
}
const root = path.resolve(baselinePath);
const expectedBlobs = {
  "index.html": "34f470e17a97787d7ea69d7b2a7573ec93b26f5b",
  "src/core/rules.mjs": "49f4ade3114891238985ff06d9fe8b9e6a072116",
  "src/core/actions.mjs": "7ec175b01c27e7db70756a18bee71d2061905a9b",
  "src/core/economy-actions.mjs": "56819f50ea98ea023f32ce56c3555c9dc78bd5ea",
  "src/core/progression-actions.mjs": "12c0172ae05aff307e9ae10291741f3335042e03",
  "src/core/world-actions.mjs": "ed22348d98af3e654629a7e82f2a5ef06a8b12eb",
  "src/core/scheduler-actions.mjs": "42354e4d6a265ee0a23bf473d92997eec03ea209",
  "tests/helpers/game-harness.mjs": "ed84c523cc3146936522e921815cb61bb89bb6b8"
};

for (const [file, expected] of Object.entries(expectedBlobs)) {
  const bytes = fs.readFileSync(path.join(root, file));
  const actual = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  assert.equal(actual, expected, `Baseline Git blob mismatch: ${file}`);
  if (file.startsWith("src/core/")) {
    const current = fs.readFileSync(new URL("../" + file, import.meta.url));
    assert.deepEqual(current, bytes, `Protected core module changed: ${file}`);
  }
}

// The same browser-like harness executes the verified original HTML and current
// HTML. All six modules used by the original bootstrap were verified byte-for-byte
// above; the original initializer ignores the two extra module arguments.
// This avoids comparing two different Base64 parsers or clock implementations.
const loadBase = opts => loadGame({ ...opts, htmlPath: path.join(root,"index.html") });
const loadNext = opts => loadGame(opts);

const T = 1_760_000_000_000;
const clone = x => JSON.parse(JSON.stringify(x));
let total = 0;
const failures = [];

function instrumentStorage(rawStore, opLog, opts = {}, trace = []) {
  return {
    getItem(k) {
      trace.push(["getItem",k]);
      try {
        if (opts.failOnRead) {
          const error = new Error("Read denied");
          error.name = "SecurityError";
          throw error;
        }
        const v = rawStore.getItem(k);
        opLog.push({ op: "getItem", k, ok: true, found: v !== null });
        return v;
      } catch (e) {
        opLog.push({ op: "getItem", k, ok: false, err: e.name || String(e) });
        throw e;
      }
    },
    setItem(k, v) {
      trace.push(["setItem",k]);
      try {
        rawStore.setItem(k, v);
        opLog.push({ op: "setItem", k, ok: true, value: v });
      } catch (e) {
        opLog.push({ op: "setItem", k, ok: false, value: v, err: e.name || String(e) });
        throw e;
      }
    },
    removeItem(k) {
      trace.push(["removeItem",k]);
      try {
        rawStore.removeItem(k);
        opLog.push({ op: "removeItem", k, ok: true });
      } catch (e) {
        opLog.push({ op: "removeItem", k, ok: false, err: e.name || String(e) });
        throw e;
      }
    },
    clear() { rawStore.clear(); }
  };
}

function captureSnapshot(g, result, draws, opLog, rawStore, trace = []) {
  // Never call an extra save() here — preserve true storage operation log & persisted raw JSON.
  const persistedRaw = rawStore._store.get("ciftlik-v1") ?? null;
  const exported = g.kf.api.exportSaveCode();
  const status = g.kf.getStorageStatus();
  return clone({
    state: g.kf.getState(),
    catalogs: g.kf.getCatalogs(),
    catalogBytes: JSON.stringify(g.kf.getCatalogs()),
    storageStatus: {
      storageBlocked: status.storageBlocked,
      storageLoadError: status.storageLoadError,
      lastSaveError: status.lastSaveError ? (status.lastSaveError.name || status.lastSaveError.message) : null
    },
    persistedRaw,
    opCount: opLog.length,
    opLog,
    exported,
    result,
    draws,
    trace,
    ui: Object.fromEntries(
      ["msg", "saveStatus", "coins", "lv", "offBody", "btnReset"].map(id => {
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
  for (const clockReadStepMs of [0, 5]) {
    compareScenario(name + `-clock${clockReadStepMs}`, seed, fn, { ...opts, clockReadStepMs });
  }
}

function compareScenario(name, seed, fn, opts = {}) {
  total++;
  const pair = [];
  for (const load of [loadBase, loadNext]) {
    const rng = createMulberry32(seed);
    const draws = [];
    const opLog = [];
    const trace = [];
    const rawStore = createMemoryStorage(clone(opts.initialStorage || {}), opts.storageOpts || {});
    const storage = instrumentStorage(rawStore, opLog, opts, trace);
    const g = load({
      startTime: opts.startTime ?? T,
      storage,
      clockReadStepMs: opts.clockReadStepMs,
      onClockRead: value => trace.push(["clock",value]),
      random: () => {
        const v = opts.constant !== undefined ? opts.constant : rng();
        draws.push(v);
        trace.push(["rng",v]);
        return v;
      }
    });
    try {
      const result = fn ? fn(g, g.kf.getState(), g.kf.api, rawStore, opLog, load) : null;
      pair.push(captureSnapshot(g, result, draws, opLog, rawStore, trace));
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

function makePlots(count = 16, open = 4) {
  return Array.from({ length: count }, (_, i) => ({ open: i < open, crop: null, at: 0, dur: 0, wet: false }));
}

// 1. Fresh boot (boot opLog NOT cleared!)
runScenario("boot-fresh", 10, null);

// 2. Boot from valid legacy v1 save (offline progression + migration)
runScenario("boot-v1-offline", 11, null, {
  startTime: T + 180_000,
  initialStorage: {
    "ciftlik-v1": JSON.stringify({
      coins: 350,
      xp: 120,
      plots: makePlots(16, 4),
      hen: { own: true, eggs: 0, last: T },
      up: { fund: 1, care: 1 },
      lastSeen: T,
      lastPass: T,
      seasonUntil: T + 300_000,
      next: T + 300_000,
      nextEv: T + 300_000,
      nextBulk: T + 300_000
    })
  }
});

// 3. Boot from corrupt JSON & schema-invalid storage (preserves raw storage, blocks auto-save)
runScenario("boot-corrupt-json", 12, (g, s, a) => {
  const saveRes = a.save();
  return { saveOk: saveRes.ok, blocked: saveRes.blocked, err: saveRes.error?.message };
}, { initialStorage: { "ciftlik-v1": "{corrupt-json" } });

runScenario("boot-invalid-schema", 13, (g, s, a) => {
  const saveRes = a.save();
  return { saveOk: saveRes.ok, blocked: saveRes.blocked, err: saveRes.error?.message };
}, { initialStorage: { "ciftlik-v1": JSON.stringify({ schemaVersion: 99, plots: makePlots() }) } });

// 4. Valid & invalid save validation error priority + message parity
const invalidPayloads = [
  "",
  "not-base64!!!",
  "{bad",
  JSON.stringify(null),
  '{"__proto__":{"x":1},"plots":[]}',
  JSON.stringify({ schemaVersion: 7, plots: makePlots() }),
  JSON.stringify({ plots: "bad" }),
  JSON.stringify({ plots: makePlots(), set: 2 }),
  JSON.stringify({ plots: makePlots(), coins: -10 }),
  JSON.stringify({ plots: makePlots(), tool: "nonexistent" }),
  JSON.stringify({ plots: makePlots(), farmers: [{ n: "<img src=x>", e: "👩‍🌾", crop: "wheat", q: 1, pay: 10, dur: 1000, until: 1000 }] }),
  JSON.stringify({ plots: makePlots(), farmers: [{ n: "Ayşe\x00Teyze", e: "👩‍🌾", crop: "wheat", q: 1, pay: 10, dur: 1000, until: 1000 }] }),
  JSON.stringify({ plots: makePlots(), gen: [{ k: "gen0", n: "A", e: "🍎", cost: 10, sell: 50, t: 10, lv: 10, pk: "art0", pn: "B", pe: "🫙", pv: 100, need: { missing: 1 } }] })
];
invalidPayloads.forEach((payload, i) => {
  runScenario(`invalid-import-${i}`, 100 + i, (g, s, a) => {
    const res = a.importSaveCode(payload);
    return res;
  });
});

// 5. Consecutive imports with sparse generated IDs, Turkish/Unicode round-trip, and advancing clock
runScenario("import-export-reload-sparse-unicode", 201, (g, s, a) => {
  const richV1 = {
    coins: 4500,
    xp: 90000,
    set: 1,
    plots: makePlots(20, 5),
    gen: [{
      k: "gen9", n: "Güneş Şeftalisi ğüşiöç", e: "🍑", cost: 300, sell: 1500, t: 140, lv: 10,
      pk: "art14", pn: "Güneş Şeftalisi Reçeli", pe: "🫙", pv: 4800, need: { gen9: 2, milk: 1 }
    }],
    inv: { wheat: 3, gen9: 4 },
    prod: { milk: 2, art14: 1 },
    farmers: [{ n: "Ayşe Teyze", e: "👩‍🌾", crop: "art14", q: 1, pay: 6000, dur: 180_000, until: T + 180_000 }],
    lastSeen: T,
    lastPass: T
  };
  g.advance(1500);
  const r1 = a.importSaveCode(JSON.stringify(richV1));
  const code = a.exportSaveCode();
  g.advance(2500);
  const r2 = a.importSaveCode(JSON.stringify({ plots: makePlots(16, 4), coins: 99, gen: [] }));
  g.advance(3500);
  const r3 = a.importSaveCode(code);
  return { r1, r2, r3 };
});

// 6. Write failure on save & import (persisted: false)
runScenario("storage-write-failure-import", 301, (g, s, a, rawStore) => {
  rawStore._failOnSet.value = true;
  const r1 = a.importSaveCode(JSON.stringify({ plots: makePlots(), coins: 777 }));
  g.advance(4000);
  const r2 = a.save({ label: "Otomatik kayıt" });
  return { r1, r2: { ok: r2.ok, err: r2.error?.name } };
});

// 7. Full reset: success & storage remove/write failure
runScenario("full-reset-success", 401, (g, s, a) => {
  a.evolve(10);
  g.advance(5000);
  a.performFullReset();
});

runScenario("full-reset-storage-failures", 402, (g, s, a, rawStore) => {
  a.evolve(10);
  rawStore._failOnRemove.value = true;
  rawStore._failOnSet.value = true;
  g.advance(5000);
  a.performFullReset();
});

// 8. Reload persistence continuity across two boot instances
runScenario("reload-continuity", 501, (g, s, a, rawStore, opLog, load) => {
  s.coins = 888;
  a.evolve(10);
  a.save();
  const persisted = rawStore.getItem("ciftlik-v1");
  const nextStore = createMemoryStorage({ "ciftlik-v1": persisted });
  const g2 = load({ startTime: T + 2000, storage: nextStore, random: () => 0.25 });
  try {
    return {
      reloadedCoins: g2.kf.getState().coins,
      reloadedGenLen: g2.kf.getState().gen.length,
      reloadedCropsLen: Object.keys(g2.kf.getCatalogs().CROPS).length,
      reloadedBlocked: g2.kf.getStorageStatus().storageBlocked
    };
  } finally {
    g2.dispose();
  }
});

// R1: browser Base64 edge cases and rejection atomicity.
const minimalJson = JSON.stringify({plots:makePlots(),coins:777});
const b64 = Buffer.from(minimalJson).toString("base64");
const codecCases = [
  Buffer.from("\uFEFF" + minimalJson).toString("base64"),
  "\uFEFF" + minimalJson,
  Buffer.from([0xc0,0xaf]).toString("base64"),
  b64.slice(0,4) + "!" + b64.slice(4),
  b64.replace(/=+$/, ""),
  b64.match(/.{1,8}/g).join(" \n"),
  b64 + "====",
  Buffer.from("null").toString("base64"),
  Buffer.from(JSON.stringify({plots:makePlots(),coins:123,theme:"dark"})).toString("base64")
];
codecCases.forEach((payload,i)=>runScenario(`codec-${i}`,601+i,(g,s,a)=>a.importSaveCode(payload)));

// Per-operation failure isolation, corrupt/valid boot, forced recovery, and reset confirmation.
for (const raw of [undefined,"{corrupt",minimalJson]) {
  for (const failure of ["read","write","remove","write-remove"]) {
    const opts = {
      initialStorage: raw === undefined ? {} : {"ciftlik-v1":raw},
      failOnRead: failure === "read",
      storageOpts: {failOnSet:failure.includes("write"),failOnRemove:failure.includes("remove")}
    };
    runScenario(`storage-${String(raw)}-${failure}`,701,(g,s,a,rawStore)=>{
      const blockedAtBoot=g.kf.getStorageStatus().storageBlocked;
      const invalid=a.importSaveCode("{bad");
      const recovered=a.importSaveCode(minimalJson);
      const button=g.document.getElementById("btnReset");
      const storageBefore=rawStore._store.get("ciftlik-v1");
      button.click();
      const firstClick={label:button.textContent,coins:g.kf.getState().coins,
        storageUnchanged:rawStore._store.get("ciftlik-v1")===storageBefore};
      button.click();
      return {blockedAtBoot,invalid,recovered,firstClick};
    },opts);
  }
}
runScenario("catalog-reference-identity",801,(g,s,a)=>{
  const before=g.kf.getCatalogs();
  a.evolve(10);
  const after=g.kf.getCatalogs();
  const gen=g.kf.getState().gen[0];
  const appendedIdentity=after.CROPS[gen.k]===gen;
  a.importSaveCode(minimalJson);
  const clean=g.kf.getCatalogs();
  return {appendedIdentity,crops:before.CROPS===clean.CROPS,
    products:before.PROD===clean.PROD,recipes:before.RECIPES===clean.RECIPES,
    newToolList:before.toolList!==clean.toolList};
});
runScenario("error-throttling-exact-boundaries",802,(g,s,a,store)=>{
  store._failOnSet.value=true;
  const messages=[];
  for(const ms of [0,2999,1,1,3001]){
    g.advance(ms);
    g.document.getElementById("msg").textContent="sentinel";
    const res=a.save();
    messages.push({ok:res.ok,msg:g.document.getElementById("msg").textContent,
      status:g.document.getElementById("saveStatus").textContent});
  }
  return messages;
});
const validationCases=[
  {schemaVersion:99,plots:[]}, {plots:makePlots(),coins:1e15},
  {plots:makePlots(),coins:1e15+1}, {plots:makePlots(),xp:-1},
  {plots:makePlots(),lastSeen:-1,tool:"bad"}, {plots:makePlots(),season:1000000},
  {plots:makePlots(),hen:{own:true,eggs:-1,last:0}}, {plots:makePlots(),gh:{own:true,plots:[]}},
  {plots:makePlots(),farmers:[] , tab:"invalid"}, {plots:makePlots(),daily:{streak:100001}},
  {plots:makePlots(),achTier:{lvl:10001}}, {plots:makePlots(),ev:{k:"invalid",until:T}},
  {plots:makePlots(),crow:{kind:"invalid",i:0,until:T}}, {plots:makePlots(),autoOn:0}
];
validationCases.forEach((raw,i)=>runScenario(`validation-boundary-${i}`,901+i,(g,s,a)=>a.validateAndMigrateSave(raw)));

console.log(`[persistence-parity] Executed ${total} baseline-vs-candidate scenarios; failures: ${failures.length}`);
if (failures.length > 0) {
  console.error(JSON.stringify(failures.slice(0, 5), null, 2));
  process.exit(1);
}
