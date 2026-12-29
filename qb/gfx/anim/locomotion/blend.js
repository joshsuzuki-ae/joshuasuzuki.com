// Blend-space locomotion: four phase-synced speed ladders, one per travel
// direction, and a state machine that splices in captured starts, stops,
// cuts and backpedal turns.
import { clamp, smooth, wrap, damp, spring, qnlerp } from "./math.js";
import { sample, clipSpeed, channel, phaseAt, leftFootBack } from "./library.js";
import { makePose, makeFK, forwardLegs, UPPER, NB } from "./rig.js";
import { cutTo, idleFor, predict, rand } from "./animator.js";

const probe = { pose: makePose(), fk: makeFK() };
const H = Math.PI / 2, SECTORS = [0, H, -H, Math.PI], NAMES = ["run", "shuffle", "shuffle", "backpedal"];
const ph01 = (p) => p - Math.floor(p);
const phDist = (p, q) => Math.abs(ph01(p - q + 0.5) - 0.5);

function sectorFor(rel, v, cur) {
  const r = Math.abs(rel), side = rel > 0 ? 1 : 2;
  if (v > 5 && r < 2.2) return 0; // too fast to shuffle: open the hips and run
  if (cur === 0 && r < (v > 4.5 ? 2.4 : 1.05)) return 0;
  if (cur === 3 && r > 2.05) return 3;
  if (cur === side && r > 0.75 && r < 2.35) return side;
  return r < 0.9 ? 0 : r > 2.2 ? 3 : side;
}

function blendPose(o, b, legs, upper) {
  for (let i = 1; i < NB - 1; i++) { const k = UPPER[i] ? upper : i < 12 ? (legs + upper) / 2 : legs; qnlerp(o.q, i * 4, o.q, i * 4, b.q, i * 4, k); }
  for (let m = 0; m < 3; m++) o.p[m] += (b.p[m] - o.p[m]) * legs;
  for (let m = 0; m < 2; m++) o.c[m] += (b.c[m] - o.c[m]) * legs;
}

export function createBlend(a) {
  const L = a.lib, N = L.byName, opt = a.opt;
  const ladders = [["walk", "trot", "jog", "run", "run_fast", opt.alt ? "sprint_alt" : "sprint"], ["shuffle_l_slow", "shuffle_l"], ["shuffle_r_slow", "shuffle_r"], ["walk_back", "backpedal_slow", "backpedal"]]
    .map((n) => n.map((k) => N[k]));
  const kick = [N.kick_slide];
  const SH = {};
  for (const t of ["start", "stop", "cut", "turn"]) SH[t] = L.clips.filter((c) => c.use && c.type === t);
  for (const c of SH.cut) {
    c.yaw ??= channel(L, c, c.mid + 0.4, 7) - channel(L, c, c.mid - 0.4, 7);
    for (let t = c.mid - 0.3; t < c.mid + 0.7; t += 0.05) phaseAt(L, c, t);
  }
  const mixPose = makePose(), f1 = new Float64Array(3), f2 = new Float64Array(3), sp = { x: 0, v: 0 };
  const st = {};
  let c0, c1, w;

  function reset() {
    Object.assign(st, { mode: "", sector: 0, phase: rand(a), t: 0, c: null, age: 0, cool: 0, rate: 1, drive: 0, end: 0, idle: null, top: 0, sinceBack: 9, wait: 0, kick: false, mix: 0, freq: 1, nominal: 1, cut: 0 });
    st.family = SH.start[Math.floor(rand(a) * SH.start.length)].name.replace("~", "");
  }
  const relOf = () => Math.atan2(a.lvx, a.lvz);

  function ladder(v) {
    const lad = st.kick ? kick : ladders[st.sector];
    let i = 0;
    while (i < lad.length - 2 && v > lad[i + 1].speed) i++;
    c0 = lad[i]; c1 = lad[Math.min(i + 1, lad.length - 1)];
    w = c0 === c1 ? 0 : clamp((v - c0.speed) / (c1.speed - c0.speed), 0, 1);
  }
  function evalNow(out, back) {
    if (st.mode === "idle") return sample(L, st.idle, a.time - back, out);
    if (st.mode !== "loco") {
      sample(L, st.c, st.t - back * st.rate, out);
      if (st.mix > 0.01) {
        // Keep the legs matched to the ground speed underneath the captured move.
        const ph = ph01(st.phase - back * st.freq);
        sample(L, c0, ph * c0.dur, mixPose);
        if (w > 0.002) sample(L, c1, ph * c1.dur, mixPose, w);
        blendPose(out, mixPose, st.mix, st.mix * 0.5);
      }
      return out;
    }
    const ph = ph01(st.phase - back * st.freq);
    sample(L, c0, ph * c0.dur, out);
    if (w > 0.002) sample(L, c1, ph * c1.dur, out, w);
    if (st.drive > 0.01 && st.sector === 0) sample(L, N.drive, ph * N.drive.dur, out, st.drive);
    return out;
  }
  function loco(dt) {
    const v = dt ? spring(sp, a.speed, 0.025, dt) : sp.x;
    // Driving acceleration pulls in a lower, harder stride.
    const want = st.sector === 0 ? smooth(3.5, 8, a.along) * smooth(1.8, 3, v) * (1 - smooth(6, 8.5, v)) * 0.7 : 0;
    st.drive += (want - st.drive) * damp(0.1, dt);
    ladder(v);
    const dur = c0.dur + (c1.dur - c0.dur) * w, dist = c0.speed * c0.dur * (1 - w) + c1.speed * c1.dur * w;
    const ratio = Math.max(v, 0.05) / (dist / dur);
    // Split any mismatch between cadence and stride length.
    st.freq = clamp(Math.pow(ratio, 0.55), 0.65, 1.28) / dur;
    st.nominal = st.freq * dist;
    st.phase = ph01(st.phase + st.freq * dt);
  }
  function enter(mode, half) { st.mode = mode; st.age = 0; st.cut = half; st.wait = 0; }
  function toIdle(idle, half) { st.idle = idle; enter("idle", half); }
  function toLoco(half, ph = st.phase, sector = sectorFor(relOf(), a.speed, -1)) {
    st.sector = sector; st.kick = sector === 3 && !!(a.flags & 1); st.phase = ph01(ph); sp.x = a.speed; sp.v = 0;
    loco(0); enter("loco", half);
  }
  function shot(mode, c, t, end, rate, half = 0.1) { st.c = c; st.t = t; st.end = Math.min(end, c.dur - 0.02); st.rate = rate; st.mix = mode === "cut" ? 0.55 + 0.25 * smooth(4.5, 8, a.speed) : 0; enter(mode, half); }
  function timeAtSpeed(c, v, from, to) {
    let best = from, e = 1e9;
    for (let t = from; t <= to; t += 0.025) { const d = Math.abs(clipSpeed(L, c, t) - v); if (d < e) { e = d; best = t; } }
    return best;
  }
  const clipRel = (c, t) => Math.atan2(channel(L, c, t, 8), channel(L, c, t, 9));
  function timeAtAngle(c, rel, to) {
    let best = 0, e = 1e9;
    for (let t = 0; t <= to; t += 0.025) { const d = Math.abs(wrap(clipRel(c, t) - rel)); if (d < e) { e = d; best = t; } }
    return best;
  }
  // Speed and direction of travel a little ahead.
  const look = { v: 0, swing: 0 };
  function foresee(span) {
    predict(a, span, f2); predict(a, span - 0.1, f1);
    const dx = f2[0] - f1[0], dy = f2[1] - f1[1];
    look.v = (Math.hypot(dx, dy) * 10) / a.scale;
    look.swing = look.v > 0.8 ? wrap(Math.atan2(dy, dx) - Math.atan2(a.vy, a.vx)) : 0;
    return look;
  }

  function tryShot(v) {
    foresee(0.4);
    if (st.sector !== 0) {
      if (st.sinceBack > 0.5 || v < 1.5) return false;
      // How far the hips will have opened toward the direction of travel.
      const dir = Math.atan2(a.vy, a.vx), now = wrap(dir - a.faceGoal);
      const soon = wrap(dir - (a.ahead ? f2[2] : a.faceGoal + clamp(a.goalRate, -5, 5) * 0.25));
      const opening = wrap(now - soon);
      if (Math.abs(now) < 2.6 && Math.abs(soon) < 1.3 && Math.abs(opening) > 0.35 && opening * now > 0) {
        const c = SH.turn.find((k) => Math.sign(k.turn) === Math.sign(opening));
        shot("turn", c, timeAtAngle(c, relOf(), c.mid), c.mid + 0.7, 1.2);
        return true;
      }
      return false;
    }
    if (st.top > 3 && v > 1.5 && a.along < -4 && look.v < Math.min(v * 0.55, a.ahead ? 9 : 1.6)) {
      let best = null, be = 1e9, bt = 0;
      for (const c of SH.stop) {
        const t = timeAtSpeed(c, v, 0, c.mid - 0.1);
        const d = phDist(phaseAt(L, c, t), st.phase) * 2 + Math.abs(c.vin - st.top) * 0.3;
        if (d < be) { be = d; best = c; bt = t; }
      }
      shot("stop", best, bt, best.mid + 0.35, 1.1);
      return true;
    }
    return tryCut(v);
  }
  function tryCut(v) {
    const past = clamp(a.turnRate * 0.25, -1, 1), total = look.swing + (Math.sign(past) === Math.sign(look.swing) || a.ahead ? past * (a.ahead ? 0.3 : 1.2) : 0);
    if (v > 3.2 && Math.abs(total) > 0.8 && Math.abs(look.swing) > (a.ahead ? 0.5 : 0.35)) {
      let best = null, be = 1e9;
      const pre = a.ahead ? 0.25 : 0.08;
      for (const c of SH.cut) {
        if (Math.sign(c.yaw) !== Math.sign(total)) continue;
        const d = Math.abs(Math.abs(c.yaw) - Math.abs(total) * 1.2) + phDist(phaseAt(L, c, c.mid - pre), st.phase) * 1.5;
        if (d < be) { be = d; best = c; }
      }
      if (best) { shot("cut", best, best.mid - pre, best.mid + 0.4, 1.15); return true; }
    }
    return false;
  }

  function update(dt) {
    const v = a.speed, rel = relOf(), on = opt.shots && !(a.flags & (1 | 32)), idle = N[idleFor(a.flags)];
    st.age += dt; st.cool -= dt; st.cut = 0;
    st.top = Math.max(v, st.top - dt * 5);
    if (!st.mode) { if (v < 0.5) toIdle(idle, 0); else if (a.match) enterAt(a.match); else toLoco(0); }

    if (st.mode === "idle") {
      if (v > (on && st.idle !== N.ready ? 0.8 : 0.5)) {
        const back = leftFootBack(L, st.idle);
        foresee(0.3);
        if (on && Math.abs(rel) < 0.8 && (look.v > 1.6 || (!a.ahead && (a.along > 5 || st.idle === N.stance_receiver)))) {
          const c = SH.start.find((k) => k.name.replace("~", "") === st.family && leftFootBack(L, k) === back) || SH.start[0];
          shot("start", c, timeAtSpeed(c, v, 0, c.mid + 0.15), c.dur * 0.85, 1.1, 0.09);
        } else toLoco(0.13, back ? 0.3 : 0.8);
      } else if (idle !== st.idle) {
        // Hold a stance briefly after the snap so the start leaves from it.
        st.wait += dt;
        if (st.wait > 0.25 || st.idle === N.ready) { st.idle = idle; st.wait = 0; st.cut = 0.18; }
      } else st.wait = 0;
    } else if (st.mode === "stop" && v > 3.2 && Math.abs(a.accX) > 7) {
      // A braking player may still break into a cut.
      foresee(0.4); st.phase = phaseAt(L, st.c, st.t); sp.x = v; sp.v = 0; tryCut(v);
    } else if (st.mode === "loco" && !(on && st.cool <= 0 && st.age > 0.15 && tryShot(v))) {
      const sec = v > 0.6 ? sectorFor(rel, v, st.sector) : st.sector;
      if (v < 0.3) toIdle(idle, 0.16);
      else if (st.age > 0.2 && (sec !== st.sector || st.kick !== (sec === 3 && !!(a.flags & 1)))) toLoco(0.13, st.phase, sec);
    }
    st.sinceBack = st.mode === "loco" && st.sector === 3 ? 0 : st.sinceBack + dt;

    const step = st.age === 0 ? 0 : dt, ctl = a.ctl;
    let cv = 0, cx = 0, cz = 1;
    if (st.mode !== "idle" && st.mode !== "loco") {
      const c = st.c, cs = clipSpeed(L, c, st.t);
      let target, leave = false;
      if (st.mode === "start") {
        // Speed matching: play the clip as fast as the body accelerates.
        target = clamp(1.1 + (v - cs) * 0.6, 0.8, 1.6);
        leave = (st.age > 0.25 && (a.along < -1 || Math.abs(rel) > 1 || (v < 2 && a.along < 2))) || (v > 6.5 && st.age > 0.3);
      } else if (st.mode === "stop") {
        target = st.t < c.mid ? clamp(1.1 + (cs - v) * 0.5, 0.85, 1.6) : 1;
        leave = (st.age > 0.15 && a.along > 2.5 && v > 1) || (st.t > c.mid && v > 1.8);
      } else if (st.mode === "turn") {
        // Angle matching: pace the clip so its hips stay in step with the body's.
        const open = Math.abs(clipRel(c, st.t)), behind = open - Math.abs(rel);
        target = open > 0.6 ? clamp(1.1 + behind * 1.5, 0.6, 1.8) : clamp(Math.sqrt(Math.max(0.3, v) / Math.max(1.5, cs)), 0.9, 1.4);
        leave = behind < -1.1 || (v < 1.2 && st.age > 0.15);
      } else {
        target = clamp(Math.sqrt(Math.max(0.3, v) / Math.max(1.5, cs)) * 1.05, 1, 1.4);
        leave = st.mode === "cut" && st.age > 0.15 && Math.abs(a.turnRate) > 3 && Math.sign(a.turnRate) !== Math.sign(c.yaw);
      }
      st.rate += (target - st.rate) * damp(0.05, dt);
      st.t += step * st.rate;
      if (st.mix) loco(step);
      if ((leave || st.t >= st.end) && st.age > 0) {
        st.cool = st.mode === "cut" ? 0.5 : 0.25;
        if (v < 0.8 && a.along < 1) toIdle(idle, 0.18);
        else toLoco(0.12, st.mix > 0.4 ? st.phase : phaseAt(L, c, st.t), st.mode === "turn" && Math.abs(rel) < 2.2 ? 0 : undefined);
      } else {
        if (st.mix > 0.5) {
          cv = st.nominal; cx = 0; cz = 1; ctl.warp = clamp(rel, -0.5, 0.5);
        } else if (cs > 1.2 && v > 1) {
          cv = cs * st.rate; cx = channel(L, c, st.t, 8) / cs; cz = channel(L, c, st.t, 9) / cs;
          ctl.warp = clamp(wrap(rel - Math.atan2(cx, cz)), -0.5, 0.5);
        }
        ctl.lean = 0.5; ctl.keepChest = 0.5;
        if (st.mode !== "start") { ctl.sink *= 0.3; ctl.splay = 0; }
        // Stay in the backpedal's crouch until the hips have opened.
        if (st.mode === "turn") ctl.sink = 0.08 * (1 - smooth(c.mid, c.mid + 0.4, st.t));
      }
    } else if (st.mode === "loco") loco(step);

    if (st.mode === "loco") {
      const d = SECTORS[st.sector], lim = st.sector === 0 ? 1 : 0.6;
      cx = Math.sin(d); cz = Math.cos(d); cv = st.nominal;
      ctl.warp = clamp(wrap(rel - d), -lim, lim) * smooth(0.4, 1.2, v);
      ctl.keepChest = st.sector === 0 ? 0.5 : 0.85;
    }
    if (cv) {
      const isLoco = st.mode === "loco";
      ctl.stride = 1 + clamp(v / cv - 1, isLoco ? -0.5 : -0.25, isLoco ? 0.25 : 0.3) * smooth(0.2, 0.8, v);
      ctl.dirX = cx; ctl.dirZ = cz;
    }
    evalNow(a.raw, 0);
    if (st.cut) { evalNow(a.before, dt); cutTo(a, st.cut); a.switches++; }
    a.state = st.mode === "loco" ? NAMES[st.sector] : st.mode;
    a.clip = st.mode === "loco" ? (w > 0.5 ? c1 : c0).name : st.mode === "idle" ? st.idle.name : st.c.name;
  }
  // Enters the cycle at the phase whose legs are nearest `key`: left knee,
  // left ankle, right knee and right ankle offsets from the pelvis.
  function enterAt(key) {
    const v = a.speed;
    if (v < 0.5) return;
    toLoco(0);
    let best = 0, be = 1e9;
    for (let i = 0; i < 24; i++) {
      st.phase = i / 24; evalNow(probe.pose, 0);
      const g = forwardLegs(L.rig, probe.pose, probe.fk).gp;
      let e = 0, k = 0;
      for (const b of [13, 14, 23, 24]) for (let m = 0; m < 3; m++) e += (g[b * 3 + m] - g[3 + m] - key[k++]) ** 2;
      if (e < be) { be = e; best = st.phase; }
    }
    st.phase = best;
  }
  reset();
  return { update, reset, st, enterAt };
}
