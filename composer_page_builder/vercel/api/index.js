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

let inventoryRag = { version: '1.0.0', rules_summary: '', allowed_fields: [], examples: [] };
try {
  inventoryRag = require('./inventory_rag.json');
} catch (e) {}

function queryInventoryRag(queryText, maxExamples = 4) {
  const q = String(queryText || '').toLowerCase();
  const examples = Array.isArray(inventoryRag.examples) ? inventoryRag.examples : [];
  const scored = examples
    .map((ex) => {
      let score = 0;
      const kws = Array.isArray(ex.keywords) ? ex.keywords : [];
      for (const kw of kws) {
        const k = String(kw || '').toLowerCase();
        if (k && q.includes(k)) score += k.includes(' ') ? 3 : 2;
      }
      return { ex, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxExamples)
    .map((x) => ({ intent: x.ex.intent, output: x.ex.output }));

  return {
    version: inventoryRag.version || '1.0.0',
    rules_summary: inventoryRag.rules_summary || '',
    allowed_fields: inventoryRag.allowed_fields || [],
    examples: scored.length > 0 ? scored : examples.slice(0, 2).map((ex) => ({ intent: ex.intent, output: ex.output }))
  };
}

// In-memory store (zero external DB needed for live session flow)
const plans = new Map();
let latestProcessedPlan = null;
let latestReadyPlan = null;
let pendingPcRequest = null;

// Pre-defined Page Layouts (future Phase: auto-detect layout from an example DDC URL!)
const LAYOUT_PRESETS = {
  srp_standard_with_images: {
    id: 'srp_standard_with_images',
    name: 'SRP Standard w/ Images',
    description: 'SRP dinámico con imágenes: Inventory → Content Centered (Intro) → N bloques intercalados Content w/ Image Left & Right según el SEO → Content Centered (Cierre) → Lead Form → Contact and Map.',
    dynamic_seo_blocks: true,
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
    description: 'SRP estándar sin imágenes: todo el contenido SEO en un bloque HTML junto dentro de Content Centered.',
    dynamic_seo_blocks: false,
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
    dynamic_seo_blocks: false,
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

function normalizeModelCompare(md) {
  return String(md || '')
    .toLowerCase()
    .replace(/\b(f-\d{3})sd\b/g, '$1 super duty')
    .replace(/\s+/g, ' ')
    .trim();
}

function getImageSourceTier(item) {
  if (item && item.src) return item.src;
  const u = String(item?.u || '').toLowerCase();
  const base = u.split('?')[0];
  if (u.includes('ddc/vehicles/') || u.includes('/perspective/') || u.includes('jellybean') || u.includes('evox') || u.includes('izmo') || u.includes('220th_sm_')) {
    return 'jellybean';
  }
  if (u.includes('dbcreative')) {
    return base.endsWith('.png') ? 'jellybean' : 'dbcreative';
  }
  if (base.endsWith('.png')) return 'jellybean';
  return 'id';
}

function isSameSiteImageUrl(url, siteId) {
  const sid = String(siteId || '').trim().toLowerCase();
  if (!sid) return false;
  const u = String(url || '').toLowerCase();
  return u.includes(`/dealer/${sid}/`) || u.includes(`/${sid}/`) || u.includes(`${sid}.`);
}

function searchImageBank({ make, model, year, condition, bodyStyle, fuelTypes = [], siteId = '', limit = 12 }) {
  if (!imageBank.length) return [];
  const mkLow = (make || '').toLowerCase();
  const mdLow = normalizeModelCompare(model);
  const mdBase = mdLow.replace(/\s*super duty$/, '').trim();
  const yrStr = String(year || '');
  const condLow = (condition || '').toLowerCase();
  const bsLow = (bodyStyle || '').toLowerCase();
  const fuelsLow = fuelTypes.map(f => f.toLowerCase());

  const exactBuckets = { dbcreative: [], same_site: [], other_site: [], jellybean: [] };
  const generalBuckets = { dbcreative: [], same_site: [], other_site: [], jellybean: [] };

  for (const item of imageBank) {
    let score = 0;
    const iMk = (item.mk || '').toLowerCase();
    const iMd = normalizeModelCompare(item.md);
    const iY = String(item.y || '');
    const iC = (item.c || '').toLowerCase();
    const iU = (item.u || '').toLowerCase();
    const src = getImageSourceTier(item);

    if (mkLow && iMk === mkLow) score += 40;
    else if (mkLow && iMk !== mkLow) continue;

    // Skip service-center / oil-change stock photos in main vehicle gallery
    if ((item.cat || '').toLowerCase() === 'service') continue;

    let isExactModel = false;
    if (mdLow) {
      // STRICT MODEL LOCK: When a specific model is requested (e.g. F-350), ONLY accept that exact model!
      // Never match generic "Super Duty" or a different model (e.g. F-250 for F-350)!
      if (
        iMd === mdLow ||
        (mdBase && iMd === mdBase) ||
        (iMd && iMd.includes(mdLow)) ||
        (mdBase && (iU.includes(mdBase.replace(/\s+/g, '')) || iU.includes(mdBase.replace(/\s+/g, '-'))))
      ) {
        score += 100;
        isExactModel = true;
      } else {
        continue;
      }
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

    if (yrStr && iY === yrStr) score += 16;
    else if (iY === '2026' || iY === '2027') score += 8;
    if (condLow && condLow !== 'general' && iC === condLow) score += 8;
    if (bsLow && iU.includes(bsLow)) score += 8;

    if (!mkLow && !mdLow) {
      if (bsLow && iU.includes(bsLow)) score += 30;
      else if (fuelsLow.length && fuelsLow.some(f => iU.includes(f))) score += 25;
      else if (condLow && iC === condLow) score += 15;
      else score += 5;
    }

    if (score >= 40 || (!mkLow && score >= 15) || isExactModel) {
      const entry = {
        url: item.u,
        year: item.y || '',
        make: item.mk || '',
        model: item.md || '',
        condition: item.c || 'general',
        category: item.cat || 'general',
        source: src,
        score
      };
      const targetBuckets = mdLow ? exactBuckets : generalBuckets;
      let bucketKey = src;
      if (src === 'id') {
        bucketKey = isSameSiteImageUrl(item.u, siteId) ? 'same_site' : 'other_site';
      }
      (targetBuckets[bucketKey] || targetBuckets.other_site).push(entry);
    }
  }

  const buckets = mdLow ? exactBuckets : generalBuckets;
  buckets.dbcreative.sort((a, b) => b.score - a.score);
  buckets.same_site.sort((a, b) => b.score - a.score);
  buckets.other_site.sort((a, b) => b.score - a.score);
  buckets.jellybean.sort((a, b) => b.score - a.score);

  // Strict source priority WITHIN the exact model (or Make/BodyStyle when no model):
  // 1) dbcreative -> 2) same siteId -> 3) jellybean -> 4) other siteId (emergency only)
  const preferred = [...buckets.dbcreative, ...buckets.same_site];
  const emergency = [...buckets.jellybean, ...buckets.other_site];
  if (preferred.length >= limit) {
    return preferred.slice(0, limit);
  }
  return [...preferred, ...emergency].slice(0, limit);
}

// ---------------------------------------------------------------------------
// SEO MULTI-BLOCK SPLITTER + 3-TAG SEMANTIC ANALYZER + IMAGE MATCHER
// ---------------------------------------------------------------------------
const BLOCK_CONCEPT_RULES = [
  { tag: 'performance', rx: /\b(performance|performing|horsepower|torque|engine|powertrain|acceleration|handling|dynamic|power)\b/gi },
  { tag: 'capability', rx: /\b(capability|capabilities|capable|demanding\s+jobs|heavy[-\s]?duty|workhorse|towing\s+capacity|38,000|payload|hauling|tough\s+jobs|strength)\b/gi },
  { tag: 'towing', rx: /\b(pro\s+trailer|trailer|trailering|towing\s+features|hitch\s+assist|backup\s+assist|reverse\s+guidance|tow\s+heavy|gooseneck|fifth[-\s]?wheel)\b/gi },
  { tag: 'interior', rx: /\b(interior|cabin|comfortable\s+seating|high[-\s]?quality\s+materials|upholstery|legroom|headroom|cockpit|inside\s+the\s+cabin)\b/gi },
  { tag: 'bed', rx: /\b(spacious\s+bed|bed|box\s+lights|tailgate|loading\s+ramps|short[-\s]?box|long[-\s]?box|cargo\s+box|pickup\s+bed)\b/gi },
  { tag: 'cargo', rx: /\b(cargo|loading|stowable|storage|versatile|versatility|fold[-\s]?flat|liftgate)\b/gi },
  { tag: 'technology', rx: /\b(technology|tech|state[-\s]?of[-\s]?the[-\s]?art|connected|productive|digital|innovation|smart)\b/gi },
  { tag: 'infotainment', rx: /\b(infotainment|sync|uconnect|touchscreen|wireless\s+device\s+charging|wireless\s+charging|wi[-\s]?fi|hotspot|voice\s+commands|apple\s+carplay|android\s+auto|favorite\s+apps|audio)\b/gi },
  { tag: 'updates', rx: /\b(what's\s+new|new\s+for\s+202\d|notable\s+updates|updates|updated|redesigned|launches\s+for\s+202\d|brought\s+back|all[-\s]?new)\b/gi },
  { tag: 'trims', rx: /\b(lariat|tremor|premium\s+package|package|packages|configuration|configurations|trim|trims|xlt|platinum|king\s+ranch|denali|at4|rst|ltz)\b/gi },
  { tag: 'off-road', rx: /\b(off[-\s]?road|four[-\s]?wheel\s+drive|4x4|4wd|all[-\s]?terrain|adventurous|skid\s+plates|trail)\b/gi },
  { tag: 'safety', rx: /\b(safety|safer|co[-\s]?pilot360|safety\s+sense|eyesight|blind[-\s]?spot|lane[-\s]?keep|collision|automatic\s+braking|driver[-\s]?assist|camera)\b/gi },
  { tag: 'exterior', rx: /\b(exterior|styling|grille|alloy\s+wheels|wheels|headlights|taillights|crew\s+cab|super\s+cab|appearance|design)\b/gi },
  { tag: 'efficiency', rx: /\b(fuel\s+economy|mpg|hybrid|plug[-\s]?in|electric|ev\s+range|efficient|efficiency)\b/gi },
  { tag: 'seating', rx: /\b(seating|seats|leather\s+seats|heated\s+seats|ventilated|third[-\s]?row|captain's\s+chairs)\b/gi }
];

const TAG_SYNONYMS = {
  performance: ['capability', 'towing', 'v8', 'diesel', 'off-road'],
  capability: ['performance', 'towing', 'truck', 'super duty', '4x4'],
  towing: ['capability', 'performance', 'safety'],
  bed: ['cargo', 'exterior', 'truck', 'capability'],
  cargo: ['interior', 'bed', 'seating', 'lifestyle'],
  interior: ['seating', 'cargo', 'comfort', 'technology'],
  seating: ['interior', 'cargo'],
  technology: ['infotainment', 'interior', 'safety'],
  infotainment: ['technology', 'interior'],
  updates: ['trims', 'exterior', 'performance', 'lifestyle'],
  trims: ['exterior', 'performance', 'off-road', 'interior'],
  'off-road': ['performance', 'capability', 'trims', 'lifestyle'],
  safety: ['technology', 'towing'],
  exterior: ['trims', 'lifestyle', 'performance'],
  efficiency: ['performance', 'technology', 'lifestyle']
};

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&rsquo;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSeoIntoRawChunks(seoHtml) {
  const clean = String(seoHtml || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  const headingRx = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  const matches = [];
  let m;
  while ((m = headingRx.exec(clean)) !== null) {
    matches.push({
      index: m.index,
      level: Number(m[1]),
      headingText: stripHtmlTags(m[2])
    });
  }

  if (matches.length >= 2) {
    const chunks = [];
    const leading = clean.slice(0, matches[0].index).trim();
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i].index;
      const end = i + 1 < matches.length ? matches[i + 1].index : clean.length;
      let blockHtml = clean.slice(start, end).trim();
      if (i === 0 && leading) {
        blockHtml = `${leading}\n\n${blockHtml}`;
      }
      chunks.push({
        level: matches[i].level,
        heading: matches[i].headingText,
        html: blockHtml
      });
    }
    return chunks;
  }

  // Fallback when there are 0 or 1 headings: split by <p>...</p> blocks
  const pMatches = clean.match(/<(?:h[1-6]|p|ul|ol|div)\b[^>]*>[\s\S]*?<\/(?:h[1-6]|p|ul|ol|div)>/gi);
  if (pMatches && pMatches.length >= 2) {
    const chunks = [];
    let idx = 0;
    // If first element is a heading, merge it with the first paragraph so Intro stays together!
    if (/^<h[1-6]\b/i.test(pMatches[0]) && pMatches.length >= 2) {
      chunks.push({
        heading: stripHtmlTags(pMatches[0]),
        html: `${pMatches[0].trim()}\n\n${pMatches[1].trim()}`
      });
      idx = 2;
    }
    while (idx < pMatches.length) {
      const frag = pMatches[idx].trim();
      chunks.push({
        heading: stripHtmlTags(frag).split(/[.!?]/)[0].slice(0, 55),
        html: frag
      });
      idx++;
    }
    return chunks;
  }

  return [{
    heading: matches[0] ? matches[0].headingText : 'SEO Content',
    html: clean
  }];
}

function getConciseVehicleTag(criteria = {}) {
  if (criteria.model) {
    const md = criteria.model.trim();
    // Shorten "F-350 Super Duty" or "F-350SD" -> "F-350" for crisp 3-tag representation
    const fMatch = md.match(/^(F-\d{3})(?:\s*Super\s*Duty|SD)$/i);
    if (fMatch) return fMatch[1].toUpperCase();
    return md;
  }
  if (criteria.make && criteria.fuel_type) return `${criteria.make} ${criteria.fuel_type}`;
  if (criteria.make && criteria.body_style) return `${criteria.make} ${criteria.body_style}`;
  if (criteria.make) return criteria.make;
  if (criteria.body_style) return criteria.body_style;
  return criteria.condition || 'Vehicle';
}

function extractThreeBlockTags(heading, blockHtml, criteria = {}) {
  // Remove inline CTA anchor text (e.g. "schedule a service appointment", "used inventory", "financing application")
  // so boilerplate dealership links at the end of a paragraph never skew the paragraph's true topic!
  const htmlWithoutLinks = String(blockHtml || '').replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, ' ');
  const bodyOnlyHtml = htmlWithoutLinks.replace(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/gi, ' ');
  const headingText = String(heading || '').toLowerCase();
  const bodyText = stripHtmlTags(bodyOnlyHtml).toLowerCase();

  const conceptScores = [];
  for (const rule of BLOCK_CONCEPT_RULES) {
    const hHits = (headingText.match(rule.rx) || []).length;
    const bHits = (bodyText.match(rule.rx) || []).length;
    const score = hHits * 5 + bHits * 1.5;
    if (score > 0) {
      conceptScores.push({ tag: rule.tag, score, hHits });
    }
  }
  conceptScores.sort((a, b) => b.score - a.score);

  const vehicleTag = getConciseVehicleTag(criteria);
  const primaryConcept = conceptScores[0] ? conceptScores[0].tag : 'exterior';
  let secondaryConcept = conceptScores[1] ? conceptScores[1].tag : null;
  if (!secondaryConcept) {
    const fallbacks = TAG_SYNONYMS[primaryConcept] || ['capability', 'design'];
    secondaryConcept = fallbacks.find(t => t !== primaryConcept && t.toLowerCase() !== vehicleTag.toLowerCase()) || 'design';
  }

  return [primaryConcept, vehicleTag, secondaryConcept];
}

function isSiblingModelFamily(targetModelLow, itemModelLow) {
  if (!targetModelLow || !itemModelLow) return false;
  if (targetModelLow === itemModelLow) return true;
  // Ford Super Duty family (F-250 / F-350 / F-450 / Super Duty share exact body, interior, bed & SYNC tech)
  if ((/f-[234]50|super duty/.test(targetModelLow)) && (/f-[234]50|super duty/.test(itemModelLow))) return true;
  // Chevy Silverado HD / 1500 family
  if (targetModelLow.includes('silverado') && itemModelLow.includes('silverado')) return true;
  // GMC Sierra HD / 1500 family
  if (targetModelLow.includes('sierra') && itemModelLow.includes('sierra')) return true;
  // Ram 1500 / 2500 / 3500 family
  if ((/\bram\s*[123]500|^[123]500$/.test(targetModelLow)) && (/\bram\s*[123]500|^[123]500$/.test(itemModelLow))) return true;
  // Base model + Hybrid / Prime / L / XL / Max / ESV variants (e.g. RAV4 <-> RAV4 Hybrid, Grand Cherokee <-> Grand Cherokee L)
  const stripVariant = (s) => s.replace(/\b(hybrid|plug-in|prime|phev|ev|max|esv|xl|sport)\b/g, '').replace(/\s+/g, ' ').trim();
  const b1 = stripVariant(targetModelLow);
  const b2 = stripVariant(itemModelLow);
  return Boolean(b1 && b2 && b1 === b2);
}

function matchImageForSeoBlock(blockTags, criteria = {}, usedUrls = new Set()) {
  if (!imageBank.length) return { selected: null, alternatives: [], matched_tags: [] };

  const mkLow = (criteria.make || '').toLowerCase();
  const mdLow = normalizeModelCompare(criteria.model);
  const yrStr = String(criteria.year || '');
  const [tag1, vehicleTag, tag3] = blockTags;
  const tag1Low = (tag1 || '').toLowerCase();
  const vehTagLow = (vehicleTag || '').toLowerCase();
  const tag3Low = (tag3 || '').toLowerCase();
  const wantsService = tag1Low === 'service' || tag3Low === 'service';

  // Strict Tiered Buckets:
  // When a specific model is requested (e.g. F-350), NEVER pick a different model (e.g. F-250)!
  // Exact-Model Priority Order: 1) exact + dbcreative -> 2) exact + id -> 3) exact + jellybean.
  const buckets = {
    dbcreative: [],
    id: [],
    jellybean: []
  };

  for (const item of imageBank) {
    const iMk = (item.mk || '').toLowerCase();
    if (mkLow && iMk !== mkLow) continue;

    const iCat = (item.cat || 'general').toLowerCase();
    // Never pick oil-change/mechanic service bay images for vehicle feature blocks!
    if (iCat === 'service' && !wantsService) continue;

    const iMd = normalizeModelCompare(item.md);
    const iU = String(item.u || '').toLowerCase();
    const mdBase = mdLow.replace(/\s*super duty$/, '').trim();
    const iTags = Array.isArray(item.t) ? item.t.map(x => String(x).toLowerCase()) : [];
    const tagPool = new Set([iCat, ...iTags]);
    if (iMd) tagPool.add(iMd);
    const src = getImageSourceTier(item);

    // Check which of the 3 block tags match this image
    const matchedTags = [];
    let score = 0;

    // 1. STRICT Model / Vehicle Evaluation
    let modelTier = 'brand_general';
    if (mdLow) {
      const exactMatch = (
        iMd === mdLow ||
        (mdBase && iMd === mdBase) ||
        (iMd && iMd.includes(mdLow)) ||
        (vehTagLow && iTags.includes(vehTagLow)) ||
        (mdBase && (iU.includes(mdBase.replace(/\s+/g, '')) || iU.includes(mdBase.replace(/\s+/g, '-'))))
      );
      if (!exactMatch) {
        // Strictly reject other models (e.g. F-250 or generic Super Duty when F-350 is requested)!
        continue;
      }
      score += 100;
      modelTier = 'exact_model';
      matchedTags.push(vehicleTag);
    } else if (mkLow && iMk === mkLow) {
      score += 25;
      if (vehTagLow && (vehTagLow.includes(mkLow) || Array.from(tagPool).some(t => vehTagLow.includes(t)))) {
        matchedTags.push(vehicleTag);
      }
    }

    // 2. Primary Theme Tag (tag1)
    if (tag1Low) {
      if (iCat === tag1Low || tagPool.has(tag1Low)) {
        score += (iCat === tag1Low ? 50 : 42);
        if (!matchedTags.includes(tag1)) matchedTags.push(tag1);
      } else {
        const syns = TAG_SYNONYMS[tag1Low] || [];
        if (syns.some(s => tagPool.has(s))) {
          score += 22;
          if (!matchedTags.includes(tag1)) matchedTags.push(tag1);
        }
      }
    }

    // 3. Secondary Specific Concept Tag (tag3)
    if (tag3Low) {
      if (iCat === tag3Low || tagPool.has(tag3Low)) {
        score += 32;
        if (!matchedTags.includes(tag3)) matchedTags.push(tag3);
      } else {
        const syns = TAG_SYNONYMS[tag3Low] || [];
        if (syns.some(s => tagPool.has(s))) {
          score += 16;
          if (!matchedTags.includes(tag3)) matchedTags.push(tag3);
        }
      }
    }

    // Minimum Selection Criterion: MUST match at least 1 of the 3 representative tags!
    if (matchedTags.length === 0) continue;

    // Bonus when at least one semantic concept tag matches!
    const hasThemeMatch = matchedTags.includes(tag1) || matchedTags.includes(tag3);
    if (hasThemeMatch) score += 20;

    // Year bonus
    const iY = String(item.y || '');
    if (yrStr && iY === yrStr) score += 12;
    else if (iY === '2026' || iY === '2027') score += 6;

    const alreadyUsed = usedUrls.has(item.u);

    const entry = {
      url: item.u,
      year: item.y || '',
      make: item.mk || '',
      model: item.md || '',
      category: item.cat || 'general',
      source: src,
      section_title: item.st || '',
      image_tags: iTags,
      matched_tags: matchedTags,
      model_tier: modelTier,
      already_used: alreadyUsed,
      score
    };
    (buckets[src] || buckets.id).push(entry);
  }

  for (const k of ['dbcreative', 'id', 'jellybean']) {
    buckets[k].sort((a, b) => b.score - a.score);
  }

  // Strict Priority within the EXACT model:
  // 1) unused dbcreative -> 2) unused id -> 3) unused jellybean -> 4) already-used fallback if bank has fewer total photos than blocks
  const unusedOrdered = [
    ...buckets.dbcreative.filter(c => !c.already_used),
    ...buckets.id.filter(c => !c.already_used),
    ...buckets.jellybean.filter(c => !c.already_used)
  ];
  const allOrdered = [
    ...buckets.dbcreative,
    ...buckets.id,
    ...buckets.jellybean
  ];

  const selected = unusedOrdered[0] || allOrdered[0] || null;
  if (selected && selected.url) {
    usedUrls.add(selected.url);
  }

  const alternatives = allOrdered.slice(0, 6);

  return {
    selected,
    matched_tags: selected ? selected.matched_tags : [],
    alternatives
  };
}

function escapeHtmlEntities(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildBreadcrumbItems({ condition, make, model, trim, fuelTypes = [], bodyStyle, title, path = '', levels = 2 }) {
  const condLow = (condition || '').toLowerCase();
  const ctx = `${title || ''} ${path || ''}`.toLowerCase();

  // Detect non-inventory dealership departments (Service, Parts, Finance, Specials, Contact Us, About Us)
  const isInventoryPage = Boolean(make || model || fuelTypes.length || bodyStyle || condLow === 'new' || condLow === 'used' || condLow === 'certified' || /inventory/i.test(ctx));
  if (!isInventoryPage) {
    let deptLabel = null;
    let deptHref = '/index.htm';
    if (/\b(service|oil\s*change|brake|tire|maintenance|repair|collision|body\s*shop)\b/i.test(ctx)) {
      deptLabel = 'Service';
      deptHref = '/service/index.htm';
    } else if (/\b(parts|accessories)\b/i.test(ctx)) {
      deptLabel = 'Parts';
      deptHref = '/parts/index.htm';
    } else if (/\b(financ|credit|loan|pre-?approv|trade-?in)\b/i.test(ctx)) {
      deptLabel = 'Finance';
      deptHref = '/financing/index.htm';
    } else if (/\b(specials?|offers?|deals?|incentives?)\b/i.test(ctx)) {
      deptLabel = 'Specials';
      deptHref = '/specials/index.htm';
    } else if (/\b(contact|directions?|hours?)\b/i.test(ctx)) {
      deptLabel = 'Contact Us';
      deptHref = '/contact.htm';
    } else if (/\b(about|dealership|team|staff)\b/i.test(ctx)) {
      deptLabel = 'About Us';
      deptHref = '/dealership/about.htm';
    }

    const cleanTitle = (title || deptLabel || 'Page').replace(/\s+in\s+[A-Za-z\s]+,\s*[A-Z]{2}\b.*$/i, '').trim();
    if (deptLabel && cleanTitle.toLowerCase() !== deptLabel.toLowerCase() && Number(levels) >= 3) {
      return [
        { name: 'Home', href: '/index.htm' },
        { name: deptLabel, href: deptHref },
        { name: cleanTitle, href: '#' }
      ];
    }
    return [
      { name: 'Home', href: '/index.htm' },
      { name: deptLabel || cleanTitle, href: '#' }
    ];
  }

  const invHref = condLow === 'used'
    ? '/used-inventory/index.htm'
    : condLow === 'certified'
      ? '/certified-inventory/index.htm'
      : '/new-inventory/index.htm';
  const invLabel = condLow === 'used'
    ? 'Used Inventory'
    : condLow === 'certified'
      ? 'Certified Inventory'
      : 'New Inventory';

  // Build crisp last-item label (e.g. "F-350", "Ford Escape Hybrid & Plug-in Hybrid", "Toyota Hybrids", or "New Inventory")
  let leafLabel = '';
  if (model) {
    const fMatch = model.match(/^(F-\d{3})(?:\s*Super\s*Duty|SD)$/i);
    const shortModel = fMatch ? fMatch[1].toUpperCase() : model;
    if (fuelTypes.length > 0 && !shortModel.toLowerCase().includes(fuelTypes[0].toLowerCase())) {
      leafLabel = `${make ? make + ' ' : ''}${shortModel} ${fuelTypes.join(' & ')}`.trim();
    } else {
      leafLabel = shortModel;
    }
  } else if (make || fuelTypes.length || bodyStyle) {
    const parts = [];
    if (make) parts.push(make);
    if (fuelTypes.length) parts.push(fuelTypes.join(' & '));
    else if (bodyStyle) parts.push(bodyStyle);
    leafLabel = parts.join(' ').trim();
  } else {
    leafLabel = title || invLabel;
  }

  // If the page itself is the top-level New/Used/Certified Inventory page (no make/model/fuel/body), use Home > New Inventory
  const isTopInventoryPage = !make && !model && !fuelTypes.length && !bodyStyle && /^(new|used|certified)\s+inventory$/i.test(leafLabel.trim());
  if (isTopInventoryPage) {
    return [
      { name: 'Home', href: '/index.htm' },
      { name: invLabel, href: '#' }
    ];
  }

  if (Number(levels) >= 3) {
    return [
      { name: 'Home', href: '/index.htm' },
      { name: invLabel, href: invHref },
      { name: leafLabel, href: '#' }
    ];
  }

  return [
    { name: invLabel, href: invHref },
    { name: leafLabel, href: '#' }
  ];
}

function generateBreadcrumbHtml(items = []) {
  if (!Array.isArray(items) || !items.length) return '';
  const parts = [];
  items.forEach((it, idx) => {
    const pos = idx + 1;
    const isLast = idx === items.length - 1;
    const href = isLast ? '#' : (it.href || '/index.htm');
    const safeName = escapeHtmlEntities(it.name || '');
    parts.push(
`  <li
    itemprop="itemListElement"
    itemscope=""
    itemtype="https://schema.org/ListItem"
    style="display:inline;">
    <a itemprop="item" href="${href}">
      <span itemprop="name">${safeName}</span>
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

// ---------------------------------------------------------------------------
// FAQ EXTRACTOR (Supports inline <p><strong>Q?</strong><br>A</p> AND multi-<h3> Q? sections/pages!)
// ---------------------------------------------------------------------------
const FAQ_HEADING_RX = /\b(?:faqs?|frequently\s+asked(?:\s+[\w&-]+){0,4}\s+questions?|common\s+questions?)\b/i;

function parseInlineFaqParagraphs(bodyHtml) {
  const items = [];
  // Match <p><strong>Question?</strong><br>Answer...</p> or <p><b>Question?</b><br>Answer...</p>
  const pBlocks = String(bodyHtml || '').match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
  let i = 0;
  while (i < pBlocks.length) {
    const p = pBlocks[i];
    const inlineMatch = p.match(/^<p\b[^>]*>\s*<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>\s*(?:<br\s*\/?>\s*)+([\s\S]*?)<\/p>$/i);
    if (inlineMatch) {
      const q = stripHtmlTags(inlineMatch[1]).trim();
      const aInner = inlineMatch[2].trim();
      if (q && aInner) {
        items.push({ question: q, answer_html: `<p>${aInner}</p>` });
        i++;
        continue;
      }
    }
    // Also support <p><strong>Question?</strong></p> followed by <p>Answer...</p>
    const qOnlyMatch = p.match(/^<p\b[^>]*>\s*<(?:strong|b)\b[^>]*>([^<]*\?\s*)<\/(?:strong|b)>\s*<\/p>$/i);
    if (qOnlyMatch && i + 1 < pBlocks.length) {
      const q = stripHtmlTags(qOnlyMatch[1]).trim();
      const ans = pBlocks[i + 1].trim();
      if (q && ans) {
        items.push({ question: q, answer_html: ans });
        i += 2;
        continue;
      }
    }
    i++;
  }
  return items;
}

function extractFaqsAndCleanChunks(seoHtml, allowExtract = true) {
  const normalizedHtml = String(seoHtml || '')
    .replace(/href=[“”]([^“”]*)[“”]/gi, 'href="$1"')
    .trim();
  const rawChunks = splitSeoIntoRawChunks(normalizedHtml);
  if (!allowExtract || !rawChunks.length) {
    return { proseChunks: rawChunks, faqs: { enabled: false, header: '', items: [], position: 'after_body' } };
  }

  let faqHeader = '';
  const faqItems = [];
  const consumedIndices = new Set();
  let firstFaqChunkIdx = -1;

  for (let i = 0; i < rawChunks.length; i++) {
    if (consumedIndices.has(i)) continue;
    const ch = rawChunks[i];
    const hText = (ch.heading || '').trim();

    if (FAQ_HEADING_RX.test(hText)) {
      const bodyOnly = ch.html.replace(/^<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/i, '').trim();
      const inlineItems = parseInlineFaqParagraphs(bodyOnly);

      if (inlineItems.length >= 1) {
        // Pattern 1: <h3>FAQs</h3> followed by <p><strong>Q?</strong><br>A</p>...
        if (!faqHeader) faqHeader = hText;
        if (firstFaqChunkIdx < 0) firstFaqChunkIdx = i;
        faqItems.push(...inlineItems);
        consumedIndices.add(i);
        continue;
      }

      // Pattern 2: <h2>Frequently Asked ... Questions...</h2> followed by multiple <h3>Question?</h3> sub-chunks!
      const headerLevel = ch.level || 2;
      const subItems = [];
      let j = i + 1;
      while (j < rawChunks.length) {
        const sub = rawChunks[j];
        const subHead = (sub.heading || '').trim();
        const subLvl = sub.level || 3;
        const looksLikeQuestion = /\?\s*$/.test(subHead) || /^(?:what|how|can|do|does|is|are|where|when|why|which|will|should)\b/i.test(subHead);
        // Stop if we hit a same/higher level non-question closing heading (e.g. <h2>Test Drive Today</h2>)
        if (subLvl <= headerLevel && !looksLikeQuestion) break;
        if (!looksLikeQuestion) break;

        const ansHtml = sub.html.replace(/^<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/i, '').trim();
        if (subHead && ansHtml) {
          subItems.push({ question: subHead, answer_html: ansHtml });
          j++;
        } else {
          break;
        }
      }

      if (subItems.length >= 1) {
        if (!faqHeader) faqHeader = hText;
        if (firstFaqChunkIdx < 0) firstFaqChunkIdx = i;
        faqItems.push(...subItems);
        // If the <h2> FAQ heading chunk had no intro paragraph of its own, consume it too; if it had an intro <p>, keep the intro <p> as prose!
        if (!stripHtmlTags(bodyOnly)) {
          consumedIndices.add(i);
        }
        for (let k = i + 1; k < j; k++) consumedIndices.add(k);
        continue;
      }
    }
  }

  if (faqItems.length === 0) {
    return { proseChunks: rawChunks, faqs: { enabled: false, header: '', items: [], position: 'after_body' } };
  }

  const proseChunks = rawChunks.filter((_, idx) => !consumedIndices.has(idx));
  // Determine whether FAQs sat BEFORE a closing prose chunk (like Expedition example) or at the very end!
  const hasClosingAfterFaq = rawChunks.slice(Math.max(0, firstFaqChunkIdx + 1)).some((_, offset) => {
    const origIdx = firstFaqChunkIdx + 1 + offset;
    return !consumedIndices.has(origIdx);
  });

  return {
    proseChunks,
    faqs: {
      enabled: true,
      header: faqHeader || 'FAQs',
      schema_enabled: true,
      position: hasClosingAfterFaq && proseChunks.length >= 2 ? 'before_closing' : 'after_all_content',
      items: faqItems
    }
  };
}

function buildSeoBlocksAndSections(seoHtml, layoutId, criteria = {}, faqOptions = {}) {
  const cleanHtml = String(seoHtml || '').trim();
  const allowFaqAccordion = faqOptions.enableFaqs !== false;
  const { proseChunks, faqs } = extractFaqsAndCleanChunks(cleanHtml, allowFaqAccordion);

  if (faqOptions.customHeader && faqs.enabled) {
    faqs.header = faqOptions.customHeader;
  }

  if (!cleanHtml) {
    return {
      seoBlocks: [],
      dynamicSections: null,
      faqs
    };
  }

  // Non-image layouts keep remaining prose SEO HTML together in a single Content Centered widget (+ Empty if FAQs enabled!)
  if (layoutId !== 'srp_standard_with_images') {
    const combinedProseHtml = proseChunks.map(c => c.html).join('\n\n').trim();
    const seoBlocks = combinedProseHtml
      ? [{
          index: 0,
          role: 'full',
          role_label: 'Bloque Completo',
          section: 'Content Centered',
          heading: 'SEO Content Completo',
          html: combinedProseHtml,
          needs_image: false,
          tags: [],
          selected_image: null,
          matched_tags: [],
          alternatives: []
        }]
      : [];

    let dynamicSections = null;
    if (faqs.enabled) {
      const baseSecs = [...(LAYOUT_PRESETS[layoutId]?.sections || ['Content Centered'])];
      // If pure FAQ page (0 prose blocks), replace Content Centered with Empty; otherwise insert Empty right after Content Centered!
      const ccIdx = baseSecs.findIndex(s => /^Content Centered$/i.test(s));
      if (!seoBlocks.length && ccIdx >= 0) {
        baseSecs.splice(ccIdx, 1, 'Empty');
      } else if (ccIdx >= 0) {
        baseSecs.splice(ccIdx + 1, 0, 'Empty');
      } else {
        baseSecs.push('Empty');
      }
      dynamicSections = baseSecs;
    }

    return {
      seoBlocks,
      dynamicSections,
      faqs
    };
  }

  // Dynamic "SRP Standard w/ Images" layout!
  const chunks = proseChunks;
  const usedUrls = new Set();
  const seoBlocks = [];

  if (chunks.length === 0) {
    // Pure FAQ page (like Example 2: Service FAQs with 0 prose blocks)
  } else if (chunks.length === 1) {
    seoBlocks.push({
      index: 0,
      role: 'intro',
      role_label: 'Intro (Único párrafo)',
      section: 'Content Centered',
      heading: chunks[0].heading,
      html: chunks[0].html,
      needs_image: false,
      tags: extractThreeBlockTags(chunks[0].heading, chunks[0].html, criteria),
      selected_image: null,
      matched_tags: [],
      alternatives: []
    });
  } else if (chunks.length === 2) {
    seoBlocks.push({
      index: 0,
      role: 'intro',
      role_label: 'Intro (1er Content Centered)',
      section: 'Content Centered',
      heading: chunks[0].heading,
      html: chunks[0].html,
      needs_image: false,
      tags: extractThreeBlockTags(chunks[0].heading, chunks[0].html, criteria),
      selected_image: null,
      matched_tags: [],
      alternatives: []
    });
    seoBlocks.push({
      index: 1,
      role: 'closing',
      role_label: 'Cierre (Último Content Centered)',
      section: 'Content Centered',
      heading: chunks[1].heading,
      html: chunks[1].html,
      needs_image: false,
      tags: extractThreeBlockTags(chunks[1].heading, chunks[1].html, criteria),
      selected_image: null,
      matched_tags: [],
      alternatives: []
    });
  } else {
    // 3+ chunks: [0] = Intro (Content Centered), [1..N-2] = Body alternating Left/Right, [N-1] = Closing (Content Centered)
    seoBlocks.push({
      index: 0,
      role: 'intro',
      role_label: 'Intro (1er Content Centered)',
      section: 'Content Centered',
      heading: chunks[0].heading,
      html: chunks[0].html,
      needs_image: false,
      tags: extractThreeBlockTags(chunks[0].heading, chunks[0].html, criteria),
      selected_image: null,
      matched_tags: [],
      alternatives: []
    });

    const bodyChunks = chunks.slice(1, chunks.length - 1);
    bodyChunks.forEach((ch, bIdx) => {
      const secName = bIdx % 2 === 0 ? 'Content w/ Image Left' : 'Content w/ Image Right';
      const threeTags = extractThreeBlockTags(ch.heading, ch.html, criteria);
      const imgMatch = matchImageForSeoBlock(threeTags, criteria, usedUrls);
      seoBlocks.push({
        index: bIdx + 1,
        role: 'body',
        role_label: `Cuerpo #${bIdx + 1} (${secName})`,
        section: secName,
        heading: ch.heading,
        html: ch.html,
        needs_image: true,
        tags: threeTags,
        selected_image: imgMatch.selected,
        matched_tags: imgMatch.matched_tags,
        alternatives: imgMatch.alternatives
      });
    });

    const lastChunk = chunks[chunks.length - 1];
    seoBlocks.push({
      index: chunks.length - 1,
      role: 'closing',
      role_label: 'Cierre (Último Content Centered)',
      section: 'Content Centered',
      heading: lastChunk.heading,
      html: lastChunk.html,
      needs_image: false,
      tags: extractThreeBlockTags(lastChunk.heading, lastChunk.html, criteria),
      selected_image: null,
      matched_tags: [],
      alternatives: []
    });
  }

  const contentSectionNames = seoBlocks.map(b => b.section);
  if (faqs.enabled) {
    if (faqs.position === 'before_closing' && contentSectionNames.length >= 2) {
      contentSectionNames.splice(contentSectionNames.length - 1, 0, 'Empty');
    } else {
      contentSectionNames.push('Empty');
    }
  }

  const dynamicSections = [
    'Inventory Search Results',
    ...contentSectionNames,
    'Lead Form',
    'Contact and Map'
  ];

  return { seoBlocks, dynamicSections, faqs };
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

  // Only filter Cox inventory by Year (Year Floor / Year Cap + year in config slug) when explicitly required,
  // e.g. "Remaining 2026 Vehicles", "Leftover 2025", "Clearance 2025", "2026 only".
  // Standard "New 2026 Ford F-350" requests should include ALL New F-350s regardless of model year!
  const explicitYearFilterRx = /\b(?:remaining|leftover|clearance|clearout|closeout|last\s+chance|model\s+year\s+202\d|202\d\s+(?:only|models?\s+only|vehicles?\s+only)|only\s+202\d|filter\s+by\s+year)\b/i;
  const filterInventoryByYear = Boolean(vehicleYear && explicitYearFilterRx.test(primaryLower));

  const sourceConfig = condition === 'Used' ? 'used' : (condition === 'Certified' ? 'certified' : 'new');
  const slugParts = [sourceConfig];
  if (filterInventoryByYear) slugParts.push(vehicleYear);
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
  const hasSpecificFilters = Boolean(make || model || trim || fuelTypes.length || bodyStyle || maxPrice || filterInventoryByYear);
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
      year: filterInventoryByYear ? vehicleYear : '',
      max_price: maxPrice ? String(maxPrice) : ''
    }
  };
  reasoning.push(`Inventory Config ID generado: "${generatedConfigName}" (origen: "${sourceConfig}" → Composer: "${autoConfigId}"${filterInventoryByYear ? ` · Año estricto: ${vehicleYear}` : ' · Sin filtro de año'}).`);

  // 13. Media Library Folder Path
  const folderTitle = title || [condition !== 'General' ? condition : '', vehicleYear || '', make || '', model || '', fuelTypeDisplay || ''].filter(Boolean).join(' ') || 'Landing Page';
  const mediaLibraryFolder = `Managed Services › ${mediaLibraryYear} › Landing Pages › ${folderTitle}`;

  // 13. Image Bank Search
  const matchedImages = searchImageBank({ make, model, year: vehicleYear, condition, bodyStyle, fuelTypes, siteId: (input.site_id || '').trim().toLowerCase(), limit: 12 });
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

  // Resolve Layout Preset + Dynamic SEO Block Splitting (for "SRP Standard w/ Images")
  const layoutId = input.layout_id && LAYOUT_PRESETS[input.layout_id]
    ? input.layout_id
    : 'srp_basic_1_no_images';

  const blockCriteria = {
    condition,
    year: vehicleYear,
    make,
    model,
    trim,
    fuel_type: fuelTypeDisplay,
    body_style: bodyStyle
  };
  // Check if ticket explicitly prohibits accordion style ("*NOT accordion style", "without accordion", "no accordion")
  const prohibitsAccordion = /\b(?:not|no|without|sin)\s+accordion\b/i.test(instructions);
  const enableFaqAccordion = input.enable_faqs !== undefined ? Boolean(input.enable_faqs) : !prohibitsAccordion;

  const { seoBlocks, dynamicSections, faqs } = buildSeoBlocksAndSections(seoContent, layoutId, blockCriteria, {
    enableFaqs: enableFaqAccordion,
    customHeader: (input.faq_header || '').trim()
  });

  const layout = {
    ...LAYOUT_PRESETS[layoutId],
    sections: Array.isArray(input.layout_sections) && input.layout_sections.length
      ? [...input.layout_sections]
      : (dynamicSections ? [...dynamicSections] : [...LAYOUT_PRESETS[layoutId].sections])
  };

  // Optional Breadcrumbs (ONLY when explicitly requested via checkbox or instructions!)
  const wantsBreadcrumbsByText = /\b(?:add|include|with|con|añadir|agregar)\s+breadcrumbs?\b|\bbreadcrumbs?\b/i.test(instructions);
  const breadcrumbsEnabled = input.add_breadcrumbs === true || (input.add_breadcrumbs !== false && wantsBreadcrumbsByText);
  const wantsThreeLevels = Number(input.breadcrumb_levels) === 3 || /\b(?:3|tres|three)[\s-]*(?:niveles?|levels?)\b/i.test(instructions);
  const breadcrumbLevels = wantsThreeLevels ? 3 : 2;
  const breadcrumbItems = buildBreadcrumbItems({
    condition,
    make,
    model,
    trim,
    fuelTypes,
    bodyStyle,
    title: title || folderTitle,
    path: finalPath,
    levels: breadcrumbLevels
  });
  const customBreadcrumbHtml = String(input.breadcrumb_html || '').trim();
  const breadcrumbHtml = breadcrumbsEnabled
    ? (customBreadcrumbHtml || generateBreadcrumbHtml(breadcrumbItems))
    : '';

  if (breadcrumbsEnabled) {
    // Insert "Raw HTML Content" right BEFORE "Inventory Search Results" (or at index 0 if no inventory section)
    const alreadyHasRaw = layout.sections.some(s => /^Raw HTML Content$/i.test(s));
    if (!alreadyHasRaw) {
      const invIdx = layout.sections.findIndex(s => /inventory/i.test(s));
      if (invIdx >= 0) layout.sections.splice(invIdx, 0, 'Raw HTML Content');
      else layout.sections.unshift('Raw HTML Content');
    }
    reasoning.push(`Breadcrumbs activados (${breadcrumbItems.map(i => i.name).join(' > ')}): se insertará "Raw HTML Content" antes de Inventory.`);
  }

  if (layoutId === 'srp_standard_with_images' && seoBlocks.length > 0) {
    const bodyBlocks = seoBlocks.filter(b => b.role === 'body');
    const matchedBodyCount = bodyBlocks.filter(b => b.selected_image).length;
    reasoning.push(
      `Layout dinámico "${layout.name}": SEO dividido en ${seoBlocks.length} bloques (1 Intro + ${bodyBlocks.length} bloques intercalados Left/Right + ${seoBlocks.some(b => b.role === 'closing') ? '1 Cierre' : '0 Cierre'}) → ${layout.sections.length} sections totales.`
    );
    reasoning.push(
      `Selección de imágenes por bloque (3 tags): ${matchedBodyCount}/${bodyBlocks.length} bloques Content w/ Image emparejados con fotos únicas.`
    );
  } else {
    reasoning.push(`Layout seleccionado: "${layout.name}" (${layout.sections.length} sections en orden).`);
  }

  if (faqs && faqs.enabled) {
    reasoning.push(
      `FAQs detectados (${faqs.items.length} preguntas · Header: "${faqs.header}"): se añadirá sección "Empty" + widget "Accordion Content" con Schema = true.`
    );
  }

  const executionSteps = [
    { step: 1, action: 'open_add_page', label: 'Abrir "Add Page" → "Create New Page"' },
    { step: 2, action: 'fill_page_info', label: `Llenar Title ("${title || folderTitle}") y Path ("${finalPath}") en todos los idiomas (EN/ES/FR)` },
    { step: 3, action: 'set_sitemaps', label: `Configurar Sitemaps (HTML: ${input.add_html_sitemap !== false ? 'Sí' : 'No'}, XML: ${input.add_xml_sitemap !== false ? 'Sí' : 'No'})` },
    { step: 4, action: 'create_page', label: 'Crear página en Composer y cargar canvas' },
    { step: 5, action: 'apply_layout', label: `Aplicar Layout "${layout.name}" (${layout.sections.length} sections): ${layout.sections.map((s, i) => `${i + 1}) ${s}`).join(' → ')}` }
  ];
  if (seoContent || breadcrumbsEnabled || (faqs && faqs.enabled)) {
    const bcPrefix = breadcrumbsEnabled ? 'Insertar Breadcrumbs en "Raw HTML Content" + ' : '';
    const faqSuffix = (faqs && faqs.enabled)
      ? ` + Arrastrar "Accordion Content" a "Empty", llenar ${faqs.items.length} FAQs, Header ("${faqs.header}") y Schema = true`
      : '';
    if (seoBlocks.length > 1) {
      executionSteps.push({
        step: 6,
        action: 'inject_html_blocks',
        label: `${bcPrefix}Inyectar ${seoBlocks.length} fragmentos de SEO HTML en orden (Intro → ${seoBlocks.filter(b => b.role === 'body').length} Content w/ Image Left/Right + widgetHeading BLANK → Cierre)${faqSuffix}`
      });
    } else if (seoBlocks.length === 1) {
      executionSteps.push({ step: 6, action: 'inject_html', label: `${bcPrefix}Abrir ícono HTML de "Content Centered", inyectar bloque SEO y guardar${faqSuffix}` });
    } else if (faqs && faqs.enabled) {
      executionSteps.push({ step: 6, action: 'inject_faqs_only', label: `${bcPrefix}Configurar widget "Accordion Content" en sección "Empty" (${faqs.items.length} preguntas, Header "${faqs.header}", Schema = true)` });
    }
  }
  const imgBlocksCount = seoBlocks.filter(b => b.needs_image && b.selected_image && b.selected_image.url).length;
  if (imgBlocksCount > 0) {
    executionSteps.push({
      step: 7,
      action: 'inject_images',
      label: `Abrir "Edit Page" lateral → asignar ${imgBlocksCount} imagen(es) en backgroundImageUrl (y backgroundSize = "contain" solo en Jellybeans) → Save`
    });
  }
  if (layout.sections.some(s => /inventory/i.test(s))) {
    executionSteps.push({
      step: 8,
      action: 'configure_and_assign_inventory',
      label: `Crear/Actualizar filtro "${inventoryConfig.config_name}" (copiando de "${inventoryConfig.source_config}") y asignar "${inventoryConfig.auto_config_id}" en Edit Hidden Preferences → ws-inv-data + refresco final Ctrl+P`
    });
  }

  const blockAssignedUrls = seoBlocks
    .filter(b => b.selected_image && b.selected_image.url)
    .map(b => b.selected_image.url);
  const defaultSelectedImages = blockAssignedUrls.length > 0
    ? blockAssignedUrls
    : matchedImages.slice(0, 3).map(img => img.url);

  return {
    id: input.id || `PLAN-${Date.now()}`,
    case_id: caseId,
    site_id: (input.site_id || '').trim().toLowerCase(),
    created_at: new Date().toISOString(),
    processor: 'qa_knowledge_engine',
    status: 'processed',
    layout,
    seo_blocks: seoBlocks,
    faqs: faqs || { enabled: false, header: '', items: [] },
    breadcrumbs: {
      enabled: breadcrumbsEnabled,
      levels: breadcrumbLevels,
      items: breadcrumbItems,
      html: breadcrumbHtml
    },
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
    selected_images: defaultSelectedImages,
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

  if (pathname === '/api/rag/inventory' && req.method === 'GET') {
    const q = url.searchParams.get('q') || '';
    const ragPayload = queryInventoryRag(q, Number(url.searchParams.get('limit') || 4));
    return res.status(200).json({ success: true, rag: ragPayload });
  }

  return res.status(404).json({ success: false, error: `Unknown endpoint: ${pathname}` });
};
