import { test } from "node:test";
import assert from "node:assert/strict";
import { workWarrantyTerms, pastWork, redoneLines, coverage, coverageText, warrantyLines, warrantyValue, warrantyCost, warrantyReport, isWarrantyLine, canRedo } from "../src/lib/workWarranty.js";
import { orderTotals, stockMoves } from "../src/lib/invoice.js";

const DAY = 86400000;
const sold = new Date(2026, 2, 10).getTime(); // March 10, 2026
const brakes = {
  id: "o1",
  number: 1200,
  status: "invoiced",
  invoicedAt: sold,
  customerId: "c1",
  vehicleId: "v1",
  mileageIn: "41,200",
  topTechId: "t9",
  lines: [
    { id: "a", kind: "part", description: "Front brake pads", number: "BP100", partId: "p1", qty: 1, price: 89.99, cost: 40, job: "Front brakes", couponId: "x" },
    { id: "b", kind: "part", description: "Front rotor", number: "R200", partId: "p2", qty: 2, price: 75, cost: 30, job: "Front brakes", packaged: true },
    { id: "c", kind: "labor", description: "Replace front pads and rotors", hours: 1.5, rate: 160, techId: "t1", job: "Front brakes" },
    { id: "d", kind: "fee", description: "Hazmat", qty: 1, price: 3 },
    { id: "e", kind: "discount", description: "Coupon", qty: 1, price: 20 },
    { id: "f", kind: "fee", description: "Road hazard", qty: 1, price: 30, warranty: "hazard" },
  ],
};
const parts = { p1: { id: "p1", cost: 44 }, p2: { id: "p2", cost: 33 } };
const cfg = { taxRate: 7.75, laborRate: 160, suppliesPct: 5 };
let n = 0;
const mkId = () => `n${++n}`;

test("warranty terms default to 12 months or 12,000 miles and take the shop's own", () => {
  assert.deepEqual(workWarrantyTerms({}), { months: 12, miles: 12000 });
  assert.deepEqual(workWarrantyTerms({ workWarranty: { months: "24", miles: "24,000" } }), { months: 24, miles: 24000 });
  assert.deepEqual(workWarrantyTerms({ workWarranty: { months: 6, miles: 0 } }), { months: 6, miles: 0 });
});

test("only this car's posted invoices are offered, and only real work on them", () => {
  const orders = {
    o1: brakes,
    o2: { ...brakes, id: "o2", number: 1300, invoicedAt: sold + 5 * DAY },
    o3: { ...brakes, id: "o3", vehicleId: "v2" }, // another car
    o4: { ...brakes, id: "o4", status: "open" }, // not posted
    o5: { ...brakes, id: "o5", lines: [brakes.lines[3]] }, // nothing but a fee
    cur: { ...brakes, id: "cur", status: "invoiced" },
  };
  const got = pastWork({ orders, vehicleId: "v1", customerId: "c1", excludeId: "cur" });
  assert.deepEqual(got.map((x) => x.order.id), ["o2", "o1"]);
  assert.deepEqual(got[1].lines.map((l) => l.id), ["a", "b", "c"]);
  assert.equal(got[1].miles, 41200);
  assert.equal(canRedo(brakes.lines[5]), false);
  /* no car on the ticket: go by the customer */
  assert.equal(pastWork({ orders, customerId: "c1" }).length, 4);
  assert.deepEqual(pastWork({ orders }), []);
});

test("coverage: inside, past the time, past the miles, and miles unknown", () => {
  const terms = { months: 12, miles: 12000 };
  const now = sold + 40 * DAY;
  assert.equal(coverage({ at: sold, miles: 41200, now, currentMiles: 43000, terms }).state, "in");
  assert.equal(coverage({ at: sold, miles: 41200, now, currentMiles: 43000, terms }).driven, 1800);
  assert.equal(coverage({ at: sold, miles: 41200, now, currentMiles: 54000, terms }).state, "out");
  assert.equal(coverage({ at: sold, miles: 41200, now: sold + 400 * DAY, currentMiles: 43000, terms }).state, "out");
  assert.equal(coverage({ at: sold, miles: 41200, now, currentMiles: 0, terms }).state, "check");
  assert.equal(coverage({ at: sold, miles: 0, now, currentMiles: 43000, terms }).state, "check");
  /* the last day of the 12 months still counts */
  assert.equal(coverage({ at: sold, miles: 1, now: new Date(2027, 2, 10).getTime(), currentMiles: 2, terms }).state, "in");
  assert.equal(coverage({ at: sold, miles: 1, now: new Date(2027, 2, 11, 1).getTime(), currentMiles: 2, terms }).state, "out");
  /* a shop with no mileage limit doesn't need the odometer */
  assert.equal(coverage({ at: sold, miles: 0, now, currentMiles: 0, terms: { months: 12, miles: 0 } }).state, "in");
  assert.match(coverageText(coverage({ at: sold, miles: 41200, now, currentMiles: 43000, terms }), terms), /^In warranty \(12 months or 12,000 miles\)\. Done 40 days ago, 1,800 miles driven since\./);
  assert.match(coverageText(coverage({ at: sold, miles: 41200, now, currentMiles: 54000, terms }), terms), /^Past your warranty .* on the miles\./);
  assert.match(coverageText(coverage({ at: sold, miles: 0, now, currentMiles: 0, terms }), terms), /check the miles/);
});

test("the picked lines come over at no charge, stamped with where they came from", () => {
  const lines = warrantyLines({ from: brakes, lineIds: ["a", "b", "c", "d"], parts, mkId, techId: "t2", reason: " shakes when braking ", cause: "part" });
  assert.deepEqual(lines.map((l) => l.kind), ["note", "part", "part", "labor"]); // the fee is not work to redo
  assert.equal(lines[0].description, "Customer reports: shakes when braking");
  assert.ok(lines.every((l) => l.job === "Warranty repair · invoice #1200"));
  const [, pads, rotor, labor] = lines;
  assert.equal(pads.price, 0);
  assert.equal(pads.partId, "p1"); // still pulls stock
  assert.equal(pads.cost, 44); // today's cost
  assert.equal(pads.couponId, undefined);
  assert.equal(rotor.packaged, undefined);
  assert.equal(rotor.qty, 2);
  assert.equal(labor.rate, 0);
  assert.equal(labor.hours, 1.5);
  assert.equal(labor.techId, "t2"); // whoever does the redo, not the first tech
  assert.equal(labor.details, "Covered under warranty: no charge.");
  assert.deepEqual(pads.warrantyOf, { orderId: "o1", number: 1200, lineId: "a", at: sold, miles: 41200, unit: 89.99, reason: "shakes when braking", cause: "part" });
  assert.ok(lines.slice(1).every(isWarrantyLine));
  assert.notEqual(pads.id, "a");

  const ticket = { id: "o9", status: "open", lines };
  const t = orderTotals(ticket, cfg);
  assert.equal(t.total, 0); // nothing to pay: no parts, labor, shop supplies or tax
  assert.equal(t.cost, 110); // but the parts cost the shop 44 + 2 × 33
  assert.equal(warrantyValue(ticket), 479.99); // 89.99 + 150 + 240
  assert.equal(warrantyCost(ticket), 110);
  assert.deepEqual(stockMoves(ticket), [{ partId: "p1", qty: 1 }, { partId: "p2", qty: 2 }]);

  assert.deepEqual(warrantyLines({ from: brakes, lineIds: [], parts, mkId }), []);
  assert.equal(warrantyLines({ from: brakes, lineIds: ["c"], parts, mkId, cause: "goodwill" })[0].details, "No charge, as a courtesy.");
});

test("a redo of a redo keeps the first sale's date, miles and price", () => {
  const first = warrantyLines({ from: brakes, lineIds: ["a"], parts, mkId, cause: "part" });
  const redo = { id: "o2", number: 1300, status: "invoiced", invoicedAt: sold + 30 * DAY, mileageIn: 42000, lines: first };
  const again = warrantyLines({ from: redo, lineIds: [first[0].id], parts, mkId, cause: "part" });
  assert.equal(again[0].warrantyOf.orderId, "o2");
  assert.equal(again[0].warrantyOf.at, sold);
  assert.equal(again[0].warrantyOf.miles, 41200);
  assert.equal(again[0].warrantyOf.unit, 89.99);
});

test("lines already redone are found, except on voided tickets", () => {
  const lines = warrantyLines({ from: brakes, lineIds: ["a"], parts, mkId });
  const orders = { o1: brakes, o2: { id: "o2", number: 1300, status: "open", lines }, o3: { id: "o3", number: 1301, status: "void", lines: warrantyLines({ from: brakes, lineIds: ["c"], parts, mkId }) } };
  const m = redoneLines(orders);
  assert.equal(m.get("o1|a").number, 1300);
  assert.equal(m.has("o1|c"), false);
});

test("the report adds up what was given away, what it cost, and whose work came back", () => {
  const w1 = { id: "w1", number: 1400, status: "invoiced", invoicedAt: sold + 40 * DAY, customerId: "c1", vehicleId: "v1", lines: warrantyLines({ from: brakes, lineIds: ["a", "b", "c"], parts, mkId, reason: "shakes", cause: "part" }) };
  const w2 = { id: "w2", number: 1401, status: "invoiced", invoicedAt: sold + 41 * DAY, lines: warrantyLines({ from: brakes, lineIds: ["a"], parts, mkId, cause: "work" }) };
  const open = { id: "w3", number: 1402, status: "open", lines: warrantyLines({ from: brakes, lineIds: ["a"], parts, mkId }) };
  const r = warrantyReport({ orders: { o1: brakes, w1, w2, open, plain: { ...brakes, id: "plain", invoicedAt: sold + 40 * DAY } }, fromTs: sold + DAY, toTs: sold + 60 * DAY });
  assert.equal(r.count, 2);
  assert.equal(r.value, 569.98); // 479.99 + 89.99
  assert.equal(r.cost, 154); // 110 + 44
  assert.equal(r.hours, 1.5);
  const row = r.rows.find((x) => x.number === 1400);
  assert.deepEqual(row.from, [{ orderId: "o1", number: 1200 }]);
  assert.equal(row.reason, "shakes");
  assert.equal(row.daysAfter, 40);
  assert.deepEqual(row.techIds, ["t1"]); // the tech on the labor that was redone
  assert.deepEqual(r.rows.find((x) => x.number === 1401).techIds, ["t9"]); // parts only: the first invoice's tech
  assert.deepEqual(r.byCause.part, { count: 1, value: 479.99, cost: 110 });
  assert.equal(r.byCause.work.count, 1);
  assert.equal(r.byTech.t1.count, 1);
  assert.equal(warrantyReport({ orders: { w1 }, fromTs: 0, toTs: 1 }).count, 0);
});
