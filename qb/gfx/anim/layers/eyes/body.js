// The quarterback's holds, posed on a real body and then brought into
// the picture his helmet camera sees.
//
// Each hold is authored against the chest: +X to his left, +Y up, +Z out
// of his chest. `at` is the ball's middle from the middle of the
// shoulders, in arm lengths (about 57 cm). `nose` and `palm` (from the
// ball toward the throwing palm) turn with the chest; the laces follow
// from the grip. `pole` points each elbow. `twist` below 0 takes the
// right shoulder back.
//
// From a real eye most of this lies under the picture. `view` adapts it:
//   show    where the ball lands in the picture (motion.js spot)
//   top     `show`'s height is that of the top of the ball
//   nose, palm  how the whole hold is turned there, as one piece
//   follow  share of the way the shoulders come after the hold
//   reach   more shift of the shoulders (arm lengths, view space)
//   keep    share of the chest's turn the hidden trunk keeps
//   free    where a hand off the ball shows (motion.js spot)
import { add, sub, mul, mad, norm, qm, qi, qv, qa, frame, UP, LEFT, FWD } from "../../vec.js";
import { GRIPS, FINGERS, grip, take, laceFor } from "./hold.js";

const set = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };
const n = (v) => norm(v);

// The turn of the chest, as rig.js solves it.
export const chestQ = (twist, lean, roll) => qm(qa(UP, twist), qm(qa(LEFT, lean), qa(FWD, roll)));
const ballQ = (g, nose, palm) => { const d = n(nose); return frame(d, laceFor(g, d, palm)); };

const ELBOWS = [[0.4, -0.9, -0.1], [-0.5, -0.85, -0.2]];
const FOLLOW = [0.35, 0.15, 0.4];
// The carry as the eye sees it: the tail leaned a little toward the
// throwing shoulder, so more of the ball's length and of the off hand show.
const HIGH = { nose: [0.34, -0.93, 0.15], palm: [-0.92, -0.34, -0.15], reach: [0, -0.08, 0.1] };

export function hold(h) {
  const o = { twist: 0, lean: 0.08, roll: 0, r: GRIPS.pass, l: GRIPS.off, pole: ELBOWS, curl: [0.25, 0.25], ease: 0.5, ...h };
  o.nose = n(o.nose); o.palm = n(o.palm); o.pole = o.pole.map(n);
  if (o.free) o.free = { at: o.free.at, fwd: n(o.free.fwd), palm: n(o.free.palm) };
  const v = (o.view = { follow: FOLLOW, reach: [0, 0, 0], keep: 0.6, ...o.view });
  const q = chestQ(o.twist, o.lean, o.roll);
  const was = ballQ(o.r, qv(q, o.nose), qv(q, o.palm));
  v.q = qm(ballQ(o.r, v.nose, v.palm), qi(was));
  if (v.pole) v.pole = v.pole.map(n);
  if (v.free) v.free = { at: v.free.at, fwd: n(v.free.fwd), palm: n(v.free.palm) };
  return o;
}

// A hold given as seen from the eyes, looking downfield: turned back
// into the chest's frame.
export function seen(h) {
  const q = qi(chestQ(h.twist || 0, h.lean ?? 0.08, h.roll || 0)), b = (v) => qv(q, v);
  return hold({ ...h, at: b(h.at), nose: b(h.nose), palm: b(h.palm), pole: (h.pole || ELBOWS).map(b),
    free: h.free && { at: b(h.free.at), fwd: b(h.free.fwd), palm: b(h.free.palm) } });
}

// The off hand left in front once the ball has gone back.
const OPEN = { at: [-0.15, -0.05, 0.55], fwd: [-0.3, 0.7, 0.65], palm: [-0.6, -0.3, 0.75] };
const SHOWN = { at: [-0.22, -1.12, 0.85], fwd: [-0.3, 0.65, 0.7], palm: [-0.6, -0.45, 0.65] };
const SIDES = [[0.55, -0.8, -0.2], [-0.55, -0.8, -0.2]];
// The ball met end on in the picture, a hand either side and the fingers up.
const MET = { nose: [0.05, -0.38, 0.92], palm: [-0.92, 0.02, -0.38] };
const DRAWN = [[0.5, -0.8, -0.2], [-0.5, -0.8, -0.3]];

// Hands held up for a shotgun snap, thumbs together and fingers up: the
// right wrist from the ball's place in arm lengths, mirrored for the left.
export const READY = { at: [-0.13, -0.19, -0.08], fwd: n([-0.35, 0.85, 0.38]), palm: n([0.45, 0.1, 0.88]), pole: n([-0.6, -0.8, -0.2]) };

export const HOLDS = {
  // Set in the pocket. Shoulders turned 30 degrees, the ball high in
  // front of the throwing-side chest, tail up, laces away from him.
  carry: hold({
    twist: -0.52, lean: 0.08,
    at: [-0.12, -0.18, 0.645], nose: [0, -0.96, 0.27], palm: [-0.935, -0.3, -0.19],
    pole: [[-0.11, -0.86, -0.5], [-0.08, -0.98, 0.17]], ease: 0.4,
    view: { show: [0.34, -0.65, 0.86], top: true, ...HIGH, pole: ELBOWS },
  }),
  // On the move and still a passer: higher and closer in.
  run: hold({
    twist: -0.3, lean: 0.12,
    at: [-0.115, -0.125, 0.61], nose: [0.02, -0.95, 0.32], palm: [-0.93, 0.23, -0.27],
    pole: [[0.06, -0.87, -0.48], [-0.33, -0.93, -0.15]], ease: 0.4,
    view: { show: [0.34, -0.625, 0.83], top: true, ...HIGH, nose: [0.28, -0.95, 0.14], pole: ELBOWS },
  }),

  // Meeting a shotgun snap end on.
  catch: hold({
    lean: 0.15, at: [-0.05, -0.1, 0.7], nose: [0.05, -0.5, 0.866], palm: [-0.92, 0, -0.45],
    r: grip(1, { at: -0.12, round: 70, skew: 2, tilt: -24, reach: 1.5, fingers: FINGERS.pass }),
    l: grip(0, { at: -0.04, round: 234, skew: 1, tilt: -18, reach: 1.6, fingers: FINGERS.light }),
    pole: [[0.3, -0.95, 0], [-0.3, -0.95, 0]], curl: [-0.2, -0.2],
    view: { show: [0.04, -0.72, 0.95], ...MET, keep: 1, reach: [0, -0.168, 0.222], pole: SIDES },
  }),

  // Coming up from under center, already in the throwing grip: lower,
  // nearer the middle, the right hand more on top and the nose still
  // turned out to the right.
  belly: hold({
    twist: -0.15, lean: 0.2, at: [-0.08, -0.21, 0.71], nose: [-0.25, -0.9, 0.35], palm: [-0.82, 0.44, -0.365],
    pole: [[0.02, -0.94, -0.34], [-0.33, -0.87, -0.35]], ease: 0.4,
    view: { show: [0.1, -0.67, 0.82], top: true, nose: [-0.3, -0.93, 0.2], palm: [-0.9, 0.3, -0.2], reach: [0.03, -0.12, 0.07], pole: [[0.49, -0.76, -0.42], [-0.27, -0.85, -0.45]] },
  }),

  // Both hands take it back toward the throwing shoulder, the nose
  // kicking back.
  load: seen({
    twist: -0.85, lean: 0.05, at: [-0.53, -0.135, 0.38], nose: [-0.27, -0.935, -0.23], palm: [-0.49, 0.29, -1],
    pole: [[0.63, -0.9, -0.49], [-0.65, -0.85, 0.3]], ease: 0.5,
    view: { show: [0.62, -0.84, 0.82], nose: [0.05, -1, -0.08], palm: [-0.85, 0.24, -0.47], keep: 0.35, reach: [-0.15, -0.15, -0.13], pole: [[0.5, -0.83, -0.23], [-0.25, -0.96, -0.1]] },
  }),
  // Cocked: the nose back, the hand over the ball, the elbow up.
  cock: seen({
    twist: -1.1, lean: 0, roll: 0.05, at: [-0.8, 0.17, -0.16], nose: [-0.5, -0.37, -0.78], palm: [0, 0.75, -0.66],
    free: OPEN, pole: [[0.6, -0.8, 0], [-0.8, -0.5, -0.3]], curl: [-0.3, 0.25], ease: 0.35,
    view: { show: [1.0, -0.68, 0.84], nose: [-0.32, -0.93, -0.15], palm: [-0.82, 0.2, -0.53], keep: 0.3, reach: [0.15, -0.22, -0.23], free: SHOWN, pole: DRAWN },
  }),
  cockLob: seen({
    twist: -1.15, lean: -0.05, roll: 0.08, at: [-0.79, 0.05, -0.21], nose: [-0.51, -0.47, -0.72], palm: [0.17, 0.9, -0.39],
    free: { ...OPEN, at: [-0.12, 0, 0.58] }, pole: [[0.6, -0.8, 0], [-0.8, -0.6, -0.3]], curl: [-0.3, 0.25], ease: 0.35,
    view: { show: [0.96, -0.72, 0.82], nose: [-0.35, -0.91, -0.22], palm: [-0.8, 0.2, -0.56], keep: 0.3, reach: [0.15, -0.22, -0.23], free: { ...SHOWN, at: [-0.22, -1.04, 0.88] }, pole: DRAWN },
  }),

  // High and tight to run: fingers over the top tip, the other tip back
  // toward the elbow, the free arm swinging half open.
  tuck: hold({
    twist: 0.05, lean: 0.2, at: [-0.32, -0.3, 0.45], nose: [-0.25, -0.93, -0.25], palm: [-0.78, 0.58, 0.15],
    r: grip(1, { at: -0.3, round: 50, skew: 75, tilt: -23, reach: 1.35, fingers: FINGERS.clamp }),
    free: { at: [0.3, -0.35, 0.6], fwd: [-0.25, 0.5, 0.85], palm: [-0.95, -0.2, 0.1] },
    pole: [[0.3, -0.8, -0.5], [-0.3, -0.8, -0.5]], curl: [0.45, 0.3],
    view: { show: [0.7, -0.67, 0.82], top: true, keep: 1, nose: [-0.25, -0.93, -0.25], palm: [-0.78, 0.58, 0.15], reach: [0, -0.1, 0.1],
      free: { at: [-0.8, -1.2, 0.85], fwd: [-0.2, 0.55, 0.8], palm: [-0.95, -0.2, 0.1] }, pole: [[0.4, -0.8, -0.45], [-0.4, -0.9, -0.2]] },
  }),

  // Held out for the back in the same grip.
  mesh: hold({
    lean: 0.2, at: [-0.09, -0.24, 0.76], nose: [-0.06, -0.97, 0.24], palm: [-0.93, 0.23, -0.27],
    pole: [[0.1, -0.94, -0.33], [-0.15, -0.99, 0.05]],
    view: { show: [0, -0.86, 1.0], nose: [0.01, -0.9, 0.44], palm: [-0.96, 0.02, -0.28], keep: 1, reach: [0, -0.15, 0.08], pole: [[0.2, -0.82, -0.5], [-0.45, -0.88, -0.18]] },
  }),

  // Gathered low for a shovel, the far tip coming up.
  shovel: hold({
    lean: 0.22, at: [-0.05, -0.26, 0.74], nose: [0.2, -0.75, 0.6], palm: [-0.9, -0.3, 0],
    pole: SIDES, curl: [0.1, 0.1],
    view: { show: [0, -0.86, 0.92], nose: [0.2, -0.72, 0.67], palm: [-0.88, -0.47, 0.04], keep: 1, reach: [0.05, -0.2, 0.1], pole: [[0.2, -0.86, -0.47], [-0.2, -0.77, -0.6]] },
  }),
};

// Lays hold `h` on the real body under the eye, the chest turned `more`
// further than authored. Returns the middle of the shoulders.
export function onBody(K, h, o, more = 0) {
  const f = K.f, L = f.L, twist = h.twist + more, q = chestQ(twist, h.lean, h.roll);
  const mid = f.real;
  set(o.c, mad(mid, qv(q, h.at), L));
  const nose = qv(q, h.nose), lace = laceFor(h.r, nose, qv(q, h.palm));
  set(o.nose, nose); set(o.lace, lace);
  const bq = frame(nose, lace);
  for (let i = 0; i < 2; i++) {
    const H = o.hands[i];
    take(H, i ? h.r : h.l, bq, f, K.size);
    set(H.pole, qv(q, h.pole[i]));
    H.curl = h.curl[i]; H.loose = 0; H.pull = 1; H.bend = 1.25; H.ease = h.ease;
  }
  if (h.free) {
    const H = o.hands[0];
    H.on = 0; H.pull = 0.3; H.bend = 0.8; H.ease = 0;
    set(H.at, mad(mid, qv(q, h.free.at), L)); set(H.fwd, qv(q, h.free.fwd)); set(H.palm, qv(q, h.free.palm));
  }
  set(o.body, mul(sub(mid, f.home), 1 / L));
  o.twist = twist; o.lean = h.lean; o.roll = h.roll;
  return mid;
}

// Turns the ball and the hands on it together about the ball's middle.
export function turnHold(o, q) {
  set(o.nose, qv(q, o.nose)); set(o.lace, qv(q, o.lace));
  for (const H of o.hands) { set(H.out, qv(q, H.out)); set(H.along, qv(q, H.along)); }
  return o;
}

// Brings a hold laid on the body to `to` in the picture. The hold turns
// and moves as one piece; the shoulders follow part of the way, so the
// arms open up and the collar stays down.
export function adapt(K, h, o, to) {
  const v = h.view, L = K.L;
  turnHold(o, v.q);
  const d = sub(to, o.c);
  set(o.c, to);
  const H = o.hands[0];
  if (H.on < 1) set(H.at, add(H.at, d));
  for (let j = 0; j < 3; j++) o.body[j] += (d[j] * v.follow[j]) / L + v.reach[j];
  o.twist *= v.keep;
  if (v.pole) for (let i = 0; i < 2; i++) set(o.hands[i].pole, v.pole[i]);
  return o;
}

// How the ball lies in the hand as it leaves: the throwing grip kept,
// the palm behind and under it.
export function letGo(o, f, size, nose, palm) {
  set(o.nose, n(nose)); set(o.lace, laceFor(GRIPS.pass, o.nose, palm));
  return take(o.hands[1], GRIPS.pass, frame(o.nose, o.lace), f, size);
}
