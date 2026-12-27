// Memory history of the app, to find out what makes an account grow over time.
//
// Every INTERVAL_MS one JSON line goes to memory-log.jsonl in the data folder: private bytes, working set and peak of the
// main, GPU and account processes, and for each account the JavaScript heap, DOM counters, page age and the features that
// are on. The file stays on this computer. When it passes MAX_BYTES it is renamed to memory-log.old.jsonl and a new one starts.
//
// Heap and DOM figures come from the DevTools debugger the app already keeps attached to the game page; when it is not
// attached they are left out, so this module never attaches or detaches it.

const fs = require('fs');
const { app } = require('electron');

const INTERVAL_MS = 5 * 60000;
const FIRST_MS = 60000;
const MAX_BYTES = 5 * 1024 * 1024;

const mb = (kb) => Math.round((Number(kb) || 0) / 1024);
const size = (memory) => ({ private: mb(memory?.privateBytes), ws: mb(memory?.workingSetSize), peak: mb(memory?.peakWorkingSetSize) });

async function pageStats(wc) {
  const dbg = wc.debugger;
  if (!dbg.isAttached()) return null;
  await dbg.sendCommand('Performance.enable');
  try {
    const { metrics } = await dbg.sendCommand('Performance.getMetrics');
    const v = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
    return {
      heap: mb(v.JSHeapUsedSize / 1024),
      heapTotal: mb(v.JSHeapTotalSize / 1024),
      nodes: v.Nodes,
      documents: v.Documents,
      listeners: v.JSEventListeners,
      pageMin: Math.round((v.Timestamp - v.NavigationStart) / 60),
    };
  } finally {
    await dbg.sendCommand('Performance.disable').catch(() => {});
  }
}

function createMemoryLog({
  file,
  getSlots,
  features = () => [],
  metrics = () => app.getAppMetrics(),
  now = () => new Date(),
  maxBytes = MAX_BYTES,
}) {
  let timer = null;

  async function account(slot, byPid) {
    const entry = { id: slot.id };
    try {
      const wc = slot.view.webContents;
      Object.assign(entry, size(byPid.get(wc.getOSProcessId())?.memory), { on: features(slot.id) });
      Object.assign(entry, await pageStats(wc));
    } catch (err) {
      entry.error = String(err?.message ?? err); // a closing page still gets its line
    }
    return entry;
  }

  async function snapshot() {
    const all = metrics();
    const byPid = new Map(all.map((m) => [m.pid, m]));
    const sum = (key) => mb(all.reduce((s, m) => s + (m.memory?.[key] ?? 0), 0));
    return {
      at: now().toISOString(),
      total: { private: sum('privateBytes'), ws: sum('workingSetSize') },
      main: size(all.find((m) => m.type === 'Browser')?.memory),
      gpu: size(all.find((m) => m.type === 'GPU')?.memory),
      accounts: await Promise.all(getSlots().map((slot) => account(slot, byPid))),
    };
  }

  async function sample() {
    try {
      const line = `${JSON.stringify(await snapshot())}\n`;
      const used = await fs.promises.stat(file).then((s) => s.size, () => 0);
      if (used > maxBytes) await fs.promises.rename(file, file.replace(/(\.jsonl)?$/, '.old.jsonl'));
      await fs.promises.appendFile(file, line);
    } catch (err) {
      console.error('memory log: could not write the sample:', err?.message ?? err);
    }
  }

  function start() {
    stop();
    const next = (ms) => {
      timer = setTimeout(async () => {
        await sample();
        next(INTERVAL_MS);
      }, ms);
      timer.unref?.();
    };
    next(FIRST_MS);
  }

  function stop() {
    clearTimeout(timer);
    timer = null;
  }

  return { sample, snapshot, start, stop };
}

module.exports = { createMemoryLog, INTERVAL_MS, MAX_BYTES };
