// Supabase Edge Function: the sign-in emails (confirm your email, sign-in
// link, reset your password), sent as the shop instead of by Supabase.
//
// Supabase Auth calls this each time it would have sent an email (its "Send
// Email" hook) and sends nothing itself. This works out whose customer the
// person is, then sends the email through Resend with that shop's name,
// logo, color and From address. The button in it opens the shop's My Garage
// page, which finishes the sign-in. Staff signing in to the desk or the
// time clock get the same email under the product's own name.
//
// Deploy: Supabase dashboard → Edge Functions → Deploy a new function → name
// it "auth-email" → paste this file → turn OFF "Enforce JWT verification"
// (Supabase Auth calls it with a signature, checked below, not a sign-in).
// Then Authentication → Hooks → Send Email hook → HTTPS → this function's
// URL → generate a secret, and save that secret as SEND_EMAIL_HOOK_SECRET.
// Opening the function's URL in a browser shows whether it is ready, without
// showing any secret. Turn the hook on only once it says ready: while the
// hook is on, Supabase's own emails are off.
//
// Secrets (Edge Functions → Secrets). The first two are shared with the
// "email" function and are usually already there:
//   RESEND_API_KEY          from resend.com → API Keys
//   EMAIL_DEFAULT_FROM      sender for a shop with no verified address of its
//                           own, and for staff sign-in emails, e.g.
//                           "Bolt Badger <mail@yourdomain.com>"
//   SEND_EMAIL_HOOK_SECRET  the secret the hook page generates (v1,whsec_…)
//   AUTH_PORTAL_URL         (optional) the standard My Garage address, e.g.
//                           https://yourshop.com/portal/. Left out, it is
//                           worked out from EMAIL_UNSUB_PAGE. A shop whose
//                           own domain is this address's, or is listed in
//                           AUTH_TRUSTED_HOSTS, always gets its links on its
//                           own domain.
//   AUTH_TRUSTED_HOSTS      (optional) more shop domains that may receive
//                           sign-in links, separated by commas. Only add a
//                           domain that really serves that shop's My Garage:
//                           whoever runs it can sign in as the customer.
//   AUTH_BRAND_NAME         (optional) the product's name on staff emails.
//                           Default "Bolt Badger".
import { createClient } from "npm:@supabase/supabase-js@2";

const jsonHeaders = { "Content-Type": "application/json" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: jsonHeaders });
/* the shape Supabase Auth expects when the email could not be sent */
const fail = (status: number, message: string) => json({ error: { http_code: status, message } }, status);

const SUPA_URL = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(SUPA_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const RESEND = Deno.env.get("RESEND_API_KEY") || "";
const HOOK_SECRET = Deno.env.get("SEND_EMAIL_HOOK_SECRET") || "";
const DEFAULT_FROM = Deno.env.get("EMAIL_DEFAULT_FROM") || "";
const BRAND_NAME = Deno.env.get("AUTH_BRAND_NAME") || "Bolt Badger";
const UNSUB_PAGE = Deno.env.get("EMAIL_UNSUB_PAGE") || "";
const PORTAL_URL = Deno.env.get("AUTH_PORTAL_URL") || (/\/unsubscribe\/?(\?.*)?$/.test(UNSUB_PAGE) ? UNSUB_PAGE.replace(/\/unsubscribe\/?(\?.*)?$/, "/portal/") : "");
const TRUSTED_HOSTS = Deno.env.get("AUTH_TRUSTED_HOSTS") || "";

/* <auth-email-core> */
const str = (s: unknown) => String(s ?? "").trim();
const norm = (e: unknown) => str(e).toLowerCase();
const validEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e);
const esc = (s: unknown) => str(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* Is this really Supabase Auth calling? Standard Webhooks: an HMAC-SHA256
   of "id.timestamp.body" under the hook's secret, no older than 5 minutes. */
async function validHook(secret: string, id: string, timestamp: string, sigHeader: string, body: string, nowMs = Date.now()) {
  if (!secret || !id || !timestamp || !sigHeader) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > 5 * 60) return false; // stale or replayed
  let keyBytes: Uint8Array;
  try {
    keyBytes = Uint8Array.from(atob(secret.replace(/^v1,/, "").replace(/^whsec_/, "")), (c) => c.charCodeAt(0));
  } catch {
    return false;
  }
  if (!keyBytes.length) return false;
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)));
  const want = btoa(String.fromCharCode(...mac));
  for (const part of sigHeader.split(" ")) {
    const got = part.startsWith("v1,") ? part.slice(3) : "";
    if (got.length !== want.length) continue;
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
    if (diff === 0) return true;
  }
  return false;
}

/* a web address worth putting in an email: https (or http), not this
   computer. The address Supabase falls back to before it is set up is
   localhost, which opens nothing on a customer's phone. */
function publicUrl(u: unknown): URL | null {
  try {
    const url = new URL(str(u));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(url.hostname) || url.hostname.endsWith(".localhost")) return null;
    return url;
  } catch {
    return null;
  }
}
/* did the request come from a My Garage page? */
const fromPortal = (redirectTo: unknown) => {
  const u = publicUrl(redirectTo);
  return !!u && /\/portal(\/|$)/.test(u.pathname);
};
const hostOf = (u: unknown) => {
  const url = publicUrl(/^https?:/i.test(str(u)) ? u : `https://${str(u)}`);
  return url ? url.hostname.replace(/^www\./, "").toLowerCase() : "";
};

/* The shop's own My Garage address, when its domain is one this project
   vouches for: the standard portal's own domain, or one on the trusted list.
   A sign-in link lets whoever receives it in as the customer, so a domain a
   shop merely typed into its settings is not enough. */
function shopPortal(shopDomain: unknown, portalUrl: string, trustedHosts: string) {
  const host = hostOf(shopDomain);
  if (!host) return "";
  const trusted = [hostOf(portalUrl), ...str(trustedHosts).split(",").map(hostOf)].filter(Boolean);
  if (!trusted.includes(host)) return "";
  const typed = str(shopDomain).replace(/^https?:\/\//i, "").replace(/[/?#].*$/, "").toLowerCase();
  return `https://${typed}/portal/`;
}

/* The address the button opens. For a customer: My Garage on their shop's
   own domain when it has a vouched-for one; else the My Garage page they
   asked from (which Supabase has already checked against the project's
   allowed addresses); else the standard one. It carries the one-time token
   for that page to redeem. For staff: Supabase's own confirm address, which
   then sends them on to the app. "" when there is nowhere to send them. */
function confirmLink(a: { portal: boolean; redirectTo: string; portalUrl: string; shopPortal?: string; supaUrl: string; tokenHash: string; type: string }) {
  if (!a.tokenHash) return "";
  if (a.portal) {
    const base = publicUrl(a.shopPortal) || (fromPortal(a.redirectTo) ? publicUrl(a.redirectTo) : publicUrl(a.portalUrl));
    if (!base) return "";
    base.search = "";
    base.hash = "";
    base.searchParams.set("token_hash", a.tokenHash);
    base.searchParams.set("type", a.type);
    return base.toString();
  }
  const to = publicUrl(a.redirectTo);
  const u = new URL(`${a.supaUrl}/auth/v1/verify`);
  u.searchParams.set("token", a.tokenHash);
  u.searchParams.set("type", a.type);
  if (to) u.searchParams.set("redirect_to", to.toString());
  return u.toString();
}

/* What each email says. `place` is "My Garage at Genie Auto Center" for a
   customer, the product's name for staff. */
function copyFor(type: string, brand: { name: string; portal: boolean }, token: string) {
  const place = brand.portal ? (brand.name ? `My Garage at ${brand.name}` : "My Garage") : brand.name;
  const who = brand.name || "the shop";
  const ignore = "If you didn't ask for this, you can ignore this email. Nothing changes until the button is used.";
  switch (type) {
    case "signup":
      return {
        subject: `Confirm your email for ${place}`,
        heading: "Confirm your email",
        body: brand.portal
          ? `Thanks for setting up My Garage with ${who}. Confirm this is your email and you'll see your vehicles, what's due, and every receipt.`
          : `Thanks for signing up for ${place}. Confirm this is your email to finish.`,
        button: "Confirm my email",
        note: ignore,
      };
    case "invite":
      return { subject: `You're invited to ${place}`, heading: "You're invited", body: `${who} set up an account for you. Accept to choose a password and sign in.`, button: "Accept the invitation", note: "If you weren't expecting this, you can ignore this email." };
    case "recovery":
      return { subject: `Reset your password for ${place}`, heading: "Reset your password", body: "Use the button to choose a new password. The link works once and expires soon.", button: "Choose a new password", note: "If you didn't ask to reset your password, you can ignore this email. Your password stays as it is." };
    case "email_change":
      return { subject: `Confirm your email change for ${place}`, heading: "Confirm your email change", body: "Confirm that the sign-in email for your account should change.", button: "Confirm the change", note: "If you didn't ask for this, don't press the button, and let us know." };
    case "reauthentication":
      return { subject: `Your confirmation code for ${place}`, heading: "Your confirmation code", body: "Enter this code to confirm it's you:", code: token, button: "", note: "If you didn't ask for a code, you can ignore this email." };
    case "magiclink":
    case "email":
      return { subject: `Your sign-in link for ${place}`, heading: "Sign in", body: brand.portal ? `Use the button to open My Garage${brand.name ? ` at ${brand.name}` : ""}. No password needed. The link works once and expires soon.` : `Use the button to sign in to ${place}. The link works once and expires soon.`, button: brand.portal ? "Open My Garage" : "Sign in", note: ignore };
    default: {
      /* notices that something on the account changed: nothing to press */
      const what: Record<string, string> = {
        password_changed_notification: "The password for your account was changed.",
        email_changed_notification: "The sign-in email for your account was changed.",
        phone_changed_notification: "The phone number on your account was changed.",
        identity_linked_notification: "A new way to sign in was added to your account.",
        identity_unlinked_notification: "A way to sign in was removed from your account.",
        mfa_factor_enrolled_notification: "Two-step sign-in was turned on for your account.",
        mfa_factor_unenrolled_notification: "Two-step sign-in was turned off for your account.",
      };
      return { subject: `A change to your account at ${place}`, heading: "Your account changed", body: what[type] || "Something on your account was changed.", button: "", note: `If this wasn't you, contact ${who} right away.` };
    }
  }
}

const hex = (c: unknown, dflt: string) => (/^#[0-9a-f]{6}$/i.test(str(c)) ? str(c) : dflt);

/* The email itself. Tables and inline styles, because that is what mail
   apps draw the same way. The logo rides along inside the email (cid:logo),
   so nothing is fetched from the web and it shows without "load images". */
function renderEmail(brand: { name: string; color: string; phone?: string; address?: string; website?: string; hasLogo?: boolean; portal: boolean }, copy: ReturnType<typeof copyFor>, link: string) {
  const color = hex(brand.color, "#1f2937");
  const name = brand.name || "My Garage";
  const contact = [brand.address, brand.phone].map(str).filter(Boolean);
  const button = copy.button && link;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(copy.subject)}</title></head>
<body style="margin:0;padding:0;background:#f2f3f5;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(copy.body)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f3f5;"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1b1f24;">
<tr><td style="height:8px;background:${color};font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td align="center" style="padding:28px 28px 6px;">
${brand.hasLogo ? `<img src="cid:logo" alt="${esc(name)}" style="display:block;max-width:220px;max-height:110px;width:auto;height:auto;margin:0 auto 12px;border:0;">` : ""}
<div style="font-size:${brand.hasLogo ? 15 : 22}px;font-weight:800;letter-spacing:.02em;color:${brand.hasLogo ? "#5b6470" : color};">${esc(name)}</div>
${brand.portal && brand.name ? `<div style="font-size:13px;color:#5b6470;margin-top:2px;">My Garage</div>` : ""}
</td></tr>
<tr><td style="padding:18px 32px 8px;">
<h1 style="margin:0 0 10px;font-size:22px;line-height:1.25;color:#1b1f24;">${esc(copy.heading)}</h1>
<p style="margin:0;font-size:16px;line-height:1.5;color:#1b1f24;">${esc(copy.body)}</p>
${"code" in copy && copy.code ? `<p style="margin:16px 0 0;font-size:30px;font-weight:800;letter-spacing:.2em;color:#1b1f24;">${esc(copy.code)}</p>` : ""}
</td></tr>
${
  button
    ? `<tr><td align="center" style="padding:18px 32px 6px;">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="${color}" style="border-radius:10px;">
<a href="${esc(link)}" style="display:inline-block;padding:15px 30px;font-size:17px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">${esc(copy.button)}</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:10px 32px 0;"><p style="margin:0;font-size:13px;line-height:1.5;color:#5b6470;">Button not working? Copy this address into your browser:<br><a href="${esc(link)}" style="color:${color};word-break:break-all;">${esc(link)}</a></p></td></tr>`
    : ""
}
<tr><td style="padding:18px 32px 26px;"><p style="margin:0;font-size:13px;line-height:1.5;color:#5b6470;">${esc(copy.note)}</p></td></tr>
<tr><td style="padding:16px 32px 22px;background:#f7f7f5;border-top:1px solid #e6e7ea;font-size:13px;line-height:1.5;color:#5b6470;" align="center">
<strong style="color:#1b1f24;">${esc(name)}</strong>${contact.length ? `<br>${contact.map(esc).join(" &middot; ")}` : ""}
</td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [`${name}${brand.portal && brand.name ? " · My Garage" : ""}`, "", copy.heading, "", copy.body, "code" in copy && copy.code ? `\n${copy.code}` : "", button ? `\n${copy.button}:\n${link}` : "", "", copy.note, "", [name, ...contact].join(" · ")].filter((l) => l !== "").join("\n");
  return { html, text };
}

/* The shop's logo as an attachment the email shows in place. It is kept in
   the shop's settings as a picture written out in text; a huge one is left
   out so the email stays small. */
function logoAttachment(dataUrl: unknown) {
  const m = /^data:image\/(png|jpe?g|gif);base64,([A-Za-z0-9+/=]+)$/.exec(str(dataUrl));
  if (!m || m[2].length > 700_000) return null;
  const ext = m[1] === "jpeg" ? "jpg" : m[1];
  return { content: m[2], filename: `logo.${ext}`, content_type: `image/${ext === "jpg" ? "jpeg" : ext}`, content_id: "logo" };
}

/* Which shop the email is from, when the person is on file at more than
   one: the shop whose own web address they asked from, else the shop that
   touched their record last. rows: [{ shop_id, updated_at }], domains: shop_id → host */
function pickShop(rows: { shop_id: string; updated_at?: string }[], domains: Record<string, string>, redirectTo: string) {
  if (!rows.length) return "";
  const host = hostOf(redirectTo);
  const byHost = host ? rows.find((r) => domains[r.shop_id] && domains[r.shop_id] === host) : null;
  if (byHost) return byHost.shop_id;
  return [...rows].sort((a, b) => str(b.updated_at).localeCompare(str(a.updated_at)))[0].shop_id;
}

/* "Shop Name <address>" for a shop: its own verified address when it has
   one, else the shared sender under the shop's name. */
function shopFrom(cfg: Record<string, unknown>, defaultFrom: string, product: string) {
  const e = (cfg.email as Record<string, unknown>) || {};
  const name = (str(e.fromName) || str(cfg.shopName) || "Our shop").replace(/[<>"]/g, "");
  const own = str(e.fromEmail);
  const shared = defaultFrom ? defaultFrom.replace(/^[^<]*</, `${name} via ${product} <`) : "";
  return {
    from: own && validEmail(own) ? `${name} <${own}>` : shared,
    fallback: own && validEmail(own) ? shared : "",
    replyTo: validEmail(str(e.replyTo)) ? str(e.replyTo) : validEmail(str(cfg.shopEmail)) ? str(cfg.shopEmail) : "",
  };
}
/* </auth-email-core> */

async function resend(body: unknown) {
  const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { ok: res.ok, status: res.status, error: res.ok ? "" : str((data as { message?: string }).message) || text.slice(0, 300) };
}

Deno.serve(async (req) => {
  /* opened in a browser: is it ready? (yes/no only, never a secret) */
  if (req.method === "GET") {
    const ready = { emailKey: !!RESEND, hookSecret: !!HOOK_SECRET, defaultSender: !!DEFAULT_FROM, portalAddress: !!publicUrl(PORTAL_URL) };
    /* the My Garage address is public, so it is shown: it is where customers' links will point */
    return json({ ok: true, function: "auth-email", ready, allSet: ready.emailKey && ready.hookSecret && ready.defaultSender && ready.portalAddress, myGarage: PORTAL_URL });
  }
  if (req.method !== "POST") return fail(405, "POST only");
  const raw = await req.text();
  const genuine = await validHook(HOOK_SECRET, req.headers.get("webhook-id") || "", req.headers.get("webhook-timestamp") || "", req.headers.get("webhook-signature") || "", raw);
  if (!genuine) return fail(401, "Not signed by this project's Auth hook.");
  if (!RESEND) return fail(500, "Email isn't set up: RESEND_API_KEY is missing.");

  let payload: { user?: Record<string, unknown>; email_data?: Record<string, unknown> };
  try {
    payload = JSON.parse(raw);
  } catch {
    return fail(400, "Bad request");
  }
  const user = payload.user || {};
  const d = payload.email_data || {};
  const type = str(d.email_action_type);
  const redirectTo = str(d.redirect_to) || str(d.site_url);
  const email = norm(user.email);
  const newEmail = norm(user.new_email);
  if (!validEmail(email)) return fail(400, "No email address to send to.");

  try {
    /* whose customer is this? their record at each shop carries their email */
    const { data: found } = await admin.from("customer_portal").select("shop_id, updated_at").eq("email", email).order("updated_at", { ascending: false }).limit(20);
    const rows = (found || []) as { shop_id: string; updated_at: string }[];
    let portal = fromPortal(redirectTo);
    if (!portal && rows.length) {
      /* the address they asked from was lost (not on the project's allowed
         list yet): a shop's customer who isn't staff anywhere wants My Garage */
      const { data: staff } = await admin.from("shop_members").select("shop_id").eq("user_id", str(user.id)).limit(1);
      portal = !(staff && staff.length);
    }

    let brand: Parameters<typeof renderEmail>[0] = { name: portal ? "" : BRAND_NAME, color: "#1f2937", portal };
    let sender = { from: DEFAULT_FROM, fallback: "", replyTo: "" };
    let logo: ReturnType<typeof logoAttachment> = null;
    let ownPortal = "";
    if (portal && rows.length) {
      const ids = [...new Set(rows.map((r) => r.shop_id))].slice(0, 5);
      const { data: cfgs } = await admin.from("kv").select("shop_id, value").eq("key", "sd:config").in("shop_id", ids);
      const byShop: Record<string, Record<string, unknown>> = {};
      const domains: Record<string, string> = {};
      for (const r of cfgs || []) {
        const v = (r.value as Record<string, unknown>) || {};
        byShop[r.shop_id as string] = v;
        domains[r.shop_id as string] = hostOf(((v.website as Record<string, unknown>) || {}).domain);
      }
      const cfg = byShop[pickShop(rows, domains, redirectTo)] || {};
      const site = (cfg.website as Record<string, unknown>) || {};
      logo = logoAttachment(cfg.logo);
      brand = { name: str(cfg.shopName), color: hex(site.brandColor, "#1f2937"), phone: str(cfg.shopPhone), address: str(cfg.shopAddress), hasLogo: !!logo, portal };
      sender = shopFrom(cfg, DEFAULT_FROM, BRAND_NAME);
      ownPortal = shopPortal(site.domain, PORTAL_URL, TRUSTED_HOSTS);
    }
    if (!sender.from) return fail(500, "Email isn't set up: no sender address (EMAIL_DEFAULT_FROM).");

    /* a change of email with "secure email change" on needs both addresses
       to agree. Supabase pairs token_hash with the NEW address and
       token_hash_new with the current one. */
    const sends: { to: string; hash: string; token: string }[] =
      type === "email_change"
        ? [...(validEmail(newEmail) ? [{ to: newEmail, hash: str(d.token_hash), token: str(d.token_new) || str(d.token) }] : []), ...(str(d.token_hash_new) ? [{ to: email, hash: str(d.token_hash_new), token: str(d.token) }] : [])]
        : [{ to: email, hash: str(d.token_hash), token: str(d.token) }];
    if (type === "email_change" && !sends.length) sends.push({ to: email, hash: str(d.token_hash), token: str(d.token) });

    for (const s of sends) {
      const copy = copyFor(type, brand, s.token);
      const link = copy.button ? confirmLink({ portal, redirectTo, portalUrl: PORTAL_URL, shopPortal: ownPortal, supaUrl: SUPA_URL, tokenHash: s.hash, type }) : "";
      if (copy.button && !link) return fail(500, "Email isn't set up: no My Garage address to send people to (AUTH_PORTAL_URL).");
      const { html, text } = renderEmail(brand, copy, link);
      const message = { to: [s.to], subject: copy.subject, html, text, reply_to: sender.replyTo || undefined, attachments: logo ? [logo] : undefined, tags: [{ name: "kind", value: "sign-in" }] };
      let r = await resend({ ...message, from: sender.from });
      /* the shop's own address isn't verified with the email service: send under the shared one instead */
      if (!r.ok && sender.fallback && r.status !== 429) r = await resend({ ...message, from: sender.fallback });
      if (!r.ok) {
        console.error("auth-email: send failed", r.status, r.error);
        return r.status === 429 ? new Response(JSON.stringify({ error: { http_code: 429, message: "Busy, try again." } }), { status: 429, headers: { ...jsonHeaders, "retry-after": "2" } }) : fail(500, "The email could not be sent.");
      }
    }
    return json({});
  } catch (e) {
    console.error("auth-email: failed", e);
    return fail(500, "The email could not be sent.");
  }
});
