// Planet data and orbital mechanics.
//
// Positions come from JPL's "Keplerian Elements for Approximate Positions of
// the Major Planets" (valid 1800-2050), so the layout you see for "Today" is
// the real arrangement of the planets around the Sun.

export const DEG = Math.PI / 180;
export const J2000 = 2451545.0;

export function dateToJD(ms) {
  return ms / 86400000 + 2440587.5;
}
export function jdToDate(jd) {
  return new Date((jd - 2440587.5) * 86400000);
}

// [a (AU), e, I (deg), L (deg), long. perihelion (deg), long. asc. node (deg)]
// followed by their rates per Julian century.
const ELEMENTS = {
  mercury: [[0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593],
            [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  venus:   [[0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255],
            [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]],
  earth:   [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0],
            [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0]],
  mars:    [[1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
            [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
            [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn:  [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
            [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  uranus:  [[19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503],
            [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589]],
  neptune: [[30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
            [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.01262724]],
  pluto:   [[39.48211675, 0.2488273, 17.14001206, 238.92903833, 224.06891629, 110.30393684],
            [-0.00031596, 0.0000517, 0.00004818, 145.20780515, -0.04062942, -0.01183482]],
};

export const PLANETS = [
  { id: 'mercury', name: 'Mercury', radiusKm: 2440, tilt: 0.03, dayHours: 1407.6, color: 0xb5b0a8,
    type: 'Terrestrial planet', periodDays: 87.97, moons: 0,
    fact: 'A year here is shorter than two of its days.' },
  { id: 'venus', name: 'Venus', radiusKm: 6052, tilt: 177.4, dayHours: -5832.5, color: 0xe8c987,
    type: 'Terrestrial planet', periodDays: 224.7, moons: 0,
    fact: 'Hottest planet: thick CO2 clouds trap heat at ~465 °C.' },
  { id: 'earth', name: 'Earth', radiusKm: 6371, tilt: 23.44, dayHours: 23.93, color: 0x5b9bff,
    type: 'Terrestrial planet', periodDays: 365.26, moons: 1,
    fact: 'The only world known to host life. You are here.' },
  { id: 'mars', name: 'Mars', radiusKm: 3390, tilt: 25.19, dayHours: 24.62, color: 0xd9663a,
    type: 'Terrestrial planet', periodDays: 686.98, moons: 2,
    fact: 'Home to Olympus Mons, the tallest volcano in the solar system.' },
  { id: 'jupiter', name: 'Jupiter', radiusKm: 69911, tilt: 3.13, dayHours: 9.93, color: 0xd8b48a,
    type: 'Gas giant', periodDays: 4332.59, moons: 95,
    fact: 'Its Great Red Spot is a storm wider than Earth.' },
  { id: 'saturn', name: 'Saturn', radiusKm: 58232, tilt: 26.73, dayHours: 10.66, color: 0xe6d29a,
    type: 'Gas giant', periodDays: 10759.22, moons: 146,
    fact: 'Its rings span ~280,000 km but are mostly under 100 m thick.' },
  { id: 'uranus', name: 'Uranus', radiusKm: 25362, tilt: 97.77, dayHours: -17.24, color: 0x9fe0e6,
    type: 'Ice giant', periodDays: 30688.5, moons: 28,
    fact: 'It rolls around the Sun on its side.' },
  { id: 'neptune', name: 'Neptune', radiusKm: 24622, tilt: 28.32, dayHours: 16.11, color: 0x4f76e0,
    type: 'Ice giant', periodDays: 60182, moons: 16,
    fact: 'Fastest winds in the solar system: over 2,000 km/h.' },
  { id: 'pluto', name: 'Pluto', radiusKm: 1188, tilt: 122.53, dayHours: -153.29, color: 0xd9bfa0,
    type: 'Dwarf planet', periodDays: 90560, moons: 5,
    fact: 'Its bright \u201Cheart\u201D is a glacier of frozen nitrogen 1,000 km wide.' },
];

export const SUN = {
  id: 'sun', name: 'The Sun', radiusKm: 696000, type: 'G-type main-sequence star',
  fact: 'Holds 99.86% of the solar system’s mass.',
};

export const MOON = {
  id: 'moon', name: 'The Moon', radiusKm: 1737, type: 'Natural satellite of Earth',
  periodDays: 27.32, orbit: 'Distance from Earth: 384,400 km', fact: 'Always shows the same face to Earth.',
};

export const CHARON = {
  id: 'charon', name: 'Charon', radiusKm: 606, type: 'Largest moon of Pluto',
  periodDays: 6.39, orbit: 'Distance from Pluto: 19,600 km',
  fact: 'Pluto and Charon are locked face to face, orbiting a point between them.',
};

function solveKepler(M, e) {
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 8; i++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-9) break;
  }
  return E;
}

function elementsAt(id, jd) {
  const [base, rate] = ELEMENTS[id];
  const T = (jd - J2000) / 36525;
  const [a, e, I, L, wbar, node] = base.map((v, i) => v + rate[i] * T);
  return { a, e, I: I * DEG, L: L * DEG, wbar: wbar * DEG, node: node * DEG };
}

// Position on the orbit for eccentric anomaly E, in the ecliptic frame (AU).
function orbitPoint(el, E, out) {
  const { a, e, I, wbar, node } = el;
  const w = wbar - node;
  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(node), sO = Math.sin(node);
  const cI = Math.cos(I), sI = Math.sin(I);
  const x = (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp;
  const y = (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp;
  const z = sw * sI * xp + cw * sI * yp;
  // Ecliptic (x, y, z-up) -> three.js (x, y-up, -z)
  out.x = x; out.y = z; out.z = -y;
  return out;
}

export function heliocentric(id, jd, out) {
  const el = elementsAt(id, jd);
  let M = (el.L - el.wbar) % (2 * Math.PI);
  if (M > Math.PI) M -= 2 * Math.PI;
  if (M < -Math.PI) M += 2 * Math.PI;
  return orbitPoint(el, solveKepler(M, el.e), out);
}

export function orbitPath(id, jd, segments = 256) {
  const el = elementsAt(id, jd);
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    pts.push(orbitPoint(el, (i / segments) * 2 * Math.PI, { x: 0, y: 0, z: 0 }));
  }
  return pts;
}

// ---- Display scale --------------------------------------------------------
// Real distances span 80x from Mercury to Neptune, which would make the inner
// planets invisible on a tabletop. Distances are compressed with a square
// root, and planet sizes are exaggerated (also compressed), so everything
// fits in about a metre and stays readable.

export const SUN_RADIUS = 0.045;

export function displayDistance(au) {
  return 0.06 + 0.11 * Math.sqrt(au);
}

export function displayRadius(radiusKm) {
  return 0.006 * Math.pow(radiusKm / 6371, 0.55);
}

// Applies the compression to a heliocentric vector in place.
export function compress(v) {
  const r = Math.hypot(v.x, v.y, v.z);
  if (r === 0) return v;
  const k = displayDistance(r) / r;
  v.x *= k; v.y *= k; v.z *= k;
  return v;
}

export const SYSTEM_RADIUS = displayDistance(40);
