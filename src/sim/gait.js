// Shared by the simulation and the animation so that feet and ball agree.
// A player's `phase` runs 0..1 over one full cycle (two steps):
//   0.0  right foot is furthest forward, about to land
//   0.5  left foot is furthest forward, about to land

/** Metres covered in one full cycle at a given speed. The clips in player.glb were cut to exactly this
 *  curve (tools/player/clips.py has the same line), so changing it here makes feet slide. */
export const strideLength = (speed) => {
  const v = speed < 11 ? speed : 11;
  return 0.41 + 0.7326 * v - 0.03214 * v * v;
};

/** Speeds (m/s) at which each locomotion clip plays at its natural look. */
export const GAITS = { walk: 1.6, jog: 4.6, run: 6.5, sprint: 9 };
