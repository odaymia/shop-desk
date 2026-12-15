import { Fragment, useMemo, useState } from "react";
import { Modal, Field, Num, Money, fmtDate, toNum } from "./ui.jsx";
import { uid } from "../lib/ids.js";
import { fmtMoney, laborQtyText, round2 } from "../lib/invoice.js";
import { workWarrantyTerms, termsText, termsForLine, pastWork, redoneLines, coverage, coverageText, warrantyLines, paidFor, planPct, CAUSES, CHARGE_PLANS } from "../lib/workWarranty.js";

/* Warranty job builder: the customer is back because work the shop did
   didn't hold (brakes that shake, a part that failed). Pick the earlier
   invoice and tick what is being redone; it goes on the ticket tied to
   that invoice, free or charged in part, so the customer's copy says what
   was covered and the report shows what comebacks cost.

   `order` is the ticket the work goes on. Opened from a posted invoice
   instead, `from` is that invoice and the caller starts a new ticket with
   what comes back. */
const BADGE = { in: ["In warranty", "ready"], out: ["Past warranty", "due"], check: ["Check the miles", "soon"], mixed: ["Partly covered", "soon"] };
const PAY = [
  [0, "Free"],
  [25, "Pays 25%"],
  [50, "Pays 50%"],
  [75, "Pays 75%"],
  [100, "Full price"],
];
const SHOW = 60;

export function WarrantyBuilder({ shop, cfg, order, from, onAdd, onClose }) {
  const shopTerms = workWarrantyTerms(cfg);
  const src = order || from;
  const orders = shop.orders;
  const past = useMemo(
    () => pastWork({ orders, vehicleId: src.vehicleId, customerId: src.customerId, excludeId: order ? order.id : null }),
    [orders, src.vehicleId, src.customerId, order]
  );
  const redone = useMemo(() => redoneLines(orders), [orders]);
  const [openId, setOpenId] = useState(from ? from.id : past.length === 1 ? past[0].order.id : null);
  const [picked, setPicked] = useState(new Set());
  const [miles, setMiles] = useState(order ? toNum(order.mileageIn) || toNum(order.mileageOut) || "" : "");
  const [reason, setReason] = useState((order && order.concern) || "");
  const [cause, setCause] = useState("part");
  const [plan, setPlan] = useState("auto");
  const [payOver, setPayOver] = useState({}); // a line's own share, set by hand
  const [sendBack, setSendBack] = useState(null); // null = follow the reason
  const now = Date.now();
  /* each line is judged by its own promise: a job can carry lifetime parts
     and a different length on its labor */
  const lineTerms = (l) => termsForLine(l, shop.jobs, cfg);
  const lineCov = (p, l) => coverage({ at: l.warrantyOf ? l.warrantyOf.at : p.at, miles: l.warrantyOf ? l.warrantyOf.miles : p.miles, now, currentMiles: toNum(miles), terms: lineTerms(l) });
  const invState = (p) => {
    const states = new Set(p.lines.map((l) => lineCov(p, l).state));
    return states.size === 1 ? [...states][0] : states.has("in") || states.has("check") ? "mixed" : "out";
  };
  const open = past.find((p) => p.order.id === openId) || null;
  const chosen = open ? open.lines.filter((l) => picked.has(l.id)) : [];
  const pctFor = (l) => (payOver[l.id] != null ? payOver[l.id] : planPct(plan, l, lineCov(open, l).state));
  const first = round2(chosen.reduce((a, l) => a + paidFor(l), 0));
  const pays = round2(chosen.reduce((a, l) => a + (paidFor(l) * pctFor(l)) / 100, 0));
  const hasPart = chosen.some((l) => l.kind === "part");
  const returning = sendBack == null ? cause === "part" : sendBack;

  const show = (id) => {
    setOpenId(id === openId ? null : id);
    setPicked(new Set());
    setPayOver({});
  };
  const toggle = (ids, on) => {
    const n = new Set(picked);
    for (const id of ids) (on ? n.add(id) : n.delete(id));
    setPicked(n);
  };
  const add = () => {
    const lines = warrantyLines({
      from: open.order,
      lineIds: [...picked],
      parts: shop.parts,
      mkId: uid,
      techId: order ? order.topTechId || order.techId || null : null,
      reason,
      cause,
      pay: Object.fromEntries(chosen.map((l) => [l.id, pctFor(l)])),
      returnParts: hasPart && returning,
      jobs: shop.jobs,
    });
    onAdd(lines, { reason: reason.trim(), miles: toNum(miles), from: open.order, pays });
  };
  const car = (o) => {
    const v = shop.vehicles[o.vehicleId];
    return v ? [v.year, v.make, v.model].filter(Boolean).join(" ") : "";
  };
  const summary = (p) => [...new Set(p.lines.map((l) => l.job || l.description).filter(Boolean))].slice(0, 4).join(", ");
  const lineTag = (c, t) => (c.lifetime ? "Lifetime" : c.none ? "No warranty" : c.state === "in" ? `Covered · ${termsText(t)}` : c.state === "out" ? `Past · ${termsText(t)}` : `Check miles · ${termsText(t)}`);

  return (
    <Modal title="Warranty job" onClose={onClose} size="xwide">
      <p className="legalNote" style={{ marginTop: 0 }}>
        For work that has to be redone: pick the invoice it was done on and tick what you are redoing. It goes on the ticket tied to that invoice, free or at the share you choose. Your
        standard warranty is <b>{termsText(shopTerms)}</b> (Settings → Company info); a canned job can carry its own.
      </p>
      <div className="fldRow">
        <Field label="What the customer reports">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Shakes when braking" />
        </Field>
        <Field label="Why it's being redone">
          <select value={cause} onChange={(e) => setCause(e.target.value)}>
            {CAUSES.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Mileage today">
          <Num value={miles} onChange={setMiles} placeholder="To check the miles" />
        </Field>
      </div>
      <Field label="What the customer pays">
        <select
          value={plan}
          onChange={(e) => {
            setPlan(e.target.value);
            setPayOver({});
          }}
        >
          {CHARGE_PLANS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </Field>

      {!past.length && (
        <p className="muted" style={{ margin: "14px 0" }}>
          {src.vehicleId || src.customerId
            ? "There are no earlier invoices for this car here, so there is nothing to bring over. Add the work as normal lines and set the price to 0."
            : "Pick the customer or the car on the ticket first, so its earlier invoices can be found."}
        </p>
      )}
      <div className="warrList">
        {past.slice(0, SHOW).map((p) => {
          const [label, cls] = BADGE[invState(p)];
          const isOpen = p.order.id === openId;
          let prevJob = null;
          return (
            <div key={p.order.id} className={`warrInv ${isOpen ? "on" : ""}`}>
              <button className="warrHead" onClick={() => show(p.order.id)}>
                <b>Invoice #{p.order.number}</b>
                <span>{fmtDate(p.at)}</span>
                {p.miles > 0 && <span>{p.miles.toLocaleString()} mi</span>}
                {!src.vehicleId && car(p.order) && <span>{car(p.order)}</span>}
                <span className="muted grow">{summary(p)}</span>
                <span className={`st ${cls}`}>{label}</span>
              </button>
              {isOpen && (
                <div className="warrBody">
                  <table className="dk">
                    <tbody>
                      {p.lines.map((l) => {
                        const head = l.job && l.job !== prevJob;
                        prevJob = l.job || null;
                        const jobIds = head ? p.lines.filter((x) => x.job === l.job).map((x) => x.id) : [];
                        const allOn = jobIds.length > 0 && jobIds.every((id) => picked.has(id));
                        const again = redone.get(`${p.order.id}|${l.id}`);
                        const c = lineCov(p, l);
                        const on = picked.has(l.id);
                        return (
                          <Fragment key={l.id}>
                            {head && (
                              <tr className="warrJob">
                                <td colSpan={5}>
                                  <label>
                                    <input type="checkbox" checked={allOn} onChange={() => toggle(jobIds, !allOn)} /> <b>{l.job}</b> <span className="muted">(everything in this job)</span>
                                  </label>
                                </td>
                              </tr>
                            )}
                            <tr>
                              <td style={{ width: 34 }}>
                                <input type="checkbox" checked={on} onChange={() => toggle([l.id], !on)} aria-label={`Redo ${l.description}`} />
                              </td>
                              <td>
                                {l.description || (l.kind === "labor" ? "Labor" : "Part")}
                                {l.kind === "part" && l.number ? <span className="muted"> · #{l.number}</span> : null}
                                <span className="sub" style={{ color: c.state === "out" ? "#b42318" : c.state === "in" ? "#15803d" : "#b45309" }} title={coverageText(c, lineTerms(l))}>
                                  {lineTag(c, lineTerms(l))}
                                </span>
                                {again && (
                                  <span className="sub" style={{ color: "#b45309" }}>
                                    Already redone on #{again.number}
                                  </span>
                                )}
                              </td>
                              <td className="r muted">{l.kind === "labor" ? laborQtyText(l) : `${l.qty} × ${l.kind === "part" ? "part" : "sublet"}`}</td>
                              <td className="r">
                                <Money v={paidFor(l)} />
                              </td>
                              <td style={{ width: 132 }}>
                                {on && (
                                  <select value={pctFor(l)} onChange={(e) => setPayOver({ ...payOver, [l.id]: Number(e.target.value) })} aria-label={`What the customer pays for ${l.description}`}>
                                    {PAY.map(([v, text]) => (
                                      <option key={v} value={v}>
                                        {text}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </td>
                            </tr>
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="legalNote" style={{ margin: "8px 0 0" }}>
                    {(() => {
                      const d = coverage({ at: p.at, miles: p.miles, now, currentMiles: toNum(miles), terms: shopTerms });
                      return `Done ${d.days < 60 ? `${d.days} days` : `${Math.round(d.days / 30.44)} months`} ago${d.driven != null ? `, ${d.driven.toLocaleString()} miles driven since` : ". Enter today's mileage and the mileage on that invoice to check the miles"}. `;
                    })()}
                    A line past its warranty starts at full price; set it to Free to do it as goodwill.
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {past.length > SHOW && <p className="muted">Showing the {SHOW} most recent invoices.</p>}

      {hasPart && (
        <label className="fld inline" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={returning} onChange={(e) => setSendBack(e.target.checked)} />
          <span>The old part goes back to the supplier for credit (it is added to the list on the Vendors page)</span>
        </label>
      )}
      <div className="rowBtns" style={{ alignItems: "center", marginTop: 14 }}>
        <button className="btn primary" disabled={!chosen.length} onClick={add}>
          {order ? "Add to this ticket" : "Start a warranty ticket"}
        </button>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        {chosen.length > 0 ? (
          <span className="muted">
            {chosen.length} line{chosen.length === 1 ? "" : "s"} from invoice #{open.order.number}, charged {fmtMoney(first)} the first time. The warranty covers {fmtMoney(round2(first - pays))};
            the customer pays <b>{fmtMoney(pays)}</b>
            {pays > 0 ? " plus any tax" : ""}.
          </span>
        ) : (
          past.length > 0 && <span className="muted">{open ? "Tick what is being redone." : "Open the invoice the work was done on."}</span>
        )}
      </div>
    </Modal>
  );
}
