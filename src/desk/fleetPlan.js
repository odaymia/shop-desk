/* A fleet account's service plan at the desk (see src/lib/fleetPlan.js).
   The desk works from its own saved copy, so a ticket can check the plan
   with no signal. When this computer is signed in to the shop, that copy is
   kept in step with the cloud's fleet_plans row, which is the one the fleet
   manager edits on the portal: whichever was approved last wins. */
import { useCallback, useEffect, useState } from "react";
import { cloud, sGet, sSet } from "../storage/index.js";
import { fleetPlanKey, FLEETPLAN_PREFIX } from "../lib/keys.js";
import { cleanPlan } from "../lib/fleetPlan.js";

const signedAt = (p) => (p && p.signedBy ? p.signedBy.at || 0 : 0);

/* → { plan, cloudNote, save(signedPlan), refresh() }. cloudNote is a plain
   sentence when the portal side isn't reachable or set up. */
export function useFleetPlan(customerId) {
  const [plan, setPlan] = useState(() => cleanPlan(null));
  const [cloudNote, setCloudNote] = useState("");
  const refresh = useCallback(async () => {
    if (!customerId) return;
    const local = cleanPlan(await sGet(fleetPlanKey(customerId), null));
    setPlan(local);
    if (!cloud.getState().linked) return setCloudNote("");
    try {
      const row = await cloud.getFleetPlan(customerId);
      const remote = cleanPlan(row ? row.data : null);
      setCloudNote("");
      if (signedAt(remote) > signedAt(local)) {
        await sSet(fleetPlanKey(customerId), remote);
        setPlan(remote);
      } else if (signedAt(local) > signedAt(remote)) {
        await cloud.saveFleetPlan(customerId, local); // approved here while offline: send it up
      }
    } catch (e) {
      console.error("fleet plan fetch failed", e);
      const msg = String((e && e.message) || e);
      setCloudNote(/fleet_plans|schema cache|does not exist|42P01|PGRST205/i.test(msg) ? "setup" : "offline");
    }
  }, [customerId]);
  useEffect(() => {
    setPlan(cleanPlan(null));
    refresh();
    if (!customerId) return undefined;
    const stop = cloud.subscribe((e) => {
      if (e.type === "data" && (e.keys || []).some((k) => k === fleetPlanKey(customerId))) sGet(fleetPlanKey(customerId), null).then((p) => setPlan(cleanPlan(p)));
    });
    return stop;
  }, [customerId, refresh]);

  /* a plan taken down at the shop (by phone or in person) */
  const save = useCallback(
    async (signed) => {
      const next = cleanPlan(signed);
      await sSet(fleetPlanKey(customerId), next);
      setPlan(next);
      if (cloud.getState().linked) {
        try {
          await cloud.saveFleetPlan(customerId, next);
        } catch (e) {
          console.error("fleet plan save to cloud failed", e); // kept here; sent up on the next refresh
        }
      }
    },
    [customerId]
  );
  return { plan, cloudNote, save, refresh };
}
export { FLEETPLAN_PREFIX };
