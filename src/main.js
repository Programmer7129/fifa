import '@fontsource-variable/archivo/standard.css';
import './style.css';
import { Match } from './sim/match.js';
import { TEAMS } from './sim/teams.js';
import { DT, clamp } from './sim/constants.js';
import { TUNE } from './sim/tune.js';
import { View } from './render/view.js';
import { loadRig } from './render/figure.js';
import { Input } from './input.js';
import { Sound } from './audio.js';
import { UI } from './ui.js';

const RESTART = { throwin: 'Throw-in', corner: 'Corner', goalkick: 'Goal kick', freekick: 'Free kick', penalty: 'Penalty', kickoff: 'Kick-off' };
const params = new URLSearchParams(location.search);

class App {
  constructor() {
    this.input = new Input(); this.sound = new Sound(); this.view = new View(document.querySelector('#gl'), { low: params.has('low') });
    this.ui = new UI(this); this.fade = document.querySelector('#fade'); this.hudEl = document.querySelector('#hud');
    this.acc = 0; this.time = 0; this.last = performance.now(); this.hype = 0; this.fadeV = 1;
    this.applyOptions(); this.toTitle();
    addEventListener('blur', () => this.pause()); document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(); });
    for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => this.sound.start());
    requestAnimationFrame((t) => this.frame(t));
  }
  applyOptions() { const o = this.ui.opts; this.view.mode = o.cam; this.sound.on = o.sound; if (this.match && this.mode !== 'title') this.match.offsideOn = o.offside; }
  load(match) { this.match = match; this.view.setMatch(match); this.ui.setMatch(match, this.view.kits); this.acc = 0; this.input.flush(); this.fadeV = 1; }
  toTitle() {
    this.mode = 'title'; this.hudEl.hidden = true; // a computer match plays behind the menu
    this.load(new Match({ humans: [], seed: Date.now() % 1e6, teams: [TEAMS[this.ui.opts.home], TEAMS[this.ui.opts.away]], halfSeconds: 600 })); this.ui.title();
  }
  startMatch() {
    const o = this.ui.opts; this.mode = 'play'; this.ui.hide(); this.hudEl.hidden = false;
    this.load(new Match({ humans: [0], difficulty: o.level, halfSeconds: o.half, offside: o.offside, seed: params.has('seed') ? +params.get('seed') : Date.now() % 1e9, teams: [TEAMS[o.home], TEAMS[o.away]] }));
    this.ui.banner(`${TEAMS[o.home].name} v ${TEAMS[o.away].name}`, 'You attack to the right', 3);
  }
  /** Free play with no clock: the quickest way to try out how something feels. */
  startPractice(opponents = this.match?.practice?.opponents ?? 4, x = 0) {
    const o = this.ui.opts; this.mode = 'play'; this.ui.hide(); this.hudEl.hidden = false;
    this.load(new Match({ humans: [0], difficulty: o.level, practice: { opponents }, seed: Date.now() % 1e9, teams: [TEAMS[o.home], TEAMS[o.away]] }));
    if (x) this.match.practiceStart(x);
    this.ui.banner('Training ground', 'No clock, no offside', 2.5);
  }
  pause(note) { if (this.mode !== 'play' || this.ui.screen) return; this.mode = 'pause'; this.ui.pause(note); }
  resume() { this.mode = 'play'; this.ui.hide(); this.input.flush(); }
  secondHalf() { this.match.startSecondHalf(); this.view.cut = true; this.resume(); this.ui.banner('Second half', 'You now attack to the left', 2.5); }

  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000)); this.last = now;
    this.tick(dt);
  }
  tick(dt) {
    this.time += dt; const { input, ui, view } = this;
    input.poll(dt);
    const menu = ui.rows.length > 0;
    ui.update();
    if (this.mode === 'play' && !menu) {
      if (input.lost) this.pause('The controller disconnected. Reconnect it, then resume.');
      else if (input.ui.pause) this.pause();
      if (input.ui.camera) { ui.opts.cam = (ui.opts.cam + 1) % 3; ui.save(); this.applyOptions(); }
      if (this.match.practice && (input.ui.reset || (input.pad && input.ui.down))) this.match.practiceStart(this.match.practiceX);
    }
    const m = this.match, live = this.mode === 'play' || this.mode === 'title';
    if (live) {
      this.acc += dt * TUNE.speed;
      while (this.acc >= DT) { m.step(this.mode === 'play' ? [input.consume()] : []); this.acc -= DT; for (const e of m.drain()) this.on(e); }
      if (this.mode === 'title' && (m.phase === 'half' || m.phase === 'full')) { if (m.phase === 'half') m.startSecondHalf(); else this.toTitle(); }
    } else input.flush();

    const near = clamp((Math.abs(m.ball.x) - 22) / 30, 0, 1);
    this.hype = Math.max(0, this.hype - dt * 0.22); view.hype = clamp(this.hype, 0, 1);
    this.sound.update(this.mode === 'title' ? 0.12 : this.mode === 'pause' ? 0.05 : clamp(0.15 + near * 0.3 + this.hype * 0.8, 0, 1), dt);
    this.fadeV = Math.max(0, this.fadeV - dt * 3.2); this.fade.style.opacity = this.fadeV;
    const s = input.stick, aim = Math.hypot(s.x, s.z) > 0.2 ? s : null;
    view.render(m, live ? this.acc / DT : 1, live ? dt : 0, this.time, { attract: this.mode === 'title', aim });
    if (!this.hudEl.hidden) ui.hud(m, view, dt);
  }

  on(e) {
    const { sound, ui, view, input, match: m } = this, play = this.mode === 'play';
    if (e.type === 'cut') { view.cut = true; this.fadeV = Math.max(this.fadeV, m.practice ? 0.35 : 0.9); return; }
    if (!play) return;
    const mine = (p) => p && p === m.users[0]?.player;
    switch (e.type) {
      case 'kick': sound.kick(e.power); break;
      case 'shot': sound.kick(1); this.hype = Math.max(this.hype, 0.45); if (e.p.team === 0) input.rumble(0.5, 0.3, 110); break;
      case 'touch': sound.tap(e.power); break;
      case 'bounce': sound.tap(clamp(e.power / 12, 0.1, 0.8), true); break;
      case 'net': view.netHit(e); sound.swish(clamp(e.power / 40, 0.15, 0.6)); break;
      case 'skill': sound.swish(0.1, 1500, 0.16); break;
      case 'beaten': if (e.p.team === 1) { this.hype = Math.max(this.hype, 0.4); input.rumble(0.15, 0.4, 90); } break;
      case 'post': sound.post(); this.hype = 0.8; view.shake = 0.15; input.rumble(0.8, 0.5, 160); break;
      case 'save': this.hype = Math.max(this.hype, 0.6); break;
      case 'miss': this.hype = Math.max(this.hype, 0.6); break;
      case 'slide': if (mine(e.p)) input.rumble(0.35, 0.6, 180); break;
      case 'whistle': sound.whistle(e.long, e.soft); break;
      case 'offside': ui.banner('Offside', e.p.name); break;
      case 'foul': ui.banner(e.card ? (e.card === 'red' ? 'Red card' : 'Yellow card') : 'Foul', e.p.name, 2.4); input.rumble(0.6, 0.4, 200); break;
      case 'restart': if (e.kind !== "kickoff" && e.kind !== "freekick") ui.banner(RESTART[e.kind], m.teams[e.team].def.name, 1.5); break;
      case 'goal': this.hype = 1.6; view.shake = 0.2; input.rumble(1, 1, 700); ui.banner('Goal!', `${e.scorer.name}${e.own ? ' (own goal)' : ''}, ${e.minute}'`, 4.5, false); break;
      case 'halftime': ui.interval(m, false); this.mode = 'pause'; break;
      case 'fulltime': ui.interval(m, true); this.mode = 'pause'; break;
    }
  }
}
document.fonts.load('800 40px "Archivo Variable"').catch(() => {}).then(() => loadRig()).then(() => { window.app = new App(); });
