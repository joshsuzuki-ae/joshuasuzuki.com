// The way a man snapped in jet motion goes round the quarterback on the
// measured bodies (state.physics === 2). He carries his speed across and
// turns upfield slowly while the quarterback starts back, so under center
// they mostly meet with him behind. The lane is read off where the snap
// found him and the planned drop (state.dropPath), so a replay takes the
// same one.

// Yards a second he covers across, and how fast he gains ground upfield
// (yards for each yard across, squared).
const PACE = 8.6;
const RISE = 0.04;
// Seconds either side of their meeting over which the way he passes is read.
const SPAN = 0.1;

export const jetLaneOn = (state) => state.physics === 2 && !!state.dropPath && state.dropPath.length > 0;

// How far up the field the planned drop has the quarterback at time t.
function dropY(path, t) {
  let a = path[0];
  if (t <= a.t) return a.y;
  for (let i = 1; i < path.length; i++) {
    const b = path[i];
    if (t <= b.t) return b.t > a.t ? a.y + ((b.y - a.y) * (t - a.t)) / (b.t - a.t) : b.y;
    a = b;
  }
  return a.y;
}

// { ux, uy } along the way he passes the quarterback, { nx, ny } toward the
// side he passes on.
export function jetLane(state, home, way) {
  const path = state.dropPath;
  const ahead = Math.max(0, (state.qbStart.x - home.x) * way);
  const t = ahead / PACE;
  const gap = home.y + RISE * ahead * ahead - dropY(path, t);
  // His way as the dropping quarterback sees it.
  const t0 = Math.max(0, t - SPAN), t1 = t + SPAN;
  const back = (dropY(path, t0) - dropY(path, t1)) / (t1 - t0);
  const up = 2 * RISE * Math.max(ahead, 1) * PACE + Math.max(0, back);
  const l = Math.hypot(PACE, up);
  const ux = (way * PACE) / l, uy = up / l;
  const sg = gap > 0 ? way : -way;
  return { ux, uy, nx: -uy * sg, ny: ux * sg, long: 1.5 };
}
