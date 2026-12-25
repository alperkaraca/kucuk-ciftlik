// KF-04.1 B: the neighbour on the page. What it says, why it asks, and that it costs nothing when
// the market tab is closed or nothing changed.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const T0 = 30_000_000 * 60_000;
const ROOT = path.join(import.meta.dirname, "..");

function setup(npcEnabled = true) {
  const clock = { ms: T0 };
  const g = loadGame({ storage: createMemoryStorage({}), seeded: true, startTime: T0, env: { nowMs: () => clock.ms, seedWords: () => [41, 7], npcEnabled } });
  const el = id => g.document.getElementById(id);
  const S = () => g.kf.getState();
  const card = el("neighbour");
  const html = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(card), "innerHTML");
  const writes = { card: 0 };
  Object.defineProperty(card, "innerHTML", { get: () => html.get.call(card), set: v => { writes.card++; html.set.call(card, v); } });
  const pass = minutes => {
    for (let i = 0; i < minutes * 30; i++) { clock.ms += 2000; g.setTime(clock.ms); g.kf.api.tick(); }
    g.kf.api.render();
  };
  const request = () => S().farmers.find(f => f.npc === "nine");
  const untilAsked = () => { for (let i = 0; i < 600 && !request(); i++) { clock.ms += 2000; g.setTime(clock.ms); g.kf.api.tick(); } g.kf.api.render(); };
  return { g, S, el, card, writes, pass, request, untilAsked, open: () => el("tabbtn-market").onclick() };
}

test("the game ships with the neighbour on", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"), /const NPC_ENABLED=true;/);
});

test("switched off: no card, no reason line, nothing written", () => {
  const t = setup(false);
  t.open();
  t.pass(30);
  assert.equal(t.writes.card, 0);
  assert.equal(t.card.innerHTML, "");
  assert.doesNotMatch(t.el("farmers").innerHTML, /Neden:/);
  t.g.dispose();
});

test("the card shows one name, her portrait and a sentence in her own words, with no counters", () => {
  const t = setup();
  t.open();
  assert.match(t.card.innerHTML, /<b>Nermin Nine<\/b>/);
  assert.match(t.card.innerHTML, /src="\.\/assets\/farm\/npcs\/nermin-nine\.svg"/);
  assert.match(t.card.innerHTML, /Bugün evde her şeyim var, sağ ol evladım\./);
  assert.doesNotMatch(t.card.innerHTML, /\d+ dk|Evinde kalan/);
  t.g.dispose();
});

test("a request is said on the card; the order keeps its quantity, price and time, under the same name and face", () => {
  const t = setup();
  t.open();
  t.untilAsked();
  const order = t.request();
  const own = order.crop === "wheat" ? "buğdayım" : "havucum";
  assert.match(t.card.innerHTML, new RegExp(`Evde ${own} azaldı\\. Bana biraz getirebilir misin\\?`));
  const orderCard = t.el("farmers").innerHTML.split('<div class="card').find(c => c.includes("Nermin Nine"));
  assert.match(orderCard, /nermin-nine\.svg/);
  assert.match(orderCard, new RegExp(`${order.q}× `));
  assert.match(orderCard, /class="sell"[^>]*>🪙 [^<]+/);
  assert.match(orderCard, /class="left"><i>/);
  assert.doesNotMatch(t.el("farmers").innerHTML, /Neden:/);

  t.S().inv[order.crop] = order.q;
  t.g.kf.api.sellTo(t.S().farmers.indexOf(order));
  t.g.kf.api.render();
  assert.doesNotMatch(t.card.innerHTML, /getirebilir/);
  t.g.dispose();
});

test("a new request is announced once, on the message line", () => {
  const t = setup();
  const msg = t.el("msg");
  const said = [];
  Object.defineProperty(msg, "textContent", { get: () => said.at(-1) ?? "", set: v => said.push(v) });
  t.untilAsked();
  t.pass(2);
  const announced = said.filter(x => x.includes("Nermin Nine senden"));
  assert.equal(announced.length, 1);
  assert.match(announced[0], /^👵 Nermin Nine senden \d+× .+ istiyor\. Pazar’a bak\.$/);
  t.g.dispose();
});

test("a delivery is thanked for, and a lapsed request is reported once", () => {
  const t = setup();
  const msg = t.el("msg");
  const said = [];
  Object.defineProperty(msg, "textContent", { get: () => said.at(-1) ?? "", set: v => said.push(v) });

  t.untilAsked();
  const order = t.request();
  t.S().inv[order.crop] = order.q;
  t.g.kf.api.sellTo(t.S().farmers.indexOf(order));
  assert.equal(said.filter(x => x.startsWith("👵 Nermin Nine: “Ellerine sağlık")).length, 1);
  assert.equal(said.some(x => x.includes("süresi doldu")), false, "a delivered request does not lapse");

  t.untilAsked();
  said.length = 0;
  t.pass(6);
  const lapsed = said.filter(x => x.includes("süresi doldu"));
  assert.equal(lapsed.length, 1);
  assert.match(lapsed[0], /^👵 Nermin Nine’nin .+ isteğinin süresi doldu\.$/);
  t.g.dispose();
});

test("the card is drawn only on an open market tab and only when it changes", () => {
  const t = setup();
  t.el("tabbtn-workshop").onclick();
  t.writes.card = 0;
  t.pass(3);
  assert.equal(t.writes.card, 0, "closed tab");
  t.open();
  assert.equal(t.writes.card, 1);
  t.g.kf.api.render();
  t.g.kf.api.render();
  assert.equal(t.writes.card, 1, "unchanged");
  t.pass(1);
  assert.equal(t.writes.card, 2, "a minute later");
  t.g.dispose();
});

test("every reason the core can give has a sentence", () => {
  const core = fs.readFileSync(path.join(ROOT, "src/core/npc.mjs"), "utf8");
  const reasons = [...new Set([...core.matchAll(/reason: "([A-Z_]+)"/g)].map(m => m[1]))];
  const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const table = page.slice(page.indexOf("const NPC_TEXT={"), page.indexOf("const npcItem="));
  const written = [...table.matchAll(/^  ([A-Z_]+):/gm)].map(m => m[1]);
  assert.equal(reasons.length, 8);
  assert.deepEqual(written.sort(), reasons.sort());
});
