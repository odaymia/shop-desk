import { useState, useMemo, useEffect, useRef } from "react";
import { Modal, Field, Text, Num, fmtPhone } from "./ui.jsx";
import { decodeVin, isVin } from "../lib/vin.js";
import { lookupPlate } from "../lib/plate.js";
import { buildYmme, modelYears } from "../lib/ymme.js";
import { hasOemData, loadOemData, oemMakesFor, oemIsPartial, oemCoversYear, oemModels, oemEngineOptions, oemView, oemAsks } from "../lib/oemData.js";
import { customerName, vehicleName, activeList, searchText } from "./useShop.js";
import { realNameError } from "../lib/names.js";
import { AddressField } from "./AddressField.jsx";
import { AddressCheck } from "./AddressCheck.jsx";
import { normalizeTireSize } from "../lib/tires.js";
import { motorYmme } from "../lib/motor.js";

/* Merge two option lists, the shop's own first, de-duplicated case-insensitively. */
function mergeOpts(a, b) {
  const seen = new Set();
  const out = [];
  for (const v of [...(a || []), ...(b || [])]) {
    const k = String(v).toLowerCase();
    if (!v || seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

/* A field that is a dropdown of known values with an escape hatch to type
   anything not on the list. Used for the Year/Make/Model/Engine cascade
   in the vehicle form. When the current value isn't one of the options
   (a VIN decode filled it, or an old record), it shows the text box so
   the value is always visible and editable. */
function PickOrType({ label, value, onChange, options, placeholder, numeric }) {
  const has = options.length > 0;
  const match = (v) => options.find((o) => String(o).toLowerCase() === String(v).toLowerCase());
  const inList = value != null && value !== "" && !!match(value);
  const [typing, setTyping] = useState(!has || (value != null && value !== "" && !inList));
  const hadOptions = useRef(has);
  useEffect(() => {
    if (value != null && value !== "" && !inList && has) setTyping(true);
    /* options just appeared (e.g. a make was picked, so models loaded) and
       the field is still blank — show the dropdown, not the text box */
    else if (!hadOptions.current && has && (value == null || value === "")) setTyping(false);
    hadOptions.current = has;
  }, [value, inList, has]);

  if (!has || typing) {
    const Input = numeric ? Num : Text;
    return (
      <Field label={label}>
        <Input value={value} onChange={onChange} placeholder={placeholder} />
        {has && (
          <button type="button" className="pickInstead" onClick={() => setTyping(false)}>
            Choose from the list
          </button>
        )}
      </Field>
    );
  }
  return (
    <Field label={label}>
      <select
        value={inList ? match(value) : ""}
        onChange={(e) => {
          if (e.target.value === "__type__") {
            onChange("");
            setTyping(true);
          } else onChange(e.target.value);
        }}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
        <option value="__type__">Other — type it in…</option>
      </select>
    </Field>
  );
}

/* Customer and vehicle forms, plus the customer picker a ticket uses.
   Shared by the Customers page and the ticket editor. */

const US_STATES = "AL AK AZ AR CA CO CT DC DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");

export const blankCustomer = () => ({
  first: "",
  last: "",
  company: "",
  phone: "",
  phone2: "",
  email: "",
  street: "",
  city: "",
  state: "CA",
  zip: "",
  notes: "",
  taxExempt: false,
  active: true,
});

export function CustomerForm({ initial, onSave, onClose, cfg }) {
  const [d, setD] = useState(() => ({ ...blankCustomer(), ...(initial || {}) }));
  const [err, setErr] = useState("");
  const set = (k) => (v) => setD((x) => ({ ...x, [k]: v }));
  const save = () => {
    if (!d.first.trim() && !d.last.trim() && !d.company.trim()) return setErr("Give them a name or a company.");
    if (!cfg || cfg.requireRealName !== false) {
      const e = realNameError(d);
      if (e) return setErr(e);
    }
    onSave({ ...d, first: d.first.trim(), last: d.last.trim(), company: d.company.trim() });
  };
  return (
    <Modal title={d.id ? "Edit customer" : "New customer"} onClose={onClose} size="wide">
      <div className="fldRow">
        <Field label="First name">
          <Text value={d.first} onChange={set("first")} autoFocus />
        </Field>
        <Field label="Last name">
          <Text value={d.last} onChange={set("last")} />
        </Field>
      </div>
      <div className="fldRow">
        <Field label="Company (fleet, dealer)">
          <Text value={d.company} onChange={set("company")} />
        </Field>
        <Field label="Email">
          <Text value={d.email} onChange={set("email")} type="email" />
        </Field>
      </div>
      <div className="fldRow">
        <Field label="Phone">
          <Text value={d.phone} onChange={set("phone")} inputMode="tel" placeholder="(619) 555-0100" />
        </Field>
        <Field label="Second phone">
          <Text value={d.phone2} onChange={set("phone2")} inputMode="tel" />
        </Field>
      </div>
      <Field label="Street">
        <AddressField
          value={d.street}
          onChange={set("street")}
          onPick={(a) => setD((x) => ({ ...x, street: a.street, city: a.city || x.city, state: a.state || x.state, zip: a.zip || x.zip }))}
        />
      </Field>
      <div className="fldRow">
        <Field label="City">
          <Text value={d.city} onChange={set("city")} />
        </Field>
        <Field label="State">
          <select value={d.state} onChange={(e) => set("state")(e.target.value)}>
            {US_STATES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="ZIP">
          <Text value={d.zip} onChange={set("zip")} inputMode="numeric" />
        </Field>
      </div>
      <AddressCheck value={{ street: d.street, city: d.city, state: d.state, zip: d.zip }} onUse={(a) => setD((x) => ({ ...x, ...a }))} />
      <Field label="Notes (shown on the ticket, not on the invoice)">
        <textarea className="ta" value={d.notes} onChange={(e) => set("notes")(e.target.value)} />
      </Field>
      <label className="fld inline">
        <input type="checkbox" checked={!!d.taxExempt} onChange={(e) => set("taxExempt")(e.target.checked)} />
        <span>Tax exempt (resale certificate on file)</span>
      </label>
      {err && <p className="fldErr">{err}</p>}
      <button className="btn primary lg full" onClick={save}>
        Save customer
      </button>
    </Modal>
  );
}

export const blankVehicle = (customerId) => ({
  customerId,
  year: "",
  make: "",
  model: "",
  submodel: "",
  engine: "",
  vin: "",
  plate: "",
  plateState: "CA",
  color: "",
  mileage: "",
  notes: "",
  active: true,
});

export function VehicleForm({ initial, customerId, onSave, onClose, onRelease, cfg, autoLookup, shop }) {
  const [d, setD] = useState(() => ({ ...blankVehicle(customerId), ...(initial || {}) }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const set = (k) => (v) => setD((x) => ({ ...x, [k]: v }));

  /* Year → Make → Model → Engine choices from the cars this shop has
     serviced. Choosing a higher level clears the ones below it so the
     lists stay in step. */
  const ymme = useMemo(() => buildYmme(shop ? shop.vehicles : {}, shop ? shop.specs : {}), [shop]);
  const YEARS = useMemo(() => modelYears(), []);
  /* With MOTOR connected, Make → Model → Engine come from MOTOR itself:
     makes A–Z, and only the engines MOTOR lists for that car. Picking the
     engine links the car to MOTOR (labor guide, filters, service review).
     Without MOTOR (demo, offline, not set up) the cars this shop has
     serviced fill in, sorted A–Z. A make and year covered by the shop's
     owner's-manual research uses that instead of either (below). */
  const low = (x) => String(x || "").trim().toLowerCase();
  const [mm, setMm] = useState({ on: false, makes: [], models: [], veh: null });
  useEffect(() => {
    let ok = true;
    if (!/^\d{4}$/.test(String(d.year || ""))) {
      setMm({ on: false, makes: [], models: [], veh: null });
      return;
    }
    motorYmme("makes", { year: d.year })
      .then((r) => {
        if (!ok) return;
        const on = !!(r && !r.sample && !r.error && (r.makes || []).length);
        setMm({ on, makes: on ? r.makes : [], models: [], veh: null });
      })
      .catch(() => ok && setMm({ on: false, makes: [], models: [], veh: null }));
    return () => { ok = false; };
  }, [d.year]);
  const motorMake = mm.on ? mm.makes.find((m) => low(m.name) === low(d.make)) : null;
  useEffect(() => {
    let ok = true;
    if (!motorMake) return;
    motorYmme("models", { year: d.year, makeId: motorMake.id }).then((r) => ok && setMm((x) => ({ ...x, models: r.models || [], veh: null })));
    return () => { ok = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motorMake && motorMake.id]);
  const motorModel = motorMake ? mm.models.find((m) => low(m.name) === low(d.model)) : null;
  useEffect(() => {
    let ok = true;
    if (!motorModel) return;
    motorYmme("vehicle", { year: d.year, makeId: motorMake.id, modelId: motorModel.id }).then((r) => ok && r.baseVehicleId && setMm((x) => ({ ...x, veh: r })));
    return () => { ok = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motorModel && motorModel.id]);
  const az = (list) => [...list].sort((a, b) => String(a).localeCompare(String(b)));
  /* The shop's own owner's-manual research (src/lib/oemData.js). For a make
     and year it covers, the Model and Engine lists come from it and nothing
     else: every model that year, then that model's engines and types (gas,
     hybrid, plug-in). Picking one saves exactly which car it is, so the
     factory specs need no questions on the ticket. */
  const researchMake = hasOemData(d.make) ? low(d.make) : "";
  const [loaded, setLoaded] = useState(null); // { make, data }: the research file, and the make it was loaded for
  useEffect(() => {
    if (!researchMake) return undefined;
    let ok = true;
    loadOemData(researchMake).then((x) => ok && setLoaded({ make: researchMake, data: x })).catch(() => {});
    return () => { ok = false; };
  }, [researchMake]);
  const research = loaded && loaded.make === researchMake ? loaded.data : null;
  const hasYear = !!researchMake && !!research && oemCoversYear(research, d.year);
  /* research that has only some of a make's models adds to the usual lists;
     research of the whole lineup replaces them */
  const partial = oemIsPartial(d.make);
  const researched = hasYear && !partial;
  const engineChoices = useMemo(() => (hasYear ? oemEngineOptions(research, d.year, d.model) : []), [hasYear, research, d.year, d.model]);
  const engineResearched = engineChoices.length > 0;
  /* makes: MOTOR's plus the ones this shop has serviced, A–Z. Anything not
     listed can be typed in. */
  const makeOptions = useMemo(() => az(mergeOpts(mergeOpts(mm.on ? mm.makes.map((m) => m.name) : [], ymme.makesFor(d.year)), d.year ? oemMakesFor(d.year) : [])), [mm.on, mm.makes, ymme, d.year]);
  const modelOptions = useMemo(
    () => {
      if (researched) return oemModels(research, d.year);
      const usual = mergeOpts(motorMake ? mm.models.map((m) => m.name) : [], ymme.modelsFor(d.year, d.make));
      return az(hasYear ? mergeOpts(usual, oemModels(research, d.year)) : usual);
    },
    [researched, hasYear, research, motorMake, mm.models, ymme, d.year, d.make]
  );
  /* without research: MOTOR's engines only, when it knows the car; otherwise the shop's own */
  const engineOptions = useMemo(
    () => (researched || engineResearched ? engineChoices.map((e) => e.label) : mm.veh && (mm.veh.engines || []).length ? mm.veh.engines.map((e) => e.name) : ymme.enginesFor(d.year, d.make, d.model)),
    [researched, engineResearched, engineChoices, mm.veh, ymme, d.year, d.make, d.model]
  );
  /* changing the year, make or model starts the car over: what was known
     about the old one (`oem`) no longer holds */
  const setYear = (v) => setD((x) => (String(v) === String(x.year) ? { ...x, year: v } : { ...x, year: v, make: "", model: "", engine: "", oem: undefined }));
  const setMake = (v) => setD((x) => (v === x.make ? { ...x, make: v } : { ...x, make: v, model: "", engine: "", oem: undefined }));
  const setModel = (v) => setD((x) => (v === x.model ? { ...x, model: v } : { ...x, model: v, engine: "", oem: undefined }));
  /* an engine picked from the research carries which listing, engine code
     and fuel it is; one typed by hand carries nothing */
  const setEngine = (v) =>
    setD((x) => {
      const hit = engineChoices.find((e) => low(e.label) === low(v));
      if (!hit) return { ...x, engine: v, oem: v === x.engine ? x.oem : undefined };
      const oem = { listing: hit.listing, fuel: hit.fuel };
      if (hit.engine) oem.engine = hit.engine;
      if (hit.code) oem.code = hit.code;
      return { ...x, engine: hit.label, oem };
    });
  const setOem = (k) => (v) => setD((x) => ({ ...x, oem: { ...(x.oem || {}), [k]: v || undefined } }));
  /* whether the research needs the drive or transmission to tell this car's rows apart */
  const asks = useMemo(() => (hasYear && d.oem && d.oem.listing ? oemAsks(oemView(research, d)) : { drive: false, trans: false }), [hasYear, research, d]);
  const askDrive = asks.drive || !!(d.oem && d.oem.drive);
  const askTrans = asks.trans || !!(d.oem && d.oem.trans);
  const plateKey = cfg && cfg.plateApiKey;
  const applyDecode = (r) =>
    setD((x) => ({
      ...x,
      vin: r.vin || x.vin,
      year: r.year || x.year,
      make: r.make || x.make,
      model: r.model || x.model,
      submodel: r.submodel || x.submodel,
      engine: r.engine || x.engine,
      color: x.color || r.color || "",
    }));
  /* plate → VIN through the paid provider, then the free NHTSA decode
     fills in whatever the provider left blank */
  const fromPlate = async () => {
    setErr("");
    setNote("");
    setBusy(true);
    try {
      const r = await lookupPlate(d.plate, d.plateState, plateKey);
      applyDecode(r);
      setNote(`Found VIN ${r.vin}`);
      if (!r.make || !r.model || !r.engine) {
        try {
          const n = await decodeVin(r.vin);
          if (n) applyDecode(n);
        } catch {
          /* the plate result is enough */
        }
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const decode = async () => {
    setErr("");
    setBusy(true);
    try {
      const r = await decodeVin(d.vin);
      if (!r) setErr("Couldn't read that VIN. Check it and try again, or fill the fields in by hand.");
      else applyDecode(r);
    } catch {
      setErr("No connection to the VIN service right now. Fill the fields in by hand.");
    } finally {
      setBusy(false);
    }
  };
  const ran = useRef(false);
  useEffect(() => {
    if (autoLookup && plateKey && d.plate && !ran.current) {
      ran.current = true;
      fromPlate();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => {
    if (!d.make.trim() && !d.model.trim()) return setErr("At least a make and model.");
    /* the MOTOR link, when the car was picked from MOTOR's lists */
    const motorEngine = mm.veh && (mm.veh.engines || []).find((e) => low(e.name) === low(d.engine));
    const motor =
      mm.veh && mm.veh.baseVehicleId && (motorEngine || !(mm.veh.engines || []).length)
        ? {
            baseVehicleId: String(mm.veh.baseVehicleId),
            engineId: motorEngine ? String(motorEngine.id) : "",
            year: String(d.year),
            make: motorMake ? motorMake.name : d.make,
            model: motorModel ? motorModel.name : d.model,
            engine: motorEngine ? motorEngine.name : "",
            linkedAt: Date.now(),
          }
        : /* an old link only stays while it's still the same car */
          d.motor && String(d.motor.year || d.year) === String(d.year) && low(d.motor.make || d.make) === low(d.make) && low(d.motor.model || d.model) === low(d.model)
          ? d.motor
          : null;
    onSave({
      ...d,
      motor,
      vin: d.vin.toUpperCase().trim(),
      plate: d.plate.toUpperCase().trim(),
      year: d.year ? Number(d.year) : "",
      mileage: d.mileage ? Number(d.mileage) : "",
    });
  };
  return (
    <Modal title={d.id ? "Edit vehicle" : "New vehicle"} onClose={onClose} size="wide">
      <div className="fldRow">
        <Field label="Plate">
          <Text
            value={d.plate}
            onChange={(v) => set("plate")(v.toUpperCase())}
            placeholder="8ABC123"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && plateKey && !busy) fromPlate();
            }}
          />
        </Field>
        <Field label="State">
          <select value={d.plateState} onChange={(e) => set("plateState")(e.target.value)}>
            {US_STATES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <div className="fld">
          <span>&nbsp;</span>
          <button
            className="btn primary"
            onClick={fromPlate}
            disabled={busy || !d.plate.trim()}
            style={{ minHeight: 52 }}
            title={plateKey ? "Look up the VIN and vehicle from the plate" : "Add a plate lookup key under Settings to turn this on"}
          >
            {busy ? "Looking up…" : "Look up plate"}
          </button>
        </div>
      </div>
      {!plateKey && (
        <p className="setupNote" style={{ margin: "-6px 0 14px" }}>
          Plate lookup needs a key under Settings → Plate lookup. Until then, enter the VIN below.
        </p>
      )}
      <div className="fldRow">
        <Field label="VIN">
          <Text value={d.vin} onChange={(v) => set("vin")(v.toUpperCase())} placeholder="17 characters" />
        </Field>
        <div className="fld">
          <span>&nbsp;</span>
          <button className="btn" onClick={decode} disabled={!isVin(d.vin) || busy} style={{ minHeight: 52 }}>
            {busy ? "Decoding…" : "Decode VIN"}
          </button>
        </div>
      </div>
      {note && <p className="muted" style={{ margin: "-6px 0 14px", color: "var(--live)" }}>{note}</p>}
      <div className="fldRow">
        <PickOrType label="Year" value={d.year} onChange={setYear} options={YEARS} placeholder="Year" numeric />
        <PickOrType label="Make" value={d.make} onChange={setMake} options={makeOptions} placeholder="Make" />
        <PickOrType label="Model" value={d.model} onChange={setModel} options={modelOptions} placeholder="Model" />
      </div>
      <div className="fldRow">
        <Field label="Trim">
          <Text value={d.submodel} onChange={set("submodel")} placeholder="SE" />
        </Field>
        <PickOrType label={researched || engineResearched ? "Engine and type" : "Engine"} value={d.engine} onChange={setEngine} options={engineOptions} placeholder="Engine" />
      </div>
      {hasYear && d.oem && d.oem.listing && (askDrive || askTrans) && (
        <div className="fldRow">
          {askDrive && (
            <Field label="Drive">
              <select value={d.oem.drive || ""} onChange={(e) => setOem("drive")(e.target.value)}>
                <option value="">Not sure</option>
                <option value="2wd">2WD (front or rear)</option>
                <option value="awd">AWD / 4WD</option>
              </select>
            </Field>
          )}
          {askTrans && (
            <Field label="Transmission">
              <select value={d.oem.trans || ""} onChange={(e) => setOem("trans")(e.target.value)}>
                <option value="">Not sure</option>
                <option value="auto">Automatic</option>
                <option value="manual">Manual</option>
              </select>
            </Field>
          )}
        </div>
      )}
      {researched && (
        <p className="legalNote" style={{ margin: "0 0 12px" }}>
          Models and engines for a {d.year} {d.make} come from your owner's-manual research.
          {modelOptions.length && d.model && !engineOptions.length ? " This model isn't in it for this year, so type the engine in." : ""}
        </p>
      )}
      {!researched && engineResearched && (
        <p className="legalNote" style={{ margin: "0 0 12px" }}>
          The engines for a {d.year} {d.make} {d.model} come from your owner's-manual research.
        </p>
      )}
      <div className="fldRow">
        <Field label="Color">
          <Text value={d.color} onChange={set("color")} />
        </Field>
        <Field label="Mileage">
          <Num value={d.mileage} onChange={set("mileage")} />
        </Field>
        <Field label="Tire size">
          <Text value={d.tireSize || ""} onChange={(v) => set("tireSize")(v.toUpperCase())} onBlur={() => d.tireSize && set("tireSize")(normalizeTireSize(d.tireSize))} placeholder="225/65R17" />
        </Field>
      </div>
      <Field label="Notes (oil spec, quirks, keys)">
        <textarea className="ta" value={d.notes} onChange={(e) => set("notes")(e.target.value)} />
      </Field>
      {err && <p className="fldErr">{err}</p>}
      <button className="btn primary lg full" onClick={save}>
        Save vehicle
      </button>
      {onRelease && d.id && d.active !== false && (
        <button
          className="btn full"
          style={{ marginTop: 8 }}
          onClick={onRelease}
          title="Move this car to the customer's Former cars — kept on file for the service history"
        >
          No longer owned by customer
        </button>
      )}
    </Modal>
  );
}

/* Search everyone; pick one, or add a new customer on the spot. */
export function CustomerPicker({ shop, cfg, onPick, onClose }) {
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  /* Index the cars by owner in one pass, and sort the customers once — a
     shop's imported history is tens of thousands of each, so looking up a
     customer's cars by scanning all of them (per customer) locked the tab. */
  const vehsBy = useMemo(() => {
    const m = {};
    for (const v of Object.values(shop.vehicles)) {
      if (v.active === false) continue;
      (m[v.customerId] = m[v.customerId] || []).push(v);
    }
    return m;
  }, [shop.vehicles]);
  const sorted = useMemo(
    () => activeList(shop.customers).sort((a, b) => customerName(a).localeCompare(customerName(b))),
    [shop.customers]
  );
  const rows = useMemo(() => {
    const out = [];
    for (const c of sorted) {
      const vehs = vehsBy[c.id] || [];
      if (q && !searchText(q, c.first, c.last, c.company, c.phone, c.phone2, c.email, ...vehs.map((v) => `${vehicleName(v)} ${v.plate || ""} ${v.vin || ""}`))) continue;
      out.push({ c, vehs });
      if (out.length >= 60) break; // a page at a time; the search box reaches the rest
    }
    return out;
  }, [sorted, vehsBy, q]);

  if (adding)
    return (
      <CustomerForm
        cfg={cfg}
        onClose={() => setAdding(false)}
        onSave={async (c) => {
          const saved = await shop.saveCustomer(c);
          onPick(saved);
        }}
      />
    );

  return (
    <Modal title="Who's the customer?" onClose={onClose} size="wide">
      <div className="rowBtns">
        <input
          className="search"
          style={{ flex: 1 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Name, phone, plate, or vehicle"
          autoFocus
        />
        <button className="btn primary" onClick={() => setAdding(true)}>
          New customer
        </button>
      </div>
      <ul className="pickList">
        {rows.length === 0 && <li className="emptyNote">No one matches. Add them as a new customer.</li>}
        {rows.map(({ c, vehs }) => (
          <li key={c.id} onClick={() => onPick(c)}>
            <div className="main">
              <strong>{customerName(c)}</strong>
              <span>
                {[c.company && c.first ? c.company : "", fmtPhone(c.phone), vehs.map(vehicleName).join(" · ")]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
