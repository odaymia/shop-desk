/* Asking the U.S. Postal Service about an address, through the "address"
   Edge Function (which holds the USPS keys). USPS allows an app only so
   many requests an hour, so every answer is remembered for the session and
   the same address is never asked twice. */
import { useEffect, useState } from "react";
import { cloud } from "../storage/index.js";
import { fromUsps, checkKey } from "../lib/uspsAddress.js";

/* Is USPS checking set up for this shop? Asked once; a "no" is asked again
   after a few minutes, in case the function was just deployed. */
let known = { at: 0, value: false, pending: null };
export function uspsReady() {
  if (known.value || Date.now() - known.at < 5 * 60000) return Promise.resolve(known.value);
  if (!known.pending) {
    known.pending = cloud
      .invoke("address", { action: "status" })
      .then((r) => !!(r && r.ready))
      .catch(() => false) // offline, the demo, or the function isn't deployed
      .then((v) => {
        known = { at: Date.now(), value: v, pending: null };
        return v;
      });
  }
  return known.pending;
}
/* Forget the answer, so the next form asks again (after the keys are fixed). */
export function resetUspsReady() {
  known = { at: 0, value: false, pending: null };
}
export function useUspsReady() {
  const [ready, setReady] = useState(known.value);
  useEffect(() => {
    let live = true;
    uspsReady().then((v) => live && setReady(v));
    return () => {
      live = false;
    };
  }, []);
  return ready;
}

const checked = new Map();
/* → what USPS has for this address (see fromUsps), or { busy: true } when
   USPS's hourly limit is used up. Throws if the lookup itself failed. */
export async function verifyAddress(a) {
  const k = checkKey(a);
  if (checked.has(k)) return checked.get(k);
  const r = await cloud.invoke("address", { action: "verify", street: a.street, city: a.city, state: a.state, zip: a.zip });
  if (r && r.busy) return { busy: true };
  if (r && r.error) throw new Error(r.error);
  const out = fromUsps(r);
  checked.set(k, out);
  return out;
}

/* USPS's own version of an address is, by definition, what USPS has: when
   someone takes it, there is no need to ask again about the new wording. */
export function rememberAddress(a, result) {
  checked.set(checkKey(a), result);
}

const zips = new Map();
/* → { city, state } for a 5-digit ZIP, or null */
export async function cityForZip(zip) {
  const z = (String(zip || "").match(/^\d{5}/) || [""])[0];
  if (!z) return null;
  if (zips.has(z)) return zips.get(z);
  const r = await cloud.invoke("address", { action: "zip", zip: z }).catch(() => null);
  if (!r || r.busy || r.error) return null;
  const out = r.found && r.city ? { city: r.city, state: r.state } : null;
  zips.set(z, out);
  return out;
}
