import { useState, useEffect, useRef } from "react";
import { Modal } from "./ui.jsx";
import { startChecklist, optionsOf, isProblem, cycle, withDepthDefault, displayValue, parsePressure, formatPressure, applyEquipment, fitChecklistToCar, DEFAULT_CHECKLIST } from "../lib/checklist.js";
import { motorVehicleFor, motorFluids, motorMaintenance } from "../lib/motor.js";
import { bayNote } from "../lib/bayChecklist.js";

/* The service checklist, driven from the keyboard: Enter takes the
   answer and moves on, Space (or the arrows) picks a different one,
   1–9 jumps straight to a choice, Backspace goes back. Items whose
   part or service is on the ticket start at Replaced. Closing saves.
   `skipServices` are the services checked off for this car on the service
   review; their items are left off the checklist. */
export function ChecklistModal({ cfg, order, vehicle, prior, parts, skipServices, onSave, onCancel }) {
  const cfgItems = cfg.checklist && cfg.checklist.length ? cfg.checklist : undefined;
  const fresh = !(order.checklist && order.checklist.items && order.checklist.items.length);
  const [fit] = useState(() =>
    fitChecklistToCar(
      fresh ? startChecklist(cfgItems, order.lines, prior, parts) : order.checklist.items.map((x) => ({ ...x })),
      cfgItems,
      skipServices,
      { off: fresh ? [] : order.checklist.off, lines: order.lines, prior, parts }
    )
  );
  const [items, setItems] = useState(fit.items);
  const openedRef = useRef(fit.items); // the list as this window started, to tell what the desk changed
  const offLabels = fit.off.map((id) => ((cfgItems || DEFAULT_CHECKLIST).find((c) => c.id === id) || {}).label).filter(Boolean);

  // On a fresh checklist, mark fluids the car doesn't have as N/A — but only from
  // real MOTOR data, never the sample fallback.
  useEffect(() => {
    if (!fresh) return;
    if (!vehicle || (String(vehicle.vin || "").trim().length !== 17 && !(vehicle.motor && vehicle.motor.baseVehicleId))) return;
    let live = true;
    (async () => {
      try {
        const v = await motorVehicleFor(vehicle);
        if (!live || !v.vehicle || v.sample) return;
        const [f, m] = await Promise.all([motorFluids(v.vehicle.baseVehicleId), motorMaintenance(v.vehicle.baseVehicleId, v.vehicle.engineId)]);
        if (!live || f.sample || m.sample) return;
        const names = [...(f.fluids || []).map((x) => x.name), ...(m.services || []).map((x) => x.name)];
        setItems((cur) => applyEquipment(cur, cfgItems, names));
      } catch { /* offline / not set up — leave the checklist as-is */ }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [idx, setIdx] = useState(0);
  const inputRef = useRef(null);
  const rearRef = useRef(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const cur = items[idx];
  const opts = cur && cur.kind === "choice" ? optionsOf(cur, cfgItems) : [];

  const setVal = (v) => setItems((a) => a.map((x, i) => (i === idx ? { ...x, value: v } : x)));
  const finish = () => onSave(itemsRef.current, fit.off, openedRef.current);
  const go = (n) => {
    if (n < 0) return;
    if (n >= items.length) return finish();
    setItems((a) => withDepthDefault(a, n));
    setIdx(n);
  };

  /* Focus (and select, so the default is easy to overwrite) only when the
     step changes — not on every keystroke, or typing a second digit would
     land on a re-selected field and replace the first. */
  useEffect(() => {
    const it = itemsRef.current[idx];
    if (it && it.kind !== "choice" && inputRef.current) {
      inputRef.current.focus();
      if (inputRef.current.select) inputRef.current.select();
    }
  }, [idx]);

  useEffect(() => {
    const onKey = (e) => {
      if (!cur || e.metaKey || e.ctrlKey || e.altKey) return;
      const inText = e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA");
      if (e.key === "Enter") {
        e.preventDefault();
        /* Tire pressure has two boxes: the first Enter jumps from the front
           box to the rear box, the next Enter moves on to the next step. */
        if (cur.kind === "pressure" && document.activeElement === inputRef.current && rearRef.current) {
          rearRef.current.focus();
          rearRef.current.select();
          return;
        }
        go(idx + 1);
        return;
      }
      if (cur.kind !== "choice" && inText) return; // typing a number or pressure
      if (e.key === " " || e.code === "Space" || e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        if (opts.length) setVal(cycle(opts, cur.value, 1));
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        if (opts.length) setVal(cycle(opts, cur.value, -1));
      } else if (e.key === "Backspace") {
        e.preventDefault();
        go(idx - 1);
      } else if (/^[1-9]$/.test(e.key) && opts[Number(e.key) - 1]) {
        e.preventDefault();
        setVal(opts[Number(e.key) - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!cur) return null;
  return (
    <Modal title="Service checklist" onClose={finish} size="xwide">
      <div className="ckWrap">
        <ol className="ckList">
          {items.map((it, i) => (
            <li key={it.id} className={i === idx ? "cur" : i < idx ? "done" : ""} onClick={() => go(i)}>
              <span className="n">{i + 1}</span>
              <span className="lbl">{it.label}</span>
              <span className="val">{displayValue(it) || "—"}</span>
            </li>
          ))}
        </ol>
        <div className="ckCur">
          <div className="ckStep">
            {idx + 1} of {items.length}
          </div>
          <h3>{cur.label}</h3>
          {cur.auto && <p className="muted" style={{ marginTop: 0 }}>On this ticket, so it's marked Replaced.</p>}
          {cur.kind === "choice" ? (
            <div className="ckOpts">
              {opts.map((o, i) => (
                <button
                  key={o}
                  className={`btn ${o === cur.value ? "primary" : ""}`}
                  onClick={(e) => {
                    setVal(o);
                    e.currentTarget.blur();
                  }}
                >
                  <kbd>{i + 1}</kbd>
                  {o}
                </button>
              ))}
            </div>
          ) : cur.kind === "pressure" ? (
            (() => {
              const { f, r } = parsePressure(cur.value);
              return (
                <div className="ckPsi">
                  <label>
                    <span>Front</span>
                    <input
                      ref={inputRef}
                      inputMode="numeric"
                      value={f}
                      onChange={(e) => setVal(formatPressure(e.target.value, r))}
                      placeholder="35"
                    />
                    <span className="muted">psi</span>
                  </label>
                  <label>
                    <span>Rear</span>
                    <input
                      ref={rearRef}
                      inputMode="numeric"
                      value={r}
                      onChange={(e) => setVal(formatPressure(f, e.target.value))}
                      placeholder="35"
                    />
                    <span className="muted">psi</span>
                  </label>
                </div>
              );
            })()
          ) : (
            <div className="ckText">
              <input
                ref={inputRef}
                inputMode={cur.kind === "depth" ? "numeric" : "text"}
                value={cur.value || ""}
                onChange={(e) => setVal(cur.kind === "depth" ? e.target.value.replace(/[^0-9]/g, "").slice(0, 2) : e.target.value)}
                placeholder={cur.kind === "depth" ? "8" : "F35 R35"}
              />
              {cur.kind === "depth" && <span className="muted">/32nds</span>}
            </div>
          )}
          {offLabels.length > 0 && (
            <p className="muted" style={{ fontSize: 13 }}>
              Not on this car, so left off: {offLabels.join(", ")}. Change it on the service review.
            </p>
          )}
          <div className="ckKeys">
            <b>Enter</b> next · <b>Space</b> or arrows change · <b>1–9</b> pick · <b>Backspace</b> back · <b>Esc</b> saves and closes
          </div>
          <div className="rowBtns">
            <button className="btn primary" onClick={() => go(idx + 1)}>
              {idx === items.length - 1 ? "Done" : "Next"}
            </button>
            <button className="btn ghost" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* The filled checklist on the ticket */
export function ChecklistCard({ order, locked, onOpen }) {
  const items = order.checklist && order.checklist.items ? order.checklist.items : null;
  if (!items && locked) return null;
  return (
    <div className="card">
      <div className="cardHead">
        <h3>Service checklist</h3>
        {!locked && (
          <button className="btn tiny" onClick={onOpen}>
            {items ? "Edit" : "Start"}
          </button>
        )}
      </div>
      {items && bayNote(order.checklist) && (
        <p className="muted" style={{ margin: "0 0 8px", fontSize: 13 }}>
          {bayNote(order.checklist)}
        </p>
      )}
      {items ? (
        <div className="ckGrid">
          {items.map((it) => (
            <div key={it.id} style={{ display: "contents" }}>
              <span>{it.label}</span>
              <strong className={it.kind === "choice" && isProblem(it.value) ? "ckBad" : undefined}>{displayValue(it) || "—"}</strong>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Not done yet. It opens on its own when the ticket is approved to a repair order, or tap Start.
        </p>
      )}
    </div>
  );
}
