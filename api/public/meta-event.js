import pg from "../../src/server/db/guarded-pg.js";

/**
 * Meta Conversions API relay. The browser calls this only after the visitor
 * allowed advertising cookies (src/martech/metaPixel.js), with the same
 * event_id the Pixel used, so Meta counts each event once.
 * Off until META_CAPI_ACCESS_TOKEN is set; no names, emails or phones are sent.
 */
const ALLOWED = new Set(["ViewContent", "AddToCart", "InitiateCheckout", "AddPaymentInfo", "Purchase", "CompleteRegistration", "Lead", "SubmitApplication", "Contact"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
};

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 8000) throw Object.assign(new Error("BODY_TOO_LARGE"), { status: 413 }); }
  try { return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error("INVALID_JSON"), { status: 400 }); }
}

const short = (value, max = 200) => (typeof value === "string" && value.length <= max ? value : undefined);

function sameSite(url) {
  try { const host = new URL(url).hostname; return host === "fixoku.com" || host.endsWith(".fixoku.com"); } catch { return false; }
}

/** A purchase is relayed only for a real paid order, with the server's own amount. */
async function paidOrderValue(orderId) {
  if (!UUID.test(orderId || "") || !process.env.DATABASE_URL) return null;
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    // Separate queries: the two order tables may use different status types.
    let row = (await pool.query("select total_minor, currency from orders where id=$1 and status::text in ('PAID','PARTIALLY_REFUNDED')", [orderId])).rows[0];
    if (!row) row = (await pool.query("select total_minor, currency from trainer_package_orders where id=$1 and status::text in ('PAID','PARTIALLY_REFUNDED')", [orderId])).rows[0];
    return row ? { value: Number(row.total_minor) / 100, currency: row.currency || "TRY" } : null;
  } finally { await pool.end(); }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "METHOD_NOT_ALLOWED" });
  const token = process.env.META_CAPI_ACCESS_TOKEN;
  const pixelId = process.env.META_PIXEL_ID || "1248707166807479";
  if (!token) return json(res, 202, { relayed: false, reason: "not_configured" });
  try {
    const input = await readBody(req);
    const eventName = String(input.event_name || "");
    const eventId = short(input.event_id, 120);
    const sourceUrl = short(input.event_source_url, 500);
    if (!ALLOWED.has(eventName) || !eventId || !sourceUrl || !sameSite(sourceUrl)) return json(res, 400, { error: "INVALID_EVENT" });
    if (input.consent !== "advertising") return json(res, 400, { error: "CONSENT_REQUIRED" });

    const custom = {};
    const source = input.custom_data && typeof input.custom_data === "object" ? input.custom_data : {};
    if (Array.isArray(source.content_ids)) custom.content_ids = source.content_ids.map((id) => short(String(id), 80)).filter(Boolean).slice(0, 20);
    if (custom.content_ids?.length) custom.content_type = "product";
    if (short(source.content_name)) custom.content_name = source.content_name;
    if (typeof source.value === "number" && Number.isFinite(source.value) && source.value >= 0 && source.value < 1_000_000) custom.value = source.value;
    if (custom.value != null) custom.currency = /^[A-Z]{3}$/u.test(source.currency || "") ? source.currency : "TRY";

    if (eventName === "Purchase") {
      const paid = await paidOrderValue(short(source.order_id, 64));
      if (!paid) return json(res, 400, { error: "ORDER_NOT_PAID" });
      Object.assign(custom, paid, { order_id: source.order_id });
    }

    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const userData = {
      client_ip_address: forwarded || req.socket?.remoteAddress || undefined,
      client_user_agent: short(String(req.headers["user-agent"] || ""), 500),
      fbp: short(input.fbp, 120),
      fbc: short(input.fbc, 300),
    };
    const event = {
      event_name: eventName,
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      event_source_url: sourceUrl,
      action_source: "website",
      user_data: Object.fromEntries(Object.entries(userData).filter(([, value]) => value)),
      custom_data: custom,
    };
    const version = process.env.META_GRAPH_VERSION || "v23.0";
    const body = { data: [event] };
    if (process.env.META_CAPI_TEST_EVENT_CODE) body.test_event_code = process.env.META_CAPI_TEST_EVENT_CODE;
    const response = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      console.error("[meta-capi] relay failed", response.status, detail?.error?.message || "");
      return json(res, 502, { relayed: false });
    }
    return json(res, 200, { relayed: true });
  } catch (error) {
    return json(res, error.status || 500, { error: error.status ? error.message : "RELAY_FAILED" });
  }
}
