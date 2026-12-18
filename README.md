# 🚜 Küçük Çiftlik

Harici bağımlılığı olmayan, 13 yerel ES modülü (`src/core/*.mjs`, `src/adapters/storage-adapter.mjs`, `src/ui/*.mjs`) ve 51 özgün yerel vektör sanat varlığı (`assets/farm/`) ile çalışan tarayıcı tabanlı çiftlik ve üretim oyunu.

## Özellikler
- **Görsel Çiftlik Sahnesi & Responsive Arayüz:** Geniş masaüstünde çiftlik sahnesini odağa alan çift kolonlu yerleşim (`>= 1024px`), mobilde doğal tek kolonlu akış (`320–1440px`), WAI-ARIA sekme/klavye gezintisi, `Escape` ve odak yönetimli erişilebilir modallar, 4 mevsim atmosferi ve açık/koyu tema desteği.
- **Özgün Sanat & Canlı Köy:** 11 temel mahsul + deterministik evrim yedeği, kümes/ahır/arı kovanı yaşam alanları, 12 temel atölye ürünü + dinamik zanaat görselleri, 5 çiftçi + 3 toptan tüccar portresi ve azaltılmış hareket tercihine saygılı görsel geri bildirimler.
- **Özgün Pastoral Müzik & Doğal Ambiyans:** 4 mevsime özel 56–77 saniyelik özgün ana tema düzenlemeleri, mevsimsel doğa ortam sesleri, doğal akustik etkileşim efektleri ve bağımsız müzik/efekt/ortam ses kontrolleri.
- **Sürekli Yenilenen İçerik:** Seviye 10'dan 1000+ seviyeye kadar her seviyede 1–3 yeni rastgele meyve/sebze, yeni atölye tarifi ve sonsuz kademeli başarımlar.
- **Kayıt Sistemi:** Tarayıcıda otomatik kayıt (`localStorage`, `ciftlik-v1`, şema v2), çevrimdışı üretim hesaplama, doğrulanmış kayıt dışa/içe aktarma ve ayrı yerel ses tercihleri (`ciftlik-audio-v1`).

## Yerel Çalıştırma (HTTP)
Oyun tarayıcıda yerel ES modülleri (`<script type="module">`) ve yerel SVG varlıkları kullandığı için bir yerel HTTP sunucusu üzerinden açılmalıdır (doğrudan `file://` ile açma desteklenmez):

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
node --test tests/ux-farm-scene.test.mjs
node --test tests/ux-farm-audio.test.mjs
node --test tests/ux-farm-world-art.test.mjs
node --test tests/ux-hud-layout.test.mjs
node --test tests/regression.test.mjs
node tests/browser-smoke.mjs
```

## Yayınlama (GitHub + Cloudflare Workers / Pages)
1. Bu depodaki dosyaları (`index.html`, `src/`, `assets/`, `_headers`) GitHub deponuzun ana dizinine (`main`) yükleyin.
2. Cloudflare Workers / Pages üzerinde statik varlık olarak bağlayın (**Build command:** boş, **Build output directory:** `/`).
3. Derleme adımı gerekmeden canlı site güncellenir.

---
*Powered by Alper Karaca*
