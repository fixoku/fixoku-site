# FIXOKU takip planı (R422, 11 Aralık 2026)

Site olayları yalnız çerez izni verildikten sonra `dataLayer`a gider
(`src/martech/events.js`). GTM (GTM-T5GHCWX6, sürüm 2) bunları GA4'e
(G-2LYEV9ZDY8) tek bir yönlendirici etiketle iletir.

## Olaylar

| Ne ölçülüyor | GA4 olayı | Ayırt eden parametre |
|---|---|---|
| Öğrenci üyeliği | `sign_up` | `user_type=student`, `form_id=student_registration` |
| Öğretmen üyeliği / başvurusu | `sign_up`, `trainer_application_submit`, `generate_lead` | `user_type=trainer` |
| E-posta doğrulama | `account_verified` | `user_type` |
| Giriş | `login` | `user_type` (student / trainer / admin) |
| Satın alma (PayTR PAID) | `purchase` | `transaction_id`, `value`, `user_type`; sipariş başına bir kez |
| Ödeme başlatma | `begin_checkout` | |
| Dikkat testi | `attention_test_start` / `_complete` / `_result_view` | `test_id`, `level` |
| Okuma hızı testi | `reading_test_start` / `_complete` / `_result_view` | `test_id`, `level` |
| WhatsApp tıklaması | `whatsapp_click` | `placement`, `cta_id` |
| Telefon araması | `phone_click` | `phone_type=landline` (0232) / `mobile` (0533) |
| E-posta tıklaması | `email_click` | |
| İletişim formu | `form_start`, `form_submit_success`, `form_error` | `form_id=contact_form` |
| Kurum başvurusu | `institution_application_submit` | |
| Paket ilgisi / sepet | `view_item_list`, `select_item`, `student_package_interest`, `add_to_cart` | |

GA4 özel boyutları (etkinlik kapsamı): user_type, phone_type, form_id,
placement, cta_id, test_id, level, method, source.

Google Ads: iletişim formu dönüşümü GTM'de (`ADS - FIXOKU - Eğitim Bilgi
Talebi`), Conversion Linker açık. GA4 ↔ Ads ve GA4 ↔ Search Console bağlı.

## Veritabanından kesin sayılar

Owner paneli > "Kayıt ve Etkileşim Özeti" (`/api/owner/engagement-stats`):
seçili dönemde öğrenci / veli / öğretmen üyelikleri, öğretmen başvuruları,
öğrenci ve öğretmen paket satışları. Çerez iznine bağlı değildir.

## Olaylar gelmeye başlayınca yapılacaklar

1. GA4 > Yönetici > Etkinlikler: `sign_up`, `purchase`, `generate_lead`,
   `whatsapp_click`, `phone_click`, `form_submit_success`,
   `attention_test_complete`, `reading_test_complete`,
   `institution_application_submit` yanındaki yıldızla "önemli etkinlik" yapılır
   (GA4 yalnız son 28 günde görülen olayları işaretletiyor).
2. Google Ads > Hedefler > Dönüşümler > İçe aktar > Google Analytics 4: aynı
   olaylar içe aktarılır.
3. Looker Studio panosu GA4 + bu boyutlarla kurulur.

GTM içe aktarma dosyası: `docs/tracking/gtm-import-r422.json`.
