// Drawn bodies on a snap whose bodies are solid in the simulation
// (sim/solid.js). The simulation keeps free men apart and steers them round
// each other, so they are drawn where it has them. What is left here is a
// small, smooth guard for the overlap a pose or a larger figure adds.
//
// Men in one block, a tackle or the exchange keep the spacing createApart
// (motion.js) has always given them. A renderer that poses bodies spaces
// free men, and men coming out of a block, on the finished poses
// (gfx/anim/solid-drawn.js).
//
// Everything is read off timestamped records, so a replay draws what live
// play drew.
import { isSolid, bulkOf, fightHelpAt } from "../sim/solid-read.js";
import { SOLID } from "../sim/solid.js";
import { onNewClock } from "../sim/play-clock.js";
import { CONCEPTS } from "../sim/offense.js";
import { scrambling } from "./free-animation.js";
import { createSteady } from "./solid-steady.js";
import { JET, jetMan, jetBend } from "./solid-jet.js";

export const GUARD = {
  on: true,
  fit: 0.8, // share of the simulation's touching distance kept between roots
  grow: 0.8, // how much of a larger figure's extra size that distance takes on
  most: 0.2, // furthest one man is moved, in yards
  alone: 1.5, // times that when the other man cannot give
  ahead: 0.14, // seconds ahead a closing pair is judged
  tail: 0.3, // seconds after a block ends that its two men keep its spacing
  mesh: 0.5,  // seconds either side of the exchange kept as it was
  contest: 0.6, // seconds after the catch that the men at it are left to the catch
  near: 2.2, // yards from where the ball comes down that count as going for it
  gain: 12, // how quickly the offset closes on what is wanted, per second
  out: 1.8, // yards a second out at most
  back: 1.0, // and back
  accel: 14, // yards a second each second
};

// Whether this snap is drawn on the simulation's own spots.
export const solidDrawn = (s) => GUARD.on && isSolid(s) && s.phase !== "presnap";
// Whether the snap about to be taken will have solid bodies.
export const solidAhead = (s) => GUARD.on && !!s && SOLID.on && (isSolid(s) || (s.physics === undefined && !!s.dropKey && onNewClock(s.dropKey, s.playDef || CONCEPTS[s.concept])));

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hyp = (x, y) => Math.sqrt(x * x + y * y);
const within = (r, t, after) => t >= r.t0 - 1e-6 && (r.t1 == null || t <= r.t1 + after);

// What holds a man.
const FREE = 0, BLOCK = 1, SHED = 2, TACKLE = 3;

const makeMan = () => ({ it: null, id: "", i: 0, hold: FREE, mate: null, mate2: null, give: 1, mass: 100, r: 0.3, x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, cap: 0, catching: false, down: false, qb: false, eyes: false });

// Adds a push without doubling what another pair already asked for.
function join(m, px, py) {
  const n = hyp(px, py);
  if (n < 1e-5) return;
  const have = (m.gx * px + m.gy * py) / n;
  if (have < n) { const a = (n - Math.max(0, have)) / n; m.gx += px * a; m.gy += py * a; }
}

function tie(m, hold, mate) {
  if (hold > m.hold) m.hold = hold;
  if (mate == null || m.mate === mate) return;
  if (m.mate == null) m.mate = mate;
  else m.mate2 = mate;
}

// `posed`: the renderer spaces free men on their finished poses.
export function createGuard(posed = false) {
  const men = [], byId = new Map(), steady = createSteady();
  let s = null, t = 0, eyes = null, n = 0, meshA = null, meshB = null, under = false, runner = false, jet = null, ahead0 = 0;

  const manAt = (id) => (id == null ? undefined : byId.get(id));
  const pair = (a, b, hold) => {
    const A = manAt(a), B = manAt(b);
    if (A) tie(A, hold, b);
    if (B) tie(B, hold, a);
  };

  // Whether these two keep the spacing they always had.
  function kept(a, b) {
    const A = a.guard, B = b.guard;
    // He bends behind the quarterback himself (solid-jet.js).
    if (jet !== null && ((A.qb && B.id === jet) || (B.qb && A.id === jet))) return false;
    if (posed) {
      if (meshA !== null && ((A.id === meshA && B.id === meshB) || (A.id === meshB && B.id === meshA))) return true;
      if (under && (A.qb || B.qb) && A.it.p.side === B.it.p.side) return true;
      // Only two men held in contact keep it; the rest is spaced once posed.
      return A.hold !== FREE && B.hold !== FREE;
    }
    if (A.hold !== FREE && B.hold !== FREE) return true;
    if (under && (A.qb || B.qb) && A.it.p.side === B.it.p.side) return true;
    if (meshA !== null && ((A.id === meshA && B.id === meshB) || (A.id === meshB && B.id === meshA))) return true;
    return A.mate === B.id || A.mate2 === B.id || B.mate === A.id || B.mate2 === A.id;
  }

  function read(list) {
    n = list.length;
    byId.clear();
    const qb = s.qb, qid = qb ? qb.id : null;
    const body = s.qbBody;
    runner = !!qb && s.phase === "live" && !s.carrier && (body && Number.isFinite(body.since) ? t >= body.since - 1e-6 : scrambling(s) || !!s.qbRunner);
    for (let i = 0; i < n; i++) {
      const it = list[i], p = it.p, q = it.pose, m = men[i] || (men[i] = makeMan()), B = bulkOf(p);
      m.it = it; m.id = p.id; m.i = i; it.guard = m;
      m.hold = FREE; m.mate = m.mate2 = null; m.give = 1; m.mass = B.mass; m.r = B.r;
      m.gx = m.gy = 0; m.cap = 0; m.catching = false;
      m.qb = p.id === qid; m.eyes = !!it.fixed || (eyes != null && p.id === eyes);
      m.down = p.down > 0 && !(q && q.beaten);
      m.vx = p.vx || 0; m.vy = p.vy || 0;
      if (it.swayV) { m.vx += it.swayV[0]; m.vy += it.swayV[1]; }
      byId.set(p.id, m);
    }
    const L = s.blocks, tail = posed ? 0 : GUARD.tail;
    if (L) for (let i = L.length - 1; i >= 0; i--) { const r = L[i]; if (within(r, t, tail)) pair(r.by, r.on, BLOCK); }
    const F = s.fights;
    if (F) for (let i = F.length - 1; i >= 0; i--) {
      const f = F[i];
      if (!within(f, t, tail)) continue;
      pair(f.by, f.on, BLOCK);
      const h = fightHelpAt(f, t);
      if (h != null) pair(h, f.on, BLOCK);
    }
    for (let i = 0; i < n; i++) {
      const m = men[i], p = m.it.p, q = m.it.pose;
      if (!L && p.rush && p.rush.phase === "engaged" && p.rush.blockerId) pair(p.rush.blockerId, p.id, BLOCK);
      if (q) {
        if (q.handTarget && q.handTarget.role !== "sackReach") pair(m.id, q.handTarget.id, BLOCK);
        else if (q.engaged) tie(m, BLOCK, null);
        if (!posed) {
          if (q.freed) { if (q.freed.by || q.freed.yields < 1) pair(m.id, q.freed.beat, SHED); }
          if (q.airFree) pair(m.id, q.airBeat || (p.rush && p.rush.blockerId), SHED);
          if (q.beaten || q.gives) pair(m.id, typeof q.beaten === "string" ? q.beaten : null, SHED);
        }
      }
    }
    const T = s.tackle;
    if (T && typeof T === "object" && t >= T.t0 - 1e-6) {
      pair(T.carrier, T.by, TACKLE);
      const H = T.helpers;
      if (H) for (let i = 0; i < H.length; i++) if (t >= H[i].t - 1e-6) pair(T.carrier, H[i].id, TACKLE);
    }
    // The exchange.
    meshA = meshB = null;
    // Under center he stands close behind the line at the snap.
    under = t < 0.5 && !!s.clock && s.clock.kind === "center";
    jet = t < JET.gone && !(eyes != null && eyes === qid) ? jetMan(s) : null;
    const M = s.mesh, d = s.drop;
    if (qid !== null) {
      if (M && typeof M === "object" && M.rb != null && Number.isFinite(M.t)) {
        const from = Math.min(M.t0 ?? M.t, M.reach ?? M.t) - GUARD.mesh, to = (M.t1 ?? M.t) + GUARD.mesh;
        if ((t >= from && t <= to) || (M.kind !== "fake" && s.phase === "live" && (t <= to || M.given === null))) { meshA = qid; meshB = M.rb; }
      } else if (d && (d.mesh || d.run || d.shovel) && s.phase === "live") {
        for (let i = 0; i < n; i++) { const k = men[i].it.p.routeKey; if (k === "mesh" || k === "shovel") { meshA = qid; meshB = men[i].id; break; } }
      }
      if (d && d.shovel && s.phase === "live" && t <= d.shovel + GUARD.mesh) for (let i = 0; i < n; i++) if (men[i].it.p.routeKey === "shovel") { meshA = qid; meshB = men[i].id; }
    }
    if (posed) return;
    // The catch.
    const ti = s.throwInfo, b = s.ball;
    if (ti && ti.targetId != null && b && s.phase !== "live" && t >= ti.t - 1e-6) {
      const since = t - (ti.t + (b.T || 0)), air = s.phase === "air";
      if (air || since < GUARD.contest || (s.phase === "dead" && !s.carrier)) {
        const R = manAt(ti.targetId);
        if (R) { R.catching = true; if (air) R.give = 0; }
        const at = b.target;
        if (at && since > -0.8) for (let i = 0; i < n; i++) {
          const m = men[i];
          if (m.it.p.side === "D" && m.hold === FREE && hyp(m.it.x - at.x, m.it.y - at.y) < GUARD.near) m.catching = true;
        }
      }
    }
    const K = s.reaches;
    if (K) for (let i = K.length - 1; i >= 0; i--) {
      const r = K[i];
      if (!within(r, t, GUARD.contest)) continue;
      const m = manAt(r.id);
      if (!m) continue;
      if (r.kind === "contest") {
        m.catching = true;
        const w = manAt(r.with ?? (ti && ti.targetId));
        if (w) w.catching = true;
      }
      // His hand has to meet the ball where the simulation has it.
      if (t <= r.t) m.give = Math.min(m.give, r.kind === "contest" ? 0.5 : 0);
    }
    const touch = s.ballTouch;
    if (touch && t >= touch.t - 1e-6 && t <= touch.t + GUARD.contest && !touch.lane) {
      const a = manAt(touch.by), w = manAt(touch.with);
      if (a) a.catching = true;
      if (w) w.catching = true;
    }
    for (let i = 0; i < n; i++) {
      const m = men[i];
      if (m.eyes || m.hold !== FREE || (m.qb && runner)) m.give = 0;
      else if (m.id === s.carrier) m.give = Math.min(m.give, 0.5);
      else if (m.qb && s.phase === "live") m.give = Math.min(m.give, 0.3);
    }
  }

  // Whether some other part of the picture keeps these two apart.
  function left(A, B) {
    if (A.down || B.down || (A.give <= 0 && B.give <= 0)) return true;
    if (jet !== null && ((A.qb && B.id === jet) || (B.qb && A.id === jet))) return true;
    return kept(A.it, B.it);
  }

  // Whose jolts are eased (solid-steady.js): free men's, but not the
  // quarterback's, the exchange's or a catch's.
  const eases = (it) => {
    const m = it.guard;
    if (!m || m.eyes || m.qb || m.id === meshB || t < 0.1) return false;
    if (s.phase === "dead") return !!s.incompleteTail;
    if (m.hold !== FREE) return false;
    const ti = s.throwInfo, b = s.ball;
    if (ti && b && s.phase !== "live" && t >= ti.t - 1e-6) {
      const since = t - (ti.t + (b.T || 0));
      if (since > -0.5 && since < 0.3 && (m.id === ti.targetId || (b.target && hyp(it.x - b.target.x, it.y - b.target.y) < GUARD.near))) return false;
    }
    return true;
  };

  return {
    // Once a frame before `begin`.
    frame(play, lead = 0, who = null) { s = play || null; ahead0 = lead || 0; t = play ? (play.t || 0) + ahead0 : 0; eyes = who ?? null; },
    get on() { return solidDrawn(s); },
    // Whether men coming out of a block are spaced here.
    get sheds() { return !(posed && solidDrawn(s)); },
    kept,
    // Reads who is tied to whom. Call before spacing the kept pairs.
    begin(list) { read(list); },
    // Moves free men off whoever crowds them, after the kept pairs are
    // spaced. `off` holds last frame's offsets.
    space(scale, off) {
      if (posed) return;
      const G = GUARD, grow = 1 + G.grow * (Math.max(1, scale) - 1), reach = 1.6 * grow + 1.2;
      for (let i = 0; i < n; i++) { const m = men[i]; m.x = m.it.x; m.y = m.it.y; }
      for (let i = 0; i < n; i++) {
        const A = men[i];
        if (A.down) continue;
        for (let j = i + 1; j < n; j++) {
          const B = men[j];
          const rx = B.x - A.x, ry = B.y - A.y;
          if (rx > reach || rx < -reach || ry > reach || ry < -reach || left(A, B)) continue;
          const base = A.r + B.r, want = base * G.fit * grow;
          const dx = rx, dy = ry, d = hyp(dx, dy);
          // Where they will be nearest in a moment.
          const wx = B.vx - A.vx, wy = B.vy - A.vy, w2 = wx * wx + wy * wy;
          let cx = dx, cy = dy, cd = d, share = 1;
          if (w2 > 1) {
            const h = clamp(-(dx * wx + dy * wy) / w2, 0, G.ahead);
            if (h > 0) {
              const e = hyp(dx + wx * h, dy + wy * h);
              if (e < d) { cx = dx + wx * h; cy = dy + wy * h; cd = e; share = 1 - 0.5 * (h / G.ahead); }
            }
          }
          const now = Math.max(0, want - d), soon = Math.max(0, want - cd) * share;
          const need = Math.max(now, soon);
          if (need <= 1e-4) continue;
          // The way out. Closing fast, across the way they close, on the
          // side they were already parting to.
          let nx = d > 1e-3 ? dx / d : 0, ny = d > 1e-3 ? dy / d : 0;
          const oa = off.get(A.id), ob = off.get(B.id);
          const px = (ob ? ob[0] : 0) - (oa ? oa[0] : 0), py = (ob ? ob[1] : 0) - (oa ? oa[1] : 0), pl = hyp(px, py);
          if (w2 > 1) {
            const w = Math.sqrt(w2), fx = wx / w, fy = wy / w;
            // B's offset across the way B comes at A.
            let lat = -cx * fy + cy * fx;
            const held = -px * fy + py * fx;
            if (Math.abs(held) > 0.04 && Math.abs(lat) < 0.5 * want) lat = held;
            const side = Math.abs(lat) > 1e-3 ? Math.sign(lat) : A.id < B.id ? 1 : -1;
            const k = smooth(1, 4, w);
            nx += (-fy * side - nx) * k; ny += (fx * side - ny) * k;
          } else if (pl > 0.03) {
            const k = 1 - smooth(0.1, 0.5 * want, d);
            nx += ((px / pl) * 2) * k; ny += ((py / pl) * 2) * k;
          }
          let l = hyp(nx, ny);
          if (l < 1e-3) { const r = hyp(rx, ry); if (r > 1e-3) { nx = rx / r; ny = ry / r; } else { nx = 1; ny = 0; } l = 1; }
          nx /= l; ny /= l;
          const wa = A.give * B.mass, wb = B.give * A.mass, sa = wa / (wa + wb);
          const extra = (base * (grow - 1)) / 2;
          const capA = G.most * (B.give <= 0 ? G.alone : 1) + extra * (B.give <= 0 ? 2 : 1);
          const capB = G.most * (A.give <= 0 ? G.alone : 1) + extra * (A.give <= 0 ? 2 : 1);
          if (sa > 0) { join(A, -nx * need * sa, -ny * need * sa); A.cap = Math.max(A.cap, capA); }
          if (sa < 1) { join(B, nx * need * (1 - sa), ny * need * (1 - sa)); B.cap = Math.max(B.cap, capB); }
        }
      }
      for (let i = 0; i < n; i++) {
        const m = men[i];
        if (!m.cap) continue;
        const l = hyp(m.gx, m.gy), k = l > m.cap ? m.cap / l : 1;
        m.it.x += m.gx * k; m.it.y += m.gy * k;
      }
    },
    // Whether this man's offset is eased by `follow`.
    eases(it) { const m = it.guard; return !!m && m.hold === FREE && m.id !== meshB && m.id !== meshA && !(under && m.qb); },
    // Eases sudden changes of pace, once everyone is placed, and bends a
    // man in jet motion behind the quarterback.
    steady(list, scale, dt, cut) {
      if (posed) steady.update(list, scale, dt, cut, eases, s.phase !== "dead");
      if (posed || jet === null) return;
      const m = manAt(jet), o = m && jetBend(s, m.it.p, t, ahead0, scale);
      if (!o) return;
      m.it.x += o.dx; m.it.y += o.dy; m.it.bendV = [o.vx, o.vy];
    },
    reset: steady.reset,
    end() { for (let i = 0; i < n; i++) { men[i].it.guard = null; men[i].it = null; } byId.clear(); n = 0; },
  };
}

// Eases offset `o` toward (wx, wy), gathering and shedding speed `v`
// ([x, y] yards a second, or undefined) gently.
export function follow(o, v, wx, wy, dt, scale = 1) {
  if (!(dt > 0)) return;
  const G = GUARD, k = Math.max(1, scale);
  let vx = v ? v[0] : 0, vy = v ? v[1] : 0;
  if (!wx && !wy && !o[0] && !o[1]) return;
  const steps = Math.max(1, Math.ceil(dt * 60 - 1e-6)), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const ex = wx - o[0], ey = wy - o[1];
    let tx = ex * G.gain, ty = ey * G.gain;
    const sp = hyp(tx, ty), top = (hyp(wx, wy) > hyp(o[0], o[1]) ? G.out : G.back) * k;
    if (sp > top) { tx *= top / sp; ty *= top / sp; }
    let ax = tx - vx, ay = ty - vy;
    const a = hyp(ax, ay), most = G.accel * k * h;
    if (a > most) { ax *= most / a; ay *= most / a; }
    vx += ax; vy += ay;
    o[0] += vx * h; o[1] += vy * h;
  }
  if (hyp(wx - o[0], wy - o[1]) < 5e-4 && hyp(vx, vy) < 0.02) { o[0] = wx; o[1] = wy; }
}
