import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import * as flowApi from "../../src/core/game-flow.mjs";
import { ALG_ID, COUNTER_LIMIT, MAX_EPOCH, createRngState, snapshotCounters } from "../../src/core/rng.mjs";
import { SAVE_SCHEMA_VERSION } from "../../src/core/save-state.mjs";
import * as storageApi from "../../src/adapters/storage-adapter.mjs";
import { createMemoryStorage, loadGame } from "./game-harness.mjs";

const ROOT = new URL("../../", import.meta.url);
const sha256 = data => createHash("sha256").update(data).digest("hex");
const clone = value => value === undefined ? null : JSON.parse(JSON.stringify(value));
const { FARM_STORAGE_KEY: PRIMARY, FARM_BACKUP_KEY: BACKUP, DEFAULT_STORAGE_KEY: LEGACY } = storageApi;

export function replayHeader() {
  // Same path + content hash construction as the code identity used for measurements,
  // restricted to production game code. Tools and fixtures have their own version contract.
  const files = dir => readdirSync(new URL(dir + "/", ROOT), { withFileTypes: true })
    .filter(entry => !entry.name.startsWith("."))
    .sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name))
    .flatMap(entry => {
      const path = `${dir}/${entry.name}`;
      return entry.isDirectory() ? files(path) : path.endsWith(".mjs") ? [path] : [];
    });
  const gameRef = sha256(["index.html", ...files("src")]
    .map(path => `${path} ${sha256(readFileSync(new URL(path, ROOT)))}`).join("\n"));
  return { logVersion: 1, gameRef, alg: ALG_ID, schemaVersion: SAVE_SCHEMA_VERSION };
}

export function fixedTicks(start, count, stepMs = 300) {
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(count) || count < 0 ||
      !Number.isSafeInteger(stepMs) || stepMs <= 0 || !Number.isSafeInteger(start + count * stepMs)) {
    throw new Error("Invalid fixed tick range");
  }
  return Array.from({ length: count }, (_, i) => ({ t: start + (i + 1) * stepMs, type: "tick" }));
}

const validSeed = value => Array.isArray(value) && value.length === 2 &&
  value.every(word => Number.isInteger(word) && word >= 0 && word <= 0xffffffff);

function validate(log, header) {
  for (const [key, expected] of Object.entries(header)) {
    if (log?.[key] !== expected) throw new Error(`Unsupported ${key}: expected ${expected}`);
  }
  if (!Number.isSafeInteger(log.t0) || log.t0 < 0 || log.t0 > 8_640_000_000_000_000 || !Array.isArray(log.events)) throw new Error("Invalid replay timeline");
  if (!validSeed(log.seed)) {
    throw new Error("Expected two uint32 seed words");
  }
  if (log.entrySeeds !== undefined && (!Array.isArray(log.entrySeeds) || !log.entrySeeds.every(validSeed))) {
    throw new Error("Invalid entry seed list");
  }
  if (!STARTS.includes(log.start)) throw new Error("Expected a synthetic start");
  let t = log.t0;
  for (const [index, event] of log.events.entries()) {
    if (event?.seq !== index + 1 || !Number.isSafeInteger(event.t) || event.t < t || event.t > 8_640_000_000_000_000) {
      throw new Error(`Invalid order or timestamp at seq ${index + 1}`);
    }
    if (typeof event.type !== "string" || !Object.hasOwn(actions, event.type)) {
      throw new Error(`Unknown event at seq ${event.seq}`);
    }
    if (event.type === "sell" && (typeof event.payload !== "string" || !event.payload)) {
      throw new Error(`Expected crop at seq ${event.seq}`);
    }
    if (event.type === "steward" && (typeof event.payload !== "string" || !Object.hasOwn(stewardButtons, event.payload))) {
      throw new Error(`Unknown steward setting at seq ${event.seq}`);
    }
    if (!["sell", "steward"].includes(event.type) && event.payload !== undefined) {
      throw new Error(`Unexpected payload at seq ${event.seq}`);
    }
    if (event.denyWrites !== undefined && (!Array.isArray(event.denyWrites) ||
        !event.denyWrites.every((n, i, list) => Number.isSafeInteger(n) && n > (list[i - 1] ?? 0)) ||
        event.type === "externalWrite")) throw new Error(`Invalid write schedule at seq ${event.seq}`);
    t = event.t;
  }
}

const STARTS = ["new", "normal", "limit", "limit-last", "fault", "steward-1", "steward-2", "steward-3"];
const stewardButtons = { collectMilk: "stewardMilk", collectHoney: "stewardHoney", autoWater: "stewardWater" };
const click = (g, id) => g.document.getElementById(id).onclick();

const actions = {
  plant: (flow, g) => flow.plantAll(g.kf.getState().tool),
  harvest: flow => flow.harvestAll(),
  sell: (flow, _g, crop) => flow.sellCrop(crop),
  tick: flow => flow.tick(),
  // Keep the actual page's policy at the input and lifecycle boundaries.
  steward: (_flow, g, setting) => click(g, stewardButtons[setting]),
  confirmRng: (_flow, g) => click(g, "btnRng"),
  pagehide: (_flow, g) => g.dispatchWindow("pagehide"),
  reload: null,
  externalWrite: null,
};

const counters = rng => rng ? snapshotCounters(rng) : null;
const diskRng = raw => raw === null ? null : JSON.parse(storageApi.parseEnvelope(raw).save).rng;

export function replay(log) {
  const header = replayHeader();
  validate(log, header);
  const storage = createMemoryStorage();
  if (log.start !== "new") {
    const state = JSON.parse(readFileSync(new URL("../fixtures/saves/level-10.json", import.meta.url)));
    Object.assign(state, { lastSeen: log.t0, lastPass: log.t0, welcomed: true });
    if (log.start === "normal") storage.setItem(LEGACY, JSON.stringify(state));
    else {
      state.rng = createRngState({ seed: log.seed, origin: "migrated" });
      state.rng.epoch = log.start === "limit-last" ? MAX_EPOCH : 2;
      if (log.start.startsWith("limit")) state.rng.streams.plant = COUNTER_LIMIT - 4097;
      if (log.start === "fault") {
        // A season write succeeds before a ripe crop completes this synthetic quest.
        state.seasonUntil = log.t0 + 1;
        state.autoOn = true;
        state.up.auto = 1;
        state.lastAuto = log.t0;
        Object.assign(state.plots[0], { crop: "wheat", at: log.t0 - 60_000, dur: 1, wet: true });
        state.quests = [{ t: "harvest", k: "wheat", n: 1, p: 0, r: 3e12 }];
        state.rng.streams.evolution = COUNTER_LIMIT - 4097;
      }
      if (log.start.startsWith("steward-")) state.up.auto = Number(log.start.at(-1));
      const startStore = storageApi.createFarmStore(storage);
      const save = JSON.stringify(state);
      const initialized = startStore.writeSave(save);
      if (!initialized.ok) throw new Error("Synthetic start failed");
      storage.setItem(BACKUP, JSON.stringify({ ...JSON.parse(storage.getItem(PRIMARY)), aside: [""] }));
    }
  }

  const primary = () => storage.getItem(PRIMARY);
  let g, getState, row, source, active, denied, attempted, rejected, flow;
  // No wall clock, browser, or real storage. The page harness supplies the presentation
  // stubs and invokes the actual T1 lifecycle handlers, including shutdown and recovery.
  const seeds = [...(log.start === "new" ? [log.seed] : []), ...(log.entrySeeds ?? [])];
  function seedWords() {
    if (!seeds.length) throw new Error(`Missing entry seed at seq ${row.seq}`);
    return [...seeds.shift()];
  }
  const append = entry => row.trace.push(clone(entry));
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === PRIMARY && denied.includes(++attempted)) {
      rejected++;
      storage._failOnSet.value = true;
      try { setItem(key, value); }
      finally { storage._failOnSet.value = false; }
    } else setItem(key, value);
  };

  const gameFlow = {
    ...flowApi,
    createGameFlow(modules, ports) {
      getState = ports.getState;
      const call = (type, fn, args) => {
        const previous = source;
        source = type;
        try { return fn(...args); }
        finally { source = previous; }
      };
      flow = flowApi.createGameFlow(modules, {
        ...ports,
        emit(type, data) { append({ type: "effect", event: type, data }); ports.emit(type, data); },
        commit: (...args) => call("commit", ports.commit, args),
        persist: (...args) => call("persist", ports.persist, args),
        onRngHalt(info) {
          append({ type: "halt", faulted: info.kind === "fault", ...info, live: counters(getState().rng) });
          ports.onRngHalt(info);
        }
      });
      return flow;
    }
  };
  const storageAdapter = {
    ...storageApi,
    createFarmStore(provider) {
      const store = storageApi.createFarmStore(provider);
      return {
        ...store,
        adopt(text) {
          const before = attempted;
          store.adopt(text);
          if (attempted !== before) {
            const disk = primary();
            append({ type: "adopt", writeFailed: disk === null, persisted: counters(diskRng(disk)), disk });
          }
        },
        writeSave(...args) {
          const result = store.writeSave(...args);
          if (result.conflict) active = false;
          const disk = primary();
          append({
            type: source ?? "save", writeFailed: !result.ok && !result.blocked,
            status: result.ok ? "written" : result.conflict ? "conflict" : result.blocked ? "blocked" : "failed",
            live: counters(getState()?.rng), persisted: counters(diskRng(disk)), disk
          });
          return result;
        }
      };
    }
  };
  const open = () => {
    g?.dispose();
    active = true;
    g = loadGame({
      storage, storageAdapter, gameFlow, seeded: true,
      env: {
        nowMs: () => row.t, seedWords, visualRandom: () => 0.5,
        tab: { onRelease() {}, release() { active = false; } }
      }
    });
    if (g.kf.getStorageStatus().storageBlocked) throw new Error(`Unreadable synthetic start at seq ${row.seq}`);
    g.window.location = { reload() { append({ type: "reloadRequested" }); active = false; } };
  };
  const rows = [];
  const step = ({ seq, t, type, payload, denyWrites = [] }, run) => {
    denied = denyWrites;
    attempted = rejected = 0;
    row = { seq, t, type, before: counters(getState?.()?.rng), trace: [] };
    run(payload);
    if (rejected !== denied.length) throw new Error(`Unused write denial at seq ${seq} (${type})`);
    row.halt = clone(flow.rngHalted());
    row.after = counters(getState().rng);
    row.disk = primary();
    row.persisted = counters(diskRng(row.disk));
    row.state = clone(getState());
    row.backup = storage.getItem(BACKUP);
    row.legacy = storage.getItem(LEGACY);
    rows.push(row);
  };
  try {
    step({ seq: 0, t: log.t0, type: "boot" }, open);
    for (const event of log.events) {
      step(event, payload => {
        if (event.type === "reload") open();
        else if (!active) append({ type: "inactive" });
        else if (event.type === "externalWrite") {
          // A deterministic other writer is visible to the real compare-before-write fence.
          const writer = storageApi.createFarmStore(storage);
          const current = writer.readRaw();
          if (!current.ok || !current.found) throw new Error("External writer requires a stored farm");
          const farm = JSON.parse(current.value);
          farm.coins++;
          if (!writer.writeSave(JSON.stringify(farm)).ok) throw new Error("External writer failed");
          append({ type: "externalWrite", persisted: counters(diskRng(primary())) });
        } else if (event.type === "confirmRng" && !flow.rngHalted()) {
          throw new Error(`RNG confirmation without a halt at seq ${event.seq}`);
        } else actions[event.type](flow, g, payload);
      });
    }
    return { header, rows, finalState: rows.at(-1).state, disk: primary() };
  } finally {
    g?.dispose();
  }
}

export function verifyReplay(log, expected) {
  if (!Array.isArray(expected?.rows)) throw new Error("Expected a replay trace");
  const actual = replay(log);
  const compare = (want, got, label) => {
    if (isDeepStrictEqual(want, got)) return;
    if (want && got && typeof want === "object" && typeof got === "object") {
      for (const key of new Set([...Object.keys(want), ...Object.keys(got)])) {
        compare(want[key], got[key], `${label}.${key}`);
      }
    }
    throw new Error(`Replay mismatch at ${label}`);
  };
  compare(expected.header, actual.header, "header");
  for (let i = 0; i < Math.max(expected.rows.length, actual.rows.length); i++) {
    const row = actual.rows[i] ?? expected.rows[i];
    compare(expected.rows[i], actual.rows[i], `seq ${row.seq} (${row.type})`);
  }
  compare(expected.finalState, actual.finalState, "finalState");
  compare(expected.disk, actual.disk, "disk");
  return actual;
}
