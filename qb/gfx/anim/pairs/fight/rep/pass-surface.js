// The outside of a man's trunk and pads as the drawn bodies have it, so
// that palms rest on the jersey. Radii in rest units about an upright axis
// 0.03 ahead of the root, every 15 degrees from straight ahead round to
// 150, at the heights in ROWS.
import * as T from "../../scratch.js";
import { clamp, lerp } from "../../math.js";

const ROWS = [1.3, 1.4, 1.5, 1.58, 1.66, 1.74], N = 11, STEP = Math.PI / 12, CZ = 0.03;
const SPINE_Y = 1.3826, SPINE_Z = -0.0364;
const flat = (rows) => Float32Array.from(rows.flat());
const slim = {
  top: 1.78, half: 0.35,
  r: flat([
    [0.13, 0.13, 0.14, 0.15, 0.18, 0.18, 0.18, 0.18, 0.17, 0.15, 0.14],
    [0.14, 0.14, 0.15, 0.16, 0.17, 0.18, 0.19, 0.19, 0.19, 0.19, 0.19],
    [0.17, 0.17, 0.2, 0.2, 0.21, 0.22, 0.23, 0.23, 0.23, 0.22, 0.2],
    [0.17, 0.17, 0.2, 0.22, 0.24, 0.3, 0.32, 0.32, 0.3, 0.23, 0.2],
    [0.16, 0.17, 0.2, 0.23, 0.28, 0.34, 0.36, 0.36, 0.33, 0.23, 0.21],
    [0.14, 0.16, 0.19, 0.22, 0.25, 0.32, 0.35, 0.35, 0.31, 0.23, 0.18],
  ]),
};
const SURF = {
  receiver: slim, quarterback: slim,
  lineman: {
    top: 1.795, half: 0.4,
    r: flat([
      [0.21, 0.21, 0.23, 0.24, 0.27, 0.27, 0.26, 0.25, 0.24, 0.24, 0.21],
      [0.22, 0.22, 0.24, 0.25, 0.27, 0.27, 0.26, 0.28, 0.29, 0.28, 0.26],
      [0.23, 0.24, 0.26, 0.27, 0.27, 0.27, 0.28, 0.3, 0.3, 0.29, 0.27],
      [0.23, 0.24, 0.27, 0.28, 0.3, 0.34, 0.36, 0.36, 0.35, 0.3, 0.27],
      [0.22, 0.24, 0.26, 0.3, 0.33, 0.38, 0.4, 0.4, 0.38, 0.32, 0.28],
      [0.17, 0.2, 0.26, 0.3, 0.31, 0.37, 0.39, 0.39, 0.37, 0.28, 0.24],
    ]),
  },
};

function radius(S, y, a) {
  let i = 0;
  while (i < ROWS.length - 2 && y > ROWS[i + 1]) i++;
  const u = clamp((y - ROWS[i]) / (ROWS[i + 1] - ROWS[i]), 0, 1);
  const f = clamp(Math.abs(a) / STEP, 0, N - 1.001), j = Math.floor(f), v = f - j, o = i * N + j, R = S.r;
  return lerp(lerp(R[o], R[o + 1], v), lerp(R[o + N], R[o + N + 1], v), u);
}

const L = [0, 0, 0], M = [0, 0, 0];
// A point on the trunk of pose P: `y` rest height, `a` radians round from
// his front toward his left. Above 1.74 the point rolls over the top of
// the pad. Writes the point, `lift` rest units off the surface, to `p` and
// the outward normal to `n`.
export function onBody(P, y, a, lift, p, n) {
  const S = SURF[P.build] || slim;
  const over = clamp((y - 1.72) / 0.1, 0, 1), yy = Math.min(y, 1.72);
  const r = radius(S, yy, a), dr = (radius(S, yy, a + 0.12) - radius(S, yy, a - 0.12)) / 0.24;
  const s = Math.sin(a), c = Math.cos(a);
  let nx = s - (dr / r) * c, nz = c + (dr / r) * s, ny = 0.15 * clamp((yy - 1.6) / 0.12, 0, 1);
  let l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
  let rr = r, h = yy;
  if (over > 0) {
    const e = over * Math.PI * 0.5, ce = Math.cos(e), se = Math.sin(e), bend = 0.07;
    rr = r - bend * (1 - ce); h = lerp(yy, S.top, se);
    nx *= ce; nz *= ce; ny = lerp(ny, 1, se);
    l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  }
  L[0] = s * rr + nx * lift; L[1] = h + ny * lift - SPINE_Y; L[2] = CZ + c * rr + nz * lift - SPINE_Z;
  M[0] = nx; M[1] = ny; M[2] = nz;
  P.atTo(p, 4, L);
  T.qrotTo(n, P.q[4], M);
  return p;
}

const Q = [0, 0, 0, 1], D = [0, 0, 0];
// Where world point `w` lies about the trunk of P: [angle, rest height, radius].
export function aboutBody(P, w, out) {
  T.qrotTo(D, T.qiTo(Q, P.q[4]), T.subTo(D, w, P.p[4]));
  const x = D[0] / P.k, y = D[1] / P.k + SPINE_Y, z = D[2] / P.k + SPINE_Z - CZ;
  out[0] = Math.atan2(x, z); out[1] = y; out[2] = Math.hypot(x, z);
  return out;
}
