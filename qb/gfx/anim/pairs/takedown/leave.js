// A blocker whose man has left him to make a tackle. He is often drawn
// well off the spot the simulation has him on, so he walks back to it,
// round whoever is in the tackle, and hands over to his own pose there.
import { Pose } from "../rig.js";
import { createInertia } from "../inertia.js";
import { sub, mul, len, clamp, sat, smooth, clampLen } from "../math.js";
import { createFeet } from "./feet.js";

const ROOM = 0.75; // yards kept from the men in the tackle
const TAIL = 0.2; // seconds over which the last of it fades in a replay

// `P`, `was`: as shown a step `h` ago and the step before. `B0`: his own
// pose now. `others(t)`: [[x, y], ...] of the bodies to keep off.
export function createLeave(P, was, B0, h, others) {
  const x0 = sub(P.p[1], B0.p[1]), far = Math.hypot(x0[0], x0[1]);
  const dur = clamp(0.4 + 0.35 * far, 0.45, 1.1);
  const I = createInertia(dur, { ends: true, maxLin: 4, maxV: 10, steady: {}, knees: true, soft: 0.5 });
  I.start(P, B0, { fromV: [was, P], ahead: true, h });
  const v0 = clampLen(mul(sub(P.p[1], was.p[1]), 1 / h), 3);
  const feet = createFeet(P, was, h, B0, dur - 0.1, [-x0[0], -x0[1]]);
  // Round the side he starts on.
  let side = 0, ox = 0, oy = 0, t = 0;
  const gl = far || 1, nx = x0[1] / gl, ny = -x0[0] / gl;
  const path = (B, u) => {
    const a = 1 - u * u * (3 - 2 * u), b = u * dur * (1 - u) * (1 - u);
    return [B.p[1][0] + x0[0] * a + v0[0] * b, B.p[1][1] + x0[1] * a + v0[1] * b];
  };
  // How far aside the way has to bend to clear them.
  let bend = 0;
  if (far > 0.3) {
    const list = others(dur * 0.5);
    let need = [0, 0];
    for (const q of list) {
      let least = Infinity, off = 0;
      for (let i = 1; i < 10; i++) {
        const p = path(B0, i / 10), d = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (d < least) { least = d; off = (p[0] - q[0]) * nx + (p[1] - q[1]) * ny; }
      }
      if (least > ROOM) continue;
      need[0] = Math.max(need[0], ROOM - off); need[1] = Math.max(need[1], ROOM + off);
    }
    side = need[0] <= need[1] ? 1 : -1;
    bend = Math.min(1.0, side > 0 ? need[0] : need[1]);
  }
  return {
    dur: dur + TAIL,
    get done() { return t >= dur + TAIL; },
    // Share of this pose a replay lays over his own.
    get share() { return 1 - smooth((t - dur) / TAIL); },
    get mix() { return 1 - smooth(t / dur); },
    step(B) {
      t += h;
      const out = I.apply(new Pose(B.build), B, h);
      const u = sat(t / dur), [x, y] = path(B, u);
      const w = bend * side * Math.sin(Math.PI * u) ** 2;
      ox = nx * w; oy = ny * w;
      const z = B.p[1][2] + x0[2] * (1 - smooth(u));
      const d = [x + ox - out.p[1][0], y + oy - out.p[1][1], z - out.p[1][2]];
      if (len(d) > 1e-6) { out.shift(d); out.root[2] = 0; out.p[0] = out.root.slice(); }
      if (feet.on) feet.apply(out, B, h);
      return out;
    },
  };
}
