// Lays the driven pass fight on createGrapple() of
// fight/rep/pass-grapple.js.
import { BEATS } from "../fight/rep/plan.js";
import { DRIVE } from "./read.js";
import { createPassDrive } from "./pass.js";

const PAIR = ["off", "sway", "surge", "open", "stall"];
const BODY = ["pitch", "rise", "turn", "roll", "nod"];

// `make` is createGrapple. `home()`: the side the rusher shows on.
export function driveGrapple(spec, home, make, R, o) {
  const M = o.manner || {};
  const P = createPassDrive(spec, BEATS, { start: Math.min(o.start ?? 0.2, 0.24), force: o.force ?? 1, rush: o.rush, home, rock: M.rock ?? 1, heave: M.heave ?? 1 });
  if (!P) return make(R, o);
  // The scheduler's own blow at contact, without its exchanges.
  const G = make(R, { ...o, start: Infinity });
  const hitOnly = G.step;
  G.drive = P.D;
  G.step = (S, t, go, hit = 1) => {
    P.rush = G.rush;
    P.step(go);
    hitOnly(S, t, false, hit * P.D.jolt);
    S.sway *= DRIVE.straight; S.stall *= DRIVE.stall;
    if (P.began) {
      G.beat = P.move; G.t0 = t; G.len = P.len; G.g = P.k;
      if (o.onBeat) o.onBeat(P.move, G.n);
      G.n++;
    }
    const x = P.x, u = P.u;
    for (let i = 0; i < 5; i++) {
      S[PAIR[i]] = i === 4 ? Math.max(S.stall, x[4]) : S[PAIR[i]] + x[i] + u[i];
      S.a[BODY[i]] += x[5 + i] + u[5 + i];
      S.b[BODY[i]] += x[10 + i] + u[10 + i];
    }
    for (let i = 0; i < 4; i++) { G.ga[i] = x[15 + i] + u[15 + i]; G.gb[i] = x[19 + i] + u[19 + i]; }
    G.strain = P.strain;
    return S;
  };
  return G;
}
