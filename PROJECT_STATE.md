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

## Önerilen sıradaki iş

Önce [KF-CI.1](BACKLOG.md#kf-ci1) ile test kapsamını eşitle. Ardından sipariş kapasitesini ve yüksek seviye performansını ele al. KF-03’e geçişi bu sonuçlarla değerlendir. Bu sıralama bir öneridir.

### Başka bir ortamda devam etmek için

> Küçük Çiftlik deposunda hedef dalı ve son oyun sürümünü doğrula. PROJECT_STATE.md dosyasını ve BACKLOG.md içindeki KF-CI.1 maddesini oku. GitHub Actions ile yerel test listesini karşılaştır. Yeni test dosyalarının otomatik çalışmasını sağla, tarayıcı kontrolünü koru. Oyun davranışını değiştirme. Çalıştırılan testleri, atlanan kontrolleri ve kalan riski bildir.

## Bu kayıt nasıl güncellenir?

Her teslimde oyun sürümünü, doğrulama kanıtını, açık riski ve sonraki işi yenile. Birleştirme ile canlı yayını ayrı kaydet. [Yol haritası](roadmap.md) ana aşamaları, [iş listesi](BACKLOG.md) çözüm ölçütlerini tutar.
