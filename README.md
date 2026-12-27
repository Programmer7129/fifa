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
| ✕ | J | Pass to the team-mate you point at | Contain |
| □ | H | Lofted pass or cross to the team-mate you point at | Slide tackle |
| △ | U | Through ball (hold for further in front) | Bring keeper out |
| ○ | K | Shoot: the longer you hold, the harder and higher | Standing tackle |
| R2 | Shift | Sprint | Sprint |
| R1 | L | Close control. R1 + ○ is a finesse shot | Second man presses |
| L2 | O | Shield | Jockey |
| L1 | Space | Send a runner. L1 + ○ chips | Switch player |
| Right stick | I (uses the move keys) | Flick forward: knock it past. Sideways: cut. Back: drag back | Switch by direction |
| Create / Options | C / Esc | Camera / pause | Camera / pause |

**Passing.** Point and press: the power is worked out so the ball reaches him. A white ring marks who it will go to. Only a very light tap to someone far away falls short, and he comes to fetch it. While a pass is on its way the receiver is locked on to the ball (his ring turns white) and you get him back the moment it is under control. Press ✕, □ or ○ before it arrives to play it first time.

**Shooting.** Around half to three quarters of the bar is the sweet spot. Into the red, it starts to sail over.

## Training ground

**Training ground** on the main menu is free play with no clock or offside. D-pad down (or R) puts you back at the start. Pause to choose how many defenders there are and where you start, or open **Tuning** to change speeds, passing, shooting and dribbling live. **Copy settings** puts your values on the clipboard; to make them the defaults, edit `src/sim/tune.js`.

## Code

- `src/sim/` is the match itself: ball physics, rules, AI and user control. It has no graphics code, so it runs headless in Node.
- `src/sim/tune.js` holds every number that shapes the feel, and `src/sim/gait.js` ties stride length to running speed so feet do not slide.
- `src/render/` draws it with three.js. The stadium is generated in code; the player model and its animations are in `src/assets/player.glb`.
- `tools/` builds that model and has a viewer for it. See `src/assets/CREDITS.md` for where the motion comes from.
- `src/input.js`, `src/audio.js`, `src/ui.js`, `src/main.js` handle the controller, synthesised sound, menus and the game loop.

`npm test` runs the checks. `node test/balance.mjs` prints AI v AI averages and `node test/bot.mjs easy|normal|hard|elite` plays a simple bot through the human controls; use both when tuning. `node test/shots.mjs` prints how often shots go in by distance and hold. `npm run build` refreshes `play/index.html`.

Uses [three.js](https://threejs.org) (MIT) and the [Archivo](https://github.com/Omnibus-Type/Archivo) typeface (SIL OFL 1.1).
