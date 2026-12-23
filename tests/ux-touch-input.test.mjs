// Touch and pen act when a tap completes; the mouse keeps acting on press. These drive the real
// page handlers with synthetic pointer events. Native scrolling is checked in browser-touch.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadGame } from "./helpers/game-harness.mjs";

function setup({ random } = {}) {
  let draws = 0;
  const g = loadGame(random ? { random: () => { draws++; return random(); } } : {});
  const S = () => g.kf.getState();
  S().coins = 5000;
  S().tool = "wheat";
  g.document.getElementById("btnBuyGh").onclick();
  const cell = i => g.document.getElementById("field").children[i];
  const gh = i => g.document.getElementById("ghField").children[i];
  let under = null;
  g.document.elementFromPoint = () => under;
  let clock = 1000;
  const event = (type, extra) => ({ type, pointerType: "touch", pointerId: 1, isPrimary: true, clientX: 100, clientY: 100, timeStamp: (clock += 10), ...extra });
  const down = (el, extra) => { under = el; const e = event("pointerdown", extra); el.dispatchEvent(e); g.dispatchWindow("pointerdown", e); };
  const move = (el, extra) => { under = el; g.dispatchWindow("pointermove", event("pointermove", extra)); };
  const up = (el, extra) => { under = el; g.dispatchWindow("pointerup", event("pointerup", extra)); };
  const cancel = extra => g.dispatchWindow("pointercancel", event("pointercancel", extra));
  const tap = (el, extra) => { down(el, extra); up(el, extra); };
  const snapshot = () => JSON.stringify([S().coins, S().xp, S().inv, S().plots, S().gh, S().crow]);
  return { g, S, cell, gh, down, move, up, cancel, tap, snapshot, draws: () => draws, at: () => clock };
}

test("touch: nothing happens on press; a completed tap acts exactly once", () => {
  const t = setup();
  const before = t.S().coins;
  t.down(t.cell(0));
  assert.equal(t.S().plots[0].crop, null);
  assert.equal(t.S().coins, before);
  t.up(t.cell(0));
  assert.equal(t.S().plots[0].crop, "wheat");
  const after = t.snapshot();
  t.up(t.cell(0));
  assert.equal(t.snapshot(), after, "a second release does nothing");
  t.tap(t.gh(0));
  assert.equal(t.S().gh.plots[0].crop, "wheat");
  t.tap(t.cell(1), { pointerType: "pen", clientX: 105 });
  assert.equal(t.S().plots[1].crop, "wheat");
  t.g.dispose();
});

for (const [name, gesture] of [
  ["movement past the slop", (t, el) => { t.down(el); t.up(el, { clientY: 130 }); }],
  ["moving away and back", (t, el) => { t.down(el); t.move(el, { clientY: 130 }); t.up(el); }],
  ["pointercancel", (t, el) => { t.down(el); t.cancel(); t.up(el); }],
  ["a second finger on a plot", (t, el) => { t.down(el); t.down(t.cell(2), { pointerId: 2, isPrimary: false }); t.up(t.cell(2), { pointerId: 2 }); t.up(el); }],
  ["a second finger off the field", (t, el) => { t.down(el); t.g.dispatchWindow("pointerdown", { pointerType: "touch", pointerId: 2, isPrimary: false }); t.up(el); }],
  ["release over another cell", (t, el) => { t.down(el); t.up(t.cell(3)); }],
  ["a long press", (t, el) => { t.down(el); t.up(el, { timeStamp: t.at() + 2000 }); }],
  ["a page that scrolled meanwhile", (t, el) => { t.g.window.scrollY = 0; t.down(el); t.g.window.scrollY = 40; t.up(el); }],
  ["a tap that stops a running scroll", (t, el) => { t.g.dispatchWindow("scroll", { timeStamp: t.at() + 5 }); t.tap(el); }]
]) {
  test(`touch: ${name} does nothing to field or greenhouse`, () => {
    for (const pick of [t => t.cell(0), t => t.gh(0)]) {
      const t = setup({ random: () => 0.5 });
      const before = t.snapshot();
      const draws = t.draws();
      gesture(t, pick(t));
      assert.equal(t.snapshot(), before);
      assert.equal(t.draws(), draws, "no gameplay draw");
      t.g.dispose();
    }
  });
}

test("touch: without drag mode a swipe across plots never acts", () => {
  const t = setup();
  const before = t.snapshot();
  t.down(t.cell(0));
  t.move(t.cell(1), { clientX: 180 });
  t.move(t.cell(2), { clientX: 260 });
  t.up(t.cell(2), { clientX: 260 });
  assert.equal(t.snapshot(), before);
  t.g.dispose();
});

test("touch: a settled scroll does not swallow the next tap", () => {
  const t = setup();
  t.g.dispatchWindow("scroll", { timeStamp: t.at() - 500 });
  t.tap(t.cell(0));
  assert.equal(t.S().plots[0].crop, "wheat");
  t.g.dispose();
});

test("drag mode: each plot once, never unlocks, and turning it off restores tap only", () => {
  const t = setup();
  const button = t.g.document.getElementById("dragMode");
  button.onclick();
  assert.equal(button.getAttribute("aria-pressed"), "true");

  const locked = t.S().plots.findIndex(p => !p.open);
  const open = t.S().plots.filter(p => p.open).length;
  t.down(t.cell(locked));
  t.move(t.cell(0), { clientX: 200 });
  assert.equal(t.S().plots.filter(p => p.open).length, open, "a swipe from a locked plot unlocks nothing");
  assert.equal(t.S().plots[0].crop, "wheat");
  t.move(t.cell(1), { clientX: 260 });
  const after = t.snapshot();
  t.move(t.cell(0), { clientX: 200 });
  t.move(t.cell(1), { clientX: 260 });
  assert.equal(t.snapshot(), after, "no repeat inside one gesture");
  t.up(t.cell(1));
  assert.equal(t.snapshot(), after, "release adds nothing");
  t.move(t.cell(2), { clientX: 320 });
  assert.equal(t.S().plots[2].crop, null, "no drag after release");

  t.down(t.cell(2));
  assert.equal(t.S().plots[2].crop, null, "the first plot waits for movement or release");
  t.cancel();
  t.move(t.cell(3), { clientX: 200 });
  assert.equal(t.S().plots[2].crop, null);
  assert.equal(t.S().plots[3].crop, null);

  t.down(t.cell(2));
  t.move(t.cell(3), { clientX: 200 });
  t.down(t.cell(4), { pointerId: 2, isPrimary: false });
  t.move(t.cell(5), { clientX: 260 });
  assert.equal(t.S().plots[4].crop, null);
  assert.equal(t.S().plots[5].crop, null, "a second finger ends the drag");

  button.onclick();
  assert.equal(button.getAttribute("aria-pressed"), "false");
  const off = t.snapshot();
  t.down(t.cell(4));
  t.move(t.cell(5), { clientX: 200 });
  t.up(t.cell(5), { clientX: 200 });
  assert.equal(t.snapshot(), off);
  t.g.dispose();
});

test("drag mode: a harvested plot is not replanted when the same gesture returns to it", () => {
  const t = setup();
  Object.assign(t.S().plots[0], { crop: "wheat", at: 0, dur: 1, wet: false });
  t.g.document.getElementById("dragMode").onclick();
  t.down(t.cell(0));
  t.move(t.cell(1), { clientX: 200 });
  assert.equal(t.S().plots[0].crop, null, "harvested");
  t.move(t.cell(0));
  t.move(t.cell(0), { clientX: 120 });
  assert.equal(t.S().plots[0].crop, null);
  t.g.dispose();
});

test("drag mode: field and greenhouse touchmove is held only while the mode is on", () => {
  const t = setup();
  const prevented = id => {
    let held = false;
    t.g.document.getElementById(id).dispatchEvent({ type: "touchmove", target: { closest: () => true }, preventDefault: () => { held = true; } });
    return held;
  };
  const button = t.g.document.getElementById("dragMode");
  for (const id of ["field", "ghWrap"]) assert.equal(prevented(id), false);
  button.onclick();
  for (const id of ["field", "ghWrap"]) assert.equal(prevented(id), true);
  button.onclick();
  for (const id of ["field", "ghWrap"]) assert.equal(prevented(id), false);
  t.g.dispose();
});

test("mouse: still acts on press, and another pointer cannot steer or end its drag", () => {
  const t = setup();
  const mouse = { pointerType: "mouse", pointerId: 7 };
  t.down(t.cell(0), mouse);
  assert.equal(t.S().plots[0].crop, "wheat");
  t.move(t.cell(1), { pointerType: "touch", pointerId: 8 });
  assert.equal(t.S().plots[1].crop, null);
  t.up(t.cell(1), { pointerType: "touch", pointerId: 8 });
  t.move(t.cell(2), mouse);
  assert.equal(t.S().plots[2].crop, "wheat");
  t.g.dispose();
});

// iOS Safari zooms into a focused field whose text is under 16px and stays zoomed.
test("touch: text fields are at least 16px and the page never limits manual zoom", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const viewport = html.match(/<meta name="viewport" content="([^"]*)"/)[1];
  assert.doesNotMatch(viewport, /maximum-scale|user-scalable|minimum-scale/);
  const rule = html.match(/@media \(any-pointer:coarse\)\{\s*\.modal textarea,\.steward-select,\.steward-input\{font-size:max\(16px,1rem\)\}\s*\}/);
  assert.ok(rule, "touch font-size rule is missing");
  // Same specificity as the desktop sizes, so it has to come after them.
  for (const base of [".steward-select,.steward-input{", ".modal textarea{"]) assert.ok(html.indexOf(base) < rule.index, base);
});
