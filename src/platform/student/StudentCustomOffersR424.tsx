import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

type CustomOffer = {
  id: string;
  title: string;
  status: "SENT" | "ORDERED" | "PURCHASED" | string;
  packageTitle: string | null;
  packageSubtitle: string | null;
  listPriceMinor: number;
  specialPriceMinor: number;
  discountPercentBps: number;
  currency: string;
  expiresAt: string | null;
  validityHours: number | null;
  cartReady: boolean;
  inCart: boolean;
};

const money = (minor: number, currency = "TRY") =>
  new Intl.NumberFormat("tr-TR", { style: "currency", currency }).format((minor || 0) / 100);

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
  if (ms <= 0) return { ms: 0, label: "Süresi doldu" };
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return { ms, label: days > 0 ? `${days} gün ${clock}` : clock };
}

export function StudentCustomOffersR424() {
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

  const addToCart = async (offer: CustomOffer) => {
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
      navigate("/panel/ogrenci/sepet");
    } catch {
      setMessage("Bağlantı kurulamadı. Lütfen tekrar deneyin.");
    } finally {
      setBusy(null);
    }
  };

  if (!offers.length) return null;

  return (
    <section className="student-custom-offers-r424" id="ozel-teklifler" aria-labelledby="ozel-teklifler-baslik">
      <h2 id="ozel-teklifler-baslik">Size özel teklifler</h2>
      <p className="student-custom-offers-r424__lead">Bu fiyatlar yalnızca sizin hesabınız için hazırlandı ve belirtilen süre boyunca geçerlidir.</p>
      {message && <p className="student-portal__banner" role="alert">{message}</p>}
      <div className="student-custom-offers-r424__grid">
        {offers.map((offer) => {
          const left = offer.status === "SENT" ? remaining(offer.expiresAt, now) : null;
          const expired = left?.ms === 0;
          const urgent = Boolean(left && left.ms > 0 && left.ms <= 6 * 3_600_000);
          const percent = Math.round((offer.discountPercentBps || 0) / 100);
          return (
            <article key={offer.id} className={`student-custom-offer-r424${expired ? " is-expired" : ""}`}>
              <span className="student-custom-offer-r424__badge">Size özel{percent > 0 ? ` · %${percent} indirim` : ""}</span>
              <h3>{offer.packageTitle || offer.title}</h3>
              {offer.packageSubtitle && <p className="student-custom-offer-r424__subtitle">{offer.packageSubtitle}</p>}
              <p className="student-custom-offer-r424__price">
                {offer.listPriceMinor > offer.specialPriceMinor && <s>{money(offer.listPriceMinor, offer.currency)}</s>}
                <strong>{money(offer.specialPriceMinor, offer.currency)}</strong>
              </p>
              {left && (
                <p className={`student-custom-offer-r424__timer${urgent ? " is-urgent" : ""}${expired ? " is-expired" : ""}`} role="timer" aria-live="off">
                  {expired ? "Bu teklifin süresi doldu." : <>Teklifin bitmesine <b>{left.label}</b> kaldı</>}
                </p>
              )}
              {offer.status === "PURCHASED" && <p className="student-custom-offer-r424__done">Bu teklifi satın aldınız.</p>}
              {offer.status === "ORDERED" && <p className="student-custom-offer-r424__done">Siparişiniz oluşturuldu; ödemeniz bekleniyor.</p>}
              {offer.status === "SENT" && !expired && (offer.inCart ? (
                <button type="button" className="student-custom-offer-r424__cta" onClick={() => navigate("/panel/ogrenci/sepet")}>Sepette · Sepete git</button>
              ) : (
                <button type="button" className="student-custom-offer-r424__cta" disabled={!offer.cartReady || busy === offer.id} onClick={() => void addToCart(offer)}>
                  {busy === offer.id ? "Ekleniyor…" : "Sepete ekle"}
                </button>
              ))}
            </article>
          );
        })}
      </div>
    </section>
  );
}
