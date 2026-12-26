// Küçük Çiftlik — Applies the change sets returned by the core actions to the live game (KF-03C.3)
// Mutates `state` and the catalog objects in place; the caller owns both. Zero DOM, window,
// localStorage, Web Audio, Date.now(), Math.random() or timers.

function addGeneratedProduct(state, catalogs, crop, buildEntry) {
  const entry = buildEntry(crop);
  catalogs.products[entry.prodKey] = entry.prodEntry;
  if (!catalogs.recipes.some(r => r.k === entry.prodKey)) catalogs.recipes.push(entry.recipe);
  state.prod[entry.prodKey] = state.prod[entry.prodKey] || 0;
}

// `catalogs`: { crops, products, recipes, validAchIds, validTrackKeys }
// `deps`: { buildGeneratedCatalogEntry, onCatalogGrowth }
export function applyActionChanges(state, catalogs, ch, deps) {
  if (!ch) return;
  if (Array.isArray(ch.appendGen)) {
    ch.appendGen.forEach(c => {
      state.gen.push(c);
      catalogs.crops[c.k] = c;
      addGeneratedProduct(state, catalogs, c, deps.buildGeneratedCatalogEntry);
    });
    deps.onCatalogGrowth();
  }
  if (ch.coins !== undefined) state.coins = ch.coins;
  if (ch.xp !== undefined) state.xp = ch.xp;
  if (ch.set !== undefined) state.set = ch.set;
  if (Array.isArray(ch.plots)) state.plots = ch.plots;
  if (Array.isArray(ch.farmers)) state.farmers = ch.farmers;
  if (ch.clearCrow) state.crow = null;
  if (ch.clearEv) state.ev = null;
  if (ch.daily) Object.assign(state.daily, ch.daily);
  if (ch.plot) Object.assign(state.plots[ch.plot.index], ch.plot.patch);
  if (ch.ghOwn !== undefined) state.gh.own = ch.ghOwn;
  if (ch.ghPlot) Object.assign(state.gh.plots[ch.ghPlot.index], ch.ghPlot.patch);
  if (ch.animal) Object.assign(state[ch.animal.key], ch.animal.patch);
  if (ch.prod) state.prod[ch.prod.key] = ch.prod.value;
  if (ch.upgrade) state.up[ch.upgrade.key] = ch.upgrade.level;
  if (ch.invUpdates) {
    Object.keys(ch.invUpdates).forEach(k => {
      if (Object.prototype.hasOwnProperty.call(catalogs.crops, k)) state.inv[k] = ch.invUpdates[k];
    });
  }
  if (ch.prodUpdates) {
    Object.keys(ch.prodUpdates).forEach(k => {
      if (Object.prototype.hasOwnProperty.call(catalogs.products, k)) state.prod[k] = ch.prodUpdates[k];
    });
  }
  if (ch.stats) {
    if (ch.stats.harvested !== undefined) state.stats.harvested = ch.stats.harvested;
    if (ch.stats.earned !== undefined) state.stats.earned = ch.stats.earned;
    if (ch.stats.deals !== undefined) state.stats.deals = ch.stats.deals;
    if (ch.stats.crafted !== undefined) state.stats.crafted = ch.stats.crafted;
    if (ch.stats.maxSale !== undefined) state.stats.maxSale = ch.stats.maxSale;
    if (ch.stats.crows !== undefined) state.stats.crows = ch.stats.crows;
  }
  if (Number.isInteger(ch.removeFarmerIndex) && ch.removeFarmerIndex >= 0 && ch.removeFarmerIndex < state.farmers.length) {
    state.farmers.splice(ch.removeFarmerIndex, 1);
  }
  if (Array.isArray(ch.appendQuests)) {
    ch.appendQuests.forEach(q => state.quests.push(q));
  }
  if (ch.questPatch && state.quests[ch.questPatch.index]) {
    Object.assign(state.quests[ch.questPatch.index], ch.questPatch.patch);
  }
  if (ch.replaceQuest && state.quests[ch.replaceQuest.index]) {
    state.quests[ch.replaceQuest.index] = ch.replaceQuest.quest;
  }
  if (ch.achUpdates) {
    Object.keys(ch.achUpdates).forEach(k => {
      if (catalogs.validAchIds.has(k)) state.ach[k] = ch.achUpdates[k];
    });
  }
  if (ch.achTierUpdates) {
    Object.keys(ch.achTierUpdates).forEach(k => {
      if (catalogs.validTrackKeys.has(k)) state.achTier[k] = ch.achTierUpdates[k];
    });
  }
  if (Array.isArray(ch.hot)) state.hot = ch.hot;
  if (ch.season !== undefined) state.season = ch.season;
  if (ch.seasonUntil !== undefined) state.seasonUntil = ch.seasonUntil;
  if (ch.animalUpdates) {
    Object.keys(ch.animalUpdates).forEach(k => {
      if (k === "hen" || k === "cow" || k === "bee") Object.assign(state[k], ch.animalUpdates[k]);
    });
  }
  if (Array.isArray(ch.plotPatches)) {
    ch.plotPatches.forEach(pp => { if (state.plots[pp.index]) Object.assign(state.plots[pp.index], pp.patch); });
  }
  if (ch.nextEv !== undefined) state.nextEv = ch.nextEv;
  if (ch.ev !== undefined) state.ev = ch.ev;
  if (ch.crow !== undefined) state.crow = ch.crow;
  if (ch.lastPass !== undefined) state.lastPass = ch.lastPass;
  if (ch.lastSeen !== undefined) state.lastSeen = ch.lastSeen;
  if (ch.lastAuto !== undefined) state.lastAuto = ch.lastAuto;
  if (Array.isArray(ch.ghPlotPatches)) {
    ch.ghPlotPatches.forEach(pp => { if (state.gh.plots[pp.index]) Object.assign(state.gh.plots[pp.index], pp.patch); });
  }
  if (ch.appendFarmer) state.farmers.push(ch.appendFarmer);
  if (ch.nextBulk !== undefined) state.nextBulk = ch.nextBulk;
  if (ch.next !== undefined) state.next = ch.next;
  if (ch.steward) state.steward = { ...ch.steward };
  if (ch.npcs) state.npcs = ch.npcs;
}
