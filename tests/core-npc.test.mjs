// KF-04.1 A: the neighbour. Rules and time on the pure module; the clock correction exception; the
// save format; order capacity; and the whole thing through the real flow and the real page.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  NPC_CATALOG, NPC_PERIOD_MS, NPC_REWIND_LIMIT, advanceNpcs, decideNpc, receiveNpcDelivery
} from "../src/core/npc.mjs";
import { createFarmerOrder, pruneExpiredOrders } from "../src/core/scheduler-actions.mjs";
import { createOrderPlanner } from "../src/core/order-capacity.mjs";
import { deriveMigrationSeed } from "../src/core/rng.mjs";
import { freshState, freshCatalogs, loadBase, clone } from "./helpers/core-driver.mjs";
import { openHeadlessFarm } from "./helpers/headless-farm.mjs";
import { loadGame, createMemoryStorage, createMulberry32 } from "./helpers/game-harness.mjs";

const NINE = NPC_CATALOG[0];
const P0 = 30_000_000; // a period number; P0 * 60 s is in 2027
const DAY = 1440;
const at = period => period * NPC_PERIOD_MS;
const catalogs = freshCatalogs();

const npc = (extra = {}) => ({ pantry: { wheat: 18, carrot: 30 }, p: P0, garden: null, wait: 10, ...extra });
const farm = (block, extra = {}) => freshState({ coins: 1000, farmers: [], ...(block && { npcs: { nine: block } }), ...extra });
function step(state, period, enabled = true) {
  const res = advanceNpcs(state, catalogs, { nowMs: at(period), enabled });
  assert.equal(res.ok, true);
  if (res.changes) Object.assign(state, res.changes);
  return res;
}
const nine = state => state.npcs.nine;
const requests = state => state.farmers.filter(f => f.npc === "nine");
const filler = n => Array.from({ length: n }, () => ({ n: "Elif", e: "x", crop: "wheat", q: 1, pay: 5, dur: 1000, until: at(P0 + 5 * DAY) }));

// --- Rules ------------------------------------------------------------------------------------

test("the first enabled tick makes the starting pantry that waits; nothing is decided yet", () => {
  const state = farm(null);
  const res = step(state, P0);
  assert.deepEqual(nine(state), npc({ pantry: { wheat: 12, carrot: 14 }, wait: 5 }));
  assert.deepEqual(res.data, { persist: true, decisions: [] });
  assert.equal(step(state, P0).changes, null, "the same period changes nothing");
});

test("decision table: the first rule that applies", () => {
  const decide = (block, extra) => decideNpc(farm(block, extra), catalogs, NINE, block, at(P0));
  const low = npc({ pantry: { wheat: 4, carrot: 4 }, wait: 0 });
  const growing = { ...low, garden: { crop: "carrot", left: 12 } };
  assert.equal(decide(low, { farmers: [{ ...filler(1)[0], npc: "nine" }] }).reason, "ORDER_OPEN");
  assert.equal(decide(npc()).reason, "STOCKED");
  assert.deepEqual(decide(low), { action: "plant", reason: "LOW_STOCK", item: "wheat", periods: 8 }, "a tie keeps catalog order");
  assert.equal(decide(npc({ pantry: { wheat: 9, carrot: 2 } })).item, "carrot", "shortest supply first");
  assert.equal(decide(npc({ pantry: { wheat: 18, carrot: 9 }, garden: { crop: "carrot", left: 9 } })).reason, "OWN_HARVEST");
  assert.equal(decide({ ...growing, wait: 3 }).reason, "COOLDOWN");
  assert.equal(decide(growing, { farmers: filler(48) }).reason, "RUNS_OUT");
  assert.equal(decide(growing, { farmers: filler(49) }).reason, "LIST_FULL");
  assert.equal(decide(growing, { farmers: filler(50) }).reason, "LIST_FULL");
  assert.equal(decide(growing, { coins: 0 }).reason, "NOT_FEASIBLE");

  const ask = decide(growing);
  assert.equal(ask.action, "ask");
  assert.deepEqual(ask.order, {
    n: "Nermin Nine", e: "👵", crop: "wheat", q: ask.order.q, pay: Math.round(12 * ask.order.q * 1.3),
    dur: 300_000, until: at(P0) + 300_000, npc: "nine"
  });
  assert.equal(ask.order.q, 4, "what is missing: six units less the two still there");
  const planner = createOrderPlanner(farm(growing), catalogs, at(P0));
  assert.notEqual(planner.finishTime(ask.order), null, "a request is always one the farm can meet");
});

test("supply, garden and wait count down the same in one jump or period by period", () => {
  const start = npc({ pantry: { wheat: 18, carrot: 30 }, garden: { crop: "wheat", left: 5 } });
  const jump = farm(clone(start));
  step(jump, P0 + 8);
  const walk = farm(clone(start));
  for (let p = P0 + 1; p <= P0 + 8; p++) step(walk, p);
  assert.deepEqual(nine(jump), nine(walk));
  assert.deepEqual(nine(jump), { pantry: { wheat: 15, carrot: 22 }, p: P0 + 8, garden: null, wait: 2 });
});

test("thirty days away: empty supply, never negative, at most one request and nothing queued up", () => {
  const state = farm(npc());
  const res = step(state, P0 + 30 * DAY);
  assert.deepEqual(nine(state).pantry, { wheat: 0, carrot: 0 });
  assert.equal(res.data.decisions.length, 1);
  assert.ok(requests(state).length <= 1);
  step(state, P0 + 30 * DAY);
  assert.ok(requests(state).length <= 1);
});

// --- Clock correction (the 24 hour exception) -------------------------------------------------

const busyNpc = () => npc({ pantry: { wheat: 18, carrot: 30 }, garden: { crop: "carrot", left: 6 }, wait: 8 });
const counters = block => ({ pantry: block.pantry, garden: block.garden, wait: block.wait });

test("up to 24 hours behind: nothing moves, then only new periods count", () => {
  const state = farm(busyNpc());
  for (const p of [P0 - 1, P0 - 600, P0 - NPC_REWIND_LIMIT, P0]) assert.equal(step(state, p).changes, null);
  assert.deepEqual(nine(state), busyNpc());
  step(state, P0 + 2);
  assert.deepEqual(counters(nine(state)), { pantry: { wheat: 16, carrot: 28 }, garden: { crop: "carrot", left: 4 }, wait: 6 });
});

test("more than 24 hours behind: the correction itself gives nothing and freezes nothing", () => {
  const state = farm(busyNpc());
  const res = step(state, P0 - NPC_REWIND_LIMIT - 1);
  assert.deepEqual(counters(nine(state)), counters(busyNpc()), "no supply, harvest or wait passes at the correction");
  assert.equal(res.data.decisions.length, 0);
  assert.equal(requests(state).length, 0);
  assert.deepEqual(nine(state).back, { hi: P0, done: 0 });
  step(state, P0 - NPC_REWIND_LIMIT + 3);
  assert.deepEqual(counters(nine(state)), { pantry: { wheat: 14, carrot: 26 }, garden: { crop: "carrot", left: 2 }, wait: 4 });
});

test("clock set back and then restored: the same as a clock that never moved", () => {
  const steady = farm(busyNpc());
  for (let p = P0 + 1; p <= P0 + 7; p++) step(steady, p);

  const state = farm(busyNpc());
  const wrong = P0 - 3 * DAY;
  step(state, wrong);
  for (let i = 1; i <= 4; i++) step(state, wrong + i); // four periods pass on the wrong clock
  step(state, P0 + 7); // restored: seven real periods have passed since the mistake
  assert.deepEqual(nine(state), nine(steady), "nothing counted twice, the mark is gone");

  const twice = farm(busyNpc());
  step(twice, wrong);
  step(twice, wrong + 2);
  step(twice, wrong - 2 * DAY); // set back again while already behind
  step(twice, wrong - 2 * DAY + 2);
  step(twice, P0 + 7);
  assert.deepEqual(nine(twice), nine(steady));
});

test("clock restored to a little before the old mark: it waits for the mark, nothing is counted twice", () => {
  for (const short of [1, 5, NPC_REWIND_LIMIT]) {
    const state = farm(busyNpc());
    step(state, P0 - 3 * DAY);
    step(state, P0 - short);
    assert.deepEqual(counters(nine(state)), counters(busyNpc()));
    assert.equal(nine(state).p, P0);
    assert.equal(nine(state).back, undefined);
    assert.equal(step(state, P0 - short + 1).data.decisions.length, 0);
    assert.deepEqual(counters(nine(state)), counters(busyNpc()), "up to the mark nothing passes");
    step(state, P0 + 1);
    assert.equal(nine(state).wait, 7, "it runs on from there: the freeze ends at the mark");
  }
});

test("a restore in two steps counts the same periods as a clock that never moved", () => {
  const steady = farm(busyNpc());
  for (let p = P0 + 1; p <= P0 + 7; p++) step(steady, p);

  // Four periods pass on the wrong clock; the first correction lands short of, or just past, the old mark.
  for (const first of [P0 - 600, P0 - 1, P0 + 1]) {
    const state = farm(busyNpc());
    const wrong = P0 - 3 * DAY;
    step(state, wrong);
    for (let i = 1; i <= 4; i++) step(state, wrong + i);
    step(state, first);
    step(state, P0 + 7);
    assert.deepEqual(nine(state), nine(steady), `first correction at ${first - P0}`);
  }
});

test("clock ahead and then corrected: supply, garden and cooldown keep running", () => {
  const state = farm(npc({ pantry: { wheat: 18, carrot: 30 } }));
  step(state, P0 + 3 * DAY); // three days at once: supply empties, one decision (plant)
  assert.deepEqual(nine(state).garden, { crop: "wheat", left: 8 });
  step(state, P0 + 1); // corrected
  assert.equal(nine(state).p, P0 + 1);
  assert.deepEqual(nine(state).garden, { crop: "wheat", left: 8 }, "not ripened by the correction");
  for (let p = P0 + 2; p <= P0 + 9; p++) step(state, p);
  assert.ok(nine(state).pantry.wheat > 0, "the garden ripened after its own eight periods");
});

test("repeating ahead-and-back passes the same span only once", () => {
  const state = farm(busyNpc());
  step(state, P0 + 3 * DAY);
  step(state, P0 + 1);
  const after = clone(counters(nine(state)));
  const asked = requests(state).length;
  for (let i = 0; i < 5; i++) {
    const res = step(state, P0 + 3 * DAY);
    assert.equal(res.data.decisions.length, 0, "no decision, so no harvest and no request");
    step(state, P0 + 1);
  }
  assert.deepEqual(counters(nine(state)), after);
  assert.equal(requests(state).length, asked);
});

test("a request made while the clock was ahead gets an ordinary deadline and holds nothing up", () => {
  const ready = npc({ pantry: { wheat: 4, carrot: 30 }, garden: { crop: "carrot", left: 12 }, wait: 0 });
  for (const ahead of [3 * DAY, 600]) {
    const state = farm(clone(ready));
    step(state, P0 + ahead); // the whole span at once: the garden ripens, the next one is planted
    step(state, P0 + ahead + 1); // and the neighbour asks, all on the wrong clock
    const made = clone(requests(state)[0]);
    assert.equal(made.until, at(P0 + ahead + 1) + 300_000);
    step(state, P0 + 1);
    assert.deepEqual(requests(state), [{ ...made, until: at(P0 + 1) + 300_000 }], "same request, same pay, ordinary time left");
    assert.equal(nine(state).wait, NINE.cooldown, "the cooldown is not skipped");
    step(state, P0 + 2);
    assert.equal(requests(state).length, 1, "no second request");

    Object.assign(state, pruneExpiredOrders(state, { nowMs: at(P0 + 7) }).changes);
    assert.equal(requests(state).length, 0, "it expires like any other");

    if (ahead > NPC_REWIND_LIMIT) {
      // Corrected from three days ahead: the next request comes after the cooldown, not after three days.
      let asked = null;
      for (let p = P0 + 3; p <= P0 + 40 && asked === null; p++) {
        step(state, p);
        if (requests(state).length) asked = p;
      }
      assert.ok(asked !== null && asked >= P0 + 1 + NINE.cooldown, `asked again at +${asked - P0}`);
    } else {
      // Up to 24 hours ahead it waits for the clock, and no longer.
      const waiting = clone(nine(state));
      step(state, P0 + ahead + 1);
      assert.deepEqual(nine(state), waiting);
      step(state, P0 + ahead + 2);
      assert.equal(nine(state).wait, NINE.cooldown - 1);
    }
  }
});

test("a few seconds of clock jitter leave a deadline alone", () => {
  const order = { ...filler(1)[0], npc: "nine", dur: 300_000, until: at(P0) + 300_000 };
  const state = farm(npc(), { farmers: [order] });
  const res = advanceNpcs(state, catalogs, { nowMs: at(P0) - 30_000, enabled: true });
  assert.equal(res.changes, null);
});

test("a clock far in the past that is then set right passes the time once and freezes nothing", () => {
  const state = farm(null);
  step(state, 100);
  step(state, P0);
  assert.deepEqual(nine(state).pantry, { wheat: 0, carrot: 0 });
  assert.equal(nine(state).back, undefined);
  assert.ok(requests(state).length <= 1);
});

// --- Switched off -----------------------------------------------------------------------------

test("switched off: no block is made; an existing one keeps its counters and only its clock moves", () => {
  const none = farm(null);
  assert.equal(step(none, P0, false).changes, null);
  assert.equal("npcs" in none, false);
  const empty = farm(null, { npcs: {} });
  assert.equal(step(empty, P0, false).changes, null);
  assert.deepEqual(empty.npcs, {});

  const order = { ...filler(1)[0], npc: "nine", dur: 300_000, until: at(P0) + 9_000_000 };
  const state = farm(busyNpc(), { farmers: [order] });
  const res = step(state, P0 + 5000, false);
  assert.equal(res.data.persist, false);
  assert.deepEqual(nine(state), { ...busyNpc(), p: P0 + 5000 });
  assert.deepEqual(state.farmers, [order], "the request is left as it is");
  step(state, P0 + 5001, true);
  assert.equal(nine(state).pantry.wheat, 17, "the time switched off is not charged");

  const back = farm(busyNpc());
  step(back, P0 - 3 * DAY, false);
  assert.deepEqual(counters(nine(back)), counters(busyNpc()));
  assert.equal(nine(back).p, P0 - 3 * DAY);
});

test("a delivery fills the pantry up to full, whether or not the neighbour is on", () => {
  const state = farm(npc({ pantry: { wheat: 4, carrot: 30 } }));
  const give = (itemKey, quantity) => receiveNpcDelivery(state, { npcId: "nine", itemKey, quantity });
  assert.equal(give("wheat", 2).npcs.nine.pantry.wheat, 10);
  assert.equal(give("wheat", 99).npcs.nine.pantry.wheat, 18);
  assert.equal(give("corn", 1), null);
  assert.equal(receiveNpcDelivery(farm(null), { npcId: "nine", itemKey: "wheat", quantity: 1 }), null);
  assert.equal(state.npcs.nine.pantry.wheat, 4, "the input is not mutated");
});

// --- Save format ------------------------------------------------------------------------------

const validate = raw => loadBase().validate(clone(raw));
const saved = extra => ({ ...freshState(), lastSeen: at(P0), ...extra });

test("the block and the mark survive a load unchanged", () => {
  const block = npc({ garden: { crop: "carrot", left: 3 }, back: { hi: P0 + 5000, done: 7 } });
  const order = { n: "Nermin Nine", e: "👵", crop: "wheat", q: 2, pay: 31, dur: 300_000, until: at(P0), npc: "nine" };
  const res = validate(saved({ npcs: { nine: block }, farmers: [order] }));
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.npcs, { nine: block });
  assert.deepEqual(res.state.farmers, [order]);
  assert.equal(JSON.stringify(validate(res.state).state.npcs), JSON.stringify(res.state.npcs));
});

test("an unusable block or mark is left out and never costs the farm", () => {
  const ok = npc();
  const bad = [
    5, "x", [], {}, { other: ok }, { nine: null }, { nine: [] }, { nine: { ...ok, p: -1 } }, { nine: { ...ok, p: 1.5 } },
    { nine: { ...ok, wait: null } }, { nine: { ...ok, pantry: { wheat: 1 } } }, { nine: { ...ok, pantry: { wheat: -1, carrot: 1 } } },
    { nine: { ...ok, garden: undefined } }, { nine: { ...ok, garden: { crop: "corn", left: 1 } } }, { nine: { ...ok, garden: { crop: "wheat" } } }
  ];
  for (const npcs of bad) {
    const res = validate(saved({ npcs, coins: 777 }));
    assert.equal(res.ok, true, JSON.stringify(npcs));
    assert.equal(res.state.coins, 777);
    assert.equal("npcs" in res.state, false, JSON.stringify(npcs));
  }
  const huge = validate(saved({ npcs: { nine: { pantry: { wheat: 1e9, carrot: 0 }, p: P0, garden: { crop: "wheat", left: 1e12 }, wait: 1e12, back: { hi: P0, done: 0 }, extra: 1 } } }));
  assert.deepEqual(huge.state.npcs.nine, { pantry: { wheat: 18, carrot: 0 }, p: P0, garden: { crop: "wheat", left: 8 }, wait: 10 }, "counters are pulled into range");

  const order = filler(1)[0];
  for (const [mark, kept] of [["nine", true], ["zed", true], [5, false], ["", false], ["A b", false], ["x".repeat(20), false], [{}, false]]) {
    const res = validate(saved({ farmers: [{ ...order, npc: mark }] }));
    assert.equal(res.ok, true);
    assert.equal("npc" in res.state.farmers[0], kept, JSON.stringify(mark));
  }
  assert.equal("npc" in validate(saved({ farmers: [{ ...order, bulk: true, npc: "nine" }] })).state.farmers[0], false);
  assert.equal(validate(saved({ npcs: { constructor: 1 } })).ok, false, "unsafe names refuse the save, as anywhere else");
});

test("existing saves load without either field, and neither moves the migration seed", () => {
  const dir = path.join(import.meta.dirname, "fixtures/saves");
  let seen = 0;
  for (const name of fs.readdirSync(dir, { recursive: true }).filter(f => String(f).endsWith(".json"))) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, String(name)), "utf8"));
    if (!Array.isArray(raw?.plots)) continue;
    const res = loadBase().validate(raw);
    if (!res.ok) continue;
    seen++;
    assert.equal("npcs" in res.state, false, String(name));
    assert.ok(res.state.farmers.every(f => !("npc" in f)), String(name));
  }
  assert.ok(seen >= 30, `${seen} fixtures`);
  const plain = validate(saved({ farmers: filler(1) })).state;
  const marked = validate(saved({ farmers: [{ ...filler(1)[0], npc: "nine" }], npcs: { nine: npc() } })).state;
  assert.deepEqual(deriveMigrationSeed(marked), deriveMigrationSeed(plain));
});

// --- Order capacity ---------------------------------------------------------------------------

test("the request comes on top of the farmers' places, once, and moves no draw", () => {
  const places = (farmers) => {
    let draws = 0;
    const res = createFarmerOrder(farm(null, { farmers }), catalogs, { nowMs: at(P0), rng: () => { draws++; return 0.5; } });
    return { code: res.code, draws };
  };
  const other = n => filler(n).map((f, i) => ({ ...f, n: `other ${i}` }));
  const marked = id => ({ ...filler(1)[0], n: "Nermin Nine", npc: id });
  assert.equal(places(other(3)).code, "FARMER_CAPACITY_FULL");
  assert.equal(places([...other(3), marked("nine")]).code, "FARMER_CAPACITY_FULL");
  const two = places([...other(2), marked("nine")]);
  assert.equal(two.code, "FARMER_ORDER_CREATED");
  assert.equal(two.draws, places(other(2)).draws);
  assert.equal(places([...other(2), marked("zed")]).code, "FARMER_CAPACITY_FULL", "an unknown mark takes a place");
  assert.equal(places([...other(2), marked("nine"), marked("nine")]).code, "FARMER_CAPACITY_FULL", "only one is free");
});

test("lists of 48, 49 and 50 orders stay loadable after the neighbour's tick", () => {
  const ready = npc({ pantry: { wheat: 4, carrot: 30 }, garden: { crop: "carrot", left: 12 }, wait: 0 });
  for (const [length, after] of [[48, 49], [49, 49], [50, 50]]) {
    const state = farm(clone(ready), { farmers: filler(length) });
    step(state, P0 + 1);
    assert.equal(state.farmers.length, after);
    assert.equal(validate(state).ok, true);
  }
});

// --- Through the flow and the page -------------------------------------------------------------

const T0 = at(P0);
const SEEDS = [41, 7];
const open = (clock, { raw = null, npcEnabled = true } = {}) => openHeadlessFarm({ raw, clock, seedWords: SEEDS, npcEnabled });
function play(f, clock, minutes, stepMs = 2000) {
  for (let i = 0; i < (minutes * 60_000) / stepMs; i++) { clock.ms += stepMs; f.flow.tick(); }
}
/** Plays until the neighbour asks. */
function untilAsked(f, clock) {
  for (let i = 0; i < 3000 && !requests(f.state).length; i++) { clock.ms += 2000; f.flow.tick(); }
  assert.equal(requests(f.state).length, 1, "the neighbour asked");
  return requests(f.state)[0];
}

test("a new farm hears from the neighbour between the fifth and eighth minute", () => {
  const clock = { ms: T0 };
  const f = open(clock);
  untilAsked(f, clock);
  const minutes = (clock.ms - T0) / 60_000;
  assert.ok(minutes >= 5 && minutes <= 8, `${minutes} minutes`);
});

test("off is the default: an hour of play leaves no trace of the neighbour", () => {
  const clock = { ms: T0 };
  const f = openHeadlessFarm({ clock, seedWords: SEEDS });
  play(f, clock, 60);
  assert.equal("npcs" in f.state, false);
  assert.ok(f.state.farmers.every(o => !("npc" in o)));

  const page = loadGame({ seeded: true, env: { nowMs: () => clock.ms, seedWords: () => [...SEEDS] } });
  for (let i = 0; i < 900; i++) { clock.ms += 2000; page.kf.api.tick(); }
  assert.equal("npcs" in page.kf.getState(), false);
});

test("the neighbour draws nothing: with random orders held back, on and off use the streams alike", () => {
  const onClock = { ms: T0 }, offClock = { ms: T0 };
  const on = open(onClock), off = open(offClock, { npcEnabled: false });
  for (const f of [on, off]) f.state.next = f.state.nextBulk = T0 * 2;
  let asked = 0;
  for (let i = 0; i < 1800; i++) {
    onClock.ms += 2000; offClock.ms += 2000;
    on.flow.tick(); off.flow.tick();
    if (requests(on.state).length) asked++;
    assert.deepEqual(on.state.rng.streams, off.state.rng.streams, `step ${i}`);
  }
  assert.ok(asked > 0);
});

test("on, among random orders: never two requests, only what the farm can meet, no farmer place taken", () => {
  const clock = { ms: T0 };
  const f = open(clock);
  let asks = 0, wasOpen = false, fullest = 0;
  for (let i = 0; i < 3600; i++) {
    clock.ms += 2000;
    f.flow.tick();
    const mine = requests(f.state);
    assert.ok(mine.length <= 1);
    if (mine.length && !wasOpen) {
      asks++;
      const before = { ...f.state, farmers: f.state.farmers.filter(o => o !== mine[0]) };
      assert.notEqual(createOrderPlanner(before, f.catalogs, mine[0].until - mine[0].dur).finishTime(mine[0]), null);
    }
    wasOpen = mine.length > 0;
    fullest = Math.max(fullest, f.state.farmers.filter(o => !o.npc && !o.bulk).length);
    assert.equal(f.state.rng.streams.plant + f.state.rng.streams.harvest, 0, "an idle farm: only the tick draws");
  }
  assert.ok(asks >= 2 && asks <= 120 / NINE.cooldown, `${asks} requests in two hours`);
  assert.equal(fullest, 3);
});

test("asking what the neighbour is doing changes nothing, draws nothing and saves nothing", () => {
  const clock = { ms: T0 };
  const f = open(clock);
  assert.equal(open({ ms: T0 }, { npcEnabled: false }).flow.neighbour("nine"), null);
  assert.equal(f.flow.neighbour("zed"), null);
  for (let i = 0; i < 900; i++) {
    clock.ms += 2000;
    f.flow.tick();
    const before = JSON.stringify(f.state), disk = f.disk;
    f.disk = null;
    assert.ok(f.flow.neighbour("nine").decision.reason);
    assert.equal(JSON.stringify(f.state), before);
    assert.equal(f.disk, null);
    f.disk = disk;
  }
});

test("the same record gives the same neighbour, and a reload in the same period counts nothing twice", () => {
  const run = () => {
    const clock = { ms: T0 };
    const f = open(clock);
    play(f, clock, 45);
    return { f, clock };
  };
  const a = run(), b = run();
  assert.equal(JSON.stringify(a.f.state), JSON.stringify(b.f.state));

  a.f.save();
  const reloaded = open(a.clock, { raw: JSON.parse(a.f.disk) });
  assert.deepEqual(reloaded.state.npcs, a.f.state.npcs);
  assert.deepEqual(requests(reloaded.state), requests(a.f.state));

  play(reloaded, a.clock, 30);
  b.clock.ms = T0 + 45 * 60_000;
  play(b.f, b.clock, 30);
  // The random orders the neighbour's request influences are replayed too, stream counters included.
  for (const key of ["npcs", "farmers", "rng", "next", "nextBulk"]) assert.deepEqual(reloaded.state[key], b.f.state[key], key);
});

test("a delivery pays, counts as a deal and feeds the neighbour; off keeps it sellable; on resumes", () => {
  const clock = { ms: T0 };
  const f = open(clock);
  const order = untilAsked(f, clock);
  f.save();

  for (const npcEnabled of [true, false]) {
    const now = { ms: clock.ms };
    const g = open(now, { raw: JSON.parse(f.disk), npcEnabled });
    const before = clone(g.state);
    g.state.inv[order.crop] = order.q;
    g.flow.sellToFarmer(g.state.farmers.findIndex(o => o.npc === "nine"));
    const every = NINE.items.find(i => i.key === order.crop).every;
    assert.equal(g.state.npcs.nine.pantry[order.crop], Math.min(18 + (order.crop === "carrot") * 12, before.npcs.nine.pantry[order.crop] + order.q * every));
    assert.equal(g.state.stats.deals, before.stats.deals + 1);
    assert.ok(g.state.coins > before.coins);
    assert.equal(requests(g.state).length, 0);
    assert.deepEqual(JSON.parse(g.disk).npcs, g.state.npcs, "written with the sale");
  }

  const now = { ms: clock.ms };
  const off = open(now, { raw: JSON.parse(f.disk), npcEnabled: false });
  const counted = clone(counters(off.state.npcs.nine));
  play(off, now, 90);
  assert.deepEqual(counters(off.state.npcs.nine), counted);
  assert.equal(requests(off.state).length, 0, "the open request expired and no new one came");
  off.save();
  const again = open(now, { raw: JSON.parse(off.disk) });
  assert.deepEqual(again.state.npcs.nine.pantry, counted.pantry);
});

test("moving to new land clears the request and keeps the neighbour", () => {
  const clock = { ms: T0 };
  const f = open(clock);
  untilAsked(f, clock);
  const block = clone(f.state.npcs);
  f.state.coins = 10_000_000;
  f.state.plots.forEach(p => { p.open = true; });
  f.buyLand();
  assert.equal(f.state.set, 1);
  assert.equal(requests(f.state).length, 0);
  assert.deepEqual(f.state.npcs, block);
});

test("the real page with the neighbour on matches the headless farm step by step", () => {
  const clock = { ms: T0 };
  const page = loadGame({ storage: createMemoryStorage({}), seeded: true, env: { nowMs: () => clock.ms, seedWords: () => [...SEEDS], visualRandom: createMulberry32(3), npcEnabled: true } });
  const head = open(clock);
  let delivered = 0;
  for (let i = 0; i < 1500; i++) {
    clock.ms += 2000;
    page.kf.api.tick();
    head.flow.tick();
    const index = head.state.farmers.findIndex(o => o.npc === "nine");
    if (index >= 0 && i % 7 === 0) {
      for (const state of [page.kf.getState(), head.state]) state.inv[state.farmers[index].crop] += state.farmers[index].q;
      page.kf.api.sellTo(index);
      head.flow.sellToFarmer(index);
      delivered++;
    }
    assert.equal(JSON.stringify(head.state), JSON.stringify(page.kf.getState()), `step ${i}`);
  }
  assert.ok(delivered >= 1, `${delivered} deliveries`);
});
