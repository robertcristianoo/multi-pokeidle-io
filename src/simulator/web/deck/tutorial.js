// First-use tour of the simulator: a dim spotlight over one element at a time with a short card next to it. Texts are the
// translation keys given by each step; the tour is marked as seen in localStorage so it only opens by itself once.
(() => {
  'use strict';
  const KEY = 'sim.tutorialSeen';
  let ui = null;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const seen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };
  const markSeen = () => { try { localStorage.setItem(KEY, '1'); } catch { /* storage off */ } };

  function close() {
    if (!ui) return;
    ui.root.remove();
    document.removeEventListener('keydown', ui.onKey, true);
    window.removeEventListener('resize', ui.place);
    if (ui.opener && ui.opener.focus) ui.opener.focus();
    ui = null;
    markSeen();
  }

  // steps: [{ sel, title, body }]  (title and body are translation keys; sel is a CSS selector, may be missing or hidden)
  function start(steps) {
    close();
    const root = el('div', 'tut');
    const ring = el('div', 'tut-ring');
    const card = el('div', 'tut-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-labelledby', 'tut-title');
    const title = el('h3');
    title.id = 'tut-title';
    const body = el('p', 'tut-body');
    const count = el('span', 'tut-count');
    const skip = el('button', 'tut-skip');
    skip.type = 'button';
    const back = el('button');
    back.type = 'button';
    const next = el('button', 'primary');
    next.type = 'button';
    const foot = el('div', 'tut-foot');
    foot.append(count, skip, back, next);
    card.append(title, body, foot);
    root.append(ring, card);
    document.body.append(root);
    let i = 0;

    function place() {
      const s = steps[i];
      const target = s.sel ? document.querySelector(s.sel) : null;
      const visible = target && target.getClientRects().length > 0;
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const cw = card.offsetWidth;
      const ch = card.offsetHeight;
      let x = (vw - cw) / 2;
      let y = (vh - ch) / 2;
      if (visible) {
        const r = target.getBoundingClientRect();
        const pad = 6;
        ring.hidden = false;
        ring.style.left = `${r.left - pad}px`;
        ring.style.top = `${r.top - pad}px`;
        ring.style.width = `${r.width + 2 * pad}px`;
        ring.style.height = `${r.height + 2 * pad}px`;
        const gap = 14;
        if (r.bottom + gap + ch <= vh) { y = r.bottom + gap; x = r.left; }
        else if (r.top - gap - ch >= 0) { y = r.top - gap - ch; x = r.left; }
        else if (r.right + gap + cw <= vw) { x = r.right + gap; y = Math.max(8, r.top); }
        else { x = Math.max(8, r.left - gap - cw); y = Math.max(8, r.top); }
      } else ring.hidden = true;
      card.style.left = `${Math.max(8, Math.min(x, vw - cw - 8))}px`;
      card.style.top = `${Math.max(8, Math.min(y, vh - ch - 8))}px`;
    }

    function show(k) {
      i = k;
      const s = steps[k];
      const target = s.sel ? document.querySelector(s.sel) : null;
      if (target && target.getClientRects().length > 0) target.scrollIntoView({ block: 'center', inline: 'nearest' });
      title.textContent = t(s.title);
      body.textContent = t(s.body, s.params ? s.params() : undefined);
      count.textContent = t('sim.ui.tut.count', { n: k + 1, total: steps.length });
      skip.textContent = t('sim.ui.tut.skip');
      back.textContent = t('sim.ui.tut.back');
      back.disabled = k === 0;
      skip.hidden = k === steps.length - 1;
      next.textContent = t(k === steps.length - 1 ? 'sim.ui.tut.done' : 'sim.ui.tut.next');
      place();
      next.focus();
    }
    const go = (d) => { if (i + d >= steps.length) close(); else if (i + d >= 0) show(i + d); };
    next.addEventListener('click', () => go(1));
    back.addEventListener('click', () => go(-1));
    skip.addEventListener('click', close);
    const onKey = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); close(); }
      else if (ev.key === 'ArrowRight') { ev.preventDefault(); go(1); }
      else if (ev.key === 'ArrowLeft') { ev.preventDefault(); go(-1); }
    };
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    ui = { root, onKey, place, opener: document.activeElement };
    show(0);
  }

  window.SimTutorial = { start, close, seen, isOpen: () => !!ui };
})();
