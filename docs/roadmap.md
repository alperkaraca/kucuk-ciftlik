# Küçük Çiftlik — Engineering Roadmap

**Vision:** Cozy Farming × Business Tycoon × Living World × Multi-Agent AI Simulation.

All future systems remain modular and optional where appropriate, preserving the cozy single-player core while enabling progressive expansion into a living multi-agent economy and isolated SADE integration.

---

## Approved Sprint Sequence

- **KF-00: Architecture audit** *(Closed)*
  - Baseline inventory of v1.4 (`index.html`, `README.md`, `_headers`), defect discovery, save-format review, and architectural boundary definition.
- **KF-01: Foundation integrity and CI** *(Closed — Verified Production Baseline `431a463ca027e1387b503bb70892fe129614c38c`, `index.html` SHA-256 `d85319e2578554b69f26c61346a65857415bd0a050bfecd03cdc8b4aecd3f091`)*
  - Fixed boot-time `save()` / `processOffline()` ordering defect, introduced `schemaVersion: 2` with `ciftlik-v1` migration, XSS/control-byte guards, corrupt-save preservation, catalog reconstruction, 15 regression tests, and Chromium smoke CI.
- **KF-02: Modular simulation core** *(Closed — Verified Production Commit `0c533aa669581273a2e9d620ba5a1c1b67ef9660`; 83/83 unit & regression tests, 118/118 persistence comparisons, GitHub Actions, Chrome smoke, and live Cloudflare verification passed)*
  - **KF-02A:** Pure domain rules (`src/core/rules.mjs`, `ce9a79cbf0d00f1de16c422ad999e2d05bdcf175`) — Closed.
  - **KF-02B.1:** Basic action transitions (`src/core/actions.mjs`, `8ee28400bf48f1d6229f84ac034c69fab992a242`) — Closed.
  - **KF-02B.2a:** Connected economic actions (`src/core/economy-actions.mjs`, `6c0b303194606cd973b1be412178729f7e0c8958`) — Closed.
  - **KF-02B.2b:** Progression, quests, achievements, evolution, prestige & daily rewards (`src/core/progression-actions.mjs`, `64ab84ed99f01fbaf95e7a3db08c2d0d07eeae13`) — Closed.
  - **KF-02C.1:** Environmental world simulation (`src/core/world-actions.mjs`, `9f050fae1f81d985fa86b19d1700f524b1f94571`) — Closed.
  - **KF-02C.2:** Auto-farming & NPC order scheduling (`src/core/scheduler-actions.mjs`, `6df8f7ca4f0f31ae397d5573bda7b9650cd9a32c`) — Closed.
  - **KF-02C.3:** Persistence, save state, migration & catalog reconstruction (`src/core/save-state.mjs`, `src/adapters/storage-adapter.mjs`, `0c533aa669581273a2e9d620ba5a1c1b67ef9660`) — Closed.
- **KF-UX: Visual Identity, Pastoral Audio & Cozy Interface Evolution** *(In Progress — Awaiting KF-UX.4 independent review before closure)*
  - **KF-UX.1: Visual farm scene & original art identity** *(Closed — Verified Production Commit `4af21962dde229e04808e97992a57bf9cba6ffe7`; 87/87 tests, 645/645 parity scenarios, 35/35 live Cloudflare file equality, 25 original SVG assets, Chrome smoke & live owner check passed)* — Delivered 25 local 2D/2.5D farm SVGs, `src/ui/farm-art.mjs`, seasonal scene atmosphere, courtyard & conservatory greenhouse.
  - **KF-UX.2: Original pastoral music, natural ambience & interaction soundscape** *(Closed — Verified Production Commit `af742541a6bc9c1cf7489c6d26cfcaaab1884a62`; R1 verified with 98/98 automated tests, 645/645 behavioral parity scenarios, 2 GitHub CI runs, 37/37 live Cloudflare file byte equality, and real Chrome/listening review)* — Delivered `src/ui/farm-music.mjs`, `src/ui/farm-audio.mjs`, 4 seasonal 56–77s arrangements, natural ambience, distinct acoustic SFX, and separate `ciftlik-audio-v1` preferences.
  - **KF-UX.3: Animals, workshop, artisan goods, NPC portraits & visual feedback** *(Closed — Verified Production Commit `71a6fe7b22110d1fc1a210e050a5cb1d84ddf3f5`; R1 verified with 108/108 automated tests, historical parity wrapper, GitHub Actions, Chrome smoke, and live production verification)* — Delivered 26 original local SVG assets (`assets/farm/animals/`, `assets/farm/products/`, `assets/farm/npcs/`), `src/ui/farm-world-art.mjs`, unified Market/Inventory/Animals/Workshop visuals, and reduced-motion-safe GPU feedback.
  - **KF-UX.4: Cozy HUD, panel hierarchy & tactile polish** *(Candidate awaiting independent review; local/CI runtime & multi-viewport visual verification PENDING)* — Delivered responsive two-column desktop (`>= 1024px`) / single-column mobile workspace without DOM duplication or `overflow-x: hidden` masking, polished HUD/panel hierarchy across `320–1440px`, WAI-ARIA tablist keyboard navigation, accessible modal focus/Escape lifecycle (`src/ui/farm-hud.mjs`), and extended multi-viewport browser smoke checks.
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
