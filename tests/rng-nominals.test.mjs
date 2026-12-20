// KF-03D.0: the catalog of nominal probabilities stays tied to the source, and the smallest one is known.
// Plan §11.4.5 (layer 1) sizes the later 10^8-draw consumer test from these numbers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CONSTANT_NOMINALS, smallestConstantNominal, drawsForRelativePrecision, halfWidth, orderShareFloorBound } from "./helpers/rng-nominals.mjs";
import { farmNominalsFromSaves } from "./helpers/rng-baseline.mjs";

const CORE = path.join(import.meta.dirname, "../src/core");
const read = f => fs.readFileSync(path.join(CORE, f), "utf8");

test("nominals: every threshold in the catalog still appears in the source it names", () => {
  for (const entry of CONSTANT_NOMINALS) {
    const files = entry.source.split("/").map(x => x.trim());
    const code = files.map(read).join("\n");
    for (const literal of entry.literals) assert.ok(code.includes(literal), `${entry.id}: "${literal}" is no longer in ${entry.source}`);
  }
});

test("nominals: probabilities that partition an outcome space add to one", () => {
  const sum = id => CONSTANT_NOMINALS.find(e => e.id === id).outcomes.reduce((a, o) => a + o.p, 0);
  assert.ok(Math.abs(sum("event.type") - 1) < 1e-12);
  assert.ok(Math.abs(sum("evolution.count") - 1) < 1e-12);
  assert.ok(Math.abs(sum("mole.quantity") - 1) < 1e-12);
});

test("nominals: no constant probability is below 1e-4; the smallest is known", () => {
  const small = smallestConstantNominal();
  assert.ok(small.p >= 1e-4, `${small.id} ${small.name} p=${small.p}`);
  // Today the smallest is one evolution base of N (1/26 at the time of measuring).
  assert.equal(small.id, "evolution.base");
  assert.ok(small.p > 0.03 && small.p < 0.05, String(small.p));
});

test("nominals: farm-dependent shares over the synthetic saves, and the theoretical floor", () => {
  const rows = farmNominalsFromSaves();
  assert.ok(rows.length >= 6);
  const observed = Math.min(...rows.flatMap(r => [r.orderCropMinP, r.orderProductMinP, r.hotCropP, r.questHarvestUniformP].filter(x => x != null)));
  // Measured on 6d83f41: 8.0e-4 at level 300 (590 unlocked crops). Not a requirement of the game; a fact the
  // consumer-level test is sized from. A big move means the weights or the catalog changed.
  assert.ok(observed > 5e-4 && observed < 2e-3, `smallest observed share ${observed}`);
  const level300 = rows.find(r => r.save === "level-300");
  assert.equal(level300.unlockedCrops, 590);
  // The loose bound CAN fall below 1e-4 (24 stocked, planned crops among 590): 10^8 draws still resolve it.
  const bound = orderShareFloorBound(level300.unlockedCrops);
  assert.ok(bound < 1e-4 && bound > 1e-5, String(bound));
  assert.ok(drawsForRelativePrecision(bound) < 1e8, "10^8 draws give 10 % relative precision at the bound");
  assert.ok(halfWidth(bound, 1e8) <= Math.min(2e-4, 0.1 * bound));
});

test("nominals: the precision formulas reproduce the plan's table (§11.4.5 layer 1)", () => {
  for (const [p, n, hw] of [[0.05, 20572, 7.2e-5], [0.02, 53055, 4.6e-5], [0.005, 215469, 2.3e-5], [0.001, 1.08e6, 1.0e-5], [0.0001, 1.08e7, 3.3e-6]]) {
    assert.ok(Math.abs(drawsForRelativePrecision(p) - n) / n < 0.005, `n for p=${p}`);
    assert.ok(Math.abs(halfWidth(p, 1e8) - hw) / hw < 0.05, `half width for p=${p}`);
  }
});
