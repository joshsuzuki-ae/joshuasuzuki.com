// The camera inside the quarterback's helmet. It sits at his eyes (the 3D
// world says where they are) and looks where he looks: over the line before
// the snap, then wherever the engine's eyes go through the progression, then
// after the ball. No DOM or WebGL here, so it runs under node for tests.
import { CENTER_X, FIELD_WIDTH } from "../../js/sim/field.js";
import { FORMATIONS } from "../../js/sim/offense.js";

const DOWNFIELD = Math.PI / 2;
export const LOOK_LIMIT = 1.3; // how far he can turn his head off downfield (radians)
const STANDING = 1.85; // eye height in yards before the world has drawn him
const FOV = { line: 64, underCenter: 78, live: 66, air: 52, yac: 56 };
const UC_BACK = 1.85; // yards behind LOS for under-center pre-snap framing (ahead of motion/shift lanes at -2.15..-2.20)
const UC_PITCH = -0.15;
const UC_FOV_BLEND = 0.5;
export const UC_FRAMING = Object.freeze({ back: UC_BACK, fov: FOV.underCenter, pitch: UC_PITCH, fovBlend: UC_FOV_BLEND });
export const SNAP_TIME = { gun: 0.3, pistol: 0.25, center: 0.14 };

export function snapDuration(s) {
  const qb = s && s.formation && FORMATIONS[s.formation] ? FORMATIONS[s.formation].qb : null;
  if (qb && SNAP_TIME[qb]) return SNAP_TIME[qb];
  const under = s && s.qb && Number.isFinite(s.los) && s.qb.y > s.los - 2.2;
  return under ? SNAP_TIME.center : SNAP_TIME.gun;
}

export function watchingSnap(s) {
  return !!s && s.phase === "live" && !s.qbRunner && !!s.ball && s.ball.state === "held" && !s.carrier && s.t < snapDuration(s);
}

// Seeing the catch over the line. After a deeper throw the linemen and the
// rush turn and jog after the ball, upright, between him and the catch. So
// while that ball is in the air his view rises: `height` yards for a throw of
// `full` yards or longer, nothing for one shorter than `from` (a slant, a
// screen). It goes up in `up` seconds from the release, holds through the
// catch and the result, and comes back down `hold` seconds after the whistle.
// Set `on` false for the strict view from his own eye height.
export const RISE = { on: true, height: 0.7, from: 18, full: 26, up: 0.3, hold: 2.5, down: 0.7 };

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (k) => {
  const c = clamp(k, 0, 1);
  return c * c * (3 - 2 * c);
};

// How far the view is lifted right now (yards). `deadFor` is the time since
// the whistle. Only a thrown ball lifts it: never the pocket, a scramble, a
// handoff or a throwaway.
export function deepBallRise(s, deadFor = 0) {
  const ti = s.throwInfo;
  if (!RISE.on || !ti || ti.throwaway || !ti.aim || !ti.qb || s.phase === "presnap" || s.phase === "live") return 0;
  const far = Math.hypot(ti.aim.x - ti.qb.x, ti.aim.y - ti.qb.y);
  const amount = smooth((far - RISE.from) / (RISE.full - RISE.from));
  if (!amount) return 0;
  return RISE.height * amount * smooth((s.t - ti.t) / RISE.up) * (1 - smooth((deadFor - RISE.hold) / RISE.down));
}

// Seeing his receivers over his own line. His eyes are level with his
// linemen's helmets, so a lineman four yards off covers a man twelve yards
// downfield: with his eyes on the man the play is meant to go to, at the
// moment to throw, that man is hidden or mostly hidden behind the two lines
// on about a quarter of Daily snaps. With `on`, the view sits `height` yards
// over his eyes while he holds the ball in the pocket (0.2 takes a quarter
// to a sixth, and a half to a quarter on the middle of the field from under
// center). He already stands straight, so this is the camera above his head
// and not a taller man: it is off unless the page is asked for it
// (?eyes=tall).
//
// It comes up with his drop: nothing at the snap, all of it at the top of
// the drop (never in less than `least` seconds), and on a run-pass option
// from the mesh. It comes back to his own eyes as a defender closes on him,
// from `near` yards to `hit`, so a man about to hit him is in his face and
// not under his chin; when he leaves the pocket; and at the whistle. It
// holds through his throw, and is never added to the deep ball's rise: the
// view takes the larger of the two.
//
// He ducks once. Coming down is eased like a head (`down` a second), and
// once he has started down he goes no higher until nobody has been inside
// `near` yards for `clear` seconds of the play: a rusher shed for a moment,
// or held on a block a yard or two off, does not ride the view up and down.
// Then he stands back up, slower (`up` a second). That hold begins at the
// top of his drop: on the way up the nearest man is the line he is backing
// away from, or the one he is faking a handoff beside.
export const TALL = { on: false, height: 0.2, near: 2.4, hit: 1.3, least: 0.4, down: 20, up: 5, clear: 0.5 };

// Play-action fake head turn. By default his eyes stay downfield through the
// fake so he reads the linebacker bite and safety rotation; with `on`
// (?fake=turn), the helmet turns back to the back up to the mesh and swings
// back downfield on the boot or drop.
export const FAKE_TURN = { on: false };

// Holding the ball in the pocket to throw it: not a called run or an option,
// not a bootleg (he leaves the pocket by design), not running, escaping to
// a side or out past his tackles.
export function inThePocket(s) {
  return s.phase === "live" && !!s.ball && s.ball.state === "held" && !s.noPass && !s.qbRunner && !s.escapeDir && !s.outsidePocket && !!s.drop && !s.drop.boot;
}

// How far up his drop has brought him, 0 to 1; nothing out of the pocket.
export function standingTall(s) {
  if (!inThePocket(s)) return 0;
  const from = s.drop.rpo ? s.drop.mesh || 0 : 0;
  return smooth((s.t - from) / Math.max(TALL.least, s.drop.setTime - from));
}

// How much of it the nearest defender would leave him where he stands now:
// all of it with nobody inside `near` yards, none with a man inside `hit`.
export function roomToStand(s) {
  let nearest = Infinity;
  for (const d of s.defense) nearest = Math.min(nearest, Math.hypot(d.x - s.qb.x, d.y - s.qb.y));
  return smooth((nearest - TALL.hit) / (TALL.near - TALL.hit));
}

// Down after the whistle. The world says how his head is turned each frame;
// once his eyes are near the ground the view tips and turns with his head, so
// a sack, a tackle and a slide each tip it the way he actually falls. A
// thrower's follow-through and a man bent at the waist stay above `from`.
//
// The view tips no further than `most` either way. Flat on his back his head
// faces straight up or past it, and on his front straight into the turf: the
// whole time the result is showing that is a picture of sky or of grass.
// Held at `most` he sees the men standing over him, which is what a man who
// has been put down looks at. `lean` rolls the picture as it tips back, so
// the ground is plainly under his shoulder. Set `most` to Math.PI for the
// head's own angle.
export const DOWN = { from: 1.35, to: 0.9, most: 0.5, lean: 0.35 };
export const SACK = { most: 0.14, lean: 0.2, minPitch: -0.52, maxPitch: 0.24, turfMinPitch: -0.02, front: 1.85, maxYaw: 0.72, yawSpeed: 4.7 };

export function isSack(s) {
  return !!s && s.phase === "dead" && !!s.result && s.result.kind === "sack";
}

// Live first-person follow-through after the simulation marks a play dead
// (seconds): `whistle` fires once the ending action lands (tackle hits the
// turf, carrier crosses the sideline paint, scorer enters the end zone, or
// an incompletion hits the grass), and `replay` hands off to All-22 replay.
// Sacks and delays cut straight to All-22 with zero turf-staring lock.
export const POST_PLAY_TIMING = Object.freeze({
  instant: Object.freeze({ whistle: 0, replay: 0 }),
  completeTackle: Object.freeze({ whistle: 0.75, replay: 1.15 }),
  completeOob: Object.freeze({ whistle: 0.65, replay: 1.15 }),
  completeTd: Object.freeze({ whistle: 0.35, replay: 1.35 }),
  intTackle: Object.freeze({ whistle: 0.75, replay: 1.1 }),
  intOob: Object.freeze({ whistle: 0.65, replay: 1.1 }),
  intTd: Object.freeze({ whistle: 0.35, replay: 1.25 }),
  runTackle: Object.freeze({ whistle: 0.75, replay: 1.1 }),
  runOob: Object.freeze({ whistle: 0.65, replay: 1.1 }),
  runTd: Object.freeze({ whistle: 0.35, replay: 1.25 }),
  scrambleTackle: Object.freeze({ whistle: 0.3, replay: 0.45 }),
  scrambleSlide: Object.freeze({ whistle: 0.55, replay: 0.9 }),
  scrambleOob: Object.freeze({ whistle: 0.6, replay: 0.95 }),
  scrambleTd: Object.freeze({ whistle: 0.35, replay: 1.1 }),
  incomplete: Object.freeze({ whistle: 0.55, replay: 0.85 }),
  throwaway: Object.freeze({ whistle: 0.35, replay: 0.65 }),
});

export function postPlayTiming(s) {
  const r = s && s.result;
  if (!r || r.kind === "sack" || r.kind === "delay") return POST_PLAY_TIMING.instant;
  if (r.kind === "complete") {
    if (r.td) return POST_PLAY_TIMING.completeTd;
    if (r.oob) return POST_PLAY_TIMING.completeOob;
    return POST_PLAY_TIMING.completeTackle;
  }
  if (r.kind === "int") {
    if (r.pick6 || r.td) return POST_PLAY_TIMING.intTd;
    if (r.oob) return POST_PLAY_TIMING.intOob;
    return POST_PLAY_TIMING.intTackle;
  }
  if (r.kind === "run") {
    if (r.td) return POST_PLAY_TIMING.runTd;
    if (r.oob) return POST_PLAY_TIMING.runOob;
    return POST_PLAY_TIMING.runTackle;
  }
  if (r.kind === "scramble") {
    if (r.td) return POST_PLAY_TIMING.scrambleTd;
    if (r.oob) return POST_PLAY_TIMING.scrambleOob;
    if (!r.by) return POST_PLAY_TIMING.scrambleSlide;
    return POST_PLAY_TIMING.scrambleTackle;
  }
  if (r.kind === "incomplete") {
    if (r.why === "thrown away" || (s.throwInfo && s.throwInfo.throwaway)) return POST_PLAY_TIMING.throwaway;
    return POST_PLAY_TIMING.incomplete;
  }
  return POST_PLAY_TIMING.instant;
}

export function downAmount(eyeZ) {
  return smooth((DOWN.from - eyeZ) / (DOWN.from - DOWN.to));
}

// The yaw and pitch that look along `head` ([x, y, z], any length). There are
// two: on his back his head goes past straight up, and a view that had to stay
// under 90 degrees would spin half a turn there. The one whose yaw is nearer
// `yaw` is the one he got to by tipping back, so pitch may pass a quarter turn.
// Close to straight up or down the yaw is whatever it was.
export function headAim(head, yaw, out = {}) {
  const flat = Math.hypot(head[0], head[1]);
  const len = Math.hypot(flat, head[2]) || 1;
  const up = Math.atan2(head[2], flat);
  if (flat / len < 0.1) {
    out.yaw = yaw;
    out.pitch = up;
    return out;
  }
  const at = Math.atan2(head[1], head[0]);
  const off = angleDiff(yaw, at);
  const over = Math.abs(off) > Math.PI / 2;
  out.yaw = yaw + (over ? angleDiff(yaw, at + Math.PI) : off);
  out.pitch = over ? Math.sign(up || 1) * Math.PI - up : up;
  return out;
}

export function angleDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function createView() {
  return { x: CENTER_X, y: 20, z: STANDING, yaw: DOWNFIELD, pitch: -0.05, roll: 0, fov: FOV.line, mode: "helmet", bob: 0, stride: 0, shake: 0, sacked: false, sackYaw: null, sackTracked: false, yawRate: 0, snapped: true, tall: 0, room: 1, duck: 1, clear: null, at: 0, lift: 0, over: 0 };
}

const ease = (dt, k) => 1 - Math.exp(-dt * k);

// Where the under-center camera is along his drop when he is at `y`. It sets
// off at `UC_PACE` of his pace and gathers speed until it is at his eyes and
// moving as he does, so the setback is given back without a stall or a jolt.
const UC_PACE = 0.4;
const UC_BLEND = (2 * (UC_BACK - 0.9)) / (1 - UC_PACE);
export function underCenterDrop(s, y) {
  const d = Math.max(0, s.los - 0.9 - y);
  if (d >= UC_BLEND) return y;
  return s.los - UC_BACK - d * (UC_PACE + ((1 - UC_PACE) * d) / (2 * UC_BLEND));
}

// What the camera remembers of one snap, shared by the snap and the overlays
// the tape is shown through (they share its byId).
const MEMS = new WeakMap();
function memo(s, make = true) {
  const key = s && s.byId && typeof s.byId === "object" ? s.byId : null;
  if (!key) return null;
  let m = MEMS.get(key);
  if (!m && make) {
    m = { setAt: null, looks: [], frames: null, sides: null, sidesFor: null, spread: null, spreadN: 0, spreadOf: null };
    MEMS.set(key, m);
  }
  return m;
}

// After the release his follow-through bends him forward and his eyes sink
// about a quarter of a yard. The view keeps the height it had at the release
// until the result has been seen, unless he is going to the ground.
function steadyEyes(view, s, z, deadFor = 0, seen = true) {
  const ti = s.throwInfo;
  if (s.phase === "live") {
    if (seen || view.eyesOf !== s.byId) {
      view.eyes = z;
      view.eyesOf = s.byId;
    }
    return z;
  }
  if (!ti || s.qbRunner || isSack(s)) return z;
  if (view.eyesOf !== s.byId || !Number.isFinite(view.eyes)) {
    view.eyes = z;
    view.eyesOf = s.byId;
  }
  const keep = (1 - downAmount(z)) * (1 - smooth(((deadFor || 0) - RISE.hold) / RISE.down));
  return z + Math.max(0, view.eyes - z) * keep;
}

// How high to look while the ball is in the air: no higher than it takes to
// keep the ball `AIR.room` of the way up the picture, and never so high that
// the catch point drops out of the bottom.
export const AIR = Object.freeze({ room: 0.62, floor: 0.7, near: 1.5, far: 4, yawSpeed: 3.6 });
function ballInView(out, ctx, target) {
  const b = ctx.ball;
  const d = Math.hypot(b[0] - out.x, b[1] - out.y);
  const w = smooth((d - AIR.near) / (AIR.far - AIR.near));
  if (!w) return out.pitch;
  const half = (lensFor(out.fov, ctx.aspect) * Math.PI) / 360;
  const up = Math.atan2(b[2] - out.z, d);
  const down = Math.atan2(1.2 - out.z, Math.max(1, Math.hypot(target.x - out.x, target.y - out.y)));
  const need = Math.min(up - Math.atan(Math.tan(half) * AIR.room), down + Math.atan(Math.tan(half) * AIR.floor));
  if (need <= out.pitch) return out.pitch;
  return clamp(out.pitch + (need - out.pitch) * w, -0.5, 0.6);
}

// Where he should be looking for this moment. `ctx`:
//   eye          [x, y, z] of the QB's eyes from the world's last frame, or
//                null before it has drawn him
//   qbX, qbY     where the QB is drawn, for when there is no eye point yet
//   look         { yaw, pitch } offsets from the arrow keys or the mouse
//   mouseLook    the player steers the eyes after the snap too
//   ball         [x, y, z] drawn position of the ball, when it's loose
//   head         [x, y, z] the way his head faces, from the world's last
//                frame, or null
//   sacker       { head, chest } of the tackler on a sack, from the world's
//                last frame, or null
//   deadFor      seconds since the whistle
//   calm         no head bob or shake (reduced motion)
//   aspect       the picture's width over its height, for the film camera
function goal(view, s, ctx, out) {
  const eye = ctx.eye;
  out.x = eye ? eye[0] : ctx.qbX;
  out.y = eye ? eye[1] : ctx.qbY;
  out.z = eye ? eye[2] : STANDING;
  out.yaw = DOWNFIELD + ctx.look.yaw;
  out.pitch = -0.07 + ctx.look.pitch;
  out.roll = 0;
  out.fov = FOV.line;
  out.k = ctx.mouseLook ? 28 : 10;
  const under = snapDuration(s) <= SNAP_TIME.center;
  if (s.phase === "presnap") {
    if (under && Number.isFinite(s.los)) {
      const approach = smooth((out.y - (s.los - 6)) / (6 - UC_BACK));
      if (approach > 0) {
        out.pitch = -0.07 + (UC_PITCH + 0.07) * approach + ctx.look.pitch;
        out.fov = FOV.line + (FOV.underCenter - FOV.line) * approach;
      }
      if (out.y > s.los - UC_BACK) out.y = s.los - UC_BACK;
    }
    return out;
  }

  out.fov = FOV.live;
  // Under center the camera starts behind him and gives that setback back
  // gradually over his drop, so it moves with him from the snap.
  if (under && s.phase === "live" && !s.qbRunner && !s.scramble && !s.qbSet && Number.isFinite(s.los)) {
    const floorY = underCenterDrop(s, Math.min(out.y, s.qb.y));
    if (out.y > floorY) out.y = floorY;
    if (!view.snapped && !(s.moveInput && s.moveInput.y > 0) && out.y > view.y) out.y = view.y;
  }
  const ucKeep = under && s.phase === "live" && !s.qbRunner && s.t < UC_FOV_BLEND ? 1 - smooth(s.t / UC_FOV_BLEND) : 0;
  if (ucKeep > 0) {
    out.fov = FOV.live + (FOV.underCenter - FOV.live) * ucKeep;
    if (!view.snapped && view.fov > FOV.live) out.fov = Math.min(view.fov, out.fov);
  }
  out.z = steadyEyes(view, s, out.z, ctx.deadFor, !!eye) + deepBallRise(s, ctx.deadFor);
  let tx = null;
  let ty = 0;
  let tz = 1.2;
  if (s.phase === "live" && !s.qbRunner) {
    if (ctx.mouseLook) {
      if (ucKeep > 0) out.pitch += (UC_PITCH + ctx.look.pitch - out.pitch) * ucKeep;
      return out;
    }
    if (watchingSnap(s)) {
      const dx = s.ballX - out.x;
      const dy = s.los - out.y;
      out.yaw = Math.hypot(dx, dy) > 0.4 ? Math.atan2(dy, dx) : DOWNFIELD;
      out.pitch = under ? -0.04 : -0.11;
      if (ucKeep > 0) out.pitch += (UC_PITCH - out.pitch) * ucKeep;
      out.k = 24;
      return out;
    }
    const eyes = s.qbEyes;
    out.k = 24;
    const rb = s.byRole && s.byRole.rb;
    const fakeEnd = s.drop && s.drop.fake ? Math.min(Math.max(0.45, (s.drop.setTime || 1.5) - 0.35), Math.max(s.drop.fake + 0.12, 0.96)) : 0;
    const fakeSide = s.bootSide ? -s.bootSide : s.dir || 1;
    if (FAKE_TURN.on && under && s.drop && s.drop.fake > 0 && rb && !s.throwQueue && s.ball && s.ball.state === "held" && !s.qbSet && rb.y < out.y - 0.85 && s.t < fakeEnd) {
      const rbAng = Math.atan2(rb.y - out.y, rb.x - out.x);
      out.yaw = Math.abs(angleDiff(view.yaw, rbAng)) > 2.2 ? (fakeSide > 0 ? -0.35 : -Math.PI + 0.35) : rbAng;
      const rd = Math.hypot(rb.x - out.x, rb.y - out.y);
      out.pitch = clamp(Math.atan2(1.38 - out.z, Math.max(1.5, rd)), -0.18, 0.04);
      out.k = 10;
      if (ucKeep > 0) out.pitch += (UC_PITCH - out.pitch) * ucKeep;
      return out;
    }
    if (eyes) {
      let targetYaw = eyes.angle;
      if (s.drop && s.drop.fake && eyes.y < out.y + 1.8) {
        const ahead = smooth((eyes.y - out.y - 0.3) / 1.5);
        const yawFwd = Math.atan2(Math.max(3, eyes.y - out.y), eyes.x - out.x);
        targetYaw = yawFwd + angleDiff(yawFwd, eyes.angle) * ahead;
      }
      if (FAKE_TURN.on && under && s.drop && s.drop.fake > 0 && Math.abs(angleDiff(view.yaw, targetYaw)) > 2.4) {
        const retSide = s.bootSide || fakeSide;
        out.yaw = retSide > 0 ? 0.35 : Math.PI - 0.35;
        out.k = 12;
      } else {
        out.yaw = targetYaw;
        if (FAKE_TURN.on && under && s.drop && s.drop.fake > 0 && Math.abs(angleDiff(view.yaw, targetYaw)) > 0.3) out.k = 12;
      }
      const d = Math.hypot(eyes.x - out.x, eyes.y - out.y);
      out.pitch = clamp(Math.atan2(1.55 - out.z, Math.max(3, d)), -0.12, 0.05);
    }
    if (ucKeep > 0) out.pitch += (UC_PITCH - out.pitch) * ucKeep;
    return out;
  }
  if (s.qbRunner && s.phase === "live") {
    // Running: he looks where he's going.
    out.yaw = Math.hypot(s.qb.vx, s.qb.vy) > 1 ? Math.atan2(s.qb.vy, s.qb.vx) : s.qb.facing;
    out.pitch = -0.08;
    out.k = 6;
    return out;
  }
  if (s.phase === "air" && ctx.ball && s.ball.target) {
    // He watches it into the receiver: mostly the catch point, a little of
    // the ball. How high he looks follows the ball only as far as it takes
    // to keep it in the picture (below).
    tx = ctx.ball[0] * 0.4 + s.ball.target.x * 0.6;
    ty = ctx.ball[1] * 0.4 + s.ball.target.y * 0.6;
    tz = Math.min(ctx.ball[2], 2.4) * 0.4 + 0.75;
    out.fov = FOV.air;
    out.k = 12;
  } else if (s.incompleteTail && (s.incompleteTail.active || s.phase === "dead") && ctx.ball) {
    // Follow the incomplete pass down to the turf as it lands and bounces.
    const bx = ctx.ball[0];
    const by = ctx.ball[1];
    const bz = ctx.ball[2];
    const hasTgt = !!(s.ball && s.ball.target);
    tx = hasTgt ? bx * 0.75 + s.ball.target.x * 0.25 : bx;
    ty = hasTgt ? by * 0.75 + s.ball.target.y * 0.25 : by;
    tz = Math.max(0.25, Math.min(bz, 2.4)) * 0.65 + 0.45;
    out.fov = FOV.air;
    out.k = 6;
  } else if (s.carrier && s.byId[s.carrier] && s.carrier !== s.qb.id) {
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
  if (tx !== null && Math.hypot(tx - out.x, ty - out.y) > 0.8) {
    out.yaw = Math.atan2(ty - out.y, tx - out.x);
    out.pitch = clamp(Math.atan2(tz - out.z, Math.hypot(tx - out.x, ty - out.y)), -0.5, 0.6);
    if (s.phase === "air" && ctx.ball && s.ball.target) out.pitch = ballInView(out, ctx, s.ball.target);
  } else {
    out.yaw = view.yaw;
    out.pitch = view.pitch;
  }
  // Down after the whistle, however he got there: on a sack, follow the
  // tackler through the fall and settle low and near level on the turf; on
  // other dead balls, tip and turn with his head up to `DOWN.most`.
  if (isSack(s) && eye) {
    const k = downAmount(eye[2]);
    const turf = smooth((0.62 - eye[2]) / 0.2);
    const anchor = view.sackYaw !== null ? view.sackYaw : out.yaw;
    let restPitch = out.pitch;
    let restYaw = out.yaw;
    if (ctx.head) {
      headAim(ctx.head, anchor, H);
      const turn = 1 - smooth((Math.abs(H.pitch) - DOWN.most) / 0.3);
      const tip = clamp(H.pitch, -SACK.most, SACK.most);
      const rawYaw = out.yaw + angleDiff(out.yaw, H.yaw) * k * turn;
      restYaw = view.sackTracked ? rawYaw : anchor + clamp(angleDiff(anchor, rawYaw), -SACK.maxYaw, SACK.maxYaw);
      restPitch = out.pitch + (tip - out.pitch) * k;
      out.roll = SACK.lean * k * clamp(H.pitch / DOWN.most, 0, 1);
    }
    let front = 0;
    if (ctx.sacker && ctx.sacker.head) {
      const sh = ctx.sacker.head;
      const sc = ctx.sacker.chest || sh;
      const tx = sh[0] * 0.65 + sc[0] * 0.35;
      const ty = sh[1] * 0.65 + sc[1] * 0.35;
      const headZ = sh[2] - 0.18;
      const tz = ctx.sacker.chest ? headZ * 0.7 + sc[2] * 0.3 : headZ;
      const dx = tx - out.x;
      const dy = ty - out.y;
      const dist = Math.hypot(dx, dy);
      const bear = dist > 0.15 ? Math.atan2(dy, dx) : out.yaw;
      const yawOff = angleDiff(out.yaw, bear);
      const near = (1 - smooth((dist - 1.4) / 0.7)) * (1 - smooth(((ctx.deadFor || 0) - 1.8) / 0.7));
      front = near * (1 - smooth((Math.abs(yawOff) - 1.05) / (SACK.front - 1.05)));
      if (front > 0) {
        if (front > 0.35) view.sackTracked = true;
        const el = Math.atan2(tz - Math.max(out.z, view.z), Math.max(0.25, dist));
        const lo = SACK.minPitch + (SACK.turfMinPitch - SACK.minPitch) * turf;
        const hi = SACK.maxPitch + (SACK.most - SACK.maxPitch) * turf;
        const trackPitch = clamp(el, lo, hi);
        out.pitch = restPitch + (trackPitch - restPitch) * front;
        const yawPull = front * smooth((dist - 0.25) / 0.35);
        out.yaw = restYaw + (out.yaw + clamp(yawOff, -0.65, 0.65) * 0.55 * yawPull - restYaw) * front;
        out.k = 24 - 14 * turf;
      }
    }
    if (front <= 0) {
      out.yaw = restYaw;
      out.pitch = restPitch;
      if (k > 0) out.k = 8;
    }
  } else if (s.phase === "dead" && eye && ctx.head) {
    const k = downAmount(eye[2]);
    if (k > 0) {
      headAim(ctx.head, out.yaw, H);
      const turn = 1 - smooth((Math.abs(H.pitch) - DOWN.most) / 0.3);
      const tip = clamp(H.pitch, -DOWN.most, DOWN.most);
      out.yaw += (H.yaw - out.yaw) * k * turn;
      out.pitch += (tip - out.pitch) * k;
      out.roll = DOWN.lean * k * clamp(tip / DOWN.most, 0, 1);
      out.k = 8;
    }
  }
  return out;
}
const H = { yaw: 0, pitch: 0 };

// High All-22 film camera: elevated behind the offense so all 22 players,
// backfield, routes, and coverage shells stay cleanly above the bottom replay bar.
//
// `half` is what has to fit either side of the ball at the line: both
// sidelines and a step past them. A wide window has that from the camera's
// own place. A narrower one (a tablet, a phone held upright) gets it from a
// wider lens first, up to `lens` times, and then from further back and
// higher, so the men on the outside and the yard numbers are never cut off.
export const SKY = Object.freeze({ back: 27, height: 21, ahead: 35, fov: 50, half: FIELD_WIDTH / 2 + 1, lens: 1.6, climb: 0.16, steepest: 1.05 });

const DEG = Math.PI / 180;
const SKY_LENS = Math.tan((SKY.fov * DEG) / 2);
const SKY_REACH = Math.hypot(SKY.back, SKY.height);
const SKY_RISE = Math.atan2(SKY.height, SKY.back); // the camera's angle over the line, from the line
const SKY_DROP = SKY_RISE - Math.atan2(SKY.height, SKY.ahead); // how far under the middle of the picture the line sits

// Where the film camera stands for a picture `aspect` (width over height)
// wide: yards behind the line, its height, how far ahead of itself it looks,
// its lens, and how many times wider that is than the wide window's.
export function skyFrame(aspect) {
  const seen = SKY_REACH * Math.cos(SKY_DROP) * SKY_LENS * (aspect > 0 ? aspect : 16 / 9);
  const wider = Math.max(1, SKY.half / seen);
  if (wider === 1) return { back: SKY.back, height: SKY.height, ahead: SKY.ahead, fov: SKY.fov, wider };
  const lens = Math.min(SKY.lens, Math.sqrt(wider));
  const drop = Math.atan(Math.tan(SKY_DROP) * lens);
  const reach = (SKY_REACH * Math.cos(SKY_DROP) * wider) / lens / Math.cos(drop);
  const rise = Math.min(SKY.steepest, SKY_RISE + SKY.climb * (wider - 1));
  const height = reach * Math.sin(rise);
  return { back: reach * Math.cos(rise), height, ahead: height / Math.tan(rise - drop), fov: (2 * Math.atan(SKY_LENS * lens)) / DEG, wider };
}

// The film camera on a picture taller than it is wide: it frames the men on
// the field instead of both sidelines, from a steeper angle, and draws them
// larger (`scale`), as QB1's broadcast does.
export const SKY_UPRIGHT = Object.freeze({ fov: 46, elev: 0.85, least: 12, pad: 1.2, scale: 1.6, near: 26 });
// Teach tape push-in: how much of the field around a beat's men it keeps.
export const SKY_BEAT = Object.freeze({ pad: 7, least: 9, most: 0.62, k: 3 });

// How much larger than life the film camera draws the players.
export function skyScale(aspect) {
  if (!(aspect > 0) || aspect >= 1.2) return 1;
  return 1 + (SKY_UPRIGHT.scale - 1) * smooth((1.2 - aspect) / 0.45);
}

// A point's place in the film camera's picture, -1 to 1 each way (up is +y).
export function skyPlace(cam, aspect, x, y, z, out = {}) {
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const dy = y - cam.y;
  const dz = z - cam.z;
  const depth = dy * cp + dz * sp;
  const t = Math.tan((cam.fov * DEG) / 2);
  out.x = (x - cam.x) / (depth * t * aspect);
  out.y = (-dy * sp + dz * cp) / (depth * t);
  out.depth = depth;
  return out;
}

const SP = { x: 0, y: 0, depth: 0 };

// The players' spread across the field over the whole tape, so the upright
// film camera holds one width through a loop instead of breathing with them.
function tapeSpread(s) {
  const m = memo(s, false);
  const frames = m && m.frames;
  if (!frames || !frames.length || !s.offense || !s.defense) return null;
  if (m.spread && m.spreadN === frames.length && m.spreadOf === frames) return m.spread;
  const n = s.offense.length + s.defense.length;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < frames.length; i += 3) {
    const f = frames[i];
    if (f.length < n * 7) return null;
    for (let k = 0; k < n; k++) {
      const x = f[k * 7];
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
  }
  m.spread = [lo, hi];
  m.spreadN = frames.length;
  m.spreadOf = frames;
  return m.spread;
}

function skyPoints(s, ctx, pts) {
  pts.length = 0;
  if (s.offense) for (const p of s.offense) pts.push(p.x, p.y);
  if (s.defense) for (const p of s.defense) pts.push(p.x, p.y);
  const b = s.ball;
  if (b && b.target && s.throwInfo && (s.phase === "air" || s.phase === "dead") && Number.isFinite(b.target.x)) pts.push(b.target.x, b.target.y);
  // (While he holds it the ball has no place of its own.)
  if (b && s.throwInfo && (s.phase === "air" || s.phase === "dead") && Number.isFinite(b.x) && Number.isFinite(b.y) && (b.x || b.y) && b.x > -20 && b.x < FIELD_WIDTH + 20) pts.push(b.x, b.y);
  return pts;
}
const PTS = [];

// Places a camera looking downfield at `elev` so every point in `pts`
// ([x, y, ...]) fits inside the safe part of the picture. `safe` is in -1..1.
function fitSky(pts, aspect, fov, elev, safe, headZ, least, out) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]);
    x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]);
    y1 = Math.max(y1, pts[i + 1]);
  }
  const t = Math.tan((fov * DEG) / 2);
  let cx = (x0 + x1) / 2;
  let cy = (y0 + y1) / 2;
  let d = Math.max(least, ((x1 - x0) / 2) / (t * aspect), ((y1 - y0) / 2) / t);
  const place = () => {
    out.x = cx;
    out.y = cy - d * Math.cos(elev);
    out.z = d * Math.sin(elev);
    out.pitch = -elev;
    out.fov = fov;
  };
  for (let it = 0; it < 8; it++) {
    place();
    let l = Infinity, r = -Infinity, b = Infinity, u = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      skyPlace(out, aspect, pts[i], pts[i + 1], 0, SP);
      if (SP.depth <= 1) { d *= 1.5; l = NaN; break; }
      l = Math.min(l, SP.x); r = Math.max(r, SP.x); b = Math.min(b, SP.y); u = Math.max(u, SP.y);
      skyPlace(out, aspect, pts[i], pts[i + 1], headZ, SP);
      l = Math.min(l, SP.x); r = Math.max(r, SP.x); u = Math.max(u, SP.y);
    }
    if (Number.isNaN(l)) continue;
    const k = Math.max((r - l) / (safe.r - safe.l), (u - b) / (safe.t - safe.b));
    cx += (((l + r) - (safe.l + safe.r)) / 2) * d * t * aspect;
    cy += ((((b + u) - (safe.b + safe.t)) / 2) * d * t) / Math.sin(elev);
    d = Math.max(least, d * k);
  }
  place();
  return out;
}

const SAFE = { l: -0.94, r: 0.94, b: -0.9, t: 0.86 };
function skySafe(ctx, out = SAFE) {
  const inset = ctx.inset;
  out.l = -0.94;
  out.r = 0.94;
  out.t = inset ? 1 - 2 * clamp(inset.top + 0.02, 0.04, 0.3) : 0.86;
  out.b = inset ? -1 + 2 * clamp(inset.bottom + 0.03, 0.04, 0.5) : -0.9;
  return out;
}

function skyGoal(s, ctx, out) {
  const f = skyFrame(ctx.aspect);
  const carrier = s.carrier && s.byId && s.byId[s.carrier];
  const ballY =
    s.phase === "presnap"
      ? s.los + 10
      : carrier && Number.isFinite(carrier.y)
        ? carrier.y
        : (s.qbRunner || s.scramble) && s.qb && Number.isFinite(s.qb.y)
          ? s.qb.y
          : s.phase === "dead" && s.result && s.result.kind !== "incomplete" && Number.isFinite(s.result.yards)
            ? s.los + s.result.yards
            : s.ball && Number.isFinite(s.ball.y)
              ? s.ball.y
              : s.los + 10;
  const focusY = clamp(ballY, s.los - 8, Math.min(100, Math.max(s.los + 30, ballY)));
  const follow = Math.max(0, focusY - (s.los + 14));
  // Behind his own end zone it can stand further back the higher it is, over the seats.
  const camY = Math.max(-34 - (f.height - SKY.height) * 0.5, s.los - f.back + follow * 0.45);
  const targetY = clamp(camY + f.ahead + follow * 0.1, camY + 14, 112);
  out.x = CENTER_X + ((s.ballX - CENTER_X) * 0.25) / f.wider;
  out.y = camY;
  out.z = f.height;
  out.yaw = DOWNFIELD;
  out.pitch = clamp(Math.atan2(-out.z, Math.max(14, targetY - camY)), f.wider > 1 ? -1.1 : -0.78, -0.44);
  out.roll = 0;
  out.fov = f.fov;
  out.k = 6;
  const aspect = ctx.aspect > 0 ? ctx.aspect : 16 / 9;
  if (!s.offense || !s.defense || !s.offense.length) return out;
  const pts = skyPoints(s, ctx, PTS);
  const headZ = 2.1 * skyScale(aspect);
  const safe = skySafe(ctx);
  if (aspect < 1) {
    safe.l = -0.96;
    safe.r = 0.96;
    const spread = ctx.tape ? tapeSpread(s) : null;
    let x0 = Infinity, x1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      x0 = Math.min(x0, pts[i]);
      x1 = Math.max(x1, pts[i]);
    }
    if (spread) {
      x0 = Math.min(x0, spread[0]);
      x1 = Math.max(x1, spread[1]);
    }
    // A throwaway's landing spot is kept in from the start of the tape.
    const tg = ctx.tape && s.throwInfo && s.throwInfo.throwaway && s.ball && s.ball.target;
    if (tg && Number.isFinite(tg.x)) {
      x0 = Math.min(x0, tg.x);
      x1 = Math.max(x1, tg.x);
    }
    const mid = (x0 + x1) / 2;
    const half = Math.max(SKY_UPRIGHT.least, (x1 - x0) / 2 + SKY_UPRIGHT.pad * skyScale(aspect));
    const at = Math.max(s.los, focusY - 6);
    pts.push(mid - half, at, mid + half, at);
    // Keep the line and some field downfield of it while the play is young.
    if (follow < 10) pts.push(mid, s.los - 7, mid, s.los + 18);
    fitSky(pts, aspect, SKY_UPRIGHT.fov, SKY_UPRIGHT.elev, safe, headZ, SKY_UPRIGHT.near, out);
  } else {
    keepInSky(pts, aspect, safe, ctx.inset, headZ, out);
  }
  if (ctx.tele && ctx.tele.length) beatSky(s, ctx, aspect, safe, headZ, out);
  return out;
}

// On a wide picture the film camera keeps its own place unless something it
// should show is off the side or under the bar: then it slides across, tips
// down or backs off just enough.
function keepInSky(pts, aspect, safe, inset, headZ, out) {
  for (let it = 0; it < 4; it++) {
    const t = Math.tan((out.fov * DEG) / 2);
    let l = Infinity, r = -Infinity, b = Infinity, u = -Infinity, low = 0;
    for (let i = 0; i < pts.length; i += 2) {
      skyPlace(out, aspect, pts[i], pts[i + 1], 0, SP);
      if (SP.depth <= 1) continue;
      l = Math.min(l, SP.x);
      r = Math.max(r, SP.x);
      const over = !inset || inset.l === undefined || (SP.x > inset.l - 0.05 && SP.x < inset.r + 0.05);
      if (over && SP.y < b) {
        b = SP.y;
        low = SP.depth;
      }
      skyPlace(out, aspect, pts[i], pts[i + 1], headZ, SP);
      u = Math.max(u, SP.y);
    }
    if (l === Infinity) return;
    let moved = false;
    if (l < safe.l || r > safe.r) {
      const reach = Math.hypot(out.z, SKY.back);
      if (r - l > safe.r - safe.l) {
        out.x += (((l + r) - (safe.l + safe.r)) / 2) * reach * t * aspect;
        out.fov *= 1 + Math.min(0.3, (r - l) / (safe.r - safe.l) - 1);
      } else out.x += (l < safe.l ? l - safe.l : r - safe.r) * reach * t * aspect;
      moved = true;
    }
    if (inset && low && b < safe.b) {
      const tip = Math.atan(safe.b * t) - Math.atan(b * t);
      const room = Math.atan(safe.t * t) - Math.atan(u * t);
      if (tip > room) {
        // Tip as far as the top allows and open the lens for the rest.
        const span = Math.atan(u * t) - Math.atan(b * t);
        const mid = (Math.atan(u * t) + Math.atan(b * t)) / 2;
        const nt = Math.max(t, Math.tan(span / 2) / ((safe.t - safe.b) / 2));
        const want = Math.atan(((safe.t + safe.b) / 2) * nt);
        out.pitch += mid - want;
        out.fov = (2 * Math.atan(nt)) / DEG;
      } else out.pitch -= tip;
      moved = true;
    }
    if (!moved) return;
  }
}

const BEAT = [];
const BEATCAM = { x: 0, y: 0, z: 0, pitch: 0, fov: 0 };
// Teach tape: on a held beat the film camera moves in on the men it marks.
function beatSky(s, ctx, aspect, safe, headZ, out) {
  BEAT.length = 0;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const m of ctx.tele) {
    if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) continue;
    x0 = Math.min(x0, m.x); x1 = Math.max(x1, m.x);
    y0 = Math.min(y0, m.y); y1 = Math.max(y1, m.y);
  }
  if (x0 === Infinity) return;
  // At the release the quarterback is part of what the beat is about.
  if (s.throwInfo && Math.abs(s.t - s.throwInfo.t) < 0.15 && s.qb) {
    x0 = Math.min(x0, s.qb.x); x1 = Math.max(x1, s.qb.x);
    y0 = Math.min(y0, s.qb.y); y1 = Math.max(y1, s.qb.y);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const hx = Math.max(SKY_BEAT.least, (x1 - x0) / 2 + SKY_BEAT.pad);
  const hy = Math.max(SKY_BEAT.least, (y1 - y0) / 2 + SKY_BEAT.pad);
  BEAT.push(cx - hx, cy - hy, cx + hx, cy - hy, cx - hx, cy + hy, cx + hx, cy + hy);
  const elev = -out.pitch;
  const was = out.z / Math.sin(elev);
  fitSky(BEAT, aspect, out.fov, elev, safe, headZ, was * SKY_BEAT.most, BEATCAM);
  if (BEATCAM.z >= out.z) return;
  out.x = BEATCAM.x;
  out.y = BEATCAM.y;
  out.z = BEATCAM.z;
  out.k = SKY_BEAT.k;
}

// Clear vision cone half-angle (radians, ~64 deg matching full helmet visor
// horizontal FOV across 16:9, 21:9 ultrawide, and under-center 78 deg FOV)
// for floating live receiver throw chips.
export const VISION_CONE_HALF = 1.12;
export function inVisionCone(viewYaw, qbX, qbY, px, py, pt, width, height) {
  if (!pt || !(width > 0) || !(height > 0)) return false;
  const edgeX = Math.min(18, width * 0.06);
  if (pt.x < edgeX || pt.x > width - edgeX) return false;
  if (pt.y < 16 || pt.y > height - 16) return false;
  const bearing = Math.atan2(py - qbY, px - qbX);
  return Math.abs(angleDiff(viewYaw, bearing)) <= VISION_CONE_HALF;
}

// The film camera sees the whole field, so every receiver in front of it can
// be thrown to: his chip sits over his head, held inside the picture when he
// is at its edge. `pt` is his head on the screen, or null behind the camera.
export const SKY_EDGE = Object.freeze({ x: 20, top: 62, bottom: 76 });
export function skyMark(pt, width, height) {
  if (!pt || !(width > 0) || !(height > 0)) return null;
  return { x: clamp(pt.x, SKY_EDGE.x, Math.max(SKY_EDGE.x, width - SKY_EDGE.x)), y: clamp(pt.y, SKY_EDGE.top, Math.max(SKY_EDGE.top, height - SKY_EDGE.bottom)) };
}

// The mark nearest a point of the screen, within `reach` pixels, or null.
export function nearestMark(marks, x, y, reach) {
  let best = null;
  let bd = reach;
  for (const m of marks) {
    const d = Math.hypot(m.x - x, m.y - y);
    if (!(d < bd)) continue;
    bd = d;
    best = m;
  }
  return best;
}

// Pick the clicked receiver from visible targets: prefer the nearest floating
// chip within `reach`, and otherwise fall back to a click landing directly on a
// visible receiver's projected 3D body box (important for close outside
// receivers on tall/high-res monitors where the jersey sits below chip reach).
export function pickVisibleTarget(marks, x, y, reach) {
  const chip = nearestMark(marks, x, y, reach);
  if (chip) return chip;
  let best = null;
  let bestScore = Infinity;
  for (const m of marks) {
    const b = m.body;
    if (!b) continue;
    if (y < b.top || y > b.bottom) continue;
    const dx = Math.abs(x - b.x);
    if (dx > b.halfW) continue;
    const cy = (b.top + b.bottom) * 0.5;
    const score = dx + Math.abs(y - cy) * 0.25;
    if (score < bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

// Drag-off cancellation for floating receiver throw chips: keep a stationary
// hold safe while a fast receiver sprints across the screen, and cancel once
// the pointer itself drags meaningfully away from its press point and outside
// the chip's padded bounds.
export const HOLD_DRAG_PX = 18;
export const HOLD_CHIP_PAD = 24;
export function shouldCancelHoldThrow({ downX, downY, x, y, rect = null, moveThreshold = HOLD_DRAG_PX, pad = HOLD_CHIP_PAD } = {}) {
  if (!Number.isFinite(downX) || !Number.isFinite(downY) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (Math.hypot(x - downX, y - downY) <= moveThreshold) return false;
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return true;
  return x < rect.left - pad || x > rect.right + pad || y < rect.top - pad || y > rect.bottom + pad;
}

// Playing with thumbs. A press that lifts within `tap` ms without wandering
// `slop` pixels is a tap; past that it is turning his head and is never
// anything else. `sweep` is the drag that takes his head from downfield to as
// far as it turns, `tilt` the one from level to as far as it nods, and
// `reach` how far from a receiver's chip a tap still means that man.
export const THUMB = Object.freeze({ slop: 12, tap: 450, sweep: 180, tilt: 150, nod: 0.28, reach: 42 });

export const thumbDown = (x, y, at = 0) => ({ x0: x, y0: y, x, y, at, turning: false });

// How far the thumb has turned his head since its last move, or null while it
// is still a press. The slop is taken off the first move, so the view starts
// from rest and a quick flick isn't lost.
export function thumbMove(t, x, y) {
  let dx = x - t.x;
  let dy = y - t.y;
  if (!t.turning) {
    const far = Math.hypot(x - t.x0, y - t.y0);
    if (!(far > THUMB.slop)) return null;
    t.turning = true;
    const past = 1 - THUMB.slop / far;
    dx = (x - t.x0) * past;
    dy = (y - t.y0) * past;
  }
  t.x = x;
  t.y = y;
  return { dx, dy };
}

export const isTap = (t, at = 0) => !t.turning && at - t.at <= THUMB.tap;

// The button a finger came down on, as it lifts, wherever that button is by
// then: the first touch on a laptop brings in the thumb layout, which moves
// them, and a change of play draws them again, under the same names. Null if
// it is gone, or something is over it. `at` is the button showing at a point.
export function pressedButton(t, at, buttons) {
  const was = t.button;
  const same = (b) => b === was || (!was.isConnected && b.textContent === was.textContent);
  const here = at(t.x0, t.y0);
  if (here && same(here)) return here;
  const showing = (b) => {
    const r = b.getBoundingClientRect();
    return at(r.left + r.width / 2, r.top + r.height / 2) === b;
  };
  return buttons.find((b) => same(b) && showing(b)) || null;
}

// His head goes the way the thumb does: right to look right, up to look up.
export function turnHead(look, dx, dy) {
  look.yaw = clamp(look.yaw - (dx / THUMB.sweep) * LOOK_LIMIT, -LOOK_LIMIT, LOOK_LIMIT);
  look.pitch = clamp(look.pitch - (dy / THUMB.tilt) * THUMB.nod, -THUMB.nod, THUMB.nod);
  return look;
}

// Which edge of the picture a man is past: -1 left, 1 right, 0 when he is in
// it. `pt` is his head on the screen (null behind him), `off` how far round
// from the middle of the view he is, and `box` the part of the picture the
// notch, the score and the buttons leave free.
export function edgeSide(pt, off, box) {
  if (pt && Math.abs(off) < Math.PI / 2 && pt.x >= box.left && pt.x <= box.right) return 0;
  return off > 0 ? -1 : 1;
}

// The same, from the edge he was last at. He is back in the picture only once
// he is well inside it, and right behind him a man doesn't change sides: a man
// running along an edge would have his chip hop back and forth.
const WELL_INSIDE = 24;
const BEHIND = 2.2;
export function sideOfEdge(prev, pt, off, box) {
  const side = edgeSide(pt, off, box);
  if (!prev || side === prev) return side;
  if (!side) return (prev < 0 ? pt.x < box.left + WELL_INSIDE : pt.x > box.right - WELL_INSIDE) ? prev : 0;
  return Math.abs(off) > BEHIND ? prev : side;
}

// The men past one edge, a column down it in the order given, starting level
// with the men in view and held inside the box.
export function edgeColumn(marks, side, box, level, gap) {
  const x = side < 0 ? box.left : box.right;
  const step = marks.length > 1 ? Math.min(gap, (box.bottom - box.top) / (marks.length - 1)) : gap;
  const top = Math.max(box.top, Math.min(level, box.bottom - (marks.length - 1) * step));
  marks.forEach((m, i) => {
    m.x = x;
    m.y = top + i * step;
  });
  return marks;
}

// Where the throw chips go on a phone. `marks` are the men in read order, each
// with the `side` he is past (0 for in the picture) and his own spot, `rx` and
// `ry`; `places` remembers where each man's chip is from one frame to the next.
// - A chip at an edge stays put for as long as he is past it. The men who are
//   there first are a column down it, and a man who joins them stays as near
//   as he can to where he left the picture.
// - A chip in the picture is on its man, or as little above or below him as
//   keeps it off the others.
// - When a chip has to go somewhere else it slides there, `CHIP_SLIDE` seconds
//   for two thirds of the way, so it can be followed.
const CHIP_SLIDE = 0.07;
const CHIP_JUMP = 8; // pixels in a frame, over and above its man's own
const CHIP_FLIP = 16; // how much nearer the other side of a man has to be before a chip changes to it
export function placeChips(places, marks, box, gap, level, dt) {
  const set = [];
  const free = (x, want, was = 0) => {
    const spots = [want];
    for (const o of set) {
      const dx = Math.abs(o.x - x);
      if (dx < gap) spots.push(o.y - gap, o.y + gap);
    }
    let best = null;
    let bc = Infinity;
    for (const y of spots) {
      if (y < box.top || y > box.bottom || set.some((o) => Math.abs(o.x - x) < gap - 0.5 && Math.abs(o.y - y) < gap - 0.5)) continue;
      const cost = Math.abs(y - want) + ((y - want) * was < 0 ? CHIP_FLIP : 0);
      if (cost < bc) {
        bc = cost;
        best = y;
      }
    }
    return best;
  };
  for (const side of [-1, 1]) {
    const x = side < 0 ? box.left : box.right;
    const men = marks.filter((m) => m.side === side);
    const there = men.filter((m) => {
      const p = places.get(m.id);
      return p && p.side === side && p.by >= box.top && p.by <= box.bottom;
    });
    for (const m of there) {
      m.x = x;
      m.y = places.get(m.id).by;
      set.push(m);
    }
    const others = men.filter((m) => !there.includes(m));
    if (!there.length && others.every((m) => !places.has(m.id))) {
      set.push(...edgeColumn(others, side, box, level, gap));
      continue;
    }
    for (const m of others) {
      const p = places.get(m.id);
      const y = free(x, clamp(p ? p.y : level, box.top, box.bottom));
      if (y === null) {
        for (const o of men) if (set.includes(o)) set.splice(set.indexOf(o), 1);
        set.push(...edgeColumn(men, side, box, level, gap));
        break;
      }
      m.x = x;
      m.y = y;
      set.push(m);
    }
  }
  for (const m of marks) {
    if (m.side) continue;
    const p = places.get(m.id);
    const y = free(m.rx, m.ry, p && !p.side ? p.off : 0);
    m.x = m.rx;
    m.y = y === null ? m.ry : y;
    set.push(m);
  }
  const keep = Math.exp(-dt / CHIP_SLIDE);
  for (const m of marks) {
    const off = m.side ? m.y : m.y - m.ry;
    let p = places.get(m.id);
    if (!p) places.set(m.id, (p = { side: m.side, off, bx: m.x, by: m.y, sx: 0, sy: 0, x: m.x, y: m.y }));
    else if (p.side !== m.side || Math.abs(off - p.off) > CHIP_JUMP) {
      p.sx += p.bx - m.x;
      p.sy += p.by - m.y;
    }
    p.sx *= keep;
    p.sy *= keep;
    p.side = m.side;
    p.off = off;
    p.bx = m.x;
    p.by = m.y;
    p.x = m.x += p.sx;
    p.y = m.y += p.sy;
  }
  // A chip sliding past another, or one with no free spot, is still drawn clear of the rest.
  const drawn = [];
  for (const m of marks) {
    const hit = (y) => drawn.some((o) => Math.abs(o.x - m.x) < gap - 0.5 && Math.abs(o.y - y) < gap - 0.5);
    if (hit(m.y)) {
      let best = null;
      for (const o of drawn) {
        for (const y of [o.y - gap, o.y + gap]) {
          if (y < box.top || y > box.bottom || hit(y)) continue;
          if (best === null || Math.abs(y - m.y) < Math.abs(best - m.y)) best = y;
        }
      }
      if (best !== null) places.get(m.id).y = m.y = best;
    }
    drawn.push(m);
  }
  return marks;
}

// Who a tap is for, or null. A thumb takes a fifth of a second or more from
// setting off to landing, and a chip can move in that time. So it's for the
// man whose chip comes nearest the tap, where it is now or where it was as the
// thumb set off. `trail` is where the chips have been, a frame at a time,
// oldest first, and `at` when the thumb landed.
const TAP_AIM = Object.freeze({ from: 350, to: 130 });
export function tappedMan(trail, at, x, y, reach = THUMB.reach) {
  let who = null;
  let best = reach;
  const near = (f) => {
    for (const m of f.marks) {
      const d = Math.hypot(m.x - x, m.y - y);
      if (d < best) {
        best = d;
        who = m.id;
      }
    }
  };
  let last = null;
  for (let i = 0; i < trail.length; i++) {
    const f = trail[i];
    if (f.at > at && last) break;
    last = f;
    // (Each frame is on the screen until the next one.)
    const gone = trail[i + 1] ? at - trail[i + 1].at : 0;
    if (at - f.at >= TAP_AIM.to && gone <= TAP_AIM.from) near(f);
  }
  if (last) near(last);
  return who;
}

const G = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 0, k: 0 };
const STRIDE_EASE = 7;

// Whether the tape jumped since the last frame: back to its start, or
// anywhere a scrub put it.
export function tapeSeeked(was, tape, dt, speed = 1) {
  const d = tape.t - was;
  if (d < -1e-6) return true;
  if (tape.paused) return d > 1e-6;
  return d > Math.max(0, dt) * Math.max(1, speed) + 0.1;
}

function recordLook(m, t, look) {
  const L = m.looks;
  const n = L.length;
  if (n && t < L[n - 3]) L.length = 0;
  else if (n && t === L[n - 3]) {
    L[n - 2] = look.yaw;
    L[n - 1] = look.pitch;
    return;
  }
  L.push(t, look.yaw, look.pitch);
}

// Where he was looking at `t` of the snap, or null if it was never seen.
export function recordedLook(s, t, out = {}) {
  const m = memo(s, false);
  const L = m && m.looks;
  if (!L || !L.length) return null;
  const n = L.length / 3;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (L[mid * 3] <= t) lo = mid;
    else hi = mid - 1;
  }
  const i = lo * 3;
  if (lo === n - 1 || t <= L[i]) {
    out.yaw = L[i + 1];
    out.pitch = L[i + 2];
    return out;
  }
  const k = (t - L[i]) / (L[i + 3] - L[i]);
  out.yaw = L[i + 1] + (L[i + 4] - L[i + 1]) * k;
  out.pitch = L[i + 2] + (L[i + 5] - L[i + 2]) * k;
  return out;
}

// Whether he had reached the top of his drop at `t` of the snap.
export function qbSetAt(s, t) {
  if (!s.qbSet) return false;
  const m = memo(s, false);
  if (m && m.setAt !== null) return t >= m.setAt - 1e-6;
  return s.drop && Number.isFinite(s.drop.setTime) ? t >= s.drop.setTime : true;
}

// The page's camera feed, once a frame before updateView: what the camera
// needs to know of the tape, the look and the bars over the picture.
//   app    the page's { state, look, mouse, held, lookSource, frames, replay, loopReplay }
//   ds     the state being shown (the tape's overlay while replaying)
//   tape   the tape's moment, or null in play
//   inset  { top, bottom, l, r } the bars take, as shares of the picture
export function feedView(view, app, ds, ctx, tape, inset, dt) {
  const s = app.state;
  const m = memo(s);
  if (m) m.frames = app.frames || null;
  ctx.fed = s;
  ctx.tape = tape || null;
  view.cut = false;
  if (tape) {
    const speed = (app.loopReplay && app.loopReplay.speed) || 1;
    // The frame after a cut in the helmet is the first with his eyes where
    // the cut put him, so it cuts to them as well.
    if (view.settle && view.mode === "helmet" && ctx.eye) view.snapped = true;
    if (ctx.eye || view.mode !== "helmet") view.settle = false;
    if (view.tapeOf === s.byId && tapeSeeked(view.tapeT, tape, dt, speed)) {
      view.settle = view.mode === "helmet";
      view.cut = view.snapped = true;
      app.cut = true;
      app.eye = app.head = app.sacker = app.eyeOff = null;
      app.qbHidden = false;
      ctx.eye = ctx.head = ctx.sacker = null;
      // Until the world says where his eyes are, they are guessed from how
      // far off his spot they last were.
      if (view.mode === "helmet" && view.eyeOff) {
        CUT_EYE[0] = ds.qb.x + view.eyeOff[0];
        CUT_EYE[1] = ds.qb.y + view.eyeOff[1];
        CUT_EYE[2] = view.eyeOff[2];
        ctx.eye = CUT_EYE;
      }
    } else if (view.mode === "helmet" && ctx.eye && ds.qb && Math.hypot(ctx.eye[0] - ds.qb.x, ctx.eye[1] - ds.qb.y) < 0.8) {
      const o = view.eyeOff || (view.eyeOff = [0, 0, 0]);
      o[0] = ctx.eye[0] - ds.qb.x;
      o[1] = ctx.eye[1] - ds.qb.y;
      o[2] = ctx.eye[2];
    }
    view.tapeOf = s.byId;
    view.tapeT = tape.t;
  } else {
    view.tapeOf = null;
    view.settle = false;
    view.eyeOff = null;
  }
  ctx.inset = inset || null;
  ctx.tele = tape && app.replay && app.replay.tele && app.replay.tele.length ? app.replay.tele : null;
  ctx.look = ctx.ownLook = app.look;
  if (tape && ds !== s) {
    ds.qbSet = qbSetAt(s, tape.t);
    if (!ds.qbSet) ds.moveInput = null;
  }
  const helmetTape = !!tape && view.mode === "helmet";
  if (!helmetTape) {
    view.free = null;
    return ctx;
  }
  let f = view.free;
  if (!f || f.of !== s.byId) {
    f = view.free = { of: s.byId, on: false, look: { yaw: 0, pitch: 0 }, nx: app.mouse.nx, ny: app.mouse.ny, ty: app.look.yaw, tp: app.look.pitch, oy: 0, op: 0 };
  }
  const rec = recordedLook(s, tape.t, REC);
  const mouse = app.lookSource === "mouse";
  const hd = app.held || {};
  const keys = !!(hd.left || hd.right || hd.up || hd.down);
  const touchY = app.look.yaw - f.ty;
  const touchP = app.look.pitch - f.tp;
  f.ty = app.look.yaw;
  f.tp = app.look.pitch;
  if (!f.on) {
    if (rec) {
      f.look.yaw = rec.yaw;
      f.look.pitch = rec.pitch;
    } else {
      f.look.yaw = app.look.yaw - touchY;
      f.look.pitch = app.look.pitch - touchP;
    }
    const moved = mouse && Math.hypot(app.mouse.nx - f.nx, app.mouse.ny - f.ny) > 0.03;
    // The pointer may come onto the field far from where it was left: a
    // long first step turns him no further than a short one.
    if (moved) {
      f.nx = clamp(f.nx, app.mouse.nx - 0.1, app.mouse.nx + 0.1);
      f.ny = clamp(f.ny, app.mouse.ny - 0.1, app.mouse.ny + 0.1);
    }
    if (moved || keys || touchY || touchP) {
      f.on = true;
      f.oy = f.look.yaw + f.nx * LOOK_LIMIT;
      f.op = f.look.pitch + f.ny * 0.28;
      f.mouse = moved;
    }
  }
  if (f.on) {
    if (mouse) {
      if (!f.mouse) {
        f.mouse = true;
        f.oy = f.look.yaw + app.mouse.nx * LOOK_LIMIT;
        f.op = f.look.pitch + app.mouse.ny * 0.28;
      }
      f.look.yaw = clamp(f.oy - app.mouse.nx * LOOK_LIMIT, -LOOK_LIMIT, LOOK_LIMIT);
      f.look.pitch = clamp(f.op - app.mouse.ny * 0.28, -0.28, 0.28);
    } else {
      f.mouse = false;
      f.look.yaw = clamp(f.look.yaw + touchY + ((hd.left ? 1 : 0) - (hd.right ? 1 : 0)) * 1.9 * dt, -LOOK_LIMIT, LOOK_LIMIT);
      f.look.pitch = clamp(f.look.pitch + touchP + ((hd.up ? 1 : 0) - (hd.down ? 1 : 0)) * 0.9 * dt, -0.28, 0.28);
    }
  }
  ctx.look = f.look;
  return ctx;
}
const REC = { yaw: 0, pitch: 0 };
const CUT_EYE = [0, 0, 0];

export function updateView(view, s, ctx, dt) {
  const sky = view.mode === "sky";
  const sack = isSack(s);
  const m = memo(s);
  if (m && ctx.fed === s && !ctx.tape && s.phase === "live") {
    if (s.qbSet && m.setAt === null) m.setAt = s.t;
    if (ctx.look) recordLook(m, s.t, ctx.look);
  }
  if (ctx.fed && ctx.fed.byId !== s.byId) {
    ctx.fed = ctx.tape = ctx.inset = ctx.tele = null;
    if (ctx.ownLook) ctx.look = ctx.ownLook;
  }
  const cut = view.snapped || dt <= 0;
  if (sky || !sack || cut) {
    view.sackYaw = null;
    view.sackTracked = false;
  } else if (view.sackYaw === null) {
    view.sackYaw = view.yaw;
  }
  const g = sky ? skyGoal(s, ctx, G) : goal(view, s, ctx, G);
  const px = view.x;
  const py = view.y;
  // In the helmet the camera is his eyes, wherever the world put them; only
  // the height is eased, so a change of stance isn't a jolt, except rising
  // out of his stance on the snap or sitting on the world's guarded eye on a sack.
  const ks = sky && ctx.tele ? SKY_BEAT.k : 4;
  const kp = cut || !sky ? 1 : ease(dt, ks);
  view.x += (g.x - view.x) * kp;
  view.y += (g.y - view.y) * kp;
  const moved = cut ? 0 : Math.hypot(view.x - px, view.y - py);
  const rising = !sky && watchingSnap(s) && g.z > view.z;
  if (cut || rising || (!sky && sack)) {
    view.z = g.z;
  } else {
    view.z += (g.z - view.z) * ease(dt, sky ? ks : 14);
  }
  standTall(view, s, ctx, sky, cut, dt);
  const ka = cut ? 1 : ease(dt, g.k);
  let turn = angleDiff(view.yaw, g.yaw) * ka;
  if (!cut && !sky && sack) {
    const maxTurn = SACK.yawSpeed * dt;
    turn = clamp(turn, -maxTurn, maxTurn);
  } else if (!cut && !sky && (s.phase === "air" || s.phase === "yac" || (s.phase === "dead" && s.throwInfo))) {
    const maxTurn = AIR.yawSpeed * dt;
    turn = clamp(turn, -maxTurn, maxTurn);
  }
  view.yaw += turn;
  view.yawRate = dt > 0 ? turn / dt : 0;
  view.pitch += (g.pitch - view.pitch) * ka;
  view.roll += (g.roll - view.roll) * (cut ? 1 : ease(dt, 8));
  view.fov += (g.fov - view.fov) * (cut ? 1 : ease(dt, 4));
  // A little head bob with his footwork, by distance covered; never while
  // driven back and falling on a sack.
  if (!sack) view.bob += moved * 4.2;
  const stride = ctx.calm || sky || sack || cut || (ctx.tape && ctx.tape.holding) ? 0 : clamp(moved / Math.max(dt, 1e-3) / 6, 0, 1);
  view.stride = ctx.calm || sky || sack || cut ? 0 : view.stride + (stride - view.stride) * ease(dt, STRIDE_EASE);
  view.sacked = !sky && sack;
  view.shake = sky || view.shake < 0.01 ? 0 : view.shake * Math.exp(-dt * 6);
  view.snapped = false;
  return view;
}

// The pocket's height (TALL), kept beside the view's own. `tall` is how far
// up his drop has brought him, eased as a change of stance is where it
// steps (out of the pocket, the whistle). `duck` is how much of it the rush
// leaves him: the least the nearest defender has left him since he started
// down, until the rush has been clear (since `clear`, in the play's time)
// long enough; `room` is that, eased like a head. `lift` is the part of the
// view's own height that is the deep ball's rise (eased as the view's
// height is), and `over` is what the camera adds: whatever of the pocket's
// height that rise has not already given, so the two are never added and
// the picture does not dip at the release.
function standTall(view, s, ctx, sky, cut, dt) {
  if (!TALL.on || sky) {
    view.tall = 0;
    view.room = view.duck = 1;
    view.clear = null;
    view.lift = 0;
    view.over = 0;
    return;
  }
  // A new snap, or the tape gone back to its start: he has not ducked yet.
  if (s.phase === "presnap" || s.t < view.at) {
    view.room = view.duck = 1;
    view.clear = null;
  }
  view.at = s.t;
  const k = cut ? 1 : ease(dt, 14);
  // Once the ball is gone he keeps what he had, until the whistle.
  if (s.phase !== "air" && s.phase !== "yac") {
    const stand = standingTall(s);
    view.tall += (stand - view.tall) * k;
    if (inThePocket(s)) {
      const left = roomToStand(s);
      if (stand < 1) {
        view.duck = left;
        view.clear = null;
      } else if (left < 1) {
        view.duck = Math.min(view.duck, left);
        view.clear = null;
      } else if (view.duck < 1) {
        if (view.clear === null) view.clear = s.t;
        if (s.t - view.clear >= TALL.clear) view.duck = 1;
      }
      view.room += (view.duck - view.room) * (cut ? 1 : ease(dt, view.duck < view.room ? TALL.down : TALL.up));
    }
  }
  view.lift += (deepBallRise(s, ctx.deadFor) - view.lift) * k;
  view.over = Math.max(0, TALL.height * view.tall * view.room - view.lift);
}

// The lens for a picture taller than it is wide (a phone held upright). His
// lens is measured top to bottom, so there the same one shows him a third of
// what a wide window does from side to side. It is widened until the pocket's view is `across`
// degrees from side to side or `live` degrees top to bottom, every other
// lens of his by as much, and never past `most` top to bottom, where the
// picture turns to mostly sky and turf.
export const UPRIGHT = Object.freeze({ across: 54, most: 84, live: 78 });
export function lensFor(fov, aspect) {
  if (!(aspect > 0) || aspect >= 1) return fov;
  const half = (deg) => Math.tan((deg * DEG) / 2);
  const wider = Math.min(half(UPRIGHT.across) / (half(FOV.live) * aspect), half(UPRIGHT.live) / half(FOV.live));
  if (wider <= 1) return fov;
  const lens = (2 * Math.atan(half(fov) * wider)) / DEG;
  // Past the pocket's lens it eases into `most` instead of stopping dead.
  const base = (2 * Math.atan(half(FOV.live) * wider)) / DEG;
  const room = UPRIGHT.most - base;
  const eased = lens > base && room > 0 ? base + room * (1 - Math.exp(-(lens - base) / room)) : lens;
  return Math.max(fov, Math.min(UPRIGHT.most, eased));
}

// The camera to render with: the eased view plus bob and shake. With the
// picture's `aspect` (width over height), through the lens that shape needs;
// the film camera's own is already worked out for it (skyFrame).
export function cameraOf(view, time, out, aspect = 0) {
  const b = view.stride || 0;
  const sh = view.mode === "sky" ? 0 : view.shake;
  out.x = view.x;
  out.y = view.y;
  out.z = view.z + view.over + Math.sin(view.bob) * 0.02 * b + (view.sacked ? 0 : Math.sin(time * 61) * 0.03 * sh);
  out.yaw = view.yaw + Math.sin(time * 47) * 0.012 * sh;
  out.pitch = view.pitch + Math.sin(time * 53) * 0.01 * sh;
  out.roll = view.roll + Math.sin(view.bob * 0.5) * 0.006 * b;
  out.fov = view.mode === "sky" ? view.fov : lensFor(view.fov, aspect);
  return out;
}

// Which side of his view a bearing is on, for the pressure cue: -1 left,
// 1 right, 0 behind him.
export function sideOf(view, bearing) {
  const d = angleDiff(view.yaw, bearing);
  if (Math.abs(d) > 2.3) return 0;
  return d > 0 ? -1 : 1;
}

// The man closest to where he's looking among `players`, within `tol`
// radians (and optional vertical pitch tolerance), or null.
export function aimedAt(players, yaw, x, y, tol, pitch = null, eyeZ = STANDING) {
  let best = null;
  let bd = tol;
  for (const p of players) {
    const dy = p.y - y;
    const dx = p.x - x;
    const d = Math.abs(angleDiff(yaw, Math.atan2(dy, dx)));
    if (d >= bd) continue;
    if (pitch !== null) {
      const dist = Math.max(2, Math.hypot(dx, dy));
      const el = Math.atan2(1.4 - eyeZ, dist);
      if (Math.abs(pitch - el) > 0.28) continue;
    }
    bd = d;
    best = p;
  }
  return best;
}

export function checkdownBack(s) {
  return s.offense.find((p) => (p.pos === "RB" || p.pos === "FB") && p.route && !p.route.block && p.status !== "blocking") || null;
}

// Who he can throw to: every offensive skill player running a live route
// (numbered reads, checkdown back, and non-read route runners such as backside
// outside receivers), excluding pass/screen/stalk/mesh blockers.
export function eligible(s, p) {
  if (!p || p.side !== "O" || p.pos === "QB" || p.pos === "OL") return false;
  if (p.status === "blocking" || p.screenBlock) return false;
  if (p.routeKey === "block" || p.routeKey === "stalk" || p.routeKey === "mesh") return false;
  if (p.route && (p.route.block || p.route.stalk || p.route.mesh)) return false;
  return !!(p.readNum || p.route || p.routeKey || p === checkdownBack(s));
}

// Mouse look: the eligible receiver he's looking at.
export function aimedReceiver(s, yaw, x, y, tol = 0.16, pitch = null, eyeZ = STANDING) {
  return aimedAt(s.offense.filter((p) => eligible(s, p)), yaw, x, y, tol, pitch, eyeZ);
}

// The huddle before the call is done: the QB a few yards behind the ball,
// facing the defense, and his teammates in two rows facing him.
export function huddleSpot(s, p) {
  const cx = s.ballX;
  const cy = s.los - 8;
  if (p.pos === "QB") return { x: cx, y: cy - 3.6, facing: DOWNFIELD };
  const line = p.pos === "OL";
  const row = s.offense.filter((q) => (q.pos === "OL") === line && q.pos !== "QB");
  const x = (row.indexOf(p) - (row.length - 1) / 2) * (line ? 1.25 : 1.1);
  const y = line ? cy + 0.5 - Math.abs(x) * 0.22 : cy + 1.7 - Math.abs(x) * 0.2;
  return { x: cx + x, y, facing: -DOWNFIELD };
}

// Standing on his own sideline (x = 0 for home, x = FIELD_WIDTH for road)
// looking diagonally across the turf toward the far end-zone videoboard during
// kicks (FG, PAT, punt, kickoff, onside) and the opponent's possession.
export function sidelineCamera(road, los = 50, out = {}) {
  const x = road ? FIELD_WIDTH + 2.4 : -2.4;
  const y = clamp(los - 12, 24, 62);
  const z = 2.05;
  const tx = CENTER_X;
  const ty = 140;
  const tz = 17.5;
  const dx = tx - x;
  const dy = ty - y;
  out.x = x;
  out.y = y;
  out.z = z;
  out.yaw = Math.atan2(dy, dx);
  out.pitch = Math.atan2(tz - z, Math.hypot(dx, dy));
  out.roll = 0;
  out.fov = 66;
  return out;
}

// First-person helmet camera for a real under-center spike (glance down as the
// ball hits the turf) or victory-formation kneel (step back and sink to a knee).
export function sitSnapCamera(kind, t, los, ballX, out = {}) {
  out.x = ballX;
  out.yaw = DOWNFIELD;
  out.roll = 0;
  if (kind === "spike") {
    const snapK = smooth((t - 0.18) / 0.14);
    const downK = smooth((t - 0.30) / 0.20);
    const upK = smooth((t - 0.62) / 0.30);
    out.y = los - UC_BACK - 0.35 * snapK;
    out.z = STANDING - 0.14 * downK * (1 - upK * 0.6);
    out.pitch = -0.13 - 0.08 * snapK - 0.24 * downK + 0.14 * upK;
    out.roll = 0.035 * downK * (1 - upK);
    out.fov = FOV.underCenter - 2 * downK;
    return out;
  }
  const backK = smooth((t - 0.18) / 0.24);
  const kneeK = smooth((t - 0.32) / 0.42);
  out.y = los - UC_BACK - 0.45 * backK - 0.55 * kneeK;
  out.z = STANDING - 0.08 * backK - 0.72 * kneeK;
  out.pitch = -0.13 - 0.05 * kneeK;
  out.roll = -0.025 * kneeK;
  out.fov = FOV.underCenter - 6 * kneeK;
  return out;
}

// Separate overlapping screen-space badges vertically (especially clamped
// off-screen read numbers pinned along the left/right edges) while keeping
// every mark inside [minY, maxY].
export function separateMarks(marks, { minY = 106, maxY = 600, gapX = 28, gapY = 28 } = {}) {
  if (!marks || !marks.length) return marks;
  if (marks.length === 1) {
    marks[0].y = clamp(marks[0].y, minY, maxY);
    return marks;
  }
  const order = marks.map((m, i) => ({ m, i })).sort((a, b) => a.m.y - b.m.y || a.m.x - b.m.x || a.i - b.i);
  for (let i = 0; i < order.length; i++) {
    const a = order[i].m;
    a.y = clamp(a.y, minY, maxY);
    for (let j = 0; j < i; j++) {
      const b = order[j].m;
      if (Math.abs(a.x - b.x) < gapX && a.y - b.y < gapY) a.y = b.y + gapY;
    }
  }
  // If pushing downward overflowed maxY, pull overlapping groups back up from the bottom.
  for (let i = order.length - 1; i >= 0; i--) {
    const a = order[i].m;
    if (a.y > maxY) a.y = maxY;
    for (let j = order.length - 1; j > i; j--) {
      const b = order[j].m;
      if (Math.abs(a.x - b.x) < gapX && b.y - a.y < gapY) a.y = Math.max(minY, b.y - gapY);
    }
  }
  return marks;
}

// Reuse one shallow overlay object per source snap so the 3D world keeps one
// state identity across frames instead of resetting dead-ball motion on every paint.
export function createStateOverlay() {
  let src = null;
  let out = null;
  let ball = null;
  return function overlay(s, patch, ballPatch = null) {
    if (!patch) return s;
    if (s !== src) {
      src = s;
      out = { ...s };
      ball = ballPatch ? { ...s.ball } : null;
    } else {
      Object.assign(out, s);
    }
    Object.assign(out, patch);
    if (ballPatch) {
      if (!ball) ball = { ...s.ball };
      else Object.assign(ball, s.ball);
      Object.assign(ball, ballPatch);
      out.ball = ball;
    }
    return out;
  };
}

// Overlay a Situation series' next down, distance and spot onto a dead-ball
// snap without allocating a fresh state object on every paint. A down that
// died before the ball was snapped (a delay of game, a clock that ran out)
// keeps its own line: both teams are still standing at it, and the new one
// comes with the snap that lines up there.
export function seriesDeadState(s, ser, replay, overlay) {
  if (!ser || s.phase !== "dead" || replay || !s.result || s.result.kind === "delay") return s;
  const patch = { down: ser.down, togo: ser.togo, los: clamp(ser.los, 1, 99) };
  return overlay ? overlay(s, patch) : { ...s, ...patch };
}

// Reconstruct per-frame state during Teach Tape so scramble/runner flags match
// the replayed timestamp rather than freezing at the end-of-play values.
export function replayViewState(s, tape, overlay = null) {
  const phase = tape ? tape.phase : "live";
  const t = tape ? tape.t : s.t;
  const after = phase === "yac" || phase === "dead";
  const ball = phase === "air" ? "air" : phase === "live" ? "held" : s.carrier ? "carried" : "dead";
  const tucked = s.tucked && t >= s.tucked ? s.tucked : 0;
  const scramble = s.scramble && t >= s.scramble.t0 ? s.scramble : null;
  const qbRunner = !!s.qbRunner && (
    phase !== "live"
      ? true
      : s.optionKeep
        ? !!scramble
        : tucked
          ? s.qb.y > s.los + 0.25
          : s.qb.y > s.los + 0.5
  );
  const patch = { phase, t, result: null, carrier: after ? s.carrier : null, tucked, scramble, qbRunner };
  const ballPatch = { state: ball };
  if (overlay) return overlay(s, patch, ballPatch);
  return { ...s, ...patch, ball: { ...s.ball, ...ballPatch } };
}

const LENS_CLEAR_R = 0.78;
const LENS_CORE_R = 0.44;
const LENS_FADE_R = 0.98;
const LENS_FREE_CLEAR_R = 1.42;
const LENS_FREE_CORE_R = 0.95;
const LENS_FREE_FADE_R = 2.0;
const LENS_FREE_CAP = 0.85;
const LENS_SHIFT_RATE = 9.5;

function pickNearLensSide(s, p, px, py, dx) {
  if (Math.abs(p.vx || 0) > 0.15) return p.vx > 0 ? 1 : -1;
  if (Math.abs(dx) > 0.05) return dx > 0 ? 1 : -1;
  if (p.block && p.block.rusherId && s.byId && s.byId[p.block.rusherId]) {
    const r = s.byId[p.block.rusherId];
    if (Math.abs(r.x - px) > 0.15) return r.x > px ? 1 : -1;
  }
  if (s.rushers) {
    let bestFree = null;
    let bestFreeD = Infinity;
    let bestAny = null;
    let bestAnyD = Infinity;
    for (const r of s.rushers) {
      const rd = Math.hypot(r.x - px, r.y - py);
      if (rd < bestAnyD) {
        bestAnyD = rd;
        bestAny = r;
      }
      if (!(r.rush && r.rush.phase === "engaged") && rd < bestFreeD) {
        bestFreeD = rd;
        bestFree = r;
      }
    }
    const pick = bestFree || bestAny;
    if (pick && Math.abs(pick.x - px) > 0.25) return pick.x > px ? 1 : -1;
  }
  if (s.bootSide) return -s.bootSide;
  return p.role === "rb" ? s.dir || 1 : -(s.dir || 1);
}

// Keep a back running through the QB's hip on an under-center play-action fake
// from slicing across the helmet lens while the QB is hidden from eyeGuard.
// Tightly scoped to RB/FB on play-action fakes so handoffs, routes, and pass
// protection blockers stay true to the simulation.
export function clearNearLens(s, cam, mem, lead = 0, dt = 1 / 60) {
  if (!s || !cam || !s.offense || !s.drop || !(s.drop.fake > 0)) return null;
  let shifts = null;
  for (const p of s.offense) {
    if (p === s.qb || (p.pos !== "RB" && p.pos !== "FB") || p.id === s.carrier) continue;
    if (s.motion && p.id === s.motion.id) continue;
    const prevRec = mem ? mem.get(p.id) : null;
    const prevVal = prevRec ? prevRec.shift : 0;
    const px = p.x + (p.vx || 0) * lead;
    const py = p.y + (p.vy || 0) * lead;
    const leanY = clamp((p.vy || 0) * 0.048, -0.05, 0.32);
    const dx = px - cam.x;
    const dy = py + leanY - cam.y;
    const d = Math.hypot(dx, dy > 0 ? dy * 1.2 : dy);
    const engaged = !!(p.block && p.block.engaged);
    const freeBack = !p.block;
    const clearR = freeBack ? LENS_FREE_CLEAR_R : LENS_CLEAR_R;
    const coreR = freeBack ? LENS_FREE_CORE_R : LENS_CORE_R;
    const fadeR = freeBack ? LENS_FREE_FADE_R : LENS_FADE_R;
    const cap = freeBack ? LENS_FREE_CAP : LENS_CLEAR_R;
    let side = prevRec ? prevRec.side : 0;
    let target = 0;
    if (!engaged && d < fadeR) {
      if (!side || prevVal < 0.05) side = pickNearLensSide(s, p, px, py, dx);
      const env = d <= coreR ? 1 : 1 - smooth((d - coreR) / (fadeR - coreR));
      const ramp = s.t < 0.2 ? smooth(s.t / 0.2) : 1;
      const need = Math.min(cap, Math.max(0, clearR - dx * side));
      target = need * env * ramp;
    }
    let shift = target;
    if (dt > 0) {
      const maxStep = LENS_SHIFT_RATE * dt;
      if (shift < prevVal - maxStep) shift = prevVal - maxStep;
      else if (shift > prevVal + maxStep) shift = prevVal + maxStep;
    }
    if (shift <= 1e-4) {
      if (mem) mem.delete(p.id);
      continue;
    }
    if (mem) mem.set(p.id, { side: side || 1, shift });
    if (!shifts) shifts = [];
    shifts.push([p, p.x]);
    p.x += (side || 1) * shift;
  }
  return shifts;
}

export function restoreNearLens(shifts) {
  if (!shifts) return;
  for (let i = 0; i < shifts.length; i++) shifts[i][0].x = shifts[i][1];
}

// After the release the linemen turn and jog after the ball, often right
// between his eyes and the catch. Each of them steps aside from that line
// of sight as the ball goes up, to the side he was on at the release, and
// stays there: a slide, never a pop. The step is worked out from the play's
// own time and spots, so a held or scrubbed tape frame holds still.
export const SIGHT = Object.freeze({ clear: 1.05, reach: 3.2, most: 1.5, ramp: 0.5, near: 1.2, short: 3 });
const LINEMEN = new Set(["OL", "DL", "EDGE"]);

function sightTarget(s) {
  const ti = s.throwInfo;
  if (!ti || ti.throwaway || !s.ball || !s.ball.target) return null;
  if (s.phase !== "air" && s.phase !== "yac" && s.phase !== "dead") return null;
  if (s.phase === "dead" && s.result && s.result.kind !== "complete" && s.result.kind !== "incomplete" && s.result.kind !== "int") return null;
  const tg = s.ball.target;
  const c = s.carrier && s.byId[s.carrier];
  const on = c && c !== s.qb ? c : s.phase === "dead" && s.incompleteTail && Number.isFinite(s.ball.x) && (s.ball.x || s.ball.y) ? s.ball : null;
  if (!on) return tg;
  // From the catch point on to whoever has the ball, or to where it fell.
  const k = smooth((s.t - (ti.t + (s.ball.T || 0))) / SIGHT.ramp);
  SIGHT_AT.x = tg.x + (on.x - tg.x) * k;
  SIGHT_AT.y = tg.y + (on.y - tg.y) * k;
  return SIGHT_AT;
}
const SIGHT_AT = { x: 0, y: 0 };

// Which side of the line of sight each lineman was on at the release.
function sightSides(s, m) {
  const ti = s.throwInfo;
  if (m.sides && m.sidesFor === ti) return m.sides;
  const frames = m.frames;
  const n = s.offense.length + s.defense.length;
  const f = frames && frames.length ? frames[clamp(Math.round(ti.t * 60) - 1, 0, frames.length - 1)] : null;
  const taped = f && f.length >= n * 7;
  const qi = s.offense.indexOf(s.qb);
  const qx = taped && qi >= 0 ? f[qi * 7] : ti.qb ? ti.qb.x : s.qb.x;
  const qy = taped && qi >= 0 ? f[qi * 7 + 1] : ti.qb ? ti.qb.y : s.qb.y;
  const tg = s.ball.target;
  const len = Math.hypot(tg.x - qx, tg.y - qy) || 1;
  const ux = (tg.x - qx) / len, uy = (tg.y - qy) / len;
  const sides = new Map();
  let i = 0;
  for (const team of [s.offense, s.defense]) {
    for (const p of team) {
      if (LINEMEN.has(p.pos)) {
        const px = taped ? f[i * 7] : p.x;
        const py = taped ? f[i * 7 + 1] : p.y;
        const l = (px - qx) * uy - (py - qy) * ux;
        sides.set(p.id, l > 0.05 ? 1 : l < -0.05 ? -1 : i % 2 ? 1 : -1);
      }
      i++;
    }
  }
  m.sides = sides;
  m.sidesFor = ti;
  return sides;
}

export function clearSightLine(s, cam) {
  if (!s || !cam || !s.offense || !s.defense || !s.qb) return null;
  const tg = sightTarget(s);
  if (!tg) return null;
  const ti = s.throwInfo;
  let ramp = smooth((s.t - ti.t) / SIGHT.ramp);
  if (ramp <= 0) return null;
  const ox = s.qb.x, oy = s.qb.y;
  const len = Math.hypot(tg.x - ox, tg.y - oy);
  if (len <= SIGHT.near + SIGHT.short) return null;
  ramp *= smooth((len - SIGHT.near - SIGHT.short) / 2);
  const ux = (tg.x - ox) / len, uy = (tg.y - oy) / len;
  const m = memo(s);
  if (!m) return null;
  const sides = sightSides(s, m);
  let shifts = null;
  for (const team of [s.offense, s.defense]) {
    for (const p of team) {
      const side = sides.get(p.id);
      if (!side || p.id === s.carrier || p.id === ti.targetId) continue;
      const dx = p.x - ox, dy = p.y - oy;
      const along = dx * ux + dy * uy;
      if (along <= SIGHT.near || along >= len - SIGHT.short) continue;
      const l = (dx * uy - dy * ux) * side;
      if (l >= SIGHT.reach || l <= -SIGHT.reach) continue;
      // Inside the corridor he is moved out to its edge; the men beside it
      // give a little way too, so they keep their spacing.
      const want = SIGHT.clear + (Math.max(0, l) / SIGHT.reach) * (SIGHT.reach - SIGHT.clear);
      const ends = smooth((along - SIGHT.near) / 1.5) * smooth((len - SIGHT.short - along) / 3);
      const back = l < 0 ? 1 - smooth(-l / SIGHT.reach) : 1;
      const step = Math.min(SIGHT.most, want - l) * ramp * ends * back;
      if (step <= 1e-3) continue;
      if (!shifts) shifts = [];
      shifts.push(p, p.x, p.y);
      p.x += uy * side * step;
      p.y -= ux * side * step;
    }
  }
  return shifts;
}

export function restoreSightLine(shifts) {
  if (!shifts) return;
  for (let i = 0; i < shifts.length; i += 3) {
    shifts[i].x = shifts[i + 1];
    shifts[i].y = shifts[i + 2];
  }
}
