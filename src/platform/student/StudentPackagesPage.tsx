import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { StudentPanelShell } from "./StudentPanelShell";
import {
  FIXOKU_PACKAGE_MEDIA,
} from "../../data/fixokuPackageMedia";
import {
  findFixokuPackageCardContent,
} from "../../data/fixokuPackageCardContent";
import "./student-portal.css";
import { StudentR6CommercePanel } from "./StudentR6CommercePanel";
import { StudentCustomOffersR424 } from "./StudentCustomOffersR424";
import { pushEvent } from "../../martech/events.js";
import InstallmentCampaignBanner from "../../shared/InstallmentCampaignBanner";

type StudentChoice = {
  studentProfileId: string;
  name: string;
  educationStage: string;
  grade: string | null;
};

type Product = {
  title: string;
  productType: string;
  quantity: number;
  displayLabel?: string | null;
  imageReference?: string | null;
};

type PackageRow = {
  packageVersionId: string;
  packageId: string;
  slug?: string | null;
  coverImage?: string | null;
  versionNumber: number;
  title: string;
  subtitle: string;
  description: string;
  features: string[];
  priceMinor: number | null;
  currency: string | null;
  shippingFeeMinor: number;
  requiresShipping: boolean;
  products: Product[];
  components?: Array<{ componentType: string; title: string; titleSnapshot?: string; displayLabel?: string | null; quantity: number; imageReference?: string | null; isActive?: boolean }>;
  contentItems?: Array<{ title: string; titleSnapshot?: string }>;
  accessState: "AVAILABLE" | "OWNED" | "PENDING_PAYMENT";
  ownershipSourceType?: string | null;
  priceRequired: boolean;
  pendingOrderId?: string | null;
};

type Body = {
  role: "STUDENT" | "GUARDIAN";
  context: {
    studentProfileId: string;
    studentUserId: string;
    studentName?: string;
    educationStage: string;
    grade: string | null;
  } | null;
  students: StudentChoice[];
  packages: PackageRow[];
};

type CartBody = {
  items?: Array<{
    packageVersionId: string;
  }>;
};

const stageMeta: Record<string, { label: string; theme: string }> = {
  PRIMARY: { label: "İlkokul Öğrencisi", theme: "primary" },
  MIDDLE: { label: "Ortaokul Öğrencisi", theme: "middle" },
  HIGH: { label: "Lise Öğrencisi", theme: "high" },
  ADULT: { label: "Yetişkin", theme: "adult" },
};

const stateLabel: Record<PackageRow["accessState"], string> = {
  AVAILABLE: "Satın alınabilir",
  OWNED: "Erişim kaydı görünüyor",
  PENDING_PAYMENT: "Ödeme bekliyor",
};

function money(minor: number | null | undefined, currency = "TRY") {
  return minor == null
    ? "Fiyat bilgisi bekleniyor"
    : new Intl.NumberFormat("tr-TR", {
        style: "currency",
        currency,
      }).format(minor / 100);
}

function unique(items: string[]) {
  const seen = new Set<string>();

  return items.filter((item) => {
    const key = String(item || "")
      .trim()
      .toLocaleLowerCase("tr-TR");

    if (!key || seen.has(key)) return false;

    seen.add(key);
    return true;
  });
}

function studentCommerceMessage(code: unknown) {
  const messages: Record<string, string> = {
    PACKAGE_VERSION_UNAVAILABLE: "Seçtiğiniz paketin yayımlanmış sürümü artık satın alınabilir değil. Güncel paketleri yenileyin.",
    STUDENT_SEGMENT_REQUIRED: "Paketleri göstermek için öğrenci grubu ve sınıf bilginiz gerekli.",
    PACKAGE_PRODUCTS_REQUIRED: "Bu paketin ürün bilgileri henüz tamamlanmamış.",
    PRICE_REQUIRED: "Bu paket için güncel fiyat tanımlanmamış.",
    PACKAGE_ALREADY_OWNED: "Bu pakete ait aktif erişim kaydınız bulunuyor.",
  };
  const value = String(code || "");
  return messages[value] || (value && /^[A-Z][A-Z0-9_:-]{2,80}$/u.test(value) ? `Paket işlemi tamamlanamadı. Hata kodu: ${value}` : "Paket işlemi tamamlanamadı. Lütfen yeniden deneyin.");
}

export function StudentPackagesPage({
  user,
  guardian,
}: {
  user: { name: string; email?: string };
  guardian: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const selectedPackageVersionId = new URLSearchParams(location.search).get("packageVersionId") || "";
  const autoCheckoutRef = useRef("");

  const [body, setBody] = useState<Body | null>(null);
  const [state, setState] =
    useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");
  const [cartIds, setCartIds] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState("");

  const refreshCart = async (studentProfileId: string, educationStage?: string, grade?: string | null) => {
    const params = new URLSearchParams();
    if (guardian && studentProfileId) params.set("studentProfileId", studentProfileId);
    if (!guardian && educationStage) { params.set("catalogEducationStage", educationStage); if (grade) params.set("catalogGrade", grade); }

    const response = await fetch(
      `/api/student/cart${params.toString() ? `?${params.toString()}` : ""}`,
      {
        credentials: "same-origin",
        cache: "no-store",
      },
    );

    if (!response.ok) {
      setCartIds(new Set());
      return;
    }

    const next = (await response.json()) as CartBody;

    setCartIds(
      new Set(
        (next.items || []).map(
          (item) => item.packageVersionId,
        ),
      ),
    );
  };

  const load = async () => {
    setState("loading");

    try {
      const response = await fetch(
        `/api/student/entitlements${location.search}`,
        {
          credentials: "same-origin",
          cache: "no-store",
        },
      );

      const next = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(next.error || "Paketler yüklenemedi.");
      }

      setBody(next);
      await refreshCart(next?.context?.studentProfileId || "", next?.context?.educationStage, next?.context?.grade);
      setState("ready");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? studentCommerceMessage(error.message)
          : "Paketler yüklenemedi.",
      );
      setState("error");
    }
  };

  useEffect(() => {
    void load();
  }, [location.search]);

  const addToCart = async (
    item: PackageRow,
    mode: "stay" | "cart" | "checkout",
  ) => {
    setMessage("");

    const studentProfileId = guardian ? body?.context?.studentProfileId || "" : "";
    if (guardian && !studentProfileId) {
      setMessage("Aktif öğrenci profili bulunamadı.");
      return;
    }

    if (cartIds.has(item.packageVersionId)) {
      navigate(
        mode === "checkout"
          ? guardian ? `/panel/ogrenci/checkout?studentProfileId=${encodeURIComponent(studentProfileId)}` : "/panel/ogrenci/checkout"
          : guardian ? `/panel/ogrenci/sepet?studentProfileId=${encodeURIComponent(studentProfileId)}` : "/panel/ogrenci/sepet",
      );
      return;
    }

    setBusyId(item.packageVersionId);

    try {
      const response = await fetch("/api/student/cart", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          packageVersionId: item.packageVersionId,
          ...(guardian ? { studentProfileId } : { catalogEducationStage: body?.context?.educationStage, catalogGrade: body?.context?.grade }),
        }),
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        setMessage(studentCommerceMessage(result.error));
        return;
      }

      await refreshCart(studentProfileId, body?.context?.educationStage, body?.context?.grade);

      pushEvent("add_to_cart", {
        item_id: item.packageVersionId,
        item_name: item.title,
        item_category: body?.context?.educationStage || "student_package",
        price: item.priceMinor == null ? undefined : Number(item.priceMinor) / 100,
        currency: item.currency || undefined,
      }, { onceKey: `student:add_to_cart:${item.packageVersionId}` });

      window.dispatchEvent(
        new CustomEvent("fixoku:student-cart-updated"),
      );

      if (mode === "checkout") {
        navigate(
          guardian ? `/panel/ogrenci/checkout?studentProfileId=${encodeURIComponent(studentProfileId)}` : "/panel/ogrenci/checkout",
        );
        return;
      }

      if (mode === "cart") {
        navigate(
          guardian ? `/panel/ogrenci/sepet?studentProfileId=${encodeURIComponent(studentProfileId)}` : "/panel/ogrenci/sepet",
        );
        return;
      }

      setMessage("Paket sepete eklendi.");
    } finally {
      setBusyId("");
    }
  };

  const goCart = () => {
    const studentProfileId = guardian ? body?.context?.studentProfileId || "" : "";
    navigate(guardian ? `/panel/ogrenci/sepet?studentProfileId=${encodeURIComponent(studentProfileId)}` : "/panel/ogrenci/sepet");
  };

  useEffect(() => {
    if (state !== "ready" || !body || !selectedPackageVersionId || autoCheckoutRef.current === selectedPackageVersionId) return;
    const selected = body.packages.find((item) => item.packageVersionId === selectedPackageVersionId);
    autoCheckoutRef.current = selectedPackageVersionId;
    if (!selected) {
      setMessage("Seçtiğiniz paket mevcut öğrenci grubu için uygun değil.");
      return;
    }
    if (selected.accessState !== "AVAILABLE" && !cartIds.has(selectedPackageVersionId)) {
      setMessage("Seçtiğiniz paket satın alınabilir durumda değil.");
      return;
    }
    void addToCart(selected, "cart").catch(() => {
      autoCheckoutRef.current = "";
    });
  }, [state, body, selectedPackageVersionId, cartIds]);

  const changeChild = (studentProfileId: string) => {
    navigate(
      `/panel/ogrenci/paketler?studentProfileId=${encodeURIComponent(
        studentProfileId,
      )}`,
    );
  };

  const shell = (content: ReactNode) => (
    <StudentPanelShell
      user={user}
      guardian={guardian}
      studentProfileId={
        body?.context?.studentProfileId || undefined
      }
    >
      {content}
    </StudentPanelShell>
  );

  const meta = useMemo(
    () =>
      stageMeta[
        body?.context?.educationStage || ""
      ] || {
        label: "Paket Grubu",
        theme: "adult",
      },
    [body?.context?.educationStage],
  );

  if (state === "loading") {
    return shell(
      <div
        className="student-portal__state"
        role="status"
      >
        Paketler yükleniyor…
      </div>,
    );
  }

  if (state === "error" || !body) {
    return shell(
      <div
        className="student-portal__state"
        role="alert"
      >
        <h3>Paketler yüklenemedi</h3>
        <p>{message}</p>
        <button
          type="button"
          onClick={() => void load()}
        >
          Tekrar dene
        </button>
      </div>,
    );
  }

  const stage =
    body.context?.educationStage || "";

  // The authenticated entitlements endpoint is the catalog authority. A
  // package must remain visible when its Owner record is valid even if the
  // optional static media catalog has no matching title/slug.
  const visiblePackages = body.packages;

  const segmentSummary = body.context
    ? `${
        stageMeta[stage]?.label || stage
      }${
        body.context.grade
          ? ` · ${body.context.grade}. Sınıf`
          : ""
      }`
    : "";

  return shell(
    <>
      <StudentR6CommercePanel token={new URLSearchParams(location.search).get("token")} />

      <div
        className={`student-package-hero student-package-theme--${meta.theme}`}
      >
        <div>
          <h2>
            {guardian &&
            body.context?.studentName
              ? `${body.context.studentName} için paketler`
              : "Size Uygun Paketler"}
          </h2>

          {segmentSummary && (
            <div className="student-package-segment-pill">
              {segmentSummary}
            </div>
          )}
        </div>

        {guardian &&
          body.students.length > 0 && (
            <label className="student-portal__context">
              Görüntülenen öğrenci
              <select
                value={
                  body.context
                    ?.studentProfileId || ""
                }
                onChange={(event) =>
                  changeChild(event.target.value)
                }
              >
                {body.students.map(
                  (student) => (
                    <option
                      key={
                        student.studentProfileId
                      }
                      value={
                        student.studentProfileId
                      }
                    >
                      {student.name}
                    </option>
                  ),
                )}
              </select>
            </label>
          )}
      </div>

      {message && (
        <p
          className="student-portal__banner"
          role="status"
        >
          {message}
        </p>
      )}

      {!visiblePackages.length && (
        <div className="student-portal__state">
          <h3>
            Size uygun yayınlanmış paket bulunmuyor
          </h3>
          <p>
            Profilinizin paket grubuna ve
            sınıfına uygun, yayına alınmış bir
            paket henüz bulunmuyor.
          </p>
        </div>
      )}

      <section
        className={`student-package-grid student-package-grid--${meta.theme}`}
        aria-label="Öğrenci paketleri"
      >
        {visiblePackages.map((item) => {
          const matchingCatalog = FIXOKU_PACKAGE_MEDIA.find(
            (media) => media.slug === item.slug && media.stage === stage,
          );
          const catalogCover = matchingCatalog
            ? `/images/fixoku-katalog/paketler/${matchingCatalog.slug}.webp`
            : null;
          // Owner cover wins. For a missing/broken image, ONLY an exactly
          // matching catalog slug may be used. Other packages stay neutral.
          const image =
            item.coverImage ||
            catalogCover ||
            item.products.find((product) => product.imageReference)?.imageReference ||
            item.components?.find((component) => component.imageReference)?.imageReference ||
            null;

          const exact =
            findFixokuPackageCardContent(
              stage,
              item.title,
            );

          const canBuy =
            item.accessState ===
              "AVAILABLE" &&
            !item.priceRequired &&
            item.priceMinor != null;

          const inCart = cartIds.has(
            item.packageVersionId,
          );

          const busy =
            busyId === item.packageVersionId;

          const displaySubtitle = item.subtitle || exact?.subtitle || "";

          const databaseContent = unique([
            ...(item.contentItems || []).map((content) => content.title || content.titleSnapshot || ""),
            ...(item.features || []),
          ]);
          const contentItems = databaseContent.length
            ? databaseContent
            : unique(exact?.features || []);

          return (
            <article
              className={`student-package-card student-package-card--${meta.theme}`}
              key={item.packageVersionId}
            >
              <div className="student-package-card__visual student-package-card__visual--image">
                {image && (
                  <img
                    src={image}
                    alt={item.title}
                    loading="lazy"
                    onError={(event) => {
                      const img = event.currentTarget;
                      if (catalogCover && !img.src.endsWith(catalogCover)) {
                        img.src = catalogCover;
                        return;
                      }
                      img.hidden = true;
                      img.nextElementSibling?.removeAttribute("hidden");
                    }}
                  />
                )}
                <span
                  className="student-package-card__visual-placeholder"
                  aria-label="Paket görseli yok"
                  hidden={Boolean(image)}
                >
                  ▧
                </span>
              </div>

              <div className="student-package-card__body">
                <div className="student-package-card__head">
                  <span
                    className={`student-package-state student-package-state--${item.accessState.toLowerCase()}`}
                  >
                    {
                      item.accessState === "OWNED" &&
                      item.ownershipSourceType === "OWNER_MANUAL"
                        ? "Owner tarafından ücretsiz tanımlandı"
                        : stateLabel[item.accessState]
                    }
                  </span>

                  {inCart && (
                    <span className="student-package-cart-state">
                      Sepette
                    </span>
                  )}
                </div>

                <div className="student-package-card__title-block">
                  <h3>{item.title}</h3>

                  {displaySubtitle && (
                    <p className="student-package-card__subtitle">
                      {displaySubtitle}
                    </p>
                  )}
                </div>

                {contentItems.length > 0 && (
                  <div className="student-package-card__content">
                    <h4>Paket içeriği</h4>

                    <ul className="student-package-card__features">
                      {contentItems.map(
                        (feature, index) => (
                          <li
                            key={`${feature}-${index}`}
                          >
                            <span
                              className="student-package-check"
                              aria-hidden="true"
                            >
                              ✓
                            </span>
                            <span>
                              {feature}
                            </span>
                          </li>
                        ),
                      )}
                    </ul>
                  </div>
                )}

                {item.products.length > 0 && (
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

                  <div className="student-package-card__price">
                    <span>Paket fiyatı</span>
                    <strong
                      className={
                        item.priceRequired
                          ? "is-pending"
                          : ""
                      }
                    >
                      {money(
                        item.priceMinor,
                        item.currency ||
                          "TRY",
                      )}
                    </strong>
                  </div>

                  <div className="student-package-card__shipping">
                    {item.requiresShipping
                      ? item.shippingFeeMinor
                        ? `Kargo: ${money(
                            item.shippingFeeMinor,
                            item.currency ||
                              "TRY",
                          )}`
                        : "Fiziksel ürün içerir · Ücretsiz kargo"
                      : "Kargo gerektirmez"}
                  </div>

                  {item.priceRequired && (
                    <div className="student-package-card__notice">
                      Fiyat tanımlanmadan satın alma açılamaz.
                    </div>
                  )}

                  {canBuy && (<details className="student-package-campaign-detail"><summary>Paket detaylari ve taksit kampanyasi</summary><InstallmentCampaignBanner /></details>)}
                  {canBuy && (
                    <div className="student-package-card__actions">
                      {inCart ? (
                        <>
                          <button
                            className="student-package-card__buy student-package-card__buy--in-cart"
                            type="button"
                            disabled
                          >
                            Sepette
                          </button>

                          <button
                            className="student-package-card__cart-action"
                            type="button"
                            onClick={goCart}
                          >
                            Sepete git
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            className="student-package-card__buy"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void addToCart(
                                item,
                                "checkout",
                              )
                            }
                          >
                            {busy
                              ? "İşleniyor…"
                              : "Satın al"}
                          </button>

                          <button
                            className="student-package-card__cart-action"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void addToCart(
                                item,
                                "stay",
                              )
                            }
                          >
                            {busy
                              ? "Ekleniyor…"
                              : "Sepete ekle"}
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {item.accessState ===
                    "PENDING_PAYMENT" && (
                    <div className="student-package-card__notice">
                      Bu paket için bekleyen siparişiniz bulunuyor.
                      {item.pendingOrderId && (
                        <button type="button" className="student-package-card__buy"
                          style={{marginTop:10,width:"100%"}}
                          onClick={()=>{
                            const q=new URLSearchParams({orderId:item.pendingOrderId||""});
                            if(guardian&&body?.context?.studentProfileId)q.set("studentProfileId",body.context.studentProfileId);
                            navigate("/panel/ogrenci/checkout?"+q.toString());
                          }}>
                          Siparişe devam et
                        </button>
                      )}
                    </div>
                  )}

                  {item.accessState ===
                    "OWNED" && (
                    <div className="student-package-card__notice">
                      {item.ownershipSourceType === "OWNER_MANUAL"
                        ? "Bu paket Owner tarafından hesabınıza ücretsiz tanımlandı. Ödeme yapmanız gerekmez."
                        : "Bu paket için aktif erişim hakkınız bulunuyor."}
                    </div>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </section>

      <StudentCustomOffersR424 packages={visiblePackages} stage={stage} theme={meta.theme} />
    </>,
  );
}
