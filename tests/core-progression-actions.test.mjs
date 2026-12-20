import test from "node:test";
import assert from "node:assert/strict";
import * as prog from "../src/core/progression-actions.mjs";
import * as rules from "../src/core/rules.mjs";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

const CROPS = Object.freeze({
  wheat: Object.freeze({ n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 }),
  carrot: Object.freeze({ n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 20 }),
  strawberry: Object.freeze({ n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" })
});

const PROD = Object.freeze({
  egg: Object.freeze({ n: "Yumurta", e: "🥚", v: 8 }),
  milk: Object.freeze({ n: "Süt", e: "🥛", v: 14 }),
  honey: Object.freeze({ n: "Bal", e: "🍯", v: 22 })
});

const UP = Object.freeze({
  fert: Object.freeze({ n: "Gübre", e: "🧪", max: 5, base: 200 }),
  coop: Object.freeze({ n: "Kümes & Ahır", e: "🏠", max: 5, base: 350, lv: 2 }),
  irrig: Object.freeze({ n: "Sulama Sistemi", e: "🚿", max: 3, base: 500, lv: 3 }),
  auto: Object.freeze({ n: "Çiftlik Kâhyası", e: "🤖", max: 3, base: 1000, lv: 4 })
});

const CATALOGS = deepFreeze({
  crops: CROPS,
  products: PROD,
  recipes: [],
  upgrades: UP
});

function deepFreeze(obj) {
  if (obj === null || typeof obj !== "object" || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

function makeFrozenState(overrides = {}) {
  const base = {
    coins: 100,
    xp: 0,
    set: 0,
    gen: [],
    inv: { wheat: 0, carrot: 0, strawberry: 0 },
    prod: { egg: 0, milk: 0, honey: 0 },
    plots: Array.from({ length: 16 }, (_, i) => ({
      open: i < 4,
      crop: null,
      at: 0,
      dur: 0,
      wet: false
    })),
    farmers: [],
    quests: [],
    hen: { own: false, eggs: 0, last: 0 },
    cow: { own: false, milk: 0, last: 0 },
    bee: { own: false, honey: 0, last: 0 },
    ach: {},
    achTier: { lvl: 0, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0 },
    daily: { streak: 0, lastClaim: 0 },
    stats: { harvested: 0, earned: 0, deals: 0, crows: 0, crafted: 0, maxSale: 0 },
    up: {
      fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
      barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
    }
  };
  return deepFreeze({ ...base, ...overrides });
}

test("1. grantXp: no-level-up, single level-up, multi-level-up with evolution levels, and rejections", () => {
  const s0 = makeFrozenState({ coins: 100, xp: 10 });
  const rNo = prog.grantXp(s0, CATALOGS, { amount: 20 });
  assert.equal(rNo.ok, true);
  assert.equal(rNo.code, "XP_GRANTED");
  assert.equal(rNo.data.leveledUp, false);
  assert.equal(rNo.changes.xp, 30);
  assert.equal(rNo.changes.coins, undefined);

  // Single level-up (1 -> 2, threshold 50, bonus 2*20=40, unlocks coop)
  const r1 = prog.grantXp(s0, CATALOGS, { amount: 40 });
  assert.equal(r1.ok, true);
  assert.equal(r1.code, "LEVEL_UP");
  assert.equal(r1.data.beforeLevel, 1);
  assert.equal(r1.data.afterLevel, 2);
  assert.equal(r1.data.bonusCoins, 40);
  assert.deepEqual(r1.data.evolutionLevels, []);
  assert.deepEqual(r1.data.unlockedUpgrades, ["coop"]);
  assert.equal(r1.changes.coins, 140);
  assert.equal(r1.changes.stats.earned, 40);

  // Multi-level-up (9 -> 11, bonus 10*20 + 11*20 = 420, evolutionLevels [10, 11])
  const s9 = makeFrozenState({ coins: 500, xp: rules.levelThreshold(9) });
  const needFor11 = rules.levelThreshold(11) - s9.xp;
  const rMulti = prog.grantXp(s9, CATALOGS, { amount: needFor11 });
  assert.equal(rMulti.ok, true);
  assert.equal(rMulti.data.beforeLevel, 9);
  assert.equal(rMulti.data.afterLevel, 11);
  assert.equal(rMulti.data.bonusCoins, 420);
  assert.deepEqual(rMulti.data.evolutionLevels, [10, 11]);
  assert.equal(rMulti.changes.coins, 920);

  // Reject invalid XP
  assert.equal(prog.grantXp(s0, CATALOGS, { amount: -1 }).code, "INVALID_XP_AMOUNT");
  assert.equal(prog.grantXp(s0, CATALOGS, { amount: NaN }).code, "INVALID_XP_AMOUNT");
});

test("2. Quests: generateQuest, ensureQuestSlots, advanceQuestAtIndex, replaceQuestAtIndex, and immutability", () => {
  const s0 = makeFrozenState({ coins: 50, xp: 0, quests: [] });

  // Ensure 3 slots with deterministic sequence:
  // Quest 0: r=0.1 -> harvest (draws crop index 0.0 -> wheat)
  // Quest 1: r=0.6 -> deal (1 draw)
  // Quest 2: r=0.9 -> earn (1 draw)
  const seq = [0.1, 0.0, 0.6, 0.9];
  let idx = 0;
  const ens = prog.ensureQuestSlots(s0, CATALOGS, { targetCount: 3, rng: () => seq[idx++] });
  assert.equal(ens.ok, true);
  assert.equal(ens.code, "QUESTS_ENSURED");
  assert.equal(ens.data.addedCount, 3);
  assert.equal(idx, 4, "Harvest draws 2 samples; deal and earn draw 1 each");
  assert.equal(ens.changes.appendQuests[0].t, "harvest");
  assert.equal(ens.changes.appendQuests[0].k, "wheat");
  assert.equal(ens.changes.appendQuests[1].t, "deal");
  assert.equal(ens.changes.appendQuests[2].t, "earn");

  // Advance without completion
  const sQ = makeFrozenState({
    coins: 50,
    quests: [
      { t: "harvest", k: "wheat", n: 3, p: 1, r: 24 },
      { t: "earn", n: 100, p: 60, r: 40 }
    ]
  });
  const adv1 = prog.advanceQuestAtIndex(sQ, { questIndex: 0, type: "harvest", key: "wheat", amount: 1 });
  assert.equal(adv1.ok, true);
  assert.equal(adv1.code, "QUEST_PROGRESSED");
  assert.equal(adv1.data.completed, false);
  assert.deepEqual(adv1.changes.questPatch, { index: 0, patch: { p: 2 } });

  // Advance to completion
  const adv2 = prog.advanceQuestAtIndex(sQ, { questIndex: 1, type: "earn", key: null, amount: 50 });
  assert.equal(adv2.ok, true);
  assert.equal(adv2.code, "QUEST_COMPLETED");
  assert.equal(adv2.data.completed, true);
  assert.equal(adv2.data.rewardCoins, 40);
  assert.equal(adv2.data.rewardXp, 10);
  assert.equal(adv2.changes.coins, 90);
  assert.equal(adv2.changes.stats.earned, 40);

  // Non-matching quest rejected cleanly
  assert.equal(prog.advanceQuestAtIndex(sQ, { questIndex: 0, type: "harvest", key: "carrot", amount: 1 }).code, "QUEST_NOT_MATCHED");

  // Replace quest at index
  const rep = prog.replaceQuestAtIndex(sQ, CATALOGS, { questIndex: 1, rng: () => 0.9 });
  assert.equal(rep.ok, true);
  assert.equal(rep.code, "QUEST_REPLACED");
  assert.equal(rep.changes.replaceQuest.index, 1);
  assert.equal(rep.changes.replaceQuest.quest.t, "earn");
});

test("3. Achievements: static unlock, dynamic tier progression, 10-tier safety cap, and no duplicate rewards", () => {
  const s = makeFrozenState({
    set: 1,
    xp: rules.levelThreshold(10),
    hen: { own: true, eggs: 0, last: 0 },
    cow: { own: true, milk: 0, last: 0 },
    bee: { own: true, honey: 0, last: 0 },
    stats: { harvested: 1e9, earned: 10000, deals: 20, crows: 5, crafted: 10, maxSale: 0 }
  });
  const res = prog.evaluateAchievements(s, { nowMs: BASE_TIME });
  assert.equal(res.ok, true);
  assert.equal(res.code, "ACHIEVEMENTS_UNLOCKED");
  assert.equal(res.data.unlockedStatic.length, 8, "All 8 static achievements should unlock");
  assert.equal(res.changes.achUpdates.h1, BASE_TIME);
  assert.equal(res.changes.achTierUpdates.harv, 10, "Dynamic track must cap at 10 tiers per evaluation");
  assert.equal(res.changes.achTierUpdates.lvl, 1);

  // Re-evaluating with already-unlocked achievements produces NO duplicate rewards
  const sAlready = makeFrozenState({
    stats: { harvested: 1, earned: 0, deals: 0, crows: 0, crafted: 0, maxSale: 0 },
    ach: { h1: BASE_TIME - 1000 }
  });
  const res2 = prog.evaluateAchievements(sAlready, { nowMs: BASE_TIME });
  assert.equal(res2.ok, true);
  assert.equal(res2.code, "NO_ACHIEVEMENTS_UNLOCKED");
  assert.equal(res2.changes, null);
});

test("4. Evolution: sequential IDs in normal play, sparse-ID collision prevention, mismatched IDs, and huge numeric IDs", () => {
  // Normal sequential play: empty gen -> gen0/art0, gen1/art1
  const sNormal = makeFrozenState({ gen: [] });
  const rNorm = prog.evolveForLevel(sNormal, CATALOGS, { level: 10, rng: () => 0.4 }); // count = 1 + floor(1.2) = 2
  assert.equal(rNorm.ok, true);
  assert.equal(rNorm.data.generated.length, 2);
  assert.equal(rNorm.data.generated[0].k, "gen0");
  assert.equal(rNorm.data.generated[0].pk, "art0");
  assert.equal(rNorm.data.generated[1].k, "gen1");
  assert.equal(rNorm.data.generated[1].pk, "art1");

  // Sparse & mismatched legacy IDs + huge numeric ID (Number.MAX_SAFE_INTEGER)
  const sparseGen = [
    { k: "gen1", n: "Eski Elma", e: "🍎", cost: 100, sell: 400, t: 60, lv: 10, pk: "art5", pn: "Eski Reçel", pe: "🫙", pv: 900, need: { gen1: 2, milk: 1 } },
    { k: "gen9007199254740991", n: "Dev Kavun", e: "🍈", cost: 100, sell: 400, t: 60, lv: 10, pk: "art2", pn: "Dev Suyu", pe: "🧃", pv: 900, need: { gen9007199254740991: 2, honey: 1 } }
  ];
  const sparseCatalogs = deepFreeze({
    crops: { ...CROPS, gen1: sparseGen[0], gen9007199254740991: sparseGen[1] },
    products: { ...PROD, art5: { n: "Eski Reçel", e: "🫙", v: 900 }, art2: { n: "Dev Suyu", e: "🧃", v: 900 } },
    recipes: [{ k: "art5", need: { gen1: 2, milk: 1 } }, { k: "art2", need: { gen9007199254740991: 2, honey: 1 } }],
    upgrades: UP
  });
  const sSparse = makeFrozenState({ gen: sparseGen });
  const rSparse = prog.evolveForLevel(sSparse, sparseCatalogs, { level: 11, rng: () => 0.0 }); // count = 1, startIdx = 2
  assert.equal(rSparse.ok, true);
  const item = rSparse.data.generated[0];
  // startIdx=2: gen2 is free, art2 is taken -> art3! Separate crop/prod checks, zero MAX_SAFE_INTEGER overflow!
  assert.equal(item.k, "gen2");
  assert.equal(item.pk, "art3");
  assert.equal(item.need.gen2, 2);
});

test("5. Prestige: plot refund, costs, insufficient balance, plot reset, and preserved progress", () => {
  // All 16 plots open at set 0 -> refund = 16 * 120 * 1 = 1920, price = 2500 -> needs 580 coins
  const openPlots = Array.from({ length: 16 }, () => ({ open: true, crop: "wheat", at: BASE_TIME, dur: 8000, wet: true }));
  const sPoor = makeFrozenState({ coins: 579, set: 0, plots: openPlots });
  assert.equal(prog.landPlotRefund(sPoor), 1920);
  assert.equal(prog.prestigeLandSet(sPoor).code, "INSUFFICIENT_COINS");

  const sExact = makeFrozenState({
    coins: 580,
    set: 0,
    plots: openPlots,
    farmers: [{ n: "Ayşe Teyze", crop: "wheat", q: 1, pay: 15, dur: 120000, until: BASE_TIME + 10000 }]
  });
  const res = prog.prestigeLandSet(sExact, { requireAllPlotsOpen: true });
  assert.equal(res.ok, true);
  assert.equal(res.code, "PRESTIGE_COMPLETED");
  assert.equal(res.changes.coins, 0);
  assert.equal(res.changes.set, 1);
  assert.equal(res.changes.plots.length, 20);
  assert.equal(res.changes.plots.filter(p => p.open).length, 5);
  assert.deepEqual(res.changes.farmers, []);
  assert.equal(res.changes.clearCrow, true);
  assert.equal(res.changes.clearEv, true);

  // requireAllPlotsOpen rejects partially locked field
  assert.equal(prog.prestigeLandSet(makeFrozenState({ coins: 10000 }), { requireAllPlotsOpen: true }).code, "PLOTS_NOT_ALL_OPEN");
});

test("6. Daily rewards: 24h cooldown, 48h streak expiry, 7-day cycle, and repeated claim rejection", () => {
  const sFresh = makeFrozenState({ coins: 20, daily: { streak: 0, lastClaim: 0 } });
  const st0 = prog.getDailyRewardStatus(sFresh, { nowMs: BASE_TIME });
  assert.equal(st0.ready, true);
  assert.equal(st0.nextDay, 1);
  assert.equal(st0.coins, 115); // (80 + 1*35) * 1 * 1
  assert.equal(st0.xp, 40); // 25 + 1*15*1

  const c1 = prog.claimDailyReward(sFresh, { nowMs: BASE_TIME });
  assert.equal(c1.ok, true);
  assert.equal(c1.code, "DAILY_REWARD_CLAIMED");
  assert.equal(c1.changes.coins, 135);
  assert.deepEqual(c1.changes.daily, { streak: 1, lastClaim: BASE_TIME });

  // 1ms before 24h cooldown -> rejected
  const sAfter1 = makeFrozenState({ daily: { streak: 1, lastClaim: BASE_TIME } });
  assert.equal(prog.claimDailyReward(sAfter1, { nowMs: BASE_TIME + prog.DAY_MS - 1 }).code, "DAILY_NOT_READY");

  // Exactly 24h -> Day 2 ready
  const c2 = prog.claimDailyReward(sAfter1, { nowMs: BASE_TIME + prog.DAY_MS });
  assert.equal(c2.ok, true);
  assert.equal(c2.data.nextDay, 2);
  assert.equal(c2.changes.daily.streak, 2);

  // Day 7 -> next day wraps to 1 while streak increments to 8
  const sDay7 = makeFrozenState({ daily: { streak: 7, lastClaim: BASE_TIME } });
  const c8 = prog.claimDailyReward(sDay7, { nowMs: BASE_TIME + prog.DAY_MS });
  assert.equal(c8.ok, true);
  assert.equal(c8.data.nextDay, 1);
  assert.equal(c8.changes.daily.streak, 8);

  // Exactly 48h -> streak expired, resets to 1
  const cExp = prog.claimDailyReward(sDay7, { nowMs: BASE_TIME + prog.DAY_MS * 2 });
  assert.equal(cExp.ok, true);
  assert.equal(cExp.data.expired, true);
  assert.equal(cExp.data.nextDay, 1);
  assert.equal(cExp.changes.daily.streak, 1);
});

test("7. Live app: confetti takes no gameplay draws before evolve()", () => {
  const draws = [];
  let seq = 0;
  const rng = () => {
    const val = (seq % 100) / 100;
    draws.push(seq);
    seq++;
    return val;
  };
  const g = loadGame({ startTime: BASE_TIME, random: rng });
  try {
    assert.equal(g.kf.progressionActions.grantXp, prog.grantXp);
    const S = g.kf.getState();
    S.xp = rules.levelThreshold(10) - 10;
    const beforeDraws = draws.length;
    const liveCatalogs = g.kf.getCatalogs();
    // KF-03B: confetti has its own generator (it used to take 72 gameplay draws here).
    let expectedSeq = seq;
    const expected = prog.evolveForLevel(S, { crops: liveCatalogs.CROPS, products: liveCatalogs.PROD, recipes: liveCatalogs.RECIPES },
      { level: 10, rng: () => (expectedSeq++ % 100) / 100 });
    assert.equal(expected.ok, true);
    const msg = g.kf.api.addXp(20);
    // Compare exact evolution results and draw count.
    assert.ok(msg.includes("Seviye 10"));
    assert.deepEqual(JSON.parse(JSON.stringify(S.gen)), expected.data.generated);
    assert.equal(draws.length, expectedSeq, "Only evolution may draw from the gameplay source");
    assert.ok(draws.length - beforeDraws >= 6);
  } finally {
    g.dispose();
  }
});

test("8. Live app end-to-end: legacy sparse-ID save -> import -> evolve -> export -> reload", () => {
  const storage = createMemoryStorage();
  const g1 = loadGame({ startTime: BASE_TIME, storage, seed: 707 });
  let exportedCode;
  let genCountAfterEvolve;
  let evolvedState;
  try {
    const baseState = JSON.parse(JSON.stringify(g1.kf.getState()));
    delete baseState.schemaVersion; // legacy v1 save
    baseState.xp = rules.levelThreshold(10) - 10;
    baseState.coins = 5000;
    baseState.gen = [
      {
        k: "gen1", n: "Eski Altın Elma", e: "🍎", cost: 1000, sell: 4800, t: 130, lv: 10,
        pk: "art1", pn: "Eski Altın Elma Reçeli", pe: "🫙", pv: 15000, need: { gen1: 2, milk: 1 }
      },
      {
        k: "gen42", n: "Nadir Kiraz", e: "🍒", cost: 1200, sell: 5500, t: 140, lv: 10,
        pk: "art99", pn: "Nadir Kiraz Suyu", pe: "🧃", pv: 18000, need: { gen42: 2, honey: 1 }
      }
    ];
    baseState.inv.gen1 = 4;
    baseState.inv.gen42 = 3;
    baseState.prod.art1 = 2;
    baseState.prod.art99 = 1;
    baseState.plots[0] = { open: true, crop: "gen1", at: BASE_TIME - 5000, dur: 130000, wet: true };
    baseState.quests = [{ t: "harvest", k: "gen42", n: 3, p: 1, r: 9000 },
      { t: "deal", n: 5, p: 2, r: 500 }, { t: "earn", n: 10000, p: 100, r: 1000 }];

    // 1. Import legacy sparse-ID save
    const imp = g1.kf.api.importSaveCode(JSON.stringify(baseState));
    assert.equal(imp.ok, true);
    assert.equal(imp.migratedFrom, 1);
    assert.equal(imp.persisted, true);

    // 2. Trigger Lv 10 evolution
    g1.kf.api.addXp(25);
    const S = g1.kf.getState();
    assert.ok(S.gen.length > 2, "Evolution must append new generated crops");
    genCountAfterEvolve = S.gen.length;

    // Verify zero duplicate crop/product IDs and legacy references preserved
    const cropKeys = S.gen.map(x => x.k);
    const prodKeys = S.gen.map(x => x.pk);
    assert.equal(new Set(cropKeys).size, cropKeys.length, "Crop keys must be unique");
    assert.equal(new Set(prodKeys).size, prodKeys.length, "Product keys must be unique");
    assert.equal(S.inv.gen1, 4);
    assert.equal(S.inv.gen42, 3);
    assert.equal(S.prod.art1, 2);
    assert.equal(S.prod.art99, 1);
    assert.equal(S.plots[0].crop, "gen1");
    assert.equal(S.quests[0].k, "gen42");

    // 3. The internal addXp primitive does not save (same as the baseline).
    // Verify the old persisted state, then explicitly cross the save boundary.
    assert.equal(JSON.parse(storage.getItem("ciftlik-v1")).gen.length, 2);
    const saved = g1.kf.api.save();
    assert.equal(saved.ok, true);
    evolvedState = JSON.parse(JSON.stringify(S));
    assert.deepEqual(JSON.parse(storage.getItem("ciftlik-v1")), evolvedState);
    exportedCode = g1.kf.api.exportSaveCode();
    assert.deepEqual(JSON.parse(Buffer.from(exportedCode, "base64").toString("utf8")), evolvedState);
  } finally {
    g1.dispose();
  }

  // 4. Reload from persisted localStorage AND re-import exported code
  const g2 = loadGame({ startTime: BASE_TIME + 1000, storage, seed: 707 });
  try {
    assert.equal(g2.kf.getStorageStatus().storageBlocked, false, "Reloaded sparse+evolved save must pass validation");
    assert.equal(g2.kf.getState().gen.length, genCountAfterEvolve);
    assert.equal(g2.kf.getState().inv.gen1, 4);
    assert.equal(g2.kf.getState().plots[0].crop, "gen1");
    const reloaded = JSON.parse(JSON.stringify(g2.kf.getState()));
    assert.deepEqual(reloaded.gen, evolvedState.gen);
    assert.deepEqual(reloaded.inv, evolvedState.inv);
    assert.deepEqual(reloaded.prod, evolvedState.prod);
    assert.deepEqual(reloaded.quests, evolvedState.quests);
    assert.equal(g2.kf.getCatalogs().CROPS.gen1.sell, 4800);
    assert.equal(g2.kf.getCatalogs().PROD.art99.v, 18000);
    assert.deepEqual(JSON.parse(JSON.stringify(g2.kf.getCatalogs().RECIPES.find(r => r.k === "art99").need)), { gen42: 2, honey: 1 });
  } finally {
    g2.dispose();
  }

  // Independently import the exported code into a different fresh storage.
  const g3 = loadGame({ startTime: BASE_TIME + 1000, storage: createMemoryStorage(), seed: 707 });
  try {
    const reImp = g3.kf.api.importSaveCode(exportedCode);
    assert.equal(reImp.ok, true);
    assert.equal(reImp.persisted, true);
    const restored = JSON.parse(JSON.stringify(g3.kf.getState()));
    for (const k of ["gen", "inv", "prod", "plots", "gh", "quests", "xp", "coins", "stats"]) {
      assert.deepEqual(restored[k], evolvedState[k], k);
    }
  } finally {
    g3.dispose();
  }
});

test("9. Zero-revenue sales preserve legacy earn-quest evaluation", () => {
  const zero = makeFrozenState({ quests: [{ t: "earn", n: 1, p: 0, r: 100 }] });
  const unchanged = prog.advanceQuestAtIndex(zero, { questIndex: 0, type: "earn", key: null, amount: 0 });
  assert.equal(unchanged.ok, true);
  assert.equal(unchanged.data.completed, false);
  assert.equal(unchanged.changes.questPatch.patch.p, 0);
  assert.equal(prog.advanceQuestAtIndex(zero, { questIndex: 0, type: "earn", key: null, amount: -1 }).code, "INVALID_PROGRESS_AMOUNT");
  for (const type of ["market", "product", "farmer"]) {
    const g = loadGame({ startTime: BASE_TIME, seed: 707 });
    try {
      const state = JSON.parse(JSON.stringify(g.kf.getState()));
      state.gen = [{ k: "gen0", n: "Küçük Elma", e: "🍎", cost: 1, sell: 0.01, t: 8, lv: 1,
        pk: "art0", pn: "Küçük Reçel", pe: "🫙", pv: 0.01, need: { gen0: 2, milk: 1 } }];
      state.inv.gen0 = 1;
      state.prod.art0 = 1;
      state.quests = [{ t: "earn", n: 1, p: 1, r: 100 }];
      state.farmers = type === "farmer" ? [{ n: "Ayşe Teyze", e: "👩‍🌾", crop: "gen0", q: 1, pay: 0.01, dur: 150000, until: BASE_TIME + 100000 }] : [];
      const imported = g.kf.api.importSaveCode(JSON.stringify(state));
      assert.equal(imported.ok, true, imported.error);
      const before = g.kf.getState().coins;
      if (type === "market") g.kf.api.sellMarket("gen0");
      else if (type === "product") g.kf.api.sellProd("art0");
      else g.kf.api.sellTo(0);
      const current = g.kf.getState();
      assert.equal(current.coins, before + 100, type);
      assert.equal(current.quests[0].p, 0, type);
      assert.equal(current.stats.earned, state.stats.earned + 100, type);
    } finally { g.dispose(); }
  }
});

test("10. Prestige preserves exact legacy operation order for fractional balances", () => {
  for (const coins of [580.0000000000001, 580.1, 580.2, 580.3, 12500.12345]) {
    const state = makeFrozenState({ coins, plots: Array.from({ length: 16 }, () => ({ open: true })) });
    const result = prog.prestigeLandSet(state, { requireAllPlotsOpen: true });
    assert.equal(result.ok, true);
    assert.equal(result.changes.coins, coins + (1920 - 2500));
  }
});

test("11. Public daily reward action evolves and persists a sparse legacy save before reload", () => {
  const storage = createMemoryStorage();
  const g = loadGame({ startTime: BASE_TIME, storage, random: () => 0.01 });
  let persisted;
  try {
    const state = JSON.parse(JSON.stringify(g.kf.getState()));
    delete state.schemaVersion;
    state.xp = rules.levelThreshold(10) - 10;
    state.gen = [{ k: "gen1", n: "Eski Elma", e: "🍎", cost: 100, sell: 500, t: 80, lv: 9,
      pk: "art1", pn: "Eski Reçel", pe: "🫙", pv: 900, need: { gen1: 2, milk: 1 } }];
    state.inv.gen1 = 7;
    state.prod.art1 = 3;
    state.daily = { streak: 0, lastClaim: 0 };
    state.quests = [{ t: "earn", n: 1000, p: 1, r: 200 }, { t: "deal", n: 5, p: 1, r: 100 },
      { t: "harvest", k: "gen1", n: 5, p: 2, r: 100 }];
    assert.equal(g.kf.api.importSaveCode(JSON.stringify(state)).persisted, true);
    g.document.getElementById("btnGift").click();
    g.document.getElementById("btnClaimDaily").click();
    // Do not call save() from the test here: the real UI action must persist itself.
    persisted = JSON.parse(storage.getItem("ciftlik-v1"));
    assert.equal(persisted.daily.lastClaim, BASE_TIME);
    assert.equal(persisted.gen.length, 2);
    assert.equal(persisted.gen[1].k, "gen2");
    assert.equal(persisted.gen[1].pk, "art2");
    assert.equal(persisted.inv.gen1, 7);
    assert.equal(persisted.prod.art1, 3);
    assert.deepEqual(persisted, JSON.parse(JSON.stringify(g.kf.getState())));
  } finally { g.dispose(); }
  const reload = loadGame({ startTime: BASE_TIME, storage, random: () => 0.01 });
  try {
    assert.equal(reload.kf.getStorageStatus().storageBlocked, false);
    const restored = JSON.parse(JSON.stringify(reload.kf.getState()));
    for (const k of ["gen", "inv", "prod", "quests", "daily", "xp", "coins"]) assert.deepEqual(restored[k], persisted[k], k);
  } finally { reload.dispose(); }
});
