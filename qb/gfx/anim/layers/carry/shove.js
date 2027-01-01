// Where a stiff arm meets the tackler: the spot on his pads nearest the
// free hand, read off the body he was last drawn with.
import { clamp, damp } from "../../locomotion/math.js";

// at: the spot in the carrier's rig space. far: from his shoulder to it.
// low: how far below his shoulder it is. on: whether the hand has landed.
// stretch: 0..1 how far his body has to give to keep it there.
export const createShove = () => ({ at: [1, 1.4, 0.5], far: 9, low: 0, stretch: 0, on: false, seen: false, gone: 0, push: 0, id: null, it: null, F: null });
export function resetShove(H) { H.far = 9; H.low = H.stretch = 0; H.on = H.seen = false; H.gone = H.push = 0; H.id = H.it = H.F = null; }

const W = [0, 0, 0], L = [0, 0, 0];
function into(f, g, b, me, o) {
  const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k, x = g[b * 3], z = g[b * 3 + 2];
  W[0] = f.x + z * c - x * s; W[1] = f.y + z * s + x * c;
  const c2 = Math.cos(me.face), s2 = Math.sin(me.face), dx = (W[0] - me.x) / me.k, dy = (W[1] - me.y) / me.k;
  o[0] = -dx * s2 + dy * c2; o[1] = (g[b * 3 + 1] * f.k) / me.k; o[2] = dx * c2 + dy * s2;
  return o;
}
const C = [0, 0, 0], T = [0, 0, 0];

// Finds the spot on tackler `it`. `fresh` lands on it at once.
export function aimShove(H, m, F, it, dt, fresh) {
  const sk = m.sk, g = m.fk.gp, S = sk.sides[0], A = S.arm.lu + S.arm.ll, me = m.frame;
  const sx = g[24], sy = g[25], sz = g[26];
  const o = F.last ? F.last(it.p.id) : null;
  let r = 0.2 * sk.fit;
  if (o && o.fk && o.frame && o.sk) {
    const q = o.fk.gp;
    into(o.frame, q, 5, me, C); into(o.frame, q, 4, me, L);
    for (let i = 0; i < 3; i++) C[i] = C[i] * 0.45 + L[i] * 0.55;
    // Toward whichever shoulder is nearer.
    into(o.frame, q, 8, me, L); into(o.frame, q, 18, me, T);
    const k = clamp(0.5 + 2 * (Math.hypot(T[0] - sx, T[1] - sy, T[2] - sz) - Math.hypot(L[0] - sx, L[1] - sy, L[2] - sz)), 0, 1);
    for (let i = 0; i < 3; i++) C[i] += (T[i] + (L[i] - T[i]) * k - C[i]) * 0.4;
    r = 0.1 * o.sk.fit * (o.frame.k / me.k);
  } else {
    const c = Math.cos(me.face), s = Math.sin(me.face), dx = (it.x - me.x) / me.k, dy = (it.y - me.y) / me.k;
    C[0] = -dx * s + dy * c; C[1] = sk.shoulder[1] * (it.p.down > 0 ? 0.6 : 0.85); C[2] = dx * c + dy * s;
  }
  let dx = C[0] - sx, dy = C[1] - sy, dz = C[2] - sz;
  const d = Math.hypot(dx, dy, dz) || 1;
  dx /= d; dy /= d; dz /= d;
  const far = Math.max(0, d - r);
  T[0] = sx + dx * far; T[1] = sy + dy * far; T[2] = sz + dz * far;
  const e = fresh || !H.seen ? 1 : damp(H.id !== it.p.id ? 0.05 : 0.012, dt);
  for (let i = 0; i < 3; i++) H.at[i] += (T[i] - H.at[i]) * e;
  H.seen = true; H.id = it.p.id; H.it = it; H.F = F;
  H.far = far / A; H.low = (sy - T[1]) / A;
  return H;
}

// Aims again once both men are posed this frame.
export function reaim(H, m, dt) {
  if (!H.it || !H.F) return;
  const far = H.far, low = H.low;
  aimShove(H, m, H.F, H.it, dt, false);
  H.far = far; H.low = low;
}
// Whether the hand can stay on him. It follows him down only so far.
export const holds = (H, slack = 0) => H.far < 1.2 + slack && H.low < 0.85 + slack * 0.5;
// The way the push goes, as an angle off the rig's forward.
export const shoveWay = (H, m) => { const g = m.fk.gp; return Math.atan2(H.at[0] - g[24], H.at[2] - g[26]); };
