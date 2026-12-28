/* The parts of cloud sync that are plain logic: how to page through
   "everything changed since I last looked" without skipping a row, how to
   tell two copies of a record apart, and how to work out what a computer
   is missing. No Supabase, no storage, no React: src/storage/cloud.js does
   the talking and calls in here. */

/* ---------- server timestamps ---------- */
/* The server stamps rows to the microsecond ("2026-12-28T22:18:03.123456+00:00",
   with trailing zeros dropped). A JS Date only keeps milliseconds, so
   compare the fraction separately. */
const micros = (iso) => {
  const m = /\.(\d+)/.exec(String(iso || ""));
  return m ? Number((m[1] + "000000").slice(0, 6)) : 0;
};
const wholeSecond = (iso) => Math.floor(Date.parse(String(iso || "").replace(/\.\d+/, "")) / 1000);
export function tsCmp(a, b) {
  const sa = wholeSecond(a);
  const sb = wholeSecond(b);
  if (sa !== sb) return sa < sb ? -1 : 1;
  const ma = micros(a);
  const mb = micros(b);
  return ma === mb ? 0 : ma < mb ? -1 : 1;
}
/* `ms` earlier than a server timestamp, never before the epoch */
export function tsBack(iso, ms) {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t - ms > 0 ? new Date(t - ms).toISOString() : "1970-01-01T00:00:00Z";
}

/* ---------- paging ---------- */
/* Walk every row changed after `from`, a page at a time, oldest first.

   `fetchPage` is asked one of two questions and must answer with rows
   sorted by (updated_at, key), at most `page` of them:
     { after }            rows with updated_at later than `after`
     { tie: {at, key} }   rows stamped exactly `at` whose key sorts after `key`

   The second question is the point. Rows written together share one
   timestamp (an import uploads 200 at a time), so when a page fills up
   partway through such a group, asking only for "later than the last
   timestamp" would step over the rest of the group for good. That is how
   a computer ended up missing records another one had imported. */
export async function pullPages({ from, fetchPage, onPage, page = 1000, pause }) {
  let after = from;
  let tie = null;
  for (;;) {
    const rows = (await fetchPage(tie ? { tie } : { after })) || [];
    if (rows.length) await onPage(rows);
    const last = rows[rows.length - 1];
    if (tie) {
      if (rows.length < page) {
        after = tie.at; // that timestamp is finished; carry on with later rows
        tie = null;
      } else tie = { at: tie.at, key: last.key };
    } else {
      if (rows.length < page) return;
      tie = { at: last.updated_at, key: last.key };
    }
    if (pause) await pause();
  }
}

/* ---------- comparing copies ---------- */
/* The same data, whatever order the fields come back in (the database
   stores JSON with its keys re-sorted). */
export function sameJson(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== "object" || typeof b !== "object") return false;
  const arrA = Array.isArray(a);
  if (arrA !== Array.isArray(b)) return false;
  if (arrA) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameJson(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!sameJson(a[k], b[k])) return false;
  return true;
}

/* ---------- the full check ---------- */
/* Compare what this computer holds against the cloud's list and say what
   to fetch and what to send.

     cloudRows   [{ key, u, at }]  every row the cloud has: `u` is the
                                   record's own updatedAt (null when it
                                   carries none), `at` is when the cloud
                                   last took a write to it
     localStamps Map(key -> updatedAt | null) for every key held here
     pending     Set of keys with a change still waiting to upload
     isRecord    (key) => true for the record tables, which are never
                 deleted (customers, cars, parts, tickets…)
     recentSince rows the cloud changed at or after this time (ms) are
                 fetched and compared in full, newest first, up to
                 `recentCap` of them

   Rules: a key this computer lacks is fetched. Where both sides have it
   and the dates differ (or there is no date to go by), the cloud's copy is
   fetched: the cloud is where the last write landed, and a record's own
   date can't overrule that, because an imported record is dated by its
   invoice, not by when it was imported. For the same reason matching dates
   don't prove matching records, so recent rows are compared in full; the
   caller skips the ones that turn out identical.

   A record held here that the cloud has never seen is sent up, but only
   for the record tables: other keys (a ticket sent to a bay, a signature
   request) are deleted when finished with, and sending one back up would
   bring it back from the dead. */
export function planRepair({ cloudRows, localStamps, pending = new Set(), isRecord = () => false, recentSince = Infinity, recentCap = 15000 }) {
  const download = new Set();
  const upload = [];
  const inCloud = new Set();
  const recent = [];
  for (const r of cloudRows) {
    inCloud.add(r.key);
    if (pending.has(r.key)) continue;
    if (!localStamps.has(r.key)) {
      download.add(r.key);
      continue;
    }
    const mine = Number(localStamps.get(r.key)) || 0;
    const theirs = Number(r.u) || 0;
    if (!mine || !theirs || mine !== theirs) download.add(r.key);
    else if (r.at && Date.parse(r.at) >= recentSince) recent.push(r);
  }
  recent.sort((a, b) => tsCmp(b.at, a.at));
  for (const r of recent.slice(0, recentCap)) download.add(r.key);
  for (const key of localStamps.keys()) {
    if (!inCloud.has(key) && !pending.has(key) && isRecord(key)) upload.push(key);
  }
  return { download: [...download], upload };
}

/* What the check found, in a sentence for Settings. */
export function repairSummary(r) {
  if (!r) return "";
  const n = (x, word) => `${x.toLocaleString()} ${word}${x === 1 ? "" : "s"}`;
  const parts = [];
  if (r.downloaded) parts.push(`${n(r.downloaded, "record")} ${r.downloaded === 1 ? "was" : "were"} missing or out of date on this computer and ${r.downloaded === 1 ? "is" : "are"} fixed now`);
  if (r.uploaded) parts.push(`${n(r.uploaded, "record")} on this computer had never reached the cloud and ${r.uploaded === 1 ? "is" : "are"} uploading now`);
  if (!parts.length) return `Checked ${n(r.checked, "record")}: this computer matches the cloud.`;
  return `Checked ${n(r.checked, "record")}: ${parts.join("; ")}.`;
}
