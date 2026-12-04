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


def export_image_bank_snapshot() -> tuple[int, dict]:
    model_to_makes = {}
    if not IMAGE_BANK_DB.exists():
        return 0, model_to_makes
    conn = sqlite3.connect(f"file:{IMAGE_BANK_DB}?mode=ro", uri=True)
    cur = conn.cursor()
    rows = cur.execute("""
        SELECT year, make, model, condition, category, image_url, use_count
        FROM image_assets
        WHERE image_url IS NOT NULL AND make IS NOT NULL AND make != '' AND make != 'unknown'
        ORDER BY use_count DESC
    """).fetchall()
    conn.close()

    out = []
    for y, mk, md, cond, cat, url, _cnt in rows:
        mk_c = (mk or "").strip()
        md_c = "" if (md or "").strip().lower() == "unknown" else (md or "").strip()
        if mk_c and md_c:
            model_to_makes.setdefault(md_c.lower(), set()).add(mk_c)
        out.append({
            "y": (y or "").strip(),
            "mk": mk_c,
            "md": md_c,
            "c": (cond or "general").strip().lower(),
            "cat": (cat or "general").strip().lower(),
            "u": url.strip()
        })
    dest = OUT_DIR / "image_bank_snapshot.json"
    dest.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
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
