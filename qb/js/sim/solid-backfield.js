// Pair rules for the quarterback, backs and fakes in the backfield. See solid-rules.js.
//
// The quarterback keeps his path in the drop, the pocket and the roll, and
// others go round him; only a hard hit moves him. He may stand close behind
// the center until he has come away from the snap, and close to his back
// through the exchange itself. Once the ball is gone the defaults hold.

import { hypot } from "./math.js";
import { gapOf } from "./solid-read.js";
import { ROOM, roomy } from "./backfield-room.js";
import { keepStep } from "./backfield-keep.js";
import { watchStep } from "./backfield-watch.js";
import { jetStep } from "./jet-lane.js";
import { releasers, releaseStep, releaseRule } from "./backfield-release.js";

export const BACKFIELD_RULES = {
  on: true,
  snap: 0.45, // yards the quarterback may stand off the center at the snap
  snapFor: 0.8, // seconds at most before that is over
  mesh: 0.55, // yards the quarterback and his back may come to through the exchange
  meshBefore: 0.25, // seconds before its window that counts
  meshAfter: 0.4, // seconds at most after it while they come apart
  hard: 5.5, // yd/s of closing speed from which a hit moves the quarterback
  hardGive: 0.25, // share of such a hit he takes
  pairGive: 0.5, // share he takes against a pair locked up that is driven into him
};

const K = BACKFIELD_RULES;

const set = (out, gap, give, avoid, kind) => {
  out.gap = gap;
  out.give = give;
  out.avoid = avoid;
  out.kind = kind;
  return true;
};
const share = (a, x, g) => (a === x ? g : 1 - g);
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);

function start(state) {
  const qb = state.qb;
  let c = null;
  if (state.clock && state.clock.kind === "center") {
    let low = 1.2;
    for (const o of state.offense) {
      if (o.pos !== "OL") continue;
      const d = dist(o, qb);
      if (d < low) {
        low = d;
        c = o.id;
      }
    }
  }
  return { side: {}, snap: c, apart: false, out: releasers(state) };
}

// Whether the quarterback and his back are in the exchange.
function exchanging(state, B, m) {
  const t = state.t;
  const W = state.rpoRun && state.rpoRun.back && state.rpoRun.back.pass;
  if (W && t < W.until) return true;
  if (t < m.t0 - K.meshBefore) return false;
  if (m.given === null && state.phase === "live") return true;
  if (t < m.t1) return true;
  return !B.apart && t < m.t1 + K.meshAfter;
}

// Once a step, before any pair is looked at.
export function backfieldStep(state, dt, how) {
  if (!K.on || !roomy(state) || !state.qb || !state.qb.solid) return;
  const B = state.backfield || (state.backfield = start(state));
  const qb = state.qb;
  if (B.snap !== null) {
    const c = state.byId[B.snap];
    if (state.t > K.snapFor || dist(c, qb) > gapOf(c, qb) + 0.05) B.snap = null;
  }
  const m = state.mesh;
  if (m && !B.apart && m.given !== null && state.t >= m.t1) {
    const r = state.byId[m.rb];
    if (!r || dist(r, qb) > gapOf(r, qb) + 0.05) B.apart = true;
  }
  if (how !== "play" || state.tackle) return;
  keepStep(state, B, dt);
  watchStep(state, B, dt);
  if (state.snapInMotion) jetStep(state, dt);
  if (B.out) releaseStep(state, B.out);
}

// How fast a and b close on each other.
function closing(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = hypot(dx, dy) || 1;
  return -((b.vx - a.vx) * dx + (b.vy - a.vy) * dy) / d;
}

// Adjusts `out` for the pair a, b. True when this settles the pair.
export function backfieldRule(state, a, b, how, out) {
  const B = state.backfield;
  if (!B || !K.on || how === "struggle" || state.tackle) return false;
  const qb = state.qb;
  const hasQb = a === qb || b === qb;
  if (!hasQb && B.out) return how === "play" && releaseRule(state, a, b, out);
  if (!hasQb && (!state.rpoRun || how !== "play")) return false;
  if (a.down > 0 || b.down > 0 || !a.solid || !b.solid) return false;
  const free = out.gap;
  const t = state.t;

  if (hasQb) {
    const o = a === qb ? b : a;
    const S = o.solid;
    const mate = o.side === qb.side;
    const carries = (how === "carry" || state.phase === "yac") && o.id === state.carrier;
    if (mate) {
      const m = state.mesh;
      if (m && o.id === m.rb) {
        const g = carries ? 1 : 0;
        if (exchanging(state, B, m)) return set(out, Math.min(free, K.mesh), share(a, qb, g), false, "");
        if (carries) return set(out, free, share(a, qb, 1), t > m.t1 + K.meshAfter, out.kind);
        // Coming to the exchange, or just out of it: no swerving off it.
        if (t < m.t1 + 0.6) return set(out, free, share(a, qb, g), false, out.kind);
      }
      if (state.qbBody && state.qbBody.on) return false;
      if (o.id === B.snap) return set(out, Math.min(free, K.snap), share(a, qb, 0), false, "");
      // (Settled here, so that no wider allowance at the snap applies.)
      if (how === "fit") return t < 0.6 ? set(out, free, share(a, qb, 0), true, out.kind) : false;
    }
    if (how !== "play") return false;
    if (state.phase === "live" && state.ball.state === "held") {
      if (state.qbRunner || state.scramble) return false;
      // Whoever comes for him is left to the defaults.
      if (!mate && (o.rush || state.steered || (state.free && state.free.ride == null && state.qbSet && state.moveInput))) return false;
      // (On his drop the solver already holds him to it.)
      if (qb.solid.role === 5 && S.role !== 5) return false;
      if (S.tie !== null) return set(out, free, share(a, qb, K.pairGive), false, out.kind);
      if (S.role === 5) return set(out, free, -1, false, out.kind);
      return set(out, free, share(a, qb, closing(qb, o) > K.hard ? K.hardGive : 0), true, out.kind);
    }
    return false;
  }

  const P = state.rpoRun;
  if (P && ROOM.rpo.on && a.side !== b.side && (state.phase === "live" || state.phase === "air")) {
    const r = a.side === "O" ? a : b;
    const d = r === a ? b : a;
    if (d.id !== state.conflictId || d.solid.tie !== null || r.solid.tie !== null) return false;
    // The shovel's end goes round the man it is flipped to.
    if (P.fam === "shovel" && r.id === P.flip && state.phase === "live") return set(out, free, share(a, d, ROOM.rpo.give), true, out.kind);
    // The end crashing on a zone read pulls up off the back.
    if (P.fam === "option" && r.id === P.rb && state.optionKeep && d.ai && d.ai.optionRead === "crash") return set(out, free, share(a, d, 0.7), false, out.kind);
  }
  return false;
}
