import { fmt } from './sim/balance.ts';
import { World } from './sim/world.ts';
import { Renderer } from './render/renderer.ts';
import { Scene } from './render/scene.ts';
import { Progress } from './meta/progress.ts';
import { clearSave, loadSave, newSave, writeSave } from './meta/save.ts';
import { BattleUI } from './ui/battle.ts';
import { HomeUI } from './ui/home.ts';
import { $, confirmButton, toast } from './ui/dom.ts';

// Fixed simulation step, in seconds. At 4x and faster the game steps half as
// often (with twice the step), which halves the cost of huge crowds. The
// balance simulator checks that both give the same results.
const stepFor = (s: number) => (s >= 4 ? 1 / 30 : 1 / 60);

const canvas = $<HTMLCanvasElement>('game');
const renderer = new Renderer(canvas);
const scene = new Scene();
const progress = new Progress(loadSave(), writeSave);
const world = new World({ meta: progress.bonuses() });
world.recordEvents = true;

const battle = new BattleUI(world);
const home = new HomeUI(
  progress,
  () => {
    if (screen === 'home') world.reset(progress.bonuses());
    else world.setMeta(progress.bonuses());
  },
  () => {
    clearSave();
    progress.data = newSave();
    progress.save();
    world.reset(progress.bonuses());
    home.render();
    toast('Progress reset');
  },
);

type Screen = 'home' | 'battle';
let screen: Screen = 'home';
let speed = 1;
let chosenSpeed = 1;
let banked = 0; // coins from the current run already moved into the wallet
let runOver = false;
let lastSave = 0;

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function showHome() {
  screen = 'home';
  world.reset(progress.bonuses());
  scene.clearEffects();
  $('battle').hidden = true;
  $('gameover').hidden = true;
  $('home').hidden = false;
  home.render();
  updateCamera();
}

function startRun() {
  screen = 'battle';
  runOver = false;
  banked = 0;
  world.reset(progress.bonuses());
  scene.clearEffects();
  $('home').hidden = true;
  $('gameover').hidden = true;
  $('battle').hidden = false;
  disarmEndRun();
  battle.start();
  setSpeed(chosenSpeed);
  updateCamera();
}

/** Move coins earned so far this run into the wallet. */
function bankCoins() {
  const total = Math.floor(world.coins);
  if (total > banked) {
    progress.addCoins(total - banked);
    banked = total;
  }
}

function finishRun() {
  runOver = true;
  bankCoins();
  const s = world.summary();
  const best = s.wave > progress.data.stats.bestWave;
  progress.recordRun(s);
  $('over-title').textContent = s.reason === 'retreat' ? 'Run ended' : 'Tower destroyed';
  $('over-best').hidden = !best;
  const mins = Math.floor(s.time / 60);
  const secs = Math.floor(s.time % 60);
  $('summary').innerHTML =
    `<span>Wave reached</span><span>${s.wave}</span>` +
    `<span>Enemies destroyed</span><span>${fmt(s.kills)}</span>` +
    `<span>Cash earned</span><span class="cash">$${fmt(s.cashEarned)}</span>` +
    `<span>Run time</span><span>${mins}m ${String(secs).padStart(2, '0')}s</span>` +
    `<span>Coins earned</span><span class="coins"><span class="coin sm"></span>${fmt(s.coins)}</span>` +
    `<span>Coins in wallet</span><span class="coins"><span class="coin sm"></span>${fmt(progress.coins)}</span>`;
  $('gameover').hidden = false;
  battle.refresh();
}

function setSpeed(s: number) {
  speed = s;
  if (s > 0) chosenSpeed = s;
  document.querySelectorAll<HTMLButtonElement>('#speeds button').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.speed) === s);
  });
}

// ---------------------------------------------------------------------------
// Camera: fit the spawn circle into the area left of the side panel.
// ---------------------------------------------------------------------------

function updateCamera() {
  renderer.resize();
  const dpr = renderer.dpr;
  const panel = (screen === 'home' ? $('home-panel') : $('panel')).getBoundingClientRect();
  const narrow = window.innerWidth <= 860;
  const viewW = (narrow ? window.innerWidth : panel.left) * dpr;
  const viewH = (narrow ? panel.top : window.innerHeight) * dpr;
  renderer.centerX = viewW / 2;
  renderer.centerY = viewH / 2;
  renderer.scale = Math.min(viewW, viewH) / 2 / 515;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

document.querySelectorAll<HTMLButtonElement>('#speeds button').forEach((b) => {
  b.addEventListener('click', () => setSpeed(Number(b.dataset.speed)));
});

$('start-run').addEventListener('click', startRun);
$('restart').addEventListener('click', startRun);
$('go-home').addEventListener('click', showHome);

const disarmEndRun = confirmButton($<HTMLButtonElement>('end-run'), 'Click again to end', () => world.endRun());

$('stress').addEventListener('click', () => {
  world.invincible = true;
  for (let i = 0; i < 10_000; i++) world.spawn('basic', Math.random() * Math.PI * 2, 300 + Math.random() * 260);
});

window.addEventListener('keydown', (ev) => {
  if (screen !== 'battle' || runOver) return;
  if (ev.code === 'Space') {
    ev.preventDefault();
    setSpeed(speed === 0 ? chosenSpeed : 0);
  } else if (ev.key >= '1' && ev.key <= '4') {
    setSpeed([1, 2, 4, 8][Number(ev.key) - 1]);
  }
});

window.addEventListener('resize', updateCamera);

// Save whenever the window is hidden or closed, so nothing earned is lost.
const flush = () => {
  if (screen === 'battle') bankCoins();
  progress.save();
};
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush();
});
window.addEventListener('pagehide', flush);

// ---------------------------------------------------------------------------
// Labs: finish research on a timer, including research done while closed.
// ---------------------------------------------------------------------------

function tickLabs() {
  const done = progress.tick(Date.now());
  for (const r of done) toast(`Research complete: ${r.def.name} Lv ${r.level}`);
  if (done.length) {
    if (screen === 'battle') world.setMeta(progress.bonuses());
    else {
      world.reset(progress.bonuses());
      home.render();
    }
  }
}

// ---------------------------------------------------------------------------
// Main loop: fixed-step simulation, render once per display frame.
// ---------------------------------------------------------------------------

let last = performance.now();
let acc = 0;
let uiTimer = 0;
let labTimer = 0;
let fpsFrames = 0;
let fpsTime = 0;
let simMs = 0;
let drawMs = 0;

function frame(now: number) {
  const elapsed = Math.min(0.1, (now - last) / 1000);
  last = now;

  let simDt = 0;
  if (screen === 'battle' && !runOver) {
    acc += elapsed * speed;
    const STEP = stepFor(speed);
    const maxSteps = Math.max(4, speed * 3);
    let steps = 0;
    const t0 = performance.now();
    while (acc >= STEP && steps < maxSteps) {
      world.step(STEP);
      acc -= STEP;
      steps++;
    }
    if (steps === maxSteps) acc = 0; // fell behind: drop time rather than spiral
    simMs = simMs * 0.9 + (performance.now() - t0) * 0.1;
    simDt = elapsed * speed;
    if (world.state === 'gameover') finishRun();
  } else if (screen === 'home') {
    simDt = elapsed;
  }

  const t1 = performance.now();
  scene.draw(renderer, world, screen === 'battle' ? Math.min(1, acc / stepFor(speed || 1)) : 1, simDt);
  drawMs = drawMs * 0.9 + (performance.now() - t1) * 0.1;
  $('hurt').style.opacity = String(scene.hurtLevel * 0.9);

  uiTimer += elapsed;
  if (uiTimer > 0.1) {
    uiTimer = 0;
    if (screen === 'battle' && !runOver) {
      battle.refresh();
      bankCoins();
      if (now - lastSave > 5000) {
        lastSave = now;
        progress.save();
      }
    }
  }

  labTimer += elapsed;
  if (labTimer >= 1) {
    labTimer = 0;
    tickLabs();
    if (screen === 'home') home.tick();
  }

  fpsFrames++;
  fpsTime += elapsed;
  if (fpsTime >= 0.5) {
    $('perf').textContent = `${Math.round(fpsFrames / fpsTime)} fps · ${fmt(world.enemies.pool.count)} enemies · sim ${simMs.toFixed(1)}ms · draw ${drawMs.toFixed(1)}ms`;
    fpsFrames = 0;
    fpsTime = 0;
  }

  requestAnimationFrame(frame);
}

showHome();
tickLabs();
requestAnimationFrame(frame);

// Exposed for debugging and automated tests.
(window as unknown as { game: unknown }).game = { world, progress, setSpeed, startRun, showHome };
