import { useState, useEffect, useRef } from "react";
import "./desk.css";
import { useShop, vehicleName } from "./useShop.js";
import { useBayDone } from "./bayDone.js";
import { newlyDone } from "../lib/bayDone.js";
import { Orders } from "./Orders.jsx";
import { OrderEditor } from "./OrderEditor.jsx";
import { Customers } from "./Customers.jsx";
import { Inventory } from "./Inventory.jsx";
import { Tires } from "./Tires.jsx";
import { Warranties } from "./Warranties.jsx";
import { Vendors } from "./Vendors.jsx";
import { Jobs } from "./Jobs.jsx";
import { Coupons } from "./Coupons.jsx";
import { Staff } from "./Staff.jsx";
import { Reports } from "./Reports.jsx";
import { Analytics } from "./Analytics.jsx";
import { DeskSettings } from "./DeskSettings.jsx";
import { EmailCenter } from "./EmailCenter.jsx";
import { dailyEmailTick, drainTick, postcardsWaiting } from "./emailRunner.js";
import { PrintTicket } from "./PrintTicket.jsx";
import { StartTicket } from "./StartTicket.jsx";
import { SignatureStation } from "./Signing.jsx";
import { BayDisplay } from "./BayDisplay.jsx";
import { enterFullscreen, leaveFullscreen, useKioskScreen } from "./kiosk.js";
import { Fleet } from "./Fleet.jsx";
import { Cashier, dueOrders } from "./Cashier.jsx";
import { AppointmentRequests } from "./AppointmentRequests.jsx";
import { TireOrders } from "./TireOrders.jsx";
import { cloud } from "../storage/index.js";
import { DEMO } from "../lib/demo.js";
import { quoteToLines } from "../lib/tireconnect.js";
import { uid } from "../lib/ids.js";
import { activeDepts, DEPTS, startStatus } from "../lib/departments.js";
import { editionOf } from "../lib/edition.js";
import defaultLogo from "../assets/genie-logo.png";

/* The front desk: tickets, customers, parts, reports. */

const PAGES = [
  ["orders", "Tickets"],
  ["cashier", "Cashier"],
  ["requests", "Requests"],
  ["tireorders", "Tire orders"],
  ["customers", "Customers"],
  ["fleet", "Fleet"],
  ["inventory", "Inventory"],
  ["tires", "Tire inventory"],
  ["warranties", "Warranties"],
  ["jobs", "Canned jobs"],
  ["coupons", "Coupons"],
  ["email", "Marketing"],
  ["vendors", "Vendors"],
  ["staff", "Staff"],
  ["reports", "Reports"],
  ["analytics", "Analytics"],
  ["signpad", "Signature pad"],
  ["baydisplay", "Bay display"],
  ["settings", "Settings"],
];

const lsGet = (k) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};
const lsDel = (k) => {
  try {
    localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
};

export function Desk({ cfg, saveCfg, roster, saveRoster, flash }) {
  const shop = useShop(cfg);

  /* name the browser tab after the product this shop runs */
  const productName = editionOf(cfg).name;
  useEffect(() => {
    try {
      document.title = productName;
    } catch {
      /* no document */
    }
  }, [productName]);

  /* automatic emails: check once a day who's due, and every 15 minutes nudge
     the sender to send what's waiting (see emailRunner.js) */
  const shopRef = useRef(shop);
  shopRef.current = shop;
  useEffect(() => {
    if (!shop.loaded) return;
    const tick = () => {
      dailyEmailTick(shopRef.current, cfg).catch((e) => console.error("email automations", e));
      if (cfg.email && cfg.email.enabled !== false && cfg.email.fromEmail) drainTick();
    };
    const first = setTimeout(tick, 20000);
    const every = setInterval(tick, 15 * 60000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [shop.loaded, cfg]);

  const [page, setPage] = useState("orders");

  /* weekly postcard reminder: a banner and a count on Marketing while a
     batch is waiting; "Later" hides it until tomorrow */
  const [cardsDue, setCardsDue] = useState(0);
  const [cardsHidden, setCardsHidden] = useState(() => {
    try {
      return localStorage.getItem("bb:postcardNudgeHidden") === new Date().toISOString().slice(0, 10);
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!shop.loaded || page === "email") return;
    let live = true;
    const check = () =>
      postcardsWaiting(shopRef.current, cfg)
        .then((r) => live && setCardsDue(r ? r.count : 0))
        .catch(() => {});
    const first = setTimeout(check, 8000);
    const every = setInterval(check, 6 * 3600000);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(every);
    };
  }, [shop.loaded, cfg, page]);
  const reviewCards = () => {
    try {
      localStorage.setItem("bb:emailTab", JSON.stringify("postcards"));
    } catch {
      /* private window */
    }
    setCardsDue(0);
    nav.go("email");
  };
  const laterCards = () => {
    try {
      localStorage.setItem("bb:postcardNudgeHidden", new Date().toISOString().slice(0, 10));
    } catch {
      /* private window */
    }
    setCardsHidden(true);
  };
  /* appointment requests from the website: a count on the Requests tab so a
     new one is noticed. Polled here, refreshed on the page when handled. */
  const [reqCount, setReqCount] = useState(0);
  const checkRequests = () =>
    cloud
      .listSiteRequests()
      .then((r) => setReqCount((r || []).length))
      .catch(() => {});
  /* TireConnect online orders waiting to be built into tickets */
  const [tireOrderCount, setTireOrderCount] = useState(0);
  const checkTireOrders = () =>
    cloud
      .listTireOrders()
      .then((r) => setTireOrderCount((r || []).length))
      .catch(() => {});
  const sellsTires = activeDepts(cfg).some((d) => d.id === "tires");
  useEffect(() => {
    if (!shop.loaded) return;
    let live = true;
    const check = () => {
      if (!live) return;
      checkRequests();
      if (sellsTires) checkTireOrders();
    };
    const first = setTimeout(check, 5000);
    const every = setInterval(check, 3 * 60000);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(every);
    };
  }, [shop.loaded, sellsTires]);

  const [orderId, setOrderId] = useState(null);
  const [autoPay, setAutoPay] = useState(false); // open the ticket straight to Take payment (from Cashier)
  const [customerId, setCustomerId] = useState(null);
  const [printId, setPrintId] = useState(null);
  const [starting, setStarting] = useState(false);
  /* Kiosk lock: on the signature tablet, hide the whole desk behind the
     signature pad so customers and unauthorized staff can't wander into the
     program; on a bay tablet, behind the bay display, full screen. Per-device
     (localStorage: "1" for the signature pad, "bay" for the bay display)
     with a code to get back out. It survives a reload, so the tablet opens
     straight back into its screen. */
  const [locked, setLocked] = useState(() => {
    const v = lsGet("sd:kioskLock");
    return v === "bay" ? "bay" : v === "1" ? "sign" : "";
  });

  /* "Work completed" from the bays: one map for the lists and the bay
     screens, and a notice on this desk when a tech marks a car ready (not on
     a screen that is itself showing the bays). */
  const bayDone = useBayDone();
  const doneSeen = useRef(null);
  useEffect(() => {
    if (!shop.loaded) return;
    const fresh = doneSeen.current ? newlyDone(bayDone, doneSeen.current, Date.now()) : [];
    doneSeen.current = Object.fromEntries(Object.values(bayDone).map((r) => [r.orderId, r.at]));
    if (locked || page === "baydisplay") return;
    for (const r of fresh) {
      const o = shop.orders[r.orderId];
      if (!o) continue;
      const bay = (cfg.bays || []).find((b) => b.id === r.bayId);
      const v = shop.vehicles[o.vehicleId];
      flash(`${bay ? bay.name + ": " : ""}work completed on #${o.number}${v ? " · " + vehicleName(v) : ""}. Ready to check out.`, "in");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bayDone, shop.loaded]);
  const [unlocking, setUnlocking] = useState(false);
  useKioskScreen(locked === "bay");
  const employees = roster.filter((e) => e.active !== false);

  /* → true when the screen is now locked */
  const lockKiosk = (kind = "sign") => {
    const bay = kind === "bay";
    let code = lsGet("sd:kioskCode") || "";
    if (!code) {
      const set = window.prompt(`Set a code to unlock ${bay ? "this screen" : "the signature pad"} later (4–8 digits):`);
      if (set == null) return false;
      if (!/^\d{4,8}$/.test(set.trim())) {
        flash("Enter 4 to 8 digits.", "out");
        return false;
      }
      code = set.trim();
      lsSet("sd:kioskCode", code);
    }
    lsSet("sd:kioskLock", bay ? "bay" : "1");
    setPage(bay ? "baydisplay" : "signpad");
    setLocked(bay ? "bay" : "sign");
    /* full screen has to be asked for from a tap; if setting the code got in
       the way of this one, the first touch on the locked screen does it */
    if (bay) enterFullscreen();
    return true;
  };
  const tryUnlock = (entered) => {
    if (String(entered).trim() === (lsGet("sd:kioskCode") || "")) {
      lsDel("sd:kioskLock");
      if (locked === "bay") leaveFullscreen();
      setLocked("");
      setUnlocking(false);
      return true;
    }
    return false;
  };

  const nav = {
    page,
    go(p) {
      setPage(p);
      setOrderId(null);
      setCustomerId(null);
    },
    /* a department page opens its tickets in place, so Back returns there */
    openOrder(id, opts) {
      setPage((p) => (p.startsWith("dept:") || p === "cashier" ? p : "orders"));
      setOrderId(id);
      setAutoPay(!!(opts && opts.pay));
    },
    back() {
      setOrderId(null);
    },
    openCustomer(id) {
      setPage("customers");
      setCustomerId(id);
    },
    print: (id) => setPrintId(id),
  };

  /* from a customer or vehicle page the car is known; from anywhere else
     the ticket starts with the plate */
  const newTicket = async (opts) => {
    /* a ticket started from a department page belongs to it; in a single-trade
       edition (QuickLube OS, etc.) every ticket belongs to that department */
    const active = activeDepts(cfg);
    const soleDept = active.length === 1 ? active[0].id : null;
    const dept = (opts && opts.dept) || (page.startsWith("dept:") ? page.slice(5) : null) || soleDept;
    if (!opts || (!opts.customerId && !opts.vehicleId && !opts.walkIn)) {
      setStarting({ dept });
      return;
    }
    setStarting(false);
    const o = await shop.createOrder({ customerId: opts.customerId || null, vehicleId: opts.vehicleId || null, dept, status: startStatus(dept, cfg), lines: opts.lines || [] });
    nav.openOrder(o.id);
  };

  /* Turn a TireConnect online order/quote into a tires ticket: match or
     create the customer and vehicle, carry the tires and services onto the
     ticket, mark the order handled, then open the ticket. */
  const buildTireTicket = async (tireOrder) => {
    const { lines, vehicle } = quoteToLines(tireOrder.quote || {}, { id: uid });
    const digits = (s) => String(s || "").replace(/\D/g, "");
    const phone = digits(tireOrder.customer_phone);
    const email = String(tireOrder.customer_email || "").trim().toLowerCase();
    let customer = Object.values(shop.customers || {}).find(
      (c) => (phone && digits(c.phone) === phone) || (email && String(c.email || "").trim().toLowerCase() === email)
    );
    if (!customer && (tireOrder.customer_name || phone || email)) {
      const parts = String(tireOrder.customer_name || "").trim().split(/\s+/);
      customer = await shop.saveCustomer({ first: parts[0] || "Online", last: parts.slice(1).join(" "), phone: tireOrder.customer_phone || "", email: tireOrder.customer_email || "" });
    }
    let vehicleId = null;
    if (vehicle && vehicle.make && customer) {
      const veh = await shop.saveVehicle({ customerId: customer.id, year: vehicle.year || "", make: vehicle.make, model: vehicle.model || "", submodel: vehicle.submodel || "" });
      vehicleId = veh.id;
    }
    const o = await shop.createOrder({ customerId: customer ? customer.id : null, vehicleId, dept: "tires", status: startStatus("tires", cfg), lines });
    await cloud.handleTireOrder(tireOrder.id, o.id);
    checkTireOrders();
    nav.openOrder(o.id);
    flash("Ticket built from the TireConnect order");
  };

  if (!shop.loaded) {
    return (
      <div className="bootWrap">
        <div className="bootPulse" />
        <p className="bootTxt">Opening the front desk…</p>
      </div>
    );
  }

  if (locked === "bay") {
    return (
      <div className="kiosk kioskBay">
        <BayDisplay shop={shop} cfg={cfg} bayDone={bayDone} locked />
        <button className="kioskExit" onClick={() => setUnlocking(true)} title="Staff: unlock">
          🔒
        </button>
        {unlocking && <KioskUnlock onClose={() => setUnlocking(false)} onTry={tryUnlock} />}
      </div>
    );
  }

  if (locked) {
    return (
      <div className="kiosk">
        <SignatureStation shop={shop} cfg={cfg} flash={flash} />
        <button className="kioskExit" onClick={() => setUnlocking(true)} title="Staff: unlock">
          🔒
        </button>
        {unlocking && <KioskUnlock onClose={() => setUnlocking(false)} onTry={tryUnlock} />}
      </div>
    );
  }

  const printOrder = printId ? shop.orders[printId] : null;
  const dueCount = dueOrders(shop, cfg).length;
  /* each department is its own page under Tickets (hidden when the shop
     runs only one) */
  const depts = activeDepts(cfg);
  const deptIds = new Set(depts.map((d) => d.id));
  const navPages = PAGES
    /* Tire inventory is only for shops that sell tires */
    .filter((pg) => !((pg[0] === "tires" || pg[0] === "warranties" || pg[0] === "tireorders") && !deptIds.has("tires")))
    .flatMap((pg) => (pg[0] === "orders" && depts.length > 1 ? [["orders", "All tickets"], ...depts.map((d) => [`dept:${d.id}`, d.label, true])] : [pg]));
  const ticketPage = page === "orders" || page === "cashier" || page.startsWith("dept:");

  return (
    <>
      <div className="desk">
        <nav className="deskNav">
          <div className="deskBrand">
            <img className="brandLogo" src={cfg.logo || defaultLogo} alt="" />
            <strong>{cfg.shopName}</strong>
            <span>{editionOf(cfg).short}</span>
            {DEMO && <span className="brandDemoNote">Your shop's logo &amp; name go here — set them in Settings</span>}
          </div>
          {navPages.map(([k, label, sub]) => (
            <button key={k} className={`deskNavBtn ${sub ? "sub" : ""} ${page === k ? "on" : ""}`} onClick={() => nav.go(k)}>
              {label}
              {k === "cashier" && dueCount > 0 && <span className="navCount">{dueCount}</span>}
              {k === "requests" && reqCount > 0 && (
                <span className="navCount" title={`${reqCount} appointment request${reqCount === 1 ? "" : "s"} waiting`}>
                  {reqCount}
                </span>
              )}
              {k === "tireorders" && tireOrderCount > 0 && (
                <span className="navCount" title={`${tireOrderCount} tire order${tireOrderCount === 1 ? "" : "s"} waiting`}>
                  {tireOrderCount}
                </span>
              )}
              {k === "email" && cardsDue > 0 && (
                <span title={`${cardsDue} postcards ready to mail`} style={{ marginLeft: 8, background: "var(--amber, #d9a400)", color: "#15171b", borderRadius: 99, padding: "1px 8px", fontSize: 12, fontWeight: 700 }}>
                  {cardsDue}
                </span>
              )}
            </button>
          ))}
          <div className="deskNavFoot">
            <button className="btn primary" onClick={() => newTicket()}>
              New ticket
            </button>
          </div>
        </nav>
        <div className="deskMain">
          {cardsDue > 0 && !cardsHidden && page !== "email" && (
            <div role="status" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", margin: "12px 16px 0", padding: "10px 14px", borderRadius: 10, background: "rgba(217,164,0,.14)", border: "1px solid rgba(217,164,0,.45)" }}>
              <span>
                📬 <b>{cardsDue} oil change postcard{cardsDue === 1 ? "" : "s"}</b> ready to mail this week.
              </span>
              <span style={{ flex: 1 }} />
              <button className="btn primary" onClick={reviewCards}>
                Review and mail
              </button>
              <button className="btn" onClick={laterCards}>
                Later
              </button>
            </div>
          )}
          {ticketPage &&
            (orderId ? (
              <OrderEditor key={orderId} orderId={orderId} shop={shop} cfg={cfg} employees={employees} nav={nav} flash={flash} autoPay={autoPay} bayDone={bayDone} />
            ) : page === "cashier" ? (
              <Cashier shop={shop} cfg={cfg} nav={nav} bayDone={bayDone} />
            ) : (
              <Orders key={page} shop={shop} cfg={cfg} nav={nav} onNew={newTicket} flash={flash} dept={page.startsWith("dept:") ? page.slice(5) : null} bayDone={bayDone} />
            ))}
          {page === "customers" && (
            <Customers shop={shop} cfg={cfg} nav={nav} flash={flash} customerId={customerId} onNew={newTicket} />
          )}
          {page === "requests" && <AppointmentRequests cfg={cfg} flash={flash} onChange={checkRequests} />}
          {page === "tireorders" && <TireOrders flash={flash} onBuild={buildTireTicket} onChange={checkTireOrders} />}
          {page === "fleet" && <Fleet shop={shop} cfg={cfg} nav={nav} flash={flash} onNew={newTicket} />}
          {page === "inventory" && <Inventory shop={shop} cfg={cfg} flash={flash} />}
          {page === "tires" && <Tires shop={shop} cfg={cfg} flash={flash} />}
          {page === "warranties" && <Warranties shop={shop} cfg={cfg} nav={nav} onNew={newTicket} flash={flash} />}
          {page === "jobs" && <Jobs shop={shop} cfg={cfg} flash={flash} />}
          {page === "coupons" && <Coupons shop={shop} cfg={cfg} flash={flash} />}
          {page === "email" && <EmailCenter shop={shop} cfg={cfg} saveCfg={saveCfg} flash={flash} />}
          {page === "vendors" && <Vendors shop={shop} flash={flash} nav={nav} />}
          {page === "staff" && <Staff roster={roster} saveRoster={saveRoster} flash={flash} />}
          {page === "reports" && <Reports shop={shop} cfg={cfg} employees={roster} nav={nav} />}
          {page === "analytics" && <Analytics shop={shop} cfg={cfg} nav={nav} flash={flash} />}
          {page === "signpad" && <SignatureStation shop={shop} cfg={cfg} flash={flash} onLock={() => lockKiosk("sign")} />}
          {page === "baydisplay" && <BayDisplay shop={shop} cfg={cfg} bayDone={bayDone} onLock={() => lockKiosk("bay")} />}
          {page === "settings" && (
            <DeskSettings
              cfg={cfg}
              saveCfg={async (next) => {
                await saveCfg(next);
                if (next.portalEnabled) setTimeout(() => shop.publishShop(), 0);
              }}
              flash={flash}
              roster={roster}
              saveRoster={saveRoster}
              shop={shop}
            />
          )}
        </div>
      </div>
      {starting && (
        <StartTicket
          shop={shop}
          cfg={cfg}
          title={starting.dept ? `New ${(DEPTS.find((x) => x.id === starting.dept) || {}).noun || "ticket"}` : "New ticket"}
          startsAs={startStatus(starting.dept, cfg) === "open" ? "ticket" : "estimate"}
          onClose={() => setStarting(false)}
          onStart={(opts) => newTicket({ ...opts, dept: starting.dept, walkIn: !opts.customerId && !opts.vehicleId })}
        />
      )}
      {printOrder && <PrintTicket order={printOrder} shop={shop} cfg={cfg} employees={roster} onClose={() => setPrintId(null)} />}
    </>
  );
}

/* The code prompt to leave kiosk mode. */
function KioskUnlock({ onClose, onTry }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState(false);
  const submit = () => {
    if (!onTry(code)) {
      setErr(true);
      setCode("");
    }
  };
  return (
    <div className="kioskGate" onClick={onClose}>
      <div className="kioskGateCard" onClick={(e) => e.stopPropagation()}>
        <h3>Staff code</h3>
        <input
          type="password"
          inputMode="numeric"
          autoFocus
          value={code}
          onChange={(e) => {
            setCode(e.target.value.replace(/\D/g, "").slice(0, 8));
            setErr(false);
          }}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder="Enter code"
        />
        {err && <p className="fldErr" style={{ margin: "6px 0 0" }}>Wrong code.</p>}
        <div className="rowBtns" style={{ marginTop: 12 }}>
          <button className="btn primary" onClick={submit} disabled={!code}>
            Unlock
          </button>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
