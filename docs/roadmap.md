# Küçük Çiftlik — Engineering Roadmap

**Vision:** Cozy Farming × Business Tycoon × Living World × Multi-Agent AI Simulation.

All future systems remain modular and optional where appropriate, preserving the cozy single-player core while enabling progressive expansion into a living multi-agent economy and isolated SADE integration.

---

## Approved Sprint Sequence

- **KF-00: Architecture audit**
  - Baseline inventory of v1.4 (`index.html`, `README.md`, `_headers`), defect discovery, save-format review, and architectural boundary definition.
- **KF-01: Foundation integrity and CI** *(Current Sprint)*
  - Preserve 100% of existing Turkish UI, cozy aesthetics, audio, economy, progression, animals, workshop, upgrades, evolution, and prestige.
  - Fix boot-time `save()` / `processOffline()` ordering defect and prevent reload reward duplication.
  - Introduce explicit save schema versioning (`schemaVersion: 2`) with backward-compatible `ciftlik-v1` migration, strict pre-mutation validation, XSS/control-character protection, corrupt-save preservation, and transparent persistence error reporting.
  - Guarantee clean `CROPS`/`PROD`/`RECIPES` catalog reconstruction on boot, import, and full reset.
  - Establish zero-dependency Node.js characterization/regression tests, hardened headless Chromium smoke verification, and a minimal GitHub Actions verification workflow (no deployment).
- **KF-02: Modular simulation core**
  - Extract pure simulation rules, catalogs, economy math, and persistence/migration out of `index.html` with injected clock and PRNG interfaces.
- **KF-03: Deterministic world simulation**
  - Decouple wall-clock epoch timestamps into deterministic simulation ticks, reproducible event scheduling, and replayable world state transitions.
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
