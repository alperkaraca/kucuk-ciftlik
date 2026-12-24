// KF-03D.4: the game rules consume the right stream, under the right condition, at the right
// threshold. The real flow runs in seeded mode with scripted stream ports: a stream that was given
// no value refuses the draw, so reading the wrong stream fails. Each threshold is probed just
// below and at its stated value; the expected numbers are written here, not read from the rules.
// This says nothing about the distribution of the streams: core-rng*.test.mjs and the D.4
// threshold run cover that.
import test from "node:test";
import assert from "node:assert/strict";
import { createGameFlow } from "../src/core/game-flow.mjs";
import { MODULES, NOW, freshCatalogs, freshState } from "./helpers/core-driver.mjs";

const STREAMS = ["world", "orders", "quests", "evolution", "harvest", "plant"];
const EPS = 1e-9;
const FAR = NOW + 1e9;

/** A quiet farm: nothing is due, so only what a test arranges can draw. */
function quietState(extra = {}) {
  const state = freshState({
    rng: { v: 1, alg: "philox4x32-10/kf1", origin: "fresh", epoch: 0, seed: [1, 2], streams: Object.fromEntries(STREAMS.map(s => [s, 0])), history: [] },
    coins: 1_000_000, welcomed: true, season: 0, seasonUntil: FAR, nextEv: FAR, nextBulk: FAR, next: FAR,
    hot: [], ev: null, crow: null, farmers: [],
    quests: Array.from({ length: 3 }, () => ({ t: "deal", n: 99, p: 0, r: 1 })),
    ...extra
  });
  state.plots = state.plots.map(() => ({ open: true, crop: null, at: 0, dur: 0, wet: false }));
  return state;
}

function rig(state, script = {}, { catalogs = freshCatalogs() } = {}) {
  const queues = Object.fromEntries(STREAMS.map(s => [s, [...(script[s] ?? [])]]));
  const used = [], events = [];
  const flow = createGameFlow(MODULES, {
    getState: () => state,
    getCatalogs: () => ({ ...catalogs }),
    onCatalogGrowth: () => {},
    now: () => NOW,
    random: Object.fromEntries(STREAMS.map(stream => [stream, () => {
      if (!queues[stream].length) throw new Error(`unexpected draw from ${stream}`);
      used.push(stream);
      return queues[stream].shift();
    }])),
    seedWords: () => [1, 2],
    onRngHalt: () => assert.fail("halted"),
    emit: (type, data) => events.push({ type, data }),
    commit: () => {},
    persist: () => {}
  });
  const left = () => Object.values(queues).reduce((n, q) => n + q.length, 0);
  return { state, catalogs, flow, used, events, left };
}

test("consumer: world event kinds change at 0.28, 0.52, 0.70 and 0.85", () => {
  for (const [roll, kind] of [
    [0, "rain"], [0.28 - EPS, "rain"], [0.28, "fair"], [0.52 - EPS, "fair"], [0.52, "butterfly"],
    [0.7 - EPS, "butterfly"], [0.7, "mole"], [0.85 - EPS, "mole"], [0.85, "crow"], [1 - EPS, "crow"]
  ]) {
    const state = quietState({ nextEv: 0 });
    state.plots[0] = { open: true, crop: "wheat", at: NOW, dur: 1e9, wet: false };
    const needsPlot = !["rain", "fair"].includes(kind);
    const r = rig(state, { world: needsPlot ? [0.5, roll, 0] : [0.5, roll] });
    r.flow.tick();
    assert.deepEqual(r.events.filter(e => e.type === "event-spawned").map(e => e.data.kind), [kind], String(roll));
    assert.equal(r.left(), 0, String(roll));
    assert.equal(state.nextEv, NOW + 40_000 + 0.5 * 40_000, "the first draw schedules the next event");
  }
});

test("consumer: the hot crops of a new season are floor(roll x pool) without repeats", () => {
  const catalogs = freshCatalogs();
  const pool = Object.keys(catalogs.crops).filter(k => (catalogs.crops[k].lv || 1) <= 1);
  assert.ok(pool.length >= 3);
  const state = quietState({ seasonUntil: 0, xp: 0 });
  const r = rig(state, { world: [2 / pool.length + EPS, 0] }, { catalogs });
  r.flow.tick();
  assert.deepEqual(state.hot, [pool[2], pool[0]]);
  assert.deepEqual(r.used, ["world", "world"]);
});

const ripe = () => ({ open: true, crop: "wheat", at: 0, dur: 1, wet: false });
/** Harvests one ripe plot and returns [items gained, coins gained]. */
function harvestOnce({ greenhouse = false, set = 0, barn = 0, luck = 0, season = 0, doubleRoll, luckRoll }) {
  const state = quietState({ set, season });
  state.up = { ...state.up, barn, luck };
  if (greenhouse) {
    state.gh.own = true;
    state.gh.plots[0] = { crop: "wheat", at: 0, dur: 1, wet: true };
  } else state.plots[0] = ripe();
  const r = rig(state, { harvest: [doubleRoll, luckRoll] });
  const before = { inv: state.inv.wheat || 0, coins: state.coins };
  if (greenhouse) r.flow.interactGreenhouse(0, { tool: "wheat" });
  else r.flow.interactPlot(0, { tool: "wheat" });
  assert.deepEqual(r.used, ["harvest", "harvest"], "double first, then luck, both from the harvest stream");
  // Achievements may also pay: only the luck bonus is a harvest payment, and it is announced.
  const bonus = r.events.find(e => e.type === "harvest-luck")?.data.bonus ?? 0;
  return { items: state.inv.wheat - before.inv, bonus, doubled: r.events.find(e => e.type === "harvest-yield").data.doubled };
}

const AUTUMN = 2, SPRING = 0;

test("consumer: double harvest uses its chance for field and greenhouse", () => {
  const cases = [
    [{ set: 0, barn: 0, season: AUTUMN }, 0.10, 0.35],
    [{ set: 1, barn: 0, season: SPRING }, 0.08, 0.33],
    [{ set: 0, barn: 1, season: SPRING }, 0.06, 0.31],
    [{ set: 1, barn: 1, season: AUTUMN }, 0.24, 0.49],
    [{ set: 10, barn: 0, season: SPRING }, 0.80, 0.95] // capped
  ];
  for (const [farm, field, greenhouse] of cases) {
    for (const [isGreenhouse, chance] of [[false, field], [true, greenhouse]]) {
      const under = harvestOnce({ ...farm, greenhouse: isGreenhouse, doubleRoll: chance - EPS, luckRoll: 0.99 });
      const at = harvestOnce({ ...farm, greenhouse: isGreenhouse, doubleRoll: chance + EPS, luckRoll: 0.99 });
      assert.deepEqual([under.items, under.doubled, at.items, at.doubled], [2, true, 1, false], JSON.stringify({ farm, isGreenhouse }));
    }
  }
  // No set, no barn, not autumn: no chance at all in the field.
  assert.equal(harvestOnce({ season: SPRING, doubleRoll: 0, luckRoll: 0.99 }).items, 1);
});

test("consumer: the luck bonus is 0.05 per level, on the second harvest draw", () => {
  for (const greenhouse of [false, true]) {
    for (const luck of [1, 2, 3, 4]) {
      const chance = 0.05 * luck;
      assert.ok(harvestOnce({ greenhouse, luck, doubleRoll: 0.99, luckRoll: chance - EPS }).bonus > 0, `${greenhouse} ${luck}`);
      assert.equal(harvestOnce({ greenhouse, luck, doubleRoll: 0.99, luckRoll: chance + EPS }).bonus, 0, `${greenhouse} ${luck}`);
    }
    assert.equal(harvestOnce({ greenhouse, luck: 0, doubleRoll: 0.99, luckRoll: 0 }).bonus, 0, "drawn, never paid");
    // A low first draw alone pays no bonus.
    assert.equal(harvestOnce({ greenhouse, luck: 4, doubleRoll: 0, luckRoll: 0.99 }).bonus, 0);
  }
});

test("consumer: irrigation is 0.25 per level, one plant-stream draw per field planting only", () => {
  for (const irrig of [0, 1, 2, 3]) {
    for (const [roll, wet] of [[Math.max(0, 0.25 * irrig - EPS), irrig > 0], [0.25 * irrig + EPS, false]]) {
      const state = quietState();
      state.up = { ...state.up, irrig };
      const r = rig(state, { plant: [roll] });
      r.flow.interactPlot(0, { tool: "wheat" });
      assert.equal(state.plots[0].crop, "wheat");
      assert.equal(state.plots[0].wet, wet, `level ${irrig}, roll ${roll}`);
      assert.deepEqual(r.used, ["plant"]);
    }
  }
  const state = quietState();
  state.gh.own = true;
  const r = rig(state);
  r.flow.interactGreenhouse(0, { tool: "wheat" });
  assert.equal(state.gh.plots[0].crop, "wheat", "greenhouse planting draws nothing");
  assert.deepEqual(r.used, []);
});

test("consumer: the mole gives 2 + floor(3 x roll) crops from the harvest stream", () => {
  for (const [roll, quantity] of [[0, 2], [1 / 3 - EPS, 2], [1 / 3 + EPS, 3], [2 / 3 + EPS, 4], [1 - EPS, 4]]) {
    const state = quietState({ crow: { kind: "mole", i: 0, until: NOW + 1000 }, xp: 0 });
    const total = () => Object.values(state.inv).reduce((a, b) => a + b, 0);
    const before = total();
    const r = rig(state, { harvest: [roll] });
    r.flow.interactPlot(0, { tool: "wheat" });
    assert.equal(total() - before, quantity, String(roll));
    assert.deepEqual(r.used, ["harvest"]);
  }
});

test("consumer: a farmer orders a workshop product below 0.35, or 0.50 with one ready", () => {
  const fromWorkshop = (ready, roll) => {
    const state = quietState({ xp: MODULES.rules.levelThreshold(5) });
    state.hen = { own: true, eggs: 0, last: NOW };
    const catalogs = freshCatalogs();
    // One product from eggs; a hen makes it deliverable, a stocked one makes the workshop ready.
    catalogs.recipes = catalogs.recipes.filter(x => x.k === "omelet");
    for (const k of Object.keys(catalogs.crops)) state.inv[k] = 50;
    state.prod.omelet = ready ? 5 : 0;
    const r = rig(state, { orders: [0, roll, 0.5, 0] }, { catalogs });
    r.flow.spawnFarmerOrder();
    assert.equal(state.farmers.length, 1);
    assert.deepEqual(r.used, ["orders", "orders", "orders", "orders"], "farmer, product chance, item, quantity");
    return state.farmers[0].crop === "omelet";
  };
  assert.equal(fromWorkshop(false, 0.35 - EPS), true);
  assert.equal(fromWorkshop(false, 0.35 + EPS), false);
  assert.equal(fromWorkshop(true, 0.5 - EPS), true);
  assert.equal(fromWorkshop(true, 0.5 + EPS), false);
});

test("consumer: order delays come from the orders stream with their stated ranges", () => {
  for (const [call, factor] of [[0, 1], [2, 0.76]]) {
    for (const roll of [0, 0.5]) {
      // A full queue: the order itself is refused, only the next time is drawn.
      const state = quietState({ next: 0, farmers: Array.from({ length: 12 }, (_, i) => ({ n: `f${i}`, e: "x", crop: "wheat", q: 1, pay: 1, dur: 1e9, until: FAR })) });
      state.up = { ...state.up, call };
      const r = rig(state, { orders: [roll] });
      r.flow.tick();
      assert.ok(Math.abs(state.next - (NOW + (10_000 + roll * 8_000) * factor)) < 1e-6, `${call} ${roll}`);
      assert.deepEqual(r.used, ["orders"]);
    }
  }
});

test("consumer: quest kinds change at the thresholds of what the farm can do", () => {
  const catalogs = () => freshCatalogs();
  const kindOf = ({ hen, craft }, roll) => {
    const state = quietState({ quests: [{ t: "deal", n: 9, p: 0, r: 1 }, { t: "deal", n: 9, p: 0, r: 1 }], xp: MODULES.rules.levelThreshold(5) });
    if (hen) state.hen = { own: true, eggs: 0, last: NOW };
    const c = catalogs();
    c.recipes = craft ? [{ k: "omelet", need: hen ? { egg: 2 } : { wheat: 1 } }] : [];
    const r = rig(state, { quests: [roll, 0, 0] }, { catalogs: c });
    r.flow.ensureQuests();
    assert.ok(r.used.every(s => s === "quests") && r.used.length >= 1);
    assert.equal(state.quests.length, 3);
    return state.quests[2].t;
  };
  for (const [farm, table] of [
    [{ hen: true, craft: true }, [[0.35, "harvest", "craft"], [0.55, "craft", "collect"], [0.72, "collect", "deal"], [0.86, "deal", "earn"]]],
    [{ hen: true, craft: false }, [[0.42, "harvest", "collect"], [0.64, "collect", "deal"], [0.84, "deal", "earn"]]],
    [{ hen: false, craft: true }, [[0.42, "harvest", "craft"], [0.64, "craft", "deal"], [0.84, "deal", "earn"]]],
    [{ hen: false, craft: false }, [[0.5, "harvest", "deal"], [0.8, "deal", "earn"]]]
  ]) {
    for (const [at, below, above] of table) {
      assert.equal(kindOf(farm, at - EPS), below, `${JSON.stringify(farm)} under ${at}`);
      assert.equal(kindOf(farm, at + EPS), above, `${JSON.stringify(farm)} at ${at}`);
    }
  }
});

test("consumer: a level-up from 10 on adds 1 + floor(3 x roll) crops from the evolution stream", () => {
  for (const [roll, count] of [[0, 1], [1 / 3 - EPS, 1], [1 / 3 + EPS, 2], [2 / 3 + EPS, 3]]) {
    const state = quietState({ xp: MODULES.rules.levelThreshold(10) - 1, gen: [] });
    const items = Array.from({ length: count }, (_, i) => [i / 20, i / 20, 0.5, 0.5, 0.5]).flat();
    const r = rig(state, { evolution: [roll, ...items] });
    r.flow.grantXp(1);
    assert.equal(state.gen.length, count, String(roll));
    assert.equal(r.left(), 0);
    assert.ok(r.used.every(s => s === "evolution"));
  }
});
