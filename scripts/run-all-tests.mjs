#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const skipSmoke = process.argv.includes("--no-smoke");

const testFiles = fs
  .readdirSync(path.join(ROOT, "tests"))
  .filter(f => f.endsWith(".test.mjs"))
  .sort()
  .map(f => path.join("tests", f));

const steps = [
  { label: "Syntax & integrity", args: ["scripts/check-syntax.mjs"] },
  { label: `Unit & integration suite (${testFiles.length} files)`, args: ["--test", ...testFiles] },
  // The page tests load as a player does by default; this pass repeats them with the injected source.
  { label: "Same suite, compatibility mode by default", args: ["--test", ...testFiles], env: { KF_RNG_MODE: "compat" } },
  { label: "Steward economy simulation", args: ["scripts/sim-steward-economy.mjs"] },
  ...(skipSmoke ? [] : [{ label: "Headless Chromium smoke", args: ["tests/browser-smoke.mjs"] }])
];

const startedAt = Date.now();
for (const step of steps) {
  console.log(`\n=== [run-all] ${step.label} ===`);
  const res = spawnSync(process.execPath, step.args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...step.env } });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    console.error(`\n[run-all] FAIL at: ${step.label} (exit ${res.status})`);
    process.exit(res.status ?? 1);
  }
}

const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(`\n[run-all] PASS: All ${steps.length} verification stages succeeded in ${elapsedSec}s.`);
