# Açık işler ve fikirler

[Son doğrulama](PROJECT_STATE.md) · [Ana aşamalar](roadmap.md) · [Tasarım kararları](DECISIONS.md)

Aşağıdaki işlerin adları planlama içindir. Sıra, kapsam ve kabul ölçütleri öneridir. KF-DOC.1 bu belge düzenini kapsar. Önceki planlarda iki farklı kapsamla kullanılan KF-UX.5D burada oyuncuya gösterilen bilgilerle sınırlı. Sipariş hesabı 5E’de, performans ve kayıt uyumluluğu ayrı izleniyor.

## KF-CI.1

**Öncelik 1 · Yeni testler otomatik çalışsın.** [Doğrulama akışı](.github/workflows/verify.yml) tek tek dosya seçtiği için [sipariş](tests/core-production-orders.test.mjs) ve [görev](tests/core-quest-variety.test.mjs) dosyaları yalnızca sözdizimi kontrolünden geçti.

- [ ] [Yerel test çalıştırıcısıyla](scripts/run-all-tests.mjs) aynı test dosyalarını otomatik keşfet. Başlangıç ölçüsü 15 dosyada 138 test. Yeni dosyalar eklendiğinde sayının artmasına izin ver.
- [ ] Yeni bir testin başarısızlığının CI’ı da durdurduğunu doğrula. Chrome kontrolünü koru. Tarayıcı başlatma sorunlarını ve Actions bağımlılıklarını ayrı değerlendir.

## KF-UX.5E

**20 Aralık 2026:** İlk iki madde `kf-ux-5e` dalında uygulandı ve yerelde sınandı; birleştirme ve yayın yapılmadı. Üçüncü maddenin teklif bilgisi gösterimi kapsam dışı bırakıldı ve açık. [Durum özeti](PROJECT_STATE.md).

**Öncelik 1 · Siparişin yetişebilmesi.** [Sipariş hesabı](src/core/scheduler-actions.mjs) kapasite sıfırken bile en az bir adet seçebiliyor. Aynı kaynağı kullanan diğer siparişler için miktar ayırmıyor.

- [ ] Seviye 300, kış, sera ve gübre yok, ilgili stoklar sıfır. 343 saniyelik iki mahsul aynı anda ekilip hemen sulandığında ilk hasat 240,1 saniye sürer. 180 saniyelik atölye siparişini ele veya süreyi uygun hesapla.
- [ ] Başlangıç süt stoku sıfır, Hayvan Bakımı yükseltmesi olmayan tek inek 30 saniyede bir süt üretir. 14 saniye arayla iki müşterinin üçer dakikada toplam sekiz süt gerektiren iki peynir istemesini sınayarak kapasitenin iki kere sayılmasını önle.
- [ ] İlk müşteri teklifini başlangıç bütçesiyle sına. Gerçek kalan süreyi, eksik malzemeyi, teklif ile pazar arasındaki farkı ve XP’yi kolay okunur göster.

## Sipariş performansı

**20 Aralık 2026:** KF-UX.5E sırasında sipariş üretimindeki tarif araması anahtarlı hale getirildi ve 10, 100, 300, 1000. seviyelerde ölçüldü ([durum özeti](PROJECT_STATE.md), yayımlanmadı). Tarayıcı ölçümü ve kalabalık katalogda ağırlık etkisi açık.

**Öncelik 1 · Büyük kataloglarda tekrar taramayı azalt.** Aynı kontrollü Node.js senaryosunda seviye 1000 ve 2.013 tarifle tek bir atölye siparişinin oluşturulması önceki sürümde yaklaşık 0,4 ms, yeni sürümde 56–60 ms sürdü. Bu, tarayıcı kare süresini ölçmez.

- [ ] Tarifleri anahtarla bulmayı ve aynı sipariş içindeki tekrar hesapları iyileştir. 10, 100, 300 ve 1000. seviyelerde aynı girdilerle önce ve sonra ölç. Rastgele çekiliş sırasını ve katalog yenilenmesini sına.
- [ ] Kalabalık katalogda kış bonusunun ve alt ağırlık sınırının stoktaki ürünlere etkisini ölç.

## Kayıt uyumluluğu

**Sürüm geri alınacaksa öncelik 1.** [Kayıt doğrulayıcısı](src/core/save-state.mjs) için eski ve yeni görevli kayıt örneklerini sakla. Yeni görevleri okuyamayan sürüme dönüşte ilerlemeyi koruyan bir geçiş planı oluştur. Bozuk kaydı koruma kontrolünü sürdür.

## KF-UX.5D

**Öncelik 2 · Ekonomik bilgi ve geri bildirim.** Envanter değişmeden gelir çarpanı değiştiğinde atölye kartı ve pazar fiyatı birlikte yenilensin. Pano erişimi reddedildiğinde ve yedek kopyalama yöntemi başarısız olduğunda kayıt kodu elle seçilebilsin. Başarı mesajını gerçek sonuca bağla.

**20 Aralık 2026:** `kf-ux-5d` dalında uygulandı ve yerelde sınandı; birleştirme ve yayın yapılmadı. Kapsam ve sonuçlar [durum özetinde](PROJECT_STATE.md). Açık kalan: iOS gerçek cihaz doğrulaması.

## Sonraki adaylar

- **KF-UX.6A · İlk oturum.** Ekim ve sulamayla başla. Hasat, satış, hayvanlar, atölye, 4. seviyede Kâhya, 10. seviyede evrim ve prestij bilgilerini ihtiyaç oldukça göster.
- **KF-UX.6B · Görevler ve Kâhya.** 10.000 kontrollü başlangıç setinin 5.479’unda iki veya daha fazla özdeş görev görüldü. Önceki sürümde de sonuç aynıydı. Yeterli seçenek varken tekrarı önle. Görev yenilemesini, küçük havuzları ve kotaların anlaşılırlığını sına.
- **KF-UX.6C · Yedekleme.** JSON dışa ve içe aktarmayı, hatalı dosya geri bildirimini ve eski kayıtların korunmasını değerlendir.
- **KF-CORE.1 · Ortak kataloglar.** Üretim ve ürün kurallarının farklı modüllerde yinelendiği yerleri belirle. Birleştirmeden önce mevcut davranışı testlerle sabitle.

## Uzun vadeli fikirler

Bunlar ilk sürümleri bekletmez. [Vizyon](VISION.md) ve [yol haritası](roadmap.md) ile birlikte değerlendir.

- Oyuncu hedeflerine ve kısıtlarına göre gerekçeli öneriler sunan çiftlik danışmanı, ilişkileri hatırlayan tüccarlar ve isteğe bağlı mezat rekabeti.
- Market ve gıda şirketleri, holding yapısı, Ar-Ge, sürdürülebilirlik, ithalat ve ihracat, lojistik ve vakıflar.
- Gerçek para içermeyen, oyun içi üretim ve tüketimle ilişkili sanal piyasalar. Çevrimdışı kazanç veya kayıp kuralları ve rekabetin sakin oyuna etkisi açık tasarım sorularıdır.
