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

## Get the Mac app

Every push builds a real Mac app on GitHub (see `.github/workflows/mac-app.yml`).

1. On GitHub, open the **Actions** tab, click the latest green **Mac app** run,
   and download **Tower-Infinite-mac** at the bottom of the page (you need to
   be signed in to GitHub).
2. Unzip it, open the `.dmg`, and drag **Tower Infinite** into Applications.
3. The first time, macOS blocks it because it isn't signed with a paid Apple
   Developer certificate. Try to open it once, then go to
   **System Settings → Privacy & Security**, scroll down, and click
   **Open Anyway**. You only do this once per download.
   (Or run this in Terminal: `xattr -dr com.apple.quarantine "/Applications/Tower Infinite.app"`)

The app keeps its own save, separate from the browser version.

To build the app yourself instead: install Rust from https://rustup.rs and the
Xcode Command Line Tools (`xcode-select --install`), then run
`npm install && npm run app:build`. `npm run app` opens it in development mode.

## Controls

| Key / button | What it does |
| --- | --- |
| Space or ❚❚ | Pause and resume |
| 1, 2, 3, 4 | Game speed 1x, 2x, 4x, 8x |
| End run | Ends the run early (click twice). You keep everything earned |
| +10K test | Spawns 10,000 extra enemies to test performance (the tower can't die after this, so restart for a normal run) |

The numbers next to the speed buttons show frames per second, how many enemies
are alive, and how long the game logic (sim) and drawing (draw) take each frame.

## Performance

Built for very large crowds:

- Every shape is drawn by the GPU in two draw calls, whatever the count.
- Enemies are stored in flat typed arrays and walk straight at the tower, so
  moving one is a single subtraction.
- At 4x speed and above the game takes half as many, twice-as-long steps
  (the balance simulator confirms the results match).
- Enemies piled at the tower past 3,000 are not drawn, since they are hidden
  under the rest anyway.

`npm run bench` measures the game logic alone. On a slow cloud test machine,
100,000 enemies cost about 0.7 ms per step, and game logic plus drawing stayed
around 7 ms per frame at 8x speed, under the 16 ms a 60 fps frame allows.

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
| `scripts/balance.ts` | Balance simulator: bots play many runs in a row with Workshop and Labs (`npm run balance`) |
| `scripts/bot.ts` | The bot player the simulator and tests use |
| `scripts/test.ts` | Logic tests plus a quick balance check (`npm test`) |
| `scripts/bench.ts` | Game logic speed at 1K to 200K enemies (`npm run bench`) |
| `src-tauri/` | The Mac app wrapper (Tauri) and its icons |
| `docs/balance-report.md` | Latest simulator results: milestones, checks, every run |

## Changing the balance

All numbers live in `src/sim/balance.ts`. After changing any of them, run
`npm run balance`. It simulates 6 bots playing 40 runs each (in parallel, about
10 seconds), rewrites `docs/balance-report.md`, and checks for problems such as
a runaway economy, long stalls with no progress, or a first run that is too
hard or too easy. `npm run sim` is a quicker single-bot version.

## Roadmap

1. ✅ Playable core
2. ✅ Coins, permanent upgrades, and Labs (bought with coins only)
3. ✅ Balance simulator and tuning
4. ✅ Stress test at huge enemy counts, then package as a Mac app (Tauri)
