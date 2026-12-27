// Invented clubs and players. u: 0 = back line, 1 = front line. w: -1 = left, 1 = right.
export const FORMATIONS = {
  '4-3-3': [
    ['GK', 0, 0], ['LB', 0.1, -0.82], ['CB', 0, -0.28], ['CB', 0, 0.28], ['RB', 0.1, 0.82],
    ['CM', 0.46, -0.36], ['DM', 0.34, 0], ['CM', 0.52, 0.36], ['LW', 0.9, -0.82], ['ST', 1, 0], ['RW', 0.9, 0.82],
  ],
  '4-4-2': [
    ['GK', 0, 0], ['LB', 0.1, -0.8], ['CB', 0, -0.27], ['CB', 0, 0.27], ['RB', 0.1, 0.8],
    ['LM', 0.58, -0.85], ['CM', 0.42, -0.24], ['CM', 0.46, 0.24], ['RM', 0.58, 0.85], ['ST', 0.95, -0.2], ['ST', 1, 0.2],
  ],
};

export const TEAMS = [
  {
    id: 'salt', name: 'Saltmarsh Rovers', code: 'SAL', formation: '4-3-3', rating: 0.8,
    kit: { shirt: '#0f8f86', second: '#f3ead2', pattern: 'hoops', shorts: '#f3ead2', socks: '#0f8f86', num: '#10231f' },
    alt: { shirt: '#f3ead2', second: '#0f8f86', pattern: 'sash', shorts: '#0f8f86', socks: '#f3ead2', num: '#0b4a45' },
    names: ['Orrin Pell', 'Tavi Lockwen', 'Bram Oxtoby', 'Idris Calloway', 'Jonah Threlk', 'Mateus Varro', 'Sil Hathersage', 'Kofi Brandreth', 'Nico Estevar', 'Ruben Askwith', 'Leif Dunmorrow'],
  },
  {
    id: 'iron', name: 'Ironvale Athletic', code: 'IRV', formation: '4-4-2', rating: 0.8,
    kit: { shirt: '#4a1f4f', second: '#f08a24', pattern: 'sleeves', shorts: '#2a1230', socks: '#f08a24', num: '#ffd9a8' },
    alt: { shirt: '#f08a24', second: '#4a1f4f', pattern: 'sleeves', shorts: '#f08a24', socks: '#4a1f4f', num: '#2a1230' },
    names: ['Viktor Stannage', 'Emre Coldwell', 'Dag Rothermoor', 'Pascal Inkpen', 'Abel Quarrie', 'Yusuf Merrow', 'Tomas Greaveson', 'Callum Ashgarth', 'Rafe Okonjo-Bell', 'Andrei Falk', 'Dion Hearthe'],
  },
  {
    id: 'cala', name: 'Calabrisa CF', code: 'CLB', formation: '4-3-3', rating: 0.84,
    kit: { shirt: '#f6c531', second: '#c8352b', pattern: 'sash', shorts: '#c8352b', socks: '#f6c531', num: '#5c120d' },
    alt: { shirt: '#23262d', second: '#f6c531', pattern: 'sash', shorts: '#23262d', socks: '#f6c531', num: '#ffffff' },
    names: ['Iago Montelar', 'Duarte Silveno', 'Cesc Arrabal', 'Olmo Travesa', 'Paulo Benavil', 'Xavi Corredoira', 'Lucho Marenas', 'Gael Fontrosa', 'Teo Rivalta', 'Bruno Casteluz', 'Ander Zubiarte'],
  },
  {
    id: 'nord', name: 'Nordhavn 04', code: 'NDH', formation: '4-4-2', rating: 0.76,
    kit: { shirt: '#eef2f5', second: '#2456a8', pattern: 'stripes', shorts: '#2456a8', socks: '#eef2f5', num: '#0c1c3a' },
    alt: { shirt: '#b7d433', second: '#1c2b3a', pattern: 'sleeves', shorts: '#1c2b3a', socks: '#b7d433', num: '#1c2b3a' },
    names: ['Aksel Brinkmo', 'Joren Tveiten', 'Mats Holmgard', 'Elias Skarnes', 'Henrik Osterby', 'Sander Vikhol', 'Piet Marrenga', 'Lars Udengaard', 'Emil Rosvang', 'Kasper Lindhage', 'Otto Fjelde'],
  },
];

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** The away side changes strip when the shirts look alike. */
export function pickKits(a, b) {
  const [p, q] = [rgb(a.kit.shirt), rgb(b.kit.shirt)];
  const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  return [a.kit, a.id === b.id || d < 120 ? b.alt : b.kit];
}
