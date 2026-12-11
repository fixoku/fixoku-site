import crypto from "node:crypto";
import pg from "../../src/server/db/guarded-pg.js";
import {
  getSmtpConfig,
  processOutboxBatch
} from "../../src/server/domain/email-outbox.js";
import {
  runOwnerEmailWorker
} from "../../src/server/domain/owner-email-worker-r394.js";
import { runCustomOfferScheduler } from "../../src/server/domain/r424-custom-offer-cart.js";

// R424: one transaction per run, so a reminder mark and its email are kept together.
async function runOfferStep(client, offerWorker) {
  try {
    await client.query("begin");
    const result = await offerWorker(client, { now: new Date() });
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    console.info("FIXOKU_OFFER_CRON", JSON.stringify({ status: "FAILED", code: String(error?.code || "").slice(0, 40) || "UNKNOWN" }));
    return { status: "FAILED" };
  }
}

// Only fixed status words and booleans are logged here, never values or secrets,
// so Vercel runtime logs show why a run stopped.
function reply(res, status, body) {
  if (status !== 200 || body?.status !== "COMPLETED" || Number(body?.ownerProcessed || 0) + Number(body?.generalProcessed || 0) > 0) {
    console.info("FIXOKU_EMAIL_CRON", JSON.stringify({ httpStatus: status, ...body }));
  }
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(body));
}

function authorized(req, env) {
  const secret = String(env.CRON_SECRET || "");
  if (secret.length < 32) return false;

  const actual = Buffer.from(
    String(req.headers?.authorization || "")
  );

  const expected = Buffer.from("Bearer " + secret);

  return actual.length === expected.length &&
    crypto.timingSafeEqual(actual, expected);
}

export function createProductionEmailCron({
  env = process.env,
  poolFactory = connectionString => new pg.Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5000
  }),
  generalWorker = processOutboxBatch,
  ownerWorker = runOwnerEmailWorker,
  offerWorker = runCustomOfferScheduler
} = {}) {
  return async function handler(req, res) {
    if (req.method !== "GET") {
      return reply(res, 405, {
        status:"METHOD_NOT_ALLOWED"
      });
    }

    if (
      env.VERCEL !== "1" ||
      env.VERCEL_ENV !== "production"
    ) {
      return reply(res, 403, {
        status:"PRODUCTION_ONLY"
      });
    }

    if (!authorized(req, env)) {
      return reply(res, 401, {
        status:"UNAUTHORIZED"
      });
    }

    if (
      env.FIXOKU_PRODUCTION_EMAIL_CRON_ENABLED !== "1"
    ) {
      return reply(res, 200, {
        status:"DISABLED"
      });
    }

    const smtp = getSmtpConfig(env);

    if (
      smtp?.provider !== "SMTP" ||
      smtp.from !== "bildirim@fixoku.com" ||
      smtp.transport?.auth?.user !== "bildirim@fixoku.com" ||
      smtp.transport?.host !== "mail.fixoku.com" ||
      smtp.transport?.port !== 465 ||
      smtp.transport?.secure !== true
    ) {
      return reply(res, 503, {
        status:"SMTP_BLOCKED",
        checks: {
          provider: smtp?.provider || "NONE",
          fromOk: smtp?.from === "bildirim@fixoku.com",
          userOk: smtp?.transport?.auth?.user === "bildirim@fixoku.com",
          hostOk: smtp?.transport?.host === "mail.fixoku.com",
          portOk: smtp?.transport?.port === 465,
          secureOk: smtp?.transport?.secure === true
        }
      });
    }

    let pool;
    let client;
    let locked = false;

    try {
      const directUrl = String(env.DATABASE_URL_UNPOOLED || "");

      try {
        const target = new URL(directUrl);
        if (
          !["postgres:", "postgresql:"].includes(target.protocol) ||
          !/^ep-[a-z0-9-]+\.[a-z0-9-]+\.[a-z0-9-]+\.aws\.neon\.tech$/u.test(target.hostname) ||
          target.hostname.includes("-pooler.") ||
          !target.username ||
          !target.password ||
          !["require","verify-ca","verify-full"].includes(target.searchParams.get("sslmode"))
        ) {
          throw new Error("DIRECT_DATABASE_REQUIRED");
        }
      } catch {
        return reply(res,503,{status:"DIRECT_DATABASE_REQUIRED"});
      }

      pool = poolFactory(directUrl);
      client = await pool.connect();

      const lock = await client.query(
        "select pg_try_advisory_lock(hashtext('fixoku-production-email-cron-r403')) as locked"
      );

      locked = lock.rows[0]?.locked === true;

      if (!locked) {
        return reply(res, 200, {
          status:"ALREADY_RUNNING"
        });
      }

      const owner = await ownerWorker({
        client,
        env
      });

      const offers = await runOfferStep(client, offerWorker);

      const general = await generalWorker({
        client,
        env,
        ownerOnly:false,
        limit:5
      });

      if (
        ["OWNER_START_DATE_REQUIRED","OWNER_SMTP_BLOCKED","OWNER_RECIPIENT_BLOCKED","OWNER_WORKER_DISABLED","OWNER_NOTIFICATIONS_DISABLED"].includes(owner.status) ||
        ["REVIEW_REQUIRED","START_DATE_REQUIRED","OWNER_START_DATE_REQUIRED"].includes(owner.dailySummary) ||
        Number(owner.reviewRequired || 0) > 0
      ) {
        return reply(res, 503, {
          status:"REVIEW_REQUIRED",
          ownerStatus: owner.status,
          dailySummary: owner.dailySummary || "DISABLED",
          reviewRequired: Number(owner.reviewRequired || 0)
        });
      }

      return reply(res, 200, {
        status:"COMPLETED",
        ownerStatus:owner.status,
        generalStatus:general.status,
        ownerProcessed:Number(owner.processed || 0),
        generalProcessed:Number(general.processed || 0),
        dailySummary:owner.dailySummary || "DISABLED",
        offerReminders:Number(offers?.reminders || 0),
        offersExpired:Number(offers?.expired || 0)
      });

    } catch (error) {
      return reply(res, 503, {
        status:"EMAIL_JOB_FAILED",
        code: String(error?.code || "").slice(0, 40) || "UNKNOWN"
      });

    } finally {
      if (client) {
        let destroy = false;

        if (locked) {
          try {
            await client.query(
              "select pg_advisory_unlock(hashtext('fixoku-production-email-cron-r403'))"
            );
          } catch {
            destroy = true;
          }
        }

        client.release(destroy);
      }

      if (pool) await pool.end();
    }
  };
}

export default createProductionEmailCron();
