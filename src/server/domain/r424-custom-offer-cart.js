// R424: timed custom offers that a student buys through the normal cart.
// An offer is cart-ready when it holds exactly one STUDENT_COMMERCE package
// line (quantity 1). The cart keeps the canonical package and only replaces
// its sale price with the Owner-approved special price while the offer is
// still SENT and inside its validity window.
import { listBeneficiaries } from "./commerce.js";
import { queueEmailOutbox } from "./panel-notifications.js";

export const R424_OFFER_VALIDITY_HOURS = Object.freeze([12, 24, 36, 72]);
// Hours-before-expiry at which a reminder is due, per validity choice.
export const R424_OFFER_REMINDER_SCHEDULE = Object.freeze({
  12: Object.freeze([6, 2]),
  24: Object.freeze([12, 6, 2]),
  36: Object.freeze([24, 12, 6, 2]),
  72: Object.freeze([48, 24, 12, 6, 2]),
});
export const R424_OFFER_PANEL_PATH = "/panel/ogrenci/paketler#ozel-teklifler";

/** Owner bullet list for an offer card: one entry per line, at most 20 short lines. */
export function normalizeOfferFeatures(value) {
  const raw = Array.isArray(value) ? value : String(value ?? "").split(/\r?\n/u);
  return raw.map((item) => String(item ?? "").replace(/^[\s•\-*✓]+/u, "").trim().slice(0, 200)).filter(Boolean).slice(0, 20);
}

export async function offerFeaturesColumnReady(client) {
  return (await client.query("select exists(select 1 from information_schema.columns where table_schema='public' and table_name='r6_custom_offers' and column_name='features_json') as ok")).rows[0]?.ok === true;
}

const jsonList = (value) => {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  try { const parsed = JSON.parse(value || "[]"); return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []; } catch { return []; }
};


const fail = (code, status = 409) => { throw Object.assign(new Error(code), { code, status }); };

export function normalizeOfferValidityHours(value) {
  const hours = Number(value);
  if (!R424_OFFER_VALIDITY_HOURS.includes(hours)) fail("OFFER_VALIDITY_HOURS_INVALID", 400);
  return hours;
}

/** Reminder hours that are due now, smallest last; [] when none is due. */
export function dueReminderHours(validityHours, expiresAt, now = new Date()) {
  const schedule = R424_OFFER_REMINDER_SCHEDULE[Number(validityHours)] || [];
  const remainingHours = (new Date(expiresAt).getTime() - new Date(now).getTime()) / 3_600_000;
  if (!(remainingHours > 0)) return [];
  return schedule.filter((hours) => remainingHours <= hours);
}

export async function r424OfferSchemaReady(client) {
  const row = (await client.query(`select
      exists(select 1 from information_schema.columns where table_schema='public' and table_name='r6_custom_offers' and column_name='validity_hours') as validity,
      exists(select 1 from information_schema.columns where table_schema='public' and table_name='student_cart_items' and column_name='custom_offer_id') as cart,
      to_regclass('public.r6_custom_offer_reminders') is not null as reminders`)).rows[0] || {};
  return row.validity === true && row.cart === true && row.reminders === true;
}

export function formatTry(minor) {
  return `${(Number(minor || 0) / 100).toLocaleString("tr-TR", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ₺`;
}

export function formatIstanbul(value) {
  return new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

const OFFER_SQL = `select o.id,o.title,o.status,o.customer_user_id,o.customer_email,o.currency,o.expires_at,o.sent_at,o.accepted_at,o.accepted_order_id,o.validity_hours,
    o.list_gross_minor,o.special_gross_minor,o.discount_minor,o.discount_percent_bps,
    (select count(*)::int from r6_custom_offer_lines x where x.offer_id=o.id) as line_count,
    l.id as line_id,l.package_version_id,l.quantity,l.list_gross_minor as line_list_minor,l.special_gross_minor as line_special_minor,
    pv.title as package_title,pv.short_description as package_subtitle,pv.features_json as package_features,to_jsonb(o)->'features_json' as offer_features,p.education_stage as package_stage,p.eligible_grades_json as eligible_grades,
    (p.catalog_scope='STUDENT_COMMERCE' and p.audience='STUDENT') as student_commerce,
    ord.status as order_status
  from r6_custom_offers o
  left join lateral (select * from r6_custom_offer_lines x where x.offer_id=o.id and x.line_kind='PACKAGE' order by x.line_order,x.id limit 1) l on true
  left join package_versions pv on pv.id=l.package_version_id
  left join packages p on p.id=pv.package_id
  left join orders ord on ord.id=o.accepted_order_id`;

function ownsOffer(row, principal) {
  const email = String(principal.user?.email || "").trim().toLowerCase();
  if (row.customer_user_id) return String(row.customer_user_id) === String(principal.user.id);
  return Boolean(email) && String(row.customer_email || "").trim().toLowerCase() === email;
}

// Orders that still hold (or used) the offer; failed or cancelled ones free it again.
export const R424_OFFER_HOLDING_ORDER_STATUSES = Object.freeze(["PENDING_PAYMENT", "PAYMENT_REVIEW", "PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);
const HOLDING_SQL = "('PENDING_PAYMENT','PAYMENT_REVIEW','PAID','PARTIALLY_REFUNDED','REFUNDED')";
const orderOpen = (row) => Boolean(row.accepted_order_id) && R424_OFFER_HOLDING_ORDER_STATUSES.includes(String(row.order_status || ""));

function cartIssue(row, now = new Date()) {
  if (row.status !== "SENT") return row.status === "ACCEPTED" ? "OFFER_ALREADY_ACCEPTED" : "OFFER_NOT_ACTIVE";
  if (row.expires_at && new Date(row.expires_at).getTime() <= new Date(now).getTime()) return "OFFER_EXPIRED";
  if (orderOpen(row)) return "OFFER_ALREADY_ORDERED";
  if (Number(row.line_count) !== 1 || !row.line_id || Number(row.quantity) !== 1 || row.student_commerce !== true) return "OFFER_NOT_CART_READY";
  return null;
}

/** The offer row when the principal may put it in the cart now; otherwise throws. */
export async function readCartableOffer(client, principal, offerId) {
  const row = (await client.query(`${OFFER_SQL} where o.id=$1`, [offerId])).rows[0];
  if (!row || !ownsOffer(row, principal)) fail("OFFER_NOT_FOUND", 404);
  const issue = cartIssue(row);
  if (issue) fail(issue, 409);
  return row;
}

/** Account-level segment for the offer's package: the student's own grade when it fits. */
export async function offerCartSegment(client, principal, row) {
  const stage = row.package_stage;
  if (stage === "ADULT") return { catalogEducationStage: "ADULT", catalogGrade: null };
  const grades = (Array.isArray(row.eligible_grades) ? row.eligible_grades : (() => { try { return JSON.parse(row.eligible_grades || "[]"); } catch { return []; } })()).map(Number);
  const beneficiaries = await listBeneficiaries(client, principal).catch(() => []);
  const own = beneficiaries.find((item) => item.educationStage === stage && grades.includes(Number(item.grade)));
  const grade = own ? Number(own.grade) : grades[0];
  if (!Number.isInteger(grade)) fail("OFFER_PACKAGE_SEGMENT_UNAVAILABLE", 409);
  return { catalogEducationStage: stage, catalogGrade: String(grade) };
}

/** Replace a cart item's price with the offer price, or return null when the offer no longer applies. */
export async function applyOfferToCartItem(client, principal, item, customOfferId) {
  const row = (await client.query(`${OFFER_SQL} where o.id=$1`, [customOfferId])).rows[0];
  if (!row || !ownsOffer(row, principal) || cartIssue(row)) return null;
  if (String(row.package_version_id) !== String(item.packageVersionId)) return null;
  const special = Number(row.line_special_minor);
  if (!Number.isSafeInteger(special) || special < 0 || special > Number(item.priceMinor)) return null;
  return { ...item, listPriceMinor: Number(item.priceMinor), priceMinor: special, customOfferId: row.id, customOfferTitle: row.title, customOfferExpiresAt: row.expires_at };
}

/** Offers listed in the student panel: active ones and ones already bought or awaiting payment. */
export async function listStudentOffers(client, principal) {
  const email = String(principal.user?.email || "").trim().toLowerCase();
  const rows = (await client.query(`${OFFER_SQL}
    where (o.customer_user_id=$1 or (o.customer_user_id is null and lower(o.customer_email)=$2))
      and (o.status='ACCEPTED' or (o.status='SENT' and (o.expires_at is null or o.expires_at>now()) ) or (o.status='SENT' and ord.status::text in ${HOLDING_SQL}))
    order by o.sent_at desc nulls last,o.created_at desc limit 50`, [principal.user.id, email])).rows;
  const schemaReady = await r424OfferSchemaReady(client);
  const inCart = schemaReady ? new Set((await client.query("select custom_offer_id from student_cart_items where buyer_user_id=$1 and custom_offer_id is not null", [principal.user.id])).rows.map((r) => String(r.custom_offer_id))) : new Set();
  return rows.map((row) => {
    const issue = cartIssue(row);
    const purchased = row.status === "ACCEPTED" || ["PAID", "PARTIALLY_REFUNDED"].includes(row.order_status);
    return {
      id: row.id,
      title: row.title,
      status: purchased ? "PURCHASED" : orderOpen(row) ? "ORDERED" : row.status,
      packageVersionId: row.package_version_id,
      packageTitle: row.package_title,
      packageSubtitle: row.package_subtitle,
      features: jsonList(row.offer_features),
      packageFeatures: jsonList(row.package_features),
      listPriceMinor: Number(row.line_list_minor ?? row.list_gross_minor),
      specialPriceMinor: Number(row.line_special_minor ?? row.special_gross_minor),
      discountPercentBps: Number(row.discount_percent_bps || 0),
      currency: row.currency,
      expiresAt: row.expires_at,
      validityHours: row.validity_hours == null ? null : Number(row.validity_hours),
      cartReady: schemaReady && !issue,
      inCart: inCart.has(String(row.id)),
    };
  });
}

/** Ready/reminder email for one offer. Returns true when an outbox row was queued. */
export async function queueOfferMail(client, row, { kind, hoursLeft = null, dedupeKey }) {
  if (!row.customer_user_id || !row.customer_email) return false;
  const recipient = (await client.query("select display_name from platform_users where id=$1", [row.customer_user_id])).rows[0];
  const until = row.expires_at ? formatIstanbul(row.expires_at) : null;
  const dueDate = kind === "ready"
    ? (row.validity_hours ? `${row.validity_hours} saat${until ? ` · ${until}'a kadar` : ""}` : until ? `${until}'a kadar` : "Süresiz")
    : `Yaklaşık ${Math.max(1, Math.round(hoursLeft || 0))} saat${until ? ` · ${until}'a kadar` : ""}`;
  const packageName = row.package_title || row.title;
  const amount = formatTry(row.line_special_minor ?? row.special_gross_minor);
  return queueEmailOutbox(client, {
    recipientUserId: row.customer_user_id,
    eventType: kind === "ready" ? "R6_CUSTOM_OFFER_SENT" : "R6_CUSTOM_OFFER_REMINDER",
    recipientEmail: row.customer_email,
    subject: kind === "ready" ? "Size özel paket teklifiniz hazır" : "Size özel teklifinizin süresi doluyor",
    body: `${packageName} · ${amount} · ${dueDate}`,
    metadata: {
      recipientName: recipient?.display_name || undefined,
      path: R424_OFFER_PANEL_PATH,
      actionUrl: R424_OFFER_PANEL_PATH,
      reference: row.id,
      packageName,
      amount,
      discount: kind === "ready" ? formatTry(row.line_list_minor ?? row.list_gross_minor) : undefined,
      dueDate,
    },
    dedupeKey,
  });
}

export async function readOfferMailRow(client, offerId) {
  return (await client.query(`${OFFER_SQL} where o.id=$1`, [offerId])).rows[0] || null;
}

/** Cron step: accept paid offers, expire stale ones and queue due reminders. */
export async function runCustomOfferScheduler(client, { now = new Date(), limit = 50 } = {}) {
  if (!(await r424OfferSchemaReady(client))) return { skipped: "SCHEMA_NOT_READY" };
  const accepted = (await client.query(`update r6_custom_offers o set status='ACCEPTED',accepted_at=coalesce(o.accepted_at,now()),updated_at=now()
    from orders ord where ord.id=o.accepted_order_id and o.status='SENT' and ord.status in ('PAID','PARTIALLY_REFUNDED') returning o.id`)).rowCount;
  const expiredRows = (await client.query(`update r6_custom_offers o set status='EXPIRED',updated_at=now()
    where o.status='SENT' and o.expires_at is not null and o.expires_at<=$1
      and not exists(select 1 from orders ord where ord.id=o.accepted_order_id and ord.status::text in ${HOLDING_SQL})
    returning o.id`, [now])).rows;
  if (expiredRows.length) await client.query("delete from student_cart_items where custom_offer_id=any($1::uuid[])", [expiredRows.map((r) => r.id)]);
  const candidates = (await client.query(`${OFFER_SQL}
    where o.status='SENT' and o.validity_hours is not null and o.expires_at>$1 and o.customer_user_id is not null
      and (ord.status is null or ord.status::text not in ${HOLDING_SQL})
    order by o.expires_at limit $2`, [now, limit])).rows;
  let reminders = 0;
  for (const row of candidates) {
    const due = dueReminderHours(row.validity_hours, row.expires_at, now);
    if (!due.length) continue;
    const epoch = Math.floor(new Date(row.expires_at).getTime() / 1000);
    const smallest = due[due.length - 1];
    let smallestIsNew = false;
    for (const hours of due) {
      const key = `${epoch}:${hours}`;
      const inserted = (await client.query("insert into r6_custom_offer_reminders(offer_id,reminder_key,hours_before) values($1,$2,$3) on conflict do nothing returning offer_id", [row.id, key, hours])).rowCount;
      if (inserted && hours === smallest) smallestIsNew = true;
    }
    if (!smallestIsNew) continue;
    const hoursLeft = (new Date(row.expires_at).getTime() - new Date(now).getTime()) / 3_600_000;
    if (await queueOfferMail(client, row, { kind: "reminder", hoursLeft, dedupeKey: `r424-offer-reminder:${row.id}:${epoch}:${smallest}` })) reminders += 1;
  }
  return { accepted, expired: expiredRows.length, reminders };
}

/** Link the order that bought offer-priced cart items back to their offers. */
export async function linkOfferOrder(client, orderId, items) {
  for (const item of items) {
    if (!item.customOfferId) continue;
    await client.query(`update r6_custom_offers o set accepted_order_id=$1,updated_at=now()
      where o.id=$2 and o.status='SENT'
        and (o.accepted_order_id is null or not exists(select 1 from orders x where x.id=o.accepted_order_id and x.status::text in ${HOLDING_SQL}))`, [orderId, item.customOfferId]);
  }
}
