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
import { SIDE_LABEL } from "../lib/checklist.js";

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

/* Which tech this screen is for: "both" (one tablet for the bay), "top"
   (over the hood) or "pit" (under the car). It decides which part of the
   service checklist the screen fills in. */
const SIDE_KEY = "sd.bayDisplaySide";
const SCREEN_SIDES = [
  ["both", "Whole car"],
  ["top", "Up top"],
  ["pit", "Under the car (pit)"],
];
const readSide = () => {
  try {
    const s = localStorage.getItem(SIDE_KEY);
    return s === "top" || s === "pit" ? s : "both";
  } catch {
    return "both";
  }
};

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
  const [side, setSide] = useState(readSide);
  const [tempSide, setTempSide] = useState(side);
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
    setTempSide(side);
    setPicking(true);
  };
  const toggle = (id) => setTemp((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const confirm = (lock) => {
    const ordered = bays.filter((b) => temp.includes(b.id)).map((b) => b.id);
    writeBays(ordered);
    setChosenIds(ordered);
    setSide(tempSide);
    try {
      localStorage.setItem(SIDE_KEY, tempSide);
    } catch {
      /* the choice just won't persist */
    }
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
          {cfg.bayChecklist && temp.length < 2 && (
            <>
              <h2 className="bayPickSub">Who uses this screen?</h2>
              <p className="muted" style={{ margin: 0 }}>
                The tech up top and the tech under the car each get their own checklist. Pick Whole car if they share one tablet.
              </p>
              <div className="bayPickGrid" style={{ marginTop: 12 }}>
                {SCREEN_SIDES.map(([id, label]) => (
                  <button key={id} className={`btn lg ${tempSide === id ? "primary" : ""}`} onClick={() => setTempSide(id)}>
                    {tempSide === id ? "✓ " : ""}
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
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
        <span className="bayName">{multi ? `${chosenBays.length} bays` : `${chosenBays[0].name}${cfg.bayChecklist && side !== "both" ? ` · ${SIDE_LABEL[side]}` : ""}`}</span>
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
        <BayPanel bay={chosenBays[0]} shop={shop} order={orderFor(chosenBays[0])} cfg={cfg} bayDone={bayDone} side={side} />
      )}
    </div>
  );
}

/* One bay's card — full-screen on its own, or a tile in the grid (compact). */
function BayPanel({ bay, shop, order, compact, cfg, bayDone, side = "both" }) {
  const vehicleId = order ? order.vehicleId : null;
  const priorOrders = useMemo(() => {
    if (!vehicleId) return [];
    return Object.values(shop.orders).filter((o) => o.vehicleId === vehicleId);
  }, [shop.orders, vehicleId]);
  const card = order ? bayCard(order, { parts: shop.parts, priorOrders }) : null;
  const veh = order ? shop.vehicles[order.vehicleId] : null;
  /* the service checklist, when the shop has techs fill it at the bay: one
     bay on its own screen can fill it; a wall of bays only shows how far
     along each one is. The tech up top and the tech under the car each have
     their own part; a screen set to one of them fills that part and shows
     how the other is doing. */
  const checkFor = { order, vehicle: veh, shop, cfg: cfg || {}, bayId: bay.id, on: !!(cfg && cfg.bayChecklist) && !!order };
  const top = useBayChecklist({ ...checkFor, side: "top" });
  const pit = useBayChecklist({ ...checkFor, side: "pit" });
  const checks = [top, pit].filter((c) => c.view && c.progress.total > 0);
  const [filling, setFilling] = useState(null); // "top" | "pit"
  const orderId = order ? order.id : null;
  useEffect(() => setFilling(null), [orderId]);
  const vehTitle = `${veh ? vehicleName(veh) : "Vehicle"}${veh && veh.plate ? ` · ${veh.plate}` : ""}`;
  const isDone = (c) => c.progress.done === c.progress.total;
  const unfinished = checks.filter((c) => !isDone(c)).map((c) => `${SIDE_LABEL[c.side]}: ${c.progress.done} of ${c.progress.total} checked.`).join(" ");
  const open = checks.find((c) => c.side === filling);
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

  if (order && card && open && !compact)
    return (
      <div className="bayPanel">
        <BayChecklist key={open.side} check={open} title={vehTitle} onBack={() => setFilling(null)} />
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
          {checks.length > 0 && (
            <div className="bayChecks">
              {checks.map((c) =>
                compact || (side !== "both" && side !== c.side) ? (
                  <div key={c.side} className={`bayCheckLine ${c.found ? "bad" : isDone(c) ? "done" : ""}`}>
                    {SIDE_LABEL[c.side]} · {isDone(c) ? "✓ checklist done" : `${c.progress.done} of ${c.progress.total} checked`}
                    {c.found ? ` · ${c.found}` : ""}
                  </div>
                ) : (
                  <button key={c.side} className={`bayCheckOpen ${c.found ? "bad" : isDone(c) ? "done" : ""}`} onClick={() => setFilling(c.side)}>
                    <span>
                      {isDone(c) ? "✓ " : ""}
                      {SIDE_LABEL[c.side]} checklist{isDone(c) ? " done" : ""}
                    </span>
                    <b>{isDone(c) ? "Tap to look it over" : `${c.progress.done} of ${c.progress.total} checked · tap to fill it in`}</b>
                    {c.found && <b>{c.found}</b>}
                  </button>
                )
              )}
            </div>
          )}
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
                    : `Tap when the car is ready, so the front desk can check the customer out.${unfinished ? ` ${unfinished}` : ""}`}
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
