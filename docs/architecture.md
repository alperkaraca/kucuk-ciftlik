# Küçük Çiftlik — Architecture (KF-02C.2 Auto-Farming & NPC Order Scheduling)

## 1. Current Architecture (KF-02C.1 Closed → KF-02C.2 Candidate)

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages (`index.html`, `src/core/rules.mjs`, `src/core/actions.mjs`, `src/core/economy-actions.mjs`, `src/core/progression-actions.mjs`, `src/core/world-actions.mjs`, `src/core/scheduler-actions.mjs`, `_headers`). No build step, bundler, framework, or npm runtime dependency is required.

### Module Dependency Diagram

```text
+--------------------------------------------------------------------------------------+
|  Browser Runtime / Application Shell: index.html                                     |
|  - Classic <script>: window.__KF_INIT_APP__(rules,actions,econ,prog,world,scheduler) |
|    * Thin tick() & tickEvents() orchestrator, DOM events, Turkish messages           |
|    * SFX/BGM, popups, confetti, save()/localStorage persistence                      |
|    * Thin allowlisted adapter: applyActionChanges(changes) onto live state S         |
|    * Single-boot & single-interval guard (300ms loop)                                |
|  - Native <script type="module">:                                                    |
|      imports rules, actions, economy-actions, progression-actions,                   |
|      world-actions, scheduler-actions                                                |
+--------------------------------------------------------------------------------------+
     |            |              |              |              |                |
     v            v              v              v              v                v
+---------+  +----------+  +-----------+  +-----------+  +-----------+  +--------------+
| rules   |<-| actions  |  | economy-  |  | prog-     |  | world-    |  | scheduler-   |
| .mjs    |  | .mjs     |  | actions   |  | actions   |  | actions   |  | actions.mjs  |
| (02A)   |  | (02B.1)  |  | (02B.2a)  |  | (02B.2b)  |  | (02C.1)   |  | (02C.2)      |
+---------+  +----------+  +-----------+  +-----------+  +-----------+  +--------------+
     ^            ^              |              |              |                |
     |            +--------------|--------------|--------------|----------------+
     +---------------------------+--------------+--------------+----------------+
```

---

## 2. Scheduler Module Contract (`src/core/scheduler-actions.mjs`)

Consistent with KF-02B.1 / KF-02B.2a / KF-02B.2b / KF-02C.1:
- **Accepted:** `{ ok: true, code, changes, data }`
- **Rejected:** `{ ok: false, code, changes: null, data }`
- **Purity:** Zero DOM, `window`, `localStorage`, Web Audio, `Date.now()`, `Math.random()`, timers, or input mutation. Timestamps (`nowMs`) are validated as finite numbers; all RNG samples are injected via `rng` and validated in `[0, 1)`. Order creation also accepts an injected `readNowMs` clock, read exactly once after successful selection, pricing and all creation RNG draws, matching baseline expiry semantics; blocked orders do not read the clock. Timer scheduling still uses the tick-start timestamp.
- **Declarative Narrow Deltas:** `applyActionChanges(ch)` in `index.html` accepts only explicit allowlisted scheduler keys (`lastAuto`, `ghPlotPatches`, `appendFarmer`, `nextBulk`, `next`, plus existing `farmers`, `coins`, `plotPatches`) onto live `S` without replacing `S` or allowing dynamic property paths.

### Exported Functions (`src/core/scheduler-actions.mjs`)
1. `getAutoFarmConfig(autoLevel)` — Pure lookup for Kâhya tiers (Lv 1: 6000 ms / 1 harvest / 0 plant; Lv 2: 4000 ms / 2 / 2; Lv 3+: 2500 ms / 4 / 4).
2. `beginAutoFarmCycle(state, params)` — Validates `up.auto > 0`, `autoOn`, and `nowMs - lastAuto >= intervalMs`; updates `lastAuto = nowMs` even when no action succeeds and prevents multi-round bursts on delayed ticks.
3. `listAutoHarvestCandidates(state)` — Deterministic field-before-greenhouse traversal plan (`plots[0..N-1]`, then `gh.plots[0..3]` when owned). Each harvest executes sequentially against live state via `harvestOne` / `harvestGh` (`economy-actions.mjs`) so quests, XP, evolution, catalogs, coins, and inventory changes propagate to subsequent harvests and replanting.
4. `runAutoReplant(state, catalogs, params)` — Reuses `actions.plantFieldPlot` and `actions.plantGreenhousePlot` in field-before-greenhouse order, respecting `plantCap`, partial funds, tool validity, irrigation RNG order, and greenhouse zero-RNG semantics.
5. `pruneExpiredOrders(state, params)` — Removes expired orders (`f.until <= nowMs`) while preserving active order sequence.
6. `getOrderableProducts(state, catalogs)` — Evaluates workshop recipe eligibility from animal ownership (`hen`/`cow`/`bee`) and crop level requirements (`rules.cropLevelRequirement`, `rules.playerLevel`).
7. `createBulkOrder(state, catalogs, params)` — Single active bulk guard (0 RNG draws when blocked), workshop-first pool with unlocked-crop fallback, `u >= 300` (3–5) / `u >= 100` (5–8) / `< 100` (8–14) quantity brackets, `Math.round(u * q * 2.5)` payment, 600,000 ms duration, and merchant pool (`Tüccar Cemil`, `Tüccar Selma`, `Tüccar Murat`).
8. `createFarmerOrder(state, catalogs, params)` — `3 + up.call` normal capacity (excluding bulk orders), farmer RNG draw before duplicate-name check, short-circuited 35% workshop product roll (drawn only when `orderable().length > 0`), `u >= 100` (1–2) / `< 100` (1–4) quantities, duration `Math.max(120, (crop exists ? crop.t : 60) * 3) * 1000`, and `Math.round(u * q * f.m)` payment.
9. `isBulkOrderDue(state, params)` / `isFarmerOrderDue(state, params)` — Exact timer due checks (`nowMs >= state.nextBulk` / `nowMs >= state.next`).
10. `scheduleNextBulkOrder(state, params)` / `scheduleNextFarmerOrder(state, params)` — `now + 150_000 + rng() * 120_000` and `now + (10_000 + rng() * 8_000) * (1 - 0.12 * up.call)`, always advancing timers and consuming 1 RNG draw when due even if order creation was blocked.

### Preserved 9-Step `tick()` Sequence
1. `pruneExpiredOrders`
2. `tickEvents(now)`
3. `ensureQuests()`
4. `collectOnlinePassiveIncome`
5. Auto-harvest (`beginAutoFarmCycle` → `listAutoHarvestCandidates` → live `harvestOne`/`harvestGh`)
6. Auto-replant (`runAutoReplant` via `actions.plantFieldPlot` / `actions.plantGreenhousePlot`)
7. `if (did) { checkAchs(); save(); }`
8. Bulk order due check → `spawnBulk()` (injecting `Date.now` for the creation-time `order.until`) → `scheduleNextBulkOrder` (using `tick`'s `now`) → `save()`
9. Normal farmer due check → `spawnFarmer()` (injecting `Date.now` for the creation-time `order.until`) → `scheduleNextFarmerOrder` (using `tick`'s `now`) → `save()`

---

## 3. Save Format (`ciftlik-v1`, Schema v2 — Unchanged)

- Storage key `ciftlik-v1`, `schemaVersion: 2`, legacy `v1` migration, corrupt-save preservation (`storageBlocked`), boot-time `processOffline()` ordering before `save()`, and `rebuildCatalogs()` remain unchanged.

---

## 4. Remaining Technical Debt

- **KF-02C.3:** Persistence, save validation/migration (`validateAndMigrateSave`), and catalog reconstruction (`rebuildCatalogs`) remain inside `index.html`.
- **KF-03:** Seeded PRNG, deterministic world simulation ticks, unifying `tick()` and `order.until` timestamps under a single simulation clock, and separating cosmetic RNG (`confetti()`) from gameplay RNG remain deferred to KF-03.
- **KF-10 / KF-11:** Isolated **SADE Farm Adapter** and **SADE Farm Lab** remain future sprints; SocraTest and SADE Core are untouched.
