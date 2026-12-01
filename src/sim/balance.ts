// Every tunable number in the game lives here, so balancing never means
// hunting through game logic. Step 3 (the balance simulator) tunes this file.

export const Shape = {
  Circle: 0,
  Square: 1,
  Triangle: 2,
  Hexagon: 3,
  Ring: 4,
} as const;
export type ShapeId = (typeof Shape)[keyof typeof Shape];

export const TOWER = {
  radius: 22,
  damage: 4,
  attacksPerSec: 1.2,
  range: 240,
  health: 40,
  projectileSpeed: 650,
  critMultiplier: 2.5,
};

export const WAVE = {
  duration: 24, // seconds per wave
  spawnPerSec: 1.1, // spawn rate on wave 1
  spawnPerSecPerWave: 0.1, // added spawn rate each wave
  hpGrowth: 1.06, // enemy health multiplier per wave
  damageGrowth: 1.055, // enemy damage multiplier per wave
  cashGrowth: 1.05, // cash per kill multiplier per wave
  coinsPerWave: 1, // permanent coins earned for clearing a wave
  spawnRadius: 560,
};

export type EnemyKind = 'basic' | 'fast' | 'tank' | 'boss';

export interface EnemyDef {
  hp: number;
  damage: number;
  speed: number;
  size: number;
  cash: number;
  attackInterval: number;
  shape: ShapeId;
  color: number; // 0xRRGGBB
}

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  basic: { hp: 4, damage: 1, speed: 38, size: 9, cash: 1.5, attackInterval: 1, shape: Shape.Square, color: 0xff5470 },
  fast: { hp: 2.5, damage: 0.6, speed: 85, size: 8, cash: 1.5, attackInterval: 0.7, shape: Shape.Triangle, color: 0xffc145 },
  tank: { hp: 22, damage: 3, speed: 22, size: 16, cash: 5, attackInterval: 1.5, shape: Shape.Square, color: 0xb15cff },
  boss: { hp: 250, damage: 10, speed: 16, size: 30, cash: 50, attackInterval: 2, shape: Shape.Hexagon, color: 0xff2e2e },
};

/** Chance of each special kind spawning instead of a basic one, by wave. */
export function enemyMix(wave: number): { fast: number; tank: number } {
  return {
    fast: wave >= 3 ? Math.min(0.3, 0.1 + wave * 0.01) : 0,
    tank: wave >= 6 ? Math.min(0.15, 0.04 + wave * 0.004) : 0,
  };
}

/** A boss spawns at the start of every Nth wave. */
export const BOSS_EVERY = 10;

// ---------------------------------------------------------------------------
// In-run upgrades (bought with cash, reset every run)
// ---------------------------------------------------------------------------

export type UpgradeTab = 'attack' | 'defense' | 'utility';

export interface UpgradeDef {
  id: UpgradeId;
  tab: UpgradeTab;
  name: string;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
  /** Human readable value at a given level, for the UI. */
  format: (level: number) => string;
}

export type UpgradeId =
  | 'damage'
  | 'attackSpeed'
  | 'range'
  | 'critChance'
  | 'health'
  | 'regen'
  | 'defense'
  | 'cashBonus'
  | 'coinBonus';

export interface TowerStats {
  damage: number;
  attacksPerSec: number;
  range: number;
  critChance: number;
  maxHealth: number;
  regenPerSec: number;
  defense: number; // fraction of damage blocked, 0..1
  cashMult: number;
  coinMult: number;
}

export function computeStats(lv: Record<UpgradeId, number>): TowerStats {
  const maxHealth = TOWER.health * Math.pow(1.13, lv.health);
  return {
    damage: TOWER.damage * Math.pow(1.13, lv.damage),
    attacksPerSec: TOWER.attacksPerSec + 0.12 * lv.attackSpeed,
    range: TOWER.range + 6 * lv.range,
    critChance: 0.02 * lv.critChance,
    maxHealth,
    regenPerSec: maxHealth * 0.004 * lv.regen,
    defense: 0.015 * lv.defense,
    cashMult: 1 + 0.08 * lv.cashBonus,
    coinMult: 1 + 0.1 * lv.coinBonus,
  };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const num = (v: number) => (v >= 1000 ? fmt(v) : v.toFixed(v < 10 ? 1 : 0));

export const UPGRADES: UpgradeDef[] = [
  { id: 'damage', tab: 'attack', name: 'Damage', baseCost: 6, costGrowth: 1.17, maxLevel: Infinity, format: (l) => num(TOWER.damage * Math.pow(1.13, l)) },
  { id: 'attackSpeed', tab: 'attack', name: 'Attack speed', baseCost: 8, costGrowth: 1.2, maxLevel: 60, format: (l) => `${(TOWER.attacksPerSec + 0.12 * l).toFixed(2)}/s` },
  { id: 'range', tab: 'attack', name: 'Range', baseCost: 10, costGrowth: 1.22, maxLevel: 30, format: (l) => `${TOWER.range + 6 * l}` },
  { id: 'critChance', tab: 'attack', name: 'Crit chance', baseCost: 12, costGrowth: 1.2, maxLevel: 40, format: (l) => pct(0.02 * l) },
  { id: 'health', tab: 'defense', name: 'Health', baseCost: 6, costGrowth: 1.17, maxLevel: Infinity, format: (l) => num(TOWER.health * Math.pow(1.13, l)) },
  { id: 'regen', tab: 'defense', name: 'Regen', baseCost: 8, costGrowth: 1.2, maxLevel: 25, format: (l) => `${(0.4 * l).toFixed(1)}%/s` },
  { id: 'defense', tab: 'defense', name: 'Defense', baseCost: 10, costGrowth: 1.2, maxLevel: 40, format: (l) => pct(0.015 * l) },
  { id: 'cashBonus', tab: 'utility', name: 'Cash bonus', baseCost: 10, costGrowth: 1.2, maxLevel: 50, format: (l) => `x${(1 + 0.08 * l).toFixed(2)}` },
  { id: 'coinBonus', tab: 'utility', name: 'Coin bonus', baseCost: 15, costGrowth: 1.25, maxLevel: 30, format: (l) => `x${(1 + 0.1 * l).toFixed(1)}` },
];

export function upgradeCost(def: UpgradeDef, level: number): number {
  return Math.ceil(def.baseCost * Math.pow(def.costGrowth, level));
}

const SUFFIXES = ['', 'K', 'M', 'B', 'T', 'q', 'Q', 's', 'S', 'O', 'N', 'D'];
export function fmt(v: number): string {
  if (v < 1000) return Math.floor(v).toString();
  const tier = Math.min(SUFFIXES.length - 1, Math.floor(Math.log10(v) / 3));
  const scaled = v / Math.pow(1000, tier);
  return `${scaled.toFixed(scaled < 10 ? 2 : scaled < 100 ? 1 : 0)}${SUFFIXES[tier]}`;
}
