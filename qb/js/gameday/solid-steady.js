// Takes the edge off a sudden change of pace on snaps with solid bodies.
// Two men who collide change speed in a single step of the simulation.
// Drawn, a body sheds that speed over a few hundredths of a second, carried
// a little past where the simulation stopped him, and settles back.
// Ordinary running and cutting pass through untouched.

export const STEADY = {
  on: true,
  onset: 150, // yards a second each second beyond which a change of pace is eased
  accel: 100, // and how quickly the drawn body then changes pace
  most: 0.12, // about as far as he is carried off his spot, in yards
  gain: 14, // how quickly he settles back, per second
  back: 1.6, // yards a second back at most
  pace: true, // whether his stride takes the eased pace too
  long: 0.5, // seconds after which he is brought back harder
};

const STEP = 1 / 60;
const hyp = (x, y) => Math.sqrt(x * x + y * y);
// The pace of the spot he is drawn on, with what is left of a fight's sway.
const paceX = (it) => (it.p.vx || 0) + (it.swayV ? it.swayV[0] : 0);
const paceY = (it) => (it.p.vy || 0) + (it.swayV ? it.swayV[1] : 0);

export function createSteady() {
  const men = new Map();
  let tick = 0;

  const start = (c, it, vx, vy) => {
    c.x = it.x; c.y = it.y; c.rx = it.ox ?? it.x; c.ry = it.oy ?? it.y; c.vx = vx; c.vy = vy; c.ox = c.oy = c.wx = c.wy = c.t = 0; c.on = false;
    return c;
  };

  function step(c, it, dt, may, scale) {
    const S = STEADY, x = it.x, y = it.y, dx = x - c.x, dy = y - c.y;
    const svx = paceX(it), svy = paceY(it), rx = it.ox ?? x, ry = it.oy ?? y;
    if (hyp(dx, dy) > Math.max(0.6, 16 * dt)) { start(c, it, svx, svy); return; }
    // How the spot he is put on moves. Frames shorter than a step of the
    // simulation take its pace, and what the spot hops beyond that.
    let vx = dx / dt, vy = dy / dt, hx = 0, hy = 0;
    if (dt < STEP - 1e-6) {
      const ex = rx - c.rx, ey = ry - c.ry;
      vx = svx + (dx - ex) / dt; vy = svy + (dy - ey) / dt;
      hx = ex - svx * dt; hy = ey - svy * dt;
      const h = hyp(hx, hy);
      if (h < 0.025 || (!may && !c.on)) hx = hy = 0;
      else if (h > S.most * 2) { hx *= (S.most * 2) / h; hy *= (S.most * 2) / h; }
    }
    c.x = x; c.y = y; c.rx = rx; c.ry = ry;
    // The drawn pace carried over from the last frame.
    let ux = c.vx + c.wx, uy = c.vy + c.wy;
    c.vx = vx; c.vy = vy;
    const jolt = hyp(vx - ux, vy - uy);
    if (!c.on) {
      if (!may || (jolt <= S.onset * Math.max(dt, STEP) && !hx && !hy)) return;
      c.on = true; c.t = 0;
    }
    c.t += dt;
    c.ox -= hx; c.oy -= hy;
    const n = Math.max(1, Math.ceil(dt * 60 - 1e-6)), h = dt / n;
    const most = S.most * Math.max(1, scale);
    for (let i = 0; i < n; i++) {
      // The pace off his spot that brings him back.
      let wx = -c.ox * S.gain, wy = -c.oy * S.gain;
      const w = hyp(wx, wy), top = S.back * (may ? 1 : 2);
      if (w > top) { wx *= top / w; wy *= top / w; }
      let ax = vx + wx - ux, ay = vy + wy - uy;
      const a = hyp(ax, ay), off = hyp(c.ox, c.oy);
      // Firmer the further out he is carried, and once it has gone on long.
      const firm = 1 + 2 * Math.max(0, off / most - 0.5) + (c.t > S.long || !may ? 1 : 0);
      const lim = S.accel * firm * h;
      if (a > lim) { ax *= lim / a; ay *= lim / a; }
      ux += ax; uy += ay;
      c.ox += (ux - vx) * h; c.oy += (uy - vy) * h;
    }
    c.wx = ux - vx; c.wy = uy - vy;
    if (hyp(c.ox, c.oy) < 0.004 && hyp(c.wx, c.wy) < 0.3) { c.ox = c.oy = c.wx = c.wy = 0; c.on = false; }
  }

  return {
    // Eases the items of one frame. `may(it)`: whether a jolt of his is eased.
    update(list, scale, dt, cut, may, pace = true) {
      if (!STEADY.on) { if (men.size) men.clear(); return; }
      if (cut) men.clear();
      tick++;
      for (let i = 0; i < list.length; i++) {
        const it = list[i], id = it.p.id;
        let c = men.get(id);
        if (!c) men.set(id, (c = start({ tick }, it, paceX(it), paceY(it))));
        else if (dt > 1e-5) step(c, it, dt, may(it), scale);
        c.tick = tick;
        if (!c.on) continue;
        it.x += c.ox; it.y += c.oy;
        // The sway's pace is added to this later.
        if (pace && STEADY.pace && !it.v) {
          const v = it.joltV;
          it.joltV = [(v ? v[0] : it.p.vx || 0) + c.wx, (v ? v[1] : it.p.vy || 0) + c.wy];
        }
      }
      if (men.size > list.length) for (const [id, c] of men) if (c.tick !== tick) men.delete(id);
    },
    reset() { men.clear(); },
  };
}
