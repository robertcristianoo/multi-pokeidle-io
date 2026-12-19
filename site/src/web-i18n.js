// Texts that exist only on the web page (language picker and the note about estimated teams), in the three languages of the project.
(function (root, area) {
  (root.PKI18N_AREAS = root.PKI18N_AREAS || []).push(area);
})(typeof self !== 'undefined' ? self : this, {
  en: {
    'sim.web.lang': 'Language',
    'sim.web.note': 'Web version: the teams are the tracker\'s estimates for the top 1000 of the Ranked ladder. Players outside the top 1000 are not available here. The <a href="https://github.com/robertcristianoo/multi-pokeidle-io/releases/latest" target="_blank" rel="noopener">deck</a> reads the exact teams from the game, which makes the result much more reliable.',
  },
  'pt-BR': {
    'sim.web.lang': 'Idioma',
    'sim.web.note': 'Versão web: os times são as estimativas do tracker para o top 1000 do Ranqueado. Jogadores fora do top 1000 não estão disponíveis aqui. O <a href="https://github.com/robertcristianoo/multi-pokeidle-io/releases/latest" target="_blank" rel="noopener">deck</a> lê os times exatos do jogo, o que deixa o resultado bem mais confiável.',
  },
  es: {
    'sim.web.lang': 'Idioma',
    'sim.web.note': 'Versión web: los equipos son las estimaciones del tracker para el top 1000 del Ranked. Los jugadores fuera del top 1000 no están disponibles aquí. El <a href="https://github.com/robertcristianoo/multi-pokeidle-io/releases/latest" target="_blank" rel="noopener">deck</a> lee los equipos exactos del juego, lo que hace el resultado mucho más fiable.',
  },
});
