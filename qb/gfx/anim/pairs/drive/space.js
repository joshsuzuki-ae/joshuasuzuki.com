// Less invented displacement where the simulation's bodies are solid:
// an engaged pair makes less way for a man running past, and fewer
// blocks are drawn for the picture alone.
import { DRIVE, driven, drivenSpec } from "./read.js";
import { drawnDx, drawnDy } from "./sway.js";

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

// Whether the simulation itself finds work for a free lineman here.
function planned(s, a) {
  if (s.run && s.phase === "yac" && s.runFit) return true;
  if (s.rpoRun && s.rpoRun.line && s.phase !== "yac") return true;
  // A screen blocker on his way to his own man.
  return !!(a.screenBlock && a.screenBlock.after);
}

function leash(o, P, most) {
  const dx = o.x - P.x, dy = o.y - P.y, l = hyp(dx, dy);
  if (l > most) { o.x = P.x + (dx * most) / l; o.y = P.y + (dy * most) / l; }
}

// `make` is createCover() of cover/hold.js.
export function driveCover(make) {
  const C = make(), seen = new WeakSet();
  let on = false;
  const drop = (m) => { m.until = -Infinity; m.stay = 0; };
  return {
    ...C,
    step(s, locked, host) {
      on = driven(s);
      if (!on) return C.step(s, locked, host);
      const T = DRIVE.cover, t = s.t || 0;
      const H = { ...host, skip: (id) => (host.skip && host.skip(id)) || (!!s.byId && !!s.byId[id] && planned(s, s.byId[id])) };
      C.step(s, locked, H);
      for (let i = locked.length - 1; i >= 0; i--) {
        const m = locked[i].cover;
        if (!m) continue;
        const g = hyp(drawnDx(s, m.a, m.b), drawnDy(s, m.a, m.b));
        let keep = g <= T.apart;
        if (!seen.has(m)) {
          seen.add(m);
          // The simulation carries its own pairs through a handoff.
          if (m.why === "carry" && s.runFit) keep = false;
          else if (m.why === "pick") keep = keep && g <= T.reach;
          else m.until = t + Math.max(0, m.until - t) * T.linger;
          if (m.stay) m.stay *= T.linger;
        }
        if (!keep) { drop(m); locked.splice(i, 1); }
      }
      return locked;
    },
    spots(m, A, B) {
      const r = C.spots(m, A, B);
      if (on) { leash(r.A, A, DRIVE.cover.leash); leash(r.B, B, DRIVE.cover.leash * 0.6); }
      return r;
    },
  };
}
