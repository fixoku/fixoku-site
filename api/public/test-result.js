/* Fixoku Akademi: ücretsiz test sonucu ve veli bilgisini info@ adresine e-postayla iletir.
   Veritabanına hiçbir şey yazmaz. İletişim formuyla aynı SMTP ve Turnstile ayarlarını kullanır. */
import nodemailer from "nodemailer";
import { getSmtpConfig } from "../../src/server/domain/email-outbox.js";
import { cleanPreviewGateResponse } from "../../src/server/auth/preview-contract.js";

const RECIPIENT = "info@fixoku.com";
const TURNSTILE_ACTION = "test_result";
const TEST_LABELS = { reading: "Ücretsiz Okuma ve Anlama Testi", attention: "Ücretsiz Dikkat Testi" };

const json = (res, code, data) => res.status(code).setHeader("Cache-Control", "no-store").json(data);
const clean = (value, max) => (typeof value === "string" ? value.trim().slice(0, max + 1) : "");
const safeText = (value) => Array.from(String(value)).filter((char) => {
  const code = char.codePointAt(0);
  return !((code >= 0 && code <= 31) || code === 127);
}).join("");
const percent = (value) => (Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value) : null);

export function normalizePhone(raw) {
  let digits = String(raw || "").replace(/\D/gu, "");
  if (digits.startsWith("90") && digits.length === 12) digits = `0${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith("5")) digits = `0${digits}`;
  return /^05\d{9}$/u.test(digits) ? digits : "";
}

export function validateTestResultBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "INVALID_BODY" };
  if (clean(body.website, 300)) return { error: "REQUEST_REJECTED" };
  const testType = clean(body.testType, 20);
  const parentName = safeText(clean(body.parentName, 100));
  const phone = normalizePhone(clean(body.phone, 30));
  const studentClass = safeText(clean(body.studentClass, 60));
  const city = safeText(clean(body.city, 60));
  if (!TEST_LABELS[testType] || parentName.length < 2 || parentName.length > 100 || !phone
    || studentClass.length > 60 || city.length > 60) {
    return { error: "VALIDATION_FAILED" };
  }
  const result = body.result && typeof body.result === "object" && !Array.isArray(body.result) ? body.result : {};
  const level = safeText(clean(result.level, 80));
  const lines = [];
  if (testType === "reading") {
    const speed = Number(result.speed);
    const comprehension = percent(Number(result.comprehension));
    const correct = Number(result.correct);
    const total = Number(result.total);
    if (!Number.isFinite(speed) || speed < 0 || speed > 5000 || comprehension === null
      || !Number.isInteger(correct) || !Number.isInteger(total) || total < 1 || total > 20 || correct < 0 || correct > total) {
      return { error: "VALIDATION_FAILED" };
    }
    lines.push(`Okuma hızı: ${Math.round(speed)} kelime/dakika`, `Anlama: %${comprehension}`, `Doğru cevap: ${correct}/${total}`);
  } else {
    const average = percent(Number(result.average));
    const items = Array.isArray(result.items) ? result.items.slice(0, 8) : [];
    if (average === null || items.length < 1) return { error: "VALIDATION_FAILED" };
    lines.push(`Genel ortalama: %${average}`);
    for (const item of items) {
      const title = safeText(clean(item?.title, 60)).replace(/\s+/gu, " ");
      const value = percent(Number(item?.percent));
      if (!title || value === null) return { error: "VALIDATION_FAILED" };
      lines.push(`${title}: %${value}`);
    }
  }
  return { value: { testType, parentName, phone, studentClass, city, level, lines } };
}

export function buildTestResultMail({ testType, parentName, phone, studentClass, city, level, lines }) {
  const formattedPhone = phone.replace(/^(\d{4})(\d{3})(\d{2})(\d{2})$/u, "$1 $2 $3 $4");
  return {
    subject: `[Fixoku Akademi Test] ${TEST_LABELS[testType]}: ${parentName}`,
    text: [
      `${TEST_LABELS[testType]} sonucu ve veli bilgisi:`, "",
      `Veli adı soyadı: ${parentName}`,
      `Telefon: ${formattedPhone}`,
      `WhatsApp: https://wa.me/9${phone}`,
      `Öğrencinin sınıfı: ${studentClass || "Belirtilmedi"}`,
      `Şehir: ${city || "Belirtilmedi"}`,
      `Seviye: ${level || "Belirtilmedi"}`, "",
      "Sonuçlar:", ...lines, "",
      "Not: Veli bu bilgileri test sonuç ekranında yazdı. WhatsApp mesajı göndermemiş olabilir; lütfen geri dönüş yapın.",
    ].join("\n"),
  };
}

export default async function handler(req, res) {
  if (!cleanPreviewGateResponse(res)) return;
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return json(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });
  }
  if (process.env.FIXOKU_CONTACT_MAIL_ENABLED !== "1") {
    return json(res, 503, { ok: false, error: "MAIL_NOT_CONFIGURED" });
  }
  const host = String(req.headers.host || "");
  const origin = String(req.headers.origin || "");
  const allowedOrigin = String(process.env.FIXOKU_CONTACT_ALLOWED_ORIGIN || "").replace(/\/$/u, "");
  let originValid = false;
  try {
    const parsed = new URL(origin);
    originValid = allowedOrigin ? origin === allowedOrigin : (parsed.host === host && parsed.protocol === "https:");
  } catch { /* Kabul edilebilir Origin olmadan istek reddedilir. */ }
  if (!originValid || !/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(String(req.headers["content-type"] || ""))) {
    return json(res, 403, { ok: false, error: "REQUEST_REJECTED" });
  }
  const declaredLength = Number(req.headers["content-length"] || 0);
  if (!Number.isFinite(declaredLength) || declaredLength > 8000) {
    return json(res, 413, { ok: false, error: "PAYLOAD_TOO_LARGE" });
  }
  const checked = validateTestResultBody(req.body);
  if (checked.error) return json(res, 400, { ok: false, error: checked.error });

  const secret = process.env.FIXOKU_CONTACT_TURNSTILE_SECRET;
  const token = clean(req.body.captchaToken, 2048);
  if (!secret || !token || token.length < 10) {
    return json(res, 400, { ok: false, error: "CAPTCHA_REQUIRED" });
  }
  try {
    const cf = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(8000),
    });
    const verified = cf.ok ? await cf.json() : {};
    if (verified.success !== true || verified.action !== TURNSTILE_ACTION) {
      return json(res, 400, { ok: false, error: "CAPTCHA_FAILED" });
    }
    const expectedHostname = String(process.env.FIXOKU_CONTACT_TURNSTILE_HOSTNAME || new URL(origin).hostname);
    if (verified.hostname !== expectedHostname) {
      return json(res, 400, { ok: false, error: "CAPTCHA_HOST_MISMATCH" });
    }
  } catch {
    return json(res, 503, { ok: false, error: "CAPTCHA_UNAVAILABLE" });
  }

  const smtp = getSmtpConfig(process.env);
  if (!smtp || smtp.provider !== "SMTP" || !smtp.from || !smtp.transport) {
    return json(res, 503, { ok: false, error: "SMTP_NOT_CONFIGURED" });
  }
  const transport = nodemailer.createTransport({
    ...smtp.transport, logger: false, debug: false,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
  });
  try {
    const mail = buildTestResultMail(checked.value);
    const mailInfo = await transport.sendMail({
      from: smtp.from,
      to: RECIPIENT,
      subject: mail.subject,
      text: mail.text,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    const accepted = Array.isArray(mailInfo?.accepted) && mailInfo.accepted.some((v) => String(v).toLowerCase() === RECIPIENT);
    if (!accepted) return json(res, 502, { ok: false, error: "MAIL_NOT_CONFIRMED" });
    return json(res, 200, { ok: true });
  } catch {
    return json(res, 502, { ok: false, error: "SMTP_OUTCOME_UNKNOWN" });
  } finally {
    try { transport.close(); } catch { /* Kapanış hatası yanıtı etkilemez. */ }
  }
}
