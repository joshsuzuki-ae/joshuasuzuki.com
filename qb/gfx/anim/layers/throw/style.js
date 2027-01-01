// What kind of throw this one is: how long the windup takes, how the feet
// and the off arm finish it, and the odd sidearm or off-platform shape.
// Everything follows from the call, so a queued throw keeps the shape it
// loaded in and a replay finds the same one again.
import { clamp, lerp, smooth } from "../../locomotion/math.js";

// An even spread of numbers in [0, 1) for a key and a slot.
function hash(key, i) {
  let h = Math.imul(Math.round(key * 1024) ^ Math.imul(i + 1, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const D2R = Math.PI / 180;

// Short, intermediate and deep, at the middles of their bands.
// wind: seconds from the hands parting to release. span: ankle to ankle.
// back, fwd: lean at the plant and at release (deg). side: peak side lean
// after. past: chest turn past square. follow: seconds the hand takes down.
const BANDS = [
  { at: 10, wind: 0.3, span: 0.93, base: 0.6, back: -3, fwd: 10, side: 10, past: 20, follow: 0.22, slot: 62, knee: 19, lift: 0.07 },
  { at: 22, wind: 0.32, span: 1.05, base: 0.62, back: -5, fwd: 12, side: 14, past: 35, follow: 0.24, slot: 62, knee: 20, lift: 0.09 },
  { at: 40, wind: 0.335, span: 1.1, base: 0.78, back: -12, fwd: 11, side: 20, past: 45, follow: 0.24, slot: 65, knee: 22, lift: 0.11 },
];
function band(dist) {
  const [a, b] = dist < BANDS[1].at ? [BANDS[0], BANDS[1]] : [BANDS[1], BANDS[2]];
  const x = smooth(a.at, b.at, dist), o = {};
  for (const n in a) o[n] = lerp(a[n], b[n], x);
  return o;
}
const NOMINAL = { quick: 10, drive: 22, touch: 24, deep: 42, rushed: 20, run: 20 };

// The shape of a throw known only by its style's name.
export const plainStyle = (name) => styleOf({ type: name === "touch" ? "touch" : "bullet", hit: false }, NOMINAL[name] || 22, name === "run" ? 5 : 0, name, null);

// ti: throwInfo or the queued command. name: pickThrow()'s style. key: a
// number fixed for this throw, or null for no variation. way: { along }
// his velocity toward the target, and `wide`, how far off downfield he
// throws (radians, > 0 to his left), and `runs` on a boot or a scramble.
export function styleOf(ti, dist, speed, name, key, way = null) {
  const type = ti.type || ti.throwType || "bullet";
  const r = (i, d = 0.5) => (key === null ? d : hash(key, i));
  const j = (i, a) => (r(i) - 0.5) * 2 * a;
  const B = band(dist), deep = smooth(27, 36, dist), short = 1 - smooth(12, 18, dist);
  const along = way ? way.along : 0, wide = way ? way.wide || 0 : 0;
  const plat = ti.platform || "set", press = ti.pressure || "clean";

  // How he stands as he throws.
  let how = "set";
  // Drifting back or across in the pocket, or running with it.
  const falling = along < -0.5 * speed && along < -1;
  const runs = way && way.runs;
  if (ti.hit) how = "hit";
  else if (speed > 5.2 || (runs && (name === "run" || speed > 3.8))) how = "run";
  else if ((name === "run" || speed > 3.8) && !falling && (plat !== "moving" || speed > 3.1 || along > 0.5 * speed)) how = "run";
  else if ((plat !== "set" && speed > 1.2) || speed > 3.8) how = "drift";
  else if (name === "rushed") how = "rushed";

  const S = {
    how, dist, deep,
    wind: clamp(B.wind + j(1, 0.035), 0.28, 0.36),
    span: B.span + j(2, 0.04), base: B.base,
    back: (B.back + j(3, 1.5)) * D2R, fwd: (B.fwd + j(4, 1.5)) * D2R,
    sideMax: (B.side + j(5, 1.5)) * D2R, past: (B.past + j(6, 4)) * D2R,
    follow: B.follow + j(7, 0.015), slotAt: (B.slot + j(8, 4)) * D2R,
    knee: (B.knee + j(9, 2.5)) * D2R, lift: B.lift, tilt: (19 + j(10, 2)) * D2R,
    held: 0, wide: 0, sidearm: 0, low: 0, preset: false, foot: "step", kick: 0.08, plant: -0.2 + j(11, 0.012),
  };

  // The finish, by distance.
  const f = r(12, 0.6);
  if (dist < 15) S.foot = f < 0.52 ? "drag" : f < 0.93 ? "step" : "through";
  else if (dist <= 30) S.foot = f < 0.2 ? "through" : f < 0.55 ? "drag" : "step";
  else S.foot = f < 0.8 || key === null ? "through" : f < 0.93 ? "step" : "drag";
  S.wide = r(13, dist > 30 ? 0 : 1) < (dist < 15 ? 0.2 : dist <= 30 ? 0.45 : 0.85) ? lerp(0.8, 1, deep) : 0;
  S.preset = key !== null && r(14) < (dist < 15 ? 0.5 : dist <= 30 ? 0.5 : 0.05);

  // Touch throws hold the hand up. Long ones mostly drive through.
  if (type === "touch" || (type === "lob" && dist < 30)) {
    const p = lerp(1, 0.2, smooth(26, 32, dist));
    if (r(15, 0) < p) S.held = 1;
    S.slotAt += 4 * D2R; S.fwd -= 1 * D2R;
  }
  if (type === "lob") { S.back -= 2 * D2R; S.slotAt += 3 * D2R; }
  // Now and then a deep thrower drops the ball on the way back.
  if (key !== null && dist > 30 && r(16) < 0.15) S.low = 1;

  // Sidearm: a firm ball round a body in the lane, or out to the flat.
  if (key !== null && type === "bullet" && dist > 8 && dist < 30 && how !== "hit" && !ti.throwaway) {
    let p = 0.05;
    if (press === "muddy") p += 0.3;
    if (press === "hurried") p += 0.3;
    if (how === "run" || how === "drift") p += 0.07;
    if (wide < -0.5 && dist < 20) p += 0.08;
    if (r(17) < p) {
      S.sidearm = 1; S.held = r(18) < 0.25 ? 0.6 : 0; S.low = 0;
      S.span = Math.max(S.span, 1.08); S.sideMax *= 0.25; S.tilt = 2 * D2R; S.fwd *= 0.5; S.back *= 0.4;
      S.knee += 14 * D2R; S.past = Math.max(S.past, 40 * D2R);
      if (r(19) < 0.6) S.wide = 0.9;
    }
  }

  if (how === "hit") {
    Object.assign(S, { wind: 0.25 + j(1, 0.01), span: 0.55, preset: true, foot: "stay", held: 1, wide: 0, low: 0, fwd: -2 * D2R, back: -6 * D2R, past: 12 * D2R, sideMax: 6 * D2R, knee: 28 * D2R, tilt: 12 * D2R });
  } else if (how === "rushed") {
    Object.assign(S, { wind: 0.28 + j(1, 0.01), span: Math.min(S.span, 0.8), foot: "drag", fwd: Math.min(S.fwd, 3 * D2R), back: -9 * D2R, past: 22 * D2R, knee: 27 * D2R, preset: true });
    S.slotAt -= 10 * D2R;
  } else if (how === "run") {
    Object.assign(S, { wind: 0.26 + j(1, 0.01), slotAt: (40 + j(8, 4)) * D2R, preset: false, low: 0, held: 0, past: 28 * D2R, tilt: 14 * D2R, foot: "step",
      back: Math.max(S.back, -4 * D2R), fwd: Math.min(S.fwd, 9 * D2R), sideMax: Math.min(S.sideMax, 12 * D2R) });
  } else if (how === "drift") {
    Object.assign(S, { span: 0.7, slotAt: (42 + j(8, 4)) * D2R, preset: false, low: 0, held: 0, wide: 1, foot: "through", fwd: 4 * D2R, back: -10 * D2R, past: 38 * D2R, tilt: 15 * D2R, knee: 26 * D2R });
  }

  S.kick = S.foot === "through" ? lerp(0.16, 0.27, deep) + j(20, 0.02) : S.foot === "step" ? lerp(0.06, 0.1, 1 - short) : 0.02;
  if (S.foot === "through" && how === "set") S.past = Math.max(S.past, 38 * D2R);
  return S;
}

// A number fixed for one throw.
export function keyOf(ti, seed = 0) {
  const t = ti.commandT ?? ti.t0 ?? ti.t ?? 0, id = String(ti.targetId ?? ti.id ?? "");
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 9973;
  return (Math.round(t * 60) % 4096) + (seed % 97) * 4096 + (h % 1024) * 0.0009765625;
}
