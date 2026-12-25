// Küçük Çiftlik — "Sıradaki Hedefler" card (KF-UX.6B)
// Read-only guidance over existing systems: no reward, no saved field, no clock, no random draw.
import * as rules from "../core/rules.mjs";

const fmt = n => Math.ceil(n).toLocaleString("tr-TR");
const coinsLeft = (cost, coins) => (cost > coins ? `${fmt(cost - coins)} 🪙 eksik` : "hazır");

// Cheapest thing coins can buy next: the next locked plot or an unlocked upgrade.
function nearGoal(state, level, upgrades) {
  const options = [];
  const plot = state.plots.findIndex(p => !p.open);
  if (plot >= 0) options.push({ title: `${plot + 1}. tarla`, cost: rules.plotUnlockCost(plot, state.set) });
  for (const [key, up] of Object.entries(upgrades)) {
    const at = state.up[key] || 0;
    if (at < up.max && (up.lv || 1) <= level) {
      options.push({ title: `${up.n} ${at + 1}/${up.max}`, cost: rules.upgradeCost(key, at, upgrades) });
    }
  }
  if (!options.length) return null;
  const best = options.reduce((a, b) => (b.cost < a.cost ? b : a));
  return { horizon: "Yakın", title: best.title, detail: `${fmt(best.cost)} 🪙 · ${coinsLeft(best.cost, state.coins)}` };
}

function midGoal(state, level) {
  const title = level < 10 ? "Sv 10: evrim mahsulleri açılır" : `Sv ${level + 1}: yeni mahsul keşfi`;
  const target = level < 10 ? 10 : level + 1;
  return { horizon: "Orta", title, detail: `${fmt(rules.levelThreshold(target) - state.xp)} XP kaldı` };
}

// A new land set needs every plot open, then coins + plot refund >= set price.
function farGoal(state, setName) {
  let locked = 0, unlock = 0;
  state.plots.forEach((p, i) => {
    if (!p.open) { locked++; unlock += rules.plotUnlockCost(i, state.set); }
  });
  const refund = state.plots.length * 120 * (1 + state.set);
  const needed = unlock + Math.max(0, rules.landSetPrice(state.set) - refund);
  const money = coinsLeft(needed, state.coins);
  const detail = locked ? `${locked} tarla kaldı · ${money === "hazır" ? "altının yeterli" : money}` : money;
  return { horizon: "Uzak", title: `${state.set + 2}. set: ${setName(state.set + 1)}`, detail };
}

export function nextGoals(state, { upgrades, setName }) {
  const level = rules.playerLevel(state.xp || 0);
  return [nearGoal(state, level, upgrades), midGoal(state, level), farGoal(state, setName)].filter(Boolean);
}
