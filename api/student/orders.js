import pg from "../../src/server/db/guarded-pg.js";
import { resolvePrincipal, requirePermission } from "../../src/server/auth/authorization.js";
import { createStudentCommerceOrder } from "../../src/server/domain/student-commerce.js";
import { paytrRuntime,paytrTestSettlementAllowed } from "../../src/server/payments/paytr.js";
import { devSettlementAllowed, UUID_PATTERN } from "../../src/server/domain/commerce.js";
import { resolveTrustedOrigins } from "../../src/server/auth/origin.js";
import { randomUUID } from "node:crypto";
const json=(res,status,body)=>{res.statusCode=status;res.setHeader("Content-Type","application/json; charset=utf-8");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body));};
const headers=req=>new Headers(Object.entries(req.headers||{}).map(([key,value])=>[key,String(value)]));
async function read(req){if(req.body&&typeof req.body==="object")return req.body;let raw="";for await(const chunk of req)raw+=chunk;return raw?JSON.parse(raw):{};}

async function readPersistedLegalAcceptance(client,orderId,buyerUserId){
  const r=await client.query(
    "select exists(select 1 from platform_audit_events where action='student.commerce.legal.accepted' and subject_type='order' and subject_id::text=$1::text and actor_user_id=$2 and result='SUCCESS' and metadata_json::jsonb #>> '{acceptance,preInformation}'='true' and metadata_json::jsonb #>> '{acceptance,distanceSales}'='true' and metadata_json::jsonb #>> '{acceptance,privacy}'='true' and metadata_json::jsonb #>> '{order,orderId}'=$1::text) as accepted",
    [orderId,buyerUserId]
  );
  return r.rows[0]?.accepted===true;
}


// R412: only never-started PayTR orders can be self-cancelled.
async function cancelUnstartedPaytrOrder(client,buyer,orderId){
  const fail=(code,status=409)=>Object.assign(new Error(code),{code,status});
  if(!UUID_PATTERN.test(String(orderId||"")))throw fail("INVALID_ORDER_ID",400);
  await client.query("begin");
  try{
    const scope="select id,status,payment_method,total_minor,currency from orders where id=$1 and buyer_user_id=$2 and catalog_scope_snapshot='STUDENT_COMMERCE'";
    const own=(await client.query(scope,[orderId,buyer])).rows[0];
    if(!own)throw fail("ORDER_NOT_FOUND",404);
    // Same attempt-before-order lock order as callback and token issuance.
    const attempts=(await client.query("select * from paytr_payment_attempts where order_kind='STUDENT_ORDER' and order_id=$1 order by id for update",[orderId])).rows;
    const order=(await client.query(scope+" for update",[orderId,buyer])).rows[0];
    if(!order)throw fail("ORDER_NOT_FOUND",404);
    if(order.payment_method!=="PAYTR")throw fail("CANCEL_METHOD_NOT_SUPPORTED");
    if(order.status==="CANCELLED"){await client.query("commit");return {id:orderId,status:"CANCELLED",replay:true};}
    if(order.status!=="PENDING_PAYMENT")throw fail("ORDER_CANCEL_REVIEW_REQUIRED");
    const attempt=attempts[0];
    if(attempts.length!==1||attempt.status!=="CREATED"||attempt.token_status!=="NOT_REQUESTED"||attempt.review_required||Number(attempt.amount_minor)!==Number(order.total_minor)||attempt.currency!==order.currency||[attempt.token_requested_at,attempt.token_expires_at,attempt.token_ciphertext,attempt.token_iv,attempt.token_auth_tag,attempt.token_lease_id,attempt.token_lease_until,attempt.last_callback_status,attempt.last_callback_hash,attempt.provider_reference,attempt.provider_transaction_id,attempt.collected_amount_minor,attempt.verified_at,attempt.succeeded_at,attempt.failed_at,attempt.cancelled_at,attempt.last_error_code].some(v=>v!=null))throw fail("ORDER_CANCEL_REVIEW_REQUIRED");
    const intents=(await client.query("select * from payment_intents where order_id=$1 for update",[orderId])).rows;
    const intent=intents[0];
    if(intents.length!==1||intent.status!=="CREATED"||intent.provider!=null||intent.provider_reference!=null||intent.succeeded_at!=null||intent.failed_at!=null||intent.cancelled_at!=null||Number(intent.amount_minor)!==Number(order.total_minor)||intent.currency!==order.currency)throw fail("ORDER_CANCEL_REVIEW_REQUIRED");
    const evidence=(await client.query("select exists(select 1 from payment_transactions where payment_intent_id=$2) or exists(select 1 from package_entitlements where source_order_id=$1) or exists(select 1 from shipments where order_id=$1) as found",[orderId,intent.id])).rows[0];
    if(evidence?.found!==false)throw fail("ORDER_CANCEL_REVIEW_REQUIRED");
    const aa=await client.query("update paytr_payment_attempts set status='CANCELLED',cancelled_at=now(),updated_at=now() where id=$1 and status='CREATED'",[attempt.id]);
    const pp=await client.query("update payment_intents set status='CANCELLED',cancelled_at=now(),updated_at=now() where id=$1 and status='CREATED'",[intent.id]);
    const oo=await client.query("update orders set status='CANCELLED',cancelled_at=now(),updated_at=now() where id=$1 and status='PENDING_PAYMENT'",[orderId]);
    if(aa.rowCount!==1||pp.rowCount!==1||oo.rowCount!==1)throw fail("ORDER_CANCEL_CONFLICT");
    await client.query("insert into platform_audit_events(actor_user_id,action,subject_type,subject_id,result,correlation_id,metadata_json) values($1,'student.commerce.order.cancelled','order',$2,'SUCCESS',$3,$4)",[buyer,orderId,randomUUID(),JSON.stringify({reason:"PAYTR_NOT_REQUESTED",paymentAttemptId:attempt.id})]);
    await client.query("commit");return {id:orderId,status:"CANCELLED",replay:false};
  }catch(error){await client.query("rollback").catch(()=>{});throw error;}
}

async function readOrderSummary(client,order,buyerUserId) {
  const saved=(await client.query(`
    select id,status,payment_method,currency,
           subtotal_minor,shipping_minor,total_minor,
           shipping_address_snapshot_json is not null
             as requires_shipping
    from orders
    where id=$1
      and buyer_user_id=$2
      and catalog_scope_snapshot='STUDENT_COMMERCE'
  `,[order.id,buyerUserId])).rows[0];

  if(!saved)
    throw Object.assign(
      new Error("ORDER_SUMMARY_UNAVAILABLE"),
      {status:503}
    );

  const items=(await client.query(`
    select title_snapshot as title,
           total_minor as "totalMinor",
           quantity,currency
    from order_items
    where order_id=$1
    order by created_at,id
  `,[saved.id])).rows.map(item=>({
    title:item.title,
    totalMinor:Number(item.totalMinor),
    quantity:Number(item.quantity),
    currency:item.currency
  }));

  if(!items.length)
    throw Object.assign(
      new Error("ORDER_SUMMARY_UNAVAILABLE"),
      {status:503}
    );

  const subtotalMinor=Number(saved.subtotal_minor);
  const shippingMinor=Number(saved.shipping_minor);
  const totalMinor=Number(saved.total_minor);

  if(
    ![subtotalMinor,shippingMinor,totalMinor]
      .every(n=>Number.isSafeInteger(n)&&n>=0) ||
    items.some(item=>
      !Number.isSafeInteger(item.totalMinor) ||
      item.totalMinor<0 ||
      item.currency!==saved.currency
    ) ||
    items.reduce((sum,item)=>sum+item.totalMinor,0)
      !==subtotalMinor ||
    subtotalMinor+shippingMinor!==totalMinor
  ) {
    throw Object.assign(
      new Error("ORDER_SUMMARY_AMOUNT_MISMATCH"),
      {status:503}
    );
  }

  return {
    id:saved.id,
    legalAccepted:await readPersistedLegalAcceptance(client,saved.id,buyerUserId),
    status:saved.status,
    paymentMethod:saved.payment_method,
    currency:saved.currency,
    subtotalMinor,
    shippingMinor,
    totalMinor,
    requiresShipping:saved.requires_shipping===true,
    items
  };
}
export default async function handler(req,res){const principal=await resolvePrincipal(headers(req));if(!principal)return json(res,401,{error:"UNAUTHENTICATED"});const denied=requirePermission(principal,"order.create");if(denied)return json(res,denied.status,denied.body);const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});const client=await pool.connect();try{if(req.method==="GET"){const url=new URL(req.url||"/","http://local");const orderId=String(url.searchParams.get("orderId")||"");if(!orderId)return json(res,400,{error:"ORDER_ID_REQUIRED"});const row=(await client.query("select id,status,payment_method,currency,subtotal_minor,shipping_minor,total_minor,shipping_address_snapshot_json is not null as requires_shipping from orders where id=$1 and buyer_user_id=$2 and catalog_scope_snapshot='STUDENT_COMMERCE'",[orderId,principal.user.id])).rows[0];if(!row)return json(res,404,{error:"ORDER_NOT_FOUND"});const items=(await client.query("select title_snapshot as title,total_minor as \"totalMinor\",quantity,currency from order_items where order_id=$1 order by created_at,id",[orderId])).rows.map(item=>({...item,totalMinor:Number(item.totalMinor),quantity:Number(item.quantity)}));const shipment=(await client.query("select s.id,s.status,s.carrier,s.tracking_number as \"trackingNumber\",s.tracking_url as \"trackingUrl\",d.dispatch_status as \"dispatchStatus\",d.provider_name as \"providerName\",d.provider_tracking_number as \"providerTrackingNumber\",d.provider_tracking_url as \"providerTrackingUrl\" from shipments s left join shipment_dispatches d on d.shipment_id=s.id where s.order_id=$1 limit 1",[orderId])).rows[0]||null;const draft=(await client.query("select reference from bank_transfer_checkout_drafts where student_order_id=$1 and buyer_user_id=$2",[row.id,principal.user.id])).rows[0];return json(res,200,{order:{bankReference:draft?.reference||null,id:row.id,legalAccepted:await readPersistedLegalAcceptance(client,row.id,principal.user.id),status:row.status,paymentMethod:row.payment_method,currency:row.currency,subtotalMinor:Number(row.subtotal_minor),shippingMinor:Number(row.shipping_minor),totalMinor:Number(row.total_minor),requiresShipping:row.requires_shipping===true,items,shipment}});}if(req.method!=="POST")return json(res,405,{error:"METHOD_NOT_ALLOWED"});const input=await read(req);if(input.action==="CANCEL_UNSTARTED_PAYTR"){
  if(!resolveTrustedOrigins().includes(String(req.headers.origin||""))||!/^application\/json(?:;|$)/i.test(String(req.headers["content-type"]||"")))return json(res,403,{error:"ORIGIN_NOT_ALLOWED"});
  const order=await cancelUnstartedPaytrOrder(client,principal.user.id,input.orderId);
  return json(res,200,{order});
}if(String(input.paymentMethod||"").toUpperCase()==="BANK_TRANSFER")return json(res,409,{error:"BANK_TRANSFER_NOTIFICATION_REQUIRED"});const runtime=paytrRuntime();if(String(input.paymentMethod||"").toUpperCase()==="PAYTR"&&!(runtime.configured&&runtime.returnUrlsConfigured&&(runtime.liveReady||paytrTestSettlementAllowed())))return json(res,409,{error:"PAYTR_CONFIG_REQUIRED"});const result=await createStudentCommerceOrder(client,principal,{...input,idempotencyKey:req.headers["idempotency-key"]||input.idempotencyKey});const orderSummary=await readOrderSummary(client,result.order,principal.user.id);return json(res,result.replay?200:201,{...result,orderSummary,devSettlementAvailable:devSettlementAllowed(req),checkoutState:result.providerConfigured?"PROVIDER_HANDOFF_REQUIRED":"PAYMENT_PROVIDER_NOT_CONFIGURED"});}catch(error){
    if(/^[0-9A-Z]{5}$/.test(String(error.code||""))){
      const name=String(error.constraint||error.table||"UNAVAILABLE");
      console.error("R412_DB_ERROR="+error.code+";"+(/^[A-Za-z0-9_]+$/.test(name)?name:"UNAVAILABLE"));
    }
    return json(res,error.status||409,{error:error.code||error.message||"STUDENT_ORDER_FAILED"});
  }finally{client.release();await pool.end();}}
