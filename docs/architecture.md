# Küçük Çiftlik — Architecture (KF-02B.1 Basic Action Transitions)

## 1. Current Architecture (KF-02A Closed → KF-02B.1 Basic Action Transitions)

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages (`index.html`, `src/core/rules.mjs`, `src/core/actions.mjs`, `_headers`). No build step, bundler, framework, or npm runtime dependency is required.

### Module Dependency Diagram

```text
+-------------------------------------------------------------------+
|  Browser Runtime / Application Shell: index.html                  |
|  - Classic <script>: defines window.__KF_INIT_APP__(rules,actions)|
|    * DOM events, Turkish messages, SFX/BGM, achievements, render  |
|    * Thin adapter: applyActionChanges(changes) onto live state S  |
|    * Single-boot & single-interval guard (300ms loop)             |
|  - Native <script type="module">:                                 |
|      import * as rules from "./src/core/rules.mjs";               |
|      import * as actions from "./src/core/actions.mjs";           |
|      window.__KF_INIT_APP__(rules, actions);                      |
+-------------------------------------------------------------------+
            |                                       |
            | delegates pure queries                | delegates basic actions
            v                                       v
+---------------------------------+   +-----------------------------+
| src/core/rules.mjs (KF-02A)     |<--| src/core/actions.mjs        |
| Pure Domain Rules (27+ fns)     |   | Pure Basic Actions (KF-02B.1|
| - Progression & Land            |   | - plantFieldPlot            |
| - Economy & Pricing             |   | - plantGreenhousePlot       |
| - Growth & Production           |   | - waterFieldPlot            |
+---------------------------------+   | - unlockFieldPlot           |
            ^                         | - buyGreenhouse             |
            |                         | - buyAnimal                 |
            |                         | - collectAnimal             |
            |                         | - buyUpgrade                |
            |                         +-----------------------------+
            |                                       ^
            +-------------------+-------------------+
                                | imported directly by Node.js tests
                                |
+-------------------------------------------------------------------+
|  Verification Suite (Node.js 22 LTS + Headless Chromium)          |
|  - tests/core-rules.test.mjs   (8 unit & app parity tests)        |
|  - tests/core-actions.test.mjs (9 action & live parity tests)|
|  - tests/regression.test.mjs   (15 KF-01 regression tests)        |
|  - tests/browser-smoke.mjs     (HTTP + Chromium CDP: rules+actions|
+-------------------------------------------------------------------+
```

---

## 2. Action Transition Interface Contract (`src/core/actions.mjs`)

Action calculations are deterministic with validated state/catalogs, explicit timestamps and fixed numeric random samples. The lazy sampler is an application-controlled dependency; it may advance an external PRNG and is not a strictly referentially transparent input:
- **Inputs:** Explicit `state`, `catalogs` (when needed), and `params` (including `nowMs` and optional `irrigationRoll` number or lazy sampler function).
- **Purity:** Zero access to DOM, `window`, `localStorage`, Web Audio, `Date.now()`, `Math.random()`, timers, or network APIs. Never mutates `state` or `catalogs`.
- **RNG Discipline:** `plantFieldPlot` evaluates `irrigationRoll` **only** after full eligibility is confirmed, and always consumes it when eligible (even when `state.up.irrig === 0`), matching baseline draw order. `plantGreenhousePlot` and ineligible plantings consume zero random draws. A sampled value must be a finite number in `[0, 1)`; an invalid sample returns `INVALID_RANDOM_SAMPLE` with no changes (a lazy sampler may already have been invoked once).
- **Return Shape:**
  ```js
  // Accepted:
  { ok: true,  code: "<STABLE_SUCCESS_CODE>", changes: { /* narrow delta */ }, data: { /* metadata */ } }

  // Rejected:
  { ok: false, code: "<STABLE_REJECT_CODE>",  changes: null,                  data: { /* context */ } }
  ```
- **Narrow Delta Application (`applyActionChanges` in `index.html`):** Applies only explicit, declarative keys (`coins`, `plot`, `ghOwn`, `ghPlot`, `animal`, `prod`, `upgrade`) onto the existing live `S` object, preserving object identities and `window.__KF__` test handles without cloning the full state or executing arbitrary patches.

---

## 3. Save Format (`ciftlik-v1` Storage Key, Schema v1 → v2 — Unchanged)

- Storage key remains `ciftlik-v1`; schema version remains `2`.
- Legacy unversioned/`schemaVersion: 1` saves migrate cleanly to `2` via `validateAndMigrateSave()` before touching live state or catalogs.
- Corrupt `localStorage` on boot sets `storageBlocked = true` so existing progress is never silently overwritten.
- Offline catch-up (`processOffline`) executes before any boot-time `save()`, respects the 8,640-tick (24h) passive cap and `animalCap()`, and persists timestamps immediately.
- `rebuildCatalogs(genList)` reconstructs `CROPS`, `PROD`, `RECIPES`, and `toolList` cleanly from frozen base snapshots.

---

## 4. Remaining Technical Debt

- **Future agent command boundary:** The current action functions expect validated game state and trusted catalogs. Crop-level eligibility is still enforced through the existing tool selection UI rather than the planting functions; legacy save/tool semantics remain unchanged. Enforce crop access and validate all external commands/state before enabling autonomous or untrusted callers. Lazy samplers remain application-controlled; use numeric samples or a deterministic RNG boundary for experiments.
- **Timing precision:** Bulk watering uses the existing captured action timestamp for both maturity checks and watering calculations; the earlier UI implementation read the wall clock again for individual maturity checks. Differences at a millisecond maturity boundary are not excluded by fixed-clock parity tests.

- **Connected Actions Still in `index.html` (Scheduled for KF-02B.2):** Harvesting (`harvestOne`, `harvestGh`), trading (`sellMarket`, `sellProd`, `sellTo`), crafting (`craft`), progression/quests/achievements (`addXp`, `questProg`, `checkAchs`, `evolve`), prestige (`landClick`), and daily rewards remain in `index.html`.
- **World Loop, Persistence & Presentation Coupling (Scheduled for KF-02C):** `tick()`, `processOffline()`, `validateAndMigrateSave()`, `save()`, and DOM rendering remain in `index.html`.
- **Direct Wall-Clock & RNG in Orchestration Layer (Scheduled for KF-03):** Non-extracted actions and `tick()` still invoke `Date.now()` and `Math.random()` directly.
- **Strict CSP:** Inline `<script>`/`<style>` blocks remain in `index.html` until presentation/script extraction completes.
- **Future Intelligence Boundary (KF-10 / KF-11):** Isolated **SADE Farm Adapter** and **SADE Farm Lab** will interface exclusively with the extracted simulation core—never modifying SocraTest or SADE Core.
