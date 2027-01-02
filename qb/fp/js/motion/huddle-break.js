// The huddle and the walk from it to the line, as first person draws it.
//
// The walk has 1.6 s (CLOCK_PLANS in js/app/call-flow.js) and a receiver
// may have 20 yards to cover. So each man turns and sets off in his own
// time at a jog, the middle of the way is left out behind a short dip of
// the picture, and everyone is seen taking the last strides onto his spot.
// Nothing here touches the flow or the play clock. No DOM or WebGL here.

// Set false for the huddle and walk as they were before this file: every
// man slides straight to his spot in the same second.
export const HUDDLE_BREAK_ON = true;

const DOWNFIELD = Math.PI / 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };
const wrap = (a) => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };

// In seconds and yards a second.
export const BREAK = Object.freeze({
  early: 0.7, // the most taken from the end of the relay, once "break" is called
  arrive: 0.5, // shown after the cut
  dipOut: 0.13, dipIn: 0.18,
  stagger: 0.4,
  turn: 0.3, turnPer: 0.13, // a turn takes turn + turnPer a radian
  go: 0.4, // share of the turn done when the feet set off
  ramp: 0.4, // to full pace
  line: 3.8, skill: 5, back: 3.6, qb: 3.4, // top pace
  land: 3.6, // pace coming out of the cut
  settle: 0.06, // the last man is there this long before the end
});

function dice(seed, k) {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(k + 17, 0x85ebca6b)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

// Where each man stands in the huddle: the quarterback behind the ball
// facing downfield, the line in front of him and the others behind them,
// each row in the order its men line up across the field.
const layouts = new WeakMap();
const inBackfield = (s, p) => p.y < s.los - 3;
function layoutOf(s) {
  const key = s.offense;
  const had = layouts.get(key);
  if (had && had.n === key.length && had.los === s.los && had.x === s.ballX) return had.at;
  const cx = s.ballX, cy = s.los - 8, at = new Map();
  const byX = (a, b) => a.x - b.x || a.y - b.y || (a.id < b.id ? -1 : 1);
  const line = [], rear = [];
  for (const p of key) {
    if (p.pos === "QB") at.set(p.id, { x: cx, y: cy - 3.6, facing: DOWNFIELD });
    else (p.pos === "OL" ? line : rear).push(p);
  }
  line.sort(byX); rear.sort(byX);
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
// begins as "break" is called.
export function breakClock(flow, B) {
  if (!flow || !flow.plan || !flow.plan.huddle) return -1;
  const jog = flow.plan.jog || 1;
  if (flow.stage === "relay" && flow.relay) {
    const lines = flow.relay.lines, last = lines[lines.length - 1];
    const from = Math.max(flow.relay.seconds - BREAK.early, last && last.kind === "break" ? last.start : flow.relay.tailAt);
    if (flow.relayT < from) return -1;
    B.early = flow.relay.seconds - from;
    B.total = B.early + jog;
    B.heard = flow.relayT - from;
    return B.heard;
  }
  if (flow.stage === "break") {
    // Skipped partway through the call to break: on from where they were.
    if (!B.fixed) { B.fixed = true; B.early = B.heard > 0 ? (B.total - jog - B.heard < 0.15 ? B.early : B.heard) : 0; B.total = B.early + jog; }
    return B.early + Math.min(jog, flow.breakT);
  }
  if (B.heard > 0 && !B.fixed) { B.early = B.heard = 0; B.total = jog; }
  return -1;
}

// Distance covered `t` seconds after setting off toward pace `v`.
const gone = (t, v) => (t <= 0 ? 0 : t < BREAK.ramp ? (v * t * t) / (2 * BREAK.ramp) : v * (t - BREAK.ramp / 2));
const pace = (t, v) => (t <= 0 ? 0 : v * Math.min(1, t / BREAK.ramp));

// `eyes`: seen from the quarterback's helmet.
export function createBreak(s, jog = 1.6, eyes = true) {
  const seed = (Math.round(s.los * 10) * 31 + Math.round(s.ballX * 10) * 7 + (s.down || 1) * 131 + ((s.setup && s.setup.seed) | 0)) | 0;
  const B = { of: s.offense, men: [], by: new Map(), early: 0, heard: 0, fixed: false, total: jog, t: -1, cut: false, laid: -1, dip: 0 };
  const q = huddleSpot(s, s.qb);
  s.offense.forEach((p, i) => {
    const h = huddleSpot(s, p), qb = p.pos === "QB", big = p.pos === "OL";
    const dx = p.x - h.x, dy = p.y - h.y, D = Math.hypot(dx, dy);
    const u = dice(seed, i), w = dice(seed, i + 40), z = dice(seed, i + 80);
    // Under center the view stops a step short of him, so that is where he walks to.
    const y1 = eyes && qb && p.y > s.los - 2.2 ? Math.min(p.y, s.los - 1.6) : p.y;
    const m = { id: p.id, qb, x0: h.x, y0: h.y, x1: p.x, y1, D: Math.hypot(dx, y1 - h.y), f0: h.facing, f1: Number.isFinite(p.facing) ? p.facing : DOWNFIELD,
      ox: D > 1e-3 ? dx / D : 0, oy: D > 1e-3 ? dy / D : 1, ix: 0, iy: 0, way: 0, swing: 0, t0: 0, tT: 0.5, go: 0, v: 0, land: 0, end: 0, span: 0, late: 0,
      x: h.x, y: h.y, vx: 0, vy: 0, face: h.facing, lead: h.facing, moving: false, there: false, going: false, u: 0 };
    // The way out. A back, whose spot is near the huddle, keeps ahead of the line.
    const back = !qb && !big && inBackfield(s, p);
    if (back) {
      m.ox = 0; m.oy = 1;
    } else if (big && D > 1e-3) {
      const l = Math.hypot(dx * 0.8, dy); m.ox = (dx * 0.8) / l; m.oy = dy / l;
    }
    m.way = Math.atan2(m.oy, m.ox);
    // The way in, mostly up to the line.
    if (qb) { m.ix = 0; m.iy = 1; }
    else {
      const ax = back ? 0 : clamp(dx / Math.max(D, 1), -1, 1) * (big ? 0.5 : 0.8), ay = 1;
      const l = Math.hypot(ax, ay); m.ix = ax / l; m.iy = ay / l;
    }
    let e = wrap(m.way - m.f0);
    const side = h.x - q.x > 0.2 ? 1 : h.x - q.x < -0.2 ? -1 : u < 0.5 ? 1 : -1;
    if (Math.abs(e) > 2.6 && e * side < 0) e += side * Math.PI * 2;
    m.swing = qb ? 0 : e;
    m.tT = BREAK.turn + BREAK.turnPer * Math.abs(m.swing) + 0.08 * w;
    // The row nearest the line of scrimmage leaves first.
    const far = clamp(D / 16, 0, 1);
    m.t0 = qb ? 0 : BREAK.stagger * (big ? 0.35 + 0.5 * u : back ? 0.25 * u : 0.5 * u * (1.2 - 0.5 * far));
    m.go = qb ? 0.45 : m.t0 + (back ? 0.3 : BREAK.go) * m.tT;
    m.v = (qb ? BREAK.qb : back ? BREAK.back : big ? BREAK.line : BREAK.skill * (0.8 + 0.2 * far)) * (0.93 + 0.14 * z);
    m.land = (qb ? 2.8 : big ? 2.9 : BREAK.land) * (0.9 + 0.2 * w);
    m.late = qb ? 0.03 : BREAK.settle + 0.12 * z * (1 - 0.5 * far);
    B.men.push(m); B.by.set(p.id, m);
  });
  return B;
}

function lay(B) {
  B.laid = B.total;
  const cutAt = B.total - BREAK.arrive;
  for (const m of B.men) {
    m.end = B.total - m.late;
    m.span = m.end - cutAt;
  }
}

const turned = (m, t) => wrap(m.f0 + m.swing * smooth((t - m.t0) / m.tT));

// Places every man `t` seconds into the break. Returns whether this frame
// crossed the cut.
export function stepBreak(B, t) {
  if (B.laid !== B.total) lay(B);
  const was = B.cut;
  B.t = t;
  const cutAt = B.total - BREAK.arrive;
  B.cut = t >= cutAt;
  B.dip = t < 0 ? 0 : t < cutAt ? smooth((t - (cutAt - BREAK.dipOut)) / (BREAK.dipOut - 0.03)) : 1 - smooth((t - cutAt - 0.03) / BREAK.dipIn);
  for (const m of B.men) {
    if (t < 0) { m.x = m.x0; m.y = m.y0; m.vx = m.vy = 0; m.face = m.lead = m.f0; m.moving = m.there = m.going = false; m.u = 0; continue; }
    m.going = t >= m.t0;
    let sp = 0;
    if (!B.cut) {
      const a = t - m.go, d = gone(a, m.v);
      sp = pace(a, m.v);
      m.x = m.x0 + m.ox * d; m.y = m.y0 + m.oy * d;
      m.vx = m.ox * sp; m.vy = m.oy * sp;
      m.face = turned(m, t); m.lead = turned(m, t + 0.15);
      m.there = false; m.u = 0.3 * clamp(a / Math.max(0.1, cutAt - m.go), 0, 1);
    } else {
      const left = Math.max(0, m.end - t), k = left / m.span;
      const d = (m.land * m.span * k * k) / 2;
      sp = m.land * k;
      m.x = m.x1 - m.ix * d; m.y = m.y1 - m.iy * d;
      m.vx = m.ix * sp; m.vy = m.iy * sp;
      const off = m.qb ? 0 : clamp(wrap(Math.atan2(m.iy, m.ix) - m.f1), -0.9, 0.9);
      m.face = wrap(m.f1 + off * smooth(k * 1.2));
      m.lead = wrap(m.f1 + off * smooth(k * 1.2 - 0.3));
      m.there = left <= 0; m.u = 1 - 0.4 * k;
    }
    m.moving = sp > 0;
  }
  return B.cut && !was;
}
