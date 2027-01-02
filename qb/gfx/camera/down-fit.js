// Keeps the men moved off the lowered helmet view (down-room.js) out of
// each other, on a snap whose bodies are solid in the simulation. Each of
// them is pushed out on his own there, so one near the lens can be carried
// through the man behind him and the two men of a block pulled apart.
// Here a block moves as one, and whoever stands in the way of a push is
// carried on ahead of it, on the side he stood on before anyone moved.
import { isSolid, fightHelpAt } from "../anim/solid-read.js";
import { mateNow } from "../anim/pairs/fight/rep/mate.js";

export const FIT = {
  on: true,
  gap: 0.5, // yards kept between two trunks' axes at scale 1
  most: 1.6, // furthest one man is carried on besides his own push
  out: 9, // yards a second that may grow
  back: 1.2, // and fade
  accel: 90, // yards a second each second
  ahead: 0.1, // seconds ahead a closing pair is judged
  inner: 0.15, // share taken by the man nearer the lens
  pile: 0.3, // how readily a man who joined the tackle gives
  aside: 0.35, // how far a man pushed straight at another slides past him
  rise: 2.5, // yards a second the spacing grows once two men let go
  grip: 100, // how quickly a push off the lens gathers speed, yards a second each second
  pace: 1.2, // share of its top speed it may reach, to make up for gathering
  hitGrip: 160, // and the tackler's
  passes: 4,
};
export const fitsDown = (s) => FIT.on && isSolid(s);

const LOOSE = new Set(["set", "space", "clear", "second", "release", "anticipate"]);
const hyp = (x, y) => Math.sqrt(x * x + y * y);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const idOf = (v) => (v && typeof v === "object" ? v.id : v);

const D3 = [0, 0, 0];
// From the nearest point of A's trunk to that of C's, C moved by (sx, sy).
function between(A, C, sx, sy) {
  const ux = A.ux, uy = A.uy, uz = A.uz, vx = C.ux, vy = C.uy, vz = C.uz;
  const wx = A.ax - C.ax - sx, wy = A.ay - C.ay - sy, wz = A.az - C.az;
  const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz, den = a * c - b * b;
  let s = den > 1e-7 ? clamp((b * e - c * d) / den, 0, 1) : 0, t = c > 1e-9 ? (b * s + e) / c : 0;
  if (t < 0) { t = 0; s = a > 1e-9 ? clamp(-d / a, 0, 1) : 0; } else if (t > 1) { t = 1; s = a > 1e-9 ? clamp((b - d) / a, 0, 1) : 0; }
  D3[0] = vx * t - ux * s - wx; D3[1] = vy * t - uy * s - wy; D3[2] = vz * t - uz * s - wz;
  return Math.sqrt(D3[0] * D3[0] + D3[1] * D3[1] + D3[2] * D3[2]);
}
function needOf(A, C, sx, sy, nx, ny, R) {
  let need = 0;
  for (let i = 0; i < 2; i++) {
    const g = between(A, C, sx + nx * need, sy + ny * need);
    if (g >= R * (i ? 0.98 : 1)) break;
    const q = g * g - R * R, b = D3[0] * nx + D3[1] * ny;
    need += -b + Math.sqrt(Math.max(0, b * b - q));
  }
  return need;
}

const makeMan = (slot) => ({ slot, id: null, e: null, tick: -9, ax: 0, ay: 0, az: 0, ux: 0, uy: 0, uz: 0, cx: 0, cy: 0, vx: 0, vy: 0,
  ox: 0, oy: 0, fx: 0, fy: 0, fvx: 0, fvy: 0, gx: 0, gy: 0, U: null, give: 1, hit: false, pile: false, mate: null, d: 0 });

export function createDownFit() {
  const all = new Map(), pairs = new Map(), men = [], units = [];
  let n = 0, tick = 0;
  const manAt = (id) => { const M = id == null ? undefined : all.get(id); return M && M.tick === tick ? M : undefined; };
  const root = (M) => { while (M.U !== M) M = M.U; return M; };
  const join = (a, b) => {
    const A = manAt(a), C = manAt(b);
    if (!A || !C || A.pile || C.pile || A.hit || C.hit) return;
    const r = root(A), q = root(C);
    if (r !== q) q.U = r;
  };

  function read(e, plan, dt, k) {
    let M = all.get(e.m.id);
    if (!M) all.set(e.m.id, (M = makeMan(all.size)));
    const fresh = M.tick !== tick - 1, J = e.J, m = e.m;
    M.id = m.id; M.e = e; M.tick = tick; M.ox = e.x; M.oy = e.y; M.U = M;
    // As posed, before the push.
    M.ax = J.pelvis[0] - e.x; M.ay = J.pelvis[1] - e.y; M.az = J.pelvis[2];
    M.ux = J.neck[0] - J.pelvis[0]; M.uy = J.neck[1] - J.pelvis[1]; M.uz = J.neck[2] - J.pelvis[2];
    const cx = M.ax + M.ux * 0.5, cy = M.ay + M.uy * 0.5;
    if (fresh) { M.fx = M.fy = M.fvx = M.fvy = M.vx = M.vy = 0; M.led = false; }
    else if (dt > 1e-4) {
      // How the drawn trunk closes, push and all.
      let vx = (cx + M.ox - M.cx) / dt, vy = (cy + M.oy - M.cy) / dt;
      const sp = hyp(vx, vy), top = 12 * k;
      if (sp > top) { vx *= top / sp; vy *= top / sp; }
      const w = 1 - Math.exp(-dt / 0.05);
      M.vx += (vx - M.vx) * w; M.vy += (vy - M.vy) * w;
    }
    M.cx = cx + M.ox; M.cy = cy + M.oy;
    M.d = hyp(cx - plan.x, cy - plan.y);
    M.hit = m.id === plan.by;
    const T = m.owned > 0 && !m.over ? m.took : null;
    M.pile = !!T && (T.kind === "tackle" || T.kind === "sack");
    M.mate = T && !M.pile && T.partner != null && !LOOSE.has(T.kind) ? T.partner : null;
    M.give = M.hit ? 0 : M.pile ? FIT.pile : 1;
    return M;
  }

  function part(A, C, P, k, lx, ly) {
    const U = A.U, V = C.U, K = FIT;
    const sx = V.gx - U.gx, sy = V.gy - U.gy;
    // Only what the pushes took away is given back.
    const was = between(A, C, 0, 0);
    let hx = D3[0], hy = D3[1];
    const hl = hyp(hx, hy);
    if (hl < 1e-3) return;
    hx /= hl; hy /= hl;
    const R = Math.min(K.gap * k, was * 0.97, P.R);
    if (R < 0.05 * k) return;
    // The way out leans on the side they stood on, so nobody is sent through.
    between(A, C, sx, sy);
    let nx = D3[0], ny = D3[1];
    const nl = hyp(nx, ny);
    if (nl > 1e-3 && (nx * hx + ny * hy) / nl > 0.3) { nx = nx / nl + hx * 0.6; ny = ny / nl + hy * 0.6; } else { nx = hx; ny = hy; }
    // Straight out from the lens, a little across it as well.
    const rx = A.cx - lx, ry = A.cy - ly, rl = hyp(rx, ry) || 1;
    const out = (hx * rx + hy * ry) / rl;
    if (Math.abs(out) > 0.7) {
      const tx = -ry / rl, ty = rx / rl;
      if (!P.side) P.side = hx * tx + hy * ty >= 0 ? 1 : -1;
      const w = K.aside * P.side * Math.sign(out);
      nx += tx * w; ny += ty * w;
    }
    const l = hyp(nx, ny) || 1; nx /= l; ny /= l;
    let need = needOf(A, C, sx, sy, nx, ny, R);
    const px = (C.vx - A.vx) * K.ahead, py = (C.vy - A.vy) * K.ahead;
    if (px * nx + py * ny < 0) need = Math.max(need, needOf(A, C, sx + px, sy + py, nx, ny, R * 0.9));
    if (need <= 1e-5) return;
    // The man further from the lens gives way.
    const ga = U.give * (out > 0.2 ? K.inner : 1), gc = V.give * (out < -0.2 ? K.inner : 1);
    if (ga + gc <= 0) return;
    const a = (need * ga) / (ga + gc), c = need - a;
    U.gx -= nx * a; U.gy -= ny * a; V.gx += nx * c; V.gy += ny * c;
  }

  return {
    drop() { all.clear(); pairs.clear(); },
    // `list`: guard.js's men from index 1 on, their joints already moved
    // by (x, y). Moves them on in place.
    keep(list, s, plan, dt, k, fresh, shift) {
      const K = FIT;
      if (fresh) { all.clear(); pairs.clear(); }
      tick++;
      n = 0;
      for (let i = 1; i < list.length; i++) men[n++] = read(list[i], plan, dt, k);
      if (fresh || dt > 0) {
        const T = s.tackle, t = s.t || 0;
        if (T && T.helpers) for (const h of T.helpers) { const M = manAt(idOf(h)); if (M && t >= h.t - 0.1) { M.pile = true; M.give = K.pile; } }
        for (let i = 0; i < n; i++) {
          const M = men[i];
          if (M.mate != null) join(M.id, M.mate);
          const H = s.byId ? mateNow(s.byId[M.id]) : null;
          if (H && H.P && H.w > 0.2 && M.mate != null) join(M.id, H.id);
        }
        if (s.phase !== "dead" && s.fights) for (const f of s.fights) {
          if (t < f.t0 || (f.t1 != null && t > f.t1)) continue;
          const h = fightHelpAt(f, t), A = h != null ? manAt(f.on) : null;
          if (A && A.mate != null) join(f.on, h);
        }
        units.length = 0;
        for (let i = 0; i < n; i++) {
          const M = men[i], U = (M.U = root(M));
          if (U === M) { units.push(M); M.lead = M; M.cnt = 0; }
        }
        const fade = K.back * k * dt;
        for (let i = 0; i < n; i++) {
          const M = men[i], U = M.U;
          // A block goes as far as its furthest pushed man, and keeps him leading.
          const score = hyp(M.ox, M.oy) + (M.led ? 0.15 * k : 0);
          if (U.cnt === 0 || score > U.score) { U.lead = M; U.score = score; }
          U.cnt++;
        }
        for (const U of units) {
          const L = U.lead, l = hyp(L.fx, L.fy), q = l > 1e-6 ? Math.max(0, l - fade) / l : 0;
          U.bx = L.ox; U.by = L.oy;
          U.gx = L.ox + L.fx * q; U.gy = L.oy + L.fy * q;
          U.give = L.give;
        }
        for (let i = 0; i < n; i++) men[i].led = men[i].U.cnt > 1 && men[i].U.lead === men[i];
        const reach = 4 * k, live = [];
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          const A = men[i], C = men[j];
          const key = A.slot < C.slot ? A.slot * 256 + C.slot : C.slot * 256 + A.slot;
          if (A.U === C.U || (A.pile && C.pile) || ((A.hit || A.pile) && (C.hit || C.pile))) { pairs.set(key, { R: 0, side: 0, tick }); continue; }
          if (Math.abs(A.ax - C.ax) > reach || Math.abs(A.ay - C.ay) > reach) continue;
          let P = pairs.get(key);
          if (!P) pairs.set(key, (P = { R: 9, side: 0, tick }));
          else if (P.R < 9) P.R += K.rise * k * dt * (tick - P.tick);
          P.tick = tick;
          if (Math.abs(A.U.gx - C.U.gx) + Math.abs(A.U.gy - C.U.gy) < 0.02 * k && !A.U.bx && !A.U.by && !C.U.bx && !C.U.by) continue;
          live.push(A, C, P);
        }
        for (let p = 0; p < K.passes; p++) {
          for (let i = 0; i < live.length; i += 3) part(live[i], live[i + 1], live[i + 2], k, plan.x, plan.y);
          for (const U of units) {
            const x = U.gx - U.bx, y = U.gy - U.by, l = hyp(x, y), most = K.most * k;
            if (l > most) { U.gx = U.bx + (x * most) / l; U.gy = U.by + (y * most) / l; }
          }
        }
        for (let i = 0; i < n; i++) {
          const M = men[i], tx = M.U.gx - M.ox, ty = M.U.gy - M.oy;
          if (fresh) { M.fx = tx; M.fy = ty; continue; }
          if (hyp(tx - M.fx, ty - M.fy) < 1e-5 && !M.fvx && !M.fvy) continue;
          const acc = K.accel * k, steps = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / steps, cap = acc * h;
          for (let j = 0; j < steps; j++) {
            const ex = tx - M.fx, ey = ty - M.fy, e = hyp(ex, ey);
            const v = e > 1e-6 ? Math.min(K.out * k, Math.sqrt(1.6 * acc * e), e / h) / e : 0;
            let dx = ex * v - M.fvx, dy = ey * v - M.fvy;
            const dl = hyp(dx, dy);
            if (dl > cap) { dx *= cap / dl; dy *= cap / dl; }
            M.fvx += dx; M.fvy += dy; M.fx += M.fvx * h; M.fy += M.fvy * h;
          }
          if (hyp(tx - M.fx, ty - M.fy) < 2e-3 && hyp(M.fvx, M.fvy) < acc / 60) { M.fx = tx; M.fy = ty; M.fvx = M.fvy = 0; }
        }
      }
      for (let i = 0; i < n; i++) {
        const M = men[i];
        if (Math.abs(M.fx) + Math.abs(M.fy) < 1e-4) continue;
        M.e.x += M.fx; M.e.y += M.fy;
        shift(M.e.J, M.fx, M.fy);
        const at = plan.drawn && plan.drawn.get(M.id);
        if (at) { at[0] += M.fx; at[1] += M.fy; }
      }
    },
  };
}

// Moves the push H (x, y) toward (gx, gy) at up to `most` yards a second,
// gathering and shedding speed so that nobody sets off or stops dead.
export function easePush(H, gx, gy, most, dt, hit, grows) {
  if (!(dt > 0)) return;
  if (grows && !hit) most *= FIT.pace;
  const acc = hit ? FIT.hitGrip : FIT.grip, steps = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / steps;
  if (H.vx === undefined) H.vx = H.vy = 0;
  for (let i = 0; i < steps; i++) {
    const ex = gx - H.x, ey = gy - H.y, e = hyp(ex, ey);
    const v = e > 1e-6 ? Math.min(most, Math.sqrt(1.6 * acc * e), e * 30) / e : 0;
    let dx = ex * v - H.vx, dy = ey * v - H.vy;
    const d = hyp(dx, dy), cap = acc * h;
    if (d > cap) { dx *= cap / d; dy *= cap / d; }
    H.vx += dx; H.vy += dy; H.x += H.vx * h; H.y += H.vy * h;
  }
  if (hyp(gx - H.x, gy - H.y) < 2e-3 && hyp(H.vx, H.vy) < acc / 120) { H.x = gx; H.y = gy; H.vx = H.vy = 0; }
}
