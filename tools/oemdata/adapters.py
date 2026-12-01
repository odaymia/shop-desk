"""Research workbooks that don't use the standard two sheets.

The first makes were researched into "Fluid specs" and "Service intervals"
sheets with the same columns (see build.py). Later makes came in other
layouts: an applicability note instead of a configuration, a service-fill
column beside a reference column, the oil in a sheet of its own, a schedule
that applies to every model of a year. `normalize` reads one of those
workbooks into rows shaped like the standard sheets, so one converter and
one set of rules in src/lib/oemData.js serve every make.

What is carried over, and how:

- Configuration: written the way the standard workbooks write it,
  "version · engine · transmission · drive", from whatever columns the
  layout has. A part the workbook doesn't give is "any ...".
- Amount: only a service-fill column becomes the amount. A reference
  capacity goes in the published-capacity text with "(reference)", and is
  never an amount.
- Status: each layout has its own words. They map to the standard ones:
  verified wording to "OEM documented", a doubted or reference-only amount
  to "Reference only", a hold or review to "Unverified". The original words
  are kept in the notes.
- Severe-service intervals go in the severe column as words, like the
  standard workbooks, so they are never read as the everyday interval.

Nothing is filled in that a row doesn't say.
"""
import re

F = ["Year", "Model", "Configuration", "Component", "Grade or OEM fluid spec", "US qt", "Volume basis", "Status", "Page or section", "Published capacity", "Notes"]
S = ["Year", "Model", "Configuration", "Service", "OEM action", "First miles", "First months", "Repeat miles", "Repeat months", "Use condition or notes", "Status", "Page or section", "Code", "OEM interval", "Severe interval / condition"]

def rows_of(sheets, name):
    rows = sheets.get(name) or []
    if not rows: return []
    head = rows[0]
    return [dict(zip(head, r + [""] * (len(head) - len(r)))) for r in rows[1:] if any(r)]

def first(r, *cols):
    for c in cols:
        v = (r.get(c) or "").strip()
        if v: return v
    return ""

def clean(v):
    return re.sub(r"\s+", " ", (v or "").replace("·", "-")).strip()

def with_liters(text):
    """'SKYACTIV-G 2.5T', '3.0 / Gasoline', '2.5i' -> the size readable as '2.5L'"""
    return re.sub(r"(?<![\d.])(\d\.\d)(?!\d)(?!\s?L\b)", r"\1L ", text or "").strip()

def drive_words(text):
    t = text or ""
    two = re.search(r"\b(FWD|RWD|2WD|4x2)\b", t, re.I)
    four = re.search(r"\b(AWD|4WD|4x4)\b", t, re.I)
    if two and not four: return two.group(1).upper()
    if four and not two: return four.group(1).upper()
    return ""

def config(variant, engine="", trans="", drive=""):
    variant, engine, trans, drive = clean(variant), clean(engine), clean(trans), clean(drive)
    return " · ".join([variant or "All", with_liters(engine) or "any engine", trans or "any transmission", drive or drive_words(variant) or "any drive"])

NOT_APPLICABLE = re.compile(r"^not.?applicable", re.I)
DOUBT = re.compile(r"hold|review|conflict|verify (exact transmission|service grade)|amount (held|needs match)|quantity held|reference (chart|quantity|only)|not a service default|spec(ification)? or reference only|top-up", re.I)
VERIFIED = re.compile(r"^(verified|oem (documented|specification verified|spec verified|exact|explicit|milestone|filtered|correction)|exact (gm chart|manual|model-year|oem)|quantity verified)", re.I)

def status(raw, has_amount=False):
    """The standard status for a layout's own wording."""
    s = (raw or "").strip()
    if NOT_APPLICABLE.search(s) or s.lower() == "not_applicable": return "Not applicable"
    if re.search(r"reference|not a service default|spec only", s, re.I) and not VERIFIED.search(s): return "Reference only"
    if DOUBT.search(s):
        # a verified spec whose amount is held: the spec stands when the row carries no amount
        return "OEM documented" if VERIFIED.search(s) and not has_amount and not re.search(r"hold (grade|lubricant|spec)|conflict|review", s, re.I) else ("Reference only" if has_amount else "Unverified")
    if VERIFIED.search(s) or s.lower().startswith("verified_"): return "OEM documented"
    return "Unverified" if s else ""

def num(v):
    v = (v or "").strip()
    try: return float(v) if v else None
    except ValueError: return None

def fmt(n):
    if n is None: return ""
    return str(int(n)) if n == int(n) else str(round(n, 3))

def note(*parts):
    return " ".join(p.strip().rstrip(".") + "." for p in parts if p and p.strip())

# ---------- fluids ----------

def fluid_rows(make, year_of, model_of, rows, oil_sheet=False, default_status=""):
    out = []
    for r in rows:
        year = year_of(r)
        model, body = model_of(r)
        if not year or not model: continue
        variant = first(r, "Trim", "Applicability", "Applies to", "Application", "Configuration scope", "Application scope")
        if body: variant = f"{body} {variant}".strip()
        engine = first(r, "Engine") or variant
        qt = num(first(r, "Service fill US qt", "Service fill US quarts", "Service US qt", "US quarts" if oil_sheet else ""))
        ref = num(first(r, "Reference US qt", "Reference US quarts"))
        basis = first(r, "Quantity basis")
        published = first(r, "Published amount")
        raw_status = first(r, "Status", "Status or review") or default_status
        if published and qt is None:
            # "6.0 qt (5.7 L)" under "Service with filter" is the service amount; under anything else it is only what was published
            m = re.match(r"\s*(\d+(?:\.\d+)?)\s*qt\b", published)
            if m and re.match(r"service with filter", basis, re.I): qt = float(m.group(1))
        if ref is not None: published = published or f"{fmt(ref)} US qt (reference)"
        std = status(raw_status, qt is not None)
        if std == "Reference only" and qt is not None:
            # the research doubts this amount: it is shown as published, never used
            published, qt = published or f"{fmt(qt)} US qt (reference)", None
        if not basis:
            basis = "With filter" if re.search(r"with-filter|filtered drain", raw_status, re.I) else ("Reference capacity, not a service fill" if ref is not None and qt is None else "")
        grade = first(r, "SAE grade", "SAE viscosity")
        spec = first(r, "OEM specification", "OEM fluid specification", "Fluid or grade", "Specification or part")
        if grade and grade not in spec: spec = f"SAE {grade}; {spec}".rstrip("; ") if not grade.upper().startswith("SAE") else f"{grade}; {spec}".rstrip("; ")
        approval = first(r, "OEM approval")
        if approval and approval not in spec: spec = f"{spec}; {approval}".lstrip("; ")
        component = "Engine oil" if oil_sheet else first(r, "Component", "System")
        if not component: continue
        out.append(dict(zip(F, [year, model, config(variant, engine, first(r, "Transmission"), first(r, "Drive")), component, spec, fmt(qt), basis, std,
                                first(r, "Source page", "Source locator", "Source section", "PDF pages"), published,
                                note(first(r, "Notes", "Service note"), raw_status if raw_status and std != raw_status and std != "Not applicable" else "")])))
    return out

# ---------- intervals ----------

def action_of(raw):
    a = (raw or "").strip()
    if re.search(r"oil-life|monitor|minder|cbs|service count", a, re.I): return a
    if re.match(r"(first )?(replace|change|drain)", a, re.I): return "Replace"
    if re.match(r"rotate", a, re.I): return "Rotate"
    if re.match(r"(visually )?(inspect|check|measure)", a, re.I): return "Inspect"
    return a

SEVERE = re.compile(r"severe|tow|dust|carrier|heavy load|special|short trips|rough|extreme|mountain|humid|cold weather", re.I)
def is_severe(cond):
    c = (cond or "").strip()
    if re.match(r"normal", c, re.I) or re.search(r"\bno (designated )?special", c, re.I): return False
    return bool(SEVERE.search(c))

def interval_row(year, model, cfg, service, raw_action, miles, months, rep_miles, rep_months, cond, raw_status, notes, page="", text=""):
    action = action_of(raw_action)
    std = status(raw_status) if raw_status else "OEM documented"
    said = note(cond, notes, raw_action if action != raw_action and action in ("Replace", "Inspect", "Rotate") and raw_action.lower() not in ("replace", "inspect", "rotate", "change") else "")
    if is_severe(cond) and (miles or months) and action == "Replace":
        words = "Replace every " + " or ".join(x for x in [f"{fmt(miles)} mi" if miles else "", f"{fmt(months)} months" if months else ""] if x)
        cond_words = re.sub(r"\d", "", cond).strip()
        return dict(zip(S, [year, model, cfg, service, action, "", "", "", "", note(notes), std, page, "", "", f"{words} ({cond_words})" if cond_words else words]))
    return dict(zip(S, [year, model, cfg, service, action, fmt(miles), fmt(months), fmt(rep_miles if rep_miles else miles), fmt(rep_months if rep_months else months), said, std, page, "", text, ""]))

def year_in(text):
    m = re.match(r"\s*((?:\d\s?){4})", text or "")
    return re.sub(r"\s", "", m.group(1)) if m else ""

# ---------- one workbook ----------

def normalize(make, path, sheets):
    """(fluid rows, interval rows, year-wide interval rows) in the standard shape.
    Year-wide rows have no model: the caller gives them to every model of
    that year (a Subaru schedule covers all that year's vehicles)."""
    file_year = (re.search(r"_(20\d\d)\.xlsx$", path) or [None, ""])[1]
    year_col = lambda r: first(r, "Model year") or file_year
    plain = lambda r: (first(r, "Model"), "")
    def mazda(r):
        m = re.sub(r"^mazda\s+(?=\S)", "", first(r, "Model", "Official selector model"), flags=re.I)
        m = re.sub(r"^mazda(?=\d)", "Mazda", m, flags=re.I)
        fixed = {"cx-50 hybrid": "CX-50 Hybrid", "cx-70 phev": "CX-70 PHEV", "cx-90 phev": "CX-90 PHEV", "mx-5 miata": "MX-5 Miata", "mx-5 miata rf": "MX-5 Miata RF"}
        m = fixed.get(m.lower(), m)
        body = re.match(r"(Mazda3)\s+(Sedan|Hatchback|4-Door|5-Door)$", m, re.I)
        if body: return "Mazda3", {"4-door": "Sedan", "5-door": "Hatchback"}.get(body.group(2).lower(), body.group(2).title())
        if m == "MX-5 Miata RF": return "MX-5 Miata", "RF"
        return m, ""
    model_of = mazda if make == "Mazda" else plain
    fluids, services, yearwide = [], [], []

    fluids += fluid_rows(make, year_col, model_of, rows_of(sheets, "Fluid specs"))
    fluids += fluid_rows(make, year_col, model_of, rows_of(sheets, "Selected fluid specs"))
    fluids += fluid_rows(make, year_col, model_of, rows_of(sheets, "Engine oil with filter"), oil_sheet=True, default_status="Verified with-filter service amount" if make == "Mazda" else "")

    for name in ("Service intervals", "Additional schedules"):
        for r in rows_of(sheets, name):
            service = first(r, "Service item", "Item", "Component", "System")
            cond = first(r, "Conditions", "Condition", "Schedule", "Maintenance condition")
            notes = first(r, "Notes")
            if "Applies to" in r and "Model" not in r:
                # a schedule for every vehicle of a model year ("2019 MY All Vehicles ...")
                y = year_in(r["Applies to"])
                if y and service:
                    yearwide.append(interval_row(y, "", config(re.sub(r"^\s*(?:\d\s?){4}\s*(MY|my)?\s*", "", r["Applies to"]) or "All"), service, first(r, "Action"), num(r.get("Miles")), num(r.get("Months")), num(r.get("Repeat miles after first")), None, cond, first(r, "Status"), notes))
                continue
            year = year_col(r)
            model, body = model_of(r)
            if not year or not model or not service: continue
            variant = first(r, "Applicability", "Applies to", "Configuration scope", "Application scope", "Scope")
            if body: variant = f"{body} {variant}".strip()
            cfg = config(variant, first(r, "Engine") or variant)
            if "Timing" in r:
                # Lincoln and Mercury give the interval in words
                timing = r["Timing"].strip()
                if is_severe(cond): services.append(dict(zip(S, [year, model, cfg, service, "Replace", "", "", "", "", note(notes), "OEM documented", first(r, "Source locator"), "", "", f"{timing} ({re.sub(r'[0-9]', '', cond).strip()})"])))
                else: services.append(dict(zip(S, [year, model, cfg, service, "Replace", "", "", "", "", note(cond if not re.match(r"normal$", cond, re.I) else "", notes), "OEM documented", first(r, "Source locator"), "", timing, ""])))
                continue
            miles, months = num(first(r, "First miles", "Miles")), num(first(r, "First months", "Months"))
            services.append(interval_row(year, model, cfg, service, first(r, "Action"), miles, months, num(r.get("Repeat miles")), num(r.get("Repeat months")), cond, first(r, "Status"), notes, first(r, "Source page")))
    return fluids, services, yearwide
