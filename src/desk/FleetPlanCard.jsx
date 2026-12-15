import { useEffect, useMemo } from "react";
import { planMenu, planTrusted, planIsEmpty } from "../lib/fleetPlan.js";
import { portalPayload, shopPublicPayload } from "../lib/portal.js";
import { PlanEditor } from "../portal/PlanEditor.jsx";
import { useFleetPlan } from "./fleetPlan.js";
import { portalUrl, appPortalUrl } from "./QR.jsx";
import { vehicleName } from "./useShop.js";
import { fleetName } from "../lib/fleet.js";
import defaultLogo from "../assets/genie-logo.png";

/* The account's service plan on the Fleet page: what the fleet manager has
   approved ahead of time. The manager normally sets it on the portal; the
   shop can also take it down here when it is given by phone or in person.
   "Preview their portal" opens the manager's own pages from this
   computer's records, without signing in as them. */
export function FleetPlanCard({ shop, cfg, cust: c, vehs, flash }) {
  const { plan, cloudNote, save, refresh } = useFleetPlan(c.id);
  const menu = useMemo(() => planMenu(cfg), [cfg]);
  const email = String(c.email || "").trim();
  const publish = shop.publishCustomer;
  /* make sure the portal knows this account is a fleet: that flag is what
     lets its login see the fleet pages and save a plan */
  useEffect(() => {
    if (publish) publish(c.id);
  }, [publish, c.id]);

  const preview = () => {
    try {
      const data = portalPayload({ customer: c, vehicles: Object.values(shop.vehicles), orders: Object.values(shop.orders), specs: shop.specs, parts: shop.parts, cfg, jobs: shop.jobs });
      const pub = shopPublicPayload(cfg, shop.jobs, shop.parts);
      /* the shop's own logo, as on the real portal; a very large one is left out so the preview fits in the browser's storage */
      const logo = cfg.logo && String(cfg.logo).length < 400000 ? cfg.logo : new URL(defaultLogo, window.location.href).href;
      window.localStorage.setItem("sd:portalPreview", JSON.stringify({ at: Date.now(), email, plan, shop: { ...pub, logo }, row: { shop_id: "preview", customer_id: c.id, data } }));
      /* the preview reads what was just put in this browser's storage, so it has to open on this app's own address */
      window.open(appPortalUrl() + "?preview=1", "_blank", "noopener");
    } catch (e) {
      console.error("portal preview failed", e);
      flash("Couldn't build the preview.", "out");
    }
  };

  return (
    <div className="card">
      <div className="cardHead">
        <h3>Service plan (pre-authorized work)</h3>
        <div className="grow" />
        <button className="btn tiny" onClick={() => refresh().then(() => flash("Checked for changes from the portal"))} title="Fetch the plan again, in case the manager just changed it on the portal">
          Check for changes
        </button>
        <button className="btn tiny" onClick={preview} title="Open the fleet manager's portal pages as they see them. Nothing is saved from the preview.">
          Preview their portal
        </button>
      </div>
      <p className="legalNote" style={{ marginTop: 0 }}>
        Maintenance the fleet manager has approved ahead of time. When one of these vehicles is on a ticket and a service here is due, the ticket offers it as already authorized, with the
        approval printed under the line. The manager sets this on the portal; use this card when they give it to you by phone or in person.
      </p>
      {!planIsEmpty(plan) && !planTrusted(plan, c) && (
        <div className="warnBox" style={{ marginBottom: 12 }}>
          <span>
            This plan was saved on the portal under <b>{(plan.signedBy && plan.signedBy.email) || "an unknown login"}</b>, which is not the email on this account ({email || "none"}). Tickets are
            not using it. Confirm with the manager, then approve it again here or fix the account's email.
          </span>
        </div>
      )}
      <PlanEditor
        plan={plan}
        menu={menu}
        vehicles={vehs.map((v) => ({ id: v.id, name: vehicleName(v), plate: v.plate || "" }))}
        shopName={cfg.shopName || "the shop"}
        signer={{ askVia: true }}
        onSave={async (signed) => {
          await save(signed);
          flash("Service plan saved");
        }}
      />
      <p className="legalNote" style={{ marginBottom: 0 }}>
        {!cfg.portalEnabled
          ? "The customer portal is off, so the manager can't see the fleet pages yet. Turn it on in Settings."
          : !email
          ? "Add an email to this account (Edit info) so the manager can sign in to the portal."
          : `The manager signs in at ${portalUrl(cfg)} with ${email} to see ${fleetName(c)}'s vehicles, what is due, reports, and to change this plan.`}
        {cloudNote === "setup" && " One step is left before they can save a plan there themselves: run supabase/fleet.sql once in Supabase (SQL editor). Plans taken down here already work."}
        {cloudNote === "offline" && " Couldn't reach the cloud just now, so this may not show a change made on the portal in the last few minutes."}
      </p>
    </div>
  );
}
