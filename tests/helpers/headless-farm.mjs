// KF-03D.4: a farm played without a page, the way the page runs it: the same load, the same boot
// order, the real `createGameFlow` and the real catalogs. Without `random` it runs on the saved
// streams (production mode); with it, in compatibility mode. Test and measurement code only.
// core-headless-equivalence.test.mjs holds it to the real page, step by step.
import * as gameFlow from "../../src/core/game-flow.mjs";
import * as saveState from "../../src/core/save-state.mjs";
import * as progressionActions from "../../src/core/progression-actions.mjs";
import { MODULES, clone, loadBase } from "./core-driver.mjs";

/** What the page builds from index.html once; read from a booted page by loadBase(). */
function persistCatalogs() {
  const { catalogs, constants, validAchIds, validTrackKeys } = loadBase();
  return {
    baseCrops: catalogs.crops, baseProd: catalogs.products, baseRecipes: catalogs.recipes,
    upgrades: catalogs.upgrades,
    validAchIds: new Set(validAchIds), validTrackKeys: new Set(validTrackKeys),
    plotCount: saveState.DEFAULT_PLOT_COUNT, startOpen: saveState.DEFAULT_START_OPEN,
    seasonDurationMs: constants.SEASON_DUR
  };
}

/**
 * Opens a farm from a parsed save, or a new one. `clock.ms` is the current time. `disk` is what
 * the page would have written to storage, or null if it has not saved yet.
 */
export function openHeadlessFarm({ raw = null, clock, seedWords, random, emit = () => {}, npcEnabled = false }) {
  const persisted = persistCatalogs();
  const params = { getNowMs: () => clock.ms };
  let state, rngReset;
  if (raw === null) state = saveState.createDefaultState(persisted, params);
  else {
    const res = saveState.validateAndMigrateSave(clone(raw), persisted, params);
    if (!res.ok) throw new Error(`save refused: ${res.error}`);
    ({ state, rngReset } = res);
  }
  const built = saveState.buildCatalogs(persisted, state.gen);
  const { toolList, ...grown } = built;
  const catalogs = {
    ...clone(loadBase().catalogs), ...grown,
    validAchIds: persisted.validAchIds, validTrackKeys: persisted.validTrackKeys,
    seasonDurationMs: persisted.seasonDurationMs
  };

  const farm = { state, catalogs, disk: null, halts: [] };
  // The two fields the page's save() sets, then the write.
  farm.save = () => {
    state.schemaVersion = saveState.SAVE_SCHEMA_VERSION;
    state.lastSeen = clock.ms;
    farm.disk = saveState.serializeSaveState(state);
  };
  farm.flow = gameFlow.createGameFlow(MODULES, {
    getState: () => state,
    getCatalogs: () => ({ ...catalogs }),
    onCatalogGrowth: () => {},
    now: () => clock.ms,
    random: random ?? gameFlow.createStreamPorts(() => state.rng),
    seedWords: () => [...seedWords],
    onRngHalt: info => farm.halts.push(info),
    emit,
    npcEnabled,
    commit: farm.save,
    persist: farm.save
  });

  // The land button is enabled only with every plot open and the price covered; the core action
  // alone would also allow the move with locked plots, so a headless player must ask here.
  farm.buyLand = () => { if (progressionActions.getPrestigeStatus(state).canPrestige) farm.flow.prestige(); };

  // The page's boot order (index.html, "Init"). prepareRng is absent before KF-03D.3.
  farm.flow.prepareRng?.({ rngReset, fromSave: raw !== null });
  if (!state.hot || !state.hot.length) farm.flow.rollHot();
  farm.flow.processOffline();
  farm.flow.tick();
  return farm;
}
