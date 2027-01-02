// The surface of the upper body as it is drawn: a radius for each
// direction out of a point under either shoulder pad, so that a grip can
// slide from the chest round the pad and over its top without leaving it.
// Also the volumes two grappling trunks are spaced by.
import { SIDES } from "../../rig.js";
import { overlapNow } from "../../body.js";
import { clamp, smooth } from "../../math.js";
import { v3, set3, atTo, qrotTo, normTo, crossTo, subTo } from "../../scratch.js";
import { hypot3 } from "../../../../../js/gameday/hypot.js";

const DEG = Math.PI / 180;
// Rows: elevation -50..90 degrees. Columns: azimuth -60..180, 0 ahead and
// 90 out to the side. Hundredths of a rest unit.
const AZ0 = -60 * DEG, EL0 = -50 * DEG, STEP = 20 * DEG, NA = 13, NE = 8;
const flat = (rows) => Float64Array.from(rows.flat(), (v) => v / 100);
const HEAVY = flat([
  [40, 38, 36, 33, 31, 28, 25, 22, 21, 24, 27, 28, 29],
  [40, 35, 30, 27, 24, 20, 19, 19, 20, 21, 23, 25, 26],
  [39, 33, 26, 23, 22, 21, 22, 22, 23, 23, 22, 22, 22],
  [39, 32, 25, 24, 23, 23, 25, 26, 28, 29, 26, 22, 22],
  [36, 26, 23, 24, 25, 25, 26, 28, 29, 28, 26, 23, 22],
  [26, 21, 21, 22, 23, 24, 24, 24, 25, 24, 22, 21, 21],
  [19, 19, 19, 19, 19, 20, 20, 20, 20, 20, 21, 21, 21],
  [19, 19, 19, 19, 19, 19, 19, 19, 19, 19, 19, 19, 19],
]);
const LIGHT = flat([
  [40, 33, 27, 21, 18, 16, 15, 15, 15, 16, 17, 20, 22],
  [34, 29, 23, 20, 17, 15, 15, 15, 15, 15, 16, 17, 19],
  [34, 26, 20, 17, 16, 16, 17, 18, 19, 19, 18, 16, 16],
  [34, 24, 19, 17, 17, 18, 22, 24, 25, 23, 19, 16, 16],
  [33, 22, 19, 19, 19, 20, 23, 25, 26, 24, 20, 18, 17],
  [20, 19, 19, 20, 20, 20, 22, 23, 23, 22, 21, 19, 19],
  [19, 19, 18, 17, 18, 18, 18, 18, 18, 18, 18, 18, 18],
  [18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 18],
]);
export const AZ_LO = -0.9, AZ_HI = 2.9, EL_LO = -0.85, EL_HI = 1.45;
// Centre in the chest bone's frame.
const CX = 0.14, CY = 1.62 - 1.383, CZ = 0.02 + 0.036;

function radius(T, az, el) {
  const a = clamp((az - AZ0) / STEP, 0, NA - 1.001), e = clamp((el - EL0) / STEP, 0, NE - 1.001);
  const i = a | 0, j = e | 0, fa = a - i, fe = e - j, o = j * NA + i;
  const r0 = T[o] + (T[o + 1] - T[o]) * fa, r1 = T[o + NA] + (T[o + NA + 1] - T[o + NA]) * fa;
  return r0 + (r1 - r0) * fe;
}
function local(o, T, az, el, lift) {
  const r = radius(T, az, el) + lift, c = Math.cos(el);
  return set3(o, Math.sin(az) * c * r, Math.sin(el) * r, Math.cos(az) * c * r);
}
const L0 = v3(), L1 = v3(), L2 = v3(), L3 = v3(), W1 = v3();

// World point `p` and outward normal `n` on side `sg` (+1 left) of P's
// upper body. `lift` stands off the surface, in rest units.
export function onShell(p, n, P, sg, az, el, lift = 0) {
  const T = P.build === "lineman" ? HEAVY : LIGHT;
  az = clamp(az, AZ_LO, AZ_HI); el = clamp(el, EL_LO, EL_HI);
  local(L0, T, az, el, lift);
  L0[0] *= sg;
  if (n) {
    const d = 0.12;
    local(L1, T, az + d, el, 0); local(L2, T, az - d, el, 0); subTo(L1, L1, L2);
    local(L2, T, az, Math.min(el + d, 1.55), 0); local(L3, T, az, el - d, 0); subTo(L2, L2, L3);
    crossTo(L3, L1, L2);
    normTo(L3, L3, normTo(W1, L0));
    // Half way to the plain direction, which keeps palms steady.
    W1[0] *= sg; normTo(W1, W1);
    normTo(L3, set3(L3, (L3[0] + W1[0]) * sg, L3[1] + W1[1], L3[2] + W1[2]));
    qrotTo(n, P.q[4], L3);
  }
  atTo(p, P.p[4], P.q[4], set3(L1, L0[0] + CX * sg, L0[1] + CY, L0[2] + CZ), P.k);
  // Out on the pad the surface rides with the shoulder.
  const w = smooth((az - 0.7) / 0.6) * smooth((el + 0.3) / 0.4) * (1 - smooth((az - 2.0) / 0.6)) * (1 - smooth((el - 0.9) / 0.4));
  if (w > 0) {
    const j = P.p[SIDES[sg > 0 ? 0 : 1].arm.a];
    atTo(W1, P.p[4], P.q[4], set3(L1, 0.2474 * sg, 0.2849, 0.0536), P.k);
    p[0] += (j[0] - W1[0]) * w; p[1] += (j[1] - W1[1]) * w; p[2] += (j[2] - W1[2]) * w;
  }
  return p;
}

// ---- Volumes for spacing, fitted to the drawn trunks.
const REST = { 1: [1.135, 0], 3: [1.311, -0.027], 4: [1.383, -0.036] };
const cap = (bone, y, half, zc, r) => { const o = REST[bone], h = Math.max(0.01, half - r); return { bone, a: [-h, y - o[0], zc - o[1]], b: [h, y - o[0], zc - o[1]], r }; };
const HEAD = { bone: 6, a: [0, 0.08, -0.01], b: [0, 0.06, 0.08], r: 0.15 };
const VOLS = {
  lineman: [cap(1, 1.2, 0.25, 0.05, 0.2), cap(3, 1.36, 0.26, 0.04, 0.2), cap(4, 1.52, 0.28, 0.035, 0.225), cap(4, 1.66, 0.4, 0.03, 0.16), cap(4, 1.66, 0.22, 0.04, 0.18), HEAD],
  receiver: [cap(1, 1.2, 0.19, 0.02, 0.14), cap(3, 1.36, 0.18, 0.03, 0.14), cap(4, 1.52, 0.23, 0.025, 0.17), cap(4, 1.67, 0.36, 0.02, 0.13), cap(4, 1.66, 0.18, 0.03, 0.15), HEAD],
};
const NV = 6, mk = () => Array.from({ length: NV }, () => ({ a: v3(), b: v3(), r: 0.1 }));
const VA = mk(), VB = mk();
function fill(o, P) { const V = VOLS[P.build] || VOLS.receiver; for (let i = 0; i < NV; i++) { atTo(o[i].a, P.p[V[i].bone], P.q[V[i].bone], V[i].a, P.k); atTo(o[i].b, P.p[V[i].bone], P.q[V[i].bone], V[i].b, P.k); o[i].r = V[i].r * P.k; } }
function along(x, y, R, fx, fy) {
  const o = overlapNow(x, y);
  if (R - o.l < -0.6) return -1;
  const dx = o.q[0] - o.p[0], dy = o.q[1] - o.p[1], al = dx * fx + dy * fy, off = hypot3(dx - fx * al, dy - fy * al, o.q[2] - o.p[2]);
  return off < R ? Math.sqrt(R * R - off * off) - al : -1;
}
const ROOM = { trunk: 0, head: 0, helm: 0 };
const HA = { a: v3(), b: v3(), r: 0.13 }, HB = { a: v3(), b: v3(), r: 0.13 }, H1 = v3(), H2 = v3();
// The helmet as carried on the upper trunk.
function helm(o, P) {
  atTo(H1, P.p[4], P.q[4], set3(L1, 0, 0.08, 0), P.k); atTo(H2, P.p[4], P.q[4], set3(L1, 0, 0.1, 0.06), P.k);
  for (let i = 0; i < 3; i++) { o.a[i] = P.p[6][i] + H1[i] - P.p[4][i]; o.b[i] = P.p[6][i] + H2[i] - P.p[4][i]; }
  o.r = 0.13 * P.k; return o;
}
// How far B must go along (fx, fy) to leave `gap` between the trunks and
// `hm` about the helmets.
export function spacing(A, B, fx, fy, gap, hm) {
  fill(VA, A); fill(VB, B);
  let tr = -1, hd = -1;
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) tr = Math.max(tr, along(VA[i], VB[j], VA[i].r + VB[j].r + gap, fx, fy));
    hd = Math.max(hd, along(VA[5], VB[i], VA[5].r + VB[i].r * 0.85 + hm, fx, fy), along(VA[i], VB[5], VA[i].r * 0.85 + VB[5].r + hm, fx, fy));
  }
  hd = Math.max(hd, along(VA[5], VB[5], VA[5].r + VB[5].r + hm, fx, fy));
  helm(HA, A); helm(HB, B);
  ROOM.helm = along(HA, HB, HA.r + HB.r + 0.07, fx, fy);
  ROOM.trunk = tr; ROOM.head = hd;
  return ROOM;
}
