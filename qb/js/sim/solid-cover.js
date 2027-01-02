// Pair rules for coverage defenders and the receivers they cover. See solid-rules.js.
//
// A defender works round a receiver and takes nearly all of any correction.
// A man defender rides his own receiver's hip, shoulder to shoulder. Inside
// the five yards where contact is legal, a press and a cut crosser meet at
// body distance and go on record as a "jam".

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { gapOf } from "./solid-read.js";
import { spaceAll, atCatch, mateShare, JOB, SPACE } from "./cover-space.js";

export const COVER_RULES = {
  on: true,
  give: 0.9, // share of a correction a defender takes against a receiver
  giveHip: 0.75, // and a man defender against his own
  giveJam: 0.6, // and in a jam
  hip: 0.05, // yards over body distance a man defender keeps on the hip
  jam: 0.25, // yards over body distance at which hands are on
  legal: 5, // yards past the line where contact is legal
  pressFor: 0.35, // seconds a press jam lasts at most
  pressBy: 1.4, // and seconds after the snap by which it has to start
};

const covering = (state, d) => {
  const R = d.legs && d.legs.room;
  return R && R.t === state.t && !d.rush && !(d.down > 0) ? R : null;
};
const running = (r) => r.status === "route" || r.status === "settled";
const active = (state, how) => COVER_RULES.on && how === "play" && (state.phase === "live" || state.phase === "air") && !state.drop.run && !state.screen && !state.scramble && !state.qbRunner && !state.tucked;

// Opens a jam record between defender d and receiver r.
function jam(state, d, r, R) {
  const dx = r.x - d.x;
  const dy = r.y - d.y;
  const g = hypot(dx, dy) || 1;
  const nx = dx / g;
  const ny = dy / g;
  const close = Math.max(0, (d.vx - r.vx) * nx + (d.vy - r.vy) * ny);
  // `a` carries more speed into it.
  const first = -(r.vx * nx + r.vy * ny) > d.vx * nx + d.vy * ny;
  const s = first ? -1 : 1;
  R.jam = state.bumps.length;
  state.bumps.push({
    a: first ? r.id : d.id, b: first ? d.id : r.id, t0: state.t, t1: null, kind: "jam",
    x: (d.x + r.x) / 2, y: (d.y + r.y) / 2, nx: nx * s, ny: ny * s,
    close, force: clamp(0.15 + close / 8, 0, 0.8), da: { vx: 0, vy: 0 }, db: { vx: 0, vy: 0 },
  });
}

function endJam(state, R) {
  const j = state.bumps[R.jam];
  if (j && j.t1 == null) j.t1 = state.t;
  R.jam = -1;
}

function jams(state, d, R) {
  const K = COVER_RULES;
  const held = state.ball.state === "held";
  if (R.jam === undefined) {
    R.jam = -1;
    R.pressed = false;
  }
  const cut = d.ai.cut;
  if (R.jam >= 0) {
    const j = state.bumps[R.jam];
    const r = state.byId[j.a === d.id ? j.b : j.a];
    const g = hypot(r.x - d.x, r.y - d.y);
    const on = cut && cut.targetId === r.id ? !!r.contact && r.contact.by === d.id : state.t - j.t0 < K.pressFor && g < gapOf(d, r) + K.jam + 0.2;
    if (!held || !on || r.y - state.los > K.legal + 1) endJam(state, R);
    return;
  }
  if (!held) return;
  if (cut && cut.collided) {
    const r = state.byId[cut.targetId];
    if (r && r.contact && r.contact.by === d.id && !cut.jammed) {
      cut.jammed = true;
      jam(state, d, r, R);
    }
    return;
  }
  if (R.pressed || d.cover.tech !== "press" || state.t > K.pressBy) return;
  const r = state.byId[d.ai.assign.targetId];
  if (!r || !running(r) || r.y - state.los > K.legal) return;
  if (hypot(r.x - d.x, r.y - d.y) < gapOf(d, r) + K.jam) {
    R.pressed = true;
    jam(state, d, r, R);
  }
}

// Once a step, before any pair is looked at.
export function coverStep(state, dt, how) {
  spaceAll(state, dt);
  if (how !== "play") return;
  if (!COVER_RULES.on) return;
  const on = active(state, how);
  for (const d of state.defense) {
    const R = d.legs && d.legs.room;
    if (!R) continue;
    if (on && R.t === state.t) jams(state, d, R);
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
  const b0 = state.ball;
  if (b0.state === "air" && (atCatch(state, a) || atCatch(state, b))) return false;
  // cover-space.js has already steered him round.
  const steered = SPACE.room.on;
  if (A && B) {
    out.give = clamp(mateShare(state, a, b), 0.2, 0.8);
    if (steered) out.avoid = false;
    return true;
  }
  const d = A ? a : b;
  const r = A ? b : a;
  const R = A || B;
  if (r.side !== "O" || !running(r)) return false;
  let give = K.give;
  const jammed = R.jam >= 0 && (state.bumps[R.jam].a === r.id || state.bumps[R.jam].b === r.id);
  if (jammed || (R.job === JOB.cut && R.on === r.id) || (r.contact && r.contact.by === d.id)) {
    give = K.giveJam;
    out.kind = "jam";
  } else if (R.on === r.id && (R.job === JOB.man || R.job === JOB.square)) {
    give = K.giveHip;
    if (d.cover.tech === "press" && !R.pressed && state.t <= K.pressBy && r.y - state.los <= K.legal) out.kind = "jam";
    else out.gap += K.hip;
  }
  out.give = A ? give : 1 - give;
  if (steered || jammed) out.avoid = false;
  return true;
}
