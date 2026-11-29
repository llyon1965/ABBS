# Quadrant Conflict - design (for sign-off; nothing is built yet)

An original space-trading game for the BBS, in the spirit of the classic BBS
trading games but sharing none of their code, text, map or numbers. Working
name: **Quadrant Conflict**. The word "Trade Wars" appears nowhere.

## 1. Principles

- **Original.** New code, new universe generator, new price and combat
  formulas, new text. Nothing transcribed from the Pascal archive in
  `abbs/tw/` (which is not to be consulted again while building this).
- **Shared markets, single-player fights.** Every player trades in the SAME
  galaxy (so prices react to what others do), but there is **no player-versus-
  player combat**. The only enemies are NPC Space Pirates.
- **In-game credits only**, never the BBS credit balance.
- **No text from players is shown to other players** except handles in the
  rankings. No messaging, no notes, no free-text names for ships or sectors.
- **Time is lazy.** No background jobs: daily turn resets and market
  regeneration are computed from timestamps when someone next acts.
- **Every change is atomic.** All state changes go through database functions
  that run in one transaction and re-check the state they depend on (the
  Wordstar pattern), so simultaneous players and double sessions are safe.
- **One tuning object.** Every number below lives in a single config so it can
  be adjusted after play-testing without touching logic.

## 2. The galaxy

- **200 sectors in four quadrants of 50:** Alpha (1-50), Beta (51-100),
  Gamma (101-150), Delta (151-200). Alpha is home and the safest; danger
  rises Alpha -> Beta -> Gamma -> Delta.
- **Warp lanes** are two-way. Each sector has 2-5 lanes. Each quadrant is a
  connected cluster; adjacent quadrants (Alpha-Beta, Beta-Gamma, Gamma-Delta,
  Delta-Alpha) are joined by 2-3 **gateway lanes**, so crossing quadrants means
  passing through chokepoints.
- **Generated once from a stored random seed** (`qc_meta.seed`) by a small
  seeded generator (so the same galaxy can always be rebuilt, and tests can use
  a fixed seed). Algorithm: per quadrant, shuffle its sectors and chain them,
  then add random extra lanes up to the degree limits; then add the gateways.
- **Starbases:** one per quadrant, at sectors 1, 51, 101 and 151. A starbase
  sector is safe. Its neighbours are also safe (no pirate encounters).
- **Ports:** about 60% of the other sectors have a trading port.

## 3. Trade

Three commodities (names are ours):

| Commodity   | Base price |
|-------------|-----------:|
| Fuel Cells  |         20 |
| Alloys      |         60 |
| Tech Parts  |        150 |

Each port has a **pattern**: for each commodity it either SELLS it (high stock,
low price) or BUYS it (low stock, high price). Six patterns (SBB, BSB, BBS,
SSB, SBS, BSS); starbases buy and sell all three at a neutral level. Capacity
per commodity: K = 3,000 (starbase 6,000).

**Price at stock s**:  `price(s) = base * (1.4 - 0.8 * s / K)`
Empty shelves cost 40% more than base, full shelves 40% less. The port adds a
margin: it SELLS to you at `price * 1.06` and BUYS from you at `price * 0.94`.

**Quantity trades use the average price along the way**, so nobody can dump a
huge lot at one price. Buying q units from stock s (stock falls to s - q):
`cost = 1.06 * base * (1.4 q - 0.8 (s q - q^2 / 2) / K)`
Selling q units into stock s (stock rises to s + q):
`proceeds = 0.94 * base * (1.4 q - 0.8 (s q + q^2 / 2) / K)`
Both amounts are rounded to whole credits (against the player).

**Regeneration** (computed lazily when a port is next touched, `d` = whole days
since its last update): stock moves toward its target by `1 - 0.9^d` of the
gap. Target: 85% of K for a commodity the port sells, 15% of K for one it buys.
So heavy trading moves a port's prices, and they drift back over days.

**Buy/sell flow.** The player enters a quantity; the game shows the quote; on
confirm the database function re-reads the port, recomputes at that moment, and
either completes it or reports "the price moved" with the new total to
re-confirm. It also re-checks cargo space, credits and stock atomically.

## 4. Turns and movement

- **80 turns per UTC day**, reset lazily on the first action of a new day.
  Unused turns do not carry over.
- **A warp jump costs 1 turn.** Docking, trading, scanning, charts and status
  cost nothing. Combat rounds cost nothing but a fight that you flee from or
  win takes the turn already spent on the jump.
- **Knowledge:** you only know the sectors you have visited and the lanes out
  of them. **Scan** (free) shows the sector numbers and quadrants of adjacent
  sectors and whether each has a port. **Plot course** finds the shortest path
  (breadth-first) through sectors you know and offers to fly it; the flight
  stops the moment anything happens.

## 5. The ship (Stage 1)

Starting ship: 20 cargo holds, 1,000 credits, hull 100, at the Alpha starbase
(sector 1). Stage 1 sells only more cargo holds (+10 for `1,500 * (holds/10)`,
maximum 100). Stage 2 adds weapons, shields and armour.

**Net worth** = credits + cargo valued at base price + the cost of ship upgrades
bought (at half cost). It drives the rankings.

## 6. Space Pirates (Stage 2)

- **Encounter chance per jump:** Alpha 4%, Beta 9%, Gamma 14%, Delta 20%,
  multiplied by `1 + min(0.5, cargoValue / 20000)` (rich cargo attracts them),
  and zero in or next to a starbase.
- **Pirate strength** by quadrant level q = 1..4: attack `6 + 4q`, hull
  `40 + 30q`, each varied +-20% per fight.
- **Ship weapons:** lasers 1-10, shields 0-10, armour raises maximum hull in
  steps of +25. Starting lasers 2.
- **Combat is rounds.** Each round you choose FIGHT, FLEE or PAY:
  - FIGHT: you deal `lasers * (3 + d4)` hull damage; the pirate deals
    `max(1, attack * (0.6 to 1.2) - 1.5 * shields)` to you.
  - FLEE: 40% to escape; failure gives the pirate a free round.
  - PAY: hand over 10% of your credits (minimum 100); pirates accept 85% of the
    time, otherwise they attack.
- **Winning** pays a bounty of `150 * q * (1 to 2)` credits and a 25% chance of
  5-15 units of salvaged cargo (if there is room).
- **Losing** (hull reaches 0): you lose all cargo and 25% of your credits and
  respawn at the Alpha starbase with a repaired hull, KEEPING your upgrades.
- **Repair** at any starbase: 8 credits per hull point.
- **Encounters are saved the moment they begin** (in the same transaction as
  the jump that triggers them) and resume when the player returns; while one
  is open the player cannot jump, trade, upgrade or repair. Otherwise closing
  the browser tab would be a free escape from any fight being lost.
- **Shipyard prices (starbases):** lasers +1 costs 1,200 x current level (max
  10); shields +1 costs 900 x (current level + 1) (max 10); armour +25 max hull
  (and +25 hull) costs 1,000 x (upgrades so far + 1) (up to 5 upgrades); holds
  as in Stage 1. Everything bought counts half toward net worth.

## 7. Later stages (outline only)

- **Stage 3 - Planets:** claim an uninhabited planet (a sector attribute) and
  develop it; it produces one commodity per day into a stockpile you collect
  on visits. Pirates can raid planets in dangerous quadrants unless defended.
- **Stage 4 - Events and seasons:** random galactic events (a blockade, a glut,
  a shortage) that shift a quadrant's prices for a few days, and a season
  scoreboard that resets every N weeks with the previous winner named.

## 8. Data model (new tables, `CREATE TABLE IF NOT EXISTS`)

| Table | Columns |
|-------|---------|
| `qc_meta` | key TEXT PK, value TEXT  (seed, generated flag) |
| `qc_sectors` | id INT PK, quadrant INT, kind TEXT ('space' or 'starbase') |
| `qc_lanes` | a INT, b INT  (stored once with a < b) |
| `qc_ports` | sector_id INT PK, pattern TEXT, stock0 INT, stock1 INT, stock2 INT, updated_day INT |
| `qc_players` | user_id INT PK, sector INT, credits INT, holds INT, cargo0..2 INT, hull INT, max_hull INT, lasers INT, shields INT, turns INT, turn_day INT, kills INT, deaths INT, created_at, last_played_at |
| `qc_known` | user_id INT, sector_id INT  (PK on both) |

All amounts are whole integers.

## 9. What the player sees (Stage 1 commands)

At the sector prompt:
`M` move (choose one of the lanes) - `D` dock at the port - `S` scan -
`P` plot a course - `C` charts (sectors you know) - `I` ship status -
`R` rankings (net worth) - `U` upgrades (starbase only) - `?` help - `Q` leave.

## 10. Where the code goes

- `src/quadrant/universe.ts` - the seeded generator and BFS (pure functions).
- `src/quadrant/market.ts` - price and quantity maths (pure, unit-testable).
- `src/quadrant/store.ts` - the transactional database functions.
- `src/games/quadrantConflict.ts` - the terminal interface (the only file that
  talks to `GameIO`).
- New tables are created by `db.ts` alongside the others.
- One roadmap entry and one line in `games/index.ts`.

## 11. Staging

1. **Stage 1:** galaxy, ports, trading, turns, charts and course plotting,
   holds upgrade, rankings. Playable and testable on its own.
2. **Stage 2:** Space Pirates, weapons/shields/armour, repair, death.
3. **Stage 3:** planets.
4. **Stage 4:** events and seasons.

## 11b. Stage 3 proposal - Planets (AWAITING APPROVAL; nothing built)

The aim: a long-term goal and a place to put credits, without any player-
versus-player contact.

**Planets on the EXISTING galaxy.** About 10 planets per quadrant (40 in all)
are placed in ordinary (non-starbase) sectors by a generator seeded from the
stored galaxy seed, the first time anyone needs them (`qc_meta` flag
`planets_generated`), so the current galaxy and every player's progress are
untouched. Each planet has a **type** (which commodity it produces - Ice
World: Fuel Cells, Metal World: Alloys, Industrial World: Tech Parts) and a
**richness** of 0.8 to 1.2. Planets have no free-text names ("Planet 37") and
show on scans and charts.

**Claiming (exclusive, capped).** The first captain to claim an unowned planet
owns it: a single atomic `UPDATE ... WHERE owner IS NULL`, so two captains
claiming at the same instant cannot both win (the Wordstar pattern). A captain
may own at most **3** planets, so nobody can hoard the map; a planet can be
abandoned. Claiming costs **5,000** credits and must be done in person, in
the planet's sector.

**Development.** A colony has a **level** (1-5) and a **defense** rating
(0-5), both bought in person:
- upgrade level L -> L+1: `4,000 x L` credits
- defense D -> D+1: `1,500 x (D+1)` credits

**Production (lazy, per UTC day).** Units per day = base x level x richness,
with base 30 Fuel Cells, 10 Alloys or 4 Tech Parts (each about 600 credits of
value at level 1). Output piles up in a stockpile capped at `level x 500`
units; nothing is produced once it is full, so colonies need visiting.

**Collecting.** Landing on your planet moves stockpiled goods into your cargo
holds (as many as fit) - so your hold space and your route matter; what you
can't carry waits. The goods are then sold at ports like any cargo.

**Raids (optional - see the questions).** Pirates raid undefended colonies:
when you next land, each whole day since your last visit (up to 14) is checked
once; a raid (chance by quadrant 2/5/8/12%, reduced by 20% of itself per
point of defense, so defense 5 is immune) destroys half the stockpile.

**Net worth.** Half of everything spent on a colony counts, as with ship
upgrades, and the stockpile counts at base price.

**Data.** New table `qc_planets` (sector_id PK, kind, richness, owner_id NULL,
level, defense, stock, updated_day, claimed_at) plus the meta flag. All
changes atomic, re-validated inside one transaction.

**Commands.** One new command (proposed `G`, "go down to the planet") in a
sector that has one: a small menu to claim, collect, upgrade, defend or
abandon. The sector screen mentions the planet and its owner's handle.

**DECISIONS (approved by the user):** exclusive ownership, capped at 3 per
captain; pirate raids and the defense rating are LEFT OUT of this stage
(revisit later - the `qc_planets` table has no defense column yet, to be added
then); the figures above are fair. One consequence: net worth counts half of
what was spent on colonies but NOT the stockpile, which is computed lazily per
day and cannot be summed in the rankings query.

**Questions for the approver (answered above).**
1. Exclusive ownership with a cap of 3 (above), or independent colonies where
   every captain can settle any planet (no competition, no cap needed)?
2. Include the pirate raids and the defense rating, or leave planets
   peaceful to keep the stage smaller?
3. Are the figures (claim 5,000; upgrades 4,000 x L; 30/10/4 units a day) a
   fair starting point? (They can be retuned in `config.ts`.)

## 11c. Stage 3b - raids and planet defense (APPROVED; BUILT)

The deferred half of Stage 3, exactly as sketched in 11b.

- **Schema:** `qc_planets` gains `defense` (0-5), `raid_count` and `raid_loss`
  (raids and units stolen since the owner last looked), added by a guarded
  `ALTER TABLE` so existing planets keep working (defense 0).
- **Defense:** rating D -> D+1 costs `1,500 x (D+1)` credits, maximum 5,
  bought in person; half of it counts toward net worth like other spending.
- **Raid chance per day** by quadrant 2% / 5% / 8% / 12%, multiplied by
  `1 - 0.2 x defense` (so defense 5 is immune). A raid takes HALF the
  stockpile (rounded down).
- **Lazy simulation.** When a colony is next looked at, each whole day since
  the last look is replayed in order - production added (up to the storage
  cap), then one raid roll. To bound the work only the most recent 14 days
  get raid rolls; any older days just add production. The day counter moves
  on, so nothing is ever replayed twice.
- **Report.** Landing shows "Pirates raided your colony N times and carried
  off U units" once, then clears it. Status shows a warning while an
  unacknowledged raid report exists.
- **Abandoning** resets defense. No text, no player contact.
- **Checks:** pure functions (chance, one day's production-then-raid) tested
  with an injected random source: defense 5 never raided, stock never negative,
  a raid halves, a long absence is bounded.

## 11d. Stage 4 - galactic events and seasons (APPROVED; BUILT)

To make the galaxy feel alive between visits, and to give every captain a
fresh goal every few weeks.

### Events (no database needed)

Events are a **pure function of the galaxy seed and the UTC day number**: the
same day always yields the same events, for everyone, however they are asked
for - so there are no writes, no background jobs and nothing to get out of
step. Each day there is a 60% chance that a new event STARTS, of one of six
kinds, in a random quadrant:

| Event | Effect in that quadrant | Lasts |
|-------|------------------------|-------|
| Shortage (one commodity) | that commodity's prices x1.30 | 2-4 days |
| Glut (one commodity)     | that commodity's prices x0.75 | 2-4 days |
| Trade boom               | all prices x1.12 | 2-4 days |
| Slump                    | all prices x0.88 | 2-4 days |
| Blockade                 | a jump INTO the quadrant costs 2 turns | 2 days |
| Pirate surge / patrol sweep | encounter chance x1.6 / x0.4 | 3 days |

Price events multiply the commodity's base price used by the market maths, so
they scale both what you pay and what you receive; the profit comes from
moving goods BETWEEN quadrants. A quote is recomputed at commit, so one that
spans midnight just reports "the price moved". New command `N`: the galactic
news - what is happening now, with days left, and the last few events. Sector
and port screens mention any event affecting them.

### Seasons (nothing resets)

- A **season is 28 days**, starting on a Monday (UTC).
- A captain's **season score is the net worth gained during it** (net worth
  now minus net worth at the start of the season), so late joiners compete
  fairly and nobody is wiped out.
- The scoreboard (command `R`) shows the current season's standings and the
  days left, next to the all-time richest list, plus a **Hall of Champions**
  naming each past season's top three.
- **Prizes** are in-game credits only: 10,000 / 5,000 / 2,500 for the top
  three, and only for a positive score.
- **Exactness without a clock.** Net worth only ever changes inside a store
  function, and every one starts by calling `refreshTurns`. The season
  rollover is hooked into that same first step, so the first action anyone
  takes after a season boundary closes the old season BEFORE it can change
  anything - the standings at that moment ARE the standings at midnight.
  Skipped seasons (nobody played) record no winners.
- **Tables:** `qc_season_scores` (season, user_id, start_worth) and
  `qc_season_results` (season, place, user_id, gain), plus a meta key for the
  last season closed.
- **Checks:** the season arithmetic, the event generator (deterministic,
  plausible frequencies, every kind appears, durations in range, multipliers
  as tabled) are pure and covered by `npm run qc-check`.

**Questions for the approver.**
1. Stage 3b as above (raid chances, half the stockpile, defense 5 immune)?
2. Stage 4 events: the six kinds, 60% a day, the multipliers and durations?
   (Blockades make an outer quadrant harder to reach for two days.)
3. Seasons: 28 days, scored on net-worth gain, prizes 10,000 / 5,000 / 2,500
   in-game credits, nothing reset?
4. Build order: 3b first, then 4?

## 12. Open numbers (all easy to change after play-testing)

Turns per day (80), starting credits (1,000), hold price curve, the price
swing (+-40%), pirate chances and death penalty (25% of credits).
