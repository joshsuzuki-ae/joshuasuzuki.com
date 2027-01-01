// Two touches on how coverage defenders move (coverage.js, cover-move.js):
//   room  a zone defender steps around a receiver or a teammate he would run
//         through, and out of one he is standing in;
//   hips  a defender going faster than a shuffle or a pedal carries turns
//         his chest toward the way he is going.
// Receivers and man defenders keep their lines: a step aside can put a man
// defender under his man for the rest of the play. With the ball in the air,
// the men who can reach the catch are left to it.

import { clamp, lerp, angleDiff } from "./geom.js";
import { FIELD_WIDTH as FIELD_W } from "./field.js";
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
    pick: 0.45, // yards off dead center within which he picks the side his spot is on
    keep: 0.4, // seconds he holds to the side he chose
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
  if (!L.space) L.space = { by: null, side: 0, byT: -1, turn: false, ask: 0, turnT: -1, way: 1 };
  return L.space;
}

const live = (state, d) => d.legs && d.cover && d.attrs.body === 2 && !(d.down > 0) && !state.drop.run && !state.screen && !state.scramble && !state.qbRunner && !state.tucked;

// ------------------------------------------------------------ room

// Adds to PUSH the change of velocity that takes d around o.
const PUSH = { x: 0, y: 0, hard: false };
// The spot coverage last sent him to.
function goal(state, d) {
  const L = d.legs;
  if (L.t >= 0 && state.t - L.t < 0.1) return L;
  return null;
}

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
      // Nearly head on, he goes by on the side coverage is taking him to.
      if (share === 1 && Math.abs(s) < R.pick) {
        const to = goal(state, d);
        const lean = to ? (to.x - d.x) * px + (to.y - d.y) * py : 0;
        if (Math.abs(lean) > 0.3) side = Math.sign(lean);
      }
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
      let cx = nx * k;
      let cy = ny * k;
      // He steps out of a runner's way and isn't carried along by him.
      const ov = hypot(o.vx, o.vy);
      if (ov > 2) {
        const ux = o.vx / ov;
        const uy = o.vy / ov;
        const along = cx * ux + cy * uy;
        if (along > 0) {
          const qx = -uy;
          const qy = ux;
          const lat = rx * qx + ry * qy;
          const to = goal(state, d);
          const lean = to ? (to.x - d.x) * qx + (to.y - d.y) * qy : 0;
          const way = Math.abs(lat) < R.pick && Math.abs(lean) > 0.5 ? Math.sign(lean) : lat >= 0 ? 1 : -1;
          cx += qx * way * along - ux * along;
          cy += qy * way * along - uy * along;
        }
      }
      PUSH.x += cx;
      PUSH.y += cy;
      PUSH.hard = true;
    }
  }
}

function room(state, d, S, dt) {
  const R = SPACE.room;
  if (state.t < R.from || d.legs.sq || d.ai.assign.t === "man") return;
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
    // A man defender holds his line, so this one gives all the way.
    around(state, d, o, S, o.ai.assign.t === "man" ? 1 : 0.5);
  }
  const p = hypot(PUSH.x, PUSH.y);
  if (p < 1e-6) return;
  const k = Math.min(1, ((PUSH.hard ? R.hard : R.acc) * dt) / p);
  d.vx += PUSH.x * k;
  d.vy += PUSH.y * k;
  if ((d.x < 0.6 && d.vx < 0) || (d.x > FIELD_W - 0.6 && d.vx > 0)) d.vx -= PUSH.x * k;
}

// One step, after coverage has moved d and before he turns.
export function spaceStep(state, d, dt) {
  if (!live(state, d)) return;
  const S = spaceOf(d);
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
