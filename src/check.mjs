// Buys once from each Stellar x402 seller and records what happened.
//   npm run check:dry      unpaid: is the seller up, what does it ask for (no key)
//   npm run check          paid, under ARRIVED_MAX_PER_CALL / ARRIVED_MAX_PER_RUN
//   npm run check -- --only host1,host2
//   npm run check -- --url https://seller.example/paid   one endpoint, listed or not
// A paid check signs with the stock @x402/stellar client. Response bodies are
// never stored, only their size and SHA-256.
import fs from "node:fs";
import { createEd25519Signer, getUsdcAddress } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { config } from "./config.mjs";
import { Registry } from "./registry.mjs";
import { ask, purchase } from "./buy.mjs";
import { findTransfers, newServer, pickTransfer } from "./settlement.mjs";
import {
  amountOf, hostHash, hostOf, paymentRequired, resolveOutcome, resourceHash, stellarOption, toUsdc,
} from "./x402.mjs";

const args = process.argv.slice(2);
const DRY = args.includes("--dry");
const ONLY = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const URL_ARG = args.includes("--url") ? args[args.indexOf("--url") + 1] : null;

// Sets the row's outcome, or marks it pending: the seller answered as if paid
// and no transfer has been found yet. A pending row is not recorded and not
// bought again; a later run looks for the transfer once more.
function settle(row) {
  const outcome = resolveOutcome({
    settled: Boolean(row.payment_tx),
    status: row.paid_status ?? 0,
    bodyBytes: row.body_bytes ?? 0,
    receiptTx: row.receipt_tx,
    ageSecs: (Date.now() - Date.parse(row.checked_at)) / 1000,
  });
  if (outcome === "pending") {
    row.pending = "answered as if paid, no transfer found yet";
    delete row.outcome;
  } else {
    row.outcome = outcome;
    delete row.pending;
  }
}

// Looks again for the transfer of a pending row.
async function resolvePending(ctx, row) {
  const transfers = await findTransfers(ctx.server, {
    asset: ctx.usdc, from: ctx.payer, to: row.pay_to, amount: BigInt(row.amount), startLedger: row.start_ledger,
  });
  const found = pickTransfer(transfers, { receiptTx: row.receipt_tx, used: ctx.used });
  if (found) {
    row.payment_tx = found.txHash;
    row.receipt_matches = row.receipt_tx ? row.receipt_tx === found.txHash : null;
    ctx.used.add(found.txHash);
    ctx.spent += row.amount_usdc;
  }
  settle(row);
}

// Writes one check to the registry. A row that already has its record is left alone.
async function recordRow(ctx, row) {
  if (!ctx.registry || !ctx.cfg.adminSecret || !row.outcome || row.record_tx) return;
  delete row.record_error;
  try {
    row.record_tx = await ctx.registry.record(ctx.cfg.adminSecret, {
      payTo: row.pay_to,
      hostHash: hostHash(row.url),
      resourceHash: resourceHash(row.url),
      outcome: row.outcome,
      receipt: row.receipt ?? false,
      amount: BigInt(row.amount),
      paymentTx: row.payment_tx,
    });
  } catch (err) {
    row.record_error = err.message;
  }
}

async function checkOne(seller, ctx) {
  const { url } = seller.target;
  const row = { host: seller.host, url, checked_at: new Date().toISOString() };
  let asked;
  try {
    asked = await ask(url, seller.target.input);
  } catch (err) {
    return { ...row, unpaid_status: null, error: `unreachable: ${err.message}` };
  }
  row.method = asked.call.method;
  row.listed_call = Boolean(seller.target.input);
  row.unpaid_status = asked.res.status;
  row.unpaid_ms = asked.ms;
  if (asked.res.status !== 402) return { ...row, error: "did not ask for payment" };

  const required = paymentRequired(asked.res.headers, asked.body.toString("utf8"));
  const option = stellarOption(required, ctx.cfg.network);
  if (!option) return { ...row, error: `no exact option on ${ctx.cfg.network}` };
  const amount = amountOf(option);
  row.pay_to = option.payTo;
  row.amount = amount.toString();
  row.amount_usdc = toUsdc(amount);
  row.fees_sponsored = Boolean(option.extra?.areFeesSponsored);
  if (option.asset !== ctx.usdc) return { ...row, error: `asks for an asset that is not USDC: ${option.asset}` };
  if (DRY) return row;

  if (row.amount_usdc > ctx.cfg.maxPerCall) return { ...row, skipped: `price is over the per-call limit of ${ctx.cfg.maxPerCall}` };
  if (ctx.spent + row.amount_usdc > ctx.cfg.maxPerRun) return { ...row, skipped: `would pass the run limit of ${ctx.cfg.maxPerRun}` };

  const { body: _body, ...bought } = await purchase(ctx, url, asked, required, option);
  Object.assign(row, bought);
  if (row.payment_tx) ctx.spent += row.amount_usdc;
  settle(row);
  await recordRow(ctx, row);
  return row;
}

const cfg = config();
const sellers = URL_ARG
  ? [{ host: hostOf(URL_ARG), target: { url: URL_ARG } }]
  : JSON.parse(fs.readFileSync(cfg.sellersFile, "utf8")).hosts
    .filter((h) => h.target && (!ONLY || ONLY.includes(h.host)));
const ctx = { cfg, spent: 0, usdc: getUsdcAddress(cfg.network), server: newServer(cfg.rpcUrl) };
if (!DRY) {
  if (!cfg.payerSecret) { console.error("ARRIVED_PAYER_SECRET is required for a paid check; try `npm run check:dry`"); process.exit(2); }
  const signer = createEd25519Signer(cfg.payerSecret, cfg.network);
  ctx.payer = signer.address;
  ctx.scheme = new ExactStellarScheme(signer, { url: cfg.rpcUrl });
  if (cfg.registry) ctx.registry = new Registry({ rpcUrls: cfg.rpcUrls, passphrase: cfg.passphrase, contractId: cfg.registry, inclusionFee: cfg.inclusionFee });
}

// One file per day and mode. A run that stops early picks up where it left off:
// sellers already in today's file are not bought from twice.
const today = new Date().toISOString().slice(0, 10);
const file = DRY ? "data/dry-run.json" : `data/checks-${cfg.network.split(":")[1]}-${today}.json`;
const previous = !DRY && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
const rows = previous?.rows ?? [];
ctx.spent = previous?.spent_usdc ?? 0;
const done = new Set(rows.filter((r) => r.outcome || r.pending).map((r) => r.url));
ctx.used = new Set(rows.map((r) => r.payment_tx).filter(Boolean));

const save = () => {
  const run = {
    ran_at: previous?.ran_at ?? new Date().toISOString(),
    network: cfg.network,
    mode: DRY ? "dry" : "paid",
    payer: ctx.payer ?? null,
    registry: ctx.registry?.contractId ?? null,
    spent_usdc: Number(ctx.spent.toFixed(7)),
    rows,
  };
  fs.writeFileSync(file, JSON.stringify(run, null, 2) + "\n");
};

// Purchases made earlier today that could not be settled yet: look again.
for (const row of DRY ? [] : rows) {
  if (!row.pending || (ONLY && !ONLY.includes(row.host))) continue;
  await resolvePending(ctx, row);
  save();
  console.log(`${row.host.padEnd(42)} ${row.outcome ?? "still pending; run again in a few minutes"}`);
}

// Checks bought earlier today whose record did not get written: write them now,
// without buying again.
for (const row of rows) {
  if (!row.outcome || row.record_tx || !ctx.registry || !cfg.adminSecret) continue;
  if (ONLY && !ONLY.includes(row.host)) continue;
  await recordRow(ctx, row);
  save();
  console.log(`${row.host.padEnd(42)} record ${row.record_tx ? `written  ${row.record_tx.slice(0, 12)}…` : `failed: ${row.record_error}`}`);
}

for (const seller of sellers) {
  if (done.has(seller.target.url)) continue;
  const row = await checkOne(seller, ctx);
  const at = rows.findIndex((r) => r.url === row.url);
  if (at === -1) rows.push(row); else rows[at] = row;
  save();
  const what = row.outcome || row.pending || row.skipped || row.error || `asks ${row.amount_usdc} USDC (${row.method})`;
  console.log(`${row.host.padEnd(42)} ${what}${row.payment_tx ? `  ${row.payment_tx.slice(0, 12)}…` : ""}`);
}
save();
console.log(`\nsaved ${file}` + (DRY ? "" : `, spent ${Number(ctx.spent.toFixed(7))} USDC so far today`));
