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
import { unit, sub, mix, along as alongBy, dot, cross, length, clamp, smooth, square, turn, swing, blendPose, spiralNose, SPIRALS, pose as poseOf } from "../../gfx/football/flight.js";
import { profile, slope } from "../../gfx/football/shape.js";
import { GRAVITY } from "../sim/field.js";
import { ballHeightAt } from "../sim/ball.js";
import { releaseLag, isFlip, ballHolder } from "./motion.js";
import { scrambling, freeRunner, freeSince } from "./free-animation.js";
import { snapDuration, SNAP_TIME } from "./ball.js";
import { basePose } from "./rig.js";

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
  length: 0.225, // the ball as drawn in a 66 degree view
  arm: 0.8, // the share of full size the arms are drawn at
  long: 1.45, // and how much longer they are drawn
  give: 0.1, // the catch gives back toward the chest
  found: 0.38, // the laces are found after a shotgun catch
  seat: 0.16, // under center: the ball reaches the belly
  risen: 0.56, // and is up in the carry
  wind: 0.24, // the whole windup
  unwind: 0.22,
  tuck: 0.25,
  follow: 0.28, // the follow-through after release
  away: 0.5, // the arms have left the picture
  handBack: 0.2, // handing over to the body's own arms
};

// A hand on the ball. s, th: where its knuckles lie. tilt: degrees the
// fingers lean toward the tail. lift: how far the heel of the hand stands
// off the ball. off: air under the knuckles. curl, spread, thumb: fingers.
// elbow: the way the elbow points.
const grip = (s, th, tilt, o = {}) => ({ s, th, tilt, lift: 0.22, roll: 0.1, off: 0, curl: 0.5, spread: 1, thumb: 0.5, open: 0.8, elbow: [0.5, -0.1, -1], ...o });
const ELBOW_R = [0.6, -0.2, -1], ELBOW_L = [-0.6, -0.2, -1];

// The throwing grip: knuckles on the upper outer side, ring and little
// fingers across the laces.
export const THROW = grip(-0.3, 52, 14, { curl: 0.55, spread: 1.1, thumb: 0.6, open: 1, lift: 0.3, roll: 0.15, elbow: ELBOW_R });
// The guide hand opposite, lighter, its fingers short of the laces.
export const GUIDE = grip(-0.02, 262, 40, { curl: 0.4, spread: 1.5, thumb: 0.5, open: 0.6, lift: 0.3, roll: 0.15, elbow: ELBOW_L });

// at: [across, up, depth], across and up as shares of the half width and
// half height of the picture. tall: the same in an upright picture.
function pose(at, tall, nose, lace, R = THROW, L = GUIDE) {
  const o = poseOf(nose, lace);
  return { at, tall, nose: o.nose, lace: o.lace, R, L };
}

const CATCH_R = grip(-0.45, 105, -55, { curl: 0.32, spread: 1.5, thumb: 0.2, lift: 0.3, elbow: [0.7, 0, -1] });
const CATCH_L = grip(-0.45, 255, -55, { curl: 0.32, spread: 1.5, thumb: 0.2, lift: 0.3, elbow: [-0.7, 0, -1] });

export const POSES = {
  // Tail up and leaning a little back, laces away and to the right.
  carry: pose([0.25, -0.8, 0.5], [0.28, -0.6, 0.5], [0.1, 0.32, -0.94], [0.72, 0.66, 0.3]),
  // The shotgun catch: end on, the far tip to become the nose.
  catch: pose([0.06, -0.68, 0.56], [0.08, -0.54, 0.56], [0.05, 0.95, -0.3], [0.05, 0.3, 0.95], CATCH_R, CATCH_L),
  give: pose([0.12, -0.76, 0.49], [0.14, -0.62, 0.49], [0.08, 0.82, -0.57], [0.35, 0.5, 0.8],
    grip(-0.4, 90, -30, { curl: 0.45, spread: 1.3, thumb: 0.4, elbow: [0.65, -0.1, -1] }),
    grip(-0.36, 255, -28, { curl: 0.38, spread: 1.4, thumb: 0.35, elbow: [-0.65, -0.05, -1] })),
  // Under center: right hand on top palm down, left hand folded under.
  take: pose([0.05, -0.8, 0.54], [0.05, -0.68, 0.54], [0.45, 0.88, -0.12], [0.2, 0.05, 1],
    grip(-0.2, 25, -55, { curl: 0.5, spread: 1.4, thumb: 0.4, open: 0.6, elbow: [0.9, -0.2, -0.8] }),
    grip(-0.1, 225, -50, { curl: 0.5, spread: 1.3, thumb: 0.4, open: 0.6, elbow: [-0.9, -0.2, -1] })),
  seat: pose([0.14, -0.88, 0.47], [0.16, -0.74, 0.47], [0.25, 0.78, -0.57], [0.55, 0.45, 0.7],
    grip(-0.25, 42, -20, { curl: 0.5, spread: 1.2, thumb: 0.45, elbow: [0.7, -0.2, -1] }),
    grip(-0.14, 238, -15, { curl: 0.42, spread: 1.3, thumb: 0.4, elbow: [-0.7, -0.2, -1] })),
  // Play-action: both hands reach the ball out low.
  fake: pose([0.05, -0.78, 0.62], [0.05, -0.7, 0.62], [0.15, 0.9, -0.4], [0.7, 0.25, 0.65],
    grip(-0.3, 75, -15, { curl: 0.5, spread: 1.2, thumb: 0.5, elbow: [0.6, 0, -1] }),
    grip(-0.25, 255, -15, { curl: 0.4, spread: 1.3, thumb: 0.4, elbow: [-0.6, 0, -1] })),
  // Both hands bring it right, up and back, the nose kicking back.
  load: pose([0.4, -0.68, 0.46], [0.4, -0.52, 0.46], [0.22, 0.12, -0.97], [0.8, 0.58, 0.25],
    { ...THROW, elbow: [0.8, -0.1, -0.8] }, { ...GUIDE, elbow: [-0.4, -0.1, -1] }),
  // Parted: the nose comes round toward the target.
  part: pose([0.5, -0.54, 0.47], [0.48, -0.42, 0.47], [0.15, 0.6, -0.78], [0.97, 0.1, 0.25], { ...THROW, tilt: -5, elbow: [0.7, 0, -1] }),
  // Cocked beside the head, the hand behind and under, nose toward the target.
  cock: pose([0.58, -0.4, 0.48], [0.52, -0.3, 0.48], [0.1, 0.98, 0.15], [0.95, -0.05, 0.15], { ...THROW, s: -0.38, tilt: -38, elbow: [0.4, 0.1, -1] }),
  // High and tight: top tip up, right hand over it, forearm outside.
  tuck: pose([0.4, -0.86, 0.46], [0.42, -0.68, 0.46], [0.3, -0.4, -0.86], [0.8, -0.45, 0.5],
    grip(-0.68, 0, 82, { curl: 0.85, spread: 1.3, thumb: 0.6, lift: -0.12, off: 0.004, elbow: [0.6, -0.3, -1] })),
};
// Where the ball leaves the hand.
const RELEASE = { bullet: [[0.48, -0.02, 0.56], [0.45, 0.0, 0.56]], touch: [[0.47, 0.04, 0.56], [0.43, 0.05, 0.56]], lob: [[0.45, 0.12, 0.55], [0.4, 0.1, 0.55]] };

// Where the arms hang from in this frame.
const SHOULDERS = [[-0.15, 0.02, -0.3], [0.24, -0.08, -0.3]];

const KEYS = ["s", "th", "tilt", "lift", "roll", "off", "curl", "spread", "thumb", "open"];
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
const shifted = (p, dx, dy, dz = 0) => ({ ...p, at: [p.at[0] + dx, p.at[1] + dy, p.at[2] + dz], tall: [p.tall[0] + dx * 1.2, p.tall[1] + dy * 0.6, p.tall[2] + dz] });
const turned = (p, axis, a) => (a ? { ...p, nose: turn(p.nose, axis, a), lace: turn(p.lace, axis, a) } : p);

// The radius of the shell at `s` on a ball `L` long.
export const shell = (s, L) => profile(clamp(s, -1, 1) * 0.5) * L;
// How far outside the shell a point lies (negative inside).
export function offShell(pt, at, o, L) {
  const d = sub(pt, at);
  const y = dot(d, o.nose);
  const r = length(alongBy(d, o.nose, -y));
  const s = y / (L * 0.5);
  const over = Math.abs(y) - L * 0.5;
  if (over >= 0) return Math.hypot(over, r);
  const k = slope(s * 0.5);
  const d0 = (r - shell(s, L)) / Math.hypot(1, k);
  return d0 > 0 ? Math.min(d0, Math.hypot(over, r)) : d0;
}

// The frame of a camera. view: { at, f, r, u, half, aspect }.
export function frameOf(view) {
  const y = alongBy(mul(view.f, CR), view.u, SR);
  const z = alongBy(mul(view.u, CR), view.f, -SR);
  const tall = clamp((1.25 - view.aspect) / 0.7);
  const zoom = clamp(view.half / WIDE, 0.8, 2);
  return { at: view.at, x: view.r, y, z, half: view.half, wide: view.half * view.aspect, tall, zoom };
}
const dirOut = (F, v) => [0, 1, 2].map((i) => F.x[i] * v[0] + F.y[i] * v[1] + F.z[i] * v[2]);
const out = (F, v) => add(F.at, dirOut(F, v));
const dirIn = (F, v) => [dot(v, F.x), dot(v, F.y), dot(v, F.z)];
const into = (F, v) => dirIn(F, sub(v, F.at));

// A place in the picture, in the frame.
function place(F, at, tall = at) {
  const a = F.tall > 0 ? mix(at, tall, F.tall) : at;
  const d = a[2];
  const cx = a[0] * F.wide * d, cy = a[1] * F.half * d;
  return [cx, d * CR + cy * SR, cy * CR - d * SR];
}
// In a wider view everything is drawn a little larger.
const sizeIn = (F) => lerp(1 + 0.5 * (F.zoom - 1), 1.15, F.tall);

// A hand on the ball. H: { wrist, finger, skin } of the drawn hand, wrist
// being from the wrist to the knuckles. The hand's `at` is its knuckles.
export function onBall(c, o, L, g, side, H) {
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
  return { at, along, face, curl: g.curl, spread: g.spread, thumb: g.thumb, open: g.open, elbow: g.elbow, on: 1 - clamp((g.off - 0.005) / 0.03) };
}
function free(at, along, face, elbow, curl = 0.3, spread = 0.8, thumb = 0.3) {
  const a = unit(along);
  return { at, along: a, face: square(a, unit(face)), curl, spread, thumb, open: 0.3, elbow, on: 0 };
}
function mixHand(a, b, k) {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const along = swing(a.along, b.along, k);
  return { at: mix(a.at, b.at, k), along, face: square(along, mix(a.face, b.face, k)), curl: lerp(a.curl, b.curl, k), spread: lerp(a.spread, b.spread, k), thumb: lerp(a.thumb, b.thumb, k), open: lerp(a.open, b.open, k), elbow: mix(a.elbow, b.elbow, k), on: lerp(a.on, b.on, k) * (1 - clamp(k * 3)) };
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
// Whether the play has him riding the mesh with a back.
function meshes(s, t) {
  const d = s.drop;
  if (!d || !d.mesh || !(d.rpo || d.option)) return false;
  if (d.run) return true;
  if (d.shovel) return t < d.shovel;
  return t < d.mesh && !(s.qbPulled && !s.tape) && !s.throwQueue;
}

// What he is doing with the ball `lead` seconds past the state's clock.
// kind: snap, catch, take, fake, drop, pocket, scramble, run, windup,
// throw. null: the body's own arms show.
export function holdPhase(s, lead = 0, kind = "") {
  const qb = s && s.qb, b = s && s.ball;
  if (!qb || !b || !s.drop || s.phase === "presnap" || s.phase === "dead") return null;
  if (kind === "ride" || kind === "flip" || kind === "down") return null;
  const t = (s.t || 0) + lead;
  const ti = s.throwInfo;
  if (b.state === "air") {
    if (!ti || !b.T || !b.from || !b.target || isFlip(s) || !Number.isFinite(b.releaseT)) return null;
    const since = Math.max(0, t - b.releaseT), lag = releaseLag(b);
    if (since > lag + HOLD.away + HOLD.handBack) return null;
    return { kind: "throw", t, since, lag };
  }
  if (s.phase !== "live" || b.state !== "held" || (s.carrier && s.carrier !== qb.id)) return null;
  if (s.byId && ballHolder(s) !== qb) return null;
  const T = snapDuration(s), under = T <= SNAP_TIME.center;
  const d = s.drop;
  if (d.run && d.mesh) return null;
  if (t < T) return { kind: under ? "take" : "snap", t, since: t, T, under, flying: true };
  const held = t - T;
  const ran = ranAt(s, t);
  if (ran !== null) return { kind: "run", t, since: ran < 0 ? null : t - ran, held, T, under };
  if (d.run) return { kind: "run", t, since: held, held, T, under };
  if (meshes(s, t) && held > 0.1) return null;
  const q = s.throwQueue;
  if (q && (d.shovel || isShovel(s, q.id))) return null;
  const base = { t, held, T, under };
  if (q) return { ...base, kind: "windup", since: Math.max(0, t - (q.t0 ?? t)) };
  if (held < (under ? HOLD.risen : HOLD.found)) return { ...base, kind: under ? "take" : "catch", since: held };
  const left = leftAt(s, t);
  if (left !== null) return { ...base, kind: "scramble", since: t - left };
  if (d.fake && t < d.fake + 0.3) return { ...base, kind: "fake", since: t };
  if (t < (d.setTime || 0)) return { ...base, kind: "drop", since: held };
  return { ...base, kind: "pocket", since: t - (d.setTime || 0) };
}

// ------------------------------------------------------------ the poses

// The carry with both hands, at `t`, before any windup or tuck.
function carryAt(s, t, T, under, mv) {
  const d = s.drop, held = t - T;
  const set = d.setTime || 1.2;
  // Steps: about three a second.
  const step = t * Math.PI * 3.1;
  const dropping = span(t, T, T + 0.3) * (1 - span(t, set - 0.15, set + 0.2));
  const left = leftAt(s, t);
  const moving = smooth((mv.speed - 1.2) / 3.5);
  const loose = left !== null ? span(t, left, left + 0.3) : d.boot ? dropping : 0;
  const live = Math.max(dropping * 0.8, moving * (left !== null || t > set ? 1 : 0.6));
  const side = clamp(mv.side / 6, -1, 1) * Math.max(loose, moving * 0.6);
  let p = shifted(POSES.carry,
    0.035 * Math.sin(step) * live + 0.1 * side + 0.03 * dropping,
    -0.05 * dropping - 0.035 * Math.abs(Math.cos(step)) * live + 0.03 * loose * moving,
    -0.02 * loose);
  p = turned(p, [0, 0, 1], -0.35 * side - 0.12 * dropping);
  p = turned(p, [0, 1, 0], 0.05 * Math.sin(step) * live);
  if (d.fake && !d.mesh) {
    const end = Math.max(d.fake, T + 0.4);
    const k = span(t, T + 0.02, T + 0.3) * (1 - span(t, end - 0.05, end + 0.3));
    if (k > 0) {
      const rb = s.byRole && s.byRole.rb;
      const way = rb && rb.home && s.qbStart ? clamp((rb.home.x - s.qbStart.x) / 2, -1, 1) : 0;
      p = mixPose(p, shifted(POSES.fake, 0.3 * way, 0), k);
    }
  }
  if (under) {
    const rise = d.fake ? 0.3 : HOLD.risen;
    if (held < HOLD.seat) return mixPose(POSES.take, POSES.seat, span(held, 0, HOLD.seat));
    return mixPose(POSES.seat, p, span(held, HOLD.seat, rise));
  }
  if (held < HOLD.give) return mixPose(POSES.catch, POSES.give, 1 - (1 - clamp(held / HOLD.give)) ** 2);
  return mixPose(POSES.give, p, span(held, HOLD.give * 0.8, HOLD.found));
}

// The windup from `p`, w from 0 to 1.
function windAt(p, w, lob) {
  const cock = lob ? shifted(POSES.cock, 0, 0.08) : POSES.cock;
  if (w <= 0) return p;
  if (w < 0.45) return mixPose(p, POSES.load, span(w, 0, 0.45));
  if (w < 0.72) return mixPose(POSES.load, POSES.part, (w - 0.45) / 0.27);
  return mixPose(POSES.part, cock, 1 - (1 - clamp((w - 0.72) / 0.28)) ** 2);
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
export function reachArm(sh, wrist, la, lb, hint) {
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

// One per scene. begin() once a frame, then the body calls fit().
export function createHelmetHold() {
  const M = { of: null, t: -1, wind: 0, lob: 0, w: 0, side: 0, speed: 0, ran: null, from: null, shot: null, last: null, was: "" };
  const hold = { tag: "", fit, ball: null, arms: null, w: 0, gap: (pt) => offShell(pt, hold.ball.at, hold.ball.pose, hold.ball.size) };
  let now = null;

  function reset(of) {
    Object.assign(M, { of, t: -1, wind: 0, lob: 0, w: 0, side: 0, speed: 0, ran: null, from: null, shot: null, last: null, was: "" });
  }

  // ctx: the scene's. lens: { view(eye), windup }. Returns the hold to put
  // on his item, or null.
  function begin(ctx, lens, kind, { cut = false, standIn = false } = {}) {
    now = null;
    hold.ball = hold.arms = null;
    hold.tag = "";
    const s = ctx.state;
    if (!lens || ctx.driven || ctx.huddle || !s || !s.qb || ctx.eyes !== s.qb.id) { M.of = null; return null; }
    const lead = ctx.lead || 0;
    const t = (s.t || 0) + lead;
    const of = s.offense || s;
    const fresh = cut || M.of !== of || t < M.t - 1e-4 || t - M.t > 0.3 || s.phase === "presnap";
    if (fresh) reset(of);
    const step = fresh ? 0 : Math.max(0, t - M.t);
    M.t = t;
    let ph = holdPhase(s, lead, kind);
    if (ph && ph.kind === "windup" && lens.windup && isShovel(s, lens.windup.id)) ph = null;
    const tape = !!s.tape || !!ctx.replay;

    // How fast and which way he moves, across the view.
    const v0 = lens.view(null);
    const vx = s.qb.vx || 0, vy = s.qb.vy || 0;
    const side = vx * v0.r[0] + vy * v0.r[1], speed = Math.hypot(vx, vy);
    const ease = fresh || tape ? 1 : 1 - Math.exp(-step * 9);
    M.side += (side - M.side) * ease;
    M.speed += (speed - M.speed) * ease;

    if (ph && ph.kind !== "throw") {
      const q = ph.kind === "windup";
      const pressing = !q && !tape && !!lens.windup && !ph.flying && ph.kind !== "run" && !isShovel(s, lens.windup.id) && !s.drop.shovel;
      if (tape) M.wind = q ? clamp(ph.since / HOLD.wind) : 0;
      else if (q || pressing) M.wind = Math.max(clamp(M.wind + step / HOLD.wind), q ? clamp(ph.since / HOLD.wind) * (fresh ? 1 : 0) : 0);
      else M.wind = clamp(M.wind - step / HOLD.unwind);
      const lob = (q && s.throwQueue.throwType === "lob") || (pressing && lens.windup.lob) ? 1 : 0;
      M.lob = fresh || tape ? lob : clamp(M.lob + (lob ? 1 : -1) * step * 5);
      if (pressing && M.wind > 0) ph = { ...ph, kind: "windup", since: M.wind * HOLD.wind };
      if (ph.kind === "run") {
        if (ph.since === null) {
          if (M.ran === null) M.ran = fresh || tape ? t - 1 : t;
          ph = { ...ph, since: t - M.ran };
        }
      } else M.ran = null;
      M.from = null;
      M.shot = null;
    } else if (ph) {
      const ti = s.throwInfo;
      if (M.shot !== ti.t || tape) {
        const seen = !fresh && !tape && M.last && M.was !== "throw";
        const queued = clamp((ti.t - (ti.commandT ?? ti.t)) / HOLD.wind);
        M.from = { wind: seen ? M.wind : queued, mv: seen ? { side: M.side, speed: M.speed } : { side, speed } };
        M.shot = ti.t;
      }
    } else {
      M.wind = 0;
      M.ran = null;
    }

    // Handing over between this hold and his own arms.
    let want = ph ? 1 : 0;
    if (ph && ph.flying) want = ph.under ? 1 : span(ph.since, 0, ph.T * 0.75);
    if (ph && ph.kind === "throw") want = 1 - span(ph.since - ph.lag, HOLD.away, HOLD.away + HOLD.handBack);
    const timed = !ph ? false : ph.flying || ph.kind === "throw";
    if (fresh || tape || standIn || (timed && !(ph.kind === "throw" && M.w < 1 && ph.since < ph.lag))) M.w = want;
    else M.w = want > M.w ? Math.min(want, M.w + step / HOLD.handBack) : Math.max(want, M.w - step / HOLD.handBack);
    if (!ph && (s.phase === "dead" || s.phase === "presnap" || kind === "down")) M.w = 0;
    if (M.w <= 0 && !ph) { M.last = null; M.was = ""; return null; }
    if (!ph && !M.last) return null;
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
    const mv = { side: M.side, speed: M.speed };
    const both = (p) => {
      const c = place(F, p.at, p.tall);
      return { c, o: { nose: p.nose, lace: p.lace }, R: onBall(c, p, L, p.R, 1, H), L: onBall(c, p, L, p.L, 0, H) };
    };
    // The guide hand left in front once the hands part.
    const guideFree = () => free(place(F, [0.08, -0.8, 0.5], [-0.1, -0.62, 0.5]), [0.35, 0.6, 0.7], [0.7, 0.5, -0.4], [-0.6, 0, -1], 0.28, 1.1, 0.3);
    const wound = (p, w, lob) => {
      const r = both(windAt(p, w, lob));
      if (w > 0.45) {
        const lc = place(F, POSES.load.at, POSES.load.tall);
        const was = onBall(lc, POSES.load, L, POSES.load.L, 0, H);
        const k = span(w, 0.45, 0.85);
        r.L = mixHand(mixHand(r.L, was, span(w, 0.45, 0.6)), guideFree(), k);
      }
      return r;
    };

    if (ph.flying) {
      const p = under ? POSES.take : POSES.catch;
      const r = both(p);
      const k = clamp(ph.since / ph.T);
      // Open hands waiting, closing as it arrives.
      const open = (under ? 0.03 : 0.05) * (1 - span(k, 0.7, 1));
      const g = (G) => ({ ...G, off: open, curl: lerp(0.12, G.curl, span(k, 0.75, 1)), spread: 1.6 });
      r.R = onBall(r.c, p, L, g(p.R), 1, H);
      r.L = onBall(r.c, p, L, g(p.L), 0, H);
      return r;
    }
    if (ph.kind === "throw") return throwAt(F, H, L, T, under, wound, guideFree);

    const p = carryAt(s, ph.t, T, under, mv);
    if (ph.kind === "run") {
      const k = span(ph.since, 0, HOLD.tuck);
      const step = ph.t * Math.PI * 3.2;
      const go = smooth((mv.speed - 1) / 4);
      const sw = Math.sin(step) * go;
      const tk = shifted(POSES.tuck, 0, 0.012 * sw);
      const r = both(mixPose(p, tk, k));
      // The free arm swings.
      const pump = free(place(F, [-0.42 + 0.05 * sw, -1.12 + 0.3 * sw, 0.42 + 0.06 * sw], [-0.55 + 0.06 * sw, -0.95 + 0.2 * sw, 0.42 + 0.06 * sw]),
        [0.35, 0.8, 0.45 + 0.3 * sw], [0.9, -0.3, -0.2], [-0.4, -0.6, -1], 0.45, 0.5, 0.5);
      r.L = mixHand(r.L, pump, k);
      return r;
    }
    return wound(p, M.wind, M.lob);
  }

  function throwAt(F, H, L, T, under, wound, guideFree) {
    const { s, ph } = now;
    const b = s.ball, ti = s.throwInfo;
    const type = RELEASE[b.type] ? b.type : "bullet";
    const lob = type === "lob" ? 1 : 0;
    const p0 = carryAt(s, b.releaseT, T, under, M.from.mv);
    const w0 = M.from.wind;
    const vel = launch(b);
    const fly = dirIn(F, spiralNose(SPIRALS[type] || SPIRALS.bullet, vel, 0, b.T - ph.lag));
    // Seen out in front of him, the nose leaves a little under its line of
    // flight and comes onto it once clear of the hand. Laces out to the
    // right, the hand under and behind.
    const nose = unit([clamp(fly[0], -0.5, 0.5) * 0.6, Math.max(0.6, fly[1]), clamp(fly[2], -0.1, 0.7) * 0.6]);
    const end = poseOf(nose, [1, 0, 0.15]);
    const rel = place(F, RELEASE[type][0], RELEASE[type][1]);
    const RG = { ...THROW, s: -0.38, tilt: -40, elbow: [0.3, 0.2, -1] };
    const tuckL = free(place(F, [-0.5, -1.5, 0.3], [-0.6, -1.4, 0.3]), [0.5, 0.6, 0.6], [0.6, -0.2, 0.6], [-0.6, -0.5, -1], 0.5, 0.6, 0.5);
    const k = clamp(ph.since / Math.max(ph.lag, 1e-3));
    // Whatever of the windup is left is done in the first part.
    const pre = 0.55 * (1 - w0);
    const start = wound(p0, w0, M.lob);
    let r;
    if (k < pre) {
      r = wound(p0, lerp(w0, 1, k / pre), M.lob);
    } else {
      const top = windAt(p0, 1, M.lob);
      const u = clamp((k - pre) / (1 - pre));
      const e = u * u * (1.6 - 0.6 * u);
      const c0 = place(F, top.at, top.tall);
      const mid = alongBy(mix(c0, rel, 0.5), [0.3, 0, 1], 0.06);
      const c = mix(mix(c0, mid, e), mix(mid, rel, e), e);
      const o = blendPose(top, end, smooth(u));
      r = { c, o, R: onBall(c, o, L, mixGrip(top.R, RG, u), 1, H), L: start.L };
    }
    r.L = mixHand(w0 > 0.45 ? start.L : mixHand(start.L, guideFree(), span(k, 0, 0.6)), tuckL, span(ph.since, ph.lag * 0.5, ph.lag + 0.18));
    r.rel = rel;
    r.end = end;
    const after = ph.since - ph.lag;
    if (after > 0) {
      const f = clamp(after / HOLD.follow);
      const e = 1 - (1 - f) ** 2;
      const R0 = onBall(rel, end, L, RG, 1, H);
      const mid = place(F, [0.4, -0.3, 0.6], [0.35, -0.25, 0.6]);
      const low = place(F, [0.0, -1.3, 0.48], [-0.1, -1.2, 0.48]);
      const at = mix(mix(R0.at, mid, e), mix(mid, low, e), e);
      // Thumb turns down, palm out.
      const fin = free(at, [-0.5, 0.8, -0.3], [0.6, 0.55, 0.5], [0.8, -0.2, -0.8], 0.3, 0.9, 0.3);
      r.R = { ...mixHand({ ...R0, curl: 0.3 }, fin, span(f, 0, 0.7)), at, on: 0 };
      const gone = span(after, HOLD.follow, HOLD.away);
      if (gone > 0) r.R = { ...r.R, at: add(r.R.at, [0.1 * gone, -0.1 * gone, -0.3 * gone]) };
      r.c = rel;
      r.o = end;
    }
    return r;
  }

  // body: { eye, shoulders: [l, r], upper, fore, wrist, finger, skin } in
  // yards at full size. Returns the arms in the world.
  function fit(body) {
    if (!now) return null;
    const F = frameOf(now.lens.view(now.standIn ? null : body.eye));
    const z = sizeIn(F);
    const L = HOLD.length * z;
    const g = HOLD.arm * z * (body.fit || 1);
    const H = { wrist: body.wrist * g, finger: body.finger * g, skin: body.skin * g };
    let r;
    if (now.ph) { r = solveHold(F, H, L); M.last = r; }
    else r = M.last;
    const long = body.long ? HOLD.long : 1;
    const la = body.upper * g * long, lb = body.fore * g * long;
    const arms = [r.L, r.R].map((h, i) => {
      const wrist = alongBy(h.at, h.along, -H.wrist);
      const root = mul(SHOULDERS[i], z);
      // The elbow swings part of the way behind the hand, so the wrist
      // bends no further than a wrist does.
      const hint = add(unit(h.elbow), mul(h.along, -0.6));
      const a = reachArm(root, wrist, la, lb, hint);
      return { sh: out(F, a.sh), elbow: out(F, a.elbow), wrist: out(F, a.wrist), at: out(F, h.at), along: dirOut(F, h.along), face: dirOut(F, h.face),
        curl: h.curl, spread: h.spread, thumb: h.thumb, open: h.open, on: h.on, reach: a.reach, drawn: length(sub(a.sh, root)) };
    });
    const o = { nose: dirOut(F, r.o.nose), lace: dirOut(F, r.o.lace) };
    const ph = now.ph;
    hold.arms = arms;
    hold.scale = g;
    hold.ball = { at: out(F, r.c), pose: o, size: L, w: now.w, kind: ph ? ph.kind : "out",
      rel: r.rel ? out(F, r.rel) : null, end: r.end ? { nose: dirOut(F, r.end.nose), lace: dirOut(F, r.end.lace) } : null };
    return hold;
  }

  // Arms alone under the camera while the game keeps his body out of sight.
  function standIn(ctx, lens, uni, build, cold) {
    const s = ctx.state;
    if (!lens || ctx.driven || ctx.replay || s.tape || ctx.huddle || !s.qb || ctx.eyes !== s.qb.id || s.phase !== "live") return null;
    if (snapDuration(s) > SNAP_TIME.center) return null;
    const v = lens.view(null);
    if (Math.hypot(v.at[0] - s.qb.x, v.at[1] - s.qb.y) > 4) return null;
    const face = Math.atan2(v.f[1], v.f[0]);
    const o = { ...basePose(), face, kind: "pocket", grip: "both", pelvisZ: 0.8, pitch: 0.3, hands: [[0.4, -0.1, 1.2], [0.4, 0.1, 1.2]] };
    return { p: s.qb, uni, cold, build, pose: o, x: v.at[0] - Math.cos(face) * 0.35, y: v.at[1] - Math.sin(face) * 0.35, v: null, headless: true, fixed: true, hideBody: false, standIn: true };
  }

  return { begin, standIn, hold };
}
