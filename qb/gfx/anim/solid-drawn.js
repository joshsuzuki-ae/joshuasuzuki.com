// Keeps drawn bodies out of each other on a snap whose bodies are solid in
// the simulation (js/sim/solid.js). The simulation keeps free men apart,
// but a lean, a larger figure or a block posed off its spot can still put
// one trunk inside another. Once every pose of the frame is final, this
// moves free men off each other and off men held in a block or a tackle.
//
// Men in one block, one tackle, the exchange or a contest at the catch are
// left to the systems that pose them.
import { B } from "./skeleton.js";
import { isSolid, bulkOf, fightHelpAt, afootSince } from "./solid-read.js";
import { solidDrawn as on, solidAhead } from "../../js/gameday/solid-drawn.js";
import { tackleAt, meshOf } from "./sim-read.js";

export const DRAWN = {
  on: true,
  skill: 0.21, // radius kept round a trunk's axis, in yards at scale 1
  big: 0.245, // and round a lineman's
  most: 0.45, // furthest one man is moved
  alone: 0.7, // and when the other man cannot give
  ahead: 0.22, // seconds ahead a closing pair is judged
  gain: 22, // how quickly the offset closes on what is wanted, per second
  out: 3.2, // yards a second out at most
  back: 1.1, // and back
  accel: 45, // yards a second each second
  firm: 0.82, // share of the spacing held more firmly
  rush: 5, // yards a second that firmer hold may add
  rise: 1.6, // yards a second the spacing grows once two men let go
  tail: 0.15, // seconds after a block ends that its two men are left
  chase: 0.72, // share of the spacing between a carrier and a man after him
  duel: 0.6, // and between two men contesting a catch
  reach: 0.12, // furthest a man meeting the ball is moved
  mesh: 0.45, // seconds either side of the exchange left alone
  pre: 0.3, // furthest one man is moved before the snap
  post: 0.6, // and after the whistle
  passes: 4,
};
export const solidDrawn = (s) => DRAWN.on && isSolid(s) && on(s);

// Room round the lens of a scrambling quarterback (free-clear.js): just
// outside what the eye guard enforces, a helmet's radius and its margin.
export const LENS_CLEAR = Object.freeze({ room: 0.42, soft: 0.12, ahead: 0.1, most: 0.35, out: 3, back: 1.5, accel: 30, rise: 0.2, turn: 5, aside: 0.4 });

const HIP = B.pelvis * 3, NECK = B.neck_01 * 3, HEAD = B.head * 3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hyp = (x, y) => Math.sqrt(x * x + y * y);
const idOf = (v) => (v && typeof v === "object" ? v.id : v);
const within = (r, t, after) => t >= r.t0 - 1e-6 && (r.t1 == null || t <= r.t1 + after);

const makeMan = (slot) => ({
  slot, m: null, id: "", tick: -9, side: "", k: 1, r: 0.2, mass: 100,
  ax: 0, ay: 0, az: 0, ux: 0, uy: 0, uz: 0, cx: 0, cy: 0, vx: 0, vy: 0,
  give: 1, cap: 0, lim: 0, held: 0, tied: 0, pile: false, qb: false, ball: false, duel: null, eyes: false, low: false, mate: null, mate2: null, touch: null,
  gx: 0, gy: 0, ox: 0, oy: 0, wx: 0, wy: 0, lx: 0, lz: 0, c: 1, s: 0,
});
const makePair = () => ({ A: null, B: null, tick: -9, nx: 0, ny: 0, R: 0, full: 0, tied: false, live: false, sa: 0.5, h: 0, ex: 0, ey: 0, lead: 0 });

// Vector from the nearest point of A's trunk to that of B's, with B moved
// by (sx, sy).
const D3 = [0, 0, 0];
function between(A, B2, sx, sy) {
  const ux = A.ux, uy = A.uy, uz = A.uz, vx = B2.ux, vy = B2.uy, vz = B2.uz;
  const wx = A.ax - B2.ax - sx, wy = A.ay - B2.ay - sy, wz = A.az - B2.az;
  const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz, den = a * c - b * b;
  let s = den > 1e-7 ? clamp((b * e - c * d) / den, 0, 1) : 0, t = c > 1e-9 ? (b * s + e) / c : 0;
  if (t < 0) { t = 0; s = a > 1e-9 ? clamp(-d / a, 0, 1) : 0; } else if (t > 1) { t = 1; s = a > 1e-9 ? clamp((b - d) / a, 0, 1) : 0; }
  D3[0] = vx * t - ux * s - wx; D3[1] = vy * t - uy * s - wy; D3[2] = vz * t - uz * s - wz;
  return Math.sqrt(D3[0] * D3[0] + D3[1] * D3[1] + D3[2] * D3[2]);
}
// How far B must go along (nx, ny) for D3 to be R long.
function clearBy(nx, ny, R) {
  const q = D3[0] * D3[0] + D3[1] * D3[1] + D3[2] * D3[2] - R * R;
  if (q >= 0) return 0;
  const b = D3[0] * nx + D3[1] * ny;
  return -b + Math.sqrt(b * b - q);
}

function tie(m, mate) {
  if (mate == null || m.mate === mate) return;
  if (m.mate == null) m.mate = mate; else m.mate2 = mate;
}
const tiedTo = (A, B2) => A.mate === B2.id || A.mate2 === B2.id || B2.mate === A.id || B2.mate2 === A.id;

export function createTrunks() {
  const all = new Map(), pairs = new Map(), men = [], act = [];
  let tick = 0, n = 0, na = 0, of = null, meshA = null, meshB = null, under = false, moved = false, after = 0, lastT = 0;

  const manAt = (id) => { const M = id == null ? undefined : all.get(id); return M && M.tick === tick ? M : undefined; };
  const bind = (a, b, hold) => {
    const A = manAt(a), B2 = manAt(b);
    if (A) { tie(A, b); if (hold > A.tied) A.tied = hold; }
    if (B2) { tie(B2, a); if (hold > B2.tied) B2.tied = hold; }
  };
  const reset = () => { for (const M of all.values()) M.tick = -9; pairs.clear(); };

  function read(m, s, dt, cut, pre, dead) {
    let M = all.get(m.id);
    if (!M) all.set(m.id, (M = makeMan(all.size)));
    const fresh = cut || m.cut || M.tick !== tick - 1 || M.m !== m;
    const f = m.frame, g = m.fk.gp, I = m.intent, p = m.it.p, q = m.it.pose, K = DRAWN;
    const c = Math.cos(f.face), sn = Math.sin(f.face), k = f.k, ck = c * k, sk = sn * k;
    M.m = m; M.id = m.id; M.tick = tick; M.side = p.side; M.k = k; M.c = c; M.s = sn;
    const ax = f.x + g[HIP + 2] * ck - g[HIP] * sk, ay = f.y + g[HIP + 2] * sk + g[HIP] * ck, az = g[HIP + 1] * k;
    // Up to just under the helmet.
    const hx = g[NECK] + (g[HEAD] - g[NECK]) * 0.5, hy = g[NECK + 1] + (g[HEAD + 1] - g[NECK + 1]) * 0.5, hz = g[NECK + 2] + (g[HEAD + 2] - g[NECK + 2]) * 0.5;
    M.ax = ax; M.ay = ay; M.az = az;
    M.ux = f.x + hz * ck - hx * sk - ax; M.uy = f.y + hz * sk + hx * ck - ay; M.uz = hy * k - az;
    const cx = ax + M.ux * 0.5, cy = ay + M.uy * 0.5;
    if (fresh) {
      M.gx = M.gy = M.ox = M.oy = M.wx = M.wy = 0;
      M.vx = I.vx; M.vy = I.vy;
    } else if (dt > 1e-4) {
      // How the drawn trunk moves, which a pose may carry off his run.
      let vx = (cx - M.cx) / dt, vy = (cy - M.cy) / dt;
      const sp = hyp(vx, vy), top = 12 * Math.max(1, k);
      if (sp > top) { vx *= top / sp; vy *= top / sp; }
      const e = 1 - Math.exp(-dt / 0.05);
      M.vx += (vx - M.vx) * e; M.vy += (vy - M.vy) * e;
    }
    M.cx = cx; M.cy = cy;
    M.r = (m.build === "lineman" ? K.big : K.skill) * k;
    M.mass = bulkOf(p).mass;
    M.eyes = !!I.eyes; M.qb = !!s.qb && s.qb.id === m.id;
    M.mate = M.mate2 = M.touch = null; M.tied = 0; M.pile = false; M.duel = null; M.held = 0;
    M.low = M.uz < 0.25 * k;
    M.ball = !dead && !pre && (s.carrier ? s.carrier === m.id : M.qb && s.phase === "live");
    M.give = 1; M.lim = Infinity;

    // Contact. A man alone in his set, or coming out of a block, is free.
    const T = m.took;
    if (T && (m.owned > 0 || m.leaving > 0)) {
      const kind = T.kind;
      if (m.over) M.touch = T.partner;
      else if (kind !== "set" && kind !== "space" && kind !== "clear" && kind !== "second") {
        const share = m.owned > 0 ? m.mix : m.leftAt > 0 ? (m.leaving / m.leftAt) * m.leftW : 0;
        if (kind === "tackle" || kind === "sack") { M.pile = true; M.held = m.owned > 0 ? 1 : share; }
        else {
          tie(M, T.partner);
          if (kind !== "release") M.held = share;
        }
      }
    }
    if (q && q.handTarget && q.handTarget.role !== "sackReach" && !dead) tie(M, q.handTarget.id);
    if (M.eyes || I.down || I.rising > 0 || M.low) M.give = 0;
    else M.give = 1 - smooth(0.35, 0.75, M.held);

    if (M.give > 0 && !pre) {
      const C = m.catcher, F = m.deflect;
      if (C && C.mode) {
        if (C.duel && C.duel.on) M.duel = C.duel.D || C.duel;
        // His hands have to meet the ball where it comes down.
        const lock = C.mode === "go" ? 1 - smooth(0.1, 0.6, C.left) : C.mode === "held" ? 1 - smooth(0.1, 0.4, C.t) : 0;
        if (lock > 0) { M.give *= 1 - 0.8 * lock; M.lim = (K.alone + (K.reach - K.alone) * lock) * k; }
      } else if (I.hands.world > 0) { M.give *= 1 - 0.7 * I.hands.world; M.lim = (K.alone + (K.reach - K.alone) * I.hands.world) * k; }
      if (F && F.on && F.mode === "go") {
        const lock = 1 - smooth(0.1, 0.5, -F.u);
        M.give *= 1 - 0.85 * lock; M.lim = Math.min(M.lim, (K.alone + (K.reach * 0.6 - K.alone) * lock) * k);
      }
      if (!dead) {
        if (m.layer === "handoff") { M.give *= 0.3; M.lim = Math.min(M.lim, 0.2 * k); }
        if (M.qb && s.phase !== "yac") {
          if (I.kind === "throw" || I.kind === "load" || (m.pass && m.pass.on)) M.give = 0;
          else if (s.phase === "live") { M.give *= 0.25; M.lim = Math.min(M.lim, 0.25 * k); }
        } else if (M.ball) M.give *= 0.6;
      }
    }
    return M;
  }

  function ties(s, t, pre, dead) {
    const K = DRAWN;
    meshA = meshB = null; under = false;
    const qb = s.qb ? manAt(s.qb.id) : undefined;
    if (pre) {
      under = !!qb && Number.isFinite(s.los) && s.qb.y > s.los - 2.2;
      return;
    }
    under = !!qb && t < 0.5 && !!s.clock && s.clock.kind === "center";
    // After the whistle only what is still posed holds two men together.
    if (!dead) {
      const L = s.blocks;
      if (L) for (let i = L.length - 1; i >= 0; i--) { const r = L[i]; if (within(r, t, K.tail)) bind(r.by, r.on, 1); }
      const F = s.fights;
      if (F) for (let i = F.length - 1; i >= 0; i--) {
        const f = F[i];
        if (!within(f, t, K.tail)) continue;
        bind(f.by, f.on, 1);
        const h = fightHelpAt(f, t);
        if (h != null) { bind(h, f.on, 1); bind(h, f.by, 1); }
      }
    }
    const T = tackleAt(s, t);
    if (T) {
      const a = manAt(idOf(T.carrier)), b = manAt(idOf(T.by));
      if (a) a.pile = true;
      if (b) b.pile = true;
      const H = T.helpers;
      if (H) for (let i = 0; i < H.length; i++) if (t >= H[i].t - 0.1) { const h = manAt(idOf(H[i].id)); if (h) h.pile = true; }
    }
    const X = meshOf(s), d = s.drop;
    if (qb && !dead) {
      if (X && X.rb != null) {
        const to = (X.t1 ?? X.t) + K.mesh;
        if (t <= to || (X.kind !== "fake" && s.phase === "live" && X.given === null && !s.carrier)) { meshA = qb.id; meshB = X.rb; }
      } else if (d && d.shovel && t <= d.shovel + K.mesh) {
        for (let i = 0; i < n; i++) if (men[i].m.it.p.routeKey === "shovel") { meshA = qb.id; meshB = men[i].id; }
      }
      if (meshB !== null) { const b = manAt(meshB); if (b) b.give *= 0.3; qb.give = 0; }
    }
  }

  // The share of full spacing these two keep; 0 leaves them alone.
  function shareOf(A, B2) {
    if (A.eyes || B2.eyes || (A.pile && B2.pile) || tiedTo(A, B2)) return 0;
    if (meshA !== null && ((A.id === meshA && B2.id === meshB) || (A.id === meshB && B2.id === meshA))) return 0;
    if (A.side === B2.side) {
      if (under && (A.qb || B2.qb)) return 0;
      if (A.m.layer === "handoff" && B2.m.layer === "handoff") return 0;
      return 1;
    }
    if (A.duel && A.duel === B2.duel) return DRAWN.duel;
    if (A.ball || B2.ball) return DRAWN.chase;
    return 1;
  }

  function gather(dt, cut, pre, dead, scale) {
    const K = DRAWN, reach = 2.4 * scale;
    na = 0;
    for (let i = 0; i < n; i++) {
      const A = men[i];
      for (let j = i + 1; j < n; j++) {
        const B2 = men[j];
        const rx = B2.cx - A.cx, ry = B2.cy - A.cy;
        if (rx > reach || rx < -reach || ry > reach || ry < -reach) continue;
        const able = A.give > 0 || B2.give > 0;
        const key = A.slot < B2.slot ? A.slot * 256 + B2.slot : B2.slot * 256 + A.slot;
        let P = pairs.get(key);
        const known = !!P && P.tick === tick - 1 && P.A === A && P.B === B2;
        const share = able ? shareOf(A, B2) : 0;
        if (share <= 0) {
          if (A.eyes || B2.eyes) continue;
          if (!P) pairs.set(key, (P = makePair()));
          P.A = A; P.B = B2; P.tick = tick; P.tied = true; P.live = false; P.R = 0;
          continue;
        }
        const full = (A.r + B2.r) * share;
        const sx = B2.gx - A.gx, sy = B2.gy - A.gy;
        const wx = B2.vx - A.vx, wy = B2.vy - A.vy, w2 = wx * wx + wy * wy;
        const mx = rx + sx, my = ry + sy;
        const h = w2 > 0.25 ? clamp(-(mx * wx + my * wy) / w2, 0, K.ahead) : 0;
        const far = full + 0.9 * scale;
        if (mx * mx + my * my > far * far && (mx + wx * h) ** 2 + (my + wy * h) ** 2 > far * far) continue;
        if (!P) pairs.set(key, (P = makePair()));
        P.A = A; P.B = B2; P.tick = tick; P.full = full;
        const d = between(A, B2, sx, sy);
        const dx = D3[0], dy = D3[1];
        if (known && P.tied) P.R = Math.min(full, d);
        else if (known) P.R = P.R < full ? Math.min(full, Math.max(P.R, Math.min(d, full)) + K.rise * scale * dt) : full;
        else P.R = full;
        P.tied = false;

        // The way out.
        const hd = hyp(dx, dy), md = hyp(mx, my);
        let nx = hd > 1e-4 ? dx / hd : 0, ny = hd > 1e-4 ? dy / hd : 0;
        const trust = smooth(0.05 * scale, 0.6 * full, hd);
        if (md > 1e-4) { nx = nx * trust + (mx / md) * (1 - trust); ny = ny * trust + (my / md) * (1 - trust); }
        P.h = 0; P.lead = 0; P.ex = P.ey = 0;
        if (h > 0.01) {
          const ex = wx * h, ey = wy * h, e = between(A, B2, sx + ex, sy + ey);
          if (e < full && e < d) {
            const w = Math.sqrt(w2), fx = wx / w, fy = wy / w;
            // Across the way they close, on the side they will pass.
            let lat = -(D3[0] * 0.5 + (mx + ex) * 0.5) * fy + (D3[1] * 0.5 + (my + ey) * 0.5) * fx;
            if (known && P.live) { const was = -P.nx * fy + P.ny * fx; if (Math.abs(was) > 0.3 && Math.abs(lat) < 0.6 * full) lat = was; }
            const side = Math.abs(lat) > 1e-3 ? Math.sign(lat) : A.id < B2.id ? 1 : -1;
            const kk = smooth(1.5, 5, w / scale) * 0.8;
            nx += (-fy * side - nx) * kk; ny += (fx * side - ny) * kk;
            P.h = h; P.ex = ex; P.ey = ey; P.lead = 1 - 0.6 * (h / K.ahead);
          }
        }
        let l = hyp(nx, ny);
        if (l < 1e-3) {
          if (known && P.live) { nx = P.nx; ny = P.ny; } else { nx = A.id < B2.id ? 1 : -1; ny = 0; }
          l = 1;
        }
        nx /= l; ny /= l;
        if (known && P.live && !cut) {
          // Never through the other man to the far side.
          const dot = nx * P.nx + ny * P.ny;
          if (dot < 0.2 && d < full) { nx = P.nx; ny = P.ny; }
          else {
            const e = 1 - Math.exp(-dt / 0.04);
            nx = P.nx + (nx - P.nx) * e; ny = P.ny + (ny - P.ny) * e;
            l = hyp(nx, ny) || 1; nx /= l; ny /= l;
          }
        }
        P.nx = nx; P.ny = ny;
        P.live = d < full * 1.15 || P.lead > 0;
        let wa = A.give * B2.mass, wb = B2.give * A.mass;
        // Whoever closes on the ball carrier goes round him.
        if (share === K.chase && A.side !== B2.side) { if (A.ball) wa *= 0.3; else wb *= 0.3; }
        P.sa = wa / (wa + wb);
        const most = (pre ? K.pre : dead ? K.post : K.most) * scale, solo = (pre ? K.pre : K.alone) * scale;
        if (P.live) {
          if (A.give > 0) A.cap = Math.max(A.cap, B2.give > 0.3 ? most : solo);
          if (B2.give > 0) B2.cap = Math.max(B2.cap, A.give > 0.3 ? most : solo);
        }
        act[na++] = P;
      }
    }
  }

  function limit(M, x, y) {
    const l = hyp(M[x], M[y]), cap = M.cap;
    if (l > cap) { const k = l > 1e-6 ? cap / l : 0; M[x] *= k; M[y] *= k; }
  }

  function solve() {
    for (let it = 0; it < DRAWN.passes; it++) {
      let any = false;
      for (let i = 0; i < na; i++) {
        const P = act[i], A = P.A, B2 = P.B;
        if (!P.live) continue;
        const sx = B2.gx - A.gx, sy = B2.gy - A.gy;
        between(A, B2, sx, sy);
        let need = clearBy(P.nx, P.ny, P.R);
        if (P.lead > 0) {
          between(A, B2, sx + P.ex, sy + P.ey);
          const soon = clearBy(P.nx, P.ny, P.R * P.lead);
          if (soon > need) need = soon;
        }
        if (need < 1e-4) continue;
        any = true;
        let sa = P.sa;
        // What one cannot take, the other does.
        if (sa > 0 && sa < 1) {
          const fa = A.cap - hyp(A.gx, A.gy), fb = B2.cap - hyp(B2.gx, B2.gy);
          if (fa < need * sa && fb > need * (1 - sa)) sa = Math.max(0, fa) / need;
          else if (fb < need * (1 - sa) && fa > need * sa) sa = 1 - Math.max(0, fb) / need;
        }
        const px = P.nx * need, py = P.ny * need;
        if (sa > 0) { A.gx -= px * sa; A.gy -= py * sa; limit(A, "gx", "gy"); }
        if (sa < 1) { B2.gx += px * (1 - sa); B2.gy += py * (1 - sa); limit(B2, "gx", "gy"); }
      }
      if (!any) break;
    }
  }

  function follow(M, dt, scale) {
    const K = DRAWN;
    if (!M.gx && !M.gy && !M.ox && !M.oy) { M.wx = M.wy = 0; return; }
    const steps = Math.max(1, Math.ceil(dt * 60 - 1e-6)), h = dt / steps;
    const top = (hyp(M.gx, M.gy) > hyp(M.ox, M.oy) ? K.out : Math.max(K.back * 1.5, K.out * 0.6)) * scale, grip = K.accel * scale;
    for (let i = 0; i < steps; i++) {
      const ex = M.gx - M.ox, ey = M.gy - M.oy, e = hyp(ex, ey);
      const want = Math.min(e * K.gain, top, Math.sqrt(1.6 * grip * e)), q = e > 1e-6 ? want / e : 0;
      let ax = ex * q - M.wx, ay = ey * q - M.wy;
      const a = hyp(ax, ay), most = grip * h;
      if (a > most) { ax *= most / a; ay *= most / a; }
      M.wx += ax; M.wy += ay; M.ox += M.wx * h; M.oy += M.wy * h;
    }
    if (!M.gx && !M.gy && hyp(M.ox, M.oy) < 2e-3 && hyp(M.wx, M.wy) < 0.1) M.ox = M.oy = M.wx = M.wy = 0;
  }

  // Whatever the easing left deep inside another body is taken out sooner.
  function firm(dt, scale) {
    const K = DRAWN, most = K.rush * scale * dt;
    for (let i = 0; i < na; i++) {
      const P = act[i], A = P.A, B2 = P.B;
      if (!P.live) continue;
      between(A, B2, B2.ox - A.ox, B2.oy - A.oy);
      const need = Math.min(most, clearBy(P.nx, P.ny, P.R * K.firm));
      if (need < 1e-4) continue;
      const px = P.nx * need, py = P.ny * need, sa = P.sa;
      if (sa > 0) shove(A, -px * sa, -py * sa, dt);
      if (sa < 1) shove(B2, px * (1 - sa), py * (1 - sa), dt);
    }
  }
  function shove(M, x, y) {
    const ox = M.ox, oy = M.oy;
    M.ox += x; M.oy += y;
    const l = hyp(M.ox, M.oy), cap = Math.max(M.cap, hyp(ox, oy));
    if (l > cap) { M.ox *= cap / l; M.oy *= cap / l; }
    // Carried on as speed, so that it eases off.
    M.fx = (M.fx || 0) + M.ox - ox; M.fy = (M.fy || 0) + M.oy - oy;
  }

  function place(M) {
    const m = M.m, k = M.k;
    const lx = (-M.ox * M.s + M.oy * M.c) / k, lz = (M.ox * M.c + M.oy * M.s) / k;
    m.pose.p[0] += lx; m.pose.p[2] += lz;
    const g = m.fk.gp;
    for (let j = 3; j < g.length; j += 3) { g[j] += lx; g[j + 2] += lz; }
    M.lx = lx; M.lz = lz;
  }

  return {
    // Moves the posed men of one frame. `v` is the contact view.
    keep(list, v, lead = 0) {
      const s = v.state, pre = !!s && s.phase === "presnap";
      moved = false;
      if (!DRAWN.on || !s || (pre ? !solidAhead(s) || (v.ctx && v.ctx.huddle) : !solidDrawn(s))) { if (of) { reset(); of = null; } return false; }
      const dt = clamp(v.dt || 0, 0, 0.25), cut = !!v.cut || of !== s.offense, dead = s.phase === "dead";
      if (cut) reset();
      of = s.offense;
      if (all.size > 200) { all.clear(); pairs.clear(); }
      tick++;
      const scale = Math.max(1, v.scale || 1), K = DRAWN;
      if (dead) after = cut ? v.deadFor || 0 : after + dt; else after = 0;
      const t = (lastT = (s.t || 0) + lead);
      n = 0;
      for (let i = 0; i < list.length; i++) men[n++] = read(list[i], s, dt, cut, pre, dead);
      ties(s, t, pre, dead);
      if (cut || dt > 0) {
        for (let i = 0; i < n; i++) {
          const M = men[i];
          M.cap = 0;
          // Drift home.
          const l = hyp(M.gx, M.gy);
          if (l > 0) {
            const rate = (M.give > 0 ? K.back : K.back * 1.6) * scale * (dead ? 0.6 : 1);
            const q = Math.max(0, l - Math.min(rate, l * 6 + 0.15) * dt) / l;
            M.gx *= q; M.gy *= q;
            if (l * q < 1e-3) M.gx = M.gy = 0;
          }
          M.rest = l;
        }
        gather(dt, cut, pre, dead, scale);
        for (let i = 0; i < n; i++) {
          const M = men[i];
          // A cap that falls lets him back gently.
          const cap = Math.min(M.cap, M.lim);
          M.cap = M.give > 0 ? Math.max(cap, cut ? 0 : Math.min(hyp(M.gx, M.gy), Math.max(cap, M.rest - K.back * 2 * scale * dt))) : hyp(M.gx, M.gy);
        }
        solve();
        for (let i = 0; i < n; i++) {
          const M = men[i];
          if (cut || M.m.cut) { M.ox = M.gx; M.oy = M.gy; M.wx = M.wy = 0; } else follow(M, dt, scale);
        }
        if (!cut && dt > 0) {
          firm(dt, scale);
          for (let i = 0; i < n; i++) {
            const M = men[i];
            if (!M.fx && !M.fy) continue;
            M.wx += (M.fx / dt) * 0.5; M.wy += (M.fy / dt) * 0.5;
            const sp = hyp(M.wx, M.wy), top = K.rush * scale;
            if (sp > top) { M.wx *= top / sp; M.wy *= top / sp; }
            M.fx = M.fy = 0;
          }
        }
      }
      for (let i = 0; i < n; i++) {
        const M = men[i];
        M.lx = M.lz = 0;
        if (M.ox || M.oy) { place(M); moved = true; }
      }
      return moved;
    },
    // Notes the move beside whatever else shifted him this frame.
    note() {
      if (!moved) return;
      for (let i = 0; i < n; i++) {
        const M = men[i];
        if (!M.lx && !M.lz) continue;
        const m = M.m;
        m.offX = (m.offX || 0) + M.lx; m.offZ = (m.offZ || 0) + M.lz;
      }
      moved = false;
    },
    // How far `id` is drawn off his posed spot, or null.
    of(id) { const M = manAt(id); return M && of ? [M.ox, M.oy] : null; },
  };
}

// Runs the trunks' spacing ahead of the eye guard, which has the last word.
export function aroundEye(keepOut) {
  const trunks = createTrunks();
  return function (men, me, now, eye, cut, view, lens) {
    if (view && trunks.keep(men, view, view.ctx ? view.ctx.lead || 0 : 0)) {
      keepOut(men, me, now, eye, cut, view, lens);
      trunks.note();
    } else keepOut(men, me, now, eye, cut, view, lens);
  };
}
