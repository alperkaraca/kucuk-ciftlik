// KF-03D.1: src/core/rng.mjs on its own. Expected numbers come from tests/fixtures/rng-vectors.json,
// which was produced with the official Random123 C code and a separate reference, never from the
// module under test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import * as rng from "../src/core/rng.mjs";
import * as saveState from "../src/core/save-state.mjs";
import * as progression from "../src/core/progression-actions.mjs";
import { loadGame, createMulberry32 } from "./helpers/game-harness.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");
const VECTOR_TEXT = read("tests/fixtures/rng-vectors.json");
const V = JSON.parse(VECTOR_TEXT);
const fixture = name => JSON.parse(read(`tests/fixtures/saves/${name}`));
const sha256 = data => createHash("sha256").update(data).digest("hex");
const hex = bytes => Buffer.from(bytes).toString("hex");
const clone = value => JSON.parse(JSON.stringify(value));
const pattern = length => Uint8Array.from({ length }, (_, i) => (i * 7 + 3) & 255);
const LIMIT = 2 ** 52;
const NAMES = ["world", "orders", "quests", "evolution", "harvest", "plant"];

let page;
/** The page's catalogs and validator, read once. */
function game() {
  if (page) return page;
  const g = loadGame();
  const c = g.kf.getCatalogs();
  const catalogs = clone({ baseCrops: c.BASE_CROPS, baseProd: c.BASE_PROD, baseRecipes: c.BASE_RECIPES, upgrades: c.UP });
  catalogs.validAchIds = new Set(progression.STATIC_ACHIEVEMENT_SPECS.map(a => a.id));
  catalogs.validTrackKeys = new Set(progression.DYNAMIC_TRACK_SPECS.map(t => t.k));
  page = { catalogs };
  return page;
}
function validated(raw, catalogs = game().catalogs) {
  const res = saveState.validateAndMigrateSave(clone(raw), catalogs, { nowMs: 1_760_000_000_000 });
  assert.ok(res.ok, res.error);
  return res.state;
}

// --- Provenance and frozen constants ---------------------------------------------------------

test("rng: the vector file and the pinned constants cannot change silently", () => {
  assert.equal(sha256(VECTOR_TEXT), "ec6312d9c61001123c0e606391783e0bf691f9d4ad072bb0f64a3116ca69e835");
  assert.equal(V.alg, rng.ALG_ID);
  assert.equal(rng.ALG_ID, "philox4x32-10/kf1");
  assert.equal(rng.RNG_VERSION, 1);
  assert.deepEqual(rng.STREAM_IDS, { world: 1, orders: 2, quests: 3, evolution: 4, harvest: 5, plant: 6 });
  assert.ok(Object.isFrozen(rng.STREAM_IDS) && Object.isFrozen(rng.SEED_TAGS));
  assert.deepEqual(rng.SEED_TAGS, { migrate: 0x4b464d31, corrupt: 0x4b464d32, unsupported: 0x4b464d33, exhausted: 0x4b464d34 });
  assert.equal(rng.DRAW_DOMAIN, 0x4b464431);
  assert.equal(rng.COUNTER_LIMIT, LIMIT);
  assert.equal(rng.MAX_EPOCH, 4294967295);
  assert.deepEqual(
    [rng.CANONICAL_MAX_DEPTH, rng.CANONICAL_MAX_NODES, rng.RNG_STATE_MAX_BYTES, rng.RNG_MAX_STREAMS, rng.RNG_MAX_HISTORY],
    [8, 200_000, 8192, 64, 8]
  );
});

test("rng: the source names the pinned Random123 release and carries its license", () => {
  assert.equal(V.reference.commit, "726a093cd9a73f3ec3c8d7a70ff10ed8efec8d13");
  const source = read("src/core/rng.mjs");
  const notices = read("THIRD_PARTY_NOTICES.md");
  for (const text of [source, notices]) {
    const plain = text.replace(/^\/\/ ?/gm, "").replace(/`/g, "");
    assert.ok(plain.includes(V.reference.commit));
    assert.ok(plain.includes(V.reference.sha256["include/Random123/philox.h"]));
    assert.ok(plain.includes(V.reference.sha256.LICENSE));
    for (const piece of [
      "Copyright 2010-2012, D. E. Shaw Research.",
      "Copyright 2010-2011, D. E. Shaw Research.",
      "Redistributions of source code must retain the above copyright",
      "Redistributions in binary form must reproduce the above copyright",
      "Neither the name of D. E. Shaw Research nor the names of its",
      "OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE."
    ]) assert.ok(plain.includes(piece), piece);
  }
});

test("rng: pure module, no import, and the UI layer does not reach it", () => {
  const code = read("src/core/rng.mjs").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(code, /\b(document|window|localStorage|navigator|Date|Math\.random|setTimeout|setInterval|AudioContext|crypto|TextEncoder|performance|BigInt)\b/);
  assert.doesNotMatch(code, /^\s*import\b|\bimport\(/m);
  for (const file of fs.readdirSync(path.join(ROOT, "src/ui"))) assert.doesNotMatch(read(`src/ui/${file}`), /rng\.mjs/, file);
});

// --- Philox against the official implementation ----------------------------------------------

test("rng: official Random123 known answers, 10 and 7 rounds", () => {
  assert.deepEqual(V.kat.map(k => k.rounds).sort((a, b) => a - b), [7, 7, 7, 10, 10, 10]);
  for (const k of V.kat) {
    assert.deepEqual(rng.philox4x32Rounds(k.counter, k.key, k.rounds), k.out);
    if (k.rounds === 10) assert.deepEqual(rng.philox4x32_10(k.counter, k.key), k.out);
  }
});

test("rng: blocks and draws equal the official C code", () => {
  for (const b of V.blocks) assert.deepEqual(rng.philox4x32_10(b.counter, b.key), b.out);
  assert.ok(V.draws.length >= 700);
  for (const d of V.draws) assert.equal(rng.drawAt(d.seed, d.stream, d.n), d.value, `${d.seed} ${d.stream} ${d.n}`);
});

test("rng: mulhilo32 equals BigInt on the edges and on ten million random pairs", () => {
  const edges = [0, 1, 2, 3, 0xff, 0xffff, 0x10000, 0x10001, 0x7fffffff, 0x80000000, 0xfffefffe, 0xffff0000, 0xfffffffe, 0xffffffff,
    0xd2511f53, 0xcd9e8d57, 0x9e3779b9, 0xbb67ae85];
  const wrong = [];
  const check = (a, b) => {
    const product = BigInt(a) * BigInt(b);
    const [hi, lo] = rng.mulhilo32(a, b);
    if (hi !== Number(product >> 32n) || lo !== Number(product & 0xffffffffn)) wrong.push([a, b]);
  };
  for (const a of edges) for (const b of edges) check(a, b);
  const next = createMulberry32(20261221);
  const word = () => Math.floor(next() * 4294967296);
  for (let i = 0; i < 10_000_000 && wrong.length === 0; i++) check(word(), word());
  assert.deepEqual(wrong, []);
});

test("rng: inputs outside the word range are refused", () => {
  for (const bad of [-1, 2 ** 32, 1.5, NaN, "1", undefined]) {
    assert.throws(() => rng.philox4x32_10([bad, 0, 0, 0], [0, 0]), RangeError);
    assert.throws(() => rng.philox4x32_10([0, 0, 0, 0], [0, bad]), RangeError);
    assert.throws(() => rng.drawAt([bad, 0], 1, 0), RangeError);
    assert.throws(() => rng.drawAt([0, 0], bad, 0), RangeError);
  }
  // The counter has its own range: 2^32 is a valid draw number.
  for (const bad of [-1, 1.5, NaN, "1", undefined, LIMIT + 2]) assert.throws(() => rng.drawAt([0, 0], 1, bad), RangeError);
  assert.doesNotThrow(() => rng.drawAt([0, 0], 1, 2 ** 32));
  assert.throws(() => rng.philox4x32_10([0, 0, 0], [0, 0]), RangeError);
  assert.throws(() => rng.drawAt([0], 1, 0), RangeError);
  assert.throws(() => rng.drawAt([0, 0], 0, 0), RangeError, "stream id 0 is reserved as invalid");
});

// --- Output range ----------------------------------------------------------------------------

test("rng: the output never reaches 1", () => {
  const max = rng.unitFromWords(0xffffffff, 0xffffffff);
  assert.equal(max, 1 - 2 ** -53);
  assert.ok(max < 1);
  assert.equal(rng.unitFromWords(0, 0), 0);
  assert.equal(rng.unitFromWords(31, 63), 0, "the low bits are dropped");
  assert.equal(rng.unitFromWords(32, 0), 2 ** -27);
  assert.equal(rng.unitFromWords(0, 64), 2 ** -53);
  // floor(max * length) stays below length, so an index made from a draw is always in range.
  const bad = [];
  for (let length = 1; length <= 2 ** 21; length++) if (Math.floor(max * length) >= length) bad.push(length);
  for (let e = 0; e <= 52; e++) if (Math.floor(max * 2 ** e) >= 2 ** e) bad.push(2 ** e);
  assert.deepEqual(bad, []);
});

// --- Streams and counters ---------------------------------------------------------------------

const take = (port, count) => Array.from({ length: count }, () => port());
const expected = (seed, name, count, from = 0) => Array.from({ length: count }, (_, i) => rng.drawAt(seed, rng.STREAM_IDS[name], from + i));

test("rng: each stream depends only on seed, id and index, whatever the order of play", () => {
  const seed = [123456789, 987654321];
  const state = rng.createRngState({ seed });
  const ports = rng.createStreamPorts(() => state);
  const got = Object.fromEntries(NAMES.map(n => [n, []]));
  const order = createMulberry32(7);
  for (let i = 0; i < 12_000; i++) {
    const name = NAMES[Math.floor(order() * NAMES.length)];
    got[name].push(ports[name]());
    if (i % 5 === 0) rng.drawAt(seed, 0xff000000, i); // an id no stream uses moves nothing
  }
  for (const name of NAMES) {
    assert.deepEqual(got[name], expected(seed, name, got[name].length), name);
    assert.equal(state.streams[name], got[name].length);
  }
});

test("rng: each named port reproduces the official C sequence of its fixed id", () => {
  const seed = [123456789, 987654321];
  const ids = { world: 1, orders: 2, quests: 3, evolution: 4, harvest: 5, plant: 6 };
  const ports = rng.createStreamPorts((state => () => state)(rng.createRngState({ seed })));
  for (const [name, id] of Object.entries(ids)) {
    const wanted = V.draws.filter(d => d.stream === id && String(d.seed) === String(seed) && d.n < 32);
    const byIndex = new Map(wanted.map(d => [d.n, d.value]));
    assert.equal(byIndex.size, 32, name);
    assert.deepEqual(take(ports[name], 32), Array.from({ length: 32 }, (_, n) => byIndex.get(n)), name);
  }
});

test("rng: the first million draws of every stream equal the C code under mixed play (T-1)", () => {
  assert.deepEqual(V.sequences.map(q => [q.stream, q.count]), [1, 2, 3, 4, 5, 6].map(id => [id, 1_000_000]));
  const seed = V.sequences[0].seed;
  const state = rng.createRngState({ seed });
  const ports = rng.createStreamPorts(() => state);
  const got = NAMES.map(() => new Float64Array(1_000_000));
  const filled = NAMES.map(() => 0);
  const order = createMulberry32(20261222);
  let open = NAMES.map((_, i) => i);
  let extra = 0;
  while (open.length) {
    const i = open[Math.floor(order() * open.length)];
    const port = ports[NAMES[i]];
    const end = Math.min(1_000_000, filled[i] + 1 + Math.floor(order() * 2000));
    while (filled[i] < end) got[i][filled[i]++] = port();
    rng.drawAt(seed, 0xff000001, extra++); // an id added later moves nothing
    if (filled[i] === 1_000_000) open = open.filter(x => x !== i);
  }
  V.sequences.forEach((q, i) => {
    assert.equal(sha256(new Uint8Array(got[i].buffer)), q.sha256, NAMES[i]);
    assert.equal(state.streams[NAMES[i]], 1_000_000);
  });
});

test("rng: a snapshot from another seed, epoch or algorithm is refused", () => {
  const state = rng.createRngState({ seed: [123456789, 987654321] });
  state.streams.world = 12;
  const snap = rng.snapshotCounters(state);
  assert.equal(rng.snapshotBelongsTo(snap, state), true);
  assert.equal(rng.snapshotBelongsTo(clone(snap), clone(state)), true);
  // Every one-bit change of the seed, the swapped words and unrelated seeds.
  const seeds = [[987654321, 123456789], [0, 0], [0xffffffff, 0xffffffff]];
  for (let bit = 0; bit < 64; bit++) {
    const s = [...state.seed];
    s[bit >> 5] = (s[bit >> 5] ^ (1 << (bit & 31))) >>> 0;
    seeds.push(s);
  }
  for (const seed of seeds) assert.equal(rng.snapshotBelongsTo(snap, rng.createRngState({ seed })), false, String(seed));
  assert.equal(rng.snapshotBelongsTo(snap, { ...state, epoch: 1 }), false);
  assert.equal(rng.snapshotBelongsTo(snap, { ...state, alg: "philox4x32-10/kf2" }), false);
  for (const bad of [undefined, null, "x", [], {}, { ...snap, seedDigest: undefined }, { ...snap, seedDigest: snap.seedDigest.toUpperCase() }]) {
    assert.equal(rng.snapshotBelongsTo(bad, state), false, JSON.stringify(bad));
  }
  state.streams.world = 99;
  assert.equal(rng.snapshotBelongsTo(snap, state), true, "counter values are not part of the identity");
});

test("rng: a snapshot with the right identity but malformed counters is refused", () => {
  const state = rng.createRngState({ seed: [3, 4] });
  state.streams["future:stream"] = 5;
  const snap = rng.snapshotCounters(state);
  assert.equal(rng.isWellFormedSnapshot(snap), true);
  const counters = change => ({ ...snap, streams: { ...snap.streams, ...change } });
  const without = name => {
    const streams = { ...snap.streams };
    delete streams[name];
    return { ...snap, streams };
  };
  const bad = {
    "no streams": { ...snap, streams: undefined },
    "null streams": { ...snap, streams: null },
    "array streams": { ...snap, streams: [] },
    "empty streams": { ...snap, streams: {} },
    "negative": counters({ world: -1 }),
    "fraction": counters({ world: 0.5 }),
    "over the limit": counters({ world: LIMIT + 2 }),
    "text": counters({ world: "1" }),
    "missing stream": without("plant"),
    "bad name": counters({ "Bad Name": 0 }),
    "unsafe name": counters({ constructor: 0 }),
    "too many": counters(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`x${i}`, 0])))
  };
  for (const [label, snapshot] of Object.entries(bad)) {
    assert.equal(rng.isWellFormedSnapshot(snapshot), false, label);
    assert.equal(rng.snapshotBelongsTo(snapshot, state), false, label);
  }
  // Well formed but someone else's: the shape check passes and the identity check refuses.
  const other = rng.snapshotCounters(rng.createRngState({ seed: [4, 3] }));
  assert.equal(rng.isWellFormedSnapshot(other), true);
  assert.equal(rng.snapshotBelongsTo(other, state), false);
  assert.equal(rng.snapshotBelongsTo(counters({ world: LIMIT }), state), true, "an exhausted counter is well formed");
});

test("rng: burning one stream does not move another, and seeds and streams differ", () => {
  const seed = [5, 6];
  const quiet = rng.createRngState({ seed });
  const busy = rng.createRngState({ seed });
  const busyPorts = rng.createStreamPorts(() => busy);
  take(busyPorts.harvest, 1000);
  const quietPorts = rng.createStreamPorts(() => quiet);
  for (const name of ["world", "orders", "quests", "evolution", "plant"]) assert.deepEqual(take(busyPorts[name], 50), take(quietPorts[name], 50), name);
  const firsts = NAMES.map(n => expected(seed, n, 8).join());
  assert.equal(new Set(firsts).size, NAMES.length);
  assert.notDeepEqual(expected([5, 6], "world", 8), expected([6, 5], "world", 8));
  assert.deepEqual(expected([5, 6], "world", 8), expected([5, 6], "world", 8));
});

test("rng: ports follow the state object the getter returns", () => {
  let current = rng.createRngState({ seed: [1, 2] });
  const ports = rng.createStreamPorts(() => current);
  ports.world();
  current = rng.createRngState({ seed: [3, 4] });
  assert.equal(ports.world(), rng.drawAt([3, 4], 1, 0));
  assert.equal(current.streams.world, 1);
});

test("rng: the last counter draws once, then the stream is exhausted without wrap or reseed", () => {
  const state = rng.createRngState({ seed: [9, 9] });
  state.streams.world = LIMIT - 1;
  const ports = rng.createStreamPorts(() => state);
  assert.equal(ports.world(), rng.drawAt([9, 9], 1, LIMIT - 1));
  assert.equal(state.streams.world, LIMIT);
  const before = clone(state);
  for (let i = 0; i < 3; i++) {
    assert.throws(() => ports.world(), err => err instanceof rng.RngExhaustedError && err.code === "KF_RNG_EXHAUSTED" && err.stream === "world" && err.n === LIMIT);
  }
  assert.deepEqual(state, before, "seed, epoch, history and counters are untouched");
  assert.equal(ports.orders(), rng.drawAt([9, 9], 2, 0), "other streams keep working");
  assert.throws(() => rng.drawAt([9, 9], 1, LIMIT), rng.RngExhaustedError);
  assert.throws(() => rng.drawAt([9, 9], 1, LIMIT + 2), RangeError);
});

test("rng: a bad counter or a bad seed throws and writes nothing", () => {
  for (const n of [-1, 0.5, LIMIT + 2, NaN, "3", undefined]) {
    const state = rng.createRngState({ seed: [1, 1] });
    state.streams.plant = n;
    assert.throws(() => rng.createStreamPorts(() => state).plant(), RangeError);
    assert.ok(Object.is(state.streams.plant, n));
  }
  const state = rng.createRngState({ seed: [1, 1] });
  state.seed = [1];
  assert.throws(() => rng.createStreamPorts(() => state).plant(), RangeError);
  assert.equal(state.streams.plant, 0);
});

test("rng: a saved copy of the state continues exactly where it stopped", () => {
  const state = rng.createRngState({ seed: [42, 43], origin: "migrated" });
  const ports = rng.createStreamPorts(() => state);
  for (const name of NAMES) take(ports[name], 17);
  const saved = JSON.stringify(state);
  const ahead = NAMES.map(n => take(ports[n], 100));
  const loaded = rng.normalizeRngState(JSON.parse(saved));
  assert.equal(loaded.status, "ok");
  const again = rng.createStreamPorts(() => loaded.rng);
  assert.deepEqual(NAMES.map(n => take(again[n], 100)), ahead);
});

test("rng: new state and counter snapshot", () => {
  const seed = [7, 8];
  const state = rng.createRngState({ seed });
  assert.deepEqual(state, {
    v: 1, alg: rng.ALG_ID, origin: "fresh", epoch: 0, seed: [7, 8],
    streams: { world: 0, orders: 0, quests: 0, evolution: 0, harvest: 0, plant: 0 }, history: []
  });
  seed[0] = 99;
  assert.equal(state.seed[0], 7, "the seed is copied");
  assert.equal(rng.normalizeRngState(state).status, "ok");
  assert.throws(() => rng.createRngState({ seed: [1] }), RangeError);
  assert.throws(() => rng.createRngState({ seed: [1, 2], origin: "other" }), RangeError);
  for (const d of V.digests) {
    const snap = rng.snapshotCounters(rng.createRngState({ seed: d.seed }));
    assert.equal(snap.seedDigest, d.digest);
    assert.deepEqual(Object.keys(snap), ["alg", "epoch", "seedDigest", "streams"]);
  }
  const snap = rng.snapshotCounters(state);
  state.streams.world = 5;
  assert.equal(snap.streams.world, 0, "the snapshot is detached");
});

// --- Stored state -----------------------------------------------------------------------------

test("rng: every stored variant of KF-03D.0 is judged, and the input is left alone", () => {
  const wanted = {
    "rng-valid": "ok", "rng-valid-with-history": "ok", "rng-unknown-stream": "ok", "rng-extra-keys": "ok", "rng-exhausted": "ok",
    "rng-unknown-alg": "unsupported", "rng-unknown-version": "unsupported",
    "rng-array": "corrupt", "rng-bad-stream-name": "corrupt", "rng-counter-fraction": "corrupt", "rng-counter-negative": "corrupt",
    "rng-counter-over-limit": "corrupt", "rng-empty-object": "corrupt", "rng-null": "corrupt", "rng-number": "corrupt",
    "rng-oversize": "corrupt", "rng-seed-out-of-range": "corrupt", "rng-string": "corrupt", "rng-too-many-history": "corrupt",
    "rng-too-many-streams": "corrupt", "rng-unsafe-key": "corrupt"
  };
  const files = fs.readdirSync(path.join(ROOT, "tests/fixtures/saves")).filter(f => /^rng-.*\.json$/.test(f)).map(f => f.slice(0, -5));
  assert.deepEqual(files.sort(), Object.keys(wanted).sort());
  for (const [name, status] of Object.entries(wanted)) {
    const raw = fixture(`${name}.json`).rng;
    const before = JSON.stringify(raw);
    const res = rng.normalizeRngState(raw);
    assert.equal(res.status, status, name);
    assert.equal(JSON.stringify(raw), before, name);
    assert.equal("rng" in res, status === "ok", name);
  }
  assert.equal(rng.normalizeRngState(undefined).status, "absent");
  assert.equal(rng.normalizeRngState(fixture("rng-unknown-stream.json").rng).rng.streams["future:stream"], 5);
  const extra = rng.normalizeRngState(fixture("rng-extra-keys.json").rng).rng;
  assert.deepEqual(Object.keys(extra), ["v", "alg", "origin", "epoch", "seed", "streams", "history"]);
});

test("rng: a sparse seed or history is corrupt", () => {
  const base = () => rng.createRngState({ seed: [1, 2] });
  const entry = { epoch: 1, reason: "corrupt", alg: "a", at: 0, ack: false };
  const holeAt = (i, list) => { delete list[i]; return list; };
  for (const [label, change] of [
    ["both seed words", { seed: Array(2) }],
    ["first seed word", { seed: holeAt(0, [1, 2]) }],
    ["second seed word", { seed: holeAt(1, [1, 2]) }],
    ["history of holes", { history: Array(3) }],
    ["a hole among entries", { history: holeAt(1, [entry, entry, entry]) }]
  ]) {
    assert.equal(rng.normalizeRngState({ ...base(), ...change }).status, "corrupt", label);
  }
  assert.equal(rng.normalizeRngState({ ...base(), history: [entry, entry] }).status, "ok");
});

test("rng: hostile nesting is reported as corrupt, never thrown", () => {
  const good = JSON.stringify(rng.createRngState({ seed: [1, 2] }));
  const nested = d => "[".repeat(d) + "]".repeat(d);
  const objects = d => '{"a":'.repeat(d) + "0" + "}".repeat(d);
  for (const [label, text] of [
    ["arrays, no state", `{"a":${nested(4000)}}`],
    ["arrays inside a valid state", good.replace("{", `{"x":${nested(3900)},`)],
    ["objects", objects(1300)],
    ["a bare array", nested(4095)]
  ]) {
    assert.ok(text.length <= rng.RNG_STATE_MAX_BYTES, `${label} is within the size limit`);
    assert.equal(rng.normalizeRngState(JSON.parse(text)).status, "corrupt", label);
  }
  let deep = [];
  for (let i = 0; i < 200_000; i++) deep = [deep];
  assert.equal(rng.normalizeRngState(deep).status, "corrupt");
  const loop = {};
  for (let i = 0; i < 100; i++) loop[`k${i}`] = loop;
  assert.deepEqual(rng.normalizeRngState(loop), { status: "corrupt", detail: "too deep" }, "a branching cycle ends at the depth limit");
  // Shallow but wide: shared arrays, 100^5 paths, nothing deeper than 8. Only the node limit ends this one.
  let shared = [1];
  for (let i = 0; i < 5; i++) shared = new Array(100).fill(shared);
  assert.deepEqual(rng.normalizeRngState({ x: shared }), { status: "corrupt", detail: "too large" });
  assert.equal(rng.normalizeRngState({ ...JSON.parse(good), x: new Array(1e8) }).status, "corrupt");
});

test("rng: the depth limit of a stored state, and unsafe keys down to it", () => {
  const good = JSON.stringify(rng.createRngState({ seed: [1, 2] }));
  // The state is level 1, so an extra field holding n nested arrays reaches level n + 1.
  const withExtra = json => rng.normalizeRngState(JSON.parse(good.replace("{", `{"x":${json},`))).status;
  assert.equal(rng.RNG_STATE_MAX_DEPTH, 8);
  assert.equal(withExtra("[".repeat(7) + "]".repeat(7)), "ok");
  assert.equal(withExtra("[".repeat(8) + "]".repeat(8)), "corrupt");
  assert.equal(withExtra('[[[[{"safe":1}]]]]'), "ok");
  for (const key of ["__proto__", "constructor", "prototype"]) assert.equal(withExtra(`[[[[{"${key}":1}]]]]`), "corrupt", key);
});

test("rng: an unsafe key spoils an otherwise valid stored state", () => {
  const good = JSON.stringify(rng.createRngState({ seed: [1, 2] }));
  const withKey = (at, key) => JSON.parse(good.replace(at, `${at}"${key}":0,`));
  assert.equal(rng.normalizeRngState(JSON.parse(good)).status, "ok");
  // "constructor" and "prototype" are also well-formed stream names.
  for (const key of ["__proto__", "constructor", "prototype"]) {
    assert.equal(rng.normalizeRngState(withKey("{", key)).status, "corrupt", `top level ${key}`);
    assert.equal(rng.normalizeRngState(withKey('"streams":{', key)).status, "corrupt", `stream ${key}`);
  }
});

test("rng: an exhausted stored state stays exactly as it is, never reseeded", () => {
  const raw = fixture("rng-exhausted.json").rng;
  const res = rng.normalizeRngState(raw);
  assert.equal(res.status, "ok");
  assert.deepEqual(res.exhausted, ["plant"]);
  assert.deepEqual(res.rng, raw);
  assert.deepEqual(rng.normalizeRngState(fixture("rng-valid.json").rng).exhausted, []);
});

test("rng: size, count, shape and epoch limits of a stored state", () => {
  const base = () => rng.createRngState({ seed: [1, 2] });
  const status = change => {
    const state = base();
    change(state);
    return rng.normalizeRngState(state).status;
  };
  const padTo = bytes => s => { s.pad = ""; s.pad = "x".repeat(bytes - JSON.stringify(s).length); };
  assert.equal(status(padTo(8192)), "ok");
  assert.equal(status(padTo(8193)), "corrupt");
  assert.equal(status(s => { s.pad = "ş".repeat(4100); }), "corrupt", "the limit is in bytes, not characters");
  const streams = count => s => { for (let i = 0; Object.keys(s.streams).length < count; i++) s.streams[`x${i}`] = 0; };
  assert.equal(status(streams(64)), "ok");
  assert.equal(status(streams(65)), "corrupt");
  const entry = { epoch: 1, reason: "corrupt", alg: "a", at: 0, ack: false };
  assert.equal(status(s => { s.history = Array.from({ length: 8 }, () => entry); }), "ok");
  assert.equal(status(s => { s.history = Array.from({ length: 9 }, () => entry); }), "corrupt");
  for (const bad of [{ reason: "other" }, { ack: 1 }, { at: -1 }, { epoch: 2 ** 32 }, { alg: 3 }]) {
    assert.equal(status(s => { s.history = [{ ...entry, ...bad }]; }), "corrupt", JSON.stringify(bad));
  }
  assert.equal(status(s => { delete s.streams.harvest; }), "corrupt", "a missing counter is not zero");
  assert.equal(status(s => { delete s.history; }), "corrupt");
  assert.equal(status(s => { s.epoch = rng.MAX_EPOCH; }), "ok");
  for (const epoch of [2 ** 32, 2 ** 32 + 3, -1, 1.5, "1", null]) assert.equal(status(s => { s.epoch = epoch; }), "corrupt", String(epoch));
  assert.equal(status(s => { s.self = s; }), "corrupt");
  assert.equal(status(s => { s.big = 1n; }), "corrupt");
});

// --- Canonical text ---------------------------------------------------------------------------

test("rng: canonical text, UTF-8 bytes and seed equal the separate reference", () => {
  assert.ok(V.canonical.length >= 11);
  for (const c of V.canonical) {
    const text = rng.canonicalize(JSON.parse(c.json));
    assert.equal(text, c.canonical, c.json);
    assert.equal(hex(rng.utf8Bytes(text)), c.utf8Hex, c.json);
    assert.deepEqual(rng.deriveSeedFromBytes(rng.SEED_TAGS.migrate, 0, rng.utf8Bytes(text)), c.seed, c.json);
  }
});

test("rng: an unpaired surrogate is escaped by the canonical text and refused as raw UTF-8", () => {
  assert.equal(rng.canonicalize("\ud800"), '"\\ud800"');
  assert.equal(rng.canonicalize("\udc00a"), '"\\udc00a"');
  for (const bad of ["\ud800", "\udc00", "a\ud800b", "\udc00\ud800"]) assert.throws(() => rng.utf8Bytes(bad), rng.CanonicalizationError);
  assert.equal(hex(rng.utf8Bytes("\ud83c\udf3e")), "f09f8cbe");
});

test("rng: depth, node, cycle and value limits of the canonical text", () => {
  const nest = depth => (depth === 1 ? 1 : [nest(depth - 1)]);
  assert.equal(rng.canonicalize(nest(8)), "[[[[[[[1]]]]]]]");
  assert.throws(() => rng.canonicalize(nest(9)), /too deep/);
  assert.doesNotThrow(() => rng.canonicalize(new Array(199_999).fill(0)));
  assert.throws(() => rng.canonicalize(new Array(200_000).fill(0)), /too many nodes/);
  const self = {};
  self.self = self;
  assert.throws(() => rng.canonicalize(self), /cycle/);
  const shared = { a: 1 };
  assert.equal(rng.canonicalize([shared, shared]), '[{"a":1},{"a":1}]', "a repeated object is not a cycle");
  for (const bad of [NaN, Infinity, -Infinity, undefined, 1n, () => 1, new Map(), new Date(0), [undefined], [1, , 2]]) {
    assert.throws(() => rng.canonicalize(bad), rng.CanonicalizationError, String(bad));
  }
  for (const key of ["__proto__", "constructor", "prototype"]) {
    assert.throws(() => rng.canonicalize(JSON.parse(`{"a":{"${key}":1}}`)), /unsafe key/);
  }
  assert.equal(rng.canonicalize({ a: undefined, b: 1, rng: self }), '{"b":1}');
});

// --- Seed derivation --------------------------------------------------------------------------

test("rng: IV and padding are exactly the fixed definition", () => {
  const frac32 = x => Math.floor((x % 1) * 2 ** 32);
  assert.deepEqual(V.iv, [frac32(Math.sqrt(2)), frac32(Math.sqrt(5))], "the SHA-256 H0 and H2 constants");
  for (const p of V.padding) assert.equal(hex(rng.padMessage(pattern(p.length))), p.paddedHex, String(p.length));
  assert.equal(hex(rng.padMessage(new Uint8Array(0))), "80" + "00".repeat(15));
  for (let length = 0; length <= 64; length++) assert.equal(rng.padMessage(pattern(length)).length % 16, 0, String(length));
  for (const m of V.messages) {
    assert.deepEqual(rng.deriveSeedFromBytes(m.tag, m.epoch, pattern(m.length)), m.seed, `${m.tag} ${m.epoch} ${m.length}`);
  }
});

test("rng: epochs that do not fit one word are refused, not truncated", () => {
  const bytes = pattern(20);
  const state = validated(fixture("level-10.json"));
  for (const epoch of [2 ** 32, 2 ** 32 + 3, -1, 1.5, NaN, Infinity, "3", null, undefined]) {
    assert.throws(() => rng.deriveSeedFromBytes(rng.SEED_TAGS.corrupt, epoch, bytes), RangeError, String(epoch));
    assert.throws(() => rng.deriveReseedSeed(state, { reason: "corrupt", epoch }), RangeError, String(epoch));
  }
  assert.doesNotThrow(() => rng.deriveReseedSeed(state, { reason: "corrupt", epoch: rng.MAX_EPOCH }));
  assert.throws(() => rng.deriveReseedSeed(state, { reason: "corrupt", epoch: 0 }), RangeError, "0 belongs to migration");
  assert.throws(() => rng.deriveReseedSeed(state, { reason: "canonical-failed", epoch: 1 }), RangeError);
  assert.throws(() => rng.deriveSeedFromBytes(2 ** 32, 0, bytes), RangeError);
});

test("rng: the third reseed does not repeat the migration sequence", () => {
  // Plan 6.2 wrote the reseed domain as 0x4B464D32 ^ epoch, which at epoch 3 is the migration tag.
  assert.equal((0x4b464d32 ^ 3) >>> 0, rng.SEED_TAGS.migrate);
  const state = validated(fixture("level-10.json"));
  const migrate = rng.deriveMigrationSeed(state);
  for (const reason of ["corrupt", "unsupported", "exhausted"]) {
    assert.notDeepEqual(rng.deriveReseedSeed(state, { reason, epoch: 3 }), migrate, reason);
  }
  // Distinct (tag, epoch) inputs give distinct starting keys. The 64-bit results are only observed
  // to differ here; nothing guarantees that for every input.
  const seen = new Set([migrate.join()]);
  for (const reason of ["corrupt", "unsupported", "exhausted"]) {
    for (let epoch = 1; epoch <= 16; epoch++) seen.add(rng.deriveReseedSeed(state, { reason, epoch }).join());
  }
  assert.equal(seen.size, 1 + 3 * 16);
});

// --- Migration seed of old saves --------------------------------------------------------------

test("rng: migration and reseed seeds of the synthetic saves equal the separate reference", () => {
  assert.equal(V.states.length, 6);
  for (const s of V.states) {
    const state = validated(fixture(s.file));
    const bytes = rng.utf8Bytes(rng.canonicalize(rng.migrationProjection(state)));
    assert.equal(bytes.length, s.canonicalBytes, s.file);
    assert.equal(sha256(bytes), s.canonicalSha256, s.file);
    assert.deepEqual(rng.deriveMigrationSeed(state), s.migrate, s.file);
    assert.deepEqual(rng.deriveReseedSeed(state, { reason: "corrupt", epoch: 1 }), s.corrupt1, s.file);
    assert.deepEqual(rng.deriveReseedSeed(state, { reason: "unsupported", epoch: 3 }), s.unsupported3, s.file);
    assert.deepEqual(rng.deriveReseedSeed(state, { reason: "exhausted", epoch: 3 }), s.exhausted3, s.file);
  }
});

const reversedKeys = v =>
  Array.isArray(v) ? v.map(reversedKeys)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).reverse().map(k => [k, reversedKeys(v[k])]))
      : v;

test("rng: key order, clock fields, rng and unknown fields do not move the seed; progress does", () => {
  const raw = fixture("level-50.json");
  const seed = rng.deriveMigrationSeed(validated(raw));
  const same = (change, label) => {
    const copy = clone(raw);
    change(copy);
    assert.deepEqual(rng.deriveMigrationSeed(validated(copy)), seed, label);
  };
  assert.deepEqual(rng.deriveMigrationSeed(validated(reversedKeys(raw))), seed, "key order");
  for (const key of ["lastSeen", "lastPass", "lastAuto", "next", "nextEv", "nextBulk", "seasonUntil"]) {
    same(s => { s[key] += 12345; }, key);
    same(s => { delete s[key]; }, `missing ${key}`);
  }
  same(s => { s.plots.forEach(p => { p.at += 5000; }); }, "plot planting times");
  same(s => { s.gh.plots.forEach(p => { p.at += 5000; }); }, "greenhouse planting times");
  same(s => { s.farmers.forEach(f => { f.until += 5000; }); }, "order deadlines");
  same(s => { s.daily.lastClaim += 5000; }, "daily claim time");
  same(s => { for (const a of ["hen", "cow", "bee"]) s[a].last += 5000; }, "animal times");
  same(s => { s.rng = rng.createRngState({ seed: [1, 2] }); }, "a top-level rng field");
  same(s => { s.stats.rng = undefined; s.future = { rng: 1, a: 2 }; }, "unknown root fields");
  for (const [label, change] of [
    ["coins", s => { s.coins += 1; }],
    ["xp", s => { s.xp += 1; }],
    ["streak", s => { s.daily.streak += 1; }],
    ["a plot", s => { s.plots[0].open = !s.plots[0].open; }]
  ]) {
    const copy = clone(raw);
    change(copy);
    assert.notDeepEqual(rng.deriveMigrationSeed(validated(copy)), seed, label);
  }
});

const deepFreeze = v => {
  if (v && typeof v === "object") Object.values(v).forEach(deepFreeze);
  return Object.freeze(v);
};

test("rng: zeros leave only the five counters of the seed input, and the save is not edited", () => {
  const state = validated(fixture("level-10.json"));
  state.coins = 0;
  state.daily.streak = 0;
  const before = JSON.stringify(state);
  deepFreeze(state);
  const p = rng.migrationProjection(state);
  rng.deriveMigrationSeed(state);
  assert.equal(JSON.stringify(state), before);
  for (const key of ["up", "inv", "prod", "stats", "achTier"]) {
    assert.ok(Object.values(state[key]).includes(0), `${key} has a zero to drop`);
    assert.deepEqual(p[key], Object.fromEntries(Object.entries(state[key]).filter(([, v]) => v !== 0)), key);
  }
  assert.equal(p.coins, 0);
  assert.equal(p.dailyStreak, 0);
  assert.equal(p.set, 0);
  assert.equal(p.season, 0);
  assert.ok(p.quests.some(q => q.p === 0), "a zero quest progress stays");
});

test("rng: a new catalog entry at zero keeps an old save's seed; a non-zero value changes it", () => {
  const { catalogs } = game();
  const raw = fixture("level-10.json");
  const seed = rng.deriveMigrationSeed(validated(raw));
  const grown = {
    ...catalogs,
    baseCrops: { ...catalogs.baseCrops, newcrop: { ...catalogs.baseCrops.wheat, n: "Yeni" } },
    baseProd: { ...catalogs.baseProd, newprod: { n: "Yeni", e: "x", v: 1 } },
    upgrades: { ...catalogs.upgrades, newup: { max: 3 } }
  };
  const loaded = validated(raw, grown);
  assert.equal(loaded.inv.newcrop, 0);
  assert.equal(loaded.prod.newprod, 0);
  loaded.up.newup = 0; // as a later default state would fill it
  loaded.stats.newstat = 0;
  loaded.achTier.newtrack = 0;
  assert.deepEqual(rng.deriveMigrationSeed(loaded), seed);
  for (const [key, name] of [["inv", "newcrop"], ["prod", "newprod"], ["up", "newup"], ["stats", "newstat"], ["achTier", "newtrack"]]) {
    const changed = clone(loaded);
    changed[key][name] = 1;
    assert.notEqual(rng.canonicalize(rng.migrationProjection(changed)), rng.canonicalize(rng.migrationProjection(loaded)), key);
    assert.notDeepEqual(rng.deriveMigrationSeed(changed), seed, key);
  }
});

// Every list and map the validator bounds, filled to its bound.
function largestAcceptedSave() {
  const { catalogs } = game();
  const save = fixture("level-10.json");
  delete save.rng;
  const gen = [];
  const refs = [...Object.keys(catalogs.baseCrops)];
  for (let i = 0; i < 5000; i++) {
    const k = `gen${i}`;
    const need = Object.fromEntries([k, ...refs.slice(0, 9)].map(ref => [ref, 1000]));
    gen.push({ k, n: "Ürün".repeat(20), e: "🌾", cost: 1, sell: 2, t: 10, lv: 100000, pk: `art${i}`, pn: "Ürün".repeat(20), pe: "🫙", pv: 5, need });
  }
  save.gen = gen;
  const full = (keys, value) => Object.fromEntries(keys.map(k => [k, value]));
  save.set = 1000;
  save.plots = Array.from({ length: 36 }, () => ({ open: true, crop: "gen4999", at: 1, dur: 1, wet: true }));
  save.inv = full([...refs, ...gen.map(g => g.k)], 7);
  save.prod = full([...Object.keys(catalogs.baseProd), ...gen.map(g => g.pk)], 7);
  save.up = Object.fromEntries(Object.entries(catalogs.upgrades).map(([k, u]) => [k, u.max]));
  save.stats = full(Object.keys(validated(fixture("new-farm.json")).stats), 9);
  save.ach = full([...catalogs.validAchIds], 1_760_000_000_000);
  save.achTier = full([...catalogs.validTrackKeys], 10000);
  save.quests = Array.from({ length: 20 }, () => ({ t: "harvest", k: "gen4999", n: 1e9, p: 1, r: 1 }));
  return save;
}

const countNodes = v => 1 + (v && typeof v === "object" ? Object.values(v).reduce((sum, x) => sum + countNodes(x), 0) : 0);
const depthOf = v => 1 + (v && typeof v === "object" ? Math.max(0, ...Object.values(v).map(depthOf)) : 0);

test("rng: the largest save the validator accepts fits the node and depth limits", () => {
  const raw = largestAcceptedSave();
  const state = validated(raw);
  assert.equal(state.gen.length, 5000);
  const projection = rng.migrationProjection(state);
  const nodes = countNodes(projection);
  assert.ok(nodes > 120_000 && nodes <= rng.CANONICAL_MAX_NODES, `${nodes} nodes`);
  assert.ok(depthOf(projection) <= rng.CANONICAL_MAX_DEPTH, `depth ${depthOf(projection)}`);
  const seed = rng.deriveMigrationSeed(state);
  assert.equal(seed.length, 2);
  // One more generated product is refused by the validator, so this is the upper end.
  raw.gen.push({ ...raw.gen[0], k: "gen5000", pk: "art5000" });
  assert.equal(saveState.validateAndMigrateSave(raw, game().catalogs, { nowMs: 1 }).ok, false);
});
