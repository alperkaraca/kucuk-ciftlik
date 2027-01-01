#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { runTouchChecks } from "./browser-touch.mjs";
import { runLayoutChecks } from "./browser-layout.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const STARTUP_TIMEOUT_MS = 15_000;
const TARGET_TIMEOUT_MS = 10_000;
const COMMAND_TIMEOUT_MS = 10_000;
const CLEANUP_TIMEOUT_MS = 5_000;
const MAX_LOG_CHARS = 16_384;

function appendBounded(buf, chunk) {
  const next = buf + chunk;
  return next.length > MAX_LOG_CHARS ? next.slice(-MAX_LOG_CHARS) : next;
}

function findBrowserBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    process.env.CHROMIUM_BIN,
    "chromium",
    "chromium-browser",
    "google-chrome",
    "google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium"
  ].filter(Boolean);

  for (const bin of candidates) {
    if (bin.includes("/") && fs.existsSync(bin)) return bin;
    if (!bin.includes("/")) {
      const paths = (process.env.PATH || "").split(path.delimiter);
      for (const dir of paths) {
        const full = path.join(dir, bin);
        if (fs.existsSync(full)) return full;
      }
    }
  }
  return null;
}

function startStaticServer() {
  const servedAssets = new Set();
  const srcRoot = path.resolve(ROOT, "src");
  const assetsRoot = path.resolve(ROOT, "assets");
  const indexFile = path.resolve(ROOT, "index.html");

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const filePath = path.resolve(ROOT, rel);

      const isIndex = filePath === indexFile;
      const isAllowedSrcModule =
        filePath.startsWith(srcRoot + path.sep) &&
        (filePath.endsWith(".mjs") || filePath.endsWith(".js"));
      const isAllowedSvgAsset =
        filePath.startsWith(assetsRoot + path.sep) &&
        filePath.endsWith(".svg");

      if ((!isIndex && !isAllowedSrcModule && !isAllowedSvgAsset) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const mime = isIndex
        ? "text/html; charset=utf-8"
        : isAllowedSvgAsset
          ? "image/svg+xml; charset=utf-8"
          : "text/javascript; charset=utf-8";
      servedAssets.add(urlPath === "/" ? "/index.html" : urlPath);
      res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-store" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/`, servedAssets });
    });
  });
}

function launchBrowser(bin, userDataDir) {
  const args = [
    `--user-data-dir=${userDataDir}`,
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    // Never the real keychain: the temporary profile gets Chrome's in-memory one.
    "--use-mock-keychain",
    "--password-store=basic",
    "--metrics-recording-only",
    "about:blank"
  ];
  const proc = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
  const state = {
    proc,
    stdout: "",
    stderr: "",
    exited: false,
    exitCode: null,
    exitSignal: null,
    exitListeners: new Set()
  };

  // Continuously drain stdout and stderr so child pipes can never block
  proc.stdout.on("data", chunk => {
    state.stdout = appendBounded(state.stdout, chunk.toString("utf8"));
  });
  proc.stderr.on("data", chunk => {
    state.stderr = appendBounded(state.stderr, chunk.toString("utf8"));
  });
  proc.on("exit", (code, signal) => {
    state.exited = true;
    state.exitCode = code;
    state.exitSignal = signal;
    for (const fn of state.exitListeners) fn(code, signal);
    state.exitListeners.clear();
  });

  function formatLogs() {
    const parts = [];
    if (state.stderr.trim()) parts.push(`stderr:\n${state.stderr.trim()}`);
    if (state.stdout.trim()) parts.push(`stdout:\n${state.stdout.trim()}`);
    return parts.join("\n");
  }

  async function discoverDebugPort() {
    const activePortPath = path.join(userDataDir, "DevToolsActivePort");
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;

    return await new Promise((resolve, reject) => {
      let done = false;
      const finish = (err, val) => {
        if (done) return;
        done = true;
        clearInterval(pollTimer);
        state.exitListeners.delete(onExit);
        if (err) reject(err);
        else resolve(val);
      };

      const onExit = (code, signal) => {
        finish(new Error(`Browser exited early before DevTools became ready (code=${code}, signal=${signal}).\n${formatLogs()}`));
      };
      proc.once("error", err => finish(err));
      if (state.exited) {
        onExit(state.exitCode, state.exitSignal);
        return;
      }
      state.exitListeners.add(onExit);

      const pollTimer = setInterval(() => {
        try {
          if (fs.existsSync(activePortPath)) {
            const raw = fs.readFileSync(activePortPath, "utf8").trim();
            const [portLine] = raw.split(/\r?\n/);
            const port = Number.parseInt(portLine, 10);
            if (Number.isInteger(port) && port > 0 && port <= 65535) {
              finish(null, port);
              return;
            }
          }
        } catch {
          // File may still be flushing; retry until deadline.
        }
        if (Date.now() >= deadline) {
          finish(new Error(`Timed out after ${STARTUP_TIMEOUT_MS}ms waiting for DevToolsActivePort in ${userDataDir}.\n${formatLogs()}`));
        }
      }, 50);
    });
  }

  return { state, formatLogs, discoverDebugPort };
}

async function waitForPageTarget(port, browserState, formatLogs) {
  const deadline = Date.now() + TARGET_TIMEOUT_MS;
  let lastErr = null;
  while (Date.now() < deadline) {
    if (browserState.exited) {
      throw new Error(`Browser exited early while waiting for page target (code=${browserState.exitCode}, signal=${browserState.exitSignal}).\n${formatLogs()}`);
    }
    try {
      const remaining = Math.max(500, Math.min(COMMAND_TIMEOUT_MS, deadline - Date.now()));
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(remaining)
      });
      if (res.ok) {
        const targets = await res.json();
        const pageTarget = targets.find(t => t.type === "page" && t.webSocketDebuggerUrl);
        if (pageTarget) return pageTarget;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(
    `Timed out after ${TARGET_TIMEOUT_MS}ms waiting for a DevTools page target on port ${port}` +
    (lastErr ? ` (last error: ${lastErr.message})` : "") +
    `\n${formatLogs()}`
  );
}

async function createCdpClient(pageWsUrl, browserState) {
  const ws = new WebSocket(pageWsUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("CDP WebSocket open timeout")), COMMAND_TIMEOUT_MS);
    const onExit = (code, signal) => {
      clearTimeout(t);
      reject(new Error(`Browser exited while opening CDP WebSocket (code=${code}, signal=${signal})`));
    };
    browserState.exitListeners.add(onExit);
    ws.addEventListener("open", () => {
      clearTimeout(t);
      browserState.exitListeners.delete(onExit);
      resolve();
    }, { once: true });
    ws.addEventListener("error", err => {
      clearTimeout(t);
      browserState.exitListeners.delete(onExit);
      reject(err instanceof Error ? err : new Error("CDP WebSocket error"));
    }, { once: true });
  });

  let seq = 0;
  const pending = new Map();
  const exceptions = [];
  const consoleErrors = [];

  function rejectAllPending(reason) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(new Error(reason));
    }
  }

  const onBrowserExit = (code, signal) => {
    rejectAllPending(`Browser exited unexpectedly during CDP session (code=${code}, signal=${signal})`);
  };
  browserState.exitListeners.add(onBrowserExit);

  ws.addEventListener("close", () => {
    rejectAllPending("CDP WebSocket closed unexpectedly");
  });

  ws.addEventListener("message", ev => {
    const msg = JSON.parse(String(ev.data));
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params?.exceptionDetails || {};
      const desc = d.exception?.description || d.text || "Runtime exception";
      const loc = d.lineNumber !== undefined ? ` (line ${d.lineNumber + 1}:${(d.columnNumber ?? 0) + 1})` : "";
      exceptions.push(`${desc}${loc}`);
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      const args = (msg.params.args || []).map(a => a.value ?? a.description ?? "").join(" ").trim();
      if (args) consoleErrors.push(args);
    } else if (msg.method === "Log.entryAdded" && msg.params?.entry?.level === "error") {
      const text = msg.params.entry.text || "Browser log error";
      consoleErrors.push(text);
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`CDP error (${msg.error.code}): ${msg.error.message}`));
      else resolve(msg.result);
    }
  });

  function send(method, params = {}) {
    if (browserState.exited) {
      return Promise.reject(new Error(`Browser already exited before CDP command ${method}`));
    }
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP command timed out after ${COMMAND_TIMEOUT_MS}ms: ${method}`));
      }, COMMAND_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evalExpr(expression) {
    const result = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (result.exceptionDetails) {
      const desc = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
      throw new Error(`Page evaluation error: ${desc}`);
    }
    return result.result?.value;
  }

  return {
    send,
    evalExpr,
    exceptions,
    consoleErrors,
    close() {
      browserState.exitListeners.delete(onBrowserExit);
      try { ws.close(); } catch {}
    }
  };
}

async function stopProcess(proc) {
  if (!proc || proc.exitCode !== null) return;
  try { proc.kill("SIGTERM"); } catch {}
  await new Promise(resolve => {
    const timer = setTimeout(() => {
      if (proc.exitCode === null) {
        try { proc.kill("SIGKILL"); } catch {}
      }
      resolve();
    }, CLEANUP_TIMEOUT_MS);
    proc.once("exit", () => { clearTimeout(timer); resolve(); });
  });
}

async function main() {
  const bin = findBrowserBinary();
  if (!bin) {
    console.error("[smoke] FAIL: No Chromium/Chrome binary found. Set CHROME_BIN or install Chromium.");
    process.exit(1);
  }
  console.log(`[smoke] Using browser: ${bin}`);

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kf01-chrome-"));
  const { server, url, servedAssets } = await startStaticServer();
  let browser = null;
  let cdp = null;

  try {
    browser = launchBrowser(bin, userDataDir);
    const port = await browser.discoverDebugPort();
    const pageTarget = await waitForPageTarget(port, browser.state, browser.formatLogs);
    cdp = await createCdpClient(pageTarget.webSocketDebuggerUrl, browser.state);

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    await cdp.send("Page.navigate", { url });

    // Wait for game initialization with immediate exception diagnostics
    const deadline = Date.now() + COMMAND_TIMEOUT_MS;
    let ready = false;
    while (Date.now() < deadline) {
      if (cdp.exceptions.length > 0) {
        const curUrl = await cdp.evalExpr("window.location.href").catch(() => "(unknown)");
        throw new Error(
          `Uncaught JS exception during page initialization at ${curUrl}:\n- ${cdp.exceptions.join("\n- ")}`
        );
      }
      ready = await cdp.evalExpr("Boolean(window.__KF__ && document.querySelectorAll('#field .plot').length === 16)");
      if (ready) break;
      await new Promise(r => setTimeout(r, 150));
    }
    if (!ready) {
      const diag = await cdp.evalExpr(`({
        href: window.location.href,
        readyState: document.readyState,
        title: document.title,
        hasKF: Boolean(window.__KF__),
        plots: document.querySelectorAll('#field .plot').length
      })`).catch(err => ({ evalError: err.message }));
      throw new Error(
        `Game did not initialize within ${COMMAND_TIMEOUT_MS}ms.\n` +
        `Page diagnostics: ${JSON.stringify(diag)}\n` +
        `JS exceptions: ${cdp.exceptions.length ? cdp.exceptions.join(" | ") : "none"}\n` +
        `Console errors: ${cdp.consoleErrors.length ? cdp.consoleErrors.join(" | ") : "none"}`
      );
    }

    // 1. Verify native ES module boundary (all 8 production modules), single init, welcome modal & Turkish HUD
    for (const reqMod of [
      "/src/core/rules.mjs",
      "/src/core/actions.mjs",
      "/src/core/economy-actions.mjs",
      "/src/core/progression-actions.mjs",
      "/src/core/world-actions.mjs",
      "/src/core/scheduler-actions.mjs",
      "/src/core/save-state.mjs",
      "/src/adapters/storage-adapter.mjs",
      "/src/ui/farm-art.mjs",
      "/src/ui/farm-audio.mjs",
      "/src/ui/farm-music.mjs",
      "/src/ui/farm-world-art.mjs",
      "/src/ui/farm-hud.mjs",
      "/src/ui/farm-guide.mjs", "/src/ui/farm-goals.mjs"
    ]) {
      if (!servedAssets.has(reqMod)) {
        throw new Error(`Expected ${reqMod} to be requested over HTTP; served: ${[...servedAssets].join(", ")}`);
      }
    }
    const initCheck = await cdp.evalExpr(`(() => {
      document.getElementById('okWelcome').click();
      const boot = window.__KF__.getBootInfo();
      return {
        title: document.title,
        coins: window.__KF__.getState().coins,
        welcomeOpen: document.getElementById('welcomeModal').classList.contains('on'),
        bootCount: boot.bootCount,
        activeLoop: boot.activeLoop,
        hasRuleFn: typeof window.__KF__.rules?.cropMarketUnitPrice === 'function',
        hasActionFn: typeof window.__KF__.actions?.plantFieldPlot === 'function',
        hasEconomyFn: typeof window.__KF__.economyActions?.beginFieldHarvest === 'function',
        hasProgressionFn: typeof window.__KF__.progressionActions?.grantXp === 'function',
        hasWorldFn: typeof window.__KF__.worldActions?.advanceSeasonIfDue === 'function',
        hasSchedulerFn: typeof window.__KF__.schedulerActions?.beginAutoFarmCycle === 'function',
        hasSaveStateFn: typeof window.__KF__.saveState?.validateAndMigrateSave === 'function',
        hasStorageAdapterFn: typeof window.__KF__.storageAdapter?.createStorageAdapter === 'function',
        hasFarmArtFn: typeof window.__KF__.farmArt?.getPlotVisual === 'function',
        hasFarmAudioFn: typeof window.__KF__.farmAudio?.createAudioController === 'function',
        hasFarmMusicFn: typeof window.__KF__.farmMusic?.getSeasonArrangement === 'function',
        hasFarmWorldArtFn: typeof window.__KF__.farmWorldArt?.getAnimalHabitatVisual === 'function',
        hasFarmHudFn: typeof window.__KF__.farmHud?.createModalA11yController === 'function',
        seasonAttr: document.documentElement.getAttribute('data-season'),
        toolSpritesLoaded: [...document.querySelectorAll('#tools .tool-sprite')].every(img => img.complete && img.naturalWidth > 0),
        desktopOverflow: document.documentElement.scrollWidth > window.innerWidth + 1
      };
    })()`);
    if (
      initCheck.title !== "Küçük Çiftlik" ||
      initCheck.coins !== 20 ||
      initCheck.welcomeOpen ||
      initCheck.bootCount !== 1 ||
      !initCheck.activeLoop ||
      !initCheck.hasRuleFn ||
      !initCheck.hasActionFn ||
      !initCheck.hasEconomyFn ||
      !initCheck.hasProgressionFn ||
      !initCheck.hasWorldFn ||
      !initCheck.hasSchedulerFn ||
      !initCheck.hasSaveStateFn ||
      !initCheck.hasStorageAdapterFn ||
      !initCheck.hasFarmArtFn ||
      !initCheck.hasFarmAudioFn ||
      !initCheck.hasFarmMusicFn ||
      !initCheck.hasFarmWorldArtFn ||
      !initCheck.hasFarmHudFn ||
      !initCheck.seasonAttr ||
      !initCheck.toolSpritesLoaded ||
      initCheck.desktopOverflow
    ) {
      throw new Error(`Unexpected init/module state: ${JSON.stringify(initCheck)}`);
    }

    // 2. Plant, water, mature, harvest, sell via real DOM controls
    const loopCheck = await cdp.evalExpr(`(() => {
      const plot0 = document.querySelector('#field .plot[data-idx="0"]');
      plot0.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const afterPlant = window.__KF__.getState().plots[0].crop;
      const coinsAfterPlant = window.__KF__.getState().coins;

      document.getElementById('qWater').click();
      const isWet = window.__KF__.getState().plots[0].wet;

      window.__KF__.getState().plots[0].at -= 60000;
      window.__KF__.api.render();
      document.getElementById('qHarvest').click();
      const wheatInv = window.__KF__.getState().inv.wheat;

      const sellBtn = document.querySelector('#inv .mk[data-k="wheat"]');
      sellBtn.click();
      return {
        afterPlant,
        coinsAfterPlant,
        isWet,
        wheatInv,
        wheatAfterSell: window.__KF__.getState().inv.wheat,
        coinsAfterSell: window.__KF__.getState().coins
      };
    })()`);
    if (loopCheck.afterPlant !== "wheat" || !loopCheck.isWet || loopCheck.wheatInv < 1 || loopCheck.wheatAfterSell !== 0 || loopCheck.coinsAfterSell <= loopCheck.coinsAfterPlant) {
      throw new Error(`Core gameplay smoke assertion failed: ${JSON.stringify(loopCheck)}`);
    }

    // 3. Export, reject invalid import, re-import valid save, and full reset
    const saveCheck = await cdp.evalExpr(`(() => {
      document.getElementById('btnSettings').click();
      document.getElementById('btnExport').click();
      const exported = document.getElementById('saveBox').value;

      document.getElementById('saveBox').value = '{"coins":-999,"plots":[]}';
      document.getElementById('btnImport').click();
      const invalidMsg = document.getElementById('saveStatus').textContent;
      const coinsAfterInvalid = window.__KF__.getState().coins;

      // Browser-native Base64 decoding: BOM inside the decoded JSON was
      // rejected by the previous implementation and must remain rejected.
      const persistedBeforeBom = localStorage.getItem('ciftlik-v2');
      const stateBeforeBom = window.__KF__.getState();
      const bomCode = btoa(String.fromCharCode(0xef,0xbb,0xbf) + atob(exported));
      document.getElementById('saveBox').value = bomCode;
      document.getElementById('btnImport').click();
      const bomRejected = document.getElementById('saveStatus').textContent === 'Geçersiz kayıt kodu.';
      const bomPreserved = persistedBeforeBom !== null && window.__KF__.getState() === stateBeforeBom &&
        localStorage.getItem('ciftlik-v2') === persistedBeforeBom;

      document.getElementById('saveBox').value = exported;
      document.getElementById('btnImport').click();
      const validMsg = document.getElementById('saveStatus').textContent;

      const beforeReset = window.__KF__.getState();
      document.getElementById('btnReset').click();
      const resetConfirmation = window.__KF__.getState() === beforeReset &&
        document.getElementById('btnReset').textContent === 'Emin misin? Tekrar tıkla';
      document.getElementById('btnReset').click();
      return {
        exportedLen: exported.length,
        invalidMsg,
        coinsAfterInvalid,
        validMsg,
        bomRejected,
        bomPreserved,
        resetConfirmation,
        coinsAfterReset: window.__KF__.getState().coins
      };
    })()`);
    if (saveCheck.exportedLen < 20 || !/Geçersiz/i.test(saveCheck.invalidMsg) || !/başarıyla/i.test(saveCheck.validMsg) || !saveCheck.bomRejected || !saveCheck.bomPreserved || !saveCheck.resetConfirmation || saveCheck.coinsAfterReset !== 20) {
      throw new Error(`Save/reset smoke assertion failed: ${JSON.stringify(saveCheck)}`);
    }

    // KF-03B: in a real browser with default sources, confetti must not draw from Math.random.
    // The reset above makes the daily reward claimable; everything here runs synchronously.
    const confettiCheck = await cdp.evalExpr(`(() => {
      const pieces = () => [...document.querySelectorAll('body > .pop')].filter(e => e.style.left.endsWith('vw'));
      const before = pieces().length;
      const originalRandom = Math.random;
      let draws = 0;
      Math.random = () => { draws++; return originalRandom(); };
      try { document.getElementById('btnClaimDaily').onclick(); } finally { Math.random = originalRandom; }
      const added = pieces().slice(before);
      return { draws, pieces: added.length, positions: new Set(added.map(e => e.style.left)).size };
    })()`);
    if (confettiCheck.draws !== 0 || confettiCheck.pieces !== 24 || confettiCheck.positions < 20) {
      throw new Error(`Confetti random source smoke assertion failed: ${JSON.stringify(confettiCheck)}`);
    }

    // 3a. KF-UX.5D: both copy methods fail -> no success claim, whole code stays selected
    const copyFail = await cdp.evalExpr(`(async () => {
      const ownClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      const originalExec = document.execCommand;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('NotAllowedError')) }
      });
      document.execCommand = () => false;
      try {
        document.getElementById('btnSettings').click();
        document.getElementById('btnExport').click();
        await new Promise(resolve => setTimeout(resolve, 50));
        const box = document.getElementById('saveBox');
        // A failing autosave must not replace the manual-copy instruction.
        const originalSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
        try { window.__KF__.api.save(); } finally { Storage.prototype.setItem = originalSetItem; }
        const copyEl = document.getElementById('copyStatus');
        const saveEl = document.getElementById('saveStatus');
        const visible = el => el.getClientRects().length > 0 && el.offsetHeight > 0;
        return {
          status: copyEl.textContent,
          warning: saveEl.textContent,
          bothVisible: visible(copyEl) && visible(saveEl),
          length: box.value.length,
          start: box.selectionStart,
          end: box.selectionEnd,
          focused: document.activeElement === box,
          selectable: getComputedStyle(box).userSelect !== 'none'
        };
      } finally {
        document.execCommand = originalExec;
        if (ownClipboard) Object.defineProperty(navigator, 'clipboard', ownClipboard);
        else delete navigator.clipboard;
        document.getElementById('closeSettings').click();
      }
    })()`);
    if (!/Otomatik kopyalanamadı/.test(copyFail.status) || copyFail.length < 20 || copyFail.start !== 0 || copyFail.end !== copyFail.length || !copyFail.focused || !copyFail.selectable || !/^Kayıt yazılamadı\./.test(copyFail.warning) || !copyFail.bothVisible) {
      throw new Error(`Copy fallback smoke assertion failed: ${JSON.stringify(copyFail)}`);
    }

    // 3b. Verify KF-UX.2 audio unlock, independent toggles & volume controls, and save-schema isolation
    // Use real CDP input rather than synthetic dispatchEvent: only trusted input can unlock audio.
    const preAudio = await cdp.evalExpr("window.__KF__.audio.getDiagnostics()");
    if (preAudio.hasContext || preAudio.unlocked) {
      throw new Error(`Audio initialized before trusted user input: ${JSON.stringify(preAudio)}`);
    }
    const settingsPoint = await cdp.evalExpr(`(() => {
      const button = document.getElementById('btnSettings');
      button.scrollIntoView({ block: 'center' });
      const r = button.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...settingsPoint, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...settingsPoint, button: "left", clickCount: 1 });
    let audioReady = false;
    const audioDeadline = Date.now() + 5000;
    while (Date.now() < audioDeadline) {
      audioReady = await cdp.evalExpr("window.__KF__.audio.getDiagnostics().contextState === 'running'");
      if (audioReady) break;
      await new Promise(r => setTimeout(r, 100));
    }
    if (!audioReady) throw new Error("AudioContext did not enter running state after trusted input");
    const audioCheck = await cdp.evalExpr(`(() => {
      const diagUnlocked = window.__KF__.audio.getDiagnostics();
      document.getElementById('btnSettings').click();
      const volMusic = document.getElementById('volMusic');
      volMusic.value = '45';
      volMusic.oninput({ target: volMusic });
      const volSfx = document.getElementById('volSfx');
      volSfx.value = '60';
      volSfx.oninput({ target: volSfx });
      document.getElementById('modalAmbience').click();
      const afterToggle = window.__KF__.audio.getDiagnostics();
      document.getElementById('modalAmbience').click();
      document.getElementById('closeSettings').click();
      const savedGame = JSON.parse(JSON.parse(localStorage.getItem('ciftlik-v2')).save);
      const savedAudio = JSON.parse(localStorage.getItem('ciftlik-audio-v1') || '{}');
      return {
        unlocked: diagUnlocked.unlocked && diagUnlocked.contextState === "running",
        ambOffAfterToggle: afterToggle.prefs.ambienceOn === false,
        musicVol: savedAudio.musicVol,
        sfxVol: savedAudio.sfxVol,
        schemaVersion: savedGame.schemaVersion,
        noLeakToGameSave: savedGame.musicVol === undefined && savedGame.ambienceOn === undefined
      };
    })()`);
    if (
      !audioCheck.unlocked ||
      !audioCheck.ambOffAfterToggle ||
      audioCheck.musicVol !== 0.45 ||
      audioCheck.sfxVol !== 0.6 ||
      audioCheck.schemaVersion !== 2 ||
      !audioCheck.noLeakToGameSave
    ) {
      throw new Error(`Audio smoke check failed: ${JSON.stringify(audioCheck)}`);
    }

    // 3c. Verify KF-UX.3 animals, workshop, market & NPC SVG assets render cleanly
    const worldArtCheck = await cdp.evalExpr(`(async () => {
      window.__KF__.api.switchTab('workshop');
      const habitatImgs = [...document.querySelectorAll('#tab-workshop .habitat-sprite')];
      const recipeImgs = [...document.querySelectorAll('#recipes .item-sprite')];
      await Promise.all([...habitatImgs, ...recipeImgs].map(img => img.decode()));
      window.__KF__.api.switchTab('market');
      window.__KF__.api.spawnFarmer();
      window.__KF__.api.render();
      const npcImgs = [...document.querySelectorAll('#farmers .npc-sprite')];
      const invImgs = [...document.querySelectorAll('#inv .item-sprite')];
      await Promise.all([...npcImgs, ...invImgs].map(img => img.decode()));
      return {
        habitatCount: habitatImgs.length,
        habitatsLoaded: habitatImgs.every(i => i.complete && i.naturalWidth > 0),
        recipeCount: recipeImgs.length,
        recipesLoaded: recipeImgs.every(i => i.complete && i.naturalWidth > 0),
        npcCount: npcImgs.length,
        npcsLoaded: npcImgs.every(i => i.complete && i.naturalWidth > 0),
        invCount: invImgs.length,
        invLoaded: invImgs.every(i => i.complete && i.naturalWidth > 0)
      };
    })()`);
    if (
      worldArtCheck.habitatCount !== 3 || !worldArtCheck.habitatsLoaded ||
      worldArtCheck.recipeCount < 9 || !worldArtCheck.recipesLoaded ||
      worldArtCheck.npcCount < 1 || !worldArtCheck.npcsLoaded ||
      worldArtCheck.invCount < 1 || !worldArtCheck.invLoaded
    ) {
      throw new Error(`KF-UX.3 world art smoke check failed: ${JSON.stringify(worldArtCheck)}`);
    }

    // Exercise the real render path: className updates must not erase live feedback.
    await cdp.send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
    const fxCheck = await cdp.evalExpr(`(() => {
      const k=window.__KF__, s=k.getState(), a=k.api;
      s.crow=null; s.coins=Math.max(s.coins,100); s.tool="wheat";
      Object.assign(s.plots[0],{open:true,crop:null,wet:false,at:0,dur:0});
      a.render(); k.fx.clear(); a.clickPlot(0);
      const el=document.querySelector("#field .plot");
      const pulse=el.classList.contains("fx-hit-plant");
      const animation=getComputedStyle(el).animationName;
      k.fx.clear();
      return {pulse,animation,cleaned:!el.classList.contains("fx-hit-plant")&&k.fx.getStats().activeTimers===0};
    })()`);
    if(!fxCheck.pulse||fxCheck.animation!=="fxBounce"||!fxCheck.cleaned) {
      throw new Error(`Visual feedback smoke check failed: ${JSON.stringify(fxCheck)}`);
    }
    await cdp.send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    const reduced=await cdp.evalExpr(`window.__KF__.fx.trigger("plant",document.querySelector("#field .plot"))`);
    if(reduced.ok||reduced.reason!=="REDUCED_MOTION") throw new Error("Reduced-motion feedback was not suppressed");
    await cdp.send("Emulation.setEmulatedMedia", {features:[]});

    // 4. Verify local SVG assets served over HTTP & mobile viewport layout (390x844) without overflow
    if (![...servedAssets].some(a => a.startsWith("/assets/farm/"))) {
      throw new Error(`Expected local /assets/farm/*.svg assets to be served over HTTP; served: ${[...servedAssets].join(", ")}`);
    }
    // 3d. Verify KF-UX.5A Steward management panel, independent crop select, reserve input & toggle
    const stewardCheck = await cdp.evalExpr(`(() => {
      const k = window.__KF__, s = k.getState(), a = k.api;
      s.xp = k.rules.levelThreshold(5);
      s.coins = 5000;
      s.up.auto = 2;
      s.tool = "water";
      a.render();
      const panelVisible = document.getElementById('stewardPanel').style.display === 'block';
      const expandBtn = document.getElementById('stewardExpand');
      expandBtn.click();
      const expanded = expandBtn.getAttribute('aria-expanded') === 'true' && !document.getElementById('stewardBody').hasAttribute('hidden');
      const sel = document.getElementById('stewardCrop');
      sel.value = 'carrot';
      sel.onchange({ target: sel });
      const minIn = document.getElementById('stewardMinCoins');
      minIn.focus();
      minIn.value = '12';
      s.autoOn = true;
      s.lastAuto = 0;
      a.tick();
      a.render();
      if(minIn.value !== '12') throw new Error('Reserve edit lost during tick');
      minIn.value = '120';
      minIn.onchange({ target: minIn });
      minIn.value = '';
      minIn.onchange({target:minIn});
      if(minIn.value !== '120') throw new Error('Blank input cleared reserve');
      minIn.blur();
      const waterLocked = document.getElementById('stewardWater').disabled === true;
      const saved = JSON.parse(JSON.parse(localStorage.getItem('ciftlik-v2')).save);
      return {
        panelVisible,
        expanded,
        plantCrop: s.steward?.plantCrop,
        minCoins: s.steward?.minCoins,
        waterLocked,
        savedPlantCrop: saved.steward?.plantCrop,
        savedSchema: saved.schemaVersion
      };
    })()`);
    if (
      !stewardCheck.panelVisible ||
      !stewardCheck.expanded ||
      stewardCheck.plantCrop !== "carrot" ||
      stewardCheck.minCoins !== 120 ||
      !stewardCheck.waterLocked ||
      stewardCheck.savedPlantCrop !== "carrot" ||
      stewardCheck.savedSchema !== 2
    ) {
      throw new Error(`KF-UX.5A Steward UI smoke check failed: ${JSON.stringify(stewardCheck)}`);
    }

    // 4a. Multi-viewport responsive check across all 7 required widths (320..1440px) without overflow-x:hidden masking
    const viewports = [
      { width: 320, height: 680, mobile: true, expectTwoCol: false },
      { width: 390, height: 844, mobile: true, expectTwoCol: false },
      { width: 430, height: 932, mobile: true, expectTwoCol: false },
      { width: 768, height: 1024, mobile: false, expectTwoCol: false },
      { width: 1024, height: 900, mobile: false, expectTwoCol: true },
      { width: 1280, height: 900, mobile: false, expectTwoCol: true },
      { width: 1440, height: 900, mobile: false, expectTwoCol: true }
    ];
    for (const vp of viewports) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: vp.mobile ? 2 : 1,
        mobile: vp.mobile
      });
      const vpCheck = await cdp.evalExpr(`(() => {
        const tabs = ['market', 'workshop', 'quests', 'shop'];
        let maxScroll = 0;
        for (const t of tabs) {
          window.__KF__.api.switchTab(t, false);
          maxScroll = Math.max(maxScroll, document.documentElement.scrollWidth, document.body.scrollWidth);
        }
        window.__KF__.api.switchTab('market', false);
        const farmRect = document.getElementById('farmColumn').getBoundingClientRect();
        const panelRect = document.getElementById('panelColumn').getBoundingClientRect();
        const toolsEl = document.getElementById('tools');
        return {
          innerWidth: window.innerWidth,
          maxScroll,
          bodyOverflowX: getComputedStyle(document.body).overflowX,
          isTwoCol: panelRect.left >= farmRect.right - 2 && Math.abs(panelRect.top - farmRect.top) < 80,
          plotCount: document.querySelectorAll('#field .plot').length,
          stageWidth: document.getElementById('farmStage')?.getBoundingClientRect()?.width || 0,
          toolsHasInnerScroll: toolsEl.scrollHeight > toolsEl.clientHeight + 2
        };
      })()`);
      if (
        vpCheck.maxScroll > vpCheck.innerWidth + 1 ||
        vpCheck.bodyOverflowX === "hidden" ||
        vpCheck.isTwoCol !== vp.expectTwoCol ||
        vpCheck.plotCount !== 16 ||
        vpCheck.stageWidth <= 0 ||
        (vp.width >= 768 && vpCheck.toolsHasInnerScroll)
      ) {
        throw new Error(`Viewport ${vp.width}px layout check failed: ${JSON.stringify(vpCheck)}`);
      }
    }
    await cdp.send("Emulation.clearDeviceMetricsOverride");

    // 4b. Verify theme switching (light/dark/auto), keyboard tab navigation & Escape modal dismissal
    const uxCheck = await cdp.evalExpr(`(() => {
      document.querySelector('[data-th="dark"]').click();
      const darkAttr = document.documentElement.getAttribute('data-theme');
      document.querySelector('[data-th="light"]').click();
      const lightAttr = document.documentElement.getAttribute('data-theme');
      document.querySelector('[data-th="auto"]').click();
      const autoRemoved = !document.documentElement.hasAttribute('data-theme');

      window.__KF__.api.switchTab('market', false);
      const marketTab = document.getElementById('tabbtn-market');
      marketTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const afterRight = window.__KF__.getState().tab;
      const wsSelected = document.getElementById('tabbtn-workshop').getAttribute('aria-selected') === 'true';
      const marketHidden = document.getElementById('tab-market').hasAttribute('hidden');
      document.getElementById('tabbtn-workshop').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      const afterEnd = window.__KF__.getState().tab;
      window.__KF__.api.switchTab('market', false);

      document.getElementById('btnSettings').click();
      const settingsOpenAria = document.getElementById('settingsModal').getAttribute('aria-hidden');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const settingsClosed = !document.getElementById('settingsModal').classList.contains('on');
      const settingsClosedAria = document.getElementById('settingsModal').getAttribute('aria-hidden');

      return {
        darkAttr, lightAttr, autoRemoved,
        afterRight, wsSelected, marketHidden, afterEnd,
        settingsOpenAria, settingsClosed, settingsClosedAria
      };
    })()`);
    if (
      uxCheck.darkAttr !== "dark" ||
      uxCheck.lightAttr !== "light" ||
      !uxCheck.autoRemoved ||
      uxCheck.afterRight !== "workshop" ||
      !uxCheck.wsSelected ||
      !uxCheck.marketHidden ||
      uxCheck.afterEnd !== "shop" ||
      uxCheck.settingsOpenAria !== "false" ||
      !uxCheck.settingsClosed ||
      uxCheck.settingsClosedAria !== "true"
    ) {
      throw new Error(`KF-UX.4 theme/keyboard/modal smoke check failed: ${JSON.stringify(uxCheck)}`);
    }

    await runTouchChecks(cdp);
    await runLayoutChecks(cdp);

    if (cdp.exceptions.length > 0) {
      throw new Error(`Uncaught browser exceptions: ${cdp.exceptions.join("; ")}`);
    }
    console.log("[smoke] PASS: Browser smoke checks succeeded with 0 uncaught exceptions.");
  } finally {
    if (cdp) cdp.close();
    if (browser) await stopProcess(browser.state.proc);
    await new Promise(resolve => {
      const t = setTimeout(() => resolve(), CLEANUP_TIMEOUT_MS);
      server.close(() => { clearTimeout(t); resolve(); });
    });
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch(err => {
  console.error(`[smoke] FAIL: ${err.message}`);
  process.exit(1);
});
