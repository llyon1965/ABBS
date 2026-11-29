# NUKEM! - design (for sign-off; nothing is built yet)

A port of `GAMES_128_12.bas` (lines 50000-54700, "Nuke 'em til they glow").
This is a PvP game BY DESIGN, so this document is mostly about the safeguards
(the user's policy: "PvP with safeguards"). Credit-free apart from one reward
(500 BBS credits for conquering the world), which is NOT ported.

## 1. What the original is

Twenty country slots (America, England, W.Germany, Canada, Italy; Russia,
Poland, E.Germany, Cuba, China; Australia, Sweden, Israel, Japan, S.Africa;
Iran, Egypt, Iraq, Libya, Lebanon - four "blocs" of five). A member SEIZES one
unowned country and becomes its ruler. Each country starts with 75 million
people, $25 million, a "state of the union" (morale) of 16 and a fair tax.

**A day** gives a ruler a number of MOVES (set by the sysop; the new-day reset
is `PEEK(2954)+1`). Each move is one full cycle:

1. **Taxes.** Rate 1 low / 2 fair / 3 high / 4 squeeze. Income this move =
   population x rate / 9. Morale changes +1 / 0 / -1 / -2 per move.
2. **Social programs.** The minimum is 10% of population. Spending under 90%
   of it costs 1 morale, spending nothing costs 2, spending over it adds
   0.1 x the excess.
3. **Defense / propaganda split.** What is left is divided between a defense
   budget and a propaganda budget.
4. **Buying.** Plutonium 7, electronics 4, delivery system 3, reactor 30, spy 5,
   anti-sabotage "sabasnoop" 8, technician 10.
5. **Implement phase** (two actions per move): assemble missiles (one each of
   plutonium, electronics, delivery system, technician per missile); start
   reactors (normal start: 80% for 1 lb of plutonium per reactor; "go for
   broke": 25% a reactor EXPLODES killing up to a third of your own people, 50%
   1 lb, 25% 5 lbs); convert missiles to interceptors; remove booby traps with
   sabasnoops; spy on a country (the more spies, the more you learn).
6. **Nuke'em phase:** (1) launch missiles at a country, (2) buy propaganda,
   (3) sabotage.
7. **Current events** (50% a move): good or bad luck (stolen missile, morale
   up or down, UFOs, defectors, a stock-market bonus, an extra turn lost or
   gained, a super-virus).

Morale under 1 means **revolution**: you lose most people, money and arms
(self-inflicted by squeezing taxes).

**The player-versus-player part:**
- **A missile** kills 2-10 million (two dice of 1-5 added) of the target's
  people. The target's INTERCEPTORS stop it 65% of the time (each uses up one).
  A target with booby-trapped missiles blows up the ATTACKER's own missile,
  killing 1-5 million of the attacker's people.
- **Propaganda:** each point spent (up to 10) has a 57% chance to move a million
  of the target's people to YOU.
- **Sabotage:** spies are sent at a target with missiles; each has a 60% chance
  to booby-trap one of the target's missiles (the target then hurts ITSELF when
  it launches) and 40% to be caught and killed.
- **Spying** has a 19% chance of being caught, and the victim is named in the
  news.
- **The virus:** a ruler with the super-virus can give it to another country
  (4 moves of 1 million people and 1 morale lost each).
- **Destruction:** a country at 0 people becomes "glowing" and is OUT of the
  game for everyone until a reset; its ruler's record is wiped and they must
  seize another country (if none is free, the game says it is full).
- **Winning:** ten countries destroyed "conquers the world": 500 BBS credits,
  a Hall of Fame entry, and the WHOLE GAME RESETS for everybody.
- **News:** a shared feed names members and countries ("X declares war on Y",
  "X blasted Y", "Y caught X spying", "X seized N million from Y").
- Also a one-line note to the next player (free text, bad-words filtered) and a
  sysop editor.

## 2. Why it needs safeguards (what can go wrong for real members)

Everything above happens to an OFFLINE victim:
1. A member can be **wiped out and locked out** while away (their country glows;
   if all 20 slots are gone the game is full for newcomers).
2. Anyone can burn the **unowned** countries too, removing slots from the world.
3. A **dog-pile** can destroy one member in a single day.
4. The world **reset** erases everyone's progress when one member wins.
5. Real **handles** appear in the news beside "blasted".
6. The theme is mass casualties, aimed (in effect) at named members, on
   countries that are real nations in 2026 (Iran, Israel, Iraq, Libya,
   Lebanon...).

## 3. The safeguards proposed

| # | Safeguard | Number |
|---|-----------|--------|
| S1 | **Nobody is eliminated.** A country cannot be destroyed by another member. Reducing it to the floor (15 million people) is a KNOCKOUT: the attacker scores it, the victim is restored to a fresh start (75 million, starter arms, the arsenal lost) and keeps their seat. | floor 15 |
| S2 | **Knockout shield.** A knocked-out country cannot be attacked again for... | 48 hours |
| S3 | **Newcomer shield.** A new ruler cannot be attacked for their first... | 3 days |
| S4 | **Dormant countries are untouchable.** A ruler away for more than... | 5 days |
| S5 | **A daily cap on what one country can suffer.** At most this many attack actions against it, and at most this share of its current people lost to other members, per UTC day. | 3 actions, 40% |
| S6 | **Unowned countries cannot be attacked** (no practice-target burning, no lost slots). | - |
| S7 | **A campaign, not a reset.** The first ruler to score 10 knockouts wins the campaign: a Hall of Fame entry; then a NEW campaign starts (every country back to a fresh start, everyone keeps their seat). No credits are paid. | 10 |
| S8 | **Victims are told.** Next visit, a private list of what was done to you (who, what, how much). The public news names COUNTRIES; the ruler list names members (as the original did). | - |
| S9 | **No free text** except nothing: no "note to the next player", fixed nation names, no member-typed text anywhere. | - |
| S10 | **Self-harm tamed.** Squeeze-tax revolutions and reactor explosions stay (they only hurt the player), because they are the game's risk. | - |

## 4. Content changes proposed

- **Fictional nations** (twenty invented names in four blocs) instead of the
  real ones, and plain "casualties" wording for the results instead of the
  original's cheerful "good shooting!". The game stays a cold-war strategy game
  about missiles and spies; it just stops being about real nations.
- The cheeky tone (cooties, UFOs) stays.

## 5. What is kept, simplified or dropped

- KEPT: taxes, social programs, the budget split, all seven purchases, the
  implement phase, reactors (normal and go-for-broke), interceptors, spying,
  sabotage (but each booby trap fires ONCE: the original never used one up, so
  one trap spoiled every launch until removed), propaganda, the random events,
  the virus (inside the same caps), moves per day.
- FIXED: spying with more than 9 spies showed nothing (an out-of-range
  `ON...GOTO`); sabotage OVERWROTE a target's trap count instead of adding;
  none of the original's per-day limits existed.
- DROPPED: the 500-credit reward, the note to the next player, the sysop
  editor (becomes SQL), the "game full" message (nobody is ever removed).

## 6. Data model (all new tables, `CREATE TABLE IF NOT EXISTS`)

| Table | Holds |
|-------|-------|
| `nk_countries` | one row per nation (1-20): name, bloc, `ruler_id` (NULL if unowned) and every stat of the original (population, moves, money, tax, missiles, plutonium, electronics, delivery systems, spies, sabasnoops, technicians, reactors, virus, interceptors, morale, booby traps, knockouts), plus `last_played_day`, `shield_until`, `day`, `attacks_today`, `lost_today` |
| `nk_log` | every hostile act: day, attacker, target, kind, amount (for the daily caps and S8) |
| `nk_news` | the public feed (country names) |
| `nk_fame` | campaign winners |
| `nk_meta` | the campaign number |

All changes in transactions; the attack functions re-read the target INSIDE the
transaction and apply the caps there, so two attackers cannot both slip under a
limit.

## 7. Where the code goes

- `src/nukem/engine.ts` - the economy, purchases, missile and sabotage maths,
  events (PURE, injectable random source).
- `src/nukem/store.ts` - the tables, the caps and shields, atomic attack
  functions.
- `src/games/nukem.ts` - the screens.
- `npm run nk-check` - a self-check of the pure rules and of the caps.

## 8. Questions for the approver

1. **Fictional nations and "casualties" wording** (section 4)?
2. **The safeguard numbers** (S1-S7): floor 15 million, 48-hour knockout shield,
   3-day newcomer shield, 5 days dormant, 3 attack actions and 40% loss per
   country per day, 10 knockouts to win a campaign.
3. **No elimination:** a knockout restarts the victim at 75 million with a fresh
   arsenal, instead of putting them out of the game.
4. **No credits**, no note to the next player.
5. **Keep the virus?** (A minor, comic, capped PvP effect; it is the easiest
   thing to drop if you would rather.)
6. **Moves per day:** the original took it from a sysop setting; I suggest 6.
