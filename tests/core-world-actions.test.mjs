import test from "node:test";
import assert from "node:assert/strict";
import * as world from "../src/core/world-actions.mjs";
import * as rules from "../src/core/rules.mjs";
import { loadGame, createMemoryStorage, onFarmWrite } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

const SEASONS = Object.freeze([
  Object.freeze({ k: "spring", n: "İlkbahar" }),
  Object.freeze({ k: "summer", n: "Yaz" }),
  Object.freeze({ k: "autumn", n: "Sonbahar" }),
  Object.freeze({ k: "winter", n: "Kış" })
]);

const CROPS = Object.freeze({
  wheat: Object.freeze({ n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 }),
  carrot: Object.freeze({ n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 20 }),
  pumpkin: Object.freeze({ n: "Balkabağı", e: "🎃", cost: 40, sell: 110, t: 50, sea: "autumn" }),
  strawberry: Object.freeze({ n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" })
});

const CATALOGS = deepFreeze({ crops: CROPS, seasons: SEASONS });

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
    ach: {},
    achTier: { lvl: 0, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0 },
    season: 0,
    seasonUntil: BASE_TIME + world.SEASON_DURATION_MS,
    hot: ["wheat", "carrot"],
    nextEv: BASE_TIME + 30_000,
    ev: null,
    crow: null,
    lastSeen: BASE_TIME,
    lastPass: BASE_TIME,
    plots: Array.from({ length: 16 }, (_, i) => ({
      open: i < 4,
      crop: null,
      at: 0,
      dur: 0,
      wet: false
    })),
    hen: { own: false, eggs: 0, last: 0 },
    cow: { own: false, milk: 0, last: 0 },
    bee: { own: false, honey: 0, last: 0 },
    stats: { harvested: 0, earned: 0, deals: 0, crows: 0, crafted: 0, maxSale: 0 },
    up: {
      fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
      barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 0
    }
  };
  return deepFreeze({ ...base, ...overrides });
}

test("1. Season transitions, delayed single-season advance, rollHotCrops RNG order, and immutability", () => {
  const state = makeFrozenState({ season: 0, seasonUntil: BASE_TIME + 180_000, xp: 0 });
  let draws = 0;
  const rngSpy = () => { draws++; return 0.0; };

  // 1ms before boundary -> unchanged, 0 RNG draws
  const before = world.advanceSeasonIfDue(state, CATALOGS, { nowMs: BASE_TIME + 179_999, rng: rngSpy });
  assert.equal(before.ok, true);
  assert.equal(before.code, "SEASON_UNCHANGED");
  assert.equal(before.changes, null);
  assert.equal(draws, 0);

  // Delayed by 10 full seasons -> advances only ONE season (0 -> 1), seasonUntil = now + 180_000
  const delayedNow = BASE_TIME + 10 * 180_000;
  const seq = [0.7, 0.0]; // Lv 1 unlocked: [wheat, carrot, pumpkin] -> pick[0]=pumpkin, remaining [wheat, carrot] -> pick[1]=wheat
  let seqIdx = 0;
  const adv = world.advanceSeasonIfDue(state, CATALOGS, { nowMs: delayedNow, rng: () => seq[seqIdx++] });
  assert.equal(adv.ok, true);
  assert.equal(adv.code, "SEASON_ADVANCED");
  assert.equal(seqIdx, 2, "rollHotCrops must consume exactly 2 RNG draws when >=2 crops unlocked");
  assert.equal(adv.changes.season, 1);
  assert.equal(adv.changes.seasonUntil, delayedNow + 180_000);
  assert.deepEqual(adv.changes.hot, ["pumpkin", "wheat"]);

  // Wrap-around season 3 -> 0
  const winter = makeFrozenState({ season: 3, seasonUntil: BASE_TIME });
  const wrap = world.advanceSeasonIfDue(winter, CATALOGS, { nowMs: BASE_TIME, rng: () => 0.0 });
  assert.equal(wrap.changes.season, 0);
  assert.equal(wrap.data.seasonKey, "spring");
});

test("2. World events: rain, fair, butterfly, mole, crow, blocked/unspawnable scenarios, and exact RNG counts", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({ open: i < 4, crop: null, at: 0, dur: 0, wet: false }));
  plots[0] = { open: true, crop: "wheat", at: BASE_TIME - 2000, dur: 10_000, wet: false };
  plots[1] = { open: true, crop: "carrot", at: BASE_TIME - 5000, dur: 20_000, wet: true };
  const s = makeFrozenState({ nextEv: BASE_TIME, plots });

  // Rain (r < 0.28): 2 RNG draws (delay + type), waters only dry planted plot 0
  let draws = 0;
  const rainSeq = [0.5, 0.1];
  const rain = world.spawnWorldEventIfDue(s, { nowMs: BASE_TIME, rng: () => rainSeq[draws++] });
  assert.equal(rain.ok, true);
  assert.equal(rain.code, "EVENT_SPAWNED");
  assert.equal(draws, 2);
  assert.equal(rain.changes.nextEv, BASE_TIME + 60_000);
  assert.deepEqual(rain.changes.ev, { k: "rain", until: BASE_TIME + 15_000 });
  assert.equal(rain.changes.plotPatches.length, 1);
  assert.equal(rain.changes.plotPatches[0].index, 0);
  // left = 10000 - 2000 = 8000; nextAt = (BASE_TIME - 2000) - 8000 * 0.3 = BASE_TIME - 4400
  assert.equal(rain.changes.plotPatches[0].patch.at, BASE_TIME - 4400);
  assert.equal(rain.changes.plotPatches[0].patch.wet, true);

  // Fair (0.28 <= r < 0.52): 2 RNG draws
  draws = 0;
  const fairSeq = [0.25, 0.4];
  const fair = world.spawnWorldEventIfDue(s, { nowMs: BASE_TIME, rng: () => fairSeq[draws++] });
  assert.equal(fair.data.eventKind, "fair");
  assert.equal(draws, 2);
  assert.deepEqual(fair.changes.ev, { k: "fair", until: BASE_TIME + 30_000 });

  // Butterfly (0.52 <= r < 0.70): 3 RNG draws
  draws = 0;
  const bfSeq = [0.0, 0.6, 0.75]; // openIdx=[0,1,2,3], floor(0.75*4)=3
  const bf = world.spawnWorldEventIfDue(s, { nowMs: BASE_TIME, rng: () => bfSeq[draws++] });
  assert.equal(bf.data.eventKind, "butterfly");
  assert.equal(draws, 3);
  assert.deepEqual(bf.changes.crow, { i: 3, until: BASE_TIME + 10_000, kind: "butterfly" });

  // Mole (0.70 <= r < 0.85): 3 RNG draws
  draws = 0;
  const moleSeq = [0.0, 0.8, 0.5]; // floor(0.5*4)=2
  const mole = world.spawnWorldEventIfDue(s, { nowMs: BASE_TIME, rng: () => moleSeq[draws++] });
  assert.equal(mole.data.eventKind, "mole");
  assert.equal(draws, 3);
  assert.deepEqual(mole.changes.crow, { i: 2, until: BASE_TIME + 9_000, kind: "mole" });

  // Crow (r >= 0.85, growIdx=[0,1]): 3 RNG draws
  draws = 0;
  const crowSeq = [0.0, 0.95, 0.6]; // floor(0.6*2)=1
  const crow = world.spawnWorldEventIfDue(s, { nowMs: BASE_TIME, rng: () => crowSeq[draws++] });
  assert.equal(crow.data.eventKind, "crow");
  assert.equal(draws, 3);
  assert.deepEqual(crow.changes.crow, { i: 1, until: BASE_TIME + 9_000, kind: "crow" });

  // Unspawnable crow (r >= 0.85, no growing crops): still consumes 2 RNG draws (delay + type), schedules nextEv
  draws = 0;
  const noGrow = makeFrozenState({ nextEv: BASE_TIME });
  const noneSeq = [0.5, 0.95];
  const unspawned = world.spawnWorldEventIfDue(noGrow, { nowMs: BASE_TIME, rng: () => noneSeq[draws++] });
  assert.equal(unspawned.code, "EVENT_NO_ELIGIBLE_TARGET");
  assert.equal(unspawned.data.spawned, false);
  assert.equal(draws, 2);
  assert.equal(unspawned.changes.nextEv, BASE_TIME + 60_000);

  // Active event blocks new spawn: consumes ONLY 1 RNG draw (delay for nextEv)
  draws = 0;
  const activeEv = makeFrozenState({ nextEv: BASE_TIME, ev: { k: "fair", until: BASE_TIME + 5000 } });
  const blocked = world.spawnWorldEventIfDue(activeEv, { nowMs: BASE_TIME, rng: () => { draws++; return 0.1; } });
  assert.equal(blocked.code, "EVENT_BLOCKED_BY_ACTIVE");
  assert.equal(blocked.data.spawned, false);
  assert.equal(draws, 1);
  assert.equal(blocked.changes.nextEv, BASE_TIME + 44_000);
});

test("3. Crow expiry eats planted crop; butterfly/mole expiry leaves plot intact; event expiry clears ev", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({ open: i < 4, crop: i === 0 ? "wheat" : null, at: BASE_TIME, dur: 8000, wet: true }));

  const sCrow = makeFrozenState({ plots, crow: { i: 0, until: BASE_TIME, kind: "crow" } });
  const resCrow = world.resolveExpiredCrow(sCrow, { nowMs: BASE_TIME });
  assert.equal(resCrow.code, "CROW_EXPIRED");
  assert.equal(resCrow.data.ateCrop, true);
  assert.equal(resCrow.changes.clearCrow, true);
  assert.deepEqual(resCrow.changes.plot, { index: 0, patch: { crop: null, wet: false } });

  const sBf = makeFrozenState({ plots, crow: { i: 0, until: BASE_TIME, kind: "butterfly" } });
  const resBf = world.resolveExpiredCrow(sBf, { nowMs: BASE_TIME });
  assert.equal(resBf.code, "CROW_EXPIRED");
  assert.equal(resBf.data.ateCrop, false);
  assert.equal(resBf.changes.plot, undefined);

  const sEv = makeFrozenState({ ev: { k: "rain", until: BASE_TIME } });
  const resEv = world.resolveExpiredEvent(sEv, { nowMs: BASE_TIME });
  assert.equal(resEv.code, "EVENT_EXPIRED");
  assert.equal(resEv.changes.clearEv, true);
});

test("4. Animal production: intervals (20s/30s/35s), care upgrade, cap, and online vs offline full-cap timestamp diff", () => {
  // care=2 -> careMult = 0.76 -> hen=15200ms, cow=22800ms, bee=26600ms; coop=1 -> cap=8
  const baseUp = { fert: 0, price: 0, call: 0, xp: 0, coop: 1, irrig: 0, barn: 0, auto: 0, stand: 0, care: 2, craft: 0, luck: 0, fund: 0 };
  const s = makeFrozenState({
    up: baseUp,
    lastSeen: BASE_TIME,
    hen: { own: true, eggs: 8, last: BASE_TIME - 100_000 }, // already at cap (8)
    cow: { own: true, milk: 1, last: BASE_TIME },
    bee: { own: true, honey: 0, last: BASE_TIME }
  });

  const nowMs = BASE_TIME + 55_000;
  // Online: hen is at cap -> resets hen.last = nowMs! cow adds floor(55000/22800)=2 (last=BASE_TIME+45600); bee adds floor(55000/26600)=2 (last=BASE_TIME+53200)
  const online = world.produceAnimalsOnline(s, { nowMs });
  assert.equal(online.code, "ANIMALS_UPDATED");
  assert.deepEqual(online.changes.animalUpdates.hen, { last: nowMs });
  assert.deepEqual(online.changes.animalUpdates.cow, { milk: 3, last: BASE_TIME + 45_600 });
  assert.deepEqual(online.changes.animalUpdates.bee, { honey: 2, last: BASE_TIME + 53_200 });

  // Offline: hen is at cap -> hen is NOT in animalUpdates (last untouched!)
  const offline = world.processOfflineProgress(s, { nowMs });
  assert.equal(offline.code, "OFFLINE_PROCESSED");
  assert.equal(offline.changes.animalUpdates.hen, undefined, "Offline must preserve untouched last when already at cap");
  assert.deepEqual(offline.changes.animalUpdates.cow, { milk: 3, last: BASE_TIME + 45_600 });
  assert.deepEqual(offline.changes.animalUpdates.bee, { honey: 2, last: BASE_TIME + 53_200 });
});

test("5. Passive cooperative income: 10s threshold, online 360-tick cap, and offline 8640-tick cap", () => {
  const s = makeFrozenState({
    coins: 50,
    xp: 0,
    lastSeen: BASE_TIME,
    lastPass: BASE_TIME,
    up: { fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 2 }
  });
  // Per-tick gain: Math.round(8 * 2 * (1 + 1/3) * 1) = Math.round(21.3333...) = 21
  assert.equal(world.collectOnlinePassiveIncome(s, { nowMs: BASE_TIME + 9_999 }).code, "NO_PASSIVE_INCOME");

  const online10s = world.collectOnlinePassiveIncome(s, { nowMs: BASE_TIME + 10_000 });
  assert.equal(online10s.code, "PASSIVE_INCOME_COLLECTED");
  assert.equal(online10s.data.ticks, 1);
  assert.equal(online10s.data.gain, 21);
  assert.equal(online10s.changes.coins, 71);

  // 10 hours elapsed -> online capped at 360 ticks
  const onlineCap = world.collectOnlinePassiveIncome(s, { nowMs: BASE_TIME + 10 * 3600_000 });
  assert.equal(onlineCap.data.ticks, 360);
  assert.equal(onlineCap.data.gain, 21 * 360);

  // 48 hours elapsed -> offline capped at 8640 ticks
  const offlineCap = world.processOfflineProgress(s, { nowMs: BASE_TIME + 48 * 3600_000 });
  assert.equal(offlineCap.data.passiveTicks, 8640);
  assert.equal(offlineCap.data.passiveGain, 21 * 8640);
});

test("6. Offline progression: 30s threshold, ready crops counted without auto-harvest, reload non-duplication, and storage errors", () => {
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 4,
    crop: i < 2 ? "wheat" : null,
    at: i < 2 ? BASE_TIME - 10_000 : 0,
    dur: i < 2 ? 8_000 : 0,
    wet: false
  }));
  const s = makeFrozenState({ plots, lastSeen: BASE_TIME });

  // 29.999s away -> below threshold
  const under = world.processOfflineProgress(s, { nowMs: BASE_TIME + 29_999 });
  assert.equal(under.code, "OFFLINE_BELOW_THRESHOLD");
  assert.equal(under.data.applied, false);

  // 60s away -> readyCrops = 2, plots NOT cleared (no offline auto-harvest)
  const over = world.processOfflineProgress(s, { nowMs: BASE_TIME + 60_000 });
  assert.equal(over.code, "OFFLINE_PROCESSED");
  assert.equal(over.data.readyCrops, 2);
  assert.equal(over.changes.plots, undefined);
  assert.equal(over.changes.plotPatches, undefined);

  // Live app reload + storage failure reporting
  const failingStorage = createMemoryStorage({}, { failOnSet: true });
  const g = loadGame({ startTime: BASE_TIME, storage: failingStorage, seed: 501 });
  try {
    assert.equal(g.kf.worldActions.processOfflineProgress, world.processOfflineProgress);
    const S = g.kf.getState();
    S.lastSeen = BASE_TIME - 120_000;
    S.lastPass = BASE_TIME - 120_000;
    S.up.fund = 1;
    const res = g.kf.api.processOffline();
    assert.equal(res.applied, true);
    assert.ok(g.kf.getStorageStatus().lastSaveError, "Storage write failure during offline save must be reported");
  } finally {
    g.dispose();
  }
});

test("7. Live app: multiple world events in a single tick (season + animals + crow expiry + event expiry + spawn + passive) and exact save sequence", () => {
  const saveLog = [];
  const baseStorage = createMemoryStorage();
  const instrumentedStorage = {
    getItem: k => baseStorage.getItem(k),
    removeItem: k => baseStorage.removeItem(k),
    clear: () => baseStorage.clear(),
    setItem: (k, v) => baseStorage.setItem(k, v)
  };
  onFarmWrite(instrumentedStorage, text => saveLog.push(JSON.parse(text)));

  const g = loadGame({ startTime: BASE_TIME, storage: instrumentedStorage, random: () => 0.1 });
  try {
    const S = g.kf.getState();
    S.season = 0;
    S.seasonUntil = BASE_TIME + 1000;
    S.hen = { own: true, eggs: 0, last: BASE_TIME };
    S.plots[0] = { open: true, crop: "wheat", at: BASE_TIME, dur: 20_000, wet: false };
    S.plots[1] = { open: true, crop: "carrot", at: BASE_TIME, dur: 20_000, wet: false };
    S.crow = { i: 0, until: BASE_TIME + 5000, kind: "crow" };
    S.ev = { k: "fair", until: BASE_TIME + 5000 };
    S.nextEv = BASE_TIME + 5000;
    S.up.fund = 1;
    S.lastPass = BASE_TIME;
    S.next = BASE_TIME + 999_999;
    S.nextBulk = BASE_TIME + 999_999;
    saveLog.length = 0;

    g.advance(25_000);
    g.kf.api.tick();

    // 1. Season advanced 0 -> 1
    assert.equal(S.season, 1);
    // 2. Hen produced 1 egg (25s / 20s)
    assert.equal(S.hen.eggs, 1);
    // 3. Crow expired & ate plot 0
    assert.equal(S.plots[0].crop, null);
    // 4. Fair expired, then Rain spawned (r=0.1 < 0.28) and watered plot 1
    assert.equal(S.ev.k, "rain");
    assert.equal(S.plots[1].wet, true);
    // 5. Passive income collected (2 ticks of 10s)
    assert.ok(S.coins > 20);
    // 6. Exact 3 intermediate saves inside tickEvents: season change, crow expiry (before ev cleared), event spawn
    assert.equal(saveLog.length, 3);
    assert.equal(saveLog[0].season, 1);
    assert.equal(saveLog[1].crow, null);
    assert.equal(saveLog[1].ev.k, "fair", "Crow expiry intermediate save occurs before ev expiry");
    assert.equal(saveLog[2].ev.k, "rain");
  } finally {
    g.dispose();
  }
});
