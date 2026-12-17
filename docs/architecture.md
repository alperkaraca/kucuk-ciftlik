# Küçük Çiftlik — Architecture (KF-02C.3 Persistence, Save State, Migration & Catalog Management)

## 1. Current Architecture (KF-02C.2-R1 Closed → KF-02C.3-R1 Candidate)

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages across 8 native ES modules plus `index.html` and `_headers`. No build step, bundler, framework, or npm runtime dependency is required.

### Module Dependency Diagram

```text
+-------------------------------------------------------------------------------------------+
|  Browser Runtime / Presentation & Orchestration Shell: index.html                         |
|  - Classic <script>: window.__KF_INIT_APP__(rules, actions, econ, prog, world, sched,     |
|                                             saveState, storageAdapter)                    |
|    * DOM rendering, Turkish UI/alerts, SFX/BGM, popups, confetti, 300ms game loop         |
|    * Thin adapter: applyActionChanges(changes), rebuildCatalogs(), reportPersistenceError |
|    * Single-boot & single-interval guard                                                  |
|  - Native <script type="module">: imports all 8 production ES modules                     |
+-------------------------------------------------------------------------------------------+
         |                                                         |
         | uses injectable storage adapter                         | delegates pure domain logic
         v                                                         v
+-----------------------------------+   +---------------------------------------------------+
| src/adapters/storage-adapter.mjs  |   | Pure Core Layer: src/core/                        |
| (KF-02C.3)                        |   | - rules.mjs               (KF-02A, unchanged)     |
| - createStorageAdapter(provider)  |   | - actions.mjs             (KF-02B.1, unchanged)   |
| - readRaw / writeRaw / removeRaw  |   | - economy-actions.mjs     (KF-02B.2a, unchanged)  |
| - writeSave (blocked/force guard) |   | - progression-actions.mjs (KF-02B.2b, unchanged)  |
| - loadInitialPersistedState       |   | - world-actions.mjs       (KF-02C.1, unchanged)   |
+-----------------------------------+   | - scheduler-actions.mjs   (KF-02C.2, unchanged)   |
                                        | - save-state.mjs          (KF-02C.3, new)         |
                                        +---------------------------------------------------+
```

---

## 2. Persistence & Catalog Boundary (`src/core/save-state.mjs` & `src/adapters/storage-adapter.mjs`)

### Pure Save-State Module (`src/core/save-state.mjs`)
- **Zero Side Effects:** No DOM, `window`, `localStorage`, Web Audio, timers, `Date.now()`, or `Math.random()`. All timestamps are injected via `nowMs` or lazy `getNowMs` (preserving exact baseline clock-read timing—zero reads on early validation rejections).
- **Non-Duplicated Base Catalogs:** `freezeBaseCatalogs({ crops, products, recipes })` freezes `BASE_CROPS`, `BASE_PROD`, and `BASE_RECIPES` directly from the single canonical definitions without duplicating catalog literals.
- **Exported Functions:**
  1. `freezeBaseCatalogs(rawCatalogs)` — Produces deeply frozen base crop, product, and recipe snapshots.
  2. `buildToolList(crops)` — Produces `[...Object.keys(crops), "water"]`.
  3. `buildGeneratedCatalogEntry(cropDef)` — Purely constructs generated crop, artisan product, and recipe entries without mutating inputs.
  4. `buildCatalogs(baseCatalogs, genList)` — Reconstructs `{ crops, products, recipes, toolList }` cleanly from frozen base snapshots + `genList`, preserving sparse/non-sequential `gen`/`art` IDs without renumbering and preventing cross-save catalog contamination.
  5. `createDefaultState(catalogs, params)` — Produces a fresh `schemaVersion: 2` state with exact key ordering and independent object/array instances.
  6. `validateAndMigrateSave(raw, catalogs, params)` — Validates and migrates legacy unversioned/`schemaVersion: 1` and `schemaVersion: 2` saves on isolated temporary objects without touching live state or catalogs, preserving all baseline error messages and error priority order.
  7. `serializeSaveState(state)` / `encodeBase64Utf8(str)` / `decodeBase64Utf8(b64)` / `encodeSaveCode(state)` / `decodeSaveCode(rawInput)` / `parseAndValidateSaveCode(rawInput, catalogs, params)` — UTF-8-safe JSON and Base64 round-trip encoding/decoding preserving Turkish characters and Unicode emojis.
  8. Validation predicates: `isPlainObject`, `hasUnsafeKeys`, `isSafeString`, `isFiniteNonNeg`, `isFiniteInt`.

### Injectable Storage Adapter (`src/adapters/storage-adapter.mjs`)
- **`createStorageAdapter(storageProvider, key = "ciftlik-v1")`:** Accepts either a storage object or a lazy getter `() => localStorage` so even browser access exceptions (`SecurityError`) are captured safely. Exposes `readRaw`, `writeRaw`, `removeRaw`, and `writeSave`.
- **`loadInitialPersistedState(adapter, saveStateApi, catalogs, params)`:** Encapsulates the exact boot load sequence: default state creation, raw read, JSON parse, `validateAndMigrateSave`, and corrupt-storage protection (`storageBlocked = true`, preserving raw unreadable data untouched).
- **Save Semantics Preserved:** `save()` updates `S.schemaVersion = 2` and `S.lastSeen = Date.now()` before delegating to `storage.writeSave()`, matching baseline behavior even on blocked or failing writes, while UI error reporting and 3,000 ms throttling remain in `index.html`.

### Independent R1 Compatibility Review
- Preserve legacy UTF-8 decoding exactly: a BOM inside Base64-decoded JSON is **not** stripped; raw JSON still uses the original trim behavior. Malformed UTF-8 and Base64 remain rejected. Serialization sets schema v2 without mutating input or changing existing key position.
- Storage adapter resolves only the requested operation. For saves, provider and method lookup precede serialization; a blocked save touches neither. All failure paths preserve their existing UI/state contracts.
- Exported validation memberships expose read-only `has()` methods backed by private sets. Freezing a Set alone did not prevent `add/delete/clear`.
- The differential harness uses browser-compatible Base64 and executes the verified baseline HTML and candidate HTML with byte-identical prior core modules. It records boot operations, exact serialized data, clock reads, RNG draws, operation order and error/UI outcomes in fixed and advancing-clock runs.
- R1 independent Node verification: 83 unit/regression tests, 118 persistence comparisons (59 scenarios at 0 ms and 5 ms advancement per clock read), and 24 syntax/source-integrity targets passed; prior progression (356), world (63), and scheduler (108 + 164) comparisons also passed. Real macOS Chrome, GitHub Actions and production delivery remain pending.

---

## 3. Save Format (`ciftlik-v1`, Schema v2 — Unchanged)

- Storage key remains `ciftlik-v1`; schema version remains `2`.
- Legacy unversioned v1, explicit v1, and v2 saves remain fully compatible.
- Boot sequence preserves `loadInitialPersistedState` → `rebuildCatalogs` → UI setup (`persist = false`) → `processOffline()` (unless `storageBlocked`) → `tick()` → `render()` → single `300ms` interval.

---

## 4. Security Audit Notes & Remaining Technical Debt

### Existing Validation Observations (Preserved Without Silent Policy Changes)
- `hasUnsafeKeys()` caps recursion at depth 12 (legitimate saves reach depth 4 and unknown fields are discarded during state reconstruction).
- `raw.plots[i]` does not cross-validate `open: false` against `crop !== null` or enforce a contiguous open-plot prefix on import.
- `raw.farmers[i]` accepts past `until` timestamps (pruned on the next `tick()`).
- `raw.gen[i].need` validates against previously defined generated items sequentially (forward references are rejected).

### Scheduled Next Stages
- **UI & Visual UX Revision:** Separate dedicated stage once simulation-core extraction (KF-02) is independently accepted and closed.
- **KF-03:** Deterministic world simulation, seeded PRNG, and separation of cosmetic RNG (`confetti()`) from gameplay RNG.
- **KF-10 / KF-11:** Isolated **SADE Farm Adapter** and **SADE Farm Lab**; SocraTest and SADE Core remain strictly untouched.
