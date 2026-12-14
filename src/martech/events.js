import { consentCategories, hasConsent, readConsent } from "./consent.js";

export const CANONICAL_EVENTS = [
  "page_view", "view_item_list", "select_item", "view_item", "add_to_cart", "remove_from_cart", "view_cart",
  "begin_checkout", "add_shipping_info", "add_payment_info", "purchase", "refund", "sign_up", "login", "generate_lead",
  "form_start", "form_step", "form_submit", "form_submit_success", "form_success", "form_error",
  "phone_click", "whatsapp_click", "email_click", "click_phone", "click_whatsapp", "click_email",
  "click_directions", "click_social", "trainer_application_start", "trainer_application_submit", "institution_application_start",
  "institution_application_submit", "student_package_interest", "start_test", "complete_test",
  "attention_test_start", "attention_test_complete", "attention_test_result_view",
  "reading_test_start", "reading_test_complete", "reading_test_result_view",
  "digital_content_interest", "account_verified", "ai_referral",
];

const EVENT_ALIASES = Object.freeze({
  click_phone: "phone_click",
  click_whatsapp: "whatsapp_click",
  click_email: "email_click",
  form_success: "form_submit_success",
});

const EVENT_CATEGORY = {
  page_view: "analytics", view_item_list: "analytics", select_item: "analytics", view_item: "analytics", add_to_cart: "analytics",
  remove_from_cart: "analytics", view_cart: "analytics", begin_checkout: "analytics", add_shipping_info: "analytics",
  add_payment_info: "analytics", purchase: "analytics", refund: "analytics", sign_up: "analytics", login: "analytics",
  generate_lead: "analytics", form_start: "analytics", form_step: "analytics", form_submit: "analytics", form_submit_success: "analytics", form_success: "analytics",
  form_error: "analytics", phone_click: "analytics", whatsapp_click: "analytics", email_click: "analytics", click_phone: "analytics", click_whatsapp: "analytics", click_email: "analytics", click_directions: "analytics",
  click_social: "analytics", trainer_application_start: "analytics", trainer_application_submit: "analytics", institution_application_start: "analytics",
  institution_application_submit: "analytics", student_package_interest: "analytics", start_test: "analytics", complete_test: "analytics",
  attention_test_start: "analytics", attention_test_complete: "analytics", attention_test_result_view: "analytics",
  reading_test_start: "analytics", reading_test_complete: "analytics", reading_test_result_view: "analytics",
  digital_content_interest: "analytics", account_verified: "analytics", ai_referral: "analytics",
};

const ATTRIBUTION_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid", "gbraid", "wbraid", "fbclid", "ttclid"];
const ATTRIBUTION_STORAGE_KEY = "fixoku_attribution";
// Keep personally identifying or education/guardian details out of all marketing
// envelopes.  The guardian relationship field is sensitive even when callers use
// the explicit `guardianRelationship` camel case key, so cover both that form and
// a standalone `guardian` key as well.
const SENSITIVE_KEYS = /^(message|note|free.?text|teacher.?notes?|dob|birth|school|grade|class|student.?class|city|district|iban|address|(?:parent|student|child|full).?name|guardian(?:.?relationship)?|phone|email)$/i;

export function createAnonymousId() {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
}

function normalizeEventName(event) { return EVENT_ALIASES[event] || event; }

// Set by aiReferral.js when the session started from an AI assistant; every
// later event carries it so AI-originated conversions can be segmented.
function sessionAiPlatform(target) {
  try { return JSON.parse(target?.sessionStorage?.getItem("fixoku_ai_referral") || "null")?.ai_platform || ""; } catch { return ""; }
}

export function captureAttribution({ location = globalThis.location, storage, consent } = {}) {
  const receipt = consent || readConsent();
  if (!hasConsent("analytics", receipt)) return {};
  const params = new URLSearchParams(location?.search || "");
  const values = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = params.get(key);
    if (value && value.length <= 200) values[key] = value;
  }
  if (!Object.keys(values).length) {
    try { return JSON.parse(storage?.getItem(ATTRIBUTION_STORAGE_KEY) || "null") || {}; } catch { return {}; }
  }
  try { storage?.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(values)); } catch { /* blocked storage */ }
  return values;
}

export function getAttribution({ location, storage, consent } = {}) {
  return captureAttribution({ location, storage, consent });
}

function pageContext(target = globalThis) {
  const location = target?.location;
  const documentRef = target?.document;
  return {
    page_location: typeof location?.href === "string" ? location.href : undefined,
    page_path: typeof location?.pathname === "string" ? location.pathname : "/",
    page_title: typeof documentRef?.title === "string" ? documentRef.title : "",
  };
}

function sanitizeProperties(properties = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(properties || {})) {
    if (SENSITIVE_KEYS.test(key)) continue;
    if (value == null || typeof value === "function" || typeof value === "symbol") continue;
    if (typeof value === "string" && value.length > 200) continue;
    if (Array.isArray(value)) {
      clean[key] = value.slice(0, 50).map((item) => (item && typeof item === "object" ? sanitizeProperties(item) : item));
    } else if (value && typeof value === "object") clean[key] = sanitizeProperties(value);
    else clean[key] = value;
  }
  return clean;
}

export function createEvent(event, properties = {}, { target = globalThis, source = "web", consent, includeAttribution = true } = {}) {
  if (!CANONICAL_EVENTS.includes(event)) return null;
  const canonicalEvent = normalizeEventName(event);
  const receipt = consent || readConsent();
  const categories = consentCategories(receipt);
  const clean = sanitizeProperties(properties);
  const context = pageContext(target);
  const envelope = {
    ...clean,
    event: canonicalEvent,
    ...(canonicalEvent !== event ? { legacy_event_name: event } : {}),
    event_id: typeof clean.event_id === "string" ? clean.event_id : createAnonymousId(),
    event_time: new Date().toISOString(),
    event_timestamp: undefined,
    ...context,
    source,
    source_page: context.page_path,
    consent_state: { ...categories },
    ...(categories.analytics && sessionAiPlatform(target) ? { ai_platform: sessionAiPlatform(target) } : {}),
    ...(includeAttribution && categories.analytics ? { attribution: getAttribution({ location: target?.location, storage: target?.localStorage, consent: receipt }) } : {}),
  };
  envelope.event_timestamp = envelope.event_time;
  if (envelope.items && Array.isArray(envelope.items)) envelope.items = envelope.items.map((item) => sanitizeProperties(item));
  return envelope;
}

export function pushEvent(event, properties = {}, options = {}) {
  const target = options.target || globalThis;
  const receipt = options.consent || readConsent();
  const canonicalEvent = normalizeEventName(event);
  const category = EVENT_CATEGORY[canonicalEvent] || EVENT_CATEGORY[event] || "analytics";
  // Google Consent Mode (gelişmiş): olay izin olmadan da dataLayer'a gider. Google
  // etiketleri izin "denied" iken çerez yazmadan, kimliksiz ping gönderir; atıf
  // bilgisi (UTM vb.) createEvent içinde yalnızca analitik izniyle eklenir. Meta'ya
  // iletim ise reklam izni olmadan hiç yapılmaz.
  const consented = hasConsent(category, receipt);
  if (!CANONICAL_EVENTS.includes(event)) return { pushed: false, reason: "unsupported_event", event: null };
  if (options.onceKey) {
    const keys = target.__fixokuEventKeys instanceof Set ? target.__fixokuEventKeys : new Set();
    if (keys.has(options.onceKey)) return { pushed: false, reason: "deduplicated", event: null };
    keys.add(options.onceKey);
    target.__fixokuEventKeys = keys;
  }
  const envelope = createEvent(event, properties, { ...options, target, consent: receipt });
  if (!envelope) return { pushed: false, reason: "unsupported_event", event: null };
  target.dataLayer = Array.isArray(target.dataLayer) ? target.dataLayer : [];
  target.dataLayer.push(envelope);
  // Meta Pixel (metaPixel.js) installs this forwarder only after advertising consent.
  if (hasConsent("advertising", receipt) && typeof target.__fixokuMetaForward === "function") {
    try { target.__fixokuMetaForward(envelope); } catch { /* the pixel must never break the page */ }
  }
  return { pushed: true, reason: consented ? "ok" : "consent_mode_cookieless", event: envelope };
}

export function installCanonicalTracking(target = globalThis) {
  const documentRef = target?.document;
  if (!documentRef?.addEventListener || target.__fixokuCanonicalTrackingInstalled) return false;
  const onClick = (event) => {
    const anchor = event.target?.closest?.("a[href]");
    if (!anchor) return;
    const href = anchor.getAttribute("href") || "";
    const placement = anchor.dataset.analyticsPlacement || "unknown";
    let name = null;
    if (/^tel:/i.test(href)) name = "phone_click";
    else if (href.toLowerCase().startsWith("whatsapp:") || /(?:wa\.me|api\.whatsapp\.com)/i.test(href)) name = "whatsapp_click";
    else if (/^mailto:/i.test(href)) name = "email_click";
    else if (anchor.dataset.analyticsEvent) name = anchor.dataset.analyticsEvent;
    if (!name) return;
    const digits = name === "phone_click" ? href.replace(/\D/g, "").replace(/^90/, "").replace(/^0/, "") : "";
    const phoneType = digits ? (digits.startsWith("5") ? "mobile" : "landline") : undefined;
    pushEvent(name, { placement, cta_id: anchor.dataset.ctaId || anchor.id || undefined, phone_type: phoneType }, { target });
  };
  const onSubmit = (event) => {
    const form = event.target;
    if (!(form instanceof target.HTMLFormElement)) return;
    pushEvent("form_submit", { form_id: form.dataset.formId || form.id || "unknown" }, { target });
  };
  documentRef.addEventListener("click", onClick, { passive: true });
  documentRef.addEventListener("submit", onSubmit);
  target.__fixokuCanonicalTrackingInstalled = true;
  return true;
}

if (typeof window !== "undefined") installCanonicalTracking(window);
