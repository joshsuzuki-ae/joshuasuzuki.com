// What the new renderer remembers of the quarterback's head turn through
// a play-action fake. `frame.headTurn` (turnTold in
// qb/fp/js/camera/head-turn.js) is only there while the drawn camera is
// turned, so each reader keeps a track of its own for the whole snap.
// Until a turn is told, step() gives null and nothing changes.
//
// Yaw is + to the left. `aim` is across the picture, -1 left to 1 right.
import { clamp, smooth, wrap, damp } from "../locomotion/math.js";

const num = (v, most) => (Number.isFinite(v) ? clamp(v, -most, most) : 0);
const fakes = (s) => { const d = s && s.drop; return !!d && d.fake > 0 && !(d.mesh || d.run || d.rpo || d.option || d.shovel) && !!s.qb; };
const off = (f) => !f || f.replay || f.tape || f.contactReplay || f.pacedFall || f.coach || f.seek || f.handover || f.huddle;

export function createTrack() {
  let T = null;
  return {
    get now() { return T; },
    reset() { T = null; },
    // Once a frame. Returns the track, or null on a snap with no turn.
    //   yaw    radians the turn adds to the camera now
    //   d      radians it added since the last frame
    //   speed  radians a second
    //   w      0..1, eased, how far the turn has the head
    //   live   whether the turn is still drawn
    //   cut    "" or what cut it short, kept for the rest of the snap
    //   cutAt  seconds since the snap when it was cut
    //   from   seconds since the snap when it was first told
    step(f, s, dt) {
      const told = f && f.headTurn;
      if (!T && !told) return null;
      if (!s || off(f) || s.phase === "presnap" || s.tape || f.eyes !== (s.qb && s.qb.id) || !fakes(s)) { T = null; return null; }
      const of = s.offense || s, t = s.t || 0, h = clamp(dt || 0, 0, 0.1);
      if (T && (T.of !== of || t < T.t - 0.05)) T = null;
      const ok = told && Number.isFinite(told.yaw);
      if (!T) {
        if (!ok) return null;
        T = { of, t, from: t, yaw: 0, d: 0, speed: 0, on: 0, w: 0, live: true, cut: "", cutAt: -1, side: 0, way: 0, fake: s.drop.fake, kind: "", fresh: true };
      } else T.fresh = false;
      const yaw = ok ? wrap(told.yaw) : 0;
      T.d = wrap(yaw - T.yaw); T.yaw = yaw; T.t = t; T.live = !!ok;
      if (ok) {
        T.on = clamp(num(told.on, 1), 0, 1);
        T.speed = num(told.speed, 40);
        T.side = Math.sign(num(told.side, 1)) || T.side;
        T.way = Math.sign(num(told.way, 1)) || T.way;
        if (told.fake > 0) T.fake = clamp(told.fake, 0.2, 3);
        T.kind = told.kind || T.kind;
        if (told.cut) cutTrack(T, String(told.cut));
      } else { T.on = 0; T.speed = 0; }
      // A model may turn the head without saying how far it has it.
      const want = ok ? Math.max(T.on, smooth(0.05, 0.9, Math.abs(yaw))) : 0;
      T.w += clamp(want - T.w, -3 * h, 6 * h);
      return T;
    },
  };
}

export function cutTrack(T, why) {
  if (!T.cut) { T.cut = why; T.cutAt = T.t; }
  else if (why === "throw") T.cut = why;
}

// What in the play itself ends the fake early, or "".
export function broken(s, windup, free = false) {
  if (s.phase !== "live" || !s.ball || s.ball.state !== "held" || s.throwQueue || windup) return "throw";
  return s.qbRunner || s.scramble || s.tucked || s.escapeDir || free ? "move" : "";
}

// The back the fake is for. Only his own place is read.
export function backOf(s) {
  const rb = (s.byRole && s.byRole.rb) || (s.offense || []).find((p) => p.pos === "RB" || p.role === "rb") || null;
  return rb && rb.side !== "D" ? rb : null;
}

// ---- The offer.
export const createOffer = () => ({ aim: 0, v: 0, set: false, keep: 1, lean: 0, size: -1, came: 0 });

// How much of the fake is shown at `t`: out from `go` over `reach`, held
// until `back`, home by `home`.
export const offerAt = (P, t) => smooth(P.go, P.go + P.reach, t) * (1 - smooth(P.back, P.home, t));

// The spot the ball is offered to, from the camera at (x, y). It lies on
// the side of him the turn says the back goes by on (`T.side`), and keeps
// pace with the back up and down the field. `list` holds the drawn players.
export const MESH_OUT = 0.95, MESH_FAR = 1.35, MESH_AHEAD = 2.2;
export function meshSpot(T, s, list, x, y) {
  const rb = backOf(s), q = s.qb;
  let it = null;
  if (rb && list) for (const o of list) if (o.p && o.p.id === rb.id) { it = o; break; }
  const b = it || rb, lead = 0.08;
  let dx = b ? b.x - q.x : 0, dy = b ? b.y - q.y : -0.8;
  if (rb) {
    const vx = (rb.vx || 0) - (q.vx || 0), vy = (rb.vy || 0) - (q.vy || 0);
    // Still well behind, he is met nearer where he will come by.
    const soon = lead + (dy < -1 && vy > 1.5 ? Math.min(0.5, (-dy - 1) / vy) * 0.4 : 0);
    dx += vx * soon; dy += vy * soon;
  }
  // +1 in yaw is -x on the field.
  const nx = -T.side;
  if (nx) dx = nx * clamp(dx * nx, MESH_OUT, MESH_FAR);
  // Gone on upfield, he is still offered the ball where he went by.
  dy = Math.min(dy, MESH_AHEAD);
  return [q.x + dx - x, q.y + dy - y];
}

// Where across the picture the ball is offered. (x, y) is the camera and
// `face` the way the hands face. A spot behind the picture keeps the side
// it left on, and the aim never swings faster than an arm would.
export function aimOffer(O, T, s, list, x, y, face, dt, still = false) {
  const [dx, dy] = meshSpot(T, s, list, x, y);
  // The arms go where the head is going.
  face += clamp(T.speed * 0.06, -0.3, 0.3);
  const c = Math.cos(face), n = Math.sin(face);
  const ahead = dx * c + dy * n, right = dx * n - dy * c, far = Math.hypot(ahead, right);
  const a = Math.atan2(right, ahead);
  let goal = Math.tanh(a / 0.6) * smooth(0.1, 0.6, far);
  if (Math.abs(a) > 2.2) {
    // Round behind, the side already taken holds.
    const side = O.set && Math.abs(O.aim) > 0.15 ? Math.sign(O.aim) : T.side ? -T.side : Math.sign(a) || 1;
    goal += (side - goal) * smooth(2.2, 2.8, Math.abs(a));
  }
  if (!O.set) { O.aim = goal; O.v = 0; O.set = true; return O.aim; }
  if (still || !(dt > 0)) return O.aim;
  const most = 5.5, want = clamp((goal - O.aim) * 11, -most, most);
  O.v += clamp(want - O.v, -55 * dt, 55 * dt);
  O.aim = clamp(O.aim + O.v * dt, -1, 1);
  return O.aim;
}

// How much of the reach to show: all of it when the back comes by while
// the ball is out, a token when he clearly will not (a quick fake, a back
// held to check before he releases). `left` is seconds until the reach
// ends. Judged by where he is and how fast he closes.
export const TOKEN = 0.45;
export function arrives(s, left) {
  const rb = backOf(s), q = s.qb;
  if (!rb) return 1;
  const dx = rb.x - q.x, dy = rb.y - q.y, vx = (rb.vx || 0) - (q.vx || 0), vy = (rb.vy || 0) - (q.vy || 0);
  const h = Math.max(0, left) + 0.12, vv = vx * vx + vy * vy;
  // The nearest he comes before then, allowing for him picking up speed.
  const at = vv > 0.25 ? clamp(-(dx * vx + dy * vy) / vv, 0, h) : 0;
  // On the measured movement the quarterback drives back at a back who
  // may still be waiting, so only the back's own speed counts there.
  const coming = s.physics === 2 ? rb.vy || 0 : vy;
  const miss = Math.hypot(0.7 * (dx + vx * at), dy + vy * at) - (dy < 0 && coming > 3.5 ? 1.2 * h : 0);
  return 1 - smooth(2, 3.3, miss);
}
export function sizeOffer(O, P, s, t, dt) {
  if (O.size >= 0 && t > P.back) return O.size;
  // Once he has been there the reach stays whole.
  const now = arrives(s, P.back - t);
  if (t > P.go) O.came = Math.max(O.came, now);
  const want = TOKEN + (1 - TOKEN) * Math.max(now, O.came);
  O.size = O.size < 0 || t <= P.go ? want : O.size + clamp(want - O.size, -2 * dt, 2 * dt);
  return O.size;
}

// The share of the offer left after the fake was cut short.
export function keepOffer(O, T, dt, over = 0.2) {
  if (T.cut) O.keep = Math.max(0, O.keep - dt / over);
  return smooth(0, 1, O.keep);
}

// A little weight in the hands as the head swings: radians they trail.
export function trailOf(O, T, dt, most = 0.035) {
  O.lean += (most * Math.tanh(-T.speed / 9) - O.lean) * damp(0.07, dt);
  return O.lean;
}

// On a boot's full spin, whether the head has gone on past the back.
// Only a full spin gets this far round on a boot. Call it once a frame;
// `face` is the way the head looks from (x, y).
export function passedBack(O, T, s, list, x, y, face) {
  O.spun = (O.spun || 0) + T.d;
  if (T.kind !== "boot" || T.cut || O.spun * T.way < 2.2) return false;
  const rb = backOf(s), b = rb && ((list && list.find((o) => o.p && o.p.id === rb.id)) || rb);
  const [dx, dy] = b ? [b.x - x, b.y - y] : meshSpot(T, s, list, x, y);
  return T.way * wrap(face - Math.atan2(dy, dx)) > 0.4;
}
