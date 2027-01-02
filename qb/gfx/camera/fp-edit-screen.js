// How First Person's broadcast replay films a screen caught among the
// linemen: from the open side, high enough to see past them, and held on
// the man with the ball from the catch on.
import { FIELD_W, clamp, lerp, smooth, tanHalf } from "./geom.js";
import { roomFor } from "./fp-edit-frame.js";
import { everyoneAt } from "./fp-edit-judge.js";
import { hiddenHands, skims } from "./fp-edit-sight.js";

// Cameras for such a screen. Each searches its own quarter.
export const SCREEN = { chase: 1.05, slash: 1.0, hard: 1.0 };

// Whether the play is a pass to the back on a running-back screen, which
// is caught in among the linemen.
export function inTraffic(tape, A) {
  const sc = tape.s && tape.s.screen;
  return !!sc && sc.targetId === A.subject && sc.kind === "rb" && A.kind !== "int" && A.dist < 22;
}

// How much the men about `p` cover him on screen from the eye. Bodies in
// front count most, those right behind him less.
export function clutter(all, p, ex, ey, ez) {
  const vx = p.x - ex, vy = p.y - ey, len = Math.hypot(vx, vy) || 1, ux = vx / len, uy = vy / len;
  let hid = 0, sum = 0;
  for (let i = 0; i < all.length; i++) {
    const q = all[i];
    if (q === p || q.id === p.id) continue;
    const qx = q.x - ex, qy = q.y - ey, along = qx * ux + qy * uy;
    if (along < 1 || along > len + 8) continue;
    const k = len / along, off = Math.abs(qx * uy - qy * ux) * k;
    if (off > 2.4) continue;
    const top = ez + ((q.down > 0 ? 0.6 : 2.1) - ez) * k, foot = ez - ez * k;
    const tall = clamp((Math.min(2.1, top) - Math.max(0, foot)) / 2.1, 0, 1);
    if (tall <= 0) continue;
    const c = (1 - smooth((off - 0.6) / 1.4)) * tall;
    if (along < len) { hid = Math.max(hid, c); sum += 0.5 * c; } else sum += 0.35 * c;
  }
  return hid + Math.min(1.5, sum);
}

// Moments from the throw through the first strides after the catch.
export function screenSight(tape, A, G, { both = true, aspect = 16 / 9 } = {}) {
  const me = tape.idx.get(A.subject), stop = Math.min(A.end, A.hitT ?? A.end);
  const at = [[-0.25, 0.6], [-0.1, 1.2], [0, 1.5], [0.2, 1], [0.45, 0.7], [0.75, 0.5]]
    .filter(([dt]) => dt <= 0 || A.keyT + dt <= stop)
    .map(([dt, w]) => { const all = everyoneAt(tape, Math.max(A.start, A.keyT + dt)); return { all, p: all[me], w }; });
  const K = tape.P(A.subject, A.keyT);
  // The side of the passer he catches it on.
  const out = Math.abs(K.x - A.from.x) > 0.5 ? Math.sign(K.x - A.from.x) : (tape.s.screen.side || 1);
  // Where the two stand while one shot must hold them both.
  const pair = both ? [A.relT - 0.6, A.relT].map((t) => { const u = Math.max(A.start, t), q = tape.P(A.qb, u), m = tape.P(A.subject, u); return { m: [m.x, m.y], q: [q.x, q.y, 1.6] }; }) : [];
  return { at, K, out, G, pair, aspect, memo: new Map() };
}

export function screenClutter(V, ex, ey, ez) {
  let sum = 0, ws = 0;
  for (const { all, p, w } of V.at) { sum += w * clutter(all, p, ex, ey, ez); ws += w; }
  return ws ? sum / ws : 0;
}

function cost(V, ex, ey, ez) {
  const k = `${Math.round(ex * 2)},${Math.round(ey * 2)},${Math.round(ez * 2)}`;
  let c = V.memo.get(k);
  if (c === undefined) {
    c = screenClutter(V, ex, ey, ez) * 3 + hiddenHands(V.G, ex, ey, ez) * 0.8 + skims(V.G, ex, ey, ez) * 0.8;
    // A view that stacks passer and back up the picture has to open wide.
    let small = 0;
    for (const { m, q } of V.pair) small = Math.max(small, Math.log(0.4 / Math.max(0.05, roomFor([ex, ey, ez], m, q, V.aspect))));
    c += small * 4;
    // From the inside the line stands between the eye and the back.
    c += 1.5 * smooth(((V.K.x - ex) * V.out) / 12);
    V.memo.set(k, c);
  }
  return c;
}

// What a baked candidate loses for filming the screen through bodies.
export function screenLean(V) {
  return (shot, beat) => {
    const e = {};
    shot.poseAt(clamp(beat.key - shot.t0, 0, Math.max(0.1, shot.dur)), e);
    // How large he comes out, once the lens has opened for both men.
    const size = 1 / (Math.hypot(V.K.x - e.x, V.K.y - e.y, e.z - 1) * tanHalf(e.fov));
    const c = cost(V, e.x, e.y, e.z) * 1.3, small = Math.max(0, Math.log(0.34 / Math.max(0.05, size))) * 8;
    return -(c < 3 ? c : 3 + (c - 3) * 0.5) - small;
  };
}

// Leans an opening shot to the outside of the screen, where the view of
// the catch is usually clear.
export function outsideLean(V) {
  return (shot) => {
    const c = Math.cos(shot.j.view);
    return Math.abs(c) > 0.35 && Math.sign(c) === V.out ? -2 : 0;
  };
}

// Bearings off straight behind him, toward the chosen side of the field.
const QUARTERS = { chase: [[0.7, 1.3], [0.9, 1.5]], slash: [[1.0, 1.6], [1.2, 1.9]], hard: [[1.1, 1.7], [1.4, 2.0]] };

export function screenRig(V) {
  const { K } = V;
  return (kind, S, { side, v }, def) => {
    const Q = QUARTERS[kind];
    if (!Q) return null;
    const [a0, a1] = Q[v >= 1 ? 1 : 0], like = (a0 + a1) / 2;
    let best = null, least = Infinity;
    for (let i = 0; i < 7; i++) {
      const a = lerp(a0, a1, i / 6), g = -Math.PI / 2 + side * a;
      for (const d of [26, 32]) for (const z of [10, 12.5, 15]) {
        const x = clamp(K.x + Math.cos(g) * d, -10, FIELD_W + 10), y = clamp(K.y + Math.sin(g) * d, -18, 118);
        const far = Math.hypot(x - K.x, y - K.y), h = z * clamp(far / d, 0.7, 1);
        const c = cost(V, x, y, h) + Math.abs(a - like) * 0.3 + (z - 10) * 0.04;
        if (c < least) { least = c; best = [x, y, h]; }
      }
    }
    const [x, y, z] = best;
    // A slow creep in, as the other carrying cameras have. Unfixed, so the
    // director keeps it clear of the stands.
    return { def: def && def.fixed ? { ...def, fixed: false } : def, S: { ...S, push: 0, eye: (k) => [lerp(x, K.x, 0.08 * k), lerp(y, K.y, 0.08 * k), z], half: 2.9 } };
  };
}

// After the catch the aim rides on the man himself. `hold` is how long
// that lasts before the shot's own ending may take over.
export function holdOn(tape, A, until) {
  return (t, man, aim) => {
    const p = tape.P(A.subject, t), k = smooth((t - until) / 0.5);
    return { man, aim: [lerp(p.x, aim[0], k), lerp(p.y, aim[1], k), lerp(1.1, aim[2], k)] };
  };
}
