// KF-03D.0: the synthetic save library and what the CURRENT release (6d83f41) does with each save.
// Plan: strategy/KF-03D_plan.md §6.4, §11.2. Nothing here changes the game; it pins today's
// behaviour so that KF-03D.2 can show it only adds a field.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMemoryStorage, farmText } from "./helpers/game-harness.mjs";
import { loadBase } from "./helpers/core-driver.mjs";
import { buildAll, buildManifest, manifestText, sha256, FEATURES, SAVES_DIR, GAME_COMMIT } from "./helpers/synthetic-saves.mjs";
import * as saveState from "../src/core/save-state.mjs";

const read = file => fs.readFileSync(path.join(SAVES_DIR, file), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const byId = Object.fromEntries(manifest.saves.map(s => [s.id, s]));
const rawOf = id => {
  const entry = byId[id];
  const text = read(entry.file);
  return entry.kind === "code" ? saveState.decodeSaveCode(text).parsed : JSON.parse(text);
};
const validate = raw => loadBase().validate(JSON.parse(JSON.stringify(raw)));
const json = v => JSON.stringify(v);
const withoutRng = ({ rng, ...rest }) => rest;
// Since KF-03D.2 a well-formed field is kept (plan §4.3); every other variant is still left out.
const KEEPS_RNG = ["rng-valid", "rng-valid-with-history", "rng-unknown-stream", "rng-extra-keys", "rng-exhausted"];

// --- the library itself --------------------------------------------------------------------

test("synthetic saves: the manifest lists every file in the folder and nothing else", () => {
  const onDisk = fs.readdirSync(SAVES_DIR).filter(f => f !== "manifest.json" && f !== "legacy-entries.json" && !f.startsWith(".")).sort();
  const listed = manifest.saves.map(s => s.file).sort();
  assert.deepEqual(onDisk, listed, "a save without a manifest entry (or an entry without a file) breaks this test");
  assert.equal(new Set(manifest.saves.map(s => s.id)).size, manifest.saves.length, "ids are unique");
  assert.equal(new Set(listed).size, listed.length);
});

test("synthetic saves: every entry is marked synthetic and the files match their recorded hash and size", () => {
  assert.equal(manifest.synthetic, true);
  assert.equal(manifest.manifestVersion, 1);
  assert.equal(manifest.generatedWith, GAME_COMMIT);
  assert.ok(manifest.saves.length >= 30);
  for (const s of manifest.saves) {
    assert.equal(s.synthetic, true, s.id);
    assert.ok(["6d83f41", "34b788e", "e6722b1"].includes(s.generatedWith), s.id);
    assert.equal(s.family === "legacy-release", s.generatedWith !== GAME_COMMIT, `${s.id}: only older-release saves name an older commit`);
    assert.ok(Number.isInteger(s.seed), `${s.id} has a seed`);
    assert.ok(s.notes && s.family, `${s.id} says what it is`);
    const text = read(s.file);
    assert.equal(sha256(text), s.sha256, `${s.id}: file changed after it was generated`);
    assert.equal(Buffer.byteLength(text), s.bytes, s.id);
  }
});

test("synthetic saves: the feature tags in the manifest are true of the saves", () => {
  for (const s of manifest.saves) {
    const raw = rawOf(s.id);
    const actual = Object.entries(FEATURES).filter(([, check]) => check(raw)).map(([name]) => name);
    assert.deepEqual(actual, s.features, `${s.id}: manifest claims ${s.features} but the save shows ${actual}`);
  }
  // The coverage the plan asks for (§6.4): new farm; levels 10/50/300; evolved; steward; events; v1; code; rng variants.
  const all = new Set(manifest.saves.flatMap(s => s.features));
  for (const need of ["new-farm", "level-10+", "level-50+", "level-300+", "evolved-gen", "steward-on", "event-active", "critter-active", "bulk-order-open", "farmer-order-open", "animals", "greenhouse", "land-set-1+", "v1-format", "has-rng-field"]) {
    assert.ok(all.has(need), `no synthetic save covers ${need}`);
  }
  assert.ok(manifest.saves.some(s => s.kind === "code"), "an export code is present");
  assert.ok(manifest.saves.filter(s => s.family === "rng-variant").length >= 19, "rng variants cover every row of plan §4.3");
});

test("synthetic saves: generation is deterministic and uses neither the real clock nor Math.random", t => {
  const boom = () => { throw new Error("generator touched the real clock or randomness"); };
  t.mock.method(Date, "now", boom);
  t.mock.method(Math, "random", boom);
  const a = buildAll();
  const b = buildAll();
  assert.deepEqual(a.map(e => [e.id, e.text]), b.map(e => [e.id, e.text]));
  assert.equal(manifestText(buildManifest(a)), manifestText(buildManifest(b)));
  assert.deepEqual(a.map(e => e.file).sort(), manifest.saves.filter(s => s.family !== "legacy-release").map(s => s.file).sort(), "the generator and the folder agree on the file list");
});

test("synthetic saves: no save holds a field outside the game's own state, and none holds an address", () => {
  const known = new Set(Object.keys(loadBase().state));
  known.add("rng"); known.add("ev"); known.add("crow");
  for (const s of manifest.saves) {
    const raw = rawOf(s.id);
    for (const key of Object.keys(raw)) {
      if (s.features.includes("v1-format")) continue;
      assert.ok(known.has(key), `${s.id} has an unknown top-level key ${key}`);
    }
    for (const f of raw.farmers || []) assert.equal(typeof f.n, "string");
  }
  for (const file of fs.readdirSync(SAVES_DIR).filter(f => !f.startsWith("."))) {
    assert.doesNotMatch(read(file), /[\w.-]+@[\w-]+\.(com|org|net|io|dev|app)\b|https?:\/\//, `${file} holds an address`);
  }
});

// --- today's release loads them ------------------------------------------------------------

test("synthetic saves: the current validator accepts every save except the one with an unsafe key", () => {
  for (const s of manifest.saves) {
    const res = validate(rawOf(s.id));
    if (s.id === "rng-unsafe-key") {
      assert.equal(res.ok, false, "today an own __proto__ key anywhere refuses the whole save");
      continue;
    }
    assert.equal(res.ok, true, `${s.id}: ${res.error}`);
    assert.equal(res.state.schemaVersion, 2, s.id);
    assert.equal("rng" in res.state, KEEPS_RNG.includes(s.id), `${s.id}: only a well-formed rng field is kept`);
  }
});

test("synthetic saves: an rng field of any shape leaves progress exactly as without it", () => {
  const plain = validate(rawOf("level-10"));
  assert.equal(plain.ok, true);
  for (const s of manifest.saves.filter(x => x.family === "rng-variant" && x.id !== "rng-unsafe-key")) {
    const res = validate(rawOf(s.id));
    assert.equal(json(withoutRng(res.state)), json(plain.state), `${s.id}: progress changed`);
    assert.equal(res.migratedFrom, plain.migratedFrom, s.id);
  }
});

test("synthetic saves: validated state is stable under a second validation and a serialize round trip", () => {
  for (const s of manifest.saves) {
    if (s.id === "rng-unsafe-key") continue;
    const once = validate(rawOf(s.id));
    const twice = validate(once.state);
    assert.equal(json(twice.state), json(once.state), `${s.id}: validating twice differs`);
    const back = saveState.decodeSaveCode(saveState.encodeSaveCode(once.state));
    assert.equal(back.ok, true);
    assert.equal(json(validate(back.parsed).state), json(once.state), `${s.id}: export and import differs`);
  }
});

test("synthetic saves: first-release layouts migrate from version 1 and keep the progress they hold", () => {
  for (const [legacy, current] of [["level-10-v1-format", "level-10"], ["level-50-v1-format", "level-50"]]) {
    const old = validate(rawOf(legacy));
    const now = validate(rawOf(current));
    assert.equal(old.ok, true, legacy);
    assert.equal(old.migratedFrom, 1, legacy);
    assert.equal(now.migratedFrom, 2);
    for (const key of ["coins", "xp", "set", "up", "inv", "prod", "gen", "plots", "quests", "farmers", "hen", "cow", "bee", "season"]) {
      assert.deepEqual(old.state[key], now.state[key], `${legacy}: ${key}`);
    }
    // Fields the first release did not have are filled with defaults.
    for (const key of ["stats", "gh", "daily", "achTier"]) assert.ok(old.state[key], `${legacy}: ${key} defaulted`);
  }
});

test("synthetic saves: export codes decode to the save they were made from", () => {
  for (const [code, source] of [["level-10-export-code", "level-10"], ["steward-farm-export-code", "steward-farm"], ["level-10-v1-export-code", "level-10-v1-format"]]) {
    const decoded = saveState.decodeSaveCode(read(byId[code].file));
    assert.equal(decoded.ok, true, code);
    assert.equal(json(validate(decoded.parsed).state), json(validate(rawOf(source)).state), `${code} matches ${source}`);
  }
});

test("synthetic saves: the live page imports an export code and keeps the player's progress", () => {
  const g = loadGame({ seed: 5, compat: true });
  try {
    const res = g.kf.api.importSaveCode(read(byId["steward-farm-export-code"].file).trim());
    assert.equal(res.ok, true, res.error);
    const want = validate(rawOf("steward-farm")).state;
    const got = g.kf.getState();
    for (const key of ["coins", "xp", "set", "gen", "inv", "up", "hen", "cow", "bee", "gh"]) assert.deepEqual(got[key], want[key], key);
    assert.equal("rng" in got, false);
  } finally { g.dispose(); }
});

// --- the page, booted from a stored save, then saving again -----------------------------------

const KEY = saveState.SAVE_STORAGE_KEY;
function boot(id, options) {
  const storage = createMemoryStorage({ [KEY]: read(byId[id].file) });
  return { g: loadGame({ seed: 9, storage, ...options }), storage };
}

test("synthetic saves: the page boots from an rng-bearing save, keeps progress, and its next save keeps only a well-formed field", () => {
  const want = validate(rawOf("level-10")).state;
  for (const id of ["rng-valid", "rng-valid-with-history", "rng-unknown-stream", "rng-exhausted", "rng-unknown-alg", "rng-oversize", "rng-string", "rng-null", "rng-array", "rng-empty-object"]) {
    // What the page keeps without drawing from it; production mode is in page-rng.test.mjs.
    const { g, storage } = boot(id, { compat: true });
    try {
      assert.equal(g.kf.getStorageStatus().storageBlocked, false, id);
      assert.equal(g.kf.getStorageStatus().storageLoadError, null, id);
      const s = g.kf.getState();
      for (const key of ["coins", "xp", "gen", "inv", "up", "plots"]) assert.deepEqual(s[key], want[key], `${id}: ${key}`);
      g.kf.api.save();
      const saved = JSON.parse(farmText(storage));
      const kept = KEEPS_RNG.includes(id) ? validate(rawOf(id)).state.rng : undefined;
      assert.deepEqual(saved.rng, kept, `${id}: the saved rng field`);
      assert.equal(saved.xp, want.xp, id);
    } finally { g.dispose(); }
  }
});

test("synthetic saves: a save with an unsafe key blocks the page and is left in storage untouched", () => {
  const { g, storage } = boot("rng-unsafe-key");
  try {
    const status = g.kf.getStorageStatus();
    assert.equal(status.storageBlocked, true);
    assert.ok(status.storageLoadError);
    g.kf.api.save();
    assert.equal(farmText(storage), read("rng-unsafe-key.json"), "the refused record is protected, not overwritten");
  } finally { g.dispose(); }
});

test("synthetic saves: every game-state save boots the live page without a load error", () => {
  for (const s of manifest.saves.filter(x => x.family === "game-state" || x.family === "legacy-format")) {
    const { g } = boot(s.id);
    try {
      const status = g.kf.getStorageStatus();
      assert.equal(status.storageBlocked, false, s.id);
      assert.equal(status.storageLoadError, null, s.id);
      assert.equal(g.kf.getState().xp, rawOf(s.id).xp, s.id);
    } finally { g.dispose(); }
  }
});

// --- saves written by older releases (capture-legacy-saves.mjs) -------------------------------

test("legacy saves: both older releases are represented, each with the same scenarios", () => {
  const legacy = manifest.saves.filter(s => s.family === "legacy-release");
  for (const sha of ["34b788e", "e6722b1"]) {
    const ids = legacy.filter(s => s.generatedWith === sha).map(s => s.id.replace(`@${sha}`, "")).sort();
    assert.deepEqual(ids, ["events-and-orders", "level-10", "level-10-export-code", "level-50", "new-farm", "steward-farm", "steward-farm-export-code"], sha);
  }
  assert.equal(JSON.parse(read("legacy-entries.json")).length, legacy.length, "legacy-entries.json and the manifest agree");
});

test("legacy saves: today's validator loads every one, keeps their progress and drops nothing it knows", () => {
  for (const s of manifest.saves.filter(x => x.family === "legacy-release")) {
    const raw = rawOf(s.id);
    const res = validate(raw);
    assert.equal(res.ok, true, `${s.id}: ${res.error}`);
    for (const key of ["coins", "xp", "set", "up", "inv", "prod", "gen", "quests", "season"]) assert.deepEqual(res.state[key], raw[key], `${s.id}: ${key}`);
    assert.equal(json(res.state.plots), json(raw.plots), `${s.id}: plots`);
  }
});

test("legacy saves: the live page boots from each state file and each export code imports", () => {
  for (const s of manifest.saves.filter(x => x.family === "legacy-release")) {
    if (s.kind === "state") {
      const { g } = boot(s.id);
      try {
        assert.equal(g.kf.getStorageStatus().storageBlocked, false, s.id);
        assert.equal(g.kf.getState().xp, rawOf(s.id).xp, s.id);
      } finally { g.dispose(); }
    } else {
      const g = loadGame({ seed: 4 });
      try {
        const res = g.kf.api.importSaveCode(read(s.file).trim());
        assert.equal(res.ok, true, `${s.id}: ${res.error}`);
        assert.equal(g.kf.getState().xp, rawOf(s.id).xp, s.id);
      } finally { g.dispose(); }
    }
  }
});

test("legacy saves: the two older releases wrote the same layout as today's (schema 2, same top-level keys)", () => {
  const today = new Set(Object.keys(rawOf("level-10")));
  for (const s of manifest.saves.filter(x => x.family === "legacy-release" && x.kind === "state")) {
    const keys = new Set(Object.keys(rawOf(s.id)));
    for (const k of keys) assert.ok(today.has(k) || k === "ev" || k === "crow", `${s.id} has ${k}, which today's saves do not`);
    for (const k of today) assert.ok(keys.has(k), `${s.id} lacks ${k}`);
  }
});

test("known incompatibilities: each recorded case is real in the save, and none is hidden", () => {
  const listed = manifest.knownIncompatibilities;
  assert.deepEqual(listed.map(x => x.save).sort(), ["quest-types", "rng-unsafe-key"]);
  const q = rawOf("quest-types").quests.map(x => x.t);
  assert.ok(q.includes("collect") && q.includes("craft"), "quest-types holds the quests 34b788e cannot load");
  assert.deepEqual(listed.find(x => x.save === "quest-types").blockedBy, ["34b788e"]);
  assert.equal(validate(rawOf("quest-types")).ok, true, "today's release loads it");
  for (const x of listed) assert.ok(byId[x.save], `${x.save} is a save in the library`);
});
