# Tower Infinite

An idle tower defense game made of simple shapes. One tower in the middle,
endless waves of enemies, and upgrades bought with cash you earn by playing.
No ads, no purchases, no premium currency.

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
| +5K test | Spawns 5,000 extra enemies to test performance (the tower can't die after this, so restart for a normal run) |

The numbers next to the speed buttons show frames per second, how many enemies
are alive, and how long the game logic takes each frame.

## Project layout

| Path | What's in it |
| --- | --- |
| `src/sim/balance.ts` | Every tunable number: enemy stats, wave scaling, upgrade costs |
| `src/sim/world.ts` | The game rules. No graphics, so it also runs headless |
| `src/render/renderer.ts` | GPU renderer: draws every shape in one WebGL2 call |
| `src/main.ts` | Game loop, camera, and the upgrade panel |
| `scripts/sim.ts` | A bot that plays without graphics (`npm run sim`), the start of the balance tool |

## Roadmap

1. ✅ Playable core
2. Coins, permanent upgrades, and Labs (bought with coins only)
3. Balance simulator and tuning
4. Stress test at huge enemy counts, then package as a Mac app (Tauri)
