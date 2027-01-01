// Holds off most of contact's anticipation once a pursuer has a posture
// of his own. Whatever contact takes him into next starts from the whole
// of that edit, so the part held off is carried along and let go as the
// new pose comes in.
import { NB, blend, fkOf } from "../../skeleton.js";
import { qinvmul, qmul, qnlerp, smooth } from "../../locomotion/math.js";

const ID = Float32Array.of(0, 0, 0, 1), D = new Float32Array(4), LAST = NB - 1;

export const createEdit = () => ({ q: new Float32Array(NB * 4), y: 0, on: false, gone: 0, from: 0 });

// Leaves `keep` of what contact laid over m.base, and notes the rest.
// `arms` is the share left on the arms, whose elbows that edit can flip.
const ARMS = [8, 9, 10, 11, 16, 18, 19, 20, 21, 26];
export function holdOff(E, m, keep, arms = keep) {
  const o = m.pose, b = m.base, q = o.q, dx = o.p[0] - b.p[0], dz = o.p[2] - b.p[2], y = o.p[1];
  E.q.set(q);
  blend(o, b, o, keep);
  if (arms < keep) for (let i = 0; i < ARMS.length; i++) { const j = ARMS[i] * 4; qnlerp(q, j, b.q, j, E.q, j, arms); }
  o.p[0] = b.p[0] + dx; o.p[2] = b.p[2] + dz;
  for (let i = 1; i < LAST; i++) qinvmul(E.q, i * 4, E.q, i * 4, q, i * 4);
  E.y = o.p[1] - y; E.on = m.owned > 0; E.gone = 0;
  fkOf(m.sk, o, m.fk);
}

// Carries what was held off into the contact that follows.
export function carryOff(E, m, dt) {
  if (!E.on) return;
  if (!(m.owned > 0) || m.cut) { E.on = false; return; }
  // Some clips come in at full weight and ease over from the pose they
  // found, so only the rise from where it began counts.
  if (E.gone === 0) {
    E.from = m.mix;
    // A takedown that comes in whole carries on from the pose last drawn.
    const clip = m.took && m.took.clip;
    if (E.from >= 0.5 && typeof clip === "string" && clip.startsWith("takedown")) { E.on = false; return; }
  }
  E.gone += dt;
  const rise = E.from < 0.5 ? (m.mix - E.from) / (1 - E.from) : 0;
  const k = (1 - smooth(0, 0.8, rise)) * (1 - smooth(E.from < 0.5 ? 0.1 : 0, E.from < 0.5 ? 0.4 : 0.3, E.gone));
  if (k <= 0.001) { E.on = false; return; }
  const o = m.pose, q = o.q;
  for (let i = 1; i < LAST; i++) { qnlerp(D, 0, ID, 0, E.q, i * 4, k); qmul(q, i * 4, q, i * 4, D, 0); }
  o.p[1] += E.y * k;
  fkOf(m.sk, o, m.fk);
}

const ENDS = [10, 20, 14, 24];

// What shaping changed in a pose, to lay over another: its turns, and how
// far it moved the hands and feet.
export const createDelta = () => ({ q: new Float32Array(NB * 4), p: new Float32Array(3), e: new Float32Array(12) });
export function noteFrom(X, pose, fk) {
  X.q.set(pose.q); X.p.set(pose.p);
  for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) X.e[i * 3 + c] = fk.gp[ENDS[i] * 3 + c];
}
export function noteTo(X, pose, fk) {
  for (let i = 1; i < LAST; i++) qinvmul(X.q, i * 4, X.q, i * 4, pose.q, i * 4);
  for (let k = 0; k < 3; k++) X.p[k] = pose.p[k] - X.p[k];
  for (let i = 0; i < 4; i++) for (let c = 0; c < 3; c++) X.e[i * 3 + c] = fk.gp[ENDS[i] * 3 + c] - X.e[i * 3 + c];
}
export function layDelta(X, pose) {
  for (let i = 1; i < LAST; i++) qmul(pose.q, i * 4, pose.q, i * 4, X.q, i * 4);
  for (let k = 0; k < 3; k++) pose.p[k] += X.p[k];
}
// Shaping has moved under (1) or over (-1) the easing of hands and feet
// between sources. What that easing remembers moves with it.
export function moveEnds(X, m, way) {
  const S = m.soft, f = m.frame;
  if (!S || !S.L || !S.seen) return;
  const k = f.k * way, c = Math.cos(f.face) * k, s = Math.sin(f.face) * k;
  for (let i = 0; i < 4; i++) {
    const x = X.e[i * 3], z = X.e[i * 3 + 2], wx = z * c - x * s, wy = z * s + x * c, wz = X.e[i * 3 + 1] * k, L = S.L[i];
    L.t[0] += wx; L.t[1] += wy; L.t[2] += wz;
    L.p[0] += wx; L.p[1] += wy; L.p[2] += wz;
  }
}
