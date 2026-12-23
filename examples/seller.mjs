// A tiny x402 seller on Stellar testnet, for trying the client against a
// seller that delivers and one that does not.
//
//   node examples/seller.mjs honest   # port 4021: takes the payment, returns a quote
//   node examples/seller.mjs empty    # port 4022: takes the payment, returns nothing
//
// It settles through the "Built on Stellar" testnet facilitator. A facilitator
// key is only needed when someone actually pays; one is requested on first use
// unless SELLER_FACILITATOR_KEY is set. Testnet only: no real money moves.
import http from "node:http";
import { getUsdcAddress } from "@x402/stellar";

const NETWORK = "stellar:testnet";
const FACILITATOR = process.env.SELLER_FACILITATOR_URL || "https://channels.openzeppelin.com/x402/testnet";
const KEY_URL = "https://channels.openzeppelin.com/testnet/gen";
const SELLERS = {
  // Each seller is paid at its own testnet account, so the registry tells them apart.
  honest: { port: 4021, payTo: "GC7F5ZMZKSKWFX5L3VW5WH6HNYCIOT3WANSYA3QGCCLSZG7BDQ6BCHXL" },
  empty: { port: 4022, payTo: "GCFGS537JZ5QTZUPMWNP4C6KDTUS7YBDWNWILI4FYXIKRV5WNHSU2MI7" },
};

const mode = process.argv[2];
const seller = SELLERS[mode];
if (!seller) { console.error("usage: node examples/seller.mjs honest|empty"); process.exit(2); }
const port = Number(process.env.PORT || seller.port);
const payTo = process.env.SELLER_PAY_TO || seller.payTo;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const requirements = {
  scheme: "exact",
  network: NETWORK,
  amount: "10000", // 0.001 USDC
  asset: getUsdcAddress(NETWORK),
  payTo,
  maxTimeoutSeconds: 300,
  extra: { areFeesSponsored: true },
};

let facilitatorKey = process.env.SELLER_FACILITATOR_KEY || "";
async function facilitator(path, paymentPayload) {
  if (!facilitatorKey) {
    const made = await (await fetch(KEY_URL)).json();
    facilitatorKey = made.apiKey || made.api_key || made.key;
    if (!facilitatorKey) throw new Error("could not get a facilitator key");
  }
  const res = await fetch(`${FACILITATOR}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${facilitatorKey}` },
    body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements: requirements }),
  });
  return res.json();
}

http.createServer(async (req, res) => {
  const url = `http://${req.headers.host}${req.url}`;
  if (req.method !== "GET" || !req.url.startsWith("/quote")) {
    res.writeHead(404).end();
    return;
  }
  const header = req.headers["payment-signature"];
  if (!header) {
    const required = {
      x402Version: 2,
      error: "payment required",
      resource: { url, description: "A quote of the day", mimeType: "application/json" },
      accepts: [requirements],
    };
    res.writeHead(402, { "content-type": "application/json", "payment-required": b64(required) });
    res.end(JSON.stringify(required));
    return;
  }
  try {
    const payment = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    const verified = await facilitator("/verify", payment);
    if (!verified.isValid) {
      res.writeHead(402, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "payment not valid", reason: verified.invalidReason }));
      return;
    }
    const settled = await facilitator("/settle", payment);
    if (!settled.success) {
      res.writeHead(402, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "payment not settled", reason: settled.errorReason }));
      return;
    }
    const headers = { "payment-response": b64(settled) };
    console.log(`${mode}: paid ${settled.transaction}`);
    if (mode === "empty") {
      // The seller this example exists for: paid, and nothing comes back.
      res.writeHead(200, headers).end();
      return;
    }
    res.writeHead(200, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify({ quote: "What is paid for should arrive.", served_at: new Date().toISOString() }));
  } catch (err) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: err.message }));
  }
}).listen(port, () => console.log(`${mode} seller on http://localhost:${port}/quote, paid to ${payTo}`));
