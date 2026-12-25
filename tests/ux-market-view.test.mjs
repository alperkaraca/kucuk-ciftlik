import test from "node:test";
import assert from "node:assert/strict";
import { loadGame } from "./helpers/game-harness.mjs";

// KF-PERF.B: a long market list is searched, filtered and paged; only the shown page is in the DOM.
const BASE_TIME = 1_760_000_000_000;

function setup({ xp = 0 } = {}) {
  const g = loadGame({ startTime: BASE_TIME, seed: 7 });
  const S = g.kf.getState(), api = g.kf.api;
  const el = id => g.document.getElementById(id);
  if (xp) api.addXp(xp);
  api.switchTab("market");
  api.render();
  const cards = () => el("inv").querySelectorAll(".mk");
  const keys = () => cards().map(b => b.dataset.p || b.dataset.k);
  const card = k => cards().find(b => (b.dataset.p || b.dataset.k) === k);
  const search = q => { el("invSearch").value = q; el("invSearch").oninput(); };
  return { g, S, api, el, cards, keys, card, search };
}
const big = () => setup({ xp: 40_000_000 });
const pageInfo = g => g.document.getElementById("invPageInfo").textContent;

test("a small farm keeps the plain list: no tools, no pager, every card", () => {
  const { g, S, api, el, keys, card } = setup();
  try {
    assert.equal(el("invTools").hidden, true);
    assert.equal(el("invPager").hidden, true);
    S.prod.egg = 1; api.render();
    assert.ok(keys().includes("egg"));
    card("egg").click();
    assert.equal(card("egg"), undefined, "a sold-out product leaves the plain list, as before");
  } finally { g.dispose(); }
});

test("a long list puts at most 24 cards in the DOM and pages through all of them once", () => {
  const { g, el, cards, keys } = big();
  try {
    const crops = Object.keys(g.kf.getCatalogs().CROPS).length;
    assert.ok(crops > 48, `expected a long catalogue, got ${crops}`);
    assert.equal(el("invTools").hidden, false);
    assert.equal(el("invPrev").disabled, true);
    const seen = [];
    for (let i = 0; i < 100; i++) {
      assert.ok(cards().length <= 24);
      seen.push(...keys());
      if (el("invNext").disabled) break;
      el("invNext").click();
    }
    assert.equal(new Set(seen).size, seen.length);
    assert.equal(seen.length, crops);
    assert.match(pageInfo(g), /^(\d+) \/ \1$/);
  } finally { g.dispose(); }
});

test("search ignores Turkish case and accents; categories split crops, animal and workshop goods", () => {
  const { g, S, api, el, keys, search } = big();
  try {
    S.prod.egg = 2; S.prod.cheese = 1; api.render();
    for (const q of ["cilek", "ÇİLEK", "  Çilek "]) {
      search(q);
      assert.ok(keys().includes("strawberry"), q);
    }
    search("PEYNIR");
    assert.deepEqual(keys(), ["cheese"]);
    assert.equal(el("invTools").hidden, false, "one match must not hide the way back");
    assert.equal(el("invClear").hidden, false);
    search("");
    el("invCatAnimal").click();
    assert.deepEqual(keys(), ["egg"]);
    el("invCatAtelier").click();
    assert.deepEqual(keys(), ["cheese"]);
    assert.equal(el("invCatAtelier").getAttribute("aria-pressed"), "true");
    el("invCatCrop").click();
    assert.ok(keys().includes("wheat") && !keys().includes("egg"));

    search("yokboyleurun");
    assert.match(el("inv").innerHTML, /ürün yok/);
    assert.equal(el("invPager").hidden, true);
    el("invClear").click();
    assert.equal(el("invSearch").value, "");
    assert.equal(el("invClear").hidden, true);
    assert.equal(el("invCatAll").getAttribute("aria-pressed"), "true");
    assert.equal(keys().length, 24);
  } finally { g.dispose(); }
});

test("a new filter starts on page one", () => {
  const { g, el } = big();
  try {
    el("invNext").click();
    assert.match(el("invPageInfo").textContent, /^2 /);
    el("invCatCrop").click();
    assert.match(el("invPageInfo").textContent, /^1 /);
  } finally { g.dispose(); }
});

test("selling out and new stock never move the cards already shown", () => {
  const { g, S, api, el, keys, card } = big();
  try {
    S.inv.wheat = 3; S.inv.pumpkin = 2; S.prod.egg = 1; S.prod.cheese = 4;
    el("invStock").click();
    assert.deepEqual(keys(), ["wheat", "pumpkin", "egg", "cheese"]);

    card("wheat").click();
    card("egg").click();
    assert.deepEqual(keys(), ["wheat", "pumpkin", "egg", "cheese"]);
    assert.equal(card("wheat").disabled, true);
    assert.equal(card("egg").disabled, true);
    assert.match(card("egg").getAttribute("aria-label"), /stok 0,/);
    assert.equal(S.prod.cheese, 4, "a neighbour was sold");

    S.inv.carrot = 5; api.render();
    assert.deepEqual(keys(), ["wheat", "pumpkin", "egg", "cheese", "carrot"], "newcomers join the end");

    api.switchTab("workshop");
    api.switchTab("market");
    assert.deepEqual(keys(), ["carrot", "pumpkin", "cheese"], "a new visit tidies the list");
  } finally { g.dispose(); }
});

test("paging does not recompute the list, so nothing is skipped after selling", () => {
  const { g, S, api, el, keys, card } = big();
  try {
    Object.keys(g.kf.getCatalogs().CROPS).forEach(k => { S.inv[k] = 1; });
    el("invStock").click();
    const first = keys();
    el("invNext").click();
    const second = keys();
    el("invPrev").click();
    card(first[0]).click();
    el("invNext").click();
    assert.deepEqual(keys(), second);
    el("invPrev").click();
    assert.deepEqual(keys(), first);
    api.setSellMode("one");
    assert.deepEqual(keys(), first, "the sell amount does not reorder");
  } finally { g.dispose(); }
});

test("cheese made in the workshop is found in the market with two taps", () => {
  const { g, S, el, card } = big();
  try {
    const { RECIPES } = g.kf.getCatalogs();
    const i = RECIPES.findIndex(r => r.k === "cheese");
    Object.entries(RECIPES[i].need).forEach(([k, n]) => { (k in S.prod ? S.prod : S.inv)[k] = n; });
    el("tabbtn-workshop").onclick();
    el("recipes").querySelectorAll("[data-i]").find(b => b.dataset.i === String(i)).click();
    assert.equal(S.prod.cheese, 1);

    el("tabbtn-market").onclick();
    el("invCatAtelier").click();
    assert.match(card("cheese").getAttribute("aria-label"), /^Peynir stok 1,/);
  } finally { g.dispose(); }
});

test("the view is not saved, and import and reset clear it", () => {
  const { g, S, api, el, search, keys } = big();
  try {
    const before = api.exportSaveCode();
    search("cilek");
    el("invStock").click();
    assert.equal(api.exportSaveCode(), before);
    assert.ok(!("invView" in g.kf.getState()));
    assert.equal(api.importSaveCode(before).ok, true);
    assert.equal(el("invSearch").value, "");
    assert.equal(el("invClear").hidden, true);
    assert.equal(keys().length, 24);
    search("cilek");
    api.performFullReset();
    assert.equal(el("invSearch").value, "");
    assert.equal(el("invTools").hidden, true);
  } finally { g.dispose(); }
});
