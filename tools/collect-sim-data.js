// Reads the top of the Ranked ladder from the public tracker and writes the reading the web simulator publishes.
//   node tools/collect-sim-data.js <out.json> [--limit 2000]
// A full reading of 2000 players takes up to about 50 minutes at the tracker's pace (two requests per second). Exits with 1 (and writes
// nothing) when the tracker answers with too little, so a scheduled run keeps the last published data.
const fs = require('fs');
const path = require('path');
const tracker = require('../src/simulator/tracker');

async function main() {
  const out = process.argv[2];
  if (!out) { console.error('usage: node tools/collect-sim-data.js <out.json> [--limit 2000]'); process.exit(2); }
  const li = process.argv.indexOf('--limit');
  const limit = li >= 0 ? Math.max(1, Math.min(tracker.MAX_LIMIT, Number(process.argv[li + 1]) || tracker.DEFAULT_LIMIT)) : tracker.DEFAULT_LIMIT;
  const res = await tracker.collectTop({ catalog: tracker.loadCatalog(), limit, signal: AbortSignal.timeout(65 * 60 * 1000) });
  console.log(`read ${res.jogadores.length} players${res.parcial ? ` (partial: ${res.motivo})` : ''}`);
  if (res.jogadores.length < 20) { console.error('the tracker answered with too little; nothing written'); process.exit(1); }
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(res));
}
main().catch((err) => { console.error('collection failed:', err.message); process.exit(1); });
