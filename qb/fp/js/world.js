// The static scene around the play: a bowl of stands, goalposts, pylons,
// benches and the people on the sidelines, plus the light for the kickoff
// time and weather. Geometry only (plain arrays), so it runs under node.
import { FIELD_WIDTH, CENTER_X } from "../../js/sim/field.js";
import { hexColor } from "./mat.js";
import { emitFigure, putBar, putBox } from "./figures.js";

const W = FIELD_WIDTH;
const SEAT = 0.58; // yards per seat
const ROW = 0.86; // yards per row, along the slope
const CORNER_R = 14;
const CORNER_STEPS = 8;
// The bowl's cross-section: [distance out from the wall, height] pairs and
// what each stretch is.
const PROFILE = [
  { a: [0, 0], b: [0, 1.4], kind: "wall" },
  { a: [0, 1.4], b: [1.4, 1.4], kind: "dark" },
  { a: [1.4, 1.4], b: [26, 13.5], kind: "seats" },
  { a: [26, 13.5], b: [26, 14.2], kind: "dark" },
  { a: [26, 14.2], b: [26, 15.4], kind: "ribbon" },
  { a: [26, 15.4], b: [26, 16.2], kind: "dark" },
  { a: [26, 16.2], b: [46, 31.5], kind: "seats" },
  { a: [46, 31.5], b: [46, 35], kind: "dark" },
];
export const RIM = { out: 47.5, z: 35 };

const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

// Points around a rounded rectangle, counterclockwise from the right side:
// an anchor, the outward direction, and the straight and curved distance so
// far (the curved part grows with the distance out).
function ring() {
  const hx = W / 2 + 9 - CORNER_R;
  const hy = 68 - CORNER_R;
  const cy = 50;
  const corners = [
    [CENTER_X + hx, cy - hy],
    [CENTER_X + hx, cy + hy],
    [CENTER_X - hx, cy + hy],
    [CENTER_X - hx, cy - hy],
  ];
  const out = [];
  let straight = 0;
  let turned = 0;
  for (let c = 0; c < 4; c++) {
    const from = corners[c];
    const to = corners[(c + 1) % 4];
    const base = (c * Math.PI) / 2;
    out.push({ x: from[0], y: from[1], ang: base, straight, turned });
    straight += Math.hypot(to[0] - from[0], to[1] - from[1]);
    for (let k = 0; k <= CORNER_STEPS; k++) {
      const t = (k / CORNER_STEPS) * (Math.PI / 2);
      out.push({ x: to[0], y: to[1], ang: base + t, straight, turned: turned + t });
    }
    turned += Math.PI / 2;
  }
  return out;
}

// A point on the bowl: `d` yards out from the wall line at ring sample `s`.
export function bowlPoint(s, d, z) {
  const r = CORNER_R + d;
  return [s.x + Math.cos(s.ang) * r, s.y + Math.sin(s.ang) * r, z];
}

// The stands as triangles: position, seat uv, normal, color, kind
// (0 seats, 1 solid, 2 glowing).
export const STAND_LAYOUT = [3, 2, 3, 3, 1];

export function buildStands(theme) {
  const home = hexColor(theme.home.primary);
  const home2 = hexColor(theme.home.secondary);
  const colors = { wall: scale(home, 0.8), dark: [0.11, 0.12, 0.14], ribbon: mix(home, home2, 0.25), seats: [0, 0, 0] };
  const kinds = { wall: 1, dark: 1, ribbon: 2, seats: 0 };
  const samples = ring();
  const v = [];
  for (const sec of PROFILE) {
    const [d0, z0] = sec.a;
    const [d1, z1] = sec.b;
    const slope = Math.hypot(d1 - d0, z1 - z0);
    const rows = slope / ROW;
    const dMid = (d0 + d1) / 2;
    const col = colors[sec.kind];
    const kind = kinds[sec.kind];
    const nOut = -(z1 - z0) / slope;
    const nUp = (d1 - d0) / slope;
    for (let i = 0; i < samples.length - 1; i++) {
      const s0 = samples[i];
      const s1 = samples[i + 1];
      const u0 = (s0.straight + s0.turned * (CORNER_R + dMid)) / SEAT;
      const u1 = (s1.straight + s1.turned * (CORNER_R + dMid)) / SEAT;
      const quad = [
        [s0, d0, z0, u0, 0],
        [s1, d0, z0, u1, 0],
        [s1, d1, z1, u1, rows],
        [s0, d1, z1, u0, rows],
      ];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [s, d, z, uu, vv] = quad[k];
        v.push(...bowlPoint(s, d, z), uu, vv, Math.cos(s.ang) * nOut, Math.sin(s.ang) * nOut, nUp, ...col, kind);
      }
    }
  }
  return new Float32Array(v);
}

// The crowd's average color, for stands too far away to see seats.
export function crowdMean(theme) {
  const home = hexColor(theme.home.primary);
  const home2 = hexColor(theme.home.secondary);
  const away = hexColor(theme.away.primary);
  const shirt = [0, 1, 2].map((i) => home[i] * 0.46 + home2[i] * 0.12 + 0.9 * 0.12 + 0.14 * 0.14 + away[i] * 0.06 + 0.52 * 0.1);
  const skin = [0.69, 0.52, 0.41];
  const seat = [0.1, 0.11, 0.13];
  return [0, 1, 2].map((i) => seat[i] * 0.24 + (shirt[i] * 0.8 + skin[i] * 0.12) * 0.76);
}

// A uniform from teams.js as rgb triples.
export function kitFor(uni) {
  return { jersey: hexColor(uni.jersey), pants: hexColor(uni.pants), helmet: hexColor(uni.helmet), stripe: hexColor(uni.stripe), mask: hexColor(uni.mask), socks: hexColor(uni.socks) };
}

const YELLOW = [0.93, 0.8, 0.12];
const ORANGE = [0.95, 0.42, 0.08];

function goalpost(b, endY, dir) {
  const back = endY + dir * 1.6;
  putBar(b.cyl, CENTER_X, back, 0, CENTER_X, back, 3.1, 0.2, 0.2, YELLOW);
  putBar(b.cyl, CENTER_X, back, 3.05, CENTER_X, endY, 3.33, 0.18, 0.18, YELLOW);
  putBar(b.cyl, CENTER_X - 3.08, endY, 3.33, CENTER_X + 3.08, endY, 3.33, 0.14, 0.14, YELLOW);
  for (const side of [-1, 1]) putBar(b.cyl, CENTER_X + side * 3.08, endY, 3.33, CENTER_X + side * 3.08, endY, 15, 0.12, 0.12, YELLOW);
}

// A tiny repeatable random stream, so the sidelines look the same every time.
function seeded(seed) {
  let n = seed >>> 0;
  return () => {
    n = (Math.imul(n ^ (n >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return (n >>> 8) / 16777216;
  };
}

// Everything solid that never moves, written into { box, taper, sphere, cyl }.
export function buildStatics(b, theme) {
  goalpost(b, 110, 1);
  goalpost(b, -10, -1);
  for (const y of [0, -10, 100, 110]) for (const x of [-0.06, W + 0.06]) putBox(b.box, x, y, 0.25, 0.12, 0.12, 0.5, ORANGE);

  // Benches and the people along both sidelines: our team on the left.
  const rand = seeded(7);
  const still = { state: { phase: "sideline", ball: { state: "dead" }, qb: null, carrier: null, los: -99, t: 0 }, huddle: false, deadFor: 9, fallers: null };
  const coachKit = (team) => ({ coach: true, jersey: [0.13, 0.14, 0.17], pants: [0.62, 0.58, 0.5], helmet: hexColor(team.primary), stripe: [0, 0, 0], mask: [0, 0, 0], socks: [0.12, 0.12, 0.14] });
  const sides = [
    { x: -6.2, face: 0, uni: theme.offense, team: theme.road ? theme.away : theme.home },
    { x: W + 6.2, face: Math.PI, uni: theme.defense, team: theme.road ? theme.home : theme.away },
  ];
  sides.forEach((sd, si) => {
    const kit = kitFor(sd.uni);
    const sign = si ? 1 : -1;
    for (const y0 of [33, 53]) putBox(b.box, sd.x + sign * 2.2, y0 + 7, 0.28, 0.5, 13, 0.12, [0.75, 0.76, 0.78]);
    for (let i = 0; i < 16; i++) {
      const coach = i % 4 === 0;
      const x = sd.x - sign * (coach ? 2.2 : 0.4) + (rand() - 0.5) * 1.6;
      const y = 28 + i * 2.9 + (rand() - 0.5) * 1.4;
      const p = { id: `sl${si}_${i}`, side: si ? "D" : "O", pos: "WR", x, y, vx: 0, vy: 0, facing: sd.face + (rand() - 0.5) * 0.7, down: 0, status: "set" };
      emitFigure(b, p, x, y, coach ? coachKit(sd.team) : kit, still);
    }
  });

  // Light banks on the rim and a video board over each end zone.
  const lit = theme.time !== "day";
  const lamp = lit ? 1 : 0.15;
  for (const [x, y, sx, sy] of lightBanks()) putBox(b.box, x, y, RIM.z + 3.2, sx, sy, 2.6, [0.97, 0.97, 0.93], lamp);
  const board = hexColor(theme.home.primary);
  for (const y of [50 + 68 + RIM.out + 1, 50 - 68 - RIM.out - 1]) {
    putBox(b.box, CENTER_X, y, RIM.z + 9, 44, 2, 15, [0.07, 0.08, 0.1]);
    putBox(b.box, CENTER_X, y - Math.sign(y - 50) * 1.05, RIM.z + 9, 41, 0.2, 12.5, scale(mix(board, [0.2, 0.25, 0.35], 0.5), 0.75), 0.85);
  }
}

// Where the light banks sit: [x, y, size x, size y].
export function lightBanks() {
  const out = [];
  const left = CENTER_X - W / 2 - 9 - RIM.out;
  const right = CENTER_X + W / 2 + 9 + RIM.out;
  for (const y of [8, 36, 64, 92]) {
    out.push([left, y, 1.2, 12], [right, y, 1.2, 12]);
  }
  return out;
}

// The chain crew's markers on both sidelines: the line of scrimmage and the
// line to gain.
export function emitSticks(b, los, toGain) {
  for (const x of [-3.2, W + 3.2]) {
    putBar(b.cyl, x, los, 0, x, los, 2.2, 0.06, 0.06, ORANGE);
    putBox(b.box, x, los, 2.3, 0.1, 0.5, 0.5, [0.1, 0.1, 0.12]);
    if (toGain < 100) {
      putBar(b.cyl, x, toGain, 0, x, toGain, 2.6, 0.06, 0.06, ORANGE);
      putBox(b.box, x, toGain, 2.45, 0.08, 0.34, 0.5, ORANGE, 0.3);
    }
  }
}

// Light for the kickoff time and weather.
export function lightingFor(theme) {
  const time = theme.time;
  const wx = theme.weather;
  const n = (v) => {
    const l = Math.hypot(...v);
    return v.map((c) => c / l);
  };
  let L;
  if (time === "night") {
    L = { sun: n([0.2, -0.3, 0.93]), sunCol: [0.6, 0.62, 0.66], skyAmb: [0.5, 0.52, 0.57], gndAmb: [0.27, 0.3, 0.28], zenith: [0.012, 0.02, 0.045], horizon: [0.06, 0.09, 0.16], fogCol: [0.07, 0.09, 0.14], fog: 0.0011, glow: 0, clouds: 0, crowd: [0.62, 0.64, 0.7], shade: 0 };
  } else if (time === "dusk") {
    L = { sun: n([-0.78, 0.3, 0.3]), sunCol: [0.95, 0.56, 0.3], skyAmb: [0.5, 0.48, 0.6], gndAmb: [0.26, 0.25, 0.27], zenith: [0.15, 0.21, 0.43], horizon: [0.95, 0.62, 0.42], fogCol: [0.78, 0.56, 0.46], fog: 0.0018, glow: 1, clouds: 0.7, crowd: [0.72, 0.62, 0.6], shade: 0.3 };
  } else {
    L = { sun: n([-0.42, -0.4, 0.82]), sunCol: [0.92, 0.88, 0.8], skyAmb: [0.52, 0.6, 0.72], gndAmb: [0.3, 0.34, 0.27], zenith: [0.2, 0.42, 0.78], horizon: [0.72, 0.84, 0.94], fogCol: [0.74, 0.84, 0.93], fog: 0.0014, glow: 1, clouds: 0.8, crowd: [0.95, 0.95, 0.95], shade: 0.26 };
  }
  L.snow = 0;
  if (wx === "rain" || wx === "snow") {
    const gray = time === "night" ? [0.12, 0.13, 0.16] : wx === "snow" ? [0.8, 0.82, 0.86] : [0.52, 0.55, 0.6];
    L.zenith = scale(gray, 0.8);
    L.horizon = gray;
    L.fogCol = gray;
    L.fog *= wx === "snow" ? 4.5 : 3;
    L.sunCol = scale(L.sunCol, 0.45);
    L.skyAmb = scale(L.skyAmb, 1.2);
    L.gndAmb = scale(L.gndAmb, 1.15);
    L.glow = 0;
    L.clouds = 0;
    L.shade = 0;
    L.snow = wx === "snow" ? 0.55 : 0;
  }
  // The stadium's shadow: the part of the field toward the sun, as a
  // direction, an edge and a strength.
  const reach = time === "dusk" ? 27 : 9;
  L.shadeEdge = [L.sun[0], L.sun[1], L.sun[0] * reach + L.sun[1] * 50, L.shade];
  // What a flat patch of turf receives.
  L.ground = [0, 1, 2].map((i) => L.skyAmb[i] + L.sunCol[i] * L.sun[2]);
  L.night = time === "night";
  L.lamps = time !== "day";
  return L;
}

// The inside of the helmet in clip space: triangles of x, y, r, g, b, a.
export function buildHelmet(maskColor) {
  const v = [];
  const shell = [0.015, 0.016, 0.02];
  const bar = scale(maskColor, 0.3).map((c) => c + 0.03);
  const quad = (a, b, c, d) => {
    for (const p of [a, b, c, a, c, d]) v.push(...p);
  };
  const N = 28;
  // The brow across the top and the ear pads down the sides, with soft edges.
  const brow = (x) => 0.86 - 0.13 * x * x;
  const pad = (y) => 0.965 - 0.05 * y * y;
  for (let i = 0; i < N; i++) {
    const x0 = -1.1 + (i / N) * 2.2;
    const x1 = -1.1 + ((i + 1) / N) * 2.2;
    quad([x0, 1.3, ...shell, 1], [x1, 1.3, ...shell, 1], [x1, brow(x1), ...shell, 1], [x0, brow(x0), ...shell, 1]);
    quad([x0, brow(x0), ...shell, 1], [x1, brow(x1), ...shell, 1], [x1, brow(x1) - 0.07, ...shell, 0], [x0, brow(x0) - 0.07, ...shell, 0]);
    const y0 = x0;
    const y1 = x1;
    for (const sgn of [-1, 1]) {
      quad([sgn * 1.3, y0, ...shell, 1], [sgn * 1.3, y1, ...shell, 1], [sgn * pad(y1), y1, ...shell, 1], [sgn * pad(y0), y0, ...shell, 1]);
      quad([sgn * pad(y0), y0, ...shell, 1], [sgn * pad(y1), y1, ...shell, 1], [sgn * (pad(y1) - 0.045), y1, ...shell, 0], [sgn * (pad(y0) - 0.045), y0, ...shell, 0]);
    }
  }
  // Two facemask bars under his eye line. They wrap around his face, so
  // from inside they sit lowest in the middle. Out of focus this close:
  // soft edges, and a little light along the top.
  const lit = bar.map((c) => c + 0.2);
  for (const [y0, curve, half] of [[-0.6, 0.15, 0.026], [-0.87, 0.2, 0.034]]) {
    const at = (x) => y0 + curve * x * x;
    const rows = [
      [half + 0.02, 0, lit],
      [half, 0.9, lit],
      [half * 0.2, 0.96, bar],
      [-half, 0.96, bar],
      [-half - 0.02, 0, bar],
    ];
    for (let i = 0; i < N; i++) {
      const x0 = -1.1 + (i / N) * 2.2;
      const x1 = -1.1 + ((i + 1) / N) * 2.2;
      for (let r = 0; r < rows.length - 1; r++) {
        const [o0, a0, c0] = rows[r];
        const [o1, a1, c1] = rows[r + 1];
        quad([x0, at(x0) + o0, ...c0, a0], [x1, at(x1) + o0, ...c0, a0], [x1, at(x1) + o1, ...c1, a1], [x0, at(x0) + o1, ...c1, a1]);
      }
    }
  }
  return new Float32Array(v);
}
