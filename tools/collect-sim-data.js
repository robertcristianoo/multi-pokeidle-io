// Reads the top of the Ranked ladder from the public tracker and writes the reading the web simulator publishes.
//   node tools/collect-sim-data.js <out.json> [--limit 2000]
//   node tools/collect-sim-data.js <out.json> [--limit 2000] [--previous <file or https URL>]
// A full reading of 2000 players takes up to about 35 minutes at the tracker's pace (four requests per second). With --previous (the
// reading published before), only the players whose points changed are read again. Exits with 1 (and writes nothing) when the tracker
// answers with too little, so a scheduled run keeps the last published data.
const fs = require('fs');
const path = require('path');
const tracker = require('../src/simulator/tracker');

// The earlier reading, or null when it cannot be had: a reading that is missing or broken only means a full reading.
async function loadPrevious(source) {
  if (!source) return null;
  try {
    const raw = /^https?:\/\//i.test(source) ? await (await fetch(source, { signal: AbortSignal.timeout(30000) })).text() : fs.readFileSync(source, 'utf8');
    const j = JSON.parse(raw);
    return j && Array.isArray(j.jogadores) ? j : null;
  } catch (err) {
    console.log(`no previous reading (${err.message}); reading everything`);
    return null;
  }
}

async function main() {
  const out = process.argv[2];
  if (!out) { console.error('usage: node tools/collect-sim-data.js <out.json> [--limit 2000]'); process.exit(2); }
  const li = process.argv.indexOf('--limit');
  const limit = li >= 0 ? Math.max(1, Math.min(tracker.MAX_LIMIT, Number(process.argv[li + 1]) || tracker.DEFAULT_LIMIT)) : tracker.DEFAULT_LIMIT;
  const pi = process.argv.indexOf('--previous');
  const previous = await loadPrevious(pi >= 0 ? process.argv[pi + 1] : null);
  const res = await tracker.collectTop({ catalog: tracker.loadCatalog(), limit, previous, signal: AbortSignal.timeout(65 * 60 * 1000) });
  console.log(`${res.jogadores.length} players: ${res.lidos} read from the tracker, ${res.reaproveitados} carried over${res.desatualizados ? `, ${res.desatualizados} kept from before` : ''}${res.parcial ? ` (partial: ${res.motivo})` : ''}`);
  if (res.jogadores.length < 20) { console.error('the tracker answered with too little; nothing written'); process.exit(1); }
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(res));
}
main().catch((err) => { console.error('collection failed:', err.message); process.exit(1); });
