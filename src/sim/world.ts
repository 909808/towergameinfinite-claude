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
  baseBonuses,
  cashScale,
  computeStats,
  enemyDamageScale,
  enemyHpScale,
  enemyMix,
  killCoinScale,
  upgradeCost,
  waveCoins,
  type EnemyKind,
  type MetaBonuses,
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

// Enemies walk straight at the tower, so each one is stored as a fixed
// direction plus a distance. Moving is one subtraction, with no square roots.
export class Enemies {
  pool: Pool;
  dirX: Float32Array; // unit vector from the tower toward the enemy
  dirY: Float32Array;
  dist: Float32Array; // distance from the tower's center
  prevDist: Float32Array; // distance at the previous step, for smooth drawing
  hp: Float32Array;
  maxHp: Float32Array;
  damage: Float32Array;
  speed: Float32Array;
  size: Float32Array;
  cash: Float32Array;
  coins: Float32Array;
  attackInterval: Float32Array;
  attackTimer: Float32Array;
  pending: Float32Array; // damage already in flight toward this enemy
  flash: Float32Array; // 1 right after being hit, fades to 0
  kind: Uint8Array;

  constructor(cap: number) {
    this.pool = new Pool(cap);
    this.dirX = new Float32Array(cap);
    this.dirY = new Float32Array(cap);
    this.dist = new Float32Array(cap);
    this.prevDist = new Float32Array(cap);
    this.hp = new Float32Array(cap);
    this.maxHp = new Float32Array(cap);
    this.damage = new Float32Array(cap);
    this.speed = new Float32Array(cap);
    this.size = new Float32Array(cap);
    this.cash = new Float32Array(cap);
    this.coins = new Float32Array(cap);
    this.attackInterval = new Float32Array(cap);
    this.attackTimer = new Float32Array(cap);
    this.pending = new Float32Array(cap);
    this.flash = new Float32Array(cap);
    this.kind = new Uint8Array(cap);
  }
}

export class Projectiles {
  pool: Pool;
  x: Float32Array;
  y: Float32Array;
  px: Float32Array;
  py: Float32Array;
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
    this.px = new Float32Array(cap);
    this.py = new Float32Array(cap);
    this.tx = new Float32Array(cap);
    this.ty = new Float32Array(cap);
    this.target = new Int32Array(cap);
    this.targetGen = new Uint32Array(cap);
    this.damage = new Float32Array(cap);
    this.crit = new Uint8Array(cap);
  }
}

export type GameState = 'playing' | 'gameover';
export type EndReason = 'destroyed' | 'retreat';

export interface RunSummary {
  wave: number;
  kills: number;
  coins: number;
  cashEarned: number;
  time: number;
  reason: EndReason;
}

export function emptyLevels(): Record<UpgradeId, number> {
  const lv = {} as Record<UpgradeId, number>;
  for (const u of UPGRADES) lv[u.id] = 0;
  return lv;
}

/** Most deaths kept per frame for visual effects. Extra ones are skipped. */
const EVENT_CAP = 4096;

export class World {
  readonly enemies: Enemies;
  readonly projectiles: Projectiles;
  rng: () => number;

  state: GameState = 'playing';
  endReason: EndReason = 'destroyed';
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

  meta: MetaBonuses = baseBonuses();
  levels = emptyLevels();
  stats: TowerStats = computeStats(this.levels, this.meta);

  // Things the renderer reads for effects. The renderer clears them.
  recordEvents = false;
  readonly deathX = new Float32Array(EVENT_CAP);
  readonly deathY = new Float32Array(EVENT_CAP);
  readonly deathKind = new Uint8Array(EVENT_CAP);
  deathCount = 0;
  hurt = 0; // damage taken since the renderer last looked
  aimAngle = -Math.PI / 2;
  sinceShot = 1;

  constructor(opts: { enemyCap?: number; projectileCap?: number; seed?: number; meta?: MetaBonuses } = {}) {
    this.enemies = new Enemies(opts.enemyCap ?? 150_000);
    this.projectiles = new Projectiles(opts.projectileCap ?? 20_000);
    this.rng = mulberry32(opts.seed ?? (Math.random() * 2 ** 32) >>> 0);
    this.reset(opts.meta);
  }

  reset(meta?: MetaBonuses) {
    if (meta) this.meta = meta;
    this.enemies.pool.reset();
    this.projectiles.pool.reset();
    this.state = 'playing';
    this.endReason = 'destroyed';
    this.invincible = false;
    this.time = 0;
    this.wave = 1;
    this.waveTimer = 0;
    this.spawnAcc = 0;
    this.attackAcc = 0;
    this.coins = 0;
    this.kills = 0;
    this.cashEarned = 0;
    this.levels = emptyLevels();
    this.stats = computeStats(this.levels, this.meta);
    this.health = this.stats.maxHealth;
    this.cash = this.meta.startingCash;
    this.deathCount = 0;
    this.hurt = 0;
    this.aimAngle = -Math.PI / 2;
    this.sinceShot = 1;
  }

  /** Swap in new permanent bonuses mid-run (for example, research finished). */
  setMeta(meta: MetaBonuses) {
    this.meta = meta;
    this.recompute();
  }

  private recompute() {
    const oldMax = this.stats.maxHealth;
    this.stats = computeStats(this.levels, this.meta);
    // Gaining max health also heals by the amount gained.
    if (this.stats.maxHealth > oldMax) this.health += this.stats.maxHealth - oldMax;
    this.health = Math.min(this.health, this.stats.maxHealth);
  }

  /** Stop the run early and keep everything earned so far. */
  endRun() {
    if (this.state !== 'playing') return;
    this.state = 'gameover';
    this.endReason = 'retreat';
  }

  // -------------------------------------------------------------------------
  // Upgrades
  // -------------------------------------------------------------------------

  costOf(id: UpgradeId): number {
    const def = UPGRADES.find((u) => u.id === id)!;
    return upgradeCost(def, this.levels[id], this.meta.upgradeDiscount);
  }

  isMaxed(id: UpgradeId): boolean {
    const def = UPGRADES.find((u) => u.id === id)!;
    return this.levels[id] >= def.maxLevel;
  }

  canBuy(id: UpgradeId): boolean {
    return this.state === 'playing' && !this.isMaxed(id) && this.cash >= this.costOf(id);
  }

  buy(id: UpgradeId): boolean {
    if (!this.canBuy(id)) return false;
    this.cash -= this.costOf(id);
    this.levels[id]++;
    this.recompute();
    return true;
  }

  /** Buy up to `count` levels. Returns how many were bought. */
  buyMany(id: UpgradeId, count: number): number {
    let n = 0;
    while (n < count && this.buy(id)) n++;
    return n;
  }

  /** Stats as they would be with one more level of an upgrade. */
  previewStats(id: UpgradeId): TowerStats {
    const lv = { ...this.levels, [id]: this.levels[id] + 1 };
    return computeStats(lv, this.meta);
  }

  // -------------------------------------------------------------------------
  // Simulation step
  // -------------------------------------------------------------------------

  step(dt: number) {
    if (this.state !== 'playing') return;
    this.time += dt;
    this.sinceShot += dt;

    this.updateWave(dt);
    this.updateEnemies(dt);
    this.updateTowerAttack(dt);
    this.updateProjectiles(dt);

    this.health = Math.min(this.stats.maxHealth, this.health + this.stats.regenPerSec * dt);
    if (this.invincible) this.health = Math.max(this.health, 1);
    if (this.health <= 0) {
      this.health = 0;
      this.state = 'gameover';
      this.endReason = 'destroyed';
    }
  }

  private updateWave(dt: number) {
    this.waveTimer += dt;
    if (this.waveTimer >= WAVE.duration) {
      this.waveTimer -= WAVE.duration;
      this.coins += waveCoins(this.wave) * this.stats.coinMult;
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
    const hp = def.hp * enemyHpScale(w);
    e.dirX[i] = Math.cos(angle);
    e.dirY[i] = Math.sin(angle);
    e.dist[i] = e.prevDist[i] = dist;
    e.hp[i] = hp;
    e.maxHp[i] = hp;
    e.damage[i] = def.damage * enemyDamageScale(w);
    e.speed[i] = def.speed;
    e.size[i] = def.size;
    e.cash[i] = def.cash * cashScale(w);
    e.coins[i] = def.coins * killCoinScale(w);
    e.attackInterval[i] = def.attackInterval;
    e.attackTimer[i] = 0;
    e.pending[i] = 0;
    e.flash[i] = 0;
    e.kind[i] = KIND_INDEX.indexOf(kind);
  }

  private updateEnemies(dt: number) {
    const e = this.enemies;
    const n = e.pool.highWater;
    const alive = e.pool.alive;
    const reach = TOWER.radius;
    const fade = dt * 10;
    let incoming = 0;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      const d = e.dist[i];
      e.prevDist[i] = d;
      if (e.flash[i] > 0) e.flash[i] -= fade;
      const stop = reach + e.size[i];
      if (d > stop) {
        const next = d - e.speed[i] * dt;
        e.dist[i] = next > stop ? next : stop;
      } else {
        e.attackTimer[i] += dt;
        if (e.attackTimer[i] >= e.attackInterval[i]) {
          e.attackTimer[i] -= e.attackInterval[i];
          incoming += e.damage[i];
        }
      }
    }
    if (incoming > 0) {
      const dealt = incoming * (1 - this.stats.defense);
      this.health -= dealt;
      this.hurt += dealt;
    }
  }

  /** Nearest enemy in range that will not already die from shots in flight. */
  private findTarget(): number {
    const e = this.enemies;
    const n = e.pool.highWater;
    const alive = e.pool.alive;
    const dist = e.dist;
    let best = -1;
    let bestD = this.stats.range;
    for (let i = 0; i < n; i++) {
      const d = dist[i];
      if (d >= bestD || !alive[i] || e.pending[i] >= e.hp[i]) continue;
      bestD = d;
      best = i;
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
      if (this.stats.multishot > 0 && this.rng() < this.stats.multishot) {
        const extra = this.findTarget();
        if (extra >= 0) this.fire(extra);
      }
    }
  }

  private fire(t: number) {
    const p = this.projectiles;
    const i = p.pool.alloc();
    if (i < 0) return;
    const e = this.enemies;
    const crit = this.rng() < this.stats.critChance;
    const dmg = this.stats.damage * (crit ? this.stats.critMult : 1);
    // Shots leave from the tower's edge, toward the target.
    const a = Math.atan2(e.dirY[t], e.dirX[t]);
    const sx = Math.cos(a) * TOWER.radius;
    const sy = Math.sin(a) * TOWER.radius;
    p.x[i] = p.px[i] = sx;
    p.y[i] = p.py[i] = sy;
    p.target[i] = t;
    p.targetGen[i] = e.pool.gen[t];
    p.tx[i] = e.dirX[t] * e.dist[t];
    p.ty[i] = e.dirY[t] * e.dist[t];
    p.damage[i] = dmg;
    p.crit[i] = crit ? 1 : 0;
    e.pending[t] += dmg;
    this.aimAngle = a;
    this.sinceShot = 0;
  }

  private updateProjectiles(dt: number) {
    const p = this.projectiles;
    const e = this.enemies;
    const n = p.pool.highWater;
    const step = TOWER.projectileSpeed * dt;
    for (let i = 0; i < n; i++) {
      if (!p.pool.alive[i]) continue;
      p.px[i] = p.x[i];
      p.py[i] = p.y[i];
      const t = p.target[i];
      const targetAlive = e.pool.alive[t] === 1 && e.pool.gen[t] === p.targetGen[i];
      if (targetAlive) {
        p.tx[i] = e.dirX[t] * e.dist[t];
        p.ty[i] = e.dirY[t] * e.dist[t];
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
    e.flash[t] = 1;
    if (e.hp[t] <= 0) {
      const gained = e.cash[t] * this.stats.cashMult;
      this.cash += gained;
      this.cashEarned += gained;
      this.coins += e.coins[t] * this.stats.coinMult;
      this.kills++;
      if (this.recordEvents && this.deathCount < EVENT_CAP) {
        const k = this.deathCount++;
        this.deathX[k] = e.dirX[t] * e.dist[t];
        this.deathY[k] = e.dirY[t] * e.dist[t];
        this.deathKind[k] = e.kind[t];
      }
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
      reason: this.endReason,
    };
  }
}
