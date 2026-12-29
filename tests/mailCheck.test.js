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

/* ---------- asking USPS directly ---------- */
test("a USPS answer becomes the same kind of record a Lob answer does", async () => {
  const { itemFromUsps, uspsQuery } = await import("../src/lib/mailCheck.js");
  assert.deepEqual(itemFromUsps("k", { found: true, dpv: "Y", vacant: false }), { id: "k", ok: true, deliverability: "deliverable", vacant: false, by: "usps" });
  assert.equal(itemFromUsps("k", { found: true, dpv: "D" }).deliverability, "deliverable_missing_unit");
  assert.equal(itemFromUsps("k", { found: true, dpv: "S" }).deliverability, "deliverable_incorrect_unit");
  assert.equal(itemFromUsps("k", { found: true, dpv: "Y", vacant: true }).vacant, true);
  /* nothing found: held, but marked for a second opinion */
  assert.deepEqual(itemFromUsps("k", { found: false }), { id: "k", ok: true, deliverability: "undeliverable", vacant: false, by: "usps", doubt: true });
  assert.equal(itemFromUsps("k", { found: true, dpv: "N" }).doubt, true);
  /* no verdict at all: not an answer */
  assert.equal(itemFromUsps("k", { busy: true }), null);
  assert.equal(itemFromUsps("k", { found: true, dpv: "" }), null);
  assert.equal(itemFromUsps("k", null), null);
  /* the saved record says who checked it, and is judged like any other */
  const rec = readCheck(itemFromUsps("k", { found: true, dpv: "D" }), now);
  assert.deepEqual(rec, { key: "k", d: "deliverable_missing_unit", vacant: false, at: now, by: "usps" });
  assert.equal(verdict(rec).state, "hold");
  assert.equal(verdict(readCheck(itemFromUsps("k", { found: true, dpv: "Y" }), now)).state, "ok");
  assert.deepEqual(uspsQuery(to("1015 Sumner Pl", "92021-3456")), { street: "1015 Sumner Pl", city: "El Cajon", state: "CA", zip: "92021-3456" });
});

test("uspsRound: asks each address once, and hands on what USPS didn't settle", async () => {
  const { uspsRound } = await import("../src/lib/mailCheck.js");
  const asked = ["1 Good St", "2 Nounit Ave", "3 Nowhere Rd", "4 Broken Ln", "5 Odd Ct"].map((l) => ({ id: addressKey(to(l)), to: to(l), customerIds: ["c"] }));
  const calls = [];
  const verify = async (q) => {
    calls.push(q.street);
    if (q.street.startsWith("1")) return { found: true, dpv: "Y" };
    if (q.street.startsWith("2")) return { found: true, dpv: "D" };
    if (q.street.startsWith("3")) return { found: false };
    if (q.street.startsWith("4")) throw new Error("USPS answered 500");
    return { found: true, dpv: "" };
  };
  const seen = [];
  const out = await uspsRound(asked, verify, { workers: 2, onProgress: (d, t) => seen.push(`${d}/${t}`) });
  assert.equal(calls.length, 5);
  assert.equal(new Set(calls).size, 5);
  assert.equal(out.busy, false);
  assert.deepEqual(out.items.map((i) => i.deliverability).sort(), ["deliverable", "deliverable_missing_unit", "undeliverable"]);
  /* found nothing, errored, and no verdict: all three still want an answer */
  assert.deepEqual(out.left.map((a) => a.to.address_line1).sort(), ["3 Nowhere Rd", "4 Broken Ln", "5 Odd Ct"]);
  assert.equal(seen[seen.length - 1], "5/5");
});

test("uspsRound: stops asking once USPS says its hourly limit is used up", async () => {
  const { uspsRound } = await import("../src/lib/mailCheck.js");
  const asked = Array.from({ length: 10 }, (_, i) => ({ id: `k${i}`, to: to(`${i + 1} Main St`), customerIds: ["c"] }));
  let n = 0;
  const verify = async () => (++n > 3 ? { busy: true } : { found: true, dpv: "Y" });
  const out = await uspsRound(asked, verify, { workers: 1 });
  assert.equal(out.busy, true);
  assert.equal(n, 4); // the fourth was told "busy"; nobody asked after that
  assert.equal(out.items.length, 3);
  assert.deepEqual(out.left.map((a) => a.id), ["k3", "k4", "k5", "k6", "k7", "k8", "k9"]);
  assert.deepEqual((await uspsRound([], verify)).left, []);
});

test("mergeChecks: Lob's second opinion replaces USPS's only where Lob has a verdict", async () => {
  const { mergeChecks } = await import("../src/lib/mailCheck.js");
  const first = [
    { id: "a", ok: true, deliverability: "deliverable", vacant: false, by: "usps" },
    { id: "b", ok: true, deliverability: "undeliverable", vacant: false, by: "usps", doubt: true },
    { id: "c", ok: true, deliverability: "undeliverable", vacant: false, by: "usps", doubt: true },
  ];
  const second = [
    { id: "b", ok: true, deliverability: "deliverable", vacant: false }, // USPS couldn't read it; Lob could
    { id: "c", ok: false, error: "No answer" }, // Lob has nothing: USPS's stands
    { id: "d", ok: true, deliverability: "deliverable_missing_unit", vacant: false }, // past USPS's limit, Lob only
  ];
  const by = new Map(mergeChecks(first, second).map((i) => [i.id, i]));
  assert.equal(by.get("a").by, "usps");
  assert.equal(by.get("b").deliverability, "deliverable");
  assert.equal(by.get("b").by, undefined);
  assert.equal(by.get("c").deliverability, "undeliverable");
  assert.equal(by.get("d").deliverability, "deliverable_missing_unit");
  /* and the summary counts each address once */
  const asked = ["a", "b", "c", "d", "e"].map((id) => ({ id, customerIds: [] }));
  assert.deepEqual(checkSummary(asked, mergeChecks(first, second)), { asked: 5, good: 2, held: 2, failed: 1 });
});
