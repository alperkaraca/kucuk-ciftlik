import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createMemoryStorage, loadGame } from "./helpers/game-harness.mjs";

// The harness has no layout engine: these tests hold the structure the 0 px shift relies on.
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const T0 = 1_800_000_000_000;

function visit() {
  const page = loadGame({ storage: createMemoryStorage(), env: { nowMs: () => T0, visualRandom: () => 0.5 }, seeded: true });
  const el = id => page.document.getElementById(id);
  el("okWelcome").onclick({ target: el("okWelcome") });
  return { page, el, state: () => page.kf.getState(), render: () => page.kf.api.render() };
}

test("notice slot: event, tip and hot crops share one grid cell and are hidden without leaving the layout", () => {
  const start = html.indexOf('id="noticeSlot"');
  const slot = html.slice(start, html.indexOf('id="workspaceGrid"'));
  for (const id of ["event", "hotBar", "guideBar", "guideSizer", "eventSizer"]) assert.ok(slot.includes(`id="${id}"`), id);
  assert.match(html, /\.notice-slot>\*\{grid-area:1\/1;/);
  assert.match(html, /\.event\{\s*display:flex;visibility:hidden;/);
  assert.match(html, /\.event\.on\{visibility:visible\}/);
});

test("notice slot: an event covers the tip, the tip covers the hot crops", () => {
  const v = visit();
  try {
    const has = name => v.el("noticeSlot").classList.contains(name);
    v.render();
    assert.deepEqual([has("has-guide"), has("has-event")], [true, false]);
    v.state().ev = { k: "fair", until: T0 + 30_000 };
    v.render();
    assert.deepEqual([has("has-guide"), has("has-event")], [true, true]);
    assert.equal(v.el("evT").textContent, "Pazar günü: satışlar %30 daha kazançlı (30 sn)");
    v.state().ev = null;
    v.state().crow = { i: 0, until: T0 + 9_000, kind: "mole" };
    v.render();
    assert.equal(v.el("evT").textContent, "Köstebek tarlada! Tıkla ve nadir ürün kap (9 sn)");
    v.state().crow = null;
    v.el("closeGuide").onclick({ target: v.el("closeGuide") });
    assert.deepEqual([has("has-guide"), has("has-event")], [false, false]);
  } finally {
    v.page.dispose();
  }
});

test("notice slot: every event text has a place in the sizer", () => {
  const v = visit();
  try {
    const sizer = v.el("eventSizer").innerHTML;
    for (const words of ["Yağmur yağıyor", "bereketi", "Kelebek tarlada", "Köstebek tarlada", "Kuzgun tarlada", "Pazar günü"]) {
      assert.ok(sizer.includes(words), words);
    }
  } finally {
    v.page.dispose();
  }
});
