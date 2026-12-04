# 🧠 Arquitectura Maestra de Herramientas Cox / Dealer.com (DDC)
> **Documento de Referencia Permanente:** Contiene el análisis técnico completo de las dos extensiones (`Image Uploader v1.6.0` y `Dealer Desk v0.5.0`) + el motor de creación en Composer.

---

## 1. Detección de Concesionario (`PFA` / `accountId` / `siteId`)
En cualquier página en vivo de un concesionario DDC, el objeto global en `window` expone la identidad del sitio:
```javascript
const settings = window.DDC?.siteSettings;
const accountId = settings?.accountId; // PFA (ej. "palmettofordofmiamiwebfordfd")
const siteId = settings?.siteId;
```

También se puede extraer directamente de las URLs internas de Cox (`apps.dealercenter.coxautoinc.com`):
- **Composer:** `https://{pfa}.website.dealercenter.coxautoinc.com/cc-website/as/{pfa}/{pfa}-admin/composer/index`
- **QuickLink (Puente a Composer):** `https://apps.dealercenter.coxautoinc.com/website/as/{pfa}/{pfa}-admin/quickLink?lang=en_US&deeplink={pathname}`
- **Media Library:** `https://apps.dealercenter.coxautoinc.com/promotions/as/{pfa}/{pfa}-admin/medialibrary3/index?lang=en_US`
- **Specials / SCM (Promotions):** `https://apps.dealercenter.coxautoinc.com/promotions/as/{pfa}/{pfa}-admin/manager/index?lang=en_US#/manage`
- **Inventory Configs:** `https://apps.dealercenter.coxautoinc.com/landing/dealer/{pfa}/dashboard/websiteInventoryConfigs/{configName}`

---

## 2. Detección de Configuraciones de Inventario en Vivo (`ws-inv-data`)
En las páginas de inventario del concesionario, Dealer.com inyecta un script inline con el estado de `ws-inv-data`:
```javascript
window.DDC.WS.state['ws-inv-data']['inventory-data-bus...'] = {
    "prefs": {
        "listing.config.id": "auto-new,auto-used-suvs"
    }
};
```
- Cada token empieza con `auto-` (por ejemplo: `auto-new` -> config `new`, `auto-used` -> config `used`, `auto-new-suvs` -> config `new-suvs`).
- Al quitar el prefijo `auto-` (`token.slice(5)`), obtenemos el nombre exacto de la configuración en `websiteInventoryConfigs/{configName}`.

---

## 3. Cómo `Dealer Desk` Crea y Calca un Inventario Automáticamente (`config-editor.js`)

El hallazgo más importante de **Dealer Desk** es que **NO necesitas un botón de "Crear Nuevo Inventario" desde cero**. El ruteador de Cox en `websiteInventoryConfigs` funciona por URL dinámica:

### Paso A: Abrir un nombre de configuración inexistente por URL
Si navegas directamente a:
```
https://apps.dealercenter.coxautoinc.com/landing/dealer/{pfa}/dashboard/websiteInventoryConfigs/{nuevoNombre}
```
*(Ejemplo: `.../websiteInventoryConfigs/new-suvs`)*
Cox abre automáticamente el editor con un **borrador en blanco (unsaved draft)** pre-asignado al nombre `new-suvs` (verificable porque el input `#ids-combo-box-input-display-config-selector` tiene `value === "new-suvs"`).

### Paso B: Calcar la configuración patrón ("Import Configuration")
Una vez cargado el editor del nuevo inventario (`new-suvs`), el script inyectado en el `MAIN` world (`utils/config-editor.js`) ejecuta el flujo nativo de importación:

1. **Verifica identidad de la página:**
   - Revisa que `location.pathname` sea `/landing/dealer/{pfa}/dashboard/websiteInventoryConfigs/{name}`
   - Revisa que `document.getElementById('ids-combo-box-input-display-config-selector')?.value === name`
2. **Hace clic en el botón `"Import Configuration"`:**
   - Busca un `<button>` visible cuyo texto sea `'import configuration'`.
3. **Espera el modal `[role="dialog"]`:**
   - Localiza el input `input[placeholder="Account to import from"]`.
4. **Ingresa el mismo `pfa` (Account ID) del concesionario:**
   - Usa el setter nativo de `HTMLInputElement.prototype.value` y dispara `input` y `change` con `{ bubbles: true }`.
5. **Hace clic en el botón de buscar cuenta:**
   - Selector: `button[data-testid="search-button-data-testid"]`.
6. **Selecciona la configuración origen (`sourceName`, ej. `new` o `used`):**
   - Espera a que se habilite `#ids-combo-box-input-import-modal-config-selector`.
   - Escribe `sourceName` (ej. `"new"`), hace `.click()`, dispara `ArrowDown` (`keydown`), busca en la lista `aria-controls` la opción `[role="option"]` con texto exacto `sourceName` y le hace `.click()`.
7. **Confirma la importación ("Import Changes"):**
   - Hace clic en `[data-testid="website-inventory-config-import-configuration-save-button"]`.
   - Espera a que el modal `[role="dialog"]` se cierre.

### Paso C: ¿Cómo podemos hacerlo 100% Automático (Agregar el filtro p.ej. SUV y Guardar)?
Dealer Desk se detiene en el Paso B (no agrega el filtro adicional ni presiona el botón final de Save del editor). Nosotros podemos automatizar el 100% del flujo:
1. Abrir `.../websiteInventoryConfigs/new-suvs`.
2. Ejecutar el flujo de `Import Configuration` desde `new`.
3. En el formulario ya poblado del editor, localizar la sección de **Filters / Facets / Conditions** (ej. `bodyStyle` = `SUV`, `make`, `model`, `fuelType`, etc.), agregar la condición deseada mediante el setter nativo de React.
4. Hacer clic en el botón **Save** principal de la configuración para dejar `auto-new-suvs` publicado y listo para conectarse al widget de inventario en Composer.

---

## 4. Cómo Funciona `Image Uploader v1.6.0` (Subida Automática a Media Library)

### A. Sesión y Autenticación (`JWTAuth`)
- Busca una pestaña abierta en `apps.dealercenter.coxautoinc.com` y lee la cookie `JWTAuth` con `chrome.cookies.get`.
- Decodifica el JWT para obtener `operator` (`sub` o `aid`, p.ej. el usuario de Cox para `createdBy`) y `exp`.
- De la URL de la pestaña (`/as/{accountId}/{userId}/...`) extrae `accountId` (el `pfa`) y `userId` (normalmente `${siteId}-admin`).

### B. Regla Oficial de Ruta de Carpetas (`Managed Services`)
Las imágenes **NO** van a `"Do Not Delete"`, sino bajo el árbol de **Managed Services** dentro de la carpeta raíz **`Media`**:

```text
Media › Managed Services › {Año} › Landing Pages › {Title del Task o de la Página}
```

#### Regla Dinámica para `{Año}`:
1. **Si la página/task corresponde a un vehículo con año específico** (ej. *2027 Honda Civic* -> `2027`, o *2026 Ford Explorer* -> `2026`), se usa el **año del vehículo** (`2026`, `2027`, etc.).
2. **Si es una página general sin año de vehículo** (ej. *Used Inventory*, *Used SUVs for Sale*, *Finance Center*, etc.), se usa automáticamente el **año calendario actual** (`new Date().getFullYear()` -> `2026` ahora, y `2027` automáticamente al pasar Año Nuevo).

```javascript
function resolveTargetYear(pageTitle = '', vehicleYear = null) {
    const currentYear = new Date().getFullYear(); // 2026 (y 2027 al cambiar de año)
    if (vehicleYear && Number.isInteger(Number(vehicleYear))) {
        return String(vehicleYear);
    }
    // Buscar si el título menciona un año de modelo (ej. 2026, 2027, 2028)
    const yearMatch = pageTitle.match(/\b(202[6-9]|203\d)\b/);
    if (yearMatch) {
        return yearMatch[1];
    }
    return String(currentYear);
}
```

### C. Resolución y Creación Recursiva de Carpetas (`getFolders` + `write/folders`)
1. **Obtener el árbol actual:**
   ```http
   GET https://apps.dealercenter.coxautoinc.com/medialibrary-services/client/media/getFolders?accountId=${accountId}&userId=${userId}
   ```
   *(con `credentials: 'include'` ejecutado en el mundo `MAIN` de la pestaña de Cox)*.
2. **Localizar el nodo raíz `Media`:**
   - Busca en el árbol la carpeta cuyo `label.toLowerCase() === 'media'` (ancla `anchor: 'media'`).
3. **Recorrer / Crear cada nivel de `['Managed Services', targetYear, 'Landing Pages', cleanPageTitle]`:**
   - En cada nivel verifica si ya existe una subcarpeta con ese nombre exacto (case-insensitive).
   - Si existe, toma su `id` (`folderId`) y avanza al siguiente nivel.
   - Si **no existe**, la crea mediante:
     ```http
     POST https://apps.dealercenter.coxautoinc.com/medialibrary-services/client/write/folders?accountId=${accountId}&userId=${userId}
     Content-Type: application/json

     {
       "parentId": "<id_carpeta_padre>",
       "accountId": "<accountId>",
       "libraryName": "<nombre_subcarpeta>"
     }
     ```
     Esto devuelve `{ "folderId": "<nuevo_id>" }` y continúa hasta obtener el `folderId` final de `{Title del Task o de la Página}`.

### D. Subida y Conversión de Imágenes en 3 Fases (`WebP` + `presignedUrlV2` + `uploads`)
1. **Optimización automática a WebP:**
   - Si la imagen origen es `PNG` o `AVIF`, la convierte en memoria a `image/webp` (calidad `0.92`) usando `OffscreenCanvas`. Si es `JPEG` o `WebP`, conserva su formato.
2. **Fase 1 — Solicitar Slot en S3 (`presignedUrlV2`):**
   ```http
   POST https://apps.dealercenter.coxautoinc.com/media-asset-routing-system/presignedUrlV2
   Content-Type: text/plain;charset=UTF-8

   {
     "routingKey": "web",
     "accountId": "<accountId>",
     "uploadGroupId": "<uuid>",
     "assetInfo": {
       "asset": {
         "libraryId": "<folderId_final>",
         "filename": "<archivo.webp>",
         "contentType": "image/webp",
         "shouldResize": false,
         "pdfConvertToPng": false
       }
     }
   }
   ```
   Devuelve `{ urls: [{ url: "<s3_presigned_put_url>", uploadId: "<fileId>" }] }`.
3. **Fase 2 — Subida binaria (`PUT` a S3):**
   - Envía el `Blob` por `PUT` a `url` con los headers `x-amz-meta-*` (`accountid`, `contenttype`, `createdby`, `filename`, `libraryid`, `uploadgroupid`, `uploadid`).
4. **Fase 3 — Registro en Media Library y Obtención de `cdnUrl`:**
   ```http
   POST https://apps.dealercenter.coxautoinc.com/medialibrary-services/client/write/uploads?accountId=${accountId}&userId=${userId}
   Content-Type: application/json;charset=UTF-8

   {
     "accountId": "<accountId>",
     "fileSize": 123456,
     "routingKey": "MARS",
     "originalFileName": "<archivo.webp>",
     "destinationFolder": "<folderId_final>",
     "createdBy": "<operator>",
     "uploadId": "<uploadGroupId>"
   }
   ```
   Hace polling (hasta 10 intentos cada 2s) hasta que `response.status === "UPLOADED"` y devuelve `response.assetInfo.name`, que es la **URL pública final del CDN (`https://pictures.dealer.com/...`)** lista para insertar en el HTML de Composer.

---

## 5. Bonus: Script de Descarga Masiva de Archivos desde Salesforce (`download-ss-files.js`)
Incluido en `Dealer Desk` (`scripts/download-ss-files.js`):
- Escanea todos los enlaces `a[href*="/ContentDocument/069"]` en el caso de Salesforce.
- Extrae los IDs `069...`, filtra imágenes genéricas de firma (`image001`, `image002`).
- Construye un único enlace ZIP de descarga directa de Salesforce:
  `${location.origin}/sfc/servlet.shepherd/document/download/${ids.join('/')}?operationContext=S1`

