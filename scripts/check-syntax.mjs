#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");

function checkNoDisallowedControlBytes(filePath) {
  const buf = fs.readFileSync(filePath);
  let line = 1;
  let col = 1;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0x0a) {
      line++;
      col = 1;
      continue;
    }
    const isAllowedWhitespace = b === 0x09 || b === 0x0d;
    const isDisallowed = (b < 0x20 && !isAllowedWhitespace) || b === 0x7f;
    if (isDisallowed) {
      const hex = "0x" + b.toString(16).toUpperCase().padStart(2, "0");
      throw new Error(
        `Disallowed literal control byte ${hex} in ${path.relative(ROOT, filePath)} at offset ${i} (line ${line}, col ${col})`
      );
    }
    col++;
  }
}

function checkInlineScript(htmlPath) {
  checkNoDisallowedControlBytes(htmlPath);
  const html = fs.readFileSync(htmlPath, "utf8");
  const matches = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  if (matches.length === 0) {
    throw new Error(`No <script> tag found in ${htmlPath}`);
  }
  matches.forEach((m, idx) => {
    const code = m[1];
    try {
      new vm.Script(code, { filename: `${path.basename(htmlPath)}#script-${idx + 1}` });
    } catch (err) {
      throw new Error(`Syntax error in ${htmlPath} <script #${idx + 1}>: ${err.message}`);
    }
  });
  console.log(`[syntax] OK: ${path.relative(ROOT, htmlPath)} (${matches.length} inline script block, 0 disallowed control bytes)`);
}

function collectMjsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectMjsFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".mjs")) results.push(full);
  }
  return results;
}

function checkNodeFile(filePath) {
  checkNoDisallowedControlBytes(filePath);
  const res = spawnSync(process.execPath, ["--check", filePath], {
    encoding: "utf8",
    timeout: 10000
  });
  if (res.status !== 0) {
    throw new Error(`Syntax error in ${path.relative(ROOT, filePath)}:\n${res.stderr || res.stdout}`);
  }
  console.log(`[syntax] OK: ${path.relative(ROOT, filePath)}`);
}

try {
  checkInlineScript(path.join(ROOT, "index.html"));
  const mjsFiles = [
    ...collectMjsFiles(path.join(ROOT, "scripts")),
    ...collectMjsFiles(path.join(ROOT, "tests"))
  ].sort();
  for (const file of mjsFiles) {
    checkNodeFile(file);
  }
  console.log(`[syntax] All ${mjsFiles.length + 1} targets passed syntax and source-integrity verification.`);
} catch (err) {
  console.error(`[syntax] FAIL: ${err.message}`);
  process.exit(1);
}
