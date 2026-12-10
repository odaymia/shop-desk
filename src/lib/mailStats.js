/* How the postcards are doing, from the shop's own tickets. A card can't
   report that it was opened, so the measure is who came in after one was
   mailed to them and what they spent. Pure: no React, no storage.

   `sends` are rows of mail_sends ({ customer_id, keys, status: "mailed" |
   "failed", created_at, batch_id }). The card's place in the series is in
   its key: "card:oil:<car>:<ticket>" is the 1st card, ":s2" the 2nd, ":s3"
   the 3rd. Cards mailed before `since` are left out.

   A customer counts when an invoice of theirs was posted within
   `windowDays` after a card was mailed to them. An invoice counts once, for
   the latest card mailed before it, so the 1st, 2nd and 3rd cards add up to
   the total and so do the batches. This says they came in after the card,
   not because of it; some would have come anyway.

   Returns { windowDays, all, steps: [1st, 2nd, 3rd], batches: [newest
   first] }, each with { mailed, people (customers mailed), cameIn, tickets,
   sales, open (the newest card's window hasn't closed) }; `all` also has
   `failed` and `visits`, one row per customer who came in, biggest first. */
import { orderTotals } from "./invoice.js";

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const DAY = 86400000;

/* 0, 1 or 2: which card of the series this was */
export function cardStep(keys) {
  let step = 0;
  for (const k of keys || []) {
    const m = String(k).match(/:s([23])$/);
    if (m) step = Math.max(step, Number(m[1]) - 1);
  }
  return step;
}

export function postcardResults({ sends, customers, orders, cfg = {}, windowDays = 30, since = 0, now = Date.now() }) {
  const win = windowDays * DAY;
  const blank = () => ({ mailed: 0, people: new Set(), came: new Set(), tickets: 0, sales: 0, newest: 0 });
  const all = blank();
  const steps = [blank(), blank(), blank()];
  const batches = new Map();
  let failed = 0;
  const cards = new Map(); // customer id -> their cards, oldest first
  for (const s of sends || []) {
    const at = s ? Date.parse(s.created_at) : NaN;
    if (!Number.isFinite(at) || at < since) continue;
    if (s.status !== "mailed") {
      if (s.status === "failed") failed += 1;
      continue;
    }
    const id = String(s.customer_id || "");
    const batchId = String(s.batch_id || new Date(at).toISOString().slice(0, 10));
    if (!batches.has(batchId)) batches.set(batchId, { ...blank(), batchId, at });
    const card = { at, step: cardStep(s.keys), batch: batches.get(batchId) };
    card.batch.at = Math.min(card.batch.at, at);
    for (const g of [all, steps[card.step], card.batch]) {
      g.mailed += 1;
      if (id) g.people.add(id);
      if (at > g.newest) g.newest = at;
    }
    if (!id) continue;
    if (!cards.has(id)) cards.set(id, []);
    cards.get(id).push(card);
  }
  for (const list of cards.values()) list.sort((a, b) => a.at - b.at);

  const visits = new Map();
  for (const o of Object.values(orders || {})) {
    if (!o || o.status !== "invoiced" || !o.customerId) continue;
    const list = cards.get(String(o.customerId));
    const at = num(o.invoicedAt);
    if (!list || !(at > 0)) continue;
    /* the latest card mailed before this invoice, if it is still within the window */
    let hit = null;
    for (const c of list) {
      if (c.at >= at) break;
      hit = c;
    }
    if (!hit || at > hit.at + win) continue;
    const c = (customers || {})[o.customerId] || {};
    const total = num(orderTotals(o, cfg, c).total);
    for (const g of [all, steps[hit.step], hit.batch]) {
      g.came.add(String(o.customerId));
      g.tickets += 1;
      g.sales = Math.round((g.sales + total) * 100) / 100;
    }
    const v = visits.get(o.customerId) || { customerId: o.customerId, name: [c.first, c.last].filter(Boolean).join(" ") || c.company || "", step: hit.step, tickets: 0, sales: 0, first: at };
    v.tickets += 1;
    v.sales = Math.round((v.sales + total) * 100) / 100;
    if (at < v.first) v.first = at;
    visits.set(o.customerId, v);
  }
  const done = (g) => ({ mailed: g.mailed, people: g.people.size, cameIn: g.came.size, tickets: g.tickets, sales: g.sales, open: g.newest > 0 && now < g.newest + win });
  return {
    windowDays,
    all: { ...done(all), failed, visits: [...visits.values()].sort((a, b) => b.sales - a.sales || a.first - b.first) },
    steps: steps.map(done),
    batches: [...batches.values()].sort((a, b) => b.at - a.at).map((b) => ({ batchId: b.batchId, at: b.at, ...done(b) })),
  };
}
