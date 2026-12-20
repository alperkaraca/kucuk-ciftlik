// Küçük Çiftlik — Ordered action chains over the pure core actions (KF-03C.3)
// Computes no game rules of its own. Zero DOM, window, localStorage, Web Audio, Date.now(),
// Math.random() or timers: time, randomness, state and presentation all come through ports.
import { applyActionChanges } from "./apply-changes.mjs";

// Port contract: `emit(type, data)` runs synchronously at the exact point the effect belongs.
// Handlers may read state but must not change it, read the clock, draw gameplay RNG or call back
// into the flow. Errors are not caught: a failing step leaves the chain exactly where it stopped.
export function createGameFlow(modules, ports) {
  const { rules, actions, economyActions, progressionActions, saveState } = modules;
  // getState/getCatalogs are asked on every use: import and reset replace the state object.
  const { getState, getCatalogs, onCatalogGrowth, now, random, emit, commit } = ports;
  const applyDeps = {
    buildGeneratedCatalogEntry: saveState.buildGeneratedCatalogEntry,
    onCatalogGrowth
  };

  function apply(changes) {
    applyActionChanges(getState(), getCatalogs(), changes, applyDeps);
  }

  // Returns the level-up summary, or null when the level did not change.
  function grantXp(amount) {
    const res = progressionActions.grantXp(getState(), getCatalogs(), { amount });
    if (!res.ok) return null;
    apply(res.changes);
    if (!res.data.leveledUp) return null;
    const { beforeLevel, afterLevel, bonusCoins, evolutionLevels, unlockedUpgrades } = res.data;
    emit("level-up");
    const evolved = [];
    for (let i = 0; i < evolutionLevels.length; i++) evolved.push(...evolve(evolutionLevels[i]));
    const { crops } = getCatalogs();
    const newCrops = Object.keys(crops).filter(k => {
      const lv = rules.cropLevelRequirement(k, crops);
      return lv > beforeLevel && lv <= afterLevel;
    });
    emit("catalog-changed");
    return { level: afterLevel, bonus: bonusCoins, newCrops, evolved, upgrades: unlockedUpgrades };
  }

  function evolve(level) {
    const res = progressionActions.evolveForLevel(getState(), getCatalogs(), { level, rng: random });
    if (!res.ok) return [];
    apply(res.changes);
    return res.data.addedLabels;
  }

  function checkAchievements() {
    const res = progressionActions.evaluateAchievements(getState(), { nowMs: now() });
    if (!res.ok || !res.changes) return;
    apply(res.changes);
    res.data.unlockedStatic.forEach(achievement => emit("achievement", achievement));
    res.data.unlockedDynamic.forEach(track => emit("achievement-tier", track));
    emit("achievements-changed");
  }

  function ensureQuests() {
    const res = progressionActions.ensureQuestSlots(getState(), getCatalogs(), {
      targetCount: progressionActions.DEFAULT_QUEST_COUNT,
      rng: random
    });
    if (res.ok && res.changes) apply(res.changes);
  }

  function advanceQuests(type, key, amount) {
    for (let i = 0; i < getState().quests.length; i++) {
      const res = progressionActions.advanceQuestAtIndex(getState(), { questIndex: i, type, key, amount });
      if (!res.ok) continue;
      apply(res.changes);
      if (res.data.completed) {
        // The level-up summary is dropped here on purpose: the game shows no message for it.
        grantXp(res.data.rewardXp);
        emit("quest-completed", { coins: res.data.rewardCoins });
        const rep = progressionActions.replaceQuestAtIndex(getState(), getCatalogs(), { questIndex: i, rng: random });
        if (rep.ok && rep.changes) apply(rep.changes);
      }
    }
  }

  // Field and greenhouse harvest. The clock is read and RNG drawn exactly once per stage, and the
  // luck bonus pays the crop value captured before quest rewards could evolve the catalog.
  function harvest({ greenhouse, index, announce }) {
    const begin = greenhouse ? economyActions.beginGreenhouseHarvest : economyActions.beginFieldHarvest;
    const finish = greenhouse ? economyActions.finishGreenhouseHarvest : economyActions.finishFieldHarvest;
    const first = begin(getState(), getCatalogs(), { plotIndex: index, nowMs: now(), doubleRoll: random });
    if (!first.ok) return false;
    apply(first.changes);
    const { cropKey, doubled, harvestedCropSell } = first.data;
    const crop = getCatalogs().crops[cropKey];
    emit("harvest-yield", { greenhouse, index, crop, doubled });
    advanceQuests("harvest", cropKey, 1);
    const second = finish(getState(), getCatalogs(), { plotIndex: index, cropKey, harvestedCropSell, luckRoll: random });
    if (second.ok) {
      apply(second.changes);
      if (second.data.luckTriggered) emit("harvest-luck", { greenhouse, index, bonus: second.data.luckBonus });
    }
    if (announce) emit("harvested", { greenhouse, index, crop });
    return true;
  }

  // Every player action ends the same way: achievements first, then redraw and save.
  function finishAction() {
    checkAchievements();
    commit();
  }

  function xpForSale(itemKey, quantity, factor) {
    const { crops, products } = getCatalogs();
    return rules.xpForSale(itemKey, quantity, factor, getState(), crops, products);
  }

  function sellToFarmer(orderIndex) {
    const res = economyActions.fulfillFarmerOrder(getState(), getCatalogs(), { orderIndex });
    if (!res.ok) {
      if (res.code === "INSUFFICIENT_STOCK") emit("outcome", { code: "ORDER_SHORT", ...res.data });
      return;
    }
    apply(res.changes);
    const { farmerName, itemKey, quantity, payment, xpFactor } = res.data;
    advanceQuests("deal", null, 1);
    advanceQuests("earn", null, payment);
    const xp = xpForSale(itemKey, quantity, xpFactor);
    const levelUp = grantXp(xp);
    emit("outcome", { code: "ORDER_SOLD", farmerName, payment, xp, levelUp });
    finishAction();
  }

  function sellCrop(cropKey) {
    const res = economyActions.sellCropAtMarket(getState(), getCatalogs(), { cropKey, sellMode: getState().sellMode });
    if (!res.ok) return;
    apply(res.changes);
    const { quantity, revenue, xpFactor } = res.data;
    advanceQuests("earn", null, revenue);
    const xp = xpForSale(cropKey, quantity, xpFactor);
    const levelUp = grantXp(xp);
    emit("outcome", { code: "CROP_SOLD", cropKey, quantity, revenue, xp, levelUp });
    finishAction();
  }

  function sellProduct(productKey) {
    const res = economyActions.sellProductAtMarket(getState(), getCatalogs(), { productKey, sellMode: getState().sellMode });
    if (!res.ok) return;
    apply(res.changes);
    const { quantity, revenue, xp } = res.data;
    advanceQuests("earn", null, revenue);
    const levelUp = grantXp(xp);
    emit("outcome", { code: "PRODUCT_SOLD", productKey, quantity, revenue, levelUp });
    finishAction();
  }

  function craft(recipeIndex, requestedCount) {
    const res = economyActions.craftRecipe(getState(), getCatalogs(), { recipeIndex, requestedCount });
    if (!res.ok) return;
    apply(res.changes);
    const { productKey, craftedQuantity, xp } = res.data;
    advanceQuests("craft", productKey, craftedQuantity);
    const levelUp = grantXp(xp);
    emit("outcome", { code: "CRAFTED", productKey, quantity: craftedQuantity, levelUp });
    finishAction();
  }

  // Buys the animal if it is not owned yet, otherwise collects from it.
  function animal(animalKey) {
    const nowMs = now();
    if (!getState()[animalKey].own) {
      const res = actions.buyAnimal(getState(), { animalKey, nowMs });
      if (!res.ok) {
        emit("outcome", { code: "ANIMAL_REJECTED", animalKey });
        return;
      }
      apply(res.changes);
      emit("outcome", { code: "ANIMAL_BOUGHT", animalKey });
    } else {
      const res = actions.collectAnimal(getState(), { animalKey, nowMs });
      if (res.ok) {
        apply(res.changes);
        const { productKey, quantity } = res.data;
        advanceQuests("collect", productKey, quantity);
        emit("outcome", { code: "ANIMAL_COLLECTED", animalKey, quantity });
      }
    }
    finishAction();
  }

  function claimDaily() {
    const res = progressionActions.claimDailyReward(getState(), { nowMs: now() });
    if (!res.ok) return;
    apply(res.changes);
    const { nextDay, coins, xp } = res.data;
    const levelUp = grantXp(xp);
    emit("outcome", { code: "DAILY_CLAIMED", day: nextDay, coins, xp, levelUp });
    finishAction();
  }

  return {
    apply, grantXp, evolve, checkAchievements, ensureQuests, advanceQuests, harvest,
    sellToFarmer, sellCrop, sellProduct, craft, animal, claimDaily
  };
}
