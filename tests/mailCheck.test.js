import { test } from "node:test";
import assert from "node:assert/strict";
import { addressKey, checkFor, toCheck, readCheck, verdict, applyChecks, checkSummary, CHECK_DAYS } from "../src/lib/mailCheck.js";

const DAY = 86400000;
const to = (line1, zip = "92021") => ({ name: "A", address_line1: line1, address_city: "El Cajon", address_state: "CA", address_zip: zip, address_country: "US" });
const now = 1_800_000_000_000;

test("the address key ignores case, punctuation and the ZIP + 4", () => {
  assert.equal(addressKey(to("1015 Sumner Pl.", "92021-3456")), addressKey(to("1015  SUMNER PL", "92021")));
  assert.notEqual(addressKey(to("1015 Sumner Pl")), addressKey(to("1015 Sumner Pl Apt 2")));
  assert.equal(addressKey(null), "");
});

test("a saved check counts only for the same address, and for six months", () => {
  const a = to("1015 Sumner Pl");
  const c = { id: "c1", mailCheck: { key: addressKey(a), d: "deliverable", at: now - 10 * DAY } };
  assert.equal(checkFor(c, a, now).d, "deliverable");
  assert.equal(checkFor(c, to("99 Other St"), now), null); // they moved; the address changed
  assert.equal(checkFor({ ...c, mailCheck: { ...c.mailCheck, at: now - (CHECK_DAYS + 1) * DAY } }, a, now), null);
  assert.equal(checkFor({ id: "c2" }, a, now), null);
});

test("only unchecked addresses are asked about, once per household", () => {
  const a = to("1015 Sumner Pl");
  const b = to("200 Main St");
  const customers = { c1: { id: "c1" }, c2: { id: "c2" }, c3: { id: "c3", mailCheck: { key: addressKey(b), d: "deliverable", at: now } } };
  const cards = [{ customerId: "c1", to: a }, { customerId: "c2", to: a }, { customerId: "c1", to: a }, { customerId: "c3", to: b }];
  const asked = toCheck(cards, customers, now);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].customerIds, ["c1", "c2"]);
  assert.equal(asked[0].id, addressKey(a));
});

test("what each answer means for the card", () => {
  const v = (d, vacant = false) => verdict({ d, vacant }).state;
  assert.equal(v("deliverable"), "ok");
  assert.equal(v("deliverable_unnecessary_unit"), "ok");
  assert.equal(v("deliverable_missing_unit"), "hold");
  assert.equal(v("deliverable_incorrect_unit"), "hold");
  assert.equal(v("undeliverable"), "hold");
  assert.equal(v("deliverable", true), "hold"); // a good address nobody is at
  assert.equal(verdict(null).state, "none");
  assert.match(verdict({ d: "deliverable_missing_unit" }).text, /apartment or unit number/);
});

test("answers are saved on every customer at the address; one Lob couldn't check is left to be asked again", () => {
  const a = to("1015 Sumner Pl");
  const b = to("9 Nowhere Rd");
  const c = to("77 Broken Ave");
  const customers = { c1: { id: "c1", first: "Ana" }, c2: { id: "c2" }, c3: { id: "c3" }, c4: { id: "c4" } };
  const asked = toCheck([{ customerId: "c1", to: a }, { customerId: "c2", to: a }, { customerId: "c3", to: b }, { customerId: "c4", to: c }], customers, now);
  const items = [
    { id: addressKey(a), ok: true, deliverability: "deliverable", vacant: false },
    { id: addressKey(b), ok: true, deliverability: "undeliverable", vacant: false },
    { id: addressKey(c), ok: false, error: "Lob 500" },
  ];
  const saved = applyChecks(customers, asked, items, now);
  assert.deepEqual(saved.map((x) => [x.id, x.mailCheck.d]), [["c1", "deliverable"], ["c2", "deliverable"], ["c3", "undeliverable"]]);
  assert.equal(saved[0].first, "Ana"); // the rest of the record is kept
  assert.equal(saved[0].mailCheck.at, now);
  assert.deepEqual(checkSummary(asked, items), { asked: 3, good: 1, held: 1, failed: 1 });
  assert.equal(readCheck({ id: "x", ok: true, deliverability: "something_new" }, now), null);
});
