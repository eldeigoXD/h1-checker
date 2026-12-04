import re
import json
from urllib.parse import urlparse, quote

def parse_ticket_data(raw_input: str or dict) -> dict:
    """
    Parses ticket information from multiple input formats:
      1. Chrome DevTools Recorder JSON (like composer3)
      2. Structured JSON from Smartsheet or QA Tool
      3. Raw pasted text containing Title, Path/URL, SEO Content, and Dealer Site ID
    
    Returns a standardized dictionary:
      {
        'site_id': str,
        'title': str,
        'path': str,
        'seo_content': str,
        'composer_url': str,
        'add_html_sitemap': bool,
        'add_xml_sitemap': bool,
        'raw_source': str
      }
    """
    data = {
        'site_id': '',
        'title': '',
        'path': '',
        'seo_content': '',
        'composer_url': '',
        'add_html_sitemap': True,
        'add_xml_sitemap': True,
        'raw_source': ''
    }

    # Case 1: Already a dict or parsed JSON
    parsed_json = None
    if isinstance(raw_input, dict):
        parsed_json = raw_input
    elif isinstance(raw_input, str):
        raw_str = raw_input.strip()
        if raw_str.startswith('{') and raw_str.endswith('}'):
            try:
                parsed_json = json.loads(raw_str)
            except Exception:
                parsed_json = None

    if parsed_json:
        # Check if it's a Chrome DevTools Recorder JSON
        if 'steps' in parsed_json and isinstance(parsed_json['steps'], list):
            data['raw_source'] = 'Chrome DevTools Recorder JSON'
            for step in parsed_json['steps']:
                stype = step.get('type')
                if stype == 'navigate' and 'url' in step:
                    nav_url = step['url']
                    m_site = re.search(r'https?://([a-zA-Z0-9_-]+)\.website\.dealercenter\.coxautoinc\.com', nav_url)
                    if m_site:
                        data['site_id'] = m_site.group(1)
                    data['composer_url'] = nav_url

                elif stype == 'change':
                    val = step.get('value', '')
                    selectors = [str(s) for s in step.get('selectors', [])]
                    sel_str = ' '.join(selectors).lower()
                    
                    if 'title' in sel_str:
                        data['title'] = val
                    elif 'path' in sel_str:
                        data['path'] = val
                    elif 'contentwrap' in sel_str or '<p>' in val or '<h3>' in val or '<h1>' in val:
                        data['seo_content'] = val

                elif stype == 'click':
                    selectors = [str(s) for s in step.get('selectors', [])]
                    sel_str = ' '.join(selectors).lower()
                    if 'html-sitemap' in sel_str:
                        data['add_html_sitemap'] = True
                    elif 'xml-sitemap' in sel_str:
                        data['add_xml_sitemap'] = True

            return _finalize_ticket_data(data)

        # Standard dictionary format
        data['title'] = parsed_json.get('title') or parsed_json.get('page_title') or ''
        data['path'] = parsed_json.get('path') or parsed_json.get('url_path') or parsed_json.get('page_path') or ''
        data['seo_content'] = (
            parsed_json.get('seo_content') or 
            parsed_json.get('content') or 
            parsed_json.get('html_content') or 
            parsed_json.get('expected_content') or ''
        )
        data['site_id'] = parsed_json.get('site_id') or parsed_json.get('dealer_id') or ''
        data['composer_url'] = parsed_json.get('composer_url') or ''
        data['add_html_sitemap'] = parsed_json.get('add_html_sitemap', True)
        data['add_xml_sitemap'] = parsed_json.get('add_xml_sitemap', True)
        data['raw_source'] = 'Structured JSON'
        return _finalize_ticket_data(data)

    # Case 2: Plain text input (pasted ticket text)
    text = str(raw_input).strip()
    data['raw_source'] = 'Pasted Text'

    # Extract Path
    m_path = re.search(r'(?:Path|URL Path|Slug|Destination Path)[:\s]+(/[^\s\n"\'<>]+)', text, re.I)
    if m_path:
        data['path'] = m_path.group(1).strip()
    else:
        # Check if full URL is provided
        m_url = re.search(r'https?://[^\s\n"\'<>]+(/[^\s\n"\'<>]+\.htm[l]?)', text, re.I)
        if m_url:
            data['path'] = m_url.group(1).strip()

    # Extract Title
    m_title = re.search(r'(?:Title|Page Title|H1 Title|Task Title)[:\s]+([^\n\r]+)', text, re.I)
    if m_title:
        data['title'] = m_title.group(1).strip().strip('\'"')

    # Extract Site ID / Dealer Account
    m_site = re.search(r'(?:Site ID|Dealer ID|Account ID|Dealer)[:\s]+([a-zA-Z0-9_-]+)', text, re.I)
    if m_site:
        data['site_id'] = m_site.group(1).strip()
    else:
        # Check in URL
        m_host = re.search(r'https?://([a-zA-Z0-9_-]+)\.(?:website\.dealercenter\.coxautoinc\.com|cms\.dealer\.com)', text, re.I)
        if m_host:
            data['site_id'] = m_host.group(1).strip()

    # Extract Composer URL
    m_comp = re.search(r'(https?://[a-zA-Z0-9_\-\.]+\.coxautoinc\.com/cc-website/[^\s\n"\'<>]+)', text, re.I)
    if m_comp:
        data['composer_url'] = m_comp.group(1).strip()

    # Extract SEO Content (HTML or formatted text)
    m_content_tag = re.search(r'(?:SEO Content|Page Content|Body HTML|Content)[:\s]+(?:\n|\r\n)?([\s\S]+)', text, re.I)
    if m_content_tag:
        data['seo_content'] = m_content_tag.group(1).strip()
    elif '<p>' in text or '<h3>' in text or '<h1>' in text:
        # If raw HTML is in the text
        m_html = re.search(r'(<(?:h[1-6]|p|div)[\s\S]+</(?:p|div|h[1-6])>)', text, re.I)
        if m_html:
            data['seo_content'] = m_html.group(1).strip()

    return _finalize_ticket_data(data)

def _finalize_ticket_data(data: dict) -> dict:
    """Normalizes paths, generates composer URL if missing, and ensures clean fields."""
    # Ensure path starts with /
    if data['path'] and not data['path'].startswith('/'):
        data['path'] = '/' + data['path']

    # Auto-generate Composer URL if site_id is known
    if data['site_id'] and not data['composer_url']:
        target_path = data['path'] or '/index.htm'
        encoded_deep = quote(target_path, safe='')
        data['composer_url'] = (
            f"https://{data['site_id']}.website.dealercenter.coxautoinc.com/cc-website/as/"
            f"{data['site_id']}/{data['site_id']}-admin/composer/index?"
            f"lang=en_US&deeplink={encoded_deep}&format=&__ssuMode=true#website"
        )
    elif data['composer_url'] and not data['site_id']:
        m_site = re.search(r'https?://([a-zA-Z0-9_-]+)\.website\.dealercenter\.coxautoinc\.com', data['composer_url'])
        if m_site:
            data['site_id'] = m_site.group(1)

    return data
