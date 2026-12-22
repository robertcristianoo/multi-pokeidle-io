# Charizard — ficha de PokeIdle

Ficha de un pokemon de PokeIdle, un MMO idle de pokemon. Los números son los del juego, que tiene reglas propias: usa la regla de cálculo del final de esta ficha, y no la de los juegos oficiales.

## El pokemon

- Especie: Charizard (#6) — FIRE / FLYING
- Shiny: no
- Nivel: 2,570
- Potencia: P2 (+5% en todos los stats)
- Calidad: 1.6 (mejor que el 99% de los nacimientos)
- IV total: 162 de 192
- Nota de la Calculadora: 3.704 de 10 (Razonable)
- Poder (⚔): 10,077
- HP de combate: 66,804 (el HP del stat × 12)

## Stats

| Stat | Base de la especie | IV (1–32) | Stat actual (nivel 2,570) |
|---|---|---|---|
| HP | 78 | 27 | 5,567 |
| ATK | 84 | 27 | 5,424 |
| DEF | 78 | 27 | 5,188 |
| SP.ATK | 109 | 27 | 6,406 |
| SP.DEF | 85 | 27 | 5,463 |
| SPD | 100 | 27 | 6,495 |
| Total | 534 | 162 | 34,543 |

## TMs y Z-Move

- Z-Move: Z-Move FIRE (el TM elemental de FIRE: movimiento permanente, además de los de la especie) — es el TM del Inicial (el de las 300.000 derrotas): un Z-Move con la mitad del daño de un Z-Move de disco
- Categoría: Especial — el daño usa el SP.ATK de este pokemon (6,406) contra el SP.DEF del objetivo; el dueño cambia entre Físico y Especial en la ficha (5 min de espera entre cambios)
- Power: 1,400 en PvE (hunt, Bosses y Raid) · 900 en PvP (Clasificatoria, Amistoso, Gimnasio, Guerra de Guilds, Campeonato y Entrenamiento)
- STAB: siempre, ×1.5 — el tipo del Z-Move es siempre uno de los tipos del propio pokemon
- Cooldown: 60 s antes del descuento del Speed; en este pokemon, 57.47 s (Speed base 100 e IV de Speed 27: descuento del 4.22%)
- Área: 3×3 centrada en el objetivo, en la hunt; en PvP golpea solo al objetivo
- Entra en la rotación de combate junto con los movimientos de la especie.
- TM AoE: no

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
