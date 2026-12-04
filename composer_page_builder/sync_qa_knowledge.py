"""
sync_qa_knowledge.py
====================
Reads your QA Tool's proven automotive dictionaries directly from `app.py`
(via AST + section comments for brand ownership — read-only, never imports Flask!)
+ `inventory_patterns.json` + `image_bank.db`, and exports clean JSON snapshots
for `composer_page_builder/vercel/api/`.
"""

import ast
import json
import re
import sqlite3
from pathlib import Path
from urllib.parse import unquote, urlparse, parse_qs

ROOT_DIR = Path(__file__).resolve().parent.parent
APP_PY = ROOT_DIR / "app.py"
IMAGE_BANK_DB = ROOT_DIR / "image_bank.db"
INV_PATTERNS = ROOT_DIR / "inventory_patterns.json"
OUT_DIR = Path(__file__).resolve().parent / "vercel" / "api"

TARGET_DICTS = {
    "LOCAL_MODELS",
    "LOCAL_MAKES",
    "LOCAL_BODY_STYLES",
    "LOCAL_TRIMS",
    "LOCAL_FUEL_TYPES",
    "LOCAL_MERCEDES_CLASSES",
}

COMMENT_BRAND_MAP = {
    "ford": ["Ford"],
    "chevy / gmc": ["Chevrolet", "GMC"],
    "chevrolet": ["Chevrolet"],
    "gmc": ["GMC"],
    "buick": ["Buick"],
    "jeep / ram / dodge": ["Jeep", "Ram", "Dodge", "Chrysler"],
    "cadillac": ["Cadillac", "Jeep", "Ram", "Dodge", "Chrysler"],
    "toyota": ["Toyota"],
    "honda": ["Honda"],
    "hyundai": ["Hyundai"],
    "kia": ["Kia"],
    "nissan": ["Nissan"],
    "subaru": ["Subaru"],
    "acura": ["Acura"],
    "lincoln / mercedes / bmw / lexus / cadillac": ["Lincoln", "Cadillac"],
    "lexus": ["Lexus"],
    "luxury": ["Rolls-Royce"],
    "mazda": ["Mazda"],
    "genesis": ["Genesis"],
    "volkswagen": ["Volkswagen"],
    "volvo": ["Volvo"],
    "audi": ["Audi"],
    "mercedes-benz": ["Mercedes-Benz", "Alfa Romeo"],
    "mitsubishi": ["Mitsubishi"],
}


def extract_qa_dicts_from_app() -> tuple[dict, dict]:
    source = APP_PY.read_text(encoding="utf-8")
    lines = source.splitlines()
    tree = ast.parse(source)
    extracted = {}
    model_brands = {}

    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id in TARGET_DICTS:
                    extracted[target.id] = ast.literal_eval(node.value)
                    if target.id == "LOCAL_MODELS":
                        # Parse brand section comments inside LOCAL_MODELS block
                        curr_brands = []
                        for ln in lines[node.lineno - 1:node.end_lineno]:
                            s = ln.strip()
                            if s.startswith("#"):
                                hdr = s.lstrip("#").strip().lower()
                                if hdr in COMMENT_BRAND_MAP:
                                    curr_brands = COMMENT_BRAND_MAP[hdr]
                            else:
                                for m in re.finditer(r"'([^']+)'\s*:\s*'[^']+'", s):
                                    k = m.group(1).lower()
                                    if curr_brands:
                                        model_brands[k] = list(curr_brands)
    return extracted, model_brands


def extract_pattern_models() -> tuple[dict, dict]:
    """Extracts extra models AND brand ownership seen in real Dealer.com inventory_patterns.json."""
    extra = {}
    brands = {}
    if not INV_PATTERNS.exists():
        return extra, brands
    try:
        data = json.loads(INV_PATTERNS.read_text(encoding="utf-8"))
        for _domain, paths in data.items():
            if not isinstance(paths, dict):
                continue
            for _path, filter_url in paths.items():
                if not isinstance(filter_url, str) or "model=" not in filter_url:
                    continue
                qs = parse_qs(urlparse(filter_url).query)
                makes = [unquote(mk).strip() for mk in qs.get("make", []) if mk.strip()]
                for m in qs.get("model", []):
                    clean = unquote(m).strip()
                    if len(clean) >= 3:
                        key = clean.lower()
                        extra[key] = clean
                        if makes:
                            brands.setdefault(key, set()).update(makes)
    except Exception as e:
        print(f"[WARN] Could not parse inventory_patterns.json: {e}")
    return extra, {k: sorted(v) for k, v in brands.items()}


SEMANTIC_TAG_PATTERNS = [
    ("performance", r"\b(performance|horsepower|torque|engine|powertrain|acceleration|handling|dynamic)\b"),
    ("capability", r"\b(capability|capabilities|capable|heavy[-\s]?duty|workhorse|strength|tough|hauling|haul)\b"),
    ("towing", r"\b(towing|tow|trailering|trailer|pro trailer|hitch|payload|gooseneck|fifth[-\s]?wheel)\b"),
    ("off-road", r"\b(off[-\s]?road|tremor|raptor|trd|trail\s*boss|at4|rubicon|badlands|wildtrak|z71|skid\s*plate|4x4|4wd|all[-\s]?terrain)\b"),
    ("interior", r"\b(interior|cabin|inside|cockpit|upholstery|dashboard|console|headroom|legroom)\b"),
    ("seating", r"\b(seat|seats|seating|leather|heated\s*seats|ventilated|captain|third[-\s]?row|3rd[-\s]?row|comfort|comfortable)\b"),
    ("cargo", r"\b(cargo|storage|spacious|versatile|versatility|fold[-\s]?flat|trunk|liftgate|passenger\s*volume)\b"),
    ("bed", r"\b(bed|truck\s*bed|short[-\s]?box|long[-\s]?box|short\s*bed|box\s*lights|tailgate|loading\s*ramps|cargo\s*box)\b"),
    ("technology", r"\b(technology|tech|state[-\s]?of[-\s]?the[-\s]?art|digital|connected|connectivity|innovation|smart)\b"),
    ("infotainment", r"\b(infotainment|touchscreen|sync|uconnect|carplay|android\s*auto|wi[-\s]?fi|hotspot|wireless\s*charging|bluetooth|voice\s*commands|audio|bose|bang\s*&\s*olufsen)\b"),
    ("safety", r"\b(safety|safe|safer|co[-\s]?pilot360|safety\s*sense|eyesight|blind[-\s]?spot|lane[-\s]?keep|collision|braking|camera|driver[-\s]?assist|guidance)\b"),
    ("exterior", r"\b(exterior|grille|wheels|headlights|led|taillights|styling|silhouette|appearance|aerodynamic|crew\s*cab|super\s*cab)\b"),
    ("trims", r"\b(trim|trims|package|packages|lineup|configuration|configurations|lariat|xlt|platinum|king\s*ranch|limited|denali|slt|rst|ltz)\b"),
    ("updates", r"\b(what's\s*new|new\s*for\s*202\d|updates|updated|redesigned|launches|all[-\s]?new)\b"),
    ("efficiency", r"\b(mpg|fuel\s*economy|efficient|efficiency|hybrid|phev|plug[-\s]?in|electric|ev\s*range)\b"),
    ("diesel", r"\b(diesel|power\s*stroke|duramax|cummins|turbo[-\s]?diesel)\b"),
    ("v8", r"\b(v8|7\.3[-\s]?liter|6\.7[-\s]?liter|5\.0[-\s]?liter|hemi)\b"),
    ("lifestyle", r"\b(lifestyle|adventure|family|road\s*trip|outdoor|explore|camping|weekend)\b"),
    ("service", r"\b(service\s*center|maintenance|oil\s*change|technician|fixed\s*ops|parts)\b"),
]


def extract_image_semantic_tags(mk: str, md: str, cat: str, url: str, sec_title: str, alt: str, text: str) -> list[str]:
    tags = []

    def add_tag(t: str):
        t_clean = t.strip().lower()
        if t_clean and t_clean not in tags:
            tags.append(t_clean)

    if cat and cat != "general":
        add_tag(cat)

    if md:
        add_tag(md)
        # Add concise base model token too (e.g. "F-350 Super Duty" -> "f-350", "super duty")
        md_low = md.lower()
        if "super duty" in md_low:
            base = md_low.replace("super duty", "").strip()
            if base:
                add_tag(base)
            add_tag("super duty")
            add_tag("truck")
            add_tag("capability")
        elif any(t in md_low for t in ("f-150", "silverado", "sierra", "ram ", "tundra", "tacoma", "colorado", "canyon", "ranger", "maverick", "ridgeline", "titan", "frontier", "gladiator")):
            for sub in ("1500", "2500", "3500"):
                if sub in md_low:
                    add_tag(sub)
            add_tag("truck")

    # Decode URL path hints (e.g. Crew Cab, Tremor, SUV, Truck, L01/I01/E01)
    url_decoded = unquote(url or "").lower()
    for body_tok in ("truck", "suv", "sedan", "coupe", "van", "crew cab", "4x4", "4wd", "awd"):
        if body_tok in url_decoded:
            add_tag(body_tok)

    focused_blob = f"{sec_title or ''} {alt or ''} {url_decoded}".lower()
    full_blob = f"{focused_blob} {(text or '')[:350]}".lower()

    # Priority 1: Semantic concepts in section_title / alt / URL
    for tag_name, pattern in SEMANTIC_TAG_PATTERNS:
        if re.search(pattern, focused_blob, re.I):
            add_tag(tag_name)

    # Priority 2: Semantic concepts in surrounding paragraph text (cap total tags at 9)
    if len(tags) < 8:
        for tag_name, pattern in SEMANTIC_TAG_PATTERNS:
            if len(tags) >= 9:
                break
            if tag_name not in tags and re.search(pattern, full_blob, re.I):
                add_tag(tag_name)

    return tags[:9]


def classify_image_source(url: str, surr_txt: str = "", sec_title: str = "") -> str:
    """
    Classifies each image into 3 strict quality/origin tiers:
      1. 'dbcreative' : Official Dealer.com DBCreative editorial photography (.jpg/.jpeg/.webp, NOT studio cutout -S01.png)
      2. 'id'         : Standard hashed dealer photo (pictures.dealer.com/.../*.jpg/.jpeg/.webp or full-res webdamdb .jpg)
      3. 'jellybean'  : Studio cutouts / transparent PNGs / ddc/vehicles perspective renders / 'illustration purposes only'
    """
    u_low = (url or "").strip().lower()
    base_url = u_low.split("?")[0]
    txt_low = f"{surr_txt or ''} {sec_title or ''}".lower()

    # Explicit jellybean / studio cutout signals
    if "ddc/vehicles/" in u_low or "/perspective/" in u_low:
        return "jellybean"
    if any(k in u_low for k in ("jellybean", "evox", "izmo", "cutout", "transparent", "220th_sm_")):
        return "jellybean"
    if "illustration purposes only" in txt_low:
        return "jellybean"

    # DBCreative: editorial JPG/WEBP = Tier 1 ('dbcreative'), whereas -S01.png studio cutouts = 'jellybean'
    if "dbcreative" in u_low:
        if base_url.endswith(".png") or re.search(r"-s0?\d+\.(?:png|webp)$", base_url):
            return "jellybean"
        return "dbcreative"

    # Non-DBCreative PNGs on pictures.dealer.com / webdamdb are overwhelmingly transparent jellybeans/trim cutouts
    if base_url.endswith(".png"):
        return "jellybean"

    return "id"


def export_image_bank_snapshot() -> tuple[int, dict]:
    model_to_makes = {}
    if not IMAGE_BANK_DB.exists():
        return 0, model_to_makes
    conn = sqlite3.connect(f"file:{IMAGE_BANK_DB}?mode=ro", uri=True)
    cur = conn.cursor()
    rows = cur.execute("""
        SELECT year, make, model, condition, category, image_url, use_count,
               section_title, alt_text, surrounding_text
        FROM image_assets
        WHERE image_url IS NOT NULL AND make IS NOT NULL AND make != '' AND make != 'unknown'
        ORDER BY use_count DESC
    """).fetchall()
    conn.close()

    out = []
    src_counts = {"dbcreative": 0, "id": 0, "jellybean": 0}
    for y, mk, md, cond, cat, url, _cnt, sec_title, alt_txt, surr_txt in rows:
        mk_c = (mk or "").strip()
        md_c = "" if (md or "").strip().lower() == "unknown" else (md or "").strip()
        cat_c = (cat or "general").strip().lower()
        if mk_c and md_c:
            model_to_makes.setdefault(md_c.lower(), set()).add(mk_c)
        sem_tags = extract_image_semantic_tags(mk_c, md_c, cat_c, url, sec_title, alt_txt, surr_txt)
        img_src = classify_image_source(url, surr_txt, sec_title)
        src_counts[img_src] = src_counts.get(img_src, 0) + 1
        entry = {
            "y": (y or "").strip(),
            "mk": mk_c,
            "md": md_c,
            "c": (cond or "general").strip().lower(),
            "cat": cat_c,
            "src": img_src,
            "t": sem_tags,
            "u": url.strip()
        }
        clean_st = re.sub(r"\s+", " ", (sec_title or "").split("|")[-1]).strip()
        if clean_st and len(clean_st) <= 65:
            entry["st"] = clean_st
        out.append(entry)
    dest = OUT_DIR / "image_bank_snapshot.json"
    dest.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"     Sources -> dbcreative: {src_counts['dbcreative']} | id (normal): {src_counts['id']} | jellybean: {src_counts['jellybean']}")
    return len(out), {k: sorted(v) for k, v in model_to_makes.items()}


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    qa_dicts, app_model_brands = extract_qa_dicts_from_app()
    pattern_models, pattern_brands = extract_pattern_models()
    img_count, img_brands = export_image_bank_snapshot()

    clean_models = {}
    for slug, ddc_val in qa_dicts.get("LOCAL_MODELS", {}).items():
        k = slug.lower()
        label = unquote(ddc_val)
        owned = set(app_model_brands.get(k, []))
        if k in pattern_brands:
            owned.update(pattern_brands[k])
        if label.lower() in img_brands:
            owned.update(img_brands[label.lower()])
        clean_models[k] = {
            "label": label,
            "param": ddc_val,
            "makes": sorted(owned)
        }

    for slug, label in pattern_models.items():
        if slug not in clean_models:
            owned = set(pattern_brands.get(slug, []))
            if label.lower() in img_brands:
                owned.update(img_brands[label.lower()])
            clean_models[slug] = {
                "label": label,
                "param": label.replace(" ", "%20"),
                "makes": sorted(owned)
            }

    # Ensure explicit full-name Super Duty aliases ("f-350 super duty" length 16 > "super duty" length 10)
    # so "Ford F-350 Super Duty" never matches generic "super duty" -> F-250SD first!
    for num in ("250", "350", "450"):
        full_key = f"f-{num} super duty"
        clean_models[full_key] = {
            "label": f"F-{num}SD",
            "param": f"F-{num}SD",
            "makes": ["Ford"]
        }

    snapshot = {
        "source": "QA Tool (app.py + inventory_patterns.json + image_bank.db)",
        "makes": {k.lower(): {"label": unquote(v), "param": v} for k, v in qa_dicts.get("LOCAL_MAKES", {}).items()},
        "models": clean_models,
        "body_styles": {k.lower(): {"label": unquote(v), "param": v} for k, v in qa_dicts.get("LOCAL_BODY_STYLES", {}).items()},
        "trims": {k.lower(): {"label": unquote(v), "param": v} for k, v in qa_dicts.get("LOCAL_TRIMS", {}).items()},
        "fuel_types": {k.lower(): {"label": unquote(v), "param": v} for k, v in qa_dicts.get("LOCAL_FUEL_TYPES", {}).items()},
    }

    dest = OUT_DIR / "qa_knowledge_snapshot.json"
    dest.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"[OK] QA Knowledge synced -> {dest}")
    print(f"     Makes: {len(snapshot['makes'])} | Models: {len(snapshot['models'])} | Body Styles: {len(snapshot['body_styles'])} | Trims: {len(snapshot['trims'])} | Fuel Types: {len(snapshot['fuel_types'])}")
    print(f"     Sample check -> tx makes: {snapshot['models'].get('tx', {}).get('makes')} | equinox makes: {snapshot['models'].get('equinox', {}).get('makes')} | rav4 makes: {snapshot['models'].get('rav4', {}).get('makes')}")
    print(f"[OK] Image Bank synced -> {img_count} images")


if __name__ == "__main__":
    main()
