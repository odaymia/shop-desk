import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import nodeModule from "node:module";

/* The sign-in email function is TypeScript for Deno and can't be imported
   here, so the part that decides who is calling, where the button goes and
   what the email says is lifted out between its markers and run as it is. */
const strip = nodeModule.stripTypeScriptTypes;
const skip = !strip && "this Node can't strip TypeScript types";
function core() {
  const src = fs.readFileSync(new URL("../supabase/functions/auth-email/index.ts", import.meta.url), "utf8");
  const a = src.indexOf("/* <auth-email-core> */");
  const b = src.indexOf("/* </auth-email-core> */");
  assert.ok(a > 0 && b > a, "auth-email-core markers are in the function");
  return new Function(`${strip(src.slice(a, b))}; return { validHook, publicUrl, fromPortal, hostOf, confirmLink, shopPortal, copyFor, renderEmail, logoAttachment, pickShop, shopFrom };`)();
}
const SUPA = "https://abc.supabase.co";

test("sign-in email: only Supabase's own signed call gets in", { skip }, async () => {
  const { validHook } = core();
  const keyB64 = Buffer.from("a hook secret of some length").toString("base64");
  const secret = `v1,whsec_${keyB64}`; // as the Hooks page shows it
  const id = "msg_1";
  const at = 1_800_000_000_000;
  const ts = String(at / 1000);
  const body = '{"user":{"email":"a@b.co"}}';
  const sig = "v1," + crypto.createHmac("sha256", Buffer.from(keyB64, "base64")).update(`${id}.${ts}.${body}`).digest("base64");
  assert.equal(await validHook(secret, id, ts, sig, body, at), true);
  assert.equal(await validHook(`whsec_${keyB64}`, id, ts, sig, body, at), true); // pasted without the "v1," part
  assert.equal(await validHook(secret, id, ts, sig, body.replace("a@b.co", "x@y.co"), at), false); // someone else's address swapped in
  assert.equal(await validHook(secret, id, ts, "v1,AAAA", body, at), false);
  assert.equal(await validHook(secret, id, ts, sig, body, at + 6 * 60 * 1000), false); // replayed later
  assert.equal(await validHook("", id, ts, sig, body, at), false); // secret not set: nobody gets in
  assert.equal(await validHook("v1,whsec_", id, ts, sig, body, at), false);

  // the example Svix publishes for checking an implementation by hand
  assert.equal(await validHook("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", "1614265330", "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=", '{"test": 2432232314}', 1614265330000), true);
});

test("sign-in email: the button never points at localhost", { skip }, () => {
  const { confirmLink, fromPortal, publicUrl } = core();
  const base = { supaUrl: SUPA, tokenHash: "tok123", type: "signup", portalUrl: "https://app.example.com/shop-desk/portal/" };
  assert.equal(publicUrl("http://localhost:3000"), null);
  assert.equal(publicUrl("http://127.0.0.1:5173/portal/"), null);
  assert.equal(publicUrl("javascript:alert(1)"), null);
  assert.equal(fromPortal("https://genieautocenter.com/portal/"), true);
  assert.equal(fromPortal("https://genieautocenter.com/"), false);

  // asked from the shop's own My Garage page: back to that page, on the shop's address
  assert.equal(confirmLink({ ...base, portal: true, redirectTo: "https://genieautocenter.com/portal/?x=1#frag" }), "https://genieautocenter.com/portal/?token_hash=tok123&type=signup");
  // Supabase fell back to its unset default: use the standard My Garage address, not localhost
  assert.equal(confirmLink({ ...base, portal: true, redirectTo: "http://localhost:3000" }), "https://app.example.com/shop-desk/portal/?token_hash=tok123&type=signup");
  // nowhere to send them: say so instead of sending a dead link
  assert.equal(confirmLink({ ...base, portal: true, redirectTo: "http://localhost:3000", portalUrl: "" }), "");
  // staff: Supabase's own confirm address, then on to the app; a localhost return address is dropped
  assert.equal(confirmLink({ ...base, portal: false, redirectTo: "https://app.example.com/shop-desk/", type: "recovery" }), `${SUPA}/auth/v1/verify?token=tok123&type=recovery&redirect_to=https%3A%2F%2Fapp.example.com%2Fshop-desk%2F`);
  assert.equal(confirmLink({ ...base, portal: false, redirectTo: "http://localhost:3000" }), `${SUPA}/auth/v1/verify?token=tok123&type=signup`);
  assert.equal(confirmLink({ ...base, portal: true, redirectTo: "https://genieautocenter.com/portal/", tokenHash: "" }), "");
});

test("sign-in email: a shop with its own domain gets every link on that domain, but only a vouched-for one", { skip }, () => {
  const { confirmLink, shopPortal } = core();
  const std = "https://genieautocenter.com/portal/";
  // the shop's domain is the standard portal's: always theirs, with or without www, however it was typed
  assert.equal(shopPortal("genieautocenter.com", std, ""), "https://genieautocenter.com/portal/");
  assert.equal(shopPortal("https://www.GenieAutoCenter.com/", std, ""), "https://www.genieautocenter.com/portal/");
  // another shop's domain counts once it is on the trusted list
  assert.equal(shopPortal("joeslube.example", std, ""), "");
  assert.equal(shopPortal("joeslube.example", std, "other.example, www.joeslube.example"), "https://joeslube.example/portal/");
  assert.equal(shopPortal("", std, ""), "");
  assert.equal(shopPortal("localhost", "http://localhost:3000/portal/", ""), "");

  const base = { supaUrl: SUPA, tokenHash: "tok123", type: "magiclink", portalUrl: std, portal: true };
  // asked from the app's copy of My Garage: the link still lands on the shop's own domain
  assert.equal(confirmLink({ ...base, redirectTo: "https://app.example.com/shop-desk/portal/", shopPortal: shopPortal("genieautocenter.com", std, "") }), "https://genieautocenter.com/portal/?token_hash=tok123&type=magiclink");
  // a domain nobody vouched for is ignored, however the shop typed it
  assert.equal(confirmLink({ ...base, redirectTo: "https://app.example.com/shop-desk/portal/", shopPortal: shopPortal("evil.example", std, "") }), "https://app.example.com/shop-desk/portal/?token_hash=tok123&type=magiclink");
});

test("sign-in email: carries the shop's name, color, logo and contact, and nothing unescaped", { skip }, () => {
  const { copyFor, renderEmail, logoAttachment } = core();
  const brand = { name: "Genie Auto <Center>", color: "#8e2f2f", phone: "619-312-2480", address: "830 N 2nd St", hasLogo: true, portal: true };
  const link = "https://genieautocenter.com/portal/?token_hash=tok&type=signup";
  const copy = copyFor("signup", brand, "123456");
  assert.equal(copy.subject, "Confirm your email for My Garage at Genie Auto <Center>");
  const { html, text } = renderEmail(brand, copy, link);
  assert.ok(html.includes("Genie Auto &lt;Center&gt;") && !html.includes("<Center>"));
  assert.ok(html.includes('src="cid:logo"'));
  assert.ok(html.includes("#8e2f2f"));
  assert.ok(html.includes('href="https://genieautocenter.com/portal/?token_hash=tok&amp;type=signup"'));
  assert.ok(html.includes("Confirm my email") && html.includes("830 N 2nd St") && html.includes("619-312-2480"));
  assert.ok(!/supabase/i.test(html) && !/supabase/i.test(text) && !/supabase/i.test(copy.subject));
  assert.ok(text.includes(link) && text.includes("Confirm your email"));

  // a color that isn't a color can't get into the page
  assert.ok(!renderEmail({ ...brand, color: 'red"><script>' }, copy, link).html.includes("<script>"));
  // no logo: the name stands in, in the shop's color
  assert.ok(!renderEmail({ ...brand, hasLogo: false }, copy, link).html.includes("cid:logo"));

  // each kind of email has its own words; notices have no button
  assert.equal(copyFor("magiclink", brand, "").button, "Open My Garage");
  assert.equal(copyFor("recovery", brand, "").button, "Choose a new password");
  const notice = copyFor("password_changed_notification", brand, "");
  assert.equal(notice.button, "");
  assert.ok(!renderEmail(brand, notice, "").html.includes("<a "));
  const code = copyFor("reauthentication", brand, "654321");
  assert.ok(renderEmail(brand, code, "").html.includes("654321"));
  // staff emails go under the product's name
  assert.equal(copyFor("signup", { name: "Bolt Badger", portal: false }, "").subject, "Confirm your email for Bolt Badger");

  const png = "data:image/png;base64," + Buffer.from("not really a picture").toString("base64");
  assert.deepEqual(logoAttachment(png), { content: png.split(",")[1], filename: "logo.png", content_type: "image/png", content_id: "logo" });
  assert.equal(logoAttachment(""), null);
  assert.equal(logoAttachment("https://example.com/logo.png"), null);
  assert.equal(logoAttachment("data:image/svg+xml;base64,AAAA"), null); // a picture format that can carry scripts
  assert.equal(logoAttachment("data:image/png;base64," + "A".repeat(700_001)), null);
});

test("sign-in email: the right shop, and the right From line", { skip }, () => {
  const { pickShop, shopFrom, hostOf } = core();
  const rows = [
    { shop_id: "a", updated_at: "2026-12-01T00:00:00Z" },
    { shop_id: "b", updated_at: "2026-12-10T00:00:00Z" },
  ];
  assert.equal(hostOf("www.GenieAutoCenter.com"), "genieautocenter.com");
  assert.equal(pickShop([], {}, ""), "");
  assert.equal(pickShop(rows, {}, "https://app.example.com/portal/"), "b"); // the shop that saw them last
  assert.equal(pickShop(rows, { a: "genieautocenter.com" }, "https://www.genieautocenter.com/portal/"), "a"); // the shop whose site they came from
  assert.equal(pickShop(rows, { a: "", b: "" }, "http://localhost:3000"), "b");

  const shared = "Bolt Badger <mail@boltbadger.example>";
  assert.deepEqual(shopFrom({ shopName: "Genie Auto Center", shopEmail: "front@genie.example", email: { fromEmail: "hello@genie.example" } }, shared, "Bolt Badger"), {
    from: "Genie Auto Center <hello@genie.example>",
    fallback: "Genie Auto Center via Bolt Badger <mail@boltbadger.example>",
    replyTo: "front@genie.example",
  });
  assert.deepEqual(shopFrom({ shopName: 'Joe\'s "Lube" <x>' }, shared, "Bolt Badger"), { from: "Joe's Lube x via Bolt Badger <mail@boltbadger.example>", fallback: "", replyTo: "" });
  assert.equal(shopFrom({ shopName: "Genie" }, "", "Bolt Badger").from, "");
});
