// A tackle on the quarterback replayed from his helmet. That camera stays
// up over his body, leaves the body out and stands whoever brings him
// down off the lens, where his face is seen (fp/js/camera/replay-helmet.js,
// helmet-berth.js). So each tackler drives on at the lens from the spot
// the camera gave him and stays on his feet. Worked out from the moment
// alone, so that a scrub lands on the same picture.
import { bodyOf } from "../replay.js";
import { qa, qm } from "../math.js";

// Yards over the ground kept between the lens and his hips, and his
// helmet or chest; the share of the way from hips to chest that is set
// on the given spot.
const ROOM = { hips: 1.3, head: 1.15, soft: 0.3, mid: 0.4 };
const UP = [0, 0, 1];

// `d` held off at least `r`, eased in over `soft`.
function off(d, r, soft) {
  if (d >= r + soft) return d;
  return d <= r - soft ? r : d + ((r + soft - d) * (r + soft - d)) / (4 * soft);
}

// Whether this frame is such a replay.
export function fromLens(f, take) {
  const fr = f.frame, id = take.P.R.carrier;
  return !!fr && fr.eyes === id && !!(f.tape || fr.tape) && !!fr.hide && fr.hide.has(id) && !fr.coach;
}

// `Q` moved onto the spot `f.state` gives him and turned to the lens.
// `ahead`: seconds from now.
export function offLens(f, take, m, Q, lead, ahead = 0) {
  const s = f.state, c = s.byId[take.P.R.carrier], p = s.byId[m.id];
  if (!c || !p) return Q;
  const k = Math.max(1, take.scale), h = lead + ahead;
  const cx = c.x + (c.vx || 0) * h, cy = c.y + (c.vy || 0) * h;
  const x = p.x + (p.vx || 0) * h - cx, y = p.y + (p.vy || 0) * h - cy;
  const d = Math.hypot(x, y), way = d > 0.05 ? Math.atan2(y, x) : m.bearing, ax = Math.cos(way), ay = Math.sin(way);
  const b = bodyOf(Q);
  const mx = b.pelvis[0] + (b.chest[0] - b.pelvis[0]) * ROOM.mid, my = b.pelvis[1] + (b.chest[1] - b.pelvis[1]) * ROOM.mid;
  // Leaning in, he is held a little further off.
  const ox = Math.cos(m.bearing), oy = Math.sin(m.bearing);
  const reach = Math.min(0, (b.head[0] - mx) * ox + (b.head[1] - my) * oy, (b.chest[0] - mx) * ox + (b.chest[1] - my) * oy);
  const r = off(d, ROOM.hips * k, ROOM.soft * k), far = off(r + reach, ROOM.head * k, ROOM.soft * k) - reach;
  const turn = way - m.bearing, co = Math.cos(turn), si = Math.sin(turn), q = qa(UP, turn), tx = cx + ax * far, ty = cy + ay * far;
  const O = Q.twin();
  for (let i = 0; i < Q.p.length; i++) {
    const v = Q.p[i], vx = v[0] - mx, vy = v[1] - my;
    O.p[i] = [tx + vx * co - vy * si, ty + vx * si + vy * co, v[2]];
    O.q[i] = qm(q, Q.q[i]);
  }
  const rx = Q.root[0] - mx, ry = Q.root[1] - my;
  O.root = [tx + rx * co - ry * si, ty + rx * si + ry * co, 0];
  O.yaw = Q.yaw + turn;
  return O;
}
