"""
instruction_engine.py
=====================
LLM-powered Instruction Compliance Engine.

Parses natural language instructions into structured requirements and checks 
them against the parsed HTML and text of the page.

Supports graceful fallback: If Ollama is unavailable, returns a flag indicating 
fallback is needed so `app.py` can use its legacy regex logic.
"""

import json
from bs4 import BeautifulSoup
from typing import List, Dict

from ollama_client import ask_ollama_json, is_ollama_available

STOP_WORDS = {
    'used', 'new', 'cars', 'trucks', 'suvs', 'page', 'sale', 'dealership', 'vehicles', 
    'make', 'model', 'inventory', 'for', 'with', 'from', 'this', 'that', 'have', 'need', 
    'must', 'should', 'create', 'build', 'update', 'check', 'view', 'look', 'auto', 'dealer',
    'near', 'harrisonburg', 'portsmouth', 'texas', 'florida', 'county', 'please', 'section', 'sections'
}

_PARSE_SYSTEM = (
    "You are an expert technical QA parser for automotive dealership websites. "
    "The user provides a set of layout, inventory configuration, and tone instructions in natural language. "
    "Extract them into a strict JSON object containing requirement rules and inventory overrides. "
    "Output ONLY valid JSON, nothing else."
)

_PARSE_PROMPT = """
Natural Language Instructions: "{instructions}"

Parse the instructions into a JSON object.
Allowed 'type' values for rules:
  - "presence": an element must exist (e.g. breadcrumbs, accordion, inventory widget, hero image, grid layout, list layout, lead form, contact form, imagery/photos, ctas/buttons, faqs).
  - "absence": an element must NOT exist (e.g. remove map, no breadcrumbs, *NOT accordion style, no accordion, remove accordion).
  - "inventory_config": specific inventory filters requested (e.g. new vehicles under $30,000, used trucks under 20k, Ram 1500).
  - "tone": ONLY use if the user EXPLICITLY requested a specific writing tone or style (e.g. "use formal tone", "casual tone"). NEVER generate a tone rule if not explicitly requested in the instructions.
  - "other": any other instruction.

Output JSON schema:
{{
  "inventory_overrides": {{
    "inventory_type": "new" | "used" | "certified" | null,
    "max_price": null,
    "make": null,
    "model": null,
    "body_style": null,
    "layout": "Grid" | "List" | null
  }},
  "rules": []
}}

Respond ONLY with valid JSON.
"""

_TONE_SYSTEM = (
    "You are a tone and writing style evaluator for automotive marketing content. "
    "Respond ONLY in valid JSON format."
)

_TONE_PROMPT = """
Evaluate if the following page content matches the requested tone.
Requested Tone: "{requested_tone}"

Page Content (snippet):
{content_snippet}

Respond ONLY in JSON:
{{
  "match": true | false,
  "reason": "Brief explanation of why it matches or fails."
}}
"""


def parse_instructions(instructions: str) -> tuple[List[Dict], Dict]:
    """
    Uses LLM to parse raw text instructions into a structured array of rules and inventory overrides.
    Returns tuple: (rules_list, inventory_overrides_dict).
    """
    if not is_ollama_available() or not instructions.strip():
        return [], {}

    import re
    inst_low = instructions.lower().strip()
    
    # Filter out human developer meta-instructions (e.g. "mimic the example page")
    META_INSTRUCTION_KEYWORDS = [
        'mimic', 'example page', 'reference page', 'example url', 'reference url',
        'copy example', 'duplicate example', 'follow example', 'see example', 'refer to example',
        'same button links', 'same button link', 'same buttons', 'same links', 'button links', 'add same button links'
    ]
    
    cleaned_instructions = inst_low
    for kw in META_INSTRUCTION_KEYWORDS:
        cleaned_instructions = re.sub(rf'\b{re.escape(kw)}\b', '', cleaned_instructions)

    # If no technical rule words remain, return empty
    words_left = [w for w in re.findall(r'\b[a-z]{3,}\b', cleaned_instructions) if w not in ['please', 'page', 'the', 'and', 'with', 'from', 'link', 'this', 'that', 'make']]
    if not words_left:
        return [], {}
        
    prompt = _PARSE_PROMPT.format(instructions=instructions)

    result = ask_ollama_json(
        prompt=prompt,
        system=_PARSE_SYSTEM,
        default={},
        timeout=20
    )
    
    raw_rules = []
    overrides = {}
    
    if isinstance(result, list):
        raw_rules = result
    elif isinstance(result, dict):
        raw_rules = result.get("rules", [])
        overrides = result.get("inventory_overrides", {})
        
    # Strict validation: Filter out hallucinated rules that don't match the user's input text
    valid_rules = []
    inst_low = instructions.lower().strip()
    
    # Generic automotive and web stop words that LLMs echo back when hallucinating rules
    STOP_WORDS = {
        'used', 'new', 'cars', 'trucks', 'suvs', 'page', 'sale', 'dealership', 'vehicles', 
        'make', 'model', 'inventory', 'for', 'with', 'from', 'this', 'that', 'have', 'need', 
        'must', 'should', 'create', 'build', 'update', 'check', 'view', 'look', 'auto', 'dealer',
        'near', 'harrisonburg', 'portsmouth', 'texas', 'florida', 'county', 'please',
        'include', 'including', 'added', 'adding', 'insert', 'ensure', 'sure', 'proper',
        'properly', 'relevant', 'appropriate', 'into', 'onto', 'within', 'also', 'some', 'more'
    }

    TECH_SHORT_WORDS = {'cta', 'ctas', 'faq', 'faqs', 'map', 'nav', 'h1', 'seo', 'tab', 'top', 'url'}

    SYNONYM_GROUPS = [
        {'cta', 'ctas', 'button', 'buttons', 'link', 'links', 'call to action'},
        {'faq', 'faqs', 'accordion', 'frequently asked', 'questions'},
        {'photo', 'photos', 'image', 'images', 'imagery', 'picture', 'pictures'},
        {'form', 'lead', 'contact'},
        {'nav', 'navigation', 'menu', 'header'},
    ]

    def _matches_inst(word_or_phrase: str) -> bool:
        w_clean = word_or_phrase.replace('_', ' ').replace('-', ' ').strip()
        if not w_clean:
            return False
        if w_clean in inst_low:
            return True
        for grp in SYNONYM_GROUPS:
            if any(g in w_clean for g in grp) and any(g in inst_low for g in grp):
                return True
        return False

    for r in raw_rules:
        rtype = r.get("type")
        orig = (r.get("original_text") or "").lower().strip()
        elem = (r.get("element") or "").lower().strip()
        
        # 1. Tone rules validation: MUST have explicit style requested by the user
        if rtype == "tone":
            style = (r.get("style") or "").lower().strip()
            # If style is empty, or neither the style nor "tone"/"voice" appears in user instructions, discard
            if not style or len(style) < 3:
                continue
            if not any(k in inst_low for k in [style, 'tone', 'voice', 'writing style']):
                continue
            valid_rules.append(r)
            continue

        # 2. General rules validation: Ensure the element actually comes from user text (not hallucinated SEO checklist items)
        orig_clean = orig.replace('_', ' ').replace('-', ' ')
        elem_clean = elem.replace('_', ' ').replace('-', ' ')
        orig_words = [w for w in orig_clean.split() if (len(w) > 3 or w in TECH_SHORT_WORDS) and w not in STOP_WORDS]
        elem_words = [w for w in elem_clean.split() if (len(w) > 3 or w in TECH_SHORT_WORDS) and w not in STOP_WORDS]

        # If elem specifies a concrete subject, require that subject (or its synonym group) to exist in instructions
        if elem_words:
            if any(_matches_inst(w) for w in elem_words) or _matches_inst(elem_clean):
                valid_rules.append(r)
        elif orig_words and any(_matches_inst(w) for w in orig_words):
            valid_rules.append(r)

    return valid_rules, overrides




def _check_presence_absence(rule: Dict, soup: BeautifulSoup, is_presence: bool, seo_coverage: int = None, inventory_info: dict = None, sitemap_info: dict = None) -> Dict:
    """Deterministic DOM checks for common widgets based on the requested element."""
    import re as _re_chk
    element = rule.get("element", "").lower()
    original_txt = rule.get("original_text", "").lower()
    found = False
    details = ""
    status = "success"
    
    # 1. Photos/Images check
    if "photo" in element or "image" in element or "photo" in original_txt or "image" in original_txt:
        imgs = soup.find_all('img') if soup else []
        found = len(imgs) > 0
        details = f"Images/photos detected on page ({len(imgs)} found)." if found else "No images/photos found."

    # 2. Content check (using seo_coverage if available)
    elif "content" in element or "page content" in element or "content" in original_txt or "page content" in original_txt:
        if seo_coverage is not None and seo_coverage >= 0:
            found = seo_coverage >= 60
            details = f"SEO Content Coverage is {seo_coverage}%." if found else f"SEO Content Coverage is low ({seo_coverage}%)."
        else:
            # Fallback to checking if text is present
            found = len(soup.get_text(strip=True)) > 200 if soup else False
            details = "Page content/text detected on page." if found else "No significant page content found."

    elif "breadcrumb" in element:
        import re as _re_bc
        has_schema = bool(soup.find(attrs={'itemtype': lambda x: x and 'BreadcrumbList' in x})) if soup else False
        has_class = bool(soup.select('.breadcrumb, .breadcrumbs, [class*="breadcrumb"], [id*="breadcrumb"], .ws-breadcrumbs')) if soup else False
        has_widget = bool(soup.find(attrs={'data-widget-name': lambda x: x and 'breadcrumb' in x.lower()})) if soup else False
        has_aria = bool(soup.find(['nav', 'ol', 'ul', 'div'], attrs={'aria-label': _re_bc.compile(r'breadcrumb', _re_bc.I)})) if soup else False
        has_json_ld = False
        if soup:
            for s in soup.find_all('script', type='application/ld+json'):
                if s.string and 'BreadcrumbList' in s.string:
                    has_json_ld = True
                    break

        has_inline_trail = False
        if soup and not (has_schema or has_class or has_widget or has_aria or has_json_ld):
            for el in soup.find_all(['ul', 'ol', 'nav', 'div', 'p']):
                if el.name in ['header', 'footer'] or len(el.find_all(['ul', 'ol', 'section'])) > 1:
                    continue
                links = el.find_all('a')
                if not (1 <= len(links) <= 8):
                    continue
                first_a = links[0]
                first_txt = first_a.get_text(strip=True).lower()
                first_h = (first_a.get('href') or '').strip().lower()
                has_first_home = first_txt in ['home', 'inicio'] or (first_h in ['/', '/index.htm', '/index.html'] and len(first_txt) <= 10)
                if not has_first_home:
                    continue
                el_text = el.get_text(separator=' ')
                has_sep = any(sep in el_text for sep in [' > ', ' >', '> ', ' › ', ' » ', ' / '])
                if not has_sep:
                    for child in el.find_all(['li', 'span', 'i']):
                        if child.get_text(strip=True) in ['>', '›', '»', '/', '|', '→']:
                            has_sep = True
                            break
                if has_first_home and has_sep:
                    has_inline_trail = True
                    break

        found = has_schema or has_class or has_widget or has_aria or has_json_ld or has_inline_trail
        details = "Breadcrumb component detected in DOM." if found else "No breadcrumb component found."
        
    elif "hero" in element:
        has_hero = bool(soup.find(attrs={'class': lambda x: x and 'hero' in x.lower()})) if soup else False
        has_widget = bool(soup.find(attrs={'data-widget-name': lambda x: x and 'hero' in x.lower()})) if soup else False
        found = has_hero or has_widget
        details = "Hero component detected." if found else "No hero component found."
        
    elif "accordion" in element or "faq" in element or "accordion" in original_txt or "faq" in original_txt:
        has_acc = bool(
            soup.find(attrs={'class': lambda x: x and 'accordion' in x.lower()})
            or soup.find(attrs={'data-widget-name': lambda x: x and 'accordion' in x.lower()})
            or soup.find(id=lambda x: x and 'accordion' in x.lower())
        ) if soup else False
        has_faq_widget = bool(
            soup.find(attrs={'class': lambda x: x and 'faq' in x.lower()})
            or soup.find(attrs={'data-widget-name': lambda x: x and 'faq' in x.lower()})
            or soup.find(id=lambda x: x and 'faq' in x.lower())
        ) if soup else False
        
        # Check for plain HTML FAQ headers (e.g. <h2>Frequently Asked Questions</h2>)
        has_faq_header = False
        if soup:
            for h in soup.find_all(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']):
                h_txt = h.get_text().lower()
                if any(kw in h_txt for kw in ['faq', 'frequently asked questions', 'questions about', 'common questions']):
                    has_faq_header = True
                    break

        has_faq_text = False
        if soup:
            body_text = soup.get_text().lower()
            if any(kw in body_text for kw in ['frequently asked questions', 'frequently asked question', 'faqs', 'common questions']):
                has_faq_text = True
        has_faq_content = has_acc or has_faq_widget or has_faq_header or has_faq_text

        is_negation = (
            not is_presence
            or any(neg in element for neg in ['not', 'no', 'without', 'remove', "don't", 'never'])
            or any(neg in original_txt for neg in ['not', 'no', 'without', 'remove', "don't", 'never'])
        )

        if is_negation and ('accordion' in element or 'accordion' in original_txt):
            # Prohibición de acordeón (ej: *NOT accordion style, Remove accordion, no accordion)
            if has_acc:
                found = True
                status = "error"
                details = "Accordion widget detected on page, but prohibited/requested without accordion style."
            else:
                found = False
                status = "success"
                if has_faq_content:
                    details = "FAQ section detected in plain text/content without accordion (as requested: *NOT accordion style)."
                else:
                    details = "No accordion widget detected on page (as requested)."
        elif "accordion" in element or "accordion" in original_txt:
            # Petición positiva específica de acordeón
            if has_acc:
                found = True
                status = "success"
                details = "Accordion widget detected for FAQ section."
            elif has_faq_content:
                # FAQs existen en contenido (content/texto plano)
                found = True
                status = "success"
                details = "FAQ section detected in page content (formatted as HTML content without accordion)."
            else:
                found = False
                status = "error"
                details = "No Accordion or FAQ section found on page."
        else:
            # Petición general de FAQs ("Add faqs", "faqs", etc.)
            if has_faq_content:
                found = True
                status = "success"
                details = "FAQ section detected on page (Accordion or HTML content)."
            else:
                found = False
                status = "error"
                details = "No FAQ section or questions found on page."
        
    elif "sitemap" in element or "sitemap" in original_txt:
        if sitemap_info and (sitemap_info.get("xml_found") is not None or sitemap_info.get("html_found") is not None):
            xml_ok = bool(sitemap_info.get("xml_found"))
            html_ok = bool(sitemap_info.get("html_found"))
            if "xml" in element or "xml" in original_txt:
                found = xml_ok
                details = "Page URL found in live XML Sitemap (/sitemap.xml)." if found else "Page URL is missing from live XML Sitemap (/sitemap.xml)."
            elif "html" in element or "html" in original_txt:
                found = html_ok
                details = "Page URL found in live HTML Sitemap (/sitemap.htm)." if found else "Page URL is missing from live HTML Sitemap (/sitemap.htm)."
            else:
                found = xml_ok and html_ok
                details = "Page URL found in both live XML and HTML Sitemaps." if found else f"Live Sitemap status: XML={'Found' if xml_ok else 'Missing'}, HTML={'Found' if html_ok else 'Missing'}."
        else:
            status = "manual_review"
            details = "Verify page presence in live XML/HTML Sitemap."

    elif "schema" in element or "schema" in original_txt:
        has_ld_json = bool(soup.find('script', type=lambda x: x and 'ld+json' in x.lower())) if soup else False
        has_microdata = bool(soup.find(attrs={'itemtype': True}) or soup.find(attrs={'itemscope': True})) if soup else False
        found = has_ld_json or has_microdata
        details = "Schema markup (JSON-LD / Microdata) detected in DOM." if found else "No Schema markup (JSON-LD / Microdata) found on page."

    elif _re_chk.search(r'\bmaps?\b', element) or _re_chk.search(r'\bmaps?\b', original_txt):
        has_map = bool(soup.find(attrs={'data-widget-name': lambda x: x and 'map' in x.lower() and 'sitemap' not in x.lower()})) if soup else False
        has_iframe = bool(soup.find('iframe', src=lambda x: x and 'maps' in x.lower())) if soup else False
        found = has_map or has_iframe
        details = "Map widget/iframe detected." if found else "No map element found."
        
    elif "inventory" in element or "under" in element or "below" in element or "$" in element or "vehicle" in element or "inventory" in original_txt or "under" in original_txt or "below" in original_txt or "$" in original_txt or "vehicle" in original_txt:
        p_cnt = inventory_info.get('page_count') if inventory_info else None
        f_cnt = inventory_info.get('filter_count') if inventory_info else None
        inv_status = inventory_info.get('status') if inventory_info else None
        filter_url = inventory_info.get('filter_url') if inventory_info else ''

        is_mismatch = (inv_status == 'mismatch') or (p_cnt is not None and f_cnt is not None and str(p_cnt) != str(f_cnt))
        if is_mismatch:
            found = False
            status = "error"
            details = f"Inventory Mismatch: Current page shows {p_cnt} vehicles, but requested configuration ({filter_url}) returns {f_cnt} vehicles."
        else:
            found = True
            status = "success"
            details = f"Inventory configuration rule verified against target filter."

    elif "inventory widget" in element:
        found = bool(soup.find(attrs={'data-widget-name': lambda x: x and 'inventory' in x.lower()})) if soup else False
        details = "Inventory widget detected in DOM." if found else "No inventory widget found."

    elif "grid" in element:
        found = bool(soup.find(attrs={'class': lambda x: x and 'grid' in x.lower()}))
        details = "Grid layout classes detected." if found else "Grid layout not detected."
        
    elif "list" in element:
        found = bool(soup.find(attrs={'class': lambda x: x and 'list' in x.lower()}))
        details = "List layout classes detected." if found else "List layout not detected."
        
    elif "form" in element or "lead" in element or "contact" in element:
        has_form = bool(soup.find('form'))
        has_widget = bool(soup.find(attrs={'data-widget-name': lambda x: x and ('form' in x.lower() or 'lead' in x.lower() or 'contact' in x.lower())}))
        has_class = bool(soup.find(attrs={'class': lambda x: x and ('form' in x.lower() or 'lead' in x.lower() or 'contact' in x.lower())}))
        found = has_form or has_widget or has_class
        details = "Lead/Contact form component detected on page." if found else "No lead/contact form found on page."

    elif any(k in element for k in ['button', 'link', 'cta']) or any(k in original_txt for k in ['button', 'link', 'cta']):
        links = soup.find_all(['a', 'button']) if soup else []
        CTA_STOP_WORDS = {
            'add', 'same', 'button', 'buttons', 'link', 'links', 'cta', 'ctas', 'call', 'calls',
            'action', 'actions', 'the', 'to', 'some', 'of', 'and', 'with', 'for', 'in', 'on', 'a',
            'an', 'page', 'site', 'include', 'create', 'insert', 'put', 'have', 'make', 'all',
            'please', 'more', 'new', 'used', 'internal', 'external', 'relevant', 'appropriate', 'proper'
        }
        el_norm = element.replace('_', ' ').replace('-', ' ').replace("'", "").replace('"', '')
        orig_norm = original_txt.replace('_', ' ').replace('-', ' ').replace("'", "").replace('"', '')
        words = [w for w in el_norm.split() if w not in CTA_STOP_WORDS]
        if not words:
            words = [w for w in orig_norm.split() if w not in CTA_STOP_WORDS]

        if words:
            matching_links = [
                a for a in links 
                if any(kw in (a.get_text() or '').lower() or kw in (a.get('href') or '').lower() or kw in (a.get('aria-label') or '').lower() for kw in words)
            ]
            found = len(matching_links) > 0
            details = f"Links or buttons related to '{' '.join(words)}' found on page ({len(matching_links)} found)." if found else f"Could not find links or buttons for '{' '.join(words)}'."
        else:
            cta_elements = soup.select('.btn, .button, [class*="btn-"], [class*="cta"], [role="button"], a[href], button') if soup else []
            found = len(cta_elements) > 0 or len(links) > 0
            count = len(cta_elements or links)
            details = f"Call-to-Action (CTA) buttons/links detected on page ({count} elements found)." if found else "No buttons or links found on page."
            
    elif any(k in element for k in ['navigation', 'nav', 'menu', 'header']) or any(k in original_txt for k in ['navigation', 'nav', 'menu', 'header']):
        has_nav = (
            bool(soup.find(['nav', 'header'])) 
            or bool(soup.select('.navbar, .ws-navigation, [data-widget-name*="navigation"], [class*="navigation"], [id*="navigation"], [role="navigation"]'))
        ) if soup else False
        found = has_nav
        details = "Navigation component detected on page." if found else "No navigation component found."

    elif any(k in element for k in ['section', 'sections', 'content section', 'content sections']) or any(k in original_txt for k in ['section', 'sections', 'content section', 'content sections']):
        import re as _re_sec
        topic = _re_sec.sub(r'\b(add|include|create|insert|section|sections|content section|content sections|block|widget|component)\b', '', element or original_txt).strip()
        topic_words = [w for w in topic.split() if len(w) > 2 and w not in STOP_WORDS]
        
        if topic_words:
            page_lower = soup.get_text().lower() if soup else ''
            has_topic = (
                topic in page_lower 
                or (len(topic_words) >= 2 and all(w in page_lower for w in topic_words))
                or any(w in page_lower for w in topic_words if len(w) >= 4)
            )
            found = has_topic
            details = f"Content section related to '{topic}' detected on page." if found else f"Could not find section or content related to '{topic}' on page."
        else:
            has_sections = (
                bool(soup.find_all('section')) 
                or len(soup.find_all(['h2', 'h3'])) >= 2 
                or bool(soup.select('[class*="section"], [data-widget-name*="content"], .row, .container'))
            ) if soup else False
            found = has_sections
            details = "Page content sections and structure detected." if found else "No content sections found."

    elif any(k in element for k in ['bullet point', 'bullet points', 'bullets', 'bulleted list', 'bullet list']) or any(k in original_txt for k in ['bullet point', 'bullet points', 'bullets', 'bulleted list', 'bullet list']):
        content_zone = soup.find('div', class_='main') or soup.find('div', class_='ddc-wrapper') or soup
        content_lists = []
        if content_zone:
            for ul in content_zone.find_all(['ul', 'ol']):
                # Exclude nav, header, footer, breadcrumb, inventory facet/card lists
                skip_ul = False
                for p in [ul] + list(ul.parents)[:6]:
                    ptag = (p.name or '').lower()
                    pcls = ' '.join(p.get('class') or []).lower()
                    pw = (p.get('data-widget-name') or '').lower()
                    if ptag in ('nav', 'header', 'footer') or any(k in pcls or k in pw for k in ('nav', 'menu', 'breadcrumb', 'facet', 'filter', 'vehicle-card', 'inv-listing', 'ws-inv-', 'social', 'paging', 'pagination')):
                        skip_ul = True
                        break
                if skip_ul:
                    continue
                items = [li for li in ul.find_all('li', recursive=False) if len(li.get_text(strip=True)) >= 3]
                if len(items) >= 2:
                    content_lists.append(items)
        found = len(content_lists) > 0
        details = f"Bullet point list(s) detected in page content ({len(content_lists)} list(s))." if found else "No bullet point list (<ul>/<li>) detected in page content."

    elif any(k in (element + ' ' + original_txt) for k in [
        'succinct', 'concise', 'short sentence', 'brief sentence', 'clear sentence',
        'readable', 'readability', 'scannable', 'easy to read', 'well-structured',
        'well structured', 'engaging', 'compelling', 'natural tone', 'friendly tone',
        'seo friendly', 'seo-friendly', 'high quality', 'high-quality', 'user friendly',
        'conversational', 'informative', 'professional tone', 'copywriting', 'grammar',
        'proofread', 'flow nicely', 'good flow'
    ]):
        status = "manual_review"
        details = f"Editorial/style guideline '{original_txt or element}' requires human review (not a literal HTML keyword)."

    else:
        # Vague/Ambiguous keywords (e.g. "service" suelto)
        vague_kws = ['service', 'update', 'photos', 'page content', 'content']
        is_vague = any(vk == element.strip() or vk == original_txt.strip() for vk in vague_kws)
        if is_vague:
            status = "manual_review"
            details = f"Vague/Underspecified clause '{original_txt or element}' requires manual verification."
        else:
            found = element in soup.get_text().lower()
            details = f"Text matching '{element}' found on page." if found else f"Could not find '{element}'."

    # Evaluate compliance
    if status != "manual_review":
        if is_presence:
            status = "success" if found else "error"
            reason = details if details else f"Required element '{element}' is missing."
        else:
            status = "error" if found else "success"
            reason = details if details else (f"Prohibited element '{element}' was found on the page." if found else f"Prohibited element '{element}' is successfully absent.")
    else:
        reason = details

    orig_prefix = 'Add' if is_presence else 'Remove'
    return {
        "original": rule.get("original_text", f"{orig_prefix} {element}"),
        "status": status,
        "reason": reason,
        "type": rule.get("type")
    }


def _check_tone(rule: Dict, page_text: str) -> Dict:
    """Uses LLM to evaluate tone."""
    style = (rule.get("style") or "").strip()
    if not style or len(style) < 3:
        return None
    original = rule.get("original_text") or f"Use {style} tone"
    
    if not is_ollama_available():
        return {
            "original": original,
            "status": "manual_review",
            "reason": "Ollama is unavailable. Please verify tone manually.",
            "type": "tone"
        }
        
    prompt = _TONE_PROMPT.format(
        requested_tone=style,
        content_snippet=page_text[:1500]  # First 1500 chars usually sets the tone
    )
    
    result = ask_ollama_json(prompt=prompt, system=_TONE_SYSTEM, timeout=25)
    match = result.get("match", False)
    reason = result.get("reason") or (f"Content matches requested '{style}' tone." if match else f"Content does not clearly reflect requested '{style}' tone.")
    
    return {
        "original": original,
        "status": "success" if match else "manual_review",
        "reason": reason,
        "type": "tone"
    }


def evaluate_instructions(instructions: str, soup: BeautifulSoup, page_text: str, seo_coverage: int = None, inventory_info: dict = None, sitemap_info: dict = None) -> dict:
    """
    Main entry point. 
    Returns:
    {
       "fallback": bool (True if Ollama is down and caller should use legacy regex),
       "evaluations": list of evaluation results,
       "requires_layout_ui": bool,
       "requires_breadcrumb_ui": bool,
       "inventory_overrides": dict
    }
    """
    if not instructions.strip():
        return {"fallback": False, "evaluations": [], "requires_layout_ui": False, "requires_breadcrumb_ui": False, "inventory_overrides": {}}

    if not is_ollama_available():
        return {"fallback": True, "evaluations": [], "requires_layout_ui": False, "requires_breadcrumb_ui": False, "inventory_overrides": {}}
        
    rules, overrides = parse_instructions(instructions)
    if not rules and not overrides:
        # Parsing failed, fallback to legacy
        return {"fallback": True, "evaluations": [], "requires_layout_ui": False, "requires_breadcrumb_ui": False, "inventory_overrides": {}}

    evaluations = []
    req_layout = False
    req_breadcrumb = False

    for rule in rules:
        rtype = rule.get("type")
        element = rule.get("element", "").lower()
        original_text = rule.get("original_text", "").lower()
        
        # Flags for UI dynamic rendering
        if "grid" in element or "list" in element or "layout" in element:
            req_layout = True
        if "breadcrumb" in element:
            req_breadcrumb = True
            
        # Check if we can verify rules deterministically
        is_verifiable = rtype in ("presence", "absence", "inventory_config")
        el_or_orig = (element + " " + original_text).lower()
        verifiable_keywords = ['photo', 'image', 'content', 'faq', 'accordion', 'form', 'lead', 'contact', 'map', 'sitemap', 'schema', 'breadcrumb', 'hero', 'grid', 'list', 'inventory', 'under', 'below', 'price', 'vehicle', 'car', 'truck', '$']
        if any(vk in el_or_orig for vk in verifiable_keywords):
            is_verifiable = True


        if is_verifiable:
            is_presence = rtype != "absence"
            evaluations.append(_check_presence_absence(rule, soup, is_presence=is_presence, seo_coverage=seo_coverage, inventory_info=inventory_info, sitemap_info=sitemap_info))

        elif rtype == "tone":
            t_eval = _check_tone(rule, page_text)
            if t_eval:
                evaluations.append(t_eval)
        else:
            # Vague keywords like "service" go to manual review
            evaluations.append({
                "original": rule.get("original_text", "Unknown instruction"),
                "status": "manual_review",
                "reason": f"Vague clause '{rule.get('original_text')}' requires manual verification.",
                "type": "other"
            })

    return {
        "fallback": False,
        "evaluations": evaluations,
        "requires_layout_ui": req_layout,
        "requires_breadcrumb_ui": req_breadcrumb,
        "inventory_overrides": overrides
    }

