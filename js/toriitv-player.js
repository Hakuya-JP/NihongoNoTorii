// ==========================================================================
// SECCIÓN 4: MÓDULO TORIITV (REPRODUCTOR DE VIDEO Y SUBTÍTULOS)
// ==========================================================================
function initVideoPlayerModule() {
  const video = document.getElementById("main-video");
  const videoWrapper = document.getElementById("video-wrapper");
  const inputVideo = document.getElementById("input-video");
  const inputSub = document.getElementById("input-sub");
  const overlaySub = document.getElementById("overlay-subtitles");
  const subListContainer = document.getElementById("subtitles-list");
  const subCount = document.getElementById("sub-count");
  const colorPicker = document.getElementById("sub-color-picker");
  const btnToggleBg = document.getElementById("btn-toggle-bg");
  const fontSelect = document.getElementById("sub-font-family");
  const bgColorPicker = document.getElementById("sub-bg-color-picker");
  const btnFullscreen = document.getElementById("btn-fullscreen");
  
  const btnSubMinus = document.getElementById("btn-sub-minus");
  const btnSubPlus = document.getElementById("btn-sub-plus");
  const btnTextMinus = document.getElementById("btn-text-minus");
  const btnTextPlus = document.getElementById("btn-text-plus");

  if (!video) return;

  // ------------------------------------------------------------------
  // INICIALIZACIÓN DE PLYR.JS (REPRODUCTOR PERSONALIZADO)
  // ------------------------------------------------------------------
  let toriiPlayer = null;
  if (typeof Plyr !== "undefined") {
    try {
      toriiPlayer = new Plyr(video, {
        iconUrl: (window.TORII_BASE_PATH || "") + "css/vendor/plyr.svg",
        blankVideo: (window.TORII_BASE_PATH || "") + "js/vendor/blank.mp4",
        controls: [
          'play-large',
          'play',
          'progress',
          'current-time',
          'duration',
          'mute',
          'volume',
          'fullscreen'
        ],
        i18n: {
          restart: 'Reiniciar',
          rewind: 'Retroceder {seektime}s',
          play: 'Reproducir',
          pause: 'Pausar',
          fastForward: 'Adelantar {seektime}s',
          seek: 'Buscar',
          seekLabel: '{currentTime} de {duration}',
          played: 'Reproducido',
          buffered: 'Cargado',
          currentTime: 'Tiempo actual',
          duration: 'Duración',
          volume: 'Volumen',
          mute: 'Silenciar',
          unmute: 'Activar sonido',
          enterFullscreen: 'Pantalla completa',
          exitFullscreen: 'Salir de pantalla completa'
        },
        fullscreen: {
          enabled: true,
          fallback: true,
          iosNative: false,
          container: '#video-wrapper'
        },
        keyboard: {
          focused: false, // Desactivado para que ToriiTV conserve el control de las flechas entre diálogos
          global: false
        },
        tooltips: {
          controls: true,
          seek: true
        }
      });
      window.toriiPlayer = toriiPlayer;
    } catch (err) {
      console.warn("Plyr no pudo inicializarse:", err);
    }
  }

  // Función universal para saltar a un segundo específico en el video
  function seekToTime(seconds) {
    if (typeof seconds !== "number" || isNaN(seconds)) return;
    const targetSec = Math.max(0, seconds);
    try {
      video.currentTime = targetSec;
    } catch (e) {}
    if (toriiPlayer && typeof toriiPlayer.currentTime !== "undefined") {
      try {
        toriiPlayer.currentTime = targetSec;
      } catch (e) {}
    }
  }

  // Asegurar que el contenedor de subtítulos y panel de ajustes se acoplen dentro de la capa visual de Plyr
  function acoplarSubtitulosEnPlyr() {
    if (!videoWrapper) return;
    const plyrContainer = videoWrapper.querySelector('.plyr') || videoWrapper.querySelector('.plyr__video-wrapper');
    if (plyrContainer) {
      if (overlaySub && overlaySub.parentElement !== plyrContainer) {
        plyrContainer.appendChild(overlaySub);
      }
      const configPanel = document.getElementById('video-config-panel');
      if (configPanel && configPanel.parentElement !== plyrContainer) {
        plyrContainer.appendChild(configPanel);
      }
    }
  }

  // Inyectar botón de ajustes de subtítulos en la barra de controles de Plyr
  function inyectarBotonAjustesPlyr() {
    if (!videoWrapper) return;
    const controls = videoWrapper.querySelector('.plyr__controls');
    if (!controls) return;
    if (controls.querySelector('#btn-toggle-config')) return;

    const btnConfig = document.createElement('button');
    btnConfig.type = 'button';
    btnConfig.id = 'btn-toggle-config';
    btnConfig.className = 'plyr__control plyr__control--custom-config';
    btnConfig.setAttribute('aria-label', 'Ajustes de subtítulos');
    btnConfig.setAttribute('data-plyr', 'custom-config');
    btnConfig.title = 'Ajustes de subtítulos';
    btnConfig.innerHTML = `
      <span class="torii-plyr-icon">⚙️</span>
      <span class="plyr__tooltip">Ajustes</span>
    `;

    const fsBtn = controls.querySelector('[data-plyr="fullscreen"]');
    if (fsBtn) {
      controls.insertBefore(btnConfig, fsBtn);
    } else {
      controls.appendChild(btnConfig);
    }

    const configPanel = document.getElementById('video-config-panel');
    btnConfig.addEventListener('click', (e) => {
      e.stopPropagation();
      if (configPanel) configPanel.classList.toggle('oculto');
    });
  }

  if (toriiPlayer) {
    toriiPlayer.on('ready', () => {
      inyectarBotonAjustesPlyr();
      acoplarSubtitulosEnPlyr();
    });
    toriiPlayer.on('enterfullscreen', () => {
      inyectarBotonAjustesPlyr();
      acoplarSubtitulosEnPlyr();
    });
    toriiPlayer.on('exitfullscreen', () => {
      inyectarBotonAjustesPlyr();
      acoplarSubtitulosEnPlyr();
    });
    setTimeout(() => {
      inyectarBotonAjustesPlyr();
      acoplarSubtitulosEnPlyr();
    }, 150);
    setTimeout(() => {
      inyectarBotonAjustesPlyr();
      acoplarSubtitulosEnPlyr();
    }, 500);
  }

  let subtitulos = [];
  let timeOffset = 0;
  let fontSizeScale = parseFloat(localStorage.getItem("toriitv_sub_scale")) || 1.0;

  // ------------------------------------------------------------------
  // FURIGANA: ANÁLISIS MORFOLÓGICO KUROMOJI CON CACHÉ PERSISTENTE (INDEXEDDB)
  // ------------------------------------------------------------------
  let kuromojiTokenizer = null;
  let isDownloadingFurigana = false;

  const DB_NAME = "ToriiKuromojiCache";
  const DB_VERSION = 1;
  const STORE_NAME = "dict_files";

  const KUROMOJI_DICT_FILES = [
    "base.dat.gz", "check.dat.gz", "tid.dat.gz", "tid_pos.dat.gz",
    "tid_map.dat.gz", "cc.dat.gz", "unk.dat.gz", "unk_pos.dat.gz",
    "unk_map.dat.gz", "unk_char.dat.gz", "unk_compat.dat.gz", "unk_invoke.dat.gz"
  ];

  function abrirDBCache() {
    return new Promise((resolve) => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch (err) {
        resolve(null);
      }
    });
  }

  function guardarEnCache(nombreArchivo, buffer) {
    return new Promise((resolve) => {
      abrirDBCache().then(db => {
        if (!db) { resolve(false); return; }
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          store.put(buffer, nombreArchivo);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (err) {
          resolve(false);
        }
      });
    });
  }

  function obtenerDeCache(nombreArchivo) {
    return new Promise((resolve) => {
      abrirDBCache().then(db => {
        if (!db) { resolve(null); return; }
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const req = store.get(nombreArchivo);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch (err) {
          resolve(null);
        }
      });
    });
  }

  function verificarSiDiccionarioEstaCacheado() {
    return new Promise((resolve) => {
      abrirDBCache().then(db => {
        if (!db) { resolve(false); return; }
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const req = store.count();
          req.onsuccess = () => {
            // Se considera cacheado si contiene los 10+ archivos de Kuromoji
            resolve(req.result >= 10);
          };
          req.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    });
  }

  // Interceptar XMLHttpRequest a nivel global para servir .dat.gz desde IndexedDB
  let xhrInterceptorConfigurado = false;
  function configurarXHRInterceptorKuromoji() {
    if (xhrInterceptorConfigurado) return;
    xhrInterceptorConfigurado = true;

    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function(method, url, ...rest) {
      this._toriiUrl = url ? url.toString() : "";
      this._toriiMethod = method;
      return originalOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.send = function(...args) {
      const url = this._toriiUrl || "";

      if (url.includes(".dat.gz")) {
        const filename = url.split("/").pop().split("?")[0];

        obtenerDeCache(filename).then(cachedBuffer => {
          if (cachedBuffer) {
            // Emular respuesta HTTP 200 con el ArrayBuffer desde IndexedDB
            setTimeout(() => {
              Object.defineProperty(this, "readyState", { writable: true, value: 4 });
              Object.defineProperty(this, "status", { writable: true, value: 200 });
              Object.defineProperty(this, "statusText", { writable: true, value: "OK (IndexedDB Cache)" });
              Object.defineProperty(this, "response", { writable: true, value: cachedBuffer });
              Object.defineProperty(this, "responseText", { writable: true, value: "" });

              if (typeof this.onreadystatechange === "function") {
                this.onreadystatechange(new Event("readystatechange"));
              }
              if (typeof this.onload === "function") {
                this.onload(new ProgressEvent("load"));
              }
            }, 5);
          } else {
            // Descarga normal de red y guardado automático al terminar
            const self = this;
            const originalOnLoad = this.onload;

            this.onload = function(evt) {
              if (self.status === 200 && self.response instanceof ArrayBuffer) {
                guardarEnCache(filename, self.response.slice(0));
              }
              if (typeof originalOnLoad === "function") {
                originalOnLoad.call(self, evt);
              }
            };

            originalSend.apply(this, args);
          }
        });
        return;
      }

      return originalSend.apply(this, args);
    };
  }

  // Activar interceptor inmediatamente
  configurarXHRInterceptorKuromoji();

  function abrirModalFurigana() {
    const modal = document.getElementById("furigana-confirm-modal");
    if (modal) modal.classList.add("active");
  }

  function cerrarModalFurigana() {
    const modal = document.getElementById("furigana-confirm-modal");
    if (modal) modal.classList.remove("active");
  }

  function actualizarProgresoFurigana(pct, statusText, detailText) {
    const widget = document.getElementById("furigana-download-widget");
    const bar = document.getElementById("furigana-progress-bar");
    const percentSpan = document.getElementById("furigana-dl-percent");
    const statusSpan = document.getElementById("furigana-dl-status");
    const detailSpan = document.getElementById("furigana-dl-detail");
    const spinner = document.getElementById("furigana-spinner-icon");

    if (widget) widget.classList.add("visible");
    if (bar) bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    if (percentSpan) percentSpan.textContent = `${Math.round(pct)}%`;
    if (statusSpan && statusText) statusSpan.textContent = statusText;
    if (detailSpan && detailText) detailSpan.textContent = detailText;
    if (spinner && pct >= 100) spinner.textContent = "✅";
    else if (spinner) spinner.textContent = "⏳";
  }

  function ocultarProgresoFurigana(delay = 2500) {
    setTimeout(() => {
      const widget = document.getElementById("furigana-download-widget");
      if (widget) widget.classList.remove("visible");
    }, delay);
  }

  async function iniciarDescargaFurigana(desdeCache = false, silencioso = false) {
    if (isDownloadingFurigana || kuromojiTokenizer) return;
    isDownloadingFurigana = true;
    if (!silencioso) {
      cerrarModalFurigana();
      actualizarProgresoFurigana(
        15,
        desdeCache ? "⚡ Recuperando diccionario..." : "📥 Descargando diccionario...",
        desdeCache ? "Cargando desde almacenamiento local (IndexedDB)..." : "Descargando y guardando de forma permanente..."
      );
    }

    // 1. Asegurar script Kuromoji disponible
    if (typeof kuromoji === "undefined") {
      try {
        await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = (window.TORII_BASE_PATH || "") + "js/vendor/kuromoji.js";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("No se pudo cargar el script de Kuromoji"));
          document.head.appendChild(script);
        });
      } catch (err) {
        console.error("Error al cargar Kuromoji script:", err);
        if (!silencioso) {
          actualizarProgresoFurigana(100, "⚠️ Error de red", "No se pudo cargar el script base.");
          ocultarProgresoFurigana(3500);
          if (typeof mostrarToast === "function") mostrarToast("⚠️ Error al cargar librería Kuromoji");
        }
        isDownloadingFurigana = false;
        return;
      }
    }

    const basePath = window.TORII_BASE_PATH || "";
    const dictPath = `${basePath}dict/`;

    // 2. Si es la primera vez, pre-descargar y persistir los 12 archivos en IndexedDB directamente
    if (!desdeCache) {
      let completados = 0;
      const totalArchivos = KUROMOJI_DICT_FILES.length;

      for (const archivo of KUROMOJI_DICT_FILES) {
        try {
          const yaGuardado = await obtenerDeCache(archivo);
          if (!yaGuardado) {
            const res = await fetch(`${dictPath}${archivo}`);
            if (res.ok) {
              const buffer = await res.arrayBuffer();
              await guardarEnCache(archivo, buffer);
            }
          }
        } catch (errDl) {
          console.warn(`Aviso: Error al pre-descargar ${archivo}:`, errDl);
        }
        completados++;
        const pct = Math.round((completados / totalArchivos) * 70) + 15;
        if (!silencioso) {
          actualizarProgresoFurigana(
            pct,
            "Descargando y guardando...",
            `Guardando ${archivo} en memoria persistente (${completados}/${totalArchivos})...`
          );
        }
      }
    }

    if (!silencioso) {
      actualizarProgresoFurigana(88, "Indexando árbol morfológico...", "Construyendo tablas de análisis...");
    }

    // 3. Inicializar Kuromoji (los archivos se servirán 100% desde IndexedDB a través del interceptor)
    try {
      kuromoji
        .builder({ dicPath: dictPath })
        .build((err, tokenizer) => {
          isDownloadingFurigana = false;

          if (err || !tokenizer) {
            console.error("Error al construir Kuromoji:", err);
            if (!silencioso) {
              actualizarProgresoFurigana(100, "⚠️ Error al inicializar", (err && err.message) || "Fallo en diccionarios");
              ocultarProgresoFurigana(4000);
              if (typeof mostrarToast === "function") mostrarToast("⚠️ Error al inicializar diccionario");
            }
            return;
          }

          kuromojiTokenizer = tokenizer;
          window.toriiKuromojiTokenizer = tokenizer;
          if (!silencioso) {
            actualizarProgresoFurigana(
              100,
              "✅ ¡Kuromoji listo!",
              desdeCache ? "Cargado instantáneamente desde almacenamiento persistente." : "Guardado en tu navegador para futuras sesiones."
            );
            ocultarProgresoFurigana(2000);
          }

          // Enriquecer subtítulos actuales si ya hay subtítulos cargados
          if (subtitulos && subtitulos.length > 0) {
            subtitulos.forEach(s => {
              s.textoFurigana = agregarFurigana(s.texto);
            });
            window.subtitlesData = subtitulos;
            renderSidebarSubtitles();

            if (overlaySub && video) {
              const currentTime = video.currentTime;
              const subActual = subtitulos.find(s => currentTime >= (s.inicio + timeOffset) && currentTime <= (s.fin + timeOffset));
              if (subActual) {
                const rawSubHtml = subActual.textoFurigana || subActual.texto;
                overlaySub.innerHTML = window.ToriiSafe ? window.ToriiSafe.sanitizarSubHtml(rawSubHtml) : "";
              }
            }
          }

          if (!silencioso) {
            // Activar visualmente el Furigana si fue por clic manual
            document.body.classList.remove("sin-furigana");
            const btnFuri = document.getElementById("btn-toggle-furigana");
            if (btnFuri) btnFuri.classList.add("active-tool");
            if (typeof mostrarToast === "function") {
              mostrarToast(desdeCache ? "⚡ Furigana cargado desde memoria local" : "🌸 ¡Furigana descargado y guardado permanentemente!");
            }
          }
        });
    } catch (e) {
      isDownloadingFurigana = false;
      console.error("Excepción al inicializar Kuromoji:", e);
      if (!silencioso) {
        actualizarProgresoFurigana(100, "⚠️ Error de inicialización", e.message || "Error desconocido");
        ocultarProgresoFurigana(3500);
      }
    }
  }

  // Listeners de modal de furigana
  const btnCloseFuriModal = document.getElementById("btn-close-furigana-modal");
  const btnCancelFuriDl = document.getElementById("btn-cancel-furigana-dl");
  const btnConfirmFuriDl = document.getElementById("btn-confirm-furigana-dl");
  const modalFurigana = document.getElementById("furigana-confirm-modal");

  if (btnCloseFuriModal) btnCloseFuriModal.addEventListener("click", cerrarModalFurigana);
  if (btnCancelFuriDl) btnCancelFuriDl.addEventListener("click", cerrarModalFurigana);
  if (btnConfirmFuriDl) btnConfirmFuriDl.addEventListener("click", iniciarDescargaFurigana);
  if (modalFurigana) {
    modalFurigana.addEventListener("click", (e) => {
      if (e.target === modalFurigana) cerrarModalFurigana();
    });
  }

  /** Convierte katakana a hiragana (Kuromoji devuelve lecturas en katakana) */
  function katakanaToHiragana(str) {
    if (!str) return "";
    return str.replace(/[\u30A1-\u30F6]/g, ch =>
      String.fromCharCode(ch.charCodeAt(0) - 0x60)
    );
  }

  /** Devuelve true si el carácter es un kanji CJK */
  function esKanji(ch) {
    if (!ch) return false;
    const c = ch.charCodeAt(0);
    return (c >= 0x4E00 && c <= 0x9FAF) || (c >= 0x3400 && c <= 0x4DBF);
  }

  function escapeSubText(str) {
    return window.ToriiSafe ? window.ToriiSafe.escapeHtml(str) : "";
  }

  function sanitizeSub(html) {
    return window.ToriiSafe ? window.ToriiSafe.sanitizarSubHtml(html) : "";
  }

  /**
   * Dado un token de Kuromoji, devuelve HTML con <ruby> SOLO sobre la parte kanji.
   * Para tokens mixtos (kanji + okurigana, ej: 住んで → すんで) recorta el sufijo
   * kana compartido entre surface_form y reading, y solo wrappea la parte kanji.
   */
  function tokenToRuby(surface, reading) {
    if (!reading || reading === "*") return escapeSubText(surface);

    const hReading = katakanaToHiragana(reading);
    const chars = [...surface];

    // Sin kanji → texto plano
    if (!chars.some(esKanji)) return escapeSubText(surface);

    // Todo kanji → wrap completo
    if (chars.every(esKanji)) {
      return `<ruby>${escapeSubText(surface)}<rt>${escapeSubText(hReading)}</rt></ruby>`;
    }

    // Mixto: recortar okurigana sufijo coincidente
    const readingChars = [...hReading];
    let sufijo = 0;
    while (
      sufijo < chars.length &&
      sufijo < readingChars.length &&
      !esKanji(chars[chars.length - 1 - sufijo]) &&
      chars[chars.length - 1 - sufijo] === readingChars[readingChars.length - 1 - sufijo]
    ) {
      sufijo++;
    }

    const parteKanji  = chars.slice(0, chars.length - sufijo).join("");
    const parteOkuri  = chars.slice(chars.length - sufijo).join("");
    const lecturaKanji = readingChars.slice(0, readingChars.length - sufijo).join("");

    if (!parteKanji || ![...parteKanji].some(esKanji)) return escapeSubText(surface);

    return `<ruby>${escapeSubText(parteKanji)}<rt>${escapeSubText(lecturaKanji)}</rt></ruby>${escapeSubText(parteOkuri)}`;
  }

  /**
   * Procesa el texto de un subtítulo y devuelve HTML seguro con <ruby> sobre cada kanji.
   * Sanitiza primero con DOMParser y solo tokeniza nodos de texto fuera de <ruby>/<rt>/<rp>.
   */
  function agregarFurigana(texto) {
    const safeHtml = sanitizeSub(texto);
    if (!kuromojiTokenizer || !safeHtml) return safeHtml;

    const doc = new DOMParser().parseFromString(safeHtml, "text/html");

    function processNode(node, inRuby) {
      if (!node) return "";
      if (node.nodeType === Node.TEXT_NODE) {
        const val = node.nodeValue || "";
        if (inRuby || !val.trim()) {
          return escapeSubText(val);
        }
        const tokens = kuromojiTokenizer.tokenize(val);
        return tokens.map(t => tokenToRuby(t.surface_form, t.reading)).join("");
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return "";

      const tag = node.tagName.toLowerCase();
      if (tag === "br") return "<br>";

      const childInRuby = inRuby || tag === "ruby" || tag === "rt" || tag === "rp";
      let inner = "";
      for (let i = 0; i < node.childNodes.length; i++) {
        inner += processNode(node.childNodes[i], childInRuby);
      }
      return `<${tag}>${inner}</${tag}>`;
    }

    let out = "";
    const bodyChildren = doc.body ? doc.body.childNodes : [];
    for (let i = 0; i < bodyChildren.length; i++) {
      out += processNode(bodyChildren[i], false);
    }
    return out;
  }

  /**
   * Convierte texto con etiquetas <ruby> o texto plano a sintaxis de Furigana para Anki.
   * Ej: "あぁ　<ruby>真琴<rt>まこと</rt></ruby>　<ruby>方向<rt>ほうこう</rt></ruby><ruby>音痴<rt>おんち</rt></ruby>だったろ"
   * -> "あぁ　 真琴[まこと]　 方向[ほうこう]音痴[おんち]だったろ"
   */
  function convertirRubyAFuriganaAnki(html) {
    if (!html) return "";
    if (!html.includes("<ruby") && !html.includes("<rt>")) {
      return html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").trim();
    }
    let res = html.replace(/<ruby[^>]*>(.*?)<rt[^>]*>(.*?)<\/rt><\/ruby>/gi, (match, kanji, reading) => {
      const kLimpio = kanji.replace(/<[^>]*>/g, "").trim();
      const rLimpio = reading.replace(/<[^>]*>/g, "").trim();
      if (!kLimpio) return "";
      if (!rLimpio) return kLimpio;
      return ` ${kLimpio}[${rLimpio}]`;
    });
    res = res.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "");
    res = res.replace(/ +/g, " ");
    res = res.replace(/\] +(?=[^\s\[\]\u3000]+\[)/g, "]");
    return res.trim();
  }
  window.convertirRubyAFuriganaAnki = convertirRubyAFuriganaAnki;

  // Precargar Kuromoji de forma silenciosa en segundo plano si ya está en IndexedDB
  verificarSiDiccionarioEstaCacheado().then(estaEnCache => {
    if (estaEnCache && !kuromojiTokenizer && !isDownloadingFurigana) {
      iniciarDescargaFurigana(true, true);
    }
  });

  // Furigana visual desactivado por defecto sobre el video
  document.body.classList.add("sin-furigana");

  const videoPlaceholder = document.getElementById("video-placeholder");
  if (videoPlaceholder) {
    videoPlaceholder.addEventListener("click", () => {
      if (inputVideo) inputVideo.click();
    });
  }

  video.addEventListener("click", () => {
    if (!video.getAttribute("src") && inputVideo) inputVideo.click();
  });

  // Sincronización continua de altura entre la barra de herramientas, subtítulos y el reproductor de video
  const playerCompactSidebar = document.getElementById("player-compact-sidebar");
  const subtitlesSidebar = document.querySelector(".subtitles-sidebar");

  function sincronizarAlturasConReproductor() {
    if (!videoWrapper || !playerCompactSidebar) return;
    const esModoHorizontal = window.innerWidth <= 768 || window.getComputedStyle(playerCompactSidebar).flexDirection === 'row';
    if (document.fullscreenElement || esModoHorizontal) {
      playerCompactSidebar.style.height = "";
      if (window.innerWidth <= 768 && subtitlesSidebar) {
        subtitlesSidebar.style.height = "";
      }
      return;
    }

    const alturaVideo = videoWrapper.clientHeight;
    if (alturaVideo > 80) {
      playerCompactSidebar.style.height = `${alturaVideo}px`;
      if (subtitlesSidebar) {
        subtitlesSidebar.style.height = `${alturaVideo}px`;
      }
    }
  }

  // Observador de cambio de tamaño en tiempo real sobre el marco del video
  if (window.ResizeObserver && videoWrapper) {
    const videoResizeObserver = new ResizeObserver(() => {
      sincronizarAlturasConReproductor();
    });
    videoResizeObserver.observe(videoWrapper);
    videoResizeObserver.observe(video);
  }

  // Adaptar la proporción del marco al aspecto nativo del archivo de video cargado (elimina barras negras)
  video.addEventListener("loadedmetadata", () => {
    if (video.videoWidth && video.videoHeight) {
      video.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
    }
    sincronizarAlturasConReproductor();
  });
  video.addEventListener("play", sincronizarAlturasConReproductor);
  video.addEventListener("playing", sincronizarAlturasConReproductor);
  video.addEventListener("timeupdate", () => {
    if (videoWrapper && playerCompactSidebar && Math.abs(videoWrapper.clientHeight - playerCompactSidebar.clientHeight) > 4) {
      sincronizarAlturasConReproductor();
    }
  });
  window.addEventListener("resize", sincronizarAlturasConReproductor);
  sincronizarAlturasConReproductor();
  setTimeout(sincronizarAlturasConReproductor, 150);
  setTimeout(sincronizarAlturasConReproductor, 500);

  if (subListContainer) {
    subListContainer.addEventListener("click", (e) => {
      if (subtitulos.length === 0 && inputSub && !e.target.closest('.sub-line')) {
        inputSub.click(); 
      }
    });
  }

  // Carga de archivo de Video
  if (inputVideo) {
    inputVideo.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (file) {
        window.currentVideoFile = file;
        video.removeAttribute("poster");
        video.poster = "";
        const objUrl = URL.createObjectURL(file);
        
        // Asignación directa y carga limpia en el reproductor
        video.src = objUrl;
        video.load();

        if (toriiPlayer) {
          try {
            toriiPlayer.source = {
              type: 'video',
              sources: [
                {
                  src: objUrl,
                  type: file.type || 'video/mp4'
                }
              ]
            };
          } catch (errSrc) {
            console.warn("Plyr source fallback:", errSrc);
          }
        }

        // Fuerza al navegador a decodificar y mostrar el primer fotograma del video cargado
        video.addEventListener("loadeddata", () => {
          seekToTime(0.001);
          sincronizarAlturasConReproductor();
          acoplarSubtitulosEnPlyr();
          inyectarBotonAjustesPlyr();
        }, { once: true });

        const placeholder = document.getElementById("video-placeholder");
        if (placeholder) placeholder.classList.add("oculto");
        if (overlaySub) {
          overlaySub.innerText = "";
          overlaySub.classList.remove("centrado");
        }
        sincronizarAlturasConReproductor();
        
        if (subtitulos.length === 0 && subListContainer) {
          subListContainer.innerHTML = `
            <div style="padding: 20px; text-align: center; cursor: pointer;">
              <p class="sub-placeholder" style="margin: 0; font-weight: bold; font-size: 0.95rem;">✅ Video cargado.</p>
              <p class="sub-placeholder" style="margin-top: 6px; font-size: 0.85rem; opacity: 0.8;">Da clic aquí para subir los subtítulos (.srt, .vtt, .ass)</p>
            </div>
          `;
        }
      }
    });
  }

  // Carga de Subtítulos (Japonés)
  if (inputSub) {
    inputSub.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (file) {
        const extension = file.name.split('.').pop().toLowerCase();
        const reader = new FileReader();
        
        reader.onload = function(evt) {
          const textoCrudo = evt.target.result;
          subtitulos = (extension === "ass" || extension === "ssa") ? parseASS(textoCrudo) : parseSRT(textoCrudo);
          
          // Enriquecer cada subtítulo con furigana sobre los kanji
          subtitulos.forEach(s => { s.textoFurigana = agregarFurigana(s.texto); });
          
          window.subtitlesData = subtitulos;
          asociarTraduccionesES();
          renderSidebarSubtitles();
          
          if (typeof window.toriiNotificarSubtitulosActualizados === "function") {
            window.toriiNotificarSubtitulosActualizados(subtitulos);
          }
          
          if (video.getAttribute("src") && overlaySub) {
            overlaySub.innerText = ""; 
            overlaySub.classList.remove("centrado");
          }
        };
        reader.readAsText(file);
      }
    });
  }

  // Carga opcional de Subtítulos en Español (para tarjetas de Anki)
  const inputSubEs = document.getElementById("input-sub-es");
  let subtitulosES = [];

  if (inputSubEs) {
    inputSubEs.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (file) {
        const extension = file.name.split('.').pop().toLowerCase();
        const reader = new FileReader();
        reader.onload = function(evt) {
          const textoCrudo = evt.target.result;
          subtitulosES = (extension === "ass" || extension === "ssa") ? parseASS(textoCrudo) : parseSRT(textoCrudo);
          asociarTraduccionesES();
          if (typeof window.toriiNotificarSubtitulosActualizados === "function") {
            window.toriiNotificarSubtitulosActualizados(subtitulos);
          }
          if (typeof mostrarToast === "function") mostrarToast("💬 Subtítulo en español cargado para Anki");
        };
        reader.readAsText(file);
      }
    });
  }

  function asociarTraduccionesES() {
    if (!subtitulos || subtitulos.length === 0 || !subtitulosES || subtitulosES.length === 0) return;
    subtitulos.forEach(subJP => {
      const coincidencia = subtitulosES.find(subES => 
        (subES.inicio <= subJP.fin && subES.fin >= subJP.inicio)
      );
      if (coincidencia) {
        subJP.traduccion = coincidencia.texto.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").trim();
      }
    });
  }

  function parseSRT(data) {
    data = data.replace(/\r\n/g, '\n').trim() + '\n\n';
    const regex = /(?:\d+\n)?(\d\d:\d\d:\d\d[,.]\d\d\d) --> (\d\d:\d\d:\d\d[,.]\d\d\d)\n([\s\S]*?)(?=\n\n)/g;
    let result = [];
    let match;

    while ((match = regex.exec(data)) !== null) {
      result.push({
        id: result.length + 1,
        inicio: timeToSeconds(match[1]),
        fin: timeToSeconds(match[2]),
        texto: sanitizeSub(match[3].replace(/\n/g, "<br>"))
      });
    }

    if (subCount) subCount.innerText = `${result.length} líneas`;
    return result;
  }

  function parseASS(data) {
    let result = [];
    const lines = data.split('\n');
    
    lines.forEach(line => {
      if (line.startsWith("Dialogue:")) {
        const parts = line.split(',');
        if (parts.length >= 10) {
          const startStr = parts[1].trim(); 
          const endStr = parts[2].trim();
          let text = parts.slice(9).join(',').trim();
          
          text = text.replace(/\{\\[^}]+\}/g, '');
          text = text.replace(/\\N/g, '<br>').replace(/\\n/g, '<br>');

          result.push({
            id: result.length + 1,
            inicio: assTimeToSeconds(startStr),
            fin: assTimeToSeconds(endStr),
            texto: sanitizeSub(text)
          });
        }
      }
    });
    
    if (subCount) subCount.innerText = `${result.length} líneas (.ass)`;
    return result;
  }

  function timeToSeconds(timeStr) {
    timeStr = timeStr.replace('.', ','); 
    const parts = timeStr.split(":");
    const secondsParts = parts[2].split(",");

    const sec = parseInt(secondsParts[0], 10) || 0;
    const fractionStr = (secondsParts[1] || "0").trim();
    const fraction = parseFloat("0." + fractionStr) || 0;

    return (parseInt(parts[0], 10) || 0) * 3600 + 
           (parseInt(parts[1], 10) || 0) * 60 + 
           sec + fraction;
  }

  function assTimeToSeconds(timeStr) {
    const parts = timeStr.split(':');
    const secParts = parts[2].split('.');
    const sec = parseInt(secParts[0], 10) || 0;
    const fractionStr = (secParts[1] || "0").trim();
    const fraction = parseFloat("0." + fractionStr) || 0;

    return ((parseInt(parts[0], 10) || 0) * 3600) + 
           ((parseInt(parts[1], 10) || 0) * 60) + 
           sec + fraction;
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }

  function renderSidebarSubtitles() {
    if (!subListContainer) return;
    subListContainer.innerHTML = "";
    
    subtitulos.forEach((sub, index) => {
      const lineDiv = document.createElement("div");
      lineDiv.classList.add("sub-line");
      lineDiv.dataset.index = index;

      lineDiv.innerHTML = `
        <span class="sub-time">${formatTime(sub.inicio + timeOffset)}</span>
        <div class="sub-text">${sanitizeSub(sub.textoFurigana || sub.texto)}</div>
        <button class="btn-anki-star" title="Enviar minado a Anki">☆</button>
      `;

      lineDiv.addEventListener("click", (e) => {
        if (e.target.classList.contains("btn-anki-star")) return;
        seekToTime(sub.inicio + timeOffset);
        isUserScrollingSubtitles = false;
        ultimoSubIndexActivo = index;
        centrarSubtituloEnLista(index, true);
        if (toriiPlayer) {
          toriiPlayer.play().catch(() => {});
        } else {
          video.play().catch(() => {});
        }
      });

      const starBtn = lineDiv.querySelector(".btn-anki-star");
      if (starBtn) {
        starBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          starBtn.innerText = "⏳";

          // Asegurar Furigana morfológico para la tarjeta de Anki
          if (!sub.textoFurigana || !sub.textoFurigana.includes("<ruby")) {
            if (typeof agregarFurigana === "function") {
              const furi = agregarFurigana(sub.texto);
              if (furi && furi.includes("<ruby")) {
                sub.textoFurigana = furi;
              }
            }
          }

          // Generar formato Anki exacto: Ej "あぁ　 真琴[まこと]　 方向[ほうこう]音痴[おんち]だったろ"
          const furiganaAnki = (typeof convertirRubyAFuriganaAnki === "function")
            ? convertirRubyAFuriganaAnki(sub.textoFurigana || sub.texto)
            : (sub.textoFurigana || sub.texto);
          sub.furiganaAnki = furiganaAnki;

          // Asegurar traducción al español para la tarjeta de Anki
          if (!sub.traduccion && typeof obtenerTraduccionRapida === "function") {
            const fraseLimpia = sub.texto.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").trim();
            sub.traduccion = await obtenerTraduccionRapida(fraseLimpia);
          }

          const esModeloVideo = typeof ankiConfig !== "undefined" && 
            (ankiConfig.model === "ToriiDeckVideo" || ankiConfig.model === "ToriiVideo");

          // 1. Siempre guardar copia de respaldo en la lista local de la web
          if (typeof agregarTarjetaMinadaLocal === "function") {
            agregarTarjetaMinadaLocal(sub, esModeloVideo ? "video" : "imagen");
          }

          // 2. Enviar directamente a Anki vía AnkiConnect
          if (typeof window.enviarObjetoAAnki === "function" && typeof ankiConfig !== "undefined" && ankiConfig.enabled) {
            try {
              const resAnki = await window.enviarObjetoAAnki(sub);
              const esVideo = resAnki && typeof resAnki === "object" ? resAnki.isVideo : false;
              const ankiId = resAnki && typeof resAnki === "object" ? resAnki.id : resAnki;
              
              if (esVideo) {
                if (typeof mostrarToast === "function") mostrarToast("🎬 ¡Tarjeta con clip de video creada en Anki!");
              } else {
                if (typeof mostrarToast === "function") mostrarToast("📇 ¡Tarjeta enviada directamente a Anki!");
              }
              starBtn.title = `¡Enviada a Anki (ID: ${ankiId}) y guardada en tu lista!`;
            } catch (error) {
              console.warn("AnkiConnect no respondió (quedó guardada en tu lista web):", error.message);
              if (typeof mostrarToast === "function") mostrarToast("⭐ Guardada en tu lista web (Anki offline)");
              starBtn.title = "¡Añadida a tu lista de la web!";
            }
          } else {
            if (typeof mostrarToast === "function") mostrarToast("⭐ Guardada en tu lista web");
            starBtn.title = "¡Añadida a tu lista de la web!";
          }

          starBtn.innerText = "★";
          starBtn.classList.add("active");
        });
      }

      subListContainer.appendChild(lineDiv);
    });
    sincronizarAlturasConReproductor();
  }

  // Control de scroll inteligente para la lista de subtítulos
  let ultimoSubIndexActivo = -1;
  let isUserScrollingSubtitles = false;
  let userSubScrollTimeout = null;

  function registrarScrollManualUsuario() {
    isUserScrollingSubtitles = true;
    if (userSubScrollTimeout) clearTimeout(userSubScrollTimeout);
    userSubScrollTimeout = setTimeout(() => {
      isUserScrollingSubtitles = false;
      // Al terminar de leer manualmente, volver a centrar suavemente el subtítulo que está sonando
      if (ultimoSubIndexActivo !== -1) {
        centrarSubtituloEnLista(ultimoSubIndexActivo, false);
      }
    }, 2800);
  }

  if (subListContainer) {
    subListContainer.addEventListener("wheel", registrarScrollManualUsuario, { passive: true });
    subListContainer.addEventListener("touchmove", registrarScrollManualUsuario, { passive: true });
  }

  function centrarSubtituloEnLista(index, force = false) {
    if (!subListContainer) return;
    const targetDiv = subListContainer.children[index];
    if (!targetDiv) return;

    // Resaltar elemento activo
    const prevActive = subListContainer.querySelector(".sub-line.active");
    if (prevActive && prevActive !== targetDiv) {
      prevActive.classList.remove("active");
    }
    targetDiv.classList.add("active");

    // Si el usuario está leyendo manualmente hacia arriba o abajo, no forzar movimiento salvo clic explícito
    if (isUserScrollingSubtitles && !force) return;

    // Centrar suavemente la línea activa en el medio vertical del contenedor
    const containerHeight = subListContainer.clientHeight;
    const targetTop = targetDiv.offsetTop;
    const targetHeight = targetDiv.clientHeight;
    const scrollToY = targetTop - (containerHeight / 2) + (targetHeight / 2);

    subListContainer.scrollTo({
      top: Math.max(0, scrollToY),
      behavior: "smooth"
    });
  }

  // Sincronización continua de Video y Subtítulos + Contador de Tiempo de Estudio
  let ultimoContadorTiempo = Date.now();
  function manejarActualizacionTiempoSubtitulos() {
    // Registrar tiempo de estudio acumulado cada 5 segundos de reproducción activa
    const ahora = Date.now();
    const estaPausado = toriiPlayer ? toriiPlayer.paused : video.paused;
    if (!estaPausado && (ahora - ultimoContadorTiempo) >= 5000) {
      if (typeof registrarTiempoEstudio === "function") {
        registrarTiempoEstudio(5);
      }
      ultimoContadorTiempo = ahora;
    }

    if (!subtitulos || subtitulos.length === 0) return;

    const currentTime = (toriiPlayer && typeof toriiPlayer.currentTime === "number" && !isNaN(toriiPlayer.currentTime))
      ? toriiPlayer.currentTime
      : video.currentTime;

    const subActualIndex = subtitulos.findIndex(s => currentTime >= (s.inicio + timeOffset) && currentTime <= (s.fin + timeOffset));
    const subActual = subActualIndex !== -1 ? subtitulos[subActualIndex] : null;

    if (overlaySub) {
      if (subActual) {
        overlaySub.innerHTML = sanitizeSub(subActual.textoFurigana || subActual.texto);
      } else if (currentTime > 0) {
        overlaySub.innerHTML = "";
      }
    }

    if (subListContainer) {
      if (subActualIndex !== -1) {
        // Solo accionar cuando el subtítulo realmente cambia de línea
        if (subActualIndex !== ultimoSubIndexActivo) {
          ultimoSubIndexActivo = subActualIndex;
          centrarSubtituloEnLista(subActualIndex, false);
        }
      } else if (ultimoSubIndexActivo !== -1) {
        const activeDiv = subListContainer.querySelector(".sub-line.active");
        if (activeDiv) activeDiv.classList.remove("active");
        ultimoSubIndexActivo = -1;
      }
    }
  }

  video.addEventListener("timeupdate", manejarActualizacionTiempoSubtitulos);
  if (toriiPlayer) {
    toriiPlayer.on("timeupdate", manejarActualizacionTiempoSubtitulos);
  }

  // Ajustes de Desfase de Subtítulos y Estilos de Texto
  const btnSubMinusFast = document.getElementById("btn-sub-minus-fast");
  const btnSubPlusFast = document.getElementById("btn-sub-plus-fast");

  const updateSyncOffset = (delta) => {
    timeOffset += delta;
    window.toriiTimeOffset = timeOffset;
    actualizarTiemposUI();
    const sign = timeOffset > 0 ? "+" : "";
    if (typeof mostrarToast === "function") mostrarToast(`⏱️ Desfase de Sincro: ${sign}${timeOffset.toFixed(1)}s`);
  };

  if (btnSubPlusFast) btnSubPlusFast.addEventListener("click", () => updateSyncOffset(0.5));
  if (btnSubPlus) btnSubPlus.addEventListener("click", () => updateSyncOffset(0.1));
  if (btnSubMinus) btnSubMinus.addEventListener("click", () => updateSyncOffset(-0.1));
  if (btnSubMinusFast) btnSubMinusFast.addEventListener("click", () => updateSyncOffset(-0.5));

  function actualizarTiemposUI() {
    if (!subListContainer) return;
    const lines = subListContainer.querySelectorAll(".sub-line");
    lines.forEach((line, i) => {
      const timeSpan = line.querySelector(".sub-time");
      if (timeSpan && subtitulos[i]) {
        timeSpan.innerText = formatTime(subtitulos[i].inicio + timeOffset);
      }
    });
  }

  function aplicarEscalaFuenteSubtitulos() {
    if (overlaySub) {
      overlaySub.style.setProperty('--sub-font-scale', fontSizeScale.toFixed(2));
    }
    localStorage.setItem("toriitv_sub_scale", fontSizeScale.toFixed(2));
  }
  aplicarEscalaFuenteSubtitulos();

  if (btnTextPlus) {
    btnTextPlus.addEventListener("click", () => {
      if (fontSizeScale < 2.5) {
        fontSizeScale = Math.round((fontSizeScale + 0.15) * 100) / 100;
        aplicarEscalaFuenteSubtitulos();
        if (typeof mostrarToast === "function") mostrarToast(`🔍 Zoom Subtítulos: ${Math.round(fontSizeScale * 100)}%`);
      }
    });
  }

  if (btnTextMinus) {
    btnTextMinus.addEventListener("click", () => {
      if (fontSizeScale > 0.5) {
        fontSizeScale = Math.round((fontSizeScale - 0.15) * 100) / 100;
        aplicarEscalaFuenteSubtitulos();
        if (typeof mostrarToast === "function") mostrarToast(`🔍 Zoom Subtítulos: ${Math.round(fontSizeScale * 100)}%`);
      }
    });
  }

  // ------------------------------------------------------------------
  // ARRASTRE LIBRE Y POSICIONAMIENTO DE SUBTÍTULOS SOBRE EL REPRODUCTOR
  // ------------------------------------------------------------------
  let isMovableSub = localStorage.getItem("toriitv_sub_movable") === "true";
  let isDraggingSub = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let subInitialLeftPct = 50;
  let subInitialTopPct = 88;

  const btnToggleMoveSub = document.getElementById("btn-toggle-move-sub");

  function actualizarEstadoMoverSubUI() {
    if (overlaySub) {
      overlaySub.classList.toggle("is-movable", isMovableSub);
    }
    if (btnToggleMoveSub) {
      btnToggleMoveSub.classList.toggle("active-tool", isMovableSub);
      btnToggleMoveSub.innerHTML = isMovableSub ? "✋ Mover (ON)" : "✋ Mover";
    }
    localStorage.setItem("toriitv_sub_movable", isMovableSub ? "true" : "false");
  }
  actualizarEstadoMoverSubUI();

  if (btnToggleMoveSub) {
    btnToggleMoveSub.addEventListener("click", () => {
      isMovableSub = !isMovableSub;
      actualizarEstadoMoverSubUI();
      if (typeof mostrarToast === "function") {
        mostrarToast(isMovableSub ? "✋ Arrastre de subtítulos activado (puedes moverlos)" : "🔒 Posición de subtítulos bloqueada");
      }
    });
  }

  // Cargar posición guardada en localStorage si existe
  try {
    const savedPos = localStorage.getItem("toriitv_sub_pos");
    if (savedPos) {
      const parsed = JSON.parse(savedPos);
      if (parsed && typeof parsed.left === "number" && typeof parsed.top === "number") {
        subInitialLeftPct = parsed.left;
        // Si el usuario tenía guardada la antigua posición por defecto del 80%, actualizar a la nueva (88%)
        subInitialTopPct = parsed.top === 80 ? 88 : parsed.top;
        if (overlaySub) {
          overlaySub.style.left = `${subInitialLeftPct}%`;
          overlaySub.style.top = `${subInitialTopPct}%`;
        }
      }
    }
  } catch (err) {}

  function iniciarArrastreSubtitulo(e) {
    // Solo permitir si la opción de mover está activada en la barra de configuración
    if (!isMovableSub) return;
    // Solo arrastrar con clic primario o toque táctil
    if (e.type === "mousedown" && e.button !== 0) return;
    if (overlaySub.innerText.trim() === "" && overlaySub.innerHTML.trim() === "") return;

    isDraggingSub = true;
    overlaySub.classList.add("is-dragging");

    const clientX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const clientY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);

    dragStartX = clientX;
    dragStartY = clientY;

    // Obtener porcentaje actual del contenedor
    const rectParent = videoWrapper.getBoundingClientRect();
    const rectSub = overlaySub.getBoundingClientRect();
    const currentCenterX = (rectSub.left + rectSub.width / 2) - rectParent.left;
    const currentCenterY = (rectSub.top + rectSub.height / 2) - rectParent.top;

    subInitialLeftPct = (currentCenterX / rectParent.width) * 100;
    subInitialTopPct = (currentCenterY / rectParent.height) * 100;

    e.preventDefault();
  }

  function moverArrastreSubtitulo(e) {
    if (!isDraggingSub || !isMovableSub) return;

    const clientX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const clientY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);

    const deltaX = clientX - dragStartX;
    const deltaY = clientY - dragStartY;

    const rectParent = videoWrapper.getBoundingClientRect();
    if (rectParent.width === 0 || rectParent.height === 0) return;

    let newLeftPct = subInitialLeftPct + (deltaX / rectParent.width) * 100;
    let newTopPct = subInitialTopPct + (deltaY / rectParent.height) * 100;

    // Limitar dentro del reproductor con margen de seguridad
    newLeftPct = Math.max(5, Math.min(95, newLeftPct));
    newTopPct = Math.max(5, Math.min(95, newTopPct));

    overlaySub.style.left = `${newLeftPct.toFixed(2)}%`;
    overlaySub.style.top = `${newTopPct.toFixed(2)}%`;
  }

  function finalizarArrastreSubtitulo() {
    if (!isDraggingSub) return;
    isDraggingSub = false;
    overlaySub.classList.remove("is-dragging");

    // Guardar posición en porcentaje para mantener consistencia en cualquier resolución / pantalla completa
    const leftVal = parseFloat(overlaySub.style.left) || 50;
    const topVal = parseFloat(overlaySub.style.top) || 88;

    try {
      localStorage.setItem("toriitv_sub_pos", JSON.stringify({ left: leftVal, top: topVal }));
    } catch (err) {}
  }

  if (overlaySub) {
    overlaySub.addEventListener("mousedown", iniciarArrastreSubtitulo);
    overlaySub.addEventListener("touchstart", iniciarArrastreSubtitulo, { passive: false });

    window.addEventListener("mousemove", moverArrastreSubtitulo);
    window.addEventListener("touchmove", moverArrastreSubtitulo, { passive: false });

    window.addEventListener("mouseup", finalizarArrastreSubtitulo);
    window.addEventListener("touchend", finalizarArrastreSubtitulo);
  }

  // Botón para restablecer posición al centro inferior por defecto
  const btnResetSubPos = document.getElementById("btn-reset-sub-pos");
  if (btnResetSubPos && overlaySub) {
    btnResetSubPos.addEventListener("click", () => {
      subInitialLeftPct = 50;
      subInitialTopPct = 88;
      overlaySub.style.left = "50%";
      overlaySub.style.top = "88%";
      localStorage.removeItem("toriitv_sub_pos");
      if (typeof mostrarToast === "function") mostrarToast("📍 Posición de subtítulos centrada");
    });
  }

  // Toggle Furigana: activa/desactiva la visibilidad de los <rt> vía CSS
  const btnFurigana = document.getElementById("btn-toggle-furigana");
  if (btnFurigana) {
    btnFurigana.addEventListener("click", async () => {
      // 1. Si el tokenizer ya está listo en memoria, alternar visibilidad
      if (kuromojiTokenizer) {
        document.body.classList.toggle("sin-furigana");
        btnFurigana.classList.toggle("active-tool");

        const isActive = !document.body.classList.contains("sin-furigana");
        if (typeof mostrarToast === "function") {
          mostrarToast(isActive ? "🌸 Furigana activado" : "Furigana desactivado");
        }
        return;
      }

      // 2. Si no está en memoria, revisar si ya se guardó previamente en IndexedDB
      const estaEnCache = await verificarSiDiccionarioEstaCacheado();
      if (estaEnCache) {
        // Ya está guardado en el navegador: cargar de inmediato sin mostrar modal
        iniciarDescargaFurigana(true);
      } else {
        // Primera vez absoluta: solicitar confirmación de descarga inicial
        abrirModalFurigana();
      }
    });
  }

  // Color del furigana
  let furiganaColor = "#ff8c00";
  const furiganaColorPicker = document.getElementById("furigana-color-picker");
  if (furiganaColorPicker) {
    furiganaColorPicker.addEventListener("input", (e) => {
      furiganaColor = e.target.value;
      document.documentElement.style.setProperty("--furigana-color", furiganaColor);
    });
  }

  // Tamaño del furigana (en em, relativo al texto base)
  let furiganaSizeEm = 0.52;
  const btnFuriganaMinus = document.getElementById("btn-furigana-minus");
  const btnFuriganaPlus  = document.getElementById("btn-furigana-plus");

  function actualizarTamanioFurigana() {
    document.documentElement.style.setProperty("--furigana-size", `${furiganaSizeEm.toFixed(2)}em`);
  }

  if (btnFuriganaMinus) {
    btnFuriganaMinus.addEventListener("click", () => {
      if (furiganaSizeEm > 0.3) { furiganaSizeEm = Math.round((furiganaSizeEm - 0.06) * 100) / 100; actualizarTamanioFurigana(); }
    });
  }
  if (btnFuriganaPlus) {
    btnFuriganaPlus.addEventListener("click", () => {
      if (furiganaSizeEm < 1.0) { furiganaSizeEm = Math.round((furiganaSizeEm + 0.06) * 100) / 100; actualizarTamanioFurigana(); }
    });
  }

  if (colorPicker && overlaySub) colorPicker.addEventListener("input", (e) => overlaySub.style.color = e.target.value);
  
  if (btnToggleBg && overlaySub) {
    btnToggleBg.addEventListener("click", () => {
      overlaySub.classList.toggle("sin-fondo");
      btnToggleBg.classList.toggle("active-tool");
    });
  }
  
  if (fontSelect && overlaySub) fontSelect.addEventListener("change", (e) => overlaySub.style.fontFamily = e.target.value);
  
  if (bgColorPicker && overlaySub) {
    bgColorPicker.addEventListener("input", (e) => {
      const hex = e.target.value;
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      
      overlaySub.style.setProperty('--bg-sub-color', `rgba(${r}, ${g}, ${b}, 0.8)`);
      overlaySub.classList.remove("sin-fondo");
      if (btnToggleBg) btnToggleBg.classList.add("active-tool");
    });
  }

  // Pantalla Completa
  function togglePantallaCompleta() {
    const contenedor = videoWrapper || video;
    const fsElement = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;

    if (!fsElement) {
      const p = contenedor.requestFullscreen ? contenedor.requestFullscreen() :
                contenedor.webkitRequestFullscreen ? contenedor.webkitRequestFullscreen() :
                contenedor.mozRequestFullScreen ? contenedor.mozRequestFullScreen() :
                contenedor.msRequestFullscreen ? contenedor.msRequestFullscreen() : null;

      if (p && p.catch) {
        p.catch(() => {
          if (video && video.webkitEnterFullscreen) {
            video.webkitEnterFullscreen();
          }
        });
      } else if (!p && video && video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      } else if (document.mozCancelFullScreen) {
        document.mozCancelFullScreen();
      } else if (document.msExitFullscreen) {
        document.msExitFullscreen();
      }
    }
  }

  function handleFullscreenChange() {
    const fsElement = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
    const isFs = Boolean(fsElement);

    if (videoWrapper) {
      videoWrapper.classList.toggle("is-fullscreen", isFs);
    }

    if (btnFullscreen) {
      btnFullscreen.textContent = isFs ? "🗗" : "⛶";
      btnFullscreen.setAttribute("title", isFs ? "Salir de pantalla completa (F)" : "Pantalla completa (F)");
      btnFullscreen.setAttribute("aria-label", isFs ? "Salir de pantalla completa" : "Pantalla completa");
    }
  }

  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
  document.addEventListener("mozfullscreenchange", handleFullscreenChange);
  document.addEventListener("MSFullscreenChange", handleFullscreenChange);

  if (btnFullscreen) btnFullscreen.addEventListener("click", togglePantallaCompleta);
  video.addEventListener("dblclick", togglePantallaCompleta);

  // Atajos de Teclado
  document.addEventListener("keydown", (e) => {
    const activeElement = document.activeElement;
    const isEditingText = activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA' || activeElement.tagName === 'SELECT';

    if (isEditingText) return;

    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      togglePantallaCompleta();
    }

    if (!subtitulos || subtitulos.length === 0) return;

    const currentTime = (toriiPlayer && typeof toriiPlayer.currentTime === "number" && !isNaN(toriiPlayer.currentTime))
      ? toriiPlayer.currentTime
      : video.currentTime;

    if (e.key === "ArrowRight") {
      e.preventDefault();
      if (document.activeElement === video) video.blur();

      const nextSub = subtitulos.find(sub => (sub.inicio + timeOffset) > currentTime + 0.1);
      if (nextSub) {
        seekToTime(nextSub.inicio + timeOffset);
        if (toriiPlayer) toriiPlayer.play().catch(() => {});
        else video.play().catch(() => {});
      }
    }

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (document.activeElement === video) video.blur();

      const prevSub = subtitulos.slice().reverse().find(sub => (sub.inicio + timeOffset) < currentTime - 0.5);
      if (prevSub) {
        seekToTime(prevSub.inicio + timeOffset);
        if (toriiPlayer) toriiPlayer.play().catch(() => {});
        else video.play().catch(() => {});
      } else if (subtitulos.length > 0) {
        seekToTime(subtitulos[0].inicio + timeOffset);
        if (toriiPlayer) toriiPlayer.play().catch(() => {});
        else video.play().catch(() => {});
      }
    }
  });

  // Exportar SRT
  const btnExport = document.getElementById("btn-export-sub");
  if (btnExport) {
    btnExport.addEventListener("click", () => {
      if (subtitulos.length === 0) {
        alert("No hay subtítulos cargados para descargar.");
        return;
      }
      
      let contenidoSRT = "";
      subtitulos.forEach((s, idx) => {
        const inicio = formatSRTTime(s.inicio + timeOffset);
        const fin = formatSRTTime(s.fin + timeOffset);
        const textoLimpio = s.texto.replace(/<br>/g, "\n").replace(/<[^>]*>/g, "");
        contenidoSRT += `${idx + 1}\n${inicio} --> ${fin}\n${textoLimpio}\n\n`;
      });

      const blob = new Blob([contenidoSRT], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "subtitulos_sincronizados.srt";
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  function formatSRTTime(sec) {
    if (sec < 0) sec = 0;
    const h = Math.floor(sec / 3600).toString().padStart(2, '0');
    const m = Math.floor((sec % 3600) / 60).toString().padStart(2, '0');
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    const ms = Math.floor((sec % 1) * 1000).toString().padStart(3, '0');
    return `${h}:${m}:${s},${ms}`;
  }

  // Panel Configuración Ajustes (Cierre y Clic Fuera)
  const configPanel = document.getElementById('video-config-panel');
  const btnCloseConfig = document.getElementById('btn-close-video-config');

  if (configPanel) {
    if (btnCloseConfig) {
      btnCloseConfig.addEventListener('click', (e) => {
        e.stopPropagation();
        configPanel.classList.add('oculto');
      });
    }

    // Cerrar panel al tocar/hacer clic fuera de él
    document.addEventListener('click', (e) => {
      const btnConfig = document.getElementById('btn-toggle-config');
      if (!configPanel.classList.contains('oculto')) {
        if (!configPanel.contains(e.target) && (!btnConfig || !btnConfig.contains(e.target))) {
          configPanel.classList.add('oculto');
        }
      }
    });
  }

  // ------------------------------------------------------------------
  // API EXPUESTA PARA EL ESTUDIO Y EDITOR DE SUBTÍTULOS DE TORIITV
  // ------------------------------------------------------------------
  window.toriiSetSubtitles = function(nuevosSubtitulos, forzarRender = true) {
    subtitulos = Array.isArray(nuevosSubtitulos)
      ? nuevosSubtitulos.map((s) => ({
          ...s,
          texto: sanitizeSub(s && s.texto),
          textoFurigana: s && s.textoFurigana ? sanitizeSub(s.textoFurigana) : ""
        }))
      : [];
    window.subtitlesData = subtitulos;
    if (forzarRender) {
      if (typeof asociarTraduccionesES === "function") asociarTraduccionesES();
      renderSidebarSubtitles();
      if (subCount) {
        subCount.innerText = `${subtitulos.length} líneas`;
      }
      if (overlaySub && video) {
        const currentTime = (toriiPlayer && typeof toriiPlayer.currentTime === "number" && !isNaN(toriiPlayer.currentTime))
          ? toriiPlayer.currentTime
          : video.currentTime;
        const subActual = subtitulos.find(s => currentTime >= (s.inicio + timeOffset) && currentTime <= (s.fin + timeOffset));
        overlaySub.innerHTML = subActual ? sanitizeSub(subActual.textoFurigana || subActual.texto) : "";
      }
    }
  };

  window.toriiGetSubtitles = function() {
    return subtitulos || [];
  };

  window.toriiGetTimeOffset = function() {
    return timeOffset;
  };

  window.toriiSetTimeOffset = function(nuevoOffset) {
    timeOffset = Number(nuevoOffset) || 0;
    window.toriiTimeOffset = timeOffset;
    if (typeof actualizarTiemposUI === "function") actualizarTiemposUI();
  };

  window.toriiAgregarFurigana = function(texto) {
    return typeof agregarFurigana === "function" ? agregarFurigana(texto) : texto;
  };

  window.toriiConvertirRubyAFuriganaAnki = function(html) {
    return typeof convertirRubyAFuriganaAnki === "function" ? convertirRubyAFuriganaAnki(html) : html;
  };

  window.toriiGetVideo = function() {
    return video;
  };

  // Compatibilidad con invocaciones externas
  window.toriiAbrirBarraIzquierda = function() {};
  window.toriiCerrarBarraIzquierda = function() {};
}
