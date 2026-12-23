#!/usr/bin/env node
// arrived: pay a Stellar x402 seller only if it has delivered before.
//
//   arrived status <url>   what the registry knows about the seller (no key)
//   arrived list           every known seller, as the registry sees it (no key)
//   arrived pay <url>      pay, but only a seller with a recent delivery on record
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../src/config.mjs";
import { inspect, decide } from "../src/gate.mjs";
import { Registry } from "../src/registry.mjs";
import { hostHash } from "../src/x402.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [command, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((a) => a.startsWith("--")));
const url = rest.find((a) => !a.startsWith("--"));

const usage = () => {
  console.log("usage: arrived status <url> | arrived list | arrived pay <url> [--out file]");
  process.exit(2);
};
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

const cfg = config();
if (!["status", "list", "pay"].includes(command)) usage();
if (!cfg.registry) {
  console.error(`no registry is deployed on ${cfg.network} yet; set ARRIVED_NETWORK=stellar:testnet or ARRIVED_REGISTRY`);
  process.exit(2);
}
const registry = new Registry({ rpcUrl: cfg.rpcUrl, passphrase: cfg.passphrase, contractId: cfg.registry });

if (command === "list") {
  const sellers = JSON.parse(fs.readFileSync(path.join(ROOT, cfg.sellersFile), "utf8")).hosts.filter((h) => h.target);
  const now = Math.floor(Date.now() / 1000);
  console.log(`registry ${cfg.registry} on ${cfg.network}\n`);
  for (const h of sellers) {
    const status = await registry.seller(h.target.payTo, hostHash(h.target.url));
    const d = decide(status, now, cfg.maxAgeSecs);
    console.log(`${d.pay ? "PAY   " : "REFUSE"} ${h.host.padEnd(40)} ${d.reason}`);
  }
  process.exit(0);
}

if (!url) usage();
const info = await inspect(cfg, registry, url);
describe(cfg, info);
if (command === "status") process.exit(info.pay ? 0 : 3);
if (!info.pay) process.exit(3);

// Paying. Loaded here so that `status` and `list` work without the signer.
if (!cfg.payerSecret) { console.error("\nARRIVED_PAYER_SECRET is required to pay"); process.exit(2); }
if (info.amountUsdc > cfg.maxPerCall) {
  console.error(`\nprice is over ARRIVED_MAX_PER_CALL (${cfg.maxPerCall} USDC); nothing was paid`);
  process.exit(3);
}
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
const outFlag = rest.indexOf("--out");
if (bought.body && outFlag !== -1) fs.writeFileSync(rest[outFlag + 1], bought.body);
else if (bought.body && !flags.has("--quiet")) console.log(`\n${bought.body.toString("utf8").slice(0, 2000)}`);
process.exit(bought.paid_status >= 200 && bought.paid_status < 300 ? 0 : 1);
