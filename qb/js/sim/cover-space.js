// How coverage defenders share the field with other bodies (coverage.js,
// cover-move.js).
//   spots  two men on one receiver take opposite sides or different levels,
//          no two men are sent to one spot, and a spot is kept off the
//          receiver it is for;
//   room   a defender stays on the hip of the man he covers, keeps off the
//          man the ball is thrown to, and two defenders going the same way
//          spread out. Crossings between any other two are left to solid.js;
//   jam    press and cut-crosser contact inside five yards (cover-move.js);
//   chase  a defender breaking on a ball in the air goes round others as a
//          chaser does, and one who can't get there in time takes an angle
//          on where the catch will go (cover-move.js, solid-cover.js);
//   hips   a defender going faster than a shuffle or a pedal carries turns
//          his chest toward the way he is going. Only the way his body
//          faces changes: his path and what he watches stay put.
// Spots and room are for snaps with solid bodies (state.solid). Receivers
// keep their lines. Men the catch itself moves are left alone.

import { clamp, lerp, angleDiff } from "./geom.js";
import { FIELD_WIDTH as FIELD_W, END_LINE_OPP, GOAL_OPP } from "./field.js";
import { hypot, atan2 } from "./math.js";
import { gapOf } from "./solid-read.js";
import { closeTime } from "./players.js";

// What a defender is doing this step. Of two men sent to one spot, the one
// with the lower number gives way.
export const JOB = { idle: 0, zone: 1, help: 2, carry: 3, deep: 4, fake: 5, man: 6, bite: 7, square: 8, cut: 9, ball: 10 };

export const SPACE = {
  on: true,
  spots: {
    on: true,
    apart: 2.0, // yards two men's spots keep apart
    tight: 1.5, // the same for two men driving on one route
    near: 7, // yards from his spot within which a teammate holds it against him
    wide: 1.0, // yards either side of a route two deep men bracket it from
    level: 0.5, // and yards deeper the one on the outside plays
    third: 2.2, // yards deeper a third deep man plays
    off: 1.15, // yards a spot keeps off the receiver it is for
    offMan: 1.0, // the same for a man defender
    ease: 3, // yd/s a spot moves over at
    every: 0.2, // seconds between looks at whose spot is in the way
    idle: 0.3, // and at most while nothing is near it
    hold: true, // whether spots keep their offsets while the ball is in the air
    closing: 10, // yd/s two spots are taken to close at
    keep: 0.6, // seconds he holds to the way he gave
    hip: 2.2, // yards of cushion under which he stays on the hip he is on
    spare: 4.5, // yards apart freed man defenders drop
  },
  // Room kept by coverage itself. Any other crossing is left to solid.js.
  room: {
    on: true,
    own: 1.05, // yards he keeps between his center and that of the man he covers
    look: 0.6, // seconds ahead he sees that man coming into him
    ball: 1.0, // yards any defender keeps off the man the ball is thrown to until the last moments
    mate: 1.8, // yards two defenders going the same way keep apart
    mateBall: 1.4, // and two going for the same ball
    mateFrom: 0.8, // seconds after the snap before they spread
    together: 4, // yd/s against each other under which they are going together
    close: 1.1, // yards inside which they spread even while solid.js takes one round the other
    every: 0.1, // seconds between looks at those who are close
    scan: 0.3, // seconds between looks round for who is getting close
    acc: 10, // yd/s per second he steps aside with
    hard: 13, // and once they are close
    back: 5, // and comes out of it
    out: 6, // yd/s apart for each yard inside
    most: 3.4, // the most he steps aside at
    from: 0.15, // seconds after the snap before he does
    end: 1.0, // yards inside the end line he pulls up by before the throw
    clear: 4, // yards from the catch point
    last: 0.6, // and seconds before the ball arrives inside which nobody steps aside
  },
  // Contact inside the legal five yards.
  jam: {
    on: true,
    hands: 0.25, // yards over body distance at which his hands are on
    ride: 0.08, // and at which he rides a man he has hold of
    // Cutting a crosser.
    read: 0.8, // seconds after the snap from which he reads one
    every: 0.15, // seconds between looks for where to meet him
    seen: 2, // yd/s across the crosser has to be going
    reach: 9, // yards from which he takes him
    front: 1.5, // yards in front of him he has to be
    ahead: 1.5, // seconds ahead he looks for where to meet him
    slack: 0.15, // seconds late he will still try from
    into: 0.5, // share of body distance off his path he meets him
    roll: 0.5, // share of the crosser's pace he takes on as they meet
    quit: 1.8, // seconds he chases before letting it go
    pace: 0.9,
    gain: 3.5,
    feet: 1.15, // share of his braking he changes direction with
    carry: 1.2, // yards off him he carries him afterwards
    // Press.
    press: 2.4, // yards at the snap within which a press man jams
    step: 2.2, // yd/s he steps up to meet him at
    floor: 0.2, // yards off the line he comes no nearer than
    side: 0.55, // yards to the side of him he meets him
    hold: 0.28, // seconds his hands stay on
    by: 1.2, // seconds after the snap by which he gives it up
  },
  // A man defender whose man has run out of room at the sideline.
  outlet: {
    on: true,
  },
  hips: {
    fast: 5.0, // yd/s from which he turns
    off: 1.5, // radians off his chest from which he does
    faster: 6.1, // and the same for a quicker run
    offFast: 1.05,
    ask: 0.08, // seconds of that before he turns
    stop: 4.2, // yd/s under which he squares up again
    hold: 0.5, // least seconds he stays turned
    eyes: 1.15, // radians off the passer he keeps his chest within, where he can
    lean: 0.85, // and radians off his heading he leaves at least
    leanSlow: 1.4, // the same under `faster`
    least: 0.35, // the least he leaves
  },
};

// Defenders breaking on a ball in the air. Bodies in the way cost them a
// step on long balls taken in stride, and this wins most of it back.
export const CHASE = {
  on: true,
  // Going round others, as chasers do after the catch (solid-rules.js).
  give: 0.25, // share of a correction the one nearer the ball takes
  near: 4, // yards from the catch point inside which two don't steer round each other
  look: 0.45, // seconds ahead they see each other coming
  room: 0.02, // yards of daylight aimed for past a receiver
  long: 0.6, // seconds a detour lasts at most
  soft: 0.3,
  keep: 1, // share of his pace kept while bending round
  // The angle taken by a man who will be short of the ball.
  from: 12, // yards downfield from which he takes one
  deep: 4, // and yards more over which it comes in full
  stride: 4, // yd/s the receiver has to be going
  strideOver: 2, // and yd/s more over which it comes in full
  out: 3, // yards short from which he gives up on the ball itself (past any contest)
  over: 2, // and yards more over which he takes the whole angle
  lead: 0.8, // share of the full lead he takes
  most: 1.5, // seconds past the catch he looks ahead at most
  up: 0.5, // how much he expects the catcher to turn upfield (contact.js CONTACT.foresee)
};

const live = (state, d) => d.legs && d.cover && d.attrs.body === 2 && !(d.down > 0) && !state.drop.run && !state.screen && !state.scramble && !state.qbRunner && !state.tucked;

// The way his chest turns, given `target`, the way to what he watches.
// What he watches (d.faceTarget) stays as it is.
export function spaceFace(state, d, target, dt) {
  if (!live(state, d) || d.legs.bail) return target;
  const H = SPACE.hips;
  const S = d.legs.space || (d.legs.space = { turn: false, ask: 0, turnT: -1, way: 1 });
  const t = state.t;
  const sp = hypot(d.vx, d.vy);
  if (sp < 1 && !S.turn) {
    S.ask = 0;
    return target;
  }
  const head = atan2(d.vy, d.vx);
  let diff = angleDiff(target, head);
  const off = Math.abs(diff);
  if (!S.turn) {
    if ((sp > H.fast && off > H.off) || (sp > H.faster && off > H.offFast)) S.ask += dt;
    else S.ask = Math.max(0, S.ask - dt);
    if (S.ask < H.ask) return target;
    S.turn = true;
    S.turnT = t;
    S.way = diff >= 0 ? 1 : -1;
  } else if (t - S.turnT > H.hold && (sp < H.stop || off < 0.6)) {
    S.turn = false;
    S.ask = 0;
    return target;
  }
  // Straight away from what he watches, he keeps turning the way he began.
  if (off > 2.6 && Math.sign(diff) !== S.way) diff += S.way * 2 * Math.PI;
  else if (off > 0.3) S.way = diff > 0 ? 1 : -1;
  const span = Math.abs(diff);
  const lean = lerp(H.leanSlow, H.lean, clamp((sp - H.fast) / (H.faster - H.fast), 0, 1));
  // As far toward his heading as keeps the passer in view, and at least far
  // enough that he isn't sliding.
  let turn = Math.min(H.eyes, Math.max(0, span - H.least));
  turn = Math.max(turn, span - lean);
  return target + S.way * turn;
}

// ------------------------------------------------------------ spots

const len = (x, y) => Math.sqrt(x * x + y * y);
const spaced = (state) => state.solid === 1 && SPACE.on && !state.drop.run && !state.screen && !state.scramble && !state.qbRunner && !state.tucked;

// At the snap: gives coverage defender d his record. `state.spacing` holds
// what they share: when they next look round, who has a record, who is
// stepping aside now and whose hands may go on someone. Answer keys copy
// snaps over and over, so records hold only what is used. While none of
// this applies the record is off his legs, so movers need only look there.
export function startRoom(state, d) {
  if (state.solid !== 1 || !SPACE.on || state.drop.run || state.screen || d.attrs.body !== 2) return;
  const C = state.spacing || (state.spacing = { next: 0, scan: 0, split: 0, air: false, off: false, men: [], recs: [], watch: [], busy: [], hands: [], cut: -1, cutAt: -1 });
  const R = (d.legs.room = {
    t: -1, job: 0, on: null, x: d.x, y: d.y, ox: 0, oy: 0, gx: 0, gy: 0, fixed: false,
    sx: 0, sy: 0, wx: 0, wy: 0, held: false, hard: false, hip: 0,
    // Kept only once needed: whom he gave way to, and contact.
    gave: null, jam: null,
  });
  C.men.push(d);
  C.recs.push(R);
  if (d.cover.tech === "press") jamOf(state, d, R);
}

// d's record of the spot he was sent to and the room he is making, or null
// where none of this applies.
export function roomOf(state, d) {
  const R = d.legs ? d.legs.room : null;
  return R && !d.rush && !(d.down > 0) ? R : null;
}

// d's record of contact inside five yards, watched from now on for a jam.
export function jamOf(state, d, R) {
  if (!R.jam) R.jam = { rec: -1, end: -1, done: false, press: 0, at: -1, side: 0 };
  const H = state.spacing.hands;
  if (!H.includes(d)) H.push(d);
  return R.jam;
}

// Yards between middles at which d has his hands on r.
export const handsOn = (d, r) => gapOf(d, r) + SPACE.jam.hands;
export const jamming = (state, d) => SPACE.jam.on && !!d.legs && !!d.legs.room;

// Whether every defender looks for a crosser to cut on this step. They look
// together, so that one forecast of his route serves them all.
export function cutDue(state) {
  const C = state.spacing;
  const t = state.t;
  if (C.cutAt === t) return true;
  if (t < C.cut) return false;
  C.cutAt = t;
  C.cut = t + SPACE.jam.every;
  return true;
}

const fresh = (state, o) => {
  const R = o.legs ? o.legs.room : null;
  return R && state.t - R.t < 0.06 && !o.rush && !(o.down > 0) ? R : null;
};

// What the next spot one defender is steered to is for. Good only within
// the step it is named in (coverageStep clears it).
let tagOf = null;
let tagJob = 0;
let tagOn = null;

export function spotIs(state, d, job, r) {
  tagOf = d;
  tagJob = job;
  tagOn = r ? r.id : null;
}
export function untag() {
  tagOf = null;
}

// Notes a spot that isn't to be moved.
export function spotHeld(state, d, job, r, x, y) {
  const R = d.legs.room;
  if (!R) return;
  R.t = state.t;
  R.x = x;
  R.y = y;
  const on = r ? r.id : null;
  if (R.job !== job || R.on !== on || !R.fixed) {
    if ((R.on !== on && on !== null) || R.job === JOB.cut) state.spacing.scan = state.spacing.next = state.t;
    R.job = job;
    R.on = on;
    R.fixed = true;
    R.ox = R.oy = R.gx = R.gy = 0;
  }
}

// Which side of r a defender running with him takes, given the side `want`
// his technique asks for: the one he is on when he has no room to cross.
export function hipSide(state, d, r, want) {
  const R = d.legs ? d.legs.room : null;
  if (!R || !SPACE.spots.on) return want;
  const gx = d.x - r.x;
  const cush = d.y - r.y;
  if (R.hip !== 0 && R.hip !== want && (R.on === r.id || R.on === null)) {
    // He goes back across once he has the room, or the route has come to him.
    if (cush > SPACE.spots.hip + 1.5 || gx * want > 0.3) R.hip = 0;
    else return R.hip;
  }
  const has = gx > 0.2 ? 1 : gx < -0.2 ? -1 : want;
  if (has !== want && cush < SPACE.spots.hip && cush > -3 && gx < 6 && gx > -6) return (R.hip = has);
  if (R.hip !== 0) R.hip = 0;
  return want;
}

function turned(state, R, job, on, t) {
  const C = state.spacing;
  if (t - R.t > 0.3) R.ox = R.oy = R.gx = R.gy = 0;
  // A new man or the end of a jam is looked at once.
  if (C.air) {
    if (R.on !== on && on !== null && R.job !== JOB.ball && C.scan > t + SPACE.room.every) C.scan = C.next = t + SPACE.room.every;
  } else {
    if ((R.on !== on && on !== null) || R.fixed || t - R.t > 0.1) C.scan = C.next = t;
    if (C.split > t + SPACE.spots.every) C.split = C.next = t;
  }
  R.job = job;
  R.on = on;
  R.fixed = false;
}

// Eases his offset toward the one last worked out.
function ease(R, dt) {
  const mx = R.gx - R.ox;
  const my = R.gy - R.oy;
  const lim = SPACE.spots.ease * (dt > 0 && dt < 0.1 ? dt : 0.1);
  const m2 = mx * mx + my * my;
  if (m2 > lim * lim) {
    const k = lim / Math.sqrt(m2);
    R.ox += mx * k;
    R.oy += my * k;
  } else {
    R.ox = R.gx;
    R.oy = R.gy;
  }
}

function note(state, R, job, on, x, y) {
  const t = state.t;
  if (R.job !== job || R.on !== on || R.fixed) turned(state, R, job, on, t);
  if (R.ox !== R.gx || R.oy !== R.gy) ease(R, t - R.t);
  R.t = t;
  R.x = x;
  R.y = y;
  OUT.x = x + R.ox;
  OUT.y = y + R.oy;
  if (R.oy > 0 && OUT.y > END_LINE_OPP - 1) OUT.y = Math.max(y, END_LINE_OPP - 1);
  return OUT;
}

// The spot d goes to when coverage sends him to (x, y) for receiver r.
// How far it is moved over is worked out a few times a second (spaceAll).
// The answer is good until the next call.
export function spotFor(state, d, job, r, x, y) {
  const R = d.legs.room;
  if (R && state.solid) return note(state, R, job, r ? r.id : null, x, y);
  OUT.x = x;
  OUT.y = y;
  return OUT;
}

// spotFor, for whatever spotIs last named.
export function spotTagged(state, d, x, y) {
  const R = d.legs.room;
  if (R) return tagOf === d ? note(state, R, tagJob, tagOn, x, y) : note(state, R, JOB.idle, null, x, y);
  OUT.x = x;
  OUT.y = y;
  return OUT;
}

const OUT = { x: 0, y: 0 };

// Scratch for one round of splitting: each man's spot and job (-1 for none).
const SX = new Float64Array(16), SY = new Float64Array(16), SJ = new Int8Array(16);

// Works out how far each man's spot moves over.
function splitAll(state, C, t) {
  const S = SPACE.spots;
  const D = C.men;
  const n = Math.min(D.length, 16);
  let wait = S.idle;
  let deep = 0;
  for (let i = 0; i < n; i++) {
    const Q = C.recs[i];
    if (t - Q.t >= 0.06 || Q.job >= JOB.cut) {
      SJ[i] = -1;
      continue;
    }
    SJ[i] = Q.job;
    if (Q.job === JOB.square) {
      SX[i] = D[i].x;
      SY[i] = D[i].y;
    } else {
      SX[i] = Q.x + Q.gx;
      SY[i] = Q.y + Q.gy;
      if (Q.job === JOB.deep) deep++;
    }
  }
  for (let i = 0; i < n; i++) {
    if (SJ[i] < 0) continue;
    const R = C.recs[i];
    if (R.fixed) continue;
    const x = R.x;
    const y = R.y;
    OUT.x = x;
    OUT.y = y;
    const w = split(state, C, i, n, deep, R, R.job, R.on !== null ? state.byId[R.on] : null, x, y);
    if (w < wait) wait = w;
    let gx = OUT.x - x;
    let gy = OUT.y - y;
    if (gx === 0 && gy === 0 && R.gx === 0 && R.gy === 0) continue;
    if (gx !== 0) gx = clamp(x + gx, Math.min(x, 1), Math.max(x, FIELD_W - 1)) - x;
    if (gy !== 0) gy = clamp(y + gy, Math.min(y, state.los + 1), Math.max(y, END_LINE_OPP - 1)) - y;
    R.gx = gx;
    R.gy = gy;
    SX[i] = x + gx;
    SY[i] = y + gy;
  }
  return wait;
}

// Pushes OUT out to `off` from (cx, cy), toward where d is when it sits on it.
function offFrom(d, cx, cy, off) {
  let gx = OUT.x - cx;
  let gy = OUT.y - cy;
  if (gx * gx + gy * gy >= off * off) return;
  const g = len(gx, gy);
  let bx = d.x - cx;
  let by = d.y - cy;
  const b = len(bx, by);
  if (b > 0.1) {
    bx /= b;
    by /= b;
  } else {
    bx = d.legs.inside;
    by = 0;
  }
  // Mostly the way the spot leans, and his own side when it leans nowhere.
  const k = g / off;
  gx = (g > 1e-6 ? (gx / g) * k : 0) + bx * (1 - k);
  gy = (g > 1e-6 ? (gy / g) * k : 0) + by * (1 - k);
  const l = len(gx, gy);
  if (l < 0.2) {
    gx = bx;
    gy = by;
  } else {
    gx /= l;
    gy /= l;
  }
  OUT.x = cx + gx * off;
  OUT.y = cy + gy * off;
}


// Moves OUT off the receiver it is for and off any teammate's spot.
// Returns how long until it is worth looking again.
function split(state, C, me, n, deep, R, job, r, x, y) {
  const S = SPACE.spots;
  const d = C.men[me];
  const t = state.t;
  const ahead = job === JOB.bite || job === JOB.fake;
  const off = job === JOB.man ? S.offMan : S.off;
  // Yards to spare before anything could be in the way.
  let spare = 9;
  // Where the receiver will be as he gets to the spot.
  let cx = 0;
  let cy = 0;
  const body = !!r && !ahead && (r.status === "route" || r.status === "settled");
  if (body) {
    const T = clamp(len(x - d.x, y - d.y) / 8, 0.1, 0.4);
    cx = r.x + r.vx * T;
    cy = r.y + r.vy * T;
    spare = len(x - cx, y - cy) - off;
    offFrom(d, cx, cy, off);
  }
  if (job === JOB.deep && r && deep > 1 && bracket(state, d, R, r)) spare = 0;
  for (let i = 0; i < n; i++) {
    const qj = SJ[i];
    if (job > qj || i === me) continue;
    // Where he is going, or where he is when he isn't going anywhere.
    const qx = SX[i];
    const gx = OUT.x - qx;
    if (gx >= 6 || gx <= -6) continue;
    const qy = SY[i];
    const gy = OUT.y - qy;
    const g2 = gx * gx + gy * gy;
    if (g2 >= 36) continue;
    const apart = ahead && (qj === JOB.bite || qj === JOB.fake) ? S.tight : S.apart;
    if (g2 >= apart * apart) {
      spare = Math.min(spare, Math.sqrt(g2) - apart);
      continue;
    }
    const o = C.men[i];
    const Q = C.recs[i];
    if (o.rush || o.down > 0) continue;
    spare = 0;
    if (job === JOB.deep && Q.job === JOB.deep && Q.on === R.on) continue;
    const g = Math.sqrt(g2);
    // A teammate still far from his spot doesn't hold it yet.
    const far = len(o.x - qx, o.y - qy);
    if (far > S.near && far > len(d.x - x, d.y - y) + 2) continue;
    let share = 1;
    let G = R.gave;
    const same = !!G && G.with === o.id && t - G.t < S.keep;
    if (job === Q.job) {
      if (job === JOB.idle) share = 0.5;
      else {
        let gives;
        const H = Q.gave;
        if (same) gives = G.gives;
        else if (H && H.with === d.id && t - H.t < S.keep) gives = H.gives ? 0 : 1;
        else {
          const mine = len(d.x - x, d.y - y);
          gives = mine > far || (mine === far && d.id > o.id) ? 1 : 0;
        }
        if (!same) G = choose(d, o, R, gx, gy, g, gives);
        G.t = t;
        if (!gives) continue;
      }
    }
    if (!same) G = choose(d, o, R, gx, gy, g, 1);
    G.t = t;
    // Out along the way he chose until he is clear.
    const along = gx * G.ux + gy * G.uy;
    const across = g * g - along * along;
    const need = Math.sqrt(Math.max(0, apart * apart - across)) - along;
    if (need > 0) {
      OUT.x += G.ux * need * share;
      OUT.y += G.uy * need * share;
    }
  }
  if (body) offFrom(d, cx, cy, off);
  return spare > 0 ? clamp(spare / S.closing, S.every, S.idle) : S.every;
}

const gaveOf = (R) => R.gave || (R.gave = { with: null, side: 0, ux: 0, uy: 0, gives: 0, t: -1 });

// The way d gives to o: toward the side of him that d is on.
function choose(d, o, R, gx, gy, g, gives) {
  let ux = d.x - o.x;
  let uy = d.y - o.y;
  const b = len(ux, uy);
  if (b > 0.15) {
    ux /= b;
    uy /= b;
  } else {
    ux = d.id < o.id ? -1 : 1;
    uy = 0;
  }
  if (g > 0.3) {
    const k = g / SPACE.spots.apart;
    const vx = ux * (1 - k) + (gx / g) * k;
    const vy = uy * (1 - k) + (gy / g) * k;
    const l = len(vx, vy);
    if (l > 0.3) {
      ux = vx / l;
      uy = vy / l;
    }
  }
  const G = gaveOf(R);
  G.with = o.id;
  G.side = 0;
  G.ux = ux;
  G.uy = uy;
  G.gives = gives;
  return G;
}

// Deep men on one receiver: one either side of him, a third over the top.
function bracket(state, d, R, r) {
  const S = SPACE.spots;
  const D = state.spacing.men;
  let o = null;
  let Q = null;
  let left = 0;
  let right = 0;
  for (let i = 0; i < D.length; i++) {
    const m = D[i];
    const M = m.legs.room;
    if (M.job !== JOB.deep || M.on !== r.id || m === d || !fresh(state, m)) continue;
    if (len(M.x - R.x, M.y - R.y) > 5) continue;
    if (m.x < d.x || (m.x === d.x && m.id < d.id)) left++;
    else right++;
    if (!o || Math.abs(m.x - d.x) < Math.abs(o.x - d.x)) {
      o = m;
      Q = M;
    }
  }
  if (!o) return false;
  const t = state.t;
  const rx = r.x + r.vx * 0.3;
  if (left && right) {
    OUT.y = R.y + S.third;
    return true;
  }
  const G = gaveOf(R);
  const H = Q.gave;
  let side;
  if (G.with === o.id && G.side && t - G.t < S.keep) side = G.side;
  else if (H && H.with === d.id && H.side && t - H.t < S.keep) side = -H.side;
  else side = left ? 1 : -1;
  G.with = o.id;
  G.side = side;
  G.t = t;
  G.gives = 1;
  G.ux = side;
  G.uy = 0;
  // The man on the side the spot leans to keeps it; the other takes the far
  // shoulder, a step deeper.
  const lean = (R.x - rx) * side;
  if (lean < S.wide) OUT.x = rx + side * S.wide;
  if (lean < 0.3) OUT.y = R.y + S.level;
  return true;
}


// The landmark a freed man defender drops to: the middle hook for the first,
// and a hook of his own beside it for each one after.
export function spareZone(state, d) {
  const mid = state.zones.hookMid;
  if (!spaced(state) || !SPACE.spots.on) return mid;
  const Z = state.spareZones || (state.spareZones = {});
  if (Z[d.id]) return Z[d.id];
  const taken = [];
  for (const o of state.defense) {
    if (o === d || o.rush || !o.ai || !o.ai.assign) continue;
    const z = Z[o.id] || (o.ai.assign.t === "zone" ? state.zones[o.ai.assign.zone] : null);
    if (z && z.kind !== "deep") taken.push(z);
  }
  const w = SPACE.spots.spare;
  const lean = d.x < state.ballX ? -1 : 1;
  const tries = [[0, 0], [lean * w, 0], [-lean * w, 0], [0, 3.5], [lean * w * 1.8, 1.5], [-lean * w * 1.8, 1.5], [lean * w, 4], [-lean * w, 4]];
  let pick = tries[0];
  for (const c of tries) {
    const x = mid.lx + c[0];
    const y = mid.ld + c[1];
    if (!taken.some((z) => len(z.lx - x, z.ld - y) < w * 0.7)) {
      pick = c;
      break;
    }
  }
  Z[d.id] = pick[0] === 0 && pick[1] === 0 ? mid : { ...mid, lx: mid.lx + pick[0], ld: mid.ld + pick[1], x0: mid.x0 + pick[0] * 0.6, x1: mid.x1 + pick[0] * 0.6 };
  return Z[d.id];
}

// ------------------------------------------------------------ room

// Before d steers: takes off the step aside he carries, so that his own
// steering goes on underneath it.
export function unstep(d) {
  const R = d.legs.room;
  if (!R || !R.held) return;
  R.held = false;
  d.vx -= R.sx;
  d.vy -= R.sy;
}

// Whether d keeps off the receiver he is covering by himself, where a
// crossing between any other two is left to solid.js.
const keepsHip = (R) => R.job !== JOB.ball && R.job !== JOB.cut && R.job !== JOB.idle && !(R.jam && (R.jam.press === 1 || R.jam.press === 2));
// solid-catch.js leaves every defender's way round the target to this.
const offTarget = (b) => SPACE.room.ball > 0 && b.state === "air" && b.targetId != null && !b.throwaway;

// Whether coverage itself keeps d off receiver r now, so that nobody else
// need steer the two apart. Crossings with anyone else are left to solid.js.
export function keepsOff(state, d, r) {
  const R = d.legs ? d.legs.room : null;
  if (!R || R.t !== state.t || !SPACE.room.on || R.job === JOB.cut || state.t < SPACE.room.from || d.rush || d.down > 0) return false;
  const b = state.ball;
  if (b.state === "air") {
    if (!b.target || atCatch(state, d)) return false;
    if (b.targetId === r.id && offTarget(b)) return true;
  }
  return R.on === r.id && keepsHip(R);
}

const PUSH = { x: 0, y: 0, hard: false };

// Adds to PUSH the change of velocity that keeps d `gap` off o. (vx, vy) is
// d's velocity against o's, without the step he is already taking.
function off(d, R, rx, ry, vx, vy, gap, look, share) {
  const K = SPACE.room;
  const g2 = rx * rx + ry * ry;
  const vv = vx * vx + vy * vy;
  const tc = vv > 1 && look > 0 ? -(rx * vx + ry * vy) / vv : -1;
  let px = 0;
  let py = 0;
  if (tc > 0 && tc < look) {
    const mx = rx + vx * tc;
    const my = ry + vy * tc;
    if (mx * mx + my * my < gap * gap) {
      const v = Math.sqrt(vv);
      // Square to the way they close, on the side he is already on or
      // already stepping to.
      const qx = -vy / v;
      const qy = vx / v;
      const s = mx * qx + my * qy;
      const going = R.sx * qx + R.sy * qy;
      let side = s > 0.05 ? 1 : s < -0.05 ? -1 : 1;
      if ((going > 0.2 && s > -0.3) || (going < -0.2 && s < 0.3)) side = going > 0 ? 1 : -1;
      const need = Math.min(K.most, (gap - s * side) / Math.max(tc, 0.18));
      px = qx * side * need;
      py = qy * side * need;
      if (tc < 0.25) PUSH.hard = true;
    }
  }
  if (g2 < gap * gap) {
    const g = Math.sqrt(g2);
    const nx = g > 0.05 ? rx / g : d.legs.inside;
    const ny = g > 0.05 ? ry / g : 0;
    const out = (vx + px) * nx + (vy + py) * ny;
    const want = Math.min(K.most, (gap - g) * K.out);
    if (out < want) {
      px += nx * (want - out);
      py += ny * (want - out);
    }
    if (g < gap * 0.9) PUSH.hard = true;
  }
  PUSH.x += px * share;
  PUSH.y += py * share;
}

// Whether d is in the last moments at the catch point, which catch-body.js
// looks after.
export function atCatch(state, d) {
  const b = state.ball;
  if (b.state !== "air" || !b.target) return false;
  const M = b.meet;
  if (M && M.pace && M.pace[d.id]) return true;
  const K = SPACE.room;
  if (b.T - (state.t - b.releaseT) >= K.last) return false;
  const x = b.target.x - d.x;
  const y = b.target.y - d.y;
  return x * x + y * y < K.clear * K.clear;
}

// The share of the room between two defenders that d makes.
export function mateShare(state, d, o) {
  const A = fresh(state, d);
  const B = fresh(state, o);
  if (!B) return 1;
  if (!A) return 0;
  return shareOf(d, A, o, B);
}
function shareOf(d, A, o, B) {
  if (A.job === B.job) {
    if (A.job !== JOB.ball) return 0.5;
    // Going for the ball, the man nearer it has it.
    const a = len(A.x - d.x, A.y - d.y);
    const b = len(B.x - o.x, B.y - o.y);
    return a > b ? 0.85 : 0.15;
  }
  if (B.job >= JOB.square) return 1;
  if (A.job >= JOB.square) return 0;
  return A.job < B.job ? 0.7 : 0.3;
}

// Scratch for one look: where each man is, how he goes and the step he wants.
const CAP = 16;
const MX = new Float64Array(CAP), MY = new Float64Array(CAP), MVX = new Float64Array(CAP), MVY = new Float64Array(CAP);
const PX = new Float64Array(CAP), PY = new Float64Array(CAP);
const LIVE = new Uint8Array(CAP), HARD = new Uint8Array(CAP), SEEN = new Uint8Array(CAP);

// Pairs watched between looks round are kept in C.watch as one number each:
// i * 32 + (OWN | AIM | MATE + j).
const OWN = 0, AIM = 1, MATE = 2;

// What the ball asks of this look.
const NOW = { air: false, q: null, pace: null, late: false, x: 0, y: 0 };
function readBall(state, t) {
  const b = state.ball;
  NOW.air = b.state === "air";
  if (!NOW.air) {
    NOW.q = NOW.pace = null;
    NOW.late = false;
    return true;
  }
  if (!b.target) return false;
  NOW.q = offTarget(b) ? state.byId[b.targetId] || null : null;
  NOW.pace = b.meet && b.meet.pace ? b.meet.pace : null;
  NOW.late = b.T - (t - b.releaseT) < SPACE.room.last;
  NOW.x = b.target.x;
  NOW.y = b.target.y;
  return true;
}

// 0 out of it, 1 there but not to be moved, 2 free to step aside.
function take(C, i, t) {
  const d = C.men[i];
  const R = C.recs[i];
  SEEN[i] = 1;
  PX[i] = PY[i] = 0;
  HARD[i] = 0;
  if (t - R.t >= 0.06 || d.down > 0 || d.rush) return (LIVE[i] = 0);
  const x = (MX[i] = d.x);
  const y = (MY[i] = d.y);
  MVX[i] = R.held ? d.vx - R.sx : d.vx;
  MVY[i] = R.held ? d.vy - R.sy : d.vy;
  if (R.t !== t || R.job === JOB.cut) return (LIVE[i] = 1);
  if (NOW.air) {
    if (NOW.pace !== null && NOW.pace[d.id]) return (LIVE[i] = 1);
    if (NOW.late) {
      const c = SPACE.room.clear;
      if ((NOW.x - x) * (NOW.x - x) + (NOW.y - y) * (NOW.y - y) < c * c) return (LIVE[i] = 1);
    }
  }
  return (LIVE[i] = 2);
}

// The receiver man i keeps off by himself, or null.
function ownMan(state, C, i) {
  const R = C.recs[i];
  if (R.on === null || !keepsHip(R)) return null;
  const r = state.byId[R.on];
  if (!r || r === NOW.q || (r.status !== "route" && r.status !== "settled")) return null;
  return r.contact && r.contact.by === C.men[i].id ? null : r;
}

// Whether man i and receiver r could need a step aside before the next look.
function nears(i, r) {
  const K = SPACE.room;
  const rx = MX[i] - r.x;
  const ry = MY[i] - r.y;
  const g2 = rx * rx + ry * ry;
  if (g2 < 6) return true;
  if (g2 > 196) return false;
  const wx = MVX[i] - r.vx;
  const wy = MVY[i] - r.vy;
  const vv = wx * wx + wy * wy;
  const c = rx * wx + ry * wy;
  if (c >= 0 || vv <= 1) return g2 < 8;
  const tc = -c / vv;
  if (tc > K.look + K.scan) return false;
  const mx = rx + wx * tc;
  const my = ry + wy * tc;
  return mx * mx + my * my < 6;
}

// Whether anyone needs another look before the next look round.
let soon = false;

function offMan(C, i, r, least) {
  const rx = MX[i] - r.x;
  const ry = MY[i] - r.y;
  const wx = MVX[i] - r.vx;
  const wy = MVY[i] - r.vy;
  const look = SPACE.room.look;
  const g2 = rx * rx + ry * ry;
  if (g2 >= 1.3) {
    // Not closing, or not yet.
    const c = rx * wx + ry * wy;
    if (c >= 0) {
      if (g2 < 2.5) soon = true;
      return;
    }
    const vv = wx * wx + wy * wy;
    if (vv <= 1 || -c >= look * vv) {
      if (g2 < 4 || (vv > 1 && -c < (look + SPACE.room.scan) * vv)) soon = true;
      return;
    }
  }
  soon = true;
  const d = C.men[i];
  PUSH.x = PUSH.y = 0;
  PUSH.hard = false;
  off(d, C.recs[i], rx, ry, wx, wy, Math.max(least, gapOf(d, r) + 0.2), look, 1);
  PX[i] += PUSH.x;
  PY[i] += PUSH.y;
  if (PUSH.hard) HARD[i] = 1;
}

function part(i, nx, ny, vx, vy, g, gap, share) {
  const K = SPACE.room;
  const out = (vx + PX[i]) * nx + (vy + PY[i]) * ny;
  const want = Math.min(K.most, (gap - g) * K.out);
  if (out < want) {
    PX[i] += nx * (want - out) * share;
    PY[i] += ny * (want - out) * share;
  }
  if (g < gap * 0.9) HARD[i] = 1;
}

function offMate(C, i, j) {
  const K = SPACE.room;
  const rx = MX[i] - MX[j];
  const ry = MY[i] - MY[j];
  const g2 = rx * rx + ry * ry;
  const A = C.recs[i];
  const B = C.recs[j];
  const ga = A.job === JOB.ball ? K.mateBall : K.mate;
  const gb = B.job === JOB.ball ? K.mateBall : K.mate;
  const far = (ga > gb ? ga : gb) + 0.6;
  if (g2 < far * far) soon = true;
  if (g2 >= ga * ga && g2 >= gb * gb) return;
  const vx = MVX[i] - MVX[j];
  const vy = MVY[i] - MVY[j];
  // Crossing at speed is for solid.js; this is for men going together.
  if (vx * vx + vy * vy > K.together * K.together) return;
  const d = C.men[i];
  const o = C.men[j];
  // Nor is he steered twice while solid.js takes him round this one.
  if (g2 > K.close * K.close && ((d.solid && d.solid.of === o.id) || (o.solid && o.solid.of === d.id))) return;
  const share = shareOf(d, A, o, B);
  const g = Math.sqrt(g2);
  const nx = g > 0.05 ? rx / g : d.legs.inside;
  const ny = g > 0.05 ? ry / g : 0;
  if (share > 0 && g < ga && LIVE[i] === 2 && A.job !== JOB.square) part(i, nx, ny, vx, vy, g, ga, share);
  if (share < 1 && g < gb && LIVE[j] === 2 && B.job !== JOB.square) part(j, -nx, -ny, -vx, -vy, g, gb, 1 - share);
}

// Finds every pair that may need a step aside before the next such look.
function scan(state, C, t, n) {
  const K = SPACE.room;
  const W = C.watch;
  W.length = 0;
  for (let i = 0; i < n; i++) {
    if (take(C, i, t) !== 2) continue;
    const r = ownMan(state, C, i);
    if (r && nears(i, r)) W.push(i * 32 + OWN);
    if (NOW.q && nears(i, NOW.q)) W.push(i * 32 + AIM);
  }
  if (K.mate > 0 && t + K.scan >= K.mateFrom) {
    const reach = Math.max(K.mate, K.mateBall);
    const far = reach + K.together * K.scan;
    for (let i = 0; i < n; i++) {
      if (!LIVE[i]) continue;
      for (let j = i + 1; j < n; j++) {
        const rx = MX[i] - MX[j];
        if (rx > far || rx < -far || !LIVE[j] || (LIVE[i] === 1 && LIVE[j] === 1)) continue;
        const ry = MY[i] - MY[j];
        const g2 = rx * rx + ry * ry;
        if (g2 >= far * far) continue;
        if (g2 >= reach * reach) {
          const vx = MVX[i] - MVX[j];
          const vy = MVY[i] - MVY[j];
          const near = reach + (Math.sqrt(vx * vx + vy * vy) + 1.5) * K.scan;
          if (g2 >= near * near) continue;
        }
        W.push(i * 32 + MATE + j);
      }
    }
  }
}

// Works out the step aside each watched man wants.
function follow(state, C, t, n, fresh) {
  const K = SPACE.room;
  const W = C.watch;
  soon = false;
  if (!fresh) for (let i = 0; i < n; i++) SEEN[i] = 0;
  for (let k = 0; k < W.length; k++) {
    const i = W[k] >> 5;
    const w = W[k] & 31;
    if (!SEEN[i]) take(C, i, t);
    if (w >= MATE) {
      const j = w - MATE;
      if (!SEEN[j]) take(C, j, t);
      if (LIVE[i] && LIVE[j] && t >= K.mateFrom) offMate(C, i, j);
    } else if (LIVE[i] === 2) {
      if (w === AIM) {
        if (NOW.q) offMan(C, i, NOW.q, K.ball);
      } else {
        const r = ownMan(state, C, i);
        if (r) offMan(C, i, r, K.own);
      }
    }
  }
  const B = C.busy;
  for (let k = 0; k < B.length; k++) if (!SEEN[B[k]]) {
    const R = C.recs[B[k]];
    R.wx = R.wy = 0;
  }
  for (let i = 0; i < n; i++) {
    if (!SEEN[i]) continue;
    const R = C.recs[i];
    let wx = PX[i];
    let wy = PY[i];
    if (wx === 0 && wy === 0) {
      if (R.wx !== 0 || R.wy !== 0) R.wx = R.wy = 0;
      continue;
    }
    const w = len(wx, wy);
    if (w > K.most) {
      wx *= K.most / w;
      wy *= K.most / w;
    }
    if ((MX[i] < 1 && wx < 0) || (MX[i] > FIELD_W - 1 && wx > 0)) wx = 0;
    if (wy > 0 && MY[i] > END_LINE_OPP - END_NEAR) wy = Math.min(wy, endLeft(C.men[i], MVY[i]));
    if (R.wx === 0 && R.wy === 0 && R.sx === 0 && R.sy === 0 && (wx !== 0 || wy !== 0)) B.push(i);
    R.wx = wx;
    R.wy = wy;
    R.hard = HARD[i] === 1;
  }
}

// Yards from the end line within which a step toward it is looked at.
const END_NEAR = 12;

// The fastest d may go toward the end line and still pull up inside it.
// Before the throw that is a little sooner than engine.js asks, which
// leaves room for a nudge from another body and for coasting out a sack.
const endPace = (d, end) => Math.sqrt(2 * d.attrs.decel * Math.max(0, END_LINE_OPP - end - d.y));
// What is left of that for a step aside on top of his own pace `vy`.
const endLeft = (d, vy) => Math.max(0, endPace(d, SPACE.room.end) - vy);

// After d has steered: holds him inside the end line.
export function holdInside(state, d) {
  if (d.vy > 0 && d.y > END_LINE_OPP - END_NEAR && state.los >= 80 && state.phase === "live" && d.legs && d.legs.room) {
    const most = endPace(d, SPACE.room.end);
    if (d.vy > most) d.vy = most;
  }
}

// Takes the records off their legs, or puts them back.
function shelve(C, off) {
  C.off = off;
  C.watch.length = 0;
  for (let i = 0; i < C.men.length; i++) {
    const R = C.recs[i];
    R.ox = R.oy = R.gx = R.gy = 0;
    R.t = -1;
    C.men[i].legs.room = off ? null : R;
  }
}

function tick(state, C, t) {
  const K = SPACE.room;
  const S = SPACE.spots;
  const ph = state.phase;
  if (ph !== "live" && ph !== "air") {
    // Over for this snap once the ball is caught.
    if (!C.off) shelve(C, true);
    C.next = 1e9;
    return;
  }
  if (ph === "air" && !C.air) {
    C.air = true;
    C.scan = t;
  }
  if (t >= C.scan) {
    if (!spaced(state)) {
      // A scramble may yet end.
      if (!C.off) shelve(C, true);
      C.next = C.scan = t + 0.1;
      return;
    }
    if (C.off) {
      shelve(C, false);
      C.next = t + 1e-3;
      return;
    }
  }
  if (S.on && t >= C.split) {
    // In the air he has a moment left in coverage: spots keep their offsets.
    if (C.air && S.hold) C.split = 1e9;
    else C.split = t + splitAll(state, C, t) - 1e-6;
  }
  let next = t + K.scan;
  if (K.on) {
    const n = Math.min(C.men.length, CAP);
    if (t < K.from) next = C.scan = K.from;
    else if (t >= C.scan) {
      C.scan = t + K.scan - 1e-6;
      soon = false;
      if (readBall(state, t)) {
        scan(state, C, t, n);
        follow(state, C, t, n, true);
      } else {
        C.watch.length = 0;
        for (const i of C.busy) C.recs[i].wx = C.recs[i].wy = 0;
      }
      NOW.q = NOW.pace = null;
      next = soon ? t + K.every - 1e-6 : C.scan;
    } else {
      soon = false;
      if (C.watch.length && readBall(state, t)) follow(state, C, t, n, false);
      NOW.q = NOW.pace = null;
      next = soon && C.watch.length ? Math.min(t + K.every - 1e-6, C.scan) : C.scan;
    }
  } else C.scan = next - 1e-6;
  C.next = S.on && C.split < next ? C.split : next;
}

// Once a step, after every defender has steered.
export function spaceAll(state, dt) {
  const C = state.spacing;
  if (!C) return;
  const t = state.t;
  if (t >= C.next) tick(state, C, t);
  else if (!C.air && !C.off && state.phase === "air") {
    // Everyone has a new man to keep off.
    C.scan = t;
    tick(state, C, t);
  }
  const B = C.busy;
  if (B.length === 0) return;
  const K = SPACE.room;
  const M = C.air ? state.ball.meet : null;
  for (let k = B.length - 1; k >= 0; k--) {
    const d = C.men[B[k]];
    const R = C.recs[B[k]];
    let gone = false;
    if (R.held) {
      // Something else moved him this step: the step aside stays in his legs.
      R.held = false;
      gone = true;
    } else if (M && M.pace && M.pace[d.id]) gone = true;
    else if (R.t !== t || d.down > 0 || d.rush) {
      // Whatever moves him now starts from the speed he had.
      if (R.sy > 0 && d.y > END_LINE_OPP - END_NEAR) R.sy = Math.min(R.sy, endLeft(d, d.vy));
      d.vx += R.sx;
      d.vy += R.sy;
      gone = true;
    } else {
      const idle = R.wx === 0 && R.wy === 0;
      let cx = R.wx - R.sx;
      let cy = R.wy - R.sy;
      if (cx !== 0 || cy !== 0) {
        const c = len(cx, cy);
        const lim = (idle ? K.back : R.hard ? K.hard : K.acc) * dt;
        if (c > lim) {
          cx *= lim / c;
          cy *= lim / c;
          R.sx += cx;
          R.sy += cy;
        } else {
          R.sx = R.wx;
          R.sy = R.wy;
        }
      }
      // (engine.js has held his own pace inside the end line already.)
      if (R.sy > 0 && d.y > END_LINE_OPP - END_NEAR) R.sy = Math.min(R.sy, endLeft(d, d.vy));
      if (R.sx === 0 && R.sy === 0) gone = true;
      else {
        d.vx += R.sx;
        d.vy += R.sy;
        R.held = true;
      }
    }
    if (gone) {
      R.sx = R.sy = R.wx = R.wy = 0;
      B[k] = B[B.length - 1];
      B.pop();
    }
  }
}

// Where r will pull up, once he is braking for the sideline or working back
// off it; otherwise null. Anyone covering him can see that much.
export function outletEnd(r) {
  const run = r.route ? r.route.run : null;
  if (!run || !run.wall || run.left || r.status !== "route" || !SPACE.outlet.on) return null;
  const end = run.legs[run.legs.length - 1];
  return end && end.wall ? end : null;
}

// ------------------------------------------------------------ chase

// Whether d broke on the ball in the air this step.
export function onBall(state, d) {
  const R = d.legs ? d.legs.room : null;
  return !!R && R.job === JOB.ball && R.t === state.t && !d.rush && !(d.down > 0);
}

// Whether catch-body.js is moving d to the ball.
export const pacedTo = (state, d) => {
  const M = state.ball.meet;
  return !!M && !!M.pace && !!M.pace[d.id];
};

// Seconds until a man at the origin going `s` meets one at (rx, ry) going
// (vx, vy), or -1.
function meetIn(rx, ry, vx, vy, s) {
  const a = vx * vx + vy * vy - s * s;
  const b = 2 * (rx * vx + ry * vy);
  const c = rx * rx + ry * ry;
  if (a > -1e-6 && a < 1e-6) return b < 0 ? -c / b : -1;
  const q2 = b * b - 4 * a * c;
  if (q2 < 0) return -1;
  const q = Math.sqrt(q2);
  const t1 = (-b - q) / (2 * a);
  const t2 = (-b + q) / (2 * a);
  const lo = t1 < t2 ? t1 : t2;
  const hi = t1 < t2 ? t2 : t1;
  return lo > 0 ? lo : hi > 0 ? hi : -1;
}

// Where d runs while a ball is in the air, given (x, y) where it comes
// down, `remain` seconds off, and `top`, the pace he breaks at. A man who
// can get there in time goes for the ball. One who will be well short of a
// long ball taken in stride runs at where he can meet the catcher, as he
// would once it is caught. The answer is good until the next call.
export function chaseAim(state, d, x, y, remain, top) {
  OUT.x = x;
  OUT.y = y;
  const K = CHASE;
  if (!K.on || !d.legs.room) return OUT;
  const D = state.drop;
  if (!D || D.run || D.rpo || D.option || D.shovel || state.rpoRun) return OUT;
  const b = state.ball;
  const px = b.target.x;
  const py = b.target.y;
  const deep = (py - state.los - K.from) / K.deep;
  if (deep <= 0 || py > GOAL_OPP - 1 || !b.targetId || b.throwaway) return OUT;
  const dx = px - d.x;
  const dy = py - d.y;
  const g = len(dx, dy);
  if (g <= K.out) return OUT;
  const r = state.byId[b.targetId];
  if (!r) return OUT;
  const rv = len(r.vx, r.vy);
  let w = clamp(deep, 0, 1) * clamp((rv - K.stride) / K.strideOver, 0, 1);
  if (w <= 0) return OUT;
  const v = (d.vx * dx + d.vy * dy) / g;
  const late = closeTime(d, g, v, top) - remain;
  if (late <= 0) return OUT;
  const short = Math.min(g, late * top * 0.9);
  w *= clamp((short - K.out) / K.over, 0, 1);
  if (w <= 0) return OUT;
  // Where the catcher is going.
  const turn = K.up * clamp((short - 2) / 8, 0, 1);
  const up = clamp(rv, 3.5, 6.5);
  const cx = r.vx * (1 - turn);
  const cy = lerp(r.vy, Math.max(r.vy, up * 0.8), turn);
  const eff = lerp(Math.max(3, v), top, 0.75);
  // From about where he will be when it is caught.
  const left = Math.max(0, g - eff * remain) / g;
  let ti = meetIn(dx * left, dy * left, cx, cy, eff);
  if (ti < 0 || ti > K.most) ti = K.most;
  const ahead = ti * K.lead * w;
  OUT.x = clamp(x + cx * ahead, 0.8, FIELD_W - 0.8);
  OUT.y = Math.min(y + cy * ahead, GOAL_OPP + 1);
  return OUT;
}
