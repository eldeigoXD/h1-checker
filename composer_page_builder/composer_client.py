import json

def generate_composer_script(page_data: dict) -> str:
    """
    Generates a standalone, human-like JavaScript automation script that executes
    the exact page creation and content insertion flow directly inside Composer.
    
    Compatible with:
      - Selenium / CDP `driver.execute_script()`
      - Chrome Extension side panel injection
      - DevTools Console / Bookmarklet
    """
    title = page_data.get('title', 'New Page')
    path = page_data.get('path', '/new-page.htm')
    seo_content = page_data.get('seo_content', '')
    add_html_sitemap = bool(page_data.get('add_html_sitemap', True))
    add_xml_sitemap = bool(page_data.get('add_xml_sitemap', True))

    js_template = f"""
(async function runComposerPageBuilder() {{
    const CONFIG = {{
        title: {json.dumps(title)},
        path: {json.dumps(path)},
        seoContent: {json.dumps(seo_content)},
        addHtmlSitemap: {json.dumps(add_html_sitemap)},
        addXmlSitemap: {json.dumps(add_xml_sitemap)}
    }};

    const log = (msg, level = 'info') => {{
        const prefix = `[ComposerBuilder ${{new Date().toLocaleTimeString()}}]`;
        console.log(`${{prefix}} [${{level.toUpperCase()}}] ${{msg}}`);
        if (window.__composerBuilderLog) {{
            window.__composerBuilderLog(msg, level);
        }}
    }};

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    const waitFor = async (predicate, desc = 'element', timeout = 12000, interval = 300) => {{
        const start = Date.now();
        while (Date.now() - start < timeout) {{
            try {{
                const res = predicate();
                if (res) return res;
            }} catch (e) {{}}
            await sleep(interval);
        }}
        throw new Error(`Timeout waiting for ${{desc}} (${{timeout}}ms)`);
    }};

    const humanClick = async (el, desc = 'element') => {{
        if (!el) throw new Error(`Cannot click null element: ${{desc}}`);
        el.scrollIntoView({{ block: 'center', inline: 'center' }});
        await sleep(150);
        
        ['mousedown', 'mouseup', 'click'].forEach(evtType => {{
            const evt = new MouseEvent(evtType, {{
                bubbles: true,
                cancelable: true,
                view: window
            }});
            el.dispatchEvent(evt);
        }});
        log(`Clicked ${{desc}}`);
        await sleep(250);
    }};

    const humanType = async (input, text, desc = 'input') => {{
        if (!input) throw new Error(`Cannot type into null input: ${{desc}}`);
        input.focus();
        await sleep(100);

        // Clear existing value
        input.value = '';
        input.dispatchEvent(new Event('input', {{ bubbles: true }}));
        input.dispatchEvent(new Event('change', {{ bubbles: true }}));
        await sleep(100);

        // React / Native value setter to bypass synthetic event overrides
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        if (nativeSetter) {{
            nativeSetter.call(input, text);
        }} else {{
            input.value = text;
        }}

        input.dispatchEvent(new Event('input', {{ bubbles: true }}));
        input.dispatchEvent(new Event('change', {{ bubbles: true }}));
        input.dispatchEvent(new KeyboardEvent('keyup', {{ bubbles: true, key: 'Enter' }}));
        log(`Typed into ${{desc}}: "${{text}}"`);
        await sleep(200);
    }};

    const findByText = (selector, textRegex, root = document) => {{
        const elements = root.querySelectorAll(selector);
        for (const el of elements) {{
            const txt = (el.innerText || el.textContent || '').trim();
            if (textRegex.test(txt)) return el;
        }}
        return null;
    }};

    try {{
        log('Starting Human-like Page Creation workflow...');

        // ----------------------------------------------------
        // STEP 1: Click "Add Page" in Top Toolbar
        // ----------------------------------------------------
        log('Step 1: Locating "Add Page" button...');
        const addPageBtn = await waitFor(() => {{
            return findByText('button, a, div[role="button"], span', /^Add Page$/i) ||
                   document.querySelector('[aria-label="Add Page"]') ||
                   document.querySelector('#ext-gen92');
        }}, '"Add Page" button', 15000);

        await humanClick(addPageBtn, '"Add Page" button');
        await sleep(500);

        // ----------------------------------------------------
        // STEP 2: Click "Create New Page" in Menu Dropdown
        // ----------------------------------------------------
        log('Step 2: Locating "Create New Page" menu option...');
        const createOption = await waitFor(() => {{
            return findByText('a, button, div, span', /Create New Page|Add New Page/i) ||
                   document.querySelector('[aria-label="Add New Page"]') ||
                   document.querySelector('#ext-gen1386');
        }}, '"Create New Page" option', 8000);

        await humanClick(createOption, '"Create New Page" option');
        await sleep(800);

        // ----------------------------------------------------
        // STEP 3: Set Page Title in Creation Modal
        // ----------------------------------------------------
        log('Step 3: Setting Page Title...');
        const titleInput = await waitFor(() => {{
            return document.querySelector('#title\\\\.en_US') ||
                   document.querySelector('input[id*="title"]') ||
                   document.querySelector('input[name*="title"]') ||
                   document.querySelector('[aria-label*="title"]');
        }}, 'Title input field', 10000);

        await humanType(titleInput, CONFIG.title, 'Title Input');

        // ----------------------------------------------------
        // STEP 4: Set Page Path in Creation Modal
        // ----------------------------------------------------
        log('Step 4: Setting Page Path...');
        const pathInput = await waitFor(() => {{
            return document.querySelector('#ext-gen1410') ||
                   document.querySelector('input[id*="path"]') ||
                   document.querySelector('input[name*="path"]') ||
                   document.querySelector('[aria-label*="path"]') ||
                   document.querySelector('form > div:nth-of-type(2) input');
        }}, 'Path input field', 6000);

        await humanType(pathInput, CONFIG.path, 'Path Input');

        // ----------------------------------------------------
        // STEP 5: Ensure Sitemap Checkboxes are checked
        // ----------------------------------------------------
        log('Step 5: Configuring Sitemap options...');
        if (CONFIG.addHtmlSitemap) {{
            const htmlSitemapCb = document.querySelector('input[aria-label*="add-to-html-sitemap"], div.sitemap-field-container input');
            if (htmlSitemapCb && !htmlSitemapCb.checked) {{
                await humanClick(htmlSitemapCb, 'HTML Sitemap checkbox');
            }}
        }}

        if (CONFIG.addXmlSitemap) {{
            const xmlSitemapCb = document.querySelector('#xml-sitemap-options-id input, input[aria-label*="add-to-xml-sitemap"]');
            if (xmlSitemapCb && !xmlSitemapCb.checked) {{
                await humanClick(xmlSitemapCb, 'XML Sitemap checkbox');
            }}
        }}

        // ----------------------------------------------------
        // STEP 6: Click "Create Page" button
        // ----------------------------------------------------
        log('Step 6: Submitting "Create Page"...');
        const submitCreateBtn = await waitFor(() => {{
            return findByText('#cmsc-footer button, button', /^Create Page$/i) ||
                   document.querySelector('#cmsc-footer > button');
        }}, '"Create Page" submit button', 6000);

        await humanClick(submitCreateBtn, '"Create Page" submit button');
        log('Waiting for new page canvas to load in Composer...');
        await sleep(3500);

        // ----------------------------------------------------
        // STEP 7: Add Section (if SEO Content is requested)
        // ----------------------------------------------------
        if (CONFIG.seoContent) {{
            log('Step 7: Adding Section for Content...');
            const addSectionBtn = await waitFor(() => {{
                return findByText('#cmsc-footer button, div, span', /Add Section/i) ||
                       document.querySelector('#cmsc-footer > div > div div');
            }}, '"Add Section" button', 12000);

            await humanClick(addSectionBtn, '"Add Section" button');
            await sleep(1000);

            // Select 1 Column / Content Wide layout in modal
            log('Step 8: Selecting Section Layout...');
            const layoutOption = await waitFor(() => {{
                return document.querySelector('#cmsc-page-editor-ct div.MuiGrid-item > button') ||
                       document.querySelector('div:nth-of-type(5) div.MuiGrid-item > button') ||
                       document.querySelector('#cmsc-page-editor-ct button');
            }}, 'Layout column selector', 8000);

            await humanClick(layoutOption, 'Section Layout Column');
            await sleep(500);

            // Click "Done"
            const doneBtn = await waitFor(() => {{
                return findByText('#cmsc-footer button, button', /^Done$/i) ||
                       document.querySelector('#cmsc-page-editor-ct button[aria-label="Done"]');
            }}, '"Done" button', 6000);

            await humanClick(doneBtn, '"Done" button');
            await sleep(1500);

            // ----------------------------------------------------
            // STEP 9: Insert Content into WYSIWYG Editor
            // ----------------------------------------------------
            log('Step 9: Inserting SEO Content into editor...');
            
            // Search across all iframes for #contentWrap or CKEditor
            let editorFrameDoc = null;
            let contentWrapEl = null;

            for (let i = 0; i < window.frames.length; i++) {{
                try {{
                    const frameDoc = window.frames[i].document;
                    if (frameDoc) {{
                        const found = frameDoc.querySelector('#contentWrap') || frameDoc.querySelector('body.cke_editable');
                        if (found) {{
                            editorFrameDoc = frameDoc;
                            contentWrapEl = found;
                            log(`Found editor inside frame [${{i}}]`);
                            break;
                        }}
                    }}
                }} catch (fe) {{}}
            }}

            if (!contentWrapEl) {{
                // Check in root document
                contentWrapEl = document.querySelector('#contentWrap');
            }}

            if (contentWrapEl) {{
                contentWrapEl.innerHTML = CONFIG.seoContent;
                contentWrapEl.dispatchEvent(new Event('input', {{ bubbles: true }}));
                contentWrapEl.dispatchEvent(new Event('change', {{ bubbles: true }}));
                log('Injected SEO HTML into content block successfully.');
                await sleep(500);

                // Look for "Save" button in editor frame or toolbar
                const saveBtn = await waitFor(() => {{
                    if (editorFrameDoc) {{
                        const btn = findByText('button, a', /^Save$/i, editorFrameDoc) ||
                                    editorFrameDoc.querySelector('[aria-label="Save"]');
                        if (btn) return btn;
                    }}
                    return findByText('button, a', /^Save$/i) || document.querySelector('[aria-label="Save"]');
                }}, 'Editor Save button', 5000);

                if (saveBtn) {{
                    await humanClick(saveBtn, 'Editor "Save" button');
                    log('Clicked Save on content editor.');
                }}
            }} else {{
                log('Note: Content editor iframe was not active; section created.', 'warn');
            }}
        }}

        log('🎉 Page creation workflow completed successfully!', 'success');
        return {{ success: true, message: 'Page created successfully in Composer' }};

    }} catch (error) {{
        log(`❌ Error during automation: ${{error.message}}`, 'error');
        return {{ success: false, error: error.message }};
    }}
}})();
"""
    return js_template
