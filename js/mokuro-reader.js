// ==========================================================================
// NIHONGO NO TORII - MOTOR DE LECTURA MOKURO (MOKURO WEB READER)
// ==========================================================================

(function() {
  'use strict';

  // Estado del lector Mokuro
  let mokuroState = {
    manga: null,             // Objeto con title, volume, pages
    currentPageIdx: 0,       // Índice de página actual (0-indexed)
    isR2L: true,             // Lectura tradicional de derecha a izquierda
    isDoublePage: false,     // Modo doble página (spread)
    isCascade: false,        // Modo cascada (lectura vertical continua)
    hasCover: true,          // La primera página es portada individual
    showOcr: true,           // Capa de texto OCR activa
    showBorders: false,      // Mostrar bordes en cajas de texto
    alwaysVisibleOcr: false, // Texto OCR siempre visible
    editableText: false,     // Texto editable para corregir OCR
    fontSize: 'auto',        // 'auto' o tamaño en px
    eInkMode: false,         // Modo tinta electrónica
    imageUrls: new Map(),    // Mapa: filename -> Object URL o ruta relativa
    activeTextBoxText: '',   // Texto de la caja seleccionada actualmente
    zoomMode: 'fit-screen',  // Modo de zoom activo: 'fit-screen' | 'fit-width' | 'original'
    isManualZoom: false,     // True si el usuario realizó un zoom manual con rueda o gesto
    manualScale: null,       // Escala personalizada para preservar entre páginas
    seriesVolumes: [],       // Lista ordenada de tomos de la serie activa (para pasar al siguiente)
    currentVolumeIndex: -1,  // Índice del tomo actual dentro de seriesVolumes
    mobileImmersive: true,   // Ocultar barras al leer en teléfono (tap central para mostrar/ocultar)
    mobileSwipeNav: true     // Navegación por swipe táctil izquierda/derecha
  };

  let pzInstance = null;        // Instancia de panzoom
  let stageWheelHandler = null; // Referencia al listener de scroll del stage (para limpieza)
  let _isProgrammaticZoom = false; // Bandera para distinguir ajustes automáticos de zoom manual del usuario
  let _isSwitchingReadingMode = false; // Bandera para bloquear scroll listener durante cambio horizontal/vertical
  let _isDraggingScrubber = false; // Bandera para evitar que el scroll sincronizado interfiera al arrastrar el slider

  // ========================================================================
  // CONFIGURACIÓN INDEPENDIENTE PARA TELÉFONO vs PC
  // ========================================================================
  const PREFS_KEY_DESKTOP = 'torii_mokuro_prefs';
  const PREFS_KEY_MOBILE = 'torii_mokuro_prefs_mobile';

  function isMobileDeviceDetected() {
    const isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0) || (window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
    // Dispositivos táctiles (teléfonos y tablets de 10" a 12.9") tanto en vertical como en horizontal
    if (isTouch && (window.innerWidth <= 1366 || window.innerHeight <= 1366)) return true;
    return window.innerWidth <= 820;
  }

  const LAZY_PAGES_MOBILE = true;

  function getActiveProfile() {
    return isMobileDeviceDetected() ? 'mobile' : 'desktop';
  }

  function isLazyPagesActive() {
    if (getActiveProfile() !== 'mobile') return false;
    try {
      const override = localStorage.getItem('torii_lazy_pages');
      if (override === '0') return false;
      if (override === '1') return true;
    } catch (e) {}
    return LAZY_PAGES_MOBILE;
  }

  // Calcular la posición exacta del tooltip respecto al thumb del slider
  // Los navegadores reservan thumbW/2 en cada extremo del track, así que hay que compensar
  function getSliderTooltipLeft(pct0to100, sliderEl) {
    const thumbW = 18; // Debe coincidir con el ancho del thumb en CSS
    const trackW = sliderEl ? sliderEl.clientWidth : 0;
    if (trackW <= thumbW) {
      return `${pct0to100}%`;
    }
    // Desplazamiento real del thumb: empieza en thumbW/2 y termina en trackW - thumbW/2
    const usable = trackW - thumbW;
    const pxFromLeft = (thumbW / 2) + (pct0to100 / 100) * usable;
    return `${(pxFromLeft / trackW * 100).toFixed(3)}%`;
  }

  // Sincronizar posición y texto del tooltip flotante del scrubber para que coincida siempre con el thumb
  function syncScrubberTooltip(pageNumber, totalPages) {
    const pageSlider = document.getElementById('reader-page-slider');
    const sliderTooltip = document.getElementById('slider-tooltip');
    if (!sliderTooltip || !pageSlider) return;

    sliderTooltip.textContent = `Pág. ${pageNumber}`;
    const total = Math.max(1, totalPages || (parseInt(pageSlider.max, 10) || 1));
    const isScrubberR2L = mokuroState.isR2L;
    const pct = isScrubberR2L
      ? 100 - ((pageNumber - 1) / Math.max(1, total - 1)) * 100
      : ((pageNumber - 1) / Math.max(1, total - 1)) * 100;
    sliderTooltip.style.left = getSliderTooltipLeft(pct, pageSlider);
  }

  // Cargar preferencias guardadas según el dispositivo (Móvil usa su propia clave, PC la suya)
  function loadSavedPreferences() {
    const isMobile = (getActiveProfile() === 'mobile');
    const storageKey = isMobile ? PREFS_KEY_MOBILE : PREFS_KEY_DESKTOP;

    // Valores por defecto diferenciados: en móvil jamás forzar doble página y ajustar al largo de la pantalla
    const defaults = isMobile ? {
      isR2L: true,
      isDoublePage: false,
      isCascade: false,
      hasCover: false,
      showBorders: false,
      alwaysVisibleOcr: false,
      editableText: false,
      zoomMode: 'fit-screen',
      mobileImmersive: true,
      mobileSwipeNav: true
    } : {
      isR2L: true,
      isDoublePage: false,
      isCascade: false,
      hasCover: true,
      showBorders: false,
      alwaysVisibleOcr: false,
      editableText: false,
      zoomMode: 'fit-screen',
      mobileImmersive: false,
      mobileSwipeNav: false
    };

    const saved = localStorage.getItem(storageKey);
    if (saved) {
      try {
        const p = JSON.parse(saved);
        if (p.isR2L !== undefined) mokuroState.isR2L = p.isR2L;
        if (p.isDoublePage !== undefined) mokuroState.isDoublePage = isMobile ? false : p.isDoublePage;
        if (p.isCascade !== undefined) mokuroState.isCascade = p.isCascade;
        if (p.hasCover !== undefined) mokuroState.hasCover = p.hasCover;
        if (p.showBorders !== undefined) mokuroState.showBorders = p.showBorders;
        if (p.alwaysVisibleOcr !== undefined) mokuroState.alwaysVisibleOcr = p.alwaysVisibleOcr;
        if (p.editableText !== undefined) mokuroState.editableText = p.editableText;
        if (p.zoomMode !== undefined) mokuroState.zoomMode = isMobile ? 'fit-screen' : p.zoomMode;
        if (p.mobileImmersive !== undefined) mokuroState.mobileImmersive = p.mobileImmersive;
        if (p.mobileSwipeNav !== undefined) mokuroState.mobileSwipeNav = p.mobileSwipeNav;
      } catch (e) {
        console.warn('Error al cargar preferencias de Mokuro:', e);
      }
    } else {
      mokuroState.isR2L = defaults.isR2L;
      mokuroState.isDoublePage = defaults.isDoublePage;
      mokuroState.isCascade = defaults.isCascade;
      mokuroState.hasCover = defaults.hasCover;
      mokuroState.showBorders = defaults.showBorders;
      mokuroState.alwaysVisibleOcr = defaults.alwaysVisibleOcr;
      mokuroState.editableText = defaults.editableText;
      mokuroState.zoomMode = defaults.zoomMode;
      mokuroState.mobileImmersive = defaults.mobileImmersive;
      mokuroState.mobileSwipeNav = defaults.mobileSwipeNav;
    }

    // En dispositivos móviles y tablets, asegurar que no se quede activa doble página
    if (isMobile) {
      mokuroState.isDoublePage = false;
    }

    mokuroState.fontSize = 'auto';
  }

  // Guardar preferencias en la clave que corresponda según perfil activo
  function savePreferences() {
    const isMobile = (getActiveProfile() === 'mobile');
    const storageKey = isMobile ? PREFS_KEY_MOBILE : PREFS_KEY_DESKTOP;

    const dataToSave = {
      isR2L: mokuroState.isR2L,
      isDoublePage: isMobile ? false : mokuroState.isDoublePage,
      isCascade: mokuroState.isCascade,
      hasCover: mokuroState.hasCover,
      showBorders: mokuroState.showBorders,
      alwaysVisibleOcr: mokuroState.alwaysVisibleOcr,
      editableText: mokuroState.editableText,
      zoomMode: mokuroState.zoomMode,
      fontSize: 'auto'
    };

    if (isMobile) {
      dataToSave.mobileImmersive = !!mokuroState.mobileImmersive;
      dataToSave.mobileSwipeNav = !!mokuroState.mobileSwipeNav;
    }

    localStorage.setItem(storageKey, JSON.stringify(dataToSave));
  }

  // Sincronizar checkboxes del menú con el estado
  function syncUIWithState() {
    const checkR2l = document.getElementById('chk-r2l');
    const checkCascade = document.getElementById('chk-cascade');
    const checkCover = document.getElementById('chk-has-cover');
    const checkOcr = document.getElementById('chk-enable-ocr');
    const checkBorders = document.getElementById('chk-show-borders');
    const checkAlwaysOcr = document.getElementById('chk-always-ocr');
    const checkEditable = document.getElementById('chk-editable-text');
    const checkEInk = document.getElementById('chk-eink-mode');

    if (checkR2l) checkR2l.checked = mokuroState.isR2L;
    if (checkCascade) checkCascade.checked = !!mokuroState.isCascade;
    if (checkCover) checkCover.checked = mokuroState.hasCover;
    if (checkOcr) checkOcr.checked = mokuroState.showOcr;
    if (checkBorders) checkBorders.checked = mokuroState.showBorders;
    if (checkAlwaysOcr) checkAlwaysOcr.checked = mokuroState.alwaysVisibleOcr;
    if (checkEditable) checkEditable.checked = mokuroState.editableText;
    if (checkEInk) checkEInk.checked = mokuroState.eInkMode;

    updateDoublePageToolbarBtn();
    updateCascadeToolbarBtn();
    updateZoomToggleBtn();
    updateFullscreenToolbarBtn();
    updateContainerClasses();
    syncNavDirectionUI();

    const wrapper = document.getElementById('mokuro-reader-wrapper');
    if (wrapper) {
      wrapper.classList.toggle('is-mobile-ui', getActiveProfile() === 'mobile');
    }
  }

  function syncNavDirectionUI() {
    const isR2L = mokuroState.isR2L;
    const isCascade = !!mokuroState.isCascade;
    const btnNext = document.getElementById('btn-next-page');
    const btnPrev = document.getElementById('btn-prev-page');
    const btnScrubberNext = document.getElementById('btn-scrubber-next');
    const btnScrubberPrev = document.getElementById('btn-scrubber-prev');
    const scrubberInner = document.querySelector('.scrubber-inner');
    const sliderWrap = document.querySelector('.scrubber-slider-wrap');
    const pageSlider = document.getElementById('reader-page-slider');
    const toolbarNav = document.getElementById('toolbar-page-nav');

    // Mantener coherencia absoluta entre todos los controles (barra superior, scrubber, teclado y clics):
    // En modo Manga (R2L): Avance / Siguiente hacia la izquierda (◀), Retroceso / Anterior hacia la derecha (▶)
    // En modo Occidental (LTR): Retroceso / Anterior hacia la izquierda (◀), Avance / Siguiente hacia la derecha (▶)
    const scrubberR2L = isR2L;

    const nextTitle = isCascade ? 'Página Siguiente (Bajar)' : 'Página Siguiente';
    const prevTitle = isCascade ? 'Página Anterior (Subir)' : 'Página Anterior';

    if (isR2L) {
      // Modo Manga / R2L: avance hacia la izquierda
      if (toolbarNav) toolbarNav.style.flexDirection = 'row';
      if (btnNext) {
        btnNext.textContent = '◀';
        btnNext.title = nextTitle;
      }
      if (btnPrev) {
        btnPrev.textContent = '▶';
        btnPrev.title = prevTitle;
      }
    } else {
      // Modo Occidental / LTR: avance hacia la derecha
      if (toolbarNav) toolbarNav.style.flexDirection = 'row-reverse';
      if (btnNext) {
        btnNext.textContent = '▶';
        btnNext.title = nextTitle;
      }
      if (btnPrev) {
        btnPrev.textContent = '◀';
        btnPrev.title = prevTitle;
      }
    }

    const dirStr = scrubberR2L ? 'rtl' : 'ltr';
    if (scrubberInner) scrubberInner.style.direction = dirStr;
    if (sliderWrap) sliderWrap.style.direction = dirStr;
    if (pageSlider) {
      pageSlider.style.direction = dirStr;
      pageSlider.setAttribute('dir', dirStr);
    }

    if (btnScrubberNext) {
      btnScrubberNext.textContent = scrubberR2L ? '◀' : '▶';
      btnScrubberNext.title = nextTitle;
    }
    if (btnScrubberPrev) {
      btnScrubberPrev.textContent = scrubberR2L ? '▶' : '◀';
      btnScrubberPrev.title = prevTitle;
    }
  }

  function updateDoublePageToolbarBtn() {
    const btn = document.getElementById('btn-toggle-double-page');
    const textEl = document.getElementById('double-page-btn-text');
    if (!btn) return;
    if (mokuroState.isDoublePage) {
      btn.classList.add('active');
      btn.title = 'Modo Doble Página ACTIVO (Clic para 1 Página)';
      if (textEl) textEl.textContent = 'Doble Pág.';
    } else {
      btn.classList.remove('active');
      btn.title = 'Modo 1 Página ACTIVO (Clic para Doble Página)';
      if (textEl) textEl.textContent = 'Doble Página';
    }
  }

  function updateCascadeToolbarBtn() {
    const btn = document.getElementById('btn-toggle-cascade');
    const textEl = document.getElementById('cascade-btn-text');
    if (!btn) return;
    if (mokuroState.isCascade) {
      btn.classList.add('active');
      btn.title = 'Lectura Vertical ACTIVA (Clic para cambiar a Horizontal)';
      if (textEl) textEl.textContent = 'Vertical';
    } else {
      btn.classList.remove('active');
      btn.title = 'Lectura Horizontal ACTIVA (Clic para cambiar a Vertical)';
      if (textEl) textEl.textContent = 'Horizontal';
    }
  }

  function updateFullscreenToolbarBtn() {
    const btn = document.getElementById('btn-toggle-fullscreen');
    const wrapper = document.getElementById('mokuro-reader-wrapper');
    const isFs = !!(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement ||
      (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) ||
      (window.innerHeight === screen.height && window.innerWidth === screen.width)
    );

    if (wrapper) {
      wrapper.classList.toggle('is-fullscreen', isFs);
    }

    if (btn) {
      btn.classList.toggle('active', isFs);
      btn.title = isFs ? 'Salir de Pantalla Completa (F11)' : 'Pantalla Completa (F11)';
      btn.setAttribute('aria-label', isFs ? 'Salir de Pantalla Completa (F11)' : 'Pantalla Completa (F11)');
      btn.innerHTML = isFs ? '🗗' : '⛶';
    }
  }

  function updateContainerClasses() {
    const container = document.getElementById('mokuro-pages-container');
    const wrapper = document.getElementById('mokuro-reader-wrapper');
    if (!container || !wrapper) return;

    if (mokuroState.isR2L) {
      container.classList.add('r2l-view');
    } else {
      container.classList.remove('r2l-view');
    }

    if (mokuroState.showBorders) {
      container.classList.add('show-ocr-borders');
    } else {
      container.classList.remove('show-ocr-borders');
    }

    if (mokuroState.alwaysVisibleOcr) {
      container.classList.add('ocr-always-visible');
    } else {
      container.classList.remove('ocr-always-visible');
    }

    if (!mokuroState.showOcr) {
      container.classList.add('ocr-disabled');
    } else {
      container.classList.remove('ocr-disabled');
    }

    if (mokuroState.eInkMode) {
      wrapper.classList.add('e-ink-mode');
    } else {
      wrapper.classList.remove('e-ink-mode');
    }

    document.body.classList.toggle('ocr-edit-mode', !!mokuroState.editableText);
    container.classList.toggle('ocr-edit-mode', !!mokuroState.editableText);
    const boxes = document.querySelectorAll('.textBox');
    boxes.forEach(b => b.contentEditable = mokuroState.editableText ? 'true' : 'false');
  }

  // ========================================================================
  // INICIALIZACIÓN DEL LECTOR Y PANZOOM
  // ========================================================================
  function getStagePageFitScale() {
    const stage = document.getElementById('mokuro-stage');
    const pc = document.getElementById('mokuro-pages-container');
    if (!stage || !pc) return 0.1;
    const visiblePages = pc.querySelectorAll('.mokuro-page.visible-page');
    if (visiblePages.length === 0) return 0.1;
    let totalW = 0, maxH = 0;
    visiblePages.forEach(p => {
      totalW += p.offsetWidth || parseInt(p.style.width, 10) || 800;
      maxH = Math.max(maxH, p.offsetHeight || parseInt(p.style.height, 10) || 1200);
    });
    if (totalW === 0 || maxH === 0) return 0.1;
    const isMobile = (getActiveProfile() === 'mobile');
    const padW = isMobile ? 0 : 20;
    const padH = isMobile ? 0 : 20;
    const stageW = Math.max(100, stage.clientWidth - padW);
    const stageH = Math.max(100, stage.clientHeight - padH);
    return Math.min(stageW / totalW, stageH / maxH);
  }

  function initPanzoom() {
    const pc = document.getElementById('mokuro-pages-container');
    const stage = document.getElementById('mokuro-stage');
    if (!pc || typeof panzoom !== 'function') return;

    // Limpiar instancia anterior
    if (pzInstance) {
      pzInstance.dispose();
      pzInstance = null;
    }

    // Eliminar listener de scroll anterior
    if (stageWheelHandler && stage) {
      stage.removeEventListener('wheel', stageWheelHandler);
      stageWheelHandler = null;
    }

    const initialFitScale = getStagePageFitScale();

    pzInstance = panzoom(pc, {
      bounds: false,
      maxZoom: 5,
      minZoom: initialFitScale > 0.05 ? initialFitScale : 0.1, // Escala adaptada exacta al largo de pantalla
      pinchSpeed: 0.85,        // Zoom táctil suave y amortiguado para móvil y tablet
      zoomSpeed: 0.08,         // Variación de zoom fluida sin saltos bruscos
      zoomDoubleClickSpeed: 1, // Desactivar zoom con doble clic
      enableTextSelection: false, // Evita que la selección de texto interfiera y congele el arrastre
      smoothScroll: false,     // Detener arrastre inmediatamente sin deslizamiento inercial fuera de bordes
      filterKey: () => true,  // Desactivar manejo de teclas de panzoom; lo gestionamos nosotros (flechas = navegar página)
      beforeMouseDown: function(e) {
        // En modo cascada, desactivar arrastre de panzoom para permitir selección de texto y scroll
        if (mokuroState.isCascade) {
          return true;
        }
        // Bloquear arrastre con clic derecho o central (el derecho abre el popup Torii)
        if (e.button !== 0) {
          return true;
        }
        // Bloquear arrastre en barras de herramientas, popups y controles
        if (e.target.closest('.mokuro-toolbar') || e.target.closest('.torii-quick-popup') || e.target.closest('.reader-bottom-scrubber')) {
          return true;
        }
        // Si el modo editable está activo y el clic es sobre un cuadro de texto, ceder el evento
        if (mokuroState.editableText && e.target.closest('.textBox')) {
          return true;
        }
        // Permitir arrastre fluido con clic izquierdo cuando hay zoom activo
        if (pzInstance) {
          const currentScale = pzInstance.getTransform().scale;
          const minZ = pzInstance.getMinZoom ? pzInstance.getMinZoom() : 0.05;
          if (currentScale > minZ + 0.005) {
            return false; // Habilitar drag suave sin trabarse
          }
        }
        // Sin zoom: la página permanece fija en pantalla
        return true;
      },
      beforeWheel: function(e) {
        if (mokuroState.isCascade) {
          return true;
        }
        // Ctrl+scroll → zoom manejado por panzoom
        // Scroll normal → manejado por handleStageScroll (bloqueamos panzoom aquí)
        return !e.ctrlKey;
      }
    });

    // Prevenir el arrastre nativo de imágenes/elementos de HTML5 que deja el cursor pegado
    if (stage) {
      stage.ondragstart = (e) => e.preventDefault();
    }

    // Limitar arrastre a los bordes del manga
    pzInstance.on('pan', clampPan);

    // Auto-centrado al alejar, actualización de clase de cursor y confinamiento a bordes en zoom
    let _autocentering = false;
    pzInstance.on('zoom', function() {
      clampPan();
      if (_autocentering) return;
      const t = pzInstance.getTransform();
      const minZ = (pzInstance.getMinZoom ? pzInstance.getMinZoom() : getStagePageFitScale()) || 0.1;

      // Asegurar que la escala nunca caiga por debajo del tamaño de la página
      if (t.scale < minZ) {
        _isProgrammaticZoom = true;
        pzInstance.zoomAbs(t.x, t.y, minZ);
        _isProgrammaticZoom = false;
      }

      if (stage) {
        stage.classList.toggle('is-zoomed', t.scale > minZ + 0.005);
      }

      if (!_isProgrammaticZoom) {
        // Zoom realizado manualmente por el usuario (Ctrl+rueda, gestos táctiles, etc.)
        if (t.scale > minZ + 0.005) {
          mokuroState.isManualZoom = true;
          mokuroState.manualScale = t.scale;
        } else {
          mokuroState.isManualZoom = false;
          mokuroState.manualScale = null;
        }
      }

      if (t.scale <= minZ + 0.002) {
        _autocentering = true;
        mokuroState.isManualZoom = false;
        mokuroState.manualScale = null;
        applyCurrentZoomMode();
        requestAnimationFrame(() => { _autocentering = false; });
      }
    });

    // Listener de scroll del stage: scroll normal = desplazarse, Ctrl+scroll = zoom (panzoom)
    stageWheelHandler = handleStageScroll;
    if (stage) {
      stage.addEventListener('wheel', stageWheelHandler, { passive: false });
      stage.classList.toggle('panzoom-active', !mokuroState.isCascade);
    }
  }

  // ========================================================================
  // LIMITAR DESPLAZAMIENTO (PAN CLAMPING) A LOS BORDES DE LA PÁGINA DEL MANGA
  // ========================================================================
  function clampPan() {
    if (!pzInstance) return;
    const stage = document.getElementById('mokuro-stage');
    const pc = document.getElementById('mokuro-pages-container');
    if (!stage || !pc) return;

    const transform = pzInstance.getTransform();
    const scale = transform.scale;
    if (!scale) return;

    const visiblePages = pc.querySelectorAll('.mokuro-page.visible-page');
    if (visiblePages.length === 0) return;

    let totalW = 0, maxH = 0;
    visiblePages.forEach(p => {
      totalW += p.offsetWidth || parseInt(p.style.width, 10) || 800;
      maxH = Math.max(maxH, p.offsetHeight || parseInt(p.style.height, 10) || 1200);
    });
    if (totalW === 0 || maxH === 0) return;

    const scaledW = totalW * scale;
    const scaledH = maxH * scale;
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;

    // Confinar horizontal: si cabe en pantalla se centra; si es más ancha no permite arrastrar fuera de los bordes
    if (scaledW <= stageW) {
      transform.x = (stageW - scaledW) / 2;
    } else {
      transform.x = Math.max(stageW - scaledW, Math.min(0, transform.x));
    }

    // Confinar vertical: si cabe en pantalla se centra; si es más alta no permite arrastrar fuera de los bordes
    if (scaledH <= stageH) {
      transform.y = (stageH - scaledH) / 2;
    } else {
      transform.y = Math.max(stageH - scaledH, Math.min(0, transform.y));
    }
  }

  // ========================================================================
  // SCROLL MANUAL DEL STAGE (RUEDA SIN CTRL = DESPLAZARSE POR LA PÁGINA)
  // ========================================================================
  function handleStageScroll(e) {
    // Si estamos en modo cascada, permitir el scroll vertical nativo o interceptar Ctrl+rueda para zoom
    if (mokuroState.isCascade) {
      if (e.ctrlKey) {
        e.preventDefault();
        handleCascadeWheelZoom(e);
      }
      return;
    }
    // Ctrl+scroll lo maneja panzoom (zoom) — solo prevenimos el scroll de página
    if (e.ctrlKey) {
      e.preventDefault();
      return;
    }
    if (!pzInstance) return;
    e.preventDefault();

    const stage = document.getElementById('mokuro-stage');
    const pc = document.getElementById('mokuro-pages-container');
    if (!stage || !pc) return;

    const scrollSpeed = 1.2;
    const deltaX = -(e.deltaX || 0) * scrollSpeed;
    const deltaY = -(e.deltaY || 0) * scrollSpeed;

    const transform = pzInstance.getTransform();
    const scale = transform.scale;

    // Calcular dimensiones del contenido escalado
    const visiblePages = pc.querySelectorAll('.mokuro-page.visible-page');
    let totalW = 0, maxH = 0;
    visiblePages.forEach(p => {
      totalW += p.offsetWidth || parseInt(p.style.width, 10) || 800;
      maxH = Math.max(maxH, p.offsetHeight || parseInt(p.style.height, 10) || 1200);
    });

    const scaledW = totalW * scale;
    const scaledH = maxH * scale;
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;

    let newX = transform.x + deltaX;
    let newY = transform.y + deltaY;

    // Clamp horizontal: centrar si cabe, limitar si es más ancho que el stage
    if (scaledW <= stageW) {
      newX = (stageW - scaledW) / 2;
    } else {
      newX = Math.max(stageW - scaledW, Math.min(0, newX));
    }

    // Clamp vertical: centrar si cabe, limitar si es más alto que el stage
    if (scaledH <= stageH) {
      newY = (stageH - scaledH) / 2;
    } else {
      newY = Math.max(stageH - scaledH, Math.min(0, newY));
    }

    pzInstance.moveTo(newX, newY);
  }

  let _cascadeWheelZoomRaf = null;
  let _accumulatedWheelFactor = 1.0;
  let _lastWheelClientX = null;
  let _lastWheelClientY = null;

  // Zoom con rueda de ratón (Ctrl + Wheel) en Modo Cascada suavizado con requestAnimationFrame
  function handleCascadeWheelZoom(e) {
    const delta = -Math.sign(e.deltaY);
    if (delta === 0) return;
    const factor = delta > 0 ? 1.08 : (1 / 1.08);
    _accumulatedWheelFactor *= factor;
    _lastWheelClientX = e.clientX;
    _lastWheelClientY = e.clientY;

    if (!_cascadeWheelZoomRaf) {
      _cascadeWheelZoomRaf = requestAnimationFrame(() => {
        cascadeZoomStep(_accumulatedWheelFactor, _lastWheelClientX, _lastWheelClientY);
        _accumulatedWheelFactor = 1.0;
        _cascadeWheelZoomRaf = null;
      });
    }
  }

  // Ajuste de paso de zoom en Modo Cascada
  function cascadeZoomStep(factor, clientX, clientY) {
    if (!mokuroState.isCascade) return;
    let currentScale = (mokuroState.isManualZoom && mokuroState.manualScale) ? mokuroState.manualScale : 1.0;
    let newScale = currentScale * factor;
    // Límites de escala: en móvil/fit-screen el límite mínimo es 1.0 (pantalla completa a su largo)
    const minCascadeScale = (getActiveProfile() === 'mobile' || mokuroState.zoomMode === 'fit-screen') ? 1.0 : 0.5;
    newScale = Math.max(minCascadeScale, Math.min(4.0, newScale));

    // Si regresa a ~1.0, restablecer zoom manual
    if (Math.abs(newScale - 1.0) < 0.04 && factor < 1.0) {
      newScale = 1.0;
      mokuroState.isManualZoom = false;
      mokuroState.manualScale = null;
    } else {
      mokuroState.isManualZoom = (newScale > 1.01);
      mokuroState.manualScale = (newScale > 1.01) ? newScale : null;
    }

    applyCascadePageSizing(clientX, clientY, true);
  }

  // Arrastre con ratón (Pan-by-drag) para Modo Cascada cuando hay zoom activo
  function initCascadeDragPan() {
    const stage = document.getElementById('mokuro-stage');
    if (!stage) return;

    let isDown = false;
    let startX = 0;
    let startY = 0;
    let scrollLeft = 0;
    let scrollTop = 0;
    let hasMoved = false;

    stage.addEventListener('mousedown', (e) => {
      if (!mokuroState.isCascade) return;
      if (e.button !== 0) return; // Solo botón principal izquierdo
      // Solo arrastrar si hay zoom activo o el contenido excede el stage
      if (!stage.classList.contains('is-zoomed') && stage.scrollHeight <= stage.clientHeight && stage.scrollWidth <= stage.clientWidth) {
        return;
      }
      // No iniciar arrastre si el clic es sobre texto OCR (para permitir selección Yomitan), controles o botones
      if (e.target.closest('.textBox') ||
          e.target.closest('.mokuro-toolbar') ||
          e.target.closest('.torii-quick-popup') ||
          e.target.closest('.reader-bottom-scrubber') ||
          e.target.closest('button') ||
          e.target.closest('input')) {
        return;
      }

      isDown = true;
      hasMoved = false;
      startX = e.clientX;
      startY = e.clientY;
      scrollLeft = stage.scrollLeft;
      scrollTop = stage.scrollTop;
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDown || !mokuroState.isCascade) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!hasMoved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
        hasMoved = true;
        stage.classList.add('is-dragging');
      }
      if (hasMoved) {
        e.preventDefault();
        stage.scrollLeft = scrollLeft - dx;
        stage.scrollTop = scrollTop - dy;
      }
    });

    const stopDrag = () => {
      if (!isDown) return;
      isDown = false;
      stage.classList.remove('is-dragging');
    };

    window.addEventListener('mouseup', stopDrag);
  }

  // Gesto táctil de pellizco (Pinch-to-zoom) en Modo Cascada
  function initCascadePinchZoom() {
    const stage = document.getElementById('mokuro-stage');
    if (!stage) return;

    let initialDist = 0;
    let initialScale = 1.0;
    let centerX = 0;
    let centerY = 0;
    let isPinching = false;

    stage.addEventListener('touchstart', (e) => {
      if (!mokuroState.isCascade) return;
      if (e.touches.length === 2) {
        isPinching = true;
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        initialDist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
        centerX = (t1.clientX + t2.clientX) / 2;
        centerY = (t1.clientY + t2.clientY) / 2;
        initialScale = (mokuroState.isManualZoom && mokuroState.manualScale) ? mokuroState.manualScale : 1.0;
      }
    }, { passive: true });

    let _cascadePinchTicking = false;
    stage.addEventListener('touchmove', (e) => {
      if (!mokuroState.isCascade || !isPinching) return;
      if (e.touches.length === 2) {
        e.preventDefault();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const currentDist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
        if (initialDist > 0) {
          const factor = currentDist / initialDist;
          let targetScale = initialScale * factor;
          const minCascadeScale = (getActiveProfile() === 'mobile' || mokuroState.zoomMode === 'fit-screen') ? 1.0 : 0.5;
          targetScale = Math.max(minCascadeScale, Math.min(4.0, targetScale));
          if (targetScale <= 1.02) {
            mokuroState.isManualZoom = false;
            mokuroState.manualScale = null;
          } else {
            mokuroState.isManualZoom = true;
            mokuroState.manualScale = targetScale;
          }
          if (!_cascadePinchTicking) {
            requestAnimationFrame(() => {
              applyCascadePageSizing(centerX, centerY, true);
              _cascadePinchTicking = false;
            });
            _cascadePinchTicking = true;
          }
        }
      }
    }, { passive: false });

    const endPinch = () => {
      if (isPinching) {
        isPinching = false;
        if (mokuroState.manualScale && Math.abs(mokuroState.manualScale - 1.0) < 0.04) {
          mokuroState.isManualZoom = false;
          mokuroState.manualScale = null;
          applyCascadePageSizing();
        }
      }
    };

    stage.addEventListener('touchend', endPinch);
    stage.addEventListener('touchcancel', endPinch);
  }

  // ========================================================================
  // GESTOS TÁCTILES MÓVILES (SWIPE Y MODO INMERSIVO TAP)
  // ========================================================================
  function toggleImmersiveBars(forceState) {
    const wrapper = document.getElementById('mokuro-reader-wrapper');
    if (!wrapper) return;
    if (typeof forceState === 'boolean') {
      wrapper.classList.toggle('immersive-ui-hidden', forceState);
    } else {
      wrapper.classList.toggle('immersive-ui-hidden');
    }
  }

  function initMobileGestures() {
    const stage = document.getElementById('mokuro-stage');
    if (!stage) return;

    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    let touchMoved = false;

    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      touchStartTime = Date.now();
      touchMoved = false;
    }, { passive: true });

    stage.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = Math.abs(t.clientX - touchStartX);
      const dy = Math.abs(t.clientY - touchStartY);
      if (dx > 10 || dy > 10) {
        touchMoved = true;
      }
    }, { passive: true });

    stage.addEventListener('touchend', (e) => {
      if (e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - touchStartX;
      const dy = t.clientY - touchStartY;
      const duration = Date.now() - touchStartTime;

      // 1. Detectar Tap en zona central para modo inmersivo (ocultar/mostrar barras de herramientas)
      if (!touchMoved && duration < 320) {
        const target = e.target;
        if (target.closest('.textBox') ||
            target.closest('.mokuro-toolbar') ||
            target.closest('.torii-quick-popup') ||
            target.closest('.reader-bottom-scrubber') ||
            target.closest('.modal-overlay-manga') ||
            target.closest('button') ||
            target.closest('input') ||
            target.closest('select')) {
          return;
        }

        const relX = t.clientX / window.innerWidth;
        const relY = t.clientY / window.innerHeight;
        // Zona central segura (alejada de bordes izquierdo y derecho donde están las nav-edge-zones)
        if (relX > 0.22 && relX < 0.78 && relY > 0.15 && relY < 0.85) {
          if (mokuroState.mobileImmersive) {
            toggleImmersiveBars();
            return;
          }
        }
      }

      // 2. Detectar Swipe Horizontal para cambiar de página (solo en modo horizontal / no cascada)
      if (mokuroState.mobileSwipeNav && !mokuroState.isCascade && touchMoved) {
        // Si hay zoom activo en panzoom, no pasar página para permitir explorar la viñeta
        if (pzInstance) {
          const currentScale = pzInstance.getTransform ? pzInstance.getTransform().scale : 1.0;
          const minZ = pzInstance.getMinZoom ? pzInstance.getMinZoom() : 0.05;
          if (currentScale > minZ + 0.08) {
            return;
          }
        }

        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (absX > 40 && absX > absY * 1.3 && duration < 550) {
          if (mokuroState.isR2L) {
            // Lectura japonesa derecha a izquierda: swipe hacia la izquierda avanza página
            if (dx < 0) {
              nextPage();
            } else {
              prevPage();
            }
          } else {
            // Lectura occidental izquierda a derecha
            if (dx > 0) {
              nextPage();
            } else {
              prevPage();
            }
          }
        }
      }
    }, { passive: true });
  }



  let currentMangaKey = null;
  let _lastMobileWindowKey = null;

  function notifyMobileWindow(centerIdx, mode) {
    if (!isLazyPagesActive()) return;
    if (!mokuroState.imageUrls || typeof mokuroState.imageUrls.syncMobileWindow !== 'function') return;
    const mangaId = mokuroState.manga ? (mokuroState.manga.id || mokuroState.manga.title || '') : '';
    const key = `${mangaId}|${centerIdx}|${mode}`;
    if (key === _lastMobileWindowKey) return;
    _lastMobileWindowKey = key;
    mokuroState.imageUrls.syncMobileWindow(centerIdx, mode);
  }

  // Resolver URL de imagen en el mapa de imágenes locales
  function getImageUrl(imgPath) {
    if (!imgPath) return '';
    if (imgPath.startsWith('blob:') || imgPath.startsWith('data:') || imgPath.startsWith('http')) {
      return imgPath;
    }

    const clean = decodeURIComponent(imgPath).replace(/\\/g, '/');
    const base = clean.split('/').pop().trim();
    const baseLower = base.toLowerCase();

    // 1. Búsqueda directa
    if (mokuroState.imageUrls.has(base)) return mokuroState.imageUrls.get(base);
    if (mokuroState.imageUrls.has(clean)) return mokuroState.imageUrls.get(clean);
    if (mokuroState.imageUrls.has(imgPath)) return mokuroState.imageUrls.get(imgPath);
    if (mokuroState.imageUrls.has(baseLower)) return mokuroState.imageUrls.get(baseLower);

    // 2. Búsqueda sin distinguir mayúsculas ni carpetas
    for (const [k, url] of mokuroState.imageUrls.entries()) {
      const kBase = k.replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
      if (kBase === baseLower) return url;
    }

    // 3. Si existe resolveAsync, devolver '' para resolver bajo demanda; si no, fallback a ruta tal cual
    if (mokuroState.imageUrls && typeof mokuroState.imageUrls.resolveAsync === 'function') {
      return '';
    }
    return clean;
  }

  // Aplica el modo de zoom actualmente guardado (se llama al cambiar de página)
  function applyCurrentZoomMode() {
    if (mokuroState.isCascade) {
      applyCascadePageSizing();
      return;
    }
    if (mokuroState.isManualZoom && mokuroState.manualScale) {
      _applyManualZoom(mokuroState.manualScale);
      return;
    }
    switch (mokuroState.zoomMode) {
      case 'fit-width': _applyFitToWidth(); break;
      case 'original':  _applyOriginal();   break;
      default:          _applyFitToScreen(); break;
    }
  }

  // Ajuste de tamaño de páginas para Modo Cascada (Lectura Vertical) con anclaje visual
  function applyCascadePageSizing(focalX, focalY, preserveAnchor = true) {
    const stage = document.getElementById('mokuro-stage');
    const container = document.getElementById('mokuro-pages-container');
    if (!stage || !container || !mokuroState.manga) return;

    const pages = container.querySelectorAll('.mokuro-page');
    if (pages.length === 0) return;

    const stageRect = stage.getBoundingClientRect();
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;

    // 1. Determinar punto de ancla visual antes de modificar tamaños
    let targetPage = null;
    let relX = 0.5;
    let relY = 0.5;
    const anchorX = (focalX !== undefined && focalX !== null) ? focalX : (stageRect.left + stageRect.width / 2);
    const anchorY = (focalY !== undefined && focalY !== null) ? focalY : (stageRect.top + stageRect.height / 2);

    if (preserveAnchor) {
      // Usar la página activa conocida para evitar iterar sobre cientos de elementos
      const curEl = document.getElementById(`mokuro-page-${mokuroState.currentPageIdx}`);
      if (curEl) {
        const r = curEl.getBoundingClientRect();
        if (anchorY >= r.top && anchorY <= r.bottom) {
          targetPage = curEl;
        }
      }
      if (!targetPage) {
        // Si el ancla no está exactamente en la página activa, probar vecinas inmediatas
        for (let offset of [-1, 1, -2, 2]) {
          const neighbor = document.getElementById(`mokuro-page-${mokuroState.currentPageIdx + offset}`);
          if (neighbor) {
            const r = neighbor.getBoundingClientRect();
            if (anchorY >= r.top && anchorY <= r.bottom) {
              targetPage = neighbor;
              break;
            }
          }
        }
      }
      if (!targetPage && pages.length > 0) {
        targetPage = curEl || pages[0];
      }
      if (targetPage) {
        const r = targetPage.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          relX = (anchorX - r.left) / r.width;
          relY = (anchorY - r.top) / r.height;
        }
      }
    }

    // 2. Aplicar escala a cada página según modo y escala manual
    // En modo por defecto (fit-screen / Largo), la página se ve por completo (ancho y alto) como en modo horizontal
    const isDouble = !!mokuroState.isDoublePage;
    const isMobile = (getActiveProfile() === 'mobile');
    const padding = isMobile ? 0 : 32;
    const availW = Math.max(100, stageW - padding);
    const availH = Math.max(100, stageH - padding);

    pages.forEach(p => {
      const origW = parseInt(p.style.width, 10) || 800;
      const origH = parseInt(p.style.height, 10) || 1200;

      // Dimensiones de la unidad mostrada (1 página o spread de 2 páginas)
      const unitW = isDouble ? (origW * 2) : origW;
      const unitH = origH;

      let baseScale;
      if (mokuroState.zoomMode === 'fit-width') {
        // Ajustar al ancho completo del visor
        baseScale = availW / unitW;
      } else if (mokuroState.zoomMode === 'original') {
        // Escala 1:1 original
        baseScale = 1.0;
      } else {
        // fit-screen (Largo por defecto): la página (o doble página) se ve por completo en pantalla como en horizontal
        baseScale = Math.min(availW / unitW, availH / unitH);
      }

      let finalScale = baseScale;
      if (mokuroState.isManualZoom && mokuroState.manualScale) {
        finalScale = baseScale * mokuroState.manualScale;
      }

      const scaleStr = finalScale.toFixed(4);
      if (p.style.zoom !== scaleStr) {
        p.style.zoom = scaleStr;
      }
    });

    // 3. Restaurar posición de scroll para mantener el punto de ancla perfectamente estable
    if (preserveAnchor && targetPage) {
      const newR = targetPage.getBoundingClientRect();
      const newScreenX = newR.left + relX * newR.width;
      const newScreenY = newR.top + relY * newR.height;
      const deltaX = newScreenX - anchorX;
      const deltaY = newScreenY - anchorY;
      stage.scrollLeft += deltaX;
      stage.scrollTop += deltaY;
    }

    // 4. Actualizar clase is-zoomed para cursor y drag en el stage
    const isZoomed = (mokuroState.isManualZoom && (mokuroState.manualScale > 1.03 || mokuroState.manualScale < 0.97)) ||
                     (mokuroState.zoomMode === 'fit-width') ||
                     (mokuroState.zoomMode === 'original');
    stage.classList.toggle('is-zoomed', !!isZoomed);
  }

  function resetCascadePageSizing() {
    const container = document.getElementById('mokuro-pages-container');
    if (!container) return;
    const pages = container.querySelectorAll('.mokuro-page');
    pages.forEach(p => {
      p.style.zoom = '';
      p.classList.remove('spread-page-left', 'spread-page-right');
    });
  }

  // ── Funciones públicas (guardan el modo) ──────────────────────────────────
  function zoomFitToScreen() {
    mokuroState.isManualZoom = false;
    mokuroState.manualScale = null;
    mokuroState.zoomMode = 'fit-screen';
    _applyFitToScreen();
    updateZoomToggleBtn();
  }

  function zoomFitToWidth() {
    mokuroState.isManualZoom = false;
    mokuroState.manualScale = null;
    mokuroState.zoomMode = 'fit-width';
    _applyFitToWidth();
    updateZoomToggleBtn();
  }

  function toggleZoomFit() {
    if (mokuroState.zoomMode === 'fit-width') {
      zoomFitToScreen();
    } else {
      zoomFitToWidth();
    }
  }

  function updateZoomToggleBtn() {
    const btn = document.getElementById('btn-zoom-toggle') || document.getElementById('btn-zoom-fit-screen');
    const iconEl = document.getElementById('zoom-toggle-icon');
    const textEl = document.getElementById('zoom-toggle-text');
    if (!btn) return;

    if (mokuroState.zoomMode === 'fit-width') {
      btn.title = 'Ajuste actual: Ancho (Clic para alternar a Largo)';
      if (iconEl) iconEl.textContent = '↔';
      if (textEl) textEl.textContent = 'Ancho';
      btn.classList.add('active');
    } else {
      btn.title = 'Ajuste actual: Largo (Clic para alternar a Ancho)';
      if (iconEl) iconEl.textContent = '↕';
      if (textEl) textEl.textContent = 'Largo';
      btn.classList.remove('active');
    }
  }

  function zoomOriginal() {
    mokuroState.isManualZoom = false;
    mokuroState.manualScale = null;
    mokuroState.zoomMode = 'original';
    _applyOriginal();
  }

  // ── Implementaciones internas ─────────────────────────────────────────────
  function _applyManualZoom(scale) {
    if (mokuroState.isCascade) {
      mokuroState.manualScale = scale;
      applyCascadePageSizing();
      return;
    }
    const stage = document.getElementById('mokuro-stage');
    const pc = document.getElementById('mokuro-pages-container');
    if (!stage || !pc || !pzInstance) return;

    const visiblePages = pc.querySelectorAll('.mokuro-page.visible-page');
    if (visiblePages.length === 0) return;

    let totalW = 0;
    let maxH = 0;
    visiblePages.forEach(p => {
      const w = p.offsetWidth || parseInt(p.style.width, 10) || 800;
      const h = p.offsetHeight || parseInt(p.style.height, 10) || 1200;
      totalW += w;
      maxH = Math.max(maxH, h);
    });
    if (totalW === 0 || maxH === 0) return;

    const minZ = pzInstance.getMinZoom ? pzInstance.getMinZoom() : 0.05;
    const finalScale = Math.max(minZ, Math.min(6, scale));

    const scaledW = totalW * finalScale;
    const scaledH = maxH * finalScale;
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;

    let x = 0;
    if (scaledW <= stageW) {
      x = (stageW - scaledW) / 2;
    } else {
      // En lectura japonesa (R2L) comenzar en esquina superior derecha
      x = mokuroState.isR2L ? (stageW - scaledW) : 0;
    }

    let y = 0;
    if (scaledH <= stageH) {
      y = (stageH - scaledH) / 2;
    } else {
      y = 0;
    }

    _isProgrammaticZoom = true;
    pzInstance.zoomAbs(0, 0, finalScale);
    pzInstance.moveTo(x, y);
    _isProgrammaticZoom = false;

    stage.classList.toggle('is-zoomed', finalScale > minZ + 0.005);
  }

  function _applyFitToScreen() {
    if (mokuroState.isCascade) {
      applyCascadePageSizing();
      return;
    }
    const stage = document.getElementById('mokuro-stage');
    const pc = document.getElementById('mokuro-pages-container');
    if (!stage || !pc || !pzInstance) return;

    const visiblePages = pc.querySelectorAll('.mokuro-page.visible-page');
    if (visiblePages.length === 0) return;

    let totalW = 0;
    let maxH = 0;
    visiblePages.forEach(p => {
      const w = p.offsetWidth || parseInt(p.style.width, 10) || 800;
      const h = p.offsetHeight || parseInt(p.style.height, 10) || 1200;
      totalW += w;
      maxH = Math.max(maxH, h);
    });

    if (totalW === 0 || maxH === 0) return;

    const isMobile = (getActiveProfile() === 'mobile');
    const padW = isMobile ? 0 : 20;
    const padH = isMobile ? 0 : 20;
    const stageW = Math.max(100, stage.clientWidth - padW);
    const stageH = Math.max(100, stage.clientHeight - padH);
    const scale = Math.min(stageW / totalW, stageH / maxH);

    // Limitar el minZoom dinámicamente: el ajuste al largo es el límite absoluto de alejamiento
    if (pzInstance && pzInstance.setMinZoom) {
      pzInstance.setMinZoom(scale);
    }

    const scaledW = totalW * scale;
    const scaledH = maxH * scale;
    // Centrar horizontal y verticalmente dentro del stage
    const x = Math.max(0, (stage.clientWidth - scaledW) / 2);
    const y = Math.max(0, (stage.clientHeight - scaledH) / 2);

    _isProgrammaticZoom = true;
    pzInstance.zoomAbs(0, 0, scale);
    pzInstance.moveTo(x, y);
    _isProgrammaticZoom = false;
    stage.classList.remove('is-zoomed');
  }

  function _applyFitToWidth() {
    if (mokuroState.isCascade) {
      applyCascadePageSizing();
      return;
    }
    const stage = document.getElementById('mokuro-stage');
    const pc = document.getElementById('mokuro-pages-container');
    if (!stage || !pc || !pzInstance) return;

    const visiblePages = pc.querySelectorAll('.mokuro-page.visible-page');
    if (visiblePages.length === 0) return;

    let totalW = 0;
    let maxH = 0;
    visiblePages.forEach(p => {
      const w = p.offsetWidth || parseInt(p.style.width, 10) || 800;
      const h = p.offsetHeight || parseInt(p.style.height, 10) || 1200;
      totalW += w;
      maxH = Math.max(maxH, h);
    });
    if (totalW === 0) return;

    const isMobile = (getActiveProfile() === 'mobile');
    const padW = isMobile ? 0 : 20;
    const padH = isMobile ? 0 : 20;
    const stageW = Math.max(100, stage.clientWidth - padW);
    const scale = stageW / totalW;
    const scaledW = totalW * scale;
    const scaledH = maxH * scale;
    const x = Math.max(0, (stage.clientWidth - scaledW) / 2);
    // Centrar verticalmente si cabe; si no, iniciar desde arriba
    const y = scaledH < stage.clientHeight
      ? Math.max(0, (stage.clientHeight - scaledH) / 2)
      : 0;

    // Limitar el zoom mínimo: la página ajustada a su largo para evitar alejamiento excesivo
    const fitScreenScale = Math.min(stageW / totalW, Math.max(100, stage.clientHeight - padH) / maxH);
    const minAllowedZoom = Math.min(scale, fitScreenScale);
    if (pzInstance && pzInstance.setMinZoom) {
      pzInstance.setMinZoom(minAllowedZoom);
    }

    _isProgrammaticZoom = true;
    pzInstance.zoomAbs(0, 0, scale);
    pzInstance.moveTo(x, y);
    _isProgrammaticZoom = false;
    stage.classList.add('is-zoomed');
  }

  function _applyOriginal() {
    if (mokuroState.isCascade) {
      applyCascadePageSizing();
      return;
    }
    const stage = document.getElementById('mokuro-stage');
    const pc = document.getElementById('mokuro-pages-container');
    if (!stage || !pc || !pzInstance) return;

    const visiblePages = pc.querySelectorAll('.mokuro-page.visible-page');
    let totalW = 0;
    let maxH = 0;
    visiblePages.forEach(p => {
      totalW += p.offsetWidth || parseInt(p.style.width, 10) || 800;
      maxH = Math.max(maxH, p.offsetHeight || parseInt(p.style.height, 10) || 1200);
    });

    if (totalW === 0 || maxH === 0) return;

    // Limitar el zoom mínimo al tamaño de la página en pantalla
    const fitScreenScale = Math.min((stage.clientWidth - 20) / totalW, (stage.clientHeight - 20) / maxH);
    if (pzInstance.setMinZoom) {
      pzInstance.setMinZoom(fitScreenScale);
    }

    // Centrar horizontal y verticalmente a escala 1:1
    const x = Math.max(0, (stage.clientWidth - totalW) / 2);
    const y = Math.max(0, (stage.clientHeight - maxH) / 2);

    _isProgrammaticZoom = true;
    pzInstance.zoomAbs(0, 0, 1);
    pzInstance.moveTo(x, y);
    _isProgrammaticZoom = false;
    stage.classList.add('is-zoomed');
  }

  function toggleFullScreen() {
    const wrapper = document.getElementById('mokuro-reader-wrapper');
    const isFs = !!(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement
    );

    if (!isFs) {
      if (wrapper) {
        const req = wrapper.requestFullscreen ||
                    wrapper.webkitRequestFullscreen ||
                    wrapper.mozRequestFullScreen ||
                    wrapper.msRequestFullscreen;
        if (req) {
          req.call(wrapper).catch(err => console.warn('Error al activar pantalla completa:', err));
        }
      }
    } else {
      const exit = document.exitFullscreen ||
                   document.webkitExitFullscreen ||
                   document.mozCancelFullScreen ||
                   document.msExitFullscreen;
      if (exit) {
        exit.call(document).catch(err => console.warn('Error al salir de pantalla completa:', err));
      }
    }
    setTimeout(updateFullscreenToolbarBtn, 60);
  }

  const PROGRESS_THROTTLE_MS = 1500;
  const progressThrottleMap = new Map();

  function commitReadProgressToDB(mangaId, pageIdx) {
    if (!mangaId || !window.ToriiMangaDB) return;
    window.ToriiMangaDB.updateProgress(mangaId, pageIdx);

    // Refrescar la cuadrícula de la biblioteca de forma diferida para que
    // la portada frontal refleje el tomo que se está leyendo actualmente.
    clearTimeout(window._mokuroGridRefreshTimer);
    window._mokuroGridRefreshTimer = setTimeout(() => {
      if (typeof window.ToriiMangaDB.renderGrid === 'function') {
        window.ToriiMangaDB.renderGrid();
      }
    }, 1500);
  }

  function flushPendingReadProgress() {
    progressThrottleMap.forEach((entry, mangaId) => {
      if (entry.timerId) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
      }
      if (entry.pendingPageIdx !== null) {
        const idxToSave = entry.pendingPageIdx;
        entry.pendingPageIdx = null;
        entry.lastSentAt = Date.now();
        commitReadProgressToDB(mangaId, idxToSave);
      }
    });
  }

  // Guardar última página leída y actualizar progreso en base de datos (con throttle de ~1.5s por tomo)
  function saveReadProgress(pageIdx) {
    if (!mokuroState.manga) return;
    try {
      const key = `torii_read_progress_${mokuroState.manga.title || 'untitled'}`;
      localStorage.setItem(key, pageIdx);
      const mangaId = mokuroState.manga.id;
      if (mangaId && window.ToriiMangaDB) {
        const now = Date.now();
        let entry = progressThrottleMap.get(mangaId);
        if (!entry) {
          entry = { lastSentAt: 0, timerId: null, pendingPageIdx: null };
          progressThrottleMap.set(mangaId, entry);
        }

        if (now - entry.lastSentAt >= PROGRESS_THROTTLE_MS) {
          if (entry.timerId) {
            clearTimeout(entry.timerId);
            entry.timerId = null;
          }
          entry.lastSentAt = now;
          entry.pendingPageIdx = null;
          commitReadProgressToDB(mangaId, pageIdx);
        } else {
          entry.pendingPageIdx = pageIdx;
          if (!entry.timerId) {
            const delay = Math.max(0, PROGRESS_THROTTLE_MS - (now - entry.lastSentAt));
            entry.timerId = setTimeout(() => {
              entry.timerId = null;
              if (entry.pendingPageIdx !== null) {
                const idxToSave = entry.pendingPageIdx;
                entry.pendingPageIdx = null;
                entry.lastSentAt = Date.now();
                commitReadProgressToDB(mangaId, idxToSave);
              }
            }, delay);
          }
        }
      }
    } catch(e) {}
  }

  // Helper canónico para determinar los índices de páginas que componen el spread actual
  function getSpreadIndicesForPage(pageIdx, pages, isDoublePage, hasCover) {
    const total = pages ? pages.length : 0;
    if (total === 0) return [];
    const idx = Math.max(0, Math.min(total - 1, pageIdx));

    if (!isDoublePage) {
      return [idx];
    }

    // Portada individual
    if (hasCover && idx === 0) {
      return [0];
    }

    // Calcular el inicio canónico del par de páginas
    let first = idx;
    if (hasCover) {
      // Spreads canónicos son: [1,2], [3,4], [5,6]...
      // Si el índice es par (2, 4, 6), el par empezó en first - 1 (1, 3, 5)
      if (first % 2 === 0) {
        first = first - 1;
      }
    } else {
      // Spreads canónicos son: [0,1], [2,3], [4,5]...
      // Si el índice es impar (1, 3, 5), el par empezó en first - 1 (0, 2, 4)
      if (first % 2 !== 0) {
        first = first - 1;
      }
    }

    first = Math.max(0, first);
    const firstPageData = pages[first];

    // Si la primera página ya es apaisada/doble página (ancho > alto), se muestra individual
    const isFirstLandscape = firstPageData && firstPageData.img_width && firstPageData.img_height &&
      (firstPageData.img_width > firstPageData.img_height * 1.15);

    if (isFirstLandscape) {
      return [first];
    }

    const spread = [first];
    if (first + 1 < total) {
      const secondPageData = pages[first + 1];
      const isSecondLandscape = secondPageData && secondPageData.img_width && secondPageData.img_height &&
        (secondPageData.img_width > secondPageData.img_height * 1.15);
      // Solo emparejar si la segunda página tampoco es apaisada
      if (!isSecondLandscape) {
        spread.push(first + 1);
      }
    }

    return spread;
  }

  // Helper para agrupar páginas en spreads (filas de 2 páginas) para modo vertical
  function getCascadeSpreadGroups(total, hasCover) {
    const groups = [];
    let i = 0;
    if (hasCover && total > 0) {
      groups.push([0]);
      i = 1;
    }
    while (i < total) {
      if (i + 1 < total) {
        groups.push([i, i + 1]);
        i += 2;
      } else {
        groups.push([i]);
        i += 1;
      }
    }
    return groups;
  }

  // Deshacer filas agrupadas de doble página al regresar a individual o horizontal
  function cleanupCascadeSpreadRows() {
    const container = document.getElementById('mokuro-pages-container');
    if (!container) return;
    const rows = container.querySelectorAll('.cascade-spread-row');
    if (rows.length > 0) {
      rows.forEach(r => {
        while (r.firstChild) {
          container.appendChild(r.firstChild);
        }
        r.remove();
      });
    }
  }

  // ========================================================================
  // RENDERIZADO DE PÁGINAS Y SUPERPOSICIÓN OCR
  // ========================================================================
  function renderCurrentPages() {
    const container = document.getElementById('mokuro-pages-container');
    const stage = document.getElementById('mokuro-stage');
    const pageInput = document.getElementById('page-current-input');
    const pageTotal = document.getElementById('page-total-display');
    const titleLabel = document.getElementById('reader-manga-title');

    if (!container || !mokuroState.manga) return;

    // Si cambió el manga, limpiar todas las páginas anteriores del DOM
    const mangaKey = (mokuroState.manga.id || mokuroState.manga.title || '') + '_' + (mokuroState.manga.volume || '');
    if (mangaKey !== currentMangaKey) {
      container.innerHTML = '';
      currentMangaKey = mangaKey;
      _lastMobileWindowKey = null;
    }

    const pages = mokuroState.manga.pages || [];
    const total = pages.length;

    if (total === 0) return;

    closeToriiMiningPopup();

    // Asegurar índice dentro de los límites
    if (mokuroState.currentPageIdx < 0) mokuroState.currentPageIdx = 0;
    if (mokuroState.currentPageIdx >= total) mokuroState.currentPageIdx = total - 1;

    // Título y contadores
    if (titleLabel) {
      titleLabel.textContent = `${mokuroState.manga.title || 'Manga'} - ${mokuroState.manga.volume || 'Volumen'}`;
    }
    if (pageInput) pageInput.value = mokuroState.currentPageIdx + 1;
    if (pageTotal) pageTotal.textContent = `/ ${total}`;

    // Sincronizar barra flotante inferior de avance rápido (scrubber)
    const pageSlider = document.getElementById('reader-page-slider');
    const scrubberInfo = document.getElementById('scrubber-page-info');
    const sliderTooltip = document.getElementById('slider-tooltip');

    if (pageSlider) {
      pageSlider.min = 1;
      pageSlider.max = total;
      pageSlider.value = mokuroState.currentPageIdx + 1;
    }
    if (scrubberInfo) {
      scrubberInfo.textContent = `${mokuroState.currentPageIdx + 1} / ${total}`;
    }
    syncScrubberTooltip(mokuroState.currentPageIdx + 1, total);

    // Modo Cascada: mostrar todas las páginas de forma vertical continua
    if (mokuroState.isCascade) {
      if (stage) {
        stage.style.setProperty('scroll-behavior', 'auto', 'important');
        stage.classList.add('cascade-mode');
        stage.classList.remove('panzoom-active');
      }
      container.classList.add('cascade-view');

      if (pzInstance) {
        pzInstance.pause();
      }
      container.style.transform = 'none';

      // Reutilizar páginas ya construidas en el DOM para evitar recrearlas
      const existingPagesMap = new Map();
      container.querySelectorAll('.mokuro-page').forEach(p => {
        existingPagesMap.set(p.id, p);
      });
      container.innerHTML = '';

      const getOrCreatePage = (idx) => {
        const id = `mokuro-page-${idx}`;
        let pageEl = existingPagesMap.get(id);
        if (!pageEl) {
          pageEl = createPageSkeleton(pages[idx], idx);
        }
        pageEl.classList.add('visible-page');
        pageEl.classList.remove('spread-page-left', 'spread-page-right');
        return pageEl;
      };

      if (mokuroState.isDoublePage) {
        container.classList.add('double-cascade');
        const groups = getCascadeSpreadGroups(total, mokuroState.hasCover);
        groups.forEach((group, gIdx) => {
          const rowDiv = document.createElement('div');
          rowDiv.className = 'cascade-spread-row' + (mokuroState.isR2L ? ' r2l-row' : '');
          rowDiv.id = `cascade-spread-row-${gIdx}`;

          group.forEach((pIdx, inGroupIdx) => {
            const pageEl = getOrCreatePage(pIdx);
            if (group.length === 2) {
              if (mokuroState.isR2L) {
                pageEl.classList.add(inGroupIdx === 0 ? 'spread-page-right' : 'spread-page-left');
              } else {
                pageEl.classList.add(inGroupIdx === 0 ? 'spread-page-left' : 'spread-page-right');
              }
            }
            rowDiv.appendChild(pageEl);
          });

          container.appendChild(rowDiv);
        });
      } else {
        container.classList.remove('double-cascade');
        for (let i = 0; i < total; i++) {
          const pageEl = getOrCreatePage(i);
          container.appendChild(pageEl);
        }
      }

      // Virtualización: montar solo la ventana visible de páginas activas
      updateCascadeWindow(mokuroState.currentPageIdx);

      applyCascadePageSizing(null, null, false);

      // Posicionar inmediatamente en la página activa sin animación ni scroll desde el inicio
      const curPageEl = document.getElementById(`mokuro-page-${mokuroState.currentPageIdx}`);
      if (curPageEl && stage) {
        const stageRect = stage.getBoundingClientRect();
        const curRect = curPageEl.getBoundingClientRect();
        stage.scrollTop = stage.scrollTop + (curRect.top - stageRect.top);
      }

      saveReadProgress(mokuroState.currentPageIdx);
      return;
    }

    // Modo Horizontal: limpiar clases de cascada y reanudar panzoom
    if (stage) {
      stage.style.setProperty('scroll-behavior', 'auto', 'important');
      stage.classList.remove('cascade-mode');
      stage.classList.toggle('panzoom-active', !!pzInstance);
      stage.scrollTop = 0;
    }
    container.classList.remove('cascade-view', 'double-cascade');

    if (pzInstance && pzInstance.isPaused()) {
      pzInstance.resume();
    }
    cleanupCascadeSpreadRows();
    resetCascadePageSizing();

    // Determinar qué páginas mostrar (individual o doble con spread canónico)
    const visibleIndices = getSpreadIndicesForPage(mokuroState.currentPageIdx, pages, mokuroState.isDoublePage, mokuroState.hasCover);

    // Asegurar que mokuroState.currentPageIdx apunte al inicio del spread para coherencia
    if (visibleIndices.length > 0 && mokuroState.currentPageIdx !== visibleIndices[0]) {
      mokuroState.currentPageIdx = visibleIndices[0];
    }

    // Actualizar contadores si es doble página
    if (visibleIndices.length === 2) {
      if (pageInput) pageInput.value = `${visibleIndices[0] + 1}-${visibleIndices[1] + 1}`;
      if (scrubberInfo) scrubberInfo.textContent = `${visibleIndices[0] + 1}-${visibleIndices[1] + 1} / ${total}`;
    }

    // Para evitar desorden de nodos en el DOM (causa de inversión o mezcla de páginas en flex-direction):
    // Reutilizar páginas creadas previamente
    const existingDomPages = new Map();
    container.querySelectorAll('.mokuro-page').forEach(p => {
      existingDomPages.set(p.id, p);
    });

    // Vaciar el contenedor para garantizar inserción en orden canónico estricto de menor a mayor índice
    container.innerHTML = '';

    visibleIndices.forEach((idx, inSpreadIdx) => {
      const pageId = `mokuro-page-${idx}`;
      let pageEl = existingDomPages.get(pageId);
      if (!pageEl) {
        pageEl = buildPageElement(pages[idx], idx);
      } else if (!pageEl._isPopulated) {
        populatePageContent(pageEl, pages[idx], idx);
      }
      pageEl.classList.add('visible-page');
      pageEl.classList.remove('spread-page-left', 'spread-page-right');

      // Clases para unir perfectamente las dos páginas del spread
      if (visibleIndices.length === 2) {
        if (mokuroState.isR2L) {
          // En lectura japonesa (R2L, row-reverse): inSpreadIdx 0 es derecha, inSpreadIdx 1 es izquierda
          pageEl.classList.add(inSpreadIdx === 0 ? 'spread-page-right' : 'spread-page-left');
        } else {
          // En lectura occidental (LTR, row): inSpreadIdx 0 es izquierda, inSpreadIdx 1 es derecha
          pageEl.classList.add(inSpreadIdx === 0 ? 'spread-page-left' : 'spread-page-right');
        }
      }

      container.appendChild(pageEl);
    });

    // Sincronizar ventana bajo demanda en móvil (modo paginado)
    notifyMobileWindow(mokuroState.currentPageIdx, 'paged');

    // Guardar última página leída
    saveReadProgress(mokuroState.currentPageIdx);

    // Aplicar el modo de zoom guardado (respeta fit-width, original, etc.)
    setTimeout(applyCurrentZoomMode, 30);
  }

  // ========================================================================
  // MOTOR DE MAQUETACIÓN Y DISTRIBUCIÓN PROPORCIONAL DE TEXTO MOKURO
  // ========================================================================
  // Helper para dividir texto japonés/mixto respetando signos de puntuación y sin desbordar columnas
  function wrapJapaneseText(text, maxChars) {
    if (!text) return [];
    if (text.length <= maxChars) return [text];

    const chunks = [];
    let remaining = text;
    const punctRegex = /[。！？!?、…,\s:;~～\)]/;

    while (remaining.length > maxChars) {
      let breakIdx = -1;
      const searchStart = Math.max(1, maxChars - 4);
      for (let i = maxChars; i >= searchStart; i--) {
        if (punctRegex.test(remaining[i - 1])) {
          breakIdx = i;
          break;
        }
      }
      if (breakIdx === -1) {
        breakIdx = maxChars;
      }
      chunks.push(remaining.slice(0, breakIdx));
      remaining = remaining.slice(breakIdx);
    }
    if (remaining.length > 0) {
      chunks.push(remaining);
    }
    return chunks;
  }

  // Motor de renderizado y balanceo proporcional de bloques de texto (OCR / modificaciones)
  function renderBlockLines(boxDiv, block, w, h) {
    if (!boxDiv || !block) return;
    const existingHandles = Array.from(boxDiv.querySelectorAll('.box-drag-handle, .box-resize-handle'));
    boxDiv.innerHTML = '';

    const isVertical = block.vertical !== false;
    const rawLines = Array.isArray(block.lines) ? block.lines : [String(block.lines || '')];
    
    // Normalizar líneas y conservar saltos explícitos
    let inputLines = [];
    rawLines.forEach(l => {
      const parts = String(l).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      if (parts.length > 0) inputLines.push(...parts);
    });
    if (inputLines.length === 0) inputLines = [''];

    // Dimensiones internas seguras dentro del cuadro de diálogo (descontando bordes para que nunca sobresalga)
    const wInner = Math.max(8, w - 2);
    const hInner = Math.max(8, h - 2);

    // Búsqueda del tamaño de fuente óptimo:
    // Capped al tamaño original del manga (block.font_size) para no agrandarlo ni desproporcionarlo,
    // y ajustándose hacia abajo hasta que encaje 100% dentro del cuadro de diálogo.
    const minFont = Math.max(8, Math.min(10, Math.floor(wInner), Math.floor(hInner)));
    const originalFont = Math.max(minFont, block.font_size || 22);
    const startFont = Math.max(minFont, Math.min(originalFont, Math.floor(wInner), Math.floor(hInner)));

    let bestFont = minFont;
    let bestColsOrRows = [];
    let foundFit = false;

    for (let f = startFont; f >= minFont; f--) {
      if (isVertical) {
        // En texto vertical, cada carácter mide f de alto dentro del cuadro
        const maxCharsPerCol = Math.floor(hInner / f);
        if (maxCharsPerCol >= 1) {
          const wrapped = [];
          inputLines.forEach(line => {
            wrapped.push(...wrapJapaneseText(line, maxCharsPerCol));
          });
          const numCols = Math.max(1, wrapped.length);
          // Verificar que todas las columnas quepan estrictamente dentro del ancho interior
          if (numCols * f <= wInner) {
            bestFont = f;
            bestColsOrRows = wrapped;
            foundFit = true;
            break;
          }
        }
      } else {
        // En texto horizontal, cada fila mide f de ancho dentro del cuadro
        const maxCharsPerRow = Math.floor(wInner / f);
        if (maxCharsPerRow >= 1) {
          const wrapped = [];
          inputLines.forEach(line => {
            wrapped.push(...wrapJapaneseText(line, maxCharsPerRow));
          });
          const numRows = Math.max(1, wrapped.length);
          // Verificar que todas las filas quepan estrictamente dentro de la altura interior
          if (numRows * f <= hInner) {
            bestFont = f;
            bestColsOrRows = wrapped;
            foundFit = true;
            break;
          }
        }
      }
    }

    if (!foundFit) {
      bestFont = minFont;
      bestColsOrRows = [];
      if (isVertical) {
        const maxCharsPerCol = Math.max(1, Math.floor(hInner / minFont));
        inputLines.forEach(line => {
          bestColsOrRows.push(...wrapJapaneseText(line, maxCharsPerCol));
        });
      } else {
        const maxCharsPerRow = Math.max(1, Math.floor(wInner / minFont));
        inputLines.forEach(line => {
          bestColsOrRows.push(...wrapJapaneseText(line, maxCharsPerRow));
        });
      }
    }

    const chosenFont = bestFont;
    let finalColumnsOrRows = bestColsOrRows;
    if (finalColumnsOrRows.length === 0) finalColumnsOrRows = [''];
    const numLines = finalColumnsOrRows.length;

    boxDiv.style.fontSize = `${chosenFont.toFixed(1)}px`;
    boxDiv.style.boxSizing = 'border-box';
    boxDiv.style.overflow = 'hidden';

    if (isVertical) {
      boxDiv.style.writingMode = 'vertical-rl';
      boxDiv.style.position = 'absolute';
      boxDiv.style.display = 'block';
      boxDiv.style.whiteSpace = 'nowrap';

      const colW = Math.max(1, Math.min(wInner / numLines, chosenFont * 1.15));
      const totalW = numLines * colW;
      const marginOffset = Math.max(0, (wInner - totalW) / 2);

      boxDiv.style.paddingRight = `${marginOffset.toFixed(1)}px`;
      boxDiv.style.paddingLeft = `${marginOffset.toFixed(1)}px`;
      boxDiv.style.paddingTop = '0px';
      boxDiv.style.paddingBottom = '0px';

      finalColumnsOrRows.forEach((lineText) => {
        const p = document.createElement('p');
        p.textContent = lineText;
        p.style.writingMode = 'vertical-rl';
        p.style.whiteSpace = 'nowrap';
        p.style.wordBreak = 'keep-all';
        p.style.overflowWrap = 'normal';
        p.style.display = 'block';
        p.style.position = 'static';
        p.style.height = '100%';
        p.style.width = `${colW.toFixed(1)}px`;
        p.style.fontSize = `${chosenFont.toFixed(1)}px`;
        p.style.lineHeight = `${colW.toFixed(1)}px`;
        p.style.textAlign = 'start';
        p.style.margin = '0';
        p.style.padding = '0';
        p.style.letterSpacing = '0px';

        boxDiv.appendChild(p);
      });
    } else {
      boxDiv.style.writingMode = 'horizontal-tb';
      boxDiv.style.position = 'absolute';
      boxDiv.style.display = 'block';
      boxDiv.style.whiteSpace = 'nowrap';

      const rowH = Math.max(1, Math.min(hInner / numLines, chosenFont * 1.2));
      const totalH = numLines * rowH;
      const marginOffsetY = Math.max(0, (hInner - totalH) / 2);

      boxDiv.style.paddingTop = `${marginOffsetY.toFixed(1)}px`;
      boxDiv.style.paddingBottom = `${marginOffsetY.toFixed(1)}px`;
      boxDiv.style.paddingLeft = '0px';
      boxDiv.style.paddingRight = '0px';

      finalColumnsOrRows.forEach((lineText) => {
        const p = document.createElement('p');
        p.textContent = lineText;
        p.style.writingMode = 'horizontal-tb';
        p.style.whiteSpace = 'nowrap';
        p.style.wordBreak = 'keep-all';
        p.style.overflowWrap = 'normal';
        p.style.display = 'block';
        p.style.position = 'static';
        p.style.width = '100%';
        p.style.height = `${rowH.toFixed(1)}px`;
        p.style.fontSize = `${chosenFont.toFixed(1)}px`;
        p.style.lineHeight = `${rowH.toFixed(1)}px`;
        p.style.textAlign = 'start';
        p.style.margin = '0';
        p.style.padding = '0';
        p.style.letterSpacing = '0px';

        boxDiv.appendChild(p);
      });
    }

    if (existingHandles && existingHandles.length > 0) {
      existingHandles.forEach(h => boxDiv.appendChild(h));
    }
  }

  // ========================================================================
  // ARRASTRE Y REPOSICIONAMIENTO DE CUADROS .MOKURO EN MODO EDICIÓN
  // ========================================================================
  function attachBoxDragListeners(boxDiv, handle, block, pageData, pageDiv, baseW, baseH) {
    let isDragging = false;
    let startClientX = 0;
    let startClientY = 0;
    let startBox = null;
    let boxW = 0;
    let boxH = 0;
    let scaleX = 1;
    let scaleY = 1;
    let hasMoved = false;

    const onPointerDown = (e) => {
      // Solo clic izquierdo y en modo de edición OCR
      if (e.button !== 0 || !mokuroState.editableText) return;

      const isHandle = e.target.closest('.box-drag-handle');
      const isBorder = e.target === boxDiv;
      const isAltDrag = e.altKey;

      if (!isHandle && !isBorder && !isAltDrag) return;

      e.preventDefault();
      e.stopPropagation();

      isDragging = true;
      hasMoved = false;
      startClientX = e.clientX;
      startClientY = e.clientY;

      const [xmin = 0, ymin = 0, xmax = 50, ymax = 50] = block.box || [];
      startBox = [xmin, ymin, xmax, ymax];
      boxW = Math.max(1, xmax - xmin);
      boxH = Math.max(1, ymax - ymin);

      const pageRect = pageDiv.getBoundingClientRect();
      scaleX = pageRect.width > 0 ? baseW / pageRect.width : 1;
      scaleY = pageRect.height > 0 ? baseH / pageRect.height : 1;

      boxDiv.classList.add('is-dragging');
      document.body.style.userSelect = 'none';

      try {
        if (handle && handle.setPointerCapture) {
          handle.setPointerCapture(e.pointerId);
        }
      } catch(err) {}

      const onPointerMove = (ev) => {
        if (!isDragging) return;
        ev.preventDefault();
        ev.stopPropagation();

        const dx = (ev.clientX - startClientX) * scaleX;
        const dy = (ev.clientY - startClientY) * scaleY;

        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          hasMoved = true;
        }

        const newXmin = Math.round(Math.max(0, Math.min(baseW - boxW, startBox[0] + dx)));
        const newYmin = Math.round(Math.max(0, Math.min(baseH - boxH, startBox[1] + dy)));

        boxDiv.style.left = `${(newXmin / baseW) * 100}%`;
        boxDiv.style.top = `${(newYmin / baseH) * 100}%`;

        if (handle) {
          if (newYmin < 25) {
            handle.style.top = '0px';
            handle.style.borderRadius = '0 0 0 4px';
          } else {
            handle.style.top = '-24px';
            handle.style.borderRadius = '4px 4px 0 0';
          }
        }
      };

      const onPointerUp = (ev) => {
        if (!isDragging) return;
        isDragging = false;
        boxDiv.classList.remove('is-dragging');
        document.body.style.userSelect = '';

        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerUp, true);

        try {
          if (handle && handle.releasePointerCapture) {
            handle.releasePointerCapture(e.pointerId);
          }
        } catch(err) {}

        if (hasMoved) {
          ev.preventDefault();
          ev.stopPropagation();

          const dx = (ev.clientX - startClientX) * scaleX;
          const dy = (ev.clientY - startClientY) * scaleY;

          const newXmin = Math.round(Math.max(0, Math.min(baseW - boxW, startBox[0] + dx)));
          const newYmin = Math.round(Math.max(0, Math.min(baseH - boxH, startBox[1] + dy)));
          const newXmax = newXmin + boxW;
          const newYmax = newYmin + boxH;

          const shiftX = newXmin - startBox[0];
          const shiftY = newYmin - startBox[1];

          if (shiftX !== 0 || shiftY !== 0) {
            block.box = [newXmin, newYmin, newXmax, newYmax];
            block._modified = true;
            boxDiv.classList.add('is-modified');

            // Trasladar polígonos de líneas de Mokuro si existen
            if (Array.isArray(block.lines_coords)) {
              block.lines_coords = block.lines_coords.map(poly => {
                if (!Array.isArray(poly)) return poly;
                return poly.map(pt => [Math.round(pt[0] + shiftX), Math.round(pt[1] + shiftY)]);
              });
            }

            scheduleSaveMangaPages();
            flushSaveMangaPages(true);
            if (typeof mostrarToast === 'function') {
              mostrarToast('📍 Posición de cuadro actualizada');
            }
          }
        }
      };

      window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
      window.addEventListener('pointerup', onPointerUp, { capture: true, passive: false });
      window.addEventListener('pointercancel', onPointerUp, { capture: true, passive: false });
    };

    handle.addEventListener('pointerdown', onPointerDown);
    boxDiv.addEventListener('pointerdown', (e) => {
      if (e.target === boxDiv || e.altKey) {
        onPointerDown(e);
      }
    });
  }

  // ========================================================================
  // REDIMENSIONAMIENTO DE CUADROS .MOKURO EN MODO EDICIÓN
  // ========================================================================
  function attachBoxResizeListeners(boxDiv, block, pageData, pageDiv, baseW, baseH) {
    const handles = boxDiv.querySelectorAll('.box-resize-handle');
    if (!handles || handles.length === 0) return;

    handles.forEach(handle => {
      const dir = handle.dataset.dir;

      const onPointerDown = (e) => {
        if (e.button !== 0 || !mokuroState.editableText) return;

        e.preventDefault();
        e.stopPropagation();

        let isResizing = true;
        let hasResized = false;
        const startClientX = e.clientX;
        const startClientY = e.clientY;

        const [xmin = 0, ymin = 0, xmax = 50, ymax = 50] = block.box || [];
        const startBox = [xmin, ymin, xmax, ymax];
        const startW = Math.max(1, xmax - xmin);
        const startH = Math.max(1, ymax - ymin);

        const pageRect = pageDiv.getBoundingClientRect();
        const scaleX = pageRect.width > 0 ? baseW / pageRect.width : 1;
        const scaleY = pageRect.height > 0 ? baseH / pageRect.height : 1;

        boxDiv.classList.add('is-dragging');
        document.body.style.userSelect = 'none';

        try {
          if (handle.setPointerCapture) handle.setPointerCapture(e.pointerId);
        } catch(err) {}

        let curXmin = startBox[0];
        let curYmin = startBox[1];
        let curXmax = startBox[2];
        let curYmax = startBox[3];
        let curW = startW;
        let curH = startH;

        const onPointerMove = (ev) => {
          if (!isResizing) return;
          ev.preventDefault();
          ev.stopPropagation();

          const dx = (ev.clientX - startClientX) * scaleX;
          const dy = (ev.clientY - startClientY) * scaleY;

          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
            hasResized = true;
          }

          if (dir === 'se') {
            curW = Math.max(16, Math.min(baseW - startBox[0], startW + dx));
            curH = Math.max(16, Math.min(baseH - startBox[1], startH + dy));
            curXmin = startBox[0];
            curYmin = startBox[1];
            curXmax = curXmin + curW;
            curYmax = curYmin + curH;
          } else if (dir === 'sw') {
            curW = Math.max(16, Math.min(startBox[2], startW - dx));
            curH = Math.max(16, Math.min(baseH - startBox[1], startH + dy));
            curXmin = startBox[2] - curW;
            curYmin = startBox[1];
            curXmax = startBox[2];
            curYmax = curYmin + curH;
          } else if (dir === 'ne') {
            curW = Math.max(16, Math.min(baseW - startBox[0], startW + dx));
            curH = Math.max(16, Math.min(startBox[3], startH - dy));
            curXmin = startBox[0];
            curYmin = startBox[3] - curH;
            curXmax = curXmin + curW;
            curYmax = startBox[3];
          } else if (dir === 'nw') {
            curW = Math.max(16, Math.min(startBox[2], startW - dx));
            curH = Math.max(16, Math.min(startBox[3], startH - dy));
            curXmin = startBox[2] - curW;
            curYmin = startBox[3] - curH;
            curXmax = startBox[2];
            curYmax = startBox[3];
          }

          boxDiv.style.left = `${(curXmin / baseW) * 100}%`;
          boxDiv.style.top = `${(curYmin / baseH) * 100}%`;
          boxDiv.style.width = `${(curW / baseW) * 100}%`;
          boxDiv.style.height = `${(curH / baseH) * 100}%`;

          const moveHandle = boxDiv.querySelector('.box-drag-handle');
          if (moveHandle) {
            if (curYmin < 25) {
              moveHandle.style.top = '0px';
              moveHandle.style.borderRadius = '0 0 0 4px';
            } else {
              moveHandle.style.top = '-24px';
              moveHandle.style.borderRadius = '4px 4px 0 0';
            }
          }
        };

        const onPointerUp = (ev) => {
          if (!isResizing) return;
          isResizing = false;
          boxDiv.classList.remove('is-dragging');
          document.body.style.userSelect = '';

          window.removeEventListener('pointermove', onPointerMove, true);
          window.removeEventListener('pointerup', onPointerUp, true);
          window.removeEventListener('pointercancel', onPointerUp, true);

          try {
            if (handle.releasePointerCapture) handle.releasePointerCapture(e.pointerId);
          } catch(err) {}

          if (hasResized) {
            ev.preventDefault();
            ev.stopPropagation();

            const finalXmin = Math.round(curXmin);
            const finalYmin = Math.round(curYmin);
            const finalXmax = Math.round(curXmax);
            const finalYmax = Math.round(curYmax);
            const finalW = Math.max(1, finalXmax - finalXmin);
            const finalH = Math.max(1, finalYmax - finalYmin);

            block.box = [finalXmin, finalYmin, finalXmax, finalYmax];
            block._modified = true;
            boxDiv.classList.add('is-modified');

            // Re-renderizar las líneas del bloque con las nuevas dimensiones para que el texto se adapte
            renderBlockLines(boxDiv, block, finalW, finalH);

            scheduleSaveMangaPages();
            flushSaveMangaPages(true);
            if (typeof mostrarToast === 'function') {
              mostrarToast('📐 Tamaño de cuadro actualizado');
            }
          }
        };

        window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
        window.addEventListener('pointerup', onPointerUp, { capture: true, passive: false });
        window.addEventListener('pointercancel', onPointerUp, { capture: true, passive: false });
      };

      handle.addEventListener('pointerdown', onPointerDown);
    });
  }

  // ========================================================================
  // CONSTRUCCIÓN MODULAR DE PÁGINAS Y VIRTUALIZACIÓN DE MEMORIA
  // ========================================================================
  // Construir la capa OCR completa con sus cajas de texto flotantes
  function buildOcrLayer(pageData, pageDiv, baseW, baseH) {
    const ocrLayer = document.createElement('div');
    ocrLayer.className = 'mokuro-ocr-layer';

    const blocks = pageData.blocks || [];
    blocks.forEach((block, bIdx) => {
      const boxDiv = document.createElement('div');
      boxDiv.className = 'textBox';
      if (block._modified) boxDiv.classList.add('is-modified');
      if (mokuroState.editableText) boxDiv.contentEditable = 'true';

      const [xmin, ymin, xmax, ymax] = block.box;
      const w = Math.max(1, xmax - xmin);
      const h = Math.max(1, ymax - ymin);

      // Posicionamiento porcentual sobre la página para calzar exactamente con la viñeta
      boxDiv.style.left = `${(xmin / baseW) * 100}%`;
      boxDiv.style.top = `${(ymin / baseH) * 100}%`;
      boxDiv.style.width = `${(w / baseW) * 100}%`;
      boxDiv.style.height = `${(h / baseH) * 100}%`;
      boxDiv.style.zIndex = 10 + bIdx;
      boxDiv.style.fontSize = `${block.font_size || 18}px`;

      if (block.vertical) {
        boxDiv.style.writingMode = 'vertical-rl';
      } else {
        boxDiv.style.writingMode = 'horizontal-tb';
      }
      boxDiv.style.whiteSpace = 'nowrap';
      boxDiv.style.overflow = 'visible';

      // Líneas de texto y adaptación precisa a las letras del manga
      const lines = block.lines || [];
      const hasLineCoords = !block._modified && Array.isArray(block.lines_coords) && block.lines_coords.length === lines.length;

      if (hasLineCoords) {
        lines.forEach((lineText, lIdx) => {
          const p = document.createElement('p');
          p.textContent = lineText;

          // Coordenadas exactas de cada línea detectadas por Mokuro
          const coords = block.lines_coords[lIdx];
          const xs = coords.map(pt => pt[0]);
          const ys = coords.map(pt => pt[1]);
          const lXmin = Math.min(...xs);
          const lYmin = Math.min(...ys);
          const lXmax = Math.max(...xs);
          const lYmax = Math.max(...ys);
          const lW = Math.max(1, lXmax - lXmin);
          const lH = Math.max(1, lYmax - lYmin);

          // Posición y dimensiones relativas (%) dentro de boxDiv
          const relLeft = Math.max(0, Math.min(100, ((lXmin - xmin) / w) * 100));
          const relTop = Math.max(0, Math.min(100, ((lYmin - ymin) / h) * 100));
          const relWidth = Math.max(0.5, Math.min(100, (lW / w) * 100));
          const relHeight = Math.max(0.5, Math.min(100, (lH / h) * 100));

          p.style.position = 'absolute';
          p.style.left = `${relLeft}%`;
          p.style.top = `${relTop}%`;
          p.style.width = `${relWidth}%`;
          p.style.height = `${relHeight}%`;
          p.style.whiteSpace = 'nowrap';
          p.style.wordBreak = 'keep-all';
          p.style.overflowWrap = 'normal';
          p.style.textAlign = 'start';

          const cleanText = lineText.trim();
          const numChars = Math.max(1, cleanText.length);

          if (block.vertical) {
            p.style.writingMode = 'vertical-rl';
            const charH = lH / numChars;
            const idealFont = Math.min(lW * 0.95, charH);
            const baseFont = block.font_size || idealFont;
            const finalFont = Math.max(8, Math.min(idealFont, baseFont * 1.35, 200));

            const usedFont = finalFont;
            p.style.fontSize = `${usedFont.toFixed(1)}px`;
            p.style.lineHeight = `${Math.max(lW, usedFont * 1.05).toFixed(1)}px`;

            if (charH > usedFont && numChars > 1) {
              const extraSpace = (lH - (numChars * usedFont)) / (numChars - 1);
              p.style.letterSpacing = `${Math.max(0, Math.min(extraSpace * 0.7, usedFont * 0.35)).toFixed(1)}px`;
            } else {
              p.style.letterSpacing = '0px';
            }
          } else {
            p.style.writingMode = 'horizontal-tb';
            const charW = lW / numChars;
            const idealFont = Math.min(lH * 0.95, charW * 1.4);
            const baseFont = block.font_size || idealFont;
            const finalFont = Math.max(8, Math.min(idealFont, baseFont * 1.35, 200));

            const usedFont = finalFont;
            p.style.fontSize = `${usedFont.toFixed(1)}px`;
            p.style.lineHeight = `${Math.max(lH, usedFont * 1.05).toFixed(1)}px`;

            if (charW > usedFont && numChars > 1) {
              const extraSpace = (lW - (numChars * usedFont)) / (numChars - 1);
              p.style.letterSpacing = `${Math.max(0, Math.min(extraSpace * 0.7, usedFont * 0.35)).toFixed(1)}px`;
            } else {
              p.style.letterSpacing = '0px';
            }
          }

          boxDiv.appendChild(p);
        });
      } else {
        // Maquetación inteligente para bloques modificados o sin coordenadas exactas
        renderBlockLines(boxDiv, block, w, h);
      }

      // Sincronización y persistencia de texto editado directamente en la viñeta
      boxDiv.addEventListener('input', () => {
        block._modified = true;
        boxDiv.classList.add('is-modified');
        syncBoxContentToBlock(boxDiv, block, pageData);
        scheduleSaveMangaPages();
      });

      boxDiv.addEventListener('blur', () => {
        block._modified = true;
        boxDiv.classList.add('is-modified');
        syncBoxContentToBlock(boxDiv, block, pageData);
        const [bx1 = 0, by1 = 0, bx2 = 100, by2 = 100] = block.box || [];
        const curBoxW = Math.max(1, bx2 - bx1);
        const curBoxH = Math.max(1, by2 - by1);
        renderBlockLines(boxDiv, block, curBoxW, curBoxH);
        flushSaveMangaPages(true);
      });

      boxDiv.addEventListener('paste', (e) => {
        e.preventDefault();
        const text = (e.clipboardData || window.clipboardData).getData('text');
        document.execCommand('insertText', false, text);
      });

      // Evento de clic derecho: Abrir menú Torii de minado rápido (quick popup)
      boxDiv.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const currentLines = block.lines || [];
        const fullText = currentLines.join('\n');
        openToriiMiningPopup(fullText, e.clientX, e.clientY, block, pageData, boxDiv);
      });

      // Manija de arrastre y reposicionamiento en modo de edición OCR
      // En móvil o en modo lectura normal se omiten para ahorrar más de 20.000 nodos DOM y miles de listeners
      const isMobileDevice = (getActiveProfile() === 'mobile');
      if (!isMobileDevice && mokuroState.editableText) {
        const handle = document.createElement('div');
        handle.className = 'box-drag-handle';
        handle.contentEditable = 'false';
        handle.title = 'Arrastra para mover este cuadro de diálogo';
        handle.innerHTML = '<span>✥</span>';
        if (ymin < 25) {
          handle.style.top = '0px';
          handle.style.borderRadius = '0 0 0 4px';
        } else {
          handle.style.top = '-24px';
          handle.style.borderRadius = '4px 4px 0 0';
        }
        boxDiv.appendChild(handle);
        attachBoxDragListeners(boxDiv, handle, block, pageData, pageDiv, baseW, baseH);

        // Manijas de redimensionamiento en las 4 esquinas del cuadro
        ['nw', 'ne', 'sw', 'se'].forEach(dir => {
          const resizeHandle = document.createElement('div');
          resizeHandle.className = `box-resize-handle handle-${dir}`;
          resizeHandle.dataset.dir = dir;
          resizeHandle.contentEditable = 'false';
          resizeHandle.setAttribute('aria-label', `Redimensionar cuadro (${dir})`);
          boxDiv.appendChild(resizeHandle);
        });

        attachBoxResizeListeners(boxDiv, block, pageData, pageDiv, baseW, baseH);
      }

      ocrLayer.appendChild(boxDiv);
    });

    return ocrLayer;
  }

  // Crear contenedor esqueleto para una página (peso DOM insignificante)
  function createPageSkeleton(pageData, pageIdx) {
    const pageDiv = document.createElement('div');
    pageDiv.className = 'mokuro-page';
    pageDiv.id = `mokuro-page-${pageIdx}`;

    const baseW = pageData.img_width || 800;
    const baseH = pageData.img_height || 1200;
    pageDiv.style.width = `${baseW}px`;
    pageDiv.style.height = `${baseH}px`;
    pageDiv._isPopulated = false;
    return pageDiv;
  }

  // Poblar imagen y OCR en un contenedor de página
  function populatePageContent(pageDiv, pageData, pageIdx) {
    if (!pageDiv || pageDiv._isPopulated) return;

    const hasResolveAsync = !!(mokuroState.imageUrls && typeof mokuroState.imageUrls.resolveAsync === 'function');

    if (pageDiv._cachedNodes && pageDiv._cachedNodes.length > 0) {
      const cachedImg = pageDiv._cachedNodes[0];
      const cachedSrc = cachedImg && cachedImg.getAttribute ? cachedImg.getAttribute('src') : '';
      const currentResolved = getImageUrl(pageData.img_path);
      const isCachedValid = !!(cachedSrc && (!hasResolveAsync || currentResolved));

      if (isCachedValid) {
        pageDiv._cachedNodes.forEach(node => pageDiv.appendChild(node));
        pageDiv._isPopulated = true;
        return;
      }

      if (cachedImg && cachedImg.tagName === 'IMG') {
        cachedImg.removeAttribute('src');
      }
      pageDiv._cachedNodes = null;
    }

    const baseW = pageData.img_width || 800;
    const baseH = pageData.img_height || 1200;
    const imgSrc = getImageUrl(pageData.img_path);

    const img = document.createElement('img');
    img.className = 'page-img';
    img.alt = `Página ${pageIdx + 1}`;
    img.loading = 'lazy';
    img.decoding = 'async';

    if (imgSrc) {
      img.src = imgSrc;
    } else if (!hasResolveAsync) {
      img.src = '';
    }

    const renderPageLoadError = () => {
      console.warn(`No se pudo cargar la imagen para la página ${pageIdx + 1}: ${imgSrc || pageData.img_path || ''}`);
      pageDiv.innerHTML = `
        <div style="padding: 40px 20px; text-align: center; color: #e53935; background: #fff; width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; box-sizing: border-box;">
          <div style="font-size: 2.5rem; margin-bottom: 10px;">⚠️</div>
          <h4 style="margin: 0 0 8px; color: #d32f2f;">Error al cargar la imagen</h4>
          <p style="color: #666; font-size: 0.85rem; margin: 0 0 5px; word-break: break-all;">${escapeHtml(pageData.img_path || '')}</p>
        </div>
      `;
    };

    // Si la imagen todavía no está extraída en memoria, resolverla bajo demanda
    if (!imgSrc && hasResolveAsync) {
      mokuroState.imageUrls.resolveAsync(pageData.img_path, { priority: true }).then(resolvedUrl => {
        if (
          resolvedUrl &&
          pageDiv._isPopulated &&
          img.parentNode === pageDiv &&
          getImageUrl(pageData.img_path) === resolvedUrl
        ) {
          img.src = resolvedUrl;
        }
      }).catch(() => {});
    }

    img.onload = function() {
      if (img.naturalWidth && img.naturalHeight) {
        if (!pageData.img_width || (!pageData.blocks || pageData.blocks.length === 0)) {
          pageData.img_width = img.naturalWidth;
          pageData.img_height = img.naturalHeight;
          pageDiv.style.width = `${pageData.img_width}px`;
          pageDiv.style.height = `${pageData.img_height}px`;
        }
      }
      if (!mokuroState.isCascade) {
        applyCurrentZoomMode();
      }
    };

    img.onerror = function() {
      const canRetryMobile = (getActiveProfile() === 'mobile') &&
        mokuroState.imageUrls &&
        typeof mokuroState.imageUrls.resolveAsync === 'function';
      if (canRetryMobile && !img._retriedExtract) {
        img._retriedExtract = true;
        pageDiv._cachedNodes = null;
        img.removeAttribute('src');
        mokuroState.imageUrls.resolveAsync(pageData.img_path, { priority: true, force: true }).then(retryUrl => {
          if (
            retryUrl &&
            pageDiv._isPopulated &&
            img.parentNode === pageDiv &&
            getImageUrl(pageData.img_path) === retryUrl
          ) {
            img.src = retryUrl;
          } else if (pageDiv._isPopulated && img.parentNode === pageDiv) {
            renderPageLoadError();
          }
        }).catch(() => {
          if (pageDiv._isPopulated && img.parentNode === pageDiv) {
            renderPageLoadError();
          }
        });
        return;
      }
      renderPageLoadError();
    };

    const ocrLayer = buildOcrLayer(pageData, pageDiv, baseW, baseH);

    pageDiv.appendChild(img);
    pageDiv.appendChild(ocrLayer);
    pageDiv._cachedNodes = [img, ocrLayer];
    pageDiv._isPopulated = true;
  }

  // Desmontar imagen y OCR para mantener el DOM y VRAM libres (preservando width/height del contenedor)
  function depopulatePageContent(pageDiv) {
    if (!pageDiv || !pageDiv._isPopulated) return;
    while (pageDiv.firstChild) {
      pageDiv.removeChild(pageDiv.firstChild);
    }
    pageDiv._isPopulated = false;
  }

  // Invalidar nodos cacheados de páginas cuyas Object URLs fueron revocadas en móvil
  function invalidatePageCache(idxs) {
    if (!idxs) return;
    const list = Array.isArray(idxs) ? idxs : Array.from(idxs);
    list.forEach(idx => {
      const pageEl = document.getElementById(`mokuro-page-${idx}`);
      if (!pageEl || !pageEl._cachedNodes) return;
      pageEl._cachedNodes.forEach(node => {
        if (node && node.tagName === 'IMG') {
          node.removeAttribute('src');
        }
      });
      pageEl._cachedNodes = null;
    });
  }

  // Construir nodo DOM para una página completa
  function buildPageElement(pageData, pageIdx) {
    const pageDiv = createPageSkeleton(pageData, pageIdx);
    populatePageContent(pageDiv, pageData, pageIdx);
    return pageDiv;
  }

  // Actualización de ventana virtual en Modo Cascada (mantiene solo páginas cercanas en DOM)
  function updateCascadeWindow(centerIdx) {
    if (!mokuroState.isCascade || !mokuroState.manga) return;
    const pages = mokuroState.manga.pages || [];
    const total = pages.length;
    if (total === 0) return;

    const isMobile = (getActiveProfile() === 'mobile');
    const radius = isMobile ? 2 : 4;
    const minVisible = Math.max(0, centerIdx - radius);
    const maxVisible = Math.min(total - 1, centerIdx + radius + 1);

    for (let i = 0; i < total; i++) {
      const pageEl = document.getElementById(`mokuro-page-${i}`);
      if (!pageEl) continue;

      if (i >= minVisible && i <= maxVisible) {
        if (!pageEl._isPopulated) {
          populatePageContent(pageEl, pages[i], i);
        }
      } else {
        if (pageEl._isPopulated && (isMobile || total > 40)) {
          depopulatePageContent(pageEl);
        }
      }
    }

    notifyMobileWindow(centerIdx, 'cascade');
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function(m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  // ========================================================================
  // PERSISTENCIA Y SINCRONIZACIÓN DE MODIFICACIONES DE .MOKURO / OCR
  // ========================================================================
  let _savePagesTimeout = null;

  function syncBoxContentToBlock(boxDiv, block, pageData) {
    if (!block) return;
    const pList = Array.from(boxDiv.querySelectorAll('p'));
    let lines = [];
    if (pList.length > 0) {
      lines = pList.map(p => p.textContent.replace(/[\r\n]+/g, '')).filter(t => t.trim().length > 0);
    }
    if (lines.length === 0) {
      const clone = boxDiv.cloneNode(true);
      clone.querySelectorAll('.box-drag-handle, .box-resize-handle').forEach(el => el.remove());
      const raw = (clone.innerText || clone.textContent || '').trim();
      if (raw) {
        lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      }
    }
    block.lines = lines;

    // Si el popup rápido está abierto y muestra este bloque, sincronizarlo
    if (activePopupContext && activePopupContext.block === block) {
      const fullText = lines.join('\n');
      mokuroState.activeTextBoxText = fullText;
      const textEl = document.getElementById('quick-popup-text-content');
      if (textEl && document.activeElement !== textEl) {
        textEl.textContent = fullText;
      }
    }
  }

  function scheduleSaveMangaPages() {
    if (_savePagesTimeout) clearTimeout(_savePagesTimeout);
    _savePagesTimeout = setTimeout(() => {
      flushSaveMangaPages(false);
    }, 700);
  }

  function flushSaveMangaPages(showToast = false) {
    if (_savePagesTimeout) {
      clearTimeout(_savePagesTimeout);
      _savePagesTimeout = null;
    }
    if (!mokuroState.manga || !mokuroState.manga.id) return;
    if (!window.ToriiMangaDB || typeof window.ToriiMangaDB.updateMangaPages !== 'function') return;

    window.ToriiMangaDB.updateMangaPages(mokuroState.manga.id, mokuroState.manga.pages)
      .then(() => {
        if (showToast && typeof mostrarToast === 'function') {
          mostrarToast('💾 Modificación de .mokuro guardada');
        }
      })
      .catch(err => {
        console.warn('Error al guardar páginas en BD:', err);
      });
  }

  function exportCurrentMokuroJson() {
    if (!mokuroState.manga || !mokuroState.manga.pages) {
      alert('No hay ningún manga con OCR cargado actualmente.');
      return;
    }
    flushSaveMangaPages(false);
    const m = mokuroState.manga;
    const cleanSeries = (window.ToriiMangaDB && typeof window.ToriiMangaDB.getSeriesKey === 'function')
      ? window.ToriiMangaDB.getSeriesKey(m.title)
      : (m.title || 'Manga');
    const volLabel = (window.ToriiMangaDB && typeof window.ToriiMangaDB.extractVolumeLabel === 'function')
      ? window.ToriiMangaDB.extractVolumeLabel(m)
      : (m.volume || 'Tomo 1');
    const fileName = (window.ToriiMangaDB && typeof window.ToriiMangaDB.formatMokuroFilename === 'function')
      ? window.ToriiMangaDB.formatMokuroFilename(m)
      : `${cleanSeries} - ${volLabel}.mokuro`.replace(/[/\\?%*:|"<>]/g, '_');

    const mokuroData = {
      version: "0.1.0",
      title: cleanSeries,
      volume: volLabel,
      pages: (m.pages || []).map(p => ({
        img_path: p.img_path || "",
        img_width: p.img_width || 800,
        img_height: p.img_height || 1200,
        blocks: p.blocks || []
      }))
    };
    const blob = new Blob([JSON.stringify(mokuroData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.target = '_self';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 45000);
    if (typeof mostrarToast === 'function') {
      mostrarToast(`📥 Descargando: ${fileName}`);
    }
  }

  // ========================================================================
  // NAVEGACIÓN ENTRE PÁGINAS
  // ========================================================================
  function scrollToPageInCascade(idx, smooth = false) {
    if (!mokuroState.manga) return;
    const total = mokuroState.manga.pages.length;
    if (idx < 0) idx = 0;
    if (idx >= total) idx = total - 1;

    mokuroState.currentPageIdx = idx;
    updateCascadeWindow(idx);
    const pageEl = document.getElementById(`mokuro-page-${idx}`);
    const stage = document.getElementById('mokuro-stage');
    if (pageEl && stage) {
      if (smooth) {
        pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        stage.style.setProperty('scroll-behavior', 'auto', 'important');
        const stageRect = stage.getBoundingClientRect();
        const pageRect = pageEl.getBoundingClientRect();
        stage.scrollTop = stage.scrollTop + (pageRect.top - stageRect.top);
      }
    }

    const pageInput = document.getElementById('page-current-input');
    const pageSlider = document.getElementById('reader-page-slider');
    const scrubberInfo = document.getElementById('scrubber-page-info');
    const sliderTooltip = document.getElementById('slider-tooltip');

    if (pageInput) pageInput.value = idx + 1;
    if (pageSlider) pageSlider.value = idx + 1;
    if (scrubberInfo) scrubberInfo.textContent = `${idx + 1} / ${total}`;
    syncScrubberTooltip(idx + 1, total);

    saveReadProgress(idx);
  }

  function nextPage() {
    flushSaveMangaPages();
    if (!mokuroState.manga) return;
    const pages = mokuroState.manga.pages || [];
    const total = pages.length;
    if (total === 0) return;

    if (mokuroState.isCascade) {
      const step = mokuroState.isDoublePage ? 2 : 1;
      const nextIdx = mokuroState.currentPageIdx + step;
      if (nextIdx < total) {
        scrollToPageInCascade(nextIdx, true);
      } else {
        if (mokuroState.seriesVolumes.length > 0 &&
            mokuroState.currentVolumeIndex >= 0 &&
            mokuroState.currentVolumeIndex < mokuroState.seriesVolumes.length - 1) {
          showNextVolumeOverlay();
        }
      }
      return;
    }

    // Modo Horizontal: navegar exactamente al siguiente spread canónico
    const currentSpread = getSpreadIndicesForPage(mokuroState.currentPageIdx, pages, mokuroState.isDoublePage, mokuroState.hasCover);
    const lastIdxInSpread = currentSpread[currentSpread.length - 1];
    const nextIdx = lastIdxInSpread + 1;

    if (nextIdx < total) {
      mokuroState.currentPageIdx = nextIdx;
      renderCurrentPages();
    } else {
      // Llegamos al final: aseguramos estar en la última página
      mokuroState.currentPageIdx = total - 1;
      renderCurrentPages();
      // Si hay un tomo siguiente en la serie, mostrar el overlay de continuación
      if (mokuroState.seriesVolumes.length > 0 &&
          mokuroState.currentVolumeIndex >= 0 &&
          mokuroState.currentVolumeIndex < mokuroState.seriesVolumes.length - 1) {
        showNextVolumeOverlay();
      }
    }
  }

  function prevPage() {
    flushSaveMangaPages();
    if (!mokuroState.manga) return;
    const pages = mokuroState.manga.pages || [];
    const total = pages.length;
    if (total === 0) return;

    if (mokuroState.isCascade) {
      const step = mokuroState.isDoublePage ? 2 : 1;
      const prevIdx = mokuroState.currentPageIdx - step;
      if (prevIdx >= 0) {
        scrollToPageInCascade(prevIdx, true);
      } else {
        scrollToPageInCascade(0, true);
      }
      return;
    }

    // Modo Horizontal: navegar exactamente al spread anterior canónico
    const currentSpread = getSpreadIndicesForPage(mokuroState.currentPageIdx, pages, mokuroState.isDoublePage, mokuroState.hasCover);
    const firstIdxInSpread = currentSpread[0];
    const prevIdx = firstIdxInSpread - 1;

    if (prevIdx >= 0) {
      const prevSpread = getSpreadIndicesForPage(prevIdx, pages, mokuroState.isDoublePage, mokuroState.hasCover);
      mokuroState.currentPageIdx = prevSpread[0];
    } else {
      mokuroState.currentPageIdx = 0;
    }
    renderCurrentPages();
  }

  function firstPage() {
    flushSaveMangaPages();
    if (mokuroState.isCascade) {
      scrollToPageInCascade(0, true);
      return;
    }
    mokuroState.currentPageIdx = 0;
    renderCurrentPages();
  }

  function lastPage() {
    flushSaveMangaPages();
    if (!mokuroState.manga) return;
    if (mokuroState.isCascade) {
      scrollToPageInCascade(mokuroState.manga.pages.length - 1, true);
      return;
    }
    mokuroState.currentPageIdx = mokuroState.manga.pages.length - 1;
    renderCurrentPages();
  }

  // ========================================================================
  // FIN DE TOMO: OVERLAY PARA CONTINUAR CON EL SIGUIENTE VOLUMEN
  // ========================================================================
  let _nextVolumeDismissed = false;

  function showNextVolumeOverlay() {
    const nextIdx = mokuroState.currentVolumeIndex + 1;
    const nextVol = mokuroState.seriesVolumes[nextIdx];
    if (!nextVol) return;

    // Si ya está visible en pantalla, no recrearlo
    if (document.getElementById('next-volume-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'next-volume-overlay';
    overlay.className = 'next-volume-overlay';
    overlay.innerHTML = `
      <div class="next-vol-card">
        <div class="next-vol-cover-wrap">
          <img src="${escapeHtml(nextVol.coverDataUrl || (window.ToriiMangaDB && window.ToriiMangaDB.COVER_PLACEHOLDER) || '')}" alt="Portada siguiente tomo" class="next-vol-cover">
        </div>
        <div class="next-vol-info">
          <span class="next-vol-badge">✅ Tomo terminado</span>
          <h3 class="next-vol-title">${escapeHtml(nextVol.title || '')}</h3>
          <p class="next-vol-subtitle">${escapeHtml(nextVol.volume || 'Siguiente tomo')}</p>
          <button id="btn-continue-next-vol" class="btn-continue-next-vol">
            <span></span> Continuar al siguiente tomo
          </button>
          <button id="btn-dismiss-next-vol" class="btn-dismiss-next-vol">
            Quedarme aquí
          </button>
        </div>
      </div>
    `;

    const wrapper = document.getElementById('mokuro-reader-wrapper');
    if (wrapper) wrapper.appendChild(overlay);

    requestAnimationFrame(() => overlay.classList.add('visible'));

    document.getElementById('btn-continue-next-vol').addEventListener('click', () => {
      overlay.remove();
      loadNextVolume(nextVol, nextIdx);
    });

    document.getElementById('btn-dismiss-next-vol').addEventListener('click', () => {
      _nextVolumeDismissed = true;
      overlay.classList.remove('visible');
      setTimeout(() => overlay.remove(), 300);
    });
  }

  function loadNextVolume(nextVol, nextIdx) {
    flushSaveMangaPages();
    _nextVolumeDismissed = false;
    mokuroState.currentVolumeIndex = nextIdx;
    mokuroState.currentPageIdx = 0;
    if (window.ToriiMangaDB && nextVol.id) {
      window.ToriiMangaDB.launch(nextVol.id);
    }
  }

  function goToPage(idx1Based, smooth = false) {
    flushSaveMangaPages();
    if (!mokuroState.manga) return;
    const idx = parseInt(idx1Based, 10) - 1;
    if (!isNaN(idx) && idx >= 0 && idx < mokuroState.manga.pages.length) {
      if (mokuroState.isCascade) {
        scrollToPageInCascade(idx, smooth);
      } else {
        mokuroState.currentPageIdx = idx;
        renderCurrentPages();
      }
    }
  }

  // Clic en bordes laterales (depende de R2L / L2R)
  function handleLeftZoneClick() {
    if (mokuroState.isR2L) {
      // En lectura japonesa, el borde izquierdo avanza a la siguiente página
      nextPage();
    } else {
      prevPage();
    }
  }

  function handleRightZoneClick() {
    if (mokuroState.isR2L) {
      // En lectura japonesa, el borde derecho retrocede
      prevPage();
    } else {
      nextPage();
    }
  }

  // ========================================================================
  // POPUP DE MINADO TORII & ACCIONES RÁPIDAS
  // ========================================================================
  let activePopupContext = null;

  function openToriiMiningPopup(text, clientX, clientY, block = null, pageData = null, boxDiv = null) {
    const popup = document.getElementById('torii-quick-popup');
    const textEl = document.getElementById('quick-popup-text-content');
    if (!popup || !textEl) return;

    activePopupContext = { block, pageData, boxDiv };

    mokuroState.activeTextBoxText = text.trim();
    textEl.textContent = mokuroState.activeTextBoxText;

    const isMobile = window.innerWidth <= 768;
    if (isMobile) {
      // En móvil, se abre como Bottom Sheet limpio anclado a la parte inferior
      popup.classList.add('mobile-bottom-sheet');
      popup.style.left = '';
      popup.style.top = '';
      popup.style.right = '';
      popup.style.bottom = '';
    } else {
      popup.classList.remove('mobile-bottom-sheet');
      // Posicionar el popup cerca del cursor sin desbordar la pantalla en PC
      const popupW = 340;
      const popupH = 180;
      let posX = clientX + 15;
      let posY = clientY + 15;

      if (posX + popupW > window.innerWidth) posX = window.innerWidth - popupW - 20;
      if (posY + popupH > window.innerHeight) posY = window.innerHeight - popupH - 20;
      if (posX < 10) posX = 10;
      if (posY < 10) posY = 10;

      popup.style.left = `${posX}px`;
      popup.style.top = `${posY}px`;
    }

    popup.style.display = 'block';

    // Refrescar estado del botón toggle y activación de edición en el popup
    updateEditablePopupBtn(false);
  }

  function updateEditablePopupBtn(autoFocus = false) {
    const btnToggleEditablePopup = document.getElementById('btn-toggle-editable-popup');
    const labelEl = document.getElementById('editable-popup-label');
    const textEl = document.getElementById('quick-popup-text-content');

    if (textEl) {
      textEl.contentEditable = mokuroState.editableText ? 'true' : 'false';
      textEl.classList.toggle('is-editable', !!mokuroState.editableText);
      textEl.title = mokuroState.editableText
        ? 'Edición activa: escribe para corregir el texto OCR'
        : 'Haz clic en "Editar" para modificar este texto';

      if (autoFocus && mokuroState.editableText) {
        textEl.focus();
        try {
          const range = document.createRange();
          range.selectNodeContents(textEl);
          range.collapse(false);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        } catch(e) {}
      }
    }

    if (btnToggleEditablePopup) {
      if (mokuroState.editableText) {
        btnToggleEditablePopup.classList.add('active');
        btnToggleEditablePopup.title = 'Texto editable: ACTIVO (clic para desactivar)';
        if (labelEl) labelEl.textContent = 'Editar ON';
      } else {
        btnToggleEditablePopup.classList.remove('active');
        btnToggleEditablePopup.title = 'Texto editable: INACTIVO (clic para activar)';
        if (labelEl) labelEl.textContent = 'Editar OFF';
      }
    }
  }

  function closeToriiMiningPopup() {
    flushSaveMangaPages();
    activePopupContext = null;
    const popup = document.getElementById('torii-quick-popup');
    if (popup) {
      popup.style.display = 'none';
      popup.classList.remove('mobile-bottom-sheet');
    }
  }

  function getCleanSentenceForMining(text) {
    if (!text) return '';
    const hasJapanese = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(text);
    if (hasJapanese) {
      return text.replace(/[\r\n]+/g, '').trim();
    }
    return text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function playPronunciation(text) {
    if (!('speechSynthesis' in window)) return;
    const cleanText = getCleanSentenceForMining(text);
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = 'ja-JP';
    utterance.rate = 0.9;
    window.speechSynthesis.speak(utterance);
  }

  function copyCurrentMokuroText() {
    if (!mokuroState.activeTextBoxText) return;
    const cleanText = getCleanSentenceForMining(mokuroState.activeTextBoxText);
    navigator.clipboard.writeText(cleanText).then(() => {
      if (typeof mostrarToast === 'function') {
        mostrarToast('📋 Texto copiado al portapapeles');
      } else {
        alert('Texto copiado: ' + cleanText);
      }
    });
  }

  // ========================================================================
  // MINADO A ANKI CON HERRAMIENTA DE RECORTE (SNIPPING TOOL) Y SELECCIÓN DE KANJI
  // ========================================================================
  function mineCurrentMokuroText() {
    const text = mokuroState.activeTextBoxText;
    if (!text) return;
    closeToriiMiningPopup();
    const cleanText = getCleanSentenceForMining(text);
    startMangaAnkiMiningFlow(cleanText);
  }

  function startMangaAnkiMiningFlow(sentence) {
    // 1. Iniciar la herramienta de recorte de pantalla estilo Windows sobre el manga
    startMangaSnippingTool(sentence, (croppedDataUrl) => {
      // 2. Al capturar el recorte (o si se omite), abrir modal para elegir kanji y crear tarjeta Anki
      openAnkiMangaCardModal(sentence, croppedDataUrl);
    });
  }

  // Herramienta de recorte de pantalla (Snipping Tool) sobre el lector
  function startMangaSnippingTool(sentence, onDone) {
    const oldOverlay = document.getElementById('manga-snipping-overlay');
    if (oldOverlay) oldOverlay.remove();

    const overlay = document.createElement('div');
    overlay.id = 'manga-snipping-overlay';
    overlay.className = 'manga-snipping-overlay';
    overlay.innerHTML = `
      <div class="snipping-toolbar">
        <span>✂️ Arrastra con el cursor para recortar la viñeta del manga</span>
        <button type="button" class="btn-snip-skip" id="btn-snip-skip" title="Crear tarjeta sin imagen">Omitir recorte ⏩</button>
        <button type="button" class="btn-snip-cancel" id="btn-snip-cancel" title="Cancelar recorte">&times;</button>
      </div>
      <div id="snipping-selection-box" class="snipping-selection-box"></div>
    `;

    const hostTarget = document.fullscreenElement || document.webkitFullscreenElement || document.getElementById('mokuro-reader-wrapper') || document.body;
    hostTarget.appendChild(overlay);

    const box = overlay.querySelector('#snipping-selection-box');
    let isDragging = false;
    let startX = 0, startY = 0;
    let currentRect = null;

    const onMouseDown = (e) => {
      if (e.target.closest('.snipping-toolbar')) return;
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      currentRect = { left: startX, top: startY, width: 0, height: 0 };
      box.style.display = 'block';
      box.style.left = `${startX}px`;
      box.style.top = `${startY}px`;
      box.style.width = '0px';
      box.style.height = '0px';
    };

    const onMouseMove = (e) => {
      if (!isDragging) return;
      const x1 = Math.min(startX, e.clientX);
      const y1 = Math.min(startY, e.clientY);
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);

      currentRect = { left: x1, top: y1, width: w, height: h };
      box.style.left = `${x1}px`;
      box.style.top = `${y1}px`;
      box.style.width = `${w}px`;
      box.style.height = `${h}px`;
    };

    const onMouseUp = () => {
      if (!isDragging) return;
      isDragging = false;

      if (currentRect && currentRect.width > 25 && currentRect.height > 25) {
        cleanup();
        const cropped = captureMangaScreenRegion(currentRect);
        onDone(cropped);
      } else {
        box.style.display = 'none';
        currentRect = null;
      }
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        cleanup();
      }
    };

    const cleanup = () => {
      overlay.remove();
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keydown', onKeyDown);
    };

    overlay.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keydown', onKeyDown);

    overlay.querySelector('#btn-snip-cancel').addEventListener('click', cleanup);
    overlay.querySelector('#btn-snip-skip').addEventListener('click', () => {
      cleanup();
      onDone(null);
    });
  }

  // Recortar la región seleccionada de las páginas visibles en alta resolución nativa
  function captureMangaScreenRegion(rect) {
    try {
      const pc = document.getElementById('mokuro-pages-container');
      if (!pc) return null;

      const visiblePages = pc.querySelectorAll('.mokuro-page.visible-page');
      if (visiblePages.length === 0) return null;

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(rect.width);
      canvas.height = Math.round(rect.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      let drawn = false;
      visiblePages.forEach(p => {
        const img = p.querySelector('img.page-img');
        if (!img || !img.naturalWidth) return;

        const imgRect = img.getBoundingClientRect();
        const interLeft = Math.max(rect.left, imgRect.left);
        const interTop = Math.max(rect.top, imgRect.top);
        const interRight = Math.min(rect.left + rect.width, imgRect.right);
        const interBottom = Math.min(rect.top + rect.height, imgRect.bottom);

        if (interRight > interLeft && interBottom > interTop) {
          const interW = interRight - interLeft;
          const interH = interBottom - interTop;

          const scaleX = img.naturalWidth / imgRect.width;
          const scaleY = img.naturalHeight / imgRect.height;

          const srcX = (interLeft - imgRect.left) * scaleX;
          const srcY = (interTop - imgRect.top) * scaleY;
          const srcW = interW * scaleX;
          const srcH = interH * scaleY;

          const destX = interLeft - rect.left;
          const destY = interTop - rect.top;

          ctx.drawImage(img, srcX, srcY, srcW, srcH, destX, destY, interW, interH);
          drawn = true;
        }
      });

      return drawn ? canvas.toDataURL('image/jpeg', 0.92) : null;
    } catch (err) {
      console.warn('Error capturando recorte del manga:', err);
      return null;
    }
  }

  // Obtener traducción rápida automática al español
  async function translateMangaSentence(text) {
    if (!text || !text.trim()) return '';
    try {
      const clean = text.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').trim();
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ja&tl=es&dt=t&q=${encodeURIComponent(clean)}`;
      const res = await fetch(url);
      if (!res.ok) return '';
      const data = await res.json();
      if (data && data[0] && Array.isArray(data[0])) {
        return data[0].map(item => item[0]).filter(Boolean).join(' ');
      }
    } catch(e) {
      console.warn('Aviso traducción automática:', e);
    }
    return '';
  }

  // Caché de mazos de Anki y función para sincronizar con AnkiConnect
  let cachedMangaAnkiDecks = [];

  async function loadMangaAnkiDecks(silent = false) {
    const selectDeck = document.getElementById('manga-anki-deck-select');
    const statusIndicator = document.getElementById('manga-anki-status-indicator');
    const helpInfo = document.getElementById('manga-anki-help-info');
    const btnConnect = document.getElementById('btn-manga-connect-anki');
    const settingsGroup = document.getElementById('manga-anki-settings-group');
    const toggleEnabled = document.getElementById('manga-anki-enabled-toggle');
    const inputUrl = document.getElementById('manga-anki-url-input');

    if (toggleEnabled) toggleEnabled.checked = (localStorage.getItem('anki_enabled') !== 'false');
    if (inputUrl && typeof ankiConfig !== 'undefined') inputUrl.value = ankiConfig.url || localStorage.getItem('anki_url') || 'http://127.0.0.1:8765';

    if (!selectDeck) return cachedMangaAnkiDecks;

    if (btnConnect && !silent) {
      btnConnect.innerHTML = '<span>⏳ Conectando con Anki...</span>';
    }

    if (typeof invokeAnki !== 'function') {
      if (statusIndicator) {
        statusIndicator.textContent = '● Sin módulo';
        statusIndicator.className = 'anki-status offline';
      }
      return [];
    }

    try {
      const resDecks = await invokeAnki('deckNames');
      if (resDecks.error || !resDecks.result || resDecks.result.length === 0) {
        if (statusIndicator) {
          statusIndicator.textContent = '● Desconectado';
          statusIndicator.className = 'anki-status offline';
        }
        if (btnConnect) {
          btnConnect.style.display = 'flex';
          btnConnect.innerHTML = '<span>🔗 Reintentar Conexión a Anki</span>';
        }
        if (settingsGroup) settingsGroup.style.display = 'none';
        if (helpInfo && !silent) {
          helpInfo.style.display = 'block';
          if (resDecks.errorType === 'MIXED_CONTENT') {
            helpInfo.innerHTML = `<strong>⚠️ Permiso de AnkiConnect:</strong> Si apareció una ventana emergente pidiendo permiso, pulsa <strong>Permitir</strong>.<br><br>💡 Si usas HTTPS, abre la web desde <strong>http://</strong> o permite contenido no seguro en la barra de direcciones.`;
          } else {
            helpInfo.innerHTML = `<strong>⚠️ Anki no responde:</strong><br>1. Asegúrate de tener Anki abierto.<br>2. Revisa que <strong>AnkiConnect</strong> (código: <code>2055492159</code>) esté instalado en Anki.`;
          }
        }
        return [];
      }

      // Conexión exitosa
      cachedMangaAnkiDecks = resDecks.result;
      if (statusIndicator) {
        statusIndicator.textContent = '● Conectado';
        statusIndicator.className = 'anki-status online';
      }
      if (btnConnect) btnConnect.style.display = 'none';
      if (settingsGroup) settingsGroup.style.display = 'block';
      if (helpInfo) {
        helpInfo.style.display = 'none';
        helpInfo.innerHTML = '';
      }

      // Llenar select del toolbar
      selectDeck.innerHTML = '';
      const savedDeck = localStorage.getItem('anki_deck') || (typeof ankiConfig !== 'undefined' ? ankiConfig.deck : '') || 'Default';
      
      cachedMangaAnkiDecks.forEach(deckName => {
        const opt = document.createElement('option');
        opt.value = deckName;
        opt.textContent = deckName;
        selectDeck.appendChild(opt);
      });

      if (cachedMangaAnkiDecks.includes(savedDeck)) {
        selectDeck.value = savedDeck;
      } else if (cachedMangaAnkiDecks.length > 0) {
        selectDeck.value = cachedMangaAnkiDecks[0];
      }

      return cachedMangaAnkiDecks;
    } catch(e) {
      console.warn('Error al cargar mazos de Anki:', e);
      return [];
    }
  }

  // Ventana modal para configurar el anverso (Kanji elegido) y el reverso (oración + traducción + recorte)
  function openAnkiMangaCardModal(sentence, initialCroppedDataUrl) {
    const existing = document.getElementById('modal-anki-manga-creator');
    if (existing) existing.remove();

    // Extraer kanjis individuales de la oración
    const kanjiMatches = sentence.match(/[\u4e00-\u9faf\u3400-\u4dbf]/g) || [];
    const uniqueKanjis = Array.from(new Set(kanjiMatches));
    const initialKanji = uniqueKanjis.length > 0 ? uniqueKanjis[0] : sentence.trim().split(/\s+/)[0] || sentence.trim();
    const activeSavedDeck = localStorage.getItem('anki_deck') || (typeof ankiConfig !== 'undefined' ? ankiConfig.deck : '') || 'Default';

    let activeCroppedUrl = initialCroppedDataUrl;

    const modal = document.createElement('div');
    modal.id = 'modal-anki-manga-creator';
    modal.className = 'modal-overlay-manga active';
    modal.style.zIndex = '100080';

    modal.innerHTML = `
      <div class="modal-content-manga modal-anki-manga" style="max-width: 540px; padding: 24px; border-radius: 20px;">
        <div class="modal-header-manga" style="margin-bottom: 16px;">
          <h3 style="display: flex; align-items: center; gap: 8px;"><img src="image/anki-icon.webp" alt="Anki" class="anki-btn-icon" width="22" height="22" style="width: 22px; height: 22px;" /> Minar a Anki</h3>
          <button class="modal-close-btn-manga" id="btn-close-anki-creator">&times;</button>
        </div>

        <!-- Imagen recortada del manga -->
        <div id="anki-crop-preview-wrap" style="text-align: center; margin-bottom: 16px; ${!activeCroppedUrl ? 'display:none;' : ''}">
          <div style="position: relative; display: inline-block; max-width: 100%; border-radius: 12px; overflow: hidden; border: 1px solid rgba(19, 162, 206, 0.35); box-shadow: 0 4px 14px rgba(0,0,0,0.3);">
            <img id="anki-crop-img-el" src="${activeCroppedUrl || ''}" alt="Recorte de viñeta" style="max-height: 180px; max-width: 100%; display: block; object-fit: contain;">
            <button type="button" id="btn-recrop-action" style="position: absolute; bottom: 8px; right: 8px; background: rgba(20, 24, 33, 0.85); color: #fff; border: 1px solid rgba(255,255,255,0.4); border-radius: 6px; padding: 4px 9px; font-size: 0.76rem; font-weight: 700; cursor: pointer;">
              ✂️ Recortar de nuevo
            </button>
          </div>
        </div>

        ${!activeCroppedUrl ? `
          <div style="margin-bottom: 16px; text-align: center;">
            <button type="button" id="btn-take-crop-action" class="btn-upload-choice btn-secondary-choice" style="padding: 7px 14px; font-size: 0.85rem;">
              ✂️ Recortar imagen del manga
            </button>
          </div>
        ` : ''}

        <!-- Anverso (Kanji elegido) -->
        <div style="margin-bottom: 16px;">
          <label style="display: block; font-weight: 700; font-size: 0.92rem; margin-bottom: 6px; color: var(--azulNa, #13a2ce);">
            🏷️ Anverso (Kanji o palabra objetivo):
          </label>
          <input type="text" id="input-anki-front-kanji" value="${escapeHtml(initialKanji)}" style="width: 100%; padding: 10px 14px; font-size: 1.5rem; font-weight: 800; text-align: center; border-radius: 10px; border: 2px solid rgba(19, 162, 206, 0.4); background: rgba(0,0,0,0.02); color: inherit; box-sizing: border-box;" placeholder="Kanji...">
          
          <div id="anki-kanji-chips-container" style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; align-items: center;">
            <span style="font-size: 0.8rem; color: #888;">Kanjis detectados:</span>
            ${uniqueKanjis.map(k => `
              <button type="button" class="kanji-chip-btn ${k === initialKanji ? 'active' : ''}" data-kanji="${escapeHtml(k)}">${escapeHtml(k)}</button>
            `).join('')}
            ${uniqueKanjis.length === 0 ? '<small style="color:#777; font-size:0.8rem;">(No se detectaron kanjis individuales; puedes escribir la palabra que gustes)</small>' : ''}
          </div>
        </div>

        <!-- Reverso: Oración, Furigana y Traducción -->
        <div style="margin-bottom: 14px;">
          <label style="display: block; font-weight: 700; font-size: 0.88rem; margin-bottom: 5px; color: #999;">
            💬 Reverso — Oración completa:
          </label>
          <textarea id="input-anki-back-sentence" rows="2" style="width: 100%; padding: 9px 12px; font-size: 0.95rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.15); background: rgba(0,0,0,0.03); color: inherit; box-sizing: border-box; resize: vertical;">${escapeHtml(sentence)}</textarea>
        </div>

        <div style="margin-bottom: 14px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px;">
            <label for="input-anki-back-furigana" style="font-weight: 700; font-size: 0.88rem; color: #999;">
              🌸 Reverso — Furigana / Lectura:
            </label>
            <span style="font-size: 0.76rem; color: #888;">(formato Kanji[furigana] o &lt;ruby&gt;)</span>
          </div>
          <input type="text" id="input-anki-back-furigana" value="${escapeHtml(sentence)}" style="width: 100%; padding: 9px 12px; font-size: 0.92rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.15); background: rgba(0,0,0,0.03); color: inherit; box-sizing: border-box;" placeholder="Ej: 私[わたし]は 学生[がくせい]です">
        </div>

        <div style="margin-bottom: 16px;">
          <label style="display: flex; justify-content: space-between; font-weight: 700; font-size: 0.88rem; margin-bottom: 5px; color: #999;">
            <span>🌐 Reverso — Traducción al español:</span>
            <span id="anki-trans-status" style="font-size: 0.78rem; font-weight: normal; color: var(--azulNa, #13a2ce);">Traduciendo...</span>
          </label>
          <input type="text" id="input-anki-back-trans" style="width: 100%; padding: 9px 12px; font-size: 0.92rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.15); background: rgba(0,0,0,0.03); color: inherit; box-sizing: border-box;" placeholder="Cargando traducción automática...">
        </div>

        <!-- Mazo de Anki (Deck) Destino -->
        <div style="margin-bottom: 22px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px;">
            <label for="input-anki-modal-deck" style="display: block; font-weight: 700; font-size: 0.88rem; color: #999;">
              📁 Guardar en mazo de Anki (Deck):
            </label>
            <span id="anki-modal-deck-indicator" style="font-size: 0.78rem; color: var(--azulNa, #13a2ce);">
              ${cachedMangaAnkiDecks.length > 0 ? '✓ Mazos sincronizados' : 'Buscando mazos...'}
            </span>
          </div>
          <select id="input-anki-modal-deck" style="width: 100%; padding: 9px 12px; font-size: 0.92rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.15); background: rgba(0,0,0,0.03); color: inherit; box-sizing: border-box; cursor: pointer;">
            <option value="${escapeHtml(activeSavedDeck)}">${escapeHtml(activeSavedDeck)}</option>
          </select>
        </div>

        <!-- Acciones -->
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" id="btn-anki-cancel-card" class="btn-upload-choice btn-secondary-choice" style="padding: 9px 16px;">
            Cancelar
          </button>
          <button type="button" id="btn-anki-confirm-save" class="btn-hero-lectura btn-hero-mokuro" style="padding: 9px 20px; font-size: 0.95rem; display: inline-flex; align-items: center; gap: 8px;">
            <img src="image/anki-icon.webp" alt="Anki" class="anki-btn-icon" width="18" height="18" style="width: 18px; height: 18px;" /> Crear Tarjeta en Anki
          </button>
        </div>
      </div>
    `;

    const hostTarget = document.fullscreenElement || document.webkitFullscreenElement || document.getElementById('mokuro-reader-wrapper') || document.body;
    hostTarget.appendChild(modal);

    const inputKanji = modal.querySelector('#input-anki-front-kanji');
    const inputSentence = modal.querySelector('#input-anki-back-sentence');
    const inputFurigana = modal.querySelector('#input-anki-back-furigana');
    const inputTrans = modal.querySelector('#input-anki-back-trans');
    const statusTrans = modal.querySelector('#anki-trans-status');
    const chips = modal.querySelectorAll('.kanji-chip-btn');
    const selectModalDeck = modal.querySelector('#input-anki-modal-deck');
    const deckIndicator = modal.querySelector('#anki-card-deck-indicator');

    // Traducir automáticamente la oración
    translateMangaSentence(sentence).then(tr => {
      if (inputTrans) inputTrans.value = tr;
      if (statusTrans) statusTrans.textContent = tr ? '✓ Traducido' : '';
    });

    // Cargar y poblar lista de mazos en el modal
    const populateModalDecks = (decks) => {
      if (!selectModalDeck || !decks || decks.length === 0) return;
      selectModalDeck.innerHTML = '';
      decks.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d;
        opt.textContent = d;
        selectModalDeck.appendChild(opt);
      });
      const currentDeck = localStorage.getItem('anki_deck') || (typeof ankiConfig !== 'undefined' ? ankiConfig.deck : '') || 'Default';
      if (decks.includes(currentDeck)) {
        selectModalDeck.value = currentDeck;
      } else {
        selectModalDeck.value = decks[0];
      }
      if (deckIndicator) deckIndicator.textContent = '✓ Mazos sincronizados';
    };

    if (cachedMangaAnkiDecks && cachedMangaAnkiDecks.length > 0) {
      populateModalDecks(cachedMangaAnkiDecks);
    } else {
      loadMangaAnkiDecks(true).then(decks => {
        if (decks && decks.length > 0) {
          populateModalDecks(decks);
        } else if (deckIndicator) {
          deckIndicator.textContent = '● Usando mazo predeterminado';
        }
      });
    }

    // Clic en chips de kanji para seleccionarlo en el anverso
    chips.forEach(chip => {
      chip.addEventListener('click', () => {
        chips.forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        inputKanji.value = chip.getAttribute('data-kanji') || '';
        inputKanji.focus();
      });
    });

    // Recortar de nuevo
    const handleReCrop = () => {
      modal.remove();
      startMangaSnippingTool(sentence, (newCrop) => {
        openAnkiMangaCardModal(sentence, newCrop || activeCroppedUrl);
      });
    };

    const btnRecrop = modal.querySelector('#btn-recrop-action');
    if (btnRecrop) btnRecrop.addEventListener('click', handleReCrop);

    const btnTakeCrop = modal.querySelector('#btn-take-crop-action');
    if (btnTakeCrop) btnTakeCrop.addEventListener('click', handleReCrop);

    // Cerrar
    const closeModal = () => modal.remove();
    modal.querySelector('#btn-close-anki-creator').addEventListener('click', closeModal);
    modal.querySelector('#btn-anki-cancel-card').addEventListener('click', closeModal);

    // Guardar tarjeta
    modal.querySelector('#btn-anki-confirm-save').addEventListener('click', async () => {
      const kanjiVal = inputKanji.value.trim() || initialKanji;
      const sentenceVal = inputSentence.value.trim() || sentence;
      const furiganaVal = (inputFurigana ? inputFurigana.value.trim() : '') || sentenceVal;
      const transVal = inputTrans.value.trim();
      const chosenDeck = (selectModalDeck && selectModalDeck.value) ? selectModalDeck.value : activeSavedDeck;

      const btnSave = modal.querySelector('#btn-anki-confirm-save');
      btnSave.disabled = true;
      btnSave.textContent = 'Guardando en Anki...';

      // Persistir preferencia de mazo seleccionada
      if (chosenDeck) {
        localStorage.setItem('anki_deck', chosenDeck);
        if (typeof ankiConfig !== 'undefined') ankiConfig.deck = chosenDeck;
        const deckSelectEl = document.getElementById('manga-anki-deck-select');
        if (deckSelectEl && deckSelectEl.value !== chosenDeck) {
          deckSelectEl.value = chosenDeck;
        }
      }

      await saveAnkiMangaNote({
        kanji: kanjiVal,
        sentence: sentenceVal,
        furigana: furiganaVal,
        translation: transVal,
        croppedDataUrl: activeCroppedUrl,
        deckName: chosenDeck
      });

      modal.remove();
    });
  }

  // Enviar a AnkiConnect y guardar en tarjetas locales de Nihongo no Torii
  async function saveAnkiMangaNote({ kanji, sentence, furigana, translation, croppedDataUrl, deckName }) {
    const timestamp = Date.now();
    const sourceTitle = (mokuroState.manga && mokuroState.manga.title) 
      ? `Manga: ${mokuroState.manga.title}${mokuroState.manga.volume ? ' - ' + mokuroState.manga.volume : ''}` 
      : 'Manga Mokuro';

    let ankiSaved = false;
    let ankiErrorMsg = null;
    let finalDeckName = (deckName || localStorage.getItem('anki_deck') || (typeof ankiConfig !== 'undefined' ? ankiConfig.deck : null) || 'Default').trim();

    // 1. Enviar directamente a Anki vía AnkiConnect usando la integración nativa
    if (typeof window.enviarMangaAAnki === 'function') {
      try {
        const resAnki = await window.enviarMangaAAnki({
          kanji,
          sentence,
          furigana,
          translation,
          croppedDataUrl,
          deckName: finalDeckName,
          sourceTitle
        });

        if (resAnki && resAnki.id) {
          ankiSaved = true;
          finalDeckName = resAnki.deck || finalDeckName;
          console.log('✅ Tarjeta de manga creada exitosamente en Anki:', resAnki);
        }
      } catch (err) {
        console.error('Error al guardar tarjeta en Anki:', err);
        ankiErrorMsg = err.message || String(err);
      }
    } else if (typeof invokeAnki === 'function') {
      // Fallback si enviarMangaAAnki estuviera en proceso de carga
      try {
        await invokeAnki('createDeck', 6, { deck: finalDeckName });
        const allModelsRes = await invokeAnki('modelNames');
        const userModels = (allModelsRes && allModelsRes.result) ? allModelsRes.result : ['Basic'];
        const modelName = userModels.find(m => ["basic", "basico", "básico"].includes(m.toLowerCase().trim())) || userModels[0];
        const fieldsRes = await invokeAnki('modelFieldNames', 6, { modelName });
        const fields = (fieldsRes && fieldsRes.result) ? fieldsRes.result : ['Front', 'Back'];
        
        const fieldsObj = {};
        fields.forEach(f => fieldsObj[f] = '');
        fieldsObj[fields[0]] = kanji;
        fieldsObj[fields[1] || fields[0]] = `<div style="font-size:1.3em; font-weight:bold;">${escapeHtml(sentence)}</div>${translation ? `<div style="color:#FFDEBD;">${escapeHtml(translation)}</div>` : ''}`;

        const payload = {
          deckName: finalDeckName,
          modelName: modelName,
          fields: fieldsObj,
          tags: ['ToriiManga'],
          options: { allowDuplicate: true }
        };

        if (croppedDataUrl) {
          let b64 = croppedDataUrl;
          if (b64.includes(',')) b64 = b64.split(',')[1];
          b64 = b64.replace(/[\r\n\s]/g, '');
          if (b64.length > 50) {
            payload.picture = [{
              data: b64,
              filename: `manga_torii_${timestamp}.jpg`,
              fields: [fields[1] || fields[0]]
            }];
          }
        }

        const res = await invokeAnki('addNote', 6, { note: payload });
        if (res && res.result) {
          ankiSaved = true;
        } else if (res && res.error) {
          ankiErrorMsg = res.error;
        }
      } catch (fallbackErr) {
        ankiErrorMsg = fallbackErr.message || String(fallbackErr);
      }
    } else {
      ankiErrorMsg = 'AnkiConnect no está disponible en la página';
    }

    // 2. Guardar en tarjetas minadas locales (torii_mined_cards)
    const localCard = {
      id: `Manga_${timestamp}`,
      palabra: kanji,
      kanji: kanji,
      oracion: sentence,
      furigana: furigana || sentence,
      traduccion: translation,
      imagen: croppedDataUrl || '',
      tipo: 'imagen',
      fuente: sourceTitle,
      mazo: finalDeckName,
      fecha: new Date().toLocaleDateString()
    };

    try {
      let list = JSON.parse(localStorage.getItem('torii_mined_cards') || '[]');
      list.unshift(localCard);
      localStorage.setItem('torii_mined_cards', JSON.stringify(list));
      if (typeof minedCardsList !== 'undefined' && Array.isArray(minedCardsList)) {
        minedCardsList.unshift(localCard);
        if (typeof renderMinedCardsUI === 'function') renderMinedCardsUI();
      }
    } catch(e) {}

    // 3. Notificación con diagnóstico claro
    if (ankiSaved) {
      if (typeof mostrarToast === 'function') {
        mostrarToast(`📇 ¡Tarjeta creada con éxito en el mazo "${finalDeckName}" de Anki!`);
      }
    } else {
      if (typeof mostrarToast === 'function') {
        if (ankiErrorMsg) {
          mostrarToast(`⚠️ Anki: ${ankiErrorMsg} (Guardada en tu lista web)`);
        } else {
          mostrarToast('⭐ Tarjeta guardada en tus Tarjetas Minadas de Torii');
        }
      }
    }
  }

  // ========================================================================
  // CARGADORES DE MANGA (DEMO, LOCAL Y CARPETA)
  // ========================================================================
  function openReaderModal() {
    _nextVolumeDismissed = false;
    const wrapper = document.getElementById('mokuro-reader-wrapper');
    const container = document.getElementById('mokuro-pages-container');
    if (wrapper) {
      wrapper.classList.add('active');
      wrapper.classList.remove('immersive-ui-hidden');
      document.body.classList.add('mokuro-reading-active');
      document.body.style.overflow = 'hidden';
      syncUIWithState();
      if (container) container.innerHTML = '';
      currentMangaKey = null;           // Forzar reconstrucción de páginas
      if (getActiveProfile() === 'mobile') {
        mokuroState.zoomMode = 'fit-screen';
        mokuroState.isDoublePage = false;
        wrapper.classList.add('is-mobile-ui');
      } else {
        mokuroState.zoomMode = 'fit-screen';
        wrapper.classList.remove('is-mobile-ui');
      }
      mokuroState.isManualZoom = false;
      mokuroState.manualScale = null;
      updateZoomToggleBtn();
      initPanzoom();
      renderCurrentPages();
    }
  }

  function closeReaderModal() {
    flushSaveMangaPages();
    flushPendingReadProgress();
    const wrapper = document.getElementById('mokuro-reader-wrapper');
    const stage = document.getElementById('mokuro-stage');
    const container = document.getElementById('mokuro-pages-container');
    if (document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
      if (exit) exit.call(document).catch(() => {});
    }
    if (wrapper) {
      wrapper.classList.remove('active');
      wrapper.classList.remove('immersive-ui-hidden');
      document.body.classList.remove('mokuro-reading-active');
      document.body.style.overflow = '';
      if (stage) {
        stage.classList.remove('cascade-mode');
        stage.classList.remove('panzoom-active');
        stage.scrollTop = 0;
      }
      if (container) {
        container.classList.remove('cascade-view');
        resetCascadePageSizing();
      }
      if (pzInstance) {
        pzInstance.dispose();
        pzInstance = null;
      }
      // Limpiar listener de scroll del stage
      if (stageWheelHandler && stage) {
        stage.removeEventListener('wheel', stageWheelHandler);
        stageWheelHandler = null;
      }
      closeToriiMiningPopup();
    }
  }

  // Cargar manga de prueba incluido en Nihongo no Torii
  window.cargarMangaDemo = function() {
    const demoMokuroUrl = 'manga/demo/vol1/vol1.mokuro';
    fetch(demoMokuroUrl)
      .then(res => {
        if (!res.ok) throw new Error('No se pudo cargar el archivo demo .mokuro');
        return res.json();
      })
      .then(data => {
        // Enlazar imágenes locales
        mokuroState.imageUrls.clear();
        mokuroState.manga = {
          title: data.title === 'test0' ? "うちの猫’ず日記 (Diario de mis gatos)" : data.title,
          volume: "Volumen 1",
          pages: data.pages.map(p => {
            const filename = p.img_path.split(/[/\\]/).pop();
            return {
              ...p,
              img_path: `manga/demo/vol1/${filename}`
            };
          })
        };
        mokuroState.currentPageIdx = 0;
        openReaderModal();
      })
      .catch(err => {
        console.error('Error cargando demo:', err);
        alert('Error al cargar el demo de Mokuro. Asegúrate de estar ejecutando en un servidor local o revisa la ruta.');
      });
  };

  // Procesar carpeta seleccionada por el usuario (webkitdirectory)
  function handleFolderSelection(files) {
    if (!files || files.length === 0) return;

    // Si es un archivo CBZ o ZIP individual
    const firstFile = files[0];
    if (files.length === 1 && /\.(cbz|zip)$/i.test(firstFile.name)) {
      if (window.ToriiMangaDB && typeof JSZip !== 'undefined') {
        if (typeof mostrarToast === 'function') {
          mostrarToast(`📦 Descomprimiendo ${firstFile.name}...`);
        }
        window.ToriiMangaDB.processCbzOrZip(firstFile, '', '', (pct, status) => {
          console.log(`[Importando CBZ/ZIP] ${pct}% - ${status}`);
        }).then(record => {
          if (typeof window.ToriiMangaDB.renderGrid === 'function') {
            window.ToriiMangaDB.renderGrid();
          }
          window.ToriiMangaDB.launchManga(record.id);
        }).catch(err => {
          console.error(err);
          alert('Error al procesar el archivo CBZ/ZIP: ' + err.message);
        });
        return;
      }
    }

    let mokuroFile = null;
    const imageFiles = new Map();
    const imageFilenames = [];

    Array.from(files).forEach(file => {
      const name = file.name;
      const lower = name.toLowerCase();
      // Omitir archivos de Mac OS, archivos ocultos y thumbnails de sistema
      if (name.startsWith('.') || lower.includes('__macosx') || /^(thumbs\.db|desktop\.ini|ehthumbs\.db|.*_thumb\..*)$/i.test(name)) {
        return;
      }
      if (lower.endsWith('.mokuro') || (lower.endsWith('.json') && !name.startsWith('.'))) {
        mokuroFile = file;
      } else if (/\.(jpe?g|png|webp|avif|gif)$/i.test(name)) {
        const url = URL.createObjectURL(file);
        imageFiles.set(name, url);
        imageFiles.set(name.toLowerCase(), url);
        imageFilenames.push(name);
      }
    });

    if (imageFilenames.length === 0 && !mokuroFile) {
      alert('No se encontraron imágenes ni archivos .mokuro válidos en la selección.');
      return;
    }

    // Ordenar imágenes de forma natural
    imageFilenames.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    // Detectar y omitir portada extra de baja calidad / miniatura redundante
    if (imageFilenames.length > 1) {
      const clean0 = imageFilenames[0].toLowerCase();
      const clean1 = imageFilenames[1].toLowerCase();
      const isCover0 = /^(!|_|000?_)?(cover|thumb|thumbnail|folder|preview|small)/i.test(clean0);
      const isNum1 = /^(000|001|01|1|p001|p01|page[_\-]?0*1)/i.test(clean1) || !isNaN(parseInt(clean1.replace(/\.[^/.]+$/, ''), 10));
      if (isCover0 && isNum1) {
        console.log(`[ToriiManga] Omitiendo portada extra en selección local: ${imageFilenames[0]}, adoptando: ${imageFilenames[1]}`);
        imageFilenames.shift();
      }
    }

    // Si ToriiMangaDB está disponible, guardar la carpeta en IndexedDB para que persista
    if (window.ToriiMangaDB && typeof JSZip !== 'undefined') {
      const folderName = (files[0].webkitRelativePath ? files[0].webkitRelativePath.split('/')[0] : 'Manga Local');
      if (typeof mostrarToast === 'function') {
        mostrarToast(`💾 Guardando "${folderName}" en tu biblioteca...`);
      }
      window.ToriiMangaDB.processFolder(files, '', '', (pct, status) => {
        console.log(`[Guardando Carpeta] ${pct}% - ${status}`);
      }).then(record => {
        if (typeof window.ToriiMangaDB.renderGrid === 'function') {
          window.ToriiMangaDB.renderGrid();
        }
        window.ToriiMangaDB.launchManga(record.id);
      }).catch(err => {
        console.warn('Error al guardar automáticamente carpeta en BD, abriendo en memoria:', err);
        // Fallback en memoria si IndexedDB fallara
        abrirEnMemoria(mokuroFile, imageFiles, imageFilenames, files);
      });
      return;
    }

    abrirEnMemoria(mokuroFile, imageFiles, imageFilenames, files);
  }

  function abrirEnMemoria(mokuroFile, imageFiles, imageFilenames, files) {
    if (mokuroFile) {
      const reader = new FileReader();
      reader.onload = function(e) {
        try {
          const data = JSON.parse(e.target.result);
          mokuroState.imageUrls = imageFiles;
          mokuroState.manga = {
            title: data.title || mokuroFile.name.replace(/\.[^/.]+$/, ''),
            volume: data.volume || 'Volumen 1',
            pages: data.pages || []
          };
          mokuroState.currentPageIdx = 0;
          openReaderModal();
        } catch (err) {
          console.error(err);
          alert('Error al leer el archivo .mokuro: Formato JSON inválido.');
        }
      };
      reader.readAsText(mokuroFile);
    } else {
      const pages = imageFilenames.map(name => ({
        img_path: name,
        img_width: 800,
        img_height: 1200,
        blocks: []
      }));

      const folderName = (files[0].webkitRelativePath ? files[0].webkitRelativePath.split('/')[0] : 'Manga Local');
      mokuroState.imageUrls = imageFiles;
      mokuroState.manga = {
        title: folderName,
        volume: 'Lectura Local',
        pages: pages
      };
      mokuroState.currentPageIdx = 0;
      openReaderModal();

      if (typeof mostrarToast === 'function') {
        mostrarToast('📖 Manga abierto (sin OCR de Mokuro)');
      }
    }
  }

  // Procesar archivos arrastrados o seleccionados con input múltiple
  function handleFilesSelection(files) {
    handleFolderSelection(files);
  }

  // ========================================================================
  // INICIALIZACIÓN DEL DOM & EVENT LISTENERS
  // ========================================================================
  document.addEventListener('DOMContentLoaded', () => {
    loadSavedPreferences();
    syncUIWithState();
    initCascadeDragPan();
    initCascadePinchZoom();
    initMobileGestures();

    // Controles de barra del lector
    const btnExit = document.getElementById('btn-exit-reader');
    const btnPrev = document.getElementById('btn-prev-page');
    const btnNext = document.getElementById('btn-next-page');
    const pageInput = document.getElementById('page-current-input');
    const zoneLeft = document.getElementById('nav-zone-left');
    const zoneRight = document.getElementById('nav-zone-right');

    if (btnExit) btnExit.addEventListener('click', closeReaderModal);
    if (btnPrev) btnPrev.addEventListener('click', prevPage);
    if (btnNext) btnNext.addEventListener('click', nextPage);
    if (zoneLeft) zoneLeft.addEventListener('click', handleLeftZoneClick);
    if (zoneRight) zoneRight.addEventListener('click', handleRightZoneClick);

    if (pageInput) {
      pageInput.addEventListener('change', (e) => goToPage(e.target.value));
      pageInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') goToPage(e.target.value);
      });
    }

    // Controles de barra inferior de avance rápido (Scrubber)
    const pageSlider = document.getElementById('reader-page-slider');
    const sliderTooltip = document.getElementById('slider-tooltip');
    const btnScrubberPrev = document.getElementById('btn-scrubber-prev');
    const btnScrubberNext = document.getElementById('btn-scrubber-next');

    if (btnScrubberPrev) btnScrubberPrev.addEventListener('click', prevPage);
    if (btnScrubberNext) btnScrubberNext.addEventListener('click', nextPage);

    if (pageSlider) {
      let _scrubberReleaseTimer = null;

      const commitScrubberPage = (val) => {
        _isDraggingScrubber = true;
        goToPage(val, false);
        clearTimeout(_scrubberReleaseTimer);
        _scrubberReleaseTimer = setTimeout(() => {
          _isDraggingScrubber = false;
          const scrubberWrap = document.getElementById('reader-bottom-scrubber');
          if (scrubberWrap) scrubberWrap.classList.remove('active-scrub');
        }, 150);
      };

      // Arrastrar en tiempo real el slider para previsualizar página
      pageSlider.addEventListener('input', (e) => {
        _isDraggingScrubber = true;
        const val = parseInt(e.target.value, 10);
        const max = parseInt(pageSlider.max, 10) || 1;
        const scrubberInfo = document.getElementById('scrubber-page-info');
        if (scrubberInfo) {
          scrubberInfo.textContent = `${val} / ${max}`;
        }
        syncScrubberTooltip(val, max);
      });

      // Al soltar o cambiar el slider, saltar inmediatamente a la página elegida
      pageSlider.addEventListener('change', (e) => {
        commitScrubberPage(e.target.value);
      });

      // Mantener visible la barra de avance mientras el usuario la está arrastrando
      const scrubberWrap = document.getElementById('reader-bottom-scrubber');
      if (scrubberWrap) {
        const startScrub = () => {
          _isDraggingScrubber = true;
          scrubberWrap.classList.add('active-scrub');
        };
        const endScrub = () => {
          clearTimeout(_scrubberReleaseTimer);
          _scrubberReleaseTimer = setTimeout(() => {
            _isDraggingScrubber = false;
            scrubberWrap.classList.remove('active-scrub');
          }, 150);
        };

        pageSlider.addEventListener('pointerdown', startScrub);
        pageSlider.addEventListener('touchstart', startScrub, { passive: true });
        window.addEventListener('pointerup', endScrub);
        window.addEventListener('touchend', endScrub);
        window.addEventListener('pointercancel', endScrub);
        window.addEventListener('touchcancel', endScrub);
      }
    }

    // Sincronizar estado de pantalla completa y reajustar visualización del manga
    const handleFullscreenChange = () => {
      updateFullscreenToolbarBtn();
      setTimeout(() => {
        applyCurrentZoomMode();
      }, 70);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);
    let _mobileResizeTimer = null;
    let _mobileAnchorTimer = null;
    let _pendingMobileAnchor = null;
    let _lastViewportW = window.innerWidth;
    let _lastViewportH = window.innerHeight;
    let _lastVVW = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    let _lastVVH = window.visualViewport ? window.visualViewport.height : window.innerHeight;

    function captureMobileReadingAnchor() {
      if (!mokuroState.manga) return null;
      if (!mokuroState.isCascade) {
        return { isCascade: false, pageIdx: mokuroState.currentPageIdx };
      }
      const stage = document.getElementById('mokuro-stage');
      const pageIdx = mokuroState.currentPageIdx;
      const pageEl = document.getElementById(`mokuro-page-${pageIdx}`);
      let relY = 0;
      if (stage && pageEl) {
        const stageRect = stage.getBoundingClientRect();
        const pageRect = pageEl.getBoundingClientRect();
        if (pageRect.height > 0) {
          const anchorY = stageRect.top + stageRect.height / 2;
          relY = Math.max(0, Math.min(1, (anchorY - pageRect.top) / pageRect.height));
        }
      }
      return { isCascade: true, pageIdx, relY };
    }

    function restoreMobileReadingAnchor(anchor) {
      if (!anchor || !mokuroState.manga) return;
      if (!anchor.isCascade) {
        mokuroState.currentPageIdx = anchor.pageIdx;
        clampPan();
        applyCurrentZoomMode();
        return;
      }
      _isSwitchingReadingMode = true;
      updateCascadeWindow(anchor.pageIdx);
      applyCascadePageSizing(null, null, false);
      const stage = document.getElementById('mokuro-stage');
      const pageEl = document.getElementById(`mokuro-page-${anchor.pageIdx}`);
      if (stage && pageEl) {
        const stageRect = stage.getBoundingClientRect();
        const pageRect = pageEl.getBoundingClientRect();
        const targetY = pageRect.top + (anchor.relY || 0) * pageRect.height;
        const stageCenterY = stageRect.top + stageRect.height / 2;
        stage.scrollTop += (targetY - stageCenterY);
      }
      mokuroState.currentPageIdx = anchor.pageIdx;
      requestAnimationFrame(() => {
        _isSwitchingReadingMode = false;
      });
    }

    function performMobileResizeRecalc() {
      updateFullscreenToolbarBtn();
      const wrapper = document.getElementById('mokuro-reader-wrapper');
      if (wrapper && wrapper.classList.contains('active')) {
        wrapper.classList.toggle('is-mobile-ui', getActiveProfile() === 'mobile');
        const anchor = _pendingMobileAnchor || captureMobileReadingAnchor();
        _pendingMobileAnchor = null;
        if (anchor) {
          restoreMobileReadingAnchor(anchor);
        } else if (mokuroState.isCascade) {
          applyCascadePageSizing();
        } else {
          clampPan();
          applyCurrentZoomMode();
        }
      } else {
        _pendingMobileAnchor = null;
      }
    }

    function scheduleMobileResizeRecalc() {
      if (!_pendingMobileAnchor) {
        _pendingMobileAnchor = captureMobileReadingAnchor();
      }
      if (_mobileResizeTimer) clearTimeout(_mobileResizeTimer);
      _mobileResizeTimer = setTimeout(() => {
        _mobileResizeTimer = null;
        requestAnimationFrame(performMobileResizeRecalc);
      }, 120);
    }

    window.addEventListener('resize', () => {
      if (getActiveProfile() !== 'mobile') {
        updateFullscreenToolbarBtn();
        const wrapper = document.getElementById('mokuro-reader-wrapper');
        if (wrapper && wrapper.classList.contains('active')) {
          wrapper.classList.toggle('is-mobile-ui', getActiveProfile() === 'mobile');
          if (mokuroState.isCascade) {
            applyCascadePageSizing();
          } else {
            clampPan();
            applyCurrentZoomMode();
          }
        }
        return;
      }

      const newW = window.innerWidth;
      const newH = window.innerHeight;
      if (newW === _lastViewportW && Math.abs(newH - _lastViewportH) < 150) {
        return;
      }
      _lastViewportW = newW;
      _lastViewportH = newH;
      scheduleMobileResizeRecalc();
    });

    window.addEventListener('orientationchange', () => {
      if (getActiveProfile() !== 'mobile') return;
      _pendingMobileAnchor = captureMobileReadingAnchor();
      if (_mobileAnchorTimer) clearTimeout(_mobileAnchorTimer);
      _mobileAnchorTimer = setTimeout(() => {
        _mobileAnchorTimer = null;
        _lastViewportW = window.innerWidth;
        _lastViewportH = window.innerHeight;
        if (window.visualViewport) {
          _lastVVW = window.visualViewport.width;
          _lastVVH = window.visualViewport.height;
        }
        requestAnimationFrame(performMobileResizeRecalc);
      }, 120);
    }, { passive: true });

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        if (getActiveProfile() !== 'mobile') return;
        const vvW = window.visualViewport.width;
        const vvH = window.visualViewport.height;
        if (Math.abs(vvW - _lastVVW) < 1 && Math.abs(vvH - _lastVVH) < 150) {
          return;
        }
        _lastVVW = vvW;
        _lastVVH = vvH;
        scheduleMobileResizeRecalc();
      }, { passive: true });
    }

    // Función para alternar modo Vertical / Horizontal
    function toggleCascadeMode(enable) {
      if (enable === undefined) {
        mokuroState.isCascade = !mokuroState.isCascade;
      } else {
        mokuroState.isCascade = !!enable;
      }

      _isSwitchingReadingMode = true;

      // Al cambiar modo de lectura, por defecto ajuste completo a pantalla
      mokuroState.zoomMode = 'fit-screen';
      mokuroState.isManualZoom = false;
      mokuroState.manualScale = null;

      savePreferences();
      syncUIWithState();
      renderCurrentPages();

      // Desactivar bandera tras asegurar el renderizado
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          _isSwitchingReadingMode = false;
        });
      });
    }

    // Scroll listener del escenario para rastrear la página actual en Modo Cascada
    const stageEl = document.getElementById('mokuro-stage');
    let _cascadeScrollTicking = false;
    if (stageEl) {
      stageEl.addEventListener('scroll', () => {
        if (!mokuroState.isCascade || !mokuroState.manga || _isSwitchingReadingMode) return;
        if (!_cascadeScrollTicking) {
          requestAnimationFrame(() => {
            handleCascadeScroll();
            _cascadeScrollTicking = false;
          });
          _cascadeScrollTicking = true;
        }
      }, { passive: true });
    }

    function handleCascadeScroll() {
      if (!mokuroState.isCascade || !mokuroState.manga || _isSwitchingReadingMode || _isDraggingScrubber) return;
      const stage = document.getElementById('mokuro-stage');
      if (!stage) return;

      const total = mokuroState.manga.pages.length;
      if (total === 0) return;

      // Detectar fin de tomo (con histéresis para no reaparecer al subir tras pulsar "Quedarme aquí")
      const distFromBottom = stage.scrollHeight - stage.scrollTop - stage.clientHeight;
      if (distFromBottom >= 150) {
        _nextVolumeDismissed = false;
      } else if (distFromBottom < 40 && !_nextVolumeDismissed) {
        if (mokuroState.seriesVolumes.length > 0 &&
            mokuroState.currentVolumeIndex >= 0 &&
            mokuroState.currentVolumeIndex < mokuroState.seriesVolumes.length - 1) {
          showNextVolumeOverlay();
        }
      }

      const stageRect = stage.getBoundingClientRect();
      const probeY = stageRect.top + 140;

      // Búsqueda binaria O(log N) para evitar reflows masivos en cientos de páginas durante el scroll
      let low = 0;
      let high = total - 1;
      let activeIdx = 0;

      while (low <= high) {
        const mid = (low + high) >> 1;
        const pageEl = document.getElementById(`mokuro-page-${mid}`);
        if (!pageEl) {
          low = mid + 1;
          continue;
        }
        const rect = pageEl.getBoundingClientRect();
        if (rect.top <= probeY && rect.bottom >= probeY) {
          activeIdx = mid;
          break;
        }
        if (rect.top > probeY) {
          high = mid - 1;
        } else {
          activeIdx = mid;
          low = mid + 1;
        }
      }

      if (activeIdx !== mokuroState.currentPageIdx) {
        mokuroState.currentPageIdx = activeIdx;
        updateCascadeWindow(activeIdx);
        const pageInput = document.getElementById('page-current-input');
        const pageSlider = document.getElementById('reader-page-slider');
        const scrubberInfo = document.getElementById('scrubber-page-info');
        const sliderTooltip = document.getElementById('slider-tooltip');

        if (pageInput) pageInput.value = activeIdx + 1;
        if (pageSlider) pageSlider.value = activeIdx + 1;
        if (scrubberInfo) scrubberInfo.textContent = `${activeIdx + 1} / ${total}`;
        syncScrubberTooltip(activeIdx + 1, total);

        saveReadProgress(activeIdx);
      }
    }

    // Botones de Zoom
    const btnZoomToggle = document.getElementById('btn-zoom-toggle') || document.getElementById('btn-zoom-fit-screen');
    const btnFitScreen = document.getElementById('btn-zoom-fit-screen');
    const btnFitWidth = document.getElementById('btn-zoom-fit-width');
    const btnZoomOriginal = document.getElementById('btn-zoom-original');
    const btnDoublePage = document.getElementById('btn-toggle-double-page');
    const btnCascade = document.getElementById('btn-toggle-cascade');
    const btnFullscreen = document.getElementById('btn-toggle-fullscreen');

    if (btnZoomToggle) btnZoomToggle.addEventListener('click', toggleZoomFit);
    if (btnFitScreen && btnFitScreen !== btnZoomToggle) btnFitScreen.addEventListener('click', zoomFitToScreen);
    if (btnFitWidth && btnFitWidth !== btnZoomToggle) btnFitWidth.addEventListener('click', zoomFitToWidth);
    if (btnZoomOriginal) btnZoomOriginal.addEventListener('click', zoomOriginal);
    if (btnDoublePage) {
      btnDoublePage.addEventListener('click', () => {
        _isSwitchingReadingMode = true;
        mokuroState.isDoublePage = !mokuroState.isDoublePage;
        mokuroState.zoomMode = 'fit-screen';
        mokuroState.isManualZoom = false;
        mokuroState.manualScale = null;
        savePreferences();
        syncUIWithState();
        renderCurrentPages();
        requestAnimationFrame(() => {
          _isSwitchingReadingMode = false;
        });
      });
    }
    if (btnCascade) {
      btnCascade.addEventListener('click', () => {
        toggleCascadeMode();
      });
    }
    if (btnFullscreen) btnFullscreen.addEventListener('click', toggleFullScreen);

    // Menú de opciones (Dropdown con Ajustes y AnkiConnect integrado)
    const btnDropdown = document.getElementById('btn-settings-dropdown');
    const dropdownWrap = document.getElementById('mokuro-settings-dropdown');
    const btnMangaAnki = document.getElementById('btn-mokuro-anki');
    const ankiDropdownWrap = document.getElementById('mokuro-anki-dropdown');

    if (btnDropdown && dropdownWrap) {
      btnDropdown.addEventListener('click', (e) => {
        e.stopPropagation();
        if (ankiDropdownWrap) ankiDropdownWrap.classList.remove('open');
        const opening = !dropdownWrap.classList.contains('open');
        dropdownWrap.classList.toggle('open');
        if (opening) {
          loadMangaAnkiDecks(true);
        }
      });

      // Evitar que clics dentro del menú (como en el select de fuentes o checkboxes) lo cierren
      dropdownWrap.addEventListener('click', (e) => {
        e.stopPropagation();
      });

      // Cerrar solo si se hace clic afuera del menú
      document.addEventListener('click', (e) => {
        if (!dropdownWrap.contains(e.target)) {
          dropdownWrap.classList.remove('open');
        }
      });
    }

    // Compatibilidad si existe botón Anki flotante independiente
    if (btnMangaAnki && ankiDropdownWrap) {
      btnMangaAnki.addEventListener('click', (e) => {
        e.stopPropagation();
        if (dropdownWrap) dropdownWrap.classList.remove('open');
        const opening = !ankiDropdownWrap.classList.contains('open');
        ankiDropdownWrap.classList.toggle('open');
        if (opening) {
          loadMangaAnkiDecks(true);
        }
      });

      ankiDropdownWrap.addEventListener('click', (e) => {
        e.stopPropagation();
      });

      document.addEventListener('click', (e) => {
        if (!ankiDropdownWrap.contains(e.target)) {
          ankiDropdownWrap.classList.remove('open');
        }
      });
    }

    // Configuración de AnkiConnect (accesible desde el menú de opciones o independiente)
    const btnConnect = document.getElementById('btn-manga-connect-anki');
    if (btnConnect) {
      btnConnect.addEventListener('click', () => loadMangaAnkiDecks(false));
    }

    const btnRefresh = document.getElementById('btn-manga-refresh-decks');
    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => loadMangaAnkiDecks(false));
    }

    const btnSave = document.getElementById('btn-manga-save-anki');
    if (btnSave) {
      btnSave.addEventListener('click', () => {
        const selectDeck = document.getElementById('manga-anki-deck-select');
        const inputUrl = document.getElementById('manga-anki-url-input');
        const toggleEnabled = document.getElementById('manga-anki-enabled-toggle');

        const chosenDeck = selectDeck ? selectDeck.value : 'Default';
        const chosenUrl = (inputUrl && inputUrl.value.trim()) ? inputUrl.value.trim() : 'http://127.0.0.1:8765';
        const isEnabled = toggleEnabled ? toggleEnabled.checked : true;

        localStorage.setItem('anki_deck', chosenDeck);
        localStorage.setItem('anki_url', chosenUrl);
        localStorage.setItem('anki_enabled', isEnabled);

        if (typeof ankiConfig !== 'undefined') {
          ankiConfig.deck = chosenDeck;
          ankiConfig.url = chosenUrl;
          ankiConfig.enabled = isEnabled;
        }

        if (ankiDropdownWrap) ankiDropdownWrap.classList.remove('open');
        if (typeof mostrarToast === 'function') {
          mostrarToast(`📇 Mazo de Anki guardado: "${chosenDeck}"`);
        }
      });
    }

    // Prospección silenciosa al cargar para sincronizar el estado
    setTimeout(() => {
      loadMangaAnkiDecks(true);
    }, 1200);

    // Opciones de configuración
    const chkR2l = document.getElementById('chk-r2l');
    const chkCascade = document.getElementById('chk-cascade');
    const chkCover = document.getElementById('chk-has-cover');
    const chkOcr = document.getElementById('chk-enable-ocr');
    const chkBorders = document.getElementById('chk-show-borders');
    const chkAlwaysOcr = document.getElementById('chk-always-ocr');
    const chkEditable = document.getElementById('chk-editable-text');
    const chkEInk = document.getElementById('chk-eink-mode');

    if (chkR2l) {
      chkR2l.addEventListener('change', (e) => {
        mokuroState.isR2L = e.target.checked;
        savePreferences();
        updateContainerClasses();
        syncNavDirectionUI();
        renderCurrentPages();
      });
    }

    if (chkCascade) {
      chkCascade.addEventListener('change', (e) => {
        toggleCascadeMode(e.target.checked);
      });
    }


    if (chkCover) {
      chkCover.addEventListener('change', (e) => {
        mokuroState.hasCover = e.target.checked;
        savePreferences();
        renderCurrentPages();
      });
    }

    if (chkOcr) {
      chkOcr.addEventListener('change', (e) => {
        mokuroState.showOcr = e.target.checked;
        updateContainerClasses();
      });
    }

    if (chkBorders) {
      chkBorders.addEventListener('change', (e) => {
        mokuroState.showBorders = e.target.checked;
        savePreferences();
        updateContainerClasses();
      });
    }

    if (chkAlwaysOcr) {
      chkAlwaysOcr.addEventListener('change', (e) => {
        mokuroState.alwaysVisibleOcr = e.target.checked;
        savePreferences();
        updateContainerClasses();
      });
    }

    if (chkEditable) {
      chkEditable.addEventListener('change', (e) => {
        mokuroState.editableText = e.target.checked;
        savePreferences();
        updateContainerClasses();
        updateEditablePopupBtn();
      });
    }

    if (chkEInk) {
      chkEInk.addEventListener('change', (e) => {
        mokuroState.eInkMode = e.target.checked;
        updateContainerClasses();
      });
    }

    // Popup de Minado Torii
    const btnClosePopup = document.getElementById('btn-close-quick-popup');
    const btnCopyPopup = document.getElementById('btn-copy-quick-text');
    const btnToggleEditablePopup = document.getElementById('btn-toggle-editable-popup');
    const btnMinePopup = document.getElementById('btn-mine-quick-text');

    if (btnClosePopup) btnClosePopup.addEventListener('click', closeToriiMiningPopup);

        // Hacer el popup arrastrable desde el header (solo en desktop)
    {
      const popupEl = document.getElementById('torii-quick-popup');
      const headerEl = popupEl ? popupEl.querySelector('.quick-popup-header') : null;
      if (popupEl && headerEl) {
        let dragging = false, startX = 0, startY = 0, origX = 0, origY = 0;
        
        headerEl.addEventListener('pointerdown', (e) => {
          // En móvil el popup actúa como Bottom Sheet fijo en la parte inferior
          if (window.innerWidth <= 768) return;
          // No arrastrar si el clic fue en el botón de cerrar
          if (e.target.closest('.quick-popup-close')) return;
          dragging = true;
          startX = e.clientX;
          startY = e.clientY;
          origX = popupEl.offsetLeft;
          origY = popupEl.offsetTop;
          headerEl.setPointerCapture(e.pointerId);
          e.preventDefault();
        });

        headerEl.addEventListener('pointermove', (e) => {
          if (!dragging) return;
          const dx = e.clientX - startX;
          const dy = e.clientY - startY;
          popupEl.style.left = `${origX + dx}px`;
          popupEl.style.top = `${origY + dy}px`;
        });

        headerEl.addEventListener('pointerup', () => { dragging = false; });
        headerEl.addEventListener('pointercancel', () => { dragging = false; });
      }
    }

    if (btnCopyPopup) btnCopyPopup.addEventListener('click', copyCurrentMokuroText);
    if (btnToggleEditablePopup) {
      btnToggleEditablePopup.addEventListener('click', () => {
        mokuroState.editableText = !mokuroState.editableText;
        savePreferences();
        updateContainerClasses();
        // Sync with the dropdown checkbox if still present
        const chkEd = document.getElementById('chk-editable-text');
        if (chkEd) chkEd.checked = mokuroState.editableText;
        updateEditablePopupBtn(true);
        if (!mokuroState.editableText) {
          flushSaveMangaPages(true);
        }
      });
    }
    if (btnMinePopup) btnMinePopup.addEventListener('click', mineCurrentMokuroText);

    // Edición interactiva dentro del quick popup de diálogo
    const textContentEl = document.getElementById('quick-popup-text-content');
    if (textContentEl) {
      textContentEl.addEventListener('input', () => {
        if (!mokuroState.editableText) return;
        const val = textContentEl.textContent;
        mokuroState.activeTextBoxText = val.trim();
        if (activePopupContext && activePopupContext.block) {
          const lines = val.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
          activePopupContext.block.lines = lines.length > 0 ? lines : (val.trim() ? [val.trim()] : []);
          activePopupContext.block._modified = true;
          
          if (activePopupContext.boxDiv) {
            const [xmin = 0, ymin = 0, xmax = 100, ymax = 100] = activePopupContext.block.box || [];
            const w = Math.max(1, xmax - xmin);
            const h = Math.max(1, ymax - ymin);
            renderBlockLines(activePopupContext.boxDiv, activePopupContext.block, w, h);
          }
          scheduleSaveMangaPages();
        }
      });

      textContentEl.addEventListener('blur', () => {
        flushSaveMangaPages(true);
      });
    }

    // Botón para descargar archivo .mokuro modificado desde el menú de opciones
    const btnExportMokuro = document.getElementById('btn-export-mokuro');
    if (btnExportMokuro) {
      btnExportMokuro.addEventListener('click', () => {
        exportCurrentMokuroJson();
      });
    }

    // Guardar cambios pendientes al cerrar o recargar la pestaña del navegador
    const flushOnExit = () => {
      flushSaveMangaPages();
      flushPendingReadProgress();
    };
    window.addEventListener('beforeunload', flushOnExit);
    window.addEventListener('pagehide', flushOnExit);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushPendingReadProgress();
      }
    });

    // Cerrar torii-quick-popup al hacer clic o toque fuera de él
    document.addEventListener('pointerdown', (e) => {
      const popup = document.getElementById('torii-quick-popup');
      if (!popup || popup.style.display === 'none') return;
      // Si el clic fue dentro del popup o en una caja de diálogo de Mokuro, no cerrar aquí
      if (popup.contains(e.target) || e.target.closest('.torii-quick-popup') || e.target.closest('.textBox') || e.target.closest('.mokuro-text-box')) {
        return;
      }
      closeToriiMiningPopup();
    });

    // Atajos de Teclado
    document.addEventListener('keydown', (e) => {
      const wrapper = document.getElementById('mokuro-reader-wrapper');
      if (!wrapper || !wrapper.classList.contains('active')) return;

      // F11: Sincronización con el botón de pantalla completa
      if (e.key === 'F11' || e.keyCode === 122) {
        e.preventDefault();
        e.stopPropagation();
        toggleFullScreen();
        return;
      }

      // Si el foco está en un input o editable, no interferir con las demás teclas
      if (e.target.tagName === 'INPUT' || e.target.isContentEditable) return;

      switch (e.key) {
        case 'ArrowDown':
          if (mokuroState.isCascade) {
            e.preventDefault();
            const stage = document.getElementById('mokuro-stage');
            if (stage) stage.scrollBy({ top: 180, behavior: 'smooth' });
          }
          break;
        case 'ArrowUp':
          if (mokuroState.isCascade) {
            e.preventDefault();
            const stage = document.getElementById('mokuro-stage');
            if (stage) stage.scrollBy({ top: -180, behavior: 'smooth' });
          }
          break;
        case 'ArrowLeft':
          e.preventDefault();
          mokuroState.isR2L ? nextPage() : prevPage();
          break;
        case 'ArrowRight':
          e.preventDefault();
          mokuroState.isR2L ? prevPage() : nextPage();
          break;
        case 'PageDown':
        case ' ':
          e.preventDefault();
          nextPage();
          break;
        case 'PageUp':
          e.preventDefault();
          prevPage();
          break;
        case 'Home':
          e.preventDefault();
          firstPage();
          break;
        case 'End':
          e.preventDefault();
          lastPage();
          break;
        case 'Escape':
          closeToriiMiningPopup();
          break;
        case '0':
          zoomFitToScreen();
          break;
        case '1':
          zoomFitToWidth();
          break;
        case '+':
        case '=':
          e.preventDefault();
          if (mokuroState.isCascade) {
            cascadeZoomStep(1.15);
          } else if (pzInstance) {
            const stage = document.getElementById('mokuro-stage');
            const sW = stage ? stage.clientWidth / 2 : 400;
            const sH = stage ? stage.clientHeight / 2 : 300;
            pzInstance.smoothZoom(sW, sH, 1.15);
          }
          break;
        case '-':
        case '_':
          e.preventDefault();
          if (mokuroState.isCascade) {
            cascadeZoomStep(1 / 1.15);
          } else if (pzInstance) {
            const stage = document.getElementById('mokuro-stage');
            const sW = stage ? stage.clientWidth / 2 : 400;
            const sH = stage ? stage.clientHeight / 2 : 300;
            pzInstance.smoothZoom(sW, sH, 1 / 1.15);
          }
          break;
      }
    });

    // Carga de Archivos Locales y Drag & Drop
    const inputFolder = document.getElementById('input-folder-manga');
    const inputFiles = document.getElementById('input-files-manga');
    const dropzone = document.getElementById('manga-dropzone');

    if (inputFolder) {
      inputFolder.addEventListener('change', (e) => handleFolderSelection(e.target.files));
    }
    if (inputFiles) {
      inputFiles.addEventListener('change', (e) => handleFilesSelection(e.target.files));
    }

    if (dropzone) {
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('drag-over');
      });
      dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('drag-over');
      });
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('drag-over');
        if (e.dataTransfer && e.dataTransfer.files) {
          handleFilesSelection(e.dataTransfer.files);
        }
      });
    }

    // Copiar comandos de la guía Mokuro
    const copyBtns = document.querySelectorAll('.terminal-copy-btn');
    copyBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const textToCopy = btn.getAttribute('data-cmd');
        if (textToCopy) {
          navigator.clipboard.writeText(textToCopy).then(() => {
            const originalText = btn.textContent;
            btn.textContent = '¡Copiado!';
            setTimeout(() => btn.textContent = originalText, 1500);
          });
        }
      });
    });
  });

  function getDebugStats() {
    const perfil = getActiveProfile();
    const lazyActivo = isLazyPagesActive();
    const uniqueUrls = new Set();
    if (mokuroState.imageUrls && typeof mokuroState.imageUrls.values === 'function') {
      for (const u of mokuroState.imageUrls.values()) {
        if (u) uniqueUrls.add(u);
      }
    }
    const container = document.getElementById('mokuro-pages-container');
    let paginasPobladas = 0;
    if (container) {
      container.querySelectorAll('.mokuro-page').forEach(p => {
        if (p._isPopulated) paginasPobladas++;
      });
    }
    return {
      perfil,
      lazyActivo,
      urlsActivas: uniqueUrls.size,
      paginasPobladas
    };
  }

  // Exponer API global
  window.MokuroReader = {
    open: openReaderModal,
    close: closeReaderModal,
    cargarDemo: window.cargarMangaDemo,
    nextPage: nextPage,
    prevPage: prevPage,
    goToPage: goToPage,
    exportMokuro: exportCurrentMokuroJson,
    flushSave: flushSaveMangaPages,
    getActiveProfile: getActiveProfile,
    isLazyPagesActive: isLazyPagesActive,
    invalidatePageCache: invalidatePageCache,
    getDebugStats: getDebugStats,
    getState: () => mokuroState
  };

})();
