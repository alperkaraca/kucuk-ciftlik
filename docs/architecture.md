# Küçük Çiftlik — Architecture (KF-UX.1 Closed → KF-UX.2 Pastoral Audio & Ambience)

## 1. Current Architecture

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages across 11 native ES modules (`src/core/*.mjs`, `src/adapters/storage-adapter.mjs`, `src/ui/farm-art.mjs`, `src/ui/farm-music.mjs`, `src/ui/farm-audio.mjs`), 25 local vector art assets (`assets/farm/**/*.svg`), `index.html`, and `_headers`. No bundler, framework, CDN audio dependency, paid API, or runtime npm package is required.

### Layered Dependency Diagram

```text
+--------------------------------------------------------------------------------------------------+
|  Presentation & Application Shell: index.html                                                    |
|  - Classic <script>: window.__KF_INIT_APP__(rules, actions, econ, prog, world, sched,            |
|                                             saveState, storageAdapter, farmArt,                  |
|                                             farmAudio, farmMusic)                                |
|  - Native <script type="module">: imports all 11 production ES modules                           |
|  - Pastoral 2D/2.5D courtyard, signature-cached DOM updates, Turkish Settings modal              |
+--------------------------------------------------------------------------------------------------+
        |                                       |                                       |
        v                                       v                                       v
+------------------------------+  +------------------------------------+  +------------------------+
| Presentation Layer (src/ui/) |  | Pure Core Layer (KF-02 — Frozen)   |  | Adapter Layer          |
| - farm-art.mjs   (KF-UX.1)   |  | - rules.mjs                        |  | src/adapters/          |
|   -> assets/farm/**/*.svg    |  | - actions.mjs                      |  | storage-adapter.mjs    |
| - farm-music.mjs (KF-UX.2)   |  | - economy-actions.mjs              |  | (KF-02C.3 — Frozen)    |
|   -> 4 seasonal themes       |  | - progression-actions.mjs          |  +------------------------+
| - farm-audio.mjs (KF-UX.2)   |  | - world-actions.mjs                |
|   -> Web Audio synthesis,    |  | - scheduler-actions.mjs            |
|      ambience, SFX & buses   |  | - save-state.mjs                   |
+------------------------------+  +------------------------------------+
```

---

## 2. KF-UX.2 Pastoral Music, Natural Ambience & Interaction Soundscape

### Original Musical Composition (`src/ui/farm-music.mjs`)
- Pure data module with zero DOM, Web Audio, `Date.now()`, or `Math.random()` access.
- Built around an original 5-note rising-and-settling pastoral motif (`MAIN_MOTIF_INTERVALS = [0, 4, 7, 2, 4, 0]`) expanded into four full 128-step (`A – A' – B – C`) seasonal arrangements:
  - **İlkbahar (`spring` — "Bahar Uyanışı"):** F Major, `460 ms/step` (**~58.9 s**), felt piano lead, plucked strings harmony, warm bass, airy pad.
  - **Yaz (`summer` — "Sıcak Yaz İkindisi"):** G Major, `440 ms/step` (**~56.3 s**), warm nylon acoustic guitar lead, wooden marimba accents, relaxed bass, gentle pad.
  - **Sonbahar (`autumn` — "Altın Yapraklar"):** D Minor / F Major, `520 ms/step` (**~66.6 s**), mellow wooden flute lead, soft guitar harmony, warm cello bass, nostalgic pad.
  - **Kış (`winter` — "Kar Altında Dinginlik"):** C Major / A Minor 9, `600 ms/step` (**~76.8 s**), sparse crystalline celesta lead, felt piano chords, deep quiet bass, spacious breathing silences.

### Synthesis, Ambience & Lifecycle Engine (`src/ui/farm-audio.mjs`)
- **Zero Gameplay Contamination:** Uses an isolated audio-only PRNG (`createAudioPrng`, Mulberry32) and `ctx.currentTime` (never `Math.random()` or `Date.now()`). Does not alter gameplay RNG, 72-draw confetti sequence, tick timing, save order, or offline progression.
- **Independent Bus Mixing:** Master gain + dedicated `musicBus` (with warm low-pass filter and smooth crossfade on season/rain transitions), `ambienceBus` (calibrated softer than music), and `sfxBus`.
- **Natural Ambience (Read-Only World Snapshot):** Bird chirps & warm breeze (spring), subtle meadow shimmer & breeze (summer), crisp leaf rustle & breeze (autumn), quiet winter wind (winter), and gentle raindrop patter during rain events.
- **Distinct Natural Interaction SFX:** Backward-compatible `sfx` adapter (`plant`, `water`, `harvest`, `coin`, `craft`, `crow`, `levelup`, `err`) plus dedicated voices (`unlock`, `butterfly`, `mole`, `achieve`, `reward`). Enforces `MAX_CONCURRENT_VOICES = 20` and per-SFX cooldowns to bound rapid drag/bulk action overlap; perceived loudness and mix quality require listening.
- **Browser & Safari Reliability:** No `AudioContext` before trusted pointer/key/click input; resume is requested only on trusted gestures or visibility recovery, with a single pending request. Suspended contexts and hidden tabs never schedule new effects. Hidden tabs clear all layers; mute clears queued SFX, and individual layer toggles clear their own layer. Import/reset sync preferences; destroy clears all resources. Browser smoke uses trusted CDP input and requires a running context.

### Preference Storage Separation
- Game save remains `ciftlik-v1` (`schemaVersion: 2`) preserving `S.musicOn` and `S.muted` with zero schema changes.
- Extended audio preferences (`ambienceOn`, `musicVol`, `sfxVol`, `ambienceVol`) are stored separately under `ciftlik-audio-v1`, lazy-loaded on first user audio/settings interaction (zero extra boot-time `localStorage` reads), and written **only** when the user explicitly modifies a control.

---

## 3. Protected Boundaries & Remaining Technical Debt

- **Protected Files (Byte-Identical to KF-UX.1 `4af21962dde229e04808e97992a57bf9cba6ffe7`):** All 7 `src/core/` modules, `src/adapters/storage-adapter.mjs`, `src/ui/farm-art.mjs`, all 25 SVG files in `assets/farm/`, all 87 previous tests, all 4 comparison scripts, `scripts/check-syntax.mjs`, and `_headers`.
- **Subjective Listening Audit:** Automated unit and smoke tests verify structural validity, RNG isolation, lifecycle, polyphony limits, and browser wiring; human musical/acoustic listening verification remains a manual owner review step on macOS/Safari/Chrome.
- **Scheduled Next Stages:** KF-UX.3 (animals/workshop/NPC art), KF-UX.4 (HUD/panel hierarchy polish), KF-03 (deterministic world simulation, seeded PRNG, cosmetic vs. gameplay RNG split), and future KF-10/KF-11 isolated SADE Farm Adapter & Lab (SocraTest and SADE Core untouched).
