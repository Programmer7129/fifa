// Metres and seconds. x runs goal to goal, z runs touchline to touchline, y is up.
export const HALF_L = 52.5;
export const HALF_W = 34;
export const GOAL = { halfW: 3.66, h: 2.44, depth: 2.2 };
export const BOX = { depth: 16.5, halfW: 20.16 };
export const SIX = { depth: 5.5, halfW: 9.16 };
export const SPOT = 11;
export const BALL_R = 0.11;
export const DT = 1 / 60;

export const DIFFICULTY = {
  easy: { label: 'Sunday League', think: 0.85, err: 2.2, tackle: 0.4, pace: 0.9, gk: 0.72 },
  normal: { label: 'Professional', think: 0.4, err: 1.15, tackle: 1.0, pace: 0.98, gk: 1.0 },
  hard: { label: 'Continental', think: 0.24, err: 0.8, tackle: 1.45, pace: 1.02, gk: 1.1 },
};

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const hyp = Math.hypot;
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function makeRng(seed) {
  let s = seed >>> 0;
  const r = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.28318 * r());
  return r;
}
