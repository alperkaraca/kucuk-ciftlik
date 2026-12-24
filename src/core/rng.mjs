// Küçük Çiftlik — persistent seeded randomness (KF-03D.1, connected in KF-03D.3).
// Pure: no DOM, storage, clock, ambient randomness, timer or import.
//
// The Philox4x32-10 round function and key schedule are a JavaScript translation of
// include/Random123/philox.h from Random123, tag v1.14.0,
// commit 726a093cd9a73f3ec3c8d7a70ff10ed8efec8d13 (https://github.com/DEShawResearch/random123).
//   philox.h    sha256 6c2ef219a855885499a73b338d5f41dafe079618b2dae2f60ea86ee785d771e2
//   kat_vectors sha256 aab5ebabf40003f63d6d87b24cbd2c8a02652e00cf8bad64226fd50586929183
//   LICENSE     sha256 5fd0885ab205878bd90c19144677286252eb9b988c1545a3a910edfe1e27b6df
//
// Its license (BSD 3-clause):
//
// Copyright 2010-2012, D. E. Shaw Research.   (LICENSE)
// Copyright 2010-2011, D. E. Shaw Research.   (philox.h)
// All rights reserved.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
// * Redistributions of source code must retain the above copyright
//   notice, this list of conditions, and the following disclaimer.
//
// * Redistributions in binary form must reproduce the above copyright
//   notice, this list of conditions, and the following disclaimer in the
//   documentation and/or other materials provided with the distribution.
//
// * Neither the name of D. E. Shaw Research nor the names of its
//   contributors may be used to endorse or promote products derived from
//   this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
//
// Everything below the Philox functions (streams, counters, canonical text, seed derivation)
// is this project's own. ALG_ID covers all of it: changing a constant, the draw layout, a stream
// id or the seed derivation needs a new ALG_ID, never a silent edit.

export const RNG_VERSION = 1;
export const ALG_ID = "philox4x32-10/kf1";

export const STREAM_IDS = Object.freeze({
  world: 1,
  orders: 2,
  quests: 3,
  evolution: 4,
  harvest: 5,
  plant: 6
});
const STREAM_NAMES = Object.freeze(Object.keys(STREAM_IDS));

/** Counter word 3 of every gameplay draw. */
export const DRAW_DOMAIN = 0x4b464431;
/** A counter equal to this value is exhausted: nothing more can be drawn, nothing wraps. */
export const COUNTER_LIMIT = 2 ** 52;
/** The epoch is one 32-bit word of the seed derivation; a larger one is refused, never truncated. */
export const MAX_EPOCH = 0xffffffff;

/** First word of the derivation key, one per reason. */
export const SEED_TAGS = Object.freeze({
  migrate: 0x4b464d31,
  corrupt: 0x4b464d32,
  unsupported: 0x4b464d33,
  exhausted: 0x4b464d34
});
const SEED_DIGEST_TAG = 0x4b464d35;
// The first and third SHA-256 initial hash values, borrowed only as openly chosen constants.
// The derivation is not SHA-256 and is not cryptographic.
const IV0 = 0x6a09e667;
const IV1 = 0x3c6ef372;

export const CANONICAL_MAX_DEPTH = 8;
export const CANONICAL_MAX_NODES = 200_000;
export const RNG_STATE_MAX_BYTES = 8192;
/** The stored value is level 1; a well-formed state needs 4 (history, entry, field). */
export const RNG_STATE_MAX_DEPTH = 8;
export const RNG_MAX_STREAMS = 64;
export const RNG_MAX_HISTORY = 8;

const ORIGINS = new Set(["fresh", "migrated"]);
const REASONS = new Set(["corrupt", "unsupported", "exhausted", "canonical-failed"]);
const RESEED_REASONS = new Set(["corrupt", "unsupported", "exhausted"]);
const STREAM_NAME = /^[a-z][a-z0-9:_-]{0,31}$/;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export class RngExhaustedError extends Error {
  constructor(stream, n) {
    super(`RNG stream ${stream} is exhausted`);
    this.name = "RngExhaustedError";
    this.code = "KF_RNG_EXHAUSTED";
    this.stream = stream;
    this.n = n;
  }
}

export class CanonicalizationError extends Error {
  constructor(reason) {
    super(`Cannot canonicalize: ${reason}`);
    this.name = "CanonicalizationError";
    this.code = "KF_CANONICAL_FAILED";
  }
}

const isUint32 = x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff;
const isEpoch = x => Number.isInteger(x) && x >= 0 && x <= MAX_EPOCH;
const isCounter = x => Number.isInteger(x) && x >= 0 && x <= COUNTER_LIMIT;
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isPlainObject = value => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
};

function assertWords(words, count, label) {
  if (!Array.isArray(words) || words.length !== count) throw new RangeError(`${label} needs ${count} words`);
  for (let i = 0; i < count; i++) {
    if (!isUint32(words[i])) throw new RangeError(`${label} word ${i} is not an unsigned 32-bit integer`);
  }
}

// --- Philox4x32 (translated from Random123 philox.h) ----------------------------------------

const M0 = 0xd2511f53;
const M1 = 0xcd9e8d57;
const W0 = 0x9e3779b9;
const W1 = 0xbb67ae85;

// The high word of a*b from 16-bit parts; every partial product is exact in a double.
function mulhi(a, b) {
  const aL = a & 0xffff, aH = a >>> 16, bL = b & 0xffff, bH = b >>> 16;
  const p0 = aL * bL, p1 = aH * bL, p2 = aL * bH, p3 = aH * bH;
  const mid = (p0 >>> 16) + (p1 & 0xffff) + (p2 & 0xffff);
  return (p3 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16)) >>> 0;
}

/** [high, low] 32-bit words of the 64-bit product of two unsigned 32-bit integers. */
export function mulhilo32(a, b) {
  return [mulhi(a, b), Math.imul(a, b) >>> 0];
}

/** The bijection with a chosen round count. Only the known-answer tests use anything but 10. */
export function philox4x32Rounds(counter, key, rounds) {
  assertWords(counter, 4, "counter");
  assertWords(key, 2, "key");
  let [c0, c1, c2, c3] = counter;
  let [k0, k1] = key;
  for (let r = 0; r < rounds; r++) {
    if (r > 0) {
      k0 = (k0 + W0) >>> 0;
      k1 = (k1 + W1) >>> 0;
    }
    const hi0 = mulhi(M0, c0), lo0 = Math.imul(M0, c0) >>> 0;
    const hi1 = mulhi(M1, c2), lo1 = Math.imul(M1, c2) >>> 0;
    c0 = (hi1 ^ c1 ^ k0) >>> 0;
    c1 = lo1;
    c2 = (hi0 ^ c3 ^ k1) >>> 0;
    c3 = lo0;
  }
  return [c0, c1, c2, c3];
}

export function philox4x32_10(counter, key) {
  return philox4x32Rounds(counter, key, 10);
}

// --- Draws and streams ------------------------------------------------------------------------

/** 53 bits of two output words as a double: the top 27 of the first, the top 26 of the second. */
export function unitFromWords(w0, w1) {
  return ((w0 >>> 5) * 67108864 + (w1 >>> 6)) / 9007199254740992;
}

/** Draw number n of a stream: a double in [0, 1) with 53 bits. A function of its arguments only. */
export function drawAt(seed, streamId, n) {
  if (!isUint32(streamId) || streamId === 0) throw new RangeError("invalid stream id");
  if (!isCounter(n)) throw new RangeError("invalid draw counter");
  if (n === COUNTER_LIMIT) throw new RngExhaustedError(streamId, n);
  assertWords(seed, 2, "seed");
  const w = philox4x32_10([n >>> 0, Math.floor(n / 0x100000000), streamId, DRAW_DOMAIN], seed);
  return unitFromWords(w[0], w[1]);
}

export function createRngState({ seed, origin = "fresh" } = {}) {
  assertWords(seed, 2, "seed");
  if (!ORIGINS.has(origin)) throw new RangeError("invalid origin");
  return {
    v: RNG_VERSION,
    alg: ALG_ID,
    origin,
    epoch: 0,
    seed: [seed[0], seed[1]],
    streams: Object.fromEntries(STREAM_NAMES.map(name => [name, 0])),
    history: []
  };
}

/**
 * One function per stream, each reading and advancing the counter in `getRng()`, so the state
 * object stays the only copy. A draw that throws leaves every counter where it was; an exhausted
 * stream is never wrapped or reseeded here.
 */
export function createStreamPorts(getRng) {
  const port = name => () => {
    const rng = getRng();
    const n = rng.streams[name];
    if (!isCounter(n)) throw new RangeError(`invalid counter for stream ${name}`);
    if (n === COUNTER_LIMIT) throw new RngExhaustedError(name, n);
    const value = drawAt(rng.seed, STREAM_IDS[name], n);
    rng.streams[name] = n + 1;
    return value;
  };
  return Object.freeze(Object.fromEntries(STREAM_NAMES.map(name => [name, port(name)])));
}

const seedDigest = seed => {
  assertWords(seed, 2, "seed");
  const bytes = new Uint8Array(8);
  for (let i = 0; i < 8; i++) bytes[i] = (seed[i >> 2] >>> (8 * (i % 4))) & 0xff;
  return deriveSeedFromBytes(SEED_DIGEST_TAG, 0, bytes).map(word => word.toString(16).padStart(8, "0")).join("");
};

/**
 * A detached picture of where the streams stand: { alg, epoch, seedDigest, streams }.
 *
 * seedDigest is deriveSeedFromBytes(0x4B464D35, epoch 0, the two seed words as 8 little-endian
 * bytes), written as 16 lower-case hex digits.
 *
 * Contract: a snapshot is for comparing and diagnosing. It is not saved with the game and cannot
 * resume a sequence, since it does not carry the seed; resume from a copy of the whole rng state.
 * Before reading its counters against a state, check snapshotBelongsTo().
 */
export function snapshotCounters(rng) {
  return { alg: rng.alg, epoch: rng.epoch, seedDigest: seedDigest(rng.seed), streams: { ...rng.streams } };
}

// The same rule for the counters of a stored state and of a snapshot.
const hasValidCounters = streams => {
  if (!isPlainObject(streams)) return false;
  const entries = Object.entries(streams);
  return entries.length <= RNG_MAX_STREAMS &&
    entries.every(([name, n]) => !UNSAFE_KEYS.has(name) && STREAM_NAME.test(name) && isCounter(n)) &&
    STREAM_NAMES.every(name => hasOwn(streams, name));
};

/** Shape only, no state needed: what snapshotCounters() could have written. */
export function isWellFormedSnapshot(snapshot) {
  return isPlainObject(snapshot) && typeof snapshot.alg === "string" && isEpoch(snapshot.epoch) &&
    typeof snapshot.seedDigest === "string" && /^[0-9a-f]{16}$/.test(snapshot.seedDigest) &&
    hasValidCounters(snapshot.streams);
}

/**
 * Two separate checks: the snapshot must be well formed (isWellFormedSnapshot), and its identity
 * (algorithm, epoch, seed digest) must be the state's. Counter values are validated but not
 * compared. The digest is 64 bits and not cryptographic, so a different seed with the same digest
 * is very unlikely but not impossible.
 */
export function snapshotBelongsTo(snapshot, rng) {
  return isWellFormedSnapshot(snapshot) && snapshot.alg === rng.alg && snapshot.epoch === rng.epoch &&
    snapshot.seedDigest === seedDigest(rng.seed);
}

// --- Stored state -----------------------------------------------------------------------------

// Walks without recursion and stops at the depth or node limit, so hostile nesting, huge arrays and
// cycles cannot exhaust the stack. Returns why the value is refused, or null.
function shapeProblem(value) {
  const stack = [[value, 1]];
  let nodes = 0;
  while (stack.length) {
    const [v, depth] = stack.pop();
    if (depth > RNG_STATE_MAX_DEPTH) return "too deep";
    if (++nodes > RNG_STATE_MAX_BYTES) return "too large";
    if (v === null || typeof v !== "object") continue;
    const isList = Array.isArray(v);
    if (isList && v.length > RNG_STATE_MAX_BYTES) return "too large";
    for (const key of Object.getOwnPropertyNames(v)) {
      if (isList && key === "length") continue;
      if (!isList && UNSAFE_KEYS.has(key)) return "unsafe key";
      stack.push([v[key], depth + 1]);
    }
  }
  return null;
}

// Every index present: every() and map() would skip the holes of a sparse array.
const isDense = list => Array.from({ length: list.length }, (_, i) => i).every(i => hasOwn(list, i));

function utf8Length(text) {
  return utf8Bytes(text).length;
}

// countReset is optional: it marks an entry whose epoch does not continue the count before it, so
// only an entry of epoch 1 can carry it.
const isHistoryEntry = h =>
  isPlainObject(h) && isEpoch(h.epoch) && REASONS.has(h.reason) && typeof h.alg === "string" &&
  h.alg.length <= 64 && Number.isFinite(h.at) && h.at >= 0 && typeof h.ack === "boolean" &&
  (h.countReset === undefined || typeof h.countReset === "boolean") && (!h.countReset || h.epoch === 1);

const copyHistoryEntry = ({ epoch, reason, alg, at, ack, countReset }) =>
  countReset ? { epoch, reason, alg, at, ack, countReset } : { epoch, reason, alg, at, ack };

const isHistoryList = list => Array.isArray(list) && list.length <= RNG_MAX_HISTORY && isDense(list);

/**
 * Judge a stored `rng` value without changing it or making a new seed. `status` is "absent", "ok",
 * "corrupt" or "unsupported". A counter at the limit is valid: the result is "ok" and lists the
 * stream in `exhausted`. What to do about any of this belongs to the caller (and, for exhaustion,
 * to the player).
 */
export function normalizeRngState(raw) {
  if (raw === undefined) return { status: "absent" };
  const corrupt = detail => ({ status: "corrupt", detail });
  let json;
  try {
    const problem = shapeProblem(raw); // first: JSON.stringify recurses as deep as the value goes
    if (problem) return corrupt(problem);
    json = JSON.stringify(raw); // also rejects big integers
  } catch {
    return corrupt("unserializable");
  }
  if (!isPlainObject(raw) || typeof json !== "string") return corrupt("not an object");
  if (json.length > RNG_STATE_MAX_BYTES || utf8Length(json) > RNG_STATE_MAX_BYTES) return corrupt("too large");
  if (!Number.isInteger(raw.v) || typeof raw.alg !== "string") return corrupt("version");
  if (raw.v !== RNG_VERSION || raw.alg !== ALG_ID) return { status: "unsupported", alg: raw.alg };
  if (!ORIGINS.has(raw.origin)) return corrupt("origin");
  if (!isEpoch(raw.epoch)) return corrupt("epoch");
  if (!Array.isArray(raw.seed) || raw.seed.length !== 2 || !isDense(raw.seed) || !raw.seed.every(isUint32)) return corrupt("seed");

  if (!isPlainObject(raw.streams)) return corrupt("streams");
  const streams = Object.entries(raw.streams);
  if (streams.length > RNG_MAX_STREAMS) return corrupt("too many streams");
  if (!streams.every(([name, n]) => STREAM_NAME.test(name) && isCounter(n))) return corrupt("stream entry");
  // A missing counter is not read as zero: that would silently replay draws.
  if (!STREAM_NAMES.every(name => hasOwn(raw.streams, name))) return corrupt("missing stream");

  if (!isHistoryList(raw.history)) return corrupt("history");
  if (!raw.history.every(isHistoryEntry)) return corrupt("history entry");

  return {
    status: "ok",
    rng: {
      v: RNG_VERSION,
      alg: ALG_ID,
      origin: raw.origin,
      epoch: raw.epoch,
      seed: [raw.seed[0], raw.seed[1]],
      streams: Object.fromEntries(streams), // unknown stream names are kept
      history: raw.history.map(copyHistoryEntry)
    },
    exhausted: streams.filter(([, n]) => n === COUNTER_LIMIT).map(([name]) => name)
  };
}

/**
 * What can still be trusted of a refused block, for whoever starts the next sequence: null for an
 * absent or accepted one. It reads only; no seed, clock reading or history entry is made here.
 *
 * history is newest first. It is recovered whole or not at all. previousEpoch is the largest epoch
 * that can be verified: the block's own, and the entries back to the latest countReset. nextEpoch is
 * one more. When there is nothing to verify, or the count stands at MAX_EPOCH, it cannot continue:
 * countReset is true and nextEpoch is 1. A sequence numbered that way is not guaranteed to differ
 * from an earlier one. At MAX_EPOCH the next sequence also needs the player's consent.
 */
export function describeRngReset(raw, verdict = normalizeRngState(raw)) {
  if (verdict.status !== "corrupt" && verdict.status !== "unsupported") return null;
  const block = isPlainObject(raw) ? raw : {};
  const own = key => (hasOwn(block, key) ? block[key] : undefined);

  const list = own("history");
  const history = isHistoryList(list) && list.every(isHistoryEntry) ? list.map(copyHistoryEntry) : null;

  const epochs = isEpoch(own("epoch")) ? [own("epoch")] : [];
  if (history) {
    const reset = history.findIndex(entry => entry.countReset);
    epochs.push(...history.slice(0, reset < 0 ? history.length : reset + 1).map(entry => entry.epoch));
  }
  const previousEpoch = epochs.length ? Math.max(...epochs) : null;
  const needsConsent = previousEpoch === MAX_EPOCH;
  const countReset = previousEpoch === null || needsConsent;
  const alg = own("alg");

  return {
    reason: verdict.status,
    detail: verdict.detail ?? null,
    alg: typeof alg === "string" && alg.length <= 64 ? alg : null,
    previousEpoch,
    nextEpoch: countReset ? 1 : previousEpoch + 1,
    countReset,
    needsConsent,
    history: history ?? [],
    historyLost: history === null
  };
}

// --- Canonical text and seed derivation -------------------------------------------------------

/**
 * One text per value: object keys sorted by UTF-16 code unit, keys named "rng" left out at any
 * depth, strings as well-formed JSON.stringify writes them (an unpaired surrogate becomes \udxxx),
 * numbers as String(x) with -0 as 0, no spaces, no Unicode normalization.
 */
export function canonicalize(value) {
  let nodes = 0;
  const open = new Set();
  const fail = reason => { throw new CanonicalizationError(reason); };

  const walk = (v, depth) => {
    if (depth > CANONICAL_MAX_DEPTH) fail("too deep");
    if (++nodes > CANONICAL_MAX_NODES) fail("too many nodes");
    if (v === null) return "null";
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "string") return JSON.stringify(v);
    if (typeof v === "number") {
      if (!Number.isFinite(v)) fail("non-finite number");
      return String(v); // String(-0) is "0"
    }
    if (!Array.isArray(v) && !isPlainObject(v)) fail(`unsupported ${typeof v}`);
    if (open.has(v)) fail("cycle");
    open.add(v);
    let text;
    if (Array.isArray(v)) {
      const items = [];
      for (let i = 0; i < v.length; i++) items.push(walk(v[i], depth + 1));
      text = `[${items.join(",")}]`;
    } else {
      const keys = Object.keys(v);
      if (keys.some(key => UNSAFE_KEYS.has(key))) fail("unsafe key");
      text = `{${keys
        .filter(key => key !== "rng" && v[key] !== undefined)
        .sort()
        .map(key => `${JSON.stringify(key)}:${walk(v[key], depth + 1)}`)
        .join(",")}}`;
    }
    open.delete(v);
    return text;
  };

  return walk(value, 1);
}

/** UTF-8 written out, so no platform encoder can differ. An unpaired surrogate is refused. */
export function utf8Bytes(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdfff) {
      const low = text.charCodeAt(i + 1);
      if (c > 0xdbff || !(low >= 0xdc00 && low <= 0xdfff)) throw new CanonicalizationError("unpaired surrogate");
      c = 0x10000 + (c - 0xd800) * 0x400 + (low - 0xdc00);
      i++;
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** message ‖ 0x80 ‖ zeros up to 8 mod 16 ‖ byte length as 64 bits, little-endian. */
export function padMessage(bytes) {
  const length = bytes.length;
  const zerosEnd = length + 1 + ((8 - ((length + 1) % 16) + 16) % 16);
  const out = new Uint8Array(zerosEnd + 8);
  out.set(bytes);
  out[length] = 0x80;
  const low = length >>> 0;
  const high = Math.floor(length / 0x100000000);
  for (let i = 0; i < 4; i++) {
    out[zerosEnd + i] = (low >>> (8 * i)) & 0xff;
    out[zerosEnd + 4 + i] = (high >>> (8 * i)) & 0xff;
  }
  return out;
}

/**
 * 64-bit seed from a tag, an epoch and bytes. The key starts as [IV0 ^ tag, IV1 ^ epoch], so
 * different (tag, epoch) pairs start from different keys. That says nothing about the results:
 * two different inputs can still give the same 64-bit seed.
 */
export function deriveSeedFromBytes(tag, epoch, bytes) {
  if (!isUint32(tag)) throw new RangeError("invalid tag");
  if (!isEpoch(epoch)) throw new RangeError("epoch out of range");
  const message = padMessage(bytes);
  let key = [(IV0 ^ tag) >>> 0, (IV1 ^ epoch) >>> 0];
  for (let at = 0; at < message.length; at += 16) {
    const block = [0, 4, 8, 12].map(
      i => (message[at + i] | (message[at + i + 1] << 8) | (message[at + i + 2] << 16) | (message[at + i + 3] << 24)) >>> 0
    );
    const o = philox4x32_10(block, key);
    key = [(o[0] ^ o[2]) >>> 0, (o[1] ^ o[3]) >>> 0];
  }
  return key;
}

// The input of the migration seed (migrate-v1, frozen). Fields that loading fills from the current time are not listed. Zero entries
// of the five normalized counters are dropped, so a product or upgrade added to the catalog later
// (loaded as 0) does not move the seed of an old save. Builds new objects; never edits the state.
export function migrationProjection(state) {
  const nonZero = object => Object.fromEntries(Object.entries(object).filter(([, v]) => v !== 0));
  return {
    coins: state.coins,
    xp: state.xp,
    set: state.set,
    season: state.season,
    up: nonZero(state.up),
    inv: nonZero(state.inv),
    prod: nonZero(state.prod),
    stats: nonZero(state.stats),
    ach: state.ach,
    achTier: nonZero(state.achTier),
    gen: state.gen,
    dailyStreak: state.daily.streak,
    own: { hen: state.hen.own, cow: state.cow.own, bee: state.bee.own, gh: state.gh.own },
    plots: state.plots.map(p => [p.open ? 1 : 0, p.crop ?? ""]),
    quests: state.quests.map(({ t, k, n, p, r }) => ({ t, k, n, p, r }))
  };
}

const stateBytes = state => utf8Bytes(canonicalize(migrationProjection(state)));

/** Seed for a save that has no `rng` yet. `state` is the save validator's output. */
export function deriveMigrationSeed(state) {
  return deriveSeedFromBytes(SEED_TAGS.migrate, 0, stateBytes(state));
}

/** Seed for a new sequence after a break. `epoch` is the new epoch. Changes nothing. */
export function deriveReseedSeed(state, { reason, epoch } = {}) {
  if (!RESEED_REASONS.has(reason)) throw new RangeError("invalid reseed reason");
  if (!isEpoch(epoch) || epoch === 0) throw new RangeError("epoch out of range");
  return deriveSeedFromBytes(SEED_TAGS[reason], epoch, stateBytes(state));
}

// --- Starting a sequence (KF-03D.3) -------------------------------------------------------------
// These write `state.rng`. `seedWords` returns two fresh uint32 words and `readNowMs` the clock;
// both are called only when needed. The clock value is kept for diagnosis and feeds no seed.

/** A counter this close to the limit stops the game before the next action starts. */
export const RNG_RESERVE = 4096;

/** The first stream within `margin` draws of the limit, or null. */
export function streamNearLimit(rng, margin = RNG_RESERVE) {
  if (!rng) return null;
  return STREAM_NAMES.find(name => rng.streams[name] >= COUNTER_LIMIT - margin) ?? null;
}

// A new sequence after a break: all counters at zero and one more history entry, newest first.
// A farm that cannot be canonicalized still gets a sequence, from the entry port's words.
function sequenceAfterBreak(state, { reason, epoch, countReset, alg, history, origin }, { seedWords, readNowMs }) {
  let seed;
  let why = reason;
  try {
    seed = why === "canonical-failed" ? seedWords() : deriveReseedSeed(state, { reason, epoch });
  } catch (error) {
    if (!(error instanceof CanonicalizationError)) throw error;
    seed = seedWords();
    why = "canonical-failed";
  }
  const now = readNowMs();
  const entry = { epoch, reason: why, alg: alg ?? "", at: Number.isFinite(now) && now >= 0 ? now : 0, ack: false };
  if (countReset) entry.countReset = true;
  return { ...createRngState({ seed, origin }), epoch, history: [entry, ...history].slice(0, RNG_MAX_HISTORY) };
}

/** Replaces a refused block, described by the save validator's rngReset (§0.6 P11–P14). */
export function startSequenceAfterReset(state, rngReset, ports) {
  const { reason, nextEpoch: epoch, countReset, alg, history } = rngReset;
  // The refused block's origin cannot be verified; this seed, like a migration's, comes from the farm.
  state.rng = sequenceAfterBreak(state, { reason, epoch, countReset, alg, history, origin: "migrated" }, ports);
}

/**
 * Gives a farm its `rng` before anything draws. A kept block is left alone, a refused one is
 * replaced, a saved farm without one gets the migration seed and a new farm a fresh seed. Returns
 * the rngReset still waiting for the player's consent (nothing is changed then), or null.
 */
export function prepareRngState(state, { rngReset = null, fromSave = false, seedWords, readNowMs }) {
  if (state.rng) return null;
  if (rngReset) {
    if (rngReset.needsConsent) return rngReset;
    startSequenceAfterReset(state, rngReset, { seedWords, readNowMs });
    return null;
  }
  if (!fromSave) {
    state.rng = createRngState({ seed: seedWords(), origin: "fresh" });
    return null;
  }
  try {
    state.rng = createRngState({ seed: deriveMigrationSeed(state), origin: "migrated" });
  } catch (error) {
    if (!(error instanceof CanonicalizationError)) throw error;
    state.rng = sequenceAfterBreak(state,
      { reason: "canonical-failed", epoch: 1, countReset: false, alg: ALG_ID, history: [], origin: "migrated" },
      { seedWords, readNowMs });
  }
  return null;
}

/** The new sequence the player agreed to after exhaustion. Unknown stream names stay, at zero. */
export function reseedExhausted(state, ports) {
  const old = state.rng;
  const countReset = old.epoch === MAX_EPOCH;
  const next = sequenceAfterBreak(state, {
    reason: "exhausted", epoch: countReset ? 1 : old.epoch + 1, countReset,
    alg: old.alg, history: old.history, origin: old.origin
  }, ports);
  next.streams = Object.fromEntries(Object.keys(old.streams).map(name => [name, 0]));
  state.rng = next;
}
