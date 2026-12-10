import pg from "../../src/server/db/guarded-pg.js";
import { resolvePrincipal, requirePermission } from "../../src/server/auth/authorization.js";

/**
 * Owner-only registration, application and sales counts read straight from the
 * database, so the numbers do not depend on cookie consent or Google Analytics.
 * Read-only. Dates are Europe/Istanbul calendar days.
 */
const json = (res, status, body) => { res.statusCode = status; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.setHeader("Cache-Control", "no-store"); res.setHeader("X-Content-Type-Options", "nosniff"); res.end(JSON.stringify(body)); };
const headers = (req) => new Headers(Object.entries(req.headers || {}).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v)]));
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

export function parseRange(url) {
  const params = new URL(url || "/", "http://local").searchParams;
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  if ((from && !DAY.test(from)) || (to && !DAY.test(to)) || (from && to && from > to)) return null;
  return { from: from || null, to: to || null };
}

const IN_RANGE = (column) => `(($1::date is null or ${column} >= ($1::date::timestamp at time zone 'Europe/Istanbul')) and ($2::date is null or ${column} < (($2::date + 1)::timestamp at time zone 'Europe/Istanbul')))`;

export async function readEngagementStats(pool, range) {
  const values = [range.from, range.to];
  const [registrations, daily, applications, studentSales, trainerSales] = await Promise.all([
    pool.query(`select m.role::text as role, count(distinct u.id)::int as total, count(distinct u.id) filter (where u.email_verified)::int as verified
      from platform_users u join platform_memberships m on m.user_id=u.id
      where m.role in ('STUDENT','GUARDIAN','TRAINER') and ${IN_RANGE("u.created_at")} group by 1`, values),
    pool.query(`select to_char((u.created_at at time zone 'Europe/Istanbul')::date,'YYYY-MM-DD') as day, m.role::text as role, count(distinct u.id)::int as count
      from platform_users u join platform_memberships m on m.user_id=u.id
      where m.role in ('STUDENT','GUARDIAN','TRAINER') and ${IN_RANGE("u.created_at")} group by 1,2 order by 1 desc limit 300`, values),
    pool.query(`select status, count(*)::int as count from trainer_applications where ${IN_RANGE("created_at")} group by 1`, values),
    pool.query(`select count(*)::int as count, coalesce(sum(total_minor),0)::bigint as "totalMinor" from orders where status in ('PAID','PARTIALLY_REFUNDED','REFUNDED') and ${IN_RANGE("created_at")}`, values),
    pool.query(`select count(*)::int as count, coalesce(sum(total_minor),0)::bigint as "totalMinor" from trainer_package_orders where status in ('PAID','REFUNDED') and ${IN_RANGE("coalesce(completed_at, created_at)")}`, values),
  ]);
  const byRole = Object.fromEntries(registrations.rows.map((row) => [row.role, { total: row.total, verified: row.verified }]));
  const empty = { total: 0, verified: 0 };
  return {
    range,
    registrations: { student: byRole.STUDENT || empty, guardian: byRole.GUARDIAN || empty, trainer: byRole.TRAINER || empty },
    daily: daily.rows,
    trainerApplications: Object.fromEntries(applications.rows.map((row) => [row.status, row.count])),
    sales: {
      student: { count: studentSales.rows[0]?.count || 0, totalMinor: Number(studentSales.rows[0]?.totalMinor || 0) },
      trainer: { count: trainerSales.rows[0]?.count || 0, totalMinor: Number(trainerSales.rows[0]?.totalMinor || 0) },
    },
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET") { res.setHeader("Allow", "GET"); return json(res, 405, { error: "METHOD_NOT_ALLOWED" }); }
  const principal = await resolvePrincipal(headers(req));
  if (!principal) return json(res, 401, { error: "UNAUTHENTICATED" });
  const denied = requirePermission(principal, "finance.read");
  if (denied) return json(res, denied.status, denied.body);
  const range = parseRange(req.url);
  if (!range) return json(res, 400, { error: "INVALID_DATE_RANGE" });
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    return json(res, 200, await readEngagementStats(pool, range));
  } catch {
    return json(res, 503, { error: "ENGAGEMENT_STATS_UNAVAILABLE" });
  } finally {
    await pool.end();
  }
}
