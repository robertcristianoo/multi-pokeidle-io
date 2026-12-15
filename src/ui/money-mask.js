// Reusable money mask for number inputs (same idea as the Rotom Sniper ceiling field): while typing, a small hint under
// the field spells the amount out in the current language ("= 20 mi Coins", "= 20M Coins", "= 1,5 bi Gemas").
// Load after i18n.js and the common area (src/i18n/areas/common.js). Use:
//   <input type="number" data-money="coins">     ("gems" is the other unit; no value = no unit word)
//   MoneyMask.attach(input, { unit: 'coins' })   for inputs created from script (returns the hint element)
//   MoneyMask.format(20000000, 'coins')          -> "20 mi Coins"
// Amounts below 1,000 show no hint (nothing to spell out).
(function () {
  const compact = (n) => {
    const f = (x) => x.toLocaleString(window.lang, { maximumFractionDigits: 2 });
    // single-letter suffixes (K, M, B) stick to the number; words (mil, mi, bi) are separated by a space
    const join = (x, key) => { const w = t(key); return `${f(x)}${w.length === 1 ? '' : ' '}${w}`; };
    if (n >= 1e9) return join(n / 1e9, 'common.money.billion');
    if (n >= 1e6) return join(n / 1e6, 'common.money.million');
    if (n >= 1e3) return join(n / 1e3, 'common.money.thousand');
    return f(n);
  };

  const unitWord = (unit) => (unit === 'gems' ? t('common.money.gems') : unit === 'coins' ? t('common.money.coins') : '');

  function format(n, unit) {
    const word = unitWord(unit);
    return `${compact(Math.max(0, Number(n) || 0))}${word ? ` ${word}` : ''}`;
  }

  function attach(input, { unit = '' } = {}) {
    if (!input || input.dataset.moneyBound) return null;
    input.dataset.moneyBound = '1';
    const hint = document.createElement('div');
    hint.className = 'money-hint';
    hint.style.cssText = 'color:#a99bb8;font-size:11px;margin-top:2px;min-height:13px;';
    input.insertAdjacentElement('afterend', hint);
    const paint = () => {
      const n = Number(input.value);
      hint.textContent = n >= 1000 ? t('common.money.hint', { value: compact(n), unit: unitWord(unit) }).trim() : '';
    };
    input.addEventListener('input', paint);
    input.addEventListener('change', paint);
    paint();
    hint.repaint = paint; // for values set from script
    return hint;
  }

  function attachAll(root = document) {
    for (const el of root.querySelectorAll('input[data-money]')) attach(el, { unit: el.dataset.money });
  }

  window.MoneyMask = { attach, attachAll, format };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => attachAll());
  else attachAll();
})();
