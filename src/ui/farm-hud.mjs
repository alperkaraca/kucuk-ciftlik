// Küçük Çiftlik — Cozy HUD, Responsive Layout & Accessibility Controller (KF-UX.4)
// Pure layout/ARIA helpers + injectable modal focus/Escape lifecycle controller.
// Zero Math.random(), zero Date.now(), zero localStorage, zero gameplay rules or state mutation.

export const TAB_ORDER = Object.freeze(["market", "workshop", "quests", "shop"]);

export const MODAL_IDS = Object.freeze([
  "settingsModal",
  "welcomeModal",
  "dailyModal",
  "offlineModal",
  "rngModal",
  "tabModal"
]);

export const BREAKPOINTS = Object.freeze({
  compactMobileMax: 360,
  mobileMax: 767,
  tabletMax: 1023,
  desktopMax: 1279
});

export function getResponsiveLayoutProfile(widthPx) {
  const w = typeof widthPx === "number" && Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 390;
  if (w <= BREAKPOINTS.compactMobileMax) {
    return Object.freeze({
      mode: "compact-mobile",
      isTwoColumn: false,
      toolColumns: 3,
      statsColumns: 2,
      quickbarAutoColumns: 2
    });
  }
  if (w <= BREAKPOINTS.mobileMax) {
    return Object.freeze({
      mode: "mobile",
      isTwoColumn: false,
      toolColumns: 4,
      statsColumns: w <= 420 ? 2 : 3,
      quickbarAutoColumns: 2
    });
  }
  if (w <= BREAKPOINTS.tabletMax) {
    return Object.freeze({
      mode: "tablet",
      isTwoColumn: false,
      toolColumns: 6,
      statsColumns: 3,
      quickbarAutoColumns: 4
    });
  }
  if (w <= BREAKPOINTS.desktopMax) {
    return Object.freeze({
      mode: "desktop",
      isTwoColumn: true,
      toolColumns: 6,
      statsColumns: 3,
      quickbarAutoColumns: 4
    });
  }
  return Object.freeze({
    mode: "wide-desktop",
    isTwoColumn: true,
    toolColumns: 6,
    statsColumns: 3,
    quickbarAutoColumns: 4
  });
}

export function resolveTabKeyTarget(tabs, currentIndex, key) {
  const list = Array.isArray(tabs) && tabs.length ? tabs : TAB_ORDER;
  const len = list.length;
  const idx = Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < len ? currentIndex : 0;

  if (key === "ArrowRight" || key === "ArrowDown") {
    const nextIndex = (idx + 1) % len;
    return { handled: true, nextIndex, nextTab: list[nextIndex] };
  }
  if (key === "ArrowLeft" || key === "ArrowUp") {
    const nextIndex = (idx - 1 + len) % len;
    return { handled: true, nextIndex, nextTab: list[nextIndex] };
  }
  if (key === "Home") {
    return { handled: true, nextIndex: 0, nextTab: list[0] };
  }
  if (key === "End") {
    return { handled: true, nextIndex: len - 1, nextTab: list[len - 1] };
  }
  return { handled: false, nextIndex: idx, nextTab: list[idx] };
}

export function getTabA11yStates(activeTab, tabs = TAB_ORDER) {
  const list = Array.isArray(tabs) && tabs.length ? tabs : TAB_ORDER;
  const safeActive = list.includes(activeTab) ? activeTab : list[0];
  return list.map(tab => {
    const selected = tab === safeActive;
    return {
      tab,
      buttonId: `tabbtn-${tab}`,
      panelId: `tab-${tab}`,
      selected,
      ariaSelected: selected ? "true" : "false",
      tabIndex: selected ? "0" : "-1",
      panelHidden: !selected
    };
  });
}

export function getSegmentedGroupStates(keys, activeKey) {
  const list = Array.isArray(keys) ? keys : [];
  return list.map(key => {
    const active = key === activeKey;
    return {
      key,
      active,
      ariaPressed: active ? "true" : "false"
    };
  });
}

export function getModalA11yStates(openModalId, modalIds = MODAL_IDS) {
  const list = Array.isArray(modalIds) ? modalIds : MODAL_IDS;
  return list.map(id => {
    const open = id === openModalId;
    return {
      id,
      open,
      ariaHidden: open ? "false" : "true"
    };
  });
}

const FOCUSABLE_SELECTOR = "button, input, textarea, select, a, [tabindex]";

function safeFocus(el) {
  if (el && typeof el.focus === "function") {
    try { el.focus(); } catch {}
  }
}

function getFocusableElements(modalEl) {
  if (!modalEl || typeof modalEl.querySelectorAll !== "function") return [];
  const all = [...modalEl.querySelectorAll(FOCUSABLE_SELECTOR)];
  return all.filter(el => {
    if (!el || el.disabled) return false;
    if (el.getAttribute && el.getAttribute("tabindex") === "-1") return false;
    if (el.style && el.style.display === "none") return false;
    return true;
  });
}

export function createModalA11yController(options = {}) {
  const doc = options.document || (typeof document !== "undefined" ? document : null);
  const modalIds = Array.isArray(options.modalIds) && options.modalIds.length ? [...options.modalIds] : [...MODAL_IDS];
  const onDismissMap = options.onDismissMap || {};

  const openStack = [];
  const openerMap = new Map();
  let destroyed = false;

  function getEl(id) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById(id) : null;
  }

  function syncModalAria(id, isOpen) {
    const el = getEl(id);
    if (!el) return null;
    if (el.classList) el.classList.toggle("on", Boolean(isOpen));
    if (typeof el.setAttribute === "function") {
      el.setAttribute("aria-hidden", isOpen ? "false" : "true");
    }
    return el;
  }

  function initAria() {
    for (let i = 0; i < modalIds.length; i++) {
      const id = modalIds[i];
      const el = getEl(id);
      if (!el) continue;
      const isOpen = Boolean(el.classList && el.classList.contains("on"));
      if (typeof el.setAttribute === "function") {
        el.setAttribute("aria-hidden", isOpen ? "false" : "true");
      }
      if (isOpen && !openStack.includes(id)) {
        openStack.push(id);
      }
    }
  }

  function openModal(id, opts = {}) {
    if (destroyed || !modalIds.includes(id)) return false;
    const el = syncModalAria(id, true);
    if (!el) return false;

    const existingIdx = openStack.indexOf(id);
    if (existingIdx >= 0) openStack.splice(existingIdx, 1);
    openStack.push(id);

    const triggerEl = opts.triggerEl || (doc && doc.activeElement ? doc.activeElement : null);
    if (triggerEl && triggerEl !== doc?.body) {
      openerMap.set(id, triggerEl);
    }

    const focusTarget = opts.initialFocusId ? getEl(opts.initialFocusId) : getFocusableElements(el)[0];
    if (focusTarget) safeFocus(focusTarget);
    return true;
  }

  function closeModal(id, opts = {}) {
    if (destroyed || !modalIds.includes(id)) return false;
    const el = syncModalAria(id, false);
    const idx = openStack.indexOf(id);
    if (idx >= 0) openStack.splice(idx, 1);

    const opener = openerMap.get(id) || null;
    openerMap.delete(id);
    if (opts.restoreFocus !== false && opener) {
      safeFocus(opener);
    }
    return Boolean(el);
  }

  function getOpenModalId() {
    for (let i = openStack.length - 1; i >= 0; i--) {
      const id = openStack[i];
      const el = getEl(id);
      if (el && el.classList && el.classList.contains("on")) return id;
    }
    for (let i = modalIds.length - 1; i >= 0; i--) {
      const id = modalIds[i];
      const el = getEl(id);
      if (el && el.classList && el.classList.contains("on")) return id;
    }
    return null;
  }

  function dismissTopModal() {
    const topId = getOpenModalId();
    if (!topId) return null;
    const customClose = onDismissMap[topId];
    if (typeof customClose === "function") {
      customClose();
    } else {
      closeModal(topId);
    }
    return topId;
  }

  function handleKeydown(event) {
    if (destroyed || !event) return false;
    const topId = getOpenModalId();
    if (!topId) return false;

    if (event.key === "Escape") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      dismissTopModal();
      return true;
    }

    if (event.key === "Tab") {
      const modalEl = getEl(topId);
      const focusables = getFocusableElements(modalEl);
      if (focusables.length === 0) return false;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = doc ? doc.activeElement : null;

      if (event.shiftKey) {
        if (active === first || !focusables.includes(active)) {
          if (typeof event.preventDefault === "function") event.preventDefault();
          safeFocus(last);
          return true;
        }
      } else if (active === last || !focusables.includes(active)) {
        if (typeof event.preventDefault === "function") event.preventDefault();
        safeFocus(first);
        return true;
      }
    }
    return false;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    openStack.length = 0;
    openerMap.clear();
  }

  initAria();

  return Object.freeze({
    openModal,
    closeModal,
    dismissTopModal,
    getOpenModalId,
    handleKeydown,
    destroy
  });
}
