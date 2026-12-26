// The two halves of a purchase: asking a seller what it wants, and paying it.
import crypto from "node:crypto";
import { listedInput } from "./sellers.mjs";
import { waitForTransfer } from "./settlement.mjs";
import { amountOf, paymentRequired, paymentResponse, paymentSignature } from "./x402.mjs";

const HEADERS = { "user-agent": "arrived/0.1", accept: "application/json" };

/** Sends one call: the endpoint, with the query and body the seller lists for it. */
export async function request(url, call, extraHeaders = {}) {
  const started = Date.now();
  const target = new URL(url);
  for (const [k, v] of Object.entries(call.query ?? {})) target.searchParams.set(k, String(v));
  const init = {
    method: call.method,
    headers: { ...HEADERS, ...(call.headers ?? {}), ...extraHeaders },
    signal: AbortSignal.timeout(60_000),
  };
  if (call.method !== "GET" && call.method !== "HEAD") {
    const body = call.body ?? {};
    if (typeof body === "string") {
      init.body = body;
    } else {
      init.headers["content-type"] ??= "application/json";
      init.body = JSON.stringify(body);
    }
  }
  const res = await fetch(target, init);
  const body = Buffer.from(await res.arrayBuffer());
  return { res, body, ms: Date.now() - started };
}

/**
 * The unpaid request. Uses the call it is given: the buyer's own, or the one
 * the seller lists. Without one, tries GET and then POST, and follows the
 * example call the 402 itself carries.
 */
export async function ask(url, listed) {
  if (listed) return { call: listed, ...(await request(url, listed)) };
  let last;
  for (const method of ["GET", "POST"]) {
    const call = { method, path: {}, query: {}, body: method === "POST" ? {} : null };
    last = { call, ...(await request(url, call)) };
    // A request for payment, or a free answer: no need to try another method.
    if (last.res.status === 402 || last.res.ok) break;
  }
  if (last.res.status === 402) {
    const required = paymentRequired(last.res.headers, last.body.toString("utf8"));
    const own = listedInput(required);
    if (own && own.method !== last.call.method) return { call: own, ...(await request(url, own)) };
    if (own) last.call = own;
  }
  return last;
}

/**
 * Pays `option` for the call that was asked, then looks for the transfer
 * on-chain whatever the seller answered. `scheme` is the stock x402 client
 * scheme, `server` a Soroban RPC client, `payer` the buying account, `used` the
 * transfers that already settled earlier purchases.
 */
export async function purchase({ scheme, server, payer, used }, url, asked, required, option) {
  const amount = amountOf(option);
  const startLedger = (await server.getLatestLedger()).sequence;
  const out = { start_ledger: startLedger };
  let paid;
  try {
    const { payload } = await scheme.createPaymentPayload(required.x402Version ?? 2, option);
    paid = await request(url, asked.call, { "payment-signature": paymentSignature(required, option, payload) });
  } catch (err) {
    out.error = `paying failed: ${err.message}`;
  }
  if (paid) {
    out.paid_status = paid.res.status;
    out.paid_ms = paid.ms;
    out.body = paid.body;
    out.body_bytes = paid.body.length;
    out.body_sha256 = crypto.createHash("sha256").update(paid.body).digest("hex");
    const receipt = paymentResponse(paid.res.headers);
    out.receipt = Boolean(receipt);
    out.receipt_tx = receipt?.transaction || null;
  }
  const transfer = await waitForTransfer(
    server,
    { asset: option.asset, from: payer, to: option.payTo, amount, startLedger },
    { receiptTx: out.receipt_tx, used, ...(paid ? {} : { tries: 3 }) },
  );
  out.payment_tx = transfer?.txHash || null;
  if (transfer && used) used.add(transfer.txHash);
  out.receipt_matches = out.receipt_tx ? out.receipt_tx === out.payment_tx : null;
  return out;
}
