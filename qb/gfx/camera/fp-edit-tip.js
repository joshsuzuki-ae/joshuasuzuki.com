// A pass tipped in the lane or batted at the line, as First Person's
// broadcast replay reads it: the play is about the man who got a hand on
// the ball, and the ball that comes off it.
import { asPlayed } from "../../js/gameday/screen-picture.js";
import { looseTouch, looseRun, lateOf } from "../../js/gameday/solid-loose.js";
import { clamp, lerp, smooth } from "./geom.js";

const G = 10.73;
// How the renderer sends a knocked ball on (gfx/football/loose.js): the
// share of its pace kept and how fast it pops up. On a snap with solid
// bodies the touch itself says where the ball goes.
const KNOCK = { tipped: { keep: 0.27, pop: 3.6 }, "batted at the line": { keep: 0.03, pop: 3.5 } };

// Re-reads `A` for a tipped pass and returns { by, loose(t) }, or null
// for any other play. `loose(t)` is about where the ball is drawn after
// the tip.
export function readTip(tape, A) {
  const r = asPlayed(tape.s && tape.s.result) || {}, K = KNOCK[r.why];
  if (!K || A.kind !== "incomplete" || A.relT === null || A.runT !== null || !tape.idx.has(r.by)) return null;
  const by = r.by, last = Math.max(A.airT, A.keyT - 1 / 60), at = tape.B(last);
  const target = A.target && A.target !== by ? A.target : null;
  const q = tape.P(by, A.keyT), o = target ? tape.P(target, A.keyT) : null;
  A.subject = by;
  A.to = { x: at.x, y: at.y };
  A.air = at.y - (tape.s.los ?? 0);
  A.dist = Math.hypot(at.x - A.from.x, at.y - A.from.y);
  A.heading = Math.atan2(at.y - A.from.y, at.x - A.from.x);
  A.sep = o ? Math.hypot(o.x - q.x, o.y - q.y) : 99;
  A.other = o && A.sep < 5 ? target : null;
  A.stop = tape.P(by, A.whistle ?? A.end);
  A.story = A.sep < 2 ? "breakup" : A.kind;

  const b = tape.s.incompleteTail || tape.s.ball || {};
  const touch = looseTouch(tape.s, b);
  if (touch) {
    const run = looseRun(touch, b.from, lateOf(tape.s, touch, b)), q = {};
    const from = Number.isFinite(b.missTapeT) ? b.missTapeT : A.keyT;
    return { by, loose: (t) => { run.at(Math.max(0, t - from), q); return { x: q.x, y: q.y, z: q.z }; } };
  }

  // Its pace as it was struck.
  let vx, vy;
  if (b.T > 0 && b.from && b.target) { vx = (b.target.x - b.from.x) / b.T; vy = (b.target.y - b.from.y) / b.T; }
  else { const was = tape.B(Math.max(A.airT, last - 0.1)), dt = Math.max(1 / 60, last - Math.max(A.airT, last - 0.1)); vx = (at.x - was.x) / dt; vy = (at.y - was.y) / dt; }
  const z0 = Math.max(0.2, at.z), up = Math.min(K.pop, Math.max(2.2, (0.5 * G * 0.81 - z0) / 0.9));
  const fall = (up + Math.sqrt(up * up + 2 * G * (z0 - 0.12))) / G;
  // The renderer pulls the run in toward where the tape lays the ball.
  const rest = tape.B(A.end), want = Math.hypot(rest.x - at.x, rest.y - at.y);
  const pace = Math.hypot(vx, vy) * K.keep, ux = Math.cos(A.heading), uy = Math.sin(A.heading);
  const went = pace * fall * 1.25, most = want + 2;
  const k = went > most ? Math.max(0.3, most / went) : 1, v = pace * k;
  const loose = (t) => {
    const e = Math.max(0, t - A.keyT), run = v * Math.min(e, fall) + v * 0.6 * Math.max(0, e - fall);
    const z = e < fall ? z0 + up * e - 0.5 * G * e * e : 0.12 + Math.max(0, 2.4 * (e - fall) - 0.5 * G * (e - fall) ** 2);
    return { x: at.x + ux * run, y: at.y + uy * run, z };
  };
  return { by, loose };
}

// The points a shot on a tip holds after it: the ball with room about it,
// since which way it glances is not known exactly.
export function looseAt(tip, key, t) {
  const b = tip.loose(t), r = lerp(0.4, 1.5, smooth((t - key) / 0.8));
  return [[b.x, b.y, b.z + 0.5], [b.x, b.y, Math.max(0.05, b.z - 0.3)], [b.x + r, b.y, b.z], [b.x - r, b.y, b.z], [b.x, b.y + r, b.z], [b.x, b.y - r, b.z]];
}

// The man who tipped it and the ball after, the aim going over to the ball.
export function tipFrame(kit, tip, A) {
  const one = kit.one(tip.by, A.other, 3, 0, null);
  return (t, ball) => {
    const f = one(t, ball);
    if (t < A.keyT) return f;
    const b = tip.loose(t), k = 0.6 * smooth((t - A.keyT) / 0.7);
    return { c: [lerp(f.c[0], b.x, k), lerp(f.c[1], b.y, k), lerp(f.c[2], clamp(b.z, 0.8, 2.2), k)], pts: [...f.pts, ...looseAt(tip, A.keyT, t)] };
  };
}

// The same for a shot its own operator frames (fp-edit-frame.js).
export function tipAfter(tip, A) {
  return (t, man, aim) => {
    const b = tip.loose(t), k = 0.6 * smooth((t - A.keyT) / 0.7);
    return { man: [...man, ...looseAt(tip, A.keyT, t)], aim: [lerp(aim[0], b.x, k), lerp(aim[1], b.y, k), lerp(aim[2], clamp(b.z, 0.8, 2.2), k)] };
  };
}
