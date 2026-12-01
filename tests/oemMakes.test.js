import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseScope, applies, oemView, oemOilSpec, oemSchedule, parseInterval, gradeOf, oilAmountKind, oemEngineOptions } from "../src/lib/oemData.js";

/* The makes whose research is written configuration by configuration
   ("version · engine · transmission · drive"), checked against the shipped
   files themselves. */
const file = (name) => JSON.parse(fs.readFileSync(new URL(`../src/data/oem/${name}.json`, import.meta.url), "utf8"));
const see = (name, car) => oemView(file(name), car);

test("a configuration written in parts is read part by part", () => {
  const sc = parseScope("328i xDrive Sedan | F30 · 2.0L N20/N26 turbo I4 (confirm VIN) · 8AT (Steptronic) · AWD");
  assert.deepEqual([sc.structured, [...sc.disp], [...sc.trans], [...sc.drive], sc.fuel, sc.variant], [true, ["2.0"], ["auto"], ["awd"], "gas", "328i xDrive Sedan | F30"]);
  // a drive or an "only" in the version's name is not the row's drive or a condition
  const van = parseScope("4.3L AWD (Cargo and Passenger, V6 only) · 4.3L Vortec V6 · 4-speed automatic (4L60-E) · RWD");
  assert.deepEqual([[...van.drive], van.only, van.qualified], [["2wd"], false, false]);
  // a version can itself have a dot in it: the last three parts are engine, transmission, drive
  assert.deepEqual([...parseScope("Altima Sedan · 2.5L CVT AWD · PR25DD 2.5L · Xtronic CVT · AWD").drive], ["awd"]);
  assert.equal(parseScope("Standard · 3.0L Power Stroke diesel V6 · 10-speed automatic (10R80) · 4WD").fuel, "diesel");
  assert.equal(parseScope("Hybrid · 2.0L I4 hybrid · eCVT · FWD").fuel, "hybrid");
  assert.equal([...parseScope("Sedan S · 1.6 L HR16DE I4 · 5MT · FWD").trans][0], "manual");
  assert.equal(parseScope("Base · 6.6L V8 · Identify exact manual/automatic · Confirm 4x2/4x4 and component").drive.size, 0);
  // the Toyota research's free wording is still read the old way
  assert.equal(parseScope("2.5L 2AR-FE gas FWD").structured, undefined);
  // a diesel isn't a gas row's car, and the other way round
  const car = { disp: "6.6", codes: new Set(), hybrid: false, diesel: true, drive: "", trans: "", desig: "" };
  assert.equal(applies(parseScope("Work Truck · 6.6L L8T gasoline V8 · 6L90 6-speed automatic · RWD"), car).fit, "no");
  assert.equal(applies(parseScope("Work Truck · 6.6L L5P Duramax turbo-diesel V8 · Allison 10L1000 10-speed automatic · RWD"), { ...car, diesel: false }).fit, "no");
});

test("an oil amount is the oil change quantity only when it is the with-filter one", () => {
  assert.equal(oilAmountKind("Engine oil, filter changed", ""), "with");
  assert.equal(oilAmountKind("Engine oil, filter unchanged", ""), "without");
  assert.equal(oilAmountKind("Engine oil", "Change including filter"), "with");
  assert.equal(oilAmountKind("Engine oil", "Change without filter"), "without");
  assert.equal(oilAmountKind("Engine oil", "Drain and refill"), "with");
  assert.equal(oilAmountKind("Engine oil", "OEM capacity chart; filter basis not printed"), "unclear");
  assert.equal(oilAmountKind("Engine oil", "Factory oil-capacity reference; verify exact service fill"), "unclear");
  assert.equal(oilAmountKind("Engine oil (recall conversion only)", "With filter"), "unclear");
  assert.equal(oilAmountKind("Engine oil", "Approximately published engine oil exchange, not dry fill; verify VIN and level"), "with");
});

test("the grade: one answer, or none", () => {
  assert.equal(gradeOf("SAE 5W-20, WSS-M2C945-A"), "5W-20");
  assert.equal(gradeOf("SAE 0W-16 ILSAC GF-6B; SAE 0W-20 temporary if unavailable, restore SAE 0W-16 at next oil change"), "0W-16");
  assert.equal(gradeOf("GM dexos1 SAE 5W-30; SAE 0W-30 allowed below −20°F (−29°C)"), "5W-30");
  assert.equal(gradeOf("SAE 10W-30 preferred above 0°F (−18°C); SAE 5W-30 below 32°F (0°C)"), "10W-30");
  assert.equal(gradeOf("ILSAC multigrade SAE 5W-20 or 0W-20; Toyota prefers 0W-20"), "0W-20");
  assert.equal(gradeOf("SAE 5W-20 or 5W-30 API SJ/SL, ILSAC GF-3 or above"), "");
  assert.equal(gradeOf("MB-Approval 229.5; SAE 0W-40 or 5W-40"), "");
  assert.equal(gradeOf("MB-Approval 229.5"), "");
});

test("an interval written in words is a number only when it is one plain interval", () => {
  assert.deepEqual(parseInterval("Every 100,000 mi"), { miles: 100000, months: 0, verb: "" });
  assert.deepEqual(parseInterval("Replace every 30,000 miles or 36 months"), { miles: 30000, months: 36, verb: "replace" });
  assert.deepEqual(parseInterval("60,000 mi or 5 years, whichever comes first"), { miles: 60000, months: 60, verb: "" });
  assert.deepEqual(parseInterval("Every 3 years"), { miles: 0, months: 36, verb: "" });
  for (const words of ["Replace at Minder display", "Follow Intelligent Oil-Life Monitor", "150,000 mi first, then every 50,000 mi", "30,000 / 60,000 / 90,000 mi", "Every 96,000 km", "Replace every 30,000 mi if towing", ""]) assert.equal(parseInterval(words), null, words);
  // a severe-service note leads with its interval, then says when
  assert.deepEqual(parseInterval("Replace every 25,000 mi for frequent very-low-speed mountain driving.", true), { miles: 25000, months: 0, verb: "replace" });
  assert.equal(parseInterval("Oil life monitor may call for earlier service", true), null);
  assert.equal(parseInterval("GM Oil Life System. Service promptly when message appears; no less often than every 12 months", true), null);
});

test("Honda Civic: oil by engine, with the filter; no schedule numbers where the car's own minder decides", () => {
  const civic = see("honda", { year: 2016, make: "Honda", model: "Civic", engine: "2.0L 4-cyl" });
  assert.deepEqual([oemOilSpec(civic).grade, oemOilSpec(civic).qt], ["0W-20", 4.4]); // 4.2 is the no-filter amount
  assert.equal(oemOilSpec(see("honda", { year: 2016, make: "Honda", model: "Civic", engine: "1.5L 4-cyl" })).qt, 3.7);
  const sch = oemSchedule(civic);
  assert.deepEqual(sch.services, []); // "Replace at Minder display" is not a mileage
  assert.ok(["psFluid", "diff"].every((id) => sch.notOnCar.includes(id))); // electric steering, front-drive
  // the CVT's severe-use interval shows once the car is known to be the automatic
  const turbo = { year: 2016, make: "Honda", model: "Civic", engine: "1.5L 4-cyl" };
  assert.equal(oemSchedule(see("honda", { ...turbo, oem: { trans: "auto" } })).services.find((x) => x.forId === "trans").severeMiles, 25000);
});

test("Ford F-150: the engine picks the oil; a 4WD part waits for the drive", () => {
  const v8 = { year: 2018, make: "Ford", model: "F-150", engine: "5.0L 8-cyl" };
  assert.deepEqual([oemOilSpec(see("ford", v8)).grade, oemOilSpec(see("ford", v8)).qt], ["5W-20", 8.8]);
  const sch = oemSchedule(see("ford", v8));
  assert.equal(sch.services.find((x) => x.forId === "sparkPlugs").miles, 100000);
  assert.equal(sch.services.some((x) => x.forId === "oil"), false); // the oil-life monitor, not a mileage
  assert.deepEqual(sch.axles, { front: "maybe", rear: "maybe" });
  assert.deepEqual(oemSchedule(see("ford", { ...v8, oem: { drive: "awd" } })).axles, { front: true, rear: true });
  assert.ok(oemEngineOptions(file("ford"), 2018, "F-150").some((o) => o.label === "3.0L 6-cyl Diesel" && o.fuel === "diesel"));
});

test("a car filed under its designation finds the model line, and only its own rows", () => {
  const b = see("bmw", { year: 2015, make: "BMW", model: "335i", engine: "3.0L 6-cyl" });
  assert.deepEqual([b.listing, b.sure], ["3 Series", true]);
  assert.ok(b.fluids.length > 0 && b.fluids.every((r) => /335i/.test(r.sc.variant)));
  const m = see("mercedes-benz", { year: 2015, make: "Mercedes-Benz", model: "C300", engine: "2.0L 4-cyl" });
  assert.deepEqual([m.listing, m.sure], ["C-Class", true]);
  assert.ok(m.fluids.every((r) => /C300/.test(r.sc.variant)));
  // an approval with no viscosity is not a grade, so nothing is filled in
  assert.equal(oemOilSpec(m), null);
});

test("two listings one model name could mean: the one with the car's engine", () => {
  const ram = (engine) => see("ram", { year: 2015, make: "Ram", model: "1500", engine });
  assert.deepEqual([ram("3.0L 6-cyl Diesel").listing, ram("3.0L 6-cyl Diesel").sure], ["1500 EcoDiesel DS", true]);
  assert.deepEqual([ram("5.7L 8-cyl").listing, oemOilSpec(ram("5.7L 8-cyl")).qt], ["1500 DS", 7]);
  assert.equal(see("jeep", { year: 2015, make: "Jeep", model: "Grand Cherokee", engine: "3.6L 6-cyl" }).listing, "Grand Cherokee WK2");
});

test("one version's amount never stands in for another whose row is blank", () => {
  // 2021 Sonata: the N Line turbo has an amount, the standard 2.5L doesn't
  const sonata = see("hyundai", { year: 2021, make: "Hyundai", model: "Sonata", engine: "2.5L 4-cyl" });
  assert.deepEqual([sonata.listing, sonata.sure], ["Sonata", true]); // the hybrid is a 2.0L
  assert.equal(oemOilSpec(sonata), null);
  // a diesel truck gets the diesel's oil, not the gas engine of the same size
  const hd = see("chevrolet", { year: 2021, make: "Chevrolet", model: "Silverado 2500 HD", engine: "6.6L 8-cyl", ls: { aces: "8Cyl 6.6L Diesel Turbo L5P" } });
  assert.deepEqual([oemOilSpec(hd).grade, oemOilSpec(hd).qt], ["15W-40", 10]);
});

test("makes researched in other layouts read the same way once converted", () => {
  // Subaru: the amount is used only where the research verified the with-filter service amount
  const outback = (extra) => see("subaru", { year: 2019, make: "Subaru", model: "Outback", ...extra });
  assert.deepEqual([oemOilSpec(outback({ engine: "2.5L 4-cyl" })).grade, oemOilSpec(outback({ engine: "2.5L 4-cyl" })).qt], ["0W-20", 5.1]);
  assert.equal(oemOilSpec(outback({ engine: "3.6L 6-cyl" })).qt, 6.9);
  // a schedule given for every vehicle of the year reaches each model; the car's own trim leaves out another car's row
  const sch = oemSchedule(outback({ engine: "2.5L 4-cyl", submodel: "2.5i Limited" })).services;
  assert.deepEqual([sch.find((x) => x.forId === "oil").miles, sch.find((x) => x.forId === "sparkPlugs").miles], [6000, 60000]);
  // a reference capacity is never an amount
  const sub = file("subaru");
  const S = sub.strings;
  for (const models of Object.values(sub.years)) for (const e of Object.values(models)) for (const r of e.f) if (/reference/i.test(S[r[7]])) assert.equal(r[3], null);
  // a model filed as a bare number under its make
  const m3 = see("mazda", { year: 2019, make: "Mazda", model: "3", engine: "2.5L 4-cyl" });
  assert.deepEqual([m3.listing, oemOilSpec(m3).qt], ["Mazda3", 4.8]);
  // a turbo and a non-turbo of the same size disagree, so nothing is filled in
  assert.equal(oemOilSpec(see("mazda", { year: 2021, make: "Mazda", model: "CX-5", engine: "2.5L 4-cyl" })), null);
  // GM's later makes: the engine in the applicability note picks the row
  assert.equal(oemOilSpec(see("cadillac", { year: 2021, make: "Cadillac", model: "CT5", engine: "2.0L 4-cyl" })).qt, 5.3);
  // a severe-only interval is special use, never the everyday one
  const h3 = oemSchedule(see("hummer", { year: 2007, make: "Hummer", model: "H3", engine: "3.7L 5-cyl" })).services.find((x) => x.forId === "trans");
  assert.deepEqual([h3.miles, h3.severeMiles], [100000, 50000]);
});

test("makes whose sheets have no model column, prose values, or only a draft", () => {
  // Volkswagen: the models are found in the "applies to" note
  const atlas = see("volkswagen", { year: 2024, make: "Volkswagen", model: "Atlas", engine: "2.0L 4-cyl" });
  assert.deepEqual([oemOilSpec(atlas).grade, oemOilSpec(atlas).qt], ["0W-20", 6]);
  assert.equal(oemSchedule(atlas).services.find((x) => x.forId === "sparkPlugs").miles, 80000);
  // an amount the research calls "not a service default" is shown, never used
  assert.equal(oemOilSpec(see("volkswagen", { year: 2019, make: "Volkswagen", model: "Jetta", engine: "1.4L 4-cyl" })), null);
  // a row for combustion cars doesn't reach the electric one
  const id4 = see("volkswagen", { year: 2023, make: "Volkswagen", model: "ID.4" });
  assert.equal(id4.services.some((r) => r.id === "oil" || r.id === "sparkPlugs"), false);
  assert.deepEqual(oemEngineOptions(file("volkswagen"), 2023, "ID.4").map((o) => o.fuel), ["ev"]);
  assert.deepEqual(oemEngineOptions(file("volkswagen"), 2024, "Atlas"), []); // the note gives no engine size: it is typed in

  // prose values: the oil amount is read only from a with-filter row that gives one figure in quarts
  const rdx = see("acura", { year: 2026, make: "Acura", model: "RDX", engine: "2.0L 4-cyl" });
  assert.deepEqual([oemOilSpec(rdx).grade, oemOilSpec(rdx).qt], ["0W-20", 5]);
  assert.deepEqual([oemOilSpec(see("audi", { year: 2019, make: "Audi", model: "Q5", engine: "2.0L 4-cyl" })).grade, oemOilSpec(see("audi", { year: 2019, make: "Audi", model: "Q5", engine: "2.0L 4-cyl" })).qt], ["0W-20", 5.5]);
  assert.equal(oemSchedule(see("jaguar", { year: 2018, make: "Jaguar", model: "XF", engine: "2.0L 4-cyl" })).services.find((x) => x.forId === "oil").miles, 16000);

  // reference-only and draft research is on the card and nowhere else
  assert.equal(oemOilSpec(see("genesis", { year: 2024, make: "Genesis", model: "GV70", engine: "2.5L 4-cyl" })), null);
  const camry = see("toyota", { year: 2026, make: "Toyota", model: "Camry", engine: "2.5L 4-cyl Hybrid" });
  assert.ok(camry.fluids.length > 0 && camry.fluids.every((r) => !r.verified || r.na));
  assert.equal(oemOilSpec(camry), null);
  assert.deepEqual(oemSchedule(camry).services, []);
  // ...and the draft doesn't displace the verified 2026 rows the research already had
  const rav = see("toyota", { year: 2026, make: "Toyota", model: "RAV4", engine: "2.5L 4-cyl Hybrid" });
  assert.deepEqual([oemOilSpec(rav).grade, oemOilSpec(rav).qt], ["0W-8", 4.5]);

  // a longer name that is its own car isn't filed under the shorter one
  assert.equal(see("land-rover", { year: 2022, make: "Land Rover", model: "Range Rover Sport", engine: "3.0L 6-cyl" }), null);
  assert.equal(see("land-rover", { year: 2022, make: "Land Rover", model: "Range Rover", engine: "3.0L 6-cyl" }).listing, "Range Rover");
});
