/* Loading and saving the bay's "Work completed" records (see
   src/lib/bayDone.js). The desk keeps one map of them, orderId → record,
   for the cashier's list, the ticket list, the open ticket and the bay
   screens. */
import { useEffect, useState } from "react";
import { cloud, sGet, sSet, sDel, sList } from "../storage/index.js";
import { BAYDONE_PREFIX, bayDoneKey } from "../lib/keys.js";
import { doneRecord } from "../lib/bayDone.js";

/* a save on this device is told to this device's own lists straight away */
const local = new Set();

export function useBayDone() {
  const [map, setMap] = useState({});
  useEffect(() => {
    let live = true;
    const put = (rec) => live && rec && rec.orderId && setMap((m) => ({ ...m, [rec.orderId]: rec }));
    const loadKey = (k) => sGet(k, null).then(put);
    sList(BAYDONE_PREFIX).then(async (keys) => {
      const cutoff = Date.now() - 31 * 86400000;
      for (const k of keys) {
        const r = await sGet(k, null);
        if (r && Number(r.at) && r.at < cutoff) sDel(k); // long since checked out
        else put(r);
      }
    });
    local.add(put);
    const stop = cloud.subscribe((e) => {
      if (e.type !== "data") return;
      for (const k of e.keys || []) if (k.startsWith(BAYDONE_PREFIX)) loadKey(k);
    });
    return () => {
      live = false;
      local.delete(put);
      stop();
    };
  }, []);
  return map;
}

export function markWorkDone(order, { bayId, done, prev }) {
  const rec = doneRecord(order, { now: Date.now(), bayId, done, prev });
  local.forEach((put) => put(rec));
  return sSet(bayDoneKey(order.id), rec).catch((e) => console.error("work completed save failed", e));
}
