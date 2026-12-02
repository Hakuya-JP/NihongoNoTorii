// ==========================================================================
// NIHONGO NO TORII - GESTOR DE BIBLIOTECA DE MANGAS E INDEXEDDB (CBZ/ZIP)
// ==========================================================================

(function() {
  'use strict';

  const DB_NAME = 'ToriiMangaLibraryDB';
  const DB_VERSION = 2;
  const STORE_NAME = 'mangas';
  const META_STORE_NAME = 'mangas_meta';
  const CACHE_KEY = 'torii_manga_library_cache';

  let dbInstance = null;

  // Placeholder transparente / invisible mientras se procesan las portadas reales
  const COVER_PLACEHOLDER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

  // Limpieza inicial proactiva de cualquier caché previa que contenga logotipos o placeholders
  try {
    const rawCache = localStorage.getItem(CACHE_KEY);
    if (rawCache && (rawCache.includes('logonnt.png') || rawCache.includes('%3Csvg') || rawCache.includes('pgrad'))) {
      const parsed = JSON.parse(rawCache);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.map(m => (m && m.coverDataUrl && (m.coverDataUrl.includes('logonnt.png') || m.coverDataUrl.includes('%3Csvg') || m.coverDataUrl.includes('pgrad'))) ? { ...m, coverDataUrl: '' } : m);
        localStorage.setItem(CACHE_KEY, JSON.stringify(cleaned));
      }
    }
  } catch (e) {}

  // Extrae únicamente los metadatos necesarios para la interfaz visual
  function extractMangaMetadata(m) {
    if (!m) return null;
    let cover = m.coverDataUrl || '';
    if (cover.includes('logonnt.png') || cover.includes('%3Csvg') || cover.includes('pgrad')) cover = '';
    return {
      id: m.id,
      title: m.title || '',
      volume: m.volume || '',
      addedAt: m.addedAt || Date.now(),
      lastReadAt: m.lastReadAt || m.addedAt || Date.now(),
      lastPageRead: m.lastPageRead || 0,
      totalPages: m.totalPages || (m.pages ? m.pages.length : 0),
      hasMokuro: !!(m.hasMokuro || (m.pages && m.pages.some(p => p.blocks && p.blocks.length > 0))),
      hasOcr: !!(m.hasOcr || m.hasMokuro || (m.pages && m.pages.some(p => p.blocks && p.blocks.length > 0))),
      coverDataUrl: cover
    };
  }

  // Comprime un DataURL grande a miniatura JPEG (~15KB) para que quepa holgadamente en localStorage
  function compressDataUrl(dataUrl, maxWidth = 260, quality = 0.78) {
    return new Promise((resolve) => {
      if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image')) {
        return resolve(dataUrl || '');
      }
      if (dataUrl.length < 35000) {
        return resolve(dataUrl);
      }
      const img = new Image();
      img.onload = () => {
        const w = img.width || maxWidth;
        const h = img.height || 390;
        const scale = Math.min(1, maxWidth / w);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  // Caché síncrona en localStorage para carga instantánea a 0ms (sanitizada)
  function getCachedLibrary() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map(m => {
            if (m && m.coverDataUrl && (m.coverDataUrl.includes('logonnt.png') || m.coverDataUrl.includes('%3Csvg') || m.coverDataUrl.includes('pgrad'))) {
              return { ...m, coverDataUrl: '' };
            }
            return m;
          });
        }
      }
    } catch (e) {}
    return null;
  }

  async function saveLibraryCache(mangasMeta) {
    if (!Array.isArray(mangasMeta)) return;
    try {
      // 1. Filtrar cualquier residuo de logonnt.png o SVG placeholders
      const cleanList = mangasMeta.map(m => {
        let url = m.coverDataUrl || '';
        if (url.includes('logonnt.png') || url.includes('%3Csvg') || url.includes('pgrad')) url = '';
        return { ...m, coverDataUrl: url };
      });

      // 2. Intentar guardar directamente
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(cleanList));
        return;
      } catch (quotaErr) {
        // 3. Si excede cuota, comprimir portadas a miniaturas JPEG ligeras (~15KB)
        const compressedList = await Promise.all(cleanList.map(async m => {
          if (m.coverDataUrl && m.coverDataUrl.length > 35000) {
            const thumb = await compressDataUrl(m.coverDataUrl, 240, 0.75);
            return { ...m, coverDataUrl: thumb };
          }
          return m;
        }));
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(compressedList));
          return;
        } catch (compressedQuotaErr) {
          // 4. Si aún excede cuota, guardar metadatos completos sin las imágenes base64 (~5-10KB total)
          const metaOnlyList = cleanList.map(m => ({ ...m, coverDataUrl: '' }));
          try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(metaOnlyList));
            return;
          } catch (metaErr) {
            // 5. Si localStorage está totalmente saturado por otros datos, purgar la clave limpiamente
            try { localStorage.removeItem(CACHE_KEY); } catch (e) {}
          }
        }
      }
    } catch (err) {
      // Silenciar para no alarmar en consola; la biblioteca real reside segura en IndexedDB
    }
  }

  async function updateCachedManga(meta) {
    if (!meta || !meta.id) return;
    let cleanMeta = { ...meta };
    if (cleanMeta.coverDataUrl && (cleanMeta.coverDataUrl.includes('logonnt.png') || cleanMeta.coverDataUrl.includes('%3Csvg') || cleanMeta.coverDataUrl.includes('pgrad'))) {
      cleanMeta.coverDataUrl = '';
    }
    if (cleanMeta.coverDataUrl && cleanMeta.coverDataUrl.length > 35000) {
      cleanMeta.coverDataUrl = await compressDataUrl(cleanMeta.coverDataUrl, 240, 0.75);
    }
    const list = getCachedLibrary() || [];
    const idx = list.findIndex(m => m.id === cleanMeta.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...cleanMeta };
    } else {
      list.push(cleanMeta);
    }
    saveLibraryCache(list);
  }

  function updateCachedProgress(id, pageIndex) {
    const list = getCachedLibrary() || [];
    const item = list.find(m => m.id === id);
    if (item) {
      item.lastPageRead = pageIndex;
      item.lastReadAt = Date.now();
      saveLibraryCache(list);
    }
  }

  function removeCachedManga(id) {
    const list = getCachedLibrary() || [];
    const filtered = list.filter(m => m.id !== id);
    saveLibraryCache(filtered);
  }

  // Inicializar IndexedDB con soporte para almacén de metadatos ligero
  function openDB() {
    return new Promise((resolve, reject) => {
      if (dbInstance) return resolve(dbInstance);

      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = function(e) {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('title', 'title', { unique: false });
          store.createIndex('addedAt', 'addedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          const metaStore = db.createObjectStore(META_STORE_NAME, { keyPath: 'id' });
          metaStore.createIndex('title', 'title', { unique: false });
          metaStore.createIndex('addedAt', 'addedAt', { unique: false });
        }
      };

      request.onsuccess = function(e) {
        dbInstance = e.target.result;
        try {
          if (dbInstance.objectStoreNames.contains(META_STORE_NAME)) {
            syncMetaStoreIfNeeded(dbInstance);
          }
        } catch(err) {}
        resolve(dbInstance);
      };

      request.onerror = function(e) {
        console.error('Error al abrir IndexedDB:', e);
        reject(e);
      };
    });
  }

  // Migración transparente: sincroniza mangas_meta si está vacío pero existen mangas en STORE_NAME
  function syncMetaStoreIfNeeded(db) {
    if (!db.objectStoreNames.contains(META_STORE_NAME) || !db.objectStoreNames.contains(STORE_NAME)) return;
    try {
      const tx = db.transaction([META_STORE_NAME], 'readonly');
      const metaReq = tx.objectStore(META_STORE_NAME).count();
      metaReq.onsuccess = () => {
        if (metaReq.result === 0) {
          const readTx = db.transaction([STORE_NAME], 'readonly');
          const getAllReq = readTx.objectStore(STORE_NAME).getAll();
          getAllReq.onsuccess = () => {
            const all = getAllReq.result || [];
            if (all.length > 0) {
              const writeTx = db.transaction([META_STORE_NAME], 'readwrite');
              const metaStore = writeTx.objectStore(META_STORE_NAME);
              const metaList = [];
              all.forEach(m => {
                const meta = extractMangaMetadata(m);
                metaStore.put(meta);
                metaList.push(meta);
              });
              writeTx.oncomplete = () => {
                saveLibraryCache(metaList);
                renderMyMangasGrid();
              };
            }
          };
        }
      };
    } catch(e) {}
  }

  // Guardar un manga en IndexedDB (guarda el binario en STORE_NAME y la metadata en META_STORE_NAME)
  function saveMangaToDB(mangaData) {
    return openDB().then(db => {
      return new Promise((resolve, reject) => {
        const storeNames = db.objectStoreNames.contains(META_STORE_NAME)
          ? [STORE_NAME, META_STORE_NAME]
          : [STORE_NAME];
        const tx = db.transaction(storeNames, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(mangaData);

        const meta = extractMangaMetadata(mangaData);
        if (db.objectStoreNames.contains(META_STORE_NAME)) {
          const metaStore = tx.objectStore(META_STORE_NAME);
          metaStore.put(meta);
        }

        tx.oncomplete = () => {
          updateCachedManga(meta);
          resolve(mangaData);
        };
        tx.onerror = (e) => reject(e);
      });
    });
  }

  // Obtener metadata de todos los mangas (ultra-rápido, sin cargar los Gigabytes de fileBlobs)
  function getAllMangasFromDB() {
    return openDB().then(db => {
      return new Promise((resolve) => {
        const targetStore = db.objectStoreNames.contains(META_STORE_NAME) ? META_STORE_NAME : STORE_NAME;
        const tx = db.transaction([targetStore], 'readonly');
        const store = tx.objectStore(targetStore);
        const req = store.getAll();

        req.onsuccess = () => {
          const list = (req.result || []).map(extractMangaMetadata);
          saveLibraryCache(list);
          resolve(list);
        };
        req.onerror = () => {
          const cached = getCachedLibrary();
          resolve(cached || []);
        };
      });
    }).catch(() => {
      return getCachedLibrary() || [];
    });
  }

  // Obtener un manga por ID
  function getMangaById(id) {
    return openDB().then(db => {
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_NAME], 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(id);

        req.onsuccess = () => resolve(req.result);
        req.onerror = (e) => reject(e);
      });
    });
  }

  // Actualizar progreso de lectura
  function updateMangaProgress(id, pageIndex) {
    updateCachedProgress(id, pageIndex);

    return openDB().then(db => {
      return new Promise((resolve) => {
        const storeNames = db.objectStoreNames.contains(META_STORE_NAME)
          ? [STORE_NAME, META_STORE_NAME]
          : [STORE_NAME];
        const tx = db.transaction(storeNames, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(id);

        getReq.onsuccess = () => {
          const item = getReq.result;
          if (item) {
            item.lastPageRead = pageIndex;
            item.lastReadAt = Date.now();
            store.put(item);

            if (db.objectStoreNames.contains(META_STORE_NAME)) {
              const metaStore = tx.objectStore(META_STORE_NAME);
              metaStore.put(extractMangaMetadata(item));
            }
            resolve(item);
          } else {
            resolve(null);
          }
        };
        getReq.onerror = () => resolve(null);
      });
    });
  }

  // Eliminar un manga
  function deleteMangaFromDB(id) {
    removeCachedManga(id);

    return openDB().then(db => {
      return new Promise((resolve, reject) => {
        const storeNames = db.objectStoreNames.contains(META_STORE_NAME)
          ? [STORE_NAME, META_STORE_NAME]
          : [STORE_NAME];
        const tx = db.transaction(storeNames, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        if (db.objectStoreNames.contains(META_STORE_NAME)) {
          tx.objectStore(META_STORE_NAME).delete(id);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = (e) => reject(e);
      });
    });
  }

  // Actualizar portada personalizada de un manga en IndexedDB
  function updateMangaCover(id, coverDataUrl) {
    return openDB().then(db => {
      return new Promise((resolve, reject) => {
        const storeNames = db.objectStoreNames.contains(META_STORE_NAME)
          ? [STORE_NAME, META_STORE_NAME]
          : [STORE_NAME];
        const tx = db.transaction(storeNames, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(id);

        getReq.onsuccess = () => {
          const item = getReq.result;
          if (item) {
            item.coverDataUrl = coverDataUrl;
            store.put(item);
            const meta = extractMangaMetadata(item);
            if (db.objectStoreNames.contains(META_STORE_NAME)) {
              const metaStore = tx.objectStore(META_STORE_NAME);
              metaStore.put(meta);
            }
            updateCachedManga(meta);
            resolve(item);
          } else {
            resolve(null);
          }
        };
        getReq.onerror = (e) => reject(e);
      });
    });
  }

  // Renombrar un manga: actualiza title y/o volume en ambos almacenes + caché
  function renameMangaInDB(id, newTitle, newVolume) {
    return openDB().then(db => {
      return new Promise((resolve, reject) => {
        const storeNames = db.objectStoreNames.contains(META_STORE_NAME)
          ? [STORE_NAME, META_STORE_NAME]
          : [STORE_NAME];
        const tx = db.transaction(storeNames, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(id);

        getReq.onsuccess = () => {
          const item = getReq.result;
          if (item) {
            if (newTitle !== undefined && newTitle !== null) item.title = newTitle;
            if (newVolume !== undefined && newVolume !== null) item.volume = newVolume;
            store.put(item);
            const meta = extractMangaMetadata(item);
            if (db.objectStoreNames.contains(META_STORE_NAME)) {
              const metaStore = tx.objectStore(META_STORE_NAME);
              metaStore.put(meta);
            }
            updateCachedManga(meta);
            resolve(item);
          } else {
            resolve(null);
          }
        };
        getReq.onerror = (e) => reject(e);
      });
    });
  }

  // Actualizar las páginas y bloques OCR de un manga en IndexedDB (guarda modificaciones de .mokuro)
  function updateMangaPages(id, pages) {
    if (!id || !pages) return Promise.resolve(null);
    return openDB().then(db => {
      return new Promise((resolve, reject) => {
        const storeNames = db.objectStoreNames.contains(META_STORE_NAME)
          ? [STORE_NAME, META_STORE_NAME]
          : [STORE_NAME];
        const tx = db.transaction(storeNames, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(id);

        getReq.onsuccess = () => {
          const item = getReq.result;
          if (item) {
            item.pages = pages;
            item.hasOcr = pages.some(p => p.blocks && p.blocks.length > 0);
            item.hasMokuro = item.hasOcr;
            store.put(item);
            const meta = extractMangaMetadata(item);
            if (db.objectStoreNames.contains(META_STORE_NAME)) {
              const metaStore = tx.objectStore(META_STORE_NAME);
              metaStore.put(meta);
            }
            updateCachedManga(meta);
            resolve(item);
          } else {
            resolve(null);
          }
        };
        getReq.onerror = (e) => reject(e);
      });
    });
  }

  // Construir nombre limpio para archivo .mokuro con nombre de serie y número de tomo
  function formatMokuroFilename(manga) {
    if (!manga) return 'manga.mokuro';
    const rawTitle = (manga.title || 'Manga').trim();
    const cleanSeries = getSeriesKey(rawTitle);
    const volLabel = extractVolumeLabel(manga);

    let filenameBase = '';
    if (cleanSeries && volLabel) {
      if (cleanSeries.toLowerCase() === volLabel.toLowerCase()) {
        filenameBase = cleanSeries;
      } else {
        filenameBase = `${cleanSeries} - ${volLabel}`;
      }
    } else {
      filenameBase = cleanSeries || volLabel || rawTitle || 'Manga';
    }

    const safeName = filenameBase
      .replace(/[/\\?%*:|"<>]/g, '_')
      .replace(/\s+/g, ' ')
      .trim();

    return `${safeName || 'manga'}.mokuro`;
  }

  // Descargar el archivo .mokuro actual (con todas las correcciones y modificaciones guardadas)
  async function downloadMangaMokuro(id) {
    const manga = await getMangaById(id);
    if (!manga || !manga.pages) {
      alert('No se encontraron páginas con OCR para este manga.');
      return;
    }

    const cleanSeries = getSeriesKey(manga.title || '') || manga.title || 'Manga';
    const volLabel = extractVolumeLabel(manga) || manga.volume || 'Tomo 1';
    const fileName = formatMokuroFilename(manga);

    const mokuroData = {
      version: "0.1.0",
      title: cleanSeries,
      volume: volLabel,
      pages: (manga.pages || []).map(p => ({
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
  // PROCESAMIENTO DE ARCHIVOS CBZ Y ZIP CON JSZIP
  // ========================================================================

  // Orden natural de nombres de archivos (1, 2, 10 en lugar de 1, 10, 2)
  function naturalSort(a, b) {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  }

  // Verificar si un archivo es imagen soportada y no basura de sistema / miniaturas
  function isImageFile(filename) {
    if (!/\.(jpe?g|png|webp|avif|gif)$/i.test(filename)) return false;
    const clean = filename.replace(/\\/g, '/');
    const parts = clean.split('/');
    // Descartar si alguna parte de la ruta empieza con '.' o pertenece a Mac OS / carpetas de miniaturas
    for (const part of parts) {
      if (part.startsWith('.') || part.toUpperCase() === '__MACOSX') return false;
      if (/^(\.thumbnails|thumbnails|thumbs|\.thumbs|metadata)$/i.test(part)) return false;
    }
    const baseName = parts[parts.length - 1].toLowerCase();
    if (/^(thumbs\.db|desktop\.ini|ehthumbs\.db|cover_thumb\..*|.*_thumb\..*)$/i.test(baseName)) return false;
    return true;
  }

  // Obtener dimensiones reales y peso de un Blob de imagen
  function getImageDimensions(blob) {
    return new Promise((resolve) => {
      if (!blob) return resolve({ width: 0, height: 0, size: 0 });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || 0;
        const h = img.naturalHeight || 0;
        URL.revokeObjectURL(url);
        resolve({ width: w, height: h, size: blob.size || 0 });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve({ width: 0, height: 0, size: blob.size || 0 });
      };
      img.src = url;
    });
  }

  // Detectar si la primera imagen es una portada extra de baja calidad / miniatura redundante
  function isExtraLowQualityCover(info0, name0, info1, name1, mokuroJson = null) {
    const clean0 = (name0 || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
    const clean1 = (name1 || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();

    // 1. Si hay archivo .mokuro: Mokuro ya procesó y ordenó la lista exacta de páginas reales
    if (mokuroJson && Array.isArray(mokuroJson.pages) && mokuroJson.pages.length > 0) {
      const mokuroFirst = (mokuroJson.pages[0].img_path || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
      const inMokuro0 = mokuroJson.pages.some(p => (p.img_path || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase() === clean0);
      const isMokuroFirst1 = clean1 === mokuroFirst;

      // Si la primera imagen no estaba en Mokuro y la segunda es la verdadera primera página de Mokuro
      if (!inMokuro0 && isMokuroFirst1) {
        return true;
      }
    }

    // 2. Comprobar nombres típicos de portada extra / miniatura
    const isCoverOrThumbName0 = /^(!|_|000?_)?(cover|thumb|thumbnail|folder|preview|small)/i.test(clean0);
    const isNumberedPage1 = /^(000|001|01|1|p001|p01|page[_\-]?0*1)/i.test(clean1) || !isNaN(parseInt(clean1.replace(/\.[^/.]+$/, ''), 10));

    if (isCoverOrThumbName0 && isNumberedPage1) {
      if (info0 && info1 && info0.width > 0 && info1.width > 0) {
        // Descartar si la primera es notablemente más pequeña en resolución o tamaño
        if (info0.width < info1.width * 0.85 || info0.size < info1.size * 0.5) {
          return true;
        }
      } else {
        return true;
      }
    }

    // 3. Comprobar por resolución y peso incluso sin nombre "cover" explícito (ej: thumbnail 000.jpg de 300x450 frente a 001.jpg de 1400x2000)
    if (info0 && info1 && info0.width > 0 && info1.width > 0) {
      const isMuchLowerRes = info0.width < 750 && info1.width >= 950 && (info0.width * info0.height < (info1.width * info1.height) * 0.55);
      const isMuchSmallerSize = info0.size > 0 && info1.size > 0 && (info0.size < info1.size * 0.35);

      if (isMuchLowerRes && (isCoverOrThumbName0 || isMuchSmallerSize)) {
        return true;
      }
    }

    return false;
  }

  const MAX_ZIP_ENTRIES = 3000;
  const MAX_ZIP_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

  function hasPathTraversal(relativePath) {
    if (!relativePath || typeof relativePath !== 'string') return true;
    if (relativePath.includes('..')) return true;
    const parts = relativePath.replace(/\\/g, '/').split('/');
    return parts.some(part => part === '..');
  }

  // Descomprimir y procesar un archivo CBZ o ZIP
  async function processCbzOrZipFile(file, customTitle = '', customVolume = '', progressCallback, externalMokuroJson = null) {
    if (typeof JSZip === 'undefined') {
      throw new Error('La librería JSZip no está disponible. Asegúrate de que js/jszip.min.js esté cargada.');
    }

    if (progressCallback) progressCallback(5, 'Leyendo archivo comprimido...');

    const zip = new JSZip();
    const zipData = await zip.loadAsync(file);

    if (progressCallback) progressCallback(25, 'Explorando páginas e información OCR...');

    let mokuroJson = externalMokuroJson || null;
    let mokuroFilename = null;
    const imageEntries = [];
    let totalEntries = 0;
    let estimatedUncompressedBytes = 0;

    // Buscar archivos de imagen y archivos .mokuro / json dentro del zip
    zipData.forEach((relativePath, zipEntry) => {
      totalEntries++;
      if (totalEntries > MAX_ZIP_ENTRIES) {
        return;
      }

      if (zipEntry.dir) return;
      if (hasPathTraversal(relativePath)) return;

      const entrySize = zipEntry._data && typeof zipEntry._data.uncompressedSize === 'number'
        ? zipEntry._data.uncompressedSize
        : 0;
      if (entrySize > 0) {
        estimatedUncompressedBytes += entrySize;
      }

      const lower = relativePath.toLowerCase();
      if ((lower.endsWith('.mokuro') || lower.endsWith('.json')) && !lower.includes('__macosx')) {
        mokuroFilename = relativePath;
      } else if (isImageFile(relativePath)) {
        imageEntries.push(relativePath);
      }
    });

    if (totalEntries > MAX_ZIP_ENTRIES) {
      throw new Error(`El archivo CBZ/ZIP supera el límite máximo de ${MAX_ZIP_ENTRIES} entradas.`);
    }
    if (estimatedUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('El archivo CBZ/ZIP supera el límite máximo de 2 GB descomprimidos.');
    }

    if (imageEntries.length === 0) {
      throw new Error('El archivo CBZ/ZIP no contiene imágenes legibles.');
    }

    // Ordenar páginas numéricamente
    imageEntries.sort(naturalSort);

    let actualUncompressedBytes = 0;
    const trackDecompressedBytes = (bytesCount) => {
      actualUncompressedBytes += bytesCount;
      if (actualUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
        throw new Error('El archivo CBZ/ZIP supera el límite máximo de 2 GB descomprimidos.');
      }
    };

    // Si tiene archivo mokuro interno y no se pasó uno externo, leerlo
    if (mokuroFilename && !mokuroJson) {
      try {
        const mokuroBlob = await zipData.file(mokuroFilename).async('blob');
        trackDecompressedBytes(mokuroBlob.size || 0);
        const mokuroText = await mokuroBlob.text();
        mokuroJson = JSON.parse(mokuroText);
      } catch (e) {
        if (e && e.message && e.message.includes('2 GB')) {
          throw e;
        }
        console.warn('No se pudo parsear el archivo mokuro interno:', e);
      }
    }

    // Detectar y descartar portada redundante de baja calidad si existe
    if (imageEntries.length > 1) {
      try {
        const entry0 = imageEntries[0];
        const entry1 = imageEntries[1];
        const blob0 = await zipData.file(entry0).async('blob');
        const blob1 = await zipData.file(entry1).async('blob');
        const dim0 = await getImageDimensions(blob0);
        const dim1 = await getImageDimensions(blob1);

        if (isExtraLowQualityCover(dim0, entry0, dim1, entry1, mokuroJson)) {
          console.log(`[ToriiManga] Portada extra de baja calidad omitida: ${entry0} (${dim0.width}x${dim0.height}). Portada real de alta calidad adoptada: ${entry1} (${dim1.width}x${dim1.height})`);
          imageEntries.shift();
        }
      } catch (errCover) {
        console.warn('Aviso comprobando dimensiones de portada inicial:', errCover);
      }
    }

    if (progressCallback) progressCallback(45, 'Extrayendo páginas del manga...');

    // Convertir imágenes en Blobs y URLs
    const pages = [];
    const imageBlobs = new Map();
    let coverDataUrl = '';

    const totalImages = imageEntries.length;
    for (let i = 0; i < totalImages; i++) {
      const entryName = imageEntries[i];
      const blob = await zipData.file(entryName).async('blob');
      trackDecompressedBytes(blob.size || 0);
      const filename = entryName.replace(/\\/g, '/').split('/').pop().trim();
      imageBlobs.set(filename, blob);

      // Si es la primera imagen, guardarla como portada
      if (i === 0) {
        coverDataUrl = await blobToDataUrl(blob);
      }

      // Si tenemos datos de Mokuro para esta página, buscarlos
      let pageData = null;
      if (mokuroJson && mokuroJson.pages) {
        const fnLower = filename.toLowerCase();
        pageData = mokuroJson.pages.find(p => {
          const pName = (p.img_path || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
          return pName === fnLower;
        });
      }

      if (pageData) {
        pages.push({
          img_path: filename,
          img_width: pageData.img_width || 800,
          img_height: pageData.img_height || 1200,
          blocks: pageData.blocks || []
        });
      } else {
        // Página sin datos OCR (manga normal)
        pages.push({
          img_path: filename,
          img_width: 800,
          img_height: 1200,
          blocks: []
        });
      }

      if (progressCallback && i % 5 === 0) {
        const pct = 45 + Math.round((i / totalImages) * 45);
        progressCallback(pct, `Cargando página ${i + 1} de ${totalImages}...`);
      }
    }

    const defaultTitle = file.name.replace(/\.(cbz|zip)$/i, '');
    const mangaId = 'manga_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);

    const mangaRecord = {
      id: mangaId,
      title: customTitle.trim() || (mokuroJson && mokuroJson.title) || defaultTitle,
      volume: customVolume.trim() || (mokuroJson && mokuroJson.volume) || 'Volumen 1',
      format: file.name.toLowerCase().endsWith('.cbz') ? 'CBZ' : 'ZIP',
      hasOcr: !!mokuroJson,
      totalPages: pages.length,
      lastPageRead: 0,
      addedAt: Date.now(),
      coverDataUrl: coverDataUrl,
      pages: pages,
      // Almacenamos ArrayBuffer para compatibilidad total con IndexedDB en todos los navegadores
      fileBlob: await file.arrayBuffer()
    };

    if (progressCallback) progressCallback(95, 'Guardando en tu biblioteca local...');

    await saveMangaToDB(mangaRecord);

    const sessionUrls = new Map();
    for (const [fn, blob] of imageBlobs.entries()) {
      const url = URL.createObjectURL(blob);
      sessionUrls.set(fn, url);
      sessionUrls.set(fn.toLowerCase(), url);
    }
    loadedSessionMangaUrls.set(mangaId, sessionUrls);

    if (progressCallback) progressCallback(100, '¡Manga añadido con éxito!');

    return mangaRecord;
  }

  // Convertir Blob a DataURL (optimizando portadas a miniaturas nítidas y ligeras)
  function blobToDataUrl(blob, maxWidth = 380) {
    return new Promise((resolve) => {
      if (!blob) return resolve('');
      const img = new Image();
      const url = URL.createObjectURL(blob);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const w = img.width || maxWidth;
        const h = img.height || 540;
        const scale = Math.min(1, maxWidth / w);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result || '');
        reader.readAsDataURL(blob);
      };
      img.src = url;
    });
  }

  // Cuadro de diálogo para cambiar la portada por una imagen personalizada
  function promptChangeCover(mangaId, onDone) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png, image/jpeg, image/webp, image/avif';
    input.style.display = 'none';

    input.onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      try {
        if (typeof mostrarToast === 'function') {
          mostrarToast('🖼️ Actualizando portada...');
        }
        const dataUrl = await blobToDataUrl(file);
        await updateMangaCover(mangaId, dataUrl);
        if (typeof onDone === 'function') {
          onDone(dataUrl);
        }
        if (typeof mostrarToast === 'function') {
          mostrarToast('✅ Portada personalizada actualizada con éxito');
        }
      } catch (err) {
        console.error('Error al actualizar portada:', err);
        alert('Error al actualizar la portada: ' + err.message);
      }
    };

    document.body.appendChild(input);
    input.click();
    setTimeout(() => input.remove(), 60000);
  }

  // Caché en memoria para mangas abiertos en esta sesión
  const loadedSessionMangaUrls = new Map();

  // Cargar un manga guardado directamente en MokuroReader
  async function launchMangaFromDB(mangaId, seriesContext = null) {
    const manga = await getMangaById(mangaId);
    if (!manga) {
      alert('No se encontró el manga solicitado en la base de datos.');
      return;
    }

    // Comprobar y sanear portada extra de baja calidad en mangas ya guardados
    if (manga.pages && manga.pages.length > 1) {
      const p0Name = (manga.pages[0].img_path || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
      const p1Name = (manga.pages[1].img_path || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
      const p0IsCover = /^(!|_|000?_)?(cover|thumb|thumbnail|folder|preview|small)/i.test(p0Name);
      const p1IsFirstPage = /^(000|001|01|1|p001|p01|page[_\-]?0*1)/i.test(p1Name) || !isNaN(parseInt(p1Name.replace(/\.[^/.]+$/, ''), 10));
      const p0NoOcrP1HasOcr = (!manga.pages[0].blocks || manga.pages[0].blocks.length === 0) && (manga.pages[1].blocks && manga.pages[1].blocks.length > 0);
      const p0SmallRes = manga.pages[0].img_width && manga.pages[1].img_width && (manga.pages[0].img_width < manga.pages[1].img_width * 0.75);

      if ((p0IsCover && p1IsFirstPage) || (p0IsCover && p0NoOcrP1HasOcr) || (p0SmallRes && p0IsCover)) {
        console.log(`[ToriiManga] Saneando portada extra de baja calidad en manga abierto: ${p0Name}`);
        manga.pages.shift();
        manga.totalPages = manga.pages.length;
        if (manga.lastPageRead > 0) manga.lastPageRead = Math.max(0, manga.lastPageRead - 1);
        saveMangaToDB(manga).catch(console.warn);
      }
    }

    // Helper: inyectar contexto de serie en el estado del lector
    function applySeriesContext(state) {
      if (seriesContext && seriesContext.volumes && seriesContext.volumes.length > 1) {
        state.seriesVolumes = seriesContext.volumes;
        state.currentVolumeIndex = seriesContext.volumes.findIndex(v => v.id === mangaId);
      } else {
        // Si no se pasa contexto, limpiar cualquier serie anterior
        state.seriesVolumes = [];
        state.currentVolumeIndex = -1;
      }
    }

    // Si ya tenemos las URLs en memoria de esta sesión, abrir al instante
    if (loadedSessionMangaUrls.has(mangaId)) {
      const state = MokuroReader.getState();
      state.imageUrls = loadedSessionMangaUrls.get(mangaId);
      state.manga = {
        id: manga.id,
        title: manga.title,
        volume: manga.volume,
        pages: manga.pages
      };
      state.currentPageIdx = manga.lastPageRead || 0;
      applySeriesContext(state);
      MokuroReader.open();
      return;
    }

    // Si tiene fileBlob (CBZ/ZIP), re-extraer los Object URLs de las imágenes
    if (manga.fileBlob && typeof JSZip !== 'undefined') {
      try {
        const zip = new JSZip();
        const zipData = await zip.loadAsync(manga.fileBlob);
        const imageUrls = new Map();

        // Mapear todas las entradas del zip en un solo recorrido O(N)
        const entryMap = new Map();
        zipData.forEach((path, entry) => {
          if (entry.dir) return;
          const clean = path.replace(/\\/g, '/');
          const base = clean.split('/').pop().trim().toLowerCase();
          entryMap.set(base, entry);
          entryMap.set(clean.toLowerCase(), entry);
        });

        // Función de extracción unitaria de imagen
        const extractEntry = async (rawName) => {
          if (!rawName) return '';
          const baseName = rawName.replace(/\\/g, '/').split('/').pop().trim();
          const baseLower = baseName.toLowerCase();
          if (imageUrls.has(baseLower)) return imageUrls.get(baseLower);

          const entry = entryMap.get(baseLower) || entryMap.get(rawName.toLowerCase());
          if (entry) {
            const blob = await entry.async('blob');
            const url = URL.createObjectURL(blob);
            imageUrls.set(rawName, url);
            imageUrls.set(baseName, url);
            imageUrls.set(baseLower, url);
            return url;
          }
          return '';
        };

        // Resolver asíncrono bajo demanda para saltos rápidos
        imageUrls.resolveAsync = extractEntry;

        const startIdx = Math.max(0, Math.min(manga.pages.length - 1, manga.lastPageRead || 0));
        const urgentIndices = new Set();
        // Páginas prioritarias para apertura instantánea (inicio + adyacentes)
        for (let j = Math.max(0, startIdx - 1); j <= Math.min(manga.pages.length - 1, startIdx + 4); j++) {
          urgentIndices.add(j);
        }
        urgentIndices.add(0);

        // Extraer en paralelo solo las páginas iniciales prioritarias (< 120ms)
        await Promise.all(Array.from(urgentIndices).map(idx => {
          const p = manga.pages[idx];
          return p ? extractEntry(p.img_path || '') : Promise.resolve('');
        }));

        // Guardar en caché de sesión para reaperturas instantáneas
        loadedSessionMangaUrls.set(manga.id, imageUrls);

        // Abrir lector inmediatamente sin esperar a las demás páginas
        const state = MokuroReader.getState();
        state.imageUrls = imageUrls;
        state.manga = {
          id: manga.id,
          title: manga.title,
          volume: manga.volume,
          pages: manga.pages
        };
        state.currentPageIdx = startIdx;
        applySeriesContext(state);
        MokuroReader.open();

        // En segundo plano y sin bloquear la interfaz, extraer el resto de páginas en lotes
        const remainingIndices = [];
        for (let i = 0; i < manga.pages.length; i++) {
          if (!urgentIndices.has(i)) remainingIndices.push(i);
        }

        const processBackgroundBatch = (curIdx = 0) => {
          if (curIdx >= remainingIndices.length) return;
          const slice = remainingIndices.slice(curIdx, curIdx + 6);
          Promise.all(slice.map(i => {
            const p = manga.pages[i];
            return p ? extractEntry(p.img_path || '') : Promise.resolve('');
          })).then(() => {
            if (curIdx + 6 < remainingIndices.length) {
              if (typeof requestIdleCallback === 'function') {
                requestIdleCallback(() => processBackgroundBatch(curIdx + 6), { timeout: 200 });
              } else {
                setTimeout(() => processBackgroundBatch(curIdx + 6), 35);
              }
            }
          });
        };

        if (typeof requestIdleCallback === 'function') {
          requestIdleCallback(() => processBackgroundBatch(0), { timeout: 300 });
        } else {
          setTimeout(() => processBackgroundBatch(0), 50);
        }

        return;
      } catch (e) {
        console.error('Error al descomprimir manga para lectura:', e);
        alert('Error al abrir el manga: ' + e.message);
      }
    }

    // Si es demo o ya tiene URLs directas
    const state = MokuroReader.getState();
    state.manga = manga;
    state.currentPageIdx = manga.lastPageRead || 0;
    applySeriesContext(state);
    MokuroReader.open();
  }


  // ========================================================================
  // RENDERIZADO DE LA BIBLIOTECA PERSONAL EN LA PÁGINA
  // ========================================================================
  // ========================================================================
  // PROCESAMIENTO Y GUARDADO DE IMÁGENES SUELTAS O CARPETAS EN INDEXEDDB
  // ========================================================================
  async function processImageFiles(files, customTitle = '', customVolume = '', progressCallback, externalMokuroJson = null) {
    if (typeof JSZip === 'undefined') {
      throw new Error('La librería JSZip no está disponible.');
    }

    if (progressCallback) progressCallback(5, 'Analizando archivos...');

    const fileList = Array.from(files);
    let mokuroJson = externalMokuroJson || null;
    let detectedMokuroFilename = '';
    const imageFiles = [];

    // Detectar imágenes y archivos mokuro / json si vienen en el lote
    for (const f of fileList) {
      const name = f.name;
      const lower = name.toLowerCase();
      if ((lower.endsWith('.mokuro') || lower.endsWith('.json')) && !lower.includes('__macosx') && !name.startsWith('.')) {
        if (!mokuroJson) {
          try {
            const text = await f.text();
            mokuroJson = JSON.parse(text);
            detectedMokuroFilename = name;
          } catch (err) {
            console.warn('No se pudo parsear el archivo mokuro:', err);
          }
        }
      } else if (isImageFile(name)) {
        imageFiles.push(f);
      }
    }

    if (imageFiles.length === 0) {
      throw new Error('No se encontraron imágenes válidas (.jpg, .png, .webp, .avif).');
    }

    // Ordenar imágenes naturalmente
    imageFiles.sort((a, b) => naturalSort(a.name, b.name));

    // Detectar y descartar portada redundante de baja calidad si existe
    if (imageFiles.length > 1) {
      try {
        const f0 = imageFiles[0];
        const f1 = imageFiles[1];
        const dim0 = await getImageDimensions(f0);
        const dim1 = await getImageDimensions(f1);

        if (isExtraLowQualityCover(dim0, f0.name, dim1, f1.name, mokuroJson)) {
          console.log(`[ToriiManga] Portada extra de baja calidad omitida: ${f0.name} (${dim0.width}x${dim0.height}). Portada real adoptada: ${f1.name} (${dim1.width}x${dim1.height})`);
          imageFiles.shift();
        }
      } catch (errCover) {
        console.warn('Aviso comprobando dimensiones de portada inicial en imágenes sueltas:', errCover);
      }
    }

    if (progressCallback) progressCallback(20, 'Empaquetando imágenes para almacenamiento local...');

    // Empaquetar en un zip interno para almacenamiento consistente y eficiente en IndexedDB
    const zip = new JSZip();
    const pages = [];
    const imageBlobs = new Map();
    let coverDataUrl = '';

    const totalImages = imageFiles.length;
    for (let i = 0; i < totalImages; i++) {
      const imgFile = imageFiles[i];
      const filename = imgFile.name.replace(/\\/g, '/').split('/').pop().trim();
      const blob = imgFile;
      zip.file(filename, blob);
      imageBlobs.set(filename, blob);

      if (i === 0) {
        coverDataUrl = await blobToDataUrl(blob);
      }

      // Asociar datos de Mokuro si existen
      let pageData = null;
      if (mokuroJson && mokuroJson.pages) {
        const fnLower = filename.toLowerCase();
        pageData = mokuroJson.pages.find(p => {
          const pName = (p.img_path || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
          return pName === fnLower;
        });
      }

      if (pageData) {
        pages.push({
          img_path: filename,
          img_width: pageData.img_width || 800,
          img_height: pageData.img_height || 1200,
          blocks: pageData.blocks || []
        });
      } else {
        pages.push({
          img_path: filename,
          img_width: 800,
          img_height: 1200,
          blocks: []
        });
      }

      if (progressCallback && i % 5 === 0) {
        const pct = 20 + Math.round((i / totalImages) * 45);
        progressCallback(pct, `Cargando imagen ${i + 1} de ${totalImages}...`);
      }
    }

    if (mokuroJson) {
      zip.file(detectedMokuroFilename || 'manga.mokuro', JSON.stringify(mokuroJson));
    }

    if (progressCallback) progressCallback(70, 'Comprimiendo tomo en almacenamiento local...');
    const zipBlob = await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' }, (meta) => {
      if (progressCallback) progressCallback(70 + Math.round(meta.percent * 0.2), 'Guardando manga local...');
    });

    // Determinar nombre predeterminado
    let defaultName = 'Manga Local';
    if (fileList[0].webkitRelativePath) {
      defaultName = fileList[0].webkitRelativePath.split('/')[0];
    } else if (imageFiles[0]) {
      defaultName = imageFiles[0].name.replace(/\.[^/.]+$/, '').replace(/[\-_0-9]+$/, '').trim() || 'Manga';
    }

    const mangaId = 'manga_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);

    const mangaRecord = {
      id: mangaId,
      title: customTitle.trim() || (mokuroJson && mokuroJson.title) || defaultName,
      volume: customVolume.trim() || (mokuroJson && mokuroJson.volume) || 'Tomo 1',
      format: 'Imágenes',
      hasOcr: !!mokuroJson,
      totalPages: pages.length,
      lastPageRead: 0,
      addedAt: Date.now(),
      coverDataUrl: coverDataUrl,
      pages: pages,
      fileBlob: zipBlob
    };

    if (progressCallback) progressCallback(95, 'Guardando en tu biblioteca local...');
    await saveMangaToDB(mangaRecord);

    // Guardar URLs de sesión
    const sessionUrls = new Map();
    for (const [fn, blob] of imageBlobs.entries()) {
      const url = URL.createObjectURL(blob);
      sessionUrls.set(fn, url);
      sessionUrls.set(fn.toLowerCase(), url);
    }
    loadedSessionMangaUrls.set(mangaId, sessionUrls);

    if (progressCallback) progressCallback(100, '¡Carpeta guardada en biblioteca con éxito!');
    return mangaRecord;
  }

  // ========================================================================
  // SUBIR Y VINCULAR ARCHIVO .MOKURO A UN MANGA YA GUARDADO
  // ========================================================================
  async function attachMokuroToManga(mangaId, mokuroFile) {
    const manga = await getMangaById(mangaId);
    if (!manga) {
      alert('No se encontró el manga en la biblioteca.');
      return false;
    }

    try {
      const text = await mokuroFile.text();
      const mokuroJson = JSON.parse(text);

      if (!mokuroJson.pages || !Array.isArray(mokuroJson.pages)) {
        throw new Error('El archivo .mokuro no contiene una lista válida de páginas.');
      }

      // Vincular bloques a cada página existente
      let matchedPages = 0;
      manga.pages.forEach(p => {
        const pFile = (p.img_path || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
        const mPage = mokuroJson.pages.find(mp => {
          const mpFile = (mp.img_path || '').replace(/\\/g, '/').split('/').pop().trim().toLowerCase();
          return mpFile === pFile;
        });

        if (mPage) {
          p.blocks = mPage.blocks || [];
          p.img_width = mPage.img_width || p.img_width || 800;
          p.img_height = mPage.img_height || p.img_height || 1200;
          matchedPages++;
        }
      });

      manga.hasOcr = true;
      if (mokuroJson.title && (!manga.title || manga.title === 'Manga Local')) {
        manga.title = mokuroJson.title;
      }
      if (mokuroJson.volume && (!manga.volume || manga.volume === 'Tomo 1')) {
        manga.volume = mokuroJson.volume;
      }

      await saveMangaToDB(manga);
      renderMyMangasGrid();

      if (typeof mostrarToast === 'function') {
        mostrarToast(`✨ ¡OCR vinculado con éxito! (${matchedPages} páginas sincronizadas)`);
      }
      return true;
    } catch (e) {
      console.error('Error al vincular Mokuro:', e);
      alert('Error al leer el archivo .mokuro: ' + e.message);
      return false;
    }
  }

  // ========================================================================
  // AYUDA PARA GENERAR .MOKURO CON EL SCRIPT / CLI
  // ========================================================================
  function showGenerateMokuroModal(mangaTitle = '') {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay-manga active';
    modal.innerHTML = `
      <div class="modal-content-manga" style="max-width: 580px;">
        <div class="modal-header-manga">
          <h3><span>⚡</span> Generar archivo .mokuro con OCR</h3>
          <button class="modal-close-btn-manga" onclick="this.closest('.modal-overlay-manga').remove()">&times;</button>
        </div>
        <p style="font-size:0.92rem; color:#666; line-height:1.5; margin:0 0 16px;">
          Para extraer globos de diálogo y texto en japonés de <strong>${escapeHtml(mangaTitle || 'tu manga')}</strong>, ejecuta el motor de <strong>Mokuro</strong> incluido en este proyecto:
        </p>
        
        <div style="background: rgba(0,0,0,0.03); border-radius:12px; padding:15px; border:1px solid var(--mokuro-border); margin-bottom:15px;">
          <h4 style="margin:0 0 8px; font-size:0.95rem;">Opción 1: Ejecutar con Python (Terminal)</h4>
          <div class="terminal-box" style="margin-bottom:8px;">
            <code>mokuro "C:\\Ruta\\A\\Tu\\Manga"</code>
            <button class="terminal-copy-btn" data-cmd='mokuro "C:\\Ruta\\A\\Tu\\Manga"'>Copiar</button>
          </div>
          <small style="color:#777; font-size:0.8rem;">
            Se generará automáticamente un archivo <code>.mokuro</code> dentro de la carpeta del tomo.
          </small>
        </div>

        <div style="background: rgba(19, 162, 206, 0.08); border-left:4px solid var(--azulNa, #13a2ce); padding:12px 16px; border-radius:8px; margin-bottom:20px;">
          <p style="margin:0; font-size:0.88rem; line-height:1.5;">
            <strong>💡 Una vez generado:</strong> Haz clic en el botón <strong>"📎 Vincular .mokuro"</strong> en la tarjeta de este manga para cargar el archivo y activar la selección interactiva con Yomitan y Anki.
          </p>
        </div>

        <div style="display:flex; justify-content:flex-end; gap:10px;">
          <button type="button" class="btn-upload-choice" onclick="this.closest('.modal-overlay-manga').remove()">
            Entendido
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const copyBtn = modal.querySelector('.terminal-copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        const cmd = copyBtn.getAttribute('data-cmd');
        navigator.clipboard.writeText(cmd).then(() => {
          copyBtn.textContent = '¡Copiado!';
          setTimeout(() => copyBtn.textContent = 'Copiar', 2000);
        });
      });
    }
  }

  // Extraer nombre limpio y unificado de la serie (ej: 'Naruto 01', 'Naruto v02', 'Naruto - Tomo 3' -> 'Naruto')
  function getSeriesKey(title) {
    if (!title) return 'Manga';
    let clean = String(title).trim();

    // 1. Quitar tags de scanlation/edición al inicio o final: [ScanGroup], (Digital), [1080p], etc.
    clean = clean.replace(/^\[[^\]]+\]\s*/g, '');
    clean = clean.replace(/\s*\[(?:digital|official|scan|raw|jp|esp|español|eng|english|c2c|1080p|720p)[^\]]*\]/gi, '');
    clean = clean.replace(/\s*\((?:digital|official|scan|raw|jp|esp|español|eng|english|c2c)[^\)]*\)/gi, '');

    // 2. Quitar extensiones si estuvieran presentes
    clean = clean.replace(/\.(cbz|zip|pdf|cbr|rar)$/i, '');

    // 3. Quitar patrones con palabras de volumen/capítulo: 'vol. 1', 'v01', 'tomo 2', 'volume 3', 'ch. 4', 'cap 5', etc.
    clean = clean.replace(/[-_–—]\s*(?:tomo|volumen|volume|vol|v|ch|cap|chapter|capitulo)\.?\s*#?\d+/gi, '');
    clean = clean.replace(/\b(?:tomo|volumen|volume|vol|v|ch|cap|chapter|capitulo)\.?\s*#?\d+\b/gi, '');

    // 4. Quitar números entre corchetes o paréntesis: [01], (01), [#01], (v01)
    clean = clean.replace(/\[\s*(?:tomo|vol|volume|v)?\.?\s*#?\d+\s*\]/gi, '');
    clean = clean.replace(/\(\s*(?:tomo|vol|volume|v)?\.?\s*#?\d+\s*\)/gi, '');

    // 5. Quitar números sueltos precedidos de guion, guion bajo o espacio al final (ej: 'Naruto - 01', 'Naruto_01', 'Naruto 01')
    clean = clean.replace(/[-_–—]\s*#?\d+\s*$/g, '');
    clean = clean.replace(/\s+#?\d+\s*$/g, '');

    // 6. Limpiar separadores sobrantes al final
    clean = clean.replace(/[-_–—\s:#]+$/g, '').trim();

    return clean || title.trim();
  }

  // Deducir etiqueta legible de volumen (ej: 'Tomo 1', 'Tomo 2') para ordenar y mostrar
  function extractVolumeLabel(manga) {
    if (!manga) return 'Tomo 1';
    if (manga.volume && manga.volume !== 'Volumen 1' && manga.volume !== 'Tomo 1' && manga.volume !== 'Manga') {
      return manga.volume;
    }
    const title = manga.title || '';
    const match = title.match(/(?:tomo|volumen|volume|vol|v|ch|cap)\.?\s*#?(\d+)/i) ||
                  title.match(/[\[\(]\s*(?:tomo|vol|v)?\.?\s*#?(\d+)\s*[\]\)]/i) ||
                  title.match(/[-_–—\s]#?(\d+)\s*$/) ||
                  title.match(/\b#?(\d+)\b$/);
    if (match && match[1]) {
      const num = parseInt(match[1], 10);
      return `Tomo ${num}`;
    }
    return manga.volume || 'Tomo 1';
  }

  // ========================================================================
  // RENDERIZADO DE LA BIBLIOTECA PERSONAL EN LA PÁGINA (AGRUPADA POR SERIE)
  // ========================================================================
  let lastRenderedSignature = null;

  function getLibrarySignature(mangas) {
    if (!mangas || mangas.length === 0) return 'empty';
    return mangas
      .map(m => `${m.id}_${m.lastReadAt || 0}_${m.lastPageRead || 0}_${m.totalPages || 0}_${(m.coverDataUrl || '').slice(0, 30)}`)
      .sort()
      .join('|');
  }

  function renderMangasIntoDOM(mangas, force = false) {
    const grid = document.getElementById('my-mangas-grid');
    const emptyNotice = document.getElementById('empty-mangas-notice');
    if (!grid) return;

    if (!mangas || mangas.length === 0) {
      grid.querySelectorAll('.manga-card-user').forEach(c => c.remove());
      if (emptyNotice) emptyNotice.style.display = 'block';
      lastRenderedSignature = 'empty';
      return;
    }

    const signature = getLibrarySignature(mangas);
    if (!force && lastRenderedSignature === signature && grid.children.length > 0) {
      return; // El DOM ya muestra exactamente este estado, no reconstruir
    }
    lastRenderedSignature = signature;

    if (emptyNotice) emptyNotice.style.display = 'none';

    // Agrupar mangas por serie (clave insensible a mayúsculas y espacios duplicados)
    const seriesMap = new Map();
    mangas.forEach(m => {
      const seriesTitle = getSeriesKey(m.title);
      const groupKey = seriesTitle.toLowerCase().replace(/\s+/g, ' ');
      if (!seriesMap.has(groupKey)) {
        seriesMap.set(groupKey, {
          seriesTitle: seriesTitle,
          volumes: []
        });
      }
      seriesMap.get(groupKey).volumes.push(m);
    });

    // Ordenar los volúmenes dentro de cada serie
    for (const group of seriesMap.values()) {
      group.volumes.sort((a, b) => {
        const volA = extractVolumeLabel(a);
        const volB = extractVolumeLabel(b);
        return naturalSort(volA, volB) || naturalSort(a.title, b.title);
      });
    }

    // Convertir a array de series y ordenar por actividad más reciente
    const seriesList = Array.from(seriesMap.values()).map(group => {
      const { seriesTitle, volumes } = group;
      const latestActivity = Math.max(...volumes.map(v => v.lastReadAt || v.addedAt || 0));
      return {
        seriesTitle,
        volumes,
        latestActivity
      };
    });

    seriesList.sort((a, b) => b.latestActivity - a.latestActivity);

    // DocumentFragment para inserción limpia y sin parpadeos
    const fragment = document.createDocumentFragment();

    // Renderizar cada serie
    seriesList.forEach(series => {
      const { seriesTitle, volumes } = series;
      const volCount = volumes.length;
      const firstVol = volumes[0];

      // Calcular páginas totales y progreso combinado de la serie
      const totalPagesAll = volumes.reduce((acc, v) => acc + (v.totalPages || 0), 0);
      const totalPagesRead = volumes.reduce((acc, v) => acc + (v.lastPageRead || 0), 0);
      const readPct = totalPagesAll > 0 ? Math.round((totalPagesRead / totalPagesAll) * 100) : 0;

      // Texto y estado del botón según progreso
      const isAtStart = totalPagesRead === 0;
      const isComplete = readPct >= 100;
      const btnLabel = isComplete ? 'Leer de nuevo' : (isAtStart ? 'Empezar' : 'Continuar');
      const btnClass = isComplete ? 'manga-btn-read btn-continue-manga btn-completed-glow' : 'manga-btn-read btn-continue-manga';

      // Portada al frente = el tomo más recientemente leído (lastReadAt)
      // Si ninguno se ha leído aún, usar el primero de la lista
      const currentVol = volumes.reduce((best, v) =>
        (v.lastReadAt || 0) > (best.lastReadAt || 0) ? v : best
      , volumes[0]);

      // Los demás tomos van detrás, en orden de volumen pero sin el actual
      const otherVols = volumes.filter(v => v.id !== currentVol.id);
      const fallback = COVER_PLACEHOLDER;

      // Generar capas para la presentación en pila / abanico
      let stackHtml = '';
      if (volCount >= 3) {
        stackHtml = `
          <img src="${(otherVols[1] || otherVols[0] || currentVol).coverDataUrl || fallback}" alt="Tomo" class="manga-stack-layer layer-2" loading="lazy" decoding="async">
          <img src="${(otherVols[0] || currentVol).coverDataUrl || fallback}" alt="Tomo" class="manga-stack-layer layer-1" loading="lazy" decoding="async">
          <img src="${currentVol.coverDataUrl || fallback}" alt="${extractVolumeLabel(currentVol)}" class="manga-stack-layer layer-0" loading="lazy" decoding="async">
        `;
      } else if (volCount === 2) {
        stackHtml = `
          <img src="${otherVols[0].coverDataUrl || fallback}" alt="Tomo" class="manga-stack-layer layer-1" loading="lazy" decoding="async">
          <img src="${currentVol.coverDataUrl || fallback}" alt="${extractVolumeLabel(currentVol)}" class="manga-stack-layer layer-0" loading="lazy" decoding="async">
        `;
      } else {
        stackHtml = `
          <img src="${currentVol.coverDataUrl || fallback}" alt="Portada" class="manga-stack-layer layer-0" loading="lazy" decoding="async">
        `;
      }

      // Tomo objetivo para continuar
      const targetVol = currentVol || firstVol;
      const targetVolLabel = extractVolumeLabel(targetVol);

      const card = document.createElement('div');
      card.className = 'manga-card manga-card-user';
      card.setAttribute('data-title', seriesTitle.toLowerCase());

      card.innerHTML = `
        <div class="manga-stack-container" title="Haz clic en la portada para ver los tomos de ${escapeHtml(seriesTitle)}">
          ${stackHtml}
        </div>

        <div class="manga-body">
          <div class="manga-title-row">
            <h3 class="manga-card-title" title="${escapeHtml(seriesTitle)}">${escapeHtml(seriesTitle)}</h3>
            <div class="manga-card-menu-wrap">
              <button type="button" class="btn-card-menu-trigger" title="Opciones" aria-label="Opciones">⋮</button>
              <div class="manga-card-dropdown" style="display:none;">
                <button type="button" class="manga-dropdown-item btn-menu-rename"><span>✏️</span> Renombrar</button>
                <button type="button" class="manga-dropdown-item manga-dropdown-item-danger btn-menu-delete"><span>🗑️</span> Eliminar</button>
              </div>
            </div>
          </div>
          <div class="manga-rename-inline" style="display:none;">
            <input class="manga-rename-input" type="text" value="${escapeHtml(seriesTitle)}" placeholder="Nombre de la serie..." />
            <button type="button" class="manga-rename-confirm" title="Guardar">✔</button>
            <button type="button" class="manga-rename-cancel" title="Cancelar">✖</button>
          </div>

          <div class="manga-progress-section">
            <div class="manga-meta-row">
              <span class="manga-meta-label">${volCount > 1 ? 'Progreso' : `Pág. ${firstVol.lastPageRead + 1} de ${firstVol.totalPages}`}</span>
              <span class="manga-meta-pct">${readPct}%</span>
            </div>
            <div class="manga-progress-track">
              <div class="manga-progress-fill" style="width:${readPct}%;"></div>
            </div>
          </div>

          <div class="manga-card-actions">
            <button type="button" class="${btnClass}" style="width:100%;" title="${btnLabel}">
              <span>${btnLabel}</span>
            </button>
          </div>
        </div>
      `;

      // Clic en la portada apilada abre el modal de volúmenes
      const stackCover = card.querySelector('.manga-stack-container');
      const handleOpenSeries = () => openSeriesVolumesModal(seriesTitle, volumes);
      if (stackCover) {
        stackCover.addEventListener('click', handleOpenSeries);
      }

      // Menú desplegable de opciones (⋮)
      const menuTrigger = card.querySelector('.btn-card-menu-trigger');
      const menuDropdown = card.querySelector('.manga-card-dropdown');
      if (menuTrigger && menuDropdown) {
        menuTrigger.addEventListener('click', (e) => {
          e.stopPropagation();
          const isVisible = menuDropdown.style.display === 'flex';
          document.querySelectorAll('.manga-card-dropdown').forEach(d => d.style.display = 'none');
          document.querySelectorAll('.volume-card-item, .manga-card').forEach(c => {
            c.classList.remove('has-open-menu');
            c.style.zIndex = '';
          });
          if (!isVisible) {
            menuDropdown.style.display = 'flex';
            card.classList.add('has-open-menu');
            card.style.zIndex = '100';
          }
        });
      }

      // Renombrar la serie (actualiza todos sus volúmenes)
      const btnMenuRename = card.querySelector('.btn-menu-rename');
      const renameRow = card.querySelector('.manga-rename-inline');
      const renameInput = card.querySelector('.manga-rename-input');
      const renameConfirm = card.querySelector('.manga-rename-confirm');
      const renameCancel = card.querySelector('.manga-rename-cancel');
      const titleH3 = card.querySelector('.manga-card-title');

      const openRenameUI = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        if (menuDropdown) menuDropdown.style.display = 'none';
        renameInput.value = titleH3.textContent;
        renameRow.style.display = 'flex';
        titleH3.parentElement.style.display = 'none';
        renameInput.focus();
        renameInput.select();
      };
      const closeRenameUI = () => {
        renameRow.style.display = 'none';
        titleH3.parentElement.style.display = 'flex';
      };
      const applyRename = async () => {
        const newName = renameInput.value.trim();
        if (!newName || newName === titleH3.textContent) { closeRenameUI(); return; }
        // Actualizar todos los tomos de la serie en DB
        await Promise.all(volumes.map(v => renameMangaInDB(v.id, newName, v.volume)));
        closeRenameUI();
        renderMyMangasGrid(true);
        if (typeof mostrarToast === 'function') mostrarToast('✏️ Serie renombrada');
      };

      if (btnMenuRename) btnMenuRename.addEventListener('click', openRenameUI);
      if (renameConfirm) renameConfirm.addEventListener('click', (e) => { e.stopPropagation(); applyRename(); });
      if (renameCancel) renameCancel.addEventListener('click', (e) => { e.stopPropagation(); closeRenameUI(); });
      if (renameInput) {
        renameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); applyRename(); }
          if (e.key === 'Escape') { e.preventDefault(); closeRenameUI(); }
          e.stopPropagation();
        });
        renameInput.addEventListener('blur', () => setTimeout(closeRenameUI, 150));
      }

      // Eliminar toda la serie o sus tomos desde el menú desplegable
      const btnMenuDelete = card.querySelector('.btn-menu-delete');
      if (btnMenuDelete) {
        btnMenuDelete.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (menuDropdown) menuDropdown.style.display = 'none';
          const confirmMsg = volCount > 1 
            ? `¿Eliminar la serie "${seriesTitle}" y sus ${volCount} volúmenes de tu biblioteca?`
            : `¿Eliminar "${seriesTitle}" de tu biblioteca?`;

          if (confirm(confirmMsg)) {
            for (const v of volumes) {
              await deleteMangaFromDB(v.id);
            }
            renderMyMangasGrid(true);
            if (typeof mostrarToast === 'function') mostrarToast('🗑️ Manga eliminado de la biblioteca');
          }
        });
      }

      // Botón principal: abre directamente el último manga leído para continuar la lectura
      const btnContinue = card.querySelector('.btn-continue-manga');
      if (btnContinue) {
        btnContinue.addEventListener('click', (e) => {
          e.stopPropagation();
          launchMangaFromDB(targetVol.id, { volumes });
        });
      }

      fragment.appendChild(card);
    });

    grid.innerHTML = '';
    grid.appendChild(fragment);

    // Re-aplicar filtro si hay búsqueda activa
    const searchInput = document.getElementById('input-search-library');
    if (searchInput && searchInput.value.trim()) {
      const term = searchInput.value.trim().toLowerCase();
      grid.querySelectorAll('.manga-card-user').forEach(c => {
        const title = (c.getAttribute('data-title') || '').toLowerCase();
        c.style.display = (!term || title.includes(term)) ? 'flex' : 'none';
      });
    }
  }

  async function renderMyMangasGrid(force = false) {
    const grid = document.getElementById('my-mangas-grid');
    if (!grid) return;

    // 1. PASO INSTANTÁNEO (0 ms): Solo renderizar de inmediato si la caché contiene portadas reales válidas
    const cached = getCachedLibrary();
    if (cached && cached.length > 0 && cached.every(m => m.coverDataUrl && m.coverDataUrl.startsWith('data:image/'))) {
      renderMangasIntoDOM(cached, force);
    }

    // 2. PASO EN SEGUNDO PLANO (Ultra-rápido): Sincronizar con IndexedDB (mangas_meta)
    try {
      const mangas = await getAllMangasFromDB();
      renderMangasIntoDOM(mangas, force);
    } catch (err) {
      console.warn('Error al actualizar biblioteca desde IndexedDB:', err);
    }
  }

  // Cerrar y restaurar todos los menús desplegables de tarjetas (⋮)
  function closeAllCardDropdowns() {
    document.querySelectorAll('.manga-card-dropdown').forEach(d => {
      d.style.display = 'none';
      if (d._originalWrap && d.parentElement !== d._originalWrap) {
        d._originalWrap.appendChild(d);
      }
      d.style.position = '';
      d.style.top = '';
      d.style.bottom = '';
      d.style.left = '';
      d.style.right = '';
      d.style.zIndex = '';
    });
    document.querySelectorAll('.volume-card-item, .manga-card').forEach(c => {
      c.classList.remove('has-open-menu');
      c.style.zIndex = '';
    });
  }

  // ========================================================================
  // MODAL DE SELECCIÓN DE VOLÚMENES / TOMOS DE UNA SERIE
  // ========================================================================
  function openSeriesVolumesModal(seriesTitle, volumes) {
    const modal = document.getElementById('modal-select-volume');
    const titleEl = document.getElementById('modal-series-title');
    const countEl = document.getElementById('modal-series-count');
    const gridEl = document.getElementById('series-volumes-grid');
    const btnClose = document.getElementById('btn-close-volume-modal');

    if (!modal || !gridEl) return;

    if (titleEl) titleEl.innerHTML = `<span>📚</span> ${escapeHtml(seriesTitle)}`;
    if (countEl) countEl.textContent = `${volumes.length} ${volumes.length === 1 ? 'volumen disponible' : 'volúmenes disponibles'}`;

    gridEl.innerHTML = '';

    volumes.forEach(vol => {
      const volCard = document.createElement('div');
      volCard.className = 'volume-card-item';

      const readPct = vol.totalPages > 0 
        ? Math.round(((vol.lastPageRead + 1) / vol.totalPages) * 100) 
        : 0;

      // Texto y estado del botón según progreso del volumen
      const volIsAtStart = vol.lastPageRead === 0;
      const volIsComplete = readPct >= 100;
      const volBtnLabel = volIsComplete ? 'Leer de nuevo' : (volIsAtStart ? 'Empezar' : 'Continuar');
      const volBtnClass = volIsComplete ? 'manga-btn-read btn-read-volume btn-completed-glow' : 'manga-btn-read btn-read-volume';

      volCard.innerHTML = `
        <div class="volume-thumb-wrap" title="Cambiar portada de este volumen">
          <img src="${escapeHtml(sanitizeCoverUrl(vol.coverDataUrl))}" alt="${escapeHtml(extractVolumeLabel(vol))}" class="volume-thumb" loading="lazy" decoding="async">
          <button class="btn-cover-thumb-overlay" title="Cambiar portada">📷</button>
        </div>
        <div class="volume-body">
          <div class="volume-title-row">
            <h4 class="volume-title" title="${escapeHtml(extractVolumeLabel(vol))}">${escapeHtml(extractVolumeLabel(vol))}</h4>
            <div class="manga-card-menu-wrap">
              <button type="button" class="btn-card-menu-trigger" title="Opciones" aria-label="Opciones">⋮</button>
              <div class="manga-card-dropdown" style="display:none;">
                <button type="button" class="manga-dropdown-item btn-vol-menu-rename"><span>✏️</span> Renombrar</button>
                ${vol.hasOcr ? `
                  <button type="button" class="manga-dropdown-item btn-vol-menu-download-mokuro"><span>📥</span> Descargar .mokuro</button>
                  <button type="button" class="manga-dropdown-item btn-vol-menu-attach-mokuro"><span>📎</span> Reemplazar .mokuro</button>
                ` : `
                  <button type="button" class="manga-dropdown-item btn-vol-menu-attach-mokuro"><span>📎</span> Vincular .mokuro</button>
                  <button type="button" class="manga-dropdown-item btn-vol-menu-gen-mokuro"><span>⚡</span> Guía OCR</button>
                `}
                <button type="button" class="manga-dropdown-item manga-dropdown-item-danger btn-vol-menu-delete"><span>🗑️</span> Eliminar tomo</button>
              </div>
            </div>
          </div>
          <div class="volume-rename-inline" style="display:none;">
            <input class="manga-rename-input" type="text" value="${escapeHtml(vol.volume || vol.title || '')}" placeholder="Nombre del tomo..." />
            <button type="button" class="volume-rename-confirm" title="Guardar">✔</button>
            <button type="button" class="volume-rename-cancel" title="Cancelar">✖</button>
          </div>
          <span class="volume-meta">Progreso: Pág. ${vol.lastPageRead + 1} de ${vol.totalPages} (${readPct}%)</span>

          <div style="height:5px; background:rgba(0,0,0,0.1); border-radius:3px; overflow:hidden; margin-bottom:12px;">
            <div style="height:100%; width:${readPct}%; background:var(--azulNa, #13a2ce); border-radius:3px;"></div>
          </div>

          <div style="display:flex; width:100%; margin-top:auto;">
            <button type="button" class="${volBtnClass}" style="width:100%;" title="${volBtnLabel}">
              <span>${volBtnLabel}</span>
            </button>
          </div>
        </div>
      `;

      // Menú desplegable de opciones (⋮)
      const menuTrigger = volCard.querySelector('.btn-card-menu-trigger');
      const menuDropdown = volCard.querySelector('.manga-card-dropdown');

      const closeMenu = () => {
        closeAllCardDropdowns();
      };

      if (menuTrigger && menuDropdown) {
        menuTrigger.addEventListener('click', (e) => {
          e.stopPropagation();
          const isVisible = menuDropdown.style.display === 'flex';
          closeAllCardDropdowns();
          if (!isVisible) {
            const rect = menuTrigger.getBoundingClientRect();
            if (!menuDropdown._originalWrap) {
              menuDropdown._originalWrap = menuDropdown.parentElement;
            }
            // Mover temporalmente a document.body para evitar cortes por overflow o z-index del modal
            document.body.appendChild(menuDropdown);
            menuDropdown.style.position = 'fixed';
            menuDropdown.style.zIndex = '100080';
            menuDropdown.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
            menuDropdown.style.left = 'auto';
            menuDropdown.style.display = 'flex';

            const dropH = menuDropdown.offsetHeight || 175;
            if (rect.bottom + 6 + dropH > window.innerHeight - 10) {
              menuDropdown.style.top = 'auto';
              menuDropdown.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 6)}px`;
            } else {
              menuDropdown.style.top = `${rect.bottom + 6}px`;
              menuDropdown.style.bottom = 'auto';
            }

            volCard.classList.add('has-open-menu');
            volCard.style.zIndex = '100';
          }
        });
      }

      // Evento cambiar portada de este tomo específico desde el botón de cámara
      const handleVolCoverChange = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        closeMenu();
        promptChangeCover(vol.id, (newDataUrl) => {
          vol.coverDataUrl = newDataUrl;
          const imgThumb = volCard.querySelector('.volume-thumb');
          if (imgThumb) imgThumb.src = newDataUrl;
          renderMyMangasGrid();
        });
      };

      const btnCamera = volCard.querySelector('.btn-cover-thumb-overlay');
      if (btnCamera) btnCamera.addEventListener('click', handleVolCoverChange);

      // Clic en la portada → abrir el manga directamente
      const thumbWrap = volCard.querySelector('.volume-thumb-wrap');
      if (thumbWrap) {
        thumbWrap.style.cursor = 'pointer';
        thumbWrap.title = 'Clic para leer este volumen';
        thumbWrap.addEventListener('click', (e) => {
          // Si el clic fue en el botón de cámara, no abrir el lector
          if (e.target.closest('.btn-cover-thumb-overlay')) return;
          modal.classList.remove('active');
          launchMangaFromDB(vol.id, { volumes });
        });
      }

      // Renombrar este tomo desde el menú desplegable
      const btnRenameVol = volCard.querySelector('.btn-vol-menu-rename');
      const volRenameRow = volCard.querySelector('.volume-rename-inline');
      const volRenameInput = volCard.querySelector('.manga-rename-input');
      const volRenameConfirm = volCard.querySelector('.volume-rename-confirm');
      const volRenameCancel = volCard.querySelector('.volume-rename-cancel');
      const volTitleEl = volCard.querySelector('.volume-title');
      const volTitleRow = volCard.querySelector('.volume-title-row');

      const openVolRenameUI = (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        closeMenu();
        volRenameInput.value = vol.volume || vol.title || '';
        volRenameRow.style.display = 'flex';
        volTitleRow.style.display = 'none';
        volRenameInput.focus();
        volRenameInput.select();
      };
      const closeVolRenameUI = () => {
        volRenameRow.style.display = 'none';
        volTitleRow.style.display = 'flex';
      };
      const applyVolRename = async () => {
        const newVolName = volRenameInput.value.trim();
        if (!newVolName) { closeVolRenameUI(); return; }
        await renameMangaInDB(vol.id, vol.title, newVolName);
        vol.volume = newVolName;
        if (volTitleEl) volTitleEl.textContent = newVolName;
        closeVolRenameUI();
        renderMyMangasGrid(true);
        if (typeof mostrarToast === 'function') mostrarToast('✏️ Tomo renombrado');
      };

      if (btnRenameVol) btnRenameVol.addEventListener('click', openVolRenameUI);
      if (volRenameConfirm) volRenameConfirm.addEventListener('click', (e) => { e.stopPropagation(); applyVolRename(); });
      if (volRenameCancel) volRenameCancel.addEventListener('click', (e) => { e.stopPropagation(); closeVolRenameUI(); });
      if (volRenameInput) {
        volRenameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); applyVolRename(); }
          if (e.key === 'Escape') { e.preventDefault(); closeVolRenameUI(); }
          e.stopPropagation();
        });
        volRenameInput.addEventListener('blur', () => setTimeout(closeVolRenameUI, 150));
      }

      // Evento leer este volumen específico
      const btnRead = volCard.querySelector('.btn-read-volume');
      btnRead.addEventListener('click', () => {
        modal.classList.remove('active');
        launchMangaFromDB(vol.id, { volumes });
      });

      // Evento descargar mokuro modificado de este tomo (desde el menú)
      const btnDownMokuro = volCard.querySelector('.btn-vol-menu-download-mokuro');
      if (btnDownMokuro) {
        btnDownMokuro.addEventListener('click', (e) => {
          e.stopPropagation();
          closeMenu();
          downloadMangaMokuro(vol.id);
        });
      }

      // Evento vincular o reemplazar mokuro a este tomo (desde el menú)
      const btnAttach = volCard.querySelector('.btn-vol-menu-attach-mokuro');
      if (btnAttach) {
        btnAttach.addEventListener('click', (e) => {
          e.stopPropagation();
          closeMenu();
          const inputAttach = document.getElementById('input-attach-mokuro');
          if (inputAttach) {
            inputAttach.onchange = async (ev) => {
              const file = ev.target.files[0];
              if (file) {
                await attachMokuroToManga(vol.id, file);
                modal.classList.remove('active');
                renderMyMangasGrid();
              }
              inputAttach.value = '';
            };
            inputAttach.click();
          }
        });
      }

      // Evento de ayuda mokuro (desde el menú)
      const btnGen = volCard.querySelector('.btn-vol-menu-gen-mokuro');
      if (btnGen) {
        btnGen.addEventListener('click', (e) => {
          e.stopPropagation();
          closeMenu();
          showGenerateMokuroModal(vol.title);
        });
      }

      // Evento eliminar tomo individual desde el menú desplegable
      const btnDelVol = volCard.querySelector('.btn-vol-menu-delete');
      if (btnDelVol) {
        btnDelVol.addEventListener('click', async (e) => {
          e.stopPropagation();
          closeMenu();
          if (confirm(`¿Eliminar "${vol.volume || vol.title}" de tu biblioteca?`)) {
            await deleteMangaFromDB(vol.id);
            const updatedVolumes = volumes.filter(v => v.id !== vol.id);
            if (updatedVolumes.length > 0) {
              openSeriesVolumesModal(seriesTitle, updatedVolumes);
            } else {
              modal.classList.remove('active');
            }
            renderMyMangasGrid();
            if (typeof mostrarToast === 'function') mostrarToast('🗑️ Volumen eliminado');
          }
        });
      }

      gridEl.appendChild(volCard);
    });

    modal.classList.add('active');

    // Scroll vertical del mouse → scroll horizontal en la fila de volúmenes
    if (!gridEl._wheelBound) {
      gridEl._wheelBound = true;
      gridEl.addEventListener('wheel', function(e) {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          gridEl.scrollLeft += e.deltaY * 3;
        }
      }, { passive: false });
      gridEl.addEventListener('scroll', closeAllCardDropdowns, { passive: true });
    }

    if (btnClose) {
      btnClose.onclick = () => {
        closeAllCardDropdowns();
        modal.classList.remove('active');
      };
    }
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function(m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }

  function sanitizeCoverUrl(url) {
    if (!url || typeof url !== 'string') return COVER_PLACEHOLDER;
    const trimmed = url.trim();
    if (trimmed === COVER_PLACEHOLDER) return COVER_PLACEHOLDER;
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('data:image/') && !lower.startsWith('data:image/svg+xml')) {
      return trimmed;
    }
    if (lower.startsWith('blob:')) {
      return trimmed;
    }
    return COVER_PLACEHOLDER;
  }

  // ========================================================================
  // INICIALIZACIÓN DE MODAL DE CARGA UNIFICADO (CBZ, ZIP, CARPETA)
  // ========================================================================
  let initialRenderTriggered = false;
  function triggerInitialRender() {
    if (initialRenderTriggered) return;
    if (document.getElementById('my-mangas-grid')) {
      initialRenderTriggered = true;
      renderMyMangasGrid();
    }
  }

  // Renderizado instantáneo (0ms) en cuanto el script es cargado
  triggerInitialRender();

  // ========================================================================
  // SINCRONIZACIÓN E IMPORTACIÓN REMOTA POR ENLACE O SERVIDOR EXTERNO
  // ========================================================================

  let pendingRemoteImport = null;
  let importedMangaRecordId = null;

  // Clave en localStorage para sitios/fuentes autorizados manualmente por el usuario
  const TRUSTED_SOURCES_STORAGE_KEY = 'torii_trusted_sources';

  function getTrustedSources() {
    try {
      const raw = localStorage.getItem(TRUSTED_SOURCES_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function saveTrustedSources(sources) {
    try {
      localStorage.setItem(TRUSTED_SOURCES_STORAGE_KEY, JSON.stringify(sources));
    } catch (e) {}
  }

  function extractDomain(urlOrDomain) {
    if (!urlOrDomain) return '';
    try {
      let str = urlOrDomain.trim();
      if (!/^https?:\/\//i.test(str)) {
        str = 'https://' + str;
      }
      const u = new URL(str);
      return u.hostname.toLowerCase();
    } catch (e) {
      return urlOrDomain.trim().toLowerCase().replace(/^(https?:\/\/)?/, '').split('/')[0];
    }
  }

  function isSourceTrusted(urlOrDomain) {
    const domain = extractDomain(urlOrDomain);
    if (!domain) return false;
    const trusted = getTrustedSources();
    return trusted.includes(domain);
  }

  function addTrustedSource(urlOrDomain) {
    const domain = extractDomain(urlOrDomain);
    if (!domain) return false;
    const trusted = getTrustedSources();
    if (!trusted.includes(domain)) {
      trusted.push(domain);
      saveTrustedSources(trusted);
      renderTrustedSourcesChips();
      return true;
    }
    return false;
  }

  function removeTrustedSource(domain) {
    let trusted = getTrustedSources();
    trusted = trusted.filter(d => d !== domain);
    saveTrustedSources(trusted);
    renderTrustedSourcesChips();
  }

  function renderTrustedSourcesChips() {
    const container = document.getElementById('trusted-sources-chips-container');
    if (!container) return;
    const trusted = getTrustedSources();
    if (trusted.length === 0) {
      container.innerHTML = '<span style="font-size:0.78rem; color:#9ca3af; font-style:italic;">No hay páginas autorizadas todavía. Añade una arriba o autorízala al importar.</span>';
      return;
    }
    container.innerHTML = trusted.map(d => `
      <span class="trusted-source-chip">
        <span>🌐 ${escapeHtml(d)}</span>
        <span class="trusted-source-chip-del" onclick="window.ToriiRemoveTrustedSource('${escapeHtml(d)}')">&times;</span>
      </span>
    `).join('');
  }
  window.ToriiRemoveTrustedSource = removeTrustedSource;

  function sanitizeHttpUrl(rawUrl, baseHref = null) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const u = baseHref ? new URL(rawUrl.trim(), baseHref) : new URL(rawUrl.trim());
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.href;
      }
    } catch (e) {}
    return '';
  }

  function truncateLabel(str, maxLen = 120) {
    if (!str || typeof str !== 'string') return '';
    const trimmed = str.trim();
    return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
  }

  function unwrapProxyUrl(url) {
    if (!url || typeof url !== 'string') return '';
    if (url.startsWith('/api/proxy')) {
      try {
        const u = new URL(url, window.location.href);
        if (u.searchParams.has('url')) {
          return sanitizeHttpUrl(u.searchParams.get('url'));
        }
      } catch (e) {}
    }
    return sanitizeHttpUrl(url);
  }

  // Extrae parámetros de importación desde query string (?cbz=...) o hash (#/upload?cbz=...)
  function getRemoteImportParams() {
    const search = window.location.search || '';
    const hash = window.location.hash || '';

    let params = new URLSearchParams();

    // Caso 1: /#/upload?cbz=...&manifest=... (estilo de hash con query)
    if (hash.includes('?')) {
      const q = hash.substring(hash.indexOf('?') + 1);
      params = new URLSearchParams(q);
    } else if (hash.startsWith('#') && hash.includes('=')) {
      // Caso 2: #cbz=...&ocr=... (estilo hash simple)
      params = new URLSearchParams(hash.substring(1));
    }

    // Si no había en el hash o faltan parámetros, complementar con window.location.search
    if (search) {
      const sParams = new URLSearchParams(search);
      for (const [k, v] of sParams.entries()) {
        if (!params.has(k)) {
          params.set(k, v);
        }
      }
    }

    const rawCbz = params.get('cbz') || params.get('archive') || params.get('file');
    const rawManifest = params.get('manifest');
    const rawOcr = params.get('ocr');
    const rawCover = params.get('cover');
    const rawTitle = params.get('title') || params.get('series');
    const rawVolume = params.get('volume');

    const cbz = sanitizeHttpUrl(rawCbz);
    const manifest = sanitizeHttpUrl(rawManifest);
    const ocr = sanitizeHttpUrl(rawOcr);
    const cover = sanitizeHttpUrl(rawCover);
    const title = truncateLabel(rawTitle, 120);
    const volume = truncateLabel(rawVolume, 120);

    if (!cbz && !manifest) return null;

    return { cbz, manifest, ocr, cover, title, volume, rawCover: rawCover || '' };
  }

  // Convierte URLs externas con restricciones CORS al túnel proxy universal de la app (/api/proxy?url=...)
  function resolveProxiedUrl(targetUrl) {
    if (!targetUrl) return '';
    try {
      if (targetUrl.startsWith('/api/proxy') || targetUrl.startsWith('blob:') || targetUrl.startsWith('data:')) {
        return targetUrl;
      }
      const urlObj = new URL(targetUrl, window.location.href);
      // Si la URL es externa (distinto origen a la app), canalizar a través del proxy universal
      if (urlObj.origin !== window.location.origin && ['http:', 'https:'].includes(urlObj.protocol)) {
        return `/api/proxy?url=${encodeURIComponent(urlObj.href)}`;
      }
      return targetUrl;
    } catch (e) {
      return targetUrl;
    }
  }

  const PROXY_ERROR_STATUSES = [403, 413, 415, 502, 504];

  async function extractProxyErrorMessage(res) {
    if (PROXY_ERROR_STATUSES.includes(res.status)) {
      try {
        const data = await res.clone().json();
        if (data && typeof data.error === 'string' && data.error.trim()) {
          return data.error.trim();
        }
      } catch (e) {}
    }
    return `Error HTTP ${res.status} (${res.statusText || 'Error'}) al descargar el archivo.`;
  }

  // Para URLs externas intenta primero fetch directo; si falla por red/CORS, reintenta por /api/proxy?url=
  async function fetchWithFallback(url, options = {}) {
    const rawUrl = unwrapProxyUrl(url) || url;
    const parsed = (() => {
      try {
        return new URL(rawUrl, window.location.href);
      } catch (e) {
        return null;
      }
    })();

    const isExternal = parsed && parsed.origin !== window.location.origin && ['http:', 'https:'].includes(parsed.protocol);

    if (!isExternal) {
      const directSameOrigin = await fetch(rawUrl, options);
      if (!directSameOrigin.ok) {
        throw new Error(await extractProxyErrorMessage(directSameOrigin));
      }
      return directSameOrigin;
    }

    try {
      const directRes = await fetch(parsed.href, options);
      if (directRes.ok) {
        return directRes;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw err;
      }
    }

    const proxyUrl = `/api/proxy?url=${encodeURIComponent(parsed.href)}`;
    const proxyRes = await fetch(proxyUrl, options);
    if (!proxyRes.ok) {
      throw new Error(await extractProxyErrorMessage(proxyRes));
    }
    return proxyRes;
  }

  // Descarga un archivo con seguimiento de progreso real mediante ReadableStream
  async function downloadRemoteFileWithProgress(url, progressCb, signal = null) {
    const fetchOpts = signal ? { signal } : {};
    const response = await fetchWithFallback(url, fetchOpts);
    if (!response.ok) {
      throw new Error(await extractProxyErrorMessage(response));
    }

    const contentLength = response.headers.get('content-length');
    const totalBytes = contentLength ? parseInt(contentLength, 10) : 0;
    let loadedBytes = 0;

    if (!response.body || !response.body.getReader) {
      const blob = await response.blob();
      if (progressCb) progressCb(blob.size, blob.size);
      return blob;
    }

    const reader = response.body.getReader();
    const chunks = [];

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loadedBytes += value.length;
      if (progressCb) {
        progressCb(loadedBytes, totalBytes);
      }
    }

    return new Blob(chunks, { type: 'application/octet-stream' });
  }

  let activeRemoteDownloadController = null;

  function showDownloadToastWithCancel(hostLabel, onCancel) {
    removeDownloadToast();
    const toast = document.createElement('div');
    toast.id = 'torii-download-cancel-toast';
    toast.style.cssText = 'position:fixed; bottom:20px; left:20px; z-index:10050; background:#111827; color:#f9fafb; padding:10px 14px; border-radius:10px; box-shadow:0 8px 24px rgba(0,0,0,0.28); display:flex; align-items:center; gap:12px; font-size:0.85rem; max-width:90vw;';

    const textSpan = document.createElement('span');
    textSpan.textContent = `📥 Descargando desde ${hostLabel || 'servidor externo'}`;

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancelar';
    cancelBtn.style.cssText = 'background:#ef4444; color:#fff; border:none; border-radius:6px; padding:4px 10px; font-size:0.78rem; font-weight:600; cursor:pointer;';
    cancelBtn.onclick = () => {
      if (typeof onCancel === 'function') onCancel();
    };

    toast.appendChild(textSpan);
    toast.appendChild(cancelBtn);
    document.body.appendChild(toast);
  }

  function removeDownloadToast() {
    const existing = document.getElementById('torii-download-cancel-toast');
    if (existing) existing.remove();
  }

  // Detecta y prepara el modal de importación remota si hay parámetros en la URL
  async function checkAndHandleRemoteImport(explicitParams = null) {
    const params = explicitParams || getRemoteImportParams();
    if (!params) return;

    const modalRemote = document.getElementById('modal-import-remote-manga');
    if (!modalRemote) return;

    const seriesTitleEl = document.getElementById('remote-import-series-title');
    const volumeTitleEl = document.getElementById('remote-import-volume-title');
    const hostInfoEl = document.getElementById('remote-import-host-info');
    const fileSizeEl = document.getElementById('remote-import-file-size');
    const coverImgEl = document.getElementById('remote-import-cover-img');
    const coverPlaceholderEl = document.getElementById('remote-import-cover-placeholder');
    const progressWrap = document.getElementById('remote-import-progress-wrap');
    const actionsRow = document.getElementById('remote-import-actions-row');
    const successRow = document.getElementById('remote-import-success-row');

    // Resetear estados visuales
    const btnConfirm = document.getElementById('btn-confirm-remote-import');
    const btnCancel = document.getElementById('btn-cancel-remote-import');
    const authBox = document.getElementById('remote-import-auth-box');
    const authDomainEl = document.getElementById('remote-import-origin-domain');
    const btnAuthAndDownload = document.getElementById('btn-auth-and-download');
    const btnAuthReject = document.getElementById('btn-auth-reject');

    if (btnConfirm) btnConfirm.disabled = false;
    if (btnCancel) btnCancel.style.display = 'inline-block';
    if (progressWrap) progressWrap.style.display = 'none';
    if (successRow) successRow.style.display = 'none';

    if (coverImgEl) {
      coverImgEl.src = '';
      coverImgEl.style.display = 'none';
      delete coverImgEl.dataset.proxyRetried;
    }
    if (coverPlaceholderEl) coverPlaceholderEl.style.display = 'block';

    let seriesName = truncateLabel(params.title, 120) || 'Manga';
    let volumeName = truncateLabel(params.volume, 120) || 'Volumen 1';
    let cbzUrl = params.cbz ? sanitizeHttpUrl(params.cbz) : '';
    let ocrUrl = params.ocr ? sanitizeHttpUrl(params.ocr) : '';
    let coverUrl = params.cover ? sanitizeHttpUrl(params.cover) : '';
    if (!coverUrl && params.rawCover && params.manifest) {
      try {
        const baseOrigin = new URL(params.manifest).origin;
        coverUrl = sanitizeHttpUrl(`${baseOrigin}/catalog/api/cover?path=${encodeURIComponent(params.rawCover)}`);
      } catch (e) {}
    }
    let expectedSize = 0;
    let manifestData = null;

    // Mostrar modal preliminarmente
    if (seriesTitleEl) seriesTitleEl.textContent = 'Consultando información del enlace...';
    if (volumeTitleEl) volumeTitleEl.textContent = 'Por favor espera un momento';
    if (hostInfoEl) hostInfoEl.textContent = 'Archivo alojado en: calculando...';
    if (fileSizeEl) fileSizeEl.textContent = 'Calculando tamaño...';
    modalRemote.classList.add('active');

    // Si viene manifestUrl, consultar la fuente para obtener metadatos y enlaces directos
    if (params.manifest) {
      try {
        const mRes = await fetchWithFallback(params.manifest);
        if (mRes.ok) {
          manifestData = await mRes.json();
          let baseOrigin = '';
          try {
            baseOrigin = new URL(params.manifest).origin;
          } catch (e) {}

          if (manifestData.series) seriesName = truncateLabel(String(manifestData.series), 120) || seriesName;
          if (manifestData.volume) volumeName = truncateLabel(String(manifestData.volume), 120) || volumeName;
          if (manifestData.archive && manifestData.archive.url) {
            const fullArchiveUrl = baseOrigin ? new URL(manifestData.archive.url, baseOrigin).href : manifestData.archive.url;
            const validCbz = sanitizeHttpUrl(fullArchiveUrl);
            if (validCbz) {
              cbzUrl = validCbz;
              if (manifestData.archive.size) expectedSize = manifestData.archive.size;
            }
          }
          if (manifestData.ocr && manifestData.ocr.url) {
            const fullOcrUrl = baseOrigin ? new URL(manifestData.ocr.url, baseOrigin).href : manifestData.ocr.url;
            const validOcr = sanitizeHttpUrl(fullOcrUrl);
            if (validOcr) ocrUrl = validOcr;
          }
          if (manifestData.cover && manifestData.cover.url) {
            const fullCoverUrl = baseOrigin ? new URL(manifestData.cover.url, baseOrigin).href : manifestData.cover.url;
            const validCover = sanitizeHttpUrl(fullCoverUrl);
            if (validCover) coverUrl = validCover;
          }
        }
      } catch (mErr) {
        console.warn('[ToriiManga] Error obteniendo manifest remoto:', mErr);
      }
    }

    // Deducir nombres si no vinieron en el manifest
    if (seriesName === 'Manga' && cbzUrl) {
      try {
        const urlObj = new URL(cbzUrl);
        const parts = urlObj.pathname.split('/').filter(Boolean);
        const filename = truncateLabel(decodeURIComponent(parts.pop() || '').replace(/\.cbz$/i, ''), 120);
        if (parts.length > 0) {
          const possibleSeries = truncateLabel(decodeURIComponent(parts.pop() || ''), 120);
          if (possibleSeries && possibleSeries !== 'api' && possibleSeries !== 'static' && possibleSeries !== 'manga') {
            seriesName = possibleSeries;
            volumeName = filename;
          } else if (filename) {
            seriesName = filename;
          }
        } else if (filename) {
          seriesName = filename;
        }
      } catch (e) {}
    }

    // Calcular el host real exclusivamente desde cbzUrl (o fallback vacío si no existe)
    let cbzHost = '';
    if (cbzUrl) {
      try {
        cbzHost = new URL(cbzUrl).hostname.toLowerCase();
      } catch (e) {}
    }

    if (hostInfoEl) {
      hostInfoEl.textContent = `Archivo alojado en: ${cbzHost || 'desconocido'}`;
    }

    // Comprobar autorización de fuente externa usando exclusivamente el hostname de cbzUrl
    const isTrusted = !cbzHost || isSourceTrusted(cbzHost);

    if (authBox) {
      if (isTrusted) {
        authBox.style.display = 'none';
        if (actionsRow) actionsRow.style.display = 'flex';
      } else {
        authBox.style.display = 'block';
        if (authDomainEl) authDomainEl.textContent = cbzHost;
        if (actionsRow) actionsRow.style.display = 'none';

        if (btnAuthAndDownload) {
          btnAuthAndDownload.onclick = () => {
            addTrustedSource(cbzHost);
            authBox.style.display = 'none';
            if (actionsRow) actionsRow.style.display = 'flex';
            startRemoteImportProcess();
          };
        }
        if (btnAuthReject) {
          btnAuthReject.onclick = () => {
            if (modalRemote) modalRemote.classList.remove('active', 'is-minimized');
            if (window.history && window.history.replaceState) {
              const cleanUrl = window.location.protocol + '//' + window.location.host + window.location.pathname;
              window.history.replaceState({}, document.title, cleanUrl);
            }
          };
        }
      }
    } else {
      if (actionsRow) actionsRow.style.display = 'flex';
    }

    if (seriesTitleEl) seriesTitleEl.textContent = seriesName;
    if (volumeTitleEl) volumeTitleEl.textContent = volumeName;
    if (fileSizeEl) {
      if (expectedSize > 0) {
        fileSizeEl.textContent = `Tamaño estimado: ${(expectedSize / (1024 * 1024)).toFixed(1)} MB`;
      } else {
        fileSizeEl.textContent = 'Listo para descargar';
      }
    }

    // Sincronizar pill minimizada
    const pillTitle = document.getElementById('docked-pill-title');
    const pillStatus = document.getElementById('docked-pill-status');
    const pillIcon = document.getElementById('docked-pill-icon');
    const pillWrap = document.getElementById('remote-import-minimized-pill');
    if (pillTitle) pillTitle.textContent = seriesName;
    if (pillStatus) pillStatus.textContent = 'Listo';
    if (pillIcon) pillIcon.textContent = '📥';
    if (pillWrap) pillWrap.classList.remove('is-downloading');
    if (modalRemote) modalRemote.classList.remove('is-minimized');

    if (coverUrl && coverImgEl) {
      coverImgEl.onload = () => {
        coverImgEl.style.display = 'block';
        if (coverPlaceholderEl) coverPlaceholderEl.style.display = 'none';
      };
      coverImgEl.onerror = () => {
        if (!coverImgEl.dataset.proxyRetried) {
          const proxiedCover = resolveProxiedUrl(coverUrl);
          if (proxiedCover && proxiedCover !== coverUrl) {
            coverImgEl.dataset.proxyRetried = '1';
            coverImgEl.src = proxiedCover;
            return;
          }
        }
        coverImgEl.style.display = 'none';
        if (coverPlaceholderEl) coverPlaceholderEl.style.display = 'block';
      };
      coverImgEl.src = coverUrl;
    }

    pendingRemoteImport = {
      seriesName,
      volumeName,
      cbzUrl,
      cbzHost,
      ocrUrl,
      coverUrl,
      expectedSize,
      manifestData
    };
  }

  // Ejecuta la descarga y el guardado en IndexedDB
  async function startRemoteImportProcess() {
    if (!pendingRemoteImport || !pendingRemoteImport.cbzUrl) {
      alert('No se encontró una URL de manga válida para descargar.');
      return;
    }

    const { seriesName, volumeName, cbzUrl, cbzHost, ocrUrl } = pendingRemoteImport;
    const hostLabel = cbzHost || (() => {
      try {
        return new URL(cbzUrl).hostname;
      } catch (e) {
        return 'servidor externo';
      }
    })();

    const btnConfirm = document.getElementById('btn-confirm-remote-import');
    const btnCancel = document.getElementById('btn-cancel-remote-import');
    const progressWrap = document.getElementById('remote-import-progress-wrap');
    const progressBar = document.getElementById('remote-import-progress-bar');
    const statusText = document.getElementById('remote-import-status-text');
    const statsText = document.getElementById('remote-import-stats-text');
    const actionsRow = document.getElementById('remote-import-actions-row');
    const successRow = document.getElementById('remote-import-success-row');

    const pillWrap = document.getElementById('remote-import-minimized-pill');
    const pillStatus = document.getElementById('docked-pill-status');
    const pillIcon = document.getElementById('docked-pill-icon');

    if (activeRemoteDownloadController) {
      activeRemoteDownloadController.abort();
    }
    const downloadController = new AbortController();
    activeRemoteDownloadController = downloadController;

    if (actionsRow) actionsRow.style.display = 'flex';
    if (btnConfirm) btnConfirm.disabled = true;
    if (btnCancel) btnCancel.style.display = 'inline-block';
    if (progressWrap) progressWrap.style.display = 'block';

    if (pillWrap) pillWrap.classList.add('is-downloading');
    if (pillIcon) pillIcon.textContent = '📥';
    if (pillStatus) pillStatus.textContent = '0%';

    showDownloadToastWithCancel(hostLabel, () => {
      downloadController.abort();
    });

    try {
      if (statusText) statusText.textContent = `Descargando desde ${hostLabel}...`;

      // 1. Descargar archivo CBZ con streaming de progreso
      const cbzBlob = await downloadRemoteFileWithProgress(cbzUrl, (loaded, total) => {
        let pct = 0;
        let text = '';
        const loadedMb = (loaded / (1024 * 1024)).toFixed(1);
        if (total > 0) {
          pct = Math.min(100, Math.round((loaded / total) * 100));
          const totalMb = (total / (1024 * 1024)).toFixed(1);
          text = `${loadedMb} MB / ${totalMb} MB (${pct}%)`;
        } else {
          pct = 50;
          text = `${loadedMb} MB descargados`;
        }
        if (progressBar) progressBar.style.width = `${pct}%`;
        if (statsText) statsText.textContent = text;
        if (pillStatus) pillStatus.textContent = `${pct}%`;
      }, downloadController.signal);

      // 2. Si hay archivo .mokuro externo especificado, descargarlo
      let mokuroJson = null;
      if (ocrUrl) {
        if (statusText) statusText.textContent = 'Obteniendo capa de texto interactivo OCR (.mokuro)...';
        if (pillStatus) pillStatus.textContent = 'OCR...';
        try {
          const ocrRes = await fetchWithFallback(ocrUrl, { signal: downloadController.signal });
          if (ocrRes.ok) {
            mokuroJson = await ocrRes.json();
          }
        } catch (errOcr) {
          if (errOcr && errOcr.name === 'AbortError') throw errOcr;
          console.warn('[ToriiManga] No se pudo obtener el .mokuro remoto externo:', errOcr);
        }
      }

      // 3. Descomprimir y almacenar en IndexedDB
      if (statusText) statusText.textContent = 'Extrayendo páginas y guardando en tu biblioteca local...';
      if (progressBar) progressBar.style.width = '92%';
      if (statsText) statsText.textContent = '92%';
      if (pillStatus) pillStatus.textContent = 'Guardando...';

      const cleanFileName = (volumeName ? `${seriesName} - ${volumeName}` : seriesName) + '.cbz';
      const cbzFile = new File([cbzBlob], cleanFileName, { type: 'application/vnd.comicbook+zip' });

      const savedRecord = await processCbzOrZipFile(cbzFile, seriesName, volumeName, (pPct, pStatus) => {
        if (progressBar) progressBar.style.width = `${Math.min(99, pPct)}%`;
        if (statusText) statusText.textContent = pStatus;
      }, mokuroJson);

      importedMangaRecordId = savedRecord ? savedRecord.id : null;

      // 4. Finalizado con éxito
      removeDownloadToast();
      if (activeRemoteDownloadController === downloadController) {
        activeRemoteDownloadController = null;
      }

      if (progressBar) progressBar.style.width = '100%';
      if (statsText) statsText.textContent = '100%';
      if (statusText) statusText.textContent = '¡Importado con éxito!';

      if (pillWrap) pillWrap.classList.remove('is-downloading');
      if (pillIcon) pillIcon.textContent = '✅';
      if (pillStatus) pillStatus.textContent = '¡Listo!';

      // Limpiar parámetros de la URL para que recargar la página no vuelva a disparar la descarga
      if (window.history && window.history.replaceState) {
        const cleanUrl = window.location.protocol + '//' + window.location.host + window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
      }

      // Actualizar la cuadrícula de la biblioteca
      renderMyMangasGrid();

      if (actionsRow) actionsRow.style.display = 'none';
      if (successRow) successRow.style.display = 'flex';

      if (typeof mostrarToast === 'function') {
        mostrarToast(`✨ ¡${seriesName} importado a tu biblioteca!`);
      }

    } catch (err) {
      removeDownloadToast();
      if (activeRemoteDownloadController === downloadController) {
        activeRemoteDownloadController = null;
      }

      if (err && err.name === 'AbortError') {
        if (statusText) statusText.textContent = 'Descarga cancelada.';
        if (progressBar) progressBar.style.width = '0%';
        if (statsText) statsText.textContent = '0%';
        if (pillWrap) pillWrap.classList.remove('is-downloading');
        if (pillIcon) pillIcon.textContent = '❌';
        if (pillStatus) pillStatus.textContent = 'Cancelado';
        if (btnConfirm) btnConfirm.disabled = false;
        if (btnCancel) btnCancel.style.display = 'inline-block';
        if (typeof mostrarToast === 'function') {
          mostrarToast('Descarga cancelada.');
        }
        return;
      }

      console.error('[ToriiManga] Error durante la importación remota:', err);
      if (statusText) statusText.textContent = 'Error: ' + err.message;
      if (pillWrap) pillWrap.classList.remove('is-downloading');
      if (pillIcon) pillIcon.textContent = '⚠️';
      if (pillStatus) pillStatus.textContent = 'Error';

      if (typeof mostrarToast === 'function') {
        mostrarToast(`⚠️ ${err.message}`);
      }

      let errorMsg = 'Ocurrió un error al importar el manga: ' + err.message;
      if (window.location.protocol === 'file:') {
        errorMsg += '\n\n💡 Nota: Al abrir el archivo con doble clic directo (protocolo file://), el navegador bloquea las descargas directas externas por política de seguridad de origen. Para usar la importación por enlace remoto, abre Nihongo no Torii desde un servidor local (ej. Live Server de VS Code o http://localhost) o desde tu hosting web.';
      }
      alert(errorMsg);
      if (btnConfirm) btnConfirm.disabled = false;
      if (btnCancel) btnCancel.style.display = 'inline-block';
    }
  }

  // Configura listeners del modal de importación remota
  function initRemoteImportUI() {
    const modalRemote = document.getElementById('modal-import-remote-manga');
    const btnMinimizeRemote = document.getElementById('btn-minimize-remote-modal');
    const pillRemote = document.getElementById('remote-import-minimized-pill');
    const btnCloseRemote = document.getElementById('btn-close-remote-modal');
    const btnCancelRemote = document.getElementById('btn-cancel-remote-import');
    const btnConfirmRemote = document.getElementById('btn-confirm-remote-import');
    const btnViewInLibrary = document.getElementById('btn-view-in-library');
    const btnOpenReader = document.getElementById('btn-open-imported-reader');

    const closeModalAndCleanUrl = () => {
      if (activeRemoteDownloadController) {
        activeRemoteDownloadController.abort();
        activeRemoteDownloadController = null;
      }
      removeDownloadToast();
      if (modalRemote) modalRemote.classList.remove('active', 'is-minimized');
      if (window.history && window.history.replaceState) {
        const cleanUrl = window.location.protocol + '//' + window.location.host + window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
      }
    };

    if (btnMinimizeRemote) {
      btnMinimizeRemote.addEventListener('click', (e) => {
        e.stopPropagation();
        if (modalRemote) modalRemote.classList.add('is-minimized');
      });
    }

    if (pillRemote) {
      pillRemote.addEventListener('click', () => {
        if (modalRemote) modalRemote.classList.remove('is-minimized');
      });
      pillRemote.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (modalRemote) modalRemote.classList.remove('is-minimized');
        }
      });
    }

    if (btnCloseRemote) btnCloseRemote.addEventListener('click', closeModalAndCleanUrl);
    if (btnCancelRemote) btnCancelRemote.addEventListener('click', closeModalAndCleanUrl);

    if (btnConfirmRemote) {
      btnConfirmRemote.addEventListener('click', startRemoteImportProcess);
    }

    if (btnViewInLibrary) {
      btnViewInLibrary.addEventListener('click', () => {
        closeModalAndCleanUrl();
        const grid = document.getElementById('my-mangas-grid');
        if (grid) grid.scrollIntoView({ behavior: 'smooth' });
      });
    }

    if (btnOpenReader) {
      btnOpenReader.addEventListener('click', () => {
        closeModalAndCleanUrl();
        if (importedMangaRecordId) {
          launchMangaFromDB(importedMangaRecordId);
        }
      });
    }

    // Tecla Escape para minimizar (o cerrar si ya está listo)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (modalImportUrl && modalImportUrl.classList.contains('active')) {
          closeImportUrlModal();
          return;
        }
        if (modalRemote && modalRemote.classList.contains('active')) {
          const progressWrap = document.getElementById('remote-import-progress-wrap');
          const isDownloading = progressWrap && progressWrap.style.display !== 'none' && (!document.getElementById('remote-import-success-row') || document.getElementById('remote-import-success-row').style.display === 'none');
          if (isDownloading) {
            // Si está descargando, Escape solo minimiza para no abortar
            modalRemote.classList.add('is-minimized');
          } else {
            closeModalAndCleanUrl();
          }
        }
      }
    });
  }

  // ========================================================================
  // CONTROLADOR GLOBAL DEL MODAL DE CONFIGURACIÓN Y BARRA COMPACTA
  // ========================================================================
  let openSettingsModal = () => {};

  function initSettingsAndNavUI() {
    const modalSettings = document.getElementById('modal-lectorii-settings');
    const btnNavSettings = document.getElementById('btn-nav-settings');
    const btnCloseSettings = document.getElementById('btn-close-settings-modal');
    const btnCloseSettingsBottom = document.getElementById('btn-close-settings-modal-bottom');
    const btnSubmitImportUrl = document.getElementById('btn-submit-import-url');
    const inputRemoteUrl = document.getElementById('input-remote-url');

    const tabBtnUrl = document.getElementById('tab-btn-url');
    const tabBtnSources = document.getElementById('tab-btn-sources');
    const panelUrl = document.getElementById('panel-settings-url');
    const panelSources = document.getElementById('panel-settings-sources');

    const closeAllSettingsModals = () => {
      if (modalSettings) modalSettings.classList.remove('active');
    };

    openSettingsModal = (tab = 'url') => {
      if (modalSettings) {
        modalSettings.classList.add('active');
        if (tab === 'sources' && tabBtnSources) {
          tabBtnSources.click();
        } else if (tabBtnUrl) {
          tabBtnUrl.click();
        }
        renderTrustedSourcesChips();
      }
    };
    window.ToriiOpenSettingsModal = openSettingsModal;

    if (btnNavSettings) {
      btnNavSettings.addEventListener('click', () => openSettingsModal('url'));
    }

    if (btnCloseSettings) btnCloseSettings.addEventListener('click', closeAllSettingsModals);
    if (btnCloseSettingsBottom) btnCloseSettingsBottom.addEventListener('click', closeAllSettingsModals);

    if (modalSettings) {
      modalSettings.addEventListener('click', (e) => {
        if (e.target === modalSettings) closeAllSettingsModals();
      });
    }

    // Tecla Escape para cerrar configuración
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modalSettings && modalSettings.classList.contains('active')) {
        closeAllSettingsModals();
      }
    });

    // Pestañas dentro del modal amplio de configuración
    if (tabBtnUrl && tabBtnSources && panelUrl && panelSources) {
      tabBtnUrl.addEventListener('click', () => {
        tabBtnUrl.classList.add('active');
        tabBtnSources.classList.remove('active');
        panelUrl.classList.add('active');
        panelSources.classList.remove('active');
        if (inputRemoteUrl) {
          setTimeout(() => inputRemoteUrl.focus(), 60);
        }
      });

      tabBtnSources.addEventListener('click', () => {
        tabBtnSources.classList.add('active');
        tabBtnUrl.classList.remove('active');
        panelSources.classList.add('active');
        panelUrl.classList.remove('active');
        renderTrustedSourcesChips();
        const inputSource = document.getElementById('input-new-trusted-source');
        if (inputSource) {
          setTimeout(() => inputSource.focus(), 60);
        }
      });
    }

    if (btnSubmitImportUrl && inputRemoteUrl) {
      const processManualUrl = () => {
        const rawUrl = (inputRemoteUrl.value || '').trim();
        if (!rawUrl) {
          alert('Por favor introduce un enlace web válido.');
          return;
        }

        closeAllSettingsModals();
        inputRemoteUrl.value = '';

        // Analizar la URL ingresada
        let params = { cbz: '', manifest: '', ocr: '', cover: '', title: '', volume: '' };
        try {
          const parsed = new URL(rawUrl);
          let searchStr = parsed.search;
          if (parsed.hash && parsed.hash.includes('?')) {
            searchStr = parsed.hash.substring(parsed.hash.indexOf('?'));
          } else if (parsed.hash && parsed.hash.includes('=')) {
            searchStr = '?' + parsed.hash.substring(1);
          }

          if (searchStr) {
            const sp = new URLSearchParams(searchStr);
            params.cbz = sp.get('cbz') || sp.get('archive') || sp.get('file') || '';
            params.manifest = sp.get('manifest') || '';
            params.ocr = sp.get('ocr') || '';
            params.cover = sp.get('cover') || '';
            params.title = sp.get('title') || sp.get('series') || '';
            params.volume = sp.get('volume') || '';
          }

          if (!params.cbz && !params.manifest) {
            if (parsed.pathname.endsWith('.json') || parsed.pathname.includes('/manifest')) {
              params.manifest = parsed.href;
            } else {
              params.cbz = parsed.href;
            }
          }
        } catch (e) {
          params.cbz = rawUrl;
        }

        checkAndHandleRemoteImport(params);
      };

      btnSubmitImportUrl.addEventListener('click', processManualUrl);
      inputRemoteUrl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          processManualUrl();
        }
      });
    }
  }

  function initMangaUI() {
    initSettingsAndNavUI();
    triggerInitialRender();

    // Sincronizar progreso cuando se cambia de página en el visor
    window.addEventListener('beforeunload', () => {
      if (window.MokuroReader) {
        const s = window.MokuroReader.getState();
        if (s.manga && s.manga.id) {
          updateMangaProgress(s.manga.id, s.currentPageIdx);
        }
      }
    });

    // Elementos del Modal
    const modalAdd = document.getElementById('modal-add-manga');
    const btnHeroUpload = document.getElementById('btn-hero-upload-manga');
    const btnOpenAdd = document.getElementById('btn-open-add-manga-modal');
    const btnCloseAdd = document.getElementById('btn-close-add-modal');
    const trustNotice = document.getElementById('manga-trust-notice');
    const chkTrustSite = document.getElementById('chk-trust-site');
    const inputMedia = document.getElementById('input-manga-media');
    const inputMokuro = document.getElementById('input-manga-mokuro');
    const labelMediaCount = document.getElementById('manga-media-file-count');
    const labelMokuroName = document.getElementById('manga-mokuro-file-name');
    const inputTitle = document.getElementById('input-manga-custom-title');
    const inputVolume = document.getElementById('input-manga-custom-volume');
    const noticeMokuro = document.getElementById('manga-mokuro-status-notice');
    const btnSubmitAdd = document.getElementById('btn-submit-add-manga');
    const progressWrap = document.getElementById('manga-import-progress-wrap');
    const progressBar = document.getElementById('manga-import-progress-bar');
    const progressStatus = document.getElementById('manga-import-status-text');

    const openModal = () => {
      if (modalAdd) {
        // Comprobar si ya confía en la página para el almacenamiento local
        const isTrusted = localStorage.getItem('torii_manga_trusted') === 'true';
        if (trustNotice) {
          trustNotice.style.display = isTrusted ? 'none' : 'block';
        }
        renderTrustedSourcesChips();
        modalAdd.classList.add('active');
      }
    };

    const btnNavUpload = document.getElementById('btn-nav-upload-manga');
    if (btnNavUpload) btnNavUpload.addEventListener('click', openModal);
    if (btnHeroUpload) btnHeroUpload.addEventListener('click', openModal);
    if (btnOpenAdd) btnOpenAdd.addEventListener('click', openModal);
    if (btnCloseAdd && modalAdd) {
      btnCloseAdd.addEventListener('click', () => modalAdd.classList.remove('active'));
    }

    // Botón de Guía de LecTorii en la barra de navegación compacta
    const btnNavGuia = document.getElementById('btn-nav-guia-lectorii');
    if (btnNavGuia) {
      btnNavGuia.addEventListener('click', () => {
        if (typeof window.ToriiOpenGuia === 'function') {
          window.ToriiOpenGuia();
        } else {
          const modalGuia = document.getElementById('modal-guia-mokuro');
          if (modalGuia) modalGuia.classList.add('active');
        }
      });
    }

    // Pestañas Manga (漫画) y Novelas (小説)
    const btnTabManga = document.getElementById('btn-nav-tab-manga');
    const btnTabNovelas = document.getElementById('btn-nav-tab-novelas');
    const sectionMangas = document.getElementById('section-mangas-wrap');
    const sectionNovelas = document.getElementById('section-novelas-wrap');
    const mainTitleText = document.getElementById('library-title-text');
    const mainTitleIcon = document.getElementById('library-title-icon');

    if (btnTabManga && btnTabNovelas) {
      btnTabManga.addEventListener('click', () => {
        btnTabManga.classList.add('active');
        btnTabNovelas.classList.remove('active');
        if (sectionMangas) sectionMangas.style.display = 'block';
        if (sectionNovelas) sectionNovelas.style.display = 'none';
        if (mainTitleText) mainTitleText.textContent = 'Mi Biblioteca de Mangas';
        if (mainTitleIcon) mainTitleIcon.textContent = '📖';
        if (searchInput) searchInput.placeholder = 'Buscar en biblioteca...';
      });

      btnTabNovelas.addEventListener('click', () => {
        btnTabNovelas.classList.add('active');
        btnTabManga.classList.remove('active');
        if (sectionNovelas) sectionNovelas.style.display = 'block';
        if (sectionMangas) sectionMangas.style.display = 'none';
        if (mainTitleText) mainTitleText.textContent = 'Mi Biblioteca de Novelas (小説)';
        if (mainTitleIcon) mainTitleIcon.textContent = '📜';
        if (searchInput) searchInput.placeholder = 'Buscar novelas...';
      });
    }

    // Gestión del panel desplegable de fuentes web autorizadas
    const btnToggleSources = document.getElementById('btn-toggle-trusted-sources');
    const panelSources = document.getElementById('panel-trusted-sources');
    const btnAddSource = document.getElementById('btn-add-trusted-source');
    const inputNewSource = document.getElementById('input-new-trusted-source');

    if (btnToggleSources) {
      btnToggleSources.addEventListener('click', () => {
        openSettingsModal('sources');
      });
    }

    if (btnAddSource && inputNewSource) {
      const handleAddSource = () => {
        const val = (inputNewSource.value || '').trim();
        if (!val) return;
        if (addTrustedSource(val)) {
          inputNewSource.value = '';
          if (typeof mostrarToast === 'function') {
            mostrarToast('✅ Página web autorizada');
          }
        } else {
          alert('Esta página ya estaba autorizada o el formato es inválido.');
        }
      };

      btnAddSource.addEventListener('click', handleAddSource);
      inputNewSource.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleAddSource();
        }
      });
    }

    // Buscador secundario de mangas en la biblioteca (filtro en tiempo real)
    const searchInput = document.getElementById('input-search-library');
    const clearSearchBtn = document.getElementById('btn-clear-library-search');

    const filterLibraryCards = (query) => {
      const term = (query || '').trim().toLowerCase();
      const cards = document.querySelectorAll('#my-mangas-grid .manga-card-user');
      cards.forEach(c => {
        const title = (c.getAttribute('data-title') || '').toLowerCase();
        c.style.display = (!term || title.includes(term)) ? 'flex' : 'none';
      });
      if (clearSearchBtn) {
        clearSearchBtn.style.display = term ? 'inline-flex' : 'none';
      }
    };

    if (searchInput) {
      searchInput.addEventListener('input', (e) => filterLibraryCards(e.target.value));
    }
    if (clearSearchBtn) {
      clearSearchBtn.addEventListener('click', () => {
        if (searchInput) {
          searchInput.value = '';
          filterLibraryCards('');
          searchInput.focus();
        }
      });
    }

    // Cerrar cualquier menú de 3 puntos (⋮) al hacer clic fuera
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.manga-card-menu-wrap') && !e.target.closest('.manga-card-dropdown')) {
        closeAllCardDropdowns();
      }
    });

    // Actualizar indicador al elegir archivos de manga (CBZ, ZIP o Imágenes)
    if (inputMedia) {
      inputMedia.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) {
          if (labelMediaCount) labelMediaCount.textContent = '';
          return;
        }

        if (files.length === 1) {
          const f = files[0];
          if (labelMediaCount) labelMediaCount.textContent = f.name;
          if (inputTitle && !inputTitle.value) {
            inputTitle.value = f.name.replace(/\.(cbz|zip|jpe?g|png|webp|avif)$/i, '');
          }
        } else {
          if (labelMediaCount) labelMediaCount.textContent = `(${files.length} imágenes seleccionadas)`;
          if (inputTitle && !inputTitle.value) {
            // Deducir título a partir del primer nombre de archivo
            const baseName = files[0].name.replace(/\.[^/.]+$/, '').replace(/[\-_0-9]+$/, '').trim();
            if (baseName) inputTitle.value = baseName;
          }
        }

        updateOcrNotice();
      });
    }

    // Actualizar indicador al elegir archivo .mokuro
    if (inputMokuro) {
      inputMokuro.addEventListener('change', (e) => {
        const file = (e.target.files || [])[0];
        if (file) {
          if (labelMokuroName) labelMokuroName.textContent = `✓ ${file.name}`;
        } else {
          if (labelMokuroName) labelMokuroName.textContent = '';
        }
        updateOcrNotice();
      });
    }

    function updateOcrNotice() {
      if (!noticeMokuro) return;
      const hasMokuroFile = inputMokuro && inputMokuro.files && inputMokuro.files.length > 0;
      const mediaFiles = inputMedia ? Array.from(inputMedia.files || []) : [];

      // Verificar si hay algún .cbz/.zip o si ya seleccionó mokuro
      const isZip = mediaFiles.length === 1 && /\.(cbz|zip)$/i.test(mediaFiles[0].name);

      if (hasMokuroFile) {
        noticeMokuro.style.display = 'block';
        noticeMokuro.style.background = 'rgba(46, 125, 50, 0.12)';
        noticeMokuro.style.border = '1px solid rgba(46, 125, 50, 0.3)';
        noticeMokuro.style.color = '#2e7d32';
        noticeMokuro.innerHTML = '⚡ <strong>¡Archivo .mokuro OCR listo!</strong> Se activará la selección interactiva de texto y búsqueda en Yomitan.';
      } else if (isZip) {
        noticeMokuro.style.display = 'block';
        noticeMokuro.style.background = 'rgba(19, 162, 206, 0.1)';
        noticeMokuro.style.border = '1px solid rgba(19, 162, 206, 0.3)';
        noticeMokuro.style.color = 'var(--azulNa, #13a2ce)';
        noticeMokuro.innerHTML = 'ℹ️ Si tu archivo .cbz/.zip ya contiene su archivo .mokuro dentro, se detectará automáticamente.';
      } else if (mediaFiles.length > 0) {
        noticeMokuro.style.display = 'block';
        noticeMokuro.style.background = 'rgba(230, 81, 0, 0.1)';
        noticeMokuro.style.border = '1px solid rgba(230, 81, 0, 0.3)';
        noticeMokuro.style.color = '#e65100';
        noticeMokuro.innerHTML = '📖 <strong>Sin archivo .mokuro:</strong> El manga se guardará y podrás leerlo perfectamente. Podrás vincular o generar su OCR en cualquier momento.';
      } else {
        noticeMokuro.style.display = 'none';
      }
    }

    // Botón de guardar manga
    if (btnSubmitAdd) {
      btnSubmitAdd.addEventListener('click', async () => {
        const mediaFiles = inputMedia ? Array.from(inputMedia.files || []) : [];
        if (mediaFiles.length === 0) {
          alert('Por favor selecciona al menos un archivo de manga (.cbz, .zip o imágenes).');
          return;
        }

        // Si el usuario marcó confiar en la página o ya confía, guardar en localStorage
        if (chkTrustSite && chkTrustSite.checked) {
          localStorage.setItem('torii_manga_trusted', 'true');
        }

        const customTitle = inputTitle ? inputTitle.value : '';
        const customVolume = inputVolume ? inputVolume.value : '';

        // Leer archivo .mokuro si se proporcionó
        let externalMokuroJson = null;
        if (inputMokuro && inputMokuro.files && inputMokuro.files.length > 0) {
          try {
            const mokuroFile = inputMokuro.files[0];
            const mokuroText = await mokuroFile.text();
            externalMokuroJson = JSON.parse(mokuroText);
          } catch (mErr) {
            console.warn('Error al procesar el archivo .mokuro externo:', mErr);
            alert('Aviso: No se pudo leer el archivo .mokuro seleccionado. El manga se procesará sin OCR.');
          }
        }

        btnSubmitAdd.disabled = true;
        if (progressWrap) progressWrap.style.display = 'block';

        try {
          const isSingleArchive = mediaFiles.length === 1 && /\.(cbz|zip)$/i.test(mediaFiles[0].name);

          if (isSingleArchive) {
            await processCbzOrZipFile(mediaFiles[0], customTitle, customVolume, (pct, status) => {
              if (progressBar) progressBar.style.width = `${pct}%`;
              if (progressStatus) progressStatus.textContent = status;
            }, externalMokuroJson);
          } else {
            // Múltiples imágenes o imágenes sueltas
            await processImageFiles(mediaFiles, customTitle, customVolume, (pct, status) => {
              if (progressBar) progressBar.style.width = `${pct}%`;
              if (progressStatus) progressStatus.textContent = status;
            }, externalMokuroJson);
          }

          setTimeout(() => {
            if (modalAdd) modalAdd.classList.remove('active');
            btnSubmitAdd.disabled = false;
            if (progressWrap) progressWrap.style.display = 'none';
            if (inputMedia) inputMedia.value = '';
            if (inputMokuro) inputMokuro.value = '';
            if (labelMediaCount) labelMediaCount.textContent = '';
            if (labelMokuroName) labelMokuroName.textContent = '';
            if (inputTitle) inputTitle.value = '';
            if (inputVolume) inputVolume.value = '';
            if (noticeMokuro) noticeMokuro.style.display = 'none';
            renderMyMangasGrid();
            if (typeof mostrarToast === 'function') {
              mostrarToast('✨ ¡Manga añadido exitosamente a tu biblioteca!');
            }
          }, 600);

        } catch (err) {
          console.error(err);
          alert('Error al guardar el manga: ' + err.message);
          btnSubmitAdd.disabled = false;
          if (progressWrap) progressWrap.style.display = 'none';
        }
      });
    }

    // Inicializar listeners del modal de importación remota
    initRemoteImportUI();

    // Comprobar de inmediato si la página se abrió con parámetros de importación desde Mokuro
    checkAndHandleRemoteImport();
  }

  // Inicializar listeners de UI
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMangaUI);
  } else {
    initMangaUI();
  }

  // Exponer API global
  window.ToriiMangaDB = {
    saveManga: saveMangaToDB,
    getAllMangas: getAllMangasFromDB,
    getManga: getMangaById,
    updateProgress: updateMangaProgress,
    deleteManga: deleteMangaFromDB,
    processCbzOrZip: processCbzOrZipFile,
    processImageFiles: processImageFiles,
    processFolder: processImageFiles, // retrocompatibilidad
    attachMokuro: attachMokuroToManga,
    showGenerateHelp: showGenerateMokuroModal,
    openSeriesVolumes: openSeriesVolumesModal,
    launchManga: launchMangaFromDB,
    renderGrid: renderMyMangasGrid,
    updateCover: updateMangaCover,
    renameManga: renameMangaInDB,
    updateMangaPages: updateMangaPages,
    downloadMokuro: downloadMangaMokuro,
    getSeriesKey: getSeriesKey,
    extractVolumeLabel: extractVolumeLabel,
    formatMokuroFilename: formatMokuroFilename,
    promptChangeCover: promptChangeCover,
    COVER_PLACEHOLDER: COVER_PLACEHOLDER,
    checkRemoteImport: checkAndHandleRemoteImport,
    startRemoteImport: startRemoteImportProcess,
    getRemoteImportParams: getRemoteImportParams,
    // Usado por el lector para continuar al siguiente tomo (preserva el contexto de serie)
    launch: function(mangaId) {
      const state = window.MokuroReader ? window.MokuroReader.getState() : null;
      const seriesCtx = (state && state.seriesVolumes && state.seriesVolumes.length > 1)
        ? { volumes: state.seriesVolumes }
        : null;
      launchMangaFromDB(mangaId, seriesCtx);
    }
  };

})();
