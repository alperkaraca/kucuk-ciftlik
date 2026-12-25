import test from "node:test";
import assert from "node:assert/strict";
import { loadGame, createMemoryStorage } from "./helpers/game-harness.mjs";

const BASE_TIME = 1_760_000_000_000;
const COPIED = "Kayıt kodu kopyalandı!";
const MANUAL = /Otomatik kopyalanamadı/;
const flush = () => new Promise(resolve => setImmediate(resolve));

// --- Ekonomik bilgi: envanter sabitken fiyatlar -------------------------------

// Pazar fiyatı ile atölye kartı aynı ürün için aynı sayıyı göstermeli.
function priceProbe(g) {
  const S = g.kf.getState();
  const { PROD, RECIPES } = g.kf.getCatalogs();
  const index = RECIPES.reduce((best, r, i) => (PROD[r.k].v > PROD[RECIPES[best].k].v ? i : best), 0);
  const key = RECIPES[index].k;
  S.prod[key] = 1;
  S.sellMode = "one";
  g.kf.api.render();

  // Each list is built only while its tab is open (switchTab with persist=false writes nothing).
  const open = (tab, id) => { g.kf.api.switchTab(tab, false); return g.document.getElementById(id).innerHTML; };
  const read = () => {
    const card = open("workshop", "recipes")
      .split('<div class="card recipe-card">')
      .find(html => html.includes(`data-i="${index}"`));
    const market = open("market", "inv")
      .split('<button class="mk"')
      .find(html => html.includes(`data-p="${key}"`));
    const cardPrice = /→ 🪙 ([\d.]+)/.exec(card)[1];
    const marketPrice = /<small>1 sat 🪙([\d.]+)<\/small>/.exec(market)[1];
    assert.equal(cardPrice, marketPrice, "Atölye kartı ile pazar fiyatı aynı olmalı");
    return cardPrice;
  };
  return { S, read, stock: () => JSON.stringify([S.inv, S.prod]) };
}

function withGame(options, fn) {
  const g = loadGame({ startTime: BASE_TIME, seed: 501, ...options });
  return Promise.resolve()
    .then(() => fn(g))
    .finally(() => g.dispose());
}

test("1. Pazar günü başlayıp bitince atölye ve pazar fiyatı birlikte yenilenir", () =>
  withGame({}, g => {
    const { S, read, stock } = priceProbe(g);
    const before = read();
    const stockBefore = stock();

    S.ev = { k: "fair", until: g.now + 20000 };
    g.kf.api.render();
    assert.notEqual(read(), before);

    g.advance(21000);
    g.kf.api.tick();
    g.kf.api.render();
    assert.equal(S.ev, null);
    assert.equal(read(), before);
    assert.equal(stock(), stockBefore);
  }));

test("2. Pazarlık ve Usta Şef yükseltmeleri fiyatları envanter değişmeden yeniler", () =>
  withGame({}, g => {
    const { S, read, stock } = priceProbe(g);
    S.xp = g.kf.api.T(9);
    S.coins = 1_000_000;
    g.kf.api.render();
    const stockBefore = stock();

    for (const upgrade of ["price", "craft"]) {
      const before = read();
      const level = S.up[upgrade];
      g.kf.api.buyUp(upgrade);
      assert.equal(S.up[upgrade], level + 1);
      assert.notEqual(read(), before, `${upgrade} yükseltmesi fiyatı yenilemeli`);
    }
    assert.equal(stock(), stockBefore);
  }));

test("3. Başarım ve arazi geçişi gelir çarpanını değiştirince fiyatlar yenilenir", () =>
  withGame({}, g => {
    const { S, read, stock } = priceProbe(g);
    const stockBefore = stock();

    const beforeAch = read();
    for (const id of ["h1", "h50", "a1", "a2", "a3"]) S.ach[id] = g.now;
    g.kf.api.render();
    assert.notEqual(read(), beforeAch);

    S.coins = 10_000_000;
    S.plots.forEach(p => { p.open = true; });
    g.kf.api.render();
    const beforeLand = read();
    const set = S.set;
    g.kf.api.landClick();
    g.kf.api.landClick();
    assert.equal(S.set, set + 1);
    assert.notEqual(read(), beforeLand);
    assert.equal(stock(), stockBefore);
  }));

// --- Kayıt kodu kopyalama -----------------------------------------------------

function exportSetup(g, { writeText, exec } = {}) {
  const calls = { exec: 0, focus: 0, select: 0, range: null };
  const box = g.document.getElementById("saveBox");
  box.focus = () => { calls.focus++; };
  box.select = () => { calls.select++; };
  box.setSelectionRange = (a, b) => { calls.range = [a, b]; };
  if (writeText) g.window.navigator.clipboard = { writeText };
  g.document.execCommand = () => {
    calls.exec++;
    return exec ? exec() : true;
  };
  g.document.getElementById("btnSettings").click();
  return {
    calls,
    box,
    status: () => g.document.getElementById("copyStatus").textContent,
    saveStatus: () => g.document.getElementById("saveStatus").textContent,
    click: () => g.document.getElementById("btnExport").click()
  };
}

const rejected = () => Promise.reject(new Error("NotAllowedError"));

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => Object.assign(d, { resolve, reject }));
  return d;
}

test("4. Pano başarılıysa yedek yöntem denenmeden başarı bildirilir", () =>
  withGame({}, async g => {
    let written = null;
    const ui = exportSetup(g, { writeText: str => { written = str; return Promise.resolve(); } });
    ui.click();
    assert.equal(ui.status(), "", "Sonuç gelmeden başarı yazılmamalı");
    await flush();
    assert.equal(ui.status(), COPIED);
    assert.equal(written, ui.box.value);
    assert.equal(ui.calls.exec, 0);
  }));

test("5. Pano reddedilir, yedek true dönerse başarı bildirilir", () =>
  withGame({}, async g => {
    const ui = exportSetup(g, { writeText: rejected });
    ui.click();
    await flush();
    assert.equal(ui.calls.exec, 1);
    assert.equal(ui.status(), COPIED);
  }));

for (const [name, options] of [
  ["yedek false dönerse", { writeText: rejected, exec: () => false }],
  ["yedek hata fırlatırsa", { writeText: rejected, exec: () => { throw new Error("blocked"); } }],
  ["pano API'si yok ve yedek false dönerse", { exec: () => false }],
  ["writeText eşzamanlı hata fırlatır ve yedek false dönerse", { writeText: () => { throw new Error("sync"); }, exec: () => false }]
]) {
  test(`6. Başarı yazılmaz ve kodun tamamı seçili kalır: ${name}`, () =>
    withGame({}, async g => {
      const ui = exportSetup(g, options);
      ui.click();
      await flush();
      assert.match(ui.status(), MANUAL);
      assert.ok(ui.box.value.length > 20);
      assert.deepEqual(ui.calls.range, [0, ui.box.value.length]);
      assert.ok(ui.calls.focus >= 1 && ui.calls.select >= 1);
    }));
}

test("7. Geciken eski pano yanıtı daha yeni kopyalamanın sonucunu değiştirmez", () =>
  withGame({}, async g => {
    const pending = [];
    const ui = exportSetup(g, {
      writeText: () => { const d = deferred(); pending.push(d); return d.promise; },
      exec: () => false
    });
    ui.click();
    ui.click();
    pending[1].resolve();
    await flush();
    assert.equal(ui.status(), COPIED);
    pending[0].reject(new Error("late"));
    await flush();
    assert.equal(ui.status(), COPIED);
    assert.equal(ui.calls.exec, 0);

    ui.click();
    ui.click();
    pending[3].reject(new Error("denied"));
    await flush();
    pending[2].resolve();
    await flush();
    assert.match(ui.status(), MANUAL);
  }));

test("8. Değiştirilen kutu, kod yükleme veya kapanan pencere geciken yanıtı geçersiz kılar", () =>
  withGame({}, async g => {
    let d;
    const ui = exportSetup(g, { writeText: () => { d = deferred(); return d.promise; } });

    // Kutu elle değiştirildi: ne seçim ne durum güncellenir.
    for (const settle of ["resolve", "reject"]) {
      ui.click();
      ui.box.value = "oyuncunun yapıştırdığı kod";
      d[settle](new Error("late"));
      await flush();
      assert.equal(ui.status(), "");
    }

    // Aynı kod yüklendi: yükleme sonucu "kopyalandı" ile ezilmez.
    ui.click();
    g.document.getElementById("btnImport").click();
    const imported = ui.saveStatus();
    assert.match(imported, /yüklendi/);
    d.resolve();
    await flush();
    assert.equal(ui.saveStatus(), imported);
    assert.equal(ui.status(), "");

    // Pencere kapandı: görünmeyen kutuda yedek kopyalama denenmez.
    ui.click();
    g.document.getElementById("closeSettings").click();
    d.reject(new Error("late"));
    await flush();
    assert.equal(ui.status(), "");
    assert.equal(ui.calls.exec, 0);
    assert.equal(ui.calls.range, null);
  }));

// --- Kayıt hatası uyarısı -----------------------------------------------------

test("9. Kayıt hatası başarı mesajının üzerine yazılır, görünen uyarı tekrarlanmaz", () => {
  const storage = createMemoryStorage();
  return withGame({ storage }, g => {
    const S = g.kf.getState();
    const msg = g.document.getElementById("msg");
    let writes = [];
    let text = msg.textContent;
    Object.defineProperty(msg, "textContent", {
      get: () => text,
      set: value => { text = value; writes.push(value); }
    });
    const warnings = () => writes.filter(w => w.startsWith("Kayıt yazılamadı."));

    storage._failOnSet.value = true;
    S.inv.wheat = 3;
    S.sellMode = "one";

    // Arka arkaya, saat ilerlemeden iki başarısız kayıt: ikisinde de uyarı kalır.
    for (let i = 0; i < 2; i++) {
      writes = [];
      g.kf.api.sellMarket("wheat");
      assert.match(msg.textContent, /^Kayıt yazılamadı\. Son başarılı kaydın korunuyor\./);
      assert.equal(warnings().length, 1);
      assert.ok(writes.some(w => w.includes("satıldı")));
    }

    // Uyarı görünürken süren otomatik kayıtlar onu yeniden yazmaz.
    writes = [];
    for (let i = 0; i < 5; i++) {
      g.advance(10000);
      g.kf.api.save();
    }
    assert.equal(writes.length, 0);

    storage._failOnSet.value = false;
    g.kf.api.sellMarket("wheat");
    assert.match(msg.textContent, /satıldı/);
  });
});

test("10. Otomatik kayıt uyarısı elle kopyalama talimatını gizlemez", () => {
  const storage = createMemoryStorage();
  return withGame({ storage }, async g => {
    const ui = exportSetup(g, { writeText: rejected, exec: () => false });
    const warning = /Kayıt yazılamadı\./;
    storage._failOnSet.value = true;

    // Önce talimat, sonra uyarı.
    ui.click();
    await flush();
    g.kf.api.save();
    assert.match(ui.status(), MANUAL);
    assert.match(ui.saveStatus(), warning);

    // Uyarı varken yeniden kopyalama ikisini de korur.
    ui.click();
    assert.match(ui.saveStatus(), warning);
    await flush();
    assert.match(ui.status(), MANUAL);
    assert.match(ui.saveStatus(), warning);
    assert.deepEqual(ui.calls.range, [0, ui.box.value.length]);
  });
});
