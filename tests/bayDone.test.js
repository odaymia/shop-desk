import { test } from "node:test";
import assert from "node:assert/strict";
import { isWorkDone, doneRecord, readyFirst, newlyDone } from "../src/lib/bayDone.js";

test("marking a car done, and taking it back", () => {
  const o = { id: "o1" };
  const r1 = doneRecord(o, { now: 1000, bayId: "b1", done: true, prev: null });
  assert.deepEqual(r1, { orderId: "o1", at: 1000, bayId: "b1", done: true });
  assert.equal(isWorkDone(r1, o), true);
  assert.equal(isWorkDone(r1, { id: "o2" }), false);
  const r2 = doneRecord(o, { now: 900, bayId: "b1", done: false, prev: r1 }); // clock went backwards
  assert.deepEqual([r2.at, r2.done], [1001, false]);
  assert.equal(isWorkDone(r2, o), false);
  assert.equal(isWorkDone(null, o), false);
});

test("the cashier's list puts finished cars first, in the order they were finished", () => {
  const rows = ["a", "b", "c", "d"].map((id) => ({ o: { id } }));
  const map = { c: { orderId: "c", at: 50, done: true }, a: { orderId: "a", at: 90, done: true }, d: { orderId: "d", at: 99, done: false } };
  assert.deepEqual(readyFirst(rows, map).map((r) => r.o.id), ["c", "a", "b", "d"]);
  assert.deepEqual(readyFirst(rows, {}).map((r) => r.o.id), ["a", "b", "c", "d"]);
});

test("the desk announces a car once, and not old news", () => {
  const now = 1_000_000;
  const map = {
    a: { orderId: "a", at: now - 5000, done: true },
    b: { orderId: "b", at: now - 5000, done: false }, // taken back
    c: { orderId: "c", at: now - 3 * 3600000, done: true }, // hours ago, arriving late
  };
  assert.deepEqual(newlyDone(map, {}, now).map((r) => r.orderId), ["a"]);
  assert.deepEqual(newlyDone(map, { a: now - 5000 }, now), []); // already announced
  assert.deepEqual(newlyDone({ a: { orderId: "a", at: now - 100, done: true } }, { a: now - 5000 }, now).map((r) => r.orderId), ["a"]); // done again after an undo
});
