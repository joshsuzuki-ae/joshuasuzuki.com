// Numbers for one exchange: interpenetration, pops, contact, sliding and cost.
// Lengths are reported in centimetres.
import { capsules, overlap } from "./body.js";
import { B, SIDES, BONES } from "./rig.js";
import { sub, len, qm, qi, rv } from "./math.js";

const CM = 91.44;
export const POP = 4.6; // cm per 1/60 s, the chest-pop bar used for smoothness
export const POP_ROT = 12; // degrees per 1/60 s change in a bone's turn
const JOINTS = ["pelvis", "spine_03", "head", "lowerarm_l", "lowerarm_r", "hand_l", "hand_r", "calf_l", "calf_r", "foot_l", "foot_r"].map((n) => B[n]);
const TURN = ["pelvis", "spine_03", "head", "upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r", "thigh_l", "thigh_r", "calf_l", "calf_r"].map((n) => B[n]);

export function penetration(ca, cb) {
  const r = { core: 0, limb: 0, hand: 0, sum: 0, worst: "", coreGap: Infinity };
  for (const x of ca) for (const y of cb) {
    const hard = (g) => g === "core" || g === "head";
    const k = x.group === "hand" || y.group === "hand" ? "hand" : hard(x.group) && hard(y.group) ? "core" : "limb";
    if (Math.abs(x.a[0] - y.a[0]) > 1.4 || Math.abs(x.a[1] - y.a[1]) > 1.4 || Math.abs(x.a[2] - y.a[2]) > 1.4) continue;
    const d = overlap(x, y).depth;
    if (k === "core") r.coreGap = Math.min(r.coreGap, -d);
    if (d <= 0) continue;
    if (k !== "hand") { r.sum += d; if (d > Math.max(r.core, r.limb)) r.worst = `${x.name}/${y.name}`; }
    if (d > r[k]) r[k] = d;
  }
  return r;
}
const gapTo = (p, caps, groups) => { let g = Infinity; for (const c of caps) if (groups.includes(c.group)) g = Math.min(g, -overlap({ a: p, b: p, r: 0.04 }, c).depth); return g; };

export function measure(sc, frames) {
  const S = { frames: 0, coreMax: 0, coreDeep: 0, limbMax: 0, limbDeep: 0, floorMax: 0, pops: 0, popMax: 0, jerk: 0, twist: 0, slide: 0, slideN: 0, touch: 0, hold: 0, drift: 0, driftMax: 0, ms: [], worst: "", held: 0, heldCore: 0, heldLimb: 0 };
  let jn = 0, prev = [null, null], pv = [null, null], pw = [null, null];
  const ca = [], cb = [];
  for (const f of frames) {
    const on = f.inside;
    for (let k = 0; k < 2; k++) {
      const P = f.poses[k];
      if (prev[k]) {
        const v = JOINTS.map((j) => sub(P.p[j], prev[k].p[j]));
        const w = TURN.map((j) => rv(qm(P.q[j], qi(prev[k].q[j]))));
        if (pv[k] && (on || f.wasIn)) {
          JOINTS.forEach((j, n) => {
            const e = len(sub(v[n], pv[k][n])) * CM;
            S.jerk += e * e; jn++;
            if (e > POP) S.pops++;
            if (e > S.popMax) { S.popMax = e; S.popWorst = `${f.t.toFixed(2)}s ${k ? "b" : "a"}.${BONES[j].name}`; }
          });
          TURN.forEach((j, n) => { if ((len(sub(w[n], pw[k][n])) * 180) / Math.PI > POP_ROT) S.twist++; });
        }
        pv[k] = v; pw[k] = w;
        // Foot sliding: a foot whose ankle stays at ground height.
        if (on && sc.kind === "block" && f.i < sc.end && f.t > 0.4) for (const s of SIDES) {
          const a = P.p[s.ball], b = prev[k].p[s.ball];
          if (a[2] < 0.05 * P.k && b[2] < 0.05 * P.k) { S.slide += Math.hypot(a[0] - b[0], a[1] - b[1]) * CM; S.slideN++; }
        }
      }
      prev[k] = P;
    }
    if (!on) continue;
    const live = f.i < sc.end;
    S.frames++; S.ms.push(f.ms);
    capsules(f.poses[0], ca); capsules(f.poses[1], cb);
    const pen = penetration(ca, cb);
    if (Math.max(pen.core, pen.limb) * CM > Math.max(S.coreMax, S.limbMax)) S.worst = `${f.t.toFixed(2)}s ${pen.worst}`;
    S.coreMax = Math.max(S.coreMax, pen.core * CM); S.limbMax = Math.max(S.limbMax, pen.limb * CM);
    if (pen.core * CM > 5) S.coreDeep++;
    if (pen.limb * CM > 6) S.limbDeep++;
    // The same, leaving out the handover from the running clips and the way out.
    if (live && f.t >= 0.25) { S.held++; if (pen.core * CM > 5) S.heldCore++; if (pen.limb * CM > 6) S.heldLimb++; }
    for (const caps of [ca, cb]) for (const c of caps) if (!c.name.startsWith("foot")) S.floorMax = Math.max(S.floorMax, (c.r - Math.min(c.a[2], c.b[2])) * CM);
    // Hands on the other man during the hold.
    const holding = live && (sc.kind === "block" ? f.t > 0.4 : f.t > 0.3 && f.t < 0.9);
    if (holding) {
      S.hold++;
      const palm = (P, s) => P.at(s.hand, s.palmAt);
      const nb = SIDES.filter((s) => gapTo(palm(f.poses[1], s), ca, ["core", "arm", "leg", "head"]) < 0.08).length;
      const na = SIDES.filter((s) => gapTo(palm(f.poses[0], s), cb, ["core", "arm", "hand"]) < 0.08).length;
      S.touch += sc.kind === "block" ? (na + nb) / 4 : nb / 2;
    }
    if (live) for (let k = 0; k < 2; k++) {
      const m = (k ? sc.b : sc.a)[f.i], p = f.poses[k].p[1];
      const d = Math.hypot(p[0] - m.x, p[1] - m.y) * CM;
      S.drift += d / 2; S.driftMax = Math.max(S.driftMax, d);
    }
  }
  const last = frames.findLast((f) => f.inside);
  const sorted = [...S.ms].sort((a, b) => a - b);
  const n = Math.max(1, S.frames);
  return {
    heldCore: S.heldCore / Math.max(1, S.held), heldLimb: S.heldLimb / Math.max(1, S.held),
    coreMax: S.coreMax, coreDeep: S.coreDeep / n, limbMax: S.limbMax, limbDeep: S.limbDeep / n, floor: S.floorMax,
    pops: (S.pops / n) * 60, twist: (S.twist / n) * 60, popMax: S.popMax, jerk: Math.sqrt(S.jerk / Math.max(1, jn)),
    slide: S.slideN ? (S.slide / S.slideN) * 60 : 0, touch: S.hold ? S.touch / S.hold : 0,
    drift: S.drift / n, driftMax: S.driftMax, down: last ? last.poses[0].p[1][2] * CM : 0, downB: last ? last.poses[1].p[1][2] * CM : 0,
    msFirst: S.ms[0] || 0, ms: S.ms.reduce((a, b) => a + b, 0) / n, msP95: sorted[Math.floor(sorted.length * 0.95)] || 0,
    worst: S.worst, popWorst: S.popWorst || "",
  };
}
