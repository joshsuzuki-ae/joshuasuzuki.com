// Blocks drawn for the picture alone, laid over those the simulation
// makes. Nothing here writes to simulation state.
//
//   linger  a lineman still beside his man after the throw keeps hold of
//           him a while longer, each pair letting go in its own time
//   carry   a pair held at the handoff of an RPO whose line fired out
//           stays together while the two are still together
//   late    pairs clear of a tackle let go one after another as it begins
//
// `step(s, locked, host)` edits `locked` ({ a, b, run }) in place and adds
// entries with `cover` set. One instance follows one play.
import { LINERS, blocksOf, under, runRecord, tackling, tackleAt, fitOf, lateOf, measured, sinceOf } from "../runblock/read.js";
import { gap, pace, slip, soon, parting, driven, firesOut, lot, calledScreen, leads, screenRep } from "./read.js";
import { clamp, wrap } from "../math.js";
import { drawnDx, drawnDy } from "../drive/sway.js";

const DT = 1 / 60;
export const COVER = {
  // Seconds after the release that the simulation lets every pair go.
  shed: 0.7,
  // Seconds past that a pair holds on, from the first to let go to the last.
  linger: [0.4, 2.0],
  // And how much longer two still standing together go on, the first none.
  stay: [0, 0.8],
  // Yards apart at which a held pair is given up.
  apart: 1.45,
  // Yards a second at which it is given up: either man moving, the two
  // drawing apart, and the defender going backward. The last pair to let
  // go waits a little longer than the first, never past `fast`.
  go: [1.1, 2.5], fast: 2.5, pull: [0.8, 2.0], back: [0.7, 1.8],
  // Yards the two may travel together while held.
  travel: 1.2,
  // The most either body is drawn off its spot, and the spacing kept.
  leash: 0.3, fit: 1.0,
  // Yards from the carrier within which a defender is left to make his play.
  clear: 2.0,
  // Seconds over which pairs still held when the tackle begins let go.
  late: 0.6,
  // Seconds after a pair on a run came apart within which it is not
  // begun again at a run.
  again: 1.2,
};
// How a pair let go after the throw hands its bodies back: sooner, and
// over longer, so that nobody is flung round.
export const LETGO = { wait: 0.06, dur: 0.7, out: { stiff: 3.8, maxLin: 3.5, maxV: 5 } };

// Eases the way out of director pair `o` as it ends.
export function letGo(s, o) {
  if (!measured(s) || tackling(s, o.b.id, s.t || 0)) return;
  const after = !!s.throwInfo && !s.run && (s.phase === "air" || s.phase === "yac") && !!o.b.rush && LINERS[o.a.pos] && !leads(s, o.a) && !(o.a.screenBlock && o.a.screenBlock.engaged);
  if (o.cover || after) o.c.ease(LETGO.dur, LETGO.wait, LETGO.out);
}

const hyp = (x, y) => Math.sqrt(x * x + y * y);
const TURNS = [0, 0.67, 0.33, 1, 0.5];
const keyOf = (a, b) => `${a.id}|${b.id}`;
const up = (p) => !!p && !(p.down > 0);

export function createCover() {
  const mine = new Map(); // key -> { a, b, why, t0, until, ax, A, B }
  const was = new Map(); // pairs held on the tick before: key -> { a, b, t0, why }
  const done = new Set(), barred = new Set();
  const used = new Set();
  let order = null, thrown = -1, last = false, dealt = 0, turn = 0;

  // Each pair's turn to let go, dealt across the pairs held at the throw.
  function deal(s) {
    const L = [...was.values()].map((w) => ({ k: keyOf(w.a, w.b), r: lot(s, w.a.id, "go") })).sort((p, q) => p.r - q.r);
    order = new Map();
    L.forEach((e, i) => order.set(e.k, L.length > 1 ? i / (L.length - 1) : 0.6));
  }

  // Where the ball is going or is.
  function focus(s) {
    if (s.phase === "yac") return s.byId[s.carrier] || null;
    if (s.phase === "air") return (s.ball && s.ball.target) || null;
    return null;
  }
  // Whether the defender is about to make a play on the ball.
  function makesPlay(s, d, F, r) {
    if (tackling(s, d.id, s.t || 0)) return true;
    const fit = s.runFit;
    if (fit && (fit.tackler === d.id || fit.misser === d.id) && (!F || gap(d, F) < 9)) return true;
    if (!F) return false;
    const g = gap(d, F);
    if (g < r) return true;
    const close = -parting(F, d);
    return g - Math.max(0, close) * 0.4 < r;
  }
  const claimed = (s, id, t) => {
    const L = blocksOf(s);
    for (let i = L.length - 1; i >= 0; i--) { const r = L[i]; if (r && (r.by === id || r.on === id) && under(r, t)) return r; }
    return null;
  };
  // Whether the record now holding `a` on `b` follows an earlier hold
  // of theirs that came apart.
  function regrab(s, a, b, t) {
    const r = claimed(s, a.id, t);
    if (!r || r.on !== b.id || r.kind !== "run") return false;
    const t0 = sinceOf(s, r), L = blocksOf(s);
    for (let i = 0; i < L.length; i++) {
      const q = L[i];
      if (q && q.by === a.id && q.on === b.id && q.t1 != null && q.t0 < t0 && t0 - q.t1 > 0.2 && t0 - q.t1 < COVER.again) return true;
    }
    return false;
  }

  function begin(s, a, b, why, until) {
    const dx = drawnDx(s, a, b), dy = drawnDy(s, a, b), g = hyp(dx, dy) || 1;
    const m = { a, b, why, t0: s.t, until, grip: 0.5, stay: 0, x0: (a.x + b.x) / 2, y0: (a.y + b.y) / 2, ax: Math.atan2(dy, dx), g: clamp(g, 0.8, 1.15), A: { x: 0, y: 0, vx: 0, vy: 0, yaw: 0 }, B: { x: 0, y: 0, vx: 0, vy: 0, yaw: 0 }, on: 0, ox: [0, 0, 0, 0] };
    mine.set(keyOf(a, b), m);
    return m;
  }
  const end = (k) => { mine.delete(k); done.add(k); };

  // Whether the two are moving as no pair held only for the picture
  // should: running, drawing apart, or one driving the other backward.
  // Each pair gives up at its own pace, so that they part in turn.
  function moving(m) {
    const { a, b } = m, u = m.grip, at = (r) => r[0] + (r[1] - r[0]) * u;
    const v = Math.max(pace(a), pace(b));
    if (v > Math.min(COVER.fast, at(COVER.go))) return true;
    if (parting(a, b) > at(COVER.pull)) return true;
    if (driven(a, b) > at(COVER.back)) return true;
    return hyp((a.x + b.x) / 2 - m.x0, (a.y + b.y) / 2 - m.y0) > COVER.travel * (0.6 + 0.4 * u);
  }

  // Whether a pair drawn for the picture may go on.
  function keeps(s, m, F) {
    const { a, b } = m, t = s.t;
    if (!up(a) || !up(b) || a.id === s.carrier) return false;
    if (t > m.until && !(m.stay && t < m.until + m.stay && gap(a, b) < 1.3 && slip(a, b) < 1)) return false;
    if (a.screenBlock && a.screenBlock.engaged) return false;
    if (m.why === "linger" && leads(s, a)) return false;
    const g = gap(a, b), most = COVER.apart + 0.15 * m.grip;
    if (g > most || soon(a, b, 0.25) > most + 0.15) return false;
    if (moving(m)) return false;
    if (makesPlay(s, b, F, s.phase === "air" ? 2.5 : COVER.clear)) return false;
    if (F && s.phase === "yac" && gap(a, F) < 1.6) return false;
    // One man gone through or round the other.
    if (g > 0.3 && Math.abs(wrap(Math.atan2(drawnDy(s, a, b), drawnDx(s, a, b)) - m.ax)) > 0.9) return false;
    return true;
  }

  // The spots the solver is given: the two drawn a little together, each
  // no further than `leash` off his own. Once let go they drift back.
  function spots(m, A, B, over = false) {
    if (over) {
      m.on = Math.max(0, m.on - DT / 0.5);
      m.A.x = A.x + m.ox[0] * m.on; m.A.y = A.y + m.ox[1] * m.on; m.A.vx = A.vx; m.A.vy = A.vy; m.A.yaw = A.yaw;
      m.B.x = B.x + m.ox[2] * m.on; m.B.y = B.y + m.ox[3] * m.on; m.B.vx = B.vx; m.B.vy = B.vy; m.B.yaw = B.yaw;
      return m;
    }
    const dx = B.x - A.x, dy = B.y - A.y, g = hyp(dx, dy);
    m.on = Math.min(1, m.on + DT / 0.3);
    let ax = m.ax;
    if (g > 0.4) ax += clamp(wrap(Math.atan2(dy, dx) - ax), -1.2 * DT, 1.2 * DT);
    m.ax = ax;
    const want = Math.min(Math.max(g, 0.75), Math.max(m.g, COVER.fit)), ux = Math.cos(ax), uy = Math.sin(ax);
    // The blocker gives more of the way than the defender.
    const mx = A.x + dx * 0.62, my = A.y + dy * 0.62;
    const vx = A.vx + (B.vx - A.vx) * 0.62, vy = A.vy + (B.vy - A.vy) * 0.62;
    const put = (o, P, sgn, i) => {
      let ox = mx + ux * want * 0.5 * sgn - P.x, oy = my + uy * want * 0.5 * sgn - P.y;
      const l = hyp(ox, oy), most = COVER.leash * (sgn > 0 ? 0.6 : 1);
      if (l > most) { ox *= most / l; oy *= most / l; }
      m.ox[i] = ox; m.ox[i + 1] = oy;
      o.x = P.x + ox * m.on; o.y = P.y + oy * m.on;
      o.vx = P.vx + (vx - P.vx) * m.on; o.vy = P.vy + (vy - P.vy) * m.on; o.yaw = P.yaw;
    };
    put(m.A, A, -1, 0); put(m.B, B, 1, 2);
    return m;
  }

  function step(s, locked, host) {
    if (!measured(s) || !s.byId || !Array.isArray(s.blocks)) return locked;
    const t = s.t || 0, ph = s.phase;
    if (ph !== "live" && ph !== "air" && ph !== "yac") { mine.clear(); was.clear(); return locked; }
    const S = calledScreen(s), out = firesOut(s), over = !!tackleAt(s, t);
    const ti = s.throwInfo, after = (ph === "air" || ph === "yac") && !!ti && !s.run;
    const F = focus(s);
    if (after && thrown < 0) { thrown = Number.isFinite(ti.t) ? ti.t : t; deal(s); }
    const since = after ? t - thrown : -1;

    // Protection on a called screen that no rep should take up.
    if (S && ph === "live") for (let i = locked.length - 1; i >= 0; i--) {
      const { a, b } = locked[i], k = keyOf(a, b);
      if (was.has(k) || (a.screenBlock && a.screenBlock.engaged) || !b.rush) continue;
      if (barred.has(k) || !screenRep(s, a, b)) { barred.add(k); locked.splice(i, 1); }
    }

    // After the throw the simulation's own marks say little: every pair
    // held then is this module's to keep or let go.
    if (after) for (let i = locked.length - 1; i >= 0; i--) {
      const { a, b } = locked[i], k = keyOf(a, b);
      if ((a.screenBlock && a.screenBlock.engaged === b.id) || !b.rush) continue;
      const r = claimed(s, a.id, t);
      if (r && r.on === b.id && runRecord(s, r) && !out) continue;
      if (done.has(k) || mine.has(k)) { locked.splice(i, 1); continue; }
      // After the catch the marks stay on men the simulation has let go.
      if (ph !== "yac" || (r && r.on === b.id)) continue;
      if (!was.has(k) && since > 0.1) locked.splice(i, 1);
      else if (since >= COVER.shed - 0.02) locked.splice(i, 1);
    }
    // On a run, a man who has just come off his blocker is not grabbed
    // again at full stride.
    if (ph === "yac" && s.run && fitOf(s)) for (let i = locked.length - 1; i >= 0; i--) {
      const { a, b } = locked[i], k = keyOf(a, b);
      if (was.has(k)) continue;
      if (barred.has(k) || (Math.max(pace(a), pace(b)) > 3 && regrab(s, a, b, t))) { barred.add(k); locked.splice(i, 1); }
    }
    // A pair the simulation takes up for real is its own again.
    used.clear();
    for (const { a, b } of locked) { used.add(a.id); used.add(b.id); }

    // As the tackle begins the simulation lets every pair go at once.
    // Those clear of it let go one after another.
    if (over) {
      const clear = (a, b) => !used.has(a.id) && !used.has(b.id) && !!LINERS[a.pos] && !tackling(s, b.id, t) && !(host.taken && (host.taken(a.id) || host.taken(b.id)));
      if (!last) { last = true; dealt = 0; turn = Math.floor(lot(s, "late", "go") * 3); }
      for (const [k, w] of was) {
        const { a, b } = w;
        let m = mine.get(k);
        if ((m && m.late) || (!m && w.why) || !clear(a, b)) continue;
        if (!m) m = begin(s, a, b, "late", t);
        m.late = t + 0.05 + COVER.late * TURNS[(turn + dealt++) % TURNS.length]; m.grip = 1;
      }
    }
    // Pairs that ended on this tick and may be kept.
    if (!over) for (const [k, w] of was) {
      if (mine.has(k) || done.has(k) || used.has(w.a.id) || used.has(w.b.id)) continue;
      const { a, b } = w;
      if (w.why || !(LINERS[a.pos] || a.pos === "RB") || leads(s, a) || (a.screenBlock && a.screenBlock.engaged)) continue;
      let m = null;
      if (after && b.rush && t - w.t0 > 0.2 && since > 0.3) {
        const u = order.has(k) ? order.get(k) : lot(s, a.id, "go");
        const [lo, hi] = COVER.linger;
        m = begin(s, a, b, "linger", Math.max(t, thrown + COVER.shed) + lo + (hi - lo) * u);
        m.grip = u;
        m.stay = COVER.stay[0] + (COVER.stay[1] - COVER.stay[0]) * u;
      } else if (out && ph === "yac" && s.run) {
        const late = lateOf(fitOf(s)) || s.yacStart || t;
        if (t - late < 0.4) { const u = lot(s, a.id, "carry"); m = begin(s, a, b, "carry", t + 0.5 + 0.9 * u); m.grip = u; }
      }
      if (m && !keeps(s, m, F)) end(k);
    }

    for (const [k, m] of mine) {
      if (used.has(m.a.id) || used.has(m.b.id)) {
        const same = locked.some((q) => q.a === m.a && q.b === m.b);
        if (same) { mine.delete(k); continue; }
        end(k); continue;
      }
      if (over ? !(t < m.late) || !up(m.a) || !up(m.b) || tackling(s, m.b.id, t) || (host.taken && (host.taken(m.a.id) || host.taken(m.b.id))) || gap(m.a, m.b) > COVER.apart + 0.2 || moving(m) : !keeps(s, m, F)) { end(k); continue; }
      used.add(m.a.id); used.add(m.b.id);
      locked.push({ a: m.a, b: m.b, run: true, cover: m });
    }

    was.clear();
    for (const q of locked) {
      const k = keyOf(q.a, q.b), w = host.age ? host.age(k) : 0;
      was.set(k, { a: q.a, b: q.b, t0: t - w, why: q.cover ? q.cover.why : "" });
    }
    return locked;
  }

  return {
    step, spots,
    reset() { mine.clear(); was.clear(); done.clear(); barred.clear(); order = null; thrown = -1; last = false; },
  };
}
