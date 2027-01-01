// How a ball carrier runs: upright in the open, patient and lower pressing
// the hole, and the cuts, jukes and spins he makes on the way.
import { clamp, lerp, wrap, smooth, damp } from "../../locomotion/math.js";
import { createKin, trackKin, tackleAt, meshOf, blockAt, measured } from "../../sim-read.js";
import { tapedPath, pathAt, otherAt, createWatch, resetWatch, watchPath } from "./path.js";
import { createKey, keyAt, startOf, endOf } from "./moves.js";
import { createSteps, planSteps, stepFeet } from "./feet.js";
import { createShape, createAsk, shapeBody } from "./body.js";

const D = Math.PI / 180;
export const OPEN = 18 * D, PRESS = 26 * D, COVERED = 29 * D;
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
    path: null, missed: null, missedT: -9, near: null, nearD: 99, nearOff: 0, arm: 0, brush: 0, brushAt: 0, free: 0, stiffBy: null, stiffAt: null, beat: null, fell: null, crowdNow: 0, enter: 1, spun: 0, back: 0, hurry: false, going: 0, bow: 1, lean: 1, by: null, dodged: false, salt: 0,
  };
}
export function resetRun(G) {
  G.w = 0; G.seen = false; G.act = ""; G.src = G.doneSrc = null; G.done = -9; G.missed = null; G.missedT = -9; G.foe = null;
  G.steps.on = false; G.shape.seen = false; G.kin.seen = false; G.arm = G.brush = G.free = 0; G.stiffBy = G.stiffAt = G.beat = null; G.press = G.crowd = 0; G.quit = false; G.fade = 1; G.by = null; G.dodged = false;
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

// The recorded move of `id` that matters at `t`. A replay may see it
// `ahead` seconds early.
function recorded(s, id, t, ahead) {
  const L = s.moves;
  if (!L || !L.length) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (!r || r.id !== id || !Number.isFinite(r.t0) || t < r.t0 - ahead) continue;
    const end = Number.isFinite(r.t1) && r.t1 > r.t0 ? r.t1 : r.t0 + 0.6;
    if (t <= end + 0.5) return r;
  }
  return null;
}
// Whether a recorded move of `id` falls near `t`.
function recordedNear(s, id, t, before, after) {
  const L = s.moves;
  if (!L) return false;
  for (let i = 0; i < L.length; i++) { const r = L[i]; if (r && r.id === id && r.t0 > t - before && r.t0 < t + after) return true; }
  return false;
}
// The missed tackle a recorded move was made for.
function missOf(s, r) {
  const L = s.misses;
  if (!L) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const q = L[i];
    if (q && q.carrier === r.id && q.t0 >= r.t0 - 0.05 && q.t0 <= r.t0 + 0.4) return q;
  }
  return null;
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
const shiftAt = (u) => keyAt(cur.key2, cur.act, u).shift * cur.slide;

// A plant joined with little warning waits a moment for the right foot.
function inStep(m, kind, side, t0, t, snap) {
  const st = m.anim && m.anim.sel && m.anim.sel.st;
  if (snap || kind === "spin" || kind === "jump" || !st || st.mode !== "loco" || !(st.freq > 0.5)) return t0;
  let err = (side > 0 ? 0.5 : 0) - (st.phase + st.freq * (t0 - t));
  err -= Math.round(err);
  return t0 + clamp(err / st.freq, t0 - t < 0.25 ? 0 : -0.04, 0.1);
}

function begin(G, m, kind, side, t0, rate, h0, h1, gain, slide, t, snap) {
  const f = m.frame, rig = m.sk.rig, S = G.steps;
  G.act = kind; G.dir = side; G.t0 = t0; G.rate = rate; G.h0 = h0; G.h1 = h1; G.gain = gain; G.slide = slide; G.fade = 1; G.quit = false; G.hurry = false; G.spun = G.back = 0;
  const u = (t - t0) * rate;
  let v = m.intent.speed;
  if (G.path) v = pathAt(G.path, t0, P0).v;
  const natural = kind === "jump" ? 0.4 : kind === "spin" ? 0.15 : 0.38;
  // Joined late, the feet get a short run-up of their own.
  const lead = snap || u <= -natural + 0.02 ? natural : Math.max(0.16, -u);
  S.path = G.path;
  planSteps(S, kind, side, t0, rate, h0, h1, v, f.k, rig.legs[0].reach, lead, gain);
  // Entered after its table began, the move eases in.
  G.enter = snap ? 1 : smooth(startOf(kind), startOf(kind) + 0.12, u) > 0 ? 0 : 1;
  G.by = null;
  // Harder and faster cuts carry more lean, and no two are quite alike.
  const hard = clamp((Math.abs(wrap(h1 - h0)) - 0.3) / 0.8, 0, 1), fast = clamp((v - 3.5) / 3.5, 0, 1), load = clamp(0.75 * hard + 0.45 * fast - 0.1, 0, 1);
  const j1 = hash(G.salt, Math.round(t0 * 10)), j2 = hash(G.salt + 7, Math.round(t0 * 10));
  if (kind === "cut") { G.lean = lerp(0.5, 1.4, load) + (j1 - 0.5) * 0.3; G.bow = lerp(0.7, 1.3, load) + (j2 - 0.5) * 0.3; }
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

// A free tackler standing in his way at `t`, on the side he cuts away from.
function inWay(G, m, F, t, h, side, k) {
  let x = m.frame.x, y = m.frame.y, best = 3.8 * k, foe = null;
  if (G.path) { pathAt(G.path, t, P2); x = P2.x; y = P2.y; }
  for (let i = 0; i < F.items.length; i++) {
    const it = F.items[i];
    if (it.p.side === m.it.p.side || downed(it)) continue;
    const o = (G.path && otherAt(G.path, it.p.id, t, P1)) || it, dx = o.x - x, dy = o.y - y, d = Math.hypot(dx, dy);
    if (d >= best) continue;
    const off = wrap(Math.atan2(dy, dx) - h) * side;
    if (off < -1.4 || off > 0.5) continue;
    best = d; foe = it;
  }
  return foe;
}

function choose(G, m, F, t, dt, snap, run, since) {
  const s = F.play, id = m.id, I = m.intent, k = Math.sqrt(F.scale || 1), qb = m.it.p === s.qb;
  const soft = measured(s), depth = m.frame.y - (s.los || 0);
  const first = run ? (soft ? 0.5 : 0.35) : 0.55;
  // A turn seen too soon out of the exchange or the catch waits.
  if (!G.path && since + 0.16 < first) G.watch.rest = Math.max(G.watch.rest, 0.02);
  const turned = G.path ? 0 : watchPath(G.watch, I.vx, I.vy, dt, soft, run, run && depth < 1.5 && depth > -4, m.it.p.side === "D" ? -Math.PI / 2 : Math.PI / 2);

  // What the simulation recorded comes first.
  const r = recorded(s, id, t, G.path ? 0.3 : 0);
  G.stiffBy = G.stiffAt = G.beat = null;
  // Seen whole, he does not cover up for a man he is about to beat.
  if (G.path && s.misses) for (let i = 0; i < s.misses.length; i++) {
    const q = s.misses[i];
    if (q && q.carrier === id && t > q.t0 - 0.7 && t < q.t0 && itemOf(F, q.id)) { G.beat = q.id; break; }
  }
  if (r) {
    if (r.kind === "stiff") {
      if (t >= r.t0 && (!Number.isFinite(r.t1) ? t < r.t0 + 0.5 : t <= r.t1)) {
        const q = missOf(s, r);
        // Nothing answers a man out of view.
        if (!q || itemOf(F, q.id)) { G.stiffBy = r; G.stiffAt = q ? q.id : null; }
      }
    }
    else {
      let kind = kindOf(r.kind);
      // Seen whole, a spin he would be hit in the middle of is a juke.
      if (kind === "spin" && G.path && G.path.end - r.t0 < 0.85) kind = "juke";
      if (kind && r !== G.src && r !== G.doneSrc) {
        const len = Number.isFinite(r.t1) && r.t1 > r.t0 ? r.t1 - r.t0 : 0;
        const rate = len ? clamp(0.58 / len, 0.8, 1.2) : 1;
        // He plants about as the tackler misses.
        const q = missOf(s, r), lead = kind === "spin" ? 0.12 : kind === "jump" ? 0.32 : LEAD;
        let t0 = q ? q.t0 + (kind === "spin" ? 0 : 0.06) : r.t0 + lead / rate;
        const side = r.side < 0 ? -1 : 1, late = (t - t0) * rate;
        const by = q ? itemOf(F, q.id) : null;
        if (q ? !by : kind !== "cut" && !(G.near && G.nearD < 4) && veiled(m, F)) { G.doneSrc = r; if (q) G.missed = q; }
        else if (G.act && !G.quit && G.act !== "spin" && (!G.src || G.src.turn !== undefined) && late < 0.1) {
          // A guessed cut gives way.
          G.quit = true; G.hurry = true;
          return;
        }
        else if (G.act && G.quit && late < 0.35) return;
        else if (G.act) { if (late > 0.1) return; }
        else if (late < (snap ? endOf(kind) - 0.15 : 0.4)) {
          // Told late, he still gets a step to gather.
          if (!snap) t0 = Math.max(t0, t + (kind === "spin" ? 0.1 : 0.17) / rate);
          if (!snap || late < -0.1) t0 = inStep(m, kind, side, t0, t, snap);
          headings(G, t0, side, 0.8);
          const real = G.path ? Math.abs(wrap(pathAt(G.path, t0 + 0.35, P2).h - P0.h)) : 0;
          begin(G, m, kind, side, t0, rate, P0.h, kind === "spin" ? P0.h : P1.h, 1, lerp(kind === "cut" ? 1.5 : 1.2, 0.8, smooth(0.25, 0.7, real)), t, snap);
          G.src = r;
          G.foe = by ? q.id : G.near && G.nearD < 4 ? G.near.p.id : null;
          G.by = by ? q.id : null;
          if (q) { G.missed = q; G.missedT = q.t0; }
          return;
        } else G.doneSrc = r;
      }
    }
  }
  if (G.act || t - G.done < 0.25) return;
  // Recorded moves of this carrier stand in for guessed ones.
  if (r && kindOf(r.kind)) return;

  // A tackler beaten.
  let miss = null, mt = t, msrc = null;
  if (s.misses && (s.misses.length || (soft && !qb))) {
    const q = missedBy(s, id, t);
    if (q && q !== G.missed) { msrc = q; mt = q.t0; miss = recordedNear(s, id, mt, 0.5, 0.3) ? null : itemOf(F, q.id); if (!miss) G.missed = q; }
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
        const spin = !qb && roll > 0.72 && Math.abs(off) < 1.8;
        const kind = spin ? "spin" : "juke", t0 = mt + (spin ? 0.1 : 0.16);
        headings(G, t0, side, 0.7);
        begin(G, m, kind, side, inStep(m, kind, side, t0, t, snap), 1, P0.h, spin ? P0.h : P1.h, 1, 1.3, t, snap);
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
  if (!G.dodged && (!run || y > 4) && size > 0.45 && roll < (cut ? 0.6 : 0.4) && (cut ? G.path.end - t0 > 0.8 : since > 0.7)) {
    foe = inWay(G, m, F, cut ? t0 : t, h0, side, k);
    if (foe) { kind = "juke"; G.dodged = true; }
  }
  if (kind === "cut" && run && y < 2 && cut && size > 0.4 && hash(G.salt + 3, Math.round(t0 * 10)) < 0.1 && (t < t0 - 0.3 || snap)) kind = "jump";
  if (cut && !snap && t < t0 + startOf(kind)) { if (foe) G.dodged = false; return; }
  const gain = clamp((size - (soft ? 0.05 : 0.2)) / 0.7, 0.4, 1);
  // A shallow bend moves the body less.
  const slide = kind === "juke" ? 0.8 : lerp(0.5, 1.1, smooth(0.2, 1, size));
  if (soft && size < 0.4) h1 = h0 + side * lerp(size, 0.4, 0.6);
  // Seen late out of a catch, the plant waits a step.
  if (cut && !snap && t0 - t < 0.26) t0 = Math.min(t0 + 0.12, t + 0.26);
  begin(G, m, kind, side, cut ? t0 : inStep(m, kind, side, t0, t, snap), 1, h0, h1, gain, slide, t, snap);
  G.src = cut; G.foe = foe && kind === "juke" ? foe.p.id : null;
}

// Steps his running body. `on` says whether it is his to shape.
// cover, stiff, side: his answer to the nearest tackler.
export function stepRun(G, m, F, dt, snap, on, cover, stiff, side) {
  const s = F.play, I = m.intent, f = m.frame, t = nowOf(F);
  const hit = !snap && m.owned > 0 && !m.over;
  if (snap) { resetRun(G); G.w = on ? 1 : 0; }
  else if (on) G.w = Math.min(1, G.w + dt / 0.22);
  // Under a tackle the pose beneath holds while the tackle takes over.
  else if (!(hit && m.keeps && m.owned < 1)) {
    G.w = Math.max(0, G.w - dt / (I.down ? 0.2 : 0.3));
    // A spin given up finishes coming round first.
    if (G.act === "spin" && G.seen && Math.abs(wrap(G.ask.spin)) > 0.02) G.w = Math.max(G.w, 0.02);
  }
  if (hit && m.owned >= 1) G.w = 0;
  if (G.w <= 0) { if (G.seen) resetRun(G); return; }
  const fresh = snap || !G.seen;
  G.seen = true; G.salt = saltOf(s, m);

  const v = I.speed, run = isRun(s, m), A = G.ask;
  // Letting go, he keeps the carriage he had through the jolt of a hit.
  const keep = !on && !fresh;
  const since = s.phase === "yac" && Number.isFinite(s.yacStart) ? t - s.yacStart : 9;
  if (v > 1 && !keep) { const h = Math.atan2(I.vy, I.vx); G.head = fresh ? h : G.head + wrap(h - G.head) * damp(0.04, dt); }
  else if (fresh) G.head = f.face;
  G.path = F.tape ? tapedPath(F.tape, s, m.id) : null;
  trackKin(G.kin, m.it.p, s, I.vx, I.vy, dt, fresh, F.ctx);
  if (G.path) {
    const a = pathAt(G.path, t - 0.1, P0), va = a.v, ha = a.h, b = pathAt(G.path, t + 0.1, P1);
    G.kin.accel = (b.v - va) / 0.2; G.kin.lat = (wrap(b.h - ha) / 0.2) * v;
  }
  survey(G, m, F, G.head);

  // Pressing the hole: behind the line on a run, easing off through it.
  const y = f.y - (Number.isFinite(s.los) ? s.los : -99);
  const press = run ? 1 - smooth(-1, 2.5, y) : 0;
  G.press = fresh ? press : G.press + (press - G.press) * damp(0.15, dt);
  G.crowd = fresh ? G.crowdNow : G.crowd + (G.crowdNow - G.crowd) * damp(0.15, dt);

  const going = (G.going = keep ? G.going : smooth(1.5, 4, v));
  const drive = clamp(G.kin.accel, -4, 8);
  let fwd = lerp(OPEN, PRESS, G.press) + 3 * D * G.crowd * (1 - G.press) + clamp(drive * 0.6, -3, 4) * D * (1 - 0.7 * G.press);
  fwd = lerp(fwd, Math.max(fwd, COVERED), cover);
  fwd = lerp(6 * D, fwd, going);
  const most = lerp(10, 13, G.press) * D;
  let lat = clamp(Math.atan2(G.kin.lat, 10.7) * 0.45, -most, most) * going;
  lat += (cover * (0.08 + 0.05 * side) - stiff * 0.14);
  let hip = lerp(0.9, 0.88, G.press) - 0.03 * cover - 0.01 * G.crowd;
  if (fresh) { G.fwd = fwd; G.side = lat; G.hip = hip; }
  else if (!keep) { const e = damp(0.08, dt); G.fwd += (fwd - G.fwd) * e; G.side += (lat - G.side) * damp(0.1, dt); G.hip += (hip - G.hip) * e; }

  // Moves.
  const able = on && !hit && I.legs && m.wL > 0.5;
  if (able) { choose(G, m, F, t, dt, snap, run, since); if (G.act && G.by != null && !itemOf(F, G.by)) G.quit = true; }
  else { G.stiffBy = G.beat = null; if (G.act) G.quit = true; }

  const up = m.it.p.side === "D" ? -Math.PI / 2 : Math.PI / 2;
  let lx = Math.cos(G.head) * G.fwd - Math.sin(G.head) * G.side, ly = Math.sin(G.head) * G.fwd + Math.cos(G.head) * G.side;
  A.w = smooth(0, 1, G.w) * m.wL;
  A.hold = 0.75; A.hip = G.hip; A.hipW = 0.7 * going; A.lift = 0; A.dx = A.dy = 0; A.spin = 0; A.steady = 0.35;
  // Pressing on a diagonal, his shoulders stay nearer square to the line.
  const off = wrap(up - G.head);
  A.chest = G.head + clamp(off * 0.45, -0.4, 0.4) * (1 - smooth(1.3, 1.9, Math.abs(off)));
  A.chestW = G.press * going * 0.8;
  A.yaw = G.head; A.yawW = 0; A.look = 0; A.mix2 = 0;
  A.twist = cover * lerp(-0.3, -0.2, smooth(-0.5, 0.8, side)) + stiff * 0.18;

  let S = null, arm = 0, brush = 0, free = 0;
  if (G.act) {
    const u = (G.u = (t - G.t0) * G.rate), kind = G.act, end = endOf(kind);
    if (G.quit) G.fade = Math.max(0, G.fade - dt / (kind === "spin" ? 0.2 + 0.06 * Math.abs(G.back) : G.hurry ? 0.12 : 0.2));
    G.enter = Math.min(1, G.enter + dt / (kind === "spin" ? 0.25 : 0.2));
    if ((u >= end && !(kind === "spin" && G.quit)) || G.fade <= 0) finish(G, t);
    else {
      const K = keyAt(G.key, kind, u), e = smooth(0, 1, G.fade) * smooth(0, 1, G.enter), w = K.w * e;
      const sd = G.dir, turn = wrap(G.h1 - G.h0), amp = G.lean;
      // The frame the lean is keyed in comes round a little behind the cut.
      const fr = kind === "spin" ? G.h0 : G.h0 + turn * 0.8 * smooth(-0.05, 0.5, u);
      const c = Math.cos(fr), sn = Math.sin(fr);
      const kf = kind === "cut" ? Math.max(K.fwd * G.bow, G.fwd * 0.7) : K.fwd * G.bow, ks = K.side * amp * sd;
      lx = lerp(lx, c * kf - sn * ks, w); ly = lerp(ly, sn * kf + c * ks, w);
      A.hold = lerp(A.hold, 0.9, w);
      A.hip = lerp(A.hip, kind === "cut" ? lerp(0.86, K.hip, G.gain) : K.hip, w); A.hipW = lerp(A.hipW, 1, w);
      const sh = K.shift * G.slide * sd * f.k * e, c0 = Math.cos(G.h0), s0 = Math.sin(G.h0);
      A.dx = -s0 * sh; A.dy = c0 * sh;
      if (kind === "spin") {
        A.yaw = G.h0; A.yawW = w; A.chest2 = G.h0; A.chest2W = 1; A.mix2 = w; A.twist *= 1 - w;
        // Given up partway, the turn unwinds the short way, sooner onward.
        if (G.fade >= 1) {
          A.spin = G.spun = K.spin * sd * (G.enter < 1 ? smooth(0, 1, G.enter) : 1);
          const done = A.spin * sd;
          G.back = (done < 2.6 ? done : done - 2 * Math.PI) * sd;
        } else A.spin = G.spun - G.back * (1 - smooth(0, 1, G.fade));
        A.look = 0.5 * sd * Math.sin(Math.PI * clamp(u / 0.6, 0, 1)) * e;
        free = w;
      } else {
        // Hips come round through the plant and the drive.
        const hy = G.h0 + turn * (0.3 * smooth(-0.1, 0.18, u) + 0.7 * smooth(0.12, 0.5, u));
        A.yaw = hy; A.yawW = 0.7 * w;
        const base = lerp(0, wrap(A.chest - hy), A.chestW * (1 - smooth(-0.1, 0.3, u)));
        A.chest2 = hy + base; A.chest2W = Math.max(A.chestW, 0.85 * w); A.mix2 = smooth(0, 0.5, w);
        A.twist = A.twist * (1 - w * (kind === "juke" ? 1 : 0.6)) + K.twist * sd * w * Math.min(amp, 1.1);
        A.look = clamp(wrap(G.h1 - hy), -0.6, 0.6) * 0.6 * w;
        if (kind === "juke") free = w;
      }
      A.steady = lerp(0.35, 0.8, w);
      arm = K.arm * w;
      if (kind === "juke" && G.foe != null) {
        const it = itemOf(F, G.foe);
        if (it) {
          const to = Math.atan2(it.y - f.y, it.x - f.x), rel = wrap(to - (A.chest + A.twist));
          if (rel > 0.2 && rel < 2.3) { brush = smooth(0.02, 0.15, u) * (1 - smooth(0.3, 0.45, u)) * e; G.brushAt = to; }
        }
      }
      cur = G;
      S = stepFeet(G.steps, u, f.x, f.y, shiftAt);
      S.w *= smooth(0, 1, G.fade);
      cur = null;
    }
  }
  G.arm = arm; G.free = free;
  G.brush = fresh ? brush : clamp(brush, G.brush - dt / 0.15, G.brush + dt / 0.12);
  A.lx = lx; A.ly = ly;
  shapeBody(G.shape, A, m, S, dt, fresh);
}
