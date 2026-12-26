import assert from "node:assert/strict";
import test from "node:test";
import { xdr } from "@stellar/stellar-sdk";
import { Registry } from "../src/registry.mjs";

const CONTRACT = "CAJZBTFEGRGRGDMKD7M3GCFCSFKXA2XXGBZUJXT266SNSXFPSGUHUSPV";
const PAYEE = "GDNJXCKW7ZM7GEEVP674TWPU26YJNBQ2FI4ZIPRKTPTNUEJMDHFJWWRL";
const PASSPHRASE = "Public Global Stellar Network ; September 2015";

const down = { simulateTransaction: async () => { throw new Error("fetch failed"); } };
const answers = (retval) => ({ calls: 0, async simulateTransaction() { this.calls += 1; return { result: { retval } }; } });
const registry = (servers) => new Registry({ servers, passphrase: PASSPHRASE, contractId: CONTRACT });

test("a server that cannot be reached is skipped", async () => {
  const up = answers(xdr.ScVal.scvVoid());
  assert.equal(await registry([down, up]).payee(PAYEE), null);
  assert.equal(up.calls, 1);
});

test("when no server answers, the error says what to set", async () => {
  await assert.rejects(registry([down, down]).payee(PAYEE), /no Stellar RPC server could be reached.*ARRIVED_RPC_URL/);
});

test("an error from the contract is final and is not retried elsewhere", async () => {
  const failing = { simulateTransaction: async () => ({ error: "host function failed" }) };
  const up = answers(xdr.ScVal.scvVoid());
  await assert.rejects(registry([failing, up]).payee(PAYEE), /host function failed/);
  assert.equal(up.calls, 0);
});

test("a boolean answer is passed through", async () => {
  assert.equal(await registry([answers(xdr.ScVal.scvBool(true))]).isDelivering(PAYEE, Buffer.alloc(32, 1), 86_400), true);
});
