// Language flags of the web page: the choice is kept in localStorage and read by the page's i18n at the next load.
(function () {
  'use strict';
  const flags = document.querySelectorAll('#langs button[data-lang]');
  flags.forEach((b) => b.addEventListener('click', () => {
    try { localStorage.setItem('sim.lang', b.dataset.lang); } catch { /* storage off */ }
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    location.href = url.toString();
  }));
})();
