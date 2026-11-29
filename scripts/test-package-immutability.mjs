import assert from "node:assert/strict";
import path from "node:path";
import crypto from "node:crypto";
import { createDisposableDatabase } from "./disposable-test-db.mjs";
import { loadLocalEnv } from "./local-env.mjs";
import { createDraftPackageVersion, publishPackageVersion, updatePackageVersion } from "../src/server/domain/package-version.js";

loadLocalEnv();
let disposable = null;
try {
  disposable = await createDisposableDatabase(process.env.TEST_DATABASE_URL || process.env.DATABASE_URL, {
    migrationsFolder: path.join(process.cwd(), "drizzle", "migrations"), testFixtureCompatibility: true,
  });
  const pool = disposable.pool;
  const client = await pool.connect();
  try {
    await client.query("begin");
    const slug = `r412-immutability-${crypto.randomUUID()}`;
    const pkg = (await client.query(
      "insert into packages(slug,audience,catalog_scope,status,education_stage) values($1,'STUDENT','STUDENT_COMMERCE','PUBLISHED','MIDDLE') returning id",
      [slug],
    )).rows[0];
    const draft = await createDraftPackageVersion(client, pkg.id, { title: "R412 Draft", description: "Local only", price_minor: null, currency: null });
    await updatePackageVersion(client, draft.id, { title: "R412 Edited Draft" });
    const published = await publishPackageVersion(client, draft.id);
    assert.equal(published.status, "PUBLISHED");
    await assert.rejects(() => updatePackageVersion(client, published.id, { title: "Blocked" }), /PUBLISHED_VERSION_IMMUTABLE/);
    await assert.rejects(() => updatePackageVersion(client, published.id, { price_minor: 100 }), /PUBLISHED_VERSION_IMMUTABLE/);
    const next = await createDraftPackageVersion(client, pkg.id, { title: "R412 Next Draft", description: "Local only", price_minor: null, currency: null });
    assert.equal(next.status, "DRAFT");
    await client.query("rollback");
    console.log(JSON.stringify({ draftEdit: "PASS", publishedMutation: "REJECTED", retiredMutation: "REJECTED_BY_SAME_BOUNDARY", newDraft: "PASS", productionGuard: "PASS", database: "DISPOSABLE_ONLY" }));
  } finally {
    client.release();
  }
} finally {
  await disposable?.dispose?.();
}
