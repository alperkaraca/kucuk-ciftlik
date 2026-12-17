# Küçük Çiftlik — Architecture (KF-02B.2b Progression, Quests, Achievements, Evolution, Prestige & Daily Rewards)

## 1. Current Architecture (KF-02B.2a Closed → KF-02B.2b-R1 Candidate)

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages (`index.html`, `src/core/rules.mjs`, `src/core/actions.mjs`, `src/core/economy-actions.mjs`, `src/core/progression-actions.mjs`, `_headers`). No build step, bundler, framework, or npm runtime dependency is required.

### Module Dependency Diagram

```text
+-----------------------------------------------------------------------------+
|  Browser Runtime / Application Shell: index.html                            |
|  - Classic <script>: window.__KF_INIT_APP__(rules, actions, econ, prog)     |
|    * DOM events, Turkish messages, SFX/BGM, popups, confetti (72 RNG draws) |
|    * Thin adapter: applyActionChanges(changes) onto live state S            |
|    * Single-boot & single-interval guard (300ms loop)                       |
|  - Native <script type="module">:                                           |
|      import * as rules from "./src/core/rules.mjs";                         |
|      import * as actions from "./src/core/actions.mjs";                     |
|      import * as economyActions from "./src/core/economy-actions.mjs";      |
|      import * as progressionActions from "./src/core/progression-actions.mjs";
|      window.__KF_INIT_APP__(rules, actions, economyActions, progressionActions);
+-----------------------------------------------------------------------------+
       |                    |                    |                    |
       v                    v                    v                    v
+--------------+  +------------------+  +-------------------+  +--------------------+
| rules.mjs    |<-| actions.mjs      |  | economy-actions   |  | progression-actions|
| (KF-02A)     |  | (KF-02B.1)       |  | .mjs (KF-02B.2a)  |  | .mjs (KF-02B.2b)   |
| 27+ pure fns |  | 8 basic actions  |  | 8 economic fns    |  | 12 progression fns |
+--------------+  +------------------+  +-------------------+  +--------------------+
       ^                                         |                    |
       +-----------------------------------------+--------------------+
```

---

## 2. Progression Module Contract (`src/core/progression-actions.mjs`)

Consistent with KF-02B.1 and KF-02B.2a:
- **Accepted:** `{ ok: true, code, changes, data }`
- **Rejected:** `{ ok: false, code, changes: null, data }`
- **Purity:** Zero DOM, `window`, `localStorage`, Web Audio, `Date.now()`, `Math.random()`, timers, or input mutation. Timestamps (`nowMs`) are injected as finite numbers; random samples from injected `rng` are validated in `[0, 1)`.
- **Declarative Narrow Deltas:** `applyActionChanges(ch)` in `index.html` applies `appendGen` (updating `S.gen`, `CROPS`, `PROD`, `RECIPES`, `toolList`) before `invUpdates`/`prodUpdates`, along with explicit keys `xp`, `set`, `plots`, `farmers`, `clearCrow`, `clearEv`, `daily`, `appendQuests`, `questPatch`, `replaceQuest`, `achUpdates`, `achTierUpdates`.

### Preserved Critical Ordering
1. **XP & Level-Up (`addXp`):** `grantXp()` updates `S.xp`, `S.coins`, and `S.stats.earned` → application triggers `sfx.levelup()` and `confetti()` (exact 72 RNG draws) → `evolveForLevel()` runs for each `l >= 10` → newly unlocked crops/upgrades are formatted and `buildTools()` refreshes.
2. **Quest Progression (`questProg`):** Each matching quest is evaluated sequentially via `advanceQuestAtIndex()`. On completion, rewards apply → `addXp(Math.round(rewardCoins / 4))` runs (including confetti & evolution) → `replaceQuestAtIndex()` generates the replacement quest against the post-level-up state and catalogs.
3. **Harvest & Sale Sequencing:** Unchanged from KF-02B.2a-R1. Field/greenhouse harvest runs `begin*Harvest` → `questProg("harvest")` → `finish*Harvest` (using captured pre-quest `harvestedCropSell`). Farmer sales run `questProg("deal")` → `questProg("earn")` → post-quest `addXp`.
4. **Achievements (`checkAchs`):** `evaluateAchievements()` checks all 8 static achievements and all 6 dynamic tracks (capped at 10 tiers per track per evaluation), preventing duplicate unlocks.
5. **Prestige (`landClick`):** `landPlotRefund()` and `prestigeLandSet()` preserve refund (`open * 120 * (1 + set)`), set price, plot reset, farmer/crow/event clearing, and permanent progress retention.
6. **Daily Rewards (`dailyStatus`, `btnClaimDaily`):** `getDailyRewardStatus()` and `claimDailyReward()` preserve the 24h cooldown (`DAY_MS = 86,400,000`), 48h streak reset, and 7-day reward cycle.

### Mandatory Sparse-ID Collision Fix (`evolveForLevel`)
- **Previous Defect:** `evolve(l)` derived new IDs directly from `S.gen.length` (`gen${g}` / `art${g}`), causing collisions when a valid sparse-ID legacy save (e.g., `gen1`/`art1` with `S.gen.length === 1`) evolved—overwriting existing catalog entries and breaking subsequent reload validation.
- **Fix:** `allocateUniqueId()` checks crop keys (`CROPS` + `state.gen[*].k`) and product keys (`PROD` + `state.gen[*].pk` + `RECIPES[*].k`) independently, probing forward from `state.gen.length + m` until a free key is found separately for each namespace. Crop and product suffixes may differ.
- **Properties:** Preserves exact sequential `gen0/art0, gen1/art1...` numbering in normal games; never renames existing legacy IDs; preserves all inventory/product/recipe/quest/plot references; immune to `Number.MAX_SAFE_INTEGER` overflow on huge numeric legacy IDs; no save schema or storage key changes.

---

## 3. Save Format (`ciftlik-v1`, Schema v2 — Unchanged)

- Storage key `ciftlik-v1`, `schemaVersion: 2`, legacy `v1` migration, corrupt-save preservation (`storageBlocked`), offline catch-up limits, and `rebuildCatalogs()` remain unchanged.

---

## 4. Remaining Coupling & Technical Debt

- **KF-02C:** World loop (`tick`, `processOffline`), persistence (`save`, `validateAndMigrateSave`, `rebuildCatalogs`), and presentation rendering remain in `index.html`.
- **KF-03:** Cosmetic RNG (`confetti()`, 72 draws) and gameplay RNG still share `Math.random()`, and wall-clock timestamps remain in `index.html`.
- **KF-10 / KF-11:** Isolated **SADE Farm Adapter** and **SADE Farm Lab** remain future sprints; SocraTest and SADE Core are untouched.


## 5. KF-02B.2b-R1 independent audit

- Reference commit: `6c0b303194606cd973b1be412178729f7e0c8958`. Baseline executable files retrieved from the exact commit and checked against Git blob IDs; the eight protected baseline files are byte-identical.
- Original candidate SHA-256: `ea679eab2b69ad1252aa34660532e4ed8bcec4774cd6e9abd3e7c3c02aa2244f`. Original unit/regression result: 51/52; the failing sparse evolution reload test used the unsaved internal `addXp` primitive. `exportSaveCode` serializes the live state, but is not a localStorage write. R1 explicitly checks the old persisted state, calls and verifies the existing save boundary, then independently verifies storage reload and fresh-storage export import. A separate real daily-reward UI test verifies that its ordinary action persists the evolved state without the test manually saving it.
- Independent fixed-clock/RNG comparison: original 349/356, R1 356/356. Seven discrepancies came from two production behavior changes: zero-revenue sales must still evaluate a previously completed earn quest (the legacy validator accepts such saves and positive values can round to zero); prestige's arithmetic must retain `coins + (refund - price)` rather than changing floating-point association. R1 restores both, with targeted regression tests.
- Strengthened economy test 9 to directly observe the sale XP rule invocation after quest completion/evolution, independent of the removed ID collision. Strengthened confetti ordering verification with exact expected generated items and RNG count. All prior regression assertions remain, except those intentionally updated to reflect the corrected collision and explicit save boundary.
- R1: 55/55 Node tests, 14/14 syntax/integrity targets, 356/356 fixed-clock comparisons of state, catalogs, save/export, RNG samples, selected UI and popups. The parity runner intentionally excludes fixtures where legacy evolution overwrites existing IDs; those are tested independently against corrected expected behavior. Controlled fixture comparisons are not exhaustive proof.
- Reproduce using `node scripts/compare-progression-baseline.mjs <baseline-directory>` with a fresh archive of the reference commit. The runner verifies five original executable Git blob IDs before comparison.
- Original candidate Mac Chromium smoke passed; R1 container browser launch failed because the chromium executable is missing (exit 127). R1 Mac browser, GitHub Actions and live production verification remain pending.
- No automatic commit, push, merge or deploy. Save schema and storage key unchanged; no new gameplay features or UI redesign.
