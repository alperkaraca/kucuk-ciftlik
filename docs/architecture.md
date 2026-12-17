# Küçük Çiftlik — Architecture (KF-02 Closed → KF-UX.1 Visual Farm Scene & Original Art Identity)

## 1. Current Architecture

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages across 9 native ES modules (`src/core/*.mjs`, `src/adapters/storage-adapter.mjs`, `src/ui/farm-art.mjs`), 25 local vector art assets (`assets/farm/**/*.svg`), `index.html`, and `_headers`. No bundler, framework, paid external service, or runtime npm dependency is required.

### Layered Dependency Diagram

```text
+----------------------------------------------------------------------------------------------+
|  Presentation & Application Shell: index.html                                                |
|  - Classic <script>: window.__KF_INIT_APP__(rules, actions, econ, prog, world, sched,        |
|                                             saveState, storageAdapter, farmArt)              |
|  - Native <script type="module">: imports all 9 production ES modules                        |
|  - Pastoral 2D/2.5D farm courtyard (.farm-stage, .fence-rail, .gh-conservatory)              |
|  - Signature-cached plot DOM updates (zero innerHTML thrashing per tick)                     |
+----------------------------------------------------------------------------------------------+
       |                                      |                                      |
       v                                      v                                      v
+---------------------------+  +------------------------------------+  +---------------------------+
| Presentation Art Layer    |  | Pure Core Layer (KF-02 — Frozen)   |  | Injectable Adapter Layer  |
| src/ui/farm-art.mjs       |  | src/core/rules.mjs                 |  | src/adapters/             |
| (KF-UX.1 — Pure, 0 RNG)   |  | src/core/actions.mjs               |  | storage-adapter.mjs       |
| -> assets/farm/crops/*    |  | src/core/economy-actions.mjs       |  | (KF-02C.3 — Frozen)       |
| -> assets/farm/stages/*   |  | src/core/progression-actions.mjs   |  +---------------------------+
| -> assets/farm/textures/* |  | src/core/world-actions.mjs         |
| -> assets/farm/critters/* |  | src/core/scheduler-actions.mjs     |
+---------------------------+  | src/core/save-state.mjs            |
                               +------------------------------------+
```

---

## 2. KF-UX.1 Visual Farm Scene & Original Art Architecture

### Local Art Assets (`assets/farm/`, 25 Static SVG Files)
- **11 Base Crop Sprites (`assets/farm/crops/*.svg`):** Original warm-palette 2D/2.5D storybook illustrations for `wheat`, `carrot`, `pumpkin`, `strawberry`, `corn`, `tomato`, `eggplant`, `grape`, `pineapple`, `mango`, and `melon`.
- **Dynamic Evolved Crop Fallback (`assets/farm/crops/generated-fallback.svg`):** Botanical golden-wreath medallion tinted deterministically via non-RNG DJB2 hashing (`hashStringDeterministic`) and paired with the crop's escaped emoji crest.
- **4 Growth Stage & Tool Sprites (`assets/farm/stages/*.svg`):** `seed.svg` (tilled mound & sprout), `mid.svg` (leafy growing plant), `locked.svg` (wild meadow tuft, boundary stake & padlock), and `water-can.svg` (watering can tool).
- **6 Ground & Structure Textures (`assets/farm/textures/*.svg`):** `soil-dry.svg` (plowed furrows), `soil-wet.svg` (darkened moist earth with dew sheen), `soil-gh.svg` (cedar-trimmed conservatory soil with glass glint), `meadow-turf.svg` (grass & wildflowers), `wood-fence.svg` (perimeter timber rail), and `gh-canopy.svg` (pitched conservatory glass roof).
- **3 Critter Sprites (`assets/farm/critters/*.svg`):** `crow.svg`, `butterfly.svg`, and `mole.svg`.

### Presentation Purity & Performance Rules
- `src/ui/farm-art.mjs` is strictly pure: zero `Math.random()`, zero `Date.now()`, zero `localStorage`, zero state mutations, and zero gameplay rule duplication.
- All 7 modules in `src/core/` and `src/adapters/storage-adapter.mjs` remain byte-identical to KF-02 production commit `0c533aa669581273a2e9d620ba5a1c1b67ef9660`.
- Plot DOM nodes are allocated once in `buildField()` / `buildGreenhouse()` with direct element references (`cellParts`, `ghParts`) and updated only when the plot signature (`cellSig[i]` / `ghSig[i]`) changes, avoiding DOM thrashing during the 300 ms loop.
- Four seasons (`data-season="spring|summer|autumn|winter"`), light/dark theme (`data-theme`), touch drag (`touch-action: none`), keyboard focus outlines, Turkish `aria-label` descriptions, and `@media (prefers-reduced-motion: reduce)` are all supported.

---

## 3. Audio-Visual Alignment Plan for KF-UX.2 (Documentation Only — Audio Unchanged in KF-UX.1)

The existing Web Audio API implementation in `index.html` is intentionally untouched in KF-UX.1. The following mapping guides KF-UX.2 acoustic & pastoral audio design so sound matches the new visual identity:

| Visual Element / State (KF-UX.1) | Planned Acoustic & Pastoral Audio Pairing (KF-UX.2) |
|---|---|
| **Spring (`data-season="spring"`)** — blossom petals, bright meadow | Warm acoustic guitar / harp arpeggio in major pentatonic + soft morning songbird bed |
| **Summer (`data-season="summer"`)** — sunbeams, lush golden fields | Gentle marimba / plucked folk melody + faint breeze & cicada ambience |
| **Autumn (`data-season="autumn"`)** — amber leaves, harvest warmth | Mellow wooden flute / cello drone + crisp leaf rustle texture |
| **Winter (`data-season="winter"`)** — frost palette, glowing barn window | Celesta / music-box chimes + hearth crackle & soft wind |
| **Rain Event (`body.rain`)** — slanted rain drops, darkened sky | Soft filtered rain patter + muted BGM low-pass warmth |
| **Fair Event (`body.fair`)** — golden sunlit fair tint | Lively acoustic folk chord lift + distant market bell |
| **Soil Dry → Wet (`soil-dry` → `soil-wet`)** — water-can splash & dew | Soft water-pour trickle + ceramic/metal can resonance |
| **Seed / Harvest (`seed` → `ripe`)** — earthy sprout & golden shimmer | Soft soil pat on plant; crisp leafy rustle + warm wooden chime on ripe harvest |
| **Greenhouse (`gh-conservatory`)** — glass canopy & cedar beds | Subtle airy glass-bell harmonic overtone on plant/harvest |
| **Critters (`crow`, `butterfly`, `mole`)** — perched SVG critters | Crow caw + wing flutter; sparkling harp glissando for butterfly; soft dirt burrow thump for mole |

---

## 4. Save Format (`ciftlik-v1`, Schema v2 — Unchanged)

- Storage key `ciftlik-v1`, `schemaVersion: 2`, legacy v1 migration, corrupt-save protection, offline catch-up limits, and catalog reconstruction remain completely unchanged.

---

## 5. Remaining Technical Debt & Future Boundaries

- **KF-UX.2 / KF-UX.3 / KF-UX.4:** Pastoral audio overhaul, animal/workshop/NPC visual illustrations, and HUD/panel layout cohesion.
- **KF-03:** Deterministic world simulation, seeded PRNG, and separation of cosmetic RNG (`confetti()`) from gameplay RNG.
- **KF-10 / KF-11:** Isolated **SADE Farm Adapter** and **SADE Farm Lab**; SocraTest and SADE Core remain strictly untouched.
