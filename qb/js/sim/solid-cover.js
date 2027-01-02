// Pair rules for coverage defenders and the receivers they cover. See solid-rules.js.
//
// A defender works round a receiver and takes nearly all of any correction.
// A man defender rides his own receiver's hip, shoulder to shoulder. Inside
// the five yards where contact is legal, a press and a cut crosser meet at
// body distance and go on record as a "jam".

import { clamp } from "./geom.js";
import { spaceAll, atCatch, mateShare, handsOn, keepsHip, JOB } from "./cover-space.js";

export const COVER_RULES = {
  on: true,
  give: 0.9, // share of a correction a defender takes against a receiver
  giveHip: 0.85, // and against the man he covers
  giveJam: 0.7, // and in a jam
  look: 0.7, // seconds ahead a coverage defender sees a crossing
  ball: true, // whether a man breaking on the ball steers round anyone
  legal: 5, // yards past the line where contact is legal
  pressFor: 0.4, // seconds a press jam lasts at most
  pressBy: 1.6, // and seconds after the snap by which it has to start
  after: 0.4, // seconds after a jam that the two may still brush quietly
};

const len = (x, y) => Math.sqrt(x * x + y * y);
const r3 = (v) => Math.round(v * 1000) / 1000;
const covering = (state, d) => {
  const R = d.legs ? d.legs.room : null;
  return R && R.t === state.t && !d.rush && !(d.down > 0) ? R : null;
};
const running = (r) => r.status === "route" || r.status === "settled";
const active = (state, how) => COVER_RULES.on && how === "play" && (state.phase === "live" || state.phase === "air") && !state.drop.run && !state.screen && !state.scramble && !state.qbRunner && !state.tucked;

// Opens a jam record between defender d and receiver r. The jam is recorded
// here so that it lasts as long as his hands are on.
function jam(state, d, r, R) {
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
  R.jam = state.bumps.length;
  state.bumps.push({
    a: first ? r.id : d.id, b: first ? d.id : r.id, t0: r3(state.t), t1: null, kind: "jam",
    x: r3((d.x + r.x) / 2), y: r3((d.y + r.y) / 2), nx: r3(nx * s), ny: r3(ny * s),
    close: r3(close), force: r3(clamp(0.15 + close / 10, 0, 0.7)), da: first ? dr : dd, db: first ? dd : dr,
  });
}

function endJam(state, R) {
  const j = state.bumps[R.jam];
  if (j && j.t1 == null) j.t1 = r3(state.t);
  R.jam = -1;
  R.jamEnd = state.t;
}

function jams(state, d, R) {
  const K = COVER_RULES;
  const held = state.ball.state === "held";
  const cut = d.ai.cut;
  if (R.jam >= 0) {
    const j = state.bumps[R.jam];
    const r = state.byId[j.a === d.id ? j.b : j.a];
    const on = cut && cut.targetId === r.id ? !!r.contact && r.contact.by === d.id : state.t - j.t0 < K.pressFor && len(r.x - d.x, r.y - d.y) < handsOn(d, r) + 0.25;
    if (!held || !on || r.y - state.los > K.legal + 1) endJam(state, R);
    return;
  }
  if (!held) return;
  if (cut && cut.collided) {
    if (cut.jammed) return;
    const r = state.byId[cut.targetId];
    if (r && r.contact && r.contact.by === d.id) {
      cut.jammed = true;
      jam(state, d, r, R);
    }
    return;
  }
  if (R.pressed || state.t > K.pressBy || d.cover.tech !== "press") return;
  const r = state.byId[d.ai.assign.targetId];
  if (!r || !running(r) || r.y - state.los > K.legal) return;
  if (len(r.x - d.x, r.y - d.y) < handsOn(d, r) + 0.03) {
    R.pressed = true;
    jam(state, d, r, R);
  }
}

// Once a step, before any pair is looked at.
export function coverStep(state, dt, how) {
  spaceAll(state, dt);
  if (!COVER_RULES.on) return;
  const on = active(state, how);
  const D = state.defense;
  for (let i = 0; i < D.length; i++) {
    const d = D[i];
    const R = d.legs ? d.legs.room : null;
    if (!R) continue;
    const now = on && R.t === state.t;
    if (d.solid) d.solid.look = now ? COVER_RULES.look : -1;
    if (now) jams(state, d, R);
    else if (R.jam >= 0) endJam(state, R);
  }
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function coverRule(state, a, b, how, out) {
  if (!active(state, how)) return false;
  const K = COVER_RULES;
  const A = a.side === "D" ? covering(state, a) : null;
  const B = b.side === "D" ? covering(state, b) : null;
  if (!A && !B) return false;
  const air = state.ball.state === "air";
  if (air && (atCatch(state, a) || atCatch(state, b))) return false;
  if (A && B) {
    out.give = clamp(mateShare(state, a, b), 0.2, 0.8);
    if (!K.ball && (A.job === JOB.ball || B.job === JOB.ball)) out.avoid = false;
    return true;
  }
  const d = A ? a : b;
  const r = A ? b : a;
  const R = A || B;
  if (r.side !== "O" || !running(r) || (r.solid && r.solid.role === 5)) return false;
  let give = K.give;
  const cut = d.ai.cut;
  const cutting = !!cut && cut.targetId === r.id && !air && (cut.collided ? !!r.contact && r.contact.by === d.id : !cut.quit && r.y - state.los <= K.legal);
  const pressing = d.cover.tech === "press" && r.id === d.ai.assign.targetId && !air && !R.pressed && state.t <= K.pressBy && r.y - state.los <= K.legal;
  if (cutting || pressing || (R.jam >= 0 && (state.bumps[R.jam].a === r.id || state.bumps[R.jam].b === r.id))) {
    // The jam has its own record.
    give = K.giveJam;
    out.kind = "";
    out.avoid = false;
  } else if (R.on === r.id && R.job !== JOB.ball) {
    // On his hip: he rides it, and neither swerves off the other.
    give = K.giveHip;
    if (keepsHip(R)) out.avoid = false;
    if (R.jamEnd >= 0 && state.t - R.jamEnd < K.after) out.kind = "";
  } else if (!K.ball && R.job === JOB.ball) out.avoid = false;
  out.give = A ? give : 1 - give;
  return true;
}
