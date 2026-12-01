/* Factory fluid specs and service intervals, from the shop's own research in
   owner's manuals and the manufacturer's maintenance guides. The data files
   live in src/data/oem (built by tools/oemdata/build.py from the research
   workbook) and are loaded on demand, per make.

   The research is careful about what each number means, and so is this:

   - A row applies to a "configuration" written in words ("2.5L 2AR-FE gas
     FWD 6AT", "AWD only", "with factory Tow Package"). parseScope reads what
     it can from those words; applies() compares it with what is known about
     the car and answers yes, maybe or no.
   - A value is used automatically (to prefill the oil change, or as the
     manufacturer interval on the service review) only when it is
     unambiguous for this car: every row that could apply agrees, and the
     rows cover whatever about the car is still unknown. Otherwise it is
     shown, with its condition, and a person decides.
   - A capacity is only an oil-change quantity when the manual gives it as
     one (engine oil, filter changed). System and reference capacities are
     displayed with the manual's own wording and never prefilled.
   - An inspection is never turned into a replacement, and a schedule for
     special use (towing, dust, short trips) is kept apart from normal use.
   - Rows marked unverified are shown as such and never used automatically.

   Pure: no React, no storage. */

const LOADERS = {
  bmw: () => import("../data/oem/bmw.json"),
  chevrolet: () => import("../data/oem/chevrolet.json"),
  chrysler: () => import("../data/oem/chrysler.json"),
  dodge: () => import("../data/oem/dodge.json"),
  ford: () => import("../data/oem/ford.json"),
  gmc: () => import("../data/oem/gmc.json"),
  honda: () => import("../data/oem/honda.json"),
  hyundai: () => import("../data/oem/hyundai.json"),
  infiniti: () => import("../data/oem/infiniti.json"),
  jeep: () => import("../data/oem/jeep.json"),
  kia: () => import("../data/oem/kia.json"),
  lexus: () => import("../data/oem/lexus.json"),
  mercedesbenz: () => import("../data/oem/mercedes-benz.json"),
  nissan: () => import("../data/oem/nissan.json"),
  ram: () => import("../data/oem/ram.json"),
  toyota: () => import("../data/oem/toyota.json"),
  buick: () => import("../data/oem/buick.json"),
  cadillac: () => import("../data/oem/cadillac.json"),
  hummer: () => import("../data/oem/hummer.json"),
  lincoln: () => import("../data/oem/lincoln.json"),
  mazda: () => import("../data/oem/mazda.json"),
  mercury: () => import("../data/oem/mercury.json"),
  mini: () => import("../data/oem/mini.json"),
  oldsmobile: () => import("../data/oem/oldsmobile.json"),
  pontiac: () => import("../data/oem/pontiac.json"),
  porsche: () => import("../data/oem/porsche.json"),
  saturn: () => import("../data/oem/saturn.json"),
  scion: () => import("../data/oem/scion.json"),
  subaru: () => import("../data/oem/subaru.json"),
  volvo: () => import("../data/oem/volvo.json"),
  acura: () => import("../data/oem/acura.json"),
  audi: () => import("../data/oem/audi.json"),
  genesis: () => import("../data/oem/genesis.json"),
  jaguar: () => import("../data/oem/jaguar.json"),
  landrover: () => import("../data/oem/land-rover.json"),
  lucid: () => import("../data/oem/lucid.json"),
  mitsubishi: () => import("../data/oem/mitsubishi.json"),
  polestar: () => import("../data/oem/polestar.json"),
  rivian: () => import("../data/oem/rivian.json"),
  saab: () => import("../data/oem/saab.json"),
  suzuki: () => import("../data/oem/suzuki.json"),
  tesla: () => import("../data/oem/tesla.json"),
  volkswagen: () => import("../data/oem/volkswagen.json"),
};
const cache = {};
const alnum = (s) => String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9]/g, "");
/* the names a shop's records use for a make */
const MAKE_ALIAS = { mercedes: "mercedesbenz", mb: "mercedesbenz", chevy: "chevrolet", gmctrucks: "gmc", nissandatsun: "nissan", jeepeagle: "jeep", vw: "volkswagen", rangerover: "landrover" };
const key = alnum;
const makeKey = (make) => MAKE_ALIAS[alnum(make)] || alnum(make);
export const hasOemData = (make) => !!LOADERS[makeKey(make)];
/* The makes with research, and the model years each covers, known without
   loading a file: a researched make is offered when adding a car of those
   years whatever else the make list has. Keep in step with the files. */
const ALL_YEARS = { from: 2000, to: 2026 };
const COVERAGE = {
  bmw: { name: "BMW", ...ALL_YEARS },
  chevrolet: { name: "Chevrolet", ...ALL_YEARS },
  chrysler: { name: "Chrysler", ...ALL_YEARS },
  dodge: { name: "Dodge", ...ALL_YEARS },
  ford: { name: "Ford", ...ALL_YEARS },
  gmc: { name: "GMC", ...ALL_YEARS },
  honda: { name: "Honda", ...ALL_YEARS },
  hyundai: { name: "Hyundai", ...ALL_YEARS },
  infiniti: { name: "Infiniti", ...ALL_YEARS },
  jeep: { name: "Jeep", ...ALL_YEARS },
  kia: { name: "Kia", ...ALL_YEARS },
  lexus: { name: "Lexus", ...ALL_YEARS },
  mercedesbenz: { name: "Mercedes-Benz", ...ALL_YEARS },
  nissan: { name: "Nissan", ...ALL_YEARS },
  ram: { name: "Ram", from: 2010, to: 2026 },
  toyota: { name: "Toyota", ...ALL_YEARS },
  /* `partial`: the research has some of this make's models and years, not
     the whole lineup, so it adds to the model list instead of replacing it */
  buick: { name: "Buick", from: 2005, to: 2026, partial: true },
  cadillac: { name: "Cadillac", from: 2002, to: 2026, partial: true },
  hummer: { name: "Hummer", from: 2003, to: 2010, partial: true },
  lincoln: { name: "Lincoln", from: 2006, to: 2026, partial: true },
  mazda: { name: "Mazda", from: 2000, to: 2026, partial: true },
  mercury: { name: "Mercury", from: 2004, to: 2011, partial: true },
  mini: { name: "MINI", from: 2002, to: 2026, partial: true },
  oldsmobile: { name: "Oldsmobile", from: 2002, to: 2004, partial: true },
  pontiac: { name: "Pontiac", from: 2002, to: 2010, partial: true },
  porsche: { name: "Porsche", from: 2000, to: 2026, partial: true },
  saturn: { name: "Saturn", from: 2004, to: 2010, partial: true },
  scion: { name: "Scion", from: 2004, to: 2016, partial: true },
  subaru: { name: "Subaru", ...ALL_YEARS, partial: true },
  volvo: { name: "Volvo", from: 2000, to: 2026, partial: true },
  acura: { name: "Acura", from: 2000, to: 2026, partial: true },
  audi: { name: "Audi", from: 2013, to: 2026, partial: true },
  genesis: { name: "Genesis", from: 2020, to: 2026, partial: true },
  jaguar: { name: "Jaguar", from: 2011, to: 2024, partial: true },
  landrover: { name: "Land Rover", from: 2000, to: 2023, partial: true },
  lucid: { name: "Lucid", from: 2022, to: 2026, partial: true },
  mitsubishi: { name: "Mitsubishi", from: 2004, to: 2026, partial: true },
  polestar: { name: "Polestar", from: 2020, to: 2026, partial: true },
  rivian: { name: "Rivian", from: 2022, to: 2026, partial: true },
  saab: { name: "Saab", from: 2000, to: 2011, partial: true },
  suzuki: { name: "Suzuki", from: 2007, to: 2013, partial: true },
  tesla: { name: "Tesla", from: 2008, to: 2026, partial: true },
  volkswagen: { name: "Volkswagen", from: 2001, to: 2026, partial: true },
};
/* Does the research cover only part of this make's lineup? */
export const oemIsPartial = (make) => !!(COVERAGE[makeKey(make)] || {}).partial;
export const oemMakesFor = (year) => {
  const y = Number(year);
  return Object.values(COVERAGE).filter((c) => !c.partial && (!y || (y >= c.from && y <= c.to))).map((c) => c.name);
};
export async function loadOemData(make) {
  const k = makeKey(make);
  if (!LOADERS[k]) return null;
  if (!cache[k]) cache[k] = (await LOADERS[k]()).default;
  return cache[k];
}

/* ---------- reading a configuration ---------- */
const ENGINE_CODE = /\b([A-Z0-9]{2,5}-[A-Z]{2,4}|B[45][68]B\d{2}O\d|FA2[04])\b/g;
const QUALIFIER = /tow|package|production|lock|pzev|except|only [A-Z]{3}\d|reservoir|oil cooler|radiator|cab\b|edition|generation|lsd|verify|vin|rear a\/c|prerunner|without|\bwith\b|california|type [ab]\b|schedule|synthetic/i;

/* Most makes' research writes a configuration in parts: version · engine ·
   transmission · drive ("Coupe · 2.0 L I4 · CVT · FWD", "328i Sedan | F30 ·
   2.0L N20 turbo I4 · 8AT · RWD"). Each part is read on its own, so a "4WD"
   in a version name or an "only" in a remark is never taken for the row's
   drive. The version is kept as written: it is for a person to read, and it
   narrows a row only for a car filed under a model designation that the
   version names (a "328i", a "C300"). With no hybrid, diesel or electric
   word, an engine written this way is a gas engine. */
function structuredScope(t, segs) {
  const n = segs.length;
  const [engine, tr, dr] = [segs[n - 3], segs[n - 2], segs[n - 1]];
  const variant = segs.slice(0, n - 3).join(" · ");
  const disp = new Set((engine.match(/\d\.\d(?=\s?L\b)/g) || []).map(String));
  const drive = new Set();
  if (!/confirm|verif|unknown/i.test(dr)) {
    if (/\b(FWD|RWD|2WD|4x2)\b|2-wheel/i.test(dr)) drive.add("2wd");
    if (/\b(AWD|4WD|4x4)\b/i.test(dr)) drive.add("awd");
  }
  const trans = new Set();
  if (/manual|\b\dMT\b/i.test(tr)) trans.add("manual");
  if (/auto|CVT|IVT|\b\d{1,2}AT\b|tronic|dual-clutch|DCT|DSG|PDK|reduction|electric|SPEEDSHIFT|Allison/i.test(tr)) trans.add("auto");
  const et = `${variant} ${engine}`;
  /* a row for a gas engine or a diesel ("2.0T BPY or 1.9TDI BRM"), or one that only says what it is not ("not PHEV"), is tied to neither fuel */
  const mixed = (disp.size > 1 && DIESEL.test(et) && /\bor\b/i.test(et)) || /\bgas(oline)?\s*(\/|,|and|or|&)\s*hybrid|hybrid\s*(\/|,|and|or|&)\s*gas/i.test(et);
  const says = et.replace(/\b(not|no|non-?|excl\w*|except)\s+(a\s+)?(P?HEV|hybrid|plug-?in)[^;,)]*/gi, " ");
  const fuel = mixed ? "" : /hybrid|\bP?HEV\b|plug-?in|\b4xe\b|energi\b/i.test(says) ? "hybrid" : /\bBEV\b|electric motor|battery.electric|fuel cell|\bFCEV\b/i.test(engine) ? "ev" : DIESEL.test(et) ? "diesel" : "gas";
  return { text: t, structured: true, variant, variantKey: alnum(variant), engineText: engine, disp, codes: new Set(), drive, alts: null, trans, fuel, only: false, onlyIsDrive: false, qualified: false };
}
const DIESEL = /diesel|duramax|power ?stroke|cummins|\bTDI\b|bluetec/i;

/* What a configuration says, as sets: an empty set means "doesn't say". */
const scopeMemo = new Map();
export function parseScope(text) {
  const t = String(text || "");
  if (!scopeMemo.has(t)) scopeMemo.set(t, readScope(t));
  return scopeMemo.get(t);
}
function readScope(t) {
  const segs = t.split(/\s+·\s+/);
  if (segs.length >= 4) return structuredScope(t, segs);
  const disp = new Set((t.match(/\d\.\d(?=\s?L\b)/g) || []).map(String));
  const codes = new Set((t.match(ENGINE_CODE) || []).filter((c) => /\d/.test(c)));
  const driveOf = (x) => {
    const d = new Set();
    if (/\b(FWD|RWD|2WD|4x2)\b/i.test(x)) d.add("2wd");
    if (/\b(AWD|4WD|4x4)\b/i.test(x) || /AWD-[ie]\b|e-AWD/i.test(x)) d.add("awd");
    return d;
  };
  /* "2WD/4WD; 4WD only" names both drives and then narrows to one: the
     "only" is what the row is for */
  const onlyAwd = /\b(AWD|4WD|4x4)\s+only\b/i.test(t);
  const only2wd = /\b(FWD|RWD|2WD|4x2)\s+only\b/i.test(t);
  let drive = onlyAwd !== only2wd ? new Set([onlyAwd ? "awd" : "2wd"]) : driveOf(t);
  /* "4.0L RWD or 4.6L": a drive word inside one of several engines belongs
     to that engine, not to the row. Kept per engine (`alts`) and read
     against the car's own engine. */
  let alts = null;
  const cut = t.search(/[;,]/);
  const head = cut < 0 ? t : t.slice(0, cut);
  const parts = head.split(/\s+or\s+/i);
  if (onlyAwd === only2wd && parts.length > 1 && parts.every((x) => /\d\.\d\s?L\b/.test(x))) {
    const dv = parts.map(driveOf);
    const key = (d) => [...d].sort().join("+");
    if (dv.some((d) => key(d) !== key(dv[0]))) {
      alts = parts.map((x, i) => ({ disp: new Set((x.match(/\d\.\d(?=\s?L\b)/g) || []).map(String)), drive: dv[i] }));
      drive = cut < 0 ? new Set() : driveOf(t.slice(cut));
    }
  }
  const trans = new Set();
  if (/\b(\d{1,2}AT|automatic|e?CVT|ECT)\b/i.test(t)) trans.add("auto");
  if (/\b(\d{1,2}MT|manual)\b/i.test(t)) trans.add("manual");
  const fuel = /hybrid|\bP?HEV\b|plug-?in|prime|e-AWD|eCVT|i-FORCE MAX|-FX[ES]\b/i.test(t) ? "hybrid" : /battery-electric|\bBEV\b|fuel cell|\bFCEV\b/i.test(t) ? "ev" : /\bgas(oline)?\b/i.test(t) ? "gas" : "";
  /* "AWD only", "if equipped": for some cars of this model and not others,
     even when the rest of the research never names the other kind */
  const only = /\bonly\b|if equipped|equipped with/i.test(t);
  /* an "only" that is just about the drive is answered once the drive is known */
  const onlyIsDrive = (onlyAwd || only2wd) && !/if equipped|equipped with/i.test(t) && !/\bonly\b/i.test(t.replace(/\b(AWD|4WD|4x4|FWD|RWD|2WD|4x2)\s+only\b/gi, ""));
  return { text: t, disp, codes, drive, alts, trans, fuel, only, onlyIsDrive, qualified: QUALIFIER.test(t) };
}

/* ---------- what is known about the car ----------
   `pick` is what a person chose for this car, on the ticket or when adding
   it, saved on the vehicle as `oem`: { listing, engine, code, fuel, drive,
   trans } (engine is the displacement, code the engine code when there is
   one, fuel "gas" or "hybrid"). */
export function carTraits(vehicle, pick) {
  const v = vehicle || {};
  const p = pick || v.oem || {};
  const detail = [v.ls && v.ls.aces, v.motor && v.motor.engine].filter(Boolean).join(" ");
  const text = [v.model, v.submodel, v.engine, detail].filter(Boolean).join(" ");
  const disp = String(p.engine || (String(v.engine || "").match(/\d\.\d(?=\s?L\b)/) || [])[0] || (detail.match(/\d\.\d(?=\s?L\b)/) || [])[0] || "");
  const codes = new Set([...(detail.match(ENGINE_CODE) || []), ...(String(v.engine || "").match(ENGINE_CODE) || []), ...(p.code ? [String(p.code)] : [])].filter((c) => /\d/.test(c)));
  /* a hybrid says so somewhere; a detailed engine description that doesn't
     is a gas engine; with nothing detailed, it isn't known */
  const hybridHint = /hybrid|prime\b|plug-?in|-FX[ES]\b|\bP?HEV\b|\bFHEV\b/i.test(text);
  const hybrid = p.fuel === "hybrid" ? true : p.fuel === "gas" || p.fuel === "diesel" ? false : hybridHint ? true : detail ? false : null;
  /* a diesel says so too */
  const diesel = p.fuel === "diesel" ? true : p.fuel === "gas" || p.fuel === "hybrid" ? false : DIESEL.test(text) || /\bDSL\b/i.test(text) ? true : detail ? false : null;
  const drive = p.drive || (/\b(AWD|4WD|4x4)\b/i.test(text) ? "awd" : /\b(FWD|RWD|2WD)\b/i.test(text) ? "2wd" : "");
  const trans = p.trans || "";
  /* `desig`: the model designation a car is filed under when that is how
     the research tells its rows apart ("328i"); set where the listing is found */
  return { disp, codes, hybrid, diesel, drive, trans, desig: p.variant ? alnum(p.variant) : "" };
}

/* Does a row with this scope apply to the car? { fit: "yes"|"maybe"|"no",
   open: the things about the car that would have to be known to say }. */
export function applies(scope, traits) {
  const open = [];
  if (scope.disp.size) {
    if (traits.disp) {
      if (!scope.disp.has(traits.disp)) return { fit: "no", open };
    } else open.push("engine");
  }
  if (scope.codes.size && traits.codes.size && ![...scope.codes].some((c) => traits.codes.has(c))) return { fit: "no", open };
  if (scope.structured) {
    if (traits.desig && scope.variantKey && !scope.variantKey.includes(traits.desig)) return { fit: "no", open };
    if (traits.trim && scope.variantKey && scope.variantKey !== traits.trim && !/^all/.test(scope.variantKey)) return { fit: "no", open };
    if (scope.fuel === "ev" && traits.disp) return { fit: "no", open }; // a car with an engine isn't the electric one
    if (traits.diesel === true && scope.fuel && scope.fuel !== "diesel") return { fit: "no", open };
  }
  if (scope.fuel === "diesel" && traits.diesel === false) return { fit: "no", open };
  if (scope.fuel === "hybrid" || scope.fuel === "gas") {
    if (traits.hybrid === null) open.push("fuel");
    else if ((scope.fuel === "hybrid") !== traits.hybrid) return { fit: "no", open };
  }
  /* the row's drive, or the drive given beside this car's own engine */
  let drv = scope.drive;
  if (scope.alts && !drv.size) {
    const mine = traits.disp ? scope.alts.filter((a) => a.disp.has(traits.disp)) : scope.alts;
    drv = mine.some((a) => !a.drive.size) ? drv : new Set(mine.flatMap((a) => [...a.drive]));
  }
  if (drv.size === 1) {
    if (traits.drive) {
      if (!drv.has(traits.drive)) return { fit: "no", open };
    } else open.push("drive");
  }
  if (scope.trans.size === 1) {
    if (traits.trans) {
      if (!scope.trans.has(traits.trans)) return { fit: "no", open };
    } else open.push("trans");
  }
  /* `hard`: nothing but knowing the car settles it */
  return { fit: open.length || scope.qualified ? "maybe" : "yes", open, hard: scope.only && (scope.onlyIsDrive ? open.includes("drive") : open.length > 0) };
}

/* ---------- which listing is this car ----------
   The research lists a hybrid apart from its gas sibling ("Camry",
   "Camry Hybrid"), and a shop often files both under the same model. */
export function oemListings(data, vehicle) {
  const year = data && data.years && data.years[String(vehicle && vehicle.year)];
  const want = key(vehicle && vehicle.model);
  if (!year || !want) return [];
  const names = Object.keys(year);
  const exact = names.filter((n) => key(n) === want);
  const wider = names.filter((n) => key(n) !== want && (key(n).startsWith(want) || want.startsWith(key(n))));
  /* "Sienna Van" is a Sienna; but a plain "Prius" is not a "Prius c", and a
     "Range Rover Sport", "Outlander Sport", "Golf R" or "Atlas Cross Sport"
     is its own car, not a version of the shorter name */
  const OWN_CAR = /^(sport|cross|evoque|velar|alltrack|sportwagen|g4|phev|evolution|sportback|spyder|recharge|etron|allroad)|^(r|l|xl|max|gt|gti|gli|x|cc)$/;
  const longer = wider.filter((n) => want.startsWith(key(n)) && !OWN_CAR.test(want.slice(key(n).length))).sort((a, b) => b.length - a.length);
  const variants = wider.filter((n) => key(n).startsWith(want)).sort();
  const byName = exact.length ? [...exact, ...variants] : longer.length ? [longer[0]] : variants;
  if (byName.length) return byName;
  /* a model filed as a bare number under its make ("Mazda", "3") is the
     listing that spells it out ("Mazda3") */
  const spelled = names.filter((n) => key(n) === key(data.make) + want);
  if (spelled.length) return spelled;
  if (!designationOf(vehicle)) return byName;
  /* filed under a model designation ("328i", "C300") where the research
     lists the model line ("3 Series", "C-Class") and names the designation
     in each configuration */
  const S = data.strings;
  return names
    .filter((n) => [...year[n].f, ...year[n].s].some((r) => {
      const sc = parseScope(S[r[0]]);
      return sc.structured && sc.variantKey.includes(want);
    }))
    .sort((a, b) => a.length - b.length || a.localeCompare(b));
}
/* A model that is a designation rather than a name: letters and digits
   together ("328i", "GLC300"), and no listing by that name. */
function designationOf(vehicle) {
  const want = key(vehicle && vehicle.model);
  return /[a-z]/.test(want) && /\d{2}/.test(want) ? want : "";
}
const isHybridName = (n) => /hybrid|prime|plug-?in|i-FORCE MAX/i.test(n);

/* The listing to show, and whether that choice is settled. A car filed
   under the plain model is that listing, unless it's a hybrid and the
   research has "<model> Hybrid", or its trim names another listing
   ("Prius" with trim "Prime"). When it can't be told whether the car is the
   hybrid, the choice is left open for a person. */
export function pickListing(data, vehicle, pick) {
  const names = oemListings(data, vehicle);
  const p = pick || (vehicle && vehicle.oem) || {};
  if (!names.length) return { names, listing: "", sure: false };
  const want = key(vehicle.model);
  /* found by its designation, not by a listing's name */
  const desig = names.some((n) => key(n) === want || key(n).startsWith(want) || want.startsWith(key(n))) ? "" : designationOf(vehicle);
  if (p.listing && names.includes(p.listing)) return { names, listing: p.listing, sure: true, desig };
  if (names.length === 1) return { names, listing: names[0], sure: true, desig };
  const t = { ...carTraits(vehicle, p), desig: desig || (p.variant ? key(p.variant) : "") };
  const exact = names.find((n) => key(n) === want) || "";
  const hybridSibling = names.find((n) => key(n) === `${want}hybrid`) || "";
  /* a trim that names a listing: "Prime", "Hatchback", "Plug-in" */
  const trim = key([vehicle.submodel, vehicle.engine].filter(Boolean).join(" "));
  const byTrim = names.filter((n) => n !== exact && n !== hybridSibling && trim && trim.includes(key(n).slice(want.length)) && key(n).slice(want.length).length > 2);
  if (byTrim.length === 1) return { names, listing: byTrim[0], sure: true };
  const S = data.strings;
  const year = data.years[String(vehicle.year)];
  const hasRows = (n) => [...year[n].f, ...year[n].s].some((r) => applies(parseScope(S[r[0]]), t).fit !== "no");
  if (hybridSibling) {
    if (t.hybrid === true) return { names, listing: hybridSibling, sure: true };
    if (t.hybrid === false && exact) return { names, listing: exact, sure: true };
    /* not known to be the hybrid or not, but only one of the two comes
       with this car's engine size */
    const both = [exact, hybridSibling].filter(Boolean);
    const sized = t.disp ? both.filter(hasRows) : both;
    if (sized.length === 1) return { names, listing: sized[0], sure: true };
    return { names, listing: exact || hybridSibling, sure: false };
  }
  if (exact) return { names, listing: exact, sure: true };
  /* several listings could be this car ("1500 DS" or "1500 EcoDiesel DS",
     "3 Series" or "3 Series Gran Turismo"): the one with rows for its
     engine; or the plain one of a family, unless the trim names another */
  const fits = t.disp || t.desig || t.diesel != null ? names.filter(hasRows) : names;
  if (fits.length === 1) return { names, listing: fits[0], sure: true, desig };
  const pool = fits.length ? fits : names;
  const plain = pool.find((n) => pool.every((o) => key(o).startsWith(key(n))));
  if (plain) {
    const named = pool.filter((n) => n !== plain && key(n).slice(key(plain).length).length > 2 && trim.includes(key(n).slice(key(plain).length)));
    if (named.length === 1) return { names, listing: named[0], sure: true, desig };
    if (desig) return { names, listing: plain, sure: true, desig };
  }
  return { names, listing: pool[0], sure: false, desig };
}

/* ---------- what each row is about ---------- */
const VERIFIED = /^(oem documented|toyota source|oem manual mirror|oem guide mirror|toyota-authored mirror)$/i;
const NOT_APPLICABLE = /^(not applicable|n\/a|no separate service listed)$/i;
/* The research says a car has no such fluid in a few ways: in the status,
   in the spec ("Not applicable; electric power steering"), or in the volume
   note ("No hydraulic reservoir"). "Capacity not published" is not one of
   them: that fluid exists, the manual just doesn't give an amount. */
const NO_SUCH_FLUID = /^(not applicable|n\/a\b|no hydraulic|no separate)/i;

/* The desk's service a fluid or interval row belongs to: the ids of the
   standard service list (serviceReview.js), or a name of its own. */
export function serviceIdOf(name) {
  const n = String(name || "").toLowerCase();
  if (/engine oil/.test(n)) return "oil";
  if (/spark plug/.test(n)) return "sparkPlugs";
  if (/brake fluid/.test(n)) return "brakeFluid";
  if (/power steering/.test(n)) return "psFluid";
  if (/cabin air|cabin filter|pollen filter/.test(n)) return "cabinAir";
  if (/air (cleaner|filter)/.test(n)) return "engineAir";
  if (/tire rotation|rotate (&|and) inspect tires|rotate tires/.test(n)) return "tireRotate";
  if (/clutch/.test(n)) return "clutch";
  if (/coolant/.test(n)) return /inverter|intercooler|power.?control|battery|fuel cell|traction|stack/.test(n) ? "otherCoolant" : "coolant";
  if (/transfer/.test(n)) return "transfer";
  /* an axle lock, a coupling or a torque-vectoring unit has its own fluid: not the differential service */
  if (/\block\b|torque.?(vectoring|splitter)|sport rear axle|bevel box|coupling/.test(n)) return "other";
  /* front and rear differentials are separate services with their own
     fluid and interval; a row that names both, or neither, stays general */
  if (/differential|rear electric drive|rear drive unit|\baxle\b|final drive/.test(n)) {
    const front = /front/.test(n);
    const rear = /rear/.test(n);
    return front === rear ? "diff" : front ? "diffFront" : "diffRear";
  }
  if (/transmission|transaxle|cvt/.test(n)) return "trans";
  return "other";
}
/* Where a fluid sits on the card, top to bottom. */
const FLUID_ORDER = ["oil", "trans", "diff", "diffFront", "diffRear", "transfer", "coolant", "otherCoolant", "brakeFluid", "psFluid", "clutch", "other"];

/* Is a schedule row for everyday driving or for special use? Toyota's
   charts say; the research carries that in the notes. */
const SPECIAL_USE = /tow|car-top|roof.?carrier|heavy.?load|loading|dust|dirt|off-road|special (operating|condition)|severe|short trips|repeated trips|taxi|police|idling|low.?speed|e85|ethanol|delivery|schedule b|not used at (the )?(previous|last)|was not used/i;
export function useOf(notes) {
  const n = String(notes || "").trim();
  if (/^(explicit |scheduled )?normal\b/i.test(n)) return "normal";
  if (SPECIAL_USE.test(n)) return "special";
  return "normal"; // an unqualified chart entry is the everyday schedule
}

const REPLACE = /^(replace( per (schedule|code))?|rotate)$/i;

/* One plain interval out of the manual's own words: { miles, months, verb }
   or null. "Every 100,000 mi", "Replace every 30,000 miles or 36 months",
   "60,000 mi or 5 years, whichever comes first". Anything with more to it
   (a first interval and a different one after, two schedules, a monitor, a
   number that isn't miles or time) is left as words for a person to read.
   A severe-service note leads with its interval and goes on to say when it
   applies ("Replace every 25,000 mi for mountain driving"); `severe` reads
   that lead and nothing looser. */
export function parseInterval(text, severe = false) {
  const t = String(text || "").toLowerCase().replace(/(\d),(\d{3})/g, "$1$2").replace(/,?\s*whichever (comes |occurs |is )?first/g, "").trim().replace(/\.$/, "");
  if (!t) return null;
  const miles = [...t.matchAll(/(\d{4,6})\s*(?:mi\b|miles\b)/g)].map((m) => Number(m[1]));
  const time = [...t.matchAll(/(\d{1,3})\s*(months?\b|mo\b|years?\b|yrs?\b)/g)].map((m) => Number(m[1]) * (/^y/.test(m[2]) ? 12 : 1));
  const numbers = t.match(/\d+(\.\d+)?/g) || [];
  if (numbers.length !== miles.length + time.length) return null; // some other number: km, hours, a second schedule
  if (miles.length > 1 || time.length > 1 || miles.length + time.length === 0) return null;
  if (/\b(first|initial|then|thereafter|after|subsequent|sooner|earlier|at least|no less|up to|maximum)\b/.test(t)) return null;
  const verb = /^(replace|change|drain|exchange|renew)/.test(t) ? "replace" : /^(inspect|check)/.test(t) ? "inspect" : "";
  if (severe) {
    if (!/^((replace|change|drain|exchange|renew)[a-z /]*?\s)?(every\s|at\s)?\d/.test(t)) return null;
  } else {
    const rest = t
      .replace(/\d+\s*(mi\b|miles\b|months?\b|mo\b|years?\b|yrs?\b)/g, "")
      .replace(/\b(replace|change|drain and refill|drain ?\/ ?fill|drain|exchange|renew|inspect|check|every|at|or|and|whichever (comes|occurs) first|the)\b/g, "")
      .replace(/[\s,;:/().-]+/g, "");
    if (rest) return null;
  }
  return { miles: miles[0] || 0, months: time[0] || 0, verb };
}

const usage = useOf; // (not a React hook, whatever its name suggests to the linter)

/* ---------- one car's view of the data ---------- */
export function oemView(data, vehicle, pick) {
  if (!data || !vehicle) return null;
  const L = pickListing(data, vehicle, pick);
  if (!L.listing) return null;
  const S = data.strings;
  const entry = data.years[String(vehicle.year)][L.listing];
  const traits = carTraits(vehicle, pick);
  if (!traits.desig && L.desig) traits.desig = L.desig;
  /* a car whose trim is one of the versions the research lists for its
     model ("2.5i Limited") is that version, and no other */
  const trimKey = alnum(vehicle.submodel);
  if (trimKey && [...entry.f, ...entry.s].some((r) => parseScope(S[r[0]]).variantKey === trimKey)) traits.trim = trimKey;
  const scopeCache = new Map();
  const scopeOf = (i) => {
    if (!scopeCache.has(i)) scopeCache.set(i, parseScope(S[i]));
    return scopeCache.get(i);
  };
  const all = [...entry.f, ...entry.s].map((r) => scopeOf(r[0]));
  /* once the listing is settled, so is whether it's a hybrid: the listing
     is all one kind (a Prius, a 2021 Sienna), or it's named for it */
  if (L.sure && traits.hybrid === null) {
    const fuels = new Set(all.map((sc) => sc.fuel).filter((f) => f === "hybrid" || f === "gas"));
    traits.hybrid = isHybridName(L.listing) ? true : fuels.size === 1 ? fuels.has("hybrid") : null;
  }
  /* A listing whose rows only ever say "FWD" is a front-drive car, and one
     that only ever names an automatic has no manual: that much is known
     without asking. Never the other way for drive: rows marked "AWD only"
     exist precisely because some of these cars aren't. */
  const naming = (dim) => all.filter((sc) => sc[dim].size === 1);
  if (L.sure && !traits.drive) {
    /* only the rows that could be this car's: a four-cylinder sold front-
       drive only is front-drive even when the V6 beside it comes as AWD */
    const m = naming("drive").filter((sc) => applies(sc, traits).fit !== "no");
    if (m.length && m.every((sc) => sc.drive.has("2wd") && !sc.only)) traits.drive = "2wd";
  }
  if (L.sure && !traits.trans) {
    const m = naming("trans");
    const kinds = new Set(m.flatMap((sc) => [...sc.trans]));
    /* an "only" that is about the drive ("4WD only") says nothing about the transmission */
    if (m.length && kinds.size === 1 && !m.some((sc) => sc.only && !sc.onlyIsDrive)) traits.trans = [...kinds][0];
  }
  /* what the rows of this listing distinguish, for the choices on the card */
  const facet = (dim) => {
    const seen = new Set();
    for (const sc of all) if (sc[dim].size === 1 || dim === "disp") for (const x of sc[dim]) seen.add(x);
    return [...seen].sort();
  };
  const facets = { engines: facet("disp"), drives: facet("drive"), trans: facet("trans") };
  const tag = (r, scope) => ({ scope: scope.text, sc: scope, ...applies(scope, traits) });
  const fluids = entry.f
    .map((r) => {
      const scope = scopeOf(r[0]);
      const status = S[r[5]];
      return { ...tag(r, scope), component: S[r[1]], id: serviceIdOf(S[r[1]]), spec: S[r[2]], qt: r[3], basis: S[r[4]], status, page: S[r[6]], published: S[r[7]] || "", notes: S[r[8]] || "", verified: VERIFIED.test(status), na: NOT_APPLICABLE.test(status) || NO_SUCH_FLUID.test(S[r[2]]) || (r[3] == null && NO_SUCH_FLUID.test(S[r[4]])) };
    })
    .filter((r) => r.fit !== "no");
  const services = [];
  for (const r of entry.s) {
    const scope = scopeOf(r[0]);
    const t = tag(r, scope);
    if (t.fit === "no") continue;
    const status = S[r[8]];
    const action = S[r[2]];
    const [text, severe] = [S[r[11]] || "", S[r[12]] || ""];
    let [firstMiles, firstMonths, repeatMiles, repeatMonths] = [r[3], r[4], r[5], r[6]];
    /* an interval written out ("Every 100,000 mi", "30,000 mi / 36 months")
       instead of in the number columns: used as a number only when the
       words are nothing but one plain interval */
    if (!(firstMiles || firstMonths || repeatMiles || repeatMonths) && text) {
      const iv = parseInterval(text);
      if (iv) [firstMiles, firstMonths, repeatMiles, repeatMonths] = [iv.miles || null, iv.months || null, iv.miles || null, iv.months || null];
    }
    const row = { ...t, service: S[r[1]], id: serviceIdOf(S[r[1]]), action, firstMiles, firstMonths, repeatMiles, repeatMonths, notes: S[r[7]], use: scope.structured ? "normal" : usage(S[r[7]]), status, page: S[r[9]], code: S[r[10]] || "", text, severe, verified: VERIFIED.test(status), na: NOT_APPLICABLE.test(status) || NOT_APPLICABLE.test(action) };
    services.push(row);
    /* the same row's severe-service interval, as a special-use row of its
       own, the way the Toyota research lists one. Not shown twice on the
       card (`from`), but the schedule reads it like any other. */
    const sv = severe ? parseInterval(severe, true) : null;
    if (sv && !row.na && (sv.verb === "replace" || (sv.verb === "" && REPLACE.test(action)))) {
      services.push({ ...row, action: "Replace", firstMiles: sv.miles || null, firstMonths: sv.months || null, repeatMiles: sv.miles || null, repeatMonths: sv.months || null, notes: severe, use: "special", from: "severe" });
    }
  }
  fluids.sort((a, b) => FLUID_ORDER.indexOf(a.id) - FLUID_ORDER.indexOf(b.id));
  return { make: data.make, year: String(vehicle.year), listing: L.listing, listings: L.names, sure: L.sure, traits, facets, fluids, services };
}

/* ---------- using a value only when it is unambiguous ----------
   `rows` could all apply to the car. They settle a value when they agree on
   it. That is enough for something every car has (engine oil, coolant,
   brake fluid, spark plugs, a transmission): the words "FWD" or "CVT" on
   the only oil row for an engine describe the car, they don't put the oil
   in doubt. For something only some cars have (a differential, a transfer
   case, power steering fluid) the rows must also cover whatever about the
   car is still unknown: a FWD row and an AWD row with the same number, or
   a row that doesn't depend on it at all. "AWD only" never covers a car
   whose drive isn't known. */
const EVERY_CAR_HAS = new Set(["oil", "coolant", "brakeFluid", "sparkPlugs", "trans"]);
function settled(view, rows, valueOf) {
  if (!view.sure || !rows.length) return null;
  const vals = new Set(rows.map((r) => JSON.stringify(valueOf(r))));
  if (vals.size !== 1) return null;
  if (rows.some((r) => r.fit === "yes")) return valueOf(rows[0]);
  if (rows.some((r) => r.hard)) return null;
  if (rows.every((r) => EVERY_CAR_HAS.has(r.id)) && !rows.some((r) => r.open.includes("fuel") || r.open.includes("engine"))) return valueOf(rows[0]);
  /* every row is conditional: do they cover what is unknown? */
  const dims = { engine: ["disp", view.facets.engines], drive: ["drive", view.facets.drives], trans: ["trans", view.facets.trans] };
  for (const [name, [dim, all]] of Object.entries(dims)) {
    if (!rows.some((r) => r.open.includes(name))) continue;
    if (rows.some((r) => !r.open.includes(name) && !r.sc[dim].size)) continue;
    const got = new Set();
    for (const r of rows) for (const x of r.sc[dim]) got.add(x);
    if (!all.every((x) => got.has(x))) return null;
  }
  if (rows.some((r) => r.open.includes("fuel"))) return null;
  /* rows that differ only by a qualifier (production date, tow package)
     and still agree are fine; a lone qualified row is not */
  const unq = rows.filter((r) => !r.sc.qualified);
  if (!unq.length && rows.length < 2) return null;
  return valueOf(rows[0]);
}

/* Research written configuration by configuration gives every version of a
   model its own row for each fluid and service. Then a value can be used
   only when every configuration that could be this car has one: a turbo's
   amount must not stand in for the base engine whose row is still blank or
   unverified. `all` are the rows that could be this car's, `usable` the
   ones with an answer. (The Toyota research isn't laid out that way; its
   rows are weighed by `settled` alone.) */
function answersEvery(all, usable) {
  const have = new Set(usable.map((r) => r.scope));
  return all.every((r) => !r.sc.structured || have.has(r.scope));
}

/* The grade a spec calls for. One grade is that grade. Several are one
   answer only when the wording puts one first: the others are marked as the
   exception ("SAE 0W-20; SAE 5W-20 temporary if unavailable", "5W-30;
   0W-30 allowed below -20°F"), or one is called preferred. "5W-20 or
   5W-30" and a temperature chart are not one answer. */
export function gradeOf(spec) {
  const t = String(spec || "");
  const all = [...new Set(t.match(/\b\d{1,2}W-\d{1,2}\b/g) || [])];
  if (all.length <= 1) return all[0] || "";
  const pref = t.match(/(\d{1,2}W-\d{1,2})\s*\(?\s*(?:is\s+)?(?:preferred|recommended)/i) || t.match(/(?:preferred|recommended|prefers)\s*:?\s*(?:SAE\s+)?(\d{1,2}W-\d{1,2})(?!\s*(?:or|\/|,)\s*(?:SAE\s+)?\d{1,2}W-)/i);
  if (pref) return pref[1];
  const cut = t.search(/[;(]|\.\s/);
  if (cut > 0) {
    const [head, tail] = [t.slice(0, cut), t.slice(cut)];
    const first = [...new Set(head.match(/\b\d{1,2}W-\d{1,2}\b/g) || [])];
    if (first.length === 1 && /temporar|unavailable|not available|permitted|allowed|alternat|below|cold|only (if|where|when)|lower temperature|extreme/i.test(tail)) return first[0];
  }
  return "";
}
/* Is an engine oil amount the with-filter oil change quantity? The Toyota
   research says so in the component ("Engine oil, filter changed"); the
   others in the volume note ("Change including filter", "Drain and refill
   with filter"). "with": yes. "without": the no-filter amount. "unclear":
   the research itself doubts what the number is, so it is shown, not used. */
export function oilAmountKind(component, basis) {
  const c = String(component || "");
  const b = String(basis || "");
  if (/filter (unchanged|retained)/i.test(c) || /without (the |an? |oil )?filter|filter (not|un)changed/i.test(b)) return "without";
  if (/filter changed/i.test(c)) return /bulletin|alternative/i.test(c) ? "unclear" : "with";
  if (!/^engine oil$/i.test(c.trim())) return "unclear";
  if (/basis not|not (stated|printed|specify|specified)|does not specify|check service basis|verify exact service fill|not light-duty|conflict|misprint|recall|bulletin|dry fill|system capacity|not a (verified|measured)|reference only|nominal|not explicit|oem reference only/i.test(b) && !/not dry fill/i.test(b)) return "unclear";
  return "with";
}
const oilSpecOf = (spec) => (String(spec || "").match(/\b(ILSAC GF-\d[AB]?|API S[A-Z](?:\/RC)?|JASO GLV-\d|dexos\d?)\b/i) || [])[0] || "";

/* The oil change for this car: grade and the with-filter quantity, when the
   manual gives exactly one answer. { grade, qt, spec, basis, page } or null. */
export function oemOilSpec(view) {
  if (!view) return null;
  const oil = view.fluids.filter((r) => r.id === "oil" && !r.na);
  const rows = oil.filter((r) => oilAmountKind(r.component, r.basis) === "with" && r.verified && r.qt > 0 && gradeOf(r.spec));
  if (!answersEvery(oil.filter((r) => oilAmountKind(r.component, r.basis) !== "without"), rows)) return null;
  const v = settled(view, rows, (r) => [gradeOf(r.spec), r.qt]);
  if (!v) return null;
  const r = rows[0];
  return { grade: v[0], qt: v[1], spec: oilSpecOf(r.spec), basis: r.basis, page: r.page };
}

/* The schedule in the shape the service review already merges (the same
   fields a MOTOR schedule arrives in), one entry per desk service:
   { forId, name, serviceType, miles, months, repeatMiles, repeatMonths,
   severeMiles, severeMonths }. Only what is settled for this car, and only
   replacements: a row that says to inspect is not an interval to sell
   against, so it never reaches the service review. Also the services the
   manual says this car doesn't have. */
export function oemSchedule(view) {
  if (!view) return { services: [], notOnCar: [], axles: { front: false, rear: false }, source: "" };
  const out = [];
  const ids = [...new Set(view.services.map((r) => r.id))].filter((id) => id !== "other" && id !== "otherCoolant");
  const interval = (r) => [r.firstMiles || 0, r.firstMonths || 0, r.repeatMiles || 0, r.repeatMonths || 0];
  for (const id of ids) {
    const every = view.services.filter((r) => r.id === id && !r.na && !r.from);
    const mine = view.services.filter((r) => r.id === id && r.verified && !r.na);
    const timed = (r) => (r.firstMiles || r.firstMonths || r.repeatMiles || r.repeatMonths) > 0;
    const pick = (use) => {
      const rows = mine.filter((r) => REPLACE.test(r.action) && r.use === use && timed(r));
      return answersEvery(every, rows) ? settled(view, rows, interval) : null;
    };
    const normal = pick("normal");
    const special = pick("special");
    const name = (view.services.find((r) => r.id === id) || {}).service || id;
    if (normal || special) {
      const n = normal || [0, 0, 0, 0];
      const sp = special || [0, 0, 0, 0];
      out.push({ forId: id, name: `${name} Replace`, serviceType: "Replace", miles: n[0], months: n[1], repeatMiles: n[2], repeatMonths: n[3], severeMiles: sp[0], severeMonths: sp[1], severeRepeatMiles: sp[2], severeRepeatMonths: sp[3] });
    }
  }
  return { services: out, notOnCar: oemNotOnCar(view), axles: oemAxles(view), source: view.make };
}

/* Services the manual says this car has no fluid for (electric power
   steering, no differential to service). Only when every row that could
   apply says so, by the same test as any other value: it must not hinge on
   something still unknown about the car. */
export function oemNotOnCar(view) {
  if (!view || !view.sure) return [];
  const out = [];
  const DIFFS = ["diff", "diffFront", "diffRear"];
  for (const id of ["psFluid", ...DIFFS]) {
    /* "no differential to service" needs every differential row to say so;
       one axle is off when its own rows do */
    const mine = (r) => (id === "diff" ? DIFFS.includes(r.id) : r.id === id);
    const rows = [...view.fluids.filter(mine), ...view.services.filter(mine)];
    /* a row that says "none" is taken at its word whether or not its source
       is a mirror; a row that says there is one keeps the service on */
    if (rows.length && rows.every((r) => r.na) && settled(view, rows, () => "none")) out.push(id);
  }
  return out;
}

/* Which differentials the manual gives this car a fluid or a replacement
   for: { front, rear }, each false, true, or "maybe" when it hangs on a
   drive that isn't known yet (4WD only). Only verified rows that say
   something to service count: a fluid with a spec or amount, or a scheduled
   replacement. An inspection alone, or a row that only asks whether the
   axle applies, doesn't put a service on the review. */
export function oemAxles(view) {
  const none = { front: false, rear: false };
  if (!view || !view.sure) return none;
  const gone = new Set(oemNotOnCar(view));
  const has = (id) => {
    if (gone.has(id) || gone.has("diff")) return false;
    const rows = [
      ...view.fluids.filter((r) => r.id === id && r.verified && !r.na && (r.qt > 0 || String(r.spec || "").trim())),
      ...view.services.filter((r) => r.id === id && r.verified && !r.na && REPLACE.test(r.action)),
    ];
    if (!rows.length) return false;
    return rows.some((r) => !r.hard && !(r.open || []).includes("drive")) ? true : "maybe";
  };
  return { front: has("diffFront"), rear: has("diffRear") };
}

/* "4.6 qt" */
export const qtText = (q) => (q == null || q === "" ? "" : `${q} qt`);

/* ---------- the lists for adding a car ----------
   Model, then that model's engines and types, straight from the research.
   The research files a hybrid apart from its gas sibling ("Camry",
   "Camry Hybrid"); here it is one model whose engine list has both, the way
   a counter person thinks of it. */
const TYPE_SUFFIX = /\s+(Plug-in Hybrid|Hybrid|Prime|i-FORCE MAX|EV)$/i;
const baseModel = (listing) => String(listing || "").replace(TYPE_SUFFIX, "");
const researchedYear = (data, year) => (data && data.years && data.years[String(year)]) || null;

/* Does the research cover this make's cars of this year at all? */
export const oemCoversYear = (data, year) => !!researchedYear(data, year);

/* The models of a year, A to Z. */
export function oemModels(data, year) {
  const y = researchedYear(data, year);
  if (!y) return [];
  return [...new Set(Object.keys(y).map(baseModel))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/* Cylinders, from what the configuration says or the engine family. */
const CYL_BY_CODE = [
  [/^(G16E|M15A)/, 3],
  [/^(1NZ|\dZR|\dAR|A25A|M20A|T24A|\dTR|FA2[04]|B46)/, 4],
  [/^(\dGR|V35A|B58)/, 6],
  [/^(\dUR|\dUZ)/, 8],
];
const CYL_WORD = { three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, twelve: 12 };
function cylinders(code, text) {
  const hit = CYL_BY_CODE.find(([re]) => re.test(code || ""));
  if (hit) return hit[1];
  const t = String(text || "");
  const m = t.match(/\b(?:V|I|L|H|W)(\d{1,2})\b/) || t.match(/\b(\d{1,2})-cyl/i);
  if (m) return Number(m[1]);
  const w = t.match(/\b(?:inline|flat|straight)[- ](three|four|five|six|eight)\b/i) || t.match(/\b(three|four|five|six|eight|ten|twelve)[- ]cylinder/i);
  return w ? CYL_WORD[w[1].toLowerCase()] : 0;
}
const typeOf = (listing, text, code) =>
  /plug-?in|prime|\bPHEV\b/i.test(`${listing} ${text}`)
    ? "Plug-in Hybrid"
    : /hybrid|\bHEV\b|i-FORCE MAX|e-AWD|eCVT/i.test(`${listing} ${text}`) || /-FX[ES]$/.test(code || "")
      ? "Hybrid"
      : /fuel cell|\bFCEV\b/i.test(text) || /mirai/i.test(listing)
        ? "Fuel cell"
        : /battery-electric|\bBEV\b|electric motor/i.test(text) || /\bEV$|bZ4X|\belectric\b/i.test(listing)
          ? "Electric"
          : DIESEL.test(`${listing} ${text}`)
            ? "Diesel"
            : "";
const TYPE_ORDER = ["", "Diesel", "Hybrid", "Plug-in Hybrid", "Electric", "Fuel cell"];

/* The engines and types of a model in a year:
   [{ label, listing, engine (displacement), code, type, fuel }], smallest first,
   gas before hybrid. `label` is what goes in the car's Engine field
   ("2.5L 4-cyl", "2.5L 4-cyl Hybrid"); the rest is saved with the car so the
   factory specs know exactly which rows are its own. */
export function oemEngineOptions(data, year, model) {
  const y = researchedYear(data, year);
  const want = key(model);
  if (!y || !want) return [];
  const S = data.strings;
  const found = new Map();
  for (const [listing, entry] of Object.entries(y)) {
    if (key(baseModel(listing)) !== want) continue;
    const texts = [...new Set([...entry.f, ...entry.s].map((r) => S[r[0]]))];
    const mine = [];
    for (const t of texts) {
      const sc = parseScope(t);
      /* written in parts: the engine part is the engine */
      if (sc.structured) {
        for (const d of sc.disp) mine.push({ disp: d, code: "", text: `${sc.engineText} ${/hybrid|plug-?in|\b4xe\b|energi\b/i.test(sc.variant) ? sc.variant : ""}` });
        continue;
      }
      /* a displacement and the engine code written right after it belong together */
      const pairs = [...t.matchAll(/(\d\.\d)\s?L\b([^;,/]*?)\b([A-Z0-9]{2,5}-[A-Z]{2,4}|B[45][68]B\d{2}O\d|FA2[04])\b/g)].filter((m) => /\d/.test(m[3]) && !/\d\.\d\s?L/.test(m[2]));
      for (const m of pairs) mine.push({ disp: m[1], code: m[3], text: t });
      const paired = new Set(pairs.map((m) => m[1]));
      for (const d of sc.disp) if (!paired.has(d)) mine.push({ disp: d, code: "", text: t });
      /* an engine code written alone ("3UR-FE / 3UR-FBE V8" after one size) */
      if (sc.disp.size === 1) for (const c of sc.codes) if (!pairs.some((m) => m[3] === c)) mine.push({ disp: [...sc.disp][0], code: c, text: t });
    }
    const withCode = new Set(mine.filter((e) => e.code).map((e) => e.disp));
    const engines = mine.filter((e) => e.code || !withCode.has(e.disp));
    if (!engines.length) {
      /* no engine size anywhere: an electric car, when the rows say so. Rows
         that simply don't give the size (research by applicability note)
         offer no choice, and the engine is typed in. */
      const scopes = texts.map(parseScope);
      const type = typeOf(listing, texts.join(" "), "");
      const noted = scopes.length > 0 && scopes.every((sc) => sc.structured && /^(any engine|diesel|hybrid|gasoline \/ hybrid)$/i.test(sc.engineText));
      const electric = scopes.some((sc) => sc.fuel === "ev");
      const plain = noted && !electric;
      if (!plain) found.set(`${listing}||`, { listing, engine: "", code: "", type: type || "Electric", cyl: 0 });
      continue;
    }
    for (const e of engines) {
      /* a gas engine and a hybrid of the same size under one listing (the
         2024 Tacoma) are two choices; with an engine code the code decides */
      const type = typeOf(listing, e.code ? "" : e.text, e.code) || (e.code ? typeOf(listing, e.text, e.code) : "");
      const k = `${listing}|${e.disp}|${e.code}|${e.code ? "" : type}`;
      if (!found.has(k)) found.set(k, { listing, engine: e.disp, code: e.code, type, cyl: cylinders(e.code, e.text) });
    }
  }
  const list = [...found.values()];
  /* an engine written without its code borrows the cylinder count of the
     same-size engine elsewhere in that year's lineup, when there's one answer */
  const cylBySize = {};
  for (const entry of Object.values(y)) {
    for (const t of new Set([...entry.f, ...entry.s].map((r) => S[r[0]]))) {
      for (const m of t.matchAll(/(\d\.\d)\s?L\b[^;,/]*?\b([A-Z0-9]{2,5}-[A-Z]{2,4}|B[45][68]B\d{2}O\d|FA2[04])\b/g)) {
        const c = cylinders(m[2], "");
        if (c) (cylBySize[m[1]] = cylBySize[m[1]] || new Set()).add(c);
      }
    }
  }
  for (const e of list) if (!e.cyl && cylBySize[e.engine] && cylBySize[e.engine].size === 1) e.cyl = [...cylBySize[e.engine]][0];
  const name = (e) => [e.engine ? `${e.engine}L` : "", e.cyl ? `${e.cyl}-cyl` : "", e.type].filter(Boolean).join(" ");
  const count = {};
  for (const e of list) count[name(e)] = (count[name(e)] || 0) + 1;
  /* two choices that would read the same: the engine code tells them apart,
     or failing that the listing they come from */
  const label = (e) => (count[name(e)] > 1 ? `${name(e)} (${e.code || e.listing})` : name(e));
  return list
    .map((e) => ({ label: label(e), listing: e.listing, engine: e.engine, code: e.code, type: e.type, fuel: /hybrid/i.test(e.type) ? "hybrid" : e.type === "Diesel" ? "diesel" : e.type ? "ev" : "gas" }))
    .sort((a, b) => Number(a.engine || 99) - Number(b.engine || 99) || TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.label.localeCompare(b.label));
}

/* What still has to be asked about a car for its rows to be settled:
   { drive, trans } true when some row hinges on it. */
export function oemAsks(view) {
  if (!view) return { drive: false, trans: false };
  const rows = [...view.fluids, ...view.services];
  return { drive: rows.some((r) => r.open.includes("drive")), trans: rows.some((r) => r.open.includes("trans")) };
}
