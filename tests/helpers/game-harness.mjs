import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as coreRules from "../../src/core/rules.mjs";
import * as coreActions from "../../src/core/actions.mjs";
import * as coreEconomyActions from "../../src/core/economy-actions.mjs";
import * as coreProgressionActions from "../../src/core/progression-actions.mjs";
import * as coreWorldActions from "../../src/core/world-actions.mjs";
import * as coreSchedulerActions from "../../src/core/scheduler-actions.mjs";
import * as coreSaveState from "../../src/core/save-state.mjs";
import * as coreStorageAdapter from "../../src/adapters/storage-adapter.mjs";
import * as uiFarmArt from "../../src/ui/farm-art.mjs";
import * as uiFarmAudio from "../../src/ui/farm-audio.mjs";
import * as uiFarmMusic from "../../src/ui/farm-music.mjs";
import * as uiFarmWorldArt from "../../src/ui/farm-world-art.mjs";
import * as uiFarmHud from "../../src/ui/farm-hud.mjs";
import * as uiFarmGuide from "../../src/ui/farm-guide.mjs";
import * as uiFarmGoals from "../../src/ui/farm-goals.mjs";
import * as coreGameFlow from "../../src/core/game-flow.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

export function createMulberry32(seed = 1337) {
  let a = seed >>> 0;
  return function nextRandom() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class FakeClassList {
  constructor(el) {
    this._el = el;
    this._set = new Set();
  }
  _syncFromString(str) {
    this._set = new Set(String(str || "").trim().split(/\s+/).filter(Boolean));
  }
  _toString() {
    return [...this._set].join(" ");
  }
  add(...cls) {
    cls.forEach(c => { if (c) this._set.add(c); });
  }
  remove(...cls) {
    cls.forEach(c => this._set.delete(c));
  }
  toggle(c, force) {
    if (force === undefined) {
      if (this._set.has(c)) { this._set.delete(c); return false; }
      this._set.add(c); return true;
    }
    if (force) { this._set.add(c); return true; }
    this._set.delete(c); return false;
  }
  contains(c) {
    return this._set.has(c);
  }
}

class FakeElement {
  constructor(tagName, ownerDocument, id = "") {
    this.tagName = String(tagName || "div").toUpperCase();
    this.ownerDocument = ownerDocument;
    this.id = id;
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.attributes = new Map();
    this.style = {
      setProperty(k, v) { this[k] = v; },
      getPropertyValue(k) { return this[k] || ""; }
    };
    this.classList = new FakeClassList(this);
    this.disabled = false;
    this.value = "";
    this.textContent = "";
    this._innerHTML = "";
    this.onclick = null;
    this._listeners = new Map();
    if (id) ownerDocument._registerId(id, this);
  }

  get className() {
    return this.classList._toString();
  }
  set className(v) {
    this.classList._syncFromString(v);
  }
  get firstChild() {
    return this.children[0] || null;
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(html) {
    this._innerHTML = String(html || "");
    this.children = [];
    parseSimpleFragment(this._innerHTML, this, this.ownerDocument);
  }
  insertAdjacentHTML(_pos, html) {
    const chunk = String(html || "");
    this._innerHTML += chunk;
    parseSimpleFragment(chunk, this, this.ownerDocument);
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    if (child.id) this.ownerDocument._registerId(child.id, child);
    return child;
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  setAttribute(k, v) {
    const val = String(v);
    this.attributes.set(k, val);
    if (k === "id") {
      this.id = val;
      this.ownerDocument._registerId(val, this);
    } else if (k === "class") {
      this.className = val;
    } else if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = val;
    } else if (k === "disabled") {
      this.disabled = true;
    }
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  removeAttribute(k) {
    this.attributes.delete(k);
    if (k === "disabled") this.disabled = false;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  click() {
    if (this.disabled) return;
    if (typeof this.onclick === "function") this.onclick({ target: this });
    const fns = this._listeners.get("click") || [];
    fns.forEach(fn => fn({ target: this }));
  }
  select() {}
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  dispatchEvent(ev) {
    const fns = this._listeners.get(ev.type) || [];
    fns.forEach(fn => fn(ev));
  }
  getBoundingClientRect() {
    return { left: 100, top: 100, width: 60, height: 60 };
  }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (matchesSimpleSelector(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = node => {
      for (const ch of node.children) {
        if (matchesSimpleSelector(ch, sel)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

function matchesSimpleSelector(el, sel) {
  const s = sel.trim();
  if (s.includes(" ")) {
    const parts = s.split(/\s+/);
    const last = parts[parts.length - 1];
    if (!matchesSimpleSelector(el, last)) return false;
    let anc = el.parentNode;
    let idx = parts.length - 2;
    while (anc && idx >= 0) {
      if (matchesSimpleSelector(anc, parts[idx])) idx--;
      anc = anc.parentNode;
    }
    return idx < 0;
  }
  if (s.startsWith("#")) return el.id === s.slice(1);
  if (s.startsWith(".")) return el.classList.contains(s.slice(1));
  if (s.startsWith("[") && s.endsWith("]")) {
    const attr = s.slice(1, -1);
    return el.attributes.has(attr) || (attr.startsWith("data-") && attr.slice(5) in el.dataset);
  }
  return el.tagName === s.toUpperCase();
}

function parseSimpleFragment(html, parent, doc) {
  const stack = [parent];
  const tokenRe = /<(\/)?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  const voidTags = new Set(["br", "hr", "img", "input", "meta", "link"]);
  let m;
  while ((m = tokenRe.exec(html)) !== null) {
    const [, isClose, tag, attrs, text] = m;
    const cur = stack[stack.length - 1];
    if (text !== undefined) {
      cur.textContent += text;
      continue;
    }
    const lower = tag.toLowerCase();
    if (isClose) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const el = new FakeElement(lower, doc);
    const attrRe = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let am;
    while ((am = attrRe.exec(attrs || "")) !== null) {
      const key = am[1];
      const val = am[2] ?? am[3] ?? am[4] ?? "";
      el.setAttribute(key, val);
    }
    cur.appendChild(el);
    if (!voidTags.has(lower) && !attrs.trim().endsWith("/")) {
      stack.push(el);
    }
  }
}

class FakeDocument {
  constructor() {
    this._byId = new Map();
    this.hidden = false;
    this.activeElement = null;
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this._listeners = new Map();
    this._initStaticDom();
  }
  _registerId(id, el) {
    this._byId.set(id, el);
  }
  _initStaticDom() {
    const ids = [
      "coins", "btnGift", "btnMusic", "btnMute", "btnSettings",
      "lv", "xpi", "xpt", "seasonPill", "seaE", "seaN", "seaT",
      "event", "evE", "evT", "hotBar", "guideBar", "guideTxt", "guideSizer", "closeGuide", "noticeSlot", "eventSizer",
      "tfAll", "tfTop", "tfHot", "tools",
      "quickbar", "qHarvest", "qPlant", "qWater", "qAuto", "stewardPanel", "stewardLevel", "stewardToggle", "stewardExpand", "stewardPlantPause", "stewardStatus", "stewardBody", "stewardCrop", "stewardCropHint", "stewardMinCoins", "stewardEgg", "stewardMilk", "stewardHoney", "stewardWater", "stewardTierNote", "stewardSummary", "stewardFieldPlan", "stewardFieldCounts", "stewardPlanDetails", "stewardPlanCrop", "stewardPlanCount", "stewardPlanApply", "stewardPlanClear", "stewardPlanMessage", "stewardGreenhouse", "stewardCropLabel",
      "workspaceGrid", "farmColumn", "panelColumn", "dragMode", "farmStage", "field", "ghWrap", "msg",
      "bdgMarket", "bdgWork", "bdgQuests", "bdgShop",
      "sell1", "sellAll", "inv", "neighbour", "farmers",
      "invTools", "invSearch", "invCatAll", "invCatCrop", "invCatAnimal", "invCatAtelier", "invStock", "invClear",
      "invPager", "invPrev", "invPageInfo", "invNext",
      "hen", "cow", "bee", "rfAll", "rfCan", "recipes",
      "quests", "evo", "stats", "achs",
      "land", "shop",
      "settingsModal", "closeSettings", "modalMusic", "btnShowTut", "btnTips", "goalsBox", "goalList", "modalMute", "modalAmbience", "volMusic", "volSfx", "volAmbience", "volMusicVal", "volSfxVal", "volAmbienceVal",
      "saveBox", "btnExport", "btnImport", "copyStatus", "saveStatus", "btnReset",
      "welcomeModal", "closeWelcome", "okWelcome",
      "dailyModal", "closeDaily", "dailyDesc", "streakGrid", "btnClaimDaily",
      "offlineModal", "closeOffline", "offBody", "okOffline",
      "legacyBox", "legacyNow", "legacyOld", "btnLegacyGet", "btnLegacyKeep",
      "rngCode", "btnRngCopy",
      "rngModal", "rngTitle", "rngText", "btnRng",
      "tabModal", "tabTitle", "tabText", "btnTab"
    ];
    for (const id of ids) {
      const el = new FakeElement("div", this, id);
      this.body.appendChild(el);
    }
    for (const tab of ["market", "workshop", "quests", "shop"]) {
      const btn = new FakeElement("button", this, `tabbtn-${tab}`);
      btn.className = "tab";
      btn.setAttribute("role", "tab");
      btn.setAttribute("data-tab", tab);
      btn.setAttribute("aria-controls", `tab-${tab}`);
      this.body.appendChild(btn);
      const panel = new FakeElement("section", this, `tab-${tab}`);
      panel.className = "panel-tab";
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", `tabbtn-${tab}`);
      this.body.appendChild(panel);
    }
    for (const th of ["auto", "light", "dark"]) {
      const b = new FakeElement("button", this);
      b.setAttribute("data-th", th);
      this.body.appendChild(b);
    }
  }
  getElementById(id) {
    return this._byId.get(id) || null;
  }
  createElement(tag) {
    return new FakeElement(tag, this);
  }
  querySelectorAll(sel) {
    return this.body.querySelectorAll(sel);
  }
  querySelector(sel) {
    return this.body.querySelector(sel);
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    const fns = this._listeners.get(ev.type) || [];
    fns.forEach(fn => fn(ev));
  }
  execCommand() { return true; }
}

// --- The farm on disk: this release writes ciftlik-v2 and only reads what older releases wrote ---

export const FARM_KEY = "ciftlik-v2";
export const LEGACY_KEY = "ciftlik-v1";

/** The save text the next visit would load: the one inside ciftlik-v2, else the older release's. */
export function farmText(storage) {
  const raw = storage.getItem(FARM_KEY);
  if (raw === null) return storage.getItem(LEGACY_KEY);
  try { return JSON.parse(raw).save ?? raw; } catch { return raw; }
}

/** True for the one write that moves an older release's save across, byte for byte. */
export function isMigrationCopy(storage, key, value) {
  if (key !== FARM_KEY || storage.getItem(FARM_KEY) !== null) return false;
  const legacy = storage.getItem(LEGACY_KEY);
  return legacy !== null && JSON.parse(value).save === legacy;
}

/** Calls `seen(saveText)` for every game save that reaches the disk. The migration copy is not one. */
export function onFarmWrite(storage, seen) {
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    const copy = isMigrationCopy(storage, key, String(value));
    setItem(key, value);
    if (key === FARM_KEY && !copy) seen(JSON.parse(value).save);
  };
}

export function createMemoryStorage(initial = {}, opts = {}) {
  const store = new Map(Object.entries(initial));
  const failOnSet = { value: !!opts.failOnSet };
  const failOnRemove = { value: !!opts.failOnRemove };
  return {
    _store: store,
    _failOnSet: failOnSet,
    _failOnRemove: failOnRemove,
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) {
      if (failOnSet.value) {
        const err = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        throw err;
      }
      store.set(k, String(v));
    },
    removeItem(k) {
      if (failOnRemove.value) {
        const err = new Error("SecurityError");
        err.name = "SecurityError";
        throw err;
      }
      store.delete(k);
    },
    clear() { store.clear(); }
  };
}

export function loadGame(options = {}) {
  const htmlPath = options.htmlPath || path.join(ROOT, "index.html");
  const html = fs.readFileSync(htmlPath, "utf8");
  const scriptBlocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const classicBlock = scriptBlocks.find(m => !/\btype\s*=\s*["']?module["']?/i.test(m[1] || ""));
  if (!classicBlock) throw new Error(`Could not find classic inline <script> in ${htmlPath}`);
  const scriptCode = classicBlock[2];

  let now = options.startTime ?? 1_760_000_000_000;
  const rng = options.random || createMulberry32(options.seed ?? 42);
  const storage = options.storage || createMemoryStorage(options.initialStorage || {});
  const doc = new FakeDocument();

  const timers = new Map();
  let nextTimerId = 1;

  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(now);
      else super(...args);
    }
    static now() {
      const value = now;
      now += options.clockReadStepMs ?? 0;
      if (options.onClockRead) options.onClockRead(value);
      return value;
    }
  }

  const MathProxy = Object.create(Math);
  MathProxy.random = () => rng();

  const windowListeners = new Map();
  const windowObj = {
    innerWidth: 600,
    innerHeight: 900,
    document: doc,
    localStorage: storage,
    navigator: {},
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener() {},
    setInterval(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { type: "interval", fn, ms });
      return id;
    },
    clearInterval(id) { timers.delete(id); },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { type: "timeout", fn, ms });
      return id;
    },
    clearTimeout(id) { timers.delete(id); }
  };

  const sandbox = {
    window: windowObj,
    self: windowObj,
    globalThis: windowObj,
    document: doc,
    localStorage: storage,
    navigator: windowObj.navigator,
    console,
    Date: MockDate,
    Math: MathProxy,
    setInterval: windowObj.setInterval,
    clearInterval: windowObj.clearInterval,
    setTimeout: windowObj.setTimeout,
    clearTimeout: windowObj.clearTimeout,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    encodeURIComponent,
    decodeURIComponent,
    escape: str => globalThis.escape(str),
    unescape: str => globalThis.unescape(str)
  };
  windowObj.Date = MockDate;
  windowObj.Math = MathProxy;
  if (options.crypto) windowObj.crypto = options.crypto;

  const context = vm.createContext(sandbox);
  vm.runInContext(scriptCode, context, { filename: htmlPath });
  if (typeof windowObj.__KF_INIT_APP__ !== "function") {
    throw new Error("Expected window.__KF_INIT_APP__ initializer to be defined by index.html");
  }
  // KF-03D.3/D.4: by default the page runs the way a player gets it, on the saved streams. It runs
  // in compatibility mode (KF-03D plan §8.1), drawing from `random` through an injected gameRandom,
  // when a test injects a source (`random`, `env.gameRandom`) or asks for it (`compat: true`).
  // KF_RNG_MODE=compat flips the default; run-all-tests.mjs runs the suite once each way.
  // `rngSeed` (two uint32 words) fixes a new farm's seed.
  const seeded = options.seeded || options.rngSeed !== undefined || !(options.compat ||
    options.random !== undefined || options.env?.gameRandom !== undefined || process.env.KF_RNG_MODE === "compat");
  const env = { ...options.env };
  // KF-04.1: a test says when it wants the neighbour, so the game's own switch cannot move old traces.
  env.npcEnabled ??= false;
  if (!seeded) env.gameRandom ??= () => rng();
  else if (options.rngSeed !== undefined) env.seedWords ??= () => options.rngSeed;
  windowObj.__KF_INIT_APP__(options.rules || coreRules, options.actions || coreActions, options.economyActions || coreEconomyActions, options.progressionActions || coreProgressionActions, options.worldActions || coreWorldActions, options.schedulerActions || coreSchedulerActions, options.saveState || coreSaveState, options.storageAdapter || coreStorageAdapter, options.farmArt || uiFarmArt, options.farmAudio || uiFarmAudio, options.farmMusic || uiFarmMusic, options.farmWorldArt || uiFarmWorldArt, options.farmHud || uiFarmHud, options.gameFlow || coreGameFlow, options.farmGuide || uiFarmGuide, options.farmGoals || uiFarmGoals, env);

  return {
    window: windowObj,
    document: doc,
    storage,
    kf: windowObj.__KF__,
    get now() { return now; },
    // Window events (pointer drag) reach the page only when a test sends them.
    dispatchWindow(type, event = {}) { (windowListeners.get(type) || []).forEach(fn => fn({ type, ...event })); },
    setTime(ts) { now = ts; },
    advance(ms) { now += ms; return now; },
    dispose() {
      if (windowObj.__KF__?.api?.stopLoop) windowObj.__KF__.api.stopLoop();
      timers.clear();
    }
  };
}
