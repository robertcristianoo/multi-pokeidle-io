// Language picker of the web page: the choice is kept in localStorage and read by the page's i18n at the next load.
(function () {
  'use strict';
  const select = document.getElementById('lang');
  if (!select) return;
  select.value = window.lang || 'en';
  select.addEventListener('change', () => {
    try { localStorage.setItem('sim.lang', select.value); } catch { /* storage off */ }
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    location.href = url.toString();
  });
})();
