// Finds the x402 sellers that accept USDC on Stellar, from the Coinbase Bazaar
// catalog, and picks one endpoint per host to buy from. Writes data/sellers.json.
//   npm run sellers
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { config } from "./config.mjs";
import { amountOf, hostOf } from "./x402.mjs";

const CATALOG = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources";
const PAGE = 100;
const PARALLEL = 10;

async function page(offset, attempt = 0) {
  try {
    const res = await fetch(`${CATALOG}?limit=${PAGE}&offset=${offset}`, {
      headers: { "user-agent": "arrived/0.1", accept: "application/json" },
      signal: AbortSignal.timeout(40_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (attempt < 4) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      return page(offset, attempt + 1);
    }
    return { items: [], failed: true };
  }
}

const PLACEHOLDER = /:([A-Za-z_]\w*)|\{(\w+)\}/g;

/** Fills `:name` and `{name}` path placeholders from the listing's own example. */
export function fillPath(url, pathParams = {}) {
  const u = new URL(url);
  u.pathname = decodeURIComponent(u.pathname).replace(PLACEHOLDER, (whole, a, b) => {
    const value = pathParams[a ?? b];
    return value == null ? whole : encodeURIComponent(String(value));
  });
  return u.toString();
}

/** An endpoint with a placeholder left in its path cannot be called. */
export const callable = (url) => !/[:{]/.test(decodeURIComponent(new URL(url).pathname));

/** The example call a listing publishes for itself, in the shape we use. */
export function listedInput(item) {
  const input = item?.extensions?.bazaar?.info?.input;
  if (!input || typeof input !== "object" || !input.method) return null;
  const method = String(input.method).toUpperCase();
  if (!["GET", "POST"].includes(method)) return null;
  const object = (v) => (v && typeof v === "object" ? v : {});
  return {
    method,
    path: object(input.pathParams),
    query: object(input.queryParams),
    body: method === "POST" ? input.body ?? {} : null,
  };
}

// Lower is better: a listed example call first, then GET (a read), then price.
const rank = (t) => [t.input ? 0 : 1, t.input?.method === "POST" ? 1 : 0, BigInt(t.amount)];
const before = (a, b) => {
  const [x, y] = [rank(a), rank(b)];
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
};

/**
 * Groups listings by host and picks one endpoint of each to buy from: one that
 * publishes an example call, so the seller is asked for what it says it serves,
 * preferring a GET and then the lowest price. Falls back to the cheapest
 * callable endpoint. `listings` are { resource, option, input } entries, option
 * being the Stellar one.
 */
export function pickTargets(listings) {
  const hosts = new Map();
  for (const { resource, option, input } of listings) {
    let amount;
    try { amount = amountOf(option); } catch { continue; }
    const host = hostOf(resource);
    const h = hosts.get(host) ?? { host, payTo: new Set(), listings: 0, target: null };
    h.listings += 1;
    h.payTo.add(option.payTo);
    const url = fillPath(resource, input?.path);
    if (callable(url)) {
      const candidate = { url, amount: amount.toString(), payTo: option.payTo, input: input ?? null };
      if (!h.target || before(candidate, h.target)) h.target = candidate;
    }
    hosts.set(host, h);
  }
  return [...hosts.values()]
    .map((h) => ({ ...h, payTo: [...h.payTo].sort() }))
    .sort((a, b) => b.listings - a.listings || a.host.localeCompare(b.host));
}

async function main() {
  const { network } = config();
  const first = await page(0);
  const total = first.pagination?.total ?? 0;
  const offsets = [];
  for (let o = PAGE; o < total; o += PAGE) offsets.push(o);

  const listings = [];
  let failed = first.failed ? 1 : 0;
  const take = (d) => {
    if (d.failed) failed += 1;
    for (const item of d.items ?? []) {
      const option = (item.accepts ?? []).find((a) => a.network === network && a.scheme === "exact");
      if (option) listings.push({ resource: item.resource, option, input: listedInput(item) });
    }
  };
  take(first);
  for (let i = 0; i < offsets.length; i += PARALLEL) {
    (await Promise.all(offsets.slice(i, i + PARALLEL).map((o) => page(o)))).forEach(take);
    process.stderr.write(`\r${Math.min(i + PARALLEL, offsets.length)}/${offsets.length} pages`);
  }
  process.stderr.write("\n");

  const hosts = pickTargets(listings);
  const out = {
    crawled_at: new Date().toISOString(),
    source: CATALOG,
    network,
    catalog_listings: total,
    pages_failed: failed,
    stellar_listings: listings.length,
    payees: new Set(hosts.flatMap((h) => h.payTo)).size,
    hosts,
  };
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync("data/sellers.json", JSON.stringify(out, null, 2) + "\n");
  console.log(`${listings.length} listings accept USDC on ${network}: ${hosts.length} hosts, ${out.payees} payees` +
    (failed ? ` (${failed} catalog pages failed; counts are a lower bound)` : ""));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
