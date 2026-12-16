import { test } from "node:test";
import assert from "node:assert/strict";
import { bayChecklistView, setBayValue, confirmRest, bayRecord, adoptBayChecklist, bayProgress, bayNote, isChecked, hasOpenFindings, deskChecklist, bayWarnings } from "../src/lib/bayChecklist.js";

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
  assert.equal(bayNote(got), "Up top: 2 of 4 checked");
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
  assert.equal(bayNote({ bay: { done: 4, total: 4 } }), "Up top: all checked");
  assert.equal(bayNote({ at: 1, items: [] }), "");
});

/* ---- up top and under the car ---- */
const twoSides = [
  ...cfgItems,
  { id: "rearDiff", label: "Rear diff fluid", kind: "choice", options: ["At your request", "Level OK", "N/A"], value: "At your request", auto: "rear diff" },
  { id: "oilLeaks", label: "Oil leaks", side: "pit", kind: "choice", options: ["None seen", "Leak seen"], value: "", auto: "" },
  { id: "oilPan", label: "Oil pan", side: "pit", kind: "choice", options: ["OK", "Damaged"], value: "", auto: "" },
];
const sideView = (o, rec, side) => bayChecklistView({ order: o, rec, cfgItems: twoSides, parts: {}, prior: null, skipServices: [], side });
const adopt = (o, rec, side) => adoptBayChecklist(o, rec, twoSides, {}, { side, skipServices: [], prior: null });

test("each tech gets their own part: the rear diff and the problem items are under the car", () => {
  assert.deepEqual(sideView(order(), null, "top").items.map((i) => i.id), ["oilFilter", "wipers", "washer", "lfDepth"]);
  const pit = sideView(order(), null, "pit");
  assert.deepEqual(pit.items.map((i) => [i.id, i.value]), [["rearDiff", "At your request"], ["oilLeaks", ""], ["oilPan", ""]]);
  assert.deepEqual(bayProgress(pit.items, pit.confirmed), { done: 0, total: 3 });
});

test("no other problems: what the tech marked stays, the rest take the good answer", () => {
  let v = setBayValue(sideView(order(), null, "pit"), "oilPan", "Damaged");
  assert.equal(hasOpenFindings(v, twoSides), true);
  v = confirmRest(v, twoSides);
  assert.deepEqual(v.items.map((i) => i.value), ["At your request", "None seen", "Damaged"]);
  assert.deepEqual(bayProgress(v.items, v.confirmed), { done: 3, total: 3 });
  assert.equal(hasOpenFindings(v, twoSides), false);
});

test("two tablets on one car: both land on the ticket, whichever saved or arrived first", () => {
  const o = order();
  const topRec = bayRecord(o, setBayValue(sideView(o, null, "top"), "washer", "Full"), { now: 2000, side: "top" });
  const pitRec = bayRecord(o, setBayValue(sideView(o, null, "pit"), "oilLeaks", "Leak seen"), { now: 1000, side: "pit" });
  for (const order2 of [[["top", topRec], ["pit", pitRec]], [["pit", pitRec], ["top", topRec]]]) {
    let t = o;
    for (const [side, rec] of order2) {
      const ck = adopt(t, rec, side);
      assert.ok(ck, `${side} taken in`);
      t = { ...t, checklist: ck };
    }
    const val = (id) => t.checklist.items.find((i) => i.id === id).value;
    assert.deepEqual([val("washer"), val("oilLeaks"), val("oilPan")], ["Full", "Leak seen", ""]);
    assert.equal(t.checklist.items.length, 7);
    assert.equal(bayNote(t.checklist), "Up top: 2 of 4 checked · Under the car: 1 of 3 checked");
    assert.equal(adopt(t, topRec, "top"), null);
    assert.equal(adopt(t, pitRec, "pit"), null);
    // a tablet without the other's record isn't told its own list is done
    assert.deepEqual(sideView(t, null, "pit").confirmed, ["oilLeaks"]);
  }
  // only up top is on the ticket so far: under the car still reads as not started
  const t1 = { ...o, checklist: adopt(o, topRec, "top") };
  assert.deepEqual(sideView(t1, null, "pit").confirmed, []);
  assert.deepEqual(bayWarnings(t1.checklist, twoSides), ["The checklist up top isn't finished: 2 of 4 checked.", "The under-the-car checklist hasn't been started."]);
});

test("the desk closing its own window doesn't wipe a problem found while it was open", () => {
  const o = order();
  const opened = [...sideView(o, null, "top").items, ...sideView(o, null, "pit").items];
  const pitRec = bayRecord(o, setBayValue(sideView(o, null, "pit"), "oilLeaks", "Leak seen"), { now: 9000, side: "pit" });
  const current = adopt(o, pitRec, "pit");
  const edited = opened.map((i) => (i.id === "washer" ? { ...i, value: "Full" } : i));
  const ck = deskChecklist(current, { opened, items: edited, off: [], now: 5000, byId: "t1" }); // the desk's clock is behind
  const val = (id) => ck.items.find((i) => i.id === id).value;
  assert.deepEqual([val("washer"), val("oilLeaks")], ["Full", "Leak seen"]);
  assert.equal(ck.at, 9001); // so the same tap isn't taken in again over the desk's edit
  assert.equal(adopt({ ...o, checklist: ck }, pitRec, "pit"), null);
  // but the desk can change a tech's answer on purpose
  const ck2 = deskChecklist(current, { opened: current.items, items: current.items.map((i) => (i.id === "oilLeaks" ? { ...i, value: "None seen" } : i)), now: 9500 });
  assert.equal(ck2.items.find((i) => i.id === "oilLeaks").value, "None seen");
  // an item nobody answered is still open under the car after the desk saves
  assert.equal(isChecked(sideView({ ...o, checklist: ck }, null, "pit").items.find((i) => i.id === "oilPan"), ["oilPan"]), false);
});

test("posting points out what was found", () => {
  const items = [{ id: "oilLeaks", label: "Oil leaks", kind: "choice", value: "Leak seen" }, { id: "oilPan", label: "Oil pan", kind: "choice", value: "OK" }];
  assert.deepEqual(bayWarnings({ at: 1, items }, twoSides), ["The checklist found a problem. Make sure the customer knows: Oil leaks: Leak seen."]);
  assert.deepEqual(bayWarnings(undefined, twoSides), []);
});
