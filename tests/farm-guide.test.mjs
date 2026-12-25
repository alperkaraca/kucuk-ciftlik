import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GUIDE_AUTO_HARVEST_LIMIT, GUIDE_TIPS, isGuideVisible, nextGuideTip } from "../src/ui/farm-guide.mjs";
import { createMemoryStorage, loadGame, LEGACY_KEY, farmText } from "./helpers/game-harness.mjs";

const plot = (over = {}) => ({ open: true, crop: null, wet: false, ripe: false, ...over });
const farm = (over = {}) => ({
  guideDone: false, stats: { harvested: 0, deals: 0 }, inv: {}, prod: {},
  plots: [plot(), plot({ open: false })], gh: { own: false, plots: [] }, ...over
});
const tip = (state, session = {}) => nextGuideTip(state, { progress: p => (p.ripe ? 1 : 0.5), ...session });
const growing = plot({ crop: "wheat" });

test("guide: one tip by priority, harvest before water before sale before planting", () => {
  const all = farm({ plots: [plot({ crop: "wheat", ripe: true }), growing, plot()], inv: { wheat: 2 } });
  assert.equal(tip(all), "harvest");
  all.plots.shift();
  assert.equal(tip(all), "water");
  assert.equal(tip(all, { watered: true }), "sell");
  assert.equal(tip(all, { watered: true, sold: true }), "plant");
  assert.equal(tip(farm({ plots: [plot({ crop: "wheat", wet: true })] })), "wait");
  assert.equal(tip(farm()), "plant");
});

test("guide: a step the farm does not need is never offered", () => {
  assert.equal(tip(farm({ plots: [plot({ crop: "wheat", wet: true })], gh: { own: true, plots: [{ crop: "wheat", wet: true }] } })), "wait");
  assert.equal(tip(farm({ inv: { wheat: 3 }, stats: { harvested: 3, deals: 1 } })), "plant", "already sold to a farmer");
  assert.equal(tip(farm({ inv: { wheat: 0 }, prod: { bread: 0 } })), "plant", "nothing to sell");
  assert.equal(tip(farm({ prod: { bread: 1 } })), "sell");
  assert.equal(tip(farm({ gh: { own: false, plots: [{ crop: "wheat", ripe: true }] } })), "plant");
  assert.equal(tip(farm({ gh: { own: true, plots: [{ crop: "wheat", ripe: true }] } })), "harvest");
});

test("guide: shown by itself only below the harvest limit; a request outranks the limit, not a dismissal", () => {
  const at = harvested => farm({ stats: { harvested, deals: 0 } });
  assert.equal(GUIDE_AUTO_HARVEST_LIMIT, 5);
  assert.equal(isGuideVisible(at(4)), true);
  assert.equal(isGuideVisible(at(5)), false);
  assert.equal(isGuideVisible(at(900), { reopened: true }), true);
  assert.equal(isGuideVisible(farm({ guideDone: true }), { reopened: true }), false);
});

// ---- the page ----

const T0 = 1_800_000_000_000;

function visit(storage, clock) {
  const page = loadGame({ storage, env: { nowMs: () => clock.ms, visualRandom: () => 0.5 }, seeded: true });
  const el = id => page.document.getElementById(id);
  return {
    page,
    click: id => el(id).onclick({ target: el(id) }),
    state: () => page.kf.getState(),
    render: () => page.kf.api.render(),
    shown: () => el("guideBar").style.display !== "none",
    tip() {
      page.kf.api.render();
      return Object.keys(GUIDE_TIPS).find(key => GUIDE_TIPS[key] === el("guideTxt").textContent);
    },
    el
  };
}

const veteran = () => {
  const save = JSON.parse(readFileSync(new URL("./fixtures/saves/level-10.json", import.meta.url)));
  Object.assign(save, { guideDone: false, welcomed: true, lastSeen: T0, lastPass: T0 });
  save.stats = { ...save.stats, harvested: 500 };
  return createMemoryStorage({ [LEGACY_KEY]: JSON.stringify(save) });
};

test("guide page: a new farm is led through plant, water, harvest and a market sale", () => {
  const clock = { ms: T0 };
  const v = visit(createMemoryStorage(), clock);
  try {
    v.click("okWelcome");
    assert.equal(v.tip(), "plant");
    v.click("qPlant");
    assert.equal(v.tip(), "water");
    v.click("qWater");
    assert.equal(v.tip(), "wait");
    clock.ms += 3_600_000;
    assert.equal(v.tip(), "harvest");
    v.click("qHarvest");
    assert.equal(v.state().stats.harvested < GUIDE_AUTO_HARVEST_LIMIT, true);
    assert.equal(v.tip(), "sell");
    v.page.kf.api.sellMarket(Object.keys(v.state().inv).find(k => v.state().inv[k] > 0));
    assert.equal(v.state().stats.deals, 0, "a market sale is not a farmer deal");
    assert.equal(v.tip(), "plant");
  } finally {
    v.page.dispose();
  }
});

test("guide page: a dismissal survives a reload, and Settings brings the tips back", () => {
  const clock = { ms: T0 };
  const storage = createMemoryStorage();
  let v = visit(storage, clock);
  v.click("okWelcome");
  v.click("closeGuide");
  assert.equal(v.shown(), false);
  v.page.dispose();
  v = visit(storage, clock);
  v.render();
  assert.equal(v.shown(), false);
  v.click("btnTips");
  assert.equal(v.shown(), true);
  assert.equal(JSON.parse(farmText(storage)).guideDone, false);
  v.page.dispose();
});

test("guide page: an experienced farm sees nothing unasked, and asking lasts only for this visit", () => {
  const clock = { ms: T0 };
  const storage = veteran();
  let v = visit(storage, clock);
  v.render();
  assert.equal(v.shown(), false);
  v.click("btnTips");
  assert.equal(v.shown(), true);
  v.page.dispose();
  v = visit(storage, clock);
  v.render();
  assert.equal(v.shown(), false);
  assert.deepEqual(Object.keys(JSON.parse(farmText(storage))).filter(k => /guide|tip/i.test(k)), ["guideDone"], "no new save field");
  v.page.dispose();
});

test("guide page: coins, XP, stock, fields and random streams are the same with tips on and off", () => {
  const run = dismissed => {
    const clock = { ms: T0 };
    const v = visit(createMemoryStorage(), clock);
    v.click("okWelcome");
    if (dismissed) v.click("closeGuide");
    for (let round = 0; round < 3; round++) {
      v.click("qPlant");
      v.click("qWater");
      clock.ms += 3_600_000;
      v.page.kf.api.tick();
      v.render();
      v.click("qHarvest");
      v.page.kf.api.sellMarket("wheat");
    }
    const state = JSON.parse(JSON.stringify(v.state()));
    assert.equal(state.guideDone, dismissed);
    delete state.guideDone;
    v.page.dispose();
    return state;
  };
  assert.deepEqual(run(false), run(true));
});

test("guide page: the tip text is written only when it changes", () => {
  const v = visit(createMemoryStorage(), { ms: T0 });
  v.click("okWelcome");
  const node = v.el("guideTxt");
  let text = node.textContent, writes = 0;
  Object.defineProperty(node, "textContent", { get: () => text, set: value => { writes++; text = value; } });
  for (let i = 0; i < 20; i++) v.render();
  assert.equal(writes, 0);
  v.click("qPlant");
  v.render();
  v.render();
  assert.equal(writes, 1);
  v.page.dispose();
});
