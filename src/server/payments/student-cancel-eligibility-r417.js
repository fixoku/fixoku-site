// R417: read-only UI eligibility, shared with the locked R412 cancellation path.
export function pristineAttempt(attempts,order){const attempt=attempts[0];return !(attempts.length!==1||attempt.status!=="CREATED"||attempt.token_status!=="NOT_REQUESTED"||attempt.review_required||Number(attempt.amount_minor)!==Number(order.total_minor)||attempt.currency!==order.currency||[attempt.token_requested_at,attempt.token_expires_at,attempt.token_ciphertext,attempt.token_iv,attempt.token_auth_tag,attempt.token_lease_id,attempt.token_lease_until,attempt.last_callback_status,attempt.last_callback_hash,attempt.provider_reference,attempt.provider_transaction_id,attempt.collected_amount_minor,attempt.verified_at,attempt.succeeded_at,attempt.failed_at,attempt.cancelled_at,attempt.last_error_code].some(v=>v!=null));}
export function pristineIntent(intents,order){const intent=intents[0];return !(intents.length!==1||intent.status!=="CREATED"||intent.provider!=null||intent.provider_reference!=null||intent.succeeded_at!=null||intent.failed_at!=null||intent.cancelled_at!=null||Number(intent.amount_minor)!==Number(order.total_minor)||intent.currency!==order.currency);}
export async function canCancelUnstartedPaytr(client,order){
 if(!order || order.status!=="PENDING_PAYMENT" || order.payment_method!=="PAYTR")return false;
 try {
 const attempts=(await client.query("select * from paytr_payment_attempts where order_kind='STUDENT_ORDER' and order_id=$1 order by id",[order.id])).rows;
 if(!pristineAttempt(attempts,order))return false;
 const intents=(await client.query("select * from payment_intents where order_id=$1",[order.id])).rows;
 if(!pristineIntent(intents,order))return false;
 const evidence=(await client.query("select exists(select 1 from payment_transactions where payment_intent_id=$2) or exists(select 1 from package_entitlements where source_order_id=$1) or exists(select 1 from shipments where order_id=$1) as found",[order.id,intents[0].id])).rows[0];
 return evidence?.found===false;
 }catch{return false;}
}
