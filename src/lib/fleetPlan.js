/* Fleet service plans. A fleet manager decides ahead of time which
   maintenance their vehicles get and how often ("transmission fluid every
   30,000 miles on every truck, up to $250"). When one of those cars is in
   and the service is due, the shop does it without calling for approval:
   the plan IS the approval, and the ticket records who gave it and when.

   The plan belongs to the fleet account (a customer with `fleet`):

     { rules: [{ id, serviceId, name, miles, months, vehicleIds, maxPrice, on }],
       signedBy: { name, email, at, via, recordedBy? },
       log: [{ at, name, email, via, text }] }

   `vehicleIds` null = every vehicle on the account, else the chosen ones.
   `maxPrice` is the most the shop may charge for it without asking (0 = no
   limit set). `via` is how the approval reached the shop: "portal" (the
   manager's own sign-in), "phone" or "in-person" (taken down by the shop).

   What is due is worked out the same way as the shop's service review:
   from the car's own invoices, by the words that spot each service. Pure:
   no React, no storage. */
import { lastDoneMap, serviceStatus, activeIntervals, DEFAULT_SERVICE_INTERVALS } from "./serviceReview.js";

const num = (v) => {
  const n = Number(String(v == null ? "" : v).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const MONTH_MS = 30.44 * 24 * 3600 * 1000;
const DAY = 86400000;
const str = (s) => String(s == null ? "" : s).trim();

export const VIA = { portal: "on the fleet portal", phone: "by phone", "in-person": "in person" };

/* The services a plan can include: the shop's own service table, with the
   words that find each one in past invoices and the shop's menu price. */
export function planMenu(cfg) {
  const table = cfg && Array.isArray(cfg.serviceIntervals) && cfg.serviceIntervals.length ? cfg.serviceIntervals : DEFAULT_SERVICE_INTERVALS;
  return activeIntervals(table).map((s) => ({ id: s.id, name: s.name, miles: num(s.miles), months: num(s.months), match: s.match || "", price: round2(num(s.price)) }));
}

/* ---------- the plan ---------- */
export function cleanRule(r, mkId) {
  const ids = Array.isArray(r && r.vehicleIds) ? [...new Set(r.vehicleIds.map(str).filter(Boolean))] : null;
  return {
    id: str(r && r.id) || (mkId ? mkId() : ""),
    serviceId: str(r && r.serviceId),
    name: str(r && r.name).slice(0, 80),
    miles: Math.round(num(r && r.miles)),
    months: Math.round(num(r && r.months)),
    vehicleIds: ids && ids.length ? ids : null,
    maxPrice: round2(num(r && r.maxPrice)),
    on: !(r && r.on === false),
  };
}
/* a rule the shop can act on: a known service and at least one interval */
export const ruleProblem = (r) => (!r.serviceId ? "Pick a service." : !r.miles && !r.months ? "Say how often: miles, months, or both." : "");

export function cleanPlan(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const rules = (Array.isArray(p.rules) ? p.rules : []).map((r) => cleanRule(r)).filter((r) => r.id && !ruleProblem(r)).slice(0, 60);
  const s = p.signedBy && typeof p.signedBy === "object" ? p.signedBy : null;
  return {
    rules,
    signedBy: s && str(s.name) ? { name: str(s.name).slice(0, 80), email: str(s.email).toLowerCase(), at: num(s.at), via: VIA[s.via] ? s.via : "portal", ...(str(s.recordedBy) ? { recordedBy: str(s.recordedBy).slice(0, 80) } : {}) } : null,
    log: (Array.isArray(p.log) ? p.log : []).filter((e) => e && e.at).slice(0, 40),
  };
}
export const planIsEmpty = (plan) => !plan || !(plan.rules || []).length;

const n0 = (v) => Number(v).toLocaleString("en-US");
/* "every 30,000 miles or 24 months" */
export const everyText = (r) => "every " + [r.miles ? `${n0(r.miles)} miles` : "", r.months ? `${r.months} month${r.months === 1 ? "" : "s"}` : ""].filter(Boolean).join(" or ") + (r.miles && r.months ? ", whichever comes first" : "");
/* "all vehicles" or "3 vehicles" (named when a lookup is given) */
export function scopeText(r, vehicleName) {
  if (!r.vehicleIds) return "all vehicles";
  if (vehicleName) {
    const names = r.vehicleIds.map(vehicleName).filter(Boolean);
    if (names.length && names.length <= 3) return names.join(", ");
  }
  return `${r.vehicleIds.length} vehicle${r.vehicleIds.length === 1 ? "" : "s"}`;
}
export const limitText = (r) => (r.maxPrice > 0 ? `up to $${r.maxPrice.toFixed(2)}` : "no price limit set");
export const ruleText = (r, vehicleName) => `${r.name} ${everyText(r)} · ${scopeText(r, vehicleName)} · ${limitText(r)}${r.on ? "" : " · paused"}`;
export const ruleApplies = (r, vehicleId) => r.on && (!r.vehicleIds || r.vehicleIds.includes(vehicleId));

/* What changed between two versions of a plan, for the log. */
export function planChanges(before, after, vehicleName) {
  const a = new Map(((before && before.rules) || []).map((r) => [r.id, r]));
  const out = [];
  for (const r of (after && after.rules) || []) {
    const old = a.get(r.id);
    a.delete(r.id);
    if (!old) out.push(`Added: ${ruleText(r, vehicleName)}`);
    else if (ruleText(old, vehicleName) !== ruleText(r, vehicleName)) out.push(`Changed: ${ruleText(r, vehicleName)}`);
  }
  for (const r of a.values()) out.push(`Removed: ${r.name}`);
  return out;
}

/* Put a name and a time on a new version of the plan. Every save is
   signed: an approval nobody can be named for is not an approval. */
export function signPlan(next, who, before, now = Date.now(), vehicleName) {
  const plan = cleanPlan(next);
  const name = str(who && who.name);
  if (!name) throw new Error("Type the name of the person approving the plan.");
  const signedBy = { name: name.slice(0, 80), email: str(who.email).toLowerCase(), at: now, via: VIA[who.via] ? who.via : "portal", ...(str(who.recordedBy) ? { recordedBy: str(who.recordedBy).slice(0, 80) } : {}) };
  const changes = planChanges(before, plan, vehicleName);
  const entry = { at: now, name: signedBy.name, email: signedBy.email, via: signedBy.via, text: changes.length ? changes.join("; ") : "Approved again with no changes" };
  return { rules: plan.rules, signedBy, log: [entry, ...((before && before.log) || [])].slice(0, 40) };
}

/* ---------- what is due ---------- */
/* One row per plan rule that covers this vehicle: when the service was
   last done, whether it is due, and when it comes due next. `orders` are
   this vehicle's tickets; `mileage` is the odometer now. */
export function planRows({ plan, menu, vehicleId, orders, mileage, now = Date.now(), exceptId = null }) {
  const byId = new Map((menu || []).map((s) => [s.id, s]));
  const rules = ((plan && plan.rules) || []).filter((r) => ruleApplies(r, vehicleId));
  const svcs = rules.map((r) => ({ ...(byId.get(r.serviceId) || { id: r.serviceId, match: "" }), id: r.id, basis: "interval", miles: r.miles, months: r.months, repeatMiles: 0, repeatMonths: 0 }));
  const last = lastDoneMap(orders, svcs.filter((s) => s.match), exceptId);
  return rules.map((r, i) => {
    const service = byId.get(r.serviceId) || null;
    const l = last[r.id] || null;
    const status = service ? serviceStatus(svcs[i], l, num(mileage), now) : "unknown";
    return {
      rule: r,
      service,
      last: l,
      status, // due | soon | done | unknown
      /* never done here: due at the interval, or right now on a car already past it */
      nextDueMiles: r.miles ? (l && l.mileage ? l.mileage + r.miles : !l ? Math.max(r.miles, num(mileage)) : 0) : 0,
      nextDueAt: r.months && l && l.at ? l.at + r.months * MONTH_MS : 0,
    };
  });
}
/* is this price inside what the manager approved? */
export const overLimit = (rule, price) => rule.maxPrice > 0 && round2(price) > rule.maxPrice + 0.005;

/* ---------- on the ticket ---------- */
/* the approval a pre-authorized line carries */
export function preauthStamp(plan, rule) {
  const s = (plan && plan.signedBy) || {};
  return { ruleId: rule.id, name: s.name || "", email: s.email || "", at: s.at || 0, via: s.via || "portal", every: everyText(rule), maxPrice: rule.maxPrice || 0 };
}
export const isPreauthLine = (l) => !!(l && l.fleetPlan && l.fleetPlan.ruleId);
export const preauthRuleIds = (order) => new Set(((order && order.lines) || []).filter(isPreauthLine).map((l) => l.fleetPlan.ruleId));
/* the sentence that prints under the line */
export function preauthText(stamp, fmtWhen = (t) => String(t)) {
  if (!stamp || !stamp.name) return "Pre-authorized on the fleet service plan.";
  return `Pre-authorized on the fleet service plan (${stamp.every}) by ${stamp.name} ${VIA[stamp.via] || ""}${stamp.at ? ` on ${fmtWhen(stamp.at)}` : ""}.`.replace(/\s+/g, " ");
}
/* A saved plan row is only acted on when it carries the email the shop has
   on file for the account, or was taken down by the shop itself. */
export function planTrusted(plan, customer) {
  if (!plan || !plan.signedBy) return false;
  if (plan.signedBy.via !== "portal") return true;
  const mine = str(customer && customer.email).toLowerCase();
  return !!mine && plan.signedBy.email === mine;
}

/* ---------- the manager's pages (built from the published portal record) ---------- */
/* the car's invoices as the portal carries them → the shape the due logic reads */
export const historyOrders = (v) =>
  ((v && v.history) || []).map((h, i) => ({
    id: `h${i}`,
    status: "invoiced",
    invoicedAt: h.date || 0,
    mileageOut: h.miles || 0,
    lines: (h.lines || []).filter((l) => l.kind === "part" || l.kind === "labor" || l.kind === "sublet").map((l) => ({ kind: l.kind, job: l.job || "", description: l.text || "" })),
  }));
export const vehicleMiles = (v) => Math.max(num(v && v.mileage), ...((v && v.history) || []).map((h) => num(h.miles)), 0);

/* The fleet at a glance: each vehicle with what is due, and what the
   account has spent. `vehicles` are the published portal vehicles. */
export function fleetOverview({ vehicles, plan, menu, now = Date.now() }) {
  const yearAgo = now - 365 * DAY;
  const cars = (vehicles || []).map((v) => {
    const miles = vehicleMiles(v);
    const rows = planRows({ plan, menu, vehicleId: v.id, orders: historyOrders(v), mileage: miles, now });
    const rec = ((v.review && v.review.recommended) || []).map((x) => ({ name: x.name, tone: x.tone }));
    const hist = v.history || [];
    const spent12 = round2(hist.filter((h) => (h.date || 0) >= yearAgo).reduce((a, h) => a + num(h.total), 0));
    /* the plan's own verdict wins over the shop's general schedule for the same service */
    const planNames = new Set(rows.map((r) => r.rule.name.toLowerCase()));
    const due = [...rows.filter((r) => r.status === "due").map((r) => ({ name: r.rule.name, plan: true })), ...rec.filter((x) => x.tone === "due" && !planNames.has(x.name.toLowerCase())).map((x) => ({ name: x.name, plan: false }))];
    const soon = [...rows.filter((r) => r.status === "soon").map((r) => ({ name: r.rule.name, plan: true })), ...rec.filter((x) => x.tone === "soon" && !planNames.has(x.name.toLowerCase())).map((x) => ({ name: x.name, plan: false }))];
    return {
      id: v.id,
      name: v.name || "Vehicle",
      plate: v.plate || "",
      vin: v.vin || "",
      miles,
      lastVisit: hist.length ? Math.max(...hist.map((h) => h.date || 0)) : 0,
      visits12: hist.filter((h) => (h.date || 0) >= yearAgo).length,
      spent12,
      spentAll: round2(hist.reduce((a, h) => a + num(h.total), 0)),
      due,
      soon,
      rows,
    };
  });
  cars.sort((a, b) => b.due.length - a.due.length || b.soon.length - a.soon.length || a.name.localeCompare(b.name));
  return {
    cars,
    vehicles: cars.length,
    dueCars: cars.filter((c) => c.due.length).length,
    dueItems: cars.reduce((a, c) => a + c.due.length, 0),
    soonItems: cars.reduce((a, c) => a + c.soon.length, 0),
    spent12: round2(cars.reduce((a, c) => a + c.spent12, 0)),
    visits12: cars.reduce((a, c) => a + c.visits12, 0),
  };
}

/* spend by month for the last `months` months, oldest first */
export function spendByMonth(vehicles, months = 12, now = Date.now()) {
  const out = [];
  const d = new Date(now);
  for (let i = months - 1; i >= 0; i--) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push({ key: `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`, label: m.toLocaleDateString("en-US", { month: "short", year: "2-digit" }), total: 0, visits: 0 });
  }
  const by = new Map(out.map((x) => [x.key, x]));
  for (const v of vehicles || [])
    for (const h of v.history || []) {
      const t = new Date(h.date || 0);
      const row = by.get(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`);
      if (row) {
        row.total = round2(row.total + num(h.total));
        row.visits++;
      }
    }
  return out;
}

/* Every invoice on the account as a spreadsheet (CSV text). */
export function fleetCsv(vehicles) {
  const q = (s) => {
    const t = String(s == null ? "" : s);
    /* a cell starting with = + - @ would run as a formula in a spreadsheet */
    const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const rows = [["Vehicle", "Plate", "VIN", "Date", "Invoice", "Mileage", "Work done", "Total"]];
  const all = [];
  for (const v of vehicles || []) for (const h of v.history || []) all.push({ v, h });
  all.sort((a, b) => (b.h.date || 0) - (a.h.date || 0));
  for (const { v, h } of all) {
    const day = h.date ? new Date(h.date) : null;
    const date = day ? `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}` : "";
    const work = [...new Set((h.lines || []).filter((l) => l.kind === "labor" || l.kind === "part").map((l) => l.job || l.text).filter(Boolean))].join("; ");
    rows.push([v.name || "", v.plate || "", v.vin || "", date, h.number || "", h.miles || "", work, round2(num(h.total)).toFixed(2)]);
  }
  return rows.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}
