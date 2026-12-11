import process from "node:process";
import pg from "pg";
import { assertSafeDatabaseUrl } from "./runtime-guard.js";
import { attachDatabasePool } from "@vercel/functions";

// R423: on Vercel (Fluid compute) every route used to open a fresh pool and
// close it with pool.end(), paying TCP + TLS + auth on every request. Pools
// are now shared per connection string inside a warm instance; end() on a
// shared pool is a no-op and attachDatabasePool releases idle clients before
// the instance is suspended. Outside Vercel the old per-call behaviour stays.
const sharedPools = new Map();
const SHARED_POOL_MAX = 10;
const SHARED_POOL_IDLE_MS = 5_000;
function shouldSharePools() {
  return process.env.VERCEL === "1" && process.env.FIXOKU_DB_SHARED_POOL !== "0";
}

function guardedConfig(config) {
  if (
    process.env.VERCEL_ENV === "production" ||
    (process.env.VERCEL_ENV === "preview" && (process.env.VERCEL_GIT_COMMIT_REF === "codex/fixoku-r404-development" || process.env.VERCEL_GIT_COMMIT_REF === "codex/fixoku-r405-staging-20261119")) ||
    (process.env.VERCEL === "1" && process.env.NODE_ENV === "production")
  ) {
    if (config && typeof config === "object") {
      const allowed = new Set([
        "connectionString",
        "max",
        "min",
        "connectionTimeoutMillis",
        "idleTimeoutMillis",
        "maxLifetimeSeconds",
        "maxUses",
        "allowExitOnIdle",
        "statement_timeout",
        "query_timeout",
        "application_name"
      ]);

      const proto = Object.getPrototypeOf(config);
      if (proto !== Object.prototype && proto !== null) {
        throw new Error("DATABASE_PRODUCTION_CONFIG_OVERRIDE_BLOCKED");
      }

      for (const key of Reflect.ownKeys(config)) {
        const descriptor = Object.getOwnPropertyDescriptor(config,key);
        if (
          typeof key !== "string" ||
          !allowed.has(key) ||
          !Object.hasOwn(descriptor,"value")
        ) {
          throw new Error("DATABASE_PRODUCTION_CONFIG_OVERRIDE_BLOCKED");
        }
      }

      config = Object.assign(Object.create(null),config);
    }
  }
  if (typeof config === "string") return assertSafeDatabaseUrl(config);
  if (!config || typeof config !== "object") {
    assertSafeDatabaseUrl("");
  }
  return {
    ...config,
    connectionString: assertSafeDatabaseUrl(config.connectionString),
  };
}

export class GuardedPool extends pg.Pool {
  constructor(config) {
    const safe = guardedConfig(config);
    const share = shouldSharePools();
    const key = share ? JSON.stringify(typeof safe === "string" ? { connectionString: safe } : Object.fromEntries(Object.entries(safe).sort(([a], [b]) => a.localeCompare(b)))) : "";
    if (share && sharedPools.has(key)) return sharedPools.get(key);
    const options = typeof safe === "string" ? { connectionString: safe } : safe;
    super(share ? { ...options, max: Math.max(Number(options.max) || 0, SHARED_POOL_MAX), idleTimeoutMillis: SHARED_POOL_IDLE_MS } : safe);
    if (share) {
      this.fixokuShared = true;
      // An idle client dropped by the server must not crash the instance.
      this.on("error", () => {});
      sharedPools.set(key, this);
      try { attachDatabasePool(this); } catch { /* not running inside a Vercel function */ }
    }
  }
  end(callback) {
    if (this.fixokuShared) {
      if (typeof callback === "function") { callback(); return undefined; }
      return Promise.resolve();
    }
    return super.end(callback);
  }
}

export class GuardedClient extends pg.Client {
  constructor(config) {
    super(guardedConfig(config));
  }
}

export { GuardedPool as Pool, GuardedClient as Client };
export default { ...pg, Pool: GuardedPool, Client: GuardedClient };

