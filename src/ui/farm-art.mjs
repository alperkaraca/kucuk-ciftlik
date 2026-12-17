// Küçük Çiftlik — Visual Farm Scene & Original Art Registry (KF-UX.1)
// Pure presentation metadata & asset resolution.
// Zero Math.random(), zero Date.now(), zero localStorage, zero gameplay rules or state mutation.

export const BASE_CROP_ASSETS = Object.freeze({
  wheat: "./assets/farm/crops/wheat.svg",
  carrot: "./assets/farm/crops/carrot.svg",
  pumpkin: "./assets/farm/crops/pumpkin.svg",
  strawberry: "./assets/farm/crops/strawberry.svg",
  corn: "./assets/farm/crops/corn.svg",
  tomato: "./assets/farm/crops/tomato.svg",
  eggplant: "./assets/farm/crops/eggplant.svg",
  grape: "./assets/farm/crops/grape.svg",
  pineapple: "./assets/farm/crops/pineapple.svg",
  mango: "./assets/farm/crops/mango.svg",
  melon: "./assets/farm/crops/melon.svg"
});

export const GENERATED_FALLBACK_ASSET = "./assets/farm/crops/generated-fallback.svg";

export const STAGE_ASSETS = Object.freeze({
  seed: "./assets/farm/stages/seed.svg",
  mid: "./assets/farm/stages/mid.svg",
  locked: "./assets/farm/stages/locked.svg",
  water: "./assets/farm/stages/water-can.svg"
});

export const TEXTURE_ASSETS = Object.freeze({
  soilDry: "./assets/farm/textures/soil-dry.svg",
  soilWet: "./assets/farm/textures/soil-wet.svg",
  soilGh: "./assets/farm/textures/soil-gh.svg",
  meadowTurf: "./assets/farm/textures/meadow-turf.svg",
  woodFence: "./assets/farm/textures/wood-fence.svg",
  ghCanopy: "./assets/farm/textures/gh-canopy.svg"
});

export const CRITTER_ASSETS = Object.freeze({
  crow: "./assets/farm/critters/crow.svg",
  butterfly: "./assets/farm/critters/butterfly.svg",
  mole: "./assets/farm/critters/mole.svg"
});

export const ALL_LOCAL_ASSETS = Object.freeze([
  ...Object.values(BASE_CROP_ASSETS),
  GENERATED_FALLBACK_ASSET,
  ...Object.values(STAGE_ASSETS),
  ...Object.values(TEXTURE_ASSETS),
  ...Object.values(CRITTER_ASSETS)
]);

const VALID_SEASONS = new Set(["spring", "summer", "autumn", "winter"]);

function hasOwn(obj, key) {
  return Boolean(obj && typeof key === "string" && Object.prototype.hasOwnProperty.call(obj, key));
}

// Deterministic non-RNG DJB2 hash used only for consistent hue accent on evolved crops.
export function hashStringDeterministic(str) {
  const input = String(str || "");
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = (((h << 5) + h) ^ input.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function getCropVisual(cropKey, cropDef) {
  const key = typeof cropKey === "string" ? cropKey : "";
  const name = cropDef && typeof cropDef.n === "string" ? cropDef.n : key;
  const emoji = cropDef && typeof cropDef.e === "string" ? cropDef.e : "🌱";

  if (hasOwn(BASE_CROP_ASSETS, key)) {
    return {
      kind: "base",
      cropKey: key,
      src: BASE_CROP_ASSETS[key],
      alt: name,
      badgeEmoji: "",
      accentHue: null
    };
  }

  const hue = hashStringDeterministic(`${key}|${name}`) % 360;
  return {
    kind: "generated",
    cropKey: key,
    src: GENERATED_FALLBACK_ASSET,
    alt: name || "Keşfedilen mahsul",
    badgeEmoji: emoji,
    accentHue: hue
  };
}

export function getToolVisual(toolKey, cropDef) {
  if (toolKey === "water") {
    return {
      kind: "tool",
      src: STAGE_ASSETS.water,
      alt: "Sula",
      badgeEmoji: "",
      accentHue: null
    };
  }
  return getCropVisual(toolKey, cropDef);
}

export function getCritterVisual(kind) {
  const normalized = kind === "butterfly" || kind === "mole" ? kind : "crow";
  const label =
    normalized === "butterfly"
      ? "Altın Kelebek"
      : normalized === "mole"
        ? "Köstebek"
        : "Kuzgun";
  return {
    kind: normalized,
    src: CRITTER_ASSETS[normalized],
    alt: label,
    label
  };
}

export function getPlotVisual(params) {
  const {
    open = true,
    cropKey = null,
    cropDef = null,
    progress = 0,
    wet = false,
    isGreenhouse = false,
    unlockCostCoins = 0
  } = params || {};

  if (!isGreenhouse && !open) {
    return {
      stage: "locked",
      className: "plot locked",
      spriteSrc: STAGE_ASSETS.locked,
      spriteAlt: "Kilitli tarla",
      isGenerated: false,
      badgeEmoji: "",
      accentHue: null,
      showBar: false,
      lockText: `${unlockCostCoins} 🪙`,
      ariaLabel: `Kilitli tarla, ${unlockCostCoins} altın`
    };
  }

  if (!cropKey) {
    return {
      stage: "empty",
      className: isGreenhouse ? "plot gh empty" : "plot empty",
      spriteSrc: "",
      spriteAlt: "",
      isGenerated: false,
      badgeEmoji: "",
      accentHue: null,
      showBar: false,
      lockText: "",
      ariaLabel: isGreenhouse ? "Boş sera tarlası" : "Boş tarla"
    };
  }

  const cropName = cropDef && cropDef.n ? cropDef.n : cropKey;
  const isRipe = progress >= 1;
  const isMid = !isRipe && progress > 0.5;
  const stage = isRipe ? "ripe" : isMid ? "mid" : "seed";

  const classes = isGreenhouse ? ["plot", "gh", "wet", `stage-${stage}`] : ["plot", `stage-${stage}`];
  if (isRipe) classes.push("ripe");
  if (!isGreenhouse && wet) classes.push("wet");

  let spriteSrc;
  let isGenerated = false;
  let badgeEmoji = "";
  let accentHue = null;

  if (isRipe) {
    const cv = getCropVisual(cropKey, cropDef);
    spriteSrc = cv.src;
    isGenerated = cv.kind === "generated";
    badgeEmoji = cv.badgeEmoji;
    accentHue = cv.accentHue;
  } else if (isMid) {
    spriteSrc = STAGE_ASSETS.mid;
  } else {
    spriteSrc = STAGE_ASSETS.seed;
  }

  const statusText = isRipe
    ? `${cropName} olgun, toplanmaya hazır`
    : isGreenhouse
      ? `${cropName} serada büyüyor`
      : wet
        ? `${cropName} sulanmış, büyüyor`
        : `${cropName} büyüyor`;

  return {
    stage,
    className: classes.join(" "),
    spriteSrc,
    spriteAlt: cropName,
    isGenerated,
    badgeEmoji,
    accentHue,
    showBar: true,
    lockText: "",
    ariaLabel: statusText
  };
}

export function normalizeSeasonKey(seasonKey) {
  return VALID_SEASONS.has(seasonKey) ? seasonKey : "spring";
}
