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
let activeSelectedImages = [];
let activeFaqs = null;
let activePlanSeoRaw = '';
let activeCaseId = '';
let lastSuccessSummary = '';
let extraInvFilters = { trim: '', year: '', max_price: '', defaultSortBy: '', featured: undefined, isCertified: undefined, excludeCertified: undefined, carFaxOneOwnerOnly: undefined };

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
        visibleButtons: (diag.visibleButtons || []).slice(0, 15),
        extDdDebug: diag.extDdDebug || undefined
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
    if (Array.isArray(plan.selected_images) && plan.selected_images.length > 0) {
        activeSelectedImages = plan.selected_images
            .map(u => (typeof u === 'string' ? u.trim() : (u && (u.url || u.src || u.imageUrl) || '').trim()))
            .filter(Boolean);
    } else {
        activeSelectedImages = [];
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

// Create/Update Inventory Config in Cox websiteInventoryConfigs
// API Mode (default v3.1): 100% HTTP fetch (getConfigs -> getConfig -> updateConfig), zero clicks, zero Import errors!
// UI Mode (fallback): opens tab, clones pattern, sets Sticky filters, saves via DOM.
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
        max_price: (document.getElementById('input-max-price')?.value || extraInvFilters.max_price || '').trim()
    };
    const classification = 4; // Always Primary
    const yearFloorRaw = (document.getElementById('input-year-floor')?.value || '').trim();
    const yearCapRaw = (document.getElementById('input-year-cap')?.value || '').trim();
    const maxPriceRaw = (document.getElementById('input-max-price')?.value || '').trim();
    const maxMileageRaw = (document.getElementById('input-max-mileage')?.value || '').trim();
    const buildMode = document.getElementById('select-build-mode')?.value || 'api';
    const stepDelayMs = parseInt(document.getElementById('select-step-delay')?.value || '1500', 10);

    if (buildMode === 'api') {
        setStatus(`Guardando filtro "${configName}" vía API...`, 'busy');
        addLog(`⚡ [InvAPI v3.1] Creando/Actualizando "${configName}" en "${pfa}" sin clics ni Import modal...`, 'info');

        // Reuse an already-open apps.dealercenter.coxautoinc.com tab to avoid clutter
        let apiTab = null;
        let openedTempTab = false;
        const existingTabs = await chrome.tabs.query({ url: 'https://apps.dealercenter.coxautoinc.com/*' });
        if (existingTabs && existingTabs.length > 0) {
            apiTab = existingTabs[0];
        } else {
            const invUrl = `https://apps.dealercenter.coxautoinc.com/landing/dealer/${pfa}/dashboard/websiteInventoryConfigs/${encodeURIComponent(configName)}`;
            addLog(`🌐 No había pestaña de apps.dealercenter.coxautoinc.com abierta; abriendo sesión Cox...`, 'info');
            apiTab = await chrome.tabs.create({ url: invUrl, active: false });
            openedTempTab = true;
            await new Promise((resolve) => {
                const listener = (tid, info) => {
                    if (tid === apiTab.id && info.status === 'complete') {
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
            await new Promise(r => setTimeout(r, 800));
        }

        const apiConfig = {
            siteId: pfa,
            pfa,
            configName,
            sourceConfig,
            classification,
            classificationType: sourceConfig === 'new' ? 2 : 1,
            isCertified: typeof extraInvFilters.isCertified === 'boolean' ? extraInvFilters.isCertified : (sourceConfig === 'certified'),
            excludeCertified: extraInvFilters.excludeCertified,
            featured: extraInvFilters.featured,
            carFaxOneOwnerOnly: extraInvFilters.carFaxOneOwnerOnly,
            defaultSortBy: extraInvFilters.defaultSortBy || undefined,
            stickyFilters,
            yearFloor: yearFloorRaw !== '' ? yearFloorRaw : undefined,
            yearCap: yearCapRaw !== '' ? yearCapRaw : undefined,
            priceCap: maxPriceRaw !== '' ? maxPriceRaw : undefined,
            mileageCap: maxMileageRaw !== '' ? maxMileageRaw : undefined
        };

        await chrome.scripting.executeScript({
            target: { tabId: apiTab.id },
            world: 'MAIN',
            files: ['inventory_api_builder.js']
        });

        const [execRes] = await chrome.scripting.executeScript({
            target: { tabId: apiTab.id },
            world: 'MAIN',
            func: async (cfg) => {
                if (typeof window.__DDC_INVENTORY_API_BUILDER__ !== 'function') {
                    return { ok: false, error: 'No se cargó inventory_api_builder.js en MAIN world.' };
                }
                const logs = [];
                const emit = (evt) => {
                    logs.push(evt);
                };
                const res = await window.__DDC_INVENTORY_API_BUILDER__(cfg, emit);
                return { ...res, logs };
            },
            args: [apiConfig]
        });

        const finalApiRes = (execRes && execRes.result) || { ok: false, error: 'Sin respuesta de Inventory API Builder.' };
        if (Array.isArray(finalApiRes.logs)) {
            finalApiRes.logs.forEach(l => {
                if (l && l.text) addLog(l.text, l.level || 'info');
            });
        }
        lastDiagnostics = {
            ...(lastDiagnostics || {}),
            invMode: 'api',
            invAction: finalApiRes.action || '',
            invTrace: finalApiRes.trace || [],
            invDurationMs: finalApiRes.durationMs || 0
        };

        if (openedTempTab && finalApiRes.ok) {
            try { await chrome.tabs.remove(apiTab.id); } catch (e) {}
        }

        if (!finalApiRes.ok) {
            throw new Error(finalApiRes.error || `Error API al guardar "${configName}" en Cox.`);
        }

        if (returnToTabId) {
            try { await chrome.tabs.update(returnToTabId, { active: true }); } catch (e) {}
        }
        return finalApiRes;
    }

    // ---- Classic UI Fallback ----
    const invUrl = `https://apps.dealercenter.coxautoinc.com/landing/dealer/${pfa}/dashboard/websiteInventoryConfigs/${encodeURIComponent(configName)}`;
    addLog(`📦 Abriendo Inventory Configs (UI Clásica): ${invUrl}`, 'info');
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

// Helper: Execute API-First 100% HTTP build inside logged-in Composer tab (MAIN world)
async function executeComposerApiInTab(tabId, buildConfig) {
    await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
            if (window.__ddcApiRelayInstalled) return;
            window.__ddcApiRelayInstalled = true;
            window.addEventListener('message', (event) => {
                if (event.source !== window || !event.data || !event.data.__ddcApiEvt) return;
                try { chrome.runtime.sendMessage(event.data.__ddcApiEvt); } catch (e) {}
            });
        }
    });

    await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: ['composer_api_builder.js']
    });

    const [execRes] = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: async (cfg) => {
            if (typeof window.__DDC_COMPOSER_API_BUILDER__ !== 'function') {
                return { ok: false, error: 'No se cargó composer_api_builder.js en MAIN world.' };
            }
            const emit = (evt) => {
                try { window.postMessage({ __ddcApiEvt: evt }, '*'); } catch (e) {}
            };
            return await window.__DDC_COMPOSER_API_BUILDER__(cfg, emit);
        },
        args: [buildConfig]
    });

    return (execRes && execRes.result) || { ok: false, error: 'Sin respuesta del motor API.' };
}

// Standalone Button: Only Assign auto-{configName} inside active Composer page (Step 9)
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
    const buildMode = document.getElementById('select-build-mode')?.value || 'api';

    currentTabId = tab.id;
    currentTabUrl = tab.url || '';

    resetStepper();
    startTimer();
    setStatus(`Vinculando ${autoConfigId}...`, 'busy');
    addLog(`🔗 Ejecutando Paso 9 en solitario (${buildMode.toUpperCase()}): asignar "${autoConfigId}"...`, 'info');

    if (buildMode === 'api') {
        const res = await executeComposerApiInTab(tab.id, {
            mode: 'assign_inventory_only',
            autoConfigId,
            assignInventoryInComposer: true,
            stepDelayMs
        });
        const elapsedFmt = stopTimer();
        if (res.ok) {
            setStatus(`Filtro "${autoConfigId}" vinculado (${elapsedFmt.mmss})`, 'active');
            showSuccessBanner(elapsedFmt);
        } else {
            lastDiagnostics = { ...(lastDiagnostics || {}), apiTrace: res.trace, error: res.error };
            showErrorBanner(9, res.error, lastDiagnostics);
            setStatus('Error vinculando inventario', 'error');
        }
        return;
    }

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
            selectedImages: activeSelectedImages,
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

        const buildMode = document.getElementById('select-build-mode')?.value || 'api';

        if (buildMode === 'api') {
            setStatus('Construyendo vía API HTTP (100% requests)...', 'busy');
            addLog(`⚡ [API Mode v3.0] Construyendo ${buildConfig.path} sin clics ni Selenium...`, 'info');

            const apiRes = await executeComposerApiInTab(composerTab.id, buildConfig);
            lastDiagnostics = {
                ...(lastDiagnostics || {}),
                buildMode: 'api',
                apiTrace: apiRes.trace || [],
                pageAlias: apiRes.pageAlias || '',
                requestsCount: apiRes.requestsCount || 0
            };

            const elapsedFmt = stopTimer();
            buildBtn.disabled = false;

            if (apiRes.ok) {
                showSuccessBanner(elapsedFmt);
                setStatus(`¡Página creada por API en ${elapsedFmt.mmss}!`, 'active');
                if (apiRes.composerDeepUrl) {
                    addLog(`🔗 Abriendo página recién creada en Composer...`, 'info');
                    try { await chrome.tabs.update(composerTab.id, { url: apiRes.composerDeepUrl }); } catch (e) {}
                }
            } else {
                addLog(`❌ [API Mode] Error: ${apiRes.error}`, 'error');
                showErrorBanner(null, apiRes.error, lastDiagnostics);
                setStatus('Error en API Mode', 'error');
            }
            return;
        }

        setStatus('Construyendo página en Composer (UI Clásica)...', 'busy');
        addLog(`🚀 Iniciando construcción en Composer UI (${buildConfig.path})...`, 'info');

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

// MAIN-world ExtJS 3 DragDropMgr helper: drops "Accordion Content" from "All Widgets" into the "Empty" dashed container
async function extMainWorldDropAccordion(faqPosition) {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const debug = { faqPosition, attempts: [] };

    const getAllWindows = () => {
        const wins = [window];
        const scan = (w, depth = 0) => {
            if (depth > 3) return;
            for (let i = 0; i < w.frames.length; i++) {
                try {
                    const fw = w.frames[i];
                    if (fw && fw.document && !wins.includes(fw)) {
                        wins.push(fw);
                        scan(fw, depth + 1);
                    }
                } catch (e) {}
            }
        };
        scan(window);
        return wins;
    };

    const isVis = (el) => {
        if (!el || !el.isConnected) return false;
        if (el.closest && el.closest('.x-hide-offsets, .x-hide-display, .x-hide-visibility, .x-panel-collapsed')) return false;
        const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
        const st = win.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || r.left < -2000 || r.top < -8000) return false;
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
    };

    const toTopRect = (el) => {
        const r = el.getBoundingClientRect();
        let ox = 0;
        let oy = 0;
        let cw = (el.ownerDocument && el.ownerDocument.defaultView) || window;
        while (cw && cw !== window && cw.frameElement) {
            const fr = cw.frameElement.getBoundingClientRect();
            ox += fr.left;
            oy += fr.top;
            cw = cw.parent;
        }
        return {
            left: r.left + ox,
            top: r.top + oy,
            right: r.right + ox,
            bottom: r.bottom + oy,
            width: r.width,
            height: r.height,
            centerX: r.left + ox + r.width / 2,
            centerY: r.top + oy + r.height / 2,
            localX: r.left + r.width / 2,
            localY: r.top + r.height / 2
        };
    };

    const isBadArea = (el) => {
        if (!el) return true;
        // Only reject true header/footer/modal/toolbar/inventory containers (NEVER match body classes like "sticky-header" or "footer-push"!)
        if (el.closest('header, footer, .ddc-header, .ddc-footer, #hd, #ft, .page-hd, .page-ft, .site-header, .site-footer, #cmsc-page-editor-ct, #ddc-builder-hud, .x-window, .x-menu, .x-toolbar, [data-widget-name^="ws-inv"], .ws-inv-listing')) {
            return true;
        }
        return false;
    };

    const countExistingWidgetsInContainer = (el) => {
        if (!el) return 0;
        const visDdcWidgets = Array.from(el.querySelectorAll('.ddc-content, [data-widget-name]')).filter(isVis).length;
        if (visDdcWidgets > 0) return visDdcWidgets;
        // CRITICAL: NEVER fall back from "" (empty innerText) to textContent! textContent reads hidden <script> tags full of "(a1)"!
        const txt = (typeof el.innerText === 'string' ? el.innerText : '').replace(/\s+/g, ' ').trim();
        if (!txt) return 0;
        const matches = (txt.match(/[A-Za-z]\s*\(\s*[a-z0-9_-]+\d+\s*\)/gi) || [])
            .filter(m => !/empty-one/i.test(m));
        return matches.length;
    };

    const findPaletteTile = () => {
        const nodes = Array.from(document.querySelectorAll('div, span, li, a, dd, td, p')).filter(el => {
            if (!isVis(el)) return false;
            if (el.closest('#cmsc-page-editor-ct, #ddc-builder-hud, .x-window')) return false;
            const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
            if (!/^Accordion Content$/i.test(t)) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 20 && r.width <= 380 && r.height >= 10 && r.height <= 160;
        });
        if (!nodes.length) return null;
        nodes.sort((a, b) => (a.children.length - b.children.length) || (a.getBoundingClientRect().width - b.getBoundingClientRect().width));
        const leaf = nodes[0];
        const extDdEl = leaf.closest('[id^="extdd-"]') || leaf;
        return { leaf, extDdEl };
    };

    const reopenSearchIfNeeded = async () => {
        let tile = findPaletteTile();
        if (tile) return tile;
        const searchInp = Array.from(document.querySelectorAll('input.x-form-text, input[type="text"]')).find(inp => {
            if (!isVis(inp) || inp.disabled || inp.readOnly) return false;
            return (inp.value || '').trim().toLowerCase() === 'accordion';
        });
        if (searchInp) {
            searchInp.focus();
            searchInp.click();
            searchInp.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'n', keyCode: 78, which: 78 }));
            searchInp.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'n', keyCode: 78, which: 78 }));
            searchInp.dispatchEvent(new Event('input', { bubbles: true }));
            const trig = searchInp.parentElement && searchInp.parentElement.querySelector('.x-form-trigger, .x-form-search-trigger');
            if (trig && isVis(trig) && !(trig.className || '').includes('clear')) trig.click();
            await sleep(600);
        }
        return findPaletteTile();
    };

    const topExt = window.Ext;
    const topDDM = topExt && topExt.dd && topExt.dd.DragDropMgr;
    debug.hasTopExt = Boolean(topExt);
    debug.hasTopDDM = Boolean(topDDM);

    let tile = await reopenSearchIfNeeded();
    if (!tile) {
        return { ok: false, error: 'No se encontró "Accordion Content" visible en la paleta All Widgets.', debug };
    }

    // Identify DragSource & UNION of all ddGroups across ancestor extdd-* nodes
    let sourceDD = null;
    const groupSet = new Set();
    if (topDDM) {
        let curr = tile.leaf;
        for (let d = 0; d < 8 && curr && curr !== document.body; d++) {
            if (curr.id && typeof topDDM.getDDById === 'function') {
                const dd = topDDM.getDDById(curr.id);
                if (dd) {
                    if (!sourceDD) sourceDD = dd;
                    Object.keys(dd.groups || {}).forEach(g => { if (dd.groups[g]) groupSet.add(g); });
                }
            }
            curr = curr.parentElement;
        }
    }
    const sourceGroups = Array.from(groupSet);
    debug.sourceId = sourceDD ? sourceDD.id : (tile.extDdEl.id || null);
    debug.sourceGroups = sourceGroups;

    const findByIdAcrossWins = (allWins, id) => {
        if (!id) return null;
        for (const fw of allWins) {
            try {
                const found = fw.document.getElementById(id);
                if (found) return found;
            } catch (e) {}
        }
        return null;
    };

    const resolveVisibleContainerBox = (node) => {
        if (!node || !node.isConnected) return null;
        // Prefer an inner dashed drop box if node is an outer .page-section wrapper
        const innerDashed = Array.from(node.querySelectorAll('div')).find(ch => {
            const cr = ch.getBoundingClientRect();
            if (cr.width < 120 || cr.height < 20) return false;
            const cst = (ch.ownerDocument.defaultView || window).getComputedStyle(ch);
            return /dashed/i.test(`${cst.borderStyle} ${cst.borderTopStyle} ${cst.borderLeftStyle}`);
        });
        if (innerDashed) return innerDashed;

        const r = node.getBoundingClientRect();
        if (r.width >= 80 && r.height >= 16) return node;
        let p = node.parentElement;
        for (let d = 0; d < 4 && p && p !== node.ownerDocument.body; d++) {
            const pr = p.getBoundingClientRect();
            if (pr.width >= 80 && pr.height >= 20) return p;
            p = p.parentElement;
        }
        return r.width >= 60 ? node : null;
    };

    // Poll up to 10s for DropTarget containers to finish registering in Ext.dd.DragDropMgr / DOM
    const collectDropCandidates = () => {
        const list = [];
        const seenEls = new Set();
        const allWins = getAllWindows();
        const ddmGroupsInfo = {};

        // Pass 1: Registered Ext.dd.DragDropMgr DropTargets (resolving dt.id across ALL child iframe documents!)
        for (const w of allWins) {
            const ddm = w.Ext && w.Ext.dd && w.Ext.dd.DragDropMgr;
            if (!ddm || !ddm.ids) continue;
            const groupNames = Object.keys(ddm.ids);
            for (const gName of groupNames) {
                const groupMap = ddm.ids[gName] || {};
                const keys = Object.keys(groupMap);
                ddmGroupsInfo[`${w === window ? 'top' : 'frame'}:${gName}`] = keys.length;

                for (const ddId of keys) {
                    const dt = groupMap[ddId];
                    if (!dt || dt === sourceDD || dt.isTarget === false) continue;
                    let el = null;
                    try {
                        el = (typeof dt.getEl === 'function' ? dt.getEl() : null) || (dt.el && dt.el.dom) || findByIdAcrossWins(allWins, dt.id);
                    } catch (e) {
                        el = findByIdAcrossWins(allWins, dt.id);
                    }
                    if (!el || !el.isConnected || seenEls.has(el)) continue;
                    if (el === tile.extDdEl || el.contains(tile.leaf) || tile.extDdEl.contains(el)) continue;
                    if (isBadArea(el)) continue;
                    const r = el.getBoundingClientRect();
                    if (r.width < 80) continue;

                    const wCount = countExistingWidgetsInContainer(el);
                    // Skip whole-page DropZone wrappers that contain multiple sections/widgets (Pass 2 picks the exact inner empty dashed box!)
                    if (wCount > 0) continue;
                    seenEls.add(el);

                    const sharesGroup = sourceGroups.length === 0 || gName === 'sitebuilder-widgets' || Boolean(dt.groups && sourceGroups.some(sg => dt.groups[sg]));
                    let emptyAnc = false;
                    let invOrTitleAnc = false;
                    let p = el;
                    for (let k = 0; k < 5 && p && p !== el.ownerDocument.body; k++) {
                        const sig = `${p.id || ''} ${(p.className || '').toString()} ${p.getAttribute ? (p.getAttribute('data-container-name') || p.getAttribute('data-name') || '') : ''}`.toLowerCase();
                        if (sig.includes('empty-one') || /\bempty\b/.test(sig)) emptyAnc = true;
                        if (/page-title|inventory-search|alert-banner/.test(sig)) invOrTitleAnc = true;
                        p = p.parentElement;
                    }
                    if (invOrTitleAnc && !emptyAnc) continue;

                    const st = (el.ownerDocument.defaultView || window).getComputedStyle(el);
                    const isDashed = /dashed/i.test(`${st.borderStyle} ${st.borderTopStyle} ${st.borderLeftStyle}`);
                    let score = 1000; // wCount === 0
                    if (sharesGroup) score += 700;
                    if (emptyAnc) score += 1500;
                    if (isDashed) score += 300;
                    if (r.height >= 20) score += 100;

                    list.push({
                        ddId: dt.id,
                        group: gName,
                        sharesGroup,
                        dt,
                        ddm,
                        win: w,
                        el,
                        emptyAnc,
                        wCount: 0,
                        isDashed,
                        score,
                        topY: toTopRect(el).top
                    });
                }
            }
        }

        // Pass 2: ALWAYS also scan DOM across all frames for explicit "empty-one" sections AND empty dashed wireframe boxes!
        // (Handles Case B where SiteBuilder registers a single canvas-wide DropZone on iframe <body> for "sitebuilder-widgets"!)
        for (const w of allWins) {
            const doc = w.document;
            if (!doc || !doc.body) continue;

            // 2A: Explicit empty-one markers
            const emptyMarkers = Array.from(doc.querySelectorAll(
                '.empty-one-1, [class*="empty-one" i], [id*="empty-one" i], [data-container-name*="empty" i], [data-name*="empty" i]'
            ));
            for (const rawNode of emptyMarkers) {
                const el = resolveVisibleContainerBox(rawNode);
                if (!el || seenEls.has(el) || isBadArea(el)) continue;
                if (el === tile.extDdEl || el.contains(tile.leaf)) continue;
                if (countExistingWidgetsInContainer(el) > 0) continue;
                seenEls.add(el);
                const st = (doc.defaultView || window).getComputedStyle(el);
                const isDashed = /dashed/i.test(`${st.borderStyle} ${st.borderTopStyle} ${st.borderLeftStyle}`);
                list.push({
                    ddId: el.id || rawNode.id || null,
                    group: 'dom_empty_one',
                    sharesGroup: true,
                    dt: null,
                    ddm: topDDM,
                    win: w,
                    el,
                    emptyAnc: true,
                    wCount: 0,
                    isDashed,
                    score: 2600 + (isDashed ? 300 : 0),
                    topY: toTopRect(el).top
                });
            }

            // 2B: Leaf dashed-border wireframe containers with 0 widgets (exact visual match to the empty dashed box above "Content ( content9 )"!)
            const bodyTxt = doc.body.innerText || '';
            const isWireframeDoc = /\bContent\s*\(\s*content\d+\s*\)/i.test(bodyTxt) || doc !== document;
            if (isWireframeDoc) {
                const contentBoxesY = Array.from(doc.querySelectorAll('div')).filter(d => {
                    const dt = (typeof d.innerText === 'string' ? d.innerText : '').trim();
                    return /^Content\s*\(\s*content\d+\s*\)$/i.test(dt);
                }).map(d => toTopRect(d).top).sort((a, b) => a - b);

                const allDivs = Array.from(doc.querySelectorAll('div, section'));
                for (const div of allDivs) {
                    if (seenEls.has(div) || isBadArea(div)) continue;
                    const r = div.getBoundingClientRect();
                    if (r.width < 180 || r.height < 28 || r.height > 900) continue;
                    const st = (doc.defaultView || window).getComputedStyle(div);
                    const isDashed = /dashed/i.test(`${st.borderStyle} ${st.borderTopStyle} ${st.borderLeftStyle}`);
                    if (!isDashed && !div.classList.contains('ddc-container')) continue;
                    // Must be a leaf container (not wrapping another dashed container) and have 0 existing widgets
                    const wrapsAnotherDashed = Array.from(div.querySelectorAll('div')).some(ch => {
                        const cr = ch.getBoundingClientRect();
                        if (cr.width < 180 || cr.height < 28) return false;
                        const cst = (doc.defaultView || window).getComputedStyle(ch);
                        return /dashed/i.test(`${cst.borderStyle} ${cst.borderTopStyle} ${cst.borderLeftStyle}`);
                    });
                    if (wrapsAnotherDashed) continue;
                    if (countExistingWidgetsInContainer(div) > 0) continue;

                    const sig = `${div.id || ''} ${(div.className || '').toString()}`.toLowerCase();
                    if (/page-title|inventory-search|alert-banner/.test(sig)) continue;
                    seenEls.add(div);

                    const topY = toTopRect(div).top;
                    let posBonus = 0;
                    if (contentBoxesY.length >= 2) {
                        const firstY = contentBoxesY[0];
                        const lastY = contentBoxesY[contentBoxesY.length - 1];
                        if (faqPosition === 'before_closing' && topY > firstY && topY < lastY) posBonus = 450;
                        else if (topY > firstY) posBonus = 250;
                    }

                    list.push({
                        ddId: div.id || null,
                        group: 'dom_dashed_empty',
                        sharesGroup: true,
                        dt: null,
                        ddm: topDDM,
                        win: w,
                        el: div,
                        emptyAnc: sig.includes('empty'),
                        wCount: 0,
                        isDashed,
                        score: 2100 + posBonus + (sig.includes('empty') ? 600 : 0),
                        topY
                    });
                }
            }
        }

        debug.ddmGroups = ddmGroupsInfo;
        return list;
    };

    let candidates = [];
    for (let pollIdx = 0; pollIdx < 20; pollIdx++) {
        candidates = collectDropCandidates();
        if (candidates.length > 0) break;
        await sleep(450);
    }

    if (candidates.length === 0) {
        return { ok: false, error: 'No se encontró ningún contenedor DropTarget vacío para la sección "Empty".', debug };
    }

    // Tie-break: if multiple empty candidates exist and position is before_closing, prefer the one right above Closing Content (e.g. Content ( content9 ))
    candidates.sort((a, b) => b.score - a.score || b.topY - a.topY);
    const chosen = candidates[0];
    const dropEl = chosen.el;
    debug.chosenTarget = {
        ddId: chosen.ddId,
        group: chosen.group,
        emptyAnc: chosen.emptyAnc,
        wCount: chosen.wCount,
        isDashed: chosen.isDashed,
        score: chosen.score,
        tag: dropEl.tagName,
        id: dropEl.id,
        cls: (dropEl.className || '').toString().slice(0, 80)
    };
    debug.totalCandidates = candidates.length;

    const dropDoc = dropEl.ownerDocument || document;
    const countDroppedAccordionsOnCanvas = () => {
        let count = 0;
        for (const w of getAllWindows()) {
            try {
                const els = Array.from(w.document.querySelectorAll(
                    '.drag-handle.ws-accordion-content, .ws-accordion-content, [data-widget-name="ws-accordion-content"], [id*="accordion-content" i]'
                ));
                for (const n of els) {
                    if (!n.isConnected) continue;
                    // Palette tile in top tray is ~180px wide; dropped wireframe bar on canvas is ~900-1350px wide (e.g. 1324x50)!
                    const nr = n.getBoundingClientRect();
                    if (nr.width >= 400 || (dropEl.parentElement && dropEl.parentElement.contains(n))) {
                        count++;
                    }
                }
            } catch (e) {}
        }
        return count;
    };

    const beforeCanvasAccCount = countDroppedAccordionsOnCanvas();
    const beforeChildCount = dropEl.children.length;
    const beforeWidgetCount = countExistingWidgetsInContainer(dropEl);
    const beforePrevSibling = dropEl.previousElementSibling;

    const hasAccordionDropped = () => {
        // Note: dropEl is often `.unit-terminus` (the dashed bottom sentinel div), so SiteBuilder inserts `.drag-handle.ws-accordion-content` BEFORE dropEl!
        if (countDroppedAccordionsOnCanvas() > beforeCanvasAccCount) return true;
        if (dropEl.previousElementSibling && dropEl.previousElementSibling !== beforePrevSibling) return true;
        if (dropEl.children.length > beforeChildCount) return true;
        if (countExistingWidgetsInContainer(dropEl) > beforeWidgetCount) return true;
        let anc = dropEl.parentElement;
        for (let k = 0; k < 3 && anc && anc !== dropDoc.body; k++) {
            if (anc.querySelector('.drag-handle.ws-accordion-content, .ws-accordion-content, [data-widget-name="ws-accordion-content"], [id^="accordion-content" i]')) {
                return true;
            }
            anc = anc.parentElement;
        }
        return false;
    };

    // Execute up to 2 precision drag attempts:
    // Attempt 0: Exact DDM.locationCache[chosen.ddId] coordinates (matches ExtJS fireEvents Point math 100%)
    // Attempt 1: Visual viewport coordinates (toTopRect(dropEl))
    for (let attempt = 0; attempt < 2; attempt++) {
        // Scroll ONLY dropEl into center of viewport BEFORE mousedown (NEVER scroll palette sourceEl afterwards!)
        dropEl.scrollIntoView({ block: 'center', inline: 'center' });
        await sleep(500);

        tile = await reopenSearchIfNeeded();
        if (!tile) {
            debug.attempts.push({ attempt, error: 'Palette tile disappeared' });
            continue;
        }

        // Always start mousedown on tile.leaf so Ext.dd.DragZone (#ext-comp-1138 "sitebuilder-widgets") resolves getDragData(e) via e.getTarget()!
        const dragEl = tile.leaf;
        const srcRect = dragEl.getBoundingClientRect();
        const startX = Math.round(srcRect.left + srcRect.width / 2);
        const startY = Math.round(srcRect.top + srcRect.height / 2);

        const mkEv = (type, x, y, buttons = 1, viewWin = window) => new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: viewWin,
            clientX: x,
            clientY: y,
            screenX: x,
            screenY: y,
            button: 0,
            buttons
        });

        dragEl.dispatchEvent(mkEv('mouseover', startX, startY, 0));
        dragEl.dispatchEvent(mkEv('mousemove', startX, startY, 0));
        await sleep(80);

        const downEv = mkEv('mousedown', startX, startY, 1);
        dragEl.dispatchEvent(downEv);
        await sleep(100);

        if (topDDM && !topDDM.dragCurrent && sourceDD && topExt.EventObject) {
            try {
                topExt.EventObject.setEvent(downEv);
                topDDM.handleMouseDown(topExt.EventObject, sourceDD);
            } catch (e) {}
        }

        // Cross ExtJS 3px clickPixelThresh -> triggers startDrag(), activateShim(), and refreshCache()!
        const thX = startX + 10;
        const thY = startY + 10;
        document.dispatchEvent(mkEv('mousemove', thX, thY, 1));
        await sleep(150);

        if (topDDM && topDDM.dragCurrent && typeof topDDM.refreshCache === 'function') {
            try { topDDM.refreshCache(topDDM.dragCurrent.groups); } catch (e) {}
        }

        const dstVisual = toTopRect(dropEl);
        let endX = Math.round(dstVisual.centerX);
        let endY = Math.round(dstVisual.centerY);
        let usedLocCache = false;
        let locEntry = null;

        if (attempt === 0 && topDDM && topDDM.locationCache && chosen.ddId && topDDM.locationCache[chosen.ddId]) {
            const loc = topDDM.locationCache[chosen.ddId];
            locEntry = { left: loc.left, top: loc.top, right: loc.right, bottom: loc.bottom };
            if (typeof loc.left === 'number' && typeof loc.right === 'number' && (loc.right - loc.left) > 20) {
                endX = Math.round((loc.left + loc.right) / 2 - (window.pageXOffset || 0));
                endY = Math.round((loc.top + loc.bottom) / 2 - (window.pageYOffset || 0));
                usedLocCache = true;
            }
        }

        const getActiveShim = () => {
            const s = document.getElementById('ext-dd-shim');
            // CRITICAL: #ext-dd-shim in ExtJS 3 has opacity: 0! Check display !== 'none', NEVER opacity!
            if (s && window.getComputedStyle(s).display !== 'none') return s;
            return null;
        };

        const steps = 12;
        for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const mx = Math.round(thX + (endX - thX) * t);
            const my = Math.round(thY + (endY - thY) * t);
            const shim = getActiveShim();
            const tgt = shim || document.elementFromPoint(mx, my) || document.body;
            const mv = mkEv('mousemove', mx, my, 1);
            tgt.dispatchEvent(mv);
            if (tgt !== document) document.dispatchEvent(mv);

            if (s >= steps - 2 && dropEl.ownerDocument !== document) {
                const iw = dropEl.ownerDocument.defaultView || window;
                dropEl.dispatchEvent(mkEv('mouseover', Math.round(dstVisual.localX), Math.round(dstVisual.localY), 1, iw));
                dropEl.dispatchEvent(mkEv('mousemove', Math.round(dstVisual.localX), Math.round(dstVisual.localY), 1, iw));
            }
            await sleep(45);
        }

        // Hold over drop container & nudge 2px so ExtJS onDragEnter + onDragOver highlight the drop slot
        await sleep(380);
        const nudgeTarget = getActiveShim() || document.elementFromPoint(endX, endY) || document;
        nudgeTarget.dispatchEvent(mkEv('mousemove', endX, endY + 2, 1));
        await sleep(140);

        // Release mouse button (mouseup) across shim, top document, AND iframe target
        const upEv = mkEv('mouseup', endX, endY, 0);
        const shimUp = getActiveShim();
        if (shimUp) shimUp.dispatchEvent(upEv);
        const ptEl = document.elementFromPoint(endX, endY);
        if (ptEl && ptEl !== shimUp) ptEl.dispatchEvent(upEv);
        document.dispatchEvent(upEv);

        if (dropEl.ownerDocument !== document) {
            const iw = dropEl.ownerDocument.defaultView || window;
            const iUp = mkEv('mouseup', Math.round(dstVisual.localX), Math.round(dstVisual.localY), 0, iw);
            dropEl.dispatchEvent(iUp);
            dropEl.ownerDocument.dispatchEvent(iUp);
        }

        await sleep(140);

        // GUARANTEED RELEASE: If ExtJS DragDropMgr still holds dragCurrent, force handleMouseUp + stopDrag directly!
        let forcedHandleMouseUp = false;
        if (topDDM && topDDM.dragCurrent) {
            forcedHandleMouseUp = true;
            try {
                if (topExt.EventObject && typeof topExt.EventObject.setEvent === 'function') {
                    topExt.EventObject.setEvent(upEv);
                    topDDM.handleMouseUp(topExt.EventObject);
                } else {
                    if (typeof topDDM.fireEvents === 'function') topDDM.fireEvents(upEv, true);
                    if (typeof topDDM.stopDrag === 'function') topDDM.stopDrag(upEv);
                }
            } catch (e) {
                try { topDDM.stopDrag(upEv); } catch (e2) {}
            }
        }

        debug.attempts.push({
            attempt,
            startX,
            startY,
            endX,
            endY,
            usedLocCache,
            locEntry,
            forcedHandleMouseUp,
            stillDraggingAfter: Boolean(topDDM && topDDM.dragCurrent)
        });

        // CRITICAL: NEVER use `Date.now() + ms` in Composer MAIN world! Dealer.com loads legacy `date.js` where `Date.now()` returns a `Date` object, making `Date.now() + 2800` a string (`NaN`) so `while (Date.now() < checkEnd)` ran 0 times!
        for (let checkIdx = 0; checkIdx < 15; checkIdx++) {
            if (hasAccordionDropped()) {
                return { ok: true, attempt: attempt + 1, usedLocCache, dropId: chosen.ddId, debug };
            }
            await sleep(220);
        }
    }

    return {
        ok: false,
        error: 'ExtJS finalizó el arrastre pero el contenedor Empty siguió vacío (no se soltó dentro del DropTarget).',
        debug
    };
}

// Listen for messages from injected script
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'BUILDER_EXT_DROP_ACCORDION') {
        const targetTabId = (sender && sender.tab && sender.tab.id) || currentTabId;
        chrome.scripting.executeScript({
            target: { tabId: targetTabId },
            world: 'MAIN',
            func: extMainWorldDropAccordion,
            args: [msg.faqPosition || 'before_closing']
        }).then((results) => {
            const res = (results && results[0] && results[0].result) || { ok: false, error: 'Sin respuesta de MAIN world.' };
            if (res.debug) {
                lastDiagnostics = { ...(lastDiagnostics || {}), extDdDebug: res.debug };
            }
            sendResponse(res);
        }).catch((err) => {
            sendResponse({ ok: false, error: err.message });
        });
        return true;
    }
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
            const mergedDiag = { ...(msg.diagnostics || {}), extDdDebug: (lastDiagnostics && lastDiagnostics.extDdDebug) || undefined };
            showErrorBanner(msg.step, msg.error, mergedDiag);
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

// BYOK Gemini AI + Shared Vercel RAG for natural-language Inventory Config & Sort interpretation
const LOCAL_INV_RAG_FALLBACK = {
    rules_summary: 'Cox DDC websiteInventoryConfigs rules. Always camelCase in defaultSortBy, comma-separated with NO spaces. Valid fields: year, make, model, normalBodyStyle, trimlevel, odometer, certified, status, inventoryDate, oneOwner, classification, useStockPhoto, askingPrice, internetPrice, msrp, salePrice, hasInternetPrice, hasMsrp. asc=lowest/oldest/first, desc=highest/newest/last.',
    examples: [
        { intent: 'oldest vehicles first (e.g. 2026 before 2027)', output: { defaultSortBy: 'year asc,make,model,trimlevel', reason: 'Modelos más antiguos primero.' } },
        { intent: 'longest days on lot / más días en stock', output: { defaultSortBy: 'inventoryDate asc,make,model,trimlevel', reason: 'Mayor tiempo en stock primero.' } },
        { intent: 'lowest price with $0 / Please Call last', output: { defaultSortBy: 'hasInternetPrice desc,internetPrice asc', reason: 'Menor a mayor precio dejando $0 al final.' } }
    ]
};

function applyAiInventoryResult(parsed, sourceLabel = 'Gemini IA') {
    if (!parsed || typeof parsed !== 'object') return;
    const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el && v !== undefined && v !== null && String(v).trim() !== '') el.value = String(v).trim();
    };
    if (parsed.sourceConfig && ['new', 'used', 'certified'].includes(String(parsed.sourceConfig).toLowerCase())) {
        setVal('select-inv-source', String(parsed.sourceConfig).toLowerCase());
    }
    if (parsed.configName) setVal('input-inv-config-name', String(parsed.configName).toLowerCase().replace(/^auto-/, ''));
    if (parsed.stickyMakes) setVal('input-sticky-make', parsed.stickyMakes);
    if (parsed.stickyModels) setVal('input-sticky-model', parsed.stickyModels);
    if (parsed.stickyBodyStyles) setVal('input-sticky-body', parsed.stickyBodyStyles);
    if (parsed.stickyFuelTypes) setVal('input-sticky-fuel', parsed.stickyFuelTypes);
    if (parsed.yearFloor !== undefined && parsed.yearFloor !== null) setVal('input-year-floor', parsed.yearFloor);
    if (parsed.yearCap !== undefined && parsed.yearCap !== null) setVal('input-year-cap', parsed.yearCap);
    if (parsed.priceCap !== undefined && parsed.priceCap !== null) setVal('input-max-price', parsed.priceCap);
    if (parsed.mileageCap !== undefined && parsed.mileageCap !== null) setVal('input-max-mileage', parsed.mileageCap);

    if (parsed.defaultSortBy) extraInvFilters.defaultSortBy = String(parsed.defaultSortBy).trim();
    if (typeof parsed.featured === 'boolean') extraInvFilters.featured = parsed.featured;
    if (typeof parsed.isCertified === 'boolean') extraInvFilters.isCertified = parsed.isCertified;
    if (typeof parsed.excludeCertified === 'boolean') extraInvFilters.excludeCertified = parsed.excludeCertified;
    if (typeof parsed.carFaxOneOwnerOnly === 'boolean') extraInvFilters.carFaxOneOwnerOnly = parsed.carFaxOneOwnerOnly;
    if (typeof updateAutoIdPreview === 'function') updateAutoIdPreview();

    const pill = document.getElementById('inv-ai-result-pill');
    if (pill) {
        const parts = [];
        if (parsed.defaultSortBy) parts.push(`Sort: ${parsed.defaultSortBy}`);
        if (parsed.priceCap) parts.push(`Max $${parsed.priceCap}`);
        if (parsed.mileageCap) parts.push(`Max ${parsed.mileageCap} mi`);
        if (parsed.carFaxOneOwnerOnly) parts.push('One Owner');
        if (parsed.featured) parts.push('Featured');
        const reason = parsed.reason ? ` — ${parsed.reason}` : '';
        pill.textContent = `✨ [${sourceLabel}] ${parts.join(' · ') || 'Config aplicada'}${reason}`;
        pill.style.display = 'block';
    }
}

async function interpretInventoryWithGemini() {
    const keyInput = document.getElementById('input-gemini-key');
    const promptInput = document.getElementById('input-inv-ai-prompt');
    const btn = document.getElementById('btn-ai-interpret-inv');
    const statusEl = document.getElementById('ai-key-status');

    const apiKey = (keyInput?.value || '').trim();
    const userPrompt = (promptInput?.value || document.getElementById('input-ticket-raw')?.value || '').trim();
    if (!userPrompt) {
        alert('Escribe qué necesitas filtrar/ordenar (ej. "mostrar los vehículos más antiguos primero").');
        return;
    }

    // 0-token local exact quick-matches before calling Gemini
    const qLow = userPrompt.toLowerCase();
    if (/(m[aá]s\s+antiguos?\s+primero|oldest\s+(?:vehicles?\s+)?first)/.test(qLow) && !/(price|precio|mile|mill|day|d[ií]a)/.test(qLow)) {
        applyAiInventoryResult({ defaultSortBy: 'year asc,make,model,trimlevel', reason: 'Caché RAG (0 tokens): año ascendente.' }, 'RAG Local');
        addLog('🧠 [RAG 0 tokens] Sort aplicado: year asc,make,model,trimlevel', 'success');
        return;
    }
    if (/(m[aá]s\s+d[ií]as\s+en\s+(?:stock|lote)|longest\s+(?:days?\s+)?on\s+lot)/.test(qLow) && !/(price|precio|mile|mill)/.test(qLow)) {
        applyAiInventoryResult({ defaultSortBy: 'inventoryDate asc,make,model,trimlevel', reason: 'Caché RAG (0 tokens): más días en stock primero.' }, 'RAG Local');
        addLog('🧠 [RAG 0 tokens] Sort aplicado: inventoryDate asc,make,model,trimlevel', 'success');
        return;
    }
    const onlyYearMatch = qLow.match(/(?:only|solo|solamente|filter\s+to\s+show\s+only)\s+(20[2-3]\d)\b/);
    if (onlyYearMatch && !/(price|precio|mile|mill|day|d[ií]a|sort|orden)/.test(qLow)) {
        const yr = parseInt(onlyYearMatch[1], 10);
        applyAiInventoryResult({ yearFloor: yr, yearCap: yr, reason: `Caché RAG (0 tokens): solo modelos ${yr}.` }, 'RAG Local');
        addLog(`🧠 [RAG 0 tokens] Año fijado: yearFloor=${yr}, yearCap=${yr}`, 'success');
        return;
    }

    if (!apiKey) {
        alert('Ingresa tu Gemini API Key (se guarda solo localmente en tu navegador).');
        if (keyInput) keyInput.focus();
        return;
    }

    try { chrome.storage.local.set({ geminiApiKey: apiKey }); } catch (e) {}
    if (statusEl) { statusEl.textContent = 'Key guardada'; statusEl.style.color = '#6ee7b7'; }
    if (btn) { btn.disabled = true; btn.textContent = '...'; }

    try {
        // 1) Fetch shared compact RAG from Vercel (never sends the API key!)
        let rag = LOCAL_INV_RAG_FALLBACK;
        const vercelUrl = (document.getElementById('input-vercel-url')?.value || '').trim().replace(/\/+$/, '');
        if (vercelUrl) {
            try {
                const ragResp = await fetch(`${vercelUrl}/api/rag/inventory?q=${encodeURIComponent(userPrompt)}&limit=4`);
                if (ragResp.ok) {
                    const ragJson = await ragResp.json();
                    if (ragJson && ragJson.rag && ragJson.rag.rules_summary) {
                        rag = ragJson.rag;
                    }
                }
            } catch (e) {}
        }

        // 2) Call Gemini directly from the browser using the user's OWN key (BYOK)
        const currentCtx = {
            sourceConfig: document.getElementById('select-inv-source')?.value || 'new',
            configName: document.getElementById('input-inv-config-name')?.value || '',
            stickyMakes: document.getElementById('input-sticky-make')?.value || '',
            stickyModels: document.getElementById('input-sticky-model')?.value || ''
        };
        const systemPrompt = [
            rag.rules_summary,
            'Return ONLY a valid JSON object using only these keys when applicable: sourceConfig, configName, stickyMakes, stickyModels, stickyBodyStyles, stickyFuelTypes, defaultSortBy, yearFloor, yearCap, priceCap, mileageCap, featured, isCertified, excludeCertified, carFaxOneOwnerOnly, reason (short Spanish explanation).',
            'Examples: ' + JSON.stringify(rag.examples || [])
        ].join('\n');

        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
        const gResp = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                system_instruction: { parts: [{ text: systemPrompt }] },
                contents: [{
                    role: 'user',
                    parts: [{ text: `Current config: ${JSON.stringify(currentCtx)}\nRequest: ${userPrompt}` }]
                }],
                generationConfig: {
                    temperature: 0.1,
                    responseMimeType: 'application/json'
                }
            })
        });

        if (!gResp.ok) {
            const errTxt = await gResp.text().catch(() => '');
            throw new Error(`Gemini HTTP ${gResp.status}: ${errTxt.slice(0, 180)}`);
        }
        const gJson = await gResp.json();
        const rawText = gJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = JSON.parse(rawText);
        applyAiInventoryResult(parsed, 'Gemini 2.5 Flash');
        addLog(`🤖 [BYOK Gemini] Inventario/Sort interpretado: ${parsed.defaultSortBy || 'sin cambio de sort'} (${parsed.reason || ''})`, 'success');
    } catch (err) {
        addLog(`❌ [BYOK Gemini] Error: ${err.message}`, 'error');
        const pill = document.getElementById('inv-ai-result-pill');
        if (pill) {
            pill.textContent = `❌ ${err.message}`;
            pill.style.display = 'block';
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '✨ IA'; }
    }
}

const aiInvBtn = document.getElementById('btn-ai-interpret-inv');
if (aiInvBtn) aiInvBtn.addEventListener('click', interpretInventoryWithGemini);

// Standalone Batch Inventory Creator/Fixer from URLs only (no ticket, SEO, or title needed!)
const BATCH_MAKE_MAP = [
    ['mercedes-benz', 'Mercedes-Benz'], ['mercedes', 'Mercedes-Benz'], ['land-rover', 'Land Rover'],
    ['chevrolet', 'Chevrolet'], ['chevy', 'Chevrolet'], ['volkswagen', 'Volkswagen'], ['vw', 'Volkswagen'],
    ['ford', 'Ford'], ['gmc', 'GMC'], ['buick', 'Buick'], ['cadillac', 'Cadillac'],
    ['toyota', 'Toyota'], ['honda', 'Honda'], ['nissan', 'Nissan'], ['dodge', 'Dodge'],
    ['ram', 'Ram'], ['jeep', 'Jeep'], ['chrysler', 'Chrysler'], ['hyundai', 'Hyundai'],
    ['kia', 'Kia'], ['subaru', 'Subaru'], ['mazda', 'Mazda'], ['bmw', 'BMW'],
    ['audi', 'Audi'], ['lexus', 'Lexus'], ['acura', 'Acura'], ['infiniti', 'Infiniti'],
    ['lincoln', 'Lincoln'], ['volvo', 'Volvo'], ['genesis', 'Genesis'], ['porsche', 'Porsche'],
    ['mitsubishi', 'Mitsubishi'], ['jaguar', 'Jaguar'], ['alfa-romeo', 'Alfa Romeo']
];

const BATCH_MODEL_MAP = [
    ['silverado 3500 hd', 'Silverado 3500 HD'], ['silverado 3500hd', 'Silverado 3500 HD'], ['3500hd', 'Silverado 3500 HD'],
    ['silverado 2500 hd', 'Silverado 2500 HD'], ['silverado 2500hd', 'Silverado 2500 HD'], ['2500hd', 'Silverado 2500 HD'],
    ['silverado 1500', 'Silverado 1500'], ['silverado', 'Silverado 1500'],
    ['sierra 3500 hd', 'Sierra 3500 HD'], ['sierra 3500hd', 'Sierra 3500 HD'], ['sierra3500', 'Sierra 3500 HD'],
    ['sierra 2500 hd', 'Sierra 2500 HD'], ['sierra 2500hd', 'Sierra 2500 HD'], ['sierra2500', 'Sierra 2500 HD'],
    ['sierra 1500', 'Sierra 1500'], ['sierra', 'Sierra 1500'],
    ['f-350 super duty', 'F-350SD'], ['f350 super duty', 'F-350SD'], ['f-350sd', 'F-350SD'], ['f-350', 'F-350SD'], ['f350', 'F-350SD'],
    ['f-250 super duty', 'F-250SD'], ['f250 super duty', 'F-250SD'], ['f-250sd', 'F-250SD'], ['f-250', 'F-250SD'], ['f250', 'F-250SD'],
    ['f-150', 'F-150'], ['f150', 'F-150'],
    ['bronco sport', 'Bronco Sport'], ['grand cherokee', 'Grand Cherokee'], ['santa fe', 'Santa Fe'],
    ['expedition', 'Expedition'], ['explorer', 'Explorer'], ['escape', 'Escape'], ['edge', 'Edge'],
    ['bronco', 'Bronco'], ['maverick', 'Maverick'], ['ranger', 'Ranger'], ['mustang', 'Mustang'],
    ['equinox', 'Equinox'], ['traverse', 'Traverse'], ['tahoe', 'Tahoe'], ['suburban', 'Suburban'],
    ['blazer', 'Blazer'], ['trailblazer', 'Trailblazer'], ['trax', 'Trax'], ['colorado', 'Colorado'],
    ['camaro', 'Camaro'], ['corvette', 'Corvette'], ['malibu', 'Malibu'],
    ['acadia', 'Acadia'], ['yukon', 'Yukon'], ['terrain', 'Terrain'], ['canyon', 'Canyon'],
    ['enclave', 'Enclave'], ['encore', 'Encore'], ['envision', 'Envision'], ['envista', 'Envista'],
    ['rav4', 'RAV4'], ['camry', 'Camry'], ['corolla', 'Corolla'], ['highlander', 'Highlander'],
    ['4runner', '4Runner'], ['tacoma', 'Tacoma'], ['tundra', 'Tundra'], ['prius', 'Prius'], ['sienna', 'Sienna'],
    ['cr-v', 'CR-V'], ['hr-v', 'HR-V'], ['civic', 'Civic'], ['accord', 'Accord'], ['pilot', 'Pilot'],
    ['ridgeline', 'Ridgeline'], ['odyssey', 'Odyssey'], ['passport', 'Passport'],
    ['rogue', 'Rogue'], ['altima', 'Altima'], ['sentra', 'Sentra'], ['pathfinder', 'Pathfinder'],
    ['frontier', 'Frontier'], ['murano', 'Murano'], ['armada', 'Armada'], ['kicks', 'Kicks'],
    ['wrangler', 'Wrangler'], ['cherokee', 'Cherokee'], ['compass', 'Compass'], ['gladiator', 'Gladiator'],
    ['durango', 'Durango'], ['charger', 'Charger'], ['challenger', 'Challenger'], ['hornet', 'Hornet'],
    ['tucson', 'Tucson'], ['palisade', 'Palisade'], ['elantra', 'Elantra'], ['sonata', 'Sonata'], ['ioniq', 'IONIQ'],
    ['sportage', 'Sportage'], ['telluride', 'Telluride'], ['sorento', 'Sorento'], ['forte', 'Forte'], ['k5', 'K5'],
    ['outback', 'Outback'], ['forester', 'Forester'], ['crosstrek', 'Crosstrek'], ['ascent', 'Ascent'],
    ['cx-50', 'CX-50'], ['cx-90', 'CX-90'], ['cx-5', 'CX-5'], ['cx-30', 'CX-30']
];

function parseInventorySpecFromUrl(rawInput) {
    const raw = String(rawInput || '').trim();
    if (!raw) return null;
    let path = raw;
    try {
        if (/^https?:\/\//i.test(raw)) {
            const u = new URL(raw);
            path = u.pathname;
        }
    } catch (e) {}
    path = path.split('?')[0].split('#')[0].trim();
    if (!path.startsWith('/')) path = '/' + path;

    const slugRaw = path.toLowerCase().replace(/\.html?$/i, '');
    const slugSpaces = ' ' + slugRaw.replace(/[\/_-]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';

    // Condition
    let sourceConfig = 'new';
    if (/\b(certified|cpo|certified pre owned)\b/.test(slugSpaces)) sourceConfig = 'certified';
    else if (/\b(used|pre owned|preowned)\b/.test(slugSpaces)) sourceConfig = 'used';

    // Explicit Year (ONLY set yearFloor/yearCap when the URL/config explicitly includes a year, e.g. new-2027-equinox!)
    let explicitYear = 0;
    const yrMatch = slugSpaces.match(/\b(202[0-9]|203[0-5])\b/);
    if (yrMatch) {
        explicitYear = parseInt(yrMatch[1], 10);
    }

    // Make
    let make = '';
    for (const [k, label] of BATCH_MAKE_MAP) {
        const needle = k.replace(/-/g, ' ');
        if (slugSpaces.includes(` ${needle} `)) {
            make = label;
            break;
        }
    }

    // Body Style (DDC normalized)
    let bodyStyle = '';
    if (/\btrucks?\b|\bpickups?\b/.test(slugSpaces)) bodyStyle = 'Truck';
    else if (/\bsuvs?\b|\bcrossovers?\b/.test(slugSpaces)) bodyStyle = 'SUV';
    else if (/\bsedans?\b/.test(slugSpaces)) bodyStyle = 'Sedan';
    else if (/\bcoupes?\b/.test(slugSpaces)) bodyStyle = 'Coupe';
    else if (/\bminivans?\b/.test(slugSpaces)) bodyStyle = 'Minivan';
    else if (/\bvans?\b/.test(slugSpaces)) bodyStyle = 'Van';
    else if (/\bwagons?\b/.test(slugSpaces)) bodyStyle = 'Wagon';
    else if (/\bhatchbacks?\b/.test(slugSpaces)) bodyStyle = 'Hatchback';
    else if (/\bconvertibles?\b/.test(slugSpaces)) bodyStyle = 'Convertible';

    // Fuel Type (DDC normalized)
    let fuelType = '';
    if (/\bplug\s*in\s*hybrid\b|\bphev\b/.test(slugSpaces)) fuelType = 'Plug-In Hybrid';
    else if (/\bhybrids?\b/.test(slugSpaces)) fuelType = 'Hybrid';
    else if (/\belectric\b|\bev\b|\bevs\b/.test(slugSpaces)) fuelType = 'Electric';
    else if (/\bdiesel\b/.test(slugSpaces)) fuelType = 'Diesel';

    // Model
    let model = '';
    for (const [k, label] of BATCH_MODEL_MAP) {
        if (slugSpaces.includes(` ${k} `) || (k.length >= 5 && slugRaw.includes(k))) {
            model = label;
            break;
        }
    }

    // Disambiguate "3500hd" / "2500hd" when make is GMC vs Chevy
    if (make === 'GMC' && model.startsWith('Silverado')) {
        model = model.replace('Silverado', 'Sierra');
    }

    // Build clean configName (without auto- prefix)
    const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const nameParts = [sourceConfig];
    if (explicitYear) nameParts.push(String(explicitYear));
    if (make) nameParts.push(slugify(make));
    if (model) nameParts.push(slugify(model));
    else if (fuelType) nameParts.push(slugify(fuelType));
    else if (bodyStyle) nameParts.push(slugify(bodyStyle) + 's');
    const configName = nameParts.filter(Boolean).join('-');

    return {
        raw,
        path,
        sourceConfig,
        configName,
        make,
        model,
        bodyStyle: model ? '' : bodyStyle,
        fuelType,
        yearFloor: explicitYear,
        yearCap: explicitYear,
        isCertified: sourceConfig === 'certified'
    };
}

async function runSingleInventoryApiInCox(pfa, apiConfig) {
    let apiTab = null;
    let openedTempTab = false;
    const existingTabs = await chrome.tabs.query({ url: 'https://apps.dealercenter.coxautoinc.com/*' });
    if (existingTabs && existingTabs.length > 0) {
        apiTab = existingTabs[0];
    } else {
        const invUrl = `https://apps.dealercenter.coxautoinc.com/landing/dealer/${pfa}/dashboard/websiteInventoryConfigs/${encodeURIComponent(apiConfig.configName)}`;
        apiTab = await chrome.tabs.create({ url: invUrl, active: false });
        openedTempTab = true;
        await new Promise((resolve) => {
            const listener = (tid, info) => {
                if (tid === apiTab.id && info.status === 'complete') {
                    chrome.tabs.onUpdated.removeListener(listener);
                    resolve();
                }
            };
            chrome.tabs.onUpdated.addListener(listener);
            setTimeout(() => { chrome.tabs.onUpdated.removeListener(listener); resolve(); }, 12000);
        });
        await new Promise(r => setTimeout(r, 800));
    }

    await chrome.scripting.executeScript({
        target: { tabId: apiTab.id },
        world: 'MAIN',
        files: ['inventory_api_builder.js']
    });
    const [execRes] = await chrome.scripting.executeScript({
        target: { tabId: apiTab.id },
        world: 'MAIN',
        func: async (cfg) => {
            if (typeof window.__DDC_INVENTORY_API_BUILDER__ !== 'function') {
                return { ok: false, error: 'No se cargó inventory_api_builder.js.' };
            }
            const logs = [];
            const res = await window.__DDC_INVENTORY_API_BUILDER__(cfg, (e) => logs.push(e));
            return { ...res, logs };
        },
        args: [apiConfig]
    });
    const out = (execRes && execRes.result) || { ok: false, error: 'Sin respuesta de Inventory API.' };
    if (Array.isArray(out.logs)) out.logs.forEach(l => l && l.text && addLog(l.text, l.level || 'info'));
    if (openedTempTab && out.ok) {
        try { await chrome.tabs.remove(apiTab.id); } catch (e) {}
    }
    return out;
}

async function runBatchInventoryFixer() {
    const rawText = (document.getElementById('input-batch-inv-urls')?.value || '').trim();
    if (!rawText) {
        alert('Pega al menos 1 URL o path (uno por línea).');
        return;
    }
    const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const assignComposer = Boolean(document.getElementById('cb-batch-assign-composer')?.checked);
    const pfa = getEffectiveSiteId();
    if (!pfa) {
        alert('Abre una pestaña de Composer o escribe el Site ID primero.');
        return;
    }

    const btn = document.getElementById('btn-batch-fix-inv');
    const resBox = document.getElementById('batch-inv-results');
    if (btn) btn.disabled = true;
    if (resBox) {
        resBox.style.display = 'flex';
        resBox.innerHTML = '';
    }
    startTimer();
    setStatus(`Procesando ${lines.length} inventario(s)...`, 'busy');

    let composerTab = null;
    if (assignComposer) {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (activeTab && (activeTab.url || '').includes('composer')) {
            composerTab = activeTab;
        } else {
            const cTabs = await chrome.tabs.query({ url: 'https://*.website.dealercenter.coxautoinc.com/*' });
            if (cTabs && cTabs.length > 0) composerTab = cTabs[0];
        }
    }

    let okCount = 0;
    for (const line of lines) {
        const row = document.createElement('div');
        row.style.cssText = 'padding:0.28rem 0.42rem; border-radius:4px; background:#0f172a; border:1px solid #334155; color:#cbd5e1;';
        row.textContent = `⏳ ${line}`;
        if (resBox) resBox.appendChild(row);

        try {
            const spec = parseInventorySpecFromUrl(line);
            if (!spec || ['new', 'used', 'certified'].includes(spec.configName) || (!spec.model && !spec.bodyStyle && !spec.fuelType && !spec.make)) {
                throw new Error(`No se pudo inferir filtro específico desde "${line}".`);
            }

            addLog(`⚡ [Batch Inv] ${spec.path} → ${spec.configName} (Make="${spec.make}", Model="${spec.model}", Body="${spec.bodyStyle}", Fuel="${spec.fuelType}", Year=${spec.yearFloor || 'all'})`, 'info');
            const invRes = await runSingleInventoryApiInCox(pfa, {
                siteId: pfa,
                pfa,
                configName: spec.configName,
                sourceConfig: spec.sourceConfig,
                classification: 4,
                classificationType: spec.sourceConfig === 'new' ? 2 : 1,
                isCertified: spec.isCertified,
                yearFloor: spec.yearFloor || 0,
                yearCap: spec.yearCap || 0,
                stickyFilters: {
                    make: spec.make,
                    model: spec.model,
                    body_style: spec.bodyStyle,
                    fuel_type: spec.fuelType
                }
            });
            if (!invRes.ok) throw new Error(invRes.error || 'Error guardando config en Cox');

            let bindNote = '';
            if (assignComposer && composerTab) {
                const bindRes = await executeComposerApiInTab(composerTab.id, {
                    mode: 'assign_inventory_by_path',
                    path: spec.path,
                    autoConfigId: `auto-${spec.configName}`
                });
                bindNote = bindRes.ok ? ' + vinculado ✅' : ` (no vinculado: ${bindRes.error})`;
            }

            row.style.borderColor = '#10b981';
            row.style.color = '#6ee7b7';
            row.textContent = `✅ ${spec.configName} [${invRes.action}]${bindNote} — ${spec.path}`;
            okCount++;
        } catch (err) {
            row.style.borderColor = '#ef4444';
            row.style.color = '#fca5a5';
            row.textContent = `❌ ${line}: ${err.message}`;
            addLog(`❌ [Batch Inv] ${line}: ${err.message}`, 'error');
        }
    }

    stopTimer();
    if (btn) btn.disabled = false;
    setStatus(`Batch listo: ${okCount}/${lines.length} OK`, okCount === lines.length ? 'active' : 'warn');
}

const batchInvBtn = document.getElementById('btn-batch-fix-inv');
if (batchInvBtn) batchInvBtn.addEventListener('click', runBatchInventoryFixer);
const geminiKeyEl = document.getElementById('input-gemini-key');
if (geminiKeyEl) {
    try {
        chrome.storage.local.get(['geminiApiKey'], (res) => {
            if (res && res.geminiApiKey) {
                geminiKeyEl.value = res.geminiApiKey;
                const st = document.getElementById('ai-key-status');
                if (st) { st.textContent = 'Key guardada'; st.style.color = '#6ee7b7'; }
            }
        });
    } catch (e) {}
    geminiKeyEl.addEventListener('change', () => {
        const k = geminiKeyEl.value.trim();
        try { chrome.storage.local.set({ geminiApiKey: k }); } catch (e) {}
        const st = document.getElementById('ai-key-status');
        if (st) {
            st.textContent = k ? 'Key guardada' : 'Local';
            st.style.color = k ? '#6ee7b7' : '#94a3b8';
        }
    });
}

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
