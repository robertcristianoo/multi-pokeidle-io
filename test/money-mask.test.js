// Money mask (src/ui/money-mask.js): the hint under a coin field spells the amount out in the page language.
const { app, check, finish, waitFor } = require('./helpers');
const { BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ui = path.join(__dirname, '..', 'src');
const html = `<!doctype html><meta charset="utf-8">
<script src="${path.join(ui, 'i18n', 'core.js')}"></script>
<script src="${path.join(ui, 'i18n', 'areas', 'common.js')}"></script>
<script src="${path.join(ui, 'ui', 'i18n.js')}"></script>
<script src="${path.join(ui, 'ui', 'money-mask.js')}"></script>
<input id="a" type="number" data-money="coins"><input id="b" type="number" data-money="gems">`;

app.whenReady().then(async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mm-')), 'page.html');
  fs.writeFileSync(file, html);
  const win = new BrowserWindow({ show: false });
  const run = async (lang) => {
    await win.loadFile(file, { query: { lang } });
    return win.webContents.executeJavaScript(`(() => {
      const set = (id, v) => { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input')); return i.nextElementSibling.textContent; };
      return [set('a', '20000000'), set('b', '1500000000'), set('a', '999'), set('a', '2500')];
    })()`);
  };
  try {
    let r = await run('pt-BR');
    check(r[0] === '= 20 mi Coins' && r[1] === '= 1,5 bi Gemas', `pt-BR: ${JSON.stringify(r)}`);
    check(r[2] === '' && r[3] === '= 2,5 mil Coins', 'pt-BR: no hint below 1,000, thousands as "mil"');
    r = await run('en');
    check(r[0] === '= 20M Coins' && r[1] === '= 1.5B Gems', `en: ${JSON.stringify(r)}`);
  } catch (err) {
    check(false, `unexpected error: ${err.stack || err}`);
  }
  finish();
});
