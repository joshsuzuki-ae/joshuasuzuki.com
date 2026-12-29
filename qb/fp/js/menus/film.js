// The film camera behind the start menu: an elevated end-zone angle, framed so
// the formation sits in the middle of the menu's window onto the full-screen canvas.
const DEG = Math.PI / 180;
const FIELD_W = 160 / 3;

export const SHOTS = {
  // Offsets from the ball in yards: camera, target, and how many yards across the window holds.
  endzone: { cam: [-6, -21, 10.5], at: [0.5, 9, 0], across: 50, most: 30 },
  high: { cam: [0, -22, 17], at: [0, 7, 0], across: 46, most: 34 },
  press: { cam: [-27, -9, 13], at: [2, 6, 0], across: 40, most: 30 },
  low: { cam: [9, -15, 6.5], at: [-1, 9, 1], across: 34, most: 26 },
};

export function filmCamera(ballX, los, rect, W, H, shot = SHOTS.endzone) {
  const x = ballX + shot.cam[0];
  const y = los + shot.cam[1];
  const z = shot.cam[2];
  // Lean toward the middle of the field when the ball is on a hash.
  const tx = ballX + shot.at[0] + (FIELD_W / 2 - ballX) * 0.6;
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
