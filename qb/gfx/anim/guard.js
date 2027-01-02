// Keeps other bodies out of the first-person camera once they are posed.
// The game's own guard runs again on the drawn head, trunk and limbs, and
// whoever still crowds the camera is moved off as a whole. It guards the
// spot the picture is drawn from, also while the player the camera
// belongs to is left out of the frame.
import { createEyeGuard } from "../../js/gameday/captured.js";
import { P, Q, at, toWorld, toLocal, dirWorld } from "./skeleton.js";
import { mix, mul, mad, qv, UP } from "./vec.js";
import { createTackleRoom } from "../camera/tackle-room.js";
import { createFreeClear } from "./free-clear.js";
import { createBystanders } from "./mesh/bystanders.js";

const NEAR = 4; // yards; the guard looks at no one further off
const SEATED = 0.2; // as world.js carries a camera seated in the eyes
const FAR = 3; // a camera further off than this is not his

// Where the picture will be drawn from. `eye` is the drawn eye or null
// when that player is left out; `lens` the camera as aimed, or null.
export function createSeat() {
  let was = null, who = null;
  const out = [0, 0, 0];
  return function seat(id, p, eye, lens, scale = 1) {
    if (id === undefined || id === null || (!eye && !p)) { was = who = null; return null; }
    if (who !== id) was = null;
    who = id;
    const bx = eye ? eye[0] : p.x, by = eye ? eye[1] : p.y, k = Math.max(1, scale);
    const prev = was;
    was = eye ? [eye[0], eye[1]] : null;
    if (!lens || !(Math.hypot(lens.x - bx, lens.y - by) < FAR * k) || lens.z > 4 * k) return eye || null;
    if (eye && Math.hypot(lens.x - (prev || eye)[0], lens.y - (prev || eye)[1]) <= SEATED) return eye;
    out[0] = lens.x; out[1] = lens.y; out[2] = lens.z;
    return out;
  };
}

export function createDrawnGuard() {
  const guard = createEyeGuard(), room = createTackleRoom(), moved = new Set(), aside = createFreeClear(), by = createBystanders();
  // `me`: the id of the player seen from inside. `now`: seconds of play.
  // `view`, `lens`: given, defenders keep more room on a scramble.
  return function keepOut(men, me, now, eye, cut, view = null, lens = null) {
    if (me === null || me === undefined || !eye) { moved.clear(); guard.clear([], undefined, now, null); room.begin(null, me, null, cut); aside(men, me, null, cut, view); by(men, me, null, cut, view); return; }
    const wide = room.begin(view, me, eye, cut);
    let given = view && view.state && view.state.free ? aside(men, me, eye, cut, view) : aside(men, me, null, cut, view);
    const kept = by(men, me, eye, cut, view, lens);
    if (kept) given = given ? new Map([...kept, ...given]) : kept;
    const list = [{ p: { id: me } }], fits = wide && room.fits(view), near = fits ? NEAR + 2.5 * Math.max(1, view.scale || 1) : NEAR;
    for (const m of men) {
      if (m.id === me) continue;
      const W = (b) => toWorld(m.frame, P(m.fk, b)), pelvis = W(1);
      if (Math.hypot(pelvis[0] - eye[0], pelvis[1] - eye[1]) > near && !moved.has(m.id) && !(given && given.has(m.id))) continue;
      const hq = Q(m.fk, 6), mid = toWorld(m.frame, at(m.fk, 6, m.sk.head.mid)), up = dirWorld(m.frame, qv(hq, UP)), k = m.it.J.k;
      const J = {
        // The guard places the helmet's middle a little above this point.
        k, pelvis, chest: mix(W(8), W(18), 0.5), neck: W(5), head: mad(mid, up, -0.017 * k), headFwd: [0, 0, 0], headUp: up,
        arms: m.sk.sides.map((S) => ({ sh: W(S.arm.a), elbow: W(S.arm.b), hand: toWorld(m.frame, at(m.fk, S.hand, mul(S.fwd, S.palmLen * 1.5))) })),
        legs: m.sk.sides.map((S) => ({ hip: W(S.leg.a), knee: W(S.leg.b), ankle: W(S.foot), toe: W(S.toe) })),
      };
      let o = given && given.get(m.id);
      if (o) for (const p of [J.pelvis, J.chest, J.neck, J.head, ...J.arms.flatMap((A) => [A.sh, A.elbow, A.hand]), ...J.legs.flatMap((L) => [L.hip, L.knee, L.ankle, L.toe])]) { p[0] += o[0]; p[1] += o[1]; }
      const r = wide && (m.it.p.side === "D" || room.all) ? room.push(m.id, J, eye, view, lens) : null;
      if (r) o = o ? [o[0] + r[0], o[1] + r[1]] : r;
      list.push({ m, p: m.it.p, build: m.it.build, x: o ? o[0] : 0, y: o ? o[1] : 0, J });
    }
    if (fits) room.keep(list, view);
    guard.clear(list, me, now, eye, cut);
    moved.clear();
    for (let i = 1; i < list.length; i++) {
      const { m, x, y } = list[i];
      if (!x && !y) continue;
      moved.add(m.id);
      const o = toLocal({ x: 0, y: 0, face: m.frame.face, k: m.frame.k }, [x, y, 0]);
      m.pose.p[0] += o[0]; m.pose.p[2] += o[2]; m.offX = o[0]; m.offZ = o[2];
      for (let j = 3; j < m.fk.gp.length; j += 3) { m.fk.gp[j] += o[0]; m.fk.gp[j + 2] += o[2]; }
    }
  };
}
