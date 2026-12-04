"""
pc_process_once.py
==================
One-Shot AI Processor on Home PC (NO infinite background loop!).
Run on demand when you want your local Ollama (qwen2.5:7b) + SQLite image_bank.db
to enrich a Build Plan queued on your Vercel Builder Portal.

Usage:
    python pc_process_once.py https://composer-builder.vercel.app
"""

import os
import sys
import json
import sqlite3
import requests
from pathlib import Path

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:7b")
SECRET_KEY = os.getenv("BUILDER_SECRET_KEY", "composer-builder-secret-2026")
ROOT_DIR = Path(__file__).resolve().parent.parent
IMAGE_BANK_DB = ROOT_DIR / "image_bank.db"


def ask_ollama_extract(raw_input: dict) -> dict:
    system_prompt = (
        "You are an expert automotive dealership web architect. "
        "Extract exact structured vehicle/inventory attributes from the page request. "
        "CRITICAL RULES:\n"
        "1. Page Title, Destination Path, and Instructions are the PRIMARY source of truth for condition, make, model, fuel_type, and body_style.\n"
        "2. Do NOT let a copy-paste brand typo in SEO Content override the make/condition from Title and Path. If SEO Content mentions a conflicting make, add a warning in 'warnings'.\n"
        "3. Strictly distinguish fuel_type:\n"
        "   - Use 'Hybrid' when ONLY Hybrid is requested (NEVER 'EV / Hybrid').\n"
        "   - Use 'Plug-In Hybrid' when PHEV / Plug-In Hybrid is requested.\n"
        "   - Use 'Electric' ONLY when EV / Electric is requested.\n"
        "   - Use 'Hybrid & EV' ONLY if BOTH Hybrid AND Electric/EV are explicitly requested in Title/Path.\n"
        "   - Use null if no special fuel/powertrain is requested.\n"
        "4. body_style is ONLY for physical vehicle type ('SUV', 'Truck', 'Sedan', 'Coupe', 'Van', 'Hatchback', or null). NEVER put 'Hybrid' or 'EV' inside body_style.\n"
        "5. Return ONLY valid JSON with real extracted values (NEVER literal words like 'Condition' or 'Make')."
    )

    prompt = f"""
Example 1:
Title: New 2026 Chevrolet Equinox For Sale
Path: /new-inventory/chevrolet-equinox.htm
Output:
{{"condition": "New", "year": "2026", "make": "Chevrolet", "model": "Equinox", "fuel_type": null, "body_style": "SUV", "max_price": null, "reasoning": ["Vehículo nuevo marca Chevrolet modelo Equinox (SUV) año 2026."], "warnings": []}}

Example 2:
Title: New Toyota Hybrid Inventory in Corpus Christi, TX
Path: /new-inventory/new-toyota-hybrid.htm
Output:
{{"condition": "New", "year": null, "make": "Toyota", "model": null, "fuel_type": "Hybrid", "body_style": null, "max_price": null, "reasoning": ["Inventario de vehículos nuevos Toyota exclusivamente Hybrid (sin EVs)."], "warnings": []}}

Now analyze this request:
Title: {raw_input.get('title', '')}
Path: {raw_input.get('path', '')}
Instructions: {raw_input.get('instructions', '')}
SEO Content snippet (secondary reference only, check for brand conflicts):
{(raw_input.get('seo_content', '') or '')[:600]}

Respond ONLY with valid JSON matching the schema above.
"""
    try:
        resp = requests.post(
            f"{OLLAMA_URL}/api/generate",
            json={
                "model": OLLAMA_MODEL,
                "system": system_prompt,
                "prompt": prompt,
                "format": "json",
                "stream": False,
                "options": {"temperature": 0.0}
            },
            timeout=45
        )
        resp.raise_for_status()
        txt = resp.json().get("response", "").strip()
        return json.loads(txt)
    except Exception as e:
        print(f"[WARN] Ollama no disponible o fallo ({e}). Se usara analisis base.")
        return {}


def query_local_image_bank(make: str, model: str, year: str, condition: str, fuel_type: str = None, limit: int = 12) -> list:
    if not IMAGE_BANK_DB.exists():
        print(f"[WARN] No se encontro {IMAGE_BANK_DB}")
        return []
    conn = sqlite3.connect(f"file:{IMAGE_BANK_DB}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    rows = cur.execute(
        "SELECT year, make, model, condition, category, image_url, use_count FROM image_assets WHERE image_url IS NOT NULL"
    ).fetchall()
    conn.close()

    mk_low = (make or "").lower()
    md_low = (model or "").lower()
    yr_str = str(year or "")
    cond_low = (condition or "").lower()
    fuel_low = (fuel_type or "").lower()

    scored = []
    for r in rows:
        score = 0
        r_mk = (r["make"] or "").lower()
        r_md = (r["model"] or "").lower()
        r_yr = str(r["year"] or "")
        r_c = (r["condition"] or "").lower()
        r_u = (r["image_url"] or "").lower()

        if mk_low:
            if r_mk != mk_low:
                continue
            score += 40
        if md_low:
            if r_md == md_low:
                score += 60
            elif r_md and (md_low in r_md or r_md in md_low):
                score += 40
            elif md_low.replace(" ", "") in r_u or md_low.replace(" ", "-") in r_u:
                score += 35
        if fuel_low:
            if "hybrid" in fuel_low and any(k in r_u or k in r_md for k in ["hybrid", "prius", "rav4", "camry", "sienna", "highlander", "corolla", "crown"]):
                score += 25
            elif "electric" in fuel_low and any(k in r_u or k in r_md for k in ["ev", "electric", "bz4x", "ioniq", "mach-e", "lightning", "lyriq"]):
                score += 25
        if yr_str and r_yr == yr_str:
            score += 20
        if cond_low and cond_low != "general" and r_c == cond_low:
            score += 10

        if score >= 40:
            scored.append({
                "url": r["image_url"],
                "year": r["year"] or "",
                "make": r["make"] or "",
                "model": "" if r_md == "unknown" else (r["model"] or ""),
                "condition": r["condition"] or "general",
                "category": r["category"] or "general",
                "score": score
            })

    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:limit]


def clean_val(v):
    if v in (None, "", "null", "None", "N/A", "Condition", "Make", "Model", "Body Style"):
        return None
    return v


def main():
    vercel_url = (sys.argv[1] if len(sys.argv) > 1 else os.getenv("BUILDER_VERCEL_URL", "https://composer-builder.vercel.app")).strip().rstrip("/")
    if not vercel_url:
        vercel_url = input("Ingresa la URL de tu Vercel Builder Portal (ej. https://composer-builder.vercel.app): ").strip().rstrip("/")
    if not vercel_url:
        print("[ERROR] URL vacia.")
        return

    headers = {"X-Worker-Secret": SECRET_KEY, "Content-Type": "application/json"}
    print(f"[*] Consultando request pendiente en {vercel_url}...")
    r = requests.get(f"{vercel_url}/api/pc/pending", headers=headers, timeout=15)
    if r.status_code != 200:
        print(f"[ERROR] HTTP {r.status_code}: {r.text}")
        return

    pending = r.json().get("pending")
    if not pending:
        print("[OK] No hay ningun request en cola para refinar en PC.")
        return

    raw_input = pending.get("raw_input", {})
    plan = pending.get("base_plan", {})
    criteria = plan.get("criteria", {})
    print(f"[*] Base QA Knowledge ya detecto: {criteria.get('tags', [])}")
    print(f"[*] Consultando Ollama ({OLLAMA_MODEL}) solo para complementar huecos y detectar alertas...")

    ai = ask_ollama_extract(raw_input)

    if ai:
        # QA Tool dictionaries (LOCAL_MAKES, LOCAL_MODELS, LOCAL_FUEL_TYPES, LOCAL_BODY_STYLES) are trusted FIRST.
        # Ollama ONLY fills missing fields (None) or adds warnings/reasoning — ZERO training needed!
        if not criteria.get("condition") or criteria.get("condition") == "General":
            cond = clean_val(ai.get("condition"))
            if cond in ("New", "Used", "Certified"):
                criteria["condition"] = cond
        if not criteria.get("year"):
            yr = clean_val(ai.get("year"))
            if yr:
                criteria["year"] = str(yr)
        if not criteria.get("make"):
            mk = clean_val(ai.get("make"))
            if mk:
                criteria["make"] = mk
        if not criteria.get("model"):
            criteria["model"] = clean_val(ai.get("model"))
        if not criteria.get("fuel_type"):
            criteria["fuel_type"] = clean_val(ai.get("fuel_type"))
        if not criteria.get("body_style"):
            bs = clean_val(ai.get("body_style"))
            if bs and not any(k in str(bs).lower() for k in ["hybrid", "ev", "electric"]):
                criteria["body_style"] = bs
        if not criteria.get("max_price"):
            criteria["max_price"] = clean_val(ai.get("max_price"))

        reasons = list(criteria.get("reasoning") or [])
        if isinstance(ai.get("warnings"), list):
            for w in ai["warnings"]:
                if w and not any(w.lower() in r.lower() for r in reasons):
                    reasons.append(f"⚠️ Ollama QA: {w}")
        reasons.append(f"Verificado en tu PC con QA Engine + Ollama ({OLLAMA_MODEL}).")
        criteria["reasoning"] = reasons

    # Deterministically build clean tags from the real extracted values (never placeholders!)
    tags = []
    if criteria.get("condition") and criteria["condition"] != "General":
        tags.append(criteria["condition"])
    if criteria.get("year"):
        tags.append(str(criteria["year"]))
    if criteria.get("make"):
        tags.append(criteria["make"])
    if criteria.get("model"):
        tags.append(criteria["model"])
    if criteria.get("fuel_type"):
        tags.append(criteria["fuel_type"])
    if criteria.get("body_style"):
        tags.append(criteria["body_style"])
    if criteria.get("max_price"):
        tags.append(f"Under ${int(criteria['max_price']):,}")
    criteria["tags"] = tags

    # Update Media Library folder & Inventory Filter URL with refined criteria
    media_year = "2027" if str(criteria.get("year") or "") == "2027" else "2026"
    criteria["media_library_year"] = media_year
    folder_title = plan.get("page", {}).get("title") or "Landing Page"
    criteria["media_library_folder"] = f"Managed Services › {media_year} › Landing Pages › {folder_title}"

    cond = criteria.get("condition", "General")
    inv_base = (
        "/new-inventory/index.htm" if cond == "New"
        else "/used-inventory/index.htm" if cond == "Used"
        else "/certified-inventory/index.htm" if cond == "Certified"
        else "/all-inventory/index.htm"
    )
    params = []
    if criteria.get("make"):
        params.append(f"make={requests.utils.quote(str(criteria['make']))}")
    if criteria.get("model"):
        params.append(f"model={requests.utils.quote(str(criteria['model']))}")
    if criteria.get("fuel_type") == "Hybrid":
        params.append("normalFuelType=Hybrid")
    elif criteria.get("fuel_type") == "Plug-In Hybrid":
        params.append("normalFuelType=Plug-in+Hybrid")
    elif criteria.get("fuel_type") == "Electric":
        params.append("normalFuelType=Electric")
    if not criteria.get("model") and criteria.get("body_style"):
        params.append(f"normalBodyStyle={requests.utils.quote(str(criteria['body_style']))}")
    if criteria.get("max_price"):
        params.append(f"internetPrice=1-{int(criteria['max_price'])}")
    criteria["inventory_filter_url"] = f"{inv_base}?{'&'.join(params)}" if params else inv_base
    plan["criteria"] = criteria

    print(f"[OK] Etiquetas Ollama: {criteria['tags']}")
    print(f"[OK] Inventario filtrado: {criteria['inventory_filter_url']}")

    # Query local SQLite image_bank.db
    print(f"[*] Buscando imagenes en image_bank.db para {criteria.get('make')} {criteria.get('model') or ''} {criteria.get('fuel_type') or ''}...")
    imgs = query_local_image_bank(
        criteria.get("make"),
        criteria.get("model"),
        criteria.get("year"),
        cond,
        criteria.get("fuel_type")
    )
    if imgs:
        plan["matched_images"] = imgs
        plan["selected_images"] = [i["url"] for i in imgs[:3]]
        print(f"[OK] {len(imgs)} imagenes encontradas en image_bank.db.")

    # Push enriched plan back to Vercel
    print("[*] Enviando Build Plan enriquecido a Vercel...")
    r_done = requests.post(
        f"{vercel_url}/api/pc/complete",
        headers=headers,
        json={"plan": plan, "auto_ready": True},
        timeout=20
    )
    if r_done.status_code == 200:
        print("[OK] ¡Listo! Plan enriquecido con Ollama y publicado para tu VDI.")
    else:
        print(f"[ERROR] No se pudo enviar a Vercel: {r_done.status_code} {r_done.text}")


if __name__ == "__main__":
    main()
