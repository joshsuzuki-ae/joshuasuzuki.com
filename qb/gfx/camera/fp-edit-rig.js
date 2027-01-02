// Where First Person's broadcast cameras stand when they carry a thrown
// ball or open on a runner. Each keeps the name and character of the
// director's shot it stands in for; a venue may still move it after.
import { FIELD_W, MID_X, clamp, lerp, smooth } from "./geom.js";
import { overlap, clearest } from "./fp-edit-judge.js";
import { aloft, roomFor } from "./fp-edit-frame.js";
import { sightCost, bestBearing } from "./fp-edit-sight.js";

// The same rig without its own push in: the operator moves the lens.
const still = (S) => (S.push ? { ...S, push: 0 } : S);
const tripod = (x, y, z) => () => [x, y, z];
const drift = (a0, a1, d0, d1, h0, h1) => (k, c) => {
  const e = smooth(k) * 0.5 + k * 0.5, a = lerp(a0, a1, e), d = lerp(d0, d1, e);
  return [c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, lerp(h0, h1, e)];
};
// A slow creep toward the man.
const creep = (e, K, k0, dz = 0) => (k) => [lerp(e[0], K.x, k0 * k), lerp(e[1], K.y, k0 * k), e[2] + dz * k];

// Where the director lets a free camera stand.
function stand(x, y, z) {
  return z < 4 ? [clamp(x, -1.5, FIELD_W + 1), clamp(y, -12, 112), z] : [clamp(x, -10, FIELD_W + 10), clamp(y, -20, 120), z];
}

// Moments of a flight a camera is judged on.
export function flightOf(tape, A, t0, t1, most = 4) {
  const a = Math.max(t0, A.airT), b = Math.min(t1, A.keyT - 0.1), out = [];
  for (let i = 0; i < most; i++) {
    const t = lerp(a, Math.max(a, b), (i + 0.5) / most), p = tape.P(A.subject, t), q = aloft(tape, A, t);
    out.push({ p: [p.x, p.y], b: [q.x, q.y, q.z], w: 0.6 + (0.8 * i) / Math.max(1, most - 1) });
  }
  return out;
}

// Chooses among eyes the one that holds ball and man largest and the two
// men at the catch apart. `G` (fp-edit-sight.js) asks for a clear view of
// the hands and of the ball's height, and minds size less.
function chooser({ K, C, flight, aspect, want, G = null }) {
  return (eyes) => {
    let best = eyes[0], most = -Infinity;
    for (const e of eyes) {
      let s = 0, ws = 0;
      for (const f of flight) {
        const r = roomFor(e.e, f.p, f.b, aspect);
        s += f.w * Math.log(clamp(r, want * 0.25, want * 1.15) / want); ws += f.w;
      }
      s = ws ? s / ws : 0;
      if (G) { s *= 0.6; s -= sightCost(G, e.e[0], e.e[1], e.e[2]); }
      if (C) s -= overlap(C, e.e[0], e.e[1], e.e[2]) * 1.1;
      s -= e.cost || 0;
      const d = Math.hypot(e.e[0] - K.x, e.e[1] - K.y);
      if (d < 10) s -= 1;
      // Squeezed in by the edge of the field, a camera looks steeply down.
      else if (G && d < 20) s -= (20 - d) * 0.15;
      if (s > most) { most = s; best = e; }
    }
    return best;
  };
}

// Cameras that carry the ball in to the man at `K`. `from` is where the
// ball is as the shot opens. `C` is who stands about him at the catch.
export function carryRig({ K, from, line, C, flight, aspect, want = 0.36, wide = false, steep = false, G = null, half = 1, lift = 0 }) {
  const choose = chooser({ K, C, flight, aspect, want, G });
  const back = Math.hypot(K.x - from.x, K.y - from.y);
  return (kind, S, ctx) => {
    const { side, v, turn } = ctx, alt = v >= 1 ? 1 : 0;
    // Eyes about the catch, `a` off the line of the throw toward `side`.
    const ring = (as, ds, zs, like) => {
      const eyes = [];
      for (const a of as) for (const d of ds) for (const z of zs) {
        const g = line + turn * a;
        eyes.push({ e: stand(K.x + Math.cos(g) * d, K.y + Math.sin(g) * d, z), cost: Math.abs(a - like) * 0.25 + Math.abs(z - zs[0]) * 0.012 });
      }
      return choose(eyes).e;
    };
    const row = (x, ys, zs, like) => {
      const eyes = [];
      for (const y of ys) for (const z of zs) eyes.push({ e: [x, y, z], cost: Math.abs(y - like) * 0.008 + Math.abs(z - zs[0]) * 0.012 });
      return choose(eyes).e;
    };
    const along = (k, lo, hi) => clamp(lerp(K.y, from.y, k), lo, hi);
    if (G) switch (kind) {
      case "hard": {
        const ys = alt ? [-28, -20, -12].map((d) => clamp(K.y + d, 8, 88)) : [-12, -4, 4, 12].map((d) => clamp(K.y + d, 10, 88));
        return { S: { ...still(S), eye: tripod(...row(MID_X + side * 48, ys, [17, 14, 21], ys[1])), half: 2.3 * half } };
      }
      case "slash": {
        // Off a corner: ahead of the catch, or behind it when that shows more.
        const ys = (alt ? [-34, -26, -18] : [12, 20, -22]).map((d) => clamp(K.y + d, 2, 112));
        return { S: { ...still(S), eye: tripod(...row(MID_X + side * (alt ? 40 : 46), ys, [11 + lift, 14 + lift], ys[1])), half: 2.5 * half } };
      }
      case "chase": {
        // Off to one side behind the catch and low enough that the ball
        // crosses the picture above the turf.
        const d = clamp(back + 14, 26, 40);
        const e = ring(alt ? [1.85, 2.0, 2.15, 2.3] : [2.0, 2.15, 2.3, 2.45], [d, d + 8], (steep ? [10, 13, 8] : alt ? [7, 5.5, 9] : [6, 7.5, 9.5]).map((z) => z + lift), alt ? 2.1 : 2.25);
        return { S: { ...still(S), eye: creep(e, K, 0.1, -0.5), half: 2.6 * half } };
      }
      case "iso": {
        const e = ring(alt ? [1.8, 2.0, 2.2, 2.4] : [1.3, 1.5, 1.7, 1.9], [22, 28], (alt ? [6, 4.5, 8] : [4.5, 6, 8]).map((z) => z + lift), alt ? 2.1 : 1.7);
        return { S: { ...still(S), eye: tripod(...e), half: 2.4 * half } };
      }
      default:
        break;
    }
    switch (kind) {
      case "hard": {
        const ys = alt ? [along(0.6, 12, 88), along(1, 12, 88), clamp(from.y - 12, 10, 88)] : [clamp(K.y + 8, 15, 88), along(0.15, 15, 88), along(0.4, 15, 88)];
        return { S: { ...still(S), eye: tripod(...row(MID_X + side * 48, ys, [17, 21], ys[0])), half: 2.3 } };
      }
      case "slash": {
        const ys = [24, 34, 46].map((d) => clamp(K.y + d, 20, 118));
        return { S: { ...still(S), eye: tripod(...row(MID_X + side * (alt ? 40 : 46), ys, [13, 17], ys[alt ? 2 : 0])), half: 2.5 } };
      }
      case "chase": {
        // Up behind the passer, looking down the flight.
        // A steep ball is best seen from well above its arc.
        const d = clamp(back + 16, 28, 52) + (steep ? 8 : 0);
        const zs = steep ? (alt ? [22, 18, 27] : [25, 20, 30]) : alt ? [16, 12, 20] : [12, 16, 20];
        const e = ring(alt ? [1.9, 2.15, 2.4, 2.6] : [2.6, 2.8, 3.0, 3.12], [d, d + 10], zs, alt ? 2.3 : 2.9);
        return { S: { ...still(S), eye: creep(e, K, 0.1, -0.8), half: 2.6 } };
      }
      case "headon": {
        // Beyond the catch, the ball coming toward the lens.
        const e = ring(alt ? [0.35, 0.6, 0.9] : [0.1, 0.35, 0.6], [26, 34], alt ? [8, 5.5, 11] : [5.5, 8, 11], alt ? 0.7 : 0.3);
        return { S: { ...still(S), eye: creep(e, K, 0.06), half: 2.5 } };
      }
      case "iso": {
        const e = ring(alt ? [1.7, 1.95, 2.2, 2.45] : [0.9, 1.15, 1.4, 1.65], [22, 28], alt ? [5, 3.2, 7] : [3, 4.5, 6.5], alt ? 2.0 : 1.3);
        return { S: { ...still(S), eye: tripod(...e), half: 2.4 } };
      }
      case "skycam": {
        const d = clamp(back + 14, 30, 56);
        const e = ring(alt ? [1.9, 2.15, 2.4, 2.6] : [2.6, 2.8, 3.0, 3.12], [d, d + 12], alt ? [22, 18, 28] : [20, 25, 30], alt ? 2.3 : 2.9);
        return { S: { ...still(S), eye: creep(e, K, 0.18, -1.5), half: wide ? 4.4 : 3.2 } };
      }
      case "broadcast": {
        const ys = [along(0.5, 25, 75), along(0.9, 20, 80), clamp(from.y - 15, 15, 80), along(0.2, 25, 75)];
        return { S: { ...still(S), eye: tripod(...row(MID_X + side * 48, ys, [20, 24], ys[0])), half: 4.6 } };
      }
      case "endzone": {
        const eyes = [];
        for (const dx of [-6, 4, 14, 24]) for (const z of [12, 16, 20]) {
          const y = Math.max(-16, Math.min(from.y, K.y) - 24);
          eyes.push({ e: stand(lerp(from.x, K.x, 0.3) + side * dx, y, z), cost: Math.abs(dx - (alt ? 14 : 4)) * 0.01 });
        }
        return { S: { ...still(S), eye: tripod(...choose(eyes).e), half: 4.4 } };
      }
      default:
        return null;
    }
  };
}

// The same for a catch whose hands are to be seen. `lift` raises the low
// cameras over men standing about.
function seenRig(C, G, lift, half) {
  const more = C ? (x, y, z) => overlap(C, x, y, z) * 0.8 : null;
  return (kind, S, ctx) => {
    const { v, key, line, turn, side } = ctx, alt = v >= 1 ? 1 : 0;
    const pick = (a0, a1, d, z, like) => bestBearing(G, line + turn * a0, line + turn * a1, d, z, line + turn * like, 0.3, more);
    const H = S.half * half;
    switch (kind) {
      case "iso": {
        const d = 18 + alt * 4, z = 3.2 + alt * 1.8 + lift, a = pick(alt ? 1.7 : 1.2, alt ? 2.4 : 2.0, d, z, alt ? 2.1 : 1.7);
        return { S: { ...S, eye: tripod(key.x + Math.cos(a) * d, key.y + Math.sin(a) * d, z), push: 0, half: H } };
      }
      case "orbit": {
        const z = 5 + lift, a = pick(1.3, 2.3, 17, z, alt ? 2.05 : 1.6);
        return { S: { ...S, eye: drift(a - turn * 0.15, a + turn * 0.2, 17, 16, z + 0.2, z - 0.2), half: H } };
      }
      case "chase": {
        const z = 7 + alt * 2 + lift * 0.5, a = pick(1.9, 2.45, 18, z, alt ? 2.1 : 2.25);
        return { S: { ...S, eye: drift(a, a, 18, 16.5, z, z - 0.5), half: 3.0 * half } };
      }
      case "hard":
      case "slash": {
        const x = MID_X + side * (kind === "hard" ? 48 : 44), z = kind === "hard" ? 16 : 12;
        const ds = kind === "hard" ? [-24, -14, -6, 4, 14] : [-32, -22, -14, 14, 24], like = clamp(key.y + (kind === "hard" ? (alt ? -14 : -6) : alt ? -22 : 14), 8, 110);
        let y = like, least = Infinity;
        for (const d of ds) {
          const q = clamp(key.y + d, 8, 110), c = sightCost(G, x, q, z) + (more ? more(x, q, z) : 0) + Math.abs(q - like) * 0.008;
          if (c < least) { least = c; y = q; }
        }
        return { S: { ...S, eye: tripod(x, y, z), push: 0, half: H } };
      }
      default:
        return S.push ? { S: { ...S, push: 0 } } : null;
    }
  };
}

// Close shots of a catch that open with the ball already near: each looks
// for the clearest angle in its own quarter.
export function catchRig(C, G = null, { lift = 0, half = 1 } = {}) {
  if (G) return seenRig(C, G, lift, half);
  return (kind, S, ctx) => {
    const { v, key, line, turn } = ctx, alt = v >= 1 ? 1 : 0;
    if (!C) return S.push ? { S: { ...S, push: 0 } } : null;
    const pick = (a0, a1, d, z, like) => clearest(C, line + turn * a0, line + turn * a1, d, z, line + turn * like, 0.3);
    switch (kind) {
      case "iso": {
        const d = 17 + alt * 4, z = 1.8 + alt * 2.2, a = pick(0.6, 2.4, d, z, alt ? 1.9 : 1.2);
        return { S: { ...S, eye: tripod(key.x + Math.cos(a) * d, key.y + Math.sin(a) * d, z), push: 0 } };
      }
      case "headon": {
        const a = pick(0.05, 1.1, 17, 3 + alt * 2, alt ? 0.85 : 0.35), dx = Math.cos(a) * 17, dy = Math.sin(a) * 17;
        return { S: { ...S, eye: (k, p) => [p.x + dx, p.y + dy, 3 + alt * 2] } };
      }
      case "orbit": {
        const a = pick(0.6, 2.1, 16, 4.4, alt ? 1.8 : 1.0);
        return { S: { ...S, eye: drift(a - turn * 0.2, a + turn * 0.25, 16, 15, 4.6, 4.2) } };
      }
      case "hard": {
        const ys = [-22, -10, 0, 10, 22].map((d) => clamp(key.y + d, 15, 85)), x = MID_X + ctx.side * 48, like = clamp(key.y + (v - 1) * 22, 15, 85);
        let y = like, least = Infinity;
        for (const q of ys) { const c = overlap(C, x, q, 17) + Math.abs(q - like) * 0.006; if (c < least) { least = c; y = q; } }
        return { S: { ...S, eye: tripod(x, y, 17), push: 0 } };
      }
      default:
        return S.push ? { S: { ...S, push: 0 } } : null;
    }
  };
}

// On the runner before he breaks out: raised behind him or off to the side.
export function carryOnRig(kind, S, ctx) {
  const { side, v } = ctx, alt = v >= 1 ? 1 : 0;
  switch (kind) {
    case "shoulder": {
      const a = -Math.PI / 2 + side * (alt ? 0.75 : 0.4);
      return { S: { ...still(S), eye: drift(a, a + side * 0.1, 10, 9.5, 4.8, 5), half: 3.0, follow: 0.6 } };
    }
    case "chase": {
      const a = -Math.PI / 2 + side * (alt ? 0.9 : 0.5);
      return { S: { ...still(S), eye: drift(a, a, 15, 14, 8, 7.5), half: 3.3, follow: 0.6 } };
    }
    case "hard":
      return { S: { ...still(S), half: 3.1 } };
    case "skycam":
      return { S: { ...S, half: 4.0 } };
    default:
      return null;
  }
}

// A chase camera runs in a little closer behind the carrier.
export function runRig(kind, S) {
  return kind === "chase" ? { S: { ...S, half: 2.9 } } : null;
}

// Over the passer's shoulder the aim stays nearer him.
export function releaseRig(kind, S) {
  return kind === "shoulder" ? { S: { ...S, look: 0.12 } } : null;
}
