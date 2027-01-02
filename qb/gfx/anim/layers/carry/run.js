// How a ball carrier runs: upright in the open, patient and lower pressing
// the hole, and the cuts, jukes and spins he makes on the way.
import { clamp, lerp, wrap, smooth, damp } from "../../locomotion/math.js";
import { createKin, trackKin, tackleAt, meshOf, blockAt, measured, replayed } from "../../sim-read.js";
import { onScreen, steered, steeredMiss, turnsBack, nextBack, lastBack, cutInto, answered, backAt, backPlant, tapedPath, pathAt, otherAt, createWatch, resetWatch, watchPath } from "./path.js";
import { createKey, keyAt, startOf, endOf, spinBy } from "./moves.js";
import { createSteps, planSteps, rollSteps, tightSteps, stepFeet } from "./feet.js";
import { createShape, createAsk, shapeBody } from "./body.js";
import { PASS, passing, runEscape, runLead, swamped, namedBy, guessFoe, told, toldLead, answers, moveFor } from "../bump/pass.js";

const D = Math.PI / 180, TURN = 2 * Math.PI;
export const OPEN = 18 * D, PRESS = 26 * D, COVERED = 29 * D;
export const SETTLE = 0.06; // seconds the carriage holds through a hit
const LEAD = 0.2; // seconds from a recorded move's start to its plant
const TIED = new Set(["block", "set", "help", "chip"]);
const sp = () => ({ x: 0, y: 0, h: 0, v: 0 });
const P0 = sp(), P1 = sp(), P2 = sp();

export function createRun() {
  return {
    w: 0, seen: false, head: 0, press: 0, crowd: 0, fwd: OPEN, side: 0, hip: 0.9,
    kin: createKin(), watch: createWatch(), shape: createShape(), ask: createAsk(), key: createKey(), key2: createKey(), steps: createSteps(),
    // The move under way.
    act: "", dir: 1, t0: 0, rate: 1, h0: 0, h1: 0, gain: 1, slide: 1, fade: 1, quit: false, u: 0, foe: null, src: null, done: -9, doneSrc: null,
    path: null, missed: null, missedT: -9, near: null, nearD: 99, nearOff: 0, arm: 0, brush: 0, brushAt: 0, free: 0, stiffBy: null, stiffAt: null, beat: null, fell: null, crowdNow: 0, enter: 1, spun: 0, back: 0, hurry: false, going: 0, bow: 1, lean: 1, by: null, dodged: false, salt: 0, let: false, held: false, gone: 0, pick: null, pickBy: null, pickAs: "", stiffAs: "", away: 0, hug: 0, push: 0, pushAt: 0, stretch: 0, since: 9, now: 0, ret: 0, retAt: 0.3, quick: false, soon: false, screen: false,
    jab: 0, open: 0, out: false, arc: TURN, from: 0, meet: 0, sharp: false, faced: 0, facing: 0, pickT: 0, go: false, lapsed: null, steer: false, steerId: null, upto: -Infinity, wheel: false, wheelAt: 0, wheelFor: null, wheelSide: 1, wheelT: 0, wheelH: 0, solid: false, guess: null, guessBy: null, rush: false, yields: false,
  };
}
export function resetRun(G) {
  G.w = 0; G.seen = false; G.act = ""; G.src = G.doneSrc = null; G.done = -9; G.missed = null; G.missedT = -9; G.foe = null;
  G.steps.on = false; G.shape.seen = false; G.kin.seen = false; G.arm = G.brush = G.free = 0; G.stiffBy = G.stiffAt = G.beat = null; G.press = G.crowd = 0; G.quit = false; G.fade = 1; G.by = null; G.dodged = false; G.let = G.held = false; G.gone = 0; G.pick = G.pickBy = G.lapsed = null; G.pickAs = G.stiffAs = ""; G.away = G.hug = G.ret = 0; G.quick = G.soon = G.screen = G.out = G.sharp = false; G.arc = TURN; G.facing = G.jab = G.open = 0; G.steer = G.wheel = G.rush = G.yields = false; G.guess = G.guessBy = null; G.upto = -Infinity; G.wheelFor = null;
  resetWatch(G.watch);
}

export const hash = (a, b) => {
  let x = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35);
  x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; x = Math.imul(x, 0x297a2d39); x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
};
const nowOf = (F) => F.play.t + ((F.ctx && F.ctx.lead) || 0);
// Something of this carry to vary his choices by.
export function saltOf(s, m) {
  return m.seed + Math.round((s.los || 0) * 8) * 31 + Math.round((Number.isFinite(s.yacStart) ? s.yacStart : 0) * 20) * 131;
}
export const idSalt = (id) => { let h = 0; const t = String(id); for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };

// Whether the back is still in the exchange.
export function inMesh(s, id) {
  const M = meshOf(s);
  if (!M || M.kind === "fake" || M.given === false || (M.rb != null && M.rb !== id)) return false;
  const end = Number.isFinite(M.t1) ? M.t1 : M.t;
  return s.t < end;
}
export function tackled(s, id) {
  const T = tackleAt(s);
  return !!T && (T.carrier == null || T.carrier === id);
}
export function isRun(s, m) {
  if (m.it.p === s.qb || s.phase !== "yac") return false;
  if (s.run) return true;
  if (s.throwInfo || s.catchFrom) return false;
  const M = meshOf(s);
  return !M || (M.kind !== "fake" && M.given !== false);
}

export function tiedUp(it, m, F) {
  if (it.pose && it.pose.engaged) return true;
  const s = F.play;
  if (s && s.blocks && s.blocks.length) { const b = blockAt(s, it.p.id, s.t); if (b && b.on === it.p.id) return true; }
  const o = F.last(it.p.id);
  return !!o && o.owned > 0 && !!o.took && TIED.has(o.took.kind) && o.took.partner !== m.id;
}
const downed = (it) => it.p.down > 0 || (it.pose && it.pose.kind === "down");
// Whether any man of the other side is kept out of view.
function veiled(m, F) {
  const s = F.play, L = m.it.p.side === "D" ? s.offense : s.defense;
  if (!L) return false;
  let n = 0;
  for (let i = 0; i < F.items.length; i++) if (F.items[i].p.side !== m.it.p.side) n++;
  return n < L.length;
}
function itemOf(F, id) {
  for (let i = 0; i < F.items.length; i++) if (F.items[i].p.id === id) return F.items[i];
  return null;
}

// Looks over the men around him: how crowded his way is and who stands in it.
function survey(G, m, F, h) {
  const f = m.frame, c = Math.cos(h), s = Math.sin(h), k = Math.sqrt(F.scale || 1);
  let crowd = 0, near = null, nd = 99, noff = 0, miss = null, md = 2.4 * k;
  for (let i = 0; i < F.items.length; i++) {
    const it = F.items[i], p = it.p;
    if (p.side === m.it.p.side) continue;
    const dx = it.x - f.x, dy = it.y - f.y, d = Math.hypot(dx, dy);
    if (d > 7) continue;
    const ahead = dx * c + dy * s;
    if (downed(it)) { if (d < md && ahead > -1.6 * k) { md = d; miss = it; } continue; }
    const off = wrap(Math.atan2(dy, dx) - h), front = smooth(2.2, 1.2, Math.abs(off));
    const held = d < 4 && tiedUp(it, m, F);
    crowd += smooth(3.6 * k, 1.2 * k, d) * front * (held ? 0.45 : 1);
    if (!held && ahead > -0.5 && d < nd) { nd = d; near = it; noff = off; }
  }
  G.near = near; G.nearD = nd; G.nearOff = noff; G.fell = miss; G.crowdNow = clamp(crowd, 0, 1);
}

const endAt = (r) => (Number.isFinite(r.t1) && r.t1 > r.t0 ? r.t1 : r.t0 + 0.6);
// The recorded move of `id` that matters at `t`: the latest begun, or one
// known `ahead` seconds early. Records need not be in order of time.
function recorded(s, id, t, ahead, steer = false, after = -Infinity) {
  const L = s.moves;
  if (!L || !L.length) return null;
  let best = null;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (!r || r.id !== id || !Number.isFinite(r.t0) || t < r.t0 - ahead || t > Math.max(endAt(r), r.t0 + 0.5) + 0.5) continue;
    if (steer) {
      // Misses come in bunches there, and the first of a bunch is answered.
      if (r.t0 <= after || turnsBack(s, r) || answered(s, r)) continue;
      if (!best || r.t0 < best.t0) best = r;
      continue;
    }
    if ((!best || r.t0 >= best.t0) && !(r.kind === "cut" && passing(s) && swamped(s, r))) best = r;
  }
  return best;
}
// Whether a recorded move of `id` falls near `t`.
function recordedNear(s, id, t, before, after) {
  const L = s.moves;
  if (!L) return false;
  for (let i = 0; i < L.length; i++) { const r = L[i]; if (r && r.id === id && r.t0 > t - before && r.t0 < t + after) return true; }
  return false;
}
// When the next recorded move of the same man after `r` begins.
function nextAt(s, r) {
  const L = s.moves;
  let at = Infinity;
  for (let i = 0; i < L.length; i++) { const o = L[i]; if (o && o !== r && o.id === r.id && o.t0 > r.t0 && o.t0 < at && !(passing(s) && swamped(s, o))) at = o.t0; }
  return at;
}
// Whether `id` has a recorded move after `r` and no later than `t`.
function laterBy(s, r, t) {
  const L = s.moves;
  for (let i = 0; i < L.length; i++) { const o = L[i]; if (o && o !== r && o.id === r.id && o.t0 > r.t0 && o.t0 <= t + 0.02 && !(passing(s) && swamped(s, o))) return true; }
  return false;
}
// The missed tackle a recorded move was made for. The miss usually comes
// about half a second after the move begins, and may come up to 1.2 s on.
function missOf(s, r) {
  const L = s.misses;
  if (!L) return null;
  if (steered(s, r.id)) return steeredMiss(s, r) || cutInto(s, r);
  let best = null;
  // A move that names its man answers to his miss alone.
  const solid = L.length > 0 && passing(s);
  if (solid && r.on != null) {
    for (let i = 0; i < L.length; i++) { const q = L[i]; if (answers(r, q) && q.carrier === r.id && (!best || q.t0 < best.t0)) best = q; }
    return best;
  }
  for (let i = 0; i < L.length; i++) {
    const q = L[i];
    if (!q || q.carrier !== r.id || !(q.t0 >= r.t0 - 0.05 && q.t0 <= r.t0 + 1.25)) continue;
    if (solid && moveFor(s.moves, q, r.id)) continue;
    if (q.t0 > r.t0 + (measured(s) ? 0.05 : 0.4) && q.kind && q.kind !== r.kind) continue;
    if (laterBy(s, r, q.t0)) continue;
    if (!best || q.t0 < best.t0) best = q;
  }
  return best;
}
// In live play, the man a move just begun is meant to beat, where the
// simulation says.
function dodgeOf(m, F, r) {
  if (r.on != null && passing(F.play)) return namedBy(r);
  const c = ownOf(m, F, r);
  return c && c.dodge != null ? c.dodge : null;
}
// In live play on a run, the man an escape is likely meant for.
function runFoe(G, m, F, r, t) {
  if (G.guess !== r) {
    if (t - r.t0 > 0.2) return null;
    const I = m.intent, o = guessFoe(F, m.it.p.side, m.frame.x, m.frame.y, I.vx, I.vy, r.side < 0 ? -1 : 1, runLead(r), (it) => tiedUp(it, m, F));
    G.guess = r; G.guessBy = o ? o.p.id : null;
  }
  return G.guessBy;
}
// When he and man `it` pass each other, for a move `r` that beats him at
// about `at`. `known`: the miss is recorded at `at`.
function passAt(G, m, F, r, it, t, at, known) {
  if (G.path && known) {
    let best = Infinity, when = at;
    for (let u = Math.max(r.t0, at - 0.2); u <= Math.min(at + 0.3, G.path.end); u += 0.03) {
      const d = relAt(G, m, it, t, u).d;
      if (d < best - 0.02) { best = d; when = u; }
    }
    return lerp(at, when, 0.5);
  }
  if (known) return at + 0.03;
  if (runEscape(F.play, r)) return r.t0 + runLead(r) + 0.03;
  if (told(r)) return r.t0 + toldLead(F.play, r) + 0.03;
  const I = m.intent, dx = it.x - m.frame.x, dy = it.y - m.frame.y, g = Math.hypot(dx, dy) || 1e-3;
  const wx = (it.p.vx || 0) - I.vx, wy = (it.p.vy || 0) - I.vy, close = -(dx * wx + dy * wy) / g;
  // He is usually about to speed up, so the forecast leans on the usual wait.
  const reach = t - r.t0 + Math.max(0, g - 1.2) / Math.max(close, 4);
  return r.t0 + lerp(0.48, clamp(reach, 0.25, 0.65), 0.5) + 0.03;
}
// In live play, what the simulation keeps of the move `r` under way.
function ownOf(m, F, r) {
  const c = m.it.p.carry, s = F.play;
  if (!c || typeof c !== "object" || F.tape || replayed(s, F.ctx)) return null;
  return Number.isInteger(c.move) && s.moves[c.move] !== r ? null : c;
}
// Whether a recorded move is about to be made, or is being made, out of
// the catch, so that his legs are wanted before the tuck is done.
// Returns the kind of that move, or "".
export function moveSoon(m, F) {
  const s = F.play;
  if (!measured(s) || !s.moves || !s.moves.length || s.phase !== "yac") return "";
  const t = nowOf(F), r = recorded(s, m.id, t, F.tape ? 0.25 : 0), kind = r ? (r.kind === "stiff" ? "stiff" : kindOf(r.kind)) : "";
  if (!kind || t > r.t0 + 0.7) return "";
  // Only for a move that will be played.
  const start = Number.isFinite(s.yacStart) ? s.yacStart : t, plant = Math.max(r.t0 + 0.04, start + 0.3, t + 0.12);
  const q = missOf(s, r), who = q ? q.id : dodgeOf(m, F, r);
  if (who != null && !itemOf(F, who)) return "";
  // An escape is played out of the catch whenever there is room for it.
  if (kind !== "cut") {
    const P = F.tape ? tapedPath(F.tape, s, m.id) : null;
    return P && P.end - Math.max(r.t0, start + 0.25, t + 0.1) < 0.25 ? "" : kind;
  }
  if (t > r.t0 + 0.5) return "";
  if (F.tape) { const P = tapedPath(F.tape, s, m.id); if (P && P.end - plant < 0.3) return ""; }
  if (plant - r.t0 <= 0.25) return kind;
  return (q ? q.t0 >= plant - 0.05 : who != null) ? kind : "";
}
// Seconds after the catch by which the ball is in at his body.
export function secured(m) {
  const C = m.catcher;
  if (!C || !C.mode) return 0.28;
  const at = Number.isFinite(C.secure) ? C.secure : C.keepS && Number.isFinite(C.keepS.keep) ? C.keepS.keep : 0.26;
  return clamp(at, 0.24, 0.36);
}
// The way his body faces now, between hips and chest.
function facedBy(m) {
  const g = m.fk.gp, h = -Math.atan2(g[38] - g[68], g[36] - g[66]), c = -Math.atan2(g[26] - g[56], g[24] - g[54]);
  return m.frame.face + h + 0.5 * wrap(c - h);
}
// A spin out of the catch starts from the way his hips face and carries
// on round the way he is turning upfield. Returns the side; W.arc is set.
function rollOut(G, m, to, side) {
  const g = m.fk.gp, hips = m.frame.face - Math.atan2(g[38] - g[68], g[36] - g[66]), d = wrap(to - hips);
  const arcOf = (sd) => { let a = (d * sd) % TURN; if (a < 0) a += TURN; return a < 3.4 ? a + TURN : a; };
  // Already coming round, he goes on that way.
  const going = Math.sign(G.facing), pull = 1.5 * smooth(1.5, 6, Math.abs(G.facing));
  const cost = (sd) => Math.abs(arcOf(sd) - TURN) - (sd === side ? 0.5 : 0) - (sd === going ? pull : 0);
  const sd = cost(side) <= cost(-side) ? side : -side;
  W.arc = arcOf(sd);
  return sd;
}
function missedBy(s, id, t) {
  const L = s.misses;
  if (!L || !L.length) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.carrier === id && Number.isFinite(r.t0) && t >= r.t0 && t < r.t0 + 0.5) return r;
  }
  return null;
}
const kindOf = (k) => (k === "cut" || k === "juke" || k === "spin" || k === "jump" ? k : k === "jumpcut" || k === "jump-cut" || k === "jumpCut" ? "jump" : "");

let cur = null;
// The body's sideways shift at `u`, rig yd toward the cut.
function shiftOf(G, u, key) {
  const sh = key * G.slide;
  return G.away ? sh + G.away * smooth(-0.12, 0.1, u) * (1 - smooth(0.3, 0.62, u)) : sh;
}
const shiftAt = (u) => shiftOf(cur, u, keyAt(cur.key2, cur.act, u).shift);

// A plant joined with little warning waits a moment for the right foot.
function inStep(m, kind, side, t0, t, snap, most = 0.1) {
  const st = m.anim && m.anim.sel && m.anim.sel.st;
  if (snap || kind === "spin" || kind === "jump" || !st || st.mode !== "loco" || !(st.freq > 0.5)) return t0;
  let err = (side > 0 ? 0.5 : 0) - (st.phase + st.freq * (t0 - t));
  err -= Math.round(err);
  return t0 + clamp(err / st.freq, t0 - t < 0.25 ? 0 : -0.04, most);
}

// `ret`: radians his way comes back from h1, from `retAt` into the move.
function begin(G, m, kind, side, t0, rate, h0, h1, gain, slide, t, snap, foe = null, ret = 0, retAt = 0.3, quick = false) {
  const f = m.frame, rig = m.sk.rig, S = G.steps;
  G.rush = G.yields = false; G.ret = ret; G.retAt = retAt; G.quick = quick; G.out = false; G.arc = TURN;
  G.act = kind; G.dir = side; G.t0 = t0; G.rate = rate; G.h0 = h0; G.h1 = h1; G.gain = gain; G.slide = slide; G.fade = 1; G.quit = false; G.hurry = false; G.spun = G.back = 0;
  const u = (t - t0) * rate;
  let v = m.intent.speed;
  if (G.path) v = pathAt(G.path, t0, P0).v;
  const natural = kind === "jump" ? 0.4 : kind === "spin" ? 0.2 : 0.38;
  // Joined late, the feet get a short run-up of their own.
  let lead = snap || u <= -natural + 0.02 ? natural : Math.max(quick ? 0.1 : 0.16, -u);
  // Out of a turn back the feet wait until he is round.
  if (G.steer && G.path) lead = Math.min(lead, Math.max(0.12, (t0 - lastBack(G.path.rec.state, G.steerId, t0) - 0.7) * rate));
  S.path = G.path;
  const tight = kind === "juke" && foe ? clearOf(G, m, foe, t) : 0;
  G.away = 0.12 * tight;
  planSteps(S, kind, side, t0, rate, h0, h1, v, f.k, rig.legs[0].reach, lead, gain, tight, ret, retAt, quick);
  if (quick && lead < 0.18 && kind !== "spin") S.ease = Math.max(0.16, lead + 0.03);
  // The clock stops with the tape, so the feet are handed back before.
  if (G.path) S.until = (G.path.stop - t0) * rate;
  // A steered quarterback's feet are his own again before he turns back.
  if (G.path && G.steer) S.until = Math.min(S.until, (nextBack(G.path.rec.state, G.steerId, t0) + 0.15 - t0) * rate);
  else if (m.intent.speed > 1) { S.live = true; S.vx = m.intent.vx; S.vy = m.intent.vy; }
  // Entered after its table began, the move eases in.
  G.enter = snap ? 1 : smooth(startOf(kind), startOf(kind) + 0.12, u) > 0 ? 0 : 1;
  G.by = null;
  // Harder and faster cuts carry more lean, and no two are quite alike.
  const hard = clamp((Math.abs(wrap(h1 - h0)) - 0.4) / 0.7, 0, 1), fast = clamp((v - 4) / 3.5, 0, 1), load = clamp(0.7 * hard + 0.6 * fast - 0.15, 0, 1);
  const j1 = hash(G.salt, Math.round(t0 * 10)), j2 = hash(G.salt + 7, Math.round(t0 * 10));
  if (kind === "cut") { G.lean = lerp(0.6, 1.6, load) + (j1 - 0.5) * 0.3; G.bow = lerp(0.68, 1.4, load) + (j2 - 0.5) * 0.3; }
  else if (kind === "juke") { G.lean = lerp(0.8, 1.2, load) + (j1 - 0.5) * 0.2; G.bow = lerp(0.86, 1.14, load) + (j2 - 0.5) * 0.1; }
  else { G.lean = 0.85 + 0.3 * j1; G.bow = 0.92 + 0.16 * j2; }
}
// Brings the stride beneath into step with a move's last plant while the
// move hides it, so the feet hand back in stride.
export function keepStep(G, st, dt) {
  const S = G.steps;
  if (!G.act || G.quit || !S.on || S.w < 0.98 || G.u > S.tOut || !(st.freq > 0.2) || !(dt > 0)) return;
  const left = (S.lastT - G.u) / G.rate;
  let err = S.lastLeg * 0.5 - (st.phase + st.freq * left);
  err -= Math.round(err);
  const most = st.freq * 0.9 * dt, step = clamp(err * Math.min(1, dt / Math.max(dt, (S.tOut - G.u) / G.rate)), -most, most);
  const ph = st.phase + step;
  st.phase = ph - Math.floor(ph);
}
function finish(G, t) {
  G.act = ""; G.steps.on = false; G.done = t; G.doneSrc = G.src; G.src = null; G.foe = null; G.quit = false;
}

// Headings into and out of a move planted at t0.
function headings(G, t0, side, size) {
  if (G.path) {
    const a = pathAt(G.path, t0 - 0.25, P0).h, b = pathAt(G.path, t0 + 0.35, P1).h, d = wrap(b - a);
    P0.h = a; P1.h = d * side > 0.15 ? a + side * Math.min(Math.abs(d), 1.6) : a + side * size * 0.5;
  } else { P0.h = G.head; P1.h = G.head + side * size * 0.5; }
}

// The way a move of the measured body takes: his path leaves its line on
// the tick the move is recorded, and out of a juke comes part way back.
// Fills W and returns the radians the path really turns.
const W = { h0: 0, h1: 0, ret: 0, retAt: 0.3, arc: TURN };
function wayOf(G, m, F, r, kind, side, t0, rate, t, start, laid) {
  const s = F.play, juke = kind === "juke";
  W.ret = 0; W.retAt = 0.3;
  if (G.steer) return steeredWay(G, F, r, kind, side, t0);
  if (!G.path) {
    if (G.screen) { W.h0 = G.head; W.h1 = W.h0 + side * (kind === "spin" ? 0.1 : 0.35); return 0; }
    const c = ownOf(m, F, r), known = !!c && Number.isFinite(c.mh) && c.mv > 1 && t - r.t0 < 0.2;
    W.h0 = known ? c.mh : G.head;
    if (laid) { W.h1 = W.h0 + side * 0.4; return 0; }
    if (kind === "spin") { W.h1 = W.h0 + side * (c ? (c.tight ? 0.2 : 0.36) : 0.2); return 0; }
    // The lane he settles into once the push across is over.
    const lane = c && Number.isFinite(c.lane) && (c.dir === 1 || c.dir === -1) ? wrap(Math.atan2(Math.cos(c.lane) * c.dir, Math.sin(c.lane)) - W.h0) * side : NaN;
    if (juke && c && t0 - r.t0 > 0.22) {
      const on = Number.isFinite(lane) ? clamp(lane, -0.8, 0.8) * side : 0;
      W.h0 += on - side * 0.1; W.h1 = W.h0 + side * 0.25;
      return 0;
    }
    let size = !c ? 0.4 : c.tight ? 0.3 : juke ? 0.8 : 0.65;
    if (kind === "cut" && lane > 0.2) size = clamp(lane, 0.3, 1.6);
    W.h1 = W.h0 + side * size;
    if (juke && c && !c.tight && r.kind !== "stiff") {
      const back = Number.isFinite(lane) ? size - clamp(lane, -0.2, size) : 0.5;
      if (back > 0.15) { W.ret = -side * back; W.retAt = clamp((r.t0 + 0.3 - t0) * rate, 0.12, 0.35); }
    }
    return 0;
  }
  const P = G.path, end = Math.min(P.end - 0.02, nextAt(s, r));
  if (juke && t0 - r.t0 > 0.22) {
    // Planted once the push across is spent, the juke lies along the way
    // he settles onto.
    const on = pathAt(P, Math.min(end, Math.max(t0 + 0.25, r.t0 + 0.55)), P1).h;
    W.h0 = on - side * 0.1; W.h1 = on + side * 0.15;
    return 0;
  }
  // Planted well after the path turned, the move follows what is left.
  const from = Math.max(start, laid ? r.t0 - 0.05 : t0 - r.t0 > 0.22 ? t0 - 0.12 : r.t0 - 0.02);
  const a = pathAt(P, from, P0).h, span = laid ? 0.6 : juke ? 0.35 : 0.5;
  let peak = 0, at = from;
  for (let u = 0.05; u <= span + 1e-6; u += 0.05) {
    const d = wrap(pathAt(P, Math.min(end, from + u), P1).h - a) * side;
    if (d > peak + 0.01) { peak = d; at = from + u; }
  }
  W.h0 = a;
  if (kind === "spin") { W.h0 = W.h1 = a + clamp(wrap(pathAt(P, Math.min(end, t0 + 0.5), P1).h - a), -0.6, 0.6) * 0.6; return peak; }
  const size = laid ? (peak > 0.15 ? Math.min(peak, 1.6) : 0.4) : clamp(peak, juke ? 0.4 : 0.3, 1.6);
  W.h1 = a + side * size;
  if (juke && peak > 0.3) {
    const out = clamp(wrap(pathAt(P, Math.min(end, Math.max(at + 0.2, from + 0.55)), P1).h - a) * side, -0.2, peak);
    if (peak - out > 0.15) { W.ret = -side * Math.min(peak - out, size + 0.2); W.retAt = clamp((Math.max(at, r.t0 + 0.28) - t0) * rate, 0.12, 0.35); }
  }
  return peak;
}

// The way a steered quarterback's move takes. His own cut comes round
// over about a third of a second. A move for a miss has no push across
// of its own, so it lies along the way he is going.
function steeredWay(G, F, r, kind, side, t0) {
  const s = F.play, own = r.kind === "cut" && !steeredMiss(s, r), P = G.path;
  const small = kind === "spin" ? 0 : 0.4;
  if (!P) { W.h0 = G.head; W.h1 = W.h0 + side * (own ? 1 : small); return 0; }
  const end = Math.max(t0, Math.min(P.end - 0.02, nextBack(s, r.id, r.t0)));
  const from = own ? r.t0 - 0.02 : t0 - 0.08, a = pathAt(P, from, P0).h;
  const span = own ? clamp((endAt(r) - r.t0) + 0.1, 0.3, 0.55) : 0.35;
  const d = wrap(pathAt(P, Math.min(end, from + span), P1).h - a) * side;
  W.h0 = a;
  if (own) { W.h1 = a + side * clamp(d, 0.3, 1.7); return Math.max(0, d); }
  if (kind === "spin") { W.h0 = W.h1 = a + clamp(d * side, -0.5, 0.5) * 0.5; return 0; }
  // Where he is steering the other way meanwhile, the move keeps to his path.
  if (d < -0.2) { W.h0 = a + side * 0.1; W.h1 = a + side * Math.max(d, -0.6) + side * 0.25; return 0; }
  W.h1 = a + side * clamp(d, small, 1.2);
  return Math.max(0, d);
}

// A free tackler standing in his way at `t`, on the side he cuts away from.
function inWay(G, m, F, t, h, side, k) {
  let x = m.frame.x, y = m.frame.y, best = 4.5 * k, foe = null;
  if (G.path) { pathAt(G.path, t, P2); x = P2.x; y = P2.y; }
  for (let i = 0; i < F.items.length; i++) {
    const it = F.items[i];
    if (it.p.side === m.it.p.side || downed(it)) continue;
    const o = (G.path && otherAt(G.path, it.p.id, t, P1)) || it, dx = o.x - x, dy = o.y - y, d = Math.hypot(dx, dy);
    if (d >= best) continue;
    const off = wrap(Math.atan2(dy, dx) - h) * side;
    if (off < -1.6 || off > 0.6) continue;
    best = d; foe = it;
  }
  return foe;
}

// Where man `it` is from the carrier at `at`, into O: gap in rig yd and
// angle off his heading. Ahead of now it is read off the tape, or carried
// on along both men's ways.
const O = { d: 0, a: 0, x: 0, y: 0 };
function relAt(G, m, it, t, at) {
  const f = m.frame, I = m.intent;
  let x, y, h;
  if (G.path && otherAt(G.path, it.p.id, at, P1)) {
    pathAt(G.path, at, P2);
    x = P1.x - P2.x; y = P1.y - P2.y; h = P2.h;
  } else {
    const u = at - t;
    x = it.x - f.x + ((it.p.vx || 0) - I.vx) * u; y = it.y - f.y + ((it.p.vy || 0) - I.vy) * u; h = G.head;
  }
  O.x = x; O.y = y; O.d = Math.hypot(x, y) / f.k; O.a = wrap(Math.atan2(y, x) - h);
  return O;
}
const REACH = 1.35; // rig yd between the two men within which a hand is on him
const inReach = (d, a) => d < REACH && a > -0.2 && a < 1.95;
export const STAY = 0.35; // seconds of contact a stiff arm is worth
// Seconds the free hand could stay on man `it` in one stretch from `from`
// on. `soon` is how long he may take to come into reach.
export function stays(G, m, it, t, from, span = 1.1, soon = 0.5) {
  let n = 0;
  const end = G.path ? Math.min(from + span, G.path.end) : from + span;
  for (let u = from; u < end; u += 0.05) {
    relAt(G, m, it, t, u);
    if (inReach(O.d, O.a)) n++;
    else if (n || u - from >= soon) break;
  }
  return n * 0.05;
}
// Whether man `it` is in reach now or within `lead` seconds.
export function coming(G, m, it, t, lead) {
  for (let u = 0; u <= lead + 1e-6; u += lead / 3) { relAt(G, m, it, t, t + u); if (inReach(O.d, O.a)) return true; }
  return false;
}

// Whether a short stiff arm could plausibly land on a man `d` rig yd off
// at angle `a`. Behind the hip he turns his shoulders back to meet him.
const lands = (d, a) => a > -0.35 && a < 2.55 && d < lerp(1.5, 1.4, smooth(1.8, 2.5, a));
// When the hand can first land on man `it` between `from` and `to`, or NaN.
// `more` widens that for a forecast.
export function meetAt(G, m, it, t, from, to, more = 0) {
  const end = G.path ? Math.min(to, G.path.end - 0.05) : to;
  for (let u = from; u <= end + 1e-6; u += 0.04) { relAt(G, m, it, t, u); if (lands(O.d - more, O.a - (O.a > 1 ? more / 3 : 0))) return u; }
  return NaN;
}
// The same for a recorded stiff arm on the measured body: a short, sharp
// one wherever the hand can land on him before he is down.
function shoveAt(G, m, it, t, at, since, known, run) {
  const start = t - since, first = run ? -9 : start + 0.32;
  if (G.path) {
    const from = Math.max(at - 0.35, first), to = at + 0.22;
    G.meet = from <= to ? meetAt(G, m, it, t, from, to) : NaN;
    if (G.meet === G.meet && stays(G, m, it, t, Math.max(at - 0.3, start), 1.2, 0.6) >= STAY) G.sharp = false; else G.sharp = true;
  } else {
    G.meet = meetAt(G, m, it, t, Math.max(t, first), known ? at + 0.22 : t + 0.75, 0.3);
    // Live, only a man already alongside is counted on to stay.
    G.sharp = !(G.meet === G.meet && stays(G, m, it, t, t, 1.2, 0.2) >= STAY);
  }
  if (G.meet === G.meet) return "stiff";
  const as = answerTo(G, m, it, t, at, since);
  return as === "stiff" ? "cover" : as;
}

// What a recorded stiff arm is played as. A man gone in a moment is
// juked, or passed covered up when he brushes by.
function answerTo(G, m, it, t, at, since) {
  const from = G.path ? Math.max(at - 0.3, t - since) : t;
  if (stays(G, m, it, t, from, 1.2, 0.6) >= STAY) return "stiff";
  const a = Math.abs(relAt(G, m, it, t, G.path ? at - 0.2 : t).a);
  let near = 9;
  for (let u = -0.1; u <= 0.3; u += 0.1) near = Math.min(near, relAt(G, m, it, t, G.path ? at + u : Math.max(t, at + u)).d);
  if (near > (G.path ? 1.6 : 2)) return "none";
  const room = !G.path || G.path.end - at > 0.5;
  return a < 1.3 && room && m.intent.speed > 3 && at - (t - since) > 0.4 ? "juke" : "cover";
}

// How far the body shifts through a cut of `size` radians.
const slideOf = (size) => lerp(0.25, 1.1, smooth(0.2, 1, size));
// In a juke his body leans off a tackler he would brush: 0..1 how close
// the two come.
function clearOf(G, m, it, t) {
  let near = 9, off = 0;
  const c = Math.cos(G.h0), s = Math.sin(G.h0);
  const n = G.quick ? 6 : 4;
  for (let i = 0; i < n; i++) {
    const u = i * 0.1;
    relAt(G, m, it, t, G.path ? G.t0 + u : Math.max(t, G.t0 + u));
    near = Math.min(near, O.d); off += ((O.y * c - O.x * s) * G.dir) / m.frame.k / n;
  }
  // Only off a man on the side he leaves.
  return smooth(1.6, 0.8, near) * smooth(0.3, -0.1, off);
}
// Seconds from `t0` before he is hit: known off the tape, else judged by
// the next free tackler closing on him.
function roomAt(G, m, F, t, t0, foe) {
  if (G.path) return G.path.end - t0;
  const f = m.frame, I = m.intent;
  let room = 9;
  for (let i = 0; i < F.items.length; i++) {
    const it = F.items[i];
    if (it === foe || it.p.side === m.it.p.side || downed(it)) continue;
    const dx = it.x - f.x, dy = it.y - f.y, d = Math.hypot(dx, dy);
    if (d > 8 || d < 1e-3) continue;
    const close = ((I.vx - (it.p.vx || 0)) * dx + (I.vy - (it.p.vy || 0)) * dy) / d;
    if (close < 1.5) continue;
    // Live, a guess: only a man clearly about to arrive counts.
    const when = Math.max(0, d - 1) / close - (t0 - t) + 0.15;
    if (when < room && !tiedUp(it, m, F)) room = when;
  }
  return room;
}

function choose(G, m, F, t, dt, snap, run, since) {
  const s = F.play, id = m.id, I = m.intent, k = Math.sqrt(F.scale || 1), qb = m.it.p === s.qb;
  const soft = measured(s), depth = m.frame.y - (s.los || 0);
  const first = run ? (soft ? 0.5 : 0.35) : G.screen ? 0.75 : 0.55;
  // A turn seen too soon out of the exchange or the catch waits.
  if (!G.path && since + 0.16 < first) G.watch.rest = Math.max(G.watch.rest, 0.02);
  const turned = G.path ? 0 : watchPath(G.watch, I.vx, I.vy, dt, soft, run, run && depth < 1.5 && depth > -4, m.it.p.side === "D" ? -Math.PI / 2 : Math.PI / 2);

  // What the simulation recorded comes first.
  if (G.steer) {
    if (G.src && G.src.kind) G.upto = Math.max(G.upto, G.src.t0);
    if (G.doneSrc && G.doneSrc.kind) G.upto = Math.max(G.upto, G.doneSrc.t0);
    if (snap) G.upto = t - 0.5;
  }
  const r = recorded(s, id, t, G.path ? (soft && !run ? 0.45 : 0.4) : 0.25, G.steer, G.upto);
  G.stiffBy = G.stiffAt = G.beat = null; G.stiffAs = "";
  // Seen whole, he does not cover up for a man he is about to beat.
  if (G.path && s.misses) for (let i = 0; i < s.misses.length; i++) {
    const q = s.misses[i];
    if (q && q.carrier === id && t > q.t0 - 0.7 && t < q.t0 && itemOf(F, q.id)) { G.beat = q.id; break; }
  }
  // Turning back on himself, he gives up the move under way and leaves
  // his feet to the stride's own stop and turn.
  if (G.steer) {
    const b = backAt(s, id, t);
    G.wheel = !!b && t < b.t0 + 1;
    if (G.wheel && G.act && !G.quit && t > b.t0 && G.t0 < b.t0 + 0.3) { G.quit = true; G.hurry = G.act !== "spin"; }
  }
  if (r) {
    let kind = kindOf(r.kind);
    const solid = G.solid;
    const q = missOf(s, r), who = q ? q.id : dodgeOf(m, F, r) ?? (G.src === r ? G.by : G.pick === r ? G.pickBy : null) ?? (solid && run && !G.path && runEscape(s, r) ? runFoe(G, m, F, r, t) : null);
    const by = who != null ? itemOf(F, who) : null;
    if (who != null && by && !q) G.beat = who;
    // Seconds from the move's start to the miss.
    const gap = q ? q.t0 - r.t0 : who != null ? (solid && runEscape(s, r) ? runLead(r) : solid && told(r) ? toldLead(s, r) : 0.45) : 0.15;
    let side = r.side < 0 ? -1 : 1;
    if (r.kind === "stiff" && r !== G.doneSrc) {
      // Live, a man not yet foreseen in reach is looked at again until he misses.
      const again = soft && !G.path && G.pick === r && !!by && G.pickAs !== "stiff" && G.src !== r && G.lapsed !== r && t - G.pickT > 0.08 && (!q || t - q.t0 < 0.1) && t - r.t0 < 0.9;
      if (G.pick !== r || (!G.pickAs && by) || again) {
        G.pick = r; G.pickBy = who; G.pickAs = ""; G.pickT = t; G.go = false;
        if (by) G.pickAs = soft ? shoveAt(G, m, by, t, r.t0 + gap, since, !!q, run || qb) : answerTo(G, m, by, t, r.t0 + gap, since);
        if (!soft) G.sharp = false;
      }
      if (soft && !G.path && by && G.pickAs === "stiff" && G.sharp && !G.go) {
        // The forecast is brought up to date as he closes. The arm waits
        // until he is near and foreseen in reach soon.
        const at = meetAt(G, m, by, t, Math.max(t, run || qb ? -9 : t - since + 0.32), t + 0.8, 0.3);
        const d = relAt(G, m, by, t, t).d;
        if (at === at && at - t <= 0.22 && d < 2.6) { G.meet = at; G.go = true; }
        else if (t - r.t0 > 1.1 || (q && t >= q.t0 && at !== at)) {
          // He never came: answer as for a man out of reach, settled by
          // the miss, when pursuit asks.
          const as = answerTo(G, m, by, t, r.t0 + gap, since);
          G.pickAs = as === "stiff" ? "cover" : as; G.lapsed = r;
        }
        else G.meet = Math.max(at === at ? at : 0, t + 0.3);
      }
      const waits = soft && !G.path && !q && !!by && G.pickAs !== "stiff" && t - r.t0 < 0.3;
      if (waits) { /* he may yet come into reach */ }
      else if ((who != null && !by) || G.pickAs === "none") { G.doneSrc = r; if (q) G.missed = q; }
      else if (G.pickAs === "juke") {
        kind = "juke";
        // Away from him.
        const a = relAt(G, m, by, t, G.path ? r.t0 + (soft ? 0 : gap - 0.1) : t).a;
        if (Math.abs(a) > 0.15 && Math.abs(a) < 2.8) side = a > 0 ? -1 : 1;
      } else {
        // The arm goes out a little before the two meet.
        const as = G.pickAs || "any", sharp = as === "stiff" && G.sharp;
        const from = sharp ? G.meet - (G.path ? 0.16 : 0.22) : as === "stiff" ? r.t0 + gap - 0.4 : Math.max(r.t0, r.t0 + gap - 0.2);
        const to = sharp ? G.meet + 0.9 : as === "stiff" ? Math.max(endAt(r), r.t0 + gap + 0.7) : as === "cover" ? r.t0 + gap + 0.25 : Math.max(endAt(r), r.t0 + gap + 0.3);
        if (t >= from && t <= to) { G.stiffBy = r; G.stiffAt = who; G.stiffAs = as; }
        else if (t > to) G.doneSrc = r;
      }
    }
    if (kind && r !== G.src && r !== G.doneSrc) {
      const len = Number.isFinite(r.t1) && r.t1 > r.t0 ? r.t1 - r.t0 : 0;
      // A move cut short keeps its own pace.
      let rate = len > 0.4 && !soft ? clamp(0.58 / len, 0.85, 1.15) : 1;
      const lead = kind === "spin" ? 0.15 : kind === "jump" ? 0.32 : LEAD;
      // A cut laid out ahead on a run bends a moment after its record.
      const laid = soft && run && kind === "cut" && who == null, quick = soft && !laid;
      let t0;
      // His own cut, played as a juke when it takes him past a man.
      const own = G.steer && kind === "cut" && !steeredMiss(s, r);
      if (own && who != null) kind = "juke";
      if (laid) t0 = r.t0 + 0.16;
      // Elsewhere his path turns on the tick the move is recorded, well
      // before the tackler misses. A spin is spread over both.
      else if (G.steer && own) t0 = r.t0 + 0.08;
      else if (quick) t0 = r.t0 + (kind === "spin" ? clamp(gap - 0.4, 0.05, 0.15) : r.kind === "stiff" ? clamp(gap - 0.2, 0.08, 0.45) : 0.04);
      // He plants as he leaves his line, near when the tackler misses.
      else t0 = !q && who == null ? r.t0 + lead / rate : kind === "spin" ? r.t0 + clamp(gap - 0.05, 0.05, 0.4)
        : r.kind === "stiff" ? r.t0 + clamp(gap - 0.05, 0.14, 0.7) : r.t0 + clamp(LEAD + 0.5 * (gap - 0.15), 0.14, 0.42);
      // Among solid bodies the move is under way as the two pass.
      const timed = solid && quick && !!by && kind !== "jump" && !G.steer;
      let meet = 0, rush = false;
      if (timed) {
        meet = passAt(G, m, F, r, by, t, r.t0 + gap, !!q);
        const lead = meet - r.t0;
        if (kind === "spin") t0 = r.t0 + clamp(lead - PASS.spinAt, G.path ? -0.1 : 0.05, 0.7);
        else if (r.kind === "stiff") t0 = r.t0 + clamp(lead - PASS.plantAt, 0.04, 0.6);
        // His path leaves its line as the move is recorded; a long wait
        // for the miss holds the plant back part of the way.
        else t0 = r.t0 + (run ? clamp(lead - PASS.plantAt, G.path ? -0.05 : 0.06, 0.25) : clamp(0.04 + 0.6 * (lead - PASS.plantAt - 0.2), G.path ? -0.05 : 0.04, 0.3));
        rush = !snap && t0 - t < 0.1;
      }
      const start = t - since;
      let gather = kind === "spin" ? (quick ? 0.1 : 0.12) : quick ? 0.12 : 0.17;
      if (rush) gather = kind === "spin" ? 0.03 : PASS.late;
      // Out of the catch he cannot plant before he has the ball in. An
      // escape recorded on the catch is played as soon as he has.
      const escape = quick && !run && !qb && (kind === "juke" || kind === "spin") && r.kind !== "stiff";
      const ready = escape ? (timed ? start + (kind === "spin" ? Math.max(PASS.roll, secured(m) - 0.1) : secured(m) - 0.04) : start + secured(m) + (kind === "spin" ? -0.06 : 0.02)) : start + 0.3;
      const held = quick && !run && !qb && ready > t0;
      if (held) t0 = ready;
      const out = escape && (held || (r.t0 - start < 0.5 && Math.max(t0, t + gather) - r.t0 > 0.25));
      if (out) {
        if (timed) rush = false;
        gather = timed && kind === "spin" ? 0.12 : 0.14;
        // A juke waits a moment while he still has his back to his way.
        if (kind === "juke" && !snap && t - start < 0.45 && Math.abs(wrap(facedBy(m) - G.head)) > 1.7) return;
        if (!snap) t0 = Math.max(t0, t + gather);
      }
      let cramped = false;
      // Steered, a move needs him running and some way before he turns back.
      const back = G.steer && G.path ? nextBack(s, id, r.t0) - t0 : Infinity;
      if (kind === "spin") {
        // The full turn where there is room for it; a spin he would be
        // hit in the middle of is a juke.
        let room = Math.min(back + 0.1, roomAt(G, m, F, t, t0, by || (who == null ? G.near : null)));
        if (timed && run && !G.path && runEscape(s, r)) room = Math.max(room, PASS.runRoom);
        if (room < (out && !G.path ? 0.3 : timed && !G.path ? PASS.room : 0.6)) { kind = "juke"; cramped = room < (out ? 0.25 : quick ? 0.35 : 0.3); if (quick && !held && !out) t0 = r.t0 + 0.04; } else rate = clamp(0.62 / room, 1, 1.15);
      } else if (soft && G.path && G.path.end - t0 < 0.25) cramped = true;
      // A cut broken off at once by the next move is left out.
      if (soft && G.path && kind === "cut" && nextAt(s, r) - t0 < (own ? 0.3 : 0.45)) cramped = true;
      if (G.steer) {
        const pace = G.path ? pathAt(G.path, t0, P2).v : I.speed;
        if (pace < 3.5 || back < 0.3 || t0 - lastBack(s, id, t0) < 0.85 || (!snap && t - t0 > 0.15)) cramped = true;
      }
      const late = (t - t0) * rate;
      // On the earlier body a dodge at the moment of the catch is the catch's.
      let early = kind !== "cut" && !run && r.t0 + (who != null ? gap : 0.15) - start < 0.35;
      if (quick) {
        early = false;
        const plant = snap ? t0 : Math.max(t0, t + gather);
        if (timed && by && r.kind !== "stiff" && kind !== "cut") early = t - r.t0 > 0.8;
        else if (out) early = t - r.t0 > 0.8;
        else if (!run && !qb && plant - r.t0 > 0.25 && (held || r.t0 - start < 0.5)) {
          if (q) early = q.t0 < plant - 0.05 || (kind === "cut" && plant - r.t0 > 0.28);
          else if (by) { relAt(G, m, by, t, t); early = plant - r.t0 > 0.45 || (Math.abs(O.a) > 1.6 && kind !== "spin") || O.d > 4.5; }
          else early = true;
        }
      }
      const guessed = G.act && (!G.src || G.src.turn !== undefined);
      // Told at the miss with a cut the same way already driving, he
      // keeps that cut.
      const keeps = timed && rush && kind !== "spin" && G.act && G.act !== "spin" && G.act !== "jump" && G.by == null && G.u > 0 && G.u < 0.35;
      // A cut made well before a named man is beaten would be spent by then.
      const spent = timed && !run && r.on != null && !!G.act && meet - G.t0 > 0.4;
      if (!spent && (keeps || (guessed && G.act === kind && G.u > -0.05 && G.u < 0.4)) && !G.quit && G.dir === side) {
        // The same move, already guessed, stands for this one.
        G.src = r; G.by = by ? who : null; if (by) G.foe = who;
        if (q) { G.missed = q; G.missedT = q.t0; }
        return;
      }
      if (early || cramped || (who != null ? !by : kind !== "cut" && !(G.near && G.nearD < 4) && veiled(m, F))) { G.doneSrc = r; if (q) G.missed = q; }
      // The move under way runs on until the next is near.
      else if (quick && G.act && !G.quit && late < -0.22) return;
      else if (timed && G.act && !G.quit && G.act !== "spin" && G.by == null && (guessed || G.act === "cut") && (guessed || kind !== "cut" || spent) && late < 0.3) {
        // A cut of his own makes way for the move that beats a man.
        G.quit = true; G.hurry = true; G.yields = rush;
        return;
      }
      else if (G.act && !G.quit && G.act !== "spin" && (guessed || (kind !== "cut" && (G.u > 0.3 || (quick && G.act === "cut" && (G.u > 0.12 || G.u < -0.1))))) && late < 0.15) {
        // A guessed cut, or one nearly done, gives way.
        G.quit = true; G.hurry = true;
        return;
      }
      else if (G.act && G.quit && late < 0.35) return;
      else if (G.act) { if (late > 0.1) return; }
      else if (late < (snap ? endOf(kind) - 0.15 : quick && kind === "cut" ? 0.2 : 0.4)) {
        // Told late, he still gets a step to gather.
        if (!snap) t0 = Math.max(t0, t + gather / rate);
        if ((!snap || late < -0.1) && !rush) t0 = inStep(m, kind, side, t0, t, snap, quick ? (G.path ? 0.05 : 0.03) : 0.1);
        let real, arc = TURN;
        if (out) {
          real = 0; W.ret = 0; W.retAt = 0.3;
          const P = G.path, end = P ? Math.min(P.end - 0.02, Math.max(t0, nextAt(s, r))) : 0;
          if (kind === "spin") {
            const to = P ? pathAt(P, Math.min(end, t0 + 0.6), P2).h : G.head;
            side = rollOut(G, m, to, side); arc = W.arc;
            rate = clamp(Math.sqrt(TURN / arc), rate > 1 ? rate : timed ? 0.9 : 0.8, 1.15);
            P0.h = P1.h = to;
          } else {
            // The push across is mostly spent, so the juke is laid along
            // the way he is leaving on.
            const on = P ? pathAt(P, Math.min(end, t0 + 0.2), P2).h : G.head;
            P0.h = on - side * 0.2; P1.h = on + side * 0.25;
          }
        }
        else if (soft) { real = wayOf(G, m, F, r, kind, side, t0, rate, t, start, laid); P0.h = W.h0; P1.h = W.h1; }
        else {
          headings(G, t0, side, 0.8);
          real = G.path ? Math.abs(wrap(pathAt(G.path, t0 + 0.35, P2).h - P0.h)) : 0;
          W.ret = 0;
        }
        // Now and then a cut at the hole is a jump cut.
        if (kind === "cut" && run && who == null && real > 0.4 && pathAt(G.path, t0, P2).y - (s.los || 0) < 2 && hash(G.salt + 3, Math.round(r.t0 * 10)) < 0.12 && (t < t0 - 0.3 || snap)) kind = "jump";
        const plain = kind === "cut" && who == null && !!G.path;
        // His own hard cuts at full pace keep the feet nearer under him.
        const gain = plain ? clamp((real - 0.05) / 0.7, 0.4, G.steer ? 0.6 : 1) : 1;
        const slide = plain ? slideOf(real) * (G.steer ? 0.7 : 1) : kind === "juke" ? lerp(1, quick ? 0.85 : 0.7, smooth(0.25, 0.7, real)) : lerp(kind === "cut" ? 1.3 : 1.1, 0.8, smooth(0.25, 0.7, real));
        const foe = by || (G.near && G.nearD < 4 ? G.near : null);
        if (quick && kind === "spin" && !G.path) P0.h = P1.h;
        if (rush && kind === "spin") rate = Math.max(rate, 1.08);
        begin(G, m, kind, side, t0, rate, P0.h, kind === "spin" ? P0.h : P1.h, gain, slide, t, snap, foe, W.ret, W.retAt, quick);
        G.rush = rush;
        if (rush) {
          G.enter = 0;
          G.steps.tIn = (t - t0) * rate; G.steps.ease = 0.2;
          // He is turning from the first moment.
          if (kind === "spin") { G.from = Math.min(-0.01, G.steps.tIn); rollSteps(G.steps, TURN, G.from); }
        }
        if (out) {
          G.out = true; G.arc = arc; G.from = 0;
          if (kind === "spin") {
            if (!snap) {
              // He is turning from the first moment.
              G.enter = 0; G.from = G.steps.tIn = Math.min(-0.02, (t - t0) * rate); G.steps.ease = Math.max(0.2, -G.steps.tIn + 0.08);
            }
            rollSteps(G.steps, arc, G.from);
          }
        }
        if (G.steer) { G.lean = Math.min(G.lean, 1.25); G.bow = Math.min(G.bow, 1.15); if (own) tightSteps(G.steps); }
        G.src = r;
        G.foe = foe ? foe.p.id : null;
        G.by = by ? who : null;
        if (q) { G.missed = q; G.missedT = q.t0; }
        return;
      } else G.doneSrc = r;
    }
  }
  if (G.act) {
    // A miss that comes after its move began names the man.
    if (r && G.src === r && (G.by == null || (G.guess === r && !(G.missed && G.missed.id === G.by)))) { const q = missOf(s, r); if (q) { G.by = G.foe = q.id; G.missed = q; G.missedT = q.t0; } }
    return;
  }
  if (t - G.done < 0.25) return;
  // Recorded moves of this carrier stand in for guessed ones.
  if (r && kindOf(r.kind)) return;

  // A tackler beaten.
  let miss = null, mt = t, msrc = null;
  if (s.misses && (s.misses.length || (soft && !qb))) {
    const q = missedBy(s, id, t);
    if (q && q !== G.missed) { msrc = q; mt = q.t0; miss = recordedNear(s, id, mt, 1.25, 0.3) ? null : itemOf(F, q.id); if (!miss) G.missed = q; }
  } else if (G.fell && G.fell.p.id !== G.missed) {
    miss = G.fell; msrc = G.fell.p.id;
    if (G.fell.p.down > 0 && G.fell.p.down <= 0.55) mt = t - (0.55 - G.fell.p.down);
  }
  if (!G.fell && !msrc && typeof G.missed === "string" && t - G.missedT > 1) G.missed = null;
  if (miss) {
    G.missed = msrc; G.missedT = mt;
    if (t - mt < 0.3 && I.speed > 3 && since > 0.4) {
      const off = wrap(Math.atan2(miss.y - m.frame.y, miss.x - m.frame.x) - G.head);
      const roll = hash(m.seed, Math.round(mt * 4));
      // One on the free side is more often shoved off than dodged.
      const shove = off > 0.5 && off < 1.9 && roll < 0.45;
      if (!shove && Math.abs(off) < 2.4) {
        const side = Math.abs(off) < 0.12 ? (roll < 0.5 ? 1 : -1) : off > 0 ? -1 : 1;
        const spin = !qb && roll > 0.72 && Math.abs(off) < 1.8 && roomAt(G, m, F, t, mt + 0.1, miss) >= 0.6;
        const kind = spin ? "spin" : "juke", t0 = mt + (spin ? 0.1 : 0.16);
        headings(G, t0, side, 0.7);
        begin(G, m, kind, side, inStep(m, kind, side, t0, t, snap), 1, P0.h, spin ? P0.h : P1.h, 1, spin ? 1.3 : 1, t, snap, miss);
        G.foe = G.by = miss.p.id; G.src = msrc;
        return;
      }
    }
  }

  // A sharp cut in the path.
  let cut = null, turn = 0, t0 = 0, h0 = 0, h1 = 0;
  if (G.path) {
    const L = G.path.cuts;
    for (let i = 0; i < L.length; i++) {
      const c = L[i];
      if (c === G.doneSrc || t < c.t - 0.46 || t > c.t + (snap ? 0.5 : 0.05)) continue;
      if (recordedNear(s, id, c.t, 0.9, 0.7)) { G.doneSrc = c; continue; }
      cut = c; break;
    }
    if (!cut) return;
    turn = cut.turn; t0 = cut.t; h0 = cut.h0; h1 = cut.h1;
  } else {
    if (!turned || recordedNear(s, id, t, 1.2, 0.1)) return;
    turn = turned; t0 = t + 0.16; h0 = G.watch.h0; h1 = h0 + turn;
  }
  const at = t0 - (t - since);
  if (at < first) { if (cut) G.doneSrc = cut; return; }
  const side = turn > 0 ? 1 : -1, y = (cut ? pathAt(G.path, t0, P0).y : m.frame.y) - (s.los || 0);
  const roll = hash(G.salt, Math.round(t0 * 10)), size = Math.abs(turn);
  let kind = "cut", foe = null;
  // Now and then, with room to run on, he jukes a man in his way.
  if (!G.dodged && (!run || y > 2) && size > 0.4 && roll < (cut ? 0.8 : 0.5) && (cut ? G.path.end - t0 > 0.7 : since > 0.7)) {
    foe = inWay(G, m, F, cut ? t0 : t, h0, side, k);
    if (foe) { kind = "juke"; G.dodged = true; }
  }
  if (kind === "cut" && run && y < 2 && cut && size > 0.4 && hash(G.salt + 3, Math.round(t0 * 10)) < 0.1 && (t < t0 - 0.3 || snap)) kind = "jump";
  if (cut && !snap && t < t0 + startOf(kind)) { if (foe) G.dodged = false; return; }
  const gain = clamp((size - (soft ? 0.1 : 0.2)) / 0.7, 0.25, 1);
  // A shallow bend moves the body less.
  const slide = kind === "juke" ? 0.8 : kind === "jump" ? lerp(0.6, 1.1, smooth(0.2, 1, size)) : slideOf(size);
  // Seen late out of a catch, the plant waits a step.
  if (cut && !snap && t0 - t < 0.3) t0 = Math.min(t0 + 0.15, t + 0.3);
  if (kind !== "juke") foe = null;
  begin(G, m, kind, side, cut ? t0 : inStep(m, kind, side, t0, t, snap), 1, h0, h1, gain, slide, t, snap, foe);
  G.src = cut; G.foe = foe ? foe.p.id : null;
}

// Steps his running body. `on` says whether it is his to shape.
// cover, stiff, side: his answer to the nearest tackler.
export function stepRun(G, m, F, dt, snap, on, cover, stiff, side) {
  const s = F.play, I = m.intent, f = m.frame, t = nowOf(F);
  const hit = !snap && m.owned > 0 && !m.over;
  if (snap) { resetRun(G); G.w = on ? 1 : 0; }
  else if (on) { G.w = Math.min(1, G.w + dt / (G.soon || (G.quick && G.act) ? 0.16 : 0.22)); G.gone = 0; }
  // Under a tackle the pose beneath holds while the tackle takes over.
  // Otherwise it holds a moment through the jolt of the hit, then fades.
  else if (!(hit && m.keeps && m.owned < 1) && (G.gone += dt) > SETTLE) {
    G.w = Math.max(0, G.w - dt / (I.down ? 0.2 : 0.3));
    // A spin given up finishes coming round first.
    if (G.act === "spin" && G.seen && Math.abs(wrap(G.out ? G.shape.dy : G.ask.spin)) > 0.02) G.w = Math.max(G.w, 0.02);
  }
  if (hit && m.owned >= 1) G.w = 0;
  if (G.w <= 0) { if (G.seen) resetRun(G); return; }
  const fresh = snap || !G.seen;
  G.seen = true; G.salt = saltOf(s, m); G.solid = passing(s);

  const v = I.speed, run = isRun(s, m), A = G.ask;
  // Letting go, he keeps the carriage he had through the jolt of a hit.
  const keep = !on && !fresh;
  G.let = !on;
  G.now = t;
  const since = G.since = s.phase === "yac" && Number.isFinite(s.yacStart) ? t - s.yacStart : 9;
  if (!keep) { G.screen = onScreen(s, m.it.p); G.steer = m.it.p === s.qb && steered(s, m.id); G.steerId = m.id; }
  if (v > 1 && !keep) { const h = Math.atan2(I.vy, I.vx); G.head = fresh ? h : G.head + wrap(h - G.head) * damp(0.04, dt); }
  else if (fresh) G.head = f.face;
  G.path = F.tape ? tapedPath(F.tape, s, m.id) : null;
  if (since < 1.2 && !keep) {
    // How fast he is coming round out of the catch.
    const now = facedBy(m);
    if (fresh) G.facing = 0; else if (dt > 0) G.facing += (clamp(wrap(now - G.faced) / dt, -15, 15) - G.facing) * damp(0.05, dt);
    G.faced = now;
  }
  trackKin(G.kin, m.it.p, s, I.vx, I.vy, dt, fresh, F.ctx);
  if (G.path) {
    const a = pathAt(G.path, t - 0.1, P0), va = a.v, ha = a.h, b = pathAt(G.path, t + 0.1, P1);
    G.kin.accel = (b.v - va) / 0.2; G.kin.lat = (wrap(b.h - ha) / 0.2) * v;
  }
  survey(G, m, F, G.head);

  // Pressing the hole: behind the line on a run, easing off through it.
  const y = f.y - (Number.isFinite(s.los) ? s.los : -99);
  // Out of a screen he drives up behind his blockers.
  const press = run ? 1 - smooth(-1, 2.5, y) : G.screen ? 0.6 * (1 - smooth(0, 5, y)) : 0;
  G.press = fresh ? press : G.press + (press - G.press) * damp(0.15, dt);
  G.crowd = fresh ? G.crowdNow : G.crowd + (G.crowdNow - G.crowd) * damp(0.15, dt);

  const going = (G.going = keep ? G.going : smooth(1.5, 4, v));
  const drive = clamp(G.kin.accel, -4, 8);
  let fwd = lerp(OPEN, PRESS, G.press) + 3 * D * G.crowd * (1 - G.press) + clamp(drive * 0.6, -3, 4) * D * (1 - 0.7 * G.press);
  fwd = lerp(fwd, Math.max(fwd, COVERED), cover);
  fwd = lerp(6 * D, fwd, going);
  const most = lerp(10, 13, G.press) * D;
  let lat = clamp(Math.atan2(G.kin.lat, 10.7) * 0.45, -most, most) * going;
  // Behind a stiff arm he leans the shoulder into the push.
  const into = stiff * (0.1 + 0.08 * G.push + 0.05 * G.stretch);
  lat += cover * (0.08 + 0.05 * side) + into * Math.sin(G.pushAt);
  fwd += into * Math.max(0, Math.cos(G.pushAt));
  let hip = lerp(0.9, 0.88, G.press) - 0.03 * cover - 0.01 * G.crowd - 0.02 * stiff;
  if (fresh) { G.fwd = fwd; G.side = lat; G.hip = hip; }
  else if (!keep) { const e = damp(0.08, dt); G.fwd += (fwd - G.fwd) * e; G.side += (lat - G.side) * damp(0.1, dt); G.hip += (hip - G.hip) * e; }

  // Moves.
  const able = on && !hit && I.legs && m.wL > 0.5;
  if (able) { choose(G, m, F, t, dt, snap, run, since); if (G.act && G.by != null && !itemOf(F, G.by)) G.quit = true; }
  else { G.stiffBy = G.beat = null; if (G.act) G.quit = true; G.stiffAs = ""; }

  const up = m.it.p.side === "D" ? -Math.PI / 2 : Math.PI / 2;
  let lx = Math.cos(G.head) * G.fwd - Math.sin(G.head) * G.side, ly = Math.sin(G.head) * G.fwd + Math.cos(G.head) * G.side;
  A.w = smooth(0, 1, G.w) * m.wL;
  A.hold = 0.75; A.hip = G.hip; A.hipW = 0.7 * going; A.lift = 0; A.dx = A.dy = 0; A.spin = 0; A.steady = 0.35;
  // Pressing on a diagonal, his shoulders stay nearer square to the line.
  const off = wrap(up - G.head);
  A.chest = G.head + clamp(off * 0.45, -0.4, 0.4) * (1 - smooth(1.3, 1.9, Math.abs(off)));
  A.chestW = G.press * going * 0.8;
  A.yaw = G.head; A.yawW = 0; A.look = 0; A.mix2 = 0; A.round = false;
  A.twist = cover * lerp(-0.3, -0.2, smooth(-0.5, 0.8, side)) - stiff * lerp(0.28, 0.08, smooth(0.3, 1.5, G.pushAt));
  // A short stiff arm at a man behind the hip opens the shoulders to him.
  const opened = G.jab > 0 && stiff > 0 ? G.jab * stiff * smooth(1.3, 2.4, G.pushAt) : 0;
  G.open = fresh ? opened : G.open + (opened - G.open) * damp(0.04, dt);
  if (G.open < 1e-3) G.open = 0;
  const open = G.open;
  if (open > 0) {
    A.twist += 0.75 * open; A.look = 0.5 * open;
    A.yaw = G.head + 0.4 * open; A.yawW = 0.8 * Math.min(1, 3 * open);
  }

  // He gives a little ground toward the man he holds off.
  if (stiff > 0) { const d = (0.1 + 0.1 * G.jab) * stiff * G.push * G.stretch * f.k, a = G.head + G.pushAt; A.dx = Math.cos(a) * d; A.dy = Math.sin(a) * d; }
  // Turning back on himself he sits down into the plant, opens toward
  // the new way and drives out of it. The feet stay the stride's own.
  // Hit partway through, he holds the posture he had.
  if (!keep) G.wheelT = t;
  const wt = G.wheelT, B = G.steer ? (keep ? G.wheelFor : backAt(s, m.id, t)) : null;
  if (!keep && !B) G.wheelFor = null;
  if (B) {
    if (G.wheelFor !== B) {
      G.wheelFor = B; G.wheelAt = G.path ? backPlant(G.path, B.t0) : B.t0 + 0.32; G.wheelSide = B.side < 0 ? -1 : 1;
      // Near straight back, the body may come round either way.
      if (G.path) {
        G.wheelH = pathAt(G.path, Math.min(G.wheelAt + 0.15, G.path.end), P1).h;
        const d = wrap(G.wheelH - pathAt(G.path, B.t0, P0).h);
        G.wheelSide = Math.abs(d) > 2.8 ? 0 : d > 0 ? 1 : -1;
      }
    }
    if (!G.path && !keep) G.wheelH = G.head;
    const u = wt - G.wheelAt, sd = G.wheelSide;
    const k = smooth(B.t0 - 0.1, G.wheelAt - 0.05, wt) * (1 - smooth(0.05, 0.5, u));
    if (k > 0) {
      A.hip = lerp(A.hip, 0.82, k); A.hipW = lerp(A.hipW, 1, k);
      A.twist += 0.35 * sd * k; A.look = 0.45 * sd * k;
      // Upright over the brakes, then low into the drive.
      const h = G.wheelH;
      const push = lerp(0.1, 0.42, smooth(-0.08, 0.15, u)) * k;
      lx = lx * (1 - k) + Math.cos(h) * push; ly = ly * (1 - k) + Math.sin(h) * push;
    }
  }
  let S = null, arm = 0, brush = 0, free = 0, hug = 0;
  if (G.act) {
    const u = (G.u = (t - G.t0) * G.rate), kind = G.act, end = endOf(kind);
    if (G.quit && !(keep && G.gone <= SETTLE)) G.fade = Math.max(0, G.fade - dt / (kind === "spin" ? 0.2 + 0.06 * Math.abs(G.back) : G.yields ? PASS.give : G.hurry ? 0.12 : 0.2));
    G.enter = Math.min(1, G.enter + dt / (G.rush ? (kind === "spin" ? 0.2 : 0.14) : kind === "spin" ? (G.out ? 0.16 : 0.25) : G.quick ? 0.14 : 0.2));
    if ((u >= end && !(kind === "spin" && G.quit)) || G.fade <= 0) finish(G, t);
    else {
      const K = keyAt(G.key, kind, u), e = smooth(0, 1, G.fade) * smooth(0, 1, G.enter), w = K.w * e;
      const rolls = G.out && kind === "spin";
      const sd = G.dir, turn = wrap(G.h1 - G.h0), amp = G.lean, ret = G.ret ? G.ret * smooth(G.retAt, G.retAt + 0.25, u) : 0;
      // The frame the lean is keyed in comes round a little behind the cut.
      const fr = kind === "spin" ? G.h0 : G.h0 + turn * 0.8 * smooth(-0.05, G.quick ? 0.3 : kind === "juke" ? 0.36 : 0.5, u) + ret * 0.8;
      const c = Math.cos(fr), sn = Math.sin(fr);
      // In the open a cut keeps nearer his running lean.
      const kf = kind === "cut" ? Math.max(K.fwd * G.bow * lerp(0.85, 1, G.press), G.fwd * 0.7) : K.fwd * G.bow;
      const ks = (G.quick && kind === "cut" && u > -0.1 ? keyAt(G.key2, kind, u + 0.08 * smooth(-0.1, 0.1, u)).side : K.side) * amp * sd;
      lx = lerp(lx, c * kf - sn * ks, w); ly = lerp(ly, sn * kf + c * ks, w);
      A.hold = lerp(A.hold, 0.9, w);
      A.hip = lerp(A.hip, kind === "cut" ? lerp(0.86, K.hip, G.gain) : K.hip, w); A.hipW = lerp(A.hipW, 1, w);
      const sh = shiftOf(G, u, K.shift) * sd * f.k * e, c0 = Math.cos(G.h0), s0 = Math.sin(G.h0);
      A.dx += -s0 * sh; A.dy += c0 * sh;
      if (kind === "spin") {
        // Out of the catch the turn takes him from the way he faces.
        const yw = rolls ? e * (u < 0.3 ? 1 : K.w) : w;
        A.yaw = G.h0; A.yawW = yw; A.chest2 = G.h0; A.chest2W = 1; A.mix2 = yw; A.twist *= 1 - yw; A.round = rolls;
        // Given up partway, the turn unwinds the short way, sooner onward.
        if (rolls) {
          if (G.fade >= 1) { A.spin = G.spun = spinBy(u, G.arc, G.from) * sd; G.back = wrap(G.shape.dy); } else A.spin = G.spun;
        } else if (G.fade >= 1) {
          if (G.rush && G.from) A.spin = G.spun = spinBy(u, TURN, G.from) * sd * smooth(0, 0.5, G.enter);
          else A.spin = G.spun = K.spin * sd * (G.enter < 1 ? smooth(0, 1, G.enter) : 1);
          const done = A.spin * sd;
          G.back = (done < 2.6 ? done : done - 2 * Math.PI) * sd;
        } else A.spin = G.spun - G.back * (1 - smooth(0, 1, G.fade));
        A.look = 0.5 * sd * Math.sin(Math.PI * clamp(u / 0.6, 0, 1)) * e;
        free = w;
        // Both hands stay on the ball through the turn.
        hug = (G.soon ? smooth(-0.3, -0.12, u) : smooth(-0.2, 0.02, u)) * (1 - smooth(0.58, 0.85, u)) * e;
      } else {
        // Hips come round through the plant and the drive.
        const hy = G.h0 + ret + turn * (G.ret ? smooth(-0.08, 0.2, u) : kind === "juke" ? 0.45 * smooth(-0.06, 0.14, u) + 0.55 * smooth(0.1, 0.36, u)
          : G.quick ? 0.5 * smooth(-0.1, 0.14, u) + 0.5 * smooth(0.08, 0.36, u) : 0.3 * smooth(-0.1, 0.18, u) + 0.7 * smooth(0.12, 0.5, u));
        // Still coming round out of the catch, he is turned more gently.
        const ease = G.out ? lerp(smooth(1.5, 0.7, Math.abs(wrap(hy - G.shape.yaw))), 1, smooth(0.1, 0.35, u) * smooth(2.2, 1.4, Math.abs(wrap(hy - G.shape.yaw))))
          : G.soon ? lerp(smooth(0.9, 0.4, Math.abs(wrap(hy - G.shape.yaw))), 1, smooth(0.35, 0.55, since)) : 1;
        const yaw0 = A.yaw, yawW0 = A.yawW;
        A.yaw = hy; A.yawW = (G.quick ? 0.8 : 0.7) * w * ease;
        // Shoulders still open from a stiff arm come back as the move takes over.
        if (open > 0) { const k = smooth(0, 0.4, w); A.yaw = yaw0 + wrap(hy - yaw0) * k; A.yawW = lerp(yawW0, A.yawW, k); }
        const base = lerp(0, wrap(A.chest - hy), A.chestW * (1 - smooth(-0.1, 0.3, u)));
        A.chest2 = hy + base; A.chest2W = Math.max(A.chestW, 0.85 * w * ease); A.mix2 = smooth(0, 0.5, w);
        // Where the whole body swings across, the shoulders add less.
        const tw = G.quick && kind === "juke" && K.twist > 0 ? K.twist * lerp(1, 0.65, smooth(0.4, 0.9, Math.abs(turn))) : K.twist;
        A.twist = A.twist * (1 - w * (kind === "juke" ? 1 : 0.6)) + tw * sd * w * Math.min(amp, 1.1);
        A.look = clamp(wrap(G.h1 + (G.ret ? G.ret * smooth(G.retAt - 0.1, G.retAt + 0.15, u) : 0) - hy), -0.6, 0.6) * 0.6 * w + 0.5 * open * (1 - w);
        if (kind === "juke") free = w;
      }
      A.steady = lerp(0.35, 0.8, w);
      arm = K.arm * w;
      if (kind === "juke" && G.foe != null) {
        const it = itemOf(F, G.foe);
        if (it) {
          const to = Math.atan2(it.y - f.y, it.x - f.x), rel = wrap(to - (A.chest + A.twist));
          brush = smooth(0.1, 0.5, rel) * (1 - smooth(1.9, 2.4, rel)) * smooth(0, 0.2, u) * (1 - smooth(0.26, 0.5, u)) * e;
          if (brush > 0 || G.brush <= 0) G.brushAt = to;
        }
      }
      cur = G;
      if (G.steps.live && !keep) { G.steps.vx = I.vx; G.steps.vy = I.vy; }
      S = stepFeet(G.steps, u, f.x, f.y, shiftAt);
      S.w *= smooth(0, 1, G.fade);
      cur = null;
    }
  }
  G.arm = arm; G.free = free; G.hug = hug;
  G.brush = fresh ? brush : clamp(brush, G.brush - dt / 0.25, G.brush + dt / 0.2);
  A.lx = lx; A.ly = ly;
  shapeBody(G.shape, A, m, S, dt, fresh);
}
