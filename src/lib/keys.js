/* Storage key layout. Every key this app writes is minted here.

   The desk's own records live under `sd:`. One key per record so two
   computers editing different customers never overwrite each other.
   Everything under `sd:` routes to the shared `kv` table in Supabase.

   The staff list is the one thing shared with the time clock: it reads
   and writes the clock's `gac:employees` key so techs are entered once. */

export const CFG_KEY = "sd:config";
export const COUNTERS_KEY = "sd:counters";
export const CUSTOMER_PREFIX = "sd:customer:";
export const VEHICLE_PREFIX = "sd:vehicle:";
export const PART_PREFIX = "sd:part:";
export const VENDOR_PREFIX = "sd:vendor:";
export const JOB_PREFIX = "sd:job:";
export const COUPON_PREFIX = "sd:coupon:";
export const ORDER_PREFIX = "sd:order:";
export const SPEC_PREFIX = "sd:spec:"; // service specs per engine (oil grade, capacity, filter numbers)
export const specStoreKey = (id) => SPEC_PREFIX + id;
export const CART_PREFIX = "sd:cart:"; // parts carts sent back by a catalog; one per punchout session
export const customerKey = (id) => CUSTOMER_PREFIX + id;
export const vehicleKey = (id) => VEHICLE_PREFIX + id;
export const partKey = (id) => PART_PREFIX + id;
export const vendorKey = (id) => VENDOR_PREFIX + id;
export const jobKey = (id) => JOB_PREFIX + id;
export const couponKey = (id) => COUPON_PREFIX + id;
export const orderKey = (id) => ORDER_PREFIX + id;

/* The record tables. Nothing under these is ever deleted (a retired
   customer or part is marked inactive, a ticket is voided), so a key held
   on one computer and missing from the cloud can only mean it never got
   there. The sync check relies on that. */
export const RECORD_PREFIXES = [CUSTOMER_PREFIX, VEHICLE_PREFIX, PART_PREFIX, VENDOR_PREFIX, JOB_PREFIX, COUPON_PREFIX, ORDER_PREFIX, SPEC_PREFIX];
export const isRecordKey = (key) => RECORD_PREFIXES.some((p) => String(key).startsWith(p));

/* shared with the time clock; see src/storage/cloud.js for how it's pulled */
export const ROSTER_KEY = "gac:employees";
export const SHARED_KEYS = [ROSTER_KEY];

export const SIGNREQ_KEY = "sd:signreq"; // the estimate the front desk has sent to the signature tablet
export const INFOREQ_KEY = "sd:inforeq"; // a customer the front desk has sent to the tablet to verify/update their info
export const INTAKEREQ_KEY = "sd:intakereq"; // a new car sent to the pad for the customer to fill in their own info, linked back to the ticket
export const SYMPTOMREQ_KEY = "sd:symptomreq"; // a ticket sent to the pad for the customer to pick their symptoms (the concern)
export const SYMPTOMRESULT_PREFIX = "sd:symptomresult:"; // the concern the customer built on the pad, merged back onto the ticket
export const symptomResultKey = (orderId) => SYMPTOMRESULT_PREFIX + orderId;
export const BAYREQ_PREFIX = "sd:bayreq:"; // the ticket the front desk sent to a bay's shop-floor display
export const bayReqKey = (bayId) => BAYREQ_PREFIX + bayId;
export const BAYCHECK_PREFIX = "sd:baycheck:"; // the service checklist as the tech fills it on a bay screen, taken onto the ticket by the desk
export const bayCheckKey = (orderId) => BAYCHECK_PREFIX + orderId;
export const PITCHECK_PREFIX = "sd:pitcheck:"; // the same for the tech under the car: its own record, so two tablets on one car never save over each other
export const pitCheckKey = (orderId) => PITCHECK_PREFIX + orderId;
export const BAYDONE_PREFIX = "sd:baydone:"; // "Work completed", tapped by the tech on a bay screen so the desk knows the car is ready
export const bayDoneKey = (orderId) => BAYDONE_PREFIX + orderId;
export const FLEETPLAN_PREFIX = "sd:fleetplan:"; // a fleet account's service plan, as the desk last knew it (the cloud's fleet_plans row is the manager's copy)
export const fleetPlanKey = (customerId) => FLEETPLAN_PREFIX + customerId;
export const PARTRETURN_PREFIX = "sd:partreturn:"; // a failed part going back to its supplier for credit: where it stands (src/lib/partReturns.js)
export const partReturnKey = (orderId, lineId) => `${PARTRETURN_PREFIX}${orderId}:${lineId}`;
