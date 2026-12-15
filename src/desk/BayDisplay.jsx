import { useEffect, useMemo, useRef, useState } from "react";
import { cloud, sGet } from "../storage/index.js";
import { bayReqKey } from "../lib/keys.js";
import { bayCard } from "../lib/bay.js";
import { vehicleName } from "./useShop.js";
import { fmtDate, fmtTime } from "./ui.jsx";
import defaultLogo from "../assets/genie-logo.png";
import { useAwake } from "./kiosk.js";
import { BayChecklist, useBayChecklist, pruneBayChecklists } from "./BayChecklist.jsx";
import { markWorkDone } from "./bayDone.js";
import { isWorkDone } from "../lib/bayDone.js";

/* The shop-floor bay screen. A tablet by the bays runs this and shows — in
   big letters — the work on whatever car the front desk sent. One screen can
   watch a single bay full-size, or several bays side by side (say a big TV
   over the shop floor). The choice is remembered on the device.

   A tablet left by the bays is locked into this screen (`onLock`, from the
   desk): full screen, awake, and nothing else in the program within reach
   until someone enters the staff code. `locked` is that state: no way to
   change bays or leave from here. */
const LS_KEY = "sd.bayDisplayIds"; // JSON array of bay ids
const OLD_KEY = "sd.bayDisplayId"; // the earlier single-bay key, migrated in

const readBays = () => {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr.filter(Boolean);
    }
    const old = localStorage.getItem(OLD_KEY);
    return old ? [old] : [];
  } catch {
    return [];
  }
};
const writeBays = (ids) => {
  try {
    if (ids && ids.length) localStorage.setItem(LS_KEY, JSON.stringify(ids));
    else localStorage.removeItem(LS_KEY);
    localStorage.removeItem(OLD_KEY);
  } catch {
    /* private window / blocked storage — the choice just won't persist */
  }
};

export function BayDisplay({ shop, cfg, locked, onLock, bayDone }) {
  const bays = cfg.bays || [];
  useAwake(true); // a bay screen nobody touches must not go dark
  const [chosenIds, setChosenIds] = useState(readBays);
  /* keep the order the bays are listed in settings, and drop any that were
     removed there since this device last chose */
  const chosen = bays.filter((b) => chosenIds.includes(b.id)).map((b) => b.id);
  const [picking, setPicking] = useState(false);
  const [temp, setTemp] = useState([]);
  const [reqIds, setReqIds] = useState({}); // bayId -> orderId on that bay

  const watchKey = chosen.join(",");
  useEffect(() => {
    if (cfg.bayChecklist) pruneBayChecklists();
  }, [cfg.bayChecklist]);

  useEffect(() => {
    const ids = watchKey ? watchKey.split(",") : [];
    if (!ids.length) return;
    const mine = {};
    ids.forEach((id) => (mine[bayReqKey(id)] = true));
    const load = () =>
      Promise.all(
        ids.map((id) => sGet(bayReqKey(id), null).then((r) => [id, r && r.orderId ? r.orderId : null])),
      ).then((pairs) => setReqIds(Object.fromEntries(pairs)));
    load();
    return cloud.subscribe((e) => {
      if (e.type === "data" && (e.keys || []).some((k) => mine[k])) load();
    });
  }, [watchKey]);

  const startPick = () => {
    setTemp(chosen);
    setPicking(true);
  };
  const toggle = (id) => setTemp((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const confirm = (lock) => {
    const ordered = bays.filter((b) => temp.includes(b.id)).map((b) => b.id);
    writeBays(ordered);
    setChosenIds(ordered);
    setPicking(false);
    if (lock && onLock) onLock();
  };

  if (!bays.length)
    return (
      <div className="deskBody">
        <div className="bayIdle">
          <img src={cfg.logo || defaultLogo} alt="" />
          <p>No work areas set up yet. Add your bays under Settings → Company info → Work areas.</p>
        </div>
      </div>
    );

  if (picking || !chosen.length)
    return (
      <div className="deskBody">
        <div className="bayPick">
          <h1>Which bays should this screen show?</h1>
          <p className="muted">
            Pick one for a full-screen bay, or several to watch side by side. Remembered on this device.
            {onLock ? " On a tablet by the bays, lock it: the screen fills the tablet and stays on, and the rest of the program is out of reach until someone enters the staff code." : ""}
          </p>
          <div className="bayPickGrid">
            {bays.map((b) => {
              const on = temp.includes(b.id);
              return (
                <button key={b.id} className={`btn lg ${on ? "primary" : ""}`} onClick={() => toggle(b.id)}>
                  {on ? "✓ " : ""}
                  {b.name}
                </button>
              );
            })}
          </div>
          <div className="rowBtns" style={{ marginTop: 18 }}>
            {onLock && (
              <button className="btn primary" disabled={!temp.length} onClick={() => confirm(true)}>
                {temp.length > 1 ? `Show these ${temp.length} bays full screen and lock` : "Show full screen and lock"}
              </button>
            )}
            <button className={`btn ${onLock ? "" : "primary"}`} disabled={!temp.length} onClick={() => confirm(false)}>
              {onLock ? "Show here without locking" : temp.length > 1 ? `Show these ${temp.length} bays` : "Show bay"}
            </button>
            {!!chosen.length && (
              <button className="btn" onClick={() => setPicking(false)}>
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>
    );

  const chosenBays = bays.filter((b) => chosen.includes(b.id));
  const multi = chosenBays.length > 1;
  /* show the car only while its ticket is live — a deleted or voided ticket
     leaves the bay, back to "waiting for the next car" */
  const orderFor = (b) => {
    const o = reqIds[b.id] ? shop.orders[reqIds[b.id]] : null;
    return o && o.status !== "deleted" && o.status !== "void" ? o : null;
  };

  return (
    <div className={`bayScreen ${multi ? "bayMulti" : ""}`}>
      <div className="bayTop">
        <span className="bayName">{multi ? `${chosenBays.length} bays` : chosenBays[0].name}</span>
        {!locked && (
          <span className="bayTopBtns">
            {onLock && (
              <button className="linkish" onClick={onLock} title="Fill the screen and hide the rest of the program; a staff code gets you back">
                Full screen and lock
              </button>
            )}
            <button className="linkish" onClick={startPick}>
              Change
            </button>
          </span>
        )}
      </div>
      {multi ? (
        <div className="bayGrid">
          {chosenBays.map((b) => (
            <BayPanel key={b.id} bay={b} shop={shop} order={orderFor(b)} cfg={cfg} bayDone={bayDone} compact />
          ))}
        </div>
      ) : (
        <BayPanel bay={chosenBays[0]} shop={shop} order={orderFor(chosenBays[0])} cfg={cfg} bayDone={bayDone} />
      )}
    </div>
  );
}

/* One bay's card — full-screen on its own, or a tile in the grid (compact). */
function BayPanel({ bay, shop, order, compact, cfg, bayDone }) {
  const vehicleId = order ? order.vehicleId : null;
  const priorOrders = useMemo(() => {
    if (!vehicleId) return [];
    return Object.values(shop.orders).filter((o) => o.vehicleId === vehicleId);
  }, [shop.orders, vehicleId]);
  const card = order ? bayCard(order, { parts: shop.parts, priorOrders }) : null;
  const veh = order ? shop.vehicles[order.vehicleId] : null;
  /* the service checklist, when the shop has techs fill it at the bay: one
     bay on its own screen can fill it; a wall of bays only shows how far
     along each one is */
  const check = useBayChecklist({ order, vehicle: veh, shop, cfg: cfg || {}, bayId: bay.id, on: !!(cfg && cfg.bayChecklist) && !!order });
  const [filling, setFilling] = useState(false);
  const orderId = order ? order.id : null;
  useEffect(() => setFilling(false), [orderId]);
  const vehTitle = `${veh ? vehicleName(veh) : "Vehicle"}${veh && veh.plate ? ` · ${veh.plate}` : ""}`;
  const checkDone = check.progress.total > 0 && check.progress.done === check.progress.total;
  /* "Work completed": tells the front desk the car is ready. Its own record,
     never a change to the ticket. A second tap takes it back, but not within
     a couple of seconds, so a double tap doesn't undo itself. */
  const doneRec = order && bayDone ? bayDone[order.id] : null;
  const workDone = isWorkDone(doneRec, order);
  const lastTap = useRef(0);
  const tapDone = () => {
    if (!order || Date.now() - lastTap.current < 2000) return;
    lastTap.current = Date.now();
    markWorkDone(order, { bayId: bay.id, done: !workDone, prev: doneRec });
  };

  if (order && card && check.view && filling && !compact)
    return (
      <div className="bayPanel">
        <BayChecklist check={check} title={vehTitle} onBack={() => setFilling(false)} />
      </div>
    );

  return (
    <div className={`bayPanel ${compact ? "compact" : ""}`}>
      {compact && <div className="bayPanelName">{bay.name}</div>}
      {!order || !card ? (
        <div className="bayIdle">
          {!compact && <img src={(cfg && cfg.logo) || defaultLogo} alt="" />}
          <p>Waiting for the next car…</p>
        </div>
      ) : (
        <div className="bayCar">
          <div className="bayVeh">{vehTitle}</div>
          {check.view &&
            (compact ? (
              <div className={`bayCheckLine ${checkDone ? "done" : ""}`}>{checkDone ? "✓ Checklist done" : `Checklist · ${check.progress.done} of ${check.progress.total}`}</div>
            ) : (
              <button className={`bayCheckOpen ${checkDone ? "done" : ""}`} onClick={() => setFilling(true)}>
                <span>{checkDone ? "✓ Checklist done" : "Checklist"}</span>
                <b>{checkDone ? "Tap to look it over" : `${check.progress.done} of ${check.progress.total} checked · tap to fill it in`}</b>
              </button>
            ))}
          {card.mileage != null && (
            <div className="bayMiles">
              <span>Mileage today</span>
              <b>{card.mileage.toLocaleString()}</b>
            </div>
          )}
          {card.oil && (
            <div className="bayOil">
              <div className="bayLabel">OIL CHANGE — OIL</div>
              <div className="bayBig">{card.oil.type || "—"}</div>
              <div className="bayOilStats">
                <div className="bayStat">
                  <span>Quarts</span>
                  <b>{card.oil.quarts != null ? card.oil.quarts : "—"}</b>
                </div>
                <div className="bayStat">
                  <span>Oil filter</span>
                  <b>{card.oil.filter || "—"}</b>
                </div>
              </div>
            </div>
          )}
          {card.services.length > 0 && (
            <div className="baySvc">
              <div className="bayLabel">Work on this car</div>
              <ul>
                {card.services.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {compact
            ? workDone && <div className="bayDoneLine">✓ Work completed · {fmtTime(doneRec.at)}</div>
            : (
              <button className={`bayDone ${workDone ? "on" : ""}`} onClick={tapDone}>
                <span>{workDone ? "✓ Work completed" : "Work completed"}</span>
                <b>
                  {workDone
                    ? `The front desk was told at ${fmtTime(doneRec.at)}. Tap to take it back.`
                    : `Tap when the car is ready, so the front desk can check the customer out.${check.view && !checkDone ? ` Checklist: ${check.progress.done} of ${check.progress.total} checked.` : ""}`}
                </b>
              </button>
            )}
          {card.visits.length > 0 && (
            <div className="bayHist">
              <div className="bayLabel">Service history · last {card.visits.length}</div>
              <table className="bayHistTbl">
                <tbody>
                  {card.visits.map((v, i) => (
                    <tr key={i}>
                      <td className="bayHistDate">{v.date ? fmtDate(v.date) : "—"}</td>
                      <td className="bayHistMiles">{v.miles ? `${v.miles.toLocaleString()} mi` : "—"}</td>
                      <td className="bayHistCodes">{v.codes.length ? v.codes.join(", ") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
