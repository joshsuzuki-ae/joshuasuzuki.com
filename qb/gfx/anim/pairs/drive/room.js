// Room between neighbouring blocks, and between the two men of one block
// as they let go after the whistle.
//
// A pair drawn off its simulated spots toward a neighbouring pair is held
// back from it. The whole pair moves together, so hands stay where they
// hold, and the one drawn further toward the other gives more. Once the
// whistle has gone, the two men of a block step apart as they let go and
// stay apart while their own poses would lean into each other.
//
// The director calls `step()` once a tick, after every pose is made. The
// solvers go on seeing their own poses; only what is shown and recorded
// is moved, so replays match.
import { fightAt, fightHelpAt, gapOf } from "../../solid-read.js";
import { clamp, lerp, ramp, sat } from "../math.js";
import { DRIVE, DT, driven } from "./read.js";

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

// host: { scale, pairs, live, edits, recording, watch, raw(id), taken(id), man(p) }
export function createRoom(host) {
  const { scale, pairs, live, edits, recording, watch } = host;
  const men = new Map(), ties = new Map(), groups = [];
  const list = [], byId = new Map();
  let s = null, tick = 0, look = null, dead = -1;

  function manOf(id) {
    let M = men.get(id);
    if (!M) men.set(id, (M = { id, p: null, x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, A: axis(), E: axis(), U: axis(), K: axis(), Z: axis(), lx: 0, ly: 0, rx: 0, ry: 0, k: 1, g: null, o: null, held: false, wasHeld: false, set: false, share: 0, meta: null, with: null, last: -1, seen: -1, carried: false, fresh: false }));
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
    M.p = p; M.rx = r.x; M.ry = r.y; M.g = null; M.gx = M.gy = 0; M.set = false; M.with = null; M.o = null;
    M.held = !!L && !L.edit && HELD.has(L.meta.kind);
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
        M.with = on;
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
      if (h) { tie(h, f.on); tie(h, f.by); }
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

  // ---- Neighbours.
  function neighbours() {
    const R = DRIVE.room, n = list.length;
    for (let it = 0; it < 2; it++) for (let i = 0; i < n; i++) {
      const A = list[i];
      for (let j = i + 1; j < n; j++) {
        const B = list[j];
        if (A.g === B.g || Math.abs(A.A[0] - B.A[0]) > 2 || Math.abs(A.A[1] - B.A[1]) > 2) continue;
        if (A.set && B.set && !R.sets) continue;
        if ((A.set || B.set) && !R.set) continue;
        const k = keyOf(A.id, B.id), T = ties.get(k);
        if (T && (dead >= 0 || tick - T.at < R.grace * 60)) continue;
        const C = clearOf(A, B, R.clear);
        const ox = B.g.x - A.g.x, oy = B.g.y - A.g.y;
        // They part the way their simulated spots lie, turned a little
        // toward the way their bodies do.
        let rx = B.rx - A.rx, ry = B.ry - A.ry, rl = hyp(rx, ry);
        let dx = (B.A[0] + B.A[3] - A.A[0] - A.A[3]) / 2, dy = (B.A[1] + B.A[4] - A.A[1] - A.A[4]) / 2, dl = hyp(dx, dy);
        if (rl < 0.05 && dl < 0.05) continue;
        if (rl >= 0.05) { rx /= rl; ry /= rl; } else { rx = dx / dl; ry = dy / dl; }
        if (dl > 1e-3) { dx /= dl; dy /= dl; }
        const w = ramp(dl, 0.1, 0.4) * ramp(dx * rx + dy * ry, 0, 0.6) * 0.6;
        let fx = rx + (dx - rx) * w, fy = ry + (dy - ry) * w, fl = hyp(fx, fy) || 1;
        fx /= fl; fy /= fl;
        let d = needBoth(A.A, B.A, ox, oy, fx, fy, C);
        if (A.share < 1 || B.share < 1) d = Math.max(d, needBoth(A.E, B.E, ox, oy, fx, fy, C));
        if (d <= 0) continue;
        // How far each is drawn off his spot toward the other.
        const ta = Math.max(0, ((A.A[0] + A.A[3]) / 2 - A.rx) * fx + ((A.A[1] + A.A[4]) / 2 - A.ry) * fy + A.g.x * fx + A.g.y * fy);
        const tb = Math.max(0, -(((B.A[0] + B.A[3]) / 2 - B.rx) * fx + ((B.A[1] + B.A[4]) / 2 - B.ry) * fy + B.g.x * fx + B.g.y * fy));
        const ca = Math.min(R.most, ta + R.spare), cb = Math.min(R.most, tb + R.spare);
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
      if (hyp(pa.x - pb.x, pa.y - pb.y) > 2.5 * scale) continue;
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
      L.of = null; L.P.shift(d);
      // The poses a fresh takeover is blended from.
      if (M.o && M.o.n === 1 && M.o.pre) {
        const q = M.o.pre[M.o.a.id === id ? 0 : 1];
        if (q && M.carried) {
          if (q.sync) q.sync.rows[0] = q.sync.rows[0].twin().shift(d);
          if (L.was === q.P) L.was = q.P.twin().shift(d);
        }
      } else if (M.carried && L.was && !L.older && M.fresh) L.was = L.was.twin().shift(d);
      recording.aside(id, ((was ? was.dx : 0) + dx) * scale, ((was ? was.dy : 0) + dy) * scale, true);
      M.meta = null;
      return;
    }
    if (L && L.edit) {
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
    // Before the tick's poses are made.
    begin() { for (const M of men.values()) if (M.meta) { const L = live.get(M.id); if (L && L.room) live.delete(M.id); } },
    step(state, now, seen) {
      if (!DRIVE.room.on || !driven(state) || !state.byId) return;
      s = state; tick = now; look = seen;
      if (s.phase === "dead" && dead < 0) dead = tick;
      if (!pairs.size && !live.size && !men.size && dead < 0) return;
      gather();
      neighbours();
      if (dead >= 0) parting();
      for (const g of groups) for (const M of g.men) { M.gx = g.x; M.gy = g.y; }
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
      }
      if (dead < 0 && tick % 60 === 0) for (const [k, T] of ties) if (tick - T.at > 120) ties.delete(k);
    },
    reset() { men.clear(); ties.clear(); list.length = 0; groups.length = 0; byId.clear(); dead = -1; },
  };
}
