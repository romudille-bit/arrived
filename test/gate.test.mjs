import test from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/gate.mjs";

const DAY = 86_400;
const NOW = 1_800_000_000;
const status = (outcome, ageDays, delivered = 1) => ({
  last: { outcome, checkedAt: NOW - ageDays * DAY },
  delivered,
});

test("a seller nobody checked is refused", () => {
  const d = decide(null, NOW, 30 * DAY);
  assert.equal(d.pay, false);
  assert.match(d.reason, /no paid check/);
});

test("a recent delivery is paid", () => {
  const d = decide(status("delivered", 2, 3), NOW, 30 * DAY);
  assert.equal(d.pay, true);
  assert.match(d.reason, /2 days ago \(3 deliveries on record/);
  assert.match(decide(status("delivered", 2, 1), NOW, 30 * DAY).reason, /\(1 delivery on record/);
});

test("a delivery right at the age limit still counts, one second later it does not", () => {
  assert.equal(decide({ last: { outcome: "delivered", checkedAt: NOW - 30 * DAY }, delivered: 1 }, NOW, 30 * DAY).pay, true);
  const stale = decide({ last: { outcome: "delivered", checkedAt: NOW - 30 * DAY - 1 }, delivered: 1 }, NOW, 30 * DAY);
  assert.equal(stale.pay, false);
  assert.match(stale.reason, /30 days old/);
});

test("a seller that took the payment and did not deliver is refused, whatever came before", () => {
  const d = decide(status("charged_not_delivered", 1, 5), NOW, 30 * DAY);
  assert.equal(d.pay, false);
  assert.match(d.reason, /took the payment and did not deliver/);
});

test("a check that never settled is not a delivery", () => {
  const d = decide(status("not_charged", 0), NOW, 30 * DAY);
  assert.equal(d.pay, false);
  assert.match(d.reason, /did not complete the purchase/);
});
