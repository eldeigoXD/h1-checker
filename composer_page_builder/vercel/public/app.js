let currentPlan = null;
let selectedImageUrls = new Set();
let pcCheckTimer = null;

function stopPcCheck() {
  if (pcCheckTimer) {
    clearInterval(pcCheckTimer);
    pcCheckTimer = null;
  }
}

function startPcCheck(planId) {
  stopPcCheck();
  let ticks = 0;
  pcCheckTimer = setInterval(async () => {
    ticks++;
    if (ticks > 60 || !currentPlan || currentPlan.id !== planId) {
      stopPcCheck();
      return;
    }
    try {
      const resp = await fetch(`/api/plan/status?id=${encodeURIComponent(planId)}`, { cache: 'no-store' });
      const data = await resp.json();
      if (data.success && data.plan && (data.plan.processor === 'home_pc_ollama' || data.plan.processor === 'home_pc_qa_ollama')) {
        stopPcCheck();
        renderPlan(data.plan);
        showToast('🤖 ¡Refinado automáticamente con tu QA Engine + Ollama en PC!', true);
      }
    } catch (e) {}
  }, 3000);
}

const $ = (id) => document.getElementById(id);

function showToast(msg, ok = true) {
  const t = $('status-toast');
  t.textContent = msg;
  t.className = `toast ${ok ? 'ok' : 'err'}`;
}

async function loadHealth() {
  try {
    const r = await fetch('/api/health');
    const data = await r.json();
    if (data.ok) {
      $('bank-count-badge').textContent = `🖼️ Image Bank: ${data.image_bank_count.toLocaleString()} fotos`;
      if (data.has_ready_plan) {
        $('ready-status-badge').textContent = '✅ Plan listo para VDI';
        $('ready-status-badge').className = 'pill pill-success';
      }
    }
  } catch (e) {
    $('bank-count-badge').textContent = '⚠️ API desconectada';
  }
}

function renderPlan(plan) {
  currentPlan = plan;
  selectedImageUrls = new Set(plan.selected_images || []);

  $('empty-state').classList.add('hidden');
  $('analysis-results').classList.remove('hidden');
  $('btn-execute').disabled = false;

  // Processor badge + top PC refresh button
  const pBadge = $('processor-badge');
  const topRefreshBtn = $('btn-refresh-pc-top');
  if (plan.processor === 'home_pc_ollama' || plan.processor === 'home_pc_qa_ollama') {
    pBadge.textContent = '🤖 QA Engine + Ollama (Tu PC)';
    pBadge.className = 'pill pill-success';
    if (topRefreshBtn) topRefreshBtn.classList.add('hidden');
    stopPcCheck();
  } else if (plan.pc_enrichment_status === 'waiting_pc') {
    pBadge.textContent = '⏳ Esperando PC (corre el .bat)';
    pBadge.className = 'pill pill-warning';
    if (topRefreshBtn) topRefreshBtn.classList.remove('hidden');
    $('btn-refresh-pc').classList.remove('hidden');
    startPcCheck(plan.id);
  } else {
    pBadge.textContent = '⚡ QA Knowledge Engine (425 modelos)';
    pBadge.className = 'pill pill-info';
    if (topRefreshBtn) topRefreshBtn.classList.add('hidden');
    stopPcCheck();
  }

  // Fill suggested path if user left it empty
  if (!$('in-path').value.trim() && plan.page?.path) {
    $('in-path').value = plan.page.path;
  }

  const c = plan.criteria || {};

  // Tags
  const tagsWrap = $('tags-container');
  tagsWrap.innerHTML = '';
  const tags = c.tags && c.tags.length ? c.tags : ['General Landing Page'];
  tags.forEach(tag => {
    const span = document.createElement('span');
    span.className = 'tag-chip';
    span.textContent = tag;
    tagsWrap.appendChild(span);
  });

  $('crit-condition').textContent = c.condition || 'General';
  $('crit-year').textContent = c.year || `Default (${c.media_library_year || '2026'})`;
  $('crit-make').textContent = c.make || '—';
  $('crit-model').textContent = c.model || '—';
  if ($('crit-fuel')) $('crit-fuel').textContent = c.fuel_type || '—';
  $('crit-body').textContent = c.body_style || '—';
  $('crit-price').textContent = c.max_price ? `Under $${Number(c.max_price).toLocaleString('en-US')}` : '—';

  $('crit-inventory-url').textContent = c.inventory_filter_url || '—';
  $('crit-media-folder').textContent = c.media_library_folder || '—';

  // Cox Inventory Config block
  const invCfg = plan.inventory_config || {};
  if ($('crit-inv-config-name')) {
    $('crit-inv-config-name').value = invCfg.config_name || '';
  }
  if ($('crit-auto-config-id')) {
    $('crit-auto-config-id').value = invCfg.auto_config_id || (invCfg.config_name ? `auto-${invCfg.config_name}` : '');
  }
  if ($('crit-sticky-summary')) {
    const sf = invCfg.sticky_filters || {};
    const parts = [
      `Patrón base: "${invCfg.source_config || 'new'}" (${invCfg.classification_type || 'New'})`,
      sf.make ? `Sticky Makes: ${sf.make}` : null,
      sf.model ? `Sticky Models: ${sf.model}` : null,
      sf.trim ? `Sticky Trims: ${sf.trim}` : null,
      sf.body_style ? `Sticky Body Styles: ${sf.body_style}` : null,
      sf.fuel_type ? `Sticky Fuel Types: ${sf.fuel_type}` : null,
      sf.max_price ? `Price Cap: $${Number(sf.max_price).toLocaleString('en-US')}` : null
    ].filter(Boolean);
    $('crit-sticky-summary').textContent = parts.join('  •  ');
  }

  // Layout & ordered sections
  const lay = plan.layout || { name: 'SRP Basic 1/No images', sections: ['Inventory Search Results', 'Content Centered', 'Lead Form', 'Contact and Map'] };
  if ($('crit-layout-name')) $('crit-layout-name').textContent = `${lay.name} (${(lay.sections || []).length} sections)`;
  if ($('in-layout') && lay.id) $('in-layout').value = lay.id;
  const layWrap = $('layout-sections-wrap');
  if (layWrap) {
    layWrap.innerHTML = '';
    (lay.sections || []).forEach((sec, idx) => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      const isImgSec = /Image Left|Image Right/i.test(sec);
      chip.style.background = isImgSec ? 'rgba(59, 130, 246, 0.2)' : 'rgba(16, 185, 129, 0.16)';
      chip.style.borderColor = isImgSec ? 'rgba(96, 165, 250, 0.55)' : 'rgba(16, 185, 129, 0.48)';
      chip.style.color = isImgSec ? '#dbeafe' : '#d1fae5';
      chip.textContent = `${idx + 1}. ${sec}`;
      layWrap.appendChild(chip);
    });
  }

  // Optional Breadcrumbs preview & editable HTML
  const bc = plan.breadcrumbs || {};
  const bcCard = $('breadcrumbs-card');
  if (bcCard) {
    if (bc.enabled && bc.html) {
      bcCard.classList.remove('hidden');
      if ($('cb-add-breadcrumbs')) $('cb-add-breadcrumbs').checked = true;
      if ($('in-bc-levels') && bc.levels) $('in-bc-levels').value = String(bc.levels);
      if ($('crit-bc-preview')) $('crit-bc-preview').textContent = (bc.items || []).map(i => i.name).join(' > ');
      if ($('crit-breadcrumb-html')) $('crit-breadcrumb-html').value = bc.html;
    } else {
      bcCard.classList.add('hidden');
      if ($('crit-breadcrumb-html')) $('crit-breadcrumb-html').value = '';
    }
  }

  // Per-Block SEO & 3-Tag Image Matcher Panel
  renderSeoBlocks(plan.seo_blocks || []);

  // Extracted FAQs Accordion Panel
  renderFaqsPanel(plan.faqs);

  // Reasoning
  const rList = $('reasoning-list');
  rList.innerHTML = '';
  (c.reasoning || []).forEach(line => {
    const li = document.createElement('li');
    li.textContent = line;
    rList.appendChild(li);
  });

  // Images
  const imgs = plan.matched_images || [];
  $('img-match-count').textContent = imgs.length;
  renderImagesGrid(imgs);

  // Steps preview
  const sList = $('steps-preview');
  sList.innerHTML = '';
  (plan.execution_steps || []).forEach(s => {
    const li = document.createElement('li');
    li.textContent = s.label;
    sList.appendChild(li);
  });

  if (plan.status === 'ready_for_vdi') {
    $('ready-banner').classList.remove('hidden');
    $('ready-status-badge').textContent = '✅ Plan listo para VDI';
    $('ready-status-badge').className = 'pill pill-success';
  } else {
    $('ready-banner').classList.add('hidden');
  }
}

function stripHtmlPreview(html) {
  return String(html || '')
    .replace(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatSourceBadge(src) {
  if (src === 'dbcreative') {
    return '<span style="position:absolute;top:5px;left:5px;background:rgba(16,185,129,0.92);color:#fff;font-size:0.62rem;font-weight:700;padding:0.08rem 0.34rem;border-radius:4px;">DBCreative</span>';
  }
  if (src === 'jellybean') {
    return '<span style="position:absolute;top:5px;left:5px;background:rgba(245,158,11,0.9);color:#111827;font-size:0.62rem;font-weight:700;padding:0.08rem 0.34rem;border-radius:4px;">Jellybean</span>';
  }
  return '<span style="position:absolute;top:5px;left:5px;background:rgba(59,130,246,0.88);color:#fff;font-size:0.62rem;font-weight:700;padding:0.08rem 0.34rem;border-radius:4px;">ID</span>';
}

function renderSeoBlocks(blocks) {
  const panel = $('seo-blocks-panel');
  const list = $('seo-blocks-list');
  if (!panel || !list) return;

  if (!Array.isArray(blocks) || blocks.length <= 1) {
    panel.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  panel.classList.remove('hidden');
  list.innerHTML = '';

  blocks.forEach((blk, bIdx) => {
    const card = document.createElement('div');
    const roleCls = blk.role === 'body' ? 'is-body' : (blk.role === 'closing' ? 'is-closing' : 'is-intro');
    card.className = `seo-block-card ${roleCls}`;

    const snippet = stripHtmlPreview(blk.html).slice(0, 145);
    const matchedSet = new Set((blk.matched_tags || []).map(t => String(t).toLowerCase()));
    const tagsHtml = (blk.tags || []).map(t => {
      const isMatch = blk.needs_image && matchedSet.has(String(t).toLowerCase());
      return `<span class="tag-mini ${isMatch ? 'matched' : ''}" title="${isMatch ? 'Coincide con la imagen elegida' : 'Etiqueta representativa del bloque'}">${isMatch ? '✓ ' : '#'}${escapeHtml(t)}</span>`;
    }).join('');

    const leftDiv = document.createElement('div');
    leftDiv.innerHTML = `
      <div class="seo-block-sec">Bloque ${bIdx + 1}/${blocks.length} · ${escapeHtml(blk.role_label || blk.section)}</div>
      <div class="seo-block-heading">${escapeHtml(blk.heading || blk.section)}</div>
      <div class="seo-block-snippet">${escapeHtml(snippet)}${snippet.length >= 145 ? '…' : ''}</div>
      <div class="seo-block-tags">${tagsHtml}</div>
    `;
    card.appendChild(leftDiv);

    if (blk.needs_image) {
      const imgBox = document.createElement('div');
      imgBox.className = 'seo-block-img-box';
      const sel = blk.selected_image;
      const alts = Array.isArray(blk.alternatives) ? blk.alternatives : [];

      if (sel && sel.url) {
        const curAltIdx = Math.max(0, alts.findIndex(a => a.url === sel.url));
        const label = [sel.year, sel.make, sel.model || sel.category].filter(Boolean).join(' ');
        imgBox.style.position = 'relative';
        imgBox.innerHTML = `
          ${formatSourceBadge(sel.source)}
          <img src="${escapeHtml(sel.url)}" alt="${escapeHtml(label)}" loading="lazy" title="${escapeHtml(sel.section_title || label)} • Fuente: ${escapeHtml(sel.source || 'id')} • Tags imagen: ${escapeHtml((sel.image_tags || []).join(', '))}" />
          <div class="seo-block-img-caption" title="${escapeHtml(label)} (${escapeHtml(sel.category || '')})">${escapeHtml(label)}</div>
        `;
        if (alts.length > 1) {
          const swapBtn = document.createElement('button');
          swapBtn.type = 'button';
          swapBtn.className = 'swap-img-btn';
          swapBtn.textContent = `🔄 Otra foto (${curAltIdx + 1}/${alts.length})`;
          swapBtn.addEventListener('click', () => {
            const nextImg = alts[(curAltIdx + 1) % alts.length];
            if (blk.selected_image && blk.selected_image.url) {
              selectedImageUrls.delete(blk.selected_image.url);
            }
            blk.selected_image = nextImg;
            blk.matched_tags = nextImg.matched_tags || blk.matched_tags;
            selectedImageUrls.add(nextImg.url);
            if (currentPlan) {
              currentPlan.selected_images = Array.from(selectedImageUrls);
            }
            renderSeoBlocks(blocks);
            renderImagesGrid(currentPlan ? (currentPlan.matched_images || []) : []);
          });
          imgBox.appendChild(swapBtn);
        }
      } else {
        imgBox.innerHTML = `<div style="padding:1rem 0.4rem; font-size:0.7rem; color:#94a3b8;">Sin imagen coincidente en banco</div>`;
      }
      card.appendChild(imgBox);
    } else {
      const badgeOnly = document.createElement('div');
      badgeOnly.style.cssText = 'font-size:0.72rem; color:#6ee7b7; background:rgba(16,185,129,0.1); border:1px solid rgba(16,185,129,0.3); padding:0.35rem 0.6rem; border-radius:6px; white-space:nowrap;';
      badgeOnly.textContent = '📝 Solo Texto Centrado';
      card.appendChild(badgeOnly);
    }

    list.appendChild(card);
  });
}

function renderFaqsPanel(faqs) {
  const panel = $('faqs-panel');
  const list = $('faqs-list');
  if (!panel || !list) return;

  if (!faqs || !faqs.enabled || !Array.isArray(faqs.items) || !faqs.items.length) {
    panel.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  panel.classList.remove('hidden');
  if ($('crit-faq-count')) $('crit-faq-count').textContent = faqs.items.length;
  if ($('crit-faq-header')) $('crit-faq-header').value = faqs.header || 'FAQs';

  list.innerHTML = '';
  faqs.items.forEach((item, idx) => {
    const row = document.createElement('div');
    row.style.cssText = 'background:rgba(6,11,22,0.75); border:1px solid #283548; border-radius:6px; padding:0.45rem 0.6rem; font-size:0.76rem;';
    const ansPlain = stripHtmlPreview(item.answer_html || '').slice(0, 150);
    row.innerHTML = `
      <div style="font-weight:700; color:#e9d5ff; margin-bottom:0.15rem;">Q${idx + 1}: ${escapeHtml(item.question)}</div>
      <div style="color:#94a3b8; font-size:0.72rem;">${escapeHtml(ansPlain)}${ansPlain.length >= 150 ? '…' : ''}</div>
    `;
    list.appendChild(row);
  });
}

function renderImagesGrid(imgs) {
  const grid = $('images-grid');
  grid.innerHTML = '';
  $('img-selected-count').textContent = selectedImageUrls.size;

  if (!imgs.length) {
    grid.innerHTML = '<div style="color:#94a3b8;font-size:0.8rem;grid-column:1/-1;">No se encontraron fotos exactas en el snapshot para este criterio.</div>';
    return;
  }

  imgs.forEach(img => {
    const isSel = selectedImageUrls.has(img.url);
    const card = document.createElement('div');
    card.className = `img-card ${isSel ? 'selected' : ''}`;
    card.title = `${img.year} ${img.make} ${img.model} (${img.category} · ${img.source || 'id'})`;
    card.innerHTML = `
      ${formatSourceBadge(img.source)}
      ${isSel ? '<span class="img-check">✓</span>' : ''}
      <img src="${img.url}" alt="${img.make} ${img.model}" loading="lazy" />
      <div class="img-meta">${[img.year, img.make, img.model || img.category].filter(Boolean).join(' ')}</div>
    `;
    card.addEventListener('click', () => {
      if (selectedImageUrls.has(img.url)) selectedImageUrls.delete(img.url);
      else selectedImageUrls.add(img.url);
      if (currentPlan) {
        currentPlan.selected_images = Array.from(selectedImageUrls);
      }
      renderImagesGrid(imgs);
    });
    grid.appendChild(card);
  });
}

// BOTÓN 1: Procesar Info
async function processInfo() {
  const title = $('in-title').value.trim();
  const path = $('in-path').value.trim();
  if (!title && !path) {
    showToast('Ingresa al menos el Page Title o el Path para procesar.', false);
    return;
  }

  const btn = $('btn-process');
  btn.disabled = true;
  btn.innerHTML = '<span>⏳</span> Procesando...';

  try {
    const payload = {
      case_id: $('in-case-id').value.trim(),
      site_id: $('in-site-id') ? $('in-site-id').value.trim().toLowerCase() : '',
      title,
      path,
      layout_id: $('in-layout') ? $('in-layout').value : 'srp_basic_1_no_images',
      instructions: $('in-instructions').value.trim(),
      seo_content: $('in-seo').value.trim(),
      add_html_sitemap: $('cb-html-sm').checked,
      add_xml_sitemap: $('cb-xml-sm').checked,
      enable_faqs: $('cb-enable-faqs') ? $('cb-enable-faqs').checked : true,
      add_breadcrumbs: $('cb-add-breadcrumbs') ? $('cb-add-breadcrumbs').checked : false,
      breadcrumb_levels: $('in-bc-levels') ? Number($('in-bc-levels').value || 2) : 2,
      queue_for_pc: $('cb-queue-pc').checked
    };

    const resp = await fetch('/api/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await resp.json();
    if (!data.success) throw new Error(data.error || 'Error al procesar');

    renderPlan(data.plan);
    showToast('✅ Info procesada. Revisa etiquetas e imágenes y presiona "2. Ejecutar / Enviar a VDI".', true);
  } catch (err) {
    showToast(`❌ Error: ${err.message}`, false);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<span>🧠</span> 1. Procesar Info';
  }
}

// BOTÓN 2: Enviar / Ejecutar en VDI
async function sendToVdi() {
  if (!currentPlan) {
    showToast('Primero haz clic en "1. Procesar Info".', false);
    return;
  }

  // Sync latest form values & selected images & edited inventory config name into currentPlan before publishing
  currentPlan.site_id = $('in-site-id') ? $('in-site-id').value.trim().toLowerCase() : (currentPlan.site_id || '');
  currentPlan.page.title = $('in-title').value.trim() || currentPlan.page.title;
  currentPlan.page.path = $('in-path').value.trim() || currentPlan.page.path;
  currentPlan.page.seo_content = $('in-seo').value.trim();
  currentPlan.page.add_html_sitemap = $('cb-html-sm').checked;
  currentPlan.page.add_xml_sitemap = $('cb-xml-sm').checked;
  if (currentPlan.faqs && currentPlan.faqs.enabled && $('crit-faq-header')) {
    const editedFaqHdr = $('crit-faq-header').value.trim();
    if (editedFaqHdr) currentPlan.faqs.header = editedFaqHdr;
  }
  if (currentPlan.breadcrumbs && $('crit-breadcrumb-html')) {
    const editedBc = $('crit-breadcrumb-html').value.trim();
    if (currentPlan.breadcrumbs.enabled && editedBc) {
      currentPlan.breadcrumbs.html = editedBc;
    }
  }
  currentPlan.selected_images = Array.from(selectedImageUrls);
  if (currentPlan.inventory_config && $('crit-inv-config-name')) {
    const editedCfg = $('crit-inv-config-name').value.trim().toLowerCase().replace(/^auto-/, '');
    if (editedCfg) {
      currentPlan.inventory_config.config_name = editedCfg;
      currentPlan.inventory_config.auto_config_id = `auto-${editedCfg}`;
    }
  }

  const btn = $('btn-execute');
  btn.disabled = true;
  btn.innerHTML = '<span>⏳</span> Enviando a VDI...';

  try {
    const resp = await fetch('/api/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: currentPlan })
    });
    const data = await resp.json();
    if (!data.success) throw new Error(data.error || 'No se pudo publicar el plan');

    renderPlan(data.plan);
    showToast('🚀 ¡Listo! Abre tu Extensión 🦎 en Composer (VDI) y presiona "Traer Plan de Vercel".', true);
  } catch (err) {
    showToast(`❌ Error: ${err.message}`, false);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<span>🚀</span> 2. Ejecutar / Enviar a VDI';
  }
}

async function checkPcRefinement() {
  if (!currentPlan) return;
  try {
    const resp = await fetch(`/api/plan/status?id=${encodeURIComponent(currentPlan.id)}`);
    const data = await resp.json();
    if (data.success && data.plan) {
      renderPlan(data.plan);
      if (data.plan.processor === 'home_pc_ollama') {
        showToast('🤖 ¡Plan actualizado con el análisis de Ollama desde tu PC!', true);
      } else {
        showToast('⏳ Tu PC aún no ha ejecutado procesar_en_pc_una_vez.bat para este plan.', false);
      }
    }
  } catch (e) {
    showToast('Error consultando estado del plan.', false);
  }
}

// Demo Presets
const F350_DEMO_SEO = `<h2>New 2026 Ford F-350 Super Duty Trucks for Sale in Renton, WA</h2>

<p>If you're looking for a powerful and capable heavy-duty truck in the Renton area, your search ends happily with the new 2026 Ford F-350 Super Duty. Sound Ford in Renton, WA has an extensive selection of these impressive trucks in our <a href="/new-inventory/index.htm?reset=InventoryListing&make=Ford">new Ford inventory</a>. When you need a reliable workhorse for tough jobs in Kent, WA, the F-350 Super Duty delivers the performance, features, and versatility you want.</p>

<h3>What's New for 2026?</h3>

<p>For 2026, the Ford F-350 Super Duty gains some notable updates. On Lariat Crew Cab four-wheel drive models equipped with the mighty 7.3-liter V8 engine, a new Premium package is now available. It includes useful towing features like Pro Trailer Hitch Assist, Pro Trailer Backup Assist, and Trailer Reverse Guidance to make it easier and safer to tow heavy loads in Bellevue. Ford has also brought back the practical Super Cab Short-Box configuration. For adventurous F-350 SD owners who want to go off-road, a diesel-powered Tremor option launches for 2026.</p>

<h3>Unrivaled Performance</h3>

<p>The Ford F-350 Super Duty is engineered for tackling the most demanding jobs around Maple Valley. It has highest-in-class towing capacity, able to handle up to an incredible 38,000 pounds when properly equipped. To help make sure your F-350 SD keeps performing well, be sure to <a href="/service-appointment.htm">schedule a service appointment</a> with our service center in Renton.</p>

<h3>Versatile Bed and Premium Interior</h3>

<p>The F-350 Super Duty's spacious bed is packed with convenient features to make loading, hauling, and accessing cargo easier, like LED box lights, remote tailgate release, and stowable loading ramps. Inside the cabin, high-quality materials and comfortable seating make even the longest drives enjoyable. If a brand-new F-350 SD doesn't fit your budget, we have a wide selection of used Ford Super Duty trucks for sale near Mercer Island in our <a href="/used-inventory/index.htm">used inventory</a>.</p>

<h3>Advanced Technology</h3>

<p>Stay connected and productive on the job site with the F-350 SD's array of state-of-the-art tech. The intuitive SYNC®4 infotainment system with voice commands and an available 12.0-inch touchscreen gives you easy access to your favorite apps. You can also add wireless device charging to keep your smartphone powered up and a Wi-Fi hotspot to get work done around Issaquah. If you've found the right F-350 Super Duty, get pre-approved for financing quickly and securely with our simple online <a href="/financing/application-renton-wa.htm">financing application</a>.</p>

<h3>Test Drive a New 2026 F-350 Super Duty in Renton, WA</h3>

<p>Come experience the immense capability and refined interior of the new 2026 Ford F-350 Super Duty at our Renton, WA dealership, just minutes from Seattle. We've been the #1 Ford dealership in Washington for the last 50 years, so we offer resources and heavy-duty truck experience that other dealers can't match. Contact us today or stop by our showroom to schedule a test drive of your ideal F-350 Super Duty truck.</p>`;

const EXPEDITION_FAQS_DEMO_SEO = `<h2>2027 Ford Expedition for Sale in Angola, IN</h2>
<p>Harold Ford is proud to offer the 2027 Ford Expedition to drivers throughout the region. This full-size SUV continues to deliver exceptional capability and comfort for families and adventurers alike. Whether you need room for seven or eight passengers or substantial cargo space, the Expedition stands ready to exceed your expectations.</p>
<h3>What’s New for 2027</h3>
<p>The Expedition receives notable enhancements for the model year that elevate the driving experience. Drivers will appreciate the refined technology suite and improved interior appointments. The available BlueCruise hands-free highway driving system now covers 97-percent of controlled access highways across the country.</p>
<p>Ford has also introduced new wheel options and appearance packages to help customize your Expedition. The 30th anniversary appearance package celebrates three decades of this iconic nameplate with unique styling elements. Shoppers from Fremont, IN, will find these updates make the Expedition more appealing than ever.</p>
<h3>Performance</h3>
<p>Under the hood, the Expedition features a 3.5-liter six-cylinder twin-turbocharged EcoBoost engine paired with a 10-speed automatic transmission with SelectShift capability. Standard models produce 400 horsepower while the high-output version delivers an impressive 440 horsepower. Buyers can choose between rear-wheel drive and part-time and full-time four-wheel drive configurations.</p>
<p>The Tremor trim comes exclusively with four-wheel drive and includes a 3.73 electronic-locking axle for enhanced off-road capability. Families near Coldwater, IN, will appreciate the heavy-duty trailer tow package available across multiple trims. The integrated trailer brake controller and trailer sway control make towing confident and secure.</p>
<h3>Design</h3>
<p>The Expedition showcases a commanding presence with its bold exterior styling. Available wheel sizes range from 18 inches up to 24 inches, depending on trim selection. The Platinum trim features chrome accents and available signature grille lighting for a distinguished appearance.</p>
<p>Inside, premium materials create an inviting atmosphere for all passengers. Drivers near LaGrange, IN, will enjoy heated and ventilated leather-trimmed front captain’s chairs on upper trims. The King Ranch trim features exclusive premium Del Rio leather seating with distinctive styling.</p>
<h3>Technology</h3>
<p>The Ford Digital Experience brings a 24-inch panoramic display and 13.2-inch center display to the cabin. Embedded Google Maps, Google Assistant, and Google Play Store integration keep you connected. Wireless Apple CarPlay and Android Auto compatibility comes standard across the lineup.</p>
<p>Available B&O sound systems from Bang and Olufsen deliver exceptional audio quality with up to 22 speakers. Shoppers from Hamilton, IN, will appreciate the wireless charging pad and over-the-air software updates. The configurable widgets display trip information, weather, and fuel economy data.</p>
<h3>Safety</h3>
<p>Ford Co-Pilot360 Assist 2.0 provides comprehensive driver assistance features. The aerial view camera system and front and rear parking sensors make maneuvering easier. Adaptive cruise control with stop-and-go functionality reduces fatigue during long drives.</p>
<p>Additional safety features include collision mitigation, blind spot information system with trailer tow coverage, and reverse brake assist. Lane-keeping assist and lane departure warning help maintain proper positioning. The safety canopy system provides curtain airbags for first, second, and third row passengers.</p>
<h3>Trims</h3>
<ul><li><strong>XL:</strong> Entry-level trim with cloth seating, 18-inch wheels, and essential technology features for five passengers.</li>
<li><strong>Active:</strong> Adds all-terrain tires, Ford Co-Pilot360 Assist 2.0 with lane centering, and seating for eight.</li>
<li><strong>Tremor:</strong> Off-road-focused trim with a high-output engine, electronic-locking axle, and panoramic vista roof.</li>
<li><strong>King Ranch:</strong> Luxury trim, featuring premium Del Rio leather, 22-inch wheels, and B&O Unleashed sound system.</li>
<li><strong>Platinum:</strong> Top-tier trim with an available 440 horsepower engine, advanced driver assistance, and premium appointments.</li>
</ul><h3>FAQs</h3>
<p><strong>What engine powers the Expedition?</strong><br>The Expedition features a 3.5-liter six-cylinder twin-turbocharged EcoBoost engine, producing either 400 or 440 horsepower, depending on configuration.</p>
<p><strong>How many passengers can the Expedition accommodate?</strong><br>Seating capacity ranges from five to eight passengers depending on trim level and second-row configuration.</p>
<p><strong>What is BlueCruise?</strong><br>BlueCruise is the Ford brand’s hands-free highway driving technology that operates on 97-percent of controlled access highways.</p>
<p><strong>What drivetrain options are available?</strong><br>The Expedition offers rear-wheel drive and part-time and full-time four-wheel drive options, depending on trim selection.</p>
<h2>Harold Ford – Test Drive the New Ford Expedition Today</h2>
<p>Shoppers may visit our local LaGrange-area Ford dealership to test drive the new <a href="/new-ford/suvs-angola-in.htm">2027 Ford Expedition,</a> and to discuss options in <a href="/financing/index.htm">financing and leasing.</a></p>`;

if ($('preset-expedition-faqs')) {
  $('preset-expedition-faqs').addEventListener('click', () => {
    $('in-case-id').value = 'D-DEMO-FAQS';
    $('in-title').value = 'New 2027 Ford Expedition for Sale in Angola, IN';
    $('in-path').value = '/new-inventory/2027-ford-expedition-angola-in.htm';
    if ($('in-layout')) $('in-layout').value = 'srp_standard_with_images';
    if ($('cb-enable-faqs')) $('cb-enable-faqs').checked = true;
    $('in-instructions').value = 'Create SRP Standard w/ Images page for New 2027 Ford Expedition with Accordion FAQs and FAQ Schema enabled.';
    $('in-seo').value = EXPEDITION_FAQS_DEMO_SEO;
    processInfo();
  });
}

if ($('cb-enable-faqs')) {
  $('cb-enable-faqs').addEventListener('change', () => {
    if ($('in-title').value.trim() || $('in-path').value.trim()) {
      processInfo();
    }
  });
}

if ($('preset-f350-images')) {
  $('preset-f350-images').addEventListener('click', () => {
    $('in-case-id').value = 'D-DEMO-F350';
    $('in-title').value = 'New 2026 Ford F-350 Super Duty Trucks for Sale in Renton, WA';
    $('in-path').value = '/new-inventory/ford-f-350-super-duty-renton-wa.htm';
    if ($('in-layout')) $('in-layout').value = 'srp_standard_with_images';
    $('in-instructions').value = 'Create SRP Standard w/ Images page for New 2026 Ford F-350 Super Duty Trucks. Split SEO into Intro, alternating Content w/ Image Left/Right, and Closing.';
    $('in-seo').value = F350_DEMO_SEO;
    processInfo();
  });
}

if ($('in-layout')) {
  $('in-layout').addEventListener('change', () => {
    if ($('in-title').value.trim() || $('in-path').value.trim()) {
      processInfo();
    }
  });
}

if ($('cb-add-breadcrumbs')) {
  $('cb-add-breadcrumbs').addEventListener('change', () => {
    if ($('in-title').value.trim() || $('in-path').value.trim()) {
      processInfo();
    }
  });
}

if ($('in-bc-levels')) {
  $('in-bc-levels').addEventListener('change', () => {
    if ($('cb-add-breadcrumbs')?.checked && ($('in-title').value.trim() || $('in-path').value.trim())) {
      processInfo();
    }
  });
}

$('preset-equinox').addEventListener('click', () => {
  $('in-case-id').value = 'D-DEMO-01';
  $('in-title').value = 'New 2026 Chevrolet Equinox For Sale';
  $('in-path').value = '/new-inventory/chevrolet-equinox-test.htm';
  $('in-instructions').value = 'Create landing page for New 2026 Chevrolet Equinox SUV. Include filtered inventory and HTML/XML sitemap.';
  $('in-seo').value = '<h2>Discover the New 2026 Chevrolet Equinox</h2><p>Explore our latest New Chevrolet Equinox SUVs with modern safety technology, spacious interior comfort, and impressive efficiency.</p>';
  processInfo();
});

$('preset-ford-suv').addEventListener('click', () => {
  $('in-case-id').value = 'D-DEMO-02';
  $('in-title').value = 'Used Ford SUVs Under $25,000';
  $('in-path').value = '/used-inventory/used-ford-suvs-under-25000.htm';
  $('in-instructions').value = 'Used Ford SUVs below $25,000. Grid layout. Add Content Centered section.';
  $('in-seo').value = '<h2>Affordable Used Ford SUVs Under $25,000</h2><p>Browse quality pre-owned Ford Escape, Edge, Explorer, and Bronco Sport models priced under $25,000.</p>';
  processInfo();
});

$('preset-rav4-2027').addEventListener('click', () => {
  $('in-case-id').value = 'D-DEMO-03';
  $('in-title').value = 'New 2027 Toyota RAV4 Inventory';
  $('in-path').value = '/new-inventory/2027-toyota-rav4.htm';
  $('in-instructions').value = 'New 2027 Toyota RAV4 landing page. Use 2027 Media Library folder.';
  $('in-seo').value = '<h2>Explore the 2027 Toyota RAV4</h2><p>See our newest 2027 Toyota RAV4 models ready for test drive today.</p>';
  processInfo();
});

$('preset-clear').addEventListener('click', () => {
  ['in-case-id', 'in-title', 'in-path', 'in-instructions', 'in-seo'].forEach(id => $(id).value = '');
  currentPlan = null;
  selectedImageUrls.clear();
  $('analysis-results').classList.add('hidden');
  $('empty-state').classList.remove('hidden');
  $('btn-execute').disabled = true;
  $('status-toast').classList.add('hidden');
});

$('btn-process').addEventListener('click', processInfo);
$('btn-execute').addEventListener('click', sendToVdi);
$('btn-refresh-pc').addEventListener('click', checkPcRefinement);
if ($('btn-refresh-pc-top')) $('btn-refresh-pc-top').addEventListener('click', checkPcRefinement);
$('btn-copy-plan-json').addEventListener('click', async () => {
  if (!currentPlan) return;
  await navigator.clipboard.writeText(JSON.stringify(currentPlan, null, 2));
  showToast('📋 Build Plan JSON copiado al portapapeles.', true);
});

if ($('crit-inv-config-name')) {
  $('crit-inv-config-name').addEventListener('input', (e) => {
    const clean = e.target.value.trim().toLowerCase().replace(/^auto-/, '');
    if ($('crit-auto-config-id')) $('crit-auto-config-id').value = clean ? `auto-${clean}` : '';
  });
}

loadHealth();
