import test from "node:test";
import assert from "node:assert/strict";
import * as prog from "../src/core/progression-actions.mjs";
import * as rules from "../src/core/rules.mjs";
import * as saveState from "../src/core/save-state.mjs";
import { loadGame, createMemoryStorage, createMulberry32 } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

const CROPS = Object.freeze({
  wheat: Object.freeze({ n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 }),
  carrot: Object.freeze({ n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 20 }),
  pumpkin: Object.freeze({ n: "Balkabağı", e: "🎃", cost: 40, sell: 110, t: 50, sea: "autumn" }),
  strawberry: Object.freeze({ n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" })
});

const PROD = Object.freeze({
  egg: Object.freeze({ n: "Yumurta", e: "🥚", v: 8 }),
  milk: Object.freeze({ n: "Süt", e: "🥛", v: 14 }),
  honey: Object.freeze({ n: "Bal", e: "🍯", v: 22 }),
  omelet: Object.freeze({ n: "Omlet", e: "🍳", v: 34 }),
  cheese: Object.freeze({ n: "Peynir", e: "🧀", v: 140 }),
  icecream: Object.freeze({ n: "Dondurma", e: "🍦", v: 220 })
});

const RECIPES = Object.freeze([
  Object.freeze({ k: "omelet", need: Object.freeze({ egg: 2 }) }),
  Object.freeze({ k: "cheese", need: Object.freeze({ milk: 4 }) }),
  Object.freeze({ k: "icecream", need: Object.freeze({ milk: 2, strawberry: 1 }) })
]);

const CATALOGS = Object.freeze({ crops: CROPS, products: PROD, recipes: RECIPES });

function makeState(overrides = {}) {
  return {
    coins: 500,
    xp: rules.levelThreshold(3),
    set: 0,
    gen: [],
    ach: {},
    achTier: { lvl: 0, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0 },
    autoOn: true,
    plots: Array.from({ length: 16 }, (_, i) => ({ open: i < 4, crop: null, at: 0, dur: 0, wet: false })),
    gh: { own: false, plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true })) },
    inv: { wheat: 0, carrot: 0, pumpkin: 0, strawberry: 0 },
    prod: { egg: 0, milk: 0, honey: 0, omelet: 0, cheese: 0, icecream: 0 },
    hen: { own: false, eggs: 0, last: 0 },
    cow: { own: false, milk: 0, last: 0 },
    bee: { own: false, honey: 0, last: 0 },
    quests: [],
    stats: { harvested: 0, earned: 0, deals: 0, crows: 0, crafted: 0, maxSale: 0 },
    up: { fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0 },
    ...overrides
  };
}

test("1. Eligible quest pools reflect actual animal ownership and recipe unlocks", () => {
  const sNone = makeState();
  assert.deepEqual(prog.getEligibleAnimalQuestKeys(sNone), []);
  assert.deepEqual(prog.getEligibleCraftQuestKeys(sNone, CATALOGS), []);

  const sHen = makeState({ hen: { own: true, eggs: 0, last: 0 } });
  assert.deepEqual(prog.getEligibleAnimalQuestKeys(sHen), ["egg"]);
  assert.deepEqual(prog.getEligibleCraftQuestKeys(sHen, CATALOGS), ["omelet"]);

  // Lv 1 with cow -> cheese unlocked, icecream locked (requires strawberry Lv 2)
  const sCowLv1 = makeState({ xp: 0, cow: { own: true, milk: 0, last: 0 } });
  assert.deepEqual(prog.getEligibleAnimalQuestKeys(sCowLv1), ["milk"]);
  assert.deepEqual(prog.getEligibleCraftQuestKeys(sCowLv1, CATALOGS), ["cheese"]);

  // Lv 2 with hen + cow + bee -> all 3 animal keys and all 3 craft recipes
  const sAll = makeState({
    xp: rules.levelThreshold(2),
    hen: { own: true, eggs: 0, last: 0 },
    cow: { own: true, milk: 0, last: 0 },
    bee: { own: true, honey: 0, last: 0 }
  });
  assert.deepEqual(prog.getEligibleAnimalQuestKeys(sAll), ["egg", "milk", "honey"]);
  assert.deepEqual(prog.getEligibleCraftQuestKeys(sAll, CATALOGS), ["omelet", "cheese", "icecream"]);
});

test("2. generateQuest produces all 5 quest types when animals and recipes are unlocked, with scaled rewards", () => {
  const sFull = makeState({
    set: 2, // incomeMultiplier = 1.5
    hen: { own: true, eggs: 0, last: 0 },
    cow: { own: true, milk: 0, last: 0 },
    bee: { own: true, honey: 0, last: 0 }
  });

  // Deterministic probes across the 5 buckets: <0.35 harvest, <0.55 craft, <0.72 collect, <0.86 deal, >=0.86 earn
  const cases = [
    [[0.1, 0.0], "harvest"],
    [[0.4, 0.0], "craft"],
    [[0.6, 0.5], "collect"],
    [[0.8], "deal"],
    [[0.95], "earn"]
  ];
  for (const [seq, expectedType] of cases) {
    let i = 0;
    const res = prog.generateQuest(sFull, CATALOGS, { rng: () => seq[i++] });
    assert.equal(res.ok, true);
    assert.equal(res.data.quest.t, expectedType);
    assert.equal(i, seq.length, `Exact RNG draw count for ${expectedType}`);
    assert.ok(res.data.quest.n >= 1 && res.data.quest.r >= 40);
  }

  // Economy scaling: set=2 (incomeMult=1.5) gives higher deal/earn rewards than set=0 (incomeMult=1.0)
  const sBase = makeState({ set: 0 });
  const dealBase = prog.generateQuest(sBase, CATALOGS, { rng: () => 0.65 }).data.quest;
  const dealScaled = prog.generateQuest({ ...sBase, set: 2 }, CATALOGS, { rng: () => 0.65 }).data.quest;
  assert.equal(dealBase.t, "deal");
  assert.equal(dealScaled.t, "deal");
  assert.equal(dealScaled.r, Math.round(dealBase.r * 1.5));
});

test("3. Production-aware harvest quests favor actively farmed crops without diluting in late game", () => {
  const manyCrops = { ...CROPS };
  const manyInv = { ...makeState().inv };
  for (let i = 0; i < 26; i++) {
    const k = `gen${i}`;
    manyCrops[k] = { k, n: `Mahsul ${i}`, e: "🍎", cost: 200, sell: 900, t: 120, lv: 10 };
    manyInv[k] = 0;
  }
  manyInv.gen0 = 5;
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 8,
    crop: i < 6 ? "gen0" : null,
    at: 0,
    dur: 120_000,
    wet: false
  }));
  const s = makeState({ xp: rules.levelThreshold(12), plots, inv: manyInv });
  const bigCat = { crops: manyCrops, products: PROD, recipes: [] };
  const rng = createMulberry32(515);

  let harvestTotal = 0;
  let gen0Harvest = 0;
  for (let i = 0; i < 200; i++) {
    const res = prog.generateQuest(s, bigCat, { rng });
    if (res.data.quest.t === "harvest") {
      harvestTotal++;
      if (res.data.quest.k === "gen0") gen0Harvest++;
    }
  }
  assert.ok(harvestTotal >= 70);
  assert.ok(gen0Harvest / harvestTotal > 0.55, `Expected gen0 to exceed 55% of harvest quests among 30 crops, got ${gen0Harvest}/${harvestTotal}`);
});

test("4. Live app integration: manual & Steward animal collection + workshop crafting complete new quest types and persist in v2", () => {
  const storage = createMemoryStorage();
  const g1 = loadGame({ startTime: BASE_TIME, storage, seed: 525 });
  let exported;
  try {
    const S = g1.kf.getState();
    S.coins = 5000;
    S.xp = rules.levelThreshold(5);
    S.hen = { own: true, eggs: 2, last: BASE_TIME };
    S.cow = { own: true, milk: 3, last: BASE_TIME };
    S.prod.egg = 4;
    S.quests = [
      { t: "collect", k: "egg", n: 2, p: 0, r: 120 },
      { t: "collect", k: "milk", n: 3, p: 0, r: 160 },
      { t: "craft", k: "omelet", n: 2, p: 0, r: 180 }
    ];
    g1.kf.api.render();

    // Verify Turkish UI labels for collect & craft quests
    const qHtml = g1.document.getElementById("quests").innerHTML;
    assert.match(qHtml, /Yumurta topla/);
    assert.match(qHtml, /Süt topla/);
    assert.match(qHtml, /Omlet üret \(Atölye\)/);

    // 1. Manual hen click completes egg collect quest (+120 coins)
    const coinsBeforeHen = S.coins;
    g1.document.getElementById("hen").click();
    assert.equal(S.coins, coinsBeforeHen + 120);
    assert.equal(S.quests[0].p, 0, "Completed collect quest replaced cleanly");

    // 2. Workshop craft completes omelet craft quest (+180 coins)
    const coinsBeforeCraft = S.coins;
    g1.kf.api.craft(0, 2);
    assert.equal(S.coins, coinsBeforeCraft + 180);
    assert.equal(S.quests[2].p, 0, "Completed craft quest replaced cleanly");

    // 3. Steward Sv. 2 auto-collect completes milk collect quest (+160 coins)
    S.up.auto = 2;
    S.autoOn = true;
    S.steward = { plantCrop: "wheat", fieldPlan: [], collectEggs: true, collectMilk: true, collectHoney: true, autoWater: false, minCoins: 50 };
    S.lastAuto = BASE_TIME - 5000;
    S.next = BASE_TIME + 999_999;
    S.nextBulk = BASE_TIME + 999_999;
    S.nextEv = BASE_TIME + 999_999;
    S.seasonUntil = BASE_TIME + 999_999;
    const coinsBeforeAuto = S.coins;
    g1.kf.api.tick();
    assert.equal(S.coins, coinsBeforeAuto + 160);
    assert.equal(S.quests[1].p, 0, "Steward animal collection completes collect quest");

    // Set explicit collect + craft quests to test save/export/import validation
    S.quests = [
      { t: "collect", k: "honey", n: 4, p: 1, r: 220 },
      { t: "craft", k: "cheese", n: 2, p: 1, r: 300 },
      { t: "deal", n: 3, p: 0, r: 200 }
    ];
    g1.kf.api.save();
    exported = g1.kf.api.exportSaveCode();

    // Invalid collect & craft quest payloads rejected by save validator
    const badCollect = JSON.parse(JSON.stringify(S));
    badCollect.quests = [{ t: "collect", k: "wheat", n: 2, p: 0, r: 50 }];
    assert.equal(g1.kf.api.validateAndMigrateSave(badCollect).ok, false);

    const badCraft = JSON.parse(JSON.stringify(S));
    badCraft.quests = [{ t: "craft", k: "nonexistent_prod", n: 2, p: 0, r: 50 }];
    assert.equal(g1.kf.api.validateAndMigrateSave(badCraft).ok, false);
  } finally {
    g1.dispose();
  }

  // Reload from storage and re-import exported save code
  const g2 = loadGame({ startTime: BASE_TIME + 1000, storage, seed: 525 });
  try {
    assert.equal(g2.kf.getStorageStatus().storageBlocked, false);
    assert.equal(g2.kf.getState().schemaVersion, 2);
    assert.equal(g2.kf.getState().quests[0].t, "collect");
    assert.equal(g2.kf.getState().quests[0].k, "honey");
    assert.equal(g2.kf.getState().quests[1].t, "craft");
    assert.equal(g2.kf.getState().quests[1].k, "cheese");
    assert.equal(g2.kf.api.importSaveCode(exported).ok, true);
  } finally {
    g2.dispose();
  }
});

test("5. Fast O(log L) playerLevel matches exact thresholds across low, mid, high, and extreme (1e15) XP", () => {
  assert.equal(rules.playerLevel(-10), 1);
  assert.equal(rules.playerLevel(NaN), 1);
  assert.equal(rules.playerLevel(0), 1);
  for (const lv of [1, 2, 5, 6, 7, 10, 25, 100, 500, 2000]) {
    const t = rules.levelThreshold(lv);
    if (lv > 1) assert.equal(rules.playerLevel(t - 1), lv - 1, `below lv ${lv}`);
    assert.equal(rules.playerLevel(t), lv, `at lv ${lv}`);
    assert.equal(rules.playerLevel(t + 1), lv, `above lv ${lv}`);
  }
  const maxLv = rules.playerLevel(1e15);
  assert.ok(rules.levelThreshold(maxLv) <= 1e15);
  assert.ok(rules.levelThreshold(maxLv + 1) > 1e15);
});
