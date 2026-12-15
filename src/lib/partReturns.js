/* Failed parts going back to the supplier for credit. When a warranty job
   replaces a part that failed, the shop is usually owed a credit for it:
   the old part has to go back, and the credit has to actually arrive.

   Which parts are owed is DERIVED from the tickets: every warranty part
   line marked `warrantyOf.vendorReturn` (see workWarranty.js). Only where
   each one stands is stored, one small record per line, apart from the
   ticket so a posted invoice is never edited:

     sd:partreturn:<orderId>:<lineId> = { orderId, lineId, vendorId, status, ref, credit, updatedAt }

   Pure: no React, no storage. */
import { lineCost, round2 } from "./invoice.js";
import { isWarrantyLine } from "./workWarranty.js";

const num = (v) => {
  const n = Number(String(v == null ? "" : v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export const RETURN_STATUS = [
  ["todo", "To send back"],
  ["sent", "Sent back, waiting on the credit"],
  ["credited", "Credit received"],
  ["denied", "Claim denied"],
  ["skip", "Not sending it back"],
];
export const returnLabel = (s) => (RETURN_STATUS.find(([k]) => k === s) || RETURN_STATUS[0])[1];
export const isOpenReturn = (r) => r.status === "todo" || r.status === "sent";
export const returnId = (orderId, lineId) => `${orderId}|${lineId}`;

/* Every part owed back to a supplier, newest ticket first. `records` is
   the saved standing of each, keyed "orderId|lineId". The vendor starts as
   the inventory part's usual vendor. */
export function partReturns({ orders, parts, records }) {
  const rows = [];
  for (const o of Object.values(orders || {})) {
    if (!o || o.status === "void" || o.status === "deleted" || o.mergedInto) continue;
    for (const l of o.lines || []) {
      if (!isWarrantyLine(l) || l.kind !== "part" || !l.warrantyOf.vendorReturn) continue;
      const id = returnId(o.id, l.id);
      const rec = (records || {})[id] || {};
      const inv = l.partId && parts ? parts[l.partId] : null;
      rows.push({
        id,
        orderId: o.id,
        lineId: l.id,
        number: o.number,
        posted: o.status === "invoiced",
        at: o.invoicedAt || o.createdAt || 0,
        customerId: o.customerId || null,
        vehicleId: o.vehicleId || null,
        fromNumber: l.warrantyOf.number,
        soldAt: l.warrantyOf.at || 0,
        description: String(l.description || "Part").trim(),
        partNumber: l.number || "",
        qty: num(l.qty) || 1,
        cost: lineCost(l),
        vendorId: rec.vendorId != null ? rec.vendorId : (inv && inv.vendorId) || "",
        status: rec.status || "todo",
        ref: rec.ref || "",
        credit: rec.credit == null ? "" : rec.credit,
        updatedAt: rec.updatedAt || 0,
      });
    }
  }
  return rows.sort((a, b) => b.at - a.at);
}

/* the record to save after a change to one row */
export function returnRecord(row, patch, now = Date.now()) {
  const next = { vendorId: row.vendorId || "", status: row.status, ref: row.ref || "", credit: row.credit, ...patch };
  return {
    orderId: row.orderId,
    lineId: row.lineId,
    vendorId: next.vendorId || "",
    status: RETURN_STATUS.some(([k]) => k === next.status) ? next.status : "todo",
    ref: String(next.ref || "").trim(),
    credit: next.credit === "" || next.credit == null ? "" : round2(num(next.credit)),
    updatedAt: now,
  };
}

/* What is still out, and what has come back. */
export function returnTotals(rows) {
  const open = (rows || []).filter(isOpenReturn);
  return {
    open: open.length,
    toSend: open.filter((r) => r.status === "todo").length,
    waiting: open.filter((r) => r.status === "sent").length,
    owed: round2(open.reduce((a, r) => a + r.cost, 0)), // what the open parts cost, as a guide to the credit due
    credited: round2((rows || []).filter((r) => r.status === "credited").reduce((a, r) => a + num(r.credit), 0)),
    denied: (rows || []).filter((r) => r.status === "denied").length,
  };
}
