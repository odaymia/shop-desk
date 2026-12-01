/* Check the factory data against a shop's real cars.

     node tools/oemdata/validate.mjs <shop import bundle.json> [differences.json] [how many to list]

   Runs every vehicle of a researched make through the same rules the desk
   uses and reports, by make: how many found their listing, how many got an
   oil spec, and how that amount compares with the quantity on the car's own
   record (LubeSoft's `ls.oilQuarts`). Run it before and after touching the
   rules in src/lib/oemData.js or rebuilding a make; the oil agreement should
   not drop. */
import { readFileSync, writeFileSync } from "node:fs";
import { hasOemData, oemView, oemOilSpec, oemSchedule } from "../../src/lib/oemData.js";
const dir = new URL("../../src/data/oem/", import.meta.url).pathname;
const files = { bmw: "bmw", chevrolet: "chevrolet", chrysler: "chrysler", dodge: "dodge", ford: "ford", gmc: "gmc", honda: "honda", hyundai: "hyundai", infiniti: "infiniti", jeep: "jeep", kia: "kia", lexus: "lexus", mercedesbenz: "mercedes-benz", mercedes: "mercedes-benz", nissan: "nissan", ram: "ram", toyota: "toyota", gmctrucks: "gmc", nissandatsun: "nissan", jeepeagle: "jeep", chevy: "chevrolet" };
const cache = {}; const load = (mk) => (cache[mk] = cache[mk] || JSON.parse(readFileSync(dir + files[mk] + ".json", "utf8")));
const key = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
let V = JSON.parse(readFileSync(process.argv[2], "utf8")).vehicles; V = Array.isArray(V) ? V : Object.values(V);
const only = "";
const st = {}; const diffs = []; const noList = {};
const gradeOfLs = (t) => { const m = String(t || "").match(/(\d{1,2})\/?W?(\d{2})/i); return m ? `${Number(m[1])}W-${m[2]}` : ""; };
for (const v of V) {
  const mk = key(v.make); if (!files[mk] || !hasOemData(v.make) || !(v.year >= 2000) || !v.model) continue;
  const name = load(mk).make; if (only && key(name) !== key(only)) continue;
  const s = (st[name] = st[name] || { cars: 0, listing: 0, sure: 0, oil: 0, agree: 0, differ: 0, lsQty: 0, gradeCmp: 0, gradeAgree: 0, sched: 0, notOnCar: 0 });
  s.cars++;
  let view; try { view = oemView(load(mk), v); } catch (e) { s.err = (s.err || 0) + 1; if (s.err < 3) console.log("ERR", name, v.year, v.model, e.message); continue; }
  if (!view) { const k = `${name} ${v.model}`; noList[k] = (noList[k] || 0) + 1; continue; }
  s.listing++; if (view.sure) s.sure++;
  const oil = oemOilSpec(view); const sch = oemSchedule(view);
  if (sch.services.length) s.sched++; if (sch.notOnCar.length) s.notOnCar++;
  const lq = Number(v.ls && v.ls.oilQuarts) || 0; if (lq) s.lsQty++;
  if (!oil) continue; s.oil++;
  if (lq) { if (Math.abs(lq - oil.qt) <= 0.3) s.agree++; else { s.differ++; diffs.push({ make: name, car: `${v.year} ${v.model} ${v.engine || ""} | ${(v.ls && v.ls.aces) || ""}`, listing: view.listing, manual: oil.qt, lubesoft: lq, grade: oil.grade }); } }
  const lg = gradeOfLs(v.ls && v.ls.oilType); if (lg) { s.gradeCmp++; if (lg === oil.grade) s.gradeAgree++; }
}
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-");
console.log("make            cars  listed  sure  oilSettled  | of those with LubeSoft qty: agree<=0.3  differ | grade agrees | has sched  notOnCar");
let T = { cars: 0, oil: 0, agree: 0, differ: 0 };
for (const [m, s] of Object.entries(st).sort((a, b) => b[1].cars - a[1].cars)) { console.log(`${m.padEnd(14)} ${String(s.cars).padStart(5)}  ${pct(s.listing, s.cars).padStart(5)} ${pct(s.sure, s.cars).padStart(5)}  ${pct(s.oil, s.cars).padStart(6)} (${s.oil})  | ${pct(s.agree, s.agree + s.differ).padStart(5)} (${s.agree})  ${String(s.differ).padStart(4)} | ${pct(s.gradeAgree, s.gradeCmp).padStart(5)} of ${s.gradeCmp} | ${pct(s.sched, s.cars).padStart(5)} ${pct(s.notOnCar, s.cars).padStart(5)}${s.err ? "  ERR " + s.err : ""}`); T.cars += s.cars; T.oil += s.oil; T.agree += s.agree; T.differ += s.differ; }
console.log("TOTAL", T, "agree", pct(T.agree, T.agree + T.differ));
console.log("no listing (top):", Object.entries(noList).sort((a, b) => b[1] - a[1]).slice(0, 28).map(([k, n]) => `${k} (${n})`).join(", "));
writeFileSync(process.argv[3] || "/dev/null", JSON.stringify(diffs));
const by = {}; for (const d of diffs) { const k = `${d.make} ${d.car.split(" | ")[0]} [${d.listing}] manual ${d.manual} vs LS ${d.lubesoft}`; by[k] = (by[k] || 0) + 1; }
console.log("biggest disagreements:"); for (const [k, n] of Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, Number(process.argv[4] || 25))) console.log("  ", n, k);
