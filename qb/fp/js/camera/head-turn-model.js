// How the head turns through a play-action fake (see head-turn.js).
//
// Unwind: the head opens one way, deep enough under center to put his back
// to the defense, lingers on the back at the mesh, and comes home the way
// it went. It never goes on round. The side is the one the play's first
// reads will be on, so the way home sweeps across them, and the head slows
// as it reaches the first of them before easing the rest of the way.
//
// The whole path is planned at the snap as a run of speed changes, each
// eased in and out, so speed has one peak going out and one coming home.
import { DOWNFIELD, DEG, clamp, lerp, smooth, wrap } from "./track.js";

// far    degrees off downfield at the deepest
// from   seconds after the snap the head starts round
// out    seconds it takes to get round
// hold   seconds after the fake ends that it starts home (before: negative)
// back   seconds after the fake ends that it is within 30 degrees of home
// top    fastest it turns, degrees a second
// dip    degrees the eyes drop toward the back
// pass   share of the player's own looking that moves the head while turned
export const TURNS = Object.freeze({
  center: Object.freeze({
    boot: Object.freeze({ far: 145, from: 0.03, out: 0.62, hold: -0.04, back: 0.55, top: 370, dip: 7, pass: 0.65 }),
    deep: Object.freeze({ far: 140, from: 0.04, out: 0.64, hold: 0.04, back: 0.64, top: 350, dip: 7, pass: 0.65 }),
    long: Object.freeze({ far: 150, from: 0.05, out: 0.7, hold: -0.08, back: 0.52, top: 350, dip: 8, pass: 0.65 }),
    quick: Object.freeze({ far: 130, from: 0.02, out: 0.52, hold: 0.06, back: 0.53, top: 390, dip: 5, pass: 0.7 }),
  }),
  gun: Object.freeze({
    boot: Object.freeze({ far: 80, from: 0.12, out: 0.46, hold: -0.1, back: 0.38, top: 280, dip: 6, pass: 0.7 }),
    deep: Object.freeze({ far: 60, from: 0.1, out: 0.4, hold: -0.18, back: 0.25, top: 240, dip: 7, pass: 0.75 }),
    long: Object.freeze({ far: 70, from: 0.1, out: 0.46, hold: -0.3, back: 0.2, top: 240, dip: 7, pass: 0.75 }),
    quick: Object.freeze({ far: 45, from: 0.08, out: 0.34, hold: 0, back: 0.36, top: 220, dip: 5, pass: 0.8 }),
  }),
});

export const UNWIND = Object.freeze({
  mark: 30 * DEG, // "back" is timed to this far off home
  deepest: 158 * DEG, // the planned path never goes past this
  knee: 150 * DEG, // past here the player's look is squeezed
  most: 172 * DEG, // and never reaches this
  least: 0.6, // least share of `far` travelled from a look already that way
  carry: 0.25, // share of the look at the snap that shifts the deepest point
  auto: 0.15, // share of the game's own turn on an upright phone let through
  creep: 0.07, // most share of the turn given back while lingering
  lens: 0.06, // share added to the lens while turned under center
});

// Coming home early: fastest aimed for (degrees a second), least and most seconds.
export const HURRIES = Object.freeze({
  throw: Object.freeze({ top: 520, least: 0.2, most: 0.55 }),
  move: Object.freeze({ top: 420, least: 0.24, most: 0.68 }),
  choose: Object.freeze({ top: 440, least: 0.24, most: 0.62 }),
  down: Object.freeze({ top: 360, least: 0.3, most: 0.75 }),
  off: Object.freeze({ top: 400, least: 0.24, most: 0.7 }),
});

const WEIGHTS = [3, 1.8, 1.1, 0.7, 0.5];

// ------------------------------------------------------------ the path

// Distance covered over a share u of a ramp from speed a to speed b.
const rampAt = (a, b, T, u) => T * (a * u + (b - a) * u * u * u * (1 - u / 2));

function path(t0) {
  return { segs: [], t: t0, x: 0, v: 0 };
}
function ramp(p, T, v) {
  if (!(T > 1e-6)) { p.v = v; return p; }
  p.segs.push({ t0: p.t, T, a: p.v, b: v, x: p.x });
  p.x += rampAt(p.v, v, T, 1);
  p.t += T;
  p.v = v;
  return p;
}
export function pathAt(p, t) {
  const segs = p.segs;
  if (!segs.length || t <= segs[0].t0) return 0;
  for (let k = segs.length - 1; k >= 0; k--) {
    const g = segs[k];
    if (t >= g.t0) return g.x + rampAt(g.a, g.b, g.T, Math.min(1, (t - g.t0) / g.T));
  }
  return 0;
}

// Out to `far` in T seconds: a brisk start and a longer arrival.
const RISE = 0.28, ARRIVE = 0.4;
const OUT_SHAPE = 1 / (1 - (RISE + ARRIVE) / 2);

// Home from `far`, starting at speed p.v, at top speed V. Slows to `slow`
// by the time `rest` is left, drifts there and eases to a stop.
function homeward(p, far, V, rest, slow, rise, fall) {
  const d = far - rest;
  let a = rise, b = fall;
  const need = ((p.v + V) / 2) * a + ((V + slow) / 2) * b;
  if (need > d) { a *= d / need; b *= d / need; }
  const cruise = Math.max(0, d - ((p.v + V) / 2) * a - ((V + slow) / 2) * b) / V;
  ramp(p, a, V);
  ramp(p, cruise, V);
  ramp(p, b, slow);
  p.settled = p.t;
  const T = rest / slow;
  ramp(p, T * 0.3, slow);
  ramp(p, T * 1.4, 0);
  return p;
}

// When the way home passes `left` radians off home.
function passes(p, far, left) {
  let lo = p.segs[0].t0, hi = p.t;
  for (let k = 0; k < 22; k++) {
    const m = (lo + hi) / 2;
    if (far - pathAt(p, m) > left) lo = m; else hi = m;
  }
  return hi;
}

// ------------------------------------------------------------ the play

const upright = (aspect) => (aspect > 0 ? clamp((0.95 - aspect) / 0.4, 0, 1) : 0);
const bearing = (from, x, y, ahead = 3) => wrap(Math.atan2(Math.max(from.y + ahead, y) - from.y, x - from.x) - DOWNFIELD);

// About where a receiver will be `T` seconds on.
function ahead(p, T) {
  const r = p.route || {};
  const top = ((p.attrs && p.attrs.speed) || 9) * (r.pace || 1);
  const acc = (p.attrs && p.attrs.accel) || 9;
  const run = Math.max(0, T - (r.delay || 0));
  const up = top / acc;
  let left = run < up ? 0.5 * acc * run * run : 0.5 * top * up + top * (run - up);
  let x = p.x, y = p.y, dx = 0, dy = 1;
  const pts = r.pts || [];
  for (let k = r.idx || 0; k < pts.length; k++) {
    const w = pts[k], d = Math.hypot(w.x - x, w.y - y);
    if (d < 1e-6) continue;
    dx = (w.x - x) / d; dy = (w.y - y) / d;
    if (d >= left) return { x: x + dx * left, y: y + dy * left };
    left -= d; x = w.x; y = w.y;
    if (w.stop) return { x, y };
  }
  return { x: x + dx * left, y: y + dy * left };
}

// About where the quarterback will be `T` seconds after the snap.
function qbAt(s, fake, set, T) {
  const a = s.qbStart || s.qb, b = s.dropTarget || a;
  const k = clamp(T / set, 0, 1) * smooth((T - fake) / 0.9);
  return { x: lerp(a.x, b.x, k), y: Math.min(a.y - 1, lerp(a.y, b.y, Math.min(1, k * 1.15))) };
}

// The reads that count, with where each will be seen as the head comes home.
function readsOf(play, at) {
  const s = play.s;
  const out = [];
  if (!s || !s.qb || !s.reads || !s.byId) {
    if (play.read) out.push({ at: play.read, later: play.read, w: WEIGHTS[0], id: null });
    return out;
  }
  const from = qbAt(s, play.fake, play.setTime, at), then = qbAt(s, play.fake, play.setTime, at + 0.4);
  const def = s.playDef || {};
  const held = def.holdEyes && s.byRole && s.byRole[def.holdEyes];
  for (const r of s.reads) {
    const p = s.byId[r.id];
    if (!p || !p.route || p.block || p.status === "blocking" || p.route.stalk) continue;
    // A back waiting in his check is still behind him.
    if (p.route.check || p.status === "check") continue;
    const q = ahead(p, at), q2 = ahead(p, at + 0.4);
    if (q.y < from.y) continue;
    let w = WEIGHTS[Math.min(out.length, WEIGHTS.length - 1)];
    if (held && p === held) w += 0.5;
    if (p.id === s.hotId && p.route.depth === "short") w += 0.4;
    out.push({ at: bearing(from, q.x, q.y), later: bearing(then, q2.x, q2.y), w, id: p.id });
  }
  return out;
}

// Whether the back is there to fake to, and when he draws level.
function meshOf(play) {
  const rb = play.rb, s = play.s;
  if (!rb || !s || !s.qb) return { there: !!rb, level: Infinity, runs: false };
  const q = s.qbStart || s.qb, h = rb.home || rb;
  const behind = q.y - h.y;
  if (behind < -1.5 || Math.abs(h.x - q.x) > 4) return { there: false, level: Infinity, runs: false };
  const delay = (rb.route && rb.route.delay) || 0;
  const runs = !(rb.route && rb.route.check) || !!rb.block;
  // Measured: a back six yards deep draws level a little after a second.
  const level = behind > 1.5 ? 0.45 + Math.max(0, behind - 1) / 8 + (runs ? 0 : delay) : 0.2;
  return { there: true, level, runs, behind };
}

// Which way to open: +1 left, -1 right.
function chooseWay(play, reads, mesh, look) {
  let lean = 0;
  for (const r of reads) lean += r.w * clamp(lerp(r.at, r.later, 0.4) / (30 * DEG), -1, 1);
  lean += (play.boot || 0) * 2.2;
  if (mesh.there) lean += (play.side || 0) * (play.stance === "gun" ? 1.2 : mesh.runs ? 0.6 : 0.3);
  // Already looking one way, he opens that way.
  lean += clamp(look / (35 * DEG), -2, 2) * 3 * smooth(Math.abs(look) / (12 * DEG));
  if (Math.abs(lean) < 0.05) return play.boot || play.side || 1;
  return Math.sign(lean);
}

// ------------------------------------------------------------ the plan

export function planTurn(play) {
  const T = TURNS[play.stance] && TURNS[play.stance][play.kind];
  if (!T) return null;
  const gain = clamp(Number.isFinite(play.gain) ? play.gain : 1, 0, 1);
  if (!(gain > 0)) return null;
  const center = play.stance === "center";
  const tall = upright(play.aspect);
  const fake = clamp(play.fake || 0.75, 0.3, 1.6);
  const set = Math.max(fake + 0.5, play.setTime || fake + 1);
  const look = clamp(play.look || 0, -1.3, 1.3);
  const mesh = meshOf(play);

  // Timing. A longer fake holds a little longer; a weaker turn is shorter.
  const ease = lerp(0.85, 1, gain);
  const from = T.from;
  let out = T.out * ease;
  let leave = fake + T.hold;
  let due = fake + T.back * ease + 0.05 * tall;
  // Start home as the back arrives; once he is by there is nothing to watch.
  if (center && mesh.there && mesh.runs) leave = Math.min(leave, mesh.level - 0.15);
  if (!center && play.kind !== "boot") leave = Math.min(leave, 0.65);
  // Home in good time for the earliest throws that count.
  due = Math.min(due, set - (play.kind === "quick" ? 0.36 : 0.62));
  due = Math.min(due, leave + 0.68);

  const reads = readsOf(play, due);
  // On an upright phone the game turns the look toward the reads itself.
  const auto = tall > 0.5 && Math.abs(look) < 0.2 && reads.length > 0;
  const aim = auto ? clamp(reads[0].at * 0.7, -1, 1) : look;
  const way = chooseWay(play, reads, mesh, auto ? aim * 0.6 : look);

  // How far.
  let far = T.far * DEG;
  if (center && play.trick) far = Math.max(far, 150 * DEG);
  // A narrow picture needs the head further round to find the back.
  if (center) far = lerp(far, Math.max(far, 145 * DEG), play.kind === "quick" ? 0 : tall);
  else far *= lerp(1, 0.85, tall);
  if (!mesh.there) far *= center ? 0.9 : 0.75;
  const top = T.top * DEG * lerp(1, 0.88, tall) * lerp(0.75, 1, gain);

  // The deepest point off downfield, and the travel there from the look.
  const own = look * way;
  let deep = far * gain + own * lerp(1, UNWIND.carry, gain);
  deep = clamp(deep, Math.min(own + far * gain * UNWIND.least, UNWIND.deepest), UNWIND.deepest);
  let travel = Math.max(8 * DEG, deep - own);

  // Fit the way out under the top speed.
  const room = Math.max(out, Math.min(out * 1.2, leave - from));
  out = clamp((travel * OUT_SHAPE) / top, out * 0.8, room);
  travel = Math.min(travel, (top * out) / OUT_SHAPE);
  const peak = from + out;
  leave = Math.max(leave, peak);

  // Where the head slows on the way home: just inside the first read, so
  // that he and the middle of the field are both in view.
  const scale = clamp(travel / (140 * DEG), 0.4, 1.1);
  const first = reads[0] || null;
  const rel = first ? (lerp(first.at, first.later, 0.5) - aim) * way : 0;
  const want = rel * lerp(0.6, 0.85, tall);
  const rest = clamp(want, 10 * DEG * scale, Math.min(lerp(28, 24, tall) * DEG, travel * 0.3));
  const mark = Math.max(rest, Math.min(UNWIND.mark, travel * 0.3));

  // Linger: give a little back while waiting.
  const wait = leave - peak;
  const creep = Math.min(UNWIND.creep * travel, wait * 20 * DEG * scale);
  const v0 = wait > 1e-3 ? (2 * creep) / wait : 0;
  const left = travel - creep;

  // Fit the way home to arrive on time.
  const budget = Math.max(0.32, due - leave);
  const quick = play.kind === "quick";
  const tail = (0.18 + 0.16 * clamp(rest / (28 * DEG), 0, 1)) * (quick ? 0.7 : 1) * lerp(0.8, 1, gain);
  const build = (V) => {
    const slow = Math.min(V * 0.5, rest / (tail * 0.6));
    const p = path(leave);
    p.v = v0;
    return homeward(p, left, V, rest, slow, 0.34 * budget + 0.03, 0.5 * budget + 0.05);
  };
  const timeTo = (V) => passes(build(V), left, mark) - leave;
  let lo = 1, hi = top, V = top;
  if (timeTo(top) < budget) {
    for (let k = 0; k < 16; k++) {
      const m = (lo + hi) / 2;
      if (timeTo(m) > budget) lo = m; else hi = m;
    }
    V = Math.max(hi, Math.min(top, 160 * DEG * lerp(0.7, 1, gain)));
  }
  const home = build(V);

  const go = path(from);
  const Vo = (travel * OUT_SHAPE) / out;
  ramp(go, out * RISE, Vo);
  ramp(go, out * (1 - RISE - ARRIVE), Vo);
  ramp(go, out * ARRIVE, 0);
  const drift = ramp(path(peak), wait, v0);

  return {
    way, look, travel, from, peak, leave, settled: home.settled, end: home.t, rest, creep: drift.x,
    go, drift, home, gain, tall, center,
    dip: T.dip * DEG * gain * lerp(1, 0.8, tall) * (mesh.there ? 1 : 0.5),
    pass: lerp(1, T.pass, gain),
    lens: center ? UNWIND.lens * gain * (1 - tall) : 0,
    speed: Math.max(Vo, V),
    read: first ? first.id : null,
    reads,
  };
}

// Radians travelled off the look at the snap, t seconds after it.
export function travelAt(P, t) {
  if (t <= P.from || t >= P.end) return 0;
  if (t < P.peak) return pathAt(P.go, t);
  if (t < P.leave) return P.travel - pathAt(P.drift, t);
  return Math.max(0, P.travel - P.creep - pathAt(P.home, t));
}

// Squeezes what lies past the knee.
function squeeze(a) {
  const { knee, most } = UNWIND;
  return a <= knee ? a : knee + (most - knee) * Math.tanh((a - knee) / (most - knee));
}

export function createModel() {
  let P = null, was = 0, kept = 0;
  return {
    unwind: true, // cut short, come home the way it went
    get plan() { return P; },
    begin(play) {
      P = planTurn(play);
      if (!P) return false;
      was = play.look || 0;
      kept = 0;
      return true;
    },
    step(i, out) {
      const t = i.t;
      if (!P || t >= P.end) { out.done = true; return; }
      const x = travelAt(P, t);
      const k = clamp(x / P.travel, 0, 1);
      // How firmly the turn holds the head.
      const grip = t < P.leave ? smooth((t - P.from) / (P.peak - P.from)) : smooth(k / 0.8);
      // What the player adds with his own look is let through in part.
      const moved = i.look - was;
      was = i.look;
      const share = !i.byHand && P.tall > 0.5 ? lerp(1, UNWIND.auto, P.gain) : P.pass;
      kept += moved * (1 - share);
      let drawn = i.look + P.way * x - grip * kept;
      const a = drawn * P.way;
      if (a > UNWIND.knee) drawn = P.way * lerp(a, squeeze(a), grip);
      out.yaw = drawn - i.look;
      out.home = 0;
      out.on = k;
      out.look = 1;
      // Eyes drop to the back and are up again before the receivers.
      const down = t < P.leave ? smooth(k) : smooth((k - 0.35) / 0.65);
      out.pitch = -P.dip * down;
      out.roll = 0;
      out.fov = P.lens * smooth(k);
    },
    hurry(why, left, speed) {
      const H = HURRIES[why] || HURRIES.off;
      const e = Math.abs(left);
      if (e < 1e-4) return 0.1;
      const v = clamp(speed, -12, 12) * Math.sign(left); // + still going out
      const top = H.top * DEG * lerp(1, 0.85, P ? P.tall : 0);
      // From rest the way home peaks at 1.875 times its mean speed.
      let T = clamp((1.875 * e) / top, H.least, H.most);
      if (v > 0) T = Math.max(H.least, Math.min(T, (1.2 * e) / v + 0.1));
      // Already coming home fast: finish before it would run past home.
      else if (v < 0) T = Math.min(T, (2.3 * e) / -v);
      return clamp(T, 0.1, 1);
    },
  };
}
