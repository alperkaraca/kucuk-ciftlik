// KF-03D.4 (gate G2): the trace of a player's run. The real page, on its saved streams, with no
// injected gameplay source: the same start, seed words and timestamped ticks and actions give the
// same state and the same counters.
//
// The fixture was recorded from the KF-03D.3 code, so it pins behaviour against later change. It is
// not an independent check of the generator; that is rng-vectors.json.
//
// Do not re-record to make a failing run pass. Recording refuses to overwrite an existing fixture.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { loadGame, createMemoryStorage, createMulberry32 } from "./helpers/game-harness.mjs";
import * as saveState from "../src/core/save-state.mjs";
import * as rules from "../src/core/rules.mjs";

const FIXTURES = path.join(import.meta.dirname, "fixtures");
const FIXTURE = path.join(FIXTURES, "native-trace.json");
const KEY = saveState.SAVE_STORAGE_KEY;
const T0 = 1_760_000_000_000;
const STREAMS = ["world", "orders", "quests", "evolution", "harvest", "plant"];
const sha = x => createHash("sha256").update(x).digest("hex");
const save = file => JSON.parse(fs.readFileSync(path.join(FIXTURES, "saves", file), "utf8"));

const busy = file => {
  const s = save(file);
  return { ...s, coins: 5_000_000, lastSeen: T0, lastPass: T0, welcomed: true, up: { ...s.up, auto: 3, irrig: 2, luck: 2 } };
};
const SCENARIOS = [
  { name: "new farm", start: null, seed: [1, 2] },
  { name: "level 10, saved before rng existed", start: busy("level-10.json"), seed: [3, 4] },
  // One XP short of the next level, so that an evolution is drawn.
  { name: "level 10, one XP short", start: { ...busy("level-10.json"), xp: rules.levelThreshold(10) - 1 }, seed: [9, 10] },
  { name: "steward farm", start: busy("steward-farm.json"), seed: [5, 6] },
  { name: "level 300", start: busy("level-300.json"), seed: [7, 8] }
];
const STEPS = 400;
const RELOADS = [150, 300];
const WAITS = [1_100, 1_100, 5_000, 30_000, 200_000];

/** `noise` seeds everything that must not matter: Math.random and the visual source. */
function run({ start, seed }, noise) {
  const clock = { ms: T0 };
  const storage = createMemoryStorage(start ? { [KEY]: JSON.stringify(start) } : {});
  const open = () => loadGame({
    storage, seeded: true, seed: noise, startTime: clock.ms,
    env: { nowMs: () => clock.ms, seedWords: () => [...seed], visualRandom: createMulberry32(noise + 1) }
  });
  let g = open();
  const script = createMulberry32(seed[0] * 100 + seed[1]);
  const pick = n => Math.floor(script() * n);
  const click = id => { const el = g.document.getElementById(id); el.onclick({ target: el }); };
  const S = () => g.kf.getState();
  const actions = [
    () => click("qPlant"), () => click("qWater"), () => click("qHarvest"),
    () => g.kf.api.clickPlot(pick(S().plots.length)), () => g.kf.api.clickGh(pick(S().gh.plots.length)),
    () => g.kf.api.sellMarket(Object.keys(S().inv).find(k => S().inv[k] > 0) ?? "wheat"),
    () => g.kf.api.sellTo(pick(Math.max(1, S().farmers.length))),
    () => g.kf.api.craft(pick(3), 1),
    () => click("hen"), () => click("cow"), () => click("bee"),
    () => click("btnClaimDaily"), () => click("qAuto")
  ];
  const full = [];
  const mark = label => {
    const state = JSON.stringify(S());
    full.push({ label, at: clock.ms, state, streams: { ...S().rng.streams } });
  };
  mark("boot");
  for (let step = 1; step <= STEPS; step++) {
    clock.ms += WAITS[pick(WAITS.length)];
    g.setTime(clock.ms);
    g.kf.api.tick();
    actions[pick(actions.length)]();
    mark(`step ${step}`);
    if (RELOADS.includes(step)) {
      g.kf.api.save();
      g.dispose();
      clock.ms += 7_200_000; // long enough for an offline return
      g = open();
      mark(`reload after ${step}`);
    }
  }
  const { rng } = S();
  g.dispose();
  return { full, rng };
}

const digest = ({ full, rng }) => ({
  seed: rng.seed,
  origin: rng.origin,
  streams: full.at(-1).streams,
  steps: full.map(m => ({ label: m.label, at: m.at, state: sha(m.state).slice(0, 16), streams: STREAMS.map(n => m.streams[n]) }))
});

test("native trace: two runs of a player's page are identical and match the recorded trace", () => {
  const trace = {};
  const drawn = new Set();
  for (const scenario of SCENARIOS) {
    const first = run(scenario, 42);
    const second = run(scenario, 977); // other Math.random and other visual source
    assert.equal(second.full.length, first.full.length, scenario.name);
    first.full.forEach((m, i) => {
      assert.equal(second.full[i].state, m.state, `${scenario.name}: ${m.label}`);
      assert.deepEqual(second.full[i].streams, m.streams, `${scenario.name}: ${m.label}`);
    });
    for (const n of STREAMS) if (first.rng.streams[n] > 0) drawn.add(n);
    trace[scenario.name] = digest(first);
  }
  assert.deepEqual([...drawn].sort(), [...STREAMS].sort(), "every stream was drawn");
  if (process.env.KF_RECORD_NATIVE === "1") {
    fs.writeFileSync(FIXTURE, JSON.stringify(trace, null, 1) + "\n", { flag: "wx" });
  }
  assert.deepEqual(trace, JSON.parse(fs.readFileSync(FIXTURE, "utf8")));
});
