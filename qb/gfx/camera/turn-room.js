// Room round the helmet camera for the backs while the quarterback turns
// his head through a play-action fake. Looking back or aside he sees them
// come by, and a back a yard off fills the picture. On a snap with a turn
// each back is eased further out, on the side he was already going by on,
// and drifts home once he is past. It adds to what anim/lanes.js does and
// is carried the same way (`it.lane`), so his stride stays his own.
import { aheadX, aheadY } from "../../js/gameday/motion.js";
import { clamp, lerp, smooth, damp } from "../anim/locomotion/math.js";
import { createTrack, backOf } from "../anim/turn/track.js";

// Yards from the camera to a back's middle as he passes, the furthest he
// is moved, and yards a second out and back.
export const TURN_ROOM = Object.freeze({ free: 1.95, block: 1.7, gun: 1.6, most: 1.25, gunMost: 0.65, beside: 0.8, ahead: 3.6, past: 3.0, out: 4.5, back: 2.6, hurry: 6, grip: 36 });
const BUSY = new Set(["carry", "catch", "down", "mesh", "ride", "flip"]);

// How far aside a back `l` toward his side and `a` upfield of the camera
// is moved.
export function roomAt(l, a, room, most = TURN_ROOM.most) {
  if (l >= room) return 0;
  const R = TURN_ROOM, near = 1 - smooth(R.beside, a < 0 ? R.ahead : R.past, Math.abs(a));
  return Math.min(most, room - l) * near;
}

function follow(L, to, most, grip, dt) {
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / n;
  for (let i = 0; i < n; i++) {
    const d = to - L.off, w = Math.sign(d) * Math.min(most, Math.sqrt(1.6 * grip * Math.abs(d)), Math.abs(d) * grip * 0.5);
    const m = grip * (d * L.v < 0 ? 1.6 : 1) * h;
    L.v += clamp(w - L.v, -m, m);
    L.off += L.v * h;
    if (L.off <= 0) { L.off = 0; L.v = Math.max(0, L.v); }
  }
}

const bends = (s, p) => p.side === "O" && (p.pos === "RB" || p.pos === "FB") && !p.jetSnap && !(s.motion && s.motion.id === p.id) && p.routeKey !== "mesh" && p.routeKey !== "shovel";

// Wraps the lanes of anim/lanes.js. `sideFor` and `under` come from there.
export function withTurnRoom(lanes, sideFor, under) {
  const track = createTrack(), held = new Map(), off = [0, 0];
  let of = null, fresh = true;
  const drop = () => { held.clear(); off[0] = off[1] = 0; fresh = true; };
  return {
    reset() { lanes.reset(); track.reset(); drop(); },
    get(id) {
      const a = lanes.get(id), L = held.get(id);
      return L && L.off > 0 ? [(a ? a[0] : 0) + L.nx * L.off, a ? a[1] : 0] : a;
    },
    update(list, s, o) {
      const T = track.step(o.frame, s, o.dt);
      if (!T) { lanes.update(list, s, o); if (of) { drop(); of = null; } return; }
      // The back goes by on the side the turn was told, also when the
      // rushers that decided it are out of sight.
      const rb = backOf(s);
      lanes.update(list, s, rb && T.side ? { ...o, pass: { id: rb.id, nx: -T.side } } : o);
      if (of !== T) { drop(); of = T; }
      const R = TURN_ROOM, q = s.qb, k = 1 + ((o.scale || 1) - 1) * 0.6, lead = o.lead || 0, t = s.t + lead, dt = clamp(o.dt || 0, 0, 0.1);
      const qx = aheadX(q, lead), qy = aheadY(q, lead);
      let lx = o.lens ? o.lens.x - qx : 0, ly = o.lens ? o.lens.y - qy : 0;
      if (!(Math.hypot(lx, ly) < 2.5)) lx = ly = 0;
      const e = fresh ? 1 : damp(0.12, dt);
      off[0] += (lx - off[0]) * e; off[1] += (ly - off[1]) * e;
      const cx = qx + off[0], cy = qy + off[1];
      const b = s.ball || {}, ti = s.throwInfo, thrown = !!ti && !!ti.targetId && b.T > 0 && s.phase !== "live";
      const runs = !!s.qbRunner || !!s.scramble, deep = !under(s);
      const until = Math.max((s.drop.setTime || 1.5) + 0.3, T.fake + 1.2);
      const on = runs || s.phase === "yac" || s.phase === "dead" ? 0 : smooth(0, 0.2, t) * (1 - smooth(until, until + 0.6, t));
      for (const it of list) {
        const p = it.p;
        if (p.id === q.id || it.fixed || !bends(s, p)) continue;
        let L = held.get(p.id);
        const dx = (it.x - cx) / k, a = (it.y - cy) / k, had = it.lane ? it.lane[0] : 0;
        if (!L) {
          if (on <= 0 || Math.abs(dx) > 8 || Math.abs(a) > 9) continue;
          const told = rb && p.id === rb.id && T.side ? -T.side : 0;
          const nx = Math.abs(had) > 1e-3 ? Math.sign(had) : told || (Math.abs(it.x - qx) > 0.5 ? Math.sign(it.x - qx) : sideFor(s, p, list));
          held.set(p.id, (L = { nx, off: 0, v: 0, took: false, told }));
        }
        const rvx = ((p.vx || 0) - (q.vx || 0)) / k, rvy = ((p.vy || 0) - (q.vy || 0)) / k;
        if (!L.took) {
          // Goes with the lane he is already in, or the way he is headed.
          if (Math.abs(had) > 1e-3) L.nx = Math.sign(had);
          else {
            const meet = dx + (rvy > 1 && a < 0 ? rvx * Math.min(0.6, -a / rvy) : 0), far = L.told ? 1.2 : 0.6;
            if (meet * L.nx < -far && dx * L.nx < -far / 2) L.nx = -L.nx;
          }
        }
        const pose = it.pose || {}, blocks = !!p.block;
        const busy = s.carrier === p.id || BUSY.has(pose.kind) || !!pose.engaged || (blocks && !!p.block.engaged) || !!pose.beaten || !!it.v;
        const aimed = thrown && ti.targetId === p.id;
        let w = busy ? 0 : on;
        if (aimed) w *= 1 - smooth(0, Math.max(0.1, Math.min(0.5, b.T * 0.6)), t - ti.t);
        const room = deep ? R.gun : blocks ? R.block : R.free;
        const closing = a < 0 ? Math.max(0, rvy) : 0;
        const soon = a < 0 ? Math.min(0, a + Math.min(1.6, closing * 0.18)) : a;
        let want = w * k * roomAt(dx * L.nx, soon, room, deep ? R.gunMost : R.most);
        // In the gun a back already sprinting clear is left on his line.
        if (deep) want *= 1 - smooth(3, 6, rvy) * smooth(-0.3, 0.5, a);
        // Past the camera, a blocker heads home before he meets his man.
        if (blocks && a > 0 && want > 0 && p.block.rusherId) {
          const man = list.find((o) => o.p.id === p.block.rusherId);
          if (man) want *= lerp(1, smooth(1.2, 4.5, Math.hypot(man.x - (it.x - had), man.y - it.y) / k), smooth(0, 1.2, a));
        }
        if (a > R.beside && !(deep && a < 1.2)) want = Math.min(want, L.off);
        const hurry = busy || aimed || runs;
        if (dt > 0) {
          if (want > L.off) follow(L, want, (deep ? 3 : R.out) * k, (deep ? 24 : R.grip) * k, dt);
          else follow(L, want, (hurry ? R.hurry : blocks ? 3.6 : R.back) * k, (hurry ? 60 : blocks ? 24 : 14) * k, dt);
        }
        if (L.off < 1e-4 && want <= 0) L.off = L.v = 0;
        if (L.off > 0) L.took = true;
        if (!L.took) continue;
        it.x += L.nx * L.off;
        it.lane = [had + L.nx * L.off, it.lane ? it.lane[1] : 0];
      }
      fresh = false;
    },
  };
}
