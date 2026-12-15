import { test } from "node:test";
import assert from "node:assert/strict";
import { planMenu, cleanPlan, cleanRule, ruleProblem, everyText, ruleText, signPlan, planRows, overLimit, preauthStamp, preauthText, preauthRuleIds, planTrusted, fleetOverview, spendByMonth, fleetCsv, historyOrders, planChanges } from "../src/lib/fleetPlan.js";

const DAY = 86400000;
const now = new Date(2026, 11, 15).getTime();
const menu = planMenu({});
const trans = menu.find((s) => s.id === "trans");
const rule = (over = {}) => cleanRule({ id: "t30", serviceId: "trans", name: "Transmission fluid service", miles: "30,000", months: "", maxPrice: "250", ...over });
const inv = (id, daysAgo, miles, text, vehicleId = "v1") => ({ id, status: "invoiced", vehicleId, invoicedAt: now - daysAgo * DAY, mileageOut: miles, lines: [{ kind: "labor", description: text }] });

test("the plan's service list comes from the shop's own table", () => {
  assert.ok(trans && trans.match.includes("transmission fluid"));
  assert.equal(planMenu({ serviceIntervals: [{ id: "x", name: "Chassis lube", miles: 5000, months: 0, match: "chassis lube", price: 20 }, { id: "off", name: "Hidden", enabled: false }] }).length, 1);
});

test("a rule needs a service and an interval; junk is dropped from a saved plan", () => {
  const r = rule();
  assert.deepEqual(r, { id: "t30", serviceId: "trans", name: "Transmission fluid service", miles: 30000, months: 0, vehicleIds: null, maxPrice: 250, on: true });
  assert.equal(ruleProblem(r), "");
  assert.match(ruleProblem(cleanRule({ id: "a", serviceId: "trans" })), /how often/);
  assert.match(ruleProblem(cleanRule({ id: "a", miles: 5 })), /Pick a service/);
  assert.equal(cleanRule({ id: "a", serviceId: "oil", miles: 5000, vehicleIds: [] }).vehicleIds, null);
  const p = cleanPlan({ rules: [r, { id: "bad" }, "nonsense"], signedBy: { name: " Dana ", email: "Dana@Fleet.com", at: 5, via: "weird" }, log: [{ at: 1 }, null] });
  assert.equal(p.rules.length, 1);
  assert.deepEqual(p.signedBy, { name: "Dana", email: "dana@fleet.com", at: 5, via: "portal" });
  assert.equal(p.log.length, 1);
  assert.deepEqual(cleanPlan(null), { rules: [], signedBy: null, log: [] });
  assert.equal(everyText(rule({ months: 24 })), "every 30,000 miles or 24 months, whichever comes first");
  assert.equal(ruleText(rule({ vehicleIds: ["v1", "v2"] }), (id) => ({ v1: "Truck 1", v2: "Truck 2" })[id]), "Transmission fluid service every 30,000 miles · Truck 1, Truck 2 · up to $250.00");
});

test("every save is signed and logged with what changed", () => {
  assert.throws(() => signPlan({ rules: [rule()] }, { name: " " }, null, now), /name of the person/);
  const v1 = signPlan({ rules: [rule()] }, { name: "Dana Lee", email: "Dana@Fleet.com", via: "portal" }, null, now);
  assert.deepEqual(v1.signedBy, { name: "Dana Lee", email: "dana@fleet.com", at: now, via: "portal" });
  assert.match(v1.log[0].text, /^Added: Transmission fluid service every 30,000 miles · all vehicles · up to \$250\.00$/);
  const v2 = signPlan({ rules: [rule({ maxPrice: 300 }), cleanRule({ id: "o", serviceId: "oil", name: "Engine oil & filter", miles: 5000 })] }, { name: "Sam", via: "phone", recordedBy: "Alex at the desk" }, v1, now + 5);
  assert.equal(v2.log.length, 2);
  assert.match(v2.log[0].text, /Changed: Transmission.*\$300\.00; Added: Engine oil & filter/);
  assert.equal(v2.signedBy.recordedBy, "Alex at the desk");
  const v3 = signPlan({ rules: [v2.rules[1]] }, { name: "Sam", via: "phone" }, v2, now + 9);
  assert.equal(v3.log[0].text, "Removed: Transmission fluid service");
  assert.deepEqual(planChanges(v3, v3), []);
});

test("transmission fluid every 30,000 miles: due when the car has gone that far since it was last done", () => {
  const plan = { rules: [rule()] };
  const orders = { a: inv("a", 400, 61000, "Transmission fluid service"), b: inv("b", 30, 88000, "Oil change") };
  const at = (mileage) => planRows({ plan, menu, vehicleId: "v1", orders, mileage, now })[0];
  assert.equal(at(90500).status, "soon"); // 29,500 of 30,000
  assert.equal(at(91000).status, "due");
  assert.equal(at(70000).status, "done");
  assert.equal(at(91000).nextDueMiles, 91000);
  assert.deepEqual(at(91000).last, { at: now - 400 * DAY, mileage: 61000 });
  /* never done here: due once the odometer passes the interval */
  assert.equal(planRows({ plan, menu, vehicleId: "v1", orders: { b: orders.b }, mileage: 45000, now })[0].status, "due");
  assert.equal(planRows({ plan, menu, vehicleId: "v1", orders: { b: orders.b }, mileage: 12000, now })[0].status, "unknown");
  /* the ticket being written doesn't count as history */
  const open = { ...inv("c", 0, 91000, "Transmission fluid service"), status: "invoiced" };
  assert.equal(planRows({ plan, menu, vehicleId: "v1", orders: { ...orders, c: open }, mileage: 91000, now, exceptId: "c" })[0].status, "due");
  assert.equal(planRows({ plan, menu, vehicleId: "v1", orders: { ...orders, c: open }, mileage: 91000, now })[0].status, "done");
});

test("by time, by chosen vehicles, paused rules, and services the shop no longer lists", () => {
  const byTime = { rules: [rule({ miles: 0, months: 12 })] };
  const orders = { a: inv("a", 400, 61000, "Transmission flush") };
  assert.equal(planRows({ plan: byTime, menu, vehicleId: "v1", orders, mileage: 0, now })[0].status, "due"); // 13 months
  assert.equal(planRows({ plan: { rules: [rule({ miles: 0, months: 24 })] }, menu, vehicleId: "v1", orders, mileage: 0, now })[0].status, "done");
  const some = { rules: [rule({ vehicleIds: ["v2"] })] };
  assert.equal(planRows({ plan: some, menu, vehicleId: "v1", orders, mileage: 99999, now }).length, 0);
  assert.equal(planRows({ plan: some, menu, vehicleId: "v2", orders: {}, mileage: 99999, now }).length, 1);
  assert.equal(planRows({ plan: { rules: [rule({ on: false })] }, menu, vehicleId: "v1", orders, mileage: 99999, now }).length, 0);
  const gone = planRows({ plan: { rules: [rule({ serviceId: "retired" })] }, menu, vehicleId: "v1", orders, mileage: 99999, now })[0];
  assert.equal(gone.status, "unknown");
  assert.equal(gone.service, null);
});

test("the price limit, and the approval that rides on the ticket line", () => {
  const r = rule();
  assert.equal(overLimit(r, 250), false);
  assert.equal(overLimit(r, 250.01), true);
  assert.equal(overLimit(rule({ maxPrice: 0 }), 9999), false); // no limit set
  const plan = signPlan({ rules: [r] }, { name: "Dana Lee", email: "dana@fleet.com", via: "portal" }, null, now);
  const stamp = preauthStamp(plan, r);
  assert.deepEqual(stamp, { ruleId: "t30", name: "Dana Lee", email: "dana@fleet.com", at: now, via: "portal", every: "every 30,000 miles", maxPrice: 250 });
  assert.equal(preauthText(stamp, () => "Dec 15, 2026"), "Pre-authorized on the fleet service plan (every 30,000 miles) by Dana Lee on the fleet portal on Dec 15, 2026.");
  assert.deepEqual([...preauthRuleIds({ lines: [{ id: "1", fleetPlan: stamp }, { id: "2" }] })], ["t30"]);
});

test("a plan saved from the portal is only trusted under the account's own email", () => {
  const plan = signPlan({ rules: [rule()] }, { name: "Dana", email: "dana@fleet.com", via: "portal" }, null, now);
  assert.equal(planTrusted(plan, { email: " Dana@Fleet.com " }), true);
  assert.equal(planTrusted(plan, { email: "someone@else.com" }), false);
  assert.equal(planTrusted(plan, { email: "" }), false);
  assert.equal(planTrusted(signPlan({ rules: [rule()] }, { name: "Dana", via: "phone" }, null, now), { email: "" }), true); // taken down by the shop
  assert.equal(planTrusted({ rules: [rule()] }, { email: "dana@fleet.com" }), false); // nobody signed it
});

const pv = (id, name, hist, review) => ({ id, name, plate: id.toUpperCase(), vin: "", mileage: null, history: hist, review });
const h = (daysAgo, miles, total, text, number = 100) => ({ number, date: now - daysAgo * DAY, miles, total, lines: [{ kind: "labor", job: "", text }, { kind: "fee", text: "Disposal" }] });

test("the fleet at a glance: what is due on each vehicle and what was spent", () => {
  const vehicles = [
    pv("v1", "Truck 1", [h(20, 92000, 80, "Oil change"), h(400, 61000, 240, "Transmission fluid service")], { recommended: [{ name: "Brake fluid service", tone: "due" }, { name: "Transmission fluid service", tone: "soon" }] }),
    pv("v2", "Van 2", [h(10, 20000, 60, "Oil change")], { recommended: [{ name: "Tire rotation", tone: "soon" }] }),
    pv("v3", "Car 3", [], null),
  ];
  const plan = { rules: [rule()] };
  assert.equal(historyOrders(vehicles[0])[0].lines.length, 1); // fees aren't work
  const o = fleetOverview({ vehicles, plan, menu, now });
  assert.deepEqual(o.cars.map((c) => c.id), ["v1", "v2", "v3"]); // most due first
  assert.deepEqual(o.cars[0].due, [{ name: "Transmission fluid service", plan: true }, { name: "Brake fluid service", plan: false }]);
  assert.deepEqual(o.cars[0].soon, []); // the plan's verdict replaced the shop's "soon" for the same service
  assert.equal(o.cars[0].miles, 92000);
  assert.equal(o.cars[0].spent12, 80);
  assert.equal(o.cars[0].spentAll, 320);
  assert.deepEqual(o.cars[1].soon, [{ name: "Tire rotation", plan: false }]);
  assert.deepEqual({ vehicles: o.vehicles, dueCars: o.dueCars, dueItems: o.dueItems, soonItems: o.soonItems, spent12: o.spent12, visits12: o.visits12 }, { vehicles: 3, dueCars: 1, dueItems: 2, soonItems: 1, spent12: 140, visits12: 2 });
  const months = spendByMonth(vehicles, 12, now);
  assert.equal(months.length, 12);
  assert.deepEqual([months[11].key, months[11].total, months[11].visits], ["2026-12", 60, 1]);
  assert.equal(months[10].total, 80);
});

test("the spreadsheet: newest first, quoted where needed, no formula cells", () => {
  const csv = fleetCsv([pv("v1", 'Truck "Big" 1', [h(400, 61000, 240, "Transmission fluid, flush", 77), h(20, 92000, 80.5, "=HYPERLINK(1)", 78)], null)]);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines[0], "Vehicle,Plate,VIN,Date,Invoice,Mileage,Work done,Total");
  assert.equal(lines[1], '"Truck ""Big"" 1",V1,,2026-11-25,78,92000,\'=HYPERLINK(1),80.50');
  assert.equal(lines[2], '"Truck ""Big"" 1",V1,,2025-11-10,77,61000,"Transmission fluid, flush",240.00');
});
