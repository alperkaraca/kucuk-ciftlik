// KF-UX.6B: capacity-based earn quests and the read-only goals card.
import test from "node:test";
import assert from "node:assert/strict";
import * as prog from "../src/core/progression-actions.mjs";
import * as rules from "../src/core/rules.mjs";
import { nextGoals } from "../src/ui/farm-goals.mjs";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const crop = sell => ({ n: "x", e: "x", cost: 1, sell, t: 10 });
// Level-average evolved sell values used in the approved table.
const CROPS = { wheat: crop(12), corn: crop(170), melon: crop(4500), e10: crop(5785), e17: crop(18104), e30: crop(61394), e100: crop(817175), huge: crop(5e8) };
const CATALOGS = { crops: CROPS, products: { egg: { n: "Yumurta", v: 8 } }, recipes: [] };

const plots = (open, key = null, total = 36) => Array.from({ length: total }, (_, i) => ({ open: i < open, crop: i < open ? key : null, at: 0, dur: 0, wet: false }));
const farm = (level, extra = {}) => ({
  coins: 0, xp: rules.levelThreshold(level), set: 0, gen: [], ach: {}, achTier: {}, up: { price: 0, stand: 0 },
  plots: plots(16), gh: { own: false, plots: plots(4, null, 4) }, inv: {}, hot: [], season: 0, ev: null,
  hen: { own: false }, cow: { own: false }, bee: { own: false }, quests: [], stats: { earned: 0 }, ...extra
});
const EARN = () => 0.99; // the last bucket of every weight table
const quest = (state, rng = EARN, hasEarnQuest = false) => prog.generateQuest(state, CATALOGS, { rng, hasEarnQuest }).data.quest;

test("below level 10 the earn quest is unchanged and may repeat", () => {
  for (const level of [1, 9]) {
    const state = farm(level, { plots: plots(16, level === 1 ? "wheat" : "melon") });
    const n = 300 * level;
    assert.deepEqual(quest(state), { t: "earn", n, p: 0, r: Math.round(n * 0.25) });
    assert.equal(quest(state, EARN, true).t, "earn");
  }
});

test("from level 10 the target is half the open plots times the capacity value", () => {
  for (const [level, key, n, r] of [[10, "e10", 32392, 8098], [17, "e17", 101384, 25346], [30, "e30", 343808, 85952], [100, "e100", 4576184, 1144046]]) {
    assert.deepEqual(quest(farm(level, { plots: plots(16, key) })), { t: "earn", n, p: 0, r }, `level ${level}`);
  }
});

test("capacity decides: a small farm stays small, one expensive item never counts", () => {
  const target = extra => quest(farm(17, extra)).n;
  assert.equal(target({ plots: plots(6, "corn") }), 5100);
  assert.equal(target({ plots: plots(8, "melon") }), 12600);
  assert.equal(target({ plots: plots(32, "e17") }), 202768);
  const oneExpensive = plots(16, "wheat");
  oneExpensive[0].crop = "e17";
  assert.equal(target({ plots: oneExpensive }), 5100);
  assert.equal(target({ plots: plots(16), inv: { e17: 1 } }), 5100, "a single stored item");
  assert.equal(target({ plots: plots(16, "wheat"), inv: { e17: 500 } }), 5100, "old stock behind a full field");
});

test("harvested stock stands in for empty plots, and greenhouse plots count", () => {
  assert.equal(quest(farm(17, { inv: { e17: 16 } })).n, 101384);
  assert.equal(quest(farm(17, { inv: { e17: 7 } })).n, 5100, "fewer than half the plots");
  assert.equal(quest(farm(17)).n, 5100, "nothing planted, nothing stored");
  const gh = { own: true, plots: plots(4, "e17", 4) };
  assert.equal(quest(farm(17, { plots: plots(16, "e17"), gh })).n, 126730);
});

test("season, hot item and fair do not move the target; lasting bonuses do", () => {
  const base = quest(farm(17, { plots: plots(16, "e17") })).n;
  assert.equal(quest(farm(17, { plots: plots(16, "e17"), season: 2, hot: ["e17"], ev: { k: "fair" } })).n, base);
  assert.ok(quest(farm(17, { plots: plots(16, "e17"), up: { price: 5, stand: 3 } })).n > base);
});

test("the target and reward never pass what the save validator accepts", () => {
  const q = quest(farm(17, { plots: plots(36, "huge") }));
  assert.deepEqual(q, { t: "earn", n: prog.QUEST_TARGET_MAX, p: 0, r: prog.QUEST_TARGET_MAX / 4 });
  // A save holding that quest still loads.
  const storage = createMemoryStorage();
  const g = loadGame({ storage });
  g.kf.getState().quests = [{ ...q }];
  g.kf.api.save();
  g.dispose();
  const again = loadGame({ storage });
  assert.deepEqual(again.kf.getState().quests[0], q);
});

test("at most one earn quest from level 10, with the same number of draws", () => {
  const counted = () => { let draws = 0; const rng = () => { draws++; return 0.99; }; return { rng, draws: () => draws }; };
  const state = farm(17, { plots: plots(16, "e17") });
  const a = counted();
  const added = prog.ensureQuestSlots(state, CATALOGS, { rng: a.rng }).data.quests;
  assert.deepEqual(added.map(q => q.t), ["earn", "deal", "deal"]);
  assert.equal(a.draws(), 3, "one draw per quest, as before");

  const replace = quests => prog.replaceQuestAtIndex({ ...state, quests }, CATALOGS, { questIndex: 0, rng: EARN }).data.quest.t;
  const earn = { t: "earn", n: 5100, p: 0, r: 1275 }, deal = { t: "deal", n: 5, p: 0, r: 1 };
  assert.equal(replace([earn, deal, deal]), "earn", "the finished quest itself does not block");
  assert.equal(replace([deal, earn, deal]), "deal");

  const old = [earn, earn, earn];
  assert.equal(prog.ensureQuestSlots({ ...state, quests: old }, CATALOGS, { rng: EARN }).data.addedCount, 0);
  assert.deepEqual(old, [earn, earn, earn], "active quests are never rewritten");
});

const UPGRADES = { fund: { n: "Çiftçi Kooperatifi", base: 4000, max: 5, lv: 9 }, fert: { n: "Gübre", base: 200, max: 5 } };
const setName = i => `set${i}`;

test("goals card: three read-only rows from existing prices and thresholds", () => {
  const deepFreeze = o => (Object.values(o).forEach(v => v && typeof v === "object" && deepFreeze(v)), Object.freeze(o));
  const state = deepFreeze({ ...farm(10, { coins: 300, plots: plots(10, null, 16) }), up: { fund: 0, fert: 5 } });
  const goals = nextGoals(state, { upgrades: UPGRADES, setName });
  assert.deepEqual(goals.map(g => [g.horizon, g.title, g.tab]), [
    ["Yakın", "11. tarlayı aç", undefined],
    ["Orta", "Sv 11 için XP kazan", "market"],
    ["Uzak", "set1 arazisine geç (2. set)", "shop"]
  ]);
  const xp = (rules.levelThreshold(11) - rules.levelThreshold(10)).toLocaleString("tr-TR");
  assert.deepEqual(goals.map(g => g.how), [
    "Tarlada kilitli kareye dokun · 456 🪙 (156 🪙 eksik)",
    `Pazarda ürün sat veya Atölye’de üret · ${xp} XP kaldı`,
    "Önce tarlada 6 tarla daha aç, sonra Dükkân › Arazi Seti › Yeni set · 9.749 🪙 daha biriktir"
  ]);
  assert.ok(goals.every(g => g.why));
  const done = { ...state, coins: 1e9, plots: plots(16, null, 16), up: { fund: 5, fert: 0 } };
  const [upgrade, , land] = nextGoals(done, { upgrades: { ...UPGRADES, fert: { ...UPGRADES.fert, d: "Ekinler daha hızlı büyür" } }, setName });
  assert.deepEqual([upgrade.title, upgrade.how, upgrade.why, upgrade.tab],
    ["Gübre yükseltmesini al (1/5)", "Dükkân › Dükkân Yükseltmeleri · 200 🪙 (hazır)", "Ekinler daha hızlı büyür.", "shop"]);
  assert.equal(land.how, "Dükkân › Arazi Seti › Yeni set · altının yeterli");
});

test("page: the card waits for five harvests, adds no save field and changes nothing else", () => {
  const play = options => {
    const storage = createMemoryStorage();
    const g = loadGame({ storage, ...options });
    const box = () => g.document.getElementById("goalsBox").style.display;
    const before = box();
    g.kf.getState().stats.harvested = 5;
    g.kf.api.render();
    return { g, before, after: box(), html: g.document.getElementById("goalList").innerHTML, state: JSON.stringify(g.kf.getState()) };
  };
  const shown = play();
  assert.equal(shown.before, "none");
  assert.equal(shown.after, "");
  assert.equal(shown.html.match(/class="card"/g).length, 3);
  assert.match(shown.html, /data-go="market">Pazara git/);
  const without = play({ farmGoals: { nextGoals: () => [] } });
  assert.equal(shown.state, without.state);
  assert.ok(!Object.keys(shown.g.kf.getState()).some(k => /goal/i.test(k)));
});
