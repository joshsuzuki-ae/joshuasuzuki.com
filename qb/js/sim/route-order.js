// Teammates share the field on purpose. At the snap, routes that would
// finish on one spot or run down one lane are set apart, and where two
// paths cross at the same moment one man goes first and the other lets him
// by: the man in front out of a bunch or stack, the man already sitting,
// the higher crosser over the lower. Whoever gives way holds a beat, eases
// off, or takes a line beside the other. route-run.js calls this with the
// tools to run and reshape a route.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { FIELD_WIDTH } from "./field.js";

export const ORDER = {
  on: true,
  room: 1.25, // yards two runners keep between their middles
  rub: 1.05, // and two who cross by design
  under: 1.6, // and a flat route going under a teammate
  mesh: 1.5, // yards the high mesh crosser runs over the low one
  spot: 2.6, // yards between two finishes
  slide: 2.2, // yards a settled man keeps off a teammate he slides toward
  lane: 3.2, // yards between two men running the same way
  twin: 4, // and when motion put one of them on the other's route
  most: 3, // furthest a finish or lane moves
  span: 5.2, // seconds looked at
  bunch: 3.2, // yards apart at the snap that make a bunch or stack
  waits: [0.15, 0.3, 0.45, 0.6],
  eases: [0.9, 0.82],
  shifts: [0.8, 1.3, 1.9, 2.6],
  tries: 3,
  rounds: 2,
  waitCost: 4, // what a second held costs, beside a yard off his line
  easeCost: 10,
  hit: 25,
  live: 2.4, // seconds looked at when a sitter runs on
  apart: 1.6, // seconds apart two men may pass one place and still be looked at
  crowd: 20, // what a yard too near another finish costs a man giving way
};

const H = 0.1;
const MESH = { meshHigh: 1, meshLow: -1 };
const ARCS = new Set(["flat", "arrow", "swing"]);
const CROSS = new Set(["shallow", "meshHigh", "meshLow", "deepCross"]);
const KIND = {
  go: "up", fade: "up", seam: "up", bendSeam: "up",
  flat: "flat", arrow: "flat", swing: "flat",
  shallow: "under", meshHigh: "under", meshLow: "under",
  dig: "in", basic: "in", daggerDig: "in",
  out: "out", quickOut: "out", speedOut: "out", stickOut: "out",
  hitch: "sit", stick: "sit", snag: "sit",
};
const kindOf = (k) => KIND[k] || k;

const lastLeg = (r) => r.route.run.legs[r.route.run.legs.length - 1];
// The leg that carries him to where the route ends.
function mainLeg(r) {
  const legs = r.route.run.legs;
  const L = legs[legs.length - 1];
  return L.wall === "back" && legs.length > 1 ? legs[legs.length - 2] : L;
}
const fixed = (r) => !!r.jetSnap || !!r.route.run.pre;
const gap = (ax, ay, bx, by) => hypot(ax - bx, ay - by);

// The man motion brought across the formation.
function movedMan(state) {
  const m = state.motion;
  if (!m || !m.from || state.snapInMotion) return null;
  const p = state.byId[m.id];
  return p && (m.from.x - state.ballX) * (p.x - state.ballX) < 0 ? p : null;
}

// Who gives way of two: the higher number. `moved` yields to the man whose
// side it is.
function rank(r, kit, moved) {
  return kit.rank(r) + (r === moved ? 10 : 0);
}

// ------------------------------------------------------------ geometry

// Sets apart finishes and lanes before anyone's timing is looked at.
function spread(state, rs, kit, moved, changed) {
  const order = rs.slice().sort((a, b) => rank(a, kit, moved) - rank(b, kit, moved) || b.y - a.y);
  meshLevels(rs, kit, changed);
  turnAway(order, kit, changed);
  for (let j = 1; j < order.length; j++) {
    const r = order[j];
    if (fixed(r)) continue;
    for (let i = 0; i < j; i++) {
      const o = order[i];
      if (MESH[r.route.key] && MESH[o.route.key] && r.route.side !== o.route.side) continue;
      const twin = r === moved && kindOf(r.route.key) === kindOf(o.route.key);
      if (partSpots(state, r, o, rs, kit, twin ? ORDER.twin : ORDER.spot) || partLanes(state, r, o, rs, kit, twin ? ORDER.twin : ORDER.lane)) changed.add(r);
    }
  }
  // Finishes still together, because a lane moved later or the man giving
  // way had no room: he tries again, then the other man makes room.
  for (let j = 1; j < order.length; j++) {
    for (let i = 0; i < j; i++) {
      const r = order[j];
      const o = order[i];
      if ((MESH[r.route.key] && MESH[o.route.key]) || !tight(r, o)) continue;
      if (!fixed(r) && partSpots(state, r, o, rs, kit, ORDER.spot)) changed.add(r);
      if (tight(r, o) && !fixed(o) && !MESH[o.route.key] && partSpots(state, o, r, rs, kit, ORDER.spot)) changed.add(o);
    }
  }
}

function tight(a, b) {
  const p = spotOf(a);
  const q = spotOf(b);
  return !!p && !!q && gap(p.x, p.y, q.x, q.y) < ORDER.spot - 0.05;
}

// A man settling out of a stop drifts to either side. Beside a teammate
// who stops too, he drifts away from him.
function turnAway(order, kit, changed) {
  for (const r of order) {
    const run = r.route.run;
    const L = lastLeg(r);
    if (!run.idle || !L.back || L.wall || fixed(r) || r.route.key === "comeback") continue;
    const dx = L.bx - L.ax;
    if (Math.abs(dx) < 0.3) continue;
    const x = L.ax - dx;
    if (x < run.edge || x > FIELD_WIDTH - run.edge) continue;
    // Measured from where the others stop, whichever way they drift.
    let here = 0;
    let there = 0;
    for (const o of order) {
      const p = o === r ? null : spotOf(o);
      if (!p) continue;
      const O = lastLeg(o);
      const ox = O.back && !O.wall ? O.ax : p.x;
      const oy = O.back && !O.wall ? O.ay : p.y;
      here += Math.max(0, ORDER.spot + 1 - gap(L.bx, L.by, ox, oy));
      there += Math.max(0, ORDER.spot + 1 - gap(x, L.by, ox, oy));
    }
    if (there < here - 0.2) {
      kit.drift(r, x);
      changed.add(r);
    }
  }
}

// The high mesh crosser runs over the low one.
function meshLevels(rs, kit, changed) {
  const hi = rs.find((r) => r.route.key === "meshHigh");
  const lo = rs.find((r) => r.route.key === "meshLow");
  if (!hi || !lo || hi.route.side === lo.route.side || fixed(lo) || fixed(hi)) return;
  const a = hi.route.pts;
  const b = lo.route.pts;
  if (a.length < 3 || b.length < 3) return;
  const need = ORDER.mesh - (a[1].y - b[1].y);
  if (need <= 0.05) return;
  kit.bend(lo, 1, b.length - 1, 0, -need * 0.6, 0.5);
  kit.bend(hi, 1, a.length - 1, 0, need * 0.4, 0.5);
  changed.add(lo);
  changed.add(hi);
}

// Where a route finishes, or null when that is far downfield.
function spotOf(r) {
  const L = lastLeg(r);
  if (!L.end || L.d0 + L.l > 42) return null;
  return { x: L.bx, y: L.by };
}

// How crowded (x, y) is among the others' finishes.
function crowd(rs, r, x, y, want) {
  let c = 0;
  for (const o of rs) {
    if (o === r) continue;
    const p = spotOf(o);
    if (p) c += Math.max(0, want - gap(x, y, p.x, p.y));
  }
  return c;
}

function partSpots(state, r, o, rs, kit, want) {
  const a = spotOf(r);
  const b = spotOf(o);
  if (!a || !b || gap(a.x, a.y, b.x, b.y) >= want) return false;
  const run = r.route.run;
  const L = mainLeg(r);
  const pts = r.route.pts;
  const last = pts.length - 1;
  // Ways to move: along his line, across it, or the whole route.
  const ways = [];
  const across = [-L.uy, L.ux];
  if (L.wall === "side") ways.push([0, 1], [0, -1]);
  else if (L.wall) ways.push([1, 0], [-1, 0]);
  else {
    ways.push([-L.ux, -L.uy], across, [-across[0], -across[1]], [L.ux, L.uy]);
    const d = gap(a.x, a.y, b.x, b.y);
    if (d > 0.3) ways.unshift([(a.x - b.x) / d, (a.y - b.y) / d]);
  }
  const most = want > ORDER.spot ? want : ORDER.most;
  let best = null;
  const was = crowd(rs, r, a.x, a.y, want) * 4;
  let cost = was;
  // A finish only just too near takes the short step that clears it.
  const twin = want > ORDER.spot;
  const slack = twin ? 0.2 : Math.min(0.2, was * 0.5);
  for (const [ux, uy] of ways) {
    // How far along this way clears the other finish.
    const al = (a.x - b.x) * ux + (a.y - b.y) * uy;
    const off = (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y) - al * al;
    const need = twin ? Infinity : Math.sqrt(Math.max(0, want * want - off)) - al + 0.05;
    const steps = need < 0.8 ? [need] : [];
    for (let m = 0.8; m <= most + 0.01; m += 0.5) {
      if (need > m - 0.5 && need < m && m > 0.8) steps.push(need);
      steps.push(m);
    }
    for (const m of steps) {
      const x = a.x + ux * m;
      const y = a.y + uy * m;
      if (!L.wall && (x < run.edge || x > FIELD_WIDTH - run.edge)) break;
      if (y > kit.top() + 0.01 || y < Math.min(a.y, state.los + 1.5)) break;
      if (!L.wall && m > L.l * 0.6 && ux * L.ux + uy * L.uy < -0.5) break;
      const c = crowd(rs, r, x, y, want) * 4 + m * (uy < -0.5 ? 1.15 : 1);
      if (c < cost - (best ? 0.2 : slack)) {
        cost = c;
        best = [ux * m, uy * m];
      }
    }
  }
  if (!best) return false;
  moveEnd(r, kit, best[0], best[1], last);
  return true;
}

// Moves the finish of his route.
function moveEnd(r, kit, dx, dy, last) {
  const run = r.route.run;
  const L = mainLeg(r);
  const from = L.f ?? L.i;
  const k = run.legs.indexOf(L);
  const P = k > 0 ? run.legs[k - 1] : null;
  const whole = run.idle || !P || (L.wall && Math.abs(dy) > Math.abs(dx) && Math.abs(L.ux) > 0.6) || (L.wall === "end" && Math.abs(L.uy) > 0.9);
  if (whole) {
    const i0 = P ? P.f ?? P.i : 0;
    // A flat or a crosser lifts its whole run across.
    if (ARCS.has(r.route.key) || CROSS.has(r.route.key) || r.route.key === "checkdown") kit.bend(r, Math.min(1, last), last, dx, dy, 0.6);
    else kit.bend(r, run.idle || !P ? 0 : i0, last, dx, dy, 0.5);
  } else kit.bend(r, from, last, dx, dy, from > 0 ? 0.3 : 0);
}

// The stretch of a route run after its first break.
function laneOf(r) {
  let L = mainLeg(r);
  // (Of a long route, the stretch that gets run.)
  if (L.d0 > 22) L = r.route.run.legs.find((q) => q.d0 + q.l > 26) || L;
  if (L.l < 6) return null;
  return L;
}

// Two men running the same way down one lane take a lane each.
function partLanes(state, r, o, rs, kit, want) {
  const A = laneOf(r);
  const B = laneOf(o);
  if (!A || !B || A.ux * B.ux + A.uy * B.uy < 0.9) return false;
  const up = Math.abs(A.uy) > 0.85;
  const flat = Math.abs(A.ux) > 0.85;
  if (!up && !flat && want <= ORDER.lane) return false;
  // Where the lanes overlap, within the yards that get run.
  const reachA = Math.min(A.l, Math.max(0, 30 - A.d0));
  const reachB = Math.min(B.l, Math.max(0, 30 - B.d0));
  if (reachA < 4 || reachB < 4) return false;
  const s0 = (B.ax - A.ax) * A.ux + (B.ay - A.ay) * A.uy;
  const s1 = s0 + reachB * (A.ux * B.ux + A.uy * B.uy);
  const lo = Math.max(0, s0);
  const hi = Math.min(reachA, s1);
  if (hi - lo < 5) return false;
  const mid = (lo + hi) / 2;
  const px = A.ax + A.ux * mid;
  const py = A.ay + A.uy * mid;
  const nx = -A.uy;
  const ny = A.ux;
  // Across from B's lane at that point.
  const tb = clamp((px - B.ax) * B.ux + (py - B.ay) * B.uy, 0, B.l);
  const side = (px - (B.ax + B.ux * tb)) * nx + (py - (B.ay + B.uy * tb)) * ny;
  if (Math.abs(side) >= want) return false;
  // Arriving far apart in time, they can share it.
  if (Math.abs(A.d0 + mid - (B.d0 + tb)) > 9 + (want > ORDER.lane ? 6 : 0)) return false;
  const last = r.route.pts.length - 1;
  const run = r.route.run;
  // Keep the order they lined up in.
  const lined = (r.x - o.x) * nx + (r.y - o.y) * ny;
  let sg = Math.abs(side) > 0.4 ? Math.sign(side) : lined >= 0 ? 1 : -1;
  if (flat && Math.abs(side) < 1.2) {
    // The man further inside takes the higher level.
    const inner = Math.abs(r.x - state.ballX) < Math.abs(o.x - state.ballX);
    sg = (ny > 0) === inner ? 1 : -1;
  }
  const clear = (m) => {
    const x = px + nx * m;
    const y = py + ny * m;
    if (x < 2.5 || x > FIELD_WIDTH - 2.5 || y > kit.top() - 0.5 || y < state.los + 1.2) return -1;
    let c = 99;
    for (const q of rs) {
      if (q === r) continue;
      const Q = laneOf(q);
      if (!Q || Q.ux * A.ux + Q.uy * A.uy < 0.7) continue;
      const t = (x - Q.ax) * Q.ux + (y - Q.ay) * Q.uy;
      if (t < -3 || t > Q.l + 3) continue;
      c = Math.min(c, gap(x, y, Q.ax + Q.ux * t, Q.ay + Q.uy * t));
    }
    return c;
  };
  const most = want > ORDER.lane ? want : ORDER.most;
  let pick = 0;
  let got = Math.abs(side) + 0.5;
  for (const s of [sg, -sg]) {
    const m = clamp(want - side * s, 0.5, most) * s;
    const c = Math.min(want, clear(m)) - (s === sg ? 0 : 0.8);
    if (c > got) {
      got = c;
      pick = m;
    }
    if (c >= want - 0.3) break;
  }
  if (!pick) return false;
  const dx = nx * pick;
  const dy = ny * pick;
  const k = run.legs.indexOf(A);
  if (ARCS.has(r.route.key) || CROSS.has(r.route.key)) kit.bend(r, Math.min(1, last), last, dx, dy, 0.6);
  else if (k === 0 || up) kit.bend(r, 0, last, dx, dy);
  else {
    const P = run.legs[k - 1];
    kit.bend(r, flat ? P.f ?? P.i : A.f ?? A.i, last, dx, dy);
  }
  return true;
}

// ------------------------------------------------------------ timing

// Closest approach of two tracks from sample `from`: { d, i }.
function nearest(A, B, from, to, slack) {
  let m = 1e9;
  let at = -1;
  for (let i = from; i <= to; i++) {
    const dx = A[i * 3] - B[i * 3];
    const dy = A[i * 3 + 1] - B[i * 3 + 1];
    let d = dx * dx + dy * dy;
    // Halfway between samples too, for men passing fast.
    if (i < to && d < 9) {
      const ex = (dx + A[i * 3 + 3] - B[i * 3 + 3]) / 2;
      const ey = (dy + A[i * 3 + 4] - B[i * 3 + 4]) / 2;
      d = Math.min(d, ex * ex + ey * ey);
    }
    if (slack) {
      const s = slack[i];
      if (s > 0) {
        const q = Math.sqrt(d) + s;
        d = q * q;
      }
    }
    if (d < m) {
      m = d;
      at = i;
    }
  }
  return { d: Math.sqrt(m), i: at };
}

// Men lined up tight are allowed that while they get going.
function slackOf(a, b, n, room) {
  const d0 = gap(a.x, a.y, b.x, b.y);
  if (d0 >= room + 0.4) return null;
  const out = [];
  for (let i = 0; i <= n; i++) out.push(Math.max(0, room - d0 + 0.15) * clamp(1.6 - i * H * 1.2, 0, 1));
  return out;
}

function head(T, i, n) {
  const a = Math.max(0, i - 2);
  const b = Math.min(n, i + 2);
  const dx = T[b * 3] - T[a * 3];
  const dy = T[b * 3 + 1] - T[a * 3 + 1];
  const l = hypot(dx, dy);
  return l > 0.15 ? { x: dx / l, y: dy / l, v: l / ((b - a) * H) } : { x: 0, y: 1, v: 0 };
}

// Where two tracks cross and how many seconds after A that B gets there.
function crossing(A, B, i, n) {
  for (let u = Math.max(1, i - 8); u < Math.min(n - 1, i + 8); u++) {
    const px = A[u * 3];
    const py = A[u * 3 + 1];
    const rx = A[u * 3 + 3] - px;
    const ry = A[u * 3 + 4] - py;
    for (let v = Math.max(1, i - 8); v < Math.min(n - 1, i + 8); v++) {
      const qx = B[v * 3];
      const qy = B[v * 3 + 1];
      const sx = B[v * 3 + 3] - qx;
      const sy = B[v * 3 + 4] - qy;
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-6) continue;
      const a = ((qx - px) * sy - (qy - py) * sx) / den;
      const b = ((qx - px) * ry - (qy - py) * rx) / den;
      if (a >= 0 && a <= 1 && b >= 0 && b <= 1) return (v + b - u - a) * H;
    }
  }
  return null;
}

// Which of two men goes first where they meet: 0 for a, 1 for b.
export function firstOf(a, b, lead, t, kit, moved) {
  if (a.jetSnap !== b.jetSnap && (a.jetSnap || b.jetSnap)) return a.jetSnap ? 0 : 1;
  const pa = !!a.route.run.pre;
  const pb = !!b.route.run.pre;
  if (pa !== pb) return pa ? 0 : 1;
  // A flat route off the line goes under the man releasing upfield.
  const fa = ARCS.has(a.route.key);
  if (t < 2.2 && fa !== ARCS.has(b.route.key)) return fa ? 1 : 0;
  // Out of a bunch or a stack the man in front releases first.
  if (t < 1.8 && gap(a.x, a.y, b.x, b.y) < ORDER.bunch) {
    const ra = kit.rank(a);
    const rb = kit.rank(b);
    // Unless the man in front crosses the other's stem: he goes under it.
    const ca = CROSS.has(a.route.key);
    if (ca !== CROSS.has(b.route.key) && ra !== rb) return ra < rb ? 0 : 1;
    if (Math.abs(a.y - b.y) > 0.4) return a.y > b.y ? 0 : 1;
    if (ra !== rb) return ra < rb ? 0 : 1;
    if (a === moved || b === moved) return a === moved ? 1 : 0;
  }
  const ra = kit.rank(a);
  const rb = kit.rank(b);
  // One is clearly there first: he keeps going.
  if (lead != null && Math.abs(lead) > 0.25) return lead > 0 ? 0 : 1;
  if (ra !== rb) return ra < rb ? 0 : 1;
  if (lead != null && Math.abs(lead) > 0.02) return lead > 0 ? 0 : 1;
  return a.y >= b.y ? 0 : 1;
}

function roomFor(a, b) {
  const ka = a.route.key;
  const kb = b.route.key;
  // (He needs a little more of it, with the line in his way.)
  if (ARCS.has(ka) !== ARCS.has(kb) && gap(a.x, a.y, b.x, b.y) < 6) return ORDER.under;
  return (MESH[ka] && MESH[kb]) || (gap(a.x, a.y, b.x, b.y) < ORDER.bunch && (CROSS.has(ka) || CROSS.has(kb))) ? ORDER.rub : ORDER.room;
}

// Whether two men's legs come within `room` of each other at about the
// same time, by a rough guess from the yards run.
function mayMeet(a, b, room) {
  const A = a.route.run;
  const B = b.route.run;
  if (A.pre || B.pre || a.jetSnap || b.jetSnap) return true;
  const lag = (a.startAt || 0) - (b.startAt || 0);
  const lim = ORDER.span * 8;
  const m = room + 1.5;
  for (const P of A.legs) {
    if (P.d0 > lim) break;
    const lp = Math.min(P.l, lim - P.d0);
    for (const Q of B.legs) {
      if (Q.d0 > lim) break;
      if (Math.min(P.ax, P.bx) - m > Math.max(Q.ax, Q.bx) || Math.min(Q.ax, Q.bx) - m > Math.max(P.ax, P.bx)) continue;
      if (Math.min(P.ay, P.by) - m > Math.max(Q.ay, Q.by) || Math.min(Q.ay, Q.by) - m > Math.max(P.ay, P.by)) continue;
      for (let s = 0; s < lp + 2; s += 2) {
        const u = Math.min(s, lp);
        const x = P.ax + P.ux * u;
        const y = P.ay + P.uy * u;
        const w = clamp((x - Q.ax) * Q.ux + (y - Q.ay) * Q.uy, 0, Q.l);
        const dx = Q.ax + Q.ux * w - x;
        const dy = Q.ay + Q.uy * w - y;
        if (dx * dx + dy * dy > m * m) continue;
        const dt = lag + (P.d0 + u - Q.d0 - w) / 7.5;
        // A man who has stopped stays there.
        if (Math.abs(dt) < ORDER.apart || (dt > 0 && Q.end && w >= Q.l - 2) || (dt < 0 && P.end && u >= P.l - 2)) return true;
      }
    }
  }
  return false;
}

function boxOf(r) {
  let x0 = r.x;
  let x1 = r.x;
  let y0 = r.y;
  let y1 = r.y;
  for (const L of r.route.run.legs) {
    if (L.d0 > 45) break;
    const l = Math.min(L.l, 45 - L.d0);
    const x = L.ax + L.ux * l;
    const y = L.ay + L.uy * l;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const pre = r.route.run.pre;
  if (pre) {
    x0 = Math.min(x0, pre.xs[0]);
    x1 = Math.max(x1, pre.xs[0]);
    y0 = Math.min(y0, pre.ys[0]);
  }
  return [x0 - 3, x1 + 3, y0 - 3, y1 + 3];
}

// Plans who goes where among the route runners, at the snap.
export function orderRoutes(state, kit) {
  const rs = state.receivers.filter((r) => r.route && r.route.run);
  if (rs.length < 2) return;
  const moved = movedMan(state);
  const changed = new Set();
  spread(state, rs, kit, moved, changed);
  const n = Math.round(ORDER.span / H);
  const boxes = rs.map(boxOf);
  const M = rs.map((r) => ({ r, T: null }));
  const pairs = [];
  for (let i = 0; i < rs.length; i++) {
    for (let j = i + 1; j < rs.length; j++) {
      const A = boxes[i];
      const B = boxes[j];
      if (A[0] < B[1] && B[0] < A[1] && A[2] < B[3] && B[2] < A[3]) {
        const room = roomFor(rs[i], rs[j]);
        if (!mayMeet(rs[i], rs[j], room)) continue;
        pairs.push({ i, j, room, slack: slackOf(rs[i], rs[j], n, room), A: null, B: null });
      }
    }
  }
  for (const p of pairs) for (const k of [p.i, p.j]) if (!M[k].T) M[k].T = kit.track(rs[k], 0, n);
  const W = { M, rs, pairs, n, kit, moved };
  for (let round = 0; round < ORDER.rounds; round++) {
    let any = false;
    for (const p of pairs) {
      // Looked at already as they now run.
      if (p.A === M[p.i].T && p.B === M[p.j].T) continue;
      const c = nearest(M[p.i].T.at, M[p.j].T.at, 2, n, p.slack);
      if (c.d < p.room && settle(W, p, c, changed)) any = true;
      p.A = M[p.i].T;
      p.B = M[p.j].T;
    }
    if (!any) break;
  }
  for (const r of changed) kit.done(r, 0);
}

function costOf(W, k, T) {
  let cost = 0;
  for (const p of W.pairs) {
    if (p.i !== k && p.j !== k) continue;
    const o = W.M[p.i === k ? p.j : p.i];
    const c = nearest(T.at, o.T.at, 2, W.n, p.slack);
    const pen = p.room + 0.1 - c.d;
    if (pen > 0.1) cost += (pen + pen * pen * 2) * ORDER.hit;
    else if (pen > 0) cost += pen * 5;
  }
  return cost;
}

function settle(W, p, c, changed) {
  const { M, n, kit, moved } = W;
  const A = M[p.i];
  const B = M[p.j];
  const t = c.i * H;
  const satA = A.T.end >= 0 && A.T.end <= c.i + 2;
  const satB = B.T.end >= 0 && B.T.end <= c.i + 2;
  const lead = crossing(A.T.at, B.T.at, c.i, n);
  let first = firstOf(A.r, B.r, lead, t, kit, moved);
  // A man sitting there stays; the runner goes round him.
  if (satA !== satB) first = satA ? 0 : 1;
  else if (satA && satB) first = rank(A.r, kit, moved) <= rank(B.r, kit, moved) ? 0 : 1;
  const k1 = first ? p.j : p.i;
  const k2 = first ? p.i : p.j;
  M[k2].r.route.run.yields = M[k1].r.id;
  let ok = giveWay(W, k2, k1, c, lead != null, false);
  if (ok.changed) changed.add(M[k2].r);
  if (ok.left > 0 && !fixed(M[k1].r)) {
    const c2 = nearest(M[k1].T.at, M[k2].T.at, 2, n, p.slack);
    if (c2.d < p.room) {
      const o2 = giveWay(W, k1, k2, c2, lead != null, true);
      if (o2.changed) changed.add(M[k1].r);
      ok = { changed: ok.changed || o2.changed };
    }
  }
  return ok.changed;
}

function later(T, k, n) {
  const at = [];
  for (let i = 0; i <= n; i++) {
    const j = clamp(i - k, 0, n);
    at.push(T.at[j * 3], T.at[j * 3 + 1], T.at[j * 3 + 2]);
  }
  return { at, end: T.end };
}

// Track T moved across by `m` along (nx, ny) from sample i on, as a guess.
function guess(T, i, n, nx, ny, m, back) {
  const at = [];
  for (let j = 0; j <= n; j++) {
    let w = clamp((j - (i - 9)) / 7, 0, 1);
    if (back) w *= clamp(1 - (j - (i + 3)) / 8, 0, 1);
    at.push(T.at[j * 3] + nx * m * w, T.at[j * 3 + 1] + ny * m * w, T.at[j * 3 + 2]);
  }
  return { at, end: T.end };
}

// Makes man k give way to man o. `lead`: he is the one meant to go first,
// so he only goes sooner or steps aside.
function giveWay(W, k, o, c, crosses, lead) {
  const { M, n, kit } = W;
  const r = M[k].r;
  const q = M[o].r;
  if (fixed(r)) return { changed: false, left: 1 };
  const run = r.route.run;
  const T = M[k].T;
  const U = M[o].T;
  const i = c.i;
  const t = i * H;
  const now = costOf(W, k, T);
  // Giving way should not put his finish nearer another man's.
  const end = spotOf(r);
  const was = end ? crowd(W.rs, r, end.x, end.y, ORDER.spot) : 0;
  const near = (dx, dy) => (end ? Math.max(0, crowd(W.rs, r, end.x + dx, end.y + dy, ORDER.spot) - was) * ORDER.crowd : 0);
  const h = head(T.at, i, n);
  const g = head(U.at, i, n);
  const s = Math.max(0, T.at[i * 3 + 2]);
  let li = run.legs.findIndex((L) => L.d0 + L.l >= s);
  if (li < 0) li = run.legs.length - 1;
  let L = run.legs[li];
  if (L.back && li > 0) L = run.legs[--li];
  const nx = h.v ? -h.y : -L.uy;
  const ny = h.v ? h.x : L.ux;
  const dot = h.x * g.x + h.y * g.y;
  const sitting = T.end >= 0 && T.end <= i + 4;
  const last = r.route.pts.length - 1;
  const cands = [];
  const key = r.route.key;

  // Timing.
  if (!sitting && dot < 0.8) {
    if (!lead) {
      for (const w of ORDER.waits) {
        if (t > 2.6 && w > 0.3) break;
        const own = w * ORDER.waitCost + (t > 2 ? 0.6 : 0);
        cands.push({ wait: w, own, guess: own + costOf(W, k, later(T, Math.round(w / H), n)) });
      }
      if (t > 1.2) {
        for (const e of ORDER.eases) {
          const own = (1 - e) * ORDER.easeCost;
          const lag = Math.max(1, Math.round((1 - e) * i * 0.8));
          cands.push({ ease: { k: e, to: s + 1 }, own, guess: own + costOf(W, k, later(T, lag, n)) });
        }
      }
    } else if (r.startAt > 0.2 && !r.route.delay) {
      const w = -Math.min(0.15, r.startAt - 0.12);
      cands.push({ wait: w, own: 0.8, guess: 0.8 + costOf(W, k, later(T, -1, n)) });
    }
  }

  // A line beside him.
  let sg = (T.at[i * 3] - U.at[i * 3]) * nx + (T.at[i * 3 + 1] - U.at[i * 3 + 1]) * ny >= 0 ? 1 : -1;
  let only = false;
  if (MESH[key] && MESH[q.route.key]) {
    sg = (ny > 0 ? 1 : -1) * MESH[key];
    only = true;
  } else if (dot < -0.5 && Math.abs(ny) > 0.6 && !lead) {
    // Head on, the man giving way ducks under.
    sg = ny < 0 ? 1 : -1;
  } else if (crosses && g.v > 1 && !lead && Math.abs(dot) < 0.7) {
    // Crossing behind him.
    sg = nx * g.x + ny * g.y < 0 ? 1 : -1;
  }
  const toEnd = L.d0 + L.l - s;
  const ending = sitting || (L.end && toEnd < 7) || (run.legs[li + 1] && run.legs[li + 1].back && toEnd < 8);
  const dirs = [[nx, ny, sg]];
  if (ending) dirs.push([-L.ux, -L.uy, 1]);
  for (const [dx, dy, s0] of dirs) {
    for (const sgn of only || (dx === -L.ux && dy === -L.uy) ? [s0] : [s0, -s0]) {
      let pick = null;
      for (const m of ORDER.shifts) {
        const own = m * (sgn === s0 ? 1 : 1.5) + (lead ? 0.8 : 0) + (dy * sgn < -0.5 && !only ? 0.3 : 0) + (crosses && t < 1.6 && !ending ? 1.2 : 0);
        const hit = costOf(W, k, guess(T, i, n, dx, dy, m * sgn, !ending)) + (ending ? near(dx * m * sgn, dy * m * sgn) : 0);
        const cand = { dx: dx * m * sgn, dy: dy * m * sgn, m, own, guess: own + hit };
        if (!pick || cand.guess < pick.guess) pick = cand;
        if (hit === 0) {
          cands.push({ dx: dx * (m + 0.5) * sgn, dy: dy * (m + 0.5) * sgn, m: m + 0.5, own: own + 0.5, guess: own + 0.5 + (ending ? near(dx * (m + 0.5) * sgn, dy * (m + 0.5) * sgn) : 0) });
          break;
        }
      }
      cands.push(pick);
    }
  }
  cands.sort((a, b) => a.guess - b.guess);

  const K0 = kit.keep(r);
  const apply = (cd, alt) => {
    kit.put(r, K0);
    if (cd.wait) r.startAt = K0.startAt + cd.wait;
    else if (cd.ease) run.ease = cd.ease;
    else if (ending) moveEnd(r, kit, cd.dx, cd.dy, last);
    else if (alt) {
      // The whole leg over.
      const P = li > 0 ? run.legs[li - 1] : null;
      const i0 = P ? P.f ?? P.i : 0;
      const N = run.legs[li + 1];
      // (Left where it was, the next leg would tilt down to the sideline.)
      const i1 = L.end || (N && (N.back || (N.wall === "side" && cd.dy > 0))) ? last : L.j;
      kit.bend(r, i0, i1, cd.dx, cd.dy, 0.4);
    } else {
      kit.around(r, detour(L, s, cd.dx, cd.dy, cd.m, dot > 0.7 ? 6 : 1.5));
      if (s < 8) run.rel = null;
    }
  };
  let best = null;
  let bestCost = now;
  let bestHit = now;
  let tried = 0;
  for (const cd of cands) {
    if (tried >= ORDER.tries) break;
    if (cd.own >= bestCost) continue;
    const whole = L.kind === "square" || dot > 0.7;
    const ways = !cd.m || ending ? [false] : tried + 1 < ORDER.tries ? [whole, !whole] : [whole];
    for (const alt of ways) {
      apply(cd, alt);
      const V = kit.track(r, 0, n);
      const hit = costOf(W, k, V);
      const E = end && spotOf(r);
      const c1 = hit + cd.own + (E ? near(E.x - end.x, E.y - end.y) : 0);
      tried++;
      if (c1 < bestCost - 0.5) {
        best = { K: kit.keep(r), V };
        bestCost = c1;
        bestHit = hit;
      }
      if (hit < 1) break;
    }
    if (best && bestHit < 1) break;
  }
  kit.put(r, best ? best.K : K0);
  if (best) M[k].T = best.V;
  return { changed: !!best, left: bestHit >= 1 ? bestHit : 0 };
}

// A way round that is out by `s` yards along and back on his line after.
function detour(L, s, dx, dy, m, hold) {
  const b = Math.max(0.3, s - 1);
  const a = Math.max(-1.5, b - Math.max(1.5, m * 2.2));
  let c = Math.max(b, s + hold);
  const back = 2 + m * 2.5;
  const end = L.d0 + L.l;
  if (L.kind === "square" && c + back > end - L.lead) c = Math.max(c, end + L.lead);
  return { a, b, c, d: c + back, x: dx, y: dy };
}

// ------------------------------------------------------------ mid-play

// Where his teammates are sitting or about to sit.
export function matesNear(state, r) {
  const out = [];
  for (const o of state.receivers) {
    if (o === r || !o.route || !o.route.run || o.route.run.left) continue;
    if (o.status === "settled") out.push({ x: o.x, y: o.y });
    else {
      const L = lastLeg(o);
      if (L.end && !L.wall && gap(o.x, o.y, L.bx, L.by) < 14) out.push({ x: L.bx, y: L.by });
    }
  }
  return out;
}

// How far across a settled man may slide toward x before he crowds a
// teammate sitting there or about to.
export function slideRoom(state, r, x) {
  const way = x > r.x ? 1 : -1;
  let most = Math.abs(x - r.x);
  if (most < 1e-6) return x;
  for (const o of state.receivers) {
    if (o === r || !o.route || !o.route.run || o.route.run.left) continue;
    let ox = o.x;
    let oy = o.y;
    if (o.status !== "settled") {
      const L = lastLeg(o);
      if (!L.end || L.wall) continue;
      ox = L.bx;
      oy = L.by;
    }
    const dy = Math.abs(oy - r.y);
    const ahead = (ox - r.x) * way;
    if (dy >= ORDER.slide || ahead <= 0 || ahead - ORDER.slide >= most) continue;
    if (o.status !== "settled" && gap(o.x, o.y, ox, oy) > 6) continue;
    most = Math.min(most, Math.max(0, ahead - Math.sqrt(ORDER.slide * ORDER.slide - dy * dy)));
  }
  return r.x + way * most;
}

// He runs on from a window he meant to sit in: round any teammate in the way.
export function orderOn(state, r, kit) {
  const run = r.route.run;
  const L = run.legs[run.k];
  if (!L || run.chase) return;
  const n = Math.round(ORDER.live / H);
  const others = [];
  for (const o of state.receivers) {
    if (o === r || !o.route || !o.route.run || o.route.run.left || o.screenBlock) continue;
    const dx = o.x - r.x;
    const dy = o.y - r.y;
    const ahead = dx * L.ux + dy * L.uy;
    if (ahead < -2 || ahead > 24 || Math.abs(dy * L.ux - dx * L.uy) > 8) continue;
    if (o.status === "settled") {
      const at = [];
      for (let i = 0; i <= n; i++) at.push(o.x, o.y, 0);
      others.push(at);
    } else if (o.status === "route" || o.status === "check") others.push(kit.track(o, state.t, n).at);
  }
  if (!others.length) return;
  const t0 = state.t;
  const look = (T) => {
    let best = { d: 99, i: 0, o: null };
    let cost = 0;
    for (const O of others) {
      const c = nearest(T.at, O, 2, n, null);
      if (c.d < ORDER.room) cost += (ORDER.room - c.d) * ORDER.hit;
      if (c.d < best.d) best = { d: c.d, i: c.i, o: O };
    }
    return { cost, ...best };
  };
  const T = kit.track(r, t0, n);
  const c = look(T);
  if (!c.cost) return;
  const h = head(T.at, c.i, n);
  const nx = -h.y;
  const ny = h.x;
  const s = T.at[c.i * 3 + 2];
  const s0 = T.at[2];
  let sg = (T.at[c.i * 3] - c.o[c.i * 3]) * nx + (T.at[c.i * 3 + 1] - c.o[c.i * 3 + 1]) * ny >= 0 ? 1 : -1;
  if (MESH[r.route.key]) sg = (ny > 0 ? 1 : -1) * MESH[r.route.key];
  const was = run.around;
  let best = was;
  let cost = c.cost;
  for (const m of [1.2, 2]) {
    for (const sgn of [sg, -sg]) {
      run.around = was;
      const b = Math.max(s0 + 0.5, s - 1);
      const cc = Math.max(b, s + 1.5);
      kit.around(r, { a: Math.max(s0 - 1, b - Math.max(2, m * 2.5)), b, c: cc, d: cc + 2.5 + m * 2.5, x: nx * m * sgn, y: ny * m * sgn });
      const v = look(kit.track(r, t0, n)).cost + m + (sgn === sg ? 0 : 0.4);
      if (v < cost) {
        cost = v;
        best = run.around;
      }
      if (cost < 3.5) break;
    }
    if (cost < 3.5) break;
  }
  run.around = best;
  if (best !== was && run.cut == null) kit.done(r, t0);
}
