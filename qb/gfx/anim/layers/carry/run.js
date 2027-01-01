// How a ball carrier runs: upright in the open, patient and lower pressing
// the hole, and the cuts, jukes and spins he makes on the way.
import { clamp, lerp, wrap, smooth, damp } from "../../locomotion/math.js";
import { createKin, trackKin, tackleAt, meshOf, blockAt, measured } from "../../sim-read.js";
import { tapedPath, pathAt, createWatch, resetWatch, watchPath } from "./path.js";
import { createKey, keyAt, startOf, endOf } from "./moves.js";
import { createSteps, planSteps, stepFeet } from "./feet.js";
import { createShape, createAsk, shapeBody } from "./body.js";

const D = Math.PI / 180;
export const OPEN = 18 * D, PRESS = 26 * D, COVERED = 29 * D;
const LEAD = 0.22; // seconds from a recorded move's start to its plant
const TIED = new Set(["block", "set", "help", "chip"]);
const sp = () => ({ x: 0, y: 0, h: 0, v: 0 });
const P0 = sp(), P1 = sp();

export function createRun() {
  return {
    w: 0, seen: false, head: 0, press: 0, crowd: 0, fwd: OPEN, side: 0, hip: 0.9,
    kin: createKin(), watch: createWatch(), shape: createShape(), ask: createAsk(), key: createKey(), key2: createKey(), steps: createSteps(),
    // The move under way.
    act: "", dir: 1, t0: 0, rate: 1, h0: 0, h1: 0, gain: 1, slide: 1, fade: 1, quit: false, u: 0, foe: null, src: null, done: -9, doneSrc: null,
    path: null, missed: null, missedT: -9, near: null, nearD: 99, nearOff: 0, arm: 0, brush: 0, brushAt: 0, free: 0, stiffBy: null, fell: null, crowdNow: 0, enter: 1, spun: 0, back: 0,
  };
}
export function resetRun(G) {
  G.w = 0; G.seen = false; G.act = ""; G.src = G.doneSrc = null; G.done = -9; G.missed = null; G.missedT = -9; G.foe = null;
  G.steps.on = false; G.shape.seen = false; G.kin.seen = false; G.arm = G.brush = G.free = 0; G.stiffBy = null; G.press = G.crowd = 0; G.quit = false; G.fade = 1;
  resetWatch(G.watch);
}

const hash = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x); };
const nowOf = (F) => F.play.t + ((F.ctx && F.ctx.lead) || 0);

// Whether the back is still in the exchange.
export function inMesh(s, id) {
  const M = meshOf(s);
  if (!M || (M.rb != null && M.rb !== id)) return false;
  const end = Number.isFinite(M.t1) ? M.t1 : M.t;
  return s.t < end;
}
export function tackled(s, id) {
  const T = tackleAt(s);
  return !!T && (T.carrier == null || T.carrier === id);
}
export const isRun = (s, m) => m.it.p !== s.qb && s.phase === "yac" && (!!s.run || !!meshOf(s) || (!s.throwInfo && !s.catchFrom));

export function tiedUp(it, m, F) {
  if (it.pose && it.pose.engaged) return true;
  const s = F.play;
  if (s && s.blocks && s.blocks.length) { const b = blockAt(s, it.p.id, s.t); if (b && b.on === it.p.id) return true; }
  const o = F.last(it.p.id);
  return !!o && o.owned > 0 && !!o.took && TIED.has(o.took.kind) && o.took.partner !== m.id;
}
const downed = (it) => it.p.down > 0 || (it.pose && it.pose.kind === "down");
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

// The recorded move of `id` that matters at `t`.
function recorded(s, id, t) {
  const L = s.moves;
  if (!L || !L.length) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (!r || r.id !== id || !Number.isFinite(r.t0) || t < r.t0) continue;
    const end = Number.isFinite(r.t1) && r.t1 > r.t0 ? r.t1 : r.t0 + 0.6;
    if (t <= end + 0.5) return r;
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
  return t0 + clamp(err / st.freq, -0.04, 0.1);
}

function begin(G, m, kind, side, t0, rate, h0, h1, gain, slide, t, snap) {
  const f = m.frame, rig = m.sk.rig, S = G.steps;
  G.act = kind; G.dir = side; G.t0 = t0; G.rate = rate; G.h0 = h0; G.h1 = h1; G.gain = gain; G.slide = slide; G.fade = 1; G.quit = false;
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

function choose(G, m, F, t, dt, snap, run, since) {
  const s = F.play, id = m.id, I = m.intent, k = Math.sqrt(F.scale || 1), qb = m.it.p === s.qb;
  const turned = G.path ? 0 : watchPath(G.watch, I.vx, I.vy, dt);

  // What the simulation recorded comes first.
  const r = recorded(s, id, t);
  G.stiffBy = null;
  if (r) {
    if (r.kind === "stiff") { if (!Number.isFinite(r.t1) ? t < r.t0 + 0.5 : t <= r.t1) G.stiffBy = r; }
    else {
      const kind = kindOf(r.kind);
      if (kind && r !== G.src && r !== G.doneSrc) {
        const len = Number.isFinite(r.t1) && r.t1 > r.t0 ? r.t1 - r.t0 : 0;
        const rate = len ? clamp((kind === "spin" ? 0.6 : 0.64) / len, 0.75, 1.3) : 1;
        const t0 = r.t0 + (kind === "spin" ? 0.1 : kind === "jump" ? 0.32 : LEAD) / rate;
        const side = r.side < 0 ? -1 : 1;
        if ((t - t0) * rate < endOf(kind) - 0.15) {
          headings(G, t0, side, 0.8);
          const real = Math.abs(wrap(P1.h - P0.h));
          begin(G, m, kind, side, inStep(m, kind, side, t0, t, snap), rate, P0.h, P1.h, 1, kind === "cut" ? 1 : lerp(1.3, 0.8, smooth(0.3, 0.8, real)), t, snap);
          G.src = r; G.foe = G.near && G.nearD < 4 ? G.near.p.id : null;
          return;
        }
        G.doneSrc = r;
      }
    }
  }
  if (G.act || t - G.done < 0.25) return;
  // Recorded moves of this carrier stand in for guessed ones.
  if (r && kindOf(r.kind)) return;

  // A tackler beaten.
  let miss = null, mt = t, msrc = null;
  if (s.misses && s.misses.length) {
    const q = missedBy(s, id, t);
    if (q && q !== G.missed) { msrc = q; mt = q.t0; miss = itemOf(F, q.id); if (!miss) G.missed = q; }
  } else if (G.fell && G.fell.p.id !== G.missed && !(measured(s) && s.misses)) {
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
        G.foe = miss.p.id; G.src = msrc;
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
      cut = c; break;
    }
    if (!cut) return;
    turn = cut.turn; t0 = cut.t; h0 = cut.h0; h1 = cut.h1;
  } else {
    if (!turned) return;
    turn = turned; t0 = t + 0.16; h0 = G.watch.h0; h1 = h0 + turn;
  }
  const at = t0 - (t - since);
  if (at < (run ? 0.35 : 0.55)) { if (cut) G.doneSrc = cut; return; }
  const side = turn > 0 ? 1 : -1, y = (cut ? pathAt(G.path, t0, P0).y : m.frame.y) - (s.los || 0);
  const roll = hash(m.seed, Math.round(t0 * 3));
  const foe = G.near && G.nearD < (cut ? 4.5 : 3.5) * k && Math.abs(G.nearOff) < 1.4 && G.nearOff * side < 0.5 ? G.near : null;
  let kind = "cut";
  if (foe && (!run || y > 4)) kind = "juke";
  else if (run && y < 2 && cut && roll < 0.15 && (t < t0 - 0.3 || snap)) kind = "jump";
  if (cut && !snap && t < t0 + startOf(kind)) return;
  const gain = clamp((Math.abs(turn) - 0.2) / 0.6, 0.5, 1);
  begin(G, m, kind, side, cut ? t0 : inStep(m, kind, side, t0, t, snap), 1, h0, h1, gain, kind === "juke" ? 0.7 : 1, t, snap);
  G.src = cut; G.foe = foe && kind === "juke" ? foe.p.id : null;
}

// Steps his running body. `on` says whether it is his to shape.
// cover, stiff, side: his answer to the nearest tackler.
export function stepRun(G, m, F, dt, snap, on, cover, stiff, side) {
  const s = F.play, I = m.intent, f = m.frame, t = nowOf(F);
  const hit = !snap && m.owned > 0 && !m.over;
  if (snap) { resetRun(G); G.w = on ? 1 : 0; }
  else if (on) G.w = Math.min(1, G.w + dt / 0.25);
  // Under a tackle the pose beneath holds while the tackle takes over.
  else if (!(hit && m.keeps && m.owned < 1)) G.w = Math.max(0, G.w - dt / (I.down ? 0.2 : 0.3));
  if (hit && m.owned >= 1) G.w = 0;
  if (G.w <= 0) { if (G.seen) resetRun(G); return; }
  const fresh = snap || !G.seen;
  G.seen = true;

  const v = I.speed, run = isRun(s, m), A = G.ask;
  const since = s.phase === "yac" && Number.isFinite(s.yacStart) ? t - s.yacStart : 9;
  if (v > 1) { const h = Math.atan2(I.vy, I.vx); G.head = fresh ? h : G.head + wrap(h - G.head) * damp(0.04, dt); }
  else if (fresh) G.head = f.face;
  G.path = F.tape ? tapedPath(F.tape, s, m.id) : null;
  trackKin(G.kin, m.it.p, s, I.vx, I.vy, dt, fresh, F.ctx);
  if (fresh && G.path) {
    const a = pathAt(G.path, t - 0.1, P0), va = a.v, ha = a.h, b = pathAt(G.path, t + 0.1, P1);
    G.kin.accel = (b.v - va) / 0.2; G.kin.lat = (wrap(b.h - ha) / 0.2) * v;
  }
  survey(G, m, F, G.head);

  // Pressing the hole: behind the line on a run, easing off through it.
  const y = f.y - (Number.isFinite(s.los) ? s.los : -99);
  const press = run ? 1 - smooth(-1, 2.5, y) : 0;
  G.press = fresh ? press : G.press + (press - G.press) * damp(0.15, dt);
  G.crowd = fresh ? G.crowdNow : G.crowd + (G.crowdNow - G.crowd) * damp(0.15, dt);

  const going = smooth(1.5, 4, v);
  const drive = clamp(G.kin.accel, -4, 8);
  let fwd = lerp(OPEN, PRESS, G.press) + 3 * D * G.crowd * (1 - G.press) + clamp(drive * 0.6, -3, 4) * D * (1 - 0.7 * G.press);
  fwd = lerp(fwd, Math.max(fwd, COVERED), cover);
  fwd = lerp(6 * D, fwd, going);
  const most = lerp(10, 13, G.press) * D;
  let lat = clamp(Math.atan2(G.kin.lat, 10.7) * 0.45, -most, most) * going;
  lat += (cover * (0.08 + 0.05 * side) - stiff * 0.14);
  let hip = lerp(0.9, 0.88, G.press) - 0.03 * cover - 0.01 * G.crowd;
  if (fresh) { G.fwd = fwd; G.side = lat; G.hip = hip; }
  else { const e = damp(0.08, dt); G.fwd += (fwd - G.fwd) * e; G.side += (lat - G.side) * damp(0.1, dt); G.hip += (hip - G.hip) * e; }

  // Moves.
  const able = on && !hit && I.legs && m.wL > 0.5;
  if (able) choose(G, m, F, t, dt, snap, run, since);
  else { G.stiffBy = null; if (G.act) G.quit = true; }

  const up = m.it.p.side === "D" ? -Math.PI / 2 : Math.PI / 2;
  let lx = Math.cos(G.head) * G.fwd - Math.sin(G.head) * G.side, ly = Math.sin(G.head) * G.fwd + Math.cos(G.head) * G.side;
  A.w = smooth(0, 1, G.w) * m.wL;
  A.hold = 0.75; A.hip = G.hip; A.hipW = 0.7 * going; A.lift = 0; A.dx = A.dy = 0; A.spin = 0; A.steady = 0.35;
  // Pressing on a diagonal, his shoulders stay nearer square to the line.
  const off = wrap(up - G.head);
  A.chest = G.head + clamp(off * 0.45, -0.4, 0.4) * (1 - smooth(1.3, 1.9, Math.abs(off)));
  A.chestW = G.press * going * 0.8;
  A.yaw = G.head; A.yawW = 0; A.look = 0;
  A.twist = cover * lerp(-0.3, -0.2, smooth(-0.5, 0.8, side)) + stiff * 0.18;

  let S = null, arm = 0, brush = 0, free = 0;
  if (G.act) {
    const u = (G.u = (t - G.t0) * G.rate), kind = G.act, end = endOf(kind);
    if (G.quit) G.fade = Math.max(0, G.fade - dt / (kind === "spin" ? 0.3 : 0.2));
    G.enter = Math.min(1, G.enter + dt / (kind === "spin" ? 0.25 : 0.2));
    if (u >= end || G.fade <= 0) finish(G, t);
    else {
      const K = keyAt(G.key, kind, u), e = smooth(0, 1, G.fade) * smooth(0, 1, G.enter), w = K.w * e;
      const sd = G.dir, turn = wrap(G.h1 - G.h0), amp = kind === "cut" ? lerp(0.65, 1.05, G.gain) : 1;
      // The frame the lean is keyed in comes round a little behind the cut.
      const fr = kind === "spin" ? G.h0 : G.h0 + turn * 0.8 * smooth(-0.05, 0.5, u);
      const c = Math.cos(fr), sn = Math.sin(fr);
      const kf = Math.max(K.fwd, kind === "cut" ? G.fwd * 0.85 : 0), ks = K.side * amp * sd;
      lx = lerp(lx, c * kf - sn * ks, w); ly = lerp(ly, sn * kf + c * ks, w);
      A.hold = lerp(0.5, 0.9, w);
      A.hip = lerp(A.hip, kind === "cut" ? lerp(0.86, K.hip, G.gain) : K.hip, w); A.hipW = lerp(A.hipW, 1, w);
      const sh = K.shift * G.slide * sd * f.k * e, c0 = Math.cos(G.h0), s0 = Math.sin(G.h0);
      A.dx = -s0 * sh; A.dy = c0 * sh;
      if (kind === "spin") {
        A.yaw = G.h0; A.yawW = w; A.chest = G.h0; A.chestW = w; A.twist *= 1 - w;
        // Given up partway, the turn unwinds the short way.
        if (G.fade >= 1) { A.spin = K.spin * sd * (G.enter < 1 ? smooth(0, 1, G.enter) : 1); G.spun = A.spin; G.back = wrap(A.spin); }
        else A.spin = G.spun - G.back * (1 - smooth(0, 1, G.fade));
        A.spin *= m.wL * smooth(0, 1, G.w);
        A.look = 0.5 * sd * Math.sin(Math.PI * clamp(u / 0.6, 0, 1));
        free = w;
      } else {
        // Hips come round through the plant and the drive.
        const hy = G.h0 + turn * (0.3 * smooth(-0.1, 0.18, u) + 0.7 * smooth(0.12, 0.5, u));
        A.yaw = hy; A.yawW = 0.7 * w;
        const base = lerp(0, wrap(A.chest - hy), A.chestW * (1 - smooth(-0.1, 0.3, u)));
        A.chest = hy + base; A.chestW = Math.max(A.chestW, 0.85 * w);
        A.twist = A.twist * (1 - w * (kind === "juke" ? 1 : 0.6)) + K.twist * sd * w * amp;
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
