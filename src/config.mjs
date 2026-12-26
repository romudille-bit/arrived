// Settings come from the environment; every default is safe to run without keys.
import fs from "node:fs";

// Minimal .env loader, so the tools need no extra dependency.
export function loadEnv(file = ".env") {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const NETWORKS = {
  "stellar:pubnet": {
    passphrase: "Public Global Stellar Network ; September 2015",
    rpc: "https://mainnet.sorobanrpc.com",
    explorer: "https://stellar.expert/explorer/public",
    registry: "CAJZBTFEGRGRGDMKD7M3GCFCSFKXA2XXGBZUJXT266SNSXFPSGUHUSPV",
  },
  "stellar:testnet": {
    passphrase: "Test SDF Network ; September 2015",
    rpc: "https://soroban-testnet.stellar.org",
    explorer: "https://stellar.expert/explorer/testnet",
    registry: "CBGEVVSBO6JHUNYQCKE7VYHBVVF3KIK2KFXHS4T74ECEKAO66AKLTMGV",
  },
};

// The real sellers are on pubnet. The example sellers in examples/ run on testnet:
// set ARRIVED_NETWORK=stellar:testnet for them.
const DEFAULT_NETWORK = "stellar:pubnet";

export function config() {
  loadEnv();
  const network = process.env.ARRIVED_NETWORK || DEFAULT_NETWORK;
  const net = NETWORKS[network];
  if (!net) throw new Error(`unknown network ${network}`);
  return {
    network,
    passphrase: net.passphrase,
    explorer: net.explorer,
    rpcUrl: process.env.ARRIVED_RPC_URL || net.rpc,
    registry: process.env.ARRIVED_REGISTRY || net.registry,
    payerSecret: process.env.ARRIVED_PAYER_SECRET || "",
    adminSecret: process.env.ARRIVED_ADMIN_SECRET || "",
    maxPerCall: Number(process.env.ARRIVED_MAX_PER_CALL || "0.30"),
    maxPerRun: Number(process.env.ARRIVED_MAX_PER_RUN || "0.50"),
    // Stroops offered for inclusion when writing to the registry (20000 = 0.002 XLM).
    inclusionFee: process.env.ARRIVED_INCLUSION_FEE || "20000",
    // A delivery older than this no longer counts.
    maxAgeSecs: Number(process.env.ARRIVED_MAX_AGE_DAYS || "30") * 86_400,
    // The sellers to check and list: crawled on pubnet, kept by hand on testnet.
    sellersFile: network === "stellar:pubnet" ? "data/sellers.json" : "data/sellers-testnet.json",
  };
}
