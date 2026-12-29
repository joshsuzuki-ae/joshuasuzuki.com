// The shot behind the start menu: low and off to the left of the formation, looking across the formation into the bowl. The formation is framed
// in the part of the screen the graphics leave open.
export function menuCamera(cam, s, aspect) {
  const cx = s.ballX ?? 26.67;
  const los = s.los ?? 35;
  const tall = aspect < 1;
  const phone = !tall && matchMedia("(max-height: 520px)").matches;
  const [x, y, z, fov, ax, ay] = tall ? [cx - 5, los - 20, 2.4, 72, 0.5, 0.24] : phone ? [cx - 11, los - 21, 1.6, 58, 0.7, 0.27] : [cx - 11, los - 19, 1.4, 58, 0.7, aspect > 1.7 ? 0.33 : 0.35];
  const dx = cx - x;
  const dy = los + 1 - y;
  const half = Math.tan((fov * Math.PI) / 360);
  Object.assign(cam, {
    x,
    y,
    z,
    fov,
    roll: 0,
    yaw: Math.atan2(dy, dx) + Math.atan((ax - 0.5) * 2 * half * aspect),
    pitch: Math.atan2(1 - z, Math.hypot(dx, dy)) - Math.atan((0.5 - ay) * 2 * half),
  });
  return cam;
}
