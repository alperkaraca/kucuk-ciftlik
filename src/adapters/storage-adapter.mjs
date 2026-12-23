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
  // Write fence (KF-SAVE1): the text this adapter first read, or last wrote. A write or removal is
  // refused once the disk no longer holds it. undefined: never seen, nothing to compare. Reading and
  // writing are two steps, so two tabs writing at the same moment can both pass; the tab lock below
  // is what keeps that from happening.
  let seen;
  const changed = store => seen !== undefined && typeof store.getItem === "function" && store.getItem(key) !== seen;
  const conflict = () => ({ ok: false, blocked: true, conflict: true });

  function readRaw() {
    try {
      const store = resolveProvider(storageProvider);
      const value = store.getItem(key);
      if (seen === undefined) seen = value;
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
      const setItem = store.setItem;
      if (changed(store)) return conflict();
      const text = String(serialized);
      Reflect.apply(setItem, store, [key, text]);
      seen = text;
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  }

  function removeRaw() {
    try {
      const store = resolveProvider(storageProvider);
      const removeItem = store.removeItem;
      if (changed(store)) return conflict();
      Reflect.apply(removeItem, store, [key]);
      seen = null;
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
      if (changed(store)) return conflict();
      const text = String(payload);
      Reflect.apply(setItem, store, [key, text]);
      seen = text;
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
    writeSave,
    seenRaw: () => seen,
    isStale() {
      try { return changed(resolveProvider(storageProvider)); } catch { return false; }
    }
  });
}

// One writer per browser (KF-SAVE1). The holder gives up the lock only after onRelease has returned,
// so the next tab starts after the last write. The lock is never stolen: a holder that does not
// answer keeps it until it is closed. A suspended holder can miss a message, so a waiting tab asks
// again until it is let in or refused. Without Web Locks every tab is let through and only the write
// fence above protects the save.
export function createTabOwner({ locks, channel, readDisk, name = DEFAULT_STORAGE_KEY,
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 50,
  every = (ask, ms) => { const id = setInterval(ask, ms); return () => clearInterval(id); } } = {}) {
  const supported = Boolean(locks && typeof locks.request === "function");
  let release = null;
  let onRelease = null;
  let onRefused = null;
  let pending = null;
  let announced;
  let stopAsking = null;
  const quiet = () => { stopAsking?.(); stopAsking = null; };

  // Resolves true once this tab holds the lock (until release), false if it is taken, and null if
  // the browser refuses locks altogether.
  const hold = options => new Promise(resolve => {
    const granted = lock => {
      if (!lock) { resolve(false); return undefined; }
      return new Promise(done => {
        release = () => { release = null; done(); };
        resolve(true);
      });
    };
    // Called directly, so the request is in line before the holder is asked to stop.
    try { locks.request(name, options, granted).catch(() => resolve(null)); }
    catch { resolve(null); }
  });

  // The previous holder announces what it wrote; storage can reach this tab a moment later.
  async function settled() {
    for (let i = 0; i < attempts; i++) {
      try { if (announced !== undefined && readDisk() === announced) return; } catch { return; }
      await delay(20);
    }
  }

  if (channel) {
    channel.onmessage = ({ data }) => {
      if (data?.type === "release") {
        // A tab that holds the lock but has not started its game yet does not answer.
        if (!release || !onRelease) return;
        const result = onRelease();
        if (!result.ok) { channel.postMessage({ type: "refused" }); return; }
        channel.postMessage({ type: "released", raw: result.raw });
        release();
      } else if (data?.type === "released") {
        announced = data.raw;
      } else if (data?.type === "refused" && pending) {
        quiet();
        onRefused?.();
      }
    };
  }

  return Object.freeze({
    supported,
    claim: () => supported ? hold({ ifAvailable: true }).then(held => held !== false) : Promise.resolve(true),
    // Waits in line for the lock and asks the holder to stop. A call after a refusal asks again.
    takeOver(refused) {
      onRefused = refused;
      if (!pending) {
        announced = undefined;
        pending = hold({}).then(async () => { quiet(); await settled(); pending = null; });
      }
      if (channel) {
        const ask = () => channel.postMessage({ type: "release" });
        ask();
        quiet();
        stopAsking = every(ask, 1000);
      }
      return pending;
    },
    onRelease(handler) { onRelease = handler; },
    release() { release?.(); }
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
          readError: null,
          // Must be handled before the first save: the refused block is not in the state (G11).
          ...(res.rngReset && { rngReset: res.rngReset })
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
