import { useState } from "react";
import { menuCategories } from "../lib/services.js";
import { Modal, Field, Text, Money, toNum, ConfirmModal } from "./ui.jsx";
import { PartPicker } from "./pickers.jsx";

import { jobLines, orderTotals, PART_CONDITIONS } from "../lib/invoice.js";
import { COMM_ROLES, commToForm, commFromForm } from "../lib/commission.js";
import { WARRANTY_MODES, cleanJobWarranty } from "../lib/workWarranty.js";
import { uid } from "../lib/ids.js";

/* Canned jobs: a bundle of parts and labor that drops onto a ticket in one
   tap. "Full synthetic oil change" = 5 qt oil + filter + 0.4 hr labor. */

const blank = () => ({ name: "", category: "", unit: "", lines: [], active: true });
const blankLine = (kind) =>
  kind === "labor"
    ? { kind, description: "", details: "", hours: 0.5, rate: null }
    : kind === "fee"
    ? { kind, description: "", qty: 1, price: "" }
    : { kind, description: "", number: "", partId: null, qty: 1, price: null, cost: null, condition: "new" };
const lineText = (l, parts, unit) =>
  l.kind === "labor"
    ? unit && l.perUnit
      ? `${l.description || "labor"} $${Number(l.rate || 0).toFixed(2)}/${unit}`
      : `${l.hours} hr ${l.description || "labor"}`
    : `${l.qty}× ${l.description || l.number || (parts && parts[l.partId] && parts[l.partId].description) || l.kind}${
        l.kind === "fee" ? ` $${Number(l.price || 0).toFixed(2)}` : ""
      }`;

export function Jobs({ shop, cfg, flash }) {
  const [edit, setEdit] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [showRetired, setShowRetired] = useState(false);
  /* deleted jobs are gone for good; retired ones can come back */
  const rows = Object.values(shop.jobs)
    .filter((j) => !j.deleted && (showRetired ? j.active === false : j.active !== false))
    .sort((a, b) => (a.category || "").localeCompare(b.category || "") || a.name.localeCompare(b.name));
  const retiredCount = Object.values(shop.jobs).filter((j) => !j.deleted && j.active === false).length;
  const priceOf = (job) => orderTotals({ lines: jobLines(job, cfg, shop.parts, uid), noSupplies: true }, cfg).subtotal;

  return (
    <>
      <header className="deskHead">
        <h1>Canned jobs</h1>
        <div className="seg">
          <button className={!showRetired ? "on" : ""} onClick={() => setShowRetired(false)}>
            In use
          </button>
          <button className={showRetired ? "on" : ""} onClick={() => setShowRetired(true)}>
            Retired{retiredCount ? ` (${retiredCount})` : ""}
          </button>
        </div>
        <div className="grow" />
        <button className="btn primary" onClick={() => setEdit(blank())}>
          Add job
        </button>
      </header>
      <div className="deskBody">
        <div className="tableCard">
          <table className="dk">
            <thead>
              <tr>
                <th>Job</th>
                <th>Category</th>
                <th>What's in it</th>
                <th className="r">Price today</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="emptyNote">
                    {showRetired ? "No retired jobs." : "No canned jobs yet. Build one for each service you sell every day so a ticket is two taps, not ten."}
                  </td>
                </tr>
              )}
              {rows.map((j) => (
                <tr key={j.id} className="row" onClick={() => setEdit({ ...blank(), ...j })}>
                  <td>
                    <strong>{j.name}</strong>
                  </td>
                  <td className="muted">{j.category}</td>
                  <td className="muted">
                    {j.unit ? `Per ${j.unit}: ` : ""}
                    {j.lines.map((l) => lineText(l, shop.parts, j.unit)).join(", ")}
                  </td>
                  <td className="r num">
                    <Money v={priceOf(j)} />
                    {j.unit ? <span className="sub">per {j.unit}</span> : null}
                  </td>
                  <td className="r">
                    <span className="rowActs">
                      {showRetired && (
                        <button
                          className="btn tiny"
                          onClick={async (e) => {
                            e.stopPropagation();
                            await shop.saveJob({ ...j, active: true });
                            flash(`${j.name} is back in use`);
                          }}
                        >
                          Bring back
                        </button>
                      )}
                      <button
                        className="btn tiny danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          setToDelete(j);
                        }}
                      >
                        Delete
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="legalNote">
          A job line with no price uses the inventory part's current price, or the shop labor rate, at the moment it's added
          to a ticket. Set a price on the line to lock it.
        </p>
        <p className="legalNote">
          California Bureau of Automotive Repair rules (16 CCR 3353 and 3356): every service and every part is listed and
          priced on its own, in plain language; each part says whether it's new, used, rebuilt, or reconditioned; and a
          generic "shop supplies" or "miscellaneous parts" charge is not allowed. A canned job here is a bundle of separate
          lines, so it already prints itemized. The one thing to keep doing: describe each line, and mark any part that
          isn't new.
        </p>
      </div>
      {toDelete && (
        <ConfirmModal
          title={`Delete ${toDelete.name}?`}
          onClose={() => setToDelete(null)}
          onConfirm={async () => {
            await shop.saveJob({ ...toDelete, active: false, deleted: true });
            setToDelete(null);
            flash(`${toDelete.name} deleted`, "out");
          }}
        >
          <p style={{ marginTop: 0 }}>Are you sure you want to delete this? This cannot be reversed.</p>
          <p>Tickets that already used this job keep their lines. To hide it but keep the option to bring it back, retire it instead.</p>
        </ConfirmModal>
      )}
      {edit && (
        <JobForm
          job={edit}
          shop={shop}
          cfg={cfg}
          onClose={() => setEdit(null)}
          onSave={async (j) => {
            await shop.saveJob(j);
            setEdit(null);
            flash("Job saved");
          }}
        />
      )}
    </>
  );
}

function JobForm({ job, shop, cfg, onClose, onSave }) {
  const [d, setD] = useState(() => ({ ...job, commission: commToForm(job.commission, cfg.commission && cfg.commission.split) }));
  const [pickFor, setPickFor] = useState(null); // line index
  const setComm = (role, patch) => setD((x) => ({ ...x, commission: { ...x.commission, [role]: { ...x.commission[role], ...patch } } }));
  const [err, setErr] = useState("");
  const setLine = (i, patch) => setD((x) => ({ ...x, lines: x.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));
  const add = (kind) => setD((x) => ({ ...x, lines: [...x.lines, blankLine(kind)] }));
  const remove = (i) => setD((x) => ({ ...x, lines: x.lines.filter((_, k) => k !== i) }));
  /* text as typed; "1." must survive the keystroke, so numbers are made on save */
  const numOrNull = (v) => (v === "" || v == null ? null : toNum(v));
  const clean = (v) => String(v).replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");

  return (
    <>
      <Modal title={d.id ? "Edit job" : "New canned job"} onClose={onClose} size="xwide">
        <div className="fldRow">
          <Field label="Job name (what the customer sees)">
            <Text value={d.name} onChange={(v) => setD({ ...d, name: v })} autoFocus placeholder="Full synthetic oil change" />
          </Field>
          <Field label="Category">
            <Text value={d.category} onChange={(v) => setD({ ...d, category: v })} placeholder="Brakes, Tires, Air filters…" list="jobCategories" />
            <datalist id="jobCategories">
              {menuCategories(cfg.serviceMenu).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label="Priced per (leave blank for a fixed job)">
            <Text value={d.unit || ""} onChange={(v) => setD({ ...d, unit: v.trim().toLowerCase() })} placeholder="tire, wheel, quart" />
          </Field>
          <Field label="Set price (tax follows the parts)">
            <Text
              value={d.packagePrice == null ? "" : d.packagePrice}
              onChange={(v) => setD({ ...d, packagePrice: clean(v) })}
              inputMode="decimal"
              placeholder="blank = itemized"
            />
          </Field>
        </div>
        <div className="subhead" style={{ marginTop: 4 }}>Commission for this job</div>
        <div className="commGrid">
          {COMM_ROLES.map(([role, label]) => (
            <div key={role} className="commRow">
              <span>{label}</span>
              <input
                inputMode="decimal"
                value={d.commission[role].value == null ? "" : d.commission[role].value}
                onChange={(e) => setComm(role, { value: clean(e.target.value) })}
                placeholder="0"
              />
              <select value={d.commission[role].mode} onChange={(e) => setComm(role, { mode: e.target.value })} title={d.commission[role].mode === "pct" ? "Percent of this job's price" : "Fixed dollar amount"}>
                <option value="amt">$</option>
                <option value="pct">% of job</option>
              </select>
            </div>
          ))}
        </div>
        <p className="legalNote" style={{ marginTop: 4 }}>
          What each position earns when this job sells — a fixed dollar amount, or a percent of this job's price on the
          ticket. Leave a position blank for nothing. This replaces the old single split for this job.
        </p>
        {d.unit && (
          <p className="noteBox">
            When this job goes on a ticket you'll be asked how many {d.unit}s. Lines with “× count” checked multiply by
            that number; the rest are added once.
          </p>
        )}
        {toNum(d.packagePrice) > 0 && (
          <p className="noteBox">
            This job sells for a <strong>set price of ${toNum(d.packagePrice).toFixed(2)}</strong>, priced like an oil
            change: list the parts used and link each to inventory so its retail price is the tax base. The labor is
            figured automatically as the set price minus the parts, and isn't taxed. Leave the part prices and labor
            rate below blank — they're computed. (Set price is for fixed jobs; clear the “Priced per” field.)
          </p>
        )}
        <div className="subhead">Warranty on this job</div>
        <div className="fldRow">
          {[
            ["parts", "Parts"],
            ["labor", "Labor"],
          ].map(([side, label]) => {
            const w = (d.warranty && d.warranty[side]) || { mode: "shop" };
            const setW = (patch) => setD((x) => ({ ...x, warranty: { ...(x.warranty || {}), [side]: { ...w, ...patch } } }));
            return (
              <Field key={side} label={`Warranty on the ${label.toLowerCase()}`}>
                <select value={w.mode || "shop"} onChange={(e) => setW({ mode: e.target.value })}>
                  {WARRANTY_MODES.map(([k, text]) => (
                    <option key={k} value={k}>
                      {text}
                    </option>
                  ))}
                </select>
                {w.mode === "custom" && (
                  <div style={{ display: "flex", gap: 6, marginTop: 6, alignItems: "center" }}>
                    <input inputMode="numeric" value={w.months == null ? "" : w.months} onChange={(e) => setW({ months: clean(e.target.value) })} placeholder="Months" aria-label={`${label} warranty months`} />
                    <span className="muted">or</span>
                    <input inputMode="numeric" value={w.miles == null ? "" : w.miles} onChange={(e) => setW({ miles: clean(e.target.value) })} placeholder="Miles" aria-label={`${label} warranty miles`} />
                  </div>
                )}
              </Field>
            );
          })}
        </div>
        <p className="legalNote" style={{ marginTop: 0 }}>
          For a job you stand behind longer, or differently, than your standard warranty: lifetime pads with the standard on labor, 24 months on a clutch. It prints under the job's lines on
          the invoice, and the Warranty job button goes by it when the customer comes back. It applies to tickets written from now on.
        </p>
        <div className="subhead">Lines</div>
        <div className="miniLines">
          {d.lines.map((l, i) => (
            <div className={`miniLine ${d.unit ? "unit" : ""}`} key={i}>
              <select value={l.kind} onChange={(e) => setLine(i, blankLine(e.target.value))}>
                <option value="part">Part</option>
                <option value="labor">Labor</option>
                <option value="fee">Fee</option>
              </select>
              {l.kind === "part" ? (
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    style={{ flex: 1 }}
                    value={l.description}
                    onChange={(e) => setLine(i, { description: e.target.value })}
                    placeholder={l.partId ? shop.parts[l.partId]?.description : "Description, or pick from inventory →"}
                  />
                  <button className="btn tiny" onClick={() => setPickFor(i)}>
                    {l.partId ? shop.parts[l.partId]?.number || "Inventory" : "Inventory"}
                  </button>
                  <select value={l.condition || "new"} onChange={(e) => setLine(i, { condition: e.target.value })} title="Part condition (required on California invoices)" style={{ width: 120 }}>
                    {PART_CONDITIONS.map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : l.kind === "labor" ? (
                <div className="laborCell">
                  <input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Replace front brake pads" />
                  <input
                    value={l.details || ""}
                    onChange={(e) => setLine(i, { details: e.target.value })}
                    placeholder="Details that print under it: what's included, warranty, notes"
                  />
                </div>
              ) : (
                <input
                  value={l.description}
                  onChange={(e) => setLine(i, { description: e.target.value })}
                  placeholder="CA tire recycling fee"
                />
              )}
              {l.kind === "labor" ? (
                <input inputMode="decimal" value={l.hours} onChange={(e) => setLine(i, { hours: clean(e.target.value) })} title={d.unit && l.perUnit ? `Per ${d.unit}` : "Hours"} />
              ) : (
                <input inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: clean(e.target.value) })} title="Quantity" />
              )}
              {l.kind === "fee" ? (
                <input inputMode="decimal" value={l.price == null ? "" : l.price} onChange={(e) => setLine(i, { price: clean(e.target.value) })} placeholder="1.75" title="Fee amount" />
              ) : l.kind === "part" ? (
                <input
                  inputMode="decimal"
                  value={l.price == null ? "" : l.price}
                  onChange={(e) => setLine(i, { price: e.target.value === "" ? null : clean(e.target.value) })}
                  placeholder={l.partId ? `$${toNum(shop.parts[l.partId]?.price).toFixed(2)}` : "price"}
                  title="Price each — blank uses inventory price"
                />
              ) : (
                <input
                  inputMode="decimal"
                  value={l.rate == null ? "" : l.rate}
                  onChange={(e) => setLine(i, { rate: e.target.value === "" ? null : clean(e.target.value) })}
                  placeholder={d.unit && l.perUnit ? `$ per ${d.unit}` : `$${toNum(cfg.laborRate)}/hr`}
                  title={d.unit && l.perUnit ? `Flat amount per ${d.unit}` : "Rate — blank uses the shop rate"}
                />
              )}
              {d.unit && (
                <label className="perUnit" title={`Multiply by the number of ${d.unit}s`}>
                  <input type="checkbox" checked={!!l.perUnit} onChange={(e) => setLine(i, { perUnit: e.target.checked })} />
                  <span>× count</span>
                </label>
              )}
              <button className="lineX" onClick={() => remove(i)} aria-label="Remove">
                ✕
              </button>
            </div>
          ))}
        </div>
        <div className="addBar">
          <button className="btn tiny" onClick={() => add("part")}>
            + Part
          </button>
          <button className="btn tiny" onClick={() => add("labor")}>
            + Labor
          </button>
          <button className="btn tiny" onClick={() => add("fee")}>
            + Fee
          </button>
        </div>
        <label className="fld inline" style={{ marginTop: 16 }}>
          <input type="checkbox" checked={!!d.portal} onChange={(e) => setD({ ...d, portal: e.target.checked })} />
          <span>Show this job and its price on the customer portal</span>
        </label>
        {d.id && (
          <label className="fld inline">
            <input type="checkbox" checked={d.active === false} onChange={(e) => setD({ ...d, active: !e.target.checked })} />
            <span>Retire this job</span>
          </label>
        )}
        {err && <p className="fldErr">{err}</p>}
        <button
          className="btn primary lg full"
          onClick={() => {
            if (!d.name.trim()) return setErr("The job needs a name.");
            if (!d.lines.length) return setErr("Add at least one line.");
            const blank = d.lines.find((l) => !(l.description || "").trim() && !(l.kind === "part" && l.partId));
            if (blank) return setErr("Every line needs a description the customer can understand. California requires each service and each part to be described on the invoice.");
            const lines = d.lines.map((l) =>
              l.kind === "labor"
                ? { ...l, hours: toNum(l.hours) || 1, rate: numOrNull(l.rate) }
                : l.kind === "fee"
                ? { ...l, qty: toNum(l.qty) || 1, price: toNum(l.price) }
                : { ...l, qty: toNum(l.qty) || 1, price: numOrNull(l.price), cost: numOrNull(l.cost) }
            );
            onSave({ ...d, name: d.name.trim(), commission: commFromForm(d.commission), packagePrice: numOrNull(d.packagePrice), warranty: cleanJobWarranty(d.warranty), lines });
          }}
        >
          Save job
        </button>
      </Modal>
      {pickFor != null && (
        <PartPicker
          shop={shop}
          onClose={() => setPickFor(null)}
          onPick={(p) => {
            setLine(pickFor, { partId: p.id, number: p.number, description: p.description });
            setPickFor(null);
          }}
        />
      )}
    </>
  );
}
