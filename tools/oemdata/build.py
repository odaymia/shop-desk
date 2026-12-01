"""Turn manufacturer research workbooks into the data files the desk ships.

    python3 tools/oemdata/build.py --make Ford --out src/data/oem/ford.json <workbook.xlsx> [more.xlsx ...]
    python3 tools/oemdata/build.py --all "<folder of workbooks>"       # every make in makes.json
    python3 tools/oemdata/build.py "<workbook.xlsx>" src/data/oem/toyota.json --make Toyota   (older form)

The workbooks are the shop's own research from owner's manuals and the
manufacturer's maintenance guides, with these sheets (a make's years can be
spread over several workbooks; they are merged):

  Fluid specs        Year, <make> model, Configuration, Component,
                     Grade or OEM fluid spec, US qt, Volume basis, Status,
                     Page or section, Source URL [, Published capacity, Notes]
  Service intervals  Year, <make> model, Configuration, Service, OEM action,
                     First miles, First months, Repeat miles, Repeat months,
                     Use condition or notes, Status, Page or section, Source URL
                     [, Schedule code | Minder code, OEM interval,
                     Severe interval / condition]

Nothing is interpreted here. Rows are kept as written, including the
"not applicable" and "unverified" ones, since a blank is not a zero and a
reference capacity is not a refill amount; src/lib/oemData.js decides what
a row means and whether it applies to a given car. The one thing left out
is a row that says nothing at all: unverified, with no spec, amount,
interval or note of its own. Strings repeat a lot, so they go in one table
and rows hold indexes into it:

  { make, built, strings: [...],
    years: { "2015": { "Camry": {
      f: [[scope, component, spec, qt|null, basis, status, page, published, notes], ...],
      s: [[scope, service, action, firstMi, firstMo, repeatMi, repeatMo, notes, status, page,
           code, interval, severe], ...] } } } }

Source URLs stay in the workbook; the page or section reference is kept.
No third-party packages needed.
"""
import sys, re, json, zipfile, datetime
import xml.etree.ElementTree as ET

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"

def col_index(ref):
    n = 0
    for ch in re.match(r"[A-Z]+", ref).group(0): n = n * 26 + (ord(ch) - 64)
    return n - 1

def read_xlsx(path):
    """{ sheet name: [row, ...] }, each row a list of strings"""
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
            shared.append("".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])))
    target = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    out = {}
    for s in ET.fromstring(z.read("xl/workbook.xml")).find("m:sheets", NS):
        root = ET.fromstring(z.read("xl/" + target[s.get(REL)].lstrip("/").replace("xl/", "")))
        rows = []
        for r in root.iter("{%s}row" % NS["m"]):
            row = []
            for c in r.findall("m:c", NS):
                i = col_index(c.get("r")) if c.get("r") else len(row)
                while len(row) < i: row.append("")
                t, v = c.get("t"), c.find("m:v", NS)
                if t == "inlineStr": val = "".join(x.text or "" for x in c.iter("{%s}t" % NS["m"]))
                elif t == "s": val = shared[int(v.text)] if v is not None else ""
                else: val = v.text if v is not None and v.text is not None else ""
                row.append(val.strip())
            rows.append(row)
        out[s.get("name")] = rows
    return out

def table(sheets, name):
    rows = sheets.get(name)
    if not rows: sys.exit(f'no sheet named "{name}"')
    head = rows[0]
    return head, [dict(zip(head, r + [""] * (len(head) - len(r)))) for r in rows[1:] if any(r)]

def number(v):
    v = (v or "").strip()
    if not v: return None
    try: f = float(v)
    except ValueError: sys.exit(f"not a number: {v!r}")
    return int(f) if f == int(f) else round(f, 3)

SAYS_NOTHING = ("", "unverified")

def convert(make, workbooks, out):
    import os
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import adapters
    strings, index = [], {}
    def S(v):
        v = (v or "").strip()
        if v not in index:
            index[v] = len(strings); strings.append(v)
        return index[v]
    years, count, yearwide = {}, {"f": 0, "s": 0, "dropped": 0}, []
    g = lambda r, k: (r.get(k) or "").strip() if k else ""
    def slot(y, m, where):
        y, m = (y or "").strip(), (m or "").strip()
        if not re.fullmatch(r"\d{4}", y) or not m: sys.exit(f"row without a year and model in {where}: {y!r} {m!r}")
        return years.setdefault(y, {}).setdefault(m, {"f": [], "s": []})
    def add_fluid(r, model, where):
        if g(r, "Status").lower() in SAYS_NOTHING and not (g(r, "Grade or OEM fluid spec") or g(r, "US qt") or g(r, "Published capacity")):
            count["dropped"] += 1; return
        slot(r["Year"], model, where)["f"].append([S(r["Configuration"]), S(r["Component"]), S(r["Grade or OEM fluid spec"]), number(r["US qt"]), S(r["Volume basis"]), S(r["Status"]), S(r["Page or section"]), S(g(r, "Published capacity")), S(g(r, "Notes"))])
        count["f"] += 1
    def add_service(r, model, where, code=""):
        nums = [number(r[k]) for k in ("First miles", "First months", "Repeat miles", "Repeat months")]
        if g(r, "Status").lower() in SAYS_NOTHING and not (any(nums) or g(r, "OEM action") or g(r, "OEM interval") or g(r, "Severe interval / condition")):
            count["dropped"] += 1; return
        slot(r["Year"], model, where)["s"].append([S(r["Configuration"]), S(r["Service"]), S(r["OEM action"]), *nums, S(r["Use condition or notes"]), S(r["Status"]), S(r["Page or section"]), S(code), S(g(r, "OEM interval")), S(g(r, "Severe interval / condition"))])
        count["s"] += 1
    for wb in workbooks:
        sheets = read_xlsx(wb)
        head = (sheets.get("Fluid specs") or [[]])[0]
        if head[:1] == ["Year"] and "Configuration" in head:
            fh, fluids = table(sheets, "Fluid specs")
            sh, services = table(sheets, "Service intervals")
            model_col = next((h for h in fh if h.lower().endswith(" model")), None)
            if not model_col: sys.exit(f"no '<make> model' column in Fluid specs: {wb}")
            code_col = next((h for h in sh if h in ("Schedule code", "Minder code")), None)
            for r in fluids: add_fluid(r, r[model_col], wb)
            for r in services: add_service(r, r[model_col], wb, g(r, code_col))
        else:
            # another layout: read into the same shape (adapters.py)
            fluids, services, wide = adapters.normalize(make, wb, sheets)
            # a draft workbook only fills in models the research so far doesn't have
            had = {(y, m) for y, ms in years.items() for m in ms}
            base = lambda m: re.sub(r"\s+(Plug-in Hybrid|Hybrid|Prime|i-FORCE MAX)$", "", m)
            keep = lambda r: not (r.get("Draft") and ((r["Year"], r["Model"]) in had or (r["Year"], base(r["Model"])) in had))
            for r in fluids:
                if keep(r): add_fluid(r, r["Model"], wb)
            for r in services:
                if keep(r): add_service(r, r["Model"], wb)
            yearwide += wide
    # a row given for every vehicle of a model year goes to each model the research has for that year, less the ones it excepts
    for r in yearwide:
        for model in list(years.get(r["Year"], {})):
            if model in (r.get("Except") or []): continue
            (add_fluid if "Component" in r else add_service)(r, model, "year-wide row")
    nf, ns, dropped = count["f"], count["s"], count["dropped"]
    years = {y: {m: e for m, e in years[y].items() if e["f"] or e["s"]} for y in sorted(years)}
    years = {y: ms for y, ms in years.items() if ms}
    data = {"make": make, "built": datetime.date.today().isoformat(), "strings": strings, "years": years}
    with open(out, "w") as f: json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    n_models = sum(len(v) for v in years.values())
    print(f"wrote {os.path.basename(out)}: {nf} fluid rows, {ns} interval rows ({dropped} empty rows left out), {n_models} year/model entries, years {min(years)}-{max(years)} ({len(years)}), {len(strings)} strings")
    return {"make": make, "from": int(min(years)), "to": int(max(years))}

def main():
    import os
    argv = sys.argv[1:]
    def opt(name):
        nonlocal argv
        if name not in argv: return ""
        i = argv.index(name)
        v = argv[i + 1] if i + 1 < len(argv) else ""
        argv = argv[:i] + argv[i + 2:]
        return v
    here = os.path.dirname(os.path.abspath(__file__))
    root = opt("--all")
    if root:
        makes = json.load(open(os.path.join(here, "makes.json")))
        dest = os.path.join(here, "..", "..", "src", "data", "oem")
        cover = []
        only = opt("--only")
        for m in makes:
            if only and m["make"].lower() != only.lower(): continue
            books = [os.path.join(root, w) for w in m["workbooks"]]
            missing = [b for b in books if not os.path.exists(b)]
            if missing: sys.exit(f"missing workbook(s) for {m['make']}: {missing}")
            cover.append(convert(m["make"], books, os.path.join(dest, m["file"])))
        print("coverage (keep COVERAGE in src/lib/oemData.js in step):")
        for c in cover: print(f"  {c['make']}: {c['from']}-{c['to']}")
        return
    make, out = opt("--make"), opt("--out")
    args = [a for a in argv if not a.startswith("--")]
    if not out and len(args) == 2: args, out = [args[0]], args[1]
    if not make or not out or not args: sys.exit(__doc__)
    convert(make, args, out)

if __name__ == "__main__":
    main()
