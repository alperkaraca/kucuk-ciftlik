# Küçük Çiftlik — Engineering Roadmap

[Vision](VISION.md) · [Current status](PROJECT_STATE.md) · [Open work](BACKLOG.md) · [Decisions](DECISIONS.md)

This is the primary roadmap. The numbered sequence below describes the long-term direction. Proposed fixes before KF-03 are tracked in the backlog. Only the project status page records the latest verification and deployment evidence.

All future systems remain modular and optional where appropriate, preserving the cozy single-player core while enabling progressive expansion into a living multi-agent economy and isolated SADE integration.

---

## Approved Sprint Sequence

- **KF-00: Architecture audit** *(Closed)*
- **KF-01: Foundation integrity and CI** *(Closed — `431a463ca027e1387b503bb70892fe129614c38c`)*
- **KF-02: Modular simulation core** *(Closed — `0c533aa669581273a2e9d620ba5a1c1b67ef9660`; KF-02A, KF-02B.1, KF-02B.2a, KF-02B.2b, KF-02C.1, KF-02C.2, KF-02C.3)*
- **KF-UX: Visual Identity, Pastoral Audio, Cozy Interface & Smart Farm Ergonomics** *(In Progress)*
  - **KF-UX.1: Visual farm scene & original art identity** *(Closed — `4af21962dde229e04808e97992a57bf9cba6ffe7`)*
  - **KF-UX.2: Original pastoral music, natural ambience & interaction soundscape** *(Closed — `af742541a6bc9c1cf7489c6d26cfcaaab1884a62`)*
  - **KF-UX.3: Animals, workshop, artisan goods, NPC portraits & visual feedback** *(Closed — `71a6fe7b22110d1fc1a210e050a5cb1d84ddf3f5`)*
  - **KF-UX.4: Cozy HUD, panel hierarchy & tactile polish** *(Closed — Verified Production Commit `2c361ee1f4c15dbc1a2600e80beb5a7930c042d2`; 114/114 tests, 645/645 parity scenarios, GitHub Actions #23 & #24, 65/65 live Cloudflare byte equality, live user review)*
  - **KF-UX.5A + KF-UX.5A.1: Smart farm automation, reliable Steward & hardening** *(Verified — 126/126 tests + Chromium smoke)* — Upgraded Steward capacities (Sv. 1–3), explicit `fieldPlan` plot quotas, separate greenhouse opt-in, `plantPaused`, minimum coin reserve guard, prestige quota clamping, keyboard plot activation (`Enter`/`Space`), `_headers` module cache rules, and unified `scripts/run-all-tests.mjs`.
  - **KF-UX.5B: Production-aware customer orders** *(Verified — 133/133 tests + Chromium smoke)* — Production profile (`getFarmProductionProfile`), window feasibility capping (`estimateItemFeasibleQuantity`), bounded-idle weighted selection (`computeOrderItemWeight` / `pickWeightedItem`), workshop readiness lift (`0.35 → 0.50`), and active-crop bulk eligibility.
  - **KF-UX.5C: Quest variety, economy & progression balance** *(Implemented in [ca73a65](https://github.com/alperkaraca/kucuk-ciftlik/commit/ca73a65c4bf4120244e51924d0480e8f23bdb64b). See [verification scope](PROJECT_STATE.md).)* — Added animal `collect` and workshop `craft` quest types (manual collection, Steward collection and manual crafting), `incomeMultiplier`-scaled quest rewards, production-aware harvest/craft quest weighting, `schemaVersion: 2` validation, and O(log L) `playerLevel(xp)`.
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
