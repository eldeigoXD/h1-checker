let currentTabId = null;
let currentSiteId = null;
let currentTabUrl = '';
let runLogs = [];
let lastDiagnostics = null;
let lastFailedStep = null;
let runStartTime = null;
let timerInterval = null;
const TOTAL_STEPS = 6;
const stepStates = {};
let activeCustomLayout = null;

const LAYOUT_PRESETS = {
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

function startTimer() {
    stopTimer();
    runStartTime = Date.now();
    const elapsedEl = document.getElementById('elapsed-time');
    elapsedEl.textContent = '0.0s';
    timerInterval = setInterval(() => {
        const secs = ((Date.now() - runStartTime) / 1000).toFixed(1);
        elapsedEl.textContent = `${secs}s`;
    }, 200);
}

function stopTimer() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
}

// Stepper UI helpers
const DEFAULT_STEP_DETAILS = {
    1: 'Buscando botón en la barra superior de Composer',
    2: 'Abriendo modal de creación',
    3: 'Completando formulario del modal',
    4: 'Creando página y esperando carga del canvas',
    5: 'Add Section → Layout → Done',
    6: 'Escribiendo HTML en editor WYSIWYG y Save'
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
    return JSON.stringify({
        timestamp: new Date().toISOString(),
        tabUrl: currentTabUrl,
        siteId: currentSiteId,
        failedStep: lastFailedStep,
        stepStates,
        inputs: {
            title: document.getElementById('input-page-title').value.trim(),
            path: document.getElementById('input-page-path').value.trim(),
            hasSeoContent: Boolean(document.getElementById('input-seo-content').value.trim()),
            addHtmlSitemap: document.getElementById('cb-html-sitemap').checked,
            addXmlSitemap: document.getElementById('cb-xml-sitemap').checked
        },
        diagnostics: lastDiagnostics,
        logs: runLogs.slice(-40)
    }, null, 2);
}

// Detect active tab and Site ID
async function updateActiveTab() {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && tab.url) {
            currentTabId = tab.id;
            currentTabUrl = tab.url;
            const badge = document.getElementById('site-id-badge');
            const match = tab.url.match(/https?:\/\/([a-zA-Z0-9_-]+)\.website\.dealercenter\.coxautoinc\.com/);
            if (match) {
                currentSiteId = match[1];
                badge.textContent = currentSiteId;
                badge.style.background = '#065f46';
                badge.style.color = '#6ee7b7';
                setStatus('Composer conectado', 'active');
            } else if (tab.url.includes('dealercenter.coxautoinc.com')) {
                currentSiteId = null;
                badge.textContent = 'Cox DealerCenter';
                badge.style.background = '#1e3a8a';
                badge.style.color = '#93c5fd';
                setStatus('Pestaña DealerCenter activa', 'ready');
            } else {
                currentSiteId = null;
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

    if (plan.layout && Array.isArray(plan.layout.sections)) {
        activeCustomLayout = plan.layout;
        const sel = document.getElementById('select-layout');
        if (sel && plan.layout.id && LAYOUT_PRESETS[plan.layout.id]) {
            sel.value = plan.layout.id;
        }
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

        const lay = plan.layout || LAYOUT_PRESETS.srp_basic_1_no_images;
        const layEl = document.getElementById('ext-layout-name');
        if (layEl) layEl.textContent = `${lay.name} (${(lay.sections || []).join(' → ')})`;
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

// Build Page in Composer
async function buildPage() {
    const title = document.getElementById('input-page-title').value.trim();
    const path = document.getElementById('input-page-path').value.trim();
    const seoContent = document.getElementById('input-seo-content').value.trim();
    const addHtmlSitemap = document.getElementById('cb-html-sitemap').checked;
    const addXmlSitemap = document.getElementById('cb-xml-sitemap').checked;
    const stepDelayMs = parseInt(document.getElementById('select-step-delay')?.value || '1500', 10);
    const layoutKey = document.getElementById('select-layout')?.value || 'srp_basic_1_no_images';
    const selectedLayout = (activeCustomLayout && activeCustomLayout.id === layoutKey)
        ? activeCustomLayout
        : (LAYOUT_PRESETS[layoutKey] || LAYOUT_PRESETS.srp_basic_1_no_images);

    if (!title) {
        alert('Ingresa un Page Title.');
        return;
    }
    if (!path) {
        alert('Ingresa un Page Path (ej. /mi-pagina.htm).');
        return;
    }

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
        alert('No se encontró una pestaña activa.');
        return;
    }

    currentTabId = tab.id;
    currentTabUrl = tab.url || '';

    if (!currentTabUrl.includes('composer')) {
        const confirmNav = confirm('La pestaña activa no parece ser Composer. ¿Deseas continuar igual?');
        if (!confirmNav) return;
    }

    const buildConfig = {
        title,
        path: path.startsWith('/') ? path : '/' + path,
        seoContent,
        addHtmlSitemap,
        addXmlSitemap,
        stepDelayMs,
        layoutName: selectedLayout.name,
        layoutSections: selectedLayout.sections || []
    };

    const buildBtn = document.getElementById('btn-build-page');
    buildBtn.disabled = true;
    resetStepper();
    startTimer();
    setStatus('Construyendo página...', 'busy');
    addLog(`Iniciando creación en pestaña #${tab.id} (${buildConfig.path})...`, 'info');

    try {
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: (cfg) => { window.__composerBuildConfig = cfg; },
            args: [buildConfig]
        });

        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['composer_injector.js']
        });

    } catch (err) {
        stopTimer();
        addLog(`Error al inyectar script: ${err.message}`, 'error');
        showErrorBanner(1, `No se pudo inyectar en la pestaña: ${err.message}`, { error: err.message, tabUrl: currentTabUrl });
        setStatus('Error de inyección', 'error');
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
        stopTimer();
        const buildBtn = document.getElementById('btn-build-page');
        buildBtn.disabled = false;
        if (msg.success) {
            setStatus('¡Página creada con éxito!', 'active');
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
    addLog('Reporte completo copiado al portapapeles.', 'success');
});

document.getElementById('btn-copy-debug').addEventListener('click', async () => {
    const report = buildDebugReport();
    await navigator.clipboard.writeText(report);
    const btn = document.getElementById('btn-copy-debug');
    const orig = btn.textContent;
    btn.textContent = '✅ ¡Copiado! Pégalo en el chat';
    setTimeout(() => { btn.textContent = orig; }, 2500);
});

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
