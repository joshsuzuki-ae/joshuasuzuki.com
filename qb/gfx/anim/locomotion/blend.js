// Blend-space locomotion: four phase-synced speed ladders, one per travel
// direction, and a state machine that splices in authored or captured
// starts, stops, cuts and backpedal turns.
import { clamp, smooth, wrap, damp, spring, qnlerp } from "./math.js";
import { sample, clipSpeed, channel, phaseAt, leftFootBack, syncTime, dutyOf } from "./library.js";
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

const RIGHT_LEG = new Float32Array(NB);
for (let i = 22; i <= 25; i++) RIGHT_LEG[i] = 1;

// Samples cycle c in step with the shared gait phase and contact length.
function gait(L, c, ph, duty, out, w) {
  const t = syncTime(c, ph, duty, 0), u = syncTime(c, ph, duty, 1);
  sample(L, c, t, out, w);
  let d = (u - t) / c.dur; d -= Math.round(d);
  if (d > 0.004 || d < -0.004) {
    sample(L, c, u, out, Math.min(w, 0.9999), RIGHT_LEG);
  }
}

export function createBlend(a) {
  const L = a.lib, N = L.byName, opt = a.opt;
  const { ladders, kick, drive } = L.sets, SH = L.sets;
  // With starts authored for particular stances, only those stances play one.
  const authored = SH.start.some((c) => c.from);
  for (const c of SH.cut) {
    c.yaw ??= channel(L, c, c.mid + 0.4, 7) - channel(L, c, c.mid - 0.4, 7);
    for (let t = c.mid - 0.3; t < c.mid + 0.7; t += 0.05) phaseAt(L, c, t);
  }
  const mixPose = makePose(), f1 = new Float64Array(3), f2 = new Float64Array(3), sp = { x: 0, v: 0 };
  const st = {};
  let c0, c1, w, d0, d1, dw, duty = 0.3;

  function reset() {
    Object.assign(st, { mode: "", sector: 0, phase: rand(a), t: 0, c: null, age: 0, cool: 0, rate: 1, drive: 0, end: 0, idle: null, top: 0, sinceBack: 9, wait: 0, kick: false, mix: 0, freq: 1, nominal: 1, cut: 0, go: 0 });
    st.family = rand(a);
  }
  const relOf = () => Math.atan2(a.lvx, a.lvz);
  const pick = (lad, v) => { let i = 0; while (i < lad.length - 2 && v > lad[i + 1].speed) i++; return i; };
  const mixOf = (x, y, v) => (x === y ? 0 : clamp((v - x.speed) / (y.speed - x.speed), 0, 1));

  function gaitNow(out, back) {
    const ph = ph01(st.phase - back * st.freq);
    gait(L, c0, ph, duty, out, 1);
    if (w > 0.002) gait(L, c1, ph, duty, out, w);
    if (d0) {
      const k1 = st.drive * dw, k0 = k1 < 1 ? (st.drive - k1) / (1 - k1) : 0;
      if (k0 > 0.002) gait(L, d0, ph, duty, out, k0);
      if (k1 > 0.002) gait(L, d1, ph, duty, out, k1);
    }
    // Every cycle in the mix shares one contact window.
    if (c0.win[1] > 0.02 && c0.win[1] < 0.98) {
      for (let s = 0; s < 2; s++) { let u = ph01(ph - s * 0.5 - duty * 0.5 + 0.5) - 0.5; u = duty / 2 - Math.abs(u); out.c[s] = clamp(0.5 + u / 0.02, 0, 1); }
    }
    return out;
  }
  function evalNow(out, back) {
    if (st.mode === "idle") return sample(L, st.idle, a.time - back, out);
    if (st.mode !== "loco") {
      sample(L, st.c, st.t - back * st.rate, out);
      // Keep the legs matched to the ground speed underneath a slower captured cut.
      if (st.mix > 0.01) blendPose(out, gaitNow(mixPose, back), st.mix, st.mix * 0.5);
      return out;
    }
    return gaitNow(out, back);
  }
  function loco(dt) {
    const v = dt ? spring(sp, a.speed, 0.025, dt) : sp.x;
    // Driving acceleration pulls in a lower, harder stride.
    const top = drive.length ? drive[drive.length - 1].speed : 0;
    const want = st.sector === 0 && top ? smooth(3, 7.5, a.along) * smooth(1.2, 2.5, v) * (1 - smooth(top - 1, top + 1, v)) * 0.85 : 0;
    st.drive += (want - st.drive) * damp(0.1, dt);
    const lad = st.kick && kick.length ? kick : ladders[st.sector];
    let i = pick(lad, v);
    c0 = lad[i]; c1 = lad[Math.min(i + 1, lad.length - 1)]; w = mixOf(c0, c1, v);
    let dur = c0.dur + (c1.dur - c0.dur) * w, dist = c0.speed * c0.dur * (1 - w) + c1.speed * c1.dur * w;
    duty = dutyOf(c0) + (dutyOf(c1) - dutyOf(c0)) * w;
    d0 = null;
    if (st.drive > 0.01 && st.sector === 0) {
      i = pick(drive, v); d0 = drive[i]; d1 = drive[Math.min(i + 1, drive.length - 1)]; dw = mixOf(d0, d1, v);
      const k = st.drive;
      dur += (d0.dur + (d1.dur - d0.dur) * dw - dur) * k;
      dist += (d0.speed * d0.dur * (1 - dw) + d1.speed * d1.dur * dw - dist) * k;
      duty += (dutyOf(d0) + (dutyOf(d1) - dutyOf(d0)) * dw - duty) * k;
    }
    const ratio = Math.max(v, 0.05) / (dist / dur);
    // Split any mismatch between cadence and stride length.
    st.freq = clamp(Math.pow(ratio, 0.7), 0.6, 1.35) / dur;
    st.nominal = st.freq * dist;
    st.phase = ph01(st.phase + st.freq * dt);
  }
  function enter(mode, half) { st.mode = mode; st.age = 0; st.cut = half; st.wait = 0; st.go = 0; }
  function toIdle(idle, half) { st.idle = idle; enter("idle", half); }
  function toLoco(half, ph = st.phase, sector = sectorFor(relOf(), a.speed, -1)) {
    st.sector = sector; st.kick = sector === 3 && !!(a.flags & 1); st.phase = ph01(ph); sp.x = a.speed; sp.v = 0;
    // Leave a start still driving.
    if (st.mode === "start" && st.c.full && drive.length) st.drive = 0.85 * smooth(3, 7.5, a.along);
    loco(0); enter("loco", half);
  }
  function shot(mode, c, t, end, rate, half = 0.1) { st.c = c; st.t = t; st.end = Math.min(end, c.dur - 0.02); st.rate = rate; st.mix = mode === "cut" && !c.full ? 0.55 + 0.25 * smooth(4.5, 8, a.speed) : 0; enter(mode, half); }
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
        if (!c) return false;
        shot("turn", c, timeAtAngle(c, relOf(), c.mid), c.mid + 0.7, 1.2);
        return true;
      }
      return false;
    }
    if (st.top > 3 && v > 1.5 && a.along < -4 && SH.stop.length && look.v < Math.min(v * 0.55, a.ahead ? 9 : 1.6)) {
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
    const past = clamp(a.turnRate * 0.25, -1, 1); let total = look.swing + (Math.sign(past) === Math.sign(look.swing) || a.ahead ? past * (a.ahead ? 0.3 : 1.2) : 0);
    let seen = v > 3.2 && Math.abs(total) > 0.8 && Math.abs(look.swing) > (a.ahead ? 0.5 : 0.35), known = 0;
    // A receiver's route says which way and how far he breaks before he does.
    const R = a.route;
    if (R && v > 3.2) {
      const left = wrap(R.out - Math.atan2(a.vy, a.vx)) * Math.sign(R.turn);
      if (Math.abs(R.turn) > 0.65 && left > 0.4) {
        const soon = R.ahead / (v * a.scale), begun = a.turnRate * R.turn > 0 && Math.abs(a.turnRate) > 1; // soon: seconds to the corner
        if ((seen && total * R.turn > 0) || (Math.abs(R.turn) > 0.75 && (soon < 0.15 || (begun && soon < 0.5)))) { seen = true; known = Math.abs(R.turn); st.pre = soon > 0.1 ? 0.2 : 0.1; total = R.turn; }
      }
    }
    if (seen) {
      let best = null, be = 1e9, bt = 0;
      const pre = known ? st.pre : a.ahead ? 0.25 : 0.1;
      // Early in an unforeseen turn its full angle is mostly unknown, so lean on a typical one and on speed lost.
      const guess = known ? known * 1.1 : a.ahead ? Math.abs(total) * 1.2 : 0.7 + 0.6 * Math.abs(total) + 0.1 * Math.max(0, st.top - v);
      for (const c of SH.cut) {
        if (Math.sign(c.yaw) !== Math.sign(total)) continue;
        // Join in step: slide the entry toward the leg that is down now.
        let t = c.mid - pre;
        if (c.clock) t += clamp(ph01(st.phase - phaseAt(L, c, t) + 0.5) - 0.5, -0.2, 0.2) * 0.5;
        const d = Math.abs(Math.abs(c.yaw) - guess) + phDist(phaseAt(L, c, t), st.phase) * 2 + (c.full ? Math.abs(clipSpeed(L, c, t) - v) * 0.4 : 0);
        if (d < be) { be = d; best = c; bt = t; }
      }
      if (best) { shot("cut", best, Math.max(0, bt), best.mid + (best.full ? 0.5 : 0.4), best.full ? 1 : 1.15); return true; }
    }
    return false;
  }
  function pickStart(idle, back) {
    let best = null, be = 1e9;
    for (let i = 0; i < SH.start.length; i++) {
      const c = SH.start[i];
      const d = (c.from && c.from !== idle.name ? 2 : 0) + (leftFootBack(L, c) === back ? 0 : 1) + ph01(i * 0.37 + st.family) * 0.5;
      if (d < be) { be = d; best = c; }
    }
    return best;
  }

  const startsFrom = (idle) => SH.start.some((c) => !c.from || c.from === idle.name);
  function settle(idle, dt) {
    if (idle !== st.idle) {
      // Hold a stance briefly after the snap so the start leaves from it.
      st.wait += dt;
      if (st.wait > 0.25 || st.idle === N.ready) { st.idle = idle; st.wait = 0; st.cut = 0.18; }
    } else st.wait = 0;
  }
  function go(v, rel, on) {
    const back = leftFootBack(L, st.idle);
    foresee(0.3);
    if (on && SH.start.length && Math.abs(rel) < 0.8 && (authored && !a.ahead ? st.idle === N.stance_receiver || a.surge > 6.5 && v > 0.4 && startsFrom(st.idle) : look.v > 1.6 || (!a.ahead && (a.along > 5 || st.idle === N.stance_receiver)))) {
      const c = pickStart(st.idle, back);
      if (c.full) shot("start", c, c.from ? (v > 0.5 ? timeAtSpeed(c, v, c.mid, c.mid + 0.25) : c.mid) : timeAtSpeed(c, v, 0, c.mid + 0.15), c.dur - 0.08, 1, c.from === st.idle.name ? 0.07 : 0.1);
      else shot("start", c, timeAtSpeed(c, v, 0, c.mid + 0.15), c.dur * 0.85, 1.1, 0.09);
    } else toLoco(0.13, back ? 0.3 : 0.8);
  }

  function update(dt) {
    const v = a.speed, rel = relOf(), on = opt.shots && !(a.flags & (1 | 32)), idle = N[idleFor(a.flags)];
    st.age += dt; st.cool -= dt; st.cut = 0;
    st.top = Math.max(v, st.top - dt * 5);
    if (!st.mode) { if (v < 0.5) toIdle(idle, 0); else if (a.match) enterAt(a.match); else toLoco(0); }

    if (st.mode === "idle") {
      // Wait a moment on a forward start to see how hard it is.
      const waits = authored && on && !a.ahead && startsFrom(st.idle) && Math.abs(rel) < 0.8 && v < 0.9 && st.go < 0.1 && st.idle !== N.stance_receiver;
      if (v > (authored ? 0.35 : on && st.idle !== N.ready ? 0.8 : 0.5)) {
        st.go += dt;
        if (!waits) go(v, rel, on);
      } else { st.go = 0; settle(idle, dt); }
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
        target = c.full ? clamp(1 + (v - cs) * 0.35, 0.75, 1.5) : clamp(1.1 + (v - cs) * 0.6, 0.8, 1.6);
        leave = (st.age > 0.25 && (a.along < -1 || Math.abs(rel) > 1 || (v < 2 && a.along < 2))) || (!c.full && v > 6.5 && st.age > 0.3)
          // Hand over to the cycles once the push is over.
          || (c.full && (a.surge < 3 || (st.age > 0.5 && Math.abs(a.turnRate) > 2.5)));
      } else if (st.mode === "stop") {
        target = st.t < c.mid ? clamp(1.1 + (cs - v) * 0.5, 0.85, 1.6) : 1;
        leave = (st.age > 0.15 && a.along > 2.5 && v > 1) || (st.t > c.mid && v > 1.8);
      } else if (st.mode === "turn") {
        // Angle matching: pace the clip so its hips stay in step with the body's.
        const open = Math.abs(clipRel(c, st.t)), behind = open - Math.abs(rel);
        target = open > 0.6 ? clamp(1.1 + behind * 1.5, 0.6, 1.8) : clamp(Math.sqrt(Math.max(0.3, v) / Math.max(1.5, cs)), 0.9, 1.4);
        leave = behind < -1.1 || (v < 1.2 && st.age > 0.15);
      } else {
        target = c.full ? clamp(Math.pow(Math.max(0.3, v) / Math.max(1.5, cs), 0.6), 0.8, 1.3) : clamp(Math.sqrt(Math.max(0.3, v) / Math.max(1.5, cs)) * 1.05, 1, 1.4);
        leave = (c.full && v < 2) || st.mode === "cut" && st.age > 0.15 && Math.abs(a.turnRate) > 3 && Math.sign(a.turnRate) !== Math.sign(c.yaw);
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
        ctl.lean = c.full ? 0.3 : 0.5; ctl.keepChest = 0.5;
        if (st.mode !== "start") { ctl.sink = c.full ? 0 : ctl.sink * 0.3; ctl.splay = 0; }
        // Stay in the backpedal's crouch until the hips have opened.
        if (st.mode === "turn") ctl.sink = 0.08 * (1 - smooth(c.mid, c.mid + 0.4, st.t));
      }
    } else if (st.mode === "loco") loco(step);

    if (st.mode === "loco") {
      const d = SECTORS[st.sector], lim = st.sector === 0 ? 1 : 0.6;
      cx = Math.sin(d); cz = Math.cos(d); cv = st.nominal;
      ctl.warp = clamp(wrap(rel - d), -lim, lim) * smooth(0.4, 1.2, v);
      ctl.keepChest = st.sector === 0 ? 0.5 : 0.85;
      ctl.lean = 1 - 0.6 * st.drive * (st.sector === 0 ? 1 : 0);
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
  return { update, reset, st };
}
