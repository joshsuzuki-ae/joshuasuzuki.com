// Room round the quarterback once bodies are solid. He doesn't step into a
// body in the pocket, and teammates with nothing to do near him keep off
// him and go round him.

import { hypot } from "./math.js";
import { gapOf } from "./solid-read.js";
import { ROOM, solidNow } from "./backfield-room.js";

// The share of a pocket step (dx, dy) that `qb` has room for.
export function stepRoom(state, qb, dx, dy) {
  const K = ROOM.keep;
  if (!K.on || !solidNow(state)) return 1;
  const l = hypot(dx, dy);
  if (l < 1e-3) return 1;
  const ux = dx / l;
  const uy = dy / l;
  let room = l;
  for (let s = 0; s < 2; s++) {
    const list = s ? state.defense : state.offense;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === qb || o.down > 0) continue;
      const rx = o.x + o.vx * 0.3 - qb.x;
      const ry = o.y + o.vy * 0.3 - qb.y;
      if (rx > 4 || rx < -4 || ry > 4 || ry < -4) continue;
      const along = rx * ux + ry * uy;
      if (along <= 0) continue;
      const g = gapOf(qb, o) + K.hitch;
      const off = Math.abs(rx * uy - ry * ux);
      if (off >= g) continue;
      room = Math.min(room, Math.max(0, along - Math.sqrt(g * g - off * off)));
    }
  }
  return room / l;
}

// Whether `o`, a teammate, is free to keep off the quarterback.
function idle(state, o, live) {
  if (o.down > 0 || o.screenBlock || o.solid.tie !== null || o.solid.role !== 0) return false;
  if (o.block && o.block.engaged) return false;
  if (live) {
    // While he holds the ball only a back with nobody to block.
    return o.status === "blocking" && !!o.block && !o.block.rusherId && !o.block.dbl && state.qbSet;
  }
  if (o.id === state.carrier) return false;
  const run = o.route && o.route.run;
  if (state.phase === "air" && run && !run.left && o.status === "route") return false;
  return true;
}

// One tick of everyone near the quarterback.
export function keepStep(state, B, dt) {
  const K = ROOM.keep;
  if (!K.on) return;
  const qb = state.qb;
  const live = state.phase === "live";
  if (state.qbBody && state.qbBody.on) return;
  if (live && (state.scramble || state.qbRunner || state.rpoRun)) return;
  if (state.screen) return;
  const m = state.mesh;
  const room = live ? K.live : K.room;
  const far = room + 3;
  const O = state.offense;
  for (let i = 0; i < O.length; i++) {
    const o = O[i];
    if (o === qb) continue;
    const rx = o.x - qb.x;
    const ry = o.y - qb.y;
    if (rx > far || rx < -far || ry > far || ry < -far) continue;
    if (!o.solid || !idle(state, o, live)) continue;
    if (m && o.id === m.rb && state.t < m.t1 + 0.4) continue;
    const d = hypot(rx, ry) || 1e-3;
    const nx = rx / d;
    const ny = ry / d;
    // His motion past the quarterback.
    const wx = o.vx - qb.vx;
    const wy = o.vy - qb.vy;
    const into = -(wx * nx + wy * ny);
    let ex = 0;
    let ey = 0;
    if (d < room) {
      // Too close: no nearer, and a step away.
      const want = Math.min(K.most, (room - d) * K.push);
      if (into > -want) {
        ex += nx * (want + into);
        ey += ny * (want + into);
      }
    }
    const w2 = wx * wx + wy * wy;
    if (into > 0.3 && w2 > 0.36 && !live) {
      // Coming at him: round the side he is already on.
      const h = Math.min(K.look, -(rx * wx + ry * wy) / w2);
      const cx = rx + wx * h;
      const cy = ry + wy * h;
      const c = hypot(cx, cy);
      if (c < room) {
        const w = Math.sqrt(w2);
        let sx = -wy / w;
        let sy = wx / w;
        let side = B.side[o.id];
        const by = o.block && o.block.by;
        if (by && (!side || side.by !== by)) {
          // The side pocket.js has already taken him to.
          side = B.side[o.id] = { s: (ny * sx - nx * sy) * by >= 0 ? 1 : -1, by, t: 0 };
        } else if (!side || state.t - side.t > 0.5) {
          const lean = cx * sx + cy * sy;
          side = B.side[o.id] = { s: Math.abs(lean) > 0.1 ? Math.sign(lean) : o.x < state.ballX ? -Math.sign(sx || 1) : Math.sign(sx || 1), by: 0, t: 0 };
        }
        side.t = state.t;
        sx *= side.s;
        sy *= side.s;
        const need = Math.min(K.bend, (room - c) / Math.max(0.25, h));
        ex += sx * need;
        ey += sy * need;
      }
    }
    if (!ex && !ey) continue;
    const e = hypot(ex, ey);
    const lim = K.acc * dt;
    if (e > lim) {
      ex *= lim / e;
      ey *= lim / e;
    }
    o.vx += ex;
    o.vy += ey;
    // pocket.js carries a man going by on from where it left him.
    const k = o.block;
    if (k && k.by) {
      k.byX = o.vx;
      k.byY = o.vy;
    }
  }
}
