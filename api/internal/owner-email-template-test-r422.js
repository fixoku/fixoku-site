import crypto from "node:crypto";
import pg from "../../src/server/db/guarded-pg.js";
import { queueOwnerManagementEmail } from "../../src/server/domain/owner-management-notifications-r390.js";
import { OWNER_EMAIL_EDITORIAL } from "../../src/server/domain/owner-email-editorial-r390.js";

/**
 * One-off R422 check approved by the owner on 2026-12-11: queue one clearly
 * marked TEST copy of every owner notification template for
 * ersinusta@fixoku.com. The regular email cron sends them. Fixed dedupe keys
 * make repeated runs queue nothing new. Runs only from Vercel cron in
 * production; remove the cron entry after the check.
 */
const RUN_ID = "r422-template-test-20261211";
const TEST_METADATA = Object.freeze({
  personName: "TEST Deneme Kişi",
  studentName: "TEST Deneme Öğrenci",
  trainerName: "TEST Deneme Eğitmen",
  programName: "TEST Deneme Programı",
  institution: "TEST Deneme Kurumu",
  reference: "TEST-R422",
  amount: "1.234,00 TL",
  date: "11.12.2026",
  sessionDate: "15.12.2026 10:00",
  note: "Bu e-posta şablon denemesidir; gerçek bir işlem yoktur.",
});

function reply(res, status, body) {
  console.info("FIXOKU_OWNER_TEMPLATE_TEST", JSON.stringify({ httpStatus: status, ...body }));
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function authorized(req, env) {
  const secret = String(env.CRON_SECRET || "");
  if (secret.length < 32) return false;
  const actual = Buffer.from(String(req.headers?.authorization || ""));
  const expected = Buffer.from("Bearer " + secret);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export default async function handler(req, res, env = process.env) {
  if (req.method !== "GET") return reply(res, 405, { status: "METHOD_NOT_ALLOWED" });
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production") return reply(res, 403, { status: "PRODUCTION_ONLY" });
  if (!authorized(req, env)) return reply(res, 401, { status: "UNAUTHORIZED" });
  const pool = new pg.Pool({ connectionString: String(env.DATABASE_URL_UNPOOLED || ""), max: 1, connectionTimeoutMillis: 5000 });
  const results = {};
  try {
    const client = await pool.connect();
    try {
      for (const templateKey of Object.keys(OWNER_EMAIL_EDITORIAL)) {
        if (templateKey === "owner-daily-summary") { results[templateKey] = "SKIPPED_REAL_REPORT_RUNS_DAILY"; continue; }
        try {
          await client.query("begin");
          const queued = await queueOwnerManagementEmail(client, { templateKey, eventId: RUN_ID, metadata: TEST_METADATA }, env);
          await client.query("commit");
          results[templateKey] = queued ? "QUEUED" : "NOT_QUEUED_TEMPLATE_INACTIVE_OR_DISABLED";
        } catch (error) {
          await client.query("rollback").catch(() => {});
          results[templateKey] = "ERROR_" + String(error?.message || "UNKNOWN").replace(/[^A-Z0-9_]/gu, "").slice(0, 60);
        }
      }
    } finally {
      client.release();
    }
    return reply(res, 200, { status: "COMPLETED", results });
  } catch (error) {
    return reply(res, 503, { status: "FAILED", code: String(error?.code || "UNKNOWN").slice(0, 40), results });
  } finally {
    await pool.end().catch(() => {});
  }
}
