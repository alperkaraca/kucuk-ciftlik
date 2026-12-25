# 🚜 Küçük Çiftlik

Harici bağımlılığı olmayan, 18 yerel ES modülü (`src/core/*.mjs`, `src/adapters/storage-adapter.mjs`, `src/ui/*.mjs`) ve 51 özgün yerel vektör sanat varlığı (`assets/farm/`) ile çalışan tarayıcı tabanlı çiftlik ve üretim oyunu.

## Proje rehberi

Önce [doğrulama durumunu](PROJECT_STATE.md) oku. [Açık işler](BACKLOG.md) uygulanacak düzeltmeleri ve kontrol senaryolarını içerir.

| Aradığın bilgi | Belge |
|---|---|
| Oyuncu deneyimi ve uzun vadeli hedefler | [Vizyon](VISION.md) |
| Geliştirme sırası ve geçmiş aşamalar | [Yol haritası](roadmap.md) |
| Tasarım tercihleri ve gerekçeleri | [Kararlar](DECISIONS.md) |
| Modüller, kayıt ve oyun kuralları | [Mimari](architecture.md) |
| Katkı, doğrulama ve teslim | [Çalışma kuralları](AGENTS.md) |

## Özellikler
- **Akıllı Çiftlik Kâhyası (Otomasyon):** Sv. 1 (3 sn / 2 hasat + yumurta), Sv. 2 (2 sn / 4 hasat + araçtan bağımsız tarla kota planı / sera ekimi + yumurta/süt/bal), Sv. 3 (1,5 sn / 8 hasat + 8 ekim + 4 oto sulama + tüm hayvanlar); korunacak minimum bakiye sınırı, prestijde otomatik kota kırpma ve kompakt Kâhya Ayarları paneli.
- **Üretime Duyarlı Müşteri Siparişleri:** Çiftçi ve toptan tüccar siparişleri ekili mahsuller, Kâhya planı, mevcut stok ve hayvan/tarla üretim hızına göre ağırlıklandırılır. Miktarlar tahmini kapasiteyle sınırlandırılır. Yeni sipariş, açık siparişlerle birlikte yetişebiliyorsa açılır; [kalan sınırlar](BACKLOG.md#kf-ux5e) iş listesindedir.
- **Çeşitlendirilmiş Görevler & İlerleme Dengesi:** Tarla hasadı, satış ve gelir görevlerine ek olarak hayvan edindikçe hayvansal ürün toplama (`collect`) ve atölye tarifleri açıldıkça üretim (`craft`) görevleri devreye girer; ödüller prestij ve başarım çarpanlarıyla ölçeklenir.
- **Görsel Çiftlik Sahnesi & Responsive Arayüz:** Geniş masaüstünde çiftlik sahnesini odağa alan çift kolonlu yerleşim (`>= 1024px`), mobilde doğal tek kolonlu akış (`320–1440px`), WAI-ARIA sekme/klavye gezintisi, `Escape` ve odak yönetimli erişilebilir modallar, 4 mevsim atmosferi ve açık/koyu tema desteği.
- **Özgün Sanat & Canlı Köy:** 11 temel mahsul + deterministik evrim yedeği, kümes/ahır/arı kovanı yaşam alanları, 12 temel atölye ürünü + dinamik zanaat görselleri, 5 çiftçi + 3 toptan tüccar portresi ve azaltılmış hareket tercihine saygılı görsel geri bildirimler.
- **Özgün Pastoral Müzik & Doğal Ambiyans:** 4 mevsime özel 56–77 saniyelik özgün ana tema düzenlemeleri, mevsimsel doğa ortam sesleri, doğal akustik etkileşim efektleri ve bağımsız müzik/efekt/ortam ses kontrolleri.
- **Kayıt Sistemi:** Tarayıcıda otomatik kayıt (`localStorage`, `ciftlik-v2`, kayıt şeması v2; önceki sürümlerin `ciftlik-v1` anahtarı yalnız okunur), geriye uyumlu opsiyonel `steward` tercihleri), çevrimdışı üretim hesaplama, doğrulanmış kayıt dışa/içe aktarma ve ayrı yerel ses tercihleri (`ciftlik-audio-v1`).

## Yerel Çalıştırma (HTTP)
```bash
python3 -m http.server 8080
```

Ardından tarayıcıda `http://127.0.0.1:8080/` adresini açın.

## Test ve Doğrulama (Node.js 22 LTS)
Tüm adımları tek komutla çalıştırabilirsin. Son aşama Chrome veya Chromium gerektirir.
```bash
node scripts/run-all-tests.mjs
```

Tarayıcı bulunmayan ortamlarda `node scripts/run-all-tests.mjs --no-smoke` diğer aşamaları çalıştırır. Tarayıcı sonucunu ayrıca raporla.

### Tekil kontroller

```bash
node scripts/check-syntax.mjs
node --test tests/core-rules.test.mjs
node --test tests/core-actions.test.mjs
node --test tests/core-economy-actions.test.mjs
node --test tests/core-progression-actions.test.mjs
node --test tests/core-world-actions.test.mjs
node --test tests/core-scheduler-actions.test.mjs
node --test tests/core-save-state.test.mjs
node --test tests/core-steward-automation.test.mjs
node --test tests/core-production-orders.test.mjs
node --test tests/core-quest-variety.test.mjs
node --test tests/core-order-capacity.test.mjs
node --test tests/ux-economy-feedback.test.mjs
node --test tests/ux-farm-scene.test.mjs
node --test tests/ux-farm-audio.test.mjs
node --test tests/ux-farm-world-art.test.mjs
node --test tests/ux-hud-layout.test.mjs
node --test tests/regression.test.mjs
node scripts/sim-steward-economy.mjs
node tests/browser-smoke.mjs
```

### KF-03E · Başsız yeniden oynatma

Node.js 22 ile sentetik örnek günlük oluştur, çalıştır ve aynı izi doğrula.

```bash
node scripts/replay-farm.mjs example > /tmp/farm-log.json
node scripts/replay-farm.mjs run /tmp/farm-log.json > /tmp/farm-trace.json
node scripts/replay-farm.mjs verify /tmp/farm-log.json /tmp/farm-trace.json
```

Günlük v1, `gameRef` için `index.html` ve `src/` altındaki oyun modüllerinin içerik kimliğini kullanır. Araçlar, belgeler ve Git commit kimliği bu özete girmez. `logVersion` günlük ve sentetik örneklerin sözleşmesini, `alg` RNG algoritmasını, `schemaVersion` çiftlik şemasını belirtir.

- `t0` açılış zamanı, `start` sentetik başlangıç adı, `seed` iki uint32 sözcüktür. Başlangıçlar `new`, `normal`, `limit`, `limit-last`, `fault` ve `steward-1`–`steward-3`. Açılış veya kurtarma sırasında ek taze tohum istenirse `entrySeeds` sırayla tüketilir. Araç oyuncu kayıt dosyası almaz.
- `events` dizisinde her olayın `seq` değeri 1’den başlar ve `t` değeri epoch milisaniyedir. Aynı zaman damgasındaki sırayı `seq` belirler. `plant`, `harvest`, `tick`, `reload`, `confirmRng` ve `pagehide` yük almaz. `sell` ekin adı, `steward` ise `collectMilk`, `collectHoney` veya `autoWater` yüküyle çalışır. `externalWrite` yazma çiti için sentetik bir başka yazıdır.
- `denyWrites: [1, 3]` gibi bir liste, yalnız o olaydaki ana kayıt yazım denemelerinden hangilerine kota hatası verileceğini belirtir. Eylemler gerçek çekirdekte çalışır. Açılış, kayıt, RNG onayı ve kapanış için mevcut sayfa test düzeneği T1 işleyicilerini bellekteki depolamayla çalıştırır.
- İz her adımda canlı ve kalıcı sayaçları, kayıt olaylarını ve kayıt baytlarını içerir. `reload` son başarılı tam kayıt üzerinden açılır. Başarılı arıza kurtarmasından sonra açılışı izlemek için açık bir `reload` olayı ekle. Doğrulama ilk farkın olay numarasını ve alanını bildirir.

Örnek üretici 300 ms adımlar kullanır. Koşucu günlükte verilen zamanları ve tick’leri aynen uygular. Tarayıcı kilit zamanlaması, canlı oyuncu oturumu ve farklı tick sıklıklarının eşdeğerliği bu araçla sınanmaz.

## Yayınlama (GitHub + Cloudflare Workers / Pages)
1. Bu depodaki dosyaları (`index.html`, `src/`, `assets/`, `_headers`) GitHub deponuzun ana dizinine (`main`) yükleyin.
2. Cloudflare Workers / Pages üzerinde statik varlık olarak bağlayın (**Build command:** boş, **Build output directory:** `/`).
3. Derleme adımı gerekmeden canlı site güncellenir.

Siteye yalnızca [.assetsignore](.assetsignore) listesindeki dosyalar yüklenir. Oyuna yeni bir dosya türü eklerken listeyi de güncelle.

## Kayıt kurtarma
`/kurtarma` sayfası ([kurtarma.html](kurtarma.html)) oyunun hiçbir modülünü yüklemez ve hiçbir şey yazmaz: tarayıcıdaki çiftliği, yedeğini ve eski sürüm kaydını “Kodu Yükle” alanının kabul ettiği kod olarak verir. Oyun bozuksa bile kayıt buradan alınabilir. Acil durumda `main` eski sürüme döndürülmez (eski sürüm `ciftlik-v1`'deki eski çiftliği açar).

**Yedek yuvası tektir** (`ciftlik-v2-onceki`): başarılı bir sonraki değiştirme öncekinin üzerine yazabilir. Yazma yarıda kalırsa yuvada duran hiçbir kayıt silinmez; değiştirilen kayıt onların yanına eklenir. Eski sürüm kaydını getirmek, yedekte daha önce saklanan bütün kayıtları (çiftlik ve yanındakiler) silebilir. Gerekirse önce `/kurtarma` sayfasından kayıt kodlarını al. Ayarlar ve `/kurtarma` bunu oyuncuya söyler. `/kurtarma` yalnız temel alanları denetler: orada okunan bir kaydın oyuna yüklenebileceği kesin değildir.

---
*Powered by Alper Karaca*
