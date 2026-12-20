// KF-03D.0: the synthetic save library (plan §6.4). Every save is produced here, by the real core
// flow, from a fixed seed and a fixed clock. No real player save is read, copied or imitated.
//
// `buildAll()` is deterministic and has no clock of its own. The files in tests/fixtures/saves/ are
// FROZEN at the commit named in the manifest: they stand for what that release wrote. Later stages
// must not regenerate them to follow a schema change; they add new fixtures next to them.
//
//   node tests/helpers/synthetic-saves.mjs            write the files and the manifest
//   node tests/helpers/synthetic-saves.mjs --check    compare the files with a fresh build
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDriver, createMulberry32, freshState, loadBase, NOW, clone } from "./core-driver.mjs";
import * as rules from "../../src/core/rules.mjs";
import * as saveState from "../../src/core/save-state.mjs";

export const GENERATOR_VERSION = 1;
export const GAME_COMMIT = "6d83f41";
export const SAVES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/saves");

const sha256 = text => crypto.createHash("sha256").update(text).digest("hex");

// --- feature tags: each is a claim the test re-checks against the save itself ---------------
export const FEATURES = {
  "new-farm": s => s.xp === 0 && s.gen.length === 0 && s.plots.every(p => !p.crop),
  "level-10+": s => rules.playerLevel(s.xp) >= 10,
  "level-50+": s => rules.playerLevel(s.xp) >= 50,
  "level-300+": s => rules.playerLevel(s.xp) >= 300,
  "evolved-gen": s => Array.isArray(s.gen) && s.gen.length > 0,
  "steward-on": s => s.autoOn === true && (s.up?.auto || 0) > 0,
  "event-active": s => Boolean(s.ev),
  "critter-active": s => Boolean(s.crow),
  "bulk-order-open": s => (s.farmers || []).some(f => f && f.bulk),
  "farmer-order-open": s => (s.farmers || []).some(f => f && !f.bulk),
  "animals": s => Boolean(s.hen?.own && s.cow?.own && s.bee?.own),
  "greenhouse": s => Boolean(s.gh?.own),
  "growing-plots": s => s.plots.some(p => p.crop),
  "quests": s => Array.isArray(s.quests) && s.quests.length > 0,
  "land-set-1+": s => (s.set || 0) >= 1,
  "v1-format": s => s.schemaVersion === undefined,
  "has-rng-field": s => s.rng !== undefined
};

// --- states -----------------------------------------------------------------------------------
function played({ seed, level, ticks = 0, extra }) {
  const state = freshState({ coins: 5000 });
  const d = createDriver({ state, source: createMulberry32(seed) });
  d.flow.ensureQuests();
  if (level > 1) d.flow.grantXp(rules.levelThreshold(level) - state.xp);
  extra?.(d.state, d);
  for (let i = 0; i < ticks; i++) {
    d.clock.ms += 300;
    d.flow.tick();
  }
  return d.state;
}

const withHen = s => { s.hen = { own: true, eggs: 3, last: NOW }; s.cow = { own: true, milk: 2, last: NOW }; s.bee = { own: true, honey: 1, last: NOW }; };

function baseStates() {
  return {
    "new-farm": { seed: 0, notes: "Default state of a first visit", state: freshState() },
    "level-10": { seed: 101, notes: "Level 10 with open quests", state: played({ seed: 101, level: 10 }) },
    "level-50": { seed: 102, notes: "Level 50 with evolved products", state: played({ seed: 102, level: 50, extra: s => { s.up.luck = 2; s.up.fert = 3; } }) },
    "level-300": { seed: 103, notes: "Level 300, large generated catalog", state: played({ seed: 103, level: 300, extra: s => { s.up.luck = 4; s.set = 1; while (s.plots.length < rules.plotCountForSet(1)) s.plots.push({ open: false, crop: null, at: 0, dur: 0, wet: false }); } }) },
    "steward-farm": {
      seed: 104, notes: "Level 12 with the steward on, animals, greenhouse, three simulated minutes of play",
      state: played({ seed: 104, level: 12, ticks: 600, extra: (s, d) => { s.up.auto = 3; s.autoOn = true; s.gh.own = true; withHen(s); s.plots.slice(0, 4).forEach(p => { p.open = true; }); d.state.coins = 8000; } })
    },
    "quest-types": {
      seed: 106, notes: "Level 10 with a collect quest, a craft quest and an earn quest (34b788e cannot load collect or craft quests)",
      state: played({ seed: 106, level: 10, extra: s => {
        withHen(s);
        s.quests = [{ t: "collect", k: "egg", n: 5, p: 1, r: 100 }, { t: "craft", k: "omelet", n: 2, p: 0, r: 120 }, { t: "earn", n: 3000, p: 200, r: 750 }];
      } })
    },
    "events-and-orders": {
      seed: 105, notes: "Level 8 with a rain event, a critter on a plot, a bulk order and a farmer order open",
      state: played({ seed: 105, level: 8, ticks: 40, extra: (s, d) => {
        withHen(s);
        s.ev = { k: "rain", until: NOW + 60_000 };
        s.crow = { i: 1, until: NOW + 60_000, kind: "mole" };
        d.flow.spawnBulkOrder();
        d.flow.spawnFarmerOrder();
      } })
    }
  };
}

// The `rng` field does not exist yet (KF-03D.2). Each variant is a save of today's release with a
// field added that a later release might write or a player might paste. Today every one of them
// must load with the field dropped and all progress kept (plan §6.1, §11.2).
const BIG_STREAMS = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`s${i}`, 0]));
const VALID_RNG = () => ({
  v: 1, alg: "philox4x32-10/kf1", origin: "fresh", epoch: 0, seed: [123456789, 987654321],
  streams: { world: 12, orders: 3, quests: 7, evolution: 11, harvest: 40, plant: 22 }, history: []
});
const RNG_VARIANTS = {
  "rng-valid": [() => VALID_RNG(), "A well-formed field as plan §4.1 describes it"],
  "rng-valid-with-history": [() => ({ ...VALID_RNG(), epoch: 2, origin: "migrated", history: [{ epoch: 2, reason: "corrupt", alg: "philox4x32-10/kf0", at: NOW, ack: false }, { epoch: 1, reason: "exhausted", alg: "philox4x32-10/kf1", at: NOW - 1000, ack: true }] }), "Well-formed with a two-entry history"],
  "rng-unknown-stream": [() => ({ ...VALID_RNG(), streams: { ...VALID_RNG().streams, "future:stream": 5 } }), "Valid format, one stream name the release does not know"],
  "rng-extra-keys": [() => ({ ...VALID_RNG(), future: { a: 1 }, note: "x" }), "Valid with unknown keys inside rng"],
  "rng-exhausted": [() => ({ ...VALID_RNG(), streams: { ...VALID_RNG().streams, plant: 2 ** 52 } }), "One counter at 2^52 (an exhausted stream)"],
  "rng-unknown-alg": [() => ({ ...VALID_RNG(), alg: "chacha20/kf9" }), "Algorithm label nobody knows"],
  "rng-unknown-version": [() => ({ ...VALID_RNG(), v: 2 }), "Version nobody knows"],
  "rng-counter-negative": [() => ({ ...VALID_RNG(), streams: { world: -1 } }), "A negative counter"],
  "rng-counter-fraction": [() => ({ ...VALID_RNG(), streams: { world: 1.5 } }), "A fractional counter"],
  "rng-counter-over-limit": [() => ({ ...VALID_RNG(), streams: { world: 2 ** 52 + 1 } }), "A counter above 2^52"],
  "rng-seed-out-of-range": [() => ({ ...VALID_RNG(), seed: [2 ** 32, -1] }), "Seed words outside uint32"],
  "rng-bad-stream-name": [() => ({ ...VALID_RNG(), streams: { "Bad Name!": 1 } }), "A stream name outside the allowed pattern"],
  "rng-too-many-streams": [() => ({ ...VALID_RNG(), streams: BIG_STREAMS }), "65 streams (limit is 64)"],
  "rng-too-many-history": [() => ({ ...VALID_RNG(), history: Array.from({ length: 9 }, (_, i) => ({ epoch: i, reason: "corrupt", alg: "x", at: 0, ack: true })) }), "9 history entries (limit is 8)"],
  "rng-oversize": [() => ({ ...VALID_RNG(), pad: "x".repeat(9000) }), "More than 8192 bytes of rng JSON"],
  "rng-string": [() => "not-an-object", "rng is a string"],
  "rng-number": [() => 5, "rng is a number"],
  "rng-null": [() => null, "rng is null"],
  "rng-array": [() => [1, 2, 3], "rng is an array"],
  "rng-empty-object": [() => ({}), "rng is an empty object"]
};
// The only variant that today's validator refuses outright: an own `__proto__` key anywhere.
const RNG_UNSAFE = { "rng-unsafe-key": "A `__proto__` key inside rng (the whole save is refused by today's validator)" };

function v1Of(state) {
  const s = clone(state);
  for (const k of ["schemaVersion", "gh", "daily", "stats", "ach", "achTier", "toolFilter", "recFilter", "welcomed", "musicOn", "theme", "hot", "lastPass"]) delete s[k];
  return s;
}

/** Schema version and feature tags of a save file's text. */
export function describe(kind, text) {
  let parsed = null;
  if (kind === "state") { try { parsed = JSON.parse(text); } catch { parsed = null; } }
  else { const d = saveState.decodeSaveCode(text); parsed = d.ok ? d.parsed : null; }
  if (!parsed) return { schemaVersion: null, features: [] };
  return { schemaVersion: parsed.schemaVersion ?? null, features: Object.entries(FEATURES).filter(([, test]) => test(parsed)).map(([name]) => name) };
}

/** Saves written by older releases (capture-legacy-saves.mjs). Frozen; only their hashes are checked. */
export function readLegacyEntries() {
  const file = path.join(SAVES_DIR, "legacy-entries.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
}

// Observed on a booted page of each release (plan §6.1, measured 21 Dec 2026). The full matrix is KF-03D.2.
export const KNOWN_INCOMPATIBILITIES = [
  { save: "quest-types", blockedBy: ["34b788e"], reason: "34b788e refuses a save that holds a collect or craft quest (storageBlocked, record kept); e6722b1 and later load it" },
  { save: "rng-unsafe-key", blockedBy: ["34b788e", "e6722b1", "6d83f41"], reason: "an own __proto__ key anywhere refuses the whole save in every release so far" }
];

/** Everything, in a stable order. Each entry: { id, file, kind, text, meta } */
export function buildAll() {
  const out = [];
  const add = (id, kind, text, meta) => out.push({ id, file: `${id}.${kind === "code" ? "txt" : "json"}`, kind, text, meta });
  const json = value => JSON.stringify(value, null, 1) + "\n";

  const bases = baseStates();
  for (const [id, b] of Object.entries(bases)) {
    add(id, "state", json(b.state), { seed: b.seed, base: null, notes: b.notes, family: "game-state" });
  }
  add("level-10-v1-format", "state", json(v1Of(bases["level-10"].state)), { seed: 101, base: "level-10", notes: "Level 10 as the first release wrote it: no schemaVersion, later fields absent", family: "legacy-format" });
  add("level-50-v1-format", "state", json(v1Of(bases["level-50"].state)), { seed: 102, base: "level-50", notes: "Level 50 in the first-release layout", family: "legacy-format" });
  add("level-10-export-code", "code", saveState.encodeSaveCode(bases["level-10"].state) + "\n", { seed: 101, base: "level-10", notes: "The export code of level-10 (base64 of its JSON)", family: "export-code" });
  add("steward-farm-export-code", "code", saveState.encodeSaveCode(bases["steward-farm"].state) + "\n", { seed: 104, base: "steward-farm", notes: "The export code of steward-farm", family: "export-code" });
  add("level-10-v1-export-code", "code", saveState.encodeBase64Utf8(JSON.stringify(v1Of(bases["level-10"].state))) + "\n", { seed: 101, base: "level-10", notes: "An export code of the first-release layout", family: "export-code" });

  for (const [id, [make, notes]] of Object.entries(RNG_VARIANTS)) {
    add(id, "state", json({ ...clone(bases["level-10"].state), rng: make() }), { seed: 101, base: "level-10", notes, family: "rng-variant" });
  }
  // JSON.stringify drops an own `__proto__` set by assignment, so this one is written by hand.
  const unsafe = json(bases["level-10"].state).replace(/\n}\n$/, `,\n "rng": {"v": 1, "__proto__": {"x": 1}}\n}\n`);
  add("rng-unsafe-key", "state", unsafe, { seed: 101, base: "level-10", notes: RNG_UNSAFE["rng-unsafe-key"], family: "rng-variant" });

  for (const e of out) e.meta = { ...e.meta, ...describe(e.kind, e.text) };
  return out;
}

export function buildManifest(entries) {
  return {
    manifestVersion: 1,
    generator: "tests/helpers/synthetic-saves.mjs",
    generatorVersion: GENERATOR_VERSION,
    generatedWith: GAME_COMMIT,
    clock: NOW,
    synthetic: true,
    note: "Every file here was written by the generator from a fixed seed and clock. None is, or was copied from, a real player save. Frozen: do not regenerate to follow a schema change.",
    knownIncompatibilities: KNOWN_INCOMPATIBILITIES,
    releases: { "34b788e": "smart steward release", "e6722b1": "KF-03B (PR #8)", [GAME_COMMIT]: "main at KF-03D.0" },
    saves: [...entries.map(e => ({
      id: e.id,
      file: e.file,
      kind: e.kind,
      family: e.meta.family,
      base: e.meta.base,
      seed: e.meta.seed,
      schemaVersion: e.meta.schemaVersion,
      generatedWith: GAME_COMMIT,
      features: e.meta.features,
      synthetic: true,
      notes: e.meta.notes,
      sha256: sha256(e.text),
      bytes: Buffer.byteLength(e.text)
    })), ...readLegacyEntries().map(l => {
      const text = fs.readFileSync(path.join(SAVES_DIR, l.file), "utf8");
      if (sha256(text) !== l.sha256) throw new Error(`${l.file} differs from legacy-entries.json`);
      return { ...l, ...describe(l.kind, text) };
    })]
  };
}

export const manifestText = manifest => JSON.stringify(manifest, null, 1) + "\n";
export { sha256, loadBase };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const entries = buildAll();
  const manifest = manifestText(buildManifest(entries));
  if (process.argv.includes("--check")) {
    let bad = 0;
    for (const e of entries) {
      const file = path.join(SAVES_DIR, e.file);
      if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== e.text) { console.error(`differs: ${e.file}`); bad++; }
    }
    const mf = path.join(SAVES_DIR, "manifest.json");
    if (!fs.existsSync(mf) || fs.readFileSync(mf, "utf8") !== manifest) { console.error("differs: manifest.json"); bad++; }
    console.log(bad ? `${bad} file(s) differ from a fresh build` : `all ${entries.length} saves and the manifest match a fresh build`);
    process.exit(bad ? 1 : 0);
  }
  fs.mkdirSync(SAVES_DIR, { recursive: true });
  for (const e of entries) fs.writeFileSync(path.join(SAVES_DIR, e.file), e.text);
  fs.writeFileSync(path.join(SAVES_DIR, "manifest.json"), manifest);
  console.log(`wrote ${entries.length} saves and manifest.json to ${path.relative(process.cwd(), SAVES_DIR)}`);
}
