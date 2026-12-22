# Charizard — ficha do PokeIdle

Ficha de um pokemon do PokeIdle, um MMO idle de pokemon. Os números são os do jogo, que tem regras próprias: use a regra de cálculo do fim desta ficha, e não a dos jogos oficiais.

## O pokemon

- Espécie: Charizard (#6) — FIRE / FLYING
- Shiny: não
- Nível: 2,570
- Potência: P2 (+5% em todos os stats)
- Qualidade: 1.6 (melhor que 99% dos nascimentos)
- IV somado: 162 de 192
- Nota da Calculadora: 3.704 de 10 (Razoável)
- Poder (⚔): 10,077
- HP de combate: 66,804 (o HP do stat × 12)

## Stats

| Stat | Base da espécie | IV (1–32) | Stat atual (nível 2,570) |
|---|---|---|---|
| HP | 78 | 27 | 5,567 |
| ATK | 84 | 27 | 5,424 |
| DEF | 78 | 27 | 5,188 |
| SP.ATK | 109 | 27 | 6,406 |
| SP.DEF | 85 | 27 | 5,463 |
| SPD | 100 | 27 | 6,495 |
| Total | 534 | 162 | 34,543 |

## TMs e Z-Move

- Z-Move: Z-Move FIRE (o TM elemental de FIRE: golpe permanente, a mais dos golpes da espécie) — é o TM do Inicial (o dos 300.000 abates): um Z-Move com metade do dano de um Z-Move de disco
- Categoria: Especial — o dano usa o SP.ATK deste pokemon (6,406) contra o SP.DEF do alvo; o dono troca entre Físico e Especial na ficha (5 min de espera entre trocas)
- Power: 1,400 no PvE (hunt, Bosses e Raid) · 900 no PvP (Ranqueado, Amistoso, Ginásio, Guerra de Guilds, Campeonato e Treinamento)
- STAB: sempre, ×1.5 — o tipo do Z-Move é sempre um dos tipos do próprio pokemon
- Cooldown: 60 s antes do desconto do Speed; neste pokemon, 57.47 s (Speed base 100 e IV de Speed 27: desconto de 4.22%)
- Área: 3×3 centrada no alvo, na hunt; no PvP acerta só o alvo
- Entra na rotação de combate junto com os golpes da espécie.
- TM AoE: não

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
