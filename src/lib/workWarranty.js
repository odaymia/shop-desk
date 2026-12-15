/* Warranty jobs: work the shop redoes for free because the first job didn't
   hold (brakes that shake a month later, a part that failed). The writer
   picks the earlier invoice and the lines being redone; they come onto the
   new ticket at no charge, each stamped with where it came from:

     line.warrantyOf = { orderId, number, lineId, at, miles, unit, reason, cause, vendorReturn? }

   `unit` is what the customer was charged for it the first time (price each,
   or the labor rate), so the value given away can always be worked out.
   `at` and `miles` are when the coverage started: a redo of a redo keeps the
   first sale's date, because redoing a job doesn't restart its warranty.

   A line can also be charged in part or in full (parts free but labor
   paid, or work that is past its warranty): it keeps the stamp, so it is
   still tied to the first invoice, and what the warranty covered is the
   first price less what is charged now. `vendorReturn` marks a part whose
   failed original goes back to the supplier for credit (partReturns.js).

   A canned job can promise its own warranty, apart for its parts and its
   labor (lifetime pads with 12 months on the labor):
     job.warranty = { parts: { mode, months, miles }, labor: { mode, months, miles } }
   with mode "shop" (the shop's standard), "custom", "lifetime" or "none".
   The promise is stamped on the job's lines when they are sold
   (`line.warrantyTerms`), so changing the job later doesn't change what an
   old invoice promised.

   Nothing is stored apart from those lines, so a warranty job can't drift
   from the ticket: remove the lines and the claim is gone. The parts still
   carry their cost and still pull stock, so the ticket shows what the
   comeback cost the shop. Pure: no React, no storage.

   Tire road hazard and tread-life claims are a different thing (prorated
   credits) and live in warranty.js. */

import { lineAmount, lineCost, round2 } from "./invoice.js";
import { isRoadHazardLine } from "./warranty.js";

const num = (v) => {
  const n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const DAY = 86400000;

/* how long the shop stands behind its work; 0 = no limit on that measure */
export const DEFAULT_WORK_WARRANTY = { months: 12, miles: 12000 };
export function workWarrantyTerms(cfg) {
  const w = { ...DEFAULT_WORK_WARRANTY, ...((cfg && cfg.workWarranty) || {}) };
  return { months: Math.max(0, Math.round(num(w.months))), miles: Math.max(0, Math.round(num(w.miles))) };
}

/* ---------- a job's own warranty ---------- */
export const WARRANTY_MODES = [
  ["shop", "The shop's standard warranty"],
  ["custom", "Its own length"],
  ["lifetime", "Lifetime"],
  ["none", "No warranty"],
];
const sideOf = (kind) => (kind === "labor" ? "labor" : "parts");
/* one side of a job's warranty as terms, or null when it follows the shop's */
function sideTerms(side) {
  if (!side || !side.mode || side.mode === "shop") return null;
  if (side.mode === "lifetime") return { lifetime: true, months: 0, miles: 0 };
  if (side.mode === "none") return { none: true, months: 0, miles: 0 };
  const months = Math.max(0, Math.round(num(side.months)));
  const miles = Math.max(0, Math.round(num(side.miles)));
  return months || miles ? { months, miles } : null;
}
export const jobTerms = (job, kind) => sideTerms(job && job.warranty && job.warranty[sideOf(kind)]);
/* the job editor's form → what is saved on the job (null = all standard) */
export function cleanJobWarranty(w) {
  const out = {};
  for (const side of ["parts", "labor"]) {
    const s = (w && w[side]) || {};
    if (!sideTerms(s)) continue;
    out[side] = s.mode === "custom" ? { mode: "custom", months: Math.max(0, Math.round(num(s.months))), miles: Math.max(0, Math.round(num(s.miles))) } : { mode: s.mode };
  }
  return Object.keys(out).length ? out : null;
}
/* stamp a job's promise on its lines as they go on a ticket */
export function stampJobWarranty(lines, job) {
  if (!job || !job.warranty) return lines;
  return (lines || []).map((l) => {
    const t = canRedo(l) ? jobTerms(job, l.kind) : null;
    return t ? { ...l, warrantyTerms: t } : l;
  });
}
const normName = (s) => String(s || "").trim().toLowerCase();
/* a line's own promise, apart from the shop's standard: what was stamped at
   the sale, else the canned job of that name as it stands today; null when
   it simply follows the shop */
export function ownTerms(line, jobs) {
  if (line && line.warrantyTerms) return line.warrantyTerms;
  const name = normName(line && line.job);
  if (!name) return null;
  const job = Object.values(jobs || {}).find((j) => j && normName(j.name) === name);
  return jobTerms(job, line.kind);
}
/* the warranty a sold line carries */
export const termsForLine = (line, jobs, cfg) => ownTerms(line, jobs) || workWarrantyTerms(cfg);

export const CAUSES = [
  ["part", "The part failed"],
  ["work", "Our workmanship"],
  ["goodwill", "Goodwill (not a warranty failure, done free anyway)"],
  ["other", "Something else"],
];
export const causeLabel = (c) => (CAUSES.find(([k]) => k === c) || CAUSES[CAUSES.length - 1])[1];

export const isWarrantyLine = (l) => !!(l && l.warrantyOf && l.warrantyOf.orderId);
export const hasWarrantyWork = (order) => !!order && (order.lines || []).some(isWarrantyLine);
/* what a warranty line cost the customer the first time */
export function firstPrice(l) {
  if (!isWarrantyLine(l)) return 0;
  return round2((l.kind === "labor" ? num(l.hours) : num(l.qty)) * num(l.warrantyOf.unit));
}
/* what the warranty covered on a line: the first price, less anything charged this time */
export function warrantyLineValue(l) {
  if (!isWarrantyLine(l)) return 0;
  return Math.max(0, round2(firstPrice(l) - lineAmount(l)));
}
/* what the customer is paying on the redone lines (before tax) */
export const warrantyCharged = (order) => round2(((order && order.lines) || []).filter(isWarrantyLine).reduce((a, l) => a + lineAmount(l), 0));
export const warrantyValue = (order) => round2(((order && order.lines) || []).reduce((a, l) => a + warrantyLineValue(l), 0));
/* what the parts and sublet work on the redo cost the shop (labor is hours, not dollars) */
export const warrantyCost = (order) => round2(((order && order.lines) || []).filter(isWarrantyLine).reduce((a, l) => a + lineCost(l), 0));

export const orderMiles = (o) => Math.round(num(o && o.mileageOut) || num(o && o.mileageIn)) || 0;

/* a line that can be redone under warranty: real work, not a fee or a credit */
export const canRedo = (l) => !!l && (l.kind === "part" || l.kind === "labor" || l.kind === "sublet") && !isRoadHazardLine(l);

/* The earlier invoices a warranty job can come from: this car's, or with no
   car on the ticket, this customer's. Newest first. */
export function pastWork({ orders, vehicleId, customerId, excludeId }) {
  if (!vehicleId && !customerId) return [];
  const out = [];
  for (const o of Object.values(orders || {})) {
    if (!o || o.status !== "invoiced" || o.mergedInto || o.id === excludeId) continue;
    if (vehicleId ? o.vehicleId !== vehicleId : o.customerId !== customerId) continue;
    const lines = (o.lines || []).filter(canRedo);
    if (!lines.length) continue;
    out.push({ order: o, at: o.invoicedAt || o.createdAt || 0, miles: orderMiles(o), lines });
  }
  return out.sort((a, b) => b.at - a.at);
}

/* Lines already redone under warranty: "orderId|lineId" → the ticket that
   redid it. Voided and thrown-away tickets don't count. */
export function redoneLines(orders) {
  const map = new Map();
  for (const o of Object.values(orders || {})) {
    if (!o || o.status === "void" || o.status === "deleted" || o.mergedInto) continue;
    for (const l of o.lines || []) {
      if (!isWarrantyLine(l)) continue;
      map.set(`${l.warrantyOf.orderId}|${l.warrantyOf.lineId}`, { orderId: o.id, number: o.number, at: o.invoicedAt || o.createdAt || 0 });
    }
  }
  return map;
}

function addMonths(ts, months) {
  const d = new Date(ts);
  const day = d.getDate();
  d.setMonth(d.getMonth() + months);
  if (d.getDate() < day) d.setDate(0);
  return d.getTime();
}

/* Is work done on `at` at `miles` still inside the shop's warranty?
   state: "in" (covered), "out" (past the time or the miles), or "check"
   (inside the time, but the miles can't be worked out without both
   odometer readings). The shop decides either way: this informs, it never
   blocks the job. */
export function coverage({ at, miles, now = Date.now(), currentMiles, terms }) {
  const t = terms || DEFAULT_WORK_WARRANTY;
  const days = Math.max(0, Math.floor((now - num(at)) / DAY));
  if (t.lifetime || t.none) {
    const d = num(miles) > 0 && num(currentMiles) > 0 ? Math.max(0, Math.round(num(currentMiles) - num(miles))) : null;
    return { state: t.lifetime ? "in" : "out", days, driven: d, timeOk: null, milesOk: null, lifetime: !!t.lifetime, none: !!t.none };
  }
  const timeOk = t.months > 0 ? now <= addMonths(num(at), t.months) : null;
  const driven = num(miles) > 0 && num(currentMiles) > 0 ? Math.max(0, Math.round(num(currentMiles) - num(miles))) : null;
  const milesOk = t.miles > 0 ? (driven == null ? null : driven <= t.miles) : true;
  const state = timeOk === false || milesOk === false ? "out" : milesOk == null ? "check" : "in";
  return { state, days, driven, timeOk, milesOk };
}

const ago = (days) => (days < 1 ? "today" : days < 60 ? `${days} day${days === 1 ? "" : "s"} ago` : days < 730 ? `${Math.round(days / 30.44)} months ago` : `${(days / 365.25).toFixed(1)} years ago`);
export const termsText = (t) => (t.lifetime ? "lifetime" : t.none ? "no warranty" : null) || [t.months ? `${t.months} months` : "", t.miles ? `${t.miles.toLocaleString("en-US")} miles` : ""].filter(Boolean).join(" or ") || "no set limit";
/* one line a writer can read at the counter */
export function coverageText(c, terms) {
  const t = terms || DEFAULT_WORK_WARRANTY;
  const used = `Done ${ago(c.days)}${c.driven != null ? `, ${c.driven.toLocaleString("en-US")} miles driven since` : ""}`;
  if (c.lifetime) return `Lifetime warranty. ${used}.`;
  if (c.none) return `Sold with no warranty. ${used}.`;
  if (c.state === "out") {
    const why = c.timeOk === false && c.milesOk === false ? "the time and the miles" : c.timeOk === false ? "the time" : "the miles";
    return `Past your warranty (${termsText(t)}) on ${why}. ${used}.`;
  }
  if (c.state === "check") return `Inside the time limit, but check the miles: ${used.toLowerCase()}. Your warranty is ${termsText(t)}.`;
  return `In warranty (${termsText(t)}). ${used}.`;
}

/* How to charge the redone lines, picked in one step:
   auto       what is still in warranty is free, what is past it is full price
   free       everything free
   partsFree  parts free, labor charged
   laborFree  labor free, parts charged
   → the share of the first price the customer pays for a line, 0 to 100 */
export const CHARGE_PLANS = [
  ["auto", "By the warranty: covered lines free, lines past it at full price"],
  ["free", "Everything free"],
  ["partsFree", "Parts free, labor charged"],
  ["laborFree", "Labor free, parts charged"],
];
export function planPct(plan, line, state) {
  if (plan === "free") return 0;
  if (plan === "partsFree") return line.kind === "labor" ? 100 : 0;
  if (plan === "laborFree") return line.kind === "labor" ? 0 : 100;
  return state === "out" ? 100 : 0;
}
const pctOf = (v) => Math.min(100, Math.max(0, Math.round(num(v))));

/* The lines a warranty job puts on the new ticket: the picked lines of the
   earlier invoice, free unless `pay[lineId]` says the customer pays a share
   (0 to 100 percent of the first price). Parts keep their stock link and
   take today's cost when the part is still in inventory. `returnParts`
   marks the parts whose failed originals go back to the supplier. */
export function warrantyLines({ from, lineIds, parts, mkId, techId = null, reason = "", cause = "part", pay = {}, returnParts = false, jobs = null }) {
  const want = new Set(lineIds || []);
  const picked = ((from && from.lines) || []).filter((l) => want.has(l.id) && canRedo(l));
  if (!picked.length) return [];
  const job = `Warranty repair · invoice #${from.number}`;
  const why = String(reason || "").trim();
  const freeText = cause === "goodwill" ? "No charge, as a courtesy." : "Covered under warranty: no charge.";
  const out = [];
  if (why) out.push({ id: mkId(), kind: "note", description: `Customer reports: ${why}`, taxable: null, job });
  for (const l of picked) {
    const first = isWarrantyLine(l) ? l.warrantyOf : null; // a redo of a redo keeps the first sale's coverage
    const stamp = {
      orderId: from.id,
      number: from.number,
      lineId: l.id,
      at: first ? first.at : from.invoicedAt || from.createdAt || 0,
      miles: first ? first.miles : orderMiles(from),
      unit: first ? num(first.unit) : l.kind === "labor" ? num(l.rate) : num(l.price),
      reason: why,
      cause,
    };
    /* things that belonged to the first sale and must not ride along */
    const { packaged, couponId, couponCode, dots, warranty, ...rest } = l; // eslint-disable-line no-unused-vars
    const pct = pctOf(pay[l.id]);
    const details = pct === 0 ? freeText : pct === 100 ? "Not covered by the warranty: regular price." : `Covered in part by the warranty: you pay ${pct}% of the regular price.`;
    const line = { ...rest, id: mkId(), job, details, taxable: null, warrantyOf: stamp };
    /* the promise the work was sold with rides along, so a redo of a redo still knows it */
    const own = ownTerms(l, jobs);
    if (own) line.warrantyTerms = own;
    const charge = round2((stamp.unit * pct) / 100);
    if (l.kind === "labor") {
      line.rate = charge;
      line.techId = techId;
    } else {
      line.price = charge;
      const inv = l.kind === "part" && l.partId && parts ? parts[l.partId] : null;
      if (inv) line.cost = num(inv.cost);
      if (l.kind === "part" && returnParts) stamp.vendorReturn = true;
    }
    out.push(line);
  }
  return out;
}

/* Warranty work posted in a date range, for the report: one row per
   invoice, what it gave away and cost, and whose work came back. The
   tech is whoever was on the redone labor of the first invoice (or that
   invoice's tech when the redone lines were parts only). */
export function warrantyReport({ orders, fromTs, toTs, returns = {} }) {
  const all = orders || {};
  const rows = [];
  for (const o of Object.values(all)) {
    if (!o || o.status !== "invoiced" || o.mergedInto || !hasWarrantyWork(o)) continue;
    const at = o.invoicedAt || 0;
    if (at < fromTs || at > toTs) continue;
    const lines = o.lines.filter(isWarrantyLine);
    const froms = [...new Set(lines.map((l) => l.warrantyOf.orderId))];
    const techs = new Set();
    for (const fid of froms) {
      const orig = all[fid];
      if (!orig) continue;
      const ids = new Set(lines.filter((l) => l.warrantyOf.orderId === fid).map((l) => l.warrantyOf.lineId));
      const onLines = (orig.lines || []).filter((l) => ids.has(l.id) && l.kind === "labor" && l.techId).map((l) => l.techId);
      const fallback = orig.topTechId || orig.techId;
      for (const t of onLines.length ? onLines : fallback ? [fallback] : []) techs.add(t);
    }
    rows.push({
      orderId: o.id,
      number: o.number,
      at,
      customerId: o.customerId || null,
      vehicleId: o.vehicleId || null,
      from: froms.map((fid) => ({ orderId: fid, number: (lines.find((l) => l.warrantyOf.orderId === fid) || {}).warrantyOf.number })),
      what: [...new Set(lines.map((l) => String(l.description || "").trim()).filter(Boolean))],
      reason: (lines.find((l) => l.warrantyOf.reason) || { warrantyOf: {} }).warrantyOf.reason || "",
      cause: lines[0].warrantyOf.cause || "other",
      value: warrantyValue(o),
      charged: warrantyCharged(o),
      cost: warrantyCost(o),
      /* what suppliers have paid back for the failed parts on this ticket */
      credit: round2(lines.reduce((a, l) => a + ((returns[`${o.id}|${l.id}`] || {}).status === "credited" ? num((returns[`${o.id}|${l.id}`] || {}).credit) : 0), 0)),
      hours: round2(lines.filter((l) => l.kind === "labor" && !l.unit).reduce((a, l) => a + num(l.hours), 0)),
      daysAfter: lines[0].warrantyOf.at ? Math.max(0, Math.round((at - lines[0].warrantyOf.at) / DAY)) : null,
      techIds: [...techs],
    });
  }
  rows.sort((a, b) => b.at - a.at);
  const byCause = {};
  const byTech = {};
  for (const r of rows) {
    const c = (byCause[r.cause] = byCause[r.cause] || { count: 0, value: 0, cost: 0 });
    c.count++;
    c.value = round2(c.value + r.value);
    c.cost = round2(c.cost + r.cost);
    for (const t of r.techIds.length ? r.techIds : ["none"]) {
      const b = (byTech[t] = byTech[t] || { count: 0, value: 0 });
      b.count++;
      b.value = round2(b.value + r.value);
    }
  }
  return {
    rows,
    count: rows.length,
    value: round2(rows.reduce((a, r) => a + r.value, 0)),
    charged: round2(rows.reduce((a, r) => a + r.charged, 0)),
    cost: round2(rows.reduce((a, r) => a + r.cost, 0)),
    credit: round2(rows.reduce((a, r) => a + r.credit, 0)),
    hours: round2(rows.reduce((a, r) => a + r.hours, 0)),
    byCause,
    byTech,
  };
}

/* the amount the first invoice charged for a line, for the picker */
export const paidFor = (l) => (isWarrantyLine(l) ? firstPrice(l) : lineAmount(l));
