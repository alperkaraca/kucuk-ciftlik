import test from "node:test";
import assert from "node:assert/strict";
import * as saveState from "../src/core/save-state.mjs";
import * as storageAdapter from "../src/adapters/storage-adapter.mjs";
import * as rules from "../src/core/rules.mjs";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;

const RAW_CROPS = {
  wheat: { n: "Buğday", e: "🌾", cost: 5, sell: 12, t: 8 },
  carrot: { n: "Havuç", e: "🥕", cost: 12, sell: 30, t: 20 },
  pumpkin: { n: "Balkabağı", e: "🎃", cost: 40, sell: 110, t: 50, sea: "autumn" },
  strawberry: { n: "Çilek", e: "🍓", cost: 25, sell: 65, t: 30, lv: 2, sea: "summer" }
};

const RAW_PROD = {
  egg: { n: "Yumurta", e: "🥚", v: 8 },
  milk: { n: "Süt", e: "🥛", v: 14 },
  honey: { n: "Bal", e: "🍯", v: 22 },
  omelet: { n: "Omlet", e: "🍳", v: 34 },
  cake: { n: "Pasta", e: "🍰", v: 130 }
};

const RAW_RECIPES = [
  { k: "omelet", need: { egg: 2 } },
  { k: "cake", need: { egg: 2, milk: 1, wheat: 2 } }
];

const UP = Object.freeze({
  fert: Object.freeze({ max: 5, base: 200 }),
  price: Object.freeze({ max: 5, base: 300 }),
  call: Object.freeze({ max: 2, base: 400 }),
  xp: Object.freeze({ max: 5, base: 250 }),
  coop: Object.freeze({ max: 5, base: 350, lv: 2 }),
  irrig: Object.freeze({ max: 3, base: 500, lv: 3 }),
  barn: Object.freeze({ max: 4, base: 700, lv: 4 }),
  auto: Object.freeze({ max: 3, base: 1000, lv: 4 }),
  stand: Object.freeze({ max: 3, base: 900, lv: 5 }),
  care: Object.freeze({ max: 4, base: 1200, lv: 6 }),
  craft: Object.freeze({ max: 4, base: 1800, lv: 7 }),
  luck: Object.freeze({ max: 4, base: 2500, lv: 8 }),
  fund: Object.freeze({ max: 5, base: 4000, lv: 9 })
});

const BASE_CATALOGS = saveState.freezeBaseCatalogs({
  crops: RAW_CROPS,
  products: RAW_PROD,
  recipes: RAW_RECIPES
});

const PERSIST_CATALOGS = Object.freeze({
  baseCrops: BASE_CATALOGS.baseCrops,
  baseProd: BASE_CATALOGS.baseProd,
  baseRecipes: BASE_CATALOGS.baseRecipes,
  upgrades: UP,
  validAchIds: new Set(["h1", "h50", "c5", "cr10", "d20", "ani", "rich", "set1"]),
  validTrackKeys: new Set(["lvl", "harv", "craft", "deal", "earn", "evo"]),
  plotCount: 16,
  startOpen: 4,
  seasonDurationMs: 180_000
});

function deepFreeze(obj) {
  if (obj === null || typeof obj !== "object" || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) deepFreeze(obj[key]);
  return obj;
}

function makeMinimalV1Plots(count = 16, openCount = 4) {
  return Array.from({ length: count }, (_, i) => ({
    open: i < openCount,
    crop: null,
    at: 0,
    dur: 0,
    wet: false
  }));
}

test("1. Pure defaultState creation, exact keys, independent object allocation, and base catalog immutability", () => {
  const s1 = saveState.createDefaultState(PERSIST_CATALOGS, { nowMs: BASE_TIME });
  const s2 = saveState.createDefaultState(PERSIST_CATALOGS, { nowMs: BASE_TIME + 500 });

  assert.equal(s1.schemaVersion, 2);
  assert.equal(s1.coins, 20);
  assert.equal(s1.tool, "wheat");
  assert.equal(s1.plots.length, 16);
  assert.equal(s1.plots.filter(p => p.open).length, 4);
  assert.equal(s1.nextEv, BASE_TIME + 30_000);
  assert.equal(s1.nextBulk, BASE_TIME + 60_000);
  assert.equal(s1.seasonUntil, BASE_TIME + 180_000);
  assert.equal(s1.lastSeen, BASE_TIME);
  assert.equal(s1.lastPass, BASE_TIME);
  assert.equal(s1.lastAuto, BASE_TIME);
  assert.equal(s1.welcomed, false);

  // Independent instances: mutating s1 must not affect s2 or BASE_CATALOGS
  s1.plots[0].crop = "wheat";
  s1.inv.wheat = 99;
  s1.up.fert = 3;
  assert.equal(s2.plots[0].crop, null);
  assert.equal(s2.inv.wheat, 0);
  assert.equal(s2.up.fert, 0);
  assert.ok(Object.isFrozen(BASE_CATALOGS.baseCrops.wheat));
  assert.ok(Object.isFrozen(BASE_CATALOGS.baseRecipes[0].need));
});

test("2. v1 (omitted & explicit) and v2 save migration, missing-field defaults, and lazy clock reads", () => {
  let clockReads = 0;
  const getNowMs = () => { clockReads++; return BASE_TIME; };

  // Early rejection (invalid schemaVersion) must NOT call getNowMs
  const badVer = saveState.validateAndMigrateSave({ schemaVersion: 3, plots: makeMinimalV1Plots() }, PERSIST_CATALOGS, { getNowMs });
  assert.equal(badVer.ok, false);
  assert.equal(badVer.error, "Desteklenmeyen kayıt sürümü.");
  assert.equal(clockReads, 0, "Early validation rejection must not invoke clock");

  // Legacy unversioned v1 save with missing optional fields + xp > 0 -> welcomed defaults to true
  const minimalV1 = deepFreeze({
    plots: makeMinimalV1Plots(),
    xp: 75,
    inv: { wheat: 4 }
  });
  const resV1 = saveState.validateAndMigrateSave(minimalV1, PERSIST_CATALOGS, { getNowMs });
  assert.equal(resV1.ok, true);
  assert.equal(resV1.migratedFrom, 1);
  assert.equal(clockReads, 1);
  assert.equal(resV1.state.schemaVersion, 2);
  assert.equal(resV1.state.coins, 20);
  assert.equal(resV1.state.inv.wheat, 4);
  assert.equal(resV1.state.inv.carrot, 0);
  assert.equal(resV1.state.welcomed, true, "Legacy save with xp > 0 defaults welcomed to true");
  assert.equal(resV1.state.tab, "market");
  assert.equal(resV1.state.sellMode, "all");
  assert.equal(resV1.state.lastSeen, BASE_TIME);

  // Explicit v1 and v2 acceptance
  const explicitV1 = saveState.validateAndMigrateSave({ schemaVersion: 1, plots: makeMinimalV1Plots() }, PERSIST_CATALOGS, { nowMs: BASE_TIME });
  assert.equal(explicitV1.ok, true);
  assert.equal(explicitV1.migratedFrom, 1);
  assert.equal(explicitV1.state.welcomed, false);

  const explicitV2 = saveState.validateAndMigrateSave({ schemaVersion: 2, plots: makeMinimalV1Plots() }, PERSIST_CATALOGS, { nowMs: BASE_TIME });
  assert.equal(explicitV2.ok, true);
  assert.equal(explicitV2.migratedFrom, 2);
});

test("3. Turkish & Unicode JSON/Base64 encoding/decoding round trips and malformed input rejection", () => {
  const sample = saveState.createDefaultState(PERSIST_CATALOGS, { nowMs: BASE_TIME });
  sample.gen = [{
    k: "gen7", n: "Güneş Şeftalisi ğüşiöçĞÜŞİÖÇ", e: "🍑", cost: 250, sell: 1200, t: 150, lv: 10,
    pk: "art12", pn: "Güneş Şeftalisi Reçeli", pe: "🫙", pv: 3800, need: { gen7: 2, milk: 1 }
  }];
  sample.farmers = [{
    n: "Ayşe Teyze", e: "👩‍🌾", crop: "gen7", q: 2, pay: 3000, dur: 180_000, until: BASE_TIME + 180_000
  }];

  const base64Code = saveState.encodeSaveCode(sample);
  assert.equal(typeof base64Code, "string");
  assert.ok(!base64Code.startsWith("{"));

  // Round-trip Base64
  const fromB64 = saveState.parseAndValidateSaveCode(base64Code, PERSIST_CATALOGS, { nowMs: BASE_TIME });
  assert.equal(fromB64.ok, true);
  assert.equal(fromB64.state.gen[0].n, "Güneş Şeftalisi ğüşiöçĞÜŞİÖÇ");
  assert.equal(fromB64.state.gen[0].pe, "🫙");
  assert.equal(fromB64.state.farmers[0].n, "Ayşe Teyze");
  assert.equal(fromB64.state.farmers[0].e, "👩‍🌾");

  // Round-trip raw JSON
  const rawJson = saveState.serializeSaveState(sample);
  const fromJson = saveState.parseAndValidateSaveCode(rawJson, PERSIST_CATALOGS, { nowMs: BASE_TIME });
  assert.equal(fromJson.ok, true);
  assert.deepEqual(fromJson.state, fromB64.state);

  // Empty, malformed Base64, malformed JSON
  assert.equal(saveState.decodeSaveCode("   ").error, "Önce bir kayıt kodu yapıştır.");
  assert.equal(saveState.decodeSaveCode("!!!invalid-base64!!!").error, "Geçersiz kayıt kodu.");
  assert.equal(saveState.decodeSaveCode("{not valid json").error, "Geçersiz kayıt kodu.");
});

test("4. Security validation: unsafe keys, XSS, control chars, invalid numbers, references, and duplicate/sparse IDs", () => {
  const validPlots = makeMinimalV1Plots();
  const cases = [
    [null, "Kayıt nesnesi geçersiz."],
    [JSON.parse('{"__proto__":{"polluted":true},"plots":[]}'), "Kayıt içinde güvensiz alan adı bulundu."],
    [{ plots: validPlots, set: 1 }, "Tarla sayısı arazi setiyle uyuşmuyor."],
    [{ plots: validPlots, coins: -1 }, "Altın değeri geçersiz."],
    [{ plots: validPlots, xp: Infinity }, "XP değeri geçersiz."],
    [{ plots: validPlots, tool: "missing" }, "Seçili araç/tohum geçersiz."],
    [{ plots: validPlots, up: { fert: 99 } }, "Geçersiz yükseltme değeri."],
    [{ plots: validPlots, inv: { unknown: 1 } }, "Envanterde geçersiz ürün veya miktar var."],
    [{ plots: validPlots, farmers: [{ n: "<script>x</script>", e: "👩‍🌾", crop: "wheat", q: 1, pay: 10, dur: 1000, until: 1000 }] }, "Çiftçi adı veya simgesi güvensiz."],
    [{ plots: validPlots, farmers: [{ n: "Ayşe\x00Teyze", e: "👩‍🌾", crop: "wheat", q: 1, pay: 10, dur: 1000, until: 1000 }] }, "Çiftçi adı veya simgesi güvensiz."],
    [{ plots: validPlots, farmers: [{ n: "javascript:alert(1)", e: "👩‍🌾", crop: "wheat", q: 1, pay: 10, dur: 1000, until: 1000 }] }, "Çiftçi adı veya simgesi güvensiz."],
    [{
      plots: validPlots,
      gen: [
        { k: "gen5", n: "Elma", e: "🍎", cost: 100, sell: 500, t: 100, lv: 10, pk: "art5", pn: "Reçel", pe: "🫙", pv: 900, need: { gen5: 2 } },
        { k: "gen5", n: "Armut", e: "🍐", cost: 100, sell: 500, t: 100, lv: 10, pk: "art6", pn: "Suyu", pe: "🧃", pv: 900, need: { gen5: 2 } }
      ]
    }, "Geçersiz veya yinelenen mahsul anahtarı."],
    [{
      plots: validPlots,
      gen: [
        { k: "gen5", n: "Elma", e: "🍎", cost: 100, sell: 500, t: 100, lv: 10, pk: "art5", pn: "Reçel", pe: "🫙", pv: 900, need: { missing: 2 } }
      ]
    }, "Üretilmiş tarif geçersiz malzeme içeriyor."]
  ];

  for (const [payload, expectedErr] of cases) {
    const res = saveState.validateAndMigrateSave(payload, PERSIST_CATALOGS, { nowMs: BASE_TIME });
    assert.equal(res.ok, false);
    assert.equal(res.error, expectedErr);
  }

  // Valid sparse non-sequential IDs are accepted AND preserved without renumbering
  const sparseRes = saveState.validateAndMigrateSave({
    plots: validPlots,
    gen: [
      { k: "gen9", n: "Altın Armut", e: "🍐", cost: 200, sell: 900, t: 120, lv: 10, pk: "art14", pn: "Altın Armut Suyu", pe: "🧃", pv: 2500, need: { gen9: 2, milk: 1 } }
    ],
    inv: { gen9: 3 },
    prod: { art14: 2 }
  }, PERSIST_CATALOGS, { nowMs: BASE_TIME });
  assert.equal(sparseRes.ok, true);
  assert.equal(sparseRes.state.gen[0].k, "gen9");
  assert.equal(sparseRes.state.gen[0].pk, "art14");
  assert.equal(sparseRes.state.inv.gen9, 3);
  assert.equal(sparseRes.state.prod.art14, 2);
});

test("5. Pure catalog reconstruction preserves base catalogs, sparse IDs, and isolates consecutive imports", () => {
  const genA = [{
    k: "gen9", n: "Altın Armut", e: "🍐", cost: 200, sell: 900, t: 120, lv: 10,
    pk: "art14", pn: "Altın Armut Suyu", pe: "🧃", pv: 2500, need: { gen9: 2, milk: 1 }
  }];
  const genB = [{
    k: "gen2", n: "Kristal Muz", e: "🍌", cost: 300, sell: 1400, t: 130, lv: 11,
    pk: "art3", pn: "Kristal Muz Keki", pe: "🧁", pv: 3500, need: { gen2: 2, egg: 1 }
  }];

  const builtA = saveState.buildCatalogs(BASE_CATALOGS, genA);
  assert.equal(builtA.crops.gen9.n, "Altın Armut");
  assert.equal(builtA.products.art14.n, "Altın Armut Suyu");
  assert.ok(builtA.recipes.some(r => r.k === "art14"));
  assert.ok(builtA.toolList.includes("gen9"));
  assert.equal(builtA.toolList[builtA.toolList.length - 1], "water");

  const builtB = saveState.buildCatalogs(BASE_CATALOGS, genB);
  assert.equal(builtB.crops.gen9, undefined, "Catalog B must not leak gen9 from catalog A");
  assert.equal(builtB.products.art14, undefined, "Catalog B must not leak art14 from catalog A");
  assert.equal(builtB.recipes.some(r => r.k === "art14"), false);
  assert.equal(builtB.crops.gen2.n, "Kristal Muz");
  assert.equal(BASE_CATALOGS.baseCrops.gen9, undefined);
  assert.equal(BASE_CATALOGS.baseCrops.gen2, undefined);
});

test("6. Storage adapter isolates read/write/remove failures, blocked writes, and throwing provider getters", () => {
  // Throwing provider getter (e.g., browser SecurityError accessing localStorage)
  const throwingAdapter = storageAdapter.createStorageAdapter(() => {
    const err = new Error("Access denied");
    err.name = "SecurityError";
    throw err;
  });
  assert.equal(throwingAdapter.readRaw().ok, false);
  assert.equal(throwingAdapter.writeRaw("{}").ok, false);
  assert.equal(throwingAdapter.removeRaw().ok, false);

  const bootFromThrowing = storageAdapter.loadInitialPersistedState(
    throwingAdapter,
    saveState,
    PERSIST_CATALOGS,
    { nowMs: BASE_TIME }
  );
  assert.equal(bootFromThrowing.storageBlocked, true);
  assert.equal(bootFromThrowing.storageLoadError, "Kayıtlı veri okunamadı veya bozuk.");

  // Blocked write without force vs with force
  const mem = createMemoryStorage({ "ciftlik-v1": "{corrupt" });
  const adapter = storageAdapter.createStorageAdapter(mem, "ciftlik-v1");
  let serializerCalled = false;
  const blockedRes = adapter.writeSave(() => { serializerCalled = true; return "{}"; }, {
    force: false,
    storageBlocked: true,
    storageLoadError: "Kayıtlı veri okunamadı veya bozuk."
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.blocked, true);
  assert.equal(serializerCalled, false, "Blocked save must not serialize or touch storage");
  assert.equal(mem.getItem("ciftlik-v1"), "{corrupt");

  const forcedRes = adapter.writeSave(() => '{"ok":1}', { force: true, storageBlocked: true });
  assert.equal(forcedRes.ok, true);
  assert.equal(mem.getItem("ciftlik-v1"), '{"ok":1}');
});

test("7. Live app integration: module wiring, consecutive import isolation, failed import preservation, and high-level prestige/evolution round trip", () => {
  const storage = createMemoryStorage();
  const g1 = loadGame({ startTime: BASE_TIME, storage, seed: 901 });
  let exportedHigh;
  try {
    assert.equal(g1.kf.saveState.validateAndMigrateSave, saveState.validateAndMigrateSave);
    assert.equal(g1.kf.storageAdapter.createStorageAdapter, storageAdapter.createStorageAdapter);

    // Build a high-level save with prestige set=1 (20 plots) + sparse evolution crop + inventory
    const base1 = JSON.parse(JSON.stringify(g1.kf.getState()));
    base1.coins = 12345;
    base1.xp = rules.levelThreshold(11);
    base1.set = 1;
    base1.plots = makeMinimalV1Plots(20, 5);
    base1.plots[0] = { open: true, crop: "gen9", at: BASE_TIME - 5000, dur: 120_000, wet: true };
    base1.gen = [{
      k: "gen9", n: "Anadolu Kirazı", e: "🍒", cost: 500, sell: 2400, t: 120, lv: 10,
      pk: "art14", pn: "Anadolu Kirazı Reçeli", pe: "🫙", pv: 7500, need: { gen9: 2, milk: 1 }
    }];
    base1.inv.gen9 = 4;
    base1.prod.art14 = 2;
    base1.prod.milk = 3;

    const impA = g1.kf.api.importSaveCode(JSON.stringify(base1));
    assert.equal(impA.ok, true);
    assert.equal(g1.kf.getCatalogs().CROPS.gen9.n, "Anadolu Kirazı");
    assert.equal(g1.kf.getCatalogs().PROD.art14.n, "Anadolu Kirazı Reçeli");

    // Failed import must preserve state, catalogs, and storage
    const persistedBeforeBad = storage.getItem("ciftlik-v1");
    const badImp = g1.kf.api.importSaveCode('{"coins":-5,"plots":[]}');
    assert.equal(badImp.ok, false);
    assert.equal(g1.kf.getState().coins, 12345);
    assert.equal(g1.kf.getCatalogs().CROPS.gen9.n, "Anadolu Kirazı");
    assert.equal(storage.getItem("ciftlik-v1"), persistedBeforeBad);

    // Craft using generated recipe, then export
    const artIdx = g1.kf.getCatalogs().RECIPES.findIndex(r => r.k === "art14");
    assert.ok(artIdx >= 0);
    g1.kf.api.craft(artIdx, 1);
    assert.equal(g1.kf.getState().prod.art14, 3);
    exportedHigh = g1.kf.api.exportSaveCode();

    // Consecutive import of a clean save must purge gen9/art14 completely
    const cleanV1 = { plots: makeMinimalV1Plots(16, 4), coins: 333, gen: [] };
    const impB = g1.kf.api.importSaveCode(JSON.stringify(cleanV1));
    assert.equal(impB.ok, true);
    assert.equal(impB.migratedFrom, 1);
    assert.equal(g1.kf.getCatalogs().CROPS.gen9, undefined);
    assert.equal(g1.kf.getCatalogs().PROD.art14, undefined);
    assert.equal(g1.kf.getCatalogs().RECIPES.some(r => r.k === "art14"), false);

    // Re-import exported high-level save for reload verification
    const impBack = g1.kf.api.importSaveCode(exportedHigh);
    assert.equal(impBack.ok, true);
  } finally {
    g1.dispose();
  }

  // Reload from storage
  const g2 = loadGame({ startTime: BASE_TIME + 2000, storage, seed: 901 });
  try {
    assert.equal(g2.kf.getStorageStatus().storageBlocked, false);
    assert.equal(g2.kf.getState().set, 1);
    assert.equal(g2.kf.getState().plots.length, 20);
    assert.equal(g2.kf.getState().prod.art14, 3);
    assert.equal(g2.kf.getCatalogs().CROPS.gen9.n, "Anadolu Kirazı");
  } finally {
    g2.dispose();
  }
});

test("8. Live app: boot offline ordering, reload non-duplication, and reset storage success & failure scenarios", () => {
  // 1. Offline catch-up runs BEFORE boot save, persists, and does not duplicate on reload
  const awayStart = BASE_TIME;
  const returnAt = BASE_TIME + 120_000;
  const initial = {
    schemaVersion: 2,
    coins: 100,
    xp: 0,
    plots: makeMinimalV1Plots(16, 4),
    up: { fert: 0, price: 0, call: 0, xp: 0, coop: 0, irrig: 0, barn: 0, auto: 0, stand: 0, care: 0, craft: 0, luck: 0, fund: 1 },
    lastSeen: awayStart,
    lastPass: awayStart,
    seasonUntil: returnAt + 60_000,
    next: returnAt + 60_000,
    nextEv: returnAt + 60_000,
    nextBulk: returnAt + 60_000
  };
  const store = createMemoryStorage({ "ciftlik-v1": JSON.stringify(initial) });
  const g1 = loadGame({ startTime: returnAt, storage: store, seed: 902 });
  let coinsAfterOffline;
  try {
    coinsAfterOffline = g1.kf.getState().coins;
    assert.ok(coinsAfterOffline > 100);
  } finally {
    g1.dispose();
  }
  const g2 = loadGame({ startTime: returnAt + 1000, storage: store, seed: 902 });
  try {
    assert.equal(g2.kf.getState().coins, coinsAfterOffline, "Reload must not duplicate offline income");
  } finally {
    g2.dispose();
  }

  // 2. Full reset with failing removeItem & failing setItem reports errors without throwing
  const failStore = createMemoryStorage({}, { failOnRemove: true, failOnSet: true });
  const gFail = loadGame({ startTime: BASE_TIME, storage: failStore, seed: 903 });
  try {
    gFail.kf.api.performFullReset();
    assert.ok(gFail.kf.getStorageStatus().lastSaveError);
    assert.match(gFail.document.getElementById("saveStatus").textContent, /başarısız/i);
  } finally {
    gFail.dispose();
  }

  // 3. Full reset with working storage clears generated catalogs and resets cleanly
  const okStore = createMemoryStorage();
  const gOk = loadGame({ startTime: BASE_TIME, storage: okStore, seed: 904 });
  try {
    gOk.kf.api.evolve(10);
    assert.ok(gOk.kf.getState().gen.length > 0);
    gOk.kf.api.performFullReset();
    assert.equal(gOk.kf.getState().gen.length, 0);
    assert.equal(gOk.kf.getState().coins, 20);
    assert.equal(Object.keys(gOk.kf.getCatalogs().CROPS).length, 11);
    assert.equal(Object.keys(gOk.kf.getCatalogs().PROD).length, 12);
    assert.equal(gOk.kf.getCatalogs().RECIPES.length, 9);
    assert.equal(gOk.document.getElementById("msg").textContent, "Oyun sıfırlandı. Yeni çiftliğine hoş geldin!");
  } finally {
    gOk.dispose();
  }
});

test("9. Codec parity: Base64 BOM and malformed UTF-8 rejection, exact legacy schema assignment", () => {
  const legacy = { coins: 20, schemaVersion: 1, plots: makeMinimalV1Plots() };
  const raw = JSON.stringify(legacy);
  const bomCode = Buffer.from("\uFEFF" + raw, "utf8").toString("base64");
  assert.deepEqual(saveState.decodeSaveCode(bomCode), {ok:false,error:"Geçersiz kayıt kodu."});
  assert.equal(saveState.decodeSaveCode(Buffer.from([0xc0, 0xaf]).toString("base64")).ok, false);
  assert.equal(saveState.decodeSaveCode("\uFEFF" + raw).ok, true, "Raw JSON still trims the BOM");
  assert.equal(saveState.serializeSaveState(legacy), JSON.stringify({...legacy,schemaVersion:2}));
  assert.equal(legacy.schemaVersion, 1);
  const missing = { coins: 20 };
  assert.equal(saveState.serializeSaveState(missing), JSON.stringify({...missing,schemaVersion:2}));
  assert.equal(Object.hasOwn(missing,"schemaVersion"), false);
});

test("10. Injectable storage accesses only the requested operation and resolves it before serialization", () => {
  const log = [];
  const err = new Error("denied");
  err.name = "SecurityError";
  const provider = {
    getItem(k) { log.push("read:" + k); return null; },
    get setItem() { log.push("lookup:setItem"); throw err; },
    get removeItem() { log.push("lookup:removeItem"); throw err; }
  };
  const adapter = storageAdapter.createStorageAdapter(() => { log.push("provider"); return provider; });
  assert.equal(adapter.readRaw().ok, true);
  assert.deepEqual(log, ["provider","read:ciftlik-v1"]);
  log.length=0;
  const result=adapter.writeSave(() => { log.push("serialize"); return "{}"; });
  assert.equal(result.error,err);
  assert.deepEqual(log,["provider","lookup:setItem"]);
  log.length=0;
  assert.equal(adapter.removeRaw().error,err);
  assert.deepEqual(log,["provider","lookup:removeItem"]);

  const working={
    get setItem() {
      log.push("lookup:setItem");
      return function(k,v) { assert.equal(this,working); log.push("write:"+k+":"+v); };
    }
  };
  const writeOnly=storageAdapter.createStorageAdapter(()=>{log.push("provider");return working;});
  log.length=0;
  assert.equal(writeOnly.writeSave(()=>{log.push("serialize");return "{}";}).ok,true);
  assert.deepEqual(log,["provider","lookup:setItem","serialize","write:ciftlik-v1:{}"]);
  log.length=0;
  assert.equal(writeOnly.writeSave(()=>{log.push("serialize");return "{}";},{storageBlocked:true}).blocked,true);
  assert.deepEqual(log,[]);
});

test("11. Exported validation memberships cannot mutate the core's validation policy", () => {
  assert.equal(saveState.UNSAFE_KEYS.has("__proto__"),true);
  assert.equal(saveState.UNSAFE_KEYS.delete,undefined);
  assert.equal(saveState.VALID_TABS.add,undefined);
  assert.equal(saveState.VALID_TABS.has("market"),true);
  assert.equal(saveState.VALID_TABS.has("invalid"),false);
  assert.throws(()=>{saveState.VALID_TABS.has=()=>true;},TypeError);
  assert.equal(saveState.validateAndMigrateSave(JSON.parse('{"__proto__":{},"plots":[]}'),PERSIST_CATALOGS,{nowMs:BASE_TIME}).ok,false);
});
