// Room round the helmet camera once the ball has left the quarterback's
// hands. The game used to take anyone within 1.3 yards out of the picture
// in a single frame. Now everyone stays drawn (fp/js/camera/mesh-keep.js),
// and whoever comes close is eased off along the ground, together with the
// man he is locked up with. The further the camera is carried above his
// head, the less room is needed. A man eased off who would still stand in
// the line of sight to the catch or the runner goes to one side of it,
// with everyone he is locked up with.
import { clamp, smooth, wrap } from "../locomotion/math.js";
import { mateNow } from "../pairs/fight/rep/mate.js";
import { liveEyes } from "./room.js";

// Yards from the camera to the middle of a chest or helmet.
export const BYSTANDER = Object.freeze({ room: 1.15, soft: 0.4, ahead: 0.3, most: 1.1, out: 3.5, back: 1.5, accel: 18, rise: 0.4, turn: 3 });

// The way out of the line of sight: yards kept clear either side of it,
// how near it he must come first, the furthest he is moved aside and in
// all, the room he leaves others, seconds looked ahead (alone and in a
// pair), and how fast he goes.
export const ASIDE = Object.freeze({ clear: 0.75, enter: 0.55, most: 1.0, total: 1.3, gap: 0.8, lead: 0.45, pair: 0.15, out: 4, back: 2.2, accel: 26 });

const hyp = Math.hypot;
const eased = (d) => {
  const R = BYSTANDER.room, S = BYSTANDER.soft;
  if (d >= R + S) return d;
  return d <= R - S ? R : d + ((R + S - d) * (R + S - d)) / (4 * S);
};
function need(x, y, ax, ay) {
  const d = hyp(x, y), want = eased(d);
  if (want <= d) return 0;
  const b = x * ax + y * ay;
  return Math.max(0, -b + Math.sqrt(Math.max(0, b * b + want * want - d * d)));
}

// Whether the ball has gone to someone else on this snap.
export function ballGone(s) {
  if (!s || !s.qb || s.carrier === s.qb.id) return false;
  if (s.phase === "air" || s.phase === "yac") return true;
  if (s.phase !== "dead") return false;
  const kind = s.result && s.result.kind;
  return kind !== "sack" && kind !== "scramble" && !!(s.throwInfo || s.run || s.rpoGave);
}

const W = [0, 0, 0];
function world(m, b) {
  const g = m.fk.gp, f = m.frame, c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k, x = g[b * 3], z = g[b * 3 + 2];
  W[0] = f.x + z * c - x * n; W[1] = f.y + z * n + x * c; W[2] = g[b * 3 + 1] * f.k;
  return W;
}
const partnerOf = (m) => (m.owned > 0 && !m.over && m.took && m.took.partner != null ? m.took.partner : null);

const manOf = (men, id) => { for (let i = 0; i < men.length; i++) if (men[i].id === id) return men[i]; return null; };

// The share of a move (dx, dy) from (x, y) that leaves `gap` to everyone
// but those moving together and the one looked from.
function spare(men, tracks, me, group, x, y, dx, dy, gap) {
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-8) return 1;
  let most = 1;
  for (let i = 0; i < men.length; i++) {
    const q = men[i];
    if (q.id === me || group.includes(q)) continue;
    const rx = q.frame.x - x, ry = q.frame.y - y;
    if (rx > 3.5 || rx < -3.5 || ry > 3.5 || ry < -3.5) continue;
    const w = world(q, 4), t = tracks.get(q.id);
    for (let j = 0; j < (t ? 2 : 1); j++) {
      const ex = w[0] - x + (j ? t.vx * 0.25 : 0), ey = w[1] - y + (j ? t.vy * 0.25 : 0), along = (ex * dx + ey * dy) / l2;
      if (along <= 0) continue;
      const d2 = ex * ex + ey * ey, lim = Math.min(gap, Math.sqrt(d2)), side2 = d2 - along * along * l2;
      if (side2 >= lim * lim) continue;
      most = Math.min(most, Math.max(0, along - Math.sqrt((lim * lim - side2) / l2)));
    }
  }
  return most;
}

// The second blocker holding a rusher in a double team, or null.
function helperOn(s, id) {
  const H = s.byId ? mateNow(s.byId[id]) : null;
  return H && H.P && H.w > 0.2 ? H.id : null;
}

// Everyone locked up with `m`, himself first: his partner and the second
// blocker of a double team.
function groupOf(men, s, m, free) {
  const group = [m];
  const add = (id) => {
    const q = id != null && free(id) ? manOf(men, id) : null;
    if (q && !q.intent.down && !group.includes(q)) { group.push(q); return q; }
    return null;
  };
  let mate = add(partnerOf(m));
  if (!mate) {
    // He may be the second blocker himself.
    for (let i = 0; i < men.length && !mate; i++) {
      const q = men[i];
      if (partnerOf(q) != null && Math.abs(q.frame.x - m.frame.x) < 3 && Math.abs(q.frame.y - m.frame.y) < 3 && helperOn(s, q.id) === m.id) mate = add(q.id);
    }
    if (mate) add(partnerOf(mate));
    return group;
  }
  add(helperOn(s, m.id) ?? helperOn(s, mate.id));
  return group;
}

export function createBystanders() {
  const held = new Map(), out = new Map(), sides = new Map(), tracks = new Map();
  let on = 0, of = null, ex = 0, ey = 0, evx = 0, evy = 0, known = false;
  const drop = () => { held.clear(); out.clear(); sides.clear(); tracks.clear(); on = 0; known = false; evx = evy = 0; };
  const take = (id, ax, ay) => { let o = held.get(id); if (!o) held.set(id, (o = { x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, ax, ay, at: [0, 0], m: null, aside: false, led: false })); return o; };

  // How fast a drawn body goes over the ground, as it is seen to.
  function track(id, x, y, dt) {
    let t = tracks.get(id);
    if (!t) { tracks.set(id, (t = { x, y, vx: 0, vy: 0, n: 0 })); return t; }
    if (dt > 0) {
      const vx = clamp((x - t.x) / dt, -9, 9), vy = clamp((y - t.y) / dt, -9, 9), a = t.n++ ? 1 - Math.exp(-dt * 15) : 1;
      t.vx += (vx - t.vx) * a; t.vy += (vy - t.vy) * a; t.x = x; t.y = y;
    }
    return t;
  }

  // Moves men eased off the camera, or about to be, out of the line to the man watched.
  function clearSight(men, me, s, cx, cy, k, share, target, dt, lens) {
    const A = ASIDE, R = BYSTANDER, id = target || (s.phase === "yac" && s.throwInfo && !s.rpoGave ? s.carrier : null), T = id && s.byId ? s.byId[id] : null;
    if (!T) return;
    const aim = target && s.ball && s.ball.target && Number.isFinite(s.ball.target.x) ? s.ball.target : null;
    let ux = (aim ? aim.x : T.x + (T.vx || 0) * 0.2) - cx, uy = (aim ? aim.y : T.y + (T.vy || 0) * 0.2) - cy;
    const far = hyp(ux, uy);
    if (!(far > 3 * k)) return;
    ux /= far; uy /= far;
    // Where the middle of the view lies off that line, as the head comes round.
    const f = lens && lens.fwd, fn = f ? hyp(f[0], f[1]) : 0, look = fn > 0.2 ? clamp((f[1] * ux - f[0] * uy) / fn, -0.6, 0.6) : 0;
    // Across the line, to its left.
    const lx = -uy, ly = ux, near = R.room + R.soft, gap = A.gap * k;
    const free = (q) => q !== id && q !== me && q !== s.carrier;
    for (let i = 0; i < men.length; i++) {
      const m = men[i];
      if (!free(m.id) || m.intent.down) continue;
      if (Math.abs(m.frame.x - cx) > 6 * k || Math.abs(m.frame.y - cy) > 6 * k) continue;
      let w = world(m, 4); const bx = w[0], by = w[1];
      w = world(m, 6);
      const mx = (bx + w[0]) / 2, my = (by + w[1]) / 2, t = track(m.id, mx, my, dt);
      let o = held.get(m.id);
      if (o && o.led) continue;
      const x = (mx - cx) / k, y = (my - cy) / k, vx = (t.vx - evx) / k, vy = (t.vy - evy) / k;
      // Only those who come close enough to be eased off. The shoves of a
      // pair locked up say little of where it is going.
      const lead = partnerOf(m) != null ? A.pair : A.lead;
      const px = vx * lead, py = vy * lead, l = px * px + py * py, u = l > 1e-6 ? clamp(-(x * px + y * py) / l, 0, 1) : 0;
      const close = 1 - smooth(near - 0.2, near + 0.1, hyp(x + px * u, y + py * u));
      if (close <= 0) continue;
      const along = x * ux + y * uy, off = x * lx + y * ly;
      const front = smooth(0, 0.5, along);
      if (front <= 0) continue;
      const group = groupOf(men, s, m, free);
      const drift = clamp((vx * lx + vy * ly) * 0.25, -0.4, 0.4);
      const at = group.map((q, j) => { if (!j) return [bx, by, off]; const c = world(q, 4); return [c[0], c[1], ((c[0] - cx) / k) * lx + ((c[1] - cy) / k) * ly]; });
      let lo = off, hi = off, mid = 0, nearest = Math.abs(off + drift), side = 0;
      for (let j = 0; j < at.length; j++) {
        const v = at[j][2];
        lo = Math.min(lo, v); hi = Math.max(hi, v); mid += v / at.length; nearest = Math.min(nearest, Math.abs(v));
        side = side || sides.get(group[j].id) || 0;
      }
      const raw = (sd) => { const low = sd > 0 ? lo : -hi; return Math.max(0, A.clear - Math.min(low, low + drift * sd)); };
      const room = (sd, d) => {
        const dx = lx * sd * d * k, dy = ly * sd * d * k;
        let r = 1;
        for (let j = 0; j < at.length && r > 0; j++) r = Math.min(r, spare(men, tracks, me, group, at[j][0], at[j][1], dx, dy, gap));
        return r;
      };
      if (!side) {
        // Chosen once he is about to stand in the way.
        if (nearest > A.enter && lo * hi > 0) continue;
        const cost = (sd) => {
          const d = raw(sd), over = -(mid + drift * 0.5) * sd;
          return d + (1 - room(sd, Math.min(d, A.most))) * 0.6 + look * sd * 0.4 + (over > 0.2 ? 10 : 0);
        };
        side = cost(1) <= cost(-1) ? 1 : -1;
      }
      for (const q of group) sides.set(q.id, side);
      // Never dragged across the line from well over on the other side.
      let d = Math.min(A.most, raw(side)) * front * close * (1 - smooth(0.2, 0.55, -mid * side));
      if (d <= 0.01) continue;
      d *= room(side, d) * share;
      if (d <= 0.01) continue;
      if (!o) { o = take(m.id, lx * side, ly * side); o.m = m; }
      // Aside first, and only then as far out as still keeps him off the camera.
      let gx = lx * side * d, gy = ly * side * d;
      const ax = x + px * u * 0.6 + gx, ay = y + py * u * 0.6 + gy;
      const more = Math.min(R.most, Math.max(need(x + gx, y + gy, ux, uy), need((bx - cx) / k + gx, (by - cy) / k + gy, ux, uy), need(ax, ay, ux, uy) * 0.8)) * share;
      gx += ux * more; gy += uy * more;
      const n = hyp(gx, gy);
      if (n > A.total) { gx *= A.total / n; gy *= A.total / n; }
      o.gx = gx; o.gy = gy; o.aside = true;
      for (let j = 1; j < group.length; j++) {
        const q = take(group[j].id, o.ax, o.ay);
        q.m = group[j]; q.gx = gx; q.gy = gy; q.ax = o.ax; q.ay = o.ay; q.aside = q.led = true;
      }
    }
  }

  // Returns a Map of id -> [x, y] in world yards, or null.
  return function clear(men, me, eye, cut, view, lens) {
    const s = view && view.state, f = view && view.frame;
    if (!eye || !liveEyes(f, s) || view.replay || view.tape || me !== s.qb.id) { if (of) { drop(); of = null; } return null; }
    if (cut || of !== s.offense) drop();
    of = s.offense;
    const R = BYSTANDER, k = Math.max(1, view.scale || 1), dt = clamp(view.dt || 0, 0, 0.1);
    // The camera as drawn, which may trail the eye or ride above it.
    const seen = lens && hyp(lens.x - eye[0], lens.y - eye[1]) < 3 * k ? lens : null;
    const cx = seen ? seen.x : eye[0], cy = seen ? seen.y : eye[1], cz = seen ? seen.z : eye[2];
    const live = ballGone(s);
    if (!live && on <= 0 && !held.size) { ex = cx; ey = cy; known = true; evx = evy = 0; return null; }
    if (known && dt > 0) {
      const a = 1 - Math.exp(-dt * 12);
      evx += (clamp((cx - ex) / dt, -8, 8) - evx) * a; evy += (clamp((cy - ey) / dt, -8, 8) - evy) * a;
    }
    ex = cx; ey = cy; known = true;
    const fresh = !!cut && live;
    on = fresh ? 1 : clamp(on + (live ? dt : -dt) / R.rise, 0, 1);
    const share = smooth(0, 1, on) * (1 - smooth(2.6, 3.6, cz / k));
    const target = s.phase === "air" && s.throwInfo ? s.throwInfo.targetId : null;
    for (const o of held.values()) { o.gx = o.gy = 0; o.m = null; o.aside = o.led = false; }
    const reach = (R.room + R.soft + 2.5) * k;
    for (let i = 0; i < men.length; i++) {
      const m = men[i];
      if (m.id === me) continue;
      let o = held.get(m.id);
      if (o) o.m = m;
      if (share <= 0 || (!o && (Math.abs(m.frame.x - cx) > reach || Math.abs(m.frame.y - cy) > reach))) continue;
      if (m.id === s.carrier || m.id === target || m.intent.down) continue;
      let w = world(m, 4); const bx = (w[0] - cx) / k, by = (w[1] - cy) / k;
      w = world(m, 6); const hx = (w[0] - cx) / k, hy = (w[1] - cy) / k;
      const x = (bx + hx) / 2, y = (by + hy) / 2;
      const I = m.intent, px = ((I.vx || 0) - evx) * R.ahead / k, py = ((I.vy || 0) - evy) * R.ahead / k;
      const l = px * px + py * py, u = l > 1e-6 ? clamp(-(x * px + y * py) / l, 0, 1) : 0;
      const nx = x + px * u, ny = y + py * u;
      if (!o && hyp(nx, ny) >= R.room + R.soft) continue;
      // Away from where he comes nearest, so he steps aside early.
      let ax = nx + x * 0.5, ay = ny + y * 0.5, n = hyp(ax, ay);
      if (n < 0.05) { ax = l > 1e-4 ? -py : 0; ay = l > 1e-4 ? px : 1; n = hyp(ax, ay); }
      ax /= n; ay /= n;
      if (!o) { o = take(m.id, ax, ay); o.m = m; }
      else if (hyp(o.x, o.y) > 0.03) {
        const was = Math.atan2(o.ay, o.ax), a = was + clamp(wrap(Math.atan2(ay, ax) - was), -R.turn * dt, R.turn * dt);
        ax = Math.cos(a); ay = Math.sin(a);
      }
      o.ax = ax; o.ay = ay;
      const far = Math.min(R.most, Math.max(need(bx, by, ax, ay), need(hx, hy, ax, ay), need(nx, ny, ax, ay) * 0.8)) * share;
      o.gx = ax * far; o.gy = ay * far;
    }
    const quick = (fresh ? 1 : smooth(0, 0.4, on)) * (1 - smooth(2.6, 3.6, cz / k));
    if (quick > 0) clearSight(men, me, s, cx, cy, k, quick, target, dt, seen);
    // Whoever he is locked up with goes along.
    for (const o of held.values()) {
      const m = o.m, id = m && (o.gx || o.gy) ? partnerOf(m) : null;
      if (id == null || id === s.carrier || id === target || id === me) continue;
      let other = null;
      for (let i = 0; i < men.length; i++) if (men[i].id === id) { other = men[i]; break; }
      if (!other || other.intent.down) continue;
      const g = clamp(m.mix || 0, 0, 1), q = take(id, o.ax, o.ay);
      q.m = other;
      if (o.aside || q.aside) continue;
      if (hyp(o.gx, o.gy) * g > hyp(q.gx, q.gy)) { q.gx = o.gx * g; q.gy = o.gy * g; q.ax = o.ax; q.ay = o.ay; }
    }
    out.clear();
    for (const [id, o] of held) {
      if (!o.m) { held.delete(id); sides.delete(id); continue; }
      if (fresh) { o.x = o.gx; o.y = o.gy; }
      else if (dt > 0) {
        const steps = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / steps;
        for (let i = 0; i < steps; i++) {
          let wx = (o.gx - o.x) * 10, wy = (o.gy - o.y) * 10;
          const v = hyp(wx, wy), most = o.aside ? ASIDE.out : hyp(o.gx, o.gy) > hyp(o.x, o.y) ? R.out : sides.has(id) ? ASIDE.back : R.back;
          if (v > most) { wx *= most / v; wy *= most / v; }
          let dx = wx - o.vx, dy = wy - o.vy;
          const e = hyp(dx, dy), cap = (o.aside ? ASIDE.accel : R.accel) * h;
          if (e > cap) { dx *= cap / e; dy *= cap / e; }
          o.vx += dx; o.vy += dy; o.x += o.vx * h; o.y += o.vy * h;
        }
      }
      if (!o.gx && !o.gy && hyp(o.x, o.y) < 0.004 && hyp(o.vx, o.vy) < 0.1) { held.delete(id); sides.delete(id); continue; }
      o.at[0] = o.x * k; o.at[1] = o.y * k;
      out.set(id, o.at);
    }
    return out.size ? out : null;
  };
}
