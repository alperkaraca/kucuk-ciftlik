// KF-03D.4: the headless farm is the real page without the DOM. Both get the same save, seed,
// clock and player actions; after every step the whole state must be byte-identical, and at every
// reload so must the stored record. The D.4 measurements rest on this. KF_EQ_MODE=compat compares
// in compatibility mode instead, which is how the pre-D.3 baseline copy is checked.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadGame, createMemoryStorage, createMulberry32, farmText } from "./helpers/game-harness.mjs";
import { openHeadlessFarm } from "./helpers/headless-farm.mjs";
import * as saveState from "../src/core/save-state.mjs";
import * as rules from "../src/core/rules.mjs";

const FIXTURES = path.join(import.meta.dirname, "fixtures/saves");
const fixture = file => JSON.parse(fs.readFileSync(path.join(FIXTURES, file), "utf8"));
const KEY = saveState.SAVE_STORAGE_KEY;
const T0 = 1_760_000_000_000;
const STREAMS = ["world", "orders", "quests", "evolution", "harvest", "plant"];

/** Money, levels and upgrades enough that every kind of action gets to do something. */
function busy(save) {
  const out = { ...save, coins: 5_000_000, lastSeen: T0, lastPass: T0, welcomed: true };
  out.up = { ...out.up, auto: 3, irrig: 2, luck: 2 };
  return out;
}

const allOpen = save => ({ ...save, plots: save.plots.map(p => ({ ...p, open: true })) });

const START = [
  ["new farm", null],
  ["level 10", fixture("level-10.json")],
  ["level 10, one XP short", { ...busy(fixture("level-10.json")), xp: rules.levelThreshold(10) - 1 }],
  ["steward farm", busy(fixture("steward-farm.json"))],
  ["level 50", busy(fixture("level-50.json"))],
  ["level 300", busy(fixture("level-300.json"))],
  ["ready for new land", allOpen(busy(fixture("level-10.json")))]
];

// Each player action, once through the page's own controls and once through the flow.
const click = (g, id) => { const el = g.document.getElementById(id); el.onclick({ target: el }); };
const ACTIONS = {
  plot: (pick, s) => { const i = pick(s.plots.length); return [g => g.kf.api.clickPlot(i), f => f.flow.interactPlot(i, { tool: f.state.tool, drag: false })]; },
  gh: (pick, s) => { const i = pick(s.gh.plots.length); return [g => g.kf.api.clickGh(i), f => f.flow.interactGreenhouse(i, { tool: f.state.tool, drag: false })]; },
  tool: (pick, s, crops) => {
    const open = Object.keys(crops).filter(k => rules.cropLevelRequirement(k, crops) <= rules.playerLevel(s.xp));
    const k = pick(5) === 0 ? "water" : open[pick(open.length)];
    return [g => { g.kf.getState().tool = k; }, f => { f.state.tool = k; }];
  },
  harvestAll: () => [g => click(g, "qHarvest"), f => f.flow.harvestAll()],
  plantAll: () => [g => click(g, "qPlant"), f => f.flow.plantAll(f.state.tool)],
  waterAll: () => [g => click(g, "qWater"), f => f.flow.waterAll()],
  sellCrop: (pick, s) => { const keys = Object.keys(s.inv).filter(k => s.inv[k] > 0); const k = keys[pick(keys.length)] ?? "wheat"; return [g => g.kf.api.sellMarket(k), f => f.flow.sellCrop(k)]; },
  sellProduct: pick => { const k = ["egg", "milk", "honey"][pick(3)]; return [g => g.kf.api.sellProd(k), f => f.flow.sellProduct(k)]; },
  sellToFarmer: (pick, s) => { const i = pick(Math.max(1, s.farmers.length)); return [g => g.kf.api.sellTo(i), f => f.flow.sellToFarmer(i)]; },
  craft: (pick, s, crops, recipes) => { const i = pick(recipes.length); return [g => g.kf.api.craft(i, 1), f => f.flow.craft(i, 1)]; },
  animal: pick => { const k = ["hen", "cow", "bee"][pick(3)]; return [g => click(g, k), f => f.flow.animal(k)]; },
  daily: () => [g => click(g, "btnClaimDaily"), f => f.flow.claimDaily()],
  upgrade: (pick, s) => { const keys = Object.keys(s.up); const k = keys[pick(keys.length)]; return [g => g.kf.api.buyUp(k), f => f.flow.buyUpgrade(k)]; },
  land: () => [g => { g.kf.api.landClick(); g.kf.api.landClick(); }, f => f.buyLand()],
  steward: () => [g => click(g, "qAuto"), f => f.flow.toggleSteward()],
  stewardPlan: (pick, s, crops) => {
    const open = Object.keys(crops).filter(k => rules.cropLevelRequirement(k, crops) <= rules.playerLevel(s.xp));
    const k = open[pick(open.length)];
    const patch = { plantCrop: k, fieldPlan: [[k, pick(s.plots.filter(p => p.open).length) + 1]] };
    return [g => g.kf.api.updateStewardConfig(patch), f => f.flow.updateSteward(patch)];
  }
};
// Weighted so that the field is worked often and the rare actions still happen.
const BAG = ["plot", "plot", "plot", "gh", "tool", "tool", "harvestAll", "harvestAll", "plantAll", "plantAll", "waterAll",
  "sellCrop", "sellCrop", "sellProduct", "sellToFarmer", "sellToFarmer", "craft", "animal", "daily", "upgrade", "land", "steward", "stewardPlan"];
const WAITS = [300, 300, 1_000, 5_000, 30_000, 200_000];

function run(start, script, { steps, reloads = [] }) {
  const clock = { ms: T0 };
  const seedWords = [start.length + 1, 7];
  const rand = createMulberry32(script);
  const pick = n => Math.floor(rand() * n);
  const storage = createMemoryStorage(start[1] === null ? {} : { [KEY]: JSON.stringify(start[1]) });
  // In compatibility mode each side has its own copy of one injected source, kept across reloads.
  const pageSource = createMulberry32(script + 1), headSource = createMulberry32(script + 1);
  const openPage = () => loadGame({ storage, ...(COMPAT ? { random: pageSource } : { seeded: true }), env: { nowMs: () => clock.ms, seedWords: () => [...seedWords], visualRandom: createMulberry32(3) } });
  const openHead = raw => openHeadlessFarm({ raw, clock, seedWords, random: COMPAT ? headSource : undefined });
  let page = openPage();
  let head = openHead(start[1]);
  const same = label => assert.equal(JSON.stringify(head.state), JSON.stringify(page.kf.getState()), `${start[0]}, script ${script}: ${label}`);
  same("boot");
  const changed = new Set();
  for (let step = 1; step <= steps; step++) {
    clock.ms += WAITS[pick(WAITS.length)];
    page.kf.api.tick();
    head.flow.tick();
    same(`step ${step}, tick`);
    const name = BAG[pick(BAG.length)];
    const [onPage, headless] = ACTIONS[name](pick, head.state, head.catalogs.crops, head.catalogs.recipes);
    const before = JSON.stringify(head.state);
    onPage(page);
    headless(head);
    same(`step ${step}, ${name}`);
    if (JSON.stringify(head.state) !== before) changed.add(name);
    if (reloads.includes(step)) {
      const stored = farmText(storage);
      assert.equal(head.disk ?? stored, stored, `${start[0]}: the stored record before reload ${step}`);
      page.dispose();
      // Long enough for an offline return.
      clock.ms += 7_200_000;
      page = openPage();
      head = openHead(JSON.parse(stored));
      same(`reload after step ${step}`);
    }
  }
  assert.deepEqual(head.halts, []);
  const result = { changed, state: head.state };
  page.dispose();
  return result;
}

// Player actions per starting farm. KF_EQ_STEPS=2000 for the long pass before a measurement run.
const STEPS = Number(process.env.KF_EQ_STEPS) || 150;
const COMPAT = process.env.KF_EQ_MODE === "compat";

test("headless equivalence: every step and reload of a played farm matches the real page", () => {
  const changed = new Set();
  const drawn = new Set();
  let grown = 0, sets = 0;
  for (const start of START) {
    const result = run(start, 11 + start[0].length, { steps: STEPS, reloads: [Math.floor(STEPS / 3), Math.floor(2 * STEPS / 3)] });
    for (const name of result.changed) changed.add(name);
    for (const stream of STREAMS) if (result.state.rng?.streams[stream] > 0) drawn.add(stream);
    grown += result.state.gen.length - (start[1]?.gen?.length ?? 0);
    sets += result.state.set - (start[1]?.set ?? 0);
  }
  // Without these the comparison above could be passing on actions that never do anything.
  assert.deepEqual([...changed].sort(), [...new Set(BAG)].sort(), "every kind of action changed a farm");
  assert.deepEqual([...drawn].sort(), COMPAT ? [] : [...STREAMS].sort(), "every stream was drawn");
  assert.ok(grown > 0, "a catalog grew by evolution");
  assert.ok(sets > 0, "a land set was bought");
});
