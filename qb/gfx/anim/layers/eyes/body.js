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
import { add, sub, mul, mad, norm, qm, qi, qv, qa, frame, ID, UP, LEFT, FWD } from "../../vec.js";
import { GRIPS, FINGERS, grip, gripAs, take, laceFor } from "./hold.js";

const set = (o, a) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; return o; };
const n = (v) => norm(v);

// The turn of the chest, as rig.js solves it.
export const chestQ = (twist, lean, roll) => qm(qa(UP, twist), qm(qa(LEFT, lean), qa(FWD, roll)));
const ballQ = (g, nose, palm) => { const d = n(nose); return frame(d, laceFor(g, d, palm)); };

const ELBOWS = [[0.4, -0.9, -0.1], [-0.5, -0.85, -0.2]];
const FOLLOW = [0.35, 0.15, 0.4];
// The carry as the eye sees it: the tail tipped a little toward him.
const HIGH = { nose: [-0.3, -0.92, 0.25], palm: [-0.92, 0.28, -0.25] };

export function hold(h) {
  const o = { twist: 0, lean: 0.08, roll: 0, r: GRIPS.pass, l: GRIPS.off, pole: ELBOWS, curl: [0.25, 0.25], ease: 0.5, ...h };
  o.nose = n(o.nose); o.palm = n(o.palm); o.pole = o.pole.map(n);
  if (o.free) o.free = { at: o.free.at, fwd: n(o.free.fwd), palm: n(o.free.palm) };
  const v = (o.view = { follow: FOLLOW, reach: [0, 0, 0], keep: 0.6, ...o.view });
  const q = chestQ(o.twist, o.lean, o.roll);
  const was = ballQ(o.r, qv(q, o.nose), qv(q, o.palm));
  v.q = v.nose ? qm(ballQ(o.r, v.nose, v.palm), qi(was)) : ID;
  if (v.pole) v.pole = v.pole.map(n);
  if (v.free) v.free = { at: v.free.at, fwd: n(v.free.fwd), palm: n(v.free.palm) };
  return o;
}

// A hold whose hands are laid out against the chest: `r` and `l` are
// [out, along, more]. The right hand's `round` says where the laces lie.
export function laid(h) {
  const nose = n(h.nose), [ro, ra, rg] = h.r;
  const r = gripAs(1, nose, null, ro, ra, { fingers: FINGERS.cup, round: 68, ...rg });
  const lace = laceFor(r, nose, ro);
  const l = h.l ? gripAs(0, nose, lace, h.l[0], h.l[1], { fingers: FINGERS.cup, ...h.l[2] }) : GRIPS.off;
  return hold({ ...h, r, l, palm: ro });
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
const SHOWN = { at: [-0.3, -1.12, 0.85], fwd: [-0.35, 0.6, 0.72], palm: [-0.55, -0.45, 0.7] };
const CATCH = { at: -0.1, reach: 1.55, tilt: -20, skew: -45, fingers: FINGERS.cup };
const SIDES = [[0.5, -0.85, -0.1], [-0.5, -0.85, -0.1]];

export const HOLDS = {
  // Set in the pocket. Shoulders turned 30 degrees, the ball high in
  // front of the throwing-side chest, tail up, laces away from him.
  carry: hold({
    twist: -0.52, lean: 0.08,
    at: [-0.16, -0.26, 0.62], nose: [-0.1, -0.97, 0.24], palm: [-0.97, 0, -0.24],
    view: { show: [0.32, -0.62, 0.82], top: true, ...HIGH },
  }),
  // On the move and still a passer: higher and closer in.
  run: hold({
    twist: -0.3, lean: 0.12,
    at: [-0.14, -0.22, 0.58], nose: [-0.08, -0.97, 0.25], palm: [-0.97, 0, -0.24],
    pole: [[0.35, -0.92, -0.1], [-0.45, -0.88, -0.2]],
    view: { show: [0.3, -0.58, 0.78], top: true, ...HIGH },
  }),

  // Meeting a shotgun snap end on: palms forward, thumbs together behind
  // the near tip. The laces land a quarter turn short of the grip.
  catch: hold({
    lean: 0.15, at: [-0.05, -0.3, 0.8], nose: [0, -0.35, 1], palm: [-0.82, 0, -0.57],
    r: grip(1, { ...CATCH, round: -35 }), l: grip(0, { ...CATCH, round: 145 }),
    pole: SIDES, curl: [-0.2, -0.2],
    view: { show: [0, -0.8, 0.9], nose: [0, -0.1, 1], palm: [-0.82, 0, -0.57], keep: 1 },
  }),

  // Taking the ball under center: nearly level, the throwing hand on top
  // with the laces under its fingers, the other folded beneath.
  wedge: laid({
    lean: 0.3, at: [0, -0.5, 0.75], nose: [0.1, 0.15, 1],
    r: [[-0.15, 1, -0.1], [0.4, -0.3, 0.9], { at: -0.12, reach: 1.4 }],
    l: [[0.55, -0.8, 0.2], [-0.3, -0.4, 0.9], { at: 0.05, reach: 1.4 }],
    pole: [[0.4, -0.6, -0.7], [-0.4, -0.6, -0.7]],
    view: { show: [0.05, -0.82, 0.85], nose: [-0.1, 0.05, 1], palm: [-0.15, 0.98, 0.15], keep: 1 },
  }),
  // Pulled back toward the belly, the far tip dropping.
  belly: seen({
    twist: -0.2, lean: 0.2, at: [-0.17, -0.37, 0.55], nose: [-0.09, -0.99, -0.06], palm: [-0.97, -0.19, -0.12],
    view: { show: [0.15, -0.72, 0.74], top: true, nose: [-0.2, -0.9, 0.38], palm: [-0.95, 0.3, -0.15] },
  }),

  // Both hands take it back toward the throwing shoulder, the nose
  // kicking back.
  load: seen({
    twist: -0.85, lean: 0.05, at: [-0.53, -0.13, 0.4], nose: [-0.29, -0.95, -0.14], palm: [-0.72, 0.3, -0.63],
    pole: [[0.4, -0.9, 0], [-0.8, -0.6, -0.2]],
    view: { show: [0.62, -0.8, 0.8], nose: [-0.22, -0.97, 0.05], palm: [-0.9, 0.33, -0.28], keep: 0.5 },
  }),
  // Cocked: the nose back, the hand over the ball, the elbow up.
  cock: seen({
    twist: -1.1, lean: 0, roll: 0.05, at: [-0.8, 0.17, -0.16], nose: [-0.5, -0.37, -0.78], palm: [0, 0.75, -0.66],
    free: OPEN, pole: [[0.6, -0.8, 0], [-0.8, -0.5, -0.3]], curl: [-0.3, 0.25], ease: 0.3,
    view: { show: [1.05, -0.62, 0.82], nose: [-0.6, -0.8, -0.09], palm: [-0.88, 0.35, -0.3], keep: 0.35, free: SHOWN, pole: [[0.6, -0.8, 0], [-0.6, -0.8, -0.2]] },
  }),
  cockLob: seen({
    twist: -1.15, lean: -0.05, roll: 0.08, at: [-0.79, 0.05, -0.21], nose: [-0.51, -0.47, -0.72], palm: [0.17, 0.9, -0.39],
    free: { ...OPEN, at: [-0.12, 0, 0.58] }, pole: [[0.6, -0.8, 0], [-0.8, -0.6, -0.3]], curl: [-0.3, 0.25], ease: 0.3,
    view: { show: [0.98, -0.74, 0.8], nose: [-0.59, -0.81, -0.09], palm: [-0.88, 0.43, -0.22], keep: 0.35, free: { ...SHOWN, at: [-0.28, -1.04, 0.88] }, pole: [[0.6, -0.8, 0], [-0.6, -0.8, -0.2]] },
  }),

  // High and tight to run: fingers over the top tip, the other tip back
  // toward the elbow, the free arm swinging half open.
  tuck: hold({
    twist: 0.05, lean: 0.2, at: [-0.32, -0.32, 0.45], nose: [-0.4, -0.85, -0.35], palm: [-0.7, 0.1, 0.7],
    r: grip(1, { at: -0.25, round: 20, tilt: -20, skew: 60, reach: 1.3, fingers: FINGERS.clamp }),
    free: { at: [0.3, -0.35, 0.6], fwd: [-0.25, 0.5, 0.85], palm: [-0.95, -0.2, 0.1] },
    pole: [[0.3, -0.8, -0.5], [-0.3, -0.8, -0.5]], curl: [0.45, 0.3],
    view: { show: [0.7, -0.66, 0.8], top: true, keep: 1, nose: [-0.4, -0.8, -0.45], palm: [-0.8, 0.3, 0.5],
      free: { at: [-0.8, -1.2, 0.85], fwd: [-0.2, 0.55, 0.8], palm: [-0.95, -0.2, 0.1] }, pole: [[0.4, -0.8, -0.45], [-0.5, -0.8, -0.35]] },
  }),

  // Held out for the back, a hand on either side.
  mesh: laid({
    lean: 0.2, at: [0, -0.5, 0.8], nose: [-0.1, -0.58, 0.8],
    r: [[-0.83, 0.55, 0.05], [0.12, 0.15, 1], { at: -0.12, reach: 1.45 }],
    l: [[0.92, -0.12, 0.36], [-0.28, 0.08, 0.96], { at: 0.1, reach: 1.45 }],
    pole: SIDES,
    view: { show: [0, -0.9, 1.03], nose: [-0.1, -0.5, 0.85], palm: [-0.97, 0.15, -0.1], keep: 1 },
  }),

  // Gathered low for a shovel, palms under it.
  shovel: laid({
    lean: 0.22, at: [0, -0.5, 0.75], nose: [0, 0.3, 1],
    r: [[-0.7, -0.7, 0], [0.1, 0.3, 0.95], { at: -0.05, reach: 1.45, round: 90 }],
    l: [[0.7, -0.7, 0], [-0.1, 0.3, 0.95], { at: -0.05, reach: 1.45 }],
    pole: [[0.55, -0.85, -0.1], [-0.55, -0.85, -0.1]], curl: [0.1, 0.1],
    view: { show: [0, -0.88, 0.92], keep: 1 },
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
