import { useMemo } from "react";
import { Money, fmtDate, toNum } from "./ui.jsx";
import { isFleet } from "../lib/fleet.js";
import { planMenu, planRows, overLimit, preauthStamp, preauthText, preauthRuleIds, planTrusted, planIsEmpty, everyText, VIA } from "../lib/fleetPlan.js";
import { servicePart } from "../lib/serviceReview.js";
import { useFleetPlan } from "./fleetPlan.js";
import { uid } from "../lib/ids.js";

/* On a fleet account's ticket: the services its manager has already
   approved on the service plan that are due on this vehicle now. One tap
   puts each on the ticket with the approval written under it, so nobody
   has to be called. Work over the manager's price limit is shown but not
   offered: that still needs a call. Never adds anything by itself. */
export function FleetPlanBanner({ shop, cfg, order, customer, vehicle, spec, locked, onAdd }) {
  const fleet = isFleet(customer);
  const { plan } = useFleetPlan(fleet ? customer.id : null);
  const menu = useMemo(() => planMenu(cfg), [cfg]);
  const mileage = toNum(order.mileageIn) || toNum(order.mileageOut);
  const vehicleId = order.vehicleId;
  const orders = shop.orders;
  const rows = useMemo(() => {
    if (!fleet || !vehicleId || planIsEmpty(plan)) return [];
    const mine = Object.values(orders).filter((o) => o && o.vehicleId === vehicleId);
    return planRows({ plan, menu, vehicleId, orders: mine, mileage, now: Date.now(), exceptId: order.id });
  }, [fleet, vehicleId, plan, menu, orders, mileage, order.id]);
  if (!fleet || locked || !vehicle || !rows.length) return null;
  if (!planTrusted(plan, customer))
    return (
      <div className="warnBox" style={{ marginBottom: 14 }}>
        <span>
          This fleet account has a service plan, but it was saved under <b>{(plan.signedBy && plan.signedBy.email) || "no name"}</b>, which is not the email on the account. It is not being used. Check with the
          fleet manager, then fix the email on the account or take the plan down again on the Fleet page.
        </span>
      </div>
    );
  const on = preauthRuleIds(order);
  /* the price this car would be charged: the real part off the shelf for a filter or wipers, else the shop's menu price */
  const table = Array.isArray(cfg.serviceIntervals) && cfg.serviceIntervals.length ? cfg.serviceIntervals : null;
  const priced = rows.map((r) => {
    const full = r.service ? (table || []).find((s) => s.id === r.service.id) || r.service : null;
    const part = full ? servicePart(shop.parts, full, spec) : null;
    const price = part ? toNum(part.price) : r.service ? toNum(r.service.price) : 0;
    return { ...r, part, price, over: overLimit(r.rule, price), added: on.has(r.rule.id) };
  });
  const due = priced.filter((r) => r.status === "due");
  const soon = priced.filter((r) => r.status === "soon" && !r.added);
  if (!due.length && !soon.length)
    return mileage ? null : (
      <div className="fleetPlanBox" style={{ marginBottom: 14 }}>
        <b>Fleet service plan</b>{" "}
        <span className="muted">
          This vehicle has {rows.length} service{rows.length === 1 ? "" : "s"} on its account's plan. Enter the mileage on this ticket to see what is due and already authorized.
        </span>
      </div>
    );
  const ready = due.filter((r) => !r.added && !r.over && r.service);
  const lineFor = (r) => {
    const stamp = preauthStamp(plan, r.rule);
    const details = preauthText(stamp, fmtDate);
    return r.part
      ? { id: uid(), kind: "part", partId: r.part.id, number: r.part.number, description: r.part.description, qty: 1, price: toNum(r.part.price), cost: toNum(r.part.cost), taxable: r.part.taxable === false ? false : null, condition: "new", job: r.rule.name, details, fleetPlan: stamp }
      : { id: uid(), kind: "labor", description: r.rule.name, details, hours: 1, rate: r.price, unit: "service", taxable: null, job: r.rule.name, techId: order.topTechId || order.techId || null, fleetPlan: stamp };
  };
  const s = plan.signedBy || {};
  return (
    <div className="fleetPlanBox" style={{ marginBottom: 14 }}>
      <div className="fleetPlanHead">
        <b>Fleet service plan</b>
        <span className="muted">
          Approved by {s.name} {VIA[s.via] || ""} on {fmtDate(s.at)}. Work listed as due here is already authorized: no call needed.
        </span>
      </div>
      {!mileage && <p className="legalNote" style={{ margin: "0 0 8px", color: "#b45309" }}>Enter the mileage on this ticket: services set by miles can't be checked without it.</p>}
      {due.map((r) => (
        <div key={r.rule.id} className="fleetPlanRow">
          <div>
            <b>{r.rule.name}</b> <span className="st due">Due now</span>
            <span className="sub">
              {everyText(r.rule)} · {r.last ? `last done ${fmtDate(r.last.at)}${r.last.mileage ? ` at ${r.last.mileage.toLocaleString()} mi` : ""}` : "no record of it here"}
              {r.rule.maxPrice > 0 ? ` · approved up to $${r.rule.maxPrice.toFixed(2)}` : ""}
            </span>
            {!r.service && <span className="sub" style={{ color: "#b42318" }}>This service is no longer on your service list (Settings), so it can't be priced. Add it by hand and note the plan.</span>}
            {r.over && (
              <span className="sub" style={{ color: "#b42318" }}>
                Your price for this vehicle is above the limit the manager set. Call for approval before doing it.
              </span>
            )}
          </div>
          <div className="fleetPlanAct">
            {r.service && <Money v={r.price} />}
            {r.added ? (
              <span className="st ready">On this ticket</span>
            ) : r.service && !r.over ? (
              <button className="btn tiny primary" onClick={() => onAdd([lineFor(r)], s)}>
                Add, pre-authorized
              </button>
            ) : null}
          </div>
        </div>
      ))}
      {ready.length > 1 && (
        <button className="btn tiny" style={{ marginTop: 8 }} onClick={() => onAdd(ready.map(lineFor), s)}>
          Add all {ready.length} pre-authorized services
        </button>
      )}
      {soon.length > 0 && (
        <p className="legalNote" style={{ margin: "8px 0 0" }}>
          Coming up on the plan, not due yet: {soon.map((r) => `${r.rule.name}${r.nextDueMiles ? ` at ${r.nextDueMiles.toLocaleString()} mi` : ""}`).join("; ")}.
        </p>
      )}
    </div>
  );
}
