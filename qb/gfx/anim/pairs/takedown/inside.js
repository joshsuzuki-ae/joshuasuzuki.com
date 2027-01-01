// A tackle on a scramble seen from the quarterback's own helmet. The men
// who bring him down go down with his eye (layers/takedown/eye.js), held
// far enough off it that they read as making the tackle and never fill
// the picture.
import { EYE, ease, lerp, eyeFall, fromHelmet } from "../../layers/takedown/helmet.js";
import { clamp, wrap } from "../math.js";
import { bodyOf } from "../replay.js";

// Yards kept between the eye and a helmet, a trunk and a hand; the most a
// man is moved; yards a second he is moved off and let back.
const ROOM = { head: 0.85, trunk: 0.75, hand: 0.5, most: 1.3, out: 4, back: 0.8, turn: 2.5 };

export function createInside() {
  let on = null, held = new Map();
  const eye = [0, 0, 0];

  // How far along (ax, ay) a point at `p` must go to clear the eye by `r`.
  function need(p, r, ax, ay) {
    const x = p[0] - eye[0], y = p[1] - eye[1], z = p[2] - eye[2];
    if (x * x + y * y + z * z >= r * r) return 0;
    const b = x * ax + y * ay;
    return -b + Math.sqrt(Math.max(0, b * b + r * r - (x * x + y * y + z * z)));
  }

  return {
    // Once a frame of a tackle. Whether it is seen from inside.
    begin(f, take, t, x, y) {
      const s = f.state, P = take.P, id = P.R.carrier;
      const fits = P.kind !== "sack" && !f.replay && !f.tape && fromHelmet(f.frame, s) && f.frame.eyes === id &&
        (s.phase === "live" || (s.phase === "dead" && !!f.ctx && !!f.ctx.fallers && f.ctx.fallers.has(id)));
      if (!fits) { on = null; return false; }
      if (f.cut || on !== take) {
        // First seen past the whistle, the game's own fall stands.
        if (s.phase === "dead") { on = null; return false; }
        on = take; held = new Map();
      }
      const k = take.scale, fall = eyeFall(P, t), go = EYE.travel * k * ease(fall);
      eye[0] = x + Math.cos(P.F) * go; eye[1] = y + Math.sin(P.F) * go; eye[2] = lerp(1.75, EYE.low, fall) * k;
      return true;
    },
    end() { on = null; },
    // `Q` moved off the eye.
    clear(m, Q, dt, k) {
      const b = bodyOf(Q);
      let H = held.get(m.id);
      const bx = (b.pelvis[0] + b.head[0]) / 2 - eye[0], by = (b.pelvis[1] + b.head[1]) / 2 - eye[1];
      let way = Math.hypot(bx, by) > 0.15 * k ? Math.atan2(by, bx) : H ? H.way : m.bearing;
      if (H) way = H.way + clamp(wrap(way - H.way), -ROOM.turn * dt, ROOM.turn * dt);
      else held.set(m.id, (H = { way, s: -1 }));
      H.way = way;
      const ax = Math.cos(way), ay = Math.sin(way);
      const want = Math.min(ROOM.most * k, Math.max(need(b.head, ROOM.head * k, ax, ay), need(b.chest, ROOM.trunk * k, ax, ay), need(b.pelvis, ROOM.trunk * k, ax, ay),
        need(b.hands[0], ROOM.hand * k, ax, ay), need(b.hands[1], ROOM.hand * k, ax, ay)));
      H.s = H.s < 0 ? want : clamp(want, H.s - ROOM.back * k * dt, H.s + ROOM.out * k * dt);
      return this.again(m, Q);
    },
    // Another moment of him, moved as far.
    again(m, Q) {
      const H = held.get(m.id);
      return H && H.s > 1e-4 ? Q.twin().shift([Math.cos(H.way) * H.s, Math.sin(H.way) * H.s, 0]) : Q;
    },
  };
}
