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

## Önerilen sıradaki iş

Önce [KF-CI.1](BACKLOG.md#kf-ci1) ile test kapsamını eşitle. Ardından sipariş kapasitesini ve yüksek seviye performansını ele al. KF-03’e geçişi bu sonuçlarla değerlendir. Bu sıralama bir öneridir.

### Başka bir ortamda devam etmek için

> Küçük Çiftlik deposunda hedef dalı ve son oyun sürümünü doğrula. PROJECT_STATE.md dosyasını ve BACKLOG.md içindeki KF-CI.1 maddesini oku. GitHub Actions ile yerel test listesini karşılaştır. Yeni test dosyalarının otomatik çalışmasını sağla, tarayıcı kontrolünü koru. Oyun davranışını değiştirme. Çalıştırılan testleri, atlanan kontrolleri ve kalan riski bildir.

## Bu kayıt nasıl güncellenir?

Her teslimde oyun sürümünü, doğrulama kanıtını, açık riski ve sonraki işi yenile. Birleştirme ile canlı yayını ayrı kaydet. [Yol haritası](roadmap.md) ana aşamaları, [iş listesi](BACKLOG.md) çözüm ölçütlerini tutar.
