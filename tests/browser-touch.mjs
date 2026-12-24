// Trusted touch input in an iPhone-sized Chromium viewport: the browser itself decides what
// scrolls and what gets pointercancel. Run by browser-smoke.mjs. This is not WebKit.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SIZES = [[390, 844], [375, 667]];

export async function runTouchChecks(cdp) {
  for (const [width, height] of SIZES) await checkViewport(cdp, width, height);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await cdp.send("Emulation.clearDeviceMetricsOverride");
}

async function checkViewport(cdp, width, height) {
  const fail = message => { throw new Error(`Touch check ${width}x${height}: ${message}`); };
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 3, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await cdp.evalExpr("localStorage.clear(); window.__KF__.api.performFullReset?.(); window.__stale = true");
  await cdp.send("Page.reload");
  for (let i = 0; ; i++) {
    await sleep(100);
    const ready = await cdp.evalExpr("!window.__stale && Boolean(window.__KF__) && document.querySelectorAll('#field .plot').length === 16").catch(() => false);
    if (ready) break;
    if (i > 80) fail("page did not reload");
  }
  await cdp.evalExpr(`(() => {
    const kf = window.__KF__, S = kf.getState();
    document.getElementById('closeWelcome').click();
    document.getElementById('closeOffline').click();
    S.welcomed = true; S.coins = 5000; S.tool = 'wheat'; kf.api.render();
    document.getElementById('btnBuyGh').click();
    kf.api.stopLoop();
    window.__cancels = 0;
    addEventListener('pointercancel', () => window.__cancels++);
  })()`);

  const field = i => `#field .plot[data-idx="${i}"]`;
  const gh = i => `#ghField .plot[data-gh="${i}"]`;
  const touch = (type, points = []) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y, id = 0]) => ({ x, y, id })) });
  const settle = async () => {
    for (let i = 0, last = null, same = 0; same < 3; i++) {
      await sleep(100);
      const y = await scrollY();
      same = y === last ? same + 1 : 0;
      last = y;
      if (i > 60) fail("the page never stopped scrolling");
    }
  };
  // Centres the target, then waits out the settle window that guards scroll-stopping taps.
  const centre = async selector => {
    await cdp.evalExpr(`document.querySelector('${selector}').scrollIntoView({block:'center',behavior:'instant'})`);
    await settle();
    return point(selector);
  };
  const point = selector => cdp.evalExpr(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const state = () => cdp.evalExpr("window.__KF__.getState()");
  // The page runs as a player gets it: gameplay draws advance the counters saved in the farm, so
  // Math.random says nothing about them. The loop is stopped, so any difference is the gesture's.
  const snapshot = () => cdp.evalExpr("JSON.stringify(window.__KF__.getState())");
  const same = async (before, label) => {
    const after = await snapshot();
    if (after === before) return;
    const a = JSON.parse(before), b = JSON.parse(after);
    const keys = Object.keys({ ...a, ...b }).filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    fail(`${label}: changed ${keys.join(", ")} (streams ${JSON.stringify(a.rng.streams)} -> ${JSON.stringify(b.rng.streams)})`);
  };
  const streams = async () => (await state()).rng.streams;
  const scrollY = () => cdp.evalExpr("window.scrollY");
  const tap = async selector => {
    const p = await centre(selector);
    await touch("touchStart", [p]);
    await sleep(60);
    await touch("touchEnd");
    await sleep(100);
  };
  const swipe = async (from, to, steps = 8) => {
    await touch("touchStart", [from]);
    for (let i = 1; i <= steps; i++) {
      await sleep(16);
      await touch("touchMove", [[from[0] + (to[0] - from[0]) * i / steps, from[1] + (to[1] - from[1]) * i / steps]]);
    }
    // Rest before lifting: no fling, so one swipe cannot leak into the next check.
    await sleep(200);
    await touch("touchEnd");
    await settle();
  };
  const swipeScrolls = async (selector, label) => {
    const [x, y] = await centre(selector);
    const before = await snapshot();
    const start = await scrollY();
    await swipe([x, y], [x, y - 220]);
    if (await scrollY() <= start + 40) fail(`${label}: the page did not scroll (${start} -> ${await scrollY()})`);
    await same(before, `${label}: scrolling`);
  };
  // Guards the guard: without saved streams every comparison above would miss a gameplay draw.
  if (!await cdp.evalExpr("Boolean(window.__KF__.getState().rng?.streams)")) fail("the page is not on saved RNG streams");

  const layout = await cdp.evalExpr(`({
    action: getComputedStyle(document.getElementById('field')).touchAction,
    gh: getComputedStyle(document.getElementById('ghField')).touchAction,
    button: getComputedStyle(document.getElementById('dragMode')).display,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1
  })`);
  if (layout.action !== "manipulation" || layout.gh !== "manipulation" || layout.button === "none" || layout.overflow) fail(`layout ${JSON.stringify(layout)}`);

  // Every kind of plot action must survive a scroll that starts on it.
  await cdp.evalExpr(`(() => {
    const S = window.__KF__.getState(), now = Date.now();
    Object.assign(S.plots[1], { crop: 'wheat', at: now - 600000, wet: false });
    Object.assign(S.plots[2], { crop: 'wheat', at: now, wet: false });
    Object.assign(S.gh.plots[1], { crop: 'wheat', at: now - 600000, wet: true });
    S.crow = { i: 3, until: now + 600000, kind: 'butterfly' };
    window.__KF__.api.render();
  })()`);
  const locked = await cdp.evalExpr("window.__KF__.getState().plots.findIndex(p => !p.open)");
  await swipeScrolls(field(0), "empty plot");
  await swipeScrolls(field(1), "ripe plot");
  await swipeScrolls(field(3), "live event");
  await swipeScrolls(field(locked), "locked plot");
  await swipeScrolls(gh(0), "greenhouse empty");
  await swipeScrolls(gh(1), "greenhouse ripe");
  await cdp.evalExpr("window.__KF__.getState().tool = 'water'");
  await swipeScrolls(field(2), "dry plot with water tool");
  if (!await cdp.evalExpr("window.__cancels")) fail("no pointercancel was observed, so the swipes proved nothing");
  await cdp.evalExpr("window.__KF__.getState().tool = 'wheat'");

  let before = await snapshot();
  let p = await centre(field(0));
  await touch("touchStart", [p]);
  await touch("touchCancel");
  await sleep(100);
  await same(before, "touchcancel");

  const q = await point(field(1));
  await touch("touchStart", [[...p, 0]]);
  await touch("touchStart", [[...p, 0], [...q, 1]]);
  await sleep(60);
  await touch("touchEnd");
  await sleep(100);
  await same(before, "two fingers");

  // Real taps move the plot, the stock, the coins and exactly the expected stream.
  const coins = (await state()).coins;
  let drawn = await streams();
  const moved = async (label, expected) => {
    const next = await streams();
    const delta = Object.fromEntries(Object.keys(next).map(k => [k, next[k] - drawn[k]]).filter(([, n]) => n));
    if (JSON.stringify(delta) !== JSON.stringify(expected)) fail(`${label}: stream counters moved by ${JSON.stringify(delta)}`);
    drawn = next;
  };
  await tap(field(0));
  let S = await state();
  const seed = coins - S.coins;
  if (S.plots[0].crop !== "wheat" || seed <= 0) fail("tap did not plant");
  await moved("planting tap", { plant: 1 });
  await tap(gh(0));
  S = await state();
  if (S.gh.plots[0].crop !== "wheat" || coins - S.coins !== seed * 2) fail("greenhouse tap did not plant exactly once");
  await moved("greenhouse planting tap", {});
  const stock = S.inv.wheat;
  await tap(field(1));
  S = await state();
  if (S.plots[1].crop !== null || !(S.inv.wheat > stock)) fail("tap did not harvest into stock");
  // Double-harvest and luck draws. A quest that completes on this harvest would add quest draws.
  if ((await streams()).harvest - drawn.harvest !== 2) fail("harvest tap did not draw twice from the harvest stream");
  drawn = await streams();

  // Drag mode: opt in by touch, sweep a row twice, then opt out.
  await tap("#dragMode");
  if (await cdp.evalExpr("document.getElementById('dragMode').getAttribute('aria-pressed')") !== "true") fail("drag mode did not turn on");
  await cdp.evalExpr("(() => { const S = window.__KF__.getState(); for (let i = 0; i < 4; i++) Object.assign(S.plots[i], { crop: null }); S.crow = null; window.__KF__.api.render(); })()");
  await centre(field(0));
  const row = await Promise.all([0, 1, 2, 3].map(i => point(field(i))));
  const scrolled = await scrollY();
  const paid = (await state()).coins;
  await touch("touchStart", [row[0]]);
  for (const at of [row[1], row[2], row[3], row[2], row[1], row[0]]) {
    await sleep(30);
    await touch("touchMove", [at]);
  }
  await touch("touchEnd");
  await sleep(150);
  S = await state();
  if (S.plots.slice(0, 4).some(x => x.crop !== "wheat") || paid - S.coins !== seed * 4) fail(`drag did not plant each plot once (${paid - S.coins})`);
  const [x, y] = row[0];
  await swipe([x, y], [x, y - 120]);
  if (await scrollY() !== scrolled) fail("drag mode still scrolled from the field");

  await tap("#dragMode");
  await cdp.evalExpr("window.scrollTo({top:0,behavior:'instant'})");
  await swipeScrolls(field(0), "after leaving drag mode");
}
