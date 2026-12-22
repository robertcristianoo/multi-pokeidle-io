# Bastiodon — ficha de PokeIdle

Ficha de un pokemon de PokeIdle, un MMO idle de pokemon. Los números son los del juego, que tiene reglas propias: usa la regla de cálculo del final de esta ficha, y no la de los juegos oficiales.

## El pokemon

- Especie: Bastiodon (#411) — ROCK / STEEL
- Shiny: sí
- Nivel: 5,367
- Potencia: P1 (sin bonus)
- Calidad: 1.344 (mejor que el 78% de los nacimientos)
- IV total: 118 de 192
- Nota de la Calculadora: 6.352 de 10 (Poderoso)
- Poder (⚔): 34,295
- HP de combate: 194,460 (el HP del stat × 12)

## Stats

| Stat | Base de la especie | Refinado | IV (1–32) | Stat actual (nivel 5,367) |
|---|---|---|---|---|
| HP | 60 | +2 | 7 | 16,205 |
| ATK | 52 | +3 | 32 | 24,273 |
| DEF | 168 | +3 | 28 | 46,302 |
| SP.ATK | 47 | +2 | 16 | 16,522 |
| SP.DEF | 138 | +2 | 11 | 33,044 |
| SPD | 30 | 0 | 24 | 16,631 |
| Total | 495 | +12 | 118 | 152,977 |

## TMs y Z-Move

- Z-Move: Z-Move ROCK (el TM elemental de ROCK: movimiento permanente, además de los de la especie)
- Categoría: Físico — el daño usa el ATK de este pokemon (24,273) contra la DEF del objetivo; el dueño cambia entre Físico y Especial en la ficha (5 min de espera entre cambios)
- Power: 2,800 en PvE (hunt, Bosses y Raid) · 1,800 en PvP (Clasificatoria, Amistoso, Gimnasio, Guerra de Guilds, Campeonato y Entrenamiento)
- STAB: siempre, ×1.5 — el tipo del Z-Move es siempre uno de los tipos del propio pokemon
- Cooldown: 60 s antes del descuento del Speed; en este pokemon, 59.33 s (Speed base 30 e IV de Speed 24: descuento del 1.13%)
- Área: 3×3 centrada en el objetivo, en la hunt; en PvP golpea solo al objetivo
- Entra en la rotación de combate junto con los movimientos de la especie.
- TM AoE: sí — en la hunt, todos los movimientos de este pokemon golpean en área (11×11, centro en el héroe), y el Z-Move sigue con su 3×3 en el objetivo; en PvP cada movimiento golpea a un solo objetivo

Descuento del Speed en el cooldown de los movimientos (el Z-Move incluido): potencial = Speed base de la especie ÷ 20 hasta 120 (por encima, 6 + (Speed base − 120) ÷ 40), como máximo 7%; descuento = potencial × IV de Speed ÷ 32.

## Cómo calcula el juego

- Stat = (base + refinado + 2 × IV) × (nivel ÷ 100) × calidad^exponente × potencia × shiny × legendario
- Exponente de la calidad: 0.95 en HP y SPD; 0.8 en ATK, DEF, SP.ATK y SP.DEF
- Potencia: P1 ×1 · P2 ×1.05 · P3 ×1.1 · P4 ×1.25 · P5 ×2
- Shiny: ×3 en todos los stats
- Legendario o Mítico: ×4 en todos los stats (por especie)
- IV: de 1 a 32 por stat (6 a 192 en total) · Calidad: de 0.8 a 1.8
- El refinado es el "+N" comprado con piedras: suma en la base, antes del IV y de todo multiplicador.
- La Nota de la Calculadora va de 0 a 10 DENTRO de la especie: 0 es su peor nacimiento posible, 10 es P5 + shiny + IV máximo. Evolucionar nunca baja la nota. Los legendarios no tienen nota.
