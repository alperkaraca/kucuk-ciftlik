#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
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

function checkModuleSourceSyntax(code, label) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kf02a-syntax-"));
  const tmpFile = path.join(tmpDir, "module-check.mjs");
  try {
    fs.writeFileSync(tmpFile, code, "utf8");
    const res = spawnSync(process.execPath, ["--check", tmpFile], {
      encoding: "utf8",
      timeout: 10000
    });
    if (res.status !== 0) {
      throw new Error(`ES module syntax error in ${label}:\n${res.stderr || res.stdout}`);
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

function checkInlineScripts(htmlPath) {
  checkNoDisallowedControlBytes(htmlPath);
  const html = fs.readFileSync(htmlPath, "utf8");
  const matches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  if (matches.length === 0) {
    throw new Error(`No <script> tag found in ${htmlPath}`);
  }
  let classicCount = 0;
  let moduleCount = 0;
  matches.forEach((m, idx) => {
    const attrs = m[1] || "";
    const code = m[2];
    const isModule = /\btype\s*=\s*["']?module["']?/i.test(attrs);
    const label = `${path.basename(htmlPath)}#script-${idx + 1}(${isModule ? "module" : "classic"})`;
    if (isModule) {
      moduleCount++;
      checkModuleSourceSyntax(code, label);
    } else {
      classicCount++;
      try {
        new vm.Script(code, { filename: label });
      } catch (err) {
        throw new Error(`Classic script syntax error in ${label}: ${err.message}`);
      }
    }
  });
  console.log(
    `[syntax] OK: ${path.relative(ROOT, htmlPath)} (${classicCount} classic, ${moduleCount} module script blocks, 0 disallowed control bytes)`
  );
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
  checkInlineScripts(path.join(ROOT, "index.html"));
  const mjsFiles = [
    ...collectMjsFiles(path.join(ROOT, "src")),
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
