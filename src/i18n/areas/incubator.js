// Texts of the auto-incubator: account bar button and log lines (incubator.js).
(function (root, area) {
  if (typeof module !== 'undefined' && module.exports) module.exports = area;
  else (root.PKI18N_AREAS = root.PKI18N_AREAS || []).push(area);
})(typeof self !== 'undefined' ? self : this, {
  en: {
    'incubator.feature.title': 'Auto-incubator: puts a Mystery Egg in every free incubator right away (P4 first, then P3 and P2)',
    'incubator.diag.off': 'Off on this account.',
    'incubator.diag.noGame': 'Waiting for the game: log in on this account.',
    'incubator.diag.paused': 'Paused after 3 failed attempts in a row. It resumes by itself within 10 min.',
    'incubator.diag.connected': 'Incubators in use: {busy} of {total}',
    'incubator.log.on': 'auto-incubator ON',
    'incubator.log.off': 'auto-incubator OFF',
    'incubator.log.placed': '[incubator] Mystery Egg {egg} put in incubator {slot}',
    'incubator.log.refused': '[incubator] the game refused Mystery Egg {egg} in incubator {slot} ({reason})',
    'incubator.log.noResponse': '[incubator] the game did not answer about Mystery Egg {egg} in incubator {slot}',
    'incubator.log.sendFail': '[incubator] could not send the request to the game',
    'incubator.log.paused': '[incubator] 3 attempts in a row failed: paused for {min} min',
  },
  'pt-BR': {
    'incubator.feature.title': 'Auto-chocadeira: coloca um Mystery Egg em cada chocadeira livre na hora (P4 primeiro, depois P3 e P2)',
    'incubator.diag.off': 'Desligada nesta conta.',
    'incubator.diag.noGame': 'Esperando o jogo: faça login nesta conta.',
    'incubator.diag.paused': 'Pausada após 3 tentativas seguidas sem dar certo. Volta sozinha em até 10 min.',
    'incubator.diag.connected': 'Chocadeiras em uso: {busy} de {total}',
    'incubator.log.on': 'auto-chocadeira LIGADA',
    'incubator.log.off': 'auto-chocadeira desligada',
    'incubator.log.placed': '[chocadeira] Mystery Egg {egg} colocado na chocadeira {slot}',
    'incubator.log.refused': '[chocadeira] o jogo recusou o Mystery Egg {egg} na chocadeira {slot} ({reason})',
    'incubator.log.noResponse': '[chocadeira] o jogo não respondeu sobre o Mystery Egg {egg} na chocadeira {slot}',
    'incubator.log.sendFail': '[chocadeira] não foi possível enviar o pedido ao jogo',
    'incubator.log.paused': '[chocadeira] 3 tentativas seguidas falharam: pausada por {min} min',
  },
  es: {
    'incubator.feature.title': 'Auto-incubadora: pone un Mystery Egg en cada incubadora libre al instante (primero P4, luego P3 y P2)',
    'incubator.diag.off': 'Desactivada en esta cuenta.',
    'incubator.diag.noGame': 'Esperando el juego: inicia sesión en esta cuenta.',
    'incubator.diag.paused': 'En pausa tras 3 intentos fallidos seguidos. Se reanuda sola en hasta 10 min.',
    'incubator.diag.connected': 'Incubadoras en uso: {busy} de {total}',
    'incubator.log.on': 'auto-incubadora ACTIVADA',
    'incubator.log.off': 'auto-incubadora desactivada',
    'incubator.log.placed': '[incubadora] Mystery Egg {egg} puesto en la incubadora {slot}',
    'incubator.log.refused': '[incubadora] el juego rechazó el Mystery Egg {egg} en la incubadora {slot} ({reason})',
    'incubator.log.noResponse': '[incubadora] el juego no respondió sobre el Mystery Egg {egg} en la incubadora {slot}',
    'incubator.log.sendFail': '[incubadora] no se pudo enviar el pedido al juego',
    'incubator.log.paused': '[incubadora] fallaron 3 intentos seguidos: en pausa {min} min',
  },
});
