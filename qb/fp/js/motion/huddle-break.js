// The huddle and the walk from it to the line, as first person draws it.
//
// The walk has 1.6 s (CLOCK_PLANS in js/app/call-flow.js) and a receiver
// may have 20 yards to cover. Each man turns and sets off in his own time
// at a jog. Where the quarterback has only a short way (shotgun) the walk
// runs straight through, and whoever lines up wide makes up the ground out
// of sight, or runs it if the quarterback is looking his way. Otherwise the
// middle of the way is left out behind a soft dim of the picture, and
// everyone is seen stepping onto his spot. The play clock is untouched.
// No DOM or WebGL here.

// Set false for the huddle and walk as they were before this file: every
// man slides straight to his spot in the same second.
export const HUDDLE_BREAK_ON = true;

const DOWNFIELD = Math.PI / 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };

// In seconds and yards a second.
export const BREAK = Object.freeze({
  early: 1.15, // the most taken from the end of the relay, once the count is called
  more: 0.3, // added to a walk with a cut in it, for the turns and the arrival
  arrive: 0.36, arriveLeast: 0.7, arriveMost: 1.0, // share of the walk shown after the cut
  dimOut: 0.28, dimIn: 0.36, dim: 0.72, // the dim over the cut, and how dark it gets
  stagger: 0.5,
  turn: 0.26, turnPer: 0.11, // a turn takes turn + turnPer a radian
  go: 0.38, // share of the turn done when the feet set off
  ramp: 0.4, // to full pace
  line: 3.8, skill: 5.2, back: 3.8, qb: 3.4, // top pace out of the huddle
  land: 3.6, landLine: 3.2, landQb: 2.2, // pace coming out of the cut
  settle: 0.05, // the last man is there this long before the end
  through: 4.6, // fastest the quarterback walks when the walk runs through
  walkLine: 5.6, walkSkill: 6.8, // and anyone else
  hop: 1.8, // least ground made up out of sight
  brisk: 2.5, briskMore: 0.6, // a skipped walk through sets off sooner and takes up to this much longer
  briskSkill: 7.8, // and lets receivers run this fast
  nearer: 1.4, // yards nearer the line a shotgun huddle stands
});

function dice(seed, k) {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(k + 17, 0x85ebca6b)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

// Where each man stands in the huddle: the quarterback behind the ball
// facing downfield, the line in front of him and the others behind them,
// each row in the order its men line up across the field. For shotgun it
// stands a little nearer the line, with its backs off the ends of the front
// row so that they can drop back beside the quarterback.
const layouts = new WeakMap();
const inBackfield = (s, p) => p.y < s.los - 3;
function layoutOf(s) {
  const key = s.offense;
  const had = layouts.get(key);
  if (had && had.n === key.length && had.los === s.los && had.x === s.ballX) return had.at;
  const gun = !!s.qb && s.qb.y < s.los - 3;
  const cx = s.ballX, cy = s.los - 8 + (gun ? BREAK.nearer : 0), at = new Map();
  const byX = (a, b) => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : 1);
  const line = [], rear = [], backs = [];
  for (const p of key) {
    if (p.pos === "QB") at.set(p.id, { x: cx, y: cy - 3.6, facing: DOWNFIELD });
    else (p.pos === "OL" ? line : gun && inBackfield(s, p) ? backs : rear).push(p);
  }
  line.sort(byX); rear.sort(byX); backs.sort(byX);
  backs.forEach((p, i) => {
    const side = backs.length > 1 ? (i < backs.length / 2 ? -1 : 1) : p.x < cx - 0.3 ? -1 : 1;
    const x = cx + side * 3.5, y = cy - 0.5 - (i > 1 ? 1 : 0);
    at.set(p.id, { x, y, facing: Math.atan2(cy - 3.6 - y, cx - x) });
  });
  line.forEach((p, i) => {
    const x = (i - (line.length - 1) / 2) * 1.25;
    at.set(p.id, { x: cx + x, y: cy + 0.5 - Math.abs(x) * 0.22, facing: -DOWNFIELD });
  });
  rear.forEach((p, i) => {
    const x = (i - (rear.length - 1) / 2) * 1.1;
    at.set(p.id, { x: cx + x, y: cy + 1.7 - Math.abs(x) * 0.2, facing: -DOWNFIELD });
  });
  layouts.set(key, { n: key.length, los: s.los, x: s.ballX, at });
  return at;
}

// The huddle and walk with HUDDLE_BREAK_ON false.
export function plainSpot(s, p) {
  const cx = s.ballX;
  const cy = s.los - 8;
  if (p.pos === "QB") return { x: cx, y: cy - 3.6, facing: DOWNFIELD };
  const line = p.pos === "OL";
  const row = s.offense.filter((q) => (q.pos === "OL") === line && q.pos !== "QB");
  const x = (row.indexOf(p) - (row.length - 1) / 2) * (line ? 1.25 : 1.1);
  const y = line ? cy + 0.5 - Math.abs(x) * 0.22 : cy + 1.7 - Math.abs(x) * 0.2;
  return { x: cx + x, y, facing: -DOWNFIELD };
}

export function plainPlace(p, i, k, jog, hs) {
  const delay = p.pos === "OL" ? 0 : p.pos === "QB" ? 0.28 : 0.08 + (i % 5) * 0.04;
  const kk = Math.max(0, Math.min(1, (k - delay) / (1 - 0.28)));
  const e = kk * kk * (3 - 2 * kk);
  const dx = p.x - hs.x;
  const dy = p.y - hs.y;
  p.x = hs.x + dx * e;
  p.y = hs.y + dy * e;
  const moving = kk > 0 && kk < 1;
  const speed = moving ? (Math.hypot(dx, dy) / (jog * 0.72)) * 1.5 * (6 * kk * (1 - kk)) : 0;
  const ang = Math.atan2(dy, dx);
  p.vx = Math.cos(ang) * speed;
  p.vy = Math.sin(ang) * speed;
  if (moving) p.facing = ang;
  else if (kk <= 0) p.facing = hs.facing;
}

export function huddleSpot(s, p) {
  if (!HUDDLE_BREAK_ON) return plainSpot(s, p);
  const at = layoutOf(s).get(p.id);
  return at ? { x: at.x, y: at.y, facing: at.facing } : { x: p.x, y: p.y, facing: p.facing };
}

// Seconds into the break, or -1 while they listen. On a relay heard out it
// begins once the count is called.
export function breakClock(flow, B) {
  if (!flow || !flow.plan || !flow.plan.huddle) return -1;
  const jog = B.jog;
  if (flow.stage === "relay" && flow.relay) {
    const from = Math.max(flow.relay.seconds - BREAK.early, flow.relay.tailAt);
    if (flow.relayT < from) return -1;
    B.early = flow.relay.seconds - from;
    B.heard = flow.relayT - from;
    plan(B, B.early);
    return B.heard;
  }
  if (flow.stage === "break") {
    // Skipped partway through the call to break: the walk under way goes
    // on, and what was left of the relay is added to it.
    if (!B.fixed) {
      B.fixed = true;
      if (B.laid < 0) plan(B, 0);
      else if (B.early - B.heard >= 0.15) B.owed = B.early - B.heard;
    }
    return B.early - B.owed + Math.min(B.walk + B.owed, flow.breakT);
  }
  if (B.laid >= 0 && !B.fixed) { B.early = B.heard = 0; B.laid = -1; B.total = jog; }
  return -1;
}

// Distance covered `t` seconds after setting off toward pace `v`.
const gone = (t, v) => (t <= 0 ? 0 : t < BREAK.ramp ? (v * t * t) / (2 * BREAK.ramp) : v * (t - BREAK.ramp / 2));
const pace = (t, v) => (t <= 0 ? 0 : v * Math.min(1, t / BREAK.ramp));

// A walk of `T` seconds: up to pace over the first `a`, down over the last `b`.
// Returns the share of the way covered; `W.v` is the share of top pace.
const W = { v: 0 };
function leg(t, T, a, b) {
  const x = clamp(t, 0, T), all = T - (a + b) / 2;
  let d;
  if (x < a) { W.v = x / a; d = (x * x) / (2 * a); }
  else if (x > T - b) { const l = T - x; W.v = l / b; d = all - (l * l) / (2 * b); }
  else { W.v = 1; d = x - a / 2; }
  return d / all;
}
const legTop = (D, T, a, b) => D / Math.max(0.1, T - (a + b) / 2);

export function createBreak(s, jog = 1.6, eyes = true, half = 0.84) {
  const seed = (Math.round(s.los * 10) * 31 + Math.round(s.ballX * 10) * 7 + (s.down || 1) * 131 + ((s.setup && s.setup.seed) | 0)) | 0;
  const B = { of: s.offense, men: [], by: new Map(), qb: null, jog, walk: jog, early: 0, heard: 0, owed: 0, fixed: false, total: jog, t: -1, cut: false, cutAt: 0, through: false, laid: -1, dip: 0, eyes, half, yaw: DOWNFIELD, look: NaN, brisk: false, was: -1 };
  const q = huddleSpot(s, s.qb);
  const line = s.offense.filter((p) => p.pos === "OL").sort((a, b) => a.x - b.x);
  // Linemen take turns from a shuffled order, so no two start together.
  const order = line.map((p, i) => ({ p, r: dice(seed, 200 + i) })).sort((a, b) => a.r - b.r).map((o) => o.p);
  s.offense.forEach((p, i) => {
    const h = huddleSpot(s, p), qb = p.pos === "QB", big = p.pos === "OL";
    const dx = p.x - h.x, dy = p.y - h.y, D = Math.hypot(dx, dy);
    const u = dice(seed, i), w = dice(seed, i + 40), z = dice(seed, i + 80);
    // Under center the view stops a step short of him, so that is where he walks to.
    const y1 = eyes && qb && p.y > s.los - 2.2 ? Math.min(p.y, s.los - 1.6) : p.y;
    const back = !qb && !big && inBackfield(s, p);
    const m = { id: p.id, qb, big, back, x0: h.x, y0: h.y, x1: p.x, y1, D: Math.hypot(dx, y1 - h.y), f0: h.facing, f1: Number.isFinite(p.facing) ? p.facing : DOWNFIELD,
      ox: D > 1e-3 ? dx / D : 0, oy: D > 1e-3 ? dy / D : 1, ix: 0, iy: 1, swing: 0, swing0: 0, swingW: 0, side: 1, r: u, w, z, far: clamp(D / 16, 0, 1), rank: big ? order.indexOf(p) / Math.max(1, line.length - 1) : 0,
      t0: 0, tT: 0.5, tT0: 0.5, go: 0, v: 0, land: 0, end: 0, span: 0, late: 0, whole: false, hopAt: 0, top: 0, ra: 0.4, rb: 0.5, hx: 0, hy: 1, flank: false, chased: false, free: false, open: false, c0: 0, cx: 0, cy: 0, cD: 0, cT: 0, cv: 0, cTop: 0, ca: 0, cb: 0,
      x: h.x, y: h.y, vx: 0, vy: 0, face: h.facing, lead: h.facing, moving: false, there: false, going: false, hopped: false, u: 0 };
    // The way out. A back, whose spot is near the huddle, keeps ahead of the line.
    m.flank = back && s.qb.y < s.los - 3;
    if (m.flank) { m.ox = Math.sign(h.x - q.x) * 0.8; m.oy = 0.6; }
    else if (back) { m.ox = 0; m.oy = 1; }
    else if (big && D > 1e-3) { const l = Math.hypot(dx * 0.8, dy); m.ox = (dx * 0.8) / l; m.oy = dy / l; }
    // The way in, mostly up to the line.
    if (!qb) {
      const ax = back ? 0 : clamp(dx / Math.max(D, 1), -1, 1) * (big ? 0.2 : 0.45);
      const l = Math.hypot(ax, 1); m.ix = ax / l; m.iy = 1 / l;
    }
    m.side = h.x - q.x > 0.2 ? 1 : h.x - q.x < -0.2 ? -1 : u < 0.5 ? 1 : -1;
    m.swing0 = qb ? 0 : swingTo(m, Math.atan2(m.oy, m.ox));
    m.swingW = qb ? 0 : swingTo(m, back ? m.f1 + clamp(wrap(Math.atan2(dy, dx) - m.f1), -1.2, 1.2) : Math.atan2(dy, dx));
    m.tT = m.tT0 = BREAK.turn + BREAK.turnPer * Math.abs(m.swing0) + 0.08 * w;
    m.v = (qb ? BREAK.qb : m.flank ? 2 : back ? BREAK.back : big ? BREAK.line : BREAK.skill * (0.8 + 0.2 * m.far)) * (0.93 + 0.14 * z);
    m.land = (qb ? BREAK.landQb : big ? BREAK.landLine * (s.qb.y > s.los - 2.2 ? 0.75 : 1) : BREAK.land) * (0.9 + 0.2 * w);
    m.late = qb ? 0.03 : BREAK.settle + 0.2 * z * (1 - 0.5 * m.far);
    if (qb) B.qb = m;
    B.men.push(m); B.by.set(p.id, m);
  });
  return B;
}

function swingTo(m, way) {
  let e = wrap(way - m.f0);
  if (Math.abs(e) > 2.6 && e * m.side < 0) e += m.side * Math.PI * 2;
  return e;
}

// The row nearest the line of scrimmage leaves first.
function stagger(m, spread, quick = 1) {
  m.tT = m.tT0 * quick;
  if (m.qb) { m.t0 = 0; m.go = 0.25 + 0.3 * spread; return; }
  m.t0 = spread * (m.big ? (quick < 0.95 ? 0.05 : 0.15) + 0.85 * m.rank : m.back ? 0.2 * m.r : 0.4 * m.r * (1.2 - 0.5 * m.far));
  m.go = m.t0 + (m.back ? 0.3 : BREAK.go) * m.tT;
}

const UP = 0.45, DOWN = 0.55;
function wholeLeg(m, end, k = 1) {
  m.end = end; m.span = Math.max(0.5, end - m.go);
  m.ra = Math.min(UP * k, m.span * 0.35); m.rb = Math.min(DOWN * k, m.span * 0.4);
  m.top = legTop(m.D, m.span, m.ra, m.rb);
}

// Lays out the walk for `early` seconds borrowed from the relay.
export function plan(B, early) {
  if (B.laid === early) return B;
  B.laid = B.early = early;
  B.walk = B.jog; B.total = early + B.jog;
  B.brisk = false;
  B.through = through(B);
  if (!B.through && early < BREAK.early - 0.05) {
    B.walk = B.jog + clamp(BREAK.brisk - B.total, 0, BREAK.briskMore); B.total = early + B.walk;
    B.brisk = true;
    B.through = through(B);
    if (!B.through) B.brisk = false;
  }
  if (B.through) return B;
  B.walk = B.jog + BREAK.more; B.total = early + B.walk;
  const arrive = clamp(B.total * BREAK.arrive, BREAK.arriveLeast, BREAK.arriveMost);
  B.cutAt = B.total - arrive;
  const spread = BREAK.stagger * clamp(B.cutAt / 1.6, 0.75, 1.3), quick = B.cutAt < 1.6 ? 0.84 : 1;
  for (const m of B.men) {
    stagger(m, spread, quick);
    m.whole = m.chased = false; m.swing = m.swing0; m.hopAt = B.cutAt;
    m.end = B.total - m.late; m.span = m.end - B.cutAt;
    m.hx = m.ix; m.hy = m.iy; m.top = m.land;
    m.rb = Math.min(0.45, m.span * 0.7);
  }
  return B;
}

const seen = (B, qx, qy, x, y) => Math.abs(wrap(Math.atan2(y - qy, x - qx) - B.yaw)) < B.half + 0.12;

// The whole way without a cut, if it fits.
function through(B) {
  const Q = B.qb;
  if (!Q || !B.eyes) return false;
  const brisk = B.brisk;
  for (const m of B.men) {
    if (brisk) {
      // The row behind the line leaves at once, ahead of the tackles.
      stagger(m, BREAK.stagger * 0.8, 0.9);
      if (m.big) m.go -= 0.1 * m.tT - 0.08 * Math.min(1, Math.abs(m.x0 - Q.x0) / 2.5);
      else if (!m.back) { m.t0 *= 0.3; m.go *= 0.3; }
      continue;
    }
    stagger(m, BREAK.stagger * 1.1); if (m.big) { m.t0 += 0.12; m.go += 0.15; }
  }
  Q.go = brisk ? 0.05 : 0.1;
  wholeLeg(Q, B.total - 0.03);
  if (Q.top > BREAK.through) return false;
  for (const m of B.men) {
    m.whole = true; m.chased = false; m.swing = m.swingW; m.hopAt = Infinity;
    if (m.qb) continue;
    wholeLeg(m, B.total - m.late * (brisk ? 0.3 : 0.6), brisk ? 0.75 : 1);
    if (m.back) {
      // Lets the line go by, then steps in beside the quarterback.
      m.go = Math.max(m.go, B.total * 0.4);
      wholeLeg(m, B.total - 0.05);
      continue;
    }
    if (m.top > (m.big ? BREAK.walkLine + (brisk ? 0.8 : 0) : brisk ? BREAK.briskSkill : BREAK.walkSkill)) {
      if (m.big || m.back) return false;
      m.whole = false;
      if (!hop(B, m)) return false;
    } else if (m.top < 2) {
      // A short way is walked, not crept.
      const T = Math.max(0.9, m.D / 2 + 0.5);
      if (T < m.span) wholeLeg(m, m.go + T);
    }
  }
  B.cutAt = Infinity;
  return true;
}

const P = { x: 0, y: 0 };
function along(m, t, o) {
  const e = leg(t - m.go, m.span, m.ra, m.rb);
  o.x = m.x0 + (m.x1 - m.x0) * e; o.y = m.y0 + (m.y1 - m.y0) * e;
  return o;
}
// Yards still to go `left` seconds before arriving from pace `v`.
const toGo = (m, left) => { const l = Math.max(0, left); return l < m.rb ? (m.top * l * l) / (2 * m.rb) : m.top * (l - m.rb / 2); };

// Out of the huddle toward his side and, once out of sight, on from nearer
// his spot.
function hop(B, m) {
  const Q = B.qb, dx = m.x1 - m.x0, dy = m.y1 - m.y0;
  const brisk = B.brisk, first = brisk ? 0.3 : 0.5, soon = brisk ? 0.5 : 0.8;
  m.top = brisk ? BREAK.briskSkill * 0.9 : BREAK.walkSkill * 0.85; m.rb = brisk ? 0.4 : 0.5;
  m.end = B.total - (brisk ? 0.03 : 0.05);
  if (brisk) m.top = Math.min(m.top, (m.D - BREAK.hop - 0.5) / (m.end - m.go - 0.2));
  const l = Math.hypot(dx, Math.max(0.5, dy) * 0.8); m.hx = dx / l; m.hy = (Math.max(0.5, dy) * 0.8) / l;
  let best = -1, score = -Infinity;
  for (let t = m.go + first; t < m.end - (brisk ? 0.45 : 0.6); t += 0.05) {
    along(Q, t, P);
    const d = gone(t - m.go, m.top), r = toGo(m, m.end - t);
    if (d + r > m.D - BREAK.hop) break;
    const ax = m.x0 + m.ox * d, ay = m.y0 + m.oy * d, bx = m.x1 - m.hx * r, by = m.y1 - m.hy * r;
    const off = (x, y) => Math.abs(wrap(Math.atan2(y - P.y, x - P.x) - B.yaw));
    const sc = Math.min(off(ax, ay), off(bx, by));
    if (sc > score) { score = sc; best = t; }
    if (!seen(B, P.x, P.y, ax, ay) && !seen(B, P.x, P.y, bx, by) && t > m.go + soon) { best = t; score = 9; break; }
  }
  if (best < 0) return false;
  // Seen either way: he runs it whole if that is not far over.
  if (score < B.half && legTop(m.D, m.span, m.ra, m.rb) < (brisk ? BREAK.briskSkill * 1.2 : BREAK.walkSkill * 1.25)) { m.whole = true; wholeLeg(m, B.total - 0.03); return true; }
  m.hopAt = best; m.swing = m.swing0; m.open = score < B.half + 0.06;
  return true;
}

const inView = (B, x, y) => Math.abs(wrap(Math.atan2(y - P.y, x - P.x) - B.look)) < B.half + 0.06;

// Whether making up ground at `t` would be seen from where he looks now.
function watched(B, m, t) {
  along(B.qb, t, P);
  const r = toGo(m, m.end - t);
  if (inView(B, m.x1 - m.hx * r, m.y1 - m.hy * r)) return true;
  if (m.chased) { chase(m, t, C); return inView(B, C.x, C.y); }
  const d = gone(t - m.go, m.top);
  return inView(B, m.x0 + m.ox * d, m.y0 + m.oy * d);
}

// Watched, he runs the rest of the way from where he is.
const C = { x: 0, y: 0, v: 0 };
function startChase(B, m, t) {
  const d = gone(t - m.go, m.top);
  m.chased = true; m.free = false; m.c0 = t; m.cx = m.x0 + m.ox * d; m.cy = m.y0 + m.oy * d;
  m.cD = Math.hypot(m.x1 - m.cx, m.y1 - m.cy) || 1e-3;
  m.cT = Math.max(0.5, B.total - 0.02 - t);
  m.cv = pace(t - m.go, m.top);
  m.ca = Math.min(0.35, m.cT * 0.3); m.cb = Math.min(0.4, m.cT * 0.3);
  m.cTop = (m.cD - (m.cv * m.ca) / 2) / (m.cT - (m.ca + m.cb) / 2);
}
function chase(m, t, o) {
  const x = clamp(t - m.c0, 0, m.cT), a = m.ca, b = m.cb, V = m.cTop, T = m.cT;
  let d;
  if (x < a) { o.v = m.cv + ((V - m.cv) * x) / a; d = ((m.cv + o.v) / 2) * x; }
  else if (x > T - b) { const l = T - x; o.v = (V * l) / b; d = m.cD - (o.v * l) / 2; }
  else { o.v = V; d = ((m.cv + V) / 2) * a + V * (x - a); }
  o.x = m.cx + ((m.x1 - m.cx) * d) / m.cD; o.y = m.cy + ((m.y1 - m.cy) * d) / m.cD;
  return o;
}

// Before his time to make up ground: if that would be seen, he runs on and
// makes it up later, once out of sight.
function mind(B, m, t) {
  if (!m.chased) {
    if (t < m.go || (t < m.hopAt - (B.brisk ? 1 : 0.5) && !m.open)) return;
    if (watched(B, m, Math.max(t, m.hopAt))) startChase(B, m, t < m.hopAt ? t : Math.max(m.go, Math.min(m.hopAt, B.was)));
    return;
  }
  if (m.free || t < m.hopAt || t > m.end - 0.3) return;
  chase(m, t, C);
  if (Math.hypot(m.x1 - C.x, m.y1 - C.y) - toGo(m, m.end - t) < BREAK.hop * 0.5) return;
  if (!watched(B, m, t)) { m.hopAt = t; m.free = true; }
}

const turned = (m, t) => m.f0 + m.swing * smooth((t - m.t0) / m.tT);

// Places every man `t` seconds into the break. Returns whether this frame
// crossed the cut.
export function stepBreak(B, t) {
  if (B.laid < 0) plan(B, B.early);
  const was = B.cut, live = B.through && Number.isFinite(B.look);
  B.was = B.t;
  B.t = t;
  B.cut = t >= B.cutAt;
  B.dip = t < 0 || B.through ? 0 : BREAK.dim * (t < B.cutAt ? smooth((t - (B.cutAt - BREAK.dimOut)) / BREAK.dimOut) : 1 - smooth((t - B.cutAt) / BREAK.dimIn));
  for (const m of B.men) {
    if (t < 0) { m.x = m.x0; m.y = m.y0; m.vx = m.vy = 0; m.face = m.lead = m.f0; m.moving = m.there = m.going = m.hopped = m.chased = m.free = false; m.u = 0; continue; }
    if (live && !m.whole && !m.hopped) mind(B, m, t);
    m.going = t >= m.t0;
    let sp = 0;
    if (m.whole) {
      along(m, t, m);
      sp = t > m.go && t < m.end ? m.top * W.v : 0;
      const k = clamp((t - m.go) / m.span, 0, 1), home = wrap(m.f1 - (m.f0 + m.swing));
      const dx = (m.x1 - m.x0) / (m.D || 1), dy = (m.y1 - m.y0) / (m.D || 1);
      m.vx = dx * sp; m.vy = dy * sp;
      m.face = wrap(turned(m, t) + home * smooth((k - 0.6) / 0.4));
      m.lead = wrap(turned(m, t + 0.15) + home * smooth((k - 0.5) / 0.4));
      m.there = t >= m.end; m.hopped = false; m.u = k;
    } else if (m.chased && !m.free) {
      chase(m, t, C);
      m.x = C.x; m.y = C.y; sp = t < m.c0 + m.cT ? C.v : 0;
      m.vx = ((m.x1 - m.cx) / m.cD) * sp; m.vy = ((m.y1 - m.cy) / m.cD) * sp;
      const k = clamp((t - m.go) / (m.c0 + m.cT - m.go), 0, 1), home = wrap(m.f1 - (m.f0 + m.swing));
      m.face = wrap(turned(m, t) + home * smooth((k - 0.7) / 0.3));
      m.lead = wrap(turned(m, t + 0.15) + home * smooth((k - 0.6) / 0.3));
      m.there = t >= m.c0 + m.cT; m.hopped = false; m.u = 0.3 + 0.7 * smooth((t - m.c0) / (m.cT * 0.6));
    } else if (t < m.hopAt) {
      const v = B.through ? m.top : m.v, a = t - m.go, d = gone(a, v);
      sp = pace(a, v);
      m.x = m.x0 + m.ox * d; m.y = m.y0 + m.oy * d;
      m.vx = m.ox * sp; m.vy = m.oy * sp;
      m.face = wrap(turned(m, t)); m.lead = wrap(turned(m, t + 0.15));
      m.there = m.hopped = false; m.u = 0.3 * clamp(a / Math.max(0.1, m.hopAt - m.go), 0, 1);
    } else {
      const left = Math.max(0, m.end - t), d = toGo(m, left);
      sp = m.top * Math.min(1, left / m.rb);
      m.x = m.x1 - m.hx * d; m.y = m.y1 - m.hy * d;
      m.vx = m.hx * sp; m.vy = m.hy * sp;
      const off = m.qb ? 0 : clamp(wrap(Math.atan2(m.hy, m.hx) - m.f1), -1.1, 1.1);
      m.face = wrap(m.f1 + off * smooth(left / 0.5));
      m.lead = wrap(m.f1 + off * smooth((left - 0.15) / 0.5));
      m.there = left <= 0; m.hopped = true; m.u = 1 - 0.4 * clamp(left / Math.max(0.1, m.end - m.hopAt), 0, 1);
    }
    m.moving = sp > 0;
  }
  return B.cut && !was;
}
