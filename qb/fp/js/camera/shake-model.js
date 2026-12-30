// The body under the helmet camera (see shake.js). Each footfall drives
// one set of damped springs for the torso, and a softer set for the head
// and neck rides on it. The eyes then take back part of what the head
// does, most of it while he reads. Cuts, starts, stops, plants and knocks
// each add one shaped swing, sized by how hard he moved or was hit.
// Self-contained, so it can be loaded from anywhere.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const num = (v) => (Number.isFinite(v) ? v : 0);
const six = () => new Float64Array(6);

const H = 1 / 240; // fixed step, seconds
const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;
const R = 0, A = 1, U = 2, Y = 3, P = 4, L = 5; // right, ahead, up, yaw, pitch, roll
const NAMES = ["right", "ahead", "up", "yaw", "pitch", "roll"];
// The host's limits (shake.js); this model bends under them.
const AIM = [0.04, 0.04, 0.06, 0.02, 0.03, 0.035];
const FREE = [0.06, 0.06, 0.1, 0.08, 0.09, 0.1];

// Natural frequency (Hz) of each spring; the neck is the softer.
const TORSO = [5, 5, 6, 5, 6, 5];
const NECK = [3.8, 3.8, 4.6, 3.8, 4.6, 3.8];
const ZETA = 0.65;
// How fully the eyes steady each channel.
const STEADY = [0.3, 0.3, 0.3, 1.15, 1, 0.8];

// Swing of the head in one step at a full run, before the eyes steady it.
const STEP = [0.002, 0.001, 0.003, 0.0045, 0.0215, 0.0135];
// Gentle modifiers by phase: [weight of the steps, share the eyes cancel].
const PHASE = Object.assign(Object.create(null), {
  line: [0, 0.7], drop: [1.08, 0.48], pocket: [0.97, 0.5], scramble: [1, 0.48],
  run: [1, 0.32], watch: [0, 0.6], down: [0, 0.5], over: [0, 0.6],
});

// One swing out and back: `up` seconds to the peak, `down` to come home,
// then a counter-swing of `back` times the peak lasting `tail` seconds.
function swing(up, down, back = 0, tail = 0) {
  const a = Math.round(up / H), b = Math.round(down / H), c = Math.round(tail / H);
  const e = new Float64Array(a + b + c + 1);
  for (let k = 0; k < a; k++) e[k] = Math.sin((Math.PI / 2) * (k / a)) ** 2;
  for (let k = 0; k < b; k++) e[a + k] = lerp(1, -back, smooth(k / b));
  for (let k = 0; k < c; k++) e[a + b + k] = -back * (1 - smooth(k / c));
  return e;
}
const SWING = {
  cut: swing(0.21, 0.26),
  dip: swing(0.13, 0.27),
  start: swing(0.1, 0.28),
  plant: swing(0.13, 0.2),
  hitch: swing(0.1, 0.17, 0.2, 0.14),
  knock: swing(0.08, 0.22, 0.05, 0.12),
  juke: swing(0.13, 0.24, 0.15, 0.2),
  follow: swing(0.13, 0.27),
  land: swing(0.14, 0.3),
};

// Moves he makes himself, as seen at their peak: [swing, up, yaw, pitch, roll].
const MOVE = {
  snap: [SWING.follow, -0.003, 0, -0.5 * DEG, 0],
  plant: [SWING.plant, -0.003, 0, -0.5 * DEG, 0.1 * DEG],
  hitch: [SWING.hitch, -0.003, 0, -0.45 * DEG, 0.12 * DEG],
  climb: [SWING.plant, -0.002, 0, -0.3 * DEG, 0.08 * DEG],
  throw: [SWING.follow, -0.004, 0.2 * DEG, -0.85 * DEG, 0.3 * DEG],
  slide: [SWING.land, -0.015, 0, -1.6 * DEG, 0],
  score: [SWING.land, 0.008, 0, 1.1 * DEG, 0],
  out: [SWING.land, -0.006, 0, -0.8 * DEG, 0],
};
const DIP = 0.82 * DEG; // a hard start or stop
const LEAN = 1.85 * DEG; // a firm cut past the line
const LEAN_AIM = 1.0 * DEG; // and while he can still throw
const SLIDE = 0.3 * DEG; // a step sideways in the pocket

// Contact at the host's usual strength, struck from his left:
// [strength, roll, pitch, yaw, whether the head snaps back, pitch delay,
// most pixels it may move the picture on a 720-line screen].
const BLOW = Object.assign(Object.create(null), {
  tackle: [1, 3.5 * DEG, 1.7 * DEG, 1.15 * DEG, true, 0.06, 33],
  break: [0.8, 2.9 * DEG, 1.4 * DEG, 1.0 * DEG, false, 0.06, 27],
  hit: [0.9, 2.35 * DEG, 1.25 * DEG, 0.9 * DEG, true, 0.06, 23],
  evade: [0.6, 1.9 * DEG, 1.0 * DEG, 0.18 * DEG, false, 0.08, 20],
});

function bank(spec) {
  const b = { x: six(), v: six(), k: six(), c: six() };
  spec.forEach((hz, n) => { const w = TAU * hz; b.k[n] = w * w; b.c[n] = 2 * ZETA * w; });
  return b;
}
function advance(b, n, goal, damp) {
  b.v[n] += (b.k[n] * (goal - b.x[n]) - b.c[n] * damp * b.v[n]) * H;
  b.x[n] += b.v[n] * H;
}
// How much of a swing at `hz` a spring of `hz0` passes on.
function pass(hz0, hz) {
  const r = hz / hz0, q = 1 - r * r, d = 2 * ZETA * r;
  return 1 / Math.sqrt(q * q + d * d);
}
// How far a swing at `hz` trails its drive through torso and neck.
function trail(hz0, hz) { const r = hz / hz0; return Math.atan2(2 * ZETA * r, 1 - r * r); }
const lag = (n, hz) => trail(TORSO[n], hz) + trail(NECK[n], hz);
const toward = (x, to, rate) => x + (to - x) * (1 - Math.exp(-rate * H));
// Straight to 70% of `most`, then bending under it.
function bound(x, most) {
  const m = Math.abs(x), knee = 0.7 * most;
  if (m <= knee) return x;
  return Math.sign(x) * (knee + (most - knee) * Math.tanh((m - knee) / (most - knee)));
}
// How hard a change of pace reads, from its acceleration.
const force = (a) => lerp(0.76, 1.08, smooth((a - 4) / 12));

const FEET = 0, CUT = 1, END = 2, KNOCK = 3;
const VOICES = 16;

export function createModel() {
  const torso = bank(TORSO), neck = bank(NECK);
  const [prev, now, goal, step, even, feet, cut, hits] = Array.from({ length: 8 }, six);
  const voices = Array.from({ length: VOICES }, () => ({ e: null, k: 0, g: six(), amp: 1, want: 1, fade: 1, out: 0, kind: 0, id: 0 }));
  const m = {};

  // -1..1, from the snap's seed alone.
  const dice = () => {
    m.seed = (m.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(m.seed ^ (m.seed >>> 15), 1 | m.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
  // Knocks draw from a stream of their own.
  const luck = () => {
    let t = Math.imul(m.salt ^ Math.imul(++m.knocks, 0x9e3779b1), 0x85ebca6b);
    t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
    return (((t ^ (t >>> 16)) >>> 0) / 4294967296) * 2 - 1;
  };
  // Gaze: the share of the head's motion the eyes turn back against.
  const counter = (n) => Math.min(0.85, STEADY[n] * m.gaze);

  // A swing that starts before its size is known grows into it.
  function play(e, kind, amp = 1, wait = 0) {
    let v = voices[0];
    for (let k = 0; k < VOICES; k++) {
      const w = voices[k];
      if (!w.e) { v = w; break; }
      if (w.fade * (1 - w.k / w.e.length) < v.fade * (1 - v.k / v.e.length)) v = w;
    }
    v.e = e; v.k = -Math.round(wait / H); v.g.fill(0);
    v.amp = v.want = amp; v.fade = 1; v.out = 0; v.kind = kind; v.id = ++m.ids;
    return v;
  }
  const alive = (v, id) => (v && v.e && v.id === id && !v.out ? v : null);
  function letGo(kind, rate = 18) {
    for (let k = 0; k < VOICES; k++) if (voices[k].e && voices[k].kind === kind) voices[k].out = Math.max(voices[k].out, rate);
  }
  function move(kind, size, group) {
    const M = MOVE[kind], v = play(M[0], group, size);
    v.g[U] = M[1]; v.g[Y] = M[2] * m.lead; v.g[P] = M[3]; v.g[L] = M[4] * m.lead;
    return v;
  }

  function reset(seed = 1) {
    for (const a of [torso.x, torso.v, neck.x, neck.v, prev, now, goal, step, feet, cut, hits]) a.fill(0);
    for (const v of voices) v.e = null;
    even.fill(1);
    Object.assign(m, {
      seed: (seed | 0) ^ 0x2545f491, salt: (seed | 0) ^ 0x51ed270b, knocks: 0, ids: 0, left: 0, fresh: true,
      gait: 0, foot: 1, going: false, len: 1, vary: 1, tilt: 1, nod: 1, surge: 0, rate: 3,
      speed: 0, top: 0, low: 0, weight: 0, mod: 1, gaze: 0.6, room: 0, lens: 1, tall: 1, damp: 1, open: 0,
      jit: 0, roll: 1, skewTo: 0, skew: 0, sway: 1, duck: 1, duckFor: 0, duckTo: 1,
      va: 0, vr: 0, fa: 0, fr: 0, along: 0, hard: 0, pace: 0, gain: 0, was: 0, dropped: 9, slide: 0, slid: 0,
      cut: null, cutId: 0, cutSide: 0, cutTop: 0, cutLow: 0, cutAge: 9, cutHeld: false, cutPace: 0, cutFrom: 0,
      cutDone: false, cutAt: 0, cutTail: 0, cutShare: 1, lastSide: 0, again: 9, againSide: 0,
      dip: null, dipId: 0, started: 9, stopped: 9, armed: true, halted: false, boost: 0, quiet: 0,
      since: 9, slipped: 9, plant: 0, planted: 9, press: 0, pressSide: 0, held: 0, calm: 1, share: 1,
    });
    m.foot = m.lead = dice() > 0 ? 1 : -1;
    m.bias = 0.03 * dice();
  }
  reset(1);

  function footfall() {
    m.foot = -m.foot;
    // A long step is partly made up by the next.
    m.jit = 0.14 * dice() - 0.4 * m.jit;
    m.len = 1 + m.jit;
    // Effort wanders over a few steps; each step differs a little more.
    m.surge = 0.75 * m.surge + 0.08 * dice();
    m.vary = 1 + m.surge + 0.07 * dice() + m.bias * m.foot;
    m.tilt = 1 + 0.15 * dice();
    m.nod = 1 + 0.06 * dice();
    for (let n = 0; n < 6; n++) {
      const hz = n === A || n === U || n === P ? m.rate : m.rate / 2;
      even[n] = clamp(1 / (pass(TORSO[n], hz) * pass(NECK[n], hz)), 0.7, 2.5);
    }
    // Lead the sway so that the head is highest as it rolls furthest.
    m.skewTo = (0.5 * (lag(P, m.rate) - 1.5 * Math.PI) - lag(L, m.rate / 2)) / Math.PI;
  }
  function duck(to, secs) {
    m.duckTo = m.duckFor > 0 ? Math.min(m.duckTo, to) : to;
    m.duckFor = Math.max(m.duckFor, secs);
  }

  // A blow from `from` radians off his look (+ left) throws him away.
  function blow(kind, k, from, i) {
    const B = BLOW[kind], juke = kind === "evade";
    if ((juke || kind === "break") && m.slipped < 0.25) return; // two at once are one
    if (juke || kind === "break") m.slipped = 0;
    const front = Math.cos(from), off = Math.sin(from), wide = Math.abs(off);
    // Struck square on, he still gives to one side.
    const side = wide < 0.15 ? m.lead : Math.sign(off);
    const odd = 1 + 0.07 * luck();
    let size = clamp(k / B[0], 0.5, 1.2) * odd;
    if (juke) size *= lerp(0.7, 1, smooth((m.top - 2.5) / 4));
    else if (i.canThrow) size *= 0.6 + 0.5 * m.room;
    else if (kind === "tackle") size *= lerp(0.93, 1.04, smooth(m.top / 7));
    const across = juke ? lerp(0.8, 1, wide) : lerp(0.66, 1, wide);
    // Hit from in front the head snaps back; otherwise it dips.
    const nod = B[4] ? (front < -0.3 ? -0.9 : 1) : -1;
    let roll = -side * B[1] * size * across * (1 + 0.05 * luck());
    let pitch = nod * B[2] * size * lerp(0.85, 1.2, Math.abs(front)) * (1 + 0.05 * luck());
    let yaw = -side * B[3] * size * across * (1 + 0.08 * luck());
    const e = juke ? SWING.juke : SWING.knock, wait = Math.round(B[5] / H);
    // The worst they add up to on either side of the screen.
    let px = 0;
    for (let n = 0; n < 60; n += 2) {
      const a = e[n], b = n >= wait ? e[n - wait] : 0;
      px = Math.max(px, Math.hypot(739 * yaw * a, 554 * Math.abs(pitch) * b + 320 * Math.abs(roll) * a));
    }
    const fit = Math.min(1, (B[6] * lerp(1, odd, 0.5)) / (px * m.lens * (1 + 0.3 * (m.tall - 1)) || 1));
    roll *= fit; pitch *= fit; yaw *= fit;
    letGo(FEET, 30); letGo(CUT, 14); letGo(END, 30); letGo(KNOCK, 30);
    const v = play(e, KNOCK);
    v.g[L] = roll; v.g[Y] = yaw; v.g[R] = -roll * 0.1; v.g[A] = -0.004 * front * size;
    const w = play(e, KNOCK, 1, B[5]);
    w.g[P] = pitch; w.g[U] = -0.006 * size;
    m.since = 0; m.plant = 0;
    duck(juke ? 0.4 : 0.15, juke ? 0.3 : 0.2);
  }

  function dip(size, e = SWING.dip) {
    letGo(FEET, 20);
    const v = play(e, FEET, size);
    v.g[P] = -DIP; v.g[U] = -0.003;
    m.dip = v; m.dipId = v.id;
    if (size > 0.4) duck(0.5, 0.2);
    return v;
  }
  function plant() {
    m.plant = 0;
    if (m.stopped < 0.3) { m.planted = 0; return; }
    letGo(FEET, 20);
    move("plant", 1, FEET);
    duck(0.1, 0.3);
    m.planted = 0; m.stopped = 0; m.halted = true; m.armed = true; m.low = m.speed;
  }

  function event(e, i) {
    const k = clamp(Number.isFinite(e.strength) ? e.strength : 1, 0, 1.5);
    const kind = e.kind, v = clamp(num(i.speed), 0, 12);
    if (BLOW[kind]) return blow(kind, k, num(e.from), i);
    switch (kind) {
      case "snap": move(kind, k, FEET); m.quiet = 0.6; break;
      case "plant":
        // Settles at once, unless he is carrying on through it.
        if (v < 4.2 || m.along < -4) plant(); else m.plant = 0.6;
        break;
      case "hitch": case "climb":
        letGo(FEET, 20); move(kind, k, FEET);
        duck(kind === "hitch" ? 0.25 : 0.6, kind === "hitch" ? 0.3 : 0.15);
        m.quiet = 0.5;
        break;
      case "go": {
        // The motion itself makes the dip. This only backs it up.
        m.plant = 0; m.boost = 1;
        const d = alive(m.dip, m.dipId);
        if (d && m.started < 0.3) d.want = Math.max(d.want, 1) * 1.08;
        else if (m.started > 1.2 && v < 5) { dip(0.92); m.started = 0; m.armed = false; m.halted = false; m.top = v; }
        break;
      }
      case "throw":
        letGo(FEET, 25); letGo(CUT, 25);
        move(kind, 0.4 + 0.6 * k, END);
        break;
      case "slide": case "score": case "out":
        letGo(FEET, 25); letGo(CUT, 25);
        move(kind, k, END);
        break;
      default: break; // `cross`: the stride grows on its own
    }
  }

  // ---- cuts: one lean as sideways acceleration sets in
  function watchCuts(live, v, aim) {
    const a = m.fr, mag = Math.abs(a), side = a > 0 ? 1 : -1;
    m.cutAge += H; m.again += H;
    if (!live) { m.cutSide = 0; return; }
    const push = Math.hypot(m.fa, m.fr) || 1;
    // Braking straight back along his path is a stop more than a cut.
    const braking = smooth((-m.along / push - 0.7) / 0.25) * smooth((-m.along - 4) / 6);
    const firm = smooth((mag - 3.5) / 4) * lerp(0.95, 1.05, smooth((mag - 8) / 14));
    let c = alive(m.cut, m.cutId);
    if (m.cutSide) {
      const s = a * m.cutSide;
      if (s > m.cutTop) m.cutTop = m.cutLow = s; else m.cutLow = Math.min(m.cutLow, s);
      // Over, or a fresh push the same way.
      if (s < 2.5 || (m.cutAge > 0.45 && s > m.cutLow + 3.5 && m.cutLow < 0.65 * m.cutTop) || (m.cutAge > 0.3 && s > m.cutLow + 6 && m.cutLow < 0.4 * m.cutTop)) m.cutSide = 0;
    }
    if (!m.cutSide) {
      if (mag < 4.5) return;
      // The tail of a hard turn past square pushes back a little.
      m.cutTail = side !== m.lastSide && m.cutAge < 0.45 ? m.cutTop : 0;
      m.cutSide = m.lastSide = side; m.cutTop = m.cutLow = mag; m.cutAge = 0;
      m.cutDone = m.since < 0.3;
      m.cutPace = Math.max(v, m.top); m.cutFrom = m.was; m.cutHeld = false;
    }
    // A drop cut short can jump; that is no cut.
    if (m.dropped > 0 && m.dropped < 0.15 && m.top - v > 1 && m.cutAge < 0.25) {
      if (c && m.cutDone && m.cutAge - m.cutAt < 0.1) { c.out = 20; c = null; }
      m.cutDone = true; m.cutHeld = false;
      return;
    }
    if (braking > 0.5 && m.cutAge < 0.25) m.cutHeld = true;
    const pace = smooth((m.cutPace - 3.3) / 2.7);
    let size = firm * pace * (1 - (aim ? 0.4 : 0.25) * braking);
    if (m.cutTail) size *= smooth((m.cutTop / m.cutTail - 0.3) / 0.3);
    // Setting off sideways leans less than cutting at speed.
    const off = 1 - smooth((m.cutFrom - 2) / 3);
    if (off > 0) size = Math.max(size * (1 - 0.6 * off), 0.3 * firm * off * smooth((v - 3.5) / 0.5));
    if (!m.cutDone) {
      if (m.cutAge > (off > 0.5 ? 0.6 : 0.4)) { m.cutDone = true; return; }
      if (size < 0.08) return;
      m.cutDone = true; m.cutAt = m.cutAge;
      // A second lean the same way soon after is a little lighter.
      m.cutShare = side === m.againSide ? lerp(0.7, 1, smooth((m.again - 0.6) / 0.6)) : 1;
      m.again = 0; m.againSide = side; size *= m.cutShare;
      if (c) c.out = 16;
      c = play(SWING.cut, CUT, size);
      c.g[L] = -side * lerp(LEAN_AIM, LEAN, aim ? m.open : 1);
      m.cut = c; m.cutId = c.id;
      return;
    }
    const age = m.cutAge - m.cutAt;
    size *= m.cutShare;
    if (c && age < 0.2 && size > c.want) c.want = size;
    // Out the far side of a reversal: lean into the new way.
    if (m.cutHeld && m.along > 3 && v > 0.8) {
      m.cutHeld = false; m.cutFrom = m.cutPace;
      size = firm * pace;
      if (c && age < 0.2) c.want = Math.max(c.want, size);
      else if (size > 0.1) {
        if (c) c.out = 16;
        c = play(SWING.cut, CUT, size * (aim ? 0.8 : 0.7));
        c.g[L] = -side * lerp(LEAN_AIM, LEAN, aim ? m.open : 1);
        m.cut = c; m.cutId = c.id; m.cutAt = m.cutAge;
      }
      m.halted = false; m.top = Math.max(m.top, 0.8 * m.cutPace);
    }
  }

  // ---- starts and stops, read from how his speed changes
  function watchPace(live, v, i) {
    m.started += H; m.stopped += H; m.planted += H; m.quiet -= H;
    m.boost *= Math.exp(-H * 1.5);
    if (!live) { m.top = m.low = 0; m.dropped = 9; m.armed = true; m.halted = false; m.plant = 0; return; }
    const drop = i.phase === "drop";
    m.dropped = drop ? 0 : m.dropped + H;
    if (m.plant > 0) {
      m.plant -= H;
      if (v < 3.5 || (v < 5 && m.gain < -6)) plant();
      else if (m.plant <= 0) m.plant = 0;
    }
    m.was = toward(m.was, v, v > m.was ? 2.5 : 6);
    m.hard = Math.max(Math.abs(m.gain), m.hard * Math.exp(-H * 4));
    // A start: out of a walk or a stand and into a run.
    if (!m.armed && m.started > 1.1 && (v < 3 || (m.gain < 1 && v < 4.5))) { m.armed = true; m.low = v; }
    if (m.armed) {
      m.low = Math.min(v, toward(m.low, v, 1.2));
      // Only once he is past the pace of a step in the pocket.
      if (v > 3.8 && m.gain > 4 && v - m.low > 1.2 && m.low < 4.6) {
        m.armed = false; m.halted = false; m.top = v;
        const scripted = drop && m.va < 0.3;
        if (!scripted && m.since > 0.3) {
          const size = force(m.hard) * (m.stopped < 0.35 ? 0.5 : 1) * (1 + 0.08 * m.boost);
          dip(size, SWING.start); m.started = 0;
        } else if (scripted) m.started = Math.min(m.started, 0.6);
      }
    } else {
      const d = alive(m.dip, m.dipId);
      if (d && m.started < 0.15 && m.gain > 0) d.want = Math.max(d.want, force(m.hard));
    }
    // A stop.
    if (v > m.top) m.top = v; else m.top = toward(m.top, v, 1.2);
    if (m.halted && ((v > 2.5 && m.gain > 2) || (m.stopped > 1 && v > 2))) { m.halted = false; m.top = v; }
    if (!m.halted && m.top > 2) {
      const lost = m.top - v, soon = v + 0.3 * Math.min(0, m.gain);
      if ((lost > 0.22 * m.top && m.gain < -5 && soon < 0.5 * m.top) || lost > 0.6 * m.top) {
        m.halted = true;
        if (m.plant > 0) plant();
        else if (!drop && m.dropped > 0.2 && m.quiet <= 0 && m.planted > 0.5 && m.since > 0.3) {
          dip(lerp(0.12, 1, smooth((m.top - 3.6) / 2.8)) * force(m.hard));
          m.stopped = 0;
        }
        m.armed = true; m.low = v;
      }
    }
  }

  function tick(i) {
    const ph = PHASE[i.phase] || PHASE.over;
    const aim = !!i.canThrow, live = aim || i.phase === "run";
    const speed = live ? clamp(num(i.speed), 0, 12) : 0, effort = clamp(num(i.effort), 0, 1.25);
    const winding = aim && (!!i.holding || !!(i.s && i.s.throwQueue));
    m.since += H; m.slipped += H;
    m.speed = toward(m.speed, speed, 20);
    // How fast his pace changes, read from speed alone.
    m.pace = toward(m.pace, speed, 12);
    m.gain = toward(m.gain, clamp(12 * (speed - m.pace), -30, 30), 30);
    m.fa = toward(m.fa, live ? clamp(num(i.push), -30, 30) : 0, 40);
    m.fr = toward(m.fr, live ? clamp(num(i.pushRight), -30, 30) : 0, 40);
    if (speed > 0.3) {
      const va = num(i.ahead) / speed, vr = num(i.right) / speed;
      m.va = toward(m.va, va, 10); m.vr = toward(m.vr, vr, 10);
      m.along = m.fa * va + m.fr * vr;
    } else m.along = toward(m.along, 0, 20);
    const sp = m.speed, back = smooth(-m.va), across = Math.abs(m.vr);
    const fast = smooth((sp - 3.5) / 3);

    // The phase only nudges, and less the harder he runs.
    const mod = live ? lerp(ph[0], 1, fast) : ph[0];
    const gaze = winding ? 0.8 : live ? lerp(aim ? lerp(ph[1], 0.48, fast) : 0.48, ph[1], m.open) : ph[1];
    const room = aim ? 0.5 * smooth((effort - 0.5) / 0.5) : i.phase === "line" ? 0 : 1;
    const lens = clamp(Math.tan(((num(i.fov) || 66) * Math.PI) / 360) / 0.6494, 0.8, 1.15);
    // An upright phone widens the lens afterwards; make up part of that.
    const aspect = num(i.aspect);
    const tall = aspect > 0 && aspect < 1 ? clamp(Math.sqrt(0.7846 / aspect), 1, 1.3) : 1;
    const open = i.phase === "run" ? 1 : 0;
    if (m.fresh) {
      m.mod = mod; m.gaze = gaze; m.room = room; m.lens = lens; m.tall = tall; m.open = open; m.fresh = false;
      m.top = m.low = m.speed = m.was = m.pace = speed; m.armed = speed < 4;
    }
    m.mod = toward(m.mod, mod, 6);
    if (m.since > 0.25) { m.gaze = toward(m.gaze, gaze, winding ? 10 : 5); m.lens = toward(m.lens, lens, 10); m.tall = toward(m.tall, tall, 10); }
    m.room = room === 1 ? 1 : toward(m.room, room, room < m.room ? 14 : 8);
    if (live) m.open = toward(m.open, open, 5); // the stride grows past the line
    m.held = toward(m.held, winding ? 1 : 0, 12);

    watchPace(live, speed, i);
    watchCuts(live, speed, aim);

    // ---- gait: cadence and stride from speed, shorter steps backward
    const cadence = (2.5 + 0.24 * Math.min(sp, 9)) * (1 + 0.08 * back + 0.04 * across);
    // Slowing, the stride lightens ahead of him.
    const felt = Math.max(0, sp + 0.15 * Math.min(0, m.along) * smooth((-m.along - 3) / 5));
    const walk = (0.3 + 0.14 * back) * smooth((felt - 0.3) / 2);
    const run = (0.7 - 0.24 * back) * clamp((felt - 2) / 6, 0, 1) ** 0.85;
    // The last steps of a drop give way to the plant.
    const ending = i.phase === "drop" && m.along < -2 ? smooth((num(i.drop) - 0.88) / 0.12) : 0;
    const w = live ? (walk + run) * m.mod * (1 - 0.35 * m.held) * (1 - 0.7 * ending) : 0;
    m.weight = toward(m.weight, w, !live ? 25 : w > m.weight ? 12 : 14);
    if (sp > 1) m.rate = cadence;
    if (!m.going && live && sp > 0.6) { m.going = true; m.gait = 0; footfall(); m.skew = m.skewTo; m.roll = m.vary * m.tilt; }
    if (m.going) {
      m.gait += (m.rate * H) / m.len;
      if (m.gait >= 1) {
        m.gait -= 1;
        if (sp < 0.5 || !live) m.going = false; else footfall();
      }
    }
    // The leg takes his weight and gives it back. The bob crosses zero
    // as the feet change; the sway eases from one step's size to the next.
    const load = m.going ? m.weight * m.vary : 0;
    const sink = load * Math.sin(TAU * m.gait);
    m.roll = toward(m.roll, m.vary * m.tilt, 12);
    m.skew = toward(m.skew, m.skewTo, 6);
    const side = m.going ? m.foot * m.weight * m.roll * Math.sin(Math.PI * (m.gait - m.skew)) : 0; // + over the right foot
    step[U] = -sink * STEP[U];
    step[A] = -sink * STEP[A] * Math.max(0, m.va);
    step[R] = side * STEP[R];
    step[P] = -sink * STEP[P] * m.nod;
    step[L] = -side * STEP[L] * m.sway;
    step[Y] = side * STEP[Y] * lerp(0.5, 1, m.open);

    // ---- a brace under pressure
    m.press = toward(m.press, aim ? clamp(num(i.pressure), 0, 1) : 0, 4);
    if (i.pressure > 0.05) m.pressSide = toward(m.pressSide, Math.sin(num(i.pressureFrom)), 4);
    goal[R] = 0.002 * m.press * m.pressSide;
    goal[L] = -0.006 * m.press * m.pressSide;

    // ---- a small lean into a step sideways in the pocket
    const r = live ? num(i.right) : 0;
    m.slid = Math.abs(r) > 0.5 && r * m.slide <= 0 ? m.slid + H : 0;
    const slide = aim && i.phase !== "drop" ? Math.sign(r) * SLIDE * smooth((Math.abs(r) - 0.5) / 2.3) * (1 - smooth((Math.max(sp, m.top) - 3.6) / 1.5)) * (1 - 0.6 * smooth((m.slid - 0.6) / 0.8)) : 0;
    m.slide = toward(m.slide, -slide, 10);

    // ---- the swings
    m.duckFor -= H;
    const to = m.duckFor > 0 ? m.duckTo : 1;
    m.duck = toward(m.duck, to, to < m.duck ? (m.since < 0.1 ? 60 : 30) : m.since < 0.6 ? 7 : 9);
    // Behind the line he levels out as he pulls up or winds up.
    let calm = 1 - 0.8 * m.held;
    if (aim && m.halted) calm *= 0.45 + 0.55 * smooth((speed - 1) / 3);
    if (live) m.calm = toward(m.calm, calm, 14); else letGo(CUT, 14);
    feet.fill(0); cut.fill(0); hits.fill(0);
    for (let k = 0; k < VOICES; k++) {
      const v = voices[k];
      if (!v.e) continue;
      v.k++;
      if (v.out) v.fade *= Math.exp(-v.out * H);
      if (v.k >= v.e.length || v.fade < 0.005) { v.e = null; continue; }
      if (v.k < 0) continue;
      v.amp = toward(v.amp, v.want, 30);
      const x = v.e[v.k] * v.amp * v.fade, into = v.kind === FEET ? feet : v.kind === CUT ? cut : hits;
      for (let n = 0; n < 6; n++) into[n] += x * v.g[n];
    }

    // Behind the line a dip and a lean at once share the room.
    const both = aim ? smooth(Math.abs(feet[P]) / DIP) * smooth(Math.abs(cut[L]) / LEAN_AIM) : 0;
    m.share = toward(m.share, 1 - 0.3 * both, 30);
    // The stride's sway gives way a little to a lean.
    m.sway = toward(m.sway, 1 - 0.3 * smooth(Math.abs(cut[L]) / (0.8 * DEG)), 15);

    // ---- torso, then head and neck riding on it, then the eyes
    m.damp = toward(m.damp, live ? 1 : 1.25, 8);
    for (let n = 0; n < 6; n++) {
      advance(torso, n, goal[n] + step[n] * even[n], m.damp);
      advance(neck, n, torso.x[n], m.damp);
      const x = neck.x[n];
      let seen = (x - counter(n) * x) * m.duck + (feet[n] * (1 - 0.5 * m.held) + cut[n] * m.calm) * m.share;
      if (n === L) seen += m.slide * (1 - m.held);
      let hit = hits[n];
      if (n >= 3) {
        seen *= m.lens; hit *= m.lens;
        if (n !== L) { seen *= m.tall; hit *= 1 + 0.3 * (m.tall - 1); }
      }
      prev[n] = now[n];
      now[n] = bound(seen + hit, 0.92 * lerp(AIM[n], FREE[n], m.room));
    }
  }

  return {
    reset,
    step(i, out) {
      m.left += clamp(num(i.dt), 0, 0.1);
      if (i.events && i.events.length) {
        if (m.fresh) tick(i); // take his bearings first
        for (let n = 0; n < i.events.length; n++) event(i.events[n], i);
      }
      while (m.left >= H - 1e-9) { m.left -= H; tick(i); }
      const k = clamp(m.left / H, 0, 1);
      for (let n = 0; n < 6; n++) out[NAMES[n]] = prev[n] + (now[n] - prev[n]) * k;
      out.fov = 0;
    },
  };
}
