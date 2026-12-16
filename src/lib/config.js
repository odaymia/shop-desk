import { DEFAULT_OIL_PACKAGES } from "./oilchange.js";
import { DEFAULT_CHECKLIST, PIT_VERSION } from "./checklist.js";
import { DEFAULT_SERVICE_MENU } from "./services.js";
import { DEFAULT_INSPECTION } from "./inspection.js";
import { DEFAULT_SERVICE_INTERVALS } from "./serviceReview.js";
/* Shop settings and their defaults. Saved config is merged over these. */

export const DEFAULT_CFG = {
  edition: "quicklube", // which product this is: quicklube | tire | mechanical | full (Settings → Departments)
  shopName: "",
  shopPhone: "",
  shopAddress: "", // free text, printed on the invoice header
  shopEmail: "",
  shopWebsite: "",
  carfaxLocationId: "", // assigned by CARFAX when the shop joins the Service Network
  carfax: { managementSystem: "Bolt Badger", locationId: "", providerId: "", locationName: "", address: "", city: "", state: "", zip: "" }, // CARFAX Car Care data feed (Settings → Data)
  catalogs: { oreilly: true, partstech: true, valvoline: true }, // which parts catalogs get a button on the ticket
  partsMarkupPct: 35, // sell price = catalog cost + this percent, unless list is higher
  partsPriceEnding99: false,
  partsTechUser: "", // the shop's PartsTech login (email) and API key, from PartsTech → My Account → API
  partsTechKey: "",
  ardNumber: "", // California BAR registration (ARD) number, printed on every estimate and invoice
  epaId: "", // EPA ID number, printed next to a hazardous-waste disposal fee (BAR requires it)
  logo: "", // data URL of the shop logo; blank shows the bundled Genie logo
  printStaffNames: "full", // off | full | first-initial | initials — writer and tech on printed tickets
  plateApiKey: "", // PlateToVIN key for plate → VIN lookups; blank hides the button
  weekStart: 1, // 0=Sun ... 6=Sat; used by the "This week" report range
  laborRate: 150, // default $/hour for labor lines
  taxRate: 7.75, // percent; San Diego city rate
  partsTaxable: true,
  laborTaxable: false, // California doesn't tax repair labor
  subletTaxable: false,
  suppliesPct: 0, // a generic "shop supplies" charge is prohibited on California invoices (16 CCR 3356); other states may set a percent of labor
  suppliesCap: 0, // never more than this per ticket; 0 = no cap
  suppliesTaxable: true,
  oilChangeLaborPrice: 0, // flat labor added by "Add oil change"; 0 = parts only, add your own labor
  oilPackages: DEFAULT_OIL_PACKAGES, // the Oil change button's menu; edited in Settings
  serviceMenu: DEFAULT_SERVICE_MENU, // the buttons on a ticket: oil change, then a button per canned job category
  checklist: DEFAULT_CHECKLIST, // the service checklist run on every oil change; edited in Settings
  checklistPit: PIT_VERSION, // the under-the-car items have been added to this shop's list (see withPitItems)
  checklistOnOil: true, // open the checklist as soon as an oil change goes on a ticket
  bayChecklist: false, // techs fill the checklist by touch on the bay screen; the ticket takes it from there
  inspection: DEFAULT_INSPECTION, // the digital vehicle inspection (DVI) template; edited in Settings
  serviceIntervals: DEFAULT_SERVICE_INTERVALS, // maintenance-interval table for the Service Review; edited in Settings
  serviceReviewOnOil: true, // pop the Service Review ("what's due") when an oil change is added to a ticket
  serviceIntervalSource: "both", // Service Review intervals: "store" | "motor" (manufacturer) | "both"
  /* The schedule from the shop's own owner's-manual research (src/data/oem):
     false = shown next to the shop's interval, which still decides what is
     due; true = the factory interval decides. Off by default: a maker's
     normal-driving schedule is often longer than the shop recommends (oil
     at 10,000 mi), and switching what's "due" is the owner's call. */
  serviceFactoryDecides: false,
  serviceStoreLabel: "Store", // what the shop calls its own recommendations on the Service Review (e.g. "Store", "Valvoline")
  cardPayments: false, // accept cards in-app via Stripe Connect (Settings → Payments); the shop connects its own account
  portalEnabled: false, // customer portal: publish customer records for sign-in at /portal/
  hours: "", // free text for the portal card: "Mon–Fri 8–6, Sat 8–2"
  nextOrderNumber: 1001, // first estimate/RO/invoice number; the live counter is in sd:counters
  commission: { split: { advisor: 40, top: 30, pit: 30 } }, // how a service's flat spiff is split among the three on the ticket; amounts live on each job/package
  reminderMonths: 3, // oil-change reminder sticker: months until the next service
  reminderMiles: 3000, // oil-change reminder sticker: miles until the next service
  oilSticker: true, // pop the reminder sticker to print when an oil-change ticket is posted
  warranty: { roadHazardMonths: 36, roadHazardBasis: "tread", newTread32: 10, freeWearPct: 25, floorTread32: 2 }, // tire road-hazard terms: time cap, proration basis, new tread, free-wear %, and wear-out depth (Settings → warranties)
  workWarranty: { months: 12, miles: 12000 }, // how long the shop stands behind its repairs, for the warranty job builder (0 = no limit)
  tireRotationMiles: 5000, // tires: miles between rotations, for the rotation reminder
  tireRotationMonths: 6, // tires: months between rotations, for the rotation reminder
  requireRealName: true, // a customer's name must be actual letters, not placeholder symbols or numbers
  bays: [], // shop-floor work areas, e.g. [{ id, name: "Bay 1" }]; a ticket can be sent to a bay's display
  symptomsByCat: {}, // per-category overrides of the concern builder's symptom lists, { "Brakes": ["...", ...] }
  findingsByCat: {}, // per-category overrides of the fix builder's findings lists
  invoiceFooter:
    "Thank you for your business. Parts and labor are warranted for 12 months or 12,000 miles, whichever comes first. Returned parts are subject to a restocking fee.",
  authorizationText:
    "I authorize the repair work described above along with the necessary materials. I understand that an express mechanic's lien is acknowledged on the vehicle to secure the amount of repairs.",
};
