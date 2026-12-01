// The game simulation. Pure logic with no DOM or rendering, so the same code
// runs in the browser and in the headless balance simulator.
//
// Enemies and projectiles are stored as "struct of arrays" (one typed array
// per field) instead of one object per enemy. That keeps memory tight and
// lets the loops run fast with tens of thousands of entities.

import {
  BOSS_EVERY,
  ENEMIES,
  TOWER,
  UPGRADES,
  WAVE,
  computeStats,
  enemyMix,
  upgradeCost,
  type EnemyKind,
  type TowerStats,
  type UpgradeId,
} from './balance.ts';

export const KIND_INDEX: EnemyKind[] = ['basic', 'fast', 'tank', 'boss'];

/** Small fast seeded RNG so runs can be replayed in the simulator. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Pool {
  capacity: number;
  alive: Uint8Array;
  gen: Uint32Array;
  free: Int32Array;
  freeTop = 0;
  highWater = 0;
  count = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.alive = new Uint8Array(capacity);
    this.gen = new Uint32Array(capacity);
    this.free = new Int32Array(capacity);
  }

  alloc(): number {
    let i: number;
    if (this.freeTop > 0) i = this.free[--this.freeTop];
    else if (this.highWater < this.capacity) i = this.highWater++;
    else return -1;
    this.alive[i] = 1;
    this.gen[i]++;
    this.count++;
    return i;
  }

  release(i: number) {
    this.alive[i] = 0;
    this.free[this.freeTop++] = i;
    this.count--;
  }

  reset() {
    this.alive.fill(0);
    this.freeTop = 0;
    this.highWater = 0;
    this.count = 0;
  }
}

export class Enemies {
  pool: Pool;
  x: Float32Array;
  y: Float32Array;
  hp: Float32Array;
  maxHp: Float32Array;
  damage: Float32Array;
  speed: Float32Array;
  size: Float32Array;
  cash: Float32Array;
  attackInterval: Float32Array;
  attackTimer: Float32Array;
  pending: Float32Array; // damage already in flight toward this enemy
  kind: Uint8Array;

  constructor(cap: number) {
    this.pool = new Pool(cap);
    this.x = new Float32Array(cap);
    this.y = new Float32Array(cap);
    this.hp = new Float32Array(cap);
    this.maxHp = new Float32Array(cap);
    this.damage = new Float32Array(cap);
    this.speed = new Float32Array(cap);
    this.size = new Float32Array(cap);
    this.cash = new Float32Array(cap);
    this.attackInterval = new Float32Array(cap);
    this.attackTimer = new Float32Array(cap);
    this.pending = new Float32Array(cap);
    this.kind = new Uint8Array(cap);
  }
}

export class Projectiles {
  pool: Pool;
  x: Float32Array;
  y: Float32Array;
  tx: Float32Array; // last known target position
  ty: Float32Array;
  target: Int32Array;
  targetGen: Uint32Array;
  damage: Float32Array;
  crit: Uint8Array;

  constructor(cap: number) {
    this.pool = new Pool(cap);
    this.x = new Float32Array(cap);
    this.y = new Float32Array(cap);
    this.tx = new Float32Array(cap);
    this.ty = new Float32Array(cap);
    this.target = new Int32Array(cap);
    this.targetGen = new Uint32Array(cap);
    this.damage = new Float32Array(cap);
    this.crit = new Uint8Array(cap);
  }
}

export type GameState = 'playing' | 'gameover';

export interface RunSummary {
  wave: number;
  kills: number;
  coins: number;
  cashEarned: number;
  time: number;
}

export function emptyLevels(): Record<UpgradeId, number> {
  const lv = {} as Record<UpgradeId, number>;
  for (const u of UPGRADES) lv[u.id] = 0;
  return lv;
}

export class World {
  readonly enemies: Enemies;
  readonly projectiles: Projectiles;
  rng: () => number;

  state: GameState = 'playing';
  /** Performance test mode: the tower cannot die. */
  invincible = false;
  time = 0;
  wave = 1;
  waveTimer = 0;
  spawnAcc = 0;
  attackAcc = 0;

  health = 0;
  cash = 0;
  coins = 0;
  kills = 0;
  cashEarned = 0;

  levels = emptyLevels();
  stats: TowerStats = computeStats(this.levels);

  constructor(opts: { enemyCap?: number; projectileCap?: number; seed?: number } = {}) {
    this.enemies = new Enemies(opts.enemyCap ?? 100_000);
    this.projectiles = new Projectiles(opts.projectileCap ?? 20_000);
    this.rng = mulberry32(opts.seed ?? (Math.random() * 2 ** 32) >>> 0);
    this.reset();
  }

  reset() {
    this.enemies.pool.reset();
    this.projectiles.pool.reset();
    this.state = 'playing';
    this.invincible = false;
    this.time = 0;
    this.wave = 1;
    this.waveTimer = 0;
    this.spawnAcc = 0;
    this.attackAcc = 0;
    this.cash = 0;
    this.coins = 0;
    this.kills = 0;
    this.cashEarned = 0;
    this.levels = emptyLevels();
    this.stats = computeStats(this.levels);
    this.health = this.stats.maxHealth;
  }

  // -------------------------------------------------------------------------
  // Upgrades
  // -------------------------------------------------------------------------

  costOf(id: UpgradeId): number {
    const def = UPGRADES.find((u) => u.id === id)!;
    return upgradeCost(def, this.levels[id]);
  }

  canBuy(id: UpgradeId): boolean {
    const def = UPGRADES.find((u) => u.id === id)!;
    return this.state === 'playing' && this.levels[id] < def.maxLevel && this.cash >= this.costOf(id);
  }

  buy(id: UpgradeId): boolean {
    if (!this.canBuy(id)) return false;
    this.cash -= this.costOf(id);
    const oldMax = this.stats.maxHealth;
    this.levels[id]++;
    this.stats = computeStats(this.levels);
    // Buying health also heals by the amount gained.
    if (this.stats.maxHealth > oldMax) this.health += this.stats.maxHealth - oldMax;
    return true;
  }

  // -------------------------------------------------------------------------
  // Simulation step
  // -------------------------------------------------------------------------

  step(dt: number) {
    if (this.state !== 'playing') return;
    this.time += dt;

    this.updateWave(dt);
    this.updateEnemies(dt);
    this.updateTowerAttack(dt);
    this.updateProjectiles(dt);

    this.health = Math.min(this.stats.maxHealth, this.health + this.stats.regenPerSec * dt);
    if (this.invincible) this.health = Math.max(this.health, 1);
    if (this.health <= 0) {
      this.health = 0;
      this.state = 'gameover';
    }
  }

  private updateWave(dt: number) {
    this.waveTimer += dt;
    if (this.waveTimer >= WAVE.duration) {
      this.waveTimer -= WAVE.duration;
      this.coins += WAVE.coinsPerWave * this.stats.coinMult;
      this.wave++;
      if (this.wave % BOSS_EVERY === 0) this.spawn('boss');
    }
    const rate = WAVE.spawnPerSec + WAVE.spawnPerSecPerWave * (this.wave - 1);
    this.spawnAcc += rate * dt;
    const mix = enemyMix(this.wave);
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      const r = this.rng();
      this.spawn(r < mix.tank ? 'tank' : r < mix.tank + mix.fast ? 'fast' : 'basic');
    }
  }

  spawn(kind: EnemyKind, angle = this.rng() * Math.PI * 2, dist: number = WAVE.spawnRadius) {
    const e = this.enemies;
    const i = e.pool.alloc();
    if (i < 0) return;
    const def = ENEMIES[kind];
    const w = this.wave - 1;
    const hp = def.hp * Math.pow(WAVE.hpGrowth, w);
    e.x[i] = Math.cos(angle) * dist;
    e.y[i] = Math.sin(angle) * dist;
    e.hp[i] = hp;
    e.maxHp[i] = hp;
    e.damage[i] = def.damage * Math.pow(WAVE.damageGrowth, w);
    e.speed[i] = def.speed;
    e.size[i] = def.size;
    e.cash[i] = def.cash * Math.pow(WAVE.cashGrowth, w);
    e.attackInterval[i] = def.attackInterval;
    e.attackTimer[i] = 0;
    e.pending[i] = 0;
    e.kind[i] = KIND_INDEX.indexOf(kind);
  }

  private updateEnemies(dt: number) {
    const e = this.enemies;
    const n = e.pool.highWater;
    const alive = e.pool.alive;
    const reach = TOWER.radius;
    const armor = 1 - this.stats.defense;
    let incoming = 0;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      const x = e.x[i];
      const y = e.y[i];
      const d = Math.sqrt(x * x + y * y);
      const stop = reach + e.size[i];
      if (d > stop) {
        const move = Math.min(e.speed[i] * dt, d - stop);
        e.x[i] = x - (x / d) * move;
        e.y[i] = y - (y / d) * move;
      } else {
        e.attackTimer[i] += dt;
        if (e.attackTimer[i] >= e.attackInterval[i]) {
          e.attackTimer[i] -= e.attackInterval[i];
          incoming += e.damage[i];
        }
      }
    }
    this.health -= incoming * armor;
  }

  /** Nearest enemy in range that will not already die from shots in flight. */
  private findTarget(): number {
    const e = this.enemies;
    const n = e.pool.highWater;
    const alive = e.pool.alive;
    const r = this.stats.range;
    let best = -1;
    let bestD = r * r;
    for (let i = 0; i < n; i++) {
      if (!alive[i] || e.pending[i] >= e.hp[i]) continue;
      const d = e.x[i] * e.x[i] + e.y[i] * e.y[i];
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  private updateTowerAttack(dt: number) {
    this.attackAcc = Math.min(this.attackAcc + this.stats.attacksPerSec * dt, 5);
    while (this.attackAcc >= 1) {
      const t = this.findTarget();
      if (t < 0) {
        this.attackAcc = Math.min(this.attackAcc, 1);
        return;
      }
      this.attackAcc -= 1;
      this.fire(t);
    }
  }

  private fire(t: number) {
    const p = this.projectiles;
    const i = p.pool.alloc();
    if (i < 0) return;
    const crit = this.rng() < this.stats.critChance;
    const dmg = this.stats.damage * (crit ? TOWER.critMultiplier : 1);
    p.x[i] = 0;
    p.y[i] = 0;
    p.target[i] = t;
    p.targetGen[i] = this.enemies.pool.gen[t];
    p.tx[i] = this.enemies.x[t];
    p.ty[i] = this.enemies.y[t];
    p.damage[i] = dmg;
    p.crit[i] = crit ? 1 : 0;
    this.enemies.pending[t] += dmg;
  }

  private updateProjectiles(dt: number) {
    const p = this.projectiles;
    const e = this.enemies;
    const n = p.pool.highWater;
    const step = TOWER.projectileSpeed * dt;
    for (let i = 0; i < n; i++) {
      if (!p.pool.alive[i]) continue;
      const t = p.target[i];
      const targetAlive = e.pool.alive[t] && e.pool.gen[t] === p.targetGen[i];
      if (targetAlive) {
        p.tx[i] = e.x[t];
        p.ty[i] = e.y[t];
      }
      const dx = p.tx[i] - p.x[i];
      const dy = p.ty[i] - p.y[i];
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= step) {
        if (targetAlive) this.hit(t, p.damage[i]);
        p.pool.release(i);
      } else {
        p.x[i] += (dx / d) * step;
        p.y[i] += (dy / d) * step;
      }
    }
  }

  private hit(t: number, dmg: number) {
    const e = this.enemies;
    e.hp[t] -= dmg;
    e.pending[t] = Math.max(0, e.pending[t] - dmg);
    if (e.hp[t] <= 0) {
      const gained = e.cash[t] * this.stats.cashMult;
      this.cash += gained;
      this.cashEarned += gained;
      this.kills++;
      e.pool.release(t);
    }
  }

  summary(): RunSummary {
    return {
      wave: this.wave,
      kills: this.kills,
      coins: Math.floor(this.coins),
      cashEarned: this.cashEarned,
      time: this.time,
    };
  }
}
