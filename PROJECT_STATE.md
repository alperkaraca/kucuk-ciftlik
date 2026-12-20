# Küçük Çiftlik · Çalışmaya buradan başla

**19 Aralık 2026** · İncelenen oyun kodu [`ca73a65`](https://github.com/alperkaraca/kucuk-ciftlik/commit/ca73a65c4bf4120244e51924d0480e8f23bdb64b) · [Önceki sürümle fark](https://github.com/alperkaraca/kucuk-ciftlik/compare/34b788e...ca73a65c4bf4120244e51924d0480e8f23bdb64b) · [Canlı oyun](https://kucuk-ciftlik.alperkaraca.workers.dev/)

Bu sayfa son doğrulamanın özetidir. Çalışmaya başlarken hedef dalın bu sürümden sonra değişip değişmediğine bak.

## Nerede kaldık?

KF-UX.5A.1, 5B ve 5C oyun kodunda. Kâhya arazi geçişinde kotaları kırpıyor. Siparişler stok ve üretime göre ağırlık kazanıyor. Toplama ve atölye görevleri eklendi. KF-03 hâlâ plan aşamasında.

| Kontrol | Sonuç ve sınırı |
|---|---|
| Yerel kopya | Node.js 23.7.0 ile `node scripts/run-all-tests.mjs --no-smoke` geçti. Sözdizimi, 138/138 test ve kâhya ekonomi simülasyonu doğrulandı. |
| [GitHub Actions #27](https://github.com/alperkaraca/kucuk-ciftlik/actions/runs/50401901886) | 126 test ve Chrome tarayıcı kontrolü geçti. Yeni sipariş ve görev dosyalarındaki 12 test yalnızca yerelde çalıştırıldı. |
| Canlı site | Masaüstü ve dar ekranda dört sekme açıldı. Yeni açıklamalar göründü. Tüm canlı dosyaların bu commit ile birebir eşleştiği doğrulanmadı. |
| Kayıt | Önceki sürümden örnek kayıt yeni sürümde açıldı. Yeni `collect` veya `craft` görevi içeren v2 kaydı `34b788e` tarafından reddedildi. Eski kod kaydı korudu ancak yükleyemedi. Geri dönüşten önce uyumluluğu sına. |

## KF-UX.5D (20 Aralık 2026, yayımlanmadı)

`435c28e` üzerinden açılan `kf-ux-5d` dalında (`main`'e birleştirilmedi):

- Atölye kartı, envanter değişmese de satış ve üretim çarpanı değişince yenileniyor.
- Kayıt kodu yalnız pano yazımı veya yedek yöntem başarılıysa “kopyalandı” diyor. İkisi de başarısızsa kod seçili kalıyor. Geciken pano yanıtları yok sayılıyor.
- Kayıt hatası uyarısı başarı mesajının yerini alıyor; görünen uyarı yeniden yazılmıyor.
- Kopyalama sonucu ayrı bir satırda; otomatik kayıt uyarısı elle kopyalama talimatının yerini almıyor.

Doğrulama: `node scripts/run-all-tests.mjs` geçti (sözdizimi, 16 dosyada 151/151 test, kâhya simülasyonu, yerel Chrome smoke). Ekonomi formülleri ve kayıt şeması değişmedi.

Doğrulanmadı: iOS ve diğer gerçek mobil cihazlarda elle seçip kopyalama, canlı site. GitHub Actions bu kayıt yazıldığında henüz çalışmamıştı.

## KF-UX.5E (20 Aralık 2026, yayımlanmadı)

`ae840bb` üzerinden açılan `kf-ux-5e` dalında (`main`'e birleştirilmedi):

- Yeni sipariş, açık siparişlerle birlikte tarla, tohum parası, stok ve hayvan sayaçlarına göre denetleniyor ([mimari](architecture.md), [karar K06](DECISIONS.md)).
- Kayıt alanı ve bağımlılık eklenmedi. Ödeme formülleri değişmedi; adet ve süre değişebiliyor.

Doğrulama: `node scripts/run-all-tests.mjs` geçti (sözdizimi, 17 dosyada 166/166 test, kâhya simülasyonu, yerel Chrome smoke).

Yerel Node ölçümü (5 tur, tur başına 200 örnek, tek sipariş üretimi, p50): seviye 1000'de önceki sürüm 22–39 ms, bu sürüm 2–4 ms (altın ve stok sıfırken 4 ms). Tarif araması artık çağrı başına bir tabloyla yapılıyor; 4.800 rastgele durumda sonuçlar aramadan önceki haliyle aynı çıktı.

PR #5 denetiminde bulunan açık yerelde düzeltildi: büyüme süresi artık yalnız sonraki mevsimi değil, teslim anına kadar başlayabilecek tüm mevsimlerin en yavaşını kullanıyor. Bu tahmin temkinlidir; tarla erken boşalsa da geç mevsim sayılır.

Yeni oyunda ilk sipariş 500 tohumun 500'ünde teslim edilebildi. Etkin erken oyun botunda 10 dakikalık kazanç düşmedi (16.835 → 17.951 altın, 20 tohum ortalaması). Hiç işlem yapmayan oyuncuda 200 tohumun 3'ünde toptan sipariş bütçenin tamamını ayırdı ve 300 saniyeden uzun süre normal sipariş gelmedi. Bot gerçek oyuncu değildir.

Doğrulanmadı: tarayıcı kare süresi, gerçek oyuncu dengesi, canlı site. GitHub Actions bu kayıt yazıldığında henüz çalışmamıştı.

## Önerilen sıradaki iş

Önce [KF-CI.1](BACKLOG.md#kf-ci1) ile test kapsamını eşitle. Ardından sipariş kapasitesini ve yüksek seviye performansını ele al. KF-03’e geçişi bu sonuçlarla değerlendir. Bu sıralama bir öneridir.

### Başka bir ortamda devam etmek için

> Küçük Çiftlik deposunda hedef dalı ve son oyun sürümünü doğrula. PROJECT_STATE.md dosyasını ve BACKLOG.md içindeki KF-CI.1 maddesini oku. GitHub Actions ile yerel test listesini karşılaştır. Yeni test dosyalarının otomatik çalışmasını sağla, tarayıcı kontrolünü koru. Oyun davranışını değiştirme. Çalıştırılan testleri, atlanan kontrolleri ve kalan riski bildir.

## Bu kayıt nasıl güncellenir?

Her teslimde oyun sürümünü, doğrulama kanıtını, açık riski ve sonraki işi yenile. Birleştirme ile canlı yayını ayrı kaydet. [Yol haritası](roadmap.md) ana aşamaları, [iş listesi](BACKLOG.md) çözüm ölçütlerini tutar.
