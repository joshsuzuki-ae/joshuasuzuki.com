// Engaged blocking. The pair's midpoint is the origin, the blocker on -x
// facing +x. Every loop shares one clock of four double steps, so loops
// for different directions of travel can be blended in phase.
import { surf, c, g, w } from "./kit.js";

const CYCLE = 0.6, N = 4, DUR = CYCLE * N;

// Chopping steps of one man walking with velocity (vx, vy), in place.
// `stance` per foot: [forward, out, phase]. Keys are laid out densely so
// a planted foot moves at exactly the loop's speed.
function cadence(x0, y0, dir, stance, vx, vy, { duty = 0.62, lift = 0.07, push = 25, turn = 12 } = {}) {
  const L = CYCLE * duty;
  return stance.map(([f, o, ph], i) => {
    const cx = x0 + dir * f, cy = y0 + dir * (i ? -o : o), keys = [];
    const steps = 12;
    for (let j = 0; j < N * steps; j++) {
      const t = (j / steps) * CYCLE, u = (((t / CYCLE + ph) % 1) + 1) % 1;
      let s, z, pitch;
      if (u < duty) {
        const q = u / duty;
        s = L * (0.5 - q);
        pitch = push * Math.max(0, (q - 0.55) / 0.45) ** 2 + 4;
        z = 0.108 + 0.16 * Math.sin((pitch * Math.PI) / 180);
      } else {
        const q = (u - duty) / (1 - duty), e = q * q * (3 - 2 * q);
        s = L * (e - 0.5) - ((CYCLE * (1 - duty)) * q * (1 - q) * (1 - 2 * q)) * 0.6;
        const arc = Math.sin(Math.PI * q);
        pitch = 4 + push * (1 - q) ** 2 + 14 * arc;
        z = 0.108 + 0.16 * Math.sin((pitch * Math.PI) / 180) + lift * arc ** 1.5;
      }
      keys.push(w(t, cx + vx * s, cy + vy * s, z, { pitch, turn }));
    }
    return keys;
  });
}

// Lays a repeating bob over slower keyed motion: every step dips the hips.
function ridden(slow, amp, lag = 0) {
  const at = (t) => {
    const K = slow, n = K.length;
    const A = K.findLast((k) => k[0] <= t) || [K[n - 1][0] - DUR, ...K[n - 1].slice(1)];
    const i = K.findIndex((k) => k[0] > t);
    const Bk = i < 0 ? [K[0][0] + DUR, ...K[0].slice(1)] : K[i];
    let u = (t - A[0]) / (Bk[0] - A[0]); u = u * u * (3 - 2 * u);
    return [1, 2, 3].map((d) => A[d] + (Bk[d] - A[d]) * u);
  };
  const out = [], M = 32;
  for (let j = 0; j < M; j++) {
    const t = (j / M) * DUR, v = at(t), ph = ((t - lag) / CYCLE) * Math.PI * 2;
    out.push([t, v[0] + amp[0] * Math.cos(2 * ph), v[1] + amp[1] * Math.sin(ph), v[2] + amp[2] * Math.cos(2 * ph + 0.6)]);
  }
  return out;
}

const INSIDE = { p: [0, 0.5, -1], up: 1.6, c: 0.5 };
const OUTSIDE = { p: [-0.1, 1, -0.7], up: 0.6, c: 0.6 };
// A hand clamped on the outside of the other man's arm.
const lock = (t, arm, u) => [t, arm, u, 0.35, arm === "A1" ? 1 : -1, OUTSIDE];
const grip = (t, h, az, o = INSIDE, gap = 0.03) => surf(t, h, az, gap, o);

// One loop of the struggle. `lean` > 0 has the blocker winning ground.
function struggle(name, { v = [0, 0], win = 0, feet = {}, side = 0 }) {
  const d = win; // -1 driven back .. 1 driving
  const xa = -0.62 - 0.05 * d, xb = 0.62 - 0.05 * d;
  return {
    name, kind: "block", builds: ["lineman", "lineman"], dur: DUR, loop: true, fps: 30, v, soften: false,
    fit: { give: 0.5, tol: -0.1, legs: false }, bind: [[0, 1, 0.02], [0.42, 1, -0.03], [0.82, 1, 0.05], [1.58, 1, -0.03], [2.02, 1, 0.05], [2.4, 1, 0.02]],
    make: (builds) => {
      const slim = (b) => (b === "lineman" ? 0 : 1), sA = slim(builds[0]), sB = slim(builds[1]);
      const inp = 0.07 * (sA + sB);
      const tA = 12 + 8 * d, tB = 15 - 8 * d, zA = 0.9 - 0.04 * d + 0.03 * sA, zB = 0.91 + 0.03 * d + 0.03 * sB;
      const [vx, vy] = v, sideT = side * 8;
      return {
        men: [
          {
            pos: ridden([[0, xa + inp, 0.0, zA], [0.45, xa + inp - 0.05, 0.03, zA - 0.03], [0.8, xa + inp + 0.04, 0.02, zA + 0.01], [1.25, xa + inp + 0.01, -0.04, zA], [1.6, xa + inp - 0.06, -0.05, zA - 0.025], [2.0, xa + inp + 0.05, -0.01, zA + 0.015]], [0.008, 0.014, 0.012]),
            rot: ridden([[0, 0, tA, 4], [0.45, -3, tA + 5, -4], [0.8, 2, tA + 2, 8], [1.25, 5, tA, 14], [1.6, 2, tA + 5, 10], [2.0, -2, tA + 1, -2]], [0, 1.5, 3]),
            chest: ridden([[0, 4, 16 + 6 * d, sideT], [0.3, -6, 10 + 6 * d, 4 + sideT], [0.6, 0, 22 + 6 * d, 6 + sideT], [0.9, 8, 18 + 6 * d, -2 + sideT], [1.3, -10, 14 + 6 * d, -8 + sideT], [1.65, -6, 12 + 6 * d, -6 + sideT], [1.95, 6, 22 + 6 * d, 2 + sideT]], [2, 2, 2], 0.08),
            head: ridden([[0, 6, -30, -4], [0.35, 12, -22, -10], [0.7, 0, -34, -8], [1.05, -4, -28, 2], [1.4, 14, -24, 8], [1.75, 8, -26, 6], [2.1, 4, -34, -2]], [2, 3, 2], 0.15),
            face: [[0, 0]], shrug: [[0, 0.12], [0.6, 0.2], [1.3, 0.1], [1.95, 0.2]],
            feet: cadence(xa + inp - 0.04 - 0.1 * d, 0, 1, [[0.08, 0.27, 0], [-0.14, 0.29, 0.5]], vx, vy, feet.a),
            hands: [
              [grip(0, 0.34, -30), grip(0.42, 0.38, -34), grip(0.62, 0.27, -32, INSIDE, 0.1), grip(0.82, 0.36, -27), grip(1.25, 0.4, -36), grip(1.62, 0.32, -40), grip(2.0, 0.37, -30)],
              [grip(0, 0.31, 32), grip(0.45, 0.35, 38), grip(0.85, 0.38, 28), grip(1.3, 0.34, 34), grip(1.72, 0.27, 36, INSIDE, 0.1), grip(1.94, 0.36, 29)],
            ],
          },
          {
            pos: ridden([[0, xb - inp, 0.05, zB], [0.42, xb - inp - 0.06, 0.08, zB + 0.01], [0.82, xb - inp + 0.04, 0.06, zB + 0.03], [1.22, xb - inp, 0.0, zB - 0.02], [1.58, xb - inp - 0.07, -0.01, zB], [2.02, xb - inp + 0.05, 0.03, zB + 0.03]], [0.008, -0.014, 0.012], 0.15),
            rot: ridden([[0, 180, tB, -6], [0.42, 182, tB - 2, -14], [0.82, 178, tB + 4, -4], [1.22, 176, tB + 3, 10], [1.58, 178, tB - 2, 16], [2.02, 182, tB + 4, 4]], [0, 1.5, 3], 0.15),
            chest: ridden([[0, -6, 18 - 5 * d, -sideT], [0.4, -12, 14 - 5 * d, 6 - sideT], [0.85, 2, 12 - 5 * d, 2 - sideT], [1.2, 10, 22 - 5 * d, -6 - sideT], [1.55, 14, 14 - 5 * d, -8 - sideT], [2.05, 4, 12 - 5 * d, sideT * -1]], [2, 2, 2], 0.22),
            head: ridden([[0, -10, -30, 8], [0.45, -14, -26, -4], [0.9, -4, -22, 4], [1.25, -6, -36, 12], [1.6, -16, -26, 12], [2.1, -6, -22, 6]], [2, 3, 2], 0.3),
            face: [[0, 180]], shrug: [[0, 0.15], [0.4, 0.2], [1.2, 0.22], [2.0, 0.1]],
            feet: cadence(xb - inp + 0.08 - 0.08 * d, 0.04, -1, [[-0.14, 0.26, 0.25], [0.08, 0.28, 0.75]], vx, vy, feet.b),
            hands: [
              [lock(0, "A2", 0.35), grip(0.42, 0.47, -62, OUTSIDE, 0.04), lock(0.85, "A2", 0.4), lock(1.22, "A2", 0.3), grip(1.56, 0.45, -64, OUTSIDE, 0.04), lock(2.02, "A2", 0.4)],
              [lock(0, "A1", 0.3), grip(0.42, 0.46, 66, OUTSIDE, 0.04), lock(0.8, "A1", 0.45), lock(1.2, "A1", 0.35), grip(1.6, 0.45, 66, OUTSIDE, 0.04), lock(2.02, "A1", 0.4)],
            ],
          },
        ],
      };
    },
  };
}

const PUSH = { duty: 0.6, lift: 0.1, push: 40 }, GIVE = { duty: 0.64, lift: 0.07, push: 12 }, SET = { duty: 0.72, lift: 0.04, push: 8 };
const READY = { p: [-0.3, 0.8, -1], c: 0.3 };
// The rusher wins and rips past on +y: he clubs the blocker's near arm
// down, dips his inside shoulder and turns the corner while the blocker
// is spun and stumbles after him.
const shed = {
  name: "shed", kind: "block", builds: ["lineman", "lineman"], dur: 0.9, exit: true, fit: { give: 0.6 },
  men: [
    {
      pos: [[0, -0.58, 0, 0.9], [0.15, -0.56, -0.1, 0.92], [0.35, -0.5, -0.36, 0.86], [0.6, -0.46, -0.52, 0.86], [0.9, -0.5, -0.55, 0.9]],
      rot: [[0, 0, 10, 0], [0.15, 14, 14, 6], [0.35, 34, 20, 14], [0.6, 60, 16, 12], [0.9, 70, 12, 6]],
      chest: [[0, 0, 16, 0], [0.14, -10, 14, 4], [0.34, 22, 22, 10], [0.6, 18, 18, 4], [0.9, 10, 18, 0]],
      head: [[0, 0, -28, 0], [0.16, -6, -22, 6], [0.36, 26, -26, 0], [0.6, 36, -28, 0], [0.9, 30, -28, 0]],
      feet: [
        [w(0, -0.56, 0.27, 0.112, { turn: 10 }), w(0.18, -0.56, 0.27, 0.112, { turn: 10 }), w(0.42, -0.5, -0.25, 0.112, { arc: 0.1, turn: 10 }), w(0.9, -0.5, -0.25, 0.112, { turn: 10 })],
        [w(0, -0.74, -0.29, 0.112, { turn: 10 }), w(0.4, -0.66, -0.7, 0.112, { arc: 0.1, turn: 10 }), w(0.5, -0.66, -0.7, 0.112, { turn: 10 }), w(0.75, -0.6, -0.82, 0.112, { arc: 0.08, turn: 10 }), w(0.9, -0.6, -0.82, 0.112, { turn: 10 })],
      ],
      hands: [
        [grip(0, 0.34, -30), grip(0.12, 0.3, -40), c(0.28, 0.45, 0.35, -0.3, READY), c(0.5, 0.62, 0.3, 0.1, { p: [0, 0.8, -1], c: 0.1 }), c(0.9, 0.45, 0.32, 0.0, READY)],
        [grip(0, 0.32, 32), c(0.22, 0.5, 0.3, 0.05, READY), c(0.45, 0.4, 0.45, -0.15, READY), c(0.9, 0.38, 0.34, -0.1, READY)],
      ],
    },
    {
      pos: [[0, 0.58, 0.04, 0.91], [0.15, 0.52, 0.2, 0.95], [0.35, 0.25, 0.5, 0.88], [0.6, -0.3, 0.7, 0.92], [0.9, -1.1, 0.72, 0.98, { vel: [-3, 0, 0] }]],
      rot: [[0, 180, 18, 0], [0.15, 170, 16, -6], [0.35, 160, 24, 18], [0.6, 176, 24, 12], [0.9, 180, 18, 4]],
      chest: [[0, 0, 20, 0], [0.14, -18, 12, -6], [0.34, 14, 24, 16], [0.6, 8, 16, 10], [0.9, 0, 10, 2]],
      head: [[0, 0, -32, 0], [0.15, -4, -24, -6], [0.35, 10, -38, -8], [0.9, 0, -26, 0]],
      feet: [
        [g(0, 0.1, 0.25), g(0.15, -0.05, 0.25, 0.13, { pitch: 15 }), g(0.3, 0.2, 0.22, 0.14, { arc: 0.12 }), g(0.5, -0.45, 0.16, 0.25, { pitch: 50 }), g(0.7, 0.3, 0.14, 0.16, { arc: 0.2 }), g(0.9, -0.4, 0.14, 0.22, { pitch: 50 })],
        [g(0, -0.2, 0.27), g(0.25, -0.35, 0.25, 0.2, { pitch: 40 }), g(0.5, 0.28, 0.18, 0.14, { arc: 0.18 }), g(0.7, -0.45, 0.14, 0.25, { pitch: 50 }), g(0.9, 0.3, 0.14, 0.2, { arc: 0.2 })],
      ],
      hands: [
        [lock(0, "A2", 0.35), grip(0.14, 0.5, -50, { ...OUTSIDE, c: 0.6 }), grip(0.28, 0.42, -80, OUTSIDE), c(0.5, 0.3, 0.4, -0.1, READY), c(0.7, -0.2, 0.32, -0.1, READY), c(0.9, 0.3, 0.25, 0.05, READY)],
        [lock(0, "A1", 0.3), c(0.14, 0.4, 0.4, 0.5, { p: [0, 1, 0.2], c: 0.6 }), c(0.28, 0.35, 0.25, -0.3, { p: [-0.4, 1, -0.6], c: 0.8 }), c(0.5, 0.35, 0.25, 0.35, { p: [0.5, 0.3, -1], c: 0.9 }), c(0.9, 0.2, 0.28, -0.05, READY)],
      ],
    },
  ],
};

// Both let go and step off.
const release = {
  name: "release", kind: "block", builds: ["lineman", "lineman"], dur: 0.8, exit: true, fit: { give: 0.5, limbs: false },
  men: [0, 1].map((m) => {
    const d = m ? -1 : 1, y = m ? 180 : 0, lag = m * 0.05;
    return {
      pos: [[0, -0.58 * d, 0, 0.91], [0.15 + lag, -0.6 * d, 0, 0.95], [0.45 + lag, -0.74 * d, 0.03, 0.93], [0.8, -0.78 * d, 0.03, 0.92]],
      rot: [[0, y, 14, 0], [0.2 + lag, y, 8, 4 * d], [0.8, y, 12, 6 * d]],
      chest: [[0, 0, 18, 0], [0.18 + lag, 4 * d, 10, 0], [0.5, 2, 20, 0], [0.8, 0, 20, 0]],
      head: [[0, 0, -30, 0], [0.25 + lag, 10 * d, -16, 0], [0.8, 14 * d, -28, 0]],
      shrug: [[0, 0.12], [0.4, 0]],
      feet: [
        [g(0, 0.05, 0.27, 0.105, { turn: 10 }), w(0.5 + lag, -0.7 * d, 0.03 + 0.3 * d, 0.112, { arc: 0.06, turn: 10 })],
        [g(0, -0.12, 0.28, 0.105, { turn: 10 }), w(0.36 + lag, -0.86 * d, 0.03 - 0.3 * d, 0.112, { arc: 0.07, turn: 10 })],
      ],
      hands: [0, 1].map((i) => [grip(0, 0.36, i ? 34 : -34, m ? OUTSIDE : INSIDE), c(0.12 + lag, 0.55, 0.24, 0.18, { ...READY, c: 0.1 }), c(0.45 + lag, 0.4, 0.32, -0.15, READY), c(0.8, 0.4, 0.32, -0.18, READY)]),
    };
  }),
};

export const BLOCKS = [
  shed, release,
  struggle("driven", { v: [-1.1, 0], win: -1, feet: { a: GIVE, b: PUSH } }),
  struggle("anchor", { v: [0, 0], win: 0, feet: { a: SET, b: SET } }),
  struggle("driving", { v: [1.1, 0], win: 1, feet: { a: PUSH, b: GIVE } }),
  struggle("slide", { v: [-0.3, 0.9], win: -0.4, side: 1, feet: { a: GIVE, b: PUSH } }),
];
