// Builds the layout of ball and hands for one moment.
import { add, sub, mad, mix, norm, qm, qv, qa, qs, frame, LEFT, UP } from "../../vec.js";
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { extent, gripOf, handOf, mixLayout, copyLayout, newLayout } from "./rig.js";
import { BIGGER, CARRY, CATCH, UNDER, MESH, TUCK, REST, THROWS, SHOVEL, PUSHES } from "./poses.js";
import { setGrip, mixGrip, between, byNose, NF } from "./hold.js";
import { across } from "./view.js";
import { restEdge, restAt, underEdge } from "./rest.js";

const set = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };

// The picture the layout is framed in. `tall` runs to 1 on an upright phone.
export function createFrame() {
  return { tv: 0.65, wide: 1, tilt: qa(LEFT, 0), up: [0, 1, 0], floor: [0, 1, 0], edge: [0, 1, 0], L: 0.6, size: 0.18, tall: 0, f: null };
}
export function frameFor(K, V, f, size) {
  K.tall = smooth(0.95, 0.55, V.aspect);
  K.tv = V.tv; K.wide = across(V); K.L = f.L; K.f = f; K.size = size;
  K.tilt = qa(LEFT, -V.tilt); K.up = qv(K.tilt, UP);
  // The lower edge of the picture itself.
  const a = V.pitch - Math.atan(Math.tan((V.fov * Math.PI) / 360));
  K.floor[1] = Math.cos(a); K.floor[2] = -Math.sin(a);
  restEdge(K);
  return K;
}

// A larger ball is carried further off, so it covers no more.
const depth = (K, d) => d * K.L * (1 + 0.35 * Math.max(0, K.size / BIGGER / (0.29 * K.L) - 1)) * lerp(1, 0.85, K.tall);
// A framed place in view space.
export function spot(K, s, o = [0, 0, 0], dx = 0, dy = 0, dd = 0) {
  const d = depth(K, s[2] + dd);
  const y = (s[1] + dy) * K.tv;
  const v = qv(K.tilt, [-(s[0] + dx) * K.wide * K.tv * d, y * d, d]);
  return set(o, v);
}

// A hand closed on the ball keeps its grip whatever the wrist does.
const FIRM = 1.9;
function hold(H, g, pole, curl) {
  H.on = 1; setGrip(H.g, g); H.gap = 0; H.shut = 1;
  set(H.pole, pole); H.curl = curl; H.pull = 1; H.bend = FIRM;
}
function loose(K, H, g, pole, curl, pull = 0.3) {
  H.on = 0; spot(K, g.at, H.at); set(H.fwd, g.fwd); set(H.palm, g.palm);
  set(H.pole, pole); H.curl = curl; H.pull = pull; H.bend = 0.8;
}
function trunk(o, k) { set(o.body, k.body); o.twist = k.twist; o.lean = k.lean; o.roll = k.roll; }

// On an upright screen the carry rides a little higher, clear of the
// controls along the bottom.
const lift = (K) => 0.22 * K.tall;
// There the shoulders hang lower, so the throwing elbow tucks in under
// the wrist.
const TUCKED = norm([-0.1, -1, -0.4]);

export function keyed(K, k, o, dx = 0, dy = 0, dd = 0) {
  set(o.nose, k.nose); set(o.lace, k.lace);
  let up = dy + lift(K);
  if (k.top) up -= extent(k.nose, K.up, K.size) / (depth(K, k.at[2] + dd) * K.tv);
  spot(K, k.at, o.c, dx, up, dd);
  hold(o.hands[1], k.r, K.tall > 0 && k !== TUCK ? mixDir(k.pole[1], TUCKED, K.tall) : k.pole[1], k.curl[1]);
  if (k.free) loose(K, o.hands[0], k.free, k.pole[0], k.curl[0]);
  else hold(o.hands[0], k.l, k.pole[0], k.curl[0]);
  trunk(o, k);
  // A taller picture reaches further down, so the shoulders drop.
  o.body[1] -= 0.25 * K.tall;
  return o;
}

// A damped bounce that starts `t` seconds ago.
export const bounce = (t, hz = 3, fade = 7) => (t <= 0 ? 0 : Math.exp(-fade * t) * Math.sin(2 * Math.PI * hz * t));

const A = newLayout(), Bk = newLayout(), C = newLayout(), G = {}, STILL = [0, 0];

// S: what he is doing. See eyes.js.
//   t, snap (seconds the snap flies), under, set (top of the drop),
//   stride, gait, sway[3], tuck, guard, cock, lob, rise, ride, side, lean (radians the center lies left of the view)
//   go [right, ahead] -1..1 the way he scrambles, fake (when a play fake ends)
export function carry(K, S, o) {
  const t = S.t, since = t - S.snap;
  // The drop: carried a touch lower and tighter, then set with a bounce.
  let dropping = S.set > 0 ? 1 - smooth(S.set - 0.25, S.set + 0.05, t) : 0;
  let plant = S.set > 0 ? bounce(t - S.set + 0.08, 2.6, 6.5) : 0;
  // Broken out of the drop, it ends there without the plant.
  if (S.broke >= 0 && S.set > 0) { const left = 1 - smooth(S.broke, S.broke + 0.25, t); dropping *= left; plant *= left; }
  const breath = Math.sin(t * 2.4 + S.seed) * 0.004;
  // Each footfall takes the weight and gives it back; the sway goes from
  // one foot to the other.
  const step = Math.sin(S.stride), bob = Math.sin(2 * S.stride);
  // Out of the pocket he keeps it high and ready, carried toward the
  // side he runs to: further right going right, nearer the middle going
  // left.
  const go = S.go || STILL, g = S.guard, right = go[0], ahead = go[1];
  const dx = 0.025 * step * S.gait - S.sway[0] + 0.02 * g + 0.17 * right + 0.03 * dropping;
  const dy = 0.018 * bob * S.gait + S.sway[1] + breath - 0.02 * dropping - 0.05 * plant + 0.05 * g;
  const dd = S.sway[2] - 0.03 * dropping - 0.03 * g - 0.02 * ahead;
  keyed(K, CARRY, o, dx, dy, dd);
  // Hands and ball turn as one: a little with each step, further right
  // on the drop, and round with the shoulders on the run, kept upright.
  const roll = qa([0, 0, 1], 0.035 * step * S.gait - 0.8 * S.sway[0] + 0.05 * plant - 0.05 * right);
  const nod = qm(qm(qa(UP, -(right > 0 ? 0.15 : 0.25) * right - 0.1 * dropping), roll), qa(LEFT, 0.06 * plant + 0.025 * bob * S.gait + 0.05 * ahead));
  turnHold(o, nod);
  o.twist -= 0.2 * right;

  // Catching the snap.
  if (S.under) {
    // Taken under the center and brought up from the belly already in
    // the grip, then settled at the chest. After a play fake it comes
    // up once the fake is over.
    const up = t - Math.max(S.snap + 0.6, (S.fake || 0) + 0.3);
    if (up < 0.55) {
      const low = 1 - smooth(-0.5, 0.1, up);
      keyed(K, UNDER, A, -0.08 * low, -0.3 * low + 0.015 * bob * S.gait, -0.06 * low);
      mixLayout(o, A, o, smooth(0, 0.55, up));
    }
  } else if (since < 0.7) {
    const hit = bounce(since, 3.2, 9);
    // Up in good time, so the snap flies to a settled spot. Looking
    // aside, the hands lean a little toward where it comes from.
    const come = smooth(0, S.snap * 0.6, t), lean = S.lean || 0;
    // The hands give back toward the chest, then roll the laces round
    // to the throwing fingers as the far tip drops.
    const give = smooth(0, 0.12, since);
    keyed(K, CATCH, A, -0.3 * Math.sin(lean), lerp(-0.8, 0, come) - 0.05 * hit - 0.04 * give, lerp(-0.12, 0.03, come) - 0.05 * hit - 0.1 * give);
    if (lean) turnHold(A, qa(UP, 0.5 * lean));
    // Shown open, a little apart, until the ball is nearly in.
    const open = 1 - smooth(S.snap * 0.7, S.snap * 1.0, t);
    for (let i = 0; i < 2; i++) {
      const H = A.hands[i];
      mixGrip(H.g, H.g, CATCH.shown[i], open);
      H.shut = 1 - open; H.curl = lerp(H.curl, -0.5, open);
    }
    const w = smooth(0.06, 0.46, since);
    mixLayout(o, A, o, w);
    // Brought in and up round the front.
    o.c[1] += 0.03 * K.L * Math.sin(Math.PI * w);
  }

  // Offered out to the back at the mesh, and fed on toward him as the
  // handoff nears.
  if (S.ride > 0.001) {
    const feed = S.feed || 0;
    keyed(K, MESH.right, A, (0.6 + 0.3 * feed) * S.side, -0.08 - 0.04 * feed, 0.05 + 0.1 * feed);
    const across = smooth(0.5, -0.5, S.side);
    if (across > 0) {
      const q = qs(MESH.right.B, MESH.left.B, across);
      set(A.nose, qv(q, UP)); set(A.lace, qv(q, LEFT));
    }
    turnHold(A, qa(UP, -0.15 * feed * S.side));
    A.twist = -(0.25 + 0.1 * feed) * S.side; A.lean = 0.2 + 0.05 * feed;
    mixLayout(o, o, A, S.ride);
  }

  // Tucked on the run.
  if (S.tuck > 0.001) {
    const run = S.gait, pump = Math.sin(S.stride);
    // Locked to the body.
    keyed(K, TUCK, A, 0.01 * pump * run, 0.014 * bob * run + breath, 0.006 * pump * run);
    turnHold(A, qa(LEFT, 0.03 * pump * run));
    const H = A.hands[0];
    spot(K, TUCK.free.at, H.at, 0.08 * pump * run, lift(K) + 0.16 * pump * run, 0.1 * pump * run);
    H.pull = 0.5;
    A.twist += 0.1 * pump * run;
    mixLayout(o, o, A, smooth(0, 1, S.tuck));
  }

  // Gathered for a shovel, then pushed out.
  if (S.gather > 0.001) {
    const u = S.push || 0, to = (S.aim || 0) * (0.25 + 0.2 * u), a = SHOVEL.at, b = SHOVEL.push;
    keyed(K, SHOVEL, A, to, (b[1] - a[1]) * u, (b[2] - a[2]) * u);
    turnHold(A, qa(UP, -0.5 * to));
    A.twist = -0.3 * to;
    mixLayout(o, o, A, smooth(0, 1, S.gather));
  }

  if (S.cock > 0.001) {
    cocked(K, S.lob, Bk);
    // Running left, the windup has further to come round. Running right
    // the shoulders are already open and the load is shorter.
    const wide = Math.max(0, -right), open = Math.max(0, right);
    if (wide > 0) set(Bk.c, mad(Bk.c, [-1, -0.6, 0], 0.08 * wide * K.L));
    if (open > 0) set(Bk.c, mix(Bk.c, o.c, 0.15 * open));
    const w = S.cock, e = w * w * (3 - 2 * w) * 0.5 + w * 0.5;
    mixLayout(o, o, Bk, e);
    // Both hands take it back before the off hand lets go and stays in front.
    o.hands[0].on = 1 - smooth(0.5, 1, w);
    o.c[1] += 0.04 * K.L * Math.sin(Math.PI * w);
  }
  if (S.rise < 1) sink(K, o, 1 - smooth(0, 1, S.rise));
  return o;
}

// Lowers ball and hands out of the picture.
export function sink(K, o, k) {
  const d = -1.1 * k * K.tv * K.L;
  set(o.c, mad(o.c, K.up, d));
  for (const H of o.hands) { set(H.at, mad(H.at, K.up, d)); H.pull *= 1 - k; }
  return o;
}
function turnHold(o, q) {
  set(o.nose, qv(q, o.nose)); set(o.lace, qv(q, o.lace));
}

// Tells the fingers how each hand holds the ball (players/grip.js).
export function dress(man, lay, w) {
  const D = (man.hold ||= { w: 0, big: 1, on: [0, 0], fit: [new Float64Array(NF), new Float64Array(NF)], free: [[0, 0], [0, 0]] });
  D.w = w; D.big = lerp(1, BIGGER, smooth(0, 1, w));
  for (let i = 0; i < 2; i++) {
    const H = lay.hands[i];
    D.on[i] = smooth(0.5, 0.95, H.on) * H.shut;
    D.fit[i].set(H.g.fit);
    D.free[i][0] = clamp(0.45 - H.curl, 0, 0.95);
    D.free[i][1] = 0.8 * smooth(0.3, 0.9, H.curl);
  }
  return D;
}

function cockOf(K, T, o) {
  keyed(K, T.cock, o, -0.35 * K.tall);
  const H = o.hands[0];
  setGrip(H.g, CARRY.l); H.gap = 0; H.shut = 1;
  H.at[1] += lift(K) * K.tv * K.L * 0.5;
  return o;
}
export function cocked(K, lob, o) {
  if (lob <= 0.001) return cockOf(K, THROWS.bullet, o);
  if (lob >= 0.999) return cockOf(K, THROWS.lob, o);
  cockOf(K, THROWS.bullet, o); cockOf(K, THROWS.lob, C);
  return mixLayout(o, o, C, lob);
}

// ---- The throw.
const mixDir = (a, b, t) => norm(mix(a, b, t), b);
// Turns a hand from one way to another without passing through itself.
function turnHand(H, f0, p0, f1, p1, t) {
  const q = qs(frame(norm(f0), p0), frame(norm(f1), p1), t);
  set(H.fwd, qv(q, UP)); set(H.palm, qv(q, LEFT));
}
function mixAny(a, b, t) {
  if (typeof a === "number") return lerp(a, b, t);
  if (Array.isArray(a)) return a.map((x, i) => mixAny(x, b[i], t));
  if (a.q && a.fit) return between(a, b, t);
  const o = {};
  for (const k in a) o[k] = mixAny(a[k], b[k], t);
  return o;
}
const kinds = new Map();
export function throwOf(lob) {
  const k = Math.round(clamp(lob, 0, 1) * 10);
  if (!kinds.has(k)) kinds.set(k, k === 0 ? THROWS.bullet : k === 10 ? THROWS.lob : mixAny(THROWS.bullet, THROWS.lob, k / 10));
  return kinds.get(k);
}
export const throwLength = (T) => T.after[T.after.length - 1][0];

const line = [0, 0, 1];
function released(K, T, o, aim, go) {
  const R = T.let;
  set(line, aim || norm(R.nose));
  let B = byNose(R.grip, add(line, [R.trail[0], R.trail[1], 0]), R.palm);
  // On an upright screen the forearm comes in from the side, so the hand
  // rolls a little further round the ball to meet it.
  if (K.tall > 0) B = qm(qa(qv(B, UP), -0.35 * K.tall), B);
  set(o.nose, qv(B, UP)); set(o.lace, qv(B, LEFT));
  // Thrown on the run to the left, a little lower and wider.
  const wide = Math.max(0, -go);
  spot(K, R.at, o.c, -0.2 * K.tall + 0.12 * wide, -0.25 * K.tall * R.at[1] - 0.12 * wide);
  hold(o.hands[1], R.grip, norm(R.pole), R.curl);
  loose(K, o.hands[0], T.off, REST.pole[0], 0.4, 0);
  trunk(o, R);
  set(o.hang, R.hang);
  return o;
}

const bez = (a, b, c, t) => { const u = 1 - t; return [0, 1, 2].map((i) => u * u * a[i] + 2 * u * t * b[i] + t * t * c[i]); };
// Catmull-Rom through points with times.
function path(ts, ps, t) {
  const n = ts.length;
  if (t <= ts[0]) return ps[0].slice();
  if (t >= ts[n - 1]) return ps[n - 1].slice();
  let i = 0;
  while (t > ts[i + 1]) i++;
  const h = ts[i + 1] - ts[i], u = (t - ts[i]) / h, u2 = u * u, u3 = u2 * u;
  const tan = (j, k) => {
    if (j === 0) return (ps[1][k] - ps[0][k]) / (ts[1] - ts[0]) * 1.3;
    if (j === n - 1) return 0;
    return (ps[j + 1][k] - ps[j - 1][k]) / (ts[j + 1] - ts[j - 1]);
  };
  const o = [0, 0, 0];
  for (let k = 0; k < 3; k++) o[k] = (2 * u3 - 3 * u2 + 1) * ps[i][k] + (u3 - 2 * u2 + u) * h * tan(i, k) + (-2 * u3 + 3 * u2) * ps[i + 1][k] + (u3 - u2) * h * tan(i + 1, k);
  return o;
}

const R0 = newLayout(), H0 = {}, H1 = {};
// On an upright screen the side edge is nearer than the lower one, so the
// forearm runs out that way.
// It hangs more steeply under the wrist while the ball is in hand.
function aside(K, o, s = 0) {
  o.out = K.tall;
  const k = smooth(0, 0.12, s);
  o.hang[0] += lerp(0.7, 1.2, k) * K.tall; o.hang[2] += 0.3 * (1 - k) * K.tall;
}
const REACH = [0.15, 1, 0.75, 0]; // share of the extra reach at each point after the release
const SETTLE = 0.14; // least seconds the forearm takes to settle under the wrist
// `from` is the layout the swing left; `since` seconds after the
// simulation threw; the ball leaves at `lag`. `cock` is how far back it
// was. `aim` is the way the ball flies, in view space. `go` is how fast
// he runs across it, -1 left to 1 right.
export function throwing(K, T, from, cock, since, lag, aim, o, go = 0) {
  released(K, T, R0, aim, go);
  if (since < lag) {
    const u = clamp(since / Math.max(lag, 1e-3), 0, 1);
    // Gathers speed all the way to the release.
    const e = u * (0.55 + 0.45 * u);
    mixLayout(o, from, R0, e);
    // The hand gives on the ball only in the fastest part.
    mixGrip(o.hands[1].g, from.hands[1].g, T.let.grip, smooth(0.35, 1, u));
    // Round the outside and over, less so from a full cock.
    const via = spot(K, T.over, undefined, -0.3 * K.tall, 0, 0.15 * K.tall), mid = mix(from.c, R0.c, 0.5);
    const ctl = mix(via, mad(mid, sub(via, mid), 0.6), cock);
    set(o.c, bez(from.c, ctl, R0.c, e));
    // The off hand pulls down out of the way.
    handOf(K.f, from, 0, K.size, H0);
    const Lh = o.hands[0], w = smooth(0, 1, u);
    Lh.on = 0; set(Lh.at, mix(H0.wrist, R0.hands[0].at, w * 0.8));
    turnHand(Lh, H0.fwd, H0.palm, R0.hands[0].fwd, R0.hands[0].palm, w);
    Lh.pull = lerp(from.hands[0].pull, 0, w);
    o.low = smooth(0, Math.max(lag, SETTLE), since); set(o.hang, R0.hang);
    aside(K, o);
    return o;
  }
  const s = since - lag, end = throwLength(T);
  gripOf(K.f, R0.hands[1], R0.c, R0.nose, K.size, G, R0.lace);
  const ts = [0], ps = [G.wrist];
  for (let j = 0; j < T.after.length; j++) {
    const [at, p] = T.after[j], out = REACH[j] || 0;
    ts.push(at);
    // The arm reaches on after the ball and comes down a little lower, so
    // the forearm covers less of the picture. On an upright screen it
    // keeps to its own side and drops sooner.
    const k = K.tall * smooth(0, 0.2, at), edge = K.tall * (j ? 1 : 0.5);
    ps.push(spot(K, p, undefined, (1.3 - p[0]) * 0.6 * edge + (j ? 0 : 0.12 * K.tall), (-0.3 * k - 0.06 * edge - 0.1 * out) * smooth(-1.5, 0, p[1]), (0.42 + 0.12 * K.tall) * out));
  }
  copyLayout(o, R0);
  const H = o.hands[1];
  H.on = 0; set(H.at, path(ts, ps, s));
  let i = 0;
  while (i < T.after.length - 1 && s > T.after[i][0]) i++;
  const a = i ? T.after[i - 1] : [0, null, G.fwd, G.palm], b = T.after[i], w = smooth(a[0], b[0], s);
  turnHand(H, a[2], a[3], b[2], b[3], w);
  // The wrist snaps over, fingers spread after the ball, then loosen.
  H.curl = lerp(lerp(R0.hands[1].curl, -0.4, smooth(0, 0.06, s)), 0.3, smooth(end * 0.5, end, s));
  H.bend = lerp(lerp(FIRM, T.end.bend, smooth(0, 0.08, s)), 0.8, smooth(end * 0.6, end + 0.3, s));
  // The ball's place carries on the way it was thrown for a moment, so a
  // release between two frames is still taken from here.
  set(o.c, mad(R0.c, line, Math.min(s, 0.15) * 3 * K.L));
  const k = smooth(0, end * 0.35, s), back = smooth(end * 0.6, end + 0.3, s);
  set(H.pole, mixDir(R0.hands[1].pole, norm(T.end.pole), k));
  H.pull = 1 - back;
  o.low = smooth(0, Math.max(lag, SETTLE), since) * (1 - back);
  set(o.hang, mix(R0.hang, T.end.hang, k));
  // The elbow stays out under the wrist, and toward the edge of an upright screen.
  o.hang[2] += 0.5 * k;
  aside(K, o, s);
  set(o.body, mix(mix(R0.body, T.end.body, k), [0, 0, 0], back));
  o.twist = lerp(lerp(R0.twist, T.end.twist, k), 0, back);
  o.lean = lerp(lerp(R0.lean, T.end.lean, k), 0.1, back);
  o.roll = lerp(lerp(R0.roll, T.end.roll, k), 0, back);
  const Lh = o.hands[0];
  handOf(K.f, from, 0, K.size, H1);
  const fin = smooth(0, 0.12, s);
  set(Lh.at, mix(mix(H1.wrist, R0.hands[0].at, 0.8), spot(K, T.off.down), fin));
  if (back > 0) {
    Lh.curl = lerp(Lh.curl, 0.3, back);
    settle(K, Lh, 0, back); settle(K, H, 1, back);
  }
  return o;
}

// Both hands go on after a ball pushed out of them, then drop. `shift`
// moves the path sideways. `from` is the layout the ball left.
const P0 = [{}, {}];
export const pushLength = (kind) => { const a = PUSHES[kind].after; return a[a.length - 1][0]; };
export function pushing(K, kind, from, since, shift, o) {
  const T = PUSHES[kind], end = pushLength(kind), s = Math.max(0, since);
  const k = smooth(0, 0.12, s), back = smooth(end * 0.55, end + 0.3, s);
  copyLayout(o, from);
  for (let i = 0; i < 2; i++) {
    const H = o.hands[i], g = handOf(K.f, from, i, K.size, P0[i]), sx = i ? 1 : -1;
    const flipX = (v) => (i ? v : [-v[0], v[1], v[2]]);
    const ts = [0], ps = [g.wrist];
    for (const [at, p] of T.after) {
      ts.push(at);
      const keep = 1 - smooth(0.2, end, at) * 0.6;
      ps.push(spot(K, p, undefined, sx * p[0] - p[0] + shift * keep, lift(K) * 0.6 * keep));
    }
    H.on = 0; set(H.at, path(ts, ps, s));
    let j = 0;
    while (j < T.after.length - 1 && s > T.after[j][0]) j++;
    const a = j ? T.after[j - 1] : null, b = T.after[j], w = smooth(a ? a[0] : 0, b[0], s);
    turnHand(H, a ? flipX(a[2]) : g.fwd, a ? flipX(a[3]) : g.palm, flipX(b[2]), flipX(b[3]), w);
    H.curl = lerp(lerp(from.hands[i].curl, T.curl, k), 0.3, back);
    H.pull = lerp(from.hands[i].pull, 1, k) * (1 - back); H.bend = lerp(from.hands[i].bend, 0.8, back);
    set(H.pole, mixDir(from.hands[i].pole, SHOVEL.pole[i], k));
    if (back > 0) settle(K, H, i, back);
  }
  set(o.body, mix(from.body, [0, 0, 0], back));
  o.twist = lerp(from.twist, 0, back); o.lean = lerp(lerp(from.lean, T.lean, k), 0.1, back); o.roll = lerp(from.roll, 0, back);
  return o;
}

// Eases a hand down to where it rests.
function settle(K, H, i, k) {
  const g = i ? REST.r : REST.l;
  set(H.at, mix(H.at, restAt(K, i), k));
  turnHand(H, H.fwd, H.palm, underEdge(K, g.fwd), underEdge(K, g.palm), k);
  set(H.pole, mixDir(H.pole, REST.pole[i], k));
}

// Arms at his sides after the throw, swinging a little if he moves.
export function resting(K, S, o) {
  const sw = Math.sin(S.stride) * 0.12 * S.gait;
  for (let i = 0; i < 2; i++) {
    const H = o.hands[i], g = i ? REST.r : REST.l;
    H.on = 0; restAt(K, i, i ? -sw : sw, H.at); underEdge(K, g.fwd, H.fwd); underEdge(K, g.palm, H.palm);
    set(H.pole, REST.pole[i]); H.curl = 0.3; H.pull = 0; H.bend = 0.8;
  }
  set(o.c, o.hands[1].at); set(o.nose, [0, 0, 1]); set(o.lace, [0, 1, 0]);
  set(o.body, [0, 0, 0]); o.twist = 0; o.lean = 0.1; o.roll = 0;
  return o;
}
