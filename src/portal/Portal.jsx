import { Fragment, useState, useEffect } from "react";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../lib/cloudConfig.js";
import { fmtMoney } from "../lib/invoice.js";
import defaultLogo from "../assets/genie-logo.png";
import { cleanPlan } from "../lib/fleetPlan.js";
import { FleetOverview, FleetPlanSection, FleetReports } from "./FleetPortal.jsx";
const logoOf = (shop) => (shop && shop.logo) || defaultLogo;

/* Preview, opened from the shop's own computer ("Preview their portal" on
   the Fleet page): shows one account's portal from data that computer put
   in this browser's storage. Nothing is read from or written to the
   database, so it needs no sign-in and can't show anyone else's records. */
const PREVIEW_KEY = "sd:portalPreview";
function readPreview() {
  try {
    if (!new URLSearchParams(window.location.search).has("preview")) return null;
    const p = JSON.parse(window.localStorage.getItem(PREVIEW_KEY) || "null");
    return p && p.row && p.row.data ? p : null;
  } catch {
    return null;
  }
}
const PREVIEW = typeof window !== "undefined" ? readPreview() : null;

/* The customer's side. Sign in with a link to your email, see your cars,
   what's due, what was done, and the shop's prices. Reads two tables the
   shop publishes; the database only hands back rows that carry the
   signed-in email. */

const supabase = SUPABASE_URL && SUPABASE_ANON_KEY ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

/* The button in a sign-in email opens this page carrying a one-time token
   (?token_hash=…&type=…). The page redeems it when the person taps the
   button here, not on load: mail systems open links by themselves to scan
   them, and that would use the link up before the person got to it. */
const LINK_TYPES = ["signup", "magiclink", "recovery", "invite", "email_change", "email"];
function readEmailLink() {
  try {
    const q = new URLSearchParams(window.location.search);
    const token_hash = q.get("token_hash") || "";
    const type = q.get("type") || "";
    return token_hash && LINK_TYPES.includes(type) ? { token_hash, type } : null;
  } catch {
    return null;
  }
}
/* take the token out of the address bar, so it isn't kept in history or sent back as the return address */
function clearEmailLink() {
  try {
    const u = new URL(window.location.href);
    u.searchParams.delete("token_hash");
    u.searchParams.delete("type");
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
  } catch {
    /* leave the address as it is */
  }
}
const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
const fmtMiles = (n) => (n ? `${Number(n).toLocaleString()} mi` : "");

export default function Portal() {
  const [user, setUser] = useState(undefined);
  const [rows, setRows] = useState([]);
  const [shops, setShops] = useState({});
  const [err, setErr] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [emailLink, setEmailLink] = useState(readEmailLink);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setUser(data.session ? data.session.user : null));
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setRecovery(true);
      setUser(s ? s.user : null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;
    (async () => {
      /* only the record carrying this login's email — the database rule
         already limits customers to that, but shop staff can read every
         row, and the portal should never act as a browser of all of them */
      const { data, error } = await supabase
        .from("customer_portal")
        .select("shop_id, customer_id, data, updated_at")
        .ilike("email", String(user.email || "").trim());
      if (error) return setErr(error.message);
      setRows(data || []);
      const ids = [...new Set((data || []).map((r) => r.shop_id))];
      if (ids.length) {
        const { data: sp } = await supabase.from("shop_public").select("shop_id, data").in("shop_id", ids);
        const m = {};
        for (const r of sp || []) m[r.shop_id] = r.data;
        setShops(m);
      }
    })();
  }, [user]);

  if (PREVIEW)
    return (
      <div className="root">
        <div className={`pt ${PREVIEW.row.data.fleet ? "wide" : ""}`}>
          <div className="ptPreview">
            <b>Preview.</b> This is what {PREVIEW.row.data.name || "the customer"} sees after signing in. Opened from the shop's computer; nothing here is saved.
          </div>
          <ShopSection rows={[PREVIEW.row]} shop={PREVIEW.shop} user={{ email: PREVIEW.email || "" }} preview={PREVIEW} />
        </div>
      </div>
    );
  if (!supabase) return <div className="root pt">This portal isn't connected to a shop yet.</div>;
  if (user === undefined) return <div className="root pt" />;
  if (emailLink)
    return (
      <FinishSignIn
        link={emailLink}
        onDone={() => {
          clearEmailLink();
          setEmailLink(null);
        }}
      />
    );
  if (!user) return <Login onErr={setErr} err={err} />;
  if (recovery) return <NewPassword onDone={() => setRecovery(false)} />;

  return (
    <div className="root">
      <div className={`pt ${rows.some((r) => r.data && r.data.fleet) ? "wide" : ""}`}>
        {rows.length === 0 && (
          <div className="ptCard">
            <h2>Nothing here yet</h2>
            <p className="ptSub">
              We don't have a vehicle on file under {user.email}. If you've been in before, ask the shop to add this email to
              your account.
            </p>
          </div>
        )}
        {[...new Set(rows.map((r) => r.shop_id))].map((sid) => (
          <ShopSection key={sid} rows={rows.filter((r) => r.shop_id === sid)} shop={shops[sid]} user={user} />
        ))}
        <p className="ptFoot">
          Signed in as {user.email}.{" "}
          <button className="linkish" onClick={() => supabase.auth.signOut()}>
            Sign out
          </button>
        </p>
      </div>
    </div>
  );
}

/* Landed from the button in a sign-in email: one tap finishes it. */
function FinishSignIn({ link, onDone }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const words = {
    signup: ["Confirm your email", "One tap and your account is ready.", "Confirm and open My Garage"],
    invite: ["You're invited", "One tap to accept and set up your account.", "Accept and open My Garage"],
    recovery: ["Reset your password", "One tap, then choose a new password.", "Continue"],
    email_change: ["Confirm your email change", "One tap to confirm the change.", "Confirm the change"],
  }[link.type] || ["Welcome back", "One tap to sign in.", "Open My Garage"];
  const go = async () => {
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ token_hash: link.token_hash, type: link.type });
    setBusy(false);
    if (error) setFailed(true);
    else onDone();
  };
  return (
    <div className="root">
      <div className="pt ptLogin">
        <div className="ptCard">
          <img src={defaultLogo} alt="" className="ptLoginLogo" />
          {failed ? (
            <>
              <h2>That link has expired</h2>
              <p className="ptSub">Each emailed link works once and only for a short time. Ask for a fresh one and use the newest email.</p>
              <button className="btn primary lg full" style={{ marginTop: 16 }} onClick={onDone}>
                Back to sign in
              </button>
            </>
          ) : (
            <>
              <h2>{words[0]}</h2>
              <p className="ptSub">{words[1]}</p>
              <button className="btn primary lg full" style={{ marginTop: 16 }} disabled={busy} onClick={go} autoFocus>
                {busy ? "Working…" : words[2]}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Login({ err, onErr }) {
  const [mode, setMode] = useState("signin"); // signin | create | link | forgot
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState("");
  const [busy, setBusy] = useState(false);
  const here = window.location.href.split("#")[0];
  const clean = () => email.trim().toLowerCase();

  const run = async (fn) => {
    setBusy(true);
    onErr("");
    try {
      await fn();
    } catch (e) {
      onErr(friendly(e.message));
    } finally {
      setBusy(false);
    }
  };
  const signIn = () =>
    run(async () => {
      const { error } = await supabase.auth.signInWithPassword({ email: clean(), password });
      if (error) throw error;
    });
  const create = () =>
    run(async () => {
      if (password.length < 8) throw new Error("Use at least 8 characters for the password.");
      const { data, error } = await supabase.auth.signUp({ email: clean(), password, options: { emailRedirectTo: here } });
      if (error) throw error;
      if (!data.session) setSent("confirm");
    });
  const link = () =>
    run(async () => {
      const { error } = await supabase.auth.signInWithOtp({ email: clean(), options: { emailRedirectTo: here } });
      if (error) throw error;
      setSent("link");
    });
  const forgot = () =>
    run(async () => {
      const { error } = await supabase.auth.resetPasswordForEmail(clean(), { redirectTo: here });
      if (error) throw error;
      setSent("reset");
    });
  const submit = { signin: signIn, create, link, forgot }[mode];
  const title = { signin: "Sign in", create: "Create your account", link: "Email me a sign-in link", forgot: "Reset your password" }[mode];

  return (
    <div className="root">
      <div className="pt ptLogin">
        <div className="ptCard">
          <img src={defaultLogo} alt="" className="ptLoginLogo" />
          <h2>My garage</h2>
          <p className="ptSub">Your vehicles, what's due, your service history, and prices.</p>
          {sent ? (
            <p style={{ marginTop: 16 }}>
              {sent === "confirm" && "Check your email and tap the button in it to confirm your account. It opens My Garage, signed in."}
              {sent === "link" && "Check your email for a sign-in link. It works on this device or your phone."}
              {sent === "reset" && "Check your email for a link to set a new password."}
            </p>
          ) : (
            <>
              <div className="ptTabs" style={{ marginTop: 14 }}>
                <button className={`btn ${mode === "signin" ? "primary" : ""}`} onClick={() => setMode("signin")}>
                  Sign in
                </button>
                <button className={`btn ${mode === "create" ? "primary" : ""}`} onClick={() => setMode("create")}>
                  Create account
                </button>
              </div>
              <label className="fld">
                <span>Email (the one the shop has for you)</span>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoFocus autoCapitalize="none" />
              </label>
              {(mode === "signin" || mode === "create") && (
                <label className="fld">
                  <span>{mode === "create" ? "Choose a password (8+ characters)" : "Password"}</span>
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && email && password && submit()} />
                </label>
              )}
              {err && <p className="fldErr">{err}</p>}
              <button className="btn primary lg full" disabled={busy || !email || ((mode === "signin" || mode === "create") && !password)} onClick={submit}>
                {busy ? "Working…" : title}
              </button>
              <p className="ptFoot" style={{ marginTop: 16 }}>
                {mode === "signin" && (
                  <>
                    <button className="linkish" onClick={() => setMode("forgot")}>
                      Forgot password
                    </button>
                    {" · "}
                    <button className="linkish" onClick={() => setMode("link")}>
                      Email me a sign-in link instead
                    </button>
                  </>
                )}
                {mode !== "signin" && (
                  <button className="linkish" onClick={() => setMode("signin")}>
                    Back to sign in
                  </button>
                )}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function friendly(msg) {
  const m = String(msg || "");
  if (/invalid login credentials/i.test(m)) return "That email and password don't match. Try Forgot password if you're not sure.";
  if (/already registered/i.test(m)) return "There's already an account for that email. Sign in, or use Forgot password.";
  if (/email not confirmed/i.test(m)) return "Confirm your email first — check your inbox for the confirmation link.";
  if (/rate limit|only request this after/i.test(m)) return "Too many tries in a row. Give it a minute and try again.";
  if (/error sending|hook|could not be sent/i.test(m)) return "We couldn't send the email just now. Try again in a minute, or call the shop.";
  return m;
}

/* After a password-reset link, Supabase signs the person in and tells
   us; ask for the new password before showing anything else. */
function NewPassword({ onDone }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="root">
      <div className="pt ptLogin">
        <div className="ptCard">
          <h2>Set a new password</h2>
          <label className="fld" style={{ marginTop: 14 }}>
            <span>New password (8+ characters)</span>
            <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
          </label>
          {err && <p className="fldErr">{err}</p>}
          <button
            className="btn primary lg full"
            disabled={busy || pw.length < 8}
            onClick={async () => {
              setBusy(true);
              const { error } = await supabase.auth.updateUser({ password: pw });
              setBusy(false);
              if (error) setErr(error.message);
              else onDone();
            }}
          >
            Save password
          </button>
        </div>
      </div>
    </div>
  );
}

/* One garage per shop: every customer record carrying this email is
   folded into a single list of cars. */
function ShopSection({ rows, shop, user, preview }) {
  const shopId = rows[0].shop_id;
  const [hidden, setHidden] = useState([]); // vehicle ids the customer asked to drop
  /* a fleet account: its manager gets the fleet pages and the service plan */
  const fleetRow = rows.find((r) => r.data && r.data.fleet) || null;
  const fleet = fleetRow ? fleetRow.data.fleet : null;
  const [plan, setPlan] = useState(() => cleanPlan(preview ? preview.plan : null));
  const [planErr, setPlanErr] = useState("");
  const fleetCustomerId = fleetRow ? fleetRow.customer_id : null;
  useEffect(() => {
    if (!fleetCustomerId || preview) return;
    supabase
      .from("fleet_plans")
      .select("data")
      .eq("shop_id", shopId)
      .eq("customer_id", fleetCustomerId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) return setPlanErr("The service plan isn't switched on for this shop yet. Please ask the shop to finish setting it up.");
        setPlan(cleanPlan(data ? data.data : null));
      });
  }, [shopId, fleetCustomerId, preview]);
  const savePlan = async (signed) => {
    if (!preview) {
      const { error } = await supabase.from("fleet_plans").upsert({ shop_id: shopId, customer_id: fleetCustomerId, email: String(user.email || "").trim().toLowerCase(), data: signed });
      if (error) throw new Error("That didn't save. Check your connection and try again, or call the shop.");
    }
    setPlan(cleanPlan(signed));
  };
  useEffect(() => {
    if (preview) return;
    supabase
      .from("portal_requests")
      .select("vehicle_id")
      .eq("shop_id", shopId)
      .then(({ data }) => setHidden((data || []).map((r) => r.vehicle_id).filter(Boolean)));
  }, [shopId, preview]);
  const all = rows.flatMap((r) => ((r.data && r.data.vehicles) || []).map((x) => ({ ...x, customerId: r.customer_id })));
  const vehs = all.filter((x) => !hidden.includes(x.id));
  const names = [...new Set(rows.map((r) => r.data && r.data.name).filter(Boolean))];
  const d = { name: names.length === 1 ? names[0] : "" };
  const [carId, setCarId] = useState("");
  const [section, setSection] = useState(fleet ? "fleet" : "due");
  const [dropping, setDropping] = useState(false);
  const v = vehs.find((x) => x.id === carId) || vehs[0];

  const drop = async (kind) => {
    if (!v || preview) return;
    const { error } = await supabase.from("portal_requests").insert({
      shop_id: shopId,
      customer_id: v.customerId,
      email: user.email,
      vehicle_id: v.id,
      kind,
    });
    if (error) return alert("Couldn't send that right now. Please call the shop.");
    setHidden([...hidden, v.id]);
    setCarId("");
    setDropping(false);
  };
  const fleetVehs = fleetRow ? vehs.filter((x) => x.customerId === fleetRow.customer_id) : [];
  const sections = [
    ...(fleet
      ? [
          ["fleet", "Fleet overview"],
          ["plan", "Service plan"],
          ["reports", "Reports"],
        ]
      : []),
    ["due", "Recommended services"],
    ["receipts", "My receipts"],
    ["call", "Call / Directions"],
    ["ask", "Ask a question"],
  ];
  return (
    <>
      <div className="ptHead">
        <img src={logoOf(shop)} alt="" />
        <h1>{shop ? shop.name : "Your shop"}</h1>
        <p>{fleet ? fleet.name || d.name : d.name ? `Welcome back, ${d.name.split(" ")[0]}` : ""}</p>
      </div>

      <div className={`ptTabs ${fleet ? "row" : ""}`} style={fleet ? undefined : { display: "none" }}>
        {sections.map(([k, label]) => (
          <button key={k} className={`btn ${section === k ? "primary" : ""}`} onClick={() => setSection(k)}>
            {label}
          </button>
        ))}
      </div>
      {section === "fleet" && fleet && (
        <FleetOverview
          vehs={fleetVehs}
          plan={plan}
          menu={fleet.menu || []}
          onOpenCar={(id, where) => {
            setCarId(id);
            setSection(where);
          }}
        />
      )}
      {section === "plan" && fleet && <FleetPlanSection vehs={fleetVehs} plan={plan} menu={fleet.menu || []} shop={shop} user={user} onSave={savePlan} planErr={planErr} preview={!!preview} />}
      {section === "reports" && fleet && <FleetReports vehs={fleetVehs} fleetName={fleet.name} />}

      <div className="ptCard ptPick" style={["fleet", "plan", "reports"].includes(section) ? { display: "none" } : undefined}>
        <label className="fld" style={{ margin: 0 }}>
          <span>My cars</span>
          {vehs.length ? (
            <select value={carId} onChange={(e) => setCarId(e.target.value)}>
              {vehs.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                  {x.plate ? ` · ${x.plate}` : ""}
                </option>
              ))}
            </select>
          ) : (
            <p className="ptSub">No cars on file yet.</p>
          )}
        </label>
        {v && (
          <p className="ptSub" style={{ marginTop: 8 }}>
            {[fmtMiles(v.mileage) && `Last mileage ${fmtMiles(v.mileage)}`, v.oil ? `Oil ${v.oil.grade}, ${v.oil.quarts} qt` : ""].filter(Boolean).join(" · ")}
            {" · "}
            <button className="linkish" onClick={() => setDropping(true)}>
              Not my car, or sold it?
            </button>
          </p>
        )}
        {dropping && v && (
          <div className="ptDrop">
            <p className="ptSub">Remove {v.name} from your garage. The shop is told, and it stays in the shop's records.</p>
            <div className="ptCall" style={{ marginTop: 8 }}>
              <button className="btn" onClick={() => drop("sold")}>
                I sold this car
              </button>
              <button className="btn" onClick={() => drop("not_mine")}>
                This was never my car
              </button>
              <button className="btn ghost" onClick={() => setDropping(false)}>
                Keep it
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="ptTabs" style={fleet ? { display: "none" } : undefined}>
        {sections.map(([k, label]) => (
          <button key={k} className={`btn ${section === k ? "primary" : ""}`} onClick={() => setSection(k)}>
            {label}
          </button>
        ))}
      </div>

      {section === "due" && <DueSection v={v} shop={shop} />}
      {section === "receipts" && <ReceiptsSection v={v} shop={shop} />}
      {section === "call" && <CallSection shop={shop} />}
      {section === "ask" && <AskSection v={v} shop={shop} />}
    </>
  );
}

/* The shop's service review for this car: the same lists the shop prints
   and texts, drawn in the garage's own style. */
function ReviewBlock({ r }) {
  const rec = r.recommended || [];
  const insp = r.inspect || [];
  const done = r.upToDate || [];
  return (
    <>
      {rec.length ? (
        <>
          <ul className="ptRev">
            {rec.map((s) => (
              <li key={s.id} className={s.tone}>
                <div className="ptRevTop">
                  <strong>{s.name}</strong>
                  <span className="ptRevRight">
                    <em>{s.statusLabel}</em>
                    {s.priceText ? <b>{s.priceText}</b> : null}
                  </span>
                </div>
                {s.why ? <p>{s.why}</p> : null}
              </li>
            ))}
          </ul>
          {r.recommendedTotal ? (
            <div className="ptRevTotal">
              <span>Estimated total if done today</span>
              <b>{r.recommendedTotalText}</b>
            </div>
          ) : null}
        </>
      ) : (
        <div className="ptRevGood">✓ Everything looks up to date. Nothing is due right now.</div>
      )}
      {insp.length > 0 && (
        <>
          <h3>We'll keep an eye on these</h3>
          <ul className="ptRevList">
            {insp.map((s) => (
              <li key={s.id}>
                {s.name}
                {s.priceText ? <span>{s.priceText}</span> : null}
              </li>
            ))}
          </ul>
        </>
      )}
      {done.length > 0 && (
        <>
          <h3>Up to date</h3>
          <ul className="ptRevList done">
            {done.map((s) => (
              <li key={s.id}>
                ✓ {s.name}
                {s.lastDone ? <span>last done {s.lastDone}</span> : null}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="ptSub" style={{ marginTop: 12 }}>
        Prices are estimates and are confirmed before any work is done.
      </p>
    </>
  );
}

export function DueSection({ v, shop }) {
  if (!v) return <div className="ptCard"><p className="ptSub">Pick a car above.</p></div>;
  return (
    <div className="ptCard">
      <h2>{v.review ? "Service review" : "Recommended services"}</h2>
      <p className="ptSub">
        {v.review
          ? `What's due for your ${v.name || "car"}, checked against its service history with us${v.review.mileageText ? ` at ${v.review.mileageText}` : ""}.`
          : "Based on your last visits and the shop's service intervals."}
      </p>
      {v.review ? (
        <div style={{ marginTop: 12 }}>
          <ReviewBlock r={v.review} />
        </div>
      ) : v.due && v.due.length ? (
        <ul className="ptDue" style={{ marginTop: 12 }}>
          {v.due.map((s) => (
            <li key={s.key} className={s.status}>
              {s.label}
              <span>
                {s.status === "overdue" ? "Due now" : s.status === "soon" ? "Due soon" : "Due"}
                {s.dueDate ? ` · ${fmtDate(s.dueDate)}` : ""}
                {s.dueMiles ? ` or ${fmtMiles(s.dueMiles)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ptSub" style={{ marginTop: 12 }}>
          Nothing on the schedule yet. It fills in after your first service here.
        </p>
      )}
      {v.oilQuote && <div className="ptQuote">Oil change for this car: {fmtMoney(v.oilQuote.total)} out the door</div>}
      {shop && shop.menu && shop.menu.length > 0 && (
        <>
          <h3>Prices</h3>
          <ul className="ptMenu">
            {shop.menu.map((m) => (
              <li key={m.name}>
                <div>
                  {m.name}
                  {m.details ? <small>{m.details}</small> : null}
                </div>
                <strong>
                  {fmtMoney(m.price)}
                  {m.per ? ` / ${m.per}` : ""}
                </strong>
              </li>
            ))}
          </ul>
          <p className="ptSub" style={{ marginTop: 10 }}>
            Plus sales tax on parts. Your car's exact price is a phone call away.
          </p>
        </>
      )}
    </div>
  );
}

function ReceiptsSection({ v, shop }) {
  const [open, setOpen] = useState(null);
  if (!v) return <div className="ptCard"><p className="ptSub">Pick a car above.</p></div>;
  if (open) return <Receipt h={open} v={v} shop={shop} onBack={() => setOpen(null)} />;
  return (
    <div className="ptCard">
      <h2>My receipts</h2>
      <p className="ptSub">Tap a visit for the full receipt.</p>
      {v.history && v.history.length ? (
        <ul className="ptHist" style={{ marginTop: 8 }}>
          {v.history.map((h) => (
            <li key={h.number} className={h.lines ? "tap" : ""} onClick={() => h.lines && setOpen(h)}>
              <div className="top">
                <span>
                  {fmtDate(h.date)}
                  {h.miles ? ` · ${fmtMiles(h.miles)}` : ""}
                  <small style={{ color: "var(--muted)" }}> · Invoice #{h.number}</small>
                </span>
                <strong>{fmtMoney(h.total)}</strong>
              </div>
              <div className="work">{h.work.map((w) => (w.qty && w.qty !== 1 ? `${w.qty}× ${w.text}` : w.text)).join(" · ")}</div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ptSub" style={{ marginTop: 8 }}>
          No visits on record for this car.
        </p>
      )}
    </div>
  );
}

/* The full receipt, laid out like the printed invoice. */
function Receipt({ h, v, shop, onBack }) {
  const t = h.totals || {};
  const groups = [];
  for (const l of h.lines || []) {
    const g = groups[groups.length - 1];
    if (g && g.job === l.job) g.lines.push(l);
    else groups.push({ job: l.job, lines: [l] });
  }
  const cond = { new: "New", used: "Used", rebuilt: "Rebuilt", reconditioned: "Reconditioned", "oem-crash": "OEM crash part", "aftermarket-crash": "Non-OEM aftermarket crash part" };
  return (
    <div className="ptCard ptReceipt">
      <div className="ptReceiptBar">
        <button className="btn" onClick={onBack}>
          ← Receipts
        </button>
        <button className="btn primary" onClick={() => window.print()}>
          Print / Save PDF
        </button>
      </div>
      <div className="rcHead">
        <div>
          <img src={logoOf(shop)} alt="" />
          <strong>{shop ? shop.name : ""}</strong>
          <div className="rcMeta">{[shop && shop.address, shop && shop.phone, shop && shop.ardNumber ? `BAR ARD #${shop.ardNumber}` : ""].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="r">
          <strong>Invoice #{h.number}</strong>
          <div className="rcMeta">{fmtDate(h.date)}</div>
        </div>
      </div>
      <div className="rcWho">
        <div>
          <strong>{v.name}</strong>
          <div className="rcMeta">{[v.plate, v.vin ? `VIN ${v.vin}` : "", h.miles ? fmtMiles(h.miles) : ""].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      {h.concern ? <p className="rcConcern">Customer states: {h.concern}</p> : null}
      {h.checklist && h.checklist.length ? (
        <div className="rcCheck">
          <h4>Service checklist</h4>
          <div className="grid">
            {h.checklist.map((c, i) => (
              <div key={i}>
                <span>{c.label}</span>
                <strong>{c.text || "—"}</strong>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <table className="rcTable">
        <tbody>
          {groups.map((g, gi) => (
            <GroupRows key={gi} g={g} cond={cond} />
          ))}
        </tbody>
      </table>
      <div className="rcTotals">
        <div><span>Subtotal</span><span>{fmtMoney(t.subtotal != null ? t.subtotal : t.total - t.tax)}</span></div>
        <div><span>Sales tax{t.taxRate ? ` (${t.taxRate}%)` : ""}</span><span>{fmtMoney(t.tax)}</span></div>
        <div className="grand"><span>Total</span><span>{fmtMoney(t.total)}</span></div>
        {(h.payments || []).map((p, i) => (
          <Fragment key={i}>
            <div><span>Paid {p.method} {fmtDate(p.at)}</span><span>-{fmtMoney(p.amount)}</span></div>
            {p.cashGiven > 0 && <div className="tender"><span>Cash given</span><span>{fmtMoney(p.cashGiven)}</span></div>}
            {p.cashGiven > 0 && <div className="tender"><span>Change</span><span>{fmtMoney(p.change || 0)}</span></div>}
          </Fragment>
        ))}
        {h.owed && <div className="grand"><span>Balance</span><span>{fmtMoney(t.balance)}</span></div>}
      </div>
      {shop && shop.invoiceFooter ? <p className="rcFoot">{shop.invoiceFooter}</p> : null}
    </div>
  );
}

function GroupRows({ g, cond }) {
  const packaged = g.lines.filter((l) => l.packaged);
  const rest0 = g.lines.filter((l) => !l.packaged);
  const pkgAmt = packaged.reduce((a, l) => a + (Number(l.amount) || 0), 0);
  const details = (packaged.find((l) => l.details) || {}).details;
  const pkgPartIds = new Set(packaged.filter((l) => l.kind === "part" && l.partId).map((l) => l.partId));
  const surBy = {};
  for (const l of rest0) if (l.surchargeKind === "filter" && l.surchargeForId && pkgPartIds.has(l.surchargeForId)) surBy[l.surchargeForId] = l;
  const rest = rest0.filter((l) => !(l.surchargeKind === "filter" && l.surchargeForId && pkgPartIds.has(l.surchargeForId)));
  return (
    <>
      {packaged.length > 0 ? (
        <>
          <tr className="rc-labor">
            <td>
              <div>{g.job}</div>
              {details ? <div className="rcMeta">{details}</div> : null}
            </td>
            <td className="r rcMeta"></td>
            <td className="r">{fmtMoney(pkgAmt)}</td>
          </tr>
          {packaged
            .filter((l) => l.kind === "part")
            .map((l, i) => {
              const sur = l.partId ? surBy[l.partId] : null;
              const amt = sur ? Number(sur.amount) || 0 : 0;
              return (
                <tr key={`p${i}`} className="rc-part">
                  <td>
                    <div>
                      {l.number ? <span className="rcNum">{l.number} </span> : null}
                      {l.text}
                      <span className="rcMeta"> · {sur ? "Filter not standard, additional charge applied" : "included in package"}</span>
                    </div>
                  </td>
                  <td className="r rcMeta">{l.qtyText}</td>
                  <td className="r">{fmtMoney(amt)}</td>
                </tr>
              );
            })}
        </>
      ) : g.job ? (
        <tr className="rcJob">
          <td colSpan={3}>{g.job}</td>
        </tr>
      ) : null}
      {rest.map((l, i) => (
        <tr key={i} className={`rc-${l.kind}`}>
          <td>
            <div>
              {l.kind === "part" && l.number ? <span className="rcNum">{l.number} </span> : null}
              {l.text}
              {l.kind === "part" ? <span className="rcMeta"> ({cond[l.condition] || "New"})</span> : null}
            </div>
            {l.details ? <div className="rcMeta">{l.details}</div> : null}
          </td>
          <td className="r rcMeta">{l.qtyText}{l.each != null && l.kind !== "note" ? ` × ${fmtMoney(l.each)}` : ""}</td>
          <td className="r">{l.amount != null ? fmtMoney(l.amount) : ""}</td>
        </tr>
      ))}
    </>
  );
}

function CallSection({ shop }) {
  const phone = shop && shop.phone ? String(shop.phone).replace(/\D/g, "") : "";
  const addr = shop && shop.address ? shop.address : "";
  return (
    <div className="ptCard">
      <h2>{shop ? shop.name : "The shop"}</h2>
      {shop && shop.hours ? <p className="ptSub">{shop.hours}</p> : null}
      <div className="ptCall">
        {phone ? (
          <a className="btn primary lg" href={`tel:${phone}`}>
            Call {shop.phone}
          </a>
        ) : null}
        {addr ? (
          <a className="btn lg" href={`https://maps.apple.com/?q=${encodeURIComponent(addr)}`} target="_blank" rel="noreferrer">
            Directions
          </a>
        ) : null}
        {shop && shop.email ? (
          <a className="btn lg" href={`mailto:${shop.email}`}>
            Email the shop
          </a>
        ) : null}
      </div>
      {addr ? <p className="ptSub" style={{ marginTop: 12 }}>{addr}</p> : null}
    </div>
  );
}

/* Questions about services, answered by the shop's helper (an Edge
   Function that knows this car and the shop's prices). */
function AskSection({ v, shop }) {
  const [msgs, setMsgs] = useState([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const send = async () => {
    const question = q.trim();
    if (!question || busy) return;
    setQ("");
    setErr("");
    const next = [...msgs, { role: "user", content: question }];
    setMsgs(next);
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("portal-chat", {
      body: { question, history: msgs.slice(-10), vehicleId: v ? v.id : null },
    });
    setBusy(false);
    if (error || !data || data.error) {
      setErr((data && data.error) || "The helper isn't available right now. Call the shop and they'll help.");
      return;
    }
    setMsgs([...next, { role: "assistant", content: data.answer }]);
  };
  const starters = ["What does a brake fluid flush do?", "Why is my oil change due by date and not just miles?", "What's included in the tire mount package?"];
  return (
    <div className="ptCard">
      <h2>Ask a question</h2>
      <p className="ptSub">About services, what they're for, or what's due{v ? ` on your ${v.name}` : ""}. For anything urgent, call the shop.</p>
      <div className="ptChat">
        {msgs.length === 0 && (
          <div className="ptStarters">
            {starters.map((t) => (
              <button key={t} className="btn tiny" onClick={() => setQ(t)}>
                {t}
              </button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`ptMsg ${m.role}`}>
            {m.content}
          </div>
        ))}
        {busy && <div className="ptMsg assistant muted">Thinking…</div>}
        {err && <p className="fldErr">{err}</p>}
      </div>
      <div className="ptAsk">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type your question" onKeyDown={(e) => e.key === "Enter" && send()} />
        <button className="btn primary" disabled={busy || !q.trim()} onClick={send}>
          Ask
        </button>
      </div>
      <p className="ptSub" style={{ marginTop: 10, fontSize: 12 }}>
        General guidance, not a diagnosis. Prices other than those listed come from the shop.
      </p>
    </div>
  );
}
