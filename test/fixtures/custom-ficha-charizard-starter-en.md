# Charizard — PokeIdle sheet

Sheet of a pokemon from PokeIdle, an idle pokemon MMO. The numbers are the game's own, and it has its own rules: use the calculation rule at the end of this sheet, not the one from the official games.

## The pokemon

- Species: Charizard (#6) — FIRE / FLYING
- Shiny: no
- Level: 2,570
- Potency: P2 (+5% on every stat)
- Quality: 1.6 (better than 99% of births)
- Total IV: 162 of 192
- Calculator Score: 3.704 of 10 (Fair)
- Power (⚔): 10,077
- Battle HP: 66,804 (the HP stat × 12)

## Stats

| Stat | Species base | IV (1–32) | Current stat (level 2,570) |
|---|---|---|---|
| HP | 78 | 27 | 5,567 |
| ATK | 84 | 27 | 5,424 |
| DEF | 78 | 27 | 5,188 |
| SP.ATK | 109 | 27 | 6,406 |
| SP.DEF | 85 | 27 | 5,463 |
| SPD | 100 | 27 | 6,495 |
| Total | 534 | 162 | 34,543 |

## TMs and Z-Move

- Z-Move: Z-Move FIRE (the FIRE elemental TM: a permanent move, on top of the species' moves) — it is the Starter TM (the 300,000-kill one): a Z-Move with half the damage of a disk Z-Move
- Category: Special — damage uses this pokemon's SP.ATK (6,406) against the target's SP.DEF; the owner switches between Physical and Special on the sheet (5 min wait between switches)
- Power: 1,400 in PvE (hunt, Bosses and Raid) · 900 in PvP (Ranked, Friendly, Gym, Guild War, Championship and Training)
- STAB: always, ×1.5 — the Z-Move type is always one of the pokemon's own types
- Cooldown: 60 s before the Speed discount; on this pokemon, 57.47 s (Speed base 100 and Speed IV 27: 4.22% off)
- Area: 3×3 centered on the target, in hunts; in PvP it hits only the target
- It joins the battle rotation together with the species' moves.
- AoE TM: no

Speed discount on move cooldowns (the Z-Move included): potential = the species' Speed base ÷ 20 up to 120 (above that, 6 + (Speed base − 120) ÷ 40), at most 7%; discount = potential × Speed IV ÷ 32.

## How the game calculates

- Stat = (base + refine + 2 × IV) × (level ÷ 100) × quality^exponent × potency × shiny × legendary
- Quality exponent: 0.95 on HP and SPD; 0.8 on ATK, DEF, SP.ATK and SP.DEF
- Potency: P1 ×1 · P2 ×1.05 · P3 ×1.1 · P4 ×1.25 · P5 ×2
- Shiny: ×3 on every stat
- Legendary or Mythical: ×4 on every stat (by species)
- IV: 1 to 32 per stat (6 to 192 in total) · Quality: 0.8 to 1.8
- Refine is the "+N" bought with stones: it adds to the base, before the IV and every multiplier.
- The Calculator Score goes from 0 to 10 WITHIN the species: 0 is its worst possible birth, 10 is P5 + shiny + max IV. Evolving never lowers the score. Legendaries have no score.
