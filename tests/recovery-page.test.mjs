// KF-03D T1: the recovery page shows what this browser holds and hands it out. It never writes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { loadGame, createMemoryStorage, createMulberry32 } from "./helpers/game-harness.mjs";
import * as rules from "../src/core/rules.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
const T0 = 1_760_000_000_000;
const fixture = file => JSON.parse(read(path.join("tests/fixtures/saves", file)));
const envelope = save => JSON.stringify({ kfStore: 2, legacy: null, save });
const KEYS = ["ciftlik-v2", "ciftlik-v2-onceki", "ciftlik-v1"];
const SECTIONS = ["main", "backup", "aside", "old"];

/** Runs the page's own script against a storage whose writing methods throw. */
function visit(initial = {}, { denied = false, intl = Intl } = {}) {
  const html = read("kurtarma.html");
  const elements = new Map();
  for (const [tag, id] of [...html.matchAll(/<\w+[^>]*?\bid="([^"]+)"[^>]*>/g)].map(m => [m[0], m[1]])) {
    elements.set(id, { hidden: /\shidden(?=[\s>=])/.test(tag), textContent: "", value: "", focus() {}, select() {}, onclick: null });
  }
  const writes = [], reads = [], copied = [];
  const refuse = name => () => { writes.push(name); throw new Error(`the page must not call ${name}`); };
  const storage = {
    getItem: k => { if (denied) throw new Error("SecurityError"); reads.push(k); return Object.hasOwn(initial, k) ? initial[k] : null; },
    setItem: refuse("setItem"), removeItem: refuse("removeItem"), clear: refuse("clear")
  };
  const el = id => { assert.ok(elements.has(id), `no element #${id}`); return elements.get(id); };
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  vm.runInNewContext(scripts[0][1], {
    document: { getElementById: el, execCommand: () => false },
    navigator: { clipboard: { writeText: text => { copied.push(text); return Promise.resolve(); } } },
    localStorage: storage, TextEncoder, btoa, Intl: intl
  }, { timeout: 2000 });
  return { el, writes, reads, copied };
}
const decode = code => Buffer.from(code, "base64").toString("utf8");

test("recovery page: it cannot write, send or load anything", () => {
  const html = read("kurtarma.html");
  for (const banned of [/setItem/, /removeItem/, /\.clear\b/, /indexedDB/i, /cookie/i, /\bfetch\b/, /sendBeacon/,
    /XMLHttpRequest/, /WebSocket/, /\bimport\b/, /<script[^>]+src=/, /<link\b/, /<img\b/, /<form\b/, /https?:\/\//]) {
    assert.doesNotMatch(html, banned);
  }
});

test("recovery page: the farm, the copy kept aside and the older save are each handed out", () => {
  const farm = JSON.stringify({ ...fixture("level-10.json"), coins: 1234, lastSeen: T0 });
  const backup = JSON.stringify({ ...fixture("level-10.json"), coins: 55 });
  const old = JSON.stringify({ ...fixture("level-10.json"), coins: 7 });
  const page = visit({ "ciftlik-v2": envelope(farm), "ciftlik-v2-onceki": envelope(backup), "ciftlik-v1": old });
  for (const [id, save, coins] of [["main", farm, "1.234"], ["backup", backup, "55"], ["old", old, "7"]]) {
    assert.equal(page.el(id).hidden, false, id);
    assert.match(page.el(`${id}Info`).textContent, new RegExp(`^Seviye \\d+ · ${coins} altın`), id);
    assert.equal(decode(page.el(`${id}Code`).value), save, id);
  }
  assert.equal(page.el("none").hidden, true);
  assert.deepEqual([...new Set(page.reads)].sort(), [...KEYS].sort());
  page.el("mainCopy").onclick();
  assert.deepEqual(page.copied, [page.el("mainCode").value]);
  assert.deepEqual(page.writes, []);
});

test("recovery page: a missing, broken or unknown record is said plainly, never repaired", () => {
  const empty = visit({});
  assert.equal(empty.el("none").hidden, false);
  assert.ok(SECTIONS.every(id => empty.el(id).hidden));
  for (const raw of ["{broken", JSON.stringify({ kfStore: 3, save: "?" }), envelope("{not a save"), envelope("[1]")]) {
    const page = visit({ "ciftlik-v2": raw });
    assert.equal(page.el("main").hidden, false, raw);
    assert.equal(page.el("mainCode").value, raw, "the text is handed out as it is");
    assert.match(page.el("mainInfo").textContent, /çözülemedi/);
    assert.deepEqual(page.writes, []);
  }
  const onlyOld = visit({ "ciftlik-v1": JSON.stringify(fixture("level-10.json")) });
  assert.equal(onlyOld.el("main").hidden, true);
  assert.equal(onlyOld.el("old").hidden, false);
  const denied = visit({}, { denied: true });
  assert.equal(denied.el("denied").hidden, false);
  assert.equal(denied.el("none").hidden, true);
});

test("recovery page: its code loads back into the game unchanged, Turkish text and a large farm included", () => {
  const big = fixture("level-300.json");
  const storage = createMemoryStorage({ "ciftlik-v1": JSON.stringify({ ...big, lastSeen: T0, lastPass: T0 }) });
  const open = store => loadGame({ storage: store, startTime: T0, random: createMulberry32(1) });
  const first = open(storage);
  first.kf.api.save();
  const held = storage.getItem("ciftlik-v2");
  const state = JSON.parse(JSON.stringify(first.kf.getState()));
  assert.ok(state.gen.length > 0 && /[çğıöşü]/i.test(held));
  first.dispose();

  const code = visit({ "ciftlik-v2": held }).el("mainCode").value;
  const other = open(createMemoryStorage());
  assert.equal(other.kf.api.importSaveCode(code).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(other.kf.getState())), state);
  other.dispose();
});

test("recovery page: it names the same level as the game", () => {
  const xps = [0, 49, 50, 51, 500, 5_000, 85_050, 1_000_000, 10 ** 9, 10 ** 12];
  for (let level = 2; level < 60; level++) xps.push(rules.levelThreshold(level) - 1, rules.levelThreshold(level));
  for (const xp of xps) {
    const page = visit({ "ciftlik-v2": envelope(JSON.stringify({ coins: 1, xp })) });
    assert.match(page.el("mainInfo").textContent, new RegExp(`^Seviye ${rules.playerLevel(xp)} ·`), `xp ${xp}`);
  }
});

test("recovery page: it is published and never cached", () => {
  assert.match(read(".assetsignore"), /^!\/kurtarma\.html$/m);
  assert.match(read("_headers"), /^\/kurtarma\n {2}Cache-Control: no-cache, must-revalidate$/m);
});

const good = () => ({ ...fixture("level-10.json"), lastSeen: T0, lastPass: T0 });
/** The game takes the code the page hands out. */
function accepted(code) {
  const g = loadGame({ storage: createMemoryStorage(), startTime: T0, random: createMulberry32(1) });
  const res = g.kf.api.importSaveCode(code);
  g.dispose();
  return res;
}

for (const [name, damage, refused] of [
  ["a date no calendar has", { lastSeen: 1e20 }, true],
  ["an experience value no level curve reaches", { xp: 1e300 }, true],
  ["a negative coin count", { coins: -1 }, true],
  ["no coin count", { coins: undefined }, false]
]) {
  test(`recovery page: ${name} does not hide the other records, and every code is taken by the game`, () => {
    const main = envelope(JSON.stringify({ ...good(), ...damage }));
    const page = visit({
      "ciftlik-v2": main,
      "ciftlik-v2-onceki": envelope(JSON.stringify(good())),
      "ciftlik-v1": JSON.stringify(good())
    });
    for (const id of ["main", "backup", "old"]) assert.equal(page.el(id).hidden, false, id);
    for (const id of ["backup", "old"]) assert.equal(accepted(page.el(`${id}Code`).value).ok, true, id);
    if (refused) {
      assert.equal(page.el("mainCode").value, main, "handed out as it is");
      assert.match(page.el("mainInfo").textContent, /çözülemedi/);
    } else {
      assert.equal(accepted(page.el("mainCode").value).ok, true);
      assert.doesNotMatch(page.el("mainInfo").textContent, /NaN|undefined|altın/);
    }
    assert.deepEqual(page.writes, []);
  });
}

test("recovery page: a record the game would refuse is handed out as it is, beside the good ones", () => {
  for (const save of [JSON.stringify({ ...good(), coins: "abc" }), "null", "{broken"]) {
    const raw = envelope(save);
    const page = visit({ "ciftlik-v2": raw, "ciftlik-v1": JSON.stringify(good()) });
    assert.equal(page.el("mainCode").value, raw, save.slice(0, 30));
    assert.match(page.el("mainInfo").textContent, /çözülemedi/);
    assert.equal(accepted(page.el("oldCode").value).ok, true);
  }
});

test("recovery page: an empty record is shown as a record, and one kept beside the backup is handed out", () => {
  const empty = visit({ "ciftlik-v2": "" });
  assert.equal(empty.el("main").hidden, false);
  assert.equal(empty.el("none").hidden, true);
  for (const aside of ["{broken", "", envelope(JSON.stringify(good()))]) {
    const page = visit({ "ciftlik-v2-onceki": JSON.stringify({ kfStore: 2, legacy: null, save: JSON.stringify(good()), aside: [aside] }) });
    assert.equal(page.el("backup").hidden, false);
    assert.equal(page.el("aside").hidden, false, aside.slice(0, 20));
    if (aside.startsWith('{"kfStore"')) assert.equal(accepted(page.el("asideCode").value).ok, true);
    else assert.equal(page.el("asideCode").value, aside);
    assert.deepEqual(page.writes, []);
  }
});

test("recovery page: a record that cannot be described is still handed out, and so are the rest", () => {
  const intl = { DateTimeFormat: function () { throw new RangeError("no calendar"); } };
  const raw = envelope(JSON.stringify(good()));
  const page = visit({ "ciftlik-v2": raw, "ciftlik-v2-onceki": raw, "ciftlik-v1": JSON.stringify(good()) }, { intl });
  for (const id of ["main", "backup", "old"]) {
    assert.equal(page.el(id).hidden, false, id);
    assert.equal(accepted(page.el(`${id}Code`).value).ok, true, id);
  }
});

test("recovery page: every record set aside can be reached, newest first", () => {
  const farm = envelope(JSON.stringify(good()));
  const aside = ["{first", farm, "{third"];
  const page = visit({ "ciftlik-v2-onceki": JSON.stringify({ kfStore: 2, legacy: null, save: JSON.stringify(good()), aside }) });
  const next = page.el("asideNext");
  assert.equal(next.hidden, false);
  assert.equal(page.el("asideCode").value, "{third");
  assert.match(next.textContent, /\(1\/3\)/);
  next.onclick();
  assert.equal(accepted(page.el("asideCode").value).ok, true);
  assert.match(next.textContent, /\(2\/3\)/);
  next.onclick();
  assert.equal(page.el("asideCode").value, "{first");
  page.el("asideCopy").onclick();
  assert.deepEqual(page.copied, ["{first"]);
  next.onclick();
  assert.equal(page.el("asideCode").value, "{third", "back to the newest");
  assert.deepEqual(page.writes, []);
});

test("recovery page: a slot holding only set-aside records shows them, not a farm", () => {
  const page = visit({ "ciftlik-v2-onceki": JSON.stringify({ kfStore: 2, legacy: null, aside: ["{older", "{broken"] }) });
  assert.equal(page.el("backup").hidden, true);
  assert.equal(page.el("aside").hidden, false);
  assert.equal(page.el("asideCode").value, "{broken");
  assert.equal(page.el("none").hidden, true);
});

test("recovery page: it says its check is limited and promises no successful load", () => {
  const html = read("kurtarma.html");
  assert.match(html, /yalnız temel alanlarını denetler/);
  assert.match(html, /oyuna yüklenebileceği kesin değildir/);
});

test("recovery page: the warning about losing kept records is up whenever the slot holds one", () => {
  const save = JSON.stringify(good());
  const slot = extra => JSON.stringify({ kfStore: 2, legacy: null, ...extra });
  const shown = initial => !visit(initial).el("restoreWarn").hidden;
  assert.equal(shown({ "ciftlik-v2-onceki": slot({ save }) }), true, "a kept farm");
  assert.equal(shown({ "ciftlik-v2-onceki": slot({ aside: ["{broken"] }) }), true, "only set-aside records");
  assert.equal(shown({ "ciftlik-v2-onceki": slot({ save, aside: ["{broken"] }) }), true, "both");
  assert.equal(shown({ "ciftlik-v2-onceki": "{broken" }), true, "a lone unreadable record");
  assert.equal(shown({ "ciftlik-v2": envelope(save), "ciftlik-v1": save }), false, "nothing kept, nothing to lose");
  const html = read("kurtarma.html");
  assert.match(html, /<p id="restoreWarn" hidden>Eski sürüm kaydını getirmek, yedekte daha önce saklanan bütün kayıtları silebilir. Gerekirse önce kurtarma sayfasından kayıt kodlarını al.<\/p>/);
  assert.equal(html.match(/<section[\s\S]*?<\/section>/g).some(s => s.includes("restoreWarn")), false, "not inside a section that can be hidden");
});
