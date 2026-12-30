// The camera behind the start menu: low, off the offense's shoulder, looking
// across the formation into the stands. It is a still frame.

// Yards from the ball: where the camera stands and what it looks at, the
// middle of the line of scrimmage.
export const SHOT = { from: [6, -12, 1.6], at: [-0.5, 0, 1.3], fov: 46 };
// Inside the stadium's wall, clear of the benches.
const BOUNDS = { left: -6, right: 59, back: -16, front: 116 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const RAD = Math.PI / 180;

// Puts `cam` on the shot for the formation in `s`. `aim` moves the formation
// across and down the screen, as shares of its width and height. `part` is
// the share of the screen's width the shot is seen through.
export function backdropCam(cam, s, aim, aspect = 16 / 9, shot = SHOT, part = 1) {
  const bx = Number.isFinite(s.ballX) ? s.ballX : s.qb.x;
  const by = s.los;
  // On the left hash the camera takes the other shoulder.
  const flip = bx + shot.from[0] < BOUNDS.left + 8 ? -1 : 1;
  const x = clamp(bx + shot.from[0] * flip, BOUNDS.left, BOUNDS.right);
  const y = clamp(by + shot.from[1], BOUNDS.back, BOUNDS.front);
  const z = shot.from[2];
  const tx = bx + shot.at[0] * flip;
  const ty = by + shot.at[1];
  const tz = shot.at[2];
  // A tall screen opens the lens, so the line still fits across it.
  const wide = Math.tan((shot.fov * RAD) / 2) * (16 / 10);
  const seen = Math.max(0.3, aspect * part);
  const lens = clamp(Math.max(shot.fov, (2 * Math.atan((wide * 0.62) / seen)) / RAD), shot.fov, 78);
  const fov = clamp((2 * Math.atan(Math.tan((lens * RAD) / 2) / Math.sqrt(part))) / RAD, shot.fov, 80);
  const half = Math.tan((fov * RAD) / 2);
  cam.x = x;
  cam.y = y;
  cam.z = z;
  cam.yaw = Math.atan2(ty - y, tx - x) + Math.atan(2 * (aim.x || 0) * half * aspect);
  cam.pitch = Math.atan2(tz - z, Math.hypot(tx - x, ty - y)) + Math.atan(2 * (aim.y || 0) * half);
  cam.roll = 0;
  cam.fov = fov;
  return cam;
}

// Where the formation stands behind the start menu, and which play it lines
// up in. `more` goes to buildScenario beside the playbook.
export function backdropSpot({ dateKey, book, game, centerX }) {
  return { seed: 7, at: { down: 1, togo: 10, los: 35, ballX: centerX }, more: {} };
}
