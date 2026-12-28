import { useState, useEffect, useRef, useCallback } from "react";
import { uid } from "../lib/ids.js";
import {
  CUSTOMER_PREFIX,
  VEHICLE_PREFIX,
  PART_PREFIX,
  VENDOR_PREFIX,
  JOB_PREFIX,
  COUPON_PREFIX,
  ORDER_PREFIX,
  SPEC_PREFIX,
  specStoreKey,
  COUNTERS_KEY,
  customerKey,
  vehicleKey,
  partKey,
  vendorKey,
  jobKey,
  couponKey,
  orderKey,
} from "../lib/keys.js";
import { STATUS, canTransition, snapshotRules, stockMoves, round2 } from "../lib/invoice.js";
import { STARTER_JOBS } from "../lib/starterJobs.js";
import { specKey } from "../lib/specs.js";
import { portalPayload, shopPublicPayload } from "../lib/portal.js";
import { sitePayload } from "../lib/website.js";
import defaultLogo from "../assets/genie-logo.png";
import { cloud, sGet, sGetAll, sSet } from "../storage/index.js";

/* Front desk data: customers, vehicles, parts, vendors, canned jobs, and
   orders, each one key per record. Everything is loaded into memory at
   mount (a shop's whole history is a few thousand small records), then
   patched key by key as this device or another one writes.

   Records are never hard-deleted. Customers, vehicles, parts, vendors and
   jobs get `active: false`; orders move to `void`. History has to add up
   years later. */

const TABLES = [
  ["customers", CUSTOMER_PREFIX, customerKey],
  ["vehicles", VEHICLE_PREFIX, vehicleKey],
  ["parts", PART_PREFIX, partKey],
  ["vendors", VENDOR_PREFIX, vendorKey],
  ["jobs", JOB_PREFIX, jobKey],
  ["coupons", COUPON_PREFIX, couponKey],
  ["orders", ORDER_PREFIX, orderKey],
  ["specs", SPEC_PREFIX, specStoreKey],
];

const empty = () => ({
  customers: {},
  vehicles: {},
  parts: {},
  vendors: {},
  jobs: {},
  coupons: {},
  orders: {},
  specs: {},
  counters: {},
  loaded: false,
});

export function useShop(cfg) {
  const [data, setData] = useState(empty);
  const ref = useRef(data);
  const commit = useCallback((next) => {
    ref.current = next;
    setData(next);
  }, []);
  const late = useRef(new Set()); // keys another device changed while the first load was still reading

  /* Fold changed keys into memory. The values are gathered first and the
     new state is built and committed in one go, so two batches arriving
     together can't overwrite each other's work. */
  const applyKeys = useCallback(
    async (keys, vals) => {
      const got = [];
      for (const key of keys) {
        const table = TABLES.find(([, prefix]) => key.startsWith(prefix));
        if (!table && key !== COUNTERS_KEY) continue;
        /* Pull carries the new values on the event; fall back to a read
           only if they aren't there. On a shop's first sync a batch can be
           a thousand keys, so re-reading each one would double the work
           that already just landed in IndexedDB. */
        got.push([key, table, vals && key in vals ? vals[key] : await sGet(key, null)]);
      }
      if (!got.length) return;
      const next = { ...ref.current };
      const cloned = {}; // clone each table map once per batch, not once per key
      for (const [key, table, v] of got) {
        if (!table) {
          next.counters = v || {};
          continue;
        }
        const [name, prefix] = table;
        if (!cloned[name]) {
          next[name] = { ...next[name] };
          cloned[name] = true;
        }
        const id = key.slice(prefix.length);
        if (v) next[name][id] = v;
        else delete next[name][id];
      }
      commit(next);
    },
    [commit]
  );

  /* First load. A full shop is tens of thousands of records; reading them
     all before showing anything froze the tab for many seconds. So load a
     table at a time, in pages that yield between them (sGetAll does the
     yielding), and commit as each table lands — the lookup tables come
     first so names resolve, then the big orders table streams in with the
     ticket counts climbing as it goes. The tab stays responsive throughout. */
  useEffect(() => {
    let alive = true;
    (async () => {
      const acc = empty();
      const snapshot = () => ({ ...acc });
      for (const [name, prefix] of TABLES) {
        const map = {};
        acc[name] = map;
        let sinceCommit = 0;
        await sGetAll(prefix, (chunk) => {
          for (const [, v] of chunk) if (v && v.id) map[v.id] = v;
          sinceCommit += chunk.length;
          if (alive && sinceCommit >= 20000) {
            sinceCommit = 0;
            commit(snapshot()); // show progress on a huge table without spamming renders
          }
        });
        if (!alive) return;
        commit(snapshot());
      }
      acc.counters = (await sGet(COUNTERS_KEY, null)) || {};
      acc.loaded = true;
      if (!alive) return;
      commit(snapshot());
      /* what arrived from the cloud during the load: read it fresh */
      const held = [...late.current];
      late.current.clear();
      if (held.length) await applyKeys(held, null);
    })();
    return () => {
      alive = false;
    };
  }, [commit, applyKeys]);

  /* Another device changed something: patch just those keys. While the
     first load is still reading, hold them instead: the load commits whole
     tables as it goes and would wipe out anything patched in underneath it
     (which is how a computer opened after an import on another one could
     show only part of it until the next refresh). */
  useEffect(
    () =>
      cloud.subscribe((e) => {
        if (e.type !== "data") return;
        if (!ref.current.loaded) {
          for (const key of e.keys || []) late.current.add(key);
          return;
        }
        applyKeys(e.keys || [], e.values || null);
      }),
    [applyKeys]
  );

  /* generic upsert: assigns an id, stamps updatedAt, writes, patches state */
  const put = useCallback(
    async (table, keyFn, rec) => {
      const now = Date.now();
      const saved = { ...rec, id: rec.id || uid(), updatedAt: now, createdAt: rec.createdAt || now };
      const next = { ...ref.current, [table]: { ...ref.current[table], [saved.id]: saved } };
      commit(next);
      await sSet(keyFn(saved.id), saved);
      return saved;
    },
    [commit]
  );

  /* Save many records into one table in a single state commit (one render),
     then persist each. Used by bulk import — saving hundreds of parts one at
     a time re-renders the whole list on every save and crawls. */
  const putMany = useCallback(
    async (table, keyFn, recs) => {
      const now = Date.now();
      const saved = recs.map((r) => ({ ...r, id: r.id || uid(), updatedAt: now, createdAt: r.createdAt || now }));
      const map = { ...ref.current[table] };
      for (const s of saved) map[s.id] = s;
      commit({ ...ref.current, [table]: map });
      for (const s of saved) await sSet(keyFn(s.id), s);
      return saved;
    },
    [commit]
  );

  /* Starter jobs the shop doesn't have yet are added once the data is in.
     If this computer is signed in, wait for the first pull so jobs another
     computer already made aren't doubled up. Jobs are never deleted (only
     retired), so a missing one can only mean it was never added. */
  useEffect(() => {
    if (!data.loaded) return;
    let done = false;
    const trySeed = async () => {
      if (done || !ref.current.loaded) return;
      const s = cloud.getState();
      if (s.linked && !s.lastSync) return;
      done = true;
      const have = Object.values(ref.current.jobs);
      for (const j of STARTER_JOBS) {
        if (have.some((x) => x.starterKey === j.starterKey || x.name === j.name)) continue;
        await put("jobs", jobKey, { ...j, active: true });
      }
    };
    trySeed();
    return cloud.subscribe((e) => (e.type === "state" || e.type === "data") && trySeed());
  }, [data.loaded, put]);

  /* customer portal: one row per customer with an email, rebuilt from
     the current records whenever something they'd see changes */
  const publishCustomer = useCallback(
    (customerId) => {
      const d = ref.current;
      const c = d.customers[customerId];
      if (!c || !cfg.portalEnabled) return;
      const email = String(c.email || "").trim().toLowerCase();
      if (!email) return;
      /* this runs right after a customer, vehicle or invoice is saved; a
         problem building the customer's page must never fail that save */
      let data;
      try {
        data = portalPayload({ customer: c, vehicles: Object.values(d.vehicles), orders: Object.values(d.orders), specs: d.specs, parts: d.parts, cfg, jobs: d.jobs });
      } catch (e) {
        console.error("portal build failed", e);
        return;
      }
      cloud.publishPortal(customerId, email, String(c.phone || "").replace(/\D/g, ""), data).catch((e) => console.error("portal publish failed", e));
    },
    [cfg]
  );
  const publishShop = useCallback(() => {
    if (!cfg.portalEnabled) return;
    const d = ref.current;
    cloud.publishShop(shopPublicPayload(cfg, d.jobs, d.parts)).catch((e) => console.error("shop publish failed", e));
  }, [cfg]);

  const saveCustomer = useCallback(async (c) => {
    const saved = await put("customers", customerKey, c);
    publishCustomer(saved.id);
    return saved;
  }, [put, publishCustomer]);
  const saveVehicle = useCallback(async (v) => {
    const saved = await put("vehicles", vehicleKey, v);
    if (saved.customerId) publishCustomer(saved.customerId);
    return saved;
  }, [put, publishCustomer]);
  const savePart = useCallback((p) => put("parts", partKey, p), [put]);
  const savePartsBulk = useCallback((list) => putMany("parts", partKey, list), [putMany]);
  const saveCustomersBulk = useCallback((list) => putMany("customers", customerKey, list), [putMany]);
  const saveVehiclesBulk = useCallback((list) => putMany("vehicles", vehicleKey, list), [putMany]);
  const saveOrdersBulk = useCallback((list) => putMany("orders", orderKey, list), [putMany]);
  const saveVendor = useCallback((v) => put("vendors", vendorKey, v), [put]);
  /* the public website (Settings → Website): built from the same records,
     republished quietly when something it shows changes */
  const buildSite = useCallback(
    (c = cfg) => {
      const d = ref.current;
      const logo = c.logo || new URL(defaultLogo, window.location.href).href;
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      return sitePayload({ cfg: { ...c, logo }, jobs: d.jobs, parts: d.parts, coupons: d.coupons, orders: d.orders, specs: d.specs, today });
    },
    [cfg]
  );
  const publishSite = useCallback(
    async (c = cfg) => {
      const w = c.website || {};
      if (!w.slug) throw new Error("Pick a web address first.");
      await cloud.publishSite(w.slug, !!w.enabled, buildSite(c));
    },
    [cfg, buildSite]
  );
  const refreshSite = useCallback(() => {
    const w = cfg.website || {};
    if (w.enabled && w.slug) publishSite().catch((e) => console.error("website publish failed", e));
  }, [cfg, publishSite]);

  const saveJob = useCallback(async (j) => {
    const prev = j.id && ref.current.jobs[j.id];
    const saved = await put("jobs", jobKey, j);
    if (saved.portal || (prev && prev.portal !== saved.portal)) {
      publishShop();
      setTimeout(refreshSite, 0);
    }
    return saved;
  }, [put, publishShop, refreshSite]);
  const saveCoupon = useCallback(async (c) => {
    const saved = await put("coupons", couponKey, c);
    if (((cfg.website || {}).couponIds || []).includes(saved.id)) setTimeout(refreshSite, 0);
    return saved;
  }, [put, cfg, refreshSite]);
  const saveOrder = useCallback((o) => put("orders", orderKey, o), [put]);
  /* one spec per year/make/model/engine; the key is the id so a re-save replaces */
  const saveSpec = useCallback((sp) => put("specs", specStoreKey, { ...sp, id: specKey(sp).replace(/[^A-Za-z0-9|.-]/g, "_") }), [put]);

  /* One sequence for estimates, ROs and invoices, like a modern shop
     system: the number never changes as the ticket moves along, so the
     customer's paperwork always matches. Two devices creating tickets at
     the same second while offline could collide; the list flags a
     duplicate number if that ever happens. */
  const takeNumber = useCallback(async () => {
    const cur = ref.current.counters;
    const n = Number(cur.nextOrder) || Number(cfg.nextOrderNumber) || 1001;
    const counters = { ...cur, nextOrder: n + 1 };
    commit({ ...ref.current, counters });
    await sSet(COUNTERS_KEY, counters);
    return n;
  }, [cfg.nextOrderNumber, commit]);

  const createOrder = useCallback(
    async ({ customerId = null, vehicleId = null, status = STATUS.estimate, writerId = null, dept = null, lines = [] } = {}) => {
      const number = await takeNumber();
      return saveOrder({
        number,
        status,
        dept, // the department it was started in (oil, tires, mech); its work adds the rest
        customerId,
        vehicleId,
        mileageIn: "", // entered fresh at the counter, not prefilled from the car's last visit
        mileageOut: "",
        concern: "",
        notes: "",
        writerId,
        techId: null,
        lines: Array.isArray(lines) ? lines : [], // a ticket can open with work already on it (e.g. a warranty credit)
        payments: [],
        recommendations: [],
        stockApplied: false,
        history: [{ at: Date.now(), what: "created" }],
      });
    },
    [takeNumber, saveOrder]
  );

  /* Adjust on-hand for every inventory part on the ticket. */
  const moveStock = useCallback(
    async (order, sign) => {
      const parts = { ...ref.current.parts };
      const writes = [];
      for (const m of stockMoves(order)) {
        const p = parts[m.partId];
        if (!p) continue;
        const next = { ...p, onHand: round2((Number(p.onHand) || 0) - sign * m.qty), updatedAt: Date.now() };
        parts[m.partId] = next;
        writes.push(sSet(partKey(next.id), next));
      }
      commit({ ...ref.current, parts });
      await Promise.all(writes);
    },
    [commit]
  );

  const setStatus = useCallback(
    async (order, to, customer) => {
      if (!canTransition(order.status, to)) throw new Error(`Can't move a ${order.status} ticket to ${to}`);
      const now = Date.now();
      let next = { ...order, status: to, history: [...(order.history || []), { at: now, what: to }] };
      if (to === STATUS.open) {
        if (!order.approvedAt) next.approvedAt = now;
        /* reopening a posted invoice: undo the post so re-posting is clean
           — put the stock back and let it price live again while edited */
        if (order.status === STATUS.invoiced) {
          if (order.stockApplied) {
            await moveStock(next, -1);
            next.stockApplied = false;
          }
          next.invoicedAt = null;
          next.rules = null;
        }
      }
      if (to === STATUS.invoiced) {
        next.invoicedAt = now;
        next.rules = snapshotRules(cfg, customer);
        if (!order.stockApplied) {
          await moveStock(next, +1);
          next.stockApplied = true;
        }
        /* remember the mileage on the car */
        const veh = next.vehicleId ? ref.current.vehicles[next.vehicleId] : null;
        const miles = Number(next.mileageOut || next.mileageIn);
        if (veh && miles && miles > (Number(veh.mileage) || 0)) await saveVehicle({ ...veh, mileage: miles });
      }
      if (to === STATUS.deleted) next.deletedAt = now;
      if (to === STATUS.void) {
        next.voidedAt = now;
        if (order.stockApplied) {
          await moveStock(next, -1);
          next.stockApplied = false;
        }
      }
      const saved = await saveOrder(next);
      if ((to === STATUS.invoiced || to === STATUS.void) && saved.customerId) publishCustomer(saved.customerId);
      return saved;
    },
    [cfg, moveStock, saveOrder, saveVehicle, publishCustomer]
  );

  /* everything at once, for switching the portal on or after an import */
  const publishAll = useCallback(async () => {
    const d = ref.current;
    let n = 0;
    for (const c of Object.values(d.customers)) {
      if (c.active === false || !String(c.email || "").trim()) continue;
      publishCustomer(c.id);
      n++;
    }
    publishShop();
    return n;
  }, [publishCustomer, publishShop]);

  return {
    ...data,
    saveCustomer,
    saveVehicle,
    savePart,
    savePartsBulk,
    saveCustomersBulk,
    saveVehiclesBulk,
    saveOrdersBulk,
    saveVendor,
    saveJob,
    saveCoupon,
    saveOrder,
    saveSpec,
    createOrder,
    setStatus,
    publishShop,
    publishCustomer,
    publishAll,
    buildSite,
    publishSite,
  };
}

/* ---------- lookups (pure) ---------- */
export const customerName = (c) => {
  if (!c) return "Walk-in";
  const n = [c.first, c.last].filter(Boolean).join(" ").trim();
  return n || c.company || "Unnamed";
};
export const vehicleName = (v) =>
  v ? [v.year, v.make, v.model, v.submodel].filter(Boolean).join(" ") || "Vehicle" : "No vehicle";
export const activeList = (map) =>
  Object.values(map || {}).filter((r) => r.active !== false);
export const vehiclesOf = (vehicles, customerId) =>
  activeList(vehicles).filter((v) => v.customerId === customerId);
/* deleted tickets are gone from every screen; the record stays behind
   only so other computers learn about the deletion */
export const isLive = (o) => o && o.status !== "deleted";
export const ordersOf = (orders, { customerId, vehicleId }) =>
  Object.values(orders || {})
    .filter(isLive)
    .filter((o) => (vehicleId ? o.vehicleId === vehicleId : o.customerId === customerId))
    .sort((a, b) => b.createdAt - a.createdAt);

export function searchText(q, ...fields) {
  const needle = String(q || "").trim().toLowerCase();
  if (!needle) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return needle.split(/\s+/).every((w) => hay.includes(w));
}
