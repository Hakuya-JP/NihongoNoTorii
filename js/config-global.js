// ==========================================================================
// SECCIÓN 0: SEGURIDAD HTML Y SANITIZACIÓN GLOBAL (window.ToriiSafe)
// ==========================================================================
(function() {
  const MAX_SUB_HTML_LENGTH = 2000;
  const MAX_SUB_NESTING_DEPTH = 5;
  const ALLOWED_SUB_TAGS = new Set(["ruby", "rt", "rp", "rb", "br", "i", "b", "em", "strong", "u"]);
  const DROP_WITH_CONTENT_TAGS = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "template"]);

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str).replace(/[&<>"']/g, function(m) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m];
    });
  }

  function serializeSafeNode(node, depth) {
    if (!node) return "";
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeHtml(node.nodeValue || "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return "";
    }

    const tag = node.tagName.toLowerCase();
    if (DROP_WITH_CONTENT_TAGS.has(tag)) {
      return "";
    }

    if (depth >= MAX_SUB_NESTING_DEPTH) {
      return escapeHtml(node.textContent || "");
    }

    if (tag === "br") {
      return "<br>";
    }

    let childrenHtml = "";
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
      childrenHtml += serializeSafeNode(children[i], depth + 1);
    }

    if (ALLOWED_SUB_TAGS.has(tag)) {
      return `<${tag}>${childrenHtml}</${tag}>`;
    }

    return childrenHtml;
  }

  function sanitizarSubHtml(html) {
    if (html === null || html === undefined) return "";
    let raw = String(html);
    if (!raw) return "";
    if (raw.length > MAX_SUB_HTML_LENGTH) {
      raw = raw.slice(0, MAX_SUB_HTML_LENGTH);
    }

    const doc = new DOMParser().parseFromString(raw, "text/html");
    let out = "";
    const children = doc.body ? doc.body.childNodes : [];
    for (let i = 0; i < children.length; i++) {
      out += serializeSafeNode(children[i], 0);
    }
    return out;
  }

  window.ToriiSafe = {
    escapeHtml,
    sanitizarSubHtml
  };
})();

// ==========================================================================
// SECCIÓN 0: GESTIÓN GLOBAL DE TEMAS Y PERSONALIZACIÓN (ESTILO WINDOWS)
// ==========================================================================
function aplicarTemaGlobal(themeId) {
  if (!themeId || themeId === "custom") {
    themeId = "torii-sunset";
  }
  document.documentElement.setAttribute("data-theme", themeId);
  if (document.body) {
    document.body.setAttribute("data-theme", themeId);
  }
  localStorage.setItem("torii_theme", themeId);
  
  // Sincronizar select de temas si existe en el DOM
  const selectTheme = document.getElementById("select-profile-hud-theme");
  if (selectTheme && selectTheme.value !== themeId) {
    selectTheme.value = themeId;
  }
}
window.aplicarTemaGlobal = aplicarTemaGlobal;

// Aplicación inmediata del tema antes de renderizar para evitar destellos
(function() {
  let temaGuardado = localStorage.getItem("torii_theme");
  if (!temaGuardado) {
    try {
      const perfilGuardado = localStorage.getItem("torii_user_profile");
      if (perfilGuardado) {
        const parsed = JSON.parse(perfilGuardado);
        if (parsed && parsed.hudTheme) temaGuardado = parsed.hudTheme;
      }
    } catch(e) {}
  }
  if (!temaGuardado || temaGuardado === "custom") temaGuardado = "torii-sunset";
  document.documentElement.setAttribute("data-theme", temaGuardado);

  const savedTheme = localStorage.getItem('theme');
  if (savedTheme === 'dark') {
    document.documentElement.classList.add('dark-mode');
  }
})();

// ==========================================================================
// SECCIÓN 0.1: SINCRONIZACIÓN Y CONTROL DE LÁMPARA CHOCHIN Y MODO OSCURO
// ==========================================================================
function syncLanternUI(isDark, animate = false) {
  const assembly = document.getElementById('lantern-assembly');
  const kanji = document.getElementById('lantern-kanji');
  
  if (assembly) {
    if (animate) {
      assembly.classList.remove('lantern-pulled');
      // Uso de requestAnimationFrame para reiniciar la animación sin forzar reflow sincrónico (Layout Thrashing)
      requestAnimationFrame(() => {
        assembly.classList.add('lantern-pulled');
      });
    }

    if (isDark) {
      assembly.classList.remove('is-lit');
      assembly.classList.add('is-unlit');
    } else {
      assembly.classList.remove('is-unlit');
      assembly.classList.add('is-lit');
    }
  }

  if (kanji) {
    // 明 (Luz / Modo Claro) vs 暗 (Oscuridad / Modo Oscuro)
    kanji.textContent = isDark ? '暗' : '明';
  }

  // Fallback seguro solo si NO tiene el ensamblaje de la lámpara
  const btnDark = document.getElementById('dark-mode-toggle');
  if (btnDark && !assembly && !btnDark.querySelector('.lantern-assembly')) {
    btnDark.innerText = isDark ? "☀️" : "🌙";
  }
}
window.syncLanternUI = syncLanternUI;

function toggleDarkMode(animate = true) {
  const body = document.body;
  const html = document.documentElement;
  
  body.classList.toggle('dark-mode');
  html.classList.toggle('dark-mode');
  
  const isDark = body.classList.contains('dark-mode');
  localStorage.setItem('theme', isDark ? 'dark' : 'light');

  // Actualizar Lámpara Chochin
  syncLanternUI(isDark, animate);

  // Sincronizar modal de temas ÚNICAMENTE si está abierto y visible
  const modalTemas = document.getElementById("themes-modal");
  const modalAbierto = modalTemas && modalTemas.classList.contains("active");
  if (modalAbierto) {
    if (typeof actualizarBarraModoTemaModal === "function") {
      actualizarBarraModoTemaModal();
    }
    if (typeof renderThemesCatalogGrid === "function") {
      renderThemesCatalogGrid();
    }
  }
}
window.toggleDarkMode = toggleDarkMode;
window.toggleLantern = toggleDarkMode;

// ==========================================================================
// SECCIÓN 1: CONFIGURACIÓN GLOBAL Y PERSISTENCIA (ANKI)
// ==========================================================================
let ankiConfig = {
  enabled: localStorage.getItem("anki_enabled") !== "false",
  deck: localStorage.getItem("anki_deck") || "Default",
  model: (localStorage.getItem("anki_model") === "ToriiDeckImage" || localStorage.getItem("anki_model") === "ToriiDeck" || localStorage.getItem("anki_model") === "ToriiTV") ? "ToriiDeckImage" : "ToriiDeckVideo",
  url: localStorage.getItem("anki_url") || "http://127.0.0.1:8765"
};


// ==========================================================================
// SECCIÓN 2: INICIALIZACIÓN PRINCIPAL (DOM CONTENT LOADED)
// ==========================================================================
document.addEventListener("DOMContentLoaded", () => {

  // --- 2.0 APLICAR TEMA GLOBAL ---
  const temaActual = document.documentElement.getAttribute("data-theme") || localStorage.getItem("torii_theme") || "torii-sunset";
  aplicarTemaGlobal(temaActual);

  // --- 2.1 CARRUSEL INFINITO ---
  const track = document.querySelector('.slider-track');
  if (track) {
    const clones = track.innerHTML;
    track.innerHTML += clones;
  }

  // --- 2.2 MODO OSCURO (INICIALIZACIÓN) ---
  const savedTheme = localStorage.getItem('theme');
  const body = document.body;
  const html = document.documentElement;
  const isDark = savedTheme === 'dark';
  
  if (isDark) {
    body.classList.add('dark-mode');
    html.classList.add('dark-mode');
  }

  // Sincronizar Chochin (Lámpara Japonesa)
  syncLanternUI(isDark, false);

  // Enlazar menú hamburguesa y botón de modo oscuro sin atributos inline
  document.querySelectorAll('.hamburger').forEach(btn => {
    btn.setAttribute('aria-controls', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', toggleMenu);
  });
  initHeaderHeightObserver();
  initMobileMenuBehavior();
  const darkToggleBtn = document.getElementById('dark-mode-toggle');
  if (darkToggleBtn) {
    darkToggleBtn.addEventListener('click', () => toggleDarkMode());
  }

  // --- 2.3 HIGHLIGHT MENÚ NAVEGACIÓN ---
  const normalizarRuta = (p) => (p || "").split("/").pop().replace(/\.html$/, "").toLowerCase();
  const paginaActual = normalizarRuta(window.location.pathname);
  const enlacesMenu = document.querySelectorAll(".top-nav a");

  enlacesMenu.forEach(enlace => {
    const rutaEnlace = normalizarRuta(enlace.getAttribute("href"));
    if (paginaActual && rutaEnlace && paginaActual === rutaEnlace) {
      enlace.classList.add("active");
    } else if ((paginaActual === "" || paginaActual === "index") && (rutaEnlace === "" || rutaEnlace === "index")) {
      enlace.classList.add("active");
    }
  });

  // --- 2.4 INICIALIZACIÓN DE MÓDULOS ---
  initPageTransitions();   // Transición suave entre páginas
  if (typeof initVideoPlayerModule === "function") initVideoPlayerModule(); // Módulo ToriiTV
  if (typeof initSubtitleEditorModule === "function") initSubtitleEditorModule(); // Módulo Estudio de Subtítulos
  if (typeof initAnkiConfigModule === "function") initAnkiConfigModule();  // Módulo Anki
  if (typeof initUserProfileModule === "function") initUserProfileModule(); // Módulo Perfil
  if (typeof initMinedCardsModule === "function") initMinedCardsModule();  // Módulo Tarjetas Minadas
  if (typeof initRpgSystemModule === "function") initRpgSystemModule();   // Módulo Sistema RPG (Gamificación)
});

function initPageTransitions() {
  let overlay = document.getElementById("page-transition-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "page-transition-overlay";
    document.body.appendChild(overlay);
  }

  setTimeout(() => {
    overlay.classList.remove("active");
  }, 50);

  document.addEventListener("click", (e) => {
    const link = e.target.closest("a");
    if (!link) return;

    const href = link.getAttribute("href");
    if (
      !href ||
      href.startsWith("#") ||
      href.startsWith("javascript:") ||
      href.startsWith("blob:") ||
      href.startsWith("data:") ||
      link.hasAttribute("download") ||
      link.target === "_blank"
    ) return;

    if (link.origin === window.location.origin) {
      e.preventDefault();
      if (typeof guardarEstadoPlaybackBGM === "function") {
        guardarEstadoPlaybackBGM();
      }
      overlay.classList.add("active");
      setTimeout(() => {
        window.location.href = href;
      }, 100);
    }
  });

  window.addEventListener("pageshow", () => {
    if (overlay) overlay.classList.remove("active");
  });
}

// ==========================================================================
// NAVEGACIÓN GLOBAL Y UTILIDADES DE INTERFAZ
// ==========================================================================
function toggleV(id, botonPresionado = null) {
  const el = document.getElementById(id);
  if (el) {
    const boton = botonPresionado || (typeof event !== "undefined" ? event.currentTarget : null); 
    if (el.style.display === "block") {
      el.style.display = "none";
      if (boton && boton.tagName === "BUTTON") boton.innerText = "Ver respuesta";
    } else {
      el.style.display = "block";
      if (boton && boton.tagName === "BUTTON") boton.innerText = "Ocultar respuesta";
      if (typeof concederXP === "function") {
        concederXP(2, "👁️ Practicar respuesta", boton);
        if (typeof actualizarProgresoMision === "function") {
          actualizarProgresoMision("practica", 1);
        }
      }
    }
  }
}
window.toggleV = toggleV;

function syncHamburgerAria(isOpen) {
  document.querySelectorAll(".hamburger").forEach(btn => {
    btn.setAttribute("aria-controls", "menu");
    btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });
}

function closeMenu() {
  const menu = document.getElementById("menu");
  if (menu) {
    menu.classList.remove("menu-open");
    menu.classList.remove("active");
  }
  syncHamburgerAria(false);
}

function toggleMenu() {
  const menu = document.getElementById("menu");
  if (menu) {
    const isOpen = menu.classList.toggle("menu-open");
    menu.classList.toggle("active", isOpen);
    syncHamburgerAria(isOpen);
  }
}
window.toggleMenu = toggleMenu;

function initHeaderHeightObserver() {
  const header = document.querySelector(".main-header");
  if (!header) return;

  const root = document.documentElement;
  let lastUpdate = 0;
  let timerId = null;

  const updateHeaderHeight = () => {
    const height = Math.round(header.getBoundingClientRect().height);
    if (height > 0) {
      root.style.setProperty("--header-h", `${height}px`);
    }
  };

  const throttledUpdate = () => {
    const now = Date.now();
    const remaining = 100 - (now - lastUpdate);
    if (remaining <= 0) {
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      lastUpdate = now;
      updateHeaderHeight();
    } else if (!timerId) {
      timerId = setTimeout(() => {
        timerId = null;
        lastUpdate = Date.now();
        updateHeaderHeight();
      }, remaining);
    }
  };

  updateHeaderHeight();

  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(throttledUpdate);
    ro.observe(header);
  }
  window.addEventListener("resize", throttledUpdate, { passive: true });
  window.addEventListener("orientationchange", throttledUpdate, { passive: true });
}

function initMobileMenuBehavior() {
  const menu = document.getElementById("menu");
  if (menu) {
    menu.addEventListener("click", (e) => {
      if (e.target.closest("a")) {
        closeMenu();
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu();
    }
  });

  if (typeof window.matchMedia === "function") {
    const mobileNavQuery = window.matchMedia("(max-width: 900px), (pointer: coarse) and (max-height: 500px)");
    const handleModeChange = (e) => {
      if (!e.matches) {
        closeMenu();
      }
    };
    if (typeof mobileNavQuery.addEventListener === "function") {
      mobileNavQuery.addEventListener("change", handleModeChange);
    } else if (typeof mobileNavQuery.addListener === "function") {
      mobileNavQuery.addListener(handleModeChange);
    }
  }

  window.addEventListener("orientationchange", closeMenu, { passive: true });
}

// Mapeo retrocompatible de rutas antiguas (.png/.jpg) guardadas en localStorage/perfil hacia .webp
const LEGACY_IMAGE_WEBP_MAP = {
  "image/Paisaje1.jpg": "image/Paisaje1.webp",
  "image/anki-icon.png": "image/anki-icon.webp",
  "image/logonnt.png": "image/logonnt.webp",
  "image/n2.png": "image/n2.webp",
  "image/nnthiragana.png": "image/nnthiragana.webp",
  "image/nnthiragana2.png": "image/nnthiragana2.webp",
  "image/olafondo.png": "image/olafondo.webp",
  "image/olafondo2.png": "image/olafondo2.webp",
  "image/plantillafondo.png": "image/plantillafondo.webp",
  "image/plantillafondo3.png": "image/plantillafondo3.webp",
  "image/JLPT/JLPTinicio.png": "image/JLPT/JLPTinicio.webp",
  "image/JLPT/N5/27-n5.jpg": "image/JLPT/N5/27-n5.webp",
  "image/JLPT/N5/28-n5.png": "image/JLPT/N5/28-n5.webp",
  "image/JLPT/N5/EjemploN5GM2.png": "image/JLPT/N5/EjemploN5GM2.webp",
  "image/JLPT/N5/EjemploN5GM3.png": "image/JLPT/N5/EjemploN5GM3.webp",
  "image/JLPT/N5/Mondai4re.png": "image/JLPT/N5/Mondai4re.webp"
};

function normalizeLegacyImagePath(value) {
  if (!value || typeof value !== "string") return value;
  const trimmed = value.trim();
  const clean = trimmed.replace(/^\/+/, "");
  return LEGACY_IMAGE_WEBP_MAP[clean] || trimmed;
}
window.ToriiNormalizeLegacyImagePath = normalizeLegacyImagePath;

// Cerrar menú móvil al hacer clic fuera
document.addEventListener('click', function(e) {
  const menu = document.getElementById('menu');
  const botonHamburguesa = document.querySelector('.hamburger');
  if (menu && menu.classList.contains('menu-open')) {
    if (!menu.contains(e.target) && (!botonHamburguesa || !botonHamburguesa.contains(e.target))) {
      closeMenu();
    }
  }
});

window.addEventListener('popstate', function() {
  const menu = document.getElementById('menu');
  if (menu && menu.classList.contains('menu-open')) {
    closeMenu();
  }
});

// ==========================================================================
// SECCIÓN: MODAL GLOBAL DE TÉRMINOS Y CONDICIONES / DESCARGO DE RESPONSABILIDAD
// ==========================================================================
function openTermsModal() {
  let modal = document.getElementById('modal-terms-disclaimer');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'modal-terms-disclaimer';
    modal.className = 'torii-terms-modal-overlay';
    modal.innerHTML = `
      <div class="torii-terms-modal-card" role="dialog" aria-modal="true" aria-labelledby="terms-modal-title">
        <div class="torii-terms-modal-header">
          <h3 id="terms-modal-title" style="margin:0; font-size:1.05rem; display:flex; align-items:center; gap:8px;">
            <span>⚖️</span> Términos y Condiciones de Uso
          </h3>
          <button type="button" class="torii-terms-modal-close" aria-label="Cerrar">&#x2715;</button>
        </div>
        <div class="torii-terms-modal-body">
          <p style="margin:0 0 10px; font-weight:700; color:var(--accent, #38bdf8); font-size:0.8rem; text-transform:uppercase; letter-spacing:0.5px;">
            Descargo de Responsabilidad (Disclaimer)
          </p>
          <p style="margin:0; font-size:0.9rem; line-height:1.65; opacity:0.92;">
            Nihongo no Torii es una herramienta educativa y visor de lectura y video local para el estudio del idioma japonés. Esta aplicación no aloja, distribuye ni comercializa contenido protegido por derechos de autor en sus servidores. Todo el procesamiento y almacenamiento se realiza exclusivamente de forma local en el navegador del usuario para fines de estudio privado.
          </p>
        </div>
        <div class="torii-terms-modal-footer" style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px;">
          <div style="display:flex; gap:12px; font-size:0.82rem;">
            <a href="legal.html#terminos" class="torii-footer-link">Términos</a>
            <a href="legal.html#privacidad" class="torii-footer-link">Privacidad</a>
            <a href="legal.html#creditos" class="torii-footer-link">Créditos</a>
          </div>
          <button type="button" class="torii-terms-modal-btn">Entendido</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeBtn = modal.querySelector('.torii-terms-modal-close');
    const confirmBtn = modal.querySelector('.torii-terms-modal-btn');
    const closeModal = () => modal.classList.remove('active');

    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (confirmBtn) confirmBtn.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal.classList.contains('active')) closeModal();
    });
  }
  modal.classList.add('active');
}
window.openTermsModal = openTermsModal;

// Delegación global para botones de modal de términos (#btn-open-terms-modal o .torii-footer-btn sin href a legal.html)
document.addEventListener('click', function(e) {
  const target = e.target.closest('.torii-footer-btn, .torii-footer-link, #btn-open-terms-modal');
  if (target) {
    if (target.tagName === 'A') {
      const href = target.getAttribute('href') || '';
      if (href.includes('legal.html')) {
        return;
      }
    }
    e.preventDefault();
    openTermsModal();
  }
});
