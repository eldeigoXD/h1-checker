// DDC Composer Page Builder — Standalone Vercel Serverless API & Relay
// Powered directly by your QA Tool's proven automotive knowledge base:
//   - qa_knowledge_snapshot.json (36 Makes, 425+ Models, 20 Body Styles, 11 Trims, Fuel Types)
//   - image_bank_snapshot.json   (3,782 real vehicle photos from image_bank.db)

let imageBank = [];
try {
  imageBank = require('./image_bank_snapshot.json');
} catch (e) {
  imageBank = [];
}

let qaKnowledge = { makes: {}, models: {}, body_styles: {}, trims: {}, fuel_types: {} };
try {
  qaKnowledge = require('./qa_knowledge_snapshot.json');
} catch (e) {}

// In-memory store (zero external DB needed for live session flow)
const plans = new Map();
let latestProcessedPlan = null;
let latestReadyPlan = null;
let pendingPcRequest = null;

// Pre-defined Page Layouts (future Phase: auto-detect layout from an example DDC URL!)
const LAYOUT_PRESETS = {
  srp_basic_1_no_images: {
    id: 'srp_basic_1_no_images',
    name: 'SRP Basic 1/No images',
    description: 'SRP estándar sin imágenes: todo el contenido SEO en un bloque HTML junto dentro de Content Centered.',
    sections: [
      'Inventory Search Results',
      'Content Centered',
      'Lead Form',
      'Contact and Map'
    ]
  },
  content_centered_only: {
    id: 'content_centered_only',
    name: 'Solo Content Centered',
    description: 'Landing básica de 1 sola sección (Content Centered con el bloque SEO HTML).',
    sections: [
      'Content Centered'
    ]
  }
};

const US_STATE_CODES = new Set([
  'al','ak','az','ar','ca','co','ct','de','fl','ga','hi','id','il','in',
  'ia','ks','ky','la','me','md','ma','mi','mn','ms','mo','mt','ne','nv',
  'nh','nj','nm','ny','nc','nd','oh','ok','or','pa','ri','sc','sd','tn',
  'tx','ut','vt','va','wa','wv','wi','wy','dc'
]);

const BRAND_EXCLUSIVE_SHORT_MODELS = {
  Lexus: new Set(['es', 'is', 'tx', 'nx', 'rx', 'ux', 'rz', 'gx', 'lx']),
  Audi: new Set(['a3', 'a5', 'a6', 'a8', 's3', 's8', 'q3', 'q5', 'q7', 'q8']),
  Genesis: new Set(['g70', 'g80', 'g90']),
  Lincoln: new Set(['mkc', 'mkx', 'mkz'])
};

// Pre-sort dictionary keys longest-first so multi-word entries match before short substrings
// e.g. "silverado 2500 hd" before "silverado", "corolla cross hybrid" before "corolla", "cargo van" before "van"
function sortDictEntries(obj) {
  return Object.entries(obj || {}).sort((a, b) => b[0].length - a[0].length);
}

const QA_MAKES = sortDictEntries(qaKnowledge.makes);
const QA_MODELS = sortDictEntries(qaKnowledge.models);
const QA_BODY_STYLES = sortDictEntries(qaKnowledge.body_styles);
const QA_TRIMS = sortDictEntries(qaKnowledge.trims);
const QA_FUEL_TYPES = sortDictEntries(qaKnowledge.fuel_types);

// Build Make lookup from imageBank for inferring Make when only Model is given (e.g. "New Equinox" -> Chevrolet)
const MODEL_TO_MAKE = new Map();
imageBank.forEach(a => {
  if (a.mk && a.md && a.md.length >= 2) {
    const key = a.md.toLowerCase();
    if (!MODEL_TO_MAKE.has(key)) MODEL_TO_MAKE.set(key, a.mk);
  }
});

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchWord(text, phrase) {
  // Flexible separator for hyphen/space slugs (e.g. "cr-v" matches "cr v" and "cr-v")
  const flex = escapeRegExp(phrase).replace(/\\ |\\-/g, '[\\s\\-]+');
  const rx = new RegExp(`(?:^|[^a-z0-9])${flex}(?:$|[^a-z0-9])`, 'i');
  return rx.test(text);
}

function searchImageBank({ make, model, year, condition, bodyStyle, fuelTypes = [], limit = 12 }) {
  if (!imageBank.length) return [];
  const mkLow = (make || '').toLowerCase();
  const mdLow = (model || '').toLowerCase();
  const yrStr = String(year || '');
  const condLow = (condition || '').toLowerCase();
  const bsLow = (bodyStyle || '').toLowerCase();
  const fuelsLow = fuelTypes.map(f => f.toLowerCase());

  const scored = [];
  for (const item of imageBank) {
    let score = 0;
    const iMk = (item.mk || '').toLowerCase();
    const iMd = (item.md || '').toLowerCase();
    const iY = String(item.y || '');
    const iC = (item.c || '').toLowerCase();
    const iU = (item.u || '').toLowerCase();

    if (mkLow && iMk === mkLow) score += 40;
    else if (mkLow && iMk !== mkLow) continue;

    if (mdLow) {
      if (iMd === mdLow) score += 60;
      else if (iMd && (iMd.includes(mdLow) || mdLow.includes(iMd))) score += 40;
      else if (iU.includes(mdLow.replace(/\s+/g, '')) || iU.includes(mdLow.replace(/\s+/g, '-'))) score += 35;
    }

    if (fuelsLow.includes('hybrid') && (iU.includes('hybrid') || iMd.includes('hybrid') || iMd.includes('prius') || iMd.includes('rav4') || iMd.includes('camry') || iMd.includes('sienna'))) {
      score += 25;
    }
    if (fuelsLow.includes('electric') && (iU.includes('ev') || iU.includes('electric') || iMd.includes('ev') || iMd.includes('bz4x') || iMd.includes('ioniq'))) {
      score += 25;
    }
    if (fuelsLow.includes('diesel') && (iU.includes('diesel') || iU.includes('2500') || iU.includes('3500') || iU.includes('duramax'))) {
      score += 20;
    }

    if (yrStr && iY === yrStr) score += 20;
    if (condLow && condLow !== 'general' && iC === condLow) score += 10;
    if (bsLow && iU.includes(bsLow)) score += 8;

    if (!mkLow && !mdLow) {
      if (bsLow && iU.includes(bsLow)) score += 30;
      else if (fuelsLow.length && fuelsLow.some(f => iU.includes(f))) score += 25;
      else if (condLow && iC === condLow) score += 15;
      else score += 5;
    }

    if (score >= 40 || (!mkLow && score >= 15)) {
      scored.push({
        url: item.u,
        year: item.y || '',
        make: item.mk || '',
        model: item.md || '',
        condition: item.c || 'general',
        category: item.cat || 'general',
        score
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

function analyzePageRequest(input = {}) {
  const title = (input.title || '').trim();
  const path = (input.path || '').trim();
  const instructions = (input.instructions || '').trim();
  const seoContent = (input.seo_content || '').trim();
  const caseId = (input.case_id || '').trim();

  // Primary truth: Title + normalized Path + Instructions
  const pathWords = path.replace(/\.htm[l]?$/i, '').replace(/[-_/.]+/g, ' ');
  const primaryText = `${title} ${pathWords} ${instructions}`;
  const primaryLower = primaryText.toLowerCase();

  const reasoning = [];

  // 1. Condition
  let condition = 'General';
  if (/\bcertified\b|\bcpo\b|certified-inventory/i.test(primaryLower)) {
    condition = 'Certified';
    reasoning.push('Condición: Certified (CPO) [QA Rules].');
  } else if (/\bused\b|\bpre[-\s]?owned\b|used-inventory/i.test(primaryLower)) {
    condition = 'Used';
    reasoning.push('Condición: Used / Pre-Owned [QA Rules].');
  } else if (/\bnew\b|new-inventory/i.test(primaryLower)) {
    condition = 'New';
    reasoning.push('Condición: New [QA Rules].');
  }

  // 2. Year + Media Library year rule (2026 default, 2027 if vehicle is 2027)
  const yearMatch = primaryText.match(/\b(202[0-8])\b/);
  const vehicleYear = yearMatch ? yearMatch[1] : null;
  const currentYear = String(new Date().getFullYear() >= 2026 ? new Date().getFullYear() : 2026);
  const mediaLibraryYear = vehicleYear === '2027' ? '2027' : currentYear;
  if (vehicleYear) {
    reasoning.push(`Año detectado: ${vehicleYear} → carpeta Media Library: ${mediaLibraryYear}.`);
  } else {
    reasoning.push(`Sin año específico → carpeta Media Library año actual (${mediaLibraryYear}).`);
  }

  // 3. Make (using QA Tool's LOCAL_MAKES dictionary)
  let make = null;
  let makeParam = null;
  for (const [slug, meta] of QA_MAKES) {
    if (matchWord(primaryLower, slug)) {
      make = meta.label;
      makeParam = meta.param;
      break;
    }
  }

  // Strip trailing US state abbreviations (e.g. "Corpus Christi, TX" or "-corpus-christi-tx")
  // BEFORE matching models so "TX" (Texas) is NEVER mistaken for Lexus TX!
  const titleNoState = title.replace(/,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/gi, '');
  const pathWordsNoState = pathWords.replace(/\s+(?:al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|dc)$/i, '');
  const modelSearchLower = `${titleNoState} ${pathWordsNoState} ${instructions}`.toLowerCase();

  // 4. Model (using QA Tool's 425+ LOCAL_MODELS with strict Brand-Model ownership & US State guard!)
  let model = null;
  let modelParam = null;
  for (const [slug, meta] of QA_MODELS) {
    // Never match US state codes alone unless make explicitly owns that model (e.g. Lexus TX)
    if (US_STATE_CODES.has(slug) && (!make || !(meta.makes || []).some(m => m.toLowerCase() === make.toLowerCase()))) {
      continue;
    }

    // Enforce brand-exclusive short codes (e.g. TX/ES/IS/NX/RX -> Lexus only; A3/Q5 -> Audi only)
    let blockedByExclusiveBrand = false;
    for (const [ownerBrand, codeSet] of Object.entries(BRAND_EXCLUSIVE_SHORT_MODELS)) {
      if (codeSet.has(slug) && (!make || make.toLowerCase() !== ownerBrand.toLowerCase())) {
        blockedByExclusiveBrand = true;
        break;
      }
    }
    if (blockedByExclusiveBrand) continue;

    // Enforce Brand-to-Model ownership: if Make is known (e.g. Toyota) and model belongs to specific makes (e.g. TX -> Lexus), skip mismatch!
    if (make && Array.isArray(meta.makes) && meta.makes.length > 0) {
      const makeMatchesOwner = meta.makes.some(m => m.toLowerCase() === make.toLowerCase());
      if (!makeMatchesOwner) continue;
    }

    // Skip super-short numeric/2-char slugs unless Make is already matched
    if (slug.length <= 2 && !make) continue;
    if (/^\d{3,4}$/.test(slug) && !make) continue;

    if (matchWord(modelSearchLower, slug)) {
      model = meta.label;
      modelParam = meta.param;
      if (!make) {
        const inferred = (Array.isArray(meta.makes) && meta.makes.length === 1 ? meta.makes[0] : null) || MODEL_TO_MAKE.get(model.toLowerCase());
        if (inferred) {
          make = inferred;
          makeParam = inferred.replace(/ /g, '%20');
        }
      }
      break;
    }
  }

  if (make) reasoning.push(`Marca (QA LOCAL_MAKES): ${make}.`);
  if (model) reasoning.push(`Modelo (QA LOCAL_MODELS): ${model}.`);

  // 5. Fuel Types (using QA Tool's LOCAL_FUEL_TYPES — strictly separates Hybrid, Electric, Diesel!)
  const fuelTypesSet = new Set();
  for (const [slug, meta] of QA_FUEL_TYPES) {
    if (matchWord(primaryLower, slug)) {
      fuelTypesSet.add(meta.label);
    }
  }
  const fuelTypes = Array.from(fuelTypesSet);
  const fuelTypeDisplay = fuelTypes.length ? fuelTypes.join(' & ') : null;
  if (fuelTypes.length) {
    reasoning.push(`Fuel Type (QA LOCAL_FUEL_TYPES): ${fuelTypes.join(', ')}.`);
  }

  // 6. Body Style (using QA Tool's LOCAL_BODY_STYLES)
  let bodyStyle = null;
  let bodyStyleParam = null;
  for (const [slug, meta] of QA_BODY_STYLES) {
    if (matchWord(primaryLower, slug)) {
      bodyStyle = meta.label;
      bodyStyleParam = meta.param;
      break;
    }
  }
  if (bodyStyle) reasoning.push(`Body Style (QA LOCAL_BODY_STYLES): ${bodyStyle}.`);

  // 7. Trim (using QA Tool's LOCAL_TRIMS)
  let trim = null;
  let trimParam = null;
  for (const [slug, meta] of QA_TRIMS) {
    if (matchWord(primaryLower, slug)) {
      trim = meta.label;
      trimParam = meta.param;
      break;
    }
  }
  if (trim) reasoning.push(`Trim (QA LOCAL_TRIMS): ${trim}.`);

  // 8. Max Price (e.g. "under $25,000", "under 20k", "below $15k")
  let maxPrice = null;
  const priceFull = primaryText.match(/(?:under|below|less than|<=?)\s*\$?\s*(\d{2,3})[,.]?(\d{3})/i);
  const priceK = primaryText.match(/(?:under|below|less than|<=?)\s*\$?\s*(\d{1,3})\s*k\b/i);
  if (priceFull) {
    maxPrice = Number(priceFull[1] + priceFull[2]);
    reasoning.push(`Precio máximo: $${maxPrice.toLocaleString('en-US')}.`);
  } else if (priceK) {
    maxPrice = Number(priceK[1]) * 1000;
    reasoning.push(`Precio máximo: $${maxPrice.toLocaleString('en-US')}.`);
  }

  // 9. Quick QA Sanity Check: warn if SEO Content mentions a conflicting make
  if (make && seoContent) {
    const seoHead = seoContent.slice(0, 400).toLowerCase();
    for (const [slug, meta] of QA_MAKES) {
      if (meta.label.toLowerCase() !== make.toLowerCase() && slug.length >= 4 && matchWord(seoHead, slug)) {
        reasoning.push(`⚠️ Alerta QA: El SEO Content menciona "${meta.label}", pero Title/Path son de "${make}".`);
        break;
      }
    }
  }

  // 10. Tags array
  const tags = [];
  if (condition && condition !== 'General') tags.push(condition);
  if (vehicleYear) tags.push(vehicleYear);
  if (make) tags.push(make);
  if (model) tags.push(model);
  if (trim) tags.push(trim);
  fuelTypes.forEach(ft => {
    if (!model || !model.toLowerCase().includes(ft.toLowerCase())) tags.push(ft);
  });
  if (bodyStyle) tags.push(bodyStyle);
  if (maxPrice) tags.push(`Under $${maxPrice.toLocaleString('en-US')}`);

  // 11. Filtered Inventory URL (exact Dealer.com query params from QA Tool app.py!)
  let invBase = '/all-inventory/index.htm';
  if (condition === 'New') invBase = '/new-inventory/index.htm';
  else if (condition === 'Used') invBase = '/used-inventory/index.htm';
  else if (condition === 'Certified') invBase = '/certified-inventory/index.htm';

  const invParams = [];
  if (makeParam) invParams.push(`make=${makeParam}`);
  if (modelParam) invParams.push(`model=${modelParam}`);
  if (trimParam) invParams.push(`trim=${trimParam}`);
  // Match app.py line 1800: skip redundant normalFuelType if model name already includes it (e.g. "Tucson Hybrid")
  fuelTypes.forEach(ft => {
    if (!model || !model.toLowerCase().includes(ft.toLowerCase())) {
      invParams.push(`normalFuelType=${encodeURIComponent(ft)}`);
    }
  });
  if (!model && bodyStyleParam) invParams.push(`normalBodyStyle=${bodyStyleParam}`);
  if (maxPrice) invParams.push(`internetPrice=1-${maxPrice}`);
  const inventoryFilterUrl = invParams.length ? `${invBase}?${invParams.join('&')}` : invBase;

  // 12. Auto-generate Cox Website Inventory Config Name & Sticky Filters (e.g. "new-toyota-hybrids" -> "auto-new-toyota-hybrids")
  const pluralizeSlugToken = (str) => {
    const s = String(str || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!s) return '';
    if (s === 'hybrid') return 'hybrids';
    if (s === 'suv') return 'suvs';
    if (s === 'truck') return 'trucks';
    if (s === 'sedan') return 'sedans';
    if (s === 'van') return 'vans';
    if (s === 'coupe') return 'coupes';
    return s;
  };

  const sourceConfig = condition === 'Used' ? 'used' : (condition === 'Certified' ? 'certified' : 'new');
  const slugParts = [sourceConfig];
  if (vehicleYear) slugParts.push(vehicleYear);
  if (make) slugParts.push(make.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  if (model) slugParts.push(model.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  if (trim) slugParts.push(trim.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  fuelTypes.forEach(ft => {
    if (!model || !model.toLowerCase().includes(ft.toLowerCase())) {
      slugParts.push(pluralizeSlugToken(ft));
    }
  });
  if (!model && bodyStyle) slugParts.push(pluralizeSlugToken(bodyStyle));
  if (maxPrice) slugParts.push(`under-${maxPrice}`);

  const customConfigName = (input.inventory_config_name || '').trim().toLowerCase().replace(/^auto-/, '').replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '');
  const hasSpecificFilters = Boolean(make || model || trim || fuelTypes.length || bodyStyle || maxPrice || vehicleYear);
  const generatedConfigName = customConfigName || (hasSpecificFilters ? slugParts.filter(Boolean).join('-') : sourceConfig);
  const autoConfigId = `auto-${generatedConfigName}`;

  const inventoryConfig = {
    needed: hasSpecificFilters || Boolean(customConfigName),
    source_config: sourceConfig,
    config_name: generatedConfigName,
    auto_config_id: autoConfigId,
    classification_primary: true,
    classification_type: condition === 'New' ? 'New' : 'Used',
    is_certified: condition === 'Certified',
    sticky_filters: {
      make: make || '',
      model: model || '',
      trim: trim || '',
      body_style: (!model && bodyStyle) ? bodyStyle : '',
      fuel_type: fuelTypes.join(','),
      year: vehicleYear || '',
      max_price: maxPrice ? String(maxPrice) : ''
    }
  };
  reasoning.push(`Inventory Config ID generado: "${generatedConfigName}" (origen: "${sourceConfig}" → Composer: "${autoConfigId}").`);

  // 13. Media Library Folder Path
  const folderTitle = title || [condition !== 'General' ? condition : '', vehicleYear || '', make || '', model || '', fuelTypeDisplay || ''].filter(Boolean).join(' ') || 'Landing Page';
  const mediaLibraryFolder = `Managed Services › ${mediaLibraryYear} › Landing Pages › ${folderTitle}`;

  // 13. Image Bank Search
  const matchedImages = searchImageBank({ make, model, year: vehicleYear, condition, bodyStyle, fuelTypes, limit: 12 });
  if (matchedImages.length > 0) {
    reasoning.push(`Image Bank: ${matchedImages.length} fotos encontradas para ${[make, model, fuelTypeDisplay].filter(Boolean).join(' ') || 'este criterio'}.`);
  } else {
    reasoning.push('Image Bank: Sin coincidencias exactas en el snapshot.');
  }

  // 14. Destination Path
  let finalPath = path;
  if (!finalPath && title) {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const prefix = condition === 'New' ? '/new-inventory/' : condition === 'Used' ? '/used-inventory/' : '/';
    finalPath = `${prefix}${slug}.htm`;
  } else if (finalPath && !finalPath.startsWith('/')) {
    finalPath = '/' + finalPath;
  }

  // Resolve Layout Preset (default: "SRP Basic 1/No images")
  const layoutId = input.layout_id && LAYOUT_PRESETS[input.layout_id]
    ? input.layout_id
    : 'srp_basic_1_no_images';
  const layout = {
    ...LAYOUT_PRESETS[layoutId],
    sections: Array.isArray(input.layout_sections) && input.layout_sections.length
      ? input.layout_sections
      : [...LAYOUT_PRESETS[layoutId].sections]
  };
  reasoning.push(`Layout seleccionado: "${layout.name}" (${layout.sections.length} sections en orden).`);

  const executionSteps = [
    { step: 1, action: 'open_add_page', label: 'Abrir "Add Page" → "Create New Page"' },
    { step: 2, action: 'fill_page_info', label: `Llenar Title ("${title || folderTitle}") y Path ("${finalPath}") en todos los idiomas (EN/ES/FR)` },
    { step: 3, action: 'set_sitemaps', label: `Configurar Sitemaps (HTML: ${input.add_html_sitemap !== false ? 'Sí' : 'No'}, XML: ${input.add_xml_sitemap !== false ? 'Sí' : 'No'})` },
    { step: 4, action: 'create_page', label: 'Crear página en Composer y cargar canvas' },
    { step: 5, action: 'apply_layout', label: `Aplicar Layout "${layout.name}": ${layout.sections.map((s, i) => `${i + 1}) ${s}`).join(' → ')}` }
  ];
  if (seoContent) {
    executionSteps.push({ step: 6, action: 'inject_html', label: 'Abrir ícono HTML de "Content Centered", inyectar bloque SEO completo y guardar (Save)' });
  }
  if (layout.sections.some(s => /inventory/i.test(s))) {
    executionSteps.push({
      step: 7,
      action: 'configure_and_assign_inventory',
      label: `Crear/Actualizar filtro "${inventoryConfig.config_name}" (copiando de "${inventoryConfig.source_config}") y asignar "${inventoryConfig.auto_config_id}" en Edit Hidden Preferences → ws-inv-data`
    });
  }

  return {
    id: input.id || `PLAN-${Date.now()}`,
    case_id: caseId,
    site_id: (input.site_id || '').trim().toLowerCase(),
    created_at: new Date().toISOString(),
    processor: 'qa_knowledge_engine',
    status: 'processed',
    layout,
    inventory_config: inventoryConfig,
    page: {
      title: title || folderTitle,
      path: finalPath,
      seo_content: seoContent,
      instructions,
      add_html_sitemap: input.add_html_sitemap !== false,
      add_xml_sitemap: input.add_xml_sitemap !== false
    },
    criteria: {
      condition,
      year: vehicleYear,
      media_library_year: mediaLibraryYear,
      make,
      model,
      trim,
      fuel_type: fuelTypeDisplay,
      fuel_types: fuelTypes,
      body_style: bodyStyle,
      max_price: maxPrice,
      tags,
      inventory_filter_url: inventoryFilterUrl,
      media_library_folder: mediaLibraryFolder,
      reasoning
    },
    matched_images: matchedImages,
    selected_images: matchedImages.slice(0, 3).map(img => img.url),
    execution_steps: executionSteps
  };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST,PUT,DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Worker-Secret');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;
  const workerSecret = process.env.BUILDER_SECRET_KEY || 'composer-builder-secret-2026';

  let body = {};
  if (req.body) {
    try {
      body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    } catch (e) {
      body = {};
    }
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      service: 'DDC Composer Page Builder Portal',
      qa_knowledge: {
        makes: QA_MAKES.length,
        models: QA_MODELS.length,
        body_styles: QA_BODY_STYLES.length,
        trims: QA_TRIMS.length,
        fuel_types: QA_FUEL_TYPES.length
      },
      image_bank_count: imageBank.length,
      has_processed_plan: Boolean(latestProcessedPlan),
      has_ready_plan: Boolean(latestReadyPlan),
      has_pending_pc_request: Boolean(pendingPcRequest)
    });
  }

  if (pathname === '/api/process' && req.method === 'POST') {
    const plan = analyzePageRequest(body);
    plans.set(plan.id, plan);
    latestProcessedPlan = plan;

    if (body.queue_for_pc) {
      plan.pc_enrichment_status = 'waiting_pc';
      pendingPcRequest = {
        plan_id: plan.id,
        raw_input: body,
        base_plan: plan,
        queued_at: new Date().toISOString()
      };
    }

    return res.status(200).json({ success: true, plan });
  }

  if (pathname === '/api/execute' && req.method === 'POST') {
    let plan = null;
    if (body.plan && body.plan.page) {
      plan = { ...body.plan, status: 'ready_for_vdi', ready_at: new Date().toISOString() };
    } else if (body.plan_id && plans.has(body.plan_id)) {
      plan = { ...plans.get(body.plan_id), status: 'ready_for_vdi', ready_at: new Date().toISOString() };
    } else {
      plan = analyzePageRequest(body);
      plan.status = 'ready_for_vdi';
      plan.ready_at = new Date().toISOString();
    }

    plans.set(plan.id, plan);
    latestReadyPlan = plan;
    return res.status(200).json({
      success: true,
      message: 'Build Plan publicado y listo para ejecutar en tu Extensión 🦎 en el VDI.',
      plan
    });
  }

  if (pathname === '/api/plan/ready' && req.method === 'GET') {
    if (!latestReadyPlan) {
      return res.status(200).json({
        success: false,
        message: 'Aún no hay ningún Build Plan listo. Presiona "Procesar Info" y luego "Ejecutar en VDI" en el portal de Vercel.'
      });
    }
    return res.status(200).json({ success: true, plan: latestReadyPlan });
  }

  if (pathname === '/api/plan/status' && req.method === 'GET') {
    const id = url.searchParams.get('id');
    const plan = id ? plans.get(id) : latestProcessedPlan;
    if (!plan) return res.status(404).json({ success: false, error: 'Plan not found' });
    return res.status(200).json({ success: true, plan });
  }

  if (pathname === '/api/pc/pending' && req.method === 'GET') {
    const key = req.headers['x-worker-secret'] || url.searchParams.get('key');
    if (key !== workerSecret) return res.status(401).json({ success: false, error: 'Invalid secret key' });
    return res.status(200).json({ success: true, pending: pendingPcRequest || null });
  }

  if (pathname === '/api/pc/complete' && req.method === 'POST') {
    const key = req.headers['x-worker-secret'] || url.searchParams.get('key');
    if (key !== workerSecret) return res.status(401).json({ success: false, error: 'Invalid secret key' });
    const enrichedPlan = body.plan;
    if (!enrichedPlan || !enrichedPlan.id) return res.status(400).json({ success: false, error: 'Missing plan object' });

    enrichedPlan.processor = 'home_pc_qa_ollama';
    enrichedPlan.pc_enrichment_status = 'completed';
    enrichedPlan.enriched_at = new Date().toISOString();

    plans.set(enrichedPlan.id, enrichedPlan);
    latestProcessedPlan = enrichedPlan;
    if (body.auto_ready) {
      enrichedPlan.status = 'ready_for_vdi';
      enrichedPlan.ready_at = new Date().toISOString();
      latestReadyPlan = enrichedPlan;
    }
    if (pendingPcRequest && pendingPcRequest.plan_id === enrichedPlan.id) {
      pendingPcRequest = null;
    }
    return res.status(200).json({ success: true, plan: enrichedPlan });
  }

  if (pathname === '/api/images/search' && req.method === 'GET') {
    const fuelParam = url.searchParams.get('fuel_type') || '';
    const results = searchImageBank({
      make: url.searchParams.get('make') || '',
      model: url.searchParams.get('model') || '',
      year: url.searchParams.get('year') || '',
      condition: url.searchParams.get('condition') || '',
      bodyStyle: url.searchParams.get('body_style') || '',
      fuelTypes: fuelParam ? [fuelParam] : [],
      limit: Number(url.searchParams.get('limit') || 16)
    });
    return res.status(200).json({ success: true, total: results.length, images: results });
  }

  return res.status(404).json({ success: false, error: `Unknown endpoint: ${pathname}` });
};
