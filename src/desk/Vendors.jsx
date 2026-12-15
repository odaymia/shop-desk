import { useMemo, useState } from "react";
import { Modal, Field, Text, Money, fmtPhone, fmtDate } from "./ui.jsx";
import { activeList, customerName, vehicleName } from "./useShop.js";
import { partReturns, returnTotals, isOpenReturn, RETURN_STATUS } from "../lib/partReturns.js";
import { usePartReturns, savePartReturn } from "./partReturns.js";

const blank = () => ({ name: "", phone: "", email: "", account: "", website: "", notes: "", active: true });

/* Failed parts owed back to a supplier: the old part from a warranty job
   has to go back, and the credit has to actually arrive. The list comes
   from the warranty tickets; only where each part stands is saved here. */
function PartReturns({ shop, nav }) {
  const records = usePartReturns();
  const [all, setAll] = useState(false);
  const rows = useMemo(() => partReturns({ orders: shop.orders, parts: shop.parts, records }), [shop.orders, shop.parts, records]);
  const t = returnTotals(rows);
  const shown = all ? rows : rows.filter(isOpenReturn);
  const vendors = activeList(shop.vendors).sort((a, b) => a.name.localeCompare(b.name));
  if (!rows.length) return null;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="cardHead">
        <h3>Warranty parts to send back for credit</h3>
        <div className="grow" />
        <label className="fld inline" style={{ margin: 0 }}>
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          <span>Show finished ones too</span>
        </label>
      </div>
      <p className="legalNote" style={{ margin: "0 16px 10px" }}>
        {t.open
          ? `${t.toSend} to send back, ${t.waiting} waiting on a credit. Those parts cost you about `
          : "Nothing waiting. "}
        {t.open ? <Money v={t.owed} /> : null}
        {t.open ? ". " : ""}
        Credits received so far: <Money v={t.credited} />
        {t.denied ? ` · ${t.denied} claim${t.denied === 1 ? "" : "s"} denied` : ""}.
      </p>
      <table className="dk">
        <thead>
          <tr>
            <th>Part</th>
            <th>Warranty ticket</th>
            <th>Supplier</th>
            <th>Where it stands</th>
            <th>RMA or credit memo #</th>
            <th className="r">Credit received</th>
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && (
            <tr>
              <td colSpan={6} className="emptyNote">
                Every part has been dealt with.
              </td>
            </tr>
          )}
          {shown.map((r) => (
            <tr key={r.id}>
              <td style={{ minWidth: 190 }}>
                <strong>{r.description}</strong>
                <span className="sub">
                  {r.partNumber ? `#${r.partNumber} · ` : ""}
                  {r.qty} × · cost <Money v={r.cost} />
                </span>
              </td>
              <td>
                <button className="btn tiny ghost" onClick={() => nav.openOrder(r.orderId)}>
                  #{r.number}
                </button>
                <span className="sub">
                  {fmtDate(r.at)}
                  {r.posted ? "" : " · not posted yet"} · first sold on #{r.fromNumber}
                </span>
                <span className="sub">{[customerName(shop.customers[r.customerId]), vehicleName(shop.vehicles[r.vehicleId])].filter(Boolean).join(" · ")}</span>
              </td>
              <td>
                <select value={r.vendorId} onChange={(e) => savePartReturn(r, { vendorId: e.target.value })} aria-label={`Supplier for ${r.description}`}>
                  <option value="">Pick the supplier</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <select value={r.status} onChange={(e) => savePartReturn(r, { status: e.target.value })} aria-label={`Where ${r.description} stands`}>
                  {RETURN_STATUS.map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input key={`ref${r.updatedAt}`} defaultValue={r.ref} onBlur={(e) => e.target.value.trim() !== r.ref && savePartReturn(r, { ref: e.target.value })} placeholder="Optional" aria-label={`Reference for ${r.description}`} />
              </td>
              <td className="r">
                <input
                  key={`cr${r.updatedAt}`}
                  className="r"
                  style={{ width: 96 }}
                  inputMode="decimal"
                  defaultValue={r.credit === "" ? "" : Number(r.credit).toFixed(2)}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v === (r.credit === "" ? "" : Number(r.credit).toFixed(2))) return;
                    /* typing the credit that came in settles the claim */
                    savePartReturn(r, v === "" ? { credit: "" } : { credit: v, status: r.status === "todo" || r.status === "sent" ? "credited" : r.status });
                  }}
                  placeholder="0.00"
                  aria-label={`Credit received for ${r.description}`}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Vendors({ shop, flash, nav }) {
  const [edit, setEdit] = useState(null);
  const rows = activeList(shop.vendors).sort((a, b) => a.name.localeCompare(b.name));
  const partCount = (id) => activeList(shop.parts).filter((p) => p.vendorId === id).length;
  return (
    <>
      <header className="deskHead">
        <h1>Vendors</h1>
        <div className="grow" />
        <button className="btn primary" onClick={() => setEdit(blank())}>
          Add vendor
        </button>
      </header>
      <div className="deskBody">
        <PartReturns shop={shop} nav={nav} />
        <div className="tableCard">
          <table className="dk">
            <thead>
              <tr>
                <th>Vendor</th>
                <th>Phone</th>
                <th>Account #</th>
                <th>Email</th>
                <th className="r">Parts</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="emptyNote">
                    No vendors yet. Add the parts stores you buy from: O'Reilly, WorldPac, your tire distributor.
                  </td>
                </tr>
              )}
              {rows.map((v) => (
                <tr key={v.id} className="row" onClick={() => setEdit({ ...blank(), ...v })}>
                  <td>
                    <strong>{v.name}</strong>
                    {v.notes ? <span className="sub">{v.notes}</span> : null}
                  </td>
                  <td className="num">{fmtPhone(v.phone)}</td>
                  <td className="num muted">{v.account}</td>
                  <td className="muted">{v.email}</td>
                  <td className="r num">{partCount(v.id)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {edit && (
        <Modal title={edit.id ? "Edit vendor" : "Add vendor"} onClose={() => setEdit(null)}>
          <Field label="Name">
            <Text value={edit.name} onChange={(v) => setEdit({ ...edit, name: v })} autoFocus />
          </Field>
          <div className="fldRow">
            <Field label="Phone">
              <Text value={edit.phone} onChange={(v) => setEdit({ ...edit, phone: v })} inputMode="tel" />
            </Field>
            <Field label="Account #">
              <Text value={edit.account} onChange={(v) => setEdit({ ...edit, account: v })} />
            </Field>
          </div>
          <Field label="Email">
            <Text value={edit.email} onChange={(v) => setEdit({ ...edit, email: v })} type="email" />
          </Field>
          <Field label="Notes (delivery times, rep name)">
            <textarea className="ta" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
          </Field>
          {edit.id && (
            <label className="fld inline">
              <input type="checkbox" checked={edit.active === false} onChange={(e) => setEdit({ ...edit, active: !e.target.checked })} />
              <span>No longer use this vendor</span>
            </label>
          )}
          <button
            className="btn primary lg full"
            onClick={async () => {
              if (!edit.name.trim()) return flash("Vendor needs a name", "out");
              await shop.saveVendor({ ...edit, name: edit.name.trim() });
              setEdit(null);
              flash("Vendor saved");
            }}
          >
            Save vendor
          </button>
        </Modal>
      )}
    </>
  );
}
