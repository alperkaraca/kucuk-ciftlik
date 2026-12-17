// Küçük Çiftlik — Injectable Storage Adapter (KF-02C.3)
// Isolates all persistence side effects (getItem / setItem / removeItem) behind an injected provider.

export const DEFAULT_STORAGE_KEY = "ciftlik-v1";
export const CORRUPT_STORAGE_ERROR = "Kayıtlı veri okunamadı veya bozuk.";
export const BLOCKED_STORAGE_ERROR = "Mevcut bozuk kayıt korunuyor.";

function resolveProvider(storageProvider) {
  const target = typeof storageProvider === "function" ? storageProvider() : storageProvider;
  if (!target) {
    const err = new Error("Storage provider is unavailable.");
    err.name = "StorageUnavailableError";
    throw err;
  }
  return target;
}

export function createStorageAdapter(storageProvider, key = DEFAULT_STORAGE_KEY) {
  function readRaw() {
    try {
      const store = resolveProvider(storageProvider);
      const value = store.getItem(key);
      if (value === null) {
        return { ok: true, found: false, value: null };
      }
      return { ok: true, found: true, value };
    } catch (error) {
      return { ok: false, found: false, value: null, error };
    }
  }

  function writeRaw(serialized) {
    try {
      const store = resolveProvider(storageProvider);
      store.setItem(key, String(serialized));
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  }

  function removeRaw() {
    try {
      const store = resolveProvider(storageProvider);
      store.removeItem(key);
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  }

  function writeSave(getSerialized, opts = {}) {
    const force = Boolean(opts.force);
    if (opts.storageBlocked && !force) {
      return {
        ok: false,
        blocked: true,
        error: new Error(opts.storageLoadError || BLOCKED_STORAGE_ERROR)
      };
    }
    try {
      // Match localStorage.setItem(KEY, JSON.stringify(S)): resolve the
      // provider and method before serializing, and preserve its receiver.
      const store = resolveProvider(storageProvider);
      const setItem = store.setItem;
      const payload = typeof getSerialized === "function" ? getSerialized() : getSerialized;
      Reflect.apply(setItem, store, [key, String(payload)]);
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  }

  return Object.freeze({
    key,
    readRaw,
    writeRaw,
    removeRaw,
    writeSave
  });
}

export function loadInitialPersistedState(adapter, saveStateApi, catalogs, params) {
  let state = saveStateApi.createDefaultState(catalogs, params);
  let storageBlocked = false;
  let storageLoadError = null;
  let migratedFrom = null;
  let loadedFromStorage = false;

  const readRes = adapter.readRaw();
  if (!readRes.ok) {
    storageBlocked = true;
    storageLoadError = CORRUPT_STORAGE_ERROR;
    state = saveStateApi.createDefaultState(catalogs, params);
    return {
      state,
      genList: [],
      storageBlocked,
      storageLoadError,
      migratedFrom,
      loadedFromStorage,
      readError: readRes.error
    };
  }

  if (readRes.found) {
    try {
      const parsed = JSON.parse(readRes.value);
      const res = saveStateApi.validateAndMigrateSave(parsed, catalogs, params);
      if (res.ok) {
        state = res.state;
        migratedFrom = res.migratedFrom;
        loadedFromStorage = true;
        return {
          state,
          genList: state.gen,
          storageBlocked,
          storageLoadError,
          migratedFrom,
          loadedFromStorage,
          readError: null
        };
      }
      storageBlocked = true;
      storageLoadError = res.error;
      state = saveStateApi.createDefaultState(catalogs, params);
      return {
        state,
        genList: [],
        storageBlocked,
        storageLoadError,
        migratedFrom,
        loadedFromStorage,
        readError: null
      };
    } catch (parseError) {
      storageBlocked = true;
      storageLoadError = CORRUPT_STORAGE_ERROR;
      state = saveStateApi.createDefaultState(catalogs, params);
      return {
        state,
        genList: [],
        storageBlocked,
        storageLoadError,
        migratedFrom,
        loadedFromStorage,
        readError: parseError
      };
    }
  }

  return {
    state,
    genList: [],
    storageBlocked,
    storageLoadError,
    migratedFrom,
    loadedFromStorage,
    readError: null
  };
}
