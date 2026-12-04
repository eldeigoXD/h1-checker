"""
sync_qa_knowledge.py
====================
Reads your QA Tool's proven automotive dictionaries directly from `app.py`
(via AST — read-only, never imports/starts Flask!) + `image_bank.db`,
and exports clean JSON snapshots for `composer_page_builder/vercel/api/`.

Run anytime you add new makes/models/trims/images to your QA Tool!
"""

import ast
import json
import sqlite3
from pathlib import Path
from urllib.parse import unquote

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


def extract_qa_dicts_from_app() -> dict:
    source = APP_PY.read_text(encoding="utf-8")
    tree = ast.parse(source)
    extracted = {}
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id in TARGET_DICTS:
                    extracted[target.id] = ast.literal_eval(node.value)
    return extracted


def extract_pattern_models() -> dict:
    """Extracts any extra model values seen in real Dealer.com inventory_patterns.json."""
    extra = {}
    if not INV_PATTERNS.exists():
        return extra
    try:
        data = json.loads(INV_PATTERNS.read_text(encoding="utf-8"))
        from urllib.parse import urlparse, parse_qs
        for _domain, paths in data.items():
            if not isinstance(paths, dict):
                continue
            for _path, filter_url in paths.items():
                if not isinstance(filter_url, str) or "model=" not in filter_url:
                    continue
                qs = parse_qs(urlparse(filter_url).query)
                for m in qs.get("model", []):
                    clean = unquote(m).strip()
                    if len(clean) >= 3:
                        extra[clean.lower()] = clean
    except Exception as e:
        print(f"[WARN] Could not parse inventory_patterns.json: {e}")
    return extra


def export_image_bank_snapshot() -> int:
    if not IMAGE_BANK_DB.exists():
        return 0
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
        out.append({
            "y": (y or "").strip(),
            "mk": (mk or "").strip(),
            "md": "" if (md or "").strip().lower() == "unknown" else (md or "").strip(),
            "c": (cond or "general").strip().lower(),
            "cat": (cat or "general").strip().lower(),
            "u": url.strip()
        })
    dest = OUT_DIR / "image_bank_snapshot.json"
    dest.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    return len(out)


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    qa_dicts = extract_qa_dicts_from_app()
    pattern_models = extract_pattern_models()

    # Decode %20 in values for readable display + keep exact DDC param mapping
    clean_models = {}
    for slug, ddc_val in qa_dicts.get("LOCAL_MODELS", {}).items():
        clean_models[slug.lower()] = {
            "label": unquote(ddc_val),
            "param": ddc_val
        }
    for slug, label in pattern_models.items():
        if slug not in clean_models:
            clean_models[slug] = {
                "label": label,
                "param": label.replace(" ", "%20")
            }

    snapshot = {
        "source": "QA Tool (app.py + inventory_patterns.json)",
        "makes": {k.lower(): {"label": unquote(v), "param": v} for k, v in qa_dicts.get("LOCAL_MAKES", {}).items()},
        "models": clean_models,
        "body_styles": {k.lower(): {"label": unquote(v), "param": v} for k, v in qa_dicts.get("LOCAL_BODY_STYLES", {}).items()},
        "trims": {k.lower(): {"label": unquote(v), "param": v} for k, v in qa_dicts.get("LOCAL_TRIMS", {}).items()},
        "fuel_types": {k.lower(): {"label": unquote(v), "param": v} for k, v in qa_dicts.get("LOCAL_FUEL_TYPES", {}).items()},
    }

    dest = OUT_DIR / "qa_knowledge_snapshot.json"
    dest.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False), encoding="utf-8")
    img_count = export_image_bank_snapshot()

    print(f"[OK] QA Knowledge synced -> {dest}")
    print(f"     Makes: {len(snapshot['makes'])} | Models: {len(snapshot['models'])} | Body Styles: {len(snapshot['body_styles'])} | Trims: {len(snapshot['trims'])} | Fuel Types: {len(snapshot['fuel_types'])}")
    print(f"[OK] Image Bank synced -> {img_count} images")


if __name__ == "__main__":
    main()
