// Auto-incubator per account (🥚), on by default. Puts a Mystery Egg in every free incubator as soon as there is one.
// The work happens in the game page (src/preload/incubator-frame.js), where the socket and the account state live; this
// module keeps the on/off choice (incubator.json), pushes it to the page and logs what the page reports.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { t } = require('./i18n');

const TICK_MS = 1000;

const script = (json) => `(() => {
  const p = window.__pkIncubator;
  if (!p) return null;
  ${json ? `p.configure(${json});` : ''}
  return p.summary();
})()`;

module.exports = function init({ getSlots, sendLog }) {
  const file = () => path.join(app.getPath('userData'), 'incubator.json');
  const framePath = path.join(__dirname, 'preload', 'incubator-frame.js');
  const status = new Map(); // id -> last summary of the page
  const pushed = new Map(); // id -> last configuration pushed to the page
  let choices = {}; // id -> boolean; an account with no entry is on
  let running = false;

  try {
    choices = JSON.parse(fs.readFileSync(file(), 'utf8')) || {};
  } catch {
    /* no file yet: every account is on */
  }

  const isOn = (id) => choices[id] !== false;

  const EVENTS = {
    placed: 'incubator.log.placed',
    refused: 'incubator.log.refused',
    noResponse: 'incubator.log.noResponse',
    sendFail: 'incubator.log.sendFail',
    paused: 'incubator.log.paused',
  };

  function log(id, ev) {
    if (!Object.hasOwn(EVENTS, ev?.k)) return;
    sendLog({
      acc: `conta${id}`,
      kind: 'load',
      level: ev.k === 'placed' ? 'info' : 'warn',
      text: t(EVENTS[ev.k], { egg: String(ev.ovo ?? '').toUpperCase(), slot: (Number(ev.slot) || 0) + 1, reason: ev.reason ?? '', min: ev.min ?? '' }),
    });
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      for (const { id, view } of getSlots()) {
        let wc;
        try {
          wc = view.webContents;
          if (wc.isDestroyed() || wc.isLoading()) continue;
        } catch {
          continue; // view already destroyed
        }
        const json = JSON.stringify({ on: isOn(id) });
        const push = pushed.get(id) !== json;
        try {
          const s = await wc.executeJavaScript(script(push ? json : null));
          if (!s) {
            status.delete(id);
            pushed.delete(id);
            continue;
          }
          status.set(id, s);
          if (push) pushed.set(id, json);
          if (!s.configured) pushed.delete(id); // new page (F5): push again on the next cycle
          (s.events ?? []).forEach((ev) => log(id, ev));
        } catch {
          /* page navigating: try again on the next cycle */
        }
      }
    } finally {
      running = false;
    }
  }

  function hint(id) {
    if (!isOn(id)) return t('incubator.diag.off');
    const s = status.get(id);
    if (!s?.connected) return t('incubator.diag.noGame');
    if (s.paused) return t('incubator.diag.paused');
    return t('incubator.diag.connected', { busy: s.busy, total: s.total });
  }

  setInterval(() => tick(), TICK_MS);

  const feature = {
    id: 'incubator',
    order: 25,
    label: '🥚',
    get title() { return t('incubator.feature.title'); },
    isOn,
    set: (id, on) => {
      choices[id] = !!on;
      try {
        fs.writeFileSync(file(), JSON.stringify(choices, null, 2));
      } catch (err) {
        console.error('could not save incubator.json:', err);
      }
      sendLog({ acc: `conta${id}`, kind: 'load', level: 'info', text: t(on ? 'incubator.log.on' : 'incubator.log.off') });
      tick();
    },
    badge: (id) => (isOn(id) && status.get(id)?.paused ? '⚠' : ''),
    hint,
  };

  return {
    features: () => [feature],
    // Registered before the account loads the game, so the page has it from the start
    onSlotCreated(_id, view) {
      const ses = view.webContents.session;
      if (typeof ses.registerPreloadScript === 'function') {
        if (!ses.getPreloadScripts().some((p) => p.filePath === framePath)) ses.registerPreloadScript({ type: 'frame', filePath: framePath });
      } else {
        ses.setPreloads([...new Set([...ses.getPreloads(), framePath])]);
      }
    },
    onSlotRemoved(id) {
      status.delete(id);
      pushed.delete(id);
    },
  };
};
