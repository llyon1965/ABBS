# All American Wrestling - design (for sign-off; nothing is built yet)

A port of the persistent wrestling game in `GAMES_128_11.bas` (lines
50000-58140), with PvP safeguards as the user decided for the persistent games.
Credit-free (there is no `V` in the game code).

## 1. What the original is

Every member may create ONE wrestler with random abilities. To play, you pick
another member's wrestler and fight it. The opponent is **played by the
computer** from its saved abilities (so nobody has to be online together), you
make every move yourself, and the result updates BOTH records: wins, losses,
divisions 1-11 (a wrestler is promoted when its net wins reach 10 x its
division, gaining +1 to every ability and +5% endurance), a news feed, and a
hall of fame for reaching the top.

So the only "PvP" is that a stranger's wrestler can be beaten, or can beat you,
and records change. Nobody is attacked while online, nothing is destroyed and
no text is sent to anyone.

## 2. Wrestlers

Created once per member (a second call for a new one is only possible if the
sysop deletes the old row).

| Field | How it is set |
|-------|---------------|
| name | typed by the member; 3-24 characters, letters, digits, spaces and `. ' - !` only |
| strength, agility, skill, execution, flexibility | each a random 1-10 |
| endurance | random 1-100 (%), +5 per promotion (may exceed 100) |
| height | random 60-83 inches |
| weight | `3 x height + 1..100` pounds |
| finishing move | the member's choice of six (section 5) |
| wins, losses, division | 0, 0, 1 |

The member may re-roll the abilities up to 10 times before accepting (the
original's limit). The original text calls the member the wrestler's "manager".

## 3. Bouts

- **Choosing an opponent** is from a list of ELIGIBLE wrestlers (section 6),
  not by typing a number.
- **A bout** is turn-based: you choose a move, then the computer takes the
  opponent's turn, until somebody is pinned.
- **Condition.** Each wrestler starts the bout with condition = its endurance.
  Damage lowers it. Resting adds 1-10 to your own.
- **Pins.** A wrestler at 0 or less can be pinned: the referee counts to three
  and there is a 50% chance each time that the pin is broken (the pinned
  wrestler recovers 5 and the bout goes on).
- **The computer's turn** (from the original): if you are pinned it pins you;
  if it is at 0 or less, see "pins"; if YOU are under 10 it uses a finishing
  hold; if IT is under 5 it rests; otherwise it chooses at random among a punch,
  a kick, locking arms (then a lift or a throw, each with its own random move)
  and climbing the ropes (a flying elbow or knee).
- **Your turn.** Normally the main menu (grab, punch, kick, illegal move,
  ropes, rest). When the opponent is under 10 you are offered only the four
  FINISHING HOLDS (cobra twist, camel clutch, sleeper hold, figure four), each
  of which, when it succeeds, removes all the opponent's remaining condition.
- **Expert mode** shortens the menus (the original's `X`).
- **Bout length.** A guard ends any bout that somehow reaches 150 rounds: the
  wrestler with more condition wins by decision (the original had no limit).

## 4. The move engine (one table, used by both sides)

Every move is an attack value A against a defence value B, both raised by a
random 1-20, and it succeeds when A >= B. Checked against the source: each of
the original's "opponent" versions is the player's version with the two
wrestlers' roles swapped, so ONE move table serves both:

| Move | A (attacker) | B (defender) | Damage |
|------|--------------|--------------|--------|
| Punch | strength + execution | agility + skill | 0-4 + strength |
| Kick | agility + skill | agility x 2 | 0-4 + strength |
| Suplex | skill + execution | flexibility + agility | 0-9 + strength |
| Body slam | weight | weight | weight / 10 |
| Airplane spin | strength + agility | flexibility x 2 | strength |
| Side breaker | strength x 2 | flexibility + agility | 0-4 + strength |
| Shoulder breaker | execution + strength | flexibility x 2 | 0-4 + strength |
| Brain buster | execution x 2 | flexibility + agility | 0-9 + strength |
| Bulldog | agility + strength | flexibility x 2 | 0-9 + strength |
| Dropkick* | execution | agility | weight / 10 |
| Elbow* | execution x 2 | agility + skill | strength x 2 |
| Clothesline | skill + execution | agility x 2 | strength + skill |
| Headbutt | skill | agility | strength |
| Flying elbow | execution + skill | agility x 2 | 0-9 + strength |
| Flying knee | agility + strength | agility x 2 | strength x 2 |

(*no random roll on either side: the original skips line 55800 for these.)

Player-only moves: the illegal moves (bite, strangle, salt in the eyes, chair
from outside - a success relies on the referee's back being turned), and the
member's chosen FINISHER (reverse suplex, piledriver, atomic drop, back body
drop, back breaker or snap suplex), offered after a lift. The four finishing
holds and the computer's equivalents are in section 3.

## 5. Results and divisions

- The winner's wins +1 and the loser's losses +1, **except** that a wrestler
  who LOSES while DEFENDING records no loss (a safeguard, section 6).
- **Promotion.** When a wrestler's (wins - losses) reaches `10 x division`
  (checked with `>=`, where the original used `=`, which a concurrent update
  could skip), its division rises by one, every ability by +1 and its
  endurance by +5. This applies to the defender too when it wins.
- **Champion.** The first time a division-11 wrestler's net wins reach 110 it is
  entered in the Hall of Fame as an AAWF champion; it then keeps fighting
  (the original kept promoting it to a pointless division 12, 13...; division is
  capped at 11 here).
- **News.** Each bout adds one line to the news ("NAME bashes NAME!", "NAME
  advances to division N!", "New wrestler on the block!"). Names are the
  members' validated wrestler names.

## 6. PvP safeguards (the user's policy: "PvP with safeguards")

Being fought by the computer while offline is the only contact between members,
and it can still feel bad to lose a record to a bully. So:

1. **Nearby opponents only.** You may fight wrestlers within **2 divisions** of
   yours, so a high division cannot farm beginners.
2. **Once a day per pair.** A given attacker can fight a given wrestler once per
   UTC day.
3. **Attack and defence caps.** A wrestler can start **5 bouts a day** and can be
   CHALLENGED at most **3 times a day**, so nobody is dog-piled.
4. **No penalty for being challenged.** A defender that loses records no loss and
   cannot drop; a defender that wins records the win (and may be promoted).
5. **Abandoning a bout counts as a loss** (for the challenger). The bout is
   reserved, and saved, the moment it starts, so closing the tab is not an
   escape; it is settled the next time the member comes back.
6. **No free text changes hands.** The only member-written text is the wrestler's
   name (validated as above); there is no "note to the next player" (the
   original's one-liner is not ported).

## 7. Data model (all new tables, `CREATE TABLE IF NOT EXISTS`)

| Table | Columns |
|-------|---------|
| `wrestlers` | user_id PK, name, strength, agility, skill, execution, flexibility, endurance, height, weight, finisher, wins, losses, division, fights_day, fights_today, challenged_day, challenged_today, champion INT, created_at |
| `wrestling_bouts` | id PK, day, attacker_id, defender_id, status ('open','won','lost','abandoned'), started_at |
| `wrestling_news` | id PK, at, text |
| `wrestling_fame` | id PK, at, user_id, name |

A bout is RESERVED (caps checked, counters bumped, row inserted as 'open') in
one transaction when it starts, and SETTLED in another when it ends, with atomic
increments. A leftover 'open' bout is settled as a loss on the member's next
visit.

## 8. The screens

Main menu: create a wrestler (first visit), **fight**, view wrestlers, the
news, the Hall of Fame, your wrestler's record, help. The "sysop editor" of the
original becomes plain SQL edits (recorded in the roadmap); the original's
"wrestler file maintenance" and "delete a wrestler" are not ported as commands.

## 9. Bugs in the original, fixed (found by reading)

- Several failure messages were assigned to the wrong variable (`P$` instead of
  `Z$`: lines 51856, 51863, 51920), so a stale message from an earlier move was
  shown.
- The computer's flying knee used the PLAYER's strength for its damage (line
  51998) instead of its own.
- The back body drop's success and failure texts are swapped (line 51902).
- The computer's "lock arms" message was swallowed by an unterminated string
  (line 53021).
- Promotion used `=`, missing the threshold if two updates landed at once.
- A champion kept being promoted past division 11.
- No limit on the length of a bout.

## 10. Where the code goes

- `src/wrestling/engine.ts` - the move table and the bout (a state machine that
  reports the menu to show and the lines to print). PURE: no database, no I/O,
  an injectable random source.
- `src/wrestling/store.ts` - the tables and the transactional functions.
- `src/games/wrestling.ts` - the terminal interface.
- `npm run wr-check` - a self-check of the engine (symmetry of the table, damage
  ranges, stat generation, promotion arithmetic, bouts always finishing,
  fair fights ~50/50 and stronger wrestlers winning more often).

## 11. Questions for the approver

1. **The safeguards in section 6** (2 divisions, once a day per pair, 5 started
   and 3 received a day, no loss recorded for a defender). Right, or different
   numbers?
2. **Names:** typed by the member, 3-24 characters from the restricted set. A
   bad-words filter is a later, general hardening item (none exists yet).
3. **Abandoned bouts are losses**, settled on return. OK?
4. **Champion:** a Hall of Fame entry the first time a division-11 wrestler
   reaches +110, then it carries on at division 11. OK?
