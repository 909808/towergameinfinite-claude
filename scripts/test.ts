// Logic tests for the parts that don't need a browser. Run with `npm test`.

import { LABS, WORKSHOP, labMinutes } from '../src/sim/balance.ts';
import { Progress } from '../src/meta/progress.ts';
import { newSave, sanitize } from '../src/meta/save.ts';
import { World } from '../src/sim/world.ts';
import { playRun, spendCoins } from './bot.ts';


let failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) console.log(`  ok   ${name}`);
  else {
    failed++;
    console.log(`  FAIL ${name} ${detail}`);
  }
}

console.log('save');
{
  const s = sanitize({ coins: 'lots', workshop: { w_damage: 3.7, bad: -2 }, labSlots: 99, research: [{ id: 'l_damage', start: 1, end: 2 }, 5] });
  check('bad coin value falls back to 0', s.coins === 0);
  check('levels are whole numbers', s.workshop.w_damage === 3);
  check('negative levels clamp to 0', s.workshop.bad === 0);
  check('slots clamp to 4', s.labSlots === 4);
  check('junk research entries are dropped', s.research.length === 1);
  check('garbage input gives a fresh save', sanitize('nope').coins === 0 && sanitize(null).labSlots === 1);
  const round = sanitize(JSON.parse(JSON.stringify({ ...newSave(), coins: 42 })));
  check('round trip keeps coins', round.coins === 42);
}

console.log('workshop');
{
  const p = new Progress(newSave());
  const dmg = WORKSHOP.find((w) => w.id === 'w_damage')!;
  check('cannot buy with no coins', !p.buyWorkshop(dmg));
  p.addCoins(1000);
  const before = p.bonuses().damageMult;
  const cost1 = p.workshopCost(dmg);
  check('buy works with coins', p.buyWorkshop(dmg));
  check('coins are spent', p.coins === 1000 - cost1);
  check('damage bonus goes up', p.bonuses().damageMult > before);
  check('next level costs more', p.workshopCost(dmg) > cost1);
  check('lifetime coins counted', p.data.stats.totalCoins === 1000);
}

console.log('labs');
{
  const p = new Progress(newSave());
  p.addCoins(10_000);
  const lab = LABS.find((l) => l.id === 'l_damage')!;
  const other = LABS.find((l) => l.id === 'l_health')!;
  const dur = p.labDurationMs(lab);
  check('duration matches table', Math.abs(dur - labMinutes(lab, 0) * 60_000) < 1);
  check('start research', p.startResearch(lab, 0));
  check('same research cannot run twice', !p.canStartResearch(lab));
  check('one slot means no second research', !p.startResearch(other, 0));
  check('not finished early', p.tick(dur - 1).length === 0 && p.labLevel(lab.id) === 0);
  const done = p.tick(dur);
  check('finishes on time', done.length === 1 && p.labLevel(lab.id) === 1);
  check('slot is free again', p.freeSlots() === 1);
  check('bonus applies', p.bonuses().damageMult > 1);
  const slotCost = p.nextSlotCost()!;
  check('buy second slot', p.buySlot() && p.data.labSlots === 2 && p.nextSlotCost()! > slotCost);
  check('two research at once', p.startResearch(lab, 0) && p.startResearch(other, 0));
}

console.log('world');
{
  const a = new World({ seed: 7 });
  const b = new World({ seed: 7 });
  for (let i = 0; i < 60 * 90; i++) {
    a.step(1 / 60);
    b.step(1 / 60);
  }
  check('same seed plays the same', a.kills === b.kills && a.wave === b.wave && a.health === b.health);
  check('waves advance', a.wave >= 3, `wave ${a.wave}`);
  check('coins are earned', a.coins > 0);

  const w = new World({ seed: 1 });
  w.cash = 1000;
  const hp = w.stats.maxHealth;
  check('buy many', w.buyMany('health', 3) === 3 && w.levels.health === 3);
  check('buying health heals', w.health > hp);
  w.endRun();
  check('end run is a retreat', w.state === 'gameover' && w.summary().reason === 'retreat');
  check('no buying after the run', !w.buy('damage'));

  const p = new Progress(newSave());
  p.addCoins(1e6);
  for (let i = 0; i < 10; i++) p.buyWorkshop(WORKSHOP.find((x) => x.id === 'w_startCash')!);
  const rich = new World({ seed: 1, meta: p.bonuses() });
  check('starting cash applies', rich.cash > 0);
}

console.log('balance smoke test');
{
  const p = new Progress(newSave());
  let now = 0;
  const waves: number[] = [];
  for (let i = 1; i <= 6; i++) {
    const r = playRun(p, { seed: i, now, speed: 4, maxMinutes: 60, dt: 1 / 30 });
    waves.push(r.wave);
    now = r.endNow + 600_000;
    spendCoins(p, now);
  }
  check('first run ends between waves 6 and 20', waves[0] >= 6 && waves[0] <= 20, `wave ${waves[0]}`);
  check('six runs of upgrades push further', Math.max(...waves.slice(3)) > waves[0], waves.join(','));
}

if (failed) {
  console.log(`\n${failed} failed`);
  process.exitCode = 1;
} else console.log('\nall passed');
