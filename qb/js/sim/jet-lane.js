// A man snapped in jet motion once bodies are solid. His one straight line
// to the flat climbs through the backs of his own linemen as they set. He
// holds the lane behind them and bends up into the flat once he is past
// the end of the line. The lane is a way round on his route (route-run.js
// `run.around`), so whoever predicts him sees it too and his line to the
// sideline stays as it was. A lineman setting back into that lane, or a
// back stepping up into it, waits a beat for him to go by.

export const JET_LANE = {
  on: true,
  deep: 3.0, // yards behind the line of scrimmage he passes the end of the line at
  past: 0.6, // yards past the last blocker that he stays down
  early: 0.3, // yards sooner the way round turns up, since he aims ahead of himself
  look: 1.3, // yards ahead he aims along it
  lat: 1.15, // share of his sideways pull he bends with
  steep: 0.5, // most yards back per yard across on the way to that depth
  dip: 0.6, // share of the way there by which he has taken that depth
  qb: 1.3, // yards he keeps in front of the quarterback
  box: 6, // yards from the ball within which a blocker is part of the line
  back: 1.2, // yards along per yard off his line, coming back to it
  most: 0.8, // share of his line by which he is back on it
  pace: 0.75, // share of his top speed he carries through the lane
  short: 0.7, // yards before the end of the lane that he lets that speed go
  // Blockers letting him by.
  wait: true,
  room: 1.2, // yards they leave him
  see: 0.7, // seconds ahead they see him coming
  acc: 16, // yd/s per second they pull up at
  give: 0.5, // yd/s at most they step away
  until: 1.4, // seconds into the snap that this lasts
};

const laneOf = (r) => {
  const run = r && r.route && r.route.run;
  const B = run && !run.left && run.around ? run.around.bumps[0] : null;
  return B && B.look ? B : null;
};

// The way that takes `r` behind the line, as bumps, or null when he needs
// none. `L` is his first leg. The first bump also carries `look`, `lat`
// and the `pace` he keeps until `till` yards along.
export function jetLane(state, r, L) {
  const K = JET_LANE;
  const d = state.drop;
  const q = state.qb;
  if (!K.on || state.solid !== 1 || !d || !q || !L) return null;
  if (d.run || d.rpo || d.option || d.shovel) return null;
  const across = Math.abs(L.ux);
  if (across < 0.6 || L.uy <= 0) return null;
  const under = q.y > r.y;
  const way = L.ux < 0 ? -1 : 1;
  const bx = state.ballX;
  let edge = -Infinity;
  for (const o of state.offense) {
    if (o === r || o === q) continue;
    if (o.pos !== "OL" && !(o.status === "blocking" && o.y > state.los - 2.5)) continue;
    const x = (o.x - bx) * way;
    if (x < K.box && x > edge) edge = x;
  }
  const go = edge + K.past - (r.x - bx) * way;
  if (!(go > 1.5)) return null;
  // Under center he crosses behind the quarterback at the depth he has.
  // Otherwise no deeper than leaves the quarterback his room.
  const y = under ? r.y : Math.max(Math.min(r.y, state.los - K.deep), r.y - go * K.steep, Math.min(r.y, q.y + K.qb));
  // Yards off his line, square to it, per yard along that keep his depth.
  const hold = L.uy / across;
  const c = Math.max(1.2, go / across - K.early);
  const dip = (r.y - y) / across;
  const end = Math.min(c + 2 + (c * hold + dip) * K.back, L.l * K.most);
  if (end < c + 3) return null;
  // Square to the line, toward his own goal.
  const bump = (b, m) => ({ a: 0, b, c, d: end, x: L.uy * way * m, y: -across * m });
  const A = { ...bump(c, c * hold), look: K.look, lat: K.lat, pace: r.attrs.speed * K.pace, till: c + K.early - K.short };
  return dip > 0.05 ? [A, bump(c * K.dip, dip)] : [A];
}

// One tick of the blockers near his lane.
export function jetStep(state, dt) {
  const K = JET_LANE;
  if (!K.on || !K.wait || state.t > K.until || !state.motion) return;
  if ((state.phase !== "live" && state.phase !== "air") || state.qbRunner || state.scramble) return;
  const r = state.byId[state.motion.id];
  if (!laneOf(r)) return;
  const way = r.route.run.legs[0].ux < 0 ? -1 : 1;
  const v = r.vx * way;
  if (v < 3) return;
  const O = state.offense;
  for (let i = 0; i < O.length; i++) {
    const o = O[i];
    if (o === r || !o.solid || o.down > 0) continue;
    const ahead = (o.x - r.x) * way;
    if (ahead < -0.5 || ahead > v * K.see) continue;
    const t = Math.max(0, ahead) / v;
    const y = r.y + r.vy * t;
    const span = Math.max(0.15, t);
    if (o.pos === "OL") {
      if (o.y < r.y || o.vy >= 0) continue;
      const can = Math.min(K.give, (y + K.room - o.y) / span);
      if (o.vy < can) o.vy = Math.min(can, o.vy + K.acc * dt);
    } else if (o.status === "blocking" && o.block && o.solid.tie === null && o.y <= r.y && o.vy > 0) {
      const can = Math.max(-K.give, (y - K.room - o.y) / span);
      if (o.vy > can) o.vy = Math.max(can, o.vy - K.acc * dt);
    }
  }
}
