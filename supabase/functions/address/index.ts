// Supabase Edge Function: checks a customer's address against the U.S.
// Postal Service's own records (USPS Addresses 3.0, developers.usps.com).
// USPS says whether it has the address, corrects the spelling and
// abbreviations, and adds the ZIP + 4. It does not suggest addresses as
// someone types; it checks one that has been typed.
//
// Actions (POST JSON { action, ... }, shop members only):
//   status   are the USPS keys set
//   verify   { street, unit?, city?, state?, zip? } → what USPS has for it.
//            Needs the street and either the ZIP or the city and state.
//   zip      { zip } → { city, state } for a 5-digit ZIP
//
// Deploy: Supabase dashboard → Edge Functions → Deploy a new function → name
// it "address" → paste this file (JWT verification can stay ON). Secrets,
// from your app at developers.usps.com:
//   USPS_CLIENT_ID       the app's Consumer Key
//   USPS_CLIENT_SECRET   the app's Consumer Secret
//
// USPS limits how many requests an app may make per hour, so the desk asks
// once per address (not per keystroke) and remembers the answer.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SUPA_URL = Deno.env.get("SUPABASE_URL")!;
const ID = Deno.env.get("USPS_CLIENT_ID") || "";
const SECRET = Deno.env.get("USPS_CLIENT_SECRET") || "";
const USPS = "https://apis.usps.com";
const str = (s: unknown) => String(s ?? "").trim();

async function memberShop(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const asUser = createClient(SUPA_URL, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await asUser.auth.getUser();
  if (!u || !u.user) return null;
  const { data: m } = await asUser.from("shop_members").select("shop_id").limit(1);
  return m && m.length ? (m[0].shop_id as string) : null;
}

/* USPS signs requests with a token that lasts a few hours; one is kept
   while this copy of the function stays warm. */
let token = { value: "", until: 0 };
async function accessToken(): Promise<string> {
  if (token.value && Date.now() < token.until) return token.value;
  const res = await fetch(`${USPS}/oauth2/v3/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: ID, client_secret: SECRET, scope: "addresses" }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`USPS sign-in failed (${res.status})`);
  token = { value: String(data.access_token), until: Date.now() + Math.max(60, Number(data.expires_in) || 3600) * 1000 - 120000 };
  return token.value;
}

async function usps(path: string, params: Record<string, string>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const call = async () => fetch(`${USPS}/addresses/v3/${path}?${q.toString()}`, { headers: { Authorization: `Bearer ${await accessToken()}`, Accept: "application/json" } });
  let res = await call();
  if (res.status === 401 || res.status === 403) {
    /* an expired token, or one issued before the app's permissions changed
       (USPS: "refresh your token" after linking a license): sign in again, once */
    token = { value: "", until: 0 };
    res = await call();
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data: data as Record<string, unknown> };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await memberShop(req))) return json({ error: "Sign in first" }, 401);
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Bad request" }, 400);
  }
  const action = str(body.action);
  const ready = !!ID && !!SECRET;
  if (action === "status") return json({ ready });
  if (!ready) return json({ error: "USPS isn't set up: add USPS_CLIENT_ID and USPS_CLIENT_SECRET to the address function's secrets." }, 503);

  try {
    if (action === "zip") {
      const zip = str(body.zip).slice(0, 5);
      if (!/^\d{5}$/.test(zip)) return json({ error: "Enter a 5-digit ZIP" }, 400);
      const out = await usps("city-state", { ZIPCode: zip });
      if (out.status === 429) return json({ busy: true });
      if (!out.ok) return json({ found: false });
      return json({ found: true, city: str(out.data.city), state: str(out.data.state), zip });
    }
    if (action === "verify") {
      const street = str(body.street).slice(0, 120);
      const zip = (str(body.zip).match(/\d{5}/) || [""])[0];
      const city = str(body.city).slice(0, 60);
      const state = str(body.state).toUpperCase().slice(0, 2);
      if (!street || !(zip || (city && /^[A-Z]{2}$/.test(state)))) return json({ error: "Needs the street and either the ZIP or the city and state" }, 400);
      const out = await usps("address", { streetAddress: street, secondaryAddress: str(body.unit).slice(0, 40), city, state: /^[A-Z]{2}$/.test(state) ? state : "", ZIPCode: zip });
      if (out.status === 429) return json({ busy: true });
      if (out.status === 404 || out.status === 400) return json({ found: false });
      if (!out.ok) {
        /* USPS's own words, when it gives any. A 403 means the keys are
           good but the app has no Addresses API License linked to it. */
        const e = (out.data.error || {}) as Record<string, unknown>;
        const said = str(e.message).slice(0, 200);
        return json({ error: `USPS answered ${out.status}${said ? `: ${said}` : ""}` }, 502);
      }
      /* passed on as USPS gave it; src/lib/uspsAddress.js reads it */
      return json({ found: true, usps: { address: out.data.address || {}, additionalInfo: out.data.additionalInfo || {}, corrections: out.data.corrections || [], matches: out.data.matches || [], warnings: out.data.warnings || [] } });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "USPS lookup failed" }, 502);
  }
});
