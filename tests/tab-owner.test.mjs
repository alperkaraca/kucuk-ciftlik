// KF-SAVE1: one tab writes the farm. The lock is handed over only after the holder has stopped;
// the write fence refuses a tab whose view of the disk is old.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMemoryStorage, createMulberry32, farmText, onFarmWrite, FARM_KEY } from "./helpers/game-harness.mjs";
import * as adapter from "../src/adapters/storage-adapter.mjs";
import * as saveState from "../src/core/save-state.mjs";
import { STREAM_IDS } from "../src/core/rng.mjs";

const KEY = saveState.SAVE_STORAGE_KEY;
const T0 = 1_760_000_000_000;
const LIMIT = 2 ** 52;
const fixture = file => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/saves", file), "utf8"));
const soon = () => new Promise(resolve => setImmediate(resolve));
// Every fake here moves by setImmediate and microtasks, so count turns, not milliseconds.
const idle = async () => { for (let i = 0; i < 200; i++) await soon(); };

// --- Fakes: a lock manager and a broadcast channel, both asynchronous like the browser's ---

function fakeLocks() {
  const queue = [], requested = [];
  let held = false;
  const next = () => {
    if (held || !queue.length) return;
    held = true;
    const { callback, done } = queue.shift();
    Promise.resolve().then(() => callback({})).then(value => { held = false; done(value); next(); });
  };
  return {
    requested,
    get held() { return held; },
    request(name, options, callback) {
      requested.push(options);
      return new Promise(done => {
        if (options.ifAvailable && (held || queue.length)) { Promise.resolve().then(() => done(callback(null))); return; }
        queue.push({ callback, done });
        Promise.resolve().then(next);
      });
    }
  };
}

function hub() {
  const ports = [];
  return () => {
    const port = {
      onmessage: null,
      frozen: false,
      postMessage(data) {
        for (const other of ports) {
          if (other !== port) setImmediate(() => { if (!other.frozen) other.onmessage?.({ data: structuredClone(data) }); });
        }
      }
    };
    ports.push(port);
    return port;
  };
}

function world(save) {
  const storage = createMemoryStorage(save === undefined ? {} : { [KEY]: JSON.stringify(save) });
  const locks = fakeLocks(), channel = hub(), clock = { ms: T0 };
  const writes = [];
  onFarmWrite(storage, text => writes.push(JSON.parse(text)));
  const ports = new Map(), asking = new Set();
  // The repeat timer of a waiting tab, fired by hand.
  const every = ask => { asking.add(ask); return () => asking.delete(ask); };
  const owner = () => {
    const port = channel();
    const tab = adapter.createTabOwner({ locks, channel: port, readDisk: () => storage.getItem(FARM_KEY), delay: soon, every });
    ports.set(tab, port);
    return tab;
  };
  return { storage, locks, clock, writes, owner, asking, again: () => asking.forEach(ask => ask()), port: tab => ports.get(tab), disk: () => JSON.parse(farmText(storage)), raw: () => farmText(storage) };
}

function open(w, { tab, seed = [1, 2] } = {}) {
  const g = loadGame({
    storage: w.storage, seeded: true,
    env: { nowMs: () => w.clock.ms, seedWords: () => [...seed], visualRandom: createMulberry32(3), ...(tab && { tab }) }
  });
  g.reloads = 0;
  g.window.location = { reload: () => { g.reloads++; } };
  g.S = () => g.kf.getState();
  g.el = id => g.document.getElementById(id);
  g.click = id => g.el(id).onclick({ target: g.el(id) });
  g.lost = () => g.el("tabModal").classList.contains("on");
  g.looping = () => g.kf.getBootInfo().activeLoop;
  g.tickFor = seconds => { for (let i = 0; i < seconds; i++) { w.clock.ms += 1000; g.kf.api.tick(); } };
  return g;
}

/** Plant, wait, harvest and sell with the page's own buttons: progress that draws from the streams. */
function playRound(w, g) {
  g.click("qPlant");
  w.clock.ms += 60_000;
  g.kf.api.tick();
  g.kf.api.render();
  g.click("qHarvest");
  g.kf.api.sellMarket("wheat");
}
const progress = state => ({ coins: state.coins, xp: state.xp, harvested: state.stats.harvested, streams: { ...state.rng.streams } });
const notBehind = (later, earlier) => Object.entries(earlier).every(([name, count]) => later[name] >= count);

/** Everything a tab that lost the farm might still try. */
function tryToWrite(w, g) {
  const code = Buffer.from(JSON.stringify(fixture("level-10.json"))).toString("base64");
  g.click("qPlant");
  g.click("qWater");
  g.tickFor(600);
  g.kf.api.save();
  g.kf.api.save({ force: true });
  const imported = g.kf.api.importSaveCode(code);
  g.kf.api.performFullReset();
  g.click("btnReset");
  g.click("btnReset");
  return imported;
}

// --- The write fence ---

test("tab fence: a write and a removal are refused once the disk changed under the adapter", () => {
  const storage = createMemoryStorage({ [KEY]: "a" });
  const mine = adapter.createStorageAdapter(() => storage);
  mine.readRaw();
  assert.equal(mine.writeSave(() => "b").ok, true);
  assert.equal(mine.writeSave(() => "c").ok, true, "its own writes do not trip the fence");
  storage.setItem(KEY, "other tab");
  assert.equal(mine.isStale(), true);
  for (const result of [mine.writeSave(() => "d"), mine.writeSave(() => "d", { force: true }), mine.writeRaw("d"), mine.removeRaw()]) {
    assert.equal(result.ok, false);
    assert.equal(result.conflict, true);
  }
  mine.readRaw();
  assert.equal(mine.writeSave(() => "d").conflict, true, "reading again does not adopt the other tab's save");
  assert.equal(storage.getItem(KEY), "other tab");
});

test("tab fence: a save removed or created elsewhere is also a conflict", () => {
  const storage = createMemoryStorage();
  const mine = adapter.createStorageAdapter(() => storage);
  mine.readRaw();
  storage.setItem(KEY, "created elsewhere");
  assert.equal(mine.writeSave(() => "x").conflict, true);
  storage.removeItem(KEY);
  assert.equal(mine.writeSave(() => "x").ok, true);
  storage.removeItem(KEY);
  assert.equal(mine.writeSave(() => "y").conflict, true);
});

// --- Ownership ---

test("tab owner: claim says whether the farm is held, taken, unprovable or unlockable", async () => {
  const w = world();
  assert.equal(await w.owner().claim(), "held");
  assert.equal(await w.owner().claim(), "busy");
  assert.equal(await adapter.createTabOwner({}).claim(), "unsupported");
  const rejects = { request: () => Promise.reject(new Error("SecurityError")) };
  const throws = { request: () => { throw new Error("SecurityError"); } };
  assert.equal(await adapter.createTabOwner({ locks: rejects }).claim(), "error", "a refused request is not ownership");
  assert.equal(await adapter.createTabOwner({ locks: throws }).claim(), "error");
});

test("tab owner: a takeover whose lock request fails never reports ownership", async () => {
  for (const request of [() => Promise.reject(new Error("SecurityError")), () => { throw new Error("SecurityError"); }]) {
    const tab = adapter.createTabOwner({ locks: { request }, channel: hub()(), readDisk: () => "x", delay: soon, every: () => () => {} });
    assert.equal(await tab.takeOver(), false);
  }
});

test("tab owner: the next tab gets the farm only after the holder has stopped, and nothing is stolen", async () => {
  const w = world();
  const a = w.owner(), b = w.owner(), log = [];
  await a.claim();
  a.onRelease(() => { log.push("a stopped"); return { ok: true }; });
  b.takeOver().then(() => log.push("b starts"));
  await idle();
  assert.deepEqual(log, ["a stopped", "b starts"]);
  assert.equal(w.locks.requested.some(options => options.steal), false);
});

test("tab owner: a holder that does not answer keeps the farm until it is closed", async () => {
  const w = world();
  const a = w.owner(), b = w.owner();
  let started = false, stops = 0;
  await a.claim();
  a.onRelease(() => { stops++; return { ok: true }; });
  w.port(a).frozen = true;
  b.takeOver().then(() => { started = true; });
  b.takeOver();
  w.again();
  await idle();
  assert.equal(started, false);
  assert.equal(stops, 0);
  assert.equal(w.asking.size, 1, "one repeat timer, however often it is asked");
  a.release();
  await idle();
  assert.equal(started, true);
  assert.equal(w.asking.size, 0);
});

test("tab owner: a holder that missed the request is asked again", async () => {
  const w = world();
  const a = w.owner(), b = w.owner();
  let started = false;
  await a.claim();
  a.onRelease(() => ({ ok: true }));
  w.port(a).frozen = true;
  b.takeOver().then(() => { started = true; });
  await idle();
  w.port(a).frozen = false;
  await idle();
  assert.equal(started, false, "the first request is gone");
  w.again();
  await idle();
  assert.equal(started, true);
});

test("tab owner: a holder that cannot keep its progress refuses, and says so", async () => {
  const w = world();
  const a = w.owner(), b = w.owner();
  let started = false, refused = 0, ok = false;
  await a.claim();
  a.onRelease(() => ({ ok }));
  b.takeOver(() => refused++).then(() => { started = true; });
  await idle();
  assert.deepEqual([started, refused], [false, 1]);
  assert.equal(w.asking.size, 0, "a refused tab waits for the next click");
  ok = true;
  b.takeOver(() => refused++);
  await idle();
  assert.deepEqual([started, refused], [true, 1]);
});

test("tab owner: a holder whose stop handler throws keeps the farm", async () => {
  const w = world();
  const a = w.owner(), port = w.port(a), b = w.owner();
  let started = false;
  await a.claim();
  a.onRelease(() => { throw new Error("boom"); });
  const deliver = port.onmessage;
  port.onmessage = event => { try { deliver(event); } catch {} };
  b.takeOver().then(() => { started = true; });
  await idle();
  assert.equal(started, false);
  assert.equal(w.locks.held, true);
});

test("tab owner: a tab that has not started its game does not hand the farm on", async () => {
  const w = world();
  const a = w.owner(), b = w.owner();
  let started = false;
  await a.claim();
  b.takeOver().then(() => { started = true; });
  await idle();
  assert.equal(started, false);
});

test("tab owner: the new holder waits for the announced save to reach its storage", async () => {
  const channel = hub(), locks = fakeLocks();
  let disk = "old", reads = 0;
  const every = () => () => {};
  const a = adapter.createTabOwner({ locks, channel: channel(), readDisk: () => disk, delay: soon, every });
  const b = adapter.createTabOwner({
    locks, channel: channel(), delay: soon, every,
    readDisk: () => { if (++reads === 5) disk = "final"; return disk; }
  });
  await a.claim();
  a.onRelease(() => ({ ok: true, raw: "final" }));
  await b.takeOver();
  assert.equal(disk, "final");
});

// --- Two real pages ---

test("tab pages: the old tab writes its last state, then stops for good; the new one continues it", async () => {
  const w = world();
  const a = w.owner(), b = w.owner();
  await a.claim();
  const first = open(w, { tab: a });
  playRound(w, first);
  // Not saved by any action: only the handover write can carry it.
  first.S().coins += 1000;
  const expected = progress(first.S());
  await b.takeOver();
  assert.deepEqual(progress(w.disk()), expected);
  assert.equal(first.lost(), true);
  assert.equal(first.looping(), false);
  assert.match(first.el("tabText").textContent, /başka bir sekmede devam ediliyor/);

  const second = open(w, { tab: b, seed: [9, 9] });
  assert.deepEqual(second.S().rng.seed, [1, 2], "the farm keeps its seed");
  playRound(w, second);
  const after = w.raw(), count = w.writes.length;
  const imported = tryToWrite(w, first);
  assert.equal(imported.ok, false);
  assert.equal(w.raw(), after);
  assert.equal(w.writes.length, count);
  for (let i = 1; i < w.writes.length; i++) {
    assert.ok(notBehind(w.writes[i].rng.streams, w.writes[i - 1].rng.streams), `write ${i} moved a counter back`);
  }
  first.click("btnTab");
  assert.equal(first.reloads, 1);
  first.dispose(); second.dispose();
});

test("tab pages: a farm halted at boot is handed on without a write", async () => {
  const streams = { world: LIMIT, orders: 0, quests: 0, evolution: 0, harvest: 0, plant: 0 };
  const saved = {
    ...fixture("level-10.json"), lastSeen: T0 - 3_600_000, lastPass: T0 - 3_600_000,
    rng: { v: 1, alg: "philox4x32-10/kf1", origin: "fresh", epoch: 0, seed: [11, 22], streams, history: [] }
  };
  const w = world(saved);
  const a = w.owner(), b = w.owner();
  await a.claim();
  const first = open(w, { tab: a });
  assert.equal(first.el("rngModal").classList.contains("on"), true);
  await b.takeOver();
  assert.equal(w.writes.length, 0);
  assert.equal(first.lost(), true);
  first.click("btnRng");
  assert.equal(w.writes.length, 0);
  assert.equal(first.S().rng.epoch, 0, "no new sequence in a tab that lost the farm");
  assert.equal(first.el("rngModal").classList.contains("on"), true);
  first.dispose();
});

test("tab pages: when the last write fails the old tab keeps the farm and keeps playing", async () => {
  const w = world();
  const a = w.owner(), b = w.owner();
  await a.claim();
  const first = open(w, { tab: a });
  let started = false, refused = 0;
  w.storage._failOnSet.value = true;
  b.takeOver(() => refused++).then(() => { started = true; });
  await idle();
  assert.deepEqual([started, refused, first.lost(), first.looping()], [false, 1, false, true]);
  w.storage._failOnSet.value = false;
  assert.equal(first.kf.api.save().ok, true);
  first.dispose();
});

test("tab pages: leaving the page stops its writes and frees the farm; a restored page reloads", async () => {
  const w = world();
  const a = w.owner(), b = w.owner();
  await a.claim();
  const first = open(w, { tab: a });
  first.dispatchWindow("pagehide");
  await idle();
  assert.equal(w.locks.held, false);
  assert.equal(await b.claim(), "held");
  const count = w.writes.length, kept = w.raw();
  tryToWrite(w, first);
  assert.equal(w.writes.length, count);
  assert.equal(w.raw(), kept, "nothing was removed either");
  first.dispatchWindow("pageshow", { persisted: false });
  assert.equal(first.reloads, 0);
  first.dispatchWindow("pageshow", { persisted: true });
  assert.equal(first.reloads, 1);
  first.dispose();
});

test("tab pages: leaving the page first writes what is only in memory, once", async () => {
  const w = world();
  const a = w.owner(), b = w.owner();
  await a.claim();
  const first = open(w, { tab: a });
  playRound(w, first);
  first.S().coins += 1000;
  w.clock.ms += 5000;
  const count = w.writes.length, expected = progress(first.S());
  first.dispatchWindow("pagehide");
  assert.equal(w.writes.length, count + 1);
  assert.deepEqual(progress(w.disk()), expected);
  assert.equal(w.disk().lastSeen, w.clock.ms);
  await idle();
  assert.equal(await b.claim(), "held");
  first.dispatchWindow("pagehide");
  assert.equal(w.writes.length, count + 1, "a tab that left writes nothing more");
  first.dispose();
});

test("tab pages: a page that may not write does not write on the way out either", async () => {
  const away = { ...fixture("level-10.json"), lastSeen: T0 - 7_200_000, lastPass: T0 - 7_200_000 };
  const spent = { v: 1, alg: "philox4x32-10/kf1", origin: "migrated", epoch: 2, seed: [11, 22], history: [],
    streams: { ...Object.fromEntries(Object.keys(STREAM_IDS).map(name => [name, 0])), orders: LIMIT - 100 } };
  const cases = {
    "unreadable save": { raw: "{broken" },
    "halted at boot": { save: { ...away, rng: spent } },
    "halted during play": { save: fixture("level-10.json"), then: g => { g.S().rng.streams.plant = LIMIT - 10; g.click("qPlant"); } },
    "another tab wrote": { save: fixture("level-10.json"), then: (g, w) => { g.S().coins += 1; w.storage.setItem(FARM_KEY, JSON.stringify({ kfStore: 2, legacy: null, save: "{}" })); } }
  };
  for (const [name, { raw, save, then }] of Object.entries(cases)) {
    const w = world(save);
    if (raw) w.storage.setItem(KEY, raw);
    const a = w.owner();
    await a.claim();
    const g = open(w, { tab: a });
    then?.(g, w);
    if (name.startsWith("halted")) assert.equal(g.el("rngModal").classList.contains("on"), true, name);
    const before = w.storage.getItem(FARM_KEY);
    g.S().coins += 1000;
    w.clock.ms += 5000;
    g.dispatchWindow("pagehide");
    assert.equal(w.storage.getItem(FARM_KEY), before, name);
    await idle();
    assert.equal(w.locks.held, false, `${name}: the farm is freed all the same`);
    g.dispose();
  }
});

// --- The fence alone: no locks, or an older release open in another tab ---

test("tab pages without locks: the tab that falls behind stops at its next own save", () => {
  const w = world(fixture("level-10.json"));
  const stale = open(w), live = open(w);
  playRound(w, live);
  const kept = w.raw();
  stale.tickFor(600);
  assert.equal(stale.lost(), true, "an automatic save met the fence");
  assert.equal(stale.looping(), false);
  assert.match(stale.el("tabText").textContent, /bu sekmenin dışında değişti/);
  assert.equal(w.raw(), kept);
  tryToWrite(w, stale);
  assert.equal(w.raw(), kept);
  stale.dispose(); live.dispose();
});

test("tab pages without locks: import and reset in an old tab change neither the disk nor the tab", () => {
  for (const action of ["import", "reset"]) {
    const w = world();
    const stale = open(w);
    stale.kf.api.save();
    const live = open(w);
    playRound(w, live);
    const kept = w.raw(), shown = JSON.stringify(stale.S());
    if (action === "import") {
      const code = Buffer.from(JSON.stringify(fixture("level-10.json"))).toString("base64");
      assert.equal(stale.kf.api.importSaveCode(code).ok, false);
    } else {
      stale.click("btnReset");
      stale.click("btnReset");
    }
    assert.equal(w.raw(), kept, action);
    assert.equal(JSON.stringify(stale.S()), shown, action);
    assert.equal(stale.lost(), true, action);
    stale.dispose(); live.dispose();
  }
});

test("tab pages without locks: two tabs opened together keep one line of counters", () => {
  const w = world(fixture("level-10.json"));
  const one = open(w), two = open(w, { seed: [7, 7] });
  for (let i = 0; i < 3; i++) { playRound(w, one); playRound(w, two); }
  assert.deepEqual([one.lost(), two.lost()].sort(), [false, true]);
  for (let i = 1; i < w.writes.length; i++) {
    assert.ok(notBehind(w.writes[i].rng.streams, w.writes[i - 1].rng.streams), `write ${i} moved a counter back`);
  }
  one.dispose(); two.dispose();
});

test("tab pages without locks: a save that changes during boot is not written over", () => {
  // An hour away with a ripe plot: boot writes the offline return, then opens its window.
  const base = fixture("level-10.json");
  base.plots[0] = { open: true, crop: "carrot", at: T0 - 3_600_000, dur: 1000, wet: false };
  const away = { ...base, lastSeen: T0 - 3_600_000, lastPass: T0 - 3_600_000 };
  const w = world(away);
  const other = JSON.stringify({ ...away, coins: 987654 });
  const read = w.storage.getItem.bind(w.storage);
  let written = false;
  // The boot load looks for the farm first; another tab of this release creates it right after.
  w.storage.getItem = k => {
    const value = read(k);
    if (k === FARM_KEY && !written) { written = true; w.storage.setItem(FARM_KEY, JSON.stringify({ kfStore: 2, legacy: null, save: other })); }
    return value;
  };
  const g = open(w);
  assert.equal(w.raw(), other);
  assert.equal(g.lost(), true);
  assert.equal(g.looping(), false);
  assert.equal(g.el("offlineModal").classList.contains("on"), true, "boot went on and opened its own window");
  // A boolean, so that a failure does not try to print two whole documents.
  assert.ok(g.document.activeElement === g.el("btnTab"), "the warning keeps the keyboard");
  g.tickFor(600);
  tryToWrite(w, g);
  assert.equal(w.raw(), other);
  g.dispose();
});

test("tab pages: a halt during play is saved before the farm is handed on, or the handover is refused", async () => {
  const w = world(fixture("level-10.json"));
  const a = w.owner(), b = w.owner();
  await a.claim();
  const first = open(w, { tab: a });
  first.S().rng.streams.plant = LIMIT - 10;
  first.S().coins += 1000;
  const coins = first.S().coins;
  w.storage._failOnSet.value = true;
  first.click("qPlant");
  assert.equal(first.el("rngModal").classList.contains("on"), true);
  let started = false;
  b.takeOver().then(() => { started = true; });
  await idle();
  assert.equal(started, false, "the halt's own save failed and so does the handover");
  w.storage._failOnSet.value = false;
  b.takeOver();
  await idle();
  assert.equal(started, true);
  assert.equal(w.disk().coins, coins);
  assert.equal(w.disk().rng.streams.plant, LIMIT - 10);
  first.dispose();
});

// --- The gate before the game starts ---

test("tab gate: a tab without the farm does not start; one click or two start it once", async () => {
  const w = world();
  const host = open(w);
  let started = 0, asked = 0, grant, refuse;
  const tab = {
    claim: () => Promise.resolve("busy"),
    takeOver: onRefused => { asked++; refuse = onRefused; return waiting; }
  };
  const waiting = new Promise(resolve => { grant = resolve; });
  const gated = () => host.document.documentElement.classList.contains("tab-gate");
  let gatedAtStart = null;
  await host.window.__KF_SINGLE_TAB__(tab, () => { started++; gatedAtStart = gated(); });
  assert.equal(host.lost(), true);
  assert.equal(gated(), true, "the unloaded farm is hidden");
  assert.equal(host.el("btnTab").textContent, "Bu sekmede oyna");
  assert.equal(started, 0);
  host.click("btnTab");
  host.click("btnTab");
  assert.match(host.el("tabText").textContent, /durması bekleniyor/);
  refuse();
  assert.equal(host.el("tabText").textContent, "Diğer sekme ilerlemeni kaydedemediği için devretmedi. O sekmeye dönüp ekrandaki uyarıyı izle; kaydedilmemiş ilerlemen kaybolabilir.");
  assert.equal(gated(), true, "still hidden after a refusal");
  grant(true);
  await idle();
  assert.deepEqual([started, asked, host.lost()], [1, 2, false]);
  assert.equal(gatedAtStart, false, "the farm is visible by the time the game starts");
  await host.window.__KF_SINGLE_TAB__({ claim: () => Promise.resolve("held") }, () => { started++; gatedAtStart = gated(); });
  assert.deepEqual([started, gatedAtStart, gated()], [2, false, false], "the owning tab is never hidden");
  host.dispose();
});

test("tab gate: a failed lock request does not open the game, and retrying asks again", async () => {
  const w = world();
  const host = open(w);
  let started = 0, claims = 0;
  const tab = { claim: () => Promise.resolve(++claims < 3 ? "error" : "held") };
  await host.window.__KF_SINGLE_TAB__(tab, () => { started++; });
  assert.equal(started, 0);
  assert.equal(host.lost(), true);
  assert.equal(host.document.documentElement.classList.contains("tab-gate"), true);
  assert.equal(host.el("tabText").textContent, "Çiftlik güvenle açılamadı. Diğer oyun sekmelerini kapatıp yeniden dene.");
  assert.equal(host.el("btnTab").textContent, "Yeniden dene");
  host.click("btnTab");
  await idle();
  assert.equal(started, 0);
  host.click("btnTab");
  await idle();
  assert.deepEqual([started, claims, host.lost()], [1, 3, false]);
  host.dispose();
});

test("tab gate: without Web Locks the game opens only after the player accepts, every time", async () => {
  const w = world();
  const host = open(w);
  let started = 0;
  for (let visit = 1; visit <= 2; visit++) {
    await host.window.__KF_SINGLE_TAB__({ claim: () => Promise.resolve("unsupported") }, () => { started++; });
    assert.equal(started, visit - 1, "not before the click");
    assert.equal(host.el("tabText").textContent, "Bu tarayıcı ikinci sekmeyi tam engelleyemiyor. Oyunu yalnız bu sekmede açık tut.");
    assert.equal(host.el("btnTab").textContent, "Yine de aç");
    host.click("btnTab");
    host.click("btnTab");
    assert.equal(started, visit);
    assert.equal(host.lost(), false);
  }
  host.dispose();
});

test("tab gate: the page hides the whole game in a waiting tab, and only there", () => {
  const html = fs.readFileSync(path.join(import.meta.dirname, "..", "index.html"), "utf8");
  assert.match(html, /\n\.tab-gate main\{display:none\}\n/);
  const game = html.slice(html.indexOf("<main>"), html.indexOf("</main>"));
  for (const id of ["coins", "field", "msg"]) assert.match(game, new RegExp(`id="${id}"`), `${id} is inside main`);
  assert.equal(game.includes("tabModal"), false, "the waiting card is outside main");
});
