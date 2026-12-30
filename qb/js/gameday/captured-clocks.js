// What captured.js's joints() carries from one frame to the next for a
// player on his feet with nobody and no ball to mind, without making his
// joints. captured-later.js uses it while those joints wait. Each sum here
// is the one joints() does, in the same order: a change to how joints()
// picks a key or moves r.sp, r.ph, r.gait or r.fade belongs here too.
import { hypot2 } from "./legacy-math.js";
import { cycleAt } from "./player-steps.js";
import { onPlayClock, playLead } from "./motion.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const riseBase = (k) => k === "pose" || k === "held" || k === "still" || k === "free";
const riseGait = (k) => (k.startsWith("held:") || k.startsWith("still:") || k.startsWith("free:")) && !k.endsWith(":catch");
const baseTag = (k) => (k.startsWith("held") ? 1 : k.startsWith("free") ? 2 : k.startsWith("still") ? 3 : 0);

// "free:fwd" and the like, made once.
const KEYS = {};
for (const b of ["held", "still", "free"]) {
  KEYS[b] = {};
  for (const g of ["fwd", "back", "backLow", "side", "sideOther"]) KEYS[b][g] = `${b}:${g}`;
}
export const keyOf = (base, g) => KEYS[base][g] || `${base}:${g}`;

// K: captured.js's constants.
export function createClocks(clips, K) {
  const { REACTS, CHEERS, SHIFTS, FIXED, HELD, STILL, CLOSE, TRENCH_MEN, ARM_BY, STOPS, COASTS, BANKS, BOW, BOWS, THREE_RISE, SLIVER, CADENCE, BLEND, TAKE_CROSS, TAKE_SWITCH, QUICK, TURNS_TO } = K;
  const stride = (c) => c.speed * c.seconds;
  const jog = stride(clips.jog), run = stride(clips.run), walk = stride(clips.walk), push = stride(clips.push);
  const out = { dt: 0.5, clean: false, face: 0.5, cf: 0.5, sf: 0.5 };

  // Moves r on by one frame. Returns { dt, clean, face, cf, sf }; clean:
  // no fade carries into this frame.
  return function clocks(r, it, ctx, now, scale) {
    const p = it.p, pose = it.pose, state = ctx.state, phase = state.phase;
    const clocked = onPlayClock(ctx);
    const dt = !clocked ? clamp(now - r.t, 0, 0.1) : phase === "dead" ? 0 : clamp(ctx.playDt, 0, 0.1);
    const ahead = playLead(ctx);
    r.clock += dt;
    r.seen = ctx.replay && !ctx.huddle && phase !== "presnap" ? state.t + ahead : undefined;
    const moved = hypot2(it.x - r.x, it.y - r.y);
    r.t = now; r.x = it.x; r.y = it.y;
    r.ends = null; r.slid = null;
    const whistled = phase === "dead" && !ctx.replay;
    const after = whistled ? Math.max(0, 1 - (ctx.deadFor || 0) * 2.2) : 1;
    const vx = it.v ? it.v[0] : it.joltV ? it.joltV[0] : (p.vx || 0) * after;
    const vy = it.v ? it.v[1] : it.joltV ? it.joltV[1] : (p.vy || 0) * after;
    const speed = hypot2(vx, vy);
    r.sp = Math.max(r.sp + (speed - r.sp) * (1 - Math.exp(-dt * 12)), whistled ? r.sp - STOPS * dt : 0);
    const sp = r.sp;
    const face = (pose.face ?? p.facing) + (it.bend || 0);
    const cf = Math.cos(face), sf = Math.sin(face);
    const kind = pose.kind;
    let key = "pose", stepped = false, restep = false, hand = 0, w = 0;
    const strode = r.stepped;
    r.stepped = "";
    r.coast = !whistled ? 1 : Math.max(0, r.coast - dt / COASTS);
    r.stood = null; r.vel = null; r.over0 = 0;

    if (REACTS[kind] || CHEERS[kind]) key = kind;
    else if (SHIFTS[kind] && phase === "presnap") {
      r.idle += dt;
      r.steps += ((pose.steps ? 1 : 0) - r.steps) * (1 - Math.exp(-dt * 14));
      key = "ready";
    } else if (!FIXED[kind] && (phase !== "presnap" || sp > 0.6)) {
      const held = !!HELD[kind], close = !!CLOSE[kind];
      const wantHold = held && (kind !== "rush" || pose.rise < 1) ? 1 : 0;
      if (kind === "rush") {
        if (r.hold === null) { r.hold = wantHold; r.holdV = 0; }
        else if (dt > 0) {
          const wH = 12, ew = Math.exp(-wH * dt), d = r.hold - wantHold, t = r.holdV + wH * d;
          r.hold = clamp(wantHold + (d + t * dt) * ew, 0, 1);
          r.holdV = (r.holdV - wH * t * dt) * ew;
        }
      } else { r.hold = wantHold; r.holdV = 0; }
      key = held ? "held" : STILL[kind] ? "still" : "free";
      if (STILL[kind]) r.idle += dt;
      w = close || pose.walks ? smooth(0.25, 0.9, sp) : smooth(0.5, 1.5, sp);
      if (w > 0) {
        const dF = speed > 0.3 ? (vx * cf + vy * sf) / speed : 1;
        const dR = speed > 0.3 ? (vx * sf - vy * cf) / speed : 0;
        let g = r.gait;
        if (speed > 0.3 || !g) {
          const was = r.gait, side = was.startsWith("side"), ks = side ? 0.12 : 0;
          if (Math.abs(dR) > 0.72 - ks && dF > -0.5 - ks) g = dR > 0 === clips.side.dirR > 0 ? "side" : "sideOther";
          else if (dF < -0.35 + (was.startsWith("fwd") ? 0.12 : 0) - (was.startsWith("back") ? 0.12 : 0)) g = p.side === "D" ? "backLow" : "back";
          else g = "fwd";
          if (g.startsWith("side") && side && Math.abs(dR) < 0.9) g = was;
        }
        r.gait = g;
        key = keyOf(key, g);
        const own = !close && !pose.walks && !TRENCH_MEN[p.pos] && phase !== "presnap" && (!whistled || (r.coast > 0 && g === "fwd" && strode === g));
        if (own && speed > 0.3) {
          let ang = Math.atan2(-dR, dF);
          if (it.bendV && !it.v) ang += clamp(angleDiff(Math.atan2(vy + it.bendV[1], vx + it.bendV[0]), Math.atan2(vy, vx)), -0.5, 0.5) * smooth(1, 3, speed);
          r.way = r.wayOf !== g ? ang : r.way + angleDiff(ang, r.way) * (1 - Math.exp(-dt * 14));
        }
        r.stepped = r.wayOf = own ? g : "";
        if (g !== "fwd" && own) {
          const k = scale * it.build.h;
          r.ph += moved / k / cycleAt(g === "backLow" ? "pedal" : g === "back" ? "back" : "side", sp / k);
          stepped = true;
        } else if (g !== "fwd") {
          r.ph += moved / scale / Math.max(stride(clips[g]), sp / CADENCE);
          if (r.onSteps) restep = true;
        } else {
          const wantFast = smooth(3.4, 6.6, sp);
          r.fast = r.fast === null || !close || wantFast >= r.fast ? wantFast : Math.max(wantFast, r.fast - 5 * dt);
          const slow = close ? 0 : 1 - smooth(1.5, 2.8, sp);
          const len = jog + (run - jog) * wantFast + (walk - jog) * slow;
          r.drive += (0 - r.drive) * (1 - Math.exp(-dt * 8));
          const drive = r.drive * (1 - smooth(1.8, 3.2, sp));
          const by = own ? scale + (scale * it.build.h - scale) * (whistled ? smooth(0, 1, r.coast) : 1) : scale;
          r.ph += moved / by / (drive > 0.5 ? Math.max(push, sp / CADENCE) : len);
        }
        const bank = own && g === "fwd" && !held ? clamp((pose.roll || 0) * BANKS, -0.22, 0.22) : 0;
        if (bank !== r.bank) r.bank += (bank - r.bank) * (1 - Math.exp(-dt * 10));
      }
      if (pose.reach > ARM_BY[0] && !held) hand = smooth(ARM_BY[0], ARM_BY[1], pose.reach);
    }

    r.bow += ((pose.low ? BOW * (1 - smooth(BOWS[0], BOWS[1], sp)) : 0) - r.bow) * (1 - Math.exp(-dt * 5));
    if (kind === "three") r.fromThree = 1;
    else if (r.fromThree <= 0) r.fromThree = 0;
    else r.fromThree = Math.max(0, r.fromThree - (ctx.playDt !== undefined ? Math.max(0, ctx.playDt) : dt) / THREE_RISE);
    r.onSteps = stepped;
    r.dropped = null;
    const was = r.key;
    if (restep && key === was) { r.cross = false; r.fade = 0; r.over = BLEND; }
    if (key !== was) {
      const sameBase = baseTag(was) > 0 && baseTag(was) === baseTag(key);
      const nearZeroW = sameBase && ((riseBase(was) && riseGait(key) && w < 0.1) || (riseGait(was) && riseBase(key) && r.w < 0.1));
      const snapSmooth = pose.rise < 1 && ((riseBase(was) && riseBase(key)) || (riseBase(was) && riseGait(key) && w < 0.15) || (riseGait(was) && riseBase(key) && r.w < 0.15));
      const riseLegsOnly = pose.rise < 0.5 && was.startsWith("held:") && key.startsWith("held:") && !was.endsWith(":catch");
      if (!snapSmooth && !nearZeroW) {
        const gaitSwap = pose.rise >= 1 && (riseBase(was) || riseGait(was)) && (riseBase(key) || riseGait(key)) && !riseLegsOnly && hand <= 0;
        r.cross = gaitSwap; r.fade = 0;
        if (gaitSwap) r.over = sameBase && was !== "free:backLow" && key !== "free:backLow" ? TAKE_CROSS : TAKE_SWITCH;
        else r.over = p.side === "D" && riseLegsOnly ? QUICK : REACTS[key] || REACTS[was] || CHEERS[key] || CHEERS[was] ? TURNS_TO : BLEND;
      }
      r.key = key;
    }
    r.w = w;
    out.clean = r.fade >= 1;
    if (!clocked || dt > 0) {
      if (r.hasPrev && r.took > 0 && dt < r.usual * SLIVER && r.took < r.usual * 1.5) r.took += dt;
      else { r.hasPrev = true; r.took = dt; }
      r.usual = Math.max(dt, r.usual * 0.7);
    }
    if (r.fade < 1) r.fade = Math.min(1, r.fade + dt / r.over);
    r.fought = null;
    const F = r.fight;
    if (F) {
      // stepFight() for a man out of any fight.
      const e = Math.exp(-dt * 14);
      F.chop *= e; F.weight *= e;
      F.drove += (0.2 - F.drove) * (1 - Math.exp(-dt * 5));
      F.t = state.t + ahead; F.on = 0; F.over = null; F.waits = 0; F.from = null;
      F.stands += ((F.rush ? 1 : 0) - F.stands) * (1 - Math.exp(-dt * 10));
    }
    out.dt = dt; out.face = face; out.cf = cf; out.sf = sf;
    return out;
  };
}
