import test from "node:test";
import assert from "node:assert/strict";
import * as sched from "../src/core/scheduler-actions.mjs";
import * as rules from "../src/core/rules.mjs";
import { createOrderPlanner } from "../src/core/order-capacity.mjs";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const NOW = 1_760_000_000_000;
// Effective (watered) growth time of exactly 120 s.
const T120 = 120 / 0.7;

const SEASONS = [{ k: "spring" }, { k: "summer" }, { k: "autumn" }, { k: "winter" }];
const CROPS = {
  wheat: { cost: 5, sell: 12, t: 8 },
  alpha: { cost: 10, sell: 50, t: T120 },
  beta: { cost: 10, sell: 50, t: T120 },
  gamma: { cost: 10, sell: 50, t: T120 },
  slow: { cost: 100, sell: 1000, t: 343 }
};
const PROD = {
  egg: { v: 8 }, milk: { v: 14 }, honey: { v: 22 },
  butter: { v: 80 }, cheese: { v: 140 }, cake: { v: 120 }, mix: { v: 200 }, pie: { v: 3000 }
};
const RECIPES = [
  { k: "butter", need: { milk: 3 } },
  { k: "cheese", need: { milk: 4 } },
  { k: "cake", need: { milk: 1, wheat: 2 } },
  { k: "mix", need: { alpha: 1, beta: 1, gamma: 1 } },
  { k: "pie", need: { slow: 2, egg: 1 } }
];
const CATALOGS = { crops: CROPS, products: PROD, recipes: RECIPES, seasons: SEASONS };

function farm({ plots = 2, ...over } = {}) {
  return {
    coins: 1000, xp: 0, set: 0, season: 3, seasonUntil: NOW + 10_000_000, ev: null, farmers: [],
    plots: Array.from({ length: 16 }, (_, i) => ({ open: i < plots, crop: null, at: 0, dur: 0, wet: false })),
    gh: { own: false, plots: [] },
    hen: { own: false, eggs: 0, last: NOW },
    cow: { own: false, milk: 0, last: NOW },
    bee: { own: false, honey: 0, last: NOW },
    inv: {}, prod: {}, up: { fert: 0, call: 0, care: 0, coop: 0, barn: 0, auto: 0 },
    ...over
  };
}

const order = (crop, q, seconds, at = NOW) => ({ n: `${crop}-${q}-${seconds}`, crop, q, pay: 1, dur: seconds * 1000, until: at + seconds * 1000 });
const fits = (state, o, at = NOW) => createOrderPlanner(state, CATALOGS, at).finishTime(o) !== null;
const cow = (over = {}) => ({ own: true, milk: 0, last: NOW, ...over });

test("1. Two plots cannot grow three 120 s crops within 180 s, although the plot-seconds would suffice", () => {
  const state = farm({ plots: 2 });
  assert.ok(3 * 120 <= 2 * 180);
  assert.equal(fits(state, order("mix", 1, 180)), false);
  assert.equal(fits(state, order("mix", 1, 239)), false);
  assert.equal(fits(state, order("mix", 1, 240)), true);
  assert.equal(fits(farm({ plots: 3 }), order("mix", 1, 180)), true);

  // The same three crops as separate orders: only two can be promised.
  const busy = farm({ plots: 2, farmers: [order("alpha", 1, 180), order("beta", 1, 180)] });
  assert.equal(fits(busy, order("gamma", 1, 180)), false);
});

test("2. Level 300 winter: the first pie ingredients need 240.1 s, so 180 s is never offered", () => {
  const state = farm({ plots: 16, season: 3, hen: { own: true, eggs: 0, last: NOW } });
  assert.equal(fits(state, order("pie", 1, 240)), false);
  assert.equal(createOrderPlanner(state, CATALOGS, NOW).finishTime(order("pie", 1, 600)), NOW + 343 * 0.7 * 1000);

  const catalogs = { ...CATALOGS, crops: { slow: CROPS.slow }, recipes: [RECIPES[4]] };
  const rolls = [0, 0, 0, 0.99];
  const res = sched.createFarmerOrder(state, catalogs, { nowMs: NOW, rng: () => rolls.shift() });
  assert.equal(res.ok, true);
  assert.equal(res.data.itemKey, "pie");
  assert.equal(res.data.order.q, 1);
  assert.equal(res.data.order.dur, 270_000);
});

test("3. One cow, two cheese orders 14 s apart: the eight units of milk are never counted twice", () => {
  const state = farm({ cow: cow() });
  state.farmers = [order("cheese", 1, 180)];
  const second = seconds => order("cheese", 1, seconds, NOW + 14_000);
  assert.equal(fits(state, second(180), NOW + 14_000), false);
  // Eighth milk is ready at 240 s on the running counter, 226 s after the second request.
  assert.equal(createOrderPlanner(state, CATALOGS, NOW + 14_000).finishTime(second(600)), NOW + 240_000);
});

test("4. Production counters count: elapsed progress shortens the wait, capacity is per animal", () => {
  assert.equal(fits(farm({ cow: cow() }), order("milk", 1, 29)), false);
  assert.equal(fits(farm({ cow: cow({ last: NOW - 20_000 }) }), order("milk", 1, 10)), true);
  // A stale counter grants at most the one overdue unit.
  assert.equal(fits(farm({ cow: cow({ last: 0 }) }), order("milk", 2, 29)), false);
  assert.equal(fits(farm({ cow: cow({ milk: 3 }) }), order("butter", 1, 1)), true);
});

test("5. No capacity means no order: missing animal, plots or seed money", () => {
  const estimate = (item, state) => sched.estimateItemFeasibleQuantity(item, 600_000, state, CATALOGS, NOW);
  assert.equal(estimate("cheese", farm()), 0);
  assert.equal(estimate("milk", farm()), 0);
  assert.equal(estimate("wheat", farm({ plots: 0 })), 0);
  assert.equal(estimate("wheat", farm({ coins: 4 })), 0);
  assert.equal(estimate("wheat", farm({ coins: 20 })), 4);
});

test("6. Seed money is shared and future sales are not assumed", () => {
  const state = farm({ plots: 16, coins: 20, farmers: [order("wheat", 3, 600)] });
  assert.equal(fits(state, order("wheat", 1, 600)), true);
  assert.equal(fits(state, order("wheat", 2, 600)), false);
  assert.equal(fits(state, order("alpha", 1, 600)), false);
});

test("7. Stock and growing crops are each promised once", () => {
  const stocked = farm({ plots: 0, inv: { wheat: 2 }, prod: { cheese: 1 }, farmers: [order("wheat", 2, 180), order("cheese", 1, 180)] });
  assert.equal(fits(stocked, order("wheat", 1, 180)), false);
  assert.equal(fits(stocked, order("cheese", 1, 180)), false);

  const growing = farm({ plots: 2, coins: 0 });
  growing.plots[0] = { open: true, crop: "alpha", at: NOW - 100_000, dur: 120_000, wet: true };
  assert.equal(fits(growing, order("alpha", 1, 19)), false);
  assert.equal(fits(growing, order("alpha", 1, 20)), true);
  assert.equal(fits({ ...growing, farmers: [order("alpha", 1, 180)] }, order("alpha", 1, 180)), false);
});

test("8. Shared ingredients and mixed deadlines: a new order may not break an open one", () => {
  const state = farm({ plots: 16, inv: { wheat: 2 }, coins: 0, cow: cow({ milk: 1 }), farmers: [order("cake", 1, 180)] });
  assert.equal(fits(state, order("wheat", 1, 180)), false);

  // A short order would take the milk the open bulk order needs to finish on time.
  const bulk = { ...order("cheese", 5, 600), bulk: true };
  assert.equal(fits(farm({ cow: cow(), farmers: [bulk] }), order("butter", 1, 180)), false);
  assert.equal(fits(farm({ cow: cow() }), order("butter", 1, 180)), true);
});

test("9. Fulfilled, expired, removed and already impossible orders reserve nothing", () => {
  const state = farm({ cow: cow(), farmers: [order("cheese", 1, 180)] });
  const next = () => order("butter", 2, 180);
  assert.equal(fits(state, next()), false);
  assert.equal(fits({ ...state, farmers: [] }, next()), true);
  assert.equal(fits(state, order("butter", 2, 180, NOW + 180_000), NOW + 180_000), true);
  // An impossible order from an older save does not block the deliverable ones.
  assert.equal(fits({ ...state, farmers: [order("cheese", 100, 180)] }, next()), true);
});

test("10. A season change inside the window uses the slower growth speed", () => {
  const spring = farm({ plots: 1, season: 0, seasonUntil: NOW + 10_000_000 });
  const ending = farm({ plots: 1, season: 0, seasonUntil: NOW + 1000 });
  const summerOrder = order("alpha", 1, 110);
  assert.equal(fits(spring, summerOrder), true);
  assert.equal(fits(ending, summerOrder), false);
});

test("11. Nothing deliverable: one bounded rejection, no extra draws beyond the usual ones", () => {
  const state = farm({ plots: 0, coins: 0 });
  for (const [create, expected] of [[sched.createFarmerOrder, 4], [sched.createBulkOrder, 3]]) {
    let draws = 0;
    const res = create(state, CATALOGS, { nowMs: NOW, rng: () => { draws++; return 0.5; } });
    assert.equal(res.ok, false);
    assert.equal(res.code, "NO_FEASIBLE_ITEM");
    assert.ok(draws <= expected, `${draws} draws`);
  }
});

test("12. An undeliverable pick is replaced from the same roll by a deliverable item", () => {
  const state = farm({ plots: 0, coins: 0, inv: { wheat: 9 } });
  for (const roll of [0, 0.3, 0.6, 0.999]) {
    const res = sched.createFarmerOrder(state, CATALOGS, { nowMs: NOW, rng: () => roll });
    assert.equal(res.data.itemKey, "wheat");
    assert.ok(res.data.order.q >= 1 && res.data.order.q <= 4);
  }
});

test("13. Live app: the scheduler waits for its next slot, and saved orders keep their shape", () => {
  const storage = createMemoryStorage();
  const g = loadGame({ startTime: NOW, storage, seed: 31 });
  try {
    const S = g.kf.getState();
    S.coins = 0;
    S.farmers = [];
    S.next = S.nextBulk = NOW;
    g.kf.api.tick();
    assert.equal(S.farmers.length, 0);
    assert.ok(S.next >= NOW + 8_000 && S.nextBulk >= NOW + 150_000, "rejected orders are not retried every tick");

    S.coins = 20;
    S.xp = rules.levelThreshold(1);
    g.kf.api.spawnFarmer();
    assert.equal(S.farmers.length, 1);
    g.kf.api.save();
    const saved = JSON.parse(storage.getItem("ciftlik-v1"));
    assert.equal(saved.schemaVersion, 2);
    assert.deepEqual(Object.keys(saved.farmers[0]).sort(), ["crop", "dur", "e", "n", "pay", "q", "until"]);
    assert.equal(g.kf.api.importSaveCode(g.kf.api.exportSaveCode()).ok, true);
  } finally {
    g.dispose();
  }
});

test("14. New game: the first order can be delivered, and filling a bulk order frees the seed budget", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const g = loadGame({ startTime: NOW, seed });
    try {
      const S = g.kf.getState();
      const api = g.kf.api;
      const harvestAll = () => S.plots.forEach((p, i) => { if (p.crop && api.pct(p) >= 1) api.harvestOne(i, false); });
      const grow = order => {
        for (let i = 0, n = 0; n < order.q && i < S.plots.length; i++) {
          if (!S.plots[i].open || S.plots[i].crop) continue;
          S.tool = order.crop;
          api.clickPlot(i);
          S.tool = "water";
          if (!S.plots[i].wet) api.clickPlot(i, true);
          n++;
        }
        while ((S.inv[order.crop] || 0) < order.q && g.now < order.until - 500) {
          g.advance(500);
          harvestAll();
        }
      };

      api.tick();
      const first = S.farmers.find(f => !f.bulk);
      assert.ok(first, `seed ${seed}: the first tick offers a normal order`);
      grow(first);
      api.sellTo(S.farmers.indexOf(first));
      assert.equal(S.stats.deals, 1, `seed ${seed}: ${first.q}× ${first.crop} is deliverable from the starting budget`);

      // A bulk order that takes the whole budget blocks normal orders only until it is filled.
      S.farmers = [];
      S.coins = 20;
      S.inv = {};
      api.spawnBulk();
      const bulk = S.farmers[0];
      grow(bulk);
      api.sellTo(0);
      assert.equal(S.farmers.length, 0);
      api.spawnFarmer();
      if (!S.farmers.length) api.spawnFarmer(); // a duplicate farmer name can skip one slot
      assert.equal(S.farmers.length, 1, `seed ${seed}: normal orders return after the bulk sale`);
    } finally {
      g.dispose();
    }
  }
});

test("15. A plot that frees after several season changes may plant in a slower season", () => {
  // Spring (×0.85) → summer (summer crop ×0.75) → autumn (×1). Effective growth: 59.5 s, 52.5 s, 70 s.
  const catalogs = { ...CATALOGS, crops: { ...CROPS, melon: { cost: 10, sell: 50, t: 100, sea: "summer" } } };
  const state = farm({ plots: 1, season: 0, seasonUntil: NOW + 10_000 });
  // Busy until 200 s; the season changes at 10 s and 190 s, so the next planting is in autumn.
  state.plots[0] = { open: true, crop: "wheat", at: NOW, dur: 200_000, wet: true };
  const readyAt = seconds => createOrderPlanner(state, catalogs, NOW).finishTime(order("melon", 1, seconds));
  assert.equal(readyAt(265), null, "200 s + 70 s does not fit");
  assert.equal(readyAt(275), NOW + 270_000);

  // A season that cannot start before the due time is not counted.
  state.plots[0] = { open: true, crop: null, at: 0, dur: 0, wet: false };
  assert.equal(readyAt(60), NOW + 59_500, "only spring and summer can start within 60 s");

  // An overdue season change happens on the next tick, so later changes count from now.
  state.seasonUntil = NOW - 500_000;
  assert.equal(readyAt(60), NOW + 59_500);
  assert.equal(readyAt(200), NOW + 70_000);
});
