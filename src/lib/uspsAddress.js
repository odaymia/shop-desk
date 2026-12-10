/* Reading what the U.S. Postal Service says about an address. The "address"
   Edge Function asks USPS (Addresses 3.0); this turns the answer into the
   fields a customer record uses and a plain sentence for the person at the
   counter. Pure: no React, no storage.

   USPS answers in capitals ("1015 SUMNER PL", "EL CAJON"). Records here are
   kept in ordinary case, so the words are lowered again, leaving alone what
   is always written in capitals: compass points, PO, and unit numbers. */

const KEEP_UPPER = new Set(["N", "S", "E", "W", "NE", "NW", "SE", "SW", "PO", "PMB", "RR", "HC", "US", "FM", "CR", "SR"]);

/* "123 N 2ND ST APT 4B" → "123 N 2nd St Apt 4B" */
export function postalCase(text) {
  return String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const u = w.toUpperCase();
      if (KEEP_UPPER.has(u)) return u;
      if (/^\d+(ST|ND|RD|TH)$/.test(u)) return u.toLowerCase(); // 2ND → 2nd
      if (/\d/.test(u)) return u; // 4B, 12-A, a house number
      if (/^MC[A-Z]/.test(u)) return `Mc${u[2]}${u.slice(3).toLowerCase()}`;
      return u
        .toLowerCase()
        .replace(/(^|[-'])([a-z])/g, (m, a, b) => a + b.toUpperCase());
    })
    .join(" ");
}

const norm = (s) => String(s || "").toUpperCase().replace(/[.,#]/g, " ").replace(/\s+/g, " ").trim();
const zip5 = (z) => (String(z || "").match(/\d{5}/) || [""])[0];

/* The function's answer → { found, street, city, state, zip (ZIP + 4 when
   USPS gives one), dpv, vacant, business }. `dpv` is USPS's verdict on the
   delivery point: "Y" it has the address, "D" the building but a unit number
   is missing, "S" the building but not that unit, "N" not found. */
export function fromUsps(answer) {
  if (!answer || !answer.found || !answer.usps) return { found: false };
  const a = answer.usps.address || {};
  const info = answer.usps.additionalInfo || {};
  const street = [postalCase(a.streetAddress), postalCase(a.secondaryAddress)].filter(Boolean).join(" ");
  const zip = /^\d{5}$/.test(a.ZIPCode || "") ? (/^\d{4}$/.test(a.ZIPPlus4 || "") ? `${a.ZIPCode}-${a.ZIPPlus4}` : a.ZIPCode) : "";
  const dpv = ["Y", "D", "S", "N"].includes(info.DPVConfirmation) ? info.DPVConfirmation : "";
  return { found: !!street, street, city: postalCase(a.city), state: String(a.state || "").toUpperCase(), zip, dpv, vacant: info.vacant === "Y", business: info.business === "Y" };
}

/* Is what was typed already what USPS has? Spelling, case and punctuation
   aside; a 5-digit ZIP matches its own ZIP + 4. */
export function sameAddress(typed, usps) {
  if (!typed || !usps) return false;
  return norm(typed.street) === norm(usps.street) && norm(typed.city) === norm(usps.city) && norm(typed.state) === norm(usps.state) && zip5(typed.zip) === zip5(usps.zip);
}

/* Is there enough typed to ask USPS? A street with a number, and either a
   5-digit ZIP or a city and state. */
export function readyToCheck(a) {
  const street = String((a && a.street) || "").trim();
  if (street.length < 5 || !/\d/.test(street) || !/[A-Za-z]/.test(street)) return false;
  return !!zip5(a.zip) || (String(a.city || "").trim().length > 1 && /^[A-Za-z]{2}$/.test(String(a.state || "").trim()));
}
export const checkKey = (a) => [norm(a && a.street), norm(a && a.city), norm(a && a.state), zip5(a && a.zip)].join("|");

/* What to tell the person: { tone: "good" | "warn" | "bad", text, offer }.
   `offer` is the USPS version to put in the form when it differs from what
   was typed (and USPS is sure enough of it to be worth offering). */
export function checkSummary(typed, result) {
  if (!result || !result.found || result.dpv === "N") return { tone: "bad", text: "USPS doesn't have this address. Check the house number, street and ZIP.", offer: null };
  const line = `${result.street}, ${result.city}, ${result.state} ${result.zip}`.trim();
  const offer = sameAddress(typed, result) && zip5(typed.zip) && String(typed.zip || "").trim() === result.zip ? null : result;
  if (result.dpv === "D") return { tone: "warn", text: `USPS has the building but needs an apartment or unit number: ${line}`, offer };
  if (result.dpv === "S") return { tone: "warn", text: `USPS has the building but not that apartment or unit number: ${line}`, offer };
  const extra = result.vacant ? " USPS lists it as vacant." : "";
  if (!offer) return { tone: result.vacant ? "warn" : "good", text: `USPS has this address.${extra}`, offer: null };
  return { tone: result.vacant ? "warn" : "good", text: `USPS has it as: ${line}.${extra}`, offer };
}
