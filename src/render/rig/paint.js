// Paints a player's 512 x 512 sheet: shirt with number and name, shorts, socks, boots, skin, face and hair.
// The rectangles are the ones the mesh was unwrapped to in tools/player/body.py.
import * as THREE from 'three';

const AT = { torso: [0, 0, 512, 256], sleeveL: [0, 256, 128, 96], sleeveR: [128, 256, 128, 96], shortsL: [256, 256, 128, 96], shortsR: [384, 256, 128, 96], sock: [0, 352, 128, 64], boot: [128, 352, 128, 64], face: [256, 352, 128, 160], skin: [384, 352, 64, 64], hair: [448, 352, 64, 64], glove: [384, 416, 64, 64], long: [448, 416, 64, 64] };
const WIDE = 1.36; // the torso is unwrapped to more pixels across than down, so lettering is stretched to suit
export const SKIN = ['#f0c8a4', '#e3b088', '#cf9565', '#aa6e45', '#81502f', '#5c3823'];
export const HAIR = ['#15100e', '#261a13', '#4a3020', '#7a5230', '#b98d4f', '#34343a'];
const mix = (a, b, t) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();

export function paint(kit, p, look) {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d'), rect = (n, f) => { const r = AT[n]; x.fillStyle = f; x.fillRect(...r); return r; };
  const clip = (n, f) => { const r = AT[n]; x.save(); x.beginPath(); x.rect(...r); x.clip(); x.translate(r[0], r[1]); f(r[2], r[3]); x.restore(); };
  const { shirt, second, pattern } = kit, sleeves = pattern === 'sleeves', trim = sleeves ? shirt : second;
  rect('torso', shirt); for (const s of ['sleeveL', 'sleeveR']) rect(s, sleeves ? second : shirt);
  clip('torso', (w, h) => {
    x.fillStyle = second;
    if (pattern === 'hoops') for (let y = 40; y < h; y += 72) x.fillRect(0, y, w, 36);
    if (pattern === 'stripes') for (let i = 0; i < w; i += 64) x.fillRect(i + 16, 0, 32, h);
    if (pattern === 'sash') for (const o of [0, w]) { x.save(); x.translate(o, 128); x.rotate(0.72); x.fillRect(-210, -27, 420, 54); x.restore(); }
    if (sleeves) { x.fillRect(124, 0, 9, h); x.fillRect(379, 0, 9, h); }
    x.fillStyle = trim; x.fillRect(0, 0, w, 13);
    x.textAlign = 'center'; const text = (s, u, y, font, lw) => { x.save(); x.translate(u, y); x.scale(WIDE, 1); x.font = font; x.lineWidth = lw; x.lineJoin = 'round'; x.strokeStyle = shirt; x.fillStyle = kit.num; x.strokeText(s, 0, 0); x.fillText(s, 0, 0); x.restore(); };
    const plate = pattern === 'hoops' || pattern === 'stripes'; if (plate) { x.fillStyle = shirt; x.beginPath(); x.roundRect(168, 36, 176, 158, 14); x.fill(); }
    const name = p.name.split(' ').pop().toUpperCase(); text(name, 256, 62, `700 ${name.length > 9 ? 20 : 24}px "Archivo Variable", sans-serif`, 6); text(p.num, 256, 178, '800 124px "Archivo Variable", sans-serif', 12);
    for (const u of [30, w + 30]) text(p.num, u, 104, '800 34px "Archivo Variable", sans-serif', 6);
  });
  for (const s of ['sleeveL', 'sleeveR']) if (!look.keeper) clip(s, (w, h) => { x.fillStyle = second; if (pattern === 'hoops') x.fillRect(0, 26, w, 26); if (pattern === 'stripes') x.fillRect(w * 0.34, 0, w * 0.3, h); x.fillStyle = trim; x.fillRect(0, h - 14, w, 14); });
  // shorts: the front of the leg is the left half of its rectangle, the back the right half; the outside seam is in the middle for the left leg, at the edges for the right
  for (const s of ['shortsL', 'shortsR']) { rect(s, kit.shorts); clip(s, (w, h) => { x.fillStyle = kit.shorts === second ? shirt : second; if (s === 'shortsL') x.fillRect(w / 2 - 6, 0, 12, h); else { x.fillRect(0, 0, 6, h); x.fillRect(w - 6, 0, 6, h); } x.fillRect(0, h - 6, w, 6); if (s === 'shortsL') { x.textAlign = 'center'; x.font = '800 25px "Archivo Variable", sans-serif'; x.fillText(p.num, 34, 76); } }); }
  rect('sock', kit.socks); clip('sock', (w) => { x.fillStyle = kit.socks === second ? shirt : second; x.fillRect(0, 3, w, 6); });
  rect('boot', look.boots); clip('boot', (w, h) => { x.fillStyle = look.boots === '#f4f4ee' ? '#20242c' : '#f6f6f2'; x.fillRect(0, 0, w * 0.2, h); x.fillRect(w * 0.88, 0, w * 0.12, h); x.fillStyle = look.sole; x.fillRect(0, h - 11, w, 11); });
  rect('skin', look.skin); rect('hair', look.hair); rect('long', sleeves ? second : shirt); rect('glove', '#f4f2e8'); clip('glove', (w, h) => { x.fillStyle = second; x.fillRect(0, h - 12, w, 12); });
  rect('face', look.skin); clip('face', (w, h) => face(x, w, h, look));
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}

/** A front view of the face: 128 px = 0.18 m across, 160 px = 0.225 m down from the crown. */
function face(x, w, h, { skin, hair, beard }) {
  const cx = w / 2, dark = mix(skin, '#1a0c08', 0.62), lip = mix(skin, '#8a3a34', 0.42), eye = 82, brow = mix(hair, '#120c0a', 0.3);
  const e = (X, Y, rx, ry, f, r = 0) => { x.fillStyle = f; x.beginPath(); x.ellipse(X, Y, rx, ry, r, 0, 7); x.fill(); };
  x.globalAlpha = 0.28; for (const s of [-1, 1]) e(cx + s * 22, eye - 1, 13, 8, dark); e(cx, 112, 11, 4, dark); x.globalAlpha = 1;
  if (beard) { x.globalAlpha = beard > 1 ? 0.9 : 0.32; x.fillStyle = brow; x.beginPath(); x.moveTo(8, 84); x.lineTo(15, 112); x.quadraticCurveTo(30, 112, 44, 117); x.quadraticCurveTo(cx, 110, w - 44, 117); x.quadraticCurveTo(w - 30, 112, w - 15, 112); x.lineTo(w - 8, 84); x.lineTo(w, 160); x.lineTo(0, 160); x.fill(); x.globalAlpha = 1; e(cx, 127, 15, 6, beard > 1 ? mix(skin, lip, 0.5) : skin); }
  for (const s of [-1, 1]) { e(cx + s * 22, eye, 7.5, 3.6, '#f3efe8'); e(cx + s * 21.5, eye, 3.4, 3.6, '#2a1a12'); x.fillStyle = brow; x.save(); x.translate(cx + s * 22, eye - 10); x.rotate(s * 0.08); x.fillRect(-11, -2, 22, 4.4); x.restore(); }
  x.fillStyle = lip; x.fillRect(cx - 14, 124.5, 28, 5.5); x.fillStyle = dark; x.fillRect(cx - 14, 126.6, 28, 1.6);
}
