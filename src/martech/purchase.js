import { pushEvent } from "./events.js";

const STORAGE_KEY = "fixoku_reported_purchases";

function readReported(storage) {
  try {
    const value = JSON.parse(storage?.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Sends one GA4/Ads `purchase` per order, only after the server confirmed
 * the order as PAID. A browser refresh or a second tab does not count twice.
 */
export function reportPurchaseOnce({ orderId, amountMinor, buyer = "student", currency = "TRY" } = {}, target = globalThis) {
  if (typeof orderId !== "string" || !orderId) return false;
  const storage = target?.localStorage;
  const reported = readReported(storage);
  if (reported.includes(orderId)) return false;
  const value = Number.isSafeInteger(amountMinor) && amountMinor > 0 ? amountMinor / 100 : undefined;
  const result = pushEvent(
    "purchase",
    { transaction_id: orderId, event_id: `purchase-${orderId}`, currency, value, user_type: buyer === "trainer" ? "trainer" : "student", payment_type: "card" },
    { target, onceKey: `purchase:${orderId}` },
  );
  if (!result.pushed) return false;
  try { storage?.setItem(STORAGE_KEY, JSON.stringify([...reported, orderId].slice(-50))); } catch { /* blocked storage */ }
  return true;
}
