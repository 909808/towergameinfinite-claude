// A simple player bot used by the balance simulator and the tests.

import { LABS, UPGRADES, WORKSHOP } from '../src/sim/balance.ts';
import { World } from '../src/sim/world.ts';
import type { Progress } from '../src/meta/progress.ts';
import type { RunSummary } from '../src/sim/world.ts';

/** Play one run to the end with no graphics. Buys the cheapest upgrade it can. */
export function playRun(progress: Progress, seed: number, maxMinutes = 120, now = 0): RunSummary & { endNow: number } {
  const w = new World({ seed, meta: progress.bonuses(), enemyCap: 20_000, projectileCap: 4_000 });
  const dt = 1 / 60;
  let t = now;
  let banked = 0;
  let steps = 0;
  while (w.state === 'playing' && w.time < maxMinutes * 60) {
    w.step(dt);
    t += dt * 1000;
    // Labs keep running during the run and apply right away, like in the game.
    if (++steps % 60 === 0) {
      if (progress.tick(t).length) w.setMeta(progress.bonuses());
    }
    for (;;) {
      let best = null as (typeof UPGRADES)[number] | null;
      for (const u of UPGRADES) {
        if (w.canBuy(u.id) && (!best || w.costOf(u.id) < w.costOf(best.id))) best = u;
      }
      if (!best || !w.buy(best.id)) break;
    }
    const total = Math.floor(w.coins);
    if (total > banked) {
      progress.addCoins(total - banked);
      banked = total;
    }
  }
  if (w.state === 'playing') w.endRun();
  const s = w.summary();
  progress.recordRun(s);
  return { ...s, endNow: t };
}

/** How much the bot values each Workshop upgrade (a rough stand-in for a sensible player). */
const WORKSHOP_WEIGHT: Record<string, number> = {
  w_damage: 3,
  w_health: 3,
  w_attackSpeed: 2,
  w_regen: 1.5,
  w_defense: 1.5,
};

/** Spend coins between runs: start research first, then the best-value Workshop upgrades. */
export function spendCoins(progress: Progress, now: number) {
  for (;;) {
    const open = LABS.filter((l) => progress.canStartResearch(l)).sort((a, b) => progress.labCost(a) - progress.labCost(b));
    if (!open.length || !progress.startResearch(open[0], now)) break;
  }
  const slot = progress.nextSlotCost();
  if (slot !== null && progress.coins >= slot * 2) progress.buySlot();
  const value = (id: string) => WORKSHOP_WEIGHT[id] ?? 1;
  for (;;) {
    const options = WORKSHOP.filter((w) => progress.canBuyWorkshop(w)).sort(
      (a, b) => progress.workshopCost(a) / value(a.id) - progress.workshopCost(b) / value(b.id),
    );
    if (!options.length || !progress.buyWorkshop(options[0])) break;
  }
}
