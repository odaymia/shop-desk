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

/* ---------- per-job warranties, part charging, supplier returns ---------- */
import { jobTerms, cleanJobWarranty, stampJobWarranty, termsForLine, planPct, warrantyCharged, termsText } from "../src/lib/workWarranty.js";
import { partReturns, returnRecord, returnTotals } from "../src/lib/partReturns.js";

const padsJob = { id: "j1", name: "Front brakes", warranty: { parts: { mode: "lifetime" }, labor: { mode: "custom", months: 24, miles: 24000 } } };

test("a job's own warranty: lifetime parts, its own length on labor, or the shop's", () => {
  assert.deepEqual(jobTerms(padsJob, "part"), { lifetime: true, months: 0, miles: 0 });
  assert.deepEqual(jobTerms(padsJob, "sublet"), { lifetime: true, months: 0, miles: 0 });
  assert.deepEqual(jobTerms(padsJob, "labor"), { months: 24, miles: 24000 });
  assert.equal(jobTerms({ name: "x" }, "part"), null);
  assert.equal(jobTerms({ warranty: { parts: { mode: "custom", months: "", miles: "" } } }, "part"), null); // custom with nothing typed = standard
  assert.deepEqual(cleanJobWarranty({ parts: { mode: "shop" }, labor: { mode: "shop", months: 5 } }), null);
  assert.deepEqual(cleanJobWarranty({ parts: { mode: "lifetime", months: 9 }, labor: { mode: "custom", months: "24", miles: "24,000" } }), padsJob.warranty);
  assert.deepEqual(cleanJobWarranty({ parts: { mode: "none" } }), { parts: { mode: "none" } });
  assert.equal(termsText({ lifetime: true }), "lifetime");
  assert.equal(termsText({ none: true }), "no warranty");
});

test("the promise is stamped on the job's lines at the sale and wins over later changes", () => {
  const sold = stampJobWarranty([{ id: "1", kind: "part", job: "Front brakes" }, { id: "2", kind: "labor", job: "Front brakes" }, { id: "3", kind: "fee", job: "Front brakes" }], padsJob);
  assert.deepEqual(sold[0].warrantyTerms, { lifetime: true, months: 0, miles: 0 });
  assert.deepEqual(sold[1].warrantyTerms, { months: 24, miles: 24000 });
  assert.equal(sold[2].warrantyTerms, undefined);
  const jobsNow = { j1: { ...padsJob, warranty: { parts: { mode: "none" } } } }; // the job was changed since
  assert.equal(termsForLine(sold[0], jobsNow, {}).lifetime, true);
  /* an older invoice with no stamp goes by the job of that name today, then the shop */
  assert.equal(termsForLine({ kind: "part", job: " front BRAKES " }, { j1: padsJob }, {}).lifetime, true);
  assert.deepEqual(termsForLine({ kind: "labor", job: "Something else" }, { j1: padsJob }, { workWarranty: { months: 6, miles: 6000 } }), { months: 6, miles: 6000 });
  assert.deepEqual(stampJobWarranty([{ id: "1", kind: "part" }], { name: "plain" }), [{ id: "1", kind: "part" }]);
});

test("lifetime never runs out; no warranty is never covered", () => {
  const far = sold + 3000 * DAY;
  const life = coverage({ at: sold, miles: 1000, now: far, currentMiles: 200000, terms: { lifetime: true } });
  assert.equal(life.state, "in");
  assert.match(coverageText(life, { lifetime: true }), /^Lifetime warranty\. Done 8\.2 years ago, 199,000 miles driven since\./);
  const none = coverage({ at: sold, miles: 0, now: sold + DAY, currentMiles: 0, terms: { none: true } });
  assert.equal(none.state, "out");
  assert.match(coverageText(none, { none: true }), /^Sold with no warranty/);
});

test("how to charge, in one step", () => {
  const part = { kind: "part" };
  const labor = { kind: "labor" };
  assert.deepEqual([planPct("auto", part, "in"), planPct("auto", labor, "out"), planPct("auto", labor, "check")], [0, 100, 0]);
  assert.deepEqual([planPct("free", part, "out"), planPct("free", labor, "out")], [0, 0]);
  assert.deepEqual([planPct("partsFree", part, "in"), planPct("partsFree", labor, "in"), planPct("partsFree", { kind: "sublet" }, "in")], [0, 100, 0]);
  assert.deepEqual([planPct("laborFree", part, "in"), planPct("laborFree", labor, "in")], [100, 0]);
});

test("parts free, labor charged: the labor comes over at its price and still belongs to the warranty job", () => {
  const lines = warrantyLines({ from: brakes, lineIds: ["a", "b", "c"], parts, mkId, cause: "part", pay: { c: 100, b: 50 }, returnParts: true });
  const [pads, rotor, labor] = lines;
  assert.equal(pads.price, 0);
  assert.equal(pads.details, "Covered under warranty: no charge.");
  assert.equal(rotor.price, 37.5); // half of 75
  assert.equal(rotor.details, "Covered in part by the warranty: you pay 50% of the regular price.");
  assert.equal(labor.rate, 160);
  assert.equal(labor.details, "Not covered by the warranty: regular price.");
  assert.ok(lines.every(isWarrantyLine));
  assert.equal(pads.warrantyOf.vendorReturn, true);
  assert.equal(rotor.warrantyOf.vendorReturn, true);
  assert.equal(labor.warrantyOf.vendorReturn, undefined); // labor doesn't go back to a supplier
  const ticket = { id: "o9", status: "open", lines };
  assert.equal(warrantyCharged(ticket), 315); // 2 × 37.50 + 1.5 × 160
  assert.equal(warrantyValue(ticket), 164.99); // 89.99 + 75 covered
  const t = orderTotals(ticket, cfg);
  assert.equal(t.parts, 75);
  assert.equal(t.labor, 240);
  assert.equal(t.supplies, 12); // shop supplies follow the labor that is charged
  /* a price typed on the ticket afterwards changes what was covered */
  const edited = { ...ticket, lines: lines.map((l) => (l === pads ? { ...l, price: 20 } : l)) };
  assert.equal(warrantyValue(edited), 144.99);
  assert.equal(warrantyValue({ lines: [{ ...pads, price: 500 }] }), 0); // never negative
});

test("the redo carries the promise the work was sold with", () => {
  const first = { ...brakes, lines: stampJobWarranty(brakes.lines, padsJob) };
  const lines = warrantyLines({ from: first, lineIds: ["a", "c"], parts, mkId, jobs: { j1: padsJob } });
  assert.equal(lines[0].warrantyTerms.lifetime, true);
  assert.deepEqual(lines[1].warrantyTerms, { months: 24, miles: 24000 });
  /* no stamp on the old invoice: found by the job's name */
  const viaName = warrantyLines({ from: brakes, lineIds: ["a"], parts, mkId, jobs: { j1: padsJob } });
  assert.equal(viaName[0].warrantyTerms.lifetime, true);
});

test("failed parts owed back to the supplier, and where each one stands", () => {
  const lines = warrantyLines({ from: brakes, lineIds: ["a", "b", "c"], parts, mkId, returnParts: true });
  const w1 = { id: "w1", number: 1400, status: "invoiced", invoicedAt: sold + 40 * DAY, customerId: "c1", vehicleId: "v1", lines };
  const noReturn = { id: "w2", number: 1401, status: "open", createdAt: sold + 41 * DAY, lines: warrantyLines({ from: brakes, lineIds: ["a"], parts, mkId }) };
  const voided = { id: "w3", number: 1402, status: "void", lines: warrantyLines({ from: brakes, lineIds: ["a"], parts, mkId, returnParts: true }) };
  const stock = { p1: { id: "p1", cost: 44, vendorId: "ven1" }, p2: { id: "p2", cost: 33 } };
  let rows = partReturns({ orders: { o1: brakes, w1, noReturn, voided }, parts: stock, records: {} });
  assert.equal(rows.length, 2); // the two parts on w1; not the labor, not the unmarked or voided tickets
  const padsRow = rows.find((r) => r.description === "Front brake pads");
  assert.equal(padsRow.vendorId, "ven1"); // the part's usual vendor
  assert.equal(padsRow.status, "todo");
  assert.equal(padsRow.fromNumber, 1200);
  assert.equal(padsRow.cost, 44);
  assert.deepEqual(returnTotals(rows), { open: 2, toSend: 2, waiting: 0, owed: 110, credited: 0, denied: 0 });

  const rec = returnRecord(padsRow, { status: "credited", credit: "$40.00", ref: " CM-88 " }, 5);
  assert.deepEqual(rec, { orderId: "w1", lineId: padsRow.lineId, vendorId: "ven1", status: "credited", ref: "CM-88", credit: 40, updatedAt: 5 });
  const rotorRow = rows.find((r) => r.description === "Front rotor");
  const records = { [padsRow.id]: rec, [rotorRow.id]: returnRecord(rotorRow, { status: "sent", vendorId: "ven2" }, 6) };
  rows = partReturns({ orders: { w1 }, parts: stock, records });
  assert.deepEqual(returnTotals(rows), { open: 1, toSend: 0, waiting: 1, owed: 66, credited: 40, denied: 0 });
  assert.equal(rows.find((r) => r.description === "Front rotor").vendorId, "ven2");
  assert.equal(returnRecord(padsRow, { status: "nonsense" }, 1).status, "todo");

  /* the report nets the credit that came back */
  const r = warrantyReport({ orders: { o1: brakes, w1 }, fromTs: 0, toTs: sold + 99 * DAY, returns: records });
  assert.equal(r.cost, 110);
  assert.equal(r.credit, 40);
  assert.equal(r.charged, 0);
});
