(function () {
  const kanaType = document.currentScript ? document.currentScript.dataset.kana : '';
  document.addEventListener("DOMContentLoaded", function () {
    if (kanaType && typeof initKanaPageModule === "function") {
      initKanaPageModule(kanaType);
    }
  });
})();
