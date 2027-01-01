// Blend-space locomotion: four phase-synced speed ladders, one per travel
// direction, and a state machine that splices in authored or captured
// starts, stops, cuts and backpedal turns.
import { keepsGait, holdsFeet, gaitBreak } from "../layers/routes/body.js";
import { clamp, smooth, wrap, damp, spring, qnlerp } from "./math.js";
import { sample, RIGHT_LEG, LEGS, clipSpeed, channel, phaseAt, leftFootBack, syncTime, dutyOf } from "./library.js";
import { makePose, makeFK, forwardLegs, UPPER, NB } from "./rig.js";
import { cutTo, idleFor, predict, rand } from "./animator.js";
import { TUNE, comesIn, clipGait, hardStart, spent, startRate, overStart, startTip, overOther, outrun, overStride, ladderGait, speedFor, cadAt, leanAt, between, ROW, LEAN, MID } from "./gait-drive.js";
import { shelfOf, lookOf } from "./gait-shape.js";
import { createHandoff, handoffDue, beginHandoff, stepHandoff, overHandoff, handoffTip } from "./gait-handoff.js";

const probe = { pose: makePose(), fk: makeFK() };
const H = Math.PI / 2, SECTORS = [0, H, -H, Math.PI], NAMES = ["run", "shuffle", "shuffle", "backpedal"];
const ph01 = (p) => p - Math.floor(p);
const phDist = (p, q) => Math.abs(ph01(p - q + 0.5) - 0.5);

function sectorFor(rel, v, cur) {
  const r = Math.abs(rel), side = rel > 0 ? 1 : 2;
  if (v > 6.2) return 0; // nobody pedals this fast: the body is coming round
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


// Samples cycle c in step with the shared gait phase and contact length.
function gait(L, c, ph, duty, out, w, mask) {
  const t = syncTime(c, ph, duty, 0), u = syncTime(c, ph, duty, 1);
  sample(L, c, t, out, w, mask);
  let d = (u - t) / c.dur; d -= Math.round(d);
  if (d > 0.004 || d < -0.004) {
    sample(L, c, u, out, Math.min(w, 0.9999), RIGHT_LEG);
  }
}

// When a cut's travel is halfway round, and its slowest speed through it.
function measureCut(L, c) {
  const dir = (t) => channel(L, c, t, 7) + Math.atan2(channel(L, c, t, 8), channel(L, c, t, 9));
  const a = dir(Math.max(0.05, c.mid - 0.5)), b = dir(Math.min(c.dur - 0.05, c.mid + 0.6)), sg = Math.sign(c.yaw) || 1;
  let span = wrap(b - a) * sg; if (span < 0 && Math.abs(c.yaw) > 2) span += 2 * Math.PI;
  c.pivot = c.mid; c.low = 1e9;
  let found = false;
  for (let t = Math.max(0, c.mid - 0.4); t <= Math.min(c.dur, c.mid + 0.5); t += 0.02) {
    const v = clipSpeed(L, c, t);
    if (t > c.mid - 0.25 && t < c.mid + 0.3) c.low = Math.min(c.low, v);
    if (!found && v > 0.5 && wrap(dir(t) - a) * sg > span * 0.5) { c.pivot = clamp(t, c.mid - 0.15, c.mid + 0.3); found = true; }
  }
}

// Number in [0, 1) that stays the same for one player and one move, whichever side.
function taste(seed, name) {
  let h = Math.imul((seed | 0) + 1, 0x9e3779b1) >>> 0;
  for (let i = 0; i < name.length; i++) if (name[i] !== "~") h = Math.imul(h ^ name.charCodeAt(i), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function createBlend(a) {
  const L = a.lib, N = L.byName, opt = a.opt;
  const { ladders, kick, drive } = L.sets, SH = L.sets;
  // A one-shot with `alt: "<name>"` is a second version of that one. The
  // choice is made on the first; each player then always plays his own version.
  const versions = new Map();
  for (const kind of ["start", "cut"]) for (const c of SH[kind]) {
    const main = c.alt && N[c.alt];
    if (main && !main.alt && SH[kind].includes(main)) { if (!versions.has(main)) versions.set(main, [main]); versions.get(main).push(c); }
  }
  const stoodIn = (c) => !!c.alt && versions.has(N[c.alt]);
  const own = (c) => { const V = versions.get(c); return V ? V[Math.floor(taste(opt.seed, c.name) * V.length)] : c; };
  // With starts authored for particular stances, only those stances play one.
  const authored = SH.start.some((c) => c.from);
  for (const c of SH.cut) {
    const swung = channel(L, c, c.mid + 0.4, 7) - channel(L, c, c.mid - 0.4, 7);
    // The angle the take declares, when it agrees with the way the body turns.
    c.yaw ??= c.full && c.turn * swung > 0 && Math.abs(c.turn) > 0.5 ? c.turn : swung;
    if (c.pivot === undefined) measureCut(L, c);
    for (let t = c.mid - 0.3; t < c.mid + 0.7; t += 0.05) phaseAt(L, c, t);
  }
  const mixPose = makePose(), f1 = new Float64Array(3), f2 = new Float64Array(3), sp = { x: 0, v: 0 }, ease = { x: 0, v: 0 };
  const st = {};
  // Direction of travel over the last 0.6 s, one sample every 0.05 s.
  const recent = new Float64Array(13); let recentAt = 0, recentT = 0, frame = 0;
  let c0, c1, w, d0, d1, dw, duty = 0.3;

  function reset() {
    Object.assign(st, { mode: "", sector: 0, phase: rand(a), t: 0, c: null, age: 0, cool: 0, rate: 1, drive: 0, end: 0, idle: null, top: 0, sinceBack: 9, wait: 0, kick: false, mix: 0, freq: 1, nominal: 1, cut: 0, go: 0, hard: 0, hardSide: 0, back: 0, aside: 0, prior: 0, guided: false, free: 1e9 });
    st.family = rand(a);
    hand.c = null; a.raw.over = null;
    recent.fill(0); recentAt = 0; recentT = 0; frame = 0;
  }
  const relOf = () => Math.atan2(a.lvx, a.lvz);
  // The gait to play: the way the steering chose, taken up once the body
  // has come far enough round for it.
  function sectorNow(rel, v, cur) {
    const S = a.steer;
    if (!S.live || S.way < 0 || S.given) return sectorFor(rel, v, cur);
    const off = Math.abs(wrap(rel - SECTORS[S.way]));
    if (S.way === 0) {
      if (cur === 0 || off < 1.75 || v > 6.5) return 0;
      if (cur < 0) return off < 2.3 || v > 4 ? 0 : sectorFor(rel, v, cur);
      return cur;
    }
    if (cur === S.way || off < 1.2) return S.way;
    return cur < 0 ? sectorFor(rel, v, cur) : cur;
  }
  const pick = (lad, v) => { let i = 0; while (i < lad.length - 2 && v > lad[i + 1].speed) i++; return i; };
  const mixOf = (x, y, v) => (x === y ? 0 : clamp((v - x.speed) / (y.speed - x.speed), 0, 1));

  function gaitNow(out, back, mask = null) {
    const ph = ph01(st.phase - back * st.freq);
    gait(L, c0, ph, duty, out, 1, mask);
    if (w > 0.002) gait(L, c1, ph, duty, out, w, mask);
    if (d0) {
      const k1 = st.drive * dw, k0 = k1 < 1 ? (st.drive - k1) / (1 - k1) : 0;
      if (k0 > 0.002) gait(L, d0, ph, duty, out, k0, mask);
      if (k1 > 0.002) gait(L, d1, ph, duty, out, k1, mask);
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
    gaitNow(out, back);
    return hand.c ? overHandoff(hand, L, out, back) : out;
  }
  function loco(dt) {
    if (hand.c) {
      // A hidden stride set afresh from outside takes its own arms.
      if (dt > 0 && !a.body.feet[0].seen && phDist(st.phase, hand.ph) > 0.03) hand.c = null; else stepHandoff(hand, dt);
    }
    const v = dt ? spring(sp, a.speed, 0.025, dt) : sp.x;
    // Driving acceleration pulls in a lower, harder stride.
    const top = drive.length ? drive[drive.length - 1].speed : 0;
    let want = st.sector === 0 && top ? smooth(3, 7.5, a.along) * smooth(1.2, 2.5, v) * (1 - smooth(top - 1, top + 1, v)) * 0.85 : 0;
    const E = a.effort;
    if (E.live && E.drive > 0 && st.sector === 0 && top) want = Math.max(want, E.drive * smooth(1.5, 3, v) * (1 - smooth(top, top + 2.5, v)));
    // A cut clip mixed over the cycles keeps the plain gait.
    const G = a.gait.on && st.sector === 0 && top && !(st.mode === "cut" && st.mix) ? a.gait : null;
    let half = 0.1;
    if (G) {
      // Older bodies keep at least the drive they had; newer ones keep
      // what effort asks for and what a carrier or a break's exit had.
      const mine = driven(G, v);
      if (G.measured) {
        const own = mine / Math.max(G.w, 1e-3);
        const kept = Math.max(E.live ? E.drive * smooth(1.5, 3, v) * (1 - smooth(top, top + 2.5, v)) : 0, want * Math.max(G.bent, 1 - G.most));
        // The drive's own share is eased already; what is kept eases as before.
        if (!comesIn(a)) half -= 0.05 * G.w * (1 - Math.max(G.bent, smooth(0, 0.2, kept - own)));
        want += (Math.max(own, kept) - want) * G.w;
      } else want = Math.max(want, mine);
    } else if (a.gait.on) overOther(a.gait);
    st.drive += (want - st.drive) * ((E.live || G) && !a.started ? 1 : G && !dt && joining ? 1 : damp(half, dt));
    const lad = st.kick && kick.length ? kick : ladders[st.sector];
    // After a sudden slowdown the blend walks down the ladder over a few
    // tenths of a second, slowest between the trot and the walk.
    let u = v;
    if (v >= ease.x) { ease.x = v; ease.v = 0; }
    else if (dt) {
      const slow = 1 - smooth(2.5, 4.5, v), h = 0.025 + 0.05 * slow, most = (40 - 34 * slow) * h * 1.44;
      u = spring(ease, Math.max(v, ease.x - most), h, dt);
    } else u = ease.x;
    let cu = u;
    if (G) { if (u !== v) plan(G, v, u); cu = mix.cu; }
    let i = pick(lad, cu);
    c0 = lad[i]; c1 = lad[Math.min(i + 1, lad.length - 1)]; w = mixOf(c0, c1, cu);
    const ci = i;
    let dur = c0.dur + (c1.dur - c0.dur) * w, dist = c0.speed * c0.dur * (1 - w) + c1.speed * c1.dur * w;
    duty = dutyOf(c0) + (dutyOf(c1) - dutyOf(c0)) * w;
    d0 = null;
    if (st.drive > 0.01 && st.sector === 0) {
      const du = G ? mix.du : u;
      i = pick(drive, du); d0 = drive[i]; d1 = drive[Math.min(i + 1, drive.length - 1)]; dw = mixOf(d0, d1, du);
      const k = st.drive;
      dur += (d0.dur + (d1.dur - d0.dur) * dw - dur) * k;
      dist += (d0.speed * d0.dur * (1 - dw) + d1.speed * d1.dur * dw - dist) * k;
      duty += (dutyOf(d0) + (dutyOf(d1) - dutyOf(d0)) * dw - duty) * k;
    }
    const ratio = Math.max(v, 0.05) / (dist / dur);
    // Split any mismatch between cadence and stride length.
    st.freq = clamp(Math.pow(ratio, 0.7), 0.6, 1.35) / dur;
    if (E.live) st.freq *= E.cadence;
    st.nominal = st.freq * dist;
    if (G) paced(G, v, dist, dt, ci, i);
    if (hand.c && G) G.wantTip = handoffTip(hand, G.wantTip, startTip(G, clipGait(L, hand.c), hand.t, hand.was + hand.age));
    // Steps asked for by a layer, shorter as they quicken.
    let rate = a.gait.rate;
    if (G && G.plant > 1e-3) rate = Math.max(rate, Math.min(rate, 1) * (1 + TUNE.chop * G.plant));
    if (rate !== 1) { st.freq *= rate; st.nominal *= rate; }
    st.phase = hand.ph = ph01(st.phase + st.freq * dt);
  }

  // ---- The driven gait (gait-drive.js).
  const mix = { cu: 0, du: 0, cad: 0, lc: 0, ld: 0 };
  let joining = false, KC = null, KD = null;
  const hand = createHandoff();
  function plan(G, v, u) {
    if (!KC) { KC = ladderGait(L, ladders[0]); KD = ladderGait(L, drive); }
    if (G.pace < 1e-3) { mix.cu = mix.du = u; mix.cad = 0; mix.lc = NaN; return; }
    const nat = cadAt(KC, u);
    // Quicker than a cruise.
    mix.cad = nat + (Math.max(nat, G.cad) - nat) * G.pace;
    const step = Math.max(v, 0.5) / mix.cad;
    mix.cu = u + (Math.max(Math.min(u, 3), speedFor(KC, step)) - u) * G.pace * TUNE.byStep;
    mix.du = u + (speedFor(KD, step) - u) * G.pace;
    mix.lc = NaN;
  }
  // Weight of the drive cycles that gives the lean asked for.
  function driven(G, v) {
    plan(G, v, v);
    if (G.lean < 1e-3) return 0;
    mix.lc = leanAt(KC, mix.cu); mix.ld = leanAt(KD, mix.du);
    const room = Math.max(0.2, mix.ld - mix.lc);
    return clamp(G.lean / room, 0, 1) * smooth(0.6, 1.8, v);
  }
  function paced(G, v, dist, dt, ci, di) {
    if (G.pace >= 1e-3) {
      const E = a.effort, style = E.live ? E.cadence : 1;
      st.freq += ((mix.cad / 2) * style - st.freq) * G.pace;
      // What the stride can't cover goes into the time a foot is down.
      const r = clamp(Math.max(v, 0.05) / (st.freq * dist), 0.6, 1.6);
      const d = clamp(duty / Math.pow(r, TUNE.duty * G.pace), Math.min(duty, 0.18), Math.max(duty, 0.6));
      st.nominal = st.freq * dist * (duty / d);
      duty = d;
    }
    const k = d0 ? st.drive : 0, c = ci * ROW, e = di * ROW;
    G.tilt = -0.03 * G.calm; G.wantTip = G.wantOver = 0;
    if (G.lean >= 1e-3) {
      const lc = mix.lc === mix.lc ? mix.lc : between(KC, c, w, LEAN), ld = !d0 ? lc : mix.lc === mix.lc ? mix.ld : between(KD, e, dw, LEAN), on = smooth(0.6, 1.8, v) * G.facing;
      if (G.measured) {
        G.wantTip = clamp(G.lean - (ld - lc) * k, 0, TUNE.tip) * on;
        const mc = between(KC, c, w, MID);
        G.wantOver = overStride(G, d0 ? mc + (between(KD, e, dw, MID) - mc) * k : mc) * on;
      } else G.tilt += clamp(G.lean - (ld - lc) * k, 0, TUNE.rest) * on;
    }
    G.keep = G.measured ? G.w : 0;
    // What is under him, for gait-shape.js to read once the phase is set.
    const K = G.look, S = K.lib || (K.lib = shelfOf(L));
    K.live = true; K.shot = null; K.c0 = lookOf(S, c0); K.c1 = lookOf(S, c1); K.w = w;
    if (d0) { K.d0 = lookOf(S, d0); K.d1 = lookOf(S, d1); K.dw = dw; K.k = k; } else K.d0 = null;
    K.hand = hand; K.over = hand.c ? lookOf(S, hand.c) : null;
  }
  function enter(mode, half) { if (mode !== "loco") { hand.c = null; a.raw.over = null; } st.mode = mode; st.age = 0; st.cut = half; st.wait = 0; st.go = 0; }
  function toIdle(idle, half) { st.idle = idle; enter("idle", half); }
  // The phase of the cycle just entered whose legs lie nearest where the
  // legs are now and move the same way. `keep` biases toward `ph`.
  const now = new Float64Array(8), then = new Float64Array(8);
  function feetOf(pose, out, turn) {
    const g = forwardLegs(L.rig, pose, probe.fk).gp, c = Math.cos(turn), s = Math.sin(turn);
    for (let i = 0; i < 2; i++) {
      const b = (14 + i * 10) * 3, x = g[b] - g[3], z = g[b + 2] - g[5];
      out[i * 4] = x * c + z * s; out[i * 4 + 1] = g[b + 1]; out[i * 4 + 2] = -x * s + z * c; out[i * 4 + 3] = pose.c[i];
    }
    return out;
  }
  function noteFeet() {
    const B = a.body;
    if (!B.feet[0].seen) return false;
    feetOf(B.pose, now, 0);
    for (let i = 0; i < 2; i++) {
      const F = B.feet[i];
      now[i * 4 + 3] = F.on ? 1 : 0;
      // Where the foot was heading, relative to the body, a twelfth of a second on.
      then[i * 4] = now[i * 4] + (F.vx - a.lvx) * 0.08; then[i * 4 + 2] = now[i * 4 + 2] + (F.vz - a.lvz) * 0.08;
    }
    return true;
  }
  const got = new Float64Array(8);
  function matchPhase(ph, keep) {
    if (!noteFeet()) return ph;
    const lim = st.sector === 0 ? 1 : 0.6, turn = clamp(wrap(relOf() - SECTORS[st.sector]), -lim, lim);
    let best = ph, be = 1e9;
    const N = 20;
    for (let i = 0; i < N; i++) {
      const q = ph01(ph + i / N);
      st.phase = q; feetOf(gaitNow(probe.pose, 0, LEGS), got, turn);
      let e = keep * phDist(q, ph);
      for (let k = 0; k < 8; k += 4) e += (got[k] - now[k]) ** 2 + 1.5 * (got[k + 1] - now[k + 1]) ** 2 + (got[k + 2] - now[k + 2]) ** 2 + 0.08 * Math.abs(got[k + 3] - now[k + 3]);
      if (e >= be) continue;
      feetOf(gaitNow(probe.pose, -0.08, LEGS), got, turn);
      for (let k = 0; k < 8; k += 4) e += 0.5 * ((got[k] - then[k]) ** 2 + (got[k + 2] - then[k + 2]) ** 2);
      if (e < be) { be = e; best = q; }
    }
    return best;
  }
  function toLoco(half, ph = st.phase, sector = sectorNow(relOf(), a.speed, -1), fit = 0.3) {
    st.sector = sector; st.kick = sector === 3 && !!(a.flags & 1); st.phase = ph01(ph); sp.x = ease.x = a.speed; sp.v = ease.v = 0;
    // Leave a start still driving.
    if (st.mode === "start" && st.c.full && drive.length) st.drive = 0.85 * smooth(3, 7.5, a.along);
    joining = a.gait.on && st.mode === "start";
    hand.c = null; a.raw.over = null;
    if (joining && a.gait.measured && st.c.full && half && sector === 0) a.raw.over = beginHandoff(hand, st.c, st.t, st.rate, st.age);
    loco(0);
    joining = false;
    if (half && fit >= 0 && a.started) st.phase = hand.ph = matchPhase(st.phase, fit);
    enter("loco", half);
  }
  function shot(mode, c, t, end, rate, half = 0.1) { st.guided = false; st.free = 1e9; st.c = c; st.t = t; st.end = Math.min(end, c.dur - 0.02); st.rate = rate; st.mix = mode === "cut" && !c.full ? 0.55 + 0.25 * smooth(4.5, 8, a.speed) : 0; enter(mode, half); }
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
  // Speed a little ahead.
  const look = { v: 0 };
  function foresee(span) {
    predict(a, span, f2); predict(a, span - 0.1, f1);
    const dx = f2[0] - f1[0], dy = f2[1] - f1[1];
    look.v = (Math.hypot(dx, dy) * 10) / a.scale;
    return look;
  }

  // The measured body brakes evenly and long, so what it does now carries on.
  const softStop = (v) => st.top > 3.6 && v + (Math.min(a.along, a.surge * a.scale) / a.scale) * 0.42 < Math.min(v * 0.5, 1.3);
  function tryShot(v) {
    if (keepsGait(a.effort.brk)) return false;
    if (a.ahead) foresee(0.4);
    if (a.steer.live && !a.steer.given && (st.sector !== 0 || a.steer.flip || Math.abs(relOf()) > 1.2)) return false;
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
    // Braking into a known break is no stop.
    const R = a.route;
    if (R && Math.abs(R.turn) > 0.8) return tryCut(v);
    // Braking while already swinging hard aside is more likely a deep cut.
    const soft = a.effort.soft && !a.ahead;
    if (st.top > 3 && v > 1.5 && a.along < (soft ? -3.6 : -4) && SH.stop.length && !(!a.ahead && v > 3.2 && Math.abs(st.aside) > (soft ? 4.5 : 7))
      && (soft ? softStop(v) : (a.ahead ? look : foresee(0.4)).v < Math.min(v * 0.55, a.ahead ? 9 : 1.6))) {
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
  // How hard the path is bending now. A break loads the legs hard and turns
  // quickly; a sweeping curve does neither.
  const ago = (n) => recent[(recentAt - n + recent.length) % recent.length];
  function watch(dt, v) {
    if (!dt) return;
    const dir = Math.atan2(a.vy, a.vx);
    recentT += dt;
    if (!frame++ || v < 1.5) { recent.fill(dir); recentT = 0; }
    else if (recentT >= 0.05 - 1e-6) { recentT = Math.max(0, Math.min(recentT - 0.05, 0.05)); recentAt = (recentAt + 1) % recent.length; recent[recentAt] = dir; }
    const s = Math.max(0.3, Math.hypot(a.vx, a.vy)), lat = (a.vx * a.ay - a.vy * a.ax) / s, load = Math.hypot(a.ax, a.ay);
    const on = (a.effort.soft ? v > 3 && load > 6.2 && Math.abs(lat) > 5.2 && Math.abs(a.turnRate) > (a.along < -2.5 ? 1.4 : 1.75)
      : v > 2.6 && load > 12 && Math.abs(lat) > 6 && Math.abs(a.turnRate) > (a.along < -4 ? 1.7 : 2.1)) && lat * a.turnRate > 0, side = lat < 0 ? -1 : 1;
    if (on && side === st.hardSide) st.hard += dt; else { st.hard = on ? dt : 0; st.hardSide = side; }
    // Turned since the bend began.
    // Without a known path only a bend already under way asks how far it has turned.
    let back = 0; if (st.hard > 0 || a.ahead) for (let i = 0; i < 7; i++) back = Math.max(back, wrap(dir - ago(i)) * st.hardSide);
    st.back = back; st.aside = a.turnRate * lat > 0 ? lat : 0;
    // Already bending this way well before now: the start of a longer sweep.
    st.prior = wrap(ago(5) - ago(12)) * st.hardSide;
  }
  // Chooses the clip for a cut of `size` radians whose travel is halfway round `until` seconds from now.
  function playCut(v, side, size, until, sure) {
    let best = null, be = 1e9, bt = 0;
    const pre = a.ahead ? 0.25 : 0.1;
    // Join in step: slide the entry toward the leg that is down now.
    const join = (c) => {
      const t = c.full ? c.pivot - until : c.mid - pre;
      return c.clock ? t + clamp(ph01(st.phase - phaseAt(L, c, t) + 0.5) - 0.5, -0.25, 0.25) * 0.5 : t;
    };
    for (let i = 0; i < SH.cut.length; i++) {
      const c = SH.cut[i];
      if (Math.sign(c.yaw) !== side || stoodIn(c)) continue;
      const t = join(c);
      const d = Math.abs(Math.abs(c.yaw) - size) * (sure ? 2.5 : 1.2) + phDist(phaseAt(L, c, t), st.phase) * (sure ? 1.4 : 1.6)
        + (c.full ? Math.abs(clipSpeed(L, c, t) - v) * 0.25 : 0) + ph01(Math.abs(c.yaw) * 3.1 + (c.vin || 0) * 0.37 + st.family) * 0.25;
      if (d < be) { be = d; best = c; bt = t; }
    }
    if (!best) return false;
    if (versions.has(best)) { best = own(best); bt = join(best); }
    shot("cut", best, Math.max(0, bt), best.full ? Math.max(best.mid, best.pivot) + 0.5 : best.mid + 0.4, best.full ? 1 : 1.15);
    return true;
  }
  function tryCut(v) {
    if (keepsGait(a.effort.brk)) return false;
    const R = a.route;
    if (R && Math.abs(R.turn) > 0.8) {
      // The intended break is known.
      const size = Math.abs(R.turn), side = Math.sign(R.turn), dir = Math.atan2(a.vy, a.vx);
      let left = wrap(R.out - dir) * side; if (left < -0.5 && size > 2.4) left += 2 * Math.PI;
      if (v < (st.mode === "stop" ? 2.6 : 3.6) || left < size * 0.4) return false;
      // Receivers turn after reaching the corner, about a quarter second on.
      const sp = v * a.scale, until = (R.ahead > 0 ? Math.max(0, (R.ahead - 0.8) / sp) + 0.2 + 0.04 * size : (left / size - 0.5) * (0.3 + 0.12 * size));
      // Gentle and fast bends are only followed once they show; sharp ones may be anticipated.
      if (until > (size > 1.1 ? 0.3 : 0.2) || (size <= 1.1 && R.ahead > 0 && a.along > -3)) return false;
      if (!playCut(v, side, size * 1.06, until, true)) return false;
      st.guided = true; st.free = R.run ?? 1e9;
      return true;
    }
    if (v < 3.2) return false;
    if (a.ahead) {
      // A known path: judge the whole turn around now.
      const now = Math.atan2(a.vy, a.vx);
      predict(a, 0.5, f1); const x1 = f1[0], y1 = f1[1]; predict(a, 0.6, f2);
      const sw = wrap(Math.atan2(f2[1] - y1, f2[0] - x1) - now), side = sw < 0 ? -1 : 1;
      const fast = Math.hypot(f2[0] - x1, f2[1] - y1) * 10 / a.scale;
      predict(a, 0.25, f1); const x0 = f1[0], y0 = f1[1]; predict(a, 0.35, f2);
      const near = wrap(Math.atan2(f2[1] - y0, f2[0] - x0) - now), soon = Math.hypot(f2[0] - x0, f2[1] - y0) * 10 / a.scale;
      // Load and turning rate over the next 0.3 s separate a break from a sweep.
      const load = Math.hypot(Math.cos(near) * soon - v, Math.sin(near) * soon) / 0.3;
      if (fast < 2.5 || Math.abs(sw) < 0.8 || Math.abs(near) < 0.6 || near * sw <= 0 || load < 13) return false;
      const done = st.hardSide === side ? st.back : 0;
      if (done && st.prior > 0.6) return false;
      return playCut(v, side, Math.abs(sw) + 0.7 * done, 0.05 + 0.25 * (1 - Math.min(1, Math.abs(near / sw))), true);
    }
    if (a.effort.soft) {
      // Gentler turns take longer to show, and the clip is joined nearer its plant.
      if (st.hard < 0.12 || st.back < 0.25 || st.prior > 0.5) return false;
      return playCut(v, st.hardSide, clamp(1.2 + 1.5 * st.back + 0.1 * (6 - v), 0.9, 1.9), 0.15, false);
    }
    if (st.hard < 0.07 || st.back < 0.2 || st.prior > 0.6) return false;
    // Early in an unforeseen turn its full angle is mostly unknown. Slower
    // players and those already well round tend to turn further.
    const guess = clamp(1.57 + 1.3 * (0.32 + 0.62 * st.back - 0.127 * v), 0.8, 2.3);
    return playCut(v, st.hardSide, guess, 0.12, false);
  }
  function pickStart(idle, back) {
    let best = null, be = 1e9;
    for (let i = 0; i < SH.start.length; i++) {
      const c = SH.start[i];
      if (stoodIn(c)) continue;
      const d = (c.from && c.from !== idle.name ? 2 : 0) + (leftFootBack(L, c) === back ? 0 : 1) + ph01(i * 0.37 + st.family) * 0.5;
      if (d < be) { be = d; best = c; }
    }
    return own(best);
  }

  const startsFrom = (idle) => SH.start.some((c) => !c.from || c.from === idle.name);
  function settle(idle, dt) {
    if (idle !== st.idle) {
      // Hold a stance briefly after the snap so the start leaves from it.
      st.wait += dt;
      if ((st.wait > 0.25 && !(a.gait.on && a.gait.hold > 0)) || st.idle === N.ready) { st.idle = idle; st.wait = 0; st.cut = 0.18; }
    } else st.wait = 0;
  }
  function go(v, rel, on) {
    const back = leftFootBack(L, st.idle);
    foresee(0.3);
    if (on && SH.start.length && Math.abs(rel) < 0.8 && (authored && !a.ahead ? st.idle === N.stance_receiver || (a.gait.on && a.gait.measured ? hardStart(a.gait) : a.surge > 6.5) && v > 0.4 && startsFrom(st.idle) : look.v > 1.6 || (!a.ahead && (a.along > 5 || st.idle === N.stance_receiver)))) {
      const c = pickStart(st.idle, back);
      if (c.full) shot("start", c, c.from ? (v > 0.5 ? timeAtSpeed(c, v, c.mid, c.mid + 0.25) : c.mid) : timeAtSpeed(c, v, 0, c.mid + 0.15), c.dur - 0.08, 1, c.from === st.idle.name ? 0.07 : 0.1);
      else shot("start", c, timeAtSpeed(c, v, 0, c.mid + 0.15), c.dur * 0.85, 1.1, 0.09);
    } else toLoco(0.13, back ? 0.3 : 0.8, undefined, 0.1);
  }

  function update(dt) {
    const v = a.speed, rel = relOf(), on = opt.shots && !(a.flags & (1 | 32)), idle = N[idleFor(a.flags)];
    st.age += dt; st.cool -= dt; st.cut = 0; watch(dt, v);
    st.top = Math.max(v, st.top - dt * 5);
    if (!st.mode) { if (v < 0.5) toIdle(idle, 0); else if (a.match) enterAt(a.match); else toLoco(0); }

    const K = a.effort.brk, held = holdsFeet(K);
    if (held && gaitBreak(K, st, v, dt, toLoco, toIdle, idle)) { /* the break keeps time */ }
    else if (st.mode === "idle") {
      // Wait a moment on a forward start to see how hard it is.
      const waits = authored && on && !a.ahead && startsFrom(st.idle) && Math.abs(rel) < 0.8 && v < 0.9 && st.go < 0.1 && st.idle !== N.stance_receiver;
      if (v > (authored ? 0.35 : on && st.idle !== N.ready ? 0.8 : 0.5)) {
        st.go += dt;
        if (!waits) go(v, rel, on);
      } else { st.go = 0; settle(idle, dt); }
    } else if (on && ((st.mode === "start" && st.c.full && a.route && st.age > 0.25) || (st.mode === "stop" && ((v > 3.2 && Math.abs(a.accX) > (a.effort.soft ? 5 : 7)) || (a.route && v > 2.6 && st.t < st.c.mid))))) {
      // A start may run into a known break, and a braking player may still cut.
      foresee(0.4); st.phase = phaseAt(L, st.c, st.t); sp.x = ease.x = v; sp.v = ease.v = 0; tryCut(v);
    } else if (st.mode === "loco" && !(on && st.cool <= 0 && st.age > 0.15 && tryShot(v))) {
      const sec = v > 0.6 ? sectorNow(rel, v, st.sector) : st.sector;
      if (v < 0.3) toIdle(idle, 0.16);
      else if (st.age > (a.steer.flip ? 0.1 : 0.2) && (sec !== st.sector || st.kick !== (sec === 3 && !!(a.flags & 1)))) toLoco(0.13, st.phase, sec, 0.02);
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
        const G = a.gait;
        if (G.on && c.full) {
          target = startRate(a, G, c, st.age, v, cs, target);
          if (G.measured) {
            // Judge the clip where this step leaves it, at the same instant as his speed.
            const r = st.rate + (target - st.rate) * damp(0.05, dt), t1 = st.t + step * r;
            leave = (st.age > 0.25 && (a.along < -1 || Math.abs(rel) > 1 || (v < 2 && a.along < 1))) || spent(a, G) || (st.age > 0.5 && (Math.abs(a.turnRate) > (v < 4.5 ? 3.5 : 2.5) || handoffDue(c, t1, r))) || outrun(a, G, c, t1, st.age, v, clipSpeed(L, c, t1));
          }
          overStart(a, G, c, st.t, st.age);
          const K = G.look; K.live = true; K.shot = lookOf(K.lib || (K.lib = shelfOf(L)), c);
        }
      } else if (st.mode === "stop") {
        target = st.t < c.mid ? clamp(1.1 + (cs - v) * 0.5, a.effort.soft ? 0.7 : 0.85, 1.6) : 1;
        leave = (st.age > 0.15 && a.along > (a.effort.soft ? 1.8 : 2.5) && v > 1) || (st.t > c.mid && v > 1.8);
      } else if (st.mode === "turn") {
        // Angle matching: pace the clip so its hips stay in step with the body's.
        const open = Math.abs(clipRel(c, st.t)), behind = open - Math.abs(rel);
        target = open > 0.6 ? clamp(1.1 + behind * 1.5, 0.6, 1.8) : clamp(Math.sqrt(Math.max(0.3, v) / Math.max(1.5, cs)), 0.9, 1.4);
        leave = behind < -1.1 || (v < 1.2 && st.age > 0.15);
      } else {
        target = c.full ? clamp(Math.pow(Math.max(0.3, v) / Math.max(1.5, cs), 0.6), 0.8, 1.3) : clamp(Math.sqrt(Math.max(0.3, v) / Math.max(1.5, cs)) * 1.05, 1, 1.4);
        // A deep break's clip may slow right down, and the body with it. A break
        // given up before it began, as when the ball is thrown to him, is dropped.
        leave = (st.guided && !a.route && st.age < 0.3 && st.top - v > 1 && Math.abs(a.turnRate) < 1) || (c.full && v < Math.min(2, c.low * 0.9))
          || (st.free < 5 && st.age > 0.3 && st.t > c.pivot + 0.2 && a.along < -3)
          || st.age > 0.15 && Math.abs(a.turnRate) > 3 && Math.sign(a.turnRate) !== Math.sign(c.yaw)
          // Out of an unforeseen cut and already bending the other way.
          || (c.full && !st.guided && st.t > c.pivot + 0.25 && a.turnRate * Math.sign(c.yaw) < -0.3);
        if (a.effort.soft && !st.guided) {
          // A gentle turn may prove only a swerve, or run on round a long curve.
          target = clamp(target, 0.8, 1.15);
          const on = a.turnRate * Math.sign(c.yaw);
          leave = leave || (st.age > 0.2 && st.t < c.pivot && on < 0.4) || (st.age > 0.45 && st.t > c.pivot + 0.3 && on > 1.2);
        }
      }
      st.rate += (target - st.rate) * damp(0.05, dt);
      st.t += step * st.rate;
      if (st.mix) loco(step);
      if ((leave || st.t >= st.end) && st.age > 0) {
        st.cool = st.mode === "cut" ? 0.5 : 0.25;
        if (v < 0.8 && a.along < 1) toIdle(idle, 0.18);
        else toLoco(0.12, st.mix > 0.4 ? st.phase : phaseAt(L, c, st.t), st.mode === "turn" && Math.abs(rel) < 2.2 ? 0 : undefined, c.clock ? -1 : 0.3);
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
    } else if (st.mode === "loco") { loco(step); if (K && K.live) { K.duty = duty; if (held) st.phase = ph01(K.c / 2); } }

    if (st.mode === "loco") {
      const S = a.steer, steered = S.live && !S.given && S.way >= 0;
      const d = SECTORS[st.sector], lim = st.sector === 0 ? (steered ? 0.8 : 1) : steered ? 0.7 : 0.6;
      cx = Math.sin(d); cz = Math.cos(d); cv = st.nominal;
      let off = wrap(rel - d);
      if (steered && S.flip) {
        // Through a hip flip the hips go round with the body: the old gait
        // lets go of its line and the new one reaches only a little ahead.
        if (off * S.flip < 0 && Math.abs(off) > 2) off += S.flip * 2 * Math.PI;
        off = st.sector === 0 ? clamp(off, -0.5, 0.5) : 0;
      }
      ctl.warp = clamp(off, -lim, lim) * smooth(0.4, 1.2, v);
      ctl.keepChest = st.sector === 0 ? 0.5 : 0.85;
      ctl.lean = 1 - 0.6 * st.drive * (st.sector === 0 ? 1 : 0);
    }
    if (cv) {
      const isLoco = st.mode === "loco";
      ctl.stride = 1 + clamp(v / cv - 1, isLoco ? -0.5 : -0.25, isLoco ? 0.25 : 0.3) * smooth(0.2, 0.8, v);
      ctl.dirX = cx; ctl.dirZ = cz;
    }
    if (K && K.live) { ctl.lean *= 1 - K.w; ctl.warp *= 1 - (held ? 1 : 0.5 * K.w); }
    evalNow(a.raw, 0);
    if (st.cut) {
      // Cuts are often joined close to the plant, so the hips settle down
      // faster than the limbs change over.
      a.raw.fall = st.mode === "cut" && st.c.full ? 2.2 : 1;
      evalNow(a.before, dt); cutTo(a, st.cut); a.switches++;
    }
    a.state = st.mode === "loco" ? (a.steer.live && a.steer.flipT < 0.45 && a.steer.way === 0 ? "turn" : NAMES[st.sector]) : st.mode;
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
      st.phase = i / 24; gaitNow(probe.pose, 0, LEGS);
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
