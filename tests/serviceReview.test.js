import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SERVICE_INTERVALS, lastDoneMap, serviceStatus, serviceReview, reviewCounts, mergeMotorIntervals, filterApplicable, servicePart } from "../src/lib/serviceReview.js";

const now = Date.UTC(2026, 8, 23);
const day = 24 * 3600 * 1000;
const INT = [
  { id: "oil", name: "Engine oil & filter", miles: 5000, months: 6, match: "oil change | engine oil", price: 0 },
  { id: "coolant", name: "Coolant flush", miles: 60000, months: 60, match: "coolant flush | antifreeze", price: 130 },
  { id: "cabinAir", name: "Cabin air filter", miles: 30000, months: 24, match: "cabin air filter | cabin filter", price: 55 },
];

test("lastDoneMap finds the newest performed order per service", () => {
  const orders = {
    a: { id: "a", status: "invoiced", invoicedAt: now - 400 * day, mileageOut: 40000, lines: [{ kind: "labor", description: "Full oil change" }] },
    b: { id: "b", status: "invoiced", invoicedAt: now - 100 * day, mileageOut: 55000, lines: [{ kind: "labor", description: "Engine oil & filter" }, { kind: "labor", description: "Coolant flush service" }] },
    c: { id: "c", status: "estimate", invoicedAt: now - 1 * day, mileageOut: 60000, lines: [{ kind: "labor", description: "Cabin air filter" }] }, // not invoiced -> ignored
    self: { id: "self", status: "invoiced", invoicedAt: now, mileageOut: 60000, lines: [{ kind: "labor", description: "Oil change" }] },
  };
  const m = lastDoneMap(orders, INT, "self");
  assert.equal(m.oil.mileage, 55000); // order b is newer than a
  assert.equal(m.coolant.mileage, 55000);
  assert.equal(m.cabinAir, undefined); // only on an estimate -> not counted
});

test("serviceStatus: due by miles or months, soon at 80%, else done", () => {
  const oil = INT[0]; // 5000 mi / 6 mo
  assert.equal(serviceStatus(oil, { at: now - 30 * day, mileage: 50000 }, 56000, now), "due"); // 6000 mi since
  assert.equal(serviceStatus(oil, { at: now - 200 * day, mileage: 55000 }, 56000, now), "due"); // >6 months
  assert.equal(serviceStatus(oil, { at: now - 10 * day, mileage: 55000 }, 59200, now), "soon"); // 4200/5000 = 84%
  assert.equal(serviceStatus(oil, { at: now - 10 * day, mileage: 55000 }, 56000, now), "done"); // 1000 mi, fresh
});

test("serviceStatus: never done -> due if car is past the interval, else unknown", () => {
  const coolant = INT[1]; // 60000 mi
  assert.equal(serviceStatus(coolant, null, 70000, now), "due");
  assert.equal(serviceStatus(coolant, null, 20000, now), "unknown");
});

test("serviceReview: rows ordered due-first, with next-due mileage", () => {
  const orders = {
    b: { id: "b", status: "invoiced", invoicedAt: now - 20 * day, mileageOut: 55000, lines: [{ kind: "labor", description: "Engine oil change" }] },
  };
  const rows = serviceReview(INT, orders, 61000, "self", now);
  // oil last at 55000, now 61000 -> 6000 since -> due; coolant never, 61000>60000 -> due; cabinAir never, 61000>30000 -> due
  assert.equal(rows[0].status, "due");
  const oil = rows.find((r) => r.id === "oil");
  assert.equal(oil.status, "due");
  assert.equal(oil.nextDueMiles, 60000); // 55000 + 5000
  const c = reviewCounts(rows);
  assert.equal(c.due, 3);
});

test("mergeMotorIntervals overrides intervals from the factory schedule, prefers Replace over Inspect", () => {
  const motor = [
    { name: "Engine Oil & Filter Replace", miles: 7500, months: 12 },
    { name: "Cabin Air Filter Inspect", miles: 15000, months: 0 },
    { name: "Cabin Air Filter Replace", miles: 30000, months: 36 }, // preferred over the Inspect
    { name: "Cooling System Fluid Replace", miles: 100000, months: 120 },
  ];
  const { intervals, source, matched } = mergeMotorIntervals(DEFAULT_SERVICE_INTERVALS, motor);
  assert.equal(source, "factory");
  assert.ok(matched >= 3);
  const oil = intervals.find((s) => s.id === "oil");
  assert.equal(oil.miles, 7500); // from MOTOR, not the 5000 generic
  assert.equal(oil.source, "factory");
  const cabin = intervals.find((s) => s.id === "cabinAir");
  assert.equal(cabin.miles, 30000); // the Replace entry, not the 15000 Inspect
  const coolant = intervals.find((s) => s.id === "coolant");
  assert.equal(coolant.miles, 100000); // "Cooling System..." matched via motorKeys
  const trans = intervals.find((s) => s.id === "trans");
  assert.equal(trans.source, "store"); // MOTOR didn't cover it -> store kept
});

test("mergeMotorIntervals with no MOTOR data keeps store", () => {
  const { source, intervals } = mergeMotorIntervals(DEFAULT_SERVICE_INTERVALS, []);
  assert.equal(source, "store");
  assert.ok(intervals.every((s) => s.source === "store"));
});

test('mergeMotorIntervals mode "store" ignores MOTOR entirely', () => {
  const motor = [{ name: "Engine Oil & Filter Replace", miles: 7500, months: 12 }];
  const { intervals, source } = mergeMotorIntervals(DEFAULT_SERVICE_INTERVALS, motor, "store");
  assert.equal(source, "store");
  const oil = intervals.find((s) => s.id === "oil");
  assert.equal(oil.miles, 5000); // store value, MOTOR ignored
  assert.equal(oil.source, "store");
  assert.equal(oil.motorMiles, 0);
});

test('mergeMotorIntervals mode "both" keeps store + motor numbers', () => {
  const motor = [{ name: "Engine Oil & Filter Replace", miles: 7500, months: 12 }];
  const oil = mergeMotorIntervals(DEFAULT_SERVICE_INTERVALS, motor, "both").intervals.find((s) => s.id === "oil");
  assert.equal(oil.storeMiles, 5000);
  assert.equal(oil.motorMiles, 7500);
  assert.equal(oil.miles, 7500); // effective = manufacturer
});

test('serviceStatus: "inspect" basis is always inspect, never overdue by miles', () => {
  const air = { id: "engineAir", basis: "inspect", miles: 30000, months: 36 };
  assert.equal(serviceStatus(air, null, 200000, now), "inspect");
  assert.equal(serviceStatus(air, { at: now - 900 * day, mileage: 10000 }, 200000, now), "inspect");
});

test("filterApplicable hides equipment the vehicle lacks (per MOTOR names)", () => {
  const ints = [
    { id: "oil", name: "Oil" },
    { id: "psFluid", name: "Power steering", requiresFluid: "power steering" },
    { id: "diff", name: "Differential", requiresFluid: "differential" },
  ];
  // MOTOR shows engine oil + differential, but NO power steering (electric)
  const motorNames = ["Engine Oil Fluid Type", "Differential Fluid Type"];
  const kept = filterApplicable(ints, motorNames).map((s) => s.id);
  assert.deepEqual(kept, ["oil", "diff"]); // psFluid hidden
  // no MOTOR data -> keep everything (can't tell)
  assert.equal(filterApplicable(ints, []).length, 3);
});

test("default interval table is well-formed", () => {
  assert.ok(DEFAULT_SERVICE_INTERVALS.length >= 10);
  assert.ok(DEFAULT_SERVICE_INTERVALS.every((s) => s.id && s.name && s.match && s.miles > 0));
});

import { mergeMotorIntervals as mergeMI } from "../src/lib/serviceReview.js";

test("factory schedule: replace beats inspect, severe-only drops out of normal, lifetime fluids say so", () => {
  const intervals = [
    { id: "af", name: "Engine air filter", miles: 15000, months: 12, motorKeys: ["air filter"] },
    { id: "cool", name: "Coolant flush", miles: 30000, months: 24, motorKeys: ["coolant"] },
    { id: "atf", name: "Transmission fluid service", miles: 30000, months: 24, motorKeys: ["transmission fluid", "transaxle fluid"] },
  ];
  /* shaped like the 2010 Camry 2.5L sandbox answer */
  const motor = [
    { name: "Engine Air Filter Element Inspect", serviceType: "Inspect", miles: 0, months: 0, severeMiles: 5000, severeMonths: 6 },
    { name: "Engine Air Filter Element Inspect", serviceType: "Inspect", miles: 15000, months: 18 },
    { name: "Engine Air Filter Element Replace", serviceType: "Replace", miles: 30000, months: 36, severeMiles: 15000, severeMonths: 18 },
    { name: "Engine Coolant Inspect", serviceType: "Inspect", miles: 15000, months: 18 },
    { name: "Engine Coolant Replace", serviceType: "Replace", miles: 100000, months: 120 },
  ];
  const r = mergeMI(intervals, motor, "motor", "normal").intervals;
  const af = r.find((x) => x.id === "af");
  assert.equal(af.miles, 30000);
  assert.equal("motorInspectMiles" in af, false); // an inspect line is never listed
  assert.equal(r.find((x) => x.id === "cool").miles, 100000);
  const atf = r.find((x) => x.id === "atf");
  assert.equal(atf.noFactory, true);
  assert.equal(atf.miles, 30000); // the store interval stands in
  // severe schedule
  assert.equal(mergeMI(intervals, motor, "motor", "severe").intervals.find((x) => x.id === "af").miles, 15000);
});

test("servicePart: exact vehicle filter number wins over a keyword match", () => {
  const parts = {
    p1: { id: "p1", number: "GEN-AIR", description: "Engine air filter", category: "Filters", onHand: 9, price: 10 },
    p2: { id: "p2", number: "CA10467", description: "Engine air filter", category: "Filters", onHand: 2, price: 16 },
  };
  const svc = { id: "engineAir" };
  // no spec: keyword finds an air filter (in-stock first → p1)
  assert.equal(servicePart(parts, svc).id, "p1");
  // with the car's MOTOR spec number: the exact part for this vehicle (p2)
  assert.equal(servicePart(parts, svc, { airFilters: [{ number: "CA10467" }] }).id, "p2");
  // a spec number the shop doesn't stock: fall back to the keyword match
  assert.equal(servicePart(parts, svc, { airFilters: [{ number: "NOT-STOCKED" }] }).id, "p1");
  // a fluid-only service never matches a part
  assert.equal(servicePart(parts, { id: "coolant" }), null);
});

import { vehicleSkips, withServiceSkip, splitBySkip } from "../src/lib/serviceReview.js";

test("not on this car: checked off per vehicle, sticks, and comes back when checked on", () => {
  const car = { id: "v1", make: "Honda", model: "Civic" };
  assert.deepEqual(vehicleSkips(car), []);
  assert.deepEqual(vehicleSkips(null), []);
  const noDiff = withServiceSkip(car, "diff", true);
  assert.deepEqual(noDiff.serviceSkip, ["diff"]);
  assert.equal(car.serviceSkip, undefined); // the original record isn't mutated
  assert.equal(noDiff.make, "Honda"); // the rest of the vehicle is kept
  const both = withServiceSkip(withServiceSkip(noDiff, "psFluid", true), "diff", true); // twice is still once
  assert.deepEqual(both.serviceSkip, ["psFluid", "diff"]);
  assert.deepEqual(withServiceSkip(both, "diff", false).serviceSkip, ["psFluid"]); // checked back on
  assert.deepEqual(vehicleSkips({ serviceSkip: ["diff", "", null, "diff"] }), ["diff"]); // tolerant of junk
});

test("not on this car: skipped rows leave the review, the tally and the due list", () => {
  const orders = {};
  const intervals = [
    { id: "oil", name: "Engine oil & filter", miles: 5000, months: 6, match: "oil change" },
    { id: "diff", name: "Differential fluid service", miles: 45000, months: 48, match: "differential" },
    { id: "psFluid", name: "Power steering fluid service", miles: 75000, months: 72, match: "power steering" },
  ];
  const rows = serviceReview(intervals, orders, 90000, null, now); // all three due on a 90k car with no history
  assert.equal(reviewCounts(rows).due, 3);
  const { on, off } = splitBySkip(rows, ["diff", "psFluid", "gone-from-settings"]);
  assert.deepEqual(on.map((r) => r.id), ["oil"]);
  assert.deepEqual(off.map((r) => r.id).sort(), ["diff", "psFluid"]);
  assert.equal(reviewCounts(on).due, 1);
  // another car with no list keeps everything
  assert.equal(splitBySkip(rows, vehicleSkips({ id: "v2" })).on.length, 3);
});

import { reviewReport } from "../src/lib/serviceReviewReport.js";
import { reviewReportHtml } from "../src/lib/serviceReviewHtml.js";

test("the shop logo sits in the header when given; the report itself carries none until one is attached", () => {
  const report = reviewReport({ cfg: { shopName: "Genie Auto Center", logo: "data:image/png;base64,AAAA" }, vehicle: { year: 2015, make: "Ford", model: "F-150" }, mileage: 1000, rows: [] });
  assert.equal(report.logo, undefined); // print attaches the full logo, the texted link a shrunk copy
  const plain = reviewReportHtml(report);
  assert.ok(!plain.includes("<img"));
  assert.ok(plain.includes("Genie Auto Center"));
  const withLogo = reviewReportHtml({ ...report, logo: "data:image/png;base64,AAAA" });
  assert.ok(withLogo.includes('<img class="srLogo" src="data:image/png;base64,AAAA" alt="">'));
  assert.ok(withLogo.indexOf("srLogo\" src") < withLogo.indexOf("Genie Auto Center")); // before the name
  // a hostile value can't break out of the attribute
  assert.ok(!reviewReportHtml({ ...report, logo: '"><script>x</script>' }).includes("<script>"));
});
