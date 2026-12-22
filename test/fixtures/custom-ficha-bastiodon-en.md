# Bastiodon — PokeIdle sheet

Sheet of a pokemon from PokeIdle, an idle pokemon MMO. The numbers are the game's own, and it has its own rules: use the calculation rule at the end of this sheet, not the one from the official games.

## The pokemon

- Species: Bastiodon (#411) — ROCK / STEEL
- Shiny: yes
- Level: 5,367
- Potency: P1 (no bonus)
- Quality: 1.344 (better than 78% of births)
- Total IV: 118 of 192
- Calculator Score: 6.352 of 10 (Powerful)
- Power (⚔): 34,295
- Battle HP: 194,460 (the HP stat × 12)

## Stats

| Stat | Species base | Refine | IV (1–32) | Current stat (level 5,367) |
|---|---|---|---|---|
| HP | 60 | +2 | 7 | 16,205 |
| ATK | 52 | +3 | 32 | 24,273 |
| DEF | 168 | +3 | 28 | 46,302 |
| SP.ATK | 47 | +2 | 16 | 16,522 |
| SP.DEF | 138 | +2 | 11 | 33,044 |
| SPD | 30 | 0 | 24 | 16,631 |
| Total | 495 | +12 | 118 | 152,977 |

## TMs and Z-Move

- Z-Move: Z-Move ROCK (the ROCK elemental TM: a permanent move, on top of the species' moves)
- Category: Physical — damage uses this pokemon's ATK (24,273) against the target's DEF; the owner switches between Physical and Special on the sheet (5 min wait between switches)
- Power: 2,800 in PvE (hunt, Bosses and Raid) · 1,800 in PvP (Ranked, Friendly, Gym, Guild War, Championship and Training)
- STAB: always, ×1.5 — the Z-Move type is always one of the pokemon's own types
- Cooldown: 60 s before the Speed discount; on this pokemon, 59.33 s (Speed base 30 and Speed IV 24: 1.13% off)
- Area: 3×3 centered on the target, in hunts; in PvP it hits only the target
- It joins the battle rotation together with the species' moves.
- AoE TM: yes — in hunts, every move of this pokemon hits an area (11×11, centered on the hero), and the Z-Move keeps its own 3×3 on the target; in PvP every move hits a single target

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
