// KF-04.1 B: the trace of a page run with the neighbour switched on. It pins that behaviour against
// later change; the other traces keep the neighbour off.
//
// Do not re-record to make a failing run pass. Recording refuses to overwrite an existing fixture.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { loadGame, createMemoryStorage, createMulberry32 } from "./helpers/game-harness.mjs";
import * as saveState from "../src/core/save-state.mjs";

const FIXTURE = path.join(import.meta.dirname, "fixtures/npc-trace.json");
const T0 = 30_000_000 * 60_000;
const sha = x => createHash("sha256").update(x).digest("hex").slice(0, 16);

/** A new farm: ticks every two seconds, delivers what the neighbour asks, and reloads halfway. */
function run(noise) {
  const clock = { ms: T0 };
  const storage = createMemoryStorage({});
  const open = () => loadGame({
    storage, seeded: true, seed: noise, startTime: clock.ms,
    env: { nowMs: () => clock.ms, seedWords: () => [41, 7], visualRandom: createMulberry32(noise), npcEnabled: true }
  });
  let g = open();
  const steps = [];
  let asked = 0, delivered = 0;
  for (let i = 1; i <= 1200; i++) {
    clock.ms += 2000;
    g.setTime(clock.ms);
    g.kf.api.tick();
    const S = g.kf.getState();
    const index = S.farmers.findIndex(f => f.npc === "nine");
    if (index >= 0 && i % 20 === 0) {
      S.inv[S.farmers[index].crop] += S.farmers[index].q;
      g.kf.api.sellTo(index);
      delivered++;
    }
    if (i === 600) {
      g.kf.api.save();
      g.dispose();
      clock.ms += 7_200_000;
      g = open();
    }
    if (i % 30 === 0) {
      const state = g.kf.getState();
      asked += state.farmers.some(f => f.npc === "nine") ? 1 : 0;
      steps.push({ step: i, state: sha(saveState.serializeSaveState(state)), npcs: state.npcs, orders: state.farmers.length });
    }
  }
  g.dispose();
  return { steps, asked, delivered };
}

test("neighbour trace: two runs are identical and match the recorded trace", () => {
  const first = run(42), second = run(977);
  assert.deepEqual(second, first);
  assert.ok(first.delivered >= 2, `${first.delivered} deliveries`);
  if (process.env.KF_RECORD_NPC === "1") fs.writeFileSync(FIXTURE, JSON.stringify(first, null, 1) + "\n", { flag: "wx" });
  assert.deepEqual(first, JSON.parse(fs.readFileSync(FIXTURE, "utf8")));
});
