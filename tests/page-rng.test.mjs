// KF-03D.3: the real page in seeded mode: seed preparation, save/load continuity, the G11 order
// (a refused rng block is handled before the first write), the halt modal and the one-time notice.
// Expected seeds are the Random123 C reference's (tests/fixtures/rng-vectors.json); expected draws
// come from tests/helpers/philox-oracle.mjs. Nothing is recorded from the code under test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMemoryStorage, createMulberry32, farmText, onFarmWrite } from "./helpers/game-harness.mjs";
import { drawOf } from "./helpers/philox-oracle.mjs";
import * as saveState from "../src/core/save-state.mjs";
import * as gameFlow from "../src/core/game-flow.mjs";
import { RngExhaustedError } from "../src/core/rng.mjs";

const FIXTURES = path.join(import.meta.dirname, "fixtures/saves");
const V = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/rng-vectors.json"), "utf8"));
const fixture = file => JSON.parse(fs.readFileSync(path.join(FIXTURES, file), "utf8"));
const reference = file => V.states.find(s => s.file === file);
const KEY = saveState.SAVE_STORAGE_KEY;
const T0 = 1_760_000_000_000;
const LIMIT = 2 ** 52, MAX_EPOCH = 0xffffffff;
const STREAMS = ["world", "orders", "quests", "evolution", "harvest", "plant"];
const counters = (value = 0) => Object.fromEntries(STREAMS.map(name => [name, value]));
const block = (extra = {}) => ({
  v: 1, alg: "philox4x32-10/kf1", origin: "fresh", epoch: 0, seed: [11, 22], streams: counters(), history: [], ...extra
});
const CHANGED = "Bundan sonraki rastgele olayların sırası değişebilir.";
const NOTICE = `Çiftliğin korundu. ${CHANGED}`;
const UNSAVED = "Dikkat: Son ilerlemen henüz kaydedilemedi.";
const LIMIT_TEXT = "Çiftliğindeki rastgele olayları yönetmek için yeni bir başlangıç gerekiyor.";
const FAULT_TEXT = "Oyunda beklenmedik bir sorun oluştu. Kaydedilmemiş ilerlemen kaybolabilir. Sayfayı yenileyince son başarılı kaydından devam edersin.";
const json = JSON.stringify;
const clone = v => JSON.parse(json(v));
const farm = state => { const { rng, lastSeen, ...rest } = clone(state); return rest; };

/** A page as a player gets it: no injected gameplay source. Every storage write is kept. */
function open({ save, storage, at = T0, seed = [1, 2], clock = { ms: at }, tab, ...options } = {}) {
  storage ??= createMemoryStorage(save === undefined ? {} : { [KEY]: typeof save === "string" ? save : json(save) });
  const writes = [];
  onFarmWrite(storage, text => writes.push(JSON.parse(text)));
  const g = loadGame({ storage, seeded: true, env: { nowMs: () => clock.ms, seedWords: () => [...seed], visualRandom: createMulberry32(3), tab }, ...options });
  g.writes = writes;
  g.clock = clock;
  g.S = () => g.kf.getState();
  g.el = id => g.document.getElementById(id);
  g.shown = () => g.el("rngModal").classList.contains("on");
  g.looping = () => g.kf.getBootInfo().activeLoop;
  g.disk = () => JSON.parse(farmText(storage));
  g.raw = () => farmText(storage);
  g.click = id => g.el(id).onclick({ target: g.el(id) });
  return g;
}
const using = (g, fn) => { try { return fn(g); } finally { g.dispose(); } };

/** A saved farm that says when it was last seen, so loading it later is an offline return. */
const savedAt = (file, extra = {}, at = T0) => ({ ...fixture(file), lastSeen: at, lastPass: at, ...extra });

function play(g, steps) {
  const api = g.kf.api;
  for (let i = 0; i < steps; i++) {
    g.clock.ms += 1100;
    if (i % 40 === 0) { g.click("qPlant"); g.click("qWater"); }
    if (i % 40 === 30) g.click("qHarvest");
    api.tick();
  }
}

// --- Preparation: new farm, migration, refused block ---

test("page rng: a new farm gets a fresh sequence from the entry port", () => {
  using(open({ seed: [5, 6] }), g => {
    const rng = g.S().rng;
    assert.deepEqual(rng.seed, [5, 6]);
    assert.equal(rng.origin, "fresh");
    assert.equal(rng.epoch, 0);
    assert.deepEqual(rng.history, []);
    assert.ok(rng.streams.world > 0, "the first hot crops were drawn");
    assert.equal(g.el("msg").textContent.includes("rastgelelik"), false);
  });
});

test("page rng: without crypto the fallback seeds a new farm, and only then is Math.random used", () => {
  let calls = 0;
  const g = loadGame({ seeded: true, random: () => { calls++; return 0.25; } });
  try {
    for (let i = 0; i < 100; i++) { g.advance(5000); g.kf.api.tick(); }
    assert.equal(calls, 1, "one line of the seed entry port");
    assert.equal(g.kf.getState().rng.seed[1], 0x40000000);
  } finally { g.dispose(); }
});

test("page rng: a save without the field gets the reference migration seed and keeps the farm", () => {
  for (const { file, migrate } of V.states) {
    const stored = savedAt(file);
    using(open({ save: stored }), g => {
      assert.deepEqual(g.S().rng.seed, migrate, file);
      assert.equal(g.S().rng.origin, "migrated");
      assert.equal(g.S().rng.epoch, 0);
      assert.deepEqual(g.S().rng.history, []);
      assert.equal(g.el("msg").textContent.includes("rastgelelik"), false, "migration is not announced");
    });
    // Loaded and closed without saving: the next visit derives the same seed.
    using(open({ save: stored, at: T0 + 90_000 }), g => assert.deepEqual(g.S().rng.seed, migrate, `${file} again`));
  }
});

test("page rng: the draws of a played farm are the reference sequence of its seed", () => {
  const stored = savedAt("level-10.json", { rng: block({ seed: [11, 22] }) });
  using(open({ save: stored }), g => {
    play(g, 200);
    const used = g.S().rng.streams;
    for (const stream of ["world", "orders", "plant", "harvest"]) assert.ok(used[stream] > 0, stream);
    // The next draw of each stream is the next value of the reference sequence.
    const ports = gameFlow.createStreamPorts(() => g.S().rng);
    for (const stream of STREAMS) {
      const n = used[stream];
      assert.equal(ports[stream](), drawOf([11, 22], stream, n), `${stream} ${n}`);
    }
  });
});

test("page rng: compatibility mode creates no rng field", () => {
  const g = loadGame({ seed: 4, compat: true });
  try {
    g.kf.api.tick();
    g.kf.api.save();
    assert.equal("rng" in JSON.parse(farmText(g.storage)), false);
  } finally { g.dispose(); }
});

test("page rng: a page loaded without options runs as a player gets it, unless the run is compatibility", () => {
  const g = loadGame();
  try { assert.equal("rng" in g.kf.getState(), process.env.KF_RNG_MODE !== "compat"); } finally { g.dispose(); }
});

// --- Continuity ---

test("page rng: save and reload continues exactly as a run that never stopped", () => {
  const stored = savedAt("steward-farm.json");
  const straight = open({ save: stored });
  play(straight, 300);
  straight.kf.api.tick();
  play(straight, 300);
  straight.kf.api.save();

  const clock = { ms: T0 };
  const first = open({ save: stored, clock });
  play(first, 300);
  first.kf.api.save();
  const storage = createMemoryStorage({ [KEY]: first.raw() });
  first.dispose();
  const second = open({ storage, clock });
  play(second, 300);
  second.kf.api.save();

  assert.ok(second.S().rng.streams.harvest > 0 && second.S().rng.streams.orders > 0);
  assert.deepEqual(second.S().rng, straight.S().rng);
  assert.deepEqual(saveState.decodeSaveCode(second.kf.api.exportSaveCode()).parsed, saveState.decodeSaveCode(straight.kf.api.exportSaveCode()).parsed);
  straight.dispose();
  second.dispose();
});

test("page rng: an exported code continues the same sequences in another browser", () => {
  const clock = { ms: T0 };
  const source = open({ save: savedAt("level-50.json"), clock });
  play(source, 200);
  const code = source.kf.api.exportSaveCode();
  const target = open({ clock, seed: [9, 9] });
  const res = target.kf.api.importSaveCode(code);
  assert.equal(res.ok && res.persisted, true);
  assert.equal(res.reseeded, undefined);
  assert.deepEqual(target.S().rng, source.S().rng);
  play(source, 100);
  const rest = { ms: clock.ms - 110_000 };
  target.clock.ms = rest.ms;
  play(target, 100);
  assert.deepEqual(target.S().rng, source.S().rng);
  source.dispose();
  target.dispose();
});

test("page rng: an imported old save is migrated at once, and a reset starts a new sequence", () => {
  using(open({ seed: [5, 6] }), g => {
    const res = g.kf.api.importSaveCode(saveState.encodeSaveCode(savedAt("level-10.json")));
    assert.equal(res.ok, true, res.error);
    assert.equal(res.reseeded, undefined);
    assert.deepEqual(g.writes.at(-1).rng.seed, reference("level-10.json").migrate);
    g.kf.api.performFullReset();
    assert.deepEqual(g.S().rng.seed, [5, 6]);
    assert.equal(g.S().rng.origin, "fresh");
    assert.deepEqual(g.disk().rng.history, []);
  });
});

test("page rng: unknown stream names survive play, save and reload", () => {
  const streams = { ...counters(), "npc:7": 41 };
  const clock = { ms: T0 };
  const g = open({ save: savedAt("level-10.json", { rng: block({ streams }) }), clock });
  play(g, 100);
  g.kf.api.save();
  const storage = createMemoryStorage({ [KEY]: g.raw() });
  g.dispose();
  using(open({ storage, clock }), h => {
    assert.equal(h.S().rng.streams["npc:7"], 41);
    assert.deepEqual(h.S().rng.seed, [11, 22]);
  });
});

test("page rng: an unreadable save is left on disk while the game runs on a fresh sequence", () => {
  using(open({ save: "{bozuk" }), g => {
    play(g, 50);
    assert.equal(g.raw(), "{bozuk");
    assert.ok(g.S().rng.streams.orders >= 0);
  });
});

// --- G11: the refused block is handled before the first write ---

const broken = () => block({ seed: "x", epoch: "y" }); // nothing to verify: the count restarts at 1

function assertEveryWriteCarriesTheBreak(writes, seed) {
  assert.ok(writes.length > 0);
  for (const [i, write] of writes.entries()) {
    assert.ok(write.rng, `write ${i} has rng`);
    assert.equal(write.rng.history[0].reason, "corrupt", `write ${i}`);
    assert.deepEqual(write.rng.seed, seed, `write ${i}`);
  }
}

test("page rng G11: at boot, the offline return is already saved with the new sequence", () => {
  const stored = savedAt("steward-farm.json", { rng: broken() }, T0 - 7_200_000);
  using(open({ save: stored }), g => {
    assertEveryWriteCarriesTheBreak(g.writes, g.S().rng.seed);
    assert.notDeepEqual(g.S().rng.seed, [1, 2]);
    assert.deepEqual(g.S().rng.history[0], { epoch: 1, reason: "corrupt", alg: "philox4x32-10/kf1", at: T0, ack: true, countReset: true });
    play(g, 100);
    g.kf.api.save();
    assertEveryWriteCarriesTheBreak(g.writes, g.S().rng.seed);
  });
});

test("page rng G11: the new seed is the reference one, for a corrupt and an unsupported block", () => {
  for (const { file, corrupt1, unsupported3 } of V.states) {
    using(open({ save: savedAt(file, { rng: broken() }) }), g => {
      assertEveryWriteCarriesTheBreak(g.writes, corrupt1);
    });
    using(open({ save: savedAt(file, { rng: { v: 9, alg: "other", epoch: 2 } }) }), g => {
      assert.deepEqual(g.S().rng.seed, unsupported3, file);
      assert.equal(g.writes[0].rng.epoch, 3);
      assert.equal(g.writes[0].rng.history[0].alg, "other");
      assert.equal(g.writes[0].rng.history[0].countReset, undefined);
    });
  }
});

test("page rng G11: an import of a broken block writes nothing without the break", () => {
  using(open({ seed: [5, 6] }), g => {
    const before = g.writes.length;
    const res = g.kf.api.importSaveCode(saveState.encodeSaveCode(savedAt("level-10.json", { rng: broken() })));
    assert.equal(res.ok && res.persisted, true);
    assert.equal(res.reseeded, true);
    assertEveryWriteCarriesTheBreak(g.writes.slice(before), reference("level-10.json").corrupt1);
  });
});

test("page rng G11: if the first write fails, the next visit derives the same sequence and tells again", () => {
  const stored = savedAt("level-10.json", { rng: broken() });
  const storage = createMemoryStorage({ [KEY]: json(stored) }, { failOnSet: true });
  const first = open({ storage });
  assert.equal(first.raw(), json(stored), "nothing was written");
  assert.equal(first.S().rng.history[0].ack, false, "not marked as told when that cannot be saved");
  assert.equal(first.el("msg").textContent, `${CHANGED} ${UNSAVED}`, "no claim that the farm was kept");
  first.click("btnSettings");
  assert.equal(first.el("saveStatus").textContent, `${CHANGED} ${UNSAVED}`);
  // Once a write succeeds the farm is on disk, and the settings line may say so.
  storage._failOnSet.value = false;
  assert.equal(first.kf.api.save().ok, true);
  first.click("btnSettings");
  assert.equal(first.el("saveStatus").textContent, NOTICE);
  storage._failOnSet.value = true;
  first.dispose();
  storage._failOnSet.value = false;
  using(open({ storage }), g => {
    assert.deepEqual(g.disk().rng.seed, reference("level-10.json").corrupt1);
    assert.equal(g.el("msg").textContent, NOTICE);
  });
});

test("page rng G11: at the last epoch nothing is written until the player agrees", () => {
  const stored = savedAt("steward-farm.json", { rng: broken(), hen: { own: true, eggs: 0, last: T0 - 7_200_000 } }, T0 - 7_200_000);
  stored.rng = { v: 9, alg: "other", epoch: MAX_EPOCH };
  const storage = createMemoryStorage({ [KEY]: json(stored) });
  using(open({ storage }), g => {
    assert.equal(g.shown(), true);
    assert.equal(g.looping(), false);
    assert.equal(g.el("rngText").textContent, LIMIT_TEXT);
    g.kf.api.tick();
    g.click("qPlant");
    assert.equal(g.kf.api.save().ok, false);
    g.kf.api.switchTab("shop");
    assert.equal(g.writes.length, 0);
    assert.equal(g.raw(), json(stored));
    assert.equal("rng" in g.S(), false);
    const eggs = g.S().hen.eggs;

    g.click("btnRng");
    assert.equal(g.shown(), false);
    assert.equal(g.looping(), true);
    assert.equal(g.disk().rng.epoch, 1);
    assert.equal(g.disk().rng.history[0].countReset, true);
    assert.ok(g.S().hen.eggs > eggs);
    assert.ok(g.el("offlineModal").classList.contains("on"), "the offline return happened after consent");
    for (const write of g.writes) assert.equal(write.rng.history[0].reason, "unsupported");
    assert.equal(g.el("msg").textContent, NOTICE);
  });
});

test("page rng G11: an import at the last epoch is not saved before consent", () => {
  using(open({ seed: [5, 6] }), g => {
    g.kf.api.save();
    const onDisk = g.raw();
    const code = saveState.encodeSaveCode(savedAt("level-10.json", { rng: { v: 9, alg: "other", epoch: MAX_EPOCH } }));
    const res = g.kf.api.importSaveCode(code);
    assert.equal(res.ok, true);
    assert.equal(res.persisted, false);
    assert.equal(g.shown(), true);
    assert.equal(g.el("rngText").textContent, `${LIMIT_TEXT} Yüklediğin çiftlik, devam ettiğinde kaydedilecek.`);
    g.kf.api.tick();
    assert.equal(g.raw(), onDisk);
    g.click("btnRng");
    assert.equal(g.disk().xp, fixture("level-10.json").xp);
    assert.equal(g.disk().rng.epoch, 1);
    assert.equal(g.looping(), true);
  });
});

// --- Exhaustion ---

const spent = (stream = "world", extra = {}) =>
  block({ epoch: 2, origin: "migrated", streams: { ...counters(), [stream]: LIMIT - 100 }, ...extra });

test("page rng: while a boot halt is unresolved nothing is written, and the time away is paid in full", () => {
  // Passive income and a hen, so that two hours away are worth something.
  const earning = { up: { ...fixture("steward-farm.json").up, fund: 1 }, hen: { own: true, eggs: 0, last: T0 - 7_200_000 } };
  const away = extra => savedAt("steward-farm.json", { ...earning, rng: spent("orders", extra) }, T0 - 7_200_000);
  const unseen = [{ epoch: 2, reason: "corrupt", alg: "philox4x32-10/kf1", at: T0 - 7_200_000, ack: false }];
  const paid = history => {
    const stored = away({ history });
    const storage = createMemoryStorage({ [KEY]: json(stored) });
    return using(open({ storage }), g => {
      assert.equal(g.shown(), true);
      g.kf.api.switchTab("shop");
      g.click("btnMute");
      assert.equal(g.kf.api.save().ok, false);
      assert.equal(g.raw(), json(stored), "nothing written while halted");
      assert.doesNotMatch(g.el("msg").textContent + g.el("saveStatus").textContent, /değişebilir|kaydedilemedi/,
        "the notice waits for the halt to be resolved");
      g.click("btnRng");
      assert.equal(g.el("offlineModal").classList.contains("on"), true, "the time away is still reported");
      assert.equal(g.disk().lastSeen, T0);
      return g.S().coins;
    });
  };
  const control = paid([]);
  assert.ok(control > fixture("steward-farm.json").coins);
  assert.equal(paid(unseen), control);
});

test("page rng: an exhausted save halts at boot without writing, and every reload halts again", () => {
  const stored = savedAt("level-10.json", { rng: spent("orders") }, T0 - 7_200_000);
  const storage = createMemoryStorage({ [KEY]: json(stored) });
  for (const visit of [1, 2]) {
    using(open({ storage }), g => {
      assert.equal(g.shown(), true, `visit ${visit}`);
      assert.equal(g.looping(), false);
      assert.equal(g.el("btnRng").textContent, "Devam et");
      assert.equal(g.el("rngText").textContent, LIMIT_TEXT);
      const state = json(g.S());
      g.kf.api.tick();
      g.click("qPlant");
      g.click("qHarvest");
      g.click("btnClaimDaily");
      g.document.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
      assert.equal(g.shown(), true, "Escape does not close it");
      assert.equal(json(g.S()), state);
      assert.equal(g.raw(), json(stored), "nothing written");
    });
  }
});

test("page rng: consent reseeds once, with the reference seed, and the game goes on", () => {
  const stored = savedAt("level-10.json", { rng: spent("orders", { history: [] }) }, T0);
  using(open({ save: stored }), g => {
    const onClick = g.el("btnRng").onclick;
    g.click("btnRng");
    const rng = g.disk().rng;
    assert.equal(rng.epoch, 3);
    assert.deepEqual(rng.seed, reference("level-10.json").exhausted3);
    assert.equal(rng.history.length, 1);
    assert.equal(rng.history[0].reason, "exhausted");
    assert.equal(rng.history[0].ack, true);
    assert.equal(g.shown(), false);
    assert.equal(g.looping(), true);
    assert.equal(g.el("msg").textContent, NOTICE);
    const writes = g.writes.length;
    onClick();
    assert.equal(g.writes.length, writes, "a second click does nothing");
    assert.equal(g.S().rng.epoch, 3);
    play(g, 50);
    assert.ok(g.S().rng.streams.orders > 0 && g.S().rng.streams.orders < 1000);
  });
});

test("page rng: a halt during play saves once, stops the loop and reports once", () => {
  using(open({ save: savedAt("level-10.json") }), g => {
    g.S().rng.streams.plant = LIMIT - 10;
    const before = farm(g.S());
    const writes = g.writes.length;
    g.click("qPlant");
    assert.equal(g.writes.length, writes + 1);
    assert.equal(g.disk().rng.streams.plant, LIMIT - 10);
    assert.equal(g.disk().rng.epoch, 0);
    assert.equal(g.shown(), true);
    assert.equal(g.looping(), false);
    assert.deepEqual(farm(g.S()), before, "the action never started");
    g.el("rngText").textContent = "";
    g.click("qPlant");
    g.kf.api.tick();
    assert.equal(g.writes.length, writes + 1);
    assert.equal(g.el("rngText").textContent, "", "no second message");
  });
});

test("page rng: a halt that cannot be saved does not claim that it was", () => {
  const storage = createMemoryStorage({ [KEY]: json(savedAt("level-10.json")) });
  using(open({ storage }), g => {
    storage._failOnSet.value = true;
    g.S().rng.streams.plant = LIMIT - 10;
    g.click("qPlant");
    assert.equal(g.el("rngText").textContent, `${LIMIT_TEXT} ${UNSAVED}`);
    assert.doesNotMatch(g.el("rngText").textContent, /korundu|kayıtlı/);
  });
});

test("page rng: importing or resetting while halted releases the halt", () => {
  for (const release of [
    g => g.kf.api.importSaveCode(saveState.encodeSaveCode(savedAt("level-10.json"))),
    g => g.kf.api.performFullReset()
  ]) {
    using(open({ save: savedAt("level-50.json", { rng: spent("harvest") }) }), g => {
      assert.equal(g.shown(), true);
      release(g);
      assert.equal(g.shown(), false);
      assert.equal(g.looping(), true);
      play(g, 20);
      assert.ok(g.S().rng.streams.harvest < 1000);
    });
  }
});

test("page rng: an import while consent is pending lifts the save lock", () => {
  const waiting = savedAt("level-50.json", { rng: { v: 9, alg: "other", epoch: MAX_EPOCH } });
  using(open({ save: waiting }), g => {
    assert.equal(g.shown(), true);
    const res = g.kf.api.importSaveCode(saveState.encodeSaveCode(savedAt("level-10.json")));
    assert.equal(res.persisted, true);
    assert.equal(g.shown(), false);
    assert.equal(g.looping(), true);
    assert.deepEqual(g.disk().rng.seed, reference("level-10.json").migrate);
    assert.equal(g.kf.api.save().ok, true);
  });
});

test("page rng: after an import, a later halt is saved and consent brings no offline return", () => {
  using(open({ save: savedAt("level-50.json", { rng: spent("world") }) }), g => {
    const again = savedAt("steward-farm.json", { rng: spent("orders"), hen: { own: true, eggs: 0, last: T0 - 7_200_000 } }, T0 - 7_200_000);
    g.kf.api.importSaveCode(saveState.encodeSaveCode(again));
    const writes = g.writes.length;
    g.kf.api.tick();
    assert.equal(g.writes.length, writes + 1, "the halt after the import saves");
    g.click("btnRng");
    assert.equal(g.el("offlineModal").classList.contains("on"), false);
  });
});

test("page rng: after a mid-action failure nothing is written and the page asks for a reload", () => {
  const stored = savedAt("level-10.json", { rng: block() });
  stored.plots[0] = { open: true, crop: "wheat", at: 0, dur: 1, wet: false };
  let fail = false, harvestDraws = 0;
  const failing = {
    ...gameFlow,
    createStreamPorts(getRng) {
      const ports = gameFlow.createStreamPorts(getRng);
      return { ...ports, harvest: () => {
        if (fail && ++harvestDraws === 2) throw new RngExhaustedError("harvest", LIMIT);
        return ports.harvest();
      } };
    }
  };
  using(open({ save: stored, gameFlow: failing }), g => {
    let reloads = 0;
    g.window.location = { reload: () => reloads++ };
    g.kf.api.save();
    const onDisk = g.raw();
    const writes = g.writes.length;
    fail = true;
    g.kf.api.clickPlot(0);
    assert.equal(g.shown(), true);
    assert.equal(g.looping(), false);
    assert.equal(g.el("rngText").textContent, FAULT_TEXT);
    assert.equal(g.el("btnRng").textContent, "Devam et");
    assert.equal(g.kf.api.save().ok, false);
    g.kf.api.switchTab("shop");
    g.click("btnMute");
    g.kf.api.tick();
    assert.equal(g.writes.length, writes);
    assert.equal(g.raw(), onDisk);
    g.click("btnRng");
    assert.equal(reloads, 1);
    assert.equal(g.S().rng.epoch, 0, "no reseed after a fault");
  });
});

// --- Recovery from a stream that runs out inside an action (KF-03D T1) ---

const SAVE_FAILED = "Kayıt yazılamadı. Son başarılı kaydın korunuyor. Yer açıp yeniden dene; kaydedilmemiş ilerlemeni kaybetmemek için sayfayı kapatma.";
// No injection: one huge sale crosses so many levels that evolution draws more than RNG_RESERVE.
const hoard = () => savedAt("level-10.json", {
  rng: block({ epoch: 2, origin: "migrated", streams: { ...counters(), evolution: LIMIT - 4097 } }),
  inv: { ...fixture("level-10.json").inv, wheat: 3e11 }
});
const decoded = code => JSON.parse(Buffer.from(code, "base64").toString("utf8"));

/** A page stopped by that sale, with one completed action that never reached the disk. */
function stopped(extra) {
  const storage = createMemoryStorage({ [KEY]: json(hoard()) });
  const clock = { ms: T0 };
  const g = open({ storage, clock, ...extra });
  g.storage = storage;
  g.reloads = 0;
  g.window.location = { reload: () => { g.reloads++; } };
  g.kf.api.setSellMode("all");
  storage._failOnSet.value = true;
  g.click("qPlant");
  g.before = farm(g.S());
  storage._failOnSet.value = false;
  g.onDisk = g.raw();
  g.count = g.writes.length;
  clock.ms += 5000;
  g.kf.api.sellMarket("wheat");
  return g;
}

test("page rng recovery: the stuck sale is dropped, everything before it is kept, on a new sequence", () => {
  const g = stopped();
  assert.equal(g.shown(), true);
  assert.equal(g.looping(), false);
  assert.equal(g.el("rngText").textContent, LIMIT_TEXT);
  assert.equal(g.el("btnRng").textContent, "Devam et");
  assert.equal(g.kf.api.save().ok, false);
  assert.equal(g.raw(), g.onDisk, "the half-done sale never reaches the disk");

  g.click("btnRng");
  assert.equal(g.reloads, 1);
  assert.equal(g.writes.length, g.count + 1);
  const disk = g.disk();
  assert.deepEqual(farm(disk), g.before, "including what was only in memory");
  assert.equal(disk.lastSeen, T0, "lastSeen is not moved");
  assert.equal(disk.rng.epoch, 3);
  assert.equal(disk.rng.history[0].reason, "exhausted");
  assert.deepEqual(disk.rng.streams, counters());
  g.click("btnRng");
  g.kf.api.tick();
  g.dispatchWindow("pagehide", {});
  assert.equal(g.reloads, 1, "a second click does nothing");
  assert.equal(g.writes.length, g.count + 1);

  const same = stopped();
  same.click("btnRng");
  assert.deepEqual(same.disk().rng.seed, disk.rng.seed, "the same farm gives the same sequence");
  same.dispose();

  g.dispose();
  using(open({ storage: g.storage }), again => {
    assert.equal(again.shown(), false);
    assert.equal(again.el("saveStatus").textContent, NOTICE);
    again.kf.api.sellMarket("wheat");
    assert.equal(again.shown(), false);
    assert.equal(again.S().inv.wheat, 0, "the same sale now goes through");
  });
});

test("page rng recovery: a recovery that cannot be written stays, hands out its code and retries it", () => {
  const g = stopped();
  g.storage._failOnSet.value = true;
  g.click("btnRng");
  assert.equal(g.reloads, 0);
  assert.equal(g.shown(), true);
  assert.equal(g.el("rngText").textContent, SAVE_FAILED);
  assert.equal(g.el("btnRng").textContent, "Yeniden dene");
  assert.equal(g.el("rngCode").hidden, false);
  assert.equal(g.el("btnRngCopy").hidden, false);
  const code = g.el("rngCode").value;
  assert.deepEqual(farm(decoded(code)), g.before);
  using(open(), other => assert.equal(other.kf.api.importSaveCode(code).ok, true, "the game takes the code"));
  g.clock.ms += 60_000;
  g.click("btnRng");
  assert.equal(g.el("rngCode").value, code);
  assert.equal(g.raw(), g.onDisk);
  g.storage._failOnSet.value = false;
  g.click("btnRng");
  assert.equal(g.reloads, 1);
  assert.equal(g.raw(), Buffer.from(code, "base64").toString("utf8"), "the same bytes");
  g.dispose();
});

test("page rng recovery: what a tick had already saved is not taken back", () => {
  let armed = false, mark = 0, g;
  const failing = {
    ...gameFlow,
    createStreamPorts(getRng) {
      const ports = gameFlow.createStreamPorts(getRng);
      return { ...ports, world: () => {
        if (armed && g.writes.length > mark) throw new RngExhaustedError("world", LIMIT);
        return ports.world();
      } };
    }
  };
  const stored = savedAt("level-10.json", {
    rng: block({ streams: { ...counters(), world: LIMIT - 100_000 } }), seasonUntil: T0 + 1000, nextEv: T0 + 1000
  });
  g = open({ save: stored, gameFlow: failing });
  g.window.location = { reload() {} };
  const season = g.S().season;
  g.clock.ms += 2000;
  mark = g.writes.length;
  armed = true;
  g.kf.api.tick();
  assert.equal(g.shown(), true);
  assert.equal(g.disk().season, (season + 1) % 4);
  const coins = g.disk().coins;
  g.click("btnRng");
  assert.equal(g.disk().season, (season + 1) % 4);
  assert.equal(g.disk().coins, coins);
  assert.equal(g.disk().rng.epoch, 1);
  g.dispose();
});

// --- The one-time notice ---

test("page rng notice: once, kept in the settings line, gone after a reload", () => {
  const storage = createMemoryStorage({ [KEY]: json(savedAt("level-10.json", { rng: broken() })) });
  const clock = { ms: T0 };
  using(open({ storage, clock }), g => {
    assert.equal(g.el("msg").textContent, NOTICE);
    assert.equal(g.disk().rng.history[0].ack, true);
    assert.doesNotMatch(NOTICE, /\d|seed|epoch/);
    g.click("btnSettings");
    assert.equal(g.el("saveStatus").textContent, NOTICE);
  });
  using(open({ storage, clock }), g => {
    assert.notEqual(g.el("msg").textContent, NOTICE);
    g.click("btnSettings");
    assert.equal(g.el("saveStatus").textContent, "");
  });
});

test("page rng notice: none for a valid block, a migration, a new farm or a reset", () => {
  for (const save of [undefined, savedAt("level-10.json"), savedAt("level-10.json", { rng: block() })]) {
    using(open({ save }), g => {
      assert.notEqual(g.el("msg").textContent, NOTICE);
      g.kf.api.performFullReset();
      assert.notEqual(g.el("msg").textContent, NOTICE);
    });
  }
});

test("page rng notice: an import of a broken block shows it in both lines, without new elements", () => {
  using(open({ seed: [5, 6] }), g => {
    const count = () => g.document.body.children.length;
    const elements = count();
    g.el("saveBox").value = saveState.encodeSaveCode(fixture("rng-bad-stream-name.json"));
    g.click("btnImport");
    assert.equal(g.el("saveStatus").textContent, `Kayıt başarıyla yüklendi! ${NOTICE}`);
    assert.equal(g.el("msg").textContent, NOTICE);
    assert.equal(count(), elements);
  });
});

test("page rng notice: an import or a reset drops the notice about the replaced farm", () => {
  for (const replace of [
    g => g.kf.api.importSaveCode(saveState.encodeSaveCode(savedAt("level-50.json"))),
    g => g.kf.api.performFullReset()
  ]) {
    using(open({ save: savedAt("level-10.json", { rng: broken() }) }), g => {
      replace(g);
      g.click("btnSettings");
      assert.equal(g.el("saveStatus").textContent, "");
    });
  }
});

// --- Storage failures and lost actions, as a player meets them ---

test("page rng: unreadable storage is never written, and nothing is announced", () => {
  const storage = createMemoryStorage();
  let writes = 0;
  storage.getItem = () => { throw new Error("SecurityError"); };
  storage.setItem = () => { writes++; };
  const g = loadGame({ storage, seeded: true, env: { nowMs: () => T0, seedWords: () => [5, 6] } });
  try {
    for (let i = 0; i < 20; i++) g.kf.api.tick();
    assert.equal(g.kf.api.save().blocked, true);
    assert.equal(writes, 0);
    assert.deepEqual(g.kf.getState().rng.seed, [5, 6]);
    assert.notEqual(g.document.getElementById("msg").textContent, NOTICE);
  } finally { g.dispose(); }
});

test("page rng: a reset writes the new sequence in one write and removes nothing", () => {
  const storage = createMemoryStorage({ [KEY]: json(savedAt("level-10.json")) }, { failOnRemove: true });
  using(open({ storage, seed: [5, 6] }), g => {
    const writes = g.writes.length;
    g.kf.api.performFullReset();
    assert.deepEqual(g.disk().rng.seed, [5, 6]);
    assert.equal(g.disk().xp, 0);
    assert.equal(g.writes.length - writes, 2, "the new farm, then the ordinary save after the screen is rebuilt");
    assert.deepEqual(g.writes[writes].rng.seed, [5, 6]);
    assert.equal(g.writes[writes].xp, 0);
  });
});

test("page rng: a reset that cannot be written keeps the farm and its sequence", () => {
  const storage = createMemoryStorage({ [KEY]: json(savedAt("level-10.json")) });
  using(open({ storage, seed: [5, 6] }), g => {
    const before = { seed: [...g.S().rng.seed], xp: g.S().xp, disk: g.raw() };
    storage._failOnSet.value = true;
    g.kf.api.performFullReset();
    assert.deepEqual(g.S().rng.seed, before.seed);
    assert.equal(g.S().xp, before.xp);
    assert.equal(g.raw(), before.disk);
  });
});

test("page rng G11: an import that cannot be written keeps the break for the next write and visit", () => {
  const storage = createMemoryStorage({ [KEY]: json(savedAt("level-50.json")) });
  const first = open({ storage });
  storage._failOnSet.value = true;
  const onDisk = first.raw();
  const res = first.kf.api.importSaveCode(saveState.encodeSaveCode(savedAt("level-10.json", { rng: broken() })));
  assert.equal(res.ok, true);
  assert.equal(res.persisted, false);
  assert.equal(first.raw(), onDisk, "the previous farm is still on disk");
  assert.equal(first.S().rng.history[0].ack, false);
  storage._failOnSet.value = false;
  assert.equal(first.kf.api.save().ok, true);
  assert.equal(first.disk().rng.history[0].reason, "corrupt");
  assert.equal(first.disk().rng.history[0].ack, false, "not yet told");
  first.dispose();
  using(open({ storage }), g => {
    assert.equal(g.el("msg").textContent, NOTICE);
    assert.equal(g.disk().rng.history[0].ack, true);
  });
});

test("page rng: a failure in the middle of a Steward cycle costs only that tick", () => {
  // Last run at boot time, so the first cycle of this test is the one that fails.
  const stored = savedAt("steward-farm.json", { rng: block(), autoOn: true, lastAuto: T0 });
  stored.up = { ...stored.up, auto: 3 };
  stored.plots = stored.plots.map(p => p.open ? { open: true, crop: "wheat", at: 0, dur: 1, wet: false } : p);
  let fail = false, harvestDraws = 0;
  const failing = {
    ...gameFlow,
    createStreamPorts(getRng) {
      const ports = gameFlow.createStreamPorts(getRng);
      // The third draw: after one whole harvest, in the middle of the next one.
      return { ...ports, harvest: () => {
        if (fail && ++harvestDraws === 4) throw new RngExhaustedError("harvest", LIMIT);
        return ports.harvest();
      } };
    }
  };
  // The same farm, clock and ticks without any failure.
  const clean = open({ save: stored });
  const storage = createMemoryStorage({ [KEY]: json(stored) });
  const broke = open({ storage, gameFlow: failing });
  const onDisk = broke.raw();
  assert.equal(onDisk, clean.raw(), "both booted into the same saved farm");
  fail = true;
  for (const g of [clean, broke]) { g.clock.ms += 30_000; g.kf.api.tick(); }
  assert.ok(harvestDraws >= 4, "the Steward reached the failing draw");
  assert.equal(broke.shown(), true);
  assert.notDeepEqual(farm(broke.S()), farm(JSON.parse(onDisk)), "half a cycle is in memory");
  assert.equal(broke.raw(), onDisk, "and none of it on disk");
  broke.dispose();

  // Reload: the disk farm replays the same tick with the same draws.
  const reloaded = open({ storage });
  reloaded.clock.ms += 30_000;
  reloaded.kf.api.tick();
  assert.deepEqual(farm(reloaded.S()), farm(clean.S()));
  assert.deepEqual(reloaded.S().rng, clean.S().rng);
  reloaded.dispose();
  clean.dispose();
});

test("page rng: confetti and the daily reward leave the gameplay counters alone", () => {
  using(open({ save: savedAt("level-10.json", { rng: block() }) }), g => {
    const before = json(g.S().rng);
    g.click("btnClaimDaily");
    assert.ok(g.document.body.children.some(c => c.className === "pop"));
    assert.equal(json(g.S().rng), before);
  });
});

test("page rng: the unused second quest generator is gone, so quests come only from the quests stream", () => {
  const html = fs.readFileSync(path.join(import.meta.dirname, "..", "index.html"), "utf8");
  assert.doesNotMatch(html, /newQuest|generateQuest/);
});

test("page rng: the halt modal stays on top of the welcome window of a farm not yet welcomed", () => {
  using(open({ save: savedAt("level-10.json", { rng: spent("world"), welcomed: false }) }), g => {
    g.document.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
    assert.equal(g.S().welcomed, false, "Escape reached the halt modal, not the welcome window");
    assert.equal(g.shown(), true);
  });
});

// --- Handing the farm to another tab while something exists only in this one ---

/** The owner lock as the page sees it. ask() is the other tab's request. */
function owner() {
  const tab = { released: 0, onRelease: fn => { tab.ask = fn; }, release() { tab.released++; } };
  return tab;
}

test("handover during a recoverable fault: the kept farm is written first, on the same sequence", () => {
  const tab = owner();
  const g = stopped({ tab });
  assert.equal(tab.ask().ok, true);
  assert.equal(g.writes.length, g.count + 1);
  assert.deepEqual(farm(g.disk()), g.before, "including what was only in memory");
  assert.equal(g.disk().rng.epoch, 2, "no new sequence without the player's consent");
  assert.equal(g.disk().lastSeen, T0);
  assert.equal(g.el("tabModal").classList.contains("on"), true);
  g.click("btnRng");
  assert.equal(g.reloads, 0);
  assert.equal(g.writes.length, g.count + 1, "a handed-over tab writes nothing more");
  g.dispatchWindow("pagehide", {});
  assert.equal(g.writes.length, g.count + 1, "nor on leaving");
  g.dispose();
  using(open({ storage: g.storage }), next => {
    assert.deepEqual(farm(next.disk()).plots, g.before.plots);
  });
});

test("handover during a recoverable fault is refused while the kept farm cannot be written", () => {
  const tab = owner();
  const g = stopped({ tab });
  g.storage._failOnSet.value = true;
  assert.equal(tab.ask().ok, false);
  assert.equal(tab.released, 0);
  assert.equal(g.el("tabModal").classList.contains("on"), false);
  assert.equal(g.el("saveStatus").textContent, SAVE_FAILED);
  assert.equal(g.raw(), g.onDisk);
  g.storage._failOnSet.value = false;
  g.click("btnRng");
  assert.equal(g.reloads, 1, "the card still works");
  assert.deepEqual(farm(g.disk()), g.before);
  g.dispose();
});

test("handover is refused while a loaded farm waits for consent and exists only here", () => {
  const tab = owner();
  using(open({ tab, seed: [5, 6] }), g => {
    g.kf.api.save();
    const onDisk = g.raw();
    g.kf.api.importSaveCode(saveState.encodeSaveCode(savedAt("level-10.json", { rng: { v: 9, alg: "other", epoch: MAX_EPOCH } })));
    assert.equal(tab.ask().ok, false);
    assert.equal(g.el("tabModal").classList.contains("on"), false);
    assert.equal(g.raw(), onDisk);
    g.click("btnRng");
    assert.equal(tab.ask().ok, true);
    assert.equal(g.disk().xp, fixture("level-10.json").xp);
  });
});

test("leaving the page during a recoverable fault writes the kept farm before the lock is given up", () => {
  const tab = owner();
  const g = stopped({ tab });
  g.dispatchWindow("pagehide", {});
  assert.equal(g.writes.length, g.count + 1);
  assert.deepEqual(farm(g.disk()), g.before);
  assert.equal(g.disk().rng.epoch, 2);
  assert.equal(tab.released, 1);
  g.dispose();
});

// --- Leaving the page while halted between two actions ---

const BACKUP_KEY = "ciftlik-v2-onceki";
/** One planting away from the reserve: the next tick halts, between actions. */
const brink = () => savedAt("level-10.json", {
  rng: block({ epoch: 2, origin: "migrated", streams: { ...counters(), plant: LIMIT - 4097 } }),
  plots: fixture("level-10.json").plots.map(plot => ({ ...plot, crop: null }))
});
const planted = state => state.plots.filter(plot => plot.crop).length;

/** Plants while writing fails, then meets the limit on the next tick. */
function limitStopped({ denied = true, ...options } = {}) {
  const tab = owner();
  const storage = createMemoryStorage({ [KEY]: json(brink()), [BACKUP_KEY]: "kept backup" });
  const clock = { ms: T0 };
  const g = open({ storage, clock, tab, ...options });
  g.storage = storage;
  g.tab = tab;
  g.kf.api.save();
  storage._failOnSet.value = denied;
  g.click("qPlant");
  clock.ms += 1000;
  g.kf.api.tick();
  g.halted = clone(g.S());
  g.count = g.writes.length;
  g.onDisk = g.raw();
  g.attempts = [];
  const { setItem } = storage;
  storage.setItem = (key, value) => { g.attempts.push(key); setItem(key, value); };
  return g;
}

test("leaving during a between-action limit writes what the disk is missing, once, on the same sequence", () => {
  const g = limitStopped();
  assert.equal(g.shown(), true);
  assert.equal(g.el("rngText").textContent, `${LIMIT_TEXT} ${UNSAVED}`);
  assert.equal(planted(g.halted), 4);
  assert.equal(planted(g.disk()), 0);
  g.storage._failOnSet.value = false;
  g.clock.ms += 5000;
  g.dispatchWindow("pagehide", {});
  const disk = g.disk();
  assert.deepEqual(farm(disk), farm(g.halted));
  assert.deepEqual(disk.rng, g.halted.rng, "seed, epoch, counters and history as they were");
  assert.equal(disk.lastSeen, g.clock.ms);
  assert.deepEqual(g.attempts, ["ciftlik-v2"]);
  assert.equal(g.storage.getItem(BACKUP_KEY), "kept backup");
  assert.equal(g.tab.released, 1);
  g.dispatchWindow("pagehide", {});
  g.dispatchWindow("pagehide", {});
  assert.deepEqual(g.attempts, ["ciftlik-v2"], "a second close writes nothing");
  assert.equal(g.writes.length, g.count + 1);
  g.dispose();
  using(open({ storage: g.storage, clock: g.clock }), again => {
    assert.equal(again.el("rngText").textContent, LIMIT_TEXT, "still asks before a new sequence");
    assert.equal(again.writes.length, 0);
    assert.equal(planted(again.disk()), 4);
  });
});

test("leaving during a between-action limit while writing still fails changes no byte", () => {
  const g = limitStopped();
  g.clock.ms += 5000;
  g.dispatchWindow("pagehide", {});
  assert.deepEqual(g.attempts, ["ciftlik-v2"], "it was tried once");
  assert.equal(g.raw(), g.onDisk);
  assert.equal(g.storage.getItem(BACKUP_KEY), "kept backup");
  assert.equal(g.tab.released, 1);
  g.dispose();
});

test("leaving during a between-action limit that was already saved leaves the time away alone", () => {
  const g = limitStopped({ denied: false });
  assert.equal(planted(g.disk()), 4);
  g.clock.ms += 3_600_000;
  g.dispatchWindow("pagehide", {});
  assert.deepEqual(g.attempts, []);
  assert.equal(g.disk().lastSeen, T0 + 1000, "the hour on the card still counts as time away");
  g.dispose();
});

test("leaving a halted tab that lost the farm writes nothing", () => {
  const g = limitStopped();
  g.storage._failOnSet.value = false;
  g.tab.ask();
  const attempts = g.attempts.length;
  g.dispatchWindow("pagehide", {});
  assert.equal(g.attempts.length, attempts, "handed over: nothing more");
  g.dispose();
});

test("leaving during a between-action limit never writes over another writer", () => {
  const g = limitStopped();
  g.storage._failOnSet.value = false;
  const record = JSON.parse(g.storage.getItem("ciftlik-v2"));
  const other = json({ ...record, save: json({ ...JSON.parse(record.save), coins: 1 }) });
  g.storage._store.set("ciftlik-v2", other);
  g.dispatchWindow("pagehide", {});
  assert.equal(g.storage.getItem("ciftlik-v2"), other);
  assert.deepEqual(g.attempts, []);
  g.dispose();
});

test("leaving during a mid-action fault without a kept farm writes nothing, even with a failed save before", () => {
  let fail = false;
  const failing = {
    ...gameFlow,
    createStreamPorts(getRng) {
      const ports = gameFlow.createStreamPorts(getRng);
      return { ...ports, plant: () => {
        if (fail) throw new RngExhaustedError("plant", LIMIT);
        return ports.plant();
      } };
    }
  };
  const storage = createMemoryStorage({ [KEY]: json({ ...brink(), rng: block() }) });
  using(open({ storage, tab: owner(), gameFlow: failing }), g => {
    g.kf.api.save();
    const onDisk = g.raw();
    storage._failOnSet.value = true;
    g.kf.api.save();
    storage._failOnSet.value = false;
    fail = true;
    g.click("qPlant");
    assert.equal(g.el("rngText").textContent.startsWith(FAULT_TEXT), true);
    g.dispatchWindow("pagehide", {});
    assert.equal(g.raw(), onDisk, "the half-done planting never reaches the disk");
  });
});

test("leaving while a loaded farm waits for consent writes nothing, even with a failed save before", () => {
  const storage = createMemoryStorage();
  using(open({ storage, tab: owner(), seed: [5, 6] }), g => {
    g.kf.api.save();
    const onDisk = g.raw();
    storage._failOnSet.value = true;
    assert.equal(g.kf.api.save().ok, false);
    storage._failOnSet.value = false;
    g.kf.api.importSaveCode(saveState.encodeSaveCode(savedAt("level-10.json", { rng: { v: 9, alg: "other", epoch: MAX_EPOCH } })));
    assert.equal(g.shown(), true);
    g.dispatchWindow("pagehide", {});
    assert.equal(g.raw(), onDisk);
  });
});
