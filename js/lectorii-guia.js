(function () {
  const modal = document.getElementById('modal-guia-mokuro');
  const iframe = document.getElementById('guia-youtube-iframe');
  const btnOpen = document.getElementById('btn-abrir-guia-mokuro');
  const btnNavGuia = document.getElementById('btn-nav-guia-lectorii');
  const btnClose = document.getElementById('btn-close-guia-modal');

  function openGuia() {
    // Cargar el video solo al abrir (lazy) para que no reproduzca en segundo plano
    if (iframe && !iframe.src) {
      iframe.src = iframe.dataset.src;
    }
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  function closeGuia() {
    modal.classList.remove('active');
    document.body.style.overflow = '';
    // Detener el video quitando el src (se vuelve a poner al abrir de nuevo)
    if (iframe) iframe.src = '';
  }

  if (btnOpen) btnOpen.addEventListener('click', openGuia);
  if (btnNavGuia) btnNavGuia.addEventListener('click', openGuia);
  if (btnClose) btnClose.addEventListener('click', closeGuia);
  window.ToriiOpenGuia = openGuia;

  // Cerrar al hacer clic en el fondo oscuro
  if (modal) {
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeGuia();
    });
  }

  // Cerrar con Escape
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modal && modal.classList.contains('active')) closeGuia();
  });
})();
