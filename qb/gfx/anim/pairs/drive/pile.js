// The jolt that runs through a held run block when the ball carrier piles
// into it (a "pile" record in s.bumps). The man he hits is knocked into
// his opponent, whose pads pop up a moment later; the pair is wrung round
// the way it is shoved and then braces. layers/bump.js leans the struck
// man as well, so most of what is added here goes to the other man and
// to the pair as a whole. Every curve is read off the seconds since the
// hit, so a replay shows the same. Read only.
import { fightAt, fightHelpAt } from "../../solid-read.js";
import { clamp, lerp, sat, smooth, ramp } from "../math.js";
import { DRIVE, DT, drivenSpec } from "./read.js";

const SPAN = 1.1; // seconds the whole reaction lasts
const LAG = 0.06; // seconds the blow takes to cross the pair

// A blow: sharp in, easing out.
function blow(u, rise = 0.09, fall = 0.5) {
  if (u <= 0 || u >= rise + fall) return 0;
  if (u < rise) return smooth(u / rise);
  const y = 1 - (u - rise) / fall;
  return y * y * (3 - 2 * y);
}
const swell = (u, a, b, c, d) => ramp(u, a, b) * (1 - ramp(u, c, d));

// The pile into the block of `by` on `on` under way at `t`, or null. A
// hit on the second blocker of a double team counts too.
export function pileAt(s, by, on, t) {
  const L = s && s.bumps;
  if (!L || !DRIVE.pile.on) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (!r || r.kind !== "pile" || r.t0 > t || t - r.t0 >= SPAN) continue;
    if (r.a === by || r.a === on) continue;
    if (r.b === by || r.b === on) return r;
    const f = fightAt(s, on, r.t0, 0.1);
    if (f && f.on === on && (f.by === r.b || fightHelpAt(f, r.t0) === r.b)) return r;
  }
  return null;
}

// How hard the pair feels it, about 1 for a full hit. A back driven into
// his own blocker (`side`) always shows; a passing touch shows less.
export function pileForce(r) {
  const f = sat(Number.isFinite(r.force) ? r.force : ((r.close || 4) - 0.5) / 5.5), P = DRIVE.pile;
  return (r.side ? lerp(P.least, 1, sat((f - 0.3) / 0.7)) : lerp(0.3, 1, f)) * P.gain;
}

// The way the struck man is shoved, into `out`.
function wayOf(r, out) {
  let x = Number.isFinite(r.nx) ? r.nx : 0, y = Number.isFinite(r.ny) ? r.ny : 1;
  const d = r.side && r.db, v = d ? Math.hypot(d.vx || 0, d.vy || 0) : 0;
  if (v > 0.3) { x = lerp(x, d.vx / v, 0.7); y = lerp(y, d.vy / v, 0.7); }
  const l = Math.hypot(x, y);
  out[0] = l > 0.1 ? x / l : 0; out[1] = l > 0.1 ? y / l : 1;
  return out;
}

// What the second blocker of a double team on `on` shows at `t`, or null.
const W2 = [0, 1];
export function pileMate(s, f, on, t, out) {
  const r = pileAt(s, f.by, on, t);
  if (!r) return null;
  out ||= { hit: 0, brace: 0, across: 0 };
  const u = t - r.t0, k = pileForce(r), mine = r.b === fightHelpAt(f, r.t0);
  wayOf(r, W2);
  const w = k * (mine ? 1 : 0.7) * (r.b === on ? -1 : 1);
  out.hit = w * blow(u - (mine ? 0 : LAG * 1.5), 0.1, 0.5);
  out.brace = k * swell(u, 0.3, 0.5, 0.6, SPAN);
  // Toward his left, taking the group to face downfield.
  out.across = -W2[0] * k * blow(u - LAG, 0.12, 0.6);
  return out;
}

// Lays that over the second blocker's carriage `Z` (mateShape()).
export function pileShape(T, Z) {
  const P = T.pile;
  if (!P) return Z;
  // His own turn gives way where it goes against the blow.
  const calm = 1 - 0.7 * sat(Math.abs(P.hit) * 1.5), lay = (v, add) => (v * add < 0 ? v * calm : v) + add;
  Z.lean = lay(Z.lean, 0.32 * P.hit) + 0.08 * P.brace;
  Z.low = lay(Z.low, 0.06 * P.hit) + 0.04 * P.brace;
  Z.fwd = lay(Z.fwd, 0.14 * P.hit);
  Z.side = lay(Z.side, 0.1 * P.across);
  Z.bank += 0.3 * P.across; Z.aim -= 0.35 * P.across;
  return Z;
}

const man = () => ({ pitch: 0, knee: 0, turn: 0, roll: 0, nod: 0, tilt: 0, look: 0 });

// The jolt for a run block solver's pair, or null where the solver is
// left alone. After `step(axis, two, free)`:
//   on      whether anything is asked
//   w       0..1 how much of the pair's own fighting gives way
//   surge, sway, twist, open   as the exchange's channels
//   men     [blocker, defender]: pitch, knee, turn, roll in each man's
//           own frame; nod (+ up), tilt (+ toward the blocker's left)
//           and look for his head
export function drivePile(spec) {
  if (!drivenSpec(spec)) return null;
  const { a, b } = spec.sim, way = [0, 1];
  const J = { on: false, began: false, w: 0, u: 0, k: 0, first: 0, surge: 0, sway: 0, twist: 0, open: 0, men: [man(), man()], step };
  let rec = null, clock = null, raw = null, along = 1, across = 0, side = 1, share = 1, inn = 1, keep = 1, done = -1;

  function clear() {
    J.on = false; J.w = J.surge = J.sway = J.twist = J.open = 0;
    for (const m of J.men) m.pitch = m.knee = m.turn = m.roll = m.nod = m.tilt = m.look = 0;
  }

  // `axis`: the way from blocker to defender. `two`: 0..1 doubled.
  // `free`: the block has been let go.
  function step(axis, two, free) {
    const s = spec.sim.state();
    J.began = false;
    if (!s || !s.bumps || !s.bumps.length) { if (J.on) clear(); rec = null; return J; }
    const st = s.t || 0;
    if (clock === null || st !== raw) { clock = clock === null || Math.abs(st - clock) > 0.1 ? st : Math.max(st, clock + DT * 0.5); raw = st; }
    else if (clock - st < 0.06 || (s.phase === "dead" && rec)) clock += DT;
    const r = free || rec ? null : pileAt(s, a.id, b.id, st);
    if (r && r.t0 !== done) {
      rec = r; J.began = true; keep = 1;
      wayOf(r, way);
      const fx = Math.cos(axis), fy = Math.sin(axis);
      along = way[0] * fx + way[1] * fy; across = -way[0] * fy + way[1] * fx;
      J.first = r.b === b.id ? 1 : 0;
      share = r.b === a.id || r.b === b.id ? 1 : 0.75;
      // Straight on, the pair still wrings round one way.
      side = Math.abs(across) > 0.15 ? Math.sign(across) : r.side ? -r.side : 1;
      J.k = pileForce(r);
      // Met part way through, it eases in.
      inn = st - r.t0 > 0.1 ? 0 : 1;
    }
    if (!rec) return J;
    const u = (J.u = clock - rec.t0);
    if (u >= SPAN || u < -0.1) { done = u > 0 ? rec.t0 : -1; rec = null; clear(); return J; }
    inn = Math.min(1, inn + DT * 8);
    if (free) keep = Math.max(0, keep - DT * 2.5);
    const P = DRIVE.pile, k = J.k * inn * keep, g = k * share;
    const e = blow(u, 0.07, 0.55), e2 = blow(u - LAG, 0.07, 0.55), brace = swell(u, 0.32, 0.52, 0.62, SPAN);
    const snap = blow(u - LAG - 0.03, 0.08, 0.3), whip = swell(u - LAG, 0.2, 0.32, 0.34, 0.6);
    // How much goes through the pair from the struck man to the other.
    const thru = J.first ? -along : along, go = J.first ? -1 : 1, push = clamp(thru, 0.3, 1);
    const lat = side * clamp(Math.abs(across) * 1.4, 0.5, 1);
    const room = 1 - 0.35 * sat(two);
    J.on = true;
    J.w = sat(k * 1.2) * swell(u, 0, 0.06, 0.4, 0.8);
    J.surge = (P.go * go * push * e2 - 0.05 * go * brace) * g;
    J.sway = P.across * lat * e2 * g * room;
    // The struck man is carried further across than the other.
    J.twist = -go * 0.36 * lat * blow(u, 0.1, 0.6) * g * room;
    J.open = (-0.06 * e + 0.07 * swell(u, 0.18, 0.32, 0.36, 0.7)) * g * push;

    const H = J.men[J.first], O = J.men[1 - J.first], hs = J.first ? -1 : 1, os = -hs;
    // The struck man is driven in over his feet.
    H.pitch = (0.2 * push * e - 0.04 * brace) * g;
    H.knee = (8 * e + 5 * brace) * g;
    H.turn = -go * 0.4 * lat * e * g;
    H.roll = hs * 0.28 * lat * e * g;
    H.nod = (-0.35 * e + 0.15 * whip) * g;
    H.tilt = 0.5 * lat * e * g;
    H.look = 0;
    // The other takes it through him: pads and head knocked back, then
    // he digs in again.
    O.pitch = (-P.rock * push * e2 + 0.12 * brace) * k;
    O.knee = (-8 * push * e2 + 8 * brace) * k;
    O.turn = -go * 0.45 * lat * e2 * k * room;
    O.roll = os * 0.36 * lat * e2 * k;
    O.nod = (0.7 * snap - 0.3 * whip) * k;
    O.tilt = 0.9 * lat * snap * k;
    O.look = -go * 0.35 * lat * snap * k;
    return J;
  }
  return J;
}
