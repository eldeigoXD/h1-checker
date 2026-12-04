// DDC Composer Page Builder - Frontend Controller

const SAMPLE_DEVTOOLS_RECORDING = {
  "title": "composer3",
  "steps": [
    {
      "type": "navigate",
      "url": "https://palmettofordofmiamiwebfordfd.website.dealercenter.coxautoinc.com/cc-website/as/palmettofordofmiamiwebfordfd/palmettofordofmiamiwebfordfd-admin/composer/index?lang=en_US&deeplink=%2Fused-inventory%2Fused-suv-miami-fl.htm&format=&__ssuMode=true#website"
    },
    {
      "type": "change",
      "value": "Diego Test",
      "selectors": [["#title\\.en_US"]]
    },
    {
      "type": "change",
      "value": "/diego-test.htm",
      "selectors": [["#ext-gen1410"], ["aria/path.en_US-label"]]
    },
    {
      "type": "click",
      "selectors": [["aria/add-to-html-sitemap checkbox"]]
    },
    {
      "type": "click",
      "selectors": [["aria/add-to-xml-sitemap checkbox"]]
    },
    {
      "type": "change",
      "value": "<h3>Explore Used Ford SUVs at Our Dealership</h3><p>Ford has established itself as a leader in the SUV segment, offering a diverse lineup of vehicles that combine capability, comfort, and cutting-edge technology. At Palmetto Ford of Miami, we maintain an excellent inventory of used Ford SUVs that showcase the brand's commitment to quality and innovation. The Ford Explorer remains a family favorite, offering three rows of seating, powerful engine options, and a refined interior that makes long drives comfortable for everyone on board.</p><p>The Ford Escape continues to be a top choice for those seeking a compact SUV with excellent fuel efficiency and nimble handling. This versatile crossover offers the perfect balance of interior space and maneuverability, making it ideal for urban driving while still providing enough room for weekend getaways.</p>",
      "selectors": [["#contentWrap"]]
    }
  ]
};

function addTerminalLog(text, level = 'info') {
  const terminal = document.getElementById('terminal-body');
  const line = document.createElement('div');
  line.className = `terminal-line ${level}-line`;
  const time = new Date().toLocaleTimeString();
  line.textContent = `[${time}] ${text}`;
  terminal.appendChild(line);
  terminal.scrollTop = terminal.scrollHeight;
}

// Check Helium/Chrome remote debugging status
async function checkBrowserStatus() {
  const dot = document.getElementById('browser-status-dot');
  const text = document.getElementById('browser-status-text');

  dot.className = 'status-pulse';
  text.textContent = 'Verificando Helium/Chrome (9222)...';

  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    if (data.success) {
      dot.className = 'status-pulse connected';
      text.textContent = `Helium/Chrome Conectado (${data.tabs_count || 1} pestañas)`;
      addTerminalLog(`Conectado al navegador remoto en puerto 9222 (${data.tabs_count} pestañas activas)`, 'success');
    } else {
      dot.className = 'status-pulse disconnected';
      text.textContent = 'Helium/Chrome 9222 desconectado';
      addTerminalLog('Navegador en puerto 9222 no detectado. Para usar ejecución directa, ejecuta lanzar_helium_sesion.bat', 'warn');
    }
  } catch (err) {
    dot.className = 'status-pulse disconnected';
    text.textContent = 'Error de conexión con el backend';
  }
}

// Parse Ticket input
async function parseTicket() {
  const rawText = document.getElementById('raw-ticket-input').value.trim();
  if (!rawText) {
    alert('Por favor pega los datos del ticket o JSON primero.');
    return;
  }

  addTerminalLog('Procesando datos del ticket...', 'info');

  try {
    const res = await fetch('/api/parse-ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw_text: rawText })
    });
    const result = await res.json();
    if (result.success && result.data) {
      const d = result.data;
      document.getElementById('field-title').value = d.title || '';
      document.getElementById('field-site-id').value = d.site_id || '';
      document.getElementById('field-path').value = d.path || '';
      document.getElementById('field-composer-url').value = d.composer_url || '';
      document.getElementById('field-seo-content').value = d.seo_content || '';
      document.getElementById('cb-html-sitemap').checked = d.add_html_sitemap !== false;
      document.getElementById('cb-xml-sitemap').checked = d.add_xml_sitemap !== false;

      const badge = document.getElementById('source-badge');
      badge.textContent = d.raw_source || 'Detectado';
      badge.className = 'badge-tag highlight';

      addTerminalLog(`Ticket parseado con éxito: Title="${d.title}", Path="${d.path}", SiteID="${d.site_id}"`, 'success');
    }
  } catch (err) {
    addTerminalLog(`Error al parsear ticket: ${err.message}`, 'error');
  }
}

// Build Page in Composer via Helium/Chrome CDP
async function runAutomation() {
  const title = document.getElementById('field-title').value.trim();
  const path = document.getElementById('field-path').value.trim();
  const siteId = document.getElementById('field-site-id').value.trim();
  const composerUrl = document.getElementById('field-composer-url').value.trim();
  const seoContent = document.getElementById('field-seo-content').value.trim();
  const addHtmlSitemap = document.getElementById('cb-html-sitemap').checked;
  const addXmlSitemap = document.getElementById('cb-xml-sitemap').checked;

  if (!title || !path) {
    alert('Se requiere al menos el Title y el Path para crear la página.');
    return;
  }

  const pageData = {
    title,
    path,
    site_id: siteId,
    composer_url: composerUrl,
    seo_content: seoContent,
    add_html_sitemap: addHtmlSitemap,
    add_xml_sitemap: addXmlSitemap
  };

  const btn = document.getElementById('btn-run-automation');
  btn.disabled = true;
  btn.innerHTML = '<span>⏳</span> Creando Página en Composer...';

  addTerminalLog(`Iniciando creación en Composer para ${title} (${path})...`, 'info');

  try {
    const res = await fetch('/api/build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_data: pageData })
    });
    const result = await res.json();

    if (result.logs && Array.isArray(result.logs)) {
      result.logs.forEach(msg => addTerminalLog(msg, 'info'));
    }

    if (result.success) {
      addTerminalLog(`🎉 ¡Página creada exitosamente en Composer!`, 'success');
      alert(`¡Página "${title}" creada exitosamente en Composer!`);
    } else {
      addTerminalLog(`❌ Falló la creación: ${result.result?.error || result.error || 'Error desconocido'}`, 'error');
      if (result.hint) addTerminalLog(`Tip: ${result.hint}`, 'warn');
    }
  } catch (err) {
    addTerminalLog(`Error de comunicación con el motor: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<span class="btn-icon">⚡</span><span>Construir Página en Composer</span>';
  }
}

// Copy Console Snippet to clipboard
async function copyConsoleSnippet() {
  const title = document.getElementById('field-title').value.trim();
  const path = document.getElementById('field-path').value.trim();
  const seoContent = document.getElementById('field-seo-content').value.trim();
  const addHtmlSitemap = document.getElementById('cb-html-sitemap').checked;
  const addXmlSitemap = document.getElementById('cb-xml-sitemap').checked;

  const pageData = {
    title: title || 'Diego Test',
    path: path || '/diego-test.htm',
    seo_content: seoContent || '<h3>Test</h3><p>Content</p>',
    add_html_sitemap: addHtmlSitemap,
    add_xml_sitemap: addXmlSitemap
  };

  try {
    const res = await fetch('/api/generate-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_data: pageData })
    });
    const result = await res.json();
    if (result.script) {
      await navigator.clipboard.writeText(result.script);
      addTerminalLog('Snippet copiado al portapapeles. Pégalo en la consola F12 de Composer.', 'success');
      alert('¡Código copiado al portapapeles!\n\nAbre la pestaña de Composer, presiona F12 (Consola), pega el código y presiona Enter.');
    }
  } catch (err) {
    addTerminalLog(`Error al generar script: ${err.message}`, 'error');
  }
}

// Load sample recorded JSON
function loadSample() {
  document.getElementById('raw-ticket-input').value = JSON.stringify(SAMPLE_DEVTOOLS_RECORDING, null, 2);
  parseTicket();
}

// Event Listeners
document.getElementById('btn-parse-ticket').addEventListener('click', parseTicket);
document.getElementById('btn-load-sample').addEventListener('click', loadSample);
document.getElementById('btn-run-automation').addEventListener('click', runAutomation);
document.getElementById('btn-copy-snippet').addEventListener('click', copyConsoleSnippet);
document.getElementById('btn-refresh-status').addEventListener('click', checkBrowserStatus);
document.getElementById('btn-clear-logs').addEventListener('click', () => {
  document.getElementById('terminal-body').innerHTML = '<div class="terminal-line system-line">[System] Consola limpia.</div>';
});

// Auto-parse on paste if complete JSON
document.getElementById('raw-ticket-input').addEventListener('input', (e) => {
  const val = e.target.value.trim();
  if (val.startsWith('{') && val.endsWith('}')) {
    parseTicket();
  }
});

// Init
checkBrowserStatus();
