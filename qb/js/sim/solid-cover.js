// Pair rules for coverage defenders and the receivers they cover. See solid-rules.js.
//
// A defender works round a receiver and takes nearly all of any correction.
// A man defender rides his own receiver's hip, shoulder to shoulder. Inside
// the five yards where contact is legal, a press and a cut crosser meet at
// body distance and go on record as a "jam".
//
// A defender breaking on a ball in the air gets round others the way a
// chaser does after the catch: late, close and at full pace.
//
// A teammate with no man of his own makes all the room for a man defender,
// whose line is his receiver's.

import { clamp } from "./geom.js";
import { spaceAll, atCatch, mateShare, handsOn, keepsOff, onBall, pacedTo, CHASE, JOB } from "./cover-space.js";

export const COVER_RULES = {
  on: true,
  give: 0.9, // share of a correction a defender takes against a receiver
  giveHip: 0.85, // and against the man he covers
  giveJam: 0.7, // and in a jam
  legal: 5, // yards past the line where contact is legal
  pressFor: 0.4, // seconds a press jam lasts at most
  pressBy: 1.6, // and seconds after the snap by which it has to start
  after: 0.4, // seconds after a jam that the two may still brush quietly
  plaster: true, // whether a man defender rides his own man's hip in a scramble too
};

// Who gives way when a man defender crosses someone else before the throw.
export const RIGHT_OF_WAY = {
  on: true,
  mate: 0, // share of a correction he takes against a teammate with no man of his own
  cross: 0.78, // and against another receiver crossing him near the line
  shallow: 6, // yards past the line that such a crossing is shared
};

const len = (x, y) => Math.sqrt(x * x + y * y);
const r3 = (v) => Math.round(v * 1000) / 1000;
const covering = (state, d) => {
  const R = d.legs ? d.legs.room : null;
  return R && R.t === state.t && !d.rush && !(d.down > 0) ? R : null;
};
const running = (r) => r.status === "route" || r.status === "settled";
// (Records are on defenders' legs only while this applies: cover-space.js.)
const active = (state, how) => COVER_RULES.on && how === "play" && (state.phase === "live" || state.phase === "air");

// Opens a jam record between defender d and receiver r. The jam is recorded
// here so that it lasts as long as his hands are on.
function jam(state, d, r, J) {
  const dx = r.x - d.x;
  const dy = r.y - d.y;
  const g = len(dx, dy) || 1;
  const nx = dx / g;
  const ny = dy / g;
  const close = Math.max(0, (d.vx - r.vx) * nx + (d.vy - r.vy) * ny);
  // `a` carries more speed into it.
  const first = -(r.vx * nx + r.vy * ny) > d.vx * nx + d.vy * ny;
  const s = first ? -1 : 1;
  const hit = Math.min(close, 4);
  const kd = hit * COVER_RULES.giveJam;
  const kr = hit - kd;
  const dd = { vx: r3(-nx * kd), vy: r3(-ny * kd) };
  const dr = { vx: r3(nx * kr), vy: r3(ny * kr) };
  J.rec = state.bumps.length;
  state.bumps.push({
    a: first ? r.id : d.id, b: first ? d.id : r.id, t0: r3(state.t), t1: null, kind: "jam",
    x: r3((d.x + r.x) / 2), y: r3((d.y + r.y) / 2), nx: r3(nx * s), ny: r3(ny * s),
    close: r3(close), force: r3(clamp(0.15 + close / 10, 0, 0.7)), da: first ? dr : dd, db: first ? dd : dr,
  });
}

function endJam(state, J) {
  const j = state.bumps[J.rec];
  if (j && j.t1 == null) j.t1 = r3(state.t);
  J.rec = -1;
  J.end = state.t;
}

// Opens and closes d's jam. False once he has no more to do with jams.
function jams(state, d, R, J) {
  const K = COVER_RULES;
  const held = state.ball.state === "held";
  const cut = d.ai.cut;
  if (J.rec >= 0) {
    const j = state.bumps[J.rec];
    const r = state.byId[j.a === d.id ? j.b : j.a];
    const on = cut && cut.targetId === r.id ? !!r.contact && r.contact.by === d.id : state.t - j.t0 < K.pressFor && len(r.x - d.x, r.y - d.y) < handsOn(d, r) + 0.25;
    if (held && on && r.y - state.los <= K.legal + 1) return true;
    endJam(state, J);
    return false;
  }
  if (!held) return false;
  if (cut) {
    if (!cut.collided) return !cut.quit;
    const r = state.byId[cut.targetId];
    if (r && r.contact && r.contact.by === d.id) jam(state, d, r, J);
    return J.rec >= 0;
  }
  if (J.done || state.t > K.pressBy || d.cover.tech !== "press") return false;
  const r = state.byId[d.ai.assign.targetId];
  if (!r) return false;
  if (!running(r) || r.y - state.los > K.legal) return true;
  const dx = r.x - d.x;
  const dy = r.y - d.y;
  if (dx * dx + dy * dy < 2.25 && len(dx, dy) < handsOn(d, r) + 0.03) {
    J.done = true;
    jam(state, d, r, J);
  }
  return true;
}

// Past the man he swerved round, a defender breaking on the ball steers
// himself on to it. Being led back to the line he swerved off fights that.
function letHome(state, C) {
  const M = C.men;
  for (let k = 0; k < M.length; k++) {
    const d = M[k];
    const s = d.solid;
    if (s && s.on && !s.still && !s.rail && s.w !== null && s.w.busy === 0 && onBall(state, d)) {
      s.lead = false;
      s.rest = 9;
    }
  }
}

// Once a step, before any pair is looked at.
export function coverStep(state, dt, how) {
  const C = state.spacing;
  if (C === undefined) return;
  spaceAll(state, dt);
  if (CHASE.on && C.air && !C.off && active(state, how)) letHome(state, C);
  const H = C.hands;
  if (H.length === 0) return;
  if (C.off) {
    for (let i = 0; i < H.length; i++) {
      const J = C.recs[C.men.indexOf(H[i])].jam;
      if (J.rec >= 0) endJam(state, J);
    }
    H.length = 0;
    return;
  }
  if (!active(state, how)) {
    for (let i = 0; i < H.length; i++) if (H[i].legs.room.jam.rec >= 0) endJam(state, H[i].legs.room.jam);
    H.length = 0;
    return;
  }
  for (let i = H.length - 1; i >= 0; i--) {
    const d = H[i];
    const R = d.legs.room;
    const J = R.jam;
    let more = false;
    if (R.t === state.t) more = jams(state, d, R, J);
    else if (J.rec >= 0) endJam(state, J);
    else more = state.ball.state === "held" && state.t - R.t < 0.5;
    if (!more) {
      H[i] = H[H.length - 1];
      H.pop();
    }
  }
}

const tied = (state, p) => !!p.solid && (p.solid.tie !== null || p.blockedUntil > state.t);

// Whether a pair with the ball in the air goes by how chasers meet. Men
// catch-body.js moves to the ball are left to it.
function chasing(state, a, A, b, B) {
  const ball = state.ball;
  if (!((A && A.job === JOB.ball) || (B && B.job === JOB.ball))) return false;
  if (!CHASE.on || !ball.target || !ball.targetId || ball.throwaway) return false;
  return !pacedTo(state, a) && !pacedTo(state, b) && !tied(state, a) && !tied(state, b) && !(a.down > 0) && !(b.down > 0);
}

function chaseStyle(out, room) {
  const K = CHASE;
  out.look = K.look;
  out.room = room;
  out.long = K.long;
  out.soft = K.soft;
  out.keep = K.keep;
  out.slip = true;
  return true;
}

// Whether d is staying on r, his own man, while the quarterback scrambles
// (plaster in free-scramble-defense.js).
function plasters(state, d, r) {
  const D = state.free ? state.free.def : null;
  if (!D || D.awake === null || d.rush || !d.ai || !d.ai.assign) return false;
  const a = d.ai.assign;
  if (a.t !== "man" || a.targetId !== r.id) return false;
  const m = D.men[d.id];
  if (!m || m.chase !== null || m.force) return false;
  const q = r.route;
  if (!q || r.status === "blocking" || q.block || q.stalk || r.screenBlock) return false;
  if (d.down > 0 || r.down > 0 || tied(state, d) || tied(state, r)) return false;
  const A = d.solid;
  const B = r.solid;
  return !!A && !!B && A.role === 0 && B.role === 0 && A.seek !== r.id && B.seek !== d.id && !(A.was !== null && A.was === B.was);
}

// Whether d is a coverage defender free to make room in a scramble.
function loose(state, D, d) {
  const s = d.solid;
  return !!s && s.role === 0 && s.seek === null && !d.rush && !!d.ai && !!d.ai.assign && !!D.men[d.id] && !(d.down > 0) && !tied(state, d);
}
const stays = (state, d) => {
  const a = d.ai.assign;
  const r = a.t === "man" ? state.byId[a.targetId] : null;
  return !!r && plasters(state, d, r);
};

// Two coverage defenders in a scramble. The one staying on his man keeps
// his line and the other makes the room.
function scrambleMates(state, a, b, out) {
  const D = state.free ? state.free.def : null;
  if (!D || D.awake === null || a.side !== "D" || !loose(state, D, a) || !loose(state, D, b)) return false;
  const A = stays(state, a);
  if (A === stays(state, b)) return false;
  out.give = A ? RIGHT_OF_WAY.mate : 1 - RIGHT_OF_WAY.mate;
  return true;
}

// The same before the scramble.
function mates(A, B) {
  if (A.job === JOB.man && B.job < JOB.man) return RIGHT_OF_WAY.mate;
  if (B.job === JOB.man && A.job < JOB.man) return 1 - RIGHT_OF_WAY.mate;
  return -1;
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function coverRule(state, a, b, how, out) {
  const A = a.side === "D" ? covering(state, a) : null;
  const B = b.side === "D" ? covering(state, b) : null;
  if (!A && !B) {
    // In a scramble too he rides his own man's hip. A swerve off him
    // carries the defender to the far side as his man breaks.
    if (!state.scramble || !active(state, how)) return false;
    if (state.phase !== "live" || state.qbRunner || state.tucked || state.tackle || state.screen || state.runFit) return false;
    if (a.side === b.side) return RIGHT_OF_WAY.on && scrambleMates(state, a, b, out);
    if (!COVER_RULES.plaster) return false;
    const first = a.side === "D";
    if (!plasters(state, first ? a : b, first ? b : a)) return false;
    out.give = first ? COVER_RULES.giveHip : 1 - COVER_RULES.giveHip;
    out.avoid = false;
    return true;
  }
  if (!active(state, how)) return false;
  const K = COVER_RULES;
  const air = state.ball.state === "air";
  if (air && chasing(state, a, A, b, B)) {
    const P = state.ball.target;
    if (A && B) {
      const ga = (a.x - P.x) * (a.x - P.x) + (a.y - P.y) * (a.y - P.y);
      const gb = (b.x - P.x) * (b.x - P.x) + (b.y - P.y) * (b.y - P.y);
      if (A.job === B.job) out.give = ga <= gb ? CHASE.give : 1 - CHASE.give;
      else out.give = clamp(mateShare(state, a, b), 0.2, 0.8);
      const near = CHASE.near * CHASE.near;
      if (ga < near || gb < near) out.avoid = false;
      return chaseStyle(out, 0);
    }
    const r = A ? b : a;
    if (r.side === "O" && running(r) && r.id !== state.ball.targetId && !(r.solid && r.solid.role === 5)) {
      const R = A || B;
      const give = R.on === r.id ? K.giveHip : K.give;
      if (R.on === r.id && keepsOff(state, A ? a : b, r)) out.avoid = false;
      out.give = A ? give : 1 - give;
      return chaseStyle(out, CHASE.room);
    }
  }
  if (air && (atCatch(state, a) || atCatch(state, b))) return false;
  if (A && B) {
    const way = !air && RIGHT_OF_WAY.on ? mates(A, B) : -1;
    out.give = way >= 0 ? way : clamp(mateShare(state, a, b), 0.2, 0.8);
    return true;
  }
  const d = A ? a : b;
  const r = A ? b : a;
  const R = A || B;
  if (r.side !== "O" || !running(r) || (r.solid && r.solid.role === 5)) return false;
  let give = K.give;
  const J = R.jam;
  let jamming = false;
  if (!air) {
    const cut = d.ai.cut;
    if (cut && cut.targetId === r.id && (cut.collided ? !!r.contact && r.contact.by === d.id : !cut.quit && r.y - state.los <= K.legal)) jamming = true;
    else if (state.t <= K.pressBy && d.cover.tech === "press" && r.id === d.ai.assign.targetId && !(J && J.done) && r.y - state.los <= K.legal) jamming = true;
    else if (J && J.rec >= 0) jamming = state.bumps[J.rec].a === r.id || state.bumps[J.rec].b === r.id;
  }
  if (jamming) {
    // The jam has its own record.
    give = K.giveJam;
    out.kind = "";
    out.avoid = false;
  } else if (R.on === r.id) {
    // On his hip: he rides it, and neither swerves off the other.
    give = K.giveHip;
    if (keepsOff(state, d, r)) out.avoid = false;
    if (J && J.end >= 0 && state.t - J.end < K.after) out.kind = "";
  } else if (!air && R.job === JOB.man && RIGHT_OF_WAY.on && r.status === "route" && r.y - state.los < RIGHT_OF_WAY.shallow) {
    // Near the line a crossing receiver bends a little too. Left with all
    // of it, the defender is run over and loses his man.
    give = RIGHT_OF_WAY.cross;
  }
  out.give = A ? give : 1 - give;
  return true;
}
