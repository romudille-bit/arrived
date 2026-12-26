// Reading and writing the delivery registry contract. Reads need no key.
import {
  Account, Address, BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";
import { OUTCOME, OUTCOME_NAME } from "./x402.mjs";

// Simulation ignores the source account's sequence and balance, so reads can
// use an account that does not exist.
const READER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const bytes32 = (buf) => {
  if (buf.length !== 32) throw new Error("expected 32 bytes");
  return xdr.ScVal.scvBytes(buf);
};
const address = (g) => new Address(g).toScVal();

function decodeCheck(c) {
  return {
    outcome: OUTCOME_NAME[c.outcome] ?? `unknown(${c.outcome})`,
    receipt: c.receipt,
    amount: BigInt(c.amount),
    paymentTx: Buffer.from(c.payment_tx).toString("hex"),
    resource: Buffer.from(c.resource).toString("hex"),
    checkedAt: Number(c.checked_at),
  };
}

function decodeStatus(s) {
  if (s == null) return null;
  return {
    last: decodeCheck(s.last),
    lastDeliveredAt: Number(s.last_delivered_at),
    delivered: s.delivered,
    chargedNotDelivered: s.charged_not_delivered,
    notCharged: s.not_charged,
  };
}

export class Registry {
  /**
   * `rpcUrls` are tried in order for reads; writes go to the first. `servers`
   * replaces them with ready-made clients (used by the tests).
   */
  constructor({ rpcUrl, rpcUrls, servers, passphrase, contractId, inclusionFee = "20000" }) {
    if (!contractId) throw new Error("no registry contract set (ARRIVED_REGISTRY)");
    this.servers = servers
      ?? (rpcUrls ?? [rpcUrl]).map((url) => new rpc.Server(url, { allowHttp: url.startsWith("http://") }));
    this.server = this.servers[0];
    this.passphrase = passphrase;
    this.contract = new Contract(contractId);
    this.contractId = contractId;
    // Stroops offered on top of the resource fee. At the 100-stroop minimum a
    // record can sit unincluded on pubnet until it expires.
    this.inclusionFee = String(inclusionFee);
  }

  async #read(method, ...args) {
    const tx = new TransactionBuilder(new Account(READER, "0"), { fee: BASE_FEE, networkPassphrase: this.passphrase })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(30)
      .build();
    // A server that cannot be reached is skipped; each is tried twice before giving up.
    // An answer from the contract, even an error, is final.
    let unreachable;
    for (const server of [...this.servers, ...this.servers]) {
      let sim;
      try {
        sim = await server.simulateTransaction(tx);
      } catch (err) {
        unreachable = err;
        continue;
      }
      if (rpc.Api.isSimulationError(sim)) throw new Error(`registry ${method}: ${sim.error}`);
      return scValToNative(sim.result.retval);
    }
    throw new Error(`no Stellar RPC server could be reached (${unreachable.message}); set ARRIVED_RPC_URL to another one`);
  }

  /** Status of one host of a payee, or null if it was never checked. */
  async seller(payTo, hostHash) {
    return decodeStatus(await this.#read("seller", address(payTo), bytes32(hostHash)));
  }

  /** Status of a payee across its hosts, or null. */
  async payee(payTo) {
    return decodeStatus(await this.#read("payee", address(payTo)));
  }

  /** The contract's own answer: latest check delivered and is recent enough. */
  async isDelivering(payTo, hostHash, maxAgeSecs) {
    return this.#read("is_delivering", address(payTo), bytes32(hostHash), nativeToScVal(BigInt(maxAgeSecs), { type: "u64" }));
  }

  async admin() {
    return this.#read("admin");
  }

  /**
   * Write one check. `paymentTx` is the settlement hash in hex, or null when
   * nothing settled. Returns the hash of the recording transaction.
   */
  async record(adminSecret, { payTo, hostHash, resourceHash, outcome, receipt, amount, paymentTx }) {
    const admin = Keypair.fromSecret(adminSecret);
    const code = OUTCOME[outcome];
    if (!code) throw new Error(`unknown outcome ${outcome}`);
    const txBytes = paymentTx ? Buffer.from(paymentTx, "hex") : Buffer.alloc(32);
    const account = await this.server.getAccount(admin.publicKey());
    const tx = new TransactionBuilder(account, { fee: this.inclusionFee, networkPassphrase: this.passphrase })
      .addOperation(this.contract.call(
        "record",
        address(payTo),
        bytes32(hostHash),
        bytes32(resourceHash),
        xdr.ScVal.scvU32(code),
        xdr.ScVal.scvBool(Boolean(receipt)),
        nativeToScVal(BigInt(amount), { type: "i128" }),
        bytes32(txBytes),
      ))
      .setTimeout(60)
      .build();
    const prepared = await this.server.prepareTransaction(tx);
    prepared.sign(admin);
    const sent = await this.server.sendTransaction(prepared);
    if (sent.status === "ERROR") throw new Error(`record rejected: ${JSON.stringify(sent.errorResult ?? sent)}`);
    // Wait past the transaction's own time bound (60 s). After that it can no
    // longer be included, so recording the same check again cannot count it twice.
    for (let i = 0; i < 75; i++) {
      const got = await this.server.getTransaction(sent.hash);
      if (got.status === "SUCCESS") return sent.hash;
      if (got.status === "FAILED") throw new Error(`record failed: ${sent.hash}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`record expired before it was included: ${sent.hash}`);
  }
}
