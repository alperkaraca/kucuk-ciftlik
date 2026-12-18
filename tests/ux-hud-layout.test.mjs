import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as farmHud from "../src/ui/farm-hud.mjs";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const BASE_TIME = 1_760_000_000_000;

test("1. Responsive layout profiles cover all 7 required widths (320, 390, 430, 768, 1024, 1280, 1440px)", () => {
  const cases = [
    [320, "compact-mobile", false, 3, 2, 2],
    [390, "mobile", false, 4, 2, 2],
    [430, "mobile", false, 4, 3, 2],
    [768, "tablet", false, 6, 3, 4],
    [1024, "desktop", true, 6, 3, 4],
    [1280, "wide-desktop", true, 6, 3, 4],
    [1440, "wide-desktop", true, 6, 3, 4]
  ];
  for (const [width, mode, isTwoColumn, toolColumns, statsColumns, quickbarAutoColumns] of cases) {
    const p = farmHud.getResponsiveLayoutProfile(width);
    assert.equal(p.mode, mode, `width=${width}`);
    assert.equal(p.isTwoColumn, isTwoColumn, `width=${width}`);
    assert.equal(p.toolColumns, toolColumns, `width=${width}`);
    assert.equal(p.statsColumns, statsColumns, `width=${width}`);
    assert.equal(p.quickbarAutoColumns, quickbarAutoColumns, `width=${width}`);
  }
});

test("2. WAI-ARIA tablist keyboard navigation and state helpers behave deterministically", () => {
  assert.deepEqual(farmHud.resolveTabKeyTarget(farmHud.TAB_ORDER, 0, "ArrowRight"), { handled: true, nextIndex: 1, nextTab: "workshop" });
  assert.deepEqual(farmHud.resolveTabKeyTarget(farmHud.TAB_ORDER, 3, "ArrowRight"), { handled: true, nextIndex: 0, nextTab: "market" });
  assert.deepEqual(farmHud.resolveTabKeyTarget(farmHud.TAB_ORDER, 0, "ArrowLeft"), { handled: true, nextIndex: 3, nextTab: "shop" });
  assert.deepEqual(farmHud.resolveTabKeyTarget(farmHud.TAB_ORDER, 2, "Home"), { handled: true, nextIndex: 0, nextTab: "market" });
  assert.deepEqual(farmHud.resolveTabKeyTarget(farmHud.TAB_ORDER, 1, "End"), { handled: true, nextIndex: 3, nextTab: "shop" });
  assert.equal(farmHud.resolveTabKeyTarget(farmHud.TAB_ORDER, 1, "Enter").handled, false);

  const states = farmHud.getTabA11yStates("workshop");
  assert.equal(states.length, 4);
  const ws = states.find(s => s.tab === "workshop");
  const mk = states.find(s => s.tab === "market");
  assert.equal(ws.ariaSelected, "true");
  assert.equal(ws.tabIndex, "0");
  assert.equal(ws.panelHidden, false);
  assert.equal(mk.ariaSelected, "false");
  assert.equal(mk.tabIndex, "-1");
  assert.equal(mk.panelHidden, true);

  const seg = farmHud.getSegmentedGroupStates(["all", "top", "hot"], "hot");
  assert.deepEqual(seg.map(x => x.ariaPressed), ["false", "false", "true"]);

  const modals = farmHud.getModalA11yStates("settingsModal");
  assert.equal(modals.find(m => m.id === "settingsModal").ariaHidden, "false");
  assert.equal(modals.find(m => m.id === "dailyModal").ariaHidden, "true");
});

test("3. Modal A11y controller handles open/close, aria-hidden, Escape dismissal, Tab focus wrap, and focus restoration", () => {
  function makeMockEl(id, focusables = []) {
    const cls = new Set();
    const attrs = new Map();
    const el = {
      id,
      disabled: false,
      style: {},
      classList: {
        add: c => cls.add(c),
        remove: c => cls.delete(c),
        toggle(c, f) { if (f === undefined) { cls.has(c) ? cls.delete(c) : cls.add(c); } else if (f) cls.add(c); else cls.delete(c); },
        contains: c => cls.has(c)
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
      querySelectorAll: () => focusables,
      focus() { fakeDoc.activeElement = el; }
    };
    return el;
  }

  const triggerBtn = makeMockEl("btnSettings");
  const closeBtn = makeMockEl("closeSettings");
  const resetBtn = makeMockEl("btnReset");
  const settingsModal = makeMockEl("settingsModal", [closeBtn, resetBtn]);
  const welcomeModal = makeMockEl("welcomeModal", [makeMockEl("okWelcome")]);

  const byId = new Map([
    ["btnSettings", triggerBtn],
    ["closeSettings", closeBtn],
    ["btnReset", resetBtn],
    ["settingsModal", settingsModal],
    ["welcomeModal", welcomeModal]
  ]);
  const fakeDoc = {
    body: makeMockEl("body"),
    activeElement: triggerBtn,
    getElementById: id => byId.get(id) || null
  };

  let welcomeCustomClosed = false;
  const ctrl = farmHud.createModalA11yController({
    document: fakeDoc,
    modalIds: ["settingsModal", "welcomeModal"],
    onDismissMap: {
      welcomeModal: () => {
        welcomeCustomClosed = true;
        ctrl.closeModal("welcomeModal");
      }
    }
  });

  assert.equal(settingsModal.getAttribute("aria-hidden"), "true");
  assert.equal(ctrl.openModal("settingsModal", { triggerEl: triggerBtn, initialFocusId: "closeSettings" }), true);
  assert.equal(settingsModal.classList.contains("on"), true);
  assert.equal(settingsModal.getAttribute("aria-hidden"), "false");
  assert.equal(fakeDoc.activeElement, closeBtn);

  // Shift+Tab from first element wraps to last element
  let prevented = false;
  assert.equal(ctrl.handleKeydown({ key: "Tab", shiftKey: true, preventDefault: () => { prevented = true; } }), true);
  assert.equal(prevented, true);
  assert.equal(fakeDoc.activeElement, resetBtn);

  // Tab from last element wraps to first element
  assert.equal(ctrl.handleKeydown({ key: "Tab", shiftKey: false, preventDefault: () => {} }), true);
  assert.equal(fakeDoc.activeElement, closeBtn);

  // Escape closes settingsModal and restores focus to triggerBtn
  assert.equal(ctrl.handleKeydown({ key: "Escape", preventDefault: () => {} }), true);
  assert.equal(settingsModal.classList.contains("on"), false);
  assert.equal(settingsModal.getAttribute("aria-hidden"), "true");
  assert.equal(fakeDoc.activeElement, triggerBtn);

  // Custom dismiss callback fires on welcomeModal Escape
  ctrl.openModal("welcomeModal");
  assert.equal(ctrl.handleKeydown({ key: "Escape", preventDefault: () => {} }), true);
  assert.equal(welcomeCustomClosed, true);
  assert.equal(welcomeModal.classList.contains("on"), false);

  ctrl.destroy();
});

test("4. Static HTML/CSS integrity: zero duplicate IDs, no body overflow-x:hidden masking, WAI-ARIA links, and responsive rules", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const markupOnly = html.slice(html.indexOf("<body>"), html.indexOf("<script>"));

  // Check zero duplicate static element IDs
  const ids = [...markupOnly.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  const duplicates = [...counts.entries()].filter(([, c]) => c > 1);
  assert.deepEqual(duplicates, [], `Duplicate DOM IDs found: ${JSON.stringify(duplicates)}`);

  // Ensure body does NOT mask horizontal overflow with overflow-x:hidden
  const bodyCss = html.match(/body\{[^}]*\}/);
  assert.ok(bodyCss, "Expected body CSS block");
  assert.ok(!/overflow-x\s*:\s*hidden/i.test(bodyCss[0]), "Do not mask horizontal overflow with body { overflow-x: hidden }");

  // Required responsive media queries & accessibility rules
  for (const rule of [
    "@media (min-width:768px)",
    "@media (min-width:1024px)",
    "@media (min-width:1280px)",
    "@media (min-width:1440px)",
    "@media (max-width:420px)",
    "@media (max-width:360px)",
    "@media (prefers-reduced-motion:reduce)",
    ":focus-visible"
  ]) {
    assert.ok(html.includes(rule), `Missing CSS rule: ${rule}`);
  }

  // WAI-ARIA tab-to-tabpanel relationships & modal aria-hidden
  for (const tab of farmHud.TAB_ORDER) {
    assert.ok(markupOnly.includes(`id="tabbtn-${tab}"`), `Missing tab button id for ${tab}`);
    assert.ok(markupOnly.includes(`aria-controls="tab-${tab}"`), `Missing aria-controls for ${tab}`);
    assert.ok(markupOnly.includes(`aria-labelledby="tabbtn-${tab}"`), `Missing aria-labelledby for ${tab}`);
  }
  for (const modalId of farmHud.MODAL_IDS) {
    assert.match(markupOnly, new RegExp(`id="${modalId}"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-hidden="true"`));
  }
});

test("5. Zero gameplay Math.random() or Date.now() consumption in src/ui/farm-hud.mjs", () => {
  const realRand = Math.random;
  const realNow = Date.now;
  let randCalls = 0;
  let nowCalls = 0;
  Math.random = () => { randCalls++; return 0.5; };
  Date.now = () => { nowCalls++; return BASE_TIME; };
  try {
    for (const w of [320, 390, 430, 768, 1024, 1280, 1440]) {
      farmHud.getResponsiveLayoutProfile(w);
    }
    farmHud.resolveTabKeyTarget(farmHud.TAB_ORDER, 0, "ArrowRight");
    farmHud.getTabA11yStates("quests");
    farmHud.getSegmentedGroupStates(["all", "can"], "can");
    farmHud.getModalA11yStates("dailyModal");
    assert.equal(randCalls, 0);
    assert.equal(nowCalls, 0);
  } finally {
    Math.random = realRand;
    Date.now = realNow;
  }
});

test("6. Live app integration: farmHud wiring, keyboard tab navigation, filter aria-pressed, quickbar class, Escape modals, and save integrity", () => {
  const storage = createMemoryStorage();
  let rngCalls = 0;
  const g = loadGame({
    startTime: BASE_TIME,
    storage,
    random: () => { rngCalls++; return 0.25; }
  });
  try {
    assert.equal(g.kf.farmHud.createModalA11yController, farmHud.createModalA11yController);

    // First-time boot opens welcomeModal with aria-hidden="false"; Escape closes it and sets welcomed=true
    const welcomeEl = g.document.getElementById("welcomeModal");
    assert.equal(welcomeEl.classList.contains("on"), true);
    assert.equal(welcomeEl.getAttribute("aria-hidden"), "false");

    const rngBeforeUx = rngCalls;
    g.document.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
    assert.equal(welcomeEl.classList.contains("on"), false);
    assert.equal(welcomeEl.getAttribute("aria-hidden"), "true");
    assert.equal(g.kf.getState().welcomed, true);

    // Keyboard ArrowRight on market tab switches to workshop and updates aria-selected, tabindex, hidden
    const marketTab = g.document.getElementById("tabbtn-market");
    const workshopTab = g.document.getElementById("tabbtn-workshop");
    marketTab.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault() {} });
    assert.equal(g.kf.getState().tab, "workshop");
    assert.equal(workshopTab.getAttribute("aria-selected"), "true");
    assert.equal(workshopTab.getAttribute("tabindex"), "0");
    assert.equal(marketTab.getAttribute("aria-selected"), "false");
    assert.equal(marketTab.getAttribute("tabindex"), "-1");
    assert.equal(g.document.getElementById("tab-market").getAttribute("hidden"), "");
    assert.equal(g.document.getElementById("tab-workshop").getAttribute("hidden"), null);

    // Segmented controls update aria-pressed
    g.document.getElementById("tfHot").click();
    assert.equal(g.document.getElementById("tfHot").getAttribute("aria-pressed"), "true");
    assert.equal(g.document.getElementById("tfAll").getAttribute("aria-pressed"), "false");

    // Quickbar uses CSS class .has-auto rather than inline gridTemplateColumns override
    g.kf.getState().up.auto = 1;
    g.kf.api.render();
    assert.equal(g.document.getElementById("quickbar").classList.contains("has-auto"), true);
    assert.equal(g.document.getElementById("qAuto").getAttribute("aria-pressed"), "true");

    // Settings modal open & Escape close
    g.document.getElementById("btnSettings").click();
    assert.equal(g.document.getElementById("settingsModal").getAttribute("aria-hidden"), "false");
    g.document.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
    assert.equal(g.document.getElementById("settingsModal").getAttribute("aria-hidden"), "true");

    // Zero gameplay RNG consumed by HUD/keyboard/modal interactions
    assert.equal(rngCalls, rngBeforeUx);

    // Save schema v2 intact
    const saved = JSON.parse(storage.getItem("ciftlik-v1"));
    assert.equal(saved.schemaVersion, 2);
  } finally {
    g.dispose();
  }
});

test("7. Field and greenhouse plot buttons respond to Enter and Space keyboard activation", () => {
  const g = loadGame({ startTime: BASE_TIME, seed: 611 });
  try {
    const s = g.kf.getState();
    s.coins = 2000;
    s.tool = "wheat";
    g.kf.api.render();
    g.document.getElementById("btnBuyGh").click();
    assert.equal(s.gh.own, true);

    const fieldPlot0 = g.document.getElementById("field").children[0];
    let prevented = false;
    fieldPlot0.dispatchEvent({ type: "keydown", key: "Enter", repeat: true, preventDefault() { prevented = true; } });
    assert.equal(s.plots[0].crop, null);
    fieldPlot0.dispatchEvent({ type: "keydown", key: "Enter", repeat: false, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(s.plots[0].crop, "wheat");

    const ghPlot0 = g.document.getElementById("ghField").children[0];
    prevented = false;
    ghPlot0.dispatchEvent({ type: "keydown", key: " ", repeat: false, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(s.gh.plots[0].crop, "wheat");
  } finally {
    g.dispose();
  }
});
