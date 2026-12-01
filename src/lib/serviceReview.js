/* Service review — the "what's due" screen for an oil-change visit.

   For each maintenance service, we know a recommended interval (miles + months).
   We look back through the car's own service history to find when it was last
   done, compare against the current mileage and date, and mark it Done, Due
   soon, or Due now. The due items become upsell lines on the estimate.

   The interval table below is a sensible generic schedule, editable in Settings
   and — later — overridable per vehicle by MOTOR's factory schedule. Pure and
   tested (tests/serviceReview.test.js). */
import { matchesAuto } from "./checklist.js";
import { matchFilter } from "./specs.js";
import { specNumbersFor } from "./motorFilters.js";

const MONTH_MS = 30.44 * 24 * 3600 * 1000;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/* id, name, interval (miles, months), `match` words to spot it in past tickets
   (same "a | b -c" grammar as the checklist), and a menu price for the upsell. */
// `match` = words to spot the service in past tickets (checklist grammar).
// `motorKeys` = words in MOTOR's schedule names, to pull the real factory interval.
// `basis` = "interval" (due by miles/months) or "inspect" (checked each visit,
//   replaced when needed — air filters, wipers). `requiresFluid` = a fluid the
//   vehicle must have, else the service is hidden (power steering on electric
//   steering, differential on FWD) when MOTOR data says so.
export const DEFAULT_SERVICE_INTERVALS = [
  { id: "oil", name: "Engine oil & filter", basis: "interval", miles: 5000, months: 6, match: "oil change | engine oil | oil & filter | oil and filter", motorKeys: ["engine oil"], price: 0 },
  { id: "tireRotate", name: "Tire rotation", basis: "interval", miles: 5000, months: 6, match: "tire rotation | rotate tires", motorKeys: ["tire rotation", "rotate tire"], price: 25 },
  { id: "engineAir", name: "Engine air filter", basis: "inspect", miles: 30000, months: 36, match: "engine air filter | air filter -cabin", motorKeys: ["engine air filter", "air cleaner"], price: 45 },
  { id: "cabinAir", name: "Cabin air filter", basis: "inspect", miles: 30000, months: 24, match: "cabin air filter | cabin filter", motorKeys: ["cabin air filter", "passenger compartment air filter"], price: 55 },
  { id: "brakeFluid", name: "Brake fluid service", basis: "interval", miles: 30000, months: 24, match: "brake fluid | brake flush", motorKeys: ["brake fluid"], price: 110 },
  { id: "coolant", name: "Coolant flush", basis: "interval", miles: 60000, months: 60, match: "coolant flush | coolant service | antifreeze | radiator flush", motorKeys: ["cooling system", "coolant", "engine coolant"], price: 130 },
  { id: "trans", name: "Transmission fluid service", basis: "interval", miles: 60000, months: 60, match: "transmission fluid | transmission flush | transmission service", motorKeys: ["transmission fluid", "transaxle fluid"], requiresFluid: "transmission", price: 180 },
  { id: "diff", name: "Differential fluid service", basis: "interval", miles: 45000, months: 48, match: "differential | diff fluid | gear oil", motorKeys: ["differential", "axle fluid"], requiresFluid: "differential", price: 90 },
  { id: "psFluid", name: "Power steering fluid service", basis: "interval", miles: 75000, months: 72, match: "power steering fluid | power steering flush", motorKeys: ["power steering"], requiresFluid: "power steering", price: 100 },
  { id: "fuelFilter", name: "Fuel filter", basis: "inspect", miles: 30000, months: 36, match: "fuel filter", motorKeys: ["fuel filter"], requiresFluid: "fuel filter", price: 60 },
  { id: "sparkPlugs", name: "Spark plugs", basis: "interval", miles: 100000, months: 120, match: "spark plug", motorKeys: ["spark plug"], price: 220 },
  { id: "serpentine", name: "Serpentine belt", basis: "inspect", miles: 90000, months: 96, match: "serpentine | drive belt", motorKeys: ["drive belt", "serpentine belt", "accessory drive belt"], price: 120 },
  { id: "wipers", name: "Wiper blades", basis: "inspect", miles: 15000, months: 12, match: "wiper", motorKeys: ["wiper"], price: 25 },
];

/* Parts-based services install a physical part; these keywords find that part
   in the shop's inventory so the review can show the real part number and the
   shop's own price instead of a generic menu price. Fluid/labor-only services
   (brake fluid, coolant…) aren't here and keep the menu price. */
const PART_MATCH = {
  engineAir: "air filter -cabin -fuel -oil",
  cabinAir: "cabin air filter | cabin filter",
  fuelFilter: "fuel filter",
  sparkPlugs: "spark plug",
  serpentine: "serpentine | drive belt -timing",
  wipers: "wiper blade | wiper",
};
/* Which filter category on a spec (from MOTOR's Valvoline catalog) an install
   service maps to, so we can pick the exact part number for THIS vehicle. */
const SPEC_CAT = { oil: "oil", engineAir: "air", cabinAir: "cabin", fuelFilter: "fuel", wipers: "wiper" };

/* The inventory item a parts-based service installs. When `spec` carries the
   vehicle's MOTOR filter numbers, match the exact part for this car by number
   first; otherwise fall back to a keyword match. An in-stock match wins over a
   zero-stock one. Pure. */
export function servicePart(parts, svc, spec) {
  const cat = svc && SPEC_CAT[svc.id];
  if (spec && cat) {
    const nums = specNumbersFor(spec, cat);
    if (nums.length) {
      const exact = matchFilter(parts, nums);
      const pick = exact.find((p) => num(p.onHand) > 0) || exact[0];
      if (pick) return pick; // the exact part MOTOR lists for this vehicle
    }
  }
  const pat = (svc && (svc.partMatch || PART_MATCH[svc.id])) || "";
  if (!pat) return null;
  const cands = Object.values(parts || {}).filter(
    (p) => p && p.active !== false && !p.tire && matchesAuto(pat, `${p.category || ""} ${p.description || ""} ${p.number || ""}`)
  );
  return cands.find((p) => num(p.onHand) > 0) || cands[0] || null;
}

/* Drop services for equipment the vehicle doesn't have. `motorNames` is the pool
   of fluid + maintenance names MOTOR returned for this vehicle; a service whose
   `requiresFluid` keyword isn't present is hidden. With no MOTOR data we can't
   tell, so everything stays. Pure. */
export function filterApplicable(intervals, motorNames) {
  const hay = (motorNames || []).join(" | ").toLowerCase();
  if (!hay.trim()) return intervals || [];
  return (intervals || []).filter((svc) => !svc.requiresFluid || hay.includes(String(svc.requiresFluid).toLowerCase()));
}

/* "Not on this car": services a writer has checked off for one specific vehicle
   (no rear differential, electric power steering…). Stored on the vehicle as
   `serviceSkip`, a list of interval ids, so it sticks for every future visit of
   that car and touches no other car. Pure. */
export const vehicleSkips = (vehicle) =>
  vehicle && Array.isArray(vehicle.serviceSkip) ? [...new Set(vehicle.serviceSkip.filter(Boolean).map(String))] : [];

/* The vehicle with one service checked off (`skip` true) or back on (false).
   A car that had "differential" checked off as a whole, before front and
   rear were told apart, has both axles off: putting one back leaves the
   other off. */
export function withServiceSkip(vehicle, id, skip) {
  let cur = vehicleSkips(vehicle);
  if (AXLE_IDS.includes(String(id)) && cur.includes("diff")) cur = [...cur.filter((x) => x !== "diff"), ...AXLE_IDS];
  cur = [...new Set(cur)].filter((x) => x !== String(id));
  return { ...vehicle, serviceSkip: skip ? [...cur, String(id)] : cur };
}

/* ---- front and rear differential ----
   The shop keeps one "Differential fluid service" (one price, one
   interval). When the factory data says which differentials a car has, the
   review lists them apart, "Front differential…" and "Rear differential…",
   each with the shop's interval and price and its own history, due date and
   factory interval. `axles` is { front, rear } (true, or "maybe" when it
   depends on a drive that isn't known yet). With neither, nothing changes.
   A past ticket that just says "differential" counts for the rear, or for
   the front on a car with no rear one. Pure. */
export const AXLE_IDS = ["diffFront", "diffRear"];
export function splitDiffByAxle(intervals, axles) {
  const ax = axles || {};
  if (!ax.front && !ax.rear) return intervals || [];
  const out = [];
  for (const s of intervals || []) {
    if (!s || s.id !== "diff") {
      out.push(s);
      continue;
    }
    const base = String(s.name || "").trim();
    const named = (side) => (/differential/i.test(base) ? `${side} ${base.charAt(0).toLowerCase()}${base.slice(1)}` : `${side} differential fluid`);
    const general = (other) => ` | differential -${other} | diff fluid -${other} | gear oil -${other}`;
    if (ax.front)
      out.push({ ...s, id: "diffFront", splitOf: "diff", name: named("Front"), match: `front diff | front differential | front axle fluid${ax.rear ? "" : general("rear")}`, motorKeys: ["front differential", "front axle"], ifEquipped: ax.front === "maybe" });
    if (ax.rear)
      out.push({ ...s, id: "diffRear", splitOf: "diff", name: named("Rear"), match: `rear diff | rear differential | rear axle fluid${general("front")}`, motorKeys: ["rear differential", "rear axle"], ifEquipped: ax.rear === "maybe" });
  }
  return out;
}
/* Skips as the split rows see them: "differential" off as a whole means
   both axles off. */
const withAxleSkips = (ids) => (ids.includes("diff") ? [...new Set([...ids, ...AXLE_IDS])] : ids);

/* The service rows checked off for this vehicle (for the checklist, which
   drops its matching items). An axle checked off counts as its own service. */
export function skippedServices(intervals, vehicle) {
  const skip = new Set(vehicleSkips(vehicle));
  if (!skip.size) return [];
  const axleRows = splitDiffByAxle((intervals || []).filter((s) => s && s.id === "diff"), { front: true, rear: true });
  return [...(intervals || []), ...axleRows].filter((s) => s && skip.has(String(s.id)));
}

/* Split review rows into the ones this car has (`on`) and the ones checked off
   for it (`off`). Order within each group is kept. */
export function splitBySkip(rows, skipIds) {
  const skip = new Set(withAxleSkips((skipIds || []).map(String)));
  const on = [];
  const off = [];
  for (const r of rows || []) (skip.has(String(r.id)) ? off : on).push(r);
  return { on, off };
}

/* Only the services the owner has turned on (Settings). */
export const activeIntervals = (intervals) => (intervals || []).filter((s) => s && s.enabled !== false);

/* Combine the shop's own intervals with the vehicle's real MOTOR factory schedule.
   `mode` is the owner's choice:
     - "store": use the shop's intervals only (no MOTOR).
     - "motor": use the manufacturer interval where MOTOR has it, else the shop's.
     - "both": same effective interval as "motor", but keep both numbers so the
       screen can show store vs manufacturer side by side.
   Each row carries storeMiles/Months, motorMiles/Months, motorSpecialMiles/
   Months (the maker's special-use interval, for show), the effective
   miles/months (used for due/done), and a source tag. Pure. */
export function mergeMotorIntervals(intervals, motorServices, mode = "both", severity = "normal") {
  const severe = severity === "severe";
  /* each MOTOR service at the chosen schedule: the normal-driving interval,
     or (severe) the severe-service one where MOTOR lists it. A severe-only
     item (inspect the air filter every 5,000 mi on dusty roads) has no
     normal interval and drops out of a normal schedule. */
  const svcs = (motorServices || [])
    .map((m) => {
      if (!m || !m.name) return null;
      const useSevere = severe && (num(m.severeMiles) > 0 || num(m.severeMonths) > 0);
      const miles = severe ? num(m.severeMiles) || num(m.miles) : num(m.miles);
      const months = severe ? num(m.severeMonths) || num(m.months) : num(m.months);
      /* some schedules have a first interval and a different one after
         (coolant at 100,000 mi, then every 50,000) */
      const repeatMiles = useSevere ? num(m.severeRepeatMiles) : num(m.repeatMiles);
      const repeatMonths = useSevere ? num(m.severeRepeatMonths) : num(m.repeatMonths);
      return { ...m, miles, months, repeatMiles, repeatMonths };
    })
    .filter((m) => m && (m.miles > 0 || m.months > 0));
  const isInspect = (m) => /inspect/i.test(m.serviceType || "") || (!m.serviceType && /inspect/i.test(m.name));
  const rank = (m) => (isInspect(m) ? 0 : /replace|service|flush|exchange|change|drain/i.test(`${m.serviceType || ""} ${m.name}`) ? 2 : 1);
  const haveMotor = (motorServices || []).length > 0 && mode !== "store";
  let matched = 0;
  const merged = (intervals || []).map((svc) => {
    const storeMiles = num(svc.miles);
    const storeMonths = num(svc.months);
    const keys = (svc.motorKeys || []).map((k) => k.toLowerCase());
    /* a schedule entry that names the desk service it is for (`forId`, from
       the shop's own factory data) matches only that one; otherwise by words */
    const cands = mode === "store" ? [] : svcs.filter((m) => (m.forId ? m.forId === svc.id : keys.some((k) => m.name.toLowerCase().includes(k))));
    cands.sort((a, b) => rank(b) - rank(a) || a.miles - b.miles);
    /* only a replace/service interval counts; a schedule line that says to
       inspect is left off the review altogether */
    const m = cands.find((c) => !isInspect(c)) || null;
    /* the maker's special-use interval (towing, heavy loads, dust) doesn't
       decide what is due on the normal schedule, but it is carried so the
       screen can show it, labelled. That includes a replacement scheduled
       only for special use, which has no normal-driving interval at all. */
    const hasSevere = (c) => num(c.severeMiles) > 0 || num(c.severeMonths) > 0;
    const sp =
      severe || mode === "store"
        ? null
        : m && hasSevere(m)
          ? m
          : (motorServices || []).find((c) => c && c.name && !isInspect(c) && hasSevere(c) && (c.forId ? c.forId === svc.id : keys.some((k) => c.name.toLowerCase().includes(k)))) || null;
    const same = sp && m && num(sp.severeMiles) === m.miles && num(sp.severeMonths) === m.months;
    const motorMiles = m ? m.miles : 0;
    const motorMonths = m ? m.months : 0;
    const useMotor = !!m && mode !== "store";
    if (useMotor) matched += 1;
    return {
      ...svc,
      storeMiles,
      storeMonths,
      motorMiles,
      motorMonths,
      motorName: m ? m.name : "",
      motorSpecialMiles: sp && !same ? num(sp.severeMiles) : 0,
      motorSpecialMonths: sp && !same ? num(sp.severeMonths) : 0,
      motorSpecialRepeatMiles: sp && !same ? num(sp.severeRepeatMiles) : 0,
      motorSpecialRepeatMonths: sp && !same ? num(sp.severeRepeatMonths) : 0,
      /* MOTOR answered for this car but lists no replacement for this
         service (a lifetime fluid, say): the store interval stands in */
      noFactory: haveMotor && !m && keys.length > 0,
      miles: useMotor ? motorMiles || storeMiles : storeMiles,
      months: useMotor ? motorMonths || storeMonths : storeMonths,
      /* the interval after the first, when the schedule gives a different one */
      repeatMiles: useMotor ? num(m.repeatMiles) : 0,
      repeatMonths: useMotor ? num(m.repeatMonths) : 0,
      source: useMotor ? "factory" : "store",
    };
  });
  return { intervals: merged, source: matched && mode !== "store" ? "factory" : "store", matched, mode, severity: severe ? "severe" : "normal" };
}

/* Keep a merged schedule's manufacturer numbers on show (motorMiles,
   motorMonths) while the shop's own interval goes back to
   deciding what is due. For factory data the owner hasn't chosen to follow. */
export function storeDecides(merged) {
  return {
    ...merged,
    source: "store",
    intervals: (merged.intervals || []).map((r) => ({ ...r, miles: num(r.storeMiles), months: num(r.storeMonths), repeatMiles: 0, repeatMonths: 0, source: "store", noFactory: false })),
  };
}

/* Tidy an edited interval table for saving (Settings). */
export function normalizeServiceIntervals(rows) {
  return (rows || [])
    .filter((r) => String(r.name || "").trim())
    .map((r) => ({
      id: r.id || String(r.name).toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24) || `s${Math.random().toString(36).slice(2, 7)}`,
      name: String(r.name).trim(),
      basis: r.basis === "inspect" ? "inspect" : "interval",
      miles: Math.max(0, Math.round(num(r.miles))),
      months: Math.max(0, Math.round(num(r.months))),
      price: Math.max(0, num(r.price)),
      match: String(r.match || r.name || "").trim(),
      motorKeys: Array.isArray(r.motorKeys) ? r.motorKeys : String(r.motorKeys || r.name || "").split("|").map((s) => s.trim()).filter(Boolean),
      ...(r.requiresFluid ? { requiresFluid: String(r.requiresFluid).trim() } : {}),
      enabled: r.enabled !== false,
    }));
}

/* Every performed (part/labor/sublet) line description on an order, for matching. */
function orderLineText(o) {
  return (o.lines || [])
    .filter((l) => ["part", "labor", "sublet"].includes(l.kind))
    .map((l) => `${l.job || ""} ${l.description || ""}`)
    .filter((t) => t.trim());
}
const orderMileage = (o) => num(o.mileageOut) || num(o.mileageIn) || 0;
const orderWhen = (o) => o.invoicedAt || o.createdAt || 0;

/* For each service, the most recent past order (excluding `exceptId`) that shows
   it was performed → { at, mileage }. Only invoiced/posted history counts. */
export function lastDoneMap(orders, intervals, exceptId) {
  const done = {};
  const history = Object.values(orders || {})
    .filter((o) => o && o.id !== exceptId && o.status === "invoiced")
    .sort((a, b) => orderWhen(b) - orderWhen(a)); // newest first
  for (const svc of intervals) {
    for (const o of history) {
      if (orderLineText(o).some((t) => matchesAuto(svc.match, t))) {
        done[svc.id] = { at: orderWhen(o), mileage: orderMileage(o) };
        break; // newest match wins
      }
    }
  }
  return done;
}

/* Status of one service given when it was last done, the current mileage, and
   now. "due" = past the interval or never done on a car old enough to need it;
   "soon" = within 80% of the interval; "done" = recently serviced; "unknown" =
   no history and not enough info. */
export function serviceStatus(svc, last, currentMileage, now = Date.now()) {
  if (svc.basis === "inspect") return "inspect"; // checked each visit, replaced if needed
  if (!last) {
    return currentMileage && num(svc.miles) && currentMileage >= num(svc.miles) ? "due" : "unknown";
  }
  /* once it has been done, the repeat interval applies when there is one */
  const miles = num(svc.repeatMiles) || num(svc.miles);
  const months = num(svc.repeatMonths) || num(svc.months);
  const milesSince = currentMileage && last.mileage ? currentMileage - last.mileage : null;
  const monthsSince = last.at ? (now - last.at) / MONTH_MS : null;
  const overMiles = milesSince != null && miles ? milesSince >= miles : false;
  const overMonths = monthsSince != null && months ? monthsSince >= months : false;
  if (overMiles || overMonths) return "due";
  const frac = Math.max(milesSince != null && miles ? milesSince / miles : 0, monthsSince != null && months ? monthsSince / months : 0);
  return frac >= 0.8 ? "soon" : "done";
}

/* The full review: one row per service with its interval, last-done, status, and
   next-due mileage — ordered due first, then soon, then the rest. */
export function serviceReview(intervals, orders, currentMileage, exceptId, now = Date.now()) {
  const last = lastDoneMap(orders, intervals, exceptId);
  const order = { due: 0, soon: 1, inspect: 2, unknown: 3, done: 4 };
  const rows = (intervals || []).map((svc) => {
    const l = last[svc.id] || null;
    const status = serviceStatus(svc, l, currentMileage, now);
    const again = num(svc.repeatMiles) || num(svc.miles);
    const nextDueMiles = l && l.mileage && again ? l.mileage + again : svc.miles ? (Math.floor(num(currentMileage) / num(svc.miles)) + 1) * num(svc.miles) : 0;
    return {
      ...svc, // carries basis, source, store/motor intervals, price, match…
      miles: num(svc.miles),
      months: num(svc.months),
      price: num(svc.price),
      lastDone: l,
      status,
      nextDueMiles,
    };
  });
  rows.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.name.localeCompare(b.name));
  return rows;
}

export function reviewCounts(rows) {
  const c = { due: 0, soon: 0, done: 0, unknown: 0, inspect: 0 };
  for (const r of rows || []) if (c[r.status] != null) c[r.status] += 1;
  return c;
}

/* ---- The same review, away from the ticket (the customer's My Garage page) ----
   The ticket's review asks MOTOR for the car's factory schedule, which needs
   the network and takes a moment. So that other places can show the same
   answer without asking again, the review leaves a small note on the vehicle
   (`serviceSched`): which services MOTOR says the car doesn't have, and the
   interval it settled on for the rest. No names or text, only our own service
   ids and numbers. */
export function schedFromMerge(baseIntervals, mergedIntervals, axles) {
  const ax = axles && (axles.front || axles.rear) ? { front: !!axles.front, rear: !!axles.rear } : null;
  const kept = new Set((mergedIntervals || []).map((x) => x.id));
  const hidden = splitDiffByAxle(baseIntervals || [], ax).filter((x) => !kept.has(x.id)).map((x) => String(x.id)).sort();
  const items = {};
  for (const x of [...(mergedIntervals || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    if (x.source !== "factory") continue;
    items[x.id] = { miles: num(x.miles), months: num(x.months) };
    if (num(x.repeatMiles) > 0) items[x.id].repeatMiles = num(x.repeatMiles);
    if (num(x.repeatMonths) > 0) items[x.id].repeatMonths = num(x.repeatMonths);
  }
  /* which differentials the car has, so the same front and rear rows come back */
  return ax ? { hidden, items, axles: ax } : { hidden, items };
}
export const schedIsEmpty = (sched) => !sched || (!(sched.hidden || []).length && !Object.keys(sched.items || {}).length && !(sched.axles && (sched.axles.front || sched.axles.rear)));
export const sameSched = (a, b) => (schedIsEmpty(a) && schedIsEmpty(b)) || JSON.stringify(a || null) === JSON.stringify(b || null);

/* Put that note back onto the shop's interval table. */
export function applySched(intervals, sched) {
  if (schedIsEmpty(sched)) return intervals || [];
  const hidden = new Set((sched.hidden || []).map(String));
  const items = sched.items || {};
  return splitDiffByAxle(intervals || [], sched.axles)
    .filter((x) => !hidden.has(String(x.id)))
    .map((x) =>
      items[x.id]
        ? { ...x, miles: num(items[x.id].miles) || num(x.miles), months: num(items[x.id].months) || num(x.months), repeatMiles: num(items[x.id].repeatMiles), repeatMonths: num(items[x.id].repeatMonths), source: "factory" }
        : x
    );
}

/* The review for one vehicle from the records alone: the shop's services
   (with the factory intervals the last in-shop review found, unless the shop
   runs store-only), checked against the car's invoiced history at its last
   known mileage, minus anything checked off as not on this car. Rows carry
   the inventory part and price like the ticket's review. Pure. */
export function vehicleReviewRows({ cfg = {}, vehicle = {}, orders, parts, spec, now = Date.now() }) {
  const table = Array.isArray(cfg.serviceIntervals) && cfg.serviceIntervals.length ? cfg.serviceIntervals : DEFAULT_SERVICE_INTERVALS;
  const base = activeIntervals(table);
  const intervals = (cfg.serviceIntervalSource || "both") === "store" ? base : applySched(base, vehicle.serviceSched);
  const mine = Object.values(orders || {}).filter((o) => o && o.vehicleId === vehicle.id);
  const mileage = mine.reduce((m, o) => (o.status === "invoiced" ? Math.max(m, orderMileage(o)) : m), num(vehicle.mileage));
  const rows = serviceReview(intervals, mine, mileage, null, now).map((r) => {
    const part = servicePart(parts, r, spec);
    return { ...r, part, effPrice: part ? num(part.price) : num(r.price) };
  });
  return { mileage, rows: splitBySkip(rows, vehicleSkips(vehicle)).on };
}
