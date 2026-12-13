import { pushEvent } from "./events.js";

// FIXOKU: visits that arrive from an AI assistant (ChatGPT, Perplexity, Gemini,
// Copilot, Claude, ...) are reported once per session as the `ai_referral`
// event, after analytics consent. The platform is also kept for the session so
// later events (tests, leads, purchases) carry `ai_platform` as well.
//
// What can be known: the assistant (from the referrer host or utm_source), the
// landing page and, only when the assistant passes it in the link, a search
// phrase (utm_term / q / query / prompt). Most assistants do not send the
// user's question, so `ai_query` is usually empty.

export const AI_SESSION_KEY = "fixoku_ai_referral";

const AI_PLATFORMS = [
  { name: "ChatGPT", hosts: ["chatgpt.com", "chat.openai.com", "openai.com"], utm: ["chatgpt", "chatgpt.com", "openai", "chat.openai.com"] },
  { name: "Perplexity", hosts: ["perplexity.ai"], utm: ["perplexity", "perplexity.ai"] },
  { name: "Gemini", hosts: ["gemini.google.com", "bard.google.com"], utm: ["gemini", "bard", "gemini.google.com"] },
  { name: "Microsoft Copilot", hosts: ["copilot.microsoft.com", "copilot.cloud.microsoft", "edgeservices.bing.com"], utm: ["copilot", "copilot.microsoft.com", "bing_chat"] },
  { name: "Claude", hosts: ["claude.ai"], utm: ["claude", "claude.ai", "anthropic"] },
  { name: "DeepSeek", hosts: ["chat.deepseek.com", "deepseek.com"], utm: ["deepseek"] },
  { name: "Grok", hosts: ["grok.com", "x.ai"], utm: ["grok"] },
  { name: "Meta AI", hosts: ["meta.ai"], utm: ["meta.ai", "metaai"] },
  { name: "Mistral Le Chat", hosts: ["chat.mistral.ai"], utm: ["mistral", "lechat"] },
  { name: "You.com", hosts: ["you.com"], utm: ["you.com"] },
  { name: "Phind", hosts: ["phind.com"], utm: ["phind"] },
  { name: "Poe", hosts: ["poe.com"], utm: ["poe"] },
  { name: "Qwen", hosts: ["chat.qwen.ai", "tongyi.aliyun.com"], utm: ["qwen"] },
  { name: "Kimi", hosts: ["kimi.com", "kimi.moonshot.cn"], utm: ["kimi"] },
];

const QUERY_PARAMS = ["utm_term", "q", "query", "prompt", "search"];

function hostMatches(host, candidate) {
  return host === candidate || host.endsWith(`.${candidate}`);
}

function safeUrl(value) {
  try { return value ? new URL(value) : null; } catch { return null; }
}

function trimQuery(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 100) : "";
}

/** Pure detection, exported for tests: returns null when the visit is not from an AI assistant. */
export function detectAiReferral({ referrer = "", href = "", ownHost = "" } = {}) {
  const landing = safeUrl(href);
  const ref = safeUrl(referrer);
  const refHost = ref?.hostname?.toLowerCase().replace(/^www\./, "") || "";
  const utmSource = (landing?.searchParams.get("utm_source") || "").toLowerCase().trim();
  if (refHost && ownHost && hostMatches(refHost, ownHost.replace(/^www\./, "")) && !utmSource) return null;

  let platform = null;
  let matchedBy = "";
  if (refHost) {
    platform = AI_PLATFORMS.find((item) => item.hosts.some((host) => hostMatches(refHost, host))) || null;
    if (platform) matchedBy = "referrer";
  }
  if (!platform && utmSource) {
    platform = AI_PLATFORMS.find((item) => item.utm.includes(utmSource) || item.hosts.some((host) => hostMatches(utmSource, host))) || null;
    if (platform) matchedBy = "utm_source";
  }
  if (!platform) return null;

  let query = "";
  for (const key of QUERY_PARAMS) {
    query = trimQuery(landing?.searchParams.get(key)) || trimQuery(ref?.searchParams.get(key));
    if (query) break;
  }

  return {
    ai_platform: platform.name,
    ai_referrer_host: matchedBy === "referrer" ? refHost : utmSource,
    ai_matched_by: matchedBy,
    ai_landing_page: landing?.pathname || "/",
    ai_query: query || "(gönderilmedi)",
    ai_query_available: query ? "yes" : "no",
  };
}

function readSession(storage) {
  try { return JSON.parse(storage?.getItem(AI_SESSION_KEY) || "null"); } catch { return null; }
}

function writeSession(storage, value) {
  try { storage?.setItem(AI_SESSION_KEY, JSON.stringify(value)); } catch { /* blocked storage */ }
}

/** The AI platform of the current session, or "" (used to tag later events). */
export function currentAiPlatform(storage = globalThis.sessionStorage) {
  return readSession(storage)?.ai_platform || "";
}

function flush(target, storage) {
  const state = readSession(storage);
  if (!state || state.sent) return false;
  const { sent: _sent, ...params } = state;
  const result = pushEvent("ai_referral", params, { target, onceKey: "ai_referral" });
  if (result.pushed) writeSession(storage, { ...state, sent: true });
  return result.pushed;
}

export function installAiReferralTracking(target = globalThis) {
  if (!target?.document || target.__fixokuAiReferralInstalled) return false;
  target.__fixokuAiReferralInstalled = true;
  const storage = target.sessionStorage;
  if (!readSession(storage)) {
    const detected = detectAiReferral({
      referrer: target.document.referrer,
      href: target.location?.href,
      ownHost: target.location?.hostname?.toLowerCase() || "",
    });
    if (!detected) return false;
    writeSession(storage, { ...detected, sent: false });
  }
  // Sent now if analytics consent exists, otherwise as soon as it is given.
  if (!flush(target, storage)) {
    target.addEventListener?.("fixoku:consent-updated", () => flush(target, storage));
  }
  return true;
}

if (typeof window !== "undefined") installAiReferralTracking(window);
