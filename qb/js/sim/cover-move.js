// How a coverage defender's legs carry out what coverage.js asks of him, on
// the measured body (players.js). coverage.js names a spot each step. Here
// that spot's own motion is read off its last few places, so a defender runs
// with a moving spot instead of charging at it, eases into a still one, and
// opens his hips when a backpedal or a shuffle can no longer keep up.
//
// d.cover is what a picture may read:
//   tech   "press" | "off" | "catch" | "bail" | "zone"
//   openT  when he first opened his hips, or null
//   gaits  [{ t, gait }] each change of how he means to move

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { moveDir, steer, brake, speedOf } from "./players.js";

export const COVER = {
  gain: 2.2, // yd/s of closing for each yard off his spot
  ease: 0.22, // share of each step's motion of the spot taken into its estimate
  jump: 1.2, // yards in one step past which the spot is a new one
  follow: 1, // share of the spot's motion he matches
  pace: 0.8, // share of top speed he uses in coverage
  chase: 0.9, // and when he has fallen behind a moving spot
  behind: 3, // yards behind from which he chases
  drop: 0.62, // share of top speed in an unhurried drop to a still spot
  dropFar: 9, // yards from which a drop to a still spot is run harder
  open: 1.1, // asked for this many times his pedal, he opens his hips
  openFor: 0.12, // seconds of asking before he does
  shut: 0.8, // under this share of his pedal he squares up again
  hold: 0.45, // least seconds between changes of gait
  brake: 0.9,
  turn: 0.75,
  drive: 1,
  read: 0.3, // seconds before an off man gives ground
  give: 1.2, // yards behind him he aims while giving it
  flip: 4, // cushion under which he turns and runs with a vertical
  ballEnd: 3.5, // speed he comes through the catch point with
  ballPace: 0.92,
};

// Sets d.cover at the snap.
export function startCover(state, d) {
  const a = d.ai && d.ai.assign;
  if (!a || a.t === "rush") return;
  let tech = "zone";
  if (a.t === "man") tech = a.press ? "press" : d.y - state.los < 4.5 ? "catch" : "off";
  d.cover = { tech, openT: null, gaits: [] };
  d.legs = { x: d.x, y: d.y, vx: 0, vy: 0, t: -1, open: false, ask: 0, since: -1, gait: "still" };
}

function note(d, t, gait) {
  const L = d.legs;
  if (L.gait === gait || t - L.since < 0.2) return;
  L.gait = gait;
  L.since = t;
  if (d.cover.gaits.length < 40) d.cover.gaits.push({ t, gait });
}

const OPTS = { speed: 0, cruise: 0, drive: 1, brake: 1, turn: 1, free: true, planned: false };

// One step toward the spot (tx, ty). `opts` as coverage.js gives steer.
export function coverSteer(state, d, tx, ty, dt, opts) {
  if (d.down > 0) return steer(d, tx, ty, dt, opts);
  const a = d.attrs;
  const u = a.usage;
  const L = d.legs;
  const t = state.t;
  // The spot's own motion.
  const gapT = t - L.t;
  const mx = tx - L.x;
  const my = ty - L.y;
  if (gapT <= 0 || gapT > 0.1 || hypot(mx, my) > COVER.jump) {
    L.vx = 0;
    L.vy = 0;
  } else {
    L.vx += (mx / gapT - L.vx) * COVER.ease;
    L.vy += (my / gapT - L.vy) * COVER.ease;
  }
  L.x = tx;
  L.y = ty;
  L.t = t;
  const sv = hypot(L.vx, L.vy);
  const ex = tx - d.x;
  const ey = ty - d.y;
  const e = hypot(ex, ey);
  const frac = (opts && opts.speedFrac) ?? 1;
  const through = !!opts && opts.arrive === false;
  const dec = a.decel * COVER.brake;
  let top = a.speed * frac * COVER.pace;
  if (sv > 2) {
    if (e > COVER.behind) top = Math.max(top, a.speed * COVER.chase);
    top = Math.max(top, Math.min(a.speed * COVER.chase, sv + 0.8));
  } else if (!through && e < COVER.dropFar) top = Math.min(top, a.speed * COVER.drop);
  // Closing on the spot, never faster than he can stop in.
  let c = Math.min(e * COVER.gain, Math.sqrt(2 * dec * 0.8 * e));
  if (through && sv < 2) c = Math.max(c, Math.min(top, e * 4));
  if (e < 0.15 && sv < 0.5) c = 0;
  let wx = L.vx * COVER.follow + (e > 1e-6 ? (ex / e) * c : 0);
  let wy = L.vy * COVER.follow + (e > 1e-6 ? (ey / e) * c : 0);
  let w = hypot(wx, wy);
  if (w > top) {
    wx *= top / w;
    wy *= top / w;
    w = top;
  }
  if (w < 0.25) {
    if (L.open && speedOf(d) < 1.5) L.open = false;
    note(d, t, "still");
    brake(d, dt, COVER.brake);
    return;
  }
  const ux = wx / w;
  const uy = wy / w;
  // Hips: square to what he watches while his feet can keep up.
  let gait = "run";
  if (d.faceTarget) {
    const fx = d.faceTarget.x - d.x;
    const fy = d.faceTarget.y - d.y;
    const fl = hypot(fx, fy) || 1;
    const k = (fx * ux + fy * uy) / fl;
    const cap = k > 0.5 ? Infinity : a.speed * (k > -0.32 ? u.side : u.pedal);
    if (L.open) {
      if (t - L.since > COVER.hold && (cap === Infinity || w < cap * COVER.shut)) {
        L.open = false;
        L.ask = 0;
      }
    } else if (w > cap * COVER.open) {
      L.ask += dt;
      if (L.ask > COVER.openFor && t - L.since > COVER.hold * 0.5) {
        L.open = true;
        if (d.cover.openT === null) d.cover.openT = t;
      }
    } else L.ask = Math.max(0, L.ask - dt);
    if (L.open) d.faceTarget = null;
    else if (cap !== Infinity) {
      gait = k > -0.32 ? "shuffle" : "pedal";
      w = Math.min(w, cap * COVER.open);
    }
  } else if (!L.open && w > 4) {
    L.open = true;
    if (d.cover.openT === null) d.cover.openT = t;
  }
  note(d, t, gait);
  OPTS.speed = w;
  OPTS.cruise = Math.max(w, Math.min(top, a.speed * 0.9));
  OPTS.drive = COVER.drive;
  OPTS.brake = COVER.brake;
  OPTS.turn = COVER.turn;
  moveDir(d, ux, uy, 1, dt, OPTS);
}

const BALL = { speed: 0, vEnd: 0, drive: 1, brake: 1, turn: 0.8, free: true };
// Breaking on a ball in the air: he comes through the catch point.
export function ballSteer(state, d, tx, ty, dt, opts) {
  const a = d.attrs;
  const b = state.ball;
  d.legs.t = -1;
  BALL.speed = a.speed * Math.min(COVER.ballPace, (opts && opts.speedFrac) ?? 1);
  if (opts && opts.arrive === false) {
    BALL.vEnd = BALL.speed = Math.min(BALL.speed, a.speed * COVER.pace);
  } else {
    const remain = Math.max(0.05, b.T - (state.t - b.releaseT));
    const need = hypot(tx - d.x, ty - d.y) / remain;
    BALL.vEnd = clamp(need, 1.5, COVER.ballEnd);
    BALL.speed = Math.min(BALL.speed, Math.max(need * 1.3, 3));
  }
  steer(d, tx, ty, dt, BALL);
}
