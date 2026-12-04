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
  if ($('crit-layout-name')) $('crit-layout-name').textContent = lay.name;
  const layWrap = $('layout-sections-wrap');
  if (layWrap) {
    layWrap.innerHTML = '';
    (lay.sections || []).forEach((sec, idx) => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.style.background = 'rgba(16, 185, 129, 0.16)';
      chip.style.borderColor = 'rgba(16, 185, 129, 0.48)';
      chip.style.color = '#d1fae5';
      chip.textContent = `${idx + 1}. ${sec}`;
      layWrap.appendChild(chip);
    });
  }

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
    card.title = `${img.year} ${img.make} ${img.model} (${img.category})`;
    card.innerHTML = `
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
