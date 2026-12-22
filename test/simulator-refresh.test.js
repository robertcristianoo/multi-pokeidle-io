// The line beside the list of players: when the ranking was read and from when the next reading is due. The site workflow reads the
// tracker at minute 23 UTC every six hours, so the next time is the first of those slots after the reading. No window, no network.
const { app, check, finish } = require('./helpers');
const R = require('../src/simulator/web/deck/refresh.js');
const fs = require('fs');
const path = require('path');

app.whenReady().then(() => {
  const iso = (ms) => new Date(ms).toISOString();
  check(iso(R.nextReading(new Date('2026-12-22T04:59:26Z'))) === '2026-12-22T06:23:00.000Z', 'a reading finished at 04:59 is followed by the 06:23 slot');
  check(iso(R.nextReading(new Date('2026-12-22T06:23:00Z'))) === '2026-12-22T12:23:00.000Z', 'a reading at exactly its slot is followed by the slot six hours later');
  check(iso(R.nextReading(new Date('2026-12-22T06:22:59Z'))) === '2026-12-22T06:23:00.000Z', 'one second before a slot, the next is that slot');
  check(iso(R.nextReading(new Date('2026-12-22T18:40:00Z'))) === '2026-12-23T00:23:00.000Z', 'after the 18:23 slot the next one is on the following day');
  check(iso(R.nextReading(new Date('2026-12-31T23:59:00Z'))) === '2027-01-01T00:23:00.000Z', 'the next slot crosses the end of the year');
  check(iso(R.nextReading(new Date('2026-12-22T00:10:00Z'))) === '2026-12-22T00:23:00.000Z', 'before the first slot of the day the next is 00:23');
  check(R.nextReading('x') === null && R.nextReading(NaN) === null, 'a time that is not valid has no next reading');
  check(R.nextReading(Date.parse('2026-12-22T04:59:26Z')) === Date.parse('2026-12-22T06:23:00Z'), 'a time in milliseconds works as well as a Date');

  const s = R.status('2026-12-22T04:59:26Z', new Date('2026-12-22T05:30:00Z'));
  check(s && iso(s.readAt) === '2026-12-22T04:59:26.000Z' && iso(s.nextAt) === '2026-12-22T06:23:00.000Z' && s.late === false, 'a reading still before its next slot is not late');
  check(R.status('2026-12-22T04:59:26Z', new Date('2026-12-22T08:00:00Z')).late === false, 'an update less than two hours past its slot is still expected');
  check(R.status('2026-12-22T04:59:26Z', new Date('2026-12-22T08:24:00Z')).late === true, 'an update more than two hours past its slot is reported as late');
  check(R.status(undefined, Date.now()) === null && R.status('not a date', Date.now()) === null, 'a reading without a valid time shows no line');

  // the page shows the line beside the list, in the three languages, and ships the module with the web build
  const deck = path.join(__dirname, '..', 'src', 'simulator', 'web', 'deck');
  const html = fs.readFileSync(path.join(deck, 'index.html'), 'utf8');
  const app_ = fs.readFileSync(path.join(deck, 'app.js'), 'utf8');
  check(html.includes('id="data-info"') && html.indexOf('id="data-info"') < html.indexOf('id="range-box"') && !html.includes('id="data-at"'), 'the line sits above the player list and replaces the pill of the header');
  check(html.includes('src="refresh.js"') && html.indexOf('src="refresh.js"') < html.indexOf('src="app.js"'), 'the page loads the module before its logic');
  check(app_.includes("t(st.late ? 'sim.ui.dataLate' : 'sim.ui.dataNext'"), 'the line says the update is late when it is');
  const T = require('../src/i18n');
  for (const lang of ['en', 'pt-BR', 'es']) {
    T.setLang(lang);
    const a = T.t('sim.ui.dataAt', { time: 'X' });
    const b = T.t('sim.ui.dataNext', { time: 'Y' });
    const c = T.t('sim.ui.dataLate', { time: 'Z' });
    check(a.includes('X') && b.includes('Y') && c.includes('Z') && !a.startsWith('sim.') && !b.startsWith('sim.') && !c.startsWith('sim.'), `the line has its texts in ${lang}`);
  }
  finish();
});
