// Less invented displacement where the simulation's bodies are solid:
// an engaged pair makes less way for a man running past, and blocks
// drawn for the picture alone are let go sooner.
import { DRIVE, driven, drivenSpec } from "./read.js";

const hyp = (x, y) => Math.sqrt(x * x + y * y);

// `make` is createWay() of fight/rep/way.js.
export function driveWay(spec, make, size) {
  const W = make(size);
  if (!drivenSpec(spec)) return W;
  const at = [0, 0, 0, 0], vel = [0, 0, 0, 0];
  const api = {
    at, vel, taken: W.taken, turn: 0, on: 0, calm: W.calm,
    step(...args) {
      W.step(...args);
      const most = DRIVE.wayMost;
      for (let k = 0; k < 4; k += 2) {
        const l = hyp(W.at[k], W.at[k + 1]) * DRIVE.way;
        // Eased into the limit.
        const f = l > 1e-6 ? (DRIVE.way * most * Math.tanh(l / most)) / l : DRIVE.way;
        at[k] = W.at[k] * f; at[k + 1] = W.at[k + 1] * f;
        vel[k] = W.vel[k] * f; vel[k + 1] = W.vel[k + 1] * f;
      }
      api.turn = W.turn * DRIVE.wayTurn; api.on = W.on;
      return at;
    },
    drop() { W.drop(); api.turn = 0; },
  };
  return api;
}

// `make` is createCover() of cover/hold.js. Pairs it holds on after the
// simulation has let them go part sooner.
export function driveCover(make) {
  const C = make(), seen = new WeakSet();
  return {
    ...C,
    step(s, locked, host) {
      C.step(s, locked, host);
      if (!driven(s)) return locked;
      const k = DRIVE.cover.linger, t = s.t || 0;
      for (const q of locked) {
        const m = q.cover;
        if (!m || seen.has(m)) continue;
        seen.add(m);
        m.until = t + Math.max(0, m.until - t) * k;
        if (m.stay) m.stay *= k;
      }
      return locked;
    },
  };
}
