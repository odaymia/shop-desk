/* The service checklist, filled by the tech on the bay's own screen.

   The ticket is one record and the front desk is editing it (adding a
   filter, changing the oil) while the tech works, so the bay never writes
   the ticket: two devices saving the same record would undo each other.
   The bay keeps its own small record per ticket, `sd:baycheck:<orderId>`:
     { orderId, at, bayId, items, off, confirmed: [item ids], doneAt }
   and the ticket takes it in whenever it is open at the desk (and before it
   is posted). Whichever of the two was saved last is the one both sides
   show. Pure: no React, DOM or storage. */
import { startChecklist, syncChecklist, fitChecklistToCar } from "./checklist.js";

const okRec = (order, rec) => !!(rec && order && rec.orderId === order.id && Array.isArray(rec.items) && rec.items.length);
const ticketAt = (order) => (order && order.checklist && Array.isArray(order.checklist.items) && order.checklist.items.length ? Number(order.checklist.at) || 1 : 0);

/* An item is checked when the ticket itself answers it (its service was
   sold: "Replaced"), or the tech has tapped an answer for it. A tire depth
   with no number is never checked. */
export function isChecked(item, confirmed) {
  if (!item) return false;
  if (item.kind === "depth" && !String(item.value || "").trim()) return false;
  return !!item.auto || (confirmed || []).includes(item.id);
}
export function bayProgress(items, confirmed) {
  const list = items || [];
  return { done: list.filter((it) => isChecked(it, confirmed)).length, total: list.length };
}

/* What the bay screen shows for this ticket: { items, off, confirmed,
   source }. `source` is "bay" (the tech's own record), "desk" (the front
   desk filled or changed the checklist after the bay last did, so every
   item counts as checked) or "new". Either way it is fitted to the car
   (services checked off for this vehicle) and to the ticket as it stands
   now (a service sold since flips its item to Replaced). */
export function bayChecklistView({ order, rec, cfgItems, parts, prior, skipServices }) {
  const lines = (order && order.lines) || [];
  const tAt = ticketAt(order);
  let base;
  let off = [];
  let confirmed = [];
  let source = "new";
  if (okRec(order, rec) && (Number(rec.at) || 0) >= tAt) {
    base = rec.items;
    off = rec.off || [];
    confirmed = rec.confirmed || [];
    source = "bay";
  } else if (tAt) {
    base = order.checklist.items;
    off = order.checklist.off || [];
    /* the desk's own checklist window goes through every item */
    confirmed = order.checklist.bay ? order.checklist.bay.confirmed || [] : base.map((it) => it.id);
    source = "desk";
  } else {
    base = startChecklist(cfgItems, lines, prior, parts);
  }
  const fit = fitChecklistToCar(base, cfgItems, skipServices, { off, lines, prior, parts });
  const items = syncChecklist(fit.items, lines, cfgItems, parts) || [];
  const ids = new Set(items.map((it) => it.id));
  return { items, off: fit.off, confirmed: confirmed.filter((id) => ids.has(id)), source };
}

/* The tech taps an answer: the value is set and the item counts as
   checked. An item the ticket answers (Replaced, because it was sold) is
   left alone; that is changed on the ticket, not here. */
export function setBayValue(view, id, value) {
  const it = view.items.find((x) => x.id === id);
  if (!it || it.auto) return view;
  const items = view.items.map((x) => (x.id === id ? { ...x, value } : x));
  const confirmed = view.confirmed.includes(id) ? view.confirmed : [...view.confirmed, id];
  return { ...view, items, confirmed };
}
/* "The rest are as shown": every item that has an answer is checked. */
export function confirmRest(view) {
  const add = view.items.filter((it) => !it.auto && String(it.value || "").trim() && !view.confirmed.includes(it.id)).map((it) => it.id);
  return add.length ? { ...view, confirmed: [...view.confirmed, ...add] } : view;
}

/* The record the bay saves. Its time is always later than the ticket's own
   checklist and the record before it, even when the tablet's clock runs
   behind the desk's, so the newest tap is never mistaken for an old one. */
export function bayRecord(order, view, { now, bayId, prev }) {
  const at = Math.max(Number(now) || 0, ticketAt(order) + 1, ((prev && Number(prev.at)) || 0) + 1);
  const p = bayProgress(view.items, view.confirmed);
  const done = p.total > 0 && p.done === p.total;
  return {
    orderId: order.id,
    at,
    bayId: bayId || null,
    items: view.items,
    off: view.off || [],
    confirmed: view.confirmed,
    doneAt: done ? (prev && prev.doneAt) || at : null,
  };
}

/* The desk side: the checklist to put on the ticket from the bay's record,
   or null when there is nothing newer to take. */
export function adoptBayChecklist(order, rec, cfgItems, parts) {
  if (!okRec(order, rec)) return null;
  const at = Number(rec.at) || 0;
  if (at <= ticketAt(order)) return null;
  const items = syncChecklist(rec.items, order.lines || [], cfgItems, parts);
  const p = bayProgress(items, rec.confirmed);
  const out = { at, byId: order.techId || null, items, bay: { at, confirmed: rec.confirmed || [], done: p.done, total: p.total, doneAt: rec.doneAt || null } };
  if (rec.off && rec.off.length) out.off = rec.off;
  return out;
}

/* "Filled at the bay · 12 of 17 checked", for the ticket's checklist card */
export function bayNote(checklist) {
  const b = checklist && checklist.bay;
  if (!b || !b.total) return "";
  return b.done >= b.total ? "Filled at the bay · all checked" : `Being filled at the bay · ${b.done} of ${b.total} checked`;
}
