# Açık işler ve fikirler

[Son doğrulama](PROJECT_STATE.md) · [Ana aşamalar](roadmap.md) · [Tasarım kararları](DECISIONS.md)

Aşağıdaki işlerin adları planlama içindir. Sıra, kapsam ve kabul ölçütleri öneridir. Önceki planlarda iki farklı kapsamla kullanılan KF-UX.5D burada oyuncuya gösterilen bilgilerle sınırlı. Sipariş hesabı 5E’de, performans ve kayıt uyumluluğu ayrı izleniyor.

## KF-CI.1

**Yeni testler otomatik çalışsın.** [Doğrulama akışı](.github/workflows/verify.yml) artık [yerel test çalıştırıcısını](scripts/run-all-tests.mjs) kullanıyor; test dosyaları otomatik keşfediliyor.

- [x] Aynı test dosyalarını otomatik keşfet (17 dosyada 166 test). Chrome kontrolü korunuyor.
- [ ] Başarısız bir testin CI’ı durdurduğunu deneyerek doğrula. Çalıştırıcı hata kodunu koddan bakıldığında iletiyor.

## KF-CI.2

**Yayın filtresi testi.** [.assetsignore](.assetsignore) için otomatik kontrol yok; tarayıcı kontrolü filtreyi kullanmıyor.

- [ ] `index.html`, `src/` ve `assets/` altındaki izlenen dosyaların hepsinin yayımlandığını sına. Listede olmayan bir türde çalışma dosyası eklenirse test başarısız olsun.
- [ ] Belgelerin, testlerin, betiklerin ve gizli dosya örneklerinin dışarıda kaldığını sına. `_headers` yayımlanan dosya olmasın.
- [ ] Testi CI’da çalıştır. Yeni bağımlılık ekleme.

## KF-UX.5E

**20 Aralık 2026:** İlk iki madde uygulandı ve yayımlandı. Üçüncü maddenin teklif bilgisi gösterimi açık. [Durum özeti](PROJECT_STATE.md).

**Öncelik 1 · Siparişin yetişebilmesi.** [Sipariş kapasitesi](src/core/order-capacity.mjs) yeni siparişi açık siparişlerle birlikte denetliyor.

- [x] Seviye 300, kış, sera ve gübre yok, ilgili stoklar sıfır. 343 saniyelik iki mahsul aynı anda ekilip hemen sulandığında ilk hasat 240,1 saniye sürer. 180 saniyelik atölye siparişini ele veya süreyi uygun hesapla.
- [x] Başlangıç süt stoku sıfır, Hayvan Bakımı yükseltmesi olmayan tek inek 30 saniyede bir süt üretir. 14 saniye arayla iki müşterinin üçer dakikada toplam sekiz süt gerektiren iki peynir istemesini sınayarak kapasitenin iki kere sayılmasını önle.
- [ ] İlk müşteri teklifini başlangıç bütçesiyle sına. Gerçek kalan süreyi, eksik malzemeyi, teklif ile pazar arasındaki farkı ve XP’yi kolay okunur göster.

## Sipariş performansı

**20 Aralık 2026:** KF-UX.5E sırasında sipariş üretimindeki tarif araması anahtarlı hale getirildi ve 10, 100, 300, 1000. seviyelerde ölçüldü ([durum özeti](PROJECT_STATE.md)). Tarayıcı ölçümü ve kalabalık katalogda ağırlık etkisi açık.

**Öncelik 1 · Büyük kataloglarda tekrar taramayı azalt.** Aynı kontrollü Node.js senaryosunda seviye 1000 ve 2.013 tarifle tek bir atölye siparişinin oluşturulması önceki sürümde yaklaşık 0,4 ms, yeni sürümde 56–60 ms sürdü. Bu, tarayıcı kare süresini ölçmez.

- [ ] Tarifleri anahtarla bulmayı ve aynı sipariş içindeki tekrar hesapları iyileştir. 10, 100, 300 ve 1000. seviyelerde aynı girdilerle önce ve sonra ölç. Rastgele çekiliş sırasını ve katalog yenilenmesini sına.
- [ ] Kalabalık katalogda kış bonusunun ve alt ağırlık sınırının stoktaki ürünlere etkisini ölç.

## Kayıt uyumluluğu

**Sürüm geri alınacaksa öncelik 1.** [Kayıt doğrulayıcısı](src/core/save-state.mjs) için eski ve yeni görevli kayıt örneklerini sakla. Yeni görevleri okuyamayan sürüme dönüşte ilerlemeyi koruyan bir geçiş planı oluştur. Bozuk kaydı koruma kontrolünü sürdür.

## Geçersiz RNG davranışları

**Bilinen eski davranış (KF-03C.3'te bilerek korundu).** Oyun RNG'si `[0, 1)` dışında veya sayı olmayan bir değer verirse zincir o çekilişte yarıda kalır. `Math.random` böyle bir değer vermez; yalnız enjekte edilen kaynakla (test, ileride başsız koşucu) oluşur. [Testler](tests/core-game-flow.test.mjs) bu durumu sabitliyor.

| Geçersiz çekiliş | Sonuç | Risk |
| --- | --- | --- |
| Hasat şans çekilişi | Ürün envantere girer, tarla veya sera gözü boşalmaz. | Aynı ekim yeniden hasat edilebilir. |
| Görev yenileme | Ödül ödenir, tamamlanmış görev yerinde kalır. | Sonraki uygun eylem yeniden ödül verebilir. |
| Evrim | Seviye ve altın kalır, o seviyenin yeni ürünü eklenmez. | Ürün kendiliğinden geri gelmez. |
| Boş görev yuvası | Görev eklenmez. | Yuva sonraki denemeye kadar boş kalır. |
| Köstebek ödülü (KF-03C.1'de korundu, [test](tests/core-field-actions.test.mjs)) | Sayı olmayan değerde ürün stoku sayı olmaktan çıkar. | O ürünün stoku bozulur. |

- [x] Oyuncu kipinde aralık kaynağın kendisinde güvencede (KF-03D.3): tohumlu akışlar yalnız `[0, 1)` değer verir. Yukarıdaki davranışlar yalnız enjekte kaynakla oluşur ve değişmedi.
- [ ] İsterseniz bu yolların davranışını ayrı bir sürümde değiştir.

## Mobil UX: yerleşim kayması

**Gözlem (KF-03C.2 tarayıcı denemesi, 1024×768 masaüstü görünümü).** Olay şeridi (`#event`) ve ipucu şeridi (`#guideBar`) belirip kaybolunca altlarındaki tarla ve düğmeler yer değiştiriyor; nişan alınan düğmeye yapılan tıklama boşa gidebiliyor. Dar ekranda ve gerçek dokunmatik cihazda denenmedi.

- [ ] Dar ekranlarda ölç. Şeritlerin yeri ayrılarak ya da şeritler akışın dışına alınarak tarla ve düğmelerin yerinde kaldığını doğrula.

## Kâhya seviye kapıları (başsız simülasyon)

`index.html`, süt ve bal toplama (Sv. 2) ile otomatik sulama (Sv. 3) ayarlarını düşük seviyede değiştirtmiyor; çekirdekteki `updateSteward` bu kontrolü yapmıyor. Tur sırasında seviye sınırları çekirdekte uygulandığı için düşük seviyede bu ayarların etkisi yok, ama başsız bir çağrı arayüzden ulaşılamayan bir ayar kaydedebilir ve bu, seviye yükselince davranışı değiştirir.

- [ ] KF-03E koşucusu ayar işlemlerini çağırmadan önce kapıların çekirdeğe taşınıp taşınmayacağına karar ver.

## KF-UX.5D

**Öncelik 2 · Ekonomik bilgi ve geri bildirim.** Envanter değişmeden gelir çarpanı değiştiğinde atölye kartı ve pazar fiyatı birlikte yenilensin. Pano erişimi reddedildiğinde ve yedek kopyalama yöntemi başarısız olduğunda kayıt kodu elle seçilebilsin. Başarı mesajını gerçek sonuca bağla.

**20 Aralık 2026:** Uygulandı ve yayımlandı. Kapsam ve sonuçlar [durum özetinde](PROJECT_STATE.md). Açık kalan: iOS gerçek cihaz doğrulaması.

## Sonraki adaylar

- **KF-UX.6A · İlk oturum.** Ekim ve sulamayla başla. Hasat, satış, hayvanlar, atölye, 4. seviyede Kâhya, 10. seviyede evrim ve prestij bilgilerini ihtiyaç oldukça göster.
- **KF-UX.6B · Görevler ve Kâhya.** 10.000 kontrollü başlangıç setinin 5.479’unda iki veya daha fazla özdeş görev görüldü. Önceki sürümde de sonuç aynıydı. Yeterli seçenek varken tekrarı önle. Görev yenilemesini, küçük havuzları ve kotaların anlaşılırlığını sına.
- **KF-UX.6C · Yedekleme.** JSON dışa ve içe aktarmayı, hatalı dosya geri bildirimini ve eski kayıtların korunmasını değerlendir.
- **KF-CORE.1 · Ortak kataloglar.** Üretim ve ürün kurallarının farklı modüllerde yinelendiği yerleri belirle. Birleştirmeden önce mevcut davranışı testlerle sabitle.

## Uzun vadeli fikirler

Bu bölüm açık depoda tutulmuyor.
