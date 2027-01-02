// A tackle or a sack seen from the quarterback's own helmet. The men who
// bring him down go down with his eye (layers/takedown/eye.js), held far
// enough off it that they read as making the tackle and never fill the
// picture. One who met him from in front stays in front, facing the lens,
// where the camera has said it will look (js/gameday/down-view.js). Men
// who join later are kept further off.
import { EYE, lerp, ease, eyeFall, fromHelmet } from "../../layers/takedown/helmet.js";
import { fallTold } from "../../../../js/gameday/down-view.js";
import { clamp, wrap, qa, qm } from "../math.js";
import { bodyOf } from "../replay.js";
import { fwdOf, B } from "../rig.js";

// Yards kept between the eye and a helmet, a trunk and a hand; the most a
// man is moved; yards a second he is moved off and let back.
const ROOM = { head: 0.95, trunk: 0.85, hand: 0.5, most: 1.4, out: 5, back: 0.8, turn: 2.5 };
// The man held in front: yards from the eye to his helmet at the hit and
// once down, how far round he may be brought, and seconds to get there.
// `join`: yards a later man is kept off. `edge`, `wide`: radians off the
// middle of the picture that others keep to. `round`: radians a later man
// is brought round from where he was drawn.
export const FRONT = { near: 0.95, far: 1.1, sack: 0.1, most: 0.9, come: 0.3, turn: 5, slant: 0.25, join: 2.4, edge: 1.2, wide: 1.2, round: 0.5 };
const UP = [0, 0, 1];

// The way his body faces over the ground, standing or lying.
function facing(Q, b) {
  const f = fwdOf(Q.q[B.spine_03]);
  const x = f[0] * 0.5 + (b.head[0] - b.pelvis[0]) * 2.5, y = f[1] * 0.5 + (b.head[1] - b.pelvis[1]) * 2.5;
  return Math.hypot(x, y) > 0.1 ? Math.atan2(y, x) : Q.yaw;
}

// `Q` turned about (px, py) and set down at (tx, ty).
function placed(H, Q) {
  const co = Math.cos(H.turn), si = Math.sin(H.turn), q = qa(UP, H.turn), O = Q.twin();
  for (let i = 0; i < Q.p.length; i++) {
    const v = Q.p[i], vx = v[0] - H.px, vy = v[1] - H.py;
    O.p[i] = [H.tx + vx * co - vy * si, H.ty + vx * si + vy * co, v[2]];
    O.q[i] = qm(q, Q.q[i]);
  }
  const rx = Q.root[0] - H.px, ry = Q.root[1] - H.py;
  O.root = [H.tx + rx * co - ry * si, H.ty + rx * si + ry * co, 0];
  O.yaw = Q.yaw + H.turn;
  return O;
}

export function createInside() {
  let on = null, held = new Map(), seen = null, state = null, t0 = 0, now = 0, fall = 0;
  const eye = [0, 0, 0];

  // How far along (ax, ay) a point at `p` must go to clear the eye by `r`.
  function need(p, r, ax, ay) {
    const x = p[0] - eye[0], y = p[1] - eye[1], z = p[2] - eye[2];
    if (x * x + y * y + z * z >= r * r) return 0;
    const b = x * ax + y * ay;
    return -b + Math.sqrt(Math.max(0, b * b + r * r - (x * x + y * y + z * z)));
  }

  function front(m, Q, b, H, dt, k) {
    const off = wrap(seen.bear - m.bearing);
    const way = m.bearing + clamp(off, -FRONT.most, FRONT.most);
    const ax = Math.cos(way), ay = Math.sin(way);
    // Facing the lens, slanted a little so that his side shows.
    const want = clamp(wrap(way + Math.PI - seen.side * FRONT.slant - facing(Q, b)), -2.2, 2.2);
    H.turn = H.turn === null ? want * 0.5 : H.turn + clamp(wrap(want - H.turn), -FRONT.turn * dt, FRONT.turn * dt);
    const co = Math.cos(H.turn), si = Math.sin(H.turn);
    H.px = lerp(b.head[0], b.chest[0], 0.3); H.py = lerp(b.head[1], b.chest[1], 0.3);
    const far = (lerp(FRONT.near, FRONT.far, ease(fall)) + (seen.sack ? FRONT.sack : 0)) * k;
    // His nearest part sets the distance.
    let reach = 0;
    for (const p of [b.head, b.chest, b.pelvis]) {
      const vx = p[0] - H.px, vy = p[1] - H.py;
      reach = Math.min(reach, (vx * co - vy * si) * ax + (vx * si + vy * co) * ay);
    }
    const w = ease((now - t0) / FRONT.come);
    const tx = eye[0] + ax * (far - reach), ty = eye[1] + ay * (far - reach);
    // Never nearer than the plain clearance allows while he comes round.
    H.tx = lerp(H.px + ax * 0.3 * k, tx, w); H.ty = lerp(H.py + ay * 0.3 * k, ty, w);
    return placed(H, Q);
  }

  // A man who joins later stays on the side of the picture he came from,
  // off its middle. Sent round to the other side he would cross the lens.
  function join(m, Q, b, H, dt, k) {
    const bx = (b.pelvis[0] + b.head[0]) / 2 - eye[0], by = (b.pelvis[1] + b.head[1]) / 2 - eye[1];
    if (!H || !H.joins) {
      const was = seen.drawn && seen.drawn.get(m.id), man = state && state.byId && state.byId[m.id];
      const wx = was ? was[0] - eye[0] : man ? man.x - eye[0] : bx, wy = was ? was[1] - eye[1] : man ? man.y - eye[1] : by;
      const off = wrap((Math.hypot(wx, wy) > 0.15 * k ? Math.atan2(wy, wx) : m.bearing) - seen.toYaw);
      const side = Math.abs(off) > 0.1 ? Math.sign(off) : -(seen.side || 1);
      const at = clamp(Math.max(Math.abs(off), Math.min(FRONT.wide, Math.abs(off) + FRONT.round)), 0, 3);
      held.set(m.id, (H = { joins: true, way: seen.toYaw + side * at, s: 0, far: 0, x: 0, y: 0 }));
    }
    const ax = Math.cos(H.way), ay = Math.sin(H.way);
    // His nearest part sets the distance.
    let reach = Infinity;
    for (const p of [b.head, b.chest, b.pelvis]) reach = Math.min(reach, (p[0] - eye[0] - bx) * ax + (p[1] - eye[1] - by) * ay);
    const want = Math.max(FRONT.join * k - reach, Math.min(Math.hypot(bx, by), (FRONT.join + 0.6) * k));
    H.far = H.far ? H.far + clamp(want - H.far, -ROOM.back * k * dt, ROOM.out * k * dt) : want;
    H.x = ax * H.far - bx; H.y = ay * H.far - by;
    return Q.twin().shift([H.x, H.y, 0]);
  }

  return {
    // Once a frame of a tackle. Whether it is seen from inside.
    begin(f, take, t, x, y) {
      const s = f.state, P = take.P, id = P.R.carrier;
      const fits = !f.replay && !f.tape && fromHelmet(f.frame, s) && f.frame.eyes === id &&
        (s.phase === "live" || (s.phase === "dead" && !!f.ctx && !!f.ctx.fallers && f.ctx.fallers.has(id)));
      if (!fits) { on = null; return false; }
      if (f.cut || on !== take) {
        // First seen past the whistle, the game's own fall stands.
        if (s.phase === "dead") { on = null; return false; }
        on = take; held = new Map(); t0 = t;
      }
      const k = take.scale;
      state = f.frame.state || s;
      seen = fallTold(state);
      if (take.told) take.told.seen = seen;
      now = t; fall = Math.min(1, eyeFall(take.told || P, t));
      eye[0] = x; eye[1] = y; eye[2] = lerp(1.75, EYE.low, fall) * k;
      if (seen && Math.hypot(seen.x - x, seen.y - y) < 2 * k) { eye[0] = seen.x; eye[1] = seen.y; eye[2] = seen.z; }
      return true;
    },
    end() { on = null; },
    // `Q` moved off the eye.
    clear(m, Q, dt, k) {
      const b = bodyOf(Q);
      let H = held.get(m.id);
      if (seen && seen.keep && m.lead) {
        if (!H || !H.front) held.set(m.id, (H = { front: true, turn: null, px: 0, py: 0, tx: 0, ty: 0 }));
        return front(m, Q, b, H, dt, k);
      }
      if (seen && !m.lead) return join(m, Q, b, H, dt, k);
      const bx = (b.pelvis[0] + b.head[0]) / 2 - eye[0], by = (b.pelvis[1] + b.head[1]) / 2 - eye[1];
      let way = Math.hypot(bx, by) > 0.15 * k ? Math.atan2(by, bx) : H ? H.way : m.bearing;
      // Anyone else stays out at the side of the picture or behind it.
      if (seen) {
        const off = wrap(way - seen.toYaw), least = FRONT.edge;
        if (!H || H.front || H.side === undefined) {
          const side = Math.abs(off) > 0.2 ? Math.sign(off) : -(seen.side || 1);
          held.set(m.id, (H = { way, s: -1, side }));
          if (Math.abs(off) < least) H.way = seen.toYaw + side * least;
        }
        const o = wrap(way - seen.toYaw) * H.side;
        if (o < least && o > -2) way = seen.toYaw + H.side * least;
      }
      if (H && !H.front) way = H.way + clamp(wrap(way - H.way), -ROOM.turn * dt, ROOM.turn * dt);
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
      if (H && H.front) {
        return placed(H, Q);
      }
      if (H && H.joins) return Q.twin().shift([H.x, H.y, 0]);
      return H && H.s > 1e-4 ? Q.twin().shift([Math.cos(H.way) * H.s, Math.sin(H.way) * H.s, 0]) : Q;
    },
  };
}
