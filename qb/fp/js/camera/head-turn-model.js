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
// done   seconds after the fake ends that it is home at the latest
// top    fastest it turns, degrees a second
// lean   most degrees off home that it slows at, on the first read
// dip    degrees the eyes drop toward the back
// pass   share of the player's own looking that moves the head while turned
//
// `back` falls by the earliest throw that earns credit (0.32 s after a quick
// fake, 0.67 boot, 0.82 long, 1.07 deep) and `done` before the earliest
// recommended one (0.4 s later). Deep shots come home sooner than that, to
// see the middle safety's move.
const turn = (far, from, out, hold, back, done, top, lean, dip, pass) => Object.freeze({ far, from, out, hold, back, done, top, lean, dip, pass });
export const TURNS = Object.freeze({
  center: Object.freeze({
    boot: turn(152, 0.02, 0.7, 0.1, 0.62, 1.0, 350, 16, 7, 0.6),
    deep: turn(140, 0, 0.8, 0.16, 0.8, 1.18, 278, 22, 7, 0.6),
    long: turn(148, 0.02, 0.86, 0.02, 0.74, 1.14, 278, 22, 7, 0.6),
    quick: turn(84, 0, 0.44, -0.03, 0.28, 0.64, 285, 14, 4, 0.65),
  }),
  gun: Object.freeze({
    boot: turn(45, 0.08, 0.44, -0.17, 0.3, 0.7, 190, 12, 4, 0.7),
    deep: turn(44, 0.05, 0.42, -0.27, 0.12, 0.42, 190, 12, 4, 0.75),
    long: turn(44, 0.06, 0.44, -0.42, 0.02, 0.32, 190, 12, 4, 0.75),
    quick: turn(34, 0.04, 0.34, -0.07, 0.25, 0.5, 170, 10, 3.5, 0.8),
  }),
});

export const UNWIND = Object.freeze({
  mark: 30 * DEG, // "back" is timed to this far off home
  deepest: 164 * DEG, // the planned path never goes past this
  knee: 160 * DEG, // past here the player's look is squeezed
  most: 175 * DEG, // and never reaches this
  across: 176 * DEG, // deepest on a narrow picture, opening away from the back
  least: 0.6, // least share of `far` travelled from a look already that way
  carry: 0.25, // share of the look at the snap that shifts the deepest point
  creep: 0.07, // most share of the turn given back while lingering
  lens: 0.06, // share added to the lens while turned under center
  weak: 1.7, // a weaker turn shrinks by gain to this power
});

const WEIGHTS = [3.4, 1.8, 1.1, 0.7, 0.5];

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
function pathAt(p, t) {
  const segs = p.segs;
  if (!segs.length || t <= segs[0].t0) return 0;
  for (let k = segs.length - 1; k >= 0; k--) {
    const g = segs[k];
    if (t >= g.t0) return g.x + rampAt(g.a, g.b, g.T, Math.min(1, (t - g.t0) / g.T));
  }
  return 0;
}

// Out to `far` in T seconds: a brisk start and a longer arrival.
const RISE = 0.3, ARRIVE = 0.36;
const OUT_SHAPE = 1 / (1 - (RISE + ARRIVE) / 2);

// Home from `far`, starting at speed p.v, at top speed V. Slows by the
// time `rest` is left, drifts there and eases to a stop over `tail` seconds.
const DRIFT = 0.2; // share of the tail drifted at one speed
function homeward(p, far, V, rest, tail, rise, fall) {
  const slow = Math.min(V * 0.7, rest / (tail * (DRIFT + (1 - DRIFT) / 2)));
  const d = far - rest;
  let a = rise, b = fall;
  const need = ((p.v + V) / 2) * a + ((V + slow) / 2) * b;
  if (need > d) { a *= d / need; b *= d / need; }
  const cruise = Math.max(0, d - ((p.v + V) / 2) * a - ((V + slow) / 2) * b) / V;
  ramp(p, a, V);
  ramp(p, cruise, V);
  ramp(p, b, slow);
  p.settled = p.t;
  const T = rest / slow / (DRIFT + (1 - DRIFT) / 2);
  ramp(p, T * DRIFT, slow);
  ramp(p, T * (1 - DRIFT), 0);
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
// Half the width of the picture, as halfAcross in view.js has it.
function halfAcross(aspect) {
  const a = aspect > 0 ? aspect : 16 / 9;
  const half = Math.tan(33 * DEG) * a;
  return Math.atan(a < 1 ? Math.max(half, Math.min(Math.tan(27 * DEG), Math.tan(49 * DEG) * a)) : half);
}
const bearing = (from, x, y, ahead = 2) => wrap(Math.atan2(Math.max(from.y + ahead, y) - from.y, x - from.x) - DOWNFIELD);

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

// About where the quarterback will be `T` seconds after the snap: a yard
// back through the fake, then off toward where he sets.
function qbAt(s, fake, T) {
  const a = s.qbStart || s.qb, b = s.dropTarget || a;
  const u = Math.max(0, T - fake - 0.1);
  const run = u < 0.6 ? (u * u * 5.6) / 1.2 : 5.6 * (u - 0.3);
  const dx = b.x - a.x, dy = b.y - (a.y - 1), d = Math.hypot(dx, dy) || 1;
  const k = Math.min(1, run / d);
  return { x: a.x + dx * k, y: a.y - 1 + dy * k };
}

// The reads that count, with where each will be seen as the head comes home.
function readsOf(play, at) {
  const s = play.s;
  const out = [];
  if (!s || !s.qb || !s.reads || !s.reads.length || !s.byId) {
    if (play.read) out.push({ at: play.read, later: play.read, w: WEIGHTS[0], id: null });
    return out;
  }
  const from = qbAt(s, play.fake, at), then = qbAt(s, play.fake, at + 0.4);
  const def = s.playDef || {};
  // The man the play has him watch through the fake comes first.
  const held = def.holdEyes && s.byRole && s.byRole[def.holdEyes];
  const men = s.reads.map((r) => s.byId[r.id]).filter((p) => p && p.route && !p.block && p.status !== "blocking" && !p.route.stalk
    // A back waiting in his check is still behind him.
    && !p.route.check && p.status !== "check");
  if (held && men.includes(held)) men.unshift(men.splice(men.indexOf(held), 1)[0]);
  for (const p of men) {
    const q = ahead(p, at), q2 = ahead(p, at + 0.4);
    if (q.y < from.y) continue;
    let w = WEIGHTS[Math.min(out.length, WEIGHTS.length - 1)];
    if (p.id === s.hotId && p.route.depth === "short") w += 0.4;
    out.push({ at: bearing(from, q.x, q.y), later: bearing(then, q2.x, q2.y), w, id: p.id });
  }
  return out;
}

// About where the game turns the look on an upright phone (openingYaw in
// view.js, which this file can't import).
function openingOf(play) {
  const s = play.s;
  if (!s || !s.qb || !s.reads || !s.byId || !Number.isFinite(s.los)) return play.read || 0;
  const until = Math.max(1, (play.setTime || 1) + 0.3);
  const far = 3 + 7 * (until - (play.snap || 0.2) * 0.8);
  const fromY = Math.min(s.qb.y, s.los - 6);
  const all = [];
  for (const r of s.reads) {
    const p = s.byId[r.id];
    if (!p || p.routeKey === "block" || p.routeKey === "stalk" || p.routeKey === "mesh" || p.status === "blocking" || p.screenBlock || (p.route && (p.route.block || p.route.stalk || p.route.mesh))) continue;
    let x = p.x, y = p.y, left = far;
    const pts = (p.route && p.route.pts) || [];
    for (let k = (p.route && p.route.idx) || 0; k < pts.length && left > 0; k++) {
      const d = Math.hypot(pts[k].x - x, pts[k].y - y);
      if (d >= left) { x += ((pts[k].x - x) * left) / d; y += ((pts[k].y - y) * left) / d; break; }
      left -= d; x = pts[k].x; y = pts[k].y;
    }
    all.push(wrap(Math.atan2(Math.max(fromY + 5, y) - fromY, x - s.qb.x) - DOWNFIELD));
  }
  if (!all.length) return 0;
  const reach = halfAcross(play.aspect) * 0.72, a = all[0];
  let want = a, top = -1;
  for (const other of all) {
    for (const c of [(a + other) / 2, a, other]) {
      if (Math.abs(c - a) > reach) continue;
      const n = all.reduce((t, v, i) => t + (Math.abs(v - c) <= reach ? 1 + (i < 2 ? 0.6 : 0) : 0), 0) - Math.abs(c) * 0.2;
      if (n > top + 1e-6) { top = n; want = c; }
    }
  }
  return Math.abs(want) < 0.1 ? 0 : clamp(want, -1.1, 1.1);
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

// Which way to open: +1 left, -1 right. `aim` is where the game will turn
// the look on an upright phone, or 0.
function chooseWay(play, reads, mesh, look, aim) {
  let lean = 0;
  const quick = play.kind === "quick";
  reads.forEach((r, k) => {
    const w = quick && k > 0 ? r.w * 0.4 : r.w;
    lean += w * clamp(lerp(r.at, r.later, 0.5) / (25 * DEG), -1, 1);
  });
  if (mesh.there && play.stance === "gun") lean = lean * 0.5 + (play.side || 0) * 3; // a glance at the back
  else {
    // A boot leans to the side he rolls to, unless a shift before the snap
    // has taken his first read across.
    lean += (play.boot || 0) * 1.5;
    if (mesh.there) lean += (play.side || 0) * (mesh.runs ? 0.6 : 0.3);
  }
  // On a phone, home is where the game is taking the look.
  lean += clamp(aim / (10 * DEG), -1, 1) * 8;
  // Already looking well off to one side, he opens that way.
  lean += clamp(look / (30 * DEG), -1.5, 1.5) * 8 * smooth(Math.abs(look) / (15 * DEG)) + Math.sign(look) * 6 * smooth((Math.abs(look) - 12 * DEG) / (8 * DEG));
  if (Math.abs(lean) < 0.05) return play.boot || play.side || 1;
  return Math.sign(lean);
}

// ------------------------------------------------------------ the plan

export function planTurn(play) {
  // From the pistol the back is behind him too.
  const pistol = play.stance === "gun" && !!play.s && !!play.s.formDef && play.s.formDef.qb === "pistol";
  const stance = pistol ? "center" : play.stance;
  const T = TURNS[stance] && TURNS[stance][play.kind];
  if (!T) return null;
  const gain = clamp(Number.isFinite(play.gain) ? play.gain : 1, 0, 1);
  if (!(gain > 0)) return null;
  const center = stance === "center";
  const size = Math.pow(gain, UNWIND.weak);
  const tall = upright(play.aspect);
  const fake = clamp(play.fake || 0.75, 0.3, 1.6);
  const set = Math.max(fake + 0.5, play.setTime || fake + 1);
  const look = clamp(play.look || 0, -1.3, 1.3);
  const mesh = meshOf(play);

  const quick = play.kind === "quick";
  // Timing. A longer fake holds a little longer; a weaker turn is shorter.
  // A narrow picture needs the head nearer home to show the same field.
  const ease = lerp(0.85, 1, gain) * lerp(1, play.kind === "long" ? 0.85 : 0.92, tall);
  const from = T.from;
  let out = T.out;
  let leave = fake + T.hold - (center ? (play.kind === "long" ? 0.08 : 0.03) * tall : 0);
  // Looking off to one side already, he is given his own view back sooner,
  // with little lingering on the way.
  const aside = smooth(Math.abs(look) / (20 * DEG));
  if (center) leave -= 0.1 * aside;
  let due = fake + T.back * ease * lerp(1, 0.75, aside);
  const last = fake + lerp(T.done, T.back + 0.05, aside);
  // Start home as the back arrives; once he is by there is nothing to watch.
  if (center && mesh.there && mesh.runs) leave = Math.min(leave, mesh.level - (play.trick ? 0 : 0.12));
  if (!center && play.kind !== "boot") leave = Math.min(leave, 0.65);
  due = Math.min(due, set - 0.5, leave + 0.75);

  const reads = readsOf(play, due);
  // On an upright phone the game turns the look toward the reads itself.
  const auto = tall > 0.5 && Math.abs(look) <= 0.2;
  const aim = auto ? openingOf(play) : look;
  let way = chooseWay(pistol ? { ...play, stance } : play, reads, mesh, auto ? 0 : look, auto ? aim : 0);
  // A narrow picture misses a back who goes by on the other side. Where
  // the game's own turn is small he opens to the back's side; elsewhere he
  // goes further round to find him.
  const narrow = center && !quick && mesh.there && !!play.side;
  if (narrow && auto && Math.abs(aim) < 20 * DEG) way = play.side;
  const across = narrow && play.side === -way ? tall : 0;
  const deepest = lerp(UNWIND.deepest, UNWIND.across + 2 * DEG, across);

  // How far.
  let far = T.far * DEG;
  // A quick fake held longer has time for a deeper turn.
  if (center && quick) far += clamp(fake - 0.45, 0, 0.3) * 70 * DEG;
  // A narrow picture needs the head further round to find the back.
  if (center) far = lerp(far, Math.max(far, across ? UNWIND.across : 162 * DEG), quick ? 0 : tall);
  else far *= lerp(1, 0.85, tall);
  if (!mesh.there) far *= center ? 0.9 : 0.75;
  // Glancing away from the back in the gun would only hide him.
  else if (!center && play.side === -way) far *= 0.6;
  // That further turn is given a little more speed to get there in time.
  const full = T.top * DEG * lerp(1, center && !quick ? Math.max(0.95, 300 / T.top) + 0.08 * across : 0.95, tall);
  const top = lerp(Math.min(full, 125 * DEG) * Math.min(1, gain * 2), full, clamp(gain * 2 - 1, 0, 1));

  // The deepest point off downfield, and the travel there from the look.
  const own = look * way;
  let deep = far * size + own * lerp(1, UNWIND.carry, gain);
  deep = clamp(deep, Math.min(own + far * size * UNWIND.least, deepest), deepest);
  let travel = Math.max(8 * DEG, deep - own);
  // How much of that the game's own turn is expected to cover.
  const swung = auto ? clamp((aim - look) * way, 0, 1.1) : 0;
  const lead = center ? swung : 0;
  if (lead > 0) travel = Math.max(travel, Math.min(lead + far * size * 0.5, deepest - own));
  // In the gun that turn comes late and does most of the glancing itself.
  if (!center) travel *= lerp(1, 0.35, smooth(swung / (30 * DEG)));

  // Fit the way out under the top speed.
  const least = out * lerp(1.1, 0.9, gain);
  const room = Math.max(least, out, Math.min(out * 1.3, leave - from + 0.03 + 0.08 * across));
  out = clamp((travel * OUT_SHAPE) / (top * 0.98), least, room);
  travel = Math.min(travel, (top * out) / OUT_SHAPE);
  const peak = from + out;
  leave = Math.max(leave, peak);

  // Linger: give a little back while waiting.
  const scale = clamp(travel / (140 * DEG), 0.4, 1.1);
  const wait = leave - peak;
  const creep = Math.min(UNWIND.creep * travel, wait * 20 * DEG * scale);
  const v0 = wait > 1e-3 ? (2 * creep) / wait : 0;
  // The way home runs from there to where the look will be.
  const given = Math.min(lead, 0.75 * (travel - creep));
  const left = travel - creep - given;

  // Where the head slows on the way home: just inside the first read on
  // this side, so that he and the middle of the field are both in view.
  const off = (r) => (lerp(r.at, r.later, 0.6) - aim) * way;
  const first = reads.find((r) => off(r) > -8 * DEG) || reads[0] || null;
  const rel = first ? off(first) : 0;
  const want = rel * lerp(0.55, 0.7, tall);
  const most = Math.min(T.lean * DEG * lerp(0.3, 1, gain) * lerp(1, 0.55, tall) * lerp(1, 0.4, aside), left * 0.3);
  const rest = clamp(want, Math.min((quick ? 9 : 12) * DEG * scale * lerp(1, 0.6, tall), most), most);
  const mark = Math.max(rest, Math.min(UNWIND.mark * lerp(1, 0.7, tall) * lerp(1, 0.6, aside), left * 0.35));

  // Fit the way home to arrive on time.
  const budget = Math.max(quick ? 0.26 : 0.3, due - leave);
  const build = (V, tail) => {
    const p = path(leave);
    p.v = Math.min(v0, V);
    return homeward(p, left, V, rest, tail, 0.36 * budget + 0.04, 0.5 * budget + 0.05);
  };
  const fit = (tail) => {
    const timeTo = (V) => passes(build(V, tail), left, mark) - leave;
    if (timeTo(top) >= budget) return top;
    let lo = 0.5, hi = top;
    for (let k = 0; k < 16; k++) {
      const m = (lo + hi) / 2;
      if (timeTo(m) > budget) lo = m; else hi = m;
    }
    return Math.max(hi, Math.min(top, (center ? 170 : 120) * DEG * lerp(0.2, 1, gain)));
  };
  // The drift home fills what is left before `done`, less for a small lean.
  const fill = lerp(0.75, 1, clamp(rest / most, 0, 1)) * lerp(0.5, 1, gain) * lerp(1, 0.6, aside);
  const longest = center ? 0.55 : 0.4, shortest = quick ? 0.18 : 0.22;
  let tail = clamp((last - leave - budget) * fill, shortest, longest);
  let V = fit(tail);
  tail = clamp((last - build(V, tail).settled) * fill, shortest, longest);
  V = fit(tail);
  const home = build(V, tail);

  const go = path(from);
  const Vo = (travel * OUT_SHAPE) / out;
  ramp(go, out * RISE, Vo);
  ramp(go, out * (1 - RISE - ARRIVE), Vo);
  ramp(go, out * ARRIVE, 0);
  const drift = ramp(path(peak), wait, v0);

  return {
    way, look, travel, from, peak, leave, settled: home.settled, end: home.t, rest, creep: drift.x, lead: given,
    go, drift, home, gain, tall, center, auto, aim,
    knee: lerp(UNWIND.knee, UNWIND.across, across),
    dip: T.dip * DEG * size * lerp(1, 0.8, tall) * (mesh.there ? 1 : 0.5),
    pass: lerp(1, T.pass, gain),
    lens: center && !pistol && gain >= 1 ? UNWIND.lens * (1 - tall) : 0,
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
  const left = P.travel - P.creep;
  return Math.max(0, left * (1 - pathAt(P.home, t) / (left - P.lead)));
}

// Squeezes what lies past the knee.
function squeeze(a, knee) {
  const room = UNWIND.most - UNWIND.knee;
  return a <= knee ? a : knee + room * Math.tanh((a - knee) / room);
}

// Keeps a share of the path `x` however much is taken off it.
function atLeast(a, x) {
  if (!(x > 0)) return Math.max(0, a);
  const r = a / x, lo = 0.15, soft = 0.45;
  if (r >= soft) return a;
  return x * (lo + (soft - lo) * Math.exp((r - soft) / (soft - lo)));
}

// Nothing below zero, rounded over `w` either side of it.
function floorAt(d, w) {
  if (d >= w) return d;
  if (d <= -w) return 0;
  return ((d + w) * (d + w)) / (4 * w);
}

export function createModel() {
  let P = null, was = 0, kept = 0, shift = 0;
  return {
    unwind: true, // cut short, come home the way it went
    get plan() { return P; },
    begin(play) {
      P = planTurn(play);
      if (!P) return false;
      was = play.look || 0;
      kept = shift = 0;
      return true;
    },
    step(i, out) {
      const t = i.t;
      if (!P || t >= P.end) { out.done = true; return; }
      const x = travelAt(P, t);
      const k = clamp(x / P.travel, 0, 1);
      // How firmly the turn holds the head.
      const grip = t < P.leave ? smooth((t - P.from) / (P.peak - P.from)) : smooth(k / 0.8);
      const moved = (i.look - was) * P.way;
      was = i.look;
      if (i.byHand || !P.auto) kept += moved * (1 - P.pass); // the player's own look, in part
      else if (P.center) shift += moved; // the game's own turn on a phone

      // The game's turn only moves where the head comes home to. Going out
      // the head keeps to its path, or rides the game's turn while that
      // leads; coming home it bends from there onto that look.
      const held = clamp(shift, -0.15 * P.travel, 0.8 * P.travel);
      let base = x;
      if (held < 0) {
        // Against the turn it is taken up whole going out.
        const back = Math.max(shift, -0.6);
        base = t < P.peak ? x - back : (x / P.travel) * (P.travel - back);
      } else if (held !== 0) {
        if (t >= P.peak) base = x * (1 - held / P.travel);
        else base = floorAt(x - held, Math.min(held, 0.15 * P.travel, 0.9 * (P.travel - held)));
      }
      // Never past home, so the turn stays on its own side.
      const mine = clamp(kept, -40 * DEG, 0.4 * P.travel);
      let a = base - grip * mine;
      if (a < base) a = atLeast(a, base);
      const drawn = i.look * P.way + a;
      if (drawn > P.knee) a = Math.max(0, a - (drawn - squeeze(drawn, P.knee)));
      out.yaw = a * P.way;
      out.home = 0;
      out.on = k;
      out.look = 1;
      // Eyes drop to the back and are up again before the receivers.
      const down = t < P.leave ? smooth(k) : smooth((k - 0.35) / 0.65);
      out.pitch = -P.dip * down;
      out.roll = 0;
      // Slows the game's own narrowing of the lens after the snap, so the
      // lens drawn only ever closes.
      out.fov = P.lens * smooth((t - 0.3) / 0.8) * (t < P.leave ? 1 : smooth(k));
    },
  };
}
