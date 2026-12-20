# Küçük Çiftlik — Engineering Roadmap

[Vision](VISION.md) · [Current status](PROJECT_STATE.md) · [Open work](BACKLOG.md) · [Decisions](DECISIONS.md)

This page summarizes the technical stages. Proposed fixes are tracked in the backlog. Only the project status page records the latest verification and deployment evidence.

## Completed

- **KF-00: Architecture audit**
- **KF-01: Foundation integrity and CI** (`431a463ca027e1387b503bb70892fe129614c38c`)
- **KF-02: Modular simulation core** (`0c533aa669581273a2e9d620ba5a1c1b67ef9660`)
- **KF-UX.1: Visual farm scene** (`4af21962dde229e04808e97992a57bf9cba6ffe7`)
- **KF-UX.2: Music, ambience and interaction sound** (`af742541a6bc9c1cf7489c6d26cfcaaab1884a62`)
- **KF-UX.3: Animals, workshop, portraits and visual feedback** (`71a6fe7b22110d1fc1a210e050a5cb1d84ddf3f5`)
- **KF-UX.4: HUD, panel hierarchy and polish** (`2c361ee1f4c15dbc1a2600e80beb5a7930c042d2`)
- **KF-UX.5A–5C: Steward automation, production-aware orders, quest variety** ([ca73a65](https://github.com/alperkaraca/kucuk-ciftlik/commit/ca73a65c4bf4120244e51924d0480e8f23bdb64b))
- **KF-UX.5D–5E: Economy and save feedback, order capacity**
- **KF-DOC.2: Publish filter and documentation scope**

## Next

- **KF-03: Deterministic world simulation.** Decouple wall-clock timestamps into deterministic simulation ticks with a seeded PRNG, separate cosmetic and gameplay randomness, and make world state transitions replayable.
