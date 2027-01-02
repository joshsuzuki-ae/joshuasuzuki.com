// Where a stiff arm meets the tackler: the spot on his pads nearest the
// free hand, read off the body he was last drawn with.
import { clamp, damp, wrap, smooth } from "../../locomotion/math.js";

// at: the spot in the carrier's rig space. far: from his shoulder to it.
// low: how far below his shoulder it is. on: whether the hand has landed.
// stretch: 0..1 how far his body has to give to keep it there.
export const createShove = () => ({ at: [1, 1.4, 0.5], far: 9, low: 0, stretch: 0, on: false, seen: false, gone: 0, push: 0, id: null, it: null, F: null, jab: false, kept: 0, least: 9, way: NaN, up: 0, len: 1, posed: false, fell: false });
export function resetShove(H) { H.far = 9; H.low = H.stretch = 0; H.on = H.seen = false; H.gone = H.push = 0; H.id = H.it = H.F = null; H.jab = false; H.kept = 0; H.least = 9; H.way = NaN; H.posed = H.fell = false; }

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
  // A man going down beside him is let go of gently.
  const X = o && o.pursuit && o.pursuit.miss;
  if (X && X.on && X.by && X.by.on) H.fell = true;
  if (o && o.fk && o.frame && o.sk) {
    const q = o.fk.gp;
    into(o.frame, q, 5, me, C); into(o.frame, q, 4, me, L);
    for (let i = 0; i < 3; i++) C[i] = C[i] * 0.45 + L[i] * 0.55;
    // Toward whichever shoulder is nearer.
    into(o.frame, q, 8, me, L); into(o.frame, q, 18, me, T);
    const k = clamp(0.5 + 2 * (Math.hypot(T[0] - sx, T[1] - sy, T[2] - sz) - Math.hypot(L[0] - sx, L[1] - sy, L[2] - sz)), 0, 1);
    for (let i = 0; i < 3; i++) C[i] += (T[i] + (L[i] - T[i]) * k - C[i]) * 0.4;
    r = 0.1 * o.sk.fit * (o.frame.k / me.k);
    if (H.jab) {
      // A short one lands on the helmet when that is nearer the hand or
      // the pads have dropped.
      into(o.frame, q, 6, me, L);
      const sc = o.sk.fit * (o.frame.k / me.k);
      L[1] += 0.1 * sc;
      const gain = Math.hypot(C[0] - sx, C[1] - sy, C[2] - sz) - Math.hypot(L[0] - sx, L[1] - sy, L[2] - sz);
      const up = clamp(0.35 + 3 * gain + 1.5 * ((sy - C[1]) / A - 0.3), 0, 0.85);
      for (let i = 0; i < 3; i++) C[i] += (L[i] - C[i]) * up;
      r = 0.13 * sc;
    }
  } else {
    const c = Math.cos(me.face), s = Math.sin(me.face), dx = (it.x - me.x) / me.k, dy = (it.y - me.y) / me.k;
    C[0] = -dx * s + dy * c; C[1] = sk.shoulder[1] * (it.p.down > 0 ? 0.6 : 0.85); C[2] = dx * c + dy * s;
  }
  let dx = C[0] - sx, dy = C[1] - sy, dz = C[2] - sz;
  const d = Math.hypot(dx, dy, dz) || 1;
  dx /= d; dy /= d; dz /= d;
  const far = Math.max(0, d - r);
  const was = H.far, low = H.low, eased = H.fell && H.seen && !fresh && H.id === it.p.id;
  const kf = eased ? damp(0.06, dt) : 1;
  T[0] = sx + dx * far; T[1] = sy + dy * far; T[2] = sz + dz * far;
  if (H.jab) {
    // Close in, the way to him swings wildly, so the arm is steered by a
    // steadied heading in the world and never folds right up.
    const flat = Math.hypot(T[0] - sx, T[2] - sz), body = Math.atan2(it.y - me.y, it.x - me.x);
    let way = me.face + Math.atan2(T[0] - sx, T[2] - sz);
    way = body + wrap(way - body) * smooth(0.5, 1.1, flat / A);
    const up = clamp((T[1] - sy) / Math.max(far, 0.5 * A), -0.7, 0.4), len = clamp(far, 0.72 * A, 1.3 * A);
    if (fresh || !H.seen || H.way !== H.way) { H.way = way; H.up = up; H.len = len; H.posed = false; }
    else if (dt > 0) {
      const k = damp(H.fell ? 0.06 : 0.035, dt), most = (H.fell ? 6 : 9) * dt;
      H.way += clamp(wrap(way - H.way) * k, -most, most);
      H.up += clamp((up - H.up) * k, -5 * dt, 5 * dt); H.len += (len - H.len) * k;
    }
    const a = H.way - me.face, fl = Math.sqrt(1 - H.up * H.up) * H.len;
    H.at[0] = sx + Math.sin(a) * fl; H.at[1] = sy + H.up * H.len; H.at[2] = sz + Math.cos(a) * fl;
    H.seen = true; H.id = it.p.id; H.it = it; H.F = F;
    H.far = eased ? was + (far / A - was) * kf : far / A; H.low = eased ? low + ((sy - T[1]) / A - low) * kf : (sy - T[1]) / A;
    return H;
  }
  const e = fresh || !H.seen ? 1 : damp(H.id !== it.p.id ? 0.05 : H.fell ? 0.05 : 0.012, dt);
  for (let i = 0; i < 3; i++) H.at[i] += (T[i] - H.at[i]) * e;
  H.seen = true; H.id = it.p.id; H.it = it; H.F = F;
  H.far = eased ? was + (far / A - was) * kf : far / A; H.low = eased ? low + ((sy - T[1]) / A - low) * kf : (sy - T[1]) / A;
  return H;
}

// Aims again once both men are posed this frame.
// Coming back (`back`), a short one is drawn in and down.
export function reaim(H, m, dt, back = false) {
  if (!H.it || !H.F) return;
  const far = H.far, low = H.low;
  if (back && H.way === H.way) {
    const S = m.sk.sides[0], A = S.arm.lu + S.arm.ll, k = damp(0.08, dt);
    H.up += (-0.7 - H.up) * k; H.len += (0.65 * A - H.len) * k;
  }
  aimShove(H, m, H.F, H.it, back ? 0 : dt, false);
  H.posed = true;
  H.far = far; H.low = low;
}
// Whether the hand can stay on him. It follows him down only so far.
export const holds = (H, slack = 0) => H.far < 1.2 + slack && H.low < 0.85 + slack * 0.5;
// The way the push goes, as an angle off the rig's forward.
export const shoveWay = (H, m) => { const g = m.fk.gp; return Math.atan2(H.at[0] - g[24], H.at[2] - g[26]); };
