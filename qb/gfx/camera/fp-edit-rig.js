// Where First Person's broadcast cameras stand when they carry a thrown
// ball or open on a runner. Each keeps the name and character of the
// director's shot it stands in for; a venue may still move it after.
import { FIELD_W, MID_X, clamp, lerp, smooth } from "./geom.js";
import { clearest } from "./fp-edit-judge.js";

const tripod = (x, y, z) => () => [x, y, z];
const drift = (a0, a1, d0, d1, h0, h1, c0) => (k, c) => {
  const e = smooth(k) * 0.5 + k * 0.5, a = lerp(a0, a1, e), d = lerp(d0, d1, e), m = c0 || c;
  return [m.x + Math.cos(a) * d, m.y + Math.sin(a) * d, lerp(h0, h1, e)];
};
// The turn from `line` that puts an eye on `side` of the field.
const turnTo = (line, side) => (Math.cos(line + 1.2) * side >= 0 ? 1 : -1);

// Keeps a raised eye inside the bowl.
function inside(x, y, z) {
  return [clamp(x, -9, FIELD_W + 9), clamp(y, -19, 119), z];
}

// Cameras that carry the ball in to the man at `K`. `from` is where the
// ball is as the shot opens. `C` is who stands about him at the catch.
export function carryRig({ K, from, line, C, far }) {
  return (kind, S, ctx) => {
    const { side, v } = ctx, turn = turnTo(line, side), alt = v >= 1 ? 1 : 0;
    const pick = (a0, a1, d, z, like) => (C ? clearest(C, line + turn * a0, line + turn * a1, d, z, line + turn * like) : line + turn * like);
    switch (kind) {
      case "hard": {
        // Along the sideline, level with the catch or back toward the passer.
        const y = clamp(alt ? lerp(K.y, from.y, 0.8) - 8 : K.y + 4, 12, 88);
        return { S: { eye: tripod(MID_X + side * 48, y, 17), half: 2.5 } };
      }
      case "slash":
        return { S: { eye: tripod(MID_X + side * 46, clamp(K.y + (alt ? 40 : 24), 20, 118), 14), half: 2.7 } };
      case "chase": {
        // Up behind the passer, looking down the flight.
        const back = Math.hypot(K.x - from.x, K.y - from.y), d = clamp(back + 14, 26, 46), z = alt ? 13 : 10;
        const a = pick(2.35, 2.95, d, z, alt ? 2.45 : 2.8);
        const [x, y] = inside(K.x + Math.cos(a) * d, K.y + Math.sin(a) * d, z);
        return { S: { eye: (k) => [lerp(x, K.x, 0.12 * k), lerp(y, K.y, 0.12 * k), z - k], half: 2.8 } };
      }
      case "headon": {
        // Beyond the catch, the ball coming toward the lens.
        const d = far ? 30 : 22, z = alt ? 9 : 6;
        const a = pick(0.15, 0.85, d, z, alt ? 0.7 : 0.35);
        const [x, y] = inside(K.x + Math.cos(a) * d, K.y + Math.sin(a) * d, z);
        return { S: { eye: (k) => [lerp(x, K.x, 0.08 * k), lerp(y, K.y, 0.08 * k), z], half: 2.7 } };
      }
      case "iso": {
        const d = far ? 24 : 19, z = alt ? 5 : 3;
        const a = pick(0.8, 2.3, d, z, alt ? 1.9 : 1.3);
        return { S: { eye: tripod(K.x + Math.cos(a) * d, K.y + Math.sin(a) * d, z), half: 2.6 } };
      }
      case "skycam": {
        const back = Math.hypot(K.x - from.x, K.y - from.y), d = clamp(back + 16, 28, 50), z = 18;
        const a = pick(2.2, 2.9, d, z, alt ? 2.3 : 2.75);
        const [x, y] = inside(K.x + Math.cos(a) * d, K.y + Math.sin(a) * d, z);
        return { S: { eye: (k) => [lerp(x, K.x, 0.2 * k), lerp(y, K.y, 0.2 * k), z - 2 * k], half: 4.2 } };
      }
      case "broadcast":
        return { S: { eye: tripod(MID_X + side * 48, clamp(lerp(K.y, from.y, 0.5), 30, 70), 20), half: 4.5 } };
      case "endzone": {
        const x = clamp(lerp(from.x, K.x, 0.5) + side * (alt ? 14 : 5), 0, FIELD_W);
        return { S: { eye: tripod(x, Math.max(-13, Math.min(from.y, K.y) - 22), 11 + alt * 4), half: 4.2 } };
      }
      default:
        return null;
    }
  };
}

// Close shots of a catch that open with the ball already near: each looks
// for the clearest angle in its own quarter.
export function catchRig(C) {
  if (!C) return null;
  return (kind, S, ctx) => {
    const { side, v, key, line } = ctx, turn = turnTo(line, side), alt = v >= 1 ? 1 : 0;
    const pick = (a0, a1, d, z, like) => clearest(C, line + turn * a0, line + turn * a1, d, z, line + turn * like, 0.35);
    switch (kind) {
      case "iso": {
        const d = 17 + alt * 4, z = 1.8 + alt * 2.2, a = pick(0.7, 2.3, d, z, alt ? 1.9 : 1.2);
        return { S: { ...S, eye: tripod(key.x + Math.cos(a) * d, key.y + Math.sin(a) * d, z), push: 0 } };
      }
      case "headon": {
        const a = pick(0.1, 1.0, 17, 3 + alt * 2, alt ? 0.85 : 0.35), dx = Math.cos(a) * 17, dy = Math.sin(a) * 17;
        return { S: { ...S, eye: (k, p) => [p.x + dx, p.y + dy, 3 + alt * 2] } };
      }
      case "orbit": {
        const a = pick(0.7, 2.0, 16, 4.4, alt ? 1.8 : 1.0);
        return { S: { ...S, eye: drift(a - turn * 0.2, a + turn * 0.25, 16, 15, 4.6, 4.2) } };
      }
      case "hard":
      case "slash":
        return { S: { ...S, push: 0 } };
      default:
        return null;
    }
  };
}

// On the runner before he breaks out: raised behind him or off to the side.
export function carryOnRig(kind, S, ctx) {
  const { side, v } = ctx, alt = v >= 1 ? 1 : 0;
  switch (kind) {
    case "shoulder": {
      const a = -Math.PI / 2 + side * (alt ? 0.75 : 0.4);
      return { S: { eye: drift(a, a + side * 0.1, 10, 9.5, 4.6, 4.8), half: 3.1, follow: 0.6 } };
    }
    case "chase": {
      const a = -Math.PI / 2 + side * (alt ? 0.9 : 0.5);
      return { S: { eye: drift(a, a, 15, 14, 7.5, 7), half: 3.6, follow: 0.6 } };
    }
    case "hard":
      return { S: { ...S, half: 3.2, push: 0 } };
    case "slash":
      return { S: { ...S, half: 3.4, push: 0 } };
    case "skycam":
      return { S: { ...S, half: 4.2 } };
    default:
      return null;
  }
}

// Over the passer's shoulder the aim stays nearer him.
export function releaseRig(kind, S) {
  return kind === "shoulder" ? { S: { ...S, look: 0.12 } } : null;
}
