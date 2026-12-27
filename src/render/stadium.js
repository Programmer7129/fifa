import * as THREE from 'three';
import { HALF_L, HALF_W, GOAL, BOX, SIX, SPOT } from '../sim/constants.js';

const rand = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...o });

export function buildStadium(scene, crowdScale = 1) {
  const g = new THREE.Group(); scene.add(g);
  const uniforms = { uTime: { value: 0 }, uHype: { value: 0 }, uHit: { value: new THREE.Vector4(0, 0, 0, 0) }, uHitDir: { value: new THREE.Vector3() }, uHitT: { value: 9 } };
  sky(scene); pitch(g); lines(g); goals(g, uniforms); hoardings(g);
  stands(g, uniforms, crowdScale); town(g); floodlights(g);
  return { uniforms };
}

function sky(scene) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: `varying vec3 v; void main(){ float h = max(v.y, 0.);
      vec3 c = mix(vec3(.95,.42,.2), vec3(.42,.2,.3), smoothstep(0.,.14,h)); c = mix(c, vec3(.05,.09,.2), smoothstep(.08,.5,h));
      c += vec3(.35,.14,.02) * exp(-h*14.) * (.5 - .5*v.x); gl_FragColor = vec4(pow(c, vec3(1.4)), 1.);
#include <colorspace_fragment>

    }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(420, 32, 16), m));
}

function pitch(g) {
  const W = (HALF_L + 8) * 2, D = (HALF_W + 8) * 2;
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 });
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = (modelMatrix * vec4(position,1.)).xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vP;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x), mix(h2(i+vec2(0,1)),h2(i+1.),f.x), f.y); }`)
      .replace('#include <color_fragment>', `
      float a = vP.x / 5.25; float w = fwidth(a) + .01;
      float band = smoothstep(.5-w, .5+w, abs(fract(a*.5+.25)*2.-1.));
      vec3 grass = mix(vec3(.048,.155,.036), vec3(.085,.235,.052), band);
      float wear = n2(vP*.22)*.6 + n2(vP*.9)*.4;
      grass *= .84 + .3*wear; 
      float blade = n2(vP*vec2(16.,9.)); float near = clamp(1. - fwidth(vP.x)*7., 0., 1.);
      grass *= 1. + (blade-.5)*.34*near;
      float gm = exp(-pow(length((vec2(abs(vP.x)-49.8, vP.y))*vec2(.36,.22)),2.));
      grass = mix(grass, vec3(.16,.17,.07), gm*.35*wear);
      diffuseColor.rgb = grass;`);
  };
  const p = new THREE.Mesh(new THREE.PlaneGeometry(W, D), mat); p.rotation.x = -Math.PI / 2; p.receiveShadow = true; g.add(p);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), std('#1d2423')); apron.rotation.x = -Math.PI / 2; apron.position.y = -0.06; g.add(apron);
}

function lines(g) {
  const pos = [], T = 0.06; // half width
  const quad = (ax, az, bx, bz, cx, cz, dx, dz) => pos.push(ax, 0, az, bx, 0, bz, cx, 0, cz, ax, 0, az, cx, 0, cz, dx, 0, dz);
  const rect = (x0, z0, x1, z1) => quad(x0, z0, x0, z1, x1, z1, x1, z0);
  const h = (x0, x1, z) => rect(Math.min(x0, x1) - T, z - T, Math.max(x0, x1) + T, z + T), v = (x, z0, z1) => rect(x - T, z0 - T, x + T, z1 + T);
  const arc = (cx, cz, r, a0, a1) => {
    const n = Math.ceil(Math.abs(a1 - a0) * 20);
    for (let i = 0; i < n; i++) {
      const p = a0 + ((a1 - a0) * i) / n, q = a0 + ((a1 - a0) * (i + 1)) / n, o = r + T, k = r - T;
      quad(cx + Math.cos(p) * o, cz + Math.sin(p) * o, cx + Math.cos(p) * k, cz + Math.sin(p) * k, cx + Math.cos(q) * k, cz + Math.sin(q) * k, cx + Math.cos(q) * o, cz + Math.sin(q) * o);
    }
  };
  h(-HALF_L, HALF_L, HALF_W); h(-HALF_L, HALF_L, -HALF_W); v(-HALF_L, -HALF_W, HALF_W); v(HALF_L, -HALF_W, HALF_W); v(0, -HALF_W, HALF_W);
  arc(0, 0, 9.15, 0, Math.PI * 2); arc(0, 0, 0.1, 0, Math.PI * 2);
  for (const s of [-1, 1]) {
    for (const b of [BOX, SIX]) { const x = s * (HALF_L - b.depth); v(x, -b.halfW, b.halfW); h(x, s * HALF_L, b.halfW); h(x, s * HALF_L, -b.halfW); }
    const px = s * (HALF_L - SPOT), a = Math.acos((BOX.depth - SPOT) / 9.15), m = s > 0 ? Math.PI : 0;
    arc(px, 0, 0.1, 0, Math.PI * 2); arc(px, 0, 9.15, m - a, m + a);
    for (const z of [-1, 1]) { const st = Math.atan2(-z, -s); arc(s * HALF_L, z * HALF_W, 1, st - Math.PI / 4, st + Math.PI / 4); }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#e9eee2', roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  m.position.y = 0.012; m.receiveShadow = true; g.add(m);
  // corner flags
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 6), std('#f4ecd8')); pole.position.set(x * HALF_L, 0.75, z * HALF_W); g.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.3), std('#e2582f', { side: THREE.DoubleSide })); flag.position.set(x * HALF_L - 0.2, 1.34, z * HALF_W); g.add(flag);
  }
}

function netTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  x.strokeStyle = '#fff'; x.lineWidth = 5; x.strokeRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}

/** The netting bulges where the ball strikes it, then swings back. */
function netMaterial(map, uniforms) {
  const mat = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uHit: uniforms.uHit, uHitDir: uniforms.uHitDir, uHitT: uniforms.uHitT });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec4 uHit; uniform vec3 uHitDir; uniform float uHitT;')
      .replace('#include <project_vertex>', `vec4 wp = modelMatrix * vec4(transformed, 1.);
      float r = distance(wp.xyz, uHit.xyz), near = exp(-r * r * 1.6), t = uHitT;
      float swing = near * exp(-t * 3.2) * cos(t * 9.) + .22 * exp(-r * .7) * exp(-t * 2.4) * sin(t * 17. - r * 5.);
      wp.xyz += uHitDir * swing * uHit.w * smoothstep(0., .05, t);
      vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;`);
  };
  return mat;
}

function goals(g, uniforms) {
  const white = std('#ffffff', { roughness: 0.35 }), tex = netTexture();
  for (const s of [-1, 1]) {
    const x = s * HALF_L, W = GOAL.halfW + 0.06, H = GOAL.h + 0.06;
    const bar = (len, px, py, pz, axis, r = 0.06) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), white); m.position.set(px, py, pz); if (axis === 'z') m.rotation.x = Math.PI / 2; if (axis === 'x') m.rotation.z = Math.PI / 2; m.castShadow = true; g.add(m); };
    bar(H, x, H / 2, -W, 'y'); bar(H, x, H / 2, W, 'y'); bar(W * 2 + 0.12, x, H, 0, 'z');
    const bx = x + s * GOAL.depth; for (const z of [-W, W]) { bar(H, bx, H / 2, z, 'y', 0.03); bar(GOAL.depth, x + s * GOAL.depth / 2, H, z, 'x', 0.025); }
    const net = (w, h, set) => {
      const t = tex.clone(); t.repeat.set(w / 0.16, h / 0.16); t.needsUpdate = true;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h, Math.ceil(w * 4), Math.ceil(h * 4)), netMaterial(t, uniforms)); set(m); g.add(m);
    };
    net(W * 2, H, (m) => { m.position.set(bx, H / 2, 0); m.rotation.y = Math.PI / 2; });
    net(W * 2, GOAL.depth, (m) => { m.position.set(x + s * GOAL.depth / 2, H, 0); m.rotation.set(-Math.PI / 2, 0, Math.PI / 2); });
    for (const z of [-W, W]) net(GOAL.depth, H, (m) => m.position.set(x + s * GOAL.depth / 2, H / 2, z));
  }
}

function hoardings(g) {
  // invented local sponsors
  const ads = [['TERRACE XI', '#f4ecd8', '#c4512d'], ['PELLWORTH BAKERS', '#1d3b34', '#f4ecd8'], ['HARROW LANE TYRES', '#f2b632', '#1b1b1d'], ['OLD QUAY COFFEE', '#3a2430', '#ffd9a8'], ['MOTH & LANTERN', '#e9e4d4', '#22406b'], ['BRIGHTWATER BIKES', '#22406b', '#ffffff']];
  const c = document.createElement('canvas'); c.width = 4096; c.height = 64; const x = c.getContext('2d'), w = 4096 / ads.length;
  ads.forEach(([t, bg, fg], i) => { x.fillStyle = bg; x.fillRect(i * w, 0, w + 1, 64); x.fillStyle = fg; x.font = '800 44px "Archivo Variable", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, i * w + w / 2, 35, w - 60); });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.anisotropy = 8;
  const board = (len, px, pz, ry, rep) => {
    const t = tex.clone(); t.repeat.x = rep; t.needsUpdate = true;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.95, 0.12), [0, 1, 2, 3].map(() => std('#20262a')).concat([new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: 0.28 }), std('#20262a')]));
    m.position.set(px, 0.475, pz); m.rotation.y = ry; g.add(m);
  };
  board(112, 0, -HALF_W - 5, 0, 1.5); board(66, -HALF_L - 6, 0, Math.PI / 2, 1); board(66, HALF_L + 6, 0, -Math.PI / 2, 1);
}

function stands(g, uniforms, scale) {
  const concrete = std('#59605f'), dark = std('#232b2c'), brick = std('#7d3f2b'), steel = std('#e8dfc8', { roughness: 0.6 });
  const seats = [], shirts = ['#0f8f86', '#f3ead2', '#c4512d', '#2b3440', '#d9d4c6', '#6d2c3a', '#e8a33a', '#35516e', '#8a8f91'].map((c) => new THREE.Color(c));
  const build = (len, rows, place) => {
    const s = new THREE.Group(); place(s); g.add(s);
    const D = 0.85, R = 0.46, base = 1.2, depth = rows * D;
    const add = (w, h, d, x, y, z, m, shadow) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.receiveShadow = !!shadow; s.add(b); return b; };
    for (let r = 0; r < rows; r++) add(len, base + r * R, D, 0, (base + r * R) / 2, -r * D - D / 2, concrete);
    add(len, 1.1, 0.12, 0, base / 2 + 0.4, 0.06, brick);
    const top = base + rows * R, roof = top + 7;
    add(len + 1, roof - 0.5, 0.6, 0, (roof - 0.5) / 2, -depth - 0.3, brick);
    const rf = add(len + 3, 0.35, depth * 0.86, 0, roof, -depth * 0.57, dark); rf.rotation.x = 0.07;
    add(len + 3, 1.3, 0.25, 0, roof - 0.7, -depth * 0.135, steel);
    for (let x = -len / 2 + 6; x < len / 2; x += 17) add(0.28, roof - 2, 0.28, x, roof / 2 + 1, -depth * 0.55, steel);
    s.updateMatrixWorld(true);
    const v = new THREE.Vector3(), step = 0.66 / scale;
    for (let r = 0; r < rows; r++) for (let x = -len / 2 + 0.6; x < len / 2 - 0.4; x += step) {
      if (Math.abs(((x + 500) % 17) - 8.5) < 0.7 || rand() < 0.07) continue; // aisles and empty seats
      v.set(x + (rand() - 0.5) * 0.15, base + r * R, -r * D - 0.4).applyMatrix4(s.matrixWorld); seats.push([v.x, v.y, v.z, s.rotation.y]);
    }
  };
  build(108, 26, (s) => s.position.set(0, 0, -HALF_W - 8.5));
  build(72, 20, (s) => { s.position.set(-HALF_L - 10, 0, 0); s.rotation.y = Math.PI / 2; });
  build(72, 20, (s) => { s.position.set(HALF_L + 10, 0, 0); s.rotation.y = -Math.PI / 2; });

  const animate = (mat) => {
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = 'uniform float uTime; uniform float uHype;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = instanceMatrix[3].xyz; float ph = fract(sin(dot(ip.xz, vec2(12.98,78.23)))*43758.5);
        transformed.y += (sin(uTime*(1.4+ph) + ph*6.28)*.02) + uHype * abs(sin(uTime*(5.+ph*3.) + ph*6.28)) * .42;
        transformed.x += sin(uTime*(.8+ph) + ph*20.)*.03;`);
    };
    return mat;
  };
  const mk = (geo, y, pick) => {
    const im = new THREE.InstancedMesh(geo, animate(std('#ffffff')), seats.length), o = new THREE.Object3D();
    seats.forEach(([x, sy, z, ry], i) => { o.position.set(x, sy + y, z); o.rotation.y = ry; o.updateMatrix(); im.setMatrixAt(i, o.matrix); im.setColorAt(i, pick()); });
    im.frustumCulled = false; g.add(im);
  };
  const skins = ['#e8bf9b', '#d09a6c', '#a56a41', '#6b4028'].map((c) => new THREE.Color(c));
  mk(new THREE.BoxGeometry(0.44, 0.62, 0.28), 0.62, () => shirts[Math.floor(rand() ** 1.4 * shirts.length)]);
  mk(new THREE.IcosahedronGeometry(0.14, 0), 1.08, () => skins[Math.floor(rand() * 4)]);
}

/** Rows of terraced houses that show through the gaps between the stands. */
function town(g) {
  const shape = new THREE.Shape([[-2.6, 0], [2.6, 0], [2.6, 5.4], [0, 7.6], [-2.6, 5.4]].map((p) => new THREE.Vector2(...p)));
  const house = new THREE.ExtrudeGeometry(shape, { depth: 8, bevelEnabled: false }); house.translate(0, 0, -4);
  const list = [];
  for (const sx of [-1, 1]) for (let r = 0; r < 5; r++) for (let i = 0; i < 14; i++) list.push([sx * (56 + i * 5.2), -72 - r * 19 - i * 1.5, r * 0.9]);
  const mats = [std('#5e3328'), std('#3a2723')];
  const im = new THREE.InstancedMesh(house, mats, list.length), win = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.9, 1.2), new THREE.MeshBasicMaterial({ color: '#ffffff' }), list.length * 3);
  const ch = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 2, 1.2), std('#4a2a22'), list.length), o = new THREE.Object3D(); let k = 0;
  list.forEach(([x, z, y], i) => {
    o.position.set(x, y, z); o.updateMatrix(); im.setMatrixAt(i, o.matrix); im.setColorAt(i, new THREE.Color().setHSL(0.03 + rand() * 0.04, 0.3, 0.5 + rand() * 0.4));
    o.position.set(x + 1.4, y + 7.3, z); o.updateMatrix(); ch.setMatrixAt(i, o.matrix);
    for (const [wx, wy] of [[-1.2, 3.9], [1.2, 3.9], [-1.2, 1.6]]) { o.position.set(x + wx, y + wy, z + 4.03); o.updateMatrix(); win.setMatrixAt(k, o.matrix); win.setColorAt(k++, new THREE.Color(rand() < 0.45 ? '#ffc873' : '#1c2230')); }
  });
  g.add(im, win, ch);
}

function floodlights(g) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,248,220,1)'); gr.addColorStop(0.2, 'rgba(255,236,180,.45)'); gr.addColorStop(1, 'rgba(255,220,150,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  const glow = new THREE.CanvasTexture(c), lamp = new THREE.MeshBasicMaterial({ color: '#fffbe8' }), mast = std('#2b3233');
  for (const sx of [-1, 1]) for (const z of [-50, 48]) {
    const px = sx * 66, p = new THREE.Group(); p.position.set(px, 0, z); g.add(p);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.8, 34, 8), mast); pole.position.y = 17; p.add(pole);
    const head = new THREE.Group(); head.position.y = 35; p.add(head); head.lookAt(0, 0, 0);
    const back = new THREE.Mesh(new THREE.BoxGeometry(6.4, 4.4, 0.4), mast); head.add(back);
    for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.5, 12), lamp); l.position.set((i - 2) * 1.2, (j - 1) * 1.3, 0.22); head.add(l); }
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.8 })); s.scale.setScalar(26); s.position.y = 35; p.add(s);
  }
}
