// DDC Composer Page Builder — Standalone Vercel Serverless API & Relay
// Zero-polling On-Demand architecture:
//   1. POST /api/process      -> Instant analysis + image search (optional 1-click PC Ollama queue)
//   2. POST /api/execute      -> Publishes approved Build Plan as READY for the VDI Extension 🦎
//   3. GET  /api/plan/ready   -> VDI Extension pulls the ready Build Plan on demand
//   4. GET  /api/pc/pending   -> Optional 1-shot PC script pulls pending request for Ollama enrichment
//   5. POST /api/pc/complete  -> Optional 1-shot PC script pushes Ollama-enriched plan back

let imageBank = [];
try {
  imageBank = require('./image_bank_snapshot.json');
} catch (e) {
  imageBank = [];
}

// In-memory store (fast & zero external DB needed for live session flow)
const plans = new Map();
let latestProcessedPlan = null;
let latestReadyPlan = null;
let pendingPcRequest = null;

// Build dynamic model lookup from image_bank_snapshot so every model in Diego's DB is known
const KNOWN_MAKES = [
  ['chevrolet', 'Chevrolet'], ['chevy', 'Chevrolet'],
  ['ford', 'Ford'], ['toyota', 'Toyota'], ['jeep', 'Jeep'],
  ['ram', 'Ram'], ['dodge', 'Dodge'], ['chrysler', 'Chrysler'],
  ['gmc', 'GMC'], ['buick', 'Buick'], ['cadillac', 'Cadillac'],
  ['honda', 'Honda'], ['hyundai', 'Hyundai'], ['kia', 'Kia'],
  ['nissan', 'Nissan'], ['volkswagen', 'Volkswagen'], ['vw', 'Volkswagen'],
  ['subaru', 'Subaru'], ['mazda', 'Mazda'], ['bmw', 'BMW'],
  ['mercedes-benz', 'Mercedes-Benz'], ['mercedes', 'Mercedes-Benz'],
  ['audi', 'Audi'], ['lexus', 'Lexus'], ['acura', 'Acura'],
  ['infiniti', 'Infiniti'], ['lincoln', 'Lincoln'], ['volvo', 'Volvo'],
  ['porsche', 'Porsche'], ['tesla', 'Tesla'], ['genesis', 'Genesis'],
  ['mitsubishi', 'Mitsubishi'], ['mini', 'MINI'], ['alfa romeo', 'Alfa Romeo'],
  ['fiat', 'Fiat'], ['land rover', 'Land Rover'], ['jaguar', 'Jaguar'],
  ['rivian', 'Rivian'], ['lucid', 'Lucid']
];

const CURATED_MODELS = [
  // Chevrolet
  ['Chevrolet', 'Silverado 2500 HD'], ['Chevrolet', 'Silverado 3500 HD'], ['Chevrolet', 'Silverado 1500'],
  ['Chevrolet', 'Silverado EV'], ['Chevrolet', 'Silverado'], ['Chevrolet', 'Equinox EV'], ['Chevrolet', 'Equinox'],
  ['Chevrolet', 'Blazer EV'], ['Chevrolet', 'Blazer'], ['Chevrolet', 'Trailblazer'], ['Chevrolet', 'Traverse'],
  ['Chevrolet', 'Tahoe'], ['Chevrolet', 'Suburban'], ['Chevrolet', 'Trax'], ['Chevrolet', 'Colorado'],
  ['Chevrolet', 'Malibu'], ['Chevrolet', 'Corvette'], ['Chevrolet', 'Camaro'],
  // Ford
  ['Ford', 'Bronco Sport'], ['Ford', 'Bronco'], ['Ford', 'Mustang Mach-E'], ['Ford', 'Mustang'],
  ['Ford', 'F-150 Lightning'], ['Ford', 'F-150'], ['Ford', 'F-250'], ['Ford', 'F-350'], ['Ford', 'Super Duty'],
  ['Ford', 'Explorer'], ['Ford', 'Escape'], ['Ford', 'Maverick'], ['Ford', 'Edge'],
  ['Ford', 'Expedition'], ['Ford', 'Ranger'], ['Ford', 'Transit'],
  // Toyota
  ['Toyota', 'Grand Highlander'], ['Toyota', 'Highlander'], ['Toyota', 'RAV4'], ['Toyota', 'Camry'],
  ['Toyota', 'Corolla Cross'], ['Toyota', 'Corolla'], ['Toyota', 'Tacoma'], ['Toyota', 'Tundra'],
  ['Toyota', '4Runner'], ['Toyota', 'Sienna'], ['Toyota', 'Prius'], ['Toyota', 'Sequoia'],
  ['Toyota', 'Crown'], ['Toyota', 'Land Cruiser'], ['Toyota', 'bZ4X'],
  // Jeep / Ram / Dodge / Chrysler
  ['Jeep', 'Grand Cherokee L'], ['Jeep', 'Grand Cherokee'], ['Jeep', 'Grand Wagoneer'], ['Jeep', 'Wagoneer'],
  ['Jeep', 'Wrangler'], ['Jeep', 'Compass'], ['Jeep', 'Gladiator'], ['Jeep', 'Cherokee'], ['Jeep', 'Renegade'],
  ['Ram', 'Ram 1500'], ['Ram', 'Ram 2500'], ['Ram', 'Ram 3500'], ['Ram', '1500'], ['Ram', '2500'], ['Ram', '3500'], ['Ram', 'ProMaster'],
  ['Dodge', 'Durango'], ['Dodge', 'Charger'], ['Dodge', 'Challenger'], ['Dodge', 'Hornet'],
  ['Chrysler', 'Pacifica'], ['Chrysler', 'Voyager'], ['Chrysler', '300'],
  // GMC / Buick / Cadillac
  ['GMC', 'Sierra 2500 HD'], ['GMC', 'Sierra 1500'], ['GMC', 'Sierra'], ['GMC', 'Terrain'],
  ['GMC', 'Yukon XL'], ['GMC', 'Yukon'], ['GMC', 'Acadia'], ['GMC', 'Canyon'], ['GMC', 'Hummer EV'],
  ['Buick', 'Encore GX'], ['Buick', 'Encore'], ['Buick', 'Envision'], ['Buick', 'Enclave'], ['Buick', 'Envista'],
  ['Cadillac', 'Escalade'], ['Cadillac', 'XT4'], ['Cadillac', 'XT5'], ['Cadillac', 'XT6'], ['Cadillac', 'Lyriq'], ['Cadillac', 'CT5'],
  // Honda / Hyundai / Kia / Nissan / VW / Subaru / Mazda
  ['Honda', 'CR-V'], ['Honda', 'HR-V'], ['Honda', 'Civic'], ['Honda', 'Accord'], ['Honda', 'Pilot'],
  ['Honda', 'Odyssey'], ['Honda', 'Passport'], ['Honda', 'Ridgeline'], ['Honda', 'Prologue'],
  ['Hyundai', 'Santa Fe'], ['Hyundai', 'Santa Cruz'], ['Hyundai', 'Tucson'], ['Hyundai', 'Palisade'],
  ['Hyundai', 'Kona'], ['Hyundai', 'Elantra'], ['Hyundai', 'Sonata'], ['Hyundai', 'Ioniq 5'], ['Hyundai', 'Ioniq 6'], ['Hyundai', 'Venue'],
  ['Kia', 'Telluride'], ['Kia', 'Sportage'], ['Kia', 'Sorento'], ['Kia', 'Seltos'], ['Kia', 'Carnival'],
  ['Kia', 'Forte'], ['Kia', 'K5'], ['Kia', 'K4'], ['Kia', 'EV6'], ['Kia', 'EV9'], ['Kia', 'Soul'], ['Kia', 'Niro'],
  ['Nissan', 'Rogue'], ['Nissan', 'Altima'], ['Nissan', 'Sentra'], ['Nissan', 'Pathfinder'],
  ['Nissan', 'Frontier'], ['Nissan', 'Murano'], ['Nissan', 'Kicks'], ['Nissan', 'Armada'], ['Nissan', 'Titan'], ['Nissan', 'Ariya'],
  ['Volkswagen', 'Atlas Cross Sport'], ['Volkswagen', 'Atlas'], ['Volkswagen', 'Tiguan'], ['Volkswagen', 'Jetta'],
  ['Volkswagen', 'Taos'], ['Volkswagen', 'ID.4'], ['Volkswagen', 'Golf'],
  ['Subaru', 'Outback'], ['Subaru', 'Forester'], ['Subaru', 'Crosstrek'], ['Subaru', 'Ascent'], ['Subaru', 'Impreza'], ['Subaru', 'WRX'],
  ['Mazda', 'CX-90'], ['Mazda', 'CX-70'], ['Mazda', 'CX-50'], ['Mazda', 'CX-30'], ['Mazda', 'CX-5'], ['Mazda', 'Mazda3']
];

// Also pull any extra unique (make, model) pairs from the local image bank snapshot
const DYNAMIC_MODELS_MAP = new Map();
CURATED_MODELS.forEach(([mk, md]) => {
  DYNAMIC_MODELS_MAP.set(`${mk.toLowerCase()}|${md.toLowerCase()}`, [mk, md]);
});
imageBank.forEach(a => {
  if (a.mk && a.md && a.md.length >= 2) {
    const key = `${a.mk.toLowerCase()}|${a.md.toLowerCase()}`;
    if (!DYNAMIC_MODELS_MAP.has(key)) {
      DYNAMIC_MODELS_MAP.set(key, [a.mk, a.md]);
    }
  }
});
// Sort longest model names first so "Equinox EV" matches before "Equinox", "Grand Cherokee" before "Cherokee"
const ALL_MODELS = Array.from(DYNAMIC_MODELS_MAP.values()).sort((a, b) => b[1].length - a[1].length);

const MODEL_BODY_HINTS = {
  'equinox': 'SUV', 'traverse': 'SUV', 'tahoe': 'SUV', 'suburban': 'SUV', 'blazer': 'SUV', 'trailblazer': 'SUV', 'trax': 'SUV',
  'explorer': 'SUV', 'escape': 'SUV', 'bronco': 'SUV', 'bronco sport': 'SUV', 'edge': 'SUV', 'expedition': 'SUV',
  'rav4': 'SUV', 'highlander': 'SUV', 'grand highlander': 'SUV', '4runner': 'SUV', 'sequoia': 'SUV', 'corolla cross': 'SUV',
  'grand cherokee': 'SUV', 'wrangler': 'SUV', 'compass': 'SUV', 'wagoneer': 'SUV', 'durango': 'SUV',
  'terrain': 'SUV', 'yukon': 'SUV', 'acadia': 'SUV', 'cr-v': 'SUV', 'hr-v': 'SUV', 'pilot': 'SUV', 'passport': 'SUV',
  'tucson': 'SUV', 'santa fe': 'SUV', 'palisade': 'SUV', 'kona': 'SUV', 'telluride': 'SUV', 'sportage': 'SUV', 'sorento': 'SUV',
  'rogue': 'SUV', 'pathfinder': 'SUV', 'murano': 'SUV', 'kicks': 'SUV', 'tiguan': 'SUV', 'atlas': 'SUV', 'taos': 'SUV',
  'outback': 'SUV', 'forester': 'SUV', 'crosstrek': 'SUV', 'ascent': 'SUV', 'cx-5': 'SUV', 'cx-50': 'SUV', 'cx-90': 'SUV',
  'silverado 1500': 'Truck', 'silverado': 'Truck', 'colorado': 'Truck', 'f-150': 'Truck', 'f-250': 'Truck', 'ranger': 'Truck', 'maverick': 'Truck',
  'tacoma': 'Truck', 'tundra': 'Truck', 'gladiator': 'Truck', 'ram 1500': 'Truck', 'ram 2500': 'Truck', 'sierra 1500': 'Truck', 'canyon': 'Truck', 'frontier': 'Truck', 'ridgeline': 'Truck',
  'malibu': 'Sedan', 'camry': 'Sedan', 'corolla': 'Sedan', 'civic': 'Sedan', 'accord': 'Sedan', 'altima': 'Sedan', 'sentra': 'Sedan', 'elantra': 'Sedan', 'sonata': 'Sedan', 'jetta': 'Sedan',
  'pacifica': 'Van', 'sienna': 'Van', 'odyssey': 'Van', 'carnival': 'Van', 'transit': 'Van', 'promaster': 'Van',
  'corvette': 'Coupe', 'camaro': 'Coupe', 'mustang': 'Coupe', 'challenger': 'Coupe'
};

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function searchImageBank({ make, model, year, condition, bodyStyle, fuelType, limit = 12 }) {
  if (!imageBank.length) return [];
  const mkLow = (make || '').toLowerCase();
  const mdLow = (model || '').toLowerCase();
  const yrStr = String(year || '');
  const condLow = (condition || '').toLowerCase();
  const bsLow = (bodyStyle || '').toLowerCase();
  const fuelLow = (fuelType || '').toLowerCase();

  const scored = [];
  for (const item of imageBank) {
    let score = 0;
    const iMk = (item.mk || '').toLowerCase();
    const iMd = (item.md || '').toLowerCase();
    const iY = String(item.y || '');
    const iC = (item.c || '').toLowerCase();
    const iU = (item.u || '').toLowerCase();

    if (mkLow && iMk === mkLow) score += 40;
    else if (mkLow && iMk !== mkLow) continue; // Strict make match when make is known

    if (mdLow) {
      if (iMd === mdLow) score += 60;
      else if (iMd && (iMd.includes(mdLow) || mdLow.includes(iMd))) score += 40;
      else if (iU.includes(mdLow.replace(/\s+/g, '')) || iU.includes(mdLow.replace(/\s+/g, '-'))) score += 35;
    }

    if (fuelLow) {
      if (fuelLow.includes('hybrid') && (iU.includes('hybrid') || iMd.includes('hybrid') || iMd.includes('prius') || iMd.includes('rav4') || iMd.includes('camry') || iMd.includes('sienna'))) {
        score += 25;
      } else if (fuelLow.includes('electric') && (iU.includes('ev') || iU.includes('electric') || iMd.includes('ev') || iMd.includes('bz4x') || iMd.includes('ioniq'))) {
        score += 25;
      }
    }

    if (yrStr && iY === yrStr) score += 20;
    if (condLow && condLow !== 'general' && iC === condLow) score += 10;
    if (bsLow && iU.includes(bsLow)) score += 8;

    // If neither make nor model specified, match body style / fuel or general high-use images
    if (!mkLow && !mdLow) {
      if (bsLow && iU.includes(bsLow)) score += 30;
      else if (fuelLow && iU.includes(fuelLow.split(' ')[0])) score += 30;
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

  // Prioritize title + path + instructions for vehicle detection (avoid false positives from unrelated mentions in footer/SEO text)
  const primaryText = `${title} ${path.replace(/[-_/.]/g, ' ')} ${instructions}`;
  const primaryLower = primaryText.toLowerCase();
  const fullLower = `${primaryText} ${seoContent.slice(0, 600)}`.toLowerCase();

  const reasoning = [];

  // 1. Condition
  let condition = 'General';
  if (/\bcertified\b|\bcpo\b|certified-inventory/i.test(primaryLower)) {
    condition = 'Certified';
    reasoning.push('Condición detectada: Certified (CPO) por texto/path.');
  } else if (/\bused\b|\bpre[-\s]?owned\b|used-inventory/i.test(primaryLower)) {
    condition = 'Used';
    reasoning.push('Condición detectada: Used / Pre-Owned por texto/path.');
  } else if (/\bnew\b|new-inventory/i.test(primaryLower)) {
    condition = 'New';
    reasoning.push('Condición detectada: New por texto/path.');
  }

  // 2. Year (vehicle year + Media Library year rule: 2026 default, 2027 if 2027 vehicle)
  const yearMatch = primaryText.match(/\b(202[0-8])\b/);
  const vehicleYear = yearMatch ? yearMatch[1] : null;
  const currentYear = String(new Date().getFullYear() >= 2026 ? new Date().getFullYear() : 2026);
  const mediaLibraryYear = vehicleYear === '2027' ? '2027' : currentYear;
  if (vehicleYear) {
    reasoning.push(`Año del vehículo detectado: ${vehicleYear} (carpeta Media Library: ${mediaLibraryYear}).`);
  } else {
    reasoning.push(`Sin año específico; usando año operativo actual (${mediaLibraryYear}) para Media Library.`);
  }

  // 3. Make
  let make = null;
  for (const [alias, canonical] of KNOWN_MAKES) {
    const rx = new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'i');
    if (rx.test(primaryLower)) {
      make = canonical;
      break;
    }
  }

  // 4. Model (strictly prefer models belonging to detected make, or infer make from model!)
  let model = null;
  for (const [mMake, mModel] of ALL_MODELS) {
    if (make && mMake.toLowerCase() !== make.toLowerCase()) continue;
    const rx = new RegExp(`\\b${escapeRegExp(mModel)}\\b`, 'i');
    if (rx.test(primaryText)) {
      model = mModel;
      if (!make) make = mMake;
      break;
    }
  }
  // If make wasn't found yet, scan across all models to infer both make & model (e.g., "New Equinox")
  if (!model) {
    for (const [mMake, mModel] of ALL_MODELS) {
      if (mModel.length < 3) continue;
      const rx = new RegExp(`\\b${escapeRegExp(mModel)}\\b`, 'i');
      if (rx.test(primaryText)) {
        model = mModel;
        make = make || mMake;
        break;
      }
    }
  }

  if (make) reasoning.push(`Marca (Make) identificada: ${make}.`);
  if (model) reasoning.push(`Modelo (Model) identificado: ${model}.`);

  // 5. Fuel / Powertrain (strictly separate Hybrid vs Plug-In Hybrid vs Electric/EV!)
  let fuelType = null;
  const hasPhev = /\bplug[-\s]?in\s*hybrid\b|\bphev\b/i.test(primaryLower);
  const hasHybrid = /\bhybrids?\b/i.test(primaryLower);
  const hasEv = /\bevs?\b|\belectric\b|\ball[-\s]?electric\b/i.test(primaryLower);
  if (hasPhev) {
    fuelType = 'Plug-In Hybrid';
    reasoning.push('Tren motriz detectado: Plug-In Hybrid (PHEV).');
  } else if (hasHybrid && hasEv) {
    fuelType = 'Hybrid & EV';
    reasoning.push('Tren motriz detectado: Hybrid y Electric (ambos mencionados en el título/path).');
  } else if (hasHybrid) {
    fuelType = 'Hybrid';
    reasoning.push('Tren motriz detectado: Hybrid (solo híbridos, sin EVs).');
  } else if (hasEv) {
    fuelType = 'Electric';
    reasoning.push('Tren motriz detectado: Electric / EV (solo eléctricos).');
  }

  // 5b. Body Style (strictly vehicle body type — NOT fuel/powertrain)
  let bodyStyle = null;
  if (/\bsuvs?\b|\bcrossovers?\b/i.test(primaryLower)) bodyStyle = 'SUV';
  else if (/\btrucks?\b|\bpickups?\b/i.test(primaryLower)) bodyStyle = 'Truck';
  else if (/\bsedans?\b/i.test(primaryLower)) bodyStyle = 'Sedan';
  else if (/\bcoupes?\b/i.test(primaryLower)) bodyStyle = 'Coupe';
  else if (/\bminivans?\b|\bvans?\b/i.test(primaryLower)) bodyStyle = 'Van';
  else if (/\bhatchbacks?\b/i.test(primaryLower)) bodyStyle = 'Hatchback';
  else if (model && MODEL_BODY_HINTS[model.toLowerCase()]) {
    bodyStyle = MODEL_BODY_HINTS[model.toLowerCase()];
    reasoning.push(`Carrocería inferida por modelo (${model}): ${bodyStyle}.`);
  }

  // 6. Max Price (e.g. "under $25,000", "under 20k", "below $15k")
  let maxPrice = null;
  const priceFull = primaryText.match(/(?:under|below|less than|<=?)\s*\$?\s*(\d{2,3})[,.]?(\d{3})/i);
  const priceK = primaryText.match(/(?:under|below|less than|<=?)\s*\$?\s*(\d{1,3})\s*k\b/i);
  if (priceFull) {
    maxPrice = Number(priceFull[1] + priceFull[2]);
    reasoning.push(`Filtro de precio máximo detectado: $${maxPrice.toLocaleString('en-US')}.`);
  } else if (priceK) {
    maxPrice = Number(priceK[1]) * 1000;
    reasoning.push(`Filtro de precio máximo detectado: $${maxPrice.toLocaleString('en-US')}.`);
  }

  // 7. Build Tags array (clean & exact: e.g. ["New", "Toyota", "Hybrid"] or ["New", "Chevrolet", "Equinox", "2026", "SUV"])
  const tags = [];
  if (condition && condition !== 'General') tags.push(condition);
  if (vehicleYear) tags.push(vehicleYear);
  if (make) tags.push(make);
  if (model) tags.push(model);
  if (fuelType) tags.push(fuelType);
  if (bodyStyle) tags.push(bodyStyle);
  if (maxPrice) tags.push(`Under $${maxPrice.toLocaleString('en-US')}`);

  // 8. Filtered Inventory URL
  let invBase = '/all-inventory/index.htm';
  if (condition === 'New') invBase = '/new-inventory/index.htm';
  else if (condition === 'Used') invBase = '/used-inventory/index.htm';
  else if (condition === 'Certified') invBase = '/certified-inventory/index.htm';

  const invParams = [];
  if (make) invParams.push(`make=${encodeURIComponent(make)}`);
  if (model) invParams.push(`model=${encodeURIComponent(model)}`);
  if (fuelType === 'Hybrid') invParams.push('normalFuelType=Hybrid');
  else if (fuelType === 'Plug-In Hybrid') invParams.push('normalFuelType=Plug-in+Hybrid');
  else if (fuelType === 'Electric') invParams.push('normalFuelType=Electric');
  if (!model && bodyStyle) invParams.push(`normalBodyStyle=${encodeURIComponent(bodyStyle)}`);
  if (maxPrice) invParams.push(`internetPrice=1-${maxPrice}`);
  const inventoryFilterUrl = invParams.length ? `${invBase}?${invParams.join('&')}` : invBase;

  // 9. Media Library Folder Path (per Diego's exact convention)
  const folderTitle = title || [condition !== 'General' ? condition : '', vehicleYear || '', make || '', model || '', fuelType || ''].filter(Boolean).join(' ') || 'Landing Page';
  const mediaLibraryFolder = `Managed Services › ${mediaLibraryYear} › Landing Pages › ${folderTitle}`;

  // 10. Search matching images from Diego's Image Bank snapshot
  const matchedImages = searchImageBank({ make, model, year: vehicleYear, condition, bodyStyle, fuelType, limit: 12 });
  if (matchedImages.length > 0) {
    reasoning.push(`Image Bank: ${matchedImages.length} imagen(es) coincidentes encontradas para ${[make, model].filter(Boolean).join(' ') || 'este criterio'}.`);
  } else {
    reasoning.push('Image Bank: Sin coincidencias exactas en el snapshot (puedes buscar manualmente o refinar con tu PC).');
  }

  // 11. Suggested Destination Path if empty
  let finalPath = path;
  if (!finalPath && title) {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const prefix = condition === 'New' ? '/new-inventory/' : condition === 'Used' ? '/used-inventory/' : '/';
    finalPath = `${prefix}${slug}.htm`;
  } else if (finalPath && !finalPath.startsWith('/')) {
    finalPath = '/' + finalPath;
  }

  // 12. Ordered execution steps for Composer VDI Extension
  const executionSteps = [
    { step: 1, action: 'open_add_page', label: 'Abrir "Add Page" → "Create New Page"' },
    { step: 2, action: 'fill_page_info', label: `Llenar Title ("${title || folderTitle}") y Path ("${finalPath}") en todos los idiomas (EN/ES/FR)` },
    { step: 3, action: 'set_sitemaps', label: `Configurar Sitemaps (HTML: ${input.add_html_sitemap !== false ? 'Sí' : 'No'}, XML: ${input.add_xml_sitemap !== false ? 'Sí' : 'No'})` },
    { step: 4, action: 'create_page', label: 'Crear página en Composer y cargar canvas' }
  ];
  if (seoContent) {
    executionSteps.push({ step: 5, action: 'add_content_centered', label: 'Agregar sección "Content Centered" (Section Library)' });
    executionSteps.push({ step: 6, action: 'inject_html', label: 'Abrir ícono HTML, inyectar código SEO literal y guardar (Save)' });
  }

  return {
    id: input.id || `PLAN-${Date.now()}`,
    case_id: caseId,
    created_at: new Date().toISOString(),
    processor: 'vercel_demo_engine',
    status: 'processed',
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
      fuel_type: fuelType,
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

  // 1. Health & Stats
  if (pathname === '/api/health' && req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      service: 'DDC Composer Page Builder Portal',
      image_bank_count: imageBank.length,
      has_processed_plan: Boolean(latestProcessedPlan),
      has_ready_plan: Boolean(latestReadyPlan),
      has_pending_pc_request: Boolean(pendingPcRequest)
    });
  }

  // 2. BOTÓN 1: Procesar Info (instant analysis + optional 1-click PC Ollama queue)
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

  // 3. BOTÓN 2: Preparar / Ejecutar en VDI (publishes approved plan to Extension 🦎)
  if (pathname === '/api/execute' && req.method === 'POST') {
    let plan = null;
    if (body.plan && body.plan.page) {
      plan = {
        ...body.plan,
        status: 'ready_for_vdi',
        ready_at: new Date().toISOString()
      };
    } else if (body.plan_id && plans.has(body.plan_id)) {
      plan = {
        ...plans.get(body.plan_id),
        status: 'ready_for_vdi',
        ready_at: new Date().toISOString()
      };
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

  // 4. VDI Extension pulls latest READY Build Plan (On-Demand button!)
  if (pathname === '/api/plan/ready' && req.method === 'GET') {
    if (!latestReadyPlan) {
      return res.status(200).json({
        success: false,
        message: 'Aún no hay ningún Build Plan listo. Presiona "Procesar Info" y luego "Ejecutar en VDI" en el portal de Vercel.'
      });
    }
    return res.status(200).json({ success: true, plan: latestReadyPlan });
  }

  // 5. Check specific plan status (e.g. after running 1-shot PC Ollama processor)
  if (pathname === '/api/plan/status' && req.method === 'GET') {
    const id = url.searchParams.get('id');
    const plan = id ? plans.get(id) : latestProcessedPlan;
    if (!plan) return res.status(404).json({ success: false, error: 'Plan not found' });
    return res.status(200).json({ success: true, plan });
  }

  // 6. Optional 1-Shot PC Processor Endpoints (NO 24/7 polling required!)
  if (pathname === '/api/pc/pending' && req.method === 'GET') {
    const key = req.headers['x-worker-secret'] || url.searchParams.get('key');
    if (key !== workerSecret) {
      return res.status(401).json({ success: false, error: 'Invalid secret key' });
    }
    if (!pendingPcRequest) {
      return res.status(200).json({ success: true, pending: null });
    }
    return res.status(200).json({ success: true, pending: pendingPcRequest });
  }

  if (pathname === '/api/pc/complete' && req.method === 'POST') {
    const key = req.headers['x-worker-secret'] || url.searchParams.get('key');
    if (key !== workerSecret) {
      return res.status(401).json({ success: false, error: 'Invalid secret key' });
    }
    const enrichedPlan = body.plan;
    if (!enrichedPlan || !enrichedPlan.id) {
      return res.status(400).json({ success: false, error: 'Missing plan object' });
    }
    enrichedPlan.processor = 'home_pc_ollama';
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

  // 7. Image Bank Search API
  if (pathname === '/api/images/search' && req.method === 'GET') {
    const results = searchImageBank({
      make: url.searchParams.get('make') || '',
      model: url.searchParams.get('model') || '',
      year: url.searchParams.get('year') || '',
      condition: url.searchParams.get('condition') || '',
      bodyStyle: url.searchParams.get('body_style') || '',
      limit: Number(url.searchParams.get('limit') || 16)
    });
    return res.status(200).json({ success: true, total: results.length, images: results });
  }

  return res.status(404).json({ success: false, error: `Unknown endpoint: ${pathname}` });
};
