// The rule the client pays by: only a seller whose latest paid check delivered,
// recently enough. Everything else is refused, including sellers nobody checked.
import { getUsdcAddress } from "@x402/stellar";
import { ask } from "./buy.mjs";
import { amountOf, hostHash, hostOf, paymentRequired, stellarOption, toUsdc } from "./x402.mjs";

/** Turns a registry status into a decision. Pure, so it can be tested. */
export function decide(status, nowSecs, maxAgeSecs) {
  if (!status) return { pay: false, reason: "no paid check of this seller is on record" };
  const age = nowSecs - status.last.checkedAt;
  const days = Math.max(0, Math.floor(age / 86_400));
  if (status.last.outcome !== "delivered") {
    const what = status.last.outcome === "charged_not_delivered"
      ? "took the payment and did not deliver"
      : "did not complete the purchase";
    return { pay: false, reason: `the latest check, ${days} days ago, found the seller ${what}` };
  }
  if (age > maxAgeSecs) {
    return { pay: false, reason: `the last delivery on record is ${days} days old` };
  }
  const count = status.delivered === 1 ? "1 delivery" : `${status.delivered} deliveries`;
  return { pay: true, reason: `delivered when checked ${days} days ago (${count} on record)` };
}

/**
 * Asks the seller for its price, then asks the registry about the seller.
 * `call` is the buyer's own request (method, query, body, headers); without
 * one the seller's example call is used. Returns everything paying needs,
 * plus the decision.
 */
export async function inspect(cfg, registry, url, call = null) {
  const asked = await ask(url, call);
  const base = { url, host: hostOf(url), asked };
  if (asked.res.status !== 402) {
    return { ...base, pay: false, reason: `the endpoint answered ${asked.res.status} and asked for no payment` };
  }
  const required = paymentRequired(asked.res.headers, asked.body.toString("utf8"));
  const option = stellarOption(required, cfg.network);
  if (!option) return { ...base, pay: false, reason: `the seller does not take the exact scheme on ${cfg.network}` };
  const info = { ...base, required, option, payTo: option.payTo, amountUsdc: toUsdc(amountOf(option)) };
  if (option.asset !== getUsdcAddress(cfg.network)) {
    return { ...info, pay: false, reason: `the seller asks for an asset that is not USDC (${option.asset})` };
  }
  const status = await registry.seller(option.payTo, hostHash(url));
  return { ...info, status, ...decide(status, Math.floor(Date.now() / 1000), cfg.maxAgeSecs) };
}
