// Finds the on-chain USDC transfer that settled a payment, independently of
// anything the seller says.
import { Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

/**
 * Every `transfer(from, to)` event of `asset` for exactly `amount`, from
 * `startLedger` on, as { txHash, ledger }.
 */
export async function findTransfers(server, { asset, from, to, amount, startLedger }) {
  const topics = [[
    xdr.ScVal.scvSymbol("transfer").toXDR("base64"),
    new Address(from).toScVal().toXDR("base64"),
    new Address(to).toScVal().toXDR("base64"),
    "**",
  ]];
  const res = await server.getEvents({
    startLedger,
    filters: [{ type: "contract", contractIds: [asset], topics }],
    limit: 50,
  });
  return (res.events ?? [])
    .filter((ev) => transferAmount(scValToNative(ev.value)) === BigInt(amount))
    .map((ev) => ({ txHash: ev.txHash, ledger: ev.ledger }));
}

/**
 * Which of the matching transfers settled this purchase. Two purchases from the
 * same payee at the same price look alike on-chain, so a transfer that already
 * settled an earlier purchase (`used`) is never counted again, and the one the
 * seller's receipt names is preferred when it is really there.
 */
export function pickTransfer(transfers, { receiptTx = null, used = new Set() } = {}) {
  const fresh = transfers.filter((t) => !used.has(t.txHash));
  return fresh.find((t) => t.txHash === receiptTx) ?? fresh[0] ?? null;
}

/** A transfer event's value is the amount, or a map that holds it. */
export function transferAmount(value) {
  if (typeof value === "bigint") return value;
  if (value && typeof value === "object" && typeof value.amount === "bigint") return value.amount;
  return null;
}

/** Polls for the transfer; settlement can land a few ledgers after the response. */
export async function waitForTransfer(server, query, { tries = 8, delayMs = 2500, receiptTx, used } = {}) {
  for (let i = 0; i < tries; i++) {
    const found = pickTransfer(await findTransfers(server, query), { receiptTx, used });
    // With a receipt in hand, give the named transaction time to show up
    // before settling for another match.
    if (found && (!receiptTx || found.txHash === receiptTx || i === tries - 1)) return found;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return null;
}

export const newServer = (rpcUrl) => new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
