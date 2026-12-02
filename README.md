# Tower Infinite

An idle tower defense game made of simple shapes. One tower in the middle,
endless waves of enemies, cash upgrades during a run, and permanent upgrades
bought with coins between runs. No ads, no purchases, no premium currency:
every coin is earned by playing.

## How it plays

- **Runs.** Enemies come in waves from every side. Kills give cash, which you
  spend on upgrades that last until the run ends. Every 10th wave brings a boss.
- **Coins.** Every wave and kill also earns coins. They go straight into your
  wallet, so nothing is lost if you close the game mid-run.
- **Workshop.** Spend coins on permanent upgrades that start every run stronger.
- **Labs.** Spend coins to start research that finishes after real time passes,
  even while the game is closed. Unlock more research slots with coins.

Progress is saved in your browser on this Mac.

## Play it on your Mac

One-time setup:

1. Install **Node.js** (the "LTS" version) from https://nodejs.org.
2. Download this project: on GitHub, switch to the branch you want, then
   **Code → Download ZIP**, and unzip it.

Then, every time you want to play:

- Double-click **`start.command`**. The game opens in your browser.
  - If macOS says it can't verify the file, right-click it, choose **Open**,
    then **Open** again. You only need to do this once.
- To stop it, close the Terminal window that opened.

If double-clicking doesn't work, open **Terminal**, type `cd ` (with a space),
drag the project folder into the window, press Enter, then run:

```
npm install
npm run dev -- --open
```

## Controls

| Key / button | What it does |
| --- | --- |
| Space or ❚❚ | Pause and resume |
| 1, 2, 3, 4 | Game speed 1x, 2x, 4x, 8x |
| End run | Ends the run early (click twice). You keep everything earned |
| +5K test | Spawns 5,000 extra enemies to test performance (the tower can't die after this, so restart for a normal run) |

The numbers next to the speed buttons show frames per second, how many enemies
are alive, and how long the game logic takes each frame.

## Project layout

| Path | What's in it |
| --- | --- |
| `src/sim/balance.ts` | Every tunable number: enemy stats, wave scaling, upgrade and research costs |
| `src/sim/world.ts` | The game rules. No graphics, so it also runs headless |
| `src/meta/` | Coins, Workshop, Labs, and saving |
| `src/render/renderer.ts` | GPU renderer: draws every shape in two WebGL2 calls |
| `src/render/scene.ts` | What gets drawn: enemies, shots, tower, hit flashes, death bursts |
| `src/ui/` | Home and battle screens |
| `src/main.ts` | Game loop and screen switching |
| `scripts/sim.ts` | Balance simulator: a bot plays many runs in a row (`npm run sim`) |
| `scripts/test.ts` | Logic tests (`npm test`) |

## Roadmap

1. ✅ Playable core
2. ✅ Coins, permanent upgrades, and Labs (bought with coins only)
3. Balance simulator and tuning
4. Stress test at huge enemy counts, then package as a Mac app (Tauri)
