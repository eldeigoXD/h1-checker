(async function runInventoryConfigInjector() {
    const cfg = window.__coxInventoryBuildConfig;
    if (!cfg) {
        console.error('[InventoryConfigInjector] Missing window.__coxInventoryBuildConfig');
        return;
    }
    window.__coxInventoryBuildResult = null;
    window.__coxInventoryLogs = [];

    const pfa = (cfg.pfa || '').trim().toLowerCase();
    const configName = (cfg.configName || '').trim().toLowerCase();
    const requestedSource = (cfg.sourceConfig || 'new').trim().toLowerCase();
    const classificationType = cfg.classificationType || (requestedSource === 'new' ? 'New' : 'Used');
    const isCertified = Boolean(cfg.isCertified);
    const sticky = cfg.stickyFilters || {};
    const stepDelay = Number(cfg.stepDelayMs) || 1200;

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    const sendLog = (text, level = 'info') => {
        console.log(`[InventoryConfig] [${level.toUpperCase()}] ${text}`);
        window.__coxInventoryLogs.push({ text: `[InvConfig] ${text}`, level });
        try {
            if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
                chrome.runtime.sendMessage({ type: 'BUILDER_LOG', text: `[InvConfig] ${text}`, level });
            }
        } catch (e) {}
    };

    const updateHud = (text, mode = 'busy') => {
        try {
            let hud = document.getElementById('ddc-inv-builder-hud');
            if (!hud) {
                hud = document.createElement('div');
                hud.id = 'ddc-inv-builder-hud';
                Object.assign(hud.style, {
                    position: 'fixed',
                    top: '14px',
                    right: '14px',
                    zIndex: '2147483647',
                    padding: '11px 15px',
                    borderRadius: '8px',
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    fontSize: '13px',
                    fontWeight: '600',
                    color: '#fff',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
                    maxWidth: '400px',
                    pointerEvents: 'none'
                });
                document.body.appendChild(hud);
            }
            hud.style.background = mode === 'success' ? '#065f46' : (mode === 'error' ? '#991b1b' : '#1e3a8a');
            hud.textContent = text;
        } catch (e) {}
    };

    const highlight = (el, color = '#3b82f6') => {
        try {
            if (!el || !el.style) return;
            const prev = el.style.outline;
            el.style.outline = `3px solid ${color}`;
            setTimeout(() => { try { el.style.outline = prev; } catch (e) {} }, 900);
        } catch (e) {}
    };

    const isVisible = (el) => {
        if (!el || !el.isConnected) return false;
        const rects = el.getClientRects();
        if (!rects || rects.length === 0) return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.opacity) !== 0;
    };

    const isEnabled = (el) => Boolean(el && !el.disabled && el.getAttribute('aria-disabled') !== 'true');

    const normText = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');

    const setReactInputValue = async (input, value, labelDesc = 'field') => {
        if (!input) return false;
        const text = String(value ?? '');
        input.scrollIntoView({ block: 'center' });
        input.click();
        input.focus();
        highlight(input, '#3b82f6');
        await sleep(120);

        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        const applyVal = (nextVal, inputType = 'insertText', data = null) => {
            const prev = input.value;
            if (setter) setter.call(input, nextVal);
            else input.value = nextVal;
            if (input._valueTracker) {
                input._valueTracker.setValue(prev === nextVal ? '__force__' : prev);
            }
            try {
                input.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, inputType, data }));
            } catch (e) {
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
        };

        // 1. Clear existing value like a human (Ctrl+A -> Backspace)
        if (input.value) {
            try { input.select(); } catch (e) {}
            input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Backspace', code: 'Backspace', keyCode: 8 }));
            applyVal('', 'deleteContentBackward', null);
            input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, key: 'Backspace', code: 'Backspace', keyCode: 8 }));
            await sleep(120);
        }

        // 2. Type character-by-character like a real human (avoids paste glitches in Cox IDS / React)
        let typed = '';
        for (const ch of text) {
            const code = /[a-zA-Z]/.test(ch) ? `Key${ch.toUpperCase()}` : (/[0-9]/.test(ch) ? `Digit${ch}` : 'Unidentified');
            const charCode = ch.charCodeAt(0);
            input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ch, code, keyCode: charCode, which: charCode }));
            input.dispatchEvent(new KeyboardEvent('keypress', { bubbles: true, cancelable: true, key: ch, code, charCode, keyCode: charCode, which: charCode }));
            typed += ch;
            applyVal(typed, 'insertText', ch);
            input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, key: ch, code, keyCode: charCode, which: charCode }));
            await sleep(35 + Math.floor(Math.random() * 25));
        }

        input.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(140);
        input.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
        input.blur();
        highlight(input, '#10b981');
        sendLog(`${labelDesc} escrito letra por letra = "${text}"`);
        await sleep(180);
        return true;
    };

    const clickHuman = async (el, desc = 'button') => {
        if (!el) throw new Error(`No se encontró elemento: ${desc}`);
        el.scrollIntoView({ block: 'center' });
        highlight(el, '#f59e0b');
        await sleep(180);
        el.click();
        highlight(el, '#10b981');
        sendLog(`Clic en ${desc}`);
        await sleep(250);
    };

    const waitFor = async (fn, desc, timeoutMs = 20000, intervalMs = 250) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            try {
                const res = fn();
                if (res) return res;
            } catch (e) {}
            await sleep(intervalMs);
        }
        throw new Error(`Timeout esperando: ${desc}`);
    };

    // Locate a text input under Filters by its exact visual label (e.g. "Sticky Makes", "Sticky Fuel Types")
    const findFilterInputByLabel = (exactRegex) => {
        // 1. Standard <label> elements
        const labels = [...document.querySelectorAll('label')].filter(l => isVisible(l) && exactRegex.test(normText(l)));
        for (const lbl of labels) {
            if (lbl.htmlFor) {
                const byFor = document.getElementById(lbl.htmlFor);
                if (byFor && byFor.tagName === 'INPUT') return byFor;
            }
            let curr = lbl.parentElement;
            for (let d = 0; d < 4 && curr; d++) {
                const inputs = [...curr.querySelectorAll('input')].filter(i => !['checkbox', 'radio', 'hidden'].includes(i.type) && isVisible(i));
                if (inputs.length === 1) return inputs[0];
                curr = curr.parentElement;
            }
        }

        // 2. Any small caption element (span, div, p) right above the input
        const captions = [...document.querySelectorAll('span, div, p')].filter(el => {
            if (!isVisible(el) || el.children.length > 0) return false;
            const t = normText(el);
            return t.length > 0 && t.length <= 35 && exactRegex.test(t);
        });
        for (const cap of captions) {
            let curr = cap.parentElement;
            for (let d = 0; d < 4 && curr; d++) {
                const inputs = [...curr.querySelectorAll('input')].filter(i => !['checkbox', 'radio', 'hidden'].includes(i.type) && isVisible(i));
                if (inputs.length === 1) return inputs[0];
                curr = curr.parentElement;
            }
        }
        return null;
    };

    // Locate checkbox or radio input by its adjacent label text
    const findCheckOrRadioByLabel = (type, exactRegex, scope = document) => {
        const candidates = [...scope.querySelectorAll(`input[type="${type}"]`)];
        for (const inp of candidates) {
            let lblText = '';
            if (inp.id) {
                const lbl = document.querySelector(`label[for="${CSS.escape(inp.id)}"]`);
                if (lbl) lblText = normText(lbl);
            }
            if (!lblText && inp.closest('label')) {
                lblText = normText(inp.closest('label'));
            }
            if (!lblText && inp.parentElement) {
                lblText = normText(inp.parentElement);
            }
            if (!lblText && inp.parentElement?.parentElement) {
                const parentTxt = normText(inp.parentElement.parentElement);
                if (parentTxt.length <= 30) lblText = parentTxt;
            }
            if (exactRegex.test(lblText)) return inp;
        }
        return null;
    };

    const collectDiagnostics = () => {
        const labels = [...document.querySelectorAll('label, span, div')]
            .filter(el => el.children.length === 0 && isVisible(el))
            .map(el => normText(el))
            .filter(t => t.length >= 2 && t.length <= 35)
            .slice(0, 60);
        const buttons = [...document.querySelectorAll('button')]
            .filter(isVisible)
            .map(b => ({ text: normText(b), testid: b.getAttribute('data-testid') || undefined, disabled: !isEnabled(b) }))
            .slice(0, 25);
        return {
            url: location.href,
            selectorVal: document.getElementById('ids-combo-box-input-display-config-selector')?.value,
            buttons,
            sampleLabels: [...new Set(labels)]
        };
    };

    try {
        updateHud(`🦎 [1/4] Esperando editor de inventario "${configName}"...`, 'busy');
        sendLog(`Esperando carga de websiteInventoryConfigs/${configName} en cuenta "${pfa}"...`);

        // 1. Wait until the Cox editor is ready on the target configName
        const importBtn = await waitFor(() => {
            const comboVal = document.getElementById('ids-combo-box-input-display-config-selector')?.value;
            if (comboVal !== configName) return null;
            const btns = [...document.querySelectorAll('button')].filter(b => isVisible(b) && isEnabled(b) && normText(b).toLowerCase() === 'import configuration');
            return btns.length >= 1 ? btns[0] : null;
        }, `carga del editor para "${configName}" y botón "Import Configuration"`, 25000);

        // 2. Import Configuration from source pattern (new / used / certified)
        updateHud(`🦎 [2/4] Copiando configuración patrón "${requestedSource}"...`, 'busy');
        await clickHuman(importBtn, 'Import Configuration');

        const getDialog = () => {
            const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(d => isVisible(d) && d.querySelector('input[placeholder="Account to import from"]'));
            return dialogs[0] || null;
        };

        const dlg = await waitFor(getDialog, 'modal de Import Configuration', 10000);
        const accInput = dlg.querySelector('input[placeholder="Account to import from"]');
        await setReactInputValue(accInput, pfa, 'Account to import from');
        await sleep(250);

        const searchBtn = await waitFor(() => {
            const b = getDialog()?.querySelector('button[data-testid="search-button-data-testid"]');
            return (b && isVisible(b) && isEnabled(b)) ? b : null;
        }, 'botón buscar cuenta (search-button)', 8000);
        await clickHuman(searchBtn, 'Buscar cuenta');

        const sourceComboSel = '#ids-combo-box-input-import-modal-config-selector';
        const sourceInput = await waitFor(() => {
            const el = getDialog()?.querySelector(sourceComboSel);
            return (el && isVisible(el) && !el.disabled) ? el : null;
        }, 'selector de inventario origen', 12000);

        // Try requestedSource first; if 'certified' doesn't exist on this dealer, fallback to 'used'
        let actualSource = requestedSource;
        const pickSourceOption = async (candidateName) => {
            await setReactInputValue(sourceInput, candidateName, 'Inventario patrón');
            sourceInput.focus();
            sourceInput.click();
            sourceInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }));
            await sleep(500);
            const listId = sourceInput.getAttribute('aria-controls');
            const listRoot = listId ? document.getElementById(listId) : document;
            const matches = [...(listRoot?.querySelectorAll('[role="option"]') || [])]
                .filter(opt => isVisible(opt) && isEnabled(opt) && normText(opt).toLowerCase() === candidateName.toLowerCase());
            return matches[0] || null;
        };

        let optionEl = await waitFor(() => null, '', 100).catch(() => null);
        optionEl = await pickSourceOption(actualSource);
        if (!optionEl) {
            await sleep(700);
            optionEl = await pickSourceOption(actualSource);
        }
        if (!optionEl && actualSource === 'certified') {
            sendLog('Este sitio no tiene inventario "certified" base; usando "used" como patrón...', 'warn');
            actualSource = 'used';
            optionEl = await pickSourceOption('used');
        }
        if (!optionEl) {
            throw new Error(`No se encontró la opción "${actualSource}" en la lista de inventarios para importar.`);
        }

        await clickHuman(optionEl, `Opción "${actualSource}"`);
        await sleep(400);

        const importSaveBtn = await waitFor(() => {
            const b = getDialog()?.querySelector('[data-testid="website-inventory-config-import-configuration-save-button"]');
            return (b && isVisible(b) && isEnabled(b)) ? b : null;
        }, 'botón confirmar Import Configuration', 8000);

        await clickHuman(importSaveBtn, 'Confirmar Import Configuration');
        await waitFor(() => !getDialog(), 'cierre del modal Import Configuration', 10000);
        await sleep(stepDelay);

        // 3. Enforce Classification (Square Checkbox "Primary" FIRST -> Circle Radio "New"/"Used" SECOND)
        updateHud(`🦎 [3/4] Configurando Primary (${classificationType}) y filtros Sticky...`, 'busy');
        const allClassesCb = findCheckOrRadioByLabel('checkbox', /^All Classes$/i);
        const primaryCb = findCheckOrRadioByLabel('checkbox', /^Primary$/i);

        if (primaryCb) {
            if (allClassesCb && allClassesCb.checked) {
                await clickHuman(allClassesCb, 'Desmarcar "All Classes"');
                await sleep(350);
            }
            if (!primaryCb.checked) {
                await clickHuman(primaryCb, 'Marcar cuadro "Primary"');
                await sleep(450);
            }
            // Find the Primary container holding its 3 radios (All Types, Used, New)
            let primaryGroup = primaryCb.parentElement;
            for (let d = 0; d < 5 && primaryGroup; d++) {
                if (primaryGroup.querySelectorAll('input[type="radio"]').length === 3) break;
                primaryGroup = primaryGroup.parentElement;
            }
            const targetRadio = findCheckOrRadioByLabel(
                'radio',
                new RegExp(`^${classificationType}$`, 'i'),
                primaryGroup || document
            );
            if (targetRadio && !targetRadio.checked) {
                await clickHuman(targetRadio, `Seleccionar círculo "${classificationType}" en Primary`);
                await sleep(350);
            }
        }

        if (isCertified) {
            const certCb = findCheckOrRadioByLabel('checkbox', /^Certified$/i);
            if (certCb && !certCb.checked) {
                await clickHuman(certCb, 'Marcar "Certified"');
            }
        }

        // 4. Fill Sticky Filter fields
        const appliedFilters = [];

        if (sticky.make) {
            const makeInp = findFilterInputByLabel(/^Sticky Makes$/i);
            if (makeInp) {
                await setReactInputValue(makeInp, sticky.make, 'Sticky Makes');
                appliedFilters.push(`Makes=${sticky.make}`);
            } else {
                sendLog('No se encontró el campo "Sticky Makes".', 'warn');
            }
        }

        const modelInp = findFilterInputByLabel(/^Sticky Models$/i);
        if (modelInp) {
            if (sticky.model || modelInp.value) {
                await setReactInputValue(modelInp, sticky.model || '', 'Sticky Models');
                if (sticky.model) appliedFilters.push(`Models=${sticky.model}`);
            }
        }

        const trimInp = findFilterInputByLabel(/^Sticky Trims$/i);
        if (trimInp && (sticky.trim || trimInp.value)) {
            await setReactInputValue(trimInp, sticky.trim || '', 'Sticky Trims');
            if (sticky.trim) appliedFilters.push(`Trims=${sticky.trim}`);
        }

        const bodyInp = findFilterInputByLabel(/^Sticky Body Styles$/i);
        if (bodyInp && (sticky.body_style || bodyInp.value)) {
            await setReactInputValue(bodyInp, sticky.body_style || '', 'Sticky Body Styles');
            if (sticky.body_style) appliedFilters.push(`BodyStyles=${sticky.body_style}`);
        }

        const fuelInp = findFilterInputByLabel(/^Sticky Fuel Types$/i);
        if (fuelInp && (sticky.fuel_type || fuelInp.value)) {
            await setReactInputValue(fuelInp, sticky.fuel_type || '', 'Sticky Fuel Types');
            if (sticky.fuel_type) appliedFilters.push(`FuelTypes=${sticky.fuel_type}`);
        }

        if (sticky.year) {
            const yrFloor = findFilterInputByLabel(/^Year Floor$/i);
            const yrCap = findFilterInputByLabel(/^Year Cap$/i);
            if (yrFloor) await setReactInputValue(yrFloor, String(sticky.year), 'Year Floor');
            if (yrCap) await setReactInputValue(yrCap, String(sticky.year), 'Year Cap');
            appliedFilters.push(`Year=${sticky.year}`);
        }

        if (sticky.max_price) {
            const priceInp = findFilterInputByLabel(/^(?:Internet\s*)?Price Cap$|^Max Price$/i);
            if (priceInp) {
                await setReactInputValue(priceInp, String(sticky.max_price), 'Price Cap');
                appliedFilters.push(`MaxPrice=${sticky.max_price}`);
            }
        }

        await sleep(600);

        // 5. Click bottom-right "Save" -> wait for confirmation dialog -> click "Save" again
        // NOTE: If this inventory config ALREADY existed with the exact same filters, Cox keeps the "Save" button disabled (gray).
        // Detect that cleanly and continue without stalling the page build!
        updateHud(`🦎 [4/4] Verificando / guardando inventario "${configName}"...`, 'busy');
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        await sleep(600);

        const findMainSaveBtn = () => {
            const btns = [...document.querySelectorAll('button')].filter(b => {
                if (!isVisible(b) || b.closest('[role="dialog"]')) return false;
                return /^Save$/i.test(normText(b));
            });
            return btns[btns.length - 1] || null;
        };

        const mainSaveBtn = await waitFor(findMainSaveBtn, 'botón "Save" inferior derecho', 8000);

        // Give React a brief window (up to 2s) in case Save is just finishing enabling after blur
        let saveEnabled = isEnabled(mainSaveBtn);
        if (!saveEnabled) {
            const waitEnd = Date.now() + 2000;
            while (Date.now() < waitEnd) {
                await sleep(250);
                const refreshed = findMainSaveBtn();
                if (refreshed && isEnabled(refreshed)) {
                    saveEnabled = true;
                    break;
                }
            }
        }

        let unchanged = false;
        if (!saveEnabled) {
            unchanged = true;
            updateHud(`🦎 ✅ Inventario "${configName}" ya existía sin cambios pendientes. Continuando...`, 'success');
            sendLog(`ℹ️ El inventario "${configName}" ya existía con esta misma configuración (botón Save deshabilitado/gris). Continuando con Composer sin trabar el flujo.`, 'info');
            await sleep(700);
        } else {
            await clickHuman(findMainSaveBtn() || mainSaveBtn, 'Botón "Save" principal');
            await sleep(800);

            // Wait for the small confirmation popup and click its "Save" button
            const confirmSaveBtn = await waitFor(() => {
                const dialogs = [...document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="Dialog" i]')].filter(isVisible);
                for (const d of dialogs) {
                    const btns = [...d.querySelectorAll('button')].filter(b => isVisible(b) && isEnabled(b) && /^(Save|Confirm|Yes|OK)$/i.test(normText(b)));
                    if (btns.length >= 1) return btns[btns.length - 1];
                }
                return null;
            }, 'ventanita de confirmación "Save"', 8000).catch(() => null);

            if (confirmSaveBtn) {
                await sleep(400);
                await clickHuman(confirmSaveBtn, 'Botón "Save" en ventana de confirmación');
                await sleep(1800);
            } else {
                sendLog('No apareció modal extra de confirmación (guardado directo).', 'info');
                await sleep(1200);
            }

            updateHud(`🦎 ✅ Inventario "${configName}" guardado (${appliedFilters.join(', ') || 'copia exacta'})!`, 'success');
            sendLog(`✅ Inventario "${configName}" guardado con éxito. Listo para usar como "auto-${configName}".`, 'success');
        }

        const resultPayload = {
            success: true,
            unchanged,
            configName,
            autoConfigId: `auto-${configName}`,
            appliedFilters
        };
        window.__coxInventoryBuildResult = resultPayload;
        try { chrome.runtime.sendMessage({ type: 'INVENTORY_CONFIG_COMPLETE', ...resultPayload }); } catch (e) {}
    } catch (err) {
        const diag = collectDiagnostics();
        updateHud(`❌ Error configurando "${configName}": ${err.message}`, 'error');
        sendLog(`❌ Falló configuración de inventario: ${err.message}`, 'error');
        const failPayload = {
            success: false,
            configName,
            error: err.message,
            diagnostics: diag
        };
        window.__coxInventoryBuildResult = failPayload;
        try { chrome.runtime.sendMessage({ type: 'INVENTORY_CONFIG_COMPLETE', ...failPayload }); } catch (e) {}
    }
})();
