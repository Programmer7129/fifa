import { TEAMS, pickKits } from './sim/teams.js';
import { DIFFICULTY, HALF_L, HALF_W } from './sim/constants.js';
import { CAMERAS } from './render/view.js';
import { TUNE, TUNE_SPEC, applyTune, resetTune } from './sim/tune.js';
import { fillTime } from './sim/user.js';

const $ = (s) => document.querySelector(s);
const GLYPH = { pad: { pass: '✕', shoot: '○', lob: '□', through: '△', l1: 'L1', r1: 'R1', l2: 'L2', r2: 'R2', move: 'LS', rs: 'RS', pause: 'Options', camera: 'Create', reset: 'D-pad ↓', skill: 'RS' }, keys: { pass: 'J', shoot: 'K', lob: 'H', through: 'U', l1: 'Space', r1: 'L', l2: 'O', r2: 'Shift', move: 'WASD', rs: 'pad only', pause: 'Esc', camera: 'C', reset: 'R', skill: 'I' } };
const START = [[0, 'Halfway'], [22, '30 m out'], [33, 'Edge of the box']];
const LENGTHS = [120, 180, 300, 360];

export class UI {
  constructor(app) {
    this.app = app; this.menu = $('#menu'); this.sel = 0; this.rows = []; this.radar = $('#radar').getContext('2d'); addEventListener('resize', () => { this.radarBox = null; });
    this.opts = { home: 0, away: 1, level: 'normal', half: 180, cam: 0, sound: true, offside: true };
    try { Object.assign(this.opts, JSON.parse(localStorage.getItem('terrace-xi') || '{}')); } catch { /* storage unavailable */ }
    try { const t = JSON.parse(localStorage.getItem('terrace-xi-tune') || '{}'); if (t.shotFill === 0.75) delete t.shotFill; if (t.passFill === 0.7) delete t.passFill; /* old defaults, saved along with whatever was changed */ applyTune(t); } catch { /* storage unavailable */ }
    if (!TEAMS[this.opts.home] || !TEAMS[this.opts.away] || !DIFFICULTY[this.opts.level] || !CAMERAS[this.opts.cam] || !LENGTHS.includes(this.opts.half)) Object.assign(this.opts, { home: 0, away: 1, level: 'normal', cam: 0, half: 180 });
  }
  save() { try { localStorage.setItem('terrace-xi', JSON.stringify(this.opts)); } catch { /* fine */ } }
  glyph(k) { return `<kbd>${GLYPH[this.app.input.pad ? 'pad' : 'keys'][k]}</kbd>`; }

  // ---------------------------------------------------------------- menus
  show(html, rows, veil = true, back = null, dense = false) {
    this.rows = rows; this.back = back; this.sel = Math.min(this.sel, rows.length - 1);
    this.menu.className = veil ? 'veil' : '';
    this.menu.innerHTML = `<div class="panel${dense ? ' dense' : ''}">${html}<div id="rows"></div><div class="pad"></div></div>`;
    this.draw();
  }
  hide() { this.menu.innerHTML = ''; this.menu.className = ''; this.rows = []; this.screen = null; }
  draw() {
    const box = $('#rows'); if (!box) return;
    box.innerHTML = this.rows.map((r, i) => `<button type="button" class="row ${r.go ? 'go' : ''} ${i === this.sel ? 'sel' : ''}">${r.go ? r.label : `<span>${r.label}</span><div><em>◀</em>${r.kit ? `<i class="kit" style="background:linear-gradient(90deg,${r.kit()[0]} 50%,${r.kit()[1]} 50%)"></i>` : ''}<b>${r.value()}</b><em>▶</em></div>`}</button>`).join('');
    [...box.children].forEach((el, i) => {
      el.onmousemove = () => { if (this.sel !== i) { this.sel = i; [...box.children].forEach((e, k) => e.classList.toggle('sel', k === i)); } };
      el.onclick = (e) => { this.sel = i; const r = this.rows[i]; if (r.go) this.app.sound.start(), r.go(); else { r.change(e.target === el.querySelector('em') ? -1 : 1); this.save(); this.draw(); } };
    });
    box.children[this.sel]?.scrollIntoView({ block: 'nearest' });
    this.padLine();
  }
  padLine() {
    const p = $('.pad'); if (!p) return; const on = !!this.app.input.pad;
    p.className = on ? 'pad ok' : 'pad';
    p.textContent = on ? 'Controller connected. ✕ selects, ○ goes back.' : 'No controller found. Plug in or pair your PS5 controller, then press any button. The keyboard works too.';
  }
  update() {
    const i = this.app.input, u = i.ui;
    if (!!i.pad !== this.hadPad) { this.hadPad = !!i.pad; this.padLine(); if (this.screen === 'controls') this.controls(this.from); }
    if (!this.rows.length) return;
    const r = this.rows[this.sel];
    if (i.nav === 'up' || i.nav === 'down') { this.sel = (this.sel + (i.nav === 'up' ? -1 : 1) + this.rows.length) % this.rows.length; this.draw(); } else if ((i.nav === 'left' || i.nav === 'right') && r.change) { r.change(i.nav === 'left' ? -1 : 1); this.save(); this.draw(); }
    if (u.pass || u.ok) { this.app.sound.start(); if (r.go) r.go(); else { r.change(1); this.save(); this.draw(); } } else if ((u.shoot || (u.pause && this.screen !== 'title')) && this.back) this.back();
  }

  options() {
    const o = this.opts, cyc = (arr, v, d) => arr[(arr.indexOf(v) + d + arr.length) % arr.length], lv = Object.keys(DIFFICULTY);
    return {
      camera: { label: 'Camera', value: () => CAMERAS[o.cam].label, change: (d) => { o.cam = (o.cam + d + CAMERAS.length) % CAMERAS.length; this.app.applyOptions(); } },
      sound: { label: 'Sound', value: () => (o.sound ? 'On' : 'Off'), change: () => { o.sound = !o.sound; this.app.applyOptions(); } },
      offside: { label: 'Offside', value: () => (o.offside ? 'On' : 'Off'), change: () => { o.offside = !o.offside; this.app.applyOptions(); } },
      home: { label: 'Your club', value: () => TEAMS[o.home].name, kit: () => { const k = TEAMS[o.home].kit; return [k.shirt, k.second]; }, change: (d) => { do o.home = (o.home + d + TEAMS.length) % TEAMS.length; while (o.home === o.away); } },
      away: { label: 'Opponent', value: () => TEAMS[o.away].name, kit: () => { const k = pickKits(TEAMS[o.home], TEAMS[o.away])[1]; return [k.shirt, k.second]; }, change: (d) => { do o.away = (o.away + d + TEAMS.length) % TEAMS.length; while (o.home === o.away); } },
      level: { label: 'Difficulty', value: () => DIFFICULTY[o.level].label, change: (d) => { o.level = cyc(lv, o.level, d); } },
      half: { label: 'Half length', value: () => `${o.half / 60} minutes`, change: (d) => { o.half = cyc(LENGTHS, o.half, d); } },
    };
  }
  title() {
    this.screen = 'title'; this.sel = 0; const o = this.options();
    this.show('<h1>Terrace XI</h1><p>Eleven a side under the lights. Pick a club and take on the computer.</p>', [{ label: 'Kick off', go: () => this.app.startMatch() }, { label: 'Training ground', go: () => this.app.startPractice(4) }, o.home, o.away, o.level, o.half, o.camera, o.offside, o.sound, { label: 'Controls', go: () => this.controls('title') }]);
  }
  pause(note = '') {
    this.screen = 'pause'; this.sel = 0; const o = this.options(), resume = () => this.app.resume(), pr = this.app.match.practice;
    if (pr) {
      const m = this.app.match, N = [0, 4, 10], cyc = (arr, v, d) => arr[(arr.indexOf(v) + d + arr.length) % arr.length], xs = START.map((s) => s[0]);
      return this.show(`<h2>Training ground</h2><p>${note || 'Change something, resume, and feel the difference straight away.'}</p>`, [{ label: 'Resume', go: resume }, { label: 'Tuning', go: () => this.tuning() },
        { label: 'Defenders', value: () => pr.opponents || 'None', change: (d) => { pr.opponents = cyc(N, pr.opponents, d); m.practiceStart(m.practiceX); } },
        { label: 'Start from', value: () => START.find((s) => s[0] === m.practiceX)[1], change: (d) => m.practiceStart(cyc(xs, m.practiceX, d)) },
        o.camera, o.sound, { label: 'Controls', go: () => this.controls('pause') }, { label: 'Play a match', go: () => this.app.startMatch() }, { label: 'Quit to menu', go: () => this.app.toTitle() }], true, resume);
    }
    this.show(`<h2>Paused</h2><p>${note}</p>`, [{ label: 'Resume', go: resume }, o.camera, o.offside, o.sound, { label: 'Tuning', go: () => this.tuning() }, { label: 'Controls', go: () => this.controls('pause') }, { label: 'Restart match', go: () => this.app.startMatch() }, { label: 'Quit to menu', go: () => this.app.toTitle() }], true, resume);
  }
  /** Live sliders for everything that shapes the feel. "Copy settings" puts them on the clipboard to share. */
  tuning() {
    this.screen = 'tuning'; this.sel = 0;
    const keep = () => { try { localStorage.setItem('terrace-xi-tune', JSON.stringify(Object.fromEntries(Object.entries(TUNE).filter(([k, v]) => v !== TUNE_SPEC[k][1])))); } catch { /* fine */ } }, back = () => this.pause(), num = (v) => String(+v.toFixed(2));
    const rows = Object.entries(TUNE_SPEC).map(([k, [label, def, lo, hi, step]]) => ({ label, value: () => num(TUNE[k]) + (Math.abs(TUNE[k] - def) > 1e-6 ? ` (was ${num(def)})` : ''), change: (d) => { TUNE[k] = Math.round(Math.min(hi, Math.max(lo, TUNE[k] + d * step)) * 1000) / 1000; keep(); } }));
    const copy = { label: 'Copy settings', go: async () => {
      const diff = Object.keys(TUNE_SPEC).filter((k) => TUNE[k] !== TUNE_SPEC[k][1]).map((k) => `${k} ${num(TUNE[k])}`), text = `Terrace XI tuning: ${diff.join(', ') || 'all defaults'}`; let ok = true;
      try { await navigator.clipboard.writeText(text); } catch { ok = false; }
      if (this.screen === 'tuning') $('.panel p').textContent = `${ok ? 'Copied: ' : 'Could not reach the clipboard. Your settings: '}${text}`;
    } };
    this.show('<h2>Tuning</h2><p>Left and right change a value. It applies at once and is remembered.</p>', [{ label: 'Back', go: back }, ...rows, copy, { label: 'Back to defaults', go: () => { resetTune(); keep(); this.draw(); } }], true, back, true);
  }
  controls(from) {
    this.screen = 'controls'; this.from = from; this.sel = 0; const g = (k) => this.glyph(k), back = () => (from === 'title' ? this.title() : this.pause());
    const rows = [['move', 'Move and aim', 'Move'], ['pass', 'Pass to the player you point at (hold longer: firmer)', 'Contain: stay in front of him'], ['shoot', 'Shoot (hold longer: harder, higher)', 'Standing tackle (keep holding: harder). High ball: clear it'], ['lob', 'Lofted pass or cross (hold longer: further)', 'Slide tackle'], ['through', 'Through ball (hold longer: deeper. With L1: over the top)', 'Bring keeper out'], ['r2', 'Sprint', 'Sprint'], ['l2', 'Shield the ball', 'Jockey'], ['l1', 'Send a runner', 'Switch to the man best placed (again: next one)'], ['r1', 'Close control (with shoot: finesse)', 'Second man presses'], ['skill', 'Flick forward: knock past. Sideways: cut. Back: drag back', 'Switch by direction'], ['camera', 'Change camera', ''], ['pause', 'Pause', '']];
    this.show(`<h2>Controls</h2><div class="controls"><span></span><h3>With the ball</h3><h3>Without it</h3>${rows.map(([k, a, d]) => `<div>${g(k)}</div><div>${a}</div><div>${d}</div>`).join('')}</div>`, [{ label: 'Back', go: back }], true, back);
  }
  interval(m, full) {
    this.screen = 'interval'; this.sel = 0; const [a, b] = m.teams, s = m.stats, tot = s[0].poss + s[1].poss || 1, pc = (i) => Math.round((s[i].poss / tot) * 100);
    const acc = (i) => (s[i].passes ? Math.round((s[i].completed / s[i].passes) * 100) + '%' : '0%');
    const line = [['Possession', pc(0) + '%', 100 - pc(0) + '%'], ['Shots', s[0].shots, s[1].shots], ['On target', s[0].onTarget, s[1].onTarget], ['Pass accuracy', acc(0), acc(1)], ['Tackles won', s[0].tackles, s[1].tackles], ['Corners', s[0].corners, s[1].corners], ['Fouls', s[0].fouls, s[1].fouls]];
    const title = !full ? 'Half time' : m.score[0] > m.score[1] ? 'You win' : m.score[0] < m.score[1] ? 'You lose' : 'All square';
    this.show(`<h2>${title}</h2><div class="final"><span>${a.def.code}</span><b>${m.score[0]}–${m.score[1]}</b><span>${b.def.code}</span></div><div class="scorers">${m.goals.map((g) => `${g.name}${g.own ? ' (og)' : ''} ${g.minute}'`).join(', ')}</div><table class="stats">${line.map((l) => `<tr><td>${l[1]}</td><td>${l[0]}</td><td>${l[2]}</td></tr>`).join('')}</table>`,
      full ? [{ label: 'Play again', go: () => this.app.startMatch() }, { label: 'Main menu', go: () => this.app.toTitle() }] : [{ label: 'Second half', go: () => this.app.secondHalf() }]);
  }

  // ---------------------------------------------------------------- in-game
  setMatch(m, kits) { this.kits = kits; for (const i of [0, 1]) { $('#n' + i).textContent = m.teams[i].def.code; $('#c' + i).style.background = kits[i].shirt; } this.bannerT = 0; $('#banner').className = ''; }
  banner(big, small = '', secs = 1.8, little = true) { const b = $('#banner'); b.children[0].textContent = big; b.children[1].textContent = small; b.className = little ? 'on small' : 'on'; this.bannerT = secs; }
  hud(m, view, dt) {
    const set = (id, v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
    const t = Math.min(m.clock, 2700) + (m.half - 1) * 2700, extra = m.clock > 2700;
    set('#clock', `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`); set('#score', `${m.score[0]}–${m.score[1]}`);
    $('#added').hidden = !extra; set('#added', `+${Math.max(1, Math.ceil(m.added / 60))}`);
    if (this.bannerT > 0 && (this.bannerT -= dt) <= 0) $('#banner').classList.remove('on');
    const u = m.users[0], p = u?.player, tag = $('#tag');
    tag.hidden = !p || m.phase === 'goal';
    if (p) {
      const s = view.project(p.x, 2.75, p.z); tag.style.transform = `translate(${s.x}px,${s.y}px) translate(-50%,-100%)`; set('#who', p.name.split(' ').pop());
      const c = u.charge, q = p.pending; $('#bar').style.visibility = c || q ? 'visible' : 'hidden';
      const f = c ? Math.min(1, c.t / fillTime(c.a)) : q ? q.power : 0, i = $('#bar i'); i.style.width = `${f * 100}%`; i.style.background = f > 0.88 && (!c || c.a === 'shoot') ? '#ff5a36' : '#ffe066';
    }
    const mine = m.phase === 'restart' && m.owner === p, g = (k) => this.glyph(k);
    $('#bug').hidden = !!m.practice;
    const html = m.practice && m.phase === 'play' ? `${g('reset')} Start again ${g('pause')} Tuning` : !mine ? '' : m.restart.type === 'penalty' ? `${g('move')} Aim ${g('shoot')} Shoot` : m.restart.type === 'throwin' ? `${g('move')} Aim ${g('pass')} Short ${g('lob')} Long` : `${g('move')} Aim ${g('pass')} Pass ${g('lob')} Lob${m.restart.type === 'freekick' ? ` ${g('shoot')} Shoot` : ''}`;
    if (this.promptHtml !== html) { this.promptHtml = html; $('#prompt').innerHTML = html; }
    this.drawRadar(m, p);
  }
  drawRadar(m, me) {
    // fades when the play is behind it
    const r = (this.radarBox ||= $('#radar').getBoundingClientRect()), under = (o, y) => { const q = this.app.view.project(o.x, y, o.z); return q.x > r.left - 20 && q.x < r.right + 20 && q.y > r.top - 10; };
    const hide = under(m.ball, 0.2) || (me && under(me, 0.9)); if (hide !== this.radarDim) { this.radarDim = hide; $('#radar').style.opacity = hide ? 0.25 : 1; }
    const x = this.radar, W = 440, H = 288, X = (v) => W / 2 + (v / HALF_L) * (W / 2 - 14), Z = (v) => H / 2 + (v / HALF_W) * (H / 2 - 14);
    x.clearRect(0, 0, W, H); x.fillStyle = 'rgba(16,27,25,.62)'; x.beginPath(); x.roundRect(0, 0, W, H, 10); x.fill();
    x.strokeStyle = 'rgba(244,236,216,.4)'; x.lineWidth = 2; x.strokeRect(14, 14, W - 28, H - 28); x.beginPath(); x.moveTo(W / 2, 14); x.lineTo(W / 2, H - 14); x.stroke();
    for (const s of [-1, 1]) x.strokeRect(X(s * HALF_L), Z(-20.16), X(-s * 16.5) - X(0), Z(20.16) - Z(-20.16));
    for (const p of m.players) { if (p.off) continue; x.beginPath(); x.arc(X(p.x), Z(p.z), 8, 0, 7); x.fillStyle = this.kits[p.team].shirt; x.fill(); x.lineWidth = p === me ? 5 : 2; x.strokeStyle = p === me ? '#ffe066' : 'rgba(255,255,255,.75)'; x.stroke(); }
    const spot = m.users[0]?.spot; if (spot) { x.beginPath(); x.arc(X(spot.x), Z(spot.z), 10, 0, 7); x.lineWidth = 4; x.strokeStyle = '#7fe3ff'; x.stroke(); }
    x.beginPath(); x.arc(X(m.ball.x), Z(m.ball.z), 5.5, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#000'; x.stroke();
  }
}
