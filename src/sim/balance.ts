// Every tunable number in the game lives here, so balancing never means
// hunting through game logic. The balance simulator (scripts/sim.ts) plays
// the game against these numbers.

export const Shape = {
  Circle: 0,
  Square: 1,
  Triangle: 2,
  Hexagon: 3,
  Ring: 4,
  Glow: 5,
  Rect: 6,
  ThickRing: 7,
} as const;
export type ShapeId = (typeof Shape)[keyof typeof Shape];
/** Add to a shape id to draw it with a dark fill and a bright rim. */
export const NEON = 8;

export const TOWER = {
  radius: 26,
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
  hpGrowth: 1.06, // enemy health multiplier per wave...
  hpAccel: 0.0002, // ...and the growth itself speeds up a little every wave
  damageGrowth: 1.055,
  damageAccel: 0.00015,
  cashGrowth: 1.03, // cash per kill multiplier per wave
  spawnRadius: 560,
};

// Enemy health and damage grow a bit faster every wave. In-run upgrades can
// keep up for a while, but every run eventually hits a wall. Permanent
// upgrades push that wall further out.
export const enemyHpScale = (w: number) => Math.exp(w * Math.log(WAVE.hpGrowth) + WAVE.hpAccel * w * w);
export const enemyDamageScale = (w: number) => Math.exp(w * Math.log(WAVE.damageGrowth) + WAVE.damageAccel * w * w);
export const cashScale = (w: number) => Math.pow(WAVE.cashGrowth, w);

/**
 * Coins are the permanent currency. They are only ever earned by playing.
 * They grow steadily (not exponentially) with the wave, so better runs pay
 * more without the economy running away.
 */
export const COINS = {
  perWave: 1.5, // coins for clearing wave 1
  perWaveStep: 0.1, // each later wave pays this many more
  perKillGrowth: 0.02, // kill coins grow by this fraction per wave
};

export const waveCoins = (wave: number) => COINS.perWave + COINS.perWaveStep * (wave - 1);
export const killCoinScale = (w: number) => 1 + COINS.perKillGrowth * w;

export type EnemyKind = 'basic' | 'fast' | 'tank' | 'boss';

export interface EnemyDef {
  name: string;
  hp: number;
  damage: number;
  speed: number;
  size: number;
  cash: number;
  coins: number;
  attackInterval: number;
  shape: ShapeId;
  color: number; // 0xRRGGBB
}

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  basic: { name: 'Square', hp: 4, damage: 1, speed: 38, size: 11, cash: 1.5, coins: 0.04, attackInterval: 1, shape: Shape.Square, color: 0xff5470 },
  fast: { name: 'Dart', hp: 2.5, damage: 0.6, speed: 85, size: 10, cash: 1.5, coins: 0.04, attackInterval: 0.7, shape: Shape.Triangle, color: 0xffc145 },
  tank: { name: 'Brute', hp: 22, damage: 3, speed: 22, size: 19, cash: 5, coins: 0.3, attackInterval: 1.5, shape: Shape.Square, color: 0xb15cff },
  boss: { name: 'Warden', hp: 250, damage: 10, speed: 16, size: 34, cash: 50, coins: 8, attackInterval: 2, shape: Shape.Hexagon, color: 0xff2e63 },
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
// Permanent bonuses from the Workshop and Labs. In-run upgrades stack on top.
// ---------------------------------------------------------------------------

export interface MetaBonuses {
  damageMult: number;
  attackSpeed: number; // flat attacks per second
  attackSpeedMult: number;
  range: number;
  critChance: number;
  critMult: number; // added to the crit multiplier
  healthMult: number;
  regen: number; // fraction of max health per second
  defense: number;
  cashMult: number;
  coinMult: number;
  startingCash: number;
  upgradeDiscount: number; // in-run upgrade cost reduction, 0..1
  workshopDiscount: number; // workshop cost reduction, 0..1
  labSpeed: number; // research speed multiplier
  multishot: number; // chance to fire an extra shot
}

export function baseBonuses(): MetaBonuses {
  return {
    damageMult: 1,
    attackSpeed: 0,
    attackSpeedMult: 1,
    range: 0,
    critChance: 0,
    critMult: 0,
    healthMult: 1,
    regen: 0,
    defense: 0,
    cashMult: 1,
    coinMult: 1,
    startingCash: 0,
    upgradeDiscount: 0,
    workshopDiscount: 0,
    labSpeed: 1,
    multishot: 0,
  };
}

// ---------------------------------------------------------------------------
// In-run upgrades (bought with cash, reset every run)
// ---------------------------------------------------------------------------

export type UpgradeTab = 'attack' | 'defense' | 'utility';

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
  critMult: number;
  maxHealth: number;
  regenPerSec: number;
  defense: number; // fraction of damage blocked, 0..1
  cashMult: number;
  coinMult: number;
  multishot: number;
}

export function computeStats(lv: Record<UpgradeId, number>, b: MetaBonuses): TowerStats {
  const maxHealth = TOWER.health * b.healthMult * Math.pow(1.12, lv.health);
  return {
    damage: TOWER.damage * b.damageMult * Math.pow(1.12, lv.damage),
    attacksPerSec: (TOWER.attacksPerSec + b.attackSpeed + 0.12 * lv.attackSpeed) * b.attackSpeedMult,
    range: TOWER.range + b.range + 6 * lv.range,
    critChance: Math.min(0.95, b.critChance + 0.02 * lv.critChance),
    critMult: TOWER.critMultiplier + b.critMult,
    maxHealth,
    regenPerSec: maxHealth * (b.regen + 0.004 * lv.regen),
    defense: Math.min(0.9, b.defense + 0.015 * lv.defense),
    // Cash and coin bonuses add up instead of multiplying, so they can't snowball.
    cashMult: b.cashMult + 0.05 * lv.cashBonus,
    coinMult: b.coinMult + 0.05 * lv.coinBonus,
    multishot: b.multishot,
  };
}

export interface UpgradeDef {
  id: UpgradeId;
  tab: UpgradeTab;
  name: string;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
  /** The stat this upgrade changes, formatted for the UI. */
  show: (s: TowerStats) => string;
}

export const UPGRADES: UpgradeDef[] = [
  { id: 'damage', tab: 'attack', name: 'Damage', baseCost: 6, costGrowth: 1.18, maxLevel: Infinity, show: (s) => num(s.damage) },
  { id: 'attackSpeed', tab: 'attack', name: 'Attack speed', baseCost: 8, costGrowth: 1.2, maxLevel: 60, show: (s) => `${s.attacksPerSec.toFixed(2)}/s` },
  { id: 'range', tab: 'attack', name: 'Range', baseCost: 10, costGrowth: 1.22, maxLevel: 30, show: (s) => `${Math.round(s.range)}` },
  { id: 'critChance', tab: 'attack', name: 'Crit chance', baseCost: 12, costGrowth: 1.2, maxLevel: 40, show: (s) => pct(s.critChance) },
  { id: 'health', tab: 'defense', name: 'Health', baseCost: 6, costGrowth: 1.18, maxLevel: Infinity, show: (s) => num(s.maxHealth) },
  { id: 'regen', tab: 'defense', name: 'Regen', baseCost: 8, costGrowth: 1.2, maxLevel: 25, show: (s) => `${num(s.regenPerSec)}/s` },
  { id: 'defense', tab: 'defense', name: 'Defense', baseCost: 10, costGrowth: 1.2, maxLevel: 40, show: (s) => pct(s.defense) },
  { id: 'cashBonus', tab: 'utility', name: 'Cash bonus', baseCost: 10, costGrowth: 1.22, maxLevel: 30, show: (s) => `x${s.cashMult.toFixed(2)}` },
  { id: 'coinBonus', tab: 'utility', name: 'Coin bonus', baseCost: 15, costGrowth: 1.25, maxLevel: 20, show: (s) => `x${s.coinMult.toFixed(2)}` },
];

export function upgradeCost(def: UpgradeDef, level: number, discount = 0): number {
  return Math.ceil(def.baseCost * Math.pow(def.costGrowth, level) * (1 - discount));
}

// ---------------------------------------------------------------------------
// Workshop: permanent upgrades bought instantly with coins
// ---------------------------------------------------------------------------

export interface WorkshopDef {
  id: string;
  tab: UpgradeTab;
  name: string;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
  apply: (b: MetaBonuses, level: number) => void;
  show: (level: number) => string;
}

const startCash = (lv: number) => Math.round(8 * lv * Math.pow(1.12, lv));

export const WORKSHOP: WorkshopDef[] = [
  { id: 'w_damage', tab: 'attack', name: 'Damage', baseCost: 5, costGrowth: 1.2, maxLevel: Infinity,
    apply: (b, l) => { b.damageMult *= Math.pow(1.08, l); }, show: (l) => `x${mult(Math.pow(1.08, l))}` },
  { id: 'w_attackSpeed', tab: 'attack', name: 'Attack speed', baseCost: 6, costGrowth: 1.18, maxLevel: 50,
    apply: (b, l) => { b.attackSpeed += 0.04 * l; }, show: (l) => `+${(0.04 * l).toFixed(2)}/s` },
  { id: 'w_crit', tab: 'attack', name: 'Crit chance', baseCost: 8, costGrowth: 1.18, maxLevel: 25,
    apply: (b, l) => { b.critChance += 0.01 * l; }, show: (l) => `+${l}%` },
  { id: 'w_range', tab: 'attack', name: 'Range', baseCost: 8, costGrowth: 1.2, maxLevel: 25,
    apply: (b, l) => { b.range += 4 * l; }, show: (l) => `+${4 * l}` },
  { id: 'w_health', tab: 'defense', name: 'Health', baseCost: 5, costGrowth: 1.2, maxLevel: Infinity,
    apply: (b, l) => { b.healthMult *= Math.pow(1.08, l); }, show: (l) => `x${mult(Math.pow(1.08, l))}` },
  { id: 'w_regen', tab: 'defense', name: 'Regen', baseCost: 6, costGrowth: 1.18, maxLevel: 40,
    apply: (b, l) => { b.regen += 0.0008 * l; }, show: (l) => `+${(0.08 * l).toFixed(2)}%/s` },
  { id: 'w_defense', tab: 'defense', name: 'Defense', baseCost: 8, costGrowth: 1.18, maxLevel: 40,
    apply: (b, l) => { b.defense += 0.006 * l; }, show: (l) => `+${(0.6 * l).toFixed(1)}%` },
  { id: 'w_cash', tab: 'utility', name: 'Cash bonus', baseCost: 6, costGrowth: 1.2, maxLevel: 50,
    apply: (b, l) => { b.cashMult += 0.04 * l; }, show: (l) => `+${4 * l}%` },
  { id: 'w_coins', tab: 'utility', name: 'Coin bonus', baseCost: 10, costGrowth: 1.22, maxLevel: 50,
    apply: (b, l) => { b.coinMult += 0.03 * l; }, show: (l) => `+${3 * l}%` },
  { id: 'w_startCash', tab: 'utility', name: 'Starting cash', baseCost: 6, costGrowth: 1.2, maxLevel: 40,
    apply: (b, l) => { b.startingCash += startCash(l); }, show: (l) => `$${fmt(startCash(l))}` },
];

export function workshopCost(def: WorkshopDef, level: number, discount = 0): number {
  return Math.ceil(def.baseCost * Math.pow(def.costGrowth, level) * (1 - discount));
}

// ---------------------------------------------------------------------------
// Labs: research that costs coins and takes real time, even while closed
// ---------------------------------------------------------------------------

export interface LabDef {
  id: string;
  name: string;
  desc: string;
  baseCost: number;
  costGrowth: number;
  baseMinutes: number;
  timeGrowth: number;
  maxLevel: number;
  apply: (b: MetaBonuses, level: number) => void;
  show: (level: number) => string;
}

export const LAB_MAX_MINUTES = 12 * 60;
/** Coins to unlock each research slot. The first slot is free. */
export const LAB_SLOT_COSTS = [0, 150, 1000, 6000];

export const LABS: LabDef[] = [
  { id: 'l_damage', name: 'Damage', desc: 'More damage on every shot', baseCost: 15, costGrowth: 1.28, baseMinutes: 3, timeGrowth: 1.3, maxLevel: 60,
    apply: (b, l) => { b.damageMult *= 1 + 0.04 * l; }, show: (l) => `+${4 * l}%` },
  { id: 'l_health', name: 'Health', desc: 'More max health', baseCost: 15, costGrowth: 1.28, baseMinutes: 3, timeGrowth: 1.3, maxLevel: 60,
    apply: (b, l) => { b.healthMult *= 1 + 0.04 * l; }, show: (l) => `+${4 * l}%` },
  { id: 'l_attackSpeed', name: 'Attack speed', desc: 'Fire faster', baseCost: 30, costGrowth: 1.3, baseMinutes: 5, timeGrowth: 1.32, maxLevel: 40,
    apply: (b, l) => { b.attackSpeedMult *= 1 + 0.02 * l; }, show: (l) => `+${2 * l}%` },
  { id: 'l_critDamage', name: 'Crit damage', desc: 'Critical hits hit harder', baseCost: 40, costGrowth: 1.3, baseMinutes: 5, timeGrowth: 1.3, maxLevel: 30,
    apply: (b, l) => { b.critMult += 0.1 * l; }, show: (l) => `+${(0.1 * l).toFixed(1)}x` },
  { id: 'l_multishot', name: 'Multishot', desc: 'Chance to fire a second shot at another enemy', baseCost: 60, costGrowth: 1.35, baseMinutes: 8, timeGrowth: 1.33, maxLevel: 20,
    apply: (b, l) => { b.multishot += 0.015 * l; }, show: (l) => `${(1.5 * l).toFixed(1)}%` },
  { id: 'l_coins', name: 'Coin yield', desc: 'More coins from waves and kills', baseCost: 25, costGrowth: 1.3, baseMinutes: 4, timeGrowth: 1.3, maxLevel: 20,
    apply: (b, l) => { b.coinMult += 0.05 * l; }, show: (l) => `+${5 * l}%` },
  { id: 'l_cash', name: 'Cash yield', desc: 'More cash from kills', baseCost: 20, costGrowth: 1.28, baseMinutes: 3, timeGrowth: 1.3, maxLevel: 20,
    apply: (b, l) => { b.cashMult += 0.05 * l; }, show: (l) => `+${5 * l}%` },
  { id: 'l_discount', name: 'Upgrade discount', desc: 'Cheaper upgrades during a run', baseCost: 50, costGrowth: 1.32, baseMinutes: 6, timeGrowth: 1.32, maxLevel: 20,
    apply: (b, l) => { b.upgradeDiscount += 0.015 * l; }, show: (l) => `-${(1.5 * l).toFixed(1)}%` },
  { id: 'l_workshopDiscount', name: 'Workshop discount', desc: 'Cheaper Workshop upgrades', baseCost: 80, costGrowth: 1.33, baseMinutes: 10, timeGrowth: 1.33, maxLevel: 25,
    apply: (b, l) => { b.workshopDiscount += 0.01 * l; }, show: (l) => `-${l}%` },
  { id: 'l_labSpeed', name: 'Lab speed', desc: 'Research finishes sooner', baseCost: 100, costGrowth: 1.35, baseMinutes: 15, timeGrowth: 1.35, maxLevel: 20,
    apply: (b, l) => { b.labSpeed *= 1 + 0.05 * l; }, show: (l) => `+${5 * l}%` },
];

export function labCost(def: LabDef, level: number): number {
  return Math.ceil(def.baseCost * Math.pow(def.costGrowth, level));
}

export function labMinutes(def: LabDef, level: number, labSpeed = 1): number {
  return Math.min(LAB_MAX_MINUTES, def.baseMinutes * Math.pow(def.timeGrowth, level)) / labSpeed;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const SUFFIXES = ['', 'K', 'M', 'B', 'T', 'q', 'Q', 's', 'S', 'O', 'N', 'D'];

export function fmt(v: number): string {
  if (!Number.isFinite(v)) return '∞';
  if (v < 1000) return Math.floor(v).toString();
  const tier = Math.min(SUFFIXES.length - 1, Math.floor(Math.log10(v) / 3));
  const scaled = v / Math.pow(1000, tier);
  return `${scaled.toFixed(scaled < 10 ? 2 : scaled < 100 ? 1 : 0)}${SUFFIXES[tier]}`;
}

export function num(v: number): string {
  return v >= 1000 ? fmt(v) : v.toFixed(v < 10 ? 1 : 0);
}

export function pct(v: number): string {
  return `${(v * 100).toFixed(v < 0.1 && v > 0 ? 1 : 0)}%`;
}

function mult(v: number): string {
  return v >= 1000 ? fmt(v) : v.toFixed(2);
}

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}
