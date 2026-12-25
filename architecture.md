# Küçük Çiftlik — Architecture through KF-03C.2

[Current status](PROJECT_STATE.md) · [Design decisions](DECISIONS.md) · [Known limitations](BACKLOG.md)

This is the primary architecture reference. The deployed build and the repository revision must be verified separately.

## 1. Current Architecture

Küçük Çiftlik is a zero-dependency browser application deployed as static assets on Cloudflare Workers/Pages across 19 native ES modules (`src/core/*.mjs`, `src/adapters/storage-adapter.mjs`, `src/ui/*.mjs`), 51 local vector art assets (`assets/farm/**/*.svg`), `index.html`, and `_headers`. No bundler, framework, or runtime npm package is required (display typography uses optional Google Fonts with local system fallbacks).

---

### Action chains (KF-03C: `src/core/game-flow.mjs`, `src/core/apply-changes.mjs`)

The `*-actions.mjs` modules compute change sets without touching their input. `apply-changes.mjs` writes a change set into the live state and catalogs, and `game-flow.mjs` runs the ordered chains: XP, level up and evolution, quests, achievements, field and greenhouse harvest, sales, workshop, animals and the daily reward, and (KF-03C.1) plot and greenhouse interaction, critter rewards, bulk harvest, planting and watering, greenhouse and upgrade purchases and the new land set, and (KF-03C.2) the tick, seasons and world events, passive income, the Steward cycle and its on/off and settings, order creation and the offline return. The page keeps the 300 ms timer, rendering, the offline window and its text, and passes the selected tool and whether a plot was reached by dragging; pointer and keyboard binding, the two-click land confirmation and DOM rebuilding stay in `index.html`. Neither module uses the DOM, storage, `Date`, `Math.random` or timers.

`index.html` supplies the ports:

| Port | Contract |
| --- | --- |
| `getState()`, `getCatalogs()` | Asked on every use, because import and reset replace the state object. |
| `onCatalogGrowth()` | Rebuild the tool list while evolution is being applied. |
| `now()`, `random()` | The only clock and gameplay RNG of the chains. |
| `emit(type, data)` | Synchronous, at the exact point of the effect. Handlers read state but do not change it, read the clock, draw gameplay RNG or call back into the flow. Text, sound and effects stay in the page. |
| `commit()` | End of a player action: redraw, then save. |
| `persist(label)` | Intermediate save inside the tick (no label) and after the offline catch-up. |

A failed step is not caught or rolled back, so an error or an invalid RNG sample leaves the chain where it stopped.

One tick runs in this order with a single clock value: prune orders, season, animals, expired critter, expired event, new event, quest slots, passive income, Steward (harvest, water, replant, collect, quests), bulk order, farmer order. Harvest candidates, order creation and every save read the clock again. `tests/core-tick.test.mjs` runs a whole tick with no DOM.

State writes left in `index.html` are page preferences (tool, tab, filters, sale mode, theme, sound, guide, welcome), the save fields written by `save()`, and import and reset.

### The neighbour (KF-04.1, `src/core/npc.mjs`), shipped switched off

A rule-based NPC that draws no randomness. It keeps a small optional `npcs` block in the save (supply left, its garden and a cooldown, all counted down in one-minute periods; `p` is the last period seen and `back` appears only after a clock set back more than 24 hours) and asks for produce through the ordinary order list, marked `npc`. Its request comes on top of the farmers' places and is counted by the delivery check like any order, so it can change which later orders are drawn; a replay from the same save and timestamps still gives the same result. `decideNpc` returns a reason code; the page turns it into the sentence on the card. The switch is `NPC_ENABLED` in `index.html`: off, no block is made and nothing is drawn or written for it; an existing block only has its clock moved. Releases before KF-04.1 drop both fields and keep the farm.

### Seeded randomness (`src/core/rng.mjs`, connected in KF-03D.3)

A pure, import-free module. It holds Philox4x32-10 (Random123 v1.14.0, see `THIRD_PARTY_NOTICES.md`), six streams with fixed ids, a counter per stream that throws at 2^52 and never wraps or reseeds by itself, validation of a stored `rng` value, and the derivation of a 64-bit seed from the canonical text of an old save. `snapshotCounters()` records `alg`, `epoch`, a 64-bit digest of the seed and the counters. It is for comparison and diagnosis: it is not saved and cannot resume a sequence, and `snapshotBelongsTo()` refuses one that is malformed (`isWellFormedSnapshot()`) or whose algorithm, epoch or seed digest differs; counter values are not compared. A stored `rng` value is walked without recursion and is corrupt beyond eight levels. The derivation is deterministic but not cryptographic: distinct inputs can give the same seed. Known answers in `tests/fixtures/rng-vectors.json` come from the official C code and a separate reference; changing an algorithm detail needs a new `ALG_ID`.

**Stored field (KF-03D.2).** `rng` is an optional top-level key of `schemaVersion: 2`. `createDefaultState()` adds it only for an explicit `rngSeed`. `validateAndMigrateSave()` runs every general check first, so an unsafe key or a broken farm refuses the save as before. It then keeps a valid `rng` as a normalized copy (unknown stream names and exhausted counters included, other unknown keys dropped), and never adds one to a save without it. A corrupt or unsupported value is left out, the farm loads unchanged, and the result carries `rngReset`: the reason, what can still be verified of `alg`, `epoch` and `history` (newest first, recovered whole or not at all), and the next epoch. With nothing to verify, or at `MAX_EPOCH`, the count restarts at 1 with `countReset` (a mark only an entry of epoch 1 may carry); at `MAX_EPOCH` it also needs the player's consent. A restarted count is not guaranteed to give a new sequence. Releases before KF-03D.2 load such saves and drop `rng`.

**Play (KF-03D.3).** `createGameFlow`'s `random` port is either one function (compatibility mode, used by tests through `runtime.gameRandom`: every draw comes from it, no `rng` is written, nothing is guarded) or one function per stream (the page's default, `createStreamPorts(() => S.rng)`): `world` (hot crops, events), `orders`, `quests`, `evolution`, `harvest` (field, greenhouse, critter reward) and `plant`. Confetti and sound keep their own generators. Before anything draws or saves, the page calls `prepareRng()` for every loaded, imported or reset state: a new farm gets a seed from `crypto`, a save without `rng` gets the migration seed derived from its content, and a refused block is replaced by a new epoch with a history entry (`rngReset` is therefore consumed before the first write). The player is told once (`history[].ack`, set only when it could be saved). No entry of the flow starts while a counter is within `RNG_RESERVE` (4096) of the limit; the game saves, stops its loop and waits for the player's consent, which opens the next epoch with all counters at zero. The same consent is required to replace a refused block whose epoch is already `MAX_EPOCH`; nothing is saved until then. Should a stream run out in the middle of an action anyway, saving is disabled so the half-done state is not written. Within 2^32 draws of the limit the flow keeps the farm in memory as it was before the action and before each of its saves; "Devam et" then writes that farm once with a new epoch (`recoverRng()`, `lastSeen` not moved) and reloads. If that write fails, the card stays and hands out the same farm as a save code. Without a kept farm the page asks for a reload. A boot that is halted writes nothing until the halt is resolved, so the time away is not lost. A release without this wiring keeps the farm but drops `rng`; determinism starts again at the next load here.

### Where the farm is stored (KF-03D T1: `src/adapters/storage-adapter.mjs`)

| Key | Contents | Written by this release |
|---|---|---|
| `ciftlik-v2` | `{"kfStore":2,"legacy":<digest or null>,"save":"<save text>"}` | Always in a single `setItem` |
| `ciftlik-v2-onceki` | A record set aside before it was replaced by an older or unreadable one, together with everything the slot already held (`aside`, a list) | Only around such a replacement |
| `ciftlik-v1` | The save written by releases before this one | Never written, never removed |

The wrapping exists only in the adapter; the core and the save schema are unchanged. Without `ciftlik-v2` a valid `ciftlik-v1` is copied across as it is. Once `ciftlik-v2` exists it is the only source: an unreadable record is left alone, the older key is not loaded in its place and nothing is written until the player imports a code or resets (the unreadable record is copied aside first; if that fails nothing changes).

**A read that fails** is not the same as a missing record. If reading `ciftlik-v2` threw at boot, the record is read again before anything replaces it: while the read still fails nothing is written; a record found then is copied aside first, under the same rule as an unreadable one, and becomes what the write fence compares against; no record means there is nothing to copy. A write by another tab while the record is still unread stops this tab.

**There is one backup slot, and no two keys are assumed to change together.** A record is set aside in a single write before anything replaces it, and that write keeps what the slot already holds: a farm stays where it is and the record is appended to `aside`; a lone record that is not a farm moves into the list too. So a replacement that then fails, or a page that dies between writes, costs nothing, and repeating it adds nothing. Only after an older save has been brought over and is on disk does the replaced farm take the slot, dropping what was there; if that last write fails everything stays and the operation is reported as done, which it is. An empty string is a record, not a missing one. A full disk can refuse the growing slot, and then nothing is replaced. Settings (beside the button that does it) and `/kurtarma` (whenever the slot holds anything it can show) warn the player that this can delete every record kept there.

**An older tab left open** keeps writing `ciftlik-v1`, so it cannot overwrite the farm. When that key differs from the digest in `legacy`, the player is told once per session and Settings offers both farms. Bringing the older one over saves the current farm, copies the record to `ciftlik-v2-onceki` (no copy, no replacement), writes once with the current `rng` so no counter goes back, and reloads. Keeping the current one records the new digest.

**Reset** removes nothing: the new farm replaces the record in one write, and if that write fails the old farm stays on disk and on screen.

**Leaving the page and handing over.** The owning tab writes once on `pagehide`, then releases the lock. After a recoverable fault it writes the farm kept from before the stuck action, unchanged, so no new sequence starts without the player's consent: the next tab goes on from that farm on the same sequence and is asked again if it runs out; the same write comes before a handover to another tab. A handover is refused, and the lock kept, while that write fails or while the only copy of what was done is in this tab (a fault with nothing kept, a loaded farm waiting for consent). A halt between two actions (a stream within its reserve) leaves a consistent farm: a handover writes it, and `pagehide` writes it when the last write failed, with the same seed, epoch and counters; a farm that already reached the disk is not rewritten on leaving, so the time spent on the card still counts as time away. A tab that lost the farm, an unreadable save or a boot halt writes nothing.

**Recovery page.** `kurtarma.html` (published as `/kurtarma`) imports no module, takes no lock and only reads. It hands out each stored farm as a code the game imports. If a release must be withdrawn, serving this page in place of `index.html` is safer than going back to an older release, which would open the older farm in `ciftlik-v1`.

### One writer per browser (KF-SAVE1)

Two tabs of the same farm used to overwrite each other; the last writer won and could roll back progress, an import, a reset and the RNG counters. Two layers prevent this.

**Tab lock.** The module script claims the Web Lock `ciftlik-v1` (the name stayed when the key moved) before `__KF_INIT_APP__` runs (`createTabOwner`). A tab that does not get it never loads the farm, starts no loop and writes nothing; it offers "Bu sekmede oyna". That button queues for the lock and asks the holder to stop over a `BroadcastChannel`, repeating every second because a suspended tab can miss a message. The holder writes its last state, stops its loop and audio, refuses every later save, import, reset and reseed, and only then releases the lock. A farm halted at boot is handed on without a write; a holder whose last save fails refuses and keeps playing. The new holder waits up to about one second for the announced save to be visible in its storage. The lock is never stolen: a frozen holder keeps it until it wakes or is closed. A page restored from the back/forward cache reloads.

A refused or failing lock request proves nothing, so the game does not open: the card offers a retry. Where Web Locks are missing (insecure origins such as `http://` on a LAN address, or browsers without the API) the game opens only after the player accepts that a second tab cannot be fully stopped.

**Write fence.** The adapter remembers the record it first read or last wrote. A write is refused (`conflict`) when the disk no longer holds it, `force` included, and the tab stops until reloaded. A `storage` event for `ciftlik-v2` stops it without waiting for its next write.

**Limits without Web Locks.**

- Comparing and writing are two steps, and browsers do not make them atomic across tabs. Two writes at the same moment can both pass; one of them is lost.
- Another tab's write can reach this tab's `localStorage` view late, so a stale tab can pass the check within that delay.
- The fence detects, it does not merge: progress made in the tab that stops is lost since its last successful save.

## 2. KF-UX.5A Reliable Steward Automation (`src/core/scheduler-actions.mjs` & `src/core/save-state.mjs`)

### Upgraded Tier Capacities & 300 ms Game Loop Alignment
| Kâhya Seviyesi | Hedef Aralık | 300 ms Döngüde Gerçekleşen Aralık | Hasat | Ekim | Sulama | Hayvansal Toplama |
|---|---:|---:|---:|---:|---:|---|
| Sv. 1 | `3000 ms` | `3000 ms` (10 tick) | 2 | 0 | 0 | Yumurta (`hen`) |
| Sv. 2 | `2000 ms` | `2100 ms` (7 tick) | 4 | 4 | 0 | Yumurta, Süt, Bal |
| Sv. 3 | `1500 ms` | `1500 ms` (5 tick) | 8 | 8 | 4 | Yumurta, Süt, Bal |

> **300 ms Döngü Notu:** Oyun döngüsü sabit `300 ms` aralıklarla çalıştığından `2000 ms` eşiği ilk kez 7. tick'te (`2100 ms`) tetiklenir; `3000 ms` (10 tick) ve `1500 ms` (5 tick) tam katlardır.

### Deterministic Cycle Order & Existing Rule Reuse
Every eligible Steward cycle executes in strict deterministic order:
1. **Harvest (`listAutoHarvestCandidates` → `harvestOne` / `harvestGh`):** Field plots `0..N-1` before greenhouse plots `0..3`, preserving quest, XP, evolution, confetti RNG, and luck ordering.
2. **Auto-Water (`runAutoWater` — Sv. 3, `waterCap = 4`):** Reuses `actions.waterFieldPlot` on dry growing field plots **before** replanting. This preserves `UP.irrig` (Sulama Sistemi) value because newly planted dry crops wait one cycle for steward watering whereas `UP.irrig` waters immediately at planting time.
3. **Independent Replant (`runAutoReplant` — Sv. 2+):** Uses explicit `state.steward.fieldPlan` crop quotas and a separate greenhouse opt-in with `plantCrop`, independently of `state.tool`. Enforces player crop-level unlock checks, `state.steward.minCoins` reserve protection (default `50`), and deterministic field-before-greenhouse traversal via `actions.plantFieldPlot` / `actions.plantGreenhousePlot`.
4. **Animal Collection (`runAutoCollectAnimals`):** Reuses `actions.collectAnimal` verbatim (preserving `animal.last = nowMs` reset semantics on collection). Never buys animals, never collects unowned or empty animals, and leaves workshop crafting and sales manual.

### Reading earlier saves (`schemaVersion: 2`)
- No schema bump required: `state.steward` is an optional, strictly validated object inside `schemaVersion: 2` (`plantCrop`, `collectEggs`, `collectMilk`, `collectHoney`, `autoWater`, `minCoins`).
- Existing v1/v2 saves remain readable. Missing field quotas and greenhouse opt-in default to no planting. Existing explicit quotas remain intact. The optional `plantPaused` flag pauses both field and greenhouse planting while harvest and animal collection continue.
- Compact Steward Management Panel (`#stewardPanel`) displays level, active toggle, independent crop selector (including dynamic evolved crops), minimum balance input, per-animal and auto-water toggles (with clear Sv. 2 / Sv. 3 lock badges), and live last-action / waiting-reason feedback.

---

## 3. Historical scope of KF-UX.5A R1

The statements in this section refer to the initial automation work only. Later changes to rules, quests, headers and orders supersede these file comparisons.

- **Unchanged files in that comparison.** `rules.mjs`, `actions.mjs`, `economy-actions.mjs`, `progression-actions.mjs`, `world-actions.mjs`, `storage-adapter.mjs`, all 5 `src/ui/` modules, all 51 SVGs, all 6 historical comparison scripts, `scripts/check-syntax.mjs`, and `_headers` remain byte-identical to `2c361ee1f4c15dbc1a2600e80beb5a7930c042d2`.
- **Outside that initial scope.** Customer order rebalancing (KF-UX.5B), quest variety & economy tuning (KF-UX.5C) and the deterministic simulation engine & seeded PRNG (KF-03).

### KF-UX.5A R1 verification notes

- Disabling the steward stops automatic collection. Ordinary animal production continues. A hen with two eggs and 40 seconds of elapsed production reaches four eggs before collection.
- A focused reserve input keeps uncommitted edits across ticks. Blank or invalid changes restore the last accepted amount. Explicit zero disables the reserve.
- The simulation keeps spring and prices fixed, starts with planted fields and excludes purchases, sales, quests and level progression. Immediate watering includes the initial planting. In the assisted level 1 scenario only the steward harvests. Inventory values represent hypothetical proceeds.
- Historical snapshots include the shop description of the steward. Compare with only that text aligned and the original scheduler injected into the persistence baseline. Keep the historical scripts intact. Active automation scenarios have deliberate behavior changes.

---

## 4. KF-UX.5B Production-Aware Customer Orders (`src/core/scheduler-actions.mjs`)

- **Farm Production Profile (`getFarmProductionProfile`):** Pure read-only snapshot of open plots, effective greenhouse plots (`×1.4`), actively planted crops, active non-paused Steward `fieldPlan` / greenhouse targets, animal production step intervals (including `UP.care`), and currently active customer orders.
- **Delivery check (KF-UX.5E, `src/core/order-capacity.mjs`).** Each order is scheduled earliest deadline first together with the open orders: stock, growing crops, per-plot planting after watering, shared seed money and per-animal production counters. A new order may not make a previously deliverable one late. Luck, double harvests and future sales are not counted. A workshop order that cannot be met in the usual time gets one item and up to 600 seconds; otherwise the item is skipped. The check holds at creation time only. It is a greedy ledger rather than an exact solver, so it can reject a mix that a cleverer schedule would fit.
- **Weighted selection (`computeOrderItemWeight` and `pickWeightedItem`).** Reuses the existing item roll. Inventory, planting plans, crops in the field, season and active orders influence the weights. An existing order for the item applies a 0.35 multiplier. A per-item minimum and seasonal bonuses can dilute active items as the catalog grows.
- **Zero Schema Change:** the save remains `schemaVersion: 2` with no new persisted fields.

---

## 5. KF-UX.5C Quest Variety, Economy Balance & Level Lookup Scaling (`progression-actions.mjs`, `save-state.mjs`, `rules.mjs`)

- **Expanded quests (`schemaVersion: 2`).** Older builds can reject saves containing the new types even though the version number is unchanged. This release adds `collect` (`egg` / `milk` / `honey`, gated by owned animals and progressed by both manual collection and Steward auto-collection) and `craft` (gated by unlocked workshop recipes and progressed on `craft()`), while preserving the exact legacy 3-type distribution (`harvest` / `deal` / `earn`) on farms without animals or unlocked recipes.
- **Economy and production.** Rewards and income targets use `rules.incomeMultiplier(state)`. Harvest and workshop tasks can favor active crops and craftable products. Independent draws can still repeat a quest.
- **O(log L) `rules.playerLevel(xp)`:** Replaces linear level scanning with exponential bracketing + binary search, keeping level resolution constant-time-like even on extreme valid `xp <= 1e15` saves.
