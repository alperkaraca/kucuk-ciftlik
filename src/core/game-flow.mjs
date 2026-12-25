// Küçük Çiftlik — Ordered action chains over the pure core actions (KF-03C.3, KF-03C.1, KF-03C.2)
// Computes no game rules of its own. Zero DOM, window, localStorage, Web Audio, Date.now(),
// Math.random() or timers: time, randomness, state and presentation all come through ports.
import { applyActionChanges } from "./apply-changes.mjs";
import { NPC_CATALOG, advanceNpcs, decideNpc, isNpcOrder, receiveNpcDelivery } from "./npc.mjs";
import {
  RngExhaustedError, STREAM_IDS, createRngState, createStreamPorts, prepareRngState, reseedExhausted,
  startSequenceAfterReset, streamNearLimit
} from "./rng.mjs";

export { createRngState, createStreamPorts };

// Port contract: `emit(type, data)` runs synchronously at the exact point the effect belongs.
// Handlers may read state but must not change it, read the clock, draw gameplay RNG or call back
// into the flow. Errors are not caught: a failing step leaves the chain exactly where it stopped.
// The one exception is RngExhaustedError in seeded mode (see `guarded` and `recoverRng`).
//
// `random` is either one function (compatibility mode: every draw comes from it, nothing else
// changes) or one function per stream of state.rng (seeded mode, KF-03D.3). Only seeded mode asks
// `seedWords` and reports `onRngHalt({ kind, stream })`.
export function createGameFlow(modules, ports) {
  const { rules, actions, economyActions, progressionActions, saveState, worldActions, schedulerActions } = modules;
  // getState/getCatalogs are asked on every use: import and reset replace the state object.
  const { getState, getCatalogs, onCatalogGrowth, now, random, emit } = ports;
  const { seedWords, onRngHalt } = ports;
  // KF-04.1: off unless the caller says so.
  const npcEnabled = ports.npcEnabled === true;
  const seeded = typeof random !== "function";
  const draw = seeded ? random : Object.fromEntries(Object.keys(STREAM_IDS).map(name => [name, random]));
  const applyDeps = {
    buildGeneratedCatalogEntry: saveState.buildGeneratedCatalogEntry,
    onCatalogGrowth
  };

  // This close to a stream's limit the farm is kept aside in memory as it was at the last point where
  // it was whole: before the action and before each of its saves. Play never gets here.
  const SNAPSHOT_MARGIN = 2 ** 32;
  let snapshot = null;
  function keepAside() {
    if (snapshot !== null) snapshot = saveState.serializeSaveState(getState());
  }
  function commit() { keepAside(); ports.commit(); }
  function persist(...args) { keepAside(); ports.persist(...args); }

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
    const res = progressionActions.evolveForLevel(getState(), getCatalogs(), { level, rng: draw.evolution });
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
      rng: draw.quests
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
        const rep = progressionActions.replaceQuestAtIndex(getState(), getCatalogs(), { questIndex: i, rng: draw.quests });
        if (rep.ok && rep.changes) apply(rep.changes);
      }
    }
  }

  // Field and greenhouse harvest. The clock is read and RNG drawn exactly once per stage, and the
  // luck bonus pays the crop value captured before quest rewards could evolve the catalog.
  function harvest({ greenhouse, index, announce }) {
    const begin = greenhouse ? economyActions.beginGreenhouseHarvest : economyActions.beginFieldHarvest;
    const finish = greenhouse ? economyActions.finishGreenhouseHarvest : economyActions.finishFieldHarvest;
    const first = begin(getState(), getCatalogs(), { plotIndex: index, nowMs: now(), doubleRoll: draw.harvest });
    if (!first.ok) return false;
    apply(first.changes);
    const { cropKey, doubled, harvestedCropSell } = first.data;
    const crop = getCatalogs().crops[cropKey];
    emit("harvest-yield", { greenhouse, index, crop, doubled });
    advanceQuests("harvest", cropKey, 1);
    const second = finish(getState(), getCatalogs(), { plotIndex: index, cropKey, harvestedCropSell, luckRoll: draw.harvest });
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
    const { farmerName, itemKey, quantity, payment, xpFactor, npc } = res.data;
    if (npc) apply(receiveNpcDelivery(getState(), { npcId: npc, itemKey, quantity }));
    advanceQuests("deal", null, 1);
    advanceQuests("earn", null, payment);
    const xp = xpForSale(itemKey, quantity, xpFactor);
    const levelUp = grantXp(xp);
    emit("outcome", { code: "ORDER_SOLD", farmerName, payment, xp, levelUp, ...(npc ? { npc } : {}) });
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

  // --- Field, greenhouse, purchases and land (KF-03C.1) ---
  // `tool` is the player's selection in the page; `drag` marks a plot reached by dragging, which
  // never unlocks, never tips and stays quiet about most things.

  function claimCritter(index) {
    const kind = getState().crow.kind || "crow";
    apply({ clearCrow: true });
    const res = worldActions.claimCritter(getState(), getCatalogs(), { kind, now, rng: draw.harvest });
    apply(res.changes);
    const levelUp = grantXp(res.data.xp);
    emit("outcome", { ...res.data, code: res.code, index, levelUp });
    finishAction();
  }

  function interactPlot(index, { tool, drag = false }) {
    if (getState().crow && getState().crow.i === index) {
      claimCritter(index);
      return;
    }
    const plot = getState().plots[index];
    if (!plot) return;
    if (!plot.open) {
      if (drag) return;
      const res = actions.unlockFieldPlot(getState(), { plotIndex: index });
      if (res.ok) {
        apply(res.changes);
        emit("outcome", { code: "PLOT_UNLOCKED", index });
      } else if (res.code === "OUT_OF_ORDER_UNLOCK") {
        emit("outcome", { code: "UNLOCK_OUT_OF_ORDER", index });
        return;
      } else if (res.code === "INSUFFICIENT_COINS") {
        emit("outcome", { code: "UNLOCK_SHORT", index, cost: res.data.cost });
      }
    } else if (!plot.crop) {
      if (tool === "water") {
        if (!drag) emit("outcome", { code: "WATER_NOTHING", index });
        return;
      }
      const res = actions.plantFieldPlot(getState(), getCatalogs(), { plotIndex: index, cropKey: tool, nowMs: now(), irrigationRoll: draw.plant });
      if (res.ok) {
        apply(res.changes);
        emit("outcome", { code: "PLOT_PLANTED", index, cropKey: res.data.cropKey, drag });
      } else if (res.code === "INSUFFICIENT_COINS" && !drag) {
        const tip = actions.claimSeedTip(getState());
        if (tip.ok) {
          apply(tip.changes);
          emit("outcome", { code: "SEED_TIP", index, coins: tip.data.coins });
        } else {
          emit("outcome", { code: "SEED_SHORT", index, cropKey: res.data.cropKey });
        }
      }
    } else if (rules.cropProgress(plot, now()) >= 1) {
      harvest({ greenhouse: false, index, announce: !drag });
    } else if (tool === "water" && !plot.wet) {
      const res = actions.waterFieldPlot(getState(), { plotIndex: index, nowMs: now() });
      if (res.ok) {
        apply(res.changes);
        emit("outcome", { code: "PLOT_WATERED", index, drag });
      }
    } else if (!drag) {
      emit("outcome", { code: "NOT_RIPE", index });
    }
    finishAction();
  }

  function interactGreenhouse(index, { tool, drag = false }) {
    const plot = getState().gh.plots[index];
    if (!plot) return;
    if (!plot.crop) {
      if (tool === "water") {
        if (!drag) emit("outcome", { code: "GH_SELF_WATERED", index });
        return;
      }
      const res = actions.plantGreenhousePlot(getState(), getCatalogs(), { plotIndex: index, cropKey: tool, nowMs: now() });
      if (res.ok) {
        apply(res.changes);
        emit("outcome", { code: "GH_PLANTED", index, cropKey: res.data.cropKey, drag });
      } else if (res.code === "INSUFFICIENT_COINS" && !drag) {
        emit("outcome", { code: "GH_SEED_SHORT", index, cropKey: res.data.cropKey });
      }
    } else if (rules.cropProgress(plot, now()) >= 1) {
      harvest({ greenhouse: true, index, announce: !drag });
    } else if (!drag) {
      emit("outcome", { code: "GH_NOT_RIPE", index });
    }
    finishAction();
  }

  // Bulk actions: field first, then greenhouse. Unlike single clicks, planting and watering do not
  // check achievements, and a bulk action that did nothing is not saved.
  function harvestAll() {
    let count = 0;
    for (let i = 0; i < getState().plots.length; i++) {
      if (harvest({ greenhouse: false, index: i, announce: false })) count++;
    }
    if (getState().gh.own) {
      for (let i = 0; i < getState().gh.plots.length; i++) {
        if (harvest({ greenhouse: true, index: i, announce: false })) count++;
      }
    }
    if (!count) {
      emit("outcome", { code: "NOTHING_RIPE" });
      return;
    }
    emit("outcome", { code: "ALL_HARVESTED", count });
    finishAction();
  }

  function plantAll(cropKey) {
    if (cropKey === "water") {
      emit("outcome", { code: "PLANT_ALL_NO_SEED" });
      return;
    }
    const catalogs = getCatalogs();
    const crop = catalogs.crops[cropKey];
    if (!crop) return;
    let count = 0;
    for (let i = 0; i < getState().plots.length; i++) {
      const res = actions.plantFieldPlot(getState(), catalogs, { plotIndex: i, cropKey, nowMs: now(), irrigationRoll: draw.plant });
      if (res.ok) { apply(res.changes); count++; }
    }
    if (getState().gh.own) {
      for (let i = 0; i < getState().gh.plots.length; i++) {
        const res = actions.plantGreenhousePlot(getState(), catalogs, { plotIndex: i, cropKey, nowMs: now() });
        if (res.ok) { apply(res.changes); count++; }
      }
    }
    if (!count) {
      emit("outcome", { code: getState().coins < crop.cost ? "PLANT_ALL_SHORT" : "PLANT_ALL_FULL", cropKey });
      return;
    }
    emit("outcome", { code: "ALL_PLANTED", cropKey, count });
    commit();
  }

  function waterAll() {
    const nowMs = now();
    let count = 0;
    for (let i = 0; i < getState().plots.length; i++) {
      const res = actions.waterFieldPlot(getState(), { plotIndex: i, nowMs });
      if (res.ok) { apply(res.changes); count++; }
    }
    if (!count) {
      emit("outcome", { code: "NOTHING_TO_WATER" });
      return;
    }
    emit("outcome", { code: "ALL_WATERED", count });
    commit();
  }

  function buyGreenhouse() {
    const res = actions.buyGreenhouse(getState());
    if (!res.ok) {
      if (res.code === "INSUFFICIENT_COINS") emit("outcome", { code: "GREENHOUSE_SHORT", cost: res.data.cost });
      return;
    }
    apply(res.changes);
    emit("outcome", { code: "GREENHOUSE_BOUGHT" });
    commit();
  }

  function buyUpgrade(upgradeKey) {
    const res = actions.buyUpgrade(getState(), getCatalogs(), { upgradeKey });
    if (!res.ok) return;
    apply(res.changes);
    // The first Steward purchase starts with no planting quota and the greenhouse off.
    if (upgradeKey === "auto" && !getState().steward?.fieldPlan) {
      apply({ steward: { ...getState().steward, fieldPlan: [], plantGreenhouse: false } });
    }
    emit("outcome", { code: "UPGRADE_BOUGHT", upgradeKey, level: res.data.level });
    commit();
  }

  function prestige() {
    const res = progressionActions.prestigeLandSet(getState());
    if (!res.ok) return;
    apply(res.changes);
    // The new land opens fewer plots, so the Steward's field quotas are cut to fit.
    const steward = getState().steward;
    const planClamped = Boolean(steward && Array.isArray(steward.fieldPlan) && steward.fieldPlan.length);
    if (planClamped) {
      const openPlots = getState().plots.filter(plot => plot.open).length;
      apply({ steward: { ...steward, fieldPlan: schedulerActions.clampFieldPlanToOpenPlots(steward.fieldPlan, openPlots) } });
    }
    emit("outcome", { code: "PRESTIGED", planClamped });
    finishAction();
  }

  // --- World, seasons, animals and passive income (KF-03C.2) ---
  // `nowMs` is the single clock value of the tick that calls these.

  function rollHot() {
    const res = worldActions.rollHotCrops(getState(), getCatalogs(), { rng: draw.world });
    if (res.ok && res.changes) apply(res.changes);
  }

  function tickWorld(nowMs) {
    const season = worldActions.advanceSeasonIfDue(getState(), getCatalogs(), {
      nowMs, rng: draw.world, seasonDurationMs: getCatalogs().seasonDurationMs
    });
    if (season.ok && season.changes) {
      apply(season.changes);
      emit("season-changed");
      persist();
    }

    const animals = worldActions.produceAnimalsOnline(getState(), { nowMs });
    if (animals.ok && animals.changes) apply(animals.changes);

    const crow = worldActions.resolveExpiredCrow(getState(), { nowMs });
    if (crow.ok && crow.changes) {
      // Announced before the change is applied.
      if (crow.data.ateCrop) emit("crow-ate");
      apply(crow.changes);
      persist();
    }

    const expired = worldActions.resolveExpiredEvent(getState(), { nowMs });
    if (expired.ok && expired.changes) apply(expired.changes);

    // A blocked event still reschedules, so it is saved too.
    const spawn = worldActions.spawnWorldEventIfDue(getState(), { nowMs, rng: draw.world });
    if (spawn.ok && spawn.changes) {
      apply(spawn.changes);
      if (spawn.data.spawned) emit("event-spawned", { kind: spawn.data.eventKind });
      persist();
    }
  }

  function collectPassiveIncome(nowMs) {
    const res = worldActions.collectOnlinePassiveIncome(getState(), { nowMs });
    if (res.ok && res.changes) apply(res.changes);
  }

  // --- Steward (KF-03C.2) ---
  // Harvest, water, replant, collect, then the collect quests. Each harvest candidate reads the
  // clock itself, including empty and locked plots, until the cap is used up.
  function runSteward(nowMs) {
    const cycle = schedulerActions.beginAutoFarmCycle(getState(), { nowMs });
    if (!cycle.ok || !cycle.changes) return;
    apply(cycle.changes);
    let cap = cycle.data.harvestCap, harvested = 0, did = false;
    const targets = schedulerActions.listAutoHarvestCandidates(getState());
    for (let i = 0; i < targets.length && cap > 0; i++) {
      const target = targets[i];
      if (harvest({ greenhouse: Boolean(target.isGreenhouse), index: target.index, announce: false })) {
        cap--; harvested++; did = true;
      }
    }
    const water = schedulerActions.runAutoWater(getState(), { nowMs });
    let watered = 0;
    if (water.ok && water.changes) {
      apply(water.changes);
      watered = water.data.wateredCount;
      did = true;
    }
    const replant = schedulerActions.runAutoReplant(getState(), getCatalogs(), { nowMs, rng: draw.plant });
    let planted = 0;
    if (replant.ok && replant.changes) {
      apply(replant.changes);
      planted = replant.data.plantedCount;
      did = true;
    }
    const collect = schedulerActions.runAutoCollectAnimals(getState(), { nowMs });
    let animals = 0;
    if (collect.ok && collect.changes) {
      apply(collect.changes);
      const { hen, cow, bee } = collect.data.byAnimal;
      if (hen > 0) advanceQuests("collect", "egg", hen);
      if (cow > 0) advanceQuests("collect", "milk", cow);
      if (bee > 0) advanceQuests("collect", "honey", bee);
      animals = collect.data.collectedTotal;
      did = true;
    }
    emit("steward-cycle", { harvested, watered, planted, animals, replantCode: replant.ok ? replant.code : null });
    if (did) {
      checkAchievements();
      persist();
    }
  }

  function toggleSteward() {
    getState().autoOn = !getState().autoOn;
    emit("steward-changed");
    commit();
  }

  function updateSteward(patch) {
    const res = schedulerActions.updateStewardConfig(getState(), getCatalogs(), patch);
    if (!res.ok) return res;
    apply(res.changes);
    emit("steward-changed");
    commit();
    return res;
  }

  // --- Orders and the tick (KF-03C.2) ---
  // An order reads the clock after its draws, so it gets the reader rather than a value.
  function spawnBulkOrder() {
    const res = schedulerActions.createBulkOrder(getState(), getCatalogs(), { readNowMs: now, rng: draw.orders });
    if (!res.ok) return;
    apply(res.changes);
    emit("bulk-order", { itemKey: res.data.itemKey, quantity: res.data.quantity });
  }

  function spawnFarmerOrder() {
    const res = schedulerActions.createFarmerOrder(getState(), getCatalogs(), { readNowMs: now, rng: draw.orders });
    if (res.ok) apply(res.changes);
  }

  // One step of the game loop. The order below is part of the behaviour: it fixes which clock
  // reads, draws, messages and saves come first. A refused order is still rescheduled and saved.
  function tick() {
    const nowMs = now();
    const pruned = schedulerActions.pruneExpiredOrders(getState(), { nowMs });
    if (pruned.ok && pruned.changes) {
      // The list is the only record of a request, so its expiry is seen only as it is removed.
      const lapsed = getState().farmers.filter(f => isNpcOrder(f) && !(f.until > nowMs));
      apply(pruned.changes);
      for (const f of lapsed) emit("npc-expired", { id: f.npc, name: f.n, emoji: f.e, itemKey: f.crop });
    }
    tickWorld(nowMs);
    ensureQuests();
    collectPassiveIncome(nowMs);
    runSteward(nowMs);
    if (schedulerActions.isBulkOrderDue(getState(), { nowMs })) {
      spawnBulkOrder();
      const next = schedulerActions.scheduleNextBulkOrder(getState(), { nowMs, rng: draw.orders });
      if (next.ok && next.changes) apply(next.changes);
      persist();
    }
    if (schedulerActions.isFarmerOrderDue(getState(), { nowMs })) {
      spawnFarmerOrder();
      const next = schedulerActions.scheduleNextFarmerOrder(getState(), { nowMs, rng: draw.orders });
      if (next.ok && next.changes) apply(next.changes);
      persist();
    }
    runNpcs(nowMs);
  }

  // --- Neighbour (KF-04.1) ---
  // Last in the tick, with the tick's clock value and no draw. Switched off with no stored block it
  // reads and writes nothing.
  function runNpcs(nowMs) {
    const res = advanceNpcs(getState(), getCatalogs(), { nowMs, enabled: npcEnabled });
    if (!res.ok || !res.changes) return;
    apply(res.changes);
    for (const { action, id, order } of res.data.decisions) {
      if (action === "ask") emit("npc-request", { id, name: order.n, emoji: order.e, itemKey: order.crop, quantity: order.q });
    }
    if (res.data.persist) persist();
  }

  // What the neighbour is doing, for the screen. Reads only and draws nothing; null when switched off.
  function neighbour(id) {
    if (!npcEnabled) return null;
    const spec = NPC_CATALOG.find(s => s.id === id);
    const npc = getState().npcs?.[id];
    if (!spec || !npc) return null;
    return {
      name: spec.name,
      emoji: spec.emoji,
      order: getState().farmers.find(f => isNpcOrder(f, id)) ?? null,
      decision: decideNpc(getState(), getCatalogs(), spec, npc, now())
    };
  }

  // --- Offline return (KF-03C.2) ---
  // Saved here, before the page shows the summary.
  function processOffline() {
    const res = worldActions.processOfflineProgress(getState(), { nowMs: now() });
    if (!res.ok || !res.data.applied) return { applied: false, away: res.data ? res.data.away : 0 };
    apply(res.changes);
    persist("Çevrimdışı ilerleme kaydı");
    return { ...res.data, applied: true };
  }

  // --- Seeded randomness: entry guard and halt (KF-03D.3, plan §4.4) ---
  // Internal calls go straight to the functions above; only calls from outside are guarded.
  let halted = null; // { kind: "limit" | "fault" | "consent", stream?, rngReset?, snapshot?, recovered? }

  function halt(info) {
    halted = info;
    onRngHalt?.({ kind: info.kind, stream: info.stream ?? null });
  }

  // Layer 1 and 2: no action starts while a stream is within RNG_RESERVE of its limit, so none can
  // be left half done. Layer 3: should one run out anyway, stop and report; the page must not save
  // the half-done state, only the farm that was kept aside.
  function guarded(action) {
    if (!seeded) return action;
    const refused = () => ({ ok: false, code: "RNG_HALTED" });
    return function (...args) {
      if (halted) return refused();
      const stream = streamNearLimit(getState().rng);
      if (stream) {
        halt({ kind: "limit", stream });
        return refused();
      }
      snapshot = streamNearLimit(getState().rng, SNAPSHOT_MARGIN) ? saveState.serializeSaveState(getState()) : null;
      try {
        return action(...args);
      } catch (error) {
        if (!(error instanceof RngExhaustedError)) throw error;
        halt({ kind: "fault", stream: error.stream, snapshot });
        return refused();
      }
    };
  }

  const rngPorts = { seedWords, readNowMs: now };
  // A new history entry means the sequence was broken and restarted.
  function reportReseed() {
    const entry = getState().rng.history[0];
    if (entry) emit("rng-reseeded", { reason: entry.reason, epoch: entry.epoch });
  }
  // These three are the controls of the guard itself and are not wrapped by it.
  function rngHalted() {
    if (!halted) return null;
    return { kind: halted.kind, stream: halted.stream ?? null, ...(halted.snapshot && { recoverable: true }) };
  }

  // After a fault: the farm that was kept aside, on a new sequence, as save text. The running state is
  // not touched, and the same text is returned until the halt is cleared. Null without a kept farm.
  function recoverRng() {
    if (halted?.kind !== "fault" || !halted.snapshot) return null;
    if (!halted.recovered) {
      const farm = JSON.parse(halted.snapshot);
      reseedExhausted(farm, rngPorts);
      halted.recovered = saveState.serializeSaveState(farm);
    }
    return halted.recovered;
  }

  // The farm kept aside by a recoverable fault, unchanged: the text from before the stuck action. Null
  // otherwise.
  function keptFarm() {
    return (halted?.kind === "fault" && halted.snapshot) || null;
  }

  // For a state that was just loaded, imported or reset. Call before anything draws or saves.
  function prepareRng({ rngReset, fromSave } = {}) {
    if (!seeded) return;
    halted = null;
    if (getState().rng) return;
    const waiting = prepareRngState(getState(), { rngReset, fromSave, ...rngPorts });
    if (waiting) halt({ kind: "consent", rngReset: waiting });
    else reportReseed();
  }

  // The player's consent. A second call, or a call after a fault, does nothing.
  function reseedRng() {
    if (!halted || halted.kind === "fault") return false;
    if (halted.kind === "consent") startSequenceAfterReset(getState(), halted.rngReset, rngPorts);
    else reseedExhausted(getState(), rngPorts);
    halted = null;
    reportReseed();
    return true;
  }

  const entries = {
    processOffline,
    tick, spawnBulkOrder, spawnFarmerOrder,
    toggleSteward, updateSteward,
    rollHot,
    apply, grantXp, evolve, checkAchievements, ensureQuests, advanceQuests, harvest,
    sellToFarmer, sellCrop, sellProduct, craft, animal, claimDaily,
    interactPlot, interactGreenhouse, harvestAll, plantAll, waterAll, buyGreenhouse, buyUpgrade, prestige
  };
  return {
    ...Object.fromEntries(Object.entries(entries).map(([name, action]) => [name, guarded(action)])),
    neighbour, rngHalted, prepareRng, reseedRng, recoverRng, keptFarm
  };
}
