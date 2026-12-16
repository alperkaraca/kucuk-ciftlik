# Küçük Çiftlik — Engineering Roadmap

**Vision:** Cozy Farming × Business Tycoon × Living World × Multi-Agent AI Simulation.

All future systems remain modular and optional where appropriate, preserving the cozy single-player core while enabling progressive expansion into a living multi-agent economy and isolated SADE integration.

---

## Approved Sprint Sequence

- **KF-00: Architecture audit** *(Closed)*
  - Baseline inventory of v1.4 (`index.html`, `README.md`, `_headers`), defect discovery, save-format review, and architectural boundary definition.
- **KF-01: Foundation integrity and CI** *(Closed — Verified Production Baseline `431a463ca027e1387b503bb70892fe129614c38c`, `index.html` SHA-256 `d85319e2578554b69f26c61346a65857415bd0a050bfecd03cdc8b4aecd3f091`)*
  - Preserved 100% of existing Turkish UI, cozy aesthetics, audio, economy, progression, animals, workshop, upgrades, evolution, and prestige.
  - Fixed boot-time `save()` / `processOffline()` ordering defect and reload reward duplication.
  - Introduced `schemaVersion: 2` with backward-compatible `ciftlik-v1` migration, strict pre-mutation validation, XSS/control-character protection, corrupt-save preservation, and transparent persistence error reporting.
  - Guaranteed clean `CROPS`/`PROD`/`RECIPES` catalog reconstruction on boot, import, and full reset.
  - Verified with 15/15 regression tests, real macOS & CI Chromium smoke tests, and GitHub Actions runs #1 and #2.
- **KF-02: Modular simulation core** *(In Progress — Split into KF-02A / KF-02B.1 / KF-02B.2 / KF-02C)*
  - **KF-02A: Pure domain rules** *(Closed — Verified Production Commit `ce9a79cbf0d00f1de16c422ad999e2d05bdcf175`; `index.html` SHA-256 `b0425750199ab20d5b3fcc4c01a9027dbca3e82b30534fb5ad8b73cec7823b5e`, `src/core/rules.mjs` SHA-256 `c6833fb66629feb2b7d6da84514e3b5947377b031dbdae90e1ff9ff06932b376`)* — Extracted 27 pure domain functions into `src/core/rules.mjs`, wired native `<script type="module">` bootstrap, verified 8/8 core-rule tests, 15/15 regression tests, 49 baseline parity scenarios, GitHub Actions, and live Cloudflare ES module MIME/startup.
  - **KF-02B.1: Basic action transitions** *(R1 candidate; independent Node.js verification PASS, CI/production verification PENDING)* — Extracted pure basic action transitions (`plantFieldPlot`, `plantGreenhousePlot`, `waterFieldPlot`, `unlockFieldPlot`, `buyGreenhouse`, `buyAnimal`, `collectAnimal`, `buyUpgrade`) into `src/core/actions.mjs`, integrated all existing entry points via a thin application adapter (`applyActionChanges`), and added `tests/core-actions.test.mjs` plus dual-module HTTP smoke verification. R1 rejects out-of-range irrigation samples; 9 action tests, 8 rule tests and 15 regression tests passed independently. Fixed-clock comparison against KF-02A: 133 scenarios passed; not a proof of all possible states.
  - **KF-02B.2: Connected actions** *(Planned)* — Extract harvesting, trading, workshop crafting, XP/quests/achievements/evolution, prestige, and daily reward transitions.
  - **KF-02C: World loop, persistence and presentation integration** *(Planned)* — Extract tick/offline loop and persistence/migration modules behind clean interfaces.
- **KF-03: Deterministic world simulation**
  - Decouple wall-clock epoch timestamps into deterministic simulation ticks, seeded PRNG, reproducible event scheduling, and replayable world state transitions.
- **KF-04: Independent NPC agents**
  - Introduce autonomous NPC actors with local goals, schedules, and bounded decision loops operating cleanly atop the simulation core.
- **KF-05: Supply/demand economy**
  - Add dynamic pricing, regional supply/demand curves, inventory pressure, and seasonal market elasticity.
- **KF-06: Bilateral trade and negotiation**
  - Support direct offers, counter-offers, and structured trade agreements between the player and NPC counterparties.
- **KF-07: Auctions**
  - Introduce scheduled bulk and specialty auctions with multi-bidder resolution.
- **KF-08: NPC memory and relationships**
  - Persist interaction history, trust/reputation scores, and relationship-driven pricing or contract preferences.
- **KF-09: Player behavior modeling**
  - Track playstyle signals and economic patterns to adapt world pacing, offers, and challenge curves cleanly without breaking cozy balance.
- **KF-10: SADE Farm Adapter**
  - Build an isolated adapter translating read-only farm world snapshots into SADE observations and validating SADE intents into legal simulation actions. Never modifies SocraTest or SADE Core.
- **KF-11: SADE Farm Lab**
  - Provide headless evaluation harnesses, scenario runners, and reproducible experiment telemetry for multi-agent farm simulations.
- **KF-12: Companies and business expansion**
  - Enable formal farm enterprises, production lines, capital allocation, and balance-sheet progression.
- **KF-13: Personnel and organization**
  - Add hiring, roles, delegation, and organizational efficiency mechanics.
- **KF-14: Taxation, donations and foundations**
  - Introduce fiscal obligations, civic contributions, philanthropic foundations, and community reputation effects.
- **KF-15: Crisis management and corporate competition**
  - Add market shocks, supply disruptions, weather emergencies, and competing enterprises.
- **KF-16: Regional expansion, export and franchising**
  - Expand beyond a single valley into multi-region logistics, export markets, and franchise operations.
- **KF-17+: Advanced machine learning and adaptive multi-agent world**
  - Long-horizon adaptive agents, emergent market dynamics, and continuous co-evolution of the living world.
