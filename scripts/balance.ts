// Balance simulator. Bots play many runs in a row with permanent progression
// (Workshop and Labs), in parallel, and the results are written to
// docs/balance-report.md. Run after changing anything in src/sim/balance.ts.
//
//   npm run balance                      full report (several players)
//   npm run sim                          one quick player, printed only
//   node scripts/balance.ts --help       all options

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Progress } from '../src/meta/progress.ts';
import { newSave } from '../src/meta/save.ts';
import { playRun, spendCoins } from './bot.ts';

interface Options {
  players: number;
  runs: number;
  speed: number;
  idle: number;
  maxMinutes: number;
  dt: number;
  write: boolean;
  strict: boolean;
}

interface RunRow {
  wave: number;
  coins: number;
  gameMinutes: number;
  realHours: number; // real time since the player started, at the end of this run
  capped: boolean;
}

function simulatePlayer(index: number, o: Options): RunRow[] {
  const progress = new Progress(newSave());
  let now = 0;
  const rows: RunRow[] = [];
  for (let i = 1; i <= o.runs; i++) {
    const r = playRun(progress, { seed: index * 10_007 + i, now, speed: o.speed, maxMinutes: o.maxMinutes, dt: o.dt });
    rows.push({ wave: r.wave, coins: r.coins, gameMinutes: r.time / 60, realHours: r.endNow / 3.6e6, capped: r.capped });
    now = r.endNow + o.idle * 60_000;
    spendCoins(progress, now);
  }
  return rows;
}

if (!isMainThread) {
  const { index, opts } = workerData as { index: number; opts: Options };
  parentPort!.postMessage(simulatePlayer(index, opts));
} else {
  await main();
}

async function main() {
  const { values } = parseArgs({
    options: {
      players: { type: 'string', default: '6' },
      runs: { type: 'string', default: '40' },
      speed: { type: 'string', default: '4' },
      idle: { type: 'string', default: '10' },
      'max-minutes': { type: 'string', default: '60' },
      fine: { type: 'boolean', default: false },
      'no-write': { type: 'boolean', default: false },
      strict: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(`Options:
  --players N       bots to simulate, each with its own random seed (default 6)
  --runs N          runs per bot (default 40)
  --speed N         game speed the bots play at; sets how fast real time passes (default 4)
  --idle N          real minutes between runs, when Labs keep working (default 10)
  --max-minutes N   end a run after this many game minutes (default 60)
  --fine            simulate at 60 steps per second instead of 30 (slower, exact)
  --no-write        print only; don't write docs/balance-report.md
  --strict          exit with an error if any check fails`);
    return;
  }
  const opts: Options = {
    players: Number(values.players),
    runs: Number(values.runs),
    speed: Number(values.speed),
    idle: Number(values.idle),
    maxMinutes: Number(values['max-minutes']),
    dt: values.fine ? 1 / 60 : 1 / 30,
    write: !values['no-write'],
    strict: values.strict,
  };

  const started = Date.now();
  const threads = Math.max(1, Math.min(opts.players, availableParallelism()));
  console.log(`Simulating ${opts.players} players x ${opts.runs} runs on ${threads} threads...`);
  const players: RunRow[][] = new Array(opts.players);
  let next = 0;
  await Promise.all(
    Array.from({ length: threads }, async () => {
      while (next < opts.players) {
        const index = next++;
        players[index] = await new Promise<RunRow[]>((resolve, reject) => {
          const w = new Worker(new URL(import.meta.url), { workerData: { index, opts } });
          w.once('message', resolve);
          w.once('error', reject);
        });
        process.stdout.write('.');
      }
    }),
  );
  console.log(` done in ${((Date.now() - started) / 1000).toFixed(0)}s\n`);

  const report = buildReport(players, opts);
  console.log(report.console);
  if (opts.write) {
    mkdirSync('docs', { recursive: true });
    writeFileSync('docs/balance-report.md', report.markdown);
    console.log('\nWrote docs/balance-report.md');
  }
  if (opts.strict && report.failed > 0) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function fmtHours(h: number): string {
  return h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`;
}

function buildReport(players: RunRow[][], o: Options) {
  const runs = o.runs;
  const perRun = Array.from({ length: runs }, (_, i) => {
    const rows = players.map((p) => p[i]);
    return {
      wave: median(rows.map((r) => r.wave)),
      waveMin: Math.min(...rows.map((r) => r.wave)),
      waveMax: Math.max(...rows.map((r) => r.wave)),
      coins: median(rows.map((r) => r.coins)),
      gameMinutes: median(rows.map((r) => r.gameMinutes)),
      realHours: median(rows.map((r) => r.realHours)),
      capped: rows.filter((r) => r.capped).length,
    };
  });

  // Milestones: when does the median player first reach each wave?
  const milestones = [10, 20, 30, 50, 75, 100, 150, 200].map((target) => {
    const hits = players.map((p) => {
      let best = 0;
      for (let i = 0; i < p.length; i++) {
        best = Math.max(best, p[i].wave);
        if (best >= target) return { run: i + 1, hours: p[i].realHours };
      }
      return null;
    });
    const reached = hits.filter((h): h is { run: number; hours: number } => h !== null);
    return {
      target,
      reached: reached.length,
      run: reached.length ? median(reached.map((h) => h.run)) : NaN,
      hours: reached.length ? median(reached.map((h) => h.hours)) : NaN,
    };
  });

  // Checks that catch broken economies.
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const first = perRun[0].wave;
  checks.push({ name: 'First run reaches wave 8 to 15', ok: first >= 8 && first <= 15, detail: `wave ${first}` });

  let worstJump = 0;
  let worstJumpRun = 0;
  for (let i = 3; i < runs; i++) {
    const jump = perRun[i].coins / Math.max(1, perRun[i - 1].coins);
    if (jump > worstJump) {
      worstJump = jump;
      worstJumpRun = i + 1;
    }
  }
  checks.push({ name: 'No runaway: coins never more than triple run to run (after run 3)', ok: worstJump <= 3, detail: `biggest jump x${worstJump.toFixed(2)} at run ${worstJumpRun}` });

  let longestStall = 0;
  for (const p of players) {
    let best = 0;
    let stall = 0;
    for (const r of p) {
      if (r.wave > best) {
        best = r.wave;
        stall = 0;
      } else stall++;
      longestStall = Math.max(longestStall, stall);
    }
  }
  checks.push({ name: 'No bot goes more than 6 runs without a new best wave', ok: longestStall <= 6, detail: `longest stall ${longestStall} runs` });

  const lastBlock = perRun.slice(-5).map((r) => r.wave);
  const prevBlock = perRun.slice(-10, -5).map((r) => r.wave);
  const stillGrowing = median(lastBlock) > median(prevBlock);
  checks.push({ name: 'Still improving at the end (last 5 runs beat the 5 before)', ok: stillGrowing, detail: `${median(prevBlock)} → ${median(lastBlock)}` });

  const cappedRuns = perRun.reduce((n, r) => n + r.capped, 0);
  checks.push({ name: `Runs end by themselves within ${o.maxMinutes} game minutes`, ok: cappedRuns === 0, detail: `${cappedRuns} runs hit the cap` });

  const failed = checks.filter((c) => !c.ok).length;

  // Markdown.
  const md: string[] = [];
  md.push('# Balance report', '');
  md.push('Generated by `npm run balance`. Bots play the game with no graphics. During a run they buy whichever upgrade has the best cost for its value (damage, health and attack speed count most). Between runs they start research first, then buy Workshop upgrades the same way.', '');
  md.push(`Settings: ${o.players} bots × ${o.runs} runs, playing at ${o.speed}x speed, ${o.idle} real minutes between runs, runs capped at ${o.maxMinutes} game minutes.`, '');
  md.push('"Real time" is time on the clock: game time divided by speed, plus the gaps between runs. Labs research runs on real time.', '');
  md.push('## Checks', '');
  for (const c of checks) md.push(`- ${c.ok ? '✅' : '❌'} ${c.name} (${c.detail})`);
  md.push('', '## Milestones (median bot)', '');
  md.push('| Best wave | Reached by | Run | Real time |', '| --- | --- | --- | --- |');
  for (const m of milestones) {
    md.push(`| ${m.target} | ${m.reached}/${o.players} bots | ${Number.isNaN(m.run) ? '–' : m.run} | ${Number.isNaN(m.hours) ? '–' : fmtHours(m.hours)} |`);
  }
  md.push('', '## Every run (median bot)', '');
  md.push('| Run | Wave | Range | Coins earned | Run length (game) | Real time so far |', '| --- | --- | --- | --- | --- | --- |');
  perRun.forEach((r, i) => {
    md.push(`| ${i + 1} | ${r.wave} | ${r.waveMin}–${r.waveMax} | ${Math.round(r.coins).toLocaleString('en-US')} | ${r.gameMinutes.toFixed(1)} min | ${fmtHours(r.realHours)} |`);
  });
  md.push('');

  // Console summary.
  const con: string[] = [];
  for (const c of checks) con.push(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name} (${c.detail})`);
  con.push('');
  for (const m of milestones) {
    if (m.reached) con.push(`wave ${String(m.target).padStart(3)}: run ${String(m.run).padStart(4)}, ${fmtHours(m.hours)} (${m.reached}/${o.players} bots)`);
    else con.push(`wave ${String(m.target).padStart(3)}: not reached`);
  }
  con.push('', 'run  wave  coins   real time');
  perRun.forEach((r, i) => {
    if (i < 10 || i % 5 === 4) con.push(`${String(i + 1).padStart(3)}  ${String(r.wave).padStart(4)}  ${String(Math.round(r.coins)).padStart(6)}  ${fmtHours(r.realHours)}`);
  });

  return { markdown: md.join('\n'), console: con.join('\n'), failed };
}
