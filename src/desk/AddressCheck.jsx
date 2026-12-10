import { useEffect, useRef, useState } from "react";
import { useUspsReady, verifyAddress, cityForZip, rememberAddress } from "./addressService.js";
import { readyToCheck, checkKey, checkSummary, postalCase } from "../lib/uspsAddress.js";

/* Under an address: what the U.S. Postal Service says about it. Once the
   street and a ZIP (or city and state) are in, USPS is asked whether it has
   the address; its corrected version, with the ZIP + 4, is one tap away.
   A ZIP typed first fills in the city and state.

   It never changes what was typed on its own, and never blocks saving: an
   address USPS doesn't have can still be kept. Shows nothing until USPS
   checking is set up for the shop.

   `value` is { street, city, state, zip }; `onUse(patch)` puts fields into
   the form. */
export function AddressCheck({ value, onUse }) {
  const ready = useUspsReady();
  const [state, setState] = useState(null); // { key, result } | { key, busy } | { key, failed }
  const [checking, setChecking] = useState(false);
  const useRef_ = useRef(onUse);
  useRef_.current = onUse;
  const { street, city, state: st, zip } = value;

  /* a ZIP on its own tells the city and state */
  useEffect(() => {
    if (!ready || !/^\d{5}/.test(String(zip || "").trim()) || String(city || "").trim()) return undefined;
    let live = true;
    cityForZip(zip).then((hit) => {
      if (live && hit) useRef_.current({ city: postalCase(hit.city), state: hit.state });
    });
    return () => {
      live = false;
    };
  }, [ready, zip, city]);

  const key = checkKey(value);
  const enough = readyToCheck(value);
  useEffect(() => {
    if (!ready || !enough) {
      setChecking(false);
      return undefined;
    }
    let live = true;
    /* wait until they stop typing: one question per address, not per letter */
    const t = setTimeout(() => {
      setChecking(true);
      verifyAddress({ street, city, state: st, zip })
        .then((result) => live && setState(result.busy ? { key, busy: true } : { key, result }))
        .catch(() => live && setState({ key, failed: true }))
        .finally(() => live && setChecking(false));
    }, 1100);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ready, enough, key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready || !enough) return null;
  const mine = state && state.key === key ? state : null;
  if (!mine) return <p className="addrCheck muted">{checking ? "Checking with USPS…" : ""}</p>;
  if (mine.busy) return <p className="addrCheck muted">USPS is busy right now, so this address wasn't checked. It can still be saved.</p>;
  if (mine.failed) return <p className="addrCheck muted">Couldn't reach USPS to check this address. It can still be saved.</p>;
  const sum = checkSummary(value, mine.result);
  return (
    <p className={`addrCheck ${sum.tone}`}>
      <span>
        {sum.tone === "good" ? "✓ " : ""}
        {sum.text}
      </span>
      {sum.offer && (
        <button
          type="button"
          className="btn tiny"
          onClick={() => {
            const a = { street: sum.offer.street, city: sum.offer.city, state: sum.offer.state, zip: sum.offer.zip };
            rememberAddress(a, mine.result);
            onUse(a);
          }}
        >
          Use this
        </button>
      )}
    </p>
  );
}
