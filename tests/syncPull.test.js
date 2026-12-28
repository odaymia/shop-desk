import { test } from "node:test";
import assert from "node:assert/strict";
import { pullPages, tsCmp, tsBack, sameJson, planRepair, repairSummary } from "../src/lib/syncPull.js";

/* a stand-in for the cloud table: answers the two questions pullPages asks */
function fakeTable(rows, page) {
  const sorted = [...rows].sort((a, b) => tsCmp(a.updated_at, b.updated_at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const asked = [];
  const fetchPage = async (q) => {
    asked.push(q);
    const hit = q.tie
      ? sorted.filter((r) => tsCmp(r.updated_at, q.tie.at) === 0 && r.key > q.tie.key)
      : sorted.filter((r) => tsCmp(r.updated_at, q.after) > 0);
    return hit.slice(0, page);
  };
  return { fetchPage, asked };
}
async function collect(rows, page, from = "1970-01-01T00:00:00Z") {
  const t = fakeTable(rows, page);
  const got = [];
  await pullPages({ from, page, fetchPage: t.fetchPage, onPage: (r) => got.push(...r.map((x) => x.key)) });
  return { got, asked: t.asked };
}
const stamp = (sec, micro = 0) => `2026-12-28T22:18:${String(sec).padStart(2, "0")}${micro ? "." + String(micro).padStart(6, "0").replace(/0+$/, "") : ""}+00:00`;

test("pullPages: a page that fills partway through rows sharing one timestamp doesn't skip the rest", () => {
  /* an import uploads in batches; every row of a batch has the same timestamp */
  const rows = [];
  for (let b = 0; b < 6; b++) for (let i = 0; i < 7; i++) rows.push({ key: `sd:order:b${b}-${i}`, updated_at: stamp(b + 1, 123456) });
  return collect(rows, 10).then(({ got }) => {
    assert.equal(got.length, 42);
    assert.equal(new Set(got).size, 42); // every row once, none twice
  });
});

test("pullPages: more rows on one timestamp than fit on several pages all arrive", async () => {
  const rows = [];
  for (let i = 0; i < 35; i++) rows.push({ key: `sd:customer:${String(i).padStart(3, "0")}`, updated_at: stamp(5) });
  rows.push({ key: "sd:order:later", updated_at: stamp(6) });
  const { got } = await collect(rows, 10);
  assert.equal(got.length, 36);
  assert.equal(new Set(got).size, 36);
  assert.equal(got[35], "sd:order:later");
});

test("pullPages: exact multiples of the page size, an empty table, and a start point partway in", async () => {
  const rows = [];
  for (let i = 0; i < 20; i++) rows.push({ key: `k${String(i).padStart(2, "0")}`, updated_at: stamp(i + 1) });
  assert.equal((await collect(rows, 10)).got.length, 20);
  assert.equal((await collect(rows, 20)).got.length, 20);
  assert.deepEqual((await collect([], 10)).got, []);
  assert.deepEqual((await collect(rows, 10, stamp(18))).got, ["k18", "k19"]);
  /* a short first page is the whole answer: one question, no more */
  assert.equal((await collect(rows.slice(0, 3), 10)).asked.length, 1);
});

test("tsCmp: orders server timestamps to the microsecond, whatever digits were dropped", () => {
  assert.equal(tsCmp("2026-12-28T22:18:03.123456+00:00", "2026-12-28T22:18:03.123457+00:00"), -1);
  assert.equal(tsCmp("2026-12-28T22:18:03.5+00:00", "2026-12-28T22:18:03.49+00:00"), 1);
  assert.equal(tsCmp("2026-12-28T22:18:03+00:00", "2026-12-28T22:18:03.000001+00:00"), -1);
  assert.equal(tsCmp("2026-12-28T22:18:03.12+00:00", "2026-12-28T22:18:03.120000+00:00"), 0);
  assert.equal(tsCmp("2026-12-28T22:18:04+00:00", "2026-12-28T22:18:03.999999+00:00"), 1);
  assert.equal(tsCmp("2026-12-28T14:18:03-08:00", "2026-12-28T22:18:03+00:00"), 0); // same instant, other zone
  assert.equal(tsCmp("1970-01-01T00:00:00Z", "2026-12-28T22:18:03+00:00"), -1);
});

test("tsBack: steps back, and never before the beginning", () => {
  assert.equal(tsBack("2026-12-28T22:18:03.123456+00:00", 30000), "2026-12-28T22:17:33.123Z");
  assert.equal(tsBack("1970-01-01T00:00:00Z", 30000), "1970-01-01T00:00:00Z");
  assert.equal(tsBack("nonsense", 30000), "1970-01-01T00:00:00Z");
});

test("sameJson: field order doesn't matter, content does", () => {
  assert.equal(sameJson({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 }), true);
  assert.equal(sameJson({ a: 1 }, { a: 1, b: undefined }), true); // undefined never reaches the cloud
  assert.equal(sameJson({ a: 1 }, { a: 1, b: null }), false);
  assert.equal(sameJson([1, 2], [2, 1]), false);
  assert.equal(sameJson({ a: [] }, { a: {} }), false);
  assert.equal(sameJson(null, undefined), true);
  assert.equal(sameJson(null, {}), false);
  assert.equal(sameJson("5", 5), false);
});

test("planRepair: fetches what is missing or different here, sends up records the cloud never got", () => {
  const isRecord = (k) => k.startsWith("sd:order:") || k.startsWith("sd:customer:");
  const cloudRows = [
    { key: "sd:order:same", u: 100 },
    { key: "sd:order:missingHere", u: 100 },
    { key: "sd:order:cloudNewer", u: 200 },
    { key: "sd:order:hereLooksNewer", u: 100 }, // an import dates records by invoice, so the cloud still wins
    { key: "sd:order:waiting", u: 100 },
    { key: "sd:config", u: null },
  ];
  const localStamps = new Map([
    ["sd:order:same", 100],
    ["sd:order:cloudNewer", 100],
    ["sd:order:hereLooksNewer", 300],
    ["sd:order:waiting", 500],
    ["sd:config", null],
    ["sd:customer:neverUploaded", 100],
    ["sd:customer:waitingToo", 100],
    ["sd:bayreq:bay1", null], // deleted elsewhere when finished with: must not come back
  ]);
  const plan = planRepair({ cloudRows, localStamps, pending: new Set(["sd:order:waiting", "sd:customer:waitingToo"]), isRecord });
  assert.deepEqual(plan.download.sort(), ["sd:config", "sd:order:cloudNewer", "sd:order:hereLooksNewer", "sd:order:missingHere"]);
  assert.deepEqual(plan.upload, ["sd:customer:neverUploaded"]);
});

test("planRepair: recent rows are compared in full even when the dates match, newest first up to the cap", () => {
  const day = 86400000;
  const now = Date.parse("2026-12-28T12:00:00Z");
  const at = (daysAgo) => new Date(now - daysAgo * day).toISOString();
  const cloudRows = [
    { key: "sd:order:old", u: 1, at: at(200) },
    { key: "sd:order:lastMonth", u: 1, at: at(30) },
    { key: "sd:order:yesterday", u: 1, at: at(1) },
    { key: "sd:order:lastWeek", u: 1, at: at(7) },
  ];
  const localStamps = new Map(cloudRows.map((r) => [r.key, 1]));
  assert.deepEqual(planRepair({ cloudRows, localStamps }).download, []); // no window given: dates decide
  assert.deepEqual(planRepair({ cloudRows, localStamps, recentSince: now - 90 * day }).download, ["sd:order:yesterday", "sd:order:lastWeek", "sd:order:lastMonth"]);
  assert.deepEqual(planRepair({ cloudRows, localStamps, recentSince: now - 90 * day, recentCap: 2 }).download, ["sd:order:yesterday", "sd:order:lastWeek"]);
});

test("repairSummary: says what the check found in plain words", () => {
  assert.equal(repairSummary({ checked: 89412, downloaded: 0, uploaded: 0 }), "Checked 89,412 records: this computer matches the cloud.");
  assert.equal(repairSummary({ checked: 10, downloaded: 1, uploaded: 0 }), "Checked 10 records: 1 record was missing or out of date on this computer and is fixed now.");
  assert.equal(
    repairSummary({ checked: 10, downloaded: 37, uploaded: 2 }),
    "Checked 10 records: 37 records were missing or out of date on this computer and are fixed now; 2 records on this computer had never reached the cloud and are uploading now."
  );
  assert.equal(repairSummary(null), "");
});
