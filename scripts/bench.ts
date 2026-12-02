// Performance benchmark for the simulation (no graphics).
// Run with `npm run bench`. Prints the cost of one simulation step at
// different enemy counts.

import { World } from '../src/sim/world.ts';

const counts = [1_000, 10_000, 50_000, 100_000, 200_000];
console.log('enemies   ms per step   steps per 60fps frame at 8x');
for (const n of counts) {
  const w = new World({ seed: 1, enemyCap: n + 10_000 });
  w.invincible = true;
  w.cash = 1e12;
  w.buyMany('attackSpeed', 60);
  w.buyMany('damage', 30);
  for (let i = 0; i < n; i++) w.spawn('basic', Math.random() * Math.PI * 2, 200 + Math.random() * 360);
  // Warm up, then measure.
  for (let i = 0; i < 60; i++) w.step(1 / 60);
  const t0 = performance.now();
  const steps = 240;
  for (let i = 0; i < steps; i++) {
    w.step(1 / 60);
    // Keep the count roughly constant.
    while (w.enemies.pool.count < n) w.spawn('basic', Math.random() * Math.PI * 2, 560);
  }
  const ms = (performance.now() - t0) / steps;
  console.log(`${String(n).padStart(7)}   ${ms.toFixed(3).padStart(11)}   ${(ms * 8).toFixed(2).padStart(10)} ms`);
}
