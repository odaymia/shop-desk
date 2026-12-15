import { useMemo, useState } from "react";
import { fmtMoney } from "../lib/invoice.js";
import { fleetOverview, spendByMonth, fleetCsv, everyText, limitText } from "../lib/fleetPlan.js";
import { PlanEditor } from "./PlanEditor.jsx";

/* The fleet manager's pages on the portal: every vehicle on the account
   at a glance, the service plan, and spending reports. Built from the same
   record the shop publishes for any customer, plus the account's plan. */
const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
const mi = (n) => (n ? `${Number(n).toLocaleString("en-US")} mi` : "");

export function FleetOverview({ vehs, plan, menu, onOpenCar }) {
  const o = useMemo(() => fleetOverview({ vehicles: vehs, plan, menu }), [vehs, plan, menu]);
  const [openId, setOpenId] = useState("");
  return (
    <div className="ptCard">
      <h2>Fleet overview</h2>
      <p className="ptSub">Every vehicle on your account, with what is due now by time or mileage. Vehicles needing the most are first.</p>
      <div className="ptStats">
        <div>
          <span>Vehicles</span>
          <b>{o.vehicles}</b>
        </div>
        <div className={o.dueItems ? "hot" : ""}>
          <span>Services due now</span>
          <b>{o.dueItems}</b>
        </div>
        <div>
          <span>Due soon</span>
          <b>{o.soonItems}</b>
        </div>
        <div>
          <span>Spent, last 12 months</span>
          <b>{fmtMoney(o.spent12)}</b>
        </div>
      </div>
      {o.cars.length === 0 && <p className="ptSub">No vehicles on file yet.</p>}
      <ul className="ptFleet">
        {o.cars.map((c) => (
          <li key={c.id}>
            <button className="ptFleetHead" onClick={() => setOpenId(openId === c.id ? "" : c.id)} aria-expanded={openId === c.id}>
              <span>
                <strong>{c.name}</strong>
                <small>{[c.plate, mi(c.miles), c.lastVisit ? `last in ${fmtDate(c.lastVisit)}` : "not in yet"].filter(Boolean).join(" · ")}</small>
              </span>
              <span className="ptChips">
                {c.due.map((d) => (
                  <em key={`d${d.name}`} className="due">
                    {d.name}
                  </em>
                ))}
                {c.soon.map((d) => (
                  <em key={`s${d.name}`} className="soon">
                    {d.name}
                  </em>
                ))}
                {!c.due.length && !c.soon.length && <em className="ok">Up to date</em>}
              </span>
            </button>
            {openId === c.id && (
              <div className="ptFleetBody">
                {c.rows.length > 0 ? (
                  <table className="ptTable">
                    <thead>
                      <tr>
                        <th>On your plan</th>
                        <th>Last done</th>
                        <th>Next due</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {c.rows.map((r) => (
                        <tr key={r.rule.id}>
                          <td>
                            {r.rule.name}
                            <small>
                              {everyText(r.rule)} · {limitText(r.rule)}
                            </small>
                          </td>
                          <td>{r.last ? [fmtDate(r.last.at), mi(r.last.mileage)].filter(Boolean).join(" · ") : "No record with us"}</td>
                          <td>{r.status === "due" ? "Now" : [r.nextDueMiles ? `at ${mi(r.nextDueMiles)}` : "", r.nextDueAt ? fmtDate(r.nextDueAt) : ""].filter(Boolean).join(" or ") || "When it is next in"}</td>
                          <td>
                            <em className={r.status === "due" ? "due" : r.status === "soon" ? "soon" : "ok"}>{r.status === "due" ? "Due now" : r.status === "soon" ? "Due soon" : r.status === "done" ? "Up to date" : "Not yet"}</em>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="ptSub">Nothing on your service plan covers this vehicle yet.</p>
                )}
                <p className="ptSub" style={{ marginTop: 10 }}>
                  {c.visits12} visit{c.visits12 === 1 ? "" : "s"} and {fmtMoney(c.spent12)} in the last 12 months.{" "}
                  <button className="linkish" onClick={() => onOpenCar(c.id, "due")}>
                    Full service review
                  </button>
                  {" · "}
                  <button className="linkish" onClick={() => onOpenCar(c.id, "receipts")}>
                    Receipts
                  </button>
                </p>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="ptSub" style={{ marginTop: 12 }}>
        Mileage is what the shop recorded at each vehicle's last visit, so a vehicle may be further along than shown.
      </p>
    </div>
  );
}

export function FleetPlanSection({ vehs, plan, menu, shop, user, onSave, planErr, preview }) {
  const shopName = (shop && shop.name) || "the shop";
  return (
    <div className="ptCard">
      <h2>Service plan</h2>
      <p className="ptSub">
        Choose the maintenance you want on your vehicles and how often. When a vehicle is in and a service on this plan is due, {shopName} does it without calling you first, as long as it
        costs no more than the limit you set. Anything not on the plan still needs your OK.
      </p>
      {planErr ? (
        <p className="planErr">{planErr}</p>
      ) : (
        <PlanEditor plan={plan} menu={menu} vehicles={vehs.map((v) => ({ id: v.id, name: v.name, plate: v.plate }))} shopName={shopName} signer={{ email: user.email, via: "portal" }} onSave={onSave} />
      )}
      {preview && <p className="planNote">This is a preview from the shop's computer. A plan saved here is not kept.</p>}
    </div>
  );
}

export function FleetReports({ vehs, fleetName }) {
  const o = useMemo(() => fleetOverview({ vehicles: vehs, plan: null, menu: [] }), [vehs]);
  const months = useMemo(() => spendByMonth(vehs, 12), [vehs]);
  const top = Math.max(1, ...months.map((m) => m.total));
  const byCar = [...o.cars].sort((a, b) => b.spent12 - a.spent12 || a.name.localeCompare(b.name));
  const download = () => {
    const blob = new Blob([fleetCsv(vehs)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${String(fleetName || "fleet").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "") || "fleet"}-service-history.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  return (
    <div className="ptCard">
      <h2>Reports</h2>
      <p className="ptSub">What the account has spent with the shop, by month and by vehicle. Totals include tax.</p>
      <div className="ptStats">
        <div>
          <span>Spent, last 12 months</span>
          <b>{fmtMoney(o.spent12)}</b>
        </div>
        <div>
          <span>Visits, last 12 months</span>
          <b>{o.visits12}</b>
        </div>
        <div>
          <span>Average per visit</span>
          <b>{fmtMoney(o.visits12 ? o.spent12 / o.visits12 : 0)}</b>
        </div>
      </div>
      <h3>By month</h3>
      <table className="ptTable">
        <tbody>
          {months.map((m) => (
            <tr key={m.key}>
              <td style={{ width: 70 }}>{m.label}</td>
              <td>
                <div className="ptBar" style={{ width: `${Math.round((m.total / top) * 100)}%` }} />
              </td>
              <td className="r" style={{ width: 150 }}>
                {fmtMoney(m.total)}
                <small>
                  {m.visits} visit{m.visits === 1 ? "" : "s"}
                </small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>By vehicle</h3>
      <table className="ptTable">
        <thead>
          <tr>
            <th>Vehicle</th>
            <th className="r">Last 12 months</th>
            <th className="r">All time</th>
            <th className="r">Last in</th>
          </tr>
        </thead>
        <tbody>
          {byCar.map((c) => (
            <tr key={c.id}>
              <td>
                {c.name}
                <small>{[c.plate, mi(c.miles)].filter(Boolean).join(" · ")}</small>
              </td>
              <td className="r">
                {fmtMoney(c.spent12)}
                <small>
                  {c.visits12} visit{c.visits12 === 1 ? "" : "s"}
                </small>
              </td>
              <td className="r">{fmtMoney(c.spentAll)}</td>
              <td className="r">{c.lastVisit ? fmtDate(c.lastVisit) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn" style={{ marginTop: 14 }} onClick={download}>
        Download the service history (spreadsheet)
      </button>
      <p className="ptSub" style={{ marginTop: 8 }}>One row per invoice: vehicle, plate, VIN, date, mileage, work done and total. Up to the last 50 invoices per vehicle.</p>
    </div>
  );
}
