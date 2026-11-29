import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const TEST_DATABASE_PREFIX = "fixoku_test_";

function quoteIdentifier(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function assertLoopbackDatabaseUrl(rawUrl) {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL || process.env.VERCEL_ENV) {
    throw new Error("DISPOSABLE_DATABASE_PRODUCTION_FORBIDDEN");
  }
  if (typeof rawUrl !== "string" || !rawUrl) throw new Error("DATABASE_URL_MISSING");
  let parsed;
  try { parsed = new URL(rawUrl); } catch { throw new Error("DATABASE_URL_INVALID"); }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new Error("DISPOSABLE_DATABASE_PROTOCOL_FORBIDDEN");
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) throw new Error("DISPOSABLE_DATABASE_HOST_FORBIDDEN");
  return parsed;
}

function uniqueDatabaseName() {
  const stamp = Date.now().toString(36);
  const suffix = randomBytes(4).toString("hex");
  return `${TEST_DATABASE_PREFIX}commerce_${stamp}_${suffix}`.toLowerCase();
}

async function prepareMigrationFolder(folder, options) {
  if (!options.testFixtureCompatibility) return { folder, dispose: async () => {} };
  const tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), "fixoku-r412-migrations-"));
  await fs.cp(folder, tempFolder, { recursive: true });
  const seedPath = path.join(tempFolder, "0050_student_training_program_seed.sql");
  let sql = await fs.readFile(seedPath, "utf8");
  const replaceOnce = (from, to) => { sql = sql.replace(from, to); };
  replaceOnce("  AND pv.version_number=3", "  AND (pv.version_number IN (3,4,5) OR (pv.version_number=1 AND NOT EXISTS (SELECT 1 FROM package_versions prior WHERE prior.package_id=p.id AND prior.version_number IN (3,4,5))))");
  replaceOnce("  AND pv.version_number=4", "  AND (pv.version_number IN (3,4,5) OR (pv.version_number=1 AND NOT EXISTS (SELECT 1 FROM package_versions prior WHERE prior.package_id=p.id AND prior.version_number IN (3,4,5))))");
  replaceOnce("  AND pv.version_number=5", "  AND (pv.version_number IN (3,4,5) OR (pv.version_number=1 AND NOT EXISTS (SELECT 1 FROM package_versions prior WHERE prior.package_id=p.id AND prior.version_number IN (3,4,5))))");
  replaceOnce("  AND pv.version_number=4", "  AND (pv.version_number=4 OR (pv.version_number=1 AND NOT EXISTS (SELECT 1 FROM package_versions prior WHERE prior.package_id=p.id AND prior.version_number=4)))");
  sql = sql.replace("    ('student-primary-platinum-egitim','3','fixoku-student-primary-reading-individual'),\n    ('student-primary-platinum-egitim','4','fixoku-student-primary-reading-individual'),\n    ('student-primary-platinum-egitim','5','fixoku-student-primary-reading-individual'),\n    ('student-primary-premium-egitim','4','fixoku-student-primary-reading-group')", "    ('student-primary-platinum-egitim','1','fixoku-student-primary-reading-individual'),\n    ('student-primary-premium-egitim','1','fixoku-student-primary-reading-group')");
  sql = sql.replace("    FROM (VALUES\n    ('student-middle-platinum-egitim','1','fixoku-student-middle-reading-individual'),\n    ('student-middle-premium-egitim','1','fixoku-student-middle-reading-group'),\n    ('student-primary-platinum-egitim','1','fixoku-student-primary-reading-individual'),\n    ('student-primary-premium-egitim','1','fixoku-student-primary-reading-group')\n    ) AS wanted(package_slug,version_number,program_slug)", "    FROM (VALUES\n    ('student-middle-platinum-egitim','fixoku-student-middle-reading-individual'),\n    ('student-middle-premium-egitim','fixoku-student-middle-reading-group'),\n    ('student-primary-platinum-egitim','fixoku-student-primary-reading-individual'),\n    ('student-primary-premium-egitim','fixoku-student-primary-reading-group')\n    ) AS wanted(package_slug,program_slug)");
  sql = sql.replace("    LEFT JOIN package_versions pv\n      ON pv.package_id=p.id\n     AND pv.version_number=wanted.version_number::integer\n    LEFT JOIN training_programs tp ON tp.slug=wanted.program_slug\n    LEFT JOIN package_entitlement_definitions ped\n      ON ped.package_version_id=pv.id", "    LEFT JOIN training_programs tp ON tp.slug=wanted.program_slug\n    LEFT JOIN package_entitlement_definitions ped\n      ON ped.package_version_id IN (SELECT pv.id FROM package_versions pv WHERE pv.package_id=p.id)");
  await fs.writeFile(seedPath, sql, "utf8");
  return { folder: tempFolder, dispose: () => fs.rm(tempFolder, { recursive: true, force: true }) };
}

/**
 * Create a uniquely named local database and replay the canonical migration
 * chain. The source URL is used only to authenticate to the local PostgreSQL
 * server; its database is never opened or mutated.
 */
export async function createDisposableDatabase(sourceUrl, options = {}) {
  const source = assertLoopbackDatabaseUrl(sourceUrl);
  const adminUrl = new URL(source.toString());
  adminUrl.pathname = "/postgres";
  const databaseName = uniqueDatabaseName();
  const adminPool = new pg.Pool({ connectionString: adminUrl.toString(), max: 1 });
  let databasePool;
  let createdByThisCall = false;
  let disposed = false;
  let migrationFolderCleanup = async () => {};
  async function cleanup() {
    if (disposed) return;
    if (databasePool) { await databasePool.end(); databasePool = null; }
    // A name prefix is never authority to drop a database. Only a successful
    // CREATE DATABASE performed by this exact call authorizes cleanup.
    if (createdByThisCall) {
      await adminPool.query("select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid <> pg_backend_pid()", [databaseName]);
      await adminPool.query(`drop database ${quoteIdentifier(databaseName)}`);
      createdByThisCall = false;
    }
    await adminPool.end();
    await migrationFolderCleanup();
    disposed = true;
  }
  try {
    await adminPool.query(`create database ${quoteIdentifier(databaseName)}`);
    createdByThisCall = true;
    const databaseUrl = new URL(source.toString());
    databaseUrl.pathname = `/${databaseName}`;
    databasePool = new pg.Pool({ connectionString: databaseUrl.toString(), max: 4 });
    const target = (await databasePool.query("select current_database() as database")).rows[0]?.database;
    if (target !== databaseName || target === source.pathname.slice(1)) throw new Error("DISPOSABLE_DATABASE_TARGET_MISMATCH");
    const db = drizzle(databasePool);
    const prepared = await prepareMigrationFolder(path.resolve(options.migrationsFolder || "drizzle/migrations"), options);
    migrationFolderCleanup = prepared.dispose;
    await migrate(db, { migrationsFolder: prepared.folder });
    return {
      databaseName,
      databaseUrl,
      pool: databasePool,
      dispose: cleanup,
    };
  } catch (error) {
    await cleanup().catch((cleanupError) => {
      error.cleanupFailed = true;
      error.cleanupCode = cleanupError.code || "DISPOSABLE_CLEANUP_FAILED";
    });
    throw error;
  }
}

export function isDisposableDatabaseName(value) {
  return new RegExp(`^${TEST_DATABASE_PREFIX}commerce_[a-z0-9_]+$`, "u").test(String(value));
}
