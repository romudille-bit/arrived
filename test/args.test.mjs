import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs, toCall } from "../src/args.mjs";

test("no method or body means the seller's own example call", () => {
  assert.equal(toCall(), null);
  assert.equal(toCall({}), null);
  assert.equal(parseArgs(["status", "https://a.example/x"]).call, null);
});

test("a body without a method is a POST, and JSON text is parsed", () => {
  assert.deepEqual(toCall({ body: '{"symbol":"XLM"}' }), { method: "POST", query: {}, body: { symbol: "XLM" }, headers: {} });
  assert.deepEqual(toCall({ body: { a: 1 } }).body, { a: 1 });
});

test("text that is not JSON is sent as it is", () => {
  assert.equal(toCall({ method: "put", body: "plain words" }).body, "plain words");
  assert.equal(toCall({ method: "put", body: "plain words" }).method, "PUT");
});

test("the URL is found wherever the flags are", () => {
  const before = parseArgs(["pay", "--out", "answer.json", "https://a.example/x", "--quiet"]);
  assert.equal(before.url, "https://a.example/x");
  assert.equal(before.flags.out, "answer.json");
  assert.equal(before.flags.quiet, true);
  const after = parseArgs(["pay", "https://a.example/x", "--method", "POST", "--data", '{"q":1}']);
  assert.deepEqual(after.call, { method: "POST", query: {}, body: { q: 1 }, headers: {} });
});

test("a flag that needs a value says so", () => {
  assert.throws(() => parseArgs(["pay", "https://a.example/x", "--out"]), /--out needs a value/);
});
