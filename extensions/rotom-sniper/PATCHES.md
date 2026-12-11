# Local changes to the Rotom Sniper extension

Source version: 1.5.9 (Chrome installed copy, checked on 10 December 2026). Reapply these when updating:

- `injected.js`: toast title and message are HTML-escaped before `innerHTML` (only `<b>`, `</b>` and `<br>` are kept); the
  purchase log uses format placeholders instead of a template string (CodeQL findings), marked `[multi-pokeidle-io]`.
- `cockpit.js`: the buy quantity text is coerced with `Number(...)`, and the PokeIdle tab check uses a strict
  `pokeidle.io` host regex instead of `includes`.
  The same host regex replaces `includes('pokeidle.io')` in `checarJogoAberto`.
