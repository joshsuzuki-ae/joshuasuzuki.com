// The camera inside the quarterback's helmet. It stands where he stands and
// looks where he looks: over the line before the snap, then wherever the
// sim's eyes go through the progression, then after the ball. No DOM or
// WebGL here, so it runs under node for tests.
import { CENTER_X } from "../../js/sim/field.js";
import { angleDiff, clamp } from "./mat.js";

const DOWNFIELD = Math.PI / 2;
export const LOOK_LIMIT = 1.3; // how far he can turn his head off downfield (radians)
// Eye heights in yards: standing, crouched under center, set in the gun.
const EYE = { huddle: 1.82, center: 1.62, gun: 1.8, live: 1.84 };
const FOV = { line: 64, live: 66, air: 52, yac: 56 };

export function createView() {
  return { x: CENTER_X, y: 20, z: EYE.huddle, yaw: DOWNFIELD, pitch: -0.05, roll: 0, fov: FOV.line, mode: "helmet", bob: 0, shake: 0, yawRate: 0, snapped: true };
}

const ease = (dt, k) => 1 - Math.exp(-dt * k);

// Where the eyes should be for this moment. `ctx`:
//   qbX, qbY     where the QB is drawn (the huddle spot, or his real spot)
//   atLine       0 in the huddle, 1 once he's at the line
//   look         { yaw, pitch } offsets from the arrow keys or the mouse
//   mouseLook    the player steers the eyes after the snap too
//   ball         [x, y, z] drawn position of the ball, when it's loose
//   deadFor      seconds since the whistle
function goal(view, s, ctx, out) {
  const underCenter = s.qb.y > s.los - 2.2;
  const lineZ = underCenter ? EYE.center : EYE.gun;
  out.x = ctx.qbX;
  out.y = ctx.qbY;
  out.z = EYE.huddle + (lineZ - EYE.huddle) * ctx.atLine;
  out.yaw = DOWNFIELD + ctx.look.yaw;
  out.pitch = -0.07 + ctx.look.pitch;
  out.roll = 0;
  out.fov = FOV.line;
  out.k = ctx.mouseLook ? 28 : 10;
  if (s.phase === "presnap") return out;

  out.z = EYE.live;
  out.fov = FOV.live;
  let tx = null;
  let ty = 0;
  let tz = 1.2;
  if (s.phase === "live" && !s.qbRunner) {
    if (ctx.mouseLook) return out;
    const eyes = s.qbEyes;
    out.k = 24;
    if (eyes) {
      out.yaw = eyes.angle;
      const d = Math.hypot(eyes.x - out.x, eyes.y - out.y);
      out.pitch = clamp(Math.atan2(1.15 - out.z, Math.max(3, d)), -0.3, 0.05);
    }
    return out;
  }
  if (s.qbRunner && s.phase === "live") {
    out.yaw = s.qb.facing;
    out.pitch = -0.1;
    out.k = 6;
    return out;
  }
  if (s.phase === "air" && ctx.ball && s.ball.target) {
    // He watches it into the receiver: mostly the catch point, a little of
    // the ball, so a high throw leaves the top of his view and drops back in.
    tx = ctx.ball[0] * 0.4 + s.ball.target.x * 0.6;
    ty = ctx.ball[1] * 0.4 + s.ball.target.y * 0.6;
    tz = Math.min(ctx.ball[2], 2.4) * 0.4 + 0.75;
    out.fov = FOV.air;
    out.k = 12;
  } else if (s.carrier && s.byId[s.carrier]) {
    const c = s.byId[s.carrier];
    tx = c.x;
    ty = c.y;
    out.fov = FOV.yac;
    out.k = 7;
  } else if (s.ball && s.ball.target) {
    tx = s.ball.target.x;
    ty = s.ball.target.y;
    out.fov = FOV.yac;
    out.k = 5;
  }
  if (tx !== null) {
    const d = Math.hypot(tx - out.x, ty - out.y);
    if (d > 0.8) {
      out.yaw = Math.atan2(ty - out.y, tx - out.x);
      out.pitch = clamp(Math.atan2(tz - out.z, d), -0.5, 0.6);
    } else {
      out.yaw = view.yaw;
      out.pitch = view.pitch;
    }
  } else {
    out.yaw = view.yaw;
    out.pitch = view.pitch;
  }
  // A sack puts him on his back, looking at the sky.
  if (s.phase === "dead" && s.result && s.result.kind === "sack") {
    const k = clamp(ctx.deadFor * 3, 0, 1);
    out.z = EYE.live - 1.3 * k;
    out.pitch = 0.5 * k;
    out.roll = 0.35 * k;
    out.yaw = view.yaw;
    out.k = 8;
  }
  return out;
}

// The film angle: high behind the offense, for looking at the play after it.
function skyGoal(s, out) {
  out.x = CENTER_X + (s.ballX - CENTER_X) * 0.3;
  out.y = s.los - 24;
  out.z = 15;
  out.yaw = DOWNFIELD;
  out.pitch = -0.36;
  out.roll = 0;
  out.fov = 50;
  out.k = 4;
  return out;
}

const G = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 0, k: 0 };

export function updateView(view, s, ctx, dt) {
  const g = view.mode === "sky" ? skyGoal(s, G) : goal(view, s, ctx, G);
  const cut = view.snapped || dt <= 0;
  const kp = cut ? 1 : ease(dt, view.mode === "sky" ? 4 : 30);
  const px = view.x;
  const py = view.y;
  view.x += (g.x - view.x) * kp;
  view.y += (g.y - view.y) * kp;
  view.z += (g.z - view.z) * (cut ? 1 : ease(dt, 6));
  const ka = cut ? 1 : ease(dt, g.k);
  const turn = angleDiff(view.yaw, g.yaw) * ka;
  view.yaw += turn;
  view.yawRate = dt > 0 ? turn / dt : 0;
  view.pitch += (g.pitch - view.pitch) * ka;
  view.roll += (g.roll - view.roll) * (cut ? 1 : ease(dt, 8));
  view.fov += (g.fov - view.fov) * (cut ? 1 : ease(dt, 4));
  // A little head bob with his footwork, by distance covered.
  const moved = cut ? 0 : Math.hypot(view.x - px, view.y - py);
  view.bob += moved * 4.2;
  view.stride = ctx.calm || view.mode === "sky" ? 0 : clamp(moved / Math.max(dt, 1e-3) / 6, 0, 1);
  view.shake = view.shake < 0.01 ? 0 : view.shake * Math.exp(-dt * 6);
  view.snapped = false;
  return view;
}

// The eye point and head angles to render with: the eased view plus bob and
// shake.
export function eyeOf(view, time, out) {
  const b = view.stride || 0;
  const sh = view.shake;
  out.x = view.x;
  out.y = view.y;
  out.z = view.z + Math.sin(view.bob) * 0.028 * b + Math.sin(time * 61) * 0.03 * sh;
  out.yaw = view.yaw + Math.sin(time * 47) * 0.012 * sh;
  out.pitch = view.pitch + Math.sin(time * 53) * 0.01 * sh;
  out.roll = view.roll + Math.sin(view.bob * 0.5) * 0.006 * b;
  return out;
}

// Mouse look: the eligible receiver closest to where he's looking, within
// `tol` radians, or null.
export function aimedReceiver(s, yaw, x, y, tol = 0.16) {
  let best = null;
  let bd = tol;
  for (const p of s.offense) {
    if (!eligible(s, p)) continue;
    const d = Math.abs(angleDiff(yaw, Math.atan2(p.y - y, p.x - x)));
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

export function checkdownBack(s) {
  return s.offense.find((p) => (p.pos === "RB" || p.pos === "FB") && p.route && !p.route.block && p.status !== "blocking") || null;
}

// Who he can throw to: the numbered reads and the checkdown.
export function eligible(s, p) {
  return p.side === "O" && p.pos !== "QB" && p.pos !== "OL" && p.routeKey !== "block" && p.status !== "blocking" && (!!p.readNum || p === checkdownBack(s));
}

// The huddle before the call is done: the QB a few yards behind the ball,
// facing the defense, and his teammates in two rows facing him.
export function huddleCenter(s) {
  return { x: s.ballX, y: s.los - 8 };
}

export function huddleSpot(s, p) {
  const c = huddleCenter(s);
  if (p.pos === "QB") return { x: c.x, y: c.y - 3.6, facing: DOWNFIELD };
  const line = p.pos === "OL";
  const row = s.offense.filter((q) => (q.pos === "OL") === line && q.pos !== "QB");
  const x = (row.indexOf(p) - (row.length - 1) / 2) * (line ? 1.25 : 1.1);
  const y = line ? c.y + 0.5 - Math.abs(x) * 0.22 : c.y + 1.7 - Math.abs(x) * 0.2;
  return { x: c.x + x, y, facing: -DOWNFIELD };
}
