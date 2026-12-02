// Turns the simulation into pictures: enemies, shots, the tower, and purely
// visual effects (hit flashes, death bursts, screen shake) that never affect
// the game rules.

import { ENEMIES, NEON, Shape, TOWER } from '../sim/balance.ts';
import { KIND_INDEX, type World } from '../sim/world.ts';
import type { Renderer } from './renderer.ts';

const ACCENT = 0x4cc9f0;
const ACCENT_HOT = 0xa5ecff;
const CRIT = 0xffd166;
const KIND_COLORS = KIND_INDEX.map((k) => ENEMIES[k].color);
const KIND_SHAPES = KIND_INDEX.map((k) => ENEMIES[k].shape);
const KIND_BAR = KIND_INDEX.map((k) => k === 'tank' || k === 'boss');
const KIND_SPIN = KIND_INDEX.map((k) => (k === 'basic' ? 1.6 : k === 'tank' ? 0.5 : k === 'boss' ? 0.25 : 0));

const PARTICLE_CAP = 40_000;
const PARKED_DRAW_LIMIT = 3_000;

function mix(a: number, b: number, t: number): number {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const r = ((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t);
  const g = ((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t);
  const bl = (a & 255) + (((b & 255) - (a & 255)) * t);
  return ((r & 255) << 16) | ((g & 255) << 8) | (bl & 255);
}

class Particles {
  x = new Float32Array(PARTICLE_CAP);
  y = new Float32Array(PARTICLE_CAP);
  vx = new Float32Array(PARTICLE_CAP);
  vy = new Float32Array(PARTICLE_CAP);
  life = new Float32Array(PARTICLE_CAP);
  maxLife = new Float32Array(PARTICLE_CAP);
  size = new Float32Array(PARTICLE_CAP);
  rot = new Float32Array(PARTICLE_CAP);
  spin = new Float32Array(PARTICLE_CAP);
  color = new Uint32Array(PARTICLE_CAP);
  shape = new Uint8Array(PARTICLE_CAP);
  additive = new Uint8Array(PARTICLE_CAP);
  count = 0;

  add(x: number, y: number, vx: number, vy: number, life: number, size: number, color: number, shape: number, additive: boolean, spin = 0) {
    if (this.count >= PARTICLE_CAP) return;
    const i = this.count++;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.rot[i] = Math.random() * Math.PI * 2;
    this.spin[i] = spin;
    this.color[i] = color;
    this.shape[i] = shape;
    this.additive[i] = additive ? 1 : 0;
  }

  update(dt: number) {
    const drag = Math.exp(-4 * dt);
    let i = 0;
    while (i < this.count) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        // Swap-remove keeps the array dense.
        const j = --this.count;
        this.x[i] = this.x[j];
        this.y[i] = this.y[j];
        this.vx[i] = this.vx[j];
        this.vy[i] = this.vy[j];
        this.life[i] = this.life[j];
        this.maxLife[i] = this.maxLife[j];
        this.size[i] = this.size[j];
        this.rot[i] = this.rot[j];
        this.spin[i] = this.spin[j];
        this.color[i] = this.color[j];
        this.shape[i] = this.shape[j];
        this.additive[i] = this.additive[j];
        continue;
      }
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      this.vx[i] *= drag;
      this.vy[i] *= drag;
      this.rot[i] += this.spin[i] * dt;
      i++;
    }
  }

  draw(r: Renderer) {
    for (let i = 0; i < this.count; i++) {
      const t = this.life[i] / this.maxLife[i];
      if (this.additive[i]) {
        r.glow(this.x[i], this.y[i], this.size[i] * (1.6 - 0.6 * t), this.color[i], t * 0.9);
      } else {
        r.push(this.x[i], this.y[i], this.size[i] * (0.4 + 0.6 * t), this.rot[i], this.color[i], t, this.shape[i]);
      }
    }
  }
}

export class Scene {
  private particles = new Particles();
  private shake = 0;
  private hurtGlow = 0;
  private time = 0;

  /** How hurt the tower looks right now (0..1), for the screen-edge flash. */
  get hurtLevel(): number {
    return this.hurtGlow;
  }

  clearEffects() {
    this.particles.count = 0;
    this.shake = 0;
    this.hurtGlow = 0;
  }

  /**
   * @param alpha how far we are between the last two simulation steps (0..1)
   * @param dt real seconds since the last frame, already scaled by game speed
   */
  draw(r: Renderer, world: World, alpha: number, dt: number) {
    this.time += dt;
    this.consumeEvents(world);
    this.particles.update(dt);
    this.shake = Math.max(0, this.shake - dt * 30);
    this.hurtGlow = Math.max(0, this.hurtGlow - dt * 2.5);

    // Screen shake moves the camera a little, then we put it back.
    const cx = r.centerX;
    const cy = r.centerY;
    if (this.shake > 0) {
      r.centerX += (Math.random() * 2 - 1) * this.shake * r.dpr;
      r.centerY += (Math.random() * 2 - 1) * this.shake * r.dpr;
    }

    r.begin();
    this.drawRange(r, world);
    this.drawEnemies(r, world, alpha);
    this.particles.draw(r);
    this.drawProjectiles(r, world, alpha);
    this.drawTower(r, world);
    r.end();

    r.centerX = cx;
    r.centerY = cy;
  }

  private consumeEvents(world: World) {
    // Many deaths at once (stress tests, late waves) get fewer particles each,
    // so effects never cost more than the game itself.
    const n = world.deathCount;
    const per = n > 0 ? Math.max(1, Math.min(7, Math.floor(1200 / n))) : 0;
    for (let k = 0; k < n; k++) {
      const kind = world.deathKind[k];
      const x = world.deathX[k];
      const y = world.deathY[k];
      const def = ENEMIES[KIND_INDEX[kind]];
      const count = KIND_INDEX[kind] === 'boss' ? 40 : KIND_INDEX[kind] === 'tank' ? per * 2 : per;
      for (let j = 0; j < count; j++) {
        const a = Math.random() * Math.PI * 2;
        const s = 40 + Math.random() * 150 * (def.size / 11) ** 0.5;
        const shape = j % 2 === 0 ? def.shape : Shape.Triangle;
        this.particles.add(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.35 + Math.random() * 0.35, def.size * (0.25 + Math.random() * 0.25), def.color, shape, false, (Math.random() - 0.5) * 12);
      }
      if (n < 400) this.particles.add(x, y, 0, 0, 0.22, def.size * 2.6, def.color, Shape.Glow, true);
      if (KIND_INDEX[kind] === 'boss') {
        this.shake = Math.max(this.shake, 9);
        this.particles.add(x, y, 0, 0, 0.6, def.size * 6, def.color, Shape.Glow, true);
      }
    }
    world.deathCount = 0;

    if (world.invincible) world.hurt = 0; // no flashing or shaking in performance test mode
    if (world.hurt > 0) {
      const frac = world.hurt / Math.max(1, world.stats.maxHealth);
      this.hurtGlow = Math.min(1, this.hurtGlow + 0.25 + frac * 4);
      this.shake = Math.max(this.shake, Math.min(6, 1.5 + frac * 40));
      world.hurt = 0;
    }
  }

  private drawRange(r: Renderer, world: World) {
    const range = world.stats.range;
    r.push(0, 0, range, 0, ACCENT, 0.035, Shape.Circle);
    r.push(0, 0, range, 0, ACCENT, 0.4, Shape.Ring);
  }

  private drawEnemies(r: Renderer, world: World, alpha: number) {
    const e = world.enemies;
    const n = e.pool.highWater;
    const alive = e.pool.alive;
    const t = world.time;
    const ia = 1 - alpha;
    // Enemies parked at the tower pile on top of each other. Past a few
    // thousand, extra ones are hidden under the rest, so skip drawing them.
    let parked = 0;
    const parkedAt = TOWER.radius + 0.01;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      const k = e.kind[i];
      if (e.dist[i] <= parkedAt + e.size[i] && k < 2 && ++parked > PARKED_DRAW_LIMIT) continue;
      const d = e.prevDist[i] * ia + e.dist[i] * alpha;
      const x = e.dirX[i] * d;
      const y = e.dirY[i] * d;
      const size = e.size[i];
      const spin = KIND_SPIN[k];
      const rot = spin > 0 ? t * spin + i * 0.37 : Math.atan2(-y, -x);
      const flash = e.flash[i];
      const color = flash > 0 ? mix(KIND_COLORS[k], 0xffffff, flash * 0.85) : KIND_COLORS[k];
      // A slight swell when hit sells the impact.
      r.push(x, y, size * (1 + 0.18 * Math.max(0, flash)), rot, color, 1, KIND_SHAPES[k] + NEON);

      if (KIND_BAR[k] && e.hp[i] < e.maxHp[i]) {
        const w = size * 1.1;
        const h = 2.2;
        const by = y - size - 7;
        const frac = Math.max(0, e.hp[i] / e.maxHp[i]);
        r.push(x, by, w + 1, 0, 0x000000, 0.65, Shape.Rect, (h + 1) / (w + 1));
        r.push(x - w + w * frac, by, w * frac, 0, 0x7ae582, 1, Shape.Rect, h / Math.max(0.01, w * frac));
      }
    }
  }

  private drawProjectiles(r: Renderer, world: World, alpha: number) {
    const p = world.projectiles;
    const ia = 1 - alpha;
    for (let i = 0; i < p.pool.highWater; i++) {
      if (!p.pool.alive[i]) continue;
      const x = p.px[i] * ia + p.x[i] * alpha;
      const y = p.py[i] * ia + p.y[i] * alpha;
      const crit = p.crit[i] === 1;
      // A short streak behind the shot shows its direction.
      const dx = p.x[i] - p.px[i];
      const dy = p.y[i] - p.py[i];
      const ang = Math.atan2(dy, dx);
      const len = crit ? 11 : 8;
      r.glow(x - Math.cos(ang) * len * 0.6, y - Math.sin(ang) * len * 0.6, len, crit ? CRIT : ACCENT, 0.55, Shape.Rect, ang, 0.18);
      r.glow(x, y, crit ? 16 : 11, crit ? CRIT : ACCENT, 0.55);
      r.push(x, y, crit ? 4.4 : 3.2, 0, crit ? 0xfff3c4 : 0xffffff, 1, Shape.Circle);
    }
  }

  private drawTower(r: Renderer, world: World) {
    const R = TOWER.radius;
    const hp = world.health / world.stats.maxHealth;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 2.2);

    // Aura and health ring.
    r.glow(0, 0, R * 3.2, ACCENT, 0.16 + 0.06 * pulse);
    r.push(0, 0, R * 1.45, 0, 0x203050, 0.9, Shape.ThickRing);
    r.push(0, 0, R * 1.45, 0, mix(0xff5470, ACCENT, hp), 0.35 + 0.65 * hp, Shape.ThickRing);

    // Body: slowly turning hexagon with a solid core.
    r.push(0, 0, R, this.time * 0.35, ACCENT, 1, Shape.Hexagon + NEON);
    r.push(0, 0, R * 0.45, 0, ACCENT_HOT, 1, Shape.Circle);

    // Barrel points at the last target and kicks back when firing.
    const a = world.aimAngle;
    const kick = Math.max(0, 1 - world.sinceShot * 12) * 3;
    const len = R * 0.75;
    const dist = R * 0.55 + len * 0.5 - kick;
    r.push(Math.cos(a) * dist, Math.sin(a) * dist, len * 0.5, a, ACCENT_HOT, 1, Shape.Rect, 0.42);

    // Muzzle flash.
    const flash = Math.max(0, 1 - world.sinceShot * 14);
    if (flash > 0) {
      const mx = Math.cos(a) * (R * 1.25);
      const my = Math.sin(a) * (R * 1.25);
      r.glow(mx, my, 16 * flash + 6, ACCENT_HOT, 0.8 * flash);
    }
  }
}
