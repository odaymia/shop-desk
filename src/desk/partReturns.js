/* Loading and saving where each failed part stands with its supplier (see
   src/lib/partReturns.js). One map, "orderId|lineId" → record, shared by
   the Vendors page and the warranty report. */
import { useEffect, useState } from "react";
import { cloud, sGet, sSet, sList } from "../storage/index.js";
import { PARTRETURN_PREFIX, partReturnKey } from "../lib/keys.js";
import { returnId, returnRecord } from "../lib/partReturns.js";

/* a save on this device is told to this device's own lists straight away */
const local = new Set();

export function usePartReturns() {
  const [map, setMap] = useState({});
  useEffect(() => {
    let live = true;
    const put = (rec) => live && rec && rec.orderId && setMap((m) => ({ ...m, [returnId(rec.orderId, rec.lineId)]: rec }));
    const loadKey = (k) => sGet(k, null).then(put);
    sList(PARTRETURN_PREFIX).then((keys) => keys.forEach(loadKey));
    local.add(put);
    const stop = cloud.subscribe((e) => {
      if (e.type !== "data") return;
      for (const k of e.keys || []) if (k.startsWith(PARTRETURN_PREFIX)) loadKey(k);
    });
    return () => {
      live = false;
      local.delete(put);
      stop();
    };
  }, []);
  return map;
}

export function savePartReturn(row, patch) {
  const rec = returnRecord(row, patch, Date.now());
  local.forEach((put) => put(rec));
  return sSet(partReturnKey(rec.orderId, rec.lineId), rec).catch((e) => console.error("part return save failed", e));
}
