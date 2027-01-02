// What a pursuer makes of the chase: how hard he goes, when he breaks
// down, and when he throws himself into the hit. Records the simulation
// writes (s.breakdowns, s.misses, s.tackle) lead where they exist; the
// paths of the two men stand in where they don't.
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { CONTACT } from "../../../../js/sim/contact.js";
import { moveFor, namedBy } from "../bump/pass.js";

export const FAR = 30; // yards off beyond which a chaser runs as he did
// Yards between the two when a tackle is made, on earlier and measured bodies.
const tuned = (k, or) => (CONTACT && CONTACT[k] > 0 ? CONTACT[k] : or);
const REACH = tuned("reach", 1.15), CHASE = tuned("chase", 0.68), HARD = tuned("chaseHard", CHASE * 1.14);
// From how far off, and how fast, a chaser dives at the legs.
const DIVES = tuned("dive", 0), DIVE = DIVES || 1.9, DIVE_AT = DIVES ? 3.2 : 3.9;
// Whether breakdowns are recorded only over the moments they show.
const TIMED = !!CONTACT && CONTACT.breakShow > 0 && !(CONTACT.breakAt > 0);
// Seconds before contact that an escape is settled, where it is settled
// ahead of the miss.
export const ESCAPE = tuned("escapeAt", 0);
// `set`: a run whose end is settled, where the tackler comes in closer.
export const touchOf = (body, set = false) => (body ? (set ? Math.min(REACH, 0.8) : REACH) : 0.9);
export const settledRun = (s) => !!s && !!s.runFit && s.phase === "yac";
// Whether `id` carries a called screen. Defenders come downhill at him
// fast, and one behind him dives only once he is losing ground.
export const screenRun = (s, id) => !!s && !!s.screen && !!s.screen.kind && s.phase === "yac" && id != null && s.screen.targetId === id;
// How the quarterback runs on measured bodies: "free" on a steered
// scramble, "keep" when he kept it on a zone read, else "".
export const qbRun = (s) => (!s || s.phase !== "live" ? "" : s.optionKeep ? (s.rpoRun ? "keep" : "") : s.free ? "free" : "");
// When a quarterback who kept it on a zone read took off, or NaN. A tape
// may not call him a runner until he is up to speed.
export const keptAt = (s) => (s && s.optionKeep && s.rpoRun && s.scramble && Number.isFinite(s.scramble.t0) ? s.scramble.t0 : NaN);
// Yards between the two when he is tackled, and from which a chaser he
// is running past dives at him.
const QB_REACH = 1.2, KEEP_REACH = 1.15, QB_DIVE = 1.7;
export const qbTouch = (qb) => (qb === "keep" ? KEEP_REACH : QB_REACH);
// Seconds a recorded miss lasts when its record gives no end.
export const MISS_FOR = tuned("missDown", 0.9);
export function missFor(kind) {
  const by = CONTACT && CONTACT.missDownBy, k = by && typeof kind === "string" ? by[kind] : 0;
  return k > 0 ? MISS_FOR * k : MISS_FOR;
}

export const createRead = () => ({ set: false, screen: false, qb: "", gap: 0, closing: 0, eta: 9, when: 9, wait: 0, wrap: 0, touch: 1.15, square: 0, front: 0, meets: 0, toward: 0, drive: 0, urge: 0, gather: 0, reach: 0, hit: 0, close: 0, lunge: 0 });

// How far down he is `when` seconds from contact. Most of the drop comes
// in the last third of a second; `wait` and `lead` bring it forward.
function dropAt(when, wait, lead) {
  const early = 0.14 * wait + lead;
  return 1 - smooth(0.2 + 0.6 * early, 0.44 + early, when);
}

// `rx, ry` run from him to the carrier. `body`: the measured movement
// model, where chases run below top speed. `screen`: on a called screen.
// `qb`: how the quarterback runs (qbRun). Fills `o`.
export function readApproach(o, rx, ry, vx, vy, cvx, cvy, top = 9.5, body = false, set = false, screen = false, qb = "") {
  const TOUCH = qb ? qbTouch(qb) : touchOf(body, set), more = TOUCH - 0.9;
  o.set = set; o.screen = screen; o.qb = qb;
  const gap = Math.hypot(rx, ry) || 1e-3, ux = rx / gap, uy = ry / gap;
  const v = Math.hypot(vx, vy), cv = Math.hypot(cvx, cvy);
  const wx = vx - cvx, wy = vy - cvy, w2 = wx * wx + wy * wy;
  const closing = wx * ux + wy * uy;
  const left = Math.max(0, gap - TOUCH), eta = left / Math.max(closing, 0.8);
  const front = -(ux * cvx + uy * cvy) / (cv || 1), going = smooth(0.8, 2.6, cv);
  // Square in his path, or across the front of it. A carrier standing or
  // turning is met square.
  const square = 1 + (smooth(-0.15, 0.4, front) - 1) * going;
  const tc = w2 > 1e-3 ? clamp((wx * rx + wy * ry) / w2, 0, 1.5) : 0;
  const miss = Math.hypot(rx - wx * tc, ry - wy * tc);
  const meets = Math.max(1 - smooth(2, 4.5, miss), 1 - smooth(1.6 + more, 2.6 + more, gap));
  const toward = v > 0.1 ? (vx * ux + vy * uy) / v : 0;
  o.gap = gap; o.closing = closing; o.eta = eta; o.touch = TOUCH; o.front = front * going; o.square = square; o.meets = meets; o.toward = toward;

  const comes = smooth(0.4, 2.2, closing) * meets;
  // Seconds until he meets the carrier. Both slow as they near each
  // other, and a man set in the way still steps up to meet him.
  const into = -(ux * cvx + uy * cvy);
  // On a settled run he closes a little faster as he nears.
  // On a screen he comes in fast and has to start a little sooner.
  // Meeting a quarterback he sheds speed on the way in.
  const when = (o.when = qb ? left / Math.max(closing * (qb === "keep" ? 0.95 : 0.85), Math.min(into + 1.2, 3.5), 2) : set ? left / Math.max(closing * 0.95, Math.min(into, 3), 1.5) : screen ? left / Math.max(closing * 1.05, Math.min(into + 1.2, 3), 1.5) : left / Math.max(closing * 0.9, Math.min(into + 1.2, 3), 1.5));
  // Waiting in the carrier's path he sets a little before a man closing
  // at speed does.
  const wait = (o.wait = (1 - smooth(1.2, 3.5, v)) * (set ? 0.4 : 1));
  const soon = Math.max(dropAt(when, wait, screen || qb === "keep" ? 0.04 : 0) * comes * (1 - smooth(7, 10, gap)), (1 - smooth(TOUCH + 0.15, TOUCH + 0.9, gap)) * (0.5 + 0.5 * smooth(-1, 1, closing)));
  o.gather = soon * square;
  const gains = smooth(0.2, 1.5, closing);
  // Reaching while still strides off only looks hopeful.
  const grab = Math.max(1 - smooth(TOUCH + 0.2 + 0.1 * gains, TOUCH + 0.55 + 0.2 * gains, gap), (1 - smooth(0.14, 0.34, eta)) * smooth(0.6, 2, closing) * meets * (1 - smooth(3.5, 5, gap)));
  o.reach = grab * (1 - square);
  // Driven into the hit over the last quarter second.
  const sure = Math.max(1 - smooth(1.3 + more, 2.8 + more, miss), 1 - smooth(1.5 + more, 2.4 + more, gap));
  // A fast chaser who is no longer gaining throws himself at the legs
  // from a stride further off.
  // He may still be picking up speed as the carrier goes by.
  let leap = 0, dives = 0;
  if (qb === "keep") leap = dives = 0;
  else if (qb) {
    // Run past, he throws himself from a stride off.
    const fast = smooth(2.5, 4.5, v) * (1 - smooth(0.1, 0.5, front)) * going;
    leap = fast * (1 - smooth(QB_DIVE, QB_DIVE + 0.35, gap)) * (1 - smooth(0.2, 1.4, closing));
    dives = leap;
  } else if (!DIVES || !body) leap = dives = (1 - smooth(DIVE - 0.05, DIVE + 0.4, gap)) * smooth(DIVE_AT, DIVE_AT + 1, v) * (1 - smooth(0.3, 1.4, closing)) * (1 - smooth(0.1, 0.5, front)) * going;
  else if (screen) {
    // Still gaining, he runs him down; losing ground, he throws himself.
    // He picks up speed as he comes round, so he gathers a little early.
    const fast = smooth(3.6, 4.6, v) * (1 - smooth(0.1, 0.5, front)) * going;
    leap = fast * (1 - smooth(DIVE, DIVE + 0.3, gap)) * (1 - smooth(-0.3, 0.25, closing));
    dives = leap;
  } else if (!set) {
    // He goes as soon as he is that near and barely gaining, so he
    // gathers for it over the ground just before.
    const fast = smooth(DIVE_AT - 0.4, DIVE_AT + 0.8, v) * (1 - smooth(0.1, 0.5, front)) * going, ahead = 0.1 * clamp(closing, 0, 3);
    leap = fast * (1 - smooth(DIVE, DIVE + 0.35 + ahead, gap)) * (1 - smooth(1.3, 2.8, closing));
    dives = leap * lerp(1, 0.3, smooth(0.8, 2.0, closing));
  }
  const due = lerp(eta, when, square) - (screen || qb === "keep" ? 0.03 * square : 0);
  // Trailing on his heels for strides, he keeps running until he is on him.
  const heels = screen || qb ? 0.3 * (1 - square) : 0;
  o.hit = Math.max((1 - smooth(0.12, 0.36, due)) * smooth(0.2, 1.0, closing) * sure, (1 - smooth(TOUCH + 0.12 - 0.3 * heels, TOUCH + 0.6 - heels, gap)) * smooth(-1.5, 0.2, closing), leap);
  // The hands go out for the wrap only at the end.
  o.wrap = Math.max((1 - smooth(0.08, 0.22, due)) * smooth(0.2, 1.0, closing) * sure, 1 - smooth(TOUCH + 0.05, TOUCH + 0.4, gap), leap);
  o.close = 1 - smooth(1.0 + more, 3.2 + more, gap);
  // From behind and only just gaining, he has to leave his feet for it.
  // Gaining on him, he only grabs and hangs on.
  o.lunge = Math.max(dives, 0.2 * (1 - square) * smooth(3.5, 6, cv) * (1 - smooth(1, 3, closing)) * smooth(-0.2, -0.7, front));

  o.drive = smooth(2, 4.5, v) * smooth(-0.5, 0.2, toward) * (1 - smooth(FAR - 8, FAR, gap)) * (1 - Math.max(o.gather, 0.8 * o.reach, o.hit));
  // How much it matters that he gets there. A man with a chance to make
  // the play, above all one chasing from behind, goes flat out; one
  // trailing well behind eases off.
  const pace = qb === "keep" ? smooth(0.45, 0.9, v / top) : body ? smooth(CHASE * 0.8, HARD * 1.1, v / top) : smooth(0.45, 0.9, v / top);
  const past = smooth(0.1, -0.6, front) * going;
  const hope = 1 - smooth(7 + 3 * (1 - past), 17 + 5 * (1 - past), gap);
  const chance = hope * (0.45 + 0.55 * smooth(-1.5, 3, closing + 1.5 * past));
  o.urge = clamp(0.05 + 0.3 * pace + 0.6 * chance + 0.15 * past * hope, 0, 1);
  return o;
}

// The latest record of `list` for `id` begun by `t` and over no more than
// `after` seconds ago. A record without an end lasts `open` seconds.
export function recordOf(list, id, t, after = 0, open = 1) {
  if (!list || !list.length) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i];
    if (!r || r.id !== id || !(r.t0 <= t)) continue;
    const end = Number.isFinite(r.t1) ? r.t1 : r.t0 + open;
    return t <= end + after ? r : null;
  }
  return null;
}

// How far into a recorded breakdown he is at `t`: 0..1.
export function breakdownShare(r, t) {
  if (!r) return 0;
  const len = Number.isFinite(r.t1) ? Math.max(0.1, r.t1 - r.t0) : 0.3;
  const u = t - r.t0;
  return smooth(-0.02, Math.min(0.12, len * 0.4), u) * (1 - smooth(len + 0.05, len + 0.3, u));
}

// How deep a recorded breakdown shows. Where the simulation begins one
// several yards out he only settles a little there, and drops over the
// last third of a second.
export function breakdownDepth(o) {
  const near = o.set ? 1 - smooth(o.touch + 0.2, o.touch + 0.8, o.gap) : 1 - smooth(o.touch + 0.3, o.touch + 1.1, o.gap);
  const drop = Math.max(dropAt(o.when, o.wait, o.screen || o.qb === "keep" ? 0.08 : 0.05), near);
  // Against a quarterback they begin about 0.6 s out.
  if (o.qb) return Math.max(drop, 0.7 * (o.qb === "keep" ? 1 - smooth(0.36, 0.58, o.when) : 1 - smooth(0.32, 0.52, o.when))) * (1 - smooth(8, 11, o.gap));
  // A screen's records begin at a set distance, early or late.
  if (o.screen) return Math.max(drop, 0.65 * (1 - smooth(0.38, 0.6, o.when))) * (1 - smooth(8, 11, o.gap));
  return Math.max(drop, TIMED && !o.set ? lerp(0.5, 0.9, 1 - smooth(0.35, 0.7, o.when)) * (1 - smooth(0.8, 1.2, o.when)) : 0.15 * (1 - smooth(0.5, 1.0, o.when))) * (1 - smooth(8, 11, o.gap));
}
// Share of the guessed breakdown kept for a man without a record.
export const guessShare = (o) => lerp(TIMED && !o.set && !o.screen && !o.qb ? 0.6 : 0.85, 1, o.close);

// The move the carrier made to beat the miss `r`, or null. An escape may
// begin most of a second before the miss is recorded. Records need not
// be in order of time.
// `named`: moves that name the man they beat are matched by him.
export function moveOf(list, r, who, named = false) {
  if (!list || !list.length) return null;
  let best = named ? moveFor(list, r, who) : null, score = 9;
  if (best) return best;
  for (let i = 0; i < list.length; i++) {
    const q = list[i];
    if (!q || q.id !== who || (named && q.on != null)) continue;
    const lead = r.t0 - q.t0, same = !r.kind || q.kind === r.kind;
    if (!(lead > -0.4 && lead < (same ? 1.25 : 0.4))) continue;
    const c = Math.abs(lead) + (same ? 0 : 1);
    if (c < score) { score = c; best = q; }
  }
  return best;
}

// The escape `who` is in the middle of at `t`, before any miss has
// answered it. Null without one.
export function escapeAt(moves, misses, who, t, named = false) {
  if (!moves || !moves.length) return null;
  let best = null;
  for (let i = 0; i < moves.length; i++) {
    const q = moves[i];
    if (q && q.id === who && q.t0 <= t && t - q.t0 < 0.9 && (!best || q.t0 >= best.t0)) best = q;
  }
  if (!best) return null;
  const foe = named ? namedBy(best) : null;
  if (misses) for (let i = 0; i < misses.length; i++) {
    const r = misses[i];
    if (r && r.t0 <= t && r.t0 >= best.t0 - 0.05 && (foe == null || r.id === foe)) return null;
  }
  return best;
}

// How soon a defender at (dx, dy) from the carrier would meet him as an
// escape to `side` begins: the sooner, the likelier it is meant for him.
// Infinity for one it can't be.
export function escapeFrom(dx, dy, vx, vy, cvx, cvy, side, kind) {
  const g = Math.hypot(dx, dy) || 1e-3;
  if (g > 4.8) return Infinity;
  const v = Math.hypot(cvx, cvy), h = v > 1 ? Math.atan2(cvy, cvx) : Math.PI / 2;
  const closing = -(dx * (vx - cvx) + dy * (vy - cvy)) / g, front = (dx * Math.cos(h) + dy * Math.sin(h)) / g;
  const rate = Math.max(closing, front > 0.4 ? Math.max(v, 3) * front + 1 : 0);
  if (rate <= 0.3) return Infinity;
  let when = Math.max(0, g - REACH) / Math.max(rate, 1.5);
  // A plain cut is made further out, and beats nobody.
  if (when > (ESCAPE || 0.55) + (kind === "cut" ? 0.08 : 0.4)) return Infinity;
  const rel = wrap(Math.atan2(dy, dx) - h);
  if (Math.abs(rel) > 0.2 && rel * side > 0) when += 0.3;
  return when;
}

// Where the carrier was headed `u` seconds after he began to escape from
// `from` ([x, y, vx, vy]), a step the wrong way on a juke or cut. Fills
// out with [x, y, vx, vy].
export function headedFor(from, q, u, out) {
  const v = Math.hypot(from[2], from[3]), h = v > 1 ? Math.atan2(from[3], from[2]) : Math.PI / 2, c = Math.cos(h), s = Math.sin(h);
  const f = Math.max(v, 3), bite = q.kind === "juke" || q.kind === "cut" ? 0.3 * (q.side < 0 ? -1 : 1) : 0;
  out[2] = c * f; out[3] = s * f;
  out[0] = from[0] + s * bite + out[2] * u; out[1] = from[1] - c * bite + out[3] * u;
  return out;
}

// Seconds the carrier's free hand could stay on a defender who has just
// missed and pulls up. (dx, dy) runs from the carrier to him, in yards;
// `k` is the size he is drawn at.
export function staysBy(dx, dy, vx, vy, cvx, cvy, k = 1) {
  const h = Math.atan2(cvy, cvx), v = Math.hypot(vx, vy);
  let n = 0;
  for (let u = 0; u < 1.2; u += 0.05) {
    const x = dx / k, y = dy / k, a = wrap(Math.atan2(y, x) - h);
    if (Math.hypot(x, y) < 1.35 && a > -0.2 && a < 1.95) n++;
    else if (n || u >= 0.3) break;
    const left = v > 0 ? Math.max(0, 1 - (7 * u) / v) : 0;
    dx += (vx * left - cvx) * 0.05; dy += (vy * left - cvy) * 0.05;
  }
  return n * 0.05;
}

// Whether `id` is in the tackle `T` by `t`.
export function inTackle(T, id, t) {
  if (!T) return false;
  if (T.by === id) return true;
  const H = T.helpers;
  if (H && H.length) for (let i = 0; i < H.length; i++) {
    const h = H[i];
    if (h === id) return true;
    if (h && h.id === id && (!Number.isFinite(h.t) || t >= h.t)) return true;
  }
  return false;
}

// The block record that holds him at `t`, or null.
export function blockOn(s, id, t) {
  const L = s.blocks;
  if (!L || !L.length) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.on === id && t >= r.t0 && (r.t1 == null || t <= r.t1)) return r;
  }
  return null;
}

// ---- Where two men were at an earlier moment.
const SLOTS = 7, HZ = 60; // x, y, facing, vx, vy, ... in a tape's frames
// Fills out with [x, y, vx, vy] of player `p` at `t`, from the recording
// behind a tape or his own trail. False when neither reaches back there.
export function pastOf(p, t, s, tape, out) {
  const rec = tape && tape.recording, R = rec && rec.state, f = rec && rec.frames;
  if (R && f && f.length && R.offense && R.defense && R.offense === s.offense) {
    const n = R.offense.length;
    if (f[0] && f[0].length === (n + R.defense.length) * SLOTS + 5) {
      let i = R.offense.findIndex((q) => q.id === p.id);
      if (i < 0) { i = R.defense.findIndex((q) => q.id === p.id); if (i >= 0) i += n; }
      if (i >= 0) {
        const a = f[Math.round(t * HZ) - 1], b = f[clamp(Math.round(s.t * HZ) - 1, 0, f.length - 1)], j = i * SLOTS;
        // Steps counted from somewhere else would put him elsewhere now.
        if (a && b && Math.hypot(b[j] - p.x, b[j + 1] - p.y) < 1) {
          out[0] = a[j]; out[1] = a[j + 1]; out[2] = a[j + 3]; out[3] = a[j + 4];
          return Number.isFinite(out[0] + out[1] + out[2] + out[3]);
        }
      }
    }
  }
  const L = p.trail, z = Array.isArray(L) && L[L.length - 1];
  if (!z || !(L[0].t <= t + 0.05) || !(z.t >= t - 0.05) || !(Math.hypot(z.x - p.x, z.y - p.y) < 1.5)) return false;
  // Each entry holds where he was a step before its time.
  let i = L.length - 1;
  while (i > 0 && L[i].t > t + 1.5 / HZ) i--;
  const q = L[i];
  out[0] = q.x; out[1] = q.y; out[2] = q.vx || 0; out[3] = q.vy || 0;
  return Number.isFinite(out[0] + out[1]);
}
