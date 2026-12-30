// Global State & Helpers accessible across all modules/modals
window.lastScanData = null;
window.escapeHtml = function(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
};
window.escapeHTML = window.escapeHtml;

document.addEventListener('DOMContentLoaded', () => {
    // Helper to poll background relay jobs when deployed on Vercel Cloud
    async function pollRelayJob(jobId) {
        const startTime = Date.now();
        const timeoutMs = 50000; // 50 seconds timeout for local relay scans
        const btnTextEl = document.querySelector('.btn-text');

        while (Date.now() - startTime < timeoutMs) {
            const elapsedSec = Math.round((Date.now() - startTime) / 1000);
            if (btnTextEl) {
                btnTextEl.style.display = 'inline';
                btnTextEl.textContent = `Home PC scanning... (${elapsedSec}s)`;
            }

            await new Promise(res => setTimeout(res, 2500));

            try {
                const res = await fetch(`/api/jobs/status?job_id=${encodeURIComponent(jobId)}`);
                const jobData = await res.json();

                if (jobData.status === 'completed' && jobData.result) {
                    if (btnTextEl) btnTextEl.textContent = 'Scan Quality';
                    return jobData.result;
                }
                if (jobData.status === 'failed') {
                    if (btnTextEl) btnTextEl.textContent = 'Scan Quality';
                    throw new Error(jobData.error || 'The audit scan failed on Home PC.');
                }
            } catch (e) {
                if (e.message && !e.message.includes('fetch') && !e.message.includes('HTTP')) {
                    throw e;
                }
            }
        }
        if (btnTextEl) btnTextEl.textContent = 'Scan Quality';
        throw new Error('Timeout (50s): Home PC did not respond. Please verify start_remote_worker.bat is running on your Home PC.');
    }

    // Helper to poll PDF relay jobs when deployed on Vercel Cloud
    async function pollRelayPdfJob(jobId) {
        const startTime = Date.now();
        const timeoutMs = 120000; // 2 minutes timeout for PDF generation
        const pdfBtn = document.getElementById('download-pdf-btn');

        while (Date.now() - startTime < timeoutMs) {
            const elapsedSec = Math.round((Date.now() - startTime) / 1000);
            if (pdfBtn) {
                pdfBtn.innerHTML = `<div class="loader" style="width:14px; height:14px;"></div> Generating on PC... (${elapsedSec}s)`;
            }

            await new Promise(res => setTimeout(res, 2000));

            try {
                const res = await fetch(`/api/jobs/status?job_id=${encodeURIComponent(jobId)}`);
                const jobData = await res.json();

                if (jobData.status === 'completed' && jobData.result) {
                    return jobData.result;
                }
                if (jobData.status === 'failed') {
                    throw new Error(jobData.error || 'PDF generation failed on Home PC.');
                }
            } catch (e) {
                if (e.message && !e.message.includes('fetch') && !e.message.includes('HTTP')) {
                    throw e;
                }
            }
        }
        throw new Error('Timeout: Home PC worker did not complete PDF generation within 2 minutes. Please verify start_remote_worker.bat is running on your PC.');
    }

    // Helper to poll Dynamics relay jobs when deployed on Vercel Cloud
    async function pollDynamicsRelayJob(jobId) {
        const startTime = Date.now();
        const timeoutMs = 120000;
        const statusMsgEl = document.getElementById('dynamics-status-msg');

        while (Date.now() - startTime < timeoutMs) {
            const elapsedSec = Math.round((Date.now() - startTime) / 1000);
            if (statusMsgEl) {
                statusMsgEl.textContent = `⏳ Home PC scraping Dynamics CRM... (${elapsedSec}s)`;
            }

            await new Promise(res => setTimeout(res, 2500));

            try {
                const res = await fetch(`/api/jobs/status?job_id=${encodeURIComponent(jobId)}`);
                const jobData = await res.json();

                if (jobData.status === 'completed' && jobData.result) {
                    return jobData.result;
                }
                if (jobData.status === 'failed') {
                    throw new Error(jobData.error || 'Dynamics extraction failed on Home PC.');
                }
            } catch (e) {
                if (e.message && !e.message.includes('fetch') && !e.message.includes('HTTP')) {
                    throw e;
                }
            }
        }
        throw new Error('Timeout: Home PC did not respond within 2 minutes. Make sure start_remote_worker.bat is running on your Home PC.');
    }

    function populateFormWithDynamicsData(data) {
        if (!data) return;

        const caseNumberInput = document.getElementById('case-number-input');
        const urlInput = document.getElementById('url-input');
        const expectedTitleInput = document.getElementById('expected-title-input');
        const expectedContentInput = document.getElementById('expected-content-input');
        const specialInstructionsInput = document.getElementById('special-instructions-input');
        const customRulesInput = document.getElementById('custom-rules-input');
        const expectedPageExampleInput = document.getElementById('expected-page-example-input');

        const seoPanelBody = document.querySelector('#seo-inputs-section .seo-panel-body');
        const toggleIcon = document.querySelector('#toggle-seo-inputs .toggle-icon');
        if (seoPanelBody && (seoPanelBody.style.display === 'none' || !seoPanelBody.style.display)) {
            seoPanelBody.style.display = 'block';
            if (toggleIcon) toggleIcon.textContent = '▲';
        }

        let filledCount = 0;

        const DYNAMICS_ICON_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200D\u202A-\u202E\u2500-\u25FF\u2600-\u27BF\uE000-\uF8FF\uFFF0-\uFFFF]/g;

        function cleanFieldText(val) {
            if (!val) return '';
            return val.replace(DYNAMICS_ICON_REGEX, '').trim();
        }

        function cleanCtaPayload(val) {
            if (!val) return '';
            let cleaned = val.replace(DYNAMICS_ICON_REGEX, ' ').trim();
            let lines = cleaned.split(/[\r\n]+/)
                .map(l => {
                    let trimmed = l.replace(/^[•\-\*\s\u25A1\u25A0\u2022\u00A0]+/g, '').trim();
                    trimmed = trimmed.replace(/\b(calls\s*to\s*action|links|ctas(\s*and\s*links)?)\b/gi, '').trim();
                    trimmed = trimmed.replace(/^[:\-\s\t]+|[:\-\s\t]+$/g, '').trim();
                    return trimmed;
                })
                .filter(l => l && /[a-zA-Z0-9]/.test(l));
            return lines.join('\n');
        }

        const cleanedId = cleanFieldText(data.deliverable_id);
        if (cleanedId && caseNumberInput) {
            caseNumberInput.value = cleanedId;
            flashField(caseNumberInput);
            filledCount++;
        }

        const cleanedUrl = cleanFieldText(data.completed_page_url);
        if (cleanedUrl && urlInput) {
            urlInput.value = cleanedUrl;
            flashField(urlInput);
            filledCount++;
        }

        const cleanedTitle = cleanFieldText(data.title);
        if (cleanedTitle && expectedTitleInput) {
            expectedTitleInput.value = cleanedTitle;
            flashField(expectedTitleInput);
            filledCount++;
        }

        const cleanedCopy = cleanFieldText(data.completed_copy);
        if (cleanedCopy && expectedContentInput) {
            expectedContentInput.value = cleanedCopy;
            flashField(expectedContentInput);
            filledCount++;
        }

        const cleanedCtas = cleanCtaPayload(data.ctas_and_links || '');
        if (specialInstructionsInput) {
            specialInstructionsInput.value = cleanedCtas;
            if (cleanedCtas) {
                flashField(specialInstructionsInput);
                filledCount++;
            }
        }

        const cleanedDetails = cleanFieldText(data.special_instructions || '');
        if (customRulesInput) {
            customRulesInput.value = cleanedDetails;
            if (cleanedDetails) {
                flashField(customRulesInput);
                filledCount++;
            }
        }

        let cleanedPageEx = cleanFieldText(data.page_example_url || data.page_example_raw || '');
        const targetPageUrl = cleanFieldText(data.completed_page_url || (urlInput ? urlInput.value : ''));
        if (cleanedPageEx && !/^https?:\/\//i.test(cleanedPageEx)) {
            if (targetPageUrl) {
                try {
                    let u = targetPageUrl.startsWith('http') ? targetPageUrl : ('https://' + targetPageUrl);
                    let origin = new URL(u).origin;
                    let normPath = cleanedPageEx.startsWith('/') ? cleanedPageEx : ('/' + cleanedPageEx);
                    cleanedPageEx = origin + normPath;
                } catch(e) {
                    let m = targetPageUrl.match(/^(https?:\/\/[^\/\?\#]+)/i);
                    if (m) {
                        let normPath = cleanedPageEx.startsWith('/') ? cleanedPageEx : ('/' + cleanedPageEx);
                        cleanedPageEx = m[1] + normPath;
                    }
                }
            }
        }
        if (expectedPageExampleInput) {
            expectedPageExampleInput.value = cleanedPageEx;
            if (cleanedPageEx) {
                flashField(expectedPageExampleInput);
                filledCount++;
            }
        }

        window.currentDynamicsData = data;

        showDynamicsStatus(`✅ Successfully imported ${filledCount} fields from Dynamics CRM! Form is ready for scan.`, 'success');
    }

    // Auto-resolve relative page example path when user leaves or changes input
    function autoResolvePageExampleInput() {
        const pageExInp = document.getElementById('expected-page-example-input');
        const urlInp = document.getElementById('url-input');
        if (!pageExInp || !urlInp) return;
        let val = pageExInp.value.trim();
        let pageUrl = urlInp.value.trim();
        if (val && !/^https?:\/\//i.test(val) && pageUrl) {
            try {
                let u = pageUrl.startsWith('http') ? pageUrl : ('https://' + pageUrl);
                let origin = new URL(u).origin;
                let normPath = val.startsWith('/') ? val : ('/' + val);
                pageExInp.value = origin + normPath;
            } catch(e) {}
        }
    }
    const expectedPageExampleInputEl = document.getElementById('expected-page-example-input');
    if (expectedPageExampleInputEl) {
        expectedPageExampleInputEl.addEventListener('blur', autoResolvePageExampleInput);
        expectedPageExampleInputEl.addEventListener('change', autoResolvePageExampleInput);
    }

    // Dynamics CRM Import Handler
    const importDynamicsBtn = document.getElementById('import-dynamics-btn');
    const dynamicsUrlInput = document.getElementById('dynamics-url-input');
    const dynamicsStatusMsg = document.getElementById('dynamics-status-msg');

    if (importDynamicsBtn && dynamicsUrlInput) {
        importDynamicsBtn.addEventListener('click', async () => {
            const dynUrl = (dynamicsUrlInput.value || '').trim();

            importDynamicsBtn.disabled = true;
            const dynBtnText = importDynamicsBtn.querySelector('.btn-text');
            const dynLoader = importDynamicsBtn.querySelector('.loader');
            if (dynBtnText) dynBtnText.textContent = 'Loading...';
            if (dynLoader) dynLoader.style.display = 'inline-block';

            try {
                let data = null;

                if (!dynUrl) {
                    showDynamicsStatus('Fetching latest 1-Click Bookmarklet import...', 'info');
                    const res = await fetch('/api/get-latest-dynamics');
                    const resData = await res.json();
                    if (resData.success && resData.data) {
                        data = resData.data;
                    } else {
                        throw new Error('Please paste a Dynamics CRM URL or use the 1-Click Bookmarklet.');
                    }
                } else {
                    if (!dynUrl.includes('crm.dynamics.com') && !dynUrl.includes('main.aspx')) {
                        throw new Error('URL must be a Microsoft Dynamics CRM link.');
                    }
                    showDynamicsStatus('Connecting to Dynamics CRM session...', 'info');
                    const response = await fetch('/api/extract-dynamics', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ url: dynUrl })
                    });

                    if (!response.ok) {
                        const errData = await response.json().catch(() => ({}));
                        throw new Error(errData.error || `HTTP error! status: ${response.status}`);
                    }

                    data = await response.json();

                    if (data.is_relay && data.job_id) {
                        data = await pollDynamicsRelayJob(data.job_id);
                    }
                }

                if (data && (data.deliverable_id || data.title || data.completed_copy || data.completed_page_url)) {
                    if (dynUrl) {
                        data.deliverable_url = dynUrl;
                    }
                    populateFormWithDynamicsData(data);
                } else {
                    showDynamicsStatus('⚠️ Extraction completed, but no deliverable fields were found.', 'error');
                }
            } catch (err) {
                console.error('Dynamics import error:', err);
                showDynamicsStatus(`❌ ${err.message}`, 'error');
            } finally {
                importDynamicsBtn.disabled = false;
                if (dynBtnText) dynBtnText.textContent = '⚡ Auto-Fill Form';
                if (dynLoader) dynLoader.style.display = 'none';
            }
        });
    }

    async function checkLatestDynamicsImportOnLoad() {
        try {
            const res = await fetch('/api/get-latest-dynamics');
            const resData = await res.json();
            if (resData.success && resData.data) {
                const data = resData.data;
                const ageMs = Date.now() - (data.updatedAt || 0);
                if (ageMs < 30 * 60 * 1000) {
                    populateFormWithDynamicsData(data);
                }
            }
        } catch (e) {}
    }
    checkLatestDynamicsImportOnLoad();

    function showDynamicsStatus(msg, type) {
        if (!dynamicsStatusMsg) return;
        dynamicsStatusMsg.textContent = msg;
        dynamicsStatusMsg.className = `dynamics-status ${type}`;
        dynamicsStatusMsg.style.display = 'block';
    }

    function flashField(element) {
        if (!element) return;
        element.classList.remove('field-autofilled');
        void element.offsetWidth;
        element.classList.add('field-autofilled');
    }

    const form = document.getElementById('url-form');

    const input = document.getElementById('url-input');
    const submitBtn = document.getElementById('submit-btn');
    const btnText = document.querySelector('.btn-text');
    const loader = document.querySelector('.loader');

    const errorMsg = document.getElementById('error-message');
    const resultsArea = document.getElementById('results-area');
    const resultUrl = document.getElementById('result-url');
    const h1Count = document.getElementById('h1-count');
    const snippetsContainer = document.getElementById('snippets-container');

    // Global State
    let lastScanData = null;
    let currentBugs = [];

    // UI Toggles
    const toggleSeoInputs = document.getElementById('toggle-seo-inputs');
    if (toggleSeoInputs) {
        toggleSeoInputs.addEventListener('click', () => {
            const body = document.querySelector('.seo-panel-body');
            const icon = toggleSeoInputs.querySelector('.toggle-icon');
            if (body.style.display === 'none') {
                body.style.display = 'flex';
                icon.textContent = '▲';
            } else {
                body.style.display = 'none';
                icon.textContent = '▼';
            }
        });
    }

    const toggleValidLinks = document.getElementById('toggle-valid-links');
    if (toggleValidLinks) {
        toggleValidLinks.addEventListener('click', () => {
            const container = document.getElementById('valid-links-container');
            const pills = document.getElementById('links-filter-pills');
            const span = toggleValidLinks.querySelector('span');
            if (container.style.display === 'none' || container.style.display === '') {
                container.style.display = 'block';
                if (pills) pills.style.display = 'flex';
                span.textContent = '▲';
            } else {
                container.style.display = 'none';
                if (pills) pills.style.display = 'none';
                span.textContent = '▼';
            }
        });
    }

    const linksFilterPills = document.getElementById('links-filter-pills');
    if (linksFilterPills) {
        linksFilterPills.addEventListener('click', (e) => {
            const btn = e.target.closest('.link-filter-btn');
            if (!btn) return;
            linksFilterPills.querySelectorAll('.link-filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const filterType = btn.getAttribute('data-filter') || 'all';
            if (typeof window.renderAnalyzedLinksList === 'function') {
                window.renderAnalyzedLinksList(filterType);
            }
        });
    }

    const togglePageAudit = document.getElementById('toggle-page-audit');
    if (togglePageAudit) {
        togglePageAudit.addEventListener('click', () => {
            const content = document.getElementById('page-audit-content');
            const icon = togglePageAudit.querySelector('.toggle-icon');
            if (content.style.display === 'none') {
                content.style.display = 'block';
                icon.textContent = '▲';
            } else {
                content.style.display = 'none';
                icon.textContent = '▼';
            }
        });
    }

    const openComposerBtn = document.getElementById('action-open-composer');
    if (openComposerBtn) {
        openComposerBtn.addEventListener('click', (e) => {
            const currentHref = openComposerBtn.getAttribute('href');
            if (!currentHref || currentHref === '#' || currentHref.trim() === '') {
                e.preventDefault();
                const curUrl = lastScanData?.url || input.value.trim() || '';
                const enteredSite = prompt('Enter the Dealer.com Site ID for Composer (e.g. mercedesbenzofmobilemb):');
                if (enteredSite && enteredSite.trim()) {
                    const compUrl = buildComposerUrl(enteredSite.trim(), curUrl);
                    if (compUrl) {
                        window.open(compUrl, '_blank');
                    }
                }
            }
        });
    }

    const openComposerLiveBtn = document.getElementById('action-open-composer-live');
    if (openComposerLiveBtn) {
        openComposerLiveBtn.addEventListener('click', (e) => {
            const currentHref = openComposerLiveBtn.getAttribute('href');
            if (!currentHref || currentHref === '#' || currentHref.trim() === '') {
                e.preventDefault();
                const curUrl = lastScanData?.url || input.value.trim() || '';
                const enteredSite = prompt('Enter the Dealer.com Site ID for Composer (e.g. mercedesbenzofmobilemb):');
                if (enteredSite && enteredSite.trim()) {
                    const compUrl = buildComposerUrl(enteredSite.trim(), curUrl, true);
                    if (compUrl) {
                        window.open(compUrl, '_blank');
                    }
                }
            }
        });
    }

    const clearBtn = document.getElementById('clear-btn');
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            input.value = '';
            document.getElementById('case-number-input').value = '';
            document.getElementById('expected-title-input').value = '';
            document.getElementById('expected-content-input').value = '';
            document.getElementById('special-instructions-input').value = '';
            document.getElementById('custom-rules-input').value = '';
            const pageExInput = document.getElementById('expected-page-example-input');
            if (pageExInput) pageExInput.value = '';
            window.currentDynamicsData = null;
            if (resultUrl) {
                resultUrl.textContent = '';
                resultUrl.removeAttribute('href');
            }
            const draftIndicator = document.getElementById('draft-mode-indicator');
            if (draftIndicator) draftIndicator.style.display = 'none';
            const openPageBtn = document.getElementById('action-open-page');
            if (openPageBtn) openPageBtn.removeAttribute('href');
            const openDraftPageBtn = document.getElementById('action-open-draft-page');
            if (openDraftPageBtn) {
                openDraftPageBtn.style.display = 'none';
                openDraftPageBtn.removeAttribute('href');
            }
            if (openComposerBtn) {
                openComposerBtn.removeAttribute('href');
                openComposerBtn.removeAttribute('data-site-id');
                const badge = document.getElementById('composer-site-badge');
                if (badge) badge.style.display = 'none';
            }
            if (openComposerLiveBtn) {
                openComposerLiveBtn.style.display = 'none';
                openComposerLiveBtn.removeAttribute('href');
            }
            const openDeliverableBtn = document.getElementById('action-open-deliverable');
            if (openDeliverableBtn) {
                openDeliverableBtn.style.display = 'none';
                openDeliverableBtn.removeAttribute('href');
            }
            resultsArea.style.display = 'none';
            hideError();
            // Full state reset to avoid data leaking into next scan
            lastScanData = null;
            currentBugs = [];
            // Reset all dynamic cards visibility
            const cardsToHide = [
                'seo-coverage-card', 'page-example-card', 'inventory-card', 'media-audit-card',
                'rules-validation-card', 'custom-layout-rules-card', 'sitemap-card',
                'lead-form-card', 'coherence-card', 'links-card', 'bug-report-card',
                'page-audit-card'
            ];
            cardsToHide.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.display = 'none';
            });
            input.focus();
        });
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        const url = input.value.trim();
        if (!url) return;

        const caseNumber = document.getElementById('case-number-input')?.value.trim() || '';
        const expectedTitle = document.getElementById('expected-title-input')?.value.trim() || '';
        const expectedContent = document.getElementById('expected-content-input')?.value.trim() || '';
        const specialInstructions = document.getElementById('special-instructions-input')?.value.trim() || '';
        const customRules = document.getElementById('custom-rules-input')?.value.trim() || '';
        let pageExampleUrl = document.getElementById('expected-page-example-input')?.value.trim() || window.currentDynamicsData?.page_example_url || '';
        if (pageExampleUrl && !/^https?:\/\//i.test(pageExampleUrl) && url) {
            try {
                let u = url.startsWith('http') ? url : ('https://' + url);
                let origin = new URL(u).origin;
                let normPath = pageExampleUrl.startsWith('/') ? pageExampleUrl : ('/' + pageExampleUrl);
                pageExampleUrl = origin + normPath;
                const pageExInput = document.getElementById('expected-page-example-input');
                if (pageExInput) pageExInput.value = pageExampleUrl;
            } catch(e) {}
        }
        const pageExampleCmsUrl = window.currentDynamicsData?.page_example_cms_url || '';
        const pageExampleLiveUrl = window.currentDynamicsData?.page_example_live_url || '';
        const pageExampleRaw = window.currentDynamicsData?.page_example_raw || '';
        const pageExampleType = window.currentDynamicsData?.page_example_type || '';

        // Reset UI Context
        setLoading(true);
        hideError();
        resultsArea.style.display = 'none';

        try {
            const response = await fetch('/api/extract-h1', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    url: url,
                    case_number: caseNumber,
                    deliverable_url: window.currentDynamicsData?.deliverable_url || '',
                    deliverable_id: window.currentDynamicsData?.deliverable_id || caseNumber,
                    expected_title: expectedTitle,
                    expected_content: expectedContent,
                    special_instructions: specialInstructions,
                    custom_rules: customRules,
                    page_example_url: pageExampleUrl,
                    page_example_cms_url: pageExampleCmsUrl,
                    page_example_live_url: pageExampleLiveUrl,
                    page_example_raw: pageExampleRaw,
                    page_example_type: pageExampleType
                })
            });
            let data = await response.json();

            // Handle Vercel Cloud Relay mode
            if (data && data.is_relay && data.job_id) {
                data = await pollRelayJob(data.job_id);
            }

            if (!response.ok || !data || !data.success) {
                throw new Error((data && data.error) || 'An error occurred while processing the URL.');
            }

            renderResults(data);
            saveScanToHistory(data);


        } catch (error) {
            showError(error.message);
        } finally {
            setLoading(false);
        }
    });

    function setLoading(isLoading) {
        if (isLoading) {
            submitBtn.disabled = true;
            btnText.style.display = 'none';
            loader.style.display = 'inline-block';
        } else {
            submitBtn.disabled = false;
            btnText.style.display = 'inline';
            loader.style.display = 'none';
        }
    }

    function showError(message) {
        errorMsg.textContent = message;
        errorMsg.style.display = 'block';
    }

    function hideError() {
        errorMsg.style.display = 'none';
    }

    function isDraftUrl(targetUrl) {
        if (!targetUrl) return false;
        try {
            const u = targetUrl.startsWith('http') ? targetUrl : ('https://' + targetUrl);
            const search = new URL(u).search.toLowerCase();
            return search.includes('_ddcpreview') || search.includes('_preview') || search.includes('_togglebasepagecache');
        } catch(e) {
            return false;
        }
    }

    function getCleanLiveUrl(targetUrl) {
        if (!targetUrl) return targetUrl;
        try {
            const u = targetUrl.startsWith('http') ? targetUrl : ('https://' + targetUrl);
            const parsed = new URL(u);
            const params = new URLSearchParams(parsed.search);
            const keysToRemove = [];
            for (const key of params.keys()) {
                const kLow = key.toLowerCase();
                if (kLow.startsWith('_ddc') || kLow.startsWith('_togglebase') || kLow === '_preview' || kLow === '_draft') {
                    keysToRemove.push(key);
                }
            }
            keysToRemove.forEach(k => params.delete(k));
            const newQuery = params.toString();
            parsed.search = newQuery ? ('?' + newQuery) : '';
            return parsed.toString();
        } catch(e) {
            return targetUrl;
        }
    }

    function extractSiteIdFromUrl(targetUrl) {
        if (!targetUrl) return '';
        try {
            const u = targetUrl.startsWith('http') ? targetUrl : ('https://' + targetUrl);
            const host = new URL(u).hostname.toLowerCase();
            let m = host.match(/^([a-z0-9_-]+)\.(?:cms\.)?dealer\.com$/);
            if (m && !['www', 'pictures', 'images', 'assets', 'static'].includes(m[1])) return m[1];
            m = host.match(/^([a-z0-9_-]+)\.website\.dealercenter\.coxautoinc\.com$/);
            if (m) return m[1];
        } catch(e) {}
        return '';
    }

    function buildComposerUrl(siteId, pageUrl, forceLive = false) {
        if (!siteId || !pageUrl) return '';
        try {
            let u = pageUrl.startsWith('http') ? pageUrl : ('https://' + pageUrl);
            if (forceLive) {
                u = getCleanLiveUrl(u);
            }
            const parsed = new URL(u);
            let pathAndQuery = parsed.pathname + parsed.search;
            if (!pathAndQuery || pathAndQuery === '') pathAndQuery = '/';
            const encodedDeep = encodeURIComponent(pathAndQuery);
            return `https://${siteId}.website.dealercenter.coxautoinc.com/cc-website/as/${siteId}/${siteId}-admin/composer/index?lang=en_US&deeplink=${encodedDeep}&format=&__ssuMode=true#website`;
        } catch(e) {
            return '';
        }
    }

    function renderResults(data) {
        lastScanData = data;
        window.lastScanData = data;

        const isDraft = data.is_draft !== undefined ? data.is_draft : isDraftUrl(data.url);
        const cleanLiveUrl = data.clean_live_url || getCleanLiveUrl(data.url);

        // Draft mode pill in header
        const draftIndicator = document.getElementById('draft-mode-indicator');
        if (draftIndicator) {
            draftIndicator.style.display = isDraft ? 'inline-block' : 'none';
        }

        // 1. Clickable Main URL
        if (resultUrl) {
            resultUrl.textContent = data.url;
            resultUrl.href = data.url;
        }
        h1Count.textContent = data.count;

        // 2. Setup Quick Actions Bar underneath main link
        const openPageBtn = document.getElementById('action-open-page');
        const openPageBtnText = document.getElementById('open-page-btn-text');
        if (openPageBtn) {
            openPageBtn.href = isDraft ? cleanLiveUrl : data.url;
            if (openPageBtnText) {
                openPageBtnText.textContent = isDraft ? '🌐 Open Live Page' : 'Open Page';
            }
        }

        const openDraftPageBtn = document.getElementById('action-open-draft-page');
        if (openDraftPageBtn) {
            if (isDraft) {
                openDraftPageBtn.style.display = 'inline-flex';
                openDraftPageBtn.href = data.url;
            } else {
                openDraftPageBtn.style.display = 'none';
            }
        }

        const openComposerBtn = document.getElementById('action-open-composer');
        const composerBtnText = document.getElementById('composer-btn-text');
        const composerSiteBadge = document.getElementById('composer-site-badge');
        const siteId = data.site_id || 
                       data.inventory_info?.site_id || 
                       data.media_audit?.dealer_id || 
                       data.media_audit_desktop?.dealer_id || 
                       extractSiteIdFromUrl(data.url);

        // When in draft mode, primary composerUrl points directly to Draft mode editor
        const composerDraftUrl = data.composer_draft_url || (isDraft && siteId ? buildComposerUrl(siteId, data.url, false) : null);
        const composerLiveUrl = data.composer_live_url || (siteId ? buildComposerUrl(siteId, data.url, true) : null);
        const primaryComposerUrl = isDraft ? (composerDraftUrl || composerLiveUrl) : (data.composer_url || composerLiveUrl);

        if (openComposerBtn) {
            if (primaryComposerUrl) {
                openComposerBtn.href = primaryComposerUrl;
                openComposerBtn.setAttribute('data-site-id', siteId || '');
                if (composerBtnText) {
                    composerBtnText.textContent = isDraft ? '🛠️ Open Composer (Draft)' : '🛠️ Open Composer';
                }
                if (composerSiteBadge) {
                    composerSiteBadge.textContent = siteId;
                    composerSiteBadge.style.display = 'inline-block';
                }
            } else {
                openComposerBtn.href = '#';
                openComposerBtn.removeAttribute('data-site-id');
                if (composerBtnText) composerBtnText.textContent = '🛠️ Open Composer';
                if (composerSiteBadge) composerSiteBadge.style.display = 'none';
            }
        }

        // Secondary Composer Button (for Live version, visible when in draft mode)
        const openComposerLiveBtn = document.getElementById('action-open-composer-live');
        if (openComposerLiveBtn) {
            if (isDraft && composerLiveUrl) {
                openComposerLiveBtn.style.display = 'inline-flex';
                openComposerLiveBtn.href = composerLiveUrl;
                openComposerLiveBtn.setAttribute('data-site-id', siteId || '');
            } else {
                openComposerLiveBtn.style.display = 'none';
            }
        }

        // 3. Deliverable Link
        const openDeliverableBtn = document.getElementById('action-open-deliverable');
        const deliverableBtnText = document.getElementById('deliverable-btn-text');
        const delUrl = data.deliverable_url || window.currentDynamicsData?.deliverable_url || '';
        const delId = data.deliverable_id || data.case_id || window.currentDynamicsData?.deliverable_id || document.getElementById('case-number-input')?.value.trim() || '';

        if (openDeliverableBtn) {
            if (delUrl) {
                openDeliverableBtn.style.display = 'inline-flex';
                openDeliverableBtn.href = delUrl;
                if (deliverableBtnText) {
                    deliverableBtnText.textContent = delId ? `📋 Deliverable (${delId})` : '📋 Open Deliverable';
                }
            } else if (delId) {
                openDeliverableBtn.style.display = 'inline-flex';
                openDeliverableBtn.href = 'https://orgba6d8fe6.crm.dynamics.com/main.aspx?appid=df9dfe4b-95a6-ef11-8a6a-0022480c6fc8&forceUCI=1&pagetype=entitylist&etn=ddcms_campaigndeliverable&viewid=53716d02-f24b-f011-8779-00224833de88&viewType=1039';
                if (deliverableBtnText) {
                    deliverableBtnText.textContent = `📋 Deliverable (${delId})`;
                }
            } else {
                openDeliverableBtn.style.display = 'none';
            }
        }

        const statsCard = h1Count.parentElement.parentElement;
        statsCard.querySelectorAll('.h1-rule-error, .h1-mobile-badge').forEach(el => el.remove());

        const h1Mob = data.h1_mobile_comparison;
        const h1CrossDeviceOk = !h1Mob || !h1Mob.checked || h1Mob.same;
        h1Count.style.color = (data.h1_valid && h1CrossDeviceOk) ? '#bb86fc' : '#ff4d4d';

        if (!data.h1_valid && data.h1_error_msg) {
            const errorDiv = document.createElement('div');
            errorDiv.classList.add('error-msg', 'h1-rule-error');
            errorDiv.style.marginTop = '1rem';
            errorDiv.textContent = data.h1_error_msg;
            statsCard.appendChild(errorDiv);
        }

        if (h1Mob && h1Mob.checked) {
            const mobDiv = document.createElement('div');
            mobDiv.classList.add('h1-mobile-badge');
            mobDiv.style.marginTop = '0.75rem';
            mobDiv.style.padding = '0.5rem 0.8rem';
            mobDiv.style.borderRadius = '6px';
            mobDiv.style.fontSize = '0.82rem';
            if (h1Mob.same) {
                mobDiv.style.background = 'rgba(76, 175, 80, 0.1)';
                mobDiv.style.border = '1px solid rgba(76, 175, 80, 0.3)';
                mobDiv.style.color = '#81c784';
                mobDiv.innerHTML = '🟢 <strong>Desktop &amp; Mobile H1 Match</strong> (verified on <code>?_renderer=mobile</code>)';
            } else {
                mobDiv.style.background = 'rgba(255, 77, 77, 0.12)';
                mobDiv.style.border = '1px solid rgba(255, 77, 77, 0.35)';
                mobDiv.style.color = '#ff8a80';
                mobDiv.innerHTML = `🔴 <strong>Mobile H1 Discrepancy:</strong> ${escapeHTML(h1Mob.error_msg || 'Mobile H1 differs from Desktop H1')}`;
            }
            statsCard.appendChild(mobDiv);
        }

        snippetsContainer.innerHTML = '';

        if (data.count === 0) {
            const noRes = document.createElement('div');
            noRes.classList.add('snippet-card');
            noRes.innerHTML = `<div class="snippet-body" style="text-align: center; color: var(--text-muted);">No H1 tags found on Desktop view.</div>`;
            snippetsContainer.appendChild(noRes);
        } else {
            data.h1_snippets.forEach((snippet, index) => {
                const card = document.createElement('div');
                card.classList.add('snippet-card');

                const escapedSnippet = escapeHTML(snippet);

                card.innerHTML = `
                    <div class="snippet-header">
                        <span>💻 Desktop H1 Tag #${index + 1}</span>
                        <button class="copy-btn" onclick="copyToClipboard(this)">Copy</button>
                    </div>
                    <div class="snippet-body">
                        <code>${escapedSnippet}</code>
                    </div>
                `;
                snippetsContainer.appendChild(card);
            });
        }

        if (h1Mob && h1Mob.checked && !h1Mob.same && Array.isArray(h1Mob.mobile_snippets) && h1Mob.mobile_snippets.length > 0) {
            h1Mob.mobile_snippets.forEach((mSnippet, mIdx) => {
                const mCard = document.createElement('div');
                mCard.classList.add('snippet-card');
                mCard.style.borderLeft = '3px solid #ff5252';
                mCard.innerHTML = `
                    <div class="snippet-header">
                        <span style="color:#ff8a80;">📱 Mobile H1 Tag #${mIdx + 1} (Discrepancy)</span>
                        <button class="copy-btn" onclick="copyToClipboard(this)">Copy</button>
                    </div>
                    <div class="snippet-body">
                        <code>${escapeHTML(mSnippet)}</code>
                    </div>
                `;
                snippetsContainer.appendChild(mCard);
            });
        }

        // SEO Coverage Logic
        const seoCard = document.getElementById('seo-coverage-card');
        if (data.title_match || data.seo_coverage !== undefined) {
            seoCard.style.display = 'block';

            // Title logic
            const tm = document.getElementById('title-match-status');
            if (data.title_match) {
                if (data.title_match.status === 'success') {
                    tm.textContent = 'Matches Found H1';
                    tm.style.color = '#4caf50';
                } else if (data.title_match.status === 'not_found') {
                    tm.textContent = 'Not Found in H1 elements';
                    tm.style.color = '#ff4d4d';
                } else if (data.title_match.status === 'no_input') {
                    tm.textContent = 'Not provided by user';
                    tm.style.color = 'var(--text-muted)';
                }
            }

            // Helper: render one coverage bar + missing chunks
            function renderCoverage(cov, missingChunks, barFillId, txtId, explId, missingContainerId, missingListId) {
                const fill = document.getElementById(barFillId);
                const txt = document.getElementById(txtId);
                const expl = document.getElementById(explId);
                const missingContainer = document.getElementById(missingContainerId);
                const missingList = document.getElementById(missingListId);
                
                if (!fill || !txt || !expl) return;

                if (cov === null || cov === undefined || cov === -1) {
                    txt.textContent = cov === -1 ? 'N/A' : '-';
                    fill.style.width = '0%';
                    fill.style.background = '#454e59';
                    txt.style.color = 'var(--text-muted)';
                    expl.textContent = 'No SEO text supplied.';
                    if (missingContainer) missingContainer.style.display = 'none';
                    if (missingList) missingList.innerHTML = '';
                    return;
                }

                txt.textContent = `${cov}%`;
                setTimeout(() => { fill.style.width = `${cov}%`; }, 300);

                if (cov > 80) {
                    fill.style.background = '#4caf50';
                    txt.style.color = '#4caf50';
                    expl.textContent = 'Great! Most of the content supplied exists on the page.';
                } else if (cov > 40) {
                    fill.style.background = '#ffeb3b';
                    txt.style.color = '#ffeb3b';
                    expl.textContent = 'Partial match. Some paragraphs or sentences might be missing.';
                } else {
                    fill.style.background = '#ff4d4d';
                    txt.style.color = '#ff4d4d';
                    expl.textContent = 'Low coverage. The text does not appear to be included substantially on the page.';
                }

                // Use the variables already declared at the top of the function
                if (missingContainer && missingList) {
                    if (missingChunks && missingChunks.length > 0 && cov < 100) {
                        missingContainer.style.display = 'block';
                        missingList.innerHTML = '';
                        missingChunks.forEach(chunk => {
                            const li = document.createElement('li');

                            let chunkHtml = '';
                            if (Array.isArray(chunk)) {
                                chunk.forEach(token => {
                                    if (token.status === 'found') {
                                        chunkHtml += `<span style="color: #4caf50;">${escapeHTML(token.text)}</span> `;
                                    } else {
                                        chunkHtml += `<span style="color: #ff7b72; font-weight: 600; background: rgba(255, 123, 114, 0.1); padding: 0 2px; border-radius: 3px;">${escapeHTML(token.text)}</span> `;
                                    }
                                });
                            } else {
                                chunkHtml = escapeHTML(chunk);
                            }

                            li.innerHTML = `<span class="missing-bullet">⚠</span> ${chunkHtml}`;
                            missingList.appendChild(li);
                        });
                    } else {
                        missingContainer.style.display = 'none';
                    }
                }
            }

            // Desktop
            renderCoverage(
                data.seo_coverage,
                data.seo_missing_chunks,
                'coverage-bar-fill', 'coverage-percentage-text', 'coverage-explanation',
                'missing-chunks-container', 'missing-chunks-list'
            );
            // Mobile
            renderCoverage(
                data.seo_coverage_mobile,
                data.seo_missing_chunks_mobile,
                'coverage-bar-fill-mobile', 'coverage-percentage-text-mobile', 'coverage-explanation-mobile',
                'missing-chunks-container-mobile', 'missing-chunks-list-mobile'
            );
        } else {
            if (seoCard) seoCard.style.display = 'none';
        }

        // Page Example Rendering Logic (between Content Coverage and Inventory Validation)
        function renderPageExample(data) {
            const card = document.getElementById('page-example-card');
            if (!card) return;

            const mainLink = document.getElementById('page-example-main-link');
            const openBtn = document.getElementById('open-page-example-btn');
            const copyBtn = document.getElementById('copy-page-example-btn');
            const typeTag = document.getElementById('page-example-type-tag');

            const formInputVal = document.getElementById('expected-page-example-input')?.value.trim() || '';
            const dyn = window.currentDynamicsData || {};

            let primaryUrl = data.page_example_url || formInputVal || dyn.page_example_url || '';
            const targetPageUrl = data.url || document.getElementById('url-input')?.value.trim() || dyn.completed_page_url || '';

            if (primaryUrl && !/^https?:\/\//i.test(primaryUrl) && targetPageUrl) {
                try {
                    let u = targetPageUrl.startsWith('http') ? targetPageUrl : ('https://' + targetPageUrl);
                    let origin = new URL(u).origin;
                    let normPath = primaryUrl.startsWith('/') ? primaryUrl : ('/' + primaryUrl);
                    primaryUrl = origin + normPath;
                } catch(e) {}
            }

            if (!primaryUrl) {
                card.style.display = 'none';
                return;
            }

            function formatHref(u) {
                if (!u) return '#';
                if (!u.startsWith('http://') && !u.startsWith('https://')) return 'https://' + u;
                return u;
            }

            card.style.display = 'block';

            if (mainLink) {
                mainLink.href = formatHref(primaryUrl);
                mainLink.textContent = primaryUrl;
            }
            if (openBtn) {
                openBtn.href = formatHref(primaryUrl);
            }
            if (copyBtn) {
                copyBtn.onclick = () => {
                    navigator.clipboard.writeText(primaryUrl);
                    const orig = copyBtn.textContent;
                    copyBtn.textContent = '✅ Copied!';
                    setTimeout(() => { copyBtn.textContent = orig; }, 1500);
                };
            }

            if (typeTag) {
                typeTag.textContent = '🌐 Reference URL';
                typeTag.style.color = '#38bdf8';
            }
        }
        renderPageExample(data);

        // Inventory Validation Logic
        const invCard = document.getElementById('inventory-card');
        const invStatus = document.getElementById('inventory-status-badge');
        const invPageCount = document.getElementById('inventory-page-count');
        const invFilterCount = document.getElementById('inventory-filter-count');
        const invFilterLink = document.getElementById('inventory-filter-link');
        const invLayout = document.getElementById('inventory-layout');
        const invBreadcrumbs = document.getElementById('inventory-breadcrumbs');

        if (data.inventory_info) {
            invCard.style.display = 'block';
            const info = data.inventory_info;

            // 1. Render Source Badge (Transparency on Token usage)
            let sourceHTML = '';
            if (info.source === 'database_hit') {
                sourceHTML = '<span class="source-badge db-hit" title="Matched from Patterns Database">🗄️ Pattern DB Match</span>';
            } else if (info.source === 'local_match') {
                sourceHTML = '<span class="source-badge local-hit" title="Matched by Local Python Engine (0 tokens)">⚡ Local Inference</span>';
            } else if (info.source === 'ai_inference') {
                sourceHTML = '<span class="source-badge ai-pred" title="Predicted by AI learning">🤖 AI Prediction</span>';
            } else if (info.source === 'manual_correction') {
                sourceHTML = '<span class="source-badge" style="background: #e65100; color: #fff; padding: 2px 6px; border-radius: 4px; font-size: 0.75rem;" title="Learned from manual correction">✍️ Manual Correction</span>';
            }

            const titleEl = invCard.querySelector('h2');
            if (titleEl) {
                // Keep the icon, add source badge next to it
                titleEl.innerHTML = `<span style="font-size: 1.2rem;">🚗</span> Inventory Validation ${sourceHTML}`;
            }

            // Dynamic Layout & Breadcrumbs display
            const lbRow = document.getElementById('layout-breadcrumbs-row');
            const reqLayout = info.requires_layout_ui;
            const reqBreadcrumbs = info.requires_breadcrumb_ui;

            if (reqLayout || reqBreadcrumbs) {
                if (lbRow) lbRow.style.display = 'flex';
                
                if (reqLayout && invLayout) {
                    invLayout.textContent = info.layout || 'Unknown';
                    invLayout.style.display = 'inline-block';
                } else if (invLayout) {
                    invLayout.style.display = 'none';
                }
                
                if (reqBreadcrumbs && invBreadcrumbs) {
                    const hasBc = data.breadcrumbs_info && data.breadcrumbs_info.present;
                    invBreadcrumbs.textContent = hasBc ? 'Breadcrumbs: Found ✅' : 'Breadcrumbs: Missing ❌';
                    invBreadcrumbs.style.display = 'inline-block';
                } else if (invBreadcrumbs) {
                    invBreadcrumbs.style.display = 'none';
                }
            } else {
                if (lbRow) lbRow.style.display = 'none';
            }

            if (info.page_count !== undefined) {
                invPageCount.textContent = info.page_count;
                invFilterCount.textContent = info.filter_count || '-';

                // Config links logic
                const generateConfigLinks = (siteId, configIds) => {
                    if (!siteId || !configIds || configIds.length === 0) return '';
                    let links = configIds.map(id => {
                        let cleanId = id.startsWith('auto-') ? id.substring(5) : id;
                        let url = `https://apps.dealercenter.coxautoinc.com/landing/dealer/${siteId}/dashboard/websiteInventoryConfigs/${cleanId}`;
                        return `<a href="${url}" target="_blank" title="Open Inventory Config" style="color: #64b5f6; margin-left: 5px; text-decoration: none;">${id}</a>`;
                    });
                    return `<span style="color: var(--text-muted);">Configs:</span> ` + links.join(', ');
                };

                const currentConfigsEl = document.getElementById('inv-current-configs');
                if (currentConfigsEl) {
                    if (info.config_ids && info.config_ids.length > 0 && info.site_id) {
                        currentConfigsEl.innerHTML = generateConfigLinks(info.site_id, info.config_ids);
                        currentConfigsEl.style.display = 'block';
                    } else {
                        currentConfigsEl.style.display = 'none';
                    }
                }

                const targetConfigsEl = document.getElementById('inv-target-configs');
                if (targetConfigsEl) {
                    if (info.target_config_ids && info.target_config_ids.length > 0 && info.target_site_id) {
                        targetConfigsEl.innerHTML = generateConfigLinks(info.target_site_id, info.target_config_ids);
                        targetConfigsEl.style.display = 'block';
                    } else {
                        targetConfigsEl.style.display = 'none';
                    }
                }

                const invActions = document.getElementById('inventory-actions');
                invActions.innerHTML = '';

                if (info.filter_url) {
                    const baseOrigin = (info.canonical_domain ? `https://${info.canonical_domain}` : null) || (data.canonical_domain ? `https://${data.canonical_domain}` : null) || data.clean_live_url || data.url;
                    if (info.filter_url.startsWith('SUM:')) {
                        invFilterLink.textContent = 'Multi-link Sum';
                        const urls = info.filter_url.replace('SUM:', '').split('|');
                        urls.forEach((u, idx) => {
                            const path = u.trim();
                            const btn = document.createElement('a');
                            btn.className = 'inventory-btn';
                            btn.target = '_blank';
                            btn.href = baseOrigin ? (new URL(path, baseOrigin)).href : '#';
                            btn.innerHTML = `<span>Page ${idx + 1}</span> ↗`;
                            invActions.appendChild(btn);
                        });
                    } else {
                        invFilterLink.textContent = info.filter_url;
                        invFilterLink.href = baseOrigin ? (new URL(info.filter_url, baseOrigin)).href : '#';

                        const btn = document.createElement('a');
                        btn.className = 'inventory-btn';
                        btn.target = '_blank';
                        btn.href = invFilterLink.href;
                        btn.innerHTML = `<span>View Target</span> ↗`;
                        invActions.appendChild(btn);
                    }
                } else {
                    invFilterLink.textContent = '-';
                    invFilterLink.removeAttribute('href');
                }
            }

            // 2. Render Status Badge
            if (info.status === 'match') {
                invStatus.textContent = 'Matched ✅';
                invStatus.style.color = '#4caf50';
                invCard.style.borderLeftColor = '#4caf50';
            } else if (info.status === 'mismatch') {
                invStatus.textContent = 'Mismatch ❌';
                invStatus.style.color = '#ff4d4d';
                invCard.style.borderLeftColor = '#ff4d4d';
            } else if (info.status === 'no_local_widget') {
                invStatus.textContent = 'No Local Widget ℹ️';
                invStatus.style.color = '#94a3b8';
                invCard.style.borderLeftColor = '#94a3b8';
            } else if (info.status === 'informational') {
                invStatus.textContent = 'Informational Page 📄';
                invStatus.style.color = '#4caf50';
                invCard.style.borderLeftColor = '#4caf50';
            } else if (info.status === 'not_found' || info.status === 'none') {
                invStatus.textContent = 'Filter Not Found ⚠️';
                invStatus.style.color = '#94a3b8';
                invCard.style.borderLeftColor = '#454e59';
            } else if (info.status === 'error') {
                invStatus.textContent = 'System Error ❗';
                invStatus.style.color = '#ff4d4d';
                invCard.style.borderLeftColor = '#ff4d4d';
            } else {
                invStatus.textContent = 'Manual Review Needed ⚠️';
                invStatus.style.color = '#ffeb3b';
                invCard.style.borderLeftColor = '#ffeb3b';
            }
        } else {
            if (invCard) invCard.style.display = 'none';
        }

        // Media Library Audit Logic (Dual Space)


        const mediaCard = document.getElementById('media-audit-card');
        const mediaBadge = document.getElementById('media-audit-badge');
        const contentImgsAuditDesktop = Array.isArray(data.content_images_audit) ? data.content_images_audit : [];
        const contentImgsAuditMobile = Array.isArray(data.content_images_audit_mobile) ? data.content_images_audit_mobile : [];
        const hasAltTitleFailures = contentImgsAuditDesktop.some(ci => ci.status === 'fail') || contentImgsAuditMobile.some(ci => ci.status === 'fail');

        if ((data.media_audit_desktop || contentImgsAuditDesktop.length > 0 || contentImgsAuditMobile.length > 0) && mediaCard) {
            mediaCard.style.display = 'block';

            const buildContentAltTitleTable = (auditList, showHarvest = false, viewLabel = 'Desktop') => {
                let harvestBanner = '';
                if (showHarvest && data.image_harvest && data.image_harvest.status === 'success' && data.image_harvest.harvested_count > 0) {
                    const hMake = (data.image_harvest.make && data.image_harvest.make !== 'unknown') ? data.image_harvest.make : '';
                    const hModel = (data.image_harvest.model && data.image_harvest.model !== 'unknown') ? data.image_harvest.model : '';
                    const vehTag = [hMake, hModel].filter(Boolean).join(' ') || 'General';
                    harvestBanner = `<div style="margin-top: 0.9rem; padding: 0.55rem 0.8rem; border-radius: 6px; background: rgba(79,195,247,0.08); border: 1px solid rgba(79,195,247,0.25); font-size: 0.8rem; color: #81d4fa; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap;">
                        <span>📸 <strong>Image Bank Harvester:</strong> ${data.image_harvest.harvested_count} image${data.image_harvest.harvested_count !== 1 ? 's' : ''} collected &amp; indexed</span>
                        <span style="background: rgba(0,0,0,0.35); padding: 2px 8px; border-radius: 10px; font-size: 0.74rem; color: #e1f5fe;">${escapeHTML(vehTag)}</span>
                    </div>`;
                }

                if (!auditList || auditList.length === 0) {
                    return harvestBanner + `<div style="margin-top: 1rem; padding: 0.7rem 0.9rem; border-radius: 6px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.07); font-size: 0.82rem; color: var(--text-muted);">
                        ℹ️ No inline <code>&lt;img&gt;</code> tags detected inside ${escapeHTML(viewLabel)} content blocks (section/widget background images are exempt from ALT/TITLE rules).
                    </div>`;
                }

                const failCount = auditList.filter(ci => ci.status === 'fail').length;
                const hdrSummary = failCount === 0
                    ? `<span style="color: #4caf50; font-weight: 600;">✅ ${auditList.length}/${auditList.length} Valid</span>`
                    : `<span style="color: #ff5252; font-weight: 600;">❌ ${failCount} of ${auditList.length} Failed QA Guidelines</span>`;

                let tbl = harvestBanner + `
                    <div style="margin-top: 1.2rem; padding-top: 1rem; border-top: 1px solid rgba(255,255,255,0.1);">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.65rem; flex-wrap: wrap; gap: 0.5rem;">
                            <h4 style="margin: 0; font-size: 0.92rem; color: #fff;">🖼️ ${escapeHTML(viewLabel)} Content Images ALT &amp; TITLE Audit</h4>
                            <div style="font-size: 0.8rem;">${hdrSummary}</div>
                        </div>
                        <div style="overflow-x: auto; border-radius: 6px; border: 1px solid rgba(255,255,255,0.1);">
                            <table style="width: 100%; border-collapse: collapse; font-size: 0.8rem; text-align: left;">
                                <thead>
                                    <tr style="background: rgba(255,255,255,0.05); color: #aaa; text-transform: uppercase; font-size: 0.72rem; letter-spacing: 0.04em;">
                                        <th style="padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.08);">Image</th>
                                        <th style="padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.08);">ALT (&lt;125 chars)</th>
                                        <th style="padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.08);">TITLE (Short &amp; Distinct)</th>
                                        <th style="padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.08); text-align: center;">QA</th>
                                    </tr>
                                </thead>
                                <tbody>`;

                auditList.forEach(ci => {
                    const imgSrc = ci.src ? (ci.src.startsWith('//') ? 'https:' + ci.src : ci.src) : '';
                    const altBad = !ci.alt_ok || ci.is_duplicate;
                    const titleBad = !ci.title_ok || ci.is_duplicate;
                    const altColor = altBad ? '#ff6b6b' : '#4caf50';
                    const titleColor = titleBad ? '#ff6b6b' : '#4caf50';

                    const altErrList = [...(ci.alt_reasons || [])];
                    if (ci.is_duplicate) altErrList.push('Duplicated with TITLE');
                    const titleErrList = [...(ci.title_reasons || [])];
                    if (ci.is_duplicate) titleErrList.push('Duplicated with ALT');

                    tbl += `
                        <tr style="border-bottom: 1px solid rgba(255,255,255,0.06); background: ${ci.status === 'fail' ? 'rgba(255,77,77,0.05)' : 'transparent'};">
                            <td style="padding: 8px 10px; vertical-align: top; width: 72px;">
                                ${imgSrc ? `<a href="${escapeHTML(imgSrc)}" target="_blank" rel="noreferrer" title="Widget: ${escapeHTML(ci.widget || 'Content')}">
                                    <img src="${escapeHTML(imgSrc)}" style="width: 52px; height: 40px; object-fit: cover; border-radius: 4px; background: #111; border: 1px solid rgba(255,255,255,0.15);" onerror="this.style.display='none'">
                                </a>` : '<span style="color:#666;">N/A</span>'}
                                <div style="font-size: 0.68rem; color: #888; margin-top: 2px; max-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHTML(ci.widget || 'Content')}">${escapeHTML(ci.widget || 'Content')}</div>
                            </td>
                            <td style="padding: 8px 10px; vertical-align: top; word-break: break-word;">
                                <div style="color: ${altColor}; font-weight: 600;">${ci.alt ? escapeHTML(ci.alt) : '<em>MISSING</em>'}</div>
                                ${ci.alt ? `<div style="font-size: 0.7rem; color: #888; margin-top: 2px;">${ci.alt.length}/125 chars</div>` : ''}
                                ${altErrList.length > 0 ? `<div style="font-size: 0.72rem; color: #ff8a80; margin-top: 3px;">⚠️ ${escapeHTML(altErrList.join(' • '))}</div>` : ''}
                            </td>
                            <td style="padding: 8px 10px; vertical-align: top; word-break: break-word;">
                                <div style="color: ${titleColor}; font-weight: 600;">${ci.title ? escapeHTML(ci.title) : '<em>MISSING</em>'}</div>
                                ${titleErrList.length > 0 ? `<div style="font-size: 0.72rem; color: #ff8a80; margin-top: 3px;">⚠️ ${escapeHTML(titleErrList.join(' • '))}</div>` : ''}
                            </td>
                            <td style="padding: 8px 10px; vertical-align: middle; text-align: center; white-space: nowrap;">
                                ${ci.status === 'pass'
                                    ? '<span style="background: rgba(76,175,80,0.15); color: #4caf50; padding: 2px 7px; border-radius: 10px; font-weight: 700; font-size: 0.72rem;">PASS</span>'
                                    : '<span style="background: rgba(255,77,77,0.18); color: #ff5252; padding: 2px 7px; border-radius: 10px; font-weight: 700; font-size: 0.72rem;">FAIL</span>'}
                            </td>
                        </tr>`;
                });

                tbl += `</tbody></table></div></div>`;
                return tbl;
            };

            const contentTableDesktopHtml = buildContentAltTitleTable(contentImgsAuditDesktop, true, 'Desktop');
            const contentTableMobileHtml = buildContentAltTitleTable(contentImgsAuditMobile, false, 'Mobile');

            const renderAuditSpace = (ma, containerId, dealerIdId, galleryId, extraTableHtml = '') => {
                const container = document.getElementById(containerId);
                const dealerElem = document.getElementById(dealerIdId);
                if (!container) return;

                if (dealerElem) {
                    if (ma && ma.dealer_id) {
                        dealerElem.textContent = `Dealer Account ID: ${ma.dealer_id}`;
                    } else {
                        dealerElem.textContent = 'Dealer Account ID: Not detected';
                    }
                }

                let analyzedList = Array.isArray(ma && ma.analyzed_images) ? [...ma.analyzed_images] : [];
                // If Media Library audit skipped global/dbcreative assets (resulting in 0 thumbnails)
                // while Image Bank Harvester collected page images, display those harvested images too
                // so the QA engineer always sees the actual visual images (green = OK, red = issue).
                const isDesktopSpace = containerId.includes('desktop');
                if (analyzedList.length === 0 && isDesktopSpace && data.image_harvest && Array.isArray(data.image_harvest.harvested_assets) && data.image_harvest.harvested_assets.length > 0) {
                    const seenH = new Set();
                    data.image_harvest.harvested_assets.forEach(ha => {
                        const hUrl = (ha.image_url || ha.url || '').trim();
                        if (hUrl && !seenH.has(hUrl)) {
                            seenH.add(hUrl);
                            analyzedList.push({
                                src: hUrl,
                                type: 'harvested',
                                widget: ha.section_title || ha.category || 'Page Image'
                            });
                        }
                    });
                }

                let analyzedCount = analyzedList.length;
                let summaryText = analyzedCount > 0 ? `<p style="color: var(--text-muted); font-size: 0.85rem; margin-bottom: 0.6rem;">Analyzed ${analyzedCount} page media asset${analyzedCount !== 1 ? 's' : ''}.</p>` : '';

                let galleryHtml = '';
                if (analyzedCount > 0) {
                    const offendingSet = new Set(((ma && ma.offending_images) || []).map(o => o.src));
                    const contentFailSet = new Set(
                        (isDesktopSpace ? contentImgsAuditDesktop : contentImgsAuditMobile)
                            .filter(ci => ci.status === 'fail' && ci.src)
                            .map(ci => ci.src.split('?')[0])
                    );

                    galleryHtml = `<div style="margin-top: 0.85rem; margin-bottom: 0.9rem;">
                        <h4 style="margin: 0 0 0.65rem 0; font-size: 0.88rem; color: #ddd; cursor: pointer; display: flex; align-items: center; gap: 0.45rem;" onclick="const g = document.getElementById('${galleryId}'); const isHidden = g.style.display === 'none'; g.style.display = isHidden ? 'flex' : 'none'; this.querySelector('span').textContent = isHidden ? '▼' : '▶';">
                            <span>▼</span> Analyzed Images (${analyzedCount})
                        </h4>
                        <div id="${galleryId}" style="display: flex; flex-wrap: wrap; gap: 0.7rem;">`;

                    analyzedList.forEach(img => {
                        const fullSrc = img.src.startsWith('//') ? 'https:' + img.src : img.src;
                        const cleanSrc = img.src.split('?')[0];
                        const isOffending = offendingSet.has(img.src) || offendingSet.has(cleanSrc);
                        const isContentFail = contentFailSet.has(cleanSrc);
                        const isBad = isOffending || isContentFail;
                        const borderCol = isBad ? '#ff4d4d' : '#4caf50';
                        const statusTitle = isOffending
                            ? 'Not in Dealer Media Library'
                            : (isContentFail ? 'Invalid ALT/TITLE attribute' : 'OK');
                        galleryHtml += `
                            <div style="position: relative; width: 72px; height: 72px; border-radius: 6px; overflow: hidden; border: 2px solid ${borderCol}; background: #1a1a2e; box-shadow: 0 0 0 1px ${isBad ? 'rgba(255,77,77,0.25)' : 'rgba(76,175,80,0.2)'};" title="${escapeHTML(statusTitle)} | Widget: ${escapeHTML(img.widget || 'Unknown')}">
                                <a href="${escapeHTML(fullSrc)}" target="_blank" rel="noreferrer" style="display:block; width:100%; height:100%;">
                                    <img src="${escapeHTML(fullSrc)}" style="width: 100%; height: 100%; object-fit: cover;" onerror="this.style.display='none'">
                                </a>
                                ${isBad ? '<div style="position: absolute; top: 0; right: 0; background: #ff4d4d; color: white; font-size: 10px; padding: 1px 4px; border-bottom-left-radius: 4px; font-weight: bold;">❌</div>' : '<div style="position: absolute; bottom: 0; right: 0; background: rgba(76,175,80,0.9); color: white; font-size: 9px; padding: 0 3px; border-top-left-radius: 4px; font-weight: bold;">✓</div>'}
                            </div>
                        `;
                    });
                    galleryHtml += `</div></div>`;
                }

                const extraHtml = extraTableHtml || '';

                if (ma && ma.status === 'pass') {
                    container.innerHTML = summaryText + '<p style="color: #4caf50; margin: 0.4rem 0 0.6rem 0;">✅ All content images are hosted in the dealer\'s Media Library.</p>' + galleryHtml + extraHtml;
                } else if (ma && ma.status === 'fail') {
                    const offCount = ma.offending_images.length;
                    let html = summaryText + `<p style="color: #ff4d4d; margin-bottom: 0.8rem;">⚠️ ${offCount} image${offCount > 1 ? 's' : ''} found that ${offCount > 1 ? 'are' : 'is'} not hosted in the Dealer's Media Library.</p>`;
                    html += galleryHtml;
                    html += `<div style="display: flex; flex-direction: column; gap: 0.8rem;">`;
                    ma.offending_images.forEach(off => {
                        html += `
                            <div style="background: rgba(255,255,255,0.03); padding: 0.8rem; border-radius: 6px; border-left: 3px solid #ff4d4d;">
                                <div style="font-size: 0.85rem; margin-bottom: 0.4rem; color: #ff7b72;">${escapeHTML(off.widget)}</div>
                                <div style="display: flex; gap: 10px; align-items: center;">
                                    <img src="${off.src}" style="width: 50px; height: 50px; border-radius: 4px; object-fit: cover; background: #000;">
                                    <a href="${off.src}" target="_blank" style="font-size: 0.75rem; color: #8b949e; word-break: break-all;">${off.src}</a>
                                </div>
                            </div>
                        `;
                    });
                    html += `</div>` + extraHtml;
                    container.innerHTML = html;
                } else if (ma && ma.status === 'no_id') {
                    container.innerHTML = '<p style="color: var(--text-muted);">Could not detect Dealer Account ID on this page. Library check skipped.</p>' + galleryHtml + extraHtml;
                } else {
                    container.innerHTML = '<p style="color: var(--text-muted);">Media library check skipped or not applicable for this page.</p>' + galleryHtml + extraHtml;
                }
            };

            renderAuditSpace(data.media_audit_desktop, 'media-audit-container-desktop', 'media-audit-dealer-id-desktop', 'media-gallery-desktop', contentTableDesktopHtml);
            renderAuditSpace(data.media_audit_mobile, 'media-audit-container-mobile', 'media-audit-dealer-id-mobile', 'media-gallery-mobile', contentTableMobileHtml);

            // Combined Badge (Media Library + Content ALT/TITLE across Desktop & Mobile)
            const dStatus = data.media_audit_desktop ? data.media_audit_desktop.status : 'skipped';
            const mStatus = data.media_audit_mobile ? data.media_audit_mobile.status : 'skipped';
            const libFail = (dStatus === 'fail' || mStatus === 'fail');

            if (libFail && hasAltTitleFailures) {
                mediaBadge.textContent = 'Library + ALT/Title Issues ❌';
                mediaBadge.style.color = '#ff4d4d';
                mediaCard.style.borderLeftColor = '#ff4d4d';
            } else if (libFail) {
                mediaBadge.textContent = 'Library Mismatch ❌';
                mediaBadge.style.color = '#ff4d4d';
                mediaCard.style.borderLeftColor = '#ff4d4d';
            } else if (hasAltTitleFailures) {
                mediaBadge.textContent = 'ALT / Title Issues ❌';
                mediaBadge.style.color = '#ff4d4d';
                mediaCard.style.borderLeftColor = '#ff4d4d';
            } else if ((dStatus === 'pass' && mStatus === 'pass') || contentImgsAuditDesktop.length > 0 || contentImgsAuditMobile.length > 0) {
                mediaBadge.textContent = 'All Images OK ✅';
                mediaBadge.style.color = '#4caf50';
                mediaCard.style.borderLeftColor = '#4caf50';
            } else {
                mediaBadge.textContent = 'Audited 📋';
                mediaBadge.style.color = 'var(--text-muted)';
            }
        } else {
            if (mediaCard) mediaCard.style.display = 'none';
        }


        const rulesCard = document.getElementById('rules-validation-card');
        const rulesStatus = document.getElementById('rules-status-badge');
        const rulesContainer = document.getElementById('rules-container');

        if (data.cta_evaluations && data.cta_evaluations.length > 0) {
            rulesCard.style.display = 'block';

            const evals = data.cta_evaluations;
            const hasErrors = evals.some(e => e.status === 'error');

            if (!hasErrors) {
                rulesStatus.textContent = 'All Found ✅';
                rulesStatus.style.color = '#4caf50';
                rulesCard.style.borderLeftColor = '#4caf50';
            } else {
                rulesStatus.textContent = 'Missing CTAs ❌';
                rulesStatus.style.color = '#ff4d4d';
                rulesCard.style.borderLeftColor = '#ff4d4d';
            }

            // Consolidate duplicates if present (e.g. from historical data or re-evaluation)
            const consolidatedEvals = [];
            const seenEvals = new Map();
            (evals || []).forEach(item => {
                let key = (item.found_href || item.original || '').trim().toLowerCase();
                try {
                    if (key.startsWith('http')) key = new URL(key).pathname.toLowerCase().replace(/\/$/, '');
                } catch(e) {}
                key = key.replace(/\/$/, '');
                if (!key) key = (item.original || '').trim().toLowerCase();

                if (seenEvals.has(key)) {
                    const existing = seenEvals.get(key);
                    existing.repeat_count = (existing.repeat_count || 1) + (item.repeat_count || 1);
                } else {
                    const copy = { ...item, repeat_count: item.repeat_count || 1 };
                    seenEvals.set(key, copy);
                    consolidatedEvals.push(copy);
                }
            });

            let html = '<ul style="list-style:none; padding:0; margin:0;">';
            consolidatedEvals.forEach(c => {
                const isSuccess = c.status === 'success';
                const hasCoherenceWarn = isSuccess && c.coherence_warning;
                const repeatCount = (c.repeat_count && c.repeat_count > 1) ? c.repeat_count : 1;
                const repeatBadge = repeatCount > 1 
                    ? `<span class="badge-repeat" style="display:inline-flex; align-items:center; gap:3px; font-size:0.73rem; font-weight:600; background:rgba(56, 189, 248, 0.12); border:1px solid rgba(56, 189, 248, 0.35); border-radius:6px; padding:1px 7px; margin-left:8px; color:#38bdf8; vertical-align:middle;" title="Solicitado ${repeatCount} veces en el request">🔁 Repetido ×${repeatCount}</span>` 
                    : '';

                let icon, color, msg, subMsg;
                if (isSuccess && !hasCoherenceWarn) {
                    icon = '✅'; color = '#4caf50';
                    msg = `Found CTA for "${escapeHTML(c.original)}"${repeatBadge}`;
                    const foundText = c.found_text ? ` → Linked text: "${escapeHTML(c.found_text)}"` : '';
                    subMsg = `Resolved URL: ${escapeHTML(c.found_href || 'N/A')}${foundText}`;
                } else if (isSuccess && hasCoherenceWarn) {
                    icon = '⚠️'; color = '#ffb74d';
                    msg = `Path found for "${escapeHTML(c.original)}"${repeatBadge} but link text may be incoherent`;
                    subMsg = `${escapeHTML(c.coherence_warning)} — Resolved URL: ${escapeHTML(c.found_href || 'N/A')}, Actual text: "${escapeHTML(c.found_text || '')}"`;
                } else {
                    icon = '❌'; color = '#ff7b72';
                    msg = `Could not find CTA matching "${escapeHTML(c.original)}"${repeatBadge}`;
                    subMsg = `Please check if it exists on the page.`;
                }


                html += `
                    <li style="margin-bottom:0.8rem; display:flex; align-items:flex-start; gap:0.6rem;">
                        <span style="font-size:1rem;">${icon}</span>
                        <div>
                            <div style="font-size:0.85rem; font-weight:600; color:${color};">${msg}</div>
                            <div style="font-size:0.8rem; color:var(--text-muted);">${subMsg}</div>
                        </div>
                    </li>
                `;
            });
            html += '</ul>';
            rulesContainer.innerHTML = html;
        } else {
            if (rulesCard) rulesCard.style.display = 'none';
        }

        const layoutRulesCard = document.getElementById('custom-layout-rules-card');
        const layoutRulesStatus = document.getElementById('custom-layout-status-badge');
        const layoutRulesContainer = document.getElementById('custom-layout-rules-container');

        if (data.custom_layout_evaluations && data.custom_layout_evaluations.length > 0) {
            layoutRulesCard.style.display = 'block';

            const evals = data.custom_layout_evaluations;
            const hasErrors = evals.some(e => e.status === 'error');
            const hasManual = evals.some(e => e.status === 'manual_review');

            if (hasErrors) {
                layoutRulesStatus.textContent = 'Missing Layout / Rules ❌';
                layoutRulesStatus.style.color = '#ff4d4d';
                layoutRulesCard.style.borderLeftColor = '#ff4d4d';
            } else if (hasManual) {
                layoutRulesStatus.textContent = 'Manual Review Needed ⚠️';
                layoutRulesStatus.style.color = '#ffeb3b';
                layoutRulesCard.style.borderLeftColor = '#ffeb3b';
            } else {
                layoutRulesStatus.textContent = 'All Found ✅';
                layoutRulesStatus.style.color = '#4caf50';
                layoutRulesCard.style.borderLeftColor = '#4caf50';
            }

            let html = '<ul style="list-style:none; padding:0; margin:0;">';
            evals.forEach(c => {
                let icon, color, msg, subMsg;
                if (c.status === 'success') {
                    icon = '✅'; color = '#4caf50';
                    msg = `Rule Verified: "${escapeHTML(c.original)}"`;
                    subMsg = `Detected: ${escapeHTML(c.reason || c.found_text || 'Matched via HTML inspection')}`;
                } else if (c.status === 'manual_review') {
                    icon = '⚠️'; color = '#ffeb3b';
                    msg = `Review Needed: "${escapeHTML(c.original)}"`;
                    subMsg = escapeHTML(c.reason || c.found_text || 'Could not verify automatically. Please check manually.');
                } else {
                    icon = '❌'; color = '#ff7b72';
                    msg = `Rule Failed: "${escapeHTML(c.original)}"`;
                    subMsg = escapeHTML(c.reason || c.found_text || 'Could not find the requested component/layout.');
                }

                html += `
                    <li style="margin-bottom:0.8rem; display:flex; align-items:flex-start; gap:0.6rem;">
                        <span style="font-size:1rem;">${icon}</span>
                        <div>
                            <div style="font-size:0.85rem; font-weight:600; color:${color};">${msg}</div>
                            <div style="font-size:0.8rem; color:var(--text-muted);">${subMsg}</div>
                        </div>
                    </li>
                `;
            });
            html += '</ul>';
            layoutRulesContainer.innerHTML = html;
        } else {
            if (layoutRulesCard) layoutRulesCard.style.display = 'none';
        }

        // Sitemap UI Logic
        const sitemapCard = document.getElementById('sitemap-card');
        const sitemapStatus = document.getElementById('sitemap-status-badge');
        const xmlBadge = document.getElementById('sitemap-xml-badge');
        const htmlBadge = document.getElementById('sitemap-html-badge');
        const xmlUrlElem = document.getElementById('sitemap-xml-url');
        const htmlUrlElem = document.getElementById('sitemap-html-url');

        if (data.sitemap_info && sitemapCard) {
            sitemapCard.style.display = 'block';
            const sinfo = data.sitemap_info;

            // XML Sitemap status
            if (sinfo.xml_url) {
                xmlUrlElem.innerHTML = `<a href="${escapeHTML(sinfo.xml_url)}" target="_blank" style="color: #64b5f6; text-decoration: none;">${escapeHTML(sinfo.xml_url)} ↗</a>`;
            } else {
                xmlUrlElem.textContent = '-';
            }

            if (sinfo.xml_found === true) {
                xmlBadge.textContent = 'Found ✅';
                xmlBadge.style.backgroundColor = 'rgba(76, 175, 80, 0.2)';
                xmlBadge.style.color = '#4caf50';
            } else if (sinfo.xml_found === false) {
                xmlBadge.textContent = 'Not Found ❌';
                xmlBadge.style.backgroundColor = 'rgba(244, 67, 54, 0.2)';
                xmlBadge.style.color = '#f44336';
            } else {
                xmlBadge.textContent = 'N/A ⚠️';
                xmlBadge.style.backgroundColor = 'rgba(255, 152, 0, 0.2)';
                xmlBadge.style.color = '#ff9800';
            }

            // HTML Sitemap status
            if (sinfo.html_url) {
                htmlUrlElem.innerHTML = `<a href="${escapeHTML(sinfo.html_url)}" target="_blank" style="color: #64b5f6; text-decoration: none;">${escapeHTML(sinfo.html_url)} ↗</a>`;
            } else {
                htmlUrlElem.textContent = '-';
            }

            if (sinfo.html_found === true) {
                htmlBadge.textContent = 'Found ✅';
                htmlBadge.style.backgroundColor = 'rgba(76, 175, 80, 0.2)';
                htmlBadge.style.color = '#4caf50';
            } else if (sinfo.html_found === false) {
                htmlBadge.textContent = 'Not Found ❌';
                htmlBadge.style.backgroundColor = 'rgba(244, 67, 54, 0.2)';
                htmlBadge.style.color = '#f44336';
            } else {
                htmlBadge.textContent = 'N/A ⚠️';
                htmlBadge.style.backgroundColor = 'rgba(255, 152, 0, 0.2)';
                htmlBadge.style.color = '#ff9800';
            }

            // Overall sitemap status
            if (sinfo.xml_found === true && sinfo.html_found === true) {
                sitemapStatus.textContent = 'Fully Verified ✅';
                sitemapStatus.style.color = '#4caf50';
                sitemapCard.style.borderLeftColor = '#4caf50';
            } else if (sinfo.xml_found === false || sinfo.html_found === false) {
                sitemapStatus.textContent = 'Missing ❌';
                sitemapStatus.style.color = '#ff4d4d';
                sitemapCard.style.borderLeftColor = '#ff4d4d';
            } else {
                sitemapStatus.textContent = 'Manual Review Needed ⚠️';
                sitemapStatus.style.color = '#ffeb3b';
                sitemapCard.style.borderLeftColor = '#ffeb3b';
            }
        } else {
            if (sitemapCard) sitemapCard.style.display = 'none';
        }

        // Lead Form Source UI Logic
        const leadFormCard = document.getElementById('lead-form-card');
        const leadFormBadge = document.getElementById('lead-form-badge');
        const leadFormSourceValue = document.getElementById('lead-form-source-value');
        const leadFormExpectedRow = document.getElementById('lead-form-expected-row');
        const leadFormExpectedValue = document.getElementById('lead-form-expected-value');

        if (data.lead_form_info && data.lead_form_info.has_form && leadFormCard) {
            leadFormCard.style.display = 'block';
            const lfi = data.lead_form_info;

            // Show the current source value
            leadFormSourceValue.textContent = lfi.source_value || '(empty)';

            if (lfi.status === 'ok') {
                leadFormBadge.textContent = 'OK ✅';
                leadFormBadge.style.backgroundColor = 'rgba(76, 175, 80, 0.2)';
                leadFormBadge.style.color = '#4caf50';
                leadFormCard.style.borderLeftColor = '#4caf50';
                leadFormSourceValue.style.color = '#4caf50';
                leadFormExpectedRow.style.display = 'none';
            } else if (lfi.status === 'wrong') {
                leadFormBadge.textContent = 'Source Wrong ❌';
                leadFormBadge.style.backgroundColor = 'rgba(244, 67, 54, 0.2)';
                leadFormBadge.style.color = '#f44336';
                leadFormCard.style.borderLeftColor = '#f44336';
                leadFormSourceValue.style.color = '#ff7b72';
                if (lfi.expected) {
                    leadFormExpectedRow.style.display = 'block';
                    leadFormExpectedValue.textContent = lfi.expected;
                }
            } else if (lfi.status === 'missing') {
                leadFormBadge.textContent = 'Source Missing ⚠️';
                leadFormBadge.style.backgroundColor = 'rgba(255, 152, 0, 0.2)';
                leadFormBadge.style.color = '#ff9800';
                leadFormCard.style.borderLeftColor = '#ff9800';
                leadFormSourceValue.textContent = '(hidden source input not found)';
                leadFormSourceValue.style.color = '#ffb74d';
                leadFormExpectedRow.style.display = 'none';
            }
        } else {
            if (leadFormCard) leadFormCard.style.display = 'none';
        }

        // Coherence UI Logic
        const coherenceCard = document.getElementById('coherence-card');
        const coherenceCircle = document.getElementById('coherence-circle');
        const coherenceValue = document.getElementById('coherence-value');
        const coherenceExplanation = document.getElementById('coherence-explanation');

        coherenceCard.style.display = 'block';
        coherenceCircle.setAttribute('stroke-dasharray', `0, 100`);
        coherenceValue.textContent = '0%';

        if (data.coherence_score !== null && data.coherence_score !== undefined) {
            coherenceExplanation.textContent = data.coherence_explanation;

            const score = parseInt(data.coherence_score);
            let color = '#ff4d4d'; // Red (Incoherent)
            if (score >= 70) color = '#4caf50'; // Green (Highly coherent)
            else if (score >= 45) color = '#ffeb3b'; // Yellow (Medium)

            coherenceCircle.style.stroke = color;
            coherenceValue.style.fill = color;

            setTimeout(() => {
                coherenceCircle.setAttribute('stroke-dasharray', `${score}, 100`);
                coherenceValue.textContent = `${score}%`;
            }, 300);

        } else {
            coherenceExplanation.textContent = data.coherence_explanation || "Not available.";
            coherenceValue.textContent = '-';
            coherenceCircle.style.stroke = 'var(--text-muted)';
            coherenceValue.style.fill = 'var(--text-muted)';
        }

        // Page Audit UI Logic
        const pageAuditCard = document.getElementById('page-audit-card');
        if (data.page_audit && pageAuditCard && data.page_audit.score !== null) {
            pageAuditCard.style.display = 'block';

            const pa = data.page_audit;
            const scoreBadge = document.getElementById('page-audit-score-badge');
            let badgeColor = '#ff4d4d'; // default red
            let textColor = '#fff';
            if (pa.score >= 80) {
                badgeColor = '#4caf50'; // green
                textColor = '#fff';
            } else if (pa.score >= 60) {
                badgeColor = '#ffeb3b'; // yellow
                textColor = '#121212';
            }

            scoreBadge.textContent = `${pa.score}/100`;
            scoreBadge.style.backgroundColor = badgeColor;
            scoreBadge.style.color = textColor;

            const summary = document.getElementById('page-audit-summary');
            summary.innerHTML = `
                <span><strong>${pa.total_checks}</strong> Checks</span>
                <span style="color:#4caf50;"><strong>${pa.passes}</strong> Passed</span>
                <span style="color:#ffeb3b;"><strong>${pa.warns}</strong> Warnings</span>
                <span style="color:#ff4d4d;"><strong>${pa.fails}</strong> Failed</span>
            `;

            const catsContainer = document.getElementById('page-audit-categories');
            catsContainer.innerHTML = '';

            const cats = [
                { id: 'performance', title: '⚡ Performance' },
                { id: 'seo', title: '🔍 SEO' },
                { id: 'accessibility', title: '♿ Accessibility' },
                { id: 'best_practices', title: '🛠 Best Practices' }
            ];

            cats.forEach(c => {
                const checks = pa.categories[c.id];
                if (!checks || checks.length === 0) return;

                let html = `<div style="background: rgba(0,0,0,0.2); border-radius: 6px; padding: 0.8rem; border-left: 3px solid rgba(255,255,255,0.1);">
                    <h3 style="margin: 0 0 0.6rem 0; font-size: 1rem; color: #fff;">${c.title}</h3>
                    <div style="display: flex; flex-direction: column; gap: 0.6rem;">`;

                checks.forEach(check => {
                    let icon = '✅';
                    let color = '#4caf50';
                    if (check.status === 'warn') { icon = '⚠️'; color = '#ffeb3b'; }
                    else if (check.status === 'fail') { icon = '❌'; color = '#ff4d4d'; }

                    html += `
                        <div style="display: flex; gap: 0.6rem; align-items: flex-start; font-size: 0.85rem; padding-bottom: 0.4rem; border-bottom: 1px solid rgba(255,255,255,0.05);">
                            <span style="flex-shrink: 0; font-size: 1rem;">${icon}</span>
                            <div>
                                <strong style="color: #fff;">${check.name}</strong>
                                <div style="color: ${color}; margin-top: 0.2rem; line-height: 1.4;">${check.message}</div>
                                ${check.detail ? `<div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 0.2rem; word-break: break-all; opacity: 0.8;">${check.detail}</div>` : ''}
                            </div>
                        </div>
                    `;
                });

                html += `</div></div>`;
                catsContainer.innerHTML += html;
            });
        } else {
            if (pageAuditCard) pageAuditCard.style.display = 'none';
        }

        // Links UI Logic
        const linksCard = document.getElementById('links-card');
        const countTxt = document.getElementById('total-links-count');
        const linksSummaryBadge = document.getElementById('links-summary-badge');
        const countRel = document.getElementById('count-rel');
        const countAbs = document.getElementById('count-abs');
        const countOk = document.getElementById('count-ok');
        const countBroken = document.getElementById('count-broken');
        const pillBroken = document.getElementById('pill-broken');

        const absoluteLinksContainer = document.getElementById('absolute-links-container');
        const absoluteLinksCount = document.getElementById('absolute-links-count');
        const absoluteLinksList = document.getElementById('absolute-links-list');

        const filterCountAll = document.getElementById('filter-count-all');
        const filterCountRel = document.getElementById('filter-count-rel');
        const filterCountAbs = document.getElementById('filter-count-abs');
        const filterCountBroken = document.getElementById('filter-count-broken');

        const brokenLinksContainer = document.getElementById('broken-links-container');
        const brokenAnchorsContainer = document.getElementById('broken-anchors-container');
        const validLinksContainer = document.getElementById('valid-links-container');
        const popupLinksContainer = document.getElementById('popup-links-container');
        const coherenceLinksContainer = document.getElementById('coherence-links-container');

        const brokenLinksList = document.getElementById('broken-links-list');
        const brokenAnchorsList = document.getElementById('broken-anchors-list');
        const validLinksList = document.getElementById('valid-links-list');
        const popupLinksList = document.getElementById('popup-links-list');
        const coherenceLinksList = document.getElementById('coherence-links-list');
        const linksSuccessMsg = document.getElementById('links-success-msg');

        function createEnhancedLinkItem(item, highlightAbsolute = false) {
            const li = document.createElement('li');
            const isBtn = item.type === 'button';
            const isAbs = !!item.is_absolute;
            const exists = item.exists !== false && (!item.status || item.status < 400);
            const statusCode = item.status || (exists ? 200 : 404);

            li.className = isAbs ? 'link-card-absolute' : 'link-card-relative';
            li.style.display = 'flex';
            li.style.flexDirection = 'column';
            li.style.gap = '0.35rem';
            li.style.padding = '0.65rem 0.85rem';
            li.style.borderRadius = '6px';
            li.style.marginBottom = '0.5rem';

            const typeTag = `<span class="link-tag ${isBtn ? 'tag-btn' : 'tag-txt'}">${isBtn ? '🔘 Button CTA' : '🔗 Text CTA'}</span>`;
            const pathTag = isAbs 
                ? `<span class="link-tag tag-absolute">⚠️ Absoluto</span>` 
                : `<span class="link-tag tag-relative">📂 Relativo</span>`;
            const statusTag = exists
                ? `<span class="link-tag tag-ok">✅ HTTP ${statusCode} OK (Existe)</span>`
                : `<span class="link-tag tag-broken">❌ HTTP ${statusCode} (Roto)</span>`;

            const ctaText = escapeHTML(item.text || 'Sin texto');
            const displayHref = escapeHTML(item.raw_href || item.href || '');
            const realHref = escapeHTML(item.href || item.raw_href || '#');
            const widgetName = escapeHTML(item.widget || 'N/A');

            let relSuggestionHtml = '';
            if (isAbs && item.rel_path) {
                relSuggestionHtml = `
                    <div class="link-rel-suggestion" style="margin-top: 0.2rem; font-size: 0.8rem; display: flex; align-items: center; gap: 0.4rem;">
                        <span style="font-weight: 600;">💡 Ruta Relativa Recomendada:</span>
                        <code style="background: rgba(0,0,0,0.25); padding: 0.1rem 0.4rem; border-radius: 4px; color: #38bdf8;">${escapeHTML(item.rel_path)}</code>
                    </div>
                `;
            }

            li.innerHTML = `
                <div class="link-item-header" style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.4rem;">
                    <div style="display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap;">
                        ${typeTag}
                        <strong class="link-title" style="color: var(--text-color);">${ctaText}</strong>
                    </div>
                    <div style="display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
                        ${pathTag}
                        ${statusTag}
                    </div>
                </div>
                <div class="link-url-row" style="font-size: 0.82rem; word-break: break-all; margin-top: 0.15rem;">
                    <span style="color: var(--text-muted); font-size: 0.78rem;">Destino:</span>
                    <a href="${realHref}" target="_blank" rel="noopener noreferrer" class="link-url-text" style="color: #60a5fa; text-decoration: underline; text-underline-offset: 2px;">${displayHref}</a>
                </div>
                ${relSuggestionHtml}
                <div class="link-widget-row" style="font-size: 0.76rem; color: var(--text-muted); margin-top: 0.1rem;">
                    <span>📦 Widget: </span><span>${widgetName}</span>
                </div>
            `;

            return li;
        }

        if (data.total_links_analyzed !== undefined) {
            countTxt.textContent = data.total_links_analyzed || 0;

            if (brokenLinksList) brokenLinksList.innerHTML = '';
            if (brokenAnchorsList) brokenAnchorsList.innerHTML = '';
            if (validLinksList) validLinksList.innerHTML = '';
            if (popupLinksList) popupLinksList.innerHTML = '';
            if (coherenceLinksList) coherenceLinksList.innerHTML = '';
            if (absoluteLinksList) absoluteLinksList.innerHTML = '';

            if (brokenLinksContainer) brokenLinksContainer.style.display = 'none';
            if (brokenAnchorsContainer) brokenAnchorsContainer.style.display = 'none';
            if (validLinksContainer) validLinksContainer.style.display = 'none';
            if (popupLinksContainer) popupLinksContainer.style.display = 'none';
            if (coherenceLinksContainer) coherenceLinksContainer.style.display = 'none';
            if (absoluteLinksContainer) absoluteLinksContainer.style.display = 'none';
            if (linksSuccessMsg) linksSuccessMsg.style.display = 'none';

            let hasLinkErrors = false;

            // Build combined and deduplicated list of all analyzed links
            const combinedLinks = [];
            const seenKey = new Set();
            [...(data.valid_links || []), ...(data.broken_links || [])].forEach(item => {
                const k = `${item.href || ''}|${item.text || ''}|${item.raw_href || ''}`;
                if (!seenKey.has(k)) {
                    seenKey.add(k);
                    combinedLinks.push(item);
                }
            });
            window.currentAnalyzedLinks = combinedLinks;

            // Summary stats computation
            const relCount = data.total_relative_links !== undefined ? data.total_relative_links : combinedLinks.filter(l => !l.is_absolute).length;
            const absCount = data.total_absolute_links !== undefined ? data.total_absolute_links : combinedLinks.filter(l => !!l.is_absolute).length;
            const brokenCount = data.total_broken_links !== undefined ? data.total_broken_links : combinedLinks.filter(l => l.exists === false || (l.status && l.status >= 400)).length;
            const okCount = data.total_healthy_links !== undefined ? data.total_healthy_links : (combinedLinks.length - brokenCount);

            if (linksSummaryBadge) linksSummaryBadge.textContent = `${data.total_links_analyzed || combinedLinks.length} Links`;
            if (countRel) countRel.textContent = relCount;
            if (countAbs) countAbs.textContent = absCount;
            if (countOk) countOk.textContent = okCount;
            if (countBroken) countBroken.textContent = brokenCount;
            if (pillBroken) pillBroken.style.display = brokenCount > 0 ? 'inline-flex' : 'none';

            // Filter counts on pills
            if (filterCountAll) filterCountAll.textContent = combinedLinks.length;
            if (filterCountRel) filterCountRel.textContent = relCount;
            if (filterCountAbs) filterCountAbs.textContent = absCount;
            if (filterCountBroken) filterCountBroken.textContent = brokenCount;

            // Render Absolute Links Warning Section
            const absLinks = (data.absolute_internal_links && data.absolute_internal_links.length > 0)
                ? data.absolute_internal_links
                : combinedLinks.filter(l => !!l.is_absolute);

            if (absLinks.length > 0) {
                hasLinkErrors = true;
                if (absoluteLinksContainer) absoluteLinksContainer.style.display = 'block';
                if (absoluteLinksCount) absoluteLinksCount.textContent = absLinks.length;
                if (absoluteLinksList) {
                    absoluteLinksList.innerHTML = '';
                    absLinks.forEach(item => {
                        absoluteLinksList.appendChild(createEnhancedLinkItem(item, true));
                    });
                }
            }

            // Render Popups Warnings
            if (data.popup_links && data.popup_links.length > 0) {
                hasLinkErrors = true;
                if (popupLinksContainer) popupLinksContainer.style.display = 'block';
                data.popup_links.forEach(item => {
                    const li = document.createElement('li');
                    li.innerHTML = `
                        <span class="link-text">CTA Text: ${escapeHTML(item.text)}</span>
                        <span class="link-href">Pop-up Target: ${escapeHTML(item.target)}</span>
                        <span class="link-widget">Container Widget: ${escapeHTML(item.widget || 'N/A')}</span>
                        <span class="link-status" style="color:#ffb74d; background:rgba(255,152,0,0.1);">Warning: Manual Check Required</span>
                    `;
                    popupLinksList.appendChild(li);
                });
            }

            // Render Semantic Coherence Alerts for Links
            const ctaCoherenceList = (data.coherence_warnings || []).filter(item => item.text && item.text !== 'Page Content' && item.href && !item.href.startsWith('#'));
            if (ctaCoherenceList.length > 0) {
                hasLinkErrors = true;
                if (coherenceLinksContainer) coherenceLinksContainer.style.display = 'block';
                ctaCoherenceList.forEach(item => {
                    const isRed = item.level === 'red';
                    const li = document.createElement('li');
                    li.innerHTML = `
                        <span class="link-text">CTA Text: ${escapeHTML(item.text)}</span>
                        <span class="link-href">Destination URL: ${escapeHTML(item.href)}</span>
                        <span class="link-widget">Reason: ${escapeHTML(item.reason || item.message || '')}</span>
                        <span class="link-status" style="color:${isRed ? '#ff4d4d' : '#ffb74d'}; background:${isRed ? 'rgba(255,77,77,0.1)' : 'rgba(255,152,0,0.1)'};">
                            ${isRed ? 'Error: Text Mismatch' : 'Warning: Potential Typo or Ambiguity'}
                        </span>
                    `;
                    coherenceLinksList.appendChild(li);
                });
            }

            // Render 404 Broken links
            if (data.broken_links && data.broken_links.length > 0) {
                hasLinkErrors = true;
                if (brokenLinksContainer) brokenLinksContainer.style.display = 'block';
                data.broken_links.forEach(item => {
                    const li = document.createElement('li');
                    li.innerHTML = `
                        <span class="link-text">CTA Text: ${escapeHTML(item.text)}</span>
                        <span class="link-href">URL: ${escapeHTML(item.href)}</span>
                        <span class="link-widget">Container Widget: ${escapeHTML(item.widget || 'N/A')}</span>
                        <span class="link-status">Error HTTP: ${escapeHTML(String(item.status))}</span>
                    `;
                    brokenLinksList.appendChild(li);
                });
            }

            // Render Broken & Misconfigured Anchors
            if (data.broken_anchors && data.broken_anchors.length > 0) {
                hasLinkErrors = true;
                if (brokenAnchorsContainer) brokenAnchorsContainer.style.display = 'block';
                data.broken_anchors.forEach(item => {
                    const isMisconf = item.issue_type === 'misconfigured';
                    const badgeLabel = isMisconf ? 'Misconfigured Anchor' : 'Missing Anchor Target';
                    const badgeStyle = isMisconf
                        ? 'color:#ffb74d; background:rgba(255,152,0,0.14);'
                        : 'color:#ff5252; background:rgba(255,77,77,0.14);';
                    const li = document.createElement('li');
                    li.innerHTML = `
                        <span class="link-text">CTA Text: ${escapeHTML(item.text)}</span>
                        <span class="link-href">Anchor Path: ${escapeHTML(item.href)}</span>
                        <span class="link-widget">Container Widget: ${escapeHTML(item.widget || 'N/A')}</span>
                        <span class="link-status" style="${badgeStyle}">${badgeLabel}: ${escapeHTML(item.error)}</span>
                    `;
                    brokenAnchorsList.appendChild(li);
                });
            }

            // Render Analyzed Links function
            window.renderAnalyzedLinksList = function(filterType = 'all') {
                if (!validLinksList) return;
                validLinksList.innerHTML = '';
                let filtered = window.currentAnalyzedLinks || [];
                if (filterType === 'relative') {
                    filtered = filtered.filter(l => !l.is_absolute);
                } else if (filterType === 'absolute') {
                    filtered = filtered.filter(l => !!l.is_absolute);
                } else if (filterType === 'broken') {
                    filtered = filtered.filter(l => l.exists === false || (l.status && l.status >= 400));
                }

                if (filtered.length === 0) {
                    validLinksList.innerHTML = `<li style="text-align:center;color:var(--text-muted);padding:1rem;">No internal links found in this filter category (${filterType}).</li>`;
                    return;
                }

                filtered.forEach(item => {
                    validLinksList.appendChild(createEnhancedLinkItem(item));
                });
            };

            // Reset filter pill active state to 'all' and render initial list
            const linksFilterPillsEl = document.getElementById('links-filter-pills');
            if (linksFilterPillsEl) {
                linksFilterPillsEl.querySelectorAll('.link-filter-btn').forEach(b => {
                    if (b.getAttribute('data-filter') === 'all') b.classList.add('active');
                    else b.classList.remove('active');
                });
            }
            window.renderAnalyzedLinksList('all');

            if (!hasLinkErrors && data.total_links_analyzed > 0) {
                if (linksSuccessMsg) linksSuccessMsg.style.display = 'block';
            }

            if (linksCard) linksCard.style.display = 'block';
        } else {
            if (linksCard) linksCard.style.display = 'none';
        }

        // Sections and Widgets
        if (data.sections_and_widgets) {
            renderSectionsAndWidgets(data.sections_and_widgets);
        }

        // Bug Report
        renderBugReport(data);

        resultsArea.style.display = 'flex';
    }

    function renderBugReport(data) {
        if (data && data.bugs) {
            currentBugs = data.bugs.map(b => ({
                platform: b.platform || 'M/D',
                type: b.type || 'Failed',
                category: b.category || 'Content',
                message: b.message || '',
                screenshot_link: b.screenshot_link || '',
                img: b.img || '',
                isEditing: false
            }));
        }

        const bugList = document.getElementById('bug-list');
        const noBugsMsg = document.getElementById('no-bugs-msg');
        const summaryText = document.getElementById('bug-summary-text');
        const card = document.getElementById('bug-report-card');

        bugList.innerHTML = '';
        card.style.display = 'block';

        if (currentBugs.length === 0) {
            noBugsMsg.style.display = 'block';
            summaryText.textContent = '';
            return;
        }

        noBugsMsg.style.display = 'none';
        summaryText.innerHTML = `Found <strong>${currentBugs.length}</strong> reports.`;

        const CAT_COLORS = { Content: '#22c55e', Link: '#3b82f6', Config: '#eab308', Styling: '#ec4899' };
        const TYPE_CLASS = { 'Critical': 'badge-critical', 'Failed': 'badge-failed', 'Opportunity': 'badge-opportunity', 'Observed': 'badge-observed' };

        const getBugImageUrl = (bug) => {
            if (!bug) return '';
            const isValid = (url) => {
                if (!url || typeof url !== 'string') return false;
                const low = url.trim().toLowerCase();
                if (low.startsWith('data:image/')) return false;
                if (['blank.gif', 'spacer.gif', 'pixel.gif', 'transparent.png', 'cleardot.gif', 'empty.gif'].some(p => low.includes(p))) return false;
                return low.startsWith('http://') || low.startsWith('https://') || low.startsWith('/') || low.startsWith('//');
            };

            let url = (bug.img && isValid(bug.img)) ? bug.img : ((bug.screenshot_link && isValid(bug.screenshot_link)) ? bug.screenshot_link : '');
            
            if (!url && bug.message) {
                const match = bug.message.match(/https?:\/\/[^\s\)\'\"]+(?:\.jpg|\.png|\.webp|\.gif|\.jpeg|pictures\.dealer\.com[^\s\)\'\"]*|images\.dealer\.com[^\s\)\'\"]*)/i);
                if (match && isValid(match[0])) {
                    url = match[0];
                }
            }

            if (!url) return '';
            url = url.trim().replace(/ /g, '%20');
            return url.startsWith('//') ? 'https:' + url : url;
        };

        currentBugs.forEach((bug, i) => {
            const row = document.createElement('div');
            row.className = 'bug-row';

            const cleanImgUrl = getBugImageUrl(bug);
            const isRealImg = Boolean(cleanImgUrl);

            // Sync resolved image URL back to bug object so edit modal receives it
            if (cleanImgUrl) {
                bug.screenshot_link = cleanImgUrl;
                bug.img = cleanImgUrl;
            }

            if (bug.isEditing) {
                // Edit Mode
                row.innerHTML = `
                    <div class="bug-edit-container">
                        <div class="edit-grid">
                            <div class="edit-field">
                                <label>Platform</label>
                                <input type="text" value="${escapeHTML(bug.platform || 'D/M')}" onchange="updateBugField(${i}, 'platform', this.value)">
                            </div>
                            <div class="edit-field">
                                <label>Priority</label>
                                <select onchange="updateBugField(${i}, 'type', this.value)">
                                    <option value="Critical" ${bug.type === 'Critical' ? 'selected' : ''}>Critical</option>
                                    <option value="Failed" ${bug.type === 'Failed' ? 'selected' : ''}>Failed</option>
                                    <option value="Opportunity" ${bug.type === 'Opportunity' ? 'selected' : ''}>Opportunity</option>
                                    <option value="Observed" ${bug.type === 'Observed' ? 'selected' : ''}>Observed</option>
                                </select>
                            </div>
                            <div class="edit-field">
                                <label>Category</label>
                                <input type="text" value="${escapeHTML(bug.category || 'General')}" onchange="updateBugField(${i}, 'category', this.value)">
                            </div>
                        </div>
                        <div class="edit-field">
                            <label>Message</label>
                            <textarea onchange="updateBugField(${i}, 'message', this.value)">${escapeHTML(bug.message || '')}</textarea>
                        </div>
                        <div class="edit-field">
                            <label>Screenshot Link / Image URL</label>
                            <input type="text" value="${escapeHTML(cleanImgUrl)}" onchange="updateBugField(${i}, 'screenshot_link', this.value); updateBugField(${i}, 'img', this.value)">
                        </div>
                        <div class="edit-actions">
                            <button class="done-btn" onclick="toggleEditBug(${i})">Done</button>
                            <button class="delete-btn-text" onclick="deleteBug(${i})">Delete Entry</button>
                        </div>
                    </div>
                `;
            } else {
                // View Mode (Media Visualizer Style Card)
                const typeClass = TYPE_CLASS[bug.type] || 'badge-failed';
                const catColor = CAT_COLORS[bug.category] || '#94a3b8';

                row.innerHTML = `
                    <div class="bug-view-header">
                        <div class="header-badges">
                            <span class="bug-idx">#${i + 1}</span>
                            <span class="bug-badge small">${escapeHTML(bug.platform)}</span>
                            <span class="bug-badge ${typeClass}">${escapeHTML(bug.type)}</span>
                            <span class="bug-badge small" style="color:${catColor}">${escapeHTML(bug.category)}</span>
                            ${isRealImg ? '<span class="bug-badge screenshot-tag">📸 Image Added</span>' : ''}
                        </div>
                        <div class="header-actions">
                            <button class="icon-btn copy-bug-btn" title="Copy for Smartsheet">📋</button>
                            <button class="icon-btn edit-bug-btn" onclick="toggleEditBug(${i})" title="Edit Bug">✏️</button>
                            <button class="icon-btn delete-bug-btn" onclick="deleteBug(${i})" title="Delete Bug">🗑️</button>
                        </div>
                    </div>
                    <div class="bug-view-content">
                        <p class="bug-message-text">${escapeHTML(bug.message)}</p>
                        ${isRealImg ? `
                            <div class="media-visualizer-preview" style="margin-top: 0.85rem; padding: 0.85rem; background: rgba(0, 0, 0, 0.35); border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.12); border-left: 4px solid #ff4d4d;">
                                <div style="font-size: 0.75rem; font-weight: 700; color: #ff7b72; margin-bottom: 0.5rem; text-transform: uppercase; letter-spacing: 0.05em; display: flex; align-items: center; gap: 0.4rem;">
                                    <span>🖼️ Image Visualizer</span>
                                </div>
                                <div style="display: flex; gap: 0.85rem; align-items: center; flex-wrap: wrap;">
                                    <a href="${escapeHTML(cleanImgUrl)}" target="_blank" title="Click to view image in full resolution">
                                        <img 
                                            src="${escapeHTML(cleanImgUrl)}" 
                                            alt="Bug Image Visualizer"
                                            style="width: 80px; height: 80px; border-radius: 6px; object-fit: cover; background: #111; border: 1.5px solid rgba(255, 255, 255, 0.2); cursor: pointer; transition: transform 0.2s;"
                                            onmouseover="this.style.transform='scale(1.05)';"
                                            onmouseout="this.style.transform='scale(1)';"
                                            onerror="this.style.opacity='0.4';"
                                        />
                                    </a>
                                    <div style="flex: 1; min-width: 180px; word-break: break-all;">
                                        <a href="${escapeHTML(cleanImgUrl)}" target="_blank" style="font-size: 0.82rem; color: #64b5f6; font-weight: 600; text-decoration: underline; line-height: 1.4; display: inline-block;">
                                            ${escapeHTML(cleanImgUrl)} ↗
                                        </a>
                                        <div style="font-size: 0.73rem; color: #94a3b8; margin-top: 4px;">
                                            Click thumbnail or URL link to view image in full resolution.
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ` : ''}
                    </div>
                `;



                // Copy listener
                const copyBtn = row.querySelector('.copy-bug-btn');
                copyBtn.addEventListener('click', function () {
                    const b = currentBugs[i];
                    let text = `${b.platform} | ${b.type} | ${b.category} | ${b.message}`;
                    text = text.replace(/;/g, ',').replace(/"/g, '').replace(/'/g, '').replace(/\r?\n|\r/g, ' ');
                    navigator.clipboard.writeText(text).then(() => {
                        const original = this.innerHTML;
                        this.innerHTML = '✅';
                        setTimeout(() => { this.innerHTML = original; }, 1500);
                    });
                });
            }
            bugList.appendChild(row);
        });
    }

    // Bug Management Helpers
    window.updateBugField = (idx, field, value) => {
        if (currentBugs[idx]) currentBugs[idx][field] = value;
    };

    window.toggleEditBug = (idx) => {
        if (currentBugs[idx]) {
            currentBugs[idx].isEditing = !currentBugs[idx].isEditing;
            renderBugReport();
        }
    };

    window.deleteBug = (idx) => {
        currentBugs.splice(idx, 1);
        renderBugReport();
    };

    const addManualBugBtn = document.getElementById('add-manual-bug-btn');
    if (addManualBugBtn) {
        addManualBugBtn.addEventListener('click', () => {
            currentBugs.push({
                platform: 'M/D',
                type: 'Failed',
                category: 'Manual',
                message: 'New manual bug description...',
                screenshot_link: ''
            });
            renderBugReport();
        });
    }

    // Toggle for Sections & Widgets Card
    const toggleSectionsWidgetsBtn = document.getElementById('toggle-sections-widgets');
    const sectionsWidgetsContent = document.getElementById('sections-widgets-content');
    if (toggleSectionsWidgetsBtn && sectionsWidgetsContent) {
        toggleSectionsWidgetsBtn.addEventListener('click', () => {
            const isHidden = sectionsWidgetsContent.style.display === 'none';
            sectionsWidgetsContent.style.display = isHidden ? 'block' : 'none';
            const icon = toggleSectionsWidgetsBtn.querySelector('.toggle-icon');
            if (icon) icon.textContent = isHidden ? '▲' : '▼';
        });
    }

    function getWidgetIcon(wType) {
        switch (wType) {
            case 'image': return '🖼️';
            case 'content': return '📄';
            case 'navigation': return '🧭';
            case 'form': return '📋';
            case 'inventory': return '🚗';
            default: return '📦';
        }
    }

    function renderContainerNodeHtml(node) {
        let widgetsHtml = '';
        if (node.widgets && node.widgets.length > 0) {
            widgetsHtml = node.widgets.map(w => `
                <div class="tree-widget-item">
                    <span class="tree-widget-name">${getWidgetIcon(w.type)} ${escapeHTML(w.name)}</span>
                    <span class="tree-widget-id">${escapeHTML(w.id || w.widget_type)}</span>
                </div>
            `).join('');
        }

        let childContainersHtml = '';
        if (node.containers && node.containers.length > 0) {
            childContainersHtml = node.containers.map(c => renderContainerNodeHtml(c)).join('');
        }

        if (!widgetsHtml && !childContainersHtml) {
            widgetsHtml = `<div class="tree-widget-item" style="color: var(--text-muted); font-style: italic;">Empty container</div>`;
        }

        return `
            <div class="tree-container-node" style="margin-bottom: 0.4rem;">
                <div class="tree-container-header" onclick="event.stopPropagation(); const body = this.nextElementSibling; const isH = body.style.display === 'none'; body.style.display = isH ? 'block' : 'none'; this.querySelector('.tree-c-arrow').textContent = isH ? '▼' : '►';" style="display: flex; align-items: center; justify-content: space-between; padding: 0.35rem 0.6rem; background: rgba(255,255,255,0.03); border-radius: 4px; cursor: pointer; user-select: none;">
                    <div style="font-size: 0.8rem; font-weight: 600; color: #a5d6ff; font-family: monospace; display: flex; align-items: center; gap: 0.4rem;">
                        <span class="tree-c-arrow" style="font-size: 0.7rem;">▼</span> <span>📂 ${escapeHTML(node.name)}</span>
                    </div>
                </div>
                <div class="tree-container-body" style="display: block; padding-left: 0.8rem; border-left: 1.5px solid rgba(124, 77, 255, 0.3); margin-top: 0.3rem;">
                    ${widgetsHtml}
                    ${childContainersHtml}
                </div>
            </div>
        `;
    }

    function getWidgetIconSvg(w) {
        const type = (w.type || '').toLowerCase();
        const name = (w.display_title || w.name || w.widget_name || '').toLowerCase();

        // 1. Contact Information (Serif italic i - Image 1)
        if (type === 'contact-info' || name.includes('contact information') || name.includes('contact info')) {
            return `<svg width="22" height="22" viewBox="0 0 24 24" fill="#ffffff">
                <text x="12" y="18" font-family="'Times New Roman', Georgia, serif" font-size="20" font-weight="bold" font-style="italic" text-anchor="middle" fill="#ffffff">i</text>
            </svg>`;
        }

        // 2. Hours / Dealership Hours (Clock icon - Image 1)
        if (type === 'hours' || name.includes('hour')) {
            return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#ffffff">
                <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm.5-13H11v6l5.2 3.2.8-1.3-4.5-2.7V7z"/>
            </svg>`;
        }

        // 3. Dynamic Google Map (Map icon - Image 1)
        if (type === 'map' || name.includes('map')) {
            return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#ffffff">
                <path d="M20.5 3l-.16.03L15 5.1 9 3 3.36 4.9c-.21.07-.36.25-.36.48V20.5c0 .28.22.5.5.5l.16-.03L9 18.9l6 2.1 5.64-1.9c.21-.07.36-.25.36-.48V3.5c0-.28-.22-.5-.5-.5zM15 19l-6-2.11V5l6 2.11V19z"/>
            </svg>`;
        }

        // 4. Contact / Lead / Form / Finance / Trade / Schedule -> Person silhouette icon (user screenshot)
        if (type === 'contact' || type === 'form' || type === 'finance' || type === 'trade' || type === 'trade-in' || type === 'schedule' ||
            name.includes('form') || name.includes('lead') || name.includes('finance') || name.includes('trade') || name.includes('quote') || name.includes('contact form')) {
            return `<svg width="22" height="22" viewBox="0 0 24 24" fill="#ffffff">
                <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>
            </svg>`;
        }

        // 5. Links / Navigation -> Checkbox with checkmark (user screenshot)
        if (type === 'navigation' || type === 'links' || name.includes('links') || name.includes('link')) {
            return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#ffffff">
                <path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-9 14-4.5-4.5 1.42-1.42L10 14.17l7.08-7.09 1.42 1.42L10 17z"/>
            </svg>`;
        }

        // 6. Default / Content (WYSIWYG document with lines, user screenshot)
        return `<svg width="20" height="20" viewBox="0 0 24 24" fill="#ffffff">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zM6 20V4h7v5h5v11H6z"/>
            <rect x="8" y="12" width="8" height="1.8" rx="0.5"/>
            <rect x="8" y="15" width="8" height="1.8" rx="0.5"/>
            <rect x="8" y="9" width="4" height="1.8" rx="0.5"/>
        </svg>`;
    }

    function renderWidgetCardHtml(w) {
        const hasHeadings = w.headings && w.headings.length > 0;
        const hasSnippet = Boolean(w.text_snippet && w.text_snippet.trim());
        const hasFormFields = Boolean(w.form_fields && w.form_fields.length > 0);
        const isForm = (w.type === 'contact' || w.type === 'form' || w.type === 'finance' || w.type === 'trade' || (w.display_title || '').toLowerCase().includes('form'));
        const canPreview = hasHeadings || hasSnippet || hasFormFields;

        let headingsHtml = '';
        if (hasHeadings) {
            headingsHtml = w.headings.map(h => `
                <div style="margin-bottom: 0.25rem;">
                    <span class="ddc-preview-heading-badge ${h.tag.toLowerCase()}">${h.tag}</span>
                    <strong style="color: #f8fafc;">${escapeHTML(h.text)}</strong>
                </div>
            `).join('');
        }

        let formFieldsHtml = '';
        if (hasFormFields) {
            formFieldsHtml = `
                <div style="margin: 0.4rem 0;">
                    <span style="font-size: 0.73rem; font-weight: 600; color: #94a3b8; text-transform: uppercase;">Captured Form Fields:</span>
                    <div style="display: flex; flex-wrap: wrap; gap: 0.3rem; margin-top: 0.25rem;">
                        ${w.form_fields.map(f => `<span style="font-size: 0.72rem; background: rgba(59, 130, 246, 0.15); border: 1px solid rgba(59, 130, 246, 0.3); color: #93c5fd; padding: 0.1rem 0.45rem; border-radius: 4px;">${escapeHTML(f)}</span>`).join('')}
                    </div>
                </div>
            `;
        }

        let snippetHtml = '';
        if (hasSnippet) {
            snippetHtml = `<div class="ddc-preview-text-snippet">${escapeHTML(w.text_snippet)}</div>`;
        }

        let previewDrawerHtml = '';
        if (canPreview) {
            previewDrawerHtml = `
                <div class="ddc-content-preview-drawer" id="preview-drawer-${escapeHTML(w.id)}" style="display: none;">
                    ${headingsHtml}
                    ${formFieldsHtml}
                    ${snippetHtml}
                    <div class="ddc-preview-meta">
                        ${w.links_count ? `<span>🔗 ${w.links_count} Links</span>` : ''}
                        ${w.form_fields && w.form_fields.length ? `<span>📋 ${w.form_fields.length} Fields</span>` : ''}
                        ${w.text_snippet ? `<span>📝 ~${w.text_snippet.split(/\s+/).length} Words preview</span>` : ''}
                        <span>🆔 ${escapeHTML(w.id)}</span>
                    </div>
                </div>
            `;
        }

        if (w.type === 'placeholder') {
            return `
                <div class="ddc-placeholder-box" data-widget-filter="${escapeHTML(w.display_title || w.id).toLowerCase()}">
                    Third Party API Placement (${escapeHTML(w.id)})
                </div>
            `;
        }

        const infoBtnHtml = canPreview ? `
            <span class="ddc-action-btn info" title="View Live Widget Content" onclick="const dr = document.getElementById('preview-drawer-${escapeHTML(w.id)}'); if (dr) { dr.style.display = dr.style.display === 'none' ? 'block' : 'none'; }">
                <svg width="14" height="14" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="10" fill="#0284c7"/>
                    <text x="12" y="16.5" text-anchor="middle" fill="#ffffff" font-size="13" font-family="system-ui, sans-serif" font-weight="bold">i</text>
                </svg>
            </span>
        ` : '';

        const folderBtnHtml = `
            <span class="ddc-action-btn config" title="Widget Properties">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="#eab308" stroke="#ca8a04" stroke-width="1.2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                </svg>
            </span>
        `;

        const deviceBtnHtml = `
            <span class="ddc-action-btn device" title="Device Responsive Visibility">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                    <rect x="2" y="3" width="20" height="13" rx="1.5" stroke="#475569" stroke-width="1.8" fill="#f97316"/>
                    <rect x="5" y="6" width="14" height="7" fill="#ffffff"/>
                    <line x1="8" y1="20" x2="16" y2="20" stroke="#475569" stroke-width="2"/>
                    <line x1="12" y1="16" x2="12" y2="20" stroke="#475569" stroke-width="2"/>
                </svg>
            </span>
        `;

        const deleteBtnHtml = `
            <span class="ddc-action-btn delete" title="Delete Widget">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round">
                    <line x1="18" y1="6" x2="6" y2="18"/>
                    <line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
            </span>
        `;

        return `
            <div class="ddc-widget-wrapper" data-widget-filter="${escapeHTML((w.display_title || '') + ' ' + (w.subtext || '') + ' ' + w.id).toLowerCase()}">
                <div class="ddc-widget-card" onclick="const dr = document.getElementById('preview-drawer-${escapeHTML(w.id)}'); if (dr) { dr.style.display = dr.style.display === 'none' ? 'block' : 'none'; }">
                    <div class="ddc-widget-left">
                        <div class="ddc-widget-doc-icon ${isForm ? 'is-form-icon' : ''}">
                            ${getWidgetIconSvg(w)}
                        </div>
                        <div class="ddc-widget-details">
                            <span class="ddc-widget-title">${escapeHTML(w.display_title || w.name || w.id)}</span>
                            <span class="ddc-widget-subtext">${escapeHTML(w.subtext || w.widget_name || w.id)}</span>
                        </div>
                    </div>
                    <div class="ddc-widget-actions" onclick="event.stopPropagation();">
                        ${infoBtnHtml}
                        ${folderBtnHtml}
                        ${deviceBtnHtml}
                        ${deleteBtnHtml}
                    </div>
                </div>
                ${previewDrawerHtml}
            </div>
        `;
    }

    function renderSectionsAndWidgets(swData) {
        const card = document.getElementById('sections-widgets-card');
        const badge = document.getElementById('sections-widgets-badge');
        const container = document.getElementById('sections-tree-container');

        if (!card || !container) return;

        if (!swData || !swData.sections || swData.sections.length === 0) {
            card.style.display = 'none';
            return;
        }

        card.style.display = 'block';
        if (badge) {
            badge.textContent = `${swData.total_sections || swData.sections.length} Sections | ${swData.total_widgets || 0} Widgets`;
        }

        container.innerHTML = '';

        const pagePath = swData.page_path || (window.lastScanData && window.lastScanData.path) || '/used-inventory/pre-owned-toyota.htm';
        const pageHost = (window.lastScanData && window.lastScanData.url) ? new URL(window.lastScanData.url).hostname : 'www.guarantycars.com';

        // 1. DDC Control Toolbar
        const toolbar = document.createElement('div');
        toolbar.className = 'ddc-view-toolbar';
        toolbar.innerHTML = `
            <div class="ddc-path-info">
                <span class="ddc-path-label">Page Path:</span>
                <span class="ddc-path-code">${escapeHTML(pageHost)} ${escapeHTML(pagePath)}</span>
                <span style="font-size: 0.76rem; color: #a7f3d0; background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.3); padding: 0.15rem 0.5rem; border-radius: 4px;">✓ External Edit Allowed</span>
            </div>
            <div class="ddc-toolbar-actions">
                <input type="text" id="ddc-filter-input" class="ddc-filter-input" placeholder="🔍 Filter widgets..." />
                <button type="button" class="ddc-view-btn active" id="btn-view-composer" title="Page Composer Canvas View">🎨 Composer</button>
                <button type="button" class="ddc-view-btn" id="btn-view-designer" title="Page Designer Sidebar View">📑 Designer</button>
                <button type="button" class="ddc-view-btn" id="btn-view-split" title="Side-by-Side View">◫ Split View</button>
            </div>
        `;
        container.appendChild(toolbar);

        // 2. Workbench Grid
        const workbench = document.createElement('div');
        workbench.className = 'ddc-workbench-grid';
        workbench.id = 'ddc-workbench-grid';

        // --- Left Panel: Page Designer (Sidebar - Image 1) ---
        const designerPanel = document.createElement('div');
        designerPanel.className = 'ddc-designer-panel';
        designerPanel.id = 'ddc-designer-panel';
        designerPanel.style.display = 'none'; // hidden by default unless in designer or split mode

        let designerItemsHtml = '';
        swData.sections.forEach((sec, sIdx) => {
            const secId = sec.section_id || `section-${sIdx + 1}`;
            let subitemsHtml = '';
            if (sec.widgets && sec.widgets.length > 0) {
                subitemsHtml = sec.widgets.map(w => {
                    let wIcon = '📄';
                    const wType = (w.type || '').toLowerCase();
                    const wTitle = (w.display_title || w.name || '').toLowerCase();
                    if (wType === 'contact' || wType === 'form' || wType === 'finance' || wType === 'trade' || wTitle.includes('contact') || wTitle.includes('form') || wTitle.includes('lead')) {
                        wIcon = '👤';
                    } else if (wType === 'navigation' || wType === 'links' || wTitle.includes('links')) {
                        wIcon = '☑️';
                    }
                    return `
                    <div class="ddc-designer-subitem" onclick="const el = document.getElementById('composer-sec-${secId}'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.style.boxShadow = '0 0 15px rgba(99, 102, 241, 0.6)'; setTimeout(() => el.style.boxShadow='', 1800); }">
                        <span>${wIcon} ${escapeHTML(w.display_title || w.name)}</span>
                        <span style="font-family: monospace; font-size: 0.7rem; color: #64748b;">${escapeHTML(w.id)}</span>
                    </div>
                `;}).join('');
            } else if (sec.is_hidden) {
                subitemsHtml = `<div style="font-size: 0.72rem; color: #f87171; font-style: italic; padding: 0.3rem 0.5rem;">Section disabled / hidden in template</div>`;
            }

            const hiddenIcon = sec.is_hidden ? `<span title="Hidden from view in page template" style="color: #9ca3af; font-size: 0.85rem; margin-left: 0.3rem;">🚫</span>` : '';
            const bgIcon = sec.has_bg_image ? `<span title="Contains Background Image" style="font-size: 0.85rem; margin-left: 0.3rem; opacity: 0.7;">🖼️</span>` : '';
            const badgeHtml = sec.is_hidden ? `<span class="ddc-designer-item-badge" style="color: #fca5a5; background: rgba(239,68,68,0.15);">Hidden</span>` : '';

            designerItemsHtml += `
                <div class="ddc-designer-item" id="designer-item-${secId}">
                    <div class="ddc-designer-item-header ${sec.is_hidden ? 'is-hidden-header' : ''}" onclick="
                        const isExp = this.classList.toggle('expanded');
                        const sl = document.getElementById('designer-sublist-${secId}');
                        if (sl) sl.style.display = isExp ? 'flex' : 'none';
                        const el = document.getElementById('composer-sec-${secId}');
                        if (el) {
                            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            el.style.borderColor = '#818cf8';
                            setTimeout(() => el.style.borderColor='', 1500);
                        }
                    ">
                        <div class="ddc-designer-item-title-group">
                            <span class="ddc-designer-chevron">›</span>
                            <strong>${escapeHTML(sec.title || sec.name)}</strong>
                            ${hiddenIcon}
                            ${bgIcon}
                        </div>
                        <div class="ddc-designer-item-meta">
                            ${badgeHtml}
                            <span class="ddc-designer-drag-handle">═</span>
                        </div>
                    </div>
                    <div class="ddc-designer-sublist" id="designer-sublist-${secId}" style="display: none;">
                        ${subitemsHtml}
                    </div>
                </div>
            `;
        });

        designerPanel.innerHTML = `
            <div class="ddc-designer-header">
                <div class="ddc-designer-header-top">
                    <span class="ddc-designer-title">Page Designer</span>
                    <div class="ddc-designer-icons">
                        <span class="ddc-designer-icon-btn" title="Add Section/Widget">➕</span>
                        <span class="ddc-designer-icon-btn" title="Device Preview">💻</span>
                        <span class="ddc-designer-icon-btn" title="Toggle Layout">◫</span>
                        <span class="ddc-designer-icon-btn" title="Close Panel">✕</span>
                    </div>
                </div>
                <div class="ddc-designer-subtitle">${escapeHTML(pagePath)}</div>
            </div>
            <div class="ddc-designer-list">
                ${designerItemsHtml}
            </div>
        `;
        workbench.appendChild(designerPanel);

        // --- Right Canvas: Page Composer (Images 2, 3, 4, 5) ---
        const composerCanvas = document.createElement('div');
        composerCanvas.className = 'ddc-composer-canvas';
        composerCanvas.id = 'ddc-composer-canvas';

        let sectionsCanvasHtml = `
            <div class="ddc-alert-disabled-banner">
                Alert banner top disabled. Click to Edit to set "Show Top Alert Banner" to True.
            </div>
        `;

        swData.sections.forEach((sec, sIdx) => {
            const secId = sec.section_id || `section-${sIdx + 1}`;
            let innerContentHtml = '';
            let sectionExtraClasses = sec.is_hidden ? 'is-hidden' : '';
            let badgeExtraClass = sec.is_hidden ? 'hidden-badge' : '';
            let badgeText = sec.is_hidden ? `${sec.title || sec.name} 🚫 (Hidden from View)` : (sec.title || sec.name);

            if (sec.is_hidden) {
                innerContentHtml = `
                    <div class="ddc-hidden-notice">
                        <span>🚫</span>
                        <span><strong>${escapeHTML(sec.title || sec.name)}</strong>: ${escapeHTML(sec.hidden_reason || 'This section is hidden from view in the Page Designer / template.')}</span>
                    </div>
                `;
            } else if (sec.columns_layout) {
                const colLayout = sec.columns_layout;

                if (colLayout.layout_type === 'image-right') {
                    // Content on Left, Image on Right (Image 2)
                    let contentWidgetsHtml = (colLayout.left_column.widgets || []).map(w => renderWidgetCardHtml(w)).join('');
                    let imgHtml = colLayout.right_column.image_url ? `
                        <img class="ddc-split-image-preview" src="${escapeHTML(colLayout.right_column.image_url)}" alt="Subaru Preview" />
                    ` : `<div class="ddc-no-image-placeholder">📷 Image Right Container</div>`;

                    innerContentHtml = `
                        <div class="ddc-image-split-container">
                            <div class="ddc-split-content-col">
                                ${contentWidgetsHtml}
                            </div>
                            <div class="ddc-split-image-col">
                                ${imgHtml}
                            </div>
                        </div>
                    `;
                } else if (colLayout.layout_type === 'image-left') {
                    // Image on Left, Content on Right (Image 3)
                    let imgHtml = colLayout.left_column.image_url ? `
                        <img class="ddc-split-image-preview" src="${escapeHTML(colLayout.left_column.image_url)}" alt="Subaru Fleet Preview" />
                    ` : `<div class="ddc-no-image-placeholder">📷 Image Left Container</div>`;
                    let contentWidgetsHtml = (colLayout.right_column.widgets || []).map(w => renderWidgetCardHtml(w)).join('');

                    innerContentHtml = `
                        <div class="ddc-image-split-container">
                            <div class="ddc-split-image-col">
                                ${imgHtml}
                            </div>
                            <div class="ddc-split-content-col">
                                ${contentWidgetsHtml}
                            </div>
                        </div>
                    `;
                } else if (colLayout.layout_type === 'fifty-fifty') {
                    // 2 Columns Side-by-Side 50/50 (Matching user screenshot)
                    let leftWidgetsHtml = (colLayout.left_column.widgets || []).map(w => renderWidgetCardHtml(w)).join('');
                    let rightWidgetsHtml = (colLayout.right_column.widgets || []).map(w => renderWidgetCardHtml(w)).join('');

                    innerContentHtml = `
                        <div class="ddc-fifty-fifty-container">
                            <div class="ddc-half-col">
                                ${leftWidgetsHtml || '<div class="ddc-empty-col-placeholder">Empty Left Column</div>'}
                            </div>
                            <div class="ddc-half-col">
                                ${rightWidgetsHtml || '<div class="ddc-empty-col-placeholder">Empty Right Column</div>'}
                            </div>
                        </div>
                    `;
                } else if (colLayout.layout_type === 'contact-map') {
                    // 2 Columns: Contact & Hours Left (~30%), Dynamic Map Right (~70%) (Image 1)
                    let leftWidgetsHtml = (colLayout.left_column && colLayout.left_column.widgets || []).map(w => renderWidgetCardHtml(w)).join('');
                    let rightWidgetsHtml = (colLayout.right_column && colLayout.right_column.widgets || []).map(w => renderWidgetCardHtml(w)).join('');

                    innerContentHtml = `
                        <div class="ddc-contact-map-container">
                            <div class="ddc-contact-map-left-col">
                                ${leftWidgetsHtml || '<div class="ddc-empty-col-placeholder">Contact Information & Hours</div>'}
                            </div>
                            <div class="ddc-contact-map-right-col">
                                ${rightWidgetsHtml || '<div class="ddc-empty-col-placeholder">Dynamic Google Map</div>'}
                            </div>
                        </div>
                    `;
                } else if (colLayout.layout_type === 'centered') {
                    // Centered Column Layout (Form Centered / Content Centered - Image 1)
                    const isForm = (sec.title || sec.name || '').toLowerCase().includes('form');
                    let centeredWidgetsHtml = (colLayout.widgets || sec.widgets || []).map(w => renderWidgetCardHtml(w)).join('');

                    innerContentHtml = `
                        <div class="ddc-centered-section-container">
                            <div class="ddc-centered-column ${isForm ? 'is-form' : ''}">
                                ${centeredWidgetsHtml}
                            </div>
                        </div>
                    `;
                } else if (colLayout.layout_type === 'thirds') {
                    // 3 Columns Side-by-Side (Images 4 & 5)
                    let thirdsColsHtml = (colLayout.columns || []).map(c => `
                        <div class="ddc-third-col">
                            ${(c.widgets || []).map(w => renderWidgetCardHtml(w)).join('')}
                        </div>
                    `).join('');

                    innerContentHtml = `
                        <div class="ddc-thirds-container">
                            ${thirdsColsHtml}
                        </div>
                    `;
                } else if (colLayout.layout_type === 'srp') {
                    // Standard SRP multi-column (Facets left, Listing right)
                    let topWidgetsHtml = (colLayout.top_widgets || []).map(w => renderWidgetCardHtml(w)).join('');
                    let leftWidgetsHtml = (colLayout.left_column && colLayout.left_column.widgets || []).map(w => renderWidgetCardHtml(w)).join('');
                    let rightWidgetsHtml = (colLayout.right_column && colLayout.right_column.widgets || []).map(w => renderWidgetCardHtml(w)).join('');

                    innerContentHtml = `
                        <div class="ddc-composer-section-widgets">
                            ${topWidgetsHtml}
                            <div class="ddc-columns-container">
                                <div class="ddc-column-facets">
                                    <span class="ddc-column-label">Left Facets Column</span>
                                    ${leftWidgetsHtml}
                                </div>
                                <div class="ddc-column-listing">
                                    <span class="ddc-column-label">Right Listing Column</span>
                                    ${rightWidgetsHtml}
                                </div>
                            </div>
                        </div>
                    `;
                } else {
                    // Fallback for general multi-column without facets label
                    let allW = (colLayout.widgets || sec.widgets || []);
                    if (!allW.length && colLayout.left_column && colLayout.left_column.widgets) {
                        allW = allW.concat(colLayout.left_column.widgets);
                    }
                    if (colLayout.right_column && colLayout.right_column.widgets) {
                        allW = allW.concat(colLayout.right_column.widgets);
                    }
                    let fallbackWidgetsHtml = allW.map(w => renderWidgetCardHtml(w)).join('');
                    innerContentHtml = `
                        <div class="ddc-composer-section-widgets">
                            ${fallbackWidgetsHtml}
                        </div>
                    `;
                }
            } else {
                // Standard section with sequential widgets
                let widgetsHtml = '';
                if (sec.widgets && sec.widgets.length > 0) {
                    widgetsHtml = sec.widgets.map(w => renderWidgetCardHtml(w)).join('');
                } else {
                    widgetsHtml = `<div style="color: var(--text-muted); font-style: italic; padding: 0.5rem;">No widgets detected</div>`;
                }

                if (sec.has_bg_image && sec.image_url) {
                    innerContentHtml = `
                        <div class="ddc-bg-image-section" style="background-image: url('${escapeHTML(sec.image_url)}');">
                            <div class="ddc-bg-image-overlay">
                                <span class="ddc-bg-indicator-badge">🖼️ Background Image Overlaid</span>
                                <div class="ddc-composer-section-widgets">
                                    ${widgetsHtml}
                                </div>
                            </div>
                        </div>
                    `;
                } else {
                    const isCentered = (sec.title || sec.name || '').toLowerCase().includes('centered') || sec.layout_type === 'centered';
                    const isForm = (sec.title || sec.name || '').toLowerCase().includes('form');
                    if (isCentered) {
                        innerContentHtml = `
                            <div class="ddc-centered-section-container">
                                <div class="ddc-centered-column ${isForm ? 'is-form' : ''}">
                                    ${widgetsHtml}
                                </div>
                            </div>
                        `;
                    } else {
                        innerContentHtml = `
                            <div class="ddc-composer-section-widgets">
                                ${widgetsHtml}
                            </div>
                        `;
                    }
                }
            }

            if (sec.has_bg_color && sec.bg_color) {
                const isCenteredSec = (sec.title || sec.name || '').toLowerCase().includes('centered') || sec.layout_type === 'centered';
                const innerDashedClass = isCenteredSec ? 'ddc-composer-section-bg-inner' : 'ddc-composer-section-dashed';
                innerContentHtml = `
                    <div class="ddc-section-bg-wrapper" style="background-color: ${escapeHTML(sec.bg_color)};">
                        <div class="${innerDashedClass}">
                            ${innerContentHtml}
                        </div>
                    </div>
                `;
                sectionExtraClasses += ' has-bg-container';
            }

            if (sec.columns_layout && sec.columns_layout.layout_type === 'fifty-fifty') {
                sectionExtraClasses += ' is-fifty-fifty';
            }

            sectionsCanvasHtml += `
                <div class="ddc-composer-section ${sectionExtraClasses}" id="composer-sec-${secId}">
                    <div class="ddc-composer-section-badge ${badgeExtraClass}">${escapeHTML(badgeText)}</div>
                    ${innerContentHtml}
                </div>
            `;
        });

        composerCanvas.innerHTML = sectionsCanvasHtml;
        workbench.appendChild(composerCanvas);
        container.appendChild(workbench);

        // 3. View Switcher Event Handlers
        const btnComposer = document.getElementById('btn-view-composer');
        const btnDesigner = document.getElementById('btn-view-designer');
        const btnSplit = document.getElementById('btn-view-split');

        function setViewMode(mode) {
            [btnComposer, btnDesigner, btnSplit].forEach(b => b.classList.remove('active'));
            if (mode === 'composer') {
                btnComposer.classList.add('active');
                workbench.classList.remove('split-mode');
                designerPanel.style.display = 'none';
                composerCanvas.style.display = 'block';
            } else if (mode === 'designer') {
                btnDesigner.classList.add('active');
                workbench.classList.remove('split-mode');
                designerPanel.style.display = 'block';
                composerCanvas.style.display = 'none';
            } else if (mode === 'split') {
                btnSplit.classList.add('active');
                workbench.classList.add('split-mode');
                designerPanel.style.display = 'block';
                composerCanvas.style.display = 'block';
            }
        }

        btnComposer.addEventListener('click', () => setViewMode('composer'));
        btnDesigner.addEventListener('click', () => setViewMode('designer'));
        btnSplit.addEventListener('click', () => setViewMode('split'));

        // If screen is large, default to split view; else composer canvas
        if (window.innerWidth >= 1200) {
            setViewMode('split');
        } else {
            setViewMode('composer');
        }

        // 4. Real-time Search Filter Handler
        const filterInput = document.getElementById('ddc-filter-input');
        if (filterInput) {
            filterInput.addEventListener('input', (e) => {
                const query = e.target.value.toLowerCase().trim();
                const allWidgetEls = container.querySelectorAll('.ddc-widget-wrapper, .ddc-placeholder-box');
                allWidgetEls.forEach(el => {
                    const text = el.getAttribute('data-widget-filter') || el.textContent.toLowerCase();
                    if (!query || text.includes(query)) {
                        el.style.display = '';
                    } else {
                        el.style.display = 'none';
                    }
                });

                // Also filter designer sidebar subitems
                const designerSubitems = container.querySelectorAll('.ddc-designer-subitem');
                designerSubitems.forEach(el => {
                    const text = el.textContent.toLowerCase();
                    if (!query || text.includes(query)) {
                        el.style.display = '';
                    } else {
                        el.style.display = 'none';
                    }
                });
            });
        }
    }


    // PDF Download
    const pdfBtn = document.getElementById('download-pdf-btn');
    if (pdfBtn) {
        pdfBtn.addEventListener('click', async () => {
            if (!lastScanData) return;
            pdfBtn.disabled = true;
            pdfBtn.innerHTML = '<div class="loader" style="width:14px; height:14px;"></div> Generating…';

            const caseNum = document.getElementById('case-number-input')?.value.trim() || '';
            const payload = {
                url: lastScanData.url,
                bugs: currentBugs,
                case_number: caseNum
            };

            try {
                const resp = await fetch('/api/generate-pdf', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                if (!resp.ok) throw new Error('PDF generation failed');

                const contentType = resp.headers.get('content-type') || '';
                let blob;
                let downloadFilename = caseNum ? `${caseNum}.pdf` : 'Bug-Report.pdf';

                if (contentType.includes('application/json')) {
                    const data = await resp.json();
                    if (data.is_relay && data.job_id) {
                        const jobResult = await pollRelayPdfJob(data.job_id);
                        if (jobResult && jobResult.pdf_base64) {
                            if (jobResult.filename) downloadFilename = jobResult.filename;
                            const byteCharacters = atob(jobResult.pdf_base64);
                            const byteNumbers = new Array(byteCharacters.length);
                            for (let i = 0; i < byteCharacters.length; i++) {
                                byteNumbers[i] = byteCharacters.charCodeAt(i);
                            }
                            const byteArray = new Uint8Array(byteNumbers);
                            blob = new Blob([byteArray], { type: 'application/pdf' });
                        } else {
                            throw new Error('No PDF payload returned from Home PC worker.');
                        }
                    } else {
                        throw new Error('Unexpected JSON response from server.');
                    }
                } else {
                    blob = await resp.blob();
                }

                const blobUrl = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = blobUrl;
                a.download = downloadFilename;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(blobUrl);
            } catch (err) {
                alert('Could not generate PDF: ' + err.message);
            } finally {
                pdfBtn.disabled = false;
                pdfBtn.textContent = '⬇ Download PDF';
            }
        });
    }


    function escapeHTML(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }
    window.renderResults = renderResults;
});

// Global functions for copy buttons
window.copyToClipboard = function (btnElement) {
    const codeElement = btnElement.parentElement.nextElementSibling.querySelector('code');
    let textToCopy = codeElement.innerText; // Unescaped text

    // Smartsheet Sanitation: Remove ;, " and line breaks
    textToCopy = textToCopy
        .replace(/;/g, ',')
        .replace(/"/g, "'")
        .replace(/\r?\n|\r/g, ' ');

    navigator.clipboard.writeText(textToCopy).then(() => {
        const originalText = btnElement.innerText;
        btnElement.innerText = 'Copied!';
        btnElement.style.color = '#58a6ff';

        setTimeout(() => {
            btnElement.innerText = originalText;
            btnElement.style.color = 'var(--text-muted)';
        }, 2000);
    }).catch(err => {
        console.error('Failed to copy: ', err);
    });
};

window.copyBugToClipboard = function (btn, platform, type, category, message) {
    // Format: Platform | Type | Category | Message
    let textToCopy = `${platform} | ${type} | ${category} | ${message}`;

    // Smartsheet Sanitation: Remove ;, " and line breaks
    textToCopy = textToCopy
        .replace(/;/g, ',')
        .replace(/"/g, "'")
        .replace(/\r?\n|\r/g, ' ');

    navigator.clipboard.writeText(textToCopy).then(() => {
        const originalHTML = btn.innerHTML;
        btn.innerHTML = '<span>Copied!</span>';
        btn.classList.add('copied');

        setTimeout(() => {
            btn.innerHTML = originalHTML;
            btn.classList.remove('copied');
        }, 2000);
    }).catch(err => {
        console.error('Failed to copy: ', err);
    });
};
window.switchMediaTab = function (tab) {
    const desktopView = document.getElementById('media-view-desktop');
    const mobileView = document.getElementById('media-view-mobile');
    const desktopTab = document.getElementById('tab-desktop');
    const mobileTab = document.getElementById('tab-mobile');

    if (tab === 'desktop') {
        desktopView.style.display = 'block';
        mobileView.style.display = 'none';
        desktopTab.classList.add('active');
        mobileTab.classList.remove('active');
    } else {
        desktopView.style.display = 'none';
        mobileView.style.display = 'block';
        desktopTab.classList.remove('active');
        mobileTab.classList.add('active');
    }
};

window.saveInventoryCorrection = function() {
    const btn = document.getElementById('correction-save-btn');
    const input = document.getElementById('correction-input');
    const newFilter = input.value.trim();
    const url = document.getElementById('url-input').value.trim();
    
    if (!newFilter || !url) return;
    
    const originalText = btn.innerText;
    btn.innerText = 'Saving...';
    btn.disabled = true;
    
    fetch('/api/save-correction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url, filter_url: newFilter })
    })
    .then(async r => {
        let data = await r.json();
        if (data && data.is_relay && data.job_id) {
            data = await pollRelayJob(data.job_id);
        }
        return data;
    })
    .then(data => {
        if (data.status === 'ok') {
            btn.innerText = 'Saved!';
            btn.style.backgroundColor = '#2e7d32';
            setTimeout(() => {
                document.getElementById('correction-container').style.display = 'none';
                document.getElementById('correction-toggle-btn').style.display = 'inline-block';
                btn.innerText = originalText;
                btn.style.backgroundColor = '#4caf50';
                btn.disabled = false;
                
                // Update the UI link to show the new filter
                const linkEl = document.getElementById('inventory-filter-link');
                linkEl.textContent = newFilter;
                linkEl.href = new URL(newFilter, url).href;
            }, 1500);
        } else {
            alert('Error saving correction: ' + data.message);
            btn.innerText = originalText;
            btn.disabled = false;
        }
    })
    .catch(err => {
        console.error(err);
        alert('Failed to contact server');
        btn.innerText = originalText;
        btn.disabled = false;
    });
};

async function saveScanToHistory(data) {
    if (!data || !data.success) return;
    try {
        const caseNum = (document.getElementById('case-number-input')?.value || data.case_id || '').trim();
        const rawUrl = (document.getElementById('url-input')?.value || data.url || '').trim();
        let pathStr = '';
        if (rawUrl) {
            try { pathStr = new URL(rawUrl, window.location.origin).pathname; } catch(e) { pathStr = rawUrl; }
        }

        const payload = {
            id: caseNum || `D-${Date.now().toString().slice(-6)}`,
            title: data.page_title || (document.getElementById('expected-title-input')?.value || '').trim() || 'Scanned Page',
            url: rawUrl,
            path: pathStr,
            timestamp: Math.floor(Date.now() / 1000),
            has_bugs: Array.isArray(data.bugs) && data.bugs.length > 0,
            bug_count: Array.isArray(data.bugs) ? data.bugs.length : 0,
            bugs: data.bugs || [],
            full_result: data
        };

        await fetch('/api/save-history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
    } catch(e) {
        console.error('Failed to auto-save scan to history:', e);
    }
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// ==========================================
// HISTORY MODAL LOGIC
// ==========================================

const historyBtn = document.getElementById('history-btn');
const historyModal = document.getElementById('history-modal');
const closeHistoryBtn = document.getElementById('close-history-btn');
const historyList = document.getElementById('history-list');
const historySearch = document.getElementById('history-search');

let allHistoryData = [];

if (historyBtn && historyModal && closeHistoryBtn) {
    historyBtn.addEventListener('click', async () => {
        historyModal.style.display = 'flex';
        historyList.innerHTML = '<li style="text-align:center; color:var(--text-muted); padding: 1.5rem;">Loading history...</li>';
        
        try {
            const res = await fetch('/api/history');
            const data = await res.json();
            allHistoryData = Array.isArray(data) ? data : [];
            renderHistory(allHistoryData);
        } catch (e) {
            console.error(e);
            historyList.innerHTML = '<li style="text-align:center; color:#ff7b72; padding: 1.5rem;">Failed to load history.</li>';
        }
    });

    closeHistoryBtn.addEventListener('click', () => {
        historyModal.style.display = 'none';
        if (historySearch) historySearch.value = '';
    });

    // Close on overlay click
    historyModal.addEventListener('click', (e) => {
        if (e.target === historyModal) {
            historyModal.style.display = 'none';
            if (historySearch) historySearch.value = '';
        }
    });

    // Search filter
    if (historySearch) {
        historySearch.addEventListener('input', (e) => {
            const query = e.target.value.toLowerCase();
            const filtered = allHistoryData.filter(item => {
                const idMatch = item.id && item.id.toLowerCase().includes(query);
                const titleMatch = item.title && item.title.toLowerCase().includes(query);
                const pathMatch = item.path && item.path.toLowerCase().includes(query);
                const bugMatch = item.bugs && JSON.stringify(item.bugs).toLowerCase().includes(query);
                return idMatch || titleMatch || pathMatch || bugMatch;
            });
            renderHistory(filtered);
        });
    }
}

function renderHistory(items) {
    if (!historyList) return;
    if (!items || items.length === 0) {
        historyList.innerHTML = '<li style="text-align:center; color:var(--text-muted); padding: 1.5rem;">No matching history records found.</li>';
        return;
    }

    historyList.innerHTML = '';
    items.forEach(item => {
        const li = document.createElement('li');
        li.className = 'history-item';
        li.style.cursor = 'pointer';

        let timeStr = '';
        if (item.timestamp) {
            const d = new Date(item.timestamp * 1000);
            timeStr = d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        }

        const bugCount = item.bug_count !== undefined ? item.bug_count : (Array.isArray(item.bugs) ? item.bugs.length : null);
        const hasBugs = item.has_bugs !== undefined ? item.has_bugs : (bugCount && bugCount > 0);

        let badgeHtml = '';
        if (bugCount === 0 || hasBugs === false) {
            badgeHtml = `<span class="history-badge pass">✅ 0 Bugs (PASS)</span>`;
        } else if (bugCount > 0 || hasBugs === true) {
            badgeHtml = `<span class="history-badge fail">❌ ${bugCount || 1} Bug${bugCount === 1 ? '' : 's'} (FAIL)</span>`;
        } else {
            badgeHtml = `<span class="history-badge info">ℹ️ Audited</span>`;
        }

        const titleTxt = item.title || item.path || 'Scanned Page';
        const pathTxt = item.path || item.url || '';
        const idTxt = item.id || 'N/A';

        li.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom: 0.4rem; gap: 0.5rem;">
                <span class="history-title" style="font-weight: 600; color: var(--text-main); font-size: 0.95rem; word-break: break-word;">${escapeHtml(titleTxt)}</span>
                ${badgeHtml}
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; font-size: 0.8rem; color: var(--text-muted); flex-wrap: wrap; gap: 0.4rem;">
                <div>
                    <strong style="color: #a78bfa; margin-right: 0.5rem;">📁 ${escapeHtml(idTxt)}</strong>
                    <span>${escapeHtml(pathTxt)}</span>
                </div>
                <span>${timeStr}</span>
            </div>
        `;

        li.addEventListener('click', async () => {
            if (historyModal) historyModal.style.display = 'none';
            if (historySearch) historySearch.value = '';

            const caseNumberInput = document.getElementById('case-number-input');
            const urlInput = document.getElementById('url-input');

            if (item.id && caseNumberInput) caseNumberInput.value = item.id;
            if (item.url && urlInput) urlInput.value = item.url;
            else if (item.path && urlInput && !urlInput.value) urlInput.value = item.path;

            const fnRender = window.renderResults;
            if (item.full_result && typeof item.full_result === 'object' && fnRender) {
                fnRender(item.full_result);
                const resultsArea = document.getElementById('results-area');
                if (resultsArea) {
                    resultsArea.style.display = 'block';
                    resultsArea.scrollIntoView({ behavior: 'smooth' });
                }
            } else {
                try {
                    const res = await fetch(`/api/history?id=${encodeURIComponent(item.id || item.url)}`);
                    const resData = await res.json();
                    if (resData.success && resData.data && resData.data.full_result && fnRender) {
                        fnRender(resData.data.full_result);
                        const resultsArea = document.getElementById('results-area');
                        if (resultsArea) {
                            resultsArea.style.display = 'block';
                            resultsArea.scrollIntoView({ behavior: 'smooth' });
                        }
                    } else if (urlInput && urlInput.value) {
                        const submitBtn = document.getElementById('submit-btn');
                        if (submitBtn) submitBtn.click();
                    }
                } catch(e) {
                    if (urlInput && urlInput.value) {
                        const submitBtn = document.getElementById('submit-btn');
                        if (submitBtn) submitBtn.click();
                    }
                }
            }
        });

        historyList.appendChild(li);
    });
}

// -----------------------------------------------------------------------------
// IMAGE BANK CONTROLLER
// -----------------------------------------------------------------------------
const imageBankBtn = document.getElementById('image-bank-btn');
const imageBankModal = document.getElementById('image-bank-modal');
const closeImageBankBtn = document.getElementById('close-image-bank-btn');
const imgBankGrid = document.getElementById('image-bank-grid');

const makeSelect = document.getElementById('img-bank-make-select');
const modelSelect = document.getElementById('img-bank-model-select');
const yearSelect = document.getElementById('img-bank-year-select');
const conditionSelect = document.getElementById('img-bank-condition-select');
const categorySelect = document.getElementById('img-bank-category-select');
const searchInput = document.getElementById('img-bank-search-input');
const reclassifyBtn = document.getElementById('img-bank-reclassify-btn');

if (imageBankBtn && imageBankModal) {
    imageBankBtn.addEventListener('click', () => {
        imageBankModal.style.display = 'flex';
        loadBankStats();
        fetchImageBankAssets();
    });
}

if (closeImageBankBtn && imageBankModal) {
    closeImageBankBtn.addEventListener('click', () => {
        imageBankModal.style.display = 'none';
    });
}

[makeSelect, modelSelect, yearSelect, conditionSelect, categorySelect].forEach(select => {
    if (select) {
        select.addEventListener('change', () => fetchImageBankAssets());
    }
});

if (reclassifyBtn) {
    reclassifyBtn.addEventListener('click', async () => {
        if (!confirm('¿Deseas reclasificar todo el banco de imágenes con las nuevas reglas de año, marca, modelo y categorías?')) return;
        reclassifyBtn.disabled = true;
        reclassifyBtn.textContent = '⏳ Reclasificando...';
        try {
            const res = await fetch('/api/image-bank/reclassify', { method: 'POST' });
            const data = await res.json();
            if (data.success) {
                alert(`¡Banco reclasificado con éxito!\nMakes: ${data.stats.makes}\nModels: ${data.stats.models}\nYears: ${data.stats.years}`);
                await loadBankStats();
                await fetchImageBankAssets();
            } else {
                alert('Error al reclasificar: ' + (data.error || 'Desconocido'));
            }
        } catch(e) {
            alert('Error de conexión al reclasificar: ' + e.message);
        } finally {
            reclassifyBtn.disabled = false;
            reclassifyBtn.textContent = '🔄 Reclasificar Banco';
        }
    });
}

if (searchInput) {
    let debounceTimer;
    searchInput.addEventListener('input', () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => fetchImageBankAssets(), 350);
    });
}

async function loadBankStats() {
    try {
        const res = await fetch('/api/image-bank/stats');
        const data = await res.json();
        if (data.success && data.stats) {
            const stats = data.stats;
            if (makeSelect) {
                const cur = makeSelect.value;
                makeSelect.innerHTML = '<option value="">All Makes</option>';
                stats.makes.forEach(m => {
                    const opt = document.createElement('option');
                    opt.value = m.make;
                    opt.textContent = `${m.make} (${m.count})`;
                    makeSelect.appendChild(opt);
                });
                if (cur) makeSelect.value = cur;
            }
            if (modelSelect) {
                const cur = modelSelect.value;
                modelSelect.innerHTML = '<option value="">All Models</option>';
                stats.models.forEach(m => {
                    const opt = document.createElement('option');
                    opt.value = m.model;
                    opt.textContent = `${m.model} (${m.count})`;
                    modelSelect.appendChild(opt);
                });
                if (cur) modelSelect.value = cur;
            }
            if (yearSelect && stats.years) {
                const cur = yearSelect.value;
                yearSelect.innerHTML = '<option value="">All Years</option>';
                stats.years.forEach(y => {
                    const opt = document.createElement('option');
                    opt.value = y.year;
                    opt.textContent = `${y.year} (${y.count})`;
                    yearSelect.appendChild(opt);
                });
                if (cur) yearSelect.value = cur;
            }
        }
    } catch(err) {
        console.warn('Failed to load Image Bank stats:', err);
    }
}

async function fetchImageBankAssets() {
    if (!imgBankGrid) return;
    imgBankGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 2rem; color: #aaa;">Loading harvested assets...</div>';

    const make = makeSelect ? makeSelect.value : '';
    const model = modelSelect ? modelSelect.value : '';
    const year = yearSelect ? yearSelect.value : '';
    const condition = conditionSelect ? conditionSelect.value : 'all';
    const category = categorySelect ? categorySelect.value : 'all';
    const search = searchInput ? searchInput.value.trim() : '';

    const params = new URLSearchParams();
    if (year) params.append('year', year);
    if (make) params.append('make', make);
    if (model) params.append('model', model);
    if (condition && condition !== 'all') params.append('condition', condition);
    if (category && category !== 'all') params.append('category', category);
    if (search) params.append('search', search);

    try {
        const res = await fetch(`/api/image-bank?${params.toString()}`);
        const data = await res.json();

        const totalEl = document.getElementById('img-bank-total-count');
        if (totalEl) totalEl.textContent = data.total || 0;

        if (!data.success || !data.assets || data.assets.length === 0) {
            imgBankGrid.innerHTML = `
                <div style="grid-column: 1/-1; text-align: center; padding: 3rem 1rem; color: #888;">
                    <div style="font-size: 2rem; margin-bottom: 0.5rem;">🔍</div>
                    <p style="margin:0;">No harvested images found matching the selected filters.</p>
                    <p style="font-size:0.8rem; color:#666; margin-top:0.3rem;">Audit more dealer landing pages to automatically populate the Image Bank!</p>
                </div>
            `;
            return;
        }

        imgBankGrid.innerHTML = '';
        data.assets.forEach(asset => {
            const card = document.createElement('div');
            card.style.cssText = 'background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; overflow: hidden; display: flex; flex-direction: column; position: relative;';

            const catBadgeColors = {
                'performance': '#ff9800',
                'lifestyle': '#8bc34a',
                'interior': '#9c27b0',
                'service': '#ff5722',
                'exterior': '#2196f3',
                'safety': '#4caf50',
                'technology': '#00bcd4',
                'trims': '#e91e63',
                'general': '#78909c'
            };
            const catColor = catBadgeColors[asset.category] || '#78909c';

            const titleParts = [];
            if (asset.year) titleParts.push(asset.year);
            if (asset.make && asset.make !== 'unknown') titleParts.push(asset.make);
            if (asset.model && asset.model !== 'unknown') titleParts.push(asset.model);
            const vehicleTitle = titleParts.length > 0 ? titleParts.join(' ') : 'Vehicle Asset';

            card.innerHTML = `
                <div style="position: relative; width: 100%; height: 160px; background: #0c0c12; display: flex; align-items: center; justify-content: center; overflow: hidden;">
                    <a href="${escapeHtml(asset.image_url)}" target="_blank" rel="noreferrer" title="Click to view full resolution" style="display: flex; align-items: center; justify-content: center; width: 100%; height: 100%;">
                        <img src="${escapeHtml(asset.image_url)}" alt="${escapeHtml(asset.alt_text || vehicleTitle)}" referrerpolicy="no-referrer" style="max-width: 100%; max-height: 100%; object-fit: contain;" onerror="this.onerror=null; this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'100\\' height=\\'100\\' viewBox=\\'0 0 24 24\\' fill=\\'none\\' stroke=\\'%23666\\' stroke-width=\\'2\\'><rect x=\\'3\\' y=\\'3\\' width=\\'18\\' height=\\'18\\' rx=\\'2\\'/><circle cx=\\'8.5\\' cy=\\'8.5\\' r=\\'1.5\\'/><polyline points=\\'21 15 16 10 5 21\\'/></svg>';">
                    </a>
                    
                    <span style="position: absolute; top: 6px; right: 6px; background: rgba(0,0,0,0.75); color: #4fc3f7; font-size: 0.7rem; font-weight: 700; padding: 2px 6px; border-radius: 10px; border: 1px solid rgba(79,195,247,0.4);">
                        🔥 ${asset.use_count} ${asset.use_count === 1 ? 'use' : 'uses'}
                    </span>

                    <span style="position: absolute; top: 6px; left: 6px; background: ${catColor}; color: #fff; font-size: 0.65rem; font-weight: 700; padding: 2px 6px; border-radius: 4px; text-transform: uppercase;">
                        ${escapeHtml(asset.category)}
                    </span>
                </div>

                <div style="padding: 0.7rem; display: flex; flex-direction: column; flex-grow: 1; justify-content: space-between;">
                    <div>
                        <div style="display: flex; justify-content: space-between; font-size: 0.8rem; font-weight: 600; color: #fff; margin-bottom: 0.3rem;">
                            <span>${escapeHtml(vehicleTitle)}</span>
                            <span style="color: #aaa; font-size: 0.75rem; text-transform: capitalize;">${escapeHtml(asset.condition || 'General')}</span>
                        </div>
                        <p style="font-size: 0.75rem; color: #bbb; margin: 0 0 0.5rem 0; line-clamp: 2; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;" title="${escapeHtml(asset.alt_text || asset.section_title || asset.surrounding_text || '')}">
                            ${escapeHtml(asset.alt_text || asset.section_title || asset.surrounding_text || 'No text snippet')}
                        </p>
                    </div>

                    <div style="display: grid; grid-template-columns: 1fr auto; gap: 0.4rem; margin-top: 0.4rem;">
                        <button class="copy-img-btn secondary-btn" style="font-size: 0.75rem; padding: 0.35rem;" data-url="${escapeHtml(asset.image_url)}">
                            📋 Copiar Link
                        </button>
                        <button class="delete-img-btn icon-btn" style="background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.4); color: #ff6b6b; padding: 0.35rem 0.6rem; border-radius: 6px; font-size: 0.8rem;" title="Eliminar imagen del banco">
                            🗑️
                        </button>
                    </div>
                </div>
            `;

            const copyBtn = card.querySelector('.copy-img-btn');
            if (copyBtn) {
                copyBtn.addEventListener('click', () => {
                    navigator.clipboard.writeText(asset.image_url);
                    copyBtn.textContent = '✅ Copied!';
                    setTimeout(() => { copyBtn.textContent = '📋 Copy Link'; }, 1500);
                });
            }

            const delBtn = card.querySelector('.delete-img-btn');
            if (delBtn) {
                delBtn.addEventListener('click', async () => {
                    if (!confirm(`Are you sure you want to delete this image from the database?\n\nMake: ${asset.make || 'Unknown'}\nModel: ${asset.model || 'Unknown'}`)) return;
                    try {
                        delBtn.disabled = true;
                        delBtn.textContent = '⏳';
                        const res = await fetch(`/api/image-bank?id=${asset.id}`, { method: 'DELETE' });
                        const resData = await res.json();
                        if (resData.success) {
                            card.style.transition = 'all 0.3s ease';
                            card.style.opacity = '0';
                            card.style.transform = 'scale(0.85)';
                            setTimeout(() => {
                                card.remove();
                                const totalEl = document.getElementById('img-bank-total-count');
                                if (totalEl) {
                                    const currentVal = parseInt(totalEl.textContent) || 0;
                                    totalEl.textContent = Math.max(0, currentVal - 1);
                                }
                            }, 300);
                        } else {
                            alert('Error deleting image: ' + (resData.error || 'Unknown error'));
                            delBtn.disabled = false;
                            delBtn.textContent = '🗑️';
                        }
                    } catch(e) {
                        console.error('Error deleting asset:', e);
                        alert('Error connecting to the server.');
                        delBtn.disabled = false;
                        delBtn.textContent = '🗑️';
                    }
                });
            }

            imgBankGrid.appendChild(card);
        });
    } catch(err) {
        console.error('Error fetching Image Bank assets:', err);
        imgBankGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 2rem; color: #ff6b6b;">Failed to load Image Bank assets.</div>';
    }
}

// ==========================================
// REPORT TOOL BUG & REVIEW CASES CONTROLLER
// ==========================================
const reportToolBugBtn = document.getElementById('report-tool-bug-btn');
const reportBugModal = document.getElementById('report-bug-modal');
const closeReportBugBtn = document.getElementById('close-report-bug-btn');
const cancelReportBugBtn = document.getElementById('cancel-report-bug-btn');
const submitReportBugBtn = document.getElementById('submit-report-bug-btn');
const reportBugTargetUrl = document.getElementById('report-bug-target-url');
const reportBugCommentInput = document.getElementById('report-bug-comment-input');

const toolBugsBtn = document.getElementById('tool-bugs-btn');
const toolBugsBadge = document.getElementById('tool-bugs-badge');
const toolBugsModal = document.getElementById('tool-bugs-modal');
const closeToolBugsBtn = document.getElementById('close-tool-bugs-btn');
const toolBugsSearch = document.getElementById('tool-bugs-search');
const toolBugsListContainer = document.getElementById('tool-bugs-list-container');

let allReportedToolBugs = [];

function buildAiDebugPrompt(bugItem) {
    const scan = bugItem.full_scan_data || {};
    const url = bugItem.url || scan.url || 'N/A';
    const caseId = bugItem.case_id || scan.case_id || 'N/A';
    const path = bugItem.path || '';
    const title = bugItem.title || scan.page_title || '';
    const comment = bugItem.user_comment || 'No specific comment provided.';

    let prompt = `<USER_REQUEST>\n`;
    prompt += `Hello AI, there is an incorrect report/bug identified in the QA Tool:\n\n`;
    prompt += `📍 CASE DETAILS:\n`;
    prompt += `- URL: ${url}\n`;
    prompt += `- Case #: ${caseId}\n`;
    if (path) prompt += `- Path: ${path}\n`;
    if (title) prompt += `- Title: ${title}\n`;
    prompt += `\n💬 PROBLEM EXPLANATION / EXPECTED TOOL OUTPUT:\n`;
    prompt += `${comment}\n\n`;

    prompt += `📊 DATA CAPTURED BY TOOL:\n`;
    prompt += `- Total H1 Tags: ${scan.count ?? 'N/A'} (Valid: ${scan.h1_valid ?? 'N/A'})\n`;
    if (scan.h1s && Array.isArray(scan.h1s)) {
        prompt += `- H1 Text(s): ${scan.h1s.map(h => `"${h.text}"`).join(', ')}\n`;
    }
    if (scan.bugs && Array.isArray(scan.bugs) && scan.bugs.length > 0) {
        prompt += `- Bugs Detected by Tool: ${JSON.stringify(scan.bugs, null, 2)}\n`;
    } else {
        prompt += `- Bugs Detected by Tool: None (0 bugs)\n`;
    }

    if (scan.inventory_validation) {
        const inv = scan.inventory_validation;
        prompt += `\n🛒 INVENTORY VALIDATION TOOL DATA:\n`;
        prompt += `- Status: ${inv.status || 'N/A'}\n`;
        prompt += `- Recommendation / Type: ${inv.recommendation || inv.match_type || 'N/A'}\n`;
        prompt += `- Current Page Vehicles: ${inv.current_vehicles ?? 'N/A'}\n`;
        prompt += `- Target Filter URL: ${inv.target_filter_url || 'N/A'}\n`;
        prompt += `- Target Filter Vehicles: ${inv.target_vehicles ?? 'N/A'}\n`;
        prompt += `- Matched Configs: ${JSON.stringify(inv.configs || inv.matched_configs || [])}\n`;
        prompt += `- Full Inventory Validation Payload:\n\`\`\`json\n${JSON.stringify(inv, null, 2)}\n\`\`\`\n`;
    }

    if (scan.custom_cta_results) {
        prompt += `\n🔗 CUSTOM CTA EVALUATION TOOL DATA:\n\`\`\`json\n${JSON.stringify(scan.custom_cta_results, null, 2)}\n\`\`\`\n`;
    }

    if (scan.custom_rules_validation) {
        prompt += `\n📋 CUSTOM RULES DATA:\n\`\`\`json\n${JSON.stringify(scan.custom_rules_validation, null, 2)}\n\`\`\`\n`;
    }

    prompt += `\nWhy is the tool inferring or failing in this case, and how can we resolve it in the tool logic or app.py patterns?\n`;
    prompt += `</USER_REQUEST>`;

    return prompt;
}

async function updateToolBugsBadge() {
    if (!toolBugsBadge) return;
    try {
        const res = await fetch('/api/tool-bugs');
        const data = await res.json();
        if (data.success && Array.isArray(data.data)) {
            const count = data.data.length;
            toolBugsBadge.textContent = count;
            toolBugsBadge.style.display = count > 0 ? 'inline-block' : 'none';
        }
    } catch (e) {
        console.warn('Failed to update tool bugs badge:', e);
    }
}

if (reportToolBugBtn && reportBugModal) {
    reportToolBugBtn.addEventListener('click', () => {
        const activeData = window.lastScanData || (typeof lastScanData !== 'undefined' ? lastScanData : null);
        const activeUrl = activeData?.url || document.getElementById('url-input')?.value || '';
        if (reportBugTargetUrl) reportBugTargetUrl.value = activeUrl;
        if (reportBugCommentInput) reportBugCommentInput.value = '';
        reportBugModal.style.display = 'flex';
    });
}

if (closeReportBugBtn && reportBugModal) {
    closeReportBugBtn.addEventListener('click', () => {
        reportBugModal.style.display = 'none';
    });
}
if (cancelReportBugBtn && reportBugModal) {
    cancelReportBugBtn.addEventListener('click', () => {
        reportBugModal.style.display = 'none';
    });
}
if (reportBugModal) {
    reportBugModal.addEventListener('click', (e) => {
        if (e.target === reportBugModal) reportBugModal.style.display = 'none';
    });
}

if (submitReportBugBtn) {
    submitReportBugBtn.addEventListener('click', async () => {
        const rawUrl = (reportBugTargetUrl ? reportBugTargetUrl.value : '').trim() || (document.getElementById('url-input')?.value || '').trim();
        const comment = (reportBugCommentInput ? reportBugCommentInput.value : '').trim();

        if (!rawUrl) {
            alert('Please perform or enter a target URL before reporting a bug.');
            return;
        }

        const activeData = window.lastScanData || (typeof lastScanData !== 'undefined' ? lastScanData : null);
        const caseId = (document.getElementById('case-number-input')?.value || activeData?.case_id || '').trim() || `CASE-${Date.now().toString().slice(-6)}`;
        let pathStr = '';
        try { pathStr = new URL(rawUrl).pathname; } catch(e) { pathStr = rawUrl; }

        const scanPayload = activeData || { url: rawUrl, case_id: caseId };
        
        const tempBugObj = {
            case_id: caseId,
            url: rawUrl,
            path: pathStr,
            title: scanPayload.page_title || (document.getElementById('expected-title-input')?.value || '').trim(),
            user_comment: comment,
            full_scan_data: scanPayload
        };

        const debugPrompt = buildAiDebugPrompt(tempBugObj);

        submitReportBugBtn.disabled = true;
        submitReportBugBtn.textContent = 'Submitting...';

        try {
            const res = await fetch('/api/report-bug', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...tempBugObj,
                    debug_prompt: debugPrompt
                })
            });

            const data = await res.json();
            if (data.success) {
                submitReportBugBtn.textContent = 'Submitted!';
                submitReportBugBtn.style.backgroundColor = '#4caf50';
                setTimeout(() => {
                    reportBugModal.style.display = 'none';
                    submitReportBugBtn.disabled = false;
                    submitReportBugBtn.textContent = 'Submit Bug Report';
                    submitReportBugBtn.style.backgroundColor = '#ff9800';
                    updateToolBugsBadge();
                }, 1200);
            } else {
                alert('Error submitting report: ' + (data.error || data.message));
                submitReportBugBtn.disabled = false;
                submitReportBugBtn.textContent = 'Submit Bug Report';
            }
        } catch(err) {
            console.error('Failed to submit tool bug report:', err);
            alert('Failed to connect to server.');
            submitReportBugBtn.disabled = false;
            submitReportBugBtn.textContent = 'Submit Bug Report';
        }
    });
}

if (toolBugsBtn && toolBugsModal) {
    toolBugsBtn.addEventListener('click', () => {
        toolBugsModal.style.display = 'flex';
        loadAndRenderToolBugs();
    });
}

if (closeToolBugsBtn && toolBugsModal) {
    closeToolBugsBtn.addEventListener('click', () => {
        toolBugsModal.style.display = 'none';
        if (toolBugsSearch) toolBugsSearch.value = '';
    });
}

if (toolBugsModal) {
    toolBugsModal.addEventListener('click', (e) => {
        if (e.target === toolBugsModal) {
            toolBugsModal.style.display = 'none';
            if (toolBugsSearch) toolBugsSearch.value = '';
        }
    });
}

if (toolBugsSearch) {
    toolBugsSearch.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase();
        const filtered = allReportedToolBugs.filter(item => {
            const idMatch = item.id && item.id.toLowerCase().includes(query);
            const caseMatch = item.case_id && item.case_id.toLowerCase().includes(query);
            const urlMatch = item.url && item.url.toLowerCase().includes(query);
            const commentMatch = item.user_comment && item.user_comment.toLowerCase().includes(query);
            return idMatch || caseMatch || urlMatch || commentMatch;
        });
        renderToolBugsList(filtered);
    });
}

async function loadAndRenderToolBugs() {
    if (!toolBugsListContainer) return;
    toolBugsListContainer.innerHTML = '<div style="text-align:center; color:#aaa; padding: 2rem;">Loading reported tool bugs...</div>';

    try {
        const res = await fetch('/api/tool-bugs');
        const data = await res.json();
        allReportedToolBugs = (data.success && Array.isArray(data.data)) ? data.data : [];
        renderToolBugsList(allReportedToolBugs);
        updateToolBugsBadge();
    } catch(err) {
        console.error('Failed to load tool bugs:', err);
        toolBugsListContainer.innerHTML = '<div style="text-align:center; color:#ff6b6b; padding: 2rem;">Failed to load reported bugs.</div>';
    }
}

function renderToolBugsList(items) {
    if (!toolBugsListContainer) return;

    if (!items || items.length === 0) {
        toolBugsListContainer.innerHTML = `
            <div style="text-align: center; padding: 3rem 1rem; color: #888;">
                <div style="font-size: 2rem; margin-bottom: 0.5rem;">🎉</div>
                <p style="margin: 0; font-size: 0.95rem;">No reported tool bugs found!</p>
                <p style="font-size: 0.8rem; color: #666; margin-top: 0.3rem;">If you notice any wrong inventory matching or CTA evaluation, click "🐛 Report Tool Error" on the audit page.</p>
            </div>
        `;
        return;
    }

    toolBugsListContainer.innerHTML = '';
    items.forEach(bug => {
        const card = document.createElement('div');
        card.style.cssText = 'background: rgba(255,255,255,0.03); border: 1px solid rgba(255, 152, 0, 0.3); border-radius: 8px; padding: 1rem; position: relative; display: flex; flex-direction: column; gap: 0.6rem;';

        const d = bug.timestamp ? new Date(bug.timestamp * 1000) : new Date();
        const timeStr = d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        const scan = bug.full_scan_data || {};
        const inv = scan.inventory_validation || {};

        let invSnippet = '';
        if (inv && (inv.status || inv.recommendation)) {
            invSnippet = `
                <div style="background: rgba(0,0,0,0.3); padding: 0.5rem 0.8rem; border-radius: 6px; font-size: 0.78rem; font-family: monospace; color: #ffcc80;">
                    <div>⚠️ <strong>Validation:</strong> ${inv.status || 'N/A'} | ${inv.recommendation || inv.match_type || ''}</div>
                    <div>🚙 <strong>Vehicles:</strong> Current Page: ${inv.current_vehicles ?? 'N/A'} vs Target Filter: ${inv.target_vehicles ?? 'N/A'}</div>
                    ${inv.target_filter_url ? `<div style="word-break: break-all;">🔗 <strong>Target Filter:</strong> ${inv.target_filter_url}</div>` : ''}
                </div>
            `;
        }

        const debugPromptText = bug.debug_prompt || buildAiDebugPrompt(bug);

        card.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 0.5rem;">
                <div>
                    <span style="font-weight: 700; color: #ffb74d; font-size: 0.95rem; margin-right: 0.6rem;">📁 Case: ${escapeHtml(bug.case_id || 'N/A')}</span>
                    <span style="font-size: 0.8rem; color: #888;">${timeStr}</span>
                </div>
                <div style="display: flex; gap: 0.4rem; align-items: center;">
                    <button class="view-bug-case-btn secondary-btn" style="padding: 2px 8px; font-size: 0.78rem; border: 1px solid #4fc3f7; color: #4fc3f7; border-radius: 4px;" title="Ver y cargar este caso abajo en el tool">
                        🔍 Ver en Tool
                    </button>
                    <button class="delete-bug-btn icon-btn" style="color: #ff6b6b; padding: 2px 6px;" title="Delete bug report">🗑️</button>
                </div>
            </div>

            <div style="font-size: 0.85rem; word-break: break-all;">
                <a href="${escapeHtml(bug.url)}" target="_blank" style="color: #4fc3f7; text-decoration: none; font-weight: 500;">
                    🔗 ${escapeHtml(bug.url)}
                </a>
            </div>

            ${bug.user_comment ? `
                <div style="background: rgba(255, 152, 0, 0.08); border-left: 3px solid #ff9800; padding: 0.5rem 0.8rem; border-radius: 0 4px 4px 0; font-size: 0.85rem; color: #eee;">
                    <strong>💬 Reported Issue:</strong> ${escapeHtml(bug.user_comment)}
                </div>
            ` : ''}

            ${invSnippet}

            <div style="display: flex; justify-content: flex-end; gap: 0.6rem; margin-top: 0.4rem;">
                <button class="view-bug-case-btn-bottom secondary-btn" style="font-size: 0.82rem; padding: 0.4rem 0.8rem; border-radius: 6px; border: 1px solid #4fc3f7; color: #4fc3f7; display: flex; align-items: center; gap: 0.3rem;">
                    🔍 Cargar Caso en el Tool
                </button>
                <button class="copy-ai-prompt-btn primary-btn" style="background: linear-gradient(135deg, #7c4dff, #651fff); color: white; font-weight: 600; font-size: 0.82rem; padding: 0.4rem 0.8rem; border-radius: 6px; display: flex; align-items: center; gap: 0.4rem;">
                    📋 Copiar Info para AI
                </button>
            </div>
        `;

        const handleViewCase = () => {
            if (toolBugsModal) toolBugsModal.style.display = 'none';
            const caseInput = document.getElementById('case-number-input');
            const urlInput = document.getElementById('url-input');
            const titleInput = document.getElementById('expected-title-input');
            if (bug.case_id && caseInput) caseInput.value = bug.case_id;
            if (bug.url && urlInput) urlInput.value = bug.url;
            if (bug.title && titleInput) titleInput.value = bug.title;

            const fnRender = window.renderResults;
            const scanData = bug.full_scan_data;
            if (scanData && scanData.url && fnRender) {
                fnRender(scanData);
                const resultsArea = document.getElementById('results-area');
                if (resultsArea) {
                    resultsArea.style.display = 'block';
                    resultsArea.scrollIntoView({ behavior: 'smooth' });
                }
            } else if (urlInput && urlInput.value) {
                const submitBtn = document.getElementById('submit-btn');
                if (submitBtn) submitBtn.click();
            }
        };

        const viewBtns = card.querySelectorAll('.view-bug-case-btn, .view-bug-case-btn-bottom');
        viewBtns.forEach(btn => btn.addEventListener('click', handleViewCase));

        const copyBtn = card.querySelector('.copy-ai-prompt-btn');
        if (copyBtn) {
            copyBtn.addEventListener('click', () => {
                navigator.clipboard.writeText(debugPromptText).then(() => {
                    const origText = copyBtn.innerHTML;
                    copyBtn.innerHTML = '✅ Copied for AI!';
                    copyBtn.style.background = '#2e7d32';
                    setTimeout(() => {
                        copyBtn.innerHTML = origText;
                        copyBtn.style.background = 'linear-gradient(135deg, #7c4dff, #651fff)';
                    }, 2200);
                }).catch(err => {
                    console.error('Clipboard error:', err);
                    alert('Failed to copy to clipboard.');
                });
            });
        }

        const deleteBtn = card.querySelector('.delete-bug-btn');
        if (deleteBtn) {
            deleteBtn.addEventListener('click', async () => {
                if (!confirm('Are you sure you want to delete this bug report?')) return;
                try {
                    const res = await fetch(`/api/tool-bugs?id=${encodeURIComponent(bug.id)}`, { method: 'DELETE' });
                    const resData = await res.json();
                    if (resData.success) {
                        card.remove();
                        allReportedToolBugs = allReportedToolBugs.filter(b => b.id !== bug.id);
                        updateToolBugsBadge();
                        if (allReportedToolBugs.length === 0) renderToolBugsList([]);
                    }
                } catch(e) {
                    console.error('Failed to delete bug report:', e);
                }
            });
        }

        toolBugsListContainer.appendChild(card);
    });
}

// Bookmarklet Modal Controller
const DYNAMICS_BOOKMARKLET_CODE = `javascript:(function(){var DYNAMICS_ICON_REGEX=/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u200B-\\u200D\\u202A-\\u202E\\u2500-\\u25FF\\u2600-\\u27BF\\uE000-\\uF8FF\\uFFF0-\\uFFFF]/g;function cleanFieldText(val){if(!val)return '';return val.replace(DYNAMICS_ICON_REGEX,'').trim();}function cleanCtaPayload(val){if(!val)return '';var cleaned=val.replace(DYNAMICS_ICON_REGEX,' ').trim();var lines=cleaned.split(/[\\r\\n]+/).map(function(l){var trimmed=l.replace(/^[•\\-\\*\\s\\u25A1\\u25A0\\u2022\\u00A0]+/g,'').trim();trimmed=trimmed.replace(/\\b(calls\\s*to\\s*action|links|ctas(\\s*and\\s*links)?)\\b/gi,'').trim();trimmed=trimmed.replace(/^[:\\-\\s\\t]+|[:\\-\\s\\t]+$/g,'').trim();return trimmed;}).filter(function(l){return l&&/[a-zA-Z0-9]/.test(l);});return lines.join('\\n');}function getDocs(){var docs=[document];try{var iframes=document.querySelectorAll('iframe');for(var f=0;f<iframes.length;f++){try{var d=iframes[f].contentDocument||(iframes[f].contentWindow&&iframes[f].contentWindow.document);if(d&&docs.indexOf(d)===-1)docs.push(d);}catch(e){}}}catch(e){}return docs;}function extractValFromEl(el,excludeKeys){if(!el)return '';var dataId=(el.getAttribute('data-id')||'').toLowerCase();for(var k=0;k<excludeKeys.length;k++){if(dataId.indexOf(excludeKeys[k].toLowerCase())!==-1)return '';}if(dataId.indexOf('label-container')!==-1||dataId.indexOf('-label')!==-1||el.tagName==='LABEL'){return '';}var inps=el.querySelectorAll('input,textarea');for(var i=0;i<inps.length;i++){var iv=(inps[i].value||inps[i].getAttribute('value')||'').trim();if(iv)return iv;}if(el.tagName==='INPUT'||el.tagName==='TEXTAREA'){var ev=(el.value||el.getAttribute('value')||'').trim();if(ev)return ev;}var links=el.querySelectorAll('a');for(var j=0;j<links.length;j++){var aTxt=(links[j].innerText||links[j].textContent||'').trim();if(aTxt&&!/^(open|visit|link|http|https|website|click|view)$/i.test(aTxt))return aTxt;var aHref=(links[j].getAttribute('href')||'').trim();if(aHref&&!aHref.startsWith('javascript:')&&aHref!=='#'&&aHref.indexOf('.')!==-1)return aHref;}var ctrls=el.querySelectorAll('[data-id*="fieldControl" i],[role="textbox"],[data-id*="value" i]');for(var c=0;c<ctrls.length;c++){var cTxt=(ctrls[c].innerText||ctrls[c].textContent||'').replace(DYNAMICS_ICON_REGEX,'').trim();if(cTxt)return cTxt;}var txt=(el.innerText||el.textContent||'').replace(DYNAMICS_ICON_REGEX,'').trim();return txt;}function getF(keys,excludeKeys,labelTexts){excludeKeys=excludeKeys||[];keys=keys||[];labelTexts=labelTexts||[];var docs=getDocs();for(var d=0;d<docs.length;d++){var doc=docs[d];for(var i=0;i<keys.length;i++){var els=doc.querySelectorAll('[data-id*="'+keys[i]+'" i]');for(var j=0;j<els.length;j++){var val=extractValFromEl(els[j],excludeKeys);if(val&&val.trim()){var isLbl=false;for(var l=0;l<labelTexts.length;l++){if(val.trim().toLowerCase()===labelTexts[l].toLowerCase()){isLbl=true;break;}}if(!isLbl)return val.trim();}}}}if(labelTexts&&labelTexts.length>0){for(var d2=0;d2<docs.length;d2++){var doc2=docs[d2];for(var l2=0;l2<labelTexts.length;l2++){var target=labelTexts[l2].toLowerCase();var labels=doc2.querySelectorAll('label,span[role="presentation"]');for(var b=0;b<labels.length;b++){var lText=(labels[b].innerText||labels[b].textContent||'').replace(DYNAMICS_ICON_REGEX,'').replace(/[\\s\\*:]+/g,'').replace(/\\uD83D\\uDD12/g,'').trim().toLowerCase();if(lText===target){var row=labels[b].parentElement;for(var up=0;up<5&&row;up++){var inp=row.querySelector('input,textarea');if(inp&&inp.value&&inp.value.trim()&&inp.value.trim().toLowerCase()!==target)return inp.value.trim();var lnk=row.querySelector('a');if(lnk){var lt=(lnk.innerText||lnk.textContent||'').trim();if(lt&&lt.toLowerCase()!==target)return lt;var lh=(lnk.getAttribute('href')||'').trim();if(lh&&lh.indexOf('.')!==-1&&!lh.startsWith('javascript:'))return lh;}var tb=row.querySelector('[role="textbox"],[data-id*="value" i]');if(tb){var tt=(tb.innerText||tb.textContent||'').replace(DYNAMICS_ICON_REGEX,'').trim();if(tt&&tt.toLowerCase()!==target)return tt;}row=row.parentElement;}}}}}}return '';}function getSiteOrigin(u){if(!u)return '';var s=u.trim();if(!/^https?:\\/\\//i.test(s))s='https://'+s;try{return new URL(s).origin;}catch(e){var m=s.match(/^(https?:\\/\\/[^\\/\\?\\#]+)/i);return m?m[1]:'';}}var delId=cleanFieldText(getF(['deliverablenumber.fieldControl','deliverableid.fieldControl','ticketnumber.fieldControl','deliverableid','deliverable_number']));if(!delId){var params=new URLSearchParams(window.location.search);var rawId=params.get('id')||'';if(rawId)delId=rawId.split('-')[0].toUpperCase();}var title=cleanFieldText(getF(['ddcms_name.fieldControl','ddcms_name','ddcms_h1','ddcms_title','h1title.fieldControl','targeth1.fieldControl','pagetitle.fieldControl','h1','name.fieldControl'],['account','customer','parentaccount','owner','createdby','modifiedby','header_crmformheader','dealer','quickview']));var copy=cleanFieldText(getF(['completedcopy.fieldControl','completedcopy']));var url=cleanFieldText(getF(['completedpageurl.fieldControl','completedpageurl']));var httpIdx=url.indexOf('http');if(httpIdx!==-1){url=url.substring(httpIdx).split(/[\\s\\)\\'"]/)[0];}var ctas=cleanCtaPayload(getF(['callstoaction.fieldControl','callstoaction']));var links=cleanCtaPayload(getF(['links.fieldControl','links']));var combinedCtas=[];if(ctas)combinedCtas.push(ctas);if(links)combinedCtas.push(links);var details=cleanFieldText(getF(['ddcms_details.fieldControl','ddcms_details','details.fieldControl','details','specialinstructions'],['copywriting']));var rawPageEx=cleanFieldText(getF(['ddcms_pageexample.fieldControl','ddcms_pageexample','pageexample.fieldControl','pageexample'],[],['Page Example']));var primaryUrl='';if(rawPageEx){var trimmedEx=rawPageEx.trim();if(/^https?:\\/\\//i.test(trimmedEx)){primaryUrl=trimmedEx;}else if(trimmedEx.indexOf('//')===0){primaryUrl='https:'+trimmedEx;}else if(/^www\\./i.test(trimmedEx)){primaryUrl='https://'+trimmedEx;}else{var dealerOrigin=getSiteOrigin(url);var normPath=trimmedEx.indexOf('/')===0?trimmedEx:('/'+trimmedEx);primaryUrl=dealerOrigin?(dealerOrigin+normPath):normPath;}}var payload={deliverable_id:delId,deliverable_url:window.location.href,title:title,completed_copy:copy,completed_page_url:url,ctas_and_links:combinedCtas.join('\\n'),special_instructions:details,page_example_raw:rawPageEx,page_example_url:primaryUrl,page_example_live_url:primaryUrl,page_example_cms_url:'',page_example_path:rawPageEx?(rawPageEx.indexOf('/')===0?rawPageEx:('/'+rawPageEx)):'',page_example_type:/^https?:\\/\\//i.test(rawPageEx)?'direct':'resolved',website:'',product_fulfillment_account:'',source:'bookmarklet',timestamp:Date.now()};var qaUrl='https://qa-tool-brown.vercel.app';var jsonStr=JSON.stringify(payload);try{fetch('http://127.0.0.1:5000/api/save-extracted-dynamics',{method:'POST',mode:'cors',headers:{'Content-Type':'application/json'},body:jsonStr}).catch(function(){});}catch(e){}fetch(qaUrl+'/api/save-extracted-dynamics',{method:'POST',mode:'cors',headers:{'Content-Type':'application/json'},body:jsonStr}).then(function(){window.open(qaUrl,'_blank');}).catch(function(){window.open(qaUrl,'_blank');});})();`;

function initBookmarkletModal() {
    const bookmarkletBtn = document.getElementById('bookmarklet-btn');
    const bookmarkletModal = document.getElementById('bookmarklet-modal');
    const closeBookmarkletBtn = document.getElementById('close-bookmarklet-btn');
    const draggableLink = document.getElementById('draggable-bookmarklet-link');
    const codeTextarea = document.getElementById('bookmarklet-code-textarea');
    const copyCodeBtn = document.getElementById('copy-bookmarklet-code-btn');

    if (draggableLink) {
        draggableLink.href = DYNAMICS_BOOKMARKLET_CODE;
    }
    if (codeTextarea) {
        codeTextarea.value = DYNAMICS_BOOKMARKLET_CODE;
    }

    if (bookmarkletBtn && bookmarkletModal) {
        bookmarkletBtn.addEventListener('click', () => {
            bookmarkletModal.style.display = 'flex';
        });
    }

    if (closeBookmarkletBtn && bookmarkletModal) {
        closeBookmarkletBtn.addEventListener('click', () => {
            bookmarkletModal.style.display = 'none';
        });
    }

    if (bookmarkletModal) {
        bookmarkletModal.addEventListener('click', (e) => {
            if (e.target === bookmarkletModal) {
                bookmarkletModal.style.display = 'none';
            }
        });
    }

    if (copyCodeBtn && codeTextarea) {
        copyCodeBtn.addEventListener('click', () => {
            navigator.clipboard.writeText(DYNAMICS_BOOKMARKLET_CODE).then(() => {
                const origText = copyCodeBtn.textContent;
                copyCodeBtn.textContent = '✅ Copied!';
                copyCodeBtn.style.background = '#2e7d32';
                setTimeout(() => {
                    copyCodeBtn.textContent = origText;
                    copyCodeBtn.style.background = '';
                }, 2000);
            }).catch(err => {
                codeTextarea.select();
                document.execCommand('copy');
                alert('Bookmarklet code copied to clipboard!');
            });
        });
    }
}

document.addEventListener('DOMContentLoaded', () => {
    updateToolBugsBadge();
    initBookmarkletModal();
});
updateToolBugsBadge();
initBookmarkletModal();
