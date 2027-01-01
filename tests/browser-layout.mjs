// Layout checks for the shared notice slot (event, tip, hot crops): opening or closing one of them must not
// move the fields. Runs inside the Chromium smoke check, which provides the browser and the server.
const SIZES = [[1280, 800, false], [375, 812, true], [360, 740, true], [320, 640, true]];
const EVENTS = ["rain", "butterfly", "fair"];
const VISITS = ["butterfly", "mole", "crow"];
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function runLayoutChecks(cdp) {
  for (const size of SIZES) await checkViewport(cdp, ...size);
  await cdp.send("Emulation.clearDeviceMetricsOverride");
}

async function checkViewport(cdp, width, height, mobile) {
  const fail = message => { throw new Error(`Layout check ${width}x${height}: ${message}`); };
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  await cdp.evalExpr("localStorage.clear(); window.__KF__.api.performFullReset?.(); window.__stale = true");
  await cdp.send("Page.reload");
  for (let i = 0; ; i++) {
    await sleep(100);
    const ready = await cdp.evalExpr("!window.__stale && Boolean(window.__KF__) && document.querySelectorAll('#field .plot').length === 16").catch(() => false);
    if (ready) break;
    if (i > 80) fail("page did not reload");
  }
  const problems = await cdp.evalExpr(`(() => {
    const kf = window.__KF__, $ = id => document.getElementById(id), S = () => kf.getState();
    $('closeWelcome').click(); $('closeOffline').click(); kf.api.stopLoop();
    const out = [];
    const check = (ok, what) => { if (!ok) out.push(what); };
    const shown = id => getComputedStyle($(id)).visibility === 'visible' && $(id).getBoundingClientRect().height > 0;
    const visible = () => ['event', 'guideBar', 'hotBar'].filter(shown).join('+');
    const top = () => document.querySelector('#field .plot').getBoundingClientRect().top + scrollY;
    const far = () => Date.now() + 60000;
    const quiet = () => { S().ev = null; S().crow = null; S().nextEv = far(); };
    quiet(); kf.api.render();
    const start = top();
    const step = (label, expected) => {
      kf.api.render();
      const moved = Math.round((top() - start) * 10) / 10;
      check(Math.abs(moved) < 0.1, label + ' moved the first field by ' + moved + 'px');
      check(visible() === expected, label + ': visible strips are "' + visible() + '", expected "' + expected + '"');
      check(document.documentElement.scrollWidth <= innerWidth, label + ': horizontal overflow');
      for (const id of ['event', 'guideBar', 'hotBar']) {
        const e = $(id);
        if (shown(id)) check(e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1, label + ': ' + id + ' is clipped');
      }
    };
    // A real expiry: the tick removes the finished event, and nothing new is due.
    const expire = () => { (S().ev || S().crow).until = Date.now() - 1; S().nextEv = far(); kf.api.tick(); };
    const spot = () => S().plots.findIndex(p => p.open);

    step('new farm', 'guideBar');
    for (const k of ${JSON.stringify(EVENTS)}) { S().ev = { k, until: far() }; step('event ' + k, 'event'); S().ev = null; }
    for (const kind of ${JSON.stringify(VISITS)}) { S().crow = { kind, until: far(), i: spot() }; step('visit ' + kind, 'event'); S().crow = null; }

    // Keyboard focus on the tip's close button survives an event.
    step('events over', 'guideBar');
    $('closeGuide').focus();
    const scrolled = scrollY;
    S().ev = { k: 'fair', until: far() }; step('event over a focused tip', 'event');
    check(document.activeElement === $('noticeSlot'), 'focus during the event is on ' + (document.activeElement.id || document.activeElement.tagName));
    check(scrollY === scrolled, 'moving focus scrolled the page');
    expire(); step('event expired', 'guideBar');
    check(S().ev === null, 'the tick did not remove the expired event');
    check(document.activeElement === $('closeGuide'), 'focus did not return to the close button');

    // Focus the player has moved elsewhere is not taken back.
    S().ev = { k: 'rain', until: far() }; kf.api.render();
    $('btnSettings').focus();
    expire(); step('event expired after the player moved on', 'guideBar');
    check(document.activeElement === $('btnSettings'), 'focus was taken from the player');

    $('closeGuide').click(); step('tip closed', 'hotBar');
    S().ev = { k: 'fair', until: far() }; step('event without a tip', 'event');
    expire(); step('event expired without a tip', 'hotBar');
    S().guideDone = false; step('tip back', 'guideBar');
    S().stats.harvested = 5; step('tip retired by harvests', 'hotBar');
    return out;
  })()`);
  if (problems.length) fail(problems.slice(0, 6).join("; "));
}
