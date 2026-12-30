// What the ball controller in ../../ball.js does that the catch leans on.
// The controller with its own motion bends the end of a flight in toward
// the hands reaching for it, takes a caught ball from the end of its arc
// and runs loose balls along a path of its own. The earlier one does none
// of that, and hands meet its ball exactly on the arc.
import * as controller from "../../ball.js";
import { smooth } from "../../locomotion/math.js";

const motion = controller.createBallMotion;
export const BENDS = typeof motion === "function";

// Share of that bend a contesting defender takes, from how far he and
// the receiver will be from where the ball comes down.
export const rivalShare = (mine, his) => smooth(-0.5, 0.5, mine - his) * 0.85 * (1 - smooth(0.8, 1.4, his));

// Velocity the controller carries a player on with.
export const paceX = (it) => (it.v ? it.v[0] : it.p.vx || 0);
export const paceY = (it) => (it.v ? it.v[1] : it.p.vy || 0);

const VIEW = { at: [26, 20, 12], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: 0.5, perYard: 720, pxH: 720 };
const NONE = new Map();

const STEP = 0.1, SPAN = 16;
// Where the controller's loose ball is over its first 1.5 s, sampled
// every tenth of a second, or null when it cannot say.
export function looseOf(F) {
  if (!BENDS) return null;
  try {
    const s = F.play, tail = s.incompleteTail || null, mo = motion();
    const f = { state: s, scale: F.scale || 1, ballScale: F.ballK || 1, eyes: F.frame && F.frame.eyes };
    const ctx = { replay: false, deadFor: 0, huddle: F.ctx.huddle };
    // Stand-ins, so that nothing of the play itself is written.
    const play = Object.create(s);
    const t2 = tail ? Object.assign(Object.create(tail), { active: true, elapsed: 0 }) : null;
    if (t2) play.incompleteTail = t2;
    const d = { play, ctx, info: NONE, holder: null, lead: 0, list: [], men: [], dt: 0, cut: false, loose: true, tape: null };
    const out = new Float32Array(SPAN * 3);
    for (let i = 0; i < SPAN; i++) {
      if (t2) t2.elapsed = i * STEP; else ctx.deadFor = i * STEP;
      const o = mo.step(f, d, VIEW);
      d.dt = STEP;
      if (!o || !o.at || !Number.isFinite(o.at[0] + o.at[1] + o.at[2])) return null;
      out[i * 3] = o.at[0]; out[i * 3 + 1] = o.at[1]; out[i * 3 + 2] = o.at[2];
    }
    return out;
  } catch { return null; }
}
export function looseAt(run, since, o) {
  const x = Math.max(0, Math.min(SPAN - 1.001, since / STEP)), i = Math.floor(x), k = x - i;
  for (let c = 0; c < 3; c++) o[c] = run[i * 3 + c] + (run[i * 3 + 3 + c] - run[i * 3 + c]) * k;
  return o;
}
