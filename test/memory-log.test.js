// Memory log: one JSON line per sample with the process sizes, the heap and DOM counters of each account read from a real
// page through the debugger, the features that are on, and the rotation of a large file.
const { app, check, finish } = require('./helpers');
const fs = require('fs');
const path = require('path');
const { BaseWindow, WebContentsView } = require('electron');
const { createMemoryLog } = require('../src/memory-log');

app.whenReady().then(async () => {
  try {
    const win = new BaseWindow({ show: false, width: 400, height: 300 });
    const view = new WebContentsView();
    win.contentView.addChildView(view);
    await view.webContents.loadURL('data:text/html,<div>a</div><div>b</div>');

    const file = path.join(app.getPath('userData'), 'memory-log.jsonl');
    const log = createMemoryLog({ file, getSlots: () => [{ id: 1, view }], features: () => ['auto-x'] });
    const lines = () => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

    await log.sample();
    let [s] = lines();
    check(s.total.ws > 0 && s.main.ws > 0, 'records the app and main process sizes');
    check(process.platform !== 'win32' || (s.main.private > 0 && s.accounts[0].private > 0), 'records private bytes on Windows');
    check(s.accounts[0].ws > 0 && s.accounts[0].on.join() === 'auto-x', 'records the account process and its features');
    check(s.accounts[0].heap === undefined, 'without the debugger there are no heap figures');
    check(!view.webContents.debugger.isAttached(), 'and it does not attach the debugger');

    view.webContents.debugger.attach('1.3');
    await log.sample();
    s = lines()[1];
    check(s.accounts[0].heap >= 0 && s.accounts[0].nodes > 0 && s.accounts[0].pageMin >= 0, 'reads heap, DOM and page age');
    check(view.webContents.debugger.isAttached(), 'and leaves the debugger attached');

    const small = createMemoryLog({ file, getSlots: () => [], maxBytes: 10 });
    await small.sample();
    check(lines().length === 1 && fs.existsSync(file.replace('.jsonl', '.old.jsonl')), 'rotates a large file');
  } catch (err) {
    check(false, `unexpected error: ${err.stack || err}`);
  }
  finish();
});
