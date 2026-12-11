# R424 İş Listesi (11 Aralık 2026)

Canlı sürüm: commit `958b315`, deployment `dpl_7uJyV6pUwHsMCD6W77qdJ1pTaJeE`.
Veritabanına hiçbir yazma veya geçiş (migration) yapılmadı.

## A. Yapılanlar (canlıda)

### 1. SEO ve yapay zekâ görünürlüğü
| # | İş | Nerede |
|---|---|---|
| 1 | 22 sayfaya görünür "Sık Sorulan Sorular" bloğu eklendi (toplam 64 soru-cevap) | `src/data/seoFaqs.js` |
| 2 | Bu soru-cevaplar `FAQPage` yapılandırılmış verisi olarak yayınlanıyor; /sss sayfasının mevcut 7 sorusu da `FAQPage` oldu | `src/utils/seoSchemas.js` |
| 3 | `llms.txt` ve `llms-full.txt` eklendi (ChatGPT, Claude, Perplexity gibi asistanlar için site özeti, tüm sayfalar ve soru-cevaplar) | https://fixoku.com/llms.txt |
| 4 | Paylaşım görseli (1200x630) eklendi; WhatsApp, Facebook, LinkedIn, X paylaşımlarında büyük görsel çıkar | `public/brand/fixoku-og-1200x630.jpg` |
| 5 | Blog yazılarına yazar, yayıncı, logo, yayın/güncelleme tarihi ve görsel eklendi | `seoSchemas.js` |
| 6 | Kuruluş (Organization) bilgisine uzmanlık alanları ve görsel eklendi | `seoSchemas.js` |
| 7 | Ana sayfa başlık sırası düzeltildi (H1'den hemen sonra gelen H3 kaldırıldı) | `LiveEducationEngine.jsx` |
| 8 | Ana sayfanın onaylı 3 SSS metni aynen korundu, arkasına 4 yeni soru eklendi | `seoFaqs.js` |
| 9 | SEO doğrulama betikleri güncellendi: `FAQPage` yalnızca cevaplar sayfada görünüyorsa geçiyor (876 kontrol geçti) | `scripts/validate-*.mjs` |

**Soru-cevapları düzenlemek için:** `src/data/seoFaqs.js` dosyasında her sayfanın yolu altında `q` (soru) ve `a` (cevap) var. Metni değiştirip bana söylemeniz yeterli; derleme sırasında hem sayfa hem şema güncellenir.

Soru-cevap eklenen sayfalar: ana sayfa, eğitim paketleri, öğrenci/kurum/eğitmen sayfaları, iletişim, hızlı okuma, dikkat ve odaklanma, Fixoku eğitimi, eğitimler ana sayfası ve 7 eğitim programı sayfası, ayrıca "hızlı okuma nedir", "hızlı okursam anlar mıyım", "dikkat eğitimi nedir", "eğitim süreci" ve "yazılım" sayfaları.

**Bilinçli olarak yapılmayanlar:**
- `Course` (kurs) şeması eklenmedi. Google bu şema için fiyat ve takvim gibi zorunlu alanlar istiyor; eksik olursa Search Console'da uyarı çıkar.
- Boş `alt` metinleri dekoratif görsellerde kaldı; bu doğru kullanımdır.

### 2. Yönetim paneli
| # | İş |
|---|---|
| 1 | Genel Bakış: "Kayıt ve Etkileşim Özeti" en alta taşındı |
| 2 | Birebir Atamalar / Sınıf Atamaları: "Hakediş Tarifeleri" sekmesi alt satıra düşüyordu; üç sekme artık tek satırda (mobilde de) |

### 3. Teklif Merkezi: düzeltilenler
| # | Sorun | Durum |
|---|---|---|
| 1 | Teklif "Gönder", "İptal" ve "Düzenle" işlemleri canlıda 404 hatası veriyordu (adres dosyası eksikti) | Düzeltildi, canlıda doğrulandı |
| 2 | Son geçerlilik tarihi 3 saat kayık kaydediliyordu | Düzeltildi |
| 3 | Oluşturma sonrası gösterilen bağlantı, gönderimde değiştiği için çalışmıyordu | Mesaj düzeltildi |
| 4 | Bağlantı hatasında sayfa sonsuza kadar "yükleniyor" kalıyordu | Düzeltildi |

### 4. Atama sistemi: düzeltilenler
| # | Sorun | Durum |
|---|---|---|
| 1 | Birebir atamada çift tıklama iki istek gönderebiliyordu; ağ hatası yakalanmıyordu | Düzeltildi |
| 2 | Liste yüklenemezse hata gösterilmeden boş liste görünüyordu | Düzeltildi |
| 3 | Tarife/sınıf hatalarında (R399/R410 kodları) genel "atama yapılamadı" mesajı çıkıyordu | 16 açık Türkçe mesaj eklendi |
| 4 | Öğretmen paneline giden sınıf listesinde çıkarılmış öğrenciler ve öğrenci/veli e-postaları da gidiyordu (ekranda görünmüyordu ama veride vardı) | Kaldırıldı |

## B. Karar bekleyenler

### Teklif Merkezi (tam çalışmıyor)
Teklif oluşturma ve gönderme artık çalışıyor. Ancak müşteri tarafında süreç tamamlanmıyor:
1. **Kabul sonrası ödeme yok.** Müşteri teklifi kabul edince sipariş "ödeme bekliyor" durumunda kalıyor; ödeme sayfasına yönlendirilmiyor.
2. **Gönderilen e-posta yanlış.** Teklif e-postası "Siparişiniz alındı" şablonuyla gidiyor ve içinde teklif bağlantısı yok.
3. **Öğrenci paketleri teklife eklenemiyor.** Teklif ekranı eski katalogdan paket listeliyor, sunucu bunları reddediyor.
4. **Sadece e-posta adresiyle teklif gönderilemiyor.** Ekranda bu seçenek görünüyor ama çalışmıyor.
5. **Kitap/ürün satırları yanlış işleniyor.** Bir kitap satırı, o kitabı içeren paketin tüm haklarını açabilir. Kitap kargosu oluşmuyor.
6. **Kabul edilip ödenmeyen teklif kilitleniyor.** Bu teklif yeniden kullanılamıyor.

Önerim: bu altı maddeyi ödeme akışına dokunduğu için ayrı ve test edilmiş bir iş olarak ele almak. O zamana kadar Teklif Merkezi'ni müşteriye bağlantı göndermek için kullanmayın.

### Atama sistemi
1. **Öğrenci, öğretmenin kişisel telefonunu ve e-postasını görüyor.** Bu bilinçli bir tercih mi? Değilse kaldırıp iletişimi panel üzerinden yönlendirebilirim.
2. **Sınıftan çıkarılan öğrenci aynı sınıfa geri eklenemiyor.** Çözümü veritabanı indeks değişikliği gerektirir; onayınız olmadan yapılmayacak. Şimdilik açık bir hata mesajı gösteriliyor.
3. **Boşalan sınıf kapanmıyor.** Son öğrenci çıkarılınca sınıf "aktif" görünmeye devam ediyor ve o öğretmene yeni sınıf açılmasını engelliyor. "Sınıfı iptal et" butonu eklenebilir.
4. **Eğitmen değişiminde "Mevcut hakedişi koru" seçeneği fiilen işlemiyor.** Eski öğretmene ödeme yapılmıyor. Kısmi hakediş kuralı sizin kararınız.
5. **Hakediş sıra numarasına bağlı.** 1. öğrenci çıkarılırsa kalanlar 2–3. öğrenci tarifesinden ödenir. Bu istenen davranış mı?
6. **Öğrenci yalnızca bir öğretmen görüyor.** Hem birebir hem sınıf eğitimi olan öğrencide yalnızca en yenisi görünür. Öğrenci ders başlangıç tarihini panelde göremiyor (yalnızca bildirimle gelir).

### Öğrencinin öğretmen hakkında gördükleri
Ad, fotoğraf, meslek, şehir, kısa biyografi, yetkinlik rozetleri, telefon ve e-posta. Sınıf numarası, başlangıç tarihi ve ders takvimi görünmüyor.

## C. Diğer bekleyenler
- Meta Pixel: yarın sabah hatırlatma kurulu.
- Search Console: yeni `FAQPage` verisinin "Geliştirmeler" bölümünde görünmesi birkaç gün sürer. Ardından sitemap yeniden gönderilebilir.
- Bing Webmaster Tools'a site eklenmesi önerilir; ChatGPT arama sonuçları Bing dizinini kullanır.

## D. İkinci tur (11 Aralık 2026 akşamı, canlıda)

### Süreli özel teklifler
- Owner, teklif oluştururken 12, 24, 36 veya 72 saatlik süre seçiyor. Süre, teklif gönderildiği anda başlıyor.
- Öğrenci panelinde, Paketler sayfasının altında "Size özel teklifler" bölümü var. Her teklifte liste fiyatı, özel fiyat ve geri sayım görünüyor; son 6 saatte uyarı kırmızıya dönüyor.
- "Sepete ekle" teklifi normal sepete özel fiyatla koyuyor; ödeme, KDV, kargo ve paket hakkı normal satın almayla aynı şekilde işliyor. Sipariş teklife bağlanıyor; ödeme onaylanınca teklif "Kabul edildi" oluyor.
- "Size özel paket teklifiniz hazır" e-postası yeni şablonla gidiyor; paket, liste fiyatı, özel fiyat ve süre yazıyor.
- Satın alınmayan teklif için hatırlatma e-postaları kalan süreye göre gidiyor:
  - 12 saatlikte 6 ve 2 saat kala
  - 24 saatlikte 12, 6 ve 2 saat kala
  - 36 saatlikte 24, 12, 6 ve 2 saat kala
  - 72 saatlikte 48, 24, 12, 6 ve 2 saat kala
- Süre dolunca teklif owner panelinde "Süresi doldu" oluyor. "Yeniden aktif et" ile yeni süre seçilip tekrar gönderilebiliyor.
- Teklif kataloğu artık öğrenci mağazasındaki paketlerden geliyor.
- Veritabanı: yalnızca ekleme yapıldı (R424_01): teklif süresi sütunu, hatırlatma kaydı tablosu ve sepette teklif bağlantısı. Mevcut kayıtlara dokunulmadı.
- Deneme: Ali Asaf Ustaoğlu için 3 teklif gönderildi:
  - İlkokul Platinum Eğitim: 19.990 ₺ yerine 14.990 ₺, 24 saat
  - İlkokul Premium Eğitim: 15.990 ₺ yerine 12.790 ₺, 36 saat
  - İlkokul Akıllı Sistem: 4.600 ₺ yerine 3.680 ₺, 72 saat
  - Üç e-posta da gönderildi.

### Atama sistemi
- Sınıfa geri ekleme: canlı veritabanında doğru indeks zaten vardı; çıkarılan öğrenci aynı sınıfa yeniden eklenebiliyor. Ek değişiklik gerekmedi.
- Son öğrencisi çıkarılan sınıf otomatik kapanıyor. Boş sınıflar öğretmene yeni sınıf açılmasını artık engellemiyor.
- Eğitmen değişikliğinde owner, yeni öğretmenin hakedişini kendisi yazıp onaylıyor. Etkisiz olan "Mevcut hakedişi koru" seçeneği kaldırıldı; değişiklik denetim kaydına yazılıyor.
- Öğretmenin telefonu ve e-postası öğrenciye görünmeye devam ediyor (onayınızla).

### Arama motorları
- Bing Webmaster Tools: fixoku.com, Google Search Console'dan içe aktarıldı (dersfixcom@gmail.com hesabı). Site haritası gönderildi.
- IndexNow anahtarı siteye eklendi. `npm run seo:indexnow` komutu site haritasındaki adresleri Bing, Yandex ve diğer IndexNow motorlarına bildiriyor.
