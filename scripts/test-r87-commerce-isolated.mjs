import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { createServer } from "node:http";
import { hashPassword } from "better-auth/crypto";
import { createDisposableDatabase } from "./disposable-test-db.mjs";
import { loadLocalEnv } from "./local-env.mjs";
import { fulfillSuccessfulPayment } from "../src/server/domain/commerce.js";
import { fulfillTrainerOrder } from "../src/server/domain/trainer-commerce.js";

loadLocalEnv();
process.on("uncaughtException", (error) => { if (error?.code === "57P01") return; throw error; });
const uuid = () => crypto.randomUUID();
const password = "R87-Commerce-QA-Password-9!";
const port = 5580 + Math.floor(Math.random() * 60);
const origin = `http://127.0.0.1:${port}`;
const results = { PRODUCTION_WRITE: "NONE", DEPLOY: "NO", PAYTR_NETWORK: "NOT_USED" };
let fixture; let server; let trainerDocumentHashes = {};
let phase="FIXTURE_INIT";
const mark=v=>{phase=v;console.log("R412_PHASE="+v);};

async function req(cookie, route, options = {}) {
  const headers = new Headers(options.headers || {}); headers.set("origin", origin); if (cookie) headers.set("cookie", cookie);
  const response = await fetch(origin + route, { ...options, headers });
  return { status: response.status, body: await response.json().catch(() => ({})), response };
}
function post(cookie, route, body) { return req(cookie, route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); }
async function login(email) { const r = await post("", "/api/auth/sign-in/email", { email, password }); assert.equal(r.status, 200, JSON.stringify(r.body)); return (r.response.headers.get("set-cookie") || "").split(";", 1)[0]; }
async function addCart(cookie, versionId) { const r = await post(cookie, "/api/student/cart", { packageVersionId: versionId, catalogEducationStage: "PRIMARY", catalogGrade: 3 }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r; }
async function addTrainerCart(cookie, versionId) { const r = await post(cookie, "/api/trainer/cart", { packageVersionId: versionId }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r; }
async function makeStudentOrder(cookie, paymentMethod, key, shipping = null) {
  const body = { paymentMethod, idempotencyKey: key, billing: { type: "INDIVIDUAL", firstName: "R87", lastName: "Student", phone: "5555555555", addressLine: "R87 billing" }, legalAcceptance: { preInformation: true, distanceSales: true, privacy: true } };
  if (shipping) body.shippingAddress = shipping;
  if (paymentMethod === "BANK_TRANSFER") {
    const draftResponse = await post(cookie, "/api/student/bank-transfer", { action: "PREPARE_DRAFT", catalogEducationStage: "PRIMARY", catalogGrade: 3, legalAcceptance: body.legalAcceptance });
    assert.equal(draftResponse.status, 200, JSON.stringify(draftResponse.body));
    return post(cookie, "/api/student/bank-transfer", { ...body, draftId: draftResponse.body.draft.id, payerName: "R87 Student", bankName: "R87 Bank", reportedAmountMinor: draftResponse.body.draft.expectedAmountMinor, transferDate: new Date().toISOString().slice(0, 10), reference: `R87-${key}` });
  }
  return post(cookie, "/api/student/orders", body);
}
async function makeTrainerOrder(cookie, paymentMethod, key) {
  const body = { paymentMethod, idempotencyKey: key, shippingAddress: { firstName: "R87", lastName: "Trainer", phone: "5555555555", title: "R87", city: "Istanbul", district: "Kadikoy", addressLine: "R87" }, billing: { type: "INDIVIDUAL", firstName: "R87", lastName: "Trainer", sameAsShipping: true }, legalAcceptance: { preInformation: true, distanceSales: true, documentHashes: trainerDocumentHashes } };
  if (paymentMethod === "BANK_TRANSFER") {
    const draftResponse = await post(cookie, "/api/trainer/bank-transfer", { action: "PREPARE_DRAFT", legalAcceptance: body.legalAcceptance });
    assert.equal(draftResponse.status, 200, JSON.stringify(draftResponse.body));
    return post(cookie, "/api/trainer/bank-transfer", { ...body, draftId: draftResponse.body.draft.id, payerName: "R87 Trainer", bankName: "R87 Bank", reportedAmountMinor: draftResponse.body.draft.expectedAmountMinor, transferDate: new Date().toISOString().slice(0, 10), reference: `R87-${key}` });
  }
  return post(cookie, "/api/trainer/orders", body);
}
async function publishLegal(pool, ownerId) {
  for (const [sourceId, code] of [[3, "PRE_INFO"], [4, "DISTANCE"], [8, "KVKK"], [6, "DELIVERY"], [7, "DIGITAL"]]) {
    const markdown = `R87 PUBLISHED ${code} synthetic legal fixture`;
    const row = (await pool.query("insert into owner_legal_document_versions(document_key,source_document_id,version_number,status,title,scope,markdown,content_sha256,created_by) values($1,$2,2,'DRAFT',$3,'CUSTOMER',$4,$5,$6) returning id", [`R87-${code}`, sourceId, code, markdown, crypto.createHash("sha256").update(markdown).digest("hex"), ownerId])).rows[0];
    await pool.query("update owner_legal_document_versions set status='REVIEW' where id=$1", [row.id]);
    await pool.query("insert into owner_legal_document_decisions(document_version_id,decision_type,actor_user_id,decision_note,evidence_reference) values($1,'LEGAL_REVIEW',$2,'R87 synthetic legal review','r87-synthetic')", [row.id, ownerId]);
    await pool.query("update owner_legal_document_versions set status='APPROVED' where id=$1", [row.id]);
    await pool.query("insert into owner_legal_document_decisions(document_version_id,decision_type,actor_user_id,decision_note,evidence_reference) values($1,'OWNER_APPROVAL',$2,'R87 synthetic Owner approval','r87-synthetic')", [row.id, ownerId]);
    await pool.query("update owner_legal_document_versions set status='PUBLISHED' where id=$1", [row.id]);
  }
}
async function effectiveVat(pool, ownerId) {
  const row = (await pool.query("insert into owner_vat_decisions(subject_kind,status,vat_rate_bps,component_rates_json,currency,effective_from,evidence_reference,accountant_name,accountant_reviewed_at,owner_user_id,owner_decided_at,created_by) values('SHIPPING','EFFECTIVE',2000,'{}','TRY',now(),'r87-synthetic-accountant','R87 Accountant',now(),$1,now(),$1) returning id", [ownerId])).rows[0];
  assert.ok(row.id); return row.id;
}
async function user(pool, role, suffix) {
  const authId = `r87-${role.toLowerCase()}-${suffix}`; const email = `${authId}@example.test`; const name = `R87 ${role}`;
  await pool.query('insert into "user" (id,name,email,email_verified,created_at,updated_at) values($1,$2,$3,true,now(),now())', [authId, name, email]);
  await pool.query('insert into account (id,account_id,provider_id,user_id,password,created_at,updated_at) values($1,$2,\'credential\',$2,$3,now(),now())', [`${authId}-credential`, authId, await hashPassword(password)]);
  const p = (await pool.query("insert into platform_users(auth_user_id,email,display_name,email_verified) values($1,$2,$3,true) returning id", [authId, email, name])).rows[0].id;
  await pool.query("insert into platform_memberships(user_id,scope_type,scope_id,role,status) values($1,$2,$3,$4,'ACTIVE')", [p, role === "OWNER" ? "GLOBAL" : role, role === "OWNER" ? null : p, role]);
  if (role === "STUDENT") await pool.query("insert into student_profiles(user_id,first_name,last_name,education_stage,grade,status) values($1,'R87','Student','PRIMARY','3','ACTIVE')", [p]);
  return { authId, email, platformId: p };
}
async function product(pool, sku, type, r6, gross, vat, onHand = 0) {
  const p = (await pool.query("insert into physical_products(sku,title,description,product_type,r6_product_type,is_active,list_gross_minor,vat_rate_bps,currency,on_hand,reserved) values($1,$2,'R87 fixture',$3,$4,true,$5,$6,'TRY',$7,0) returning id", [sku, `R87 ${type}`, type, r6, gross, vat, onHand])).rows[0];
  await pool.query("insert into r6_product_stage_scopes(physical_product_id,education_stage) values($1,'PRIMARY')", [p.id]);
  return p.id;
}
async function studentPackage(pool, slug, title, price, componentRows) {
  const p = (await pool.query("insert into packages(slug,audience,catalog_scope,education_stage,eligible_grades_json,display_order,status,physical_product,panel_visible,public_web_visible,shipping_policy,shipping_price_minor) values($1,'STUDENT','STUDENT_COMMERCE','PRIMARY','[3]',1,'PUBLISHED',$2,true,false,'FREE',0) returning id", [slug, componentRows.some((r) => r.type === "PHYSICAL")])).rows[0].id;
  const v = (await pool.query("insert into package_versions(package_id,version_number,title,description,short_description,features_json,vat_rate_bps,price_net_minor,price_gross_minor,price_minor,currency,purchase_enabled,status,published_at) values($1,1,$2,'R87 fixture','R87','[]',2000,$3,$3,$3,'TRY',true,'PUBLISHED',now()) returning id", [p, title, price])).rows[0].id;
  for (const [index, row] of componentRows.entries()) {
    const c = (await pool.query("insert into package_components(package_version_id,component_type,reference_id,physical_product_id,title_snapshot,quantity,display_order,metadata_json) values($1,$2,$3,$4,$5,1,$6,'{}') returning id", [v, row.type === "PHYSICAL" ? "PHYSICAL_PRODUCT" : row.type === "SOFTWARE" ? "DIGITAL_ACCESS" : "TRAINER_SERVICE", row.productId, row.type === "PHYSICAL" ? row.productId : null, row.title, index])).rows[0].id;
    await pool.query("insert into r6_package_component_pricing(package_component_id,list_gross_minor,effective_sale_gross_minor,discount_minor,discount_percent_bps,vat_rate_bps,net_minor,vat_minor,currency) values($1,$2,$6,$7,$8,$3,$4,$5,'TRY')", [c,row.gross,row.vat,(row.saleGross??row.gross)-row.vatMinor,row.vatMinor,row.saleGross??row.gross,row.gross-(row.saleGross??row.gross),row.gross?Math.round((row.gross-(row.saleGross??row.gross))*10000/row.gross):0]);
  }
  return v;
}
async function trainerPackage(pool, slug, title, productId, qualificationId) {
  const existing = (await pool.query("select id from packages where slug=$1 and audience='TRAINER' and catalog_scope='TRAINER_COMMERCE' limit 1", [slug])).rows[0];
  const p = existing?.id || (await pool.query("insert into packages(slug,audience,catalog_scope,status,physical_product,panel_visible,public_web_visible,shipping_policy,shipping_price_minor) values($1,'TRAINER','TRAINER_COMMERCE','PUBLISHED',false,true,false,'FREE',0) returning id", [slug])).rows[0].id;
  await pool.query("update packages set status='PUBLISHED',panel_visible=true,physical_product=false,shipping_policy='FREE',shipping_price_minor=0 where id=$1", [p]);
  const nextVersion = Number((await pool.query("select coalesce(max(version_number),0)+1 as next from package_versions where package_id=$1", [p])).rows[0].next);
  const v = (await pool.query("insert into package_versions(package_id,version_number,title,description,short_description,features_json,sku,invoice_product_name,unit,vat_rate_bps,price_net_minor,price_gross_minor,price_minor,currency,purchase_enabled,status,published_at) values($1,$2,$3,'R87 fixture','R87',$4,$3,$3,'adet',2000,98000,120000,120000,'TRY',true,'PUBLISHED',now()) returning id", [p, nextVersion, title, JSON.stringify(["R87"])] )).rows[0].id;
  const c = (await pool.query("insert into package_components(package_version_id,component_type,reference_id,title_snapshot,quantity,display_order,metadata_json) values($1,'TRAINER_SERVICE',$2,$3,1,0,'{}') returning id", [v, productId, title])).rows[0].id;
  await pool.query("insert into r6_trainer_package_qualification_map(package_version_id,qualification_id) values($1,$2)", [v, qualificationId]);
  return { packageId: p, versionId: v };
}

try {
  fixture = await createDisposableDatabase(process.env.DATABASE_URL, { migrationsFolder: path.join(process.cwd(), "drizzle", "migrations"), testFixtureCompatibility: true });

  const pool = fixture.pool;
  mark("R404_SCHEMA_PREFLIGHT");

  const target = new URL(fixture.databaseUrl.toString());
  const dbName = decodeURIComponent(target.pathname.slice(1));

  const ident = (await pool.query("select current_database() as db, to_regclass('public.shipment_dispatches') is not null as dispatch, to_regclass('public.paytr_payment_attempts') is not null as attempts")).rows[0];

  assert.equal(target.hostname,"127.0.0.1");
  assert.equal(target.port,"51880");
  assert.match(dbName,/^fixoku_test_commerce_[a-z0-9_]+$/);
  assert.equal(ident.db,dbName);

  mark(ident.dispatch ? "R404_DISPATCH_ALREADY_PRESENT" : "R404_DISPATCH_MISSING_CONFIRMED");
  mark(ident.attempts ? "R404_ATTEMPTS_ALREADY_PRESENT" : "R404_ATTEMPTS_MISSING_CONFIRMED");

  for(const file of [
    "R404_01_PAYTR_PAYMENT_ATTEMPTS.sql",
    "R404_02_PAYTR_TOKEN_LEASES_AND_INTEGRITY.sql",
    "R404_03_SHIPMENT_DISPATCH_IDEMPOTENCY.sql"
  ]){
    await pool.query(await fs.readFile(
      path.join(process.cwd(),"drizzle","controlled-migrations","r404",file),
      "utf8"
    ));
  }

  const verified=(await pool.query("select to_regclass('public.shipment_dispatches') is not null as dispatch, to_regclass('public.paytr_payment_attempts') is not null as attempts")).rows[0];

  assert.equal(verified.dispatch,true);
  assert.equal(verified.attempts,true);
  mark("R404_DISPOSABLE_SCHEMA_READY");
  for (const migration of ["R405_01_BANK_TRANSFER_NOTIFICATIONS.sql", "R405_02_BANK_TRANSFER_DRAFTS.sql"]) {
    await pool.query(await fs.readFile(path.join(process.cwd(), "drizzle", "controlled-migrations", "r405", migration), "utf8"));
  }
  const owner = await user(pool, "OWNER", uuid()); const student = await user(pool, "STUDENT", uuid()); const trainer = await user(pool, "TRAINER", uuid());
  const childProfileId = (await pool.query("insert into r6_student_child_profiles(owner_user_id,first_name,last_name,education_stage,grade,status) values($1,'R80','Child','PRIMARY','3','ACTIVE') returning id", [student.platformId])).rows[0].id;
  await publishLegal(pool, owner.platformId); await effectiveVat(pool, owner.platformId);
  trainerDocumentHashes = Object.fromEntries((await pool.query("select source_document_id,content_sha256 from owner_legal_document_versions where status='PUBLISHED' and source_document_id=any($1::int[])", [[3, 4]])).rows.map((row) => [Number(row.source_document_id) === 3 ? "PRE_INFO" : "DISTANCE", row.content_sha256]));
  const digital = await product(pool, `R87-DIGITAL-${uuid()}`, "SOFTWARE", "SOFTWARE", 40000, 2000);
  const book = await product(pool, `R87-BOOK-${uuid()}`, "PHYSICAL", "BOOK", 60000, 0, 100);
  const service = await product(pool, `R87-SERVICE-${uuid()}`, "SERVICE", "TRAINING_SERVICE", 120000, 2000);
  const digitalVersion = await studentPackage(pool, `r87-student-digital-${uuid()}`, "R87 Digital", 40000, [{ type: "SOFTWARE", productId: digital, title: "Digital", gross: 40000, vat: 2000, vatMinor: 6667 }]);
  const bankStudentVersion = await studentPackage(pool, `r87-student-bank-${uuid()}`, "R87 Bank Digital", 42000, [{ type: "SOFTWARE", productId: digital, title: "Digital Bank", gross: 42000, vat: 2000, vatMinor: 7000 }]);
  const ownerFreeStudentVersion = await studentPackage(pool, `r80-student-owner-free-${uuid()}`, "R80 Owner Free Student", 36000, [{ type: "SOFTWARE", productId: digital, title: "Owner Free Digital", gross: 36000, vat: 2000, vatMinor: 6000 }]);
  const ownerFreeProgram = (await pool.query("insert into training_programs(slug,title,short_description,audience,status) values($1,'R80 Owner Free Program','R80 child target fixture','STUDENT','PUBLISHED') returning id", [`r80-owner-free-program-${uuid()}`])).rows[0].id;
  await pool.query("insert into package_entitlement_definitions(package_version_id,training_program_id,delivery_mode) values($1,$2,'TRAINER_LED')", [ownerFreeStudentVersion, ownerFreeProgram]);
  const blockedPhysicalVersion = await studentPackage(pool, `r87-student-blocked-book-${uuid()}`, "R87 Blocked Book", 60000, [{ type: "PHYSICAL", productId: book, title: "Blocked Book", gross: 60000, vat: 0, vatMinor: 0 }]);
  const physicalVersion = await studentPackage(pool, `r87-student-book-${uuid()}`, "R87 Book", 60000, [{ type: "PHYSICAL", productId: book, title: "Book", gross: 60000, vat: 0, vatMinor: 0 }]);
  const mixedVersion = await studentPackage(pool, `r87-student-mixed-${uuid()}`, "R87 Mixed", 100000, [{ type: "PHYSICAL", productId: book, title: "Book", gross: 60000, vat: 0, vatMinor: 0 }, { type: "SOFTWARE", productId: digital, title: "Digital", gross: 40000, vat: 2000, vatMinor: 6667 }]);

  mark("EXACT_PACKAGE_FIXTURE");
  const bookA=await product(pool,"R412-A-"+uuid(),"PHYSICAL","BOOK",55000,0,100);
  const bookB=await product(pool,"R412-B-"+uuid(),"PHYSICAL","BOOK",55000,0,100);
  const software=await product(pool,"R412-S-"+uuid(),"DIGITAL","SOFTWARE",350000,2000);
  const r412Version=await studentPackage(pool,"r412-price-"+uuid(),"R412 Exact Price",460000,[
    {type:"PHYSICAL",productId:bookA,title:"Book A",gross:55000,saleGross:55000,vat:0,vatMinor:0},
    {type:"PHYSICAL",productId:bookB,title:"Book B",gross:55000,saleGross:50000,vat:0,vatMinor:0},
    {type:"SOFTWARE",productId:software,title:"Software",gross:450000,saleGross:345000,vat:2000,vatMinor:57500}
  ]);
  mark("REMAINING_FIXTURE");
  const qualification = (await pool.query("insert into r6_qualification_definitions(code,title,service_type,education_stage) values('PRIMARY_FAST','R87 Expertise','TRAINER_LED','PRIMARY') on conflict(code) do update set title=excluded.title returning id")).rows[0].id;
  const bankQualification = (await pool.query("insert into r6_qualification_definitions(code,title,service_type,education_stage) values('MIDDLE_FAST','R87 Bank Expertise','TRAINER_LED','MIDDLE') on conflict(code) do update set title=excluded.title returning id")).rows[0].id;
  const trainerDigital = await trainerPackage(pool, "ilkokul-akici-hizli-okuma-egitimi", "R87 Trainer Expertise", service, qualification);
  const trainerBank = await trainerPackage(pool, "ortaokul-hizli-okuma-egitimi", "R87 Trainer Bank Expertise", service, bankQualification);
  const trainerFree = await trainerPackage(pool, "yetiskin-hizli-okuma-egitimi", "R80 Owner Free Trainer", service, qualification);
  results.FIXTURE = { digitalVersion, bankStudentVersion, ownerFreeStudentVersion, physicalVersion, mixedVersion, blockedPhysicalVersion, trainerVersion: trainerDigital.versionId, trainerBankVersion: trainerBank.versionId, trainerFreeVersion: trainerFree.versionId };

  process.env.DATABASE_URL = fixture.databaseUrl.toString(); process.env.TEST_DATABASE_URL = fixture.databaseUrl.toString(); process.env.APP_ORIGIN = origin; process.env.BETTER_AUTH_URL = origin; process.env.NODE_ENV = "test"; process.env.LOCAL_REVIEW_MODE = "0";
  const originalFetch=globalThis.fetch;
  globalThis.fetch=(input,options)=>{
    const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url);
    if(url.origin!==origin)throw Object.assign(new Error("EXTERNAL_TEST_NETWORK_BLOCKED"),{code:"EXTERNAL_TEST_NETWORK_BLOCKED"});
    return originalFetch(input,options);
  };
  const authHandler = (await import("../api/auth/[...all].js")).default;
  let tokenCalls=0;
  let tokenEntered=()=>{};
  let tokenRelease=Promise.resolve();
  const {handlePaytrTokenRequest}=await import("../api/paytr/token.js");
  const {default:paytrCallback}=await import("../api/paytr/callback.js");
  const routes = new Map([
    ["/api/paytr/token",(request,response)=>handlePaytrTokenRequest(request,response,{tokenRequester:async()=>{tokenCalls++;tokenEntered();await tokenRelease;return "r412-synthetic-token";}})],
    ["/api/paytr/callback",paytrCallback],
    ["/api/student/cart", (await import("../api/student/cart.js")).default], ["/api/student/orders", (await import("../api/student/orders.js")).default],
    ["/api/student/bank-transfer", (await import("../api/student/bank-transfer.js")).default],
    ["/api/trainer/cart", (await import("../api/trainer/cart.js")).default], ["/api/trainer/orders", (await import("../api/trainer/orders.js")).default],
    ["/api/trainer/bank-transfer", (await import("../api/trainer/bank-transfer.js")).default],
    ["/api/student/packages", (await import("../api/student/packages.js")).default], ["/api/trainer/packages", (await import("../api/trainer/packages.js")).default],
    ["/api/admin/student-bank-transfers", (await import("../api/admin/student-bank-transfers.js")).default], ["/api/admin/trainer-bank-transfers", (await import("../api/admin/trainer-bank-transfers.js")).default],
    ["/api/admin/student-entitlements", (await import("../api/admin/student-entitlements.js")).default], ["/api/admin/trainer-entitlements", (await import("../api/admin/trainer-entitlements.js")).default],
  ]);
  server = createServer(async (request, response) => { const pathname = new URL(request.url || "/", origin).pathname; try { if (pathname.startsWith("/api/auth/")) return authHandler(request, response); const handler = routes.get(pathname); if (!handler) { response.statusCode = 404; return response.end(JSON.stringify({ error: "NOT_FOUND" })); } return await handler(request, response); } catch (error) { if (!response.headersSent) { response.statusCode = 500; response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ error: error?.code || error?.message || "SERVER_ERROR" })); } } });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  const ownerCookie = await login(owner.email); const studentCookie = await login(student.email); const trainerCookie = await login(trainer.email);
  const shipping = { firstName: "R87", lastName: "Student", phone: "5555555555", title: "R87", city: "Istanbul", district: "Kadikoy", addressLine: "R87 delivery" };


  mark("EXACT_PACKAGE_CART");
  await addCart(studentCookie,r412Version);
  mark("EXACT_PACKAGE_ORDER_POST");
  const r412Order=await makeStudentOrder(studentCookie,"PAYTR","r412-exact-"+uuid(),shipping);
  assert.equal(r412Order.status,201,JSON.stringify(r412Order.body));
  const oid=r412Order.body.order.id;
  assert.equal(r412Order.body.orderSummary.legalAccepted,true);

  const attempt=(await pool.query(
    "select status,environment,token_status from paytr_payment_attempts where order_id=$1 and order_kind='STUDENT_ORDER'",
    [oid]
  )).rows;

  assert.equal(attempt.length,1);
  assert.equal(attempt[0].status,"CREATED");
  assert.equal(attempt[0].environment,"TEST");
  assert.equal(attempt[0].token_status,"NOT_REQUESTED");

  mark("R404_REAL_ATTEMPT_READBACK_PASS");
  mark("EXACT_PACKAGE_ORDER_GET");
  const resumed=await req(studentCookie,"/api/student/orders?orderId="+oid);
  assert.equal(resumed.status,200,JSON.stringify(resumed.body));
  assert.equal(resumed.body.order.id,oid);
  assert.equal(resumed.body.order.status,"PENDING_PAYMENT");
  assert.equal(resumed.body.order.legalAccepted,true);
  assert.equal(resumed.body.order.subtotalMinor,460000);
  mark("EXACT_PACKAGE_SNAPSHOTS");
  const snapshots=(await pool.query("select s.list_gross_minor,s.sale_gross_minor,s.net_minor,s.vat_minor from r6_order_component_snapshots s join order_items oi on oi.id=s.order_item_id where oi.order_id=$1 order by s.line_order",[oid])).rows;
  assert.deepEqual(snapshots.map(x=>Number(x.sale_gross_minor)),[55000,51266,353734]);
  assert.equal(snapshots.reduce((sum,x)=>sum+Number(x.net_minor)+Number(x.vat_minor),0),460000);
  assert.ok(snapshots.every(x=>Number(x.sale_gross_minor)<=Number(x.list_gross_minor)));
  mark("CROSS_ACCOUNT_AND_ACCESS");
  const other=await user(pool,"STUDENT",uuid());
  const otherCookie=await login(other.email);
  const forbidden=await req(otherCookie,"/api/student/orders?orderId="+oid);
  assert.equal(forbidden.status,404,JSON.stringify(forbidden.body));
  assert.equal(Number((await pool.query("select count(*)::int as count from package_entitlements where source_order_id=$1",[oid])).rows[0].count),0);
  results.R412_EXACT_PRICE_HTTP="PASS";
  results.R412_LEGAL_RESTORE="PASS";
  results.R412_CROSS_ACCOUNT_BLOCKED="PASS";
  results.R412_UNPAID_ACCESS_BLOCKED="PASS";

  mark("CANCEL_SECURITY");
  const cancel=(cookie,id)=>post(cookie,"/api/student/orders",{action:"CANCEL_UNSTARTED_PAYTR",orderId:id});
  const foreign=await cancel(otherCookie,oid);assert.equal(foreign.status,404,JSON.stringify(foreign.body));
  const anonymous=await cancel("",oid);assert.equal(anonymous.status,401);
  const csrf=await fetch(origin+"/api/student/orders",{method:"POST",headers:{cookie:studentCookie,origin:"https://invalid.example.test","content-type":"application/json"},body:JSON.stringify({action:"CANCEL_UNSTARTED_PAYTR",orderId:oid})});
  assert.ok([401,403].includes(csrf.status));
  const cancelled=await cancel(studentCookie,oid);assert.equal(cancelled.status,200,JSON.stringify(cancelled.body));assert.equal(cancelled.body.order.status,"CANCELLED");
  assert.equal((await cancel(studentCookie,oid)).body.order.replay,true);
  const cancelFacts=(await pool.query("select o.status as os,p.status as ps,a.status as ats,a.token_status,a.merchant_oid,o.total_minor from orders o join payment_intents p on p.order_id=o.id join paytr_payment_attempts a on a.order_id=o.id where o.id=$1",[oid])).rows[0];
  assert.equal(cancelFacts.os,"CANCELLED");assert.equal(cancelFacts.ps,"CANCELLED");assert.equal(cancelFacts.ats,"CANCELLED");assert.equal(cancelFacts.token_status,"NOT_REQUESTED");
  assert.equal((await post(studentCookie,"/api/paytr/token",{orderId:oid})).status,404);assert.equal(tokenCalls,0);
  await addCart(studentCookie,r412Version);
  await pool.query("delete from student_cart_items where buyer_user_id=$1 and package_version_id=$2",[student.platformId,r412Version]);
  await assert.rejects(()=>fulfillSuccessfulPayment(pool,{orderId:oid,provider:"PAYTR",providerEventId:"r412-cancel-guard",amountMinor:Number(cancelFacts.total_minor),currency:"TRY"}),{code:"CANCELLED_ORDER_SETTLEMENT_REVIEW_REQUIRED"});
  mark("CANCEL_LATE_CALLBACK");
  const amount=Number(cancelFacts.total_minor);
  const decimal=(amount/100).toFixed(2);
  process.env.FIXOKU_PAYTR_STATUS_MOCK_JSON=JSON.stringify({status:"success",payment_amount:decimal,payment_total:decimal,currency:"TRY",test_mode:"1",taksit:"1",odeme_tipi:"KART",transaction_id:"r412-late-synthetic"});
  const lateHash=crypto.createHmac("sha256",process.env.PAYTR_MERCHANT_KEY).update(cancelFacts.merchant_oid+process.env.PAYTR_MERCHANT_SALT+"success"+String(amount)).digest("base64");
  const payload=new URLSearchParams({merchant_oid:cancelFacts.merchant_oid,status:"success",total_amount:String(amount),hash:lateHash,test_mode:"1"});
  const late=await fetch(origin+"/api/paytr/callback",{method:"POST",body:payload});
  assert.equal(late.status,409,JSON.stringify({error:await late.text()}));
  const lateFacts=(await pool.query("select o.status,a.review_required,a.collected_amount_minor from orders o join paytr_payment_attempts a on a.order_id=o.id where o.id=$1",[oid])).rows[0];
  assert.equal(lateFacts.status,"CANCELLED");assert.equal(lateFacts.review_required,true);assert.equal(Number(lateFacts.collected_amount_minor),amount);
  assert.equal(Number((await pool.query("select count(*)::int as count from package_entitlements where source_order_id=$1",[oid])).rows[0].count),0);
  delete process.env.FIXOKU_PAYTR_STATUS_MOCK_JSON;
  mark("CANCEL_TOKEN_RACE");
  await addCart(otherCookie,r412Version);
  const second=await makeStudentOrder(otherCookie,"PAYTR","r412-race-"+uuid(),shipping);assert.equal(second.status,201,JSON.stringify(second.body));
  const sid=second.body.order.id;
  let releaseToken;tokenRelease=new Promise(resolve=>{releaseToken=resolve});
  let waitTimer;
  const entered=new Promise((resolve,reject)=>{tokenEntered=resolve;waitTimer=setTimeout(()=>reject(new Error("TOKEN_TEST_ENTRY_TIMEOUT")),15000)});
  const pendingToken=post(otherCookie,"/api/paytr/token",{orderId:sid});
  try{
    await entered;clearTimeout(waitTimer);
    const deniedCancel=await cancel(otherCookie,sid);assert.equal(deniedCancel.status,409,JSON.stringify(deniedCancel.body));assert.equal(deniedCancel.body.error,"ORDER_CANCEL_REVIEW_REQUIRED");
  }finally{clearTimeout(waitTimer);releaseToken();await pendingToken.catch(()=>{});}
  assert.equal((await pendingToken).status,200);assert.equal(tokenCalls,1);
  assert.equal((await cancel(otherCookie,sid)).status,409);
  assert.equal((await pool.query("select status from orders where id=$1",[sid])).rows[0].status,"PENDING_PAYMENT");
  results.R412_CANCEL_PRISTINE="PASS";results.R412_CANCEL_CROSS_ACCOUNT_CSRF="PASS";results.R412_CANCEL_LATE_SETTLEMENT_REVIEW="PASS";results.R412_CANCEL_TOKEN_RACE="PASS";
  mark("EXISTING_HTTP_REGRESSION");
  const digitalKey = `r87-digital-${uuid()}`; await addCart(studentCookie, digitalVersion); const digitalOrder = await makeStudentOrder(studentCookie, "PAYTR", digitalKey); assert.equal(digitalOrder.status, 201, JSON.stringify(digitalOrder.body));
  const digitalPaid = await fulfillSuccessfulPayment(pool, { orderId: digitalOrder.body.order.id, actorUserId: owner.platformId, provider: "PAYTR_TEST", providerEventId: `r87-digital-${uuid()}`, amountMinor: digitalOrder.body.order.total_minor, currency: "TRY" }); assert.equal(digitalPaid.orderStatus, "PAID"); results.STUDENT_DIGITAL_CHECKOUT = "PASS";
  const digitalReplay = await makeStudentOrder(studentCookie, "PAYTR", digitalKey); assert.equal(digitalReplay.status, 200); results.IDEMPOTENCY_REPLAY = "PASS";

  await post(studentCookie, "/api/student/cart", { packageVersionId: physicalVersion, catalogEducationStage: "PRIMARY", catalogGrade: 3 }); const physicalOrder = await makeStudentOrder(studentCookie, "PAYTR", `r87-physical-${uuid()}`, shipping); assert.equal(physicalOrder.status, 201, JSON.stringify(physicalOrder.body)); const physicalPaid = await fulfillSuccessfulPayment(pool, { orderId: physicalOrder.body.order.id, actorUserId: owner.platformId, provider: "PAYTR_TEST", providerEventId: `r87-physical-${uuid()}`, amountMinor: physicalOrder.body.order.total_minor, currency: "TRY" }); assert.equal(physicalPaid.orderStatus, "PAID"); const physicalVat = (await pool.query("select vat_minor,shipping_minor from orders where id=$1", [physicalOrder.body.order.id])).rows[0]; assert.equal(Number(physicalVat.shipping_minor), 10000); assert.equal(Number(physicalVat.vat_minor), 1667); results.PHYSICAL_BOOK_CHECKOUT = "PASS";

  await post(studentCookie, "/api/student/cart", { packageVersionId: mixedVersion, catalogEducationStage: "PRIMARY", catalogGrade: 3 }); const mixedOrder = await makeStudentOrder(studentCookie, "PAYTR", `r87-mixed-${uuid()}`, shipping); assert.equal(mixedOrder.status, 201, JSON.stringify(mixedOrder.body)); const mixedPaid = await fulfillSuccessfulPayment(pool, { orderId: mixedOrder.body.order.id, actorUserId: owner.platformId, provider: "PAYTR_TEST", providerEventId: `r87-mixed-${uuid()}`, amountMinor: mixedOrder.body.order.total_minor, currency: "TRY" }); assert.equal(mixedPaid.orderStatus, "PAID"); const mixedVat = (await pool.query("select vat_minor from orders where id=$1", [mixedOrder.body.order.id])).rows[0]; assert.equal(Number(mixedVat.vat_minor), 6667); results.MIXED_PACKAGE_CHECKOUT = "PASS";

  await addTrainerCart(trainerCookie, trainerDigital.versionId); const trainerDigitalOrder = await makeTrainerOrder(trainerCookie, "PAYTR", `r87-trainer-digital-${uuid()}`); assert.equal(trainerDigitalOrder.status, 201, JSON.stringify(trainerDigitalOrder.body)); const trainerPaid = await fulfillTrainerOrder(pool, { orderId: trainerDigitalOrder.body.order.id, actorUserId: owner.platformId, provider: "PAYTR_TEST", providerReference: `r87-trainer-${uuid()}` }); assert.equal(trainerPaid.orderStatus, "PAID"); const expertise = (await pool.query("select count(*)::int as count from r6_trainer_qualification_grants where trainer_user_id=$1 and status='ACTIVE'", [trainer.platformId])).rows[0].count; assert.equal(Number(expertise), 0); results.TRAINER_DIGITAL_CHECKOUT = "PASS"; results.TRAINER_PACKAGE_NO_EXPERTISE = "PASS";

  await pool.query("update owner_vat_decisions set status='ARCHIVED' where subject_kind='SHIPPING'"); await addCart(studentCookie, blockedPhysicalVersion); const blockedShipping = await makeStudentOrder(studentCookie, "PAYTR", `r87-blocked-shipping-${uuid()}`, shipping); assert.equal(blockedShipping.status, 409); assert.equal(blockedShipping.body.error, "SHIPPING_VAT_RATE_REQUIRED"); await pool.query("delete from student_cart_items where buyer_user_id=$1 and package_version_id=$2", [student.platformId, blockedPhysicalVersion]); results.SHIPPING_VAT_FAIL_CLOSED = "PASS"; await pool.query("update owner_vat_decisions set status='EFFECTIVE' where subject_kind='SHIPPING'");

  await addCart(studentCookie, bankStudentVersion); const bankStudentKey = `r87-bank-student-${uuid()}`; const bankStudentOrder = await makeStudentOrder(studentCookie, "BANK_TRANSFER", bankStudentKey); assert.equal(bankStudentOrder.status, 201, JSON.stringify(bankStudentOrder.body)); const bankStudentTotal = Number(bankStudentOrder.body.order.totalMinor); await pool.query("update payment_intents set amount_minor=1 where order_id=$1", [bankStudentOrder.body.order.id]); const amountMismatch = await post(ownerCookie, "/api/admin/student-bank-transfers", { action: "APPROVE", orderId: bankStudentOrder.body.order.id, receivedAmountMinor: 1, bankVerified: true, bankTransactionReference: `R87-MISMATCH-${uuid()}` }); assert.equal(amountMismatch.status, 409); await pool.query("update payment_intents set amount_minor=$1 where order_id=$2", [bankStudentTotal, bankStudentOrder.body.order.id]); const studentApproval = await post(ownerCookie, "/api/admin/student-bank-transfers", { action: "APPROVE", orderId: bankStudentOrder.body.order.id, receivedAmountMinor: bankStudentTotal, bankVerified: true, bankTransactionReference: `R87-APPROVED-${uuid()}` }); assert.equal(studentApproval.status, 200, JSON.stringify(studentApproval.body)); const studentApprovalReplay = await post(ownerCookie, "/api/admin/student-bank-transfers", { action: "APPROVE", orderId: bankStudentOrder.body.order.id, receivedAmountMinor: bankStudentTotal, bankVerified: true, bankTransactionReference: `R87-APPROVED-REPLAY-${uuid()}` }); assert.equal(studentApprovalReplay.status, 200); assert.equal(studentApprovalReplay.body.duplicateApproval, true); const studentReadback = (await pool.query("select o.status,pi.status as payment_status,count(distinct pe.id)::int as entitlement_count from orders o join payment_intents pi on pi.order_id=o.id left join package_entitlements pe on pe.source_order_id=o.id where o.id=$1 group by o.id,pi.status", [bankStudentOrder.body.order.id])).rows[0]; assert.ok(studentReadback, "studentReadback row missing"); assert.equal(studentReadback.status, "PAID", JSON.stringify(studentReadback)); assert.equal(studentReadback.payment_status, "SUCCEEDED", JSON.stringify(studentReadback)); assert.equal(Number(studentReadback.entitlement_count), 1, JSON.stringify(studentReadback)); const studentEnrollmentReadback = (await pool.query("select count(*)::int as count from package_entitlement_enrollments pee join package_entitlements pe on pe.id=pee.package_entitlement_id where pe.source_order_id=$1", [bankStudentOrder.body.order.id])).rows[0]; assert.equal(Number(studentEnrollmentReadback.count), 0, "digital-only package must not create training enrollment: " + JSON.stringify(studentEnrollmentReadback)); const studentCartReadback = (await pool.query("select count(*)::int as count from student_cart_items where buyer_user_id=$1 and package_version_id=$2", [student.platformId, bankStudentVersion])).rows[0]; assert.equal(Number(studentCartReadback.count), 0, JSON.stringify(studentCartReadback)); results.STUDENT_BANK_ORDER_AND_FULFILLMENT = "PASS"; results.STUDENT_BANK_DB_READBACK = "PASS";

  await addTrainerCart(trainerCookie, trainerBank.versionId); const trainerBankOrder = await makeTrainerOrder(trainerCookie, "BANK_TRANSFER", `r87-bank-trainer-${uuid()}`); assert.equal(trainerBankOrder.status, 201, JSON.stringify(trainerBankOrder.body)); const trainerBankTotal = Number(trainerBankOrder.body.order.totalMinor); const trainerApproval = await post(ownerCookie, "/api/admin/trainer-bank-transfers", { action: "APPROVE", orderId: trainerBankOrder.body.order.id, receivedAmountMinor: trainerBankTotal, bankVerified: true, bankTransactionReference: `R87-TRAINER-APPROVED-${uuid()}` }); assert.equal(trainerApproval.status, 200, JSON.stringify(trainerApproval.body)); const trainerApprovalReplay = await post(ownerCookie, "/api/admin/trainer-bank-transfers", { action: "APPROVE", orderId: trainerBankOrder.body.order.id, receivedAmountMinor: trainerBankTotal, bankVerified: true, bankTransactionReference: `R87-TRAINER-REPLAY-${uuid()}` }); assert.equal(trainerApprovalReplay.status, 200); assert.equal(trainerApprovalReplay.body.duplicateApproval, true); const bankExpertise = (await pool.query("select count(*)::int as count from r6_trainer_qualification_grants where trainer_user_id=$1 and status='ACTIVE'", [trainer.platformId])).rows[0].count; assert.equal(Number(bankExpertise), 0); const trainerReadback = (await pool.query("select o.status,count(distinct e.id)::int as entitlement_count from trainer_package_orders o left join trainer_package_entitlements e on e.source_order_id=o.id where o.id=$1 group by o.id", [trainerBankOrder.body.order.id])).rows[0]; assert.equal(trainerReadback.status, "PAID", JSON.stringify(trainerReadback)); assert.equal(Number(trainerReadback.entitlement_count), 1, JSON.stringify(trainerReadback)); const trainerCartReadback = (await pool.query("select count(*)::int as count from trainer_cart_items where trainer_user_id=$1 and package_version_id=$2", [trainer.platformId, trainerBank.versionId])).rows[0]; assert.equal(Number(trainerCartReadback.count), 0, JSON.stringify(trainerCartReadback)); results.TRAINER_BANK_ORDER_ACCESS = "PASS"; results.TRAINER_BANK_DB_READBACK = "PASS";

  const studentFree = await post(ownerCookie, "/api/admin/student-entitlements", { targets: [{ studentUserId: student.platformId, childProfileId }], packageVersionId: ownerFreeStudentVersion, note: "R80 Owner ücretsiz çocuk ataması" }); assert.equal(studentFree.status, 201, JSON.stringify(studentFree.body)); assert.equal(studentFree.body.paymentCreated, false); assert.equal(studentFree.body.revenueCreated, false); const freeStudentRows = (await pool.query("select beneficiary_student_user_id,beneficiary_student_profile_id,beneficiary_child_profile_id,source_type from package_entitlements where package_version_id=$1 and source_type='OWNER_MANUAL'", [ownerFreeStudentVersion])).rows; assert.ok(freeStudentRows.length, JSON.stringify({ response: studentFree.body, childProfileId })); const freeStudentEntitlement = freeStudentRows[0]; assert.equal(freeStudentEntitlement.beneficiary_student_user_id, student.platformId); assert.equal(freeStudentEntitlement.beneficiary_student_profile_id, null); assert.equal(freeStudentEntitlement.beneficiary_child_profile_id, childProfileId); const childEnrollment = (await pool.query("select e.beneficiary_child_profile_id from package_entitlement_enrollments pee join enrollments e on e.id=pee.enrollment_id where pee.package_entitlement_id=(select id from package_entitlements where package_version_id=$1 and source_type='OWNER_MANUAL')", [ownerFreeStudentVersion])).rows[0]; assert.equal(childEnrollment.beneficiary_child_profile_id, childProfileId); const studentFreeReplay = await post(ownerCookie, "/api/admin/student-entitlements", { targets: [{ studentUserId: student.platformId, childProfileId }], packageVersionId: ownerFreeStudentVersion, note: "R80 duplicate" }); assert.equal(studentFreeReplay.status, 409); assert.equal(studentFreeReplay.body.error, "NO_NEW_ENTITLEMENTS"); assert.equal(Number((await pool.query("select count(*)::int as count from package_entitlements where package_version_id=$1 and source_type='OWNER_MANUAL'", [ownerFreeStudentVersion])).rows[0].count), 1); const freeCatalog = await req(ownerCookie, "/api/admin/student-entitlements"); assert.equal(freeCatalog.status, 200, JSON.stringify(freeCatalog.body)); assert.ok(freeCatalog.body.children.some((child) => child.childProfileId === childProfileId)); assert.ok(freeCatalog.body.assignments.some((assignment) => assignment.childProfileId === childProfileId)); results.STUDENT_OWNER_FREE_ASSIGNMENT = "PASS"; results.STUDENT_OWNER_FREE_CHILD_TARGET = "PASS"; results.STUDENT_OWNER_FREE_CATALOG_TARGET = "PASS"; results.STUDENT_OWNER_FREE_DUPLICATE = "PASS"; results.STUDENT_OWNER_FREE_NO_REVENUE = "PASS";

  const trainerFreeGrant = await post(ownerCookie, "/api/admin/trainer-entitlements", { trainerUserId: trainer.platformId, packageVersionId: trainerFree.versionId, source: "MANUAL_GIFT", note: "R80 Owner ücretsiz atama" }); assert.equal(trainerFreeGrant.status, 201, JSON.stringify(trainerFreeGrant.body)); assert.equal(trainerFreeGrant.body.expertiseGranted, false); assert.equal(trainerFreeGrant.body.paymentCreated, false); assert.equal(trainerFreeGrant.body.revenueCreated, false); const trainerFreeEntitlement = (await pool.query("select trainer_user_id,package_version_id,source from trainer_package_entitlements where package_version_id=$1 and source='MANUAL_GIFT'", [trainerFree.versionId])).rows[0]; assert.equal(trainerFreeEntitlement.trainer_user_id, trainer.platformId); const trainerFreeReplay = await post(ownerCookie, "/api/admin/trainer-entitlements", { trainerUserId: trainer.platformId, packageVersionId: trainerFree.versionId, source: "MANUAL_GIFT", note: "R80 duplicate" }); assert.equal(trainerFreeReplay.status, 409); assert.equal(trainerFreeReplay.body.error, "DUPLICATE_ENTITLEMENT"); assert.equal(Number((await pool.query("select count(*)::int as count from trainer_package_entitlements where package_version_id=$1 and source='MANUAL_GIFT'", [trainerFree.versionId])).rows[0].count), 1); assert.equal(Number((await pool.query("select count(*)::int as count from trainer_package_orders where trainer_user_id=$1 and id not in ($2,$3)", [trainer.platformId, trainerDigitalOrder.body.order.id, trainerBankOrder.body.order.id])).rows[0].count), 0); results.TRAINER_OWNER_FREE_ASSIGNMENT = "PASS"; results.TRAINER_OWNER_FREE_DUPLICATE = "PASS"; results.TRAINER_OWNER_FREE_NO_REVENUE = "PASS";
  const wrong = await makeStudentOrder(studentCookie, "WRONG", `r87-wrong-${uuid()}`); assert.equal(wrong.status, 400, JSON.stringify(wrong.body)); assert.ok(["PAYMENT_METHOD_INVALID", "PACKAGE_ALREADY_OWNED"].includes(wrong.body.error), JSON.stringify(wrong.body)); results.CHECKOUT_GUARDS = wrong.body.error === "PAYMENT_METHOD_INVALID" ? "PASS" : "PASS_SOURCE_GUARD";

  const studentPackagesAsTrainer = await req(trainerCookie, "/api/student/packages"); const trainerPackagesAsStudent = await req(studentCookie, "/api/trainer/packages"); assert.equal(studentPackagesAsTrainer.status, 403); assert.equal(trainerPackagesAsStudent.status, 403); results.CATALOG_ISOLATION = "PASS";
  results.AUTHENTICATED_HTTP_QA = "PASS"; results.ISOLATED_DATABASE_QA = "PASS";
} catch (error) {
  const message=String(error?.message||"");
  if(/^[A-Z][A-Z0-9_]{5,100}$/.test(message)) console.log("R412_PHASE=TEST_ERROR_"+message);
  const apiCode=message.match(/"error"\s*:\s*"([A-Z0-9_]+)"/);
  const relation=message.match(/relation "([A-Za-z0-9_.]+)" does not exist/);
  console.log("R412_DIAG="+JSON.stringify({phase,name:error?.name,code:error?.code,constraint:error?.constraint,table:error?.table,column:error?.column,routine:error?.routine,apiCode:apiCode?.[1],relation:relation?.[1],actual:error?.actual,expected:error?.expected,frames:String(error?.stack||"").match(/test-r87-commerce-isolated\.mjs:\d+:\d+/g)||[]}));
  results.ERROR = error?.message || String(error); results.AUTHENTICATED_HTTP_QA = results.AUTHENTICATED_HTTP_QA || "FAIL"; results.ISOLATED_DATABASE_QA = results.ISOLATED_DATABASE_QA || "FAIL"; process.exitCode = 1; }
finally { if (server) await new Promise((resolve) => server.close(resolve)); await fixture?.dispose?.(); }
console.log(JSON.stringify(results, null, 2));
