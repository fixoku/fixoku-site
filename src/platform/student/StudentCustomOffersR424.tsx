import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FIXOKU_PACKAGE_MEDIA } from "../../data/fixokuPackageMedia";
import { findFixokuPackageCardContent } from "../../data/fixokuPackageCardContent";

type CustomOffer = {
  id: string;
  title: string;
  status: "SENT" | "ORDERED" | "PURCHASED" | string;
  packageVersionId: string | null;
  packageTitle: string | null;
  packageSubtitle: string | null;
  features?: string[];
  packageFeatures?: string[];
  listPriceMinor: number;
  specialPriceMinor: number;
  discountPercentBps: number;
  currency: string;
  expiresAt: string | null;
  validityHours: number | null;
  cartReady: boolean;
  inCart: boolean;
};

// The same package row the page already shows above; used for image, content and books.
export type OfferPackageRow = {
  packageVersionId: string;
  slug?: string | null;
  coverImage?: string | null;
  title: string;
  subtitle?: string;
  features?: string[];
  contentItems?: Array<{ title: string; titleSnapshot?: string }>;
  products: Array<{ title: string; quantity: number; displayLabel?: string | null; imageReference?: string | null }>;
  components?: Array<{ imageReference?: string | null }>;
  requiresShipping: boolean;
};

const money = (minor: number, currency = "TRY") =>
  new Intl.NumberFormat("tr-TR", { style: "currency", currency }).format((minor || 0) / 100);

const unique = (items: string[]) => [...new Set(items.map((item) => item.trim()).filter(Boolean))];

const OFFER_ERRORS: Record<string, string> = {
  OFFER_EXPIRED: "Bu teklifin süresi doldu.",
  OFFER_ALREADY_ORDERED: "Bu teklif için zaten bir siparişiniz var.",
  OFFER_ALREADY_ACCEPTED: "Bu teklifi zaten satın aldınız.",
  PACKAGE_ALREADY_OWNED: "Bu pakete zaten sahipsiniz.",
  ORDER_ALREADY_EXISTS: "Bu paket için bekleyen bir siparişiniz var.",
  OFFER_NOT_CART_READY: "Bu teklif sepete eklenemiyor; lütfen bizimle iletişime geçin.",
};

function remaining(expiresAt: string | null, now: number) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return { ms: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
  const total = Math.floor(ms / 1000);
  return { ms, days: Math.floor(total / 86400), hours: Math.floor((total % 86400) / 3600), minutes: Math.floor((total % 3600) / 60), seconds: total % 60 };
}

const pad = (n: number) => String(n).padStart(2, "0");

export function StudentCustomOffersR424({ packages = [], stage = "", theme = "primary" }: { packages?: OfferPackageRow[]; stage?: string; theme?: string }) {
  const navigate = useNavigate();
  const [offers, setOffers] = useState<CustomOffer[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  const load = async () => {
    try {
      const response = await fetch("/api/student/custom-offers?view=r424", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) return;
      const body = await response.json();
      setOffers(Array.isArray(body.offers) ? body.offers : []);
    } catch {
      /* the packages page stays usable without this section */
    }
  };

  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!offers.some((offer) => offer.status === "SENT" && offer.expiresAt)) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [offers]);
  useEffect(() => {
    if (offers.length && window.location.hash === "#ozel-teklifler") document.getElementById("ozel-teklifler")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [offers.length]);

  const addToCart = async (offer: CustomOffer, then: "checkout" | "stay") => {
    if (busy) return;
    setBusy(offer.id);
    setMessage("");
    try {
      const response = await fetch("/api/student/cart", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customOfferId: offer.id }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(OFFER_ERRORS[body.error] || "Teklif sepete eklenemedi. Lütfen tekrar deneyin.");
        void load();
        return;
      }
      if (then === "checkout") { navigate("/panel/ogrenci/checkout"); return; }
      setMessage("Teklif özel fiyatıyla sepetinize eklendi.");
      void load();
    } catch {
      setMessage("Bağlantı kurulamadı. Lütfen tekrar deneyin.");
    } finally {
      setBusy(null);
    }
  };

  if (!offers.length) return null;

  return (
    <section className="student-custom-offers-r424" id="ozel-teklifler" aria-labelledby="ozel-teklifler-baslik">
      <div className="student-custom-offers-r424__head">
        <span className="student-custom-offers-r424__eyebrow">Yalnızca sizin hesabınıza</span>
        <h2 id="ozel-teklifler-baslik">Size özel teklifler</h2>
        <p>Bu fiyatlar sizin için hazırlandı ve kartta gösterilen süre boyunca geçerlidir.</p>
      </div>
      {message && <p className="student-portal__banner" role="status">{message}</p>}
      <div className={`student-package-grid student-package-grid--${theme}`}>
        {offers.map((offer) => {
          const item = packages.find((row) => row.packageVersionId === offer.packageVersionId) || null;
          const title = item?.title || offer.packageTitle || offer.title;
          const exact = findFixokuPackageCardContent(stage, title);
          const media = item ? FIXOKU_PACKAGE_MEDIA.find((row) => row.slug === item.slug && row.stage === stage) : null;
          const image = item?.coverImage
            || (media ? `/images/fixoku-katalog/paketler/${media.slug}.webp` : null)
            || item?.products.find((product) => product.imageReference)?.imageReference
            || item?.components?.find((component) => component.imageReference)?.imageReference
            || null;
          const packageContent = unique([...(item?.contentItems || []).map((content) => content.title || content.titleSnapshot || ""), ...(item?.features || [])]);
          const contentItems = offer.features?.length ? unique(offer.features)
            : packageContent.length ? packageContent
            : offer.packageFeatures?.length ? unique(offer.packageFeatures)
            : unique(exact?.features || []);
          const subtitle = offer.packageSubtitle || item?.subtitle || exact?.subtitle || "";
          const left = offer.status === "SENT" ? remaining(offer.expiresAt, now) : null;
          const expired = left?.ms === 0;
          const urgent = Boolean(left && left.ms > 0 && left.ms <= 6 * 3_600_000);
          const percent = Math.round((offer.discountPercentBps || 0) / 100);
          const saving = Math.max(0, offer.listPriceMinor - offer.specialPriceMinor);
          const canBuy = offer.status === "SENT" && !expired && offer.cartReady;
          return (
            <article key={offer.id} className={`student-package-card student-package-card--${theme} student-offer-card-r424${expired ? " is-expired" : ""}`}>
              <div className="student-package-card__visual student-package-card__visual--image">
                {image && <img src={image} alt={title} loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />}
                {!image && <span className="student-package-card__visual-placeholder" aria-hidden="true">▧</span>}
                {percent > 0 && <span className="student-offer-card-r424__ribbon">%{percent} indirim</span>}
              </div>

              <div className="student-package-card__body">
                <div className="student-package-card__head">
                  <span className="student-package-state student-offer-card-r424__state">Size özel teklif</span>
                  {offer.inCart && <span className="student-package-cart-state">Sepette</span>}
                </div>

                <div className="student-package-card__title-block">
                  <h3>{title}</h3>
                  {subtitle && <p className="student-package-card__subtitle">{subtitle}</p>}
                </div>

                {left && (
                  <div className={`student-offer-card-r424__timer${urgent ? " is-urgent" : ""}${expired ? " is-expired" : ""}`} role="timer" aria-live="off">
                    {expired ? <span>Bu teklifin süresi doldu.</span> : <>
                      <span>Teklifin bitmesine kalan süre</span>
                      <div className="student-offer-card-r424__clock">
                        {left.days > 0 && <b><strong>{left.days}</strong><small>gün</small></b>}
                        <b><strong>{pad(left.hours)}</strong><small>saat</small></b>
                        <b><strong>{pad(left.minutes)}</strong><small>dk</small></b>
                        <b><strong>{pad(left.seconds)}</strong><small>sn</small></b>
                      </div>
                    </>}
                  </div>
                )}

                {contentItems.length > 0 && (
                  <div className="student-package-card__content">
                    <h4>Paket içeriği</h4>
                    <ul className="student-package-card__features">
                      {contentItems.map((feature, index) => (
                        <li key={`${feature}-${index}`}><span className="student-package-check" aria-hidden="true">✓</span><span>{feature}</span></li>
                      ))}
                    </ul>
                  </div>
                )}

                {item && item.products.length > 0 && (
                  <div className="student-package-card__content">
                    <h4>Paketle gelen kitaplar</h4>
                    <ul className="student-package-card__features">
                      {item.products.map((product, index) => (
                        <li key={`${product.title}-${index}`}>
                          {product.imageReference ? <img src={product.imageReference} alt="" width={40} height={40} /> : <span className="student-package-check" aria-hidden="true">▧</span>}
                          <span>{product.displayLabel || product.title}{product.quantity > 1 ? ` × ${product.quantity}` : ""}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="student-package-card__footer">
                  <div className="student-package-card__price student-offer-card-r424__price">
                    <span>Size özel fiyat</span>
                    <div>
                      {saving > 0 && <s>{money(offer.listPriceMinor, offer.currency)}</s>}
                      <strong>{money(offer.specialPriceMinor, offer.currency)}</strong>
                    </div>
                  </div>
                  {saving > 0 && <div className="student-offer-card-r424__saving">{money(saving, offer.currency)} tasarruf</div>}
                  <div className="student-package-card__shipping">
                    {item ? (item.requiresShipping ? "Fiziksel ürün içerir · Ücretsiz kargo" : "Kargo gerektirmez") : ""}
                  </div>

                  {offer.status === "PURCHASED" && <div className="student-package-card__notice">Bu teklifi satın aldınız.</div>}
                  {offer.status === "ORDERED" && <div className="student-package-card__notice">Siparişiniz oluşturuldu; ödemeniz bekleniyor.</div>}

                  {canBuy && (
                    <div className="student-package-card__actions">
                      {offer.inCart ? (
                        <>
                          <button className="student-package-card__buy" type="button" onClick={() => navigate("/panel/ogrenci/checkout")}>Satın al</button>
                          <button className="student-package-card__cart-action" type="button" onClick={() => navigate("/panel/ogrenci/sepet")}>Sepete git</button>
                        </>
                      ) : (
                        <>
                          <button className="student-package-card__buy" type="button" disabled={busy === offer.id} onClick={() => void addToCart(offer, "checkout")}>{busy === offer.id ? "İşleniyor…" : "Satın al"}</button>
                          <button className="student-package-card__cart-action" type="button" disabled={busy === offer.id} onClick={() => void addToCart(offer, "stay")}>{busy === offer.id ? "Ekleniyor…" : "Sepete ekle"}</button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
