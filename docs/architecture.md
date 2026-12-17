# Küçük Çiftlik — Architecture (KF-02B.2a Connected Economic Actions)

## 1. Current Architecture (KF-02B.1 Closed → KF-02B.2a Connected Economic Actions)

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages (`index.html`, `src/core/rules.mjs`, `src/core/actions.mjs`, `src/core/economy-actions.mjs`, `_headers`). No build step, bundler, framework, or npm runtime dependency is required.

### Module Dependency Diagram

```text
+-----------------------------------------------------------------------+
|  Browser Runtime / Application Shell: index.html                      |
|  - Classic <script>: window.__KF_INIT_APP__(rules, actions, econ)     |
|    * DOM events, Turkish messages, SFX/BGM, popups, confetti          |
|    * Quest/XP/achievement/evolution orchestration (until KF-02B.2b)   |
|    * Thin adapter: applyActionChanges(changes) onto live state S      |
|    * Single-boot & single-interval guard (300ms loop)                 |
|  - Native <script type="module">:                                     |
|      import * as rules from "./src/core/rules.mjs";                   |
|      import * as actions from "./src/core/actions.mjs";               |
|      import * as economyActions from "./src/core/economy-actions.mjs";|
|      window.__KF_INIT_APP__(rules, actions, economyActions);          |
+-----------------------------------------------------------------------+
         |                         |                          |
         v                         v                          v
+--------------------+  +--------------------+  +-----------------------+
| src/core/rules.mjs |<-| src/core/actions   |  | src/core/economy-     |
| (KF-02A)           |  | .mjs (KF-02B.1)    |  | actions.mjs (KF-02B.2a|
| Pure Domain Rules  |  | 8 Basic Actions    |  | - begin/finishField   |
| (27+ functions)    |  | (unchanged)        |  |   Harvest (internal)  |
+--------------------+  +--------------------+  | - begin/finishGH      |
         ^                                      |   Harvest (internal)  |
         +--------------------------------------+ - sellCropAtMarket    |
                                                | - sellProductAtMarket |
                                                | - fulfillFarmerOrder  |
                                                | - craftRecipe         |
                                                +-----------------------+
```

---

## 2. Connected Economic Action Contract (`src/core/economy-actions.mjs`)

Consistent with KF-02B.1:
- **Accepted:** `{ ok: true, code, changes, data }`
- **Rejected:** `{ ok: false, code, changes: null, data }`
- **Purity:** Zero DOM, `window`, `localStorage`, Web Audio, `Date.now()`, `Math.random()`, timers, or input mutation. All random samples are validated as finite numbers in `[0, 1)` and evaluated lazily only after full eligibility is confirmed.
- **Declarative Narrow Deltas:** `applyActionChanges(ch)` supports only explicit validated fields (`coins`, `plot`, `ghOwn`, `ghPlot`, `animal`, `prod`, `upgrade`, `invUpdates`, `prodUpdates`, `stats.{harvested,earned,deals,crafted,maxSale}`, `removeFarmerIndex`) without replacing live `S` or allowing dynamic property paths.

### Staged Harvest Design & Effect Ordering

Baseline harvesting interleaves quest progression between the double-harvest draw and the luck draw, and quest completion can itself trigger XP, level-up bonuses, confetti RNG draws, evolution RNG draws, and replacement quest generation:

1. `beginFieldHarvest` / `beginGreenhouseHarvest` validates maturity and consumes `doubleRoll`, returning `invUpdates` and `stats.harvested`.
2. Application applies Stage 1 changes, triggers harvest popup, and executes `questProg("harvest", cropKey, 1)`.
3. `finishFieldHarvest` / `finishGreenhouseHarvest` runs against the post-quest state, consumes `luckRoll`, computes any luck bonus using the original `harvestedCropSell` captured by the begin stage (not the potentially replaced catalog entry), and clears the plot (`wet: false` for field, `wet: true` for greenhouse).
4. Application applies Stage 2 changes, triggers luck popup if earned, and plays audio/announcements.

> **Important Boundary:** `begin*Harvest` and `finish*Harvest` are internal implementation primitives required to preserve exact baseline RNG and side-effect ordering prior to KF-02B.2b/KF-03. They are **not** independently callable public agent commands and do not claim single-step transactional atomicity.

### Market, Farmer & Crafting Semantics Preserved
- **Crop vs. Product Market XP:** `sellCropAtMarket` returns `xpFactor: 0.5`; after revenue/stats and `questProg("earn", ...)` the application evaluates `rules.xpForSale` against the current state and catalogs. `sellProductAtMarket` computes `Math.round(revenue * 0.2)` from the original sale revenue. Both preserve the baseline `addXp` stage.
- **Farmer / Bulk Orders:** `fulfillFarmerOrder` preserves ordinary (`1`) and bulk (`2`) XP factors, does not introduce sale-time expiry (expiry stays in `tick()`), and returns the XP factor for the application to evaluate after `questProg("deal")` → `questProg("earn")` and before `addXp`.
- **Workshop Crafting:** `craftRecipe` caps requested count by `rules.maxCraftableCount`, handles mixed crop/product ingredients and generated artisan recipes, and awards `Math.round(product.v * 0.15 * craftedQuantity)` XP.

---

## 3. Save Format (`ciftlik-v1`, Schema v2 — Unchanged)

- Storage key `ciftlik-v1`, `schemaVersion: 2`, legacy `v1` migration, corrupt-save preservation (`storageBlocked`), offline catch-up limits, and `rebuildCatalogs()` remain unchanged.

---

## 4. Remaining Coupling & Technical Debt

- **KF-02B.2b:** `addXp`, `questProg`, `newQuest`, `checkAchs`, `evolve`, prestige (`landClick`), and daily reward claims remain in `index.html`.
- **KF-02C:** World loop (`tick`, `processOffline`), persistence (`save`, `validateAndMigrateSave`, `rebuildCatalogs`), and presentation rendering remain in `index.html`.
- **KF-03:** Cosmetic RNG (e.g., confetti) and gameplay RNG are still shared on `Math.random()`; wall-clock timestamps remain in `index.html`.
- **KF-10 / KF-11:** Isolated **SADE Farm Adapter** and **SADE Farm Lab** remain future sprints; SocraTest and SADE Core are untouched.

### KF-02B.2a-R1 independent audit

- Baseline production commit: `8ee28400bf48f1d6229f84ac034c69fab992a242`. Executable baseline source/harness/test files reconstructed and checked against remote Git blob IDs.
- Original candidate: 40/40 Node tests; 230/235 fixed-clock cross-version scenarios matched. Five mismatches were found with sparse generated IDs accepted by the existing save validator: three sale XP cases and two harvest luck cases.
- R1 restores original timing of crop/farmer sale XP and carries the original harvest sell value across quest/evolution effects. Added three characterization tests. R1: 43/43 Node tests, 11/11 syntax targets, 235/235 fixed-clock cross-version comparisons in the independent harness, including state, catalogs, serialized saves, RNG sequence, selected UI output and popups. These comparisons use controlled fixtures, not exhaustive proof of all possible states.
- **Existing debt (KF-02B.2b priority):** imported generated IDs can be nonsequential. Current `evolve()` uses `S.gen.length` as the next ID, so a valid sparse-ID import can collide with an existing generated crop/artisan ID; duplicate IDs can subsequently cause save validation to reject a reload. This defect predates KF-02B.2a. R1 does not change evolution or migration policy; fix ID allocation and test import/evolution/reload separately in KF-02B.2b. The sparse-ID tests characterize effect timing until that fix, not a desired duplicate-ID behavior.
- The staged harvest helpers remain internal only; they do not provide rollback or an atomic public agent action.
- Original KF-02B.2a macOS Chrome smoke passed on the owner's restored R1 baseline. Independent container Chromium navigation did not reach the game (chrome-error page); R1 macOS and CI browser verification remain pending.
