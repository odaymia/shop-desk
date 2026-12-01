import { qtText } from "../lib/oemData.js";

/* Factory fluids and service schedule for the car on the ticket, from the
   shop's own research in owner's manuals (src/lib/oemData.js). Shown as the
   manual gives it: each amount carries the manual's own wording for what it
   is (a drain-and-refill quantity, or only a system capacity), rows that
   depend on something not yet known about the car say what, and rows the
   research couldn't confirm are marked. `onPick` saves what a person tells
   it about this car (which listing, engine, drive, transmission). */

const DRIVE = { "2wd": "2WD (front or rear)", awd: "AWD / 4WD" };
const TRANS = { auto: "Automatic", manual: "Manual" };
const mi = (n) => `${Number(n).toLocaleString()} mi`;
const when = (miles, months) => [miles ? mi(miles) : "", months ? `${months} mo` : ""].filter(Boolean).join(" / ");

/* Research written version by version repeats the same row for every body
   style and transmission. Rows that say the same thing are shown once; when
   versions differ, each answer is shown with the versions it is for. */
function collapse(rows, nameOf, sameAs) {
  const groups = new Map();
  for (const r of rows) {
    const k = r.sc && r.sc.structured ? `${nameOf(r)}|${sameAs(r)}` : `${nameOf(r)}|${r.scope}|${sameAs(r)}`;
    if (!groups.has(k)) groups.set(k, { ...r, scopes: [] });
    const g = groups.get(k);
    if (!g.scopes.includes(r.scope)) g.scopes.push(r.scope);
    if (r.fit === "yes") g.fit = "yes";
  }
  const out = [...groups.values()];
  const answers = {};
  for (const g of out) answers[nameOf(g)] = (answers[nameOf(g)] || 0) + 1;
  /* one answer for every version: nothing to tell apart */
  for (const g of out) g.split = g.sc && g.sc.structured ? answers[nameOf(g)] > 1 : g.fit === "maybe";
  return out;
}
/* a part of a configuration the research doesn't give ("any engine") says nothing: leave it out */
const said = (scope) => {
  const parts = String(scope || "").split(" · ").filter((p) => !/^any (engine|transmission|drive)$/i.test(p.trim()));
  return [...new Set(parts)].join(" · ");
};
const forWhich = (g) => {
  const scopes = [...new Set(g.scopes.map(said))];
  return scopes.length > 3 ? `${scopes.slice(0, 3).join("; ")}; and ${scopes.length - 3} more` : scopes.join("; ");
};

function Choice({ label, value, options, onChange }) {
  return (
    <label className="oemChoice">
      <span>{label}</span>
      <select value={value || ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not sure</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

export function OemSpecsCard({ view, vehicle, oil, onPick }) {
  if (!view) return null;
  const pick = vehicle.oem || {};
  const rows = [...view.fluids, ...view.services];
  const asks = (dim) => rows.some((r) => r.open && r.open.includes(dim));
  const showEngine = view.facets.engines.length > 1 && (asks("engine") || !!pick.engine);
  const showDrive = asks("drive") || !!pick.drive;
  const showTrans = asks("trans") || !!pick.trans;
  const showListing = view.listings.length > 1;
  const live = collapse(view.fluids.filter((r) => !r.na), (r) => r.component, (r) => [r.spec, r.qt, r.basis, r.status, r.published, r.notes].join("|"));
  const none = collapse(view.fluids.filter((r) => r.na), (r) => r.component, () => "");
  const sched = collapse(
    view.services.filter((r) => !r.na && !r.from && (r.action || r.text)),
    (r) => r.service,
    (r) => [r.action, r.firstMiles, r.firstMonths, r.repeatMiles, r.repeatMonths, r.text, r.severe, r.notes, r.status].join("|")
  );
  const set = (k) => (v) => onPick && onPick({ [k]: v || undefined });

  return (
    <div className="card specs" style={{ marginTop: 14 }}>
      <div className="cardHead">
        <h3>
          Factory specs <span className="st" style={{ marginLeft: 8 }}>owner's manual</span>
        </h3>
        <span className="muted" style={{ fontSize: 13 }}>
          {view.year} {view.make} {view.listing}
        </span>
      </div>

      {/* these describe the car, not the ticket, so they can be set on a posted invoice too */}
      {(showListing || showEngine || showDrive || showTrans) && (
        <div className="oemChoices">
          {showListing && (
            <label className="oemChoice">
              <span>Which one</span>
              <select value={view.sure ? view.listing : ""} onChange={(e) => set("listing")(e.target.value)}>
                {!view.sure && <option value="">Pick one</option>}
                {view.listings.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          {showEngine && <Choice label="Engine" value={pick.engine} options={view.facets.engines.map((e) => [e, `${e}L`])} onChange={set("engine")} />}
          {showDrive && <Choice label="Drive" value={pick.drive} options={Object.entries(DRIVE)} onChange={set("drive")} />}
          {showTrans && <Choice label="Transmission" value={pick.trans} options={Object.entries(TRANS)} onChange={set("trans")} />}
        </div>
      )}
      {!view.sure && (
        <p className="oemWarn">
          This could be the {view.listings.join(" or the ")}. Pick which one above. Until then nothing here is filled in for you.
        </p>
      )}
      {view.sure && oil && (
        <p className="oemOil">
          Oil change: <b>{oil.grade}</b> · <b>{qtText(oil.qt)}</b> with filter
          {oil.spec ? ` · ${oil.spec}` : ""}
        </p>
      )}

      <div className="dataScroll" style={{ maxHeight: 340 }}>
        <table className="dk oemTable">
          <thead>
            <tr>
              <th>Fluid</th>
              <th>Spec</th>
              <th className="r">Amount</th>
              <th>As the manual gives it</th>
            </tr>
          </thead>
          <tbody>
            {live.map((r, i) => (
              <tr key={i} className={r.split ? "oemMaybe" : ""}>
                <td>
                  <b>{r.component}</b>
                  {r.split ? <span className="sub oemIf">Only for: {forWhich(r)}</span> : null}
                </td>
                <td>{r.spec}</td>
                <td className="r num">{r.qt != null ? qtText(r.qt) : r.published || "—"}</td>
                <td className="muted">
                  {r.basis}
                  {r.notes ? <span className="sub">{r.notes}</span> : null}
                  {!r.verified ? <span className="sub oemUnv">{r.status}</span> : null}
                  {r.page ? <span className="sub">{r.page}</span> : null}
                </td>
              </tr>
            ))}
            {live.length === 0 && (
              <tr>
                <td colSpan={4} className="emptyNote">
                  No fluid rows for this configuration.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {none.length > 0 && (
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13 }}>
          Not on this car: {[...new Set(none.map((r) => `${r.component}${r.split || live.some((x) => x.component === r.component) ? ` (${forWhich(r)})` : ""}`))].join(" · ")}
        </p>
      )}

      {sched.length > 0 && (
        <details className="oemSched">
          <summary>Factory service schedule ({sched.length})</summary>
          <div className="dataScroll" style={{ maxHeight: 320 }}>
            <table className="dk oemTable">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Do</th>
                  <th>First</th>
                  <th>Then every</th>
                  <th>When it applies</th>
                </tr>
              </thead>
              <tbody>
                {sched.map((r, i) => (
                  <tr key={i} className={r.split ? "oemMaybe" : ""}>
                    <td>
                      <b>{r.service}</b>
                      {r.split ? <span className="sub oemIf">Only for: {forWhich(r)}</span> : null}
                    </td>
                    <td>{r.action}</td>
                    {/* an interval the manual gives in words stays in its words */}
                    {r.text && !(r.sc && r.sc.structured && when(r.firstMiles, r.firstMonths)) ? (
                      <td colSpan={2}>{r.text}</td>
                    ) : (
                      <>
                        <td className="num">{when(r.firstMiles, r.firstMonths) || "—"}</td>
                        <td className="num">{when(r.repeatMiles, r.repeatMonths) || "—"}</td>
                      </>
                    )}
                    <td className="muted">
                      {r.use === "special" ? <b className="oemSpecial">Special use only. </b> : null}
                      {r.notes}
                      {r.severe ? (
                        <span className="sub">
                          <b className="oemSpecial">Special use: </b>
                          {r.severe}
                        </span>
                      ) : null}
                      {!r.verified ? <span className="sub oemUnv">{r.status}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <p className="legalNote" style={{ marginTop: 10 }}>
        From your shop's research in the owner's manual and maintenance guide. An amount is an oil-change quantity only
        where the manual says drain and refill; the rest are system capacities, not refill amounts. Confirm the level on
        the dipstick.
      </p>
    </div>
  );
}
