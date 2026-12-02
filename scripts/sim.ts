// Balance simulator: a bot plays many runs in a row with permanent
// progression and prints how fast it advances. Run with `npm run sim`.
// Optional: `npm run sim -- 40` to simulate 40 runs.

import { Progress } from '../src/meta/progress.ts';
import { newSave } from '../src/meta/save.ts';
import { playRun, spendCoins } from './bot.ts';

declare const process: { argv: string[] };

const runs = Number(process.argv[2] ?? 25);
const progress = new Progress(newSave());
let now = 0; // simulated clock in ms
let played = 0;

console.log('run  wave  minutes  coins  wallet  total-hours');
for (let i = 1; i <= runs; i++) {
  const r = playRun(progress, i, 60, now);
  now = r.endNow;
  played += r.time;
  spendCoins(progress, now);
  console.log(
    `${String(i).padStart(3)}  ${String(r.wave).padStart(4)}  ${(r.time / 60).toFixed(1).padStart(7)}  ${String(r.coins).padStart(5)}  ${String(Math.floor(progress.coins)).padStart(6)}  ${(played / 3600).toFixed(2).padStart(11)}`,
  );
}
console.log('\nworkshop', JSON.stringify(progress.data.workshop));
console.log('labs', JSON.stringify(progress.data.labs));
