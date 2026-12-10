import { useEffect, useState } from "react";
import { cloud } from "../storage/index.js";
import { resetUspsReady } from "./addressService.js";

/* Is USPS address checking working, and if not, why not. The customer form
   says nothing when it's off (it just keeps the map suggestions), so this is
   where the reason shows: the function can't be reached, it doesn't see the
   keys, or USPS doesn't accept them. With the keys in place it asks USPS
   about its own headquarters, an address that is always there. */
const TEST = { street: "475 L'Enfant Plaza SW", city: "Washington", state: "DC", zip: "20260" };

async function reason(e) {
  try {
    const body = e && e.context && typeof e.context.json === "function" ? await e.context.json() : null;
    if (body && body.error) return body.error;
  } catch {
    /* not JSON */
  }
  const status = e && e.context && e.context.status;
  return `${(e && e.message) || "no answer"}${status ? ` (${status})` : ""}`;
}

async function look() {
  if (!cloud.getState().linked) return { tone: "muted", text: "Sign this computer in to your shop (Settings → Data & backup) to use USPS address checking." };
  let status;
  try {
    status = await cloud.invoke("address", { action: "status" });
  } catch (e) {
    const why = await reason(e);
    return { tone: "bad", text: /not found|404/i.test(why) ? "Off. There is no function named \"address\" in Supabase yet." : `Off. The address function didn't answer: ${why}` };
  }
  if (!status || !status.ready) {
    return { tone: "bad", text: "Off. The address function is running but doesn't see the USPS keys. In Supabase, open its secrets and check the two names are exactly USPS_CLIENT_ID and USPS_CLIENT_SECRET, then press Check again." };
  }
  try {
    const out = await cloud.invoke("address", { action: "verify", ...TEST });
    if (out && out.busy) return { tone: "warn", text: "On, but USPS's hourly limit is used up right now. It will work again within the hour." };
    if (out && out.found) return { tone: "good", text: "On. USPS answered a test address just now." };
    return { tone: "warn", text: "On, and USPS answered, but it didn't recognise the test address. Try a customer's address." };
  } catch (e) {
    const why = await reason(e);
    if (/\b403\b/.test(why)) {
      return { tone: "bad", text: "Off. Your USPS keys work, but USPS hasn't cleared this app to check addresses yet (403). USPS now asks for an Addresses API License, linked to the app in its Business Portal (cop.usps.com). Once that's done, press Check again." };
    }
    return { tone: "bad", text: /sign-in/i.test(why) ? `Off. The keys are in, but USPS didn't accept them: ${why}. Copy the Consumer Key and Consumer Secret from your USPS app again, with no spaces before or after.` : `The keys are in, but the check failed: ${why}` };
  }
}

export function UspsStatus() {
  const [state, setState] = useState(null);
  const check = () => {
    setState(null);
    resetUspsReady(); // so the customer form asks again too
    look().then(setState);
  };
  useEffect(check, []);
  const color = { good: "#1f8a4c", warn: "#92400e", bad: "#b42318" };
  return (
    <p className="legalNote" style={{ marginTop: -4 }}>
      <b>USPS address check:</b> <span style={{ color: state ? color[state.tone] : undefined }}>{state ? state.text : "Checking…"}</span>{" "}
      <button type="button" className="linkish" onClick={check} style={{ textDecoration: "underline", background: "none", border: "none", cursor: "pointer", padding: 0, color: "inherit" }}>
        Check again
      </button>
    </p>
  );
}
