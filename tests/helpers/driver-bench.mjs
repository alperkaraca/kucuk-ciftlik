// KF-03D.0: how fast the DOM-less core driver simulates play, and how many draws that play makes.
// Measurement tool, not a test (it is not run by the suite). Plan §11.4.7.
//
//   node tests/helpers/driver-bench.mjs [--json] [--hours 1] [--repeats 5]
//
// A "player" harvests every ripe plot, plants the best unlocked crop and sells the stock every 30
// simulated seconds; the game loop ticks every 300 ms, as the page does. The steward variant
// leaves the field to the steward. This is a script, not a real player.
import os from "node:os";
import { createDriver, createMulberry32, freshState, loadBase } from "./core-driver.mjs";
import { STREAM_OF_SITE } from "./draw-streams.mjs";
import * as rules from "../../src/core/rules.mjs";

export const TICK_MS = 300;

// The best crop the player can plant now: unlocked, in season, quick (a minute or less) and affordable
// for every plot; by profit per second.
export function bestCrop(d) {
  const { crops, seasons } = d.catalogs;
  const level = rules.playerLevel(d.state.xp);
  const season = rules.currentSeasonKey(d.state.season, seasons);
  const plots = d.state.plots.filter(p => p.open).length || 1;
  let best = "wheat", bestRate = -1;
  for (const k of Object.keys(crops)) {
    const c = crops[k];
    if (rules.cropLevelRequirement(k, crops) > level || (c.sea && c.sea !== season) || c.t > 60 || c.cost * plots > d.state.coins) continue;
    const rate = (c.sell - c.cost) / c.t;
    if (rate > bestRate) { bestRate = rate; best = k; }
  }
  return best;
}

/** One run. Returns { ticks, wallMs, draws, byStream, coins, level }. */
export function runPlayer({ seed = 1, level = 20, simHours = 1, steward = false, player = true } = {}) {
  const state = freshState({ coins: 50_000 });
  state.quests = [];
  const events = {};
  const count = (type, data) => {
    const key = type === "event-spawned" ? `event:${data.kind}` : type === "outcome" ? `outcome:${data.code}` : type === "harvest-yield" ? (data.doubled ? "harvest:double" : "harvest:single") : type;
    events[key] = (events[key] || 0) + 1;
  };
  let counting = false;
  const d = createDriver({ state, source: createMulberry32(seed), onEmit: (type, data) => { if (counting) count(type, data); } });
  d.flow.ensureQuests();
  if (level > 1) d.flow.grantXp(rules.levelThreshold(level));
  if (steward) {
    d.state.up.auto = 3; d.state.autoOn = true;
    const crop = bestCrop(d);
    d.state.steward = { ...(d.state.steward || {}), plantCrop: crop, fieldPlan: [[crop, d.state.plots.filter(p => p.open).length]] };
    if (!player) d.flow.plantAll(d.state.steward.plantCrop); // the steward replants; someone has to sow once
  }
  d.rng.draws.length = 0; // count the play, not the setup
  counting = true;
  const ticks = Math.round((simHours * 3600 * 1000) / TICK_MS);
  const every = Math.round(30_000 / TICK_MS);
  const t0 = process.hrtime.bigint();
  for (let i = 1; i <= ticks; i++) {
    d.clock.ms += TICK_MS;
    d.flow.tick();
    if (player && i % every === 0) {
      d.flow.harvestAll();
      d.flow.plantAll(bestCrop(d));
      for (const k of Object.keys(d.state.inv)) if (d.state.inv[k] > 0) d.flow.sellCrop(k);
    }
  }
  const wallMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const byStream = {};
  for (const { site } of d.rng.draws) { const s = STREAM_OF_SITE[site] ?? `unmapped:${site}`; byStream[s] = (byStream[s] || 0) + 1; }
  return { ticks, wallMs, draws: d.rng.count, byStream, events, coins: d.state.coins, level: rules.playerLevel(d.state.xp) };
}

const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

export function measure({ hours = 1, repeats = 5, scenarios } = {}) {
  const list = scenarios ?? [
    { id: "player, no steward, level 20", opts: { level: 20, steward: false } },
    { id: "player + steward 3, level 20", opts: { level: 20, steward: true } },
    { id: "steward only, level 20", opts: { level: 20, steward: true, player: false } },
    { id: "player + steward 3, level 100", opts: { level: 100, steward: true } },
    { id: "idle (ticks only), level 20", opts: { level: 20, steward: false, player: false } }
  ];
  runPlayer({ seed: 999, simHours: 0.05 }); // warm-up
  return list.map(s => {
    const runs = Array.from({ length: repeats }, (_, i) => runPlayer({ seed: 100 + i, simHours: hours, ...s.opts }));
    const wall = median(runs.map(r => r.wallMs));
    const draws = median(runs.map(r => r.draws));
    return {
      scenario: s.id,
      simHours: hours,
      ticks: runs[0].ticks,
      wallMsMedian: Math.round(wall),
      wallMsMin: Math.round(Math.min(...runs.map(r => r.wallMs))),
      wallMsMax: Math.round(Math.max(...runs.map(r => r.wallMs))),
      simSecondsPerWallSecond: Math.round((hours * 3600) / (wall / 1000)),
      ticksPerWallSecond: Math.round(runs[0].ticks / (wall / 1000)),
      drawsPerSimHour: Math.round(draws / hours),
      byStreamPerSimHour: Object.fromEntries(Object.entries(runs[0].byStream).map(([k, v]) => [k, Math.round(v / hours)]))
    };
  });
}

/** Single-core hours for `runs` runs of `simMinutes`, given a measured sim-seconds-per-wall-second. */
export const estimateHours = (runs, simMinutes, simSecPerWallSec) => (runs * simMinutes * 60) / simSecPerWallSec / 3600;

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? Number(process.argv[i + 1]) : dflt; };
  const hours = arg("--hours", 1), repeats = arg("--repeats", 5);
  loadBase();
  const rows = measure({ hours, repeats });
  const cores = os.cpus().length;
  const ref = rows.find(r => r.scenario.startsWith("player + steward 3, level 20"));
  const slowest = Math.round((hours * 3600) / (ref.wallMsMax / 1000));
  const budget = [["12.000 runs x 30 min", 12000, 30], ["40.000 runs x 30 min (plan 11.4.7)", 40000, 30], ["1.000 runs x 8 h (sizing)", 1000, 480]]
    .map(([label, n, min]) => ({
      label,
      singleCoreHoursMeasuredRateMedian: +estimateHours(n, min, ref.simSecondsPerWallSecond).toFixed(2),
      singleCoreHoursMeasuredRateSlowest: +estimateHours(n, min, slowest).toFixed(2),
      parallelHoursEstimatedNotMeasured: +(estimateHours(n, min, ref.simSecondsPerWallSecond) / Math.max(1, cores - 1)).toFixed(2)
    }));
  const out = { node: process.version, cpu: os.cpus()[0].model, cores, hours, repeats, rows, budget };
  if (process.argv.includes("--json")) console.log(JSON.stringify(out, null, 1));
  else {
    console.log(`node ${out.node} · ${out.cpu} · ${cores} cores · ${hours} sim-hour x ${repeats} runs (median)\n`);
    console.table(rows.map(({ byStreamPerSimHour, ...r }) => r));
    console.log("draws per simulated hour by stream:");
    for (const r of rows) console.log(`  ${r.scenario}: ${JSON.stringify(r.byStreamPerSimHour)}`);
    console.log(`\nestimates from "${ref.scenario}" (${ref.simSecondsPerWallSecond} sim-s per wall-s):`);
    console.table(budget);
  }
}
