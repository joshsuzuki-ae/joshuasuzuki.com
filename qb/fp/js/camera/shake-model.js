// Body motion for the helmet camera (see shake.js), built the way an
// animator would: keyed strides for each kind of footwork, blended by the
// way and speed he travels, and short keyed moves for plants, cuts, throws
// and contact. Between moves a set quarterback holds still.
import { clamp, ease, smooth, tanOf } from "./track.js";
import { LANES, RIGHT, UP, YAW, PITCH, ROLL, STRIDES, CLIPS, addStride, addClip } from "./shake-model-curves.js";

// Gentle lean of each phase on what the motion itself asks for.
const WEIGHT = { line: 0, drop: 1.1, pocket: 0.85, scramble: 1, run: 1, watch: 0, down: 0, over: 0 };
// What is left of a full run while he can still throw.
const AIMING = 0.8;
// The host's bounds (shake.js), kept a little inside.
const AIM = [0.04, 0.04, 0.06, 0.02, 0.03, 0.035];
const FREE = [0.06, 0.06, 0.1, 0.08, 0.09, 0.1];
const LENS = tanOf(66);
const STEP = 1 / 240;
const SLOTS = 10;
const FEET = 0, IDLE = 1, KNOCK = 2;

// How big the strides are at a given speed.
const slowSize = (v) => smooth((v - 0.3) / 1.7) * (0.85 + 0.15 * smooth((v - 2) / 2));
const runSize = (v) => 0.55 + 0.45 * smooth((v - 4) / 4) + 0.1 * smooth((v - 8) / 2);

const rate = (G, v) => G.rate * clamp(0.72 + 0.28 * (v / G.pace), 0.7, 1.15);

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

  // `side` mirrors a clip keyed to the right; `turn` scales its rotations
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
      seed: seed | 0, fresh: true, u: 0.1, size: 0, fast: 0, deep: 0, w: 0, calm: 1, room: 0,
      fwd: 0, back: 0, lat: 0, side: 1, lean: 0, nod: 0, brace: 0, braceSide: 0,
      v1: 1, v0: 1, r1: 1, r0: 1, foot: 0, steps: 0, duck: 1, duckFor: 0, ids: 0, cut: null, cutId: 0,
      moving: false, top: 0, topA: 0, topR: 0, quiet: 0, cutWait: 0, cutSide: 0, planted: 9,
      ha: 0, hr: 0, peak: 0, owed: 0, owedG: 0, idle: 0.8, idleSide: 1, idles: 0, dropW: 0, lens: 1,
    });
    m.idleSide = dice(0, 0) < 0.5 ? -1 : 1;
    m.mirror = dice(0, 1) < 0.5 ? -1 : 1;
  }
  reset(1);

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

  function onEvent(e, i) {
    const k = e.strength > 0 ? e.strength : 1;
    const from = Number.isFinite(e.from) ? e.from : 0;
    switch (e.kind) {
      case "snap": fire(CLIPS.snap, 1); m.quiet = 0.5; break;
      case "plant": {
        // Only a stop is a plant: a rollout carries on through it.
        const top = Math.max(m.peak, i.speed);
        const along = i.speed > 0.3 ? (i.push * i.ahead + i.pushRight * i.right) / i.speed : -10;
        const slowing = Math.max(smooth((0.85 - i.speed / Math.max(top, 0.1)) / 0.3), along < -6 ? smooth((5 - i.speed) / 2) : 0);
        const g = clamp(0.35 + top / 5, 0, 1.25) * smooth(top / 1.5) * slowing;
        if (g > 0.15 && m.planted > 0.4) {
          if (m.topA < -0.3 * Math.hypot(m.topA, m.topR)) fire(CLIPS.plant, g);
          else settle(g * 0.8);
          m.planted = 0; m.moving = false; m.top = m.peak = 0; m.owed = 0; m.quiet = 0.4; m.idle = 0.75;
        }
        break;
      }
      case "hitch": fire(CLIPS.hitch, 1); m.quiet = 0.6; m.moving = true; m.top = 0; break;
      case "climb": fire(CLIPS.push, 0.35); m.quiet = 0.25; break;
      case "go": m.quiet = 0; break;
      case "cross": fire(CLIPS.tuck, 0.8); break;
      case "throw": release(FEET); release(IDLE); fire(CLIPS.throw, 0.35 + 0.65 * k, 1, 1, KNOCK); break;
      case "hit": contact(CLIPS.knock, 1.1 * k, from, 0.8); break;
      case "tackle": contact(CLIPS.knock, 0.75 * k, from, 0.4); break;
      case "break": contact(CLIPS.shrug, 1.1 * k, from, 0); m.cutWait = 0.5; break;
      case "evade": contact(CLIPS.slip, 1.3 * k, from, 0); m.cutWait = 0.5; break;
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

  function watchFeet(i, h, live) {
    const v = i.speed;
    m.quiet -= h; m.cutWait -= h; m.planted += h;
    if (!live) { m.moving = false; m.top = m.peak = m.owed = 0; return; }
    const along = v > 0.3 ? (i.push * i.ahead + i.pushRight * i.right) / v : 0;
    m.peak = v > m.peak ? v : m.peak - (m.peak - v) * ease(h, 0.8);
    if (m.owed > 0) {
      m.owed -= h;
      if (m.owed <= 0) { settle(m.owedG); m.planted = 0; m.idle = 0.75; }
    }
    if (!m.moving) {
      if (v > 1.1 && along > 1.5) {
        if (m.planted < 0.5) release(FEET);
        release(IDLE);
        m.moving = true; m.owed = 0; m.peak = v; m.top = v; m.topA = i.ahead; m.topR = i.right;
        m.ha = i.ahead / v; m.hr = i.right / v;
        if (m.quiet <= 0) {
          const g = i.phase === "pocket" ? 0.22 : i.phase === "drop" ? 0.4 : 0.8;
          const a = i.ahead / v, r = i.right / v;
          if (a > 0.3) fire(CLIPS.push, g * a);
          else if (a < -0.3) fire(CLIPS.pushBack, g * -a);
          if (Math.abs(r) > 0.3) fire(CLIPS.pushSide, g * Math.abs(r), r > 0 ? 1 : -1);
          m.cutWait = 0.35;
        }
      }
      return;
    }
    if (v >= m.top) { m.top = v; m.topA = i.ahead; m.topR = i.right; }
    else m.top -= (m.top - v) * ease(h, 1.5);
    if (v < Math.max(0.9, m.top * 0.45) && along < 0.5) {
      m.moving = false;
      if (m.quiet <= 0 && m.top > 1.5) {
        const g = clamp((m.top - 1) / 6, 0.2, 1.1) * (i.phase === "pocket" ? 0.7 : 1);
        // Inside a drop its own plant is usually on its way.
        if (i.phase === "drop") { m.owed = 0.3; m.owedG = g * 0.7; }
        else { settle(g); m.planted = 0; m.idle = 0.75; }
      }
      m.top = 0;
      return;
    }
    // A cut: his heading swings away from where it was a moment ago.
    if (v > 0.5) {
      const a = i.ahead / v, r = i.right / v;
      const swing = m.ha * r - m.hr * a; // + turning to the right
      const k = ease(h, 3);
      m.ha += (a - m.ha) * k; m.hr += (r - m.hr) * k;
      const n = Math.hypot(m.ha, m.hr) || 1;
      m.ha /= n; m.hr /= n;
      // The move starts as soon as he begins to turn and takes its size
      // from how far the turn goes, so a slight bend stays slight.
      const load = swing * smooth((v - 3) / 3);
      const side = load > 0 ? 1 : -1, size = smooth((Math.abs(load) - 0.1) / 0.3) * (i.canThrow ? 0.7 : 0.9);
      const C = m.cut && m.cut.clip && m.cut.id === m.cutId ? m.cut : null;
      if (C && side === m.cutSide) {
        if (C.t < 0.3 && size > C.want) C.want = size;
        if (C.want > 0.4 && C.t < 0.2) m.duckFor = Math.max(m.duckFor, 0.05);
      } else if (m.cutWait <= 0 && Math.abs(load) > 0.12) {
        if (C) C.out = true;
        m.cut = fire(CLIPS.cut, 1, side);
        m.cutId = m.cut.id; m.cut.amp = m.cut.want = size;
        m.cutSide = side;
      }
    }
  }

  function advance(i, h, live) {
    const v = live ? i.speed : 0;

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
    m.size += (size - m.size) * ease(h, size > m.size ? 14 : live ? 9 : 16);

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
        m.v0 = m.v1; m.v1 = 0.92 + 0.16 * dice(1, m.steps);
        m.r0 = m.r1; m.r1 = 0.97 + 0.06 * dice(2, m.steps);
      }
    } else { m.u = 0.36; m.foot = 0; }

    m.calm += ((i.holding ? 0.45 : 1) - m.calm) * ease(h, 10);
    // The stride gives way for a moment under a cut or a knock.
    m.duckFor -= h;
    m.duck += ((m.duckFor > 0 ? 0.6 : 1) - m.duck) * ease(h, m.duckFor > 0 ? 20 : 8);
    const g = m.size * m.w * m.calm * vary * m.duck;
    acc.fill(0);
    addStride(acc, S.run, m.u, g * run, m.mirror);
    addStride(acc, S.climb, m.u, g * wClimb);
    addStride(acc, S.shuffle, m.u, g * wShuffle, clamp(m.lat * 2.5, -1, 1));
    addStride(acc, S.drop, m.u, g * wDrop * (0.8 + 0.3 * smooth((v - 3) / 3)));
    addStride(acc, S.backpedal, m.u, g * wPedal);

    // Held posture: into a bend, over his toes as he gathers speed.
    const across = v > 1 ? (i.pushRight * i.ahead - i.push * i.right) / v : 0;
    const along = v > 1 ? (i.push * i.ahead + i.pushRight * i.right) / v : 0;
    const leanTo = live ? -clamp(across / 10, -1, 1) * 0.01 * m.fast * (0.4 + 0.6 * fwd) - clamp(i.right / 7, -1, 1) * 0.008 * m.fast : 0;
    const nodTo = live ? -clamp(along / 9, 0, 1) * 0.008 * fwd * smooth(v / 5) : 0;
    m.lean += (leanTo * (i.canThrow ? 0.8 : 1) - m.lean) * ease(h, live ? 7 : 12);
    m.nod += (nodTo - m.nod) * ease(h, live ? 6 : 12);
    acc[ROLL] += m.lean * m.calm;
    acc[PITCH] += m.nod * m.calm;

    // A rusher closing: he sinks a little and edges away.
    const braceTo = i.canThrow ? smooth((i.pressure - 0.4) / 0.6) * (1 - m.fast) : 0;
    m.brace += (braceTo - m.brace) * ease(h, braceTo > m.brace ? 5 : 8);
    if (braceTo > 0) m.braceSide += (Math.sin(i.pressureFrom) - m.braceSide) * ease(h, 4);
    acc[UP] -= 0.012 * m.brace * m.calm;
    acc[ROLL] -= 0.003 * m.brace * m.braceSide * m.calm;
    acc[PITCH] -= 0.0015 * m.brace * m.calm;

    watchFeet(i, h, live);

    // Standing set: now and then a shift of weight, stillness between.
    if (live && !m.moving && v < 0.4 && i.canThrow) {
      m.idle -= h;
      if (m.idle <= 0) {
        m.idles++;
        const k = 0.85 + 0.3 * dice(3, m.idles);
        if (m.idles % 3 === 2) fire(CLIPS.pat, k, 1, 1, IDLE);
        else { fire(CLIPS.shift, k, m.idleSide, 1, IDLE); m.idleSide = -m.idleSide; }
        m.idle = 0.8 + 0.5 * dice(4, m.idles);
      }
    }

    for (let k = 0; k < SLOTS; k++) {
      const s = slots[k];
      if (!s.clip) continue;
      s.t += h;
      if (s.out) s.fade *= Math.exp(-h * 14);
      if (s.amp < s.want) s.amp += (s.want - s.amp) * ease(h, 25);
      if (s.t >= s.clip.len || s.fade < 0.01) s.clip = null;
      else addClip(acc, s.clip, s.t, s.g, s.fade * s.amp * (s.kind === IDLE ? m.calm : 1));
    }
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
      if (live && i.speed > 1.1) {
        m.moving = true; m.top = m.peak = i.speed; m.topA = i.ahead; m.topR = i.right;
        m.ha = i.ahead / i.speed; m.hr = i.right / i.speed;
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
