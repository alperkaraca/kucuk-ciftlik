import test from "node:test";
import assert from "node:assert/strict";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

function makeValidV1Save(overrides = {}) {
  const now = BASE_TIME;
  const plots = Array.from({ length: 16 }, (_, i) => ({
    open: i < 4,
    crop: null,
    at: 0,
    dur: 0,
    wet: false
  }));
  return {
    coins: 250,
    tool: "wheat",
    plots,
    gen: [],
    inv: { wheat: 3, carrot: 1 },
    farmers: [],
    next: now + 10000,
    xp: 60,
    hen: { own: true, eggs: 1, last: now },
    cow: { own: false, milk: 0, last: 0 },
    bee: { own: false, honey: 0, last: 0 },
    nextEv: now + 30000,
    up: {
      fert: 1, price: 0, call: 0, xp: 0, coop: 0, irrig: 0,
      barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 1
    },
    quests: [{ t: "deal", n: 2, p: 0, r: 110 }],
    set: 0,
    nextBulk: now + 60000,
    prod: { egg: 2, milk: 0, honey: 0, omelet: 0, butter: 0, cheese: 0, cake: 0, gozleme: 0, icecream: 0, honeycake: 0, parfait: 0, pie: 0 },
    season: 0,
    seasonUntil: now + 180000,
    stats: { harvested: 5, earned: 300, deals: 1, crows: 0, crafted: 0, maxSale: 100 },
    ach: { h1: now - 5000 },
    achTier: { lvl: 0, harv: 0, craft: 0, deal: 0, earn: 0, evo: 0 },
    daily: { streak: 2, lastClaim: now - 10000 },
    gh: { own: false, plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true })) },
    hot: ["wheat", "carrot"],
    toolFilter: "all",
    recFilter: "all",
    autoOn: true,
    guideDone: false,
    welcomed: true,
    lastAuto: now,
    sellMode: "all",
    tab: "market",
    muted: false,
    musicOn: true,
    theme: "auto",
    lastSeen: now,
    lastPass: now,
    ...overrides
  };
}

test("1. Fresh game initialization preserves baseline defaults and Turkish UI", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 101 });
  try {
    const S = g.kf.getState();
    const { CROPS, PROD, RECIPES } = g.kf.getCatalogs();
    assert.equal(S.schemaVersion, 2);
    assert.equal(S.coins, 20);
    assert.equal(S.tool, "wheat");
    assert.equal(S.plots.length, 16);
    assert.equal(S.plots.filter(p => p.open).length, 4);
    assert.equal(S.gen.length, 0);
    assert.equal(Object.keys(CROPS).length, 11);
    assert.equal(Object.keys(PROD).length, 12);
    assert.equal(RECIPES.length, 9);
    assert.equal(S.quests.length, 3);
    assert.equal(S.welcomed, false);
    assert.ok(g.document.getElementById("welcomeModal").classList.contains("on"));
    assert.equal(g.document.getElementById("lv").textContent, "Sv 1");
  } finally {
    g.dispose();
  }
});

test("2. Planting, watering, harvesting and selling crops", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 7 });
  try {
    const S = g.kf.getState();
    S.hot = [];
    // Plant wheat on plot 0
    g.kf.api.clickPlot(0);
    assert.equal(S.coins, 15);
    assert.equal(S.plots[0].crop, "wheat");
    assert.equal(S.plots[0].wet, false);
    const initialAt = S.plots[0].at;

    // Water plot 0
    S.tool = "water";
    g.kf.api.clickPlot(0);
    assert.equal(S.plots[0].wet, true);
    assert.ok(S.plots[0].at < initialAt, "Watering should accelerate growth by moving start timestamp back");

    // Advance past maturity and harvest
    g.advance(10_000);
    assert.equal(g.kf.api.pct(S.plots[0]), 1);
    g.kf.api.clickPlot(0);
    assert.equal(S.plots[0].crop, null);
    assert.ok(S.inv.wheat >= 1);
    assert.ok(S.stats.harvested >= 1);

    // Sell at market
    const qty = S.inv.wheat;
    const coinsBefore = S.coins;
    g.kf.api.sellMarket("wheat");
    assert.equal(S.inv.wheat, 0);
    assert.ok(S.coins > coinsBefore, `Selling ${qty} wheat should increase coins`);
    assert.ok(S.xp > 0);
  } finally {
    g.dispose();
  }
});

test("3. Bulk field actions: plant, water, harvest", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 11 });
  try {
    const S = g.kf.getState();
    S.coins = 50;
    S.tool = "wheat";
    g.document.getElementById("qPlant").click();
    assert.equal(S.plots.filter(p => p.crop === "wheat").length, 4);
    assert.equal(S.coins, 30);

    g.document.getElementById("qWater").click();
    assert.equal(S.plots.filter(p => p.crop && p.wet).length, 4);

    g.advance(10_000);
    g.kf.api.tick();
    g.kf.api.render();
    assert.equal(g.document.getElementById("qHarvest").disabled, false);
    g.document.getElementById("qHarvest").click();
    assert.equal(S.plots.filter(p => p.crop !== null).length, 0);
    assert.ok(S.inv.wheat >= 4);
  } finally {
    g.dispose();
  }
});

test("4. NPC farmer orders: spawn, fulfillment, and expiry", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 22 });
  try {
    const S = g.kf.getState();
    S.farmers = [];
    g.kf.api.spawnFarmer();
    assert.equal(S.farmers.length, 1);
    const order = S.farmers[0];
    S.inv[order.crop] = order.q;
    const beforeCoins = S.coins;
    g.kf.api.sellTo(0);
    assert.equal(S.farmers.length, 0);
    assert.equal(S.stats.deals, 1);
    assert.ok(S.coins > beforeCoins);

    // Expiry via tick()
    S.farmers.push({
      n: "Ayşe Teyze", e: "👩‍🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: g.now + 5000
    });
    g.advance(6000);
    S.next = g.now + 999999;
    S.nextBulk = g.now + 999999;
    g.kf.api.tick();
    assert.equal(S.farmers.length, 0, "Expired farmer orders must be removed on tick");
  } finally {
    g.dispose();
  }
});

test("5. Animal production and workshop crafting", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 33 });
  try {
    const S = g.kf.getState();
    S.coins = 2000;
    // Buy hen (150)
    g.document.getElementById("hen").click();
    assert.equal(S.hen.own, true);
    assert.equal(S.coins, 1850);

    // Advance 45s -> 2 eggs (20s per egg)
    g.advance(45_000);
    g.kf.api.tick();
    assert.equal(S.hen.eggs, 2);

    // Collect eggs
    g.document.getElementById("hen").click();
    assert.equal(S.hen.eggs, 0);
    assert.equal(S.prod.egg, 2);

    // Craft omelet (index 0: 2 eggs)
    g.kf.api.craft(0, 1);
    assert.equal(S.prod.egg, 0);
    assert.equal(S.prod.omelet, 1);
    assert.equal(S.stats.crafted, 1);
  } finally {
    g.dispose();
  }
});

test("6. Upgrades and automatic farming (Kâhya)", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 44 });
  try {
    const S = g.kf.getState();
    S.coins = 10_000;
    S.xp = g.kf.api.T(5); // unlock level 4 upgrades
    g.kf.api.buyUp("auto");
    g.kf.api.buyUp("auto");
    assert.equal(S.up.auto, 2);

    assert.deepEqual(Array.from(S.steward.fieldPlan), []);
    assert.equal(g.kf.api.updateStewardConfig({fieldPlan:[["wheat",2]]}).ok,true);

    // Plant ripe wheat on plot 0 & leave plot 1 empty
    S.tool = "wheat";
    S.plots[0] = { open: true, crop: "wheat", at: g.now - 20_000, dur: 8_000, wet: false };
    S.plots[1] = { open: true, crop: null, at: 0, dur: 0, wet: false };
    S.lastAuto = g.now - 5_000;
    S.next = g.now + 999999;
    S.nextBulk = g.now + 999999;

    g.kf.api.tick();
    assert.ok(S.inv.wheat >= 1, "Auto-harvester should collect ripe crop");
    assert.equal(S.plots[0].crop, "wheat", "Auto level 2+ should replant harvested plot");
    assert.equal(S.plots[1].crop, "wheat", "Auto level 2+ should plant empty assigned plot");
    assert.equal(S.plots[2].crop, null, "Manual plot stays empty");
  } finally {
    g.dispose();
  }
});

test("7. Save/export/import round trips and ciftlik-v1 backward compatibility", () => {
  const v1 = makeValidV1Save({ coins: 777, xp: 180 });
  assert.equal(v1.schemaVersion, undefined);
  const storage = createMemoryStorage({ "ciftlik-v1": JSON.stringify(v1) });
  const g = loadGame({ startTime: BASE_TIME, storage, seed: 55 });
  try {
    const S = g.kf.getState();
    assert.equal(S.schemaVersion, 2);
    assert.equal(S.coins, 777);
    assert.equal(S.xp, 180);

    const exported = g.kf.api.exportSaveCode();
    assert.ok(typeof exported === "string" && exported.length > 20);

    // Mutate state then re-import exported save
    S.coins = 1;
    const res = g.kf.api.importSaveCode(exported);
    assert.equal(res.ok, true);
    assert.equal(res.migratedFrom, 2);
    assert.equal(g.kf.getState().coins, 777);
  } finally {
    g.dispose();
  }
});

test("8. Save validation rejects malformed, unsafe, XSS, and invalid-ref imports while preserving state", () => {
  const initialSave = makeValidV1Save({ coins: 543 });
  const storage = createMemoryStorage({ "ciftlik-v1": JSON.stringify(initialSave) });
  const g = loadGame({ startTime: BASE_TIME, storage, seed: 66 });
  try {
    const persistedBefore = storage.getItem("ciftlik-v1");
    const badPayloads = [
      "not-valid-base64-or-json!!!",
      JSON.stringify({ coins: -50, plots: initialSave.plots }),
      JSON.stringify({ ...initialSave, schemaVersion: 99 }),
      JSON.stringify({ ...initialSave, plots: initialSave.plots.slice(0, 5) }),
      JSON.stringify({ ...initialSave, tool: "nonexistent_crop" }),
      JSON.stringify({ ...initialSave, inv: { nonexistent_crop: 5 } }),
      JSON.stringify({ ...initialSave, farmers: [{ n: "<img src=x onerror=alert(1)>", e: "👩‍🌾", crop: "wheat", q: 1, pay: 10, dur: 1000, until: BASE_TIME + 1000 }] }),
      JSON.stringify({
        ...initialSave,
        gen: [{
          k: "gen0", n: "<script>alert(1)</script>", e: "🍎", cost: 100, sell: 500, t: 100, lv: 10,
          pk: "art0", pn: "Bad", pe: "🫙", pv: 900, need: { gen0: 2 }
        }]
      }),
      JSON.stringify({
        ...initialSave,
        gen: [{
          k: "gen0", n: "Altın Elma", e: "🍎", cost: 100, sell: 500, t: 100, lv: 10,
          pk: "art0", pn: "Altın Elma Reçeli", pe: "🫙", pv: 900, need: { missing_ing: 2 }
        }]
      }),
      '{"__proto__":{"polluted":true},"plots":[]}'
    ];

    for (const payload of badPayloads) {
      const res = g.kf.api.importSaveCode(payload);
      assert.equal(res.ok, false, `Payload should have been rejected: ${payload.slice(0, 80)}`);
      assert.equal(g.kf.getState().coins, 543, "Live state must remain untouched after failed import");
      assert.equal(storage.getItem("ciftlik-v1"), persistedBefore, "Persisted save must remain untouched after failed import");
      assert.equal(Object.keys(g.kf.getCatalogs().CROPS).length, 11, "CROPS catalog must not be mutated on failed import");
    }
    assert.equal(({}).polluted, undefined);
  } finally {
    g.dispose();
  }
});

test("9. Corrupt localStorage on boot is preserved (not erased) and storage write failures are reported", () => {
  const corruptRaw = "{bad json";
  const storage = createMemoryStorage({ "ciftlik-v1": corruptRaw });
  const g = loadGame({ startTime: BASE_TIME, storage, seed: 77 });
  try {
    assert.equal(g.kf.getStorageStatus().storageBlocked, true);
    assert.equal(storage.getItem("ciftlik-v1"), corruptRaw, "Boot must not overwrite unreadable save");
    const saveRes = g.kf.api.save();
    assert.equal(saveRes.ok, false);
    assert.equal(saveRes.blocked, true);
    assert.equal(storage.getItem("ciftlik-v1"), corruptRaw);

    // Explicit write failure reporting on normal storage
    const failingStorage = createMemoryStorage({}, { failOnSet: true });
    const g2 = loadGame({ startTime: BASE_TIME, storage: failingStorage, seed: 78 });
    try {
      const res2 = g2.kf.api.save();
      assert.equal(res2.ok, false);
      assert.ok(g2.kf.getStorageStatus().lastSaveError);
      assert.match(g2.document.getElementById("msg").textContent, /başarısız|kaydedilemedi/i);
    } finally {
      g2.dispose();
    }
  } finally {
    g.dispose();
  }
});

test("10. Offline progression executes before boot save(), respects caps, and does not duplicate on reload", () => {
  const savedAt = BASE_TIME;
  const returnAt = BASE_TIME + 3 * 3600 * 1000; // 3 hours away (1080 ticks of 10s, under 8640 cap)
  const v1 = makeValidV1Save({
    coins: 100,
    xp: 0,
    up: { fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 1 },
    hen: { own: true, eggs: 0, last: savedAt },
    lastSeen: savedAt,
    lastPass: savedAt,
    seasonUntil: returnAt + 60_000,
    next: returnAt + 60_000,
    nextEv: returnAt + 60_000,
    nextBulk: returnAt + 60_000
  });
  const storage = createMemoryStorage({ "ciftlik-v1": JSON.stringify(v1) });

  // First load after 3 hours offline
  const g1 = loadGame({ startTime: returnAt, storage, seed: 88 });
  let coinsAfterOffline;
  try {
    const S1 = g1.kf.getState();
    assert.equal(S1.hen.eggs, 5, "Hen should cap at base animalCap (5)");
    assert.ok(S1.coins > 100, "Passive cooperative income must be awarded during offline catch-up");
    assert.ok(g1.document.getElementById("offlineModal").classList.contains("on"));
    coinsAfterOffline = S1.coins;
    const persisted = JSON.parse(storage.getItem("ciftlik-v1"));
    assert.equal(persisted.lastSeen, returnAt);
    assert.equal(persisted.lastPass, returnAt);
  } finally {
    g1.dispose();
  }

  // Immediate reload 2 seconds later must NOT duplicate offline rewards
  const g2 = loadGame({ startTime: returnAt + 2000, storage, seed: 88 });
  try {
    const S2 = g2.kf.getState();
    assert.equal(S2.coins, coinsAfterOffline, "Reloading must not duplicate offline passive income");
    assert.equal(S2.hen.eggs, 5);
    assert.equal(g2.document.getElementById("offlineModal").classList.contains("on"), false);
  } finally {
    g2.dispose();
  }

  // 48h away must respect the 8640-tick passive income cap (24h)
  const capSave = makeValidV1Save({
    coins: 0,
    xp: 0,
    ach: {},
    up: { fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 1 },
    lastSeen: savedAt,
    lastPass: savedAt,
    seasonUntil: savedAt + 48 * 3600 * 1000 + 60_000,
    next: savedAt + 48 * 3600 * 1000 + 60_000,
    nextEv: savedAt + 48 * 3600 * 1000 + 60_000,
    nextBulk: savedAt + 48 * 3600 * 1000 + 60_000
  });
  const capStorage = createMemoryStorage({ "ciftlik-v1": JSON.stringify(capSave) });
  const g3 = loadGame({ startTime: savedAt + 48 * 3600 * 1000, storage: capStorage, seed: 89 });
  try {
    const expectedTickGain = Math.round(8 * 1 * (1 + 1 / 3) * 1);
    assert.equal(g3.kf.getState().coins, expectedTickGain * 8640);
  } finally {
    g3.dispose();
  }
});

test("11. Daily rewards: claim, 24h cooldown, streak progression, and 48h expiry reset", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 99 });
  try {
    const S = g.kf.getState();
    assert.equal(g.kf.api.dailyStatus().ready, true);
    assert.equal(g.kf.api.dailyStatus().nextDay, 1);

    g.document.getElementById("btnClaimDaily").click();
    assert.equal(S.daily.streak, 1);
    assert.equal(g.kf.api.dailyStatus().ready, false);

    // 25 hours later -> Day 2 ready
    g.advance(25 * 3600 * 1000);
    assert.equal(g.kf.api.dailyStatus().ready, true);
    assert.equal(g.kf.api.dailyStatus().nextDay, 2);
    g.document.getElementById("btnClaimDaily").click();
    assert.equal(S.daily.streak, 2);

    // 50 hours later -> streak expired, resets to Day 1
    g.advance(50 * 3600 * 1000);
    assert.equal(g.kf.api.dailyStatus().nextDay, 1);
    g.document.getElementById("btnClaimDaily").click();
    assert.equal(S.daily.streak, 1);
  } finally {
    g.dispose();
  }
});

test("12. Generated crops/recipes lifecycle: evolve, cross-save import isolation, and clean full reset", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 123 });
  try {
    const S = g.kf.getState();
    const added = g.kf.api.evolve(10);
    assert.ok(added.length >= 1 && added.length <= 3);
    assert.equal(S.gen.length, added.length);

    const { CROPS, PROD, RECIPES, BASE_CROPS, BASE_PROD, BASE_RECIPES } = g.kf.getCatalogs();
    assert.equal(Object.keys(CROPS).length, Object.keys(BASE_CROPS).length + S.gen.length);
    assert.equal(Object.keys(PROD).length, Object.keys(BASE_PROD).length + S.gen.length);
    assert.equal(RECIPES.length, BASE_RECIPES.length + S.gen.length);

    // Import a clean save with NO generated crops -> previous gen*/art* must be purged
    const cleanSave = makeValidV1Save({ gen: [] });
    const impRes = g.kf.api.importSaveCode(JSON.stringify(cleanSave));
    assert.equal(impRes.ok, true);
    assert.equal(Object.keys(CROPS).length, Object.keys(BASE_CROPS).length);
    assert.equal(Object.keys(PROD).length, Object.keys(BASE_PROD).length);
    assert.equal(RECIPES.length, BASE_RECIPES.length);

    // Evolve again then perform full reset -> no orphaned recipes or stale PROD/CROPS
    g.kf.api.evolve(10);
    assert.ok(g.kf.getState().gen.length > 0);
    g.kf.api.performFullReset();
    assert.equal(g.kf.getState().gen.length, 0);
    assert.equal(Object.keys(CROPS).length, Object.keys(BASE_CROPS).length);
    assert.equal(Object.keys(PROD).length, Object.keys(BASE_PROD).length);
    assert.equal(RECIPES.length, BASE_RECIPES.length);
    assert.doesNotThrow(() => g.kf.api.render(), "Rendering after reset must not fail on orphaned recipes");
  } finally {
    g.dispose();
  }
});

test("13. Prestige land upgrade (set 0 -> set 1)", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 144 });
  try {
    const S = g.kf.getState();
    S.plots.forEach(p => { p.open = true; });
    S.coins = 5000;
    // Two clicks required (arm + confirm)
    g.kf.api.landClick();
    assert.equal(S.set, 0);
    g.kf.api.landClick();
    assert.equal(S.set, 1);
    assert.equal(S.plots.length, 20);
    assert.equal(S.plots.filter(p => p.open).length, 5);
  } finally {
    g.dispose();
  }
});

test("14. Save validation rejects literal control characters (NUL, U+001F, U+007F) while preserving state", () => {
  const initialSave = makeValidV1Save({ coins: 612 });
  const storage = createMemoryStorage({ "ciftlik-v1": JSON.stringify(initialSave) });
  const g = loadGame({ startTime: BASE_TIME, storage, seed: 155 });
  try {
    const persistedBefore = storage.getItem("ciftlik-v1");
    const controlPayloads = [
      JSON.stringify({
        ...initialSave,
        farmers: [{ n: "Ayşe\x00Teyze", e: "👩‍🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: BASE_TIME + 60000 }]
      }),
      JSON.stringify({
        ...initialSave,
        farmers: [{ n: "Hasan\x1fUsta", e: "👨‍🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: BASE_TIME + 60000 }]
      }),
      JSON.stringify({
        ...initialSave,
        farmers: [{ n: "Zeynep\x7f", e: "🧑‍🌾", crop: "wheat", q: 1, pay: 15, dur: 120000, until: BASE_TIME + 60000 }]
      }),
      JSON.stringify({
        ...initialSave,
        gen: [{
          k: "gen0", n: "Altın\x00Elma", e: "🍎", cost: 1000, sell: 5000, t: 130, lv: 10,
          pk: "art0", pn: "Altın Elma Reçeli", pe: "🫙", pv: 16000, need: { gen0: 2, milk: 1 }
        }]
      }),
      JSON.stringify({
        ...initialSave,
        gen: [{
          k: "gen0", n: "Altın Elma", e: "🍎", cost: 1000, sell: 5000, t: 130, lv: 10,
          pk: "art0", pn: "Altın\x1fReçeli", pe: "🫙", pv: 16000, need: { gen0: 2, milk: 1 }
        }]
      })
    ];

    for (const payload of controlPayloads) {
      const res = g.kf.api.importSaveCode(payload);
      assert.equal(res.ok, false, "Payload containing control characters must be rejected");
      assert.equal(g.kf.getState().coins, 612);
      assert.equal(storage.getItem("ciftlik-v1"), persistedBefore);
      assert.equal(Object.keys(g.kf.getCatalogs().CROPS).length, 11);
    }
  } finally {
    g.dispose();
  }
});

test("15. Valid legacy ciftlik-v1 save with generated crops, workshop recipes, and prestige reloads cleanly", () => {
  const genCrop = {
    k: "gen0",
    n: "Altın Elma",
    e: "🍎",
    cost: 1200,
    sell: 5200,
    t: 140,
    lv: 10,
    pk: "art0",
    pn: "Altın Elma Reçeli",
    pe: "🫙",
    pv: 16142,
    need: { gen0: 2, milk: 1 }
  };
  const prestigePlots = Array.from({ length: 20 }, (_, i) => ({
    open: i < 5,
    crop: i === 0 ? "gen0" : null,
    at: i === 0 ? BASE_TIME - 50_000 : 0,
    dur: i === 0 ? 140_000 : 0,
    wet: i === 0
  }));
  const legacyRich = makeValidV1Save({
    coins: 4200,
    xp: 250000,
    set: 1,
    tool: "gen0",
    plots: prestigePlots,
    gen: [genCrop],
    inv: { wheat: 4, gen0: 2 },
    prod: { egg: 0, milk: 1, honey: 0, omelet: 0, butter: 0, cheese: 0, cake: 0, gozleme: 0, icecream: 0, honeycake: 0, parfait: 0, pie: 0, art0: 1 },
    farmers: [{ n: "Hasan Usta", e: "👨‍🌾", crop: "art0", q: 1, pay: 24000, dur: 180000, until: BASE_TIME + 120000 }],
    quests: [{ t: "harvest", k: "gen0", n: 3, p: 1, r: 9000 }],
    hot: ["gen0", "wheat"],
    lastSeen: BASE_TIME,
    lastPass: BASE_TIME
  });
  delete legacyRich.schemaVersion;

  const storage = createMemoryStorage({ "ciftlik-v1": JSON.stringify(legacyRich) });
  const g1 = loadGame({ startTime: BASE_TIME, storage, seed: 166 });
  let exported;
  try {
    const S = g1.kf.getState();
    const { CROPS, PROD, RECIPES, toolList } = g1.kf.getCatalogs();
    assert.equal(S.schemaVersion, 2);
    assert.equal(S.set, 1);
    assert.equal(S.plots.length, 20);
    assert.equal(S.plots[0].crop, "gen0");
    assert.equal(S.tool, "gen0");
    assert.equal(CROPS.gen0.n, "Altın Elma");
    assert.equal(PROD.art0.n, "Altın Elma Reçeli");
    assert.ok(toolList.includes("gen0"));

    const genRecipeIdx = RECIPES.findIndex(r => r.k === "art0");
    assert.ok(genRecipeIdx >= 0, "Generated artisan recipe must be reconstructed");

    // Craft generated recipe using gen0 + milk
    g1.kf.api.craft(genRecipeIdx, 1);
    assert.equal(S.inv.gen0, 0);
    assert.equal(S.prod.milk, 0);
    assert.equal(S.prod.art0, 2);

    exported = g1.kf.api.exportSaveCode();
  } finally {
    g1.dispose();
  }

  // Reload from persisted storage and verify state + catalogs survive round trip
  const g2 = loadGame({ startTime: BASE_TIME + 1000, storage, seed: 166 });
  try {
    const S2 = g2.kf.getState();
    const { CROPS, PROD, RECIPES } = g2.kf.getCatalogs();
    assert.equal(S2.schemaVersion, 2);
    assert.equal(S2.set, 1);
    assert.equal(S2.plots.length, 20);
    assert.equal(S2.prod.art0, 2);
    assert.equal(CROPS.gen0.n, "Altın Elma");
    assert.equal(PROD.art0.n, "Altın Elma Reçeli");
    assert.ok(RECIPES.some(r => r.k === "art0"));

    // Also verify explicit re-import of exported code
    const res = g2.kf.api.importSaveCode(exported);
    assert.equal(res.ok, true);
    assert.equal(g2.kf.getState().prod.art0, 2);
  } finally {
    g2.dispose();
  }
});
