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

- A sheet with no model column says which cars a row is for in words
  ("Jetta/GLI (BU3); Golf/GTI (AU2) matching 1.4L codes", "ICE", "U.S.
  models except Outlander PHEV"). The models are found by name; a row that
  names none goes to every model the research has for that year, less the
  ones it excludes.
- Sheets that give a value as prose ("VW 508 00 (0W-20); 5.7 L / 6.0 US
  qt") keep the prose as the spec. An engine oil amount is read out of it
  only where the row itself says it is the with-filter quantity and gives
  one figure in US quarts.
- A workbook that calls itself a draft (the 2026 Toyota project book) comes
  in as unverified, and only for models the verified research doesn't have.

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

def trans_words(text):
    t = text or ""
    # "manual" the gearbox, not "owner's manual", "exact manual", "manual-covered"
    books = re.sub(r"(owner'?s?|owners|service|repair|exact|per|the|this|US|U\.S\.|OEM|workshop|user)[- ]manuals?\b|\bmanuals?[- ](covered|applicable|listing|specification|capacity|chart|page|edition|defined)", " ", t, flags=re.I)
    man = re.search(r"\b(manual|\dMT)\b", books, re.I)
    auto = re.search(r"\b(auto|automatic|CVT|DSG|\dAT)\b", t, re.I)
    if man and not auto: return "manual"
    if auto and not man: return "automatic"
    return ""

EV_MAKES = {"Tesla", "Polestar", "Lucid", "Rivian"}
EV_MODELS = {"ID.4", "ID. Buzz", "e-Golf", "i-MiEV", "Taycan", "Solterra", "MX-30 EV", "LYRIQ", "OPTIQ", "VISTIQ", "CELESTIQ", "ESCALADE IQ", "MINI E (field trial)", "EX30", "EX40", "EX90", "EC40", "C40", "I-PACE", "GV60", "Electrified G80", "Electrified GV70", "e-tron", "e-tron GT", "Q4 e-tron", "Q6 e-tron", "Q8 e-tron", "A6 e-tron", "A6 Sportback e-tron", "S6 e-tron", "ZDX"}

def engine_words(text, make="", model=""):
    """The engine part of a configuration, said plainly: the sizes a note
    names and whether it is a diesel, a hybrid or electric. A note is prose
    ("U.S. combustion-engine models except Routan. For BEV check VIN data"),
    so a word in it counts only when it describes the car the row is for."""
    t = with_liters(text or "")
    sizes = list(dict.fromkeys(re.findall(r"\d\.\d(?=\s?L\b)", t)))
    said = re.sub(r"\b(not|no|non-?|excl\w*|except|for)\s+(a\s+|named\s+)?(P?HEV|hybrid|plug-?in|BEVs?|EVs?|e-Golf)[^;,.)]*", " ", t, flags=re.I)
    said = re.sub(r"mild[- ]hybrid|\bMHEV\b|48V", " ", said, flags=re.I)
    ice = re.search(r"\bICE\b|gasoline|combustion|\bgas\b|diesel|\bTDI\b", said, re.I)
    hybrid = re.search(r"hybrid|\bP?HEV\b|plug-?in", said, re.I)
    words = [f"{x}L" for x in sizes]
    if re.search(r"diesel|\bTDI\b|duramax|skyactiv-d", said, re.I) and not re.search(r"\bgas(oline)?\b", said, re.I): words.append("diesel")
    if hybrid and re.search(r"\bgas(oline)?\b", said, re.I): words.append("gasoline / hybrid")
    elif hybrid: words.append("hybrid")
    elif not ice and not sizes and (make in EV_MAKES or model in EV_MODELS or re.search(r"\bBEV\b|battery.electric|electric (motor|drive)", said, re.I)): words.append("Battery electric motor")
    return " ".join(words)

def config(variant, engine="", trans="", drive="", make="", model=""):
    variant, trans, drive = clean(variant), clean(trans), clean(drive)
    return " · ".join([variant or "All", engine_words(clean(engine) or variant, make, model) or "any engine", trans or trans_words(variant) or "any transmission", drive or drive_words(variant) or "any drive"])

# ---------- which models, which years ----------

MODELS = {
    "Volkswagen": ["Atlas Cross Sport", "Atlas", "Arteon", "New Beetle", "Beetle", "CC", "Cabrio", "Eos", "EuroVan", "GLI", "Golf SportWagen", "Golf Alltrack", "Alltrack", "Golf R", "e-Golf", "Golf", "GTI", "ID. Buzz", "ID.4", "Jetta", "Passat", "Phaeton", "R32", "Rabbit", "Routan", "Taos", "Tiguan", "Touareg"],
    "Mitsubishi": ["Diamante", "Eclipse Cross", "Eclipse Spyder", "Eclipse", "Endeavor", "Galant", "Lancer Evolution", "Lancer Sportback", "Lancer", "Mirage G4", "Mirage", "Montero Sport", "Montero", "Outlander PHEV", "Outlander Sport", "Outlander", "Raider", "i-MiEV"],
    "Volvo": ["C30", "C40", "C70", "EC40", "EX30", "EX40", "EX90", "S40", "S60", "S70", "S80", "S90", "V40", "V50", "V60CC", "V60", "V70", "V90CC", "V90", "XC40", "XC60", "XC70", "XC90"],
    "Porsche": ["718", "911", "Boxster", "Cayman", "Cayenne", "Macan", "Panamera", "Taycan"],
    "Saab": ["9-2X", "9-3", "9-4X", "9-5", "9-7X"],
    "Subaru": ["Impreza WRX", "XV Crosstrek", "Crosstrek", "Impreza", "Legacy", "Outback", "Forester", "Tribeca", "Baja", "BRZ", "WRX", "Ascent", "Solterra", "Trailseeker", "Uncharted"],
    "MINI": ["Hardtop 2 Door", "Hardtop 4 Door", "Countryman", "Paceman", "Clubman", "Convertible", "Coupe", "Roadster", "Hardtop"],
    "Audi": ["A3 e-tron", "A6 Sportback e-tron", "A6 e-tron", "S6 e-tron", "Q4 e-tron", "Q6 e-tron", "Q8 e-tron", "e-tron GT", "e-tron", "A4 allroad", "A6 allroad", "allroad", "RS Q8", "RS 3", "RS3", "RS 4", "RS4", "RS 5", "RS5", "RS 6", "RS6", "RS 7", "RS7", "TT RS", "TTS", "TT", "SQ5", "SQ7", "SQ8", "A3", "S3", "A4", "S4", "A5", "S5", "A6", "S6", "A7", "S7", "A8", "S8", "Q3", "Q5", "Q7", "Q8", "R8"],
}
SAME = {"Alltrack": "Golf Alltrack", "RS3": "RS 3", "RS4": "RS 4", "RS5": "RS 5", "RS6": "RS 6", "RS7": "RS 7", "allroad": "A4 allroad"}
ELECTRIC = {"ID.4", "ID. Buzz", "e-Golf", "i-MiEV"}

def models_in(make, text):
    """(models a scope names, models it excludes). Longest names first, so
    "Atlas Cross Sport" is not also an "Atlas"."""
    found, out = [], []
    names = MODELS.get(make, [])
    for frag in re.split(r"[;.](?:\s|$)", text or ""):
        passive = re.search(r"\bexcluded\b", frag, re.I)
        active = re.search(r"\b(except|excludes|excluding)\b", frag, re.I)
        rest = frag
        for name in names:
            for m in list(re.finditer(r"(?<![A-Za-z0-9])" + re.escape(name) + r"(?![A-Za-z0-9])", rest, re.I)):
                canon = SAME.get(name, name)
                if passive or (active and m.start() > active.start()): out.append(canon)
                else: found.append(canon)
            rest = re.sub(r"(?<![A-Za-z0-9])" + re.escape(name) + r"(?![A-Za-z0-9])", lambda m: " " * len(m.group(0)), rest, flags=re.I)
    if make == "MINI":
        # "Hardtop" is both body styles
        both = lambda xs: [m for x in xs for m in (["Hardtop 2 Door", "Hardtop 4 Door"] if x == "Hardtop" else [x])]
        found, out = both(found), both(out)
    if make == "Volkswagen" and re.search(r"golf family", text or "", re.I): found += ["GTI", "Golf R"]
    if make == "Mitsubishi" and re.search(r"mirage family", text or "", re.I): found += ["Mirage G4"]
    if re.search(r"\bICE\b|gasoline|combustion|\bgas\b", text or "", re.I): out += [m for m in ELECTRIC if m in names]
    keep = lambda xs: list(dict.fromkeys(xs))
    return keep(found), keep(out)

def years_in(text):
    """The model years a scope names: "2019", "2000–02", "MY2015–2018",
    "as of MY2022" (that year only: nothing is projected forward)."""
    t = text or ""
    spans = re.findall(r"(?:MY\s?)?((?:19|20)\d\d)\s*[–-]\s*(\d{4}|\d{2})(?!\d)", t)
    if spans:
        out = []
        for a, b in spans:
            b = int(b) if len(b) == 4 else int(a[:2] + b)
            if int(a) <= b <= int(a) + 40: out += [str(y) for y in range(int(a), b + 1)]
        return list(dict.fromkeys(out))
    singles = re.findall(r"MY\s?((?:19|20)\d\d)", t)
    if singles: return list(dict.fromkeys(singles))
    lead = year_in(t)
    return [lead] if lead else []

NOT_APPLICABLE = re.compile(r"^not.?applicable", re.I)
DOUBT = re.compile(r"hold|review|conflict|verify (exact transmission|service grade)|amount (held|needs match)|quantity held|reference (chart|quantity|only)|not a service default|spec(ification)? or reference only|top-up", re.I)
VERIFIED = re.compile(r"^(verified|oem (documented|specification verified|spec verified|exact|explicit|milestone|filtered|correction)|exact (gm chart|manual|model-year|oem)|quantity verified)", re.I)

def status(raw, has_amount=False):
    """The standard status for a layout's own wording."""
    s = (raw or "").strip()
    if NOT_APPLICABLE.search(s) or s.lower() == "not_applicable": return "Not applicable"
    if re.search(r"reference|not a service default|spec(ification)? only|quantity only|no automated|confirm exact filter basis", s, re.I) and not VERIFIED.search(s): return "Reference only"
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

def dashed(spec):
    """'5W40' -> '5W-40', so a grade reads the same everywhere"""
    return re.sub(r"\b(\d{1,2})W(\d{2})\b", r"\1W-\2", spec or "")

def fluid_rows(make, places, rows, oil_sheet=False, default_status=""):
    """`places(row)` says where a row goes: [(year, model, body, except)].
    A blank model means every model of that year (less `except`)."""
    out = []
    for r in rows:
        variant = first(r, "Trim", "Applicability", "Applies to", "Application", "Configuration scope", "Application scope", "Engine or option", "Configuration", "Scope")
        code = first(r, "Hardware code")
        if code: variant = f"{variant} [{code}]".strip()
        qt = num(first(r, "Service fill US qt", "Service fill US quarts", "Service US qt", "US quarts" if oil_sheet else ""))
        ref = num(first(r, "Reference US qt", "Reference US quarts"))
        unit = first(r, "Unit")
        if "Service refill" in r and "Unit" in r:
            # Saab and Suzuki give one number and its unit
            if num(r["Service refill"]) is not None and unit == "US qt": qt = num(r["Service refill"])
        basis = first(r, "Quantity basis", "Capacity basis")
        published = first(r, "Published amount", "Reference amount only", "OEM quantity or method")
        if "Reference amount" in r and num(r["Reference amount"]) is not None: published = f"{fmt(num(r['Reference amount']))} {unit or 'US qt'} (reference)"
        raw_status = first(r, "Status", "Status or review") or default_status
        if published and qt is None and "Published amount" in r:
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
        approval = first(r, "OEM approval", "OEM approval or part")
        if approval and approval not in spec: spec = f"{spec}; {approval}".lstrip("; ")
        component = "Engine oil" if oil_sheet else first(r, "Component", "System")
        if not component: continue
        for year, model, body, excepted in places(r):
            if not year: continue
            v = f"{body} {variant}".strip() if body else variant
            row = dict(zip(F, [year, model, config(v, first(r, "Engine") or v, first(r, "Transmission"), first(r, "Drive"), make, model), component, dashed(spec), fmt(qt), basis, std,
                                first(r, "Source page", "Source locator", "Source section", "PDF pages"), published,
                                note(first(r, "Notes", "Service note", "Review note"), raw_status if raw_status and std != raw_status and std != "Not applicable" else "")]))
            if excepted: row["Except"] = excepted
            out.append(row)
    return out

# ---------- intervals ----------

def action_of(raw):
    a = (raw or "").strip()
    if re.search(r"oil-life|monitor|minder|cbs|service count", a, re.I): return a
    if re.match(r"(first |normal )?(replace|change|drain|replacement)", a, re.I): return "Replace"
    if re.match(r"rotat", a, re.I): return "Rotate"
    if re.match(r"(visually )?(inspect|check|measure)", a, re.I): return "Inspect"
    return a

SEVERE = re.compile(r"severe|tow|dust|carrier|heavy load|special|short trips|rough|extreme|mountain|humid|cold weather", re.I)
def is_severe(cond):
    c = (cond or "").strip()
    if re.match(r"normal", c, re.I) or re.search(r"\bno (designated )?special", c, re.I): return False
    return bool(SEVERE.search(c))

def interval_row(year, model, cfg, service, raw_action, miles, months, rep_miles, rep_months, cond, raw_status, notes, page="", text="", severe=None):
    action = action_of(raw_action)
    hard = severe if severe is not None else (is_severe(cond) or bool(re.match(r"severe", raw_action or "", re.I)))
    if hard and re.match(r"severe", raw_action or "", re.I) and re.search(r"replac|change", raw_action, re.I): action = "Replace"
    std = status(raw_status) if raw_status else "OEM documented"
    said = note(cond, notes, raw_action if action != raw_action and action in ("Replace", "Inspect", "Rotate") and raw_action.lower() not in ("replace", "inspect", "rotate", "change") else "")
    if hard and (miles or months) and action == "Replace":
        words = "Replace every " + " or ".join(x for x in [f"{fmt(miles)} mi" if miles else "", f"{fmt(months)} months" if months else ""] if x)
        cond_words = re.sub(r"\d", "", cond).strip()
        return dict(zip(S, [year, model, cfg, service, action, "", "", "", "", note(notes), std, page, "", "", f"{words} ({cond_words})" if cond_words else words]))
    return dict(zip(S, [year, model, cfg, service, action, fmt(miles), fmt(months), fmt(rep_miles if rep_miles else miles), fmt(rep_months if rep_months else months), said, std, page, "", text, ""]))

def year_in(text):
    m = re.match(r"\s*((?:\d\s?){4})", text or "")
    return re.sub(r"\s", "", m.group(1)) if m else ""

# ---------- sheets whose values are prose (Acura, Audi, Jaguar, Land Rover) ----------

def prose(make, sheets):
    fluids, services = [], []
    def where(r):
        """[(year, model)]; a blank model is every model of that year"""
        years = years_in(first(r, "Model year or scope", "Model year"))
        raw = first(r, "Model")
        names, _ = models_in(make, raw)
        models = names or ([""] if re.fullmatch(r"all( models)?", raw, re.I) else [raw])
        return [(y, m) for y in years for m in models if y]
    for name in ("Fluid specs", "Service intervals", "Fluid supplement", "OEM roster additions"):
        for r in rows_of(sheets, name):
            component = first(r, "Component", "System")
            what, value = first(r, "Specification or action", "Field"), first(r, "OEM value or timing", "OEM value")
            scope = first(r, "Applicability", "Applies to")
            raw_model = first(r, "Model")
            variant = scope if not MODELS.get(make) or re.fullmatch(r"all( models)?", raw_model, re.I) else f"{raw_model}; {scope}".strip("; ")
            std = status(first(r, "Status"))
            page, notes = first(r, "Source locator"), first(r, "Notes")
            if not component: continue
            timed = name == "Service intervals" or re.search(r"schedule|interval", what, re.I)
            for year, model in where(r):
                if timed:
                    severe = bool(re.match(r"severe", what, re.I) or re.search(r"\bsevere\b", scope, re.I))
                    action = action_of(re.sub(r"^severe\s+", "", what, flags=re.I)) if not re.search(r"schedule|interval|maintenance$", what, re.I) else "Replace"
                    if re.search(r"max$", what, re.I): action = what  # a visit frequency, not a replacement
                    row = dict(zip(S, [year, model, config(variant, variant, make=make, model=model), component, action, "", "", "", "", note(what if action != what else "", notes), std, page, "", "" if severe else value, value if severe else ""]))
                    services.append(row)
                    continue
                qt = None
                if re.search(r"engine oil", component, re.I) and re.search(r"with.?filter", what, re.I) and not re.search(r"without", what, re.I):
                    qts = re.findall(r"(\d+(?:\.\d+)?)\s*(?:US\s*)?qt\b", value, re.I)
                    if len(set(qts)) == 1: qt = float(qts[0])
                fluids.append(dict(zip(F, [year, model, config(variant, variant, make=make, model=model), component, dashed(value), fmt(qt), what, std, page, "", note(notes)])))
    wide = [r for r in fluids + services if not r["Model"]]
    return [r for r in fluids if r["Model"]], [r for r in services if r["Model"]], wide

# ---------- the EV makes: Model, From year, Through year ----------

def ev_makes(make, sheets):
    fluids, services = [], []
    span = lambda r: [str(y) for y in range(int(r["From year"]), int(r["Through year"]) + 1)] if r.get("From year", "").isdigit() and r.get("Through year", "").isdigit() else []
    for r in rows_of(sheets, "Fluid specs"):
        basis = first(r, "Quantity basis")
        std = "OEM documented" if re.match(r"oem", basis, re.I) or first(r, "OEM specification") else "Reference only"
        for y in span(r):
            fluids.append(dict(zip(F, [y, r["Model"], config(first(r, "Applicability"), make=make, model=r["Model"]), first(r, "System"), first(r, "OEM specification"), "", basis, std, first(r, "Source section"), first(r, "OEM quantity or method"), note(first(r, "Notes"))])))
    for r in rows_of(sheets, "Service intervals"):
        words = first(r, "Action and timing")
        action = "No scheduled replacement" if re.match(r"no (routine|periodic)", words, re.I) else "Inspect" if re.search(r"inspect|check", words, re.I) and not re.search(r"replace", words, re.I) else "See schedule"
        for y in span(r):
            services.append(dict(zip(S, [y, r["Model"], config(first(r, "Applicability"), make=make, model=r["Model"]), first(r, "Service item"), action, "", "", "", "", note(first(r, "Notes")), "OEM documented", first(r, "Source section"), "", words, ""])))
    return fluids, services, []

# ---------- the 2026 Toyota project workbook: a draft ----------

def toyota_draft(sheets):
    """Every record in it is marked a research draft, so every row comes in
    unverified: shown, never used. `Draft` tells the converter to keep these
    only for models the verified research doesn't already have."""
    def table(name, key):
        rows = sheets.get(name) or []
        at = next((i for i, r in enumerate(rows) if key in r), None)
        if at is None: return []
        head = rows[at]
        return [dict(zip(head, r + [""] * (len(head) - len(r)))) for r in rows[at + 1:] if any(r)]
    col = lambda r, start: next((v for k, v in r.items() if k.startswith(start)), "").strip()
    gone = lambda v: bool(re.match(r"n/?a\b", v or "", re.I))
    fluids, services, cfg_of = [], [], {}
    for r in table("FLUID RESEARCH", "Record ID"):
        year, model = r.get("Year", "").strip(), r.get("Model", "").strip()
        if not re.fullmatch(r"\d{4}", year) or not model: continue
        electric = re.search(r"\bBEV\b|battery electric|fuel cell|\bFCEV\b|hydrogen", f"{r.get('Fuel type', '')} {r.get('Powertrain', '')}", re.I)
        cfg = config(f"{r.get('Powertrain', '')} {col(r, 'Engine displacement')}".strip(), "battery electric motor" if electric else f"{col(r, 'Engine displacement')} {r.get('Fuel type', '')}", col(r, "Transmission model"), r.get("Drivetrain", ""))
        cfg_of[r["Record ID"]] = (year, model, cfg)
        why = note(col(r, "Research status"), col(r, "Verified differences"))
        page = col(r, "Manual page or section")
        def add(component, spec, qt="", basis="", published=""):
            if not (spec or qt or published): return
            na = gone(spec)
            fluids.append(dict(zip(F, [year, model, cfg, component, "" if na else dashed(spec), "" if na or num(qt) is None else qt, basis, "Not applicable" if na else "Unverified", page, published, "" if na else why])))
        add("Engine oil", f"{col(r, 'Engine oil SAE viscosity')}; {col(r, 'Engine oil OEM')}".strip("; "), col(r, "Engine oil with filter"), "With filter")
        if num(col(r, "Engine oil without filter")) is not None: add("Engine oil", col(r, "Engine oil SAE viscosity"), col(r, "Engine oil without filter"), "Change without filter")
        ref = col(r, "Transmission OEM reference")
        add("Transmission fluid", col(r, "Transmission fluid OEM spec"), col(r, "Transmission drain/refill"), "Drain and refill" if col(r, "Transmission drain/refill") else "", f"{ref} US qt (reference)" if num(ref) is not None else "")
        add("Power steering fluid", col(r, "Power steering fluid spec") if not re.search(r"\bEPS\b|electric", col(r, "Power steering system"), re.I) else "N/A", published=col(r, "Power steering capacity"))
        add("Brake fluid", col(r, "Brake fluid specification"))
        for part, start in (("Front differential", "Front differential"), ("Rear differential", "Rear differential"), ("Transfer case", "Transfer case")):
            cap = col(r, f"{start} published capacity")
            add(part, col(r, f"{start} oil spec") or col(r, f"{start} fluid spec"), published=f"{cap} US qt (published)" if num(cap) is not None else "")
    for r in table("INTERVAL RULES", "Record ID"):
        if r.get("Record ID") not in cfg_of: continue
        year, model, cfg = cfg_of[r["Record ID"]]
        shown = r.get("Displayed interval", "").strip()
        if gone(shown) or not r.get("Service name", "").strip(): continue
        services.append(dict(zip(S, [year, model, cfg, r["Service name"].strip(), r.get("Action", "").strip(), "", "", "", "", note(r.get("Usage trigger", ""), r.get("Notes", ""), r.get("Evidence class", "")), "Unverified", "", "", shown, ""])))
    for r in fluids + services: r["Draft"] = True
    return fluids, services, []

# ---------- one workbook ----------

def normalize(make, path, sheets):
    """(fluid rows, interval rows, year-wide rows) in the standard shape.
    Year-wide rows have no model: the caller gives them to every model the
    research has for that year, less any the row excepts (a Subaru schedule
    covers all that year's vehicles; a VW row for "ICE" leaves out the ID.4)."""
    if "FLUID RESEARCH" in sheets: return toyota_draft(sheets)
    head = lambda name: (sheets.get(name) or [[]])[0]
    if "OEM value or timing" in head("Fluid specs") or "Fluid supplement" in sheets: return prose(make, sheets)
    if "From year" in head("Fluid specs"): return ev_makes(make, sheets)

    file_year = (re.search(r"_(20\d\d)\.xlsx$", path) or [None, ""])[1]
    def mazda(name):
        m = re.sub(r"^mazda\s+(?=\S)", "", name, flags=re.I)
        m = re.sub(r"^mazda(?=\d)", "Mazda", m, flags=re.I)
        fixed = {"cx-50 hybrid": "CX-50 Hybrid", "cx-70 phev": "CX-70 PHEV", "cx-90 phev": "CX-90 PHEV", "mx-5 miata": "MX-5 Miata", "mx-5 miata rf": "MX-5 Miata RF"}
        m = fixed.get(m.lower(), m)
        body = re.match(r"(Mazda3)\s+(Sedan|Hatchback|4-Door|5-Door)$", m, re.I)
        if body: return "Mazda3", {"4-door": "Sedan", "5-door": "Hatchback"}.get(body.group(2).lower(), body.group(2).title())
        if m == "MX-5 Miata RF": return "MX-5 Miata", "RF"
        return m, ""
    def places(r):
        """Where a row belongs: [(year, model, body, except)]"""
        scope = first(r, "Applies to", "Scope", "Configuration")
        years = years_in(first(r, "Model year", "Model-year scope")) or ([file_year] if file_year else []) or years_in(scope)
        named = first(r, "Model", "Official selector model")
        if named:
            model, body = mazda(named) if make == "Mazda" else (named, "")
            # "S70; V70 as covered by ..." names more than one
            many, _ = models_in(make, named) if MODELS.get(make) else ([], [])
            return [(y, m, body, None) for y in years for m in (many or [model])]
        models, excepted = models_in(make, scope)
        if models: return [(y, m, "", None) for y in years for m in models]
        return [(y, "", "", excepted) for y in years]
    fluids, services = [], []
    for name, oil in (("Fluid specs", False), ("Selected fluid specs", False), ("EV fluids", False), ("Engine oil with filter", True), ("ICE engine oil", True)):
        fluids += fluid_rows(make, places, rows_of(sheets, name), oil_sheet=oil, default_status="Verified with-filter service amount" if make == "Mazda" and oil else "")
    # specs with no amounts, one per model and component (Mazda)
    fluids += fluid_rows(make, places, rows_of(sheets, "OEM fluid references"), default_status="Verified specification")
    # a sheet the research itself sets apart as reference only (GM owner-manual capacities): shown, never used,
    # and only where the verified sheet says nothing about that model's component
    have = {(r["Year"], r["Model"], r["Component"].lower()) for r in fluids}
    for r in fluid_rows(make, places, rows_of(sheets, "OEM reference only")):
        if (r["Year"], r["Model"], r["Component"].lower()) in have: continue
        if r["US qt"]: r["Published capacity"], r["US qt"] = r["Published capacity"] or f"{r['US qt']} US qt (reference)", ""
        if r["Status"] == "OEM documented" and r["Published capacity"]: r["Status"] = "Reference only"
        fluids.append(r)

    for name in ("Service intervals", "Additional schedules", "EV service intervals"):
        for r in rows_of(sheets, name):
            service = first(r, "Service item", "Item", "Component", "System")
            cond = first(r, "Conditions", "Condition", "Schedule", "Maintenance condition", "Duty")
            notes = first(r, "Notes", "Conditions and timing")
            if not service: continue
            scope = first(r, "Applicability", "Applies to", "Configuration scope", "Application scope", "Scope", "Configuration")
            code = first(r, "Hardware code")
            for year, model, body, excepted in places(r):
                if not year: continue
                variant = re.sub(r"^\s*(?:\d\s?){4}\s*(MY|my)?\s*", "", scope) if not model and "Model" not in r else scope
                if body: variant = f"{body} {variant}".strip()
                if code: variant = f"{variant} [{code}]".strip()
                cfg = config(variant or "All", first(r, "Engine") or variant, make=make, model=model)
                if "Timing" in r or "Recommendation" in r:
                    # the interval in words (Lincoln, Mercury, Saab)
                    timing = first(r, "Timing", "Recommendation")
                    std = "Unverified" if "Recommendation" in r else "OEM documented"
                    why = first(r, "Status and scope")
                    if is_severe(cond): row = dict(zip(S, [year, model, cfg, service, "Replace", "", "", "", "", note(notes, why), std, first(r, "Source locator"), "", "", f"{timing} ({re.sub(r'[0-9]', '', cond).strip()})"]))
                    else: row = dict(zip(S, [year, model, cfg, service, "Replace", "", "", "", "", note(cond if not re.match(r"normal$", cond, re.I) else "", notes, why), std, first(r, "Source locator"), "", timing, ""]))
                elif "Miles or checkpoint" in r:
                    # one point on a chart, which the research says not to read as a recurring interval (Suzuki)
                    at = ", ".join(x for x in [f"{r['Miles or checkpoint']} mi" if r["Miles or checkpoint"] else "", f"{r['Months']} months" if r.get("Months") else ""] if x)
                    row = dict(zip(S, [year, model, cfg, service, action_of(first(r, "Action")), "", "", "", "", note(cond, notes), status(first(r, "Status")), "", "", f"Chart point: {at}" if at else "", ""]))
                else:
                    miles, months = num(first(r, "First miles", "Miles")), num(first(r, "First months", "Months"))
                    row = interval_row(year, model, cfg, service, first(r, "Action"), miles, months, num(first(r, "Repeat miles", "Repeat miles after first")), num(r.get("Repeat months")), cond, first(r, "Status"), notes, first(r, "Source page"))
                if excepted: row["Except"] = excepted
                services.append(row)
    wide = [r for r in fluids + services if not r["Model"]]
    return [r for r in fluids if r["Model"]], [r for r in services if r["Model"]], wide
