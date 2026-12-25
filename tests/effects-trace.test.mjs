// KF-03C.0 effects trace. The fixture was recorded from the unmodified e6722b1 game code.
//
// The golden trace only sees the last status message of a step. This trace keeps the relative
// order of everything the KF-03C move could reorder:
//   T clock read, R gameplay draw, V visual draw, sfx:*, fx:*, pop:*, confetti, msg:*, status:*,
//   modal:*, rebuild:* (DOM rebuilds), render (end of a render pass), set/set!/remove storage.
// "#xxxxxx" after an effect is a digest of the game state at that moment, so a state change that
// moves across an effect is also visible.
//
// Observers only wrap injected modules and fake DOM elements. A second test replays every scenario
// without them and requires the same state, save, message, clock and RNG use.
//
// Targeted scenarios are stored as readable logs, the long play run as digests. On a mismatch, run
// with KF_TRACE_DUMP=<file> to write the full actual trace and diff it.
// Do not re-record to make a failing run pass. Recording refuses to overwrite an existing fixture.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { loadGame, createMemoryStorage, createMulberry32, farmText, isMigrationCopy, FARM_KEY } from "./helpers/game-harness.mjs";
import * as farmAudio from "../src/ui/farm-audio.mjs";
import * as farmWorldArt from "../src/ui/farm-world-art.mjs";
import * as farmHud from "../src/ui/farm-hud.mjs";

const FIXTURE = path.join(import.meta.dirname, "fixtures", "effects-trace.json");
const START = 1_760_000_000_000;
const KEY = "ciftlik-v1";
const sha = (x, n = 16) => createHash("sha256").update(x).digest("hex").slice(0, n);

// Storage failures are part of the environment, so they exist with and without observers.
function controlledStorage(initial, note) {
  const inner = createMemoryStorage(initial);
  const control = { failAll: false, failRemove: false, failWrites: new Set(), writes: 0 };
  const fail = name => { const e = new Error(name); e.name = name; return e; };
  return {
    control,
    raw: () => farmText(inner),
    api: {
      getItem: k => inner.getItem(k),
      // The trace records the game's own save text, not the record around it, under the name the
      // fixture was recorded with. Moving an older save across is not a game save.
      setItem(key, value) {
        if (isMigrationCopy(inner, key, String(value))) {
          if (control.failAll) throw fail("QuotaExceededError");
          inner.setItem(key, value);
          return;
        }
        const k = key === FARM_KEY ? KEY : key;
        const v = key === FARM_KEY ? JSON.parse(value).save : value;
        const index = control.writes++;
        if (control.failAll || control.failWrites.has(index)) {
          note("set! " + k);
          throw fail("QuotaExceededError");
        }
        note(`set ${k} ${sha(String(v), 6)}`);
        inner.setItem(key, value);
      },
      removeItem(k) {
        if (control.failRemove) { note("remove! " + k); throw fail("SecurityError"); }
        note("remove " + k);
        inner.removeItem(k);
      }
    }
  };
}

function observers(emit, effect) {
  const name = el => !el ? "-"
    : el.dataset?.idx !== undefined ? "plot" + el.dataset.idx
    : el.dataset?.gh !== undefined ? "gh" + el.dataset.gh
    : el.id || el.tagName;

  function watchDom(doc) {
    const byId = id => doc.getElementById(id);
    for (const [id, tag] of [["msg", "msg"], ["stewardStatus", "status"], ["saveStatus", "status:save"], ["stewardPlanMessage", "status:plan"]]) {
      const el = byId(id);
      let value = el.textContent;
      Object.defineProperty(el, "textContent", {
        get: () => value,
        set: v => { value = String(v); effect(`${tag}:${value}`); }
      });
    }
    for (const id of ["tools", "field", "ghWrap", "offBody"]) {
      const el = byId(id);
      const html = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "innerHTML");
      Object.defineProperty(el, "innerHTML", {
        get: () => html.get.call(el),
        // The offline window's text is built from data the KF-03C move will hand over.
        set: v => { effect(id === "offBody" ? `rebuild:${id} ${String(v)}` : "rebuild:" + id); html.set.call(el, v); }
      });
    }
    // renderDailyBtn is the last thing render() does.
    const gift = byId("btnGift").classList;
    const toggle = gift.toggle.bind(gift);
    gift.toggle = (c, force) => { emit("render"); return toggle(c, force); };
    const append = doc.body.appendChild.bind(doc.body);
    doc.body.appendChild = child => {
      if (child.className === "pop") {
        effect(String(child.style.left).endsWith("vw") ? "confetti" : "pop:" + child.textContent);
      }
      return append(child);
    };
  }

  return {
    farmAudio: {
      ...farmAudio,
      createAudioController(options) {
        const real = farmAudio.createAudioController(options);
        const sfx = Object.fromEntries(Object.entries(real.sfx).map(([k, fn]) => [k, () => { effect("sfx:" + k); return fn(); }]));
        return { ...real, sfx, syncState: (...a) => { effect("audio:sync"); return real.syncState(...a); } };
      }
    },
    farmWorldArt: {
      ...farmWorldArt,
      createFeedbackController(options) {
        watchDom(options.document);
        const real = farmWorldArt.createFeedbackController(options);
        return { ...real, trigger: (kind, el) => { effect(`fx:${kind}@${name(el)}`); return real.trigger(kind, el); } };
      }
    },
    farmHud: {
      ...farmHud,
      createModalA11yController(options) {
        const real = farmHud.createModalA11yController(options);
        return {
          ...real,
          openModal: (id, o) => { effect("modal:open " + id); return real.openModal(id, o); },
          closeModal: (id, o) => { effect("modal:close " + id); return real.closeModal(id, o); }
        };
      }
    }
  };
}

// Runs are collapsed: "T T T" becomes "T×3".
function compress(events) {
  const out = [];
  let count = 0;
  events.forEach((e, i) => {
    count++;
    if (events[i + 1] !== e) {
      out.push(count > 1 ? `${e}×${count}` : e);
      count = 0;
    }
  });
  return out;
}

function runScenario(scenario, observe) {
  const { seed = 42, initialSave, rawSave, storageSetup } = scenario;
  let events = [];
  let draws = 0;
  let g = null;
  const steps = [];
  const emit = token => { if (observe) events.push(token); };
  const effect = token => emit(g ? `${token} #${sha(JSON.stringify(g.kf.getState()), 6)}` : token);
  const raw = rawSave ?? (initialSave ? JSON.stringify(initialSave) : undefined);
  const storage = controlledStorage(raw === undefined ? {} : { [KEY]: raw }, emit);
  storageSetup?.(storage.control);
  const game = createMulberry32(seed);
  const visual = createMulberry32(seed + 1);
  const loaded = loadGame({
    startTime: START,
    clockReadStepMs: 1,
    storage: storage.api,
    onClockRead: () => emit("T"),
    random: () => { emit("R"); draws++; return game(); },
    env: { visualRandom: () => { emit("V"); return visual(); } },
    ...(observe ? observers(emit, effect) : {})
  });
  g = loaded;
  const S = () => g.kf.getState();
  const api = g.kf.api;
  const el = id => g.document.getElementById(id);
  function mark(label) {
    steps.push({
      label,
      state: sha(JSON.stringify(S())),
      saved: sha(String(storage.raw())),
      message: el("msg").textContent,
      now: g.now - START,
      draws,
      log: compress(events)
    });
    events = [];
  }
  const step = (label, fn) => { fn(); mark(label); };
  const ticks = (count, ms) => {
    for (let i = 0; i < count; i++) {
      g.advance(ms);
      api.tick();
      api.render();
    }
  };
  mark("boot");
  scenario.play({ g, S, api, el, step, mark, ticks, control: storage.control, stored: storage.raw });
  g.dispose();
  return steps;
}

// --- Scenario helpers ---

const PAST = START - 2 * 3600_000;
const plots = (open, crop = null) => Array.from({ length: 16 }, (_, i) => ({
  open: i < open, crop, at: crop ? PAST : 0, dur: crop ? 20_000 : 0, wet: false
}));
const save = extra => ({
  schemaVersion: 2, coins: 100_000, xp: 40_000, plots: plots(16),
  lastSeen: START, lastPass: START, lastAuto: START,
  next: START + 1e9, nextBulk: START + 1e9, nextEv: START + 1e9, seasonUntil: START + 1e9,
  welcomed: true, ...extra
});
const busyFarm = () => save({
  coins: 5_000_000, plots: plots(16, "carrot").map((p, i) => (i < 8 ? p : { ...p, crop: null, at: 0, dur: 0 })),
  gh: { own: true, plots: Array.from({ length: 4 }, () => ({ crop: null, at: 0, dur: 0, wet: true })) },
  hen: { own: true, eggs: 0, last: PAST }, cow: { own: true, milk: 0, last: PAST }, bee: { own: true, honey: 0, last: PAST },
  up: { auto: 3, irrig: 3, luck: 4, barn: 4, fund: 3, call: 2, coop: 2 },
  steward: {
    plantCrop: "wheat", collectEggs: true, collectMilk: true, collectHoney: true,
    autoWater: true, minCoins: 50, fieldPlan: [["wheat", 6], ["carrot", 4]], plantGreenhouse: true
  },
  autoOn: true,
  lastSeen: PAST, lastPass: PAST, lastAuto: PAST, next: PAST, nextBulk: PAST, nextEv: PAST, seasonUntil: PAST
});
const ripen = g => g.advance(3600_000);
const press = (el, id) => el(id).onclick();
const change = (el, id, value) => el(id).onchange({ target: Object.assign(el(id), { value }) });
const critter = (S, g, kind, i) => { S().crow = { kind, i, until: g.now + 8000 }; };
const quest = (t, k, n = 1) => ({ t, k, n, p: 0, r: 40 });

// --- Scenarios ---

const SCENARIOS = {
  newcomer: {
    play({ g, S, api, el, step }) {
      step("welcome", () => press(el, "okWelcome"));
      step("locked: drag does nothing", () => api.clickPlot(10, true));
      step("locked: out of order", () => api.clickPlot(15));
      const firstLocked = S().plots.findIndex(p => !p.open);
      step("locked: not enough coins", () => { S().coins = 0; api.clickPlot(firstLocked); });
      step("locked: unlock", () => { S().coins = 5000; api.clickPlot(firstLocked); });
      S().tool = "water";
      step("empty: water tool", () => api.clickPlot(0));
      step("empty: water tool drag", () => api.clickPlot(0, true));
      step("bulk plant with water tool", () => press(el, "qPlant"));
      step("bulk water, nothing", () => press(el, "qWater"));
      step("bulk harvest, nothing", () => press(el, "qHarvest"));
      S().tool = "wheat";
      step("plant", () => api.clickPlot(0));
      step("plant by drag", () => api.clickPlot(1, true));
      step("growing: not ready", () => api.clickPlot(0));
      step("growing: drag is silent", () => api.clickPlot(0, true));
      S().tool = "water";
      step("water", () => api.clickPlot(0));
      step("water by drag", () => api.clickPlot(1, true));
      step("already wet", () => api.clickPlot(0));
      S().tool = "wheat";
      step("not enough coins with a crop", () => { S().coins = 0; api.clickPlot(2); });
      step("not enough coins by drag", () => api.clickPlot(2, true));
      step("bulk plant, not enough coins", () => press(el, "qPlant"));
      ripen(g);
      step("harvest click", () => api.clickPlot(0));
      step("harvest drag", () => api.clickPlot(1, true));
      step("tip when broke and empty", () => { S().coins = 0; api.clickPlot(2); });
      step("bulk plant", () => { S().coins = 5000; press(el, "qPlant"); });
      step("bulk plant, no empty plot", () => press(el, "qPlant"));
      step("bulk water", () => press(el, "qWater"));
      ripen(g);
      step("bulk harvest", () => press(el, "qHarvest"));
      step("pointerdown binding", () => g.document.getElementById("field").children[0].dispatchEvent({ type: "pointerdown" }));
      step("keyboard binding", () => g.document.getElementById("field").children[1].dispatchEvent({ type: "keydown", key: "Enter" }));
      step("season pill", () => press(el, "seasonPill"));
      step("sell: no such order", () => api.sellTo(99));
      step("sell: not enough stock", () => {
        S().farmers = [{ n: "Ayşe", e: "👩", crop: "wheat", q: 9999, pay: 10, until: g.now + 1e6, dur: 1e6 }];
        api.sellTo(0);
      });
      step("sell: order", () => { S().inv.wheat = 10_002; api.sellTo(0); });
      step("market: one", () => { press(el, "sell1"); api.sellMarket("wheat"); });
      step("market: all", () => { press(el, "sellAll"); api.sellMarket("wheat"); });
      step("market: empty stock", () => api.sellMarket("wheat"));
      step("product: empty stock", () => api.sellProd("egg"));
      step("craft: missing ingredients", () => api.craft(0, 1));
      step("animal: not enough coins", () => { S().coins = 0; press(el, "hen"); });
      step("animal: buy", () => { S().coins = 5000; press(el, "hen"); });
      step("animal: owned and empty", () => press(el, "hen"));
      step("animal: collect", () => { S().hen.eggs = 2; press(el, "hen"); });
      step("daily modal", () => press(el, "btnGift"));
      step("daily claim", () => press(el, "btnClaimDaily"));
      step("daily: already claimed", () => press(el, "btnClaimDaily"));
      step("daily modal after claim", () => press(el, "btnGift"));
      step("upgrade: not enough coins", () => { S().coins = 0; api.buyUp("irrig"); });
      step("upgrade: unknown", () => api.buyUp("nope"));
      step("upgrade: bought", () => { S().coins = 50_000; api.buyUp("irrig"); });
      step("land: arm", () => api.landClick());
      step("land: closed plots drop the arm", () => api.landClick());
      step("preferences", () => { press(el, "tfTop"); press(el, "rfCan"); press(el, "btnMute"); press(el, "btnMusic"); press(el, "closeGuide"); });
      step("rendered buttons", () => {
        press(el, "tfTop");
        press(el, "tfHot");
        press(el, "rfAll");
        api.switchTab("market");
        Object.assign(S(), { coins: 100_000, inv: { wheat: 50 }, prod: { egg: 1 } });
        S().farmers = [{ n: "Ayşe", e: "👩", crop: "wheat", q: 1, pay: 10, until: g.now + 1e6, dur: 1e6 }];
        api.render();
        el("farmers").querySelectorAll(".sell")[0].onclick();
        el("inv").querySelectorAll(".mk")[0].onclick();
        el("shop").querySelectorAll(".sell")[0].onclick();
        Object.assign(S(), { inv: { wheat: 50, carrot: 50 }, prod: { egg: 50, milk: 50 } });
        // Recipes are built only while their tab is open: open it, then go back so the saved tab is unchanged.
        api.switchTab("workshop", false);
        api.switchTab("market", false);
        api.render();
        el("recipes").querySelectorAll("[data-i]")[0].onclick();
        el("recipes").querySelectorAll("[data-all]")[0].onclick();
      });
    }
  },

  greenhouse: {
    initialSave: save({ coins: 0, plots: plots(16) }),
    play({ g, S, api, el, step }) {
      step("buy: not enough coins", () => press(el, "btnBuyGh"));
      step("buy", () => { S().coins = 5000; press(el, "btnBuyGh"); });
      S().tool = "water";
      step("empty: water tool", () => api.clickGh(0));
      step("empty: water tool drag", () => api.clickGh(0, true));
      step("no such plot", () => api.clickGh(9));
      S().tool = "wheat";
      step("plant", () => api.clickGh(0));
      step("plant by drag", () => api.clickGh(1, true));
      step("growing", () => api.clickGh(0));
      step("growing by drag", () => api.clickGh(0, true));
      step("not enough coins", () => { S().coins = 0; api.clickGh(2); });
      step("not enough coins by drag", () => api.clickGh(2, true));
      ripen(g);
      step("harvest click", () => api.clickGh(0));
      step("harvest drag", () => api.clickGh(1, true));
      step("harvest empty", () => api.harvestGh(3));
      step("bulk plant", () => { S().coins = 5000; press(el, "qPlant"); });
      ripen(g);
      step("bulk harvest", () => press(el, "qHarvest"));
      const cell = i => g.document.getElementById("ghField").children[i];
      step("pointerdown binding", () => cell(0).dispatchEvent({ type: "pointerdown" }));
      step("keyboard binding", () => cell(1).dispatchEvent({ type: "keydown", key: " " }));
    }
  },

  critters: {
    seed: 11,
    initialSave: save({ plots: plots(16, "carrot").map((p, i) => (i < 4 ? { ...p, at: START, dur: 1e8 } : { ...p, crop: null, at: 0, dur: 0 })) }),
    play({ g, S, api, step, ticks }) {
      step("crow claim", () => { critter(S, g, "crow", 0); api.clickPlot(0); });
      step("mole claim", () => { critter(S, g, "mole", 6); api.clickPlot(6); });
      step("butterfly claim over rain", () => { S().ev = { k: "rain", until: g.now + 1e6 }; critter(S, g, "butterfly", 7); api.clickPlot(7); });
      step("critter claim with level up", () => { S().xp = g.kf.api.T(20) - 1; critter(S, g, "crow", 0); api.clickPlot(0); });
      step("crow eats", () => { critter(S, g, "crow", 1); ticks(1, 9000); });
      step("butterfly leaves", () => { critter(S, g, "butterfly", 2); ticks(1, 9000); });
      for (let i = 0; i < 12; i++) {
        step("event " + i, () => { S().ev = null; S().crow = null; S().nextEv = g.now; ticks(1, 300); });
      }
      step("event blocked by critter", () => { critter(S, g, "crow", 3); S().nextEv = g.now; ticks(1, 300); });
      step("season change", () => { S().seasonUntil = g.now; ticks(1, 300); });
    }
  },

  chains: {
    seed: 5,
    initialSave: save({
      xp: 0, up: { luck: 4 }, plots: plots(16, "wheat"),
      hen: { own: true, eggs: 3, last: START }
    }),
    play({ g, S, api, el, step }) {
      step("harvest: quest, multi level up, evolution", () => {
        S().xp = g.kf.api.T(12) - 1;
        S().quests = [quest("harvest", "wheat"), quest("harvest", "wheat", 2), quest("earn", null, 1e9)];
        api.clickPlot(0);
      });
      step("harvest: second quest completes", () => api.clickPlot(1));
      step("many harvests with luck", () => {
        S().tool = "wheat";
        for (let i = 0; i < 8; i++) { press(el, "qHarvest"); press(el, "qPlant"); ripen(g); }
      });
      step("order: deal and earn quests", () => {
        S().quests = [quest("deal", null), quest("earn", null), quest("deal", null)];
        S().inv.wheat = 100;
        S().farmers = [{ n: "Ayşe", e: "👩", crop: "wheat", q: 5, pay: 100, until: g.now + 1e6, dur: 1e6 }];
        api.sellTo(0);
      });
      step("market: earn quest", () => { S().quests = [quest("earn", null)]; api.sellMarket("wheat"); });
      step("craft: quest and level up", () => {
        const recipe = g.kf.getCatalogs().RECIPES[0];
        for (const [k, n] of Object.entries(recipe.need)) {
          (g.kf.getCatalogs().PROD[k] ? S().prod : S().inv)[k] = n * 3;
        }
        S().quests = [quest("craft", recipe.k)];
        S().xp = g.kf.api.T(14) - 1;
        api.craft(0, 2);
      });
      step("product sale with level up", () => {
        const key = g.kf.getCatalogs().RECIPES[0].k;
        S().quests = [quest("earn", null)];
        S().xp = g.kf.api.T(15) - 1;
        api.sellProd(key);
      });
      step("animal: collect quest", () => { S().quests = [quest("collect", "egg")]; S().xp = g.kf.api.T(16) - 1; press(el, "hen"); });
      step("daily with level up", () => { S().xp = g.kf.api.T(17) - 1; press(el, "btnClaimDaily"); });
      step("achievements", () => {
        Object.assign(S().stats, { harvested: 5000, deals: 500, crafted: 500, earned: 5e6, crows: 50, maxSale: 1e5 });
        api.checkAchs();
      });
      step("achievements: nothing new", () => api.checkAchs());
    }
  },

  steward: {
    seed: 9,
    initialSave: save({
      plots: plots(16),
      hen: { own: true, eggs: 0, last: START }, cow: { own: true, milk: 0, last: START }, bee: { own: true, honey: 0, last: START }
    }),
    play({ g, S, api, el, step, ticks }) {
      step("first purchase sets up config", () => api.buyUp("auto"));
      step("tier 1: milk honey water ignored", () => { press(el, "stewardMilk"); press(el, "stewardHoney"); press(el, "stewardWater"); });
      step("egg toggle", () => press(el, "stewardEgg"));
      step("crop", () => change(el, "stewardCrop", "carrot"));
      step("crop: unknown", () => change(el, "stewardCrop", "nope"));
      step("min coins", () => change(el, "stewardMinCoins", "75"));
      step("min coins: empty", () => change(el, "stewardMinCoins", ""));
      step("plant for the steward", () => { S().autoOn = false; S().tool = "wheat"; press(el, "qPlant"); ripen(g); });
      step("toggle on", () => press(el, "qAuto"));
      step("works", () => ticks(20, 2000));
      step("toggle off", () => press(el, "stewardToggle"));
      step("expand", () => press(el, "stewardExpand"));
      step("upgrade to 3", () => { api.buyUp("auto"); api.buyUp("auto"); });
      step("tier 3 toggles", () => { press(el, "stewardMilk"); press(el, "stewardHoney"); press(el, "stewardWater"); press(el, "stewardGreenhouse"); });
      step("plan apply", () => { el("stewardPlanCrop").value = "wheat"; el("stewardPlanCount").value = "12"; press(el, "stewardPlanApply"); });
      step("plan invalid", () => { el("stewardPlanCount").value = "99"; press(el, "stewardPlanApply"); });
      step("pause and resume", () => { press(el, "stewardPlantPause"); press(el, "stewardPlantPause"); });
      step("toggle on again", () => press(el, "qAuto"));
      step("works with plan", () => ticks(30, 4000));
      step("plan clear", () => press(el, "stewardPlanClear"));
      step("plan again", () => { el("stewardPlanCount").value = "14"; press(el, "stewardPlanApply"); });
      step("land: coins vanish between the two clicks", () => {
        S().coins = 5_000_000;
        api.landClick();
        S().coins = 0;
        api.landClick();
        api.render();
      });
      step("prestige clamps quota", () => { S().coins = 5_000_000; api.landClick(); api.landClick(); });
      step("after prestige", () => ticks(10, 4000));
    }
  },

  tickStorageFailures: {
    seed: 7,
    initialSave: busyFarm(),
    play({ g, S, step, ticks, control, el }) {
      const due = () => {
        Object.assign(S(), { seasonUntil: g.now, nextEv: g.now, next: g.now, nextBulk: g.now, lastAuto: 0, ev: null });
        S().farmers = [];
        S().crow = { kind: "crow", i: 0, until: g.now };
      };
      step("all writes fail", () => { control.failAll = true; due(); ticks(1, 60_000); });
      step("still failing", () => { due(); ticks(1, 60_000); });
      step("recovers", () => { control.failAll = false; due(); ticks(1, 60_000); });
      for (let n = 0; n < 6; n++) {
        step(`only write ${n} of the tick fails`, () => {
          control.failWrites = new Set([control.writes + n]);
          due();
          ticks(1, 60_000);
        });
        step(`after failed write ${n}`, () => ticks(1, 300));
      }
      step("save status shown", () => press(el, "btnSettings"));
    }
  },

  actionStorageFailures: {
    seed: 3,
    initialSave: busyFarm(),
    play({ g, S, api, el, step, control }) {
      control.failAll = true;
      const failing = (label, fn) => step("fails: " + label, () => { el("msg").textContent = ""; fn(); });
      S().tool = "wheat";
      failing("plant", () => api.clickPlot(8));
      failing("harvest", () => { ripen(g); api.clickPlot(0); });
      failing("greenhouse", () => api.clickGh(0));
      failing("critter", () => { critter(S, g, "mole", 9); api.clickPlot(9); });
      failing("growing", () => api.clickPlot(8));
      failing("bulk plant", () => press(el, "qPlant"));
      failing("bulk water", () => press(el, "qWater"));
      failing("bulk harvest", () => { ripen(g); press(el, "qHarvest"); });
      failing("order", () => {
        S().inv.wheat = 100;
        S().farmers = [{ n: "Ayşe", e: "👩", crop: "wheat", q: 5, pay: 100, until: g.now + 1e6, dur: 1e6 }];
        api.sellTo(0);
      });
      failing("market", () => api.sellMarket("wheat"));
      failing("craft", () => { S().inv.wheat = 100; S().inv.carrot = 100; S().prod.egg = 100; S().prod.milk = 100; api.craft(0, 1); });
      failing("product", () => api.sellProd(g.kf.getCatalogs().RECIPES[0].k));
      failing("animal", () => { S().hen.eggs = 1; press(el, "hen"); });
      failing("daily", () => press(el, "btnClaimDaily"));
      failing("upgrade", () => api.buyUp("fert"));
      failing("steward toggle", () => press(el, "qAuto"));
      failing("steward config", () => press(el, "stewardEgg"));
      failing("prestige", () => { api.landClick(); api.landClick(); });
      failing("tab", () => api.switchTab("workshop"));
      failing("export then import", () => { press(el, "btnExport"); press(el, "btnImport"); });
      failing("reset", () => { control.failRemove = true; api.performFullReset(); });
      control.failAll = false;
      failing("reset: only removal fails", () => api.performFullReset());
      control.failRemove = false;
      step("reset: succeeds", () => api.performFullReset());
    }
  },

  offlineStorageFailure: {
    initialSave: busyFarm(),
    storageSetup: control => { control.failAll = true; },
    play({ step, ticks }) {
      step("ticks while failing", () => ticks(3, 300));
    }
  },

  unreadableSave: {
    rawSave: "{not json",
    play({ S, api, el, step, ticks }) {
      S().tool = "wheat";
      step("plant without saving", () => api.clickPlot(0));
      step("ticks without saving", () => ticks(3, 300));
      step("reset", () => api.performFullReset());
    }
  },

  saveCodes: {
    initialSave: save({ lastSeen: PAST }),
    play({ api, el, step, ticks }) {
      step("export", () => press(el, "btnExport"));
      step("import", () => press(el, "btnImport"));
      step("import: invalid", () => { el("saveBox").value = "abc"; press(el, "btnImport"); });
      step("after import", () => ticks(5, 300));
      step("reset button arms", () => press(el, "btnReset"));
      step("reset button confirms", () => press(el, "btnReset"));
    }
  }
};

// The long run covers combinations the targeted scenarios do not list.
const LONG = {
  seed: 7,
  initialSave: busyFarm(),
  play({ S, api, el, step, g, ticks }) {
    for (let round = 0; round < 40; round++) {
      step("round " + round, () => {
        for (let i = 0; i < 60; i++) {
          ticks(1, 1000);
          if (S().crow && round % 2 === 0) api.clickPlot(S().crow.i);
        }
        if (round % 3 === 0) {
          S().tool = "pumpkin";
          press(el, "qPlant");
          press(el, "qWater");
          for (let i = 0; i < 4; i++) api.clickGh(i);
        }
        press(el, "qHarvest");
        for (const animal of ["hen", "cow", "bee"]) press(el, animal);
        for (let i = 0; i < g.kf.getCatalogs().RECIPES.length; i++) api.craft(i, 1);
        for (let i = S().farmers.length - 1; i >= 0; i--) api.sellTo(i);
        if (round % 4 === 3) {
          for (const k of Object.keys(S().inv)) api.sellMarket(k);
          for (const k of Object.keys(S().prod)) api.sellProd(k);
        }
      });
    }
  }
};

// The scenarios must keep reaching these; otherwise the trace silently proves less.
const REQUIRED = [
  "Tarlaları sırayla", "henüz yeterli paran yok", "Yeni tarla açıldı", "Önce bir şey ek", "Henüz olgunlaşmadı",
  "Paran bitti", "tohumu", "Toplu ekim için önce", "yeterli altın yok", "Boş açık tarla kalmadı", "Sulanacak büyüyen ekin yok",
  "Henüz olgunlaşmış ürün yok", "Sera kurmak için", "Sera kuruldu", "Sera zaten otomatik", "Seradaki ekin",
  "Kuzgunu kovaladın", "Köstebek kaçarken", "Altın Kelebek yakalandı", "Kuzgun ekinini yedi", "Mevsim değişti",
  "Yağmur başladı", "Pazar günü", "Kuzgun bir ekine", "Toptan sipariş", "Evrim:", "Başarım açıldı", "kademesi",
  "istiyor, stokta", "Tavuk 150", "gün bonusu", "Yeni arazi", "açılamadı|okunamadı", "Kayıt yazılamadı",
  "Oyun sıfırlandı", "confetti", "sfx:achieve", "fx:craft", "modal:open offlineModal"
];

const DUMP = process.env.KF_TRACE_DUMP;

// --- What KF-03D T1 changed on purpose ---
// The fixture stays as recorded from e6722b1. Two things may differ from it, and nothing else:
// the approved player texts below, and the steps listed in effects-trace-t1.json, where a reset now
// replaces the save in one write instead of removing it, a reset that cannot be written leaves the
// farm as it was, and the settings line is not rewritten when a second failure says the same thing.
const SAVE_FAILED = "Kayıt yazılamadı. Son başarılı kaydın korunuyor. Yer açıp yeniden dene; kaydedilmemiş ilerlemeni kaybetmemek için sayfayı kapatma.";
const TEXT_CHANGES = [
  [/⚠️ [^⚠#\n"]*?başarısız \([A-Za-z]+\): İlerleme tarayıcıya kaydedilemedi\./g, SAVE_FAILED],
  [/Kayıt yüklendi ancak tarayıcı depolamasına yazılamadı\./g, "Kayıt yüklendi. " + SAVE_FAILED],
  [/⚠️ Mevcut kayıt okunamadı \([^)]*\)\. Eski kaydın silinmedi; /g, "⚠️ Kayıt okunamadı. Hiçbir şey silinmedi ve üzerine yazılmayacak. "]
];
const approved = text => TEXT_CHANGES.reduce((t, [from, to]) => t.replace(from, to), text);
const withApprovedTexts = step => ({ ...step, ...(step.message !== undefined && { message: approved(step.message) }),
  ...(step.log && { log: step.log.map(approved) }) });
const CHANGED_STEPS = path.join(import.meta.dirname, "fixtures", "effects-trace-t1.json");
// KF-UX.6B changed one thing on purpose: from level 10, a farm holds at most one earn quest, so a second
// one becomes a trade quest. That changes the quests inside one step, and nothing a player sees or hears.
const EARN_QUEST_STEPS = path.join(import.meta.dirname, "fixtures", "effects-trace-ux6b.json");
const withoutStateHashes = step => ({ ...step, state: "", saved: "",
  log: step.log.map(e => e.replace(/ #[0-9a-f]{6}/g, "").replace(/^(set \S+) [0-9a-f]{6}$/, "$1")) });
const digestSteps = steps => steps.map(({ log, message, ...rest }) => ({
  ...rest, message: sha(message), events: sha(log.join("\n")), count: log.length
}));
const observed = new Map();
const trace = (name, scenario) => {
  if (!observed.has(name)) observed.set(name, runScenario(scenario, true));
  return observed.get(name);
};
const all = () => [...Object.entries(SCENARIOS), ["longPlay", LONG]];

test("effects trace: order of clock, RNG, sound, effects, messages and saves matches e6722b1", () => {
  const readable = {};
  for (const [name, scenario] of all()) readable[name] = trace(name, scenario);
  if (DUMP) fs.writeFileSync(DUMP, JSON.stringify(readable, null, 1) + "\n");

  const text = JSON.stringify(readable);
  const missing = REQUIRED.filter(k => !k.split("|").some(part => text.includes(part)));
  assert.deepEqual(missing, [], "the scenarios no longer exercise these paths");

  // A green trace of a scenario that never ran its subject proves nothing.
  const logOf = (name, label) => readable[name].find(s => s.label === label).log;
  for (const [name, label] of [["steward", "works"], ["steward", "works with plan"], ["steward", "after prestige"]]) {
    assert.ok(logOf(name, label).some(e => e.startsWith(`set ${KEY}`)), `${name} / ${label}: the steward did nothing`);
  }
  assert.ok(logOf("chains", "many harvests with luck").some(e => e.startsWith("pop:🍀")), "no lucky harvest");
  for (const [name, steps] of Object.entries(readable)) {
    if (name !== "unreadableSave") assert.ok(!steps[0].message.includes("okunamadı"), `${name}: the save was rejected`);
  }

  const { longPlay, ...targeted } = readable;
  const actual = { targeted, longPlay: digestSteps(longPlay) };
  if (process.env.KF_RECORD_EFFECTS === "1") {
    fs.writeFileSync(FIXTURE, JSON.stringify(actual, null, 1) + "\n", { flag: "wx" });
    return;
  }
  const expected = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  assert.deepEqual(Object.keys(actual.targeted), Object.keys(expected.targeted), "scenario list");
  if (process.env.KF_RECORD_EFFECTS_T1 === "1") {
    const changed = {};
    for (const [name, steps] of Object.entries(expected.targeted)) {
      steps.forEach((step, i) => {
        if (JSON.stringify(actual.targeted[name][i]) !== JSON.stringify(withApprovedTexts(step))) (changed[name] ??= {})[i] = actual.targeted[name][i];
      });
    }
    fs.writeFileSync(CHANGED_STEPS, JSON.stringify(changed, null, 1) + "\n", { flag: "wx" });
    return;
  }
  const changed = JSON.parse(fs.readFileSync(CHANGED_STEPS, "utf8"));
  assert.deepEqual(Object.entries(changed).map(([name, steps]) => [name, Object.keys(steps).map(Number)]),
    [["actionStorageFailures", [20, 21, 22, 23]], ["offlineStorageFailure", [0]], ["unreadableSave", [3]], ["saveCodes", [6]]],
    "only these steps may differ");
  const earnQuest = JSON.parse(fs.readFileSync(EARN_QUEST_STEPS, "utf8"));
  assert.deepEqual(Object.entries(earnQuest).map(([name, steps]) => [name, Object.keys(steps).map(Number)]),
    [["chains", [3]]], "only this step may differ for KF-UX.6B");
  for (const [name, steps] of Object.entries(earnQuest)) {
    for (const [i, step] of Object.entries(steps)) {
      assert.deepEqual(withoutStateHashes(step), withoutStateHashes(withApprovedTexts(expected.targeted[name][i])),
        `${name} step ${i}: KF-UX.6B may only change the state`);
    }
  }
  const compare = (name, got, want) => {
    want.forEach((step, i) => assert.deepEqual(got[i], earnQuest[name]?.[i] ?? changed[name]?.[i] ?? withApprovedTexts(step), `${name} step ${i} (${step.label})`));
    assert.equal(got.length, want.length, `${name}: step count`);
  };
  for (const name of Object.keys(expected.targeted)) compare(name, actual.targeted[name], expected.targeted[name]);
  compare("longPlay", actual.longPlay, expected.longPlay);
});

test("effects trace: observers do not change what the game does", () => {
  const behavior = steps => steps.map(({ log, ...rest }) => rest);
  for (const [name, scenario] of all()) {
    const plain = runScenario(scenario, false);
    assert.ok(plain.every(s => s.log.length === 0), `${name}: the plain run must not observe`);
    assert.deepEqual(behavior(plain), behavior(trace(name, scenario)), name);
  }
});

test("effects trace: storage failures keep play going and leave the warning on screen", () => {
  const checks = [];
  runScenario({
    seed: 3,
    initialSave: busyFarm(),
    play({ g, S, api, el, ticks, control, stored }) {
      const attempt = (label, fn) => {
        const before = { state: JSON.stringify(S()), saved: stored() };
        fn();
        checks.push({
          label,
          changed: JSON.stringify(S()) !== before.state,
          untouched: stored() === before.saved,
          warned: el("msg").textContent === SAVE_FAILED
        });
      };
      control.failAll = true;
      attempt("tick", () => { Object.assign(S(), { next: g.now, nextBulk: g.now, lastAuto: 0 }); ticks(1, 60_000); });
      attempt("action", () => { S().tool = "wheat"; el("msg").textContent = ""; api.clickPlot(8); });
    }
  }, false);
  assert.deepEqual(checks, [
    { label: "tick", changed: true, untouched: true, warned: true },
    { label: "action", changed: true, untouched: true, warned: true }
  ]);
});
