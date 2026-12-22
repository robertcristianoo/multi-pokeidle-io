// When the ranking was read and when the next reading is due, for the line shown beside the list of players. Pure (no DOM): the page and
// the tests share this copy. The site workflow (.github/workflows/simulator-site.yml) reads the tracker at minute 23 UTC every six hours,
// and the deck downloads that same published reading, so one rule serves both. The reading is published some minutes after its slot
// (longer when many players changed), so the next time is a "from" time, never a promise.
(function (root) {
  'use strict';

  const HOUR = 60 * 60 * 1000;
  const PERIOD = 6 * HOUR;
  const MINUTE = 23; // minute of the hour (UTC) the workflow starts at
  const LATE_AFTER = 2 * HOUR; // an update this long past its slot is reported as late rather than as coming

  // The first reading slot after `at` (a Date or a time in ms), as a time in ms: 00:23, 06:23, 12:23 or 18:23 UTC.
  function nextReading(at) {
    const t = at instanceof Date ? at.getTime() : Number(at);
    if (!Number.isFinite(t)) return null;
    const d = new Date(t);
    const base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, MINUTE);
    return base + (Math.floor((t - base) / PERIOD) + 1) * PERIOD;
  }

  // What the line says: { readAt, nextAt, late } as times in ms, or null when the reading has no valid time.
  function status(readAt, now) {
    const read = readAt instanceof Date ? readAt.getTime() : Date.parse(readAt);
    if (!Number.isFinite(read)) return null;
    const next = nextReading(read);
    const t = now instanceof Date ? now.getTime() : Number(now);
    return { readAt: read, nextAt: next, late: Number.isFinite(t) && t > next + LATE_AFTER };
  }

  const api = { nextReading, status, PERIOD, MINUTE, LATE_AFTER };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SimRefresh = api;
})(typeof window !== 'undefined' ? window : globalThis);
