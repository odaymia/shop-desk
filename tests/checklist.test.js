import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CHECKLIST, startChecklist, replacedOnTicket, syncChecklist, recommendedServices, cycle, withDepthDefault, checklistSummary, optionsOf, normalizeChecklist, priorChecklist, applyEquipment, naOptionOf, isProblem, sideOf, withPitItems } from "../src/lib/checklist.js";
import { DEFAULT_OIL_PACKAGES, oilPackageLines } from "../src/lib/oilchange.js";

const byId = (items, id) => items.find((x) => x.id === id);

test("an oil change on the ticket marks engine oil and the filter Replaced, the rest start at their defaults", () => {
  let n = 0;
  const lines = oilPackageLines(DEFAULT_OIL_PACKAGES[0], 5, null, null, () => `L${++n}`);
  const items = startChecklist(DEFAULT_CHECKLIST, lines, null);
  assert.equal(items.length, DEFAULT_CHECKLIST.length);
  assert.equal(byId(items, "oil").value, "Replaced");
  assert.equal(byId(items, "oil").auto, true);
  assert.equal(byId(items, "oilFilter").value, "Replaced");
  assert.equal(byId(items, "airFilter").value, "Checked OK");
  assert.equal(byId(items, "rearDiff").value, "At your request");
  assert.equal(byId(items, "tirePsi").value, "F35 R35");
  assert.equal(byId(items, "lfDepth").value, "");
});

test("a cabin filter line marks the cabin filter, not the engine air filter, and the other way round", () => {
  const cabin = [{ kind: "part", description: "Cabin air filter", job: "" }];
  const engine = [{ kind: "part", description: "Engine air filter", job: "Air filter replacement" }];
  assert.equal(replacedOnTicket(byId(DEFAULT_CHECKLIST, "cabinFilter"), cabin), true);
  assert.equal(replacedOnTicket(byId(DEFAULT_CHECKLIST, "airFilter"), cabin), false);
  assert.equal(replacedOnTicket(byId(DEFAULT_CHECKLIST, "airFilter"), engine), true);
  assert.equal(replacedOnTicket(byId(DEFAULT_CHECKLIST, "cabinFilter"), engine), false);
  /* notes never count */
  assert.equal(replacedOnTicket(byId(DEFAULT_CHECKLIST, "oilFilter"), [{ kind: "note", description: "customer asked about the oil filter" }]), false);
});

test("nothing on the ticket leaves a blank checklist at defaults, and the empty auto never matches", () => {
  const items = startChecklist(DEFAULT_CHECKLIST, [], null);
  assert.ok(items.every((it) => !it.auto));
  assert.equal(byId(items, "washer").value, "Added");
  assert.equal(replacedOnTicket(byId(DEFAULT_CHECKLIST, "washer"), [{ kind: "part", description: "anything" }]), false);
});

test("tire pressure comes back from the car's last visit; choices do not", () => {
  const prior = [
    { id: "tirePsi", value: "F33 R36" },
    { id: "airFilter", value: "Replaced" },
  ];
  const items = startChecklist(DEFAULT_CHECKLIST, [], prior);
  assert.equal(byId(items, "tirePsi").value, "F33 R36");
  assert.equal(byId(items, "airFilter").value, "Checked OK");
});

test("priorChecklist is the car's latest filled one, skipping deleted and the ticket itself", () => {
  const orders = {
    a: { id: "a", vehicleId: "v1", createdAt: 1, checklist: { items: [{ id: "tirePsi", value: "old" }] } },
    b: { id: "b", vehicleId: "v1", createdAt: 2, invoicedAt: 3, checklist: { items: [{ id: "tirePsi", value: "new" }] } },
    c: { id: "c", vehicleId: "v1", createdAt: 9, status: "deleted", checklist: { items: [{ id: "tirePsi", value: "gone" }] } },
    d: { id: "d", vehicleId: "v1", createdAt: 10, checklist: { items: [{ id: "tirePsi", value: "self" }] } },
  };
  assert.equal(priorChecklist(orders, "v1", "d")[0].value, "new");
  assert.equal(priorChecklist(orders, "v2", "d"), null);
});

test("space cycles through the choices and wraps; number keys map onto the same list", () => {
  const opts = optionsOf(byId(DEFAULT_CHECKLIST, "wipers"), DEFAULT_CHECKLIST);
  assert.deepEqual(opts, ["Checked OK", "Replaced", "Recommend", "At your request"]);
  assert.equal(cycle(opts, "Checked OK"), "Replaced");
  assert.equal(cycle(opts, "At your request"), "Checked OK");
  assert.equal(cycle(opts, "Checked OK", -1), "At your request");
  assert.equal(cycle(opts, "something else"), "Checked OK");
  /* Replaced is always offered so an auto-marked item can be set back */
  assert.ok(optionsOf({ id: "x", options: ["Full", "Added"] }, []).includes("Replaced"));
});

test("stepping onto a blank tire depth copies the last one entered", () => {
  let items = startChecklist(DEFAULT_CHECKLIST, [], null);
  const lf = items.findIndex((x) => x.id === "lfDepth");
  assert.equal(withDepthDefault(items, lf), items); // nothing entered yet
  items = items.map((x) => (x.id === "lfDepth" ? { ...x, value: "8" } : x));
  items = withDepthDefault(items, lf + 1);
  assert.equal(byId(items, "rfDepth").value, "8");
  /* an entered value is never overwritten */
  items = items.map((x) => (x.id === "lrDepth" ? { ...x, value: "6" } : x));
  assert.equal(byId(withDepthDefault(items, lf + 2), "lrDepth").value, "6");
});

test("the summary prints depths in 32nds and leaves blanks blank", () => {
  const s = checklistSummary([
    { id: "lfDepth", label: "Front driver side tire depth", kind: "depth", value: "8" },
    { id: "rrDepth", label: "Rear passenger side tire depth", kind: "depth", value: "" },
    { id: "oil", label: "Engine oil", kind: "choice", value: "Replaced" },
  ]);
  assert.deepEqual(s, [
    { label: "Front driver side tire depth", text: "8/32nds" },
    { label: "Rear passenger side tire depth", text: "" },
    { label: "Engine oil", text: "Replaced" },
  ]);
});

test("syncChecklist: adding a service flips the item to Replaced, removing it puts back what it was", () => {
  // the tech marked the air filter Recommend during the walk-around
  let items = startChecklist(DEFAULT_CHECKLIST, [], null).map((it) => (it.id === "airFilter" ? { ...it, value: "Recommend" } : it));
  assert.equal(byId(items, "airFilter").value, "Recommend");

  // customer says yes — the air filter replacement goes on the ticket
  const withFilter = [{ kind: "part", description: "Engine air filter", job: "Air filter replacement" }];
  items = syncChecklist(items, withFilter, DEFAULT_CHECKLIST);
  assert.equal(byId(items, "airFilter").value, "Replaced");
  assert.equal(byId(items, "airFilter").auto, true);

  // customer changes their mind — the line comes off, it goes back to Recommend
  items = syncChecklist(items, [], DEFAULT_CHECKLIST);
  assert.equal(byId(items, "airFilter").value, "Recommend");
  assert.equal(byId(items, "airFilter").auto, false);
});

test("syncChecklist: a manual choice the ticket doesn't drive is left alone, and no-op returns the same array", () => {
  const items = startChecklist(DEFAULT_CHECKLIST, [], null).map((it) => (it.id === "wipers" ? { ...it, value: "Recommend" } : it));
  const same = syncChecklist(items, [{ kind: "part", description: "Oil filter", job: "Oil change" }], DEFAULT_CHECKLIST);
  assert.equal(byId(same, "wipers").value, "Recommend"); // untouched — no wiper on the ticket
  assert.equal(byId(same, "oilFilter").value, "Replaced"); // the oil filter line did flip
  // running it again with the same lines changes nothing and returns the same reference
  assert.equal(syncChecklist(same, [{ kind: "part", description: "Oil filter", job: "Oil change" }], DEFAULT_CHECKLIST), same);
});

test("syncChecklist: an item auto-flipped at creation reverts to its default when the service comes off", () => {
  let n = 0;
  const lines = oilPackageLines(DEFAULT_OIL_PACKAGES[0], 5, null, null, () => `L${++n}`);
  let items = startChecklist(DEFAULT_CHECKLIST, lines, null);
  assert.equal(byId(items, "oilFilter").value, "Replaced");
  items = syncChecklist(items, [], DEFAULT_CHECKLIST); // whole oil change removed
  assert.equal(byId(items, "oilFilter").value, "Checked OK"); // back to its default
  assert.equal(byId(items, "oilFilter").auto, false);
});

test("optionsOf offers Recommend on a serviceable item even when a saved config predates it", () => {
  // an older saved air-filter item with no Recommend and no recommend fields
  const oldItem = { id: "airFilter", label: "Air filter", kind: "choice", options: ["Checked OK", "Replaced", "At your request"] };
  const opts = optionsOf(oldItem, [oldItem]);
  assert.ok(opts.includes("Recommend")); // added from the standard default
  // an item with no recommend estimate anywhere (engine oil) does not get it
  const oil = { id: "oil", label: "Engine oil", kind: "choice", options: ["Level OK", "Replaced"] };
  assert.ok(!optionsOf(oil, [oil]).includes("Recommend"));
});

test("replacedOnTicket also matches a part by its inventory category, not just its text", () => {
  const wipers = byId(DEFAULT_CHECKLIST, "wipers");
  const line = [{ kind: "part", partId: "b1", description: "Bosch ICON 22A", job: "" }];
  assert.equal(replacedOnTicket(wipers, line), false); // "Bosch ICON 22A" alone doesn't say wiper
  assert.equal(replacedOnTicket(wipers, line, { b1: { category: "Wipers" } }), true); // filed under Wipers
});

test("syncChecklist flips wipers to Replaced from a brand-named blade's category", () => {
  const items = startChecklist(DEFAULT_CHECKLIST, [], null);
  const lines = [{ kind: "part", partId: "b1", description: "Bosch 22A", job: "" }];
  const next = syncChecklist(items, lines, DEFAULT_CHECKLIST, { b1: { category: "Wipers" } });
  assert.equal(byId(next, "wipers").value, "Replaced");
  assert.equal(byId(next, "wipers").auto, true);
});

test("recommendedServices lists the items marked Recommend with their label and estimated price", () => {
  const items = startChecklist(DEFAULT_CHECKLIST, [], null).map((it) =>
    it.id === "airFilter" || it.id === "cabinFilter" ? { ...it, value: "Recommend" } : it
  );
  const recs = recommendedServices(items, DEFAULT_CHECKLIST);
  assert.deepEqual(recs, [
    { id: "airFilter", label: "Engine air filter replacement", price: 30 },
    { id: "cabinFilter", label: "Cabin air filter replacement", price: 40 },
  ]);
});

test("recommendedServices falls back to the standard price for a pre-existing config that lacks it", () => {
  // an older saved item: has the id but no recommendPrice/recommendLabel
  const items = [{ id: "airFilter", label: "Air filter", kind: "choice", value: "Recommend" }];
  const oldCfg = [{ id: "airFilter", label: "Air filter", kind: "choice", options: ["Checked OK", "Recommend"], value: "Checked OK" }];
  const recs = recommendedServices(items, oldCfg);
  assert.equal(recs[0].price, 30); // from the standard default
  assert.equal(recs[0].label, "Engine air filter replacement");
});

test("recommendedServices ignores non-recommended items and prices a custom item at 0 (ask us)", () => {
  const items = [
    { id: "airFilter", value: "Checked OK" },
    { id: "custom1", label: "Serpentine belt", kind: "choice", value: "Recommend" },
  ];
  const recs = recommendedServices(items, [{ id: "custom1", label: "Serpentine belt", kind: "choice", options: ["Checked OK", "Recommend"] }]);
  assert.deepEqual(recs, [{ id: "custom1", label: "Serpentine belt", price: 0 }]);
});

test("settings rows normalize: comma options, blank labels dropped, text items lose auto", () => {
  const rows = normalizeChecklist([
    { id: "a", label: " Belts ", kind: "choice", options: "Checked OK, Cracked , Replaced", value: "Checked OK", auto: "belt" },
    { label: "", options: "x" },
    { id: "b", label: "Battery volts", kind: "text", value: "12.6", auto: "battery" },
  ]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].options, ["Checked OK", "Cracked", "Replaced"]);
  assert.equal(rows[0].label, "Belts");
  assert.equal(rows[1].auto, "");
  assert.deepEqual(rows[1].options, []);
});

test("applyEquipment marks fluids the car lacks as N/A (from MOTOR names)", () => {
  const items = startChecklist(DEFAULT_CHECKLIST, [], null, {});
  // MOTOR shows differential but NOT power steering (electric)
  const motorNames = ["Engine Oil Fluid Type", "Differential Fluid Type"];
  const out = applyEquipment(items, DEFAULT_CHECKLIST, motorNames);
  const ps = out.find((x) => x.id === "psFluid");
  const rd = out.find((x) => x.id === "rearDiff");
  assert.equal(ps.value, "N/A (electric)"); // no power steering -> N/A
  assert.equal(ps.naAuto, true);
  assert.equal(rd.value, "At your request"); // differential present -> unchanged (default)
  // no MOTOR data -> unchanged
  assert.equal(applyEquipment(items, DEFAULT_CHECKLIST, []).find((x) => x.id === "psFluid").value, "Full");
});

test("naOptionOf finds the N/A choice", () => {
  assert.equal(naOptionOf(["Full", "N/A (electric)", "Can't check"]), "N/A (electric)");
  assert.equal(naOptionOf(["Level OK", "Replaced"]), "");
});

import { checklistIdsForServices, fitChecklistToCar } from "../src/lib/checklist.js";
import { DEFAULT_SERVICE_INTERVALS, skippedServices } from "../src/lib/serviceReview.js";

const svc = (...ids) => DEFAULT_SERVICE_INTERVALS.filter((s) => ids.includes(s.id));

test("not on this car: each service pairs with the right checklist items", () => {
  const ids = (...s) => [...checklistIdsForServices(undefined, svc(...s))].sort();
  assert.deepEqual(ids("diff"), ["frontDiff", "rearDiff"]);
  assert.deepEqual(ids("psFluid"), ["psFluid"]);
  assert.deepEqual(ids("trans"), ["trans"]);
  assert.deepEqual(ids("engineAir"), ["airFilter"]); // not the cabin filter
  assert.deepEqual(ids("cabinAir"), ["cabinFilter"]); // not the engine filter
  assert.deepEqual(ids("oil"), ["oil", "oilFilter"]); // an electric car has neither
  assert.deepEqual(ids("coolant"), ["coolant"]);
  assert.deepEqual(ids("brakeFluid"), ["brakeFluid"]);
  assert.deepEqual(ids("wipers"), ["wipers"]);
  // services with nothing on the checklist touch nothing (tire rotation is not tire pressure or depth)
  assert.deepEqual(ids("tireRotate", "sparkPlugs", "serpentine", "fuelFilter"), []);
  assert.deepEqual(ids(), []);
});

test("not on this car: a shop's own rows pair by wording", () => {
  const cfgItems = [
    { id: "ck1", label: "Rear diff fluid", kind: "choice", options: ["Level OK"], value: "Level OK", auto: "rear diff | rear differential" },
    { id: "ck2", label: "Front diff fluid", kind: "choice", options: ["Level OK"], value: "Level OK", auto: "front diff | front differential" },
    { id: "ck3", label: "Power steering fluid", kind: "choice", options: ["Full"], value: "Full", auto: "power steering fluid" },
  ];
  const rear = [{ id: "svc9", name: "Rear differential service", match: "rear diff | rear differential" }];
  assert.deepEqual([...checklistIdsForServices(cfgItems, rear)], ["ck1"]); // rear only, front stays
  const ps = [{ id: "svc7", name: "Power steering fluid service", match: "power steering fluid | power steering flush" }];
  assert.deepEqual([...checklistIdsForServices(cfgItems, ps)], ["ck3"]);
});

test("not on this car: skipped services come off a fresh checklist and return when checked back on", () => {
  const car = { id: "v1", serviceSkip: ["diff", "psFluid"] };
  const skipped = skippedServices(DEFAULT_SERVICE_INTERVALS, car);
  const fresh = startChecklist(undefined, [], null);
  const fit = fitChecklistToCar(fresh, undefined, skipped);
  const ids = fit.items.map((i) => i.id);
  assert.ok(!ids.includes("rearDiff") && !ids.includes("frontDiff") && !ids.includes("psFluid"));
  assert.ok(ids.includes("trans") && ids.includes("oil") && ids.includes("tirePsi"));
  assert.equal(fit.items.length, fresh.length - 3);
  assert.deepEqual(fit.off.sort(), ["frontDiff", "psFluid", "rearDiff"]);

  // a car with nothing checked off: the very same array back, nothing to save
  const same = fitChecklistToCar(fresh, undefined, skippedServices(DEFAULT_SERVICE_INTERVALS, { id: "v2" }));
  assert.equal(same.items, fresh);
  assert.deepEqual(same.off, []);

  // the tech filled it in, then power steering is checked back on: it returns in its usual spot, answers kept
  const filled = fit.items.map((i) => (i.id === "trans" ? { ...i, value: "Added" } : i));
  const back = fitChecklistToCar(filled, undefined, skippedServices(DEFAULT_SERVICE_INTERVALS, { id: "v1", serviceSkip: ["diff"] }), { off: fit.off, lines: [] });
  const order = back.items.map((i) => i.id);
  assert.ok(order.includes("psFluid") && !order.includes("rearDiff"));
  assert.equal(order.indexOf("psFluid"), order.indexOf("brakeFluid") + 1); // where Settings lists it
  assert.equal(back.items.find((i) => i.id === "trans").value, "Added");
  assert.equal(back.items.find((i) => i.id === "psFluid").value, "Full");
  assert.deepEqual(back.off.sort(), ["frontDiff", "rearDiff"]);
});

test("not on this car: a service sold on this ticket stays on the checklist", () => {
  const lines = [{ kind: "labor", description: "Power steering fluid flush" }];
  const fresh = startChecklist(undefined, lines, null);
  const fit = fitChecklistToCar(fresh, undefined, svc("psFluid", "diff"));
  const ps = fit.items.find((i) => i.id === "psFluid");
  assert.equal(ps.value, "Replaced"); // sold, so recorded
  assert.ok(!fit.items.some((i) => i.id === "rearDiff"));
  assert.ok(!fit.off.includes("psFluid"));
});

test("under-the-car items: a saved list gets them once, and removed ones stay removed", () => {
  const saved = { shopName: "X", checklist: [{ id: "oil", label: "Engine oil" }, { id: "rearDiff", label: "Rear diff" }, { id: "oilPan", label: "Pan (mine)" }] };
  const up = withPitItems(saved);
  assert.deepEqual(up.checklist.map((x) => x.id), ["oil", "rearDiff", "oilPan", "oilLeaks", "drainPlug", "skidPlate"]);
  assert.equal(up.checklist[2].label, "Pan (mine)");
  const trimmed = { ...up, checklist: up.checklist.filter((x) => x.id !== "skidPlate") };
  assert.equal(withPitItems(trimmed), trimmed);
  assert.equal(withPitItems(null), null);
  assert.deepEqual(withPitItems({ shopName: "X" }), { shopName: "X" }); // no list of its own: the standard one applies
});

test("who checks an item: the shop's choice, else the standard list's, and Settings keeps it", () => {
  assert.equal(sideOf({ id: "rearDiff" }, saved0), "pit");
  assert.equal(sideOf({ id: "rearDiff" }, [{ id: "rearDiff", side: "top" }]), "top");
  assert.equal(sideOf({ id: "wipers" }, saved0), "top");
  assert.deepEqual(normalizeChecklist([{ id: "rearDiff", label: "Rear diff" }, { id: "x", label: "CV boots", side: "pit" }, { id: "y", label: "Horn" }]).map((x) => x.side), ["pit", "pit", "top"]);
});
const saved0 = [{ id: "rearDiff", label: "Rear diff" }];

test("problem answers are told by their wording, and an unanswered item isn't printed", () => {
  for (const v of ["Damaged", "Leak seen", "Missing", "Leaking", "Torn"]) assert.equal(isProblem(v), true, v);
  for (const v of ["None seen", "No leaks", "OK", "", "Not damaged", "Replaced", "Recommend", "At your request"]) assert.equal(isProblem(v), false, v);
  assert.deepEqual(optionsOf({ id: "oilLeaks" }, DEFAULT_CHECKLIST), ["None seen", "Leak seen"]);
  assert.deepEqual(checklistSummary([{ label: "Oil pan", kind: "choice", value: "" }, { label: "Drain plug", kind: "choice", value: "Damaged" }]), [{ label: "Drain plug", text: "Damaged" }]);
  assert.equal(startChecklist(undefined, [{ kind: "part", description: "Drain plug gasket" }]).find((x) => x.id === "drainPlug").value, "");
  assert.equal(startChecklist(undefined, [{ kind: "part", description: "Oil drain plug M14" }]).find((x) => x.id === "drainPlug").value, "Replaced");
});

test("front diff moves under the car once, then the shop's own choice holds", () => {
  assert.equal(sideOf({ id: "frontDiff" }), "pit");
  // saved from the first version of the split: front diff up top, skid plate removed by the shop
  const first = { checklistPit: true, checklist: [{ id: "frontDiff", label: "Front diff", side: "top" }, { id: "oilPan", label: "Oil pan", side: "pit" }] };
  const up = withPitItems(first);
  assert.deepEqual(up.checklist.map((x) => [x.id, x.side]), [["frontDiff", "pit"], ["oilPan", "pit"]]);
  const back = { ...up, checklist: up.checklist.map((x) => (x.id === "frontDiff" ? { ...x, side: "top" } : x)) };
  assert.equal(withPitItems(back), back);
});
