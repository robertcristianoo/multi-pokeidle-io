// The 18 PvP passives: the type each one belongs to and when it acts. The names are the game's own; the effect texts are in the
// translation files (sim.passive.<id>). Which species has which passive comes from ../catalogo/passivas.js, through SimUnits.passiveOf.
(function (root) {
  'use strict';
  const LIST = [
    ['rocky_helmet', 'Rocky Helmet', 'ROCK', 'start'], ['rain_dance', 'Rain Dance', 'WATER', 'start'], ['swarm', 'Swarm', 'BUG', 'start'],
    ['intimidate', 'Intimidate', 'DRAGON', 'start'], ['iron_defense', 'Iron Defense', 'STEEL', 'start'],
    ['burn', 'Burn', 'FIRE', 'cycle'], ['poison', 'Poison', 'POISON', 'cycle'], ['freeze', 'Freeze', 'ICE', 'cycle'], ['paralyze', 'Paralyze', 'ELECTRIC', 'cycle'],
    ['leech_seed', 'Leech Seed', 'GRASS', 'cycle'], ['dig', 'Dig', 'GROUND', 'cycle'], ['confusion', 'Confusion', 'PSYCHIC', 'cycle'], ['fear', 'Fear', 'GHOST', 'cycle'],
    ['rock_smash', 'Rock Smash', 'FIGHTING', 'cycle'], ['whirlwind', 'Whirlwind', 'FLYING', 'cycle'], ['assurance', 'Assurance', 'DARK', 'cycle'], ['charm', 'Charm', 'FAIRY', 'cycle'],
    ['recover', 'Recover', 'NORMAL', 'heal'],
  ];
  const BY_ID = new Map(LIST.map(([id, name, type, when]) => [id, { id, name, type, when }]));
  root.SimPassives = { list: LIST.map(([id]) => BY_ID.get(id)), get: (id) => BY_ID.get(id) || null, WHEN: ['start', 'cycle', 'heal'] };
})(window);
