// ==========================================================================
// SECCIÓN 7: MÓDULO DE TARJETAS MINADAS Y EXPORTADOR ANKI
// ==========================================================================
var minedCardsList = window.minedCardsList || [];

var minedSortRecentFirst = typeof minedSortRecentFirst !== "undefined" ? minedSortRecentFirst : true;
var minedExpanded = typeof minedExpanded !== "undefined" ? minedExpanded : false;

function initMinedCardsModule() {
  const guardado = localStorage.getItem("torii_mined_cards");
  if (guardado) {
    try {
      minedCardsList = JSON.parse(guardado);
    } catch (e) {
      console.warn("Error al cargar tarjetas minadas:", e);
      minedCardsList = [];
    }
  }

  renderMinedCardsUI();

  const btnExportTxt = document.getElementById("btn-export-anki-txt");
  const btnClearMined = document.getElementById("btn-clear-mined");
  const btnSortMined = document.getElementById("btn-sort-mined");
  const btnToggleExpand = document.getElementById("btn-toggle-expand-mined");

  // Botones y panel en la barra compacta lateral
  const btnToggleMinedBar = document.getElementById("btn-toggle-mined-cards-bar");
  const minedFlyout = document.getElementById("mined-cards-flyout");
  const btnCloseMinedFlyout = document.getElementById("btn-close-mined-flyout");
  const btnSortMinedFlyout = document.getElementById("btn-sort-mined-flyout");
  const btnExportTxtFlyout = document.getElementById("btn-export-anki-txt-flyout");
  const btnClearMinedFlyout = document.getElementById("btn-clear-mined-flyout");
  const btnGotoMinedSection = document.getElementById("btn-goto-mined-section");

  if (btnExportTxt) {
    btnExportTxt.addEventListener("click", exportarListaAAnkiTxt);
  }
  if (btnExportTxtFlyout) {
    btnExportTxtFlyout.addEventListener("click", exportarListaAAnkiTxt);
  }

  function ejecutarVaciarLista() {
    if (minedCardsList.length === 0) return;
    if (confirm("¿Estás seguro de vaciar todas las tarjetas minadas de tu lista?")) {
      minedCardsList = [];
      guardarTarjetasMinadas();
      renderMinedCardsUI();
      if (typeof mostrarToast === "function") mostrarToast("🗑️ Lista de tarjetas minadas vaciada");
    }
  }

  if (btnClearMined) {
    btnClearMined.addEventListener("click", ejecutarVaciarLista);
  }
  if (btnClearMinedFlyout) {
    btnClearMinedFlyout.addEventListener("click", ejecutarVaciarLista);
  }

  function alternarOrdenMined() {
    minedSortRecentFirst = !minedSortRecentFirst;
    renderMinedCardsUI();
    if (typeof mostrarToast === "function") {
      mostrarToast(minedSortRecentFirst ? "🔃 Ordenado: Más recientes primero" : "🔃 Ordenado: Más antiguas primero");
    }
  }

  if (btnSortMined) {
    btnSortMined.addEventListener("click", alternarOrdenMined);
  }
  if (btnSortMinedFlyout) {
    btnSortMinedFlyout.addEventListener("click", alternarOrdenMined);
  }

  if (btnToggleExpand) {
    btnToggleExpand.addEventListener("click", () => {
      minedExpanded = !minedExpanded;
      renderMinedCardsUI();
    });
  }

  // Comportamiento del botón de la barra compacta: Abre la Ventana Modal de Tarjetas
  const minedModal = document.getElementById("mined-cards-modal");
  const btnCloseMinedModal = document.getElementById("btn-close-mined-modal");

  function abrirModalTarjetas() {
    renderMinedCardsUI();
    if (minedModal) {
      minedModal.classList.add("active");
    }
  }

  function cerrarModalTarjetas() {
    if (minedModal) {
      minedModal.classList.remove("active");
    }
  }

  if (btnToggleMinedBar) {
    btnToggleMinedBar.addEventListener("click", (e) => {
      e.stopPropagation();
      abrirModalTarjetas();
    });
  }

  if (btnCloseMinedModal) {
    btnCloseMinedModal.addEventListener("click", (e) => {
      e.stopPropagation();
      cerrarModalTarjetas();
    });
  }

  if (minedModal) {
    minedModal.addEventListener("click", (e) => {
      if (e.target === minedModal) {
        cerrarModalTarjetas();
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && minedModal && minedModal.classList.contains("active")) {
      cerrarModalTarjetas();
    }
  });

  window.abrirModalTarjetasMinadas = abrirModalTarjetas;
  window.cerrarModalTarjetasMinadas = cerrarModalTarjetas;
}

function guardarTarjetasMinadas() {
  localStorage.setItem("torii_mined_cards", JSON.stringify(minedCardsList));
}

async function obtenerTraduccionRapida(textoJapones) {
  if (!textoJapones || !textoJapones.trim()) return "";
  try {
    const frase = textoJapones.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").trim();
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ja&tl=es&dt=t&q=${encodeURIComponent(frase)}`;
    const res = await fetch(url);
    if (!res.ok) return "";
    const data = await res.json();
    if (data && data[0] && Array.isArray(data[0])) {
      return data[0].map(item => item[0]).filter(Boolean).join(" ");
    }
  } catch (err) {
    console.warn("No se pudo obtener la traducción automática:", err);
  }
  return "";
}

function agregarTarjetaMinadaLocal(sub, tipo) {
  const timestamp = Date.now();
  const fraseLimpia = sub.texto.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").trim();

  const nuevaTarjeta = {
    id: `ToriiTV_${timestamp}`,
    oracion: fraseLimpia,
    furigana: sub.furiganaAnki || (typeof window.convertirRubyAFuriganaAnki === "function" ? window.convertirRubyAFuriganaAnki(sub.textoFurigana || sub.texto) : (sub.textoFurigana || sub.texto)),
    traduccion: sub.traduccion || "",
    tiempo: sub.inicio ? sub.inicio : 0,
    tipo: tipo || (typeof ankiConfig !== "undefined" && (ankiConfig.model === "ToriiDeckVideo" || ankiConfig.model === "ToriiVideo") ? "video" : "imagen"),
    fecha: new Date().toLocaleDateString()
  };

  // Evitar duplicados exactos
  const yaExiste = minedCardsList.some(t => t.oracion === nuevaTarjeta.oracion);
  if (!yaExiste) {
    minedCardsList.unshift(nuevaTarjeta);
    guardarTarjetasMinadas();
    renderMinedCardsUI();
    if (typeof registrarTarjetaMinadaEnPerfil === "function") registrarTarjetaMinadaEnPerfil();
    if (typeof concederXP === "function") {
      concederXP(5, "📇 Tarjeta minada");
      if (typeof actualizarProgresoMision === "function") {
        actualizarProgresoMision("minado", 1);
      }
    }
  }

  if (typeof mostrarToast === "function") mostrarToast("⭐ ¡Tarjeta agregada a tu lista!");
}

function eliminarTarjetaMinadaLocal(id) {
  minedCardsList = minedCardsList.filter(t => t.id !== id);
  guardarTarjetasMinadas();
  renderMinedCardsUI();
  if (typeof mostrarToast === "function") mostrarToast("🗑️ Tarjeta eliminada de la lista");
}

function renderMinedCardsUI() {
  const badgeCounts = document.querySelectorAll(".mined-count-badge, #mined-count-badge");
  const pillCount = document.getElementById("mined-count-pill");
  const gridContainer = document.getElementById("mined-cards-grid");
  const btnSortMined = document.getElementById("btn-sort-mined");
  const btnSortMinedFlyout = document.getElementById("btn-sort-mined-flyout");
  const btnToggleExpand = document.getElementById("btn-toggle-expand-mined");

  const countText = `${minedCardsList.length} tarjeta${minedCardsList.length !== 1 ? "s" : ""}`;
  badgeCounts.forEach(el => {
    el.textContent = countText;
  });

  if (pillCount) {
    pillCount.textContent = minedCardsList.length;
    pillCount.style.display = minedCardsList.length > 0 ? "inline-block" : "none";
  }

  const sortHtml = minedSortRecentFirst ? "<span>🔃 Recientes primero</span>" : "<span>🔃 Antiguas primero</span>";
  if (btnSortMined) {
    btnSortMined.innerHTML = sortHtml;
  }
  if (btnSortMinedFlyout) {
    btnSortMinedFlyout.innerHTML = sortHtml;
  }

  if (btnToggleExpand) {
    btnToggleExpand.innerHTML = minedExpanded ? "<span>Mostrar menos 🔺</span>" : "<span>Mostrar más 🔻</span>";
    btnToggleExpand.style.display = minedCardsList.length > 3 ? "inline-flex" : "none";
  }

  if (!gridContainer) return;

  const wrapper = gridContainer.closest(".mined-cards-wrapper");

  if (minedExpanded) {
    gridContainer.classList.remove("collapsed");
    if (wrapper) wrapper.classList.add("expanded");
  } else {
    gridContainer.classList.add("collapsed");
    if (wrapper) wrapper.classList.remove("expanded");
  }

  if (minedCardsList.length === 0) {
    gridContainer.innerHTML = `
      <div class="empty-mined-msg" style="grid-column: 1 / -1;">
        <p>No tienes tarjetas minadas aún. Haz clic en la estrella <strong>⭐</strong> en los subtítulos para agregarlas a tu lista.</p>
      </div>
    `;
    return;
  }

  // Copia ordenada para renderizar
  const listaParaMostrar = [...minedCardsList];
  if (!minedSortRecentFirst) {
    listaParaMostrar.reverse();
  }

  gridContainer.innerHTML = "";
  listaParaMostrar.forEach(tarjeta => {
    const esc = window.ToriiSafe ? window.ToriiSafe.escapeHtml : (s => String(s || ""));
    const cardDiv = document.createElement("div");
    cardDiv.className = "mined-card-item";
    const tradHtml = tarjeta.traduccion ? `<div class="mined-card-trad" style="font-size: 0.85rem; opacity: 0.85; color: var(--crema2); margin-top: 4px;">ES: ${esc(tarjeta.traduccion)}</div>` : '';
    const badgeTipo = tarjeta.tipo === "video" 
      ? `<span style="background: rgba(255,140,0,0.18); color: var(--naranja, #ff8c00); padding: 2px 7px; border-radius: 6px; font-size: 0.72rem; font-weight: bold; margin-left: 6px;">🎬 Video</span>`
      : `<span style="background: rgba(20,100,130,0.15); color: var(--azul, #146482); padding: 2px 7px; border-radius: 6px; font-size: 0.72rem; font-weight: bold; margin-left: 6px;">🖼️ Imagen</span>`;
    cardDiv.innerHTML = `
      <button type="button" class="mined-card-del" title="Eliminar de la lista">&times;</button>
      <span class="mined-card-time">⏱️ ${esc(tarjeta.fecha || "Captura")} ${badgeTipo}</span>
      <div class="mined-card-text">${esc(tarjeta.furigana)}</div>
      ${tradHtml}
    `;
    const delBtn = cardDiv.querySelector(".mined-card-del");
    if (delBtn) {
      delBtn.addEventListener("click", () => eliminarTarjetaMinadaLocal(tarjeta.id));
    }
    gridContainer.appendChild(cardDiv);
  });
}

function exportarListaAAnkiTxt() {
  if (minedCardsList.length === 0) {
    alert("No tienes ninguna tarjeta en tu lista para exportar.");
    return;
  }

  let contenido = "#separator:Tab\n#html:true\n#columns:Indice\tOracion\tFurigana\tTraduccion\tTags\n";

  minedCardsList.forEach(t => {
    contenido += `${t.id}\t${t.oracion}\t${t.furigana}\t${t.traduccion || ""}\tToriiTV\n`;
  });

  const blob = new Blob([contenido], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ToriiTV_Tarjetas_Anki_${Date.now()}.txt`;
  a.click();
  URL.revokeObjectURL(url);

  if (typeof mostrarToast === "function") mostrarToast("📥 Archivo para Anki descargado con éxito");
}

function mostrarToast(mensaje) {
  let toast = document.getElementById("torii-toast");
  const targetParent = document.fullscreenElement || document.webkitFullscreenElement || document.body;
  if (!toast || toast.parentElement !== targetParent) {
    if (toast) toast.remove();
    toast = document.createElement("div");
    toast.id = "torii-toast";
    toast.className = "torii-toast";
    targetParent.appendChild(toast);
  }

  toast.textContent = mensaje;
  toast.classList.add("show");

  setTimeout(() => {
    toast.classList.remove("show");
  }, 2500);
}

// Expuestos globalmente
window.eliminarTarjetaMinadaLocal = eliminarTarjetaMinadaLocal;

function toggleV(id) {
  const elem = document.getElementById(id);
  if (elem) {
    elem.classList.toggle("visible");
    if (elem.style.display === "block") {
      elem.style.display = "none";
    } else {
      elem.style.display = "block";
    }
  }
}
window.toggleV = toggleV;
