import test from "node:test";
import assert from "node:assert/strict";
import { loadGame } from "./helpers/game-harness.mjs";

// KF-PERF.A: the recipe list and the market stock list are rebuilt only while their tab is open.
const BASE_TIME = 1_760_000_000_000;

function setup() {
  const g = loadGame({ startTime: BASE_TIME, random: () => 0.2 });
  const S = g.kf.getState(), api = g.kf.api;
  const el = id => g.document.getElementById(id);
  const builds = { inv: 0, recipes: 0 };
  for (const id of Object.keys(builds)) {
    const node = el(id);
    const html = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "innerHTML");
    Object.defineProperty(node, "innerHTML", {
      get: () => html.get.call(node),
      set: v => { builds[id]++; html.set.call(node, v); }
    });
  }
  const stock = () => el("inv").querySelectorAll("[data-k]").find(b => b.dataset.k === "wheat").getAttribute("aria-label");
  const flour = () => el("recipes").innerHTML;
  return { g, S, api, el, builds, stock, flour };
}

test("a closed list is not rebuilt, and opening its tab draws the current stock", () => {
  const { g, S, api, el, builds, stock } = setup();
  try {
    api.switchTab("market");
    api.render();
    builds.inv = builds.recipes = 0;

    S.inv.wheat = 5; api.render();
    assert.deepEqual(builds, { inv: 1, recipes: 0 });
    assert.match(stock(), /stok 5,/);

    el("tabbtn-workshop").onclick();
    assert.equal(builds.recipes, 1);
    S.inv.wheat = 9; S.prod.egg = 3; api.render(); api.render();
    assert.deepEqual(builds, { inv: 1, recipes: 2 }, "the closed market was rebuilt");

    el("tabbtn-market").onclick();
    assert.match(stock(), /stok 9,/);
    el("tabbtn-market").onclick();
    assert.equal(builds.inv, 2, "an unchanged list was rebuilt on reopening");
  } finally { g.dispose(); }
});

test("sell amount and recipe filter changed before a visit are shown on opening, also from the keyboard", () => {
  const { g, S, api, el, stock, flour } = setup();
  try {
    api.switchTab("workshop");
    S.inv.wheat = 4; api.render();
    const all = flour();
    api.setRecFilter("can");
    assert.notEqual(flour(), all);
    api.switchTab("market");
    api.setSellMode("one");
    assert.match(stock(), /, 1 sat /);
    api.setSellMode("all");
    el("tabbtn-market").dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(S.tab, "workshop");
    S.inv.wheat = 0; api.render();
    api.switchTab("market");
    assert.match(stock(), /stok 0,/);
    el("tabbtn-market").dispatchEvent({ type: "keydown", key: "ArrowRight" });
    api.setRecFilter("all");
    assert.equal(flour().split('class="card recipe-card"').length - 1, g.kf.getCatalogs().RECIPES.length);
  } finally { g.dispose(); }
});

test("import and reset leave no stale list behind", () => {
  const { g, S, api, el, stock, flour } = setup();
  try {
    S.inv.wheat = 7; S.prod.butter = 4; api.render();
    api.switchTab("workshop");
    const code = api.exportSaveCode();
    const before = flour();
    assert.match(before, /Stok: 4/);

    api.performFullReset();
    assert.match(g.document.getElementById("inv").innerHTML, /stok 0,/);
    el("tabbtn-workshop").onclick();
    assert.notEqual(flour(), before);

    assert.equal(api.importSaveCode(code).ok, true);
    assert.equal(g.kf.getState().tab, "workshop");
    assert.equal(flour(), before);
    el("tabbtn-market").onclick();
    assert.match(stock(), /stok 7,/);
  } finally { g.dispose(); }
});
