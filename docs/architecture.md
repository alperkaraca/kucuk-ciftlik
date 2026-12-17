# Küçük Çiftlik — Architecture (KF-02C.1 Environmental World Simulation)

## 1. Current Architecture (KF-02B.2b-R1 Closed → KF-02C.1 Candidate)

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages (`index.html`, `src/core/rules.mjs`, `src/core/actions.mjs`, `src/core/economy-actions.mjs`, `src/core/progression-actions.mjs`, `src/core/world-actions.mjs`, `_headers`). No build step, bundler, framework, or npm runtime dependency is required.

### Module Dependency Diagram

```text
+---------------------------------------------------------------------------------+
|  Browser Runtime / Application Shell: index.html                                |
|  - Classic <script>: window.__KF_INIT_APP__(rules, actions, econ, prog, world)  |
|    * Thin tick() & tickEvents() orchestrator, DOM events, Turkish messages      |
|    * SFX/BGM, popups, confetti, save()/localStorage persistence                 |
|    * Thin adapter: applyActionChanges(changes) onto live state S                |
|    * Single-boot & single-interval guard (300ms loop)                           |
|  - Native <script type="module">:                                               |
|      imports rules, actions, economy-actions, progression-actions, world-actions|
+---------------------------------------------------------------------------------+
       |                |                  |                  |                 |
       v                v                  v                  v                 v
+------------+  +--------------+  +-----------------+  +---------------+  +---------------+
| rules.mjs  |<-| actions.mjs  |  | economy-actions |  | progression-  |  | world-actions |
| (KF-02A)   |  | (KF-02B.1)   |  | .mjs (KF-02B.2a)|  | actions.mjs   |  | .mjs (KF-02C.1|
| 27+ rules  |  | 8 basic fns  |  | 8 economic fns  |  | 12 prog fns   |  | 8 world fns   |
+------------+  +--------------+  +-----------------+  +---------------+  +---------------+
       ^                                   |                  |                 |
       +-----------------------------------+------------------+-----------------+
```

---

## 2. World Simulation Module Contract (`src/core/world-actions.mjs`)

Consistent with KF-02B.1 / KF-02B.2a / KF-02B.2b:
- **Accepted:** `{ ok: true, code, changes, data }`
- **Rejected:** `{ ok: false, code, changes: null, data }`
- **Purity:** Zero DOM, `window`, `localStorage`, Web Audio, `Date.now()`, `Math.random()`, timers, or input mutation. Timestamps (`nowMs`) are passed explicitly and validated as finite numbers; injected RNG samples are validated in `[0, 1)`.
- **Declarative Narrow Deltas:** `applyActionChanges(ch)` in `index.html` applies explicit allowlisted world fields (`hot`, `season`, `seasonUntil`, `animalUpdates`, `plotPatches`, `nextEv`, `ev`, `crow`, `lastPass`, `lastSeen`) onto live `S` without replacing `S` or allowing dynamic paths.
- **UI Separation:** `world-actions.mjs` returns structured data (`readyCrops`, `animals.{hen,cow,bee}`, `passiveGain`, `eventKind`, `ateCrop`, `seasonKey`); `index.html` remains solely responsible for Turkish messages, modals, audio, and persistence.

### Exported Functions (`src/core/world-actions.mjs`)
1. `rollHotCrops(state, catalogs, params)` — Unlocks-filtered 2-item hot crop selection with exact RNG draw order.
2. `advanceSeasonIfDue(state, catalogs, params)` — 180,000 ms season cycle, single-season advance on delayed ticks, integrated `rollHotCrops`.
3. `produceAnimalsOnline(state, params)` — Hen (20s), cow (30s), bee (35s) production with `up.care`, `rules.animalCapacity`, and online full-cap `last = nowMs` behavior.
4. `resolveExpiredCrow(state, params)` — Critter expiry (`crow` clears planted crop with `wet: false`; `butterfly`/`mole` leave plots untouched).
5. `resolveExpiredEvent(state, params)` — Weather/fair event expiry (`clearEv: true`).
6. `spawnWorldEventIfDue(state, params)` — Schedules `nextEv = now + 40_000 + rng() * 40_000`, preserves RNG consumption when blocked or unspawnable, and handles rain (15s), fair (30s), butterfly (10s), mole (9s), and crow (9s).
7. `collectOnlinePassiveIncome(state, params)` — Cooperative fund passive income (10s ticks, capped at 360 ticks online).
8. `processOfflineProgress(state, params)` — 30s away threshold, ready-crop count (no offline auto-harvest), offline animal catch-up (leaving `last` untouched when at/above cap), and 8,640-tick offline passive cap.

---

## 3. Save Format (`ciftlik-v1`, Schema v2 — Unchanged)

- Storage key `ciftlik-v1`, `schemaVersion: 2`, legacy `v1` migration, corrupt-save preservation (`storageBlocked`), boot-time `processOffline()` ordering before `save()`, and `rebuildCatalogs()` remain unchanged.

---

## 4. Baseline Observations & Remaining Technical Debt

### Baseline Behaviors Preserved Without Silent Rebalancing
- **Delayed tick season advance:** Only 1 season advances per tick even if multiple 180s cycles elapsed.
- **Online vs. Offline full-capacity animal timestamp:** Online resets `animal.last = nowMs` when `stock >= cap`; offline leaves `animal.last` untouched when `stock >= cap`.
- **Rain on ripe dry plots:** Baseline rain checks `p.crop && !p.wet` without checking `pct(p) < 1`.
- **Passive income remainder truncation:** `lastPass` resets to `nowMs` on collection rather than carrying fractional `<10s` remainder.
- **Intermediate save order on same-tick `crow` + `ev` expiry:** `save()` after `crow` expiry still occurs before `ev` is cleared.

### Scheduled Future Work
- **KF-02C.2:** Extract automatic farming (`S.up.auto`) and NPC farmer/bulk merchant order spawning & expiry from `tick()`.
- **KF-02C.3:** Extract persistence, save validation/migration, and catalog reconstruction (`validateAndMigrateSave`, `rebuildCatalogs`).
- **KF-03:** Seeded PRNG, deterministic world ticks, and separation of cosmetic RNG (`confetti()`) from gameplay RNG.
- **KF-10 / KF-11:** Isolated **SADE Farm Adapter** and **SADE Farm Lab**; SocraTest and SADE Core remain untouched.
