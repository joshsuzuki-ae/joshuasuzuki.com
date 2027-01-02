// How coverage defenders share the field with other bodies (coverage.js,
// cover-move.js).
//   spots  two men on one receiver take opposite sides or different levels,
//          no two men are sent to one spot, and a spot is kept off the
//          receiver it is for;
//   room   a defender steps round a receiver or a teammate he would run
//          through, and out of one he is standing in;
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
    keep: 0.6, // seconds he holds to the way he gave
    hip: 2.2, // yards of cushion under which he stays on the hip he is on
    spare: 4.5, // yards apart freed man defenders drop
  },
  room: {
    on: true,
    carry: true, // whether the step aside rides on top of his own steering
    gap: 0.95, // yards he keeps between his center and a receiver's
    own: 0.95, // and his own receiver's
    mate: 1.0, // and a teammate's
    look: 0.6, // seconds ahead he sees a meeting coming
    acc: 9, // yd/s per second he steps aside with
    hard: 12, // and once they are close
    back: 5, // and comes out of it
    out: 5, // yd/s apart for each yard inside `gap`
    most: 3.2, // the most he steps aside at
    from: 0.15, // seconds after the snap before he does
    keep: 0.5, // seconds he holds to the side he chose
    flip: 0.3, // unless that would take him this many yards across the other
    clear: 4, // yards from the catch point
    last: 0.6, // and seconds before the ball arrives inside which nobody steps aside
    note: 1.2, // yd/s of a step aside worth recording
  },
  // Contact inside the legal five yards.
  jam: {
    on: true,
    hands: 0.25, // yards over body distance at which his hands are on
    ride: 0.08, // and at which he rides a man he has hold of
    // Cutting a crosser.
    reach: 5.5, // yards from which he takes him
    front: 1.5, // yards in front of him he has to be
    quit: 1.6, // seconds he chases before letting it go
    pace: 0.9,
    gain: 3,
    carry: 1.2, // yards off him he carries him afterwards
    // Press.
    press: 2.4, // yards at the snap within which a press man jams
    step: 2.6, // yd/s he steps up to meet him at
    side: 0.55, // yards to the side of him he meets him
    hold: 0.3, // seconds his hands stay on
    by: 1.5, // seconds after the snap by which he gives it up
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

const spaced = (state) => state.solid === 1 && SPACE.on && !state.drop.run && !state.screen && !state.scramble && !state.qbRunner && !state.tucked;

// d's record of the spot he was sent to and the room he is making, or null
// where none of this applies.
export function roomOf(state, d) {
  if (!spaced(state) || !d.legs || !d.cover || d.attrs.body !== 2 || d.down > 0 || d.rush) return null;
  const L = d.legs;
  return L.room || (L.room = {
    t: -1, job: 0, on: null, x: d.x, y: d.y, ox: 0, oy: 0,
    tag: 0, tagOn: null, tagT: -1,
    with: null, side: 0, ux: 0, uy: 0, gives: 0, withT: -1,
    hipOn: null, hip: 0,
    sx: 0, sy: 0, held: false, by: null, way: 0, byT: -1, sw: -1, swOff: 0,
    jam: -1, pressed: false, press: 0, pressT: -1, pressSide: 0,
  });
}

// Yards between middles at which d has his hands on r.
export const handsOn = (d, r) => gapOf(d, r) + SPACE.jam.hands;
export const jamming = (state, d) => SPACE.jam.on && !!roomOf(state, d);

const fresh = (state, o) => {
  const R = o.legs && o.legs.room;
  return R && state.t - R.t < 0.06 && !(o.down > 0) && !o.rush ? R : null;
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
  R.ox = R.oy = 0;
}

// Which side of r a defender running with him takes, given the side `want`
// his technique asks for: the one he is on when he has no room to cross.
export function hipSide(state, d, r, want) {
  const R = SPACE.spots.on ? roomOf(state, d) : null;
  if (!R) return want;
  const gx = d.x - r.x;
  const cush = d.y - r.y;
  const has = Math.abs(gx) > 0.2 ? Math.sign(gx) : want;
  if (R.hipOn === r.id && R.hip !== want) {
    // He goes back across once he has the room, or the route has come to him.
    if (cush > SPACE.spots.hip + 1.5 || (gx * want > 0.3)) R.hip = want;
    return R.hip;
  }
  R.hipOn = r.id;
  R.hip = has !== want && cush < SPACE.spots.hip && cush > -3 && Math.abs(gx) < 6 ? has : want;
  return R.hip;
}

const OUT = { x: 0, y: 0 };

// Pushes OUT out to `off` from (cx, cy), toward where d is when it sits on it.
function offFrom(d, cx, cy, off, lean) {
  let gx = OUT.x - cx;
  let gy = OUT.y - cy;
  const g = hypot(gx, gy);
  if (g >= off) return;
  let bx = d.x - cx;
  let by = d.y - cy;
  const b = hypot(bx, by);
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
  const l = hypot(gx, gy);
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
  if (t - R.t > 0.3) R.ox = R.oy = 0;
  R.t = t;
  R.job = job;
  R.on = r ? r.id : null;
  R.x = x;
  R.y = y;
  if (!S.on) return OUT;

  const ahead = job === JOB.bite || job === JOB.fake;
  const off = job === JOB.man ? S.offMan : S.off;
  // Where the receiver will be as he gets to the spot.
  let cx = 0;
  let cy = 0;
  const body = !!r && !ahead && (r.status === "route" || r.status === "settled");
  if (body) {
    const T = clamp(hypot(x - d.x, y - d.y) / 8, 0.1, 0.4);
    cx = r.x + r.vx * T;
    cy = r.y + r.vy * T;
    offFrom(d, cx, cy, off, d.legs.inside);
  }

  const D = state.defense;
  if (job === JOB.deep && r) bracket(state, d, R, r);
  for (let i = 0; i < D.length; i++) {
    const o = D[i];
    if (o === d) continue;
    const Q = fresh(state, o);
    if (!Q || Q.job >= JOB.cut) continue;
    if (job === JOB.deep && Q.job === JOB.deep && Q.on === R.on) continue;
    // Where he is going, or where he is when he isn't going anywhere.
    const qx = Q.job === JOB.square ? o.x : Q.x + (Q.job < job ? 0 : Q.ox);
    const qy = Q.job === JOB.square ? o.y : Q.y + (Q.job < job ? 0 : Q.oy);
    const apart = ahead && (Q.job === JOB.bite || Q.job === JOB.fake) ? S.tight : S.apart;
    const gx = OUT.x - qx;
    const gy = OUT.y - qy;
    if (gx > apart || gx < -apart || gy > apart || gy < -apart) continue;
    const g = hypot(gx, gy);
    if (g >= apart || job > Q.job) continue;
    // A teammate still far from his spot doesn't hold it yet.
    const far = hypot(o.x - qx, o.y - qy);
    if (far > S.near && far > hypot(d.x - x, d.y - y) + 2) continue;
    let share = 1;
    const same = R.with === o.id && t - R.withT < S.keep;
    if (job === Q.job) {
      if (job === JOB.idle) share = 0.5;
      else {
        let gives;
        if (same) gives = R.gives;
        else if (Q.with === d.id && t - Q.withT < S.keep) gives = Q.gives ? 0 : 1;
        else {
          const mine = hypot(d.x - x, d.y - y);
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

  let mx = OUT.x - x - R.ox;
  let my = OUT.y - y - R.oy;
  const m = hypot(mx, my);
  const lim = S.ease * dt;
  if (m > lim) {
    mx *= lim / m;
    my *= lim / m;
  }
  R.ox += mx;
  R.oy += my;
  OUT.x = x + R.ox;
  OUT.y = y + R.oy;
  if (R.ox !== 0 || R.oy !== 0) {
    OUT.x = clamp(OUT.x, Math.min(x, 1), Math.max(x, FIELD_W - 1));
    OUT.y = clamp(OUT.y, Math.min(y, state.los + 1), Math.max(y, END_LINE_OPP - 1));
  }
  return OUT;
}

// The way d gives to o: toward the side of him that d is on.
function choose(d, o, R, gx, gy, g, gives) {
  let ux = d.x - o.x;
  let uy = d.y - o.y;
  const b = hypot(ux, uy);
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
    const l = hypot(vx, vy);
    if (l > 0.3) {
      ux = vx / l;
      uy = vy / l;
    }
  }
  R.with = o.id;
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
    if (m === d) continue;
    const M = fresh(state, m);
    if (!M || M.job !== JOB.deep || M.on !== r.id) continue;
    if (hypot(M.x - R.x, M.y - R.y) > 5) continue;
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
    if (!taken.some((z) => hypot(z.lx - x, z.ld - y) < w * 0.7)) {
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

const PUSH = { x: 0, y: 0, hard: false, top: 0, of: null };

// Adds to PUSH the change of velocity that takes d round o. (vx, vy) is d's
// velocity without the step he is already taking.
function around(state, d, o, R, bvx, bvy, gap, share) {
  const K = SPACE.room;
  const rx = d.x - o.x;
  const ry = d.y - o.y;
  const reach = gap + 14 * K.look;
  if (rx > reach || rx < -reach || ry > reach || ry < -reach) return;
  const g = hypot(rx, ry);
  const vx = bvx - o.vx;
  const vy = bvy - o.vy;
  const vv = vx * vx + vy * vy;
  const tc = vv > 1 ? -(rx * vx + ry * vy) / vv : -1;
  let px = 0;
  let py = 0;
  if (tc > 0 && tc < K.look) {
    const mx = rx + vx * tc;
    const my = ry + vy * tc;
    if (mx * mx + my * my < gap * gap) {
      const v = Math.sqrt(vv);
      // Square to the way they close, on the side he is already on.
      const qx = -vy / v;
      const qy = vx / v;
      const s = mx * qx + my * qy;
      let side = Math.abs(s) > 0.05 ? Math.sign(s) : share < 1 ? 1 : d.legs.inside;
      if (R.by === o.id && state.t - R.byT < K.keep && s * R.way > -K.flip) side = R.way;
      else if (g < 4 || tc < 0.35) {
        R.by = o.id;
        R.way = side;
      }
      if (R.by === o.id) R.byT = state.t;
      const need = Math.min(K.most, (gap - s * side) / Math.max(tc, 0.18));
      px = qx * side * need;
      py = qy * side * need;
      if (tc < 0.25) PUSH.hard = true;
    }
  }
  if (g < gap) {
    let nx;
    let ny;
    if (g > 0.05) {
      nx = rx / g;
      ny = ry / g;
    } else {
      nx = o.side === d.side ? (d.id < o.id ? -1 : 1) : d.legs.inside;
      ny = 0;
    }
    const out = (vx + px) * nx + (vy + py) * ny;
    const want = Math.min(K.most, (gap - g) * K.out);
    if (out < want) {
      px += nx * (want - out);
      py += ny * (want - out);
    }
    if (g < gap * 0.85) PUSH.hard = true;
  }
  if (px === 0 && py === 0) return;
  PUSH.x += px * share;
  PUSH.y += py * share;
  const m = (px * px + py * py) * share * share;
  if (m > PUSH.top) {
    PUSH.top = m;
    PUSH.of = o;
  }
}

// Whether d is in the last moments at the catch point.
export function atCatch(state, d) {
  const b = state.ball;
  if (b.state !== "air" || !b.target) return false;
  const K = SPACE.room;
  return b.T - (state.t - b.releaseT) < K.last && hypot(b.target.x - d.x, b.target.y - d.y) < K.clear;
}

// The share of a step aside between two defenders that d takes.
export function mateShare(state, d, o) {
  const A = fresh(state, d);
  const B = fresh(state, o);
  if (!B) return 1;
  if (!A) return 0;
  if (A.job === B.job) return 0.5;
  if (B.job >= JOB.square) return 1;
  if (A.job >= JOB.square) return 0;
  return A.job < B.job ? 0.7 : 0.3;
}

function endSwerve(state, R) {
  if (R.sw < 0) return;
  const w = state.swerves[R.sw];
  if (w) w.t1 = state.t;
  R.sw = -1;
  R.swOff = 0;
}

// Once a step, after every defender has steered.
export function spaceAll(state, dt) {
  const K = SPACE.room;
  const D = state.defense;
  const live = spaced(state) && K.on && (state.phase === "live" || state.phase === "air");
  const b = state.ball;
  const air = b.state === "air";
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    const R = d.legs && d.legs.room;
    if (!R) continue;
    if (R.held) {
      // Something else moved him this step: the step aside stays in his legs.
      R.held = false;
      R.sx = R.sy = 0;
    }
    if (!live || R.t !== state.t || d.down > 0 || d.rush) {
      // Whatever moves him now starts from the speed he had.
      d.vx += R.sx;
      d.vy += R.sy;
      R.sx = R.sy = 0;
      endSwerve(state, R);
      continue;
    }
    PUSH.x = PUSH.y = PUSH.top = 0;
    PUSH.hard = false;
    PUSH.of = null;
    const bvx = d.vx;
    const bvy = d.vy;
    const free = state.t >= K.from && R.job !== JOB.cut && !(air && (!b.target || atCatch(state, d)));
    if (free) {
      const rs = state.receivers;
      for (let j = 0; j < rs.length; j++) {
        const r = rs[j];
        if (r.status !== "route" && r.status !== "settled") continue;
        if (r.contact && r.contact.by === d.id) continue;
        if (r.id === R.on && (R.press === 1 || R.press === 2)) continue;
        if (air && r.id === b.targetId && R.job === JOB.ball && atCatch(state, r)) continue;
        around(state, d, r, R, bvx, bvy, Math.max(r.id === R.on ? K.own : K.gap, gapOf(d, r) + 0.15), 1);
      }
      for (let j = 0; j < D.length; j++) {
        const o = D[j];
        if (o === d || o.rush || !o.legs || o.down > 0) continue;
        const dx = d.x - o.x;
        if (dx > 10 || dx < -10) continue;
        const share = mateShare(state, d, o);
        if (share <= 0) continue;
        const Q = o.legs.room;
        // His teammate's own steering, without the step that one is taking.
        if (Q && Q.held) {
          const ox = o.vx;
          const oy = o.vy;
          o.vx -= Q.sx;
          o.vy -= Q.sy;
          around(state, d, o, R, bvx, bvy, K.mate, share);
          o.vx = ox;
          o.vy = oy;
        } else around(state, d, o, R, bvx, bvy, K.mate, share);
      }
    }
    let wx = PUSH.x;
    let wy = PUSH.y;
    const w = hypot(wx, wy);
    if (w > K.most) {
      wx *= K.most / w;
      wy *= K.most / w;
    }
    if ((d.x < 1 && wx < 0) || (d.x > FIELD_W - 1 && wx > 0)) wx = 0;
    if (!K.carry) {
      if (w > 1e-6) {
        const k = Math.min(1, ((PUSH.hard ? K.hard : K.acc) * dt) / hypot(wx, wy));
        d.vx += wx * k;
        d.vy += wy * k;
      }
      continue;
    }
    if (w < 1e-6 && R.sx === 0 && R.sy === 0) {
      endSwerve(state, R);
      continue;
    }
    let cx = wx - R.sx;
    let cy = wy - R.sy;
    const c = hypot(cx, cy);
    const lim = (w > 1e-6 ? (PUSH.hard ? K.hard : K.acc) : K.back) * dt;
    if (c > lim) {
      cx *= lim / c;
      cy *= lim / c;
    }
    R.sx += cx;
    R.sy += cy;
    const s = hypot(R.sx, R.sy);
    if (w < 1e-6 && s < 0.05) {
      R.sx = R.sy = 0;
      endSwerve(state, R);
      continue;
    }
    d.vx += R.sx;
    d.vy += R.sy;
    R.held = true;
    // A noticeable detour goes on record.
    R.swOff = Math.min(1.5, R.swOff + s * dt);
    if (R.sw < 0 && PUSH.of && s > K.note && state.swerves) {
      const sp = hypot(bvx, bvy);
      const hx = sp > 0.5 ? bvx / sp : 0;
      const hy = sp > 0.5 ? bvy / sp : 1;
      R.sw = state.swerves.length;
      state.swerves.push({ id: d.id, of: PUSH.of.id, t0: state.t, t1: null, side: hx * R.sy - hy * R.sx >= 0 ? 1 : -1, off: R.swOff });
    } else if (R.sw >= 0) {
      const rec = state.swerves[R.sw];
      rec.off = Math.max(rec.off, R.swOff);
      if (s < K.note * 0.4) endSwerve(state, R);
    }
  }
}
