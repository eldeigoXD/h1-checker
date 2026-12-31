/**
 * DDC Composer Page Builder v3.0.0 — API-First Engine (100% HTTP fetch)
 * Runs inside the logged-in Dealer.com Composer tab via chrome.scripting.executeScript({ world: 'MAIN' })
 * using `credentials: 'include'`, inheriting the active session cookies automatically.
 *
 * Replaces fragile ExtJS clicks, Preference Editor dialogs, and drag-and-drop with the exact
 * Dealer.com REST & CommandExecutor endpoints captured from live Composer network traces.
 */
window.__DDC_COMPOSER_API_BUILDER__ = async function runComposerApiBuild(config, emitEvent) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (text, level = 'info') => {
    try { if (typeof emitEvent === 'function') emitEvent({ type: 'BUILDER_LOG', text, level }); } catch (e) {}
  };
  const step = (num, status, detail = '', shortLabel = '') => {
    try { if (typeof emitEvent === 'function') emitEvent({ type: 'BUILDER_STEP', step: num, status, detail, shortLabel }); } catch (e) {}
  };

  const trace = [];
  const t0 = performance.now();

  // 1. Detect siteId, admin base path, origin, and userId from current tab
  const detectContext = () => {
    const href = window.location.href || '';
    const origin = window.location.origin;

    // Match /cc-website/as/{siteId}/{siteId}-admin/...
    let siteId = '';
    let adminBase = '';
    const mAs = href.match(/\/cc-website\/as\/([^/]+)\/([^/]+)/i);
    if (mAs) {
      siteId = mAs[1];
      adminBase = `${origin}/cc-website/as/${mAs[1]}/${mAs[2]}`;
    } else {
      // Subdomain fallback: https://{siteId}.website.dealercenter.coxautoinc.com/...
      const mSub = origin.match(/^https?:\/\/([^.]+)\.website\.dealercenter\.coxautoinc\.com/i);
      if (mSub) {
        siteId = mSub[1];
        adminBase = `${origin}/cc-website/as/${siteId}/${siteId}-admin`;
      }
    }

    // Extract userId from page globals, scripts, or JWTAuth cookie
    let userId = '';
    try {
      const htmlSample = document.documentElement ? document.documentElement.innerHTML : '';
      const mUser = htmlSample.match(/"userId"\s*:\s*"([^"]{2,40})"/);
      if (mUser) userId = mUser[1];
    } catch (e) {}

    if (!userId) {
      try {
        const mJwt = document.cookie.match(/(?:^|;\s*)JWTAuth=([^;]+)/);
        if (mJwt && mJwt[1]) {
          const parts = mJwt[1].split('.');
          if (parts.length >= 2) {
            const payloadStr = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
            const jwtObj = JSON.parse(payloadStr);
            userId = jwtObj.sub || jwtObj.aid || jwtObj.username || '';
          }
        }
      } catch (e) {}
    }

    if (!userId) {
      try {
        const hdr = document.querySelector('.account-info, .user-name, [data-testid="user-name"]');
        if (hdr && hdr.textContent) {
          userId = hdr.textContent.trim().split(/\s+/)[0];
        }
      } catch (e) {}
    }

    return {
      origin,
      siteId,
      adminBase,
      userId: userId || 'admin',
      siteType: 'primary',
      locale: 'en_US'
    };
  };

  const ctx = detectContext();
  if (!ctx.siteId || !ctx.adminBase) {
    throw new Error('No se pudo detectar siteId en la URL actual. Asegúrate de estar dentro de Composer (website.dealercenter.coxautoinc.com).');
  }

  const CMS_API = `${ctx.adminBase}/cms-configurator/api`;
  const CMD_API = `${ctx.adminBase}/cms-configurator/api/commandExecutor/${ctx.siteId}`;
  const LEGACY_CMD = `${ctx.origin}/composer/views/CommandExecutor`;

  log(`🌐 [API Mode] Conectado: siteId="${ctx.siteId}", userId="${ctx.userId}"`, 'info');

  // 2. Resilient fetch helpers (automatic retry on 429/502/503/504)
  const fetchWithRetry = async (url, options, label = '') => {
    const delays = [0, 550, 1300];
    let lastErr = null;
    for (let i = 0; i < delays.length; i++) {
      if (delays[i] > 0) await sleep(delays[i]);
      try {
        const resp = await fetch(url, { credentials: 'include', ...options });
        const text = await resp.text();
        trace.push({
          t: Math.round(performance.now() - t0),
          label,
          status: resp.status,
          url: url.replace(ctx.origin, ''),
          respLen: text.length
        });
        if (resp.ok) {
          try { return { ok: true, status: resp.status, data: JSON.parse(text), raw: text }; }
          catch { return { ok: true, status: resp.status, data: text, raw: text }; }
        }
        if ([429, 502, 503, 504].includes(resp.status) && i < delays.length - 1) {
          log(`⚠️ Reintentando ${label} (HTTP ${resp.status})...`, 'warn');
          continue;
        }
        lastErr = new Error(`${label} falló (HTTP ${resp.status}): ${text.slice(0, 260)}`);
        break;
      } catch (err) {
        lastErr = err;
        if (i < delays.length - 1) {
          log(`⚠️ Reintentando ${label} (${err.message})...`, 'warn');
          continue;
        }
      }
    }
    throw lastErr || new Error(`${label} falló sin respuesta.`);
  };

  const apiPostJson = async (url, bodyObj, label) => {
    return fetchWithRetry(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json;charset=UTF-8',
        'Accept': 'application/json, text/plain, */*'
      },
      body: JSON.stringify(bodyObj)
    }, label);
  };

  const legacyCmd = async (cmdName, payloadObj, label) => {
    return fetchWithRetry(`${LEGACY_CMD}?cmd=${encodeURIComponent(cmdName)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'Accept': 'application/json, text/plain, */*'
      },
      body: 'json=' + encodeURIComponent(JSON.stringify(payloadObj))
    }, label || cmdName);
  };

  // Helper: map human section name from sidepanel layout to exact DDC sectionType + version
  const mapSectionSpec = (name) => {
    const n = String(name || '').trim().toLowerCase();
    if (!n || /^page title$/i.test(name)) return null; // Created automatically in step 1
    if (n.includes('raw html') || n === 'raw content' || n === 'raw-content-area') return { sectionType: 'raw-content-area', version: 1 };
    if (n.includes('inventory')) return { sectionType: 'inventory-search-results', version: 1 };
    if (n.includes('image left') || n === 'content-background-image-left') return { sectionType: 'content-background-image-left', version: 1 };
    if (n.includes('image right') || n === 'content-background-image-right') return { sectionType: 'content-background-image-right', version: 1 };
    if (n.includes('content centered') || n === 'content-centered') return { sectionType: 'content-centered', version: 1 };
    if (n.includes('content 50/50') || n.includes('fifty fifty')) return { sectionType: 'content-fifty-fifty', version: 1 };
    if (n.includes('empty - 50/50') || n.includes('empty 50/50')) return { sectionType: 'empty-fifty-fifty', version: 1 };
    if (n === 'empty' || n === 'empty-one') return { sectionType: 'empty-one', version: 1 };
    if (n.includes('lead form') || n.includes('form centered') || n === 'form-centered') return { sectionType: 'form-centered', version: 1 };
    if (n.includes('contact and map') || n.includes('map')) return { sectionType: 'map-hours', version: 2 };
    return { sectionType: 'content-centered', version: 1 };
  };

  const slugifyLabelKey = (txt, idx) => {
    const base = String(txt || `ITEM_${idx + 1}`)
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    return base || `ITEM_${idx + 1}`;
  };

  // Helper: flatten LoadPageGroups response map into normalized { groupId: [widgets] }
  const loadPageGroupsMap = async (pageId, pageAlias) => {
    const res = await legacyCmd('LoadPageGroups', {
      javaClass: 'com.dealer.cms.apps.composer.commands.sitebuilder.LoadPageGroups',
      pageId,
      pageAlias,
      siteId: ctx.siteId,
      accountId: ctx.siteId,
      userId: ctx.userId,
      siteType: ctx.siteType
    }, 'LoadPageGroups');

    const result = (res.data && res.data.result) ? res.data.result : (res.data || {});
    const rawMap = (result.widgetsByGroupId && result.widgetsByGroupId.map) ? result.widgetsByGroupId.map : {};
    const out = {};
    for (const [gid, val] of Object.entries(rawMap)) {
      const list = Array.isArray(val) ? val : (val && Array.isArray(val.list) ? val.list : []);
      out[gid] = list;
    }
    return out;
  };

  // Helper: extract numeric suffix from windowId like "...:content8" -> 8
  const extractWidgetNum = (windowId, prefix) => {
    const m = String(windowId || '').match(new RegExp(`:${prefix}(\\d+)$`, 'i'));
    return m ? parseInt(m[1], 10) : 9999;
  };

  // =====================================================================
  // MODE: assign_inventory_only OR assign_inventory_by_path (Instant HTTP binding!)
  // =====================================================================
  if (config.mode === 'assign_inventory_only' || config.mode === 'assign_inventory_by_path') {
    step(9, 'running', `Vinculando ${config.autoConfigId} por API...`, 'Vincular inventario');
    const qAlias = (config.pageAlias || '').trim();
    const targetPathRaw = (config.path || '').trim();
    const targetPath = targetPathRaw ? (targetPathRaw.startsWith('/') ? targetPathRaw : '/' + targetPathRaw) : '';
    let pageAlias = qAlias;

    // 1) Resolve pageAlias from path via CMS API when mode === 'assign_inventory_by_path'
    if (!pageAlias && targetPath) {
      const norm = (p) => String(p || '').trim().toLowerCase().replace(/\/+$/, '');
      const wanted = norm(targetPath);

      // Try direct page lookup endpoints
      const lookupUrls = [
        `${CMS_API}/sites/${ctx.siteId}/pages?path=${encodeURIComponent(targetPath)}`,
        `${CMS_API}/pages/${ctx.siteId}/path?path=${encodeURIComponent(targetPath)}`,
        `${CMS_API}/sites/${ctx.siteId}/pages`
      ];
      for (const lUrl of lookupUrls) {
        try {
          const r = await fetchWithRetry(lUrl, { method: 'GET', headers: { Accept: 'application/json' } }, trace, 'LookupPageByPath');
          const d = r.data;
          if (d && typeof d === 'object' && !Array.isArray(d) && d.alias && (!d.path || norm(d.path) === wanted)) {
            pageAlias = d.alias;
            break;
          }
          const arr = Array.isArray(d) ? d : (d && (d.pages || d.items || d.data || d.results)) || [];
          if (Array.isArray(arr)) {
            const hit = arr.find((p) => p && norm(p.path) === wanted && p.alias);
            if (hit) {
              pageAlias = hit.alias;
              break;
            }
          }
        } catch (e) {}
      }
    }

    // 2) Fallback: extract from active page DOM (single-page mode)
    if (!pageAlias) {
      try {
        const html = document.documentElement.innerHTML;
        const m = html.match(/SITEBUILDER_[A-Z0-9_]+/);
        if (m) pageAlias = m[0];
      } catch (e) {}
    }

    if (!pageAlias) {
      throw new Error(`No se encontró pageAlias para "${targetPath || 'página actual'}". Abre esa página en Composer o verifica que el path exista.`);
    }

    const pageId = `${ctx.siteId}_${pageAlias}`;
    const groupsMap = await loadPageGroupsMap(pageId, pageAlias);
    let invWinId = '';
    for (const widgets of Object.values(groupsMap)) {
      for (const w of widgets) {
        if (w.portlet === 'ws-inv-data' && w.windowId) {
          invWinId = w.windowId;
          break;
        }
      }
      if (invWinId) break;
    }
    if (!invWinId) invWinId = `${pageAlias}:inventory-data-bus2`;

    await legacyCmd('SetWindowPreferences', {
      javaClass: 'com.dealer.cms.apps.composer.commands.prefs.SetWindowPreferences',
      preferences: [{
        javaClass: 'com.dealer.cms.apps.composer.model.WindowPreferenceDTO',
        preferenceName: 'listing.config.id',
        preferenceValue: config.autoConfigId
      }],
      windowId: invWinId,
      portletId: 'ws-inv-data',
      siteId: ctx.siteId,
      accountId: ctx.siteId,
      userId: ctx.userId,
      siteType: ctx.siteType
    }, 'SetInventoryConfig');

    step(9, 'done', `Filtro "${config.autoConfigId}" asignado en ${invWinId} ✅`);
    log(`✅ [API Mode] ${targetPath || pageAlias} → "${config.autoConfigId}" vinculado.`, 'success');
    return { ok: true, mode: 'api', path: targetPath, pageAlias, pageId, invWinId, trace };
  }

  // =====================================================================
  // FULL BUILD MODE (100% HTTP fetch — Steps 1 to 9)
  // =====================================================================
  let pageAlias = '';
  let pageId = '';

  try {
    // STEP 1-4: CREATE PAGE
    step(1, 'running', 'Iniciando creación vía API HTTP...', 'Crear página');
    step(2, 'done', 'Saltado (API directa sin menú UI)');
    step(3, 'done', `Title: "${config.title.slice(0, 40)}" | Path: ${config.path}`);

    const cleanPath = config.path.startsWith('/') ? config.path : '/' + config.path;
    const baseCreatePayload = {
      localeData: {
        en_US: { title: config.title, path: cleanPath },
        es_US: { title: config.title, path: cleanPath }
      },
      primaryLocale: 'en_US',
      externalEditable: true,
      sections: [{ sectionType: 'title' }],
      templatePageId: null,
      templateSiteId: null
    };
    const createPayload = { ...baseCreatePayload };
    if (config.addHtmlSitemap) {
      createPayload.htmEntry = { label: '', target: '_self' };
    }
    if (config.addXmlSitemap) {
      createPayload.xmlEntry = {
        changeFrequency: 'weekly',
        priority: 0.9,
        startDate: Date.now(),
        endDate: null
      };
    }

    let createRes;
    try {
      createRes = await apiPostJson(`${CMS_API}/sites/${ctx.siteId}/pages`, createPayload, 'CreatePage');
    } catch (firstErr) {
      const hadSitemapEntries = Boolean(createPayload.htmEntry || createPayload.xmlEntry);
      if (hadSitemapEntries) {
        log(`⚠️ [API] CreatePage con sitemap falló (${firstErr.message}). Reintentando sin htmEntry/xmlEntry (sitio sin sitemaps)...`, 'warn');
        createRes = await apiPostJson(`${CMS_API}/sites/${ctx.siteId}/pages`, baseCreatePayload, 'CreatePage:noSitemap');
      } else {
        throw firstErr;
      }
    }
    const sitemapInfo = [
      createPayload.htmEntry ? 'HTML' : '',
      createPayload.xmlEntry ? 'XML' : ''
    ].filter(Boolean).join(' + ');
    if (sitemapInfo) {
      log(`🗺️ [API] Sitemaps incluidos en CreatePage: ${sitemapInfo}`, 'info');
    }
    const createdPage = createRes.data || {};
    pageAlias = createdPage.alias;
    pageId = createdPage.id || `${ctx.siteId}_${pageAlias}`;
    if (!pageAlias) {
      throw new Error(`CreatePage no devolvió alias: ${String(createRes.raw).slice(0, 200)}`);
    }

    step(1, 'done', 'Sesión HTTP verificada.');
    step(4, 'done', `Página creada → alias: ${pageAlias}`);
    log(`✅ [API] Página creada: ${pageAlias} (${cleanPath})`, 'success');

    // STEP 5: ADD ALL SECTIONS IN ORDER
    const rawSections = Array.isArray(config.layoutSections) ? config.layoutSections : [];
    const sectionSpecs = rawSections.map(mapSectionSpec).filter(Boolean);
    step(5, 'running', `Añadiendo ${sectionSpecs.length} secciones por API...`, 'Añadir secciones');

    const addedBgGroups = { left: 0, right: 0, list: [] };
    let emptySectionIndex = -1; // 1-based section order (1 = title)
    for (let i = 0; i < sectionSpecs.length; i++) {
      const spec = sectionSpecs[i];
      await apiPostJson(
        `${CMS_API}/pages/${ctx.siteId}/alias/${encodeURIComponent(pageAlias)}/section/0`,
        { version: spec.version, sectionType: spec.sectionType },
        `AddSection:${spec.sectionType}`
      );
      const secOrder = i + 2; // +1 for 1-based, +1 for initial title section
      if (spec.sectionType === 'content-background-image-left') {
        addedBgGroups.left++;
        addedBgGroups.list.push(`background-image-left-${addedBgGroups.left}`);
      } else if (spec.sectionType === 'content-background-image-right') {
        addedBgGroups.right++;
        addedBgGroups.list.push(`background-image-right-${addedBgGroups.right}`);
      } else if (spec.sectionType === 'empty-one' && emptySectionIndex === -1) {
        emptySectionIndex = secOrder;
      }
    }

    step(5, 'done', `${sectionSpecs.length} secciones creadas en orden (${sectionSpecs.map(s => s.sectionType).join(' → ')})`);
    log(`✅ [API] ${sectionSpecs.length} secciones añadidas.`, 'success');

    // Load exact group map so we know every widget windowId & empty-one group!
    let groupsMap = await loadPageGroupsMap(pageId, pageAlias);

    // If FAQs enabled and we have an empty-one section, insert ws-accordion-content via SavePage (NO DRAG & DROP!)
    const faqsEnabled = Boolean(config.faqs && config.faqs.enabled && Array.isArray(config.faqs.items) && config.faqs.items.length > 0);
    if (faqsEnabled) {
      let emptyGroupId = '';
      if (emptySectionIndex > 0) {
        emptyGroupId = `${emptySectionIndex}-1-1-1-1`;
      }
      if (!emptyGroupId || !(emptyGroupId in groupsMap)) {
        // Fallback: search for empty-one group prefix or first empty group near the bottom
        const emptyCandidates = Object.entries(groupsMap)
          .filter(([gid, list]) => Array.isArray(list) && list.length === 0 && gid.endsWith('-1-1-1-1'))
          .sort((a, b) => parseInt(b[0], 10) - parseInt(a[0], 10));
        if (emptyCandidates.length > 0) emptyGroupId = emptyCandidates[0][0];
      }

      if (emptyGroupId) {
        log(`🧩 [API] Insertando "Accordion Content" en grupo "${emptyGroupId}" vía SavePage...`, 'info');
        const saveGroups = {};
        for (const [gid, list] of Object.entries(groupsMap)) {
          saveGroups[gid] = {
            javaClass: 'java.util.List',
            list: list.map((w) => ({
              javaClass: w.javaClass || 'com.dealer.cms.apps.composer.model.WidgetDTO',
              windowId: w.windowId || '',
              portlet: w.portlet,
              type: w.type || undefined,
              editable: w.editable !== false,
              preferences: null,
              overrides: null,
              hiddenDeviceDefaults: w.hiddenDeviceDefaults || undefined
            }))
          };
        }
        if (!saveGroups[emptyGroupId]) {
          saveGroups[emptyGroupId] = { javaClass: 'java.util.List', list: [] };
        }
        saveGroups[emptyGroupId].list.push({
          javaClass: 'com.dealer.cms.apps.composer.model.WidgetDTO',
          windowId: '',
          portlet: 'ws-accordion-content',
          type: 'ACCORDION-CONTENT',
          editable: true,
          preferences: null,
          overrides: null,
          hiddenDeviceDefaults: { tablet: 'false', desktop: 'false', mobile: 'false' }
        });

        await apiPostJson(`${CMD_API}?cmd=SavePage`, {
          siteId: ctx.siteId,
          locale: ctx.locale,
          javaClass: 'com.dealer.composer.commands.sitebuilder.SavePage',
          groups: { javaClass: 'java.util.HashMap', map: saveGroups },
          externalEditable: true,
          pageId,
          pageAlias,
          pageTitle: '',
          groupPage: false,
          isCreator: false,
          pagePath: cleanPath,
          accountId: ctx.siteId,
          userId: ctx.userId,
          siteType: ctx.siteType
        }, 'SavePage:AddAccordion');

        // Refresh groupsMap to grab exact accordion-content1 windowId
        groupsMap = await loadPageGroupsMap(pageId, pageAlias);
        log('✅ [API] Widget Accordion Content insertado (0 drag & drop).', 'success');
      } else {
        log('⚠️ [API] No se encontró grupo empty-one para insertar FAQs Accordion.', 'warn');
      }
    }

    // Collect widget windowIds from groupsMap
    let rawContentWinId = '';
    const seoContentWidgets = [];
    let accordionWinId = '';
    let invDataBusWinId = '';
    let contactFormWinId = '';

    for (const [gid, list] of Object.entries(groupsMap)) {
      for (const w of list) {
        const portlet = w.portlet || '';
        const wid = w.windowId || '';
        if (portlet === 'v9.widgets.content.raw.v1' && !rawContentWinId) {
          rawContentWinId = wid;
        } else if (portlet === 'v9.widgets.content.default.v1' && wid) {
          // Exclude inventory disclaimer slot (inside section with ws-inv-listing / 3-4-1-2-3)
          const hasDisclaimerSibling = list.some((s) => (s.portlet || '').includes('disclaimer'));
          if (!hasDisclaimerSibling) {
            seoContentWidgets.push({ groupId: gid, windowId: wid, num: extractWidgetNum(wid, 'content') });
          }
        } else if ((portlet.toLowerCase().includes('accordion') || String(w.type || '').toUpperCase().includes('ACCORDION')) && !accordionWinId) {
          accordionWinId = wid;
        } else if (portlet === 'ws-inv-data' && !invDataBusWinId) {
          invDataBusWinId = wid;
        } else if (portlet === 'v9.widgets.contact.form.v1' && !contactFormWinId) {
          contactFormWinId = wid;
        }
      }
    }

    seoContentWidgets.sort((a, b) => a.num - b.num);

    // STEP 6: INJECT BREADCRUMBS (desktop + mobile) + ALL SEO CONTENT BLOCKS + BLANK PLACEHOLDER HEADINGS
    step(6, 'running', 'Inyectando Breadcrumbs y bloques SEO...', 'Inyectar contenido');

    if (config.breadcrumbHtml && config.breadcrumbHtml.trim()) {
      const bcWid = rawContentWinId || `${pageAlias}:raw-content1`;
      const bcBody = { en_US: config.breadcrumbHtml.trim() };
      await apiPostJson(
        `${CMS_API}/sites/${ctx.siteId}/sitecontent?windowId=${encodeURIComponent(bcWid)}&device=desktop`,
        bcBody,
        'SaveBreadcrumb:desktop'
      );
      await apiPostJson(
        `${CMS_API}/sites/${ctx.siteId}/sitecontent?windowId=${encodeURIComponent(bcWid)}&device=mobile`,
        bcBody,
        'SaveBreadcrumb:mobile'
      );
      log('✅ [API] Breadcrumbs guardados en Desktop + Mobile.', 'success');
    }

    const seoBlocks = Array.isArray(config.seoBlocks) ? config.seoBlocks : [];
    let savedBlocksCount = 0;
    for (let i = 0; i < seoBlocks.length && i < seoContentWidgets.length; i++) {
      const blk = seoBlocks[i];
      const htmlStr = (typeof blk === 'string' ? blk : (blk && (blk.html || blk.content)) || '').trim();
      if (!htmlStr) continue;

      const targetW = seoContentWidgets[i];
      await apiPostJson(`${CMD_API}?cmd=SaveContent`, {
        javaClass: 'com.dealer.composer.commands.SaveContent',
        siteId: ctx.siteId,
        windowId: `${targetW.windowId}-editable`,
        currentLocale: ctx.locale,
        content: htmlStr,
        accountId: ctx.siteId,
        userId: ctx.userId,
        siteType: ctx.siteType
      }, `SaveContent:${i + 1}`);
      savedBlocksCount++;

      // Clear placeholder heading ("STRESS_FREE_CAR_SHOPPING" / "WANT_TO_TALK_AUTO_FINANCE") on split-image blocks
      const isSplitGroup = targetW.groupId.includes('-1-1-1-1') || targetW.groupId.includes('-1-1-2-1');
      if (isSplitGroup) {
        await legacyCmd('SetWindowPreferences', {
          javaClass: 'com.dealer.cms.apps.composer.commands.prefs.SetWindowPreferences',
          preferences: [{
            javaClass: 'com.dealer.cms.apps.composer.model.WindowPreferenceDTO',
            preferenceName: 'widgetHeading',
            preferenceValue: 'BLANK'
          }],
          windowId: targetW.windowId,
          portletId: 'v9.widgets.content.default.v1',
          siteId: ctx.siteId,
          accountId: ctx.siteId,
          userId: ctx.userId,
          siteType: ctx.siteType
        }, `ClearHeading:${i + 1}`);
      }
    }

    // Bonus QA fix: set Lead Form `source` matching the Page Title (avoids lead_form_source_wrong bug!)
    if (contactFormWinId) {
      try {
        await legacyCmd('SetWindowPreferences', {
          javaClass: 'com.dealer.cms.apps.composer.commands.prefs.SetWindowPreferences',
          preferences: [{
            javaClass: 'com.dealer.cms.apps.composer.model.WindowPreferenceDTO',
            preferenceName: 'source',
            preferenceValue: config.title
          }],
          windowId: contactFormWinId,
          portletId: 'v9.widgets.contact.form.v1',
          siteId: ctx.siteId,
          accountId: ctx.siteId,
          userId: ctx.userId,
          siteType: ctx.siteType
        }, 'SetLeadFormSource');
      } catch (e) {
        log(`ℹ️ No se pudo ajustar Lead Form source: ${e.message}`, 'warn');
      }
    }

    step(6, 'done', `${savedBlocksCount}/${seoBlocks.length} bloques SEO${config.breadcrumbHtml ? ' + Breadcrumbs (D/M)' : ''} guardados.`);

    // STEP 7: INTERLEAVED IMAGES (SetGroupPreferences)
    const blockImages = seoBlocks
      .map((blk) => (blk && typeof blk === 'object' ? String(blk.imageUrl || blk.image_url || blk.image || '').trim() : ''))
      .filter(Boolean);
    const planImages = (Array.isArray(config.selectedImages) ? config.selectedImages : [])
      .map((u) => (typeof u === 'string' ? u.trim() : String((u && (u.url || u.src || u.imageUrl || u.image_url)) || '').trim()))
      .filter(Boolean);
    const rawImageUrls = planImages.length > 0 ? planImages : blockImages;

    // Prioritize: 1) dbcreative (non-PNG) -> 2) same siteId -> 3) jellybean (PNG/cutout) -> 4) other siteId (emergency only)
    const isJellybeanUrl = (url) => {
      const u = String(url || '').toLowerCase();
      const base = u.split('?')[0];
      return (
        u.includes('jellybean') ||
        u.includes('stockphoto') ||
        u.includes('ddc/vehicles/') ||
        u.includes('/perspective/') ||
        u.includes('evox') ||
        u.includes('izmo') ||
        u.includes('220th_sm_') ||
        base.endsWith('.png')
      );
    };
    const imagePriority = (url) => {
      const u = String(url || '').toLowerCase();
      const jb = isJellybeanUrl(u);
      if (jb) return 3;
      if (u.includes('dbcreative')) return 1;
      const sid = String(ctx.siteId || '').toLowerCase();
      if (sid && (u.includes(`/dealer/${sid}/`) || u.includes(`/${sid}/`) || u.includes(`${sid}.`))) return 2;
      return 4; // other dealer siteId (emergency only)
    };
    const imageUrls = rawImageUrls
      .map((url, idx) => ({ url, idx, prio: imagePriority(url) }))
      .sort((a, b) => (a.prio - b.prio) || (a.idx - b.idx))
      .map((x) => x.url);

    if (addedBgGroups.list.length > 0 && imageUrls.length > 0) {
      step(7, 'running', `Asignando ${Math.min(imageUrls.length, addedBgGroups.list.length)} imágenes por API...`, 'Insertar imágenes');
      let appliedImgs = 0;
      let containCount = 0;
      let coverCount = 0;
      for (let i = 0; i < addedBgGroups.list.length && i < imageUrls.length; i++) {
        const gName = addedBgGroups.list[i];
        const imgUrl = imageUrls[i];
        const isJellybean = isJellybeanUrl(imgUrl);
        const bgSize = isJellybean ? 'contain' : 'cover';
        if (isJellybean) containCount++;
        else coverCount++;
        const prefs = [
          {
            javaClass: 'com.dealer.cms.apps.composer.model.WindowPreferenceDTO',
            preferenceName: 'backgroundImageUrl',
            preferenceValue: imgUrl
          },
          {
            javaClass: 'com.dealer.cms.apps.composer.model.WindowPreferenceDTO',
            preferenceName: 'backgroundSize',
            preferenceValue: bgSize
          }
        ];
        await legacyCmd('SetGroupPreferences', {
          pageId,
          pageAlias,
          groupName: gName,
          deviceSuffix: 'desktop',
          siteId: ctx.siteId,
          javaClass: 'com.dealer.cms.apps.composer.commands.prefs.SetGroupPreferences',
          preferences: prefs,
          accountId: ctx.siteId,
          userId: ctx.userId,
          siteType: ctx.siteType
        }, `SetImage:${gName}`);
        appliedImgs++;
      }
      step(7, 'done', `${appliedImgs}/${addedBgGroups.list.length} imágenes aplicadas (${coverCount} cover, ${containCount} contain).`);
      log(`✅ [API] ${appliedImgs}/${addedBgGroups.list.length} imágenes aplicadas (${coverCount} cover · ${containCount} jellybean contain).`, 'success');
    } else {
      const reason = addedBgGroups.list.length === 0
        ? 'No hay secciones Content w/ Image en el layout.'
        : 'No se recibieron URLs de imágenes (selectedImages vacío).';
      step(7, 'done', reason);
      if (addedBgGroups.list.length > 0) log(`⚠️ [API] Imágenes omitidas: ${reason}`, 'warn');
    }

    // STEP 8: FAQs ACCORDION (UpdateSiteLabels batch + SaveItemList + widgetHeading + enableFaqSchema=true)
    if (faqsEnabled) {
      const targetAccWid = accordionWinId || `${pageAlias}:accordion-content1`;
      if (!accordionWinId) {
        log(`ℹ️ [API] windowId de Accordion no vino en LoadPageGroups; usando fallback "${targetAccWid}".`, 'warn');
      }
      step(8, 'running', `Cargando ${config.faqs.items.length} FAQs + Schema...`, 'Configurar FAQs');
      const accShort = (targetAccWid.split(':')[1] || 'accordion-content1').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
      const keyPrefix = `${pageAlias}_${accShort}`;
      const labelsBatch = [];
      const itemList = [];

      config.faqs.items.forEach((item, idx) => {
        const q = String(item.question || item.q || item.title || '').trim();
        const aHtml = String(item.answer_html || item.answerHtml || item.answer || item.a || item.content || '').trim();
        if (!q || !aHtml) return;
        const slug = `${slugifyLabelKey(q, idx)}_${idx + 1}`;
        const tKey = `${keyPrefix}_TITLE_${slug}`;
        const cKey = `${keyPrefix}_CONTENT_${slug}`;
        labelsBatch.push(
          { key: tKey, value: q, javaClass: 'com.dealer.cms.apps.composer.model.SiteLabelDTO' },
          { key: cKey, value: aHtml, javaClass: 'com.dealer.cms.apps.composer.model.SiteLabelDTO' }
        );
        itemList.push({
          javaClass: 'com.dealer.cms.model.widgets.AccordionContent',
          title: tKey,
          content: cKey,
          imageSrc: '',
          imageAriaLabel: '',
          imageAlignment: null,
          itemEnabled: true
        });
      });

      if (labelsBatch.length > 0 && itemList.length > 0) {
        // 8a. Batch save all Q&A labels
        await apiPostJson(`${CMD_API}?cmd=UpdateSiteLabels`, {
          javaClass: 'com.dealer.composer.commands.config.UpdateSiteLabels',
          siteId: ctx.siteId,
          locale: ctx.locale,
          labels: labelsBatch,
          accountId: ctx.siteId,
          userId: ctx.userId,
          siteType: ctx.siteType
        }, 'UpdateSiteLabels:FAQs');

        // 8b. Save complete Accordion item list in 1 request
        await legacyCmd('SaveItemList', {
          javaClass: 'com.dealer.cms.apps.composer.commands.itemlist.SaveItemList',
          siteId: ctx.siteId,
          windowId: targetAccWid,
          listType: 'accordion-content',
          updatingDefault: false,
          preferenceName: 'itemlist.id',
          items: { javaClass: 'java.util.List', list: itemList },
          accountId: ctx.siteId,
          userId: ctx.userId,
          siteType: ctx.siteType
        }, 'SaveItemList:FAQs');

        // 8c. Set FAQ Header label + enableFaqSchema = true
        const faqHeaderText = String(config.faqs.header || 'Frequently Asked Questions').replace(/<[^>]+>/g, '').trim();
        const headingKey = `DYNAMIC_PREF_LABEL_${keyPrefix}_WIDGETHEADING`;
        await apiPostJson(`${CMD_API}?cmd=UpdateSiteLabels`, {
          javaClass: 'com.dealer.composer.commands.config.UpdateSiteLabels',
          siteId: ctx.siteId,
          locale: ctx.locale,
          labels: [{ key: headingKey, value: faqHeaderText, javaClass: 'com.dealer.cms.apps.composer.model.SiteLabelDTO' }],
          accountId: ctx.siteId,
          userId: ctx.userId,
          siteType: ctx.siteType
        }, 'UpdateSiteLabels:FAQHeader');

        await legacyCmd('SetWindowPreferences', {
          javaClass: 'com.dealer.cms.apps.composer.commands.prefs.SetWindowPreferences',
          preferences: [
            {
              windowId: targetAccWid,
              javaClass: 'com.dealer.cms.apps.composer.model.WindowPreferenceDTO',
              preferenceName: 'widgetHeading',
              preferenceValue: headingKey
            },
            {
              windowId: targetAccWid,
              javaClass: 'com.dealer.cms.apps.composer.model.WindowPreferenceDTO',
              preferenceName: 'enableFaqSchema',
              preferenceValue: 'true'
            }
          ],
          siteId: ctx.siteId,
          windowId: targetAccWid,
          accountId: ctx.siteId,
          userId: ctx.userId,
          siteType: ctx.siteType
        }, 'SetAccordionSchema');

        step(8, 'done', `${itemList.length} FAQs + Header + Schema=true guardados por API.`);
        log(`✅ [API] ${itemList.length} FAQs + Header "${faqHeaderText}" + Schema=true cargados en 4 peticiones.`, 'success');
      } else {
        step(8, 'done', 'Sin items de FAQ válidos.');
        log(`⚠️ [API] FAQs omitidos: ${config.faqs.items.length} item(s) recibidos pero ninguno tenía question + answer_html.`, 'warn');
      }
    } else {
      step(8, 'done', 'FAQs desactivado.');
    }

    // STEP 9: LINK INVENTORY FILTER (listing.config.id)
    if (config.assignInventoryInComposer && config.autoConfigId) {
      step(9, 'running', `Vinculando ${config.autoConfigId}...`, 'Vincular inventario');
      const targetInvWid = invDataBusWinId || `${pageAlias}:inventory-data-bus2`;
      await legacyCmd('SetWindowPreferences', {
        javaClass: 'com.dealer.cms.apps.composer.commands.prefs.SetWindowPreferences',
        preferences: [{
          javaClass: 'com.dealer.cms.apps.composer.model.WindowPreferenceDTO',
          preferenceName: 'listing.config.id',
          preferenceValue: config.autoConfigId
        }],
        windowId: targetInvWid,
        portletId: 'ws-inv-data',
        siteId: ctx.siteId,
        accountId: ctx.siteId,
        userId: ctx.userId,
        siteType: ctx.siteType
      }, 'SetInventoryConfig');
      step(9, 'done', `Filtro "${config.autoConfigId}" vinculado en ${targetInvWid}.`);
      log(`✅ [API] Inventario vinculado: ${config.autoConfigId}`, 'success');
    } else {
      step(9, 'done', 'Sin filtro de inventario para vincular.');
    }

    const composerDeepUrl = `${ctx.adminBase}/composer/index?lang=en_US&deeplink=${encodeURIComponent(cleanPath)}&format=&__ssuMode=true#website`;
    const totalMs = Math.round(performance.now() - t0);
    log(`🎉 [API Mode] Página construida al 100% en ${(totalMs / 1000).toFixed(2)}s (${trace.length} peticiones HTTP).`, 'success');

    return {
      ok: true,
      mode: 'api',
      pageAlias,
      pageId,
      path: cleanPath,
      composerDeepUrl,
      durationMs: totalMs,
      requestsCount: trace.length,
      trace
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'api',
      error: err.message,
      pageAlias,
      pageId,
      durationMs: Math.round(performance.now() - t0),
      requestsCount: trace.length,
      trace
    };
  }
};
