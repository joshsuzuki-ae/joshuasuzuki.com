// Measures any two-body animation from the same few landmarks, with the
// same capsules and bars whichever rig produced them. Rules and bars follow
// metrics.js; lengths are in centimetres.

//
// A Body holds joints in yards, z up. The rigs put like-named spine bones
// in different places, so each reads the same anatomical points off its
// trunk: pelvis and chest are midway between the hip joints and between the
// shoulder joints of the rest pose, carried by the trunk bones (reaching
// shoulders would otherwise drag the chest). `across` gives the left-right
// line there. Shoulders and hips root the limbs.
import { add, sub, mul, madd, cross, len, dist, flat, mix, norm, reject, qrot, segDist } from "./vec.mjs";

export const CM = 91.44;
export const POP = 4.6;
// On the ground: the middle of the trunk at or below this height (carrier, tackler).
export const DOWN = [50, 60];
export const EARLY = 1.4; // s; the shipped animation's men start getting up from 1.46 s
const LANDMARKS = ["pelvis", "chest", "head", "elbowL", "elbowR", "handL", "handR", "kneeL", "kneeR", "footL", "footR"];

// Shared sizes in yards, between what the two rigs' meshes measure. Trunk
// entries: [place between hips and shoulders, half width, forward shift, radius].
const SHAPES = {
  slim: { trunk: [[0, 0.2, 0.03, 0.13], [0.35, 0.18, 0.04, 0.12], [0.7, 0.22, 0.03, 0.16], [1, 0.3, 0.01, 0.125]], arm: 0.065, forearm: 0.045, thigh: 0.1, shin: 0.06 },
  big: { trunk: [[0, 0.22, 0.04, 0.165], [0.35, 0.25, 0.065, 0.19], [0.7, 0.28, 0.04, 0.235], [1, 0.35, 0.01, 0.165]], arm: 0.095, forearm: 0.066, thigh: 0.132, shin: 0.08 },
};
const TRUNK = ["hips", "belly", "chest", "pads"];

const body = (j, [lo, hi]) => Object.assign(j, { pelvis: lo[0], chest: hi[0], across: [sub(lo[1], lo[2]), sub(hi[1], hi[2])] });

// ---- Reading the contact rig (28 bones, see rig.js) without importing it.
export const RIG = [0, 10].map((o) => ({ sh: 8 + o, el: 9 + o, wr: 10 + o, fg: 11 + o, hp: 12 + o, kn: 13 + o, ft: 14 + o }));
export const HEAD_AT = [0, 0.03, 0.05];
export const PALM_AT = [1, -1].map((g) => mul(norm([g * 0.0573, -0.06326, 0.10266]), 0.09));
const REST_TRUNK = [[1, [0.12905, -0.00679, -0.01247]], [4, [0.24736, 0.2849, 0.05358]]];
export const onRig = (P, i, o) => add(P.p[i], qrot(P.q[i], mul(o, P.k)));
export const rigKnown = (P) => P.p.length === 28 && Math.abs(dist(P.p[8], P.p[9]) / P.k - 0.3016) < 0.01;

export function fromRig(P) {
  const j = { head: onRig(P, 6, HEAD_AT) };
  ["L", "R"].forEach((s, n) => {
    const b = RIG[n];
    j["shoulder" + s] = P.p[b.sh]; j["elbow" + s] = P.p[b.el]; j["hand" + s] = onRig(P, b.wr, PALM_AT[n]);
    j["hip" + s] = P.p[b.hp]; j["knee" + s] = P.p[b.kn]; j["foot" + s] = P.p[b.ft];
  });
  return body(j, REST_TRUNK.map(([i, [w, y, z]]) => [onRig(P, i, [0, y, z]), onRig(P, i, [w, y, z]), onRig(P, i, [-w, y, z])]));
}

export function fromSkin(S) {
  const j = { head: S.head };
  ["l", "r"].forEach((s, n) => {
    const U = s.toUpperCase(), b = (x) => S.bones[`${x}_${s}`];
    j["shoulder" + U] = b("upperarm"); j["elbow" + U] = b("lowerarm"); j["hand" + U] = S.palms[n];
    j["hip" + U] = b("thigh"); j["knee" + U] = b("calf"); j["foot" + U] = b("foot");
  });
  return body(j, S.trunk);
}

export function capsules(j, build, girth = 1) {
  const T = SHAPES[build === "lineman" ? "big" : "slim"], up = norm(sub(j.chest, j.pelvis));
  const low = norm(reject(j.across[0], up), [0, 1, 0]), high = norm(reject(j.across[1], up), low);
  const cap = (name, group, a, b, r) => ({ name, group, a, b, r: r * girth });
  const out = T.trunk.map(([u, half, fwd, r], i) => {
    const X = norm(reject(mix(low, high, u), up), low), h = Math.max(0.01, half - r);
    const c = madd(mix(j.pelvis, j.chest, u), cross(X, up), fwd);
    return cap(TRUNK[i], "core", madd(c, X, -h), madd(c, X, h), r);
  });
  out.push(cap("head", "head", j.head, j.head, 0.14));
  for (const s of ["L", "R"]) {
    const g = (n) => j[n + s];
    out.push(cap("arm" + s, "arm", mix(g("shoulder"), g("elbow"), 0.3), g("elbow"), T.arm));
    // The forearm ends about at the wrist.
    out.push(cap("forearm" + s, "arm", g("elbow"), mix(g("elbow"), g("hand"), 1 - 0.1 / Math.max(0.2, dist(g("elbow"), g("hand")))), T.forearm));
    out.push(cap("hand" + s, "hand", g("hand"), g("hand"), 0.05));
    out.push(cap("thigh" + s, "leg", mix(g("hip"), g("knee"), 0.2), g("knee"), T.thigh));
    out.push(cap("shin" + s, "leg", g("knee"), g("foot"), T.shin));
  }
  return out;
}

const hard = (c) => c.group === "core" || c.group === "head";
function penetration(A, B) {
  const r = { core: 0, limb: 0, worst: "" };
  for (const x of A) for (const y of B) {
    if (x.group === "hand" || y.group === "hand") continue;
    if (Math.abs(x.a[0] - y.a[0]) > 1.2 || Math.abs(x.a[1] - y.a[1]) > 1.2 || Math.abs(x.a[2] - y.a[2]) > 1.2) continue;
    const d = (x.r + y.r - segDist(x.a, x.b, y.a, y.b)) * CM;
    if (d <= 0) continue;
    if (d > Math.max(r.core, r.limb)) r.worst = `${x.name}/${y.name}`;
    const k = hard(x) && hard(y) ? "core" : "limb";
    r[k] = Math.max(r[k], d);
  }
  return r;
}
// A palm within 0.12 yd of the other man's surface, as in metrics.js.
const touching = (j, caps, groups) => ["handL", "handR"].filter((h) => caps.some((c) => groups.includes(c.group) && segDist(j[h], j[h], c.a, c.b) - c.r < 0.12)).length;

const trunkZ = (j) => ((j.pelvis[2] + j.chest[2]) / 2) * CM;

// frames: [{ i, t, inside, wasIn, ms, bodies: [carrierOrBlocker, other] | null }]
// A null pair of bodies (a man not drawn) is skipped.
export function neutral(sc, frames, { until = Infinity, girth = 1 } = {}) {
  const block = sc.kind === "block";
  const S = { n: 0, coreMax: 0, coreDeep: 0, limbMax: 0, limbDeep: 0, held: 0, heldCore: 0, heldLimb: 0, pops: 0, popsLate: 0, popMax: 0, hold: 0, touch: 0, drift: 0, driftMax: 0, driftN: 0, axisMin: Infinity, thinCore: 0, thinLimb: 0 };
  const ms = [], downAt = [null, null], low = [Infinity, Infinity], start = [null, null];
  let prev = null, pv = null, last = null, worst = "";
  for (const f of frames) {
    if (f.t >= until) break;
    const J = f.bodies;
    if (!J) { prev = pv = null; continue; }
    if (prev) {
      const v = J.map((j, k) => LANDMARKS.map((n) => sub(j[n], prev[k][n])));
      if (pv && (f.inside || f.wasIn)) for (let k = 0; k < 2; k++) v[k].forEach((d, n) => {
        const e = len(sub(d, pv[k][n])) * CM;
        if (e > POP) { S.pops++; if (f.t >= 0.25) S.popsLate++; }
        S.popMax = Math.max(S.popMax, e);
      });
      pv = v;
    }
    prev = J;
    if (!f.inside) continue;
    const live = f.i < sc.end, A = capsules(J[0], sc.builds[0], girth), B = capsules(J[1], sc.builds[1], girth), pen = penetration(A, B);
    S.n++; ms.push(f.ms);
    S.axisMin = Math.min(S.axisMin, segDist(J[0].pelvis, J[0].chest, J[1].pelvis, J[1].chest) * CM);
    if (Math.max(pen.core, pen.limb) > Math.max(S.coreMax, S.limbMax)) worst = `${f.t.toFixed(2)}s ${pen.worst}`;
    S.coreMax = Math.max(S.coreMax, pen.core); S.limbMax = Math.max(S.limbMax, pen.limb);
    if (pen.core > 5) S.coreDeep++;
    if (pen.limb > 6) S.limbDeep++;
    // How much of it survives 15% thinner capsules.
    const thin = penetration(capsules(J[0], sc.builds[0], girth * 0.85), capsules(J[1], sc.builds[1], girth * 0.85));
    if (thin.core > 5) S.thinCore++;
    if (thin.limb > 6) S.thinLimb++;
    if (live && f.t >= 0.25) { S.held++; if (pen.core > 5) S.heldCore++; if (pen.limb > 6) S.heldLimb++; }
    if (live && (block ? f.t > 0.4 : f.t > 0.3 && f.t < 0.9)) {
      S.hold++;
      const nb = touching(J[1], A, ["core", "arm", "leg", "head"]);
      S.touch += block ? (nb + touching(J[0], B, ["core", "arm", "hand"])) / 4 : nb / 2;
    }
    if (live) {
      S.driftN++;
      J.forEach((j, k) => { const m = (k ? sc.b : sc.a)[f.i], d = Math.hypot(j.pelvis[0] - m.x, j.pelvis[1] - m.y) * CM; S.drift += d / 2; S.driftMax = Math.max(S.driftMax, d); });
    }
    J.forEach((j, k) => {
      const z = trunkZ(j);
      start[k] ||= j.pelvis;
      low[k] = Math.min(low[k], z);
      if (downAt[k] === null && z <= DOWN[k]) downAt[k] = f.t;
    });
    last = J;
  }
  const n = Math.max(1, S.n), sorted = [...ms].sort((a, b) => a - b);
  const out = {
    frames: S.n, coreMax: S.coreMax, coreDeep: S.coreDeep / n, limbMax: S.limbMax, limbDeep: S.limbDeep / n,
    heldCore: S.heldCore / Math.max(1, S.held), heldLimb: S.heldLimb / Math.max(1, S.held), thinCore: S.thinCore / n, thinLimb: S.thinLimb / n, axisMin: S.axisMin,
    pops: (S.pops / n) * 60, popsLate: (S.popsLate / Math.max(1, S.n - 15)) * 60, popMax: S.popMax,
    touch: S.hold ? S.touch / S.hold : 0, drift: S.drift / Math.max(1, S.driftN), driftMax: S.driftMax,
    ms: ms.reduce((a, b) => a + b, 0) / n, msFirst: ms[0] || 0, msP95: sorted[Math.floor(sorted.length * 0.95)] || 0, worst,
  };
  if (!block && last) Object.assign(out, {
    downTime: downAt[0], downTimeB: downAt[1], bothDown: downAt[0] !== null && downAt[1] !== null ? 1 : 0,
    bothDownEnd: last.every((j, k) => trunkZ(j) <= DOWN[k]) ? 1 : 0, low: low[0], lowB: low[1],
    travel: flat(start[0], last[0].pelvis) * CM, travelB: flat(start[1], last[1].pelvis) * CM,
  });
  return out;
}
