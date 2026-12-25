// Küçük Çiftlik — "Sıradaki Hedefler" card (KF-UX.6B)
// Read-only guidance over existing systems: no reward, no saved field, no clock, no random draw.
import * as rules from "../core/rules.mjs";

const fmt = n => Math.ceil(n).toLocaleString("tr-TR");
const coinsLeft = (cost, coins) => (cost > coins ? `${fmt(cost - coins)} 🪙 eksik` : "hazır");

// Every goal says what to do (title), where and how far (how) and what it brings (why).
// `tab` is set only when the action lives in one of the panel tabs; plots are on the field itself.
const SHOP = { tab: "shop", cta: "Dükkâna git" };

// Cheapest thing coins can buy next: the next locked plot or an unlocked upgrade.
function nearGoal(state, level, upgrades) {
  const options = [];
  const plot = state.plots.findIndex(p => !p.open);
  if (plot >= 0) {
    options.push({
      title: `${plot + 1}. tarlayı aç`, where: "Tarlada kilitli kareye dokun",
      why: "Daha çok ekim alanı kazanırsın.", cost: rules.plotUnlockCost(plot, state.set)
    });
  }
  for (const [key, up] of Object.entries(upgrades)) {
    const at = state.up[key] || 0;
    if (at < up.max && (up.lv || 1) <= level) {
      options.push({
        title: `${up.n} yükseltmesini al (${at + 1}/${up.max})`, where: "Dükkân › Dükkân Yükseltmeleri",
        why: `${up.d}.`, cost: rules.upgradeCost(key, at, upgrades), ...SHOP
      });
    }
  }
  if (!options.length) return null;
  const { where, cost, ...goal } = options.reduce((a, b) => (b.cost < a.cost ? b : a));
  return { horizon: "Yakın", ...goal, how: `${where} · ${fmt(cost)} 🪙 (${coinsLeft(cost, state.coins)})` };
}

function midGoal(state, level) {
  const target = level < 10 ? 10 : level + 1;
  const why = level < 10
    ? "Evrim mahsulleri açılır; her yeni mahsul kalıcı +%3 gelir getirir."
    : "Yeni mahsul ve tarif açılır; her yeni mahsul kalıcı +%3 gelir getirir.";
  return {
    horizon: "Orta", title: `Sv ${target} için XP kazan`,
    how: `Pazarda ürün sat veya Atölye’de üret · ${fmt(rules.levelThreshold(target) - state.xp)} XP kaldı`,
    why, tab: "market", cta: "Pazara git"
  };
}

// A new land set needs every plot open, then coins + plot refund >= set price.
function farGoal(state, setName) {
  let locked = 0, unlock = 0;
  state.plots.forEach((p, i) => {
    if (!p.open) { locked++; unlock += rules.plotUnlockCost(i, state.set); }
  });
  const refund = state.plots.length * 120 * (1 + state.set);
  const needed = unlock + Math.max(0, rules.landSetPrice(state.set) - refund);
  const money = needed > state.coins ? `${fmt(needed - state.coins)} 🪙 daha biriktir` : "altının yeterli";
  const buy = "Dükkân › Arazi Seti › Yeni set";
  const next = state.set + 1;
  return {
    horizon: "Uzak", title: `${setName(next)} arazisine geç (${next + 1}. set)`,
    how: locked ? `Önce tarlada ${locked} tarla daha aç, sonra ${buy} · ${money}` : `${buy} · ${money}`,
    why: `Gelir bonusun +%${next * 25} olur, arazi ${rules.plotCountForSet(next)} tarlaya çıkar. Mevcut tarlalar satılır.`,
    ...SHOP
  };
}

export function nextGoals(state, { upgrades, setName }) {
  const level = rules.playerLevel(state.xp || 0);
  return [nearGoal(state, level, upgrades), midGoal(state, level), farGoal(state, setName)].filter(Boolean);
}
