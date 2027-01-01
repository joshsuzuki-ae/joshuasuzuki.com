// How a right-handed quarterback holds the ball, seen from inside his own
// helmet in the standard renderer. It places the ball, both hands and both
// elbows for each moment of a snap in a frame fixed to the camera that is
// drawn, so hands and ball stay together whatever the camera does. The
// bodies (skinned.js, bodies.js) fit their arms to it and ball.js draws the
// ball where it says. Head, trunk and eye are left as they are.
//
// The frame: x to the right, y ahead, z up, in yards from the eye. It is
// level while the camera rests at its usual slight downward pitch.
//
// One grip holds from the carry to the release. On the ball, `s` runs from
// the tail (-1) to the nose (+1) and `th` goes round it, in degrees, from
// the laces toward nose x lace. The right hand's fingers wrap toward
// smaller `th` and the left hand's toward larger, which puts both index
// fingers nearest the tail.
import { unit, sub, mix, along as alongBy, dot, cross, length, clamp, smooth, square, turn, blendPose, spiralNose, SPIRALS, pose as poseOf } from "../../gfx/football/flight.js";
import { profile, slope } from "../../gfx/football/shape.js";
import { GRAVITY } from "../sim/field.js";
import { ballHeightAt } from "../sim/ball.js";
import { releaseLag, isFlip, ballHolder } from "./motion.js";
import { scrambling, freeRunner, freeSince } from "./free-animation.js";
import { snapDuration, SNAP_TIME } from "./ball.js";
import { waitsForRide } from "./option-mesh.js";
import { fakeSide } from "./laid-lane.js";
import { basePose } from "./rig.js";
import { weight, createGait, stepGait } from "./helmet-gait.js";
import { createOffer, keepOffer, stepOffer, acrossStill, offerOver, shouldersWith, ballTurn, windPace, swingFrom, farOff } from "./helmet-turn.js";

const RAD = Math.PI / 180;
const REST = 0.07;
const CR = Math.cos(REST), SR = Math.sin(REST);
const WIDE = 0.6494; // tan of half a 66 degree view
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const lerp = (a, b, k) => a + (b - a) * k;
const span = (t, a, b) => smooth((t - a) / (b - a));

// Sizes (yards) and times (seconds).
export const HOLD = {
  length: 0.22, // the ball as drawn in a 66 degree view
  arm: 0.78, // the share of full size the arms are drawn at
  long: 1.45, // and how much longer they are drawn
  tallArm: 1.12, // in an upright picture the arms are drawn fuller
  tallLong: 1.15, // and the forearms hardly longer
  give: 0.1, // the catch gives back toward the chest
  found: 0.38, // the laces are found after a shotgun catch
  seat: 0.16, // under center: the ball reaches the belly
  risen: 0.52, // and is up in the carry
  wind: 0.22, // the whole windup
  unwind: 0.25,
  tuck: 0.25,
  follow: 0.26, // the follow-through after release
  away: 0.5, // the arms have left the picture
  handBack: 0.2, // handing over to the body's own arms
  handOver: 0.28, // and taking over from them after the mesh
  lower: 0.2, // lowered out of the picture at the whistle
};

// A hand on the ball. s, th: where its knuckles lie. tilt: degrees the
// fingers lean toward the tail. lift: how far the heel of the hand stands
// off the ball. off: air under the knuckles. curl, spread, thumb: fingers.
// elbow: the way the elbow points. lie: how fully the forearm runs that
// way from the wrist.
const grip = (s, th, tilt, o = {}) => ({ s, th, tilt, lift: 0.22, roll: 0.1, off: 0, curl: 0.5, spread: 1, thumb: 0.5, open: 0.8, elbow: [0.5, -0.1, -1], lie: 0, ...o });
const ELBOW_R = [0.15, -0.2, -1], ELBOW_L = [-0.6, -0.2, -1];

// The throwing grip: knuckles on the upper outer side, ring and little
// fingers across the laces.
const THROW = grip(-0.36, 44, 28, { curl: 0.55, spread: 1.15, thumb: 0.6, open: 1, lift: 0.2, roll: 0.15, elbow: ELBOW_R });
// The guide hand opposite and lower, lighter, its fingers spread and
// short of the laces.
const GUIDE = grip(-0.04, 258, 18, { curl: 0.35, spread: 1.6, thumb: 0.4, open: 0.3, lift: 0.2, roll: 0.15, off: 0.005, elbow: ELBOW_L });

// at: [across, up, depth], across and up as shares of the half width and
// half height of the picture. tall: the same in an upright picture.
function pose(at, tall, nose, lace, R = THROW, L = GUIDE) {
  const o = poseOf(nose, lace);
  return { at, tall, nose: o.nose, lace: o.lace, R, L };
}
// The ball turned `deg` about its own axis inside the same two hands.
function rolled(p, deg) {
  return { ...p, lace: turn(p.lace, p.nose, deg * RAD), R: { ...p.R, th: p.R.th - deg }, L: { ...p.L, th: p.L.th - deg } };
}

const CATCH_R = grip(-0.28, 90, -52, { curl: 0.32, spread: 1.5, thumb: 0.2, open: 0.4, lift: 0.3, elbow: [0.7, 0, -1] });
const CATCH_L = grip(-0.28, 270, -52, { curl: 0.32, spread: 1.5, thumb: 0.2, open: 0.4, lift: 0.3, elbow: [-0.7, 0, -1] });

const POSES = {
  // Nearly upright, tail on top, laces away from the chest and to the right.
  carry: pose([0.2, -0.855, 0.555], [0.32, -0.62, 0.53], [0.2, 0.1, -0.97], [0.65, 0.75, 0.25]),
  // The shotgun catch: end on, thumbs together behind it, fingers up. It
  // arrives turned off the laces, which the gather finds.
  catch: rolled(pose([0.06, -0.66, 0.56], [0.26, -0.58, 0.56], [0.25, 0.9, -0.35], [0.05, 0.35, 0.93], CATCH_R, CATCH_L), -70),
  give: rolled(pose([0.12, -0.72, 0.49], [0.3, -0.64, 0.49], [0.22, 0.8, -0.56], [0.35, 0.5, 0.8],
    grip(-0.3, 78, -25, { curl: 0.45, spread: 1.3, thumb: 0.4, open: 0.6, lift: 0.25, elbow: [0.6, -0.1, -1] }),
    grip(-0.2, 270, -28, { curl: 0.38, spread: 1.6, thumb: 0.35, open: 0.4, lift: 0.25, elbow: [-0.65, -0.05, -1] })), -50),
  // Under center: right hand on top palm down, left hand folded under.
  take: pose([0.05, -0.76, 0.56], [0.24, -0.64, 0.56], [0.6, 0.6, -0.5], [0.3, 0.1, 0.95],
    grip(-0.1, 45, -30, { curl: 0.5, spread: 1.4, thumb: 0.4, open: 0.6, elbow: [0.9, -0.2, -0.8] }),
    grip(-0.25, 240, 2, { curl: 0.5, spread: 1.3, thumb: 0.4, open: 0.6, elbow: [-0.9, -0.2, -1] })),
  seat: pose([0.12, -0.88, 0.48], [0.3, -0.7, 0.48], [0.45, 0.6, -0.66], [0.55, 0.45, 0.7],
    { ...THROW, s: -0.3, th: 40, tilt: 0, elbow: [0.7, -0.2, -1] },
    { ...GUIDE, s: -0.05, th: 245, tilt: 0, spread: 1.5, elbow: [-0.7, -0.2, -1] }),
  // Play-action: both hands reach the ball out low.
  fake: pose([0.14, -0.84, 0.54], [0.3, -0.68, 0.56], [0, 0.6, -0.8], [0.75, 0.5, 0.42],
    { ...THROW, tilt: 20, elbow: [0.6, 0, -1] }, { ...GUIDE, tilt: 0, elbow: [-0.6, 0, -1] }),
  // Both hands bring it right, up and back, the nose kicking back.
  load: pose([0.42, -0.72, 0.52], [0.42, -0.58, 0.5], [0.35, -0.08, -0.93], [0.72, 0.68, 0.3],
    { ...THROW, elbow: [0.4, -0.2, -1] }, { ...GUIDE, elbow: [-0.4, -0.1, -1] }),
  // Parted and held back beside the shoulder, in the same grip.
  cock: pose([0.62, -0.62, 0.5], [0.52, -0.52, 0.49], [0.35, 0.42, -0.84], [0.93, 0.08, 0.36], { ...THROW, elbow: [0.4, -0.1, -1] }),
  // High and tight: the top tip up, forward and in, the right fingers
  // hooked over it and the forearm lying along its outside.
  tuck: pose([0.42, -0.79, 0.54], [0.34, -0.7, 0.57], [0.65, -0.45, -0.6], [1, 0, 0.3],
    grip(-0.7, 50, 100, { curl: 0.85, spread: 0.6, thumb: 1, open: -0.9, lift: -0.2, roll: 0, off: 0.003, elbow: [0.48, -0.34, -0.81], lie: 1 })),
};
// Coming over the top on the way to the release.
const OVER = poseOf([0.15, 0.9, -0.4], [0.95, 0.05, 0.35]);
// Where the ball leaves the hand, out toward the right edge.
const RELEASE = { bullet: [[0.72, 0.1, 0.56], [0.62, -0.2, 0.56]], touch: [[0.72, 0.14, 0.56], [0.62, -0.17, 0.56]], lob: [[0.74, 0.18, 0.55], [0.62, -0.14, 0.55]] };
// In the fastest part of the swing the hand turns a little about its
// knuckles, so the wrist stays natural.
const LET_GO = { ...THROW, s: -0.36, tilt: -36, elbow: [0.3, 0.2, -1] };

// Where the arms hang from in this frame.
const SHOULDERS = [[-0.15, 0.02, -0.3], [0.24, -0.08, -0.3]];
// The throwing shoulder comes up and through with the throw.
const THROWN = [0.26, 0.02, -0.24];
// The same in an upright picture, which sees further down.
const TALL_SHOULDERS = [[-0.12, -0.05, -0.55], [0.2, -0.1, -0.55]];
// And the way the throwing forearm runs there as the ball goes.
const TALL_THROWN = [0.9, -0.7, -0.75];

const KEYS = ["s", "th", "tilt", "lift", "roll", "off", "curl", "spread", "thumb", "open", "lie"];
function mixGrip(a, b, k) {
  if (a === b || k <= 0) return a;
  if (k >= 1) return b;
  const g = { elbow: mix(a.elbow, b.elbow, k) };
  for (const key of KEYS) g[key] = lerp(a[key], b[key], k);
  return g;
}
function mixPose(a, b, k) {
  if (k <= 0 || a === b) return a;
  if (k >= 1) return b;
  const o = blendPose(a, b, k);
  return { at: mix(a.at, b.at, k), tall: mix(a.tall, b.tall, k), nose: o.nose, lace: o.lace, R: mixGrip(a.R, b.R, k), L: mixGrip(a.L, b.L, k) };
}
const shifted = (p, dx, dy, dz = 0) => ({ ...p, at: [p.at[0] + dx, p.at[1] + dy, p.at[2] + dz], tall: [p.tall[0] + dx * (dx < 0 ? 0.4 : 0.8), p.tall[1] + dy * 0.6, p.tall[2] + dz] });
const turned = (p, axis, a) => (a ? { ...p, nose: turn(p.nose, axis, a), lace: turn(p.lace, axis, a) } : p);

// The radius of the shell at `s` on a ball `L` long.
const shell = (s, L) => profile(clamp(s, -1, 1) * 0.5) * L;
// The outline from the middle to a tip, looked up many times a frame.
const STEPS = 128;
const OUTLINE = new Float64Array(STEPS + 2), SQUARE = new Float64Array(STEPS + 2);
for (let i = 0; i <= STEPS + 1; i++) {
  const y = Math.min(1, i / STEPS) * 0.5;
  OUTLINE[i] = profile(y);
  SQUARE[i] = 1 / Math.hypot(1, slope(y));
}
// How far outside the shell a point lies (negative inside).
function offShell(pt, at, o, L) {
  const n = o.nose;
  const dx = pt[0] - at[0], dy = pt[1] - at[1], dz = pt[2] - at[2];
  const y = dx * n[0] + dy * n[1] + dz * n[2];
  const r = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - y * y));
  const half = L * 0.5, ay = Math.abs(y), over = ay - half;
  if (over >= 0) return Math.sqrt(over * over + r * r);
  const u = (ay / half) * STEPS, i = u | 0, f = u - i;
  const d0 = (r - (OUTLINE[i] + (OUTLINE[i + 1] - OUTLINE[i]) * f) * L) * (SQUARE[i] + (SQUARE[i + 1] - SQUARE[i]) * f);
  return d0 > 0 ? Math.min(d0, Math.sqrt(over * over + r * r)) : d0;
}

// The frame of a camera. view: { at, f, r, u, half, aspect }.
function frameOf(view) {
  const tall = clamp((1.25 - view.aspect) / 0.7);
  // Looking well down, the hold stays part of the way with the body.
  const nod = Math.asin(clamp(-view.f[2], -1, 1)) - 0.2;
  const lift = nod > 0 ? 0.12 * Math.tanh((0.9 * nod) / 0.12) * (1 - 0.5 * tall) : 0;
  const c = lift ? Math.cos(REST + lift) : CR, s = lift ? Math.sin(REST + lift) : SR;
  const y = alongBy(mul(view.f, c), view.u, s);
  const z = alongBy(mul(view.u, c), view.f, -s);
  const zoom = clamp(view.half / WIDE, 0.8, 2);
  // (An upright picture has the whole of it nearer and smaller alike.)
  return { at: view.at, x: view.r, y, z, half: view.half, wide: view.half * view.aspect, tall, zoom, near: lerp(1, 0.8, tall) };
}
const dirOut = (F, v) => [0, 1, 2].map((i) => F.x[i] * v[0] + F.y[i] * v[1] + F.z[i] * v[2]);
const out = (F, v) => add(F.at, dirOut(F, v));
const dirIn = (F, v) => [dot(v, F.x), dot(v, F.y), dot(v, F.z)];

// A place in the picture, in the frame.
function place(F, at, tall = at) {
  const a = F.tall > 0 ? mix(at, tall, F.tall) : at;
  const d = a[2] * F.near;
  const cx = a[0] * F.wide * d, cy = a[1] * F.half * d;
  return [cx, d * CR + cy * SR, cy * CR - d * SR];
}
// (In an upright picture the throwing wrist hangs a little lower.)
const upright = (F, G) => (F.tall > 0 ? { ...G, tilt: G.tilt + 14 * F.tall * (1 - (G.lie || 0)) } : G);
// In a wider view everything is drawn a little larger.
const sizeIn = (F) => lerp(1 + 0.5 * (F.zoom - 1), 0.98, F.tall) * F.near;

// A hand on the ball. H: { skin } of the drawn hand. The hand's `at` is its knuckles.
function onBall(c, o, L, g, side, H) {
  const n = o.nose, l = o.lace, p = cross(n, l);
  const th = g.th * RAD, ct = Math.cos(th), st = Math.sin(th);
  const rad = alongBy(mul(l, ct), p, st);
  const way = side ? -1 : 1;
  const tang = alongBy(mul(l, -st * way), p, ct * way);
  const k = slope(clamp(g.s, -0.98, 0.98) * 0.5);
  const nrm = unit(alongBy(rad, n, -k));
  const meridian = square(nrm, n);
  const t = g.tilt * RAD;
  const flat = alongBy(mul(tang, Math.cos(t)), meridian, -Math.sin(t));
  const along = unit(alongBy(flat, nrm, -g.lift));
  // Rolled a little so the little finger's knuckle comes down to the ball.
  const face = turn(square(along, mul(nrm, -1)), along, side ? g.roll : -g.roll);
  const at = alongBy(alongBy(alongBy(c, n, g.s * L * 0.5), rad, shell(g.s, L)), nrm, H.skin + g.off);
  return { at, along, face, curl: g.curl, spread: g.spread, thumb: g.thumb, open: g.open, elbow: g.elbow, lie: g.lie || 0, on: 1 - clamp((g.off - 0.005) / 0.03) };
}
function free(at, along, face, elbow, curl = 0.3, spread = 0.8, thumb = 0.3, open = -0.3) {
  const a = unit(along);
  return { at, along: a, face: square(a, unit(face)), curl, spread, thumb, open, elbow, on: 0 };
}
// The turn of a hand as a quaternion [x, y, z, w].
function turnOf(h) {
  const x = h.along, y = h.face, z = cross(x, y);
  const m00 = x[0], m11 = y[1], m22 = z[2], tr = m00 + m11 + m22;
  if (tr > 0) { const k = 0.5 / Math.sqrt(tr + 1); return [(y[2] - z[1]) * k, (z[0] - x[2]) * k, (x[1] - y[0]) * k, 0.25 / k]; }
  if (m00 > m11 && m00 > m22) { const k = 2 * Math.sqrt(1 + m00 - m11 - m22); return [0.25 * k, (y[0] + x[1]) / k, (z[0] + x[2]) / k, (y[2] - z[1]) / k]; }
  if (m11 > m22) { const k = 2 * Math.sqrt(1 + m11 - m00 - m22); return [(y[0] + x[1]) / k, 0.25 * k, (z[1] + y[2]) / k, (z[0] - x[2]) / k]; }
  const k = 2 * Math.sqrt(1 + m22 - m00 - m11);
  return [(z[0] + x[2]) / k, (z[1] + y[2]) / k, 0.25 * k, (x[1] - y[0]) / k];
}
// Between two hands' turns, the shortest way round.
function mixTurn(a, b, k) {
  const p = turnOf(a);
  let q = turnOf(b);
  let c = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3];
  if (c < 0) { q = q.map((v) => -v); c = -c; }
  const ang = Math.acos(Math.min(1, c)), sn = Math.sin(ang);
  const wa = sn > 1e-4 ? Math.sin((1 - k) * ang) / sn : 1 - k, wb = sn > 1e-4 ? Math.sin(k * ang) / sn : k;
  const r = p.map((v, i) => v * wa + q[i] * wb), n = Math.hypot(...r);
  const [x, y, z, w] = r.map((v) => v / n);
  return { along: [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)], face: [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)] };
}
function mixHand(a, b, k) {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const { along, face } = mixTurn(a, b, k);
  return { at: mix(a.at, b.at, k), along, face, curl: lerp(a.curl, b.curl, k), spread: lerp(a.spread, b.spread, k), thumb: lerp(a.thumb, b.thumb, k), open: lerp(a.open, b.open, k), elbow: mix(a.elbow, b.elbow, k), lie: lerp(a.lie || 0, b.lie || 0, k), on: lerp(a.on, b.on, k) * (1 - clamp(k * 3)) };
}

// ------------------------------------------------------------ the moment

const isShovel = (s, id) => !!(id && s.byId && s.byId[id] && s.byId[id].routeKey === "shovel");

// When he took off running, or null while he still looks to throw.
function ranAt(s, t) {
  if (s.optionKeep && s.scramble && t >= s.scramble.t0 - 1e-6) return s.scramble.t0;
  if (s.tucked > 0 && t >= s.tucked - 1e-6) return s.tucked;
  if (Number.isFinite(s.crossedAt)) return t >= s.crossedAt - 1e-6 ? s.crossedAt : null;
  if (freeRunner(s)) return -1;
  return null;
}
// When he left the pocket, or null.
function leftAt(s, t) {
  let at = Infinity;
  if (s.scramble && t >= s.scramble.t0 - 1e-6) at = s.scramble.t0;
  if (s.free && scrambling(s)) at = Math.min(at, freeSince(s.free));
  return Number.isFinite(at) ? at : null;
}
// Whether the play has him riding the mesh with a back. His own arms take
// the snap there, since the ball goes straight into the back's belly.
function meshes(s, t) {
  const d = s.drop;
  if (!d || !d.mesh || !(d.rpo || d.option)) return false;
  if (d.run) return true;
  if (d.shovel) return t < d.shovel;
  return t < d.mesh && !(s.qbPulled && !s.tape) && (!s.throwQueue || waitsForRide(s, s.throwQueue.t0, t));
}

// What he is doing with the ball `lead` seconds past the state's clock.
// kind: snap, catch, take, fake, drop, pocket, scramble, run, windup,
// throw. null: the body's own arms show.
function holdPhase(s, lead = 0, kind = "") {
  const qb = s && s.qb, b = s && s.ball;
  if (!qb || !b || !s.drop || s.phase === "presnap" || s.phase === "dead") return null;
  if (kind === "ride" || kind === "flip" || kind === "down") return null;
  const t = (s.t || 0) + lead;
  const ti = s.throwInfo;
  if (b.state === "air") {
    if (!ti || !b.T || !b.from || !b.target || (s.byId && isFlip(s)) || !Number.isFinite(b.releaseT)) return null;
    const since = Math.max(0, t - b.releaseT), lag = releaseLag(b);
    if (since > lag + HOLD.away + HOLD.handBack) return null;
    return { kind: "throw", t, since, lag };
  }
  if (s.phase !== "live" || b.state !== "held" || (s.carrier && s.carrier !== qb.id)) return null;
  if (s.byId && ballHolder(s) !== qb) return null;
  const T = snapDuration(s), under = T <= SNAP_TIME.center;
  const d = s.drop;
  if (meshes(s, t)) return null;
  const q = s.throwQueue;
  if (q && isShovel(s, q.id)) return null;
  if (t < T && !d.mesh) return { kind: under ? "take" : "snap", t, since: t, T, under, flying: true };
  const held = Math.max(0, t - T);
  const ran = ranAt(s, t);
  if (ran !== null) return { kind: "run", t, since: ran < 0 ? null : t - ran, held, T, under };
  const base = { t, held, T, under };
  // (A throw called before the snap arrives winds up from the catch.)
  if (q) return { ...base, kind: "windup", since: clamp(t - (waitsForRide(s, q.t0, q.t0) ? d.mesh : q.t0 ?? t), 0, held) };
  if (!d.mesh && held < (under ? HOLD.risen : HOLD.found)) return { ...base, kind: under ? "take" : "catch", since: held };
  const left = leftAt(s, t);
  if (left !== null) return { ...base, kind: "scramble", since: t - left };
  if (d.fake && t < fakeEnd(d, T) + 0.35) return { ...base, kind: "fake", since: t };
  if (t < (d.setTime || 0)) return { ...base, kind: "drop", since: held };
  return { ...base, kind: "pocket", since: t - (d.setTime || 0) };
}
// (Under center the back comes from further off and passes later.)
const fakeEnd = (d, T) => Math.max(d.fake + (T <= SNAP_TIME.center ? 0.2 : 0), T + 0.45);

// ------------------------------------------------------------ the poses

// The carry with both hands, at `t`, before any windup or tuck.
// mv: { side, gait (steps taken), step (their weight), gain (how much of
// their bob shows) }.
function carryAt(s, t, T, under, mv) {
  const d = s.drop, held = t - T;
  const set = d.setTime || 1.2;
  const left = leftAt(s, t);
  // (Out of a long drop early, the drop's lean gives way to the scramble's.)
  const out = left !== null && s.physics === 2 && !d.boot ? span(t, left, left + 0.3) : 0;
  const dropping = span(t, T, T + 0.3) * (1 - span(t, set - 0.15, set + 0.2)) * (1 - out);
  const loose = left !== null ? span(t, left, left + 0.3) : d.boot ? dropping : 0;
  const live = Math.min(1, mv.step * 1.6);
  const side = clamp(mv.side / 6, -1, 1) * Math.max(loose, 0.5 * live * (1 - dropping));
  // One bob a step and one sway a stride, both hands as one. As the head
  // dips on a footfall the ball rises a little in the picture.
  const sway = Math.sin(mv.gait * Math.PI), bob = Math.sin(mv.gait * Math.PI * 2), beat = live * mv.gain;
  let p = shifted(POSES.carry,
    0.022 * sway * beat + 0.1 * side + 0.03 * dropping,
    -0.03 * dropping + 0.02 * bob * beat + 0.04 * loose,
    -0.02 * loose);
  p = turned(p, [0, 0, 1], -0.3 * side - 0.1 * dropping);
  p = turned(p, [0, 1, 0], 0.04 * sway * beat);
  if (d.fake && !d.mesh) {
    const end = fakeEnd(d, T), bare = p;
    const k = span(t, T + 0.05, T + 0.32) * (1 - span(t, end - 0.05, end + 0.25));
    if (k > 0) {
      // Out toward the side the back comes from, or the side he opens to.
      const rb = s.byRole && s.byRole.rb;
      const off = rb && rb.home && s.qbStart ? clamp((rb.home.x - s.qbStart.x) / 1.5, -1, 1) : 0;
      const way = fakeSide(s) || (Math.abs(off) > 0.2 ? off : s.bootSide ? -s.bootSide : s.dir || 1);
      const ride = 0.04 * span(t, T + 0.3, end);
      const out = turned(shifted(POSES.fake, (way < 0 ? 0.22 + ride : 0.08 + ride) * way, 0), [0, 0, 1], -0.25 * way);
      p = mixPose(p, out, k);
    }
    // And back in to the belly before it comes up.
    const back = span(t, end, end + 0.15) * (1 - span(t, end + 0.15, end + 0.35));
    if (back > 0) p = shifted(p, 0, -0.04 * back, -0.03 * back);
    if (mv.offer) p = offerOver(mv.offer, bare, p, POSES.fake, mixPose, shifted);
  }
  if (d.mesh) return p;
  if (under) {
    const rise = d.fake ? 0.34 : HOLD.risen;
    if (held < HOLD.seat) return mixPose(POSES.take, POSES.seat, span(held, 0, HOLD.seat));
    return mixPose(POSES.seat, p, span(held, HOLD.seat, rise));
  }
  if (held < HOLD.give) return mixPose(POSES.catch, POSES.give, 1 - (1 - clamp(held / HOLD.give)) ** 2);
  const found = mv.offer ? lerp(HOLD.found, 0.34, smooth(mv.offer.own)) : HOLD.found;
  return mixPose(POSES.give, p, span(held, HOLD.give, found));
}

// The share of the windup at which the hands part.
const PART = 0.5;
// The windup from `p`, w from 0 to 1.
function windAt(p, w, lob) {
  if (w <= 0) return p;
  if (w < PART) return mixPose(p, POSES.load, smooth(w / PART) * 0.6 + (w / PART) * 0.4);
  const cock = lob ? shifted(POSES.cock, 0, 0.08 * lob) : POSES.cock;
  const k = clamp((w - PART) / (1 - PART));
  return mixPose(POSES.load, cock, k * (1.5 - 0.5 * k));
}

// The way the ball sets off.
function launch(b) {
  const dx = b.target.x - b.from.x, dy = b.target.y - b.from.y;
  const vz = Number.isFinite(b.vz0) ? b.vz0 : (ballHeightAt(b, b.T) - ballHeightAt(b, 0)) / b.T + 0.5 * GRAVITY * b.T;
  return [dx / b.T, dy / b.T, vz];
}

// ------------------------------------------------------------ the arms

// Two bones from `sh` to `wrist`, the elbow toward `hint`. A wrist out of
// reach draws the shoulder after it, so the hand is always where asked.
function reachArm(sh, wrist, la, lb, hint) {
  let d = sub(wrist, sh);
  let far = length(d);
  const most = (la + lb) * 0.94, least = Math.abs(la - lb) + 0.35 * Math.min(la, lb);
  const u = unit(d, [0, 1, 0]);
  let root = sh;
  if (far > most) { root = alongBy(wrist, u, -most); far = most; }
  else if (far < least) { root = alongBy(wrist, u, -least); far = least; }
  const a = (la * la - lb * lb + far * far) / (2 * far);
  const h = Math.sqrt(Math.max(0, la * la - a * a));
  const side = square(u, hint);
  return { sh: root, elbow: alongBy(alongBy(root, u, a), side, h), wrist, reach: far / (la + lb) };
}

// ------------------------------------------------------------ the holder

const still = () => ({ of: null, t: -1, wind: 0, lob: 0, w: 0, side: 0, gait: 0, step: 0, gain: 1, ran: null, from: null, shot: null, last: null, was: "", lowering: false, offer: null });
const moved = (M) => ({ side: M.side, gait: M.gait, step: M.step, gain: M.gain, offer: M.offer && keepOffer(M.offer) });
// Whether the whistle ended his run with the ball still in his hands.
function keptAtWhistle(s) {
  const r = s.result;
  return s.phase === "dead" && !!r && r.kind === "scramble" && !r.fumble && !r.turnover &&
    !!s.ball && s.ball.state === "held" && !!s.byId && ballHolder(s) === s.qb;
}

// One per scene. begin() once a frame, then the body calls fit().
export function createHelmetHold() {
  const M = still();
  const G = createGait();
  const hold = { tag: "", fit, ball: null, arms: null, w: 0, lower: false, gap: (pt) => offShell(pt, hold.ball.at, hold.ball.pose, hold.ball.size) };
  let now = null;

  // ctx: the scene's. lens: { view(eye), windup, bob }. Returns the hold to put
  // on his item, or null.
  function begin(ctx, lens, kind, { cut = false, standIn = false } = {}) {
    now = null;
    hold.ball = hold.arms = null;
    hold.tag = "";
    hold.lower = false;
    const s = ctx.state;
    if (!lens || ctx.driven || ctx.huddle || !s || !s.qb || ctx.eyes !== s.qb.id) { M.of = G.of = null; return null; }
    const lead = ctx.lead || 0;
    const t = (s.t || 0) + lead;
    const of = s.offense || s;
    const tape = !!s.tape || !!ctx.replay;
    // His run over, he lowers the ball out of the picture.
    const gone = ctx.deadFor || 0;
    if (s.phase === "dead" && !cut && !tape && !standIn && M.of === of && M.last && M.w >= 1 && gone < HOLD.lower &&
      (M.lowering || (M.was !== "" && M.was !== "throw" && M.was !== "snap" && Math.abs(t - M.t) < 0.1)) && keptAtWhistle(s)) {
      M.lowering = true;
      M.t = t;
      M.was = "";
      now = { s, ph: null, lens, standIn, w: 1, lower: gone / HOLD.lower };
      hold.w = 1;
      hold.lower = true;
      hold.tag = "lower";
      return hold;
    }
    const fresh = cut || M.lowering || M.of !== of || t < M.t - 1e-4 || t - M.t > 0.3 || s.phase === "presnap";
    if (fresh) Object.assign(M, still(), { of });
    const step = fresh ? 0 : Math.max(0, t - M.t);
    M.t = t;
    let ph = holdPhase(s, lead, kind);
    M.gain = Number.isFinite(lens.bob) ? clamp(lens.bob) : 1;

    // How fast and which way he moves, across the view, and his steps.
    const v0 = lens.view(null);
    const vx = s.qb.vx || 0, vy = s.qb.vy || 0, speed = Math.hypot(vx, vy);
    // Turning his head through a fake (helmet-turn.js).
    if (!M.offer && lens.headTurn && !tape && s.drop && s.drop.fake && !s.drop.mesh && s.phase === "live") {
      const T = snapDuration(s);
      M.offer = createOffer(s, lens.headTurn, T, T <= SNAP_TIME.center, t > T + 0.05, t);
    }
    if (M.offer) stepOffer(M.offer, s, lens.headTurn, v0, t, step, lead, { thrown: !ph || ph.kind === "throw", winding: !!ph && !ph.flying && (ph.kind === "windup" || !!lens.windup || M.wind > 0), running: !!ph && ph.kind === "run", left: leftAt(s, t) !== null });
    const side = M.offer ? acrossStill(M.offer, v0, vx, vy) : vx * v0.r[0] + vy * v0.r[1];
    const ahead = vx * v0.f[0] + vy * v0.f[1];
    M.side = fresh || tape ? side : M.side + (side - M.side) * (1 - Math.exp(-step * 9));
    if (tape) {
      // (A replay has no shake to keep time with: its steps go by the clock.)
      G.of = null;
      M.gait = t * 3.2;
      M.step = weight(speed, speed > 0.3 ? smooth(-ahead / speed) : 0);
    } else {
      stepGait(G, s, Math.atan2(v0.r[0], -v0.r[1]), t, !!lens.windup);
      M.gait = G.steps;
      M.step = G.load;
    }

    if (ph && ph.kind !== "throw") {
      const q = ph.kind === "windup";
      const pressing = !q && !tape && !!lens.windup && !ph.flying && ph.kind !== "run" && !isShovel(s, lens.windup.id);
      if (tape) M.wind = q ? clamp(ph.since / HOLD.wind) : 0;
      else if (q || pressing) M.wind = Math.max(clamp(M.wind + (M.offer ? windPace(M.offer, M.wind) : 1) * step / HOLD.wind), q && fresh ? clamp(ph.since / HOLD.wind) : 0);
      else M.wind = clamp(M.wind - ((M.offer ? windPace(M.offer, M.wind) : 1) * step) / HOLD.unwind);
      // (A replay knows the kind of throw only from the throw itself.)
      const type = q ? s.throwQueue.throwType ?? (s.tape && s.throwInfo ? s.throwInfo.type : null) : null;
      const lob = type === "lob" || (pressing && lens.windup.lob) ? 1 : 0;
      if (fresh || tape) M.lob = lob;
      else if (q || pressing) M.lob = clamp(M.lob + (lob ? 1 : -1) * step * 5);
      if (pressing && M.wind > 0) ph = { ...ph, kind: "windup", since: M.wind * HOLD.wind };
      if (ph.kind === "run") {
        // (Timed from when he first took off, whatever marks it later.)
        const from = ph.since !== null ? t - ph.since : fresh || tape ? t - 1 : t;
        M.ran = M.ran === null || tape ? from : Math.min(M.ran, from);
        ph = { ...ph, since: t - M.ran };
      } else M.ran = null;
      M.from = null;
      M.shot = null;
    } else if (ph) {
      const ti = s.throwInfo;
      if (M.shot !== ti.t || tape) {
        const seen = !fresh && !tape && M.last && M.was !== "throw" && M.was !== "";
        const queued = clamp((ti.t - Math.max(ti.commandT ?? ti.t, snapDuration(s))) / HOLD.wind);
        // (Thrown after all while tucking it, the swing starts from the tuck.)
        M.from = { wind: seen ? M.wind : queued, mv: moved(M), tuck: seen && M.was === "run" ? M.last : null };
        if (!seen) M.lob = s.ball.type === "lob" ? 1 : 0;
        M.shot = ti.t;
      }
    } else {
      M.wind = 0;
      M.ran = null;
    }

    // Handing over between this hold and his own arms.
    const want = !ph ? 0 : ph.kind === "throw" ? 1 - span(ph.since - ph.lag, HOLD.away, HOLD.away + HOLD.handBack) : 1;
    const timed = !!ph && (ph.flying || (ph.kind === "throw" && (M.w >= 1 || ph.since >= ph.lag)));
    if (fresh || tape || standIn || timed) M.w = want;
    // (Thrown straight out of the mesh, these hands have it before the
    // swing comes up into view.)
    else if (ph && ph.kind === "throw") M.w = Math.min(1, M.w + ((1 - M.w) * step) / Math.max(step, 0.6 * ph.lag - ph.since + step, 1e-6));
    else M.w = want > M.w ? Math.min(want, M.w + step / HOLD.handOver) : Math.max(want, M.w - step / HOLD.handBack);
    if (!ph && (s.phase === "dead" || s.phase === "presnap" || kind === "down")) M.w = 0;
    if (!ph && (M.w <= 0 || !M.last)) { M.last = null; M.was = ""; M.w = 0; return null; }
    M.was = ph ? ph.kind : "";
    now = { s, ph, lens, standIn, w: smooth(M.w) };
    hold.w = now.w;
    hold.tag = ph ? ph.kind : "out";
    return hold;
  }

  // Everything in the frame, for hands of size H.
  function solveHold(F, H, L) {
    const { s, ph } = now;
    const T = snapDuration(s), under = T <= SNAP_TIME.center;
    const both = (p) => {
      const c = place(F, p.at, p.tall);
      return { c, o: { nose: p.nose, lace: p.lace }, R: onBall(c, p, L, upright(F, p.R), 1, H), L: onBall(c, p, L, p.L, 0, H) };
    };
    // The guide hand left in front once the hands part.
    const guideFree = () => free(place(F, [-0.08, -0.86, 0.5], [-0.05, -0.72, 0.5]), [0.35, 0.7, 0.6], [0.85, 0.05, -0.5], [-0.6, 0, -1], 0.35, 0.8, 0.6);
    const wound = (p, w, lob) => {
      const r = both(windAt(p, w, lob));
      if (w > PART) {
        const lc = place(F, POSES.load.at, POSES.load.tall);
        const was = onBall(lc, POSES.load, L, POSES.load.L, 0, H);
        r.L = mixHand(was, guideFree(), clamp((w - PART) / (1 - PART)) * 0.5 + 0.5 * span(w, PART, 1));
      }
      return r;
    };

    if (ph.flying) {
      const k = clamp(ph.since / ph.T);
      // Under center it comes up from below already in his hands.
      if (under) return both(shifted(POSES.take, 0, -0.4 * (1 - k) ** 2));
      const p = POSES.catch;
      const r = both(p);
      // Open hands come up to wait for it and close as it arrives.
      const shut = span(k, 0.72, 1), rise = 1 - (1 - clamp(k / 0.6)) ** 2;
      const c = add(r.c, [0, -0.05 * (1 - rise) * (L / HOLD.length), -0.3 * (1 - rise) * (L / HOLD.length)]);
      const g = (G) => ({ ...G, off: 0.045 * (1 - shut), curl: lerp(0.12, G.curl, shut), spread: lerp(1.7, G.spread, shut) });
      r.R = onBall(c, p, L, g(upright(F, p.R)), 1, H);
      r.L = onBall(c, p, L, g(p.L), 0, H);
      return r;
    }
    if (ph.kind === "throw") return throwAt(F, H, L, T, under, wound, guideFree);

    const p = carryAt(s, ph.t, T, under, M);
    if (ph.kind === "run") {
      const k = span(ph.since, 0, HOLD.tuck);
      const sw = Math.sin(M.gait * Math.PI) * Math.min(1, M.step * 1.3);
      // (Tucking out of a windup comes straight from where that had it.)
      const q = mixPose(windAt(p, M.wind, M.lob), shifted(POSES.tuck, 0, 0.008 * sw * M.gain), k);
      const r = both(q);
      r.grip = upright(F, q.R);
      if (M.wind > PART) r.L = wound(p, M.wind, M.lob).L;
      // The free arm swings, the hand relaxed.
      const pump = free(place(F, [-0.4 + 0.06 * sw, -1.05 + 0.32 * sw, 0.44 + 0.06 * sw], [-0.22 + 0.03 * sw, -0.98 + 0.18 * sw, 0.46 + 0.05 * sw]),
        [0.35, 0.8, 0.45 + 0.3 * sw], [0.9, -0.3, -0.2], [-0.4, -0.6, -1], 0.4, 0.6, 0.4);
      r.L = mixHand(r.L, pump, k);
      if (M.offer) r.with = shouldersWith(M.offer, r.c, place(F, POSES.carry.at, POSES.carry.tall), 1 - k);
      return r;
    }
    const r = wound(p, M.wind, M.lob);
    if (M.offer) r.with = shouldersWith(M.offer, r.c, place(F, POSES.carry.at, POSES.carry.tall), 1 - span(M.wind, 0, PART));
    return r;
  }

  function throwAt(F, H, L, T, under, wound, guideFree) {
    const { s, ph } = now;
    const b = s.ball;
    const type = RELEASE[b.type] ? b.type : "bullet";
    const O = M.from.mv.offer, w0 = M.from.wind;
    const far = O && !M.from.tuck && w0 < PART ? farOff(O) * (1 - w0 / PART) : 0;
    const q0 = carryAt(s, b.releaseT, T, under, M.from.mv);
    const p0 = far > 0 ? swingFrom(q0, POSES.carry, far) : q0;
    const vel = launch(b);
    const fly = dirIn(F, spiralNose(SPIRALS[type] || SPIRALS.bullet, vel, 0, b.T - ph.lag));
    const rel = place(F, RELEASE[type][0], RELEASE[type][1]);
    // Seen out in front of him, the nose points on downfield and up, and
    // comes onto its line of flight once clear of the hand. Laces out to
    // the right, the hand under and behind.
    const nose = unit([clamp(fly[0], -0.5, 0.5) * 0.6 + 0.3 * rel[0], Math.max(0.6, fly[1]), clamp(fly[2], -0.1, 0.7) * 0.7 + 0.35]);
    const end = poseOf(nose, [1, 0, 0.5]);
    const tuckL = free(place(F, [-0.5, -1.5, 0.3], [-0.6, -1.4, 0.3]), [0.5, 0.6, 0.6], [0.6, -0.2, 0.6], [-0.6, -0.5, -1], 0.5, 0.6, 0.5);
    const k = clamp(ph.since / Math.max(ph.lag, 1e-3));
    // Whatever of the windup is left is done in the first part, and the
    // swing covers the rest of the way out to the side.
    const pre = 0.5 * (1 - w0), w1 = lerp(w0, 1, 0.6);
    const start = wound(p0, w0, M.lob);
    let r;
    let up = 0;
    let g;
    if (k < pre) {
      r = wound(p0, lerp(w0, 1, k / pre), M.lob);
      const q = windAt(p0, lerp(w0, w1, k / pre), M.lob), c = place(F, q.at, q.tall);
      r = { ...r, c, R: { ...r.R, at: add(r.R.at, sub(c, r.c)) } };
      g = upright(F, windAt(p0, lerp(w0, 1, k / pre), M.lob).R);
    } else {
      const top = windAt(p0, 1, M.lob);
      const u = clamp((k - pre) / (1 - pre));
      const e = u * (0.6 + 0.4 * u);
      const q0 = windAt(p0, w1, M.lob);
      const c0 = place(F, q0.at, q0.tall);
      const mid = alongBy(mix(c0, rel, 0.5), [1, 0, 0.3], 0.1 * (1 - F.tall));
      const c = mix(mix(c0, mid, e), mix(mid, rel, e), e);
      const o = u < 0.5 ? blendPose(top, OVER, u * 2) : blendPose(OVER, end, u * 2 - 1);
      g = mixGrip(upright(F, top.R), LET_GO, smooth(u));
      r = { c, o, R: onBall(c, o, L, g, 1, H), L: start.L };
      up = smooth(u);
    }
    const A = M.from.tuck;
    if (A && k < 1) {
      const e = smooth(k), o = blendPose(A.o, r.o, e);
      r.c = mix(A.c, r.c, e);
      r.o = { nose: o.nose, lace: o.lace };
      r.R = onBall(r.c, r.o, L, mixGrip(A.grip, g, e), 1, H);
      up *= e;
    }
    r.up = up;
    let left = null, was = null;
    if (far > 0 && k < 1) {
      was = wound(q0, w0, M.lob);
      const c = mix(add(r.c, mul(sub(was.c, start.c), 1 - k)), mix(was.c, rel, k), far);
      r.R = { ...r.R, at: add(r.R.at, sub(c, r.c)) };
      r.c = c;
      left = sub(was.c, start.c);
    }
    if (O) r.with = shouldersWith(O, far > 0 ? add(start.c, left || [0, 0, 0]) : start.c, place(F, POSES.carry.at, POSES.carry.tall), (1 - span(w0, 0, PART)) * (1 - span(k, 0, far > 0 ? 1 : Math.max(pre, 0.5))) * (A ? 0 : 1));
    const from = w0 > PART ? start.L : was ? mixHand(was.L, guideFree(), clamp(k / 0.9)) : mixHand(start.L, guideFree(), span(k, 0, 0.6));
    r.L = mixHand(from, tuckL, span(ph.since, ph.lag * 0.5, ph.lag + 0.16));
    if (A) r.L = mixHand(A.L, r.L, span(ph.since, 0, ph.lag + 0.16));
    r.rel = rel;
    r.end = end;
    const after = ph.since - ph.lag;
    if (after > 0) {
      const f = clamp(after / HOLD.follow);
      const e = 1 - (1 - f) ** 2;
      const R0 = onBall(rel, end, L, LET_GO, 1, H);
      const mid = place(F, [0.7, -0.28, 0.64], [0.62, -0.5, 0.6]);
      const low = place(F, [0.4, -1.3, 0.56], [0.45, -1.3, 0.56]);
      const at = mix(mix(R0.at, mid, e), mix(mid, low, e), e);
      // The wrist flexes and the forearm turns over: thumb down, palm out.
      const through = free(at, [-0.1, 0.8, 0.5], [-0.2, 0.5, -0.8], [0.4, -0.5, -1], 0.3, 0.9, 0.4, -0.8);
      const fin = free(at, [-0.3, 0.85, -0.45], [0.9, 0.2, -0.3], [0.4, -0.5, -1], 0.35, 0.8, 0.4, -0.8);
      const h = f < 0.3 ? mixHand({ ...R0, curl: 0.3 }, through, f / 0.3) : mixHand(through, fin, clamp((f - 0.3) / 0.4));
      r.R = { ...h, at, on: 0 };
      const gone = span(after, HOLD.follow, HOLD.away);
      if (gone > 0) r.R = { ...r.R, at: add(r.R.at, [0.1 * gone, -0.1 * gone, -0.3 * gone]) };
      r.c = rel;
      r.o = end;
    }
    // In an upright picture the hand leans partway onto the line of its
    // forearm, so the wrist bends no further than a wrist does.
    if (F.tall > 0 && up > 0) {
      const along = unit(mix(r.R.along, mul(unit(TALL_THROWN), -1), 0.4 * up * F.tall));
      r.R = { ...r.R, along, face: square(along, r.R.face) };
    }
    return r;
  }

  // body: { eye, upper, fore, wrist, skin } in yards at full size.
  // Returns the arms in the world.
  function fit(body) {
    if (!now) return null;
    const V = now.lens.view(now.standIn ? null : body.eye);
    const F = frameOf(V);
    const z = sizeIn(F);
    const L = HOLD.length * z;
    const g = HOLD.arm * z * (body.fit || 1) * lerp(1, HOLD.tallArm, F.tall);
    const H = { wrist: body.wrist * g, skin: body.skin * g };
    let r;
    if (now.ph) { r = solveHold(F, H, L); M.last = r; }
    else r = M.last;
    const long = body.long ? HOLD.long : 1;
    const la = body.upper * g * long, lb = body.fore * g * (body.long ? lerp(long, HOLD.tallLong, F.tall) : 1);
    const solved = [r.L, r.R].map((h, i) => {
      const wrist = alongBy(h.at, h.along, -H.wrist);
      const up = i ? r.up || 0 : 0;
      const home = F.tall > 0 ? mix(SHOULDERS[i], TALL_SHOULDERS[i], F.tall) : SHOULDERS[i];
      let root = mul(up ? mix(home, THROWN, up * (1 - 0.6 * F.tall)) : home, z);
      if (r.with) root = alongBy(root, r.with, 1 - F.tall);
      // The elbow swings part of the way behind the hand, so the wrist
      // bends no further than a wrist does.
      const down = F.tall > 0 ? mix(unit(h.elbow), [i ? 0 : -0.2, -0.2, -1], 0.5 * F.tall) : unit(h.elbow);
      const hint = add(down, mul(h.along, -0.45 * (1 - 0.3 * F.tall) - 0.55 * up));
      let a = reachArm(root, wrist, la, lb, hint);
      if (h.lie > 0) {
        // Tucked, the forearm lies along the outside of the ball and the
        // shoulder comes in behind it.
        const elbow = alongBy(wrist, unit(h.elbow), lb);
        const to = sub(elbow, root), far = length(to);
        const sh = alongBy(elbow, unit(to), -clamp(far, 0.6 * la, la));
        const e2 = mix(a.elbow, elbow, h.lie), s2 = mix(a.sh, sh, h.lie);
        a = { sh: s2, elbow: e2, wrist, reach: a.reach, drawn: length(sub(a.sh, root)) * (1 - h.lie) };
      }
      if (F.tall > 0) {
        // In an upright picture the forearm comes back toward him and out
        // of the lower edge, and the upper arm stays behind the eye.
        let drop = unit([clamp(-0.6 * h.along[0], -0.45, 0.45) + (i ? 0.25 : -0.15), -0.8 - 0.3 * Math.max(0, h.along[1]), -1]);
        if (h.lie > 0) drop = unit(mix(drop, unit(h.elbow), h.lie));
        // (Through the throw it leaves by the right edge.)
        if (up > 0) drop = unit(mix(drop, unit(TALL_THROWN), 0.85 * up));
        const elbow = alongBy(wrist, drop, lb);
        const sh = alongBy(elbow, unit(mix([(i ? 0.1 : -0.1), -1, -0.6], [0.6, -0.4, -0.8], h.lie || 0)), la);
        a = { sh: mix(a.sh, sh, F.tall), elbow: mix(a.elbow, elbow, F.tall), wrist, reach: lerp(a.reach, length(sub(wrist, sh)) / (la + lb), F.tall), drawn: length(sub(a.sh, root)) * (1 - F.tall) };
      }
      return { a, h, root };
    });
    // At the whistle all of it goes down together, just far enough to
    // clear the lower edge.
    let put = (v) => out(F, v);
    if (now.lower !== undefined) {
      const down = dirIn(F, mul(V.u, -1)), ahead = dirIn(F, V.f);
      let far = 0;
      const clear = (v, pad) => { far = Math.max(far, -dot(v, down) + V.half * dot(v, ahead) + pad * (1 + V.half)); };
      for (const e of [-0.5, 0, 0.5]) clear(alongBy(r.c, r.o.nose, e * L), (e ? 0.1 : 0.32) * L);
      for (const { a, h } of solved) {
        clear(alongBy(h.at, h.along, 0.45 * L), 0.12 * L);
        for (const v of [h.at, a.wrist, a.elbow, a.sh]) clear(v, 0.3 * L);
      }
      const k = now.lower, by = mul(down, far * k * (0.6 + 0.4 * k));
      put = (v) => out(F, add(v, by));
    }
    const arms = solved.map(({ a, h, root }) => ({ sh: put(a.sh), elbow: put(a.elbow), wrist: put(a.wrist), at: put(h.at), along: dirOut(F, h.along), face: dirOut(F, h.face),
      curl: h.curl, spread: h.spread, thumb: h.thumb, open: h.open, on: h.on, reach: a.reach, drawn: a.drawn ?? length(sub(a.sh, root)) }));
    const o = { nose: dirOut(F, r.o.nose), lace: dirOut(F, r.o.lace) };
    const ph = now.ph;
    hold.arms = arms;
    hold.under = put([0, -0.3, -1.2]);
    hold.scale = g;
    hold.ball = { at: put(r.c), pose: o, size: L, w: now.w, kind: ph ? ph.kind : hold.tag, lower: hold.lower,
      rel: r.rel ? out(F, r.rel) : null, end: r.end ? { nose: dirOut(F, r.end.nose), lace: dirOut(F, r.end.lace) } : null };
    if (M.offer) hold.ball.turn = ballTurn(M.offer, F.at);
    return hold;
  }

  // Arms alone under the camera while the game keeps his body out of sight
  // in live play. (Replays and the teach tape hide him throughout.)
  function standIn(ctx, lens, uni, build, cold) {
    const s = ctx.state;
    if (!lens || ctx.driven || ctx.huddle || ctx.replay || s.tape || !s.qb || ctx.eyes !== s.qb.id || s.phase !== "live") return null;
    if (snapDuration(s) > SNAP_TIME.center) return null;
    const v = lens.view(null);
    if (Math.hypot(v.at[0] - s.qb.x, v.at[1] - s.qb.y) > 4) return null;
    const face = Math.atan2(v.f[1], v.f[0]);
    const o = { ...basePose(), face, kind: "pocket", grip: "both", pelvisZ: 0.8, pitch: 0.3, hands: [[0.4, -0.1, 1.2], [0.4, 0.1, 1.2]] };
    return { p: s.qb, uni, cold, build, pose: o, x: v.at[0] - Math.cos(face) * 0.35, y: v.at[1] - Math.sin(face) * 0.35, v: null, headless: true, fixed: true, hideBody: false, standIn: true };
  }

  return { begin, standIn, hold };
}
