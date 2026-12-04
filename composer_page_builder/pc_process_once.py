"""
pc_process_once.py
==================
One-Shot AI Processor on Home PC (NO infinite background loop!).
Run on demand when you want your local Ollama (qwen2.5:7b) + SQLite image_bank.db
to enrich a Build Plan queued on your Vercel Builder Portal.

Usage:
    python pc_process_once.py https://your-builder-portal.vercel.app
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
    prompt = f"""
Analyze this automotive dealership landing page request and return ONLY valid JSON:
Title: {raw_input.get('title', '')}
Path: {raw_input.get('path', '')}
Instructions: {raw_input.get('instructions', '')}
SEO snippet: {(raw_input.get('seo_content', '') or '')[:500]}

Return JSON with keys:
{{
  "condition": "New" | "Used" | "Certified" | "General",
  "year": "2026" | "2027" | null,
  "make": "string or null",
  "model": "string or null",
  "body_style": "SUV" | "Truck" | "Sedan" | "Coupe" | "Van" | "EV / Hybrid" | null,
  "max_price": number or null,
  "tags": ["Condition", "Make", "Model", ...],
  "reasoning": ["short Spanish explanation 1", "short Spanish explanation 2"]
}}
"""
    try:
        resp = requests.post(
            f"{OLLAMA_URL}/api/generate",
            json={
                "model": OLLAMA_MODEL,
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


def query_local_image_bank(make: str, model: str, year: str, condition: str, limit: int = 12) -> list:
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


def main():
    vercel_url = (sys.argv[1] if len(sys.argv) > 1 else os.getenv("BUILDER_VERCEL_URL", "")).strip().rstrip("/")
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
    print(f"[*] Procesando con Ollama ({OLLAMA_MODEL}): {raw_input.get('title', 'Sin titulo')}...")

    ai = ask_ollama_extract(raw_input)
    criteria = plan.get("criteria", {})

    if ai:
        for k in ["condition", "year", "make", "model", "body_style", "max_price"]:
            if ai.get(k) not in (None, "", "null"):
                criteria[k] = ai[k]
        if isinstance(ai.get("tags"), list) and ai["tags"]:
            criteria["tags"] = ai["tags"]
        if isinstance(ai.get("reasoning"), list) and ai["reasoning"]:
            criteria["reasoning"] = ai["reasoning"] + ["Refinado con Ollama local en tu PC."]

    # Update Media Library folder & Inventory Filter URL with Ollama's refined criteria
    media_year = "2027" if str(criteria.get("year") or "") == "2027" else "2026"
    criteria["media_library_year"] = media_year
    folder_title = plan.get("page", {}).get("title") or "Landing Page"
    criteria["media_library_folder"] = f"Managed Services › {media_year} › Landing Pages › {folder_title}"

    cond = criteria.get("condition", "General")
    inv_base = "/new-inventory/index.htm" if cond == "New" else ("/used-inventory/index.htm" if cond == "Used" else ("/certified-inventory/index.htm" if cond == "Certified" else "/all-inventory/index.htm"))
    params = []
    if criteria.get("make"):
        params.append(f"make={requests.utils.quote(str(criteria['make']))}")
    if criteria.get("model"):
        params.append(f"model={requests.utils.quote(str(criteria['model']))}")
    if not criteria.get("model") and criteria.get("body_style"):
        params.append(f"normalBodyStyle={requests.utils.quote(str(criteria['body_style']))}")
    if criteria.get("max_price"):
        params.append(f"internetPrice=1-{int(criteria['max_price'])}")
    criteria["inventory_filter_url"] = f"{inv_base}?{'&'.join(params)}" if params else inv_base
    plan["criteria"] = criteria

    # Query local SQLite image_bank.db
    print(f"[*] Buscando imagenes en image_bank.db para {criteria.get('make')} {criteria.get('model')}...")
    imgs = query_local_image_bank(criteria.get("make"), criteria.get("model"), criteria.get("year"), cond)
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
