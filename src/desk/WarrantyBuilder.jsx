import { Fragment, useMemo, useState } from "react";
import { Modal, Field, Num, Money, fmtDate, toNum } from "./ui.jsx";
import { uid } from "../lib/ids.js";
import { fmtMoney, laborQtyText } from "../lib/invoice.js";
import { workWarrantyTerms, termsText, pastWork, redoneLines, coverage, coverageText, warrantyLines, paidFor, CAUSES } from "../lib/workWarranty.js";

/* Warranty job builder: the customer is back because work the shop did
   didn't hold (brakes that shake, a part that failed). Pick the earlier
   invoice and tick what is being redone; it goes on the ticket at no
   charge, tied to that invoice, so the customer's copy says it was
   covered and the report shows what comebacks cost.

   `order` is the ticket the work goes on. Opened from a posted invoice
   instead, `from` is that invoice and the caller starts a new ticket with
   what comes back. */
const BADGE = { in: ["In warranty", "ready"], out: ["Past warranty", "due"], check: ["Check the miles", "soon"] };
const SHOW = 60;

export function WarrantyBuilder({ shop, cfg, order, from, onAdd, onClose }) {
  const terms = workWarrantyTerms(cfg);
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
  const now = Date.now();
  const cov = (p) => coverage({ at: p.at, miles: p.miles, now, currentMiles: toNum(miles), terms });
  const open = past.find((p) => p.order.id === openId) || null;
  const openCov = open ? cov(open) : null;
  const chosen = open ? open.lines.filter((l) => picked.has(l.id)) : [];
  const value = chosen.reduce((a, l) => a + paidFor(l), 0);

  const show = (id) => {
    setOpenId(id === openId ? null : id);
    setPicked(new Set());
  };
  const toggle = (ids, on) => {
    const n = new Set(picked);
    for (const id of ids) (on ? n.add(id) : n.delete(id));
    setPicked(n);
  };
  const add = () => {
    const lines = warrantyLines({ from: open.order, lineIds: [...picked], parts: shop.parts, mkId: uid, techId: order ? order.topTechId || order.techId || null : null, reason, cause });
    onAdd(lines, { reason: reason.trim(), miles: toNum(miles), from: open.order });
  };
  const car = (o) => {
    const v = shop.vehicles[o.vehicleId];
    return v ? [v.year, v.make, v.model].filter(Boolean).join(" ") : "";
  };
  const summary = (p) => [...new Set(p.lines.map((l) => l.job || l.description).filter(Boolean))].slice(0, 4).join(", ");

  return (
    <Modal title="Warranty job" onClose={onClose} size="xwide">
      <p className="legalNote" style={{ marginTop: 0 }}>
        For work that has to be redone free: pick the invoice it was done on and tick what you are redoing. It goes on the ticket at no charge, tied to that invoice. Your warranty is{" "}
        <b>{termsText(terms)}</b> (change it in Settings → Company info).
      </p>
      <div className="fldRow">
        <Field label="What the customer reports">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Shakes when braking" />
        </Field>
        <Field label="Why it's free">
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

      {!past.length && (
        <p className="muted" style={{ margin: "14px 0" }}>
          {src.vehicleId || src.customerId
            ? "There are no earlier invoices for this car here, so there is nothing to bring over. Add the work as normal lines and set the price to 0."
            : "Pick the customer or the car on the ticket first, so its earlier invoices can be found."}
        </p>
      )}
      <div className="warrList">
        {past.slice(0, SHOW).map((p) => {
          const c = cov(p);
          const [label, cls] = BADGE[c.state];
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
                  <p className="legalNote" style={{ margin: "0 0 8px", color: c.state === "out" ? "#b42318" : undefined }}>
                    {coverageText(c, terms)}
                    {c.state === "out" && " You can still do it free: choose Goodwill above so the report shows it wasn't owed."}
                  </p>
                  <table className="dk">
                    <tbody>
                      {p.lines.map((l) => {
                        const head = l.job && l.job !== prevJob;
                        prevJob = l.job || null;
                        const jobIds = head ? p.lines.filter((x) => x.job === l.job).map((x) => x.id) : [];
                        const allOn = jobIds.length > 0 && jobIds.every((id) => picked.has(id));
                        const again = redone.get(`${p.order.id}|${l.id}`);
                        return (
                          <Fragment key={l.id}>
                            {head && (
                              <tr className="warrJob">
                                <td colSpan={4}>
                                  <label>
                                    <input type="checkbox" checked={allOn} onChange={() => toggle(jobIds, !allOn)} /> <b>{l.job}</b> <span className="muted">(everything in this job)</span>
                                  </label>
                                </td>
                              </tr>
                            )}
                            <tr>
                              <td style={{ width: 34 }}>
                                <input type="checkbox" checked={picked.has(l.id)} onChange={() => toggle([l.id], !picked.has(l.id))} aria-label={`Redo ${l.description}`} />
                              </td>
                              <td>
                                {l.description || (l.kind === "labor" ? "Labor" : "Part")}
                                {l.kind === "part" && l.number ? <span className="muted"> · #{l.number}</span> : null}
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
                            </tr>
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {past.length > SHOW && <p className="muted">Showing the {SHOW} most recent invoices.</p>}

      <div className="rowBtns" style={{ alignItems: "center", marginTop: 14 }}>
        <button className="btn primary" disabled={!chosen.length} onClick={add}>
          {order ? "Add to this ticket at no charge" : "Start a warranty ticket"}
        </button>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        {chosen.length > 0 ? (
          <span className="muted">
            {chosen.length} line{chosen.length === 1 ? "" : "s"} from invoice #{open.order.number}, charged {fmtMoney(value)} the first time. The customer pays $0.00
            {openCov && openCov.state === "out" ? " (past warranty)" : ""}.
          </span>
        ) : (
          past.length > 0 && <span className="muted">{open ? "Tick what is being redone." : "Open the invoice the work was done on."}</span>
        )}
      </div>
    </Modal>
  );
}
