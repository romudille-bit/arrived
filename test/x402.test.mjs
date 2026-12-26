import test from "node:test";
import assert from "node:assert/strict";
import {
  amountOf, classify, hostHash, hostOf, paymentRequired, paymentResponse, paymentSignature,
  resolveOutcome, resourceHash, stellarOption, toUsdc,
} from "../src/x402.mjs";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const headers = (o = {}) => new Headers(o);
const stellar = { scheme: "exact", network: "stellar:pubnet", amount: "10000", payTo: "GSELLER", asset: "CUSDC" };
const base = { scheme: "exact", network: "eip155:8453", amount: "1000", payTo: "0xabc" };

test("reads the request from the PAYMENT-REQUIRED header", () => {
  const req = paymentRequired(headers({ "payment-required": b64({ x402Version: 2, accepts: [base, stellar] }) }), "");
  assert.equal(req.x402Version, 2);
  assert.deepEqual(stellarOption(req, "stellar:pubnet"), stellar);
});

test("falls back to a JSON body, and to null when there is no request", () => {
  assert.equal(paymentRequired(headers(), JSON.stringify({ accepts: [stellar] })).accepts.length, 1);
  assert.equal(paymentRequired(headers({ "payment-required": "%%%" }), "<html>"), null);
  assert.equal(paymentRequired(headers(), JSON.stringify({ error: "nope" })), null);
});

test("picks only the exact scheme on the asked network", () => {
  const req = { accepts: [base, { ...stellar, network: "stellar:testnet" }, { ...stellar, scheme: "upto" }] };
  assert.equal(stellarOption(req, "stellar:pubnet"), null);
  assert.equal(stellarOption(req, "stellar:testnet").network, "stellar:testnet");
  assert.equal(stellarOption(null, "stellar:pubnet"), null);
});

test("amounts are whole units and refuse anything else", () => {
  assert.equal(amountOf(stellar), 10000n);
  assert.equal(amountOf({ maxAmountRequired: "25" }), 25n);
  assert.equal(toUsdc(10000n), 0.001);
  assert.throws(() => amountOf({ amount: "0.01" }));
  assert.throws(() => amountOf({ amount: "-5" }));
  assert.throws(() => amountOf({}));
});

test("host and resource keys ignore case and query strings", () => {
  assert.equal(hostOf("https://API.Example.com/a?b=1"), "api.example.com");
  assert.deepEqual(hostHash("https://API.Example.com/a"), hostHash("https://api.example.com/z?q=2"));
  assert.deepEqual(resourceHash("https://api.example.com/a?x=1"), resourceHash("https://api.example.com/a"));
  assert.notDeepEqual(resourceHash("https://api.example.com/a"), resourceHash("https://api.example.com/b"));
});

test("reads a receipt from either header name", () => {
  const r = { success: true, transaction: "abc" };
  assert.deepEqual(paymentResponse(headers({ "payment-response": b64(r) })), r);
  assert.deepEqual(paymentResponse(headers({ "x-payment-response": b64(r) })), r);
  assert.equal(paymentResponse(headers()), null);
  assert.equal(paymentResponse(headers({ "payment-response": "not base64 json" })), null);
});

test("the payment header carries the option that was checked", () => {
  const req = { x402Version: 2, resource: { url: "https://x/y" }, accepts: [stellar] };
  const env = JSON.parse(Buffer.from(paymentSignature(req, stellar, { transaction: "AAAA" }), "base64").toString());
  assert.deepEqual(env.accepted, stellar);
  assert.deepEqual(env.payload, { transaction: "AAAA" });
  assert.equal(env.x402Version, 2);
});

test("the delivery rule", () => {
  assert.equal(classify({ settled: true, status: 200, bodyBytes: 12 }), "delivered");
  assert.equal(classify({ settled: true, status: 200, bodyBytes: 0 }), "charged_not_delivered");
  assert.equal(classify({ settled: true, status: 500, bodyBytes: 40 }), "charged_not_delivered");
  assert.equal(classify({ settled: true, status: 402, bodyBytes: 40 }), "charged_not_delivered");
  assert.equal(classify({ settled: false, status: 200, bodyBytes: 40 }), "not_charged");
  assert.equal(classify({ settled: false, status: 400, bodyBytes: 40 }), "not_charged");
});

test("a successful answer with no transfer yet is pending, then not charged", () => {
  const answer = { settled: false, status: 200, bodyBytes: 120 };
  assert.equal(resolveOutcome({ ...answer, ageSecs: 30 }), "pending");
  assert.equal(resolveOutcome({ ...answer, ageSecs: 301 }), "not_charged");
});

test("a receipt with no transfer yet is pending whatever the status", () => {
  assert.equal(resolveOutcome({ settled: false, status: 500, bodyBytes: 0, receiptTx: "ab".repeat(32), ageSecs: 10 }), "pending");
});

test("a refusal with no receipt is not charged at once", () => {
  assert.equal(resolveOutcome({ settled: false, status: 402, bodyBytes: 40, ageSecs: 5 }), "not_charged");
});

test("a found transfer settles the outcome at any age", () => {
  assert.equal(resolveOutcome({ settled: true, status: 200, bodyBytes: 9, ageSecs: 5 }), "delivered");
  assert.equal(resolveOutcome({ settled: true, status: 200, bodyBytes: 0, ageSecs: 5 }), "charged_not_delivered");
});
