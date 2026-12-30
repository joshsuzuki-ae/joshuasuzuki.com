// Body motion for the helmet camera (see shake.js), built the way an
// animator would: keyed strides for each kind of footwork, blended by the
// way and speed he travels, and short keyed moves for plants, cuts, throws
// and contact. Between moves a set quarterback holds still.
import { clamp, ease, smooth, tanOf } from "./track.js";
import { LANES, RIGHT, UP, YAW, PITCH, ROLL, STRIDES, CLIPS, addStride, addClip } from "./shake-model-curves.js";

// Gentle lean of each phase on what the motion itself asks for.
const WEIGHT = { line: 0, drop: 1.1, pocket: 0.9, scramble: 1, run: 1, watch: 0, down: 0, over: 0 };
// What is left of a full run while he can still throw.
const AIMING = 0.75;
// The host's bounds (shake.js), kept a little inside.
const AIM = [0.04, 0.04, 0.06, 0.02, 0.03, 0.035];
const FREE = [0.06, 0.06, 0.1, 0.08, 0.09, 0.1];
const LENS = tanOf(66);
const STEP = 1 / 240;
const SLOTS = 10;
const FEET = 0, IDLE = 1, KNOCK = 2;

// How big the strides are at a given speed.
const slowSize = (v) => smooth((v - 0.3) / 1.7) * (0.85 + 0.15 * smooth((v - 2) / 2));
const runSize = (v) => 0.6 + 0.4 * smooth((v - 4) / 4) + 0.08 * smooth((v - 8) / 2);
// How hard a push-off reads. A pocket step ends under about 4 yards a
// second; past that, the speed still being added counts too.
const pushSize = (i, v, along) => {
  const lean = i.phase === "pocket" ? 0 : i.phase === "drop" ? 0.4 : 0.5;
  const soon = v + 0.12 * clamp(along, 0, 10) * smooth((v + lean - 3.6) / 0.8);
  return 0.2 + 0.8 * smooth((soon + lean - 3.9) / 1.5);
};
// How hard pulling up reads, from the speed he had.
const stopSize = (top) => 0.15 + 0.95 * smooth((top - 1.4) / 6.5);
// Whether he is about to come to rest.
const halting = (v, top, along) => v < 1.3 || (v < 2 && (v < 0.8 * top || along < -6)) || (v < 3.6 && v < 0.75 * top && v + 0.3 * Math.min(0, along) < 1.2);
// How hard a cut reads, from the acceleration across his path.
const cutSize = (a) => smooth((a - 5) / 7);

const rate = (G, v) => G.rate * clamp(0.72 + 0.28 * (v / G.pace), 0.7, 1.12);

// Passes small values and bends large ones under `most`.
function bound(v, most) {
  const a = Math.abs(v), knee = most * 0.7;
  if (a <= knee) return v;
  const r = most - knee;
  return Math.sign(v) * (knee + r * Math.tanh((a - knee) / r));
}

export function createModel() {
  const acc = new Float64Array(6);
  const slots = Array.from({ length: SLOTS }, () => ({ clip: null, t: 0, g: new Float64Array(6), kind: 0, fade: 1, out: false, amp: 1, want: 1, id: 0 }));
  const m = {};

  // A number in 0..1 for the nth draw of one stream, so that one stream's
  // draws never shift another's.
  const dice = (stream, n) => {
    let x = (Math.imul(m.seed ^ Math.imul(stream + 1, 0x9e3779b1), 0x85ebca6b) + Math.imul(n + 1, 0x6d2b79f5)) | 0;
    x = Math.imul(x ^ (x >>> 15), 1 | x);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };

  // `side` mirrors a clip keyed to the right; `across` scales its motion
  // across, for contact that is more in front than beside.
  function fire(clip, gain, side = 1, across = 1, kind = FEET) {
    if (!(gain > 0.02)) return null;
    let slot = slots[0];
    for (let k = 0; k < SLOTS; k++) {
      const s = slots[k];
      if (!s.clip) { slot = s; break; }
      if (s.t / s.clip.len > slot.t / slot.clip.len) slot = s;
    }
    slot.clip = clip;
    slot.t = 0;
    slot.kind = kind;
    slot.fade = 1;
    slot.out = false;
    slot.amp = slot.want = 1;
    slot.id = ++m.ids;
    slot.g.fill(gain);
    slot.g[RIGHT] = slot.g[YAW] = slot.g[ROLL] = gain * side * across;
    return slot;
  }

  // Lets moves of one kind go early.
  function release(kind) {
    for (let k = 0; k < SLOTS; k++) if (slots[k].clip && slots[k].kind === kind) slots[k].out = true;
  }

  function reset(seed = 1) {
    for (const s of slots) s.clip = null;
    Object.assign(m, {
      seed: seed | 0, fresh: true, u: 0.1, size: 0, fast: 0, deep: 0, w: 0, calm: 1, room: 0, aimYaw: 1,
      fwd: 0, back: 0, lat: 0, side: 1, lean: 0, nod: 0, brace: 0, braceSide: 0,
      v1: 1, v0: 1, r1: 1, r0: 1, foot: 0, steps: 0, duck: 1, duckFor: 0, ids: 0,
      cut: null, cutId: 0, cutWait: 0, cutSide: 0, cutFrom: 0, bend: 0,
      pushA: null, pushAId: 0, pushB: null, pushBId: 0, pushed: 9, pushMost: 0, low: 0, floor: 0, slipped: 9,
      moving: false, top: 0, topA: 0, topR: 0, quiet: 0, planted: 9, due: 0,
      peak: 0, owed: 0, owedG: 0, idle: 0.8, idleSide: 1, idles: 0, dropW: 0, lens: 1,
    });
    m.idleSide = dice(0, 0) < 0.5 ? -1 : 1;
    m.mirror = dice(0, 1) < 0.5 ? -1 : 1;
  }
  reset(1);

  const held = (s, id) => (s && s.clip && s.id === id ? s : null);
  // A move that starts before its size is known grows into it.
  function grow(s, size) {
    if (s && s.t < 0.3 && size > s.want) s.want = size;
  }
  function start(s, size) {
    if (s) s.amp = s.want = size;
    return s ? s.id : 0;
  }

  // Contact from `from` (+ to the left) throws him the other way.
  function contact(clip, strength, from, front) {
    const across = Math.sin(from), ahead = Math.cos(from);
    const side = Math.abs(across) < 0.2 ? (m.lat > 0.2 ? m.side : m.mirror) : across > 0 ? 1 : -1;
    const share = 0.45 + 0.55 * Math.abs(across);
    release(FEET);
    m.duckFor = 0.3;
    fire(clip, strength, side, share, KNOCK);
    if (front && Math.abs(ahead) > 0.3) fire(CLIPS.knockFront, strength * front * Math.abs(ahead) * (ahead > 0 ? 1 : -0.6), 1, 1, KNOCK);
  }

  function plant(top) {
    const g = clamp(0.5 + top / 7, 0, 1.15) * smooth((top - 0.5) / 1);
    m.due = 0;
    if (g <= 0.15 || m.planted < 0.4) return;
    if (m.topA < -0.3 * Math.hypot(m.topA, m.topR)) fire(CLIPS.plant, g);
    else settle(g * 0.8);
    m.duckFor = 0.25; m.planted = 0; m.moving = false; m.floor = 0; m.top = m.peak = 0; m.owed = 0; m.quiet = 0.1; m.idle = 0.9;
  }

  function onEvent(e, i) {
    const k = e.strength > 0 ? e.strength : 1;
    const from = Number.isFinite(e.from) ? e.from : 0;
    switch (e.kind) {
      case "snap": fire(CLIPS.snap, 1); m.quiet = 0.5; break;
      // Only a stop is a plant: a rollout carries on through it. The stop
      // may come a moment after the word.
      case "plant": {
        const v = i.speed, along = v > 0.3 ? (i.push * i.ahead + i.pushRight * i.right) / v : 0;
        if (m.owed > 0 || !m.moving || halting(v, m.peak, along)) plant(Math.max(m.peak, v));
        else m.due = 0.6;
        break;
      }
      case "hitch": fire(CLIPS.hitch, 1); m.quiet = 0.6; m.moving = true; m.top = 0; break;
      case "climb": fire(CLIPS.push, 0.3); m.quiet = 0.25; break;
      case "go": m.quiet = 0; break;
      case "cross": fire(CLIPS.tuck, 0.8); break;
      case "throw": release(FEET); release(IDLE); fire(CLIPS.throw, 0.35 + 0.65 * k, 1, 1, KNOCK); break;
      case "hit": contact(CLIPS.knock, 1.0 * k, from, 0.8); break;
      case "tackle": contact(CLIPS.knock, 0.9 * k, from, 0.4); break;
      // Two men missed at once are one move.
      case "break": if (m.slipped > 0.25) { contact(CLIPS.shrug, 1.1 * k, from, 0); m.slipped = 0; } m.cutWait = 0.5; break;
      case "evade": if (m.slipped > 0.25) { contact(CLIPS.slip, (1.1 + 0.5 * m.fast) * k, from, 0); m.slipped = 0; } m.cutWait = 0.5; break;
      case "slide": release(FEET); fire(CLIPS.slide, 1, 1, 1, KNOCK); break;
      case "score": release(FEET); fire(CLIPS.score, 1, 1, 1, KNOCK); break;
      case "out": release(FEET); fire(CLIPS.stop, 0.6 * clamp(m.top / 7, 0.3, 1), 1, 1, KNOCK); break;
      default: break;
    }
  }

  // Pulling up out of the motion he had at his fastest.
  function settle(g) {
    const n = Math.hypot(m.topA, m.topR) || 1;
    const a = m.topA / n, r = m.topR / n;
    if (a > 0) fire(CLIPS.stop, g * a);
    else fire(CLIPS.plant, g * -a * 0.9);
    if (Math.abs(r) > 0.3) fire(CLIPS.stopSide, g * Math.abs(r), r > 0 ? 1 : -1);
  }

  function pushOff(i, v, along, k = 1) {
    const a = (i.ahead / v) * k, r = (i.right / v) * k, size = pushSize(i, v, along);
    m.pushA = a > 0.3 * k ? fire(CLIPS.push, a) : a < -0.3 * k ? fire(CLIPS.pushBack, -a) : null;
    m.pushB = Math.abs(r) > 0.3 * k ? fire(CLIPS.pushSide, Math.abs(r), r > 0 ? 1 : -1) : null;
    m.pushAId = start(m.pushA, size);
    m.pushBId = start(m.pushB, size);
    m.pushed = 0;
    m.pushMost = size;
    m.cutWait = Math.max(m.cutWait, 0.3);
  }

  function watchFeet(i, h, live, along, across) {
    const v = i.speed;
    m.quiet -= h; m.cutWait -= h; m.planted += h; m.pushed += h; m.slipped += h;
    if (!live) { m.moving = false; m.top = m.peak = m.owed = m.due = m.floor = 0; return; }
    m.peak = v > m.peak ? v : m.peak - (m.peak - v) * ease(h, 0.8);
    if (m.pushed < 0.3 && (m.pushed < 0.16 || m.pushMost >= 0.6)) {
      const size = pushSize(i, v, along);
      if (size > m.pushMost) m.pushMost = size;
      grow(held(m.pushA, m.pushAId), size);
      grow(held(m.pushB, m.pushBId), size);
    }
    if (m.due > 0) {
      // Waited for while he brakes; let go if he carries on.
      m.due -= along < -6 ? h * 0.5 : h;
      if (v < 2.2 && halting(v, m.peak, along)) { plant(m.peak); return; }
    }
    if (m.owed > 0) {
      m.owed -= h;
      if (m.owed <= 0) { settle(m.owedG); m.planted = 0; m.idle = 0.9; }
    }
    if (!m.moving) {
      if (v > 1.1 && along > 1.5) {
        if (m.planted < 0.5) release(FEET);
        release(IDLE);
        m.moving = true; m.owed = 0; m.peak = v; m.top = v; m.topA = i.ahead; m.topR = i.right;
        m.low = 0; m.cutFrom = 0;
        // Picking up again out of a slowdown is no push-off.
        if (m.floor > 1.6) { m.low = m.floor; m.pushed = Math.max(m.pushed, 0.6); }
        else if (m.quiet <= 0) pushOff(i, v, along);
      }
      if (!m.moving) m.floor = Math.min(m.floor, v);
      return;
    }
    if (v >= m.top) { m.top = v; m.topA = i.ahead; m.topR = i.right; }
    else m.top -= (m.top - v) * ease(h, 1.5);
    if (v < clamp(m.top * 0.45, 0.9, 2.6) && along < 0.5) {
      m.moving = false; m.floor = v;
      if (m.due > 0) { plant(Math.max(m.peak, m.top)); m.top = 0; return; }
      if (m.quiet <= 0 && m.top > 1.5) {
        const g = stopSize(m.top);
        // Inside a drop its own plant is usually on its way.
        if (i.phase === "drop") { m.owed = 0.3; m.owedG = g * 0.7; }
        else { settle(g); m.planted = 0; m.idle = 0.9; }
      }
      m.top = 0;
      return;
    }
    // Taking off out of a walk, or out of a start that looked like one.
    const weak = m.pushMost < 0.6;
    if (m.pushed > 0.6 || (weak && m.pushed >= 0.16)) {
      m.low = Math.min(v, m.low + (v - m.low) * ease(h, 1.5));
      if (m.quiet <= 0 && m.low < 4 && v - m.low > 1 && v > 4.3 && along > 5 && i.ahead > -0.5 * v) {
        const A = held(m.pushA, m.pushAId), B = held(m.pushB, m.pushBId);
        if (A) A.out = true;
        if (B) B.out = true;
        pushOff(i, v, along, 0.75);
        m.duckFor = Math.max(m.duckFor, 0.2);
        m.pushMost = Math.max(m.pushMost, 0.6);
      }
    } else if (m.pushed > 0.3) m.low = v;

    // A cut: hard acceleration across his path, which running downfield
    // is `pushRight`. One move for each bend; gentle bends stay level.
    const a = m.bend, mag = Math.abs(a), side = a > 0 ? 1 : -1;
    const size = cutSize(mag) * smooth((v - 3) / 3) * (i.canThrow ? 0.5 : 0.9);
    if (m.cutFrom && (a * m.cutFrom < 2.5)) m.cutFrom = 0;
    const C = held(m.cut, m.cutId);
    if (C && side === m.cutSide) {
      grow(C, size);
      if (C.want > 0.4 && C.t < 0.2) m.duckFor = Math.max(m.duckFor, 0.05);
    }
    if (!m.cutFrom && m.cutWait <= 0 && mag > 6 && v > 3.5 && across * side > 0 && along > -6) {
      if (C) C.out = true;
      m.cut = fire(CLIPS.cut, 1, side);
      m.cutId = start(m.cut, size);
      m.cutSide = m.cutFrom = side;
    }
  }

  function advance(i, h, live) {
    const v = live ? i.speed : 0;
    const across = v > 1 ? (i.pushRight * i.ahead - i.push * i.right) / v : 0;
    const along = v > 0.3 ? (i.push * i.ahead + i.pushRight * i.right) / v : 0;
    m.bend += (across - m.bend) * ease(h, 20);

    // Which way he goes, held while he slows to a stop.
    if (v > 0.4) {
      const k = ease(h, 10);
      const a = i.ahead / v, r = i.right / v;
      m.fwd += (Math.max(0, a * Math.abs(a)) - m.fwd) * k;
      m.back += (Math.max(0, -a * Math.abs(a)) - m.back) * k;
      m.lat += (r * Math.abs(r) - m.lat) * k;
      if (Math.abs(r) > 0.2) m.side = r > 0 ? 1 : -1;
    }
    const lat = Math.abs(m.lat);
    const total = m.fwd + m.back + lat || 1;
    const fwd = m.fwd / total, back = m.back / total, side = lat / total;

    // Fast travel forward or across is running; fast travel back is the
    // crossover drop.
    const want = WEIGHT[i.phase] ?? 0;
    const fastNow = smooth((v - 3.3) / 2.4);
    const w = want > 0 && i.canThrow ? want + (AIMING - want) * fastNow : want;
    m.w += (w - m.w) * ease(h, live ? 6 : 14);
    m.fast += (fastNow - m.fast) * ease(h, 6);
    m.dropW += ((i.phase === "drop" ? 1 : 0) - m.dropW) * ease(h, 5);
    const deepNow = clamp(smooth((v - 2.4) / 2.6) + 0.25 * m.dropW, 0, 1);
    m.deep += (deepNow - m.deep) * ease(h, 5);

    const run = m.fast * (fwd + side * 0.9);
    const wClimb = fwd * (1 - m.fast), wShuffle = side * (1 - 0.9 * m.fast);
    const wDrop = back * m.deep, wPedal = back * (1 - m.deep);
    const size = live ? slowSize(v) * (1 - run) + runSize(v) * run * smooth(v / 2) : 0;
    m.size += (size - m.size) * ease(h, size > m.size ? 10 : live ? 8 : 16);

    // Cadence.
    const S = STRIDES;
    const sp = Math.max(v, 1.5);
    const cadence = rate(S.run, sp) * run + rate(S.climb, sp) * wClimb + rate(S.shuffle, sp) * wShuffle + rate(S.drop, sp) * wDrop + rate(S.backpedal, sp) * wPedal;
    const f = (m.u * 2) % 1;
    const vary = m.v0 + (m.v1 - m.v0) * smooth(f);
    if (m.size > 1e-3) {
      m.u += (cadence * (m.r0 + (m.r1 - m.r0) * f) * h) / 2;
      if (m.u >= 1) m.u -= 1;
      const foot = m.u < 0.5 ? 0 : 1;
      if (foot !== m.foot) {
        m.foot = foot;
        m.steps++;
        m.v0 = m.v1; m.v1 = 0.93 + 0.14 * dice(1, m.steps);
        m.r0 = m.r1; m.r1 = 0.97 + 0.06 * dice(2, m.steps);
      }
    } else { m.u = 0.36; m.foot = 0; }

    m.calm += ((i.holding ? 0.5 : 1) - m.calm) * ease(h, 10);
    // The stride gives way a little under a cut or a knock.
    m.duckFor -= h;
    m.duck += ((m.duckFor > 0 ? (m.planted < 0.3 ? 0.35 : 0.7) : 1) - m.duck) * ease(h, m.duckFor > 0 ? 20 : 8);
    const g = m.size * m.w * m.calm * vary * m.duck;
    acc.fill(0);
    addStride(acc, S.run, m.u, g * run, m.mirror);
    addStride(acc, S.climb, m.u, g * wClimb);
    addStride(acc, S.shuffle, m.u, g * wShuffle, clamp(m.lat * 2.5, -1, 1));
    addStride(acc, S.drop, m.u, g * wDrop * (0.85 + 0.3 * smooth((v - 3) / 3)));
    addStride(acc, S.backpedal, m.u, g * wPedal);

    // Held posture: a little into a long bend, over his toes as he gathers
    // speed.
    const bend = Math.sign(m.bend) * smooth((Math.abs(m.bend) - 3) / 8);
    const leanTo = live ? -bend * 0.008 * m.fast * (i.canThrow ? 0.6 : 1) : 0;
    const nodTo = live ? -clamp(along / 9, 0, 1) * 0.005 * fwd * smooth(v / 5) : 0;
    m.lean += (leanTo - m.lean) * ease(h, live ? 7 : 12);
    m.nod += (nodTo - m.nod) * ease(h, live ? 6 : 12);
    acc[ROLL] += m.lean * m.calm;
    acc[PITCH] += m.nod * m.calm;

    // A rusher closing: he sinks a little and edges away, then holds.
    const braceTo = i.canThrow ? smooth((i.pressure - 0.4) / 0.6) * (1 - m.fast) : 0;
    m.brace += (braceTo - m.brace) * ease(h, braceTo > m.brace ? 5 : 8);
    if (braceTo > 0) m.braceSide += (Math.sin(i.pressureFrom) - m.braceSide) * ease(h, 4);
    acc[UP] -= 0.008 * m.brace * m.calm;
    acc[ROLL] -= 0.004 * m.brace * m.braceSide * m.calm;

    watchFeet(i, h, live, along, across);

    // Standing set: now and then a shift of weight, stillness between.
    if (live && !m.moving && v < 0.4 && i.canThrow) {
      m.idle -= h;
      if (m.idle <= 0) {
        m.idles++;
        const k = 0.85 + 0.3 * dice(3, m.idles);
        if (m.idles % 3 === 2) fire(CLIPS.pat, k, 1, 1, IDLE);
        else { fire(CLIPS.shift, k, m.idleSide, 1, IDLE); m.idleSide = -m.idleSide; }
        m.idle = 1.1 + 0.7 * dice(4, m.idles);
      }
    }

    for (let k = 0; k < SLOTS; k++) {
      const s = slots[k];
      if (!s.clip) continue;
      s.t += h;
      if (s.out) s.fade *= Math.exp(-h * 14);
      if (s.amp < s.want) s.amp += (s.want - s.amp) * ease(h, 25);
      if (s.t >= s.clip.len || s.fade < 0.01) s.clip = null;
      else addClip(acc, s.clip, s.t, s.g, s.fade * s.amp * (s.kind === KNOCK ? 1 : m.calm));
    }
    // Yaw sway disturbs aiming.
    m.aimYaw += ((i.canThrow ? 0.5 : 0.9) - m.aimYaw) * ease(h, 10);
    acc[YAW] *= m.aimYaw;
  }

  function step(i, out) {
    const dt = i.dt;
    if (!(dt > 0)) return;
    const live = i.canThrow || i.phase === "run";
    const aim = i.canThrow || i.phase === "line";
    const room = !aim ? 1 : i.canThrow ? 0.5 * smooth((i.effort - 0.5) / 0.5) : 0;
    const lens = clamp(tanOf(i.fov > 0 ? i.fov : 66) / LENS, 0.6, 1.25);
    if (m.fresh) {
      m.fresh = false;
      m.room = room; m.lens = lens;
      m.w = WEIGHT[i.phase] ?? 0;
      m.aimYaw = i.canThrow ? 0.5 : 1;
      if (live && i.speed > 1.1) {
        m.moving = true; m.top = m.peak = m.low = i.speed; m.topA = i.ahead; m.topR = i.right;
      }
    }
    m.room = room > m.room ? (aim ? m.room + (room - m.room) * ease(dt, 8) : room) : room;
    m.lens += (lens - m.lens) * ease(dt, 10);
    const ev = i.events;
    for (let k = 0; k < ev.length; k++) onEvent(ev[k], i);
    const n = Math.max(1, Math.ceil(dt / STEP - 1e-6)), h = dt / n;
    for (let k = 0; k < n; k++) advance(i, h, live);
    acc[YAW] *= m.lens; acc[PITCH] *= m.lens;
    for (let c = 0; c < 6; c++) out[LANES[c]] = bound(acc[c], 0.95 * (AIM[c] + (FREE[c] - AIM[c]) * m.room));
  }

  return { reset, step };
}
