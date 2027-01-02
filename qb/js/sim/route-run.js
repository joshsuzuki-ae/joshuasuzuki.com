// How a receiver runs his route on the measured body (players.js): when he
// leaves the line, how hard he runs, where he gathers for a break and how
// much speed he carries through it. routes.js keeps the drawn paths; this
// module reshapes a copy at the snap and runs it. The same step runs the
// receiver and the ghost that predicts him (routeAhead), so a lead lands
// where he will be.
//
// Figures from NFL tracking and tape: receivers reach 1 yd/s 0.4 s after the
// snap; peak speed is about 5.4 yd/s on hitches, 5.8 on slants, 6.5 on digs
// and 7.5 on verticals, and effort grows with the length of the run; speed
// kept through a cut falls with its angle; a third of digs and outs are
// sharp and a third rounded. Short hitches mostly sit; a deep stop comes
// back about a yard and drifts outside when the ball is thrown to him.

import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, atan2, sin, cos, exp } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP, CENTER_X } from "./field.js";
import { moveDir, brake, speedOf, timeToCover, curveS0, S0_OVER_TOP } from "./players.js";
import { createRng } from "./rng.js";
import { ROUTES, ROUTE_DEPTH, buildRoutePath } from "./routes.js";
import { ORDER, orderRoutes, matesNear, orderOn, slideRoom } from "./route-order.js";

export const RUN = {
  start: [0.2, 0.38], // seconds from the snap to his first step
  drive: 1, // share of his acceleration off the line
  recover: 0.5, // and out of a cut
  pressDrive: 0.85,
  push: 0.04, // extra share of top speed whose sprint curve he leaves the line on
  vary: 0.04, // pace spread either way
  stemVary: 0.55, // yards of stem either way
  leanVary: 0.7, // yards his stem leans either way
  group: 3.6, // waypoints this close make one break
  chain: 6.5, // and this close when both bend the same way at speed
  square: 55, // degrees from which a break is a square cut
  stop: 120, // and a stop
  brakeSquare: 0.45, // share of his braking into a square cut
  brakeStop: 0.92, // and into a stop
  brakeSit: 0.68, // into a window against zone
  brakeWall: 0.72, // and at the sideline or the end line
  plant: 1.5, // speed left at the top of a stop
  feet: 2.6, // speed under which he pivots on a planted foot
  back: 2.1, // speed coming back out of a stop
  step: 7, // how hard he plants and steps off there
  leadK: 1.05, // share of a true arc's lead he turns on
  leadSquare: 5.2, // most yards before a corner that he starts to turn
  leadSpeed: 6.5,
  cutLat: 1.05, // share of his sideways ceiling a planted cut may use
  tighten: 1.12, // how far past its planned pull an arc may tighten
  look: 0.4, // seconds ahead he aims along his line
  endSettle: 1.8,
  // Effort grows with the yards run: from `growFrom` to `growTo` yards his
  // pace rises toward `grow` of top speed.
  growFrom: 18,
  growTo: 38,
  grow: 0.89,
  growMid: 0.03, // most that a route run at less than a vertical's pace adds
  // Seconds before the break that a throw to him may be called for.
  lead: { speed: 0.2, square: 0.3, stop: 0.45 },
  // Anticipation throws to deep in-breakers and stops: this share of the
  // ball's flight, at most `early` seconds.
  early: 0.6,
  earlyK: 0.55,
  // The verticals a shot play reads run harder: pace on the way out, the
  // pace they build to once clear (`from` yards in, over `over` yards),
  // drive, and how soon they leave. A post saves most of it for after his
  // break; a tight end runs `te` under that pace.
  shot: { pace: 0.755, clear: 0.89, from: 18, stem: 0.76, post: 0.9, over: 16, drive: 1, start: 1, te: 0.04 },
  // A wheel is thrown once he has turned up and is this far downfield.
  wheelUp: 4,
  space: 1.1, // yards teammates keep between them
  // Caught in a defender's hands (third and short): the collision takes
  // his speed off at `hit` yd/s², down to `r.held` of his pace.
  held: { hit: 11 },
  // A back's angle against zone reads the window `look` yards out. With
  // less than `open` yards of room there he works up to `short` yards short
  // of it or `far` past it, each yard costing `per`. `again` yards out he
  // looks once more, and moves up to `shift` yards if a defender has closed
  // to `close`. He brakes into it with `brake` of his legs.
  window: { look: 5.5, open: 3, short: 3, far: 4, per: 0.2, ahead: 0.7, brake: 0.85, again: 3.5, close: 2, shift: 2.5 },
  // Going round the quarterback and the linemen (route-avoid.js): how far
  // ahead he aims, how steeply he may cut across and how hard he turns.
  around: { look: 0.9, lookV: 0.28, steep: 1.3, lat: 0.95, back: 1.6, stepV: 2.6 },
  // After the catch, receivers nobody needs run on for this long.
  runOn: 2.2,
  ease: 0.55,
  // Seconds before the ball arrives that he leaves his route to meet it.
  handoff: 0.3,
  // A back checking out bends across from `bend` yards and drifts on to
  // `depth`, easing to `ease` of his pace, and pulls up `out` yards from his
  // start. `lat` is the most sideways pull he bends with.
  check: { bend: 0.5, depth: 4.5, out: 7, ease: 0.7, lat: 4.2, brake: 0.7 },
  // A shallow against zone: with his window taken he works on to the next
  // one, up to `next` yards further.
  shallow: { next: 9, room: 3.2 },
};

// Moved off his line by another body or by swerving round one (solid.js).
// `run.give` is the offset he carries: it follows him out for `take`
// seconds after the push, holds `hold` more, then he works back at `back`
// yards across per yard run (at least `creep` yd/s), never carrying more
// than `most`. A knock of `hard` yd/s shakes him fully: his pace drops by
// `slow` and his drive by `soft` for `shake` seconds. Held up against a
// body for `stuck` seconds he steps round by `slip` yards, or takes the cut
// or the stop where he is when within `near` yards. The offset is replaced
// whole, so a shallow copy of `run` can be run ahead without touching it.
export const GIVE = {
  on: true,
  feel: 0.04, // yd/s of change he notices in one step
  most: 2.2, carry: 0.15, take: 0.2, hold: 0.15, back: 0.22, creep: 0.7,
  hard: 3, slow: 0.05, soft: 0.25, shake: 0.5,
  stuck: 0.3, slip: 1.2, near: 2, feet: 2.6,
  late: 1.2, // yd/s taken off him before his breaks are timed again
  replan: 0.12, // seconds after the push that they are
  again: 1.5, // and seconds between while it goes on
  chase: 0.35, // yards off the planned way to a ball that ends running through
  free: true, // past the man he swerved round, he finds his own way back
  // Thrown well off his heading (cosine under `astray`) at over `thrown`
  // yd/s, he gathers himself: sheds the speed carrying him off it at `shed`
  // times his sideways pull, turns `turn` of that into speed along his leg,
  // and runs on from there, carrying up to `wide` yards and bending back
  // no steeper than `lean`.
  gather: true, astray: 0.6, thrown: 1.8, shed: 1.3, turn: 0.6, wide: 3.5, lean: 0.3,
};

// By position: drive off the line, braking at walls and windows, extra pace.
const BODY = {
  WR: { drive: 1, brake: 1, pace: 0, grow: 1 },
  TE: { drive: 1.22, brake: 0.95, pace: 0.01, grow: 0.5 },
  RB: { drive: 1.1, brake: 0.9, pace: 0.05, grow: 1, lat: 0.85 },
  FB: { drive: 1.1, brake: 0.92, pace: 0.04, grow: 0.5 },
};
RUN.body = BODY;

// Cruise speed as a share of top speed.
const PACE = {
  go: 0.755, fade: 0.755, seam: 0.755, bendSeam: 0.755, post: 0.755, corner: 0.765, deepCross: 0.76, wheel: 0.8,
  outUp: 0.76, sluggo: 0.76, sail: 0.75, shallow: 0.74, meshHigh: 0.77, meshLow: 0.77,
  dig: 0.67, daggerDig: 0.73, basic: 0.67, out: 0.68, comeback: 0.78, curl: 0.75,
  slant: 0.6, glance: 0.7, quickOut: 0.64, speedOut: 0.64, stickOut: 0.64, whip: 0.62,
  flat: 0.63, arrow: 0.63, swing: 0.63, angle: 0.68, checkdown: 0.6,
  hitch: 0.74, stick: 0.74, snag: 0.68,
};
RUN.pace = PACE;
// Yards taken off the drawn stem of routes that broke late.
const TRIM = { curl: -0.6, comeback: -1.5, daggerDig: -0.8, dig: 0.3, basic: 0, out: 0.5, hitch: -0.2, stick: -0.2 };
RUN.trim = TRIM;

// Routes whose drawn shape stays as it is.
const FIXED = new Set(["meshHigh", "meshLow", "swing", "checkdown", "angle", "wheel", "whip", "outUp", "sluggo", "snag"]);
// Screens keep the timing their rules were built on.
const OWN = new Set(["screen", "bubble", "shovel", "stalk"]);
const CROSS = new Set(["shallow", "meshHigh", "meshLow", "deepCross"]);
const ARCS = new Set(["flat", "arrow", "swing"]);
const DOUBLE = new Set(["outUp", "sluggo", "whip", "angle"]);
// Thrown before the break.
const EARLY = new Set(["dig", "daggerDig", "basic", "curl", "comeback"]);
const SHOTS = new Set(["go", "fade", "seam", "bendSeam", "post", "outUp", "sluggo"]);

// Speed kept and sideways acceleration used, by the angle of the cut.
const CUT = [
  [0, 1, 4], [30, 1, 4.2], [45, 1, 4.8], [55, 0.97, 5.4], [65, 0.9, 5.8],
  [75, 0.81, 6], [85, 0.75, 6.2], [105, 0.56, 6.4], [180, 0.3, 6.4],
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
  return { kept: 0.3, lat: 6.4 };
}

const DEG = 180 / Math.PI;
const turnOf = (ax, ay, bx, by) => atan2(ax * by - ay * bx, ax * bx + ay * by);
const clampX = (x, m) => clamp(x, m, FIELD_WIDTH - m);
const r3 = (v) => Math.round(v * 1000) / 1000;
const top = () => END_LINE_OPP - RUN.endSettle;
const gapOf = (a, b) => hypot(a.x - b.x, a.y - b.y);

// Whether this runner takes the route.
export const runsRoute = (route) => !!route && !route.block && !route.stalk && !route.legal && !OWN.has(route.key) && route.pts.length > 0;

// ------------------------------------------------------------ reshaping

// Waypoints that make one corner: [{ i0, i1 }]. Close waypoints bending the
// same way are one break; a double move stays two.
function groups(pts, x0, y0, reach = RUN.group) {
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
    while (j + 1 < pts.length - 1 && !pts[j].settleVsZone && !pts[j + 1].settleVsZone) {
      const d = gapOf(pts[j], pts[j + 1]);
      const th = turnAt(j + 1);
      if (d >= RUN.group) {
        // Two bends the same way, too close to run as two.
        if (d >= reach || th * sum <= 0 || Math.abs(th) < 0.2 || Math.abs(sum) < 0.3 || Math.abs(sum + th) > 1.9 || pts[j + 2].stop) break;
      } else if ((th * sum < 0 && Math.abs(th) > 0.3 && Math.abs(sum) > 0.3) || (Math.abs(th) > 1.8 && Math.abs(sum) > 0.4)) break;
      sum += th;
      j++;
    }
    out.push({ i0: i, i1: j });
    i = j + 1;
  }
  return out;
}

// The drawn path without the field's edges, when `pts` is still that path.
function rawPath(route, x, los) {
  const def = ROUTES[route.key];
  if (!def || def.pts.length !== route.pts.length) return null;
  const mod = route.customDepth != null ? { depth: route.customDepth } : null;
  const side = route.side || 1;
  const here = buildRoutePath(route.key, side, x, los, mod).pts;
  const far = buildRoutePath(route.key, side, x, 0, mod).pts;
  for (let i = 0; i < here.length; i++) if (Math.abs(here[i].y - route.pts[i].y) > 0.01 || Math.abs(here[i].x - route.pts[i].x) > 1.3) return null;
  return far.map((p) => p.y);
}

// Near the end line the break comes sooner, so the route keeps its shape.
function squeeze(route, x, los) {
  const pts = route.pts;
  const room = top() - los;
  if (room > 32 || pts.length < 2) return;
  const raw = rawPath(route, x, los);
  if (!raw) return;
  const key = route.key;
  const n = pts.length;
  if (route.vertical && !DOUBLE.has(key) && key !== "wheel") return;
  const spec = ROUTE_DEPTH[key];
  const b = raw[key === "deepCross" || key === "glance" ? 0 : (spec && spec.from) || 0];
  const diagonal = key === "post" || key === "corner" || key === "sail" || key === "deepCross" || key === "glance";
  const lim = Math.max(2.5, room - (diagonal ? clamp(room * 0.35, 3, 5) : 1.2));
  if (key === "post" || key === "corner" || key === "glance") {
    // A diagonal keeps its angle and ends at the end line.
    if (raw[n - 1] <= room) return;
    const drop = Math.max(0, b - lim);
    let i = 0;
    for (; i < n && raw[i] - drop <= room; i++) pts[i].y = los + Math.max(Math.min(raw[i], 1), raw[i] - drop);
    if (i === 0) return;
    const A = pts[i - 1];
    const dx = pts[i].x - A.x;
    const dy = los + raw[i] - drop - A.y;
    const u = dy > 0.1 ? (top() - A.y) / dy : 1;
    for (let j = i; j < n; j++) {
      pts[j].x = A.x + dx * u;
      pts[j].y = top();
    }
    return;
  }
  if (b > lim || (diagonal && raw[n - 1] > room)) {
    const nb = Math.min(b, lim);
    const s = nb / b;
    const over = raw[n - 1] - b;
    const s2 = over > 0 && room - nb < over ? (room - nb) / over : 1;
    for (let i = 0; i < n; i++) {
      const d = raw[i];
      pts[i].y = los + (d <= b ? (d > 0 ? d * s : d) : nb + (d - b) * s2);
    }
  }
}

// A crosser's landmark that lies behind him or on top of him moves ahead.
function unCross(route) {
  const pts = route.pts;
  if (!CROSS.has(route.key) || pts.length < 3) return;
  const end = pts[pts.length - 1];
  const dir = end.x < pts[0].x ? -1 : 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const least = pts[i - 1].x + dir * (i === 1 ? 5 : 3);
    if ((pts[i].x - least) * dir < 0) pts[i].x = (least - end.x) * dir > -2 ? (pts[i - 1].x + end.x) / 2 : least;
  }
}

// Where he goes in the second after a stop: [back, outside, speed].
function comeback(key, deep, g, thrown) {
  const u = g.next();
  const w = g.next();
  const s = g.next();
  if (key === "comeback") return thrown ? [lerp(1, 1.7, u), lerp(1.5, 2.4, w), 2.8] : [lerp(0.8, 1.4, u), lerp(1, 1.7, w), 2.1];
  if (thrown) {
    if (deep) return [lerp(0.7, 1.5, u), s < 0.85 ? lerp(1.2, 2.4, w) : -lerp(0.4, 1, w), 2.7];
    return [lerp(0.25, 0.8, u), s < 0.72 ? lerp(0.8, 1.8, w) : -lerp(0.5, 1.2, w), 2.2];
  }
  const side = s < 0.46 ? 1 : -1;
  if (deep) return [lerp(0.5, 1.3, u), side * lerp(0.6, 1.6, w), RUN.back];
  return [lerp(0.1, 0.5, u), side * lerp(0.8, 1.6, w), RUN.back * 0.95];
}

// A wheel in one sweep: out, then bending upfield with his speed.
function sweep(route, x0, y0, los, side, moving) {
  const pts = route.pts;
  if (route.key !== "wheel" || pts.length !== 4) return;
  const back = moving || los - y0 > 3;
  // Out of a fake he is already on his way: a tighter sweep.
  const wide = Math.min(moving ? 6 : back ? 8 : 8.5, Math.max(0, (side > 0 ? FIELD_WIDTH - 2 - x0 : x0 - 2)));
  const cy = Math.min(moving ? Math.max(los + 2, y0 + 5) : los + (back ? 1 : 4.5), top() - 3);
  const cx = x0 + side * wide;
  pts[0].x = lerp(x0, cx, 0.5);
  pts[0].y = lerp(y0, cy, 0.5);
  pts[1].x = cx;
  pts[1].y = cy;
  pts[2].x = pts[3].x = clampX(cx + side * 0.5, 1.5);
}

// A back's checkdown: through the line, then a short drift across it.
function leak(pts, x0, los, side, edge) {
  const K = RUN.check;
  const n = pts.length;
  pts[n - 2].y = Math.min(los + K.bend, top());
  pts[n - 1].x = clampX(x0 - side * K.out, edge);
  pts[n - 1].y = Math.min(los + K.depth, top());
  pts[n - 1].stop = true;
}

function reshape(state, r, route, g, edge, run) {
  const pts = route.pts;
  const x0 = r.x;
  const y0 = r.y;
  const los = state.los;
  const key = route.key;
  const side = route.side || (x0 < (state.ballX ?? CENTER_X) ? -1 : 1);
  if (!r.jetSnap) squeeze(route, x0, los);
  unCross(route);
  if (!r.jetSnap) sweep(route, x0, y0, los, side, speedOf(r) > 1);
  const gs = groups(pts, x0, y0);
  const styles = pts.map(() => 0.5);
  for (const c of gs) styles[c.i0] = g.next();
  const dd = g.range(-RUN.stemVary, RUN.stemVary);
  const lean = g.range(-RUN.leanVary, RUN.leanVary);
  const tilt = g.range(-1, 1);
  const last = pts[pts.length - 1];
  const open = END_LINE_OPP - los > 24;
  const free = !FIXED.has(key) && !r.jetSnap;
  // A slant's or a shallow's corner goes a little deeper, since he bends
  // through it from well before it.
  if (free && key === "slant" && !route.customDepth && pts.length > 2) {
    pts[0].y += 1.2 + dd * 0.6;
    pts[1].y += 0.8 + dd * 0.4;
  }
  if (free && key === "shallow" && !route.customDepth && pts.length > 2) pts[0].y += 1;
  if (key === "checkdown" && pts.length >= 3 && !r.jetSnap && y0 < los - 2.5) leak(pts, x0, los, side, edge);
  // A little spread in the stem.
  if (free && gs.length && !route.customDepth && !route.vertical && pts[0].y - los > 4) {
    const k = pts[0].y - los > 9 ? 1.3 : 0.6;
    let sh = (open ? dd * k : 0) + (open ? TRIM[key] || 0 : 0);
    if (!last.stop || last.y > pts[0].y) sh = Math.min(sh, Math.max(0, top() - Math.max(...pts.map((p) => p.y))));
    for (const p of pts) p.y += sh;
  }
  // And in the way it leans.
  if (free && gs.length && pts[0].y - los > 4) {
    const c = gs[0];
    const n = pts[c.i1 + 1];
    const k = clamp((pts[0].y - los) / 10, 0.4, 1.2);
    const sh = lean * k;
    if (n === last && last.stop) for (const p of pts) p.x = clampX(p.x + sh, edge);
    else {
      for (let m = 0; m <= c.i1; m++) pts[m].x = clampX(pts[m].x + sh, route.vertical ? 1.5 : edge);
      if (route.vertical || key === "glance") for (let m = c.i1 + 1; m < pts.length; m++) pts[m].x = clampX(pts[m].x + sh, route.vertical ? 1.5 : edge);
    }
  }
  let ax = x0;
  let ay = y0;
  for (const c of gs) {
    const a = pts[c.i0];
    const n = pts[c.i1 + 1];
    if (n === last && n.stop && c.i0 === c.i1 && n.y < a.y) {
      const deep = a.y - los > 8;
      const at = (cb) => ({ x: clampX(a.x + side * cb[1], edge), y: Math.max(Math.min(a.y, los + 1), a.y - cb[0]), v: cb[2] });
      const idle = at(comeback(key, deep, g, false));
      run.aim = at(comeback(key, deep, g, true));
      run.idle = idle;
      n.x = idle.x;
      n.y = idle.y;
    } else if (free && n === last && !n.stop && open) {
      const inx = a.x - ax;
      const iny = a.y - ay;
      const ox = n.x - a.x;
      const oy = n.y - a.y;
      const li = hypot(inx, iny) || 1;
      const lo = hypot(ox, oy) || 1;
      const deg = Math.abs(turnOf(inx, iny, ox, oy)) * DEG;
      if (iny / li > 0.85 && deg > 74 && deg < 112 && lo > 5) {
        // Digs and outs climb after the break: less on a sharp one.
        const exit = lerp(87, 74, styles[c.i0]) / DEG;
        const slope = cos(exit) / sin(exit);
        const rise = Math.min(3.2, Math.abs(ox) * slope);
        if (rise > oy) {
          const hi = a.y - rise * 0.3;
          const k = rise / Math.abs(ox);
          for (let m = c.i0; m <= c.i1; m++) pts[m].y = hi + Math.abs(pts[m].x - a.x) * k;
          n.y = hi + rise;
        }
      }
    } else if (free && open && (key === "post" || key === "corner" || key === "glance") && c === gs[0]) {
      // The angle out of a speed cut varies a little.
      const q = pts[c.i1];
      const d = gapOf(q, n) || 1;
      const sh = tilt * 0.07 * Math.min(d, 12);
      n.x = clampX(n.x + sh, edge);
    }
    ax = pts[c.i1].x;
    ay = pts[c.i1].y;
  }
  // Snapped on the move: one long bend out of the jet lane.
  if (r.jetSnap && pts.length >= 2) {
    const dir = last.x < x0 ? -1 : 1;
    const span = Math.abs(last.x - x0);
    const rise = last.y - y0;
    for (let i = 0; i < pts.length - 1; i++) {
      const u = (i + 1) / pts.length;
      pts[i].x = x0 + dir * span * u;
      pts[i].y = y0 + rise * (u * (2 - u)) * 0.95;
    }
  }
  return styles;
}

// ------------------------------------------------------------ planning

// Yards along (ux, uy) from (x, y) to the sideline's edge and the end line.
function wallSide(x, ux, edge) {
  if (Math.abs(ux) < 0.02) return Infinity;
  return Math.max(0, ux < 0 ? (x - edge) / -ux : (FIELD_WIDTH - edge - x) / ux);
}
const wallEnd = (y, uy) => (uy > 0.02 ? Math.max(0, (top() - y) / uy) : Infinity);

function mkLeg(run, a, i, j, ax, ay, bx, by, prev) {
  const l = hypot(bx - ax, by - ay);
  return {
    i, j, ax, ay, bx, by, l,
    ux: l > 1e-3 ? (bx - ax) / l : prev ? prev.ux : 0,
    uy: l > 1e-3 ? (by - ay) / l : prev ? prev.uy : 1,
    v: run.pace, vEnd: run.pace, lead: 0, dec: a.decel * RUN.brakeStop, lat: a.lat * 0.7,
    kind: null, turn: 0, hold: 0, holdFor: 0, drive: RUN.drive * run.body.drive, end: null, back: false,
    style: run.styles[i] ?? 0.5, wall: null, drawn: l, b: -1, quiet: false, used: 0,
    f: null, d0: 0, up: false, pivot: false, build: false, vEst: 0, vIn: 0,
  };
}

// The corners he runs through, without the ones that make no turn.
function corners(route, run, x, y, from) {
  const pts = route.pts;
  const reach = DOUBLE.has(route.key) || route.key === "wheel" || route.key === "slant" ? RUN.group : RUN.chain;
  const gs = groups(pts, run.x0, run.y0, reach).filter((c) => c.i1 >= from);
  const n = pts.length;
  gs.push({ i0: n - 1, i1: n - 1 });
  const cs = [];
  let ax = x;
  let ay = y;
  for (const c of gs) {
    const i0 = Math.max(c.i0, from);
    const p = pts[i0];
    const q = pts[c.i1];
    let cx = p.x;
    let cy = p.y;
    if (c.i1 > i0) {
      const m = pts[c.i1 + 1];
      const ux = p.x - ax;
      const uy = p.y - ay;
      const wx = m.x - q.x;
      const wy = m.y - q.y;
      const den = ux * wy - uy * wx;
      const lu = hypot(ux, uy) || 1;
      const lw = hypot(wx, wy) || 1;
      cx = (p.x + q.x) / 2;
      cy = (p.y + q.y) / 2;
      if (Math.abs(den) / (lu * lw) > 0.25) {
        const s = ((q.x - p.x) * wy - (q.y - p.y) * wx) / den;
        const ix = p.x + ux * s;
        const iy = p.y + uy * s;
        if (s > -0.2 && hypot(ix - cx, iy - cy) < 3.5) {
          cx = ix;
          cy = iy;
        }
      }
      cx = clampX(cx, run.outlet ? run.edge : 1.2);
      cy = Math.min(cy, top());
    }
    cs.push({ i: i0, j: c.i1, x: cx, y: cy });
    ax = cx;
    ay = cy;
  }
  const keeps = (c) => run.sits && pts[c.i].settleVsZone;
  const at = (k) => (k < 0 ? { x, y } : cs[k]);
  const drop = (k) => {
    cs[k + 1].from = cs[k].from ?? cs[k].i;
    cs.splice(k, 1);
  };
  // Jet motion and a first landmark underfoot.
  if (run.jet) while (cs.length > 1) drop(0);
  // Corners on top of each other, or that bend nothing.
  for (let pass = 0; pass < 3; pass++) {
    for (let k = 0; k < cs.length - 1; k++) {
      const A = at(k - 1);
      const C = cs[k];
      const B = cs[k + 1];
      if (keeps(C)) continue;
      const l1 = gapOf(A, C);
      const l2 = gapOf(C, B);
      const endStop = k + 1 === cs.length - 1 && (pts[B.i].stop || keeps(B));
      if (endStop && pts[B.i].stop && run.idle) continue;
      if (l1 < 0.8) {
        drop(k--);
        continue;
      }
      if (l2 < 1.5 && !endStop) {
        if (k + 1 === cs.length - 1) {
          // A stub at the end: the leg before it carries on.
          B.x = C.x + ((C.x - A.x) / l1) * Math.max(l2, 1);
          B.y = C.y + ((C.y - A.y) / l1) * Math.max(l2, 1);
          drop(k--);
        } else drop(k--);
        continue;
      }
      if (l2 < 2.2 && endStop) {
        drop(k--);
        continue;
      }
      const th = Math.abs(turnOf(C.x - A.x, C.y - A.y, B.x - C.x, B.y - C.y)) * DEG;
      if (th < 9) {
        drop(k--);
        continue;
      }
    }
  }
  if (route.key === "wheel" && pts.length === 4 && cs.length > 1) {
    for (let k = cs.length - 2; k >= 0; k--) if (cs[k].i !== 1 && cs[k].j !== 1) drop(k);
  }
  // The angle's two bends back inside are one turn.
  if (route.key === "angle" && cs.length > 2 && cs[0].i === 0 && cs[1].i === 1) {
    const C = cs[0];
    const B = cs[1];
    C.x = lerp(C.x, B.x, 0.2);
    C.y = lerp(C.y, B.y, 0.3);
    C.j = 1;
    cs.splice(1, 1);
  }
  // A short first step into a bend the same way: he bends from the start.
  if (from === 0 && cs.length > 1 && (ARCS.has(route.key) || CROSS.has(route.key) || route.key === "checkdown")) {
    const C = cs[0];
    const B = cs[1];
    const l1 = hypot(C.x - x, C.y - y);
    if (!keeps(C) && l1 < 2) drop(0);
    else if (ARCS.has(route.key) && cs.length > 2 && gapOf(C, B) < 5.5) {
      // One bend in an arc.
      if (l1 < 3.2) drop(0);
      else drop(1);
    }
  }
  // A corner whose last leg has no room before the sideline: he runs out
  // to the sideline on the leg before it.
  if (run.outlet && cs.length > 1) {
    const C = cs[cs.length - 2];
    const B = cs[cs.length - 1];
    const A = at(cs.length - 3);
    if (!keeps(C) && !keeps(B) && !pts[B.i].stop && Math.min(C.x, FIELD_WIDTH - C.x) < run.edge + 3 && Math.abs(C.x - A.x) > 1 && (B.x - C.x) * (C.x - A.x) >= 0 && Math.abs(B.x - C.x) < 3) {
      B.x = C.x;
      B.y = C.y;
      drop(cs.length - 2);
    }
  }
  return cs;
}

// The legs he runs: one to each corner. `i` is the corner's first waypoint
// and `j` its last.
function layout(r, route, run, x, y, from, lead0 = 0) {
  const pts = route.pts;
  const a = r.attrs;
  const cs = corners(route, run, x, y, from);
  const legs = [];
  let ax = x;
  let ay = y;
  const soft = run.body.brake;
  const wallDec = a.decel * RUN.brakeWall * soft;
  for (let k = 0; k < cs.length; k++) {
    const c = cs[k];
    const L = mkLeg(run, a, c.i, c.j, ax, ay, c.x, c.y, legs[legs.length - 1]);
    if (c.from != null) L.f = c.from;
    legs.push(L);
    ax = c.x;
    ay = c.y;
    const p = pts[c.i];
    if (p.settleVsZone && run.sits) {
      L.end = "sit";
      L.kind = "stop";
      L.vEnd = 0;
      L.turn = Math.PI;
      L.dec = p.window ? a.decel * RUN.window.brake : a.decel * RUN.brakeSit * soft;
      break;
    }
    if (k < cs.length - 1) {
      // A corner against the sideline with nowhere to go after it.
      const nx = cs[k + 1];
      if (run.outlet && !pts[nx.i].stop && !(run.sits && pts[nx.i].settleVsZone) && Math.min(c.x, FIELD_WIDTH - c.x) < run.edge + 1.2 && (nx.x - c.x) * (c.x < CENTER_X ? 1 : -1) < 1.5 && Math.abs(L.ux) > 0.3) {
        finish(L, legs, run, a, wallDec);
        break;
      }
      continue;
    }
    if (route.key === "checkdown" && p.stop && !run.jet) {
      L.v = run.pace * RUN.check.ease;
      L.vEnd = L.v;
      L.dec = a.decel * RUN.check.brake;
    }
    if (p.stop) {
      L.end = "stop";
      L.vEnd = 0;
      L.kind = "stop";
      L.turn = Math.PI;
      continue;
    }
    finish(L, legs, run, a, wallDec);
  }
  // The speed he is likely to bring into each corner.
  let v = speedOf(r);
  const reach = (L, len) => {
    const cap = paceAt(run, L, L.d0 + len);
    const s0 = curveS0(a, Math.max(cap, run.push));
    const tau = (a.speed * S0_OVER_TOP) / (a.accel * L.drive);
    const v0 = Math.min(v, cap);
    return Math.min(cap, s0 - (s0 - v0) * exp(-timeToCover(a, v0, Math.max(0, len), cap) / tau));
  };
  let d0 = from ? run.d : 0;
  legs[0].used = lead0;
  for (let k = 0; k < legs.length; k++) {
    const L = legs[k];
    const N = legs[k + 1];
    L.d0 = d0;
    d0 += L.l;
    if (!N) break;
    const th = turnOf(L.ux, L.uy, N.ux, N.uy);
    const deg = Math.abs(th) * DEG;
    L.turn = th;
    if (L.wall) {
      L.kind = "stop";
      L.vEnd = v = 1.6;
      continue;
    }
    if (N.end === "stop" && run.idle && N.i === pts.length - 1) {
      L.kind = "stop";
      L.vEnd = RUN.plant;
      L.dec = a.decel * RUN.brakeStop * (0.5 + 0.5 * soft);
      aimBack(L, N, run.thrown ? run.aim : run.idle);
      v = RUN.plant;
      continue;
    }
    v = reach(L, L.l - 1);
    if (deg < 14) {
      L.lead = Math.min(1.5, L.l * 0.3);
      continue;
    }
    const row = cutRow(deg);
    if (deg >= RUN.stop) {
      L.kind = "stop";
      L.vEnd = v = RUN.plant + 0.3;
      N.drive = 0.9;
      N.pivot = true;
      continue;
    }
    let kept = row.kept;
    let lat = row.lat;
    // Slants and shallows bend inside while still building speed.
    const slant = (route.key === "slant" || route.key === "shallow") && k === 0 && from === 0 && !run.jet && deg < 72 && L.l < 5.6 && N.l > 8;
    const arc = slant || ARCS.has(route.key) || CROSS.has(route.key) || route.key === "wheel" || route.key === "checkdown" || L.up;
    if (deg >= RUN.square && !(arc && deg < 70) && !(k === 0 && v < 4.8 && deg < 72 && route.key !== "angle")) {
      L.kind = "square";
      kept = clamp(kept + lerp(-0.1, 0.08, L.style), 0.5, 0.97);
      lat *= lerp(1.12, 0.88, L.style);
      L.vEnd = Math.max(3, v * kept);
      L.dec = a.decel * RUN.brakeSquare;
      N.drive = (DOUBLE.has(route.key) ? 0.95 : RUN.recover) * run.body.drive;
    } else {
      L.kind = "speed";
      lat *= lerp(1.12, 0.85, L.style);
      if (slant) lat *= route.key === "slant" ? 0.92 : 0.85;
      else if (arc) lat = Math.max(lat, 5);
      L.vEnd = kept < 1 && v > 4.8 ? v * kept : 99;
      L.dec = a.decel * 0.4;
      N.drive = RUN.drive * run.body.drive * (k === 0 ? 1 : 0.9);
    }
    if (route.key === "wheel" || slant) L.vEnd = 99;
    L.build = slant;
    lat = Math.min(a.lat * RUN.cutLat, lat * (a.lat / 7.48) * (run.body.lat || 1));
    const vEst = v;
    let vc = Math.min(v, L.vEnd);
    const half = Math.abs(th) / 2;
    const tan = sin(half) / cos(half);
    // The arc has to fit the legs either side of it.
    const wheel = route.key === "wheel" && k === 0 && !lead0;
    const inRoom = (L.l - L.used) * (wheel ? 0.9 : slant ? (route.key === "slant" ? 0.62 : 0.7) : k === 0 && !lead0 ? (L.l < 5 ? 0.4 : 0.6) : 0.85);
    const leaky = route.key === "checkdown" && N.end === "stop" && !N.wall;
    const outRoom = N.l * (leaky ? 0.8 : N.end && !N.wall ? 0.45 : N.wall ? 0.5 : legs[k + 2] ? 0.5 : 0.8);
    const most = Math.max(0.4, Math.min(inRoom, outRoom, L.kind === "square" ? RUN.leadSquare : wheel ? 8 : RUN.leadSpeed));
    let need = RUN.leadK * ((vc * vc) / lat) * tan;
    if (leaky) {
      lat = Math.min(lat, RUN.check.lat);
      need = RUN.leadK * ((vc * vc) / lat) * tan;
    } else if (need > most) {
      // Tighten the arc a little, then slow for it.
      lat = Math.min(a.lat * (L.kind === "square" || (arc && !slant) ? RUN.cutLat : 0.9), Math.max(lat, Math.min(lat * 1.1, (RUN.leadK * vc * vc * tan) / most)));
      const fit = Math.max(2.8, Math.sqrt((lat * most * 1.05) / (tan * RUN.leadK)));
      // Building through it, he may carry a little past the line.
      if (slant && vc > fit * 1.4) L.build = false;
      if (vc > fit && !L.build) {
        vc = fit;
        L.vEnd = fit;
      }
      need = RUN.leadK * ((vc * vc) / lat) * tan;
    }
    L.lat = lat;
    N.lat = lat;
    v = vc;
    L.lead = clamp(need, 0.3, most * 1.1);
    N.used = L.lead;
    L.hold = vc;
    L.vEst = vEst;
    L.holdFor = (Math.abs(th) * vc) / lat;
    if (route.key !== "wheel" && (deg < 20 || (arc && deg < 25))) L.quiet = true;
  }
  // Braking limits carry back over short legs.
  for (let k = legs.length - 2; k >= 0; k--) {
    const L = legs[k];
    const N = legs[k + 1];
    if (N.back) continue;
    const room = Math.max(0, N.l - N.lead - L.lead * 0.5);
    const cap = Math.sqrt(N.vEnd * N.vEnd + 2 * N.dec * room);
    if (cap < L.vEnd) {
      L.vEnd = Math.max(cap, L.kind === "stop" ? 0 : 2.4);
      if (L.hold > L.vEnd) L.hold = L.vEnd;
      L.dec = Math.max(L.dec, N.dec);
    }
  }
  // Some of the slowing happens on the way into the arc.
  for (const L of legs) {
    if (L.hold) L.vIn = L.vEnd < 50 ? Math.min(Math.max(L.vEst, L.hold), L.hold + Math.min(0.8, L.dec * L.holdFor * 0.4)) : 99;
  }
  return legs;
}

// The last leg runs on to the sideline or the end line.
function finish(L, legs, run, a, wallDec) {
  const edge = run.outlet ? run.edge : 1.5;
  let ws = wallSide(L.ax, L.ux, edge);
  let we = wallEnd(L.ay, L.uy);
  const stretch = (M, len) => {
    M.l = len;
    M.bx = M.ax + M.ux * len;
    M.by = M.ay + M.uy * len;
  };
  if (!run.outlet && ws < we) {
    // A vertical turns up inside the sideline.
    if (Math.abs(L.ux) < 0.05 || ws < 1) {
      L.ux = 0;
      L.uy = 1;
    } else {
      stretch(L, ws);
      L.up = true;
      const N = mkLeg(run, a, L.i, L.j, L.bx, L.by, L.bx, top(), L);
      N.drawn = 0;
      legs.push(N);
      L = N;
    }
    we = wallEnd(L.ay, L.uy);
    ws = Infinity;
  }
  if (run.outlet && Math.abs(L.ux) <= 0.15 && ws < we && L.uy > 0) {
    // Drifting toward the sideline far off: straighten up.
    const len = Math.min(L.l, ws);
    if (len < 1) {
      L.ux = 0;
      L.uy = 1;
      stretch(L, wallEnd(L.ay, 1));
    } else {
      stretch(L, len);
      L.up = true;
      const N = mkLeg(run, a, L.i, L.j, L.bx, L.by, L.bx, top(), L);
      N.drawn = 0;
      legs.push(N);
      L = N;
    }
    ws = Infinity;
    we = L.l;
  }
  if (ws === Infinity && we === Infinity) {
    // Heading back toward his own goal: pull up past the drawn end.
    stretch(L, L.l + 4);
    L.wall = "end";
    L.end = "stop";
    L.vEnd = 0;
    L.dec = wallDec;
    return;
  }
  if (we <= ws) {
    stretch(L, we);
    L.wall = "end";
    L.end = "stop";
    L.vEnd = 0;
    L.dec = wallDec;
    return;
  }
  // The sideline, past the line of scrimmage.
  const yMin = Math.min(run.los + 1, top());
  stretch(L, ws);
  if (L.by < yMin) {
    L.by = yMin;
    const l = hypot(L.bx - L.ax, L.by - L.ay) || 1;
    L.l = l;
    L.ux = (L.bx - L.ax) / l;
    L.uy = (L.by - L.ay) / l;
  }
  L.wall = "side";
  L.dec = wallDec;
  if (run.clock) {
    L.end = "stop";
    L.vEnd = 0;
    return;
  }
  const dx = run.qx - L.bx;
  const dy = run.qy - L.by;
  const d = hypot(dx, dy) || 1;
  const pull = Math.min(1.3, Math.max(0, d - 4));
  let bx = clampX(L.bx + (dx / d) * pull, run.edge);
  const by = clamp(L.by + (dy / d) * pull, yMin, top());
  if (Math.abs(bx - L.bx) < 1) bx = L.bx + (L.bx < CENTER_X ? 1 : -1) * 1.1;
  const N = mkLeg(run, a, L.i, L.j, L.bx, L.by, bx, by, L);
  N.end = "stop";
  N.vEnd = 0;
  N.back = true;
  N.wall = "back";
  N.v = 2.8;
  N.drive = 0.8;
  N.dec = a.decel * 0.6;
  N.drawn = 0;
  legs.push(N);
}

function aimBack(L, N, to) {
  N.ax = L.bx;
  N.ay = L.by;
  N.bx = to.x;
  N.by = to.y;
  const l = hypot(N.bx - N.ax, N.by - N.ay);
  N.l = Math.max(l, 0.3);
  N.ux = l > 1e-3 ? (N.bx - N.ax) / l : -L.ux;
  N.uy = l > 1e-3 ? (N.by - N.ay) / l : -L.uy;
  N.v = to.v;
  N.drive = 1;
  N.back = true;
  N.kind = null;
  N.turn = 0;
  N.dec = 3.5;
  L.turn = turnOf(L.ux, L.uy, N.ux, N.uy);
}

// His pace `d` yards into the run.
function paceAt(run, L, d) {
  if (L.back || !run.grow) return L.v;
  if (run.burst != null) return d < run.burst ? L.v : L.v + run.grow * clamp((d - run.burst) / (run.shot ? RUN.shot.over : 6), 0, 1);
  const u = clamp((d - RUN.growFrom) / (RUN.growTo - RUN.growFrom), 0, 1);
  return L.v + run.grow * u;
}

// Whether `r` runs one of the verticals a shot play is built on.
function isShot(state, r) {
  if (!SHOTS.has(r.route.key) || !state.reads) return false;
  const play = state.playDef || {};
  if (play.family !== "shot" && state.dropKey !== "paShot" && state.dropKey !== "paLong") return false;
  return state.reads.some((rd) => rd.id === r.id);
}

// Plans the route `r` runs. `o`: { sits, edge, covert, pressed, clock }.
export function planRoute(state, r, o = {}) {
  const route = r.route;
  const g = createRng(`${state.setup ? state.setup.seed : 1}:run:${r.id}`);
  const edge = o.edge ?? 2.5;
  route.pts = route.pts.map((p) => ({ ...p }));
  const body = BODY[r.pos] || BODY.WR;
  const q = state.dropTarget || state.qb || { x: state.ballX ?? CENTER_X, y: state.los - 7 };
  const run = {
    cruise: 0, back: RUN.back, x0: r.x, y0: r.y, styles: null, sits: !!o.sits, edge, outlet: !route.vertical,
    covert: !!o.covert || route.key === "stickOut" || !!ROUTES[route.key]?.vsMan,
    clock: o.clock ?? edge < 2, los: state.los, qx: q.x, qy: q.y, jet: !!r.jetSnap, body: { ...body },
    legs: null, k: 0, cutT: -9, rel: null, ready: false, readyT: Infinity, now: 0, d: 0, grow: 0, push: 0,
    idle: null, aim: null, thrown: false, wall: null, dep: -1, chase: null, cut: null,
    key: route.key, pace: 0, shot: false, burst: null, heldUp: false, sitY: null, eased: false, escortT: -1,
    around: null, looked: false,
    // (Here from the start, so that every run keeps one shape.)
    seen: null, give: null, ease: null, yields: null,
  };
  run.dep = route.pts.findIndex((p) => p.settleVsZone || p.window);
  run.styles = reshape(state, r, route, g, edge, run);
  const base = PACE[route.key] ?? (route.depth === "deep" ? 0.78 : route.depth === "mid" ? 0.74 : 0.66);
  const vary = g.range(-RUN.vary, RUN.vary);
  let share = clamp(base + body.pace + vary, 0.5, 0.95);
  const fast = base >= 0.75 && !EARLY.has(route.key);
  run.push = r.attrs.speed * (share + (fast ? 0.1 : RUN.push));
  const room = Math.max(0, RUN.grow - base) * body.grow;
  run.grow = r.attrs.speed * (fast ? room : Math.min(room, RUN.growMid * body.grow));
  run.shot = isShot(state, r);
  if (run.shot) {
    const S = RUN.shot;
    const post = route.key === "post";
    const by = vary * 0.5 - (r.pos === "TE" || r.pos === "FB" ? S.te : 0);
    share = Math.max(share, (post ? S.stem : S.pace) + by);
    const most = (post ? S.post : S.clear) + by;
    run.grow = r.attrs.speed * Math.max(0.03, most - share);
    run.burst = post ? Math.max(0, route.pts[0].y - r.y) : S.from;
    run.push = r.attrs.speed * Math.min(1, most + 0.04);
    run.body.drive = Math.max(body.drive, S.drive);
  } else if (route.key === "wheel") {
    run.push = r.attrs.speed;
    run.burst = 8;
  }
  run.cruise = run.pace = r.attrs.speed * share;
  run.legs = layout(r, route, run, r.x, r.y, 0);
  // The release: a little sideways off the line, more against press.
  const L = run.legs[0];
  const side = g.chance(0.5) ? 1 : -1;
  const mag = g.next();
  const pressed = !!o.pressed;
  if (L.l > 6 && L.uy > 0.85 && !r.jetSnap && r.y > state.los - 3) {
    run.rel = { off: side * (pressed ? lerp(0.6, 1.3, mag) : lerp(0, 0.6, mag)), pressed };
  }
  route.run = run;
  const wait = g.range(RUN.start[0], RUN.start[1]) * (route.key === "wheel" ? 0.5 : run.shot ? RUN.shot.start : 1);
  r.startAt = r.jetSnap || speedOf(r) > 1 ? 0 : r3((route.delay || 0) + (route.delay ? (route.delay < 0.5 ? 0 : wait * 0.5) : wait) + (r.releaseDelay || 0));
  r.breaks = [];
  schedule(r, 0);
}

// After a waypoint moved (a window picked against zone). A copy without
// `breaks` gets new legs only.
export function relayRoute(r) {
  const run = r.route.run;
  const L = run.legs[run.k];
  if (!L) return;
  const kept = run.legs.slice(0, run.k);
  if (!r.breaks) {
    const route = { ...r.route, key: r.route.key ?? run.key };
    run.legs = kept.concat(layout(r, route, run, L.ax, L.ay, L.f ?? L.i));
    return;
  }
  if (run.cut != null) markBreak(r, run.legs[run.cut], run.now);
  const along = (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
  const moved = along > 0.5;
  const next = layout(r, r.route, run, moved ? r.x : L.ax, moved ? r.y : L.ay, L.f ?? L.i, moved ? 0 : L.used);
  if (run.around) run.around = rebase(run.around, L.d0 + (moved ? along : 0), next[0].d0, moved);
  if (run.give && moved) run.give = { ...run.give, x: 0, y: 0, own: 0 };
  if (run.k > 0) {
    next[0].drive = L.drive;
    next[0].lat = Math.max(next[0].lat, L.lat);
    next[0].pivot = L.pivot;
  }
  run.legs = kept.concat(next);
  schedule(r, run.now);
}

// A shallow whose window against zone is taken works on to the next one
// along his line. False when there is none.
export function nextWindow(state, r) {
  const route = r.route;
  const run = route.run;
  const K = RUN.shallow;
  if (route.key !== "shallow" || !K.next || run.clock) return false;
  const L = run.legs[run.k];
  const wp = route.pts[L.i];
  const end = route.pts[route.pts.length - 1];
  if (!wp || end === wp) return false;
  const dir = end.x < wp.x ? -1 : 1;
  const v = speedOf(r);
  const least = Math.max(0, (r.x - wp.x) * dir) + (v * v) / (2 * r.attrs.decel * RUN.brakeSit);
  let best = null;
  let top = 0;
  const mates = state.solid && ORDER.on ? matesNear(state, r) : null;
  for (let s = Math.max(2.5, least); s <= K.next; s += 0.75) {
    const x = wp.x + dir * s;
    if (Math.min(x, FIELD_WIDTH - x) < 8) break;
    if (mates && mates.some((m) => hypot(m.x - x, m.y - wp.y) < ORDER.spot)) continue;
    let g = 9;
    for (const d of state.defense) {
      if (d.rush && d.rush.phase !== "dropped") continue;
      g = Math.min(g, hypot(d.x + d.vx * 0.6 - x, d.y + d.vy * 0.6 - wp.y));
    }
    if (g - s * 0.12 > top) {
      top = g - s * 0.12;
      best = { x, g };
    }
  }
  if (!best || best.g < K.room) return false;
  route.windowPicked = true;
  route.pts[L.i] = { ...wp, x: best.x };
  relayRoute(r);
  if (mates) orderOn(state, r, KIT);
  return true;
}

// He doesn't sit after all: on down the route.
export function runOn(r, state = null) {
  const run = r.route.run;
  run.sits = false;
  const L = run.legs.find((q, k) => k >= run.k && q.end === "sit") || run.legs[run.k];
  const b = L && r.breaks[L.b];
  if (b && b.off == null) {
    b.off = run.now;
    b.made = false;
  }
  relayRoute(r);
  if (state && state.solid && ORDER.on) orderOn(state, r, KIT);
}

// Coming to a window he may move (a back's angle against zone), he reads
// where the underneath defenders will be and sits in the open grass nearest
// his spot. Closer in he checks it once more. He always sits.
export function pickWindow(state, r) {
  const route = r.route;
  const run = route.run;
  const L = run.legs[run.k];
  const wp = route.pts[L.i];
  const W = RUN.window;
  const again = !!route.windowPicked;
  if (again && (run.looked || run.thrown)) return;
  if (hypot(wp.x - r.x, wp.y - r.y) >= (again ? W.again : W.look)) return;
  if (again) run.looked = true;
  route.windowPicked = true;
  const under = [];
  for (const d of state.defense) {
    if ((d.rush && d.rush.phase !== "dropped") || d.y - state.los >= 12) continue;
    under.push({ x: d.x + d.vx * W.ahead, y: d.y + d.vy * W.ahead });
  }
  const mates = state.solid && ORDER.on ? matesNear(state, r) : [];
  const gap = (x, y) => {
    let g = 99;
    for (const d of under) g = Math.min(g, hypot(d.x - x, d.y - y));
    for (const m of mates) g = Math.min(g, hypot(m.x - x, m.y - y) - 0.5);
    return g;
  };
  const here = gap(wp.x, wp.y);
  if (here >= (again ? W.close : W.open)) return;
  const dir = wp.x < r.x ? -1 : 1;
  const v = speedOf(r);
  const least = (v * v) / (2 * r.attrs.decel * W.brake) + 0.3;
  const togo = (wp.x - r.x) * dir;
  let best = here;
  let bx = wp.x;
  let by = wp.y;
  const far = again ? W.shift : W.far;
  for (let u = -W.short; u <= far + 1e-6; u += 0.5) {
    if (togo + u < least) continue;
    const x = clamp(wp.x + dir * u, Math.min(wp.x, state.ballX - 9), Math.max(wp.x, state.ballX + 9));
    for (const dy of [0, -1, 1]) {
      const y = clamp(wp.y + dy, Math.min(wp.y, state.los + 3), Math.min(top(), wp.y + 1));
      const g = Math.min(gap(x, y), W.open + 0.5) - (Math.abs(u) + Math.abs(dy)) * W.per;
      if (g > best + 0.1) {
        best = g;
        bx = x;
        by = y;
      }
    }
  }
  if (bx === wp.x && by === wp.y) return;
  route.pts[L.i] = { ...wp, x: bx, y: by };
  relayRoute(r);
}

// ------------------------------------------------------------ the step

const OPTS = { speed: 0, cruise: 0, drive: 1, brake: 1, turn: 1, free: true, planned: true, feet: 0 };
function go(p, ux, uy, v, cruise, dt, drive, dec, lat, feet = 0) {
  OPTS.speed = v;
  OPTS.cruise = cruise;
  OPTS.drive = drive;
  OPTS.brake = clamp(dec / p.attrs.decel, 0.2, 1);
  OPTS.turn = clamp(lat / p.attrs.lat, 0.3, RUN.cutLat * 1.1);
  OPTS.feet = feet;
  moveDir(p, ux, uy, 1, dt, OPTS);
}

// One step along the route at time t. Returns "wait", "run", "end" (at his
// stop) or "sit" (at his window against zone).
export function runStep(r, t, dt) {
  const run = r.route.run;
  if (run.give) run.give = { ...run.give };
  return stepOn(r, t, dt);
}

// The same for a run whose offset is its own.
function stepOn(r, t, dt) {
  const route = r.route;
  const run = route.run;
  const a = r.attrs;
  if (t < r.startAt) {
    const W = run.around && run.around.step;
    if (W && t >= W.t) {
      // Out of a rusher's way while he waits to go.
      const dx = W.x - r.x;
      const dy = W.y - r.y;
      const d = hypot(dx, dy) || 1e-3;
      const v = Math.min(RUN.around.stepV, d * 4);
      shift(r, (dx / d) * v, (dy / d) * v, RUN.step * dt);
    } else brake(r, dt);
    return "wait";
  }
  const legs = run.legs;
  const v = speedOf(r);
  run.d += v * dt;
  let L = legs[run.k];
  let along = (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
  let left = L.l - along;
  const last = run.k === legs.length - 1;
  const G = run.give ? carryGive(r, run, L, along, v, t, dt) : null;

  if (L.end) {
    const gap = hypot(L.bx - r.x, L.by - r.y);
    const since = t - run.cutT;
    let done;
    if (L.back) done = gap < 0.3 || (left < 0.1 && since > 0.3) || since > (L.wall ? 0.75 : 1);
    else done = gap < 0.45 || (left < 0.25 && gap < 3) || (v < 0.6 && gap < 1.5 && t > r.startAt + 0.6) || (L.wall && v < 1 && left < 1);
    // Moved off it near his spot, he settles where he is.
    if (G && !done && !L.back) done = (left < 0.25 && gap < 4) || (G.stuck > GIVE.stuck && gap < GIVE.near) || (gap < 1.6 && v > 1.6 && since > 0.5 && r.vx * (L.bx - r.x) + r.vy * (L.by - r.y) < 0.3 * v * gap);
    if (done) {
      route.idx = L.wall ? route.pts.length : L.i;
      if (r.breaks && L.kind && !L.back) markBreak(r, L, t);
      return L.end === "sit" ? "sit" : "end";
    }
  } else if (!last) {
    const stop = L.kind === "stop";
    let near = stop ? left <= 0.3 : left <= L.lead || hypot(L.bx - r.x, L.by - r.y) < 0.4;
    if (G && !near) {
      // Held up against a body short of the corner, he cuts here.
      near = (G.stuck > GIVE.stuck && left < GIVE.near + L.lead && !boxed(r, run, L)) || (stop && left < 1 && v < 1.2 && G.jolt > 0);
    }
    if (near) {
      if (G) {
        G.stuck = 0;
        G.slip = 0;
        // Through the corner he keeps only what lies across the new leg.
        const N = legs[run.k + 1];
        const raw = offLine(r, run, N, (r.x - N.ax) * N.ux + (r.y - N.ay) * N.uy);
        // Cut short of it, he takes the new leg from where he is.
        const early = left > L.lead + 0.4;
        const o = early ? raw - (stop ? 0 : Math.min(left, L.lead) * Math.abs(sin(L.turn)) * (L.turn < 0 ? -1 : 1)) : G.y * N.ux - G.x * N.uy;
        setGive(G, N, stop ? o * 0.5 : o);
        G.own = raw - (G.y * N.ux - G.x * N.uy);
      }
      if (stop && v > L.vEnd + 0.5 && left > -2.5) {
        brake(r, dt, 1);
        return "run";
      }
      if (r.breaks && L.kind) {
        if (stop) markBreak(r, L, t);
        else run.cut = run.k;
      }
      run.k++;
      run.cutT = t;
      if (L.wall) run.wall = "back";
      L = legs[run.k];
      along = (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
      left = L.l - along;
    }
  }
  const C = run.k > 0 ? legs[run.k - 1] : null;
  const since = t - run.cutT;
  // The drawn index moves on halfway round the corner.
  let folded = L.f != null;
  if (C && route.idx < (L.f ?? L.i)) {
    const inCut = C.kind && C.kind !== "stop" && v > 1 && r.vx * L.ux + r.vy * L.uy < r.vx * C.ux + r.vy * C.uy && since < 0.8;
    if (!inCut) route.idx = L.f ?? L.i;
    else folded = false;
  }
  if (folded && route.idx < L.i) {
    // Waypoints folded into this leg pass as he runs by them.
    while (route.idx < L.i) {
      const p = route.pts[route.idx];
      if ((p.x - L.ax) * L.ux + (p.y - L.ay) * L.uy > along + 0.5) break;
      route.idx++;
    }
  }
  if (r.breaks && run.cut != null) {
    const K = legs[run.cut];
    const N = legs[run.cut + 1];
    if (!N || run.cut + 1 < run.k || r.vx * N.ux + r.vy * N.uy >= r.vx * K.ux + r.vy * K.uy || since > 0.8) {
      markBreak(r, K, t);
      run.cut = null;
    }
  }
  if ((L.up || (L.wall && L.wall !== "back")) && along >= L.drawn - 0.8 && (folded || L.f == null)) route.idx = route.pts.length;

  const push = Math.max(run.push, L.v);
  // Out of a stop.
  if (L.back) {
    let dx = L.bx - r.x;
    let dy = L.by - r.y;
    const d = hypot(dx, dy) || 1e-3;
    dx /= d;
    dy /= d;
    if (d < 0.4) {
      dx = L.ux;
      dy = L.uy;
    }
    const want = Math.max(1, Math.min(L.v, 0.8 + d * 1.6)) * (r.held ?? 1);
    // On his feet: he plants and steps straight off.
    shift(r, dx * want, dy * want, RUN.step * dt);
    return "run";
  }

  // Follow the line, bending back onto it.
  let dx = L.ux;
  let dy = L.uy;
  let lat = L.lat;
  let want = paceAt(run, L, run.d);
  // Easing off to let a teammate cross in front.
  if (run.ease && run.d < run.ease.to) want *= run.ease.k;
  let dec = L.dec;
  let feet = 0;
  let off = (r.x - L.ax) * -L.uy + (r.y - L.ay) * L.ux; // left of the line
  const round = run.around && L.d0 + along < run.around.end ? run.around : null;
  let side = 0;
  if (round) {
    side = across(round, L, along);
    off -= side;
  }
  if (G) off -= G.y * L.ux - G.x * L.uy;
  const inArc = C && C.hold && v > 1.6 && since < C.holdFor + 0.5;
  let arcing = false;
  const astray = !!G && G.astray > -9 && isAstray(r, G, t);
  if (inArc && !astray) {
    const sg = C.turn < 0 ? -1 : 1;
    const hx = r.vx / v;
    const hy = r.vy / v;
    const c = hx * L.ux + hy * L.uy;
    const rem = (hx * L.uy - hy * L.ux) * sg; // sine of what is left to turn
    if (rem > 0.1 || c < 0) {
      arcing = true;
      // The arc that lands on the line from here.
      const inside = off * sg;
      const need = inside > 0.05 ? (v * v * (1 - c)) / inside : 99;
      lat = clamp(need, C.lat * 0.6, C.lat * RUN.tighten);
      if (C.build) lat = clamp(need, C.lat * 0.6, Math.max(lat, a.lat * 0.9));
      else if (need > lat * 1.2 && rem > 0.25) {
        want = Math.min(want, Math.max(2.8, C.hold * 0.85, Math.sqrt((lat * Math.max(inside, 0.3)) / Math.max(0.05, 1 - c))));
        dec = Math.max(dec, a.decel * 0.6);
      }
      // Slowest halfway round, then away again.
      if (C.vEnd < 50) {
        const u = since / Math.max(0.2, C.holdFor);
        const cap = u < 0.5 ? lerp(C.vIn, C.hold, u * 2) : C.hold + (u - 0.5) * (C.kind === "square" ? 1.2 : 3);
        if (cap < want) {
          want = cap;
          dec = Math.max(dec, a.decel * 0.6);
        }
      }
      if (c < -0.5) {
        // Round the way the corner turns.
        dx = -hy * sg;
        dy = hx * sg;
      }
    }
  }
  if (!arcing) {
    const homing = (L.end && !L.wall) || L.kind === "stop";
    if (round && !(homing && left < 1.2)) {
      // Aim at the way round, a stride ahead.
      const A = RUN.around;
      const look = A.look + v * A.lookV;
      const ahead = across(round, L, Math.max(0, along) + look);
      const bend = clamp((ahead - (off + side)) / look, -A.steep, A.steep);
      dx = L.ux - L.uy * bend;
      dy = L.uy + L.ux * bend;
      const d = hypot(dx, dy);
      dx /= d;
      dy /= d;
    } else if (homing && left < 1.5 + v * 0.3 && left > 0.3) {
      // (Carrying an offset, to a spot beside his own.)
      dx = L.bx - r.x + (G ? G.x : 0);
      dy = L.by - r.y + (G ? G.y : 0);
      const d = hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
    } else {
      if (run.k === 0 && run.rel && along < 7) {
        // Out and back onto his line.
        const s = along + 1;
        const w = s < 2.8 ? s / 2.8 : Math.max(0, 1 - (s - 2.8) / 4);
        off -= run.rel.off * w * -L.uy;
      }
      const steep = G && G.wide ? GIVE.lean : 0.6;
      const bend = clamp(-off / (1.5 + v * RUN.look), -steep, steep);
      dx = L.ux - L.uy * bend;
      dy = L.uy + L.ux * bend;
      const d = hypot(dx, dy);
      dx /= d;
      dy /= d;
    }
    lat = since < 1.4 ? Math.max(L.lat, a.lat * 0.55) : a.lat * 0.6;
    if (run.jet && t < 2.5) lat = a.lat * 0.8;
    if (round || (G && G.slip)) lat = Math.max(lat, a.lat * RUN.around.lat);
  }
  if (L.pivot && since < 0.6) feet = RUN.feet;

  if (L.vEnd < 50) {
    const room = Math.max(0, left - L.lead - (L.kind === "stop" && !L.end ? 0.3 : 0));
    const vEnd = L.hold ? L.vIn : L.vEnd;
    const cap = Math.sqrt(vEnd * vEnd + 2 * L.dec * room);
    if (cap < want) {
      want = cap;
      if (v > cap + 0.3) dec = Math.min(a.decel, Math.max(dec, (v * v - vEnd * vEnd) / (2 * Math.max(0.3, room))));
      if (L.wall === "side" && !run.wall && left * Math.abs(L.uy) < 3.2) run.wall = "brake";
    }
    if (L.end && want < 1) want = 1;
  }
  // Never out of the field, whatever line he is on.
  if (v > 2) {
    const edge = run.outlet ? run.edge - 0.3 : 0.8;
    const into = r.x < CENTER_X ? -r.vx : r.vx;
    const roomX = Math.min(r.x, FIELD_WIDTH - r.x) - edge;
    if (into > 1 && roomX < (into * into) / (2 * a.decel * 0.8) && L.wall !== "side") {
      if (run.outlet) {
        want = Math.min(want, Math.max(1.5, (Math.sqrt(2 * a.decel * 0.8 * Math.max(0, roomX)) * v) / into));
        dec = a.decel;
      } else {
        dx = r.x < CENTER_X ? 0.1 : -0.1;
        dy = 1;
        lat = a.lat;
      }
    }
    const roomY = END_LINE_OPP - 1.2 - r.y;
    if (r.vy > 1 && roomY < (r.vy * r.vy) / (2 * a.decel * 0.85)) {
      want = Math.min(want, Math.max(1, (Math.sqrt(2 * a.decel * 0.85 * Math.max(0, roomY)) * v) / r.vy));
      dec = a.decel;
    }
  }
  let drive = L.drive;
  if (run.k === 0 && run.rel && run.rel.pressed && along < 3) drive = RUN.pressDrive;
  if (G && v < GIVE.feet && r.vx * dx + r.vy * dy < 0.5 * v) {
    // Knocked back or aside at a walk: he plants and drives on.
    dec = a.decel;
    lat = a.lat;
    feet = GIVE.feet;
  }
  if (G && G.jolt > 0) {
    // Knocked out of stride.
    want = Math.max(Math.min(want, 1.5), want * (1 - GIVE.slow * G.jolt));
    drive *= 1 - GIVE.soft * G.jolt;
  }
  if (astray) {
    // Mostly on along his leg, unless he is stepping round a body or near his spot.
    if (!G.slip && !(L.end && !L.wall && left < 4)) {
      const bend = clamp(-off / 4, -GIVE.lean, GIVE.lean);
      const d = hypot(1, bend);
      dx = (L.ux - L.uy * bend) / d;
      dy = (L.uy + L.ux * bend) / d;
    }
    if (gather(r, G, dx, dy, v, want, Math.max(push, want), drive, dt)) return "run";
  }
  if (r.held < 1) {
    // In a defender's hands: moveDir takes his pace down by `held`, and
    // the collision sheds the rest faster than he would brake himself.
    const cap = want * r.held * (r.fatigue ?? 1);
    const shed = Math.max(0, RUN.held.hit - a.decel) * dt;
    if (v > cap) {
      const k = Math.max(cap, v - shed) / v;
      r.vx *= k;
      r.vy *= k;
    }
    dec = a.decel;
  }
  go(r, dx, dy, want, Math.max(push, want), dt, drive, Math.min(a.decel, dec * 1.08), lat, feet);
  return "run";
}

// Yards left of his first leg that his release has him.
function relOff(run, L, along) {
  const s = along + 1;
  const w = s < 2.8 ? s / 2.8 : Math.max(0, 1 - (s - 2.8) / 4);
  return run.rel.off * w * -L.uy;
}

// Yards left of leg L that `r` is off the line he means to run.
function offLine(r, run, L, along) {
  let off = (r.x - L.ax) * -L.uy + (r.y - L.ay) * L.ux;
  if (run.around && L.d0 + along < run.around.end) off -= across(run.around, L, Math.max(0, along));
  else if (run.k === 0 && run.rel && along < 7) off -= relOff(run, L, along);
  return off;
}

// Notes how he meant to move this step, so that the next one can tell what
// another body did to him.
export function markStep(r, t, dt) {
  const run = r.route.run;
  if (!GIVE.on) return;
  const m = run.seen || (run.seen = { t: 0, dt: 0, x: 0, y: 0, vx: 0, vy: 0 });
  m.t = t;
  m.dt = dt;
  m.x = r.x;
  m.y = r.y;
  m.vx = r.vx;
  m.vy = r.vy;
}

// What moved him since the step that began at `t`: 0 nothing, 1 a swerve
// round someone, 2 a body.
function pushed(r, run, t) {
  const m = run.seen;
  if (!m || !GIVE.on || Math.abs(t - m.t) > 1e-6) return 0;
  const dvx = r.vx - m.vx;
  const dvy = r.vy - m.vy;
  if (Math.abs(dvx) + Math.abs(dvy) <= GIVE.feel && Math.abs(r.x - m.x - m.vx * m.dt) + Math.abs(r.y - m.y - m.vy * m.dt) <= GIVE.feel * m.dt) return 0;
  const S = r.solid;
  if (!S) return 2;
  if (S.touch > 0 || S.shake > 0) return 2;
  // Moved by something other than the solver.
  if (Math.abs(dvx - S.dvx) + Math.abs(dvy - S.dvy) > 0.1) return 2;
  // Coming out of a swerve he finds his own way back.
  return S.of != null ? 1 : 0;
}

// Before his step at t: takes in whatever moved him since the last one.
export function feelPush(r, t, dt) {
  const run = r.route.run;
  const G0 = run.give ? (run.give = { ...run.give }) : null;
  const how = pushed(r, run, t - dt);
  const S = r.solid;
  if (S && S.on && S.rest > 0 && S.of == null && !S.still && !S.rail && GIVE.on && GIVE.free && r.status === "route" && r.pos !== "RB" && r.pos !== "FB") {
    // Past the man he swerved round. The solver would hold him to the
    // heading he swerved from; his route brings him back itself.
    S.on = false;
    S.sx = S.sy = S.rest = 0;
  }
  if (G0 && G0.due && (t - G0.planned > GIVE.again || (!how && t - G0.hit > GIVE.replan)) && run.cut == null && r.status === "route" && !run.chase) replan(r, run, G0, t - dt);
  if (!how) {
    if (G0 && GIVE.gather && t >= r.startAt && r.status !== "settled") noteAstray(r, run, G0, t);
    return;
  }
  if (r.status === "settled") {
    // Pushed off his depth, he keeps the new one.
    if (run.sitY != null) run.sitY = Math.min(r.y, top());
    return;
  }
  if (t < r.startAt || (run.chase && t >= run.chase.until)) return;
  takePush(r, run, t, dt, how);
  if (GIVE.gather && run.give) noteAstray(r, run, run.give, t);
}

// Times his breaks again from where the push left him.
function replan(r, run, G, t0) {
  G.due = false;
  G.planned = t0;
  G.sum = 0;
  if (r.brk || (!run.ready && run.readyT < Infinity)) schedule(r, t0);
}

function takePush(r, run, t, dt, how) {
  const m = run.seen;
  const L = run.legs[run.k];
  if (!L) return;
  const dvx = r.vx - m.vx;
  const dvy = r.vy - m.vy;
  const ex = r.x - (m.x + m.vx * m.dt);
  const ey = r.y - (m.y + m.vy * m.dt);
  const along = (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
  const raw = offLine(r, run, L, along);
  const moved = ey * L.ux - ex * L.uy; // yards across this step
  let G = run.give;
  if (!G) G = run.give = { x: 0, y: 0, hit: t, own: raw - moved, jolt: 0, stuck: 0, slip: 0, slipT: -9, way: 0, due: false, planned: t - GIVE.again + 0.2, sum: 0, astray: -9, wide: false };
  else if (t - G.hit > GIVE.take) G.own = raw - moved - (G.y * L.ux - G.x * L.uy);
  G.hit = t;
  const dv = hypot(dvx, dvy);
  const side = dvy * L.ux - dvx * L.uy;
  const lost = -(dvx * L.ux + dvy * L.uy);
  G.sum += Math.max(0, lost) + Math.abs(side) * 0.5 + Math.max(0, hypot(ex, ey) - dv * dt) * 3;
  if (G.sum > GIVE.late) G.due = true;
  // He carries what the push has moved him, and a little of where it sends him.
  if (!G.slip) setGive(G, L, raw - G.own + clamp(side * GIVE.carry, -0.6, 0.6));
  if (how < 2) return;
  G.jolt = Math.max(G.jolt, clamp((dv - 0.6) / GIVE.hard, 0, 1));
  // Held back along his line.
  const now = r.vx * L.ux + r.vy * L.uy;
  if (lost > GIVE.feel && now < 3) G.stuck += dt * 1.5;
  // Stopped in the middle of a leg: round the body, on the side it turned him.
  if (G.stuck > GIVE.stuck && !G.slip && (L.l - along > GIVE.near + L.lead || boxed(r, run, L))) {
    if (!G.way || t - G.slipT > 1.5) G.way = Math.abs(side) > 0.03 ? Math.sign(side) : raw < 0 ? -1 : 1;
    G.slip = G.way;
    G.slipT = t;
    G.own = 0;
    setGive(G, L, raw + G.way * GIVE.slip);
  }
}

// Held up at the line short of a cut across it, he works upfield first.
function boxed(r, run, L) {
  if (!GIVE.gather || r.y - run.los > 1.5 || L.uy < 0.7) return false;
  const N = run.legs[run.k + 1];
  return !!N && N.uy < 0.7 && !N.back;
}

// Notes that a knock has left him going well off any way his route runs.
// A swerve under way may take him aside, though never back.
function noteAstray(r, run, G, t) {
  const L = run.legs[run.k];
  if (!L || L.back || r.held < 1) return;
  const v = speedOf(r);
  if (v < 0.3) return;
  const hx = r.vx / v;
  const hy = r.vy / v;
  const c = hx * L.ux + hy * L.uy;
  const swerving = !!r.solid && r.solid.of != null && c > 0.2;
  if (G.astray > -9) {
    if (swerving) G.astray = -9;
    return;
  }
  if (swerving || v < GIVE.thrown || c > GIVE.astray || !(G.jolt > 0)) return;
  const C = run.k > 0 ? run.legs[run.k - 1] : null;
  if (C && t - run.cutT < Math.min(C.holdFor + 1, 0.5)) {
    // Still coming round the corner.
    const sg = C.turn < 0 ? -1 : 1;
    if (hx * C.ux + hy * C.uy > 0.85 || ((C.ux * hy - C.uy * hx) * sg > 0 && (hx * L.uy - hy * L.ux) * sg > 0)) return;
  }
  G.astray = t;
  G.wide = true;
}

function isAstray(r, G, t) {
  if (t - G.astray < 1.2 && !(r.held < 1)) return true;
  G.astray = -9;
  return false;
}

// Plants and drives on along (dx, dy). False once he is square to it.
function gather(r, G, dx, dy, v, want, cruise, drive, dt) {
  const a = r.attrs;
  let f = r.vx * dx + r.vy * dy;
  let l = r.vy * dx - r.vx * dy;
  if (v < 0.3 || (v > 1.2 && f > 0.9 * v)) {
    G.astray = -9;
    return false;
  }
  const k = r.fatigue ?? 1;
  const top = want * k;
  const shed = a.lat * GIVE.shed * dt;
  const cut = Math.min(Math.abs(l), shed);
  l -= Math.sign(l) * cut;
  if (f < 0) f = Math.min(0, f + shed);
  else if (f < top) f = Math.min(top, f + Math.max(0.3, ((a.accel * Math.max(drive, 1)) / (a.speed * S0_OVER_TOP)) * (curveS0(a, cruise * k) - f)) * dt + cut * GIVE.turn);
  else f = Math.max(top, f - a.decel * dt);
  r.vx = dx * f - dy * l;
  r.vy = dy * f + dx * l;
  if (r.kin) {
    r.kin.want = top;
    r.kin.asked = true;
  }
  return true;
}

function setGive(G, L, o) {
  const most = G.wide ? GIVE.wide : GIVE.most;
  o = clamp(o, -most, most);
  G.x = -L.uy * o;
  G.y = L.ux * o;
}

// One step of the offset he carries. Null once he is back on his line.
function carryGive(r, run, L, along, v, t, dt) {
  const G = run.give;
  const since = t - G.hit;
  G.jolt = Math.max(0, G.jolt - dt / GIVE.shake);
  if (since > 0.1) G.stuck = Math.max(0, G.stuck - dt);
  let o = G.y * L.ux - G.x * L.uy;
  if (G.slip && t - G.slipT > 0.6) {
    G.slip = 0;
    o = offLine(r, run, L, along);
  }
  if (!G.slip && since < GIVE.take) {
    // His line stays out where the push has carried him.
    const raw = offLine(r, run, L, along) - G.own;
    if (Math.abs(raw) > Math.abs(o) && raw * o >= 0) o = raw;
  } else if (!G.slip && since > GIVE.take + GIVE.hold) {
    const by = Math.max(GIVE.creep, v * GIVE.back) * clamp(Math.abs(o) / 0.6, 0.4, 1) * clamp((since - GIVE.take - GIVE.hold) / 0.4, 0.2, 1) * dt;
    o = Math.abs(o) <= by ? 0 : o - Math.sign(o) * by;
  }
  setGive(G, L, o);
  if (o === 0 && !(G.astray > -9 && t - G.astray < 1.2) && ((G.jolt === 0 && G.stuck === 0 && since > GIVE.take + GIVE.hold && !G.due) || since > 1.5)) {
    run.give = null;
    return null;
  }
  return G;
}

// The way round bodies in his path: `run.around` holds bumps, each a shift
// (x, y) of his line that comes in from `a` to `b` yards along the route,
// holds to `c` and is gone by `d`. A plan is replaced whole, never edited.
function bumpAt(B, s) {
  if (s <= B.a || s >= B.d) return 0;
  if (s < B.b) return (s - B.a) / (B.b - B.a);
  if (s <= B.c) return 1;
  return (B.d - s) / (B.d - B.c);
}

// Yards left of leg L that the way round lies, `along` yards down it.
function across(round, L, along) {
  const s = L.d0 + along;
  let x = 0;
  let y = 0;
  const bs = round.bumps;
  for (let i = 0; i < bs.length; i++) {
    const w = bumpAt(bs[i], s);
    if (w) {
      x += bs[i].x * w;
      y += bs[i].y * w;
    }
  }
  let o = y * L.ux - x * L.uy;
  // Back on his line for a stop.
  if ((L.end && !L.wall) || L.kind === "stop") o *= clamp((L.l - along - 1) / RUN.around.back, 0, 1);
  return o;
}

export function aroundOf(bumps, step = null) {
  if (!bumps.length) return null;
  let end = 0;
  for (const B of bumps) end = Math.max(end, B.d);
  return { bumps, end: end + 1.5, step };
}

// New legs count their yards from `to` where the old ones had `from`. Laid
// from where he stands, they start on the line he is already on, so only
// what was still to come of the way round is kept.
function rebase(round, from, to, moved) {
  const out = [];
  for (const B of round.bumps) {
    if (B.d <= from) continue;
    const by = to - from;
    const w = moved ? bumpAt(B, from) : 0;
    if (!w) out.push({ ...B, a: B.a + by, b: B.b + by, c: B.c + by, d: B.d + by });
    else if (from < B.b) out.push({ ...B, a: to, b: B.b + by, c: B.c + by, d: B.d + by, x: B.x * (1 - w), y: B.y * (1 - w) });
  }
  return aroundOf(out);
}

// Settled, he slides across toward x and holds his depth.
export function settleSlide(r, x, dt, state = null) {
  const run = r.route.run;
  if (run.sitY == null) run.sitY = Math.min(r.y, top());
  if (state && state.solid && ORDER.on) x = slideRoom(state, r, x);
  // Worked back off the sideline, he doesn't slide out to it again.
  if (run.wall === "back") x = r.x < CENTER_X ? Math.max(x, r.settleX) : Math.min(x, r.settleX);
  const dx = x - r.x;
  shift(r, Math.sign(dx) * Math.min(2.4, Math.sqrt(6 * Math.abs(dx))), clamp((run.sitY - r.y) * 2, -1.5, 1.5), 5 * dt);
}

// Moves his velocity toward (wx, wy) by at most `lim`.
function shift(r, wx, wy, lim) {
  let ex = wx - r.vx;
  let ey = wy - r.vy;
  const e = hypot(ex, ey);
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  r.vx += ex;
  r.vy += ey;
  if (r.kin) {
    r.kin.want = hypot(wx, wy);
    r.kin.asked = true;
  }
}

// ------------------------------------------------------------ prediction

function ghostOf(r, held = 1, at = null) {
  const route = r.route;
  const g = {
    x: r.x, y: r.y, vx: r.vx, vy: r.vy, attrs: r.attrs, fatigue: r.fatigue, held, faceTarget: null,
    startAt: r.startAt,
    route: { pts: route.pts, idx: route.idx, run: { ...route.run } },
  };
  if (route.run.give) g.route.run.give = { ...route.run.give, due: false };
  // Moved in the step just run: he will carry that from the next.
  const m = route.run.seen;
  const how = m && at != null && r.status !== "settled" && m.t + m.dt >= r.startAt ? pushed(r, route.run, at) : 0;
  if (how) {
    takePush(g, g.route.run, m.t + m.dt, m.dt, how);
    if (g.route.run.give) {
      g.route.run.give.due = false;
      if (GIVE.gather) noteAstray(r, g.route.run, g.route.run.give, m.t + m.dt);
    }
  }
  return g;
}

// The legs he runs once the ball is thrown to him.
function thrownLegs(r) {
  const run = r.route.run;
  const legs = run.legs;
  if (!run.aim || run.thrown) return legs;
  const n = legs.length - 1;
  if (n < 1 || !legs[n].back || legs[n].wall) return legs;
  const L = { ...legs[n - 1] };
  const N = { ...legs[n] };
  aimBack(L, N, run.aim);
  if (run.k === n) {
    // Already out of his stop: from where he is.
    const to = { x: clampX(r.x + (run.aim.x - L.bx) * 0.8, run.edge), y: r.y + (run.aim.y - L.by) * 0.8, v: run.aim.v };
    aimBack({ bx: r.x, by: r.y, ux: L.ux, uy: L.uy }, N, to);
  }
  return legs.slice(0, n - 1).concat([L, N]);
}

const H = 1 / 60;
const HORIZON = 4;
// A rollout already run from this same state. It only saves time: every
// input the rollout reads is checked, so a copied snap predicts the same.
const cache = new WeakMap();

function rollout(state, r, heldFor, thrown) {
  const run = r.route.run;
  let pair = cache.get(run);
  if (!pair) cache.set(run, (pair = [null, null]));
  const slot = thrown && run.aim && !run.thrown ? 1 : 0;
  let c = pair[slot];
  if (c && c.t === state.t && c.x === r.x && c.y === r.y && c.legs === run.legs && c.heldFor === heldFor && c.vx === r.vx && c.vy === r.vy && c.k === run.k && c.d === run.d && c.held === (r.held ?? 1) && c.startAt === r.startAt && c.around === run.around && c.give === giveKey(run)) return c;
  const g = ghostOf(r, 1, state.t);
  if (slot) {
    g.route.run.legs = thrownLegs(r);
    g.route.run.thrown = true;
  }
  c = { t: state.t, x: r.x, y: r.y, vx: r.vx, vy: r.vy, k: run.k, d: run.d, startAt: r.startAt, around: run.around, give: giveKey(run), legs: run.legs, heldFor, held: r.held ?? 1, g, xs: [r.x], ys: [r.y], over: false, n: 0 };
  pair[slot] = c;
  return c;
}

const giveKey = (run) => (run.give ? run.give.x * 7 + run.give.y * 13 + run.give.jolt + run.give.hit + run.give.stuck * 3 + (run.give.astray > -9 ? run.give.astray : 0) : null);

function extend(c, n) {
  const g = c.g;
  while (c.n < n) {
    if (c.over) {
      brake(g, H);
    } else {
      g.held = c.n * H < c.heldFor ? c.held : 1;
      const res = stepOn(g, c.t + (c.n + 1) * H, H);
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

// Where `r` will be T seconds from now on his route. `thrown`: with the
// ball on its way to him.
export function routeAhead(state, r, T, heldFor = 0, thrown = false) {
  const c = rollout(state, r, heldFor, thrown);
  const f = clamp(T, 0, HORIZON) / H;
  const i = Math.floor(f);
  extend(c, i + 1);
  const u = f - i;
  return { x: lerp(c.xs[i], c.xs[i + 1], u), y: lerp(c.ys[i], c.ys[i + 1], u) };
}

// ------------------------------------------------------------ the throw

// The ball is in the air to `r`. True while he keeps running his route
// through a break on the way to it; false once he should go and meet it.
export function runThrough(state, r, bx, by, dt) {
  const run = r.route.run;
  const b = state.ball;
  const t = state.t;
  if (!run.chase || run.chase.t0 !== b.releaseT) run.chase = startChase(state, r, bx, by, dt);
  const ch = run.chase;
  if (t >= ch.until || r.status === "settled") return false;
  if (run.give && t - run.give.hit < 0.3 && run.give.hit > ch.from + dt + 1e-6) {
    // Knocked off the way to the ball: he goes straight for it.
    const i = Math.min(ch.path.length / 2 - 1, Math.max(0, Math.round((t - dt - ch.from) / H)));
    const u = clamp((t - dt - ch.from) / Math.max(0.2, b.releaseT + b.T - ch.from), 0, 1);
    if (hypot(ch.path[2 * i] + ch.ex * u - r.x, ch.path[2 * i + 1] + ch.ey * u - r.y) > GIVE.chase + 0.3 * hypot(ch.ex, ch.ey)) {
      ch.until = -1;
      for (const k of r.breaks) if (k.off == null && !k.made) k.off = t;
      run.cut = null;
      nextBreak(r, t);
      return false;
    }
  }
  r.vx -= ch.cx;
  r.vy -= ch.cy;
  const res = runStep(r, t, dt);
  if (res !== "run" && res !== "wait") {
    r.vx += ch.cx;
    r.vy += ch.cy;
    ch.until = -1;
    ch.done = res;
    return false;
  }
  const L = run.legs[run.k];
  r.faceTarget = L.back ? { x: state.qb.x, y: state.qb.y } : null;
  if (res === "wait") return true;
  // Work off the miss between his route and the ball.
  const remain = Math.max(dt, b.T - (t - b.releaseT));
  const n = ch.path.length / 2 - 1;
  const i = Math.min(n, Math.round((t - ch.from) / H));
  const ex = ch.ex + ch.path[2 * i] - (r.x + r.vx * dt);
  const ey = ch.ey + ch.path[2 * i + 1] - (r.y + r.vy * dt);
  const h = Math.max(remain, 0.2);
  let cx = ex / h;
  let cy = ey / h;
  const c = hypot(cx, cy);
  const most = L.back ? 3.5 : 3;
  if (c > most) {
    cx *= most / c;
    cy *= most / c;
  }
  const lim = (L.back ? 8 : 6) * dt;
  let mx = cx - ch.cx;
  let my = cy - ch.cy;
  const m = hypot(mx, my);
  if (m > lim) {
    mx *= lim / m;
    my *= lim / m;
  }
  ch.cx += mx;
  ch.cy += my;
  r.vx += ch.cx;
  r.vy += ch.cy;
  return true;
}

function startChase(state, r, bx, by, dt) {
  const run = r.route.run;
  const b = state.ball;
  const t = state.t;
  const from = t - dt;
  const arrive = b.releaseT + b.T;
  const ch = { t0: b.releaseT, from, until: -1, ex: 0, ey: 0, cx: 0, cy: 0, path: null, done: null };
  if (r.status === "settled") return ch;
  // Where the route has him when the ball arrives.
  const at = { t: from };
  const left = Math.max(0, arrive - from);
  const pred = routeAhead(at, r, left, 0, true);
  const aim = b.aim || b.target;
  const onRoute = hypot(aim.x - pred.x, aim.y - pred.y) < 1.2 && hypot(bx - pred.x, by - pred.y) < 2.5;
  if (onRoute) {
    if (run.aim && !run.thrown) {
      run.legs = thrownLegs(r);
      run.thrown = true;
      const L = run.legs[run.k];
      if (L.back && !L.wall) run.cutT = Math.max(run.cutT, t - 0.2);
      schedule(r, from);
    }
    const L = run.legs[run.k];
    let until = -1;
    for (const k of r.breaks) {
      if (k.off != null || k.t > arrive + 0.15 || k.doneT < t) continue;
      until = k.kind === "stop" ? arrive + 1 : Math.max(until, k.doneT);
    }
    if (L.back || run.wall) until = arrive + 1;
    // Going round somebody: he finishes that way before he goes to the ball.
    if (run.around) {
      const s = L.d0 + (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
      let over = s;
      for (const B of run.around.bumps) if (B.a < s + left * 6) over = Math.max(over, B.c + (B.d - B.c) * 0.5);
      if (over > s) until = Math.max(until, from + Math.min(left + 1, (over - s) / Math.max(3, speedOf(r))));
    }
    if (until > 0) {
      ch.until = until > arrive - RUN.handoff ? arrive + 1 : until;
      ch.ex = bx - pred.x;
      ch.ey = by - pred.y;
      const c = rollout(at, r, 0, false);
      const n = Math.ceil(clamp(left, 0, HORIZON) / H) + 1;
      extend(c, n);
      ch.path = [];
      for (let i = 0; i <= n; i++) ch.path.push(c.xs[i], c.ys[i]);
    }
  }
  for (const k of r.breaks) if (k.off == null && !k.made && (ch.until < 0 || k.t > arrive + 0.15)) k.off = t;
  if (ch.until < 0) run.cut = null;
  nextBreak(r, t);
  return ch;
}

// ------------------------------------------------------------ breaks

function isCovert(run, L) {
  return run.covert || L.end === "sit" || (run.dep >= 0 && L.j >= run.dep);
}

// Fills r.breaks from a dry run of the route from time t0. Breaks already
// made or given up stay.
function schedule(r, t0) {
  const run = r.route.run;
  const legs = run.legs;
  const old = r.breaks || [];
  const list = old.filter((b) => b.off != null || b.made);
  const at = [];
  let left = 0;
  legs.forEach((L, k) => {
    const was = L.b >= 0 ? old[L.b] : null;
    L.b = was && list.includes(was) ? list.indexOf(was) : -1;
    if (k < run.k || !L.kind || L.quiet || L.wall || L.b >= 0) return;
    const N = legs[k + 1];
    const hin = atan2(L.uy, L.ux);
    at[k] = {
      idx: L.i, x: L.bx, y: L.by, kind: L.kind, style: L.kind !== "stop" && L.style > 0.5 ? "round" : "sharp",
      in: hin, out: L.end ? angleDiff(0, hin + Math.PI) : atan2(N.uy, N.ux), turn: L.end ? Math.PI : L.turn,
      t: 0, brakeT: 0, doneT: 0, vIn: 0, vCut: 0,
      covert: isCovert(run, L), settled: false, off: null, made: false,
    };
    left++;
  });
  if (left) {
    const g = ghostOf(r);
    const gr = g.route.run;
    const h = 1 / 30;
    let t = t0;
    let peak = speedOf(g);
    let peakT = t;
    let k = run.k;
    let open = null; // the cut he is in
    let openK = 0;
    let cutT = 0;
    const close = (b, v, x, y) => {
      b.vIn = r3(Math.max(peak, v));
      b.vCut = r3(v);
      b.t = r3(t);
      b.brakeT = r3(peak - v > 0.4 ? clamp(peakT, t - 1.4, t) : t);
      b.doneT = r3(t + (b.kind === "stop" ? 0.5 : Math.max(0.2, t - cutT)));
      b.x = r3(x);
      b.y = r3(y);
      peak = v;
      peakT = t;
      left--;
    };
    while (t < 6.6 && left) {
      t += h;
      const res = stepOn(g, t, h);
      const over = res !== "run" && res !== "wait";
      const v = speedOf(g);
      if (v >= peak - 0.02) {
        if (v > peak) peak = v;
        peakT = t;
      }
      if (open) {
        const K = legs[openK];
        const N = legs[openK + 1];
        if (gr.k > openK + 1 || over || g.vx * N.ux + g.vy * N.uy >= g.vx * K.ux + g.vy * K.uy || t - cutT > 0.8) {
          close(open, v, g.x, g.y);
          open = null;
        }
      }
      if (gr.k !== k || over) {
        const b = at[k];
        if (b) {
          if (b.kind === "stop" || over) close(b, v, g.x, g.y);
          else {
            open = b;
            openK = k;
            cutT = t;
          }
        }
        k = gr.k;
      }
      if (over) break;
      g.x += g.vx * h;
      g.y += g.vy * h;
    }
  }
  for (let k = run.k; k < legs.length; k++) {
    const b = at[k];
    if (b && b.t > 0 && b.t <= 6) {
      legs[k].b = list.length;
      list.push(b);
    }
  }
  r.breaks = list;
  run.cut = null;
  if (!run.ready) run.readyT = readyTime(r);
  nextBreak(r, t0);
}

// When a ball may leave for him.
function readyTime(r) {
  const route = r.route;
  const run = route.run;
  const live = r.breaks.filter((b) => b.off == null);
  if (route.key === "wheel" && !run.jet) return upTime(r);
  let b = live.find((q) => Math.abs(q.turn) > 0.4) || live[0];
  // His first landmark was only a bend: he is ready as he passes it.
  if (b && b.idx > 0 && (CROSS.has(route.key) || route.vertical) && !DOUBLE.has(route.key) && route.key !== "wheel") return Infinity;
  if (route.readyAt) {
    // Thrown as he turns in.
    b = live.find((q) => q.idx < route.readyAt) || live[0];
    return b ? r3(Math.max(1.6, b.t - RUN.lead.square)) : Infinity;
  }
  if (DOUBLE.has(route.key) && live[1]) b = live[1];
  if (!b) return Infinity;
  let lead = RUN.lead[b.kind];
  if (CROSS.has(route.key)) lead = 0.15;
  else if (EARLY.has(route.key) && b.y - run.los > 8) {
    const d = hypot(b.x - run.qx, b.y - run.qy);
    const flight = 0.2 + d * 0.034;
    lead = clamp(flight * RUN.earlyK, lead, Math.max(lead, RUN.early));
  }
  return r3(b.t - lead);
}

// Whether a ball may leave for him now.
export function runReady(r) {
  const route = r.route;
  const run = route.run;
  if (!route.readyAt && (route.depth === "short" || route.check)) return true;
  return run.ready || (run.readyT === Infinity && route.idx >= (route.readyAt || 1));
}

// When a wheel has turned upfield and got downfield.
function upTime(r) {
  const run = r.route.run;
  const g = ghostOf(r);
  const gr = g.route.run;
  const h = 1 / 30;
  const deep = Math.min(run.los + RUN.wheelUp, top() - 4);
  let t = run.now;
  while (t < 6) {
    t += h;
    const res = stepOn(g, t, h);
    g.x += g.vx * h;
    g.y += g.vy * h;
    if (res !== "run" && res !== "wait") break;
    const L = gr.legs[gr.k];
    if (g.y >= deep && L.uy > 0.9 && g.vy > 0.85 * speedOf(g)) break;
  }
  return r3(t);
}

// He is at the break: its record takes the time and place it was made.
function markBreak(r, L, t) {
  const b = r.breaks[L.b];
  if (!b || b.off != null || b.made) return;
  const now = r3(t);
  const dt = now - b.t;
  b.t = now;
  b.brakeT = r3(Math.min(now, Math.max(0, b.brakeT + dt)));
  b.doneT = r3(Math.max(now, b.doneT + dt));
  b.x = r3(r.x);
  b.y = r3(r.y);
  b.made = true;
}

function nextBreak(r, t) {
  let n = null;
  for (const b of r.breaks) {
    if (b.off == null && !b.made) {
      n = b;
      break;
    }
  }
  r.brk = n;
  r.brkIn = n ? Math.max(0, n.t - t) : Infinity;
}

// Keeps r.brk, r.brkIn and the route's readiness current.
export function trackBreaks(r, t) {
  const run = r.route.run;
  run.now = t;
  if (!run.ready && t >= run.readyT) run.ready = true;
  // The pace he is running at now, for whoever reads it.
  const L = run.legs[run.k];
  if (run.grow && L && !L.back) run.cruise = paceAt(run, L, run.d);
  // Held up in a defender's hands: plan again once free.
  if (r.held < 1) run.heldUp = true;
  else if (run.heldUp) {
    run.heldUp = false;
    if (run.cut == null && r.brk) schedule(r, t);
  }
  if (r.brk && (r.brk.made || r.brk.off != null)) nextBreak(r, t);
  r.brkIn = r.brk ? Math.max(0, r.brk.t - t) : Infinity;
}

// He settled: mark the break he settled at.
export function settleBreak(r, t) {
  const run = r.route.run;
  run.ready = true;
  if (run.give) run.give = null;
  const L = run.legs[run.k];
  const K = L && L.back ? run.legs[run.k - 1] : L;
  const b = K && K.b >= 0 ? r.breaks[K.b] : null;
  if (b && b.off == null && b.kind === "stop") {
    if (!b.made) markBreak(r, K, t);
    b.settled = true;
  }
  dropBreaks(r, t);
}

// He left his route: the breaks still ahead are off.
export function dropBreaks(r, t) {
  if (!r.breaks) return;
  for (const b of r.breaks) if (b.off == null && !b.made && !b.settled) b.off = t;
  r.brk = null;
  r.brkIn = Infinity;
  if (r.route && r.route.run) r.route.run.cut = null;
}

// Where `r` will be every 0.1 s from t0 for n samples: [x, y, s, ...] with
// s the yards along his route. For planning a way round.
export function runTrack(r, t0, n, around = r.route.run.around, startAt = r.startAt) {
  const g = ghostOf(r);
  const gr = g.route.run;
  gr.around = around;
  g.startAt = startAt;
  const out = [g.x, g.y, alongOf(g)];
  const h = 1 / 30;
  let over = false;
  for (let i = 1; i <= n * 3; i++) {
    if (!over) {
      const res = stepOn(g, t0 + i * h, h);
      over = res !== "run" && res !== "wait";
    }
    if (over) brake(g, h);
    g.x += g.vx * h;
    g.y += g.vy * h;
    if (i % 3 === 0) out.push(g.x, g.y, alongOf(g));
  }
  return out;
}

// Yards along his route that `r` has come.
function alongOf(r) {
  const run = r.route.run;
  const L = run.legs[run.k];
  return L.d0 + (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
}

// Moves the spot a plain route stops at by (dx, dy), at the snap.
export function moveStop(r, dx, dy) {
  const route = r.route;
  const run = route.run;
  const L = run.legs[run.legs.length - 1];
  if (run.idle || L.end !== "stop" || L.wall || L.i !== route.pts.length - 1) return false;
  route.pts = route.pts.map((p, i) => (i === L.i ? { ...p, x: clampX(p.x + dx, run.edge), y: Math.min(top(), p.y + dy) } : p));
  run.legs = layout(r, route, run, r.x, r.y, 0);
  return true;
}

// His route with the cut at the end of leg `k` moved by (dx, dy), as
// { pts, legs }, or null when that would change what the route is. A last
// leg that runs on keeps its heading.
export function moveCut(r, k, dx, dy) {
  const route = r.route;
  const run = route.run;
  const L = run.legs[k];
  const N = run.legs[k + 1];
  if (!N || L.kind !== "square" || L.up || L.wall || N.back || ARCS.has(route.key) || CROSS.has(route.key)) return null;
  const edge = run.outlet ? run.edge : 1.5;
  const last = route.pts.length - 1;
  const carry = N.i === last && !!N.wall && !route.pts[last].stop;
  const from = L.f ?? L.i;
  const to = carry ? last : L.j;
  const pts = route.pts.map((p, i) => (i >= from && i <= to ? { ...p, x: clampX(p.x + dx, edge), y: Math.min(top(), p.y + dy) } : p));
  const legs = layout(r, { ...route, pts }, run, r.x, r.y, 0);
  if (legs.length !== run.legs.length || legs[k].kind !== "square" || legs[k].i !== L.i || Math.abs(legs[k].turn - L.turn) > 0.45) return null;
  return { pts, legs };
}

// Gives `r` a way round and times his breaks again.
export function takeAround(r, around, startAt) {
  const run = r.route.run;
  run.around = around;
  r.startAt = r3(startAt);
  r.breaks = [];
  for (const L of run.legs) L.b = -1;
  schedule(r, 0);
}

// ------------------------------------------------------------ spacing

// Which of two teammates gives way: the higher number.
function yields(r) {
  const k = r.route.key;
  if (r.jetSnap) return -1;
  if (k === "checkdown") return 6;
  if (ARCS.has(k)) return 5;
  if (k === "meshLow") return 4;
  if (CROSS.has(k) || k === "slant") return 3;
  if (r.route.vertical) return 0;
  return r.route.depth === "deep" ? 1 : 2;
}

function closest(A, B, from) {
  let m = 99;
  let at = 0;
  const n = Math.min(A.length, B.length);
  for (let i = from * 2; i < n; i += 2) {
    const dx = A[i] - B[i];
    const dy = A[i + 1] - B[i + 1];
    const d = dx * dx + dy * dy;
    if (d < m) {
      m = d;
      at = i;
    }
  }
  return { d: Math.sqrt(m), i: at };
}

// Teammates whose routes would cross at the same moment make room for each
// other before the snap: one goes over or under, or lets the other clear.
// A man whose route begins later stands where it begins, with `run.pre`
// { t, xs, ys }: the way he comes until t, a sample every tick.
export function spaceRoutes(state) {
  if (state.solid && ORDER.on && !(state.drop && (state.drop.rpo || state.drop.option || state.drop.run || state.drop.shovel))) return orderRoutes(state, KIT);
  const rs = state.receivers.filter((r) => r.route && r.route.run);
  if (rs.length < 2) return;
  // Only men whose paths come near each other's need a dry run.
  const boxes = rs.map(reachOf);
  const near = rs.map(() => false);
  for (let i = 0; i < rs.length; i++) {
    for (let j = i + 1; j < rs.length; j++) {
      const A = boxes[i];
      const B = boxes[j];
      if (A[0] < B[1] && B[0] < A[1] && A[2] < B[3] && B[2] < A[3]) near[i] = near[j] = true;
    }
  }
  if (!near.includes(true)) return;
  const tr = rs.map((r, i) => (near[i] ? dryRun(r) : []));
  for (let round = 0; round < 2; round++) {
    let any = false;
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const from = hypot(rs[i].x - rs[j].x, rs[i].y - rs[j].y) < 1.6 ? 10 : 5;
        const c = closest(tr[i], tr[j], from);
        if (c.d >= RUN.space) continue;
        any = true;
        const yi = yields(rs[i]);
        const yj = yields(rs[j]);
        let m = yi > yj ? i : j;
        if (yi === yj) m = rs[i].y < rs[j].y ? i : j;
        const o = m === i ? j : i;
        const t = (c.i / 2 + 1) * 0.1;
        if (!giveWay(rs[m], tr, m, o, t, c.i, from) && !rs[o].jetSnap) giveWay(rs[o], tr, o, m, t, c.i, from);
      }
    }
    if (!any) break;
  }
}

// The ground his legs cover in the first 40 yards: [x0, x1, y0, y1].
function reachOf(r) {
  const box = [r.x, r.x, r.y, r.y];
  let left = 40;
  for (const L of r.route.run.legs) {
    const l = Math.min(left, L.l);
    const x = L.ax + L.ux * l;
    const y = L.ay + L.uy * l;
    box[0] = Math.min(box[0], x);
    box[1] = Math.max(box[1], x);
    box[2] = Math.min(box[2], y);
    box[3] = Math.max(box[3], y);
    left -= l;
    if (left <= 0) break;
  }
  return [box[0] - 2.5, box[1] + 2.5, box[2] - 2.5, box[3] + 2.5];
}

function dryRun(r) {
  const g = ghostOf(r);
  const out = [];
  const h = 1 / 20;
  let over = false;
  const pre = r.route.run.pre;
  const n0 = pre ? Math.round(pre.t / h) : 0;
  for (let n = 2; n <= n0; n += 2) {
    const i = Math.min(pre.xs.length - 1, Math.round((n * h) / H));
    out.push(pre.xs[i], pre.ys[i]);
  }
  for (let n = n0 + 1; n <= 90; n++) {
    if (!over) {
      const res = stepOn(g, n * h, h);
      over = res !== "run" && res !== "wait";
    }
    if (over) brake(g, h);
    g.x += g.vx * h;
    g.y += g.vy * h;
    if (n % 2 === 0) out.push(g.x, g.y);
  }
  return out;
}

function giveWay(r, tr, m, o, t, i, from) {
  const route = r.route;
  const run = route.run;
  const pts0 = route.pts;
  const start0 = r.startAt;
  const legs0 = run.legs;
  const idle0 = run.idle;
  const aim0 = run.aim;
  const A = tr[m];
  const B = tr[o];
  const q = Math.max(2, i);
  // Across his own path, away from the other man.
  let hx = A[q] - A[q - 2];
  let hy = A[q + 1] - A[q - 1];
  const hl = hypot(hx, hy);
  if (hl < 0.05) {
    hx = 0;
    hy = 1;
  } else {
    hx /= hl;
    hy /= hl;
  }
  const nx = -hy;
  const ny = hx;
  const away = (A[i] - B[i]) * nx + (A[i + 1] - B[i + 1]) * ny >= 0 ? 1 : -1;
  const key = route.key;
  const tries = [];
  const early = t < 1.8;
  if (early && !run.pre) tries.push({ wait: 0.2 }, { wait: 0.35 }, { wait: 0.5 });
  const s = key === "meshLow" ? (ny < 0 ? 1 : -1) : key === "meshHigh" ? (ny > 0 ? 1 : -1) : away;
  for (const d of route.vertical ? [1.2, 2.2] : [1, 1.8]) {
    tries.push({ sh: s * d });
    if (key !== "meshLow" && key !== "meshHigh") tries.push({ sh: -s * d });
  }
  if (!early && !run.pre) tries.push({ wait: 0.25 });
  const score = (T) => {
    let w = 99;
    for (let k = 0; k < tr.length; k++) if (k !== m) w = Math.min(w, closest(T, tr[k], from).d);
    return w;
  };
  const apply = (c) => {
    r.startAt = c.wait ? r3(start0 + c.wait) : start0;
    run.idle = idle0;
    run.aim = aim0;
    if (c.sh) {
      const dx = nx * c.sh;
      const dy = ny * c.sh;
      const edge = run.outlet ? run.edge : 1.5;
      const mv = (p, w) => ({ ...p, x: clampX(p.x + dx * w, edge), y: clamp(p.y + dy * w, Math.min(p.y, run.los + 0.5), top()) });
      route.pts = pts0.map((p) => mv(p, 1));
      if (idle0) {
        run.idle = mv(idle0, 1);
        run.aim = mv(aim0, 1);
      }
      run.legs = layout(r, route, run, r.x, r.y, 0);
    } else {
      route.pts = pts0;
      run.legs = legs0;
    }
  };
  let best = null;
  let bestD = score(A);
  let bestT = A;
  for (const c of tries) {
    apply(c);
    const T = dryRun(r);
    const d = score(T);
    if (d > bestD + 0.1) {
      best = c;
      bestD = d;
      bestT = T;
    }
    if (d >= RUN.space + 0.2) break;
  }
  apply(best || {});
  if (!best) return false;
  tr[m] = bestT;
  r.breaks = [];
  for (const L of run.legs) L.b = -1;
  schedule(r, run.pre ? run.pre.t : 0);
  return bestD >= RUN.space * 0.8;
}

// What route-order.js plans with.
const KIT = {
  rank: yields,
  top,
  // A track every 0.1 s for n samples from t0: { at: [x, y, s, ...], end }
  // with `end` the sample he stopped at, or -1.
  track(r, t0, n) {
    const run = r.route.run;
    const g = ghostOf(r);
    const at = [g.x, g.y, alongOf(g)];
    const h = 1 / 20;
    const pre = run.pre;
    const n0 = pre && t0 === 0 ? Math.round(pre.t / h) : 0;
    if (n0) {
      at[0] = pre.xs[0];
      at[1] = pre.ys[0];
      at[2] = -1;
      for (let k = 2; k <= n0; k += 2) {
        const i = Math.min(pre.xs.length - 1, Math.round((k * h) / H));
        at.push(pre.xs[i], pre.ys[i], -1);
      }
    }
    let end = -1;
    for (let k = n0 + 1; at.length < (n + 1) * 3; k++) {
      if (end < 0) {
        const res = stepOn(g, t0 + k * h, h);
        if (res !== "run" && res !== "wait") end = Math.ceil(k / 2);
      }
      if (end >= 0) brake(g, h);
      g.x += g.vx * h;
      g.y += g.vy * h;
      if (k % 2 === 0) at.push(g.x, g.y, alongOf(g));
    }
    return { at, end };
  },
  // Everything a plan may change, to put back.
  keep(r) {
    const run = r.route.run;
    return { pts: r.route.pts, legs: run.legs, idle: run.idle, aim: run.aim, around: run.around, rel: run.rel, ease: run.ease || null, startAt: r.startAt };
  },
  put(r, K) {
    const run = r.route.run;
    r.route.pts = K.pts;
    run.legs = K.legs;
    run.idle = K.idle;
    run.aim = K.aim;
    run.around = K.around;
    run.rel = K.rel;
    run.ease = K.ease;
    r.startAt = K.startAt;
  },
  // Moves waypoints i0..i1 by (dx, dy), the ones before i0 by `lead` of it.
  bend(r, i0, i1, dx, dy, lead = 0) {
    const route = r.route;
    const run = route.run;
    const edge = run.outlet ? run.edge : 1.5;
    const last = route.pts.length - 1;
    const mv = (p, w) => ({ ...p, x: clampX(p.x + dx * w, Math.min(edge, p.x, FIELD_WIDTH - p.x)), y: clamp(p.y + dy * w, Math.min(p.y, run.los + 0.8), Math.max(p.y, top())) });
    route.pts = route.pts.map((p, i) => (i < i0 ? (lead ? mv(p, (lead * (i + 1)) / (i0 + 1)) : p) : i <= i1 ? mv(p, 1) : p));
    if (run.idle && i1 >= last) {
      run.idle = mv(run.idle, 1);
      run.aim = mv(run.aim, 1);
    }
    run.legs = layout(r, route, run, r.x, r.y, 0);
  },
  around(r, B) {
    const run = r.route.run;
    const was = run.around;
    run.around = aroundOf(was ? [...was.bumps, B] : [B], was ? was.step : null);
  },
  done(r, t0) {
    const run = r.route.run;
    r.startAt = r3(r.startAt);
    if (t0 === 0 || run.pre) {
      r.breaks = [];
      for (const L of run.legs) L.b = -1;
    }
    schedule(r, run.pre ? run.pre.t : t0);
  },
};

// ------------------------------------------------------------ after the catch

// Receivers with nobody to block after the catch: one running deep carries
// on a while, then everyone eases off inside the field.
export function afterCatch(state, c, dt) {
  const since = state.t - state.yacStart;
  // (On the step of the catch they have run their routes already.)
  if (since <= 0) return;
  for (const r of state.receivers) {
    const run = r.route && r.route.run;
    if (!run || r === c || r.screenBlock || r.status === "blocking" || run.escortT === state.t) continue;
    const v = speedOf(r);
    if (v < 0.05) continue;
    const L = run.legs[run.k];
    if (!run.left && !run.eased && r.status === "route" && L && !L.back && v > 3 && since < RUN.runOn && (r.vy > v * 0.5 || run.wall === "brake")) {
      if (runStep(r, state.t, dt) === "run") continue;
    }
    run.eased = true;
    const room = Math.min(wallSide(r.x, r.vx / v, 1), wallEnd(r.y, r.vy / v));
    const need = (v * v) / (2 * Math.max(0.5, room)) / r.attrs.decel;
    brake(r, dt, clamp(need, RUN.ease, 1));
  }
}
