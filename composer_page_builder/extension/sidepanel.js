let currentTabId = null;
let currentSiteId = null;
let currentTabUrl = '';
let runLogs = [];
let lastDiagnostics = null;
let lastFailedStep = null;
let runStartTime = null;
let timerInterval = null;
const TOTAL_STEPS = 9;
const stepStates = {};
let activeCustomLayout = null;
let activeSeoBlocks = null;
let activeFaqs = null;
let activePlanSeoRaw = '';
let activeCaseId = '';
let lastSuccessSummary = '';
let extraInvFilters = { trim: '', year: '', max_price: '' };

const LAYOUT_PRESETS = {
    srp_standard_with_images: {
        id: 'srp_standard_with_images',
        name: 'SRP Standard w/ Images',
        dynamic: true,
        sections: [
            'Inventory Search Results',
            'Content Centered',
            'Content w/ Image Left',
            'Content w/ Image Right',
            'Content Centered',
            'Lead Form',
            'Contact and Map'
        ]
    },
    srp_basic_1_no_images: {
        id: 'srp_basic_1_no_images',
        name: 'SRP Basic 1/No images',
        sections: ['Inventory Search Results', 'Content Centered', 'Lead Form', 'Contact and Map']
    },
    content_centered_only: {
        id: 'content_centered_only',
        name: 'Solo Content Centered',
        sections: ['Content Centered']
    },
    none: {
        id: 'none',
        name: 'Sin secciones',
        sections: []
    }
};

// Local splitter + FAQ extractor so "SRP Standard w/ Images" & FAQs work even if SEO HTML is pasted directly in Side Panel!
function buildLocalDynamicSeoPlan(seoHtml, layoutKey, enableFaqs = true) {
    const clean = String(seoHtml || '')
        .replace(/\r\n/g, '\n')
        .replace(/href=[“”]([^“”]*)[“”]/gi, 'href="$1"')
        .trim();
    if (!clean) {
        return {
            sections: [...(LAYOUT_PRESETS[layoutKey]?.sections || [])],
            seoBlocks: [],
            faqs: { enabled: false, header: '', items: [] }
        };
    }

    const strip = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const headingRx = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
    const matches = [];
    let m;
    while ((m = headingRx.exec(clean)) !== null) {
        matches.push({ index: m.index, level: Number(m[1]), headingText: strip(m[2]) });
    }

    let rawChunks = [];
    if (matches.length >= 2) {
        const leading = clean.slice(0, matches[0].index).trim();
        for (let i = 0; i < matches.length; i++) {
            const start = matches[i].index;
            const end = i + 1 < matches.length ? matches[i + 1].index : clean.length;
            let blockHtml = clean.slice(start, end).trim();
            if (i === 0 && leading) blockHtml = `${leading}\n\n${blockHtml}`;
            rawChunks.push({ level: matches[i].level, heading: matches[i].headingText, html: blockHtml });
        }
    } else {
        const pMatches = clean.match(/<(?:h[1-6]|p|ul|ol|div)\b[^>]*>[\s\S]*?<\/(?:h[1-6]|p|ul|ol|div)>/gi);
        if (pMatches && pMatches.length >= 2) {
            let idx = 0;
            if (/^<h[1-6]\b/i.test(pMatches[0])) {
                rawChunks.push({ level: 2, heading: strip(pMatches[0]), html: `${pMatches[0].trim()}\n\n${pMatches[1].trim()}` });
                idx = 2;
            }
            while (idx < pMatches.length) {
                rawChunks.push({ level: 3, heading: strip(pMatches[idx]).slice(0, 50), html: pMatches[idx].trim() });
                idx++;
            }
        } else {
            rawChunks.push({ level: 2, heading: matches[0] ? matches[0].headingText : 'Intro', html: clean });
        }
    }

    // Optional FAQ extraction
    const faqHeadingRx = /\b(?:faqs?|frequently\s+asked(?:\s+[\w&-]+){0,4}\s+questions?|common\s+questions?)\b/i;
    let faqHeader = '';
    const faqItems = [];
    const consumed = new Set();
    let firstFaqIdx = -1;

    if (enableFaqs) {
        for (let i = 0; i < rawChunks.length; i++) {
            if (consumed.has(i)) continue;
            const ch = rawChunks[i];
            if (!faqHeadingRx.test(ch.heading || '')) continue;
            const bodyOnly = ch.html.replace(/^<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/i, '').trim();
            const pBlocks = bodyOnly.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
            const inlineItems = [];
            for (const p of pBlocks) {
                const im = p.match(/^<p\b[^>]*>\s*<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>\s*(?:<br\s*\/?>\s*)+([\s\S]*?)<\/p>$/i);
                if (im) {
                    const q = strip(im[1]);
                    const a = im[2].trim();
                    if (q && a) inlineItems.push({ question: q, answer_html: `<p>${a}</p>` });
                }
            }
            if (inlineItems.length >= 1) {
                if (!faqHeader) faqHeader = ch.heading;
                if (firstFaqIdx < 0) firstFaqIdx = i;
                faqItems.push(...inlineItems);
                consumed.add(i);
                continue;
            }
            const hdrLvl = ch.level || 2;
            const subItems = [];
            let j = i + 1;
            while (j < rawChunks.length) {
                const sub = rawChunks[j];
                const sh = (sub.heading || '').trim();
                const isQ = /\?\s*$/.test(sh) || /^(?:what|how|can|do|does|is|are|where|when|why|which|will|should)\b/i.test(sh);
                if ((sub.level || 3) <= hdrLvl && !isQ) break;
                if (!isQ) break;
                const ans = sub.html.replace(/^<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/i, '').trim();
                if (sh && ans) { subItems.push({ question: sh, answer_html: ans }); j++; }
                else break;
            }
            if (subItems.length >= 1) {
                if (!faqHeader) faqHeader = ch.heading;
                if (firstFaqIdx < 0) firstFaqIdx = i;
                faqItems.push(...subItems);
                if (!strip(bodyOnly)) consumed.add(i);
                for (let k = i + 1; k < j; k++) consumed.add(k);
            }
        }
    }

    const chunks = rawChunks.filter((_, idx) => !consumed.has(idx));
    const hasClosingAfterFaq = faqItems.length > 0 && rawChunks.slice(Math.max(0, firstFaqIdx + 1)).some((_, off) => !consumed.has(firstFaqIdx + 1 + off));
    const faqs = faqItems.length > 0
        ? { enabled: true, header: faqHeader || 'FAQs', schema_enabled: true, position: (hasClosingAfterFaq && chunks.length >= 2) ? 'before_closing' : 'after_all_content', items: faqItems }
        : { enabled: false, header: '', items: [] };

    if (layoutKey !== 'srp_standard_with_images') {
        const combined = chunks.map(c => c.html).join('\n\n').trim();
        const seoBlocks = combined ? [{ index: 0, role: 'full', section: 'Content Centered', heading: 'SEO Completo', html: combined }] : [];
        const sections = [...(LAYOUT_PRESETS[layoutKey]?.sections || [])];
        if (faqs.enabled) {
            const ccIdx = sections.findIndex(s => /^Content Centered$/i.test(s));
            if (!seoBlocks.length && ccIdx >= 0) sections.splice(ccIdx, 1, 'Empty');
            else if (ccIdx >= 0) sections.splice(ccIdx + 1, 0, 'Empty');
            else sections.push('Empty');
        }
        return { sections, seoBlocks, faqs };
    }

    const seoBlocks = [];
    if (chunks.length === 1) {
        seoBlocks.push({ index: 0, role: 'intro', section: 'Content Centered', heading: chunks[0].heading, html: chunks[0].html });
    } else if (chunks.length === 2) {
        seoBlocks.push({ index: 0, role: 'intro', section: 'Content Centered', heading: chunks[0].heading, html: chunks[0].html });
        seoBlocks.push({ index: 1, role: 'closing', section: 'Content Centered', heading: chunks[1].heading, html: chunks[1].html });
    } else if (chunks.length >= 3) {
        seoBlocks.push({ index: 0, role: 'intro', section: 'Content Centered', heading: chunks[0].heading, html: chunks[0].html });
        chunks.slice(1, chunks.length - 1).forEach((ch, bIdx) => {
            const sec = bIdx % 2 === 0 ? 'Content w/ Image Left' : 'Content w/ Image Right';
            seoBlocks.push({ index: bIdx + 1, role: 'body', section: sec, heading: ch.heading, html: ch.html });
        });
        const last = chunks[chunks.length - 1];
        seoBlocks.push({ index: chunks.length - 1, role: 'closing', section: 'Content Centered', heading: last.heading, html: last.html });
    }

    const contentSecs = seoBlocks.map(b => b.section);
    if (faqs.enabled) {
        if (faqs.position === 'before_closing' && contentSecs.length >= 2) contentSecs.splice(contentSecs.length - 1, 0, 'Empty');
        else contentSecs.push('Empty');
    }

    const sections = [
        'Inventory Search Results',
        ...contentSecs,
        'Lead Form',
        'Contact and Map'
    ];
    return { sections, seoBlocks, faqs };
}

// Local Schema.org Breadcrumbs generator (used automatically whenever Breadcrumbs checkbox is checked & custom HTML is empty!)
function generateLocalBreadcrumbHtml(levels = 2) {
    const title = (document.getElementById('input-page-title')?.value || '').trim();
    const path = (document.getElementById('input-page-path')?.value || '').trim();
    const invSrc = (document.getElementById('select-inv-source')?.value || 'new').toLowerCase();
    const make = (document.getElementById('input-sticky-make')?.value || '').trim();
    const model = (document.getElementById('input-sticky-model')?.value || '').trim();
    const bodyStyle = (document.getElementById('input-sticky-body')?.value || '').trim();
    const fuelRaw = (document.getElementById('input-sticky-fuel')?.value || '').trim();
    const fuelTypes = fuelRaw ? fuelRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
    const ctx = `${title} ${path}`.toLowerCase();

    const escHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const isInv = Boolean(make || model || bodyStyle || fuelTypes.length || /inventory|\bnew\b|\bused\b|\bcertified\b/i.test(ctx));
    let items = [];

    if (!isInv) {
        let deptLabel = null;
        let deptHref = '/index.htm';
        if (/\b(service|oil\s*change|brake|tire|maintenance|repair|collision)\b/i.test(ctx)) { deptLabel = 'Service'; deptHref = '/service/index.htm'; }
        else if (/\b(parts|accessories)\b/i.test(ctx)) { deptLabel = 'Parts'; deptHref = '/parts/index.htm'; }
        else if (/\b(financ|credit|loan|pre-?approv|trade-?in)\b/i.test(ctx)) { deptLabel = 'Finance'; deptHref = '/financing/index.htm'; }
        else if (/\b(specials?|offers?|deals?|incentives?)\b/i.test(ctx)) { deptLabel = 'Specials'; deptHref = '/specials/index.htm'; }
        else if (/\b(contact|directions?|hours?)\b/i.test(ctx)) { deptLabel = 'Contact Us'; deptHref = '/contact.htm'; }
        else if (/\b(about|dealership|team|staff)\b/i.test(ctx)) { deptLabel = 'About Us'; deptHref = '/dealership/about.htm'; }

        const cleanTitle = (title || deptLabel || 'Page').replace(/\s+in\s+[A-Za-z\s]+,\s*[A-Z]{2}\b.*$/i, '').trim();
        if (deptLabel && cleanTitle.toLowerCase() !== deptLabel.toLowerCase() && Number(levels) >= 3) {
            items = [{ name: 'Home', href: '/index.htm' }, { name: deptLabel, href: deptHref }, { name: cleanTitle, href: '#' }];
        } else {
            items = [{ name: 'Home', href: '/index.htm' }, { name: deptLabel || cleanTitle, href: '#' }];
        }
    } else {
        const isUsed = invSrc === 'used' || /\/used-|\bused\b|\bpre-?owned\b/i.test(ctx);
        const isCert = invSrc === 'certified' || /\/certified-|\bcertified\b|\bcpo\b/i.test(ctx);
        const invHref = isCert ? '/certified-inventory/index.htm' : (isUsed ? '/used-inventory/index.htm' : '/new-inventory/index.htm');
        const invLabel = isCert ? 'Certified Inventory' : (isUsed ? 'Used Inventory' : 'New Inventory');

        let leafLabel = '';
        if (model) {
            const fMatch = model.match(/^(F-\d{3})(?:\s*Super\s*Duty|SD)$/i);
            const shortModel = fMatch ? fMatch[1].toUpperCase() : model;
            if (fuelTypes.length && !shortModel.toLowerCase().includes(fuelTypes[0].toLowerCase())) {
                leafLabel = `${make ? make + ' ' : ''}${shortModel} ${fuelTypes.join(' & ')}`.trim();
            } else {
                leafLabel = shortModel;
            }
        } else if (make || fuelTypes.length || bodyStyle) {
            leafLabel = [make, fuelTypes.join(' & ') || bodyStyle].filter(Boolean).join(' ').trim();
        } else {
            leafLabel = title || invLabel;
        }

        const isTopInv = !make && !model && !fuelTypes.length && !bodyStyle && /^(new|used|certified)\s+inventory$/i.test(leafLabel.trim());
        if (isTopInv) {
            items = [{ name: 'Home', href: '/index.htm' }, { name: invLabel, href: '#' }];
        } else if (Number(levels) >= 3) {
            items = [{ name: 'Home', href: '/index.htm' }, { name: invLabel, href: invHref }, { name: leafLabel, href: '#' }];
        } else {
            items = [{ name: invLabel, href: invHref }, { name: leafLabel, href: '#' }];
        }
    }

    const parts = [];
    items.forEach((it, idx) => {
        const pos = idx + 1;
        const isLast = idx === items.length - 1;
        parts.push(
`  <li
    itemprop="itemListElement"
    itemscope=""
    itemtype="https://schema.org/ListItem"
    style="display:inline;">
    <a itemprop="item" href="${isLast ? '#' : it.href}">
      <span itemprop="name">${escHtml(it.name)}</span>
    </a><meta itemprop="position" content="${pos}"></li>`
        );
        if (!isLast) {
            parts.push(
`  <li style="display:inline;">
    <span>
      &gt;
    </span>
  </li>`
            );
        }
    });

    return `<ul
  itemscope=""
  itemtype="https://schema.org/BreadcrumbList"
  style="list-style-type:none;padding-left:0px;">
${parts.join('\n')}
  <li style="display:inline;"></li>
</ul>`;
}

// Helper to log to UI console
function addLog(text, level = 'info') {
    const box = document.getElementById('console-logs');
    const entry = document.createElement('div');
    entry.className = `log-entry ${level}`;
    const time = new Date().toLocaleTimeString();
    const formatted = `[${time}] [${level.toUpperCase()}] ${text}`;
    runLogs.push(formatted);
    entry.textContent = `[${time}] ${text}`;
    box.appendChild(entry);
    box.scrollTop = box.scrollHeight;
}

function setStatus(text, state = 'ready') {
    const textEl = document.getElementById('status-text');
    const dotEl = document.getElementById('status-dot');
    textEl.textContent = text;
    dotEl.className = 'status-dot';
    if (state === 'active') dotEl.classList.add('active');
    if (state === 'busy') dotEl.classList.add('busy');
    if (state === 'error') dotEl.classList.add('error');
}

function formatElapsed(ms) {
    const totalSec = Math.max(0, ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = Math.floor(totalSec % 60);
    const mmss = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    return { mmss, exact: `${totalSec.toFixed(1)}s`, full: `${mmss} (${totalSec.toFixed(1)}s)` };
}

function startTimer() {
    stopTimer();
    runStartTime = Date.now();
    const elapsedEl = document.getElementById('elapsed-time');
    const badgeEl = document.getElementById('live-timer-badge');
    if (elapsedEl) elapsedEl.textContent = '00:00';
    if (badgeEl) {
        badgeEl.textContent = '⏱️ 00:00';
        badgeEl.classList.remove('done');
    }
    timerInterval = setInterval(() => {
        const fmt = formatElapsed(Date.now() - runStartTime);
        if (elapsedEl) elapsedEl.textContent = fmt.mmss;
        if (badgeEl) badgeEl.textContent = `⏱️ ${fmt.mmss}`;
    }, 250);
}

function stopTimer() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
    if (runStartTime) {
        const fmt = formatElapsed(Date.now() - runStartTime);
        const elapsedEl = document.getElementById('elapsed-time');
        const badgeEl = document.getElementById('live-timer-badge');
        if (elapsedEl) elapsedEl.textContent = fmt.mmss;
        if (badgeEl) badgeEl.textContent = `⏱️ ${fmt.mmss}`;
        return fmt;
    }
    return { mmss: '00:00', exact: '0.0s', full: '00:00 (0.0s)' };
}

// Stepper UI helpers
const DEFAULT_STEP_DETAILS = {
    1: 'Buscando botón en la barra superior de Composer',
    2: 'Abriendo modal de creación',
    3: 'Completando formulario del modal',
    4: 'Creando página y esperando carga del canvas',
    5: 'Add Section → Insertar secciones en orden → Done',
    6: 'HTML por bloque en orden (sin Inventory) + widgetHeading BLANK en Content w/ Image',
    7: 'Edit Page → backgroundImageUrl (+ contain en Jellybeans)',
    8: 'Edit Widgets & Layout → Accordion en Empty → Q&A → Header + Schema true',
    9: 'Edit Page → Hidden Preferences → ws-inv-data → Save + Ctrl+P'
};

function resetStepper() {
    lastDiagnostics = null;
    lastFailedStep = null;
    for (let i = 1; i <= TOTAL_STEPS; i++) {
        stepStates[i] = 'pending';
        const el = document.getElementById(`step-${i}`);
        if (!el) continue;
        el.className = 'step-item';
        el.querySelector('.step-icon').textContent = '⏳';
        el.querySelector('.step-badge').textContent = 'Pendiente';
        el.querySelector('.step-detail').textContent = DEFAULT_STEP_DETAILS[i];
    }
    const fill = document.getElementById('progress-fill');
    fill.style.width = '0%';
    fill.classList.remove('has-error');
    document.getElementById('progress-counter').textContent = `0 / ${TOTAL_STEPS}`;
    document.getElementById('error-banner').classList.remove('visible');
    const sBanner = document.getElementById('success-banner');
    if (sBanner) sBanner.classList.remove('visible');
    const tBadge = document.getElementById('live-timer-badge');
    if (tBadge) {
        tBadge.textContent = '⏱️ 00:00';
        tBadge.classList.remove('done');
    }
}

function showSuccessBanner(elapsedFmt) {
    const banner = document.getElementById('success-banner');
    const titleEl = document.getElementById('success-banner-title');
    const msgEl = document.getElementById('success-banner-msg');
    const tBadge = document.getElementById('live-timer-badge');
    if (tBadge) tBadge.classList.add('done');

    const pageTitle = document.getElementById('input-page-title')?.value.trim() || 'Página';
    const pagePath = document.getElementById('input-page-path')?.value.trim() || '';
    const siteId = getEffectiveSiteId() || 'composer';
    const casePrefix = activeCaseId ? `Caso ${activeCaseId}` : 'Caso';

    if (titleEl) titleEl.textContent = `✅ ¡${casePrefix} creado con éxito! — ⏱️ ${elapsedFmt.mmss}`;
    if (msgEl) {
        msgEl.innerHTML =
            `<div><strong>Página:</strong> ${pageTitle.replace(/</g, '&lt;')}</div>` +
            `<div><strong>Ruta:</strong> <code>${pagePath.replace(/</g, '&lt;')}</code> (${siteId})</div>` +
            `<div><strong>Tiempo total:</strong> <strong>${elapsedFmt.full}</strong></div>`;
    }
    lastSuccessSummary = `✅ ${casePrefix} creado con éxito | Sitio: ${siteId} | Path: ${pagePath} | Tiempo: ${elapsedFmt.full}`;
    if (banner) {
        banner.classList.add('visible');
        banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    addLog(`🏁 ${lastSuccessSummary}`, 'success');
}

function updateStepUI(stepNum, status, detail = '') {
    const el = document.getElementById(`step-${stepNum}`);
    if (!el) return;

    stepStates[stepNum] = status;
    el.className = `step-item ${status}`;

    const iconEl = el.querySelector('.step-icon');
    const badgeEl = el.querySelector('.step-badge');
    const detailEl = el.querySelector('.step-detail');

    if (status === 'running') {
        iconEl.textContent = '🔄';
        badgeEl.textContent = 'En curso...';
    } else if (status === 'done') {
        iconEl.textContent = '✅';
        badgeEl.textContent = 'OK';
    } else if (status === 'skipped') {
        iconEl.textContent = '⏭️';
        badgeEl.textContent = 'Omitido';
    } else if (status === 'error') {
        iconEl.textContent = '❌';
        badgeEl.textContent = 'Trabado aquí';
        lastFailedStep = stepNum;
    } else {
        iconEl.textContent = '⏳';
        badgeEl.textContent = 'Pendiente';
    }

    if (detail) {
        detailEl.textContent = detail;
    }

    // Update overall progress bar
    let completedCount = 0;
    for (let i = 1; i <= TOTAL_STEPS; i++) {
        if (stepStates[i] === 'done' || stepStates[i] === 'skipped') {
            completedCount++;
        }
    }
    const fill = document.getElementById('progress-fill');
    const pct = Math.round((completedCount / TOTAL_STEPS) * 100);
    fill.style.width = `${pct}%`;
    if (status === 'error') {
        fill.classList.add('has-error');
    }
    document.getElementById('progress-counter').textContent = `${completedCount} / ${TOTAL_STEPS}`;
}

function showErrorBanner(stepNum, message, diagnostics) {
    lastFailedStep = stepNum;
    lastDiagnostics = diagnostics || null;
    const banner = document.getElementById('error-banner');
    const titleEl = document.getElementById('error-banner-title');
    const msgEl = document.getElementById('error-banner-msg');

    titleEl.textContent = stepNum
        ? `❌ Se detuvo en el Paso ${stepNum} de ${TOTAL_STEPS}`
        : '❌ Error durante la ejecución';
    msgEl.textContent = message || 'Error desconocido.';
    banner.classList.add('visible');
}

function buildDebugReport() {
    // Lightweight, structured JSON report easy to download & share
    const diag = lastDiagnostics || {};
    const compactDiag = {
        url: diag.url,
        composerBusy: diag.composerBusy,
        docsAccessible: diag.docsAccessible,
        modals: (diag.modals || []).slice(0, 6),
        contentWidgets: (diag.contentWidgets || []).slice(0, 20),
        visibleButtons: (diag.visibleButtons || []).slice(0, 15)
    };
    return JSON.stringify({
        version: chrome.runtime?.getManifest?.()?.version || '2.6.4',
        timestamp: new Date().toISOString(),
        tabUrl: currentTabUrl,
        siteId: currentSiteId,
        failedStep: lastFailedStep,
        stepStates,
        inputs: {
            title: document.getElementById('input-page-title').value.trim(),
            path: document.getElementById('input-page-path').value.trim(),
            layout: document.getElementById('select-layout')?.value || '',
            addBreadcrumbs: Boolean(document.getElementById('cb-add-breadcrumbs')?.checked),
            hasSeoContent: Boolean(document.getElementById('input-seo-content').value.trim())
        },
        diagnostics: compactDiag,
        logs: runLogs.slice(-25)
    }, null, 2);
}

function downloadDebugJson() {
    const report = buildDebugReport();
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(11, 19);
    const stepTag = lastFailedStep ? `step${lastFailedStep}` : 'log';
    const filename = `composer_debug_${stepTag}_${ts}.json`;
    const blob = new Blob([report], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    addLog(`💾 Debug guardado como "${filename}" (${(report.length / 1024).toFixed(1)} KB).`, 'success');
}

// Detect active tab and Site ID (from Composer, Cox DealerCenter, or live DDC site)
async function updateActiveTab() {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && tab.url) {
            currentTabId = tab.id;
            currentTabUrl = tab.url;
            const badge = document.getElementById('site-id-badge');
            const siteInput = document.getElementById('input-site-id');

            const mComposer = tab.url.match(/https?:\/\/([a-zA-Z0-9_-]+)\.website\.dealercenter\.coxautoinc\.com/);
            const mInv = tab.url.match(/\/landing\/dealer\/([a-zA-Z0-9_-]+)\/dashboard\/websiteInventoryConfigs/);
            const mAs = tab.url.match(/\/(?:website|promotions|cc-website)\/as\/([a-zA-Z0-9_-]+)\//);

            const detectedPfa = (mComposer && mComposer[1]) || (mInv && mInv[1]) || (mAs && mAs[1]) || null;

            if (detectedPfa) {
                currentSiteId = detectedPfa.toLowerCase();
                badge.textContent = currentSiteId;
                badge.style.background = '#065f46';
                badge.style.color = '#6ee7b7';
                if (siteInput && !siteInput.value.trim()) siteInput.value = currentSiteId;
                setStatus(mComposer ? 'Composer conectado' : 'Cox DealerCenter conectado', 'active');
            } else if (tab.url.startsWith('http') && !tab.url.includes('vercel.app')) {
                // Try probing window.DDC.siteSettings.accountId on live dealer site
                try {
                    const [probe] = await chrome.scripting.executeScript({
                        target: { tabId: tab.id },
                        world: 'MAIN',
                        func: () => window.DDC?.siteSettings?.accountId || window.DDC?.siteSettings?.siteId || null
                    });
                    if (probe && probe.result) {
                        currentSiteId = String(probe.result).toLowerCase();
                        badge.textContent = currentSiteId;
                        badge.style.background = '#1e3a8a';
                        badge.style.color = '#93c5fd';
                        if (siteInput && !siteInput.value.trim()) siteInput.value = currentSiteId;
                        setStatus(`Sitio DDC detectado (${currentSiteId})`, 'ready');
                        return;
                    }
                } catch (e) {}
                badge.textContent = 'No es Composer';
                badge.style.background = '#374151';
                badge.style.color = '#9ca3af';
                setStatus('Abre Composer en esta ventana', 'ready');
            }
        }
    } catch (e) {
        console.error('Error updating tab:', e);
    }
}

function getEffectiveSiteId() {
    const manual = (document.getElementById('input-site-id')?.value || '').trim().toLowerCase();
    return manual || currentSiteId || '';
}

function syncAutoIdPreview() {
    const raw = (document.getElementById('input-inv-config-name')?.value || '').trim().toLowerCase().replace(/^auto-/, '');
    const src = document.getElementById('select-inv-source')?.value || 'new';
    const preview = document.getElementById('preview-auto-id');
    if (preview) preview.textContent = `auto-${raw || src}`;
}

// Load demo data for quick testing
function loadSampleData() {
    const ts = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    document.getElementById('input-page-title').value = `QA Test Page ${ts}`;
    document.getElementById('input-page-path').value = `/qa-test-page-${ts}.htm`;
    document.getElementById('input-seo-content').value = `<h2>QA Automated Test Section</h2><p>Esta página fue creada automáticamente para probar DDC Composer Page Builder.</p>`;
    addLog('Datos de prueba cargados. Revisa Title/Path antes de crear.', 'info');
}

// Apply a Build Plan object (from Vercel Portal or pasted JSON) to UI + Criteria card
function applyBuildPlan(plan) {
    if (!plan) return;
    const page = plan.page || plan;
    if (page.title) document.getElementById('input-page-title').value = page.title;
    if (page.path) document.getElementById('input-page-path').value = page.path;
    if (page.seo_content !== undefined) document.getElementById('input-seo-content').value = page.seo_content;
    if (typeof page.add_html_sitemap === 'boolean') document.getElementById('cb-html-sitemap').checked = page.add_html_sitemap;
    if (typeof page.add_xml_sitemap === 'boolean') document.getElementById('cb-xml-sitemap').checked = page.add_xml_sitemap;

    if (plan.case_id) {
        activeCaseId = String(plan.case_id).trim();
    } else {
        activeCaseId = '';
    }
    if (plan.site_id) {
        const sInp = document.getElementById('input-site-id');
        if (sInp) sInp.value = plan.site_id.toLowerCase();
    }

    if (plan.inventory_config) {
        const ic = plan.inventory_config;
        if (ic.source_config && document.getElementById('select-inv-source')) {
            document.getElementById('select-inv-source').value = ic.source_config;
        }
        if (ic.config_name && document.getElementById('input-inv-config-name')) {
            document.getElementById('input-inv-config-name').value = ic.config_name;
        }
        const sf = ic.sticky_filters || {};
        if (document.getElementById('input-sticky-make')) document.getElementById('input-sticky-make').value = sf.make || '';
        if (document.getElementById('input-sticky-model')) document.getElementById('input-sticky-model').value = sf.model || '';
        if (document.getElementById('input-sticky-body')) document.getElementById('input-sticky-body').value = sf.body_style || '';
        if (document.getElementById('input-sticky-fuel')) document.getElementById('input-sticky-fuel').value = sf.fuel_type || '';
        extraInvFilters = {
            trim: sf.trim || '',
            year: sf.year || '',
            max_price: sf.max_price || ''
        };
        if (document.getElementById('cb-auto-create-inv')) {
            document.getElementById('cb-auto-create-inv').checked = Boolean(ic.needed);
        }
        syncAutoIdPreview();
    }

    if (plan.layout && Array.isArray(plan.layout.sections)) {
        activeCustomLayout = plan.layout;
        const sel = document.getElementById('select-layout');
        if (sel && plan.layout.id && LAYOUT_PRESETS[plan.layout.id]) {
            sel.value = plan.layout.id;
        }
    }
    if (Array.isArray(plan.seo_blocks) && plan.seo_blocks.length > 0) {
        activeSeoBlocks = plan.seo_blocks;
        activePlanSeoRaw = String(page.seo_content || '').trim();
    } else {
        activeSeoBlocks = null;
        activePlanSeoRaw = String(page.seo_content || '').trim();
    }
    if (plan.faqs && plan.faqs.enabled && Array.isArray(plan.faqs.items) && plan.faqs.items.length > 0) {
        activeFaqs = plan.faqs;
        if (document.getElementById('cb-enable-faqs')) document.getElementById('cb-enable-faqs').checked = true;
    } else {
        activeFaqs = null;
    }

    // Optional Breadcrumbs from Vercel plan (OFF unless plan.breadcrumbs.enabled === true)
    const bcCb = document.getElementById('cb-add-breadcrumbs');
    const bcWrap = document.getElementById('breadcrumb-html-wrap');
    const bcTxt = document.getElementById('input-breadcrumb-html');
    if (bcCb && bcWrap && bcTxt) {
        const bc = plan.breadcrumbs || {};
        const enabled = Boolean(bc.enabled && bc.html);
        bcCb.checked = enabled;
        bcWrap.style.display = enabled ? 'block' : 'none';
        bcTxt.value = enabled ? bc.html : '';
    }

    const c = plan.criteria;
    const card = document.getElementById('criteria-card');
    if (c && card) {
        card.classList.add('visible');
        document.getElementById('crit-source-badge').textContent =
            (plan.processor === 'home_pc_ollama' || plan.processor === 'home_pc_qa_ollama') ? '🤖 Ollama PC' : '⚡ QA Engine';

        const tagsRow = document.getElementById('ext-tags-row');
        tagsRow.innerHTML = '';
        const tags = (c.tags && c.tags.length) ? c.tags : [c.condition || 'General'];
        tags.forEach(t => {
            const pill = document.createElement('span');
            pill.className = 'tag-pill';
            pill.textContent = t;
            tagsRow.appendChild(pill);
        });

        const lay = plan.layout || LAYOUT_PRESETS.srp_standard_with_images;
        const layEl = document.getElementById('ext-layout-name');
        if (layEl) layEl.textContent = `${lay.name} (${(lay.sections || []).length} sections)`;

        const blkRow = document.getElementById('ext-blocks-summary-row');
        const blkEl = document.getElementById('ext-blocks-summary');
        if (blkRow && blkEl) {
            if (Array.isArray(plan.seo_blocks) && plan.seo_blocks.length > 1) {
                const bodyCnt = plan.seo_blocks.filter(b => b.role === 'body').length;
                blkRow.style.display = 'block';
                blkEl.textContent = `${plan.seo_blocks.length} bloques (1 Intro · ${bodyCnt} Image Left/Right · 1 Cierre)`;
            } else {
                blkRow.style.display = 'none';
            }
        }
        const faqRow = document.getElementById('ext-faqs-summary-row');
        const faqEl = document.getElementById('ext-faqs-summary');
        if (faqRow && faqEl) {
            if (plan.faqs && plan.faqs.enabled && Array.isArray(plan.faqs.items) && plan.faqs.items.length > 0) {
                faqRow.style.display = 'block';
                faqEl.textContent = `${plan.faqs.items.length} preguntas (Header: "${plan.faqs.header || 'FAQs'}" · Schema: true)`;
            } else {
                faqRow.style.display = 'none';
            }
        }
        document.getElementById('ext-inv-url').textContent = c.inventory_filter_url || '—';
        document.getElementById('ext-media-folder').textContent = c.media_library_folder || '—';

        const strip = document.getElementById('ext-thumbs-strip');
        strip.innerHTML = '';
        const selImgs = plan.selected_images || [];
        selImgs.slice(0, 6).forEach(u => {
            const img = document.createElement('img');
            img.src = u;
            img.title = u;
            strip.appendChild(img);
        });
    }
}

// Pull latest READY Build Plan from Vercel Portal (On-Demand — zero background polling!)
async function pullPlanFromVercel() {
    const urlInput = document.getElementById('input-vercel-url');
    const rawUrl = (urlInput.value || '').trim().replace(/\/+$/, '');
    if (!rawUrl) {
        alert('Ingresa la URL de tu portal de Vercel (ej. https://tu-builder.vercel.app).');
        return;
    }
    const baseUrl = rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`;
    urlInput.value = baseUrl;
    try { chrome.storage.local.set({ builderVercelUrl: baseUrl }); } catch (e) {}

    const btn = document.getElementById('btn-pull-vercel');
    const badge = document.getElementById('vercel-sync-badge');
    btn.disabled = true;
    badge.textContent = 'Consultando...';

    try {
        const resp = await fetch(`${baseUrl}/api/plan/ready`, { cache: 'no-store' });
        const data = await resp.json();
        if (!data.success || !data.plan) {
            addLog(data.message || 'No hay ningún plan publicado todavía en Vercel.', 'warn');
            badge.textContent = 'Sin plan listo';
            badge.style.color = '#fbbf24';
            return;
        }
        applyBuildPlan(data.plan);
        const tagSummary = (data.plan.criteria?.tags || []).join(' · ') || 'General';
        addLog(`📥 Plan recibido desde Vercel [${tagSummary}] → ${data.plan.page?.path || ''}`, 'success');
        badge.textContent = 'Plan cargado ✅';
        badge.style.color = '#34d399';
    } catch (err) {
        addLog(`Error conectando con Vercel (${baseUrl}): ${err.message}`, 'error');
        badge.textContent = 'Error de conexión';
        badge.style.color = '#f87171';
    } finally {
        btn.disabled = false;
    }
}

// Auto-parse ticket raw text or JSON
function parseTicketInput() {
    const raw = document.getElementById('input-ticket-raw').value.trim();
    if (!raw) return;

    let title = '';
    let path = '';
    let content = '';

    // Check if JSON
    if (raw.startsWith('{') && raw.endsWith('}')) {
        try {
            const parsed = JSON.parse(raw);
            if (parsed.page && parsed.criteria) {
                applyBuildPlan(parsed);
                addLog(`Build Plan JSON cargado [${(parsed.criteria.tags || []).join(' · ')}].`, 'success');
                return;
            }
            if (parsed.steps && Array.isArray(parsed.steps)) {
                for (const step of parsed.steps) {
                    if (step.type === 'change' && step.value) {
                        const selStr = JSON.stringify(step.selectors || '').toLowerCase();
                        if (selStr.includes('title')) title = step.value;
                        else if (selStr.includes('path')) path = step.value;
                        else if (selStr.includes('contentwrap') || step.value.includes('<p>') || step.value.includes('<h3>')) content = step.value;
                    }
                }
            } else {
                title = parsed.title || parsed.page_title || '';
                path = parsed.path || parsed.url_path || '';
                content = parsed.seo_content || parsed.content || parsed.html_content || '';
            }
        } catch (e) {}
    }

    if (!title) {
        const mTitle = raw.match(/(?:Title|Page Title|H1 Title)[:\s]+([^\n\r]+)/i);
        if (mTitle) title = mTitle[1].trim().replace(/^['"]|['"]$/g, '');
    }

    if (!path) {
        const mPath = raw.match(/(?:Path|URL Path|Slug)[:\s]+(\/[^\s\n"']+)/i);
        if (mPath) path = mPath[1].trim();
        else {
            const mUrl = raw.match(/https?:\/\/[^\s\n"']+(\/[^\s\n"']+\.htm[l]?)/i);
            if (mUrl) path = mUrl[1].trim();
        }
    }

    if (!content) {
        const mContent = raw.match(/(?:SEO Content|Page Content|Body HTML|Content)[:\s]+(?:\n|\r\n)?([\s\S]+)/i);
        if (mContent) content = mContent[1].trim();
        else {
            const mHtml = raw.match(/(<(?:h[1-6]|p|div)[\s\S]+<\/(?:p|div|h[1-6])>)/i);
            if (mHtml) content = mHtml[1].trim();
        }
    }

    if (title) document.getElementById('input-page-title').value = title;
    if (path) document.getElementById('input-page-path').value = path;
    if (content) document.getElementById('input-seo-content').value = content;

    addLog(`Ticket parseado: Title="${title || '(vacío)'}", Path="${path || '(vacío)'}"`, 'success');
}

// Open Cox / Composer Tools by Site ID (just like QA Tool & Dealer Desk)
async function openCoxTool(kind) {
    const pfa = getEffectiveSiteId();
    if (!pfa) {
        alert('Ingresa o detecta primero el Site ID (ej. mojix).');
        return;
    }
    const pathVal = (document.getElementById('input-page-path')?.value || '').trim();
    const cfgName = (document.getElementById('input-inv-config-name')?.value || '').trim().toLowerCase().replace(/^auto-/, '') ||
                    (document.getElementById('select-inv-source')?.value || 'new');
    let targetUrl = '';
    if (kind === 'composer') {
        const deep = pathVal ? `&deeplink=${encodeURIComponent(pathVal.startsWith('/') ? pathVal : '/' + pathVal)}` : '';
        targetUrl = `https://${pfa}.website.dealercenter.coxautoinc.com/cc-website/as/${pfa}/${pfa}-admin/composer/index?lang=en_US${deep}&format=&__ssuMode=true#website`;
    } else if (kind === 'inventory') {
        targetUrl = `https://apps.dealercenter.coxautoinc.com/landing/dealer/${pfa}/dashboard/websiteInventoryConfigs/${encodeURIComponent(cfgName)}`;
    } else if (kind === 'media') {
        targetUrl = `https://apps.dealercenter.coxautoinc.com/promotions/as/${pfa}/${pfa}-admin/medialibrary3/index?lang=en_US`;
    }
    if (targetUrl) {
        await chrome.tabs.create({ url: targetUrl, active: true });
    }
}

// Create/Update Inventory Config in Cox websiteInventoryConfigs (opens tab, clones pattern, sets Sticky filters, saves)
async function runInventoryConfigInCox(returnToTabId = null) {
    const pfa = getEffectiveSiteId();
    if (!pfa) {
        throw new Error('Falta el Site ID (ej. mojix) para abrir websiteInventoryConfigs.');
    }
    const sourceConfig = document.getElementById('select-inv-source')?.value || 'new';
    const configName = (document.getElementById('input-inv-config-name')?.value || '').trim().toLowerCase().replace(/^auto-/, '');
    if (!configName) {
        throw new Error('Ingresa un Config ID para el filtro (ej. new-toyota-hybrids).');
    }
    if (['new', 'used', 'certified'].includes(configName)) {
        addLog(`El Config ID "${configName}" es un inventario base; no se sobreescribirá. Se usará directo "auto-${configName}".`, 'info');
        return { success: true, configName, autoConfigId: `auto-${configName}` };
    }

    const stickyFilters = {
        make: (document.getElementById('input-sticky-make')?.value || '').trim(),
        model: (document.getElementById('input-sticky-model')?.value || '').trim(),
        body_style: (document.getElementById('input-sticky-body')?.value || '').trim(),
        fuel_type: (document.getElementById('input-sticky-fuel')?.value || '').trim(),
        trim: extraInvFilters.trim || '',
        year: extraInvFilters.year || '',
        max_price: extraInvFilters.max_price || ''
    };
    const stepDelayMs = parseInt(document.getElementById('select-step-delay')?.value || '1500', 10);

    const invUrl = `https://apps.dealercenter.coxautoinc.com/landing/dealer/${pfa}/dashboard/websiteInventoryConfigs/${encodeURIComponent(configName)}`;
    addLog(`📦 Abriendo Inventory Configs: ${invUrl}`, 'info');
    setStatus(`Configurando inventario "${configName}"...`, 'busy');

    const invTab = await chrome.tabs.create({ url: invUrl, active: true });

    // Wait for tab navigation to finish loading
    await new Promise((resolve) => {
        const listener = (tid, info) => {
            if (tid === invTab.id && info.status === 'complete') {
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            }
        };
        chrome.tabs.onUpdated.addListener(listener);
        setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
        }, 12000);
    });
    await new Promise(r => setTimeout(r, 1500));

    const payload = {
        pfa,
        configName,
        sourceConfig,
        classificationType: sourceConfig === 'new' ? 'New' : 'Used',
        isCertified: sourceConfig === 'certified',
        stickyFilters,
        stepDelayMs
    };

    await chrome.scripting.executeScript({
        target: { tabId: invTab.id },
        world: 'MAIN',
        func: (cfg) => { window.__coxInventoryBuildConfig = cfg; },
        args: [payload]
    });

    await chrome.scripting.executeScript({
        target: { tabId: invTab.id },
        world: 'MAIN',
        files: ['inventory_config_injector.js']
    });

    // Poll window.__coxInventoryLogs & window.__coxInventoryBuildResult from MAIN world
    let seenLogCount = 0;
    const deadline = Date.now() + 75000;
    let finalRes = null;

    while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 600));
        try {
            const [poll] = await chrome.scripting.executeScript({
                target: { tabId: invTab.id },
                world: 'MAIN',
                func: (fromIdx) => ({
                    newLogs: (window.__coxInventoryLogs || []).slice(fromIdx),
                    result: window.__coxInventoryBuildResult || null
                }),
                args: [seenLogCount]
            });
            if (poll && poll.result) {
                const { newLogs, result } = poll.result;
                if (Array.isArray(newLogs) && newLogs.length) {
                    newLogs.forEach(l => addLog(l.text, l.level || 'info'));
                    seenLogCount += newLogs.length;
                }
                if (result) {
                    finalRes = result;
                    break;
                }
            }
        } catch (e) {}
    }

    if (!finalRes) {
        throw new Error(`Timeout esperando a que termine la configuración de "${configName}" en Cox.`);
    }
    if (!finalRes.success) {
        lastDiagnostics = finalRes.diagnostics || null;
        throw new Error(finalRes.error || `Error al guardar "${configName}" en Cox.`);
    }

    if (returnToTabId) {
        try { await chrome.tabs.update(returnToTabId, { active: true }); } catch (e) {}
        await new Promise(r => setTimeout(r, 700));
    }

    return finalRes;
}

// Standalone Button: Only Assign auto-{configName} inside active Composer page (Step 7)
async function assignInventoryOnlyInComposer() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || !(tab.url || '').includes('composer')) {
        alert('Abre primero la pestaña de Composer donde ya esté la página con la sección de inventario.');
        return;
    }
    const rawCfg = (document.getElementById('input-inv-config-name')?.value || '').trim().toLowerCase().replace(/^auto-/, '') ||
                   (document.getElementById('select-inv-source')?.value || 'new');
    const autoConfigId = `auto-${rawCfg}`;
    const stepDelayMs = parseInt(document.getElementById('select-step-delay')?.value || '1500', 10);

    resetStepper();
    startTimer();
    setStatus(`Vinculando ${autoConfigId}...`, 'busy');
    addLog(`🔗 Ejecutando Paso 9 en solitario: asignar "${autoConfigId}" en Composer...`, 'info');

    await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (cfg) => { window.__composerBuildConfig = cfg; },
        args: [{
            mode: 'assign_inventory_only',
            autoConfigId,
            assignInventoryInComposer: true,
            stepDelayMs
        }]
    });

    await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['composer_injector.js']
    });
}

// Build Page in Composer (+ optional Cox Inventory Creation & Step 7 Binding)
async function buildPage() {
    const title = document.getElementById('input-page-title').value.trim();
    const path = document.getElementById('input-page-path').value.trim();
    const seoContent = document.getElementById('input-seo-content').value.trim();
    const addHtmlSitemap = document.getElementById('cb-html-sitemap').checked;
    const addXmlSitemap = document.getElementById('cb-xml-sitemap').checked;
    const stepDelayMs = parseInt(document.getElementById('select-step-delay')?.value || '1500', 10);
    const layoutKey = document.getElementById('select-layout')?.value || 'srp_standard_with_images';
    const enableFaqs = Boolean(document.getElementById('cb-enable-faqs')?.checked);
    let finalSections = [];
    let finalSeoBlocks = [];
    let finalFaqs = { enabled: false, header: '', items: [] };
    const layoutName = LAYOUT_PRESETS[layoutKey]?.name || 'SRP Standard w/ Images';

    const planHadFaqs = Boolean(activeFaqs && activeFaqs.enabled);
    const canReuseVercelBlocks = (
        activeCustomLayout &&
        activeCustomLayout.id === layoutKey &&
        activePlanSeoRaw === seoContent &&
        enableFaqs === planHadFaqs &&
        ((Array.isArray(activeSeoBlocks) && activeSeoBlocks.length > 0) || planHadFaqs)
    );

    if (canReuseVercelBlocks) {
        finalSections = [...(activeCustomLayout.sections || [])];
        finalSeoBlocks = activeSeoBlocks || [];
        finalFaqs = planHadFaqs ? activeFaqs : { enabled: false, header: '', items: [] };
    } else {
        const computed = buildLocalDynamicSeoPlan(seoContent, layoutKey, enableFaqs);
        finalSections = [...computed.sections];
        finalSeoBlocks = computed.seoBlocks;
        finalFaqs = computed.faqs;
    }

    // Optional Breadcrumbs (Raw HTML Content right BEFORE Inventory Search Results)
    // If checkbox is active and textarea is empty, auto-generate Schema.org HTML right here!
    const addBreadcrumbs = Boolean(document.getElementById('cb-add-breadcrumbs')?.checked);
    const bcLevels = Number(document.getElementById('select-bc-levels')?.value || 2);
    const bcTxtEl = document.getElementById('input-breadcrumb-html');
    let breadcrumbHtml = '';
    if (addBreadcrumbs) {
        const manualHtml = (bcTxtEl?.value || '').trim();
        breadcrumbHtml = manualHtml || generateLocalBreadcrumbHtml(bcLevels);
        if (!manualHtml && bcTxtEl) {
            bcTxtEl.value = breadcrumbHtml;
            bcTxtEl.dataset.autoGenerated = '1';
        }
        if (!finalSections.some(s => /^Raw HTML Content$/i.test(s))) {
            const invIdx = finalSections.findIndex(s => /inventory/i.test(s));
            if (invIdx >= 0) finalSections.splice(invIdx, 0, 'Raw HTML Content');
            else finalSections.unshift('Raw HTML Content');
        }
        addLog(`🍞 Breadcrumbs activos (${bcLevels} niveles) → se insertará "Raw HTML Content" antes de Inventory.`, 'info');
    } else {
        // Ensure Raw HTML Content is NOT inserted if user unchecked Breadcrumbs!
        finalSections = finalSections.filter(s => !/^Raw HTML Content$/i.test(s));
    }

    const autoCreateInv = document.getElementById('cb-auto-create-inv')?.checked;
    const autoAssignInv = document.getElementById('cb-auto-assign-inv')?.checked;
    const rawCfgName = (document.getElementById('input-inv-config-name')?.value || '').trim().toLowerCase().replace(/^auto-/, '') ||
                       (document.getElementById('select-inv-source')?.value || 'new');
    const autoConfigId = `auto-${rawCfgName}`;
    const hasInventorySection = finalSections.some(s => /inventory/i.test(s));

    if (!title) {
        alert('Ingresa un Page Title.');
        return;
    }
    if (!path) {
        alert('Ingresa un Page Path (ej. /mi-pagina.htm).');
        return;
    }

    const [composerTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!composerTab || !composerTab.id) {
        alert('No se encontró una pestaña activa.');
        return;
    }

    currentTabId = composerTab.id;
    currentTabUrl = composerTab.url || '';

    if (!currentTabUrl.includes('composer')) {
        const confirmNav = confirm('La pestaña activa no parece ser Composer. ¿Deseas continuar igual?');
        if (!confirmNav) return;
    }

    const buildBtn = document.getElementById('btn-build-page');
    buildBtn.disabled = true;
    resetStepper();
    startTimer();

    try {
        // Phase A: Create/Update Cox Inventory Config FIRST if enabled & page has Inventory section
        if (autoCreateInv && hasInventorySection && !['new', 'used', 'certified'].includes(rawCfgName)) {
            addLog(`⚙️ Fase previa: Creando/Actualizando filtro "${rawCfgName}" en Cox...`, 'info');
            await runInventoryConfigInCox(composerTab.id);
        }

        // Phase B: Build Page + Layout + Optional Breadcrumbs + Multi-Block SEO HTML + Images + Step 8 Inventory in Composer
        const buildConfig = {
            mode: 'full',
            caseId: activeCaseId || '',
            runStartTime: runStartTime || Date.now(),
            title,
            path: path.startsWith('/') ? path : '/' + path,
            seoContent,
            seoBlocks: finalSeoBlocks,
            faqs: finalFaqs,
            breadcrumbHtml,
            addHtmlSitemap,
            addXmlSitemap,
            stepDelayMs,
            layoutName,
            layoutSections: finalSections,
            autoConfigId: (autoAssignInv && hasInventorySection) ? autoConfigId : '',
            assignInventoryInComposer: Boolean(autoAssignInv && hasInventorySection)
        };

        setStatus('Construyendo página en Composer...', 'busy');
        addLog(`🚀 Iniciando construcción en Composer (${buildConfig.path})...`, 'info');

        await chrome.scripting.executeScript({
            target: { tabId: composerTab.id },
            func: (cfg) => { window.__composerBuildConfig = cfg; },
            args: [buildConfig]
        });

        await chrome.scripting.executeScript({
            target: { tabId: composerTab.id },
            files: ['composer_injector.js']
        });

    } catch (err) {
        stopTimer();
        addLog(`❌ Error: ${err.message}`, 'error');
        showErrorBanner(null, err.message, lastDiagnostics || { error: err.message, tabUrl: currentTabUrl });
        setStatus('Error en proceso', 'error');
        buildBtn.disabled = false;
    }
}

// Listen for messages from injected script
chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'BUILDER_LOG') {
        addLog(msg.text, msg.level || 'info');
    } else if (msg.type === 'BUILDER_STEP') {
        updateStepUI(msg.step, msg.status, msg.detail);
        if (msg.status === 'running') {
            setStatus(`Paso ${msg.step}/${TOTAL_STEPS}: ${msg.shortLabel || 'Ejecutando...'}`, 'busy');
        }
    } else if (msg.type === 'BUILDER_COMPLETE') {
        const elapsedFmt = stopTimer();
        const buildBtn = document.getElementById('btn-build-page');
        buildBtn.disabled = false;
        if (msg.success) {
            showSuccessBanner(elapsedFmt);
            setStatus(`¡Caso creado con éxito! (${elapsedFmt.mmss})`, 'active');
        } else {
            if (msg.step) {
                updateStepUI(msg.step, 'error', msg.error || 'Error en este paso');
            }
            showErrorBanner(msg.step, msg.error, msg.diagnostics);
            setStatus(`Trabado en Paso ${msg.step || '?'}` , 'error');
        }
    }
});

// Event Listeners
document.getElementById('btn-open-composer').addEventListener('click', () => openCoxTool('composer'));
document.getElementById('btn-open-inv-mgr').addEventListener('click', () => openCoxTool('inventory'));
document.getElementById('btn-open-media').addEventListener('click', () => openCoxTool('media'));
document.getElementById('input-inv-config-name').addEventListener('input', syncAutoIdPreview);
document.getElementById('select-inv-source').addEventListener('change', syncAutoIdPreview);
const cbBreadcrumbsEl = document.getElementById('cb-add-breadcrumbs');
const selBcLevelsEl = document.getElementById('select-bc-levels');
const txtBcHtmlEl = document.getElementById('input-breadcrumb-html');

if (txtBcHtmlEl) {
    txtBcHtmlEl.addEventListener('input', () => {
        // Mark as user-edited if they typed custom HTML, or back to auto if cleared
        txtBcHtmlEl.dataset.autoGenerated = txtBcHtmlEl.value.trim() ? '0' : '1';
    });
}
if (cbBreadcrumbsEl) {
    cbBreadcrumbsEl.addEventListener('change', () => {
        const wrap = document.getElementById('breadcrumb-html-wrap');
        if (wrap) wrap.style.display = cbBreadcrumbsEl.checked ? 'block' : 'none';
        if (cbBreadcrumbsEl.checked && txtBcHtmlEl && (!txtBcHtmlEl.value.trim() || txtBcHtmlEl.dataset.autoGenerated === '1')) {
            const lvls = Number(selBcLevelsEl?.value || 2);
            txtBcHtmlEl.value = generateLocalBreadcrumbHtml(lvls);
            txtBcHtmlEl.dataset.autoGenerated = '1';
        }
    });
}
if (selBcLevelsEl) {
    selBcLevelsEl.addEventListener('change', () => {
        if (cbBreadcrumbsEl?.checked && txtBcHtmlEl && (!txtBcHtmlEl.value.trim() || txtBcHtmlEl.dataset.autoGenerated === '1')) {
            txtBcHtmlEl.value = generateLocalBreadcrumbHtml(Number(selBcLevelsEl.value || 2));
            txtBcHtmlEl.dataset.autoGenerated = '1';
        }
    });
}

document.getElementById('btn-only-create-inv').addEventListener('click', async () => {
    const btn = document.getElementById('btn-only-create-inv');
    btn.disabled = true;
    startTimer();
    try {
        const res = await runInventoryConfigInCox(null);
        setStatus(`Filtro "${res.configName}" guardado ✅`, 'active');
    } catch (err) {
        addLog(`❌ ${err.message}`, 'error');
        showErrorBanner(null, err.message, lastDiagnostics);
        setStatus('Error en Inventario Cox', 'error');
    } finally {
        stopTimer();
        btn.disabled = false;
    }
});

document.getElementById('btn-only-assign-inv').addEventListener('click', assignInventoryOnlyInComposer);

document.getElementById('btn-pull-vercel').addEventListener('click', pullPlanFromVercel);
document.getElementById('btn-load-sample').addEventListener('click', loadSampleData);
document.getElementById('btn-parse-ticket').addEventListener('click', parseTicketInput);
document.getElementById('input-ticket-raw').addEventListener('input', () => {
    const val = document.getElementById('input-ticket-raw').value.trim();
    if (val.startsWith('{') && val.endsWith('}')) {
        parseTicketInput();
    }
});
document.getElementById('btn-build-page').addEventListener('click', buildPage);

document.getElementById('btn-clear-logs').addEventListener('click', () => {
    runLogs = [];
    document.getElementById('console-logs').innerHTML = '';
    addLog('Consola limpiada.', 'info');
});

document.getElementById('btn-copy-logs').addEventListener('click', async () => {
    const report = buildDebugReport();
    await navigator.clipboard.writeText(report);
    addLog('Reporte ligero copiado al portapapeles.', 'success');
});

const dlLogsBtn = document.getElementById('btn-download-logs');
if (dlLogsBtn) dlLogsBtn.addEventListener('click', downloadDebugJson);

const dlDebugBtn = document.getElementById('btn-download-debug');
if (dlDebugBtn) dlDebugBtn.addEventListener('click', downloadDebugJson);

document.getElementById('btn-copy-debug').addEventListener('click', async () => {
    const report = buildDebugReport();
    await navigator.clipboard.writeText(report);
    const btn = document.getElementById('btn-copy-debug');
    const orig = btn.textContent;
    btn.textContent = '✅ ¡Copiado! Pégalo en el chat';
    setTimeout(() => { btn.textContent = orig; }, 2500);
});

const copySumBtn = document.getElementById('btn-copy-summary');
if (copySumBtn) {
    copySumBtn.addEventListener('click', async () => {
        if (!lastSuccessSummary) return;
        await navigator.clipboard.writeText(lastSuccessSummary);
        const orig = copySumBtn.textContent;
        copySumBtn.textContent = '✅ ¡Resumen copiado!';
        setTimeout(() => { copySumBtn.textContent = orig; }, 2200);
    });
}

// Init
try {
    const ver = chrome.runtime.getManifest().version;
    const verEl = document.getElementById('ext-version-badge');
    if (verEl && ver) verEl.textContent = `v${ver}`;
    chrome.storage.local.get(['builderVercelUrl'], (res) => {
        if (res && res.builderVercelUrl) {
            const inp = document.getElementById('input-vercel-url');
            if (inp) inp.value = res.builderVercelUrl;
        }
    });
} catch (e) {}
updateActiveTab();
chrome.tabs.onActivated.addListener(updateActiveTab);
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'complete') updateActiveTab();
});
