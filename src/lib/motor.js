/* The licensed vehicle-data feed: labor guide, fluids, parts, filters and
   factory schedules, through the "motor" Edge Function, which holds the
   keys and signs each request. The browser never sees the keys.

   The feed is switched off. Nothing in the desk asks for it, shows it or
   names it until a production license is in place: set FEED_ON to true and
   every lookup below, and every button that uses one, comes back. There is
   no sample data. With the feed off, or unreachable, a lookup says it has
   nothing, and the desk carries on with the shop's own records and its
   factory research.

   Flow when on: find the vehicle once (by VIN, or year/make/model), then
   pull labor times, fluids or parts for it. */
import { cloud } from "../storage/index.js";

export const FEED_ON = false;
const OFF = { off: true, error: "Vehicle data lookup isn't set up." };

async function call(body) {
  if (!FEED_ON) return OFF;
  try {
    return await cloud.invoke("motor", body);
  } catch {
    return { error: "The vehicle data service didn't answer." };
  }
}

/* Decode a VIN to a MOTOR vehicle. Returns { vehicle, vehicles, sample }. */
export const motorVehicle = (vin) => call({ action: "vehicle", vin });

/* Labor times for a vehicle, optionally filtered by a keyword. Returns
   { labor: [{ name, hours, warrantyHours, serviceType, skill, notes }], sample }. */
export const motorLabor = (baseVehicleId, q) => call({ action: "labor", baseVehicleId, q });

/* Fluid specs for a vehicle. Returns { fluids: [{ name, position, detail }], sample }. */
export const motorFluids = (baseVehicleId) => call({ action: "fluids", baseVehicleId });

/* Parts (incl. filters, with full production data) for a vehicle, optionally
   filtered by a keyword. Returns { parts: [{ name, position, qualifiers }], sample }. */
export const motorParts = (baseVehicleId, q) => call({ action: "parts", baseVehicleId, q });

/* The vehicle's factory maintenance schedule. Returns
   { services: [{ name, miles, months }], sample } — the real OEM intervals. */
export const motorMaintenance = (baseVehicleId, engineId) => call({ action: "maintenance", baseVehicleId, engineId: engineId || "" });

/* Browse any MOTOR content domain for a vehicle (Fluids, Specifications, Parts,
   ServiceProcedures, TechnicalServiceBulletins, DiagnosticTroubleCodes,
   ComponentLocations, WiringDiagrams, …). Returns { items: [{ name, id }], sample }. */
export const motorContent = (baseVehicleId, type) => call({ action: "content", baseVehicleId, type });

/* The detail for one content item. Returns { detail, sample } — the raw MOTOR
   record (engine/submodel block stripped), rendered generically by the panel. */
export const motorContentDetail = (baseVehicleId, type, id) => call({ action: "content-detail", baseVehicleId, type, id });

/* Filters and wiper blades for a vehicle from the Valvoline aftermarket
   catalog, per engine. Returns { engines, parts: [{ type: oil|air|cabin|
   fuel|wiper, engineId, position, label, numbers }], sample }. */
export const motorFilters = (baseVehicleId) => call({ action: "filters", baseVehicleId });

/* Year → Make → Model → Engine, for linking a car to MOTOR without a VIN.
   level "years" → { years }, "makes" (year) → { makes: [{ id, name }] },
   "models" (year, makeId) → { models }, "vehicle" (year, makeId, modelId)
   → { baseVehicleId, engines: [{ id, name }] }. */
const ymmeCache = new Map(); // real answers only, for this session
export async function motorYmme(level, args = {}) {
  const key = JSON.stringify([level, args.year || "", args.makeId || "", args.modelId || ""]);
  if (ymmeCache.has(key)) return ymmeCache.get(key);
  const r = await call({ action: "ymme", level, ...args });
  if (r && !r.sample && !r.error) ymmeCache.set(key, r);
  return r;
}

/* The MOTOR vehicle for a car on file: the link saved on the car (from
   the Year/Make/Model picker or an earlier VIN decode) wins; otherwise
   decode its VIN. → { vehicle: { baseVehicleId, engineId, ... } | null,
   sample, error }. */
export async function motorVehicleFor(car) {
  if (!FEED_ON) return { vehicle: null, off: true, error: "" };
  const link = car && car.motor;
  if (link && link.baseVehicleId) return { vehicle: { ...link }, sample: !!link.sample };
  const vin = String((car && car.vin) || "").trim();
  if (vin.length !== 17) return { vehicle: null, error: "Link this car (the Link button on the vehicle) or add its 17-character VIN." };
  const r = await motorVehicle(vin);
  if (r && !r.vehicle) return { ...r, error: r.error || "That VIN wasn't found. Link the car by year, make and model instead." };
  return r;
}
