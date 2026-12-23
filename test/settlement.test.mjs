import test from "node:test";
import assert from "node:assert/strict";
import { pickTransfer, transferAmount } from "../src/settlement.mjs";

test("reads the amount of a transfer event in both shapes", () => {
  assert.equal(transferAmount(10000n), 10000n);
  assert.equal(transferAmount({ amount: 10000n, to_muxed_id: 7n }), 10000n);
  assert.equal(transferAmount("10000"), null);
  assert.equal(transferAmount(null), null);
});

test("a transfer that settled an earlier purchase is not counted again", () => {
  const a = { txHash: "aa", ledger: 1 }, b = { txHash: "bb", ledger: 2 };
  assert.equal(pickTransfer([a, b]), a);
  assert.equal(pickTransfer([a, b], { used: new Set(["aa"]) }), b);
  assert.equal(pickTransfer([a], { used: new Set(["aa"]) }), null);
  assert.equal(pickTransfer([]), null);
});

test("the transfer the receipt names is preferred, if it is really there", () => {
  const a = { txHash: "aa", ledger: 1 }, b = { txHash: "bb", ledger: 2 };
  assert.equal(pickTransfer([a, b], { receiptTx: "bb" }), b);
  assert.equal(pickTransfer([a, b], { receiptTx: "zz" }), a);
  assert.equal(pickTransfer([a, b], { receiptTx: "aa", used: new Set(["aa"]) }), b);
});
