// Küçük Çiftlik — Animals, Workshop Products, NPC Portraits & Visual Feedback (KF-UX.3)
// Pure deterministic visual presentation metadata + injectable reduced-motion-aware feedback controller.
// Zero Math.random(), zero Date.now(), zero localStorage, zero gameplay rules or state mutation.

export const ANIMAL_HABITAT_ASSETS = Object.freeze({
  hen: "./assets/farm/animals/hen-coop.svg",
  cow: "./assets/farm/animals/cow-barn.svg",
  bee: "./assets/farm/animals/bee-hive.svg"
});

export const BASE_PRODUCT_ASSETS = Object.freeze({
  egg: "./assets/farm/products/egg.svg",
  milk: "./assets/farm/products/milk.svg",
  honey: "./assets/farm/products/honey.svg",
  omelet: "./assets/farm/products/omelet.svg",
  butter: "./assets/farm/products/butter.svg",
  cheese: "./assets/farm/products/cheese.svg",
  cake: "./assets/farm/products/cake.svg",
  gozleme: "./assets/farm/products/gozleme.svg",
  icecream: "./assets/farm/products/icecream.svg",
  honeycake: "./assets/farm/products/honeycake.svg",
  parfait: "./assets/farm/products/parfait.svg",
  pie: "./assets/farm/products/pie.svg"
});

export const DYNAMIC_PRODUCT_ASSETS = Object.freeze({
  jar: "./assets/farm/products/artisan-jar.svg",
  bakery: "./assets/farm/products/artisan-bakery.svg"
});

export const NPC_PORTRAIT_ASSETS = Object.freeze({
  "Ayşe Teyze": "./assets/farm/npcs/ayse-teyze.svg",
  "Hasan Usta": "./assets/farm/npcs/hasan-usta.svg",
  "Zeynep": "./assets/farm/npcs/zeynep.svg",
  "Veli Amca": "./assets/farm/npcs/veli-amca.svg",
  "Elif": "./assets/farm/npcs/elif.svg",
  "Nermin Nine": "./assets/farm/npcs/nermin-nine.svg",
  "Tüccar Cemil": "./assets/farm/npcs/tuccar-cemil.svg",
  "Tüccar Selma": "./assets/farm/npcs/tuccar-selma.svg",
  "Tüccar Murat": "./assets/farm/npcs/tuccar-murat.svg"
});

export const NPC_FALLBACK_ASSET = "./assets/farm/npcs/npc-fallback.svg";

export const ALL_WORLD_ART_ASSETS = Object.freeze([
  ...Object.values(ANIMAL_HABITAT_ASSETS),
  ...Object.values(BASE_PRODUCT_ASSETS),
  ...Object.values(DYNAMIC_PRODUCT_ASSETS),
  ...Object.values(NPC_PORTRAIT_ASSETS),
  NPC_FALLBACK_ASSET
]);

export const MAX_FEEDBACK_BURSTS = 12;

export const FEEDBACK_SPECS = Object.freeze({
  plant: Object.freeze({ kind: "plant", className: "fx-hit-plant", burstClass: "fx-burst fx-plant", durationMs: 360 }),
  water: Object.freeze({ kind: "water", className: "fx-hit-water", burstClass: "fx-burst fx-water", durationMs: 420 }),
  harvest: Object.freeze({ kind: "harvest", className: "fx-hit-harvest", burstClass: "fx-burst fx-harvest", durationMs: 420 }),
  collect: Object.freeze({ kind: "collect", className: "fx-hit-collect", burstClass: "fx-burst fx-collect", durationMs: 420 }),
  craft: Object.freeze({ kind: "craft", className: "fx-hit-craft", burstClass: "fx-burst fx-craft", durationMs: 480 }),
  reward: Object.freeze({ kind: "reward", className: "fx-hit-reward", burstClass: "fx-burst fx-reward", durationMs: 520 }),
  unlock: Object.freeze({ kind: "unlock", className: "fx-hit-unlock", burstClass: "fx-burst fx-unlock", durationMs: 480 })
});

const BAKERY_SUFFIXES = ["Turtası", "Dondurması", "Keki"];

function hasOwn(obj, key) {
  return Boolean(obj && typeof key === "string" && Object.prototype.hasOwnProperty.call(obj, key));
}

export function hashStringDeterministic(str) {
  const input = String(str || "");
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = (((h << 5) + h) ^ input.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function getAnimalHabitatVisual(animalKey, params = {}) {
  const key = hasOwn(ANIMAL_HABITAT_ASSETS, animalKey) ? animalKey : "hen";
  const owned = Boolean(params.owned);
  const readyCount = Number.isFinite(params.readyCount) ? Math.max(0, params.readyCount) : 0;
  const capacity = Number.isFinite(params.capacity) ? Math.max(1, params.capacity) : 5;
  const isReady = owned && readyCount > 0;
  const isFull = owned && readyCount >= capacity;

  const prodKey = key === "hen" ? "egg" : key === "cow" ? "milk" : "honey";
  const alt =
    key === "hen"
      ? "Kümes ve Tavuk"
      : key === "cow"
        ? "Ahır ve İnek"
        : "Arı Kovanı ve Arılar";

  const stateClass = !owned
    ? "habitat-locked"
    : isFull
      ? "habitat-full"
      : isReady
        ? "habitat-ready"
        : "habitat-idle";

  return {
    animalKey: key,
    src: ANIMAL_HABITAT_ASSETS[key],
    alt,
    productKey: prodKey,
    productSrc: BASE_PRODUCT_ASSETS[prodKey],
    owned,
    readyCount,
    capacity,
    isReady,
    isFull,
    stateClass
  };
}

export function getProductVisual(productKey, productDef) {
  const key = typeof productKey === "string" ? productKey : "";
  const name = productDef && typeof productDef.n === "string" ? productDef.n : key;
  const emoji = productDef && typeof productDef.e === "string" ? productDef.e : "🫙";

  if (hasOwn(BASE_PRODUCT_ASSETS, key)) {
    return {
      kind: "base",
      productKey: key,
      category: "base",
      src: BASE_PRODUCT_ASSETS[key],
      alt: name,
      badgeEmoji: "",
      accentHue: null
    };
  }

  const isBakery = BAKERY_SUFFIXES.some(suf => name.endsWith(suf));
  const category = isBakery ? "bakery" : "jar";
  const hue = hashStringDeterministic(`${key}|${name}`) % 360;

  return {
    kind: "generated",
    productKey: key,
    category,
    src: DYNAMIC_PRODUCT_ASSETS[category],
    alt: name || "Atölye ürünü",
    badgeEmoji: emoji,
    accentHue: hue
  };
}

export function getInventoryItemVisual(itemKey, isProduct, itemDef, getCropVisualFn) {
  if (isProduct) {
    return getProductVisual(itemKey, itemDef);
  }
  if (typeof getCropVisualFn === "function") {
    return getCropVisualFn(itemKey, itemDef);
  }
  return getProductVisual(itemKey, itemDef);
}

export function getNpcPortraitVisual(npcName, isBulk = false, fallbackEmoji = "") {
  const name = typeof npcName === "string" ? npcName.trim() : "";
  const known = hasOwn(NPC_PORTRAIT_ASSETS, name);
  const bulk = Boolean(isBulk) || name.startsWith("Tüccar ");

  return {
    kind: known ? "named" : "fallback",
    role: bulk ? "merchant" : "farmer",
    name: name || "Köy Ziyaretçisi",
    src: known ? NPC_PORTRAIT_ASSETS[name] : NPC_FALLBACK_ASSET,
    alt: name || "Köy Ziyaretçisi",
    accentHue: known ? null : hashStringDeterministic(name || fallbackEmoji || "npc") % 360
  };
}

export function getFeedbackVisual(kind) {
  return hasOwn(FEEDBACK_SPECS, kind) ? FEEDBACK_SPECS[kind] : null;
}

export function createFeedbackController(options = {}) {
  const doc = options.document || (typeof document !== "undefined" ? document : null);
  const isReducedMotion =
    typeof options.isReducedMotion === "function"
      ? options.isReducedMotion
      : () => {
          try {
            return Boolean(
              typeof globalThis !== "undefined" &&
                typeof globalThis.matchMedia === "function" &&
                globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
            );
          } catch {
            return false;
          }
        };
  const setTimer = typeof options.setTimeoutFn === "function" ? options.setTimeoutFn : (fn, ms) => setTimeout(fn, ms);
  const clearTimer = typeof options.clearTimeoutFn === "function" ? options.clearTimeoutFn : id => clearTimeout(id);
  const maxActiveBursts =
    Number.isInteger(options.maxActiveBursts) && options.maxActiveBursts > 0
      ? options.maxActiveBursts
      : MAX_FEEDBACK_BURSTS;

  const activeTimers = new Set();
  const activeBursts = new Set();
  const activeClassCleanups = new Map();
  let destroyed = false;

  function clearElementClass(targetEl, cls) {
    if (!targetEl || !targetEl.classList) return;
    try {
      targetEl.classList.remove(cls);
    } catch {}
  }

  function removeBurst(burstEntry) {
    if (!burstEntry || burstEntry.removed) return;
    burstEntry.removed = true;
    activeBursts.delete(burstEntry);
    if (burstEntry.timerId !== null) {
      clearTimer(burstEntry.timerId);
      activeTimers.delete(burstEntry.timerId);
      burstEntry.timerId = null;
    }
    try {
      if (burstEntry.node && typeof burstEntry.node.remove === "function") {
        burstEntry.node.remove();
      }
    } catch {}
  }

  function trigger(kind, targetEl) {
    if (destroyed) return { ok: false, reason: "DESTROYED" };
    const spec = getFeedbackVisual(kind);
    if (!spec) return { ok: false, reason: "UNKNOWN_KIND" };
    if (doc?.hidden) return { ok: false, reason: "HIDDEN" };
    if (isReducedMotion()) return { ok: false, reason: "REDUCED_MOTION" };

    // 1. Lightweight GPU-composited class pulse on target element
    if (targetEl && targetEl.classList) {
      const key = targetEl;
      const prev = activeClassCleanups.get(key);
      if (prev) {
        clearTimer(prev.timerId);
        activeTimers.delete(prev.timerId);
        clearElementClass(targetEl, prev.className);
      }
      targetEl.classList.add(spec.className);
      const classTimer = setTimer(() => {
        activeTimers.delete(classTimer);
        if (activeClassCleanups.get(key)?.timerId === classTimer) {
          activeClassCleanups.delete(key);
        }
        clearElementClass(targetEl, spec.className);
      }, spec.durationMs);
      activeTimers.add(classTimer);
      activeClassCleanups.set(key, { timerId: classTimer, className: spec.className });
    }

    // 2. Optional bounded transient visual ring burst (never uses .pop class)
    let burstSpawned = false;
    if (doc && doc.body && targetEl && typeof targetEl.getBoundingClientRect === "function") {
      if (activeBursts.size >= maxActiveBursts) {
        const oldest = activeBursts.values().next().value;
        if (oldest) removeBurst(oldest);
      }
      try {
        const r = targetEl.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return { ok: true, kind: spec.kind, durationMs: spec.durationMs, burstSpawned: false };
        const node = doc.createElement("span");
        node.className = spec.burstClass;
        node.setAttribute("aria-hidden", "true");
        const cx = Math.round(r.left + r.width / 2);
        const cy = Math.round(r.top + r.height / 2);
        node.style.left = `${cx}px`;
        node.style.top = `${cy}px`;
        doc.body.appendChild(node);

        const entry = { node, timerId: null, removed: false };
        entry.timerId = setTimer(() => removeBurst(entry), spec.durationMs);
        activeTimers.add(entry.timerId);
        activeBursts.add(entry);
        burstSpawned = true;
      } catch {}
    }

    return { ok: true, kind: spec.kind, durationMs: spec.durationMs, burstSpawned };
  }

  // Renderers replace className when an action changes a plot or animal state.
  // Preserve the active pulse through those renders without restarting it.
  function renderClassName(targetEl, baseClassName) {
    const pulse = activeClassCleanups.get(targetEl);
    targetEl.className = baseClassName + (pulse ? " " + pulse.className : "");
  }

  function clear() {
    for (const entry of [...activeBursts]) {
      removeBurst(entry);
    }
    for (const [el, info] of activeClassCleanups.entries()) {
      clearTimer(info.timerId);
      activeTimers.delete(info.timerId);
      clearElementClass(el, info.className);
    }
    activeClassCleanups.clear();
    for (const id of [...activeTimers]) {
      clearTimer(id);
    }
    activeTimers.clear();
  }

  function destroy() {
    if (destroyed) return;
    clear();
    destroyed = true;
  }

  function getStats() {
    return {
      destroyed,
      activeBursts: activeBursts.size,
      activeClassAnimations: activeClassCleanups.size,
      activeTimers: activeTimers.size,
      maxActiveBursts
    };
  }

  return Object.freeze({
    trigger,
    renderClassName,
    clear,
    destroy,
    getStats
  });
}
