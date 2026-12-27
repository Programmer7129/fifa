// Every number that shapes the feel lives here. The in-game Tuning screen edits this object live.
export const TUNE_SPEC = {
  camera: ['Camera distance', 1, 0.7, 1.6, 0.05],
  speed: ['Game speed', 1, 0.7, 1.3, 0.05],
  run: ['Running speed', 1, 0.8, 1.3, 0.05],
  sprint: ['Sprint speed', 1, 0.8, 1.3, 0.05],
  agility: ['Turning sharpness', 1, 0.6, 1.8, 0.1],
  touch: ['Dribble touch length', 1, 0.4, 2, 0.1],
  passSpeed: ['Pass speed', 1, 0.7, 1.5, 0.05],
  passAssist: ['Pass assist', 1, 0, 1, 0.1],
  // people playing FIFA 23 hold X for 0.10-0.17 s, Square 0.13-0.20 and Triangle 0.10-0.23 (10th to 90th percentile), so that
  // has to cover the useful part of the bar: a typical 0.13 s press of X arrives at the speed of a typical real pass
  passFill: ['Pass bar fill (seconds)', 0.4, 0.25, 1.2, 0.05],
  tapShort: ['Light-tap short passes', 1, 0, 2.5, 0.25],
  shotPower: ['Shot power', 1, 0.7, 1.4, 0.05],
  shotFill: ['Shot bar fill (seconds)', 0.6, 0.3, 1.4, 0.05],
  shotAssist: ['Shot aim assist', 0.6, 0, 1, 0.1],
  curl: ['Curl', 1, 0, 2, 0.1],
  grass: ['Grass drag on the ball', 1, 0.5, 1.8, 0.1],
  defAssist: ['Defending assist', 0.7, 0, 1, 0.1],
  pressure: ['Opponent pressing', 1, 0.3, 1.8, 0.1],
};
export const TUNE = Object.fromEntries(Object.entries(TUNE_SPEC).map(([k, s]) => [k, s[1]]));
export const resetTune = () => { for (const k in TUNE_SPEC) TUNE[k] = TUNE_SPEC[k][1]; };
/** Accepts only known numeric keys, clamped to their range. */
export function applyTune(o) {
  for (const k in TUNE_SPEC) if (Number.isFinite(o?.[k])) TUNE[k] = Math.min(TUNE_SPEC[k][3], Math.max(TUNE_SPEC[k][2], o[k]));
}
