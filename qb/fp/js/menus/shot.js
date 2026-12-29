// The camera behind the start menu: low behind the quarterback's shoulder,
// through a long lens, with him held in the right of the frame (or high in
// it on an upright phone) so the menu has the dark side to itself.

const DEG = Math.PI / 180;

// Offsets in yards from the quarterback; `at` is where he lands on screen,
// as a share of the width and height from the middle.
export const SHOTS = {
  wide: { x: -4.2, y: -6.2, z: 1.15, aim: 1.3, fov: 30, at: [0.17, 0.0] },
  short: { x: -4.4, y: -6.4, z: 1.15, aim: 1.3, fov: 29, at: [0.18, 0.0] },
  tall: { x: -3.6, y: -7.4, z: 1.3, aim: 1.3, fov: 46, at: [0.06, 0.25] },
};

export function menuShot(s, cam, aspect) {
  const shot = aspect < 1 ? SHOTS.tall : aspect > 1.95 ? SHOTS.short : SHOTS.wide;
  const q = s.qb;
  // Under center he stands in the line: step back so the line stays in frame.
  const tucked = Math.max(0, 4 - (s.los - q.y));
  cam.x = q.x + shot.x - tucked * 0.3;
  cam.y = q.y + shot.y - tucked * 0.6;
  cam.z = shot.z;
  cam.roll = 0;
  cam.fov = shot.fov;
  const dx = q.x - cam.x;
  const dy = q.y - cam.y;
  const half = Math.tan((cam.fov * DEG) / 2);
  cam.yaw = Math.atan2(dy, dx) + Math.atan(2 * shot.at[0] * half * aspect);
  cam.pitch = Math.atan2(shot.aim - cam.z, Math.hypot(dx, dy)) - Math.atan(2 * shot.at[1] * half);
  return cam;
}

// Anyone standing between the lens and the quarterback, or right on the lens.
export function inTheWay(s, cam) {
  const out = new Set();
  const q = s.qb;
  const len = Math.hypot(q.x - cam.x, q.y - cam.y);
  const ux = (q.x - cam.x) / len;
  const uy = (q.y - cam.y) / len;
  for (const p of [...s.offense, ...s.defense]) {
    if (p === q) continue;
    const rx = p.x - cam.x;
    const ry = p.y - cam.y;
    const along = rx * ux + ry * uy;
    const off = Math.abs(rx * uy - ry * ux);
    if (Math.hypot(rx, ry) < 2.2 || (along > 0 && along < len + 0.4 && off < 0.9)) out.add(p.id);
  }
  return out;
}
