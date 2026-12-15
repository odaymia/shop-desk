import { useEffect, useState } from "react";
import "./plan.css";
import { uid } from "../lib/ids.js";
import { cleanRule, ruleProblem, everyText, scopeText, limitText, planChanges, signPlan, VIA } from "../lib/fleetPlan.js";

/* The fleet service plan: which maintenance the account's vehicles get,
   how often, on which vehicles, and the most it may cost without a call.
   Saving it is an approval, so every save takes a name. Used by the fleet
   manager on the portal and by the shop when a plan is given by phone.

   plan      the saved plan (cleanPlan shape)
   menu      the services the shop offers for a plan
   vehicles  [{ id, name, plate }]
   signer    { email, via } and, at the shop, askVia: true to pick how the
             approval was given and who took it down
   onSave    async (signedPlan) => void; throws to show an error */
const fmtWhen = (ts) => (ts ? new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;

export function PlanEditor({ plan, menu, vehicles, shopName, signer, onSave, readOnly }) {
  const [rules, setRules] = useState(plan.rules);
  const [draft, setDraft] = useState(null); // the rule being added or changed
  const [name, setName] = useState("");
  const [via, setVia] = useState(signer.askVia ? "phone" : signer.via || "portal");
  const [takenBy, setTakenBy] = useState(signer.recordedBy || "");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  /* a newer copy arrived (saved elsewhere) and nothing is being edited here */
  const stamp = plan.signedBy ? plan.signedBy.at : 0;
  useEffect(() => {
    setRules(plan.rules);
    setDraft(null);
  }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  const carName = (id) => {
    const v = vehicles.find((x) => x.id === id);
    return v ? v.name + (v.plate ? ` (${v.plate})` : "") : "";
  };
  const changes = planChanges(plan, { rules }, carName);
  const dirty = changes.length > 0;
  const svc = (id) => menu.find((s) => s.id === id);
  const shop = shopName || "the shop";

  const startAdd = () => setDraft({ id: "", serviceId: "", name: "", miles: "", months: "", vehicleIds: null, maxPrice: "", on: true });
  const pickService = (id) => {
    const s = svc(id);
    setDraft((d) => ({ ...d, serviceId: id, name: s ? s.name : "", miles: s && s.miles ? String(s.miles) : "", months: s && s.months ? String(s.months) : "", maxPrice: s && s.price ? String(s.price) : d.maxPrice }));
  };
  const keepDraft = () => {
    const r = cleanRule({ ...draft, id: draft.id || uid() });
    const problem = ruleProblem(r) || (draft.vehicleIds && !draft.vehicleIds.length ? "Tick at least one vehicle, or choose all vehicles." : "");
    if (problem) return setErr(problem);
    setErr("");
    setRules((list) => (list.some((x) => x.id === r.id) ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r]));
    setDraft(null);
    setSaved(false);
  };
  const save = async () => {
    setErr("");
    if (!name.trim()) return setErr(signer.askVia ? "Type the name of the person who approved this." : "Type your name to approve the plan.");
    if (!agree) return setErr("Tick the box to approve the plan.");
    setBusy(true);
    try {
      const signed = signPlan({ rules }, { name, email: signer.askVia ? "" : signer.email, via, recordedBy: signer.askVia ? takenBy : "" }, plan, Date.now(), carName);
      await onSave(signed);
      setAgree(false);
      setName("");
      setSaved(true);
    } catch (e) {
      setErr(String((e && e.message) || e || "That didn't save. Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {rules.length === 0 && !draft && <p className="planNote">Nothing on the plan yet.{readOnly ? "" : " Add the first service below."}</p>}
      <ul className="planRules">
        {rules.map((r) => (
          <li key={r.id} className={r.on ? "" : "off"}>
            <div>
              <strong>{r.name}</strong>
              <small>
                {everyText(r)} · {scopeText(r, carName)} · {limitText(r)}
                {r.on ? "" : " · paused"}
                {!svc(r.serviceId) ? " · the shop no longer lists this service" : ""}
              </small>
            </div>
            {!readOnly && (
              <div className="planBtns">
                <button className="btn tiny" onClick={() => (setErr(""), setDraft({ ...r, miles: r.miles ? String(r.miles) : "", months: r.months ? String(r.months) : "", maxPrice: r.maxPrice ? String(r.maxPrice) : "" }))}>
                  Change
                </button>
                <button className="btn tiny" onClick={() => (setSaved(false), setRules((list) => list.map((x) => (x.id === r.id ? { ...x, on: !x.on } : x))))}>
                  {r.on ? "Pause" : "Resume"}
                </button>
                <button className="btn tiny danger" onClick={() => (setSaved(false), setRules((list) => list.filter((x) => x.id !== r.id)))}>
                  Remove
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {!readOnly && !draft && (
        <button className="btn" style={{ marginTop: 12 }} onClick={() => (setErr(""), startAdd())}>
          + Add a service to the plan
        </button>
      )}

      {draft && (
        <div className="planEdit">
          <label className="fld">
            <span>Service</span>
            <select value={draft.serviceId} onChange={(e) => pickService(e.target.value)}>
              <option value="">Pick a service</option>
              {menu.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="two">
            <label className="fld">
              <span>Every (miles)</span>
              <input inputMode="numeric" value={draft.miles} onChange={(e) => setDraft({ ...draft, miles: e.target.value.replace(/[^\d,]/g, "") })} placeholder="30,000" />
            </label>
            <label className="fld">
              <span>Or every (months)</span>
              <input inputMode="numeric" value={draft.months} onChange={(e) => setDraft({ ...draft, months: e.target.value.replace(/[^\d]/g, "") })} placeholder="Leave blank to go by miles only" />
            </label>
          </div>
          <label className="fld">
            <span>Most it may cost without calling you (before tax)</span>
            <input inputMode="decimal" value={draft.maxPrice} onChange={(e) => setDraft({ ...draft, maxPrice: e.target.value.replace(/[^\d.]/g, "") })} placeholder="No limit" />
          </label>
          {svc(draft.serviceId) && svc(draft.serviceId).price > 0 && <p className="planNote" style={{ marginTop: -8, marginBottom: 12 }}>The shop's listed price today is {money(svc(draft.serviceId).price)}. It can differ by vehicle.</p>}
          <label className="planCheck">
            <input type="radio" checked={!draft.vehicleIds} onChange={() => setDraft({ ...draft, vehicleIds: null })} />
            <span>All vehicles on the account, including ones added later</span>
          </label>
          <label className="planCheck" style={{ marginTop: 6 }}>
            <input type="radio" checked={!!draft.vehicleIds} onChange={() => setDraft({ ...draft, vehicleIds: draft.vehicleIds || [] })} />
            <span>Only the vehicles I tick</span>
          </label>
          {draft.vehicleIds && (
            <div className="planCars">
              {vehicles.map((v) => (
                <label key={v.id}>
                  <input
                    type="checkbox"
                    checked={draft.vehicleIds.includes(v.id)}
                    onChange={(e) => setDraft({ ...draft, vehicleIds: e.target.checked ? [...draft.vehicleIds, v.id] : draft.vehicleIds.filter((x) => x !== v.id) })}
                  />
                  <span>
                    {v.name}
                    {v.plate ? ` · ${v.plate}` : ""}
                  </span>
                </label>
              ))}
            </div>
          )}
          <div className="planBtns" style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={keepDraft}>
              {draft.id ? "Keep this change" : "Add to the plan"}
            </button>
            <button className="btn ghost" onClick={() => (setErr(""), setDraft(null))}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {!readOnly && dirty && !draft && (
        <div className="planSign">
          <strong>Approve the changes</strong>
          <ul className="planNote" style={{ paddingLeft: 18 }}>
            {changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {signer.askVia && (
            <div className="planEdit two" style={{ border: "none", padding: 0, background: "none" }}>
              <label className="fld">
                <span>How the approval was given</span>
                <select value={via} onChange={(e) => setVia(e.target.value)}>
                  <option value="phone">By phone</option>
                  <option value="in-person">In person</option>
                </select>
              </label>
              <label className="fld">
                <span>Taken down by (your name)</span>
                <input value={takenBy} onChange={(e) => setTakenBy(e.target.value)} />
              </label>
            </div>
          )}
          <label className="fld" style={{ marginTop: 10 }}>
            <span>{signer.askVia ? "Name of the person who approved it" : "Your full name"}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </label>
          <label className="planCheck">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            <span>
              {signer.askVia
                ? `They are authorized to approve service for this account, and approved ${shop} doing the services on this plan when they are due, up to the limits shown, without contacting them first.`
                : `I am authorized to approve service for this account. I approve ${shop} doing the services on this plan when they are due, up to the limits shown, without contacting me first. I can change or pause the plan here at any time.`}
            </span>
          </label>
          <button className="btn primary" style={{ marginTop: 12 }} disabled={busy} onClick={save}>
            {busy ? "Saving…" : "Approve and save the plan"}
          </button>
        </div>
      )}
      {err && <p className="planErr">{err}</p>}
      {saved && !dirty && <p className="planNote" style={{ color: "var(--live)", fontWeight: 700 }}>{signer.askVia ? "Saved." : "Saved. The shop has the new plan."}</p>}

      {plan.signedBy && (
        <p className="planNote">
          Last approved by {plan.signedBy.name} {VIA[plan.signedBy.via] || ""} on {fmtWhen(plan.signedBy.at)}
          {plan.signedBy.recordedBy ? `, taken down by ${plan.signedBy.recordedBy}` : ""}.
        </p>
      )}
      {plan.log && plan.log.length > 0 && (
        <details className="planLog">
          <summary>History of changes ({plan.log.length})</summary>
          <ul>
            {plan.log.map((e) => (
              <li key={e.at}>
                {fmtWhen(e.at)} · {e.name} {VIA[e.via] || ""}: {e.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
