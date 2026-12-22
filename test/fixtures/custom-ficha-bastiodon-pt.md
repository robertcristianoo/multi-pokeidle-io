# Bastiodon — ficha do PokeIdle

Ficha de um pokemon do PokeIdle, um MMO idle de pokemon. Os números são os do jogo, que tem regras próprias: use a regra de cálculo do fim desta ficha, e não a dos jogos oficiais.

## O pokemon

- Espécie: Bastiodon (#411) — ROCK / STEEL
- Shiny: sim
- Nível: 5,367
- Potência: P1 (sem bônus)
- Qualidade: 1.344 (melhor que 78% dos nascimentos)
- IV somado: 118 de 192
- Nota da Calculadora: 6.352 de 10 (Poderoso)
- Poder (⚔): 34,295
- HP de combate: 194,460 (o HP do stat × 12)

## Stats

| Stat | Base da espécie | Refino | IV (1–32) | Stat atual (nível 5,367) |
|---|---|---|---|---|
| HP | 60 | +2 | 7 | 16,205 |
| ATK | 52 | +3 | 32 | 24,273 |
| DEF | 168 | +3 | 28 | 46,302 |
| SP.ATK | 47 | +2 | 16 | 16,522 |
| SP.DEF | 138 | +2 | 11 | 33,044 |
| SPD | 30 | 0 | 24 | 16,631 |
| Total | 495 | +12 | 118 | 152,977 |

## TMs e Z-Move

- Z-Move: Z-Move ROCK (o TM elemental de ROCK: golpe permanente, a mais dos golpes da espécie)
- Categoria: Físico — o dano usa o ATK deste pokemon (24,273) contra a DEF do alvo; o dono troca entre Físico e Especial na ficha (5 min de espera entre trocas)
- Power: 2,800 no PvE (hunt, Bosses e Raid) · 1,800 no PvP (Ranqueado, Amistoso, Ginásio, Guerra de Guilds, Campeonato e Treinamento)
- STAB: sempre, ×1.5 — o tipo do Z-Move é sempre um dos tipos do próprio pokemon
- Cooldown: 60 s antes do desconto do Speed; neste pokemon, 59.33 s (Speed base 30 e IV de Speed 24: desconto de 1.13%)
- Área: 3×3 centrada no alvo, na hunt; no PvP acerta só o alvo
- Entra na rotação de combate junto com os golpes da espécie.
- TM AoE: sim — na hunt, todos os golpes deste pokemon acertam em área (11×11, centro no herói), e o Z-Move segue no 3×3 do alvo; no PvP cada golpe acerta um alvo só

Desconto do Speed no cooldown dos golpes (o Z-Move inclusive): potencial = Speed base da espécie ÷ 20 até 120 (acima disso, 6 + (Speed base − 120) ÷ 40), no máximo 7%; desconto = potencial × IV de Speed ÷ 32.

## Como o jogo calcula

- Stat = (base + refino + 2 × IV) × (nível ÷ 100) × qualidade^expoente × potência × shiny × lendário
- Expoente da qualidade: 0.95 no HP e no SPD; 0.8 no ATK, DEF, SP.ATK e SP.DEF
- Potência: P1 ×1 · P2 ×1.05 · P3 ×1.1 · P4 ×1.25 · P5 ×2
- Shiny: ×3 em todos os stats
- Lendário ou Mítico: ×4 em todos os stats (vale pela espécie)
- IV: de 1 a 32 em cada stat (6 a 192 somados) · Qualidade: de 0.8 a 1.8
- O refino é o "+N" comprado com pedras: soma na base, antes do IV e de todo multiplicador.
- A Nota da Calculadora vai de 0 a 10 DENTRO da espécie: 0 é o pior nascimento possível dela, 10 é P5 + shiny + IV máximo. Evoluir nunca baixa a nota. Lendário não tem nota.
