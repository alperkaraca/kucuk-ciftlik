# Küçük Çiftlik — Architecture (KF-UX.2-R1 Closed → KF-UX.3 Animals, Workshop, NPC Art & Visual Feedback)

## 1. Current Architecture

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages across 12 native ES modules (`src/core/*.mjs`, `src/adapters/storage-adapter.mjs`, `src/ui/farm-art.mjs`, `src/ui/farm-music.mjs`, `src/ui/farm-audio.mjs`, `src/ui/farm-world-art.mjs`), 51 local vector art assets (`assets/farm/**/*.svg`: 25 from KF-UX.1 + 26 from KF-UX.3), `index.html`, and `_headers`. No bundler, framework, CDN asset dependency, paid API, or runtime npm package is required.

### Layered Dependency Diagram

```text
+------------------------------------------------------------------------------------------------------+
|  Presentation & Application Shell: index.html                                                        |
|  - Classic <script>: window.__KF_INIT_APP__(rules, actions, econ, prog, world, sched,                |
|                                             saveState, storageAdapter, farmArt,                      |
|                                             farmAudio, farmMusic, farmWorldArt)                      |
|  - Native <script type="module">: imports all 12 production ES modules                               |
|  - Pastoral courtyard, conservatory greenhouse, illustrated market/inventory/workshop/animals/NPCs   |
+------------------------------------------------------------------------------------------------------+
        |                                         |                                       |
        v                                         v                                       v
+----------------------------------+  +------------------------------------+  +------------------------+
| Presentation Layer (src/ui/)     |  | Pure Core Layer (KF-02 — Frozen)   |  | Adapter Layer          |
| - farm-art.mjs       (KF-UX.1)   |  | - rules.mjs                        |  | src/adapters/          |
|   -> 25 farm scene SVGs          |  | - actions.mjs                      |  | storage-adapter.mjs    |
| - farm-music.mjs     (KF-UX.2)   |  | - economy-actions.mjs              |  | (KF-02C.3 — Frozen)    |
| - farm-audio.mjs     (KF-UX.2)   |  | - progression-actions.mjs          |  +------------------------+
| - farm-world-art.mjs (KF-UX.3)   |  | - world-actions.mjs                |
|   -> 26 animal/product/NPC SVGs  |  | - scheduler-actions.mjs            |
|   -> reduced-motion fx lifecycle |  | - save-state.mjs                   |
+----------------------------------+  +------------------------------------+
```

---

## 2. KF-UX.3 Living Village & Production Visual Identity (`src/ui/farm-world-art.mjs`)

### 26 Original Local SVG Assets (`assets/farm/`)
- **Animals & Habitats (`assets/farm/animals/` — 3 SVGs):**
  - `hen-coop.svg` (wooden coop, straw nest, speckled hen, eggs)
  - `cow-barn.svg` (red timber barn corner, pasture rail, spotted dairy cow with brass bell)
  - `bee-hive.svg` (woven straw skep on wooden stand, wildflowers, striped honeybees)
- **Workshop & Artisan Products (`assets/farm/products/` — 14 SVGs):**
  - 12 base goods: `egg.svg`, `milk.svg`, `honey.svg`, `omelet.svg`, `butter.svg`, `cheese.svg`, `cake.svg`, `gozleme.svg`, `icecream.svg`, `honeycake.svg`, `parfait.svg`, `pie.svg`.
  - 2 deterministic dynamic fallbacks: `artisan-jar.svg` (`Reçeli`, `Suyu`, `Sosu`, `Şurubu`, `Çayı`) and `artisan-bakery.svg` (`Turtası`, `Dondurması`, `Keki`), tinted deterministically via DJB2 hash (`--art-hue`) and paired with the product's escaped emoji crest.
- **Village Farmer & Merchant NPC Portraits (`assets/farm/npcs/` — 9 SVGs):**
  - 5 village farmers: `ayse-teyze.svg`, `hasan-usta.svg`, `zeynep.svg`, `veli-amca.svg`, `elif.svg`.
  - 3 bulk merchants: `tuccar-cemil.svg`, `tuccar-selma.svg`, `tuccar-murat.svg`.
  - 1 safe deterministic fallback: `npc-fallback.svg`.

### Cohesive Screen Usage & Visual Feedback Lifecycle
- **Consistent Multi-Screen Mapping:** `renderAnimals`, `renderRecipes`, and `renderMarket` (`#inv` & `#farmers`) share `farmArt.getCropVisual` and `farmWorldArt.getProductVisual` / `getInventoryItemVisual` / `getAnimalHabitatVisual` / `getNpcPortraitVisual` while preserving signature-cached rendering (`henSig`, `cowSig`, `beeSig`, `recSig`, `sig`).
- **Natural GPU-Composited Feedback (`createFeedbackController`):** Provides short, organic `transform`/`opacity` pulses and bounded `.fx-burst` rings (`MAX_FEEDBACK_BURSTS = 12`) synced with existing `sfx` calls (`plant`, `water`, `harvest`, `collect`, `craft`, `reward`, `unlock`). Respects `prefers-reduced-motion: reduce`, clears feedback on tab hiding, preserves active pulse classes through signature-based re-renders, and cleans up all timers/nodes on completion and `destroy()`, consumes zero `Math.random()` / `Date.now()`, and never touches `.pop` nodes.

---

## 3. Protected Boundaries & Compatibility Notes

- **Frozen Files (Byte-Identical to KF-UX.2-R1 `af742541a6bc9c1cf7489c6d26cfcaaab1884a62`):** All 7 `src/core/` modules, `src/adapters/storage-adapter.mjs`, `src/ui/farm-art.mjs`, `src/ui/farm-audio.mjs`, `src/ui/farm-music.mjs`, all 25 KF-UX.1 SVGs, all 98 previous tests, all 4 historical KF-02 comparison scripts, `scripts/check-syntax.mjs`, and `_headers`.
- **Save Compatibility:** `ciftlik-v1` (`schemaVersion: 2`) and `ciftlik-audio-v1` remain completely unchanged.
- **Historical KF-02 Comparison Scripts Note:** The 4 preserved KF-02 comparison scripts are kept byte-identical; note that `compare-progression-baseline.mjs` and `compare-scheduler-baseline.mjs` snapshot raw `innerHTML` of `#inv`, `#recipes`, and `#farmers`, which KF-UX.3 intentionally upgrades from emoji-only strings to illustrated SVG markup while keeping the underlying game state, catalogs, RNG draws, `.pop` snapshots, and serialized saves unchanged. Use `node scripts/compare-ux3-baseline.mjs progression|scheduler <historical-baseline-dir>` for these two audits. The adapter validates exact new art fragments (including item identity, accessible labels and ingredient quantities) and translates only those fragments back to legacy HTML, preserving price, stock, order, controls, and disabled-state comparisons. The wrapper verifies the historical scenario source SHA-256; neither historical script is modified. The persistence and world scripts run unchanged. Independent R1 audit: 645/645 scenarios passed (356 progression, 108 scheduler, 118 persistence, 63 world). R1 retains visible market item names and complete accessible sale labels.
- **Next Stages:** KF-UX.4 (cozy HUD, panel hierarchy & tactile polish), KF-03 (deterministic world simulation & seeded PRNG), and future KF-10/KF-11 isolated SADE Farm Adapter & Lab (SocraTest and SADE Core untouched).
