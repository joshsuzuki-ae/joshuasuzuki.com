// The camera inside the quarterback's helmet. It sits at his eyes (the 3D
// world says where they are) and looks where he looks: over the line before
// the snap, then wherever the engine's eyes go through the progression, then
// after the ball. No DOM or WebGL here, so it runs under node for tests.
import { CENTER_X, FIELD_WIDTH } from "../../js/sim/field.js";
import { asPlayed, calledBack, FLAG_TIMING } from "../../js/gameday/screen-picture.js";
import { arcAt, createFollow, followSet, followTo } from "../../js/gameday/interpolate.js";
import { CONCEPTS, FORMATIONS } from "../../js/sim/offense.js";
import { spareScreenMan } from "../../js/sim/screen-rules.js";
import { markGlide } from "./camera/carry-on.js";
import { heldBack, letGo, seat, keepInFilm, ridesWith } from "./camera/free-scramble.js";
import { createFeel, feelBefore, feelAfter, feelOn, handOff } from "./camera/feel.js";
import { dropShake } from "./camera/shake.js";
import { sacking, tackling, seeFall } from "./camera/measured.js";
import { dropTurn, turning, turnTold } from "./camera/head-turn.js";
import { laneOn, laneSide, clearLane } from "./camera/head-turn-lane.js";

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
  const T = qb && SNAP_TIME[qb] ? SNAP_TIME[qb] : s && s.qb && Number.isFinite(s.los) && s.qb.y > s.los - 2.2 ? SNAP_TIME.center : SNAP_TIME.gun;
  // As in js/gameday/ball.js.
  const c = s && s.clock, own = c && c.snap;
  if (!(own > 0)) return T;
  return T <= SNAP_TIME.center ? Math.min(own, SNAP_TIME.center) : Math.max(own, SNAP_TIME.pistol);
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
export function deepBallRise(s, deadFor = 0, lead = 0) {
  const ti = s.throwInfo;
  if (!RISE.on || !ti || ti.throwaway || !ti.aim || !ti.qb || s.phase === "presnap" || s.phase === "live") return 0;
  const far = Math.hypot(ti.aim.x - ti.qb.x, ti.aim.y - ti.qb.y);
  const amount = smooth((far - RISE.from) / (RISE.full - RISE.from));
  if (!amount) return 0;
  return RISE.height * amount * smooth((s.t + lead - ti.t) / RISE.up) * (1 - smooth((deadFor - RISE.hold) / RISE.down));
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
// On the measured movement he may go down before the whistle.
const goingDown = (s) => isSack(s) || !!sacking(s);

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
  if (s && calledBack(s.result)) return FLAG_TIMING;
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
//   glide        moves gather and lose speed (see GLIDE)
//   lead         seconds past the simulation's last step, with glide
//   softLook     with glide: true while keys or the game turn the look,
//                false while the mouse or a thumb has it
//   polish       with glide: the weight and the free cameras of camera/feel.js
//   taped        with polish: a replay is showing
let glidedLift = null;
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
  const upright = ctx.frame ? uprightness(ctx.aspect) : 0;
  if (s.phase === "presnap") {
    if (under && Number.isFinite(s.los)) {
      const approach = smooth((out.y - (s.los - 6)) / (6 - UC_BACK));
      if (approach > 0) {
        out.pitch = -0.07 + (UC_PITCH + 0.07) * approach + ctx.look.pitch;
        out.fov = FOV.line + (FOV.underCenter - FOV.line) * approach;
      }
      if (out.y > s.los - UC_BACK) out.y = s.los - UC_BACK;
    }
    out.pitch += UPRIGHT_FRAME.line * upright;
    return out;
  }

  out.fov = FOV.live;
  // Hold the camera behind its pre-snap under-center offset until the dropback
  // naturally passes it, so the snap glides backward instead of lunging forward.
  if (under && s.phase === "live" && !s.qbRunner && !s.scramble && !s.qbSet && Number.isFinite(s.los)) {
    const dropSoFar = Math.max(0, s.los - 0.9 - Math.min(out.y, s.qb.y));
    const floorY = s.los - UC_BACK - dropSoFar * 0.12;
    const was = out.y;
    if (out.y > floorY) out.y = floorY;
    if (!view.snapped && !(s.moveInput && s.moveInput.y > 0) && out.y > view.y) out.y = view.y;
    heldBack(view, s, out.y, was);
  } else if (under) letGo(view, s, ctx, out);
  if (s.free && s.phase === "live") seat(view, s, ctx, out);
  const ucKeep = under && s.phase === "live" && !s.qbRunner && s.t < UC_FOV_BLEND ? 1 - smooth(s.t / UC_FOV_BLEND) : 0;
  if (ucKeep > 0) {
    out.fov = FOV.live + (FOV.underCenter - FOV.live) * ucKeep;
    if (!view.snapped && view.fov > FOV.live) out.fov = Math.min(view.fov, out.fov);
  }
  out.z += deepBallRise(s, ctx.deadFor, ctx.glide ? ctx.lead || 0 : 0);
  if (glidedLift !== null) out.z += glidedLift;
  else if (ctx.lift) out.z += ctx.lift;
  let tx = null;
  let ty = 0;
  let tz = 1.2;
  const hit = sacking(s);
  const tackled = hit ? null : tackling(s);
  if (s.phase === "live" && !s.qbRunner && !hit && !tackled) {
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
  if (s.qbRunner && s.phase === "live" && !tackled) {
    // Steered by the player, the keys keep to the field, so the view holds
    // downfield: forward stays up the screen and left stays left.
    // Otherwise he looks where he's going.
    if (s.steered && s.t >= s.steered.since) out.yaw = DOWNFIELD;
    else out.yaw = Math.hypot(s.qb.vx, s.qb.vy) > 1 ? Math.atan2(s.qb.vy, s.qb.vx) : s.qb.facing;
    out.pitch = -0.08;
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
    if (ctx.glide && ctx.lead > 0) {
      tx += (c.vx || 0) * ctx.lead;
      ty += (c.vy || 0) * ctx.lead;
    }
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
  } else {
    out.yaw = view.yaw;
    out.pitch = view.pitch;
  }
  // Down after the whistle, however he got there: on a sack, follow the
  // tackler through the fall and settle low and near level on the turf; on
  // other dead balls, tip and turn with his head up to `DOWN.most`.
  if ((hit || isSack(s)) && eye) {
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
  } else if ((s.phase === "dead" || tackled) && eye && ctx.head) {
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

// The replay of a finished play on an upright screen. The whole width of the
// field leaves the men specks there, so this camera frames the width the play
// used (`half` yards either side at the least and most) and drifts after the ball.
export const FILM = Object.freeze({ least: 11, most: 14, fov: 60, rise: 0.9, below: 0.3, follow: 0.7 });

// The part of the field a recorded play used, from the flow's frames: each
// holds seven numbers a man (x and y first) and ends with the ball's x, y, z,
// whether it is in the air, and the phase (0 live, 1 air, 2 after the catch, 3 dead).
export function playFootprint(frames, los, ballX) {
  if (!frames || !frames.length) return null;
  let x0 = ballX - 4;
  let x1 = ballX + 4;
  let y0 = los - 6;
  let y1 = los + 10;
  let release = null;
  let arrive = null;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const o = f.length - 5;
    const x = f[o];
    const y = f[o + 1];
    const phase = f[o + 4];
    if (phase === 1 && release === null) release = i;
    if (release !== null && arrive === null && phase > 1) arrive = i;
    if (!(x > -2 && x < FIELD_WIDTH + 2) || !Number.isFinite(y) || (x === 0 && y === 0)) continue;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  return { x: (x0 + x1) / 2, half: (x1 - x0) / 2 + 6, y0, y1, release, arrive, caught: arrive !== null && frames[arrive][frames[arrive].length - 1] === 2 };
}

function filmGoal(s, ctx, out) {
  const fp = ctx.film;
  const aspect = ctx.aspect;
  const lens = Math.tan((FILM.fov * DEG) / 2);
  const half = clamp(fp.half, FILM.least, FILM.most);
  const reach = half / (lens * aspect);
  const c = s.carrier && s.byId && s.byId[s.carrier];
  const bx = c ? c.x : s.ball && Number.isFinite(s.ball.x) ? s.ball.x : fp.x;
  const by = c ? c.y : s.ball && Number.isFinite(s.ball.y) ? s.ball.y : s.los;
  const spare = Math.max(0, fp.half - half);
  const x = clamp(fp.x + clamp((bx - fp.x) * FILM.follow, -spare - 2, spare + 2), Math.min(CENTER_X, half - 3), Math.max(CENTER_X, FIELD_WIDTH - half + 3));
  const focusY = clamp(Math.max(s.los + 5, by + 2), s.los, Math.max(s.los + 5, 104));
  out.x = x;
  out.y = focusY - reach * Math.cos(FILM.rise);
  out.z = reach * Math.sin(FILM.rise);
  out.yaw = DOWNFIELD;
  // The play sits a little over the middle, clear of the result slab.
  out.pitch = -(FILM.rise + Math.atan(FILM.below * lens));
  out.roll = 0;
  out.fov = FILM.fov;
  out.k = 5;
  return s.free ? keepInFilm(s, ctx, out) : out;
}

function skyGoal(s, ctx, out) {
  if (ctx.film && ctx.aspect > 0 && ctx.aspect < 0.9) return filmGoal(s, ctx, out);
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
            ? s.los + asPlayed(s.result).yards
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
  // Room under the backfield for the result slab: `ctx.under` is the share of the picture's height it covers.
  if (ctx.under > 0) out.pitch -= Math.atan(clamp((ctx.under - 0.08) * 1.3, 0, 0.32) * Math.tan((f.fov * DEG) / 2));
  out.roll = 0;
  out.fov = f.fov;
  out.k = 6;
  return s.free ? keepInFilm(s, ctx, out, -34 - (f.height - SKY.height) * 0.5) : out;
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
      if (dx < gap) spots.push(o.y - Math.sqrt(gap * gap - dx * dx), o.y + Math.sqrt(gap * gap - dx * dx));
    }
    let best = null;
    let bc = Infinity;
    for (const y of spots) {
      if (y < box.top || y > box.bottom || set.some((o) => Math.hypot(o.x - x, o.y - y) < gap - 0.5)) continue;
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

// With ctx.glide the view builds up speed and gives it up again, where a
// plain ease is at full speed on the first frame. `pace` turns an ease rate
// into a follower's that arrives about as soon. `turn` and `tip` cap the
// automatic look's speed (radians a second).
const GLIDE = { pace: 2.2, quickest: 24, turn: 4, tip: 2, look: 55, high: 36, sky: 12, most: 0.1, lift: 14 };
// A throw to a man outside the picture turns quicker the further out he is
// and the shorter the flight, easing into it all the same. Flight times up
// to `short` seconds hurry fully, those from `long` on by `least`. `widest`
// (radians times w squared) keeps very wide turns from building up faster.
const HURRY = { w: 38, turn: 16, tip: 3, widest: 2200, short: 0.8, long: 1.8, least: 0.55, fade: 4 };
const glides = new WeakMap();
const CHANNELS = ["x", "y", "z", "yaw", "pitch", "roll", "fov", "lift"];
const ARC = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

// The ball where the picture has it `lead` seconds after the last step, for
// ctx.ball while it flies. False when it isn't in flight.
export function ballAhead(s, lead, out) {
  const b = s.ball;
  if (!b || b.state !== "air" || !arcAt(b, s.t + lead, ARC)) return false;
  out[0] = ARC.x;
  out[1] = ARC.y;
  out[2] = ARC.z;
  return true;
}

function glideOf(view) {
  let gl = glides.get(view);
  if (!gl) {
    // `aim` is added to the drawn camera only, while he can still aim.
    gl = { on: false, soft: false, wasSoft: false, lookYaw: 0, lookPitch: 0, flying: false, hurry: 0, hurryW: 0, aim: { yaw: 0, pitch: 0, z: 0 } };
    for (const c of CHANNELS) gl[c] = createFollow();
    glides.set(view, gl);
  }
  return gl;
}
function glideRest(view, gl, lift = 0) {
  for (const c of CHANNELS) followSet(gl[c], c === "lift" ? lift : view[c]);
  gl.aim.yaw = gl.aim.pitch = gl.aim.z = 0;
  gl.on = gl.soft = gl.flying = false;
  gl.hurry = 0;
}
// How much the turn after a throw has to hurry (0..1).
function hurryFor(view, gl, s, aspect) {
  const b = s.ball;
  if (!b || !b.target) return 0;
  const a = aspect > 0 ? aspect : 16 / 9;
  const half = Math.atan(Math.tan((lensFor(view.fov, a) * DEG) / 2) * a);
  const off = Math.abs(angleDiff(view.yaw, Math.atan2(b.target.y - view.y, b.target.x - view.x)));
  const out = smooth((off - half * 0.6) / (half * 0.9));
  gl.hurryW = clamp(Math.sqrt(HURRY.widest / Math.max(off, 0.1)), GLIDE.quickest, HURRY.w);
  const long = smooth(((b.T || 1) - HURRY.short) / (HURRY.long - HURRY.short));
  return out * (1 - (1 - HURRY.least) * long);
}
// Moves one channel of the view, from wherever anything else left it.
function glideBy(view, gl, c, to, w, dt, top) {
  const f = gl[c];
  if (f.out.x !== view[c]) followSet(f, view[c]);
  view[c] = followTo(f, to, w, dt, top);
  return view[c];
}
// Whether the view can still bear on where the simulation is told he looks.
const canAim = (s) => s.phase === "presnap" || (s.phase === "live" && !s.qbRunner && !sacking(s) && !tackling(s));

// While he can aim, the view eases exactly as ever and his aim is read from
// that. Only the drawn camera is softened, a little off it at most.
function glideAim(view, gl, c, was, to, w, dt, most, use) {
  const f = gl[c];
  const off = gl.aim[c];
  if (Math.abs(f.out.x - (was + off)) > 1e-9) followSet(f, was + off, off ? f.out.v : 0);
  if (use) {
    const v = followTo(f, to, w, dt);
    gl.aim[c] = clamp(v - view[c], -most, most);
    if (gl.aim[c] !== v - view[c]) {
      f.out.x = view[c] + gl.aim[c];
      f.mid.x = clamp(f.mid.x, view[c] - most, view[c] + most);
    }
    return;
  }
  const left = Math.abs(off) < 1e-4 ? 0 : off * Math.exp(-dt * 20);
  const v = dt > 0 ? (view[c] + left - (was + off)) / dt : 0;
  gl.aim[c] = left;
  followSet(f, view[c] + left, clamp(v, -GLIDE.turn, GLIDE.turn));
}

const feels = new WeakMap();
const KIT = { aim: false, keep: false, wider: 1, may: false, riseFull: 0, hold: 0, down: 1, yawRate: 0, base: null };
const BASE = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 0, k: 0 };
const AT_LINE = { phase: "presnap", los: 0, ballX: 0 };

// The frame as camera/feel.js has it, or false for view.js's own.
function feelView(view, s, ctx, dt, cut) {
  let f = feels.get(view);
  if (!f) feels.set(view, (f = createFeel()));
  handOff(f, view);
  const sky = view.mode === "sky";
  const aspect = ctx.aspect > 0 ? ctx.aspect : 16 / 9;
  KIT.aim = canAim(s);
  // Replays and the result slab keep their own framing.
  KIT.keep = !!ctx.film || ctx.under > 0 || !!ctx.taped;
  KIT.yawRate = view.yawRate || 0;
  let g = G;
  if (!KIT.aim && !KIT.keep) {
    if (sky) {
      AT_LINE.los = s.los;
      AT_LINE.ballX = s.ballX;
      KIT.base = skyGoal(AT_LINE, ctx, BASE);
      KIT.wider = skyFrame(aspect).wider;
    } else {
      g = goal(view, s, ctx, G);
      KIT.wider = Math.tan((lensFor(FOV.live, aspect) * DEG) / 2) / Math.tan((FOV.live * DEG) / 2);
      KIT.may = !!RISE.on;
      KIT.riseFull = deepBallRise(s, 0, RISE.up + 1);
      KIT.hold = RISE.hold;
      KIT.down = RISE.down;
    }
  }
  const gl = glideOf(view);
  const take = !KIT.aim && !KIT.keep && !cut && !f.free;
  if (take) {
    // From here the view itself is the drawn one.
    view.yaw += gl.aim.yaw;
    view.pitch += gl.aim.pitch;
    view.z += gl.aim.z;
    if (gl.soft) KIT.yawRate = gl.yaw.out.v;
  }
  const done = feelBefore(f, view, s, ctx, g, dt, cut, KIT);
  if (take && !done) {
    view.yaw -= gl.aim.yaw;
    view.pitch -= gl.aim.pitch;
    view.z -= gl.aim.z;
  }
  if (done) {
    standTall(view, s, ctx, sky, cut, dt);
    view.stride = 0;
    view.sacked = false;
    view.sackYaw = null;
    view.sackTracked = false;
    view.shake = view.shake < 0.01 ? 0 : view.shake * Math.exp(-dt * 6);
    view.snapped = false;
    glideRest(view, gl, ctx.lift || 0);
    feelAfter(f, view, s, ctx, dt, cut, KIT);
    markGlide(view, false);
  }
  return done;
}

export function updateView(view, s, ctx, dt) {
  if (s.tackle) seeFall(s, ctx);
  if (ctx.polish && ctx.glide) {
    const cut = view.snapped || dt <= 0;
    if (feelView(view, s, ctx, dt, cut)) return view;
    moveView(view, s, ctx, dt);
    const f = feels.get(view);
    feelAfter(f, view, s, ctx, dt, cut, KIT);
    markGlide(view, !!f.hand);
    return view;
  }
  if (feels.has(view)) {
    handOff(feels.get(view), view);
    markGlide(view, false);
    feels.delete(view);
  }
  return moveView(view, s, ctx, dt);
}

function moveView(view, s, ctx, dt) {
  const sky = view.mode === "sky";
  const sack = goingDown(s);
  const cut = view.snapped || dt <= 0;
  if (sky || !sack || cut) {
    view.sackYaw = null;
    view.sackTracked = false;
  } else if (view.sackYaw === null) {
    view.sackYaw = view.yaw;
  }
  const gl = ctx.glide ? glideOf(view) : glides.get(view);
  if (gl && !ctx.glide) glides.delete(view);
  const aim = !!ctx.glide && canAim(s);
  const free = !!ctx.glide && !cut && !aim;
  if (free && !gl.on) {
    // From here the view itself is the drawn one.
    view.yaw = gl.yaw.out.x = view.yaw + gl.aim.yaw;
    view.pitch = gl.pitch.out.x = view.pitch + gl.aim.pitch;
    view.z = gl.z.out.x = view.z + gl.aim.z;
    gl.aim.yaw = gl.aim.pitch = gl.aim.z = 0;
    followSet(gl.x, view.x);
    followSet(gl.y, view.y);
  }
  if (gl) {
    if (aim && gl.on) glideRest(view, gl);
    gl.on = free;
  }
  const heldLift = ctx.lift;
  glidedLift = free && !sky ? followTo(gl.lift, heldLift || 0, GLIDE.lift, dt) : null;
  const g = sky ? skyGoal(s, ctx, G) : goal(view, s, ctx, G);
  glidedLift = null;
  const px = view.x;
  const py = view.y;
  const wasYaw = view.yaw;
  const wasPitch = view.pitch;
  const wasZ = view.z;
  if (free && sky) {
    glideBy(view, gl, "x", g.x, GLIDE.sky, dt);
    glideBy(view, gl, "y", g.y, GLIDE.sky, dt);
  } else {
    // In the helmet the camera is his eyes, wherever the world put them; only
    // the height is eased, so a change of stance isn't a jolt, except rising
    // out of his stance on the snap or sitting on the world's guarded eye on a sack.
    const kp = cut || !sky || ridesWith(s, ctx) ? 1 : ease(dt, 4);
    view.x += (g.x - view.x) * kp;
    view.y += (g.y - view.y) * kp;
  }
  const moved = cut ? 0 : Math.hypot(view.x - px, view.y - py);
  const rising = !sky && watchingSnap(s) && g.z > view.z;
  if (cut || rising || (!sky && sack)) {
    view.z = g.z;
    if (free) followSet(gl.z, g.z);
  } else if (free) {
    glideBy(view, gl, "z", g.z, sky ? GLIDE.sky : GLIDE.high, dt);
  } else {
    view.z += (g.z - view.z) * ease(dt, sky ? 4 : 14);
  }
  standTall(view, s, ctx, sky, cut, dt);
  const ka = cut ? 1 : ease(dt, g.k);
  let turn = angleDiff(view.yaw, g.yaw) * ka;
  if (free) {
    let w = sack ? g.k * 2.8 : Math.min(GLIDE.quickest, g.k * GLIDE.pace);
    let cap = sack ? SACK.yawSpeed : GLIDE.turn;
    let tip = sack ? GLIDE.tip * 2 : GLIDE.tip;
    const flying = !sky && s.phase === "air";
    if (flying && !gl.flying) gl.hurry = hurryFor(view, gl, s, ctx.aspect);
    gl.flying = flying;
    const left = angleDiff(view.yaw, g.yaw);
    if (gl.hurry > 0) {
      const u = gl.hurry;
      w += (gl.hurryW - w) * u;
      cap += (HURRY.turn - cap) * u;
      tip += (HURRY.tip - tip) * u;
      // Back to the usual follow once nearly there.
      if (Math.abs(left) < 0.12) gl.hurry = gl.hurry < 0.02 ? 0 : gl.hurry * Math.exp(-dt * HURRY.fade);
    }
    turn = glideBy(view, gl, "yaw", view.yaw + left, w, dt, cap) - wasYaw;
    glideBy(view, gl, "pitch", g.pitch, w, dt, tip);
    glideBy(view, gl, "roll", g.roll, 8 * GLIDE.pace, dt);
    glideBy(view, gl, "fov", g.fov, 4 * GLIDE.pace, dt);
  } else {
    if (!cut && !sky && sack) {
      const maxTurn = SACK.yawSpeed * dt;
      turn = clamp(turn, -maxTurn, maxTurn);
    }
    view.yaw += turn;
    view.pitch += (g.pitch - view.pitch) * ka;
    view.roll += (g.roll - view.roll) * (cut ? 1 : ease(dt, 8));
    if (aim && !cut && !sky) glideBy(view, gl, "fov", g.fov, 4 * GLIDE.pace, dt);
    else view.fov += (g.fov - view.fov) * (cut ? 1 : ease(dt, 4));
  }
  view.yawRate = dt > 0 ? turn / dt : 0;
  // A little head bob with his footwork, by distance covered; never while
  // driven back and falling on a sack.
  if (!sack) view.bob += moved * 4.2;
  let stride = ctx.calm || sky || sack ? 0 : clamp(moved / Math.max(dt, 1e-3) / 6, 0, 1);
  if (ctx.glide && !cut && !sky) stride = (view.stride || 0) + (stride - (view.stride || 0)) * ease(dt, 12);
  view.stride = stride;
  view.sacked = !sky && sack;
  view.shake = view.shake < 0.01 ? 0 : view.shake * Math.exp(-dt * 6);
  view.snapped = false;
  if (ctx.glide) {
    if (cut || (aim && sky)) glideRest(view, gl, heldLift || 0);
    else if (aim) {
      // An automatic turn, once softened, finishes softened unless the
      // player moves the look meanwhile.
      const far = Math.abs(angleDiff(view.yaw, g.yaw)) + Math.abs(gl.aim.yaw) + Math.abs(g.pitch - view.pitch) + Math.abs(gl.aim.pitch);
      // (The frame an automatic turn ends on still carries its last move.)
      const taken = !gl.wasSoft && (Math.abs(ctx.look.yaw - gl.lookYaw) > 0.002 || Math.abs(ctx.look.pitch - gl.lookPitch) > 0.002);
      gl.soft = !!ctx.softLook || (gl.soft && !taken && far > 0.004);
      glideAim(view, gl, "yaw", wasYaw, view.yaw + angleDiff(view.yaw, g.yaw), GLIDE.look, dt, GLIDE.most, gl.soft);
      glideAim(view, gl, "pitch", wasPitch, g.pitch, GLIDE.look, dt, GLIDE.most, gl.soft);
      glideAim(view, gl, "z", wasZ, g.z, GLIDE.high, dt, 0.15, !rising);
      followSet(gl.roll, view.roll);
      followSet(gl.lift, heldLift || 0);
    }
    gl.wasSoft = !!ctx.softLook;
    gl.lookYaw = ctx.look.yaw;
    gl.lookPitch = ctx.look.pitch;
  }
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
// degrees from side to side, every other lens of his by as much, and never
// past `most` top to bottom, where the men at the edges start to stretch.
export const UPRIGHT = Object.freeze({ across: 54, most: 98 });
export function lensFor(fov, aspect) {
  if (!(aspect > 0) || aspect >= 1) return fov;
  const half = (deg) => Math.tan((deg * DEG) / 2);
  const wider = half(UPRIGHT.across) / (half(FOV.live) * aspect);
  if (wider <= 1) return fov;
  return Math.max(fov, Math.min(UPRIGHT.most, (2 * Math.atan(half(fov) * wider)) / DEG));
}

// The camera to render with: the eased view plus bob and shake. With the
// picture's `aspect` (width over height), through the lens that shape needs;
// the film camera's own is already worked out for it (skyFrame). `still`
// leaves out the shake (camera/shake.js): what decides anything reads that.
export function cameraOf(view, time, out, aspect = 0, still = false) {
  const f = feels.get(view);
  if (f) {
    const gl = glides.get(view);
    out.x = view.x;
    out.y = view.y;
    out.z = view.z + view.over + (gl ? gl.aim.z : 0);
    out.yaw = view.yaw + (gl ? gl.aim.yaw : 0);
    out.pitch = view.pitch + (gl ? gl.aim.pitch : 0);
    out.roll = view.roll;
    out.fov = view.mode === "sky" ? view.fov : lensFor(view.fov, aspect);
    return feelOn(f, view, out, still);
  }
  const b = view.stride || 0;
  const sh = view.shake;
  out.x = view.x;
  out.y = view.y;
  out.z = view.z + view.over + Math.sin(view.bob) * 0.02 * b + (view.sacked ? 0 : Math.sin(time * 61) * 0.03 * sh);
  out.yaw = view.yaw + Math.sin(time * 47) * 0.012 * sh;
  out.pitch = view.pitch + Math.sin(time * 53) * 0.01 * sh;
  out.roll = view.roll + Math.sin(view.bob * 0.5) * 0.006 * b;
  const gl = glides.get(view);
  if (gl) {
    out.z += gl.aim.z;
    out.yaw += gl.aim.yaw;
    out.pitch += gl.aim.pitch;
  }
  out.fov = view.mode === "sky" ? view.fov : lensFor(view.fov, aspect);
  return out;
}

// Whether cameraOf() is adding shake or a turn of the head now.
export function shaking(view) {
  const f = feels.get(view);
  return !!(f && ((f.body && f.body.live) || turning(f.turn)) && view.mode !== "sky");
}
// For frames another camera places the view in.
export function stopShake(view) {
  const f = feels.get(view);
  if (f) { dropShake(f.body); dropTurn(f.turn); }
}
// The host of a turn under way, from its first frame, or null.
export const turnHost = (view) => { const f = feels.get(view); return f && f.turn && f.turn.live && view.mode !== "sky" ? f.turn : null; };
// The turn of the head on a play fake (camera/head-turn.js), or undefined.
export function headTurn(view) {
  const f = feels.get(view);
  return f && view.mode !== "sky" ? turnTold(f.turn) : undefined;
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
// outside receivers), excluding pass/screen/stalk/mesh blockers and a spare
// screen man who blocks for the one in the progression.
export function eligible(s, p) {
  if (!p || p.side !== "O" || p.pos === "QB" || p.pos === "OL") return false;
  if (p.status === "blocking" || (p.screenBlock && p.screenBlock.from === undefined)) return false;
  if (p.routeKey === "block" || p.routeKey === "stalk" || p.routeKey === "mesh") return false;
  if (p.route && (p.route.block || p.route.stalk || p.route.mesh)) return false;
  if (s && spareScreenMan(s, p, s.playDef || CONCEPTS[s.concept])) return false;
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
export function sidelineCamera(road, los = 50, out = {}, togo = 10) {
  const x = road ? FIELD_WIDTH + 2.4 : -2.4;
  // The chain crew and the down marker stand along the sidelines (chainSpots
  // in gameday/sideline.js). Stand ahead of them while there is room, and
  // well behind them past that.
  const ball = clamp(los, 0, 100);
  const front = clamp(ball + (togo || 10), 10, 100);
  const ahead = Math.max(24, front + 4, ball + 4);
  const y = ahead <= 62 ? ahead : Math.min(62, Math.min(front - 10, ball) - 12);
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
        : s.crossedAt !== undefined
          ? t >= s.crossedAt
          : tucked
          ? s.qb.y > s.los + 0.25
          : s.qb.y > s.los + 0.3
  );
  // How the play ends is kept aside for the crowd and the sideline.
  const patch = { phase, t, result: null, keptResult: s.result || null, keptCarrier: s.carrier || null, carrier: after ? s.carrier : null, tucked, scramble, qbRunner };
  // What is eased over this tape follows the moment shown (gameday/tape-scrub.js).
  patch.scrubbable = true;
  patch.teachTape = !!tape && tape.teach === true;
  patch.catchStep = tape && tape.catchStep !== undefined ? tape.catchStep : -1;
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

function pickNearLensSide(s, p, px, py, dx, lane) {
  if (lane) return laneSide(s, p, lane);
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
export function clearNearLens(s, cam, mem, lead = 0, dt = 1 / 60, turn) {
  if (!s || !cam || !s.offense || !s.drop || !(s.drop.fake > 0)) return null;
  if (laneOn(mem, s, turn)) return clearLane(s, cam, mem, lead, dt, pickNearLensSide);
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
  for (let i = 0; i < shifts.length; i++) {
    shifts[i][0].x = shifts[i][1];
    if (shifts[i].length > 2) shifts[i][0].y = shifts[i][2];
  }
}


// ------------------------------------------------------------ mouse look

// Free mouse look keeps the head tied to where the pointer is across the
// picture, with three allowances so that pressing things doesn't drag it:
// - The strip along the bottom where the buttons are, and a move down toward
//   it, leave the head where it was.
// - After any hold (that strip, the scramble choice, a menu) the pointer picks
//   the head up where it is, and both edges still reach as far as he can turn.
// - Up and down barely nod him, and not at all through the middle of the picture.
export const MOUSE_LOOK = Object.freeze({ band: 0.74, approach: 0.3, steady: 0.3, nod: 0.12, steepest: 2.6, settle: 24 });

export function createMouseLook() {
  return { ax: 0, ayaw: 0, held: false, nx: 0, ny: 0, down: 0 };
}

// The yaw for a pointer `nx` across (-1 left to 1 right), through the anchor.
export function mouseYaw(m, nx) {
  const x = clamp(nx, -1, 1);
  if (x >= m.ax) {
    const span = 1 - m.ax;
    const drop = Math.min(m.ayaw + LOOK_LIMIT, MOUSE_LOOK.steepest * span);
    return span > 1e-6 ? m.ayaw - (drop * (x - m.ax)) / span : m.ayaw;
  }
  const span = 1 + m.ax;
  const rise = Math.min(LOOK_LIMIT - m.ayaw, MOUSE_LOOK.steepest * span);
  return span > 1e-6 ? m.ayaw + (rise * (m.ax - x)) / span : m.ayaw;
}

export function mousePitch(ny) {
  const k = clamp((Math.abs(ny) - MOUSE_LOOK.steady) / (1 - MOUSE_LOOK.steady), 0, 1);
  return -Math.sign(ny) * MOUSE_LOOK.nod * k || 0;
}

// Pin the mapping so that the pointer at `nx` means `yaw`.
export function anchorMouseLook(m, nx, yaw) {
  m.ax = clamp(nx, -0.98, 0.98);
  m.ayaw = clamp(yaw, -LOOK_LIMIT, LOOK_LIMIT);
  if (Math.abs(m.ayaw + m.ax * LOOK_LIMIT) < 0.01) m.ax = m.ayaw = 0;
  m.held = false;
  m.down = 0;
  return m;
}

// One pointer move over the field. `dx`, `dy` in pixels. Returns true when the
// move steers the head (and `look` is updated), false when it holds it.
export function moveMouseLook(m, look, nx, ny, dx, dy, { nearTarget = false } = {}) {
  m.nx = nx;
  m.ny = ny;
  if (!nearTarget) {
    if (ny > MOUSE_LOOK.band) {
      m.held = true;
      return false;
    }
    // Heading down for the buttons: the way there crosses the field.
    if (ny > MOUSE_LOOK.approach && dy > 0 && dy > Math.abs(dx) * 0.7) {
      m.down += dy;
      if (m.down > MOUSE_LOOK.settle) m.held = true;
      if (m.held) return false;
    } else if (ny <= MOUSE_LOOK.approach || dy < 0 || Math.abs(dx) > Math.abs(dy) * 1.5) {
      m.down = 0;
    } else if (m.held) return false;
  }
  if (m.held) anchorMouseLook(m, nx, look.yaw);
  look.yaw = clamp(mouseYaw(m, nx), -LOOK_LIMIT, LOOK_LIMIT);
  look.pitch = mousePitch(ny);
  // Back at an edge that reaches its limit, the plain mapping is restored.
  if ((m.ax || m.ayaw) && Math.abs(look.yaw) >= LOOK_LIMIT - 1e-6 && Math.abs(nx) > 0.97) m.ax = m.ayaw = 0;
  return true;
}

// ------------------------------------------------------------ where a snap opens

// 0 on a square or wide picture, 1 on a phone held upright.
export function uprightness(aspect) {
  return aspect > 0 ? clamp((0.95 - aspect) / 0.4, 0, 1) : 0;
}

// Radians added to his pitch on an upright screen: less sky at the line.
export const UPRIGHT_FRAME = { line: -0.12 };

// Half the width of what he sees in the pocket, in radians.
export function halfAcross(aspect) {
  const a = aspect > 0 ? aspect : 16 / 9;
  return Math.atan(Math.tan((lensFor(FOV.live, a) * DEG) / 2) * a);
}

// The point `far` yards along a man's route.
function alongRoute(p, far) {
  let x = p.x;
  let y = p.y;
  const pts = (p.route && p.route.pts) || [];
  for (let i = (p.route && p.route.idx) || 0; i < pts.length && far > 0; i++) {
    const d = Math.hypot(pts[i].x - x, pts[i].y - y);
    if (d >= far) return { x: x + ((pts[i].x - x) * far) / d, y: y + ((pts[i].y - y) * far) / d };
    far -= d;
    x = pts[i].x;
    y = pts[i].y;
  }
  return { x, y };
}

// Which way a snap opens (radians off downfield), from the play's own
// progression and nothing else. On an upright screen: the look that keeps the
// first read and the most of the others in view (`was`, the look it had a
// moment ago, holds it steady). On a wide one only a run-pass option or a
// screen to one side turns him, partway.
export function openingYaw(s, aspect, ahead = 7, was = null) {
  if (!s || !s.reads || !s.reads.length || !s.qb || s.noPass) return 0;
  const men = s.reads.map((r) => s.byId[r.id]).filter((p) => p && eligible(s, p));
  if (!men.length) return 0;
  const fromY = was == null ? Math.min(s.qb.y, s.los - 6.5) : Math.min(s.qb.y, s.los - 6);
  const bearing = (p) => {
    const q = alongRoute(p, ahead);
    return angleDiff(DOWNFIELD, Math.atan2(Math.max(fromY + 5, q.y) - fromY, q.x - s.qb.x));
  };
  const half = halfAcross(aspect);
  const a = bearing(men[0]);
  if (uprightness(aspect) > 0.5) {
    const all = men.map(bearing);
    const reach = half * 0.72;
    let want = a;
    let top = -1;
    for (const other of was == null ? all : [was, ...all]) {
      for (const c of [(a + other) / 2, a, other]) {
        if (Math.abs(c - a) > reach) continue;
        const held = all.reduce((t, v, i) => t + (Math.abs(v - c) <= reach ? 1 + (i < 2 ? 0.6 : 0) : 0), 0) - Math.abs(c) * 0.2 - (was == null ? 0 : Math.abs(c - was) * 1.5);
        if (held > top + 1e-6) {
          top = held;
          want = c;
        }
      }
    }
    return Math.abs(want) < 0.1 ? 0 : clamp(want, -1.1, 1.1);
  }
  const c = CONCEPTS[s.concept];
  const quick = (s.drop && s.drop.rpo) || (c && c.family === "screen");
  if (!quick) return 0;
  // Judged where they line up, or where a back's screen takes him.
  const all = men.map((p) => (Math.abs(p.x - s.qb.x) > 3 ? angleDiff(DOWNFIELD, Math.atan2(Math.max(fromY + 6, p.y + 2) - fromY, p.x - s.qb.x)) : bearing(p)));
  const widest = all.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0);
  if (Math.abs(widest) < half * 0.6 || !all.every((v) => Math.sign(v) === Math.sign(widest))) return 0;
  return clamp(widest * 0.45, -0.45, 0.45);
}

// Getting out of the pocket on an upright screen, his head comes round that way.
export const escapeYaw = (dir) => (dir ? -Math.sign(dir) * 0.55 : 0);

// ------------------------------------------------------------ after the whistle

// Whether a nearer body stands between the camera and the man with the ball.
export function carrierBlocked(s, cam) {
  const c = s && s.carrier && s.byId && s.byId[s.carrier];
  if (!c || c === s.qb) return false;
  const dx = c.x - cam.x;
  const dy = c.y - cam.y;
  const far = Math.hypot(dx, dy);
  if (far < 4) return false;
  for (const list of [s.offense, s.defense]) {
    for (const p of list) {
      if (p === c || p === s.qb) continue;
      const along = ((p.x - cam.x) * dx + (p.y - cam.y) * dy) / far;
      if (along < 1.3 || along > far - 2.5) continue;
      if (Math.abs((p.x - cam.x) * dy - (p.y - cam.y) * dx) / far < 0.45) return true;
    }
  }
  return false;
}

// Pressure from straight ahead is felt on both edges.
export const frontalRush = (view, bearing) => Math.abs(angleDiff(view.yaw, bearing)) < 0.35;

// A thrown ball is drawn half again its size so it can be followed. It grows
// into that over the first part of its flight and is true size again as it arrives.
export function flightScale(s, ahead = 0) {
  const b = s && s.ball;
  if (!b || b.state !== "air") return 1;
  if (!(b.T > 0) || !Number.isFinite(b.releaseT)) return 1.5;
  const t = s.t + ahead - b.releaseT;
  const ramp = Math.min(0.25, b.T / 3);
  return 1 + 0.5 * smooth(t / ramp) * smooth((b.T - t) / ramp);
}
