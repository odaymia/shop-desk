/* Checking a mailing address before a postcard is paid for. Where the shop
   has its own USPS address checking set up (the "address" Edge Function),
   the Postal Service is asked directly. Otherwise Lob (who prints and mails
   the cards) asks the Postal Service's records through the "mail" function.
   Both answers are turned into the same record and judged the same way.
   Pure: no React, no storage (uspsRound is handed the function that asks).

   The answer is kept on the customer (`mailCheck`) with the address it was
   for, so an address is only checked again when it changes or the answer
   is six months old:
     { key, d, vacant, at, by }
   `by` is "usps" when the Postal Service was asked directly. `d` is Lob's
   `deliverability`, which a USPS answer is translated into:
     deliverable                    USPS delivers here
     deliverable_unnecessary_unit   delivers; the unit number isn't needed
     deliverable_incorrect_unit     the building, but not that unit
     deliverable_missing_unit       the building, but it needs a unit
     undeliverable                  USPS doesn't deliver to this address

   What it can't tell: whether the person still lives there. A good address
   whose owner moved still comes back. */

export const CHECK_DAYS = 180;
const DAY = 86400000;
const norm = (s) => String(s || "").toLowerCase().replace(/[.,#]/g, " ").replace(/\s+/g, " ").trim();

/* the address a check was for: any change to it means check again */
export const addressKey = (to) => (to ? [norm(to.address_line1), norm(to.address_city), norm(to.address_state), String(to.address_zip || "").slice(0, 5)].join("|") : "");

/* The customer's saved check, if it is for this address and recent enough. */
export function checkFor(customer, to, now = Date.now()) {
  const c = customer && customer.mailCheck;
  if (!c || !c.d || c.key !== addressKey(to)) return null;
  if (now - (Number(c.at) || 0) > CHECK_DAYS * DAY) return null;
  return c;
}

/* Which of these cards' addresses still need checking: one entry per
   address (a household with two cars is asked about once). */
export function toCheck(cards, customers, now = Date.now()) {
  const out = new Map();
  for (const b of cards || []) {
    if (!b || !b.to) continue;
    const key = addressKey(b.to);
    if (!key || checkFor((customers || {})[b.customerId], b.to, now)) continue;
    if (!out.has(key)) out.set(key, { id: key, to: b.to, customerIds: [] });
    const e = out.get(key);
    if (!e.customerIds.includes(b.customerId)) e.customerIds.push(b.customerId);
  }
  return [...out.values()];
}

const KNOWN = ["deliverable", "deliverable_unnecessary_unit", "deliverable_incorrect_unit", "deliverable_missing_unit", "undeliverable"];
/* One answer from the function → the record to keep, or null when Lob
   couldn't check that address (it is then asked again next time). */
export function readCheck(item, now = Date.now()) {
  if (!item || !item.ok || !KNOWN.includes(item.deliverability)) return null;
  const rec = { key: String(item.id || ""), d: item.deliverability, vacant: !!item.vacant, at: now };
  if (item.by) rec.by = String(item.by);
  return rec;
}

/* ---------- asking USPS directly ---------- */
/* a postcard's address → what the USPS check takes */
export const uspsQuery = (to) => ({ street: [to.address_line1, to.address_line2].filter(Boolean).join(" "), city: to.address_city, state: to.address_state, zip: to.address_zip });

/* What USPS said about one address (fromUsps in src/lib/uspsAddress.js) →
   the same kind of answer Lob gives, or null when USPS gave no verdict.
   USPS's delivery-point verdict: Y it has the address, D the building but
   the unit number is missing, S the building but not that unit, N nothing.

   `doubt` marks "USPS found nothing". That is usually a bad address, but it
   is also what comes back when USPS can't make sense of how the address
   was written, so the caller gets a second opinion where it can before a
   card is held back for it. */
export function itemFromUsps(id, result) {
  if (!result || result.busy) return null;
  if (!result.found || result.dpv === "N") return { id, ok: true, deliverability: "undeliverable", vacant: false, by: "usps", doubt: true };
  const d = { Y: "deliverable", D: "deliverable_missing_unit", S: "deliverable_incorrect_unit" }[result.dpv];
  if (!d) return null;
  return { id, ok: true, deliverability: d, vacant: !!result.vacant, by: "usps" };
}

/* Ask USPS about each address (`asked` is what toCheck returned; `verify`
   takes { street, city, state, zip } and resolves to what fromUsps returns,
   or { busy: true } once USPS's hourly limit is used up). A few at a time.
   Stops asking as soon as USPS says busy.

   → { items, left, busy }: `items` are USPS's answers; `left` are the
   addresses still wanting an answer from someone else, the ones USPS
   wasn't asked about or couldn't judge, and the ones it found nothing for. */
export async function uspsRound(asked, verify, { workers = 4, onProgress } = {}) {
  const items = [];
  const left = [];
  let next = 0;
  let done = 0;
  let busy = false;
  const work = async () => {
    while (!busy && next < asked.length) {
      const a = asked[next++];
      let r = null;
      try {
        r = await verify(uspsQuery(a.to));
      } catch {
        r = null; // this one couldn't be asked; someone else may know
      }
      if (r && r.busy) busy = true;
      const item = itemFromUsps(a.id, r);
      if (item) items.push(item);
      if (!item || item.doubt) left.push(a);
      if (onProgress) onProgress(++done, asked.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, asked.length)) }, work));
  for (; next < asked.length; next++) left.push(asked[next]);
  return { items, left, busy };
}

/* USPS's answers with a second round laid over them: where the second
   round (Lob) has a verdict for an address, it is the one kept. */
export function mergeChecks(first, second) {
  const out = new Map((first || []).map((it) => [String(it.id), it]));
  for (const it of second || []) if (readCheck(it, 0)) out.set(String(it.id), it);
  return [...out.values()];
}

/* What to do with a card, given its address check:
   { state: "ok" | "hold" | "none", text } */
export function verdict(check) {
  if (!check) return { state: "none", text: "" };
  if (check.d === "undeliverable") return { state: "hold", text: "Held: USPS doesn't deliver to this address" };
  if (check.d === "deliverable_missing_unit") return { state: "hold", text: "Held: it needs an apartment or unit number" };
  if (check.d === "deliverable_incorrect_unit") return { state: "hold", text: "Held: USPS has the building but not that apartment or unit" };
  if (check.vacant) return { state: "hold", text: "Held: USPS lists this address as vacant" };
  return { state: "ok", text: "✓ Address checked" };
}

/* The customer records to save after a round of checks. `asked` is what
   toCheck returned, `items` the function's answers. */
export function applyChecks(customers, asked, items, now = Date.now()) {
  const byId = new Map((items || []).map((it) => [String(it && it.id), it]));
  const out = [];
  for (const a of asked || []) {
    const rec = readCheck(byId.get(a.id), now);
    if (!rec) continue;
    for (const cid of a.customerIds) {
      const c = (customers || {})[cid];
      if (c) out.push({ ...c, mailCheck: rec });
    }
  }
  return out;
}

/* "Checked 42: 38 good, 4 held back, 1 couldn't be checked" */
export function checkSummary(asked, items) {
  const byId = new Map((items || []).map((it) => [String(it && it.id), it]));
  let good = 0;
  let held = 0;
  let failed = 0;
  for (const a of asked || []) {
    const rec = readCheck(byId.get(a.id), 0);
    if (!rec) failed++;
    else if (verdict(rec).state === "hold") held++;
    else good++;
  }
  return { asked: (asked || []).length, good, held, failed };
}
