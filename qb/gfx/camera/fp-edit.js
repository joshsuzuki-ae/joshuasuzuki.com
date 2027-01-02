// The edit for First Person's broadcast replay angle: beats for
// replayJob()'s `edit` option that run forward through the whole tape at
// its own speed, each starting where the one before ended.
import { clamp, lerp, smooth } from "./geom.js";
import { aloft, operator, steadyLens } from "./fp-edit-frame.js";
import { company, everyoneAt } from "./fp-edit-judge.js";
import { carryRig, catchRig, carryOnRig, releaseRig, runRig, flightOf } from "./fp-edit-rig.js";
import { sightOf, sightLean, crowding, sideFor, sideLean } from "./fp-edit-sight.js";
import { SCREEN, inTraffic, screenSight, screenLean, outsideLean, screenRig, holdOn } from "./fp-edit-screen.js";
import { readTip, tipFrame, tipAfter } from "./fp-edit-tip.js";
import { FOLLOW, cutAfterThrow, diceOf, passerFrame, pocketFrame, throwRig, throwLean, THROW } from "./fp-edit-throw.js";

export { lean, CROWD } from "./fp-edit-judge.js";

export const SHORTEST_SHOT = 1.1; // seconds

const ang = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const WIDE = { broadcast: 1, skycam: 0.95, reverse: 0.5, endzone: 0.7 };
const RELEASE = { shoulder: 1.06, pocket: 1.0, cart: 0.8, hard: 0.85, endzone: 0.5 };
const RUN = { headon: 0.97, cart: 1.0, chase: 1.0, hard: 0.95, slash: 0.85, skycam: 0.7 };
const HIT = { iso: 1, pocket: 0.95, orbit: 0.75, hard: 0.85, slash: 0.8, cart: 0.7 };
// Reduced motion: cameras that stand still, high up.
const STILL = { broadcast: 1, endzone: 0.8, reverse: 0.6 };
// A long flight, and cameras far enough off to bring a ball in.
const FLIGHT = { skycam: 1.1, broadcast: 0.95, endzone: 0.9 };
const CARRIED = { hard: 1.2, chase: 0.95, slash: 1.1, iso: 0.9 };
// One shot on passer and receiver both, for a throw too quick to cut in.
const BOTH = { chase: 1.15, hard: 1.0, slash: 1.0, iso: 0.85 };
// On the man who tips a pass.
const TIPPED = { hard: 1.05, slash: 1.0, chase: 0.95, iso: 0.9 };
const ABOVE = { hard: 1.1, chase: 1.0, slash: 1.0 };
// On the man with the ball before he breaks out.
const CARRY = { shoulder: 1.05, chase: 1.0, hard: 0.95, skycam: 0.8 };

// Cameras for a catch, all from the side or the passer's half of it.
function impact(A, far) {
  const m = far ? { ...CARRIED } : { iso: 1, slash: 0.95, hard: 1.05, chase: 1.0, orbit: 0.8 };
  if (!far) {
    if (A.story === "deep" || A.story === "touchdown") m.iso = 1.08;
    if (A.story === "breakup" || A.kind === "int") { m.orbit = 1; m.hard = 1.05; }
    if (A.story === "short") { m.slash = 1.05; m.hard = 1.05; m.iso = 0.9; }
  }
  return m;
}

// How far off the man a ball is, height counting for more on a wide screen.
const gapOf = (p, b, aspect) => Math.hypot(b.x - p.x, b.y - p.y, (b.z - 1.5) * clamp(aspect, 0.8, 1.8));

// The earliest second, no earlier than `most` before the catch, from which
// the ball stays within `gap` of the man it goes to.
function nearFrom(tape, A, gap, most, aspect) {
  let t = A.keyT;
  const lo = Math.max(A.airT, A.keyT - most);
  while (t - 1 / 30 >= lo) {
    const u = t - 1 / 30;
    if (gapOf(tape.P(A.subject, u), aloft(tape, A, u), aspect) > gap) break;
    t = u;
  }
  return t;
}

// How open the ground about a man is.
function room(tape, id, t) {
  const all = everyoneAt(tape, t), p = all[tape.idx.get(id)];
  let c = 0;
  for (const q of all) if (q !== p) c += 1 - smooth((Math.hypot(q.x - p.x, q.y - p.y) - 1) / 3);
  return c;
}

const calmLens = (W, du) => steadyLens(W, du, 0.25, 0.3);

export function forwardEdit({ calm = false, aspect = 16 / 9 } = {}) {
  return (tape, A, kit, { tail = 0 } = {}) => {
    const tip = readTip(tape, A);
    const S0 = A.start, end = A.end, stop = A.whistle ?? end, { P } = tape;
    // Contact, which the shots are timed to when a struggle follows it.
    const hit = A.hitT ?? stop;
    // The last shot may be shorter on the tape when it runs on past it.
    const lastLeast = SHORTEST_SHOT - clamp(tail || 0, 0, 0.5);
    const thrown = A.relT !== null, away = A.kind === "away";
    const loose = thrown && A.runT === null;
    let at = S0;
    const beats = [];
    // Each beat runs from where the last ended to `to`.
    const cut = (to, o) => {
      if (to - at < SHORTEST_SHOT - 1e-6 || end - to < lastLeast - 1e-6) return false;
      if (hit < stop && to > hit - 0.4) return false;
      beats.push({ ...o, t0: at, t1: to });
      at = to;
      return true;
    };
    const close = (o) => beats.push({ ...o, t0: at, t1: end });

    // The whole play, with a loose ball let go once it has come down.
    const calmWhole = (t, ball) => {
      if (tip && t > A.keyT) return kit.whole(t, { ...tip.loose(t), air: false });
      if (!loose || t <= A.landT) return kit.whole(t, ball);
      const k = smooth((t - A.landT) / 0.8), p = P(A.subject, t);
      return kit.whole(t, { x: lerp(ball.x, p.x, k), y: lerp(ball.y, p.y, k), z: lerp(ball.z, 1.2, k), air: false });
    };
    // The same, tighter: the quarterback is let go after his follow-through.
    const whole = (t, ball) => {
      const pts = [];
      if (!thrown) {
        const q = kit.body(pts, A.subject, t, 2.2);
        return { c: [q.x, q.y + 1.5, 1], pts };
      }
      if (t < A.relT) {
        const q = kit.body(pts, A.qb, t, 2.2);
        // Lean toward the side the ball will go, as an operator who knows the play.
        const r = P(A.subject, A.relT), k2 = smooth(1 - (A.relT - t) / 1.0);
        const d = Math.hypot(r.x - q.x, r.y - q.y) || 1, m = Math.min(1, 16 / d) * k2;
        pts.push([lerp(q.x, r.x, m), lerp(q.y, r.y, m), 0.3], [lerp(q.x, r.x, m), lerp(q.y, r.y, m), 2]);
        for (const dx of [-3.5, 3.5]) pts.push([q.x + dx, q.y + 5, 1]);
        return { c: [lerp(q.x, r.x, m * 0.3), lerp(q.y + 2, r.y, m * 0.3), 1], pts };
      }
      const sub = kit.body(pts, A.subject, t, 1.5);
      let b = ball;
      if (tip && t > A.keyT) b = tip.loose(t);
      else if (loose && t > A.landT) {
        const k = smooth((t - A.landT) / 0.8);
        b = { x: lerp(ball.x, sub.x, k), y: lerp(ball.y, sub.y, k), z: lerp(ball.z, 1.2, k) };
      }
      pts.push([b.x, b.y, b.z + 0.3]);
      // The passer is kept through his follow-through.
      const left = smooth((t - A.relT - FOLLOW.most) / 0.8), q = P(A.qb, t);
      if (left < 1) for (const z of [0, 2.2]) pts.push([lerp(q.x, b.x, left), lerp(q.y, b.y, left), lerp(z, 1, left)]);
      const k = lerp(0.3, 0.6, smooth((t - A.relT) / (A.T * 0.8)));
      return { c: [lerp(b.x, sub.x, k), lerp(b.y, sub.y, k), lerp(1.2, b.z, 0.3)], pts };
    };
    // The quarterback and the first yards of a ball thrown away.
    const gone = (t, ball) => {
      const pts = [], q = kit.body(pts, A.qb, t, calm ? 3 : 2.4);
      if (t > A.relT) {
        const b = t > A.landT ? tape.B(A.landT - 1 / 60) : ball;
        const dx = b.x - q.x, dy = b.y - q.y, d = Math.hypot(dx, dy) || 1, r = Math.min(d, calm ? 9 : 7) / d;
        pts.push([q.x + dx * r, q.y + dy * r, 1], [q.x + dx * r, q.y + dy * r, Math.min(b.z, 5)]);
        return { c: [q.x + dx * r * 0.35, q.y + dy * r * 0.35, 1.2], pts };
      }
      return { c: [q.x, q.y + 2, 1], pts };
    };
    // One man, and the loose ball near him after an incompletion.
    const caught = (id, other, reach = 3.5) => {
      const f = kit.one(id, other, reach, 0, null);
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
    const wide = (o = {}) => ({ type: "wide", subject: A.subject, other: A.other, key: null, ball: thrown && !away, frame: away ? gone : whole, prefer: WIDE, want: 0.18, scale: 0.72, ...o });

    // Runs from `at` to the end in one shot, or two when it is long.
    const runOut = (o) => {
      const left = end - at;
      if (left - (stop - hit) > 5.2) cut(at + left * 0.5, { ...o, key: at + left * 0.25 });
      close(o);
    };
    const run = (line) => ({ type: "run", subject: A.subject, other: A.tackler || null, key: hit - 0.1, line, frame: kit.one(A.subject, A.tackler || null, 4), prefer: RUN, want: 0.3, rig: runRig });

    if (calm || end - S0 < SHORTEST_SHOT + lastLeast) {
      close(calm ? wide({ key: A.keyT, prefer: STILL, ease: 2.2, want: 0.1, scale: 1.25, frame: away ? gone : calmWhole, calm: true }) : wide({ key: A.keyT, ease: 1 }));
    } else if (away) {
      cut(A.relT + 0.4, { type: "release", subject: A.qb, key: A.relT, frame: kit.qbF, prefer: RELEASE, want: 0.36, face: 0.3, scale: 1.1, rig: releaseRig });
      close(wide({ key: A.keyT, prefer: { broadcast: 1, skycam: 0.9, endzone: 0.7 }, want: 0.18, scale: 0.8 }));
    } else if (thrown) {
      const K = P(A.subject, A.keyT), line = A.dist > 3 ? A.heading : Math.PI / 2;
      const C = company(tape, A.subject, [[A.keyT - 0.25, 0.5], [A.keyT - 0.1, 1.2], [A.keyT, 1.5], ...(end - A.keyT > 0.1 ? [[Math.min(end, A.keyT + 0.15), 0.6]] : [])]);
      const crowd = C.some((c) => c.near.length) ? C : null;
      // When the ball is near enough to share a close shot, and when it must.
      const near = nearFrom(tape, A, 12, 1.0, aspect);
      // How high the ball still is half a second out.
      const drop = aloft(tape, A, A.keyT - 0.5).z, steep = drop > 5.8;
      const must = steep ? clamp(nearFrom(tape, A, 5.5, 0.35, aspect), A.keyT - 0.35, A.keyT - 0.18) : clamp(nearFrom(tape, A, 4.5, 0.3, aspect), A.keyT - 0.3, A.keyT - 0.16);
      const after = tip ? { after: tipAfter(tip, A) } : null;
      const carry = (t0, how, more = {}) => {
        const c = { subject: A.subject, air: A.airT, key: A.keyT, must, before: t0 < A.airT, how, ...after, ...more };
        return { carry: c, operate: operator(c), seenFrom: c.must, holdsBall: true };
      };
      // Seen from the side the ball crosses the picture fast, so the shot
      // opens wide enough to hold both, turns gently and closes as it comes in.
      const CLOSE = { stretch: 0.5, keep: 0.5, gain: 1.6, whole: 0.6, push: 0.65, range: 0.75, rate: 1.1, zoom: 0.16, close: true, sigma: 1.6, lean: 0.8, room: 0.7, take: 0.9, centre: 1, over: 1.3 };
      // A steep ball comes down too fast to share a tight frame early.
      const STEEP = { ...CLOSE, stretch: 0.3, keep: 0.3, gain: 1.3, whole: 0.4, push: 0.42, range: 0.48, rate: 0.42, zoom: 0.25, sigma: 1.2, lean: 0.6, room: 0.6, take: 0.6, centre: 0.7, over: 0.9 };
      const grab = (t0, both = false) => {
        const opens = both ? Math.max(t0, A.relT - 0.3) : t0, G = sightOf(tape, A, opens, { tip: !!tip });
        const g = { type: "catch", subject: A.subject, other: A.other || null, key: A.keyT, ball: true, frame: tip ? tipFrame(kit, tip, A) : caught(A.subject, A.other || null, 2.5), want: 0.3, scale: 0.85, company: crowd, reopen: 0.3, sight: sightLean(G), sides: true };
        const b0 = aloft(tape, A, t0), gap = gapOf(P(A.subject, t0), b0, aspect), far = both || gap > 11;
        const half = tip ? 1.1 : 1;
        if (both) Object.assign(g, carry(t0, { ...CLOSE, stretch: 0.3, range: 0.6, rate: 0.7, sigma: 0.8, lean: 0.5, centre: 0.6 }, { before: true, passer: Math.min(A.relT + 0.22, A.keyT), must: t0, size: 0.26, miss: 1.4, sky: 0.3 }));
        else Object.assign(g, carry(t0, steep ? STEEP : CLOSE, { size: 0.4, miss: 0.8, sky: 0.3 }));
        // Among bodies the low cameras give way to higher ones.
        const packed = crowding(tape, A.subject, opens, A.keyT), jammed = packed > 2.5;
        g.prefer = jammed ? ABOVE : tip ? TIPPED : both ? BOTH : impact(A, far);
        if (both) g.want = 0.2;
        if (far) {
          g.rig = carryRig({ K, from: b0, line, C: crowd, flight: flightOf(tape, A, Math.max(t0, A.keyT - 1.3), A.keyT), aspect, steep, G, half, want: both ? 0.28 : 0.38, roomy: both, lift: jammed ? 4 : 0 });
        } else g.rig = catchRig(crowd, G, { lift: clamp((packed - 1.2) * 1.5, 0, 4), half });
        // A screen among the linemen is seen from clear of them and stays
        // on the man who has the ball.
        const V = !tip && inTraffic(tape, A) ? screenSight(tape, A, G, { both, aspect }) : null;
        if (V) {
          const how = { ...g.carry.how, push: 0.4, range: 0.42, rate: 0.6, zoom: 0.2, sigma: 0.8, lean: 0.9, centre: 0, hold: 0.6 };
          Object.assign(g, carry(t0, how, { ...g.carry, how, after: holdOn(tape, A, Math.max(A.keyT, end - 0.4)) }));
          Object.assign(g, { prefer: SCREEN, rig: screenRig(V), sight: screenLean(V), frame: caught(A.subject, null, 0), scale: 0.8 });
        }
        // Shots before the catch keep to the side it is best seen from.
        const by = V ? 0 : sideFor(G);
        const lean = V ? outsideLean(V) : Math.abs(by) > 0.15 ? sideLean(by) : null;
        for (const b of beats) {
          b.keepSide = 2;
          const own = b.sight;
          if (lean) b.sight = own ? (sh, bt) => own(sh, bt) + lean(sh, bt) : lean;
        }
        g.keepSide = 2;
        return g;
      };
      const latest = Math.min(end - lastLeast - 0.01, hit < stop ? hit - 0.4 : Infinity);
      const earliest = S0 + SHORTEST_SHOT;
      const out = cutAfterThrow(A, earliest, latest);
      const release = { type: "release", subject: A.qb, key: A.relT, ball: true, frame: passerFrame(kit, A), prefer: THROW, want: 0.34, face: 0.3, rig: throwRig(tape, A, aspect), sight: throwLean(tape, A, aspect), sides: true };
      const pocket = (o = {}) => wide({ subject: A.qb, other: null, frame: pocketFrame(kit, A), ...o });
      if (out !== null) {
        // Mostly close on the passer; now and then a wider look at the pocket.
        const big = A.T > 0.9 && (A.story === "deep" || A.story === "touchdown" || A.kind === "int" || A.yards >= 20);
        const closeUp = big || diceOf(A) < 0.8;
        if (closeUp) {
          if (out - S0 > 3.8) cut(out - 1.8, pocket({ ball: false, want: 0.18 }));
          cut(out, release);
        } else cut(out, pocket({ key: A.relT, scale: 0.66, want: 0.2 }));
        // A long flight is followed from high up before the close shot.
        const fly = Math.min(latest, Math.max(out + SHORTEST_SHOT, clamp(near, A.keyT - 1.0, A.keyT - 0.7)));
        if (A.keyT - out > (steep ? 1.65 : 1.75) && A.keyT - fly >= 0.5) {
          const c = carry(out, { stretch: 0.5, gain: 2, push: 0.35, range: 0.4, rate: 0.35, sigma: 0.9, lean: 0.45, room: 0.45, lift: 0.2 }, { under: 8, miss: 1.6, sky: 1.0, size: 0.16, must: Math.max(must, fly) });
          cut(fly, wide({ ...c, frame: kit.one(A.subject, null, 0), prefer: FLIGHT, want: 0.12, scale: 1, rig: carryRig({ K, from: aloft(tape, A, out), line, C: null, flight: flightOf(tape, A, out, fly), aspect, want: 0.2, wide: true }) }));
        }
      } else if (A.dist <= 22) {
        // Too quick to cut between throw and catch: one shot holds both,
        // taken up well before the throw.
        const into = Math.min(A.relT - 0.8, latest);
        if (into >= earliest) cut(into, pocket({ ball: false, want: 0.18 }));
      }
      // A long throw with no room to cut is shown whole.
      const g = out === null && A.dist > 22 ? wide({ key: A.keyT, scale: 0.68, want: 0.2 }) : grab(at, out === null);
      if (A.runFor > 2.0 && cut(Math.max(A.keyT + 0.7, at + SHORTEST_SHOT), g)) runOut(run(ang(A.to, A.stop)));
      else close(g);
    } else if (A.kind === "sack") {
      cut(Math.max(S0 + SHORTEST_SHOT, hit - 1.4), wide({ subject: A.qb, frame: kit.one(A.qb, A.other || null, 7), prefer: { skycam: 1, endzone: 0.8, broadcast: 0.8 }, want: 0.24, scale: 0.68 }));
      close({ type: "hit", subject: A.qb, other: A.other || null, key: hit, frame: kit.one(A.qb, A.other || null, 6), prefer: HIT, want: 0.32 });
    } else if (A.runT !== null) {
      // Close on the man with the ball while he finds his way out, cutting
      // on where he has the most room about him.
      const lo = S0 + SHORTEST_SHOT, hi = Math.min(end - lastLeast - 0.01, Math.max(lo, hit - 1.9));
      const want = clamp(Math.min(A.runT + 0.2, hit - 2.3), lo, Math.max(lo, hi));
      let to = want, least = Infinity;
      for (let t = Math.max(lo, want - 0.4); t <= Math.min(hi, want + 0.3) + 1e-6; t += 0.1) {
        const c = room(tape, A.subject, t) + room(tape, A.subject, t + 0.3) + Math.abs(t - want) * 1.5;
        if (c < least) { least = c; to = t; }
      }
      to = Math.min(to, Math.max(lo, end - lastLeast - 0.01));
      const open = { type: "release", subject: A.subject, other: null, key: clamp(A.runT, S0, to), line: Math.PI / 2, frame: kit.one(A.subject, null, 0), prefer: CARRY, want: 0.26, face: 0.3, rig: carryOnRig };
      cut(to, open);
      runOut(run(ang(P(A.subject, at), A.stop)));
    } else close(wide({ key: A.keyT }));

    for (const b of beats) {
      if (b.key !== null && b.key !== undefined) b.key = clamp(b.key, b.t0, b.t1);
      const beat = { ...b, aspect, fast: 1, slow: 1, hold: 0, ease: b.ease || 1.15 };
      if (!calm && b.type !== "wide" && !b.operate) beat.lens = calmLens;
      kit.add(beat);
    }
  };
}

// Fewer candidates than the director tries, enough for a clear view. A
// catch is tried from both sides.
export function candidates(beat, kinds, home) {
  const out = [];
  kinds.slice(0, 5).forEach((k, i) => {
    if (k === "broadcast") { out.push([k, home, 1], [k, -home, 1]); return; }
    out.push([k, home, 0], [k, home, 2]);
    if ((beat.sides || beat.company) && i < 4) out.push([k, -home, 0], [k, -home, 2]);
    else if (i < 3) out.push([k, -home, i % 2 ? 2 : 0]);
  });
  return out;
}
