// A simple player bot used by the balance simulator and the tests.

import { LABS, UPGRADES, WORKSHOP, type UpgradeId } from '../src/sim/balance.ts';
import { World, type RunSummary } from '../src/sim/world.ts';
import type { Progress } from '../src/meta/progress.ts';

export interface RunOptions {
  seed: number;
  /** Real-world clock at the start of the run, in ms. Labs finish against it. */
  now: number;
  /** Game speed the player uses. Real time passes this many times slower than game time. */
  speed: number;
  /** Stop a run after this many game minutes. */
  maxMinutes: number;
  /** Simulation step in seconds. 1/60 matches the game; 1/30 is twice as fast and close enough. */
  dt: number;
}

/** How much the bot values each in-run upgrade: it buys whichever has the lowest cost / weight. */
const RUN_WEIGHT: Record<UpgradeId, number> = {
  damage: 3,
  attackSpeed: 2,
  health: 2.5,
  regen: 1.5,
  defense: 1.5,
  critChance: 1,
  cashBonus: 1.2,
  range: 0.5,
  coinBonus: 0.6,
};

/** Play one run to the end with no graphics, buying upgrades as it goes. */
export function playRun(progress: Progress, opts: RunOptions): RunSummary & { endNow: number; capped: boolean } {
  const w = new World({ seed: opts.seed, meta: progress.bonuses(), enemyCap: 30_000, projectileCap: 6_000 });
  const realMsPerStep = (opts.dt * 1000) / opts.speed;
  const labCheckEvery = Math.max(1, Math.round(1 / opts.dt));
  let now = opts.now;
  let banked = 0;
  let steps = 0;
  while (w.state === 'playing' && w.time < opts.maxMinutes * 60) {
    w.step(opts.dt);
    now += realMsPerStep;
    // Labs keep running during the run and apply right away, like in the game.
    if (++steps % labCheckEvery === 0 && progress.tick(now).length) w.setMeta(progress.bonuses());
    for (;;) {
      let best = null as (typeof UPGRADES)[number] | null;
      let bestScore = Infinity;
      for (const u of UPGRADES) {
        if (!w.canBuy(u.id)) continue;
        const score = w.costOf(u.id) / RUN_WEIGHT[u.id];
        if (score < bestScore) {
          bestScore = score;
          best = u;
        }
      }
      if (!best || !w.buy(best.id)) break;
    }
    const total = Math.floor(w.coins);
    if (total > banked) {
      progress.addCoins(total - banked);
      banked = total;
    }
  }
  const capped = w.state === 'playing';
  if (capped) w.endRun();
  const s = w.summary();
  progress.recordRun(s);
  return { ...s, endNow: now, capped };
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
  progress.tick(now);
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
