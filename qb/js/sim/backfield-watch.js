// Where a receiver looks who sits down after the ball has gone to someone
// else. Sitting down turns him to the quarterback, and that turn with the
// one back round at the catch made a full circle in half a second. Here
// he opens partway toward where the ball is going. One already sitting
// when the ball left keeps the facing he had. (after-catch.js keeps it
// through the stride before he reads the catch.)

import { hypot, atan2, cos, sin } from "./math.js";
import { angleDiff, clamp, rotateToward } from "./geom.js";
import { ROOM } from "./backfield-room.js";

const free = (r) => r.route && !r.route.block && !r.route.stalk && !r.route.legal && !r.screenBlock && !(r.down > 0);

// Sitting in his window, or working back off the sideline.
function sitting(r) {
  if (r.status === "settled") return true;
  const run = r.route.run;
  return run && !run.left ? run.wall === "back" : !!r.route.sideline && r.route.sideline.phase === "back";
}

export function watchStep(state, B, dt) {
  const W = ROOM.watch;
  if (!W.on || state.phase !== "air" || state.screen || state.physics !== 2) return;
  const b = state.ball;
  if (!b || !b.target || b.throwaway || !b.targetId) return;
  const R = state.receivers;
  let S = B.watch;
  if (!S || S.t !== b.releaseT) {
    // Who was sitting already.
    S = B.watch = { t: b.releaseT, was: {}, to: {} };
    for (let i = 0; i < R.length; i++) if (R[i].route && sitting(R[i])) S.was[R[i].id] = true;
  }
  const qb = state.qb;
  for (let i = 0; i < R.length; i++) {
    const r = R[i];
    const e = r.faceTarget;
    if (!e || r.id === b.targetId || S.was[r.id] || !free(r) || !sitting(r)) continue;
    // Only the look back at the quarterback that sitting down gives him.
    if (Math.abs(e.x - qb.x) > 0.5 || Math.abs(e.y - qb.y) > 0.5) continue;
    let to = S.to[r.id];
    if (to === undefined) {
      const dx = b.target.x - r.x;
      const dy = b.target.y - r.y;
      const d = hypot(dx, dy) < W.near ? 0 : angleDiff(r.facing, atan2(dy, dx));
      to = S.to[r.id] = r.facing + clamp(d - clamp(d, -W.slack, W.slack), -W.most, W.most);
    }
    const f = rotateToward(r.facing, to, W.spin * dt);
    r.faceTarget = { x: r.x + r.vx * dt + cos(f) * 5, y: r.y + r.vy * dt + sin(f) * 5 };
  }
}
