// Settings of the web build. SIM_API: base URL of an optional proxy that answers GET /player?nick=<nick> with
// { ok, nick, entries } for players outside the published ranking reading (the browser cannot call the tracker directly).
// Leave it empty to serve only the players in adversarios.json. The build script can overwrite this file (--api).
window.SIM_API = '';
