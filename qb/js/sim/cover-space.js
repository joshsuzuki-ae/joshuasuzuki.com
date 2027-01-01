// Three touches on how coverage defenders move (coverage.js, cover-move.js),
// laid over each step after coverage has chosen it:
//   room   a defender steps around a receiver or a teammate he would run
//          through, and out of one he is standing in;
//   drift  a zone defender whose spot is where he lined up still gains a
//          couple of yards in his drop;
//   hips   a defender going faster than a shuffle or a pedal carries turns
//          his chest toward the way he is going.
// Receivers keep their lines. With the ball in the air, the men who can
// reach the catch are left to it.

import { clamp, lerp, angleDiff } from "./geom.js";
import { FIELD_WIDTH as FIELD_W, END_LINE_OPP } from "./field.js";
import { hypot, atan2 } from "./math.js";

export const SPACE = {
  room: {
    gap: 0.72, // yards he keeps between his center and another's
    look: 0.5, // seconds ahead he sees a meeting coming
    acc: 8, // yd/s per second he steps aside with
    hard: 10, // and once they touch
    out: 4, // yd/s apart for each yard inside `gap`
    most: 2.6, // the most he steps aside at
    from: 0.5, // seconds after the snap before he does
    clear: 7, // yards from a catch inside which nobody steps aside in the air
    keep: 0.4, // seconds he holds to the side he chose
  },
  drift: {
    at: 1.0, // seconds after the snap from which he is looked at
    until: 1.5, // and the last second he may start
    still: 0.95, // yards from his start under which he counts as standing
    stillFlat: 1.35, // the same for a flat corner
    slow: 1.6, // and yd/s
    near: 2.5, // yards his spot may be from him
    nearFlat: 6, // the same for a flat corner
    deep: 2.4, // yards from his start a deep man gets to
    flat: 3.0, // a flat corner sinks under the climber
    under: 2.3, // any other underneath man
    speed: 3.6, // yd/s of that pedal
    acc: 7,
    gain: 2.6, // yd/s for each yard left
    quit: 2.5, // yards his spot moves from where it was (across, for a deep man), at which he goes back to coverage
    quitFlat: 5, // the same for a flat corner
    hold: 2.8, // seconds after the snap he keeps what he gained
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

function spaceOf(d) {
  const L = d.legs;
  if (!L.space) L.space = { far: 0, drift: 0, tx: 0, ty: 0, sx: 0, sy: 0, quit: 0, vx: 0, vy: 0, by: null, side: 0, byT: -1, turn: false, ask: 0, turnT: -1, way: 1 };
  return L.space;
}

const live = (state, d) => d.legs && d.cover && d.attrs.body === 2 && !(d.down > 0) && !state.drop.run && !state.screen && !state.scramble && !state.qbRunner && !state.tucked;

// ------------------------------------------------------------ drift

function startDrift(state, d, S, z) {
  const D = SPACE.drift;
  const L = d.legs;
  let dx;
  let far;
  if (L.deep) {
    // Deeper, leaning the way his spot or his landmark lies.
    const lean = Math.abs(L.x - d.x) > 0.3 ? L.x - d.x : z.lx - d.x;
    dx = Math.abs(lean) < 0.3 ? L.inside * 0.3 : clamp(lean, -1, 1) * 0.5;
    far = D.deep;
  } else {
    const r = L.on ? state.byId[L.on] : null;
    const climber = r && r.status === "route" && r.vy > 2.5 && Math.abs(r.vx) < r.vy && Math.abs(r.x - d.x) < 6;
    if (z.flat) {
      // A cloud corner with nothing in the flat sinks under the vertical.
      far = climber ? D.flat : D.under;
      dx = climber ? clamp((r.x + L.inside * 1.2 - d.x) * 0.4, -0.6, 0.6) : L.inside * 0.6;
    } else {
      far = D.under;
      dx = clamp((climber ? r.x - d.x : L.x - d.x) * 0.4, -0.6, 0.6);
    }
  }
  const l = hypot(dx, 1);
  S.tx = clamp(L.x0 + (dx / l) * far, 1, FIELD_W - 1);
  S.ty = Math.min(END_LINE_OPP - 1.5, L.y0 + far / l);
  if (S.ty - d.y < 0.6) return false;
  S.sx = L.x;
  S.sy = L.y;
  S.quit = z.flat ? D.quitFlat : D.quit;
  S.vx = d.vx;
  S.vy = d.vy;
  S.drift = 1;
  return true;
}

function drift(state, d, S, dt) {
  if (S.drift < 0) return;
  const D = SPACE.drift;
  const L = d.legs;
  const t = state.t;
  const ai = d.ai;
  const far = hypot(d.x - L.x0, d.y - L.y0);
  if (far > S.far) S.far = far;
  const busy = state.ball.state !== "held" || ai.jumped || ai.jump || (ai.runFit && t < ai.runFit.until) || (ai.held && t < ai.held.until) || (ai.paBite && state.drop.fake && t < state.drop.fake + 0.8) || L.bail;
  if (S.drift === 0) {
    const z = ai.assign.t === "zone" ? state.zones[ai.assign.zone] : null;
    const still = z && z.flat ? D.stillFlat : D.still;
    if (!z || t > D.until || S.far > still) {
      S.drift = -1;
      return;
    }
    if (t < Math.max(D.at, L.go + 0.5) || busy || L.t < 0 || t - L.t > 0.1) return;
    if (hypot(d.vx, d.vy) > D.slow || hypot(L.x - d.x, L.y - d.y) > (z.flat ? D.nearFlat : D.near)) return;
    if (!startDrift(state, d, S, z)) S.drift = -1;
    return;
  }
  // Coverage has somewhere for him to be: he goes there from where he is.
  const gx = S.tx - d.x;
  const gy = S.ty - d.y;
  const g = hypot(gx, gy);
  const gone = L.t < 0 || t - L.t > 0.1 || L.open || (L.deep ? Math.abs(L.x - S.sx) : hypot(L.x - S.sx, L.y - S.sy)) > S.quit || L.y > S.ty + 0.3;
  if (busy || t > D.hold || gone) {
    S.drift = -1;
    return;
  }
  const want = g < 0.1 ? 0 : Math.min(D.speed, g * D.gain);
  let cx = (g > 1e-6 ? (gx / g) * want : 0) - S.vx;
  let cy = (g > 1e-6 ? (gy / g) * want : 0) - S.vy;
  const c = hypot(cx, cy);
  const lim = D.acc * dt;
  if (c > lim) {
    cx *= lim / c;
    cy *= lim / c;
  }
  S.vx += cx;
  S.vy += cy;
  d.vx = S.vx;
  d.vy = S.vy;
  // What his coverage record says of how he moves.
  const sp = hypot(d.vx, d.vy);
  const gait = sp > 0.9 ? "pedal" : sp < 0.5 ? "still" : L.gait;
  if (gait !== L.gait && t - L.since >= 0.4) {
    L.gait = L.next = gait;
    L.since = t;
    if (d.cover.gaits.length < 40) d.cover.gaits.push({ t, gait });
  }
}

// ------------------------------------------------------------ room

// Adds to PUSH the change of velocity that takes d around o.
const PUSH = { x: 0, y: 0, hard: false };
function around(state, d, o, S, share) {
  const R = SPACE.room;
  const rx = d.x - o.x;
  const ry = d.y - o.y;
  const reach = R.gap + 14 * R.look;
  if (rx > reach || rx < -reach || ry > reach || ry < -reach) return;
  const g = hypot(rx, ry);
  const vx = d.vx - o.vx;
  const vy = d.vy - o.vy;
  const vv = vx * vx + vy * vy;
  const tc = vv > 1e-4 ? -(rx * vx + ry * vy) / vv : -1;
  let nx;
  let ny;
  let need = 0;
  if (tc > 0 && tc < R.look && vv > 2) {
    const mx = rx + vx * tc;
    const my = ry + vy * tc;
    const m = hypot(mx, my);
    if (m < R.gap) {
      const v = Math.sqrt(vv);
      // Square to the way they close, on the side he is already on.
      let px = -vy / v;
      let py = vx / v;
      let s = mx * px + my * py;
      let side = Math.abs(s) > 0.04 ? Math.sign(s) : share < 1 ? 1 : d.legs.inside;
      if (S.by === o.id && state.t - S.byT < R.keep) side = S.side;
      else if (g < 3 || tc < 0.3) {
        S.by = o.id;
        S.side = side;
      }
      if (S.by === o.id) S.byT = state.t;
      s *= side;
      nx = px * side;
      ny = py * side;
      need = Math.min(R.most, (R.gap - s) / Math.max(tc, 0.15));
      PUSH.x += nx * need * share;
      PUSH.y += ny * need * share;
      if (tc < 0.2) PUSH.hard = true;
    }
  }
  if (g < R.gap) {
    if (g > 0.05) {
      nx = rx / g;
      ny = ry / g;
    } else {
      nx = share < 1 ? (d.x < o.x || (d.x === o.x && d.id < o.id) ? -1 : 1) : d.legs.inside;
      ny = 0;
    }
    const out = vx * nx + vy * ny;
    const want = Math.min(R.most, (R.gap - g) * R.out);
    if (out < want) {
      const k = (want - out) * share;
      PUSH.x += nx * k;
      PUSH.y += ny * k;
      PUSH.hard = true;
    }
  }
}

function room(state, d, S, dt) {
  const R = SPACE.room;
  if (state.t < R.from || d.legs.sq) return;
  const b = state.ball;
  const air = b.state === "air";
  if (air) {
    if (!b.target || b.throwaway) return;
    const left = Math.max(0, b.T - (state.t - b.releaseT));
    if (hypot(b.target.x - d.x, b.target.y - d.y) < R.clear + left * 6) return;
  }
  PUSH.x = 0;
  PUSH.y = 0;
  PUSH.hard = false;
  for (const r of state.receivers) {
    if (r.status !== "route" && r.status !== "settled") continue;
    if (air && r.id === b.targetId) continue;
    if (r.contact) continue;
    around(state, d, r, S, 1);
  }
  for (const o of state.defense) {
    if (o === d || o.rush || !o.legs || o.down > 0) continue;
    around(state, d, o, S, 0.5);
  }
  const p = hypot(PUSH.x, PUSH.y);
  if (p < 1e-6) return;
  const k = Math.min(1, ((PUSH.hard ? R.hard : R.acc) * dt) / p);
  d.vx += PUSH.x * k;
  d.vy += PUSH.y * k;
  if ((d.x < 0.6 && d.vx < 0) || (d.x > FIELD_W - 0.6 && d.vx > 0)) d.vx -= PUSH.x * k;
  if (S.drift === 1) {
    S.vx = d.vx;
    S.vy = d.vy;
  }
}

// One step, after coverage has moved d and before he turns.
export function spaceStep(state, d, dt) {
  if (!live(state, d)) return;
  const S = spaceOf(d);
  drift(state, d, S, dt);
  room(state, d, S, dt);
}

// ------------------------------------------------------------ hips

// The way his chest turns, given `target`, the way to what he watches.
// What he watches (d.faceTarget) stays as it is.
export function spaceFace(state, d, target, dt) {
  if (!live(state, d) || d.legs.bail) return target;
  const H = SPACE.hips;
  const S = spaceOf(d);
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
    if (d.ai.jumped && d.cover.openT === null && d.vy > 0) d.cover.openT = t;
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
