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
| ✕ | J | Pass to the team-mate you point at. Hold longer: firmer | Contain: stay in front of him, no tackle |
| □ | H | Lofted pass or cross. Hold longer: further | Slide tackle |
| △ | U | Through ball into space. Hold longer: deeper. L1 + △ goes over the top | Bring keeper out |
| ○ | K | Shoot: the longer you hold, the harder and higher | Standing tackle. Keep holding: harder, but riskier. High ball: clear it |
| R2 | Shift | Sprint | Sprint |
| R1 | L | Close control. R1 + ○ is a finesse shot | Second man presses |
| L2 | O | Shield | Jockey |
| L1 | Space | Send a runner. L1 + ○ chips | Switch player |
| Right stick | I (uses the move keys) | Flick forward: knock it past. Sideways: cut. Back: drag back | Switch by direction |
| Create / Options | C / Esc | Camera / pause | Camera / pause |

**Passing.** The bars are fitted to how long people actually hold the buttons in FIFA 23 (about 0.1 to 0.2 s), so small differences count; Tuning > Pass bar fill slows them down. The stick picks the man (white ring) and the hold decides how it is played. ✕: a dab rolls to him and he comes to meet it, a normal press arrives at a comfortable pace, a full bar is fizzed at him, which is quicker but harder to control. □: a short hold is floated and drops in front of him, a long one is driven beyond him; with two men in the same direction it goes for the one that suits the power. The blue ring shows where it will land. While a pass is on its way the receiver is locked on to the ball and you get him back the moment it is under control. Press ✕, □ or ○ before it arrives to play it first time.

**Through balls.** △ plays into space, not to a man. The runner starts to go as soon as you press, holds the offside line until the ball is struck, then sprints on to it. The ball is weighted to reach him at about his own running pace; hold longer to send him deeper. The pass looks for a lane that misses the markers near where you are pointing, and is dinked over the last man if the runner would win the race but the ground route is blocked.

**Dribbling.** The ball is a separate object that only moves when a foot touches it. Sprinting pushes it further ahead, so it is quicker but easier to nick; R1 keeps it close.

**Defending.** ○ steps in and stabs at the ball, □ slides. What happens depends on what you hit: ball first wins it, man first is a foul, nothing leaves you off balance. Best moment: just after he pushes the ball ahead of him. From behind is a gamble. Your man never tackles unless you press.

**Ball in the air.** While a loose ball is off the ground nobody can tackle it, so the buttons kick instead: ○ clears it (first time, away from your goal), □ lofts it on.

**Switching.** L1 gives you the man best placed to do something. Press again to move on to the next one who could; if nobody else could get there, you stay where you are. When a loose ball is heading for somebody else, the game moves you to him.

**Shooting.** Around half to three quarters of the bar is the sweet spot. Into the red, it starts to sail over.

## Training ground

**Training ground** on the main menu is free play with no clock or offside. D-pad down (or R) puts you back at the start. Pause to choose how many defenders there are and where you start, or open **Tuning** to change speeds, passing, shooting and dribbling live. **Copy settings** puts your values on the clipboard; to make them the defaults, edit `src/sim/tune.js`.

## Code

- `src/sim/` is the match itself: ball physics, rules, AI and user control. It has no graphics code, so it runs headless in Node.
- `src/sim/tune.js` holds every number that shapes the feel, and `src/sim/gait.js` ties stride length to running speed so feet do not slide.
- `src/render/` draws it with three.js. The stadium is generated in code; the player model and its animations are in `src/assets/player.glb`.
- `tools/` builds that model and has a viewer for it. See `src/assets/CREDITS.md` for where the motion comes from.
- `src/input.js`, `src/audio.js`, `src/ui.js`, `src/main.js` handle the controller, synthesised sound, menus and the game loop.

`npm test` runs the checks. `node test/balance.mjs` prints AI v AI averages and `node test/bot.mjs easy|normal|hard|elite` plays a simple bot through the human controls; use both when tuning. `node test/feel-report.mjs` measures dribbling, passing and turnovers in the game and prints them next to the same measurements from real matches (`tools/feel/real.json`: tracking data by Bassek, Rein, Weber and Memmert, [CC BY 4.0](https://doi.org/10.6084/m9.figshare.28196177)). The button timings come from two PS5 players' FIFA 23 sessions in [NitroGen](https://huggingface.co/datasets/nvidia/NitroGen) (CC BY-NC 4.0); only the summary figures are used here, not the data. `node test/shots.mjs` prints how often shots go in by distance and hold. `npm run build` refreshes `play/index.html`.

Uses [three.js](https://threejs.org) (MIT) and the [Archivo](https://github.com/Omnibus-Type/Archivo) typeface (SIL OFL 1.1).
