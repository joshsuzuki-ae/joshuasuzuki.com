// Keeps drawn bodies out of each other on a snap whose bodies are solid in
// the simulation (js/sim/solid.js). The simulation keeps free men apart,
// but a lean, a larger figure or a block posed off its spot can still put
// one trunk inside another. Once every pose of the frame is final, this
// moves free men off each other and off men held in a block or a tackle.
//
// Men in one block, one tackle, the exchange or a contest at the catch are
// left to the systems that pose them.
import { B } from "./skeleton.js";
import { isSolid, bulkOf, fightHelpAt } from "./solid-read.js";
import { solidDrawn as on, solidAhead } from "../../js/gameday/solid-drawn.js";
import { JET, jetMan, jetBend } from "../../js/gameday/solid-jet.js";
import { tackleAt, meshOf } from "./sim-read.js";
import { createHeld } from "./solid-held.js";

export const DRAWN = {
  on: true,
  skill: 0.205, // radius kept round a trunk's axis, front to back, in yards at scale 1
  big: 0.235, // and round a lineman's
  pads: 0.26, // half width kept across the shoulders, where the pads reach further
  bigPads: 0.3, // and a lineman's
  belly: 0.03, // how far a lineman's bulk sits ahead of his spine
  loose: 1.15, // times that spacing after the whistle, where nobody needs to touch
  most: 0.45, // furthest one man is moved
  alone: 0.7, // and when the other man cannot give
  ahead: 0.12, // seconds ahead a closing pair is judged
  lead: 0.8, // share of the spacing made room for ahead of time
  aside: 0.6, // how far a fast closing pair is parted across its path
  home: 0.25, // pull of the roots' own sides on the way out
  turn: 14, // radians a second the way out may swing
  gain: 24, // how quickly the offset closes on what is wanted, per second
  out: 4, // yards a second out at most
  back: 1.3, // and back
  accel: 70, // yards a second each second
  firm: 0.85, // share of the front-to-back spacing held more firmly
  rush: 6, // yards a second that firmer hold may reach
  grip: 110, // and its acceleration
  rise: 2, // yards a second the spacing grows once two men let go
  tail: 0.1, // seconds after a block ends that its two men are left
  chase: 0.8, // share of the spacing between a carrier and a man after him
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

const HIP = B.pelvis * 3, NECK = B.neck_01 * 3, HEAD = B.head * 3, SL = B.upperarm_l * 3, SR = B.upperarm_r * 3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hyp = (x, y) => Math.sqrt(x * x + y * y);
const idOf = (v) => (v && typeof v === "object" ? v.id : v);
const within = (r, t, after) => t >= r.t0 - 1e-6 && (r.t1 == null || t <= r.t1 + after);
const keyOf = (A, B2) => (A.slot < B2.slot ? A.slot * 256 + B2.slot : B2.slot * 256 + A.slot);

const makeMan = (slot) => ({
  slot, m: null, id: "", tick: -9, side: "", k: 1, r: 0.2, w: 0.3, px: 1, py: 0, mass: 100,
  ax: 0, ay: 0, az: 0, ux: 0, uy: 0, uz: 0, cx: 0, cy: 0, rx: 0, ry: 0, vx: 0, vy: 0,
  give: 1, cap: 0, lim: 0, held: 0, rest: 0, pile: false, qb: false, ball: false, duel: null, eyes: false, low: false, fresh: false, mate: null, hand: null,
  gx: 0, gy: 0, ox: 0, oy: 0, wx: 0, wy: 0, tx: 0, ty: 0, hard: false, lx: 0, lz: 0, c: 1, s: 0, jx: 0, jy: 0, hx: 0, hy: 0,
});
const makePair = () => ({ A: null, B: null, tick: -9, nx: 0, ny: 0, R: 0, full: 0, core: 0, tied: false, live: false, side: 0, sa: 0.5, h: 0, ex: 0, ey: 0, lead: 0 });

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

// How far B must go along (nx, ny) to be R from A, with B moved by (sx, sy).
function needOf(A, B2, sx, sy, nx, ny, R) {
  if (between(A, B2, sx, sy) >= R) return 0;
  let need = clearBy(nx, ny, R);
  // Leaning trunks may meet again further along.
  if (between(A, B2, sx + nx * need, sy + ny * need) < R * 0.98) need += clearBy(nx, ny, R);
  return need;
}

// How far his body reaches from its axis along (nx, ny).
function girth(M, nx, ny) {
  const a = M.px * nx + M.py * ny, b = M.px * ny - M.py * nx;
  return hyp(M.w * a, M.r * b);
}

export function createTrunks() {
  const apart = createHeld(), hands = new Set();
  const all = new Map(), pairs = new Map(), tied = new Set(), men = [], act = [];
  let now = 0, state = null, me = null, eye = null;
  let tick = 0, n = 0, na = 0, of = null, meshA = null, meshB = null, under = false, moved = false, jet = null;

  const manAt = (id) => { const M = id == null ? undefined : all.get(id); return M && M.tick === tick ? M : undefined; };
  const bind = (a, b) => { const A = manAt(a), B2 = manAt(b); if (A && B2) tied.add(keyOf(A, B2)); };
  const reset = () => { for (const M of all.values()) M.tick = -9; pairs.clear(); apart.reset(); };

  function read(m, s, dt, cut, pre, dead) {
    let M = all.get(m.id);
    if (!M) all.set(m.id, (M = makeMan(all.size)));
    const fresh = cut || m.cut || M.tick !== tick - 1 || M.m !== m;
    const f = m.frame, g = m.fk.gp, I = m.intent, p = m.it.p, q = m.it.pose, K = DRAWN;
    const c = Math.cos(f.face), sn = Math.sin(f.face), k = f.k, ck = c * k, sk = sn * k;
    M.m = m; M.id = m.id; M.tick = tick; M.side = p.side; M.k = k; M.c = c; M.s = sn; M.fresh = fresh;
    M.rx = f.x; M.ry = f.y;
    let ax = f.x + g[HIP + 2] * ck - g[HIP] * sk, ay = f.y + g[HIP + 2] * sk + g[HIP] * ck;
    const az = g[HIP + 1] * k;
    // Up to just under the helmet.
    const hx = g[NECK] + (g[HEAD] - g[NECK]) * 0.5, hy = g[NECK + 1] + (g[HEAD + 1] - g[NECK + 1]) * 0.5, hz = g[NECK + 2] + (g[HEAD + 2] - g[NECK + 2]) * 0.5;
    M.ux = f.x + hz * ck - hx * sk - ax; M.uy = f.y + hz * sk + hx * ck - ay; M.uz = hy * k - az;
    // Across his shoulders, to his left.
    const lx = g[SL] - g[SR], lz = g[SL + 2] - g[SR + 2];
    let px = lz * c - lx * sn, py = lz * sn + lx * c;
    const pl = hyp(px, py);
    if (pl > 0.05) { px /= pl; py /= pl; } else { px = -sn; py = c; }
    M.px = px; M.py = py;
    const big = m.build === "lineman";
    M.r = (big ? K.big : K.skill) * k; M.w = Math.max(M.r, (big ? K.bigPads : K.pads) * k);
    if (big) { ax += py * K.belly * k; ay -= px * K.belly * k; }
    M.ax = ax; M.ay = ay; M.az = az;
    const cx = ax + M.ux * 0.5, cy = ay + M.uy * 0.5;
    if (fresh) {
      M.gx = M.gy = M.ox = M.oy = M.wx = M.wy = 0;
      M.vx = I.vx || 0; M.vy = I.vy || 0;
    } else if (dt > 1e-4) {
      // How the drawn trunk moves, which a pose may carry off his run.
      let vx = (cx - M.cx + M.jx + M.hx) / dt, vy = (cy - M.cy + M.jy + M.hy) / dt;
      const sp = hyp(vx, vy), top = 12 * Math.max(1, k);
      if (sp > top) { vx *= top / sp; vy *= top / sp; }
      const e = 1 - Math.exp(-dt / 0.04);
      M.vx += (vx - M.vx) * e; M.vy += (vy - M.vy) * e;
    }
    M.cx = cx; M.cy = cy; M.jx = M.jy = M.hx = M.hy = 0;
    M.mass = bulkOf(p).mass;
    M.eyes = !!I.eyes; M.qb = !!s.qb && s.qb.id === m.id;
    M.pile = false; M.duel = null; M.held = 0;
    M.low = M.uz < 0.25 * k;
    M.ball = !dead && !pre && (s.carrier ? s.carrier === m.id : M.qb && s.phase === "live");
    M.give = 1; M.lim = Infinity;

    // Contact. A man alone in his set, or coming out of a block, is free.
    M.mate = null;
    const T = m.took;
    if (T && !m.over && (m.owned > 0 || m.leaving > 0)) {
      const kind = T.kind;
      if (kind !== "set" && kind !== "space" && kind !== "clear" && kind !== "second") {
        const share = m.owned > 0 ? m.mix : m.leftAt > 0 ? (m.leaving / m.leftAt) * m.leftW : 0;
        if (kind === "tackle" || kind === "sack") { M.pile = true; M.held = m.owned > 0 ? 1 : share; }
        else {
          if (m.owned > 0 || share > 0.3) M.mate = T.partner;
          if (kind !== "release") M.held = share;
        }
      }
    }
    M.hand = q && q.handTarget && q.handTarget.role !== "sackReach" && !dead && !pre ? q.handTarget.id : null;
    // A tackler going down on a miss is posed clear of the carrier already.
    const X = m.pursuit && m.pursuit.miss, falls = !!X && X.on && X.fall > 0 && !!X.by && X.by.on;
    if (M.eyes || I.down || I.rising > 0 || M.low || falls) M.give = 0;
    else M.give = 1 - smooth(0.35, 0.75, M.held);

    if (M.give > 0 && !pre) {
      const C = m.catcher, F = m.deflect;
      let lock = 0, least = K.reach;
      if (C && C.mode) {
        if (C.duel && C.duel.on) M.duel = C.duel.D || C.duel;
        // His hands have to meet the ball where it comes down.
        lock = C.mode === "go" ? 1 - smooth(0.1, 0.6, C.left) : C.mode === "held" ? 1 - smooth(0.1, 0.4, C.t) : 0;
      } else if (I.hands.world > 0) lock = I.hands.world;
      if (F && F.on && (F.mode === "go" || F.mode === "after" || F.mode === "held")) {
        const l = F.u < 0 ? 1 - smooth(0.1, 0.5, -F.u) : 1 - smooth(0.05, 0.3, F.u);
        if (l > lock) { lock = l; least = K.reach * 0.6; }
      }
      if (lock > 0) { M.give *= 1 - 0.8 * lock; M.lim = (K.alone + (least - K.alone) * lock) * k; }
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
    meshA = meshB = jet = null;
    for (let i = 0; i < n; i++) {
      const M = men[i];
      if (M.mate != null && !apart.loose(M.id, M.mate)) bind(M.id, M.mate);
      if (M.hand != null) {
        if (apart.touch(M.id, M.hand, s, t) > 0) { const H = manAt(M.hand); if (H) hands.add(keyOf(M, H)); }
        else bind(M.id, M.hand);
      }
    }
    const qb = s.qb ? manAt(s.qb.id) : undefined;
    if (pre) {
      under = !!qb && Number.isFinite(s.los) && s.qb.y > s.los - 2.2;
      return;
    }
    under = !!qb && t < 0.5 && !!s.clock && s.clock.kind === "center";
    if (qb && !qb.eyes && t < JET.gone) jet = jetMan(s);
    // After the whistle only what is still posed holds two men together.
    if (!dead) {
      const L = s.blocks;
      if (L) for (let i = L.length - 1; i >= 0; i--) {
        const r = L[i];
        if (!within(r, t, K.tail)) continue;
        bind(r.by, r.on);
        // Two blockers on one man.
        for (let j = i - 1; j >= 0; j--) if (L[j].on === r.on && within(L[j], t, K.tail)) bind(r.by, L[j].by);
      }
      const F = s.fights;
      if (F) for (let i = F.length - 1; i >= 0; i--) {
        const f = F[i];
        if (!within(f, t, K.tail)) continue;
        bind(f.by, f.on);
        const h = fightHelpAt(f, t);
        if (h != null) { bind(h, f.on); bind(h, f.by); }
      }
    }
    const T = tackleAt(s, t);
    if (T) {
      const a = manAt(idOf(T.carrier)), b = manAt(idOf(T.by));
      if (a) a.pile = true;
      if (b) b.pile = true;
      const H = T.helpers;
      if (H) for (let i = 0; i < H.length; i++) if (t >= H[i].t) { const h = manAt(idOf(H[i].id)); if (h) h.pile = true; }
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
  function shareOf(A, B2, key) {
    if ((A.pile && B2.pile) || tied.has(key)) return 0;
    if (meshA !== null && ((A.id === meshA && B2.id === meshB) || (A.id === meshB && B2.id === meshA))) return 0;
    if (hands.size && hands.has(key)) return apart.touch(A.id, B2.id, state, now);
    if (A.side === B2.side) {
      // Past him in jet motion, whatever his bend (solid-jet.js) left.
      if (jet !== null && ((A.qb && B2.id === jet) || (B2.qb && A.id === jet))) return 1;
      if (under && (A.qb || B2.qb)) return 0;
      if (A.m.layer === "handoff" && B2.m.layer === "handoff") return 0;
      return 1;
    }
    if (A.duel && A.duel === B2.duel) return DRAWN.duel;
    if (A.ball || B2.ball) return DRAWN.chase;
    return 1;
  }

  function gather(dt, cut, pre, dead, scale) {
    const K = DRAWN, reach = 2.6 * scale;
    const most = (pre ? K.pre : dead ? K.post : K.most) * scale, solo = (pre ? K.pre : K.alone) * scale;
    na = 0;
    for (let i = 0; i < n; i++) {
      const A = men[i];
      if (A.eyes) continue;
      for (let j = i + 1; j < n; j++) {
        const B2 = men[j];
        const rx = B2.cx - A.cx, ry = B2.cy - A.cy;
        if (rx > reach || rx < -reach || ry > reach || ry < -reach || B2.eyes) continue;
        const key = keyOf(A, B2);
        let P = pairs.get(key);
        const known = !!P && P.tick === tick - 1 && P.A === A && P.B === B2 && !A.fresh && !B2.fresh;
        let share = A.give > 0 || B2.give > 0 ? shareOf(A, B2, key) : 0;
        if (share > 0 && !pre) share *= apart.rest(A.id, B2.id);
        if (share <= 0) {
          if (!P) pairs.set(key, (P = makePair()));
          P.A = A; P.B = B2; P.tick = tick; P.tied = true; P.live = false; P.side = 0; P.R = 0;
          continue;
        }
        const core = (A.r + B2.r) * share, rl = hyp(rx, ry);
        // Wider shoulder to shoulder than chest to back.
        const full = pre ? core : (rl > 1e-3 ? girth(A, rx / rl, ry / rl) + girth(B2, rx / rl, ry / rl) : A.w + B2.w) * share * (dead && share === 1 ? K.loose : 1);
        const sx = B2.gx - A.gx, sy = B2.gy - A.gy;
        const wx = B2.vx - A.vx, wy = B2.vy - A.vy, w2 = wx * wx + wy * wy;
        const h = w2 > 0.25 && K.ahead > 0 ? clamp(-(rx * wx + ry * wy) / w2, 0, K.ahead) : 0;
        const far = full + 1.1 * scale, qx = rx + wx * h, qy = ry + wy * h;
        if (rx * rx + ry * ry > far * far && qx * qx + qy * qy > far * far) continue;
        if (!P) pairs.set(key, (P = makePair()));
        P.A = A; P.B = B2; P.tick = tick; P.full = full; P.core = core;
        const was = known && P.live && !cut;
        const d = between(A, B2, sx, sy);
        if (known && P.tied) P.R = Math.min(full, d);
        else if (known) P.R = P.R < full ? Math.min(full, Math.max(P.R, d) + K.rise * scale * dt) : full;
        else P.R = full;
        P.tied = false;
        if (!was) P.side = 0;

        let wa = A.give * B2.mass, wb = B2.give * A.mass;
        // Whoever closes on the ball carrier goes round him.
        if (share === K.chase && A.side !== B2.side) { if (A.ball) wa *= 0.3; else wb *= 0.3; }
        P.sa = wa / (wa + wb);
        const capA = A.give > 0 ? Math.min(A.lim, B2.give > 0.3 ? most : solo) : 0;
        const capB = B2.give > 0 ? Math.min(B2.lim, A.give > 0.3 ? most : solo) : 0;

        // The way out, judged where the poses have them.
        const bare = sx || sy ? between(A, B2, 0, 0) : d;
        // Round anyone but the quarterback, a man bent in jet motion keeps
        // to the side his own line takes.
        const bent = (A.jx || A.jy || B2.jx || B2.jy) && !A.qb && !B2.qb;
        const ux = bent ? A.jx - B2.jx : 0, uy = bent ? A.jy - B2.jy : 0;
        if (bent) between(A, B2, ux, uy);
        const bx = D3[0], by = D3[1], ox = rx + ux, oy = ry + uy;
        let ex = B2.rx - A.rx + ux, ey = B2.ry - A.ry + uy;
        const el = hyp(ex, ey);
        if (el > full) { ex *= full / el; ey *= full / el; }
        let nx = bx + ox * 0.5 + ex * K.home, ny = by + oy * 0.5 + ey * K.home;
        let l = hyp(nx, ny);
        if (l > 1e-4) { nx /= l; ny /= l; } else { nx = A.id < B2.id ? 1 : -1; ny = 0; }

        P.h = 0; P.lead = 0; P.ex = P.ey = 0;
        if (h > 0.005) {
          const fx0 = wx * h, fy0 = wy * h, e = between(A, B2, fx0, fy0);
          if (e < full * K.lead && e < bare) {
            const w = Math.sqrt(w2), fx = wx / w, fy = wy / w;
            // Across the way they close, on the side they will pass.
            if (!P.side) {
              if (bent) between(A, B2, fx0 + ux, fy0 + uy);
              const lat = -(D3[0] + qx + ux + ex * K.home) * fy + (D3[1] + qy + uy + ey * K.home) * fx;
              P.side = Math.abs(lat) > 1e-3 ? Math.sign(lat) : A.id < B2.id ? 1 : -1;
            }
            const kk = smooth(1.5, 5, w / scale) * K.aside;
            nx += (-fy * P.side - nx) * kk; ny += (fx * P.side - ny) * kk;
            P.h = h; P.ex = fx0; P.ey = fy0; P.lead = K.lead * (1 - 0.5 * (h / K.ahead));
          }
        }
        l = hyp(nx, ny);
        if (l < 1e-3) { nx = was ? P.nx : 1; ny = was ? P.ny : 0; } else { nx /= l; ny /= l; }
        if (was) {
          // Keep to the side taken while it can still be held.
          const dot = nx * P.nx + ny * P.ny;
          if (dot < 0.5 && needOf(A, B2, 0, 0, P.nx, P.ny, P.R) > (capA + capB) * 0.9) {
            // Too far round: swing over to the nearer side.
            P.side = 0;
          } else if (dot < 0.5) {
            const keep = 1 - smooth(-0.2, 0.5, dot);
            nx += (P.nx - nx) * keep; ny += (P.ny - ny) * keep;
            l = hyp(nx, ny) || 1; nx /= l; ny /= l;
          }
          const cross = P.nx * ny - P.ny * nx, c2 = clamp(P.nx * nx + P.ny * ny, -1, 1);
          const ang = Math.atan2(cross, c2), lim = K.turn * dt;
          if (Math.abs(ang) > lim) {
            const a = ang < 0 ? -lim : lim, ca = Math.cos(a), sa = Math.sin(a);
            nx = P.nx * ca - P.ny * sa; ny = P.nx * sa + P.ny * ca;
          }
        }
        P.nx = nx; P.ny = ny;
        P.live = d < full * 1.1 || bare < full || P.lead > 0;
        if (P.live) {
          if (capA > A.cap) A.cap = capA;
          if (capB > B2.cap) B2.cap = capB;
        }
        act[na++] = P;
      }
    }
  }

  function push(M, x, y) {
    M.gx += x; M.gy += y;
    const l = hyp(M.gx, M.gy);
    if (l > M.cap) { const k = l > 1e-6 ? M.cap / l : 0; M.gx *= k; M.gy *= k; }
  }

  function solve() {
    for (let it = 0; it < DRAWN.passes; it++) {
      let any = false;
      for (let i = 0; i < na; i++) {
        const P = act[i], A = P.A, B2 = P.B;
        if (!P.live) continue;
        const sx = B2.gx - A.gx, sy = B2.gy - A.gy;
        let need = needOf(A, B2, sx, sy, P.nx, P.ny, P.R);
        if (P.lead > 0) {
          const soon = needOf(A, B2, sx + P.ex, sy + P.ey, P.nx, P.ny, P.R * P.lead);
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
        if (sa > 0) push(A, -px * sa, -py * sa);
        if (sa < 1) push(B2, px * (1 - sa), py * (1 - sa));
      }
      if (!any) break;
    }
  }

  // The speed that takes him toward what is wanted.
  function aim(M, dt, scale) {
    const K = DRAWN;
    M.hard = false;
    const ex = M.gx - M.ox, ey = M.gy - M.oy, e = hyp(ex, ey);
    if (e < 1e-6) { M.tx = M.ty = 0; return; }
    const top = (hyp(M.gx, M.gy) > hyp(M.ox, M.oy) - 0.02 * scale ? K.out : Math.max(K.back * 1.5, K.out * 0.5)) * scale;
    const want = Math.min(e * K.gain, e / dt, top, Math.sqrt(1.5 * K.accel * scale * e));
    M.tx = (ex / e) * want; M.ty = (ey / e) * want;
  }

  // Whatever the easing would leave deep inside another body is taken out sooner.
  function firm(dt, scale) {
    const K = DRAWN, soon = Math.max(dt, 0.05);
    for (let it = 0; it < 2; it++) for (let i = 0; i < na; i++) {
      const P = act[i], A = P.A, B2 = P.B, R = Math.min(P.R, P.core) * K.firm;
      const sx = B2.ox + B2.tx * dt - A.ox - A.tx * dt, sy = B2.oy + B2.ty * dt - A.oy - A.ty * dt;
      let nx = P.nx, ny = P.ny;
      const d = between(A, B2, sx, sy);
      if (d >= R) continue;
      if (!P.live) { const l = hyp(D3[0], D3[1]); if (l > 1e-4) { nx = D3[0] / l; ny = D3[1] / l; } }
      const need = clearBy(nx, ny, R);
      if (need < 1e-4) continue;
      let sa = P.sa;
      const fa = A.give > 0 ? Math.min(A.lim, Math.max(A.cap, K.most * scale)) - hyp(A.ox, A.oy) : 0;
      const fb = B2.give > 0 ? Math.min(B2.lim, Math.max(B2.cap, K.most * scale)) - hyp(B2.ox, B2.oy) : 0;
      // Moving back toward his own spot is always open to him.
      const oa = A.give > 0 && (fa > 0 || A.ox * nx + A.oy * ny > 0), ob = B2.give > 0 && (fb > 0 || B2.ox * nx + B2.oy * ny < 0);
      if (!oa && !ob) continue;
      if (!oa) sa = 0; else if (!ob) sa = 1;
      const v = Math.min(need / soon, K.rush * scale);
      if (sa > 0) { A.tx -= nx * v * sa; A.ty -= ny * v * sa; A.hard = true; }
      if (sa < 1) { B2.tx += nx * v * (1 - sa); B2.ty += ny * v * (1 - sa); B2.hard = true; }
    }
  }

  function follow(M, dt, scale) {
    const K = DRAWN;
    let tx = M.tx, ty = M.ty;
    const sp = hyp(tx, ty), top = (M.hard ? K.rush : K.out) * scale;
    if (sp > top) { tx *= top / sp; ty *= top / sp; }
    let ax = tx - M.wx, ay = ty - M.wy;
    const a = hyp(ax, ay), most = (M.hard ? K.grip : K.accel) * scale * dt;
    if (a > most) { ax *= most / a; ay *= most / a; }
    M.wx += ax; M.wy += ay; M.ox += M.wx * dt; M.oy += M.wy * dt;
    if (!M.gx && !M.gy && !M.hard && hyp(M.ox, M.oy) < 3e-3 && hyp(M.wx, M.wy) < 0.3 * scale) M.ox = M.oy = M.wx = M.wy = 0;
  }

  // Lays the bend of a man in jet motion under whatever else moves him.
  function bend(s, t, lead, scale) {
    const M = jet !== null ? manAt(jet) : undefined, o = M && jetBend(s, M.m.it.p, t, lead, scale);
    if (!o) return;
    M.jx = o.dx; M.jy = o.dy;
    M.ax += o.dx; M.ay += o.dy; M.cx += o.dx; M.cy += o.dy; M.rx += o.dx; M.ry += o.dy;
  }

  function place(M) {
    const m = M.m, k = M.k, ox = M.ox + M.jx + M.hx, oy = M.oy + M.jy + M.hy;
    const lx = (-ox * M.s + oy * M.c) / k, lz = (ox * M.c + oy * M.s) / k;
    m.pose.p[0] += lx; m.pose.p[2] += lz;
    const g = m.fk.gp;
    for (let j = 3; j < g.length; j += 3) { g[j] += lx; g[j + 2] += lz; }
    M.lx = lx; M.lz = lz;
    // Posed on every frame while he is moved.
    if (m.pace && m.pace.wary < 0.3) m.pace.wary = 0.3;
  }

  return {
    // Whose eyes the next frame is seen from, and where.
    seen(id, at) { me = id; eye = at; },
    // How far `id` is moved for a block or a tackle (solid-held.js).
    held(id) { return apart.of(id); },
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
      n = 0;
      tied.clear(); hands.clear();
      for (let i = 0; i < list.length; i++) men[n++] = read(list[i], s, dt, cut, pre, dead);
      now = (s.t || 0) + lead; state = s;
      ties(s, now, pre, dead);
      bend(s, now, lead, scale);
      apart.keep(men, n, v, now, dt, cut, scale, meshA, meshB, me, eye);
      if (cut || dt > 0) {
        for (let i = 0; i < n; i++) {
          const M = men[i];
          M.cap = 0;
          // Drift home.
          const l = (M.rest = hyp(M.gx, M.gy));
          if (l > 0) {
            const rate = (M.give > 0 ? K.back : K.back * 1.6) * scale * (dead ? 0.6 : 1);
            const q = Math.max(0, l - Math.min(rate, l * 6 + 0.15) * dt) / l;
            M.gx *= q; M.gy *= q;
            if (l * q < 1e-3) M.gx = M.gy = 0;
          }
        }
        gather(dt, cut, pre, dead, scale);
        for (let i = 0; i < n; i++) {
          const M = men[i];
          // A cap that falls lets him back gently.
          M.cap = M.give > 0 ? Math.max(M.cap, Math.min(hyp(M.gx, M.gy), M.rest - K.back * scale * dt)) : hyp(M.gx, M.gy);
        }
        solve();
        for (let i = 0; i < n; i++) {
          const M = men[i];
          if (M.fresh) { M.ox = M.gx; M.oy = M.gy; M.wx = M.wy = M.tx = M.ty = 0; M.hard = false; } else aim(M, dt, scale);
        }
        if (!cut) {
          firm(dt, scale);
          for (let i = 0; i < n; i++) {
            const M = men[i];
            if (M.fresh || (!M.hard && !M.gx && !M.gy && !M.ox && !M.oy && !M.wx && !M.wy)) continue;
            follow(M, dt, scale);
          }
        }
      }
      for (let i = 0; i < n; i++) {
        const M = men[i];
        M.lx = M.lz = 0;
        if (M.ox || M.oy || M.jx || M.jy || M.hx || M.hy) { place(M); moved = true; }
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
    trunks.seen(me, eye);
    if (view && trunks.keep(men, view, view.ctx ? view.ctx.lead || 0 : 0)) {
      keepOut(men, me, now, eye, cut, view, lens);
      trunks.note();
    } else keepOut(men, me, now, eye, cut, view, lens);
  };
}
