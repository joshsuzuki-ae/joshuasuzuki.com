// Seats the chest of one source on the hips of another. The correction is
// spread up the back, and the chest turns only so far from the hips: past
// that the hips come round with it.
import { clamp, wrap, smooth } from "./locomotion/math.js";
import { P, Q, place, setQ, fkOf } from "./skeleton.js";
import { moveEnd } from "./soften.js";
import { add, sub, qi, qm, qv, qa, qs, UP, LEFT } from "./vec.js";

const KNEE = 1.0, CAP = 1.33; // radians of twist taken as asked, and the most

export const yawOf = (q) => { const l = qv(q, LEFT); return -Math.atan2(l[2], l[0]); };

// Turns the back so the chest takes `chest` (rig space). `gate` 0..1 fades
// the cap in with the overlay. Leaves the hip turn for settleHips().
export function seatChest(m, chest, gate) {
  const { sk, base, fk } = m, was = [0, 1, 2, 3, 4].map((b) => Q(fk, b)), d = qm(chest, qi(was[4]));
  let tw = wrap(yawOf(chest) - yawOf(was[1]));
  const last = m.cut ? 0 : m.twist || 0;
  // Keep to the side he was already turning toward.
  if (tw * last < 0 && Math.abs(tw) > 2.4 && Math.abs(last) > 2) tw = Math.sign(last) * Math.min(3.6, Math.abs(last + wrap(tw - last)));
  const a = Math.abs(tw);
  m.twist = tw;
  m.hipTurn = a > KNEE ? Math.sign(tw) * clamp(a - KNEE - (CAP - KNEE) * (1 - Math.exp((KNEE - a) / (CAP - KNEE))), 0, 1.8) * gate : 0;
  const hips = qa(UP, m.hipTurn);
  [[2, 0.35], [3, 0.7], [4, 1]].forEach(([b, k]) => setQ(sk, base, fk, b, k < 1 ? qm(qs(hips, d, k), was[b]) : chest));
  fkOf(sk, base, fk);
}

// Brings the hips round under the settled chest. A foot on the turf turns
// less than one in the air.
export function settleHips(m, seated) {
  const turn = seated ? m.hipTurn : 0;
  if (!seated) m.twist = m.hipTurn = 0;
  if (!turn) return;
  const { sk, base, fk } = m, hips = qa(UP, turn), at1 = P(fk, 1), back = Q(fk, 2);
  const round = (v, k) => add(at1, qv(qa(UP, turn * k), sub(v, at1)));
  setQ(sk, base, fk, 1, qm(hips, Q(fk, 1)));
  setQ(sk, base, fk, 2, back);
  for (const S of sk.sides) {
    const foot = P(fk, S.foot), fq = Q(fk, S.foot), tq = Q(fk, S.toe);
    const k = 0.3 + 0.5 * smooth(0.03, 0.25, foot[1] - S.ankle);
    for (const b of [S.leg.a, S.leg.b, S.foot]) place(sk, base, fk, b);
    // Knees split the difference with the hips.
    const knee = qa(UP, -turn * (0.5 - k / 2)), q1 = Q(fk, 1);
    setQ(sk, base, fk, S.leg.a, qm(knee, Q(fk, S.leg.a)));
    place(sk, base, fk, S.leg.b); place(sk, base, fk, S.foot);
    moveEnd(sk, base, fk, S.leg, round(foot, k), qv(q1, [S.sg * 0.1, 0, 1]), true);
    setQ(sk, base, fk, S.foot, qm(qa(UP, turn * (0.25 + k / 2)), fq));
    setQ(sk, base, fk, S.toe, qm(qa(UP, turn * (0.25 + k / 2)), tq));
  }
  fkOf(sk, base, fk);
}
