# Shop Desk

Browser-based front desk for Genie Auto Center, an auto service shop in San
Diego: tickets, customers, vehicles, inventory, invoices, reports. It replaces
Mitchell1 Manager SE. Long term it is the core of a shop operating system
(tires, quick lube, CRM — see ROADMAP.md) sold to other shops. Build
accordingly: nothing hardcoded, everything configurable, multi-shop from the
start.

Sister app: the Shop Time Clock at `../timeclock/files (4)` (repo
odaymia/shop-time-clock). Same Supabase project, same shop account, same
staff list. Different app, different repo, different deploy.

## Stack

Vite + React 18, plain JavaScript. No server.

```
index.html                 Vite entry, boot spinner, error banner
src/main.jsx               mounts the app
src/App.jsx                root: loads settings and staff, Setup or Desk
src/base.css               palette and base rules (shared look with the clock)
src/components/            Setup, CloudSync, Toast
src/desk/                  the front desk pages
src/desk/Desk.jsx          shell and navigation
src/desk/useShop.js        loads every record into memory; saves; status moves
src/desk/OrderEditor.jsx   the ticket screen
src/desk/ChecklistModal.jsx  the keyboard-driven service checklist and its card on the ticket
src/desk/desk.css          desk stylesheet, including print rules
src/lib/invoice.js         ticket math: lines, tax, supplies, payments — no UI
src/lib/checklist.js       service checklist: defaults, auto-Replaced from ticket lines, cycling — no UI
src/lib/oemData.js         factory fluids and service schedule per car, from the shop's own owner's-manual research — no UI
src/data/oem/<make>.json   that research, per make, built by tools/oemdata/build.py from the workbook; loaded on demand
src/desk/OemSpecs.jsx      the "Factory specs" card on the ticket
src/lib/website.js         the shop's public website: content payload, hours, quote — no UI
src/lib/siteRender.js      renders that payload to one self-contained HTML page (pure)
src/site/main.js           /site/?s=<address>: fetches the published payload, writes the page
src/desk/WebsiteSettings.jsx  Settings → Website: fields, live preview, appointment requests
supabase/website.sql       shop_site (public read when published) + site_requests
src/lib/vin.js             VIN decode via NHTSA vPIC
src/lib/config.js          DEFAULT_CFG
src/lib/keys.js            storage key layout
src/storage/index.js       the storage module (sGet/sSet/sDel/sList/sGetAll)
src/storage/indexeddb.js   IndexedDB backend (database "shopDesk")
src/storage/cloud.js       Supabase sync: outbox, pull, realtime, sign-in
src/lib/syncPull.js        sync paging and the full check's plan — pure, tested
supabase/schema.sql        shared schema; identical to the time clock's copy
tests/                     node:test files, `npm test`
```

`src/lib/invoice.js` is pure functions and must stay that way: nothing in
it touches React, the DOM, or storage.

## Licensed vehicle-data feed (off)

The labor guide, the vehicle data browser, linking a car to the feed, the
filter lookup and the feed's factory schedules all go through
`src/lib/motor.js`. It is switched off: `FEED_ON = false`. While it is off
nothing calls the feed, no button for it shows, and the product does not
name the provider anywhere on screen. There is no sample data, in the
browser or in the Edge Function; a lookup with no license answers that it
has nothing. Turn it on only with a production license, and keep the
provider's name out of the wording unless the license allows it.

## Factory data (owner's-manual research)

`src/data/oem/` holds the shop's own research from owner's manuals and the
manufacturer's maintenance guides, one file per make (43), loaded only when
a car of that make is on screen. Whole lineups, 2000-2026: BMW, Chevrolet,
Chrysler, Dodge, Ford, GMC, Honda, Hyundai, Infiniti, Jeep, Kia, Lexus,
Mercedes-Benz, Nissan, Ram (from 2010), Toyota. Every other make is
`partial` in `COVERAGE`: the research has some of its models and years, so
it adds to the usual model list instead of replacing it.

`tools/oemdata/makes.json` lists each make's workbooks; rebuild them all
with `python3 tools/oemdata/build.py --all "<folder>/Current Worksheets"`
(one make: add `--only <Make>`). A new make also goes in `LOADERS` and
`COVERAGE` in `src/lib/oemData.js`. The converter keeps rows as written.
Workbooks that don't use the standard two sheets are read into the same
shape by `tools/oemdata/adapters.py`:

- only a service-fill column becomes an amount; a reference capacity is
  shown and never used; each layout's status words map to the standard ones;
- a sheet with no model column (Volkswagen, Mitsubishi) has its models found
  by name in the "applies to" note, and a row that names none goes to every
  model of that year, less the ones it excludes;
- prose values (Acura, Audi, Jaguar, Land Rover) stay prose; an oil amount
  is read from one only where the row says with-filter and gives one figure
  in quarts;
- a sheet the research sets apart as reference only (GM's owner-manual
  capacities) is shown, never used, and only where the verified sheet says
  nothing about that model's component;
- reference-only research (Genesis, the EV makes) and the 2026 Toyota draft
  workbook come in for display: nothing in them is ever prefilled, and the
  draft never displaces a verified row.

The research comes in two wordings and `oemData.js` reads both. Toyota's is
free text ("2.5L 2AR-FE gas FWD, AWD only") with numeric interval columns.
The others write a configuration in parts ("version · engine · transmission
· drive"), give every version its own row for each fluid and service, and
write intervals in words ("Every 100,000 mi"), with the severe-service
interval in its own column.

After touching the rules or rebuilding a make, run `node
tools/oemdata/validate.mjs <shop import bundle.json>`: it puts every real
car through the rules and compares the oil amount with the car's own record.
Agreement was 97% across 9,883 comparable cars; it should not drop.

The rules in `oemData.js` come from the research itself and must not be
loosened:

- A value is used automatically (oil change prefill, the manufacturer
  interval on the service review) only when it is unambiguous for the exact
  car: the rows that could apply agree, and they don't hinge on something
  still unknown about it. Otherwise it is shown with its condition and a
  person picks. "AWD only" never applies to a car whose drive isn't known.
- Only a drain-and-refill engine oil quantity is ever prefilled. System and
  reference capacities are shown with the manual's wording, never filled in.
- An inspection is never turned into a replacement. A schedule for special
  use (towing, dust, short trips) stays separate from normal driving.
- Rows marked unverified are shown as such and never used automatically.
- Where every version has its own row, a value is used only when every
  version that could be this car has one and they agree: a turbo's amount
  never stands in for the base engine whose row is blank or unverified.
- An oil amount is the oil-change quantity only when it is the with-filter
  one. A grade is used only when the spec gives one answer ("5W-20 or
  5W-30", a temperature chart and an approval with no viscosity are not
  one); without a grade nothing is prefilled.
- An interval written in words becomes a number only when it is nothing but
  one plain interval. A monitor ("Replace at Minder display"), a first
  interval followed by a different one, or anything conditional stays as
  words on the Factory specs card and never reaches the service review.
- The shop's own spec for an engine always comes before the factory one.
- The service review lists replace intervals only, never inspections, and
  shows a special-use interval labelled beside the normal one.
- Front and rear differentials are separate services. The shop keeps one
  "Differential fluid service" row in Settings (one price and interval);
  when the manual gives a car a front and/or rear differential fluid or
  replacement, the review splits that row into the axles the car has
  (`oemAxles`, `splitDiffByAxle`; ids `diffFront`, `diffRear`).

Do not add scraped third-party catalog data here. The Valvoline
product-finder data was removed on purpose.

## Storage

Every computer keeps a full local copy (IndexedDB) and reads only from it.
When signed in to a shop, writes are queued and mirrored to Supabase, and
changes from other devices are pulled (realtime plus a 60s poll). One
storage module; everything goes through it. Do not scatter IndexedDB or
Supabase calls through the app.

The pull pages by `(updated_at, key)`, never by `updated_at` alone: rows
uploaded together share one timestamp, and paging on the timestamp skips
the rest of a group when a page fills partway through it (this lost
imported records on other computers). The paging, the look-back for rows
that commit late, and the full check's plan are pure functions in
`src/lib/syncPull.js` with tests; keep them there. Settings → Data →
"Check everything" compares a computer with the cloud and repairs both
ways; bump `CHECK_VERSION` in `cloud.js` to make every computer run it once.
An upload the server answers "busy" to is retried, never dropped, and a
refused batch is resent one record at a time so one bad record can't take
the rest with it. Deletes are not pulled by other devices (pre-existing).

Key layout — one key per record, all routed to the `kv` table:

```
sd:config                  shop settings
sd:counters                { nextOrder } — the ticket number sequence
sd:customer:<id>
sd:vehicle:<id>            customerId points at the owner
sd:part:<id>               inventory
sd:vendor:<id>
sd:job:<id>                canned job
sd:order:<id>              a ticket, whatever its status
sd:spec:<id>               service specs per year/make/model/engine (oil, filter, torque)
sd:cart:<id>               a parts cart sent back by a catalog punchout; applied to its ticket once
gac:employees              the staff list, SHARED with the time clock
_cloud:*                   this computer only, never synced
```

The cloud layer pulls only `sd:*` plus the shared keys, and only uploads
`sd:*` on first link, so the clock's punches never land here and the
clock's copy of the roster is never overwritten by a stale one from here.

Records are never deleted. Customers, vehicles, parts, vendors, jobs get
`active: false`; a posted invoice can only be voided.

## Ticket rules that must hold

- A ticket keeps one number from estimate to invoice. The customer's
  paperwork has it on it.
- Posting an invoice freezes a copy of the pricing rules (tax rate, supplies,
  taxability) on the order as `order.rules`. Totals for a posted invoice
  come from that snapshot, never from current settings.
- Posting pulls inventory for every line with a `partId`; voiding puts it
  back. `stockApplied` on the order stops it happening twice.
- Tax: parts taxable, labor not, by default (California). Configurable per
  shop and overridable per line.
- Premium pay, overtime and payroll live in the time clock. Nothing here
  knows about pay beyond a tech id on a labor line. The shared staff list
  carries PINs and hourly rates for the clock; never display them here.
- A car can't post without mileage (in or out). Counter sales with no car can.
- Departments (oil & lube, tires, mechanical) are views, not separate books:
  one ticket, one number sequence, one receipt. A ticket's departments are
  derived from its lines (`src/lib/departments.js`) plus `order.dept`, the
  one it was started in. Combining two open tickets for the same car moves
  the work onto one and marks the other deleted with `mergedInto`.
- Maintenance-only tickets (B&P §9884.9(e): oil, fluids, filters, wipers,
  bulbs, rotations, at posted prices) skip the authorization warning unless
  the shop sets `pmSignature: "required"`. Everything still gets an invoice.
- Quick lube (`isQuickLube`): an oil & lube-only ticket starts as an open
  ticket (no estimate), shows only the lube menu and tools, and prints a
  short receipt with the next oil change due. Adding non-lube work turns it
  back into a full ticket. `cfg.quickLube === false` turns this off.
- Tire quote (`src/lib/tireQuote.js`, `src/desk/TireQuote.jsx`): size (from
  `vehicle.tireSize`, else the last tire the car was sold) → inventory tires
  in that size → count → add-ons (`cfg.tireAddOns`, defaults in
  `DEFAULT_TIRE_ADDONS`) → one grouped job on the estimate, then the
  customer signs. New Tires-department tickets open straight into it.

## UI

Same dark palette as the clock: asphalt background, amber accent, green for
paid, blue for estimates, red for problems. Built for a monitor and mouse,
so denser than the kiosk, but still readable from arm's length. Tabular
numerals for anything numeric. Plain language: "ticket," "lunch," not
"repair order line item," "meal period."

## Shop website

Every shop gets a public site at `site/?s=<web address>`, turned on under
Settings → Website and republished on every settings save. It is built
from the desk's own records (`sitePayload` in `src/lib/website.js`), so
prices and hours never drift from the counter. Rules:

- Only public information goes in the payload: no customers, costs,
  labor rate, API keys. Coupons appear only when ticked on the Website
  page — manager codes like FREE stay private by default.
- The oil change quote must match what a ticket charges
  (`packagePrice` ↔ `oilPackageLines`: extra oil by the tenth of a quart).
- The page is one self-contained HTML document (`renderSite`) so it can be
  downloaded and hosted on the shop's own domain, and so Google reads the
  content. Its small inline script repeats `openStatus`, `packagePrice`
  and `packagesFor`; change them together.
- Everything the shop types is escaped; links must be http(s).
- Each service-menu button gets its own page (`#service-<slug>`, shown with
  CSS `:target` so the single file still works). The words and photos live
  in `src/lib/serviceContent.js`; "how often" comes from the shop's Service
  Review intervals (oil: the reminder-sticker miles/months). Photos are
  Unsplash-licensed, hot-linked, and credited on the page.
- Any coupon can get an ad landing page (`website.offers`, `#offer-<code>` or
  `?offer=<code>`), advertised on the main site or not. Its claim form
  tags the request note with the code so the shop can see which ad worked.
- Email list (desk page "Email list", `src/lib/emailList.js`): customers
  with a valid email plus website signups (`site_signups`), one row per
  address. Unsubscribing sets `customer.emailOptOut` / `unsubscribed_at` and
  keeps the row, so nobody unsubscribed is ever copied or exported again.
  The desk doesn't send mail; the CSV goes to Mailchimp or similar, which
  carries the unsubscribe link CAN-SPAM requires.

## Email (campaigns and automations)

The desk's Email page writes and sends email through Resend, via the
`email` Edge Function (`supabase/functions/email`, tables in
`supabase/email.sql`). One Resend account serves every shop; each shop
sends from its own verified domain (or a shared default sender).

- Emails are built from blocks (`src/lib/emailBlocks.js`: hero, text,
  coupon, services, photo + text, image, review, button, hours &
  directions, divider; starter templates). `emailCompose.js` resolves each
  block's links (website, coupon page, service page, Google reviews) and
  data; older headline/body/coupon/button specs convert via `specBlocks`.
- `src/lib/emailRender.js` draws the email (tables, inline styles; no
  scripts or data: images; photos are fm=jpg because desktop Outlook can't
  show WebP/AVIF). Per-person values are placeholders
  (`{first_name}`, `{vehicle}`, `{due_date}`, `{unsubscribe_url}`) that the
  function fills at send time, so one copy serves the whole list.
- `src/lib/emailAutomations.js` decides who's due (thank-you, oil reminder,
  win-back, welcome). Each rule looks only at a short recent window, so
  turning one on never emails years of old customers; every email has a
  `dedupe` key the outbox refuses to repeat. The desk runs it once a day
  (`src/desk/emailRunner.js`) and nudges the function every 15 minutes.
- The function is the only thing that sends. It checks suppressions
  (unsubscribes, bounces) and the shop's daily limit on every batch, signs
  unsubscribe links (HMAC, EMAIL_SECRET), and supports one-click
  unsubscribe headers. The unsubscribe page is `unsubscribe/`.
- Every email carries the shop's address and an unsubscribe link. Never
  remove either.

## Postcards (Marketing → Postcards)

Oil change reminder cards printed and mailed by Lob via the `mail` Edge
Function (`supabase/functions/mail`, tables in `supabase/mail.sql`). The
owner approves each week's batch; nothing mails on its own.

- `src/lib/postcards.js`: who's due (sticker date from a week ago to
  `aheadDays` out, one card per customer), mailable addresses (never the
  shop's own address, which some records carry as a placeholder), and the
  4x6 design. Lob takes at most 10,000 characters of HTML a side, so the
  QR code is drawn as one compact path; keep both sides under the limit.
  The back's lower right is Lob's address and postage area: keep it empty.
  Lob renders with an older WebKit: no flexbox, grid, `inset`, or
  pseudo-element overlays; use absolute positioning, tables and -webkit-
  prefixes, or the proof won't match the desk's preview. It draws
  see-through gradients as solid black (the shade is stepped strips of
  plain rgba instead), and can't draw WebP/AVIF (photos are fm=jpg).
- Each reminder is reserved in `mail_keys` before Lob is called, and
  released if Lob refuses the card, so none is mailed twice. Lob calls
  carry an Idempotency-Key.
- `customer.mailOptOut` stops postcards for that customer.
- A series per oil change: card 1 around the sticker date, cards 2 and 3
  (optional) N days after it if the car hasn't been back, each only after
  the one before went out (`stepKey`). Each card has its own headline,
  message and up to 3 coupons, and is mailed with its own design.
- Coupons can differ by the oil the car gets (`oilTypeOf` reads the last
  oil change: full synthetic, blend/high mileage, conventional, or the
  customer's own oil; Max-Life ATF on the same ticket is transmission fluid
  and must not count). A type with no coupons of its own falls back to the
  card's "Everyone else" coupons (`couponIdsFor`).
- The front photo is an Unsplash id from `PHOTO_LIBRARY` or the shop's
  own upload (public bucket `public-media/<shop>/…`, since printers fetch
  it by URL; see supabase/mail.sql).

## Known gaps

- No card processing; payments are recorded by hand.
- No parts catalog; PartsTech integration is the plan.
- No labor guide.
- No roles: anyone at the counter PC can see reports and void invoices.
- Two devices creating tickets at the same moment while offline can take the
  same number. The ticket list flags duplicates.
- Everything loads into memory at start. Fine for years of one shop's
  history; page by month before it isn't.
