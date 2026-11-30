// Emberhold balance simulation: a sensible bot plays from level 1 to the Wyrm. Used by the self-check to
// make sure the pacing stays in a sane range (never run by the game itself).

import {
  Action, Rng, canChallenge, dailyReset, foeReward, healCost, heroMaxHp, levelUp, masterFor, newHero, pickMonster,
  playRound, reviveIfDue, startFight, applyDeath, WEAPON_PRICE, ARMOUR_PRICE,
} from "./rules";
import { Calling, MAX_LEVEL } from "./data";

const dayStr = (d: number) => `D${d}`;

/** A reasonable player: fights until hurt, heals when it can, buys the best gear it can afford (keeping some
 *  gold for the healer), challenges the master when ready. Returns the days taken to slay the Wyrm. */
export function simulateRun(calling: Calling, rng: Rng, maxDays = 200): { days: number; deaths: number; fights: number } {
  const hero = newHero(calling, dayStr(0));
  let deaths = 0, fights = 0;
  const pay = (cost: number) => {
    if (hero.gold >= cost) { hero.gold -= cost; return true; }
    if (hero.bank >= cost) { hero.bank -= cost; return true; }
    return false;
  };
  const shop = () => {
    for (let guard = 0; guard < 30; guard++) {
      const reserve = 5 + hero.level * 4;
      const wNext = hero.weapon + 1, aNext = hero.armour + 1;
      const wOk = wNext <= MAX_LEVEL && wNext <= hero.level + 1 && WEAPON_PRICE[wNext] + reserve <= hero.gold + hero.bank;
      const aOk = aNext <= MAX_LEVEL && aNext <= hero.level + 1 && ARMOUR_PRICE[aNext] + reserve <= hero.gold + hero.bank;
      if (!wOk && !aOk) break;
      const useW = wOk && (!aOk || hero.weapon <= hero.armour);
      let need = useW ? WEAPON_PRICE[wNext] : ARMOUR_PRICE[aNext];
      const fromGold = Math.min(hero.gold, need);
      hero.gold -= fromGold; need -= fromGold; hero.bank -= need;
      if (useW) hero.weapon = wNext; else hero.armour = aNext;
    }
  };
  for (let day = 1; day <= maxDays; day++) {
    const now = day * 24 * 3600 * 1000;
    dailyReset(hero, dayStr(day));
    reviveIfDue(hero, now);
    while (hero.fightsLeft > 0 && hero.deadUntil === null) {
      const max = heroMaxHp(hero.level, hero.slays);
      if (hero.hp < max * 0.55) {
        if (pay(healCost(hero.level, max - hero.hp))) hero.hp = max;
        else if (hero.hp < max * 0.3) break;
      }
      if (canChallenge(hero)) {
        if (hero.hp < max && pay(healCost(hero.level, max - hero.hp))) hero.hp = max;
        if (hero.hp >= max * 0.9) {
          const f = startFight(hero, masterFor(hero.level));
          while (!f.over) playRound(hero, f, f.specialUsed ? "attack" : "special", rng);
          if (f.over === "won") {
            if (hero.level === MAX_LEVEL) return { days: day, deaths, fights };
            levelUp(hero);
          } else hero.hp = 1;
          shop();
          if (hero.hp < 5 && pay(healCost(hero.level, max - hero.hp))) hero.hp = max;
          if (hero.hp < max * 0.3) break;
          continue;
        }
      }
      if (hero.gold > 0 && hero.hp < max * 0.7) { hero.bank += hero.gold; hero.gold = 0; }
      const foe = pickMonster(hero.level, rng);
      const f = startFight(hero, foe);
      hero.fightsLeft--; fights++;
      while (!f.over) {
        const a: Action = !f.specialUsed && (f.heroHp < max * 0.5 || calling === "blade") ? "special"
          : (f.heroHp < max * 0.25 && foe.tier > hero.level ? "run" : "attack");
        playRound(hero, f, a, rng);
      }
      hero.hp = f.heroHp;
      if (f.over === "won") { const r = foeReward(foe, rng); hero.xp += r.xp; hero.gold += r.gold; }
      else if (f.over === "lost") { applyDeath(hero, now); deaths++; }
      shop();
    }
  }
  return { days: maxDays, deaths, fights };
}
