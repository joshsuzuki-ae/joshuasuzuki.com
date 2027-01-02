// How coverage defenders share the field with other bodies (coverage.js,
// cover-move.js).
//   spots  two men on one receiver take opposite sides or different levels,
//          no two men are sent to one spot, and a spot is kept off the
//          receiver it is for;
//   room   a defender stays on the hip of the man he covers, keeps off the
//          man the ball is thrown to, and two defenders going the same way
//          spread out. Crossings between any other two are left to solid.js;
//   jam    press and cut-crosser contact inside five yards (cover-move.js);
//   hips   a defender going faster than a shuffle or a pedal carries turns
//          his chest toward the way he is going. Only the way his body
//          faces changes: his path and what he watches stay put.
// Spots and room are for snaps with solid bodies (state.solid). Receivers
// keep their lines. The last moments at the catch are left alone.

import { clamp, lerp, angleDiff } from "./geom.js";
import { FIELD_WIDTH as FIELD_W, END_LINE_OPP } from "./field.js";
import { hypot, atan2 } from "./math.js";
import { gapOf } from "./solid-read.js";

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
    every: 0.1, // seconds between looks at whose spot is in the way
    keep: 0.6, // seconds he holds to the way he gave
    hip: 2.2, // yards of cushion under which he stays on the hip he is on
    spare: 4.5, // yards apart freed man defenders drop
  },
  // Room kept by coverage itself. Any other crossing is left to solid.js.
  room: {
    on: true,
    own: 0.95, // yards he keeps between his center and that of the man he covers
    look: 0.6, // seconds ahead he sees that man coming into him
    keep: 0.5, // seconds he holds to the side he chose
    ball: 0.9, // yards any defender keeps off the man the ball is thrown to until the last moments
    mate: 1.8, // yards two defenders going the same way keep apart
    mateBall: 1.4, // and two going for the same ball
    mateFrom: 0.8, // seconds after the snap before they spread
    together: 4, // yd/s against each other under which they are going together
    close: 1.1, // yards inside which they spread even while solid.js takes one round the other
    every: 0.05, // seconds between looks
    acc: 10, // yd/s per second he steps aside with
    hard: 13, // and once they are close
    back: 5, // and comes out of it
    out: 5, // yd/s apart for each yard inside
    most: 3.4, // the most he steps aside at
    from: 0.15, // seconds after the snap before he does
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
    every: 0.1, // seconds between looks for where to meet him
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

// d's record of the spot he was sent to and the room he is making, or null
// where none of this applies.
export function roomOf(state, d) {
  if (!spaced(state)) return null;
  const L = d.legs;
  if (!L || !d.cover || d.attrs.body !== 2 || d.down > 0 || d.rush) return null;
  return L.room || (L.room = {
    t: -1, job: 0, on: null, x: d.x, y: d.y, ox: 0, oy: 0, gx: 0, gy: 0, next: -1,
    tag: 0, tagOn: null, tagT: -1,
    with: null, side: 0, ux: 0, uy: 0, gives: 0, withT: -1,
    hipOn: null, hip: 0,
    sx: 0, sy: 0, wx: 0, wy: 0, held: false, hard: false, look: -1, by: null, way: 0, byT: -1,
    jam: -1, jamEnd: -1, pressed: false, press: 0, pressT: -1, pressSide: 0, cutLook: -1,
  });
}

// Yards between middles at which d has his hands on r.
export const handsOn = (d, r) => gapOf(d, r) + SPACE.jam.hands;
export const jamming = (state, d) => SPACE.jam.on && !!roomOf(state, d);

const fresh = (state, o) => {
  const R = o.legs ? o.legs.room : null;
  return R && state.t - R.t < 0.06 && !o.rush && !(o.down > 0) ? R : null;
};

// Names what the next spot d is steered to is for.
export function spotIs(state, d, job, r) {
  const R = roomOf(state, d);
  if (!R) return;
  R.tag = job;
  R.tagOn = r ? r.id : null;
  R.tagT = state.t;
}

// Notes a spot that isn't to be moved.
export function spotHeld(state, d, job, r, x, y) {
  const R = roomOf(state, d);
  if (!R) return;
  R.t = state.t;
  R.job = job;
  R.on = r ? r.id : null;
  R.x = x;
  R.y = y;
  R.ox = R.oy = R.gx = R.gy = 0;
  R.next = -1;
}

// Which side of r a defender running with him takes, given the side `want`
// his technique asks for: the one he is on when he has no room to cross.
export function hipSide(state, d, r, want) {
  const R = SPACE.spots.on ? roomOf(state, d) : null;
  if (!R) return want;
  const gx = d.x - r.x;
  const cush = d.y - r.y;
  if (R.hipOn === r.id && R.hip !== want) {
    // He goes back across once he has the room, or the route has come to him.
    if (cush > SPACE.spots.hip + 1.5 || gx * want > 0.3) R.hip = want;
    return R.hip;
  }
  const has = Math.abs(gx) > 0.2 ? Math.sign(gx) : want;
  R.hipOn = r.id;
  R.hip = has !== want && cush < SPACE.spots.hip && cush > -3 && Math.abs(gx) < 6 ? has : want;
  return R.hip;
}

const OUT = { x: 0, y: 0 };

// Pushes OUT out to `off` from (cx, cy), toward where d is when it sits on it.
function offFrom(d, cx, cy, off, lean) {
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
    bx = lean;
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

// The spot d goes to when coverage sends him to (x, y) for receiver r.
// The answer is good until the next call.
export function spotFor(state, d, job, r, x, y, dt) {
  OUT.x = x;
  OUT.y = y;
  const R = roomOf(state, d);
  if (!R) return OUT;
  const S = SPACE.spots;
  const t = state.t;
  const on = r ? r.id : null;
  if (t - R.t > 0.3) R.ox = R.oy = 0;
  if (job !== R.job || on !== R.on) R.next = -1;
  R.t = t;
  R.job = job;
  R.on = on;
  R.x = x;
  R.y = y;
  if (!S.on) return OUT;
  if (t >= R.next) {
    R.next = t + S.every;
    split(state, d, R, job, r, x, y);
    R.gx = OUT.x - x;
    R.gy = OUT.y - y;
    OUT.x = x;
    OUT.y = y;
  }
  if (R.gx === 0 && R.gy === 0 && R.ox === 0 && R.oy === 0) return OUT;
  let mx = R.gx - R.ox;
  let my = R.gy - R.oy;
  const m = len(mx, my);
  const lim = S.ease * dt;
  if (m > lim) {
    mx *= lim / m;
    my *= lim / m;
    R.ox += mx;
    R.oy += my;
  } else {
    R.ox = R.gx;
    R.oy = R.gy;
  }
  if (R.ox !== 0 || R.oy !== 0) {
    OUT.x = clamp(x + R.ox, Math.min(x, 1), Math.max(x, FIELD_W - 1));
    OUT.y = clamp(y + R.oy, Math.min(y, state.los + 1), Math.max(y, END_LINE_OPP - 1));
  }
  return OUT;
}

// Moves OUT off the receiver it is for and off any teammate's spot.
function split(state, d, R, job, r, x, y) {
  const S = SPACE.spots;
  const t = state.t;
  const ahead = job === JOB.bite || job === JOB.fake;
  const off = job === JOB.man ? S.offMan : S.off;
  // Where the receiver will be as he gets to the spot.
  let cx = 0;
  let cy = 0;
  const body = !!r && !ahead && (r.status === "route" || r.status === "settled");
  if (body) {
    const T = clamp(len(x - d.x, y - d.y) / 8, 0.1, 0.4);
    cx = r.x + r.vx * T;
    cy = r.y + r.vy * T;
    offFrom(d, cx, cy, off, d.legs.inside);
  }
  const D = state.defense;
  if (job === JOB.deep && r) bracket(state, d, R, r);
  for (let i = 0; i < D.length; i++) {
    const o = D[i];
    const Q = o.legs ? o.legs.room : null;
    if (!Q || o === d || Q.job >= JOB.cut || job > Q.job) continue;
    // Where he is going, or where he is when he isn't going anywhere.
    const qx = Q.job === JOB.square ? o.x : Q.x + Q.ox;
    const qy = Q.job === JOB.square ? o.y : Q.y + Q.oy;
    const apart = ahead && (Q.job === JOB.bite || Q.job === JOB.fake) ? S.tight : S.apart;
    const gx = OUT.x - qx;
    const gy = OUT.y - qy;
    if (gx * gx + gy * gy >= apart * apart) continue;
    if (!fresh(state, o)) continue;
    if (job === JOB.deep && Q.job === JOB.deep && Q.on === R.on) continue;
    const g = len(gx, gy);
    // A teammate still far from his spot doesn't hold it yet.
    const far = len(o.x - qx, o.y - qy);
    if (far > S.near && far > len(d.x - x, d.y - y) + 2) continue;
    let share = 1;
    const same = R.with === o.id && t - R.withT < S.keep;
    if (job === Q.job) {
      if (job === JOB.idle) share = 0.5;
      else {
        let gives;
        if (same) gives = R.gives;
        else if (Q.with === d.id && t - Q.withT < S.keep) gives = Q.gives ? 0 : 1;
        else {
          const mine = len(d.x - x, d.y - y);
          gives = mine > far || (mine === far && d.id > o.id) ? 1 : 0;
        }
        if (!same) choose(d, o, R, gx, gy, g, gives);
        R.withT = t;
        if (!gives) continue;
      }
    }
    if (!same) choose(d, o, R, gx, gy, g, 1);
    R.withT = t;
    // Out along the way he chose until he is clear.
    const along = gx * R.ux + gy * R.uy;
    const across = g * g - along * along;
    const need = Math.sqrt(Math.max(0, apart * apart - across)) - along;
    if (need > 0) {
      OUT.x += R.ux * need * share;
      OUT.y += R.uy * need * share;
    }
  }
  if (body) offFrom(d, cx, cy, off, d.legs.inside);
}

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
  R.with = o.id;
  R.side = 0;
  R.ux = ux;
  R.uy = uy;
  R.gives = gives;
}

// Deep men on one receiver: one either side of him, a third over the top.
function bracket(state, d, R, r) {
  const S = SPACE.spots;
  const D = state.defense;
  let o = null;
  let Q = null;
  let left = 0;
  let right = 0;
  for (let i = 0; i < D.length; i++) {
    const m = D[i];
    const M = m.legs ? m.legs.room : null;
    if (!M || M.job !== JOB.deep || M.on !== r.id || m === d || !fresh(state, m)) continue;
    if (len(M.x - R.x, M.y - R.y) > 5) continue;
    if (m.x < d.x || (m.x === d.x && m.id < d.id)) left++;
    else right++;
    if (!o || Math.abs(m.x - d.x) < Math.abs(o.x - d.x)) {
      o = m;
      Q = M;
    }
  }
  if (!o) return;
  const t = state.t;
  const rx = r.x + r.vx * 0.3;
  if (left && right) {
    OUT.y = R.y + S.third;
    return;
  }
  let side;
  if (R.with === o.id && R.side && t - R.withT < S.keep) side = R.side;
  else if (Q.with === d.id && Q.side && t - Q.withT < S.keep) side = -Q.side;
  else side = left ? 1 : -1;
  R.with = o.id;
  R.side = side;
  R.withT = t;
  R.gives = 1;
  R.ux = side;
  R.uy = 0;
  // The man on the side the spot leans to keeps it; the other takes the far
  // shoulder, a step deeper.
  const lean = (R.x - rx) * side;
  if (lean < S.wide) OUT.x = rx + side * S.wide;
  if (lean < 0.3) OUT.y = R.y + S.level;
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
const keepsHip = (R) => SPACE.room.on && R.job !== JOB.ball && R.job !== JOB.cut && R.job !== JOB.idle && R.press !== 1 && R.press !== 2;
// solid-catch.js leaves every defender's way round the target to this.
const offTarget = (b) => SPACE.room.ball > 0 && b.state === "air" && b.targetId != null && !b.throwaway;

// Whether coverage itself keeps d off receiver r now, so that nobody else
// need steer the two apart. Crossings with anyone else are left to solid.js.
export function keepsOff(state, d, r) {
  const R = d.legs ? d.legs.room : null;
  if (!R || R.t !== state.t || !SPACE.room.on || R.job === JOB.cut || state.t < SPACE.room.from || !spaced(state) || d.rush || d.down > 0) return false;
  const b = state.ball;
  if (b.state === "air") {
    if (!b.target || atCatch(state, d)) return false;
    if (b.targetId === r.id && offTarget(b)) return true;
  }
  return keepsHip(R) && R.on === r.id;
}

const PUSH = { x: 0, y: 0, hard: false };

// Adds to PUSH the change of velocity that keeps d `gap` off o. (vx, vy) is
// d's velocity against o's, without the step he is already taking.
function off(state, d, o, R, rx, ry, vx, vy, gap, look, share) {
  const K = SPACE.room;
  const g = len(rx, ry);
  const vv = vx * vx + vy * vy;
  const tc = vv > 1 ? -(rx * vx + ry * vy) / vv : -1;
  let px = 0;
  let py = 0;
  if (tc > 0 && tc < look) {
    const mx = rx + vx * tc;
    const my = ry + vy * tc;
    if (mx * mx + my * my < gap * gap) {
      const v = Math.sqrt(vv);
      // Square to the way they close, on the side he is already on.
      const qx = -vy / v;
      const qy = vx / v;
      const s = mx * qx + my * qy;
      let side = Math.abs(s) > 0.05 ? Math.sign(s) : 1;
      if (R.by === o.id && state.t - R.byT < K.keep && s * R.way > -0.3) side = R.way;
      R.by = o.id;
      R.way = side;
      R.byT = state.t;
      const need = Math.min(K.most, (gap - s * side) / Math.max(tc, 0.18));
      px = qx * side * need;
      py = qy * side * need;
      if (tc < 0.25) PUSH.hard = true;
    }
  }
  if (g < gap) {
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
  return b.T - (state.t - b.releaseT) < K.last && len(b.target.x - d.x, b.target.y - d.y) < K.clear;
}

// The share of the room between two defenders that d makes.
export function mateShare(state, d, o) {
  const A = fresh(state, d);
  const B = fresh(state, o);
  if (!B) return 1;
  if (!A) return 0;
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

// Works out the step aside d wants now.
function want(state, d, R, air) {
  const K = SPACE.room;
  PUSH.x = PUSH.y = 0;
  PUSH.hard = false;
  const bvx = d.vx;
  const bvy = d.vy;
  const b = state.ball;
  const ball = R.job === JOB.ball;
  const to = air && offTarget(b) ? b.targetId : null;
  const id = keepsHip(R) ? R.on : null;
  const r = id != null && id !== to ? state.byId[id] : null;
  if (r) {
    const rx = d.x - r.x;
    const ry = d.y - r.y;
    if (rx < 6 && rx > -6 && ry < 6 && ry > -6 && (r.status === "route" || r.status === "settled") && !(r.contact && r.contact.by === d.id)) {
      off(state, d, r, R, rx, ry, bvx - r.vx, bvy - r.vy, Math.max(K.own, gapOf(d, r) + 0.2), K.look, 1);
    }
  }
  const q = to != null ? state.byId[to] : null;
  if (q) {
    const rx = d.x - q.x;
    const ry = d.y - q.y;
    if (rx < 6 && rx > -6 && ry < 6 && ry > -6) off(state, d, q, R, rx, ry, bvx - q.vx, bvy - q.vy, Math.max(K.ball, gapOf(d, q) + 0.2), K.look, 1);
  }
  if (state.t >= K.mateFrom && R.job !== JOB.square) {
    const D = state.defense;
    const gap = ball ? K.mateBall : K.mate;
    if (gap > 0) {
      for (let j = 0; j < D.length; j++) {
        const o = D[j];
        const rx = d.x - o.x;
        if (rx > gap || rx < -gap || o === d) continue;
        const ry = d.y - o.y;
        if (rx * rx + ry * ry >= gap * gap) continue;
        const Q = fresh(state, o);
        if (!Q) continue;
        const vx = bvx - (Q.held ? o.vx - Q.sx : o.vx);
        const vy = bvy - (Q.held ? o.vy - Q.sy : o.vy);
        // Crossing at speed is for solid.js; this is for men going together.
        if (vx * vx + vy * vy > K.together * K.together) continue;
        // Nor is he steered twice while solid.js takes him round this one.
        if (rx * rx + ry * ry > K.close * K.close && ((d.solid && d.solid.of === o.id) || (o.solid && o.solid.of === d.id))) continue;
        const share = mateShare(state, d, o);
        if (share > 0) off(state, d, o, R, rx, ry, vx, vy, gap, 0, share);
      }
    }
  }
  let wx = PUSH.x;
  let wy = PUSH.y;
  const w = len(wx, wy);
  if (w > K.most) {
    wx *= K.most / w;
    wy *= K.most / w;
  }
  if ((d.x < 1 && wx < 0) || (d.x > FIELD_W - 1 && wx > 0)) wx = 0;
  R.wx = wx;
  R.wy = wy;
  R.hard = PUSH.hard;
}

// Once a step, after every defender has steered.
export function spaceAll(state, dt) {
  const K = SPACE.room;
  if (!K.on) return;
  const D = state.defense;
  const live = spaced(state) && (state.phase === "live" || state.phase === "air");
  const b = state.ball;
  const air = b.state === "air";
  const t = state.t;
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    const R = d.legs ? d.legs.room : null;
    if (!R) continue;
    if (R.held) {
      // Something else moved him this step: the step aside stays in his legs.
      R.held = false;
      R.sx = R.sy = 0;
    }
    if (!live || R.t !== t || d.down > 0 || d.rush) {
      // Whatever moves him now starts from the speed he had.
      const M = air ? b.meet : null;
      if (!(M && M.pace && M.pace[d.id])) {
        d.vx += R.sx;
        d.vy += R.sy;
      }
      R.sx = R.sy = R.wx = R.wy = 0;
      continue;
    }
    if (t >= R.look) {
      R.look = t + K.every + (R.look < 0 ? (i % 3) * 0.017 : 0);
      if (t >= K.from && R.job !== JOB.cut && !(air && (!b.target || atCatch(state, d)))) want(state, d, R, air);
      else R.wx = R.wy = 0;
    }
    const idle = R.wx === 0 && R.wy === 0;
    if (idle && R.sx === 0 && R.sy === 0) continue;
    let cx = R.wx - R.sx;
    let cy = R.wy - R.sy;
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
    if (R.sx === 0 && R.sy === 0) continue;
    d.vx += R.sx;
    d.vy += R.sy;
    R.held = true;
  }
}
