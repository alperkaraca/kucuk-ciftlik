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
const SECTIONS = ["main", "backup", "old"];

/** Runs the page's own script against a storage whose writing methods throw. */
function visit(initial = {}, { denied = false } = {}) {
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
    localStorage: storage, TextEncoder, btoa, Intl
  });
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
