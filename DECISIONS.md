# Tasarım ve mühendislik kararları

Bu kayıt, mevcut yaklaşımın gerekçelerini tutar. Açık teklifler [iş listesinde](BACKLOG.md), uygulama ayrıntıları [mimari belgede](architecture.md) yer alır.

## K01 · Oyuncu büyüme hızını seçer

**Kabul edildi.** Ayrıntıları aşamalı aç. Bir genişletme ilk hasadı, satışı veya küçük çiftlikle devam etmeyi zorlaştırıyorsa onu ayrı bir seçenek olarak sun. Böylece oyuncu arayüzü öğrenirken tüm ekonomi sistemlerini aynı anda yönetmek zorunda kalmaz.

## K02 · Oyun kuralları arayüzden bağımsız sınanır

**Uygulanıyor.** Hesapları ve durum geçişlerini `src/core/` içinde tut. Arayüz, ses ve tarayıcı depolaması kendi katmanlarında kalsın. Yeni sistemleri ayrı ayrı sınanabilir ve devre dışı bırakılabilir tasarla. Örneğin bir siparişi sınamak için sayfayı açmak gerekmemeli.

## K03 · Otomasyon oyuncunun verdiği yetkiyle sınırlıdır

**Uygulanıyor.** Kâhya açık tarla kotalarını ve asgari bakiyeyi korur. Sera ekimi ayrıca seçilir. Ekim duraklatıldığında hasat ve izin verilen hayvansal toplama devam eder. Satış, üretim ve satın alma oyuncunun kontrolündedir. Bu sınırlar yanlışlıkla kaynak harcanmasını önler.

## K04 · Mevcut kayıtlar korunur

**Uygulanıyor.** Depolama anahtarı `ciftlik-v1`, güncel şema sürümü 2. Yeni bir kayıt alanı veya görev türü eklerken eski kaydı yüklemeyi, yeni kaydı yeniden açmayı ve önceki sürüme dönüşü ayrı ayrı sına. Okunamayan veriyi otomatik sıfırlama. [Doğrulanmış uyumluluk sınırı](PROJECT_STATE.md) sürüm kararını etkiler.

## K05 · SADE ile bağlantı ayrı bir modülden geçer

**Tasarım kararı, uygulama ileride.** Önce tekrar üretilebilir dünya simülasyonu ve bağımsız NPC davranışları kurulacak. KF-10 için planlanan adaptör salt okunur dünya durumunu aktaracak. Önerilen hamleler oyun kurallarından geçecek. KF-11 deneyleri ayrı çalışacak. Bu geliştirmeler SADE Core veya SocraTest üzerinde değişiklik gerektirmemeli.

## K06 · Sipariş yalnız yetişebiliyorsa açılır

**Uygulanıyor (KF-UX.5E, henüz yayımlanmadı).** Oyuncunun hemen ektiği, suladığı ve topladığı varsayılır. Yalnız kesin kaynaklar sayılır: stok, büyüyen ürün, mevcut tohum parası ve hayvan sayaçları. Şans ve gelecekteki satış geliri sayılmaz. Atölye siparişi en çok 600 saniyeye uzar. Sonuç: az parayla başlayan oyuncu aynı anda daha az ve daha küçük sipariş görür.

## Kararlar değiştiğinde

Yeni bir kayıt aç. Hangi kararın yerini aldığını, nedenini, oyuncuya etkisini ve varsa doğrulama bağlantısını ekle. Bir öneriyi ancak karar alındığında buraya taşı.
