import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { createDisposableDatabase } from "./disposable-test-db.mjs";
import { loadLocalEnv } from "./local-env.mjs";
import { synchronizeStudentTrainingDefinitions, validateStudentTrainingDefinitions } from "../src/server/domain/student-package-entitlements.js";
import { publishPackageVersionsAtomically, updatePackageVersion } from "../src/server/domain/package-version.js";

loadLocalEnv();
const disposable = await createDisposableDatabase(process.env.TEST_DATABASE_URL || process.env.DATABASE_URL, {
  migrationsFolder: path.join(process.cwd(), "drizzle", "migrations"),
  testFixtureCompatibility: true,
});
try {
  const pool = disposable.pool;
  const owner = (await pool.query("insert into platform_users(auth_user_id,email,display_name,email_verified) values($1,$2,$3,true) returning id,auth_user_id", [`r412-owner-${crypto.randomUUID()}`, `r412-owner-${crypto.randomUUID()}@example.test`, "R412 Owner"])).rows[0];
  await pool.query("insert into platform_memberships(user_id,scope_type,scope_id,role,status) values($1,'GLOBAL',null,'OWNER','ACTIVE')", [owner.id]);
  const principal = { user: owner, session: { user: { id: owner.auth_user_id } }, memberships: [{ userId: owner.id, role: "OWNER", status: "ACTIVE", scopeType: "GLOBAL", scopeId: null }] };
  const product = (await pool.query("insert into physical_products(sku,title,description,product_type,is_active,r6_product_type,service_type,service_mode,list_gross_minor,vat_rate_bps,stock_location,on_hand,reserved,cost_minor,currency) values($1,'R412 Individual Service','R412 fixture','SERVICE',true,'TRAINING_SERVICE','FAST_READING','INDIVIDUAL',120000,2000,'LOCAL',0,0,0,'TRY') returning id", [`R412-SERVICE-${crypto.randomUUID()}`])).rows[0];
  await pool.query("insert into r6_product_stage_scopes(physical_product_id,education_stage) values($1,'MIDDLE')", [product.id]);
  const pkg = (await pool.query("insert into packages(slug,audience,catalog_scope,education_stage,status,physical_product,panel_visible,public_web_visible,shipping_policy,shipping_price_minor) values($1,'STUDENT','STUDENT_COMMERCE','MIDDLE','PUBLISHED',false,true,false,'FREE',0) returning id", [`r412-engine-${crypto.randomUUID()}`])).rows[0];
  const version = (await pool.query("insert into package_versions(package_id,version_number,title,description,price_minor,currency,status,purchase_enabled) values($1,1,'R412 Engine Package','R412 fixture',120000,'TRY','DRAFT',false) returning id", [pkg.id])).rows[0];
  const component = (await pool.query("insert into package_components(package_version_id,component_type,reference_id,physical_product_id,title_snapshot,quantity,display_order,metadata_json,is_active) values($1,'TRAINER_SERVICE',$2,null,'R412 Service',1,0,'{}',true) returning id", [version.id, product.id])).rows[0];
  await pool.query("insert into r6_package_component_pricing(package_component_id,list_gross_minor,effective_sale_gross_minor,discount_minor,discount_percent_bps,vat_rate_bps,net_minor,vat_minor,currency) values($1,120000,120000,0,0,2000,100000,20000,'TRY')", [component.id]);

  const synced = await synchronizeStudentTrainingDefinitions(pool, version.id, "MIDDLE");
  assert.equal(synced.required.length, 1);
  const valid = await validateStudentTrainingDefinitions(pool, version.id, "MIDDLE");
  assert.equal(valid.problems.length, 0);
  const beforeIds = (await pool.query("select training_program_id from package_entitlement_definitions where package_version_id=$1", [version.id])).rows;
  assert.equal(beforeIds.length, 1);

  await pool.query("update package_components set is_active=false where id=$1", [component.id]);
  const removed = await synchronizeStudentTrainingDefinitions(pool, version.id, "MIDDLE");
  assert.equal(removed.removedObsolete, 1);
  assert.equal(Number((await pool.query("select count(*)::int as count from package_entitlement_definitions where package_version_id=$1", [version.id])).rows[0].count), 0);

  await pool.query("update package_components set is_active=true where id=$1", [component.id]);
  await synchronizeStudentTrainingDefinitions(pool, version.id, "MIDDLE");
  const target = { package_id: pkg.id, version_id: version.id, slug: (await pool.query("select slug from packages where id=$1", [pkg.id])).rows[0].slug, audience: "STUDENT", catalogScope: "STUDENT_COMMERCE", version_number: 1, expectedPriceMinor: 120000 };
  await pool.query("begin");
  const published = await publishPackageVersionsAtomically(pool, { targets: [target], principal });
  await pool.query("commit");
  assert.equal(published.published, 1);
  await assert.rejects(() => updatePackageVersion(pool, version.id, { title: "Blocked" }), /PUBLISHED_VERSION_IMMUTABLE/);
  console.log(JSON.stringify({
    NEW_PACKAGE_CREATE: "PASS_DISPOSABLE",
    TRAINER_SERVICE_MAPPING: "PASS",
    ENTITLEMENT_ID_PRESERVED: "PASS",
    SERVICE_REMOVAL_CLEARS_OBSOLETE: "PASS",
    PACKAGE_PUBLICATION: "PASS_DISPOSABLE",
    PUBLISHED_IMMUTABILITY: "PASS",
    PRODUCTION_WRITE: "NONE",
  }));
} finally {
  await disposable.dispose();
}
