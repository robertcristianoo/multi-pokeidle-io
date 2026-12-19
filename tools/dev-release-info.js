// Build local (`npm run dist`): o package.json fica em 1.0.0 (a versão real só é gravada pelo workflow de Release),
// o que faria o app avisar "Atualizar" para sempre. Grava um release-info.json temporário com a maior versão já publicada
// (removido no postdist) para o app local se comparar com o Release mais recente. `--remove` apaga o arquivo.
// A maior versão vem das tags do git (após um `git fetch --tags`, se houver rede) e do Release mais recente no GitHub:
// as tags locais podem estar atrasadas, e então o app local avisaria "Atualizar" mesmo já sendo a versão mais nova.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const file = path.join(__dirname, '..', 'release-info.json');
const REPO = 'robertcristianoo/multi-pokeidle-io';
const parse = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v).trim()); return m ? [+m[1], +m[2], +m[3]] : null; };
const newer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

async function main() {
  if (process.argv.includes('--remove')) { fs.rmSync(file, { force: true }); return; }
  const found = [];
  try { execSync('git fetch --tags --quiet origin', { stdio: 'ignore', timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }); } catch { /* sem rede ou sem acesso: usa as tags locais */ }
  try {
    const out = execSync('git tag --list "v*" --sort=-v:refname', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    for (const line of out.split('\n')) if (parse(line)) found.push(line.trim());
  } catch { /* fora de um repositório git */ }
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'multi-pokeidle-io-dev-build' }, signal: AbortSignal.timeout(10000) });
    if (res.ok) { const rel = await res.json(); if (!rel.draft && !rel.prerelease && parse(rel.tag_name)) found.push(String(rel.tag_name)); }
  } catch { /* sem internet: fica só com as tags */ }
  let best = null;
  for (const tag of found) if (!best || newer(parse(tag), parse(best))) best = tag;
  if (!best) { console.log('sem tag no git e sem Release: o app usa a versão do package.json'); return; }
  fs.writeFileSync(file, JSON.stringify({ version: best.replace(/^v/, ''), tag: best, local: true }, null, 2));
  console.log(`release-info.json (build local): ${best}`);
}
main();
