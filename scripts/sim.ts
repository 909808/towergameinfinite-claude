// Headless run: a simple bot plays the game with no graphics and reports how
// far it got. Run with `npm run sim`. Step 3 grows this into the balance tool.
import { UPGRADES } from '../src/sim/balance.ts';
import { World } from '../src/sim/world.ts';

function play(seed: number) {
  const w = new World({ seed });
  const dt = 1 / 60;
  while (w.state === 'playing' && w.time < 3600) {
    w.step(dt);
    // Greedy bot: always buy the cheapest affordable upgrade.
    for (;;) {
      const options = UPGRADES.filter((u) => w.canBuy(u.id)).sort((a, b) => w.costOf(a.id) - w.costOf(b.id));
      if (!options.length || !w.buy(options[0].id)) break;
    }
  }
  return w.summary();
}

const results = Array.from({ length: 5 }, (_, i) => play(i + 1));
for (const r of results) {
  console.log(`wave ${r.wave}  kills ${r.kills}  coins ${r.coins}  time ${(r.time / 60).toFixed(1)} min`);
}
