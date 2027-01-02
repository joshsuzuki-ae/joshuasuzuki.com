// Room round the helmet camera of a freely scrambled quarterback. The
// simulation lets him slip past his own blockers, and a blocker drawn in
// contact can stand well off the spot the game's spacing gave him. Once
// everyone is posed, whoever crowds the camera is eased aside as a whole,
// together with the man he is blocking, before the quarterback gets there.
import { scrambling, freeRunner } from "../../js/gameday/free-animation.js";
import { clamp, smooth } from "./locomotion/math.js";
import { P, at, toWorld } from "./skeleton.js";
import { solidDrawn, LENS_CLEAR } from "./solid-drawn.js";

// Yards from the camera to the middle of a chest or helmet.
export const CLEAR = Object.freeze({ room: 1.0, soft: 0.35, ahead: 0.3, most: 1.6, out: 7, back: 2.5, accel: 60, rise: 0.2, turn: 5 });

const hyp = Math.hypot;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// How far off a point `d` yards away is shown.
let K = CLEAR;
function eased(d) {
  const R = K.room, S = K.soft;
  if (d >= R + S) return d;
  return d <= R - S ? R : d + ((R + S - d) * (R + S - d)) / (4 * S);
}

// How far along (ax, ay) the point (x, y) must go to clear the stretch of
// path from the camera to (px, py).
function need(x, y, px, py, ax, ay) {
  const l = px * px + py * py, t = l > 1e-6 ? clamp((x * px + y * py) / l, 0, 1) : 0;
  const dx = x - px * t, dy = y - py * t, d = hyp(dx, dy), want = eased(d);
  if (want <= d) return 0;
  const b = dx * ax + dy * ay;
  return -b + Math.sqrt(Math.max(0, b * b + want * want - d * d));
}

const make = (ax, ay) => ({ x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, ax, ay, side: 0, ux: 0, uy: 0 });
const engaged = (m) => m.owned > 0 && m.took && m.took.partner != null && m.took.kind === "block";

export function createFreeClear() {
  const held = new Map(), out = new Map(), byId = new Map();
  let on = 0, of = null;
  const drop = () => { held.clear(); out.clear(); on = 0; };

  // Returns a Map of id -> [x, y] in world yards, or null.
  return function clear(men, me, eye, cut, view) {
    const s = view && view.state, f = view && view.frame;
    if (!eye || !s || !s.free || !s.qb || me !== s.qb.id) { if (on || held.size) drop(); of = null; return null; }
    if (cut || of !== s.offense) drop();
    of = s.offense;
    // Solid bodies stop him themselves: only the lens is kept clear.
    const solid = solidDrawn(s);
    K = solid ? LENS_CLEAR : CLEAR;
    const k = Math.max(1, view.scale || 1), dt = clamp(view.dt || 0, 0, 0.1);
    const live = !(f && f.handover) && s.phase === "live" && !s.carrier && scrambling(s) && (solid || !freeRunner(s));
    const fresh = !!cut && live;
    on = fresh ? 1 : clamp(on + (live ? dt : -dt) / K.rise, 0, 1);
    if (on <= 0 && !held.size) return null;
    const q = s.qb, vx = q.vx || 0, vy = q.vy || 0, v = hyp(vx, vy);
    const px = (vx * K.ahead) / k, py = (vy * K.ahead) / k, runs = smooth(1, 3, v);
    out.clear(); byId.clear();
    for (const m of men) if (m.id !== me) byId.set(m.id, m);
    for (const o of held.values()) o.gx = o.gy = 0;
    for (const m of men) {
      if (m.id === me) continue;
      const p = m.it.p, foe = p.side !== q.side;
      let o = held.get(m.id);
      if (!o && (!live || (foe && !engaged(m)) || hyp(m.frame.x - eye[0], m.frame.y - eye[1]) > 6 * k)) continue;
      let gx = 0, gy = 0;
      const down = m.intent.down || (m.it.pose && m.it.pose.kind === "down");
      if (live && !down && (!foe || engaged(m))) {
        const sk = m.sk, fr = m.frame;
        const rel = (w) => [(w[0] - eye[0]) / k, (w[1] - eye[1]) / k];
        const C = rel(toWorld(fr, at(m.fk, 4, [0, (sk.shoulder[1] - sk.chestAt[1]) * 0.93, 0.02])));
        const H = rel(toWorld(fr, at(m.fk, 6, sk.head.mid)));
        const B = rel(toWorld(fr, P(m.fk, 1)));
        const cx = (C[0] + H[0]) / 2, cy = (C[1] + H[1]) / 2;
        if (o || hyp(cx, cy) < K.room + K.soft + hyp(px, py) + 0.5) {
          // Aside from his path, on the side the body and its root are on.
          let ax = cx, ay = cy;
          const n = hyp(ax, ay);
          if (n > 1e-3) { ax /= n; ay /= n; } else { ax = 0; ay = 1; }
          if (runs > 0) {
            const ux = vx / v, uy = vy / v;
            const lat = -cx * uy + cy * ux + 0.5 * (-(fr.x - eye[0]) * uy + (fr.y - eye[1]) * ux) / k;
            let side = o && o.side ? o.side : lat < 0 ? -1 : 1;
            if (o && o.side && o.ux * ux + o.uy * uy < 0.5) side = -o.ax * uy + o.ay * ux < 0 ? -1 : 1;
            const sx = -uy * side, sy = ux * side;
            // Behind him the straight way out serves as well.
            const along = cx * ux + cy * uy, w = runs * (K.aside ?? 1) * smooth(-K.room, 0, along + 0.3);
            ax += (sx - ax) * w; ay += (sy - ay) * w;
            const e = hyp(ax, ay) || 1; ax /= e; ay /= e;
            if (!o) held.set(m.id, (o = make(ax, ay)));
            o.side = side; o.ux = ux; o.uy = uy;
          }
          if (o && hyp(o.x, o.y) > 0.05) {
            const was = Math.atan2(o.ay, o.ax), a = was + clamp(wrap(Math.atan2(ay, ax) - was), -K.turn * dt, K.turn * dt);
            ax = Math.cos(a); ay = Math.sin(a);
          }
          const far = Math.min(K.most, Math.max(need(C[0], C[1], px, py, ax, ay), need(H[0], H[1], px, py, ax, ay), need(B[0], B[1], px, py, ax, ay) - 0.15, need(C[0], C[1], 0, 0, ax, ay), need(H[0], H[1], 0, 0, ax, ay))) * smooth(0, 1, on);
          if (far > 1e-3) {
            if (!o) held.set(m.id, (o = make(ax, ay)));
            o.ax = ax; o.ay = ay;
            gx = ax * far; gy = ay * far;
          }
        }
      }
      if (o) { o.gx = gx; o.gy = gy; }
    }
    // The man he is locked up with goes with him.
    const goals = [];
    for (const [id, o] of held) {
      const m = byId.get(id);
      if (!m) { held.delete(id); continue; }
      if ((o.gx || o.gy) && engaged(m) && byId.has(m.took.partner)) goals.push([m.took.partner, o.gx * clamp(m.mix || 0, 0, 1), o.gy * clamp(m.mix || 0, 0, 1), o]);
    }
    for (const [id, x, y, from] of goals) {
      let o = held.get(id);
      if (!o) held.set(id, (o = make(from.ax, from.ay)));
      if (hyp(x, y) > hyp(o.gx, o.gy)) { o.gx = x; o.gy = y; o.ax = from.ax; o.ay = from.ay; }
    }
    for (const [id, o] of held) {
      const gx = o.gx, gy = o.gy;
      if (fresh) { o.x = gx; o.y = gy; }
      else if (dt > 0) {
        let wx = (gx - o.x) * 14, wy = (gy - o.y) * 14;
        const w = hyp(wx, wy), most = hyp(gx, gy) > hyp(o.x, o.y) ? K.out : K.back;
        if (w > most) { wx *= most / w; wy *= most / w; }
        let ex = wx - o.vx, ey = wy - o.vy;
        const e = hyp(ex, ey), cap = K.accel * dt;
        if (e > cap) { ex *= cap / e; ey *= cap / e; }
        o.vx += ex; o.vy += ey;
        o.x += o.vx * dt; o.y += o.vy * dt;
      }
      if (!gx && !gy && hyp(o.x, o.y) < 0.005 && hyp(o.vx, o.vy) < 0.1) { held.delete(id); continue; }
      out.set(id, [o.x * k, o.y * k]);
    }
    return out.size ? out : null;
  };
}
