// Fits the throw onto the body being built: hips high enough for a firm
// front leg, a back foot that gives way to them, and the tilt of the
// shoulders. Called from qb.js while it builds the pose.
import { clamp, lerp, smooth, damp } from "../../locomotion/math.js";
import { place } from "../../skeleton.js";
import { add, qv, qa, qm, get3, put4, FWD } from "../../vec.js";

const reachAt = (L, flex) => Math.sqrt(L.lu * L.lu + L.ll * L.ll + 2 * L.lu * L.ll * Math.cos(flex));

// How much of the fitted stance applies.
function share(th) {
  if (!th || !th.full || !th.T || th.T.knee === undefined) return 0;
  return (th.bw || 0) * th.gw;
}

// Height of the pelvis. `h` is what the body would have had; `feet` the
// ankles in rig space, of which the back one may be moved.
export function fitHeight(C, m, th, pel, pq, feet, h, dt, first) {
  const w = share(th);
  if (w <= 0.001) { if (th) th.fitH = undefined; return h; }
  const sk = m.sk, L0 = sk.sides[0].leg, L1 = sk.sides[1].leg, H0 = sk.rig.world[4], T = th.T;
  const hp0 = add(pel, qv(pq, get3(sk.rest, L0.a * 3))), hp1 = add(pel, qv(pq, get3(sk.rest, L1.a * 3)));
  const a0 = feet[0].a, a1 = feet[1].a, f0 = C.feet[0], f1 = C.feet[1];
  const top = (hp, a, R, y = a[1]) => { const d = Math.hypot(a[0] - hp[0], a[2] - hp[2]); return y + Math.sqrt(Math.max(0.25 * R * R, R * R - d * d)) - hp[1]; };
  const u = th.bu ?? th.u;
  // Before the plant he sits on the back leg; from then on the front one
  // sets the height.
  const due = th.G ? th.G.due : -0.2, on = smooth(due - 0.16, due + 0.08, th.fu);
  const front = top(hp0, a0, reachAt(L0, T.knee), a0[1] - (f0.sw ? f0.lift : 0));
  const rear = top(hp1, a1, reachAt(L1, 0.74), a1[1] - (f1.sw ? f1.lift : 0));
  let goal = lerp(Math.min(rear, front), front, on);
  goal = clamp(goal, 0.86 * H0, 0.99 * H0);
  // The back leg gives way: the foot comes up and in rather than pulling
  // the hips down.
  const give = smooth(-0.26, -0.1, u) * on;
  const most = L1.reach * 0.985, lim = top(hp1, a1, most);
  if (lim < goal) goal = lerp(Math.max(lim, goal - 0.08), goal, give);
  const into = w * smooth(-0.62, -0.4, th.fu);
  let out = lerp(h, goal, into);
  // Eased a little before the plant so a change of footing does not knock.
  if (first || th.fitH === undefined) th.fitH = out;
  else if (dt > 0) th.fitH += (out - th.fitH) * lerp(damp(0.025, dt), 1, on * into);
  out = lerp(h, th.fitH, Math.min(1, into * 4));
  if (give > 0) {
    const dx = a1[0] - hp1[0], dy = a1[1] - (out + hp1[1]), dz = a1[2] - hp1[2], n = Math.hypot(dx, dy, dz), R = L1.reach * 0.985;
    if (n > R) {
      const q = lerp(1, R / n, give * into);
      feet[1].a = [hp1[0] + dx * q, out + hp1[1] + dy * q, hp1[2] + dz * q];
    }
  }
  return out;
}

// Tilt of the shoulder line beyond what the trunk's lean gives: some in
// the upper spine, the rest in the collarbones. Returns the chest's turn.
export function fitChest(th, cq) {
  const a = extra(th);
  return a > 0.001 ? qm(cq, qa(FWD, -a * 0.4)) : cq;
}
function extra(th) {
  if (!th || !th.full || !th.T || !th.T.tilt) return 0;
  return Math.max(0, th.T.tilt - Math.atan(Math.max(0, th.T.side)) * 0.75) * (th.bw || 0);
}
// Returns true when it has set the collarbones.
export function fitShoulders(m, th, o, g) {
  const a = extra(th);
  if (a <= 0.001) return false;
  const sk = m.sk, r = a * 0.6 * 1.1;
  put4(o.q, 17 * 4, qa(FWD, -r * 1.2));
  put4(o.q, 7 * 4, qa(FWD, -r * 0.8));
  for (const b of [7, 8, 17, 18, 12, 22]) place(sk, o, g, b);
  return true;
}
