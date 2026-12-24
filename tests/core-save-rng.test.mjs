// KF-03D.2: the optional `rng` field of schema 2 in the save validator and serializer. Nothing in the
// game draws from it yet (KF-03D.3). Every save here is built in memory from the synthetic library.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMemoryStorage, farmText } from "./helpers/game-harness.mjs";
import { loadBase } from "./helpers/core-driver.mjs";
import { SAVES_DIR } from "./helpers/synthetic-saves.mjs";
import * as saveState from "../src/core/save-state.mjs";
import * as rng from "../src/core/rng.mjs";

const read = file => fs.readFileSync(path.join(SAVES_DIR, file), "utf8");
const manifest = JSON.parse(read("manifest.json"));
const fixture = id => JSON.parse(read(`${id}.json`));
const clone = v => JSON.parse(JSON.stringify(v));
const json = v => JSON.stringify(v);

const BASE = fixture("level-10");
const VALID = fixture("rng-valid").rng;
const STREAMS = Object.keys(rng.STREAM_IDS);
const NOW = 1_760_000_000_000;

const validate = raw => loadBase().validate(clone(raw));
const withRng = value => ({ ...BASE, rng: value });
const block = change => { const b = clone(VALID); change(b); return b; };
const PLAIN = validate(BASE);
const entry = (epoch, more = {}) => ({ epoch, reason: "corrupt", alg: rng.ALG_ID, at: NOW, ack: true, ...more });

/** The page's real base catalogs, for calls the driver's validator does not wrap. */
const CATALOGS = (() => {
  const { crops, products, recipes, upgrades } = loadBase().catalogs;
  return {
    ...saveState.freezeBaseCatalogs({ crops, products, recipes }),
    upgrades,
    validAchIds: new Set(),
    validTrackKeys: new Set(Object.keys(BASE.achTier))
  };
})();

/** The farm loaded exactly as if the save had no rng at all. */
function assertFarmIntact(res, label) {
  assert.equal(res.ok, true, `${label}: ${res.error}`);
  assert.equal("rng" in res.state, false, `${label}: a refused block stays out of the state`);
  assert.equal(json(res.state), json(PLAIN.state), `${label}: progress changed`);
}

// --- default state ---------------------------------------------------------------------------------

test("save rng: createDefaultState adds rng only for an explicit seed and changes nothing else", () => {
  const cats = CATALOGS;
  const plain = saveState.createDefaultState(cats, { nowMs: NOW });
  assert.equal("rng" in plain, false);
  assert.equal(json(saveState.createDefaultState(cats, { nowMs: NOW, rngSeed: undefined })), json(plain));

  const seeded = saveState.createDefaultState(cats, { nowMs: NOW, rngSeed: [1, 2] });
  const { rng: added, ...rest } = seeded;
  assert.equal(json(rest), json(plain));
  assert.deepEqual(added, rng.createRngState({ seed: [1, 2] }));
  for (const bad of [null, 5, [1], [1, -1], [2 ** 32, 0]]) {
    assert.throws(() => saveState.createDefaultState(cats, { nowMs: NOW, rngSeed: bad }), RangeError, json(bad));
  }
});

test("save rng: a seed in the validator's parameters never gives an old save an rng field", () => {
  const res = saveState.validateAndMigrateSave(clone(fixture("new-farm")), CATALOGS, { nowMs: NOW, rngSeed: [1, 2] });
  assert.equal(res.ok, true, res.error);
  assert.equal("rng" in res.state, false);
});

test("save rng: saves without the field load as before, with no rng and no reset notice", () => {
  for (const s of manifest.saves.filter(x => x.family !== "rng-variant")) {
    const text = read(s.file).trim();
    const raw = s.kind === "code" ? saveState.decodeSaveCode(text).parsed : JSON.parse(text);
    assert.equal("rng" in raw, false, s.id);
    const res = validate(raw);
    assert.equal(res.ok, true, `${s.id}: ${res.error}`);
    assert.deepEqual(Object.keys(res), ["ok", "state", "migratedFrom"], s.id);
    assert.equal("rng" in res.state, false, s.id);
  }
});

// --- accepted blocks ---------------------------------------------------------------------------------

test("save rng: a valid block is kept as a normalized copy and the farm is untouched", () => {
  const raw = withRng({ ...clone(VALID), note: "x", streams: { ...VALID.streams, "future:stream": 5 } });
  const before = json(raw);
  const res = loadBase().validate(raw);
  assert.equal(json(raw), before, "the input is not mutated");
  assert.deepEqual(Object.keys(res), ["ok", "state", "migratedFrom"]);
  const { rng: kept, ...rest } = res.state;
  assert.equal(json(rest), json(PLAIN.state), "rng is the only difference, and it comes last");
  assert.deepEqual(kept, { ...VALID, streams: { ...VALID.streams, "future:stream": 5 } });
  kept.streams.world++;
  assert.equal(json(raw), before, "the kept block shares nothing with the input");
});

test("save rng: exhausted counters are kept as they are, on every stream, and nothing is reseeded", () => {
  for (const name of STREAMS) {
    const value = block(b => { b.streams[name] = rng.COUNTER_LIMIT; b.epoch = rng.MAX_EPOCH; });
    const res = validate(withRng(value));
    assert.equal(res.rngReset, undefined, name);
    assert.deepEqual(res.state.rng, value, name);
  }
});

test("save rng: a history entry keeps countReset, and only when it is true", () => {
  const value = block(b => { b.epoch = 1; b.history = [entry(1, { countReset: true }), entry(9, { countReset: false })]; });
  const kept = validate(withRng(value)).state.rng.history;
  assert.equal(kept[0].countReset, true);
  assert.equal("countReset" in kept[1], false);
  const bad = block(b => { b.history = [entry(0, { countReset: 1 })]; });
  assert.equal(validate(withRng(bad)).rngReset.reason, "corrupt");
  // At epoch 1 the epoch rule allows the mark, so only the type check can refuse these.
  for (const countReset of [1, 0, "true", null]) {
    const mistyped = block(b => { b.history = [entry(1, { countReset })]; });
    assert.equal(validate(withRng(mistyped)).rngReset?.reason, "corrupt", JSON.stringify(countReset));
  }
});

// --- refused blocks ----------------------------------------------------------------------------------

const deep = levels => { let v = 1; for (let i = 0; i < levels; i++) v = [v]; return v; };
const padTo = bytes => {
  const b = block(x => { x.pad = ""; });
  b.pad = "x".repeat(bytes - JSON.stringify(b).length);
  return b;
};
const streamsOf = count => ({ ...VALID.streams, ...Object.fromEntries(Array.from({ length: count - STREAMS.length }, (_, i) => [`s${i}`, 0])) });

// One fault each, so that no rule can hide behind another.
const CORRUPT = {
  ...Object.fromEntries(STREAMS.map(name => [`missing ${name}`, block(b => { delete b.streams[name]; })])),
  "negative counter": block(b => { b.streams.plant = -1; }),
  "fractional counter": block(b => { b.streams.plant = 1.5; }),
  "counter above 2^52": block(b => { b.streams.plant = rng.COUNTER_LIMIT + 2; }),
  "counter as text": block(b => { b.streams.plant = "3"; }),
  "counter as null": block(b => { b.streams.plant = null; }),
  "seed word 2^32": block(b => { b.seed = [1, 2 ** 32]; }),
  "one seed word": block(b => { b.seed = [1]; }),
  "streams as array": block(b => { b.streams = [0, 0, 0, 0, 0, 0]; }),
  "65 streams": block(b => { b.streams = streamsOf(65); }),
  "bad stream name": block(b => { b.streams["Bad Name!"] = 1; }),
  "9 history entries": block(b => { b.history = Array.from({ length: 9 }, () => entry(0)); }),
  "bad history entry": block(b => { b.history = [entry(0, { at: -1 })]; }),
  "nine levels deep": block(b => { b.extra = deep(7); }),
  "8193 bytes": padTo(8193),
  "unknown origin": block(b => { b.origin = "imported"; }),
  "epoch above the limit": block(b => { b.epoch = rng.MAX_EPOCH + 1; }),
  "version as text": block(b => { b.v = "1"; }),
  "no alg": block(b => { delete b.alg; }),
  "string": "not-an-object",
  "number": 5,
  "null": null,
  "array": [1, 2, 3],
  "empty object": {}
};

test("save rng: each single fault refuses the block and keeps the whole farm", () => {
  assert.equal(PLAIN.ok, true);
  for (const [label, value] of Object.entries(CORRUPT)) {
    const res = validate(withRng(value));
    assertFarmIntact(res, label);
    assert.equal(res.rngReset?.reason, "corrupt", label);
    assert.equal(typeof res.rngReset.detail, "string", label);
  }
});

test("save rng: an unknown algorithm or version is unsupported, not reinterpreted", () => {
  for (const [label, value] of [["alg", block(b => { b.alg = "chacha20/kf9"; b.epoch = 4; })], ["version", block(b => { b.v = 2; b.epoch = 4; })]]) {
    const res = validate(withRng(value));
    assertFarmIntact(res, label);
    assert.equal(res.rngReset.reason, "unsupported", label);
    assert.equal(res.rngReset.previousEpoch, 4, label);
    assert.equal(res.rngReset.nextEpoch, 5, label);
    assert.equal(res.rngReset.alg, value.alg, label);
  }
});

test("save rng: the limits themselves are accepted", () => {
  const limits = {
    "8192 bytes": padTo(8192),
    "64 streams": block(b => { b.streams = streamsOf(64); }),
    "eight levels deep": block(b => { b.extra = deep(6); }),
    "counter 2^52": block(b => { b.streams.world = rng.COUNTER_LIMIT; }),
    "epoch 2^32-1": block(b => { b.epoch = rng.MAX_EPOCH; }),
    "8 history entries": block(b => { b.history = Array.from({ length: 8 }, () => entry(0)); })
  };
  assert.equal(JSON.stringify(limits["8192 bytes"]).length, 8192);
  for (const [label, value] of Object.entries(limits)) {
    const res = validate(withRng(value));
    assert.equal(res.rngReset, undefined, `${label}: ${res.rngReset?.detail}`);
    assert.ok(res.state.rng, label);
  }
});

// --- what the reset information says (plan §0.6) ------------------------------------------------------

const broken = change => block(b => { delete b.streams.plant; change(b); });
const resetOf = value => validate(withRng(value)).rngReset;
const count = r => [r.previousEpoch, r.nextEpoch, r.countReset, r.needsConsent, r.history.length, r.historyLost];

test("save rng: a readable epoch continues the count", () => {
  const history = [entry(3), entry(2, { reason: "exhausted" })];
  const r = resetOf(broken(b => { b.epoch = 3; b.history = history; }));
  assert.deepEqual(count(r), [3, 4, false, false, 2, false]);
  assert.deepEqual(r.history, history);
  assert.deepEqual(Object.keys(r), ["reason", "detail", "alg", "previousEpoch", "nextEpoch", "countReset", "needsConsent", "history", "historyLost"], "no seed, clock reading or new entry");
});

test("save rng: an unreadable epoch is taken from a verifiable history", () => {
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = "x"; b.history = [entry(2), entry(1)]; }))), [2, 3, false, false, 2, false]);
  assert.deepEqual(count(resetOf(broken(b => { delete b.epoch; b.history = [entry(5)]; }))), [5, 6, false, false, 1, false]);
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = 1; b.history = [entry(4)]; }))), [4, 5, false, false, 1, false], "the larger verified epoch wins");
});

test("save rng: with nothing to verify, the count restarts at 1 and says so", () => {
  const restarted = [null, 1, true, false, 0, true];
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = "x"; b.history = "x"; }))), restarted);
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = -1; delete b.history; }))), restarted);
  for (const value of ["text", 5, null, [1, 2], {}]) {
    const r = resetOf(value);
    assert.deepEqual(count(r), restarted, json(value));
    assert.equal(r.alg, null);
  }
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = null; b.history = []; }))), [null, 1, true, false, 0, false], "an empty list is read, but holds no epoch");
});

test("save rng: a history with one bad entry is lost whole, and no epoch is taken from it", () => {
  for (const bad of [entry(rng.MAX_EPOCH + 1), entry(2, { reason: "other" }), entry(2, { alg: "x".repeat(65) }), 7]) {
    const r = resetOf(broken(b => { b.epoch = "x"; b.history = [entry(9), bad]; }));
    assert.deepEqual(count(r), [null, 1, true, false, 0, true], json(bad).slice(0, 80));
  }
  const nine = resetOf(broken(b => { b.epoch = "x"; b.history = Array.from({ length: 9 }, (_, i) => entry(i)); }));
  assert.deepEqual(count(nine), [null, 1, true, false, 0, true], "too many entries are not trimmed");
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = 3; b.history = "x"; }))), [3, 4, false, false, 0, true], "the count goes on when only the list is lost");
});

test("save rng: at the epoch limit nothing wraps or clips, and consent is required", () => {
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = rng.MAX_EPOCH; }))), [rng.MAX_EPOCH, 1, true, true, 0, false]);
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = "x"; b.history = [entry(rng.MAX_EPOCH)]; }))), [rng.MAX_EPOCH, 1, true, true, 1, false]);
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = rng.MAX_EPOCH - 1; }))), [rng.MAX_EPOCH - 1, rng.MAX_EPOCH, false, false, 0, false]);
});

test("save rng: entries older than a count restart do not count", () => {
  const history = [entry(1, { countReset: true }), entry(rng.MAX_EPOCH)];
  const r = resetOf(broken(b => { b.epoch = "x"; b.history = history; }));
  assert.deepEqual(count(r), [1, 2, false, false, 2, false]);
  assert.deepEqual(r.history, history);
});

test("save rng: the block epoch wins over older entries, and a restart is found anywhere in the list", () => {
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = 7; b.history = [entry(2)]; }))), [7, 8, false, false, 1, false]);
  const history = [entry(3), entry(1, { countReset: true }), entry(9)];
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = "x"; b.history = history; }))), [3, 4, false, false, 3, false]);
  const unmarked = [entry(2, { countReset: false }), entry(5)];
  assert.deepEqual(count(resetOf(broken(b => { b.epoch = "x"; b.history = unmarked; }))), [5, 6, false, false, 2, false]);
  assert.equal(resetOf(broken(b => { b.alg = "a".repeat(64); })).alg, "a".repeat(64));
});

test("save rng: countReset marks only an entry of epoch 1", () => {
  for (const epoch of [0, 2, rng.MAX_EPOCH]) {
    const history = [entry(3), entry(epoch, { countReset: true }), entry(9)];

    // An otherwise valid block is refused, and the farm loads as it would without it.
    const res = validate(withRng(block(b => { b.epoch = 3; b.history = history; })));
    assertFarmIntact(res, `epoch ${epoch}`);
    assert.equal(res.rngReset.detail, "history entry", `epoch ${epoch}`);
    assert.deepEqual(count(res.rngReset), [3, 4, false, false, 0, true], `epoch ${epoch}: the list is lost whole`);

    // With no block epoch, nothing is taken from such a list.
    assert.deepEqual(count(resetOf(broken(b => { b.epoch = "x"; b.history = history; }))), [null, 1, true, false, 0, true], `epoch ${epoch}`);
  }
  const middle = [entry(3), entry(1, { countReset: true }), entry(9)];
  const kept = validate(withRng(block(b => { b.epoch = 3; b.history = middle; })));
  assert.equal(kept.rngReset, undefined);
  assert.deepEqual(kept.state.rng.history, middle);
});

test("save rng: epoch and history are recovered from a block that is too large or too deep", () => {
  for (const extra of [{ pad: "x".repeat(9000) }, { extra: deep(40) }]) {
    const r = resetOf({ ...clone(VALID), ...extra, epoch: 2, history: [entry(2)] });
    assert.deepEqual(count(r), [2, 3, false, false, 1, false]);
  }
  assert.equal(resetOf(block(b => { delete b.streams.plant; b.alg = "a".repeat(65); })).alg, null);
});

test("save rng: describeRngReset has nothing to say about an absent or accepted block", () => {
  assert.equal(rng.describeRngReset(undefined), null);
  assert.equal(rng.describeRngReset(clone(VALID)), null);
});

// --- which check wins ---------------------------------------------------------------------------------

test("save rng: the general save checks come first: an unsafe key still refuses the whole save", () => {
  const poisoned = (text, after) => JSON.parse(text.replace(after, `${after}"__proto__":1,`));
  const whole = json(withRng(VALID));
  const cases = {
    "top of rng": poisoned(whole, '"rng":{'),
    "in streams": poisoned(whole, '"streams":{'),
    "in a history entry": poisoned(json(withRng(block(b => { b.history = [entry(0)]; }))), '"history":[{'),
    "outside rng": poisoned(whole, '"inv":{'),
    "beside a corrupt block": poisoned(json(withRng({ v: 9 })), '"rng":{')
  };
  for (const [label, raw] of Object.entries(cases)) {
    const res = loadBase().validate(raw);
    assert.deepEqual(res, { ok: false, error: "Kayıt içinde güvensiz alan adı bulundu." }, label);
  }
});

test("save rng: a good or bad rng neither rescues nor changes the refusal of a broken farm", () => {
  for (const change of [{ coins: -1 }, { plots: "x" }, { schemaVersion: 3 }]) {
    const plain = validate({ ...BASE, ...change });
    assert.equal(plain.ok, false);
    for (const value of [VALID, CORRUPT.string]) assert.deepEqual(validate({ ...withRng(value), ...change }), plain);
  }
});

test("save rng: the prototype of the loaded state and of Object stay clean", () => {
  const res = validate(withRng(block(b => { b.streams["future:stream"] = 1; })));
  assert.equal(Object.getPrototypeOf(res.state.rng), Object.prototype);
  assert.equal(Object.getPrototypeOf(res.state.rng.streams), Object.prototype);
  assert.equal(({}).world, undefined);
});

test("save rng: validation reads no clock of its own and no randomness", t => {
  const boom = () => { throw new Error("the validator used the clock or randomness"); };
  t.mock.method(Date, "now", boom);
  t.mock.method(Math, "random", boom);
  t.mock.method(globalThis.crypto, "getRandomValues", boom);
  for (const value of [VALID, ...Object.values(CORRUPT)]) {
    const raw = clone(withRng(value));
    const res = saveState.validateAndMigrateSave(raw, CATALOGS, { nowMs: NOW });
    assert.equal(res.ok, true, res.error);
  }
});

// --- round trips ----------------------------------------------------------------------------------------

test("save rng: serialize and export keep the block byte for byte and the sequences continue", () => {
  const value = block(b => { b.epoch = 1; b.streams["future:stream"] = 5; b.streams.plant = rng.COUNTER_LIMIT; b.history = [entry(1, { countReset: true })]; });
  const first = validate(withRng(value)).state;
  const viaText = validate(JSON.parse(saveState.serializeSaveState(first))).state;
  const code = saveState.encodeSaveCode(first);
  const viaCode = validate(saveState.decodeSaveCode(code).parsed).state;
  for (const [label, state] of [["text", viaText], ["code", viaCode]]) {
    assert.equal(json(state), json(first), label);
    assert.deepEqual(state.rng, value, label);
    const a = rng.createStreamPorts(() => clone(value));
    const b = rng.createStreamPorts(() => clone(state.rng));
    for (const name of STREAMS.filter(n => n !== "plant")) assert.equal(b[name](), a[name](), `${label}: ${name}`);
  }
  assert.equal(saveState.encodeSaveCode(viaCode), code);
});

test("save rng: an import code passes the reset information through", () => {
  const code = saveState.encodeBase64Utf8(json(withRng(CORRUPT["missing plant"])));
  const res = saveState.parseAndValidateSaveCode(code, CATALOGS, { nowMs: NOW });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.rngReset.reason, "corrupt");
});

// --- the live page, which does not use the field yet ------------------------------------------------------

const KEY = saveState.SAVE_STORAGE_KEY;
const play = g => {
  for (let i = 0; i < 200; i++) { g.advance(300); g.kf.api.tick(); }
  g.kf.api.plantAll?.();
  g.kf.api.save();
};

test("save rng: the page keeps a valid block across play and reload without drawing from it", () => {
  const storage = createMemoryStorage({ [KEY]: json(withRng(VALID)) });
  for (const visit of [1, 2]) {
    const g = loadGame({ seed: 9, storage, compat: true });
    try {
      assert.equal(g.kf.getStorageStatus().storageBlocked, false);
      play(g);
      assert.deepEqual(JSON.parse(farmText(storage)).rng, VALID, `visit ${visit}`);
    } finally { g.dispose(); }
  }
});

test("save rng: the page loads a farm with a broken block, and a reset or a new farm has none", () => {
  const storage = createMemoryStorage({ [KEY]: json(withRng(CORRUPT["missing plant"])) });
  const g = loadGame({ seed: 9, storage, compat: true });
  try {
    assert.equal(g.kf.getStorageStatus().storageBlocked, false);
    assert.equal(g.kf.getState().xp, BASE.xp);
    play(g);
    assert.equal("rng" in JSON.parse(farmText(storage)), false);

    const imported = g.kf.api.importSaveCode(saveState.encodeSaveCode(withRng(VALID)));
    assert.equal(imported.ok, true, imported.error);
    assert.deepEqual(saveState.decodeSaveCode(g.kf.api.exportSaveCode()).parsed.rng, VALID);

    g.kf.api.performFullReset();
    assert.equal("rng" in g.kf.getState(), false);
  } finally { g.dispose(); }
});
