import { useState, useEffect, useRef, useCallback } from "react";
import { Desk } from "./desk/Desk.jsx";
import { Setup } from "./components/Setup.jsx";
import { Toast } from "./components/Toast.jsx";
import { DEFAULT_CFG } from "./lib/config.js";
import { withPitItems } from "./lib/checklist.js";
import { CFG_KEY, ROSTER_KEY } from "./lib/keys.js";
import { cloud, sGet, sSet, sList, sDel, storageReady } from "./storage/index.js";
import { DEMO, demoPrograms, seedDemoIfEmpty, resetDemo } from "./lib/demo.js";

/* Saved settings over the defaults. `catalogs` is merged key by key, not
   replaced, so a catalog added to the defaults later (e.g. Valvoline) shows
   up for shops that saved their settings before it existed, without
   overriding any catalog they turned on or off. */
const mergeCfg = (c) => ({ ...DEFAULT_CFG, ...withPitItems(c), catalogs: { ...DEFAULT_CFG.catalogs, ...(c && c.catalogs) } });

/* Root: loads settings and the shared staff list, then shows the desk.
   No PIN — this runs on the counter PC signed in with the shop account.
   Roles (who can see reports, who can void) are on the roadmap. */
export default function App() {
  const [ready, setReady] = useState(false);
  const [cfg, setCfg] = useState(DEFAULT_CFG);
  const [roster, setRoster] = useState([]);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  useEffect(() => {
    (async () => {
      /* Open from the local copy first. Reads come straight from IndexedDB,
         which is independent of the cloud, so the desk shows up even with no
         signal or a stalled sign-in. Cloud sync then starts in the
         background — it must never gate this screen, or a slow getSession
         (or a big post-import outbox) leaves the counter PC spinning. */
      if (DEMO) await seedDemoIfEmpty(sGet, sSet);
      const c = await sGet(CFG_KEY, null);
      if (c) {
        let base = mergeCfg(c);
        /* the demo URL pins which product is being shown (?demo=tire, etc.) */
        if (DEMO && demoPrograms()) base = { ...base, programs: demoPrograms() };
        setCfg(base);
      }
      setRoster((await sGet(ROSTER_KEY, [])) || []);
      setReady(true);
      storageReady().catch((e) => console.error("cloud init failed", e));
    })();
  }, []);

  /* another computer, or the time clock, changed something we hold */
  useEffect(
    () =>
      cloud.subscribe(async (e) => {
        if (e.type !== "data") return;
        const keys = e.keys || [];
        if (keys.includes(CFG_KEY)) {
          const c = await sGet(CFG_KEY, null);
          if (c) setCfg(mergeCfg(c));
        }
        if (keys.includes(ROSTER_KEY)) setRoster((await sGet(ROSTER_KEY, [])) || []);
      }),
    []
  );

  const flash = useCallback((text, tone) => {
    setToast({ text, tone });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  }, []);

  const saveCfg = useCallback(async (next) => {
    setCfg(next);
    await sSet(CFG_KEY, next);
  }, []);
  /* the desk republishes the shop's public card after settings change */
  const saveRoster = useCallback(async (next) => {
    setRoster(next);
    await sSet(ROSTER_KEY, next);
  }, []);

  if (!ready)
    return (
      <div className="root">
        <div className="bootWrap">
          <div className="bootPulse" />
          <p className="bootTxt">Opening the front desk…</p>
        </div>
      </div>
    );

  if (!cfg.shopName)
    return (
      <div className="root">
        <Setup cfg={cfg} onDone={saveCfg} />
      </div>
    );

  return (
    <div className={`root ${DEMO ? "demo" : ""}`}>
      {DEMO && (
        <div className="demoBanner">
          <span>
            <strong>Demo</strong> — sample data for a made-up shop. Everything stays in this browser; nothing is saved to
            the cloud. Explore freely.
          </span>
          <button
            className="btn tiny"
            onClick={() => {
              if (window.confirm("Reset the demo back to the original sample data?")) resetDemo(sList, sDel);
            }}
          >
            Reset demo
          </button>
        </div>
      )}
      <Desk cfg={cfg} saveCfg={saveCfg} roster={roster} saveRoster={saveRoster} flash={flash} />
      <Toast text={toast?.text} tone={toast?.tone} />
    </div>
  );
}
