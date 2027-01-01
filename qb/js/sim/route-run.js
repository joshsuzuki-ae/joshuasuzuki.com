// How a receiver runs his route on the measured body (players.js): when he
// leaves the line, how hard he runs, where he gathers for a break and how
// much speed he carries through it. routes.js keeps the drawn paths; this
// module reshapes a copy at the snap and runs it. The same step runs the
// receiver and the ghost that predicts him (routeAhead), so a lead lands
// where he will be.
//
// Figures from NFL tracking and tape: receivers reach 1 yd/s 0.4 s after the
// snap; peak speed is about 5.4 yd/s on hitches, 5.8 on slants, 6.5 on digs
// and 7.5 on verticals; speed kept through a cut falls with its angle; a
// third of digs and outs are sharp and a third rounded.

import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, atan2, sin, cos, exp } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { moveDir, brake, speedOf, timeToCover, curveS0, S0_OVER_TOP } from "./players.js";
import { createRng } from "./rng.js";

export const RUN = {
  start: [0.24, 0.46], // seconds from the snap to his first step
  drive: 0.95, // share of his acceleration off the line
  recover: 0.7, // and out of a cut
  pressDrive: 0.85,
  vary: 0.04, // pace spread either way
  stemVary: 0.45, // yards of stem either way
  group: 3.6, // waypoints this close make one break
  square: 55, // degrees from which a break is a square cut
  stop: 120, // and a stop
  brakeSquare: 0.45, // share of his braking into a square cut
  brakeStop: 0.75, // and into a stop
  plant: 0.9, // speed left at the top of a stop
  back: 2.2, // speed coming back out of one
  leadK: 0.9, // share of a true arc's lead he turns on
  leadSquare: 3.6, // most yards before a corner that he starts to turn
  leadSpeed: 5.5,
  cutLat: 1.2, // share of his sideways ceiling a planted cut may use
  look: 0.35, // seconds ahead he aims along his line
  endSettle: 1.8,
  // Seconds before the break that a ball may leave for him.
  lead: { speed: 0.15, square: 0.25, stop: 0.45 },
};

// Cruise speed as a share of top speed.
const PACE = {
  go: 0.82, fade: 0.82, seam: 0.82, bendSeam: 0.82, post: 0.82, corner: 0.82, deepCross: 0.82, wheel: 0.82,
  outUp: 0.8, sluggo: 0.8, sail: 0.76, shallow: 0.78, meshHigh: 0.76, meshLow: 0.76,
  dig: 0.67, daggerDig: 0.7, basic: 0.67, out: 0.68, comeback: 0.72, curl: 0.68,
  slant: 0.62, glance: 0.7, quickOut: 0.64, speedOut: 0.64, stickOut: 0.64, whip: 0.62,
  flat: 0.63, arrow: 0.63, swing: 0.63, angle: 0.64, checkdown: 0.55,
  hitch: 0.66, stick: 0.66, snag: 0.64,
};

// Routes whose drawn shape stays as it is.
const FIXED = new Set(["meshHigh", "meshLow", "swing", "checkdown", "angle", "wheel", "whip", "outUp", "sluggo", "snag"]);
// Screens keep the timing their rules were built on.
const OWN = new Set(["screen", "bubble", "shovel", "stalk"]);

// Speed kept and sideways acceleration used, by the angle of the cut.
const CUT = [
  [0, 1, 4], [30, 1, 4.4], [45, 1, 5], [55, 0.97, 5.8], [65, 0.9, 6.4],
  [75, 0.82, 6.8], [85, 0.75, 7], [105, 0.55, 7], [180, 0.3, 7],
];
function cutRow(deg) {
  for (let i = 1; i < CUT.length; i++) {
    if (deg <= CUT[i][0]) {
      const a = CUT[i - 1];
      const b = CUT[i];
      const u = (deg - a[0]) / (b[0] - a[0]);
      return { kept: lerp(a[1], b[1], u), lat: lerp(a[2], b[2], u) };
    }
  }
  return { kept: 0.3, lat: 7 };
}

const DEG = 180 / Math.PI;
const turnOf = (ax, ay, bx, by) => atan2(ax * by - ay * bx, ax * bx + ay * by);
const clampX = (x, m) => clamp(x, m, FIELD_WIDTH - m);
const r3 = (v) => Math.round(v * 1000) / 1000;

// Whether this runner takes the route.
export const runsRoute = (route) => !!route && !route.block && !route.stalk && !route.legal && !OWN.has(route.key) && route.pts.length > 0;

// ------------------------------------------------------------ reshaping

// Waypoints that make one corner: [{ i0, i1 }]. Close waypoints bending the
// same way are one break; a double move stays two.
function groups(pts, x0, y0) {
  const out = [];
  const turnAt = (i) => {
    const a = i ? pts[i - 1] : { x: x0, y: y0 };
    const p = pts[i];
    const n = pts[i + 1];
    return turnOf(p.x - a.x, p.y - a.y, n.x - p.x, n.y - p.y);
  };
  let i = 0;
  while (i < pts.length - 1) {
    let j = i;
    let sum = turnAt(i);
    while (j + 1 < pts.length - 1 && !pts[j].settleVsZone && !pts[j + 1].settleVsZone && hypot(pts[j + 1].x - pts[j].x, pts[j + 1].y - pts[j].y) < RUN.group) {
      const th = turnAt(j + 1);
      if (th * sum < 0 && Math.abs(th) > 0.3 && Math.abs(sum) > 0.3) break;
      sum += th;
      j++;
    }
    out.push({ i0: i, i1: j });
    i = j + 1;
  }
  return out;
}

function reshape(state, r, route, g, edge) {
  const pts = route.pts;
  const x0 = r.x;
  const y0 = r.y;
  const gs = groups(pts, x0, y0);
  const styles = pts.map(() => 0.5);
  for (const c of gs) styles[c.i0] = g.next();
  const dd = g.range(-RUN.stemVary, RUN.stemVary);
  const back = g.next();
  const sway = g.range(-0.5, 0.5);
  if (FIXED.has(route.key) || r.jetSnap) return styles;
  const last = pts[pts.length - 1];
  const open = END_LINE_OPP - state.los > 24;
  // A little spread in the stem.
  if (gs.length && open && !route.customDepth && !route.vertical && pts[0].y - state.los > 4) {
    const k = pts[0].y - state.los > 9 ? 1.4 : 0.8;
    for (const p of pts) p.y += dd * k;
  }
  let ax = x0;
  let ay = y0;
  for (const c of gs) {
    const a = pts[c.i0];
    const n = pts[c.i1 + 1];
    if (n === last && n.stop && c.i0 === c.i1 && n.y < a.y) {
      // Coming back out of a stop: short hitches mostly sit.
      const deep = a.y - state.los > 8;
      const want = Math.min(a.y - n.y, route.key === "comeback" ? lerp(1.5, 2.3, back) : deep ? lerp(0.7, 1.5, back) : lerp(0.5, 1, back));
      const sx = route.key === "comeback" ? (n.x - a.x) * 0.6 : (n.x - a.x) * 0.7 + sway * 0.6;
      n.x = clampX(a.x + sx, edge);
      n.y = a.y - want;
    } else if (n === last && !n.stop && open) {
      const inx = a.x - ax;
      const iny = a.y - ay;
      const ox = n.x - a.x;
      const oy = n.y - a.y;
      const li = hypot(inx, iny) || 1;
      const lo = hypot(ox, oy) || 1;
      const deg = Math.abs(turnOf(inx, iny, ox, oy)) * DEG;
      if (iny / li > 0.85 && deg > 74 && deg < 112 && lo > 5) {
        // Digs and outs climb after the break: less on a sharp one.
        const exit = lerp(87, 77, styles[c.i0]) / DEG;
        const slope = cos(exit) / sin(exit);
        const rise = Math.min(3, Math.abs(ox) * slope);
        if (rise > oy) {
          const top = a.y - rise * 0.3;
          const k = rise / Math.abs(ox);
          for (let m = c.i0; m <= c.i1; m++) pts[m].y = top + Math.abs(pts[m].x - a.x) * k;
          n.y = top + rise;
        }
      }
    }
    ax = pts[c.i1].x;
    ay = pts[c.i1].y;
  }
  return styles;
}

// ------------------------------------------------------------ planning

// The legs he runs: one to each corner. `i` is the corner's first waypoint
// and `j` its last.
function layout(r, route, run, x, y, from) {
  const pts = route.pts;
  const a = r.attrs;
  const gs = groups(pts, run.x0, run.y0).filter((c) => c.i1 >= from);
  gs.push({ i0: pts.length - 1, i1: pts.length - 1 });
  // Corner points: where the line in meets the line out.
  const cs = [];
  let ax = x;
  let ay = y;
  for (const c of gs) {
    const p = pts[c.i0];
    const q = pts[c.i1];
    let cx = p.x;
    let cy = p.y;
    if (c.i1 > c.i0) {
      const n = pts[c.i1 + 1];
      const ux = p.x - ax;
      const uy = p.y - ay;
      const wx = n.x - q.x;
      const wy = n.y - q.y;
      const den = ux * wy - uy * wx;
      const lu = hypot(ux, uy) || 1;
      const lw = hypot(wx, wy) || 1;
      cx = (p.x + q.x) / 2;
      cy = (p.y + q.y) / 2;
      if (Math.abs(den) / (lu * lw) > 0.25) {
        const s = ((q.x - p.x) * wy - (q.y - p.y) * wx) / den;
        const ix = p.x + ux * s;
        const iy = p.y + uy * s;
        if (s > -0.2 && hypot(ix - cx, iy - cy) < 2.5) {
          cx = ix;
          cy = iy;
        }
      }
    }
    cs.push({ i: c.i0, j: c.i1, x: cx, y: cy });
    ax = cx;
    ay = cy;
  }
  const legs = [];
  ax = x;
  ay = y;
  for (const c of cs) {
    const l = hypot(c.x - ax, c.y - ay);
    const prev = legs[legs.length - 1];
    legs.push({
      i: c.i, j: c.j, ax, ay, bx: c.x, by: c.y, l,
      ux: l > 1e-3 ? (c.x - ax) / l : prev ? prev.ux : 0,
      uy: l > 1e-3 ? (c.y - ay) / l : prev ? prev.uy : 1,
      v: run.cruise, vEnd: run.cruise, lead: 0, dec: a.decel * RUN.brakeStop, lat: a.lat * 0.8,
      kind: null, turn: 0, hold: 0, holdFor: 0, drive: RUN.drive, end: null, back: false, style: run.styles[c.i] ?? 0.5,
    });
    ax = c.x;
    ay = c.y;
  }
  // The speed he is likely to bring into each corner.
  let v = speedOf(r);
  const reach = (L) => {
    const s0 = curveS0(a, L.v);
    const tau = (a.speed * S0_OVER_TOP) / (a.accel * L.drive);
    return Math.min(L.v, s0 - (s0 - Math.min(v, L.v)) * exp(-timeToCover(a, Math.min(v, L.v), L.l, L.v) / tau));
  };
  for (let k = 0; k < legs.length; k++) {
    const L = legs[k];
    const N = legs[k + 1];
    const p = pts[L.i];
    v = reach(L);
    if (p.settleVsZone && run.sits) {
      L.end = "sit";
      L.kind = "stop";
      L.vEnd = 0;
      L.turn = Math.PI;
      continue;
    }
    if (!N) {
      if (p.stop) {
        L.end = "stop";
        L.vEnd = 0;
        if (L.back) L.dec = a.decel * 0.5;
        else {
          L.kind = "stop";
          L.turn = Math.PI;
        }
      }
      continue;
    }
    const th = turnOf(L.ux, L.uy, N.ux, N.uy);
    const deg = Math.abs(th) * DEG;
    L.turn = th;
    if (pts[N.i].stop && N.uy < 0 && deg > 90) {
      L.kind = "stop";
      L.vEnd = RUN.plant;
      N.v = clamp(N.l * 1.5, run.back, 4);
      N.drive = 0.8;
      N.back = true;
      continue;
    }
    if (deg < 14) {
      L.lead = Math.min(1, L.l * 0.3);
      continue;
    }
    const row = cutRow(deg);
    if (deg >= RUN.stop) {
      L.kind = "stop";
      L.vEnd = v = 1.5;
      N.drive = RUN.recover;
      continue;
    }
    let kept = row.kept;
    let lat = row.lat;
    if (deg >= RUN.square) {
      L.kind = "square";
      kept = clamp(kept + lerp(-0.1, 0.08, L.style), 0.45, 0.97);
      lat *= lerp(1.12, 0.88, L.style);
      L.vEnd = Math.max(2.8, v * kept);
      L.dec = a.decel * RUN.brakeSquare;
      N.drive = RUN.recover;
    } else {
      L.kind = "speed";
      lat *= lerp(1.15, 0.85, L.style);
      L.vEnd = kept < 1 ? v * kept : run.cruise;
      L.dec = a.decel * 0.4;
      N.drive = RUN.drive * 0.9;
    }
    lat = Math.min(a.lat * RUN.cutLat, lat * (a.lat / 7.48));
    L.lat = lat;
    N.lat = lat;
    v = Math.min(v, L.vEnd);
    const half = Math.abs(th) / 2;
    const tan = sin(half) / cos(half);
    // The arc has to fit the legs either side of it.
    const most = Math.max(0.3, Math.min(L.l * 0.4, N.l * 0.5, L.kind === "square" ? RUN.leadSquare : RUN.leadSpeed));
    const fit = Math.max(2.8, Math.sqrt((lat * most) / (tan * RUN.leadK)));
    if (v > fit) {
      v = fit;
      L.vEnd = fit;
    }
    L.lead = clamp((RUN.leadK * ((v * v) / lat) * tan), 0.3, most);
    L.hold = v < 4.8 && deg < 72 && k === 0 ? 0 : v;
    L.holdFor = (Math.abs(th) * v) / lat;
  }
  // Braking limits carry back over short legs.
  for (let k = legs.length - 2; k >= 0; k--) {
    const L = legs[k];
    const N = legs[k + 1];
    if (N.back) continue;
    const cap = Math.sqrt(N.vEnd * N.vEnd + 2 * N.dec * Math.max(0, N.l - N.lead));
    if (cap < L.vEnd) L.vEnd = cap;
  }
  return legs;
}

// Plans the route `r` runs. `o`: { sits, edge, covert }.
export function planRoute(state, r, o = {}) {
  const route = r.route;
  const g = createRng(`${state.setup ? state.setup.seed : 1}:run:${r.id}`);
  const edge = o.edge ?? 2.5;
  route.pts = route.pts.map((p) => ({ ...p }));
  const styles = reshape(state, r, route, g, edge);
  const share = (PACE[route.key] ?? (route.depth === "deep" ? 0.85 : route.depth === "mid" ? 0.74 : 0.66)) + g.range(-RUN.vary, RUN.vary);
  const run = {
    cruise: r.attrs.speed * clamp(share, 0.5, 0.97),
    back: RUN.back + g.range(-0.3, 0.5),
    x0: r.x, y0: r.y, styles, sits: !!o.sits, edge, outlet: !route.vertical, covert: !!o.covert,
    legs: null, k: 0, cutT: -9, rel: null, ready: false, now: 0,
  };
  run.legs = layout(r, route, run, r.x, r.y, 0);
  // The release: a little sideways off the line, more against press.
  const L = run.legs[0];
  const side = g.chance(0.5) ? 1 : -1;
  const mag = g.next();
  const pressed = !!o.pressed;
  if (L.l > 5 && L.uy > 0.85 && !r.jetSnap && r.y > state.los - 3) {
    run.rel = { off: side * (pressed ? lerp(0.5, 1.3, mag) : lerp(0, 0.7, mag)), pressed };
  }
  route.run = run;
  const wait = g.range(RUN.start[0], RUN.start[1]);
  r.startAt = r.jetSnap || speedOf(r) > 1 ? 0 : r3((route.delay || 0) + (route.delay ? wait * 0.5 : wait) + (r.releaseDelay || 0));
  schedule(r);
}

// After a waypoint moved (a window picked against zone).
export function relayRoute(r) {
  const run = r.route.run;
  const L = run.legs[run.k];
  if (!L) return;
  const kept = run.legs.slice(0, run.k);
  run.legs = kept.concat(layout(r, r.route, run, L.ax, L.ay, L.i));
}

// He doesn't sit after all: on down the route.
export function runOn(r) {
  const run = r.route.run;
  run.sits = false;
  const L = run.legs[run.k];
  for (const b of r.breaks) if (L && b.idx === L.i && b.kind === "stop") b.off = run.now;
  if (r.brk && r.brk.off != null) r.brk = null;
  relayRoute(r);
}

// ------------------------------------------------------------ the step

const OPTS = { speed: 0, cruise: 0, drive: 1, brake: 1, turn: 1, free: true, planned: true };
function go(p, ux, uy, v, cruise, dt, drive, dec, lat) {
  OPTS.speed = v;
  OPTS.cruise = cruise;
  OPTS.drive = drive;
  OPTS.brake = clamp(dec / p.attrs.decel, 0.2, 1);
  OPTS.turn = clamp(lat / p.attrs.lat, 0.3, RUN.cutLat);
  moveDir(p, ux, uy, 1, dt, OPTS);
}

// Yards along (ux, uy) until he meets the sideline's edge or the end line.
function toWall(run, x, y, ux, uy) {
  let w = Infinity;
  run.wallEnd = false;
  if (run.outlet && Math.abs(ux) > 0.15) {
    w = Math.max(0, ux < 0 ? (x - run.edge) / -ux : (FIELD_WIDTH - run.edge - x) / ux);
  }
  if (uy > 0.1) {
    const e = Math.max(0, (END_LINE_OPP - RUN.endSettle - y) / uy);
    if (e < w) {
      w = e;
      run.wallEnd = true;
    }
  }
  return w;
}

// One step along the route at time t. Returns "wait", "run", "end" (at his
// stop), "sit" (at his window against zone) or "wall" (at the sideline).
export function runStep(r, t, dt) {
  const route = r.route;
  const run = route.run;
  const a = r.attrs;
  if (t < r.startAt) {
    brake(r, dt);
    return "wait";
  }
  const legs = run.legs;
  const v = speedOf(r);
  const stopDec = a.decel * RUN.brakeStop;
  let L = legs[run.k];
  let along = (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
  let left = L.l - along;
  const last = run.k === legs.length - 1;

  if (L.end) {
    const gap = hypot(L.bx - r.x, L.by - r.y);
    if (gap < 0.4 || (left < 0.2 && gap < 3) || (v < 0.5 && gap < 1.2 && t > r.startAt + 0.6)) {
      route.idx = L.i;
      return L.end === "sit" ? "sit" : "end";
    }
  } else if (!last && (left <= L.lead + (L.kind === "stop" ? 0.15 : 0) || hypot(L.bx - r.x, L.by - r.y) < 0.4)) {
    if (L.kind === "stop" && v > 1.7 && left > -2) {
      brake(r, dt, 1);
      return "run";
    }
    if (r.breaks && L.kind) markBreak(r, L, t, v);
    run.k++;
    run.cutT = t;
    L = legs[run.k];
    along = (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
    left = L.l - along;
  }
  // The drawn index moves on halfway round the corner.
  if (run.k > 0) {
    const C = legs[run.k - 1];
    if (route.idx < L.i) {
      const inCut = C.kind && C.kind !== "stop" && v > 1 && r.vx * L.ux + r.vy * L.uy < r.vx * C.ux + r.vy * C.uy && t - run.cutT < 0.7;
      if (!inCut) route.idx = L.i;
    }
  }
  const isLast = run.k === legs.length - 1;
  if (isLast && !L.end && left <= 0.8) route.idx = route.pts.length;

  // Follow the line, bending back onto it.
  let dx = L.ux;
  let dy = L.uy;
  if ((L.end || (!isLast && L.kind === "stop")) && left < 1.5 + v * 0.3) {
    dx = L.bx - r.x;
    dy = L.by - r.y;
    const d = hypot(dx, dy);
    if (d < 1e-3) {
      dx = L.ux;
      dy = L.uy;
    } else {
      dx /= d;
      dy /= d;
    }
  } else {
    let off = (r.x - L.ax) * -L.uy + (r.y - L.ay) * L.ux; // left of the line
    if (run.k === 0 && run.rel && along < 6) {
      // Out and back onto his line.
      const s = along + 1;
      const w = s < 2.8 ? s / 2.8 : Math.max(0, 1 - (s - 2.8) / 3.2);
      off -= run.rel.off * w * -L.uy;
    }
    const bend = clamp(-off / (1.5 + v * RUN.look), -0.5, 0.5);
    dx = L.ux - L.uy * bend;
    dy = L.uy + L.ux * bend;
    const d = hypot(dx, dy);
    dx /= d;
    dy /= d;
  }

  let want = L.v;
  let dec = L.dec;
  // He holds his cut speed round the corner.
  if (run.k > 0) {
    const C = legs[run.k - 1];
    if (C.hold && t - run.cutT < C.holdFor * 0.85 && (C.kind === "square" || C.hold < L.v * 0.97)) {
      want = Math.min(want, C.hold);
      dec = Math.max(dec, a.decel * 0.6);
    }
  }
  if (!isLast || L.end) {
    const room = Math.max(0, left - L.lead);
    const cap = Math.sqrt(L.vEnd * L.vEnd + 2 * L.dec * room);
    if (cap < want) {
      want = cap;
      if (v > cap + 0.3) dec = Math.min(a.decel, Math.max(dec, (v * v - L.vEnd * L.vEnd) / (2 * Math.max(0.3, room))));
    }
    if (L.end && want < 1) want = 1;
  }
  // The sideline and the end line.
  if (isLast || !L.end) {
    const w = toWall(run, r.x, r.y, L.ux, L.uy);
    if (w < 14 && (isLast || run.wallEnd || w <= left + 0.3)) {
      if (w < 0.5 || (w < 1.5 && v < 0.8 && t > r.startAt + 0.5)) return run.wallEnd ? "end" : "wall";
      const cap = Math.sqrt(2 * stopDec * Math.max(0, w - 0.2));
      if (cap < want) {
        want = Math.max(0.8, cap);
        dec = Math.max(dec, stopDec);
      }
    }
  }
  let drive = L.drive;
  if (run.k === 0 && run.rel && run.rel.pressed && along < 3) drive = RUN.pressDrive;
  const lat = t - run.cutT < 1.4 ? L.lat : Math.max(L.lat, a.lat * 0.6);
  go(r, dx, dy, want, L.back ? run.cruise : L.v, dt, drive, Math.min(a.decel, dec * 1.08), lat);
  return "run";
}

// ------------------------------------------------------------ prediction

function ghostOf(r, held = 1) {
  const route = r.route;
  return {
    x: r.x, y: r.y, vx: r.vx, vy: r.vy, attrs: r.attrs, fatigue: r.fatigue, held, faceTarget: null,
    startAt: r.startAt,
    route: { pts: route.pts, idx: route.idx, run: { ...route.run } },
  };
}

const H = 1 / 60;
const HORIZON = 4;
const cache = new WeakMap();

function rollout(state, r, heldFor) {
  const run = r.route.run;
  let c = cache.get(run);
  if (c && c.t === state.t && c.x === r.x && c.y === r.y && c.legs === run.legs && c.heldFor === heldFor) return c;
  c = { t: state.t, x: r.x, y: r.y, legs: run.legs, heldFor, held: r.held ?? 1, g: ghostOf(r), xs: [r.x], ys: [r.y], over: false, n: 0 };
  cache.set(run, c);
  return c;
}

function extend(c, n) {
  const g = c.g;
  while (c.n < n) {
    if (c.over) {
      brake(g, H);
    } else {
      g.held = c.n * H < c.heldFor ? c.held : 1;
      const res = runStep(g, c.t + (c.n + 1) * H, H);
      if (res !== "run" && res !== "wait") {
        c.over = true;
        brake(g, H);
      }
    }
    g.x += g.vx * H;
    g.y += g.vy * H;
    c.n++;
    c.xs.push(g.x);
    c.ys.push(g.y);
  }
}

// Where `r` will be T seconds from now on his route.
export function routeAhead(state, r, T, heldFor = 0) {
  const c = rollout(state, r, heldFor);
  const f = clamp(T, 0, HORIZON) / H;
  const i = Math.floor(f);
  extend(c, i + 1);
  const u = f - i;
  return { x: lerp(c.xs[i], c.xs[i + 1], u), y: lerp(c.ys[i], c.ys[i + 1], u) };
}

// ------------------------------------------------------------ breaks

// Fills r.breaks from a dry run of the route.
function schedule(r) {
  const run = r.route.run;
  const legs = run.legs;
  const g = ghostOf(r);
  const list = [];
  const at = new Map();
  legs.forEach((L, k) => {
    if (!L.kind) return;
    const N = legs[k + 1];
    const hin = atan2(L.uy, L.ux);
    const hout = L.end ? angleDiff(0, hin + Math.PI) : atan2(N.uy, N.ux);
    const b = {
      idx: L.i, x: L.bx, y: L.by, kind: L.kind, style: L.kind !== "stop" && L.style > 0.5 ? "round" : "sharp",
      in: hin, out: hout, turn: L.end ? Math.PI : L.turn,
      t: 0, brakeT: 0, doneT: 0, vIn: 0, vCut: 0,
      covert: run.covert || L.end === "sit", settled: false, off: null,
    };
    at.set(k, b);
    list.push(b);
  });
  const h = 1 / 30;
  let t = 0;
  let peak = 0;
  let peakT = 0;
  let k = 0;
  const close = (b, v, mid) => {
    b.vIn = r3(peak);
    b.vCut = r3(v);
    b.t = r3(t + mid);
    b.brakeT = r3(peak - v > 0.4 ? peakT : b.t);
    b.doneT = r3(b.t + (b.kind === "stop" ? 0.5 : Math.max(0.25, mid)));
    if (mid > 0) {
      b.x = r3(g.x + g.vx * mid * 0.7);
      b.y = r3(g.y + g.vy * mid * 0.7);
    } else {
      b.x = r3(g.x);
      b.y = r3(g.y);
    }
  };
  while (t < 6 && list.length && !list[list.length - 1].t) {
    t += h;
    const res = runStep(g, t, h);
    g.x += g.vx * h;
    g.y += g.vy * h;
    const v = speedOf(g);
    if (v >= peak - 0.02) {
      if (v > peak) peak = v;
      peakT = t;
    }
    const over = res !== "run" && res !== "wait";
    const now = g.route.run.k;
    if (now !== k || over) {
      const b = at.get(k);
      if (b && res !== "wall") close(b, v, over || b.kind === "stop" ? 0 : Math.min(0.6, legs[k].lead / Math.max(v, 2.5)));
      k = now;
      peak = v;
      peakT = t;
    }
    if (over) break;
  }
  r.breaks = list.filter((b) => b.t > 0);
  r.brk = r.breaks[0] || null;
  r.brkIn = r.brk ? r.brk.t : Infinity;
}

// He is at the break: its record takes the time it was made.
function markBreak(r, L, t, v) {
  for (const b of r.breaks) {
    if (b.idx !== L.i || b.off != null) continue;
    const now = r3(t + (b.kind === "stop" ? 0 : Math.min(0.6, L.lead / Math.max(v, 2.5))));
    const dt = now - b.t;
    b.t = now;
    b.brakeT = r3(Math.min(now, Math.max(0, b.brakeT + dt)));
    b.doneT = r3(b.doneT + dt);
    return;
  }
}

// Keeps r.brk, r.brkIn and the route's readiness current.
export function trackBreaks(r, t) {
  const run = r.route.run;
  run.now = t;
  const first = r.breaks[0];
  if (!run.ready && first && t >= first.t - RUN.lead[first.kind]) run.ready = true;
  if (r.brk && t > r.brk.t) {
    let n = 0;
    while (r.breaks[n] && t > r.breaks[n].t) n++;
    r.brk = r.breaks[n] || null;
  }
  r.brkIn = r.brk ? r.brk.t - t : Infinity;
}

// He settled: mark the break he settled at.
export function settleBreak(r, t) {
  for (let i = r.breaks.length - 1; i >= 0; i--) {
    const b = r.breaks[i];
    if (b.kind === "stop" && b.t <= t + 0.8) {
      b.settled = true;
      if (r.route.run.legs[r.route.run.k].end) {
        const dt = r3(t) - b.t;
        b.t = r3(t);
        b.brakeT = r3(Math.min(b.t, Math.max(0, b.brakeT + dt)));
        b.doneT = r3(b.doneT + dt);
      }
      break;
    }
  }
  dropBreaks(r, t);
}

// He left his route: the breaks still ahead are off.
export function dropBreaks(r, t) {
  if (!r.breaks) return;
  for (const b of r.breaks) if (b.off == null && b.t > t && !b.settled) b.off = t;
  r.brk = null;
  r.brkIn = Infinity;
}
