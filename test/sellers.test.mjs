import test from "node:test";
import assert from "node:assert/strict";
import { callable, fillPath, listedInput, pickTargets } from "../src/sellers.mjs";

const opt = (amount, payTo = "GSELLER") => ({ scheme: "exact", network: "stellar:pubnet", amount, payTo });
const get = { method: "GET", path: {}, query: { q: "x" }, body: null };
const post = { method: "POST", path: {}, query: {}, body: {} };

test("an endpoint with a placeholder in its path is not callable", () => {
  assert.equal(callable("https://a.example/v1/ping"), true);
  assert.equal(callable("https://a.example/signal/:pair"), false);
  assert.equal(callable("https://a.example/items/{id}"), false);
  assert.equal(callable("https://a.example/v1/ping?at=12:30"), true);
});

test("reads the example call a listing publishes", () => {
  const item = (input) => ({ extensions: { bazaar: { info: { input } } } });
  assert.deepEqual(listedInput(item({ method: "get", queryParams: { q: "x" }, type: "http" })), get);
  assert.deepEqual(listedInput(item({ method: "POST", body: { a: 1 } })), { method: "POST", path: {}, query: {}, body: { a: 1 } });
  assert.deepEqual(listedInput(item({ method: "POST" })), post);
  assert.deepEqual(listedInput(item({ method: "GET", pathParams: { pair: "BTC-USDT" } })).path, { pair: "BTC-USDT" });
  assert.equal(listedInput(item({ method: "DELETE" })), null);
  assert.equal(listedInput(item({ queryParams: {} })), null);
  assert.equal(listedInput({}), null);
});

test("picks the cheapest callable endpoint per host", () => {
  const hosts = pickTargets([
    { resource: "https://a.example/dear", option: opt("500") },
    { resource: "https://a.example/cheap", option: opt("100") },
    { resource: "https://a.example/free/:id", option: opt("1") },
    { resource: "https://b.example/only", option: opt("7", "GOTHER") },
  ]);
  const a = hosts.find((h) => h.host === "a.example");
  assert.equal(a.listings, 3);
  assert.equal(a.target.url, "https://a.example/cheap");
  assert.equal(hosts.find((h) => h.host === "b.example").target.amount, "7");
});

test("an endpoint with a listed example call wins over a cheaper one without", () => {
  const [h] = pickTargets([
    { resource: "https://a.example/cheap", option: opt("100") },
    { resource: "https://a.example/listed", option: opt("300"), input: get },
    { resource: "https://a.example/listed-cheaper", option: opt("200"), input: get },
  ]);
  assert.equal(h.target.url, "https://a.example/listed-cheaper");
  assert.deepEqual(h.target.input, get);
});

test("a host with no callable endpoint has no target, and bad amounts are skipped", () => {
  const hosts = pickTargets([
    { resource: "https://a.example/x/:id", option: opt("5") },
    { resource: "https://b.example/ok", option: opt("0.5") },
  ]);
  assert.equal(hosts.length, 1);
  assert.equal(hosts[0].target, null);
});

test("payees of a host are collected once", () => {
  const [h] = pickTargets([
    { resource: "https://a.example/1", option: opt("5", "GB") },
    { resource: "https://a.example/2", option: opt("5", "GA") },
    { resource: "https://a.example/3", option: opt("5", "GB") },
  ]);
  assert.deepEqual(h.payTo, ["GA", "GB"]);
});

test("fills path placeholders from the listing's example", () => {
  assert.equal(fillPath("https://a.example/signal/:pair", { pair: "BTC-USDT" }), "https://a.example/signal/BTC-USDT");
  assert.equal(fillPath("https://a.example/items/{id}/x", { id: "a b" }), "https://a.example/items/a%20b/x");
  assert.equal(callable(fillPath("https://a.example/signal/:pair", {})), false);
  const [h] = pickTargets([{ resource: "https://a.example/signal/:pair", option: opt("9"), input: { ...get, path: { pair: "BTC-USDT" } } }]);
  assert.equal(h.target.url, "https://a.example/signal/BTC-USDT");
});

test("a listed GET wins over a cheaper listed POST", () => {
  const [h] = pickTargets([
    { resource: "https://a.example/write", option: opt("100"), input: post },
    { resource: "https://a.example/read", option: opt("300"), input: get },
  ]);
  assert.equal(h.target.url, "https://a.example/read");
});
