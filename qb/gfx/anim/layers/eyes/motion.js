// Builds the layout of ball and hands for one moment.
import { sub, mad, mix, norm, perp, qm, qv, qa, qs, frame, LEFT, UP } from "../../vec.js";
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { gripOf, handOf, mixLayout, regrip, copyLayout, newLayout } from "./rig.js";
import { CARRY, CATCH, UNDER, MESH, MESH_LEFT, TUCK, REST, THROWS, SHOVEL, PUSHES } from "./poses.js";
import { across } from "./view.js";
import { ballFrame } from "./clutch.js";
import { restEdge, restAt, underEdge } from "./rest.js";
import { offerSpot, offerPose } from "./turned.js";
import { strokeOf } from "./stroke.js";
import { droppingAt, PART } from "./timing.js";
import { frameSize, further, follow, cockFor, thrownFor, lowerFor, cockBody, drawnOut } from "./ball-size-frame.js";
import { OFFERING } from "./ball-size-grips.js";
import { fitRoom } from "./ball-size-mesh.js";

const set = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };

// The picture the layout is framed in. `tall` runs to 1 on an upright phone.
export function createFrame() {
  return { tv: 0.65, wide: 1, tilt: qa(LEFT, 0), up: [0, 1, 0], floor: [0, 1, 0], edge: [0, 1, 0], L: 0.6, size: 0.18, tall: 0, f: null, full: 0, far: 1, thrown: 1, laid: 1 };
}
export function frameFor(K, V, f, size) {
  K.tall = smooth(0.95, 0.55, V.aspect);
  K.tv = V.tv; K.wide = across(V); K.L = f.L; K.f = f; K.size = size; frameSize(K);
  K.tilt = qa(LEFT, -V.tilt); K.up = qv(K.tilt, UP);
  // The lower edge of the picture itself.
  const a = V.pitch - Math.atan(Math.tan((V.fov * Math.PI) / 360));
  K.floor[1] = Math.cos(a); K.floor[2] = -Math.sin(a);
  restEdge(K);
  return K;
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

// Takes hold with grip `g` (clutch.js); `q` turns it out of the ball's frame.
function take(H, g, q) {
  set(H.out, qv(q, g.out)); set(H.along, qv(q, g.along)); set(H.seat, qv(q, g.seat));
  H.slide = g.slide; H.gap = g.gap; H.reach = g.reach; H.side = g.side; H.fit = g.fit;
}
// A hand on the ball is never bent off it at the wrist.
const LOCKED = 2.4;
function hold(H, g, pole, curl, q) {
  H.on = 1; take(H, g, q);
  set(H.pole, pole); H.curl = curl; H.pull = 1; H.bend = LOCKED;
}
function loose(K, H, g, pole, curl, pull = 0.3) {
  H.on = 0; spot(K, g.at, H.at); set(H.fwd, g.fwd); set(H.palm, g.palm);
  set(H.pole, pole); H.curl = curl; H.pull = pull; H.bend = 0.8;
}
function trunk(o, k) { set(o.body, k.body); o.twist = k.twist; o.lean = k.lean; o.roll = k.roll; }

// On an upright screen the carry rides a little higher, clear of the
// controls along the bottom.
const lift = (K) => 0.22 * K.tall;

export function keyed(K, k, o, dx = 0, dy = 0, dd = 0, thrown = 0) {
  set(o.nose, k.nose); set(o.lace, k.lace);
  const q = ballFrame(k.nose, k.lace);
  // A true-size ball is held further off, the shoulders coming with it.
  further(K, spot(K, k.at, o.c, dx, dy + lift(K), dd), thrown);
  hold(o.hands[1], k.r, k.pole[1], k.curl[1], q);
  if (k.free) { loose(K, o.hands[0], k.free, k.pole[0], k.curl[0]); further(K, o.hands[0].at, thrown); }
  else hold(o.hands[0], k.l, k.pole[0], k.curl[0], q);
  trunk(o, k); follow(K, o.body, o.c, thrown);
  // A taller picture reaches further down, so the shoulders drop.
  o.body[1] -= 0.25 * K.tall;
  return o;
}

// A damped bounce that starts `t` seconds ago.
export const bounce = (t, hz = 3, fade = 7) => (t <= 0 ? 0 : Math.exp(-fade * t) * Math.sin(2 * Math.PI * hz * t));

const A = newLayout(), Bk = newLayout(), C = newLayout(), W = newLayout(), G = {};

// S: what he is doing. See eyes.js.
//   t, snap (seconds the snap flies), under, set (top of the drop),
//   stride, gait, bob and rock (his steps, see steps.js), sway[3], tuck,
//   guard, roam (out of the pocket), drift (-1 running left .. 1 right),
//   cock, down (the cock a hold was let down from), lob, rise,
//   ride, side, lean (radians the center lies left of the view)
//   drop, hitch, stroke, mesh: the measured timing (timing.js), when told
export function carry(K, S, o) {
  const t = S.t, since = t - S.snap, D = S.drop && S.drop.on ? S.drop : null, Hc = D ? S.hitch : null;
  // The drop: carried a touch lower and tighter, then set with a bounce.
  let dropping = D ? droppingAt(D, t) : S.set > 0 ? 1 - smooth(S.set - 0.25, S.set + 0.05, t) : 0;
  let plant = S.set > 0 ? bounce(t - S.set + 0.08, 2.6, 6.5) : 0;
  // Broken out of the drop, it ends there without the plant.
  if (S.broke >= 0 && (S.set > 0 || D)) { const left = 1 - smooth(S.broke, S.broke + 0.25, t); dropping *= left; plant *= left; }
  const breath = Math.sin(t * 2.4 + S.seed) * 0.005;
  const bob = S.bob || 0, step = S.rock || 0, roam = Math.max(S.roam || 0, S.guard), drift = S.drift || 0;
  // Out of the pocket he carries it higher and closer, still in both
  // hands, and turns it a little the way he runs.
  let dx = 0.035 * step - S.sway[0] + 0.04 * dropping + (drift > 0 ? 0.18 : 0.17) * drift * roam + 0.02 * S.guard;
  let dy = 0.03 * bob + S.sway[1] + breath - 0.02 * dropping - 0.03 * plant + 0.05 * roam;
  let dd = S.sway[2] - 0.02 * dropping - 0.04 * roam;
  let open = -0.1 * dropping, tip = 0;
  if (D) {
    // Each way of dropping opens the shoulders its own amount. Rolling
    // out, the ball goes with him; out of a boot fake it is kept in close.
    const way = S.way || 0, hide = S.hide || 0, o2 = D.open * (1 - 0.5 * Hc.square);
    dx += 0.07 * dropping * (o2 - 0.8) + way * 0.1 * dropping + Hc.x - 0.06 * hide;
    dy += (0.02 - D.low) * dropping + Hc.y - 0.03 * hide;
    dd += Hc.d - 0.06 * hide;
    open = -0.14 * dropping * o2 - (way > 0 ? 0.04 : 0.14) * way * dropping;
    tip = Hc.roll;
  }
  keyed(K, CARRY, o, dx, dy, dd);
  // Ball and hands turn as one with each step, into a turn, and with
  // his shoulders on the drop and on the run.
  // Less so running right, where it would hide the off hand.
  const yaw = qa(UP, open - (drift > 0 ? 0.05 : 0.22) * drift * roam);
  const roll = qa([0, 0, 1], 0.05 * step - 1.0 * S.sway[0] + 0.05 * plant + 0.04 * drift * roam + tip);
  turnHold(o, qm(yaw, qm(roll, qa(LEFT, 0.08 * plant + 0.03 * bob))));
  o.twist -= 0.15 * drift * roam;
  if (D) o.twist -= 0.1 * dropping * D.open;

  // Catching the snap.
  o.show = 0; o.wait = 0; o.close = 0;
  if (S.under) {
    // Up from under the center already in the grip, drawn in and settled
    // into the carry before his body comes back into view.
    if (since < 0.4) {
      const come = smooth(0, S.snap * 0.7, t), low = 1 - come, hit = bounce(since, 3.2, 9);
      const seat = Math.sin(Math.PI * clamp(since / 0.3, 0, 1));
      keyed(K, UNDER, A, 0, -0.5 * low - 0.04 * hit - 0.03 * seat, -0.08 * low - 0.04 * hit - 0.05 * seat);
      const open = 1 - smooth(S.snap * 0.3, S.snap * 0.75, t);
      for (const H of A.hands) { H.gap = 0.05 * open; H.curl = lerp(H.curl, -0.1, open); }
      mixLayout(o, A, o, smooth(0.05, 0.38, since));
    }
  } else if (since < 0.5) {
    // Up in good time, so the snap flies to a settled spot. Looking
    // aside, the hands lean a little toward where it comes from.
    // A longer snap brings them up no slower.
    const up = D ? Math.min(S.snap * 0.8, 0.26) : S.snap * 0.8, shut = D ? Math.min(S.snap * 0.25, 0.09) : S.snap * 0.25;
    const come = smooth(0, D ? Math.min(S.snap * 0.6, 0.2) : S.snap * 0.6, t), lean = S.lean || 0;
    // The hands rise from just under the edge, slowing as they arrive.
    const u = clamp(t / up, 0, 1), rise = 1 - (1 - u) ** 1.6;
    // The hands give back toward the chest as it lands.
    const give = smooth(0, 0.07, since) * (1 - smooth(0.07, 0.26, since));
    // Waiting on a long snap they reach out a little to meet it.
    const meet = D ? 0.04 * smooth(up * 0.6, S.snap, t) * (1 - smooth(0, 0.12, since)) : 0;
    const ax = -0.3 * Math.sin(lean), ay = lerp(-0.8 + 0.12 * K.full, 0, come) - 0.04 * give, ad = lerp(-0.12, 0.03, come) - 0.12 * give;
    keyed(K, CATCH, A, ax, ay, ad);
    if (lean) turnHold(A, qa(UP, 0.5 * lean));
    // Offered with the fingers spread, a little curled, and the thumbs
    // together, closing round the ball as it comes in.
    const open = 1 - smooth(S.snap - shut, S.snap + 0.04, t);
    if (open > 0) for (let i = 0; i < 2; i++) {
      const H = A.hands[i], g = CATCH.offer, sx = i ? 1 : -1;
      further(K, spot(K, g.at, H.at, ax + (sx - 1) * g.at[0] + sx * meet * 0.5, lerp(-0.9, 0, rise) - 0.04 * give + lift(K) * rise + meet * 0.6, lerp(-0.12, 0.03, rise) - 0.12 * give + meet));
      set(H.fwd, [g.fwd[0] * sx, g.fwd[1], g.fwd[2]]); set(H.palm, [g.palm[0] * sx, g.palm[1], g.palm[2]]);
      if (lean) { const q = qa(UP, 0.5 * lean); set(H.fwd, qv(q, H.fwd)); set(H.palm, qv(q, H.palm)); }
      H.on = 1 - open; H.curl = lerp(H.curl, -0.35, open);
    }
    o.wait = 1 - smooth(0.04, 0.2, since);
    // Caught end-on, then the off hand drops to its place ahead of the
    // other, so the thumbs pass clear of each other.
    // Brought in to the chest in about a third of a second.
    const q = D && D.timed ? since * 1.2 : since;
    const w = smooth(0.06, 0.44, q);
    copyLayout(W, o);
    mixLayout(o, A, o, w);
    if (q > 0.06 && w < 1) {
      regrip(o, A, W, smooth(0.06, 0.33, q), 0, smooth(0.06, 0.18, q));
      regrip(o, A, W, smooth(0.16, 0.35, q), 1, smooth(0.16, 0.33, q));
      o.hands[0].fit = q < 0.19 ? A.hands[0].fit : W.hands[0].fit;
      o.hands[1].fit = q < 0.28 ? A.hands[1].fit : W.hands[1].fit;
    }
    // Brought in and up round the front, the laces worked round under
    // the fingers on the way.
    o.c[1] += 0.03 * K.L * Math.sin(Math.PI * w);
    o.show = (CATCH.show * Math.PI) / 180 * (1 - smooth(0.15, 0.45, since));
  }

  // Offered out to the back at the mesh, and fed on toward him as the
  // handoff nears.
  if (S.ride > 0.001 && S.mesh) {
    const feed = S.feed || 0, side = S.side, way = S.cross || 0, to = S.to || 0, drive = clamp(S.drive ?? feed, 0, 1);
    // Shown clear of the body on the way out, then set in lower.
    const show = Math.sin(Math.PI * clamp(S.ride, 0, 1)) * (1 - feed);
    // Aimed at where the back will take it, when that is known.
    const ax = (S.toX || 0) / K.wide, ay = (S.toY || 0) - MESH.at[1] - lift(K);
    // One push from the carry to the exchange, still moving as it ends.
    const go = S.gives ? Math.min(lerp(drive * (0.55 + 0.45 * drive), S.ride, S.early || 0), S.ride) : S.ride;
    const c0 = o.c.slice();
    if (S.mesh === 1) {
      // Under center one arm reaches it out and down to the back's
      // pocket while the other stays in at the belly.
      const near = S.one ?? (side < -0.2 ? 0 : 1), far = 1 - near;
      const x = lerp(((near ? 0.78 : 0.7) + 0.3 * feed) * side, ax, to), sx = clamp(x, -1.3, 1.3);
      keyed(K, near ? MESH : MESH_LEFT, A, x, lerp(0.02 + 0.04 * feed, ay, to), 0.12 - 0.04 * feed);
      turnHold(A, qa(UP, -(0.25 + 0.15 * feed) * sx));
      A.twist = -(0.4 + 0.15 * feed) * sx; A.lean = 0.24; follow(K, set(A.body, [-0.3 * sx, 0, 0.08]), A.c);
      const H = A.hands[far];
      belly(K, H, far);
      if (K.full > 0) set(H.at, mad(H.at, A.body, K.L * K.full));
      H.on = 0; H.curl = PUSHES.fold.curl; H.pull = 0.3; H.bend = 1.2;
      mixLayout(o, o, A, S.ride);
      o.hands[far].on = Math.min(o.hands[far].on, 1 - smooth(0.05, 0.85, S.ride));
    } else {
      // From the gun both hands put it out at the belly and ride it
      // across with the back.
      const x = lerp((0.66 + 0.2 * feed) * side + 0.6 * way * (feed - 0.5), ax, to), sx = clamp(x, -1.2, 1.2);
      keyed(K, MESH, A, x, lerp(0.02 + 0.02 * feed, ay, to), 0.1 + 0.04 * feed);
      if (S.gives && !S.under) A.hands[1].fit = OFFERING.fit;
      turnHold(A, qa(UP, -0.35 * sx));
      A.twist = -0.45 * sx; A.lean = 0.24 + 0.05 * feed; follow(K, set(A.body, [-0.25 * sx, 0, 0.06]), A.c);
      mixLayout(o, o, A, S.ride);
    }
    set(o.c, mix(c0, A.c, go));
    set(o.c, mad(o.c, K.up, 0.035 * K.L * show));
  } else if (S.ride > 0.001) {
    const feed = S.feed || 0;
    keyed(K, MESH, A, (0.6 + 0.3 * feed) * S.side, -0.08 - 0.04 * feed, 0.06 + 0.1 * feed);
    turnHold(A, qa(UP, -(0.2 + 0.1 * feed) * S.side));
    A.twist = -(0.25 + 0.1 * feed) * S.side; A.lean = 0.2 + 0.05 * feed;
    mixLayout(o, o, A, S.ride);
  }

  // The same on a play fake he turns his head for (turned.js).
  if (S.offer > 0.001) {
    keyed(K, MESH, A, ...offerSpot(S.offerAim, S.offerFeed));
    offerPose(A, S.offerAim, S.offerFeed);
    mixLayout(o, o, A, S.offer);
  }

  // Tucked on the run, locked to the body. The free arm swings.
  if (S.tuck > 0.001) {
    const run = S.gait, pump = Math.sin(S.stride);
    keyed(K, TUCK, A, 0.004 * step, 0.03 * bob + breath, 0);
    const H = A.hands[0];
    further(K, spot(K, TUCK.free.at, H.at, 0.08 * pump * run, lift(K) + 0.18 * pump * run, 0.12 * pump * run));
    H.pull = 0.5;
    A.twist += 0.04 * pump * run;
    const w = smooth(0, 1, S.tuck);
    copyLayout(W, o);
    mixLayout(o, o, A, w);
    // The throwing hand goes up onto the tip in one move, ahead of the ball.
    regrip(o, W, A, smooth(0, 0.8, S.tuck), 1, smooth(0, 0.5, S.tuck));
    o.hands[1].fit = S.tuck < 0.25 ? W.hands[1].fit : A.hands[1].fit;
    // The off hand lets go first.
    o.hands[0].on = 1 - smooth(0, 0.7, S.tuck);
  }

  // Gathered for a shovel, then pushed out.
  if (S.gather > 0.001) {
    const u = S.push || 0, to = (S.aim || 0) * (0.25 + 0.2 * u), a = SHOVEL.at, b = SHOVEL.push;
    keyed(K, SHOVEL, A, to, (b[1] - a[1]) * u, (b[2] - a[2]) * u);
    turnHold(A, qa(UP, -0.5 * to));
    A.twist = -0.3 * to;
    mixLayout(o, o, A, smooth(0, 1, S.gather));
  }

  // Kept clear of a back who crowds it.
  if (S.room) fitRoom(K, S.room, o, !S.room.held);

  if (S.cock > 0.001 && S.stroke) takeBack(K, S, o, Math.max(0, drift) * roam);
  else if (S.cock > 0.001) {
    cocked(K, S.lob, Bk);
    const w = S.cock, e = w * w * (3 - 2 * w) * 0.5 + w * 0.5;
    const down = S.tuck < 0.001 ? S.down || 0 : 0;
    if (down > 0) copyLayout(W, o);
    mixLayout(o, o, Bk, e);
    // Both hands take it back before the off hand leaves it and waits
    // in front. Running right, the shoulders are open and it goes sooner.
    const part = 0.5 - 0.12 * Math.max(0, drift) * roam;
    o.hands[0].on = Math.min(1 - smooth(part, 1, w), 1 - smooth(0, 0.7, S.tuck));
    o.c[1] += 0.03 * K.L * Math.sin(Math.PI * w);
    if (down > part) {
      // Let down, the off hand goes straight from where it waited to
      // where it will hold the ball, and takes it as it gets there.
      const H = o.hands[0], u = clamp(1 - w / down, 0, 1), go = u * u * (3 - 2 * u);
      mixLayout(C, W, Bk, down * down * (3 - 2 * down) * 0.5 + down * 0.5);
      C.c[1] += 0.03 * K.L * Math.sin(Math.PI * down);
      C.hands[0].on = 1 - smooth(part, 1, down);
      handOf(K.f, C, 0, K.size, G);
      set(H.at, G.wrist); set(H.fwd, G.fwd); set(H.palm, G.palm);
      gripOf(K.f, W.hands[0], W.c, W.nose, K.size, G, 0);
      set(H.at, mix(H.at, G.wrist, go));
      set(H.fwd, norm(mix(H.fwd, G.fwd, go), G.fwd)); set(H.palm, norm(mix(H.palm, G.palm, go), G.palm));
      H.on = smooth(0.55, 1, u);
    }
  }
  if (S.rise < 1) sink(K, o, 1 - smooth(0, 1, S.rise));
  return o;
}

// The measured takeback, one unbroken arc. Both hands carry the ball
// toward the throwing shoulder and part; it goes out and back first,
// then climbs to full cock and on into the swing without stopping.
// It picks up speed over the first moment.
const easeIn = (w, r) => (w < r ? (w * w) / (2 * r) : w - r / 2) / (1 - r / 2);
const outOf = (w, r) => { const u = easeIn(w, r); return u * (1.65 - 0.65 * u); };
let ramp = 0.12;
const upOf = (w) => w * (0.45 + 0.55 * w);
const turnOf = (w) => w * w * (3 - 2 * w) * 0.3 + w * 0.7;
function drawn(K, T, a, w, o) {
  mixLayout(o, a, Bk, turnOf(w));
  // Carried a touch low and back toward the shoulder midway.
  const dip = Math.sin(Math.PI * w);
  const c = mix(a.c, Bk.c, upOf(w));
  c[0] = lerp(a.c[0], Bk.c[0], outOf(w, ramp));
  c[2] += 0.03 * K.L * dip;
  set(o.c, mad(c, K.up, -T.dip * K.L * dip));
  if (K.full > 0) drawnOut(K, o.c, a.c, Bk.c, cockFor(T.let.at[1], K.tall), upOf(w), outOf(w, ramp), dip, T.dip);
  return o;
}
// The off hand off the ball: out at the target, then in to the chest.
// `u` runs 0..1 from where the hands part to full cock. `far` scales
// how far it reaches.
const G0 = {}, G1 = {}, D1 = newLayout();
const APEX = 0.55;
function offHand(K, T, H, u, from, far = 1) {
  const up = lift(K) * 0.5;
  const Q = further(K, spot(K, T.draw.at, undefined, 0, up));
  const R = mix(mix(from, Q, 0.5), further(K, spot(K, T.reach.at, undefined, 0, up)), far);
  // One curve out through the furthest point and back, moving throughout.
  const go = [0.25 * K.L, 0.02 * K.L, -0.12 * K.L];
  const seg = (p, q, m, n, t, h) => [0, 1, 2].map((i) => (2 * t ** 3 - 3 * t * t + 1) * p[i] + (t ** 3 - 2 * t * t + t) * h * m[i] + (3 * t * t - 2 * t ** 3) * q[i] + (t ** 3 - t * t) * h * n[i]);
  const rate = (p, q, h, k) => p.map((v, i) => ((q[i] - v) / h) * k);
  set(H.at, u < APEX ? seg(from, R, rate(from, R, APEX, 1.1), go, u / APEX, APEX) : seg(R, Q, go, rate(R, Q, 1 - APEX, 1.1), (u - APEX) / (1 - APEX), 1 - APEX));
  const k = clamp((u - 0.4) / 0.6, 0, 1);
  set(H.fwd, mixDir(T.reach.fwd, T.draw.fwd, k)); set(H.palm, mixDir(T.reach.palm, T.draw.palm, k));
  set(H.pole, mixDir(T.reach.pole, T.draw.pole, k));
  H.curl = lerp(-0.35, 0.85, clamp((u - 0.45) / 0.45, 0, 1));
  H.bend = 1.1; H.pull = 0.5;
}
function offOf(K, T, a, w, part, o, far) {
  const H = o.hands[0];
  drawn(K, T, a, part, D1);
  gripOf(K.f, D1.hands[0], D1.c, D1.nose, K.size, G0, 0);
  const was = H.curl, pole = H.pole.slice(), u = clamp((w - part) / (1 - part), 0, 1);
  offHand(K, T, H, u, G0.wrist, far);
  // Leaves the grip exactly where it held the ball.
  const k = smooth(0, 0.4, u);
  set(H.fwd, mixDir(G0.fwd, H.fwd, k)); set(H.palm, mixDir(G0.palm, H.palm, k));
  H.curl = lerp(was, H.curl, k); set(H.pole, mixDir(pole, H.pole, k));
  H.bend = lerp(LOCKED, H.bend, k); H.pull = lerp(1, H.pull, k);
  H.on = 0;
}
const D0 = newLayout();
function takeBack(K, S, o, open) {
  const T = strokeOf(S.lob, S.deep ?? 0.5, S.run || 0, S.hit);
  cockOf(K, T, Bk);
  const w = S.cock, part = PART - 0.08 * open, far = 1 - 0.5 * (S.hurry || 0), down = S.tuck < 0.001 ? S.down || 0 : 0;
  copyLayout(D0, o);
  // Out of a mesh the ball has further to come and starts more gently.
  ramp = 0.12 + 0.3 * Math.max(S.ride || 0, S.offer || 0);
  drawn(K, T, D0, w, o);
  const H = o.hands[0];
  if (S.tuck >= 0.001) {
    // Tucked, the off hand is already off the ball and goes on from there.
    offHand(K, T, C.hands[0], clamp((w - part) / (1 - part), 0, 1), D0.hands[0].at, far);
    const k = smooth(0, 0.6, w);
    set(H.at, mix(D0.hands[0].at, C.hands[0].at, k));
    set(H.fwd, mixDir(D0.hands[0].fwd, C.hands[0].fwd, k)); set(H.palm, mixDir(D0.hands[0].palm, C.hands[0].palm, k));
    H.on = Math.min(1 - smooth(part, part + 0.3, w), 1 - smooth(0, 0.7, S.tuck));
    return;
  }
  if (S.mesh === 1 && S.ride > 0.001 && D0.hands[0].on < 1 && !(down > part)) {
    // Out of a one-handed mesh the off hand comes up from the belly.
    const was = D0.hands[0], held = was.on, curl = was.curl, pull = was.pull, bend = was.bend;
    handOf(K.f, D0, 0, K.size, G1);
    const from = G1.wrist, fwd = G1.fwd, palm = G1.palm;
    if (w > part) offOf(K, T, D0, w, part, o, far);
    else {
      gripOf(K.f, H, o.c, o.nose, K.size, G0, 0);
      set(H.at, G0.wrist); set(H.fwd, G0.fwd); set(H.palm, G0.palm);
      H.curl = curl; H.pull = 1; H.bend = LOCKED;
    }
    const k = lerp(smooth(0, 0.7, w), 1, smooth(0.5, 1, held));
    set(H.at, mix(from, H.at, k));
    set(H.fwd, mixDir(fwd, H.fwd, k)); set(H.palm, mixDir(palm, H.palm, k));
    H.curl = lerp(curl, H.curl, k); H.pull = lerp(pull, H.pull, k); H.bend = lerp(bend, H.bend, k);
    H.on = 0; o.close = held * (1 - smooth(part, part + 0.3, w));
    return;
  }
  if (w > part) offOf(K, T, D0, w, part, o, far);
  else H.on = 1;
  if (down > part) {
    // Let down, the off hand goes straight back to where it holds the ball.
    const u = clamp(1 - w / down, 0, 1), go = u * 0.75 + 0.25 * u * u * (3 - 2 * u);
    drawn(K, T, D0, down, C);
    offOf(K, T, D0, down, part, C, far);
    handOf(K.f, C, 0, K.size, G);
    const curl = C.hands[0].curl;
    set(H.at, G.wrist); set(H.fwd, G.fwd); set(H.palm, G.palm);
    set(H.pole, mixDir(C.hands[0].pole, D0.hands[0].pole, go));
    H.curl = lerp(curl, D0.hands[0].curl, go); H.pull = lerp(C.hands[0].pull, 1, go); H.bend = lerp(C.hands[0].bend, LOCKED, go);
    gripOf(K.f, D0.hands[0], D0.c, D0.nose, K.size, G1, 0);
    set(H.at, mix(H.at, G1.wrist, go));
    set(H.fwd, norm(mix(H.fwd, G1.fwd, go), G1.fwd)); set(H.palm, norm(mix(H.palm, G1.palm, go), G1.palm));
    // The wrist is steered all the way home; only the fingers close early.
    H.on = 0; o.close = smooth(0.6, 1, u);
  }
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
  for (const H of o.hands) { set(H.out, qv(q, H.out)); set(H.along, qv(q, H.along)); set(H.seat, qv(q, H.seat)); }
}

function cockOf(K, T, o) {
  keyed(K, T.cock, o, -0.35 * K.tall, 0, 0, cockFor(T.let.at[1], K.tall)); cockBody(K, o);
  const H = o.hands[0];
  take(H, CARRY.l, ballFrame(o.nose, o.lace));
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
function mixAny(a, b, t) {
  if (typeof a === "number") return lerp(a, b, t);
  if (a && a.seat) return a;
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
  set(o.nose, aim || norm(R.nose)); set(o.lace, norm(perp(R.lace, o.nose), UP));
  const far = thrownFor(R.at[1], K.tall);
  further(K, spot(K, R.at, o.c, -0.2 * K.tall, -0.25 * K.tall * R.at[1] + lowerFor(K, R.at[1])), far);
  hold(o.hands[1], R.r, norm(R.pole), R.curl, ballFrame(o.nose, o.lace));
  loose(K, o.hands[0], T.off, REST.pole[0], T.stroke ? 0.8 : 0.4, 0);
  trunk(o, R); follow(K, o.body, o.c, far);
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
// `from` is the layout the swing left; `since` seconds after the
// simulation threw; the ball leaves at `lag`. `cock` is how far back it
// was. `aim` is the way the ball flies, in view space.
export function throwing(K, T, from, cock, since, lag, aim, o) {
  released(K, T, R0, aim);
  // Thrown straight out of the catch, the ball keeps the roll it had in
  // the hands and spins on from there.
  o.show = from.show || 0;
  if (since < lag) {
    const u = clamp(since / Math.max(lag, 1e-3), 0, 1);
    // Gathers speed all the way to the release. Off a full cock it
    // carries on at the pace the takeback brought it up with.
    const e = T.stroke ? u * (0.85 + 0.15 * u) : u * (0.55 + 0.45 * u);
    mixLayout(o, from, R0, e);
    // The grip holds until the swing is at its fastest.
    regrip(o, from, R0, smooth(0.35, 1, u));
    // Round the outside and over, less so from a full cock.
    const via = further(K, spot(K, T.over, undefined, -0.3 * K.tall, 0, 0.15 * K.tall), thrownFor(T.let.at[1], K.tall)), mid = mix(from.c, R0.c, 0.5);
    const ctl = T.stroke ? mix(via, [from.c[0] + (via[0] - from.c[0]) * 0.5, lerp(from.c[1], R0.c[1], 0.8), lerp(from.c[2], R0.c[2], 0.3)], cock) : mix(via, mad(mid, sub(via, mid), 0.6), cock);
    set(o.c, bez(from.c, ctl, R0.c, e));
    // The off hand pulls down out of the way.
    handOf(K.f, from, 0, K.size, H0);
    const Lh = o.hands[0], w = T.stroke ? u * (1.2 - 0.2 * u) : smooth(0, 1, u);
    Lh.on = 0; set(Lh.at, mix(H0.wrist, R0.hands[0].at, w * 0.8));
    set(Lh.fwd, mixDir(H0.fwd, R0.hands[0].fwd, w)); set(Lh.palm, mixDir(H0.palm, R0.hands[0].palm, w));
    Lh.pull = lerp(from.hands[0].pull, 0, w);
    if (T.stroke) Lh.curl = Math.max(Lh.curl, from.hands[0].curl);
    o.low = smooth(0, Math.max(lag, SETTLE), since); set(o.hang, R0.hang);
    aside(K, o);
    return o;
  }
  const s = since - lag, end = throwLength(T);
  gripOf(K.f, R0.hands[1], R0.c, R0.nose, K.size, G);
  const ts = [0], ps = [G.wrist];
  for (let j = 0; j < T.after.length; j++) {
    const [at, p] = T.after[j], out = REACH[j] || 0;
    ts.push(at);
    // On an upright screen a crossing finish keeps to its own side.
    if (T.stroke && K.tall > 0 && j > 0 && j < 3) {
      const k = K.tall * smooth(0, 0.2, at), q = [lerp(p[0], Math.max(p[0], 1.05), K.tall), p[1], p[2]];
      ps.push(spot(K, q, undefined, (1.3 - q[0]) * 0.6 * K.tall, (-0.3 * k - 0.06 * K.tall - 0.1 * out) * smooth(-1.5, 0, p[1]), (0.42 + 0.12 * K.tall) * out));
      continue;
    }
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
  if (i) { set(H.fwd, mixDir(norm(a[2]), norm(b[2]), w)); set(H.palm, mixDir(norm(a[3]), norm(b[3]), w)); }
  else {
    // Off the ball the hand turns over by way of palm down.
    const q0 = frame(norm(a[2]), a[3]), q2 = frame(norm(b[2]), b[3]), q1 = frame(norm(mix(a[2], b[2], 0.5)), [0.3, -1, -0.3]);
    const v = 0.5 * (w + clamp(s / b[0], 0, 1)), q = v < 0.5 ? qs(q0, q1, v * 2) : qs(q1, q2, v * 2 - 1);
    set(H.fwd, qv(q, UP)); set(H.palm, qv(q, LEFT));
  }
  // The wrist snaps over, fingers spread after the ball, then loosen.
  H.curl = lerp(lerp(R0.hands[1].curl, -0.4, smooth(0, 0.06, s)), 0.3, smooth(end * 0.5, end, s));
  H.bend = lerp(lerp(LOCKED, T.end.bend, smooth(0, 0.08, s)), 0.8, smooth(end * 0.6, end + 0.3, s));
  // The ball's place carries on the way it was thrown for a moment, so a
  // release between two frames is still taken from here.
  set(o.c, mad(R0.c, R0.nose, Math.min(s, 0.15) * 3 * K.L));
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
export const pushLength = (kind, fold = 0) => { const a = PUSHES[kind].after; return fold > 0 ? fold + 0.25 : a[a.length - 1][0]; };
export function pushing(K, kind, from, since, shift, o, fold = 0, after = null, rush = 0) {
  if (fold > 0) return folding(K, from, since, shift, o, fold, after, rush);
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

const mirror = (v, i) => (i ? v : [-v[0], v[1], v[2]]);
// Hand `i` drawn in empty to the belly.
function belly(K, H, i, shift = 0) {
  const T = PUSHES.fold, at = underEdge(K, [i ? T.at[0] : -T.at[0], T.at[1], T.at[2]]);
  at[0] -= shift;
  set(H.at, [at[0] * K.L, at[1] * K.L, at[2] * K.L]);
  underEdge(K, mirror(T.fwd, i), H.fwd); underEdge(K, mirror(T.palm, i), H.palm);
  return H;
}

// After a handoff the hands go on after the ball a moment and open, then
// come back in to the belly, under the picture, and stay there a while
// before they drop.
const F0 = newLayout().hands[0];
// `rush`: 0..1 how fast the back goes by, which takes them away sooner.
function folding(K, from, since, shift, o, fold, after, rush = 0) {
  const T = PUSHES.fold, end = fold + 0.25, s = Math.max(0, since), w0 = after ? 0.12 * (1 - rush) : 0;
  const k = smooth(0.05 + w0, 0.36 + w0 * 0.5, s), open = smooth(w0 * 0.8, 0.12 + w0 * 0.6, s), back = smooth(fold - 0.1, end + 0.3, s);
  // Down out of sight first, then in, so neither hand sweeps across the ball.
  const drop = smooth(0.03 + w0 * 0.6, 0.26 - 0.06 * rush, s), inn = smooth(0.12 + w0 * 0.6, 0.4 + w0 * 0.3, s);
  const on = after ? 0 : Math.sin(Math.PI * clamp(s / 0.24, 0, 1));
  copyLayout(o, from);
  for (let i = 0; i < 2; i++) {
    const H = o.hands[i], g = handOf(K.f, from, i, K.size, P0[i]), was = from.hands[i], held = was.on;
    belly(K, F0, i, shift * 0.1);
    // Off the ball along the palm, and on the way it went.
    let out = mad(mad(mad(mad(g.wrist, g.palm, -0.05 * K.L * open * held), [i ? -1 : 1, 0, 0], 0.07 * K.L * open * held), [0, 0, 1], 0.03 * K.L * on * held), [-1, 0, 0], 0.06 * K.L * on * shift * held);
    if (after) out = mad(out, after, held);
    const f = mixDir(g.fwd, mirror(T.open.fwd, i), 0.3 * open * held), p = mixDir(g.palm, mirror(T.open.palm, i), 0.3 * open * held);
    H.on = 0; set(H.at, [lerp(out[0], F0.at[0], inn), lerp(out[1], F0.at[1], drop), lerp(out[2], F0.at[2], drop)]);
    set(H.fwd, mixDir(f, F0.fwd, inn)); set(H.palm, mixDir(p, F0.palm, inn));
    H.curl = lerp(lerp(lerp(was.curl, -0.1, open * held), T.curl, k), 0.3, back);
    H.pull = lerp(was.pull, 0.3, k) * (1 - back); H.bend = lerp(lerp(was.bend, 1.2, k), 0.8, back);
    if (back > 0) settle(K, H, i, back);
  }
  set(o.body, mix(from.body, [0, 0, 0], k));
  // The body leans after the hands that follow the ball.
  if (after) { o.body[0] += (after[0] / K.L) * 0.6 * (1 - k); o.body[2] += (after[2] / K.L) * 0.4 * (1 - k); }
  o.twist = lerp(from.twist, 0, k); o.lean = lerp(lerp(from.lean, T.lean, k), 0.1, back); o.roll = lerp(from.roll, 0, k);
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
    H.on = 0; restAt(K, i, i ? -sw : sw, H.at); underEdge(K, g.fwd, H.fwd); underEdge(K, g.palm, H.palm);
    set(H.pole, REST.pole[i]); H.curl = 0.3; H.pull = 0; H.bend = 0.8;
  }
  set(o.c, o.hands[1].at); set(o.nose, [0, 0, 1]); set(o.lace, [0, 1, 0]);
  set(o.body, [0, 0, 0]); o.twist = 0; o.lean = 0.1; o.roll = 0;
  return o;
}
