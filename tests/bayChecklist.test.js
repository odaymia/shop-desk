import { test } from "node:test";
import assert from "node:assert/strict";
import { bayChecklistView, setBayValue, confirmRest, bayRecord, adoptBayChecklist, bayProgress, bayNote, isChecked } from "../src/lib/bayChecklist.js";

const cfgItems = [
  { id: "oilFilter", label: "Oil filter", kind: "choice", options: ["Replaced", "Checked OK"], value: "Checked OK", auto: "oil filter" },
  { id: "wipers", label: "Wiper blades", kind: "choice", options: ["Checked OK", "Recommend"], value: "Checked OK", auto: "wiper" },
  { id: "washer", label: "Washer fluid", kind: "choice", options: ["Added", "Full"], value: "Added", auto: "" },
  { id: "lfDepth", label: "Front driver tire depth", kind: "depth", value: "", auto: "" },
];
const order = (extra = {}) => ({ id: "o1", lines: [{ kind: "part", description: "VO40 oil filter" }], ...extra });
const view = (o, rec) => bayChecklistView({ order: o, rec, cfgItems, parts: {}, prior: null, skipServices: [] });

test("a new ticket starts from the shop's list, with what was sold already answered", () => {
  const v = view(order(), null);
  assert.equal(v.source, "new");
  assert.deepEqual(v.items.map((i) => [i.id, i.value, i.auto]), [["oilFilter", "Replaced", true], ["wipers", "Checked OK", false], ["washer", "Added", false], ["lfDepth", "", false]]);
  assert.deepEqual(bayProgress(v.items, v.confirmed), { done: 1, total: 4 }); // only the sold filter
});

test("tapping an answer sets it and checks the item; a sold item can't be changed here", () => {
  let v = view(order(), null);
  v = setBayValue(v, "wipers", "Recommend");
  assert.equal(v.items.find((i) => i.id === "wipers").value, "Recommend");
  assert.deepEqual(v.confirmed, ["wipers"]);
  assert.equal(setBayValue(v, "oilFilter", "Checked OK"), v); // answered by the ticket
  v = setBayValue(v, "wipers", "Checked OK"); // changing your mind doesn't double-count
  assert.deepEqual(v.confirmed, ["wipers"]);
});

test("the rest as shown: checks what has an answer, never a blank tire depth", () => {
  let v = confirmRest(view(order(), null));
  assert.deepEqual(v.confirmed, ["wipers", "washer"]);
  assert.deepEqual(bayProgress(v.items, v.confirmed), { done: 3, total: 4 });
  assert.equal(isChecked(v.items[3], ["lfDepth"]), false); // confirmed but still blank
  v = setBayValue(v, "lfDepth", "7");
  assert.deepEqual(bayProgress(v.items, v.confirmed), { done: 4, total: 4 });
});

test("the saved record: done only when everything is checked, and never older than the ticket", () => {
  const o = order();
  let v = setBayValue(view(o, null), "wipers", "Checked OK");
  const r1 = bayRecord(o, v, { now: 1000, bayId: "b1", prev: null });
  assert.deepEqual([r1.orderId, r1.at, r1.bayId, r1.doneAt], ["o1", 1000, "b1", null]);
  v = setBayValue(confirmRest(v), "lfDepth", "8");
  const r2 = bayRecord(o, v, { now: 900, bayId: "b1", prev: r1 }); // the tablet's clock went backwards
  assert.equal(r2.at, 1001);
  assert.equal(r2.doneAt, 1001);
  // the desk saved its own checklist "later" than the tablet's clock says it is now
  const r3 = bayRecord(order({ checklist: { at: 5000, items: v.items } }), v, { now: 1200, prev: r2 });
  assert.equal(r3.at, 5001);
  assert.equal(r3.doneAt, 1001); // the first time it was finished is kept
});

test("the bay shows its own record, kept in step with the ticket as services are added", () => {
  const o = order();
  const rec = bayRecord(o, setBayValue(view(o, null), "wipers", "Recommend"), { now: 1000 });
  // the desk then sells wipers: the item flips to Replaced on the bay screen
  const sold = order({ lines: [...o.lines, { kind: "part", description: "Wiper blade 22in" }] });
  const v = view(sold, rec);
  assert.equal(v.source, "bay");
  const w = v.items.find((i) => i.id === "wipers");
  assert.deepEqual([w.value, w.auto], ["Replaced", true]);
});

test("the desk takes in the bay's record once, and again only when the bay saves something newer", () => {
  const o = order({ techId: "t9" });
  const rec = bayRecord(o, setBayValue(view(o, null), "washer", "Full"), { now: 1000, bayId: "b1" });
  const got = adoptBayChecklist(o, rec, cfgItems, {});
  assert.deepEqual([got.at, got.byId, got.bay.done, got.bay.total], [1000, "t9", 2, 4]);
  assert.equal(got.items.find((i) => i.id === "washer").value, "Full");
  assert.equal(bayNote(got), "Being filled at the bay · 2 of 4 checked");
  const after = { ...o, checklist: got };
  assert.equal(adoptBayChecklist(after, rec, cfgItems, {}), null); // already taken
  assert.equal(adoptBayChecklist(after, { ...rec, orderId: "other" }, cfgItems, {}), null);
  assert.equal(adoptBayChecklist(o, null, cfgItems, {}), null);
  // and the bay, seeing the ticket carry its own record, keeps its checks
  assert.deepEqual(view(after, rec).confirmed, ["washer"]);
  const rec2 = bayRecord(after, setBayValue(view(after, rec), "lfDepth", "6"), { now: 2000, prev: rec });
  assert.equal(adoptBayChecklist(after, rec2, cfgItems, {}).bay.done, 3);
});

test("when the desk fills the checklist after the bay, the bay shows the desk's answers as checked", () => {
  const o = order();
  const rec = bayRecord(o, setBayValue(view(o, null), "washer", "Full"), { now: 1000 });
  const deskItems = view(o, null).items.map((i) => (i.id === "lfDepth" ? { ...i, value: "9" } : i));
  const v = view(order({ checklist: { at: 3000, items: deskItems } }), rec);
  assert.equal(v.source, "desk");
  assert.equal(v.items.find((i) => i.id === "washer").value, "Added"); // the desk's, not the bay's older tap
  assert.deepEqual(bayProgress(v.items, v.confirmed), { done: 4, total: 4 });
  assert.equal(bayNote({ bay: { done: 4, total: 4 } }), "Filled at the bay · all checked");
  assert.equal(bayNote({ at: 1, items: [] }), "");
});
