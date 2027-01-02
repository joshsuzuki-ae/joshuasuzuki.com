// Room round the helmet camera once the ball has left the quarterback's
// hands. The game used to take anyone within 1.3 yards out of the picture
// in a single frame. Now everyone stays drawn (fp/js/camera/mesh-keep.js),
// and whoever comes close is eased off along the ground, together with the
// man he is locked up with. The further the camera is carried above his
// head, the less room is needed.
import { clamp, smooth, wrap } from "../locomotion/math.js";
import { liveEyes } from "./room.js";

// Yards from the camera to the middle of a chest or helmet.
export const BYSTANDER = Object.freeze({ room: 1.15, soft: 0.4, ahead: 0.3, most: 1.1, out: 3.5, back: 1.5, accel: 18, rise: 0.4, turn: 3 });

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

export function createBystanders() {
  const held = new Map(), out = new Map();
  let on = 0, of = null, ex = 0, ey = 0, evx = 0, evy = 0, known = false;
  const drop = () => { held.clear(); out.clear(); on = 0; known = false; evx = evy = 0; };
  const take = (id, ax, ay) => { let o = held.get(id); if (!o) held.set(id, (o = { x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, ax, ay, at: [0, 0], m: null })); return o; };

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
    for (const o of held.values()) { o.gx = o.gy = 0; o.m = null; }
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
    // Whoever he is locked up with goes along.
    for (const o of held.values()) {
      const m = o.m, id = m && (o.gx || o.gy) ? partnerOf(m) : null;
      if (id == null || id === s.carrier || id === target || id === me) continue;
      let other = null;
      for (let i = 0; i < men.length; i++) if (men[i].id === id) { other = men[i]; break; }
      if (!other || other.intent.down) continue;
      const g = clamp(m.mix || 0, 0, 1), q = take(id, o.ax, o.ay);
      q.m = other;
      if (hyp(o.gx, o.gy) * g > hyp(q.gx, q.gy)) { q.gx = o.gx * g; q.gy = o.gy * g; q.ax = o.ax; q.ay = o.ay; }
    }
    out.clear();
    for (const [id, o] of held) {
      if (!o.m) { held.delete(id); continue; }
      if (fresh) { o.x = o.gx; o.y = o.gy; }
      else if (dt > 0) {
        const steps = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / steps;
        for (let i = 0; i < steps; i++) {
          let wx = (o.gx - o.x) * 10, wy = (o.gy - o.y) * 10;
          const v = hyp(wx, wy), most = hyp(o.gx, o.gy) > hyp(o.x, o.y) ? R.out : R.back;
          if (v > most) { wx *= most / v; wy *= most / v; }
          let dx = wx - o.vx, dy = wy - o.vy;
          const e = hyp(dx, dy), cap = R.accel * h;
          if (e > cap) { dx *= cap / e; dy *= cap / e; }
          o.vx += dx; o.vy += dy; o.x += o.vx * h; o.y += o.vy * h;
        }
      }
      if (!o.gx && !o.gy && hyp(o.x, o.y) < 0.004 && hyp(o.vx, o.vy) < 0.1) { held.delete(id); continue; }
      o.at[0] = o.x * k; o.at[1] = o.y * k;
      out.set(id, o.at);
    }
    return out.size ? out : null;
  };
}
