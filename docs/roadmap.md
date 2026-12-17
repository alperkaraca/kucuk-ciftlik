# Küçük Çiftlik — Engineering Roadmap

**Vision:** Cozy Farming × Business Tycoon × Living World × Multi-Agent AI Simulation.

All future systems remain modular and optional where appropriate, preserving the cozy single-player core while enabling progressive expansion into a living multi-agent economy and isolated SADE integration.

---

## Approved Sprint Sequence

- **KF-00: Architecture audit** *(Closed)*
  - Baseline inventory of v1.4 (`index.html`, `README.md`, `_headers`), defect discovery, save-format review, and architectural boundary definition.
- **KF-01: Foundation integrity and CI** *(Closed — Verified Production Baseline `431a463ca027e1387b503bb70892fe129614c38c`, `index.html` SHA-256 `d85319e2578554b69f26c61346a65857415bd0a050bfecd03cdc8b4aecd3f091`)*
  - Preserved 100% of existing Turkish UI, cozy aesthetics, audio, economy, progression, animals, workshop, upgrades, evolution, and prestige.
  - Fixed boot-time `save()` / `processOffline()` ordering defect, introduced `schemaVersion: 2` with `ciftlik-v1` migration, XSS/control-byte guards, corrupt-save preservation, catalog reconstruction, 15 regression tests, and Chromium smoke CI.
- **KF-02: Modular simulation core** *(Closed — Verified Production Commit `0c533aa669581273a2e9d620ba5a1c1b67ef9660`; 83/83 unit & regression tests, 118/118 persistence comparisons, GitHub Actions, Chrome smoke, and live Cloudflare verification passed)*
  - **KF-02A: Pure domain rules** *(Closed — `ce9a79cbf0d00f1de16c422ad999e2d05bdcf175`)* — Extracted 27 pure domain functions into `src/core/rules.mjs`.
  - **KF-02B.1: Basic action transitions** *(Closed — `8ee28400bf48f1d6229f84ac034c69fab992a242`)* — Extracted 8 pure basic actions into `src/core/actions.mjs`.
  - **KF-02B.2a: Connected economic actions** *(Closed — `6c0b303194606cd973b1be412178729f7e0c8958`)* — Extracted staged harvest primitives, market sales, farmer/bulk fulfillment, and workshop crafting into `src/core/economy-actions.mjs`.
  - **KF-02B.2b: Progression, quests, achievements, evolution, prestige, and daily rewards** *(Closed — `64ab84ed99f01fbaf95e7a3db08c2d0d07eeae13`)* — Extracted progression/quest/achievement/evolution/prestige/daily transitions into `src/core/progression-actions.mjs` and fixed sparse generated-ID collision in `evolve()`.
  - **KF-02C.1: Environmental world simulation** *(Closed — `9f050fae1f81d985fa86b19d1700f524b1f94571`)* — Extracted season cycle, `rollHot`, weather/critter events, online animal production, passive income, and offline catch-up into `src/core/world-actions.mjs`.
  - **KF-02C.2: Automatic farming & NPC order scheduling** *(Closed — `6df8f7ca4f0f31ae397d5573bda7b9650cd9a32c`)* — Extracted Kâhya auto-farming and farmer/bulk order scheduling into `src/core/scheduler-actions.mjs`.
  - **KF-02C.3: Persistence, save state, migration and catalog reconstruction** *(Closed — `0c533aa669581273a2e9d620ba5a1c1b67ef9660`)* — Extracted pure save creation, v1→v2 validation/migration, UTF-8 Base64/JSON coding, and catalog reconstruction into `src/core/save-state.mjs` and injectable storage I/O into `src/adapters/storage-adapter.mjs`.
- **KF-UX: Visual Identity, Pastoral Audio & Cozy Interface Evolution** *(In Progress — Split into KF-UX.1 / KF-UX.2 / KF-UX.3 / KF-UX.4)*
  - **KF-UX.1: Visual farm scene & original art identity** *(Candidate awaiting independent review; local/CI runtime & visual verification PENDING)* — Introduced 25 original local SVG art assets (`assets/farm/`) and pure art registry (`src/ui/farm-art.mjs`) covering all 11 base crops, deterministic evolved-crop fallback, distinct soil/growth/locked/greenhouse states, wooden fence & meadow courtyard, glass-roof conservatory, 4 seasonal atmospheres, light/dark parity, and zero gameplay RNG or core-module changes.
  - **KF-UX.2: Original pastoral music, natural ambience & interaction soundscape** *(Planned)* — Compose layered seasonal background music, subtle weather/nature ambience, and tactile acoustic interaction SFX aligned with the KF-UX.1 visual identity.
  - **KF-UX.3: Animals, workshop, artisan goods & village NPC art** *(Planned)* — Deliver original cohesive illustrations for hen/cow/beehive habitats, workshop recipes, artisan jars/pastries, and village farmer/merchant portraits.
  - **KF-UX.4: Cozy HUD, panel hierarchy & tactile polish** *(Planned)* — Refine desktop/mobile layout ergonomics, feedback micro-interactions, seasonal transitions, and accessibility polish across tabs and modals.
- **KF-03: Deterministic world simulation**
  - Decouple wall-clock epoch timestamps into deterministic simulation ticks, seeded PRNG, separate cosmetic vs. gameplay RNG, and enable replayable world state transitions.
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
