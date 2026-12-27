import { emptyInput } from './sim/user.js';

// "Standard" gamepad layout: 0 X, 1 Circle, 2 Square, 3 Triangle, 4 L1, 5 R1, 6 L2, 7 R2, 8 Create, 9 Options, 12-15 d-pad, 17 touchpad
const PAD = { pass: 0, shoot: 1, lob: 2, through: 3, l1: 4, r1: 5, jockey: 6, sprint: 7, camera: 8, pause: 9, up: 12, down: 13, left: 14, right: 15, reset: 17 };
const KEYS = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyJ: 'pass', KeyK: 'shoot', KeyH: 'lob', KeyU: 'through', Space: 'l1', KeyL: 'r1', KeyO: 'jockey', KeyI: 'skill', KeyR: 'reset', ShiftLeft: 'sprint', ShiftRight: 'sprint', KeyC: 'camera', Escape: 'pause', KeyP: 'pause', Enter: 'ok',
};
const NAMES = [...new Set([...Object.keys(PAD), 'ok', 'rs', 'skill'])];
const DEAD = 0.16;

export class Input {
  constructor() {
    this.keys = new Set(); this.taps = new Set(); this.now = {}; this.edges = { pressed: {}, released: {} }; this.ui = {}; this.pad = null; this.stick = { x: 0, z: 0, rx: 0, rz: 0 }; this.navT = 0;
    addEventListener('keydown', (e) => { const k = KEYS[e.code]; if (!k || e.metaKey || e.ctrlKey) return; if (/^(Arrow|Space)/.test(e.code)) e.preventDefault(); if (!e.repeat) { this.keys.add(k); this.taps.add(k); } });
    addEventListener('keyup', (e) => { const k = KEYS[e.code]; if (k) this.keys.delete(k); });
    addEventListener('blur', () => this.keys.clear());
  }

  /** Once per frame. Edges pile up until a simulation tick consumes them. */
  poll(dt) {
    let pad = null;
    for (const g of navigator.getGamepads?.() || []) if (g?.connected && (!pad || g.mapping === 'standard' && pad.mapping !== 'standard')) pad = g;
    this.lost = !!this.pad && !pad; this.pad = pad;
    const on = {}; for (const k of this.keys) on[k] = true; for (const k of this.taps) on[k] = true; this.taps.clear();
    let x = (on.right ? 1 : 0) - (on.left ? 1 : 0), z = (on.down ? 1 : 0) - (on.up ? 1 : 0), rx = 0, rz = 0;
    if (x && z) { x *= 0.7071; z *= 0.7071; }
    if (pad) {
      for (const k in PAD) { const b = pad.buttons[PAD[k]]; if (b && (b.pressed || b.value > 0.35)) on[k] = true; }
      const ax = (i) => pad.axes[i] || 0, dz = (u, v) => { const l = Math.hypot(u, v); if (l < DEAD) return [0, 0]; const s = Math.min(1, (l - DEAD) / (0.95 - DEAD)) / l; return [u * s, v * s]; };
      const [lx, lz] = dz(ax(0), ax(1)); [rx, rz] = dz(ax(2), ax(3));
      if (lx || lz) { x = lx; z = lz; } else if (!x && !z) { x = (on.right ? 1 : 0) - (on.left ? 1 : 0); z = (on.down ? 1 : 0) - (on.up ? 1 : 0); }
    }
    if (Math.hypot(rx, rz) > 0.6) on.rs = true;
    this.ui = {};
    for (const k of NAMES) {
      if (on[k] && !this.now[k]) { this.edges.pressed[k] = true; this.ui[k] = true; }
      if (!on[k] && this.now[k]) this.edges.released[k] = true;
    }
    // menus: stick works as a d-pad with repeat
    const dir = Math.abs(z) > 0.55 ? (z > 0 ? 'down' : 'up') : Math.abs(x) > 0.55 ? (x > 0 ? 'right' : 'left') : null;
    this.nav = null;
    if (dir !== this.navDir) { this.navDir = dir; this.navT = 0.38; this.nav = dir; } else if (dir && (this.navT -= dt) < 0) { this.navT = 0.13; this.nav = dir; }
    this.now = on; this.stick = { x, z, rx, rz };
  }

  consume() {
    const i = emptyInput(), n = this.now;
    Object.assign(i, this.stick, { sprint: !!n.sprint, jockey: !!n.jockey, l1: !!n.l1, r1: !!n.r1, held: { ...n }, pressed: this.edges.pressed, released: this.edges.released });
    this.flush(); return i;
  }
  flush() { this.edges = { pressed: {}, released: {} }; }

  rumble(strong, weak, ms) { this.pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch?.(() => {}); }
}
