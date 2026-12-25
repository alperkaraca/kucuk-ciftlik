import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMemoryStorage, loadGame } from "./helpers/game-harness.mjs";
import { openHeadlessFarm } from "./helpers/headless-farm.mjs";
import { fixedTicks, replay, replayHeader, verifyReplay } from "./helpers/replay.mjs";
import { DEFAULT_STORAGE_KEY, FARM_STORAGE_KEY, parseEnvelope } from "../src/adapters/storage-adapter.mjs";
import { COUNTER_LIMIT } from "../src/core/rng.mjs";

const t0 = 1_760_000_000_000;
const header = replayHeader();
const seed = [11, 22];
const input = (start, events) => ({
  ...header, t0, start, seed,
  events: events.map((event, i) => ({ t: t0 + i * 300, seq: i + 1, ...event }))
});
const record = raw => JSON.parse(parseEnvelope(raw).save);
const crops = state => state.plots.filter(p => p.crop).length;
const writes = row => row.trace.filter(entry => entry.status);

const normalRound = () => input("normal", [
  { type: "plant" },
  ...fixedTicks(t0, 2),
  { t: t0 + 600_000, type: "reload" },
  { t: t0 + 600_000, type: "harvest" },
  { t: t0 + 600_000, type: "sell", payload: "wheat" }
]);

test("replay matches the independent headless core through a normal round and an offline reload", () => {
  const log = normalRound();
  const result = replay(log);
  assert.deepEqual(verifyReplay(log, structuredClone(result)), result);
  const clock = { ms: log.t0 };
  let head = openHeadlessFarm({ raw: JSON.parse(result.rows[0].legacy), clock, seedWords: seed });
  assert.equal(JSON.stringify(head.state), JSON.stringify(result.rows[0].state));
  for (const event of log.events) {
    clock.ms = event.t;
    const previous = head.disk;
    switch (event.type) {
      case "plant": head.flow.plantAll(head.state.tool); break;
      case "harvest": head.flow.harvestAll(); break;
      case "sell": head.flow.sellCrop(event.payload); break;
      case "tick": head.flow.tick(); break;
      case "reload": head = openHeadlessFarm({ raw: JSON.parse(previous), clock, seedWords: seed }); break;
    }
    const row = result.rows[event.seq];
    assert.equal(JSON.stringify(row.state), JSON.stringify(head.state), `seq ${event.seq}`);
    assert.equal(parseEnvelope(row.disk).save, head.disk ?? previous);
  }
  assert.equal(crops(result.rows[1].state), 4);
  assert.ok(result.rows[4].trace.some(entry => entry.type === "persist"));
  assert.equal(crops(result.finalState), 0);
  assert.equal(result.finalState.inv.wheat, 0);
});

test("replay matches direct page controls and a fresh page boot, including raw T1 saves", () => {
  const log = normalRound();
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/saves/level-10.json", import.meta.url)));
  const legacy = JSON.stringify({ ...fixture, lastSeen: log.t0, lastPass: log.t0, welcomed: true });
  const storage = createMemoryStorage({ [DEFAULT_STORAGE_KEY]: legacy });
  let now = log.t0;
  const openPage = () => loadGame({
    storage, seeded: true,
    env: { nowMs: () => now, seedWords: () => [...log.seed], visualRandom: () => 0.5 }
  });
  const { rows } = replay(log);
  let page = openPage();
  const click = id => {
    const button = page.document.getElementById(id);
    button.onclick({ target: button });
  };
  const compare = row => {
    assert.equal(JSON.stringify(page.kf.getState()), JSON.stringify(row.state), `seq ${row.seq}: live farm`);
    assert.equal(storage.getItem(FARM_STORAGE_KEY), row.disk, `seq ${row.seq}: raw T1 save`);
    assert.equal(storage.getItem(DEFAULT_STORAGE_KEY), legacy, `seq ${row.seq}: legacy save`);
  };

  try {
    compare(rows[0]);
    for (const event of log.events) {
      now = event.t;
      switch (event.type) {
        case "plant": click("qPlant"); break;
        case "tick": page.kf.api.tick(); break;
        case "harvest": click("qHarvest"); break;
        case "sell": page.kf.api.sellMarket(event.payload); break;
        case "reload":
          page.dispose();
          page = openPage();
          assert.equal(record(storage.getItem(FARM_STORAGE_KEY)).lastSeen, event.t, "offline boot wrote the farm");
          break;
      }
      compare(rows[event.seq]);
    }
    assert.equal(crops(rows[1].state), 4);
    assert.equal(page.kf.getState().inv.wheat, 0);
  } finally {
    page.dispose();
  }
});

test("equal timestamps use seq order and verification reports the first differing field", () => {
  const events = [{ type: "plant", t: t0 }, { type: "pagehide", t: t0 }];
  const log = input("new", events);
  const first = replay(log);
  const reversed = replay(input("new", events.toReversed()));
  assert.equal(crops(first.finalState), 4);
  assert.equal(crops(reversed.finalState), 0);
  assert.deepEqual(first.finalState.rng.seed, seed);
  const altered = structuredClone(first);
  altered.rows[1].after.streams.plant++;
  assert.throws(() => verifyReplay(log, altered), /seq 1 \(plant\)\.after\.streams\.plant/);
});

test("failed write advances live counters and reload restores the full durable state", () => {
  const log = input("limit", [{ type: "plant", denyWrites: [1] }, { type: "reload" }, { type: "plant" }]);
  const [boot, failed, reloaded, retry] = replay(log).rows;
  assert.equal(writes(failed)[0].writeFailed, true);
  assert.equal(crops(failed.state), 4);
  assert.equal(failed.disk, boot.disk);
  assert.deepEqual(failed.persisted, boot.persisted);
  assert.equal(crops(reloaded.state), 0);
  assert.deepEqual(reloaded.after, boot.after);
  assert.deepEqual(retry.after, failed.after);
  assert.deepEqual(retry.state.plots.map(p => p.crop), failed.state.plots.map(p => p.crop));
});

test("a tick writes its season before an actual mid-action RNG fault; recovery retains that save", () => {
  const log = input("fault", [
    { type: "tick", t: t0 + 5000 },
    { type: "confirmRng", t: t0 + 6000, denyWrites: [1] },
    { type: "confirmRng", t: t0 + 7000 },
    { type: "reload", t: t0 + 7000 }
  ]);
  const result = replay(log);
  assert.deepEqual(replay(log), result);
  const [boot, fault, refused, recovered, reloaded] = result.rows;
  const persist = writes(fault)[0];
  const halt = fault.trace.find(entry => entry.type === "halt");
  assert.equal(persist.type, "persist");
  assert.equal(persist.status, "written");
  assert.ok(fault.trace.indexOf(persist) < fault.trace.indexOf(halt));
  assert.equal(halt.faulted, true);
  assert.equal(halt.stream, "evolution");
  assert.equal(fault.after.streams.evolution, COUNTER_LIMIT);
  assert.ok(fault.persisted.streams.evolution < fault.after.streams.evolution);
  assert.equal(fault.disk, persist.disk);
  assert.notEqual(record(fault.disk).season, record(boot.disk).season);
  assert.equal(refused.disk, fault.disk);
  assert.equal(writes(refused)[0].writeFailed, true);
  assert.equal(recovered.persisted.epoch, 3);
  assert.equal(record(recovered.disk).season, record(fault.disk).season);
  // The production checkpoint is taken before the persist call stamps lastSeen.
  assert.equal(record(recovered.disk).lastSeen, boot.state.lastSeen);
  assert.equal(record(fault.disk).lastSeen, fault.t);
  assert.equal(record(recovered.disk).coins, record(fault.disk).coins);
  assert.equal(reloaded.after.epoch, 3);
});

test("limit pagehide retries once, preserves storage on failure, and skips a redundant write", () => {
  for (const scenario of ["restored", "denied", "already written"]) {
    const deny = scenario === "already written" ? [] : [1];
    const log = input("limit", [
      { type: "plant", denyWrites: deny },
      { type: "tick", denyWrites: deny },
      { type: "pagehide", t: t0 + 3600000, denyWrites: scenario === "denied" ? [1] : [] },
      { type: "pagehide", t: t0 + 3600000 },
      { type: "reload", t: t0 + 3600000 }
    ]);
    const [boot, , halt, hidden, second, reopened] = replay(log).rows;
    assert.equal(halt.halt.kind, "limit");
    assert.equal(writes(hidden).length, scenario === "already written" ? 0 : 1);
    assert.equal(hidden.backup, boot.backup);
    assert.equal(hidden.legacy, boot.legacy);
    assert.equal(second.disk, hidden.disk);
    assert.deepEqual(second.trace, [{ type: "inactive" }]);
    if (scenario === "denied") {
      assert.equal(hidden.disk, boot.disk);
      assert.equal(crops(reopened.state), 0);
    } else {
      assert.equal(crops(reopened.state), 4);
      assert.deepEqual(reopened.state.rng, halt.state.rng);
      assert.equal(reopened.halt.kind, "limit");
      assert.equal(record(hidden.disk).lastSeen, scenario === "restored" ? hidden.t : halt.t);
    }
  }
});

test("explicit consent resets a max epoch and keeps the discontinuity in the durable history", () => {
  const [, , halted, consent] = replay(input("limit-last", [
    { type: "plant" }, { type: "tick" }, { type: "confirmRng" }
  ])).rows;
  assert.equal(halted.after.epoch, 0xffffffff);
  assert.equal(halted.halt.kind, "limit");
  assert.equal(consent.after.epoch, 1);
  assert.equal(record(consent.disk).rng.history[0].countReset, true);
  assert.equal(consent.persisted.epoch, 1);
});

test("T1 refuses a stale owner at the fence and the old session writes nothing on leaving", () => {
  const [, changed, blocked, leaving, reopened] = replay(input("steward-3", [
    { type: "externalWrite" }, { type: "plant" }, { type: "pagehide" }, { type: "reload" }
  ])).rows;
  assert.equal(writes(blocked)[0].status, "conflict");
  assert.equal(blocked.disk, changed.disk);
  assert.equal(leaving.disk, changed.disk);
  assert.deepEqual(leaving.trace, [{ type: "inactive" }]);
  assert.equal(reopened.state.coins, record(changed.disk).coins);
});

test("steward settings apply the production level gates", () => {
  for (const level of [1, 2, 3]) {
    const fields = ["collectMilk", "collectHoney", "autoWater"];
    const rows = replay(input(`steward-${level}`, fields.map(payload => ({ type: "steward", payload })))).rows;
    for (const [i, field] of fields.entries()) {
      const allowed = level >= (field === "autoWater" ? 3 : 2);
      assert.equal(writes(rows[i + 1]).length, Number(allowed));
      if (!allowed) assert.deepEqual(rows[i + 1].state, rows[i].state);
      else assert.notEqual(rows[i + 1].state.steward[field], rows[i].state.steward?.[field]);
    }
  }
});

test("invalid versions, seeds, event kinds, ordering and write schedules are rejected", () => {
  const log = input("new", [{ type: "tick" }, { type: "tick" }]);
  for (const key of ["gameRef", "logVersion", "alg", "schemaVersion"]) {
    assert.throws(() => replay({ ...log, [key]: "bad" }), new RegExp(key));
  }
  assert.throws(() => replay({ ...log, seed: undefined }), /seed words/);
  assert.throws(() => replay({ ...log, start: "/players/farm.json" }), /synthetic/);
  assert.throws(() => replay(input("new", [{ type: "unknown" }])), /Unknown event/);
  assert.throws(() => replay(input("new", [{ type: ["tick"] }])), /Unknown event/);
  assert.throws(() => replay(input("new", [{ t: t0 + 1, type: "tick" }, { t: t0, type: "tick" }])), /timestamp/);
  assert.throws(() => replay({ ...log, events: log.events.toReversed() }), /Invalid order/);
  assert.throws(() => replay(input("new", [{ type: "tick", denyWrites: [2, 1] }])), /Invalid write schedule/);
  assert.throws(() => replay(input("new", [{ type: "pagehide", denyWrites: [2] }])), /Unused write denial/);
});
