// Background reads of the saved teams: on by default, switched off from the page, kept across restarts, and a pass stops as soon as
// the switch is off. The game account is a fake page reader and the tracker is not contacted.
const { app, check, finish } = require('./helpers');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSimulator } = require('../src/simulator');
const { createProfileStore } = require('../src/simulator/profiles');
const { createSimSettings } = require('../src/simulator/settings');

const RAW = { id: 777, nome: 'Mega Charizard Y', level: 11060, shiny: true, potencia: 2, quality: 1.726, ivs: { hp: 25, atk: 20, def: 22, spAtk: 26, spDef: 21, speed: 19 }, refino: { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0, speed: 0 } };

app.whenReady().then(async () => {
  let sim = null;
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pksimbg-'));
    const file = path.join(dir, 'settings.json');
    const settings = createSimSettings({ file });
    check(settings.get('autoRead') === true && settings.all().autoRead === true, 'background reads are on by default');
    check(settings.set('autoRead', false) && settings.get('autoRead') === false && createSimSettings({ file }).get('autoRead') === false, 'the switch is saved, and still off after a restart');
    check(settings.set('autoRead', true) && createSimSettings({ file }).get('autoRead') === true, 'the switch can be turned back on, and that is saved too');
    check(!settings.set('unknown', 1) && !settings.set('autoRead', 'yes') && settings.get('autoRead') === true, 'an unknown setting, or a value of another type, is refused');

    // a game account whose page answers every profile request with the same team
    const queue = [];
    const reads = [];
    const slot = { view: { webContents: { isDestroyed: () => false, executeJavaScript: async (code) => {
      if (code.includes('drain')) return queue.splice(0);
      const m = /request\(("(?:[^"\\]|\\.)*")\)/.exec(code);
      if (m) {
        const nick = JSON.parse(m[1]);
        reads.push(nick);
        queue.push({ nick, at: Date.now(), team: [RAW] });
        return 'sent';
      }
      return null;
    } } } };
    const opponents = (due) => ({ stale: () => false, body: () => null, refresh: async () => false, due: () => due });
    const make = (due, settingsObj, pause = async () => {}) => createSimulator({
      getSlots: () => [slot],
      store: createProfileStore({ file: path.join(dir, 'profiles-' + Math.random() + '.json') }),
      sampleFile: path.join(dir, 'sample.json'),
      opponents: opponents(due),
      settings: settingsObj,
      pause,
    });

    // on by default: a pass reads the due players, one at a time
    sim = make(['Amy', 'Bo'], createSimSettings({ file: path.join(dir, 'fresh.json') }));
    await sim.refreshPass();
    check(reads.join() === 'Amy,Bo', 'with the default setting a pass reads the due teams through the open account');
    sim.close();

    // off: a pass asks the game for nothing
    reads.length = 0;
    const off = createSimSettings({ file: path.join(dir, 'off.json') });
    off.set('autoRead', false);
    sim = make(['Cy'], off);
    await sim.refreshPass();
    check(reads.length === 0, 'with the switch off a pass sends no profile request');
    sim.close();

    // switched off while a pass runs: the pass stops before its next read
    reads.length = 0;
    const later = createSimSettings({ file: path.join(dir, 'later.json') });
    sim = make(['Di', 'Ed', 'Fu'], later, async () => { later.set('autoRead', false); });
    await sim.refreshPass();
    check(reads.join() === 'Di', 'turning the switch off during a pass stops it after the read in progress');
    sim.close();
  } catch (err) {
    console.error(err);
    check(false, `unexpected error: ${err.message}`);
  }
  sim?.close();
  finish();
});
