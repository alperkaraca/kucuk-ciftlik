#!/usr/bin/env node
// Run the exact historical scenarios with only the reviewed world-art snapshot
// adapter. Original source files remain byte-identical and still support their
// original raw-HTML audit. Usage: node scripts/compare-ux3-baseline.mjs progression|scheduler BASELINE
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
const expected={
  progression:"62b10e7c2c39c4cf1694ebe4269ee36058403846b7db13792be41e783918b7dd",
  scheduler:"aee443b9b697e705abdeff45af15157e25c2571d0520620420b1a76abf1b00a0"
};
const [kind,baseline]=process.argv.slice(2);
assert.ok(Object.hasOwn(expected,kind)&&baseline,"Choose progression or scheduler and provide historical baseline directory.");
const source=fs.readFileSync(path.join(import.meta.dirname,`compare-${kind}-baseline.mjs`),"utf8");
assert.equal(createHash("sha256").update(source).digest("hex"),expected[kind],"Historical scenario source changed");
assert.equal(source.split("e.innerHTML").length,2,"Unexpected snapshot expression");
const adapted='import {normalizeVisualPanel} from "./ux3-visual-parity.mjs";\n'+source.replace(/^#![^\n]*\n/,"").replace("process.argv[2]","process.argv[1]").replace("e.innerHTML","normalizeVisualPanel(id,e.innerHTML,g.kf.getCatalogs(),g.kf.getState())");
const result=spawnSync(process.execPath,["--input-type=module","-e",adapted,path.resolve(baseline)],{cwd:import.meta.dirname,stdio:"inherit"});
if(result.error) throw result.error;
process.exitCode=result.status??1;
