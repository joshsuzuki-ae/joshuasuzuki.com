// Pair rules for the quarterback, backs and fakes in the backfield. See solid-rules.js.
//
// The quarterback keeps his path in the drop, the pocket and the roll, and
// others go round him; only a hard hit moves him. He may stand close behind
// the center until he has come away from the snap, and close to his back
// through the exchange itself. A back on his way out of the backfield picks
// his own way past the pocket (backfield-way.js).

import { hypot } from "./math.js";
import { gapOf } from "./solid-read.js";
import { ROOM, roomy } from "./backfield-room.js";
import { startWays, wayStep, inPocket } from "./backfield-way.js";
import { keepStep } from "./backfield-keep.js";

export const BACKFIELD_RULES = {
  on: true,
  wayGive: 0.85, // share a back on his way out takes against a lineman or rusher
  rushGive: 0.85, // and against a rusher who has come free
  snap: 0.45, // yards the quarterback may stand off the center at the snap
  snapFor: 0.8, // seconds at most before that is over
  mesh: 0.55, // yards the quarterback and his back may come to through the exchange
  meshBefore: 0.25, // seconds before its window that counts
  meshAfter: 0.4, // seconds at most after it while they come apart
  hard: 5.5, // yd/s of closing speed from which a hit moves the quarterback
  hardGive: 0.25, // share of such a hit he takes
  pairGive: 0.5, // share he takes against a pair locked up that is driven into him
  fakeGive: 0.6, // share the faking back takes against a pair locked up
  afterGive: 0.1, // share the quarterback takes against a teammate once the ball is gone
  foeGive: 0.5, // and against a defender then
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

function wayOf(W, p) {
  for (let i = 0; i < W.length; i++) if (W[i].on && W[i].id === p.id) return W[i];
  return null;
}

function start(state, how) {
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
  return { ways: how === "play" ? startWays(state) : [], off: {}, side: {}, snap: c, apart: false };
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
  const B = state.backfield || (state.backfield = start(state, how));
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
  if (B.ways.length) wayStep(state, B.ways, dt);
  keepStep(state, B, dt);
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
  if (!hasQb && how !== "play") return false;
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
      if (S.tie !== null) return set(out, free, share(a, qb, K.pairGive), false, out.kind);
      if (S.role === 5) return set(out, free, -1, false, out.kind);
      return set(out, free, share(a, qb, closing(qb, o) > K.hard ? K.hardGive : 0), true, out.kind);
    }
    if (carries) return set(out, free, share(a, qb, 1), true, out.kind);
    if (S.role === 4) return set(out, free, share(a, qb, 0.9), false, out.kind);
    if (mate) {
      if (S.tie !== null) return set(out, free, share(a, qb, 1), false, out.kind);
      return set(out, free, share(a, qb, K.afterGive), true, out.kind);
    }
    if (state.phase !== "air") return false;
    if (S.tie !== null) return set(out, free, share(a, qb, 1), false, out.kind);
    return set(out, free, share(a, qb, K.foeGive), true, out.kind);
  }

  if (B.ways.length) {
    const wa = a.side === "O" && wayOf(B.ways, a);
    const wb = !wa && b.side === "O" && wayOf(B.ways, b);
    if (wa || wb) {
      const r = wa ? a : b;
      const o = wa ? b : a;
      if (inPocket(o)) {
        if (o.side === "D" && r.solid.was !== null && r.solid.was === o.solid.was) return false;
        const loose = o.rush && o.rush.phase === "free" && o.solid.tie === null;
        return set(out, free, share(a, r, loose ? K.rushGive : K.wayGive), false, out.kind);
      }
    }
  }

  // The faking back gives ground to a pair locked up in his way.
  const F = state.playAction;
  if (F && F.path !== undefined && F.off === null && t < F.out && (a.id === F.rb || b.id === F.rb)) {
    const r = a.id === F.rb ? a : b;
    const o = r === a ? b : a;
    if (o.solid.tie !== null && r.solid.tie === null && t > F.t) return set(out, free, share(a, r, K.fakeGive), false, out.kind);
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
