// Defenders closing on the ball carrier for the tackle, and those who
// miss it. See index.js for the hooks a layer may have.
import { clamp, lerp, smooth, wrap, damp, spring } from "../locomotion/math.js";
import { createFeet, resetFeet, shape, leanOf, yawOf, sizeOf } from "./pursuit/body.js";
import { FAR, MISS_FOR, ESCAPE, missFor, settledRun, screenRun, qbRun, keptAt, qbTouch, escapeAt, escapeFrom, headedFor, staysBy, touchOf, createRead, readApproach, recordOf, breakdownShare, breakdownDepth, guessShare, pastOf, moveOf, inTackle, blockOn } from "./pursuit/read.js";
import { createSteps, askSteps } from "./pursuit/steps.js";
import { PASS, passing, runEscape, runLead, namedBy, guessFoe, foreBy, setBy, aimBy, resetBy, BY_N, BY_STEP } from "./bump/pass.js";
import { downStyle, styleOf, createMiss, beginMiss, timeMiss, spanOf, grounded, poseMiss } from "./pursuit/miss.js";
import { createKin, trackKin, tackleAt, replayed, measured } from "../sim-read.js";
import { dice } from "./react/kin.js";
import { createEdit, holdOff, carryOff, createDelta, noteFrom, noteTo, layDelta, moveEnds } from "./pursuit/edit.js";
import { freeNotice, freeLeft } from "../../../js/gameday/free-animation.js";
import { freeChase } from "../free-animation.js";

const S = () => ({ x: 0, v: 0 });
const GRAB = 0.8; // seconds an arm stays out after a carrier it can't touch
const TUCK = 0.5; // seconds defenders take to read a quarterback tucking it
const OPEN = MISS_FOR; // seconds a recorded miss is taken to last until its end is known
const LEAN = 0.81; // radians of trunk lean as he arrives
const EDIT = 0.25; // share of contact's anticipation left over his own posture
const LATE = 0.55; // seconds past its end a recorded miss may still be playing

// Whether the quarterback has become a runner. A tape may call him one
// while he is still dropping back.
export function isRunner(s, y = s.qb ? s.qb.y : 0) {
  // One who kept it on a zone read runs from the mesh on.
  const kept = keptAt(s);
  if (kept === kept) return s.t >= kept - 1e-6;
  if (!s.qbRunner) return false;
  if (!s.tape) return true;
  if (Number.isFinite(s.crossedAt)) return s.t >= s.crossedAt;
  if (s.optionKeep) return !!s.scramble && s.t >= s.scramble.t0;
  return y > s.los;
}

// Seconds since the ball became a runner's, or -1 while nobody carries it.
// `y` is where the carrier is drawn.
export function carriedFor(s, holder, y) {
  if (!s || !holder || holder.side !== "O" || !s.ball) return -1;
  if (s.phase === "yac") {
    if (!s.carrier) return -1;
    const t0 = Number.isFinite(s.yacStart) ? s.yacStart : s.catchFrom && Number.isFinite(s.catchFrom.t) ? s.catchFrom.t : NaN;
    return Number.isFinite(t0) ? Math.max(0, s.t - t0) : 9;
  }
  if (s.phase !== "live" || s.ball.state !== "held" || !s.qb || holder.id !== s.qb.id) return -1;
  const tuck = s.tucked > 0 && s.t >= s.tucked + TUCK ? s.t - s.tucked - TUCK : -1;
  if (!isRunner(s, y)) return tuck;
  const kept = keptAt(s);
  const t0 = kept === kept ? kept : Number.isFinite(s.crossedAt) ? s.crossedAt : s.scramble && Number.isFinite(s.scramble.t0) ? s.scramble.t0 : NaN;
  const ran = Number.isFinite(t0) ? Math.max(0, s.t - t0) : 9;
  return Math.max(ran, tuck);
}

// What the way he closes on the carrier asks of him. `rx, ry` run from him
// to the carrier; velocities in yards a second. Fills o.{drive, gather,
// reach, close}.
export function readChase(o, rx, ry, vx, vy, cvx, cvy) {
  const gap = Math.hypot(rx, ry) || 1e-3, ux = rx / gap, uy = ry / gap;
  const v = Math.hypot(vx, vy), cv = Math.hypot(cvx, cvy);
  const closing = (vx - cvx) * ux + (vy - cvy) * uy;
  const left = Math.max(0, gap - 0.9), eta = left / Math.max(closing, 2);
  // +1 square in the carrier's path, -1 on his heels. A carrier standing
  // or turning is met square.
  const front = -(ux * cvx + uy * cvy) / (cv || 1);
  const going = smooth(1, 3, cv);
  const square = 1 + (smooth(0.15, 0.55, front) - 1) * going;
  // Whether their paths meet.
  const wx = vx - cvx, wy = vy - cvy, w2 = wx * wx + wy * wy;
  const tc = w2 > 1e-3 ? clamp((wx * rx + wy * ry) / w2, 0, 1.5) : 0;
  const miss = Math.hypot(rx - wx * tc, ry - wy * tc);
  const meets = 1 - smooth(2.5, 5, miss);

  const soon = Math.max((1 - smooth(0.4, 1.0, eta)) * smooth(0.5, 3, closing) * meets * (1 - smooth(11, 15, gap)), 1 - smooth(3, 6, gap));
  o.gather = soon * square;
  // Out of arm's length he reaches only while he is gaining; otherwise
  // both arms keep pumping.
  const gains = smooth(0.3, 1.8, closing);
  const grab = Math.max(1 - smooth(1.6 + 1.4 * gains, 2.8 + 2.4 * gains, gap), (1 - smooth(0.35, 0.85, eta)) * smooth(1, 3, closing) * meets * (1 - smooth(6, 9, gap)));
  o.reach = grab * (1 - square);
  o.close = 1 - smooth(1.0, 3.2, gap);
  const toward = v > 0.1 ? (vx * ux + vy * uy) / v : 0;
  o.drive = smooth(2.5, 5.5, v) * smooth(-0.3, 0.3, toward) * (1 - smooth(FAR - 8, FAR, gap)) * (1 - Math.max(o.gather, 0.7 * o.reach));
  return o;
}

const KEYS = ["drive", "gather", "reach", "hit", "close", "lunge", "look", "urge", "bank", "push", "watch", "square", "wrap", "tall"];
const L0 = new Float64Array(2), D0 = new Float64Array(4), K1 = new Float64Array(4), K0 = new Float64Array(4), H0 = new Float64Array(4), W0 = new Float64Array(4), REL = new Float64Array(4);
function create(m) {
  const P = { on: false, rush: 0, to: 0, gap: 9, held: 0, out: 0, spent: false, side: 0, pref: m.seed & 1 ? 1 : -1, vary: dice(m.seed, 11) - 0.5,
    feet: createFeet(), steps: createSteps(), kin: createKin(), miss: null, late: false, over: false, way: 0, mine: false, room: 1, spare: 0, closing: 0, round: false, down: false, rose: 0, seen: false, b: new Float64Array(4), ex: 0, ey: 0, ew: 0, keep: 1, own: 0, off: null, laid: null,
    o: { drive: 0, urge: 0, gather: 0, reach: 0, hit: 0, wrap: 0, tall: 0, room: 1, closing: 0, close: 0, lunge: 0, look: 0, still: 0, chop: 0, bank: 0, push: 0, side: 1, to: 0, gap: 9, rush: 0, lean: LEAN, low: 0.72, beat: 0, arms: 1, calm: 0,
      e: { x: 0, z: 0, sink: 0, twist: 0 } } };
  for (const k of KEYS) P[k] = S();
  return P;
}
function ease(s, goal, up, down, dt, snap, most = 0) {
  if (snap) { s.x = goal; s.v = 0; return goal; }
  const was = s.x;
  spring(s, goal, goal > s.x ? up : down, dt);
  // No faster than a limb can follow.
  if (most > 0 && Math.abs(s.x - was) > most * dt) { s.v = Math.sign(s.x - was) * most; s.x = was + s.v * dt; }
  return s.x;
}
const one = (s) => clamp(s.x, 0, 1);
const bankOf = (K, v, cap) => clamp(K.lat / (cap * 0.75), -1, 1) * smooth(2.5, 5, v);
const pushOf = (K, acc) => clamp(K.accel / (acc * 0.5), -1, 1);
// On a cut into a replay, runs his effort, bank and push up over the path
// he has just covered, so he lands leaning as he would have.
function warmUp(P, p, s, F, cap, acc) {
  if (!replayed(s, F.ctx) || !F.tape) return false;
  const K = P.kin, dt = 1 / 30;
  let n = 18;
  while (n > 0 && !pastOf(p, s.t - n * dt, s, F.tape, W0)) n -= 6;
  if (n <= 0) return false;
  trackKin(K, p, s, W0[2], W0[3], 0, true, F.ctx);
  ease(P.bank, 0, 0.1, 0.1, 0, true); ease(P.push, 0, 0.1, 0.1, 0, true);
  for (let i = n - 1; i >= 0; i--) {
    if (!pastOf(p, s.t - i * dt, s, F.tape, W0)) return false;
    trackKin(K, p, s, W0[2], W0[3], dt, false, F.ctx);
    ease(P.bank, bankOf(K, Math.hypot(W0[2], W0[3]), cap), 0.1, 0.1, dt, false);
    ease(P.push, pushOf(K, acc), 0.1, 0.1, dt, false);
  }
  return true;
}
function forget(P) {
  P.on = false; P.steps.rate = 1; P.steps.hold = false;
}
function clearEdit(P) { const e = P.o.e; e.x = e.z = e.sink = e.twist = P.ex = P.ey = P.ew = P.rush = 0; P.keep = 1; P.own = 0; if (P.off) P.off.on = false; }
// Locomotion keeps his legs whatever the game's figure does.
function toLegs(I) {
  I.why = ""; I.over = ""; I.legs = true; I.source = "locomotion"; I.rising = 0; I.floored = false;
  const H = I.hands; H.pin = H.world = H.meet = H.press = H.open = H.reach = 0;
}

export default function make() {
  const goal = createRead(), fooled = createRead();
  let since = -1, live = false, loose = false, runs = false, busy = 0, cx = 0, cy = 0, cvx = 0, cvy = 0, cid = null, step = 0;
  let T = null, misses = null, breaks = null, playing = false, body = false, onQb = false, fallen = false, set = false, screen = false, qb = "", solid = false;
  // The escape under way and the man it is meant to beat.
  const E = { q: null, of: null, who: null, from: new Float64Array(4), at: new Float64Array(4), on: false };

  // Whether contact of `kind` is the anticipation of a hit. A replay names
  // a whole stretch of it after what it turns into at the fall.
  const braces = (kind) => kind === "anticipate" || (playing && !fallen && (kind === "second" || kind === "clear"));
  // What contact has on him. On a cut into a replay that is read from the
  // recording, since contact itself runs after this.
  const C0 = { kind: null, mix: 0, over: false };
  let ahead = null, asked = false;
  function contactOf(m, F, cut) {
    if (!cut) {
      if (!(m.owned > 0) || !m.took) return null;
      C0.kind = m.took.kind; C0.mix = m.mix; C0.over = !!m.over;
      return C0;
    }
    if (!asked) {
      asked = true; ahead = null;
      const s = F.play, R = F.contact && playing && replayed(s, F.ctx) ? F.contact.recording : null;
      if (R && typeof R.at === "function" && !(R.end < s.t)) {
        try { ahead = R.at(s.t, true); } catch (err) { ahead = null; }
      }
    }
    const c = ahead && ahead.get ? ahead.get(m.id) : null;
    if (!c || !(c.w > 0)) return null;
    C0.kind = c.kind; C0.over = c.kind === "anticipate" || c.kind === "help" || c.kind === "chip" || c.kind === "space" || c.kind === "set";
    C0.mix = clamp(c.edit ? c.edit.w : c.w * (c.age < 0.3 ? smooth(0, 0.3, c.age) : 1), 0, 1);
    return C0;
  }

  // How free he is to be shaped.
  function freeOf(m, F, cut) {
    const I = m.intent, p = m.it.p, s = F.play;
    if (!I.legs || I.over === "upper" || m.it.v || I.ball.on || I.hands.meet > 0 || I.hands.pin > 0) return 0;
    // Coverage and free linemen hand him over as they fade.
    // So does a defender coming off a pass he failed to take.
    const C = m.catcher, beaten = !!C && (C.mode === "miss" || C.mode === "out") && !C.round;
    if (m.layer && m.layer !== "loco" && m.layer !== "cover" && m.layer !== "trench" && m.layer !== "rush" && m.layer !== "contest" && !(m.layer === "catch" && beaten)) return 0;
    // Before the quarterback crosses, rushers are still rushing.
    if (s.phase === "live" && !runs && p.rush && p.rush.phase !== "dropped") return 0;
    if (!s.tape && p.blockedUntil > s.t) return 0;
    // Coming off the old figure, wait until locomotion has him.
    if (!cut && m.legs < 0.6) return 0;
    let w = 1;
    const K = contactOf(m, F, cut);
    if (K && K.kind !== "space" && !braces(K.kind)) w = K.over ? 1 - smooth(0, 0.4, K.mix) : 1 - smooth(0.05, 0.5, K.mix);
    if (!cut && m.leaving > 0) w = 0;
    const R = m.reach;
    if (beaten) w *= Math.max(smooth(0.05, 0.3, C.t || 0) * (0.4 + 0.6 * goal.hit), C.mode === "out" ? 1 : 0, 1 - smooth(0.05, 0.5, Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1)));
    else {
      if (C && C.mode) w *= C.mode === "held" ? 0 : 1 - smooth(0.05, 0.5, Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1));
      if (R) w *= R.on || R.took >= 0 ? 0 : 1 - smooth(0.05, 0.5, R.w || 0);
    }
    if (m.react && m.react.mode && m.react.on) w *= 1 - smooth(0.05, 0.4, m.react.w || 0);
    // A recorded block holds him only while the blocker is on him; run
    // blocks are listed for the whole play.
    const B = s.blocks && w > 0 ? blockOn(s, p.id, s.t) : null;
    if (B) {
      const o = itemOf(F, B.by);
      if (o) w *= Math.max(smooth(1.2, 2.2, Math.hypot(o.x - I.x, o.y - I.y)), goal.hit);
    }
    return w;
  }

  function itemOf(F, id) {
    const L = F.items;
    for (let i = 0; i < L.length; i++) if (L[i].p.id === id) return L[i];
    return null;
  }

  // ---- the escape before a miss
  function findEscape(F, s) {
    E.on = false;
    if (solid && set && !onQb && !T && s.phase === "yac") return findRunEscape(F, s);
    if (!(ESCAPE > 0) || !body || set || onQb || T || s.phase !== "yac") return;
    const q = escapeAt(s.moves, misses, cid, s.t, solid);
    if (!q) return;
    if (q !== E.q && !(E.q && E.q.t0 === q.t0 && E.q.id === q.id && E.q.kind === q.kind && E.of === s.offense)) {
      const C = itemOf(F, cid);
      if (!C) return;
      E.q = q; E.who = null; E.of = s.offense;
      const f = E.from;
      if (!pastOf(C.p, q.t0, s, F.tape, f)) {
        if (s.t - q.t0 > 0.1) return;
        f[0] = C.p.x; f[1] = C.p.y; f[2] = C.p.vx || 0; f[3] = C.p.vy || 0;
      }
      let best = Infinity;
      const L = F.items;
      if (solid) { E.who = foeOf(s, C, q); if (E.who != null) best = -1; }
      for (let i = 0; i < L.length && best > -1; i++) {
        const d = L[i].p;
        if (d.side !== "D" || recordOf(misses, d.id, q.t0)) continue;
        if (!pastOf(d, q.t0, s, F.tape, D0)) { if (s.t - q.t0 > 0.1) continue; D0[0] = d.x; D0[1] = d.y; D0[2] = d.vx || 0; D0[3] = d.vy || 0; }
        const when = escapeFrom(D0[0] - f[0], D0[1] - f[1], D0[2], D0[3], f[2], f[3], q.side, q.kind);
        if (when < best) { best = when; E.who = d.id; }
      }
    }
    if (E.who == null) return;
    headedFor(E.from, q, s.t - q.t0, E.at);
    E.on = true;
  }

  // The man an escape is meant for, where that is known.
  function foeOf(s, C, q) {
    const named = namedBy(q);
    if (named != null) return named;
    if (misses) for (let i = 0; i < misses.length; i++) {
      const r = misses[i];
      if (r && r.t0 >= q.t0 - 0.05 && r.t0 < q.t0 + 1.25 && (!r.kind || r.kind === q.kind)) return r.id;
    }
    const c = C.p.carry;
    return c && typeof c === "object" && c.dodge != null && !s.tape ? c.dodge : null;
  }
  // On a run the move comes a moment before the miss.
  function findRunEscape(F, s) {
    const L = s.moves;
    if (!L) return;
    let q = null;
    for (let i = L.length - 1; i >= 0; i--) { const o = L[i]; if (o && o.id === cid && o.t0 <= s.t && s.t - o.t0 < 0.7 && runEscape(s, o)) { q = o; break; } }
    if (!q || (misses && misses.some((r) => r && r.t0 <= s.t && r.t0 >= q.t0 - 0.05 && (q.on == null || r.id === namedBy(q))))) return;
    if (!(E.q && E.q.t0 === q.t0 && E.q.kind === q.kind && E.of === s.offense)) {
      const C = itemOf(F, cid);
      if (!C) return;
      E.q = q; E.of = s.offense; E.who = foeOf(s, C, q);
      const f = E.from;
      if (!pastOf(C.p, q.t0, s, F.tape, f)) { f[0] = C.x; f[1] = C.y; f[2] = cvx; f[3] = cvy; }
      if (E.who == null && s.t - q.t0 < 0.15) {
        const o = guessFoe(F, C.p.side, f[0], f[1], f[2], f[3], q.side < 0 ? -1 : 1, runLead(q), (it) => !!blockOn(s, it.p.id, s.t));
        E.who = o ? o.p.id : null;
      }
    }
    if (E.who == null) return;
    headedFor(E.from, q, s.t - q.t0, E.at);
    E.on = true;
  }

  // ---- missed tackles
  // Whether a recorded stiff arm is one the carrier plays as such.
  function stiffBy(F, who, q, fresh) {
    const c = who != null && F.man ? F.man(who) || (F.last && F.last(who)) : null, R = c && c.runner, G = R && R.run;
    if (!G || typeof G.pickAs !== "string") return "";
    if (q && G.pick && G.pick.t0 === q.t0 && G.pickAs) return G.pickAs;
    // Early on he has not taken it up, so no arm is coming.
    return fresh ? "none" : "";
  }
  function settle(M, as) {
    const kind = as === "stiff" ? "stiff" : as === "juke" ? "juke" : "spin";
    if (M.by.on) {
      M.as = kind;
      const to = downStyle(kind, M.len, M.seed);
      if (to !== M.style) { M.style = to; timeMiss(M, M.len); }
      return;
    }
    const style = styleOf(kind, M.len, M.seed, M.far);
    M.as = kind;
    if (style === M.style) return;
    const t = M.t, out = M.out, quit = M.quit;
    beginMiss(M, style, M.len, M.dir, M.side, M.seed);
    M.t = t; M.out = out; M.quit = quit;
    M.fling = style === "shove" ? 0 : M.reach;
  }
  function startMiss(P, m, F, r, len, ago, cut) {
    const I = m.intent, s = F.play, p = m.it.p;
    const M = P.miss || (P.miss = createMiss(m.sk));
    const t0 = r ? r.t0 : s.t - ago, seed = (m.seed ^ Math.round(t0 * 20)) | 0;
    const who = r && r.carrier != null ? (r.carrier.id ?? r.carrier) : cid;
    const C = who != null ? itemOf(F, who) : null;
    let dir = NaN, side = 0, far = false, fling = 0, as = r ? r.kind : "";
    const B = M.by, again = !!r && M.t0 === t0 && M.of === s.misses && M.had;
    let by = again && B.on, style = by ? B.style : "";
    // A quarterback's misses are recorded as the two meet, and his other
    // moves are the player's own cuts.
    const steered = !!r && body && !!s.qb && who === s.qb.id && !!s.free && !s.optionKeep;
    const q = r ? moveOf(s.moves, r, who, solid) : null, early = !!r && ESCAPE > 0 && body && !steered;
    const known = r && Number.isFinite(r.dir) ? r.dir : NaN;
    const head = m.anim.started && !cut ? m.anim.heading : Number.isFinite(p.facing) ? p.facing : I.face;
    if (r && M.t0 === t0 && M.of === s.misses && M.had) { dir = M.dir; side = M.side; far = M.far; fling = M.reach; as = M.as; }
    else {
      let to = NaN, back = 0, gap = 0, vx = I.vx, vy = I.vy, real = NaN;
      if (C) {
        // Where the two were when he missed.
        const cvx0 = C.v ? C.v[0] : C.p.vx || 0, cvy0 = C.v ? C.v[1] : C.p.vy || 0;
        let dx, dy, seen = false;
        if (r && pastOf(p, t0, s, F.tape, D0) && pastOf(C.p, t0, s, F.tape, K1)) {
          dx = K1[0] - D0[0]; dy = K1[1] - D0[1]; vx = D0[2]; vy = D0[3]; back = ago; seen = true;
        } else {
          back = Math.min(ago, 1.5);
          dx = C.x - cvx0 * back - (I.x - I.vx * back); dy = C.y - cvy0 * back - (I.y - I.vy * back);
          K1[2] = cvx0; K1[3] = cvy0;
        }
        gap = Math.hypot(dx, dy);
        // Through the spot the carrier was running onto.
        let ax = dx + K1[2] * 0.06, ay = dy + K1[3] * 0.06;
        if (early && gap > 0.1) {
          real = Math.atan2(ay, ax);
          // How near the two come in the moment after.
          const wx = vx - K1[2], wy = vy - K1[3], w2 = wx * wx + wy * wy;
          const u = w2 > 1e-3 ? clamp((wx * dx + wy * dy) / w2, 0, 0.2) : 0;
          gap = Math.max(gap - 0.3, Math.hypot(dx - wx * u, dy - wy * u));
          // Fooled by a juke, he goes part way to where the carrier was
          // headed.
          if (seen && q && t0 - q.t0 > 0.08 && (q.kind === "juke" || q.kind === "cut") && pastOf(C.p, q.t0, s, F.tape, K0)) {
            headedFor(K0, q, Math.min(t0 - q.t0, 0.6) + 0.06, H0);
            const hx = H0[0] - D0[0], hy = H0[1] - D0[1], off = Math.hypot(hx - ax, hy - ay);
            if (off > 1e-3 && hx * hx + hy * hy > 0.1) { const k = Math.min(0.35, 0.5 / off); ax += (hx - ax) * k; ay += (hy - ay) * k; }
          }
          if (r.kind === "stiff" && staysBy(-dx, -dy, vx, vy, K1[2], K1[3], m.frame.k || 1) < 0.35) as = "spin";
        }
        if (steered && r.kind === "stiff" && staysBy(-dx, -dy, vx, vy, K1[2], K1[3], m.frame.k || 1) < 0.35) as = "spin";
        if (dx * dx + dy * dy > 0.01) to = ax * ax + ay * ay > 0.04 ? Math.atan2(ay, ax) : Math.atan2(dy, dx);
      }
      const v = Math.hypot(vx, vy), touch = steered ? qbTouch("free") : touchOf(body && !onQb);
      // Diving at a quarterback running past, he misses from further off.
      far = !!r && gap > touch + (steered ? 0.55 : early ? 0.4 : 0.27);
      if (known === known) dir = known;
      else if (v > 1.5) {
        dir = Math.atan2(vy, vx);
        // He commits toward the carrier; out of reach he runs on.
        if (to === to) dir += far ? clamp(wrap(to - dir), -0.6, 0.6) * 0.5 : clamp(wrap(to - dir), -1.1, 1.1) * (r ? lerp(0.9, 0.7, smooth(3, 6.5, v)) : 0.4);
      } else dir = to === to ? (back > 0.1 || r ? to : head + clamp(wrap(to - head), -1.2, 1.2)) : head;
      if (r && (r.side === 1 || r.side === -1)) side = r.side;
      if (real === real) to = real;
      if (!side && to === to) { const rel = wrap(to - dir); if (Math.abs(rel) > 0.08) side = rel > 0 ? 1 : -1; }
      if (!side && r) {
        // The carrier breaks away from him.
        if (q && (q.side === 1 || q.side === -1)) side = q.side;
      }
      if (!side) side = P.side || P.pref;
      // How much further than his own path he throws himself.
      if (r && !far && gap > 0) fling = clamp((gap / (m.frame.k || 1) - 0.75 - 0.04 * v) * 0.6, 0, early || steered ? 0.36 : 0.3);
      // Marked down among solid bodies, he goes down beside the carrier.
      if (solid && C && (r || len >= 0.5)) {
        const k = m.frame.k || 1, z = sizeOf(m.sk);
        let taped = !!F.tape && !!r;
        for (let i = 0; taped && i < BY_N; i++) {
          const at = t0 + i * BY_STEP;
          if (pastOf(p, at, s, F.tape, W0) && pastOf(C.p, at, s, F.tape, H0)) setBy(B, i, H0[0] - W0[0], H0[1] - W0[1], k);
          else if (i > 2) setBy(B, i, B.at[i * 2 - 2] * 2 - B.at[i * 2 - 4], B.at[i * 2 - 1] * 2 - B.at[i * 2 - 3], 1);
          else taped = false;
        }
        if (!taped) {
          if (back > 0.1) foreBy(B, C.x - I.x, C.y - I.y, I.vx, I.vy, C.v ? C.v[0] : C.p.vx || 0, C.v ? C.v[1] : C.p.vy || 0, k);
          else foreBy(B, C.x - I.x, C.y - I.y, vx, vy, K1[2], K1[3], k);
        }
        const aim = to === to ? (v > 1.5 ? Math.atan2(vy, vx) + clamp(wrap(to - Math.atan2(vy, vx)), -1.1, 1.1) * 0.6 : to) : dir;
        const most = clamp((gap / k - 0.9) * 0.5, 0, PASS.fling);
        // He falls no further round than a body turns on the way down.
        const face = !cut && ago < 0.1 && m.fk ? m.frame.face + yawOf(m.fk.gp, 12, 22) : v > 2.5 ? Math.atan2(vy, vx) : head;
        aimBy(B, known === known ? known : aim, face, z.torso, z.leg, side, most);
        style = B.style = downStyle(as, len, seed);
        dir = B.dir; side = B.side; fling = B.fling; far = false; by = true;
      }
    }
    beginMiss(M, by ? style : r ? styleOf(as, len, seed, far) : "stumble", len, wrap(dir), side, seed);
    if (by) { B.on = true; resetBy(B); timeMiss(M, len); }
    M.far = far; M.fling = M.style === "shove" ? 0 : fling; M.reach = fling; M.as = as;
    // What the carrier makes of a stiff arm is known once he is posed.
    M.ask = (early || steered) && r.kind === "stiff" && !far; M.move = q;
    M.t = ago; M.t0 = t0; M.of = s.misses; M.had = true; M.rec = !!r; M.who = who; M.open = !!r && !Number.isFinite(r.t1); M.old = !r;
    M.snap = cut;
    return M;
  }

  // Advances his miss. True while it has him.
  function stepMiss(P, m, F, h, cut) {
    const I = m.intent, s = F.play, p = m.it.p, t = s.t;
    let M = P.miss;
    if (cut && M) { M.on = false; M.done = NaN; }
    if (M && M.done > t) M.done = NaN;
    const fell = p.down > 0;
    if (!M || !M.on) {
      if (!playing) { P.down = fell; return false; }
      if (T && inTackle(T, m.id, t)) { P.down = fell; return false; }
      const r = misses ? recordOf(misses, m.id, t, LATE, OPEN) : null;
      if (r) {
        P.down = fell;
        if (M && M.done === r.t0 && !cut) return false;
        const len = clamp(Number.isFinite(r.t1) ? r.t1 - r.t0 : fell && p.down < 5 && !replayed(s, F.ctx) ? t - r.t0 + p.down : missFor(r.kind), 0.3, 6);
        M = startMiss(P, m, F, r, len, t - r.t0, cut);
        if (M.t >= spanOf(M)) { M.on = false; M.done = r.t0; return false; }
      } else {
        // Where no record is kept he is only said to be down. Down beside
        // the carrier, for about as long as a miss lasts, he missed.
        const kept = misses && !onQb;
        const fresh = fell && !P.down && p.down < 3 && live && (solid ? onQb || !kept : !loose && !kept);
        P.down = fell;
        if (!fresh || (I.why && I.why !== "down")) return false;
        const ago = cut ? Math.max(0, 0.55 - p.down) : 0;
        if (Math.hypot(cx - I.x, cy - I.y) > 3.2 + 9 * ago) return false;
        M = startMiss(P, m, F, null, ago + p.down, ago, cut);
      }
    } else {
      P.down = fell;
      M.snap = false;
      if (M.rec && playing) {
        M.t = Math.max(M.t, t - M.t0);
        if (M.open) {
          const r = recordOf(misses, m.id, t, 1, OPEN + 4);
          if (r && r.t0 === M.t0 && Number.isFinite(r.t1)) { M.open = false; timeMiss(M, clamp(r.t1 - r.t0, Math.min(M.t + 0.3, 6), 6)); }
          else if (M.t > M.len - Math.max(0.3, M.rise) && fell && M.len < 5) timeMiss(M, M.len + 0.4);
        }
      } else M.t += h;
      if (M.old && fell && playing && p.down < 3 && M.t + p.down > M.len) timeMiss(M, M.t + p.down);
    }
    // Something else takes him: a tackle, the game's own fall. The block
    // he was knocked out of only eases away over the miss, and may still
    // be on him for its first moments.
    const role = m.it.pose && m.it.pose.role;
    const other = (T && inTackle(T, m.id, t)) || (m.takedown && m.takedown.w > 0.3) || (I.kind === "down" && role && role !== "floored") || (!cut && m.owned > 0.05 && !m.over && m.took && m.took.kind !== "space" && m.took.kind !== "release" && !(m.took.kind === "block" && M.rec && M.t < 0.25) && !braces(m.took.kind));
    if (other) M.quit = true;
    if (M.quit) M.out = Math.min(1, M.out + h / 0.2);
    if (M.t >= spanOf(M) || M.out >= 1) {
      M.on = false; M.done = M.t0; P.rose = 1; P.steps.rate = 1; P.steps.hold = false;
      if (!M.quit) { I.floored = false; if (I.why === "rising") toLegs(I); }
      return false;
    }
    if (!M.quit || I.why === "down" || I.why === "rising" || I.why === "fall" || I.why === "rise") {
      if (!(M.quit && I.kind === "down" && role !== "floored")) {
        toLegs(I);
        // Held down, contact's anticipation keeps off him.
        I.down = grounded(M) || M.t < M.end * 0.7;
        I.bow = 0; I.look = 0; I.chest = 0;
      }
    }
    m.layer = "pursuit";
    return true;
  }

  // How far past contact the struggle is.
  const calmOf = (F) => (T ? smooth(0, 0.22, F.play.t - T.t0) : 0);

  function dress(P, m, F, dt, pose, fk) {
    const o = P.o, h = dt > step ? dt : step;
    o.drive = one(P.drive); o.gather = one(P.gather); o.reach = one(P.reach); o.hit = one(P.hit);
    o.look = one(P.look);
    if (o.drive + o.gather + o.reach + o.hit + o.look + P.tall.x < 0.01 && !P.feet.any) return;
    o.close = one(P.close); o.wrap = one(P.wrap); o.tall = one(P.tall); o.room = P.room; o.lunge = one(P.lunge); o.side = P.side || P.pref; o.rush = P.rush * P.keep;
    o.urge = one(P.urge); o.bank = clamp(P.bank.x, -1, 1); o.push = clamp(P.push.x, -1, 1);
    const k = m.frame.k || 1, v = m.intent.speed / k;
    o.still = 1 - smooth(0.8, 2.2, v);
    o.calm = calmOf(F);
    o.chop = o.gather * (1 - 0.7 * o.hit) * (1 - o.calm);
    o.to = wrap(P.to - m.frame.face); o.gap = P.gap / k; o.closing = P.closing / k;
    if (P.spare > 0) o.gap = Math.max(0.1, o.gap - PASS.near * P.spare);
    o.lean = LEAN + 0.2 * P.vary + 0.26 * o.lunge - 0.3 * o.calm * (1 - 0.4 * o.lunge);
    o.low = 0.77 - 0.08 * o.lunge;
    const G = m.anim.gait;
    o.arms = G && G.on ? 1 - 0.3 * clamp(G.w || 0, 0, 1) : 1;
    o.beat = F.play.t * 9 + m.seed;
    // What the contact edit added, in this frame.
    const c = Math.cos(m.frame.face), s = Math.sin(m.frame.face);
    o.e.x = -P.ex * s + P.ey * c; o.e.z = P.ex * c + P.ey * s;
    shape(m, o, P.feet, h, m.cut, pose, fk);
  }

  return {
    frame(F, dt, cut) {
      asked = false; ahead = null;
      step = dt || (F.tape ? clamp(F.shift || 0, 0, 0.25) : 0);
      live = loose = false;
      const s = F.play, H = F.holder;
      playing = s.phase === "yac" || s.phase === "live";
      T = tackleAt(s); body = measured(s); solid = passing(s);
      // Whoever draws the fall may begin it as early as 0.8 s before the end.
      fallen = !!T && s.t >= Math.max(T.t0, Math.min(Number.isFinite(T.fallT) ? T.fallT : T.t1, T.t1 - 0.8) - 0.25);
      misses = Array.isArray(s.misses) ? s.misses : null;
      breaks = Array.isArray(s.breakdowns) ? s.breakdowns : null;
      if (H && H.side === "O" && (s.phase === "yac" || (s.phase === "live" && (s.qbRunner || s.tucked > 0 || s.optionKeep)))) {
        const items = F.items;
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.p.id !== H.id) continue;
          since = carriedFor(s, H, it.y);
          if (since < 0) break;
          cx = it.x; cy = it.y; cvx = it.v ? it.v[0] : it.p.vx || 0; cvy = it.v ? it.v[1] : it.p.vy || 0; cid = H.id;
          runs = s.phase === "live" && isRunner(s, cy);
          live = true;
          break;
        }
      }
      // A freely scrambled quarterback with the ball still up draws the
      // defenders already closing on him.
      if (!live && s.free && H && s.qb && H.id === s.qb.id && freeNotice(s) > 0) {
        const items = F.items;
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.p.id !== H.id) continue;
          since = s.t - freeLeft(s.free);
          cx = it.x; cy = it.y; cvx = it.p.vx || 0; cvy = it.p.vy || 0; cid = H.id;
          runs = false; live = loose = true;
          break;
        }
      }
      // Men chasing the quarterback keep the earlier legs, unless he
      // scrambles freely or kept it on a zone read.
      if (live) { onQb = !!s.qb && cid === s.qb.id; qb = body && onQb ? qbRun(s) : ""; }
      set = body && !onQb && settledRun(s);
      screen = body && !onQb && !set && screenRun(s, cid);
      if (live && !loose) findEscape(F, s); else E.on = false;
      if (!live && !playing) E.q = null;
      if (live || (playing && misses && misses.length)) busy = 6; else if (cut) busy = 0; else if (busy > 0) busy -= step;
      if (s.phase === "presnap") busy = 0;
    },

    intent(m, F, dt, cut) {
      if (busy <= 0) {
        const Q = m.pursuit;
        if (!Q) return;
        if (Q.on || Q.down || (Q.miss && Q.miss.on)) { forget(Q); Q.down = false; if (Q.miss) Q.miss.on = false; }
        // Back before the catch, a miss already played is still to come.
        if (Q.miss && (cut || Q.miss.done > F.play.t)) { Q.miss.done = NaN; Q.rose = 0; }
        return;
      }
      const p = m.it.p;
      if (p.side !== "D") return;
      let P = m.pursuit;
      const I = m.intent, s = F.play;
      if (cut && P) { forget(P); P.down = false; P.rose = 0; if (P.miss) P.miss.done = NaN; }
      if (!m.anim || I.eyes) { if (P) { forget(P); if (P.miss) P.miss.on = false; } return; }
      const h = dt > step ? dt : step;

      let missed = false;
      if ((P && P.miss && P.miss.on) || (playing && (p.down > 0 || (misses && misses.length)))) {
        if (!P && (p.down > 0 || recordOf(misses, m.id, s.t, LATE, OPEN))) P = m.pursuit = create(m);
        if (P) missed = stepMiss(P, m, F, h, cut);
      } else if (P) { P.down = p.down > 0; if (P.miss && P.miss.done > s.t) P.miss.done = NaN; }
      // The game's figure may still be getting up after he has.
      if (P && !missed && P.rose > 0) {
        P.rose -= h;
        if (!(p.down > 0) && !(T && inTackle(T, m.id, s.t))) {
          I.floored = false;
          if (I.why === "rising" || I.why === "rise" || (I.why === "fall" && playing)) toLegs(I);
        }
      }

      // Slowing for a recorded breakdown he stays on his own legs.
      if (I.why === "rush" && live && breaks && (!onQb || (qb && !loose)) && !T && !missed && recordOf(breaks, m.id, s.t, 0.3, 0.35)) toLegs(I);

      const rx = cx - I.x, ry = cy - I.y, r2 = rx * rx + ry * ry;
      if (!P || !P.on) {
        if (!live || missed || r2 > FAR * FAR || (loose && r2 > 14 * 14)) return;
        if (!P) P = m.pursuit = create(m);
      }
      const snap = !P.on && cut;
      if (!P.on) {
        P.on = true; P.room = 1; P.spare = 0; P.closing = 0; P.round = false; P.way = 0; P.over = false; P.held = 0; P.out = 0; P.spent = false; P.side = 0; P.to = Math.atan2(ry, rx); P.gap = Math.sqrt(r2);
        resetFeet(P.feet); clearEdit(P); P.kin.seen = false;
        for (let i = 0; i < KEYS.length; i++) { const k = P[KEYS[i]]; k.x = 0; k.v = 0; }
        P.urge.x = 0.5;
      }
      const took = contactOf(m, F, cut);
      const edit = took && braces(took.kind) ? took.mix : 0;
      const was = Math.max(P.drive.x, P.gather.x, P.reach.x, P.hit.x);
      // Taken off his feet or into a tackle: the pose he had is what that
      // starts from, so it holds while he goes.
      const mine = (P.mine = !!T && inTackle(T, m.id, s.t));
      const taken = !missed && ((!I.legs && I.over !== "upper") || (took && !cut && !took.over && (took.kind === "tackle" || took.kind === "sack")));
      if (taken && was > 0.05 && P.held < 0.4) {
        P.held += h;
        P.steps.hold = false;
        return;
      }
      if (!taken) P.held = 0;
      // Follows the edit in; lets go of it slowly, and not at all while he
      // fades out.
      if (snap) P.rush = edit;
      else if (edit > P.rush) P.rush += (edit - P.rush) * damp(0.02, h);
      else if (live && !taken) P.rush += (edit - P.rush) * damp(0.12, h);

      let w = 0;
      goal.drive = goal.gather = goal.reach = goal.hit = goal.wrap = 0;
      if (live && !missed && !taken) {
        const A = p.attrs, top = A && A.speed > 3 ? A.speed : 9.5;
        let bite = 0;
        if (E.on && E.who === m.id && r2 < 36) {
          // Fooled, he commits to where the carrier was headed.
          const u = s.t - E.q.t0, A0 = E.at;
          let ox = A0[0] - cx, oy = A0[1] - cy;
          const off = Math.hypot(ox, oy), k = 0.5 * smooth(0, 0.15, u) * (off > 1.6 ? 1.6 / off : 1);
          ox *= k; oy *= k;
          readApproach(fooled, rx + ox, ry + oy, I.vx, I.vy, lerp(cvx, A0[2], k), lerp(cvy, A0[3], k), top, true);
          readApproach(goal, rx, ry, I.vx, I.vy, cvx, cvy, top, true);
          const near = Math.sqrt(r2);
          bite = smooth(0.02, 0.2, u) * (1 - smooth(0.7, 0.9, u)) * Math.max(1 - smooth(1.6, 2.7, near), (1 - smooth(0.2, 0.45, Math.min(goal.when, fooled.when))) * (1 - smooth(2.4, 3.6, near)), fooled.hit);
          goal.square = Math.max(goal.square, fooled.square * bite);
          goal.hit = Math.max(goal.hit, bite); goal.wrap = Math.max(goal.wrap, 0.8 * bite);
          goal.gather = Math.max(goal.gather, bite * goal.square); goal.reach = Math.max(goal.reach, bite * (1 - goal.square));
          goal.drive *= 1 - bite;
        } else readApproach(goal, rx, ry, I.vx, I.vy, cvx, cvy, top, body && (!onQb || !!qb), set, screen, qb);
        const gap = goal.gap;
        if (mine) {
          // In the struggle and left on his feet by whatever plays it, he
          // keeps his hands on the carrier. Helpers lean in less.
          // He arrives at full lean and settles into the wrap.
          const lead = T.by === m.id, kind = lead ? T.kind : "", on = 1 - smooth(2.2, 3.2, gap);
          const drag = kind === "dive" || kind === "drag", settle = smooth(0, 0.25, s.t - T.t0);
          goal.hit = on * (lead ? lerp(1, 0.45, settle) : 0.2); goal.drive = 0; goal.close = 1;
          goal.lunge = kind === "dive" ? 1 : kind === "drag" ? 0.2 : kind ? 0 : P.lunge.x * 0.5;
          goal.gather = drag ? 0 : lerp(snap ? 0.5 : Math.max(0.5, one(P.gather)), lead ? 0.5 : 0.3, settle) * on;
          goal.reach = drag ? on : 0; goal.wrap = on;
          P.spent = false;
        }
        // A hit right after the catch leaves no time to ease in.
        const free = freeOf(m, F, cut);
        w = free * (mine ? 1 : smooth(0, lerp(0.2, 0.04, Math.max(goal.hit, goal.gather)), since));
        // Whoever plays the struggle may ask for him.
        const K0 = m.takedown;
        if (K0 && K0.w > 0) w *= 1 - clamp(K0.w, 0, 1);
        let meets = 0;
        if (breaks && !mine && (!onQb || qb)) {
          const r = recordOf(breaks, m.id, s.t, 0.3, 0.35), share = r ? breakdownShare(r, s.t) : 0, b = share * breakdownDepth(goal);
          if (qb) meets = share;
          // Recorded breakdowns lead; the guess covers the plays and the
          // late arrivals that have none.
          // Once the carrier is by him he turns and goes after him.
          const bb = b * (1 - smooth(0.1, 0.6, -goal.front));
          goal.gather = Math.max(bb, goal.gather * (r ? 1 : guessShare(goal)));
          if (bb > 0) { goal.reach *= 1 - bb; goal.drive *= 1 - bb; }
        }
        if (T && !mine) {
          // Someone else has him. The rest pull up.
          const k = 1 - smooth(0, 0.4, s.t - T.t0);
          goal.drive *= k; goal.gather *= k; goal.reach *= k; goal.hit *= k * k; goal.wrap *= k * k;
        }
        // Crowded in on the carrier, or with another body in the way,
        // there is less room to lean.
        let tight = 1;
        if (gap < 6) {
          const k = m.frame.k || 1, ux = rx / gap, uy = ry / gap;
          tight = T ? smooth(0.5, 0.9, gap / k) : smooth(0.3, 0.65, gap / k);
          const L = F.items;
          for (let i = 0; i < L.length; i++) {
            const it = L[i], dx = (it.x - I.x) / k, dy = (it.y - I.y) / k;
            if (dx > 1.6 || dx < -1.6 || dy > 1.6 || dy < -1.6 || it.p.id === cid || it.p.id === m.id) continue;
            const ahead = dx * ux + dy * uy, aside = Math.abs(dy * ux - dx * uy);
            if (ahead < 0) continue;
            tight = Math.min(tight, Math.max(smooth(0.7, 1.5, ahead), smooth(0.3, 0.7, aside)));
          }
        }
        const room = (P.room = snap ? tight : P.room + (tight - P.room) * damp(T ? 0.06 : 0.1, h));
        goal.hit *= lerp(0.4, 0.2, calmOf(F)) + lerp(0.6, 0.8, calmOf(F)) * room;
        if (T) goal.gather *= lerp(1, 0.4 + 0.6 * room, calmOf(F));
        if (loose) {
          // One recorded as gathering to meet him at the line goes all in.
          w *= lerp(0.7 * freeChase(s, gap, goal.closing), 1, meets);
          goal.reach *= lerp(0.5, 1, meets); goal.hit *= lerp(0.4, 1, meets);
        }
        // Near the first-person eye, arms stay in.
        if (F.eye) {
          const e = Math.hypot(F.eye[0] - I.x, F.eye[1] - I.y) / (F.scale || 1);
          const k = 0.4 + 0.6 * smooth(1, 2.5, e);
          goal.gather *= k; goal.reach *= k; goal.hit *= k;
        }
        const to = Math.atan2(ry, rx);
        P.to = snap || was < 0.02 ? to : wrap(P.to + clamp(wrap(to - P.to) * damp(0.04, h), -9 * h, 9 * h));
        P.gap = gap; P.closing = clamp(goal.closing, 0, 12);
        // About to miss him, he keeps his helmet out of the carrier.
        if (solid) { const sp = E.on && E.who === m.id ? (E.q.kind === "stiff" ? 0.7 : 1) : 0; P.spare = snap ? sp : P.spare + (sp - P.spare) * damp(0.08, h); }
        // The arm nearer the carrier leads, and keeps the lead.
        const head = m.anim.started && !snap ? m.anim.heading : I.face;
        const rel = wrap(P.to - head), arel = Math.abs(rel);
        if (!P.side || Math.max(P.reach.x, P.hit.x) < 0.05) P.side = arel < 0.12 ? P.side || P.pref : Math.sign(rel);
        else if (rel * P.side < -0.5 && !mine) goal.reach = 0;
        // Slowing in the carrier's path with his back to him, he comes
        // round. Judged from the way the game faces him, so that a scrub
        // finds the same. In the struggle he stays round on the carrier.
        const slow = I.speed / (m.frame.k || 1), away = Math.abs(wrap(to - I.face)), more = P.round && !snap ? 1 : 0;
        if (loose || !body || p.pos === "DL" || p.pos === "EDGE") P.round = false;
        else if (T) { if (!mine) P.round = false; }
        // Too near, there is no time left to come round.
        else P.round = away > 1.3 - 0.5 * more && slow < 4.4 + 0.6 * more && gap < 11 && (gap < 7 + more || (goal.eta < 1.1 + 0.3 * more && (more || goal.square * goal.meets > 0.15))) && (more || (gap > 2.2 && goal.eta > 0.3)) && goal.closing > 1.5 - more && goal.front > 0.3 - 0.3 * more && free > 0.5 - 0.3 * more;
        if (P.round && !more) P.way = Math.sign(rel) || P.pref;
        ease(P.square, P.round ? 1 : 0, 0.015, 0.15, h, snap);
        ease(P.tall, P.round && !T ? w : 0, 0.1, 0.15, h, snap);
        // Nothing to reach for behind his back. Coming round, he begins to
        // sink as he turns.
        const back = mine ? 0.3 : 0, coming = P.round && !T ? 0.8 * one(P.square) : 0;
        goal.reach *= 1 - smooth(1.6 + back, 2.3 + back, arel);
        goal.gather *= 1 - smooth(1.4 + back + coming, 2.3 + back + coming, arel);
        goal.hit *= 1 - smooth(1.6 + back + 0.5 * coming, 2.4 + back + 0.5 * coming, arel);
        // A grab that finds nothing is given up, until he is on the carrier
        // or a fresh chance comes.
        const touch = qb ? qbTouch(qb) : touchOf(body && !onQb, set);
        const near = Math.max(1 - smooth(touch + 0.5, touch + 1.2, gap), 1 - smooth(0.35, 0.7, goal.eta));
        if (mine || bite > 0.2) { P.out = 0; P.spent = false; }
        else if (P.spent) {
          P.out = goal.reach < 0.2 || goal.eta < 0.6 ? P.out - 3 * h : Math.max(P.out, 0.6);
          if (P.out <= 0) { P.spent = false; P.out = 0; }
        } else if (P.reach.x > 0.4 && near < 0.5) {
          if ((P.out += h) > GRAB) P.spent = true;
        } else P.out = Math.max(0, P.out - 0.5 * h);
        if (P.spent) {
          const kept = goal.reach * near;
          goal.drive = Math.min(1, goal.drive + 0.7 * (goal.reach - kept) * smooth(2.5, 5.5, I.speed));
          goal.reach = kept;
          goal.hit *= near;
        }
        // How hard he goes: what the chase asks, and what his body gives.
        const cap = A && A.lat > 1 ? A.lat : 7.5, acc = A && A.accel > 1 ? A.accel : 8;
        const warm = snap && warmUp(P, p, s, F, cap, acc);
        const K = warm ? P.kin : trackKin(P.kin, p, s, I.vx, I.vy, h, snap, F.ctx);
        if (warm) { K.vx = I.vx; K.vy = I.vy; }
        const urge = clamp(lerp(0.5, body ? lerp(goal.urge, smooth(0.55, 0.95, K.effort), 0.15) : goal.urge, 1.3) + 0.4 * P.vary, 0, 1);
        ease(P.urge, urge, 0.2, 0.3, h, snap || was < 0.02);
        if (!warm) {
          ease(P.bank, bankOf(K, I.speed, cap), 0.1, 0.1, h, snap);
          ease(P.push, pushOf(K, acc), 0.1, 0.1, h, snap);
        }
        ease(P.close, goal.close, 0.05, 0.12, h, snap);
        ease(P.lunge, goal.lunge, 0.1, 0.15, h, snap);
        ease(P.look, w * Math.max(goal.drive, goal.gather, goal.reach, goal.hit) * (1 - smooth(12, 24, gap)) * 0.85, 0.1, 0.15, h, snap);
        // Only in the struggle are his hips held on the carrier.
        ease(P.watch, mine && gap > 0.3 ? w : 0, 0.1, 0.2, h, snap);
      } else {
        ease(P.look, 0, 0.1, 0.15, h, snap);
        ease(P.watch, 0, 0.1, 0.2, h, snap);
        P.round = false; ease(P.square, 0, 0.1, 0.15, h, snap); ease(P.tall, 0, 0.1, 0.15, h, snap);
      }
      const out = missed ? 0.09 : live ? 0.12 : 0.18;
      ease(P.drive, goal.drive * w, 0.12, out, h, snap);
      const most = T && !missed ? 4 : 8;
      // A miss that takes his whole body comes in over the posture he had.
      const M = P.miss, under = missed && !M.quit && M.t < 0.25 && M.style !== "grab" && M.style !== "stumble" && M.style !== "shove";
      if (!under) {
        ease(P.gather, goal.gather * w, 0.04, out, h, snap, most);
        ease(P.reach, goal.reach * w, 0.05, out, h, snap, Math.min(most, 7));
        ease(P.hit, goal.hit * w, T ? 0.08 : 0.035, missed ? 0.09 : T ? 0.1 : 0.14, h, snap, T ? 4.5 : 8);
        ease(P.wrap, live && !missed ? Math.min(goal.wrap, goal.hit + goal.reach) * w : 0, 0.03, 0.12, h, snap, 10);
      }
      const now = Math.max(P.drive.x, P.gather.x, P.reach.x, P.hit.x);
      if (now > 0.2 && I.legs && (w > 0 || !m.layer || m.layer === "loco")) m.layer = "pursuit";
      if (!live && now < 0.01 && P.look.x < 0.02 && (!P.feet.any || !I.legs)) forget(P);
      else if (live && r2 > (FAR + 2) * (FAR + 2) && now < 0.01) forget(P);
      else if (missed && now < 0.01) forget(P);
    },

    loco(m, inp, F, dt) {
      const P = m.pursuit;
      if (!P) return;
      const st = inp.steer, M = P.miss, I = m.intent;
      if (M && M.on) {
        const runs = M.style === "stumble" || M.style === "grab";
        const up = runs ? smooth(M.len * 0.6, M.len + 0.15, M.t) : smooth(M.end - 0.35, M.end + 0.15, M.t);
        if (!M.quit) {
          inp.face = wrap(M.dir + wrap(inp.face - M.dir) * up);
          if (st && st.on) { st.give = Math.max(st.give, 1 - up); st.watch = inp.face; }
        }
        if (runs) {
          // Quick, catching steps.
          askSteps(m.anim, inp, P.steps, 1 + 0.2 * M.w * (1 - smooth(5, 8, I.speed)), M.w > 0.3);
        } else { P.steps.rate = 1; P.steps.hold = false; }
        if (inp.gait) inp.gait.most = Math.min(inp.gait.most ?? 1, 1 - M.w);
        return;
      }
      if (!P.on) return;
      const g = one(P.gather), near = Math.max(g, one(P.hit), one(P.reach));
      // Hips kept on the carrier he holds.
      const watch = one(P.watch), sq = one(P.square);
      const hold = T && P.mine ? Math.max(watch, sq) : watch;
      if (hold > 0.01 && I.legs) {
        inp.face = wrap(inp.face + wrap(P.to - inp.face) * hold);
        if (st && st.on) { st.give = Math.max(st.give, hold); if (sq > 0.01 && P.mine) { st.watch = P.to; if (hold > 0.5) { st.give = 1; st.close = true; } } }
      } else if (sq > 0.01 && I.legs) {
        // All the way round on the side he began, without dawdling.
        const a = m.anim;
        if (a.started && !m.cut && P.round) {
          let err = wrap(P.to - a.heading);
          if (err * P.way < 0 && Math.abs(err) > 2.4) err += P.way * Math.PI * 2;
          inp.face = wrap(a.heading + clamp(err, -1.3, 1.3));
        } else inp.face = wrap(inp.face + wrap(P.to - inp.face) * sq);
        if (st && st.on) { st.give = Math.max(st.give, P.round ? 1 : sq); st.watch = P.to; if (P.round) st.close = true; }
      }
      if (st && st.on && near > 0.01) st.arms = Math.min(st.arms, 1 - 0.7 * near);
      const G = inp.gait;
      if (G) {
        if (near > 0.01) { G.most = Math.min(G.most ?? 1, 1 - 0.8 * near); G.arms = Math.min(G.arms ?? 1, 1 - near); }
        const d = one(P.drive);
        if (d > 0.01) {
          G.push = Math.max(G.push || 0, 0.6 * d * smooth(0.5, 1, P.urge.x));
          G.most = Math.min(G.most ?? 1, 1 - 0.7 * d * (1 - smooth(0.1, 0.5, P.urge.x)));
        }
      }
      const v = I.speed / (m.frame.k || 1), chop = g * smooth(0.6, 1.6, v) * (T ? 1 - smooth(0, 0.12, F.play.t - T.t0) : 1);
      // Eased, and only let go once contact is made, where the game may
      // jolt him.
      let rate = 1 + 0.4 * chop * (1 - 0.6 * smooth(5, 8, v));
      const was = P.steps.rate;
      if (!m.cut) rate = T ? Math.min(rate, was) : was + clamp(rate - was, -3 * dt, 4 * dt);
      askSteps(m.anim, inp, P.steps, rate, chop > 0.4 && !T);
    },

    run(m, F, dt) {
      if (busy <= 0) return;
      const P = m.pursuit;
      if (!P || !P.on) return;
      // Over what is left of a failed catch, once that is laid.
      const C = m.catcher, was = P.over;
      P.late = !!C && !!C.mode && m.wL >= 1 && m.wT >= 1 && Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1) > 1e-3;
      if (!P.late) dress(P, m, F, dt, m.run, m.runFk);
      if (P.late !== was && P.laid && !m.cut) moveEnds(P.laid, m, P.late ? -1 : 1);
    },

    // Cut down before locomotion ran again, he falls from the pose he had.
    src(m) {
      const P = m.pursuit;
      if (!P || !P.over) return;
      P.over = false;
      if (m.cut || !(m.wL > 0) || m.intent.legs || !m.intent.down || !m.dressed) return;
      layDelta(P.laid, m.run); moveEnds(P.laid, m, 1);
    },

    base(m, F, dt) {
      if (busy <= 0) return;
      const P = m.pursuit;
      if (!P) return;
      const M = P.miss;
      P.over = P.late && P.on;
      if (P.over) {
        const X = P.laid || (P.laid = createDelta());
        noteFrom(X, m.base, m.fk); dress(P, m, F, dt, m.base, m.fk); noteTo(X, m.base, m.fk);
      }
      P.late = false;
      if (M && M.on) {
        if (M.ask) { M.ask = false; const as = stiffBy(F, M.who, M.move, M.t < 0.2); if (as) settle(M, as); }
        const C = M.who != null ? itemOf(F, M.who) : null;
        let rel = null;
        if (C && M.by.on) {
          const k = m.frame.k || 1, o = F.man ? F.man(M.who) || (F.last && F.last(M.who)) : null;
          let x = C.x, y = C.y;
          // His hips, where the move has carried them.
          if (o && o.fk && o.frame) {
            const f = o.frame, g = o.fk.gp, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
            const hx = f.x + g[5] * c - g[3] * s, hy = f.y + g[5] * s + g[3] * c;
            if (Math.hypot(hx - x, hy - y) < 0.8 * k) { x = hx; y = hy; }
          }
          REL[0] = (x - m.frame.x) / k; REL[1] = (y - m.frame.y) / k;
          REL[2] = ((C.v ? C.v[0] : C.p.vx || 0) - m.intent.vx) / k; REL[3] = ((C.v ? C.v[1] : C.p.vy || 0) - m.intent.vy) / k;
          rel = REL;
        }
        poseMiss(M, m, C ? Math.atan2(C.y - m.frame.y, C.x - m.frame.x) : NaN, dt > step ? dt : step, M.snap || m.cut, rel);
      }
      if (P.on) {
        const g = m.fk.gp;
        leanOf(g, L0);
        P.b[0] = L0[0]; P.b[1] = L0[1]; P.b[2] = g[4]; P.b[3] = yawOf(g, 8, 18);
        P.seen = true;
      }
    },

    // Contact's anticipation is mostly held off once he has a posture of
    // his own. What is left of it is measured, so that the two together
    // arrive at the lean meant.
    post(m, F, dt) {
      const P = m.pursuit;
      if (busy <= 0 || !P) return;
      if (!P.on || !P.seen) { if (P.off && P.off.on) carryOff(P.off, m, dt > step ? dt : step); return; }
      P.seen = false;
      const h = dt > step ? dt : step, e = P.o.e, k = damp(0.04, h);
      const kind = m.took && (m.owned > 0 || m.leaving > 0) ? m.took.kind : null, bracing = braces(kind);
      // Past the whistle what was held off comes back in gently.
      const edit = bracing || ((kind === "second" || kind === "clear") && !!P.off && P.off.on);
      if (!(P.held > 0)) {
        const near = Math.max(one(P.gather), one(P.reach), one(P.hit));
        const keep = edit && !bracing ? 1 : lerp(1, EDIT, smooth(0.1, 0.7, near) * (m.wL ?? 1));
        P.keep = m.cut || !edit ? keep : P.keep + (keep - P.keep) * damp(bracing ? 0.05 : 0.1, h);
        // His arms are his own from the chase on: the edit's reach can
        // flip an elbow as it comes in.
        const own = edit && !bracing ? 0 : smooth(0.05, 0.3, Math.max(near, one(P.drive))) * (m.wL ?? 1);
        P.own = m.cut || !edit ? own : P.own + (own - P.own) * damp(bracing ? 0.05 : 0.1, h);
      }
      if (edit && (P.keep < 0.995 || P.own > 0.005)) holdOff(P.off || (P.off = createEdit()), m, P.keep, P.keep * (1 - P.own));
      else if (P.off && P.off.on) { if (edit) P.off.on = false; else carryOff(P.off, m, h); }
      if (P.held > 0) return;
      let ex = 0, ey = 0, sink = 0, twist = 0;
      if (edit && m.owned > 0) {
        const g = m.fk.gp, c = Math.cos(m.frame.face), s = Math.sin(m.frame.face);
        leanOf(g, L0);
        const dx = clamp(L0[0] - P.b[0], -0.6, 0.6), dz = clamp(L0[1] - P.b[1], -0.6, 0.6);
        ex = dz * c - dx * s; ey = dz * s + dx * c;
        sink = clamp(P.b[2] - g[4], 0, 0.2);
        twist = clamp(wrap(yawOf(g, 8, 18) - P.b[3]), -0.8, 0.8);
      }
      P.ex += (ex - P.ex) * k; P.ey += (ey - P.ey) * k;
      e.sink += (sink - e.sink) * k; e.twist += (twist - e.twist) * k;
    },
  };
}
