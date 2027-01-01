// Room round the helmet camera for the backs while the quarterback turns
// his head through a play-action fake. Looking back or aside he sees them
// come by, so under center a back's lane (anim/lanes.js) is laid a little
// wider: far enough to clear the lens, near enough to read as a handoff.
// The wider lane starts sooner and moves aside no faster than the plain
// one. A back with a rusher to pick up keeps the plain lane, so that he
// meets his man where he always did. In the gun backs stay on their line.
import { smooth } from "../anim/locomotion/math.js";
import { createTrack, backOf } from "../anim/turn/track.js";

// Yards from the camera to a back's middle as he passes (`block` for one
// who fakes and then looks for work), the furthest he is moved, where the
// bend starts behind the camera and ends past it, and yards a second.
export const TURN_ROOM = Object.freeze({ free: 1.36, block: 1.32, most: 1.5, beside: 0.6, ahead: 5.6, past: 2.8, blockPast: 1.7, out: 3.8, back: 3.0, blockBack: 3.6, shown: 1.05 });

// How far aside a back `l` toward his side and `a` upfield of the camera
// is moved.
export function roomAt(l, a, room, most = TURN_ROOM.most, past = TURN_ROOM.past) {
  if (l >= room) return 0;
  const R = TURN_ROOM, near = 1 - smooth(R.beside, a < 0 ? R.ahead : past, Math.abs(a));
  // Well over on the other side he stays there.
  return Math.min(most, room - l) * near * (1 - smooth(0.7, 1.7, -l));
}

// The side, in x, on which the simulation meets `p` in a fake it laid out
// itself (s.playAction), or 0 when it laid none for him. One who crosses
// in front of the quarterback is met on the side he comes from. The same
// rule is in passSide (qb/fp/js/camera/head-turn.js).
export function laidSide(s, p) {
  const F = s.playAction;
  if (!F || (F.side !== 1 && F.side !== -1) || F.rb == null || F.rb !== p.id || s.phase === "presnap") return 0;
  return F.cross ? -F.side : F.side;
}

// Whether that back has left the laid path for his route or a block.
export function leftFake(s, t = s.t || 0) {
  const F = s.playAction;
  return !!F && t >= (Number.isFinite(F.off) ? F.off : Number.isFinite(F.out) ? F.out : F.t || 0);
}

// Wraps the lanes of anim/lanes.js. `under` tells an under-center snap.
export function withTurnRoom(lanes, under) {
  const track = createTrack(), wide = new Map();
  let of = null, pass = null, asked = null, laid = null, left = false;
  const drop = () => { wide.clear(); pass = null; asked = null; laid = null; left = false; };
  const room = {
    // The lane for one back this frame, or null to leave the plain one.
    // `want` and `most` are the plain lane's, in yards times `k`.
    lay(p, L, l, a, rvx, rvy, w, want, most, k, dt) {
      const R = TURN_ROOM, taken = !!(p.block && p.block.rusherId);
      let W = wide.get(p.id);
      if (!W) { if (taken) return null; wide.set(p.id, (W = { share: 1, want: 0, most, out: R.out, back: R.back })); }
      // Given a rusher on the way, or about to be thrown to, he eases
      // back into the plain lane.
      if (taken || asked === p.id) W.share = Math.max(0, W.share - dt / 0.3);
      if (W.share <= 0 && L.off <= most) { wide.delete(p.id); return null; }
      const soon = a < 0 ? Math.min(0, a + Math.min(1.5, Math.max(0, rvy) * 0.15)) : a;
      // Where he will come by, if the two are closing across.
      const mine = laid !== null && laid === p.id;
      // Off a laid fake and headed back across, he is let go.
      const across = mine && left ? smooth(0.5, 2, -rvx * L.nx) * (1 - smooth(0.2, 1, l)) : 0;
      const meet = l + (1 - across) * Math.min(0, rvx * L.nx) * (a < 0 && rvy > 1 ? Math.min(0.35, -a / rvy) : 0.1);
      const room = p.block ? R.block : R.free;
      let to = w * k * roomAt(meet, soon, room, R.most, p.block ? R.blockPast : R.past) * (1 - across);
      // Beside the camera he holds his line, unless he is headed well clear.
      // A laid fake carries him clear by itself.
      if (!mine && w >= 1 && a > -1.2 && a < 0.4) to = Math.max(to, Math.min(L.off, (room + 0.1 - l) * k));
      W.want = want + Math.max(0, to - want) * W.share;
      W.most = Math.max(most, R.most * k);
      W.back = p.block ? R.blockBack : R.back;
      return W;
    },
  };
  return {
    reset() { lanes.reset(); track.reset(); drop(); of = null; },
    // Whether a back the game hides for being near the camera once the
    // ball is thrown stays in the picture, drawn clear of it.
    keeps(p, f, lens) {
      if (!of || !wide.has(p.id) || !lens || f.replay || f.tape || f.coach || f.huddle || f.cut || !f.state || f.state.offense !== of.of) return false;
      if (f.state.phase !== "air" && f.state.phase !== "yac") return false;
      if (f.hide.has(of.qb) || p.id === f.state.carrier) return false;
      const o = lanes.get(p.id);
      return !!o && Math.hypot(p.x - lens.x, p.y - lens.y) < 1.6 && Math.hypot(p.x + o[0] - lens.x, p.y - lens.y) >= TURN_ROOM.shown;
    },
    get: (id) => lanes.get(id),
    carried: () => lanes.carried(),
    update(list, s, o) {
      const T = track.step(o.frame, s, o.dt);
      if (!T || !under(s)) { lanes.update(list, s, o); if (of) { drop(); of = null; } return; }
      if (of !== T) { drop(); of = T; T.qb = s.qb.id; }
      // The back goes by on the side the turn was told, also when the
      // rushers that decided it are out of sight. One already well over
      // on the other side stays there.
      const rb = backOf(s);
      // On a fake the simulation laid out, that is where they meet.
      const nx = rb ? laidSide(s, rb) : 0;
      laid = nx ? rb.id : null;
      left = !!nx && leftFake(s, (s.t || 0) + (o.lead || 0));
      if (nx) { if (!pass) pass = { id: rb.id, nx }; }
      else if (rb && T.side && !pass) pass = { id: rb.id, nx: -T.side };
      if (!nx && pass && pass.nx === -T.side && !lanes.get(rb.id)) {
        const dx = rb.x - s.qb.x, dy = rb.y - s.qb.y, vy = (rb.vy || 0) - (s.qb.vy || 0);
        const meet = dx + ((rb.vx || 0) - (s.qb.vx || 0)) * (vy > 1 && dy < 0 ? Math.min(0.6, -dy / vy) : 0);
        if (dx * pass.nx < -0.5 && meet * pass.nx < -1) pass.nx = -pass.nx;
      }
      asked = s.phase === "live" ? (s.throwQueue && s.throwQueue.id) || (o.frame.windup && o.frame.windup.id) || null : null;
      lanes.update(list, s, { ...o, pass, room });
    },
  };
}
