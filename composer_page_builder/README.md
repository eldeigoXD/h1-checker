# 🚀 DDC Composer Page Builder

Aplicación paralela e independiente para la **creación y maquetación automática de páginas en Dealer.com (DDC) Composer**, partiendo directamente de la información del ticket (Path, Title, SEO Content, Sitemaps y Site ID).

---

## 📌 Arquitectura y Modos de Uso

Diseñado para replicar de forma humana y precisa la secuencia de creación en Composer identificada en el grabador de acciones:

1. **Navegación al DeepLink de Composer:**
   `https://{site_id}.website.dealercenter.coxautoinc.com/cc-website/as/{site_id}/{site_id}-admin/composer/index?deeplink={path}...`
2. **Creación de Página:**
   - Clic en *"Add Page"* en la barra superior.
   - Clic en *"Create New Page"* en el menú desplegable.
   - Asignación de `Title` y `Path` con disparo de eventos nativos/React.
   - Marcado de casillas *"Add to HTML Sitemap"* y *"Add to XML Sitemap"*.
   - Clic en *"Create Page"*.
3. **Maquetación y Contenido:**
   - Clic en *"Add Section"* en el canvas de Composer.
   - Selección de layout de columnas (1 Columna / Content Wide).
   - Inyección del contenido SEO en el editor WYSIWYG (`#contentWrap` / iframe).
   - Guardado automático del bloque de contenido (*"Save"*).

---

## 🛠️ Modos de Ejecución Disponibles

### Modo 1: Aplicación Web + Conexión CDP (Helium / Chrome en Puerto 9222)
1. Inicia tu sesión de Helium con `lanzar_helium_sesion.bat`.
2. Inicia la aplicación ejecutando `start_composer_builder.bat` (corre en `http://localhost:5005`).
3. Pega los datos del ticket o haz clic en **"Cargar Ejemplo Grabado"**.
4. Haz clic en **"⚡ Construir Página en Composer"**. El motor tomará el control del navegador y realizará las acciones paso a paso.

### Modo 2: Extensión de Chrome con Side Panel (Estilo Media Uploader)
Ubicada en `composer_page_builder/extension/`:
1. En Chrome/Helium, ve a `chrome://extensions/`.
2. Activa el **Modo Desarrollador** y haz clic en **"Cargar descomprimida"**.
3. Selecciona la carpeta `composer_page_builder/extension`.
4. Al estar en cualquier pestaña de Composer, abre el Side Panel de la extensión, pega el ticket y presiona **"Build Page in Composer"**. Se ejecutará directamente en la pestaña activa con tu sesión de Cox ya autenticada.

### Modo 3: Snippet de Consola (1 Clic)
1. En la app web (`http://localhost:5005`), haz clic en **"Copiar Script para Consola"**.
2. Abre la pestaña de Composer en tu navegador, presiona `F12` (Consola), pega el código y presiona `Enter`.

---

## 📁 Estructura del Proyecto (Aislado de la QA Tool)

```
composer_page_builder/
├── app.py                     # Servidor Flask independiente (puerto 5005)
├── ticket_parser.py           # Parser universal (JSON de DevTools, Smartsheet o texto)
├── composer_automator.py      # Controlador Selenium / CDP remoto
├── composer_client.py         # Generador de scripts de automatización humana
├── start_builder.bat          # Lanzador 1-click
├── templates/
│   └── index.html             # Interfaz visual oscura moderna
├── static/
│   ├── css/style.css          # Estilos y efectos visuales
│   └── js/builder.js          # Lógica frontend y consola en vivo
└── extension/                 # Extensión de Chrome Manifest V3
    ├── manifest.json
    ├── sidepanel.html
    ├── sidepanel.js
    ├── composer_injector.js
    └── icons/
```
