/* The service checklist, filled by the techs on the bay's own screens.

   Two people work on a car: one over the hood, one under it. Each has their
   own part of the list (`sideOf`: "top" or "pit") and usually their own
   tablet.

   The ticket is one record and the front desk is editing it (adding a
   filter, changing the oil) while the techs work, so a bay never writes the
   ticket: two devices saving the same record would undo each other. For the
   same reason the two techs don't share a record either. Each side keeps its
   own per ticket, `sd:baycheck:<orderId>` up top and `sd:pitcheck:<orderId>`
   under the car:
     { orderId, side, at, bayId, items, off, confirmed: [item ids], doneAt }
   and the ticket takes both in whenever it is open at the desk (and before
   it is posted), each into its own items. On the ticket, checklist.bay and
   checklist.pit say how far each side got, and checklist.deskAt when the
   front desk last filled the list itself. Whichever was saved last for a
   side is the one everybody shows. Pure: no React, DOM or storage. */
import { startChecklist, syncChecklist, fitChecklistToCar, optionsOf, sideOf, isProblem, problemText, DEFAULT_CHECKLIST, SIDES, SIDE_LABEL } from "./checklist.js";

const okRec = (order, rec) => !!(rec && order && rec.orderId === order.id && Array.isArray(rec.items) && rec.items.length);
const onTicket = (order) => (order && order.checklist && Array.isArray(order.checklist.items) && order.checklist.items.length ? order.checklist : null);
const markOf = (ck, side) => (ck && ck[side === "pit" ? "pit" : "bay"]) || null;

/* when the front desk itself last filled the list; 0 if only the bays have */
const deskTime = (ck) => {
  if (!ck) return 0;
  if (ck.deskAt != null) return Number(ck.deskAt) || 0;
  return ck.bay || ck.pit ? 0 : Number(ck.at) || 1;
};
const ticketAt = (order, side) => {
  const ck = onTicket(order);
  const m = markOf(ck, side);
  return Math.max(deskTime(ck), (m && Number(m.at)) || 0);
};

/* An item is checked when the ticket itself answers it (its service was
   sold: "Replaced"), or the tech has tapped an answer for it. An item with
   no answer is never checked. */
export function isChecked(item, confirmed) {
  if (!item || !String(item.value || "").trim()) return false;
  return !!item.auto || (confirmed || []).includes(item.id);
}
export function bayProgress(items, confirmed) {
  const list = items || [];
  return { done: list.filter((it) => isChecked(it, confirmed)).length, total: list.length };
}

/* What one side's screen shows for this ticket: { items, off, confirmed,
   source }, only that side's items. `source` is "bay" (the tech's own
   record), "desk" (the front desk filled or changed the checklist after the
   tech last did, so every answered item counts as checked) or "new". Either
   way it is fitted to the car (services checked off for this vehicle) and to
   the ticket as it stands now (a service sold since flips its item to
   Replaced). */
export function bayChecklistView({ order, rec, cfgItems, parts, prior, skipServices, side = "top" }) {
  const lines = (order && order.lines) || [];
  const mine = (it) => sideOf(it, cfgItems) === side;
  const ck = onTicket(order);
  let base;
  let off = [];
  let confirmed = [];
  let source = "new";
  if (okRec(order, rec) && (Number(rec.at) || 0) >= ticketAt(order, side)) {
    base = rec.items;
    off = rec.off || [];
    confirmed = rec.confirmed || [];
    source = "bay";
  } else if (ck) {
    const mark = markOf(ck, side);
    base = ck.items;
    off = ck.off || [];
    /* the desk's own checklist window goes through every item */
    confirmed = mark ? mark.confirmed || [] : deskTime(ck) ? base.map((it) => it.id) : [];
    source = mark || deskTime(ck) ? "desk" : "new";
  } else {
    base = startChecklist(cfgItems, lines, prior, parts);
  }
  base = base.filter(mine);
  /* items the shop has on this side that the saved list doesn't know yet
     (the other tech's record, or a list started before they were added) */
  const have = new Set(base.map((it) => it.id));
  const cfg = cfgItems && cfgItems.length ? cfgItems : DEFAULT_CHECKLIST;
  const missing = cfg.filter((it) => it && it.label && it.active !== false && mine(it) && !have.has(it.id)).map((it) => it.id);
  const sideIds = new Set(cfg.filter(mine).map((it) => it.id));
  const fit = fitChecklistToCar(base, cfgItems, skipServices, { off: [...new Set([...off.filter((id) => sideIds.has(id)), ...missing])], lines, prior, parts });
  const items = syncChecklist(fit.items, lines, cfgItems, parts) || [];
  const ids = new Set(items.map((it) => it.id));
  return { items, off: fit.off.filter((id) => sideIds.has(id)), confirmed: confirmed.filter((id) => ids.has(id)), source };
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

/* The "all good" answer of an item that looks for problems, else "" */
export function goodAnswer(item, cfgItems) {
  if (!item || item.kind !== "choice") return "";
  const o = optionsOf(item, cfgItems);
  return o.some(isProblem) ? o.find((x) => !isProblem(x)) || "" : "";
}
/* Is there an unanswered problem item ("Oil pan") still on this list? */
export const hasOpenFindings = (view, cfgItems) => view.items.some((it) => !it.value && goodAnswer(it, cfgItems));

/* "The rest are as shown": every item that has an answer is checked, and an
   unanswered problem item ("Oil pan") takes its all-good answer. */
export function confirmRest(view, cfgItems) {
  const items = view.items.map((it) => (it.auto || String(it.value || "").trim() ? it : { ...it, value: goodAnswer(it, cfgItems) || it.value }));
  const add = items.filter((it) => !it.auto && String(it.value || "").trim() && !view.confirmed.includes(it.id)).map((it) => it.id);
  return add.length ? { ...view, items, confirmed: [...view.confirmed, ...add] } : view;
}

/* The record a bay saves. Its time is always later than what the ticket has
   for this side and the record before it, even when the tablet's clock runs
   behind the desk's, so the newest tap is never mistaken for an old one. */
export function bayRecord(order, view, { now, bayId, prev, side = "top" }) {
  const at = Math.max(Number(now) || 0, ticketAt(order, side) + 1, ((prev && Number(prev.at)) || 0) + 1);
  const p = bayProgress(view.items, view.confirmed);
  const done = p.total > 0 && p.done === p.total;
  return {
    orderId: order.id,
    side,
    at,
    bayId: bayId || null,
    items: view.items,
    off: view.off || [],
    confirmed: view.confirmed,
    doneAt: done ? (prev && prev.doneAt) || at : null,
  };
}

/* The desk side: the checklist to put on the ticket from one side's record,
   or null when there is nothing newer to take. Only that side's items
   change; the other tech's, and the desk's, stay as they are. */
export function adoptBayChecklist(order, rec, cfgItems, parts, { side = "top", prior, skipServices } = {}) {
  if (!okRec(order, rec)) return null;
  const at = Number(rec.at) || 0;
  if (at <= ticketAt(order, side)) return null;
  const lines = order.lines || [];
  const ck = onTicket(order);
  const mine = (it) => sideOf(it, cfgItems) === side;
  const theirs = new Map(rec.items.filter(mine).map((it) => [it.id, it]));
  const base = ck ? ck.items : startChecklist(cfgItems, lines, prior, parts);
  const have = new Set(base.map((it) => it.id));
  let items = [...base.map((it) => theirs.get(it.id) || it), ...[...theirs.values()].filter((it) => !have.has(it.id))];
  let off = (ck && ck.off) || rec.off || [];
  if (skipServices) {
    const fit = fitChecklistToCar(items, cfgItems, skipServices, { off, lines, prior, parts });
    items = fit.items;
    off = fit.off;
  }
  items = syncChecklist(items, lines, cfgItems, parts);
  const p = bayProgress(items.filter(mine), rec.confirmed);
  const out = { at: Math.max(at, (ck && Number(ck.at)) || 0), byId: order.techId || null, items };
  if (ck && ck.bay) out.bay = ck.bay;
  if (ck && ck.pit) out.pit = ck.pit;
  out[side === "pit" ? "pit" : "bay"] = { at, confirmed: rec.confirmed || [], done: p.done, total: p.total, doneAt: rec.doneAt || null };
  if (deskTime(ck)) out.deskAt = deskTime(ck);
  if (off.length) out.off = off;
  return out;
}

/* The desk's own checklist window is closed: what goes on the ticket. A tech
   may have tapped something while it was open ("Leak seen"), so an item the
   desk didn't touch keeps the ticket's newer answer. `opened` is the list as
   the window started. */
export function deskChecklist(current, { opened, items, off, now, byId }) {
  const was = new Map((opened || []).map((it) => [it.id, it.value]));
  const cur = new Map(((current && current.items) || []).map((it) => [it.id, it]));
  const merged = items.map((it) => {
    const c = cur.get(it.id);
    return c && was.has(it.id) && was.get(it.id) === it.value && c.value !== it.value ? c : it;
  });
  const marks = SIDES.map((s) => Number((markOf(current, s) || {}).at) || 0);
  const out = { at: Math.max(Number(now) || 0, ...marks.map((m) => m + 1)), byId: byId || null, items: merged };
  if (off && off.length) out.off = off;
  return out;
}

/* "Up top: all checked · Under the car: 3 of 5 checked", for the ticket's
   checklist card; "" when the bays haven't touched it */
export function bayNote(checklist) {
  return SIDES.map((s) => {
    const m = markOf(checklist, s);
    return m && m.total ? `${SIDE_LABEL[s]}: ${m.done >= m.total ? "all checked" : `${m.done} of ${m.total} checked`}` : "";
  })
    .filter(Boolean)
    .join(" · ");
}

/* What to say before the ticket is posted: a side left unfinished or never
   started (only once the bays have begun on it), and anything found. */
export function bayWarnings(checklist, cfgItems) {
  const out = [];
  if (!checklist || !Array.isArray(checklist.items)) return out;
  const baysOnly = (checklist.bay || checklist.pit) && !deskTime(checklist);
  for (const s of SIDES) {
    if (!checklist.items.some((it) => sideOf(it, cfgItems) === s)) continue;
    const m = markOf(checklist, s);
    const name = s === "pit" ? "The under-the-car checklist" : "The checklist up top";
    if (!m && baysOnly) out.push(`${name} hasn't been started.`);
    else if (m && m.done < m.total) out.push(`${name} isn't finished: ${m.done} of ${m.total} checked.`);
  }
  const found = problemText(checklist.items);
  if (found) out.push(`The checklist found a problem. Make sure the customer knows: ${found}.`);
  return out;
}
