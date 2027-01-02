// Room in front of the helmet camera while the quarterback runs with the
// ball and as he is brought down. The eye guard (anim/guard.js) only keeps
// bodies out of the lens, which still lets a tackler's helmet fill the
// picture. Here a defender who closes inside `from` yards is eased back
// along the ground, the more the nearer he comes, so his helmet and trunk
// stay about `least` yards off and he still reads as making the tackle.
//
// Only the live helmet view of First Person (`steadyEye`), only once he
// can no longer throw, and only defenders. Once he is going down,
// down-room.js takes over.
import { fallTold } from "../../js/gameday/down-view.js";
import { createDownRoom } from "./down-room.js";
import { createDownFit, fitsDown } from "./down-fit.js";

// Yards from the lens to the middle of a helmet. `trunk` is how much
// nearer a trunk may come; `most` the furthest anyone is moved; `out` and
// `back` yards a second he may be moved off and let back; `rise` seconds
// to come in after he takes off; `turn` radians a second.
export const ROOM = Object.freeze({ from: 1.35, least: 0.62, trunk: 0.15, most: 0.55, out: 9, back: 1.5, rise: 0.15, turn: 3, under: 0.3, behind: 0.5 });

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// How far off a point `d` yards from the lens is shown. Unchanged from
// ROOM.from out, and never nearer than ROOM.least.
export function eased(d) {
  if (d >= ROOM.from) return d;
  const span = ROOM.from - ROOM.least;
  return ROOM.least + span * Math.exp((d - ROOM.from) / span);
}

// Whether this frame is the live view from the running quarterback's
// helmet. `view` is the one core.js hands to contact.
export function running(view) {
  const f = view && view.frame, s = view && view.live;
  if (!f || !s || !f.steadyEye || !s.qb || f.eyes !== s.qb.id) return false;
  if (f.replay || f.tape || view.tape || view.replay || f.contactReplay || f.pacedFall || f.coach || f.seek || f.handover || f.vision || f.huddle) return false;
  if (!s.qbRunner) return false;
  if (s.phase === "live") return !!s.ball && s.ball.state === "held";
  return s.phase === "dead" && !!s.result && s.result.kind === "scramble";
}

// How far along (ax, ay) the point at (x, y, z) from the lens has to go.
function need(x, y, z, slack, ax, ay) {
  const d = Math.hypot(x, y, z), want = eased(d + slack) - slack;
  if (want <= d) return 0;
  const b = x * ax + y * ay;
  // No more than a little over the shortfall when he is under the lens.
  return Math.min((want - d) * 1.4, -b + Math.sqrt(Math.max(0, b * b + want * want - d * d)));
}

function shift(J, x, y) {
  for (const p of [J.pelvis, J.chest, J.neck, J.head]) { p[0] += x; p[1] += y; }
  for (const A of J.arms) for (const p of [A.sh, A.elbow, A.hand]) { p[0] += x; p[1] += y; }
  for (const L of J.legs) for (const p of [L.hip, L.knee, L.ankle, L.toe]) { p[0] += x; p[1] += y; }
}

export function createTackleRoom() {
  const held = new Map(); // id -> { s, way }
  const down = createDownRoom(), fit = createDownFit();
  let on = 0, of = null, who = null, fresh = false, plan = null;
  const drop = () => { held.clear(); down.drop(); fit.drop(); on = 0; plan = null; };

  // Once a frame. Returns whether anyone may be moved on it.
  function begin(view, me, eye, cut) {
    const f = view && view.frame, s = view && view.live;
    if (!eye || !f || !s || f.replay || f.tape || view.tape || view.replay || f.contactReplay || f.pacedFall || f.handover) { drop(); of = who = null; return false; }
    const live = running(view);
    if (cut || of !== s.offense || who !== me) drop();
    fresh = !!cut && live;
    if (fresh) on = 1;
    of = s.offense; who = me;
    const dt = clamp(view.dt || 0, 0, 0.1);
    plan = f.steadyEye && s.qb && f.eyes === s.qb.id && !f.coach && !f.vision && !f.seek && (s.phase === "dead" || (s.phase === "live" && s.tackle)) ? fallTold(s) : null;
    if (plan) { fresh = !!cut; return true; }
    on = clamp(on + (live ? dt : -dt) / ROOM.rise, 0, 1);
    return on > 0 || held.size > 0;
  }

  // Moves one defender's stand-in joints J (as guard.js builds them) and
  // returns [x, y], or null when he stays where he is.
  function push(id, J, eye, view, lens) {
    const k = Math.max(1, view.scale || 1), dt = clamp(view.dt || 0, 0, 0.1);
    const was = held.get(id);
    if (plan) {
      const o = down.push(id, J, plan, dt, k, fresh, was ? [Math.cos(was.way) * was.s * k, Math.sin(was.way) * was.s * k] : null, fitsDown(view.live));
      if (o) shift(J, o[0], o[1]);
      return o;
    }
    const hx = J.head[0] - eye[0], hy = J.head[1] - eye[1], hz = J.head[2] - eye[2];
    const px = J.pelvis[0] - eye[0], py = J.pelvis[1] - eye[1], pz = J.pelvis[2] - eye[2];
    const cx = J.chest[0] - eye[0], cy = J.chest[1] - eye[1], cz = J.chest[2] - eye[2];
    if (!was && Math.hypot(hx, hy) > (ROOM.from + 0.6) * k) return null;

    // Away from the lens toward his body, leaning on his hips.
    const bx = px * 0.65 + hx * 0.35, by = py * 0.65 + hy * 0.35, far = Math.hypot(bx, by);
    let way = far > 1e-3 ? Math.atan2(by, bx) : was ? was.way : Math.PI / 2;
    if (was && was.s > 1e-3) way = far > ROOM.under * k ? was.way + clamp(wrap(way - was.way), -ROOM.turn * dt, ROOM.turn * dt) : was.way;
    const ax = Math.cos(way), ay = Math.sin(way);

    // The nearest point of his trunk.
    const tx = cx - px, ty = cy - py, tz = cz - pz, len = tx * tx + ty * ty + tz * tz;
    const t = len > 1e-9 ? clamp(-(px * tx + py * ty + pz * tz) / len, 0, 1) : 0;
    let s = Math.max(need(hx / k, hy / k, hz / k, 0, ax, ay), need((px + tx * t) / k, (py + ty * t) / k, (pz + tz * t) / k, ROOM.trunk, ax, ay));
    // Less for a man out of the picture.
    if (lens && lens.fwd) {
      const n = Math.hypot(lens.fwd[0], lens.fwd[1]), h = Math.hypot(hx, hy);
      if (n > 0.2 && h > 0.1) s *= ROOM.behind + (1 - ROOM.behind) * smooth(((hx * lens.fwd[0] + hy * lens.fwd[1]) / (n * h) + 0.3) / 0.6);
    }
    const knee = ROOM.most * 0.7;
    if (s > knee) s = ROOM.most - (ROOM.most - knee) * Math.exp((knee - s) / (ROOM.most - knee));
    s *= smooth(on);
    const before = was ? was.s : 0;
    if (!fresh) s = s > before ? Math.min(s, before + ROOM.out * dt) : Math.max(s, before - ROOM.back * dt);
    if (s <= 1e-4) { held.delete(id); return null; }
    held.set(id, { s, way });
    const x = ax * s * k, y = ay * s * k;
    shift(J, x, y);
    return [x, y];
  }

  // Whether the men moved off the lowered view are kept apart (down-fit.js).
  const fits = (view) => !!plan && fitsDown(view.live);
  function keep(list, view) { fit.keep(list, view.live, plan, clamp(view.dt || 0, 0, 0.1), Math.max(1, view.scale || 1), fresh, shift); }

  return { begin, push, fits, keep, get all() { return !!plan; }, holds: (id) => held.has(id) || down.holds(id) };
}
