#!/usr/bin/env node
// arrived: pay a Stellar x402 seller only if it has delivered before.
//
//   arrived list           every known seller, as the registry sees it (no key)
//   arrived status <url>   what the registry knows about the seller (no key)
//   arrived pay <url>      pay, but only a seller with a recent delivery on record
//
// status and pay make the seller's own example call unless --method or --data
// says otherwise.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../src/args.mjs";
import { config } from "../src/config.mjs";
import { decide, inspect } from "../src/gate.mjs";
import { Registry } from "../src/registry.mjs";
import { hostHash } from "../src/x402.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const USAGE = `usage:
  arrived list
  arrived status <url> [--method GET|POST] [--data JSON]
  arrived pay <url> [--method GET|POST] [--data JSON] [--out file] [--quiet]`;
const day = (secs) => (secs ? new Date(secs * 1000).toISOString().slice(0, 10) : "never");

function describe(cfg, info) {
  console.log(`seller   ${info.host}`);
  if (info.payTo) console.log(`paid to  ${info.payTo}`);
  if (info.amountUsdc != null) console.log(`price    ${info.amountUsdc} USDC on ${cfg.network}`);
  const s = info.status;
  if (s) {
    console.log(`checks   ${s.delivered} delivered, ${s.chargedNotDelivered} charged and not delivered, ${s.notCharged} not charged`);
    console.log(`latest   ${s.last.outcome} on ${day(s.last.checkedAt)}` +
      (s.last.outcome === "not_charged" ? "" : `  ${cfg.explorer}/tx/${s.last.paymentTx}`));
  }
  console.log(`${info.pay ? "PAY     " : "REFUSE  "} ${info.reason}`);
}

async function list(cfg, registry) {
  const sellers = JSON.parse(fs.readFileSync(path.join(ROOT, cfg.sellersFile), "utf8")).hosts.filter((h) => h.target);
  const now = Math.floor(Date.now() / 1000);
  console.log(`registry ${cfg.registry} on ${cfg.network}\n`);
  // A few at a time: quick, and gentle on a public RPC server.
  for (let i = 0; i < sellers.length; i += 6) {
    const batch = sellers.slice(i, i + 6);
    const statuses = await Promise.all(batch.map((h) => registry.seller(h.target.payTo, hostHash(h.target.url))));
    batch.forEach((h, j) => {
      const d = decide(statuses[j], now, cfg.maxAgeSecs);
      console.log(`${d.pay ? "PAY   " : "REFUSE"} ${h.host.padEnd(40)} ${d.reason}`);
    });
  }
}

async function pay(cfg, url, info, flags) {
  if (!cfg.payerSecret) { console.error("\nARRIVED_PAYER_SECRET is required to pay"); return 2; }
  if (info.amountUsdc > cfg.maxPerCall) {
    console.error(`\nprice is over ARRIVED_MAX_PER_CALL (${cfg.maxPerCall} USDC); nothing was paid`);
    return 3;
  }
  // Loaded here so that `status` and `list` work without the signer.
  const { createEd25519Signer } = await import("@x402/stellar");
  const { ExactStellarScheme } = await import("@x402/stellar/exact/client");
  const { purchase } = await import("../src/buy.mjs");
  const { newServer } = await import("../src/settlement.mjs");
  const signer = createEd25519Signer(cfg.payerSecret, cfg.network);
  const bought = await purchase(
    { scheme: new ExactStellarScheme(signer, { url: cfg.rpcUrl }), server: newServer(cfg.rpcUrl), payer: signer.address },
    url, info.asked, info.required, info.option,
  );
  console.log(`\nanswer   HTTP ${bought.paid_status ?? "none"}, ${bought.body_bytes ?? 0} bytes`);
  console.log(`payment  ${bought.payment_tx ? `${cfg.explorer}/tx/${bought.payment_tx}` : "no transfer found on-chain"}`);
  if (bought.error) console.log(`error    ${bought.error}`);
  if (bought.body && flags.out) fs.writeFileSync(flags.out, bought.body);
  else if (bought.body && !flags.quiet) console.log(`\n${bought.body.toString("utf8").slice(0, 2000)}`);
  return bought.paid_status >= 200 && bought.paid_status < 300 ? 0 : 1;
}

// Exit codes: 0 PAY (or paid and answered), 3 REFUSE, 2 usage or settings, 1 anything that went wrong.
async function main() {
  const { command, url, flags, call } = parseArgs(process.argv.slice(2));
  if (!["status", "list", "pay"].includes(command) || (command !== "list" && !url)) {
    console.log(USAGE);
    return 2;
  }
  const cfg = config();
  if (!cfg.registry) {
    console.error(`no registry is set for ${cfg.network}; set ARRIVED_REGISTRY`);
    return 2;
  }
  const registry = new Registry({ rpcUrls: cfg.rpcUrls, passphrase: cfg.passphrase, contractId: cfg.registry });
  if (command === "list") {
    await list(cfg, registry);
    return 0;
  }
  const info = await inspect(cfg, registry, url, call);
  describe(cfg, info);
  if (command === "status" || !info.pay) return info.pay ? 0 : 3;
  return pay(cfg, url, info, flags);
}

// Piped into `head` or a closed pager: stop quietly.
process.stdout.on("error", (err) => process.exit(err.code === "EPIPE" ? 0 : 1));

main().then(
  (code) => process.exit(code),
  (err) => {
    // One line, not a stack trace: most failures here are a seller or a server that cannot be reached.
    console.error(`error: ${err.cause?.message ? `${err.message} (${err.cause.message})` : err.message}`);
    process.exit(1);
  },
);
