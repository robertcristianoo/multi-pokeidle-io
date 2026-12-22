// Settings of the PvP simulator window, kept in a small JSON file in the user data folder so they survive restarts and language
// changes. Only the keys of DEFAULTS exist; a value of another type, or an unknown key, is refused.
const fs = require('fs');
const path = require('path');

const DEFAULTS = Object.freeze({
  autoRead: true, // read the saved teams the tracker shows out of date, in the background, while an account is open
});

function createSimSettings({ file }) {
  let data = null;
  const load = () => {
    if (data) return data;
    data = { ...DEFAULTS };
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const k of Object.keys(DEFAULTS)) if (typeof saved[k] === typeof DEFAULTS[k]) data[k] = saved[k];
    } catch { /* no saved settings yet: the defaults */ }
    return data;
  };
  return {
    get: (key) => load()[key],
    all: () => ({ ...load() }),
    set(key, value) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key) || typeof value !== typeof DEFAULTS[key]) return false;
      load()[key] = value;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
      return true;
    },
  };
}

module.exports = { createSimSettings, DEFAULTS };
