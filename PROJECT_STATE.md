# Küçük Çiftlik · Doğrulama durumu

**20 Aralık 2026** · [Canlı oyun](https://kucuk-ciftlik.alperkaraca.workers.dev/) · [Açık işler](BACKLOG.md) · [Kararlar](DECISIONS.md) · [Mimari](architecture.md) · [Yol haritası](roadmap.md)

Bu sayfa son doğrulamanın özetidir. Çalışmaya başlarken hedef dalın değişip değişmediğine bak.

## Doğrulananlar

| Kontrol | Sonuç |
|---|---|
| CI, `f156ce9` | 17 dosyada 166/166 test, kâhya simülasyonu ve Chromium smoke geçti |
| Canlı site, `f156ce9` | 66 oyun dosyası depo ile aynı; belgeler ve testler 404; güvenlik başlıkları yerinde; yeni oyun masaüstü boyutunda hatasız açıldı |

## Uygulanan davranışlar (KF-UX.5D)

- Atölye kartı, envanter değişmese de satış ve üretim çarpanı değişince yenileniyor.
- Kayıt kodu yalnız pano yazımı veya yedek yöntem başarılıysa “kopyalandı” diyor. İkisi de başarısızsa kod seçili kalıyor. Geciken pano yanıtları yok sayılıyor.
- Kayıt hatası uyarısı başarı mesajının yerini alıyor; görünen uyarı yeniden yazılmıyor.
- Kopyalama sonucu ayrı bir satırda; otomatik kayıt uyarısı elle kopyalama talimatının yerini almıyor.
- Ekonomi formülleri ve kayıt şeması değişmedi.

## Bilinen sınırlar

- **Kayıt uyumluluğu:** `collect` veya `craft` görevi içeren v2 kaydı `34b788e` sürümü tarafından reddediliyor. Eski kod kaydı koruyor ancak yükleyemiyor. Geri dönüşten önce uyumluluğu sına.
- **Sipariş kapasitesi (KF-UX.5E):** Büyüme süresi, teslim anına kadar başlayabilecek mevsimlerin en yavaşıyla hesaplanıyor; tahmin temkinli.
- **Simülasyon (KF-UX.5E):** Yeni oyunda 500 tohumun 500'ünde ilk sipariş teslim edilebildi. Etkin erken oyun botunda 10 dakikalık kazanç 16.835 → 17.951 altın (20 tohum ortalaması). Hiç işlem yapmayan oyuncuda 200 tohumun 3'ünde toptan sipariş bütçenin tamamını ayırdı ve 300 saniyeden uzun süre normal sipariş gelmedi. Bot gerçek oyuncu değildir.
- **Performans (yerel Node, 200 örnek × 5 tur, p50):** Seviye 1000'de tek sipariş üretimi 2–4 ms, altın ve stok sıfırken 4 ms (önceki sürüm 22–39 ms). 4.800 rastgele durumda tarif araması değişikliği sonuçları değiştirmedi.

## Doğrulanmadı

iOS ve diğer gerçek mobil cihazlar (elle seçip kopyalama dahil), tarayıcı kare süresi, gerçek oyuncu dengesi, canlı sitede mevcut kaydın yüklenmesi.
