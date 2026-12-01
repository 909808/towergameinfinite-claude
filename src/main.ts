import { ENEMIES, Shape, TOWER, UPGRADES, WAVE, fmt, type UpgradeTab } from './sim/balance.ts';
import { KIND_INDEX, World } from './sim/world.ts';
import { Renderer } from './render/renderer.ts';

const STEP = 1 / 60; // fixed simulation step, in seconds
const BG = 0x0e1020;
const ACCENT = 0x4cc9f0;
const KIND_COLORS = KIND_INDEX.map((k) => ENEMIES[k].color);
const KIND_SHAPES = KIND_INDEX.map((k) => ENEMIES[k].shape);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>('game');
const renderer = new Renderer(canvas);
const world = new World();

let speed = 1;
let tab: UpgradeTab = 'attack';

// ---------------------------------------------------------------------------
// Camera: fit the spawn circle into the area left of the upgrade panel.
// ---------------------------------------------------------------------------

function updateCamera() {
  renderer.resize();
  const dpr = renderer.width / Math.max(1, canvas.clientWidth);
  const panel = $('panel').getBoundingClientRect();
  const narrow = window.innerWidth <= 760;
  const viewW = (narrow ? window.innerWidth : panel.left) * dpr;
  const viewH = (narrow ? panel.top : window.innerHeight) * dpr;
  renderer.centerX = viewW / 2;
  renderer.centerY = viewH / 2;
  renderer.scale = Math.min(viewW, viewH) / 2 / (WAVE.spawnRadius * 0.92);
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function draw() {
  const r = renderer;
  r.begin();

  const range = world.stats.range;
  r.push(0, 0, range, 0, ACCENT, 0.05, Shape.Circle);
  r.push(0, 0, range, 0, ACCENT, 0.45, Shape.Ring);

  const e = world.enemies;
  const n = e.pool.highWater;
  for (let i = 0; i < n; i++) {
    if (!e.pool.alive[i]) continue;
    const k = e.kind[i];
    const x = e.x[i];
    const y = e.y[i];
    // Faint enemies show how hurt they are.
    const alpha = 0.45 + 0.55 * (e.hp[i] / e.maxHp[i]);
    r.push(x, y, e.size[i], Math.atan2(-y, -x), KIND_COLORS[k], alpha, KIND_SHAPES[k]);
  }

  const p = world.projectiles;
  for (let i = 0; i < p.pool.highWater; i++) {
    if (!p.pool.alive[i]) continue;
    const crit = p.crit[i] === 1;
    r.push(p.x[i], p.y[i], crit ? 4.5 : 3, 0, crit ? 0xffd166 : 0xffffff, 1, Shape.Circle);
  }

  const hpFrac = world.health / world.stats.maxHealth;
  r.push(0, 0, TOWER.radius * 1.35, 0, ACCENT, 0.25 + 0.5 * hpFrac, Shape.Ring);
  r.push(0, 0, TOWER.radius, world.time * 0.4, ACCENT, 1, Shape.Hexagon);

  r.end(BG);
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

const upgradeButtons = new Map<string, { el: HTMLButtonElement; value: HTMLElement; cost: HTMLElement }>();

function buildUpgrades() {
  const box = $('upgrades');
  box.replaceChildren();
  upgradeButtons.clear();
  for (const def of UPGRADES) {
    if (def.tab !== tab) continue;
    const el = document.createElement('button');
    el.className = 'upgrade';
    el.innerHTML = `<span class="name">${def.name}</span><span class="cost"></span><span class="value"></span>`;
    el.addEventListener('click', () => {
      world.buy(def.id);
      refreshUI();
    });
    box.append(el);
    upgradeButtons.set(def.id, { el, value: el.querySelector('.value')!, cost: el.querySelector('.cost')! });
  }
  refreshUI();
}

function refreshUI() {
  $('wave').textContent = String(world.wave);
  $('wave-bar').style.width = `${(world.waveTimer / WAVE.duration) * 100}%`;
  $('health').textContent = `${world.invincible ? 'test mode · ' : ''}${fmt(Math.max(0, world.health))} / ${fmt(world.stats.maxHealth)}`;
  $('health-bar').style.width = `${Math.max(0, world.health / world.stats.maxHealth) * 100}%`;
  $('cash').textContent = `$${fmt(world.cash)}`;
  $('coins').textContent = fmt(world.coins);

  for (const def of UPGRADES) {
    const b = upgradeButtons.get(def.id);
    if (!b) continue;
    const lv = world.levels[def.id];
    const maxed = lv >= def.maxLevel;
    b.value.textContent = maxed ? `${def.format(lv)} (max)` : `${def.format(lv)} → ${def.format(lv + 1)}`;
    b.cost.textContent = maxed ? 'MAX' : `$${fmt(world.costOf(def.id))}`;
    b.el.classList.toggle('maxed', maxed);
    b.el.disabled = !world.canBuy(def.id);
  }

  const over = $('gameover');
  if (world.state === 'gameover' && over.hidden) {
    const s = world.summary();
    $('summary').innerHTML =
      `Reached wave <b>${s.wave}</b><br>` +
      `Enemies destroyed: <b>${fmt(s.kills)}</b><br>` +
      `Cash earned: <b>$${fmt(s.cashEarned)}</b><br>` +
      `Coins earned: <b class="coins">${fmt(s.coins)}</b>`;
    over.hidden = false;
  }
}

function setSpeed(s: number) {
  speed = s;
  document.querySelectorAll<HTMLButtonElement>('#controls [data-speed]').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.speed) === s);
  });
}

document.querySelectorAll<HTMLButtonElement>('#controls [data-speed]').forEach((b) => {
  b.addEventListener('click', () => setSpeed(Number(b.dataset.speed)));
});

document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach((b) => {
  b.addEventListener('click', () => {
    tab = b.dataset.tab as UpgradeTab;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
    buildUpgrades();
  });
});

$('restart').addEventListener('click', () => {
  world.reset();
  $('gameover').hidden = true;
  refreshUI();
});

$('stress').addEventListener('click', () => {
  world.invincible = true;
  for (let i = 0; i < 5000; i++) world.spawn('basic', Math.random() * Math.PI * 2, 300 + Math.random() * 260);
});

let lastSpeed = 1;
window.addEventListener('keydown', (ev) => {
  if (ev.code === 'Space') {
    ev.preventDefault();
    if (speed === 0) setSpeed(lastSpeed);
    else {
      lastSpeed = speed;
      setSpeed(0);
    }
  } else if (ev.key >= '1' && ev.key <= '4') {
    setSpeed([1, 2, 4, 8][Number(ev.key) - 1]);
  }
});

window.addEventListener('resize', updateCamera);

// ---------------------------------------------------------------------------
// Main loop: fixed-step simulation, render once per display frame.
// ---------------------------------------------------------------------------

let last = performance.now();
let acc = 0;
let uiTimer = 0;
let fpsFrames = 0;
let fpsTime = 0;
let simMs = 0;

function frame(now: number) {
  const elapsed = Math.min(0.1, (now - last) / 1000);
  last = now;

  acc += elapsed * speed;
  const maxSteps = Math.max(4, speed * 4);
  let steps = 0;
  const t0 = performance.now();
  while (acc >= STEP && steps < maxSteps) {
    world.step(STEP);
    acc -= STEP;
    steps++;
  }
  if (steps === maxSteps) acc = 0; // fell behind: drop time rather than spiral
  simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;

  draw();

  uiTimer += elapsed;
  if (uiTimer > 0.1) {
    uiTimer = 0;
    refreshUI();
  }

  fpsFrames++;
  fpsTime += elapsed;
  if (fpsTime >= 0.5) {
    $('perf').textContent = `${Math.round(fpsFrames / fpsTime)} fps · ${fmt(world.enemies.pool.count)} enemies · sim ${simMs.toFixed(1)}ms`;
    fpsFrames = 0;
    fpsTime = 0;
  }

  requestAnimationFrame(frame);
}

updateCamera();
buildUpgrades();
requestAnimationFrame(frame);

// Expose for debugging and automated tests.
(window as unknown as { game: unknown }).game = { world, setSpeed };
