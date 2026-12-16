import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Modal, Field, Text, Num, Money, fmtDate, fmtDateTime, fmtTime, fmtPhone, toNum } from "./ui.jsx";
import { CustomerForm, CustomerPicker, VehicleForm } from "./forms.jsx";
import { PartPicker, JobPicker } from "./pickers.jsx";
import { ConfirmDelete } from "./Orders.jsx";
import { customerName, vehicleName, vehiclesOf, ordersOf } from "./useShop.js";
import { serviceCodes } from "../lib/serviceCodes.js";
import { orderPayout } from "../lib/commission.js";
import { applicableCoupons, couponDiscount, couponValueText, orderJobNames, orderSubtotalBase } from "../lib/coupons.js";
import { ConcernBuilder } from "./ConcernBuilder.jsx";
import { FixBuilder } from "./FixBuilder.jsx";
import { addFinding } from "../lib/findings.js";
import { suggestedWork } from "../lib/repairs.js";
import { needsReauth, complianceWarnings, isAuthorized } from "../lib/compliance.js";
import { FleetPlanBanner } from "./FleetPlanBanner.jsx";
import { isPreauthLine } from "../lib/fleetPlan.js";
import { isFleet, fleetName, fleetDiscountLine } from "../lib/fleet.js";
import { orderDepts, deptLabel, combinable, mergeTickets, isMaintenanceOnly, authorizationRequired, isQuickLube, lubeMenu, startStatus } from "../lib/departments.js";
import { makeRevision, withRevision, revisionCount } from "../lib/revisions.js";
import { hasOilChange } from "../lib/sticker.js";
import { Sticker } from "./Sticker.jsx";
import { platformFee, listReaders, chargeOnReader, chargeStatus, cancelReaderCharge, sendPayLink, cardPaymentRecord } from "../lib/payments.js";
import { DEMO } from "../lib/demo.js";
import {
  STATUS,
  PAY_METHODS,
  lineAmount,
  lineTaxable,
  makeLine,
  orderTotals,
  orderTitle,
  rulesFor,
  statusLabel,
  jobLines,
  owesBalance,
  fmtMoney,
  round2,
  CARD_TYPES,
  cashTenders,
  paymentDesc,
  PART_CONDITIONS,
  crewAssigned,
  needsMileage,
} from "../lib/invoice.js";
import { uid } from "../lib/ids.js";
import { CATALOGS, cartToLines } from "../lib/parts.js";
import { findSpec, matchOil, matchFilter, blankSpec } from "../lib/specs.js";
import { motorVehicleFor, motorFilters, FEED_ON } from "../lib/motor.js";
import { pickEngine, specFromMotorFilters, mergeMotorFilters, specNumbersFor, isNotServiceable, wiperSizes, wipersBySize } from "../lib/motorFilters.js";
import { valvolineFor } from "../lib/valvoline.js";
import { SpecForm } from "./SpecForm.jsx";
import { OilChangePicker } from "./OilChangePicker.jsx";
import { ChecklistModal, ChecklistCard } from "./ChecklistModal.jsx";
import { priorChecklist, syncChecklist, fitChecklistToCar, problemText } from "../lib/checklist.js";
import { skippedServices, vehicleSkips, DEFAULT_SERVICE_INTERVALS } from "../lib/serviceReview.js";
import { Inspection, InspectionCard } from "./Inspection.jsx";
import { inspectionRecommendations } from "../lib/inspection.js";
import { MotorLookup } from "./MotorLookup.jsx";
import { ServiceReview } from "./ServiceReview.jsx";
import { hasOemData, loadOemData, oemView, oemOilSpec, qtText } from "../lib/oemData.js";
import { OemSpecsCard } from "./OemSpecs.jsx";
import { MotorReference } from "./MotorReference.jsx";
import { cloud, sGet, sSet, sList } from "../storage/index.js";
import { CART_PREFIX, SIGNREQ_KEY, INFOREQ_KEY, INTAKEREQ_KEY, SYMPTOMREQ_KEY, symptomResultKey, bayReqKey, bayCheckKey, pitCheckKey } from "../lib/keys.js";
import { adoptBayChecklist, bayWarnings, deskChecklist } from "../lib/bayChecklist.js";
import { composeConcern } from "../lib/symptoms.js";
import { OrderSign } from "./Signing.jsx";
import { TireQuote } from "./TireQuote.jsx";
import { RotationBuilder } from "./RotationBuilder.jsx";
import { WarrantyBuilder } from "./WarrantyBuilder.jsx";
import { isWarrantyLine, warrantyValue, stampJobWarranty } from "../lib/workWarranty.js";
import { MotorLink } from "./MotorLink.jsx";
import { PortalQR } from "./QR.jsx";
import { tireName } from "../lib/tires.js";

/* Service-menu buttons whose job is really "put a part on the ticket" open
   the inventory list filtered to that category instead of the canned-job
   picker. Matched on the button's category or name so it works without the
   shop re-saving its menu; a menu item can also set `partCat` outright. */
const MENU_PART_CATS = {
  "air filters": "Engine Air Filters",
  "air filter": "Engine Air Filters",
  "engine air filters": "Engine Air Filters",
  "engine air filter": "Engine Air Filters",
  "cabin air filters": "Cabin Air Filters",
  "cabin air filter": "Cabin Air Filters",
  wipers: "Wipers",
  wiper: "Wipers",
  "wiper blades": "Wipers",
};
/* a Details box tall enough to read what's in it (MOTOR's labor notes run
   a few lines), one line when empty */
const detailRows = (t) => Math.min(8, Math.max(1, Math.ceil(String(t || "").length / 80)));

function menuPartCat(m) {
  if (m.partCat) return m.partCat;
  const key = String(m.category || m.name || "").trim().toLowerCase();
  return MENU_PART_CATS[key] || (/wiper/.test(key) ? "Wipers" : "");
}

/* One ticket: estimate → repair order → invoice. Edits save themselves a
   moment after you stop typing. Once posted, the lines lock; only
   payments can change. */

export function OrderEditor({ orderId, shop, cfg, employees, nav, flash, autoPay = false, bayDone }) {
  const order = shop.orders[orderId];
  const [draft, setDraft] = useState(order);
  const draftRef = useRef(order);
  const dirty = useRef(false);
  const timer = useRef(null);
  const stickerAfterChecklist = useRef(null); // sticker to open once a checklist is closed (mileage, crew, print)
  const oilStickerShown = useRef(false); // the reminder-sticker screen has already popped for this oil change
  const checklistAfterReview = useRef(false); // open the checklist once the oil-change service review is closed
  const saveRef = useRef(shop.saveOrder);
  saveRef.current = shop.saveOrder;
  const [pick, setPick] = useState(null); // customer | part | job | pay | confirm
  const [combineWith, setCombineWith] = useState(null); // another open ticket for this car, to merge onto this receipt
  const [fullView, setFullView] = useState(false); // show every tool on a quick-lube ticket
  const [motorBusy, setMotorBusy] = useState(false); // filters-from-MOTOR lookup running
  /* opened from the Cashier page: go straight to taking payment */
  useEffect(() => {
    if (autoPay) setPick("pay");
  }, [autoPay]);
  /* a new ticket started in Tires opens straight into the tire quote */
  useEffect(() => {
    if (order && order.dept === "tires" && order.status === STATUS.estimate && !(order.lines || []).length && cfg.tireQuote !== false) setPick("tireQuote");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [jobCat, setJobCat] = useState(""); // the menu button that opened the job picker
  const [partCat, setPartCat] = useState(""); // inventory category a menu button opened the part picker to
  const [signing, setSigning] = useState(false);
  const [vehEdit, setVehEdit] = useState(null);
  const [custEdit, setCustEdit] = useState(false);
  const [specEdit, setSpecEdit] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [showRevs, setShowRevs] = useState(false);
  const [sticker, setSticker] = useState(null); // { id, auto } — the reminder sticker to print

  const draftVehicle = draft ? shop.vehicles[draft.vehicleId] : null;
  /* Factory fluids and schedule for this car, from the shop's own research
     in owner's manuals (src/lib/oemData.js). Loaded on demand, and only for
     a make there is data for. */
  const oemMake = draftVehicle && hasOemData(draftVehicle.make) ? String(draftVehicle.make).trim().toLowerCase() : "";
  const [oemData, setOemData] = useState(null);
  useEffect(() => {
    if (!oemMake) return undefined;
    let ok = true;
    loadOemData(oemMake).then((d) => ok && setOemData(d)).catch(() => {});
    return () => { ok = false; };
  }, [oemMake]);
  const oemV = useMemo(
    () => (oemMake && oemData && String(oemData.make).toLowerCase() === oemMake ? oemView(oemData, draftVehicle) : null),
    [oemMake, oemData, draftVehicle]
  );
  /* the oil change, only when the manual gives exactly one answer for this car */
  const oemOil = useMemo(() => oemOilSpec(oemV), [oemV]);

  /* adopt changes from another device only when we have nothing unsaved */
  useEffect(() => {
    if (order && !dirty.current && order.updatedAt > ((draftRef.current && draftRef.current.updatedAt) || 0)) {
      draftRef.current = order;
      setDraft(order);
    }
  }, [order]);

  const flushNow = useCallback(async () => {
    clearTimeout(timer.current);
    if (!dirty.current) return draftRef.current;
    dirty.current = false;
    return saveRef.current(draftRef.current);
  }, []);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (dirty.current) {
        dirty.current = false;
        saveRef.current(draftRef.current);
      }
    },
    []
  );
  const update = useCallback(
    (patch) => {
      const cur = draftRef.current;
      let next = typeof patch === "function" ? patch(cur) : { ...cur, ...patch };
      /* when the ticket's lines change, keep a filled checklist in step:
         a service added flips its item to Replaced, a service removed puts
         it back where it was */
      if (next.lines !== cur.lines && next.checklist && next.checklist.items) {
        const items = syncChecklist(next.checklist.items, next.lines, cfg.checklist, shop.parts);
        if (items !== next.checklist.items) next = { ...next, checklist: { ...next.checklist, items } };
      }
      /* fleet accounts get an automatic per-category discount — keep that
         discount line in step with the lines and the account's rates */
      if (next.lines !== cur.lines || next.customerId !== cur.customerId) {
        const fleetCust = shop.customers[next.customerId];
        const existing = (next.lines || []).find((l) => l.fleetDiscount);
        const want = fleetDiscountLine(next, fleetCust, shop.parts);
        const changed = want ? !existing || existing.price !== want.price || existing.description !== want.description : !!existing;
        if (changed) {
          const base = (next.lines || []).filter((l) => !l.fleetDiscount);
          next = { ...next, lines: want ? [...base, { id: "fleetdisc", kind: "discount", fleetDiscount: true, qty: 1, ...want }] : base };
        }
      }
      draftRef.current = next;
      dirty.current = true;
      setDraft(next);
      clearTimeout(timer.current);
      timer.current = setTimeout(flushNow, 600);
    },
    [flushNow, cfg.checklist, shop.parts, shop.customers]
  );

  /* A parts cart sent back by a catalog lands as its own record; when
     one names this ticket, its parts go on as lines. */
  const applyCart = useCallback(
    async (key) => {
      const cart = await sGet(key, null);
      if (!cart || cart.applied || cart.orderId !== orderId) return;
      const lines = cartToLines(cart, cfg, uid);
      if (lines.length) update((d) => ({ ...d, lines: [...d.lines, ...lines] }));
      await sSet(key, { ...cart, applied: true, appliedAt: Date.now() });
      flash(`${lines.length} part${lines.length === 1 ? "" : "s"} added from ${cart.supplier || cart.source || "the catalog"}`);
    },
    [orderId, cfg, update, flash]
  );
  useEffect(() => {
    sList(CART_PREFIX).then((keys) => keys.forEach(applyCart));
    return cloud.subscribe((e) => {
      if (e.type !== "data") return;
      for (const k of e.keys || []) if (k.startsWith(CART_PREFIX)) applyCart(k);
    });
  }, [applyCart]);

  /* The customer built their concern on the tablet; when the result names this
     ticket, merge it into the "Customer states" box (union, deduped) so nothing
     the desk already typed is lost. Mirrors the parts-cart flow above. */
  const applySymptomResult = useCallback(
    async (key) => {
      const r = await sGet(key, null);
      if (!r || r.applied || r.orderId !== orderId) return;
      if (r.concern) {
        const lines = (s) => String(s || "").split("\n").map((l) => l.trim()).filter(Boolean);
        update((d) => ({ ...d, concern: composeConcern([...lines(d.concern), ...lines(r.concern)], "") }));
      }
      await sSet(key, { ...r, applied: true, appliedAt: Date.now() });
      flash("Customer added what's wrong from the tablet.");
    },
    [orderId, update, flash]
  );
  useEffect(() => {
    const key = symptomResultKey(orderId);
    applySymptomResult(key);
    return cloud.subscribe((e) => {
      if (e.type === "data" && (e.keys || []).some((k) => k === key)) applySymptomResult(key);
    });
  }, [applySymptomResult, orderId]);

  /* Services checked off for this car on the service review come off its
     checklist too. A checklist already filled on an open ticket follows
     along: unchecking a service drops its items, checking it back on
     restores them. A posted invoice is never touched. */
  const skipKey = vehicleSkips(draftVehicle).join("|");
  const skipServices = useMemo(
    () => skippedServices(cfg.serviceIntervals && cfg.serviceIntervals.length ? cfg.serviceIntervals : DEFAULT_SERVICE_INTERVALS, { serviceSkip: skipKey ? skipKey.split("|") : [] }),
    [cfg.serviceIntervals, skipKey]
  );

  /* The techs fill the service checklist on the bay screens, up top and
     under the car, each side in its own record so neither saves over the
     ticket being written here. Take each onto the ticket whenever it is
     newer than what the ticket has for that side. A posted invoice is never
     touched. */
  const applyBayCheck = useCallback(async () => {
    const recs = await Promise.all([sGet(bayCheckKey(orderId), null), sGet(pitCheckKey(orderId), null)]);
    const took = [];
    for (const [i, side] of ["top", "pit"].entries()) {
      const cur = draftRef.current;
      if (!cur || cur.status === STATUS.invoiced || cur.status === STATUS.void || cur.status === STATUS.deleted) return;
      const before = problemText(cur.checklist && cur.checklist.items);
      const next = adoptBayChecklist(cur, recs[i], cfg.checklist, shop.parts, { side, skipServices, prior: priorChecklist(shop.orders, cur.vehicleId, cur.id) });
      if (!next) continue;
      update((d) => ({
        ...d,
        checklist: next,
        history: d.checklist ? d.history : [...(d.history || []), { at: next.at, what: "service checklist started at the bay" }],
      }));
      const now = problemText(next.items);
      if (now && now !== before) took.push(now);
    }
    if (took.length) flash(`Found at the bay: ${took[took.length - 1]}`, "out");
  }, [orderId, cfg.checklist, shop.parts, shop.orders, skipServices, update, flash]);
  useEffect(() => {
    const keys = [bayCheckKey(orderId), pitCheckKey(orderId)];
    applyBayCheck();
    return cloud.subscribe((e) => {
      if (e.type === "data" && (e.keys || []).some((k) => keys.includes(k))) applyBayCheck();
    });
  }, [applyBayCheck, orderId]);

  const openCatalog = async (key, url) => {
    await flushNow();
    const v = vehicle;
    const text = v && v.vin ? v.vin : v && v.plate ? v.plate : "";
    if (text && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(text);
        flash(`${v.vin ? "VIN" : "Plate"} ${text} copied — paste it into the catalog's vehicle search`);
      } catch {
        /* clipboard blocked; the catalog still opens */
      }
    }
    window.open(url, "catalog-" + key, "noopener");
  };

  /* When a walk-in fills in their details on the pad, the new customer lands
     on the car. Adopt that owner onto this ticket automatically so the
     counter doesn't have to re-link it by hand. */
  const draftCustomerId = draft ? draft.customerId : null;
  const draftVehCustomerId = draft && shop.vehicles[draft.vehicleId] ? shop.vehicles[draft.vehicleId].customerId : null;
  useEffect(() => {
    if (!draftCustomerId && draftVehCustomerId) update({ customerId: draftVehCustomerId });
  }, [draftCustomerId, draftVehCustomerId, update]);

  useEffect(() => {
    const cur = draftRef.current;
    if (!cur || !cur.checklist || !cur.checklist.items) return;
    if (cur.status === STATUS.invoiced || cur.status === STATUS.void || cur.status === STATUS.deleted) return;
    const fit = fitChecklistToCar(cur.checklist.items, cfg.checklist, skipServices, {
      off: cur.checklist.off,
      lines: cur.lines,
      prior: priorChecklist(shop.orders, cur.vehicleId, cur.id),
      parts: shop.parts,
    });
    if (fit.items === cur.checklist.items && fit.off.join("|") === (cur.checklist.off || []).join("|")) return;
    update((d) => ({ ...d, checklist: { ...d.checklist, items: fit.items, off: fit.off } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skipServices, draft && draft.vehicleId]);

  if (!draft)
    return (
      <div className="deskBody">
        <p className="emptyNote">That ticket isn't on this device.</p>
      </div>
    );

  const o = draft;
  const customer = shop.customers[o.customerId];
  const vehicle = shop.vehicles[o.vehicleId];
  const vehicles = o.customerId ? vehiclesOf(shop.vehicles, o.customerId) : [];
  /* from the stated concern, the BAR-safe first step (diagnose/inspect) and the
     shop's repair categories that address it */
  const workSuggest = suggestedWork(o.concern, cfg);
  /* the shop's own spec for this engine (entered, learned from past work,
     or filled from MOTOR) comes first; without one, the factory oil spec
     from the owner's manual, when it is unambiguous for this car. The oil
     change prefills quarts and grade from whichever it is. */
  const shopSpec = vehicle ? (findSpec(shop.specs, vehicle) || {}).spec : null;
  const effSpec =
    shopSpec ||
    (oemOil ? { year: vehicle.year, make: vehicle.make, model: vehicle.model, engine: vehicle.engine, oilViscosity: oemOil.grade, oilSpec: oemOil.spec, oilCapacityQt: oemOil.qt, oilFilters: [] } : null);
  const t = orderTotals(o, cfg, customer);
  const rules = rulesFor(o, cfg, customer);
  const locked = o.status === STATUS.invoiced || o.status === STATUS.void || o.status === STATUS.deleted;
  const techs = employees.filter((e) => e.active !== false);
  const payout = orderPayout(o, shop.jobs, cfg.oilPackages, cfg.commission && cfg.commission.split);
  /* the tire size this car was last sold, so the rack opens on it */
  const lastTireSize = (() => {
    if (!o.vehicleId) return "";
    const prior = Object.values(shop.orders)
      .filter((x) => x.vehicleId === o.vehicleId && x.id !== o.id && x.status !== "deleted")
      .sort((a, b) => (b.invoicedAt || b.createdAt) - (a.invoicedAt || a.createdAt));
    for (const x of prior)
      for (const l of x.lines || []) {
        const part = l.partId && shop.parts[l.partId];
        if (part && part.tire && part.size) return part.size;
      }
    return "";
  })();

  /* ---------- lines ---------- */
  const addLine = (kind, extra) => update((d) => ({ ...d, lines: [...d.lines, makeLine(kind, cfg, { id: uid(), ...extra })] }));
  const addLines = (lines) => update((d) => ({ ...d, lines: [...d.lines, ...lines] }));
  const setLine = (id, patch) => update((d) => ({ ...d, lines: d.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));

  /* ---------- vehicle inspection (DVI) ---------- */
  const saveInspection = async (insp) => {
    update((d) => ({ ...d, inspection: insp, history: [...(d.history || []), { at: Date.now(), what: "vehicle inspection saved" }] }));
    await flushNow();
  };
  const addInspectionWork = (recs) => {
    const lines = (recs || []).map((r) =>
      makeLine("labor", cfg, { id: uid(), description: r.label, details: r.note || "", hours: 1, rate: toNum(r.price), unit: "service", job: "Recommended — inspection", techId: o.topTechId || o.techId || null }),
    );
    if (lines.length) addLines(lines);
    setPick(null);
    flash(`Added ${lines.length} recommended item${lines.length === 1 ? "" : "s"} to the estimate`);
  };
  /* Text the customer a link to the inspection report — the color-coded results,
     notes, photos, and recommended work. Reuses the "sign" Edge Function. */
  const textInspection = async () => {
    const insp = o.inspection;
    if (!insp) return;
    if (!customer || !customer.phone) return flash("Add the customer's cell number first.", "out");
    await flushNow();
    flash("Preparing the inspection…");
    const template = cfg.inspection || [];
    const categories = [];
    for (const cat of template) {
      const items = [];
      for (const def of cat.items || []) {
        const it = (insp.items || {})[def.id];
        if (!it || !it.status) continue; // only points that were checked
        const photos = [];
        for (const k of it.photos || []) {
          try {
            const d = await sGet(k);
            if (d) photos.push(d);
          } catch { /* missing media */ }
        }
        items.push({ label: def.label, status: it.status, note: it.note || "", photos });
      }
      if (items.length) categories.push({ name: cat.name, items });
    }
    const payload = {
      kind: "inspection",
      shopName: cfg.shopName,
      shopPhone: cfg.shopPhone,
      number: o.number,
      vehicle: vehicleName(vehicle),
      customer: customerName(customer),
      at: insp.at || Date.now(),
      categories,
      recommendations: inspectionRecommendations(insp, template).map((r) => ({ label: r.label, price: r.price })),
    };
    try {
      const res = await cloud.invoke("sign", { action: "create", orderId: o.id, kind: "inspection", phone: customer.phone, payload });
      if (res && res.sent) flash("Inspection texted to the customer.");
      else if (res && res.link) {
        try {
          await navigator.clipboard.writeText(res.link);
        } catch { /* clipboard blocked */ }
        flash("Texting isn't set up yet — link copied, paste it to the customer.", "out");
      } else flash("Couldn't send.", "out");
    } catch (e) {
      console.error("text inspection failed", e);
      flash("Couldn't send — the shop must be online and set up for texting.", "out");
    }
  };
  const removeLine = (id) => update((d) => ({ ...d, lines: d.lines.filter((l) => l.id !== id) }));
  /* remove every line that belongs to one job/package in a single click */
  const removeJob = (jobName) => update((d) => ({ ...d, lines: d.lines.filter((l) => (l.job || "") !== jobName) }));
  const clearLines = () => {
    if (!o.lines.length) return;
    if (window.confirm("Remove every line from this ticket? This can't be undone.")) update((d) => ({ ...d, lines: [] }));
  };

  /* When the ticket already has a car with no owner (the plate-first
     flow), the customer becomes that car's owner. Otherwise their cars
     come up to choose from. */
  const pickCustomer = async (c) => {
    setPick(null);
    if (vehicle && !vehicle.customerId) {
      await shop.saveVehicle({ ...vehicle, customerId: c.id });
      update({ customerId: c.id });
      return;
    }
    if (vehicle && vehicle.customerId === c.id) {
      update({ customerId: c.id });
      return;
    }
    const vehs = vehiclesOf(shop.vehicles, c.id);
    const v = vehs.length === 1 ? vehs[0] : null;
    update({ customerId: c.id, vehicleId: v ? v.id : o.vehicleId || null });
    if (!vehs.length && !vehicle) setVehEdit({});
  };
  /* Mileage is entered fresh at the counter, so choosing a car doesn't
     prefill it from the car's last visit. */
  const pickVehicle = (id) => {
    update((d) => ({ ...d, vehicleId: id || null }));
  };

  /* Open the right picker for a service-menu button — oil, a filter part
     category, or the canned jobs in that category. Used by the top menu and
     by the concern's suggested-work chips. */
  const openServiceMenu = (m) => {
    if (m.oil) return setPick("oil");
    /* the Tires button opens the tire quote (size → tire → add-ons) */
    if (/^tires?$/i.test(String(m.name || "").trim()) && cfg.tireQuote !== false) return setPick("tireQuote");
    const pc = menuPartCat(m);
    if (pc) {
      setPartCat(pc);
      return setPick("part");
    }
    setJobCat(m.category || m.name);
    setPick("job");
  };
  /* Add a diagnosis/inspection labor line for the stated concern — the
     BAR-safe first step before quoting the repair. */
  const addDiagnosis = (d) =>
    update((cur) => ({ ...cur, lines: [...cur.lines, makeLine("labor", cfg, { id: uid(), description: d.label, hours: d.hours, taxable: false })] }));

  /* Record a phone / verbal authorization (no signature), stamping the total
     the customer approved so we can catch later increases. */
  const recordPhoneAuth = ({ name, contact, advisor, note }) => {
    const at = Date.now();
    const total = orderTotals(draftRef.current, cfg, customer).total;
    update((d) => ({
      ...d,
      auth: { method: "phone", name, contact, advisor, at, total },
      authorizedTotal: total,
      history: [...(d.history || []), { at, what: `authorized by phone — ${name}` }],
    }));
    flash("Phone authorization recorded.");
  };
  /* Work the fleet manager approved ahead of time on the service plan goes
     on without a call. The approval is written under each line; here it is
     also put on the ticket's own record, so the ticket doesn't ask for an
     approval it already has: as added work when the customer had approved
     a total, or as the ticket's authorization when everything on it is
     plan work. Other work on the ticket still needs its own OK. */
  const addPreauthorized = (lines, signer) => {
    const at = Date.now();
    const names = [...new Set(lines.map((l) => l.job))].join(", ");
    update((d) => {
      const next = { ...d, lines: [...d.lines, ...lines], history: [...(d.history || []), { at, what: `fleet service plan: ${names} added, pre-authorized by ${signer.name}` }] };
      const total = orderTotals(next, cfg, customer).total;
      const work = next.lines.filter((l) => l.kind === "part" || l.kind === "labor" || l.kind === "sublet");
      if (d.authorizedTotal != null && isAuthorized(d)) {
        next.reauths = [...(d.reauths || []), { method: "fleet-plan", name: signer.name, contact: signer.email || "", note: `Fleet service plan: ${names}`, at: signer.at || at, priorTotal: d.authorizedTotal || 0, newTotal: total }];
        next.authorizedTotal = total;
      } else if (!isAuthorized(d) && work.every(isPreauthLine)) {
        next.auth = { method: "fleet-plan", name: signer.name, contact: signer.email || "", at: signer.at || at, total };
        next.authorizedTotal = total;
      }
      return next;
    });
    flash(`Added, pre-authorized on the fleet plan: ${names}`);
  };
  /* Record additional approval for work added after the first authorization. */
  const recordReauth = ({ name, contact, advisor, note }) => {
    const at = Date.now();
    const total = orderTotals(draftRef.current, cfg, customer).total;
    update((d) => ({
      ...d,
      reauths: [...(d.reauths || []), { method: "phone", name, contact, advisor, note, at, priorTotal: d.authorizedTotal || 0, newTotal: total }],
      authorizedTotal: total,
      history: [...(d.history || []), { at, what: `additional work authorized — ${name}` }],
    }));
    flash("Additional authorization recorded.");
  };

  /* ---------- status ---------- */
  const moveTo = async (to) => {
    if (to === STATUS.invoiced) await applyBayCheck(); // the bay's last taps go on before it is posted
    const latest = await flushNow();
    /* an oil change can't be posted until the crew is recorded — set it on
       the reminder-sticker screen or in Details */
    if (to === STATUS.invoiced && needsMileage(latest)) {
      setPick("confirmPost");
      return flash("Enter the mileage before posting.", "out");
    }
    if (to === STATUS.invoiced && hasOilChange(latest) && !crewAssigned(latest)) {
      setSticker({ id: latest.id });
      return flash("Assign the advisor, top tech, and pit tech before posting an oil change.", "out");
    }
    /* soft BAR compliance check before posting — flags the common gaps but
       never blocks; the writer can fix or knowingly proceed */
    if (to === STATUS.invoiced) {
      const warns = complianceWarnings(latest, cfg, orderTotals(latest, cfg, customer).total, shop.parts);
      warns.push(...bayWarnings(latest.checklist, cfg.checklist));
      if (warns.length && !window.confirm(`Before posting, note:\n\n• ${warns.join("\n• ")}\n\nPost the invoice anyway?`)) return;
    }
    try {
      const saved = await shop.setStatus(latest, to, customer);
      draftRef.current = saved;
      setDraft(saved);
      /* run the service checklist when an oil change ticket moves to a
         repair order or gets posted, if one hasn't been done yet — but not
         when reopening a posted invoice to fix it (that's a correction) */
      const reopening = latest.status === STATUS.invoiced && to === STATUS.open;
      const oilOnTicket = hasOilChange(saved);
      const needsChecklist =
        !reopening &&
        oilOnTicket &&
        !saved.checklist &&
        cfg.checklistOnOil !== false &&
        /* when techs fill it at the bay, don't pop it at the desk as the
           work starts; still ask at posting if nobody has touched it */
        (to === STATUS.invoiced || (to === STATUS.open && !cfg.bayChecklist));
      /* the reminder sticker pops on both a repair order and a post */
      const stickerNow = !reopening && (to === STATUS.open || to === STATUS.invoiced) && oilOnTicket && cfg.oilSticker !== false && !oilStickerShown.current;
      if (needsChecklist) {
        setPick("checklist");
        /* the sticker also pops here — hold it until the checklist is
           filled so the two don't fight over the screen */
        stickerAfterChecklist.current = stickerNow ? { id: saved.id } : null;
      } else {
        setPick(null);
        if (stickerNow) setSticker({ id: saved.id });
      }
      flash(
        to === STATUS.invoiced
          ? isQuickLube(saved, shop.parts, cfg)
            ? `#${saved.number} sent to the cashier`
            : `Invoice #${saved.number} posted`
          : to === STATUS.open
          ? reopening
            ? `Invoice #${saved.number} reopened to a repair order`
            : `RO #${saved.number} approved`
          : to === STATUS.void
          ? `Invoice #${saved.number} voided`
          : `Back to estimate`,
        to === STATUS.void ? "out" : "in"
      );
    } catch (e) {
      flash(e.message, "out");
    }
  };
  /* Close the checklist modal, and if posting left a reminder sticker
     waiting behind it, print it now. */
  const closeChecklist = () => {
    setPick(null);
    const s = stickerAfterChecklist.current;
    stickerAfterChecklist.current = null;
    if (s) {
      oilStickerShown.current = true; // don't pop it again when this ticket is posted
      setSticker(s);
    }
  };
  const askPost = () => {
    if (!o.lines.some((l) => l.kind !== "note")) return flash("Nothing on the ticket yet", "out");
    setPick("confirmPost");
  };

  const addPayment = async (p) => {
    const at = Date.now();
    update((d) => {
      const payments = [...(d.payments || []), { ...p, id: uid(), at }];
      const bal = orderTotals({ ...d, payments }, cfg, customer).balance;
      return {
        ...d,
        payments,
        paidAt: d.status === STATUS.invoiced && bal <= 0.001 ? at : d.paidAt || null,
        history: [...(d.history || []), { at, what: `paid ${p.method} ${toNum(p.amount).toFixed(2)}` }],
      };
    });
    await flushNow();
    flash("Payment recorded");
  };
  const removePayment = (id) =>
    update((d) => ({
      ...d,
      payments: d.payments.filter((p) => p.id !== id),
      paidAt: null,
      history: [...(d.history || []), { at: Date.now(), what: "payment removed" }],
    }));

  const writerName = (id) => (employees.find((e) => e.id === id) || {}).name;

  /* filters and wipers from MOTOR (Valvoline catalog) onto the car's spec,
     so the oil change picker can recommend the right filter */
  const fillFromMotor = async () => {
    if (!vehicle) return;
    setMotorBusy(true);
    try {
      const r = await motorVehicleFor(vehicle);
      const mv = r && r.vehicle;
      if (!mv || !mv.baseVehicleId) throw new Error((r && r.error) || "This car wasn't found.");
      const f = await motorFilters(mv.baseVehicleId);
      if (f && f.error) throw new Error(f.error);
      if ((r.sample || f.sample) && !DEMO) throw new Error("Vehicle data lookup isn't set up.");
      const en = pickEngine(f.engines, { engineId: mv.engineId, engineText: vehicle.engine });
      if (!en && (f.engines || []).length > 1) throw new Error(`There are ${f.engines.length} engines listed for this car. Set the car's engine (for example "${f.engines[0].description}") and try again.`);
      const found = specFromMotorFilters(f, en);
      const n = found.oilFilters.length + found.airFilters.length + found.cabinFilters.length + found.fuelFilters.length + found.wipers.length;
      if (!n) throw new Error("No Valvoline filters are listed for this car.");
      const cur = findSpec(shop.specs, vehicle);
      const base =
        cur && cur.exact
          ? cur.spec
          : { ...blankSpec(vehicle), source: "motor" };
      await shop.saveSpec(mergeMotorFilters(base, found));
      /* say what came back for the wipers, so a missing size is obvious */
      const sizes = Object.entries(wiperSizes(found));
      const wiperMsg = found.wipers.length
        ? sizes.length
          ? `, wipers ${sizes.map(([side, sz]) => `${side} ${sz}"`).join(" / ")}`
          : (f.parts || []).some((p) => p.type === "wiper" && (p.items || []).some((it) => (it.notes || []).length))
          ? ", wipers found but no size in the notes"
          : ", wipers found but no notes came with them"
        : "";
      flash(`Looked up: oil filter ${found.oilFilters.map((x) => x.number).join(", ") || "none"}${found.airFilters.length ? `, air ${found.airFilters[0].number}` : ""}${found.cabinFilters.length ? `, cabin ${found.cabinFilters[0].number}` : ""}${wiperMsg}`);
    } catch (e) {
      flash(e.message || "Lookup failed", "out");
    } finally {
      setMotorBusy(false);
    }
  };

  /* departments: which ones this ticket's work spans, and other open
     tickets for the same car that could share its receipt */
  const depts = orderDepts(o, shop.parts);
  /* an oil & lube-only ticket gets the quick-lube screen: the lube menu,
     no estimate step, no concern or findings, no signature buttons unless
     the shop requires them */
  const quick = isQuickLube(o, shop.parts, cfg) && !fullView;
  const askSign = !quick || cfg.pmSignature === "required";
  const others = locked ? [] : combinable(o, shop.orders);
  const combine = async () => {
    const x = combineWith;
    setCombineWith(null);
    await flushNow();
    const { into, from } = mergeTickets(draftRef.current, shop.orders[x.id] || x);
    update(() => into);
    await flushNow();
    await shop.saveOrder(from);
    flash(`#${x.number} combined onto this ticket`);
  };

  return (
    <>
      <header className="deskHead">
        <button className="btn ghost" onClick={() => nav.back()}>
          ← Tickets
        </button>
        <h1>{quick && o.status === STATUS.open ? `Oil change #${o.number}` : orderTitle(o)}</h1>
        <span className={`st ${o.status}`}>{quick && o.status === STATUS.open ? "In service" : statusLabel(o.status)}</span>
        {o.status === STATUS.invoiced && (owesBalance(o, t) ? <span className="st due">Balance due</span> : <span className="st paid">Paid</span>)}
        {bayDone && bayDone[o.id] && bayDone[o.id].done && (
          <span className="st ready" title="The tech marked the work completed on the bay screen">
            ✓ Work completed · {fmtTime(bayDone[o.id].at)}
          </span>
        )}
        <div className="grow" />
        <div className="tkActions">
          {!locked && !customer && (
            <button className="btn primary" onClick={() => setPick("customer")}>
              + Customer
            </button>
          )}
          <button className="btn" onClick={async () => (await flushNow(), nav.print(o.id))}>
            Print
          </button>
          <button className="btn" onClick={async () => (await flushNow(), setShowRevs(true))} title="Snapshots of this ticket over time">
            Revisions{revisionCount(o) ? ` (${revisionCount(o)})` : ""}
          </button>
          {hasOilChange(o) && (
            <button className="btn" onClick={() => setSticker({ id: o.id })} title="Print the oil-change reminder sticker">
              Sticker
            </button>
          )}
          {(o.status === STATUS.estimate || o.status === STATUS.open || o.status === STATUS.invoiced) && (customer || vehicle) && (
            <>
              {askSign && (
                <>
              <button className="btn" onClick={async () => (await flushNow(), setSigning(true))}>
                Get signature
              </button>
              <button
                className="btn"
                title="Record a phone or verbal OK when the customer isn't here to sign — BAR requires the authorization on record"
                onClick={() => setPick("phoneauth")}
              >
                By phone
              </button>
              {customer && (
                <button
                  className="btn"
                  title="Text the customer a link to review and sign — for when they left the car"
                  onClick={async () => {
                    const phone = String((customer && customer.phone) || "").replace(/\D/g, "");
                    if (phone.length < 10) return flash("Add a cell number to the customer first.", "out");
                    await flushNow();
                    const isInvoice = o.status === STATUS.invoiced || o.status === STATUS.void;
                    const slot = isInvoice ? "delivery" : "authorization";
                    const payload = {
                      kind: isInvoice ? "invoice" : "estimate",
                      number: o.number,
                      dateText: fmtDate(o.invoicedAt || o.createdAt),
                      shopName: cfg.shopName,
                      shopAddress: cfg.shopAddress,
                      shopPhone: cfg.shopPhone,
                      customerName: customerName(customer),
                      customerPhone: fmtPhone(customer.phone),
                      vehicleName: vehicleName(vehicle),
                      vehicleSub: vehicle ? [vehicle.engine, vehicle.plate].filter(Boolean).join(" · ") : "",
                      concern: o.concern || "",
                      lines: (o.lines || [])
                        .filter((l) => l.kind !== "note" || l.description)
                        .map((l) => ({
                          label: (l.job && l.job !== l.description ? l.job + ": " : "") + (l.description || l.job || l.kind),
                          sub: l.kind === "labor" ? `${l.hours || 0} hr` : l.kind === "part" && Number(l.qty) > 1 ? `× ${l.qty}` : "",
                          amount: lineAmount(l),
                          discount: l.kind === "discount",
                        })),
                      subtotal: t.subtotal,
                      taxLabel: `Sales tax${t.taxRate ? ` (${t.taxRate}%)` : ""}`,
                      tax: t.tax,
                      total: t.total,
                      balance: isInvoice && owesBalance(o, t) ? t.balance : 0,
                      statement: isInvoice ? cfg.invoiceFooter || "" : cfg.authorizationText || "",
                      heading: isInvoice ? "Please review and sign for your vehicle" : "Please review and approve this estimate",
                    };
                    try {
                      const res = await cloud.invoke("sign", { action: "create", orderId: o.id, slot, phone: customer.phone, payload });
                      if (res && res.sent) flash("Texted to the customer to sign.");
                      else if (res && res.link) {
                        try {
                          await navigator.clipboard.writeText(res.link);
                        } catch {
                          /* clipboard blocked */
                        }
                        flash("Texting isn't set up yet — link copied, paste it to the customer.", "out");
                      } else flash("Couldn't send.", "out");
                    } catch (e) {
                      console.error("text to sign failed", e);
                      flash("Couldn't send — the shop must be online and set up for texting.", "out");
                    }
                  }}
                >
                  Text to sign
                </button>
              )}
              <button
                className="btn"
                onClick={async () => {
                  await flushNow();
                  await sSet(SIGNREQ_KEY, { orderId: o.id, at: Date.now() });
                  flash("Sent to the signature pad");
                }}
                title="Show this on a tablet running the Signature pad"
              >
                Send to pad
              </button>
                </>
              )}
              {(cfg.bays || []).length > 0 && (
                <select
                  className="btn"
                  value=""
                  title="Show this car's work on a bay display"
                  onChange={async (e) => {
                    const bay = (cfg.bays || []).find((b) => b.id === e.target.value);
                    if (!bay) return;
                    await flushNow();
                    /* a car is in one bay at a time — clear it off any other
                       bay before parking it on this one */
                    for (const b of cfg.bays || []) {
                      if (b.id === bay.id) continue;
                      const cur = await sGet(bayReqKey(b.id), null);
                      if (cur && cur.orderId === o.id) await sSet(bayReqKey(b.id), { orderId: null, at: Date.now() });
                    }
                    await sSet(bayReqKey(bay.id), { orderId: o.id, at: Date.now() });
                    flash(`Sent to ${bay.name}`);
                    e.target.value = "";
                  }}
                >
                  <option value="">Send to bay…</option>
                  {(cfg.bays || []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}
              {customer && (
                <button
                  className="btn"
                  onClick={async () => {
                    await sSet(INFOREQ_KEY, { customerId: customer.id, at: Date.now() });
                    flash("Sent the info form to the tablet");
                  }}
                  title="Ask the customer to verify or update their contact info on the tablet"
                >
                  Verify info
                </button>
              )}
              {customer && (
                <button className="btn" onClick={() => setShowQR(true)} title="Show the customer a QR to their receipts in the portal">
                  Receipt QR
                </button>
              )}
            </>
          )}
          {o.status === STATUS.estimate && (
            <button className="btn" onClick={() => moveTo(STATUS.open)}>
              Approve → Repair order
            </button>
          )}
          {o.status === STATUS.open && !quick && (
            <button className="btn ghost" onClick={() => moveTo(STATUS.estimate)}>
              Back to estimate
            </button>
          )}
          {(o.status === STATUS.estimate || o.status === STATUS.open) && (
            <button className="btn primary" onClick={askPost}>
              {quick ? "Send to cashier" : "Post invoice"}
            </button>
          )}
          {o.status !== STATUS.void && o.status !== STATUS.estimate && owesBalance(o, t) && (
            <button className="btn primary" onClick={() => setPick("pay")}>
              Take payment
            </button>
          )}
          {o.status === STATUS.invoiced && (
            <button className="btn" onClick={() => setPick("coupon")} title="Apply a coupon the customer showed at the counter">
              Add coupon
            </button>
          )}
          {o.status === STATUS.invoiced && (o.vehicleId || o.customerId) && (
            <button className="btn" onClick={() => setPick("warrantyFrom")} title="The customer is back about this work: start a new ticket that redoes it at no charge">
              Warranty job
            </button>
          )}
          {o.status === STATUS.invoiced && (
            <button className="btn ghost" onClick={() => setPick("confirmReopen")} title="Reopen this invoice to a repair order to fix it, then post again">
              Back to repair order
            </button>
          )}
          {o.status === STATUS.invoiced && (
            <button className="btn danger" onClick={() => setPick("confirmVoid")}>
              Void
            </button>
          )}
          {(o.status === STATUS.estimate || o.status === STATUS.open || o.status === STATUS.void) && (
            <button className="btn danger" onClick={() => setPick("confirmDelete")} title={o.status === STATUS.void ? "Remove this voided receipt from the lists" : undefined}>
              Delete
            </button>
          )}
        </div>
      </header>

      <div className={`deskBody tk ${locked ? "readonly" : ""}`}>
        <div>
          {locked && (
            <div className="warnBox" style={{ marginBottom: 14 }}>
              {o.status === STATUS.deleted && o.mergedInto
                ? `This ticket was combined into #${(shop.orders[o.mergedInto] || {}).number || "another ticket"}, so it goes on that receipt.`
                : o.status === STATUS.deleted
                ? `This ticket was deleted ${fmtDateTime(o.deletedAt)}.`
                : o.status === STATUS.void
                ? `This invoice was voided ${fmtDateTime(o.voidedAt)}. It stays on file; nothing on it can change.`
                : `Posted ${fmtDateTime(o.invoicedAt)}. Lines are locked, but you can still add a coupon. To change anything else, use Back to repair order, fix it, and post again — the number stays the same.`}
            </div>
          )}
          <FleetPlanBanner shop={shop} cfg={cfg} order={o} customer={customer} vehicle={vehicle} spec={shopSpec} locked={locked} onAdd={addPreauthorized} />
          {!locked && needsReauth(o, t.total) && (
            <div className="warnBox reauthBox" style={{ marginBottom: 14 }}>
              <span>
                The total is now <strong>{fmtMoney(t.total)}</strong>, above the <strong>{fmtMoney(o.authorizedTotal)}</strong> the customer approved. BAR requires the
                customer's OK for the added work before it's done.
              </span>
              <button className="btn tiny" onClick={() => setPick("reauth")}>
                Record approval
              </button>
            </div>
          )}
          {depts.length > 1 && !locked && (
            <div className="deptBar" style={{ marginBottom: 14 }}>
              <span>
                One receipt for {depts.map(deptLabel).join(" + ")}. This ticket shows on each department's page.
              </span>
            </div>
          )}
          {others.map((x) => (
            <div key={x.id} className="deptBar combine" style={{ marginBottom: 14 }}>
              <span>
                This car also has {x.status === STATUS.estimate ? "estimate" : "repair order"} <strong>#{x.number}</strong> open
                {(() => {
                  const ds = orderDepts(x, shop.parts);
                  return ds.length ? ` (${ds.map(deptLabel).join(" + ")})` : "";
                })()}
                .
              </span>
              <span className="rowActs">
                <button className="btn tiny" onClick={() => nav.openOrder(x.id)}>
                  Open it
                </button>
                <button className="btn tiny primary" onClick={() => setCombineWith(x)}>
                  Combine onto one receipt
                </button>
              </span>
            </div>
          ))}
          {isFleet(customer) && (
            <div className="fleetBar" style={{ marginBottom: 14 }}>
              <span>
                🏢 Fleet account: <strong>{fleetName(customer)}</strong> — automatic discounts apply. Take payment with <strong>On account</strong> to bill it.
              </span>
            </div>
          )}

          <div className="tkWho">
            <div className="card">
              {customer ? (
                <>
                  <div className="cardHead">
                    <h3>Customer</h3>
                    {!locked && (
                      <span className="rowBtns">
                        <button className="btn tiny" onClick={() => setCustEdit(true)}>
                          Edit
                        </button>
                        <button className="btn tiny" onClick={() => setPick("customer")}>
                          Change
                        </button>
                      </span>
                    )}
                  </div>
                  <div className="whoName">
                    <button className="linkish" style={{ color: "inherit", textDecoration: "none" }} onClick={() => nav.openCustomer(customer.id)}>
                      {customerName(customer)}
                    </button>
                  </div>
                  <div className="whoSub">
                    {[customer.company && customer.first ? customer.company : "", fmtPhone(customer.phone), customer.email].filter(Boolean).join(" · ")}
                    {customer.taxExempt ? " · Tax exempt" : ""}
                    {customer.notes ? <div style={{ color: "var(--signal)" }}>{customer.notes}</div> : null}
                  </div>
                </>
              ) : (
                <div className="rowBtns" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                  <button className="pick" onClick={() => setPick("customer")} disabled={locked}>
                    + Add the customer, or connect an existing one
                  </button>
                  {vehicle && !locked && (
                    <button
                      className="btn"
                      title="The customer fills in their own name, phone, and address on the signature tablet; it links to this car"
                      onClick={async () => {
                        await flushNow();
                        await sSet(INTAKEREQ_KEY, { orderId: o.id, at: Date.now() });
                        flash("Sent to the pad — hand the tablet to the customer.");
                      }}
                    >
                      Add info on pad
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="card">
              <div className="cardHead">
                <h3>Vehicle</h3>
                {!locked && (
                  <span className="rowBtns">
                    {vehicle && (
                      <button className="btn tiny" onClick={() => setVehEdit(vehicle)}>
                        Edit
                      </button>
                    )}
                    <button className="btn tiny" onClick={() => setVehEdit({})}>
                      {vehicle ? "Different car" : "Add car"}
                    </button>
                  </span>
                )}
              </div>
              {!o.customerId && !vehicle ? (
                <p className="muted" style={{ margin: 0 }}>
                  No car on this ticket.
                </p>
              ) : (
                <>
                  {vehicles.length > 1 && !locked && (
                    <select className="search" style={{ width: "100%", marginBottom: 10, minWidth: 0 }} value={o.vehicleId || ""} onChange={(e) => pickVehicle(e.target.value)}>
                      <option value="">— which vehicle? —</option>
                      {vehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          {vehicleName(v)} {v.plate ? `· ${v.plate}` : ""}
                        </option>
                      ))}
                    </select>
                  )}
                  {vehicle ? (
                    <>
                      <div className="whoName">{vehicleName(vehicle)}</div>
                      <div className="whoSub">
                        {[vehicle.engine, vehicle.color, vehicle.plate, vehicle.vin].filter(Boolean).join(" · ")}
                        {vehicle.notes ? <div style={{ color: "var(--signal)" }}>{vehicle.notes}</div> : null}
                      </div>
                      {FEED_ON && (
                      <div className="motorLinkRow">
                        {vehicle.motor && vehicle.motor.baseVehicleId ? (
                          <span className={`motorChip ${vehicle.motor.sample ? "sample" : ""}`} title={`Base vehicle ${vehicle.motor.baseVehicleId}${vehicle.motor.engineId ? `, engine ${vehicle.motor.engineId}` : ""}`}>
                            ✓ Linked: {[vehicle.motor.year, vehicle.motor.make, vehicle.motor.model, vehicle.motor.engine].filter(Boolean).join(" ")}
                          </span>
                        ) : (
                          <span className="muted" style={{ fontSize: 12 }}>Not linked to vehicle data</span>
                        )}
                        {!locked && (
                          <button className="btn tiny ghost" onClick={() => setPick("motorLink")}>
                            {vehicle.motor && vehicle.motor.baseVehicleId ? "Change" : "Link vehicle data"}
                          </button>
                        )}
                      </div>
                      )}
                    </>
                  ) : (
                    <p className="muted" style={{ margin: 0 }}>
                      {vehicles.length ? "Choose one above." : "No vehicles on file — add one."}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="card" style={{ marginTop: 14 }}>
            {!locked && (
              <div className="addBar">
                {(quick ? lubeMenu(cfg.serviceMenu) : cfg.serviceMenu || []).map((m) => (
                  <button key={m.id} className={`btn tiny ${m.color === "green" ? "menuGreen" : "menuRed"}`} onClick={() => openServiceMenu(m)}>
                    {m.name}
                  </button>
                ))}
                <button
                  className="btn tiny ghost"
                  onClick={() => {
                    setJobCat("");
                    setPick("job");
                  }}
                  title="Every canned job, whatever its category"
                >
                  All jobs
                </button>
                {!quick && cfg.tireQuote !== false && (
                  <button className="btn tiny primary" onClick={() => setPick("tireQuote")} title="Build a tire estimate: size, tire, how many, add-ons">
                    🛞 Tire quote
                  </button>
                )}
                {!quick && cfg.tireQuote !== false && (
                  <button className="btn tiny" onClick={() => setPick("rotation")} title="Add a tire rotation and see rotation history, next-due, and road-hazard compliance">
                    🔄 Rotation
                  </button>
                )}
                {(!quick || fullView) && (
                  <button className="btn tiny" onClick={() => setPick("warranty")} title="Redo earlier work free under warranty: pick the invoice and what is being redone">
                    🛡 Warranty job
                  </button>
                )}
              </div>
            )}
            {!locked && (
              <div className="addBar" style={{ paddingTop: 6, marginBottom: 14 }}>
                {!quick && CATALOGS.filter(([k]) => cfg.catalogs && cfg.catalogs[k]).map(([k, label, url]) => (
                  <button key={k} className="btn tiny" onClick={() => openCatalog(k, url)} title={`Open ${label} in a new tab`}>
                    {label} ↗
                  </button>
                ))}
                <button
                  className="btn tiny"
                  onClick={() => {
                    setPartCat("");
                    setPick("part");
                  }}
                >
                  + Part
                </button>
                {!quick && (
                  <>
                <button className="btn tiny" onClick={() => addLine("labor", { techId: o.topTechId || o.techId || null })}>
                  + Labor
                </button>
                {FEED_ON && (
                <button className="btn tiny" onClick={() => setPick("motor")} title="Look up labor times for this vehicle and add them">
                  🔧 Labor guide
                </button>
                )}
                  </>
                )}
                <button className="btn tiny" onClick={() => setPick("serviceReview")} title="What maintenance is due for this vehicle, and what's already been done">
                  🗓 Service review
                </button>
                {!quick && (
                  <>
                {FEED_ON && (
                <button className="btn tiny" onClick={() => setPick("motorRef")} title="Browse data for this vehicle — fluids, specs, parts, procedures, TSBs, wiring">
                  📚 Vehicle data
                </button>
                )}
                <button className="btn tiny" onClick={() => addLine("sublet")}>
                  + Sublet
                </button>
                  </>
                )}
                <button className="btn tiny" onClick={() => addLine("fee")}>
                  + Fee
                </button>
                <button className="btn tiny" onClick={() => setPick("coupon")}>
                  Coupon
                </button>
                <button className="btn tiny" onClick={() => addLine("note")}>
                  + Note
                </button>
                <button className="btn tiny" onClick={() => setPick("checklist")} title="The walk-around checklist, filled from the keyboard">
                  Checklist
                </button>
                {(quick || fullView) && (
                  <button className="btn tiny ghost" style={{ marginLeft: "auto" }} onClick={() => setFullView(!fullView)} title="Quick lube shows only oil change and fluid tools">
                    {fullView ? "Quick lube view" : "Show all tools"}
                  </button>
                )}
                {o.lines.length > 0 && (
                  <button className="btn tiny danger" style={{ marginLeft: quick || fullView ? 0 : "auto" }} onClick={clearLines} title="Remove every line and start over">
                    Clear all
                  </button>
                )}
              </div>
            )}
            {!quick && (
              <>
            <div className="cardHead" style={{ marginBottom: 6 }}>
              <h3 style={{ fontSize: 14 }}>Customer states (prints on the ticket)</h3>
              {!locked && (
                <span className="rowBtns">
                  <button
                    className="btn tiny"
                    title="Send to the signature tablet for the customer to pick what's wrong themselves"
                    onClick={async () => {
                      await flushNow();
                      await sSet(SYMPTOMREQ_KEY, { orderId: o.id, at: Date.now() });
                      flash("Sent to the tablet — hand it to the customer.");
                    }}
                  >
                    Ask on pad
                  </button>
                  <button className="btn tiny primary" onClick={() => setPick("symptom")} title="Build the concern from a guided list of symptoms, in plain language">
                    Symptom builder
                  </button>
                </span>
              )}
            </div>
            <textarea
              className="ta"
              value={o.concern || ""}
              onChange={(e) => update({ concern: e.target.value })}
              placeholder="Grinding noise from the front when braking…"
              readOnly={locked}
            />
            {!locked && (workSuggest.diagnostics.length > 0 || workSuggest.menu.length > 0) && (
              <div className="workSuggest">
                <div className="workSuggestHd">Add the work to fix it</div>
                {workSuggest.diagnostics.length > 0 && (
                  <div className="workSuggestRow">
                    <span className="workSuggestLbl">Start with</span>
                    {workSuggest.diagnostics.map((d) => {
                      const added = (o.lines || []).some((l) => l.kind === "labor" && String(l.description || "").toLowerCase() === d.label.toLowerCase());
                      return (
                        <button key={d.label} className="btn tiny" disabled={added} onClick={() => addDiagnosis(d)} title={`${d.hours} hr at your labor rate`}>
                          {added ? "✓ " : "+ "}
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                {workSuggest.menu.length > 0 && (
                  <div className="workSuggestRow">
                    <span className="workSuggestLbl">Repair</span>
                    {workSuggest.menu.map((m) => (
                      <button key={m.id || m.name} className="btn tiny" onClick={() => openServiceMenu(m)}>
                        {m.name} ↗
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="cardHead" style={{ margin: "14px 0 6px" }}>
              <h3 style={{ fontSize: 14 }}>Inspection findings (prints on the ticket)</h3>
              {!locked && (
                <button className="btn tiny primary" onClick={() => setPick("fix")} title="Document what you found after inspecting the car, tied to the concern">
                  Fix builder
                </button>
              )}
            </div>
            <textarea
              className="ta"
              value={o.findings || ""}
              onChange={(e) => update({ findings: e.target.value })}
              placeholder="What the inspection found and what's recommended — the Fix builder writes this for you…"
              readOnly={locked}
            />

              </>
            )}

            <div className="tkLines">
              <table className="lines">
                <thead>
                  <tr>
                    <th style={{ width: 70 }}>Type</th>
                    <th style={{ width: 150 }}>Part # / Tech</th>
                    <th>Description</th>
                    <th className="r" style={{ width: 80 }}>
                      Qty / Hrs
                    </th>
                    <th className="r" style={{ width: 100 }}>
                      Each / Rate
                    </th>
                    <th style={{ width: 44, textAlign: "center" }}>Tax</th>
                    <th className="r" style={{ width: 100 }}>
                      Amount
                    </th>
                    <th style={{ width: 36 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {o.lines.length === 0 && (
                    <tr>
                      <td colSpan={8} className="emptyNote">
                        Nothing on the ticket yet. Add a canned job, a part, or labor below.
                      </td>
                    </tr>
                  )}
                  {o.lines.map((l, i) => (
                    <LineRow
                      key={l.id}
                      l={l}
                      prev={o.lines[i - 1]}
                      rules={rules}
                      techs={techs}
                      locked={locked}
                      set={(patch) => setLine(l.id, patch)}
                      remove={() => removeLine(l.id)}
                      removeJob={removeJob}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {/* specs sit under the line builder, so the ticket itself comes first */}
          {vehicle && (
            <SpecsCard
              vehicle={vehicle}
              shop={shop}
              cfg={cfg}
              locked={locked}
              oemOil={oemOil}
              onMotor={fillFromMotor}
              motorBusy={motorBusy}
              onEdit={() => setSpecEdit(true)}
              onAdd={() => setPick("oil")}
            />
          )}
          {vehicle && oemV && (
            <OemSpecsCard
              view={oemV}
              vehicle={vehicle}
              oil={shopSpec ? null : oemOil}
              onPick={(patch) => shop.saveVehicle({ ...vehicle, oem: { ...(vehicle.oem || {}), ...patch } })}
            />
          )}
          <VisitHistory shop={shop} order={o} vehicle={vehicle} customer={customer} nav={nav} />
        </div>

        <div className="stack">
          <div className="card">
            <div className="totals">
              <div>
                <span>Parts</span>
                <Money v={t.parts} />
              </div>
              <div>
                <span>Labor</span>
                <Money v={t.labor} />
              </div>
              {t.sublet > 0 && (
                <div>
                  <span>Sublet</span>
                  <Money v={t.sublet} />
                </div>
              )}
              {t.fees > 0 && (
                <div>
                  <span>Fees</span>
                  <Money v={t.fees} />
                </div>
              )}
              <div>
                <span>Shop supplies{rules.suppliesPct && !o.noSupplies ? ` (${rules.suppliesPct}% of labor)` : ""}</span>
                <Money v={t.supplies} />
              </div>
              {t.discounts > 0 && (
                <div>
                  <span>Discounts</span>
                  <Money v={-t.discounts} />
                </div>
              )}
              <div>
                <span>
                  Tax {t.taxRate}% on <Money v={t.taxable} />
                </span>
                <Money v={t.tax} />
              </div>
              {warrantyValue(o) > 0 && (
                <div className="muted" title="What the warranty covered on this ticket: what the work cost the first time, less anything charged for it now.">
                  <span>Covered by warranty</span>
                  <Money v={warrantyValue(o)} />
                </div>
              )}
              <div className="grand">
                <span>Total</span>
                <Money v={t.total} />
              </div>
              {t.paid !== 0 && (
                <div>
                  <span>Paid</span>
                  <Money v={-t.paid} />
                </div>
              )}
              {(t.paid !== 0 || o.status === STATUS.invoiced) && (
                <div className={`bal ${owesBalance(o, t) ? "" : "ok"}`}>
                  <span>Balance</span>
                  {owesBalance(o, t) ? <Money v={t.balance} /> : <span>Settled</span>}
                </div>
              )}
            </div>
            {o.status !== STATUS.void && o.status !== STATUS.estimate && (
              <div className="rowBtns" style={{ marginTop: 12 }}>
                <button className="btn tiny primary" onClick={() => setPick("pay")}>
                  {o.status === STATUS.open && !quick ? "Take deposit" : "Take payment"}
                </button>
              </div>
            )}
            {(o.payments || []).length > 0 && (
              <ul className="payList" style={{ marginTop: 12 }}>
                {o.payments.map((p) => (
                  <li key={p.id}>
                    <span>
                      {paymentDesc(p)} · {fmtDateTime(p.at)}
                    </span>
                    <span>
                      <Money v={p.amount} />
                      {o.status !== STATUS.void && (
                        <button className="lineX" title="Remove this payment" onClick={() => removePayment(p.id)}>
                          ✕
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card">
            <div className="cardHead">
              <h3>Details</h3>
            </div>
            <div className="fldRow">
              <Field label="Advisor (computer, upsell)">
                <select value={o.advisorId || o.writerId || ""} onChange={(e) => update({ advisorId: e.target.value || null, writerId: e.target.value || null })} disabled={locked}>
                  <option value="">—</option>
                  {techs.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Top tech (hood)">
                <select value={o.topTechId || o.techId || ""} onChange={(e) => update({ topTechId: e.target.value || null, techId: e.target.value || null })} disabled={locked}>
                  <option value="">—</option>
                  {techs.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Pit tech (under car)">
                <select value={o.pitTechId || ""} onChange={(e) => update({ pitTechId: e.target.value || null })} disabled={locked}>
                  <option value="">—</option>
                  {techs.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {payout.total > 0 && (
              <p className="commReadout">
                Commission on this ticket: <strong>{fmtMoney(payout.total)}</strong>
                <span className="muted">
                  {" "}
                  — Advisor {fmtMoney(payout.advisor)} · Top {fmtMoney(payout.top)} · Pit {fmtMoney(payout.pit)}
                </span>
              </p>
            )}
            <div className="fldRow">
              {/* oil changes take one mileage reading; in/out is for jobs that keep the car */}
              {hasOilChange(o) ? (
                <Field label="Mileage">
                  <Num value={o.mileageIn} onChange={(v) => update({ mileageIn: v })} readOnly={locked} />
                </Field>
              ) : (
                <>
                  <Field label="Mileage in">
                    <Num value={o.mileageIn} onChange={(v) => update({ mileageIn: v })} readOnly={locked} />
                  </Field>
                  <Field label="Mileage out">
                    <Num value={o.mileageOut} onChange={(v) => update({ mileageOut: v })} readOnly={locked} />
                  </Field>
                </>
              )}
            </div>
            <label className="fld inline">
              <input type="checkbox" checked={!!o.noSupplies} onChange={(e) => update({ noSupplies: e.target.checked })} disabled={locked} />
              <span>No shop supplies charge on this ticket</span>
            </label>
            <Field label="Internal notes (never printed)">
              <textarea className="ta" value={o.notes || ""} onChange={(e) => update({ notes: e.target.value })} readOnly={locked} />
            </Field>
          </div>

          <ChecklistCard order={o} locked={locked} onOpen={() => setPick("checklist")} />

          <InspectionCard order={o} onOpen={() => setPick("inspection")} onSend={textInspection} />

          <div className="card">
            <div className="cardHead">
              <h3>History</h3>
            </div>
            <ul className="histList">
              {(o.history || []).map((h, i) => (
                <li key={i}>
                  {fmtDateTime(h.at)} — {h.what}
                </li>
              ))}
              {o.writerId && <li>Writer: {writerName(o.writerId)}</li>}
            </ul>
          </div>
        </div>
      </div>

      {pick === "customer" && <CustomerPicker shop={shop} cfg={cfg} onPick={pickCustomer} onClose={() => setPick(null)} />}
      {signing && <OrderSign order={o} shop={shop} cfg={cfg} flash={flash} onDone={() => setSigning(false)} />}
      {showQR && <PortalQR customer={customer} cfg={cfg} onClose={() => setShowQR(false)} />}
      {sticker && shop.orders[sticker.id] && (
        <Sticker
          order={shop.orders[sticker.id]}
          cfg={cfg}
          vehicle={shop.vehicles[shop.orders[sticker.id].vehicleId]}
          employees={techs}
          requireCrew={hasOilChange(shop.orders[sticker.id])}
          onAssign={(patch) => update((dd) => (dd.id === sticker.id ? { ...dd, ...patch } : dd))}
          onClose={() => setSticker(null)}
          onSave={({ months, miles, mileage }) => {
            const ord = shop.orders[sticker.id];
            const v = ord && shop.vehicles[ord.vehicleId];
            /* remember the interval on the car so its next visit defaults to it */
            if (v) shop.saveVehicle({ ...v, reminderMonths: months || null, reminderMiles: miles || null });
            /* the mileage is saved on the ticket as it's typed (onAssign); this
               is a fallback for the case where it somehow wasn't */
            if (mileage && ord && !ord.mileageOut && !ord.mileageIn) update((dd) => (dd.id === ord.id ? { ...dd, mileageIn: Number(mileage) } : dd));
          }}
        />
      )}
      {showRevs && (
        <RevisionsModal
          order={o}
          onClose={() => setShowRevs(false)}
          onSave={(note) => {
            update((d) => withRevision(d, makeRevision(d, cfg, customer, note)));
            flash("Revision saved");
          }}
        />
      )}
      {specEdit && vehicle && (
        <SpecForm
          vehicle={vehicle}
          initial={(findSpec(shop.specs, vehicle) || {}).spec}
          onClose={() => setSpecEdit(false)}
          onSave={async (sp) => {
            await shop.saveSpec(sp);
            setSpecEdit(false);
            flash("Specs saved for this engine");
          }}
        />
      )}
      {custEdit && customer && (
        <CustomerForm
          initial={customer}
          cfg={cfg}
          onClose={() => setCustEdit(false)}
          onSave={async (c) => {
            await shop.saveCustomer(c);
            setCustEdit(false);
          }}
        />
      )}
      {vehEdit && (
        <VehicleForm
          cfg={cfg}
          shop={shop}
          initial={vehEdit.id ? vehEdit : null}
          customerId={o.customerId || null}
          onClose={() => setVehEdit(null)}
          onSave={async (v) => {
            const saved = await shop.saveVehicle(v);
            setVehEdit(null);
            if (!vehEdit.id || o.vehicleId === saved.id) pickVehicle(saved.id, saved);
          }}
        />
      )}
      {pick === "part" && (
        <PartPicker
          shop={shop}
          category={partCat}
          suggested={
            partCat
              ? [
                  ...new Set([
                    ...matchFilter(shop.parts, specNumbersFor(shopSpec, partCat)),
                    ...(/wiper/i.test(partCat) ? wipersBySize(shop.parts, Object.values(wiperSizes(shopSpec))) : []),
                  ]),
                ]
              : []
          }
          onClose={() => setPick(null)}
          onPick={(p) => {
            addLine("part", {
              partId: p.id,
              number: p.number,
              description: p.tire && p.size && !String(p.description || "").includes(p.size) ? `${p.description} ${p.size}`.trim() : p.description,
              price: toNum(p.price),
              cost: toNum(p.cost),
              taxable: p.taxable === false ? false : null,
            });
            setPick(null);
          }}
          onTyped={(text) => {
            addLine("part", { description: text });
            setPick(null);
          }}
        />
      )}
      {pick === "coupon" && (
        <CouponPicker
          shop={shop}
          order={o}
          onClose={() => setPick(null)}
          onApply={(coupon, amount) => {
            addLine("discount", { description: coupon.name || coupon.code, qty: 1, price: amount, couponId: coupon.id, couponCode: coupon.code });
            setPick(null);
            flash(`${coupon.code} applied`);
          }}
        />
      )}
      {pick === "symptom" && (
        <ConcernBuilder
          cfg={cfg}
          value={o.concern}
          onClose={() => setPick(null)}
          onSave={(text) => update({ concern: text })}
        />
      )}
      {pick === "phoneauth" && (
        <AuthPhoneModal
          customer={customer}
          advisorName={(employees.find((e) => e.id === (o.advisorId || o.writerId)) || {}).name || ""}
          onClose={() => setPick(null)}
          onSave={(rec) => {
            recordPhoneAuth(rec);
            setPick(null);
          }}
        />
      )}
      {pick === "reauth" && (
        <AuthPhoneModal
          reauth
          customer={customer}
          advisorName={(employees.find((e) => e.id === (o.advisorId || o.writerId)) || {}).name || ""}
          onClose={() => setPick(null)}
          onSave={(rec) => {
            recordReauth(rec);
            setPick(null);
          }}
        />
      )}
      {pick === "fix" && (
        <FixBuilder
          cfg={cfg}
          concern={o.concern}
          onClose={() => setPick(null)}
          onSave={({ finding, labor }) =>
            update((d) => {
              const next = { ...d, findings: addFinding(d.findings, finding) };
              if (labor) next.lines = [...d.lines, makeLine("labor", cfg, { id: uid(), description: labor.description, hours: labor.hours, taxable: false, techId: d.topTechId || d.techId || null })];
              return next;
            })
          }
        />
      )}
      {pick === "motorLink" && vehicle && (
        <MotorLink
          vehicle={vehicle}
          flash={flash}
          onClose={() => setPick(null)}
          onSave={async (link) => {
            await shop.saveVehicle({ ...vehicle, motor: link });
            setPick(null);
            flash(`Linked: ${[link.year, link.make, link.model].filter(Boolean).join(" ")}`);
          }}
        />
      )}
      {pick === "tireQuote" && (
        <TireQuote
          shop={shop}
          cfg={cfg}
          order={o}
          customer={customer}
          vehicle={vehicle}
          flash={flash}
          onClose={() => setPick(null)}
          onAdd={async (lines, { size, sign }) => {
            addLines(lines.map((l) => (l.kind === "labor" ? { ...l, techId: o.topTechId || o.techId || null } : l)));
            if (size && vehicle && vehicle.tireSize !== size) shop.saveVehicle({ ...vehicle, tireSize: size });
            setPick(null);
            flash("Tires added to the estimate");
            if (sign) {
              await flushNow();
              setSigning(true);
            }
          }}
        />
      )}
      {pick === "warranty" && (
        <WarrantyBuilder
          shop={shop}
          cfg={cfg}
          order={o}
          onClose={() => setPick(null)}
          onAdd={(lines, { reason, miles }) => {
            update((d) => ({
              ...d,
              lines: [...d.lines, ...lines],
              concern: d.concern || reason || "",
              mileageIn: miles && !toNum(d.mileageIn) && !toNum(d.mileageOut) ? miles : d.mileageIn,
            }));
            setPick(null);
            flash("Warranty work added");
          }}
        />
      )}
      {pick === "warrantyFrom" && (
        <WarrantyBuilder
          shop={shop}
          cfg={cfg}
          from={o}
          onClose={() => setPick(null)}
          onAdd={async (lines, { reason, miles, from }) => {
            setPick(null);
            /* a new ticket for the return visit; the posted invoice is left as it is */
            const made = await shop.createOrder({ customerId: from.customerId || null, vehicleId: from.vehicleId || null, dept: from.dept || null, status: startStatus(from.dept, cfg), lines });
            if (reason || miles) await shop.saveOrder({ ...made, concern: reason || "", mileageIn: miles || "" });
            nav.openOrder(made.id);
            flash(`Warranty ticket #${made.number} started`);
          }}
        />
      )}
      {pick === "rotation" && (
        <RotationBuilder
          shop={shop}
          cfg={cfg}
          order={o}
          onClose={() => setPick(null)}
          onAdd={(line) => {
            addLines([{ ...line, techId: o.topTechId || o.techId || null }]);
            flash("Tire rotation added");
          }}
        />
      )}
      {pick === "oil" && (
        <OilChangePicker
          cfg={cfg}
          shop={shop}
          spec={effSpec}
          onClose={() => setPick(null)}
          onAdd={(lines, pkg) => {
            addLines(lines.map((l) => (l.kind === "labor" ? { ...l, techId: o.topTechId || o.techId || null } : l)));
            /* an oil change is the moment to review what else is due — pop the
               service review, then fall through to the walk-around checklist */
            checklistAfterReview.current = (o.status === STATUS.open || o.status === STATUS.estimate) && !o.checklist && cfg.checklistOnOil !== false && !cfg.bayChecklist;
            /* after the walk-around checklist, go straight to the reminder-
               sticker screen to record the mileage, the crew, and print */
            stickerAfterChecklist.current = checklistAfterReview.current && cfg.oilSticker !== false ? { id: o.id } : null;
            setPick(cfg.serviceReviewOnOil === false ? (checklistAfterReview.current ? "checklist" : null) : "serviceReview");
            flash(`${pkg.name} added`);
          }}
        />
      )}
      {pick === "job" && (
        <JobPicker
          shop={shop}
          cfg={cfg}
          category={jobCat}
          lastTireSize={lastTireSize}
          onClose={() => setPick(null)}
          onPick={(j, count, tire) => {
            /* a job with its own warranty (lifetime pads) stamps the promise on its lines as sold */
            let lines = stampJobWarranty(jobLines(j, cfg, shop.parts, uid, count), j).map((l) => (l.kind === "labor" ? { ...l, techId: o.topTechId || o.techId || null } : l));
            if (tire) {
              /* the chosen tire becomes the job's tire line: replaces a
                 placeholder "Tire" part with no inventory link, else is added */
              const tireLine = makeLine("part", cfg, {
                id: uid(),
                job: j.name,
                partId: tire.id,
                number: tire.number || "",
                description: `${tireName(tire)} ${tire.size}`.trim(),
                qty: count,
                price: toNum(tire.price),
                cost: toNum(tire.cost),
                condition: /used/i.test(j.name) ? "used" : "new",
                taxable: tire.taxable === false ? false : null,
              });
              const i = lines.findIndex((l) => l.kind === "part" && !l.partId && /tire/i.test(l.description || ""));
              if (i >= 0) lines[i] = tireLine;
              else lines = [tireLine, ...lines];
            }
            addLines(lines);
            setPick(null);
          }}
        />
      )}
      {pick === "checklist" && (
        <ChecklistModal
          cfg={cfg}
          order={o}
          vehicle={vehicle}
          parts={shop.parts}
          prior={priorChecklist(shop.orders, o.vehicleId, o.id)}
          skipServices={skipServices}
          onCancel={closeChecklist}
          onSave={(items, off, opened) => {
            const at = Date.now();
            update((d) => ({
              ...d,
              checklist: deskChecklist(d.checklist, { opened, items, off, now: at, byId: d.techId }),
              history: d.checklist ? d.history : [...(d.history || []), { at, what: "service checklist filled" }],
            }));
            closeChecklist();
            flash("Checklist saved");
          }}
        />
      )}
      {pick === "inspection" && (
        <Inspection
          order={o}
          cfg={cfg}
          employees={employees}
          flash={flash}
          onClose={() => setPick(null)}
          onSave={saveInspection}
          onAddToEstimate={addInspectionWork}
        />
      )}
      {pick === "motor" && (
        <MotorLookup
          vehicle={vehicle}
          cfg={cfg}
          onClose={() => setPick(null)}
          onAddLabor={(op) => {
            addLine("labor", {
              description: op.name,
              /* MOTOR's "Includes: … Does not include: …" prints under the
                 line on the estimate, the signing screen and the invoice */
              details: (op.notes || []).map((n) => String(n).trim()).filter(Boolean).join(" "),
              hours: op.hours || 1,
              rate: toNum(cfg.laborRate),
              unit: op.hours ? "hr" : "service",
              techId: o.topTechId || o.techId || null,
            });
            flash(`Added: ${op.name}`);
          }}
        />
      )}
      {pick === "motorRef" && <MotorReference vehicle={vehicle} onClose={() => setPick(null)} />}
      {pick === "serviceReview" && (
        <ServiceReview
          order={o}
          cfg={cfg}
          shop={shop}
          spec={shopSpec}
          flash={flash}
          onShare={async (report) => {
            if (!customer || !customer.phone) {
              flash("Add the customer's cell number first to text or link the review.", "out");
              return null;
            }
            await flushNow();
            try {
              const res = await cloud.invoke("sign", { action: "create", orderId: o.id, kind: "review", phone: customer.phone, payload: report });
              if (res && res.sent) flash("Service review texted to the customer.");
              else if (res && res.link) flash("Texting isn't set up — link ready to copy or scan.", "out");
              return res || null;
            } catch (e) {
              console.error("share review failed", e);
              flash("Couldn't create the link — the shop must be online and set up.", "out");
              return null;
            }
          }}
          onClose={() => {
            const next = checklistAfterReview.current ? "checklist" : null;
            checklistAfterReview.current = false;
            setPick(next);
          }}
          onAdd={(r) => {
            if (r.part) {
              /* a parts-based service (air filter, etc.): add the real part off
                 the shelf at its own price, grouped under the service name */
              addLine("part", {
                partId: r.part.id,
                number: r.part.number,
                description: r.part.description,
                price: toNum(r.part.price),
                cost: toNum(r.part.cost),
                taxable: r.part.taxable === false ? false : null,
                job: r.name,
              });
            } else {
              addLine("labor", {
                description: r.name,
                hours: 1,
                rate: toNum(r.price),
                unit: "service",
                job: "Recommended service",
                techId: o.topTechId || o.techId || null,
              });
            }
            flash(`Added: ${r.name}`);
          }}
        />
      )}
      {pick === "pay" && (
        <PaymentModal
          balance={t.balance}
          total={t.total}
          order={o}
          cfg={cfg}
          customer={customer}
          canCharge={!!cfg.cardPayments && (DEMO || cloud.getState().linked)}
          onClose={() => {
            setPick(null);
            /* from the Cashier page: once it's paid off, back to the line */
            if (autoPay && orderTotals(draftRef.current, cfg, customer).balance <= 0.001) nav.back();
          }}
          onSave={addPayment}
          flash={flash}
        />
      )}
      {combineWith && (
        <Modal title={`Combine #${combineWith.number} onto #${o.number}?`} onClose={() => setCombineWith(null)}>
          <p className="muted" style={{ lineHeight: 1.5 }}>
            Its work, notes, and any deposit move onto this ticket, so the customer gets one receipt. #{combineWith.number} is closed out
            and points here. {isMaintenanceOnly(o, shop.parts) && authorizationRequired({ ...o, lines: [...o.lines, ...(combineWith.lines || [])] }, cfg, shop.parts) ? "The combined ticket includes repair work, so it needs the customer's authorization for the full amount." : ""}
          </p>
          <div className="rowBtns" style={{ marginTop: 10 }}>
            <button className="btn primary lg" onClick={combine}>
              Combine
            </button>
            <button className="btn lg" onClick={() => setCombineWith(null)}>
              Not now
            </button>
          </div>
        </Modal>
      )}
      {pick === "confirmPost" && (
        <Modal title={quick ? `Send #${o.number} to the cashier?` : `Post invoice #${o.number}?`} onClose={() => setPick(null)}>
          <p className="muted" style={{ lineHeight: 1.5 }}>
            Total <Money v={t.total} className="num" /> for {customerName(customer)}.{" "}
            {quick
              ? "This posts the invoice and puts it on the Cashier page to collect payment. Parts come off the shelf and the lines lock."
              : "Inventory parts come off the shelf, the tax rate is locked, and the lines can't change after this. Estimates and repair orders can still be edited — post when the work is done."}
          </p>
          {!o.customerId && <p className="fldErr">No customer on this ticket. It will post as a walk-in.</p>}
          {o.vehicleId && (
            <div className="fldRow">
              {/* an oil change is one odometer reading; only bigger jobs where the
                  car is kept need a separate in and out */}
              {hasOilChange(o) ? (
                <Field label={`Mileage${needsMileage(o) ? " (required)" : ""}`}>
                  <Num value={o.mileageIn} onChange={(v) => update({ mileageIn: v })} autoFocus={needsMileage(o)} placeholder={vehicle && vehicle.mileage ? `Last time: ${Number(vehicle.mileage).toLocaleString("en-US")}` : ""} />
                </Field>
              ) : (
                <>
                  <Field label={`Mileage in${needsMileage(o) ? " (required)" : ""}`}>
                    <Num value={o.mileageIn} onChange={(v) => update({ mileageIn: v })} autoFocus={needsMileage(o)} placeholder={vehicle && vehicle.mileage ? `Last time: ${Number(vehicle.mileage).toLocaleString("en-US")}` : ""} />
                  </Field>
                  <Field label="Mileage out">
                    <Num value={o.mileageOut} onChange={(v) => update({ mileageOut: v })} />
                  </Field>
                </>
              )}
            </div>
          )}
          {needsMileage(o) && <p className="fldErr">Enter the car's mileage to post this invoice.</p>}
          <div className="rowBtns" style={{ marginTop: 10 }}>
            <button className="btn primary lg" disabled={needsMileage(o)} onClick={() => moveTo(STATUS.invoiced)}>
              {quick ? "Send to cashier" : "Post invoice"}
            </button>
            <button className="btn lg" onClick={() => setPick(null)}>
              Not yet
            </button>
          </div>
        </Modal>
      )}
      {pick === "confirmDelete" && (
        <ConfirmDelete
          order={o}
          onClose={() => setPick(null)}
          onConfirm={async () => {
            const latest = await flushNow();
            await shop.setStatus(latest, STATUS.deleted, customer);
            flash(`Ticket #${o.number} deleted`, "out");
            nav.back();
          }}
        />
      )}
      {pick === "confirmVoid" && (
        <Modal title={`Void invoice #${o.number}?`} onClose={() => setPick(null)}>
          <p className="muted" style={{ lineHeight: 1.5 }}>
            The invoice stays on file marked void, parts go back into inventory, and it drops out of sales reports. Payments
            recorded on it stay listed so you remember to refund them.
          </p>
          <div className="rowBtns" style={{ marginTop: 10 }}>
            <button className="btn danger lg" onClick={() => moveTo(STATUS.void)}>
              Void it
            </button>
            <button className="btn lg" onClick={() => setPick(null)}>
              Keep it
            </button>
          </div>
        </Modal>
      )}
      {pick === "confirmReopen" && (
        <Modal title={`Reopen invoice #${o.number}?`} onClose={() => setPick(null)}>
          <p className="muted" style={{ lineHeight: 1.5 }}>
            This goes back to a repair order so you can change it — add a coupon, fix a line — then post it again. Parts go
            back into inventory until you re-post, and the number stays the same.
            {t.paid > 0 ? " Payments already taken stay on the ticket." : ""}
          </p>
          <div className="rowBtns" style={{ marginTop: 10 }}>
            <button className="btn primary lg" onClick={() => moveTo(STATUS.open)}>
              Back to repair order
            </button>
            <button className="btn lg" onClick={() => setPick(null)}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function LineRow({ l, prev, rules, techs, locked, set, remove, removeJob }) {
  const showJob = l.job && (!prev || prev.job !== l.job);
  const tag = { part: "Part", labor: "Labor", sublet: "Sublet", fee: "Fee", discount: "Discount", note: "Note" }[l.kind];
  const taxable = lineTaxable(l, rules);
  return (
    <>
      {showJob && (
        <tr className="jobHead">
          <td colSpan={8}>
            {l.job}
            {!locked && (
              <button className="jobDel" onClick={() => removeJob(l.job)} title={`Remove the whole ${l.job} in one click`}>
                ✕ Remove
              </button>
            )}
          </td>
        </tr>
      )}
      <tr>
        <td>
          <span className="kindTag">{tag}</span>
          {l.unit ? <span className="kindTag"> / {l.unit}</span> : null}
          {isWarrantyLine(l) ? <span className="kindTag warr" title={`Redone from invoice #${l.warrantyOf.number}${l.warrantyOf.vendorReturn ? ". The old part goes back to the supplier for credit." : ""}`}>Warranty</span> : null}
        </td>
        {l.kind === "note" ? (
          <td colSpan={6}>
            <input value={l.description} onChange={(e) => set({ description: e.target.value })} placeholder="Note to the customer, prints on the ticket" readOnly={locked} />
          </td>
        ) : (
          <>
            <td>
              {l.kind === "part" ? (
                <div className="partCell">
                  <input value={l.number || ""} onChange={(e) => set({ number: e.target.value.toUpperCase() })} placeholder="Part #" readOnly={locked} />
                  <select value={l.condition || "new"} onChange={(e) => set({ condition: e.target.value })} disabled={locked} title="New, used, rebuilt, or reconditioned — printed on the invoice">
                    {PART_CONDITIONS.map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : l.kind === "labor" ? (
                <select value={l.techId || ""} onChange={(e) => set({ techId: e.target.value || null })} disabled={locked}>
                  <option value="">Tech —</option>
                  {techs.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </td>
            <td>
              {l.kind === "labor" ? (
                <div className="laborCell">
                  <input value={l.description} onChange={(e) => set({ description: e.target.value })} placeholder="What was done" readOnly={locked} />
                  <textarea
                    value={l.details || ""}
                    onChange={(e) => set({ details: e.target.value })}
                    placeholder="Details (print under the line)"
                    readOnly={locked}
                    className="details"
                    rows={detailRows(l.details)}
                  />
                </div>
              ) : l.details ? (
                <div className="laborCell">
                  <input value={l.description} onChange={(e) => set({ description: e.target.value })} placeholder="Description" readOnly={locked} />
                  <textarea value={l.details} onChange={(e) => set({ details: e.target.value })} placeholder="Details (print under the line)" readOnly={locked} className="details" rows={detailRows(l.details)} />
                </div>
              ) : (
                <input value={l.description} onChange={(e) => set({ description: e.target.value })} placeholder="Description" readOnly={locked} />
              )}
            </td>
            <td>
              {l.kind === "labor" ? (
                <input
                  className="r"
                  inputMode="decimal"
                  value={l.hours}
                  onChange={(e) => set({ hours: e.target.value })}
                  onBlur={(e) => set({ hours: toNum(e.target.value) })}
                  readOnly={locked}
                  title={l.unit ? `Number of ${l.unit}s` : "Hours"}
                />
              ) : (
                <input className="r" inputMode="decimal" value={l.qty} onChange={(e) => set({ qty: e.target.value })} onBlur={(e) => set({ qty: toNum(e.target.value) })} readOnly={locked} />
              )}
            </td>
            <td>
              {l.kind === "labor" ? (
                <input className="r" inputMode="decimal" value={l.rate} onChange={(e) => set({ rate: e.target.value })} onBlur={(e) => set({ rate: toNum(e.target.value) })} readOnly={locked} />
              ) : (
                <input className="r" inputMode="decimal" value={l.price} onChange={(e) => set({ price: e.target.value })} onBlur={(e) => set({ price: toNum(e.target.value) })} readOnly={locked || !!l.couponId} title={l.couponId ? "Set by the coupon — remove the line to change it" : undefined} />
              )}
            </td>
            <td className="chk">
              <input type="checkbox" checked={taxable} onChange={(e) => set({ taxable: e.target.checked })} disabled={locked} title={l.kind === "discount" ? "Checked: this discount lowers the taxable amount" : "Taxable"} />
            </td>
            <td className="r lineAmt">{l.kind === "discount" ? "-" : ""}<Money v={lineAmount(l)} /></td>
          </>
        )}
        <td>
          {(!locked || l.kind === "discount") && (
            <button className="lineX" onClick={remove} aria-label="Remove line">
              ✕
            </button>
          )}
        </td>
      </tr>
    </>
  );
}

const PAY_ICONS = { cash: "💵", card: "💳", check: "🧾", account: "🏢", other: "•" };
const PAY_LABELS = { account: "On account" };

function PaymentModal({ balance, total, order, cfg, customer, canCharge, onClose, onSave, flash }) {
  const due = balance > 0 ? round2(balance) : 0;
  const [method, setMethod] = useState("card");
  const [amount, setAmount] = useState(due ? due.toFixed(2) : "");
  /* payments taken while this window is open: a split (half cash, half
     card, or two cards) is several payments in a row */
  const [taken, setTaken] = useState([]);
  const [ref, setRef] = useState("");
  const [cardType, setCardType] = useState("Visa");
  const [cash, setCash] = useState("");
  const [manualCard, setManualCard] = useState(false); // record a card run elsewhere instead of charging here
  const [err, setErr] = useState("");

  const amt = toNum(amount);
  const cashGiven = toNum(cash);
  const hasCash = String(cash).trim() !== "";
  // Cash tender: what the customer physically hands over. If it doesn't cover
  // the amount typed, take what they gave as a partial cash payment and leave
  // the rest for another tender (a split) — never a hard stop, so cash can go
  // first or second. If they hand over more, the extra comes back as change.
  const cashApplied = method === "cash" && hasCash ? round2(Math.min(amt, cashGiven)) : amt;
  const cashSplit = method === "cash" && hasCash && cashGiven < amt - 0.001; // covers only part of the amount typed
  const change = method === "cash" && hasCash ? round2(Math.max(0, cashGiven - cashApplied)) : 0;
  // When card processing is on and we're online, charge the card right here
  // instead of just recording it.
  const chargeHere = method === "card" && canCharge && !manualCard;

  /* record one payment; stay open for the next part until it's paid off */
  const record = async (p) => {
    await onSave(p);
    const left = round2(due - toNum(p.amount));
    if (left <= 0.001 || toNum(p.amount) < 0) return onClose();
    setTaken((xs) => [...xs, p]);
    setAmount(left.toFixed(2));
    setRef("");
    setCash("");
    setManualCard(false);
    setErr("");
  };
  const save = () => {
    if (!amt) return setErr("Enter an amount. Use a negative number for a refund.");
    if (method === "cash" && hasCash && cashApplied <= 0) return setErr("Enter how much cash the customer gave.");
    const p = { method, amount: method === "cash" ? cashApplied : amt, ref: ref.trim() };
    if (method === "card") p.cardType = cardType;
    if (method === "cash" && hasCash) {
      p.cashGiven = cashGiven;
      p.change = change;
    }
    record(p);
  };
  const splits = due > 0 ? [["All", due], ["Half", round2(due / 2)], ["A third", round2(due / 3)]] : [];
  const applyNow = method === "cash" ? cashApplied : amt; // what this click records
  const partial = applyNow > 0 && due > 0 && applyNow < due - 0.001;

  return (
    <Modal title={taken.length ? "Next payment" : "Record a payment"} onClose={onClose}>
      {due > 0 && (
        <div className="paySplitSum">
          {taken.length > 0 && (
            <ul className="payList" style={{ margin: "0 0 8px" }}>
              {taken.map((p, i) => (
                <li key={i}>
                  <span>✓ {paymentDesc(p)}</span>
                  <Money v={p.amount} />
                </li>
              ))}
            </ul>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", fontVariantNumeric: "tabular-nums" }}>
            <span className="muted">{taken.length ? "Still owed" : total && round2(total) !== due ? "Balance due" : "Total due"}</span>
            <b>{fmtMoney(due)}</b>
          </div>
        </div>
      )}
      <Field label="How">
        <div className="payMethods">
          {PAY_METHODS.map((m) => (
            <button key={m} type="button" className={`payMethod ${method === m ? "on" : ""}`} onClick={() => setMethod(m)}>
              <span className="payIcon">{PAY_ICONS[m]}</span>
              {PAY_LABELS[m] || m[0].toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
      </Field>

      <Field label={method === "cash" ? "Amount paid in cash" : method === "card" ? "Amount on this card" : "Amount"}>
        <Num value={amount} onChange={setAmount} autoFocus={method !== "cash"} />
      </Field>
      {splits.length > 0 && (
        <div className="chipRow" style={{ marginTop: -6, marginBottom: 12 }}>
          {splits.map(([label, v]) => (
            <button key={label} type="button" className={`payChip ${Math.abs(amt - v) < 0.005 ? "on" : ""}`} onClick={() => setAmount(v.toFixed(2))}>
              {label} {fmtMoney(v)}
            </button>
          ))}
        </div>
      )}
      {partial && (
        <p className="legalNote" style={{ marginTop: -4 }}>
          Splitting it: after this, you'll take the other {fmtMoney(round2(due - applyNow))} (another card, cash, and so on).
        </p>
      )}

      {chargeHere && (
        <CardCharge
          order={order}
          cfg={cfg}
          customer={customer}
          amount={amt}
          onPaid={(rec) => record(rec)}
          onLinkSent={() => {
            flash("Pay link sent — the ticket updates when they pay");
            onClose();
          }}
          onManual={() => setManualCard(true)}
        />
      )}

      {method === "card" && !chargeHere && (
        <>
          <Field label="Card type">
            <div className="chipRow">
              {CARD_TYPES.map((t) => (
                <button key={t} type="button" className={`payChip ${cardType === t ? "on" : ""}`} onClick={() => setCardType(t)}>
                  {t}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Last 4 or approval code">
            <Text value={ref} onChange={setRef} inputMode="numeric" placeholder="1234" />
          </Field>
        </>
      )}

      {method === "cash" && (
        <>
          <Field label="Cash given">
            <Num value={cash} onChange={setCash} autoFocus />
          </Field>
          <div className="chipRow" style={{ marginTop: -6, marginBottom: 12 }}>
            {cashTenders(amt).map((v) => (
              <button key={v} type="button" className="payChip" onClick={() => setCash(String(v))}>
                ${v}
              </button>
            ))}
            {amt > 0 && (
              <button type="button" className="payChip" onClick={() => setCash(amt.toFixed(2))}>
                Exact
              </button>
            )}
          </div>
          <div className={`changeBox ${cashSplit || change > 0 ? "due" : ""}`}>
            <span>{cashSplit ? "Cash covers — rest left to pay" : "Change owed"}</span>
            <b>{!hasCash ? "—" : cashSplit ? `${fmtMoney(applyNow)} · ${fmtMoney(round2(due - applyNow))} left` : fmtMoney(change)}</b>
          </div>
        </>
      )}

      {method === "check" && (
        <Field label="Check number">
          <Text value={ref} onChange={setRef} inputMode="numeric" />
        </Field>
      )}
      {method === "account" && (
        <Field label="PO number (optional)">
          <Text value={ref} onChange={setRef} placeholder="Purchase order / reference" />
        </Field>
      )}
      {method === "other" && (
        <Field label="Reference (optional)">
          <Text value={ref} onChange={setRef} />
        </Field>
      )}

      {!chargeHere && (
        <>
          {err && <p className="fldErr">{err}</p>}
          <button className="btn primary lg full" onClick={save}>
            {partial ? `Save ${fmtMoney(applyNow)} and take the rest` : "Save payment"}
          </button>
          {taken.length > 0 && (
            <button type="button" className="btn ghost sm full" style={{ marginTop: 8 }} onClick={onClose}>
              Done for now (leave {fmtMoney(due)} owing)
            </button>
          )}
          {method === "card" && canCharge && manualCard && (
            <button type="button" className="btn ghost sm full" style={{ marginTop: 8 }} onClick={() => setManualCard(false)}>
              ← Charge the card here instead
            </button>
          )}
          {method === "card" && !canCharge && (
            <p className="legalNote">
              Turn on card processing in Settings → Payments to charge cards from here. For now, run the card on your terminal and record it.
            </p>
          )}
          {method === "account" && <p className="legalNote">Bills this amount to the fleet account — it shows on the account's report as owed until you collect it.</p>}
        </>
      )}
    </Modal>
  );
}

/* Charge the card without leaving the ticket: either tell a counter reader to
   collect, or text the customer a pay link. All the Stripe work happens in the
   "pay" Edge Function (see src/lib/payments.js); this is just the flow. */
function CardCharge({ order, cfg, customer, amount, onPaid, onLinkSent, onManual }) {
  const [busy, setBusy] = useState("");           // "reader" | "link" while working
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [readers, setReaders] = useState(null);   // null = not loaded yet
  const [readerId, setReaderId] = useState("");
  const [waiting, setWaiting] = useState(null);    // { piId, readerId } while the reader collects
  const cancelled = useRef(false);
  useEffect(() => () => { cancelled.current = true; }, []);

  const fee = platformFee(amount, cfg);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const startReader = async () => {
    if (!(amount > 0)) return setErr("Enter an amount first.");
    setErr("");
    setBusy("reader");
    try {
      let list = readers;
      if (list === null) {
        const r = await listReaders();
        list = r.readers || [];
        setReaders(list);
        if (r.simulated) setNote("Simulated — connect Stripe in Settings → Payments to take real cards.");
      }
      if (!list.length) {
        setErr("No reader paired yet. Add one in Settings → Payments.");
        setBusy("");
        return;
      }
      const rid = readerId || list[0].id;
      setReaderId(rid);
      const res = await chargeOnReader({ orderId: order.id, readerId: rid, amount, cfg });
      setWaiting({ piId: res.paymentIntentId, readerId: rid });
      // poll until the customer taps/dips and it settles
      for (let i = 0; i < 40 && !cancelled.current; i++) {
        await sleep(res.simulated ? 700 : 1600);
        if (cancelled.current) return;
        let st;
        try {
          st = await chargeStatus(res.paymentIntentId);
        } catch {
          continue;
        }
        if (st.status === "succeeded") {
          onPaid(cardPaymentRecord({ amount, cardType: st.cardBrand, last4: st.last4, fee, paymentIntentId: res.paymentIntentId, simulated: st.simulated }));
          return;
        }
        if (st.status === "canceled" || st.status === "requires_payment_method") {
          setErr("The card wasn't completed. Try again or record it manually.");
          setWaiting(null);
          setBusy("");
          return;
        }
      }
      if (!cancelled.current) {
        setErr("Timed out waiting for the reader.");
        setWaiting(null);
        setBusy("");
      }
    } catch (e) {
      setErr(e.message || "Couldn't start the charge.");
      setBusy("");
      setWaiting(null);
    }
  };

  const cancelReader = async () => {
    if (waiting) {
      try {
        await cancelReaderCharge(waiting.piId, waiting.readerId);
      } catch { /* reader may already be idle */ }
    }
    setWaiting(null);
    setBusy("");
  };

  const sendLink = async () => {
    if (!(amount > 0)) return setErr("Enter an amount first.");
    setErr("");
    setBusy("link");
    try {
      const res = await sendPayLink({ orderId: order.id, amount, phone: customer && customer.phone, cfg });
      if (res.sent) {
        onLinkSent();
      } else {
        setNote(`No cell number on file to text — copy this link to the customer: ${res.url}`);
        setBusy("");
      }
    } catch (e) {
      setErr(e.message || "Couldn't create the pay link.");
      setBusy("");
    }
  };

  if (waiting) {
    return (
      <div className="cardCharge">
        <div className="chargeWait">
          <span className="spin" aria-hidden="true" />
          <div>
            <strong>Waiting for the card…</strong>
            <p className="muted" style={{ margin: "2px 0 0" }}>Have the customer tap, insert, or swipe on the reader.</p>
          </div>
        </div>
        {note && <p className="legalNote">{note}</p>}
        <button type="button" className="btn ghost full" onClick={cancelReader}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="cardCharge">
      <div className="chargeBtns">
        <button type="button" className="btn primary lg" disabled={!!busy} onClick={startReader}>
          💳 Charge on reader
        </button>
        <button type="button" className="btn lg" disabled={!!busy} onClick={sendLink}>
          📲 {busy === "link" ? "Sending…" : "Text a pay link"}
        </button>
      </div>
      {fee > 0 && amount > 0 && <p className="muted feeNote">Processing fee on {fmtMoney(amount)}: {fmtMoney(fee)}</p>}
      {err && <p className="fldErr">{err}</p>}
      {note && <p className="legalNote">{note}</p>}
      <button type="button" className="btn ghost sm full" style={{ marginTop: 8 }} onClick={onManual} disabled={!!busy}>
        Record a card run elsewhere instead
      </button>
    </div>
  );
}


/* Oil grade, quarts, filter numbers and Valvoline picks for the car on
   the ticket. Learned once per engine; a licensed feed can fill it later. */
function SpecsCard({ vehicle, shop, cfg, locked, oemOil, onEdit, onAdd, onMotor, motorBusy }) {
  const motorBtn = FEED_ON && !locked && onMotor && (
    <button className="btn tiny" onClick={onMotor} disabled={motorBusy} title="Look up this car's Valvoline oil, air, cabin and fuel filters and wiper blades">
      {motorBusy ? "Looking up…" : "Look up filters"}
    </button>
  );
  const found = findSpec(shop.specs, vehicle);
  const sp = found && found.spec;
  if (!sp)
    return (
      <div className="card specs" style={{ marginTop: 14 }}>
        <div className="cardHead">
          <h3>Service specs</h3>
          {!locked && (
            <span className="rowBtns">
              {motorBtn}
              <button className="btn tiny" onClick={onEdit}>
                Add specs for this engine
              </button>
            </span>
          )}
        </div>
        {oemOil ? (
          <p style={{ margin: 0 }}>
            Using the factory spec: <b>{oemOil.grade}</b> · <b>{qtText(oemOil.qt)}</b> with filter. The oil change fills in
            from it. Add your own specs for this engine to use those instead.
          </p>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            No oil grade or capacity on file yet for a {vehicle.year} {vehicle.make} {vehicle.model}
            {vehicle.engine ? ` ${vehicle.engine}` : ""}. Enter it once from the oil cap or the owner's manual and it comes up for
            every one of these from now on.
          </p>
        )}
      </div>
    );
  const oils = matchOil(shop.parts, sp.oilViscosity);
  const filts = matchFilter(shop.parts, sp.oilFilters);
  const valv = valvolineFor(sp.oilViscosity, sp.oilSpec, vehicle.mileage).slice(0, 3);
  return (
    <div className="card specs" style={{ marginTop: 14 }}>
      <div className="cardHead">
        <h3>
          Service specs
          {!found.exact ? <span className="st" style={{ marginLeft: 8 }}>from a {sp.year}, same engine — double-check</span> : null}
        </h3>
        {!locked && (
          <span className="rowBtns">
            {motorBtn}
            <button className="btn tiny" onClick={onEdit}>
              Edit
            </button>
            <button className="btn tiny primary" onClick={onAdd}>
              + Oil change
            </button>
          </span>
        )}
      </div>
      <div className="specGrid">
        <div>
          <span>Oil</span>
          <strong>{[sp.oilViscosity, sp.oilCapacityQt ? `${sp.oilCapacityQt} qt` : ""].filter(Boolean).join(" · ") || "—"}</strong>
          {sp.oilSpec ? <em>{sp.oilSpec}</em> : null}
          {!sp.oilViscosity ? (
            <em className="warn">No grade yet. Tap Edit to add it.</em>
          ) : oils.length ? (
            <em className="ok">Stocked: {oils[0].description}</em>
          ) : (
            <em className="warn">No {sp.oilViscosity} oil in inventory</em>
          )}
        </div>
        <div>
          <span>Oil filter</span>
          <strong>{(sp.oilFilters || []).map((f) => [f.brand, f.number].filter(Boolean).join(" ")).join(" · ") || "—"}</strong>
          {filts.length ? <em className="ok">Stocked: {filts[0].number}</em> : (sp.oilFilters || []).length ? <em className="warn">Not in inventory</em> : null}
        </div>
        <div>
          <span>Valvoline</span>
          <strong>{valv[0] ? valv[0].product : "—"}</strong>
          {valv.slice(1).map((v) => (
            <em key={v.line}>{v.product}</em>
          ))}
        </div>
        <div>
          <span>Drain plug · reset</span>
          <strong>{sp.drainPlugTorque || "—"}</strong>
          {sp.resetProcedure ? <em>{sp.resetProcedure}</em> : null}
        </div>
        {[
          ["Air filter", sp.airFilters],
          ["Cabin filter", sp.cabinFilters],
          ["Fuel filter", sp.fuelFilters],
        ]
          .filter(([, l]) => (l || []).length)
          .map(([label, l]) => {
            if (l.every((f) => isNotServiceable(f.number)))
              return (
                <div key={label}>
                  <span>{label}</span>
                  <strong>Not serviceable</strong>
                  <em>No replaceable part listed (built in)</em>
                </div>
              );
            l = l.filter((f) => !isNotServiceable(f.number));
            const have = matchFilter(shop.parts, l);
            return (
              <div key={label}>
                <span>{label}</span>
                <strong>{l.map((f) => [f.brand, f.number].filter(Boolean).join(" ")).join(" · ")}</strong>
                {have.length ? <em className="ok">Stocked: {have[0].number}</em> : <em className="warn">Not in inventory</em>}
              </div>
            );
          })}
        {(sp.wipers || []).length > 0 && (
          <div>
            <span>Wiper blades</span>
            {Object.keys(wiperSizes(sp)).length ? (
              <strong>
                {Object.entries(wiperSizes(sp))
                  .map(([side, size]) => `${side} ${size}"`)
                  .join(" · ")}
              </strong>
            ) : null}
            {(() => {
              const w = sp.wipers.find((x) => x.connector || x.oemStyle);
              return w ? <em>{[w.oemStyle ? `Came with: ${w.oemStyle} blades` : "", w.connector ? `Arm: ${w.connector}` : ""].filter(Boolean).join(" · ")}</em> : null;
            })()}
            {wipersBySize(shop.parts, Object.values(wiperSizes(sp))).length ? (
              <em className="ok">Stocked: {wipersBySize(shop.parts, Object.values(wiperSizes(sp))).map((p) => p.number || p.description).join(", ")}</em>
            ) : null}
            <em className="muted" style={{ fontSize: 11 }}>
              {sp.wipers.map((w) => [w.side, w.size ? `${w.size}"` : "", w.kind, `#${w.number}`].filter(Boolean).join(" ")).join(" · ")}
            </em>
          </div>
        )}
      </div>
      {sp.motorFiltersAt ? <p className="legalNote" style={{ margin: "8px 0 0" }}>Filters and wipers looked up {fmtDate(sp.motorFiltersAt)}.</p> : null}
      {(sp.otherFluids || sp.notes) && (
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 13, whiteSpace: "pre-wrap" }}>
          {[sp.otherFluids, sp.notes].filter(Boolean).join("\n")}
        </p>
      )}
    </div>
  );
}

/* The car's (or, with no car yet, the customer's) last few completed visits:
   date, mileage, and short service codes. A quick read of what's been done
   before, so the desk isn't guessing at service intervals. */
function VisitHistory({ shop, order, vehicle, customer, nav }) {
  const visits = useMemo(() => {
    if (!vehicle && !customer) return [];
    const src = vehicle ? ordersOf(shop.orders, { vehicleId: vehicle.id }) : ordersOf(shop.orders, { customerId: customer.id });
    return src.filter((o) => o.id !== order.id && o.status === STATUS.invoiced).slice(0, 5);
  }, [shop.orders, vehicle, customer, order.id]);

  if (!vehicle && !customer) return null;

  return (
    <div className="card visitHist" style={{ marginTop: 14 }}>
      <div className="cardHead">
        <h3>Recent visits{vehicle ? ` · ${vehicleName(vehicle)}` : ""}</h3>
      </div>
      {visits.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>No prior visits on file.</p>
      ) : (
        <table className="visitTbl">
          <thead>
            <tr>
              <th style={{ width: 110 }}>Date</th>
              <th className="r" style={{ width: 90 }}>Mileage</th>
              <th>Service</th>
            </tr>
          </thead>
          <tbody>
            {visits.map((o) => {
              const miles = o.mileageIn || o.mileageOut;
              const codes = serviceCodes(o, shop.parts);
              return (
                <tr key={o.id} className="visitRow" onClick={() => nav.openOrder(o.id)} title={`Open ticket #${o.number}`}>
                  <td>{fmtDate(o.invoicedAt || o.createdAt)}</td>
                  <td className="r tnum">{miles ? Number(miles).toLocaleString() : "—"}</td>
                  <td className="visitCodes">{codes.length ? codes.join(", ") : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* Revision history: a running record of what the ticket looked like at each
   step, and a box to save a new snapshot with a note about what changed. */
function RevisionsModal({ order, onClose, onSave }) {
  const [note, setNote] = useState("");
  const [openId, setOpenId] = useState(null);
  const revs = [...(order.revisions || [])].reverse(); // newest first
  return (
    <Modal title="Revisions" onClose={onClose} size="wide">
      <div className="revNew">
        <input className="search" style={{ flex: 1 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed? (e.g. added brake flush per customer)" />
        <button
          className="btn primary"
          onClick={() => {
            onSave(note.trim());
            onClose();
          }}
        >
          Save revision
        </button>
      </div>
      <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
        A revision saves a snapshot of the ticket exactly as it is now — its lines, totals, and what the customer states — so you have a record of what the customer saw at each step.
      </p>
      {revs.length === 0 ? (
        <p className="emptyNote">No revisions saved yet.</p>
      ) : (
        <div className="revList">
          {revs.map((r, i) => (
            <div key={r.id} className="revItem">
              <button className="revHead" onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                <span className="revNo">#{revs.length - i}</span>
                <span className="revWhen">{fmtDateTime(r.at)}</span>
                <span className="revNote">{r.note || <em className="muted">(no note)</em>}</span>
                <span className="revTot">
                  <Money v={r.total} />
                </span>
              </button>
              {openId === r.id && (
                <div className="revLines">
                  {(r.lines || [])
                    .filter((l) => l.kind !== "note" || l.description)
                    .map((l, li) => (
                      <div key={li} className="revLine">
                        <span>
                          {l.description || l.job || l.kind}
                          {l.kind === "labor" && l.hours ? ` · ${l.hours} hr` : ""}
                          {(l.kind === "part" || l.kind === "fee") && Number(l.qty) > 1 ? ` · ${l.qty}` : ""}
                        </span>
                        <span className="r">
                          {l.kind === "discount" ? "-" : ""}
                          <Money v={lineAmount(l)} />
                        </span>
                      </div>
                    ))}
                  {r.concern ? <div className="revConcern">Customer states: {r.concern}</div> : null}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

/* The coupon picker: shows only the coupons whose rules fit this ticket right
   now (services on it, first-time customer, date window, minimum), each with
   the exact amount it would take off. There's no free-typed discount. */
function CouponPicker({ shop, order, onClose, onApply }) {
  const cust = shop.customers[order.customerId];
  const priorInvoiced = order.customerId
    ? ordersOf(shop.orders, { customerId: order.customerId }).filter((x) => x.status === "invoiced" && x.id !== order.id).length
    : 0;
  const isFirstTime = !cust || priorInvoiced === 0;
  const already = new Set((order.lines || []).filter((l) => l.kind === "discount" && l.couponId).map((l) => l.couponId));
  const ctx = { jobNames: orderJobNames(order), isFirstTime, subtotal: orderSubtotalBase(order), now: Date.now() };
  const list = applicableCoupons(shop.coupons, ctx)
    .filter((c) => !already.has(c.id))
    .map((c) => ({ c, amount: couponDiscount(c, order) }))
    .filter((x) => x.amount > 0);

  return (
    <Modal title="Apply a coupon" onClose={onClose} size="wide">
      {list.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          No coupons apply to this ticket right now. Coupons are created under the Coupons tab; one shows here only when its rules match what's on the ticket.
        </p>
      ) : (
        <div className="couponList">
          {list.map(({ c, amount }) => (
            <button key={c.id} className="couponRow" onClick={() => onApply(c, amount)}>
              <div className="cpMain">
                <strong>{c.code}</strong>
                <span className="cpVal">{couponValueText(c)}</span>
                <span className="cpAmt">
                  −<Money v={amount} />
                </span>
              </div>
              {c.name ? <div className="cpName muted">{c.name}</div> : null}
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

/* Record a phone / verbal authorization (or additional approval) when the
   customer isn't present to sign — who OK'd it, the number reached, and who
   took the call. BAR requires the authorization on record. */
function AuthPhoneModal({ customer, advisorName, reauth, onClose, onSave }) {
  const [name, setName] = useState(() => (customer ? customerName(customer) : ""));
  const [contact, setContact] = useState(() => (customer && customer.phone ? fmtPhone(customer.phone) : ""));
  const [advisor, setAdvisor] = useState(advisorName || "");
  const [note, setNote] = useState("");
  const save = () => {
    if (!name.trim()) return;
    onSave({ name: name.trim(), contact: contact.trim(), advisor: advisor.trim(), note: note.trim() });
  };
  return (
    <Modal title={reauth ? "Record additional authorization" : "Record phone authorization"} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        {reauth
          ? "The customer approved the added work. Record who approved it and how, so the extra work is authorized."
          : "The customer OK'd the work by phone. Recording it keeps you covered under BAR when there's no signature."}
      </p>
      <Field label="Who authorized it">
        <Text value={name} onChange={setName} placeholder="Customer name" autoFocus />
      </Field>
      <Field label="Phone number reached">
        <Text value={contact} onChange={setContact} inputMode="tel" placeholder="(619) 555-0100" />
      </Field>
      <Field label="Recorded by (advisor)">
        <Text value={advisor} onChange={setAdvisor} placeholder="Who took the call" />
      </Field>
      {reauth && (
        <Field label="What was added (optional)">
          <Text value={note} onChange={setNote} placeholder="e.g. approved rear brakes and rotors too" />
        </Field>
      )}
      <button className="btn primary lg full" onClick={save} disabled={!name.trim()}>
        {reauth ? "Record approval" : "Record authorization"}
      </button>
    </Modal>
  );
}
