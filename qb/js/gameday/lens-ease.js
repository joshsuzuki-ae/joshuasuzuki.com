// Eases how the eye guard (createEyeGuard in captured.js) moves a man on
// the measured bodies. The guard is handed no state; a man who took that
// body at the snap carries it on his attrs.
//
// A hand held out across the way a man is pushed can lie just clear of the
// lens on one frame and need him a third of a yard further off on the next.
// So he starts giving way a little before any part of him reaches the
// lens, by more the nearer it comes. Whatever the guard does of its own
// accord (giving that way, coming back, coming round) is also slowed while
// he is already going fast past the eye. The least that clears the lens is
// never slowed.

const SOFT = 0.1; // yards outside the guard's room at which he starts to give way
const STEPS = 4; // how finely that is graded
const STEP = 0.04; // yards between the places tried
const MOST = 0.8; // the furthest ahead of the hard limit he is looked for
const OUT = 4; // yards a second he gives that way
const CALM = 11; // yards a second from the eye up to which nothing is slowed
const MORE = 4.8; // and beyond that, over what he would have gone anyway

export const easesOff = (p) => !!p.attrs && p.attrs.body === 2 && !!p.attrs.was;

// `gap(body, ox, oy, within)`: how far the nearest part of `body`, moved
// (ox, oy), is outside the guard's room, or Infinity past `within`.
export function createLensEase(gap) {
  // Where each man's hips were from the eye on the last frame.
  const seen = new Map();
  const E = { rx: 0, ry: 0, rz: 0, hx: 0, hy: 0, allow: 0, dt: 0, frame: 0 };

  const goes = (ox, oy) => Math.hypot(E.rx + ox - E.hx, E.ry + oy - E.hy, E.rz);
  // The largest share of the way from (x0, y0) to (x1, y1) that keeps him
  // within what he may go this frame.
  function share(x0, y0, x1, y1) {
    if (goes(x1, y1) <= E.allow) return 1;
    let f = 1;
    for (let i = 0; i < 5; i++) {
      f *= 0.6;
      if (goes(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f) <= E.allow) return f;
    }
    return 0;
  }

  return {
    clear() { seen.clear(); },
    frame() { E.frame++; },
    // Starts on one man. False when there is nothing to ease from.
    begin(id, dx, dy, dz, had, dt, near) {
      const was = seen.get(id);
      if (!near) { seen.delete(id); return false; }
      if (!was || was[3] !== E.frame - 1) { seen.set(id, [dx, dy, dz, E.frame]); return false; }
      E.rx = dx - was[0]; E.ry = dy - was[1]; E.rz = dz - was[2];
      was[0] = dx; was[1] = dy; was[2] = dz; was[3] = E.frame;
      E.hx = had ? had[0] : 0; E.hy = had ? had[1] : 0;
      E.dt = dt;
      E.allow = Math.max(CALM * dt, Math.hypot(E.rx, E.ry, E.rz) + MORE * dt);
      return dt > 0;
    },
    // The way he is moved, `before` yards off, coming round from `way` by `turn`.
    turn(way, turn, before) {
      for (let i = 0, f = 1; i < 6; i++, f *= 0.6) {
        const to = way + turn * f;
        if (goes(Math.cos(to) * before, Math.sin(to) * before) <= E.allow) return to;
      }
      return way;
    },
    // How far off he is let back to, from `before` toward `s`.
    back(ax, ay, before, s) {
      return before + (s - before) * share(ax * before, ay * before, ax * s, ay * s);
    },
    // How far off he goes, at least `s`.
    out(body, ax, ay, before, s) {
      const top = before + OUT * E.dt;
      if (top <= s) return s;
      let g = gap(body, ax * s, ay * s, SOFT);
      if (g >= SOFT) return s;
      let want = 0, level = 1, d = 0;
      for (;;) {
        while (level <= STEPS && g >= (SOFT * level) / STEPS) {
          want = Math.max(want, d * (1 - (level - 1) / STEPS));
          level++;
        }
        if (level > STEPS) break;
        if (d >= MOST) { want = Math.max(want, d * (1 - (level - 1) / STEPS)); break; }
        d += STEP;
        g = gap(body, ax * (s + d), ay * (s + d), SOFT);
      }
      const to = Math.min(s + want, top);
      return s + (to - s) * share(ax * s, ay * s, ax * to, ay * to);
    },
  };
}
