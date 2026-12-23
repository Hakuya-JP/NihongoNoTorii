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
    if (rawCache && (rawCache.includes('logonnt.') || rawCache.includes('%3Csvg') || rawCache.includes('pgrad'))) {
      const parsed = JSON.parse(rawCache);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.map(m => (m && m.coverDataUrl && (m.coverDataUrl.includes('logonnt.') || m.coverDataUrl.includes('%3Csvg') || m.coverDataUrl.includes('pgrad'))) ? { ...m, coverDataUrl: '' } : m);
        localStorage.setItem(CACHE_KEY, JSON.stringify(cleaned));
      }
    }
  } catch (e) {}

  // Extrae únicamente los metadatos necesarios para la interfaz visual
  function extractMangaMetadata(m) {
    if (!m) return null;
    let cover = m.coverDataUrl || '';
    if (cover.includes('logonnt.') || cover.includes('%3Csvg') || cover.includes('pgrad')) cover = '';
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
            if (m && m.coverDataUrl && (m.coverDataUrl.includes('logonnt.') || m.coverDataUrl.includes('%3Csvg') || m.coverDataUrl.includes('pgrad'))) {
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
        if (url.includes('logonnt.') || url.includes('%3Csvg') || url.includes('pgrad')) url = '';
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
    if (cleanMeta.coverDataUrl && (cleanMeta.coverDataUrl.includes('logonnt.') || cleanMeta.coverDataUrl.includes('%3Csvg') || cleanMeta.coverDataUrl.includes('pgrad'))) {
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

  let persistenceRequested = false;

  // Solicitar almacenamiento persistente una sola vez tras importar, sin bloquear ni mostrar diálogos
  function requestPersistentStorageOnce() {
    if (persistenceRequested) return;
    persistenceRequested = true;
    try {
      if (navigator.storage && typeof navigator.storage.persist === 'function') {
        navigator.storage.persist().catch(() => {});
      }
    } catch (e) {}
  }

  function isQuotaExceededError(err) {
    if (!err) return false;
    const name = err.name || '';
    return name === 'QuotaExceededError' ||
      name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      (typeof err.message === 'string' && /quota/i.test(err.message));
  }

  // Cargar archivo ZIP/CBZ desde Blob/File o ArrayBuffer (compatibilidad sin migrar tomos antiguos)
  async function loadZipFromFileBlob(fileBlob) {
    if (!fileBlob) {
      throw new Error('El tomo no tiene datos binarios guardados.');
    }
    const zip = new JSZip();
    if (fileBlob instanceof ArrayBuffer || ArrayBuffer.isView(fileBlob)) {
      return await zip.loadAsync(fileBlob);
    }
    if (typeof Blob !== 'undefined' && fileBlob instanceof Blob) {
      return await zip.loadAsync(fileBlob);
    }
    return await zip.loadAsync(fileBlob);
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
        try {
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
          tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
          tx.onabort = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
        } catch (putErr) {
          reject(putErr);
        }
      });
    });
  }

  // Guardar manga con respaldo a ArrayBuffer si IndexedDB rechaza Blob/File, y mensaje claro de cuota
  async function saveMangaRecordWithFallback(mangaRecord) {
    try {
      await saveMangaToDB(mangaRecord);
    } catch (err) {
      if (typeof Blob !== 'undefined' && mangaRecord && mangaRecord.fileBlob instanceof Blob) {
        try {
          mangaRecord.fileBlob = await mangaRecord.fileBlob.arrayBuffer();
          await saveMangaToDB(mangaRecord);
          return;
        } catch (fallbackErr) {
          if (isQuotaExceededError(fallbackErr) || isQuotaExceededError(err)) {
            throw new Error('No hay espacio suficiente en este dispositivo para guardar el tomo');
          }
          throw fallbackErr;
        }
      }
      if (isQuotaExceededError(err)) {
        throw new Error('No hay espacio suficiente en este dispositivo para guardar el tomo');
      }
      throw err;
    }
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

  // Leer metadata ligera de un manga por ID (META_STORE_NAME -> caché -> null)
  function getMangaMetaById(id) {
    if (!id) return Promise.resolve(null);
    return openDB().then(db => {
      if (!db.objectStoreNames.contains(META_STORE_NAME)) {
        const cached = getCachedLibrary() || [];
        return cached.find(m => m.id === id) || null;
      }
      return new Promise((resolve) => {
        const tx = db.transaction([META_STORE_NAME], 'readonly');
        const metaStore = tx.objectStore(META_STORE_NAME);
        const req = metaStore.get(id);
        req.onsuccess = () => {
          if (req.result) {
            resolve(req.result);
          } else {
            const cached = getCachedLibrary() || [];
            resolve(cached.find(m => m.id === id) || null);
          }
        };
        req.onerror = () => {
          const cached = getCachedLibrary() || [];
          resolve(cached.find(m => m.id === id) || null);
        };
      });
    }).catch(() => {
      const cached = getCachedLibrary() || [];
      return cached.find(m => m.id === id) || null;
    });
  }

  // Actualizar progreso de lectura (solo almacén ligero META_STORE_NAME + caché; respaldo a STORE_NAME si falta meta)
  function updateMangaProgress(id, pageIndex) {
    if (!id) return Promise.resolve(null);
    updateCachedProgress(id, pageIndex);
    const now = Date.now();

    const fallbackFullUpdate = (db) => {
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
            item.lastReadAt = now;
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
    };

    return openDB().then(db => {
      if (!db.objectStoreNames.contains(META_STORE_NAME)) {
        return fallbackFullUpdate(db);
      }
      return new Promise((resolve) => {
        const tx = db.transaction([META_STORE_NAME], 'readwrite');
        const metaStore = tx.objectStore(META_STORE_NAME);
        const getReq = metaStore.get(id);

        getReq.onsuccess = () => {
          const meta = getReq.result;
          if (meta) {
            const updatedMeta = {
              ...meta,
              lastPageRead: pageIndex,
              lastReadAt: now
            };
            metaStore.put(updatedMeta);
            tx.oncomplete = () => resolve(updatedMeta);
            tx.onerror = () => fallbackFullUpdate(db).then(resolve);
          } else {
            fallbackFullUpdate(db).then(resolve);
          }
        };
        getReq.onerror = () => {
          fallbackFullUpdate(db).then(resolve);
        };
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

  // Copiar lastPageRead y lastReadAt desde META_STORE_NAME dentro de la misma transacción
  // para evitar que reescrituras sobre STORE_NAME pisen el progreso más reciente.
  function mergeProgressFromMeta(tx, item, callback) {
    if (!item || !tx || !tx.objectStoreNames || !tx.objectStoreNames.contains(META_STORE_NAME)) {
      callback(item);
      return;
    }
    try {
      const metaStore = tx.objectStore(META_STORE_NAME);
      const metaReq = metaStore.get(item.id);
      metaReq.onsuccess = () => {
        const meta = metaReq.result;
        if (meta) {
          if (typeof meta.lastPageRead === 'number') {
            item.lastPageRead = meta.lastPageRead;
          }
          if (typeof meta.lastReadAt === 'number') {
            item.lastReadAt = meta.lastReadAt;
          }
        }
        callback(item);
      };
      metaReq.onerror = () => callback(item);
    } catch (e) {
      callback(item);
    }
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
        let resultItem = null;
        let resultMeta = null;

        getReq.onsuccess = () => {
          const item = getReq.result;
          if (!item) return;
          mergeProgressFromMeta(tx, item, (mergedItem) => {
            mergedItem.coverDataUrl = coverDataUrl;
            store.put(mergedItem);
            const meta = extractMangaMetadata(mergedItem);
            if (db.objectStoreNames.contains(META_STORE_NAME)) {
              tx.objectStore(META_STORE_NAME).put(meta);
            }
            resultItem = mergedItem;
            resultMeta = meta;
          });
        };
        getReq.onerror = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
        tx.oncomplete = () => {
          if (resultMeta) updateCachedManga(resultMeta);
          resolve(resultItem);
        };
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
        tx.onabort = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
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
        let resultItem = null;
        let resultMeta = null;

        getReq.onsuccess = () => {
          const item = getReq.result;
          if (!item) return;
          mergeProgressFromMeta(tx, item, (mergedItem) => {
            if (newTitle !== undefined && newTitle !== null) mergedItem.title = newTitle;
            if (newVolume !== undefined && newVolume !== null) mergedItem.volume = newVolume;
            store.put(mergedItem);
            const meta = extractMangaMetadata(mergedItem);
            if (db.objectStoreNames.contains(META_STORE_NAME)) {
              tx.objectStore(META_STORE_NAME).put(meta);
            }
            resultItem = mergedItem;
            resultMeta = meta;
          });
        };
        getReq.onerror = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
        tx.oncomplete = () => {
          if (resultMeta) updateCachedManga(resultMeta);
          resolve(resultItem);
        };
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
        tx.onabort = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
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
        let resultItem = null;
        let resultMeta = null;

        getReq.onsuccess = () => {
          const item = getReq.result;
          if (!item) return;
          mergeProgressFromMeta(tx, item, (mergedItem) => {
            mergedItem.pages = pages;
            mergedItem.hasOcr = pages.some(p => p.blocks && p.blocks.length > 0);
            mergedItem.hasMokuro = mergedItem.hasOcr;
            store.put(mergedItem);
            const meta = extractMangaMetadata(mergedItem);
            if (db.objectStoreNames.contains(META_STORE_NAME)) {
              tx.objectStore(META_STORE_NAME).put(meta);
            }
            resultItem = mergedItem;
            resultMeta = meta;
          });
        };
        getReq.onerror = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
        tx.oncomplete = () => {
          if (resultMeta) updateCachedManga(resultMeta);
          resolve(resultItem);
        };
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
        tx.onabort = (e) => reject(tx.error || (e && e.target && e.target.error) || e);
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
      // Almacenamos el File/Blob directamente para evitar duplicar el archivo en memoria
      fileBlob: file
    };

    if (progressCallback) progressCallback(95, 'Guardando en tu biblioteca local...');

    await saveMangaRecordWithFallback(mangaRecord);
    requestPersistentStorageOnce();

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
    const [manga, meta] = await Promise.all([
      getMangaById(mangaId),
      getMangaMetaById(mangaId)
    ]);
    if (!manga) {
      alert('No se encontró el manga solicitado en la base de datos.');
      return;
    }
    if (meta && typeof meta.lastPageRead === 'number') {
      manga.lastPageRead = meta.lastPageRead;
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
        const zipData = await loadZipFromFileBlob(manga.fileBlob);
        const imageUrls = new Map();
        const pagesList = manga.pages || [];
        const totalPages = pagesList.length;

        const isLazyMobile = () => (
          window.MokuroReader &&
          typeof window.MokuroReader.isLazyPagesActive === 'function' &&
          window.MokuroReader.isLazyPagesActive()
        );

        // Mapear todas las entradas del zip en un solo recorrido O(N)
        const entryMap = new Map();
        zipData.forEach((path, entry) => {
          if (entry.dir) return;
          const clean = path.replace(/\\/g, '/');
          const base = clean.split('/').pop().trim().toLowerCase();
          entryMap.set(base, entry);
          entryMap.set(clean.toLowerCase(), entry);
        });

        // Índice rápido: baseLower -> índices de página que usan esa imagen
        const baseLowerToPageIndices = new Map();
        const pageMetaKeys = pagesList.map((p, idx) => {
          const rawName = (p && p.img_path) ? p.img_path : '';
          const baseName = rawName.replace(/\\/g, '/').split('/').pop().trim();
          const baseLower = baseName.toLowerCase();
          if (baseLower) {
            if (!baseLowerToPageIndices.has(baseLower)) {
              baseLowerToPageIndices.set(baseLower, []);
            }
            baseLowerToPageIndices.get(baseLower).push(idx);
          }
          return { rawName, baseName, baseLower };
        });

        const inFlightExtractions = new Map();
        let activePriorityCount = 0;
        let mobileWindowState = {
          active: false,
          centerIdx: 0,
          mode: 'paged',
          conserveMin: 0,
          conserveMax: Math.max(0, totalPages - 1),
          prefetchToken: 0
        };

        const isBaseLowerInConserveWindow = (baseLower) => {
          if (!mobileWindowState.active || !isLazyMobile()) return true;
          const idxs = baseLowerToPageIndices.get(baseLower);
          if (!idxs || idxs.length === 0) return true;
          return idxs.some(i => i >= mobileWindowState.conserveMin && i <= mobileWindowState.conserveMax);
        };

        // Función de extracción unitaria de imagen con deduplicación (B2) y prioridad (B3)
        const extractEntry = (rawName, options = {}) => {
          if (!rawName) return Promise.resolve('');
          const baseName = rawName.replace(/\\/g, '/').split('/').pop().trim();
          const baseLower = baseName.toLowerCase();
          const isPriority = !!(options && options.priority);
          const force = !!(options && options.force);

          if (!force && imageUrls.has(baseLower)) {
            return Promise.resolve(imageUrls.get(baseLower));
          }
          if (inFlightExtractions.has(baseLower)) {
            return inFlightExtractions.get(baseLower);
          }

          const entry = entryMap.get(baseLower) || entryMap.get(rawName.toLowerCase());
          if (!entry) return Promise.resolve('');

          if (isPriority) activePriorityCount++;

          const promise = (async () => {
            try {
              const blob = await entry.async('blob');
              if (!blob) return '';

              // B5: Si salió de la ventana de conservación mientras se extraía, descartar sin guardar
              if (isLazyMobile() && mobileWindowState.active && !isBaseLowerInConserveWindow(baseLower)) {
                return '';
              }

              const url = URL.createObjectURL(blob);
              // Doble comprobación tras crear el Object URL por si cambió la ventana
              if (isLazyMobile() && mobileWindowState.active && !isBaseLowerInConserveWindow(baseLower)) {
                URL.revokeObjectURL(url);
                return '';
              }

              imageUrls.set(rawName, url);
              imageUrls.set(baseName, url);
              imageUrls.set(baseLower, url);
              return url;
            } catch (err) {
              return '';
            } finally {
              if (isPriority) activePriorityCount = Math.max(0, activePriorityCount - 1);
              inFlightExtractions.delete(baseLower);
            }
          })();

          inFlightExtractions.set(baseLower, promise);
          return promise;
        };

        // Construir Set de URLs protegidas (visibles, ventana DOM o adjuntas en #mokuro-stage)
        const buildProtectedUrlsSet = (centerIdx, mode) => {
          const protectedUrls = new Set();
          const addPageUrl = (idx) => {
            if (idx < 0 || idx >= totalPages) return;
            const meta = pageMetaKeys[idx];
            if (!meta || !meta.baseLower) return;
            const u = imageUrls.get(meta.baseLower) || imageUrls.get(meta.rawName) || imageUrls.get(meta.baseName);
            if (u) protectedUrls.add(u);
          };

          // 1. Páginas visibles / ventana DOM según modo
          if (mode === 'cascade') {
            for (let i = centerIdx - 2; i <= centerIdx + 3; i++) {
              addPageUrl(i);
            }
          } else {
            addPageUrl(centerIdx);
            const readerState = window.MokuroReader && typeof window.MokuroReader.getState === 'function'
              ? window.MokuroReader.getState()
              : null;
            if (readerState && readerState.isDoublePage) {
              addPageUrl(centerIdx - 1);
              addPageUrl(centerIdx + 1);
            }
          }

          // 2. Páginas actualmente pobladas en el DOM
          const container = document.getElementById('mokuro-pages-container');
          if (container) {
            container.querySelectorAll('.mokuro-page').forEach(p => {
              if (p._isPopulated && p.id && p.id.startsWith('mokuro-page-')) {
                const idx = parseInt(p.id.slice('mokuro-page-'.length), 10);
                if (!isNaN(idx)) addPageUrl(idx);
              }
            });
          }

          // 3. Cualquier <img class="page-img"> adjunta dentro de #mokuro-stage
          const stage = document.getElementById('mokuro-stage');
          if (stage) {
            stage.querySelectorAll('img.page-img').forEach(img => {
              const attrSrc = img.getAttribute('src');
              if (attrSrc) protectedUrls.add(attrSrc);
              if (img.src) protectedUrls.add(img.src);
            });
          }

          return protectedUrls;
        };

        // Prefetch secuencial en orden de cercanía al centro, cancelable y subordinado a peticiones prioritarias (B3)
        const runSequentialPrefetch = async (centerIdx, extractMin, extractMax, token) => {
          const queue = [];
          for (let i = extractMin; i <= extractMax; i++) {
            if (i < 0 || i >= totalPages) continue;
            const meta = pageMetaKeys[i];
            if (meta && meta.baseLower && !imageUrls.has(meta.baseLower)) {
              queue.push(i);
            }
          }
          queue.sort((a, b) => Math.abs(a - centerIdx) - Math.abs(b - centerIdx));

          for (const idx of queue) {
            if (!isLazyMobile() || mobileWindowState.prefetchToken !== token) return;
            // Ceder el paso si hay peticiones de render prioritarias en curso
            while (activePriorityCount > 0) {
              if (mobileWindowState.prefetchToken !== token) return;
              await new Promise(r => setTimeout(r, 15));
            }
            if (mobileWindowState.prefetchToken !== token) return;
            const p = pagesList[idx];
            if (p && p.img_path) {
              await extractEntry(p.img_path, { priority: false });
            }
          }
        };

        // Sincronizar ventana de páginas en móvil (B4)
        imageUrls.syncMobileWindow = (centerIdx, mode = 'paged') => {
          if (!isLazyMobile() || totalPages === 0) return;

          const clampedCenter = Math.max(0, Math.min(totalPages - 1, centerIdx || 0));
          let extractMin, extractMax, conserveMin, conserveMax;
          if (mode === 'cascade') {
            extractMin = Math.max(0, clampedCenter - 2);
            extractMax = Math.min(totalPages - 1, clampedCenter + 4);
            conserveMin = Math.max(0, clampedCenter - 6);
            conserveMax = Math.min(totalPages - 1, clampedCenter + 10);
          } else {
            extractMin = Math.max(0, clampedCenter - 2);
            extractMax = Math.min(totalPages - 1, clampedCenter + 6);
            conserveMin = Math.max(0, clampedCenter - 6);
            conserveMax = Math.min(totalPages - 1, clampedCenter + 12);
          }

          mobileWindowState.active = true;
          mobileWindowState.centerIdx = clampedCenter;
          mobileWindowState.mode = mode;
          mobileWindowState.conserveMin = conserveMin;
          mobileWindowState.conserveMax = conserveMax;
          mobileWindowState.prefetchToken++;
          const currentToken = mobileWindowState.prefetchToken;

          // Construir Set de URLs protegidas antes de revocar
          const protectedUrls = buildProtectedUrlsSet(clampedCenter, mode);
          const evictedIndices = [];
          const urlsToRevoke = new Set();

          for (let i = 0; i < totalPages; i++) {
            if (i >= conserveMin && i <= conserveMax) continue;
            const meta = pageMetaKeys[i];
            if (!meta || !meta.baseLower) continue;

            const url = imageUrls.get(meta.baseLower) || imageUrls.get(meta.rawName) || imageUrls.get(meta.baseName);
            if (!url || protectedUrls.has(url)) continue;

            // Verificar que ninguna página dentro de [conserveMin, conserveMax] comparta la misma clave
            const sharedIdxs = baseLowerToPageIndices.get(meta.baseLower) || [];
            const usedInConserve = sharedIdxs.some(si => si >= conserveMin && si <= conserveMax);
            if (usedInConserve) continue;

            imageUrls.delete(meta.rawName);
            imageUrls.delete(meta.baseName);
            imageUrls.delete(meta.baseLower);
            urlsToRevoke.add(url);
            evictedIndices.push(i);
          }

          if (evictedIndices.length > 0 && window.MokuroReader && typeof window.MokuroReader.invalidatePageCache === 'function') {
            window.MokuroReader.invalidatePageCache(evictedIndices);
          }
          urlsToRevoke.forEach(u => {
            try { URL.revokeObjectURL(u); } catch (e) {}
          });

          runSequentialPrefetch(clampedCenter, extractMin, extractMax, currentToken);
        };

        // Resolver asíncrono bajo demanda para saltos rápidos y páginas diferidas
        imageUrls.resolveAsync = extractEntry;

        const startIdx = Math.max(0, Math.min(totalPages - 1, manga.lastPageRead || 0));
        const lazyOnOpen = isLazyMobile();
        const urgentIndices = new Set();

        if (lazyOnOpen) {
          // B1: En móvil solo extraer ventana inicial [startIdx-2, startIdx+6]
          for (let j = Math.max(0, startIdx - 2); j <= Math.min(totalPages - 1, startIdx + 6); j++) {
            urgentIndices.add(j);
          }
          mobileWindowState.active = true;
          mobileWindowState.centerIdx = startIdx;
          mobileWindowState.conserveMin = Math.max(0, startIdx - 6);
          mobileWindowState.conserveMax = Math.min(totalPages - 1, startIdx + 12);
        } else {
          // Escritorio: comportamiento original (6 páginas prioritarias + inicio)
          for (let j = Math.max(0, startIdx - 1); j <= Math.min(totalPages - 1, startIdx + 4); j++) {
            urgentIndices.add(j);
          }
          urgentIndices.add(0);
        }

        // Extraer en paralelo las páginas iniciales prioritarias
        await Promise.all(Array.from(urgentIndices).map(idx => {
          const p = pagesList[idx];
          return p ? extractEntry(p.img_path || '', { priority: true }) : Promise.resolve('');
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

        // En móvil con lazy activo NO lanzamos extracción completa en segundo plano
        if (lazyOnOpen) {
          return;
        }

        // Escritorio: en segundo plano y sin bloquear la interfaz, extraer el resto de páginas en lotes
        const remainingIndices = [];
        for (let i = 0; i < totalPages; i++) {
          if (!urgentIndices.has(i)) remainingIndices.push(i);
        }

        const processBackgroundBatch = (curIdx = 0) => {
          if (curIdx >= remainingIndices.length) return;
          const slice = remainingIndices.slice(curIdx, curIdx + 6);
          Promise.all(slice.map(i => {
            const p = pagesList[i];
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
    await saveMangaRecordWithFallback(mangaRecord);
    requestPersistentStorageOnce();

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
    const [manga, meta] = await Promise.all([
      getMangaById(mangaId),
      getMangaMetaById(mangaId)
    ]);
    if (!manga) {
      alert('No se encontró el manga en la biblioteca.');
      return false;
    }
    if (meta) {
      if (typeof meta.lastPageRead === 'number') manga.lastPageRead = meta.lastPageRead;
      if (typeof meta.lastReadAt === 'number') manga.lastReadAt = meta.lastReadAt;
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
          <button type="button" class="modal-close-btn-manga">&times;</button>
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
          <button type="button" class="btn-upload-choice btn-close-mokuro-help">
            Entendido
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    modal.querySelectorAll('.modal-close-btn-manga, .btn-close-mokuro-help').forEach(btn => {
      btn.addEventListener('click', () => modal.remove());
    });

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
          <img src="${escapeHtml(sanitizeCoverUrl((otherVols[1] || otherVols[0] || currentVol).coverDataUrl))}" alt="Tomo" class="manga-stack-layer layer-2" loading="lazy" decoding="async">
          <img src="${escapeHtml(sanitizeCoverUrl((otherVols[0] || currentVol).coverDataUrl))}" alt="Tomo" class="manga-stack-layer layer-1" loading="lazy" decoding="async">
          <img src="${escapeHtml(sanitizeCoverUrl(currentVol.coverDataUrl))}" alt="${escapeHtml(extractVolumeLabel(currentVol))}" class="manga-stack-layer layer-0" loading="lazy" decoding="async">
        `;
      } else if (volCount === 2) {
        stackHtml = `
          <img src="${escapeHtml(sanitizeCoverUrl(otherVols[0].coverDataUrl))}" alt="Tomo" class="manga-stack-layer layer-1" loading="lazy" decoding="async">
          <img src="${escapeHtml(sanitizeCoverUrl(currentVol.coverDataUrl))}" alt="${escapeHtml(extractVolumeLabel(currentVol))}" class="manga-stack-layer layer-0" loading="lazy" decoding="async">
        `;
      } else {
        stackHtml = `
          <img src="${escapeHtml(sanitizeCoverUrl(currentVol.coverDataUrl))}" alt="Portada" class="manga-stack-layer layer-0" loading="lazy" decoding="async">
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

  function initMangaUI() {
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
        modalAdd.classList.add('active');
      }
    };

    const btnNavUpload = document.getElementById('btn-nav-upload-manga');
    const btnEmptyUpload = document.getElementById('btn-empty-upload-manga');
    const btnCancelAdd = document.getElementById('btn-cancel-add-manga');
    const btnCloseVolBottom = document.getElementById('btn-close-volume-modal-bottom');
    if (btnNavUpload) btnNavUpload.addEventListener('click', openModal);
    if (btnEmptyUpload) btnEmptyUpload.addEventListener('click', openModal);
    if (btnHeroUpload) btnHeroUpload.addEventListener('click', openModal);
    if (btnOpenAdd) btnOpenAdd.addEventListener('click', openModal);
    if (btnCloseAdd && modalAdd) {
      btnCloseAdd.addEventListener('click', () => modalAdd.classList.remove('active'));
    }
    if (btnCancelAdd && modalAdd) {
      btnCancelAdd.addEventListener('click', () => modalAdd.classList.remove('active'));
    }
    if (btnCloseVolBottom) {
      btnCloseVolBottom.addEventListener('click', () => {
        const modalVol = document.getElementById('modal-select-volume');
        if (modalVol) modalVol.classList.remove('active');
      });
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
