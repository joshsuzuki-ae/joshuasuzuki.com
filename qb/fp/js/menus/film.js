// The film camera behind the start menu: an elevated end-zone angle, framed so
// the formation sits in the middle of the menu's window onto the full-screen canvas.
const DEG = Math.PI / 180;
const FIELD_W = 160 / 3;

export const SHOTS = {
  // Offsets from the ball in yards: camera, target, and how many yards across the window holds.
  endzone: { cam: [-6, -21, 10.5], at: [0.5, 9, 0], across: 50, most: 30 },
  // A wide, shallow window: a little further back, aimed nearer.
  wide: { cam: [-6, -24, 11], at: [0.5, 3.5, 0], across: 56, most: 30 },
  // A tall window: further back and higher, so the whole formation fits across.
  tall: { cam: [-2, -30, 14], at: [0, 8, 0], across: 42, most: 60 },
};

// `mid` is the middle of the play across the field, when it is known.
export function filmCamera(ballX, los, rect, W, H, mid = null) {
  const shape = rect.width / rect.height;
  const shot = shape < 1.3 ? SHOTS.tall : shape > 2.6 ? SHOTS.wide : SHOTS.endzone;
  // Lean toward the middle of the field when the ball is on a hash.
  const aim = mid == null || shot === SHOTS.endzone ? ballX + (FIELD_W / 2 - ballX) * 0.6 : mid;
  const x = (shot === SHOTS.tall ? aim : ballX) + shot.cam[0];
  const y = los + shot.cam[1];
  const z = shot.cam[2];
  const tx = aim + shot.at[0];
  const ty = los + shot.at[1];
  const dx = tx - x;
  const dy = ty - y;
  const dist = Math.hypot(dx, dy);
  const range = Math.hypot(dist, z - shot.at[2]);
  // Pixels per unit of tangent: fit `across` yards in the window, within limits on its height.
  const halfAcross = shot.across / 2 / range;
  const halfUp = shot.most / 2 / range;
  const focal = Math.max(rect.width / 2 / halfAcross, rect.height / 2 / halfUp);
  const fov = (2 * Math.atan(H / 2 / focal)) / DEG;
  const ox = rect.left + rect.width / 2 - W / 2;
  const oy = rect.top + rect.height / 2 - H / 2;
  const pitch = Math.atan2(shot.at[2] - z, dist) + Math.atan(oy / focal);
  const yaw = Math.atan2(dy, dx) + Math.atan(ox / focal) / Math.max(0.6, Math.cos(pitch));
  return { x, y, z, yaw, pitch, roll: 0, fov };
}

// World to window pixels, the way the picture's camera projects.
export function projector(cam, rect, W, H) {
  const focal = H / 2 / Math.tan((cam.fov * DEG) / 2);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const fw = [cy * cp, sy * cp, sp];
  const rt = [sy, -cy, 0];
  const up = [-cy * sp, -sy * sp, cp];
  return (x, y, z = 0) => {
    const v = [x - cam.x, y - cam.y, z - cam.z];
    const depth = v[0] * fw[0] + v[1] * fw[1] + v[2] * fw[2];
    if (depth < 0.5) return null;
    const a = (v[0] * rt[0] + v[1] * rt[1]) / depth;
    const b = (v[0] * up[0] + v[1] * up[1] + v[2] * up[2]) / depth;
    return { x: W / 2 + a * focal - rect.left, y: H / 2 - b * focal - rect.top };
  };
}
