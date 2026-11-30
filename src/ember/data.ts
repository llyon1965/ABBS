// Emberhold: the game's fixed content and numbers. Original names, text and numbers (a clean-room design:
// nothing taken from any other game's code or text). PURE data: no I/O.

export const GAME_NAME = "Emberhold";

export const MAX_LEVEL = 12;
export const FIGHTS_PER_DAY = 30;
export const PVP_PER_DAY = 3;
export const REVIVE_HOURS = 3;
export const PVP_MAX_LEVEL_GAP = 2; // you may attack heroes up to this many levels from your own
export const PVP_PROTECT_BELOW = 3; // heroes below this level cannot be attacked
export const PVP_ATTACKS_PER_VICTIM_PER_DAY = 3;
export const MAX_SLAY_BONUS = 10; // slays that still add to a hero's strength

export type Calling = "blade" | "shadow" | "sage";
export const CALLINGS: Record<Calling, { name: string; move: string; text: string }> = {
  blade: { name: "Blade", move: "Power strike", text: "A heavy blow that does double damage." },
  shadow: { name: "Shadow", move: "Slip away", text: "Dodge the monster's next blow, then strike back." },
  sage: { name: "Sage", move: "Mend", text: "Heal a third of your hit points." },
};

/** Experience needed (in total) before you may challenge the master of your level; at level 12 the
 *  "master" is the Wyrm. Index 0 is level 1. */
export const XP_TO_CHALLENGE = [180, 590, 1360, 2650, 4630, 7510, 11710, 17560, 25380, 35530, 48360, 64760];

export const MONSTERS: string[][] = [
  ["Bramble Rat", "Mossback Toad", "Gnat Swarm", "Hungry Fox"],
  ["Fen Lurker", "Rust Spider", "Wild Boar", "Cutpurse"],
  ["Briar Wolf", "Hollow Scarecrow", "Bog Goblin", "Poacher"],
  ["Ash Stag", "Mire Hag", "Tusk Brute", "Marsh Wraith"],
  ["Dire Wolverine", "Barrow Ghoul", "Road Raider", "Stone Imp"],
  ["Gloom Troll", "Bone Piper", "Rusted Sentinel", "Quill Beast"],
  ["Frost Reaver", "Hill Ogre", "Hex Witch", "Crypt Warden"],
  ["Wyvernling", "Iron Golem", "Cult Zealot", "Shade Hunter"],
  ["Stone Basilisk", "Dread Knight", "Storm Hag", "Magma Hound"],
  ["Chimera", "Lich Acolyte", "Deep Troll", "Ember Revenant"],
  ["Elder Wyrmling", "Doom Warden", "Abyss Ogre", "Ashen Colossus"],
  ["Wyrm Guard", "Blighted Drake", "Pyre Knight", "Cinder Elemental"],
];

/** The master at each level (index 0 = level 1); the last entry is the final boss. */
export const MASTERS = [
  "Warden Hale", "Brannoch the Lame", "Ysolde Vane", "Dorrik Stonehand", "Mira the Quiet", "Cael Ironvow",
  "Ragna Ashbourne", "Tolliver Grist", "Seraphine Coldwater", "Old Moss Harrow", "Thessaly Kane",
  "Skarn the Cinder Wyrm",
];

export const WEAPONS = [
  "Bare Fists", "Hunting Knife", "Short Sword", "Hand Axe", "Iron Mace", "Broadsword", "War Hammer",
  "Steel Glaive", "Runed Blade", "Dwarven Cleaver", "Emberforged Sword", "Starsteel Blade", "Skybreaker",
];
export const ARMOURS = [
  "Rags", "Padded Tunic", "Leather Jerkin", "Studded Leather", "Chain Shirt", "Scale Hauberk", "Ringmail Coat",
  "Banded Plate", "Knight's Plate", "Runed Plate", "Emberforged Plate", "Starsteel Mail", "Aegis of Dawn",
];
