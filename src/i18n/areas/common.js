// Textos comuns (aparecem em mais de uma área). Formato: ver ../core.js
(function (root, area) {
  if (typeof module !== 'undefined' && module.exports) module.exports = area;
  else (root.PKI18N_AREAS = root.PKI18N_AREAS || []).push(area);
})(typeof self !== 'undefined' ? self : this, {
  en: {
    'common.cancel': 'Cancel',
    'common.close': 'Close',
    'common.save': 'Save',
    'common.on': 'On',
    'common.off': 'Off',
    'common.account': 'Account {id}',
    'common.money.thousand': 'K',
    'common.money.million': 'M',
    'common.money.billion': 'B',
    'common.money.coins': 'Coins',
    'common.money.gems': 'Gems',
    'common.money.hint': '= {value} {unit}',
  },
  'pt-BR': {
    'common.cancel': 'Cancelar',
    'common.close': 'Fechar',
    'common.save': 'Salvar',
    'common.on': 'Ligado',
    'common.off': 'Desligado',
    'common.account': 'Conta {id}',
    'common.money.thousand': 'mil',
    'common.money.million': 'mi',
    'common.money.billion': 'bi',
    'common.money.coins': 'Coins',
    'common.money.gems': 'Gemas',
    'common.money.hint': '= {value} {unit}',
  },
  es: {
    'common.cancel': 'Cancelar',
    'common.close': 'Cerrar',
    'common.save': 'Guardar',
    'common.on': 'Activado',
    'common.off': 'Desactivado',
    'common.account': 'Cuenta {id}',
    'common.money.thousand': 'mil',
    'common.money.million': 'M',
    'common.money.billion': 'mil M',
    'common.money.coins': 'Coins',
    'common.money.gems': 'Gemas',
    'common.money.hint': '= {value} {unit}',
  },
});
