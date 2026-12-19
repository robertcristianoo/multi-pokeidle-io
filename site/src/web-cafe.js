// "Buy me a coffee" on the web page: the same PIX key and QR code as the deck's window, in a dialog of the page itself.
// The key and the copy-and-paste code are made at build time (cafe-data.js); this file only draws them.
(function () {
  'use strict';
  const data = window.SIM_CAFE;
  if (!data || !data.chave || !data.payload || typeof qrcode !== 'function') return;

  let dialog = null;
  let timer = null;

  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    for (const c of children) node.append(c);
    return node;
  };

  function build() {
    const qr = qrcode(0, 'M'); // error correction M, as in the deck's window
    qr.addData(data.payload);
    qr.make();
    const status = el('div', { className: 'cafe-ok' });
    status.setAttribute('role', 'status');
    const say = (text) => {
      status.textContent = text;
      clearTimeout(timer);
      timer = setTimeout(() => { status.textContent = ''; }, 2500);
    };
    const copy = async (value, doneKey) => {
      try {
        await navigator.clipboard.writeText(value);
        say(t(doneKey));
      } catch {
        say(t('sim.web.cafe.copyFail'));
      }
    };
    const close = el('button', { type: 'button', className: 'cafe-close', textContent: t('sim.web.cafe.close') });
    const dlg = el('dialog', { className: 'cafedlg' },
      el('h2', { textContent: t('sim.web.cafe.h1') }),
      el('p', { textContent: t('sim.web.cafe.desc') }),
      el('div', { className: 'cafe-qr' }, el('img', { src: qr.createDataURL(6, 0), alt: t('sim.web.cafe.qrAlt') })),
      el('div', { className: 'cafe-key', textContent: data.chave }),
      el('button', { type: 'button', textContent: t('sim.web.cafe.copyKey'), onclick: () => copy(data.chave, 'sim.web.cafe.keyCopied') }),
      el('button', { type: 'button', textContent: t('sim.web.cafe.copyPaste'), onclick: () => copy(data.payload, 'sim.web.cafe.pasteCopied') }),
      status,
      el('p', { className: 'cafe-note', textContent: t('sim.web.cafe.optional') }),
      close);
    close.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // a click on the backdrop closes it
    document.body.append(dlg);
    return dlg;
  }

  function open() {
    dialog ??= build();
    if (!dialog.open) dialog.showModal();
  }

  // the page shows its Cafézin button when the bridge has a cafe()
  if (window.sim) window.sim.cafe = open;
})();
