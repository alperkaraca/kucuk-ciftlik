// Küçük Çiftlik — Injectable Storage Adapter (KF-02C.3)
// Isolates all persistence side effects (getItem / setItem / removeItem) behind an injected provider.

export const DEFAULT_STORAGE_KEY = "ciftlik-v1";
export const CORRUPT_STORAGE_ERROR = "Kayıtlı veri okunamadı veya bozuk.";
export const BLOCKED_STORAGE_ERROR = "Mevcut bozuk kayıt korunuyor.";
// The farm lives in FARM_STORAGE_KEY. Older releases keep writing DEFAULT_STORAGE_KEY, so this one
// only reads that key: an old tab left open can never overwrite the farm.
export const FARM_STORAGE_KEY = "ciftlik-v2";
export const FARM_BACKUP_KEY = "ciftlik-v2-onceki";
const FARM_LAYOUT = 2;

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

/** Tells two saves apart (FNV-1a and length). Not a checksum against tampering. */
export function textDigest(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

/** The ciftlik-v2 record, or null when this release cannot read it. */
export function parseEnvelope(raw) {
  try {
    const value = JSON.parse(raw);
    return value && value.kfStore === FARM_LAYOUT && typeof value.save === "string" &&
      (value.legacy === null || typeof value.legacy === "string") ? value : null;
  } catch {
    return null;
  }
}

// The farm on disk: one record, `{ kfStore, legacy, save }`, always replaced in a single setItem.
// `save` is the game's own save text; `legacy` is the digest of the older release's save this farm
// already knows about. Same write fence as createStorageAdapter, and no way to remove anything.
export function createFarmStore(storageProvider) {
  let seen;
  let legacy = null;
  // The record on disk is not one this release can read: keep a copy before replacing it.
  let unreadable = false;

  const disk = () => resolveProvider(storageProvider);
  const changed = store => seen !== undefined && typeof store.getItem === "function" && store.getItem(FARM_STORAGE_KEY) !== seen;
  const conflict = () => ({ ok: false, blocked: true, conflict: true });
  const legacyText = () => disk().getItem(DEFAULT_STORAGE_KEY);

  // A farm that was never read (the read threw) is read before anything replaces it. null means there
  // is none; a read that throws again stops the write. A record found this late was never loaded
  // here: it is copied aside before it is replaced, and the fence compares against it from now on.
  function look(store) {
    if (seen !== undefined) return;
    const value = store.getItem(FARM_STORAGE_KEY);
    seen = value;
    if (value === null) return;
    unreadable = true;
    legacy = parseEnvelope(value)?.legacy ?? legacy;
  }

  // The backup slot when it already holds more than one plain record: a farm (`save`), a list of
  // records set aside (`aside`), or both.
  function holder(slot) {
    try {
      const value = JSON.parse(slot);
      return value?.kfStore === FARM_LAYOUT && (typeof value.save === "string" || Array.isArray(value.aside)) ? value : null;
    } catch {
      return null;
    }
  }

  // Sets a record aside before it is replaced, in one write: two keys are never assumed to change
  // together. Whatever the slot holds stays in it, so a replacement that then fails costs nothing,
  // and no later write is needed to keep any of it.
  function keep(store, setItem, raw) {
    const slot = store.getItem(FARM_BACKUP_KEY);
    if (slot === raw) return;
    let next = raw;
    if (slot !== null) {
      const held = holder(slot) ?? { kfStore: FARM_LAYOUT, legacy: null, aside: [slot] };
      const aside = held.aside ?? [];
      if (aside.includes(raw)) return;
      next = JSON.stringify({ ...held, aside: [...aside, raw] });
    }
    Reflect.apply(setItem, store, [FARM_BACKUP_KEY, next]);
  }

  function put(store, setItem, save, digest) {
    if (changed(store)) return conflict();
    // "" is a record too; only null means there is none.
    if (unreadable && seen !== null) keep(store, setItem, seen);
    const text = JSON.stringify({ kfStore: FARM_LAYOUT, legacy: digest, save });
    Reflect.apply(setItem, store, [FARM_STORAGE_KEY, text]);
    seen = text;
    legacy = digest;
    unreadable = false;
    return { ok: true };
  }

  function write(getSave, digest = () => legacy) {
    try {
      const store = disk();
      const setItem = store.setItem;
      const save = String(typeof getSave === "function" ? getSave() : getSave);
      look(store);
      return put(store, setItem, save, digest());
    } catch (error) {
      return { ok: false, error };
    }
  }

  // Never falls back to the older key once ciftlik-v2 exists, readable or not.
  function readRaw() {
    try {
      const value = disk().getItem(FARM_STORAGE_KEY);
      if (seen === undefined) seen = value;
      if (value !== null) {
        const record = parseEnvelope(value);
        if (!record) {
          unreadable = true;
          return { ok: false, found: true, value: null, error: new Error("unreadable farm record") };
        }
        legacy = record.legacy;
        return { ok: true, found: true, value: record.save };
      }
      const old = legacyText();
      if (old === null) return { ok: true, found: false, value: null };
      legacy = textDigest(old);
      return { ok: true, found: true, value: old };
    } catch (error) {
      return { ok: false, found: false, value: null, error };
    }
  }

  return Object.freeze({
    key: FARM_STORAGE_KEY,
    readRaw,
    /** The loader could not read the save inside the record. */
    keepUnreadable() { unreadable = true; },
    /** Moves a loaded older save across as it is. A failure is reported by the first game save. */
    adopt(save) { if (seen === null) write(save); },
    writeSave(getSave, opts = {}) {
      if (opts.storageBlocked && !opts.force) {
        return { ok: false, blocked: true, error: new Error(opts.storageLoadError || BLOCKED_STORAGE_ERROR) };
      }
      // `legacy` notes an older save the player has decided against; only if this write succeeds.
      return write(getSave, opts.legacy ? () => opts.legacy : undefined);
    },
    /** The older release's save, if it changed since this farm last took note of it. */
    legacyChange() {
      try {
        const text = legacyText();
        if (text === null) return null;
        const digest = textDigest(text);
        return digest === legacy ? null : { text, digest };
      } catch {
        return null;
      }
    },
    /** Replaces the farm with `save`, and only after the record on disk has been copied aside. */
    restore(save, digest) {
      try {
        const store = disk();
        const setItem = store.setItem;
        look(store);
        if (changed(store)) return conflict();
        const replaced = seen;
        // Only a farm that was loaded takes the slot over; anything else stays beside it.
        const loaded = !unreadable;
        if (replaced !== null) keep(store, setItem, replaced);
        const done = put(store, setItem, save, digest);
        if (done.ok && loaded && replaced !== null) {
          // The new farm is on disk. If this write fails, both records stay as keep() left them.
          try { Reflect.apply(setItem, store, [FARM_BACKUP_KEY, replaced]); } catch {}
        }
        return done;
      } catch (error) {
        return { ok: false, error };
      }
    },
    /** A new farm. The older save as it stands now counts as seen, so it is not offered again. */
    replaceSave(save) {
      return write(save, () => {
        const old = legacyText();
        return old === null ? legacy : textDigest(old);
      });
    },
    seenRaw: () => seen,
    isStale() {
      try { return changed(disk()); } catch { return false; }
    }
  });
}

// One writer per browser (KF-SAVE1). The holder gives up the lock only after onRelease has returned,
// so the next tab starts after the last write. The lock is never stolen: a holder that does not
// answer keeps it until it is closed. A suspended holder can miss a message, so a waiting tab asks
// again until it is let in or refused. A browser with Web Locks that refuses a request proves
// nothing, so that tab is not let in. Without Web Locks the page asks the player first; then only the
// write fence protects the save, which is not mutual exclusion.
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
  // the request itself failed.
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
    // "held" (this tab owns the farm), "busy", "error" (ownership unknown) or "unsupported".
    claim: () => supported
      ? hold({ ifAvailable: true }).then(held => held === null ? "error" : held ? "held" : "busy")
      : Promise.resolve("unsupported"),
    // Waits in line for the lock and asks the holder to stop. A call after a refusal asks again.
    // Resolves true only if the lock was granted.
    takeOver(refused) {
      onRefused = refused;
      if (!pending) {
        announced = undefined;
        pending = hold({}).then(async held => {
          quiet();
          if (held === true) await settled();
          pending = null;
          return held === true;
        });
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
  // Only a farm record that was read whole, or an older save that loads, is ever written over.
  const refuse = () => { adapter.keepUnreadable?.(); };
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
        adapter.adopt?.(readRes.value);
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
      refuse();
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
      refuse();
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
