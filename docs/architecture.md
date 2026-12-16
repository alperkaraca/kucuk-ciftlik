# Küçük Çiftlik — Architecture (KF-02A Modular Pure Domain Rules)

## 1. Current Architecture (KF-01 Closed → KF-02A Extracted Core Rules)

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages (`index.html`, `src/core/rules.mjs`, `_headers`). No build step, bundler, framework, or npm runtime dependency is required.

### Module Dependency Diagram

```text
+-------------------------------------------------------------------+
|  Browser Runtime: index.html                                      |
|  - Classic <script>: defines window.__KF_INIT_APP__(rules)        |
|  - Native <script type="module">:                                 |
|      import * as rules from "./src/core/rules.mjs";               |
|      window.__KF_INIT_APP__(rules);                               |
+-------------------------------------------------------------------+
                 |                                   ^
                 | imports exact module              | tested via
                 v                                   |
+-------------------------------------------------------------------+
|  Pure Domain Rules: src/core/rules.mjs (Native ES Module)         |
|  - Progression & Land: levelThreshold, playerLevel,               |
|    cropLevelRequirement, plotCountForSet, startingOpenPlots,      |
|    plotUnlockCost, upgradeCost, landSetPrice                      |
|  - Economy & Pricing: achievementCount, achievementMultiplier,    |
|    incomeMultiplier, itemBaseValue, saleMultiplier,               |
|    productCraftMultiplier, seasonPriceMultiplier,                 |
|    farmerOrderPayment, cropMarketUnitPrice, cropMarketSaleTotal,  |
|    productMarketUnitPrice, productMarketSaleTotal, xpForSale      |
|  - Growth & Production: currentSeasonKey, growthMultiplier,       |
|    doubleHarvestChance, cropProgress, cropGrowSpeedMultiplier,    |
|    animalCapacity, maxCraftableCount                              |
+-------------------------------------------------------------------+
                 ^
                 | imported directly by Node.js tests
                 |
+-------------------------------------------------------------------+
|  Verification Suite (Node.js 22 LTS + Headless Chromium)          |
|  - tests/core-rules.test.mjs (unit parity & live app integration) |
|  - tests/helpers/game-harness.mjs (loads exact rules.mjs)         |
|  - tests/regression.test.mjs (15 KF-01 regression tests)          |
|  - tests/browser-smoke.mjs (real HTTP + Chromium CDP)             |
+-------------------------------------------------------------------+
```

### Runtime Boundary & Purity Guarantees
- **`src/core/rules.mjs`** is strictly pure: no DOM, `window`, `localStorage`, Web Audio, `Date.now()`, `Math.random()`, timers, network requests, or input mutation. All dependencies (`state`, `crops`, `products`, `seasons`, `upgradesCatalog`, `nowMs`) are passed explicitly.
- **Single Source of Truth:** Both UI price rendering (`renderMarket`, `renderRecipes`, `renderLand`) and actual transactions (`sellMarket`, `sellProd`, `sellTo`, `buyUp`) delegate to `src/core/rules.mjs`. No duplicate formula implementations exist inside `index.html`.
- **Single-Init Guard:** `window.__KF_INIT_APP__(rules)` guards against duplicate initialization (`window.__KF_BOOTED__`), requires a valid rules object (no hidden fallback), and starts exactly one simulation interval (`300ms`).
- **Non-Invasive Testability Seam (`window.__KF__`):** Retains all KF-01 handles while exposing `rules` and `getBootInfo()` for parity and single-boot verification.

---

## 2. Save Format (`ciftlik-v1` Storage Key, Schema v1 → v2 — Unchanged in KF-02A)

- Storage key remains `ciftlik-v1`; current schema version remains `2`.
- Legacy unversioned/`schemaVersion: 1` saves migrate cleanly to `2` via `validateAndMigrateSave()` before touching live state or catalogs.
- Corrupt `localStorage` on boot sets `storageBlocked = true` so existing data is never silently overwritten.
- Offline catch-up (`processOffline`) executes before any boot-time `save()`, respects the 8,640-tick (24h) passive cap and `animalCap()`, and persists timestamps immediately to prevent reload duplication.
- `rebuildCatalogs(genList)` reconstructs `CROPS`, `PROD`, `RECIPES`, and `toolList` from frozen base snapshots (`BASE_CROPS`, `BASE_PROD`, `BASE_RECIPES`) on boot, import, and full reset.

---

## 3. Remaining Technical Debt (Scheduled for KF-02B / KF-02C / KF-03)

- **State-Mutating Actions Still in `index.html`:** Planting, watering, harvesting, crafting, selling, upgrades, daily rewards, evolution, and prestige transitions remain coupled to DOM/audio inside `index.html` (targeted for **KF-02B**).
- **World Loop, Persistence & Presentation Coupling:** `tick()`, `processOffline()`, `validateAndMigrateSave()`, `save()`, and DOM rendering remain in `index.html` (targeted for **KF-02C**).
- **Direct Clock & PRNG Calls in Application Layer:** Non-extracted actions and `tick()` still read `Date.now()` and `Math.random()` directly (targeted for deterministic tick/PRNG injection in **KF-03**).
- **Strict CSP:** Inline `<script>`/`<style>` blocks remain in `index.html` until presentation/script extraction completes.

---

## 4. Target Layered Simulation & Isolated SADE Farm Adapter

The long-term vision is **Cozy Farming × Business Tycoon × Living World × Multi-Agent AI Simulation**:
1. **Presentation Layer:** Turkish cozy UI, SVG backdrop, Web Audio.
2. **Application Layer:** Command dispatch, modals, settings, input bindings.
3. **Simulation Layer (`src/core/`):** Pure rules (KF-02A), pure action transitions (KF-02B), deterministic world loop (KF-02C / KF-03).
4. **Persistence Layer:** Schema validation, migration, storage adapters.
5. **Intelligence Boundary (KF-10 / KF-11):** Isolated **SADE Farm Adapter** and **SADE Farm Lab** consuming read-only snapshots and emitting validated commands—never modifying SocraTest or SADE Core.
