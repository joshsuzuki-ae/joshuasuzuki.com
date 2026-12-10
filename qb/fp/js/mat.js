// Column-major 4x4 matrices (Float32Array(16), the layout WebGL expects) and
// the camera math for the helmet view. World space is the sim's: x across the
// field, y downfield, z up, in yards. Angles are the sim's too: atan2(dy, dx),
// so straight downfield is PI / 2.

export const mat4 = () => new Float32Array(16);

export function perspective(out, fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

// out = a * b
export function multiply(out, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4];
    const b1 = b[c * 4 + 1];
    const b2 = b[c * 4 + 2];
    const b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

// The camera's right, up and forward vectors for a head turned to `yaw`,
// tilted to `pitch` (positive looks up) and rolled by `roll`.
export function headBasis(basis, yaw, pitch, roll = 0) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const f = basis.f;
  const r = basis.r;
  const u = basis.u;
  f[0] = cp * cy;
  f[1] = cp * sy;
  f[2] = sp;
  const r0x = sy;
  const r0y = -cy;
  const u0x = -cy * sp;
  const u0y = -sy * sp;
  const u0z = cp;
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  r[0] = r0x * cr + u0x * sr;
  r[1] = r0y * cr + u0y * sr;
  r[2] = u0z * sr;
  u[0] = u0x * cr - r0x * sr;
  u[1] = u0y * cr - r0y * sr;
  u[2] = u0z * cr;
  return basis;
}

export const newBasis = () => ({ r: [1, 0, 0], u: [0, 0, 1], f: [0, 1, 0] });

export function viewMatrix(out, eye, basis) {
  const { r, u, f } = basis;
  out[0] = r[0];
  out[4] = r[1];
  out[8] = r[2];
  out[12] = -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]);
  out[1] = u[0];
  out[5] = u[1];
  out[9] = u[2];
  out[13] = -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]);
  out[2] = -f[0];
  out[6] = -f[1];
  out[10] = -f[2];
  out[14] = f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2];
  out[3] = 0;
  out[7] = 0;
  out[11] = 0;
  out[15] = 1;
  return out;
}

// World point to CSS pixels. Returns null behind the camera.
export function projectPoint(vp, x, y, z, W, H, out = {}) {
  const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  if (w < 0.05) return null;
  out.x = ((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) / w * 0.5 + 0.5) * W;
  out.y = (0.5 - (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) / w * 0.5) * H;
  out.depth = w;
  return out;
}

export function angleDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function hexColor(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
