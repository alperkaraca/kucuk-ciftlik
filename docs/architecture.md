# Küçük Çiftlik — Architecture (KF-01 Baseline & Modular Target)

## 1. Current Architecture (v1.4 + KF-01 Foundation Hardening)

Küçük Çiftlik is a zero-dependency, single-file browser application (`index.html`) deployed as a static asset behind Cloudflare Pages/Workers with cache-control and security headers in `_headers`.

### Runtime Layers inside `index.html`
1. **Static Catalogs & Immutable Snapshots**
   - Base definitions: `CROPS` (11 base crops), `PROD` (12 base animal/artisan products), `RECIPES` (9 base recipes), `SEASONS` (4 seasons, 180s cycle), `SETS` (6 prestige land themes), `UP` (13 upgrades), `ACHS` (8 fixed achievements), `DYN_TRACKS` (6 infinite-tier tracks), and procedural pools (`GP`, `GB`, `ARTISAN`, `FARMERS`).
   - KF-01 adds frozen base snapshots (`BASE_CROPS`, `BASE_PROD`, `BASE_RECIPES`) and `rebuildCatalogs(genList)` so mutable runtime catalogs can always be reconstructed cleanly on boot, import, or reset.
2. **State & Persistence Layer**
   - Live state lives in global `S`, persisted as JSON under `localStorage["ciftlik-v1"]`.
   - Export/import encodes JSON via UTF-8-safe Base64 (also accepting raw JSON on import).
   - KF-01 introduces `SAVE_SCHEMA_VERSION = 2` with non-mutating `validateAndMigrateSave(raw)`, backward compatibility for legacy `ciftlik-v1` saves (version `undefined` or `1`), corrupt-boot protection (`storageBlocked`), and transparent persistence error reporting (`reportPersistenceError()`).
3. **Simulation Loop & Economy**
   - Driven by `setInterval(() => { tick(); render(); }, 300)` using `Date.now()` and `Math.random()`.
   - Handles crop maturity (`pct`), watering acceleration, greenhouse bonuses, 4-season price/growth modifiers, hot-market boosts (`S.hot`), random world events (rain, fair, golden butterfly, mole, crow), animal production (hen/cow/bee), passive cooperative income (`S.up.fund`), auto-harvester (`S.up.auto`), farmer/bulk orders, quests, achievements, daily streak rewards, procedural evolution (`evolve(l)` at level 10+), and prestige land transitions (`landClick`).
   - Offline catch-up (`processOffline`) now runs before any boot-time `save()`, clamps negative clock deltas, respects the 8,640-tick (24h) passive cap and `animalCap()`, and persists `lastSeen`/`lastPass`/animal timestamps immediately to prevent reload duplication.
4. **Audio & Presentation Layer**
   - Web Audio API procedural sound effects (`sfx`) and pastoral BGM (`bgmTick`).
   - Signature-cached DOM rendering (`cellSig`, `ghSig`, `sig`, `recSig`, `qSig`, `shSig`, `landSig`, `evoSig`, `stSig`, `achSig`, `henSig`, `cowSig`, `beeSig`) to avoid unnecessary DOM thrashing.
   - All dynamic strings interpolated into `innerHTML` are escaped via `escHtml()`.
5. **Non-Invasive Testability Seam (`window.__KF__`)**
   - Exposes read/action handles for deterministic VM characterization tests and headless browser smoke verification without altering gameplay or visual behavior.

---

## 2. Save Format (`ciftlik-v1` Storage Key, Schema v1 → v2)

| Field / Area | Schema v1 (Legacy v1.4) | Schema v2 (KF-01) | Migration / Validation Rule |
|---|---|---|---|
| `schemaVersion` | Omitted (`undefined`) | `2` (integer) | `undefined` or `1` migrates cleanly to `2`; unknown versions rejected. |
| `plots` | Array of plot objects | Exact length `16 + 4 * Math.min(set, 5)` | Every plot validated for booleans (`open`, `wet`), known `crop` reference or `null`, finite non-negative `at`/`dur`. |
| `gen` | Procedural crop/recipe list | Validated array (max 5,000) | Strict key format (`gen\d+`, `art\d+`), unique keys, safe strings, positive finite economics, valid ingredient refs. |
| `inv`, `prod`, `up`, `stats` | Numeric maps | Validated against active catalogs / `UP[k].max` | Rejects unknown keys, negative, `NaN`, `Infinity`, or out-of-range upgrade levels. |
| `farmers`, `quests`, `hot`, `ev`, `crow` | Dynamic runtime entities | Validated references & safe strings | Rejects HTML/XSS payloads, prototype-pollution keys (`__proto__`, `constructor`, `prototype`), and dangling crop/product IDs. |
| Corrupt `localStorage` on boot | Silently overwritten by default state | `storageBlocked = true` | Preserves raw storage value untouched until user explicitly imports a valid save or performs a full reset. |

---

## 3. Known Limitations & Technical Debt

- **Monolithic Single File:** Simulation rules, economy formulas, catalog definitions, DOM rendering, and Web Audio remain coupled inside `index.html`.
- **Direct Clock & PRNG Calls:** Core functions still read `Date.now()` and `Math.random()` directly rather than receiving injected `clock` and `rng` services (tests currently virtualize them via VM sandbox).
- **Real-Time Wall-Clock Coupling:** Crop growth, seasons, and farmer expiries are stored as absolute epoch timestamps, making deterministic replay and headless multi-agent simulation stepping harder until decoupled into simulation ticks.
- **No Content-Security-Policy Header Yet:** `_headers` sets `X-Content-Type-Options` and `Referrer-Policy`, while inline `<script>`/`<style>` currently prevent a strict script-nonce CSP without build extraction.

---

## 4. Target Modular Simulation & Isolated SADE Farm Adapter

The long-term vision is **Cozy Farming × Business Tycoon × Living World × Multi-Agent AI Simulation**.

```text
+-------------------------------------------------------------------+
|  Presentation Shell (Turkish Cozy UI, SVG Backdrop, Web Audio)    |
+-------------------------------------------------------------------+
                                 |
                    Commands / View Snapshots
                                 v
+-------------------------------------------------------------------+
|  Simulation Core (Pure JS, Injected Clock & Seeded PRNG)          |
|  - World State & Tick Engine    - Catalog Registry (Base + Gen)   |
|  - Economy & Market Pricing     - Persistence & Schema Migrator   |
+-------------------------------------------------------------------+
                                 |
                     Domain Events / Action API
                                 v
+-------------------------------------------------------------------+
|  Isolated SADE Farm Adapter (Future Sprint — Out of Scope KF-01)   |
|  - Observation Encoder (Farm State -> SADE Observation Schema)    |
|  - Action Translator (SADE Agent Intent -> Validated Farm Action) |
|  - Strict Isolation: Never mutates SocraTest or SADE Core         |
+-------------------------------------------------------------------+
```

### Architectural Boundaries
1. **Simulation Core** must have zero DOM or `localStorage` dependencies so it runs identically in browsers, Node.js tests, and multi-agent headless evaluations.
2. **SADE Farm Adapter** will live as a dedicated, versioned boundary module in a future sprint. It consumes read-only world snapshots and emits validated game commands—keeping **SocraTest** and **SADE Core** strictly untouched and decoupled.
