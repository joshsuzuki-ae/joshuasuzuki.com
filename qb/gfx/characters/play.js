// One scripted pass play for the demo: drop, cut, throw, catch, run, with a
// blocker and a rusher fighting in front of the pocket.
// Its paths depend only on time, so any step size lands in the same place.
export const STEP = 1 / 60;
export const X = 26.65;
export const LOS = 40;
export const LENGTH = 9.4;
const SNAP = 1;
const THROW = 3.6;
const FLIGHT = 0.75;
const UP = Math.PI / 2;

const ease = (x) => ((x = Math.min(1, Math.max(0, x))), x * x * (3 - 2 * x));
// Who gains ground in the hand fight, seconds after engaging: -1 the rusher
// walks the blocker back, +1 the blocker drives the rusher back out.
const FIGHT = [[0, 0], [0.25, -1], [1.9, -1], [2.3, 0], [2.9, 0], [3.3, 1], [4.4, 1], [4.8, 0], [5.6, 0], [6.0, -1], [7.0, -1], [7.4, 0], [99, 0]];
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Speed over time between [t, v] keys.
function profile(keys, t) {
  for (let i = 1; i < keys.length; i++) {
    const [t0, v0] = keys[i - 1];
    const [t1, v1] = keys[i];
    if (t < t1) return v0 + (v1 - v0) * ease((t - t0) / (t1 - t0));
  }
  return keys[keys.length - 1][1];
}

// Two linemen locked up about the point (x, y). `facing` points from the
// blocker to the rusher; `gain` runs from -1 (rushing in) to 1 (driving out).
export function createPair(ol, dl, clips, x, y, facing = UP) {
  const gap = clips.block.pair.gap * ol.p.scale;
  const speed = clips.block_drive.speed * ol.p.scale;
  let tilt = 0;
  const put = (a, off, f) => {
    a.x = x + Math.cos(tilt) * off;
    a.y = y + Math.sin(tilt) * off;
    a.facing = wrap(tilt + f);
  };
  tilt = facing;
  return {
    get x() { return x; },
    get y() { return y; },
    engage() {
      ol.play("block", { blend: 0.08 });
      dl.play("rush", { blend: 0.08 });
    },
    // `u` is the time since engaging.
    step(u, dt) {
      const gain = profile(FIGHT, u % 7.6);
      const v = gain * speed;
      x += Math.cos(tilt) * v * dt;
      y += Math.sin(tilt) * v * dt;
      tilt = facing + 0.16 * Math.sin(u * 1.3) * ease(u);
      const name = gain > 0.5 ? "block_drive" : gain < -0.5 ? "block_give" : "block";
      ol.follow(name);
      dl.follow(clips[name].pair.with);
      put(ol, -gap / 2, 0);
      put(dl, gap / 2, Math.PI);
    },
  };
}

export function createPlay({ qb, wr, ol, dl }, clips) {
  const release = THROW + clips.throw.release;
  const caught = release + FLIGHT;
  const route = [[SNAP, 0], [SNAP + 1.1, 7.5], [3.1, 7.5], [3.45, 6], [caught, 6], [caught + 1.2, 8], [8.0, 7.5], [9.0, 0]];
  // upfield, an in-cut slightly back toward the passer, then upfield again
  const course = [[3.0, UP], [3.55, UP + 1.95], [caught + 0.2, UP + 1.95], [caught + 1.2, UP + 0.9]];
  const drop = [[SNAP + 0.05, 0], [SNAP + 0.4, 3.8], [SNAP + 0.95, 3.6], [SNAP + 1.4, 0]];
  const slide = [[SNAP, 0], [SNAP + 0.2, 1.6], [SNAP + 0.55, 1.6], [SNAP + 0.75, 0.6]];
  const MEET = SNAP + 0.75;
  let cx = X + 12;
  let cy = LOS - 1;
  let qy = LOS - 4.5;
  for (let u = STEP; u < caught; u += STEP) {
    cx += Math.cos(profile(course, u)) * profile(route, u) * STEP;
    cy += Math.sin(profile(course, u)) * profile(route, u) * STEP;
    qy -= profile(drop, u) * STEP;
  }
  let slid = 0;
  for (let k = 1; k <= Math.round(0.75 / STEP); k++) slid += profile(slide, SNAP + k * STEP) * STEP;
  const gap = clips.block.pair.gap * ol.p.scale;
  const meet = LOS - 1 - slid;
  // the rusher closes the distance in the same time
  const rush = 1 + 0.75 / slid;
  const pair = createPair(ol, dl, clips, X - 2.2, meet + gap / 2);
  const aim = Math.atan2(cy - qy, cx - X);
  let t = 0;
  let before = 0;
  const crossed = (at) => t >= at && before < at;

  qb.place(X, LOS - 4.5, UP);
  qb.setGait("hold");
  wr.place(X + 12, LOS - 1, UP);
  wr.setGait("free");
  wr.twist = 0;
  ol.place(X - 2.2, LOS - 1, UP);
  dl.place(X - 2.2, LOS - 1 + gap + 0.75, -UP);
  for (const a of [qb, wr, ol, dl]) {
    a.action = a.layer = null;
    a.phase = a.clock = a.heading = 0;
  }
  wr.play("stance_receiver");
  ol.play("stance_lineman");
  dl.play("stance_lineman", { from: 1.3 });
  for (const a of [qb, wr, ol, dl]) a.update(STEP);

  const play = {
    pair,
    release,
    caught,
    get t() { return t; },
    step(dt = STEP) {
      before = t;
      t += dt;
      // quarterback
      if (t < THROW) qb.drive(0, -profile(drop, t), t > THROW - 0.7 ? aim : UP, dt);
      if (crossed(THROW)) {
        qb.setGait("free");
        qb.play("throw", { blend: 0.06 });
      }
      if (crossed(caught + 0.8)) qb.play("celebrate");
      // receiver
      if (crossed(SNAP)) wr.release(0.09);
      const v = profile(route, t);
      const dir = profile(course, t);
      wr.drive(Math.cos(dir) * v, Math.sin(dir) * v, dir, dt);
      const toQb = wrap(Math.atan2(qb.y - wr.y, qb.x - wr.x) - wr.facing);
      wr.twist = t > THROW - 0.4 && t < caught + 0.15 ? Math.max(-1.1, Math.min(1.1, toQb)) : 0;
      if (crossed(caught - clips.catch.catch)) wr.overlay("catch");
      if (crossed(caught + 0.45)) {
        wr.setGait("carry");
        wr.drop();
      }
      // line
      if (crossed(SNAP)) {
        for (const a of [ol, dl]) {
          a.setGait("protect");
          a.release(0.08);
        }
      }
      if (t > SNAP && t <= MEET + 1e-6) {
        ol.drive(0, -profile(slide, t), UP, dt);
        dl.drive(0, -rush * profile(slide, t), -UP, dt);
      }
      if (t > MEET + 1e-6) {
        if (!ol.action?.c.pair) pair.engage();
        pair.step(t - MEET, dt);
      }
      for (const a of [qb, wr, ol, dl]) a.update(dt);
      return play;
    },
    holder: () => (t < release ? qb : t >= caught ? wr : null),
  };
  return play;
}
