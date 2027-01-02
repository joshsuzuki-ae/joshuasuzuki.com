// Room between neighbouring blocks, and between the two men of one block
// as they let go after the whistle.
//
// A pair drawn off its simulated spots toward a neighbouring pair is held
// back from it. The whole pair moves together, so hands stay where they
// hold, and the one drawn further toward the other gives more. The
// second man of a double team keeps beside his teammate. Once the
// whistle has gone, the two men of a block step apart as they let go and
// stay apart while their own poses would lean into each other.
//
// The director calls `step()` once a tick, after every pose is made. The
// solvers go on seeing their own poses; only what is shown and recorded
// is moved, so replays match.
import { fightAt, fightHelpAt, gapOf } from "../../solid-read.js";
import { clamp, lerp, ramp, sat } from "../math.js";
import { DRIVE, DT, driven } from "./read.js";
import { drawnDx, drawnDy } from "./sway.js";

const hyp = (x, y) => Math.sqrt(x * x + y * y);
const HELD = new Set(["block", "release", "set"]);
const keyOf = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const axis = () => new Float64Array(6);

// The trunk's axis, pelvis to the base of the neck.
function axisOf(o, P, k = 1, dx = 0, dy = 0) {
  const a = P.p[1], b = P.p[5];
  o[0] = a[0] * k + dx; o[1] = a[1] * k + dy; o[2] = a[2] * k;
  o[3] = b[0] * k + dx; o[4] = b[1] * k + dy; o[5] = b[2] * k;
  return o;
}
function mixAxis(o, A, B, w) { for (let i = 0; i < 6; i++) o[i] = A[i] + (B[i] - A[i]) * w; return o; }
function spotAxis(o, x, y) { o[0] = o[3] = x; o[1] = o[4] = y; o[2] = 0.95; o[5] = 1.5; return o; }

// How far axis B must move along (fx, fy) to stand `R` off axis A, with
// B already moved (ox, oy). Negative with room to spare.
function need(A, B, ox, oy, fx, fy, R) {
  let most = -9;
  for (let i = 0; i <= 4; i++) {
    const u = i / 4, bx = B[0] + (B[3] - B[0]) * u + ox - A[0], by = B[1] + (B[4] - B[1]) * u + oy - A[1], bz = B[2] + (B[5] - B[2]) * u - A[2];
    // Each point of B against the point of A nearest it across F.
    const ax = A[3] - A[0], ay = A[4] - A[1], az = A[5] - A[2];
    const ac = -ax * fy + ay * fx, bc = -bx * fy + by * fx, L = ac * ac + az * az;
    const v = L > 1e-9 ? sat((ac * bc + az * bz) / L) : 0;
    for (let j = 0; j < 3; j++) {
      const w = j === 0 ? v : j === 1 ? 0 : 1;
      const dx = bx - ax * w, dy = by - ay * w, dz = bz - az * w, al = dx * fx + dy * fy;
      const off = dx * dx + dy * dy + dz * dz - al * al;
      if (off >= R * R) continue;
      const n = Math.sqrt(R * R - Math.max(0, off)) - al;
      if (n > most) most = n;
    }
  }
  return most;
}
const needBoth = (A, B, ox, oy, fx, fy, R) => Math.max(need(A, B, ox, oy, fx, fy, R), need(B, A, -ox, -oy, -fx, -fy, R));

// host: { scale, pairs, live, edits, recording, watch, raw(id), own(id), taken(id), man(p) }
export function createRoom(host) {
  const { scale, pairs, live, edits, recording, watch } = host;
  const men = new Map(), ties = new Map(), ways = new Map(), groups = [];
  const list = [], byId = new Map();
  let s = null, tick = 0, look = null, dead = -1;

  function manOf(id) {
    let M = men.get(id);
    if (!M) men.set(id, (M = { id, p: null, x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, hx: 0, hy: 0, on: null, sx: 0, sy: 0, raw: null, wasMeta: null, mx: 0, my: 0, ux: 0, uy: 0, helps: false, holds: false, side: 0, A: axis(), E: axis(), U: axis(), K: axis(), Z: axis(), lx: 0, ly: 0, rx: 0, ry: 0, k: 1, g: null, o: null, held: false, wasHeld: false, set: false, share: 0, meta: null, with: null, last: -1, seen: -1, carried: false, fresh: false }));
    return M;
  }
  function group(tied) { const g = { men: [], x: 0, y: 0, tied }; groups.push(g); return g; }
  function join(g, M) { M.g = g; g.men.push(M); }
  function tie(a, b, o = null) {
    const k = keyOf(a, b);
    let T = ties.get(k);
    if (!T) ties.set(k, (T = { a, b, at: tick, fx: 0, fy: 0, go: -1, o: null, turned: -1 }));
    T.at = tick; T.o = o;
    return T;
  }

  // Where a man is drawn this tick, before anything is moved here.
  function place(id, p) {
    const M = manOf(id), L = live.get(id), r = host.man(p);
    M.p = p; M.rx = r.x; M.ry = r.y; M.g = null; M.gx = M.gy = M.hx = M.hy = 0; M.helps = M.holds = false; M.side = 0; M.set = false; M.with = null; M.o = null;
    M.held = !!L && !L.edit && HELD.has(L.meta.kind);
    const ran = M.seen === tick - 1;
    M.seen = tick;
    if (M.held) {
      axisOf(M.A, L.P); M.k = L.P.k;
      M.share = L.share ?? L.mix ?? 1;
      M.E.set(M.A); M.U.set(M.A);
      M.set = L.meta.kind === "set";
    } else {
      if (L && !L.edit) return null;
      const P = host.raw(id), e = L && L.edit;
      if (P) { axisOf(M.A, P, 1 / scale, e ? e.dx : 0, e ? e.dy : 0); M.k = P.k / scale; }
      else {
        // Nobody watching: where his trunk last stood off his spot.
        if (M.last < 0 || tick - M.last > 200) spotAxis(M.A, r.x, r.y);
        else { const dx = r.x - M.lx, dy = r.y - M.ly; M.A.set(M.Z); M.A[0] += dx; M.A[3] += dx; M.A[1] += dy; M.A[4] += dy; }
      }
      M.E.set(M.A); M.U.set(M.A); M.share = 0;
      if (P) note(M);
    }
    // How his trunk travels, for a look ahead.
    const mx = (M.A[0] + M.A[3]) / 2, my = (M.A[1] + M.A[4]) / 2;
    if (ran && hyp(mx - M.mx, my - M.my) < 0.25) { M.ux += ((mx - M.mx) / DT - M.ux) * 0.4; M.uy += ((my - M.my) / DT - M.uy) * 0.4; }
    else M.ux = M.uy = 0;
    M.mx = mx; M.my = my;
    list.push(M); byId.set(id, M);
    return M;
  }
  function note(M) { M.Z.set(M.U); M.lx = M.rx; M.ly = M.ry; M.last = tick; }
  // What a replay is likely to show of a man on his way out of a block.
  function under(M, kept, U, w) {
    if (!U) return;
    axisOf(M.U, U);
    const e = M.p && edits.get(M.id);
    if (e && e.aside && e.now && live.get(M.id) && !live.get(M.id).of) { const dx = e.now.dx, dy = e.now.dy; M.U[0] += dx; M.U[3] += dx; M.U[1] += dy; M.U[4] += dy; }
    mixAxis(M.E, M.U, axisOf(M.K, kept), w);
    note(M);
  }
  const hidden = (id) => !!look && !look(id);
  const usable = (id) => { const p = s.byId && s.byId[id]; return p && !host.taken(id) && !(p.down > 0) ? p : null; };

  function gather() {
    list.length = 0; groups.length = 0; byId.clear();
    const t = s.t || 0;
    for (const o of pairs.values()) {
      if (o.kind !== "block") continue;
      const T = tie(o.a.id, o.b.id, o), c = o.c;
      const going = c.leaving && (c.share ?? c.weight) < 1;
      const g = going ? null : group(true);
      for (let i = 0; i < 2; i++) {
        const p = i ? o.b : o.a;
        if (host.taken(p.id) || hidden(p.id)) continue;
        const M = place(p.id, p);
        if (!M) continue;
        M.o = o; M.with = i ? o.a.id : o.b.id;
        if (going && o.went && c.kept) under(M, c.kept(i), o.went[i], c.share);
        join(g || group(false), M);
      }
      // The way apart, kept from while they held on.
      const A = byId.get(o.a.id), B = byId.get(o.b.id);
      if (A && B && (!going || (!T.fx && !T.fy))) aim(T, A, B);
      if (!going) T.go = -1; else if (T.go < 0) T.go = tick;
    }
    for (const [id, L] of live) {
      if (byId.has(id) || L.edit || !HELD.has(L.meta.kind) || hidden(id)) continue;
      const p = usable(id);
      if (!p) continue;
      const M = place(id, p);
      if (!M) continue;
      if (L.kept && M.share < 1) under(M, L.kept, host.own(id), M.share);
      const W = watch && watch.sets && watch.sets.get(id);
      const D = W && !W.out && W.c.double, on = W && !W.out ? (D && D.going) || W.c.hitting : null;
      if (on) {
        const O = byId.get(on);
        tie(id, on);
        if (O && O.with) tie(id, O.with);
        M.with = on; M.helps = true; M.holds = !D || D.id === on; M.side = D && D.going === on ? D.side || 0 : 0;
        // With hold of a rusher he goes where that pair goes.
        if (O && O.g.tied && D && D.id === on) { join(O.g, M); continue; }
      }
      join(group(false), M);
    }
    // Men of one fight in the simulation belong together.
    for (const M of list) {
      if (M.p.side === "O") continue;
      const f = fightAt(s, M.id, t, 0.3);
      if (!f || f.on !== M.id) continue;
      const T = ties.get(keyOf(f.by, f.on)), h = fightHelpAt(f, t);
      tie(f.by, f.on, T ? T.o : null);
      if (h) {
        tie(h, f.on); tie(h, f.by);
        const H = byId.get(h);
        if (H && !H.o && !H.helps) { H.with = f.on; H.helps = true; }
      }
    }
  }

  function aim(T, A, B) {
    let fx = (B.A[0] + B.A[3] - A.A[0] - A.A[3]) / 2, fy = (B.A[1] + B.A[4] - A.A[1] - A.A[4]) / 2;
    let l = hyp(fx, fy);
    if (l < 0.15) { fx = B.rx - A.rx; fy = B.ry - A.ry; l = hyp(fx, fy); }
    if (l < 1e-3) return;
    if (T.a !== A.id) { fx = -fx; fy = -fy; }
    T.fx = fx / l; T.fy = fy / l;
  }

  // Yards kept between two trunks' axes.
  const clearOf = (A, B, base) => (base + (gapOf(A.p, B.p) - 0.72) * DRIVE.room.bulk) * (A.k + B.k) / 2;

  function push(M, x, y) { M.g.x += x; M.g.y += y; }

  // Keeps the way out of one contact steady while it lasts, so that
  // nobody is sent through the other man to his far side.
  const F = [0, 0];
  function steady(k, fx, fy) {
    let W = ways.get(k);
    if (W && tick - W.at < 15) {
      if (fx * W.x + fy * W.y < 0.2) { fx = W.x; fy = W.y; }
      else { fx = lerp(W.x, fx, 0.15); fy = lerp(W.y, fy, 0.15); const l = hyp(fx, fy) || 1; fx /= l; fy /= l; }
    } else if (!W) ways.set(k, (W = { x: 0, y: 0, at: 0 }));
    W.x = F[0] = fx; W.y = F[1] = fy; W.at = tick;
    return F;
  }

  // What it takes to clear B of A now, or a moment on at the pace they close.
  function soonOf(A, B, ox, oy, fx, fy, C, both) {
    let d = needBoth(A.A, B.A, ox, oy, fx, fy, C);
    if (both) d = Math.max(d, needBoth(A.E, B.E, ox, oy, fx, fy, C));
    const h = DRIVE.room.look;
    if (h > 0) {
      let px = (B.ux - A.ux) * h, py = (B.uy - A.uy) * h;
      const l = hyp(px, py);
      if (l > 0.02) {
        if (l > 0.3) { px *= 0.3 / l; py *= 0.3 / l; }
        d = Math.max(d, needBoth(A.A, B.A, ox + px, oy + py, fx, fy, C * 0.95));
      }
    }
    return d;
  }

  // ---- The second man of a double team, beside his teammate and off the
  // rusher. He alone gives here.
  function helpers() {
    const R = DRIVE.room;
    if (!(R.mate > 0)) return;
    for (const H of list) {
      if (!H.helps) continue;
      const O = byId.get(H.with);
      if (!O || !O.o) continue;
      const A = byId.get(O.with);
      for (let it = 0; it < 2; it++) for (let j = 0; j < 2; j++) {
        const B = j ? O : A;
        if (!B) continue;
        if (j && !(R.rusher > 0)) continue;
        let fx = (H.A[0] + H.A[3] - B.A[0] - B.A[3]) / 2, fy = (H.A[1] + H.A[4] - B.A[1] - B.A[4]) / 2;
        if (!j) {
          // Across the pair, out to his own side of it.
          let ax = (O.A[0] + O.A[3] - A.A[0] - A.A[3]) / 2, ay = (O.A[1] + O.A[4] - A.A[1] - A.A[4]) / 2;
          const al = hyp(ax, ay) || 1; ax /= al; ay /= al;
          let sd = H.side;
          if (!sd) {
            sd = -fx * ay + fy * ax;
            if (Math.abs(sd) < 0.15) sd = -(H.rx - A.rx) * ay + (H.ry - A.ry) * ax;
            sd = sd < 0 ? -1 : 1;
          }
          const along = clamp(fx * ax + fy * ay, -0.5, 0.3) * 0.6;
          fx = -ay * sd + ax * along; fy = ax * sd + ay * along;
        }
        let l = hyp(fx, fy);
        if (l < 0.05) { fx = H.rx - B.rx; fy = H.ry - B.ry; l = hyp(fx, fy); if (l < 1e-3) continue; }
        const C = clearOf(H, B, j ? R.rusher : R.mate);
        let d = soonOf(B, H, H.hx, H.hy, fx / l, fy / l, C, false);
        if (d <= 0) continue;
        const W = steady(keyOf(B.id, H.id), fx / l, fy / l);
        d = soonOf(B, H, H.hx, H.hy, W[0], W[1], C, false);
        if (d <= 0) continue;
        H.hx += W[0] * d; H.hy += W[1] * d;
        const most = H.holds ? R.mateMost : R.most, m = hyp(H.hx, H.hy);
        if (m > most) { H.hx *= most / m; H.hy *= most / m; }
      }
    }
  }

  // ---- Neighbours.
  function neighbours() {
    const R = DRIVE.room, n = list.length;
    for (let it = 0; it < 3; it++) for (let i = 0; i < n; i++) {
      const A = list[i];
      for (let j = i + 1; j < n; j++) {
        const B = list[j];
        if (A.g === B.g || Math.abs(A.A[0] - B.A[0]) > 2 || Math.abs(A.A[1] - B.A[1]) > 2) continue;
        if (!R.set && ((A.set && !A.helps) || (B.set && !B.helps))) continue;
        const k = keyOf(A.id, B.id), T = ties.get(k);
        let ease = 1;
        if (T) {
          if (dead >= 0 || T.at === tick) continue;
          // Just parted, they are given a moment before they count as neighbours.
          ease = ramp((tick - T.at) * DT, R.grace * 0.4, R.grace);
          if (ease <= 0) continue;
        }
        const C = clearOf(A, B, R.clear) * ease;
        const ox = B.g.x + B.hx - A.g.x - A.hx, oy = B.g.y + B.hy - A.g.y - A.hy;
        // They part the way their simulated spots lie, turned a little
        // toward the way their bodies do.
        let rx = B.rx - A.rx, ry = B.ry - A.ry, rl = hyp(rx, ry);
        let dx = (B.A[0] + B.A[3] - A.A[0] - A.A[3]) / 2, dy = (B.A[1] + B.A[4] - A.A[1] - A.A[4]) / 2, dl = hyp(dx, dy);
        if (rl < 0.05 && dl < 0.05) continue;
        if (rl >= 0.05) { rx /= rl; ry /= rl; } else { rx = dx / dl; ry = dy / dl; }
        if (dl > 1e-3) { dx /= dl; dy /= dl; }
        const w = ramp(dl, 0.1, 0.4) * ramp(dx * rx + dy * ry, 0, 0.6) * 0.6;
        let wx = rx + (dx - rx) * w, wy = ry + (dy - ry) * w;
        const fl = hyp(wx, wy) || 1, sg = A.id < B.id ? 1 : -1, was = ways.get(k);
        wx /= fl; wy /= fl;
        let fx = wx, fy = wy;
        const kept = was && tick - was.at < 15;
        if (kept) { fx = was.x * sg; fy = was.y * sg; }
        const both = A.share < 1 || B.share < 1;
        let d = soonOf(A, B, ox, oy, fx, fy, C, both);
        if (d <= 0) continue;
        // Where their bodies have crossed over, they part the shorter way.
        if (dl > 0.15 && w < 0.5 && d > 0.1) {
          let bx = dx + rx * 0.25, by = dy + ry * 0.25;
          const bl = hyp(bx, by) || 1; bx /= bl; by /= bl;
          if (kept ? bx * fx + by * fy > 0.2 : soonOf(A, B, ox, oy, bx, by, C, both) < d * 0.6) { wx = bx; wy = by; }
        }
        if (!was || was.at !== tick) {
          const W = steady(k, sg * wx, sg * wy);
          fx = W[0] * sg; fy = W[1] * sg;
          d = soonOf(A, B, ox, oy, fx, fy, C, both);
          if (d <= 0) continue;
        }
        // How far each is drawn off his spot toward the other.
        const ta = Math.max(0, ((A.A[0] + A.A[3]) / 2 - A.rx + A.g.x) * fx + ((A.A[1] + A.A[4]) / 2 - A.ry + A.g.y) * fy);
        const tb = Math.max(0, -(((B.A[0] + B.A[3]) / 2 - B.rx + B.g.x) * fx + ((B.A[1] + B.A[4]) / 2 - B.ry + B.g.y) * fy));
        const ca = Math.max(0, Math.min(R.most + A.g.x * fx + A.g.y * fy, ta + R.spare)), cb = Math.max(0, Math.min(R.most - B.g.x * fx - B.g.y * fy, tb + R.spare));
        if (ca + cb <= 0) continue;
        // A man alone in his set gives more readily than a held pair.
        const wa = (ta + 0.1) * (A.g.tied ? 1 : 1.6), wb = (tb + 0.1) * (B.g.tied ? 1 : 1.6);
        d = Math.min(d, ca + cb);
        const da = clamp((d * wa) / (wa + wb), Math.max(0, d - cb), ca), db = d - da;
        push(A, -fx * da, -fy * da); push(B, fx * db, fy * db);
      }
    }
  }

  // ---- Letting go after the whistle.
  function parting() {
    const R = DRIVE.room, since = (tick - dead) * DT;
    const left = 1 - ramp(since, R.until, R.until + R.fade);
    if (left <= 0) return;
    for (const T of ties.values()) {
      if (dead - T.at > R.lately * 60) continue;
      const o = T.o && pairs.get(T.o.key) === T.o ? T.o : null;
      if (o && T.go < 0) continue;
      const pa = usable(T.a), pb = usable(T.b);
      if (!pa || !pb || hidden(T.a) || hidden(T.b) || pa.id === s.carrier || pb.id === s.carrier) continue;
      if (hyp(drawnDx(s, pa, pb), drawnDy(s, pa, pb)) > 2.5 * scale) continue;
      const A = byId.get(T.a) || place(T.a, pa), B = byId.get(T.b) || place(T.b, pb);
      if (!A || !B) continue;
      if (!A.g) join(group(false), A);
      if (!B.g) join(group(false), B);
      if (A.g.tied || B.g.tied) continue;
      if (!T.fx && !T.fy) aim(T, A, B);
      if (!T.fx && !T.fy) continue;
      if (T.go < 0) T.go = Math.max(dead, T.at);
      // Follows the way their own poses lie as they come apart.
      let ux = (B.U[0] + B.U[3] - A.U[0] - A.U[3]) / 2, uy = (B.U[1] + B.U[4] - A.U[1] - A.U[4]) / 2;
      const ul = hyp(ux, uy);
      if (ul > 0.2 && T.turned !== tick) {
        T.turned = tick; ux /= ul; uy /= ul;
        if (ux * T.fx + uy * T.fy > -0.2) {
          const fx = lerp(T.fx, ux, 0.08), fy = lerp(T.fy, uy, 0.08), l = hyp(fx, fy) || 1;
          T.fx = fx / l; T.fy = fy / l;
        }
      }
      const C = clearOf(A, B, R.part), ox = B.g.x - A.g.x, oy = B.g.y - A.g.y;
      const share = Math.min(A.share, B.share);
      let d = Math.max(needBoth(A.A, B.A, ox, oy, T.fx, T.fy, C), needBoth(A.E, B.E, ox, oy, T.fx, T.fy, C));
      // What their own poses will ask for is begun early.
      const soon = needBoth(A.U, B.U, ox, oy, T.fx, T.fy, C + R.ahead);
      d = Math.max(d, soon * ramp(1 - share, 0, 0.5));
      if (d <= 0) continue;
      d = Math.min(d, 2 * R.partMost) * ramp((tick - T.go) * DT, 0, R.rise) * left;
      push(A, -T.fx * d / 2, -T.fy * d / 2); push(B, T.fx * d / 2, T.fy * d / 2);
    }
  }

  function follow(M) {
    const R = DRIVE.room;
    let gx = M.gx, gy = M.gy;
    const l = hyp(gx, gy), most = dead >= 0 ? Math.max(R.most, R.partMost) : R.most;
    if (l > most) { gx *= most / l; gy *= most / l; }
    const out = gx * gx + gy * gy > M.x * M.x + M.y * M.y;
    const w = out ? R.stiff : M.held ? R.back : R.home;
    const top = out ? R.speed : R.slow;
    for (let i = 0; i < 2; i++) {
      const h = DT / 2;
      M.vx += ((gx - M.x) * w * w - 2 * w * M.vx) * h; M.vy += ((gy - M.y) * w * w - 2 * w * M.vy) * h;
      const v = hyp(M.vx, M.vy);
      if (v > top) { M.vx *= top / v; M.vy *= top / v; }
      M.x += M.vx * h; M.y += M.vy * h;
    }
    if (!gx && !gy && hyp(M.x, M.y) < 0.002 && hyp(M.vx, M.vy) < 0.02) M.x = M.y = M.vx = M.vy = 0;
  }

  function show(M) {
    const id = M.id, L = live.get(id), dx = M.x, dy = M.y;
    if (L && !L.edit) {
      const e = edits.get(id), was = !L.of && e && e.aside && e.now ? e.now : null;
      const d = [dx, dy, 0];
      L.of = null; L.P.shift(d); M.on = L; M.sx = dx; M.sy = dy;
      // The poses a fresh takeover is blended from.
      if (M.o && M.o.n === 1 && M.o.pre) {
        const q = M.o.pre[M.o.a.id === id ? 0 : 1];
        if (q && M.carried) {
          if (q.sync) q.sync.rows[0] = q.sync.rows[0].twin().shift(d);
          if (L.was === q.P) L.was = q.P.twin().shift(d);
          if (L.older && L.older === q.older) L.older = q.older.twin().shift(d);
        }
      } else if (M.carried && L.was && (M.fresh || (M.wasMeta && M.wasMeta !== L.meta))) { L.was = L.was.twin().shift(d); if (L.older) L.older = L.older.twin().shift(d); }
      recording.aside(id, ((was ? was.dx : 0) + dx) * scale, ((was ? was.dy : 0) + dy) * scale, true);
      M.meta = null;
      return;
    }
    if (L && L.edit) {
      M.on = L; M.raw = L.edit;
      L.edit = { ...L.edit, dx: L.edit.dx + dx, dy: L.edit.dy + dy };
      recording.nudge(id, tick, dx * scale, dy * scale);
      M.meta = null;
      return;
    }
    if (!M.meta) M.meta = { key: `room@${tick}`, kind: "space", role: "rush", partner: null, clip: null };
    const e = { role: "rush", w: 0, reach: 0, tx: M.rx, ty: M.ry, tz: 1.15, dx, dy };
    live.set(id, { edit: e, meta: M.meta, room: true });
    recording.edit(tick, id, M.meta, { ...e, tx: e.tx * scale, ty: e.ty * scale, tz: e.tz * scale, dx: dx * scale, dy: dy * scale });
  }

  return {
    men,
    // Before the tick's poses are made. Whatever a man taken into a
    // tackle keeps underneath is handed over unmoved.
    begin() {
      for (const M of men.values()) {
        const L = live.get(M.id);
        if (L && L.room) live.delete(M.id);
        else if (L && L === M.on && host.taken(M.id)) {
          if (L.edit) L.edit = M.raw;
          else L.P = L.P.twin().shift([-M.sx, -M.sy, 0]);
        }
        M.on = M.raw = null;
      }
    },
    step(state, now, seen) {
      if (!DRIVE.room.on || !driven(state) || !state.byId) return;
      s = state; tick = now; look = seen;
      if (s.phase === "dead" && dead < 0) dead = tick;
      if (!pairs.size && !live.size && !men.size && dead < 0) return;
      gather();
      helpers();
      neighbours();
      if (dead >= 0) parting();
      for (const g of groups) for (const M of g.men) { M.gx = g.x + M.hx; M.gy = g.y + M.hy; }
      for (const [id, M] of men) {
        if (M.seen !== tick) {
          M.gx = M.gy = 0; M.o = null;
          const L = live.get(id);
          M.held = !!L && !L.edit;
          if (!M.x && !M.y) { men.delete(id); continue; }
        }
        M.carried = !!(M.x || M.y);
        M.fresh = !M.wasHeld;
        M.wasHeld = M.held;
        follow(M);
        if (M.x || M.y) show(M);
        else M.meta = null;
        const L = live.get(id);
        M.wasMeta = L && !L.edit ? L.meta : null;
      }
      if (dead < 0 && tick % 60 === 0) {
        for (const [k, T] of ties) if (tick - T.at > 120) ties.delete(k);
        for (const [k, W] of ways) if (tick - W.at > 60) ways.delete(k);
      }
    },
    reset() { men.clear(); ties.clear(); ways.clear(); list.length = 0; groups.length = 0; byId.clear(); dead = -1; },
  };
}
