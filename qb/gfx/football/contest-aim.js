// The end of a contested throw on snaps with solid bodies. The catch
// layer settles one point where the hands of both men meet the ball
// (anim/layers/catch/contest.js); the drawn ball bends exactly there.
import { clamp, mix, sub } from "./flight.js";

function shared(c) {
  const L = c.d.men;
  if (!L) return null;
  for (let i = 0; i < L.length; i++) {
    const C = L[i].catcher, a = C && C.duelAt;
    if (a && C.mode === "go" && a.key === c.b.releaseT && Number.isFinite(a.x + a.y + a.z)) return a;
  }
  return null;
}

// Bends the throw to that point. Returns the seconds the bend comes in
// over, or 0 when nobody contests it.
export function contestAim(c, shot, F) {
  if (c.s.solid !== 1 || F.thrownAway || F.left > 1) return 0;
  const a = shared(c);
  if (!a) {
    if (!shot.duel) return 0;
    // Called off: back toward the arc.
    shot.bend = mix(shot.bend, [0, 0, 0], 1 - Math.exp(-c.dt * 10));
    return shot.duel;
  }
  const want = sub([a.x, a.y, a.z], F.end);
  if (shot.duel === undefined) {
    // Once the usual bend is under way it keeps its time.
    shot.duel = shot.aiming ? Math.min(0.22, F.span * 0.5) : Math.max(0.05, Math.min(a.over, F.span * 0.8));
    shot.duelLate = !!shot.aiming;
    shot.duelFrom = shot.aiming ? shot.bend : [0, 0, 0];
  }
  shot.bend = a.w >= 1 ? want : mix(shot.duelFrom, want, a.w);
  shot.aiming = true;
  return shot.duel;
}

// Share of the bend in with `left` seconds to go. It comes in evenly
// over the whole of `over`, easing off the arc.
export function contestBend(left, over) {
  const u = clamp(1 - left / over);
  return u * u * (2.2 - 1.2 * u);
}
