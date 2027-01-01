// Shapes a scramble whose speed builds and dies over several strides
// (../../free-animation.js). On snaps run on the newer physics it follows
// the acceleration he is seen to have: the gentler he gathers speed, the
// more of it applies. Earlier legs keep the stride as it was.
import { clamp, lerp, smooth, damp } from "../../locomotion/math.js";

const hyp = Math.hypot;

// How much applies at a hardest start of `peak` yd/s²: all of it for legs
// that build from a step, less for abrupt ones.
export const softness = (s, peak = 0) => (s && s.physics === 2 ? lerp(1, 0.4, smooth(11.5, 14.5, peak)) : 0);

// Reads how he is gathering or shedding speed. Z.drive, Z.brake, Z.calm
// 0..1; Z.lead: the speed he is building to.
export function readEscape(Z, C, dt, init, s) {
  const sp = hyp(Z.vx, Z.vy), v = sp / C.k;
  if (!softness(s)) { Z.soft = Z.drive = Z.brake = Z.calm = 0; Z.lead = v; return Z; }
  const ux = sp > 0.2 ? Z.vx / sp : 0, uy = sp > 0.2 ? Z.vy / sp : 0;
  const driveOf = (a) => Z.soft * smooth(1.5, 8, a) * (1 - smooth(4.5, 7, v));
  if (init) { Z.acc = Z.peak = 0; Z.soft = softness(s); Z.drive = Z.brake = Z.calm = 0; Z.pvx = Z.vx; Z.pvy = Z.vy; Z.held = 0; }
  else if (Z.pvx === undefined) {
    // Just broken out: what he has gained since the frame before.
    Z.acc = clamp((v - hyp(C.vx, C.vy) / C.k) / 0.05 + (C.ax * ux + C.ay * uy) / C.k, 0, 14);
    Z.peak = 0; Z.soft = softness(s);
    Z.drive = driveOf(Z.acc); Z.brake = Z.calm = 0; Z.pvx = Z.vx; Z.pvy = Z.vy; Z.held = 0;
  } else if ((Z.held += dt) >= 1 / 60 - 1e-4) {
    // Over no less than a tick, so that slow motion reads the same.
    const a = clamp(((Z.vx - Z.pvx) * ux + (Z.vy - Z.pvy) * uy) / Z.held / C.k, -20, 20);
    Z.acc += (a - Z.acc) * damp(0.05, Z.held);
    if (v > 2.5 && a > Z.peak) Z.peak = Math.min(a, 16);
    Z.pvx = Z.vx; Z.pvy = Z.vy; Z.held = 0;
  }
  Z.soft += (softness(s, Z.peak) - Z.soft) * damp(0.12, dt);
  const soft = Z.soft, k = init ? 1 : damp(0.07, dt);
  Z.drive += (driveOf(Z.acc) - Z.drive) * k;
  Z.brake += (soft * smooth(2, 9, -Z.acc) - Z.brake) * k;
  Z.calm += (soft * smooth(3.5, 5.5, v) * (1 - smooth(3, 8, Math.abs(Z.acc))) - Z.calm) * (init ? 1 : damp(0.15, dt));
  // Hips and stride go with the speed he is building to.
  Z.lead = v + soft * clamp(Z.acc, 0, 12) * 0.25 * (1 - smooth(5, 7, v));
  return Z;
}

// Refits the stride Z already has.
export function fitEscape(Z, C) {
  if (!Z.soft) return Z;
  const v = C.v, d = Z.drive, b = Z.brake, s = Z.soft, g = Z.g;
  // Quick, low steps out of the break; a longer, easier stride once going.
  Z.cad = Z.cad * (1 + 0.08 * d) - 0.3 * Z.calm;
  const cyc = 2 / Z.cad, reach = lerp(lerp(0.42, 0.62, smooth(2, 5, v)), 0.8, g);
  Z.duty = lerp(Z.duty, clamp(reach / Math.max(v * cyc, 1e-3), lerp(0.3, 0.25, g), 0.62), s);
  Z.dur = clamp(cyc * (1 - Z.duty) * (1 - 0.1 * d), lerp(0.21, 0.19, d), lerp(0.27, 0.34, g));
  Z.h *= 1 - 0.3 * d - 0.25 * b;
  Z.far += 0.03 * s * g;
  return Z;
}

// Lean added to what he has: into the break as he gathers speed, nearer
// upright once going, and thrown about less by a stop or a cut.
export function leanEscape(Z, C, o) {
  const k = C.k, r = Z.run, s = Z.soft;
  const along = 0.012 - 0.018 * Z.calm - 0.003 * s, push = 0.005 - 0.006 * s;
  const into = (0.06 * Z.drive) / (hyp(Z.vx, Z.vy) || 1);
  o[0] = (C.vx / k) * along * r + (C.ax / k) * push + Z.vx * into;
  o[1] = (C.vy / k) * along * r + (C.ay / k) * push + Z.vy * into;
  return o;
}
