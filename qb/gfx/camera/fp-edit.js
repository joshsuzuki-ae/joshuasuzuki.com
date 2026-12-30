// The edit for First Person's broadcast replay angle: beats for
// replayJob()'s `edit` option that run forward through the whole tape at
// its own speed, each starting where the one before ended.
import { BODY, clamp, lerp, smooth, wrap, basis, project } from "./geom.js";

export const SHORTEST_SHOT = 1.1; // seconds

const ang = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const WIDE = { broadcast: 1, skycam: 0.95, reverse: 0.6, endzone: 0.7 };
const RELEASE = { shoulder: 1.06, pocket: 1.0, cart: 0.8, hard: 0.85, endzone: 0.5 };
const RUN = { headon: 0.97, cart: 1.0, chase: 1.0, hard: 0.95, slash: 0.85, skycam: 0.7 };
const HIT = { iso: 1, pocket: 0.95, orbit: 0.75, hard: 0.85, slash: 0.8, cart: 0.7 };
// Reduced motion: cameras that stand still, high up.
const STILL = { broadcast: 1, endzone: 0.8, reverse: 0.6 };

function impact(A) {
  const m = { iso: 1, headon: 0.95, slash: 1, hard: 0.97, cart: 0.9, orbit: 0.75 };
  if (A.story === "deep" || A.story === "touchdown") m.iso = 1.08;
  if (A.story === "breakup" || A.kind === "int") { m.orbit = 1; m.hard = 1.05; }
  if (A.story === "short") { m.slash = 1.05; m.hard = 1.05; m.iso = 0.9; }
  return m;
}

export function forwardEdit({ calm = false } = {}) {
  return (tape, A, kit) => {
    const S0 = A.start, end = A.end, stop = A.whistle ?? end, { P } = tape;
    const thrown = A.relT !== null, away = A.kind === "away";
    const loose = thrown && A.runT === null;
    let at = S0;
    const beats = [];
    // Each beat runs from where the last ended to `to`.
    const cut = (to, o) => {
      if (to - at < SHORTEST_SHOT - 1e-6 || end - to < SHORTEST_SHOT - 1e-6) return false;
      beats.push({ ...o, t0: at, t1: to });
      at = to;
      return true;
    };
    const close = (o) => beats.push({ ...o, t0: at, t1: end });

    // The whole play, with a loose ball let go once it has come down.
    const whole = (t, ball) => {
      if (!loose || t <= A.landT) return kit.whole(t, ball);
      const k = smooth((t - A.landT) / 0.8), p = P(A.subject, t);
      return kit.whole(t, { x: lerp(ball.x, p.x, k), y: lerp(ball.y, p.y, k), z: lerp(ball.z, 1.2, k), air: false });
    };
    // The quarterback and the first yards of a ball thrown away.
    const gone = (t, ball) => {
      const pts = [], q = kit.body(pts, A.qb, t, 3);
      if (t > A.relT) {
        const b = t > A.landT ? tape.B(A.landT - 1 / 60) : ball;
        const dx = b.x - q.x, dy = b.y - q.y, d = Math.hypot(dx, dy) || 1, r = Math.min(d, 9) / d;
        pts.push([q.x + dx * r, q.y + dy * r, 1], [q.x + dx * r, q.y + dy * r, Math.min(b.z, 5)]);
        return { c: [q.x + dx * r * 0.35, q.y + dy * r * 0.35, 1.2], pts };
      }
      return { c: [q.x, q.y + 2, 1], pts };
    };
    // One man, and the loose ball near him after an incompletion.
    const caught = (id, other) => {
      const f = kit.one(id, other, 3.5, 4, A.from);
      if (!loose) return f;
      return (t, ball) => {
        const r = f(t, ball);
        if (t >= A.landT) {
          const [x, y] = r.c, d = Math.hypot(ball.x - x, ball.y - y), k = 1 - smooth((d - 3) / 3);
          if (k > 0) r.pts.push([lerp(x, ball.x, k), lerp(y, ball.y, k), lerp(1, ball.z, k)]);
        }
        return r;
      };
    };
    const wide = (o = {}) => ({ type: "wide", subject: A.subject, other: A.other, key: null, ball: thrown && !away, frame: away ? gone : whole, prefer: WIDE, want: 0.13, ...o });

    // Runs from `at` to the end in one shot, or two when it is long.
    const runOut = (o) => {
      const left = end - at;
      if (left > 5.2) cut(at + left * 0.5, { ...o, key: at + left * 0.25 });
      close(o);
    };
    const run = (line) => ({ type: "run", subject: A.subject, other: A.tackler || null, key: stop - 0.1, line, frame: kit.one(A.subject, A.tackler || null, 4), prefer: RUN, want: 0.3 });

    if (calm || end - S0 < SHORTEST_SHOT * 2) {
      close(wide({ key: A.keyT, prefer: calm ? STILL : WIDE, ease: calm ? 2.2 : 1, want: calm ? 0.1 : 0.13, scale: calm ? 1.25 : 1 }));
    } else if (away) {
      cut(A.relT + 0.4, { type: "release", subject: A.qb, key: A.relT, frame: kit.qbF, prefer: RELEASE, want: 0.36, face: 0.3, scale: 1.1 });
      close(wide({ key: A.keyT, prefer: { broadcast: 1, skycam: 0.9, endzone: 0.7 }, want: 0.16 }));
    } else if (thrown) {
      const big = A.story === "deep" || A.story === "touchdown" || A.kind === "int" || A.yards >= 20 || A.runFor > 2.5;
      const grab = { type: "catch", subject: A.subject, other: A.other || null, key: A.keyT, ball: true, frame: caught(A.subject, A.other || null), prefer: impact(A), want: 0.42, scale: 0.9 };
      const lead = Math.max(S0 + SHORTEST_SHOT, Math.min(end - SHORTEST_SHOT - 0.01, A.keyT - clamp(A.T * 0.8, 0.7, 1.4)));
      const release = { type: "release", subject: A.qb, key: A.relT, ball: true, frame: kit.qbF, prefer: RELEASE, want: 0.38, face: 0.3 };
      const out = A.relT + Math.min(0.3, A.T * 0.3);
      if (A.T > 0.9 && (big || A.relT - S0 < 2.6) && out - S0 >= SHORTEST_SHOT && end - out >= SHORTEST_SHOT) {
        if (out - S0 > 3) cut(out - 1.5, wide({ subject: A.qb, other: null, ball: false, want: 0.15 }));
        cut(out, release);
        // A long flight is followed from high up before the close shot.
        if (A.keyT - at > 2.4) cut(A.keyT - 1.2, wide());
      } else if (A.keyT - lead >= 0.45) cut(lead, wide());
      if (A.keyT - at < 0.45 && at === S0) {
        // Too soon for a close shot of its own: one wider shot holds both.
        const o = wide({ key: A.keyT, scale: 0.85, want: 0.17 });
        if (A.runFor > 2.2 && cut(Math.max(A.keyT + 0.6, S0 + SHORTEST_SHOT), o)) runOut(run(ang(A.to, A.stop)));
        else close(o);
      } else {
        if (at === S0) grab.scale = 1.1;
        if (A.runFor > 2.0 && cut(Math.max(A.keyT + 0.7, at + SHORTEST_SHOT), grab)) runOut(run(ang(A.to, A.stop)));
        else close(grab);
      }
    } else if (A.kind === "sack") {
      cut(Math.max(S0 + SHORTEST_SHOT, stop - 1.4), wide({ subject: A.qb, frame: kit.one(A.qb, A.other || null, 10), prefer: { skycam: 1, endzone: 0.8, broadcast: 0.8 }, want: 0.2, scale: 0.85 }));
      close({ type: "hit", subject: A.qb, other: A.other || null, key: stop, frame: kit.one(A.qb, A.other || null, 6), prefer: HIT, want: 0.32 });
    } else if (A.runT !== null) {
      cut(Math.max(S0 + SHORTEST_SHOT, Math.min(A.runT + 0.8, stop - 2.6)), wide({ other: null, key: A.runT, want: 0.14 }));
      runOut(run(ang(P(A.subject, at), A.stop)));
    } else close(wide({ key: A.keyT }));

    for (const b of beats) {
      if (b.key !== null && b.key !== undefined) b.key = clamp(b.key, b.t0, b.t1);
      kit.add({ ...b, fast: 1, slow: 1, hold: 0, ease: b.ease || 1.15 });
    }
  };
}

// Fewer candidates than the director tries, enough for a clear view.
export function candidates(beat, kinds, home) {
  const out = [];
  kinds.slice(0, 5).forEach((k, i) => {
    if (k === "broadcast") { out.push([k, home, 1], [k, -home, 1]); return; }
    out.push([k, home, 0], [k, home, 2]);
    if (i < 3) out.push([k, -home, i % 2 ? 2 : 0]);
  });
  return out;
}

// Yards within which a man crowds a low lens.
export const CROWD = 2.6;

// What a shot played at full speed asks beyond the director's own scoring:
// nobody walking through the lens, and no whipping pan.
export function lean(shot, beat, tape) {
  const e = {}, b = {}, q = {};
  let cost = 0, near = 0, whip = 0, was = null;
  const M = clamp(Math.ceil(shot.dur * 8), 8, 40), du = shot.dur / M;
  for (let m = 0; m <= M; m++) {
    const u = m * du;
    shot.poseAt(u, e);
    const yaw = Math.atan2(e.ly - e.y, e.lx - e.x);
    if (was !== null) whip = Math.max(whip, Math.abs(wrap(yaw - was)) / du);
    was = yaw;
    if (e.z > 4.5 || m % 2) continue;
    basis(e, 16 / 9, b);
    const t = shot.t0 + u, p = tape.P(beat.subject, t), far = Math.hypot(p.x - e.x, p.y - e.y);
    for (const a of tape.all) {
      if (a.id === beat.subject) continue;
      const o = tape.P(a.id, t), d = Math.hypot(o.x - e.x, o.y - e.y);
      if (d < CROWD) near = Math.max(near, 1);
      else if (d < Math.min(7, far * 0.4) || d < far * 0.6) {
        project(b, o.x, o.y, BODY * 0.6, q);
        if (q.d > 0 && q.u > -0.1 && q.u < 1.1 && q.v > -0.2 && q.v < 1.3) near = Math.max(near, d < Math.min(7, far * 0.4) ? 0.5 : 0.3);
      }
    }
  }
  cost += near * 1.6;
  cost += Math.max(0, whip - 0.9) * 1.5;
  return -cost;
}
