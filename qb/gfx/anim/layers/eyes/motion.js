// Builds the layout of ball and hands for one moment.
import { add, sub, mad, mix, norm, qm, qi, qs, qv, qa, frame, LEFT, UP, FWD } from "../../vec.js";
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { extent, gripOf, handOf, mixLayout, copyLayout, newLayout } from "./rig.js";
import { REST, THROWS, SHOVEL, PUSHES } from "./poses.js";
import { across, REST_PITCH } from "./view.js";
import { HOLDS, READY, onBody, adapt, turnHold, letGo } from "./body.js";
import { GRIPS, laceFor } from "./hold.js";
import { createWeight } from "./gait.js";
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

// Keeps the shoulders under the picture's lower edge. While the hands
// trail a turn of the head that edge lies askew to them, and looking down
// or turning takes more room to spare. `k` and `room` run 0..1.
export function clearEdge(K, V, lay, k = 1, room = 1) {
  const off = wrap(V.yaw - V.face) * k, fl = K.floor;
  lay.floor = [fl[2] * Math.sin(off), fl[1], fl[2] * Math.cos(off)];
  const down = smooth(0.06, 0.18, REST_PITCH - V.pitch), trail = smooth(0.02, 0.12, Math.abs(off));
  // An upright phone has less reach to spare.
  lay.pad += k * room * lerp(1, 0.4, K.tall) * (0.08 * down + trail * (0.1 + 0.04 * down));
  return lay;
}

// A larger ball is carried further off, so it covers no more.
const depth = (K, d) => d * K.L * (1 + 0.35 * Math.max(0, K.size / (0.29 * K.L) - 1)) * lerp(1, 0.85, K.tall);
// A framed place in view space.
export function spot(K, s, o = [0, 0, 0], dx = 0, dy = 0, dd = 0) {
  const d = depth(K, s[2] + dd);
  const y = (s[1] + dy) * K.tv;
  const v = qv(K.tilt, [-(s[0] + dx) * K.wide * K.tv * d, y * d, d]);
  return set(o, v);
}

function loose(K, H, g, pole, curl, pull = 0.3) {
  H.on = 0; H.ease = 0; H.loose = 0; spot(K, g.at, H.at); set(H.fwd, g.fwd); set(H.palm, g.palm);
  set(H.pole, pole); H.curl = curl; H.pull = pull; H.bend = 0.8;
}
function trunk(o, k) { set(o.body, k.body); o.twist = k.twist; o.lean = k.lean; o.roll = k.roll; }

// On an upright screen the carry rides a little higher, clear of the
// controls along the bottom.
const lift = (K) => 0.22 * K.tall;

// A hold posed on the body (body.js) and brought into the picture.
// `more` turns the chest further.
const TO = [0, 0, 0];
export function posed(K, h, o, dx = 0, dy = 0, dd = 0, more = 0) {
  onBody(K, h, o, more);
  const v = h.view;
  let up = dy + lift(K);
  if (v.top) up -= extent(qv(v.q, o.nose), K.up, K.size) / (depth(K, v.show[2] + dd) * K.tv);
  adapt(K, h, o, spot(K, v.show, TO, dx, up, dd));
  if (v.free) { const H = o.hands[0]; spot(K, v.free.at, H.at, dx, dy + lift(K), dd); set(H.fwd, v.free.fwd); set(H.palm, v.free.palm); }
  // A taller picture reaches further down, so the shoulders drop. The
  // throwing grip is drawn in toward the middle there, so it turns a
  // little and the shoulders stand off to keep the wrist easy.
  o.body[1] -= 0.25 * K.tall;
  if (K.tall > 0 && h.r === GRIPS.pass) {
    const k = K.tall;
    turnHold(o, qm(qa(UP, 0.3 * k), qa(LEFT, -0.12 * k)));
    o.body[0] += 0.12 * k; o.body[1] += 0.12 * k; o.body[2] -= 0.1 * k;
  }
  return o;
}

// A damped bounce that starts `t` seconds ago.
export const bounce = (t, hz = 3, fade = 7) => (t <= 0 ? 0 : Math.exp(-fade * t) * Math.sin(2 * Math.PI * hz * t));
// Gives way quickly and comes back slowly.
const give = (t, rise, fall) => (t <= 0 ? 0 : t < rise ? Math.sin((t / rise) * Math.PI * 0.5) : 1 - smooth(rise, rise + fall, t));

const A = newLayout(), Bk = newLayout(), C = newLayout(), G = {};

// Without a body counted step by step (gait.js), the same from `stride`.
const PLAIN = createWeight();
function weightOf(S) {
  if (S.weight) return S.weight;
  const W = PLAIN, g = S.gait || 0;
  W.bob = -Math.cos(2 * S.stride) * g * 0.7; W.sway = Math.sin(S.stride) * g * 0.7;
  W.lag[0] = -(S.sway[0] || 0) * 8; W.lag[1] = (S.sway[1] || 0) * 15; W.lag[2] = (S.sway[2] || 0) * 15;
  W.load = g * 0.7; W.swing = Math.sin(S.stride);
  return W;
}

// How far the ball travels in the picture under its own weight.
const CARRIED = { x: 0, y: 0, d: 0, roll: 0, nod: 0, yaw: 0 };
function carried(W, k = 1) {
  const [ax, up, on] = W.lag, M = CARRIED;
  M.x = k * (0.05 * W.sway + 0.07 * ax);
  // As the head nods onto a foot the ball, carried on the chest, rides up
  // in the picture with the field. It sinks less than it rises, so a dip
  // never drops it out of sight.
  const y = 0.045 * W.bob + 0.06 * up;
  M.y = k * (y < 0 ? 0.06 * Math.tanh(y / 0.06) : y);
  M.d = k * (0.012 * W.bob + 0.05 * on);
  M.roll = k * (-0.06 * W.sway - 0.1 * ax);
  M.nod = k * (0.05 * W.bob - 0.08 * on + 0.08 * up);
  M.yaw = k * (0.05 * W.sway);
  return M;
}
const sway = (o, M, yaw = 0, nod = 0, roll = 0) => turnHold(o, qm(qa(UP, M.yaw + yaw), qm(qa(FWD, M.roll + roll), qa(LEFT, M.nod + nod))));

// S: what he is doing. See eyes.js.
//   t, snap (seconds the snap flies), under, set (top of the drop),
//   weight (gait.js) or stride, gait, sway[3], tuck, guard, cock, lob,
//   rise, back (when the body came back into view), ride, side,
//   lean (radians the center lies left of the view)
export function carry(K, S, o) {
  const t = S.t, since = t - S.snap, W = weightOf(S);
  // The drop: shoulders opened further and the ball a touch lower and
  // tighter, then squared up and set.
  let dropping = S.set > 0 ? 1 - smooth(S.set - 0.25, S.set + 0.05, t) : 0;
  let plant = S.set > 0 && !S.weight ? bounce(t - S.set + 0.08, 2.6, 6.5) : 0;
  // Broken out of the drop, it ends there without the plant.
  if (S.broke >= 0 && S.set > 0) { const left = 1 - smooth(S.broke, S.broke + 0.25, t); dropping *= left; plant *= left; }
  const breath = Math.sin(t * 2.4 + S.seed) * 0.004;
  const M = carried(W);
  M.x -= S.weight ? S.sway[0] : 0;
  M.roll -= S.weight ? 1.2 * S.sway[0] : 0;
  // Moving right he turns further that way and the ball goes with him;
  // moving left he squares up and it comes in toward the middle.
  const g = S.guard, go = Math.min(1, 1.5 * g), right = clamp(1.2 * W.way[0], -1, 1) * go, ahead = W.way[1] * go;
  const turn = -0.3 * dropping - (right > 0 ? 0.4 : 0.15) * right;
  const dx = M.x + 0.05 * dropping + 0.2 * right, dy = M.y + breath - 0.03 * dropping - 0.06 * plant + 0.02 * Math.max(0, right) - 0.02 * Math.max(0, -ahead);
  const dd = M.d - 0.02 * dropping + 0.02 * Math.max(0, ahead);
  posed(K, HOLDS.carry, o, dx, dy, dd, turn);
  if (g > 0.001) mixLayout(o, o, posed(K, HOLDS.run, A, dx, dy, dd, turn), smooth(0, 1, g));
  sway(o, M, 0, 0.1 * plant + 0.06 * Math.max(0, ahead), 0.06 * plant);
  o.roll -= 0.05 * W.sway;
  o.body[1] -= 0.02 * W.bob;

  // Catching the snap.
  if (S.under) {
    // From under the center it comes up from below already held, and
    // stands up into the carry as the shoulders open.
    const at = Math.max(0.6, (S.back || 0) + 0.25);
    if (t < at + 0.45) {
      posed(K, HOLDS.belly, A, M.x, M.y, M.d);
      sway(A, M);
      mixLayout(o, A, o, smooth(at, at + 0.45, t));
    }
  } else if (since < 0.5) {
    // Up in good time, so the snap flies to a settled spot. Looking
    // aside, the hands lean a little toward where it comes from.
    const come = smooth(0, S.snap * 0.6, t), lean = S.lean || 0;
    const hit = give(since, 0.1, 0.3);
    posed(K, HOLDS.catch, A, -0.3 * Math.sin(lean), lerp(-0.8, 0, come) - 0.06 * hit, lerp(-0.12, 0.03, come) - 0.16 * hit);
    if (lean) turnHold(A, qa(UP, 0.5 * lean));
    // Thumbs together and fingers up until the ball is nearly in.
    const shut = smooth(S.snap * 0.7, S.snap + 0.04, t);
    if (shut < 1) for (let i = 0; i < 2; i++) {
      const H = A.hands[i], x = i ? 1 : -1;
      set(H.at, add(A.c, [x * READY.at[0] * K.L, READY.at[1] * K.L, READY.at[2] * K.L]));
      set(H.fwd, [x * READY.fwd[0], READY.fwd[1], READY.fwd[2]]); set(H.palm, [x * READY.palm[0], READY.palm[1], READY.palm[2]]);
      set(H.pole, mix([x * READY.pole[0], READY.pole[1], READY.pole[2]], H.pole, shut));
      H.on = shut; H.curl = lerp(-0.4, H.curl, shut);
    }
    // One roll finds the laces while the far tip tips down.
    const w = smooth(0.08, 0.45, since);
    mixLayout(o, A, o, w);
    o.c[1] += 0.02 * K.L * Math.sin(Math.PI * w);
  }

  // Offered out to the back at the mesh, and fed on toward him as the
  // handoff nears.
  if (S.ride > 0.001) {
    const feed = S.feed || 0;
    posed(K, HOLDS.mesh, A, (0.6 + 0.3 * feed) * S.side + 0.5 * M.x, -0.04 * feed + 0.5 * M.y, 0.12 * feed);
    turnHold(A, qa(UP, -(0.3 + 0.1 * feed) * S.side));
    A.twist = -(0.25 + 0.1 * feed) * S.side; A.lean += 0.05 * feed;
    mixLayout(o, o, A, S.ride);
  }

  // Tucked on the run: locked to the ribs, the free arm swinging against
  // the legs.
  if (S.tuck > 0.001) {
    const run = Math.min(1.2, W.load), pump = W.swing, T = carried(W, 0.5);
    posed(K, HOLDS.tuck, A, T.x, T.y + breath, T.d);
    sway(A, T);
    const H = A.hands[0];
    spot(K, HOLDS.tuck.view.free.at, H.at, 0.1 * pump * run, lift(K) + 0.2 * pump * run, 0.12 * pump * run);
    H.pull = 0.5; H.loose = 1;
    A.twist -= 0.12 * pump * run;
    mixLayout(o, o, A, smooth(0, 1, S.tuck));
  }

  // Gathered for a shovel, then pushed out.
  if (S.gather > 0.001) {
    const u = S.push || 0, to = (S.aim || 0) * (0.25 + 0.2 * u), a = SHOVEL.at, b = SHOVEL.push;
    posed(K, HOLDS.shovel, A, to, (b[1] - a[1]) * u, (b[2] - a[2]) * u);
    turnHold(A, qa(UP, -0.5 * to));
    A.twist = -0.3 * to;
    mixLayout(o, o, A, smooth(0, 1, S.gather));
  }

  if (S.cock > 0.001) windUp(K, S, o, W);
  if (S.rise < 1) sink(K, o, 1 - smooth(0, 1, S.rise));
  return o;
}

// Both hands take the ball back and up; then the off hand lets go and
// stays open in front.
const PART = 0.4;
function windUp(K, S, o, W) {
  const w = S.cock, e = w * w * (3 - 2 * w) * 0.5 + w * 0.5;
  // With the flow the shoulders are already turned and the load is short.
  // Across his body he winds up a little wider and lower.
  const go = Math.min(1, 1.5 * S.guard), flow = Math.max(0, W.way[0]) * go, across = -Math.min(0, W.way[0]) * go;
  const part = PART - 0.12 * flow;
  posed(K, HOLDS.load, A, -0.15 * K.tall + 0.05 * across + 0.06 * flow, -0.04 * across - 0.04 * S.lob, 0.02 * flow);
  cocked(K, S.lob, Bk);
  if (across > 0) { Bk.c[1] -= 0.04 * K.L * across; Bk.c[0] -= 0.04 * K.L * across; }
  if (e < part) mixLayout(o, o, A, e / part);
  else {
    const u = (e - part) / (1 - part);
    mixLayout(o, A, Bk, u);
    o.hands[0].on = 1 - u;
  }
}

// Lowers ball and hands out of the picture.
export function sink(K, o, k) {
  const d = -1.1 * k * K.tv * K.L;
  set(o.c, mad(o.c, K.up, d));
  for (const H of o.hands) { set(H.at, mad(H.at, K.up, d)); H.pull *= 1 - k; }
  return o;
}

function cockOf(K, h, o) {
  posed(K, h, o, -0.35 * K.tall);
  spot(K, h.view.free.at, o.hands[0].at, 0, 0.5 * lift(K));
  return o;
}
export function cocked(K, lob, o) {
  if (lob <= 0.001) return cockOf(K, HOLDS.cock, o);
  if (lob >= 0.999) return cockOf(K, HOLDS.cockLob, o);
  cockOf(K, HOLDS.cock, o); cockOf(K, HOLDS.cockLob, C);
  return mixLayout(o, o, C, lob);
}

// ---- The throw.
const mixDir = (a, b, t) => norm(mix(a, b, t), b);
function mixAny(a, b, t) {
  if (typeof a === "number") return lerp(a, b, t);
  if (Array.isArray(a)) return a.map((x, i) => mixAny(x, b[i], t));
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

function released(K, T, o, aim) {
  const R = T.let;
  spot(K, R.at, o.c, -0.2 * K.tall, -0.25 * K.tall * R.at[1]);
  const H = letGo(o, K.f, K.size, mad(aim || R.nose, UP, -R.dip), R.palm);
  set(H.pole, norm(R.pole)); H.loose = 0; H.curl = R.curl; H.pull = 1; H.bend = 1.25; H.ease = 0;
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
function aside(K, o) { o.out = K.tall; o.hang[0] += 1.2 * K.tall; }
const REACH = [0.15, 1, 0.75, 0]; // share of the extra reach at each point after the release
const SETTLE = 0.14; // least seconds the forearm takes to settle under the wrist
// The nose swings from down round the outside and forward, the hand
// going round with it in the same grip.
function overTop(o, from, T, e) {
  const a = frame(norm(from.nose), from.lace), b = frame(R0.nose, R0.lace), nose = norm(T.top);
  const m = frame(nose, laceFor(GRIPS.pass, nose, T.under));
  const q = qs(qs(a, m, e), qs(m, b, e), e);
  turnHold(o, qm(q, qi(frame(norm(o.nose), o.lace))));
}

// `from` is the layout the swing left; `since` seconds after the
// simulation threw; the ball leaves at `lag`. `cock` is how far back it
// was. `aim` is the way the ball flies, in view space.
export function throwing(K, T, from, cock, since, lag, aim, o) {
  released(K, T, R0, aim);
  if (since < lag) {
    const u = clamp(since / Math.max(lag, 1e-3), 0, 1);
    // Gathers speed all the way to the release.
    const e = u * (0.3 + 0.7 * u);
    mixLayout(o, from, R0, e);
    overTop(o, from, T, e);
    // Round the outside and over, less so from a full cock.
    const via = spot(K, T.over, undefined, -0.3 * K.tall, 0, 0.15 * K.tall), mid = mix(from.c, R0.c, 0.5);
    const ctl = mix(via, mad(mid, sub(via, mid), 0.6), cock);
    set(o.c, bez(from.c, ctl, R0.c, e));
    // The off hand pulls down out of the way.
    handOf(from, 0, H0);
    const Lh = o.hands[0], w = smooth(0, 1, u);
    Lh.on = 0; set(Lh.at, mix(H0.wrist, R0.hands[0].at, w * 0.8));
    set(Lh.fwd, mixDir(H0.fwd, R0.hands[0].fwd, w)); set(Lh.palm, mixDir(H0.palm, R0.hands[0].palm, w));
    Lh.pull = lerp(from.hands[0].pull, 0, w);
    o.low = smooth(0, Math.max(lag, SETTLE), since); set(o.hang, R0.hang);
    aside(K, o);
    return o;
  }
  const s = since - lag, end = throwLength(T), R = T.let;
  gripOf(R0.hands[1], R0.c, R0.nose, G);
  const ts = [0], ps = [G.wrist];
  for (let j = 0; j < T.after.length; j++) {
    const [at, p] = T.after[j], out = REACH[j] || 0;
    ts.push(at);
    // The arm reaches on after the ball and comes down a little lower, so
    // the forearm covers less of the picture. On an upright screen it
    // keeps to its own side and drops sooner.
    const k = K.tall * smooth(0, 0.2, at), edge = K.tall * (j ? 1 : 0.5);
    ps.push(spot(K, p, undefined, (1.3 - p[0]) * 0.6 * edge, (-0.3 * k - 0.06 * edge - 0.1 * out) * smooth(-1.5, 0, p[1]), (0.42 + 0.12 * K.tall) * out));
  }
  copyLayout(o, R0);
  const H = o.hands[1];
  H.on = 0; set(H.at, path(ts, ps, s));
  let i = 0;
  while (i < T.after.length - 1 && s > T.after[i][0]) i++;
  const a = i ? T.after[i - 1] : [0, null, G.fwd, G.palm], b = T.after[i], w = smooth(a[0], b[0], s);
  set(H.fwd, mixDir(norm(a[2]), norm(b[2]), w)); set(H.palm, mixDir(norm(a[3]), norm(b[3]), w));
  // The wrist snaps over, fingers spread after the ball, then loosen.
  H.curl = lerp(lerp(R0.hands[1].curl, -0.4, smooth(0, 0.06, s)), 0.3, smooth(end * 0.5, end, s));
  H.bend = lerp(lerp(1.25, T.end.bend, smooth(0, 0.08, s)), 0.8, smooth(end * 0.6, end + 0.3, s));
  // The ball's place carries on the way it was thrown for a moment, so a
  // release between two frames is still taken from here.
  set(o.c, mad(R0.c, aim || R.nose, Math.min(s, 0.15) * 3 * K.L));
  const k = smooth(0, end * 0.35, s), back = smooth(end * 0.6, end + 0.3, s);
  set(H.pole, mixDir(R0.hands[1].pole, norm(T.end.pole), k));
  H.pull = 1 - back;
  o.low = smooth(0, Math.max(lag, SETTLE), since) * (1 - back);
  set(o.hang, mix(R0.hang, T.end.hang, k));
  // The elbow stays out under the wrist, and toward the edge of an upright screen.
  o.hang[2] += 0.5 * k;
  aside(K, o);
  set(o.body, mix(mix(R0.body, T.end.body, k), [0, 0, 0], back));
  o.twist = lerp(lerp(R0.twist, T.end.twist, k), 0, back);
  o.lean = lerp(lerp(R0.lean, T.end.lean, k), 0.1, back);
  o.roll = lerp(lerp(R0.roll, T.end.roll, k), 0, back);
  const Lh = o.hands[0];
  handOf(from, 0, H1);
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
    const H = o.hands[i], g = handOf(from, i, P0[i]), sx = i ? 1 : -1;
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
    set(H.fwd, mixDir(a ? flipX(a[2]) : g.fwd, flipX(b[2]), w)); set(H.palm, mixDir(a ? flipX(a[3]) : g.palm, flipX(b[3]), w));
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
  set(H.fwd, mixDir(H.fwd, underEdge(K, g.fwd), k)); set(H.palm, mixDir(H.palm, underEdge(K, g.palm), k));
  set(H.pole, mixDir(H.pole, REST.pole[i], k));
}

// Arms at his sides after the throw, swinging a little if he moves.
export function resting(K, S, o) {
  const sw = Math.sin(S.stride) * 0.12 * S.gait;
  for (let i = 0; i < 2; i++) {
    const H = o.hands[i], g = i ? REST.r : REST.l;
    H.on = 0; H.ease = 0; H.loose = 0; restAt(K, i, i ? -sw : sw, H.at); underEdge(K, g.fwd, H.fwd); underEdge(K, g.palm, H.palm);
    set(H.pole, REST.pole[i]); H.curl = 0.3; H.pull = 0; H.bend = 0.8;
  }
  set(o.c, o.hands[1].at); set(o.nose, [0, 0, 1]); set(o.lace, [0, 1, 0]);
  set(o.body, [0, 0, 0]); o.twist = 0; o.lean = 0.1; o.roll = 0;
  return o;
}

// What the drawn fingers are asked for (players/grip.js).
export function fingersOf(lay, o = { grips: [null, null], hold: [1, 1], free: [[0, 0], [0, 0]], loose: [0, 0] }) {
  for (let i = 0; i < 2; i++) {
    const H = lay.hands[i];
    o.grips[i] = H.fingers;
    o.hold[i] = H.fingers ? smooth(0.5, 0.95, H.on) : 1;
    // A free hand swings loose, never clenched.
    o.loose[i] = H.loose; o.free[i][0] = 0.25; o.free[i][1] = 0.25;
  }
  return o;
}
