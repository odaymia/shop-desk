import { test } from "node:test";
import assert from "node:assert/strict";
import { postcardResults, cardStep } from "../src/lib/mailStats.js";

const day = 86400000;
const t0 = Date.UTC(2026, 9, 1, 17);
const iso = (ms) => new Date(ms).toISOString();
const customers = {
  a: { id: "a", first: "Ana", last: "Lopez" },
  b: { id: "b", first: "Ben", last: "Ito" },
  c: { id: "c", first: "Cy", last: "Vo" },
  d: { id: "d", first: "Dee", last: "Roe" },
};
const ticket = (id, customerId, at, rate, status = "invoiced") => ({ id, customerId, status, invoicedAt: at, lines: [{ id: id + "l", kind: "labor", description: "Oil change", hours: 1, rate }], payments: [] });
const cfg = { taxRate: 0, laborTaxable: false, suppliesPct: 0 };
const card = (customer_id, at, step = 0, extra = {}) => ({ customer_id, status: "mailed", created_at: iso(at), batch_id: iso(at).slice(0, 10), keys: [`card:oil:v${customer_id}:o1${step ? `:s${step + 1}` : ""}`], ...extra });

test("cardStep: the card's place in the series is in its key", () => {
  assert.equal(cardStep(["card:oil:v1:o9"]), 0);
  assert.equal(cardStep(["card:oil:v1:o9:s2"]), 1);
  assert.equal(cardStep(["card:oil:v1:o9", "card:oil:v2:o4:s3"]), 2);
  assert.equal(cardStep([]), 0);
});

test("postcardResults: who came in after a card was mailed, by card and by batch", () => {
  const sends = [
    card("a", t0), // 1st card
    card("b", t0),
    card("b", t0 + 21 * day, 1), // Ben didn't come back, so a 2nd card
    card("c", t0),
    card("c", t0 + 21 * day, 1),
    card("c", t0 + 42 * day, 2), // and a 3rd for Cy
    { customer_id: "d", status: "failed", created_at: iso(t0), keys: ["card:oil:vd:o1"], error: "bad address" },
    card("a", t0 - 90 * day), // before the stretch being looked at
  ];
  const orders = {
    o1: ticket("o1", "a", t0 + 12 * day, 100), // Ana, 12 days after her 1st card
    o2: ticket("o2", "b", t0 + 25 * day, 80), // Ben, 4 days after his 2nd (and inside the 1st card's 30 days: counted once, for the 2nd)
    o3: ticket("o3", "c", t0 + 80 * day, 60), // Cy, 38 days after his 3rd: too late
    o4: ticket("o4", "a", t0 - day, 70), // before the card
    o5: ticket("o5", "d", t0 + 5 * day, 500), // Dee's card never mailed
    o6: ticket("o6", "a", t0 + 14 * day, 999, "estimate"), // not an invoice
  };
  const r = postcardResults({ sends, customers, orders, cfg, windowDays: 30, since: t0 - day, now: t0 + 200 * day });
  assert.deepEqual([r.all.mailed, r.all.people, r.all.failed, r.all.cameIn, r.all.tickets, r.all.sales], [6, 3, 1, 2, 2, 180]);
  assert.deepEqual(r.steps.map((s) => [s.mailed, s.cameIn, s.sales]), [[3, 1, 100], [2, 1, 80], [1, 0, 0]]);
  // the three cards add up to the total
  assert.equal(r.steps.reduce((t, s) => t + s.sales, 0), r.all.sales);
  assert.deepEqual(r.all.visits.map((v) => [v.name, v.step, v.sales]), [["Ana Lopez", 0, 100], ["Ben Ito", 1, 80]]);
  // batches, newest first, and they add up too
  assert.deepEqual(r.batches.map((b) => [b.batchId, b.mailed, b.cameIn, b.sales]), [[iso(t0 + 42 * day).slice(0, 10), 1, 0, 0], [iso(t0 + 21 * day).slice(0, 10), 2, 1, 80], [iso(t0).slice(0, 10), 3, 1, 100]]);
  assert.equal(r.all.open, false);
  // a shorter window: Ana's visit on day 12 is outside 10 days, Ben's on day 4 is inside
  const ten = postcardResults({ sends, customers, orders, cfg, windowDays: 10, since: t0 - day, now: t0 + 200 * day });
  assert.deepEqual([ten.all.cameIn, ten.all.sales], [1, 80]);
  // the newest card went out 8 days ago: still counting
  assert.equal(postcardResults({ sends, customers, orders, cfg, windowDays: 30, since: t0 - day, now: t0 + 50 * day }).all.open, true);
  // nothing mailed
  const none = postcardResults({ sends: [], customers, orders, cfg });
  assert.deepEqual([none.all.mailed, none.all.sales, none.batches.length, none.all.open], [0, 0, 0, false]);
});
