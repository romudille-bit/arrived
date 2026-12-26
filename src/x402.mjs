// Reading x402 payment requests and receipts. No keys, no network.
import crypto from "node:crypto";

export const USDC_DECIMALS = 7; // USDC on Stellar

export const sha256 = (text) => crypto.createHash("sha256").update(text).digest();
export const hostOf = (url) => new URL(url).host.toLowerCase();
/** The registry key for a host. */
export const hostHash = (url) => sha256(hostOf(url));
/** The registry's record of which endpoint was bought: the URL without its query. */
export const resourceHash = (url) => {
  const u = new URL(url);
  return sha256(`${u.origin}${u.pathname}`);
};

const fromBase64Json = (value) => JSON.parse(Buffer.from(value, "base64").toString("utf8"));

/**
 * The payment request of a 402 response: the PAYMENT-REQUIRED header (x402 v2),
 * or the JSON body (v1). Returns null when the response carries neither.
 */
export function paymentRequired(headers, bodyText) {
  const header = headers.get("payment-required");
  if (header) {
    try { return fromBase64Json(header); } catch { /* fall through to the body */ }
  }
  try {
    const body = JSON.parse(bodyText);
    if (body && Array.isArray(body.accepts)) return body;
  } catch { /* not JSON */ }
  return null;
}

/** The option that pays in the `exact` scheme on the given Stellar network. */
export function stellarOption(required, network) {
  return (required?.accepts || []).find((a) => a.network === network && a.scheme === "exact") || null;
}

/** Amount an option asks for, in the asset's smallest unit. */
export function amountOf(option) {
  const raw = option.amount ?? option.maxAmountRequired;
  if (!/^\d+$/.test(String(raw))) throw new Error(`unreadable amount: ${raw}`);
  return BigInt(raw);
}

export const toUsdc = (units) => Number(units) / 10 ** USDC_DECIMALS;

/** The settlement receipt a seller returns with a paid response, or null. */
export function paymentResponse(headers) {
  const header = headers.get("payment-response") || headers.get("x-payment-response");
  if (!header) return null;
  try { return fromBase64Json(header); } catch { return null; }
}

/** The header value that carries a signed payment back to the seller. */
export function paymentSignature(required, option, payload) {
  const envelope = { x402Version: required.x402Version ?? 2, resource: required.resource, accepted: option, payload };
  return Buffer.from(JSON.stringify(envelope)).toString("base64");
}

export const OUTCOME = { delivered: 1, charged_not_delivered: 2, not_charged: 3 };
export const OUTCOME_NAME = Object.fromEntries(Object.entries(OUTCOME).map(([k, v]) => [v, k]));

/**
 * The delivery rule. A purchase is delivered when the payment settled on-chain
 * and a successful, non-empty response came back. A settled payment with any
 * other response is charged, not delivered. No settlement is not charged,
 * whatever the response was.
 */
export function classify({ settled, status, bodyBytes }) {
  if (!settled) return "not_charged";
  return status >= 200 && status < 300 && bodyBytes > 0 ? "delivered" : "charged_not_delivered";
}

/** How long a seller that answered as if paid is given to settle on-chain. */
export const SETTLE_GRACE_SECS = 300;

/**
 * The outcome to record, or "pending" when it is too early to say. A seller
 * that answered successfully, or returned a receipt, may settle a little after
 * it answers. Until the grace period is over, a missing transfer is not
 * written down as "not charged".
 */
export function resolveOutcome({ settled, status, bodyBytes, receiptTx = null, ageSecs = Infinity, graceSecs = SETTLE_GRACE_SECS }) {
  if (settled) return classify({ settled, status, bodyBytes });
  const mayStillSettle = (status >= 200 && status < 300) || Boolean(receiptTx);
  return mayStillSettle && ageSecs < graceSecs ? "pending" : "not_charged";
}
