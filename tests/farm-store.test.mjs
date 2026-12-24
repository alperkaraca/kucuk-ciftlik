// KF-03D T1: ciftlik-v2 is the only save this release writes. ciftlik-v1, which older releases keep
// writing, is read once to move the farm across and is never touched.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMemoryStorage, createMulberry32, farmText, FARM_KEY, LEGACY_KEY } from "./helpers/game-harness.mjs";
import { createFarmStore, textDigest } from "../src/adapters/storage-adapter.mjs";

const T0 = 1_760_000_000_000;
const BACKUP = "ciftlik-v2-onceki";
const SAVE_FAILED = "Kayıt yazılamadı. Son başarılı kaydın korunuyor. Yer açıp yeniden dene; kaydedilmemiş ilerlemeni kaybetmemek için sayfayı kapatma.";
const UNREADABLE = /Kayıt okunamadı\. Hiçbir şey silinmedi ve üzerine yazılmayacak\./;
const fixture = file => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/saves", file), "utf8"));
const saved = (extra = {}) => JSON.stringify({ ...fixture("level-10.json"), lastSeen: T0, lastPass: T0, ...extra });
const envelope = (save, legacy = null) => JSON.stringify({ kfStore: 2, legacy, save });

/** A storage that records every mutating call, and can refuse writes to chosen keys. */
function disk(initial = {}) {
  const storage = createMemoryStorage(initial);
  const calls = [], refuse = new Set();
  const { setItem, removeItem } = storage;
  storage.setItem = (k, v) => {
    if (refuse.has(k) || refuse.has("*")) { calls.push(["set!", k]); const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    calls.push(["set", k]); setItem(k, v);
  };
  storage.removeItem = k => { calls.push(["remove", k]); removeItem(k); };
  storage.calls = calls;
  storage.refuse = refuse;
  return storage;
}

function open(storage, clock = { ms: T0 }) {
  const g = loadGame({ storage, seeded: true, env: { nowMs: () => clock.ms, seedWords: () => [1, 2], visualRandom: createMulberry32(3) } });
  g.clock = clock;
  g.reloads = 0;
  g.window.location = { reload: () => { g.reloads++; } };
  g.S = () => g.kf.getState();
  g.el = id => g.document.getElementById(id);
  g.click = id => g.el(id).onclick({ target: g.el(id) });
  g.lost = () => g.el("tabModal").classList.contains("on");
  g.farm = () => JSON.parse(farmText(storage));
  return g;
}
const code = save => Buffer.from(save).toString("base64");
const reset = g => { g.click("btnReset"); g.click("btnReset"); };

test("migration: an older save moves into ciftlik-v2 byte for byte and stays where it was", () => {
  const old = saved();
  const storage = disk({ [LEGACY_KEY]: old });
  const writes = [];
  const set = storage.setItem;
  storage.setItem = (k, v) => { set(k, v); writes.push([k, v]); };
  const g = open(storage);
  assert.equal(writes[0][0], FARM_KEY);
  const first = JSON.parse(writes[0][1]);
  assert.equal(first.kfStore, 2);
  assert.equal(first.save, old, "moved as it was, before anything changed it");
  g.kf.api.save();
  assert.equal(storage.getItem(LEGACY_KEY), old);
  assert.equal(g.farm().coins, g.S().coins);
});

test("an older tab saving its own farm cannot overwrite this one", () => {
  const storage = disk({ [LEGACY_KEY]: saved() });
  const g = open(storage);
  g.S().coins = 123456;
  g.kf.api.save();
  storage.setItem(LEGACY_KEY, saved({ coins: 20 }));
  g.kf.api.save();
  assert.equal(g.lost(), false, "the older tab's key is not this farm");
  assert.equal(g.farm().coins, 123456);
  assert.equal(open(storage).S().coins, 123456);
});

test("play, import and reset never write or remove the older key", () => {
  const old = saved();
  const storage = disk({ [LEGACY_KEY]: old });
  const g = open(storage);
  storage.calls.length = 0;
  g.click("qPlant");
  assert.equal(g.kf.api.importSaveCode(code(saved({ coins: 77 }))).ok, true);
  reset(g);
  assert.deepEqual(storage.calls.filter(([, key]) => key === LEGACY_KEY), []);
  assert.equal(storage.getItem(LEGACY_KEY), old);
});

test("reset replaces the farm in one write, removes nothing and does not bring the older farm back", () => {
  const storage = disk({ [LEGACY_KEY]: saved() });
  const g = open(storage);
  storage.setItem(LEGACY_KEY, saved({ coins: 5 }));
  storage.calls.length = 0;
  reset(g);
  assert.deepEqual(storage.calls.filter(([op]) => op === "remove"), []);
  assert.deepEqual(storage.calls[0], ["set", FARM_KEY]);
  assert.equal(g.farm().xp, 0);
  const again = open(storage);
  assert.equal(again.S().xp, 0);
  assert.equal(again.el("legacyBox").hidden, true, "a reset has seen the older save as it stands");
});

test("a reset that cannot be written changes nothing, on disk or on screen", () => {
  const storage = disk({ [LEGACY_KEY]: saved() });
  const g = open(storage);
  g.kf.api.save();
  const before = storage.getItem(FARM_KEY), xp = g.S().xp;
  assert.ok(xp > 0);
  storage.refuse.add(FARM_KEY);
  reset(g);
  assert.equal(storage.getItem(FARM_KEY), before);
  assert.equal(g.S().xp, xp);
  assert.equal(g.el("msg").textContent, SAVE_FAILED);
  assert.equal(g.el("saveStatus").textContent, SAVE_FAILED);
  storage.refuse.clear();
  g.kf.api.save();
  assert.equal(g.farm().xp, xp, "no half-done reset waits for the next save");
});

test("an unreadable ciftlik-v2 is left alone: no fallback to the older key, no write", () => {
  for (const raw of ["{broken", JSON.stringify({ kfStore: 3, save: saved() }), envelope("{not a save"), envelope("{}", 5)]) {
    const storage = disk({ [LEGACY_KEY]: saved(), [FARM_KEY]: raw });
    const g = open(storage);
    g.click("qPlant");
    for (let i = 0; i < 100; i++) { g.clock.ms += 1000; g.kf.api.tick(); }
    g.kf.api.save();
    assert.equal(g.kf.getStorageStatus().storageBlocked, true, raw.slice(0, 20));
    assert.equal(storage.getItem(FARM_KEY), raw);
    assert.equal(g.S().xp, 0, "the older farm is not loaded in its place");
    assert.match(g.el("saveStatus").textContent, UNREADABLE);
    assert.deepEqual(storage.calls, []);
  }
});

test("an older save that cannot be read is not copied, and nothing is written", () => {
  const storage = disk({ [LEGACY_KEY]: "{broken" });
  const g = open(storage);
  g.kf.api.save();
  assert.deepEqual(storage.calls, []);
  assert.match(g.el("saveStatus").textContent, UNREADABLE);
});

test("loading a code over an unreadable farm keeps that record first, or changes nothing", () => {
  // A record this release cannot open, and one whose record opens but whose save does not.
  for (const raw of [JSON.stringify({ kfStore: 3, save: "?" }), envelope("{not a save")]) {
    const storage = disk({ [FARM_KEY]: raw });
    const g = open(storage);
    storage.refuse.add(BACKUP);
    const refused = g.kf.api.importSaveCode(code(saved()));
    assert.equal(refused.persisted, false, raw);
    assert.equal(storage.getItem(FARM_KEY), raw);
    storage.refuse.clear();
    assert.equal(g.kf.api.importSaveCode(code(saved())).persisted, true);
    assert.equal(storage.getItem(BACKUP), raw);
    assert.equal(g.farm().xp, fixture("level-10.json").xp);
    g.dispose();
  }
});

test("a migration that cannot be written keeps the older save, says so and succeeds later", () => {
  const old = saved();
  const storage = disk({ [LEGACY_KEY]: old });
  storage.refuse.add("*");
  const g = open(storage);
  g.kf.api.save();
  assert.equal(storage.getItem(FARM_KEY), null);
  assert.equal(storage.getItem(LEGACY_KEY), old);
  assert.equal(g.el("saveStatus").textContent, SAVE_FAILED);
  storage.refuse.clear();
  assert.equal(g.kf.api.save().ok, true);
  assert.equal(g.farm().coins, g.S().coins);
  assert.equal(storage.getItem(LEGACY_KEY), old);
});

test("a tab stops as soon as another tab changes ciftlik-v2", () => {
  const storage = disk({ [LEGACY_KEY]: saved() });
  const g = open(storage);
  g.dispatchWindow("storage", { key: "ciftlik-audio-v1" });
  assert.equal(g.lost(), false);
  const other = envelope(saved({ coins: 9 }));
  storage.setItem(FARM_KEY, other);
  g.dispatchWindow("storage", { key: FARM_KEY });
  assert.equal(g.lost(), true);
  assert.equal(g.kf.getBootInfo().activeLoop, false);
  assert.equal(storage.getItem(FARM_KEY), other);
});

const NOTICE = "Eski sürümde açık bir sekme kayıt yaptı. O sekmeyi kapat. İstersen Ayarlar'dan o kaydı getirebilirsin.";

/** A migrated farm with its own progress, then an older tab saving a different one. */
function twoFarms() {
  const storage = disk({ [LEGACY_KEY]: saved() });
  const g = open(storage);
  g.S().coins = 4321;
  g.kf.api.save();
  const older = saved({ coins: 987, lastSeen: T0 - 3_600_000 });
  storage.setItem(LEGACY_KEY, older);
  storage.calls.length = 0;
  return { storage, g, older };
}
const settings = g => g.click("btnSettings");

test("older save: one quiet notice, and both farms are shown in the settings", () => {
  const { storage, g } = twoFarms();
  settings(g);
  assert.equal(g.el("legacyBox").hidden, false);
  g.el("msg").textContent = "";
  g.dispatchWindow("storage", { key: LEGACY_KEY });
  assert.equal(g.el("msg").textContent, NOTICE);
  g.el("msg").textContent = "";
  g.dispatchWindow("storage", { key: LEGACY_KEY });
  assert.equal(g.el("msg").textContent, "", "said once");
  settings(g);
  assert.match(g.el("legacyNow").textContent, /Seviye \d+ · 4\.321 altın · /);
  assert.match(g.el("legacyOld").textContent, /Seviye \d+ · 987 altın · /);
  assert.equal(g.lost(), false);
  assert.deepEqual(storage.calls, [], "looking changes nothing");
});

test("older save: the notice is also given at the next visit, and never for an unchanged or unreadable one", () => {
  const { storage } = twoFarms();
  const again = open(storage);
  assert.equal(again.el("saveStatus").textContent, NOTICE);
  for (const raw of [saved(), "{broken", JSON.stringify({ coins: "x" })]) {
    const one = disk({ [LEGACY_KEY]: saved() });
    open(one).kf.api.save();
    one.setItem(LEGACY_KEY, raw);
    const g = open(one);
    g.dispatchWindow("storage", { key: LEGACY_KEY });
    settings(g);
    assert.equal(g.el("legacyBox").hidden, true, raw.slice(0, 20));
    assert.notEqual(g.el("msg").textContent, NOTICE);
  }
});

test("older save: keeping this farm writes only ciftlik-v2 and stops the offer until it changes again", () => {
  const { storage, g, older } = twoFarms();
  settings(g);
  g.click("btnLegacyKeep");
  assert.equal(g.el("legacyBox").hidden, true);
  assert.deepEqual([...new Set(storage.calls.map(([, k]) => k))], [FARM_KEY]);
  assert.equal(g.farm().coins, 4321);
  assert.equal(storage.getItem(LEGACY_KEY), older);
  const again = open(storage);
  settings(again);
  assert.equal(again.el("legacyBox").hidden, true);
  storage.setItem(LEGACY_KEY, saved({ coins: 1 }));
  settings(again);
  assert.equal(again.el("legacyBox").hidden, false);
});

test("older save: a choice that cannot be written is offered again", () => {
  const { storage, g } = twoFarms();
  settings(g);
  storage.refuse.add(FARM_KEY);
  g.click("btnLegacyKeep");
  assert.equal(g.el("legacyBox").hidden, false);
  assert.equal(g.el("saveStatus").textContent, SAVE_FAILED);
  storage.refuse.clear();
  g.kf.api.save();
  settings(g);
  assert.equal(g.el("legacyBox").hidden, false, "an ordinary save does not decide it");
});

test("older save: bringing it back backs this farm up first, keeps the counters and reloads", () => {
  const { storage, g, older } = twoFarms();
  g.click("qPlant");
  g.S().coins = 4321;
  const counters = { ...g.S().rng.streams }, seed = [...g.S().rng.seed];
  settings(g);
  g.click("btnLegacyGet");
  assert.equal(g.reloads, 1);
  const backup = JSON.parse(JSON.parse(storage.getItem(BACKUP)).save);
  assert.equal(backup.coins, 4321, "including what was only in memory");
  const now = g.farm();
  assert.equal(now.coins, 987);
  assert.equal(now.lastSeen, T0 - 3_600_000, "the next visit counts the time away");
  assert.deepEqual(now.rng.seed, seed);
  assert.deepEqual(now.rng.streams, counters);
  assert.equal(storage.getItem(LEGACY_KEY), older);
  const text = storage.getItem(FARM_KEY);
  g.kf.api.save();
  g.clock.ms += 60_000;
  g.kf.api.tick();
  g.dispatchWindow("pagehide", {});
  assert.equal(storage.getItem(FARM_KEY), text, "the replaced tab writes nothing more");
  const again = open(storage, g.clock);
  assert.ok(again.S().coins >= 987);
  assert.ok(again.S().coins < 4321);
  settings(again);
  assert.equal(again.el("legacyBox").hidden, true);
});

test("older save: without a backup nothing is replaced", () => {
  const { storage, g } = twoFarms();
  settings(g);
  storage.refuse.add(BACKUP);
  g.click("btnLegacyGet");
  assert.equal(g.reloads, 0);
  assert.equal(g.farm().coins, 4321);
  assert.equal(g.S().coins, 4321);
  assert.equal(g.el("saveStatus").textContent, SAVE_FAILED);
  assert.equal(g.lost(), false);
});

test("older save: a farm another tab has just changed is not replaced", () => {
  const { storage, g } = twoFarms();
  settings(g);
  const other = envelope(saved({ coins: 9 }));
  storage.setItem(FARM_KEY, other);
  g.click("btnLegacyGet");
  assert.equal(g.reloads, 0);
  assert.equal(storage.getItem(FARM_KEY), other);
  assert.equal(storage.getItem(BACKUP), null);
  assert.equal(g.lost(), true);
});

test("reading again does not make another tab's record this one's own", () => {
  const storage = disk({ [FARM_KEY]: envelope(saved()) });
  const store = createFarmStore(() => storage);
  assert.ok(store.readRaw().ok);
  const theirs = envelope(saved({ coins: 1 }));
  storage.setItem(FARM_KEY, theirs);
  store.readRaw();
  assert.equal(store.writeSave(saved(), { force: true }).conflict, true);
  assert.equal(store.isStale(), true);
  assert.equal(storage.getItem(FARM_KEY), theirs);
});

test("a reset that loses the race with another tab's write stops this tab instead of replacing it", () => {
  const storage = disk({ [LEGACY_KEY]: saved() });
  const g = open(storage);
  const theirs = envelope(saved({ coins: 1 }));
  const shown = JSON.stringify(g.S());
  const { getItem, setItem } = storage;
  // The reset reads the older key after it has checked the record and before it writes.
  storage.getItem = k => {
    if (k === LEGACY_KEY) { storage.getItem = getItem; setItem(FARM_KEY, theirs); }
    return getItem(k);
  };
  reset(g);
  assert.equal(storage.getItem(FARM_KEY), theirs);
  assert.equal(JSON.stringify(g.S()), shown);
  assert.equal(g.lost(), true);
  g.dispose();
});

// A record that could not be read at boot: nothing may replace it before it has been read and kept.

/** ciftlik-v2 cannot be read until heal() is called. peek() reads the disk as it really is. */
function failingRead(initial) {
  const storage = disk(initial);
  const { getItem } = storage;
  let failing = true;
  storage.getItem = k => {
    if (failing && k === FARM_KEY) { const e = new Error("denied"); e.name = "SecurityError"; throw e; }
    return getItem(k);
  };
  storage.heal = () => { failing = false; };
  storage.peek = getItem;
  return storage;
}
const hidden = () => envelope(saved({ coins: 5150 }));

test("a farm that could not be read at boot is copied aside, byte for byte, before a loaded code replaces it", () => {
  const old = saved({ coins: 3 });
  const record = envelope(saved({ coins: 5150 }), textDigest(old));
  const storage = failingRead({ [FARM_KEY]: record, [LEGACY_KEY]: old });
  const g = open(storage);
  storage.heal();
  assert.equal(g.kf.api.importSaveCode(code(saved({ coins: 42 }))).persisted, true);
  assert.equal(storage.peek(BACKUP), record);
  assert.equal(g.farm().coins, g.S().coins);
  assert.equal(JSON.parse(storage.peek(FARM_KEY)).legacy, textDigest(old), "the older save stays noted");
  g.dispose();
});

test("a farm that could not be read at boot is copied aside before a reset replaces it", () => {
  const record = hidden();
  const storage = failingRead({ [FARM_KEY]: record });
  const g = open(storage);
  storage.heal();
  reset(g);
  assert.equal(storage.peek(BACKUP), record);
  assert.equal(g.farm().xp, 0);
  g.dispose();
});

test("while the farm still cannot be read, neither a loaded code nor a reset writes anything", () => {
  const record = hidden();
  const storage = failingRead({ [FARM_KEY]: record });
  const g = open(storage);
  assert.equal(g.kf.api.importSaveCode(code(saved())).persisted, false);
  g.kf.api.save();
  reset(g);
  assert.deepEqual(storage.calls, []);
  assert.equal(storage.peek(FARM_KEY), record);
  g.dispose();
});

test("a farm read late whose copy cannot be written is not replaced", () => {
  const record = hidden();
  const storage = failingRead({ [FARM_KEY]: record });
  const g = open(storage);
  storage.heal();
  storage.refuse.add(BACKUP);
  reset(g);
  assert.equal(storage.peek(FARM_KEY), record);
  assert.equal(g.kf.api.importSaveCode(code(saved())).persisted, false);
  g.kf.api.save();
  assert.equal(storage.peek(FARM_KEY), record);
  storage.refuse.clear();
  assert.equal(g.kf.api.save().ok, true);
  assert.equal(storage.peek(BACKUP), record, "the copy still comes first once it can be written");
  g.dispose();
});

test("no record is not a failed read: nothing is copied and an earlier copy stays", () => {
  const storage = failingRead({ [BACKUP]: "earlier" });
  const g = open(storage);
  storage.heal();
  assert.equal(g.kf.api.importSaveCode(code(saved())).persisted, true);
  assert.equal(storage.peek(BACKUP), "earlier");
  g.dispose();
});

test("a tab that never read the farm stops when another tab writes one", () => {
  const storage = failingRead({ [FARM_KEY]: hidden() });
  const g = open(storage);
  storage.heal();
  const theirs = envelope(saved({ coins: 1 }));
  storage.setItem(FARM_KEY, theirs);
  storage.calls.length = 0;
  g.dispatchWindow("storage", { key: FARM_KEY });
  assert.equal(g.lost(), true);
  assert.equal(g.kf.api.importSaveCode(code(saved())).ok, false);
  reset(g);
  assert.deepEqual(storage.calls, []);
  assert.equal(storage.peek(FARM_KEY), theirs);
  g.dispose();
});

test("once read late, a farm another tab then changes is refused, not copied over", () => {
  const storage = failingRead({ [FARM_KEY]: hidden() });
  const store = createFarmStore(() => storage);
  assert.equal(store.readRaw().ok, false);
  storage.heal();
  storage.refuse.add(BACKUP);
  assert.equal(store.writeSave(saved(), { force: true }).ok, false);
  const theirs = envelope(saved({ coins: 1 }));
  storage.setItem(FARM_KEY, theirs);
  storage.refuse.clear();
  assert.equal(store.writeSave(saved(), { force: true }).conflict, true);
  assert.equal(storage.peek(FARM_KEY), theirs);
  assert.equal(storage.peek(BACKUP), null);
});

test("bringing an older save over a farm that was never read copies it first, or does nothing", () => {
  const record = hidden();
  const storage = failingRead({ [FARM_KEY]: record });
  const store = createFarmStore(() => storage);
  assert.equal(store.restore(saved(), "x").ok, false);
  assert.deepEqual(storage.calls, []);
  storage.heal();
  assert.equal(store.restore(saved(), "x").ok, true);
  assert.equal(storage.peek(BACKUP), record);
});

test("the player is told that only one backup is kept and that it can be overwritten", () => {
  const html = fs.readFileSync(path.join(import.meta.dirname, "..", "index.html"), "utf8");
  const page = fs.readFileSync(path.join(import.meta.dirname, "..", "kurtarma.html"), "utf8");
  const legacyBox = html.slice(html.indexOf('id="legacyBox"'), html.indexOf("Kayıt Dışa / İçe Aktar"));
  const saveArea = html.slice(html.indexOf("Kayıt Dışa / İçe Aktar"), html.indexOf("Tüm ilerlemeyi sil"));
  assert.ok(legacyBox.includes("Eski sürüm kaydını getirmek, yedekte daha önce saklanan bütün kayıtları silebilir. Gerekirse önce kurtarma sayfasından kayıt kodlarını al."));
  assert.ok(saveArea.includes("Yalnız bir yedek tutulur: önceki yedeğin üzerine yazılabilir."));
  const backup = page.slice(page.indexOf('<p id="restoreWarn"'), page.indexOf('<section id="old"'));
  assert.ok(backup.includes("Eski sürüm kaydını getirmek, yedekte daha önce saklanan bütün kayıtları silebilir. Gerekirse önce kurtarma sayfasından kayıt kodlarını al."));
});

// The backup slot: a replacement that fails must not cost the farm already kept there.

const goodFarm = () => envelope(saved({ coins: 777 }));
const kept = storage => JSON.parse(storage.getItem(BACKUP));
/** The main record cannot be written; every other key can. */
function mainRefuses(initial) {
  const storage = disk(initial);
  storage.refuse.add(FARM_KEY);
  return storage;
}

for (const [action, run] of [["a reset", g => reset(g)], ["a loaded code", g => g.kf.api.importSaveCode(code(saved({ coins: 5 })))]]) {
  test(`${action} that fails leaves the farm in the backup slot, with the unreadable record beside it`, () => {
    const storage = mainRefuses({ [FARM_KEY]: "{broken", [BACKUP]: goodFarm() });
    const g = open(storage);
    run(g);
    assert.equal(storage.getItem(FARM_KEY), "{broken");
    assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
    assert.deepEqual(kept(storage).aside, ["{broken"]);
    assert.ok(storage.calls.every(([, key]) => key !== LEGACY_KEY));
    storage.refuse.clear();
    run(g);
    assert.notEqual(storage.getItem(FARM_KEY), "{broken");
    assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
    assert.deepEqual(kept(storage).aside, ["{broken"]);
    g.dispose();
  });
}

test("no write after the backup is needed to keep the farm: storage may stop working at any step", () => {
  const storage = disk({ [FARM_KEY]: "{broken", [BACKUP]: goodFarm() });
  const { setItem } = storage;
  let writes = 0;
  storage.setItem = (k, v) => { if (++writes > 1) throw new Error("gone"); setItem(k, v); };
  const store = createFarmStore(() => storage);
  store.readRaw();
  assert.equal(store.writeSave(saved(), { force: true }).ok, false);
  assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
  assert.deepEqual(kept(storage).aside, ["{broken"]);
});

test("bringing an older save over fails: the earlier backup stays and this farm is beside it", () => {
  const { storage, g } = twoFarms();
  storage.setItem(BACKUP, goodFarm());
  settings(g);
  const { setItem } = storage;
  let writes = 0;
  // The farm is saved first; the replacement after the backup is what fails.
  storage.setItem = (k, v) => {
    if (k === FARM_KEY && ++writes === 2) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    setItem(k, v);
  };
  g.click("btnLegacyGet");
  assert.equal(g.reloads, 0);
  assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
  assert.deepEqual(kept(storage).aside, [storage.getItem(FARM_KEY)]);
});

test("bringing an older save over: the replaced farm takes the slot only after the new one is on disk", () => {
  const record = goodFarm();
  const storage = disk({ [FARM_KEY]: envelope(saved({ coins: 4321 })), [BACKUP]: record });
  const store = createFarmStore(() => storage);
  store.readRaw();
  const before = storage.getItem(FARM_KEY);
  assert.equal(store.restore(saved({ coins: 9 }), "x").ok, true);
  assert.deepEqual(storage.calls.map(([, key]) => key).slice(-3), [BACKUP, FARM_KEY, BACKUP]);
  assert.equal(storage.getItem(BACKUP), before);
});

test("bringing an older save over is reported done when only the last backup write fails", () => {
  const storage = disk({ [FARM_KEY]: envelope(saved({ coins: 4321 })), [BACKUP]: goodFarm() });
  const store = createFarmStore(() => storage);
  store.readRaw();
  const before = storage.getItem(FARM_KEY);
  const { setItem } = storage;
  let backups = 0;
  storage.setItem = (k, v) => { if (k === BACKUP && ++backups === 2) throw new Error("full"); setItem(k, v); };
  assert.equal(store.restore(saved({ coins: 9 }), "x").ok, true);
  assert.equal(JSON.parse(JSON.parse(storage.getItem(FARM_KEY)).save).coins, 9);
  assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
  assert.deepEqual(kept(storage).aside, [before]);
});

test("a reset that is on disk is never reported as failed, even when the next write fails", () => {
  const storage = disk({ [FARM_KEY]: envelope(saved()) });
  const g = open(storage);
  const { setItem } = storage;
  let writes = 0;
  storage.setItem = (k, v) => {
    if (k === FARM_KEY && ++writes === 2) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    setItem(k, v);
  };
  reset(g);
  assert.equal(g.farm().xp, 0);
  assert.equal(g.S().xp, 0);
  assert.equal(g.el("msg").textContent, `Oyun sıfırlandı. ${SAVE_FAILED}`);
  g.dispose();
});

test("an empty record is a record, not an absent one: it is kept before it is replaced", () => {
  for (const [initial, check] of [
    [{ [FARM_KEY]: "" }, storage => assert.equal(storage.getItem(BACKUP), "")],
    [{ [FARM_KEY]: "", [BACKUP]: goodFarm() }, storage => {
      assert.deepEqual(kept(storage).aside, [""]);
      assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
    }]
  ]) {
    const storage = disk(initial);
    const store = createFarmStore(() => storage);
    assert.equal(store.readRaw().ok, false);
    storage.refuse.add(BACKUP);
    assert.equal(store.writeSave(saved(), { force: true }).ok, false);
    assert.equal(storage.getItem(FARM_KEY), "", "no copy, no replacement");
    storage.refuse.clear();
    assert.equal(store.writeSave(saved(), { force: true }).ok, true);
    check(storage);
  }
});

test("bringing an older save over an unreadable record: the farm in the slot keeps it", () => {
  const storage = disk({ [FARM_KEY]: "{broken", [BACKUP]: goodFarm() });
  const store = createFarmStore(() => storage);
  store.readRaw();
  assert.equal(store.restore(saved({ coins: 9 }), "x").ok, true);
  assert.equal(kept(storage).save, JSON.parse(goodFarm()).save, "a record that was never loaded does not take the slot");
  assert.deepEqual(kept(storage).aside, ["{broken"]);
});

test("bringing an older save over is refused mid-way by another writer: the slot keeps the earlier farm", () => {
  const storage = disk({ [FARM_KEY]: envelope(saved({ coins: 4321 })), [BACKUP]: goodFarm() });
  const store = createFarmStore(() => storage);
  store.readRaw();
  const before = storage.getItem(FARM_KEY);
  const other = envelope(saved({ coins: 1 }));
  const { setItem } = storage;
  // The other writer arrives between the backup and the replacement.
  storage.setItem = (k, v) => { setItem(k, v); if (k === BACKUP) setItem(FARM_KEY, other); };
  assert.equal(store.restore(saved({ coins: 9 }), "x").conflict, true);
  assert.equal(storage.getItem(FARM_KEY), other);
  assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
  assert.deepEqual(kept(storage).aside, [before]);
});

// A failed write must cost neither the farm in the slot nor anything already set aside there.
const earlier = envelope(saved({ coins: 55 }));
const slotWithAside = () => JSON.stringify({ ...JSON.parse(goodFarm()), aside: [earlier] });

for (const [action, run] of [["a reset", g => reset(g)], ["a loaded code", g => g.kf.api.importSaveCode(code(saved({ coins: 5 })))]]) {
  test(`${action} that fails keeps what was set aside before, beside the new record`, () => {
    const storage = mainRefuses({ [FARM_KEY]: "{broken", [BACKUP]: slotWithAside() });
    const g = open(storage);
    run(g);
    run(g);
    assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
    assert.deepEqual(kept(storage).aside, [earlier, "{broken"], "kept once each");
    storage.refuse.clear();
    run(g);
    assert.notEqual(storage.getItem(FARM_KEY), "{broken");
    assert.deepEqual(kept(storage).aside, [earlier, "{broken"]);
    g.dispose();
  });

  test(`${action} that fails keeps a lone earlier record that is not a farm`, () => {
    const storage = mainRefuses({ [FARM_KEY]: "{broken", [BACKUP]: "{older" });
    const g = open(storage);
    run(g);
    run(g);
    assert.deepEqual(kept(storage).aside, ["{older", "{broken"]);
    assert.equal("save" in kept(storage), false);
    g.dispose();
  });
}

test("bringing an older save over that fails keeps what was set aside before", () => {
  const storage = disk({ [FARM_KEY]: envelope(saved({ coins: 4321 })), [BACKUP]: slotWithAside() });
  const store = createFarmStore(() => storage);
  store.readRaw();
  const before = storage.getItem(FARM_KEY);
  storage.refuse.add(FARM_KEY);
  assert.equal(store.restore(saved({ coins: 9 }), "x").ok, false);
  assert.deepEqual(kept(storage).aside, [earlier, before]);
  assert.equal(kept(storage).save, JSON.parse(goodFarm()).save);
});
