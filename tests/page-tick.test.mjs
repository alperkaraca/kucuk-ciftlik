// KF-03C.2: the page around the tick and the offline return, including storage that refuses writes.
import test from "node:test";
import assert from "node:assert/strict";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const KEY = "ciftlik-v1";
const NOW = 1_760_000_000_000;
const HOUR = 3_600_000;

const offlineSave = () => JSON.stringify({
  schemaVersion: 2, coins: 500, xp: 0, lastSeen: NOW - HOUR, welcomed: true,
  plots: Array.from({ length: 16 }, (_, i) => ({ open: i < 4, crop: null, at: 0, dur: 0, wet: false })),
  next: NOW + HOUR, nextBulk: NOW + HOUR, nextEv: NOW + HOUR, seasonUntil: NOW + HOUR,
  hen: { own: true, eggs: 0, last: NOW - HOUR }
});

const el = (g, id) => g.document.getElementById(id);

test("offline return: the save happens before the summary window opens", () => {
  const storage = createMemoryStorage({ [KEY]: offlineSave() });
  const g = loadGame({ startTime: NOW, storage });
  assert.equal(g.kf.getStorageStatus().storageBlocked, false);
  assert.ok(g.kf.getState().hen.eggs > 0);
  assert.equal(JSON.parse(storage.getItem(KEY)).hen.eggs, g.kf.getState().hen.eggs);
  assert.ok(el(g, "offlineModal").classList.contains("on"));
  assert.match(el(g, "offBody").innerHTML, /yumurta bıraktı/);
  g.dispose();
});

test("offline return: refused storage still shows the summary and keeps the old save", () => {
  const storage = createMemoryStorage({ [KEY]: offlineSave() }, { failOnSet: true });
  const g = loadGame({ startTime: NOW, storage });
  assert.equal(storage.getItem(KEY), offlineSave());
  assert.ok(g.kf.getState().hen.eggs > 0);
  assert.ok(el(g, "offlineModal").classList.contains("on"));
  assert.ok(g.kf.getStorageStatus().lastSaveError);
  g.dispose();
});

test("tick: refused storage does not stop the tick, and the next good save catches up", () => {
  const storage = createMemoryStorage();
  const g = loadGame({ startTime: NOW, storage });
  const S = () => g.kf.getState();
  const written = storage.getItem(KEY);
  Object.assign(S(), { seasonUntil: g.now, nextBulk: g.now, next: g.now });
  const season = S().season;
  storage._failOnSet.value = true;
  g.kf.api.tick();
  assert.notEqual(S().season, season);
  assert.ok(S().nextBulk > g.now && S().next > g.now);
  assert.equal(storage.getItem(KEY), written);
  assert.ok(g.kf.getStorageStatus().lastSaveError);
  storage._failOnSet.value = false;
  S().next = g.now;
  g.kf.api.tick();
  assert.equal(JSON.parse(storage.getItem(KEY)).season, S().season);
  g.dispose();
});
