import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as farmArt from "../src/ui/farm-art.mjs";
import * as farmWorldArt from "../src/ui/farm-world-art.mjs";
import { loadGame, createMemoryStorage, farmText } from "./helpers/game-harness.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const BASE_TIME = 1_760_000_000_000;

test("1. All 27 world art SVG assets exist, are valid static XML SVGs, and contain no embedded scripts", () => {
  assert.equal(farmWorldArt.ALL_WORLD_ART_ASSETS.length, 27);
  assert.equal(Object.keys(farmWorldArt.ANIMAL_HABITAT_ASSETS).length, 3);
  assert.equal(Object.keys(farmWorldArt.BASE_PRODUCT_ASSETS).length, 12);
  assert.equal(Object.keys(farmWorldArt.DYNAMIC_PRODUCT_ASSETS).length, 2);
  assert.equal(Object.keys(farmWorldArt.NPC_PORTRAIT_ASSETS).length, 9);

  const uniquePaths = new Set(farmWorldArt.ALL_WORLD_ART_ASSETS);
  assert.equal(uniquePaths.size, 27, "All 27 world art asset paths must be unique");

  for (const rel of farmWorldArt.ALL_WORLD_ART_ASSETS) {
    assert.ok(rel.startsWith("./assets/farm/") && rel.endsWith(".svg"), `Unexpected asset path: ${rel}`);
    const full = path.resolve(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing local SVG asset: ${rel}`);
    const content = fs.readFileSync(full, "utf8");
    assert.match(content, /<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, `Invalid SVG root in ${rel}`);
    assert.match(content, /<\/svg>\s*$/, `Unclosed </svg> in ${rel}`);
    assert.ok(!/<script\b/i.test(content), `Script tag forbidden in ${rel}`);
    assert.ok(!/\bon\w+\s*=/i.test(content), `Inline event handler forbidden in ${rel}`);
  }

  // Ensure existing 25 KF-UX.1 assets remain completely intact
  assert.equal(farmArt.ALL_LOCAL_ASSETS.length, 25);
});

test("2. Animal habitat visual states map deterministically across unowned, idle, ready, and full states", () => {
  for (const [key, expectedProd] of [["hen", "egg"], ["cow", "milk"], ["bee", "honey"]]) {
    const locked = farmWorldArt.getAnimalHabitatVisual(key, { owned: false, readyCount: 0, capacity: 5 });
    assert.equal(locked.stateClass, "habitat-locked");
    assert.equal(locked.productKey, expectedProd);
    assert.equal(locked.src, farmWorldArt.ANIMAL_HABITAT_ASSETS[key]);

    const idle = farmWorldArt.getAnimalHabitatVisual(key, { owned: true, readyCount: 0, capacity: 5 });
    assert.equal(idle.stateClass, "habitat-idle");
    assert.equal(idle.isReady, false);

    const ready = farmWorldArt.getAnimalHabitatVisual(key, { owned: true, readyCount: 2, capacity: 5 });
    assert.equal(ready.stateClass, "habitat-ready");
    assert.equal(ready.isReady, true);
    assert.equal(ready.isFull, false);

    const full = farmWorldArt.getAnimalHabitatVisual(key, { owned: true, readyCount: 5, capacity: 5 });
    assert.equal(full.stateClass, "habitat-full");
    assert.equal(full.isFull, true);
  }
});

test("3. All 12 base products map uniquely; dynamic evolved artisan goods resolve deterministically by category", () => {
  const baseKeys = [
    "egg", "milk", "honey", "omelet", "butter", "cheese",
    "cake", "gozleme", "icecream", "honeycake", "parfait", "pie"
  ];
  const seen = new Set();
  for (const k of baseKeys) {
    const vis = farmWorldArt.getProductVisual(k, { n: k, e: "🫙" });
    assert.equal(vis.kind, "base");
    assert.equal(vis.accentHue, null);
    assert.ok(!seen.has(vis.src), `Duplicate base product SVG: ${k}`);
    seen.add(vis.src);
  }

  // Dynamic artisan jar vs bakery categorization & determinism
  const jar1 = farmWorldArt.getProductVisual("art7", { n: "Güneş Kiraz Reçeli", e: "🫙" });
  const jar2 = farmWorldArt.getProductVisual("art7", { n: "Güneş Kiraz Reçeli", e: "🫙" });
  assert.deepEqual(jar1, jar2);
  assert.equal(jar1.kind, "generated");
  assert.equal(jar1.category, "jar");
  assert.equal(jar1.src, farmWorldArt.DYNAMIC_PRODUCT_ASSETS.jar);
  assert.ok(Number.isInteger(jar1.accentHue) && jar1.accentHue >= 0 && jar1.accentHue < 360);

  for (const bakeryName of ["Kozmik Elma Turtası", "Yıldız Muz Dondurması", "Altın Kivi Keki"]) {
    const bk = farmWorldArt.getProductVisual("art9", { n: bakeryName, e: "🥧" });
    assert.equal(bk.kind, "generated");
    assert.equal(bk.category, "bakery");
    assert.equal(bk.src, farmWorldArt.DYNAMIC_PRODUCT_ASSETS.bakery);
  }
});

test("4. All 5 farmers and 3 bulk merchants have distinct original portraits; unknown names fall back safely", () => {
  const farmers = ["Ayşe Teyze", "Hasan Usta", "Zeynep", "Veli Amca", "Elif"];
  const merchants = ["Tüccar Cemil", "Tüccar Selma", "Tüccar Murat"];
  const seenSrc = new Set();

  for (const name of farmers) {
    const p = farmWorldArt.getNpcPortraitVisual(name, false);
    assert.equal(p.kind, "named");
    assert.equal(p.role, "farmer");
    assert.equal(p.accentHue, null);
    assert.ok(!seenSrc.has(p.src), `Duplicate portrait for ${name}`);
    seenSrc.add(p.src);
  }
  for (const name of merchants) {
    const p = farmWorldArt.getNpcPortraitVisual(name, true);
    assert.equal(p.kind, "named");
    assert.equal(p.role, "merchant");
    assert.equal(p.accentHue, null);
    assert.ok(!seenSrc.has(p.src), `Duplicate portrait for ${name}`);
    seenSrc.add(p.src);
  }
  assert.equal(seenSrc.size, 8);
  assert.ok(!seenSrc.has(farmWorldArt.getNpcPortraitVisual("Nermin Nine", false).src), "the neighbour has her own portrait");

  const fb1 = farmWorldArt.getNpcPortraitVisual("Misafir Köylü", false, "🧑‍🌾");
  const fb2 = farmWorldArt.getNpcPortraitVisual("Misafir Köylü", false, "🧑‍🌾");
  assert.deepEqual(fb1, fb2);
  assert.equal(fb1.kind, "fallback");
  assert.equal(fb1.src, farmWorldArt.NPC_FALLBACK_ASSET);
  assert.ok(Number.isInteger(fb1.accentHue));
});

test("5. Visual feedback controller: lifecycle cleanup, concurrency cap, reduced-motion respect, and zero .pop interference", () => {
  const timers = new Map();
  let nextId = 1;
  const setTimeoutFn = (fn, ms) => {
    const id = nextId++;
    timers.set(id, { fn, ms });
    return id;
  };
  const clearTimeoutFn = id => timers.delete(id);

  // Build lightweight fake document & target element
  const bodyChildren = [];
  const fakeDoc = {
    body: {
      children: bodyChildren,
      appendChild(node) { bodyChildren.push(node); return node; }
    },
    createElement(tag) {
      return {
        tagName: tag.toUpperCase(),
        className: "",
        style: {},
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        remove() {
          const idx = bodyChildren.indexOf(this);
          if (idx >= 0) bodyChildren.splice(idx, 1);
        }
      };
    }
  };
  const makeTarget = () => {
    const cls = new Set();
    return {
      classList: {
        add: c => cls.add(c),
        remove: c => cls.delete(c),
        contains: c => cls.has(c)
      },
      getBoundingClientRect: () => ({ left: 40, top: 60, width: 50, height: 50 })
    };
  };

  // Reduced motion suppresses all animation triggers cleanly
  const rmCtrl = farmWorldArt.createFeedbackController({
    document: fakeDoc,
    isReducedMotion: () => true,
    setTimeoutFn,
    clearTimeoutFn
  });
  const tRm = makeTarget();
  const rmRes = rmCtrl.trigger("plant", tRm);
  assert.equal(rmRes.ok, false);
  assert.equal(rmRes.reason, "REDUCED_MOTION");
  assert.equal(bodyChildren.length, 0);
  rmCtrl.destroy();

  // Normal mode: enforces maxActiveBursts cap (3), cleans up timers, never creates .pop nodes
  const ctrl = farmWorldArt.createFeedbackController({
    document: fakeDoc,
    isReducedMotion: () => false,
    setTimeoutFn,
    clearTimeoutFn,
    maxActiveBursts: 3
  });
  const targets = [makeTarget(), makeTarget(), makeTarget(), makeTarget(), makeTarget()];
  for (const kind of ["plant", "water", "harvest", "collect", "craft"]) {
    const idx = targets.length - 1;
    const res = ctrl.trigger(kind, targets[idx]);
    assert.equal(res.ok, true);
    assert.ok(ctrl.getStats().activeBursts <= 3, "Active burst count must never exceed maxActiveBursts");
  }
  assert.equal(bodyChildren.filter(n => n.className.split(" ").includes("pop")).length, 0, "Feedback bursts must never use .pop class");

  // Running all scheduled timers removes all transient nodes and classes
  for (const [id, entry] of [...timers.entries()]) {
    timers.delete(id);
    entry.fn();
  }
  assert.equal(ctrl.getStats().activeBursts, 0);
  assert.equal(ctrl.getStats().activeClassAnimations, 0);
  assert.equal(bodyChildren.length, 0);

  // Destroy cleans up immediately even if bursts are still active
  ctrl.trigger("reward", targets[0]);
  assert.equal(ctrl.getStats().activeBursts, 1);
  ctrl.destroy();
  assert.equal(ctrl.getStats().destroyed, true);
  assert.equal(ctrl.getStats().activeBursts, 0);
  assert.equal(ctrl.getStats().activeTimers, 0);
  assert.equal(bodyChildren.length, 0);
});

test("6. Zero gameplay Math.random() or Date.now() consumption across all farm-world-art functions", () => {
  const realRand = Math.random;
  const realNow = Date.now;
  let randCalls = 0;
  let nowCalls = 0;
  Math.random = () => { randCalls++; return 0.5; };
  Date.now = () => { nowCalls++; return BASE_TIME; };

  try {
    farmWorldArt.getAnimalHabitatVisual("hen", { owned: true, readyCount: 3, capacity: 5 });
    farmWorldArt.getAnimalHabitatVisual("cow", { owned: false, readyCount: 0, capacity: 5 });
    farmWorldArt.getAnimalHabitatVisual("bee", { owned: true, readyCount: 5, capacity: 5 });
    farmWorldArt.getProductVisual("pie", { n: "Balkabaklı Turta", e: "🥧" });
    farmWorldArt.getProductVisual("art12", { n: "Yıldız Elma Reçeli", e: "🫙" });
    farmWorldArt.getNpcPortraitVisual("Ayşe Teyze", false);
    farmWorldArt.getNpcPortraitVisual("Tüccar Selma", true);
    farmWorldArt.getNpcPortraitVisual("Yabancı", false);
    farmWorldArt.getFeedbackVisual("harvest");
    assert.equal(randCalls, 0);
    assert.equal(nowCalls, 0);
  } finally {
    Math.random = realRand;
    Date.now = realNow;
  }
});

test("7. Live app integration: animals, workshop (base + evolved), market inventory, NPC portraits, and save compatibility", () => {
  const storage = createMemoryStorage();
  let rngCalls = 0;
  const g = loadGame({
    startTime: BASE_TIME,
    storage,
    random: () => { rngCalls++; return 0.2; }
  });
  try {
    assert.equal(g.kf.farmWorldArt.getAnimalHabitatVisual, farmWorldArt.getAnimalHabitatVisual);
    const S = g.kf.getState();

    // Buy hen & populate inventory, workshop, evolved crop, and farmers
    S.coins = 5000;
    S.inv.wheat = 4;
    S.prod.egg = 4;
    S.prod.milk = 2;
    S.prod.pie = 1;
    g.kf.api.evolve(10);
    const genCrop = S.gen[0];
    S.inv[genCrop.k] = 3;
    S.prod[genCrop.pk] = 1;
    S.farmers = [
      { n: "Ayşe Teyze", e: "👩‍🌾", crop: "wheat", q: 2, pay: 40, dur: 120_000, until: BASE_TIME + 100_000 },
      { n: "Tüccar Cemil", e: "🧳", crop: "pie", q: 1, pay: 800, dur: 600_000, until: BASE_TIME + 500_000, bulk: true }
    ];

    const rngBeforeRender = rngCalls;
    g.kf.api.render();
    assert.equal(rngCalls, rngBeforeRender, "Rendering animals, workshop, market, and NPCs must consume 0 gameplay RNG");

    // 1. Animal habitat sprites rendered in #hen, #cow, #bee
    assert.equal(g.document.getElementById("hen").querySelector(".habitat-sprite").getAttribute("src"), farmWorldArt.ANIMAL_HABITAT_ASSETS.hen);
    assert.equal(g.document.getElementById("cow").querySelector(".habitat-sprite").getAttribute("src"), farmWorldArt.ANIMAL_HABITAT_ASSETS.cow);
    assert.equal(g.document.getElementById("bee").querySelector(".habitat-sprite").getAttribute("src"), farmWorldArt.ANIMAL_HABITAT_ASSETS.bee);

    g.kf.api.switchTab("workshop", false);
    // 2. Workshop recipes render illustrated base & evolved artisan sprites + ingredient chips
    const recipeSprites = g.document.getElementById("recipes").querySelectorAll(".item-sprite").map(el => el.getAttribute("src"));
    assert.ok(recipeSprites.includes(farmWorldArt.BASE_PRODUCT_ASSETS.omelet));
    assert.ok(recipeSprites.includes(farmWorldArt.BASE_PRODUCT_ASSETS.pie));
    assert.ok(
      recipeSprites.includes(farmWorldArt.DYNAMIC_PRODUCT_ASSETS.jar) ||
      recipeSprites.includes(farmWorldArt.DYNAMIC_PRODUCT_ASSETS.bakery),
      "Evolved artisan recipe must render with dynamic artisan fallback SVG"
    );
    assert.ok(g.document.getElementById("recipes").querySelectorAll(".ing-sprite").length >= 9);

    g.kf.api.switchTab("market", false);
    // 3. Market inventory renders both crop sprites and product sprites cleanly
    const invSprites = g.document.getElementById("inv").querySelectorAll(".item-sprite").map(el => el.getAttribute("src"));
    assert.ok(invSprites.includes(farmArt.BASE_CROP_ASSETS.wheat));
    assert.ok(invSprites.includes(farmWorldArt.BASE_PRODUCT_ASSETS.pie));

    // 4. NPC portraits render distinct SVGs for Ayşe Teyze and Tüccar Cemil
    const npcSprites = g.document.getElementById("farmers").querySelectorAll(".npc-sprite").map(el => el.getAttribute("src"));
    assert.deepEqual(npcSprites, [
      farmWorldArt.NPC_PORTRAIT_ASSETS["Ayşe Teyze"],
      farmWorldArt.NPC_PORTRAIT_ASSETS["Tüccar Cemil"]
    ]);

    // 5. Interactions trigger visual feedback & preserve save schema v2 cleanly
    g.kf.api.craft(0, 1); // omelet
    g.kf.api.sellTo(0);   // Ayşe Teyze
    const saved = JSON.parse(farmText(storage));
    assert.equal(saved.schemaVersion, 2);
    assert.equal(saved.prod.omelet, 1);
  } finally {
    g.dispose();
  }
});

test("8. Live action pulses persist through signature renders; background feedback is suppressed and can be cleared", () => {
  const g=loadGame({startTime:BASE_TIME,random:()=>0.2});
  try {
    const S=g.kf.getState(), a=g.kf.api, fx=g.kf.fx;
    S.tool="wheat"; S.coins=500;
    a.clickPlot(0);
    const plot=g.document.getElementById("field").querySelectorAll(".plot")[0];
    assert.equal(S.plots[0].crop,"wheat");
    assert.ok(plot.classList.contains("fx-hit-plant"),"Plant pulse lost during render");
    a.render();
    assert.ok(plot.classList.contains("fx-hit-plant"));
    fx.clear();
    assert.ok(!plot.classList.contains("fx-hit-plant"));
    assert.equal(fx.getStats().activeTimers,0);
    assert.equal(fx.getStats().activeBursts,0);
    g.document.hidden=true;
    assert.deepEqual(fx.trigger("water",plot),{ok:false,reason:"HIDDEN"});
    g.document.hidden=false;
    assert.equal(fx.trigger("water",plot).ok,true);
    assert.ok(plot.classList.contains("fx-hit-water"));
  } finally {g.dispose()}
});

test("9. Market labels include names, quantities and prices; recipe ingredient artwork retains accessible names", () => {
  const g=loadGame({startTime:BASE_TIME,random:()=>0.2});
  try{
    const S=g.kf.getState();
    S.inv.wheat=2;S.prod.egg=1;g.kf.api.render();
    const inv=g.document.getElementById("inv");
    const wheat=inv.querySelectorAll("[data-k]").find(el=>el.dataset.k==="wheat");
    assert.equal(wheat.querySelector(".mk-name").textContent,"Buğday");
    assert.match(wheat.getAttribute("aria-label"),/Buğday stok 2, sat 🪙/);
    g.kf.api.switchTab("workshop",false);
    const ingredients=g.document.getElementById("recipes").querySelectorAll(".ing-sprite");
    assert.ok(ingredients.length>0);
    assert.ok(ingredients.every(el=>el.getAttribute("alt") && el.getAttribute("aria-hidden")!=="true"));
  }finally {g.dispose()}
});

test("10. Historical visual snapshot adapter retains prices, quantities, order and disabled state", async () => {
  const {normalizeVisualPanel}=await import("../scripts/ux3-visual-parity.mjs");
  const g=loadGame({startTime:BASE_TIME,random:()=>0.2});
  try{
    const S=g.kf.getState(); S.inv.wheat=3;g.kf.api.render();
    const html=g.document.getElementById("inv").innerHTML;
    const c=g.kf.getCatalogs();
    const norm=h=>normalizeVisualPanel("inv",h,c,S);
    const original=norm(html);
    assert.match(original,/data-k="wheat" >🌾 3<small>sat 🪙/);
    const removedDisabled=html.replace(" disabled aria-label"," aria-label");
    assert.notEqual(norm(removedDisabled),original);
    assert.throws(()=>norm(html.replace('class="mk-name">Buğday','class="mk-name">Yanlış')));
    assert.throws(()=>norm(html.replace("crops/wheat.svg","crops/carrot.svg")));
    const price=html.match(/sat 🪙\d+/)[0];
    assert.notEqual(norm(html.replaceAll(price,"sat 🪙99999")),original);
  }finally{g.dispose()}
});
