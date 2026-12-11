# FIXOKU — SEO, Yapay Zekâ Görünürlüğü ve Panel Hızı Raporu (R423)

Tarih: 2026-12-11. Canlı site fixoku.com üzerinde ölçüldü; hiçbir şey değiştirilmedi.

## 1. İndeks ve sitemap

| Kontrol | Sonuç |
|---|---|
| robots.txt | Tüm botlara açık, sitemap adresi yazılı ✅ |
| sitemap.xml | 59 adres, hepsi 200 döner, hepsinde `index, follow` ✅ |
| Canonical | 59/59 sayfada doğru ve kendine işaret ediyor ✅ |
| http → https, www → çıplak alan | 308 kalıcı yönlendirme ✅ |
| Sonda `/` olan adresler | 308 ile `/`'suz adrese gidiyor ✅ |
| Olmayan sayfa | Gerçek 404 + `noindex` (soft-404 yok) ✅ |
| Giriş/panel sayfaları | Sitemap'te yok ✅ |
| Search Console "Sayfalar" raporu | **Bekliyor:** tarayıcı paneli gizli olduğu için sekmeler yüklenmedi. Panel açılınca okunacak. Sitemap 11 Aralık'ta gönderildi; ilk durumda "Getirilemedi" görünüyordu, Googlebot 200 alıyor. |

## 2. Sayfa içi SEO (59 sayfa tarandı)

İyi durumda olanlar:
- Her sayfada **tek bir H1** var.
- Başlıklar 25–61 karakter arasında, açıklamalar dolu.
- Dil `tr` olarak işaretli.
- Sayfalar sunucuda hazır HTML olarak geliyor; içerik sayfalarında 750–2.000 kelime var. Bu hem Google hem yapay zekâ botları için çok önemli.
- Her sayfada BreadcrumbList şeması var.
- Ana sayfada Organization şeması var (adres, telefonlar, çalışma saatleri, sosyal hesaplar).

Eksikler (önem sırasıyla):

1. **Paylaşım görseli (og:image) hiçbir sayfada yok.** WhatsApp, Facebook, LinkedIn ve yapay zekâ önizlemelerinde görselsiz kart çıkıyor. `twitter:card` değeri de `summary`; görsel eklenince `summary_large_image` olmalı.
2. **/sss sayfasında FAQPage şeması yok** (yalnızca WebPage). Ana sayfadaki SSS bölümü için de yok. Soru–cevap şeması, yapay zekâ yanıtlarında alıntılanma için en değerli şema.
3. **Blog yazılarının Article şemasında şunlar eksik:** yazar (`author`), yayın ve güncelleme tarihi (`datePublished`, `dateModified`), görsel (`image`) ve yayıncı (`publisher`). Google zengin sonuçları bu alanları istiyor; yapay zekâlar da güncelliği ve kaynağı bunlardan anlıyor.
4. **Eğitim ve paket sayfalarında Course / Product (Offer) şeması yok.** Fiyat, süre ve seviye arama sonuçlarında görünemiyor.
5. **Ana sayfada başlık sırası bozuk:** H1'den sonra doğrudan H3 geliyor ("Odaklanma Egzersizleri"), "Size Nasıl Yardımcı Olabiliriz?" altında H4'ler var. Ayrıca alt bilgi (footer) başlıkları H3 olarak işaretli; bunlar her sayfada tekrar ediyor ve başlık yapısını kirletiyor.
6. **Ana sayfada 6 görselin alt metni boş:** "neden-fixoku" görseli ve eğitmen fotoğrafları (egitici1–4; egitici1 iki kez kullanılmış). Öğrenciler sayfasında 1, kurumlar sayfasında 2 görselin alt metni boş.
7. **Organization şemasında `logo` var ama LocalBusiness / EducationalOrganization tipi yok.** İzmir ofisi için yerel aramada (Google Haritalar, "İzmir hızlı okuma") EducationalOrganization + LocalBusiness önerilir.
8. **Yasal sayfaların açıklamaları 60–95 karakter.** Sorun değil, isteğe bağlı.
9. **Eski alan adı fixoku.com.tr başka bir sunucuda duruyor.** fixoku.com'a 301 yönlendirilmezse otorite bölünür (karar sizde).

## 3. Yapay zekâlarda görünme (ChatGPT, Claude, Perplexity, Gemini, Copilot)

| Kontrol | Sonuç |
|---|---|
| GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, PerplexityBot, Google-Extended, Bingbot | Hepsi 200 alıyor; Cloudflare/Vercel engeli yok ✅ |
| İçerik JavaScript'siz okunabiliyor mu | Evet, sayfalar hazır HTML ✅ |
| `llms.txt` | **Yok (404)** |
| Soru–cevap şeması (FAQPage) | **Yok** |
| Yazar / uzmanlık bilgisi (E-E-A-T) | **Zayıf:** blog yazılarında yazar ve tarih yok |
| Bing Webmaster Tools | **Kontrol edilmedi.** ChatGPT ve Copilot aramaları Bing indeksini kullanıyor; site eklenmemişse eklenmeli |

Yapılacaklar:
1. **`/llms.txt` dosyası ekle:** Fixoku'nun ne olduğu, eğitim programları, fiyat sayfası, SSS, iletişim ve en önemli 20–30 sayfanın kısa açıklamalı listesi. İsteğe bağlı olarak `/llms-full.txt` ile içeriklerin düz metin hali.
2. **FAQPage şeması:** /sss ve ana sayfa SSS bölümü için. Her eğitim sayfasına da 3–5 soru–cevap eklenebilir.
3. **Blog yazılarına yazar ve tarih ekle:** sayfada görünür olsun, şemada da yer alsın. Uzman eğitmen biyografisi içeren bir yazar sayfası (Person şeması) da eklenmeli.
4. **Bing Webmaster Tools'a siteyi ekle ve sitemap'i gönder.** Search Console'dan tek tıkla içe aktarılabiliyor. IndexNow da açılabilir.
5. **"Fixoku nedir?" sorusuna tek paragrafta net cevap veren bölümler:** hakkımızda ve ana sayfanın üstünde olmalı; yapay zekâ cevapları bu tür kısa tanımları alıntılıyor.
6. **Marka tutarlılığı:** sosyal hesaplar, Google İşletme Profili ve dizinlerde aynı ad, adres ve telefon kullanılmalı. Organization şemasındaki `sameAs` bunu destekliyor.

## 4. Yönetim panelleri neden yavaş?

Ölçümler, Türkiye'den canlı siteye yapıldı:

| İstek | Süre |
|---|---|
| `/api/panel-context` (giriş yapılmamış, veritabanına gitmeden) | 0,47 sn |
| `/api/public/installment-campaign` (tek veritabanı okuması) | 1,1 – 1,7 sn |

Kök nedenler:

1. **Sunucu fonksiyonları ABD'de (Washington, `iad1`) çalışıyor; veritabanı Frankfurt'ta (Neon eu-central-1); kullanıcılar Türkiye'de.**
   - Her panel isteği şu yolu izliyor: Türkiye → Frankfurt (Vercel kenar sunucusu) → Washington (fonksiyon) → Frankfurt (veritabanı), her sorguda okyanus gidiş-dönüşüyle.
   - Response başlığı bunu doğruluyor: `X-Vercel-Id: fra1::iad1::…`.
2. **Her istekte veritabanı bağlantısı sıfırdan açılıp kapatılıyor.** `createDb()` her istekte yeni bir `Pool` kuruyor ve sonunda `pool.end()` ile kapatıyor.
   - TCP + TLS (verify-full) + kimlik doğrulama, okyanus ötesinde 4–6 gidiş-dönüş ediyor. Sorgu başlamadan ≈ 0,4–0,6 sn kaybediliyor.
   - Oturum kontrolü (Better Auth) de ayrı bağlantı açıyor.
3. **Panel bağlamı her sayfa adresi için ayrı soruluyor.** `ProtectedPanelEntry.tsx` önbelleği sayfa yoluna göre tutuyor; aynı oturumda her yeni panel sayfasında `/api/panel-context` yeniden çağrılıyor. Bu sırada tam ekran "yükleniyor" durumu görünüyor. Ardından sayfanın kendi verisi ikinci bir istekle geliyor; istekler sıralı.
4. **Tek büyük JavaScript paketi var.** Ana paket 1,87 MB (sıkıştırılmış 474 KB). Tüm admin, owner, öğretmen ve öğrenci panelleri, herkese açık sitenin ziyaretçilerine de indiriliyor. Panel rotalarında `React.lazy` kullanılmıyor.

Önerilen çözümler (etki / risk sırasıyla):

| # | Ne yapılır | Beklenen etki | Risk / iş |
|---|---|---|---|
| 1 | **Fonksiyon bölgesini Frankfurt'a (`fra1`) taşımak.** `vercel.json` içine `"regions": ["fra1"]` eklenir, sonra yeniden yayınlanır. | Her veritabanı gidiş-dönüşü ~90 ms'den ~1–2 ms'ye iner. Panel istekleri tahminen **2–4 kat hızlanır**. | Çok düşük; tek satır. PayTR geri çağrıları ve cron etkilenmez. |
| 2 | **Bağlantı havuzunu istekler arasında paylaşmak.** Modül düzeyinde tek `Pool`; `pool.end()` kaldırılır. Vercel Fluid compute ile birlikte çalışır. Alternatif: Neon'un `-pooler` adresi (çalışma zamanı korumasındaki host kontrolünün güncellenmesi gerekir). | Her istekte 0,3–0,6 sn bağlantı kurulumu ortadan kalkar. | Orta; 16 dosyada `createDb` kullanımı değişir, testlerle birlikte. |
| 3 | **Panel bağlamını oturum başına bir kez almak.** Ardından sayfa izinleri istemci tarafında kontrol edilir (sunucu her API'de zaten tekrar kontrol ediyor). Sayfa geçişinde tam ekran yükleme yerine eski sayfa görünür kalıp üstte ince bir ilerleme çubuğu gösterilir. | Sayfa geçişinde bekleme hissi büyük ölçüde kaybolur. | Düşük–orta. |
| 4 | **React Query'yi tüm panel sayfalarına yaymak** (şu an 7 dosyada var). `staleTime` ile önceki veri anında gösterilir; menü üzerine gelince sonraki sayfanın verisi önceden yüklenir. | Daha önce açılmış sayfalar anında açılır. | Orta. |
| 5 | **Panelleri ayrı paketlere bölmek.** `React.lazy` ile owner/admin/öğretmen/öğrenci panelleri ayrı yüklenir. | Herkese açık sitenin ilk yüklemesi küçülür (Core Web Vitals → SEO'ya da katkı); panel ilk açılışı hızlanır. | Orta. |
| 6 | **Ölçüm eklemek.** API yanıtlarına `Server-Timing` başlığı eklenir; Vercel Speed Insights açılır. En yavaş sorgular için Neon'da indeks kontrolü yapılır. | Sonraki iyileştirmeler veriyle yapılır. | Düşük. |

Öneri: 1 ve 6'yı hemen, 2 ve 3'ü ikinci adımda, 4 ve 5'i üçüncü adımda yapmak. Hiçbiri veritabanındaki veriye (paket hakları, kullanıcılar) dokunmaz; yalnızca kod ve barındırma ayarı değişir.
