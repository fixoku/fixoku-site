import { normalizeConsent, readConsent } from "./consent.js";

/**
 * Meta Pixel, loaded only after the visitor allows advertising cookies.
 * Canonical Fixoku events (events.js → pushEvent) are forwarded as Meta standard
 * events with the same event_id, so a later Conversions API feed can deduplicate.
 */
export const META_PIXEL_ID = typeof globalThis.__FIXOKU_META_PIXEL_ID__ === "string" ? globalThis.__FIXOKU_META_PIXEL_ID__ : "";
export const META_SCRIPT_ID = "fixoku-meta-pixel";

const META_EVENT_MAP = Object.freeze({
  view_item: "ViewContent",
  student_package_interest: "ViewContent",
  add_to_cart: "AddToCart",
  begin_checkout: "InitiateCheckout",
  add_payment_info: "AddPaymentInfo",
  purchase: "Purchase",
  sign_up: "CompleteRegistration",
  generate_lead: "Lead",
  form_submit_success: "Lead",
  institution_application_submit: "Lead",
  trainer_application_submit: "SubmitApplication",
  phone_click: "Contact",
  whatsapp_click: "Contact",
  email_click: "Contact",
});

export function metaEventFor(envelope) {
  const name = META_EVENT_MAP[envelope?.event];
  if (!name) return null;
  const params = {};
  if (typeof envelope.value === "number" && Number.isFinite(envelope.value)) params.value = envelope.value;
  if (typeof envelope.currency === "string") params.currency = envelope.currency;
  else if (params.value != null) params.currency = "TRY";
  const items = Array.isArray(envelope.items) ? envelope.items : [];
  const ids = items.map((item) => item?.item_id).filter((id) => typeof id === "string" && id);
  if (ids.length) { params.content_ids = ids; params.content_type = "product"; params.num_items = items.length; }
  const names = items.map((item) => item?.item_name).filter((value) => typeof value === "string" && value);
  if (names.length) params.content_name = names.slice(0, 3).join(", ");
  if (name === "Purchase" && params.value == null) return null; // Meta rejects a purchase without a value.
  if (name === "Purchase" && typeof envelope.transaction_id === "string") params.order_id = envelope.transaction_id;
  return { name, params, eventID: typeof envelope.event_id === "string" ? envelope.event_id : undefined };
}

function installStub(browser) {
  if (typeof browser.fbq === "function") return;
  const fbq = function fbq() {
    if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
    else fbq.queue.push(arguments);
  };
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = "2.0";
  fbq.queue = [];
  browser.fbq = fbq;
  if (!browser._fbq) browser._fbq = fbq;
}

function trackPageView(browser) {
  const path = `${browser.location?.pathname || "/"}${browser.location?.search || ""}`;
  if (browser.__fixokuMetaLastPath === path) return;
  browser.__fixokuMetaLastPath = path;
  browser.fbq("track", "PageView");
}

function watchRoutes(browser) {
  if (browser.__fixokuMetaRoutesWatched || !browser.history) return;
  browser.__fixokuMetaRoutesWatched = true;
  const later = () => browser.setTimeout?.(() => { if (browser.__fixokuMetaGranted) trackPageView(browser); }, 0);
  for (const method of ["pushState", "replaceState"]) {
    const original = browser.history[method];
    if (typeof original !== "function") continue;
    browser.history[method] = function patched(...args) {
      const result = original.apply(this, args);
      later();
      return result;
    };
  }
  browser.addEventListener?.("popstate", later);
}

function readCookie(browser, name) {
  try {
    const match = String(browser.document?.cookie || "").split("; ").find((part) => part.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
  } catch { return undefined; }
}

/** Same event, same event_id, sent to our own Conversions API relay (deduplicated by Meta). */
function relayToServer(browser, mapped) {
  if (!mapped.eventID || typeof browser.fetch !== "function") return;
  const payload = JSON.stringify({
    event_name: mapped.name,
    event_id: mapped.eventID,
    event_source_url: browser.location?.href,
    consent: "advertising",
    custom_data: mapped.params,
    fbp: readCookie(browser, "_fbp"),
    fbc: readCookie(browser, "_fbc"),
  });
  browser.fetch("/api/public/meta-event", { method: "POST", headers: { "content-type": "application/json" }, body: payload, keepalive: true }).catch(() => {});
}

export function loadMetaPixel({ target = globalThis, pixelId = META_PIXEL_ID, consent = readConsent()?.categories } = {}) {
  const browser = target;
  if (!pixelId || !browser?.document?.createElement) return false;
  if (normalizeConsent(consent).advertising !== true) {
    revokeMetaPixel(browser);
    return false;
  }
  installStub(browser);
  browser.__fixokuMetaGranted = true;
  browser.__fixokuMetaForward = (envelope) => {
    if (!browser.__fixokuMetaGranted) return;
    const mapped = metaEventFor(envelope);
    if (!mapped) return;
    browser.fbq("track", mapped.name, mapped.params, mapped.eventID ? { eventID: mapped.eventID } : undefined);
    relayToServer(browser, mapped);
  };
  if (browser.__fixokuMetaInitialized) {
    browser.fbq("consent", "grant");
    return false;
  }
  browser.fbq("consent", "grant");
  browser.fbq("init", pixelId);
  trackPageView(browser);
  watchRoutes(browser);
  if (!browser.document.getElementById(META_SCRIPT_ID)) {
    const script = browser.document.createElement("script");
    script.id = META_SCRIPT_ID;
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    (browser.document.head || browser.document.documentElement)?.appendChild(script);
  }
  browser.__fixokuMetaInitialized = true;
  return true;
}

export function revokeMetaPixel(target = globalThis) {
  if (!target) return;
  target.__fixokuMetaGranted = false;
  if (typeof target.fbq === "function" && target.__fixokuMetaInitialized) target.fbq("consent", "revoke");
}
