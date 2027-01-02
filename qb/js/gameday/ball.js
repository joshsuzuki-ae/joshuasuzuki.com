import * as THREE from "./vendor/three.module.min.js";
import { GRAVITY } from "../sim/field.js";
import { FORMATIONS, CONCEPTS } from "../sim/offense.js";
import { SNAP, onNewClock } from "../sim/play-clock.js";
import { ballHeightAt } from "../sim/ball.js";
import { isFlip, deadBall, releaseLag, catchEased, catchBent, ballHolder } from "./motion.js";
import { FOOTBALL_LENGTH as LENGTH, SPIRALS, createFootball, createHandover, ballistic, drawnPath, spiralPose, spiralNose, spun, spinRate, spinSign, smearFor, pose as poseOf, blendPose, endToward, flipped, braked, angleAbout, angleBetween, carry, restLace, turn, unit, sub, mix, length } from "../../gfx/football/index.js";
import { HELD } from "../../gfx/football/ball-size.js";

// The football in the Gameday world. This file reads the play (where the
// ball is, whose hands have it, how it was thrown) and hands that to the
// self-contained football in gfx/football/, which owns its look, its
// spiral, the handoffs between hand and air, and its trail.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);
const ease = (t) => smooth(clamp(t, 0, 1));

// The snap from the center's hands to the quarterback's: a shotgun snap flies
// back over a short third of a second, pistol a beat quicker, under center a
// brief upward exchange into the hands right behind him.
export const SNAP_TIME = { gun: 0.3, pistol: 0.25, center: 0.14 };
const BALL_GROUND_Z = 0.11;
const BALL_SET_Z = 0.15;

function plannedSnap(state) {
  if (!state || state.physics !== undefined || !state.dropKey || !state.formDef) return 0;
  if (!onNewClock(state.dropKey, state.playDef || CONCEPTS[state.concept])) return 0;
  return (SNAP[state.formDef.qb] || SNAP.gun).flight;
}

export function snapDuration(state) {
  const qb = state && state.formation && FORMATIONS[state.formation] ? FORMATIONS[state.formation].qb : null;
  const T = qb && SNAP_TIME[qb] ? SNAP_TIME[qb] : state && state.qb && Number.isFinite(state.los) && state.qb.y > state.los - 2.2 ? SNAP_TIME.center : SNAP_TIME.gun;
  // A snap that times its own flight. Under center it stays within
  // SNAP_TIME.center, which is how callers tell that exchange apart.
  // (Before the snap there is no clock yet: callers that read it then get
  // the flight the snap will have.)
  const c = state && state.clock, own = c ? c.snap : plannedSnap(state);
  if (!(own > 0)) return T;
  return T <= SNAP_TIME.center ? Math.min(own, SNAP_TIME.center) : Math.max(own, SNAP_TIME.pistol);
}

// Where the ball rests on the turf before the snap: spotted at the line while
// the team huddles or walks up, then under the center's hands once he is set.
export function centerSpot(state, center, huddle = false) {
  if (!huddle && center && center.hands && center.hands[0] && center.hands[1]) {
    const mx = (center.hands[0][0] + center.hands[1][0]) * 0.5;
    const my = (center.hands[0][1] + center.hands[1][1]) * 0.5;
    if (Math.hypot(mx - state.ballX, my - state.los) < 0.7) {
      // Keep the spotted ball centered over the hash rather than drifting left
      // toward the center's off-hand resting on his thigh.
      const x = clamp(mx, state.ballX - 0.05, state.ballX + 0.05);
      return { x, y: my, z: BALL_SET_Z, spotted: false };
    }
  }
  return { x: state.ballX, y: state.los, z: BALL_GROUND_Z, spotted: true };
}

// Pure geometry of the ball before the snap and during the snap flight.
// Returns null once the snap has reached the quarterback's hands (or when the
// ball is already thrown, handed off, carried by someone else, or dead).
export function snapBall(state, from, to, lead = 0, { huddle = false, qbHeld = true } = {}) {
  if (!state || !state.ball) return null;
  const T = snapDuration(state);
  const under = T <= SNAP_TIME.center;
  const unsnappedDead = state.phase === "dead" && state.ball.state === "held" && ((state.result && state.result.kind === "delay") || (state.t || 0) <= 0);
  if (state.phase === "presnap" || unsnappedDead) {
    const p = unsnappedDead
      ? { x: from ? from.x : state.ballX, y: from ? from.y : state.los, z: BALL_GROUND_Z, spotted: true }
      : from || { x: state.ballX, y: state.los, z: huddle ? BALL_GROUND_Z : BALL_SET_Z, spotted: huddle };
    return { kind: p.spotted || huddle ? "spot" : "set", x: p.x, y: p.y, z: p.z, k: 0, el: 0, T, under };
  }
  if (state.phase === "live" && state.ball.state === "held" && !state.carrier && qbHeld && to) {
    const el = Math.max(0, (state.t || 0) + lead);
    if (el < T) {
      const sx = from ? from.x : state.ballX;
      const sy = from ? from.y : state.los - 0.055;
      const sz = from ? from.z : BALL_SET_Z;
      const k = el / T;
      const arc = under ? 0.08 : 0.24;
      // Shotgun/pistol snaps fly straight down the center line to the QB's
      // midline instead of curving sideways into the guard while the QB's
      // dropback pose swings his hands off center, easing into his catch hands
      // over the final fifth of the flight.
      const midX = !under && state.qb && Number.isFinite(state.qb.x) ? state.qb.x : to[0];
      const endBlend = under ? 1 : smooth(clamp((k - 0.78) / 0.22, 0, 1));
      const tx = midX + (to[0] - midX) * endBlend;
      const x = sx + (tx - sx) * k;
      const y = sy + (to[1] - sy) * k;
      const z = sz + (to[2] - sz) * k + arc * 4 * k * (1 - k);
      const vx = (tx - sx) / T;
      const vy = (to[1] - sy) / T;
      const vz = (to[2] - sz + arc * 4 * (1 - 2 * k)) / T;
      return { kind: "snap", x, y, z, vx, vy, vz, k, el, T, under };
    }
  }
  return null;
}

// Caught or handed off, the ball comes from where it was drawn into the
// hands over this long (seconds of the play), its size and angle with it.
const SETTLE = 0.16;
// Other changes of hands or attitude turn over this long.
const TURN = 0.14;
// Out of the hand it grows to its flying size over this long.
const GROW = 0.3;
// From the passer's own eyes: the distances (yards) over which it grows to
// full size.
const EYES_GROW = [1.2, 7];
// Further off its arc than this, the hand is not where it was thrown from.
const FARTHEST = 2.5;
// How quickly a carried ball follows the way its carrier faces (per second).
const FOLLOW = 16;
const FLIP = { ...SPIRALS.lob, spin: 2.2, drift: 0, lag: 0, cone: 0.08 };
const UP = [0, 0, 1];
// The share of its flying size an oversized ball is drawn at in the hands,
// nearer the size of the quarterback's hands.
function cutShare(scale, carried) {
  if (carried) return 0.72;
  return 0.72 - 0.07 * clamp((scale - 1.2) / 0.5, 0, 1);
}
// The share of its flying size a held ball is drawn at from outside: never
// below its true size beside the players.
export function heldShare(scale, carried = false) {
  return Math.max(cutShare(scale, carried), HELD / scale);
}

// `path` moved over by `by` [x, y] as it reaches its end.
function bentPath(path, lag, by) {
  const span = Math.max(1e-6, path.T - lag);
  return {
    T: path.T,
    at(t) {
      const p = path.at(t);
      const k = clamp((t - lag) / span, 0, 1);
      return [p[0] + by[0] * k, p[1] + by[1] * k, p[2]];
    },
    vel(t) {
      const v = path.vel(t);
      return [v[0] + by[0] / span, v[1] + by[1] / span, v[2]];
    },
  };
}

// `material(opts)` makes a lit material that takes part in the vision fog.
export function createBall(material) {
  // (Striped half way round, as this ball always was, so the turn reads
  // from the broadcast camera.)
  const football = createFootball(THREE, { material, stripes: true, fill: 0.2, rim: 0.4 });
  const { group } = football;
  const glide = createHandover();
  const last = { on: false, state: "", key: "", who: null, play: null, clock: 0, tailT: 0, at: [0, 0, 0], size: 0, pose: poseOf([0, 1, 0], UP), rate: 0, smear: 0, end: null, inEyes: false };
  let now = 0; // seconds of play drawn, never running back
  let facingNow = null;
  let grip = 0; // how far round its axis a caught ball came to rest
  // The throw being drawn.
  let shot = null;
  let fromEyes = false;
  let heldSize = 0;
  const tailWrap = { ball: null, result: { why: "" }, t: 0 };

  const arcOf = (b) => ballistic({ from: [b.from.x, b.from.y, ballHeightAt(b, 0)], to: [b.target.x, b.target.y, ballHeightAt(b, b.T)], T: b.T, vz0: b.vz0, g: GRAVITY });

  const heldPose = (f, inEyes, carried) => {
    const c = Math.cos(f);
    const s = Math.sin(f);
    if (inEyes) return poseOf([c * 0.68 - s * 0.56, s * 0.68 + c * 0.56, 0.42], [-c * 0.3 + s * 0.5, -s * 0.3 - c * 0.5, 1]);
    // In the pocket it stands up by the shoulder; carried, it tucks along
    // the forearm. Either way the laces face out to the throwing side.
    const rise = carried ? 0.62 : 0.95;
    return poseOf([c, s, rise], [s * 0.8 - c * 0.6, -c * 0.8 - s * 0.6, 0.6]);
  };

  return {
    group,
    // state: the sim state; held: [x, y, z] of the ball in a carrier's hands
    // (or null); scale: how far beyond true size it is drawn; lead: seconds
    // past the simulation's last tick to draw it at; deadFor: seconds since
    // the whistle, for a ball that fell incomplete; hand: [x, y, z] of the
    // hand that threw it, while it is in the air (it leaves that hand a
    // moment after the simulation releases it: see releaseLag); snap: optional
    // { from, huddle, qbHeld, inEyes } so the ball sits at the line under the
    // center's hands before the snap and flies back to the quarterback on it.
    update(state, held, scale, camera, facing, lead = 0, deadFor = 0, hand = null, snap = null) {
      const b = state.ball;
      let at = null;
      let size = LENGTH * scale;
      let pose = null;
      let key = "";
      let rate = 0;
      let flying = false;
      let down = null;
      let trail = null;
      const tail = state.incompleteTail || null;
      let tailSince = 0;
      const inEyes = !!(snap && snap.inEyes);
      // In the hands seen from his own helmet (helmet-hold.js).
      const hold = (snap && snap.hold) || null;
      const clock = (state.t || 0) + (state.phase === "dead" ? (snap && snap.replay ? lead : deadFor || 0) : lead);
      const play = state.offense || state;
      const fresh = !last.on || last.play !== play || clock < last.clock - 1e-4 || clock - last.clock > 0.25 || state.phase === "presnap";
      const tailT = tail && tail.active ? Math.max(0, tail.elapsed + lead) : 0;
      const dt = fresh ? 0 : Math.max(0, clock - last.clock, tailT - last.tailT < 0.25 ? tailT - last.tailT : 0);
      now += dt;
      if (fresh) {
        glide.cancel();
        facingNow = null;
        grip = 0;
        // (A stalled frame partway through a throw keeps that throw's path.)
        if (!(last.on && last.play === play && clock >= last.clock && shot && shot.path && state.phase === "live")) shot = null;
      }
      if (b.state !== "air") {
        if (b.state === "held") fromEyes = inEyes;
      } else if (last.play !== play || state.phase === "presnap") fromEyes = false;
      // (A cut to another camera between the hold and the throw.)
      const eyesThrow = fromEyes && !!b.from && Math.hypot(camera.position.x - b.from.x, camera.position.y - b.from.y) < 4;
      const sn = snap ? snapBall(state, snap.from, held, lead, { huddle: !!snap.huddle, qbHeld: snap.qbHeld !== false }) : null;
      // A flip (the shovel) is pushed from the hip, not thrown: a lazy turn
      // and no trail behind it.
      const flip = b.state === "air" && isFlip(state);
      // (In a hand an oversized ball is drawn smaller than in the air.)
      const heldK = inEyes ? 0.6 : heldShare(scale, b.state === "carried");
      const who = !sn && b.state !== "dead" && b.state !== "air" ? (state.byId ? ballHolder(state) : null) : null;
      const whoId = who ? who.id : null;
      let entry = null; // how to come into this stage from the last
      let over = null; // the hold it is partway into

      if (sn) {
        at = [sn.x, sn.y, sn.z];
        key = sn.kind;
        const setPose = poseOf([0, 0.94, -0.34], UP);
        if (sn.kind === "spot") pose = poseOf([0, 1, 0], UP);
        else if (sn.kind === "set") pose = setPose;
        else {
          // A snap goes back with the end that was behind leading, so the
          // ball need not swap ends as it leaves the center.
          const path = unit([-sn.vx, -sn.vy, -sn.vz], [0, 1, 0]);
          size *= 1 - (1 - heldK) * ease((sn.k - 0.6) / 0.4);
          if (sn.under) pose = blendPose(setPose, poseOf(path, UP), ease(sn.k));
          else {
            const n0 = spiralNose(SPIRALS.snap, path, sn.el, sn.T);
            const lifted = blendPose(setPose, { nose: n0, lace: restLace(n0) }, ease(sn.el / 0.12));
            pose = { nose: lifted.nose, lace: turn(lifted.lace, lifted.nose, spinSign() * spun(SPIRALS.snap, sn.el)) };
            rate = spinSign() * spinRate(SPIRALS.snap, sn.el);
          }
          if (hold && sn.under) {
            at = hold.at;
            size = hold.size;
            pose = hold.pose;
          } else if (hold) {
            // It comes into his hands at the size and angle they take it.
            size = LENGTH * scale + (hold.size - LENGTH * scale) * ease((sn.k - 0.5) / 0.5);
            const round = hold.turn && hold.turn.snap(at, hold.at, sn.k);
            if (round) { at = round.at; pose = round.pose(pose); }
            const settle = ease((sn.k - 0.6) / 0.4);
            if (settle > 0) {
              pose = blendPose(pose, hold.pose, settle);
              rate *= 1 - settle;
            }
          }
        }
      } else if (b.state === "dead") {
        const src = tail ? tailWrap : state;
        if (tail) {
          tailSince = tail.active
            ? Math.max(0, tail.elapsed + lead)
            : snap && snap.replay
              ? Math.max(0, (state.t ?? tail.missTapeT) + lead - tail.missTapeT)
              : tail.duration + Math.max(0, deadFor);
          tailWrap.ball = tail;
          tailWrap.result.why = tail.why || "";
          tailWrap.t = tail.missT;
          down = deadBall(tailWrap, tailSince);
          at = [down.x, down.y, Math.max(0.12, down.z)];
        } else {
          tailSince = deadFor;
          down = deadBall(state, deadFor);
          at = [down.x, down.y, down.z];
        }
        const same = shot && shot.id === b.releaseT && b.T;
        // (Thrown to a man drawn off his spot: from there back onto its fall.)
        if (same && shot.bent) {
          const keep = 1 - ease(tailSince / 0.4);
          at = [at[0] + shot.bent[0] * keep, at[1] + shot.bent[1] * keep, at[2]];
        }
        const arc = b.T && b.from && b.target ? (same ? shot.arc : arcOf(b)) : null;
        const hit = arc ? Math.min(src.t - b.releaseT, b.T) : 0;
        const lag = same ? shot.lag : releaseLag(b);
        const style = same ? shot.style : SPIRALS[b.type] || SPIRALS.bullet;
        const phase = same ? shot.phase : 0;
        const inFlight = (extra) => spiralPose(style, arc.vel(hit + extra), Math.max(0, hit - lag) + extra, b.T - lag, { phase });
        if (arc && !down.loose) {
          // Missed and still on its way down: nose first, as it flew.
          key = "fall";
          pose = inFlight(tailSince);
          rate = spinSign() * spinRate(style, hit - lag + tailSince);
          entry = { over: 0.12 };
        } else {
          key = "loose";
          const d = [Math.cos(down.dir), Math.sin(down.dir), 0];
          // (Off a hand, deadBall has it loose from the first instant.)
          const tumble = down.tumble;
          const touched = deadBall(src, 0).loose;
          let drop = 0;
          if (arc && !touched) {
            const vz = b.vz0 - GRAVITY * hit;
            drop = (vz + Math.sqrt(Math.max(0, vz * vz + 2 * GRAVITY * (Math.max(0.12, src.ball.z || 0) - 0.12)))) / GRAVITY;
          }
          const start = arc ? inFlight(drop) : poseOf(d, UP);
          const side = [-d[1], d[0], 0];
          // End over end, from the angle it came loose at, easing out of
          // that angle so it rests flat where deadBall settles it.
          const since = tumble / 9;
          const keep = 1 - ease(since / 0.35);
          const cameIn = Math.atan2(start.nose[2], Math.hypot(start.nose[0], start.nose[1]));
          const base = poseOf(turn(d, side, -cameIn * keep), UP);
          const rolled = turn(base.lace, base.nose, angleAbout(restLace(start.nose), start.lace, start.nose));
          pose = { nose: turn(base.nose, side, -tumble), lace: turn(rolled, side, -tumble) };
          entry = { over: 0.14 };
        }
      } else if (b.state === "air") {
        flying = !!b.T;
        if (!flying) {
          at = [b.x, b.y, Math.max(0.12, b.z || 0)];
          key = "air";
          pose = heldPose(Number.isFinite(facing) ? facing : Math.PI / 2, inEyes, false);
        } else {
          const since = clamp(state.t - b.releaseT + lead, 0, b.T);
          const lag = hand && !flip ? releaseLag(b) : 0;
          // Cut out of his helmet mid-throw: from here it flies as it
          // would have from his own hand.
          if (shot && shot.hold && shot.id === b.releaseT && !hold && !inEyes) {
            Object.assign(shot, { hold: false, late: null, t0: 0, s0: shot.own, grip: 0, gripAt: null, path: null, wind: lag > 0 && since < lag });
            heldSize = shot.s0;
            glide.cancel();
            if (hand && lag > 0 && since >= lag) {
              // (From where he stood as he let it go: he may have moved since.)
              const q = state.qb, was = shot.stood || q;
              const off = sub([hand[0] + (q ? was.x - q.x : 0), hand[1] + (q ? was.y - q.y : 0), hand[2] - 0.025], shot.arc.at(0));
              shot.path = drawnPath(shot.arc, { lag, offset: length(off) > 5 ? [0, 0, 0] : off, over: (b.T - lag) * 0.6 });
            }
          }
          if (hold && hold.rel && (!shot || shot.id !== b.releaseT)) {
            const arc = arcOf(b);
            const n = unit(arc.vel(0));
            shot = { id: b.releaseT, arc, lag, style: SPIRALS[b.type] || SPIRALS.bullet, from: hold.pose, t0: since, phase: angleAbout(restLace(n), carry(hold.end.lace, hold.end.nose, n), n), path: null, s0: hold.size, grip: since, gripAt: hold.at, seen: true, wind: lag > 0 && since < lag, hold: true, own: LENGTH * scale * 0.6 };
            // (Thrown straight out of the mesh, before these hands had it,
            // it comes over in step with the arms.)
            if (hold.w < 1 && !fresh && last.state === "held") shot.late = { from: { at: mix(hold.at, last.at, 1 / (1 - hold.w)), pose: endToward(last.pose, hold.pose.nose), size: last.size }, w: hold.w };
            heldSize = hold.size;
            fromEyes = true;
            glide.cancel();
          } else if (!shot || shot.id !== b.releaseT) {
            const arc = arcOf(b);
            const seen = !fresh && last.state === "held" && since < lag + 0.1;
            shot = { id: b.releaseT, arc, lag, style: flip ? FLIP : SPIRALS[b.type] || SPIRALS.bullet, from: seen ? last.pose : null, t0: seen ? since : 0, phase: 0, path: null, s0: seen ? last.size : !inEyes && heldK > cutShare(scale, false) ? LENGTH * HELD : LENGTH * scale * heldK, grip: since - dt, gripAt: seen ? last.at : null };
            shot.seen = seen;
            if (seen) {
              const n = unit(arc.vel(0));
              shot.from = endToward(shot.from, n);
              shot.phase = angleAbout(restLace(n), carry(shot.from.lace, shot.from.nose, n), n);
              shot.wind = lag > 0 && since < lag;
            }
            if (!seen) shot.path = drawnPath(arc, { lag });
            glide.cancel();
          }
          const gripAt = shot.hold && hold ? hold.at : hand ? [hand[0], hand[1], hand[2] - (inEyes ? 0.025 : 0)] : null;
          if (shot.hold && hold && hold.rel && !shot.path && since >= lag) {
            if (state.physics === 2 && state.qb) shot.stood = { x: state.qb.x, y: state.qb.y };
            shot.path = drawnPath(shot.arc, { lag, offset: sub(hold.rel, shot.arc.at(0)), over: (b.T - lag) * 0.6 });
            if (hold.turn) shot.path = hold.turn.path(shot.path, lag, hold.rel);
          } else if (shot.seen && !shot.path && since >= lag) {
            if (lag > 0) {
              // Let go where the hand was at the instant of release.
              const w = shot.gripAt && since > shot.grip ? clamp((lag - shot.grip) / (since - shot.grip), 0, 1) : 1;
              const off = sub(shot.gripAt ? mix(shot.gripAt, gripAt, w) : gripAt, shot.arc.at(0));
              const far = length(off);
              const keepOff = far > (eyesThrow ? 5 : FARTHEST) ? [0, 0, 0] : off;
              shot.path = drawnPath(shot.arc, { lag, offset: keepOff, over: (b.T - lag) * (eyesThrow ? 0.6 : 0.8) });
            } else shot.path = drawnPath(shot.arc);
          }
          const t = Math.max(0, since - lag);
          const span = b.T - lag;
          // (A pass to a man still going round the quarterback ends where
          // he is drawn.)
          const bent = !eyesThrow && !flip ? catchBent(state) : null;
          shot.bent = bent && shot.path ? [bent.dx, bent.dy] : null;
          const path = shot.bent ? bentPath(shot.path, lag, shot.bent) : shot.path;
          const v = path ? path.vel(since) : shot.arc.vel(0);
          pose = spiralPose(shot.style, v, t, span, { phase: shot.phase });
          key = "fly";
          rate = spinSign() * spinRate(shot.style, t);
          if (!path) {
            at = gripAt;
            shot.grip = since;
            shot.gripAt = gripAt;
            // Through the forward swing the nose comes round onto the line.
            pose = shot.hold && hold ? hold.pose : blendPose(shot.from, pose, ease((since - shot.t0) / Math.max(1e-3, lag - shot.t0)));
            if (shot.late && hold) {
              const k = clamp((hold.w - shot.late.w) / Math.max(1e-3, 1 - shot.late.w), 0, 1);
              at = mix(shot.late.from.at, at, hold.w);
              pose = blendPose(shot.late.from.pose, pose, k);
            }
          } else {
            const p = path.at(since);
            at = [p[0], p[1], Math.max(0.12, p[2])];
            if (!shot.wind || shot.hold) entry = { over: Math.min(TURN, 0.6 * span), place: lag <= 0 };
          }
          const s0 = shot.s0;
          // (An oversized ball starts smaller and takes longer over it. A
          // true-size one follows the size the game asks for as it flies.)
          const more = fromEyes ? 1 : (1 - cutShare(scale, false)) / 0.28;
          size = path ? s0 + (LENGTH * scale - s0) * ease(t / Math.min(GROW, 0.6 * span * more)) : s0;
          if ((eyesThrow || shot.hold) && hand && !flip && heldSize > 0) {
            // Near true size leaving his hand, growing as it gets away from him.
            const away = Math.hypot(at[0] - camera.position.x, at[1] - camera.position.y, at[2] - camera.position.z);
            const full = Math.max(heldSize, LENGTH * scale);
            size = heldSize + (full - heldSize) * ease((away - EYES_GROW[0]) / (EYES_GROW[1] - EYES_GROW[0]));
          }
          if (shot.late && !path && hold) size = shot.late.from.size + (size - shot.late.from.size) * clamp((hold.w - shot.late.w) / Math.max(1e-3, 1 - shot.late.w), 0, 1);
          if (path && !flip) trail = { path, since, t, style: shot.style, speed: length(v) };
        }
      } else if (held) {
        at = [held[0], held[1], held[2] - (inEyes ? 0.025 : 0)];
        // (The scene holds it off his hands while his body eases onto the
        // catch; it rides in them instead, and settles there below.)
        const carried = b.state === "carried";
        const eased = carried ? catchEased(state) : null;
        if (eased && eased.id === state.carrier) {
          at[0] += eased.dx;
          at[1] += eased.dy;
        }
        size *= heldK;
        key = `hold:${b.state}:${whoId || ""}`;
        const f = Number.isFinite(facing) ? facing : Math.PI / 2;
        if (facingNow === null || key !== last.key || inEyes) facingNow = f;
        else facingNow += Math.atan2(Math.sin(f - facingNow), Math.cos(f - facingNow)) * (1 - Math.exp(-FOLLOW * dt));
        pose = heldPose(facingNow, inEyes, carried);
        const changed = carried && (last.state === "air" || last.state === "held" || (last.who && last.who !== whoId));
        if (changed) {
          const from = (state.catchKind !== "int" && last.end) || last.at;
          entry = { over: clamp(length(sub(from, at)) / 6, SETTLE, 0.28), place: true, from };
        } else entry = { over: 0.2 };
        if (!fresh && key !== last.key) {
          // Caught spinning, it stops wherever the spin runs out.
          grip = 0;
          if (!inEyes && last.rate) {
            const came = endToward(last.pose, pose.nose);
            const coast = braked(came === last.pose ? last.rate : -last.rate, 1);
            grip = angleAbout(pose.lace, carry(came.lace, came.nose, pose.nose), pose.nose) + coast;
          }
        }
        if (inEyes) grip = 0;
        else if (grip) pose = { nose: pose.nose, lace: turn(pose.lace, pose.nose, grip) };
        if (hold && hold.w >= 1) {
          at = hold.at;
          size = hold.size;
          pose = hold.pose;
          if (last.key === "snap") entry = null;
        } else if (hold) {
          if (hold.own) at = [hold.own[0], hold.own[1], hold.own[2] - 0.025];
          over = hold;
        }
      }
      const deadInEyes = inEyes && state.phase === "dead" && state.result && (state.result.kind === "sack" || state.result.kind === "scramble");
      const hide = !at || (deadInEyes && !(hold && hold.lower)) || (b.state === "dead" && state.result && state.result.kind !== "incomplete");
      group.visible = !hide;
      if (hide) {
        last.on = false;
        glide.cancel();
        shot = null;
        return null;
      }

      let shown = { at, pose, size };
      if (!fresh && key !== last.key) {
        glide.cancel();
        if (entry) {
          const from = { at: entry.from || last.at, pose: last.pose, size: last.size };
          glide.start(now, from, shown, { over: entry.over, rate: last.rate, place: !!entry.place });
        }
      } else if (!fresh && key.startsWith("hold:") && inEyes !== last.inEyes && hold && hold.w >= 1) {
        // (Cut back into his eyes, it is in his grip at once.)
        glide.cancel();
      } else if (!fresh && key.startsWith("hold:") && inEyes !== last.inEyes && angleBetween(pose.nose, endToward(last.pose, pose.nose).nose) > 0.2) {
        // (Cut into or out of his eyes.)
        glide.start(now, last, shown, { over: TURN, place: false });
      }
      shown = glide.apply(now, shown);
      if (over) {
        // (His own arms hold it nose up and these hold it tail up: the
        // same end stays on top all the way over.)
        shown = { at: mix(shown.at, over.at, over.w), size: shown.size + (over.size - shown.size) * over.w, pose: blendPose(flipped(shown.pose), over.pose, over.w) };
      }

      if (!flying && inEyes) heldSize = shown.size;
      // (Blur holds still with the play on a held frame.)
      let smear = rate ? smearFor(rate, dt > 1e-5 ? dt : last.dt || 1 / 60) : 0;
      if (rate && dt > 1e-5 && last.smear && key === last.key) smear = last.smear + (smear - last.smear) * 0.5;
      football.show({ at: shown.at, pose: shown.pose, size: shown.size, smear });
      if (trail && !glide.active) {
        const { path, since, t, style, speed } = trail;
        const S = shown.size;
        // Its head starts inside the tail of the ball.
        const inside = (0.2 * S) / Math.max(speed, 1);
        const back = Math.min(style.trail, 2.6 / Math.max(speed, 1), t - inside);
        const alpha = style.alpha * ease(t / 0.16) * ease((path.T - since) / 0.1);
        if (back > 0.005) football.trail({ at: (k) => path.at(since - inside - back * (1 - k)), size: S, camera, alpha, tint: style.tint });
      }

      Object.assign(last, { on: true, state: b.state, key, who: whoId, play, clock, tailT, at: shown.at, size: shown.size, pose: shown.pose, rate, smear, inEyes, dt: dt > 1e-5 ? dt : last.dt });
      // (Where a flight ends, for the catch that follows it.)
      last.end = null;
      if (flying && b.T - (state.t - b.releaseT) < 0.1) {
        last.end = [b.target.x, b.target.y, Math.max(0.12, ballHeightAt(b, b.T))];
        if (shot && shot.bent) {
          last.end[0] += shot.bent[0];
          last.end[1] += shot.bent[1];
        }
      }
      return { x: shown.at[0], y: shown.at[1], z: shown.at[2], flying, snapping: !!(sn && sn.kind === "snap") };
    },
  };
}
