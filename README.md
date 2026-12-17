# 🚜 Küçük Çiftlik

Harici bağımlılığı olmayan, yerel ES modülleri (`src/core/*.mjs`, `src/adapters/storage-adapter.mjs`) ile çalışan tarayıcı tabanlı çiftlik ve üretim oyunu.

## Özellikler
- **Tarla & Mevsimler:** 4 mevsim döngüsü, toplu ekim/sulama/hasat ve sürükleyerek işlem yapma.
- **Hayvanlar & Atölye:** Tavuk, inek ve arı kovanı; süt, yumurta ve bal ile zanaat tarifleri.
- **Sürekli Yenilenen İçerik:** Seviye 10'dan 1000+ seviyeye kadar her seviyede 1–3 yeni rastgele meyve/sebze, yeni atölye tarifi ve sonsuz kademeli başarımlar.
- **Ses & Görsel:** Web Audio API ile sentetik ses efektleri, pastoral arka plan müziği, karanlık/aydınlık tema ve animasyonlu çiftlik arka planı.
- **Kayıt Sistemi:** Tarayıcıda otomatik kayıt (`localStorage`, `ciftlik-v1`, şema v2), çevrimdışı üretim hesaplama ve doğrulanmış kayıt dışa/içe aktarma.

## Yerel Çalıştırma (HTTP)
Oyun tarayıcıda yerel ES modülleri (`<script type="module">`) kullandığı için bir yerel HTTP sunucusu üzerinden açılmalıdır (doğrudan `file://` ile açma desteklenmez):

```bash
python3 -m http.server 8080
```

Ardından tarayıcıda `http://127.0.0.1:8080/` adresini açın.

## Test ve Doğrulama (Node.js 22 LTS)
```bash
node scripts/check-syntax.mjs
node --test tests/core-rules.test.mjs
node --test tests/core-actions.test.mjs
node --test tests/core-economy-actions.test.mjs
node --test tests/core-progression-actions.test.mjs
node --test tests/core-world-actions.test.mjs
node --test tests/core-scheduler-actions.test.mjs
node --test tests/core-save-state.test.mjs
node --test tests/regression.test.mjs
node tests/browser-smoke.mjs
```

Kalıcılık eşdeğerlik kontrolü: `node scripts/compare-persistence-baseline.mjs BASELINE_DIZINI` (6df8f7ca commit arşivi).

## Yayınlama (GitHub + Cloudflare Workers / Pages)
1. Bu depodaki dosyaları (`index.html`, `src/`, `_headers`) GitHub deponuzun ana dizinine (`main`) yükleyin.
2. Cloudflare Workers / Pages üzerinde statik varlık olarak bağlayın (**Build command:** boş, **Build output directory:** `/`).
3. Derleme adımı gerekmeden canlı site güncellenir.

---
*Powered by Alper Karaca*
