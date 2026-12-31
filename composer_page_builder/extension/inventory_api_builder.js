/**
 * DDC Inventory Config API Builder v3.1.0
 * 100% HTTP fetch automation for Cox DealerCenter websiteInventoryConfigs.
 * Runs in MAIN world on https://apps.dealercenter.coxautoinc.com with credentials: 'include'.
 * Zero MUI/React clicks, zero letter-by-letter typing, zero Import-modal errors on existing configs.
 */
(function () {
  const API_BASE = '/landing/nxlambda/inventoryConfigs';

  const DEFAULT_COLUMNS = [
    { label: 'Year', attribute: 'Year', sortby: 'year desc,make,model,trimlevel', numeric: true },
    { label: 'Make', attribute: 'Make', sortby: 'make,model,trimlevel,year desc', numeric: false },
    { label: 'Model', attribute: 'Model', sortby: 'model,make,trimlevel,year desc', numeric: false },
    { label: 'Type', attribute: 'BodyStyle', sortby: 'bodystyle,make,model,trimlevel,year desc', numeric: false },
    { label: 'Color', attribute: 'ExtColor', sortby: 'extcolor,make,model,trimlevel,year desc', numeric: false },
    { label: 'Price', attribute: 'InternetPrice', sortby: 'internetprice,make,model,trimlevel,year desc', numeric: true }
  ];

  const DEFAULT_CONFIG_TEMPLATE = {
    accountId: '',
    listingAccountId: null,
    selectedAccountId: null,
    exclusiveAccountId: false,
    excludedAccountIds: null,
    sharedExcludedAccountIds: null,
    inventoryId: '',
    classificationTypes: [{ classification: 4, type: 2 }],
    status: 0,
    statusList: [],
    stickyModels: null,
    selectedModels: null,
    excludedModels: null,
    stickyMakes: null,
    selectedMakes: null,
    excludedMakes: null,
    defaultSortBy: 'relevancyScore desc,make,model,trimlevel,year desc',
    imaging: true,
    makeOffer: false,
    toolTip: true,
    charLimit: 0,
    paging: true,
    pageSize: 35,
    visiblePageCount: 10,
    showTotalCount: true,
    defaultView: 'LISTVIEW',
    compare: true,
    featured: false,
    compareTarget: '_self',
    smartBrowsing: true,
    listingTarget: '/vehicle/',
    imagesDirectory: '/components/listings/classic/silver/',
    camera: true,
    priority: false,
    certified: false,
    excludeCertified: false,
    showVideo: true,
    videoOnly: false,
    showCertifiedLogo: true,
    certifiedLogo: null,
    baseCityMPG: 0,
    baseHighwayMPG: 0,
    priceCap: 0,
    yearCap: 0,
    minLotDays: 0,
    sharedMinLotDays: 0,
    stickyModelCodes: null,
    selectedModelCodes: null,
    excludedModelCodes: null,
    showCalc: true,
    calcRate: 6,
    calcMaxTerm: 60,
    calcCashTrade: 2000,
    calcInterval: 12,
    calcSelectedTerm: 60,
    calcCustomTerms: null,
    sbShowCounts: true,
    sbShowYear: true,
    sbShowMake: true,
    sbShowModel: true,
    sbShowTrim: false,
    sbShowBodyStyle: true,
    sbShowEngine: false,
    sbShowEngineSize: false,
    sbShowMileage: false,
    sbShowPrice: false,
    sbShowFuel: false,
    sbShowCityMPG: false,
    sbShowHighwayMPG: false,
    sbShowAccount: false,
    sbShowCertified: false,
    showStockNumberSearch: false,
    sbShowClassification: false,
    sbShowType: false,
    sbShowExtColor: false,
    sbShowIntColor: false,
    sbShowTransmission: false,
    priceFloor: 0,
    stockNumberStartsWith: null,
    stockNumberEndsWith: null,
    priceEndsWith: 0,
    stickyTrims: null,
    selectedTrims: null,
    excludedTrims: null,
    stickyOptionCodes: null,
    selectedOptionCodes: null,
    excludedOptionCodes: null,
    stickyBodyStyles: null,
    selectedBodyStyles: null,
    excludedBodyStyles: null,
    stickyFuelTypes: null,
    selectedFuelTypes: null,
    excludedFuelTypes: null,
    mileageCap: 0,
    mileageFloor: 0,
    maxLotDays: 0,
    yearFloor: 0,
    carFaxOneOwnerOnly: false,
    columns: DEFAULT_COLUMNS,
    listingAccountIds: null,
    epricer: false,
    shortStyle: false,
    id: ''
  };

  function normalizeCsv(val) {
    if (val === null || val === undefined) return null;
    const cleaned = String(val)
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .join(',');
    return cleaned || null;
  }

  function normalizeDefaultSortBy(val) {
    if (val === null || val === undefined) return null;
    const cleaned = String(val)
      .split(',')
      .map(part => part.trim().replace(/\s+/g, ' '))
      .filter(Boolean)
      .join(',');
    return cleaned || null;
  }

  function parseOptionalInt(val) {
    if (val === null || val === undefined || val === '') return undefined;
    const n = parseInt(String(val).replace(/[^\d-]/g, ''), 10);
    return Number.isFinite(n) ? n : undefined;
  }

  function resolveClassificationInt(val) {
    if (typeof val === 'number' && [4, 5, 6, 7, 8].includes(val)) return val;
    const s = String(val || '').trim().toLowerCase();
    if (s === '5' || s === 'fleet') return 5;
    if (s === '6' || s === 'exotic') return 6;
    if (s === '7' || s === 'wholesale') return 7;
    if (s === '8' || s === 'classifieds' || s === 'classified') return 8;
    return 4; // Primary
  }

  function resolveTypeInt(sourceConfig, classificationType) {
    if (typeof classificationType === 'number' && [0, 1, 2].includes(classificationType)) {
      return classificationType;
    }
    const s = String(classificationType || sourceConfig || 'new').trim().toLowerCase();
    if (s === '0' || s === 'both' || s === 'all') return 0;
    if (s === '1' || s === 'used' || s === 'certified' || s === 'cpo' || s === 'pre-owned') return 1;
    return 2; // New
  }

  function extractConfigIdsList(rawList) {
    if (!Array.isArray(rawList)) {
      if (rawList && Array.isArray(rawList.configs)) rawList = rawList.configs;
      else if (rawList && Array.isArray(rawList.data)) rawList = rawList.data;
      else if (rawList && Array.isArray(rawList.result)) rawList = rawList.result;
      else return [];
    }
    return rawList
      .map(item => {
        if (typeof item === 'string') return item.trim().toLowerCase();
        if (item && typeof item === 'object') {
          const cid = item.inventoryId || item.configId || item.name || item.id || '';
          const str = String(cid).trim().toLowerCase();
          return str.includes('.') ? str.split('.').slice(1).join('.') : str;
        }
        return '';
      })
      .filter(Boolean);
  }

  function unwrapConfigObject(rawJson) {
    if (!rawJson || typeof rawJson !== 'object') return null;
    if (rawJson.inventoryId || rawJson.classificationTypes || rawJson.listingAccountIds !== undefined || rawJson.defaultSortBy !== undefined) {
      return rawJson;
    }
    for (const k of ['result', 'config', 'data', 'body', 'payload']) {
      const inner = rawJson[k];
      if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
        if (inner.inventoryId || inner.classificationTypes || inner.listingAccountIds !== undefined || inner.defaultSortBy !== undefined) {
          return inner;
        }
      }
    }
    return null;
  }

  function findConfigObjectInList(rawList, targetName) {
    const t = String(targetName || '').trim().toLowerCase();
    const arr = Array.isArray(rawList)
      ? rawList
      : (rawList && (rawList.configs || rawList.data || rawList.result)) || [];
    if (!Array.isArray(arr)) return null;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const cid = String(item.inventoryId || item.configId || item.name || item.id || '').trim().toLowerCase();
      const norm = cid.includes('.') ? cid.split('.').slice(1).join('.') : cid;
      if (norm === t || norm === `auto-${t}`) {
        if (Object.keys(item).length > 5) return item;
      }
    }
    return null;
  }

  const ACCOUNT_ID_KEYS = [
    'listingAccountId',
    'listingAccountIds',
    'excludedAccountIds',
    'sharedExcludedAccountIds',
    'selectedAccountId',
    'exclusiveAccountId'
  ];

  function summarizeAccountIds(cfg) {
    const parts = [];
    for (const k of ACCOUNT_ID_KEYS) {
      const v = cfg ? cfg[k] : undefined;
      if (v !== null && v !== undefined && v !== '' && v !== false) {
        parts.push(`${k}="${v}"`);
      }
    }
    return parts.length ? parts.join(', ') : '(ninguno)';
  }

  async function fetchWithRetry(url, options, trace, label) {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const t0 = performance.now();
      const resp = await fetch(url, {
        credentials: 'include',
        ...options
      });
      const durationMs = Math.round(performance.now() - t0);
      const retryable = [429, 502, 503, 504].includes(resp.status);
      const entry = {
        label,
        method: (options && options.method) || 'GET',
        url,
        status: resp.status,
        attempt,
        durationMs
      };
      trace.push(entry);

      if (resp.ok || !retryable || attempt === maxAttempts) {
        return resp;
      }
      await new Promise(r => setTimeout(r, 450 * attempt));
    }
    throw new Error(`Retry exhausted for ${label}`);
  }

  window.__DDC_INVENTORY_API_BUILDER__ = async function (config, emitEvent) {
    const startedAt = performance.now();
    const trace = [];
    const log = (text, level = 'info') => {
      if (typeof emitEvent === 'function') {
        try {
          emitEvent({ type: 'log', text, level });
        } catch (e) {}
      }
    };

    try {
      const siteId = String(config.siteId || config.pfa || '').trim();
      if (!siteId) {
        throw new Error('Falta siteId (ej. mojix) para llamar a Cox inventoryConfigs API.');
      }

      const rawName = String(config.configName || '').trim().toLowerCase().replace(/^auto-/, '');
      if (!rawName) {
        throw new Error('Falta configName (ej. new-chevy-equinox).');
      }

      const isBaseConfig = ['new', 'used', 'certified'].includes(rawName);
      if (isBaseConfig && !config.allowBaseEdit) {
        log(`ℹ️ "${rawName}" es un inventario base; no se sobreescribirá.`, 'info');
        return {
          ok: true,
          action: 'skipped_base',
          configId: rawName,
          autoConfigId: `auto-${rawName}`,
          durationMs: Math.round(performance.now() - startedAt),
          trace
        };
      }

      const sourceConfig = String(config.sourceConfig || 'new').trim().toLowerCase().replace(/^auto-/, '') || 'new';
      log(`⚡ [InvAPI v3.2.1] Consultando configs existentes en "${siteId}"...`, 'info');

      // 1) List existing configs
      let existingIds = [];
      let rawListJson = null;
      let exists = false;
      try {
        const listResp = await fetchWithRetry(
          `${API_BASE}/getConfigs/${encodeURIComponent(siteId)}`,
          { method: 'GET', headers: { Accept: 'application/json' } },
          trace,
          'getConfigs'
        );
        if (listResp.ok) {
          rawListJson = await listResp.json();
          existingIds = extractConfigIdsList(rawListJson);
          exists = existingIds.includes(rawName);
          log(`📋 Se encontraron ${existingIds.length} configs. "${rawName}" ${exists ? 'YA EXISTE (modo actualización directa sin Import)' : 'no existe (se creará clonando "' + sourceConfig + '")'}.`, 'info');
        } else {
          log(`⚠️ getConfigs devolvió HTTP ${listResp.status}; intentando lectura directa.`, 'warn');
        }
      } catch (e) {
        log(`⚠️ No se pudo listar getConfigs: ${e.message}. Continuando con getConfig directo.`, 'warn');
      }

      // Helper to fetch a config object safely (tries raw name + auto- prefix + list fallback)
      const fetchConfigObj = async (targetId, traceLabel) => {
        const candidates = [targetId];
        if (!targetId.startsWith('auto-')) candidates.push(`auto-${targetId}`);
        for (const cid of candidates) {
          try {
            const resp = await fetchWithRetry(
              `${API_BASE}/getConfig/${encodeURIComponent(siteId)}/${encodeURIComponent(cid)}`,
              { method: 'GET', headers: { Accept: 'application/json' } },
              trace,
              traceLabel
            );
            if (resp.ok) {
              const txt = await resp.text();
              if (txt && txt.trim().startsWith('{')) {
                const parsed = unwrapConfigObject(JSON.parse(txt));
                if (parsed) return parsed;
              }
            }
          } catch (e) {}
        }
        return findConfigObjectInList(rawListJson, targetId);
      };

      // 2) Always load the base source template (needed to clone Account IDs on CREATE and repair missing ones on UPDATE!)
      const sourceTemplate = await fetchConfigObj(sourceConfig, `getConfig:template:${sourceConfig}`);
      if (sourceTemplate) {
        log(`📄 Plantilla base "${sourceConfig}" cargada. Account IDs: ${summarizeAccountIds(sourceTemplate)}`, 'info');
      } else {
        log(`⚠️ No se pudo cargar la plantilla base "${sourceConfig}" desde API. Revisa manualmente Listing Account IDs.`, 'warn');
      }

      // 3) Fetch existing config if present (never fail on Import modal!)
      let existingObj = null;
      let action = 'created';
      if (exists) {
        action = 'updated';
        existingObj = await fetchConfigObj(rawName, 'getConfig:existing');
      } else {
        existingObj = await fetchConfigObj(rawName, 'getConfig:probe');
        if (existingObj) {
          action = 'updated';
          log(`ℹ️ "${rawName}" detectado en getConfig; se actualizará directamente sin error de Import.`, 'info');
        }
      }

      const basePayload = existingObj || sourceTemplate;

      // Fallback to complete 103-key template derived from live trace
      const payload = basePayload
        ? JSON.parse(JSON.stringify(basePayload))
        : JSON.parse(JSON.stringify(DEFAULT_CONFIG_TEMPLATE));

      if (!Array.isArray(payload.columns) || payload.columns.length === 0) {
        payload.columns = JSON.parse(JSON.stringify(DEFAULT_COLUMNS));
      }

      // CRITICAL: Ensure Account ID fields (listingAccountIds, listingAccountId, excludedAccountIds,
      // sharedExcludedAccountIds, selectedAccountId, exclusiveAccountId) are ALWAYS cloned from sourceTemplate!
      if (sourceTemplate) {
        const synced = [];
        for (const k of ACCOUNT_ID_KEYS) {
          const srcVal = sourceTemplate[k];
          const curVal = payload[k];
          const srcHasValue = srcVal !== null && srcVal !== undefined && srcVal !== '' && srcVal !== false;
          const curIsEmpty = curVal === null || curVal === undefined || curVal === '' || curVal === false;
          if (action === 'created') {
            payload[k] = srcVal !== undefined ? srcVal : (k === 'exclusiveAccountId' ? false : null);
            if (srcHasValue) synced.push(`${k}="${srcVal}"`);
          } else if (srcHasValue && (curIsEmpty || config.forceSyncAccountIds === true)) {
            payload[k] = srcVal;
            synced.push(`${k}="${srcVal}"`);
          }
        }
        if (synced.length > 0) {
          log(`🔗 [Account IDs] ${action === 'created' ? 'Clonados' : 'Reparados'} desde "${sourceConfig}": ${synced.join(', ')}`, 'info');
        }
      }

      // Core identity fields
      payload.accountId = siteId;
      payload.inventoryId = rawName;
      payload.id = `${siteId}.${rawName}`;

      // Classification & Vehicle Type
      const clsInt = resolveClassificationInt(config.classification);
      const typeInt = resolveTypeInt(sourceConfig, config.classificationType);
      if (config.overrideClassification !== false) {
        payload.classificationTypes = [{ classification: clsInt, type: typeInt }];
      } else if (!Array.isArray(payload.classificationTypes) || payload.classificationTypes.length === 0) {
        payload.classificationTypes = [{ classification: clsInt, type: typeInt }];
      }

      // Certified / Featured / Carfax flags
      if (typeof config.isCertified === 'boolean') {
        payload.certified = config.isCertified;
      } else if (action === 'created' && sourceConfig === 'certified') {
        payload.certified = true;
      } else if (action === 'created' && sourceConfig === 'new') {
        payload.certified = false;
      }
      if (typeof config.excludeCertified === 'boolean') payload.excludeCertified = config.excludeCertified;
      if (typeof config.featured === 'boolean') payload.featured = config.featured;
      if (typeof config.carFaxOneOwnerOnly === 'boolean') payload.carFaxOneOwnerOnly = config.carFaxOneOwnerOnly;

      // Ensure statusList exists as array
      if (!Array.isArray(payload.statusList)) payload.statusList = [];
      if (typeof payload.status !== 'number') payload.status = 0;

      // Sticky filters:
      // - On CREATE: write normalized value or null.
      // - On UPDATE: write normalized value when provided; preserve existing value when blank (unless clearEmptySticky=true).
      const sf = config.stickyFilters || {};
      const applySticky = (key, rawVal) => {
        const normalized = normalizeCsv(rawVal);
        if (action === 'created' || normalized !== null || config.clearEmptySticky === true) {
          payload[key] = normalized;
        }
      };

      applySticky('stickyMakes', sf.make ?? sf.stickyMakes);
      applySticky('stickyModels', sf.model ?? sf.stickyModels);
      applySticky('stickyBodyStyles', sf.body_style ?? sf.stickyBodyStyles);
      applySticky('stickyFuelTypes', sf.fuel_type ?? sf.stickyFuelTypes);
      applySticky('stickyTrims', sf.trim ?? sf.stickyTrims);

      // Year Floor / Year Cap (0 clears the bound!)
      if (config.clearYearBounds) {
        payload.yearFloor = 0;
        payload.yearCap = 0;
      } else {
        const yf = parseOptionalInt(config.yearFloor ?? sf.yearFloor ?? sf.year);
        const yc = parseOptionalInt(config.yearCap ?? sf.yearCap);
        if (yf !== undefined) payload.yearFloor = yf;
        else if (action === 'created' && typeof payload.yearFloor !== 'number') payload.yearFloor = 0;

        if (yc !== undefined) payload.yearCap = yc;
        else if (action === 'created' && typeof payload.yearCap !== 'number') payload.yearCap = 0;
      }

      // Price / Mileage bounds
      const pf = parseOptionalInt(config.priceFloor ?? sf.priceFloor);
      const pc = parseOptionalInt(config.priceCap ?? sf.priceCap ?? sf.max_price);
      const mf = parseOptionalInt(config.mileageFloor ?? sf.mileageFloor);
      const mc = parseOptionalInt(config.mileageCap ?? sf.mileageCap);
      if (pf !== undefined) payload.priceFloor = pf;
      if (pc !== undefined) payload.priceCap = pc;
      if (mf !== undefined) payload.mileageFloor = mf;
      if (mc !== undefined) payload.mileageCap = mc;

      // Default Sort By (camelCase, comma-separated, no spaces around commas)
      const sortNorm = normalizeDefaultSortBy(config.defaultSortBy);
      if (sortNorm) {
        payload.defaultSortBy = sortNorm;
      } else if (!payload.defaultSortBy) {
        payload.defaultSortBy = DEFAULT_CONFIG_TEMPLATE.defaultSortBy;
      }

      // 3) Single POST updateConfig call (creates OR updates!)
      log(`🚀 [InvAPI v3.1] Enviando POST updateConfig (${action.toUpperCase()}) → ${payload.id}...`, 'info');
      const saveResp = await fetchWithRetry(
        `${API_BASE}/updateConfig`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/plain, */*'
          },
          body: JSON.stringify(payload)
        },
        trace,
        'updateConfig'
      );

      if (!saveResp.ok) {
        const errBody = await saveResp.text().catch(() => '');
        throw new Error(`POST updateConfig falló (HTTP ${saveResp.status}): ${errBody.slice(0, 300)}`);
      }

      const durationMs = Math.round(performance.now() - startedAt);
      log(
        `✅ [InvAPI v3.1] "${rawName}" ${action === 'updated' ? 'ACTUALIZADO' : 'CREADO'} en ${durationMs}ms (classification=${clsInt}, type=${typeInt}, yearFloor=${payload.yearFloor}, yearCap=${payload.yearCap}).`,
        'success'
      );

      return {
        ok: true,
        success: true,
        action,
        configName: rawName,
        configId: rawName,
        autoConfigId: `auto-${rawName}`,
        payloadSent: payload,
        durationMs,
        trace
      };
    } catch (err) {
      const durationMs = Math.round(performance.now() - startedAt);
      log(`❌ [InvAPI v3.1] Error: ${err.message}`, 'error');
      return {
        ok: false,
        success: false,
        error: err.message,
        durationMs,
        trace
      };
    }
  };
})();
