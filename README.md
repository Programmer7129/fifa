# Terrace XI

An original 11-a-side football game: you against the computer, played with a PS5 controller. It runs entirely on your own machine and needs no internet connection. Clubs, players, stadium, sounds and look are all made up for this game; it is not affiliated with any other football title.

## Play

**Quickest:** download `play/index.html` and open it in Chrome. It is the whole game in one file.

**From source** (Node 20.19 or newer):

```bash
npm install
npm run dev
```

**Controller:** plug the DualSense in over USB, or pair it over Bluetooth (hold Create and PS until the light flashes, then pick it in System Settings > Bluetooth). Press any button once the game is open, because browsers hide controllers until you do.

| PS5 | Keyboard | With the ball | Without it |
| --- | --- | --- | --- |
| Left stick | WASD / arrows | Move and aim | Move |
| ✕ | J | Pass (hold for longer) | Contain |
| ○ | K | Shoot (hold for power) | Standing tackle |
| □ | H | Lob or cross | Slide tackle |
| △ | U | Through ball | Bring keeper out |
| R2 | Shift | Sprint | Sprint |
| L2 | O | Shield | Jockey |
| L1 | Space | Send a runner (L1 + ○ chips) | Switch player |
| R1 | L | R1 + ○ is a finesse shot | Second man presses |
| Right stick | | | Switch by direction |
| Create / Options | C / Esc | Camera / pause | Camera / pause |

## Code

- `src/sim/` is the match itself: ball physics, rules, AI and user control. It has no graphics code, so it runs headless in Node.
- `src/render/` draws it with three.js. Players, stadium and animation are generated in code.
- `src/input.js`, `src/audio.js`, `src/ui.js`, `src/main.js` handle the controller, synthesised sound, menus and the game loop.

`npm test` runs the checks. `node test/balance.mjs` prints AI v AI averages and `node test/bot.mjs easy|normal|hard` plays a simple bot through the human controls; use both when tuning. `npm run build` refreshes `play/index.html`.

Uses [three.js](https://threejs.org) (MIT) and the [Archivo](https://github.com/Omnibus-Type/Archivo) typeface (SIL OFL 1.1).
