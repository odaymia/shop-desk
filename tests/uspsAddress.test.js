import { test } from "node:test";
import assert from "node:assert/strict";
import { postalCase, fromUsps, sameAddress, readyToCheck, checkKey, checkSummary } from "../src/lib/uspsAddress.js";

const answer = (address, info = {}) => ({ found: true, usps: { address, additionalInfo: { DPVConfirmation: "Y", ...info } } });
const sumner = { streetAddress: "1015 SUMNER PL", city: "EL CAJON", state: "CA", ZIPCode: "92021", ZIPPlus4: "3456" };

test("postalCase: USPS capitals back to ordinary case, keeping what stays capital", () => {
  assert.equal(postalCase("1015 SUMNER PL"), "1015 Sumner Pl");
  assert.equal(postalCase("123 N 2ND ST APT 4B"), "123 N 2nd St Apt 4B");
  assert.equal(postalCase("PO BOX 12"), "PO Box 12");
  assert.equal(postalCase("77 MCKINLEY AVE SW"), "77 McKinley Ave SW");
  assert.equal(postalCase("EL CAJON"), "El Cajon");
  assert.equal(postalCase("  WINSTON-SALEM "), "Winston-Salem");
  assert.equal(postalCase(""), "");
});

test("fromUsps: the fields a customer record uses, with the ZIP + 4", () => {
  assert.deepEqual(fromUsps(answer(sumner)), { found: true, street: "1015 Sumner Pl", city: "El Cajon", state: "CA", zip: "92021-3456", dpv: "Y", vacant: false, business: false });
  assert.equal(fromUsps(answer({ ...sumner, secondaryAddress: "APT 4B" })).street, "1015 Sumner Pl Apt 4B");
  assert.equal(fromUsps(answer({ ...sumner, ZIPPlus4: "" })).zip, "92021");
  assert.equal(fromUsps(answer(sumner, { vacant: "Y" })).vacant, true);
  assert.deepEqual(fromUsps({ found: false }), { found: false });
  assert.deepEqual(fromUsps(null), { found: false });
});

test("sameAddress and readyToCheck", () => {
  const usps = fromUsps(answer(sumner));
  assert.equal(sameAddress({ street: "1015 sumner pl.", city: "el cajon", state: "ca", zip: "92021" }, usps), true);
  assert.equal(sameAddress({ street: "1015 Sumner Place", city: "El Cajon", state: "CA", zip: "92021" }, usps), false);
  assert.equal(readyToCheck({ street: "1015 Sumner Pl", zip: "92021" }), true);
  assert.equal(readyToCheck({ street: "1015 Sumner Pl", city: "El Cajon", state: "CA" }), true);
  assert.equal(readyToCheck({ street: "1015 Sumner Pl", city: "El Cajon" }), false); // no state, no ZIP
  assert.equal(readyToCheck({ street: "Sumner Pl", zip: "92021" }), false); // no house number
  assert.equal(readyToCheck({ street: "1015", zip: "92021" }), false);
  assert.equal(checkKey({ street: "1015 Sumner Pl.", city: "El Cajon", state: "ca", zip: "92021-3456" }), checkKey({ street: "1015  SUMNER PL", city: "el cajon", state: "CA", zip: "92021" }));
});

test("checkSummary: what the person at the counter is told", () => {
  const usps = fromUsps(answer(sumner));
  // typed loosely: USPS's version is offered
  const loose = checkSummary({ street: "1015 sumner place", city: "el cajon", state: "CA", zip: "92021" }, usps);
  assert.deepEqual([loose.tone, loose.offer && loose.offer.zip], ["good", "92021-3456"]);
  assert.match(loose.text, /USPS has it as: 1015 Sumner Pl, El Cajon, CA 92021-3456/);
  // right street but only the 5-digit ZIP: still offered, for the ZIP + 4
  assert.ok(checkSummary({ street: "1015 Sumner Pl", city: "El Cajon", state: "CA", zip: "92021" }, usps).offer);
  // already exactly USPS's: nothing to offer
  const exact = checkSummary({ street: "1015 Sumner Pl", city: "El Cajon", state: "CA", zip: "92021-3456" }, usps);
  assert.deepEqual([exact.tone, exact.offer, exact.text], ["good", null, "USPS has this address."]);
  // the building but no unit, the wrong unit, and nothing at all
  assert.equal(checkSummary({}, fromUsps(answer(sumner, { DPVConfirmation: "D" }))).tone, "warn");
  assert.match(checkSummary({}, fromUsps(answer(sumner, { DPVConfirmation: "D" }))).text, /needs an apartment or unit number/);
  assert.match(checkSummary({}, fromUsps(answer(sumner, { DPVConfirmation: "S" }))).text, /not that apartment or unit number/);
  assert.deepEqual([checkSummary({}, fromUsps(answer(sumner, { DPVConfirmation: "N" }))).tone, checkSummary({}, { found: false }).tone], ["bad", "bad"]);
  assert.equal(checkSummary({}, { found: false }).offer, null);
  // vacant is said, and is a caution
  const vacant = checkSummary({ street: "1015 Sumner Pl", city: "El Cajon", state: "CA", zip: "92021-3456" }, fromUsps(answer(sumner, { vacant: "Y" })));
  assert.deepEqual([vacant.tone, /vacant/.test(vacant.text)], ["warn", true]);
});
