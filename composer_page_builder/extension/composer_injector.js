(async function() {
    const config = window.__composerBuildConfig;
    if (!config) {
        console.error('[ComposerInjector] Missing window.__composerBuildConfig');
        return;
    }

    const STEP_DELAY = Number(config.stepDelayMs) || 1500;
    let currentStep = 0;

    const runStartMs = Number(config.runStartTime) || Date.now();
    let hudTimerInterval = null;
    let lastHudText = '';
    let lastHudMode = 'busy';

    const formatHudClock = () => {
        const totalSec = Math.max(0, Math.floor((Date.now() - runStartMs) / 1000));
        const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
        const ss = String(totalSec % 60).padStart(2, '0');
        return `${mm}:${ss}`;
    };

    const stopHudTimer = () => {
        if (hudTimerInterval) {
            clearInterval(hudTimerInterval);
            hudTimerInterval = null;
        }
    };

    // Floating visual HUD inside Composer so user sees progress & live timer directly on the page
    const updateHud = (text, mode = 'busy') => {
        try {
            lastHudText = text;
            lastHudMode = mode;
            let hud = document.getElementById('ddc-builder-hud');
            if (!hud) {
                hud = document.createElement('div');
                hud.id = 'ddc-builder-hud';
                Object.assign(hud.style, {
                    position: 'fixed',
                    top: '14px',
                    right: '14px',
                    zIndex: '2147483647',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                    fontSize: '13px',
                    fontWeight: '600',
                    color: '#fff',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
                    border: '1px solid rgba(255,255,255,0.2)',
                    maxWidth: '420px',
                    transition: 'all 0.2s ease',
                    pointerEvents: 'none'
                });
                document.body.appendChild(hud);
            }
            const colors = {
                busy: 'rgba(30, 58, 138, 0.95)',
                success: 'rgba(6, 95, 70, 0.95)',
                error: 'rgba(153, 27, 27, 0.95)'
            };
            hud.style.background = colors[mode] || colors.busy;
            hud.textContent = `${text}  ·  ⏱️ ${formatHudClock()}`;
            if (mode === 'busy' && !hudTimerInterval) {
                hudTimerInterval = setInterval(() => {
                    const h = document.getElementById('ddc-builder-hud');
                    if (h && lastHudMode === 'busy') {
                        h.textContent = `${lastHudText}  ·  ⏱️ ${formatHudClock()}`;
                    }
                }, 1000);
            } else if (mode !== 'busy') {
                stopHudTimer();
            }
            if (mode === 'success') {
                setTimeout(() => { if (hud && hud.parentNode) hud.remove(); }, 10000);
            }
        } catch (e) {}
    };

    const highlightEl = (el, color = '#3b82f6') => {
        try {
            if (!el || !el.style) return;
            const prevOutline = el.style.outline;
            const prevOffset = el.style.outlineOffset;
            el.style.outline = `3px solid ${color}`;
            el.style.outlineOffset = '2px';
            setTimeout(() => {
                try {
                    el.style.outline = prevOutline;
                    el.style.outlineOffset = prevOffset;
                } catch (e) {}
            }, 900);
        } catch (e) {}
    };

    const sendMsg = (text, level = 'info') => {
        console.log(`[ComposerInjector] [${level.toUpperCase()}] ${text}`);
        try {
            chrome.runtime.sendMessage({ type: 'BUILDER_LOG', text, level });
        } catch (e) {}
    };

    const reportStep = (step, status, detail, shortLabel = '') => {
        currentStep = step;
        try {
            chrome.runtime.sendMessage({
                type: 'BUILDER_STEP',
                step,
                status,
                detail,
                shortLabel
            });
        } catch (e) {}
        if (status === 'running') {
            updateHud(`🦎 [Paso ${step}/9] ${shortLabel || detail}`, 'busy');
        } else if (status === 'error') {
            updateHud(`❌ [Paso ${step}/9] ${detail}`, 'error');
        }
    };

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    const isVisible = (el) => {
        if (!el || !el.isConnected) return false;
        try {
            if (el.closest && el.closest('.x-hide-offsets, .x-hide-display, .x-hide-visibility, .x-panel-collapsed')) return false;
            const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
            const style = win.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) return false;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return false;
            // ExtJS 3 hideMode: 'offsets' parks inactive toolbars/buttons at (-10000px, -10000px)
            if (rect.left < -2000 || rect.top < -8000) return false;
            // Check for collapsed 0px overflow:hidden ancestor containers (ExtJS nested table toolbars are 14+ levels deep!)
            const body = el.ownerDocument && el.ownerDocument.body;
            let p = el.parentElement;
            for (let d = 0; d < 25 && p && p !== body; d++) {
                const ps = win.getComputedStyle(p);
                if (ps.display === 'none' || ps.visibility === 'hidden') return false;
                const ovY = ps.overflowY || ps.overflow || '';
                const ovX = ps.overflowX || ps.overflow || '';
                if ((ovY === 'hidden' || ovY === 'clip') && p.getBoundingClientRect().height < 2) return false;
                if ((ovX === 'hidden' || ovX === 'clip') && p.getBoundingClientRect().width < 2) return false;
                p = p.parentElement;
            }
            return true;
        } catch (e) {
            return true;
        }
    };

    const isEnabled = (el) => {
        if (!el) return false;
        if (el.disabled === true) return false;
        if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return false;
        const cls = (el.className || '').toString().toLowerCase();
        if (cls.includes('disabled') || cls.includes('x-item-disabled')) return false;
        return true;
    };

    // Helper: get main document + accessible same-origin iframe documents
    const getAllDocs = () => {
        const docs = [document];
        const scanFrames = (win, depth = 0) => {
            if (depth > 3) return;
            for (let i = 0; i < win.frames.length; i++) {
                try {
                    const fDoc = win.frames[i].document;
                    if (fDoc && !docs.includes(fDoc)) {
                        docs.push(fDoc);
                        scanFrames(win.frames[i], depth + 1);
                    }
                } catch (e) {}
            }
        };
        scanFrames(window);
        return docs;
    };

    // Detect Composer / ExtJS / MUI loading masks or spinners
    const isComposerBusy = () => {
        const maskSelectors = [
            '.x-mask-loading',
            '.ext-el-mask-msg',
            '[role="progressbar"]',
            '.MuiCircularProgress-root',
            '.ddc-loading-overlay'
        ];
        for (const doc of getAllDocs()) {
            try {
                for (const sel of maskSelectors) {
                    const els = doc.querySelectorAll(sel);
                    for (const el of els) {
                        if (isVisible(el)) return true;
                    }
                }
            } catch (e) {}
        }
        return false;
    };

    const waitUntilIdle = async (minWaitMs = STEP_DELAY, maxWaitMs = 10000) => {
        if (minWaitMs > 0) {
            await sleep(minWaitMs);
        }
        const start = Date.now();
        while (Date.now() - start < maxWaitMs) {
            if (!isComposerBusy()) {
                await sleep(300);
                if (!isComposerBusy()) return;
            }
            await sleep(250);
        }
        sendMsg('Composer tardó más de lo normal en quitar el indicador de carga (continuando).', 'warn');
    };

    const queryAcrossDocs = (selector, requireVisible = true) => {
        for (const doc of getAllDocs()) {
            try {
                const els = doc.querySelectorAll(selector);
                for (const el of els) {
                    if (!requireVisible || isVisible(el)) {
                        return { el, doc };
                    }
                }
            } catch (e) {}
        }
        return null;
    };

    /**
     * Finds the MOST SPECIFIC visible clickable element matching textRegex.
     * Strictly prioritizes real <BUTTON> elements over wrapper <DIV role="button"> elements!
     */
    const findClickableByText = (textRegex, selector = 'button, a, [role="button"], [role="menuitem"], span, div') => {
        let best = null;
        let bestScore = Infinity;

        for (const doc of getAllDocs()) {
            try {
                const elements = doc.querySelectorAll(selector);
                for (const el of elements) {
                    if (!isVisible(el)) continue;
                    const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                    if (!txt || !textRegex.test(txt)) continue;

                    let clickable = el.closest('button, a, [role="button"], [role="menuitem"]') || el;
                    // If wrapper is a non-<button> (e.g. <div role="button">) containing a real <button> with matching text, descend into the real <button>!
                    if (clickable.tagName !== 'BUTTON') {
                        const innerBtn = clickable.querySelector('button');
                        if (innerBtn && isVisible(innerBtn) && textRegex.test((innerBtn.innerText || innerBtn.textContent || '').replace(/\s+/g, ' ').trim())) {
                            clickable = innerBtn;
                        }
                    }
                    if (!isVisible(clickable)) continue;

                    const clickTxt = (clickable.innerText || clickable.textContent || '').replace(/\s+/g, ' ').trim();
                    if (clickTxt.length > 80) continue;

                    let tagPenalty = 50;
                    if (clickable.tagName === 'BUTTON') tagPenalty = 0;
                    else if (clickable.tagName === 'A') tagPenalty = 8;
                    else if (clickable.getAttribute('role') === 'button') tagPenalty = 25;

                    const score = clickTxt.length + tagPenalty;

                    if (score < bestScore) {
                        bestScore = score;
                        best = { el: clickable, doc };
                    }
                }
            } catch (e) {}
        }
        return best;
    };

    /**
     * Inspects an <input> element and returns its semantic label text (from attributes, <label for>, aria-labelledby, or nearby DOM label).
     */
    const getInputMeta = (input) => {
        const doc = input.ownerDocument || document;
        const id = input.id || '';
        const name = input.name || '';
        const ariaLabel = input.getAttribute('aria-label') || '';
        const ariaLabelledBy = input.getAttribute('aria-labelledby') || '';
        const placeholder = input.placeholder || '';

        let labelText = '';
        if (ariaLabelledBy) {
            const lbl = doc.getElementById(ariaLabelledBy);
            if (lbl) labelText = (lbl.innerText || lbl.textContent || '').trim();
        }
        if (!labelText && id) {
            try {
                const lbl = doc.querySelector(`label[for="${CSS.escape(id)}"]`);
                if (lbl) labelText = (lbl.innerText || lbl.textContent || '').trim();
            } catch (e) {}
        }
        if (!labelText) {
            // Walk up 1-3 parent containers to find the closest label/caption for this specific input
            let curr = input.parentElement;
            for (let depth = 0; depth < 3 && curr; depth++) {
                // Only inspect containers that hold THIS single text input
                const textInputsInside = curr.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])');
                if (textInputsInside.length === 1) {
                    const lbl = curr.querySelector('label, .MuiInputLabel-root, .MuiFormLabel-root');
                    if (lbl) {
                        labelText = (lbl.innerText || lbl.textContent || '').trim();
                        break;
                    }
                    // Fallback: check preceding sibling text
                    const prev = curr.previousElementSibling;
                    if (prev) {
                        const prevTxt = (prev.innerText || prev.textContent || '').trim();
                        if (prevTxt && prevTxt.length <= 40) {
                            labelText = prevTxt;
                            break;
                        }
                    }
                }
                curr = curr.parentElement;
            }
        }

        // Detect language hint (en, es, fr) from id/name/aria/section header
        const combined = `${id} ${name} ${ariaLabel} ${ariaLabelledBy} ${labelText} ${placeholder}`.toLowerCase();
        let kind = null;
        if (/\btitle\b|page\s*title/i.test(combined) && !/\bpath\b|page\s*path/i.test(combined)) {
            kind = 'title';
        } else if (/\bpath\b|page\s*path/i.test(combined) && !/\btitle\b|page\s*title/i.test(combined)) {
            kind = 'path';
        } else if (labelText.toLowerCase().includes('title')) {
            kind = 'title';
        } else if (labelText.toLowerCase().includes('path')) {
            kind = 'path';
        }

        let lang = '';
        if (/en_us|en-us|english/i.test(combined)) lang = 'EN';
        else if (/es_us|es_es|es-us|spanish|español/i.test(combined)) lang = 'ES';
        else if (/fr_ca|fr_fr|fr-ca|french|français/i.test(combined)) lang = 'FR';

        return { el: input, kind, lang, labelText, id, name, ariaLabelledBy };
    };

    /**
     * Collects ALL visible (Title, Path) input pairs inside the Page Information form.
     * Supports English-only sites as well as multilingual sites (English + Spanish + French).
     */
    const findPageInfoFieldPairs = () => {
        // Locate the Page Information form container first so we never grab search bars outside the drawer
        let formRoot = null;
        const candidates = [
            '#cmsc-body form',
            '#cmsc-body',
            '[role="dialog"] form',
            '[role="dialog"]',
            'form'
        ];
        for (const sel of candidates) {
            for (const doc of getAllDocs()) {
                try {
                    const els = doc.querySelectorAll(sel);
                    for (const el of els) {
                        if (!isVisible(el)) continue;
                        const txt = (el.innerText || '').toLowerCase();
                        const textInputs = el.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="submit"]):not([type="button"])');
                        if (textInputs.length >= 2 && (txt.includes('page title') || txt.includes('page path') || el.querySelector('#title\\.en_US, [aria-labelledby*="title" i]'))) {
                            formRoot = el;
                            break;
                        }
                    }
                } catch (e) {}
                if (formRoot) break;
            }
            if (formRoot) break;
        }

        // Extra fallback: find the "Page Information" header and walk up until its drawer holds >= 2 text inputs
        if (!formRoot) {
            for (const doc of getAllDocs()) {
                try {
                    const headers = doc.querySelectorAll('h1, h2, h3, h4, div, span, p');
                    for (const h of headers) {
                        if (!isVisible(h)) continue;
                        const t = (h.innerText || '').trim();
                        if (/^Page Information$/i.test(t)) {
                            let curr = h.parentElement;
                            for (let d = 0; d < 6 && curr; d++) {
                                const textInputs = curr.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="submit"]):not([type="button"])');
                                if (textInputs.length >= 2) {
                                    formRoot = curr;
                                    break;
                                }
                                curr = curr.parentElement;
                            }
                        }
                        if (formRoot) break;
                    }
                } catch (e) {}
                if (formRoot) break;
            }
        }

        if (!formRoot) return [];

        const rawInputs = Array.from(
            formRoot.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="submit"]):not([type="button"])')
        ).filter(isVisible);

        if (rawInputs.length === 0) return [];

        const metas = rawInputs.map(getInputMeta);
        const titleFields = metas.filter(m => m.kind === 'title');
        const pathFields = metas.filter(m => m.kind === 'path');

        const pairs = [];

        if (titleFields.length > 0 && pathFields.length > 0) {
            // Pair each Title input with its matching Path input in DOM order (EN, ES, FR...)
            const count = Math.max(titleFields.length, pathFields.length);
            for (let i = 0; i < count; i++) {
                const t = titleFields[i] || null;
                const p = pathFields[i] || null;
                if (t && p && t.el === p.el) continue; // Hard guard: never overwrite Title with Path!
                const langLabel = (t && t.lang) || (p && p.lang) || (i === 0 ? 'EN' : `Idioma #${i + 1}`);
                pairs.push({ lang: langLabel, titleEl: t ? t.el : null, pathEl: p ? p.el : null });
            }
        } else if (rawInputs.length >= 2 && rawInputs.length % 2 === 0) {
            // Clean structural fallback ONLY inside Page Information form: alternating [Title, Path] pairs
            for (let i = 0; i < rawInputs.length; i += 2) {
                pairs.push({
                    lang: i === 0 ? 'EN' : `Idioma #${(i / 2) + 1}`,
                    titleEl: rawInputs[i],
                    pathEl: rawInputs[i + 1]
                });
            }
        }

        return pairs;
    };

    // Collect helpful DOM snapshot when a step gets stuck
    const collectDomDiagnostics = () => {
        const docs = getAllDocs();
        const visibleButtons = [];
        const visibleInputs = [];
        const modals = [];
        const sectionItems = [];
        const contentWidgets = [];
        const hoverControls = [];

        for (const doc of docs) {
            try {
                doc.querySelectorAll('button, a, [role="button"], [role="menuitem"]').forEach(el => {
                    const txt = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
                    const aria = el.getAttribute('aria-label') || '';
                    if ((txt || aria) && isVisible(el) && visibleButtons.length < 45) {
                        visibleButtons.push({
                            tag: el.tagName,
                            id: el.id || undefined,
                            aria: aria || undefined,
                            title: el.getAttribute('title') || undefined,
                            disabled: !isEnabled(el) || undefined,
                            classes: (el.className || '').toString().slice(0, 60) || undefined,
                            text: txt.slice(0, 60)
                        });
                    }
                });

                doc.querySelectorAll('[title], [data-qtip], [class*="html" i], [class*="edit-bar" i], [class*="widget-tool" i], [class*="widget-control" i], [class*="overlay" i] a, [class*="overlay" i] button, [class*="overlay" i] div').forEach(el => {
                    if (!isVisible(el) || hoverControls.length >= 35) return;
                    const cls = (el.className || '').toString();
                    const title = el.getAttribute('title') || el.getAttribute('data-qtip') || '';
                    const txt = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
                    if (title || /html|edit|gear|pencil|code|source|tool|control/i.test(cls) || /^(html|edit|save|source)$/i.test(txt)) {
                        hoverControls.push({
                            tag: el.tagName,
                            id: el.id || undefined,
                            title: title || undefined,
                            aria: el.getAttribute('aria-label') || undefined,
                            classes: cls.slice(0, 80) || undefined,
                            text: txt.slice(0, 40) || undefined
                        });
                    }
                });

                doc.querySelectorAll('#cmsc-page-editor-ct .MuiGrid-item, #cmsc-page-editor-ct [class*="Card"], #cmsc-page-editor-ct [role="button"]').forEach(el => {
                    if (isVisible(el) && sectionItems.length < 25) {
                        const t = (el.innerText || '').trim().replace(/\s+/g, ' ');
                        if (t) sectionItems.push({ tag: el.tagName, text: t.slice(0, 70), hasBtn: Boolean(el.querySelector('button')) });
                    }
                });

                doc.querySelectorAll('[data-widget-name], .ddc-content, .content-raw, .ws-accordion-content, [class*="empty-one" i], [id*="raw-content" i], [class*="raw-content" i]').forEach(w => {
                    if (contentWidgets.length < 25) {
                        const inFooter = Boolean(w.closest('footer, .ddc-footer, [id*="footer" i], [class*="footer" i]'));
                        const inHeader = Boolean(w.closest('header, .ddc-header, [id*="header" i], [class*="header" i]'));
                        const rect = w.getBoundingClientRect ? w.getBoundingClientRect() : { width: 0, height: 0 };
                        if (!inFooter && !inHeader) {
                            contentWidgets.push({
                                widgetName: w.getAttribute('data-widget-name') || undefined,
                                widgetId: w.getAttribute('data-widget-id') || undefined,
                                id: w.id || undefined,
                                visible: isVisible(w),
                                size: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
                                textSample: (w.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50),
                                classes: (w.className || '').toString().slice(0, 65)
                            });
                        }
                    }
                });

                doc.querySelectorAll('input, textarea').forEach(el => {
                    if (isVisible(el) && visibleInputs.length < 25) {
                        const meta = getInputMeta(el);
                        visibleInputs.push({
                            tag: el.tagName,
                            type: el.type || undefined,
                            id: el.id || undefined,
                            name: el.name || undefined,
                            aria: el.getAttribute('aria-label') || undefined,
                            ariaLabelledBy: el.getAttribute('aria-labelledby') || undefined,
                            detectedLabel: meta.labelText || undefined,
                            detectedKind: meta.kind || undefined,
                            value: (el.value || '').slice(0, 60)
                        });
                    }
                });

                doc.querySelectorAll('[role="dialog"], .x-window, .MuiDialog-root, #cmsc-footer, #cmsc-body').forEach(m => {
                    if (isVisible(m) && modals.length < 10) {
                        modals.push({
                            id: m.id || undefined,
                            className: (m.className || '').toString().slice(0, 80),
                            textSample: (m.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 140)
                        });
                    }
                });
            } catch (e) {}
        }

        return {
            url: window.location.href,
            stepDelayMs: STEP_DELAY,
            composerBusy: isComposerBusy(),
            docsAccessible: docs.length,
            totalFrames: window.frames.length,
            modals,
            sectionItems,
            contentWidgets,
            hoverControls,
            visibleInputs,
            visibleButtons
        };
    };

    const waitForReady = async (predicate, desc = 'element', { timeout = 15000, interval = 250, requireEnabled = true, stableMs = 450 } = {}) => {
        const start = Date.now();
        while (Date.now() - start < timeout) {
            try {
                if (!isComposerBusy()) {
                    const hit = predicate();
                    if (hit && hit.el && isVisible(hit.el) && (!requireEnabled || isEnabled(hit.el))) {
                        if (stableMs > 0) await sleep(stableMs);
                        if (hit.el.isConnected && isVisible(hit.el) && (!requireEnabled || isEnabled(hit.el))) {
                            return hit;
                        }
                    }
                }
            } catch (e) {}
            await sleep(interval);
        }
        throw new Error(`Timeout (${timeout / 1000}s) esperando: ${desc}`);
    };

    const waitForCondition = async (predicate, desc = 'condición', { timeout = 15000, interval = 250, stableMs = 400 } = {}) => {
        const start = Date.now();
        while (Date.now() - start < timeout) {
            try {
                if (!isComposerBusy()) {
                    const res = predicate();
                    if (res && (!Array.isArray(res) || res.length > 0)) {
                        if (stableMs > 0) await sleep(stableMs);
                        const res2 = predicate();
                        if (res2 && (!Array.isArray(res2) || res2.length > 0)) {
                            return res2;
                        }
                    }
                }
            } catch (e) {}
            await sleep(interval);
        }
        throw new Error(`Timeout (${timeout / 1000}s) esperando: ${desc}`);
    };

    const humanClick = async (el, desc = 'element') => {
        if (!el) throw new Error(`Elemento nulo al hacer clic en: ${desc}`);
        const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        highlightEl(el, '#f59e0b');
        await sleep(220);

        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 10, height: 10 };
        const clientX = rect.left + rect.width / 2;
        const clientY = rect.top + rect.height / 2;
        const mouseOpts = { bubbles: true, cancelable: true, view: win, clientX, clientY, button: 0, buttons: 1 };

        try { el.dispatchEvent(new PointerEvent('pointerdown', { ...mouseOpts, pointerId: 1, pointerType: 'mouse' })); } catch (e) {}
        el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        try { el.dispatchEvent(new PointerEvent('pointerup', { ...mouseOpts, pointerId: 1, pointerType: 'mouse' })); } catch (e) {}
        el.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
        if (typeof el.click === 'function') {
            el.click();
        } else {
            el.dispatchEvent(new MouseEvent('click', mouseOpts));
        }

        highlightEl(el, '#10b981');
        const tagDesc = `<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}>`;
        sendMsg(`Clic en ${desc} ${tagDesc}`);
    };

    const setNativeValue = (input, value) => {
        const win = (input.ownerDocument && input.ownerDocument.defaultView) || window;
        const prevValue = input.value;
        const proto = input.tagName === 'TEXTAREA'
            ? win.HTMLTextAreaElement.prototype
            : win.HTMLInputElement.prototype;
        const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

        if (nativeSetter) {
            nativeSetter.call(input, value);
        } else {
            input.value = value;
        }

        // Force React 16+ internal value tracker to see the state change
        const tracker = input._valueTracker;
        if (tracker) {
            tracker.setValue(prevValue === value ? '__reset__' : prevValue);
        }

        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const humanType = async (input, text, desc = 'input') => {
        if (!input) throw new Error(`Campo nulo al escribir en: ${desc}`);
        input.scrollIntoView({ block: 'center', inline: 'center' });
        input.focus();
        highlightEl(input, '#3b82f6');
        await sleep(160);

        setNativeValue(input, '');
        await sleep(120);

        setNativeValue(input, text);
        input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a' }));
        await sleep(150);

        // Blur so React/MUI field validation runs and clears any error / enables submit
        input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
        input.blur();

        highlightEl(input, '#10b981');
        sendMsg(`Campo ${desc} = "${text}"`);
        await sleep(250);
    };

    // Semantic finders (NO ephemeral #ext-genNNN IDs!)
    const findAddPageBtn = () => {
        return queryAcrossDocs('[aria-label="Add Page"]') ||
               findClickableByText(/^Add Page$/i);
    };

    const findCreateNewPageBtn = () => {
        return queryAcrossDocs('[aria-label="Add New Page"][role="button"]') ||
               queryAcrossDocs('button[aria-label="Add New Page"], a[aria-label="Add New Page"]') ||
               findClickableByText(/^Create New Page$/i, 'button, a, [role="button"]') ||
               queryAcrossDocs('[aria-label="Add New Page"]') ||
               findClickableByText(/^Create New Page$/i, 'span, div');
    };

    try {
        const assignOnly = config.mode === 'assign_inventory_only';
        sendMsg(`🚀 Iniciando en Composer (${assignOnly ? 'Solo asignar inventario' : 'Construcción completa'}, espera: ${STEP_DELAY}ms)...`, 'info');

        if (assignOnly) {
            for (let s = 1; s <= 8; s++) {
                reportStep(s, 'skipped', 'Omitido (modo solo asignar inventario).');
            }
        } else {

        // ── PASO 1: Abrir menú "Add Page" ─────────────────────────────
        if (findCreateNewPageBtn() || findPageInfoFieldPairs().length > 0) {
            reportStep(1, 'done', 'Modal de nueva página ya estaba abierto.');
        } else {
            reportStep(1, 'running', 'Buscando botón "Add Page" en la barra lateral...', 'Abrir "Add Page"');
            const addPageHit = await waitForReady(findAddPageBtn, 'botón "Add Page"', { timeout: 15000, stableMs: 400 });
            await humanClick(addPageHit.el, '"Add Page"');
            sendMsg(`Esperando ${STEP_DELAY}ms a que cargue el modal de Add Page...`, 'info');
            await waitUntilIdle(STEP_DELAY);
            reportStep(1, 'done', 'Menú "Add Page" abierto y estabilizado.');
        }

        // ── PASO 2: Seleccionar "Create New Page" ─────────────────────
        if (findPageInfoFieldPairs().length > 0) {
            reportStep(2, 'done', 'Formulario de Page Information ya estaba abierto.');
        } else {
            reportStep(2, 'running', 'Esperando botón azul "Create New Page"...', 'Clic "Create New Page"');
            const createOptHit = await waitForReady(findCreateNewPageBtn, 'botón "Create New Page"', { timeout: 15000, stableMs: 550 });
            await humanClick(createOptHit.el, '"Create New Page"');
            sendMsg(`Esperando ${STEP_DELAY}ms a que cargue el formulario Page Information...`, 'info');
            await waitUntilIdle(STEP_DELAY);

            if (findPageInfoFieldPairs().length === 0) {
                await sleep(1000);
                const stillThere = findCreateNewPageBtn();
                if (findPageInfoFieldPairs().length === 0 && stillThere) {
                    sendMsg('El botón "Create New Page" sigue visible; reintentando clic...', 'warn');
                    await humanClick(stillThere.el, '"Create New Page" (reintento)');
                    await waitUntilIdle(STEP_DELAY);
                }
            }
            reportStep(2, 'done', 'Botón "Create New Page" presionado.');
        }

        // ── PASO 3: Llenar Title, Path (todos los idiomas) y Sitemaps ──
        reportStep(3, 'running', 'Detectando campos Page Title y Page Path (EN / ES / FR)...', 'Llenar formulario');
        const pairs = await waitForCondition(findPageInfoFieldPairs, 'campos Page Title y Page Path', { timeout: 15000, stableMs: 450 });
        sendMsg(`Se detectaron ${pairs.length} bloque(s) de idioma en el formulario (${pairs.map(p => p.lang).join(', ')}).`, 'info');

        for (let idx = 0; idx < pairs.length; idx++) {
            const pair = pairs[idx];
            const tag = pairs.length > 1 ? ` [${pair.lang}]` : '';

            if (pair.titleEl) {
                await humanType(pair.titleEl, config.title, `Page Title${tag}`);
                // Give Composer time to run its auto-slug generator so it won't overwrite our Path afterwards
                await sleep(750);
            }

            if (pair.pathEl) {
                if (pair.titleEl && pair.pathEl === pair.titleEl) {
                    throw new Error(`Protección activada: Path${tag} apuntaba al mismo elemento que Title.`);
                }
                await humanType(pair.pathEl, config.path, `Page Path${tag}`);
                await sleep(300);

                // Double-check Composer did not revert or double-prefix the Path
                if (pair.pathEl.value !== config.path) {
                    sendMsg(`Ajustando Path${tag} (tenía "${pair.pathEl.value}") → "${config.path}"`, 'warn');
                    await humanType(pair.pathEl, config.path, `Page Path${tag} (verificado)`);
                }
            }
        }

        // Sitemaps checkboxes (optional — some sites don't show sitemap checkboxes in this modal)
        const htmlCbHit = queryAcrossDocs(
            'input[aria-label*="add-to-html-sitemap" i], div.sitemap-field-container > div.MuiFormGroup-root > div:nth-of-type(1) input[type="checkbox"], div.sitemap-field-container input[type="checkbox"]',
            false
        );
        const xmlCbHit = queryAcrossDocs(
            'input[aria-label*="add-to-xml-sitemap" i], #xml-sitemap-options-id input[type="checkbox"]',
            false
        );

        let smDetails = [];
        if (!htmlCbHit && !xmlCbHit) {
            sendMsg('Este sitio no muestra opciones de HTML/XML Sitemap en el modal (omitido).', 'info');
            smDetails.push('Sin opciones de Sitemap');
        } else {
            if (htmlCbHit) {
                const wantHtml = Boolean(config.addHtmlSitemap);
                if (htmlCbHit.el.checked !== wantHtml) {
                    await humanClick(htmlCbHit.el, `Checkbox HTML Sitemap (${wantHtml ? 'marcar' : 'desmarcar'})`);
                    await sleep(400);
                }
                smDetails.push(wantHtml ? 'HTML✓' : 'HTML✗');
            }
            if (xmlCbHit) {
                const wantXml = Boolean(config.addXmlSitemap);
                if (xmlCbHit.el.checked !== wantXml) {
                    await humanClick(xmlCbHit.el, `Checkbox XML Sitemap (${wantXml ? 'marcar' : 'desmarcar'})`);
                    await sleep(400);
                }
                smDetails.push(wantXml ? 'XML✓' : 'XML✗');
            }
        }

        // Wait for form validation to settle & enable "Create Page"
        await waitUntilIdle(Math.max(1000, STEP_DELAY * 0.75));
        reportStep(3, 'done', `${pairs.length} idioma(s) completados (${smDetails.join(', ')})`);

        // ── PASO 4: Clic en "Create Page" ─────────────────────────────
        reportStep(4, 'running', 'Esperando botón "Create Page" habilitado...', 'Crear página');
        const submitHit = await waitForReady(() => {
            return queryAcrossDocs('[aria-label="Create Page"]') ||
                   findClickableByText(/^Create Page$/i, '#cmsc-footer button, button') ||
                   queryAcrossDocs('#cmsc-footer > button');
        }, 'botón "Create Page" habilitado', { timeout: 10000, requireEnabled: true, stableMs: 500 });

        await humanClick(submitHit.el, '"Create Page"');
        const canvasWait = Math.max(STEP_DELAY * 2.5, 4000);
        sendMsg(`Página enviada. Esperando ${canvasWait / 1000}s a que cargue el canvas...`, 'info');
        await waitUntilIdle(canvasWait, 15000);
        reportStep(4, 'done', 'Página creada y canvas cargado.');

        // ── PASOS 5 Y 6: Sección "Content Centered" y Contenido SEO ───
        const isHeaderOrCloseBtn = (el) => {
            if (!el) return true;
            if (el.closest('[data-testid="cmsc-header"], #cmsc-footer')) return true;
            const aria = (el.getAttribute('aria-label') || '').toLowerCase();
            if (aria.includes('close') || aria.includes('back')) return true;
            if (el.querySelector('[data-testid="CloseIcon"]')) return true;
            return false;
        };

        const findSectionAddButton = (exactNameRegex) => {
            for (const doc of getAllDocs()) {
                const container = doc.querySelector('#cmsc-page-editor-ct') || doc.body;
                if (!container) continue;

                // Find the EXACT section card label (e.g. strictly "Content Centered", NOT "Content & CTAs" and NOT "Content Centered Over Background")
                const textNodes = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6, p, span, div')).filter(el => {
                    if (!isVisible(el) || el.closest('[data-testid="cmsc-header"], #cmsc-footer')) return false;
                    const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                    return t.length > 0 && t.length <= 40 && exactNameRegex.test(t);
                });

                // Prefer leaf / shortest nodes
                textNodes.sort((a, b) => (a.children ? a.children.length : 0) - (b.children ? b.children.length : 0));

                for (const labelEl of textNodes) {
                    let curr = labelEl.parentElement;
                    for (let depth = 0; depth < 6 && curr && curr !== container; depth++) {
                        // Look STRICTLY for a real <button> labeled "Add" inside this exact card!
                        const addBtns = Array.from(curr.querySelectorAll('button')).filter(b => {
                            if (!isVisible(b) || isHeaderOrCloseBtn(b)) return false;
                            const bt = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim();
                            return /^Add$/i.test(bt);
                        });
                        // Must match exactly ONE "Add" button (meaning curr is THIS single card, not the whole list of cards!)
                        if (addBtns.length === 1) {
                            return { el: addBtns[0], doc, matchedBy: `Add button for "${(labelEl.innerText || '').trim()}"` };
                        }
                        if (addBtns.length > 1) {
                            // Climbed too high (reached parent of multiple cards)
                            break;
                        }
                        curr = curr.parentElement;
                    }
                }
            }
            return null;
        };

        const findSectionSearchInput = () => {
            return queryAcrossDocs('#cmsc-page-editor-ct input[placeholder*="Search" i]') ||
                   queryAcrossDocs('input[placeholder="Search All..."]') ||
                   queryAcrossDocs('#cmsc-page-editor-ct input[type="text"], #cmsc-page-editor-ct input[type="search"]');
        };

        const findSectionCategory = (catRegex) => {
            for (const doc of getAllDocs()) {
                const container = doc.querySelector('#cmsc-page-editor-ct') || doc.body;
                if (!container) continue;
                const items = Array.from(container.querySelectorAll('button, [role="button"], [role="tab"], li, div')).filter(el => {
                    if (!isVisible(el) || isHeaderOrCloseBtn(el)) return false;
                    const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                    return t.length > 0 && t.length <= 35 && catRegex.test(t);
                });
                items.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
                if (items.length > 0) {
                    const target = items[0].closest('button, [role="button"], [role="tab"], li') || items[0];
                    return { el: target, doc };
                }
            }
            return null;
        };

        const findDoneBtn = () => {
            return queryAcrossDocs('#cmsc-footer button[aria-label="Done"]') ||
                   queryAcrossDocs('[aria-label="Done"]') ||
                   findClickableByText(/^Done$/i, '#cmsc-footer button, #cmsc-page-editor-ct button, button');
        };

        const layoutSections = Array.isArray(config.layoutSections)
            ? config.layoutSections
            : (config.seoContent ? ['Inventory Search Results', 'Content Centered', 'Lead Form', 'Contact and Map'] : []);
        const layoutName = config.layoutName || 'SRP Basic 1/No images';

        // Build exact & flexible regexes for a section name (e.g. "Contact and Map" matches "Contact & Map", "Content w/ Image Left" matches exact!)
        const buildSectionMatchers = (rawName) => {
            const clean = rawName.trim();
            const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const flexPattern = esc(clean)
                .replace(/\\s\+| /g, '\\s+')
                .replace(/w\\?\//gi, '(?:w\\/|with)')
                .replace(/\band\b|&/gi, '(?:and|&)');
            const exactRx = new RegExp(`^${flexPattern}$`, 'i');
            const looseRx = new RegExp(flexPattern, 'i');
            // Search query variants for "Search All..."
            const queries = [clean];
            if (/\band\b/i.test(clean)) queries.push(clean.replace(/\band\b/gi, '&'));
            else if (/&/.test(clean)) queries.push(clean.replace(/&/g, 'and'));
            if (/w\//i.test(clean)) queries.push(clean.replace(/w\//gi, 'with'));
            // Short fallback query if full phrase returns nothing
            const firstTwo = clean.split(/\s+/).slice(0, 2).join(' ');
            if (firstTwo && !queries.includes(firstTwo)) queries.push(firstTwo);
            // Sections that have similarly-named neighbors MUST only match exactRx so we never pick "Empty - 50/50", "Vehicle Lead Form", or "Content Centered Over Background"
            const disallowLoose = /^(?:empty|content\s*centered|lead\s*form|raw\s*html\s*content|content\s*(?:w\/|with)\s*image\s*(?:left|right))$/i.test(clean);
            return { exactRx, looseRx, queries, disallowLoose };
        };

        const findAddSectionBtn = () => {
            for (const doc of getAllDocs()) {
                const btns = Array.from(doc.querySelectorAll('#cmsc-footer button, button.MuiButton-root'));
                for (const b of btns) {
                    if (!isVisible(b)) continue;
                    const t = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim();
                    if (/^\+?\s*Add Section$/i.test(t) || /Add Section/i.test(t)) {
                        return { el: b, doc };
                    }
                }
            }
            return findClickableByText(/^\+?\s*Add Section$/i, 'button');
        };

        const isSectionLibraryOpen = () => Boolean(
            findDoneBtn() ||
            findSectionSearchInput()
        );

        const ensureSectionLibraryOpen = async () => {
            if (isSectionLibraryOpen()) return;
            const addSectionHit = await waitForReady(findAddSectionBtn, 'botón real "+ Add Section"', { timeout: 15000, stableMs: 500 });
            await humanClick(addSectionHit.el, 'botón "+ Add Section"');
            await waitUntilIdle(STEP_DELAY);

            if (!isSectionLibraryOpen()) {
                await sleep(1000);
                const retryBtn = findAddSectionBtn();
                if (!isSectionLibraryOpen() && retryBtn) {
                    sendMsg('La librería de secciones aún no abre; reintentando clic en "+ Add Section"...', 'warn');
                    await humanClick(retryBtn.el, 'botón "+ Add Section" (reintento)');
                    await waitUntilIdle(STEP_DELAY);
                }
            }
        };

        // ── PASO 5: Aplicar Layout (múltiples sections en orden exacto) ──
        if (!layoutSections.length) {
            reportStep(5, 'skipped', 'Omitido (Layout sin secciones).');
        } else {
            reportStep(5, 'running', `Abriendo Section Library para Layout "${layoutName}" (${layoutSections.length} sections)...`, 'Abrir Add Section');
            await ensureSectionLibraryOpen();

            const addedNames = [];
            for (let i = 0; i < layoutSections.length; i++) {
                const secName = layoutSections[i];
                const stepTag = `[${i + 1}/${layoutSections.length}]`;
                reportStep(5, 'running', `${stepTag} Buscando y añadiendo "${secName}"...`, `${stepTag} ${secName}`);

                // Make sure Section Library is still open (re-open if Composer closed it after previous Add)
                await ensureSectionLibraryOpen();

                const { exactRx, looseRx, queries, disallowLoose } = buildSectionMatchers(secName);
                let addCardHit = null;

                // Try each search query variant inside "Search All..."
                const searchHit = findSectionSearchInput();
                for (let qIdx = 0; qIdx < queries.length; qIdx++) {
                    const qText = queries[qIdx];
                    if (searchHit) {
                        const currSearchVal = (searchHit.el.value || '').trim();
                        if (currSearchVal.toLowerCase() !== qText.toLowerCase()) {
                            sendMsg(`${stepTag} Buscando "${qText}" en Section Library...`, 'info');
                            await humanType(searchHit.el, qText, `Buscador (${qText})`);
                            await waitUntilIdle(Math.max(900, STEP_DELAY * 0.7));
                        }
                    }

                    // Strict exact match first (crucial so "Content Centered" / "Lead Form" / "Content w/ Image Left" NEVER match wrong cards!)
                    addCardHit = findSectionAddButton(exactRx);
                    if (addCardHit) break;

                    if (!disallowLoose) {
                        addCardHit = findSectionAddButton(looseRx);
                        if (addCardHit) break;
                    }
                }

                // Final waitForReady check
                if (!addCardHit) {
                    addCardHit = await waitForReady(
                        () => findSectionAddButton(exactRx) || (!disallowLoose ? findSectionAddButton(looseRx) : null),
                        `botón "Add" de la sección "${secName}"`,
                        { timeout: 8000, stableMs: 450 }
                    );
                }

                sendMsg(`${stepTag} Encontrado: ${addCardHit.matchedBy}. Añadiendo "${secName}"...`, 'success');
                await humanClick(addCardHit.el, `botón "Add" de "${secName}"`);
                addedNames.push(secName);
                await waitUntilIdle(STEP_DELAY);
            }

            // Click "Done" in Section Library footer after all layout sections are added
            const doneHit = await waitForReady(findDoneBtn, 'botón "Done"', { timeout: 8000, stableMs: 450 }).catch(() => null);
            if (doneHit) {
                reportStep(5, 'running', 'Confirmando todas las secciones con "Done"...', 'Confirmar Done');
                await humanClick(doneHit.el, '"Done"');
                await waitUntilIdle(STEP_DELAY);
            }

            // Close the Page Designer / Sections drawer
            const closeDrawerHit = queryAcrossDocs('[data-testid="cmsc-header"] button[aria-label="close"]') ||
                                   queryAcrossDocs('button[aria-label="close"]');
            if (closeDrawerHit) {
                reportStep(5, 'running', 'Cerrando ventana de secciones...', 'Cerrar panel');
                await humanClick(closeDrawerHit.el, 'Cerrar panel Page Designer');
                await waitUntilIdle(STEP_DELAY);
            }

            reportStep(5, 'done', `Layout "${layoutName}" aplicado (${addedNames.length}/${layoutSections.length}): ${addedNames.join(' → ')}`);
        }

        // ── PASO 6: Inyectar Breadcrumbs (si se pidió en Raw HTML Content) + SEO Content HTML y Guardar ──
        const breadcrumbHtmlToInject = String(config.breadcrumbHtml || '').trim();
        const seoBlocksToInject = (Array.isArray(config.seoBlocks) && config.seoBlocks.length > 0)
            ? config.seoBlocks.filter(b => b && String(b.html || '').trim().length > 0)
            : (config.seoContent ? [{ index: 0, role: 'full', section: 'Content Centered', heading: 'SEO Completo', html: config.seoContent }] : []);

        if (!seoBlocksToInject.length && !breadcrumbHtmlToInject) {
            reportStep(6, 'skipped', 'Omitido (no se ingresó SEO Content ni Breadcrumbs).');
        } else {
            const isInHeaderOrFooter = (el) => {
                if (!el) return false;
                if (el.closest('header, footer, .ddc-header, .ddc-footer, #hd, #ft, .page-hd, .page-ft')) return true;
                let curr = el;
                for (let i = 0; i < 8 && curr && curr !== curr.ownerDocument.body; i++) {
                    const idCls = `${curr.id || ''} ${curr.className || ''} ${curr.getAttribute ? (curr.getAttribute('data-widget-id') || '') : ''}`.toLowerCase();
                    if (/(?:^|[\s_-])(footer|header|site-footer|site-header|ddc-footer|ddc-header|alert-banner|navigation)(?:$|[\s_-])/.test(idCls)) {
                        return true;
                    }
                    curr = curr.parentElement;
                }
                return false;
            };

            const filledWidgetKeys = new Set();
            const getWidgetKey = (el) => {
                if (!el) return null;
                return el.getAttribute('data-widget-id') || el.id || null;
            };

            // ── v2.4.0: Mapeo ORDINAL estricto de widgets de contenido ──
            // "Content Centered" y "Content w/ Image Left/Right" tienen 1 widget `content-default` cada uno.
            // Los Content w/ Image traen texto de ejemplo (NO muestran "[ Click to Edit ]"), así que NO se puede
            // buscar por ese texto. Además, la sección "Inventory Search Results" tiene su propio content que NO se usa
            // y debe excluirse. Bloque SEO #k → k-ésimo widget content-default del cuerpo (fuera de Inventory).
            const INVENTORY_HINT_RX = /inventory-search-results|inventory-listing|ws-inv-|srp-/i;

            const getInventorySectionRoot = (doc, contentWidgets) => {
                const invEls = Array.from(doc.querySelectorAll(
                    '[data-widget-name^="ws-inv"], .ws-inv-listing, .ws-inv-facets, .ws-inv-filters, .ws-inv-paging'
                )).filter(el => !isInHeaderOrFooter(el));
                if (!invEls.length || !contentWidgets.length) return null;
                const invEl = invEls[0];
                const all = [invEl, ...contentWidgets];
                // Lowest common ancestor between inventory widget and ALL body content widgets = contenedor de secciones
                let lca = invEl.parentElement;
                while (lca && !all.every(n => lca.contains(n))) lca = lca.parentElement;
                if (!lca) return null;
                // Section root de Inventory = hijo directo del contenedor que contiene al widget de inventario
                let root = invEl;
                while (root.parentElement && root.parentElement !== lca) root = root.parentElement;
                return root === lca ? null : root;
            };

            const isInsideInventoryByHint = (el) => {
                let curr = el.parentElement;
                for (let i = 0; i < 12 && curr && curr !== curr.ownerDocument.body; i++) {
                    const sig = `${curr.id || ''} ${(curr.className && curr.className.toString) ? curr.className.toString() : ''} ${curr.getAttribute ? (curr.getAttribute('data-name') || curr.getAttribute('data-section-name') || curr.getAttribute('data-widget-name') || '') : ''}`;
                    if (INVENTORY_HINT_RX.test(sig)) return true;
                    curr = curr.parentElement;
                }
                return false;
            };

            const getBodyContentWidgets = (doc) => {
                const raw = Array.from(
                    doc.querySelectorAll('[data-widget-name="content-default"], [data-widget-name*="content-default" i], .ddc-content.content-default')
                ).filter(el => {
                    if (!isVisible(el) || isInHeaderOrFooter(el)) return false;
                    if (el.parentElement && el.parentElement.closest('[data-widget-name="content-default"], .ddc-content.content-default')) return false;
                    return true;
                });
                const invRoot = getInventorySectionRoot(doc, raw);
                return raw.filter(el => !(invRoot && invRoot.contains(el)) && !isInsideInventoryByHint(el));
            };

            const getSectionSignature = (el) => {
                let curr = el.parentElement;
                const parts = [];
                for (let i = 0; i < 10 && curr && curr !== curr.ownerDocument.body; i++) {
                    parts.push(`${curr.id || ''} ${(curr.className && curr.className.toString) ? curr.className.toString() : ''}`);
                    curr = curr.parentElement;
                }
                return parts.join(' ').toLowerCase();
            };

            const findContentWidgetByOrdinal = (blockIdx) => {
                let best = null;
                for (const doc of getAllDocs()) {
                    const list = getBodyContentWidgets(doc);
                    if (!best || list.length > best.list.length) best = { doc, list };
                }
                if (!best || best.list.length <= blockIdx) return null;
                const w = best.list[blockIdx];
                const clickToEditLeaf = Array.from(w.querySelectorAll('p, span, div')).reverse().find(ch => isVisible(ch) && /Click to Edit/i.test(ch.innerText || ''));
                const bodyLeaf = Array.from(w.querySelectorAll('p, .content-body, [class*="editable" i], [class*="body" i]')).find(ch => isVisible(ch) && (ch.innerText || '').trim().length > 10);
                const leaf = clickToEditLeaf || bodyLeaf || w;
                return {
                    el: w,
                    leafEl: leaf,
                    doc: best.doc,
                    total: best.list.length,
                    matchedBy: `content #${blockIdx + 1}/${best.list.length} (excluyendo Inventory)`
                };
            };

            // (legacy, ya no se usa para mapear bloques)
            const findNextUnfilledContentWidget = (blockIdx) => {
                for (const doc of getAllDocs()) {
                    // Priority 1: Top-to-bottom main-body `content-default` widgets not yet filled in this run
                    const contentWidgets = Array.from(
                        doc.querySelectorAll('[data-widget-name="content-default"], [data-widget-name*="content-default" i], .ddc-content.content-default')
                    ).filter(el => {
                        if (!isVisible(el) || isInHeaderOrFooter(el)) return false;
                        // Avoid nested duplicate matches if an inner div also carries the class
                        if (el.parentElement && el.parentElement.closest('[data-widget-name="content-default"], .ddc-content.content-default')) return false;
                        return true;
                    });

                    // First look for unfilled content-default that still shows "[ Click to Edit ]"
                    for (const w of contentWidgets) {
                        const key = getWidgetKey(w);
                        if ((key && filledWidgetKeys.has(key)) || w.__ddcBuilderFilled) continue;
                        const txt = (w.innerText || w.textContent || '').replace(/\s+/g, ' ').trim();
                        if (/Click to Edit/i.test(txt)) {
                            const leaf = Array.from(w.querySelectorAll('p, span, div')).reverse().find(ch => isVisible(ch) && /Click to Edit/i.test(ch.innerText || '')) || w;
                            return { el: w, leafEl: leaf, doc, matchedBy: `content-default [Click to Edit] #${blockIdx + 1}` };
                        }
                    }

                    // Fallback by ordinal index among main-body content-default widgets
                    if (contentWidgets[blockIdx]) {
                        const w = contentWidgets[blockIdx];
                        const key = getWidgetKey(w);
                        if (!(key && filledWidgetKeys.has(key)) && !w.__ddcBuilderFilled) {
                            return { el: w, leafEl: w, doc, matchedBy: `content-default [${blockIdx + 1}/${contentWidgets.length}]` };
                        }
                    }

                    // Fallback Priority 2: Any main-body "[ Click to Edit ]" inside a content widget (excluding alert-banner / non-content widgets)
                    const fallbackLeaves = Array.from(doc.querySelectorAll('[data-widget-name*="content" i] p, [data-widget-name*="content" i] div, .ddc-content p, .ddc-content div')).filter(el => {
                        if (!isVisible(el) || isInHeaderOrFooter(el)) return false;
                        const w = el.closest('[data-widget-name], .ddc-content');
                        if (!w || w.__ddcBuilderFilled) return false;
                        const wName = (w.getAttribute('data-widget-name') || w.className || '').toLowerCase();
                        if (wName.includes('disclaimer') || wName.includes('page-title')) return false;
                        const key = getWidgetKey(w);
                        if (key && filledWidgetKeys.has(key)) return false;
                        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                        return /^\[?\s*Click to Edit\s*\]?$/i.test(txt);
                    });
                    if (fallbackLeaves.length > 0) {
                        const firstLeaf = fallbackLeaves[0];
                        const w = firstLeaf.closest('[data-widget-name], .ddc-content') || firstLeaf;
                        return { el: w, leafEl: firstLeaf, doc, matchedBy: 'primer [ Click to Edit ] disponible' };
                    }
                }
                return null;
            };

            const hoverElement = async (el) => {
                const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
                el.scrollIntoView({ block: 'center', inline: 'center' });
                await sleep(250);
                const rect = el.getBoundingClientRect();
                const cx = rect.left + rect.width / 2;
                const cy = rect.top + rect.height / 2;
                const rx = rect.right - 20;
                const ry = rect.top + 15;
                const moveOpts = (x, y) => ({ bubbles: true, cancelable: true, view: win, clientX: x, clientY: y });

                for (const target of [el, el.parentElement].filter(Boolean)) {
                    try { target.dispatchEvent(new PointerEvent('pointerover', { ...moveOpts(cx, cy), pointerType: 'mouse' })); } catch (e) {}
                    try { target.dispatchEvent(new PointerEvent('pointerenter', { ...moveOpts(cx, cy), bubbles: false, pointerType: 'mouse' })); } catch (e) {}
                    target.dispatchEvent(new MouseEvent('mouseover', moveOpts(cx, cy)));
                    target.dispatchEvent(new MouseEvent('mouseenter', { ...moveOpts(cx, cy), bubbles: false }));
                    target.dispatchEvent(new MouseEvent('mousemove', moveOpts(cx, cy)));
                    target.dispatchEvent(new MouseEvent('mousemove', moveOpts(rx, ry)));
                }
            };

            // Pick the visible HTML toolbar icon closest to `targetWidgetEl` when multiple content widgets exist on the page!
            const findWidgetHtmlIcon = (targetWidgetEl = null) => {
                const htmlSelectors = [
                    '[title="View HTML Source"]',
                    '[title="Edit HTML"]',
                    '[title="HTML"]',
                    '[title*="HTML Source" i]',
                    '[title*="Edit HTML" i]',
                    '[title*="HTML" i]',
                    '[data-qtip*="HTML" i]',
                    '[aria-label="Edit HTML"]',
                    '[aria-label="HTML"]',
                    '[aria-label*="HTML" i]',
                    'a.html, button.html, div.html, span.html',
                    '[class*="edit-html" i]',
                    '[class*="html-icon" i]',
                    '[class*="icon-html" i]',
                    '[class*="widget-html" i]',
                    '.cke_button__source'
                ];

                const allHits = [];
                for (const doc of getAllDocs()) {
                    for (const sel of htmlSelectors) {
                        const els = Array.from(doc.querySelectorAll(sel)).filter(el => isVisible(el) && !el.closest('#cmsc-page-editor-ct'));
                        for (const el of els) {
                            allHits.push({ el, doc, matchedBy: sel });
                        }
                    }
                }

                if (allHits.length > 0) {
                    if (targetWidgetEl && targetWidgetEl.ownerDocument === allHits[0].doc) {
                        const wRect = targetWidgetEl.getBoundingClientRect();
                        allHits.sort((a, b) => {
                            const ra = a.el.getBoundingClientRect();
                            const rb = b.el.getBoundingClientRect();
                            const da = Math.hypot(ra.right - wRect.right, ra.top - wRect.top);
                            const db = Math.hypot(rb.right - wRect.right, rb.top - wRect.top);
                            return da - db;
                        });
                    }
                    return allHits[0];
                }

                const txtHit = findClickableByText(/^(HTML|Edit HTML|<>|<\/>)$/i, 'button, a, [role="button"], span, div, li');
                if (txtHit && !txtHit.el.closest('#cmsc-page-editor-ct')) {
                    return { ...txtHit, matchedBy: 'text("HTML")' };
                }
                return null;
            };

            const findRawHtmlTextarea = () => {
                return queryAcrossDocs('textarea.cke_source') ||
                       queryAcrossDocs('.cke_contents textarea') ||
                       queryAcrossDocs('.x-window textarea, [role="dialog"] textarea') ||
                       queryAcrossDocs('textarea[aria-label*="html" i], textarea[aria-label*="source" i], textarea[name*="content" i], textarea[name*="html" i]');
            };

            const findCodeMirror = () => {
                for (const doc of getAllDocs()) {
                    const cms = doc.querySelectorAll('.CodeMirror');
                    for (const cmEl of cms) {
                        if (isVisible(cmEl) && cmEl.CodeMirror) {
                            return { el: cmEl, cm: cmEl.CodeMirror, doc };
                        }
                    }
                }
                return null;
            };

            // Only match real HTML Source / modal editors (NEVER match arbitrary inline [contenteditable="true"] on the page canvas!)
            const findRichEditor = () => {
                return queryAcrossDocs('#contentWrap', false) ||
                       queryAcrossDocs('body.cke_editable', false);
            };

            const isAnyEditorOpen = () => Boolean(findRawHtmlTextarea() || findCodeMirror() || findRichEditor());

            // ── Preference Editor helpers (ícono "config widget" a la derecha del ícono HTML) ──
            const findPrefEditorWindow = (mustContain = '') => {
                for (const doc of getAllDocs()) {
                    const wins = Array.from(doc.querySelectorAll('.x-window, [role="dialog"]')).filter(w => {
                        if (!isVisible(w)) return false;
                        const t = (w.innerText || '').toLowerCase();
                        if (!t.includes('preference editor')) return false;
                        return !mustContain || t.includes(mustContain.toLowerCase());
                    });
                    if (wins.length > 0) return { el: wins[wins.length - 1], doc };
                }
                return null;
            };

            const findConfigIconCandidates = (htmlIconEl) => {
                const doc = htmlIconEl.ownerDocument;
                const hRect = htmlIconEl.getBoundingClientRect();
                const hMidY = hRect.top + hRect.height / 2;
                const sameRowRight = (el) => {
                    if (el === htmlIconEl || el.contains(htmlIconEl) || htmlIconEl.contains(el)) return false;
                    if (!isVisible(el)) return false;
                    const r = el.getBoundingClientRect();
                    if (r.width < 6 || r.width > 44 || r.height < 6 || r.height > 44) return false;
                    if (Math.abs((r.top + r.height / 2) - hMidY) > 10) return false;
                    const dx = r.left - hRect.right;
                    return dx >= -2 && dx <= 65;
                };
                const explicit = Array.from(doc.querySelectorAll(
                    '[class*="pref" i], [class*="config" i], [class*="setting" i], [class*="gear" i], [class*="wrench" i], [title*="Preference" i], [title*="Properties" i], [title*="Config" i], [title*="Setting" i], [data-qtip*="Preference" i], [data-qtip*="Config" i]'
                )).filter(sameRowRight);
                const generic = Array.from(doc.querySelectorAll('a, button, img, i, span, div, [role="button"]')).filter(sameRowRight);
                const seen = new Set();
                const ordered = [];
                // Sort RIGHT-TO-LEFT so the rightmost icon (Edit Preferences) is tried FIRST (avoiding middle icon)!
                for (const el of [...explicit, ...generic.sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left)]) {
                    const key = Math.round(el.getBoundingClientRect().left);
                    if (seen.has(key)) continue;
                    seen.add(key);
                    ordered.push(el);
                }
                return ordered.slice(0, 3);
            };

            const setPreferenceValue = async (prefWin, prefDoc, prefKey, value) => {
                const cellText = (c) => ((c && (c.innerText || c.textContent)) || '').replace(/\s+/g, ' ').trim();
                const findRow = () => {
                    const rows = Array.from(prefWin.querySelectorAll('.x-grid3-row, tr'));
                    for (const r of rows) {
                        const firstCell = r.querySelector('.x-grid3-col-0, .x-grid3-td-0, td');
                        // Coincidencia EXACTA (para no confundir widgetHeading con widgetHeadingElement)
                        if (firstCell && cellText(firstCell) === prefKey) return r;
                    }
                    return null;
                };

                let row = findRow();
                if (!row) {
                    const scroller = prefWin.querySelector('.x-grid3-scroller, .x-window-body');
                    if (scroller) {
                        for (let s = 1; s <= 10 && !row; s++) {
                            scroller.scrollTop = (scroller.scrollHeight / 10) * s;
                            await sleep(250);
                            row = findRow();
                        }
                    }
                }
                if (!row) throw new Error(`No se encontró la fila "${prefKey}" en Preference Editor.`);

                row.scrollIntoView({ block: 'center' });
                highlightEl(row, '#f59e0b');
                await sleep(350);

                // Match exact ExtJS value cell div (td.x-grid3-td-grid-value > div) from Composer DevTools recording
                const valueCell = row.querySelector('td.x-grid3-td-grid-value > div, td.x-grid3-td-grid-value, .x-grid3-col-1, .x-grid3-td-1, td:nth-of-type(2)') || row.querySelectorAll('td')[1] || row;

                if (cellText(valueCell) === value) {
                    sendMsg(`Preferencia ${prefKey} ya estaba en "${value}". Cerrando Preference Editor...`, 'info');
                    const cancelBtn = Array.from(prefWin.querySelectorAll('button')).find(b => isVisible(b) && /^Cancel$/i.test((b.innerText || b.textContent || '').trim()));
                    if (cancelBtn) await humanClick(cancelBtn, 'Cancel (ya estaba BLANK)');
                    await sleep(500);
                    return;
                }

                let input = valueCell.querySelector('input');
                if (!input || !isVisible(input)) {
                    await humanClick(valueCell, `celda Value de ${prefKey}`);
                    valueCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: prefDoc.defaultView || window }));
                    await sleep(500);
                    const floating = Array.from(prefDoc.querySelectorAll('.x-editor input, .x-grid-editor input, input.x-form-text, input.x-form-field')).filter(isVisible);
                    input = valueCell.querySelector('input') ||
                            (prefDoc.activeElement && prefDoc.activeElement.tagName === 'INPUT' ? prefDoc.activeElement : null) ||
                            floating[floating.length - 1] || null;
                }
                if (!input) throw new Error(`No se pudo activar el campo de "${prefKey}".`);

                input.focus();
                setNativeValue(input, value);
                input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
                input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
                await sleep(250);
                input.blur();
                await sleep(350);
                highlightEl(row, '#10b981');

                const committed = cellText(findRow()?.querySelector('td.x-grid3-td-grid-value > div, td.x-grid3-td-grid-value, .x-grid3-col-1, .x-grid3-td-1, td:nth-of-type(2)'));
                sendMsg(`Preferencia ${prefKey} = "${committed || value}"`, committed === value ? 'success' : 'info');

                const saveBtn = Array.from(prefWin.querySelectorAll('button')).find(b => isVisible(b) && /^Save$/i.test((b.innerText || b.textContent || '').trim()));
                if (!saveBtn) throw new Error('No se encontró el botón "Save" en Preference Editor.');
                await humanClick(saveBtn, 'botón "Save" de Preference Editor');

                // Esperar a que cierre la ventana
                const t0 = Date.now();
                while (Date.now() - t0 < 10000) {
                    if (!prefWin.isConnected || !isVisible(prefWin)) break;
                    await sleep(250);
                }
                await sleep(Math.min(STEP_DELAY, 1200));
            };

            const hoverWidgetForToolbar = async (widgetHit) => {
                await hoverElement(widgetHit.el);
                if (widgetHit.leafEl && widgetHit.leafEl !== widgetHit.el) {
                    await hoverElement(widgetHit.leafEl);
                }
                await sleep(650);
            };

            const clearWidgetHeading = async (blockIdx, blkTag) => {
                reportStep(6, 'running', `${blkTag}Quitando header del Content w/ Image (widgetHeading = BLANK)...`, `${blkTag}widgetHeading`);
                const widgetHit = await waitForReady(
                    () => findContentWidgetByOrdinal(blockIdx),
                    `${blkTag}widget #${blockIdx + 1} para configurar widgetHeading`,
                    { timeout: 10000, requireEnabled: false, stableMs: 400 }
                );

                // NEVER click inside the widget body (clicking enters inline text edit!); ONLY hover to surface the toolbar!
                await hoverWidgetForToolbar(widgetHit);
                let htmlIconHit = findWidgetHtmlIcon(widgetHit.el);
                if (!htmlIconHit) {
                    await sleep(500);
                    await hoverWidgetForToolbar(widgetHit);
                    htmlIconHit = findWidgetHtmlIcon(widgetHit.el);
                }
                if (!htmlIconHit) throw new Error('No apareció la barra de íconos del widget (HTML / config).');

                const candidates = findConfigIconCandidates(htmlIconHit.el);
                if (!candidates.length) throw new Error('No se encontró el ícono de config a la derecha del ícono HTML.');

                for (let c = 0; c < candidates.length; c++) {
                    // Re-hover para asegurar que la barra siga visible
                    await hoverWidgetForToolbar(widgetHit);
                    await humanClick(candidates[c], `${blkTag}Ícono config widget (${c + 1}/${candidates.length})`);

                    const t0 = Date.now();
                    let prefHit = null;
                    while (Date.now() - t0 < 6000 && !prefHit) {
                        await sleep(300);
                        // Detect Preference Editor immediately (do NOT require 'widgetheading' in innerText yet since row 19 may be scrolled below the fold!)
                        prefHit = findPrefEditorWindow();
                        if (!prefHit && isAnyEditorOpen()) break; // abrió el editor HTML por error
                    }

                    if (prefHit) {
                        sendMsg(`${blkTag}Preference Editor abierto. Buscando fila "widgetHeading"...`, 'info');
                        await setPreferenceValue(prefHit.el, prefHit.doc, 'widgetHeading', 'BLANK');
                        sendMsg(`${blkTag}✅ Header eliminado (widgetHeading = BLANK).`, 'success');
                        return true;
                    }

                    // Si se abrió el editor HTML por error, cancelarlo y probar el siguiente ícono
                    if (isAnyEditorOpen()) {
                        const cancelHit = findClickableByText(/^Cancel$/i, 'button, a, [role="button"]');
                        if (cancelHit) await humanClick(cancelHit.el, 'Cancel (editor equivocado)');
                        await waitForEditorClosed(6000);
                    }
                }
                throw new Error('El ícono de config no abrió el Preference Editor.');
            };

            const waitForEditorClosed = async (timeout = 10000) => {
                const start = Date.now();
                while (Date.now() - start < timeout) {
                    if (!isAnyEditorOpen() && !isComposerBusy()) {
                        await sleep(300);
                        if (!isAnyEditorOpen()) return true;
                    }
                    await sleep(250);
                }
                return false;
            };

            // ── Paso 6.0 (Opcional): Inyectar Breadcrumbs Schema.org en "Raw HTML Content" (Desktop + Mobile en CodeMirror 6) ──
            if (breadcrumbHtmlToInject) {
                reportStep(6, 'running', '[Breadcrumbs] Ubicando widget "Raw HTML Content" antes del inventario...', 'Breadcrumbs HTML');

                const findRawHtmlWidget = () => {
                    for (const doc of getAllDocs()) {
                        // Priority 1: Direct content-raw / raw-content / raw-html selectors (including 0-height empty widgets whose container is clickable!)
                        const rawWidgets = Array.from(
                            doc.querySelectorAll(
                                '[data-widget-name*="raw" i], [data-widget-id*="raw" i], [id*="raw-content" i], .content-raw, [class*="content-raw" i], [class*="raw-html" i], [class*="raw-content" i]'
                            )
                        ).filter(el => !isInHeaderOrFooter(el) && !el.closest('#cmsc-page-editor-ct'));

                        for (const w of rawWidgets) {
                            // Prefer a visible clickable element (either w itself, a visible child, or its closest visible container)
                            let target = isVisible(w) ? w : null;
                            if (!target) {
                                target = Array.from(w.querySelectorAll('div, p, span, a, button')).find(isVisible) || null;
                            }
                            if (!target) {
                                let p = w.parentElement;
                                for (let d = 0; d < 4 && p && p !== doc.body; d++) {
                                    if (isVisible(p)) { target = p; break; }
                                    p = p.parentElement;
                                }
                            }
                            if (target) {
                                const leaf = Array.from(target.querySelectorAll('p, span, div')).reverse().find(ch => isVisible(ch) && /Click to Edit|Raw HTML|Custom HTML/i.test(ch.innerText || '')) || target;
                                return { el: target, leafEl: leaf, doc, matchedBy: w.getAttribute('data-widget-name') || w.id || (w.className || '').toString().slice(0, 30) || 'content-raw' };
                            }
                        }

                        // Priority 2: Visible placeholder text mentioning "Raw HTML" / "Raw Content" in main body
                        const txtNode = Array.from(doc.querySelectorAll('div, p, span')).find(el => {
                            if (!isVisible(el) || isInHeaderOrFooter(el) || el.closest('#cmsc-page-editor-ct')) return false;
                            const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                            return t.length > 0 && t.length < 80 && /\bRaw\s+HTML\b|\bRaw\s+Content\b/i.test(t);
                        });
                        if (txtNode) {
                            return { el: txtNode.closest('[data-widget-name], .ddc-content, .mod') || txtNode, leafEl: txtNode, doc, matchedBy: 'text("Raw HTML")' };
                        }
                    }
                    return null;
                };

                const findCm6Editors = () => {
                    const out = [];
                    for (const doc of getAllDocs()) {
                        const els = Array.from(doc.querySelectorAll('div.cm-content')).filter(isVisible);
                        for (const el of els) out.push({ el, doc });
                    }
                    return out;
                };

                const insertIntoCm6 = async (cmEl, cmDoc, text, label) => {
                    cmEl.scrollIntoView({ block: 'center' });
                    await humanClick(cmEl, label);
                    cmEl.focus();
                    await sleep(180);

                    let ok = false;
                    try {
                        const sel = cmDoc.getSelection();
                        const range = cmDoc.createRange();
                        range.selectNodeContents(cmEl);
                        sel.removeAllRanges();
                        sel.addRange(range);
                        ok = cmDoc.execCommand('insertText', false, text);
                    } catch (e) {}

                    if (!ok || !cmEl.textContent || !cmEl.textContent.includes('BreadcrumbList')) {
                        try {
                            const dt = new DataTransfer();
                            dt.setData('text/plain', text);
                            cmEl.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
                        } catch (e) {
                            cmEl.textContent = text;
                        }
                    }
                    cmEl.dispatchEvent(new Event('input', { bubbles: true }));
                    highlightEl(cmEl, '#10b981');
                    sendMsg(`[Breadcrumbs] HTML pegado en ${label}.`, 'success');
                    await sleep(300);
                };

                // Poll directly for Raw HTML widget (without isComposerBusy() blocking!)
                let rawHit = null;
                const rawFindEnd = Date.now() + 8000;
                while (Date.now() < rawFindEnd && !rawHit) {
                    rawHit = findRawHtmlWidget();
                    if (rawHit) break;
                    await sleep(250);
                }

                if (rawHit) {
                    highlightEl(rawHit.el, '#f59e0b');
                    sendMsg(`[Breadcrumbs] Widget "Raw HTML Content" ubicado (${rawHit.matchedBy}). Haciendo clic...`, 'info');
                    await humanClick(rawHit.leafEl || rawHit.el, 'Widget "Raw HTML Content"');
                    await sleep(1000);
                } else {
                    sendMsg('[Breadcrumbs] Widget no visible en canvas (0px vacío); abriendo vía Page Designer (Edit Page)...', 'info');
                    const rightEditBtn = queryAcrossDocs('button.page-edit, .page-edit button, .page-edit, [class*="page-edit" i]');
                    if (rightEditBtn) {
                        await humanClick(rightEditBtn.el, '[Breadcrumbs] Edit Page lateral');
                        await sleep(1000);
                    }
                    // Expand "Raw HTML Content" section in Page Designer tree and click its widget node
                    const rawLi = (() => {
                        for (const doc of getAllDocs()) {
                            const root = doc.querySelector('#cmsc-page-editor-ct') || doc.body;
                            if (!root) continue;
                            const hit = Array.from(root.querySelectorAll('li')).find(li => {
                                if (!isVisible(li)) return false;
                                const t = (li.innerText || '').replace(/\s+/g, ' ').trim();
                                return /^Raw\s*HTML\s*Content\b/i.test(t);
                            });
                            if (hit) return hit;
                        }
                        return null;
                    })();
                    if (rawLi) {
                        for (let eTry = 0; eTry < 3; eTry++) {
                            const chev = rawLi.querySelector('[data-testid="ChevronRightIcon"]');
                            if (!chev || !isVisible(chev)) break;
                            await humanClick(chev.closest('button') || chev, '[Breadcrumbs] Expandir Raw HTML Content');
                            await sleep(500);
                        }
                        const rawBdi = Array.from(rawLi.querySelectorAll('bdi')).reverse().find(isVisible);
                        if (rawBdi) {
                            await humanClick(rawBdi, '[Breadcrumbs] Abrir widget Raw HTML desde árbol');
                            await sleep(1000);
                        }
                    }
                }

                // Wait for CodeMirror 6 (div.cm-content) or fallback editor
                let cm6List = [];
                const rawWaitEnd = Date.now() + 10000;
                while (Date.now() < rawWaitEnd) {
                    cm6List = findCm6Editors();
                    if (cm6List.length > 0 || isAnyEditorOpen()) break;
                    await sleep(250);
                }

                if (cm6List.length > 0) {
                    // If only 1 pane is visible, open the header view-mode dropdown and pick option 3 (Desktop & Mobile side-by-side!)
                    if (cm6List.length === 1) {
                        const modeBtnHit = queryAcrossDocs('[data-testid="cmsc-header"] > div > div > div:nth-of-type(1) > button') ||
                                           queryAcrossDocs('[data-testid="cmsc-header"] button');
                        if (modeBtnHit) {
                            await humanClick(modeBtnHit.el, '[Breadcrumbs] Selector Desktop & Mobile');
                            await sleep(500);
                            // Pick 3rd menu item (li:nth-of-type(3), matching "Desktop & Mobile" / side-by-side from recording)
                            const optHit = queryAcrossDocs('ul[role="menu"] li:nth-of-type(3) p, ul[role="menu"] li:nth-of-type(3), [role="menuitem"]:nth-of-type(3)') ||
                                           queryAcrossDocs('li:nth-of-type(3) p');
                            if (optHit) {
                                await humanClick(optHit.el.closest('li, [role="menuitem"]') || optHit.el, '[Breadcrumbs] Opción Desktop & Mobile (3ra)');
                                await sleep(700);
                                cm6List = findCm6Editors();
                            }
                        }
                    }

                    sendMsg(`[Breadcrumbs] Editores CodeMirror 6 detectados: ${cm6List.length} (Desktop${cm6List.length > 1 ? ' + Mobile' : ''}).`, 'info');
                    for (let pIdx = 0; pIdx < cm6List.length; pIdx++) {
                        const paneName = pIdx === 0 ? 'Desktop (cm-content #1)' : `Mobile (cm-content #${pIdx + 1})`;
                        await insertIntoCm6(cm6List[pIdx].el, cm6List[pIdx].doc, breadcrumbHtmlToInject, paneName);
                    }

                    // Click MUI Save button (button.MuiButton-contained)
                    const muiSaveHit = await waitForReady(() => {
                        return findClickableByText(/^Save$/i, 'button.MuiButton-contained, button') ||
                               queryAcrossDocs('button.MuiButton-contained');
                    }, '[Breadcrumbs] botón "Save" de Raw HTML Content', { timeout: 8000, stableMs: 350 });

                    await humanClick(muiSaveHit.el, '[Breadcrumbs] botón "Save" (Desktop + Mobile)');

                    // Wait until div.cm-content closes
                    const closeEnd = Date.now() + 10000;
                    while (Date.now() < closeEnd) {
                        if (findCm6Editors().length === 0) break;
                        await sleep(250);
                    }
                    await waitUntilIdle(STEP_DELAY);
                    sendMsg('[Breadcrumbs] ✅ Breadcrumbs guardados en Desktop y Mobile.', 'success');
                } else {
                    // Fallback for classic CodeMirror 5 / textarea / #contentWrap Raw HTML editor
                    const rawEditor = await waitForCondition(() => {
                        const cm = findCodeMirror();
                        if (cm) return { mode: 'codemirror', ...cm };
                        const ta = findRawHtmlTextarea();
                        if (ta) return { mode: 'textarea', ...ta };
                        const rich = findRichEditor();
                        if (rich) return { mode: 'rich', ...rich };
                        return null;
                    }, '[Breadcrumbs] editor de Raw HTML Content', { timeout: 8000, stableMs: 400 });

                    if (rawEditor.mode === 'codemirror') {
                        rawEditor.cm.setValue(breadcrumbHtmlToInject);
                        rawEditor.cm.save();
                    } else if (rawEditor.mode === 'textarea') {
                        setNativeValue(rawEditor.el, breadcrumbHtmlToInject);
                    } else {
                        rawEditor.el.textContent = breadcrumbHtmlToInject;
                        rawEditor.el.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                    await sleep(500);
                    const rawSaveHit = await waitForReady(() => {
                        return queryAcrossDocs('[aria-label="Save"][role="button"]') ||
                               findClickableByText(/^Save$/i, 'button, a, [role="button"]');
                    }, '[Breadcrumbs] botón "Save"', { timeout: 8000, stableMs: 350 });
                    await humanClick(rawSaveHit.el, '[Breadcrumbs] botón "Save"');
                    await waitForEditorClosed(10000);
                    await waitUntilIdle(STEP_DELAY);
                    sendMsg('[Breadcrumbs] ✅ Breadcrumbs guardados.', 'success');
                }
            }

            // Sequential loop across all SEO blocks (1 block for Basic layout, or Intro + N× Left/Right + Closing for SRP Standard w/ Images!)
            for (let bIdx = 0; bIdx < seoBlocksToInject.length; bIdx++) {
                const blk = seoBlocksToInject[bIdx];
                const blkTag = seoBlocksToInject.length > 1 ? `[Bloque ${bIdx + 1}/${seoBlocksToInject.length}] ` : '';
                const blkTitle = blk.heading || blk.section || `Bloque ${bIdx + 1}`;

                reportStep(6, 'running', `${blkTag}Ubicando sección "${blk.section || 'Content'}" para "${blkTitle}"...`, `${blkTag}${blk.section || 'HTML'}`);

                let targetWidgetEl = null;
                if (!isAnyEditorOpen()) {
                    const widgetHit = await waitForReady(
                        () => findContentWidgetByOrdinal(bIdx),
                        `${blkTag}widget de contenido #${bIdx + 1} (fuera de Inventory) para "${blkTitle}"`,
                        { timeout: 12000, requireEnabled: false, stableMs: 400 }
                    );

                    if (bIdx === 0 && widgetHit.total < seoBlocksToInject.length) {
                        sendMsg(`⚠️ Solo hay ${widgetHit.total} widgets de contenido en el cuerpo pero hay ${seoBlocksToInject.length} bloques SEO. Revisa que el Paso 5 haya insertado todas las secciones.`, 'warn');
                    }
                    const expectsImage = /image\s*(left|right)/i.test(blk.section || '');
                    const sig = getSectionSignature(widgetHit.el);
                    if (expectsImage && /content-centered/.test(sig) && !/image/.test(sig)) {
                        sendMsg(`${blkTag}⚠️ El widget #${bIdx + 1} parece ser Content Centered y se esperaba "${blk.section}".`, 'warn');
                    }

                    targetWidgetEl = widgetHit.el;
                    highlightEl(widgetHit.el, '#f59e0b');
                    sendMsg(`${blkTag}Widget ubicado (${widgetHit.matchedBy}) → "${blk.section || 'Content'}". Posicionando cursor encima...`, 'info');
                    await hoverElement(widgetHit.el);
                    if (widgetHit.leafEl && widgetHit.leafEl !== widgetHit.el) {
                        await hoverElement(widgetHit.leafEl);
                    }
                    await sleep(700);

                    // Click top-right HTML icon of this specific widget (NEVER click inside widget text, which opens inline WYSIWYG!)
                    reportStep(6, 'running', `${blkTag}Abriendo ícono "HTML" para "${blkTitle}"...`, `${blkTag}Ícono HTML`);
                    let htmlIconHit = findWidgetHtmlIcon(widgetHit.el);

                    if (!htmlIconHit) {
                        sendMsg(`${blkTag}Ícono HTML no apareció en el primer hover; re-posicionando cursor sobre el widget (sin clic)...`, 'info');
                        await sleep(450);
                        await hoverWidgetForToolbar(widgetHit);
                        htmlIconHit = findWidgetHtmlIcon(widgetHit.el);
                    }

                    if (!htmlIconHit) {
                        throw new Error(`${blkTag}No se detectó el ícono "HTML" flotante sobre el widget #${bIdx + 1}.`);
                    }

                    sendMsg(`${blkTag}Ícono HTML encontrado (${htmlIconHit.matchedBy}). Abriendo editor HTML...`, 'success');
                    await humanClick(htmlIconHit.el, `${blkTag}Ícono "HTML"`);
                    await waitUntilIdle(STEP_DELAY);
                }

                // Inject block HTML into editor
                reportStep(6, 'running', `${blkTag}Escribiendo fragmento HTML ("${blkTitle.slice(0, 32)}")...`, `${blkTag}Pegar HTML`);
                const editorContainer = await waitForCondition(() => {
                    const cm = findCodeMirror();
                    if (cm) return { mode: 'codemirror', ...cm };
                    const ta = findRawHtmlTextarea();
                    if (ta) return { mode: 'textarea', ...ta };
                    const rich = findRichEditor();
                    if (rich) return { mode: 'rich', ...rich };
                    return null;
                }, `${blkTag}editor HTML (#contentWrap / textarea / CodeMirror)`, { timeout: 12000, stableMs: 450 });

                if (editorContainer.mode === 'rich') {
                    const ckeSource = queryAcrossDocs('a.cke_button__source, button.cke_button__source');
                    if (ckeSource) {
                        await humanClick(ckeSource.el, 'Botón Source (HTML)');
                        await sleep(600);
                        const taAfter = findRawHtmlTextarea();
                        if (taAfter) {
                            editorContainer.mode = 'textarea';
                            editorContainer.el = taAfter.el;
                        }
                    }
                }

                const htmlFragment = String(blk.html || '').trim();

                if (editorContainer.mode === 'codemirror') {
                    editorContainer.cm.setValue(htmlFragment);
                    editorContainer.cm.save();
                    highlightEl(editorContainer.el, '#10b981');
                    sendMsg(`${blkTag}Fragmento HTML ingresado en CodeMirror.`, 'success');
                } else if (editorContainer.mode === 'textarea') {
                    setNativeValue(editorContainer.el, htmlFragment);
                    highlightEl(editorContainer.el, '#10b981');
                    sendMsg(`${blkTag}Fragmento HTML ingresado en <textarea>.`, 'success');
                } else {
                    const el = editorContainer.el;
                    const edDoc = el.ownerDocument || document;
                    const isHtmlSourceWrap = el.id === 'contentWrap';

                    el.focus();
                    await sleep(150);

                    if (isHtmlSourceWrap) {
                        let inserted = false;
                        try {
                            const sel = edDoc.getSelection();
                            const range = edDoc.createRange();
                            range.selectNodeContents(el);
                            sel.removeAllRanges();
                            sel.addRange(range);
                            inserted = edDoc.execCommand('insertText', false, htmlFragment);
                        } catch (e) {}

                        if (!inserted || !el.textContent || !el.textContent.includes(htmlFragment.slice(0, 15))) {
                            el.textContent = htmlFragment;
                        }
                        sendMsg(`${blkTag}Fragmento HTML literal pegado en #contentWrap.`, 'success');
                    } else {
                        el.innerHTML = htmlFragment;
                        sendMsg(`${blkTag}Fragmento HTML inyectado en editor WYSIWYG.`, 'success');
                    }

                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }));
                    highlightEl(el, '#10b981');
                }
                await sleep(750);

                // Click Save
                reportStep(6, 'running', `${blkTag}Guardando bloque ("Save")...`, `${blkTag}Guardar`);
                const saveHit = await waitForReady(() => {
                    return queryAcrossDocs('[aria-label="Save"][role="button"]') ||
                           queryAcrossDocs('[aria-label="Save"]') ||
                           findClickableByText(/^Save$/i, 'button, a, [role="button"]');
                }, `${blkTag}botón "Save" del editor HTML`, { timeout: 8000, stableMs: 450 });

                await humanClick(saveHit.el, `${blkTag}botón "Save"`);

                if (targetWidgetEl) {
                    targetWidgetEl.__ddcBuilderFilled = true;
                    const wKey = getWidgetKey(targetWidgetEl);
                    if (wKey) filledWidgetKeys.add(wKey);
                }

                // Crucial when filling multiple blocks: wait until the HTML editor modal closes completely before moving to bIdx + 1!
                await waitForEditorClosed(10000);
                await waitUntilIdle(STEP_DELAY);

                // ── v2.4.0: En Content w/ Image Left/Right → quitar el header de ejemplo (widgetHeading = BLANK) ──
                if (/image\s*(left|right)/i.test(blk.section || '') && config.clearImageWidgetHeading !== false) {
                    try {
                        await clearWidgetHeading(bIdx, blkTag);
                    } catch (hErr) {
                        sendMsg(`${blkTag}⚠️ No se pudo poner widgetHeading = BLANK: ${hErr.message}. (El contenido sí quedó guardado; ajusta el header manualmente.)`, 'warn');
                        // Cerrar cualquier Preference Editor que haya quedado abierto para no bloquear el siguiente bloque
                        const stuck = findPrefEditorWindow();
                        if (stuck) {
                            const cancelBtn = Array.from(stuck.el.querySelectorAll('button')).find(b => isVisible(b) && /^Cancel$/i.test((b.innerText || '').trim()));
                            if (cancelBtn) { await humanClick(cancelBtn, 'Cancel (Preference Editor)'); await sleep(600); }
                        }
                    }
                }
            }

            reportStep(
                6,
                'done',
                seoBlocksToInject.length > 1
                    ? `${seoBlocksToInject.length} bloques de SEO HTML inyectados y guardados en orden.`
                    : 'Código HTML guardado en Content Centered.'
            );
        }

        // ── PASO 7: Insertar Imágenes en Content w/ Image Left/Right (Edit Page → background-image-* → Settings → backgroundImageUrl + backgroundSize) ──
        const imageBlocksToInject = (Array.isArray(config.seoBlocks) ? config.seoBlocks : [])
            .filter(b => b && /image\s*(left|right)/i.test(b.section || '') && b.selected_image && b.selected_image.url);

        if (!imageBlocksToInject.length || config.injectImagesInComposer === false) {
            reportStep(7, 'skipped', 'Omitido (sin imágenes asignadas para bloques Content w/ Image).');
        } else {
            reportStep(7, 'running', `Abriendo menú lateral "Edit Page" para insertar ${imageBlocksToInject.length} imagen(es)...`, 'Abrir Edit Page');

            const isJellybeanImage = (imgObj) => {
                if (!imgObj) return false;
                if (String(imgObj.source || '').toLowerCase() === 'jellybean') return true;
                const u = String(imgObj.url || '').toLowerCase();
                const base = u.split('?')[0];
                return u.includes('ddc/vehicles/') || u.includes('/perspective/') || u.includes('jellybean') || base.endsWith('.png');
            };

            const findRightSidebarEditPageBtn = () => {
                // Right-hand dark Composer sidebar "Edit Page" button (class .page-edit or positioned on the right edge, NOT top toolbar button.edit-tools-icon!)
                const byClass = queryAcrossDocs('button.page-edit, .page-edit button, .page-edit, [class*="page-edit" i]');
                if (byClass && !byClass.el.classList.contains('edit-tools-icon')) return byClass;
                for (const doc of getAllDocs()) {
                    const winW = (doc.defaultView && doc.defaultView.innerWidth) || window.innerWidth || 1200;
                    const btns = Array.from(doc.querySelectorAll('button, [role="button"], a')).filter(b => {
                        if (!isVisible(b) || b.classList.contains('edit-tools-icon')) return false;
                        const t = (b.innerText || b.textContent || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
                        if (!/^Edit Page$/i.test(t)) return false;
                        const r = b.getBoundingClientRect();
                        return r.left > winW * 0.55;
                    });
                    if (btns.length > 0) return { el: btns[0], doc };
                }
                return null;
            };

            const findContentImageTreeItems = () => {
                for (const doc of getAllDocs()) {
                    const root = doc.querySelector('#cmsc-page-editor-ct') || doc.body;
                    if (!root) continue;
                    const allLis = Array.from(root.querySelectorAll('li')).filter(li => {
                        if (!isVisible(li)) return false;
                        // Match direct section header label "Content w/ Image Left" or "Content w/ Image Right"
                        const labelNode = Array.from(li.querySelectorAll('bdi, span, p, div')).find(el => {
                            if (!isVisible(el) || el.closest('ul') !== li.closest('ul')) return false;
                            const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                            return /^Content\s*(?:w\/|with)\s*Image\s*(?:Left|Right)$/i.test(t);
                        });
                        return Boolean(labelNode);
                    });
                    // Keep only top-level section <li>s (not nested inside another matched <li>)
                    const topLevel = allLis.filter(li => !allLis.some(other => other !== li && other.contains(li)));
                    if (topLevel.length > 0) return { items: topLevel, doc, root };
                }
                return null;
            };

            const findPrefWinForImage = () => {
                for (const doc of getAllDocs()) {
                    const wins = Array.from(doc.querySelectorAll('.x-window, [role="dialog"]')).filter(w => {
                        if (!isVisible(w)) return false;
                        return (w.innerText || '').toLowerCase().includes('preference editor');
                    });
                    if (wins.length > 0) return { el: wins[wins.length - 1], doc };
                }
                return null;
            };

            const setImagePreferencesAndSave = async (prefWin, prefDoc, updates) => {
                const cellText = (c) => ((c && (c.innerText || c.textContent)) || '').replace(/\s+/g, ' ').trim();
                const findRowByKey = (prefKey) => {
                    const rows = Array.from(prefWin.querySelectorAll('.x-grid3-row, tr'));
                    for (const r of rows) {
                        const firstCell = r.querySelector('.x-grid3-col-0, .x-grid3-td-0, td');
                        if (firstCell && cellText(firstCell) === prefKey) return r;
                    }
                    return null;
                };

                for (const { key: prefKey, value, isCombo } of updates) {
                    let row = findRowByKey(prefKey);
                    if (!row) {
                        const scroller = prefWin.querySelector('.x-grid3-scroller, .x-window-body');
                        if (scroller) {
                            scroller.scrollTop = 0;
                            await sleep(200);
                            row = findRowByKey(prefKey);
                            for (let s = 1; s <= 10 && !row; s++) {
                                scroller.scrollTop = (scroller.scrollHeight / 10) * s;
                                await sleep(220);
                                row = findRowByKey(prefKey);
                            }
                        }
                    }
                    if (!row) throw new Error(`No se encontró la fila "${prefKey}" en Preference Editor.`);

                    row.scrollIntoView({ block: 'center' });
                    highlightEl(row, '#f59e0b');
                    await sleep(300);

                    const valueCell = row.querySelector('td.x-grid3-td-grid-value > div, td.x-grid3-td-grid-value, .x-grid3-col-1, .x-grid3-td-1, td:nth-of-type(2)') || row.querySelectorAll('td')[1] || row;
                    if (cellText(valueCell) === value) {
                        sendMsg(`Preferencia ${prefKey} ya tenía "${value}".`, 'info');
                        continue;
                    }

                    let input = valueCell.querySelector('input');
                    if (!input || !isVisible(input)) {
                        await humanClick(valueCell, `celda Value de ${prefKey}`);
                        valueCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: prefDoc.defaultView || window }));
                        await sleep(450);
                        const floating = Array.from(prefDoc.querySelectorAll('.x-editor input, .x-grid-editor input, input.x-form-text, input.x-form-field')).filter(isVisible);
                        input = valueCell.querySelector('input') ||
                                (prefDoc.activeElement && prefDoc.activeElement.tagName === 'INPUT' ? prefDoc.activeElement : null) ||
                                floating[floating.length - 1] || null;
                    }
                    if (!input) throw new Error(`No se pudo activar el campo de "${prefKey}".`);

                    input.focus();
                    setNativeValue(input, value);

                    // If ExtJS ComboBox (e.g. backgroundSize -> "contain"), also click matching dropdown item if visible
                    if (isCombo) {
                        await sleep(250);
                        const comboOpt = Array.from(prefDoc.querySelectorAll('.x-combo-list-item')).find(o => isVisible(o) && cellText(o).toLowerCase() === value.toLowerCase());
                        if (comboOpt) {
                            await humanClick(comboOpt, `Opción combo "${value}"`);
                            await sleep(200);
                        }
                    }

                    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
                    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
                    await sleep(220);
                    input.blur();
                    await sleep(300);
                    highlightEl(row, '#10b981');
                    sendMsg(`Preferencia ${prefKey} = "${value}"`, 'success');
                }

                const saveBtn = Array.from(prefWin.querySelectorAll('button')).find(b => isVisible(b) && /^Save$/i.test((b.innerText || b.textContent || '').trim()));
                if (!saveBtn) throw new Error('No se encontró el botón "Save" en Preference Editor.');
                await humanClick(saveBtn, 'botón "Save" de Preference Editor');

                const t0 = Date.now();
                while (Date.now() - t0 < 10000) {
                    if (!prefWin.isConnected || !isVisible(prefWin)) break;
                    await sleep(250);
                }
                await sleep(Math.min(STEP_DELAY, 1200));
            };

            // 1. Open right-hand "Edit Page" drawer if the sections tree isn't already open
            if (!findContentImageTreeItems()) {
                const rightEditHit = await waitForReady(findRightSidebarEditPageBtn, 'botón lateral derecho "Edit Page"', { timeout: 10000, stableMs: 400 });
                await humanClick(rightEditHit.el, 'botón lateral "Edit Page"');
                await waitUntilIdle(STEP_DELAY);
            }

            const treeInit = await waitForCondition(findContentImageTreeItems, 'secciones "Content w/ Image Left/Right" en el panel Edit Page', { timeout: 12000, stableMs: 400 });
            sendMsg(`Se encontraron ${treeInit.items.length} secciones Content w/ Image en el árbol de Edit Page.`, 'info');

            let updatedImagesCount = 0;
            for (let i = 0; i < imageBlocksToInject.length; i++) {
                const blk = imageBlocksToInject[i];
                const imgObj = blk.selected_image;
                const isJelly = isJellybeanImage(imgObj);
                const imgTag = `[Img ${i + 1}/${imageBlocksToInject.length}] `;

                reportStep(7, 'running', `${imgTag}Asignando imagen (${isJelly ? 'Jellybean → contain' : imgObj.source || 'normal'}) en "${blk.section}"...`, `${imgTag}${blk.section}`);

                // Re-query tree in case React re-rendered after previous Save
                let tree = findContentImageTreeItems();
                if (!tree || !tree.items[i]) {
                    // Close any sub-panel if it covered the sections list
                    const closeSub = queryAcrossDocs('[data-testid="cmsc-header"] [data-testid="ArrowBackIcon"]') ||
                                     queryAcrossDocs('#cmsc-page-editor-ct [data-testid="ArrowBackIcon"]');
                    if (closeSub) {
                        await humanClick(closeSub.el.closest('button') || closeSub.el, 'Volver al árbol de secciones');
                        await sleep(600);
                        tree = findContentImageTreeItems();
                    }
                }
                if (!tree || !tree.items[i]) {
                    throw new Error(`${imgTag}No se encontró la sección #${i + 1} ("${blk.section}") en el árbol de Edit Page.`);
                }

                const sectionLi = tree.items[i];
                sectionLi.scrollIntoView({ block: 'center' });
                await sleep(250);

                // Expand section + nested containers until exact leaf `<bdi>background-image-left-*</bdi>` or `background-image-right-*` is visible
                const findBgImageNode = (container) => {
                    const exactRx = /^background-image-(?:left|right)(?:-\d+)?$/i;
                    // Priority 1: Exact <bdi> node (matches Composer Page Designer tree item directly!)
                    const bdiHit = Array.from(container.querySelectorAll('bdi')).find(el => {
                        if (!isVisible(el)) return false;
                        const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                        return exactRx.test(t);
                    });
                    if (bdiHit) return bdiHit;
                    // Priority 2: Leaf span/div with exact text (NEVER an outer wrapper div containing sibling nodes!)
                    return Array.from(container.querySelectorAll('span, div')).find(el => {
                        if (!isVisible(el) || el.children.length > 0) return false;
                        const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                        return exactRx.test(t);
                    }) || null;
                };

                let bgNode = findBgImageNode(sectionLi);
                for (let expTry = 0; expTry < 4 && !bgNode; expTry++) {
                    const chev = sectionLi.querySelector('[data-testid="ChevronRightIcon"]');
                    if (!chev || !isVisible(chev)) break;
                    await humanClick(chev.closest('button') || chev, `${imgTag}Expandir "${blk.section}"`);
                    await sleep(550);
                    bgNode = findBgImageNode(sectionLi);
                }

                if (!bgNode) {
                    throw new Error(`${imgTag}No se encontró "background-image-left/right" dentro de "${blk.section}".`);
                }

                // Click `background-image-left-*` / `background-image-right-*`
                await humanClick(bgNode, `${imgTag}"${(bgNode.innerText || '').trim()}"`);
                await sleep(650);

                // Click Settings gear icon (`⚙️`) right next to "Edit Preferences" in the floating submenu header
                // Supports regular DOM, open Shadow DOM, AND geometric fallback (first non-Close <button> in "Edit Preferences" header bar!)
                const findEditPrefsGearBtn = () => {
                    const collectRoots = (doc) => {
                        const roots = [doc];
                        try {
                            doc.querySelectorAll('*').forEach(node => {
                                if (node.shadowRoot) roots.push(node.shadowRoot);
                            });
                        } catch (e) {}
                        return roots;
                    };

                    for (const doc of getAllDocs()) {
                        for (const root of collectRoots(doc)) {
                            // Priority 1: Direct SettingsIcon (anywhere visible, preferring inside cmsc-header)
                            const gearIcons = Array.from(root.querySelectorAll('[data-testid="SettingsIcon"], [aria-label*="Preference" i], [title*="Preference" i], [aria-label*="Advanced" i]'))
                                .filter(el => isVisible(el));
                            if (gearIcons.length > 0) {
                                const inHdr = gearIcons.find(el => el.closest('[data-testid="cmsc-header"]')) || gearIcons[0];
                                return { el: inHdr.closest('button, [role="button"]') || inHdr, doc };
                            }

                            // Priority 2: Find the visible "Edit Preferences" title bar and pick its Gear button (the non-Close button next to "Edit Preferences")
                            const epTitle = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6, span, p, div')).find(el => {
                                if (!isVisible(el) || el.children.length > 2) return false;
                                const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                                return /^Edit Preferences$/i.test(t);
                            });
                            if (epTitle) {
                                let hdr = epTitle.parentElement;
                                for (let d = 0; d < 4 && hdr; d++) {
                                    const btns = Array.from(hdr.querySelectorAll('button, [role="button"]')).filter(b => {
                                        if (!isVisible(b)) return false;
                                        const aria = (b.getAttribute('aria-label') || '').toLowerCase();
                                        if (aria.includes('close') || b.querySelector('[data-testid="CloseIcon"]')) return false;
                                        // Must be on the same horizontal row as "Edit Preferences"
                                        const br = b.getBoundingClientRect();
                                        const tr = epTitle.getBoundingClientRect();
                                        return Math.abs((br.top + br.height / 2) - (tr.top + tr.height / 2)) <= 24;
                                    });
                                    if (btns.length > 0) {
                                        // Pick the button closest to the right edge of "Edit Preferences" text
                                        const tr = epTitle.getBoundingClientRect();
                                        btns.sort((a, b) => Math.abs(a.getBoundingClientRect().left - tr.right) - Math.abs(b.getBoundingClientRect().left - tr.right));
                                        return { el: btns[0], doc };
                                    }
                                    hdr = hdr.parentElement;
                                }
                            }
                        }
                    }
                    return null;
                };

                // Wait directly for the Gear button (do not let unrelated background spinners block it!)
                const gearDeadline = Date.now() + 9000;
                let settingsHit = null;
                while (Date.now() < gearDeadline && !settingsHit) {
                    settingsHit = findEditPrefsGearBtn();
                    if (settingsHit) break;
                    await sleep(250);
                }
                if (!settingsHit) {
                    throw new Error(`${imgTag}No se encontró la tuerquita (⚙️) junto a "Edit Preferences".`);
                }

                await humanClick(settingsHit.el, `${imgTag}Tuerquita (Edit Preferences ⚙️)`);

                // Poll directly for Preference Editor (do NOT use waitForReady, since the open Edit Preferences panel can keep isComposerBusy() true!)
                const prefDeadline = Date.now() + 10000;
                let prefHit = null;
                while (Date.now() < prefDeadline && !prefHit) {
                    prefHit = findPrefWinForImage();
                    if (prefHit) break;
                    await sleep(250);
                }
                if (!prefHit) {
                    throw new Error(`${imgTag}No se abrió la ventana "Preference Editor" tras hacer clic en la tuerquita.`);
                }
                await sleep(400);

                const prefUpdates = [{ key: 'backgroundImageUrl', value: imgObj.url, isCombo: false }];
                if (isJelly) {
                    prefUpdates.push({ key: 'backgroundSize', value: 'contain', isCombo: true });
                }

                await setImagePreferencesAndSave(prefHit.el, prefHit.doc, prefUpdates);
                updatedImagesCount++;
                sendMsg(`${imgTag}✅ Imagen aplicada (${isJelly ? 'backgroundSize = contain' : 'backgroundSize = cover'}).`, 'success');
            }

            // Close BOTH the floating "Edit Preferences" submenu AND the right-hand "Page Designer" (Edit Page) drawer completely before Step 8!
            const findAnyDrawerCloseBtn = () => {
                for (const doc of getAllDocs()) {
                    const roots = [doc];
                    try {
                        doc.querySelectorAll('*').forEach(n => { if (n.shadowRoot) roots.push(n.shadowRoot); });
                    } catch (e) {}
                    for (const root of roots) {
                        const icons = Array.from(root.querySelectorAll('[data-testid="CloseIcon"]')).filter(el => isVisible(el));
                        if (icons.length > 0) {
                            const lastIcon = icons[icons.length - 1];
                            return { el: lastIcon.closest('button, [role="button"]') || lastIcon, doc };
                        }
                    }
                }
                return null;
            };

            for (let closeTry = 0; closeTry < 4; closeTry++) {
                const closeHit = findAnyDrawerCloseBtn();
                if (!closeHit) break;
                await humanClick(closeHit.el, `Cerrar panel lateral (${closeTry + 1})`);
                await sleep(600);
            }
            await sleep(500);

            reportStep(7, 'done', `${updatedImagesCount}/${imageBlocksToInject.length} imágenes insertadas en Content w/ Image.`);
        }

        // ── Helpers compartidos para menú superior "Edit Page" (usados en Paso 8 y Paso 9) ──
        const findTopEditPageBtnShared = () => {
            const byIcon = queryAcrossDocs('button.edit-tools-icon');
            if (byIcon) return byIcon;
            for (const doc of getAllDocs()) {
                const btns = Array.from(doc.querySelectorAll('button')).filter(b => {
                    if (!isVisible(b)) return false;
                    const cls = (b.className || '').toLowerCase();
                    if (cls.includes('page-edit')) return false;
                    return /^Edit Page$/i.test((b.innerText || b.textContent || '').trim());
                });
                if (btns.length > 0) return { el: btns[0], doc };
            }
            return null;
        };

        const findExtMenuItemShared = (regex) => {
            for (const doc of getAllDocs()) {
                const items = Array.from(doc.querySelectorAll('a.x-menu-item, .x-menu-item-text, li.x-menu-list-item, [role="menuitem"]')).filter(el => {
                    if (!isVisible(el)) return false;
                    const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                    return regex.test(t);
                });
                if (items.length > 0) {
                    let target = items[0].closest('a.x-menu-item, [role="menuitem"], li.x-menu-list-item') || items[0];
                    // Always descend into <a.x-menu-item> (#ext-comp-1100) rather than clicking the outer <li> wrapper!
                    if (target.tagName !== 'A') {
                        const innerAnchor = target.querySelector('a.x-menu-item');
                        if (innerAnchor && isVisible(innerAnchor)) target = innerAnchor;
                    }
                    return { el: target, doc };
                }
            }
            return null;
        };

        const pollDirectShared = async (fn, desc, timeout = 10000) => {
            const end = Date.now() + timeout;
            while (Date.now() < end) {
                try {
                    const hit = fn();
                    if (hit && hit.el && isVisible(hit.el)) return hit;
                } catch (e) {}
                await sleep(250);
            }
            throw new Error(`Timeout (${timeout / 1000}s) esperando: ${desc}`);
        };

        const openTopEditPageDropdown = async (expectedItemRx) => {
            if (findExtMenuItemShared(expectedItemRx)) return;
            const topEditHit = await pollDirectShared(findTopEditPageBtnShared, 'botón superior "Edit Page"', 10000);
            await humanClick(topEditHit.el, 'botón superior "Edit Page"');
            await sleep(700);
            if (!findExtMenuItemShared(expectedItemRx)) {
                const arrowWrap = topEditHit.el.closest('.x-btn-arrow, .x-btn-mc, table.x-btn');
                if (arrowWrap) {
                    const rect = arrowWrap.getBoundingClientRect();
                    const rightEdgeX = rect.right - 6;
                    const midY = rect.top + rect.height / 2;
                    const win = topEditHit.doc.defaultView || window;
                    arrowWrap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: rightEdgeX, clientY: midY, view: win }));
                    arrowWrap.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rightEdgeX, clientY: midY, view: win }));
                    arrowWrap.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rightEdgeX, clientY: midY, view: win }));
                    await sleep(700);
                }
            }
        };

        // ── PASO 8: Configurar FAQs en sección "Empty" (Accordion Content: Q&A PRIMERO → Header & Schema=true AL FINAL) ──
        const faqPlan = (config.faqs && config.faqs.enabled && Array.isArray(config.faqs.items) && config.faqs.items.length > 0)
            ? config.faqs
            : null;

        if (!faqPlan) {
            reportStep(8, 'skipped', 'Omitido (sin sección de FAQs en Accordion).');
        } else {
            const faqItems = faqPlan.items;
            const faqHeader = String(faqPlan.header || 'FAQs').trim() || 'FAQs';
            reportStep(8, 'running', `Preparando sección de FAQs (${faqItems.length} preguntas → Header: "${faqHeader}")...`, 'Edit Widgets & Layout');

            const isInHdrOrFtr = (el) => {
                if (!el) return false;
                if (el.closest('header, footer, .ddc-header, .ddc-footer, #hd, #ft, .page-hd, .page-ft')) return true;
                let curr = el;
                for (let i = 0; i < 8 && curr && curr !== curr.ownerDocument.body; i++) {
                    const idCls = `${curr.id || ''} ${(curr.className && curr.className.toString) ? curr.className.toString() : ''}`.toLowerCase();
                    if (/(?:^|[\s_-])(footer|header|site-footer|site-header|ddc-footer|ddc-header|alert-banner|navigation)(?:$|[\s_-])/.test(idCls)) {
                        return true;
                    }
                    curr = curr.parentElement;
                }
                return false;
            };

            const toMainWindowBox = (el) => {
                const r = el.getBoundingClientRect();
                let offX = 0;
                let offY = 0;
                let currWin = (el.ownerDocument && el.ownerDocument.defaultView) || window;
                while (currWin && currWin !== window && currWin.frameElement) {
                    const fr = currWin.frameElement.getBoundingClientRect();
                    offX += fr.left;
                    offY += fr.top;
                    currWin = currWin.parent;
                }
                return {
                    left: r.left + offX,
                    top: r.top + offY,
                    right: r.right + offX,
                    bottom: r.bottom + offY,
                    width: r.width,
                    height: r.height,
                    centerX: r.left + offX + r.width / 2,
                    centerY: r.top + offY + r.height / 2,
                    localCenterX: r.left + r.width / 2,
                    localCenterY: r.top + r.height / 2
                };
            };

            // Strictly verifies "Save Page" (#ext-gen185) is truly on-screen and hit-testable (NOT parked in ExtJS .x-hide-offsets at -10000px or clipped in a collapsed bar!)
            const findSavePageLayoutBtn = () => {
                const btns = Array.from(document.querySelectorAll('button')).filter(b => {
                    if (!isVisible(b)) return false;
                    const t = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim();
                    if (!/^Save Page$/i.test(t)) return false;
                    const r = b.getBoundingClientRect();
                    if (r.left < 0 || r.top < 0 || r.top > (window.innerHeight || 1200)) return false;
                    const cx = Math.round(r.left + r.width / 2);
                    const cy = Math.round(r.top + r.height / 2);
                    const hit = document.elementFromPoint(cx, cy);
                    if (!hit) return false;
                    const btnWrap = b.closest('table.x-btn, .x-btn') || b;
                    return hit === b || b.contains(hit) || btnWrap.contains(hit);
                });
                return btns.length > 0 ? { el: btns[0], doc: document } : null;
            };

            const findOnScreenAllWidgetsBtn = () => {
                const btns = Array.from(document.querySelectorAll('button')).filter(b => {
                    if (!isVisible(b)) return false;
                    const t = (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim();
                    if (!/^All Widgets$/i.test(t)) return false;
                    const r = b.getBoundingClientRect();
                    if (r.left < 0 || r.top < 0 || r.top > (window.innerHeight || 1200)) return false;
                    const hit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
                    const btnWrap = b.closest('table.x-btn, .x-btn') || b;
                    return Boolean(hit && (hit === b || b.contains(hit) || btnWrap.contains(hit)));
                });
                return btns.length > 0 ? { el: btns[0], doc: document } : null;
            };

            // Ground-truth check: has Composer's canvas IFRAME actually switched into "Edit Widgets & Layout" wireframe mode?
            // CRITICAL: NEVER inspect `main` document here (main document holds hidden `.drag-handle` cards inside `#ext-comp-1138` All Widgets tray!).
            // Inside the child canvas iframe, live `.ddc-content.content-default` preview blocks disappear and visible `.unit-terminus` dashed drop zones + "Content ( content9 )" wireframe headers appear!
            const isWireframeCanvasLoaded = () => {
                for (const doc of getAllDocs()) {
                    if (doc === document) continue;
                    const hasLivePreviewContent = Array.from(doc.querySelectorAll('[data-widget-name="content-default"], .ddc-content.content-default')).some(isVisible);
                    if (hasLivePreviewContent) continue;

                    if (Array.from(doc.querySelectorAll('.unit-terminus')).some(isVisible)) return true;
                    const bodyTxt = (doc.body && (doc.body.innerText || '')) || '';
                    if (/\bContent\s*\(\s*content\d+\s*\)/i.test(bodyTxt) || /\(\s*(?:raw-content|inventory|page-title|lead-form)[a-z0-9_-]*\d*\s*\)/i.test(bodyTxt)) {
                        return true;
                    }
                }
                return false;
            };

            const isEditWidgetsLayoutModeActive = () => isWireframeCanvasLoaded();

            // Strictly finds a SAVED Accordion Content widget on the page canvas (NEVER a palette item in "All Widgets"!)
            const findAccordionWidget = () => {
                if (isEditWidgetsLayoutModeActive()) return null;
                const allDocs = getAllDocs();
                // Check preview iframe docs first, then main doc
                const orderedDocs = [...allDocs.filter(d => d !== document), document];
                for (const doc of orderedDocs) {
                    const els = Array.from(doc.querySelectorAll(
                        '[data-widget-name="ws-accordion-content"], [data-widget-id*="accordion" i], .ddc-content.ws-accordion-content, .ws-accordion-content, [id^="accordion-content" i]'
                    )).filter(el => {
                        if (isInHdrOrFtr(el) || el.closest('#cmsc-page-editor-ct, #ddc-builder-hud')) return false;
                        // Never match ExtJS palette / menu items in main document
                        if (doc === document && (el.closest('.x-menu, .x-combo-list, .x-layer, .x-toolbar') || /^extdd-\d+$/i.test(el.id || ''))) return false;
                        return true;
                    });
                    for (const el of els) {
                        if (isVisible(el)) return { el, doc };
                        let p = el.parentElement;
                        for (let d = 0; d < 4 && p && p !== doc.body; d++) {
                            if (isVisible(p)) return { el: p, rawEl: el, doc };
                            p = p.parentElement;
                        }
                    }
                }
                return null;
            };

            const findAccordionPaletteTile = () => {
                const candidates = Array.from(document.querySelectorAll('div, span, li, a, dd, td, p')).filter(el => {
                    if (!isVisible(el)) return false;
                    if (el.closest('#cmsc-page-editor-ct, #ddc-builder-hud, .x-window')) return false;
                    const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                    if (!/^Accordion Content$/i.test(t)) return false;
                    const r = el.getBoundingClientRect();
                    return r.width >= 20 && r.width <= 380 && r.height >= 10 && r.height <= 160;
                });
                if (!candidates.length) return null;
                candidates.sort((a, b) => (a.children.length - b.children.length) || (a.getBoundingClientRect().width - b.getBoundingClientRect().width));
                return { el: candidates[0], doc: document };
            };

            // ── 8.1 & 8.2: Activar "Edit Widgets & Layout", buscar "accordion", arrastrar a "Empty" vía Ext.dd MAIN world, y dar clic en "Save Page" ──
            let accWidgetHit = findAccordionWidget();
            if (!accWidgetHit) {
                const preInputs = new Set(Array.from(document.querySelectorAll('input')).filter(isVisible));

                const doubleLayoutWaitMs = Math.max(STEP_DELAY * 2.5, 4000);

                if (!isWireframeCanvasLoaded()) {
                    const clickEditWidgetsOption = async (labelSuffix = '') => {
                        await openTopEditPageDropdown(/Edit Widgets\s*(?:&|and)\s*Layout/i);
                        const editWidgetsItem = await pollDirectShared(
                            () => findExtMenuItemShared(/Edit Widgets\s*(?:&|and)\s*Layout/i),
                            'opción "Edit Widgets & Layout"',
                            8000
                        );
                        await humanClick(editWidgetsItem.el, `"Edit Widgets & Layout"${labelSuffix}`);
                    };

                    reportStep(8, 'running', 'Abriendo "Edit Widgets & Layout" (espera extendida x2)...', 'Abrir Edit Layout');
                    await clickEditWidgetsOption();
                    sendMsg(`Esperando carga completa de "Edit Widgets & Layout" (${(doubleLayoutWaitMs / 1000).toFixed(1)}s + verificación de contenedores)...`, 'info');
                    await sleep(doubleLayoutWaitMs);

                    // Wait until wireframe canvas (.unit-terminus) actually loads; give VDI 14s on first click before retrying so we don't double-reload!
                    let retriedMenu = false;
                    const wfStart = Date.now();
                    while (Date.now() - wfStart < 25000) {
                        if (isWireframeCanvasLoaded()) break;
                        if (!retriedMenu && Date.now() - wfStart > 14000) {
                            retriedMenu = true;
                            sendMsg('El modo "Edit Widgets & Layout" aún no carga en el canvas; reintentando clic en el menú...', 'warn');
                            await clickEditWidgetsOption(' (reintento)');
                            await sleep(doubleLayoutWaitMs);
                        }
                        await sleep(350);
                    }

                    // Extra doubled stabilization pause once wireframe boxes appear so Ext.dd registers all DropTargets
                    await sleep(Math.max(STEP_DELAY * 2, 3000));
                }

                // Find Widget Palette search input in main document (#ext-comp-1139 next to "All Widgets")
                const findWidgetSearchInput = () => {
                    const allInps = Array.from(document.querySelectorAll('input.x-form-text, input[type="text"], input[type="search"]')).filter(inp => {
                        if (!isVisible(inp) || inp.disabled || inp.readOnly) return false;
                        if (inp.closest('#cmsc-page-editor-ct, .x-window')) return false;
                        const r = inp.getBoundingClientRect();
                        if (r.left < 0 || r.top < 0 || r.top > (window.innerHeight || 1200)) return false;
                        const val = (inp.value || '').toLowerCase();
                        if (val.startsWith('/') || val.includes('.htm')) return false;
                        return true;
                    });
                    const newlyAppeared = allInps.find(inp => !preInputs.has(inp));
                    if (newlyAppeared) return newlyAppeared;
                    // Geometric match: input closest to on-screen "All Widgets" button
                    const allWidgetsBtn = findOnScreenAllWidgetsBtn();
                    if (allWidgetsBtn && allInps.length > 1) {
                        const br = allWidgetsBtn.el.getBoundingClientRect();
                        allInps.sort((a, b) => {
                            const ra = a.getBoundingClientRect();
                            const rb = b.getBoundingClientRect();
                            return Math.hypot(ra.right - br.left, ra.top - br.top) - Math.hypot(rb.right - br.left, rb.top - br.top);
                        });
                        return allInps[0];
                    }
                    return allInps[allInps.length - 1] || null;
                };

                reportStep(8, 'running', 'Filtrando librería de widgets por "accordion"...', 'Buscar "accordion"');
                const widgetSearchInp = findWidgetSearchInput();
                if (widgetSearchInp) {
                    await humanClick(widgetSearchInp, 'Buscador de Widgets');
                    widgetSearchInp.focus();
                    setNativeValue(widgetSearchInp, '');
                    await sleep(120);
                    setNativeValue(widgetSearchInp, 'accordion');
                    for (const evType of ['keydown', 'keypress', 'keyup']) {
                        widgetSearchInp.dispatchEvent(new KeyboardEvent(evType, { bubbles: true, key: 'n', code: 'KeyN', keyCode: 78, which: 78 }));
                    }
                    widgetSearchInp.dispatchEvent(new Event('input', { bubbles: true }));
                    widgetSearchInp.dispatchEvent(new Event('change', { bubbles: true }));
                    sendMsg('Filtro de Widgets = "accordion"', 'info');
                    await sleep(750);

                    // If search trigger icon needs a click to expand the filtered popup list
                    if (!findAccordionPaletteTile() && widgetSearchInp.parentElement) {
                        const searchTrig = Array.from(widgetSearchInp.parentElement.querySelectorAll('.x-form-trigger, .x-form-search-trigger')).find(t => isVisible(t) && !(t.className || '').includes('clear'));
                        if (searchTrig) {
                            await humanClick(searchTrig, 'Lupa del buscador de Widgets');
                            await sleep(650);
                        }
                    }
                }

                await pollDirectShared(findAccordionPaletteTile, 'widget "Accordion Content" en la paleta All Widgets', 10000);

                reportStep(8, 'running', 'Arrastrando "Accordion Content" al contenedor vacío ("Empty")...', 'Soltar Accordion');
                sendMsg('Ejecutando arrastre ExtJS (Ext.dd.DragDropMgr MAIN world) hacia la sección "Empty"...', 'info');

                const dropResult = await new Promise((resolve) => {
                    try {
                        chrome.runtime.sendMessage(
                            { type: 'BUILDER_EXT_DROP_ACCORDION', faqPosition: faqPlan.position || 'before_closing' },
                            (resp) => resolve(resp || { ok: false, error: 'Sin respuesta del motor ExtJS DragDrop.' })
                        );
                    } catch (err) {
                        resolve({ ok: false, error: err.message });
                    }
                });

                if (!dropResult || !dropResult.ok) {
                    throw new Error((dropResult && dropResult.error) || 'No se pudo soltar "Accordion Content" dentro de la sección "Empty".');
                }

                sendMsg(`✅ "Accordion Content" soltado en contenedor "${dropResult.dropId || 'Empty'}" (intento ${dropResult.attempt || 1}).`, 'success');
                await sleep(600);

                // CRITICAL STEP FROM RECORDING (#ext-gen185): Click "Save Page" to commit the dropped widget and exit "Edit Widgets & Layout" mode!
                reportStep(8, 'running', 'Guardando disposición de widgets ("Save Page" — espera extendida x2)...', 'Clic "Save Page"');
                const findAnySavePageBtn = () => findSavePageLayoutBtn() || findClickableByText(/^Save Page$/i, 'button');
                const savePageHit = await pollDirectShared(findAnySavePageBtn, 'botón "Save Page" (arriba a la derecha)', 8000);
                await humanClick(savePageHit.el, 'botón "Save Page" (confirmar widget Accordion)');

                sendMsg(`Esperando guardado de "Edit Widgets & Layout" (${(doubleLayoutWaitMs / 1000).toFixed(1)}s + recarga del canvas)...`, 'info');
                await sleep(doubleLayoutWaitMs);

                // Wait for wireframe mode (.unit-terminus / .drag-handle) to exit and live preview canvas (.ddc-content) to reload
                const hasLivePreviewReloaded = () => {
                    for (const doc of getAllDocs()) {
                        if (doc === document) continue;
                        const liveAcc = doc.querySelector('[data-widget-name="ws-accordion-content"], .ddc-content.ws-accordion-content, [id^="accordion-content" i]');
                        const liveBody = doc.querySelector('[data-widget-name="content-default"], .ddc-content.content-default');
                        if ((liveAcc && isVisible(liveAcc)) || (liveBody && isVisible(liveBody))) return true;
                    }
                    return false;
                };

                const exitWireframeEnd = Date.now() + 25000;
                while (Date.now() < exitWireframeEnd) {
                    const confirmYes = findClickableByText(/^(?:Yes|OK|Confirm|Save)$/i, '.x-window button');
                    if (confirmYes) {
                        await humanClick(confirmYes.el, 'Confirmar diálogo de "Save Page"');
                    }
                    if (!isWireframeCanvasLoaded() && hasLivePreviewReloaded()) break;
                    await sleep(350);
                }
                // Extra doubled settle pause after "Save Page" reload so the newly saved Accordion widget is interactive
                await sleep(Math.max(STEP_DELAY * 2, 3000));
                sendMsg('✅ "Save Page" completado: widget "Accordion Content" guardado en el canvas.', 'success');

                accWidgetHit = await pollDirectShared(findAccordionWidget, 'widget "Accordion Content" guardado en la página', 15000);
            }

            // ── 8.3: LLENAR TODAS LAS PREGUNTAS Y RESPUESTAS PRIMERO Y GUARDAR (ANTES DE TOCAR HEADER / SCHEMA!) ──
            reportStep(8, 'running', `Abriendo Accordion Content para cargar ${faqItems.length} preguntas y respuestas...`, 'Abrir Accordion');

            const getVisibleXWindows = () => {
                const wins = [];
                for (const doc of getAllDocs()) {
                    doc.querySelectorAll('.x-window').forEach(w => {
                        if (isVisible(w)) wins.push({ el: w, doc });
                    });
                }
                return wins;
            };

            // Strictly returns ONLY the "Title:" Question inputs (1 per "List Editor" fieldset), ignoring Image / Image Aria Label / Alignment / Enable inputs!
            const getAccordionQuestionInputs = (winEl) => {
                const allTextInps = Array.from(winEl.querySelectorAll('input.x-form-text, input[type="text"], input:not([type])')).filter(inp => {
                    if (!isVisible(inp) || inp.disabled || inp.readOnly) return false;
                    if (inp.classList.contains('x-trigger-noedit')) return false;
                    if (inp.closest('.x-toolbar, .x-html-editor-tb, .x-window-tbar, .x-window-bbar, .x-panel-tbar, .x-panel-bbar')) return false;
                    return true;
                });

                // Priority 1: Match .x-form-item whose <label> is "Title:"
                const byTitleLabel = allTextInps.filter(inp => {
                    const formItem = inp.closest('.x-form-item');
                    if (!formItem) return false;
                    const lbl = formItem.querySelector('label.x-form-item-label, label');
                    if (!lbl) return false;
                    const lt = (lbl.innerText || lbl.textContent || '').replace(/\s+/g, ' ').trim();
                    return /^Title:?$/i.test(lt);
                });
                if (byTitleLabel.length > 0) return byTitleLabel;

                // Priority 2: First editable text input inside each "List Editor" <fieldset>
                const fieldsets = Array.from(winEl.querySelectorAll('fieldset')).filter(isVisible);
                if (fieldsets.length > 0) {
                    const firstPerFieldset = fieldsets.map(fs => allTextInps.find(inp => fs.contains(inp))).filter(Boolean);
                    if (firstPerFieldset.length > 0) return firstPerFieldset;
                }

                return allTextInps;
            };

            const findAccordionEditorWin = (preWinEls) => {
                const wins = getVisibleXWindows();
                for (let i = wins.length - 1; i >= 0; i--) {
                    const w = wins[i];
                    const txt = (w.el.innerText || '').toLowerCase();
                    if (txt.includes('preference editor')) continue;
                    if (!preWinEls.has(w.el) || getAccordionQuestionInputs(w.el).length >= 1) {
                        if (getAccordionQuestionInputs(w.el).length >= 1) return w;
                    }
                }
                return null;
            };

            const waitAccWin = async (preWinEls, ms) => {
                const end = Date.now() + ms;
                while (Date.now() < end) {
                    const hit = findAccordionEditorWin(preWinEls);
                    if (hit) return hit;
                    await sleep(220);
                }
                return null;
            };

            const preAccWinEls = new Set(getVisibleXWindows().map(w => w.el));
            accWidgetHit = findAccordionWidget() || accWidgetHit;
            accWidgetHit.el.scrollIntoView({ block: 'center', inline: 'center' });
            await sleep(500);

            // Try 1: Click widget body overlay in main document (#ext-gen6089 at offsetY ~ 84 in recording), avoiding top 26px toolbar icons!
            const accBox = toMainWindowBox(accWidgetHit.el);
            const bodyClickX = Math.round(accBox.centerX);
            const bodyClickY = Math.round(accBox.top + Math.min(84, Math.max(28, accBox.height * 0.55)));
            const overlayTarget = document.elementFromPoint(bodyClickX, bodyClickY);

            if (overlayTarget && overlayTarget.tagName !== 'IFRAME') {
                highlightEl(overlayTarget, '#f59e0b');
                const mOpts = { bubbles: true, cancelable: true, view: window, clientX: bodyClickX, clientY: bodyClickY, button: 0, buttons: 1 };
                overlayTarget.dispatchEvent(new MouseEvent('mouseover', mOpts));
                overlayTarget.dispatchEvent(new MouseEvent('mousemove', mOpts));
                overlayTarget.dispatchEvent(new MouseEvent('mousedown', mOpts));
                overlayTarget.dispatchEvent(new MouseEvent('mouseup', mOpts));
                overlayTarget.dispatchEvent(new MouseEvent('click', mOpts));
                sendMsg(`Clic en cuerpo del widget Accordion Content <${overlayTarget.tagName.toLowerCase()}${overlayTarget.id ? '#' + overlayTarget.id : ''}>`);
            }

            let accWinHit = await waitAccWin(preAccWinEls, 2400);

            // Try 2: Click directly inside iframe widget ([ Click to Edit ] or widget body + dblclick)
            if (!accWinHit) {
                const clickLeaf = Array.from(accWidgetHit.el.querySelectorAll('p, span, div')).reverse().find(ch => isVisible(ch) && /Click to Edit|Accordion/i.test(ch.innerText || '')) || accWidgetHit.el;
                await humanClick(clickLeaf, 'widget "Accordion Content" (abrir editor)');
                clickLeaf.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: accWidgetHit.doc.defaultView || window }));
                accWinHit = await waitAccWin(preAccWinEls, 2600);
            }

            // Try 3: Hover widget & click its floating Edit/Pencil toolbar icon (excluding Preferences/Gear and Delete/Trash)
            if (!accWinHit) {
                const wBox = toMainWindowBox(accWidgetHit.el);
                const hWin = accWidgetHit.doc.defaultView || window;
                accWidgetHit.el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, view: hWin, clientX: Math.round(wBox.localCenterX), clientY: Math.round(wBox.localCenterY) }));
                accWidgetHit.el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, view: hWin, clientX: Math.round(wBox.localCenterX), clientY: Math.round(wBox.localCenterY) }));
                await sleep(550);

                for (const doc of getAllDocs()) {
                    const isMain = doc === document;
                    const editBtns = Array.from(doc.querySelectorAll('button, a, div, span, img, [role="button"]')).filter(el => {
                        if (!isVisible(el) || el.closest('#cmsc-page-editor-ct, #ddc-builder-hud, .x-window')) return false;
                        const box = isMain ? el.getBoundingClientRect() : toMainWindowBox(el);
                        if (box.width < 8 || box.width > 46 || box.height < 8 || box.height > 46) return false;
                        if (box.left < wBox.left - 30 || box.right > wBox.right + 30) return false;
                        if (box.top < wBox.top - 40 || box.bottom > wBox.top + 60) return false;
                        const meta = `${el.id || ''} ${(el.className || '').toString()} ${el.getAttribute('title') || ''} ${el.getAttribute('ext:qtip') || ''} ${el.getAttribute('qtip') || ''} ${el.getAttribute('data-qtip') || ''} ${el.getAttribute('aria-label') || ''}`;
                        return /edit|content|pencil/i.test(meta) && !/pref|prop|config|setting|gear|delete|remove|trash/i.test(meta);
                    });
                    if (editBtns.length > 0) {
                        await humanClick(editBtns[0], 'Ícono Edit del widget Accordion Content');
                        break;
                    }
                }
                accWinHit = await pollDirectShared(() => findAccordionEditorWin(preAccWinEls), 'ventana editora de Accordion Content', 6000);
            }

            const accWin = accWinHit.el;
            const accDoc = accWinHit.doc;
            await sleep(450);

            // Adjust "List Editor" slot count: default starts with 2 slots; click bottom-left "Add New" for 3..N (or "Remove" if only 1 FAQ!)
            const findAddFaqSlotBtn = () => {
                const byText = Array.from(accWin.querySelectorAll('button')).find(b => {
                    if (!isVisible(b)) return false;
                    const t = (b.innerText || b.textContent || b.getAttribute('ext:qtip') || b.title || '').replace(/\s+/g, ' ').trim();
                    return /^(?:\+?\s*Add(?:\s+New|\s+Item)?|New(?:\s+Item)?)$/i.test(t);
                });
                if (byText) return byText;
                const tbLeftBtn = accWin.querySelector('td.x-toolbar-left button, .x-window-bbar .x-toolbar-left button, .x-window-tbar .x-toolbar-left button');
                return (tbLeftBtn && isVisible(tbLeftBtn)) ? tbLeftBtn : null;
            };

            let addGuard = 0;
            while (getAccordionQuestionInputs(accWin).length < faqItems.length && addGuard < faqItems.length + 4) {
                addGuard++;
                const currCount = getAccordionQuestionInputs(accWin).length;
                const addSlotBtn = findAddFaqSlotBtn();
                if (!addSlotBtn) {
                    throw new Error(`Solo hay ${currCount} bloques "List Editor" y no se encontró el botón "Add New" en Accordion Content Editor.`);
                }
                await humanClick(addSlotBtn, `botón "Add New" pregunta (${currCount + 1}/${faqItems.length})`);
                await sleep(550);
            }

            // If ticket has only 1 FAQ and Accordion started with 2 default blocks, remove extra trailing blocks so "Accordion Title 2" doesn't remain
            let remGuard = 0;
            while (faqItems.length >= 1 && getAccordionQuestionInputs(accWin).length > faqItems.length && remGuard < 4) {
                remGuard++;
                const curInps = getAccordionQuestionInputs(accWin);
                const lastFs = curInps[curInps.length - 1].closest('fieldset');
                const removeBtn = lastFs && Array.from(lastFs.querySelectorAll('button')).find(b => isVisible(b) && /^Remove$/i.test((b.innerText || b.textContent || '').trim()));
                if (!removeBtn) break;
                await humanClick(removeBtn, 'botón "Remove" bloque extra por defecto');
                await sleep(450);
            }

            sendMsg(`Slots "List Editor" listos en Accordion: ${getAccordionQuestionInputs(accWin).length} (necesarios: ${faqItems.length}).`, 'info');

            // Fill each Question (Title: plain text + Enter) & Answer (Content: -> html-editor-overlay -> HTML mode -> paste HTML -> Ok) in strict order 1..N
            for (let qIdx = 0; qIdx < faqItems.length; qIdx++) {
                const item = faqItems[qIdx];
                const faqTag = `[FAQ ${qIdx + 1}/${faqItems.length}] `;
                const plainQuestion = String(item.question || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
                reportStep(8, 'running', `${faqTag}Cargando: "${plainQuestion.slice(0, 42)}..."`, `${faqTag}Q&A`);

                const qInputs = getAccordionQuestionInputs(accWin);
                const qInp = qInputs[qIdx];
                if (!qInp) {
                    throw new Error(`${faqTag}No se encontró el campo "Title:" para la Pregunta #${qIdx + 1}.`);
                }

                // 1. Overwrite Question in "Title:" (plain text, select-all + overwrite default "Accordion Title N", then press Enter!)
                qInp.scrollIntoView({ block: 'center' });
                await sleep(220);
                highlightEl(qInp, '#3b82f6');
                qInp.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: accDoc.defaultView || window }));
                qInp.click();
                qInp.focus();
                try { if (typeof qInp.select === 'function') qInp.select(); } catch (e) {}
                setNativeValue(qInp, '');
                await sleep(80);
                setNativeValue(qInp, plainQuestion);
                for (const evType of ['keydown', 'keypress', 'keyup']) {
                    qInp.dispatchEvent(new KeyboardEvent(evType, { bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
                }
                qInp.dispatchEvent(new Event('change', { bubbles: true }));
                qInp.blur();
                if (qInp.value !== plainQuestion) {
                    setNativeValue(qInp, plainQuestion);
                }
                highlightEl(qInp, '#10b981');
                sendMsg(`${faqTag}Title (Pregunta) = "${plainQuestion.slice(0, 65)}"`, 'info');
                await sleep(280);

                // 2. Locate paired "Content:" Answer box inside the SAME "List Editor" <fieldset> (or #ext-comp-(N+1))
                let ansEl = null;
                const fs = qInp.closest('fieldset');
                if (fs) {
                    const contentFormItem = Array.from(fs.querySelectorAll('.x-form-item')).find(fi => {
                        const lbl = fi.querySelector('label.x-form-item-label, label');
                        return lbl && /^Content:?$/i.test((lbl.innerText || lbl.textContent || '').replace(/\s+/g, ' ').trim());
                    });
                    if (contentFormItem) {
                        const elemWrap = contentFormItem.querySelector('.x-form-element');
                        const innerBox = elemWrap && Array.from(elemWrap.children).find(ch => isVisible(ch) && ch.getBoundingClientRect().height >= 24);
                        ansEl = innerBox || elemWrap || contentFormItem;
                    }
                }
                if (!ansEl) {
                    const idMatch = (qInp.id || '').match(/^ext-comp-(\d+)$/);
                    if (idMatch) {
                        const nextComp = accDoc.getElementById(`ext-comp-${Number(idMatch[1]) + 1}`);
                        if (nextComp && accWin.contains(nextComp) && isVisible(nextComp)) {
                            ansEl = nextComp;
                        }
                    }
                }
                if (!ansEl) {
                    throw new Error(`${faqTag}No se encontró el cuadro "Content:" debajo de la Pregunta #${qIdx + 1}.`);
                }

                // 3. Click "Content:" box to open `.x-window.html-editor-overlay` (inline Rich/HTML editor locked until "Ok" is clicked!)
                const preAnsWins = new Set(getVisibleXWindows().map(w => w.el));
                ansEl.scrollIntoView({ block: 'center' });
                highlightEl(ansEl, '#f59e0b');
                await sleep(250);

                const clickContentBox = () => {
                    const ansRect = ansEl.getBoundingClientRect();
                    const ansClickX = Math.round(ansRect.left + Math.min(180, Math.max(36, ansRect.width * 0.35)));
                    const ansClickY = Math.round(ansRect.top + Math.min(36, Math.max(14, ansRect.height * 0.45)));
                    const ansWinView = accDoc.defaultView || window;
                    const ansClickTarget = accDoc.elementFromPoint(ansClickX, ansClickY) || ansEl;
                    const ansMouseOpts = { bubbles: true, cancelable: true, view: ansWinView, clientX: ansClickX, clientY: ansClickY, button: 0, buttons: 1 };
                    ansClickTarget.dispatchEvent(new MouseEvent('mousedown', ansMouseOpts));
                    ansClickTarget.dispatchEvent(new MouseEvent('mouseup', ansMouseOpts));
                    ansClickTarget.dispatchEvent(new MouseEvent('click', ansMouseOpts));
                };

                const findHtmlEditorOverlay = () => {
                    for (const doc of getAllDocs()) {
                        const overlays = Array.from(doc.querySelectorAll('.x-window.html-editor-overlay, .html-editor-overlay')).filter(isVisible);
                        if (overlays.length > 0) return { el: overlays[overlays.length - 1], doc };
                    }
                    const childWins = getVisibleXWindows().filter(w => !preAnsWins.has(w.el) && w.el !== accWin);
                    return childWins.length > 0 ? childWins[childWins.length - 1] : null;
                };

                clickContentBox();
                let overlayHit = null;
                const ovWait1 = Date.now() + 2500;
                while (Date.now() < ovWait1 && !overlayHit) {
                    overlayHit = findHtmlEditorOverlay();
                    if (overlayHit) break;
                    await sleep(200);
                }
                if (!overlayHit) {
                    await humanClick(ansEl, `${faqTag}Cuadro "Content:" (abrir editor)`);
                    overlayHit = await pollDirectShared(findHtmlEditorOverlay, `${faqTag}editor de texto (html-editor-overlay)`, 6000);
                }

                await sleep(350);
                let activeEditorWin = overlayHit.el;

                // 4. Inside `.html-editor-overlay`: click the HTML Source toggle button (`button.x-edit-sourceedit`, rightmost button on `.x-html-editor-tb`)!
                // Note: `.html-editor-overlay` ALREADY contains a hidden `<textarea>` in WYSIWYG mode, so we MUST check `isVisible(ta)` and click HTML Source when hidden!
                let visibleTa = Array.from(activeEditorWin.querySelectorAll('textarea')).find(isVisible);
                if (!visibleTa) {
                    const findOverlayHtmlToggleBtn = () => {
                        // Priority 1: ExtJS 3 HtmlEditor built-in source-edit button class `x-edit-sourceedit`
                        const directSrc = activeEditorWin.querySelector('button.x-edit-sourceedit, [class*="sourceedit" i], .mce_code, .cke_button__source');
                        if (directSrc && isVisible(directSrc)) return directSrc;

                        // Priority 2: Any button in the top formatting toolbar (.x-html-editor-tb / .x-toolbar, excluding bottom Ok/Cancel) with HTML/Source hint
                        const tbBtns = Array.from(activeEditorWin.querySelectorAll('.x-html-editor-tb button, .x-panel-tbar button, .x-toolbar button')).filter(b => {
                            if (!isVisible(b)) return false;
                            const txt = (b.innerText || b.textContent || '').trim();
                            if (/^(?:Ok|OK|Cancel|Save)$/i.test(txt)) return false;
                            if (b.closest('.x-window-bbar, .x-panel-btns')) return false;
                            return true;
                        });

                        const byMeta = tbBtns.find(b => {
                            const tbl = b.closest('table.x-btn') || b;
                            const meta = `${b.id || ''} ${b.className || ''} ${tbl.className || ''} ${b.title || ''} ${b.getAttribute('ext:qtip') || ''} ${b.getAttribute('qtip') || ''} ${b.getAttribute('data-qtip') || ''} ${(b.innerText || '').trim()}`;
                            return /source|html|code|markup|<\/?>/i.test(meta);
                        });
                        if (byMeta) return byMeta;

                        // Priority 3: Rightmost icon button on `.x-html-editor-tb` (exact position in Composer's html-editor-overlay toolbar!)
                        return tbBtns.length > 0 ? tbBtns[tbBtns.length - 1] : null;
                    };

                    const htmlToggleBtn = findOverlayHtmlToggleBtn();
                    if (!htmlToggleBtn) {
                        throw new Error(`${faqTag}No se encontró el botón para activar modo HTML en el editor de respuesta.`);
                    }
                    await humanClick(htmlToggleBtn, `${faqTag}Botón activar modo HTML`);
                    await sleep(450);

                    // Poll for the `<textarea>` inside `.html-editor-overlay` (or a child source sub-window) to become visible
                    const taWaitEnd = Date.now() + 6000;
                    while (Date.now() < taWaitEnd && !visibleTa) {
                        // Check if clicking HTML button opened another top-most `.x-window` on top of overlayHit
                        const newestWins = getVisibleXWindows().filter(w => !preAnsWins.has(w.el) && w.el !== accWin);
                        for (let wIdx = newestWins.length - 1; wIdx >= 0; wIdx--) {
                            const ta = Array.from(newestWins[wIdx].el.querySelectorAll('textarea')).find(isVisible);
                            if (ta) {
                                visibleTa = ta;
                                activeEditorWin = newestWins[wIdx].el;
                                break;
                            }
                        }
                        if (!visibleTa) {
                            visibleTa = Array.from(overlayHit.el.querySelectorAll('textarea')).find(isVisible) || null;
                        }
                        if (visibleTa) break;
                        await sleep(200);
                    }
                }

                if (!visibleTa) {
                    throw new Error(`${faqTag}No apareció el área de código HTML (<textarea>) tras activar modo HTML en la Respuesta #${qIdx + 1}.`);
                }

                // 5. Overwrite default "Accordion Content N" with the exact FAQ Answer HTML (`<p>...</p>`, `<ul><li>...</li></ul>`, etc.)
                const answerHtml = String(item.answer_html || '').trim();
                visibleTa.focus();
                visibleTa.click();
                try { if (typeof visibleTa.select === 'function') visibleTa.select(); } catch (e) {}
                setNativeValue(visibleTa, '');
                await sleep(80);
                setNativeValue(visibleTa, answerHtml);
                visibleTa.dispatchEvent(new Event('input', { bubbles: true }));
                visibleTa.dispatchEvent(new Event('change', { bubbles: true }));
                visibleTa.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: '>' }));
                highlightEl(visibleTa, '#10b981');
                await sleep(320);

                // 6. Click "Ok" (or Save/Update) on `.html-editor-overlay` (and if a sub-window opened above `.html-editor-overlay`, close both cleanly!)
                const closeOverlayWithOk = async (winNode, label) => {
                    const btns = Array.from(winNode.querySelectorAll('.x-window-bbar button, .x-panel-btns button, button')).filter(b => {
                        if (!isVisible(b)) return false;
                        if (b.closest('.x-html-editor-tb')) return false;
                        return true;
                    });
                    const okBtn = btns.find(b => /^(?:Ok|OK|Save|Update|Apply|Done)$/i.test((b.innerText || b.textContent || '').trim())) ||
                                  btns.find(b => !/cancel|close/i.test((b.innerText || b.textContent || '').trim()));
                    if (!okBtn) {
                        throw new Error(`${faqTag}No se encontró el botón "Ok" para guardar la Respuesta #${qIdx + 1}.`);
                    }
                    await humanClick(okBtn, label);
                    const cEnd = Date.now() + 7000;
                    while (Date.now() < cEnd && winNode.isConnected && isVisible(winNode)) {
                        await sleep(200);
                    }
                };

                await closeOverlayWithOk(activeEditorWin, `${faqTag}Botón "Ok" (guardar HTML respuesta)`);
                if (activeEditorWin !== overlayHit.el && overlayHit.el.isConnected && isVisible(overlayHit.el)) {
                    await sleep(250);
                    await closeOverlayWithOk(overlayHit.el, `${faqTag}Botón "Ok" (cerrar editor respuesta)`);
                }
                sendMsg(`${faqTag}✅ Respuesta HTML guardada.`, 'success');
                await sleep(350);
            }

            // Save main Accordion Content Editor window (#ext-gen6113)
            reportStep(8, 'running', `Guardando las ${faqItems.length} preguntas y respuestas en Accordion Content...`, 'Guardar Q&A');
            const accFooterBtns = Array.from(accWin.querySelectorAll('.x-window-bbar button, .x-panel-btns button, button')).filter(isVisible);
            const accSaveBtn = accFooterBtns.find(b => /^(?:Save|OK|Update|Apply)$/i.test((b.innerText || b.textContent || '').trim()));
            if (!accSaveBtn) {
                throw new Error('No se encontró el botón principal "Save" en la ventana de Accordion Content.');
            }
            await humanClick(accSaveBtn, 'botón "Save" de Accordion Content (Q&A)');

            const accCloseEnd = Date.now() + 12000;
            while (Date.now() < accCloseEnd && accWin.isConnected && isVisible(accWin)) {
                await sleep(250);
            }
            await waitUntilIdle(STEP_DELAY, 4500);
            sendMsg(`✅ ${faqItems.length} preguntas y respuestas guardadas en Accordion Content.`, 'success');

            // ── 8.4: RECIÉN AL FINAL: Abrir Preference Editor de Accordion Content → widgetHeading + Schema = true → Save ──
            reportStep(8, 'running', `Configurando Header ("${faqHeader}") y Schema = true al final...`, 'Header + Schema=true');

            const findAccordionPrefWin = () => {
                for (const doc of getAllDocs()) {
                    const wins = Array.from(doc.querySelectorAll('.x-window, [role="dialog"]')).filter(w => {
                        if (!isVisible(w)) return false;
                        return (w.innerText || '').toLowerCase().includes('preference editor');
                    });
                    if (wins.length > 0) return { el: wins[wins.length - 1], doc };
                }
                return null;
            };

            let accPrefHit = null;
            accWidgetHit = findAccordionWidget() || accWidgetHit;

            // Strategy A: Click Preferences/gear icon on widget overlay (#ext-gen7520 in recording)
            if (accWidgetHit) {
                accWidgetHit.el.scrollIntoView({ block: 'center', inline: 'center' });
                await sleep(450);
                const wBox = toMainWindowBox(accWidgetHit.el);
                const hoverOpts = { bubbles: true, cancelable: true, view: window, clientX: Math.round(wBox.centerX), clientY: Math.round(wBox.top + 24) };
                const ovEl = document.elementFromPoint(Math.round(wBox.centerX), Math.round(wBox.top + 24));
                if (ovEl) {
                    ovEl.dispatchEvent(new MouseEvent('mouseover', hoverOpts));
                    ovEl.dispatchEvent(new MouseEvent('mousemove', hoverOpts));
                }
                await sleep(450);

                const prefIconRx = /pref|prop|config|setting|gear|wrench/i;
                const overlayIcons = [];
                for (const doc of getAllDocs()) {
                    const isMain = doc === document;
                    Array.from(doc.querySelectorAll('button, a, div, span, img, [role="button"]')).forEach(el => {
                        if (!isVisible(el) || el.closest('#cmsc-page-editor-ct, #ddc-builder-hud, .x-window')) return;
                        const box = isMain ? el.getBoundingClientRect() : toMainWindowBox(el);
                        if (box.width < 8 || box.width > 46 || box.height < 8 || box.height > 46) return;
                        if (box.left < wBox.left - 30 || box.right > wBox.right + 30) return;
                        if (box.top < wBox.top - 40 || box.bottom > wBox.top + 60) return;
                        const meta = `${el.id || ''} ${(el.className || '').toString()} ${el.getAttribute('title') || ''} ${el.getAttribute('ext:qtip') || ''} ${el.getAttribute('qtip') || ''} ${el.getAttribute('data-qtip') || ''} ${el.getAttribute('aria-label') || ''}`;
                        if (prefIconRx.test(meta) && !/delete|remove|trash/i.test(meta)) {
                            overlayIcons.push(el);
                        }
                    });
                }

                for (const iconEl of overlayIcons.slice(0, 3)) {
                    const preWins = new Set(getVisibleXWindows().map(w => w.el));
                    await humanClick(iconEl, 'Ícono Preferences del widget Accordion');
                    const waitEnd = Date.now() + 3500;
                    while (Date.now() < waitEnd && !accPrefHit) {
                        accPrefHit = findAccordionPrefWin();
                        if (accPrefHit) break;
                        const wrongWin = getVisibleXWindows().find(w => !preWins.has(w.el) && !(w.el.innerText || '').toLowerCase().includes('preference editor'));
                        if (wrongWin) {
                            const cancelW = Array.from(wrongWin.el.querySelectorAll('button')).find(b => isVisible(b) && /^Cancel$/i.test((b.innerText || '').trim()));
                            if (cancelW) await humanClick(cancelW, 'Cancel (ventana no-Preference)');
                            await sleep(500);
                            break;
                        }
                        await sleep(220);
                    }
                    if (accPrefHit) break;
                }
            }

            // Strategy B (100% deterministic fallback): Right-hand Edit Page (Page Designer) → Empty → accordion-content → Edit Preferences ⚙️
            if (!accPrefHit) {
                sendMsg('Abriendo Preference Editor de Accordion Content vía panel lateral "Edit Page"...', 'info');
                const findRightEditBtn = () => {
                    const byClass = queryAcrossDocs('button.page-edit, .page-edit button, .page-edit, [class*="page-edit" i]');
                    if (byClass && !byClass.el.classList.contains('edit-tools-icon')) return byClass;
                    for (const doc of getAllDocs()) {
                        const winW = (doc.defaultView && doc.defaultView.innerWidth) || window.innerWidth || 1200;
                        const btn = Array.from(doc.querySelectorAll('button, [role="button"], a')).find(b => {
                            if (!isVisible(b) || b.classList.contains('edit-tools-icon')) return false;
                            const t = (b.innerText || b.textContent || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
                            return /^Edit Page$/i.test(t) && b.getBoundingClientRect().left > winW * 0.55;
                        });
                        if (btn) return { el: btn, doc };
                    }
                    return null;
                };

                const rightBtn = await pollDirectShared(findRightEditBtn, 'botón lateral derecho "Edit Page"', 8000);
                await humanClick(rightBtn.el, 'botón lateral "Edit Page" (para Accordion Preferences)');
                await sleep(1000);

                // Find "Empty" section <li> in Page Designer tree and expand until <bdi>accordion-content...</bdi> appears
                let accTreeNode = null;
                for (const doc of getAllDocs()) {
                    const root = doc.querySelector('#cmsc-page-editor-ct');
                    if (!root || !isVisible(root)) continue;
                    const emptyLis = Array.from(root.querySelectorAll('li')).filter(li => {
                        if (!isVisible(li)) return false;
                        return Array.from(li.querySelectorAll('bdi, span, p, div')).some(n => {
                            if (!isVisible(n) || n.closest('ul') !== li.closest('ul')) return false;
                            return /^Empty$/i.test((n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim());
                        });
                    });
                    const targetLi = emptyLis[emptyLis.length - 1] || root;
                    const findAccLeaf = (scope) => Array.from(scope.querySelectorAll('bdi, span')).find(n => {
                        if (!isVisible(n) || n.children.length > 0) return false;
                        return /accordion-content/i.test((n.innerText || n.textContent || '').trim());
                    });

                    accTreeNode = findAccLeaf(targetLi);
                    for (let exp = 0; exp < 5 && !accTreeNode; exp++) {
                        const chev = targetLi.querySelector('[data-testid="ChevronRightIcon"]');
                        if (!chev || !isVisible(chev)) break;
                        await humanClick(chev.closest('button') || chev, 'Expandir sección "Empty"');
                        await sleep(500);
                        accTreeNode = findAccLeaf(targetLi) || findAccLeaf(root);
                    }
                    if (accTreeNode) break;
                }

                if (!accTreeNode) {
                    throw new Error('No se pudo abrir Preference Editor del widget Accordion Content.');
                }
                await humanClick(accTreeNode, `"${(accTreeNode.innerText || '').trim()}" en Page Designer`);
                await sleep(650);

                const findGearInDrawer = () => {
                    for (const doc of getAllDocs()) {
                        const gear = Array.from(doc.querySelectorAll('[data-testid="SettingsIcon"], [aria-label*="Preference" i], [title*="Preference" i]')).find(isVisible);
                        if (gear) return { el: gear.closest('button, [role="button"]') || gear, doc };
                    }
                    return null;
                };
                const gearHit = await pollDirectShared(findGearInDrawer, 'tuerquita (Edit Preferences ⚙️) de Accordion Content', 8000);
                await humanClick(gearHit.el, 'Tuerquita (Edit Preferences ⚙️) de Accordion');
                accPrefHit = await pollDirectShared(findAccordionPrefWin, 'Preference Editor de Accordion Content', 10000);
            }

            await sleep(400);
            const accPrefWin = accPrefHit.el;
            const accPrefDoc = accPrefHit.doc;
            const cellTxt = (c) => ((c && (c.innerText || c.textContent)) || '').replace(/\s+/g, ' ').trim();

            const locatePrefRow = async (matcherFn) => {
                const scanVisibleRows = () => {
                    const rows = Array.from(accPrefWin.querySelectorAll('.x-grid3-row, tr'));
                    for (const r of rows) {
                        const firstCell = r.querySelector('.x-grid3-col-0, .x-grid3-td-0, td');
                        if (firstCell && matcherFn(cellTxt(firstCell), r)) return { row: r, key: cellTxt(firstCell) };
                    }
                    return null;
                };
                let hit = scanVisibleRows();
                if (!hit) {
                    const scroller = accPrefWin.querySelector('.x-grid3-scroller, .x-window-body');
                    if (scroller) {
                        scroller.scrollTop = 0;
                        await sleep(200);
                        hit = scanVisibleRows();
                        for (let s = 1; s <= 10 && !hit; s++) {
                            scroller.scrollTop = (scroller.scrollHeight / 10) * s;
                            await sleep(220);
                            hit = scanVisibleRows();
                        }
                    }
                }
                return hit;
            };

            // 1. Set widgetHeading = faqHeader (e.g. "FAQs" or "Frequently Asked Service Questions at...")
            const headingRowHit = await locatePrefRow((k) => k === 'widgetHeading') ||
                                  await locatePrefRow((k) => /^(?:heading|title)$/i.test(k));
            if (headingRowHit) {
                headingRowHit.row.scrollIntoView({ block: 'center' });
                highlightEl(headingRowHit.row, '#f59e0b');
                await sleep(300);
                const valCell = headingRowHit.row.querySelector('td.x-grid3-td-grid-value > div, td.x-grid3-td-grid-value, .x-grid3-col-1, .x-grid3-td-1, td:nth-of-type(2)') || headingRowHit.row;
                if (cellTxt(valCell) !== faqHeader) {
                    await humanClick(valCell, `celda Value de ${headingRowHit.key}`);
                    valCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: accPrefDoc.defaultView || window }));
                    await sleep(450);
                    const floating = Array.from(accPrefDoc.querySelectorAll('.x-editor input, .x-grid-editor input, input.x-form-text, input.x-form-field')).filter(isVisible);
                    const hInp = valCell.querySelector('input') ||
                                 (accPrefDoc.activeElement && accPrefDoc.activeElement.tagName === 'INPUT' ? accPrefDoc.activeElement : null) ||
                                 floating[floating.length - 1] || null;
                    if (!hInp) throw new Error(`No se pudo activar el campo "${headingRowHit.key}" en Preference Editor.`);
                    hInp.focus();
                    setNativeValue(hInp, faqHeader);
                    hInp.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
                    hInp.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
                    await sleep(220);
                    hInp.blur();
                    await sleep(300);
                }
                highlightEl(headingRowHit.row, '#10b981');
                sendMsg(`Preferencia ${headingRowHit.key} = "${faqHeader}"`, 'success');
            } else {
                sendMsg('⚠️ No se encontró la fila "widgetHeading" en Preference Editor de Accordion.', 'warn');
            }

            // 2. Enable Schema = true (#ext-gen7586 trigger -> combo "true")
            if (faqPlan.schema_enabled !== false) {
                const schemaRowHit = await locatePrefRow((k) => /^(?:faqSchema|enableFaqSchema|enableSchema|schema|includeSchema|useSchema|showSchema)$/i.test(k)) ||
                                     await locatePrefRow((k) => /schema/i.test(k));
                if (schemaRowHit) {
                    schemaRowHit.row.scrollIntoView({ block: 'center' });
                    highlightEl(schemaRowHit.row, '#f59e0b');
                    await sleep(300);
                    const sValCell = schemaRowHit.row.querySelector('td.x-grid3-td-grid-value > div, td.x-grid3-td-grid-value, .x-grid3-col-1, .x-grid3-td-1, td:nth-of-type(2)') || schemaRowHit.row;
                    if (!/^true$/i.test(cellTxt(sValCell))) {
                        await humanClick(sValCell, `celda Value de ${schemaRowHit.key}`);
                        sValCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: accPrefDoc.defaultView || window }));
                        await sleep(400);

                        // Click ExtJS combo arrow trigger if visible (#ext-gen7586 in recording)
                        const arrowTrigger = Array.from(accPrefDoc.querySelectorAll('.x-editor .x-form-arrow-trigger, .x-grid-editor .x-form-arrow-trigger, img.x-form-arrow-trigger')).filter(isVisible).pop();
                        if (arrowTrigger) {
                            await humanClick(arrowTrigger, `flecha desplegable de ${schemaRowHit.key}`);
                            await sleep(350);
                        }

                        const trueComboOpt = Array.from(accPrefDoc.querySelectorAll('.x-combo-list-item')).find(o => isVisible(o) && /^true$/i.test(cellTxt(o)));
                        if (trueComboOpt) {
                            await humanClick(trueComboOpt, `Opción "${schemaRowHit.key} = true"`);
                            await sleep(250);
                        } else {
                            const floating = Array.from(accPrefDoc.querySelectorAll('.x-editor input, .x-grid-editor input, input.x-form-text, input.x-form-field')).filter(isVisible);
                            const sInp = sValCell.querySelector('input') ||
                                         (accPrefDoc.activeElement && accPrefDoc.activeElement.tagName === 'INPUT' ? accPrefDoc.activeElement : null) ||
                                         floating[floating.length - 1] || null;
                            if (sInp) {
                                sInp.focus();
                                setNativeValue(sInp, 'true');
                                sInp.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
                                sInp.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
                                await sleep(200);
                                sInp.blur();
                            }
                        }
                        await sleep(250);
                    }
                    highlightEl(schemaRowHit.row, '#10b981');
                    sendMsg(`Preferencia ${schemaRowHit.key} = "true"`, 'success');
                } else {
                    sendMsg('⚠️ No se encontró fila de Schema en Preference Editor de Accordion.', 'warn');
                }
            }

            // 3. Click Save on Preference Editor (#ext-gen7544)
            const accPrefSaveBtn = Array.from(accPrefWin.querySelectorAll('button')).find(b => isVisible(b) && /^Save$/i.test((b.innerText || b.textContent || '').trim()));
            if (!accPrefSaveBtn) {
                throw new Error('No se encontró el botón "Save" en Preference Editor de Accordion Content.');
            }
            await humanClick(accPrefSaveBtn, 'botón "Save" de Preference Editor (Accordion Header + Schema)');
            const prefCloseEnd = Date.now() + 10000;
            while (Date.now() < prefCloseEnd && accPrefWin.isConnected && isVisible(accPrefWin)) {
                await sleep(250);
            }
            await sleep(Math.min(STEP_DELAY, 1200));

            // Close any right-hand Edit Page / Edit Preferences drawers if Strategy B opened them
            for (let closeTry = 0; closeTry < 4; closeTry++) {
                let closeBtn = null;
                for (const doc of getAllDocs()) {
                    const icons = Array.from(doc.querySelectorAll('[data-testid="CloseIcon"]')).filter(isVisible);
                    if (icons.length > 0) {
                        closeBtn = icons[icons.length - 1].closest('button, [role="button"]') || icons[icons.length - 1];
                        break;
                    }
                }
                if (!closeBtn) break;
                await humanClick(closeBtn, `Cerrar panel lateral post-FAQs (${closeTry + 1})`);
                await sleep(500);
            }

            reportStep(8, 'done', `${faqItems.length} FAQs cargados en Accordion (Header: "${faqHeader}", Schema: true).`);
        }
        } // end if (!assignOnly)

        // ── PASO 9: Asignar "auto-{filtro}" en Edit Page -> Edit Hidden Preferences -> ws-inv-data ──
        const autoConfigId = (config.autoConfigId || '').trim();
        if (!autoConfigId || config.assignInventoryInComposer === false) {
            reportStep(9, 'skipped', 'Omitido (sin filtro de inventario personalizado a vincular).');
        } else {
            const finalAutoId = autoConfigId.startsWith('auto-') ? autoConfigId : `auto-${autoConfigId}`;
            reportStep(9, 'running', `Abriendo "Edit Page" → "Edit Hidden Preferences"...`, 'Abrir Hidden Prefs');

            // 1. Click top-toolbar "Edit Page" dropdown button (button.edit-tools-icon, NOT right-sidebar .page-edit!)
            const findTopEditPageBtn = () => {
                const byIcon = queryAcrossDocs('button.edit-tools-icon');
                if (byIcon) return byIcon;
                for (const doc of getAllDocs()) {
                    const btns = Array.from(doc.querySelectorAll('button')).filter(b => {
                        if (!isVisible(b)) return false;
                        const cls = (b.className || '').toLowerCase();
                        if (cls.includes('page-edit')) return false; // Exclude right black sidebar button
                        return /^Edit Page$/i.test((b.innerText || b.textContent || '').trim());
                    });
                    if (btns.length > 0) return { el: btns[0], doc };
                }
                return null;
            };

            const findMenuItem = (regex) => {
                for (const doc of getAllDocs()) {
                    const items = Array.from(doc.querySelectorAll('a.x-menu-item, .x-menu-item-text, li.x-menu-list-item, [role="menuitem"]')).filter(el => {
                        if (!isVisible(el)) return false;
                        const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                        return regex.test(t);
                    });
                    if (items.length > 0) {
                        const target = items[0].closest('a.x-menu-item, li.x-menu-list-item, [role="menuitem"]') || items[0];
                        return { el: target, doc };
                    }
                }
                return null;
            };

            const pollDirect = async (fn, desc, timeout = 10000) => {
                const end = Date.now() + timeout;
                while (Date.now() < end) {
                    try {
                        const hit = fn();
                        if (hit && hit.el && isVisible(hit.el)) return hit;
                    } catch (e) {}
                    await sleep(250);
                }
                throw new Error(`Timeout (${timeout / 1000}s) esperando: ${desc}`);
            };

            // 1. Click top-toolbar "Edit Page" dropdown button
            const topEditHit = await pollDirect(findTopEditPageBtn, 'botón superior "Edit Page"', 10000);
            await humanClick(topEditHit.el, 'botón superior "Edit Page"');
            await sleep(700);

            // If ExtJS split/arrow button needed a click on its arrow wrapper (.x-btn-mc / .x-btn-arrow), retry on wrapper
            if (!findMenuItem(/Edit Hidden Preferences/i)) {
                const arrowWrap = topEditHit.el.closest('.x-btn-arrow, .x-btn-mc, table.x-btn');
                if (arrowWrap) {
                    const rect = arrowWrap.getBoundingClientRect();
                    const rightEdgeX = rect.right - 6;
                    const midY = rect.top + rect.height / 2;
                    const win = topEditHit.doc.defaultView || window;
                    arrowWrap.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: rightEdgeX, clientY: midY, view: win }));
                    arrowWrap.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rightEdgeX, clientY: midY, view: win }));
                    arrowWrap.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: rightEdgeX, clientY: midY, view: win }));
                    await sleep(700);
                }
            }

            // 2. Hover over "Edit Hidden Preferences" to expand cascading submenu
            const hiddenPrefsHit = await pollDirect(
                () => findMenuItem(/Edit Hidden Preferences/i),
                'opción "Edit Hidden Preferences"',
                8000
            );

            highlightEl(hiddenPrefsHit.el, '#f59e0b');
            const hpWin = hiddenPrefsHit.doc.defaultView || window;
            const hpRect = hiddenPrefsHit.el.getBoundingClientRect();
            const hpCenter = { bubbles: true, cancelable: true, view: hpWin, clientX: hpRect.left + hpRect.width / 2, clientY: hpRect.top + hpRect.height / 2 };
            try { hiddenPrefsHit.el.dispatchEvent(new PointerEvent('pointerover', { ...hpCenter, pointerType: 'mouse' })); } catch (e) {}
            hiddenPrefsHit.el.dispatchEvent(new MouseEvent('mouseover', hpCenter));
            hiddenPrefsHit.el.dispatchEvent(new MouseEvent('mouseenter', { ...hpCenter, bubbles: false }));
            hiddenPrefsHit.el.dispatchEvent(new MouseEvent('mousemove', hpCenter));
            await sleep(800);

            // If submenu didn't open on hover alone, also click it
            if (!findMenuItem(/inventory-data-bus|ws-inv-data/i)) {
                await humanClick(hiddenPrefsHit.el, '"Edit Hidden Preferences"');
                await sleep(800);
            }

            // 3. Click "...:inventory-data-bus... - ws-inv-data"
            reportStep(9, 'running', 'Seleccionando "inventory-data-bus - ws-inv-data"...', 'Abrir ws-inv-data');
            const invDataBusHit = await pollDirect(
                () => findMenuItem(/inventory-data-bus|ws-inv-data/i),
                'opción "inventory-data-bus - ws-inv-data" (asegúrate que la página tenga la sección Inventory Search Results)',
                8000
            );
            await humanClick(invDataBusHit.el, '"inventory-data-bus - ws-inv-data"');
            await sleep(Math.min(STEP_DELAY, 1200));

            // 4. Inside Preference Editor window, locate row "listing.config.id" and set value to finalAutoId
            reportStep(9, 'running', `Configurando listing.config.id = "${finalAutoId}"...`, `Set ${finalAutoId}`);

            const findPreferenceEditorWindow = () => {
                for (const doc of getAllDocs()) {
                    const wins = Array.from(doc.querySelectorAll('.x-window, [role="dialog"]')).filter(w => {
                        if (!isVisible(w)) return false;
                        const t = (w.innerText || '').toLowerCase();
                        return t.includes('preference editor') || t.includes('listing.config.id') || t.includes('ws-inv-data');
                    });
                    if (wins.length > 0) return { el: wins[wins.length - 1], doc };
                }
                return null;
            };

            const prefWinHit = await pollDirect(findPreferenceEditorWindow, 'ventana "Preference Editor"', 10000);
            await sleep(350);
            const prefWin = prefWinHit.el;
            const prefDoc = prefWinHit.doc;

            // Find the row for "listing.config.id" (scrolling inside ExtJS grid if needed)
            const findListingConfigRow = () => {
                const rows = Array.from(prefWin.querySelectorAll('.x-grid3-row, tr'));
                for (const r of rows) {
                    const txt = (r.innerText || r.textContent || '').replace(/\s+/g, ' ').trim();
                    if (/\blisting\.config\.id\b/i.test(txt)) return r;
                }
                return null;
            };

            let targetRow = findListingConfigRow();
            if (!targetRow) {
                const scroller = prefWin.querySelector('.x-grid3-scroller, .x-window-body');
                if (scroller) {
                    for (let step = 1; step <= 5 && !targetRow; step++) {
                        scroller.scrollTop = (scroller.scrollHeight / 5) * step;
                        await sleep(300);
                        targetRow = findListingConfigRow();
                    }
                }
            }
            if (!targetRow) {
                throw new Error('No se encontró la fila "listing.config.id" dentro de Preference Editor.');
            }

            targetRow.scrollIntoView({ block: 'center' });
            highlightEl(targetRow, '#f59e0b');
            await sleep(400);

            // Locate the Value cell (2nd column) of listing.config.id
            const cells = targetRow.querySelectorAll('td, .x-grid3-col');
            const valueCell = targetRow.querySelector('.x-grid3-col-1, .x-grid3-td-1, td:nth-of-type(2)') || cells[1] || targetRow;

            // Activate cell editor (check existing <input>, else click + dblclick Value cell to spawn ExtJS floating .x-editor input!)
            let prefInput = valueCell.querySelector('input[type="text"], input') || targetRow.querySelector('input[type="text"], input');
            if (!prefInput || !isVisible(prefInput)) {
                await humanClick(valueCell, 'celda Value de listing.config.id');
                valueCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: prefDoc.defaultView || window }));
                await sleep(450);

                // ExtJS EditorGridPanel attaches a floating .x-editor / .x-grid-editor <input>
                const floatingInputs = Array.from(prefDoc.querySelectorAll('.x-editor input, .x-grid-editor input, input.x-form-text, input.x-form-field')).filter(isVisible);
                prefInput = valueCell.querySelector('input') ||
                            (prefDoc.activeElement && prefDoc.activeElement.tagName === 'INPUT' ? prefDoc.activeElement : null) ||
                            floatingInputs[floatingInputs.length - 1] || null;
            }

            if (!prefInput) {
                throw new Error('No se pudo activar el campo de texto para "listing.config.id".');
            }

            prefInput.focus();
            setNativeValue(prefInput, finalAutoId);
            prefInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
            prefInput.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
            prefInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab', keyCode: 9, which: 9 }));
            await sleep(250);
            prefInput.blur();
            highlightEl(targetRow, '#10b981');
            sendMsg(`Preferencia listing.config.id establecida en "${finalAutoId}".`, 'success');
            await sleep(500);

            // 5. Click "Save" at bottom-right of Preference Editor window
            reportStep(9, 'running', 'Guardando Preference Editor ("Save")...', 'Guardar Preferencia');
            const prefSaveBtn = Array.from(prefWin.querySelectorAll('button')).find(b => isVisible(b) && /^Save$/i.test((b.innerText || b.textContent || '').trim()));
            if (!prefSaveBtn) {
                throw new Error('No se encontró el botón "Save" dentro de Preference Editor.');
            }
            await humanClick(prefSaveBtn, 'botón "Save" de Preference Editor');
            await waitUntilIdle(STEP_DELAY);
            reportStep(9, 'done', `Inventario vinculado con éxito: listing.config.id = "${finalAutoId}"`);
        }

        // ── REFRESCO FINAL EN COMPOSER (Ctrl + P) para visualizar headers BLANK e imágenes ──
        try {
            sendMsg('🔄 Refrescando vista de Composer (Ctrl + P)...', 'info');
            const ctrlPOpts = { key: 'p', code: 'KeyP', keyCode: 80, which: 80, ctrlKey: true, bubbles: true, cancelable: true };
            for (const doc of getAllDocs()) {
                try {
                    const target = doc.body || doc.documentElement || doc;
                    target.dispatchEvent(new KeyboardEvent('keydown', ctrlPOpts));
                    target.dispatchEvent(new KeyboardEvent('keyup', ctrlPOpts));
                } catch (e) {}
            }
            window.dispatchEvent(new KeyboardEvent('keydown', ctrlPOpts));
            window.dispatchEvent(new KeyboardEvent('keyup', ctrlPOpts));
            // Fallback: also click Composer's top refresh icon if present alongside Ctrl+P
            await sleep(500);
        } catch (e) {}

        const totalClock = formatHudClock();
        const caseLbl = config.caseId ? `Caso ${config.caseId}` : 'Caso';
        updateHud(`🦎 ✅ ¡${caseLbl} creado con éxito!`, 'success');
        sendMsg(`🎉 ¡${caseLbl} creado con éxito en ${totalClock}!`, 'success');
        try {
            chrome.runtime.sendMessage({ type: 'BUILDER_COMPLETE', success: true });
        } catch (e) {}

    } catch (err) {
        const diagnostics = collectDomDiagnostics();
        sendMsg(`❌ Trabado en Paso ${currentStep}: ${err.message}`, 'error');
        updateHud(`❌ Error en Paso ${currentStep}/9 — Revisa el panel lateral`, 'error');
        try {
            chrome.runtime.sendMessage({
                type: 'BUILDER_COMPLETE',
                success: false,
                step: currentStep || 1,
                error: err.message,
                diagnostics
            });
        } catch (e) {}
    }
})();
