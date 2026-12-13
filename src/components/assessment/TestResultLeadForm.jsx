import { useEffect, useRef, useState } from "react";

const TURNSTILE_SITE_KEY = import.meta.env.VITE_FIXOKU_CONTACT_TURNSTILE_SITE_KEY || "";
const TURNSTILE_ACTION = "test_result";
const WHATSAPP_NUMBER = "905334789253";
const PHONE_HREF = "tel:+905334789253";
const TOKEN_WAIT_MS = 8000;

function normalizeTurkishMobile(raw) {
  let digits = String(raw || "").replace(/\D/gu, "");
  if (digits.startsWith("90") && digits.length === 12) digits = `0${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith("5")) digits = `0${digits}`;
  return /^05\d{9}$/u.test(digits) ? digits : "";
}

function validate(formData) {
  const errors = {};
  if (String(formData.parentName || "").trim().length < 2) errors.parentName = "Lütfen adınızı ve soyadınızı yazın.";
  if (!normalizeTurkishMobile(formData.phone)) errors.phone = "Lütfen geçerli bir cep telefonu yazın (05XX XXX XX XX).";
  return errors;
}

function useTurnstile(hostRef) {
  const tokenRef = useRef("");
  const widgetRef = useRef(null);
  const setToken = (value) => { tokenRef.current = value; };

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !hostRef.current) return undefined;
    let cancelled = false;
    const render = () => {
      if (cancelled || !window.turnstile || !hostRef.current || widgetRef.current !== null) return;
      widgetRef.current = window.turnstile.render(hostRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        action: TURNSTILE_ACTION,
        appearance: "interaction-only",
        callback: (value) => setToken(value),
        "expired-callback": () => setToken(""),
        "error-callback": () => setToken(""),
      });
    };
    if (window.turnstile) {
      render();
    } else {
      let script = document.querySelector("script[data-fixoku-turnstile]");
      if (!script) {
        script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.setAttribute("data-fixoku-turnstile", "1");
        document.head.appendChild(script);
      }
      script.addEventListener("load", render);
    }
    return () => {
      cancelled = true;
      if (widgetRef.current !== null && window.turnstile) {
        try { window.turnstile.remove(widgetRef.current); } catch { /* Bileşen zaten kaldırıldı. */ }
      }
      widgetRef.current = null;
    };
  }, [hostRef]);

  const reset = () => {
    tokenRef.current = "";
    if (widgetRef.current !== null && window.turnstile) {
      try { window.turnstile.reset(widgetRef.current); } catch { /* Etkin bileşen yok. */ }
    }
  };

  // The widget may still be verifying when a button is pressed: wait briefly for its token.
  const waitForToken = async () => {
    const deadline = Date.now() + TOKEN_WAIT_MS;
    while (!tokenRef.current && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return tokenRef.current;
  };

  return { waitForToken, reset };
}

/**
 * Test sonuç ekranındaki veli formu. Üç düğmenin üçü de, form doluysa sonucu info@fixoku.com
 * adresine e-postayla gönderir; e-posta bir kez gittiyse diğer düğmeler yeniden göndermez.
 * - "Sonucu Uzmana Gönder": e-posta + WhatsApp sohbetini açar.
 * - "WhatsApp ile Bilgi Al": WhatsApp sohbetini açar + e-posta.
 * - "Telefonla Bilgi Al": numarayı gösterir (telefonda aramayı başlatır) + e-posta.
 */
export default function TestResultLeadForm({ testType, formData, setFormData, result, whatsappMessage, classes, onSent }) {
  const captchaHost = useRef(null);
  const { waitForToken, reset } = useTurnstile(captchaHost);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState({ kind: "idle", message: "" });
  const [showPhone, setShowPhone] = useState(false);
  const [websiteTrap, setWebsiteTrap] = useState("");
  const sentRef = useRef(false);
  const inFlightRef = useRef(null);

  const update = (field) => (event) => {
    setFormData({ ...formData, [field]: event.target.value });
    if (errors[field]) setErrors({ ...errors, [field]: undefined });
  };

  const deliver = async () => {
    setStatus({ kind: "sending", message: "Gönderiliyor…" });
    try {
      const captchaToken = await waitForToken();
      if (!captchaToken) throw new Error("CAPTCHA_PENDING");
      const response = await fetch("/api/public/test-result", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          testType,
          parentName: formData.parentName,
          phone: formData.phone,
          studentClass: formData.studentClass,
          city: formData.city,
          result,
          website: websiteTrap,
          captchaToken,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "SEND_FAILED");
      sentRef.current = true;
      setStatus({ kind: "success", message: "Teşekkürler! Test sonucunuz uzman eğitmenimize iletildi. En kısa sürede sizinle iletişime geçeceğiz." });
      onSent?.();
      return true;
    } catch {
      reset();
      setStatus({ kind: "error", message: "Sonuç e-postayla iletilemedi. WhatsApp veya telefonla bize ulaşabilirsiniz." });
      return false;
    }
  };

  // Sends the result e-mail at most once, whichever button triggers it.
  const send = ({ showErrors = false } = {}) => {
    if (sentRef.current) return Promise.resolve(true);
    if (inFlightRef.current) return inFlightRef.current;
    const nextErrors = validate(formData);
    if (Object.keys(nextErrors).length) {
      if (showErrors) setErrors(nextErrors);
      return Promise.resolve(false);
    }
    inFlightRef.current = deliver().finally(() => { inFlightRef.current = null; });
    return inFlightRef.current;
  };

  const openWhatsapp = () => {
    // Opened synchronously inside the click so pop-up blockers allow it.
    const opened = window.open(whatsappHref, "_blank", "noopener,noreferrer");
    if (!opened) window.location.href = whatsappHref;
  };

  const handleExpertClick = () => {
    const nextErrors = validate(formData);
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }
    openWhatsapp();
    send({ showErrors: true });
  };

  const handlePhoneClick = () => {
    setShowPhone(true);
    send();
    if (window.matchMedia?.("(pointer: coarse)").matches) window.location.href = PHONE_HREF;
  };

  const whatsappHref = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(whatsappMessage)}`;
  const sent = status.kind === "success";

  return (
    <div className="test-lead">
      <style>{leadStyles}</style>
      <div className={classes.form}>
        <label className="test-lead-field">
          <span className="test-lead-sr">Veli adı soyadı</span>
          <input
            placeholder="Veli adı soyadı *"
            autoComplete="name"
            value={formData.parentName}
            onChange={update("parentName")}
            aria-invalid={errors.parentName ? "true" : undefined}
            disabled={sent}
          />
          {errors.parentName && <small className="test-lead-error">{errors.parentName}</small>}
        </label>
        <label className="test-lead-field">
          <span className="test-lead-sr">Cep telefonu</span>
          <input
            placeholder="Cep telefonu *"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={formData.phone}
            onChange={update("phone")}
            aria-invalid={errors.phone ? "true" : undefined}
            disabled={sent}
          />
          {errors.phone && <small className="test-lead-error">{errors.phone}</small>}
        </label>
        <label className="test-lead-field">
          <span className="test-lead-sr">Öğrencinin sınıfı</span>
          <input placeholder="Öğrencinin sınıfı" value={formData.studentClass} onChange={update("studentClass")} disabled={sent} />
        </label>
        <label className="test-lead-field">
          <span className="test-lead-sr">Şehir</span>
          <input placeholder="Şehir" autoComplete="address-level2" value={formData.city} onChange={update("city")} disabled={sent} />
        </label>
        <input
          className="test-lead-trap"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={websiteTrap}
          onChange={(event) => setWebsiteTrap(event.target.value)}
        />
      </div>
      <div ref={captchaHost} className="test-lead-captcha" aria-label="Güvenlik doğrulaması" />
      {!sent && (
        <button type="button" className="test-lead-submit" onClick={handleExpertClick}>
          Sonucu Uzmana Gönder
        </button>
      )}
      {status.message && status.kind !== "sending" && (
        <p className={`test-lead-status ${status.kind}`} role="status">{status.message}</p>
      )}
      <div className={classes.actions}>
        <a
          className={classes.whatsapp}
          href={whatsappHref}
          target="_blank"
          rel="noreferrer"
          onClick={() => { send(); }}
        >
          WhatsApp ile Bilgi Al
        </a>
        {showPhone ? (
          <a className={classes.phoneNumber} href={PHONE_HREF}>0 533 478 92 53</a>
        ) : (
          <button type="button" className={classes.call} onClick={handlePhoneClick}>
            Telefonla Bilgi Al
          </button>
        )}
      </div>
    </div>
  );
}

const leadStyles = `
.test-lead-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.test-lead-field input { width: 100%; box-sizing: border-box; }
.test-lead-field input[aria-invalid="true"] { border-color: #e0322f !important; }
.test-lead-error { color: #c62828; font-size: 12.5px; font-weight: 700; line-height: 1.3; text-align: left; }
.test-lead-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.test-lead-trap { position: absolute; left: -9999px; width: 1px; height: 1px; opacity: 0; }
.test-lead-captcha:empty { display: none; }
.test-lead-captcha { display: flex; justify-content: center; margin: 10px 0 0; }
.test-lead-submit {
  display: block; width: 100%; margin: 12px 0 0; padding: 14px 18px; border: 0; border-radius: 14px;
  background: linear-gradient(135deg, #5b1782, #7a2aa8); color: #fff; font-size: 16px; font-weight: 800;
  cursor: pointer; box-shadow: 0 10px 22px rgba(91, 23, 130, 0.25);
}
.test-lead-submit:disabled { opacity: 0.7; cursor: wait; }
.test-lead-status { margin: 10px 0 0; padding: 10px 12px; border-radius: 12px; font-size: 14px; font-weight: 700; line-height: 1.4; }
.test-lead-status.success { background: #e7f8ef; color: #0f7a45; }
.test-lead-status.error { background: #fdecec; color: #b3261e; }
a.reading-phone-number, a.attention-phone-number { text-decoration: none; }
`;
