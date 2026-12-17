import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as farmArt from "../src/ui/farm-art.mjs";
import { loadGame } from "./helpers/game-harness.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const BASE_TIME = 1_760_000_000_000;

test("1. All 25 local SVG assets exist on disk, are valid static SVGs, and contain no embedded scripts", () => {
  assert.equal(farmArt.ALL_LOCAL_ASSETS.length, 25);
  assert.equal(Object.keys(farmArt.BASE_CROP_ASSETS).length, 11);

  for (const rel of farmArt.ALL_LOCAL_ASSETS) {
    assert.ok(rel.startsWith("./assets/farm/") && rel.endsWith(".svg"), `Unexpected asset path: ${rel}`);
    const full = path.resolve(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing local SVG asset: ${rel}`);
    const content = fs.readFileSync(full, "utf8");
    assert.match(content, /<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, `Invalid SVG root in ${rel}`);
    assert.match(content, /<\/svg>\s*$/, `Unclosed </svg> in ${rel}`);
    assert.ok(!/<script\b/i.test(content), `Script tag forbidden in ${rel}`);
    assert.ok(!/\bon\w+\s*=/i.test(content), `Inline event handler forbidden in ${rel}`);
  }
});

test("2. Base crops map to distinct original assets; dynamic generated crops use deterministic fallback without RNG", () => {
  const baseKeys = [
    "wheat", "carrot", "pumpkin", "strawberry", "corn", "tomato",
    "eggplant", "grape", "pineapple", "mango", "melon"
  ];
  const seenSrc = new Set();
  for (const k of baseKeys) {
    const v = farmArt.getCropVisual(k, { n: k, e: "🌱" });
    assert.equal(v.kind, "base");
    assert.equal(v.badgeEmoji, "");
    assert.equal(v.accentHue, null);
    assert.ok(!seenSrc.has(v.src), `Duplicate crop asset path for ${k}`);
    seenSrc.add(v.src);
  }

  // Dynamic generated crop fallback: deterministic hue, safe fallback SVG, emoji crest
  const gen1a = farmArt.getCropVisual("gen42", { n: "Kozmik Elma", e: "🍎" });
  const gen1b = farmArt.getCropVisual("gen42", { n: "Kozmik Elma", e: "🍎" });
  assert.deepEqual(gen1a, gen1b, "Generated crop visual must be 100% deterministic");
  assert.equal(gen1a.kind, "generated");
  assert.equal(gen1a.src, farmArt.GENERATED_FALLBACK_ASSET);
  assert.equal(gen1a.badgeEmoji, "🍎");
  assert.ok(Number.isInteger(gen1a.accentHue) && gen1a.accentHue >= 0 && gen1a.accentHue < 360);

  // Water tool & critters
  assert.equal(farmArt.getToolVisual("water", null).src, farmArt.STAGE_ASSETS.water);
  assert.equal(farmArt.getCritterVisual("crow").src, farmArt.CRITTER_ASSETS.crow);
  assert.equal(farmArt.getCritterVisual("butterfly").src, farmArt.CRITTER_ASSETS.butterfly);
  assert.equal(farmArt.getCritterVisual("mole").src, farmArt.CRITTER_ASSETS.mole);
});

test("3. getPlotVisual distinguishes locked, empty, dry/wet seed, mid, ripe, generated, and greenhouse states", () => {
  const locked = farmArt.getPlotVisual({ open: false, unlockCostCoins: 40 });
  assert.equal(locked.stage, "locked");
  assert.equal(locked.className, "plot locked");
  assert.equal(locked.spriteSrc, farmArt.STAGE_ASSETS.locked);
  assert.equal(locked.lockText, "40 🪙");
  assert.equal(locked.showBar, false);

  const empty = farmArt.getPlotVisual({ open: true, cropKey: null });
  assert.equal(empty.stage, "empty");
  assert.equal(empty.className, "plot empty");
  assert.equal(empty.spriteSrc, "");

  const seedDry = farmArt.getPlotVisual({ open: true, cropKey: "wheat", cropDef: { n: "Buğday" }, progress: 0.2, wet: false });
  assert.equal(seedDry.stage, "seed");
  assert.equal(seedDry.className, "plot stage-seed");
  assert.equal(seedDry.spriteSrc, farmArt.STAGE_ASSETS.seed);

  const midWet = farmArt.getPlotVisual({ open: true, cropKey: "wheat", cropDef: { n: "Buğday" }, progress: 0.6, wet: true });
  assert.equal(midWet.stage, "mid");
  assert.equal(midWet.className, "plot stage-mid wet");
  assert.equal(midWet.spriteSrc, farmArt.STAGE_ASSETS.mid);

  const ripeBase = farmArt.getPlotVisual({ open: true, cropKey: "pumpkin", cropDef: { n: "Balkabağı" }, progress: 1, wet: true });
  assert.equal(ripeBase.stage, "ripe");
  assert.equal(ripeBase.className, "plot stage-ripe ripe wet");
  assert.equal(ripeBase.spriteSrc, farmArt.BASE_CROP_ASSETS.pumpkin);
  assert.equal(ripeBase.isGenerated, false);

  const ripeGen = farmArt.getPlotVisual({ open: true, cropKey: "gen0", cropDef: { n: "Altın Elma", e: "🍎" }, progress: 1, wet: false });
  assert.equal(ripeGen.isGenerated, true);
  assert.equal(ripeGen.spriteSrc, farmArt.GENERATED_FALLBACK_ASSET);
  assert.equal(ripeGen.badgeEmoji, "🍎");

  const ghEmpty = farmArt.getPlotVisual({ isGreenhouse: true, cropKey: null });
  assert.equal(ghEmpty.className, "plot gh empty");
  const ghRipe = farmArt.getPlotVisual({ isGreenhouse: true, cropKey: "strawberry", cropDef: { n: "Çilek" }, progress: 1, wet: true });
  assert.equal(ghRipe.className, "plot gh wet stage-ripe ripe");
  assert.equal(ghRipe.spriteSrc, farmArt.BASE_CROP_ASSETS.strawberry);
});

test("4. Live app integration: zero RNG consumption on visual renders, 4 seasons, greenhouse conservatory, and evolved crop sprite", () => {
  let rngCalls = 0;
  const g = loadGame({
    startTime: BASE_TIME,
    random: () => {
      rngCalls++;
      return 0.25;
    }
  });
  try {
    assert.equal(g.kf.farmArt.getPlotVisual, farmArt.getPlotVisual);
    const S = g.kf.getState();

    // Verify rendering across all 4 seasons consumes ZERO RNG draws and updates data-season
    const callsBeforeRender = rngCalls;
    for (const [idx, expected] of [[0, "spring"], [1, "summer"], [2, "autumn"], [3, "winter"]]) {
      S.season = idx;
      g.kf.api.render();
      assert.equal(g.document.documentElement.getAttribute("data-season"), expected);
    }
    assert.equal(rngCalls, callsBeforeRender, "Visual rendering must never consume gameplay RNG");

    // Verify planting -> watering -> mid -> ripe updates plot classes & sprites without innerHTML thrashing
    S.season = 0;
    S.coins = 5000;
    S.tool = "wheat";
    g.kf.api.clickPlot(0);
    const plot0 = g.document.getElementById("field").children[0];
    assert.ok(plot0.classList.contains("stage-seed"));
    assert.equal(plot0.querySelector(".plot-sprite").getAttribute("src"), farmArt.STAGE_ASSETS.seed);

    S.tool = "water";
    g.kf.api.clickPlot(0);
    assert.ok(plot0.classList.contains("wet"));

    g.advance(10_000);
    g.kf.api.render();
    assert.ok(plot0.classList.contains("ripe"));
    assert.equal(plot0.querySelector(".plot-sprite").getAttribute("src"), farmArt.BASE_CROP_ASSETS.wheat);

    // Verify greenhouse acquisition renders conservatory canopy & distinct gh plots
    g.document.getElementById("btnBuyGh").click();
    assert.equal(S.gh.own, true);
    assert.ok(g.document.getElementById("ghWrap").querySelector(".gh-conservatory"));
    assert.ok(g.document.getElementById("ghWrap").querySelector(".gh-canopy"));
    assert.equal(g.document.getElementById("ghField").children.length, 4);

    // Verify dynamic evolved crop renders with fallback SVG + emoji crest
    g.kf.api.evolve(10);
    const genCrop = S.gen[0];
    S.plots[1] = { open: true, crop: genCrop.k, at: BASE_TIME - 500_000, dur: 100_000, wet: false };
    const callsBeforeGenRender = rngCalls;
    g.kf.api.render();
    assert.equal(rngCalls, callsBeforeGenRender, "Rendering evolved crop must consume 0 RNG draws");
    const plot1 = g.document.getElementById("field").children[1];
    assert.equal(plot1.querySelector(".plot-sprite").getAttribute("src"), farmArt.GENERATED_FALLBACK_ASSET);
    assert.equal(plot1.querySelector(".gen-crest").textContent, genCrop.e);
  } finally {
    g.dispose();
  }
});
