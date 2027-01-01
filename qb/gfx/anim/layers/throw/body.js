// Fits the throw onto the body being built: hips high enough for a firm
// front leg, a back foot that gives way to them, and the tilt of the
// shoulders. Called from qb.js while it builds the pose.
import { clamp, lerp, smooth, damp, wrap } from "../../locomotion/math.js";
import { place, dirWorld } from "../../skeleton.js";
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
  if (w <= 0.001) { if (th) { th.fitH = undefined; th.gave = th.left = null; } return h; }
  const sk = m.sk, L0 = sk.sides[0].leg, L1 = sk.sides[1].leg, H0 = sk.rig.world[4], T = th.T;
  const hp0 = add(pel, qv(pq, get3(sk.rest, L0.a * 3))), hp1 = add(pel, qv(pq, get3(sk.rest, L1.a * 3)));
  const a0 = feet[0].a, a1 = feet[1].a, f0 = C.feet[0], f1 = C.feet[1];
  const top = (hp, a, R, y = a[1]) => { const d = Math.hypot(a[0] - hp[0], a[2] - hp[2]); return y + Math.sqrt(Math.max(0.25 * R * R, R * R - d * d)) - hp[1]; };
  const u = th.bu ?? th.u;
  // Before the plant he sits on the back leg; from then on the front one
  // sets the height.
  const G = th.G || (th.K ? th.freedG : null), due = G ? G.due : -0.2, on = smooth(due - 0.16, due + 0.08, th.fu);
  const front = top(hp0, a0, reachAt(L0, T.knee), a0[1] - (f0.sw ? f0.lift : 0));
  const rear = top(hp1, a1, reachAt(L1, 0.55), a1[1] - (f1.sw ? f1.lift : 0));
  let goal = lerp(Math.min(rear, front), front, on);
  goal = clamp(goal, 0.86 * H0, 0.99 * H0);
  // The back leg gives way: the foot comes up and in rather than pulling
  // the hips down.
  const give = smooth(-0.26, -0.1, u) * on;
  const swing = th.G && !th.G.drift && th.G.kind === "through" && f1.sw && f1.sw.cast && th.fu > th.G.steps[1][th.G.steps[1].length - 1].t0 ? f1.sw.u : -1;
  const most = L1.reach * 0.985, lim = top(hp1, a1, most);
  if (lim < goal) goal = lerp(Math.max(lim, goal - 0.08), goal, give);
  const into = w * smooth(-0.62, -0.4, th.fu) * (th.on2 ? smooth(0, 1, th.gw) : 1);
  let out = lerp(h, goal, into);
  // Eased a little before the plant so a change of footing does not knock.
  if (first || th.fitH === undefined) th.fitH = out;
  else if (dt > 0) th.fitH += (out - th.fitH) * lerp(damp(0.025, dt), 1, on * into);
  out = lerp(h, th.fitH, Math.min(1, into * 4));
  if (th.K && !th.G) {
    // Let go of partway, the back foot comes off from where it was drawn.
    if (th.gave) { th.left = { d: th.gave, t: 0, T: f1.sw && f1.sw.dur > 0.18 ? f1.sw.dur : 0.18 }; th.gave = null; }
    const L = th.left;
    if (L) {
      L.t += dt;
      const q = 1 - smooth(0, L.T, L.t), c = Math.cos(m.frame.face), s = Math.sin(m.frame.face), [x, y, z] = L.d;
      if (q <= 0) th.left = null;
      else feet[1].a = [a1[0] + (-x * s + y * c) * q, a1[1] + z * q, a1[2] + (x * c + y * s) * q];
    }
    return out;
  }
  if (give > 0) {
    const dx = a1[0] - hp1[0], dy = a1[1] - (out + hp1[1]), dz = a1[2] - hp1[2], n = Math.hypot(dx, dy, dz), R = L1.reach * 0.985;
    if (n > R) {
      const q = lerp(1, R / n, give * into);
      feet[1].a = [hp1[0] + dx * q, out + hp1[1] + dy * q, hp1[2] + dz * q];
    }
  }
  if (swing > 0) {
    // Driven through: the thigh comes up and the foot trails under the knee.
    const k = smooth(0.1, 0.62, swing) * (1 - smooth(0.7, 1, swing)) * w * lerp(0.7, 1, th.S.deep || 0);
    if (k > 0) {
      const yaw = wrap(th.aim - 0.3 - m.frame.face), c = Math.cos(yaw), s = Math.sin(yaw), R = L1.reach;
      const ahead = lerp(-0.2, 0.32, smooth(0.15, 0.85, swing)) * R, drop = 0.62 * R, b = feet[1].a;
      const to = [hp1[0] + s * ahead, out + hp1[1] - drop, hp1[2] + c * ahead];
      feet[1].a = [lerp(b[0], to[0], k), lerp(b[1], to[1], k), lerp(b[2], to[2], k)];
    }
  }
  if (th.K) { const b = feet[1].a; th.gave = b === a1 ? null : dirWorld(m.frame, [b[0] - a1[0], b[1] - a1[1], b[2] - a1[2]]); }
  return out;
}

// The share of the trunk's twist each spine bone carries. Through a throw
// the whole trunk turns together, so the turn reads from behind.
export function fitTwist(th, share) {
  const w = th && th.full && th.T ? th.bw || 0 : 0;
  return w > 0 ? lerp(share, share < 0.5 ? 0.6 : 0.85, w) : share;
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

// Where the back knee points: in toward the target as he drives, and on
// ahead as the leg swings through. `k` is the yaw it would have had.
// `part` is how far the knees are being held apart, let go once the feet
// are clear of each other.
export function fitKnee(th, k, part = null, feet = null, dt = 0) {
  const gw = th.gw || 0, u = th.fu;
  if (gw <= 0) return k;
  if (part && feet && part[1] < 0 && th.G && u > -0.1 && Math.hypot(feet[0].x - feet[1].x, feet[0].y - feet[1].y) / th.G.k > 0.3) part[1] = Math.min(0, part[1] + 5 * dt);
  k += 0.45 * gw + 0.3 * gw * smooth(-0.24, 0.02, u) * (1 - smooth(0.15, 0.45, u));
  const G = th.G || (th.K ? th.freedG : null);
  if (G && (G.kind === "through" || G.kind === "step")) {
    const drive = G.kind === "through" && !G.drift;
    const w = gw * smooth(G.drift ? -0.12 : drive ? -0.06 : 0, G.drift ? 0.06 : drive ? 0.12 : 0.16, u) * (1 - smooth(0.4, 0.7, u));
    if (w > 0) k += wrap(th.aim - (drive ? 0.28 : 0.05) - k) * w;
  }
  return k;
}

// The front knee tracks over its foot toward the target.
export function fitLead(th, k) {
  const gw = th.gw || 0;
  if (th.G) th.lead = !th.G.drift;
  if (gw <= 0 || !th.lead) return k;
  const w = gw * (th.on2 ? gw : 1) * smooth(-0.6, -0.35, th.fu) * (1 - smooth(0.5, 0.8, th.t));
  return k + wrap(th.aim - 0.35 - k) * 0.7 * w;
}
