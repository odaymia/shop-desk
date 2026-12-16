import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cloud, sGet, sSet, sDel, sList } from "../storage/index.js";
import { bayCheckKey, pitCheckKey, BAYCHECK_PREFIX, PITCHECK_PREFIX } from "../lib/keys.js";
import { optionsOf, priorChecklist, parsePressure, formatPressure, RECOMMEND, DEFAULT_CHECKLIST, SIDE_LABEL, isProblem, problemText } from "../lib/checklist.js";
import { skippedServices, DEFAULT_SERVICE_INTERVALS } from "../lib/serviceReview.js";
import { bayChecklistView, setBayValue, confirmRest, bayRecord, bayProgress, isChecked, hasOpenFindings } from "../lib/bayChecklist.js";

/* The service checklist on the bay's own screen, filled by touch: tap the
   answer for each item. Every tap is saved to the bay's record for this
   ticket (never to the ticket itself; see src/lib/bayChecklist.js), and the
   front desk's ticket picks it up from there.

   useBayChecklist is the state: what to show, how far along it is, and the
   taps. `side` is whose part of the list: "top" or "pit" (under the car),
   each saved on its own. `readOnly` once the ticket is posted. */
const keyFor = (side, orderId) => (side === "pit" ? pitCheckKey : bayCheckKey)(orderId);

export function useBayChecklist({ order, vehicle, shop, cfg, bayId, on, side = "top" }) {
  const orderId = order ? order.id : null;
  const [rec, setRec] = useState(null);
  const recRef = useRef(null);
  recRef.current = rec;

  useEffect(() => {
    setRec(null);
    if (!on || !orderId) return undefined;
    const key = keyFor(side, orderId);
    let live = true;
    const load = () => sGet(key, null).then((r) => live && setRec(r && r.orderId === orderId ? r : null));
    load();
    const stop = cloud.subscribe((e) => {
      if (e.type === "data" && (e.keys || []).includes(key)) load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [on, orderId, side]);

  const cfgItems = cfg.checklist && cfg.checklist.length ? cfg.checklist : undefined;
  const skipKey = vehicle && Array.isArray(vehicle.serviceSkip) ? vehicle.serviceSkip.join("|") : "";
  const view = useMemo(() => {
    if (!on || !order) return null;
    const intervals = cfg.serviceIntervals && cfg.serviceIntervals.length ? cfg.serviceIntervals : DEFAULT_SERVICE_INTERVALS;
    return bayChecklistView({
      order,
      rec: rec && rec.orderId === order.id ? rec : null,
      cfgItems,
      parts: shop.parts,
      prior: priorChecklist(shop.orders, order.vehicleId, order.id),
      skipServices: skippedServices(intervals, { serviceSkip: skipKey ? skipKey.split("|") : [] }),
      side,
    });
  }, [on, side, order, rec, cfgItems, shop.parts, shop.orders, cfg.serviceIntervals, skipKey]);

  const readOnly = !order || order.status === "invoiced" || order.status === "void" || order.status === "deleted";
  const save = useCallback(
    (next) => {
      if (!order || readOnly || !next) return;
      const r = bayRecord(order, next, { now: Date.now(), bayId, prev: recRef.current, side });
      recRef.current = r;
      setRec(r);
      sSet(keyFor(side, order.id), r).catch((e) => console.error("bay checklist save failed", e));
    },
    [order, readOnly, bayId, side]
  );
  const viewRef = useRef(view);
  viewRef.current = view;
  const setValue = useCallback((id, value) => save(setBayValue(viewRef.current, id, value)), [save]);
  const checkRest = useCallback(() => save(confirmRest(viewRef.current, cfgItems)), [save, cfgItems]);

  return { side, view, found: view ? problemText(view.items) : "", progress: view ? bayProgress(view.items, view.confirmed) : { done: 0, total: 0 }, setValue, checkRest, readOnly, cfgItems };
}

/* Old bay records are only a copy of what the ticket already holds; clear
   the ones over a month old, at most once a day per device. */
export function pruneBayChecklists() {
  try {
    const KEY = "sd.bayCheckPruned";
    const today = new Date().toDateString();
    if (localStorage.getItem(KEY) === today) return;
    localStorage.setItem(KEY, today);
  } catch {
    return;
  }
  const cutoff = Date.now() - 31 * 86400000;
  Promise.all([sList(BAYCHECK_PREFIX), sList(PITCHECK_PREFIX)])
    .then(async (lists) => {
      for (const k of lists.flat()) {
        const r = await sGet(k, null);
        if (r && Number(r.at) && r.at < cutoff) await sDel(k);
      }
    })
    .catch(() => {});
}

const DEPTHS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];

export function BayChecklist({ check, title, onBack }) {
  const { side, view, progress, setValue, checkRest, readOnly, cfgItems } = check;
  if (!view) return null;
  const allDone = progress.total > 0 && progress.done === progress.total;
  const offLabels = (view.off || []).map((id) => ((cfgItems || DEFAULT_CHECKLIST).find((c) => c.id === id) || {}).label).filter(Boolean);
  const openFindings = hasOpenFindings(view, cfgItems);
  const canCheckRest = !readOnly && (openFindings || view.items.some((it) => !isChecked(it, view.confirmed) && String(it.value || "").trim()));
  return (
    <div className="bayCheck">
      <div className="bayCheckHead">
        <button className="bayCheckBack" onClick={onBack}>
          ‹ Back to the car
        </button>
        <div className="bayCheckTitle">
          <div className="bayVeh">
            {SIDE_LABEL[side]} · {title}
          </div>
          <div className={`bayCheckCount ${allDone ? "done" : ""}`}>{allDone ? "✓ Checklist done" : `${progress.done} of ${progress.total} checked`}</div>
        </div>
      </div>
      {readOnly && <p className="bayCheckNote">This ticket is closed, so the checklist can't be changed here.</p>}
      <div className="bayCheckRows">
        {view.items.map((it) => (
          <CheckRow key={it.id} item={it} checked={isChecked(it, view.confirmed)} options={it.kind === "choice" ? optionsOf(it, cfgItems) : []} readOnly={readOnly} onValue={(v) => setValue(it.id, v)} />
        ))}
      </div>
      {offLabels.length > 0 && <p className="bayCheckNote">Not on this car, so left off: {offLabels.join(", ")}.</p>}
      <div className="bayCheckFoot">
        {canCheckRest && (
          <button className="bayCheckRest" onClick={checkRest}>
            {openFindings ? "No other problems · check off the rest" : "The rest are as shown"}
          </button>
        )}
        <button className="bayCheckBack" onClick={onBack}>
          {allDone ? "Done · back to the car" : "Back to the car"}
        </button>
      </div>
    </div>
  );
}

function CheckRow({ item, checked, options, readOnly, onValue }) {
  const lockedByTicket = !!item.auto;
  const bad = checked && item.kind === "choice" && isProblem(item.value);
  return (
    <div className={`bayCheckRow ${checked ? "checked" : ""} ${bad ? "bad" : ""}`}>
      <div className="bayCheckLabel">
        <span className="bayCheckTick">{bad ? "!" : checked ? "✓" : ""}</span>
        {item.label}
      </div>
      <div className="bayCheckAns">
        {lockedByTicket ? (
          <span className="bayOpt on locked">{item.value} · on the ticket</span>
        ) : item.kind === "choice" ? (
          options.map((o) => (
            <button key={o} disabled={readOnly} className={`bayOpt ${item.value === o ? (checked ? "on" : "shown") : ""} ${o === RECOMMEND ? "rec" : isProblem(o) ? "bad" : ""}`} onClick={() => onValue(o)}>
              {o}
            </button>
          ))
        ) : item.kind === "depth" ? (
          <>
            {DEPTHS.map((d) => (
              <button key={d} disabled={readOnly} className={`bayOpt num ${String(item.value) === d ? "on" : ""}`} onClick={() => onValue(d)}>
                {d}
              </button>
            ))}
            <span className="bayCheckUnit">/32nds</span>
          </>
        ) : item.kind === "pressure" ? (
          <Pressure item={item} checked={checked} readOnly={readOnly} onValue={onValue} />
        ) : (
          <TextAnswer item={item} checked={checked} readOnly={readOnly} onValue={onValue} />
        )}
      </div>
    </div>
  );
}

/* Front and rear, each nudged a pound at a time; OK takes them as shown. */
function Pressure({ item, checked, readOnly, onValue }) {
  const { f, r } = parsePressure(item.value);
  const step = (which, by) => {
    const cur = { f: Number(f) || 35, r: Number(r) || 35 };
    cur[which] = Math.min(120, Math.max(10, cur[which] + by));
    onValue(formatPressure(cur.f, cur.r));
  };
  const side = (which, label, val) => (
    <span className="bayPsi">
      <span className="bayPsiLabel">{label}</span>
      <button disabled={readOnly} className="bayOpt num" onClick={() => step(which, -1)} aria-label={`${label} down`}>
        −
      </button>
      <b>{val || "—"}</b>
      <button disabled={readOnly} className="bayOpt num" onClick={() => step(which, 1)} aria-label={`${label} up`}>
        +
      </button>
    </span>
  );
  return (
    <>
      {side("f", "Front", f)}
      {side("r", "Rear", r)}
      <button disabled={readOnly || !item.value} className={`bayOpt ${checked ? "on" : "shown"}`} onClick={() => onValue(item.value)}>
        {checked ? "psi ✓" : "OK"}
      </button>
    </>
  );
}

function TextAnswer({ item, checked, readOnly, onValue }) {
  const [text, setText] = useState(item.value || "");
  useEffect(() => setText(item.value || ""), [item.value]);
  return (
    <>
      <input className="bayCheckInput" value={text} disabled={readOnly} onChange={(e) => setText(e.target.value)} />
      <button disabled={readOnly || !text.trim()} className={`bayOpt ${checked && text === (item.value || "") ? "on" : "shown"}`} onClick={() => onValue(text.trim())}>
        {checked && text === (item.value || "") ? "✓" : "OK"}
      </button>
    </>
  );
}
