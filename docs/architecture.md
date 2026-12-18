# Küçük Çiftlik — Architecture (KF-UX.3 Closed → KF-UX.4 Cozy HUD, Panel Hierarchy & Tactile Polish)

## 1. Current Architecture

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages across 13 native ES modules (`src/core/*.mjs`, `src/adapters/storage-adapter.mjs`, `src/ui/farm-art.mjs`, `src/ui/farm-music.mjs`, `src/ui/farm-audio.mjs`, `src/ui/farm-world-art.mjs`, `src/ui/farm-hud.mjs`), 51 local vector art assets (`assets/farm/**/*.svg`), `index.html`, and `_headers`. No bundler, framework, CDN asset dependency, paid API, or runtime npm package is required.

### Layered Dependency Diagram

```text
+--------------------------------------------------------------------------------------------------------+
|  Presentation & Application Shell: index.html                                                          |
|  - Classic <script>: window.__KF_INIT_APP__(rules, actions, econ, prog, world, sched,                  |
|                                             saveState, storageAdapter, farmArt,                        |
|                                             farmAudio, farmMusic, farmWorldArt, farmHud)               |
|  - Native <script type="module">: imports all 13 production ES modules                                 |
|  - Responsive workspace (.workspace-grid): 2-column desktop (>=1024px) / 1-column mobile (<1024px)     |
|  - Cozy HUD bar, WAI-ARIA tablist, keyboard navigation, accessible modal focus & Escape lifecycle      |
+--------------------------------------------------------------------------------------------------------+
        |                                         |                                       |
        v                                         v                                       v
+----------------------------------+  +------------------------------------+  +------------------------+
| Presentation Layer (src/ui/)     |  | Pure Core Layer (KF-02 — Frozen)   |  | Adapter Layer          |
| - farm-art.mjs       (KF-UX.1)   |  | - rules.mjs                        |  | src/adapters/          |
| - farm-music.mjs     (KF-UX.2)   |  | - actions.mjs                      |  | storage-adapter.mjs    |
| - farm-audio.mjs     (KF-UX.2)   |  | - economy-actions.mjs              |  | (KF-02C.3 — Frozen)    |
| - farm-world-art.mjs (KF-UX.3)   |  | - progression-actions.mjs          |  +------------------------+
| - farm-hud.mjs       (KF-UX.4)   |  | - world-actions.mjs                |
|   -> layout profiles, ARIA tab   |  | - scheduler-actions.mjs            |
|      keyboard nav, modal a11y    |  | - save-state.mjs                   |
+----------------------------------+  +------------------------------------+
```

---

## 2. KF-UX.4 Cozy HUD, Responsive Layout & Accessibility (`src/ui/farm-hud.mjs`)

### Responsive Workspace Strategy (320px → 1440px)
- **Single Source DOM:** Zero duplicated controls or element IDs. All existing IDs (`#field`, `#tools`, `#quickbar`, `#inv`, `#farmers`, `#recipes`, `#quests`, `#shop`, etc.) remain unique.
- **No Horizontal Overflow Masking:** Removed `overflow-x: hidden` from `body`; every grid track uses `minmax(0, ...)` and responsive typography/spacing so `documentElement.scrollWidth <= window.innerWidth` holds genuinely at `320`, `390`, `430`, `768`, `1024`, `1280`, and `1440px`.
- **Desktop Two-Column Focus (`>= 1024px`, `1280px`, `1440px`):** `.workspace-grid` keeps the illustrated farm courtyard, seed dock (`.seed-dock` with 6-column `#tools` eliminating inner scrolling for base seeds), quickbar, greenhouse, and status message in the primary left `.farm-column`, while positioning sticky tabs and `.panel-surface` management panels in the right `.panel-column`.
- **Tablet & Mobile Single-Column (`768px`, `430px`, `390px`, `320px`):** Preserves the natural top-to-bottom single-column flow with touch-friendly button heights, responsive quickbar (`.quickbar.has-auto`), and compact 320px card/slider spacing.

### HUD Hierarchy & Accessibility
- **Cozy HUD Strip (`header.hud-bar` + `.hud-status`):** Groups coins, daily bonus, audio toggles, and settings in a framed bar, followed by level/XP progress, seasonal pill, active world event banner, and hot-market banner.
- **WAI-ARIA Tablist & Segmented Controls:** All 4 tabs expose `id="tabbtn-*"`, `aria-controls`, `aria-selected`, roving `tabindex` (`0` / `-1`), and `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard switching via `farmHud.resolveTabKeyTarget`; panels carry `role="tabpanel"`, `aria-labelledby`, and `hidden`. All segmented filters and toggles keep `aria-pressed` synchronized.
- **Accessible Modal Lifecycle (`createModalA11yController`):** Manages `aria-hidden`, initial focus, `Tab`/`Shift+Tab` focus wrapping, `Escape` dismissal (including `welcomeModal` persistence), and focus restoration to the triggering button across all 4 modals.
- **Zero Gameplay Impact:** `farm-hud.mjs` consumes zero `Math.random()`, zero `Date.now()`, and zero `localStorage`. All historical panel HTML contracts verified by `scripts/ux3-visual-parity.mjs` remain intact.

---

## 3. Protected Boundaries & Compatibility

- **Frozen Files (Byte-Identical to KF-UX.3-R1 `71a6fe7b22110d1fc1a210e050a5cb1d84ddf3f5`):** All 7 `src/core/` modules, `src/adapters/storage-adapter.mjs`, all 4 previous `src/ui/` modules (`farm-art.mjs`, `farm-audio.mjs`, `farm-music.mjs`, `farm-world-art.mjs`), all 51 local SVG assets, all 108 previous tests, all 6 historical comparison/parity scripts, `scripts/check-syntax.mjs`, and `_headers`.
- **Save & Audio Preferences:** `ciftlik-v1` (`schemaVersion: 2`) and `ciftlik-audio-v1` remain completely unchanged.
- **Next Stages:** KF-03 (deterministic world simulation, seeded PRNG, cosmetic vs. gameplay RNG split), followed by KF-04–KF-17+ including future isolated SADE Farm Adapter (KF-10) and SADE Farm Lab (KF-11). SocraTest and SADE Core remain untouched.
