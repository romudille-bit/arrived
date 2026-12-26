// The library: a fetch that asks the delivery registry before it pays.
//
//   import { arrived } from "arrived";
//   const client = arrived({ payerSecret: process.env.ARRIVED_PAYER_SECRET });
//   const result = await client.fetch("https://seller.example/api/quote");
//   if (result.refused) console.log(result.reason);
//   else console.log(result.status, result.body.toString());
import { toCall } from "./args.mjs";
import { purchase } from "./buy.mjs";
import { config } from "./config.mjs";
import { inspect } from "./gate.mjs";
import { Registry } from "./registry.mjs";
import { newServer } from "./settlement.mjs";

export { decide } from "./gate.mjs";
export { Registry } from "./registry.mjs";

/**
 * Options: network ("stellar:pubnet" or "stellar:testnet"), payerSecret,
 * maxPerCall (USDC), maxAgeSecs, rpcUrl, registry. Each falls back to the
 * environment and then to the defaults in config.mjs. Reading needs no key.
 */
export function arrived(options = {}) {
  const cfg = config(options);
  const registry = new Registry({ rpcUrls: cfg.rpcUrls, passphrase: cfg.passphrase, contractId: cfg.registry });
  let buyer; // the signer is loaded on the first payment, so reading works without it

  /** What the registry says about the seller behind `url`. Pays nothing. */
  async function status(url, init) {
    const info = await inspect(cfg, registry, url, toCall(init));
    return {
      pay: info.pay,
      reason: info.reason,
      host: info.host,
      payTo: info.payTo ?? null,
      priceUsdc: info.amountUsdc ?? null,
      checks: info.status ?? null,
    };
  }

  /**
   * Makes the request. An endpoint that asks for no payment is passed through.
   * One that does is paid only when its seller has a recent delivery on record
   * and the price is within maxPerCall; otherwise nothing is signed and the
   * result says why. `init` takes method, body, query and headers.
   */
  async function guardedFetch(url, init) {
    const info = await inspect(cfg, registry, url, toCall(init));
    const seller = { host: info.host, payTo: info.payTo ?? null, priceUsdc: info.amountUsdc ?? null };
    if (info.asked.res.status !== 402) {
      return { refused: false, paid: false, status: info.asked.res.status, headers: info.asked.res.headers, body: info.asked.body, seller };
    }
    if (!info.pay) return { refused: true, paid: false, reason: info.reason, seller };
    if (info.amountUsdc > cfg.maxPerCall) {
      return { refused: true, paid: false, reason: `the price is over the per-call limit of ${cfg.maxPerCall} USDC`, seller };
    }
    if (!cfg.payerSecret) throw new Error("a payer secret is required to pay (payerSecret or ARRIVED_PAYER_SECRET)");
    if (!buyer) {
      const { createEd25519Signer } = await import("@x402/stellar");
      const { ExactStellarScheme } = await import("@x402/stellar/exact/client");
      const signer = createEd25519Signer(cfg.payerSecret, cfg.network);
      buyer = { scheme: new ExactStellarScheme(signer, { url: cfg.rpcUrl }), server: newServer(cfg.rpcUrl), payer: signer.address };
    }
    const bought = await purchase(buyer, url, info.asked, info.required, info.option);
    return {
      refused: false,
      paid: Boolean(bought.payment_tx),
      status: bought.paid_status ?? null,
      body: bought.body ?? null,
      paymentTx: bought.payment_tx,
      error: bought.error ?? null,
      seller,
    };
  }

  return { status, fetch: guardedFetch, registry, network: cfg.network };
}
