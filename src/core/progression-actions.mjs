// Küçük Çiftlik — Pure Progression, Quest, Achievement, Evolution, Prestige & Daily Transitions (KF-02B.2b)
// Zero DOM, window, localStorage, Web Audio, Date.now(), Math.random(), timers, or input mutation.
import * as rules from "./rules.mjs";

export const DAY_MS = 86_400_000;
export const DEFAULT_QUEST_COUNT = 3;
export const MAX_DYN_TIERS_PER_CHECK = 10;

export const EVOLUTION_PREFIXES = Object.freeze([
  "Gümüş", "Kristal", "Altın", "Yıldız", "Zümrüt", "Safir", "Mercan", "Yakut",
  "Gölge", "Bulut", "Güneş", "Ay", "Kraliyet", "Dağ", "Vadi", "Ege",
  "Anadolu", "Kuzey", "Tatlı", "Yabani", "Nadir", "Efsane", "Amber", "Kozmik"
]);

export const EVOLUTION_BASES = Object.freeze([
  Object.freeze({ n: "Elma", e: "🍎" }),
  Object.freeze({ n: "Yeşil Elma", e: "🍏" }),
  Object.freeze({ n: "Armut", e: "🍐" }),
  Object.freeze({ n: "Şeftali", e: "🍑" }),
  Object.freeze({ n: "Kiraz", e: "🍒" }),
  Object.freeze({ n: "Kivi", e: "🥝" }),
  Object.freeze({ n: "Limon", e: "🍋" }),
  Object.freeze({ n: "Muz", e: "🍌" }),
  Object.freeze({ n: "Yaban Mersini", e: "🫐" }),
  Object.freeze({ n: "Hindistan Cevizi", e: "🥥" }),
  Object.freeze({ n: "Avokado", e: "🥑" }),
  Object.freeze({ n: "Portakal", e: "🍊" }),
  Object.freeze({ n: "Kavun", e: "🍈" }),
  Object.freeze({ n: "Brokoli", e: "🥦" }),
  Object.freeze({ n: "Acı Biber", e: "🌶️" }),
  Object.freeze({ n: "Dolmalık Biber", e: "🫑" }),
  Object.freeze({ n: "Salatalık", e: "🥒" }),
  Object.freeze({ n: "Sarımsak", e: "🧄" }),
  Object.freeze({ n: "Soğan", e: "🧅" }),
  Object.freeze({ n: "Patates", e: "🥔" }),
  Object.freeze({ n: "Tatlı Patates", e: "🍠" }),
  Object.freeze({ n: "Mantar", e: "🍄" }),
  Object.freeze({ n: "Zeytin", e: "🫒" }),
  Object.freeze({ n: "Kestane", e: "🌰" }),
  Object.freeze({ n: "Yer Fıstığı", e: "🥜" }),
  Object.freeze({ n: "Marul", e: "🥬" })
]);

export const EVOLUTION_ARTISANS = Object.freeze([
  Object.freeze({ suf: "Reçeli", e: "🫙", extra: "milk", mult: 1.55 }),
  Object.freeze({ suf: "Suyu", e: "🧃", extra: "honey", mult: 1.6 }),
  Object.freeze({ suf: "Turtası", e: "🥧", extra: "egg", mult: 1.65 }),
  Object.freeze({ suf: "Sosu", e: "🫕", extra: "egg", mult: 1.5 }),
  Object.freeze({ suf: "Dondurması", e: "🍨", extra: "milk", mult: 1.7 }),
  Object.freeze({ suf: "Keki", e: "🧁", extra: "egg", mult: 1.65 }),
  Object.freeze({ suf: "Şurubu", e: "🍶", extra: "honey", mult: 1.75 }),
  Object.freeze({ suf: "Çayı", e: "🍵", extra: null, mult: 1.45 })
]);

export const STATIC_ACHIEVEMENT_SPECS = Object.freeze([
  Object.freeze({ id: "h1", e: "🌱", n: "İlk Hasat", d: "İlk ekinini topla", bonus: "+%2 Gelir", check: s => safeStat(s, "harvested") >= 1 }),
  Object.freeze({ id: "h50", e: "🌾", n: "Bereketli Eller", d: "50 ekin hasat et", bonus: "+%2 Gelir", check: s => safeStat(s, "harvested") >= 50 }),
  Object.freeze({ id: "c5", e: "🐦", n: "Kuzgun Avcısı", d: "5 kuzgun kovala", bonus: "+%2 Gelir", check: s => safeStat(s, "crows") >= 5 }),
  Object.freeze({ id: "cr10", e: "👨‍🍳", n: "Atölye Ustası", d: "10 işlenmiş ürün üret", bonus: "+%2 Gelir", check: s => safeStat(s, "crafted") >= 10 }),
  Object.freeze({ id: "d20", e: "🤝", n: "Mahalle Esnafı", d: "20 çiftçi siparişi tamamla", bonus: "+%2 Gelir", check: s => safeStat(s, "deals") >= 20 }),
  Object.freeze({ id: "ani", e: "🐝", n: "Tam Çiftlik", d: "Tavuk, inek ve arı kovanı edin", bonus: "+%2 Gelir", check: s => Boolean(s.hen && s.hen.own && s.cow && s.cow.own && s.bee && s.bee.own) }),
  Object.freeze({ id: "rich", e: "💰", n: "Altın Çiftçi", d: "Toplam 10.000 🪙 kazan", bonus: "+%2 Gelir", check: s => safeStat(s, "earned") >= 10000 }),
  Object.freeze({ id: "set1", e: "🌍", n: "Yeni Ufuklar", d: "İlk yeni arazi setine geç", bonus: "+%2 Gelir", check: s => (s.set || 0) >= 1 })
]);

export const DYNAMIC_TRACK_SPECS = Object.freeze([
  Object.freeze({
    k: "lvl", e: "⭐", n: "Seviye Ustası",
    val: s => rules.playerLevel(s.xp || 0),
    goal: t => (t < 10 ? [10, 20, 35, 50, 75, 100, 150, 200, 300, 500][t] : 500 + (t - 9) * 100)
  }),
  Object.freeze({
    k: "harv", e: "🌾", n: "Sonsuz Hasat",
    val: s => safeStat(s, "harvested"),
    goal: t => Math.round(100 * Math.pow(2.2, t))
  }),
  Object.freeze({
    k: "craft", e: "🏭", n: "Zanaatkâr",
    val: s => safeStat(s, "crafted"),
    goal: t => Math.round(25 * Math.pow(2.2, t))
  }),
  Object.freeze({
    k: "deal", e: "🤝", n: "Ticaret İmparatoru",
    val: s => safeStat(s, "deals"),
    goal: t => Math.round(40 * Math.pow(2.2, t))
  }),
  Object.freeze({
    k: "earn", e: "👑", n: "Çiftlik Hazinesi",
    val: s => safeStat(s, "earned"),
    goal: t => Math.round(50000 * Math.pow(4, t))
  }),
  Object.freeze({
    k: "evo", e: "🧬", n: "Botanik Kâşifi",
    val: s => (Array.isArray(s.gen) ? s.gen.length : 0),
    goal: t => Math.round(5 * Math.pow(2, t))
  })
]);

function okResult(code, changes, data) {
  return { ok: true, code, changes, data };
}

function rejectResult(code, data = {}) {
  return { ok: false, code, changes: null, data };
}

function isValidTimestamp(nowMs) {
  return typeof nowMs === "number" && Number.isFinite(nowMs);
}

function isValidRandomSample(roll) {
  return typeof roll === "number" && Number.isFinite(roll) && roll >= 0 && roll < 1;
}

function drawRandom(rng) {
  if (typeof rng !== "function") return NaN;
  const val = rng();
  return isValidRandomSample(val) ? val : NaN;
}

function safeStat(state, key) {
  return state && state.stats && Number.isFinite(state.stats[key]) ? state.stats[key] : 0;
}

function hasOwn(obj, key) {
  return Boolean(obj && typeof key === "string" && Object.prototype.hasOwnProperty.call(obj, key));
}

// --- XP & Level Progression ---

export function grantXp(state, catalogs, params) {
  const { amount } = params || {};
  if (!state || typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    return rejectResult("INVALID_XP_AMOUNT", { amount });
  }

  const currentXp = Number.isFinite(state.xp) ? state.xp : 0;
  const beforeLevel = rules.playerLevel(currentXp);
  const nextXp = currentXp + amount;
  const afterLevel = rules.playerLevel(nextXp);

  if (afterLevel <= beforeLevel) {
    return okResult(
      "XP_GRANTED",
      { xp: nextXp },
      {
        amount,
        beforeLevel,
        afterLevel,
        leveledUp: false,
        bonusCoins: 0,
        evolutionLevels: [],
        unlockedUpgrades: []
      }
    );
  }

  let bonusCoins = 0;
  const evolutionLevels = [];
  for (let l = beforeLevel + 1; l <= afterLevel; l++) {
    bonusCoins += l * 20;
    if (l >= 10) evolutionLevels.push(l);
  }

  const upgrades = catalogs && catalogs.upgrades ? catalogs.upgrades : {};
  const unlockedUpgrades = Object.keys(upgrades).filter(
    k => upgrades[k].lv > beforeLevel && upgrades[k].lv <= afterLevel
  );

  return okResult(
    "LEVEL_UP",
    {
      xp: nextXp,
      coins: state.coins + bonusCoins,
      stats: { earned: safeStat(state, "earned") + bonusCoins }
    },
    {
      amount,
      beforeLevel,
      afterLevel,
      leveledUp: true,
      bonusCoins,
      evolutionLevels,
      unlockedUpgrades
    }
  );
}

// --- Evolution (Sparse-ID Collision Safe) ---

function allocateUniqueId(prefix, startNum, usedPrimary, usedSecondary) {
  let num = Math.max(0, startNum);
  while (usedPrimary.has(prefix + num) || usedSecondary.has(prefix + num)) {
    num += 1;
  }
  const id = prefix + num;
  usedPrimary.add(id);
  return { id, num };
}

export function evolveForLevel(state, catalogs, params) {
  const { level, rng } = params || {};
  if (!state || !catalogs || !catalogs.crops || !catalogs.products) {
    return rejectResult("INVALID_CATALOGS", { level });
  }
  if (!Number.isInteger(level) || level < 10) {
    return rejectResult("INVALID_EVOLUTION_LEVEL", { level });
  }
  if (typeof rng !== "function") {
    return rejectResult("INVALID_RNG", { level });
  }

  const countRoll = drawRandom(rng);
  if (Number.isNaN(countRoll)) {
    return rejectResult("INVALID_RANDOM_SAMPLE", { level });
  }
  const count = 1 + Math.floor(countRoll * 3);

  const prefixes = catalogs.prefixes || EVOLUTION_PREFIXES;
  const bases = catalogs.bases || EVOLUTION_BASES;
  const artisans = catalogs.artisans || EVOLUTION_ARTISANS;

  const usedNames = new Set(Object.values(catalogs.crops).map(x => x.n));
  const usedCropKeys = new Set(Object.keys(catalogs.crops));
  const usedProdKeys = new Set(Object.keys(catalogs.products));

  if (Array.isArray(state.gen)) {
    for (let i = 0; i < state.gen.length; i++) {
      const g = state.gen[i];
      if (g && typeof g.k === "string") usedCropKeys.add(g.k);
      if (g && typeof g.pk === "string") usedProdKeys.add(g.pk);
      if (g && typeof g.n === "string") usedNames.add(g.n);
    }
  }
  if (Array.isArray(catalogs.recipes)) {
    for (let i = 0; i < catalogs.recipes.length; i++) {
      const r = catalogs.recipes[i];
      if (r && typeof r.k === "string") usedProdKeys.add(r.k);
    }
  }

  const baseGenCount = Array.isArray(state.gen) ? state.gen.length : 0;
  const generated = [];
  const invUpdates = {};
  const prodUpdates = {};
  const addedLabels = [];

  for (let m = 0; m < count; m++) {
    const startIdx = baseGenCount + m;
    const baseRoll = drawRandom(rng);
    const prefRoll = drawRandom(rng);
    if (Number.isNaN(baseRoll) || Number.isNaN(prefRoll)) {
      return rejectResult("INVALID_RANDOM_SAMPLE", { level, step: m });
    }

    let base = bases[Math.floor(baseRoll * bases.length)];
    let pref = prefixes[Math.floor(prefRoll * prefixes.length)];
    let name = pref + " " + base.n;
    let tries = 0;

    while (usedNames.has(name) && tries < 15) {
      const retryBase = drawRandom(rng);
      const retryPref = drawRandom(rng);
      if (Number.isNaN(retryBase) || Number.isNaN(retryPref)) {
        return rejectResult("INVALID_RANDOM_SAMPLE", { level, step: m, tries });
      }
      base = bases[Math.floor(retryBase * bases.length)];
      pref = prefixes[Math.floor(retryPref * prefixes.length)];
      name = pref + " " + base.n;
      tries++;
    }

    // Allocate crop and artisan product keys independently without colliding with either catalog.
    const cropAlloc = allocateUniqueId("gen", startIdx, usedCropKeys, usedProdKeys);
    const prodAlloc = allocateUniqueId("art", startIdx, usedProdKeys, usedCropKeys);
    const ck = cropAlloc.id;
    const pk = prodAlloc.id;

    if (usedNames.has(name)) {
      name += " #" + (cropAlloc.num + 1);
    }
    usedNames.add(name);

    const artRoll = drawRandom(rng);
    const sellRoll = drawRandom(rng);
    const timeRoll = drawRandom(rng);
    if (Number.isNaN(artRoll) || Number.isNaN(sellRoll) || Number.isNaN(timeRoll)) {
      return rejectResult("INVALID_RANDOM_SAMPLE", { level, step: m });
    }

    const art = artisans[Math.floor(artRoll * artisans.length)];
    const sell = Math.round(4500 * Math.pow(level / 9, 2.15) * (0.85 + sellRoll * 0.35));
    const cost = Math.max(100, Math.round(sell * 0.25));
    const t = Math.min(900, Math.round(120 + Math.min(level, 1000) * 0.7 + timeRoll * 60));
    const need = art.extra ? { [ck]: 2, [art.extra]: 1 } : { [ck]: 3 };
    const extraVal = art.extra && hasOwn(catalogs.products, art.extra) ? catalogs.products[art.extra].v : 0;
    const pv = Math.round((2 * sell + extraVal) * art.mult);

    const item = {
      k: ck,
      n: name,
      e: base.e,
      cost,
      sell,
      t,
      lv: level,
      pk,
      pn: name + " " + art.suf,
      pe: art.e,
      pv,
      need
    };

    generated.push(item);
    invUpdates[ck] = 0;
    prodUpdates[pk] = 0;
    addedLabels.push(`${item.e} ${item.n}`);
  }

  return okResult(
    "EVOLVED",
    {
      appendGen: generated,
      invUpdates,
      prodUpdates
    },
    {
      level,
      count: generated.length,
      generated,
      addedLabels
    }
  );
}

// --- Quests ---

export function generateQuest(state, catalogs, params) {
  const { rng } = params || {};
  if (!state || !catalogs || !catalogs.crops) {
    return rejectResult("INVALID_CATALOGS");
  }
  if (typeof rng !== "function") {
    return rejectResult("INVALID_RNG");
  }

  const L = rules.playerLevel(state.xp || 0);
  const ks = Object.keys(catalogs.crops).filter(
    c => rules.cropLevelRequirement(c, catalogs.crops) <= L
  );
  if (!ks.length) {
    return rejectResult("NO_UNLOCKED_CROPS", { level: L });
  }

  const r = drawRandom(rng);
  if (Number.isNaN(r)) {
    return rejectResult("INVALID_RANDOM_SAMPLE");
  }

  let quest;
  if (r < 0.5) {
    const kRoll = drawRandom(rng);
    if (Number.isNaN(kRoll)) {
      return rejectResult("INVALID_RANDOM_SAMPLE");
    }
    const k = ks[Math.floor(kRoll * ks.length)];
    const sell = catalogs.crops[k].sell;
    const n = Math.max(3, Math.round((60 / Math.sqrt(sell)) * (1 + L / 6)));
    quest = { t: "harvest", k, n, p: 0, r: Math.round(sell * n * 0.6) };
  } else if (r < 0.8) {
    const n = 2 + Math.floor(L / 2);
    quest = { t: "deal", n, p: 0, r: n * 40 + L * 30 };
  } else {
    const n = 300 * L;
    quest = { t: "earn", n, p: 0, r: Math.round(n * 0.25) };
  }

  return okResult("QUEST_GENERATED", null, { quest, level: L });
}

export function ensureQuestSlots(state, catalogs, params) {
  const { targetCount = DEFAULT_QUEST_COUNT, rng } = params || {};
  if (!state || !Array.isArray(state.quests)) {
    return rejectResult("INVALID_STATE");
  }
  if (!Number.isInteger(targetCount) || targetCount < 0 || targetCount > 20) {
    return rejectResult("INVALID_TARGET_COUNT", { targetCount });
  }

  const needed = Math.max(0, targetCount - state.quests.length);
  if (needed === 0) {
    return okResult("QUESTS_ALREADY_FULL", null, { addedCount: 0, quests: [] });
  }

  const added = [];
  for (let i = 0; i < needed; i++) {
    const gen = generateQuest(state, catalogs, { rng });
    if (!gen.ok) return gen;
    added.push(gen.data.quest);
  }

  return okResult(
    "QUESTS_ENSURED",
    { appendQuests: added },
    { addedCount: added.length, quests: added }
  );
}

export function advanceQuestAtIndex(state, params) {
  const { questIndex, type, key, amount } = params || {};
  if (!state || !Array.isArray(state.quests) || !Number.isInteger(questIndex) || questIndex < 0 || questIndex >= state.quests.length) {
    return rejectResult("INVALID_QUEST_INDEX", { questIndex });
  }
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    return rejectResult("INVALID_PROGRESS_AMOUNT", { questIndex, amount });
  }

  const q = state.quests[questIndex];
  if (!q || q.t !== type || (q.k && q.k !== key)) {
    return rejectResult("QUEST_NOT_MATCHED", { questIndex, type, key });
  }

  const nextProgress = (Number.isFinite(q.p) ? q.p : 0) + amount;
  const completed = nextProgress >= q.n;

  if (!completed) {
    return okResult(
      "QUEST_PROGRESSED",
      { questPatch: { index: questIndex, patch: { p: nextProgress } } },
      { questIndex, completed: false, progress: nextProgress, target: q.n }
    );
  }

  const rewardCoins = q.r;
  const rewardXp = Math.round(q.r / 4);
  return okResult(
    "QUEST_COMPLETED",
    {
      questPatch: { index: questIndex, patch: { p: nextProgress } },
      coins: state.coins + rewardCoins,
      stats: { earned: safeStat(state, "earned") + rewardCoins }
    },
    {
      questIndex,
      completed: true,
      progress: nextProgress,
      target: q.n,
      rewardCoins,
      rewardXp
    }
  );
}

export function replaceQuestAtIndex(state, catalogs, params) {
  const { questIndex, rng } = params || {};
  if (!state || !Array.isArray(state.quests) || !Number.isInteger(questIndex) || questIndex < 0 || questIndex >= state.quests.length) {
    return rejectResult("INVALID_QUEST_INDEX", { questIndex });
  }

  const gen = generateQuest(state, catalogs, { rng });
  if (!gen.ok) return gen;

  return okResult(
    "QUEST_REPLACED",
    { replaceQuest: { index: questIndex, quest: gen.data.quest } },
    { questIndex, quest: gen.data.quest }
  );
}

// --- Achievements (Static & Dynamic Tiers) ---

export function evaluateAchievements(state, params) {
  const {
    nowMs,
    staticSpecs = STATIC_ACHIEVEMENT_SPECS,
    dynamicSpecs = DYNAMIC_TRACK_SPECS,
    maxTiersPerTrack = MAX_DYN_TIERS_PER_CHECK
  } = params || {};

  if (!state) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }
  if (!Number.isInteger(maxTiersPerTrack) || maxTiersPerTrack <= 0) {
    return rejectResult("INVALID_MAX_TIERS", { maxTiersPerTrack });
  }

  const existingAch = state.ach || {};
  const existingTier = state.achTier || {};
  const achUpdates = {};
  const achTierUpdates = {};
  const unlockedStatic = [];
  const unlockedDynamic = [];

  for (let i = 0; i < staticSpecs.length; i++) {
    const a = staticSpecs[i];
    if (!existingAch[a.id] && a.check(state)) {
      achUpdates[a.id] = nowMs;
      unlockedStatic.push({ id: a.id, e: a.e, n: a.n, bonus: a.bonus });
    }
  }

  for (let i = 0; i < dynamicSpecs.length; i++) {
    const tr = dynamicSpecs[i];
    let tier = Number.isFinite(existingTier[tr.k]) ? existingTier[tr.k] : 0;
    const currentVal = tr.val(state);
    let safety = 0;
    while (safety < maxTiersPerTrack && currentVal >= tr.goal(tier)) {
      tier += 1;
      safety += 1;
      achTierUpdates[tr.k] = tier;
      unlockedDynamic.push({ k: tr.k, e: tr.e, n: tr.n, tier });
    }
  }

  const unlocked = unlockedStatic.length > 0 || unlockedDynamic.length > 0;
  if (!unlocked) {
    return okResult("NO_ACHIEVEMENTS_UNLOCKED", null, { unlockedStatic, unlockedDynamic });
  }

  const changes = {};
  if (unlockedStatic.length > 0) changes.achUpdates = achUpdates;
  if (unlockedDynamic.length > 0) changes.achTierUpdates = achTierUpdates;

  return okResult("ACHIEVEMENTS_UNLOCKED", changes, { unlockedStatic, unlockedDynamic });
}

// --- Prestige & Land Replacement ---

export function landPlotRefund(state) {
  if (!state || !Array.isArray(state.plots)) return 0;
  const openCount = state.plots.filter(p => p && p.open).length;
  const setIndex = Number.isFinite(state.set) ? state.set : 0;
  return openCount * 120 * (1 + setIndex);
}

export function getPrestigeStatus(state) {
  const totalPlots = Array.isArray(state && state.plots) ? state.plots.length : 0;
  const openPlots = Array.isArray(state && state.plots) ? state.plots.filter(p => p && p.open).length : 0;
  const allPlotsOpen = totalPlots > 0 && openPlots === totalPlots;
  const setIndex = state && Number.isFinite(state.set) ? state.set : 0;
  const price = rules.landSetPrice(setIndex);
  const refund = landPlotRefund(state);
  const coins = state && Number.isFinite(state.coins) ? state.coins : 0;
  const canAfford = coins + refund >= price;
  return {
    set: setIndex,
    nextSet: setIndex + 1,
    openPlots,
    totalPlots,
    allPlotsOpen,
    price,
    refund,
    canAfford,
    canPrestige: allPlotsOpen && canAfford
  };
}

export function prestigeLandSet(state, params) {
  const { requireAllPlotsOpen = false } = params || {};
  if (!state || !Array.isArray(state.plots)) {
    return rejectResult("INVALID_STATE");
  }

  const st = getPrestigeStatus(state);
  if (requireAllPlotsOpen && !st.allPlotsOpen) {
    return rejectResult("PLOTS_NOT_ALL_OPEN", {
      openPlots: st.openPlots,
      totalPlots: st.totalPlots
    });
  }
  if (!st.canAfford) {
    return rejectResult("INSUFFICIENT_COINS", {
      coins: state.coins,
      refund: st.refund,
      price: st.price
    });
  }

  const nextSet = st.nextSet;
  const nextPlotCount = rules.plotCountForSet(nextSet);
  const nextStartOpen = rules.startingOpenPlots(nextSet);
  const nextPlots = Array.from({ length: nextPlotCount }, (_, i) => ({
    open: i < nextStartOpen,
    crop: null,
    at: 0,
    dur: 0,
    wet: false
  }));

  return okResult(
    "PRESTIGE_COMPLETED",
    {
      // Preserve the original evaluation order S.coins += refund - price.
      coins: state.coins + (st.refund - st.price),
      set: nextSet,
      plots: nextPlots,
      farmers: [],
      clearCrow: true,
      clearEv: true
    },
    {
      previousSet: st.set,
      nextSet,
      price: st.price,
      refund: st.refund,
      netCost: st.price - st.refund,
      plotCount: nextPlotCount,
      openPlotCount: nextStartOpen
    }
  );
}

// --- Daily Rewards ---

export function getDailyRewardStatus(state, params) {
  const { nowMs } = params || {};
  if (!state || !isValidTimestamp(nowMs)) {
    return { ready: false, expired: false, nextDay: 1, coins: 0, xp: 0, leftMs: DAY_MS };
  }
  const daily = state.daily || {};
  const lastClaim = Number.isFinite(daily.lastClaim) ? daily.lastClaim : 0;
  const streak = Number.isFinite(daily.streak) ? daily.streak : 0;
  const diff = nowMs - lastClaim;
  const ready = diff >= DAY_MS;
  const expired = lastClaim > 0 && diff >= DAY_MS * 2;
  const nextDay = expired ? 1 : (streak % 7) + 1;
  const L = rules.playerLevel(state.xp || 0);
  const coins = Math.round((80 + L * 35) * nextDay * rules.incomeMultiplier(state));
  const xp = Math.round(25 + L * 15 * nextDay);
  const leftMs = Math.max(0, DAY_MS - diff);
  return { ready, expired, nextDay, coins, xp, leftMs };
}

export function claimDailyReward(state, params) {
  const { nowMs } = params || {};
  if (!state || !state.daily) {
    return rejectResult("INVALID_STATE");
  }
  if (!isValidTimestamp(nowMs)) {
    return rejectResult("INVALID_TIMESTAMP");
  }

  const st = getDailyRewardStatus(state, { nowMs });
  if (!st.ready) {
    return rejectResult("DAILY_NOT_READY", {
      leftMs: st.leftMs,
      nextDay: st.nextDay
    });
  }

  const prevStreak = Number.isFinite(state.daily.streak) ? state.daily.streak : 0;
  const nextStreak = st.expired ? 1 : prevStreak + 1;

  return okResult(
    "DAILY_REWARD_CLAIMED",
    {
      coins: state.coins + st.coins,
      stats: { earned: safeStat(state, "earned") + st.coins },
      daily: { streak: nextStreak, lastClaim: nowMs }
    },
    {
      nextDay: st.nextDay,
      coins: st.coins,
      xp: st.xp,
      streak: nextStreak,
      expired: st.expired,
      lastClaim: nowMs
    }
  );
}
