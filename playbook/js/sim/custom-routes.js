// Custom waypoint route runner & geometric route trait classifier.
// Bridges arbitrary user-drawn polylines into qb/js/sim/coverage.js so NFL
// man, zone, match, and quarters defenders react intelligently without
// hardcoding named routes. Uses qb/js/sim/math.js for determinism.
import { FIELD_WIDTH, END_LINE_OPP } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot } from "../../../qb/js/sim/math.js";
import { steer, brake } from "../../../qb/js/sim/players.js";

// Quick-stamp route templates relative to player alignment (dx, dy in yards;
// `side` is +1 if aligned right of ball, -1 if left of ball).
export const ROUTE_STAMPS = {
  slant: {
    label: "Slant",
    build: (ax, side) => [
      { dx: ax, dy: 4.5, pace: 1.0, action: "cut" },
      { dx: ax - side * 9.5, dy: 10.0, pace: 1.0, action: "run" },
    ],
  },
  hitch: {
    label: "Hitch",
    build: (ax) => [{ dx: ax, dy: 6.0, pace: 1.0, action: "sit" }],
  },
  out: {
    label: "Out",
    build: (ax, side) => [
      { dx: ax, dy: 9.0, pace: 1.0, action: "cut" },
      { dx: ax + side * 6.5, dy: 9.5, pace: 1.0, action: "run" },
    ],
  },
  curl: {
    label: "Curl",
    build: (ax, side) => [
      { dx: ax, dy: 12.0, pace: 1.0, action: "cut" },
      { dx: ax - side * 1.2, dy: 10.5, pace: 0.9, action: "sit" },
    ],
  },
  dig: {
    label: "Dig",
    build: (ax, side) => [
      { dx: ax, dy: 13.0, pace: 1.0, action: "cut" },
      { dx: ax - side * 11.5, dy: 13.5, pace: 1.0, action: "run" },
    ],
  },
  post: {
    label: "Post",
    build: (ax, side) => [
      { dx: ax, dy: 12.0, pace: 1.0, action: "cut" },
      { dx: ax - side * 8.5, dy: 25.0, pace: 1.0, action: "run" },
    ],
  },
  corner: {
    label: "Corner",
    build: (ax, side) => [
      { dx: ax, dy: 11.0, pace: 1.0, action: "cut" },
      { dx: ax + side * 8.5, dy: 22.0, pace: 1.0, action: "run" },
    ],
  },
  go: {
    label: "Go / Fade",
    build: (ax) => [
      { dx: ax, dy: 12.0, pace: 1.0, action: "run" },
      { dx: ax, dy: 26.0, pace: 1.0, action: "run" },
    ],
  },
  shallow: {
    label: "Drag",
    build: (ax, side) => [
      { dx: ax - side * 1.5, dy: 4.0, pace: 1.0, action: "cut" },
      { dx: ax - side * 16.0, dy: 5.5, pace: 1.0, action: "run" },
    ],
  },
  flat: {
    label: "Flat",
    build: (ax, side) => [
      { dx: ax + side * 5.0, dy: 1.5, pace: 0.95, action: "run" },
      { dx: ax + side * 9.0, dy: 3.5, pace: 0.95, action: "run" },
    ],
  },
  wheel: {
    label: "Wheel",
    build: (ax, side) => [
      { dx: ax + side * 7.0, dy: 1.0, pace: 0.95, action: "cut" },
      { dx: ax + side * 9.5, dy: 9.0, pace: 1.0, action: "run" },
      { dx: ax + side * 10.0, dy: 22.0, pace: 1.0, action: "run" },
    ],
  },
  deepCross: {
    label: "Deep Cross",
    build: (ax, side) => [
      { dx: ax - side * 1.5, dy: 10.0, pace: 1.0, action: "cut" },
      { dx: ax - side * 16.0, dy: 17.5, pace: 1.0, action: "run" },
    ],
  },
};

// Classify an arbitrary user-drawn polyline into the closest NFL route trait
// key recognized by qb/js/sim/coverage.js (JUMPS, IN_BREAKERS, DEEP_ROUTES,
// SHALLOW_OUTLET, deepCross) so defenders jump deep crossers, pass off drags,
// cap verticals, and sit on hitches naturally.
export function classifyCustomRoute(alignDx, pts, releaseDelay = 0) {
  if (!pts || !pts.length) {
    return { routeKey: "checkdown", depthClass: "short", isDeep: false, isInBreaker: false, isDeepCross: false, isShallowOutlet: true, maxDepth: 0 };
  }
  const side = alignDx >= 0 ? 1 : -1;
  const maxDepth = Math.max(...pts.map((p) => p.dy));
  const last = pts[pts.length - 1];
  const prev = pts.length >= 2 ? pts[pts.length - 2] : { dx: alignDx, dy: 0 };
  const netIn = (alignDx - last.dx) * side; // positive = moved inside toward ball/across field
  const finalIn = (prev.dx - last.dx) * side;
  const finalUp = last.dy - prev.dy;
  const crossesCenter = (alignDx < -1 && last.dx > 2) || (alignDx > 1 && last.dx < -2);
  const endsWithSit = last.action === "sit";
  const hasOutThenUp = pts.length >= 2 && (pts[0].dx - alignDx) * side > 3.5 && finalUp > 7;

  let routeKey = "go";
  if (maxDepth <= 1.2) {
    routeKey = "screen";
  } else if (hasOutThenUp && maxDepth >= 14) {
    routeKey = "wheel";
  } else if (maxDepth <= 5.5 && !crossesCenter && netIn < 4) {
    routeKey = releaseDelay > 0.35 ? "checkdown" : "flat";
  } else if (maxDepth <= 7.5 && crossesCenter) {
    routeKey = "shallow";
  } else if (maxDepth <= 8.5 && endsWithSit && Math.abs(finalIn) < 3) {
    routeKey = "hitch";
  } else if (maxDepth <= 12.0 && netIn > 4.0 && !endsWithSit) {
    routeKey = maxDepth >= 9.5 ? "dig" : "slant";
  } else if (maxDepth >= 13.0 && crossesCenter && netIn > 10.0) {
    routeKey = "deepCross";
  } else if (maxDepth >= 11.0 && maxDepth <= 16.5 && finalIn > 4.5 && Math.abs(finalUp) < 4.5) {
    routeKey = "dig";
  } else if (maxDepth >= 17.0 && finalIn > 3.5) {
    routeKey = "post";
  } else if (maxDepth >= 16.0 && finalIn < -3.5) {
    routeKey = "corner";
  } else if (maxDepth >= 8.0 && maxDepth <= 14.5 && endsWithSit) {
    routeKey = "curl";
  } else if (maxDepth >= 7.0 && finalIn < -3.5) {
    routeKey = "out";
  } else if (maxDepth >= 16.0) {
    routeKey = Math.abs(alignDx) < 9 ? "seam" : "go";
  } else {
    routeKey = endsWithSit ? "stick" : "out";
  }

  return {
    routeKey,
    depthClass: maxDepth >= 16 ? "deep" : maxDepth >= 9 ? "intermediate" : "short",
    isDeep: maxDepth >= 16,
    isInBreaker: finalIn > 3.0 || crossesCenter,
    isDeepCross: routeKey === "deepCross",
    isShallowOutlet: maxDepth <= 5.5 && !crossesCenter,
    maxDepth,
  };
}

// Convert LOS-relative PlaySpec waypoints into field coordinates for a live snap.
export function compileCustomRoute(player, routeSpec, ballX, los) {
  const rawPts = routeSpec && Array.isArray(routeSpec.pts) ? routeSpec.pts : [];
  const releaseDelay = Math.max(0, Number(routeSpec?.releaseDelay) || 0);
  const startDx = player.x - ballX;
  const traits = classifyCustomRoute(startDx, rawPts, releaseDelay);

  const pts = rawPts.map((pt, i) => {
    const isLast = i === rawPts.length - 1;
    const action = pt.action || "run";
    const x = clamp(ballX + pt.dx, 1.4, FIELD_WIDTH - 1.4);
    const y = clamp(los + pt.dy, 1, END_LINE_OPP - 1.2);
    // A route that ends heading back toward the passer (a curl, a comeback)
    // settles at its last point.
    const fromY = i > 0 ? clamp(los + rawPts[i - 1].dy, 1, END_LINE_OPP - 1.2) : player.y;
    const comesBack = isLast && y < fromY;
    return {
      x,
      y,
      pace: clamp(Number(pt.pace) || 1.0, 0.55, 1.0),
      action,
      stop: action === "sit" || comesBack,
      settleVsZone: action === "sit",
      stemFake: action === "stemFake",
      cut: action === "cut",
      window: isLast || action === "cut" || action === "sit",
    };
  });

  if (!pts.length) {
    pts.push({
      x: clamp(player.x, 1.4, FIELD_WIDTH - 1.4),
      y: clamp(los + 4, 1, END_LINE_OPP - 1.2),
      pace: 0.9,
      action: "sit",
      stop: true,
      settleVsZone: true,
      stemFake: false,
      cut: false,
      window: true,
    });
  }

  return {
    key: traits.routeKey,
    name: traits.routeKey,
    traits,
    pts,
    idx: 0,
    block: false,
    check: releaseDelay > 0.35,
    delay: releaseDelay,
    stemFakeTimer: 0,
    stemFakeDone: new Set(),
    sitSpot: null,
    finished: false,
  };
}

// Find a soft pocket near a "sit / settle" waypoint away from nearby zone defenders.
function settlePoint(state, wp, rec) {
  let sx = wp.x;
  let sy = wp.y;
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    if (d.ai?.assign?.t !== "zone") continue;
    const dist = hypot(d.x - sx, d.y - sy);
    if (dist > 0.1 && dist < 4.5) {
      const push = (4.5 - dist) * 0.28;
      sx += ((sx - d.x) / dist) * push;
      sy += ((sy - d.y) / dist) * push * 0.45;
    }
  }
  return {
    x: clamp(sx, 2.0, FIELD_WIDTH - 2.0),
    // (A spot drawn nearer than that, or behind the line, is kept.)
    y: clamp(sy, Math.min(wp.y, state.los + 1.0), END_LINE_OPP - 1.5),
  };
}

// Advance one receiver along their custom waypoint route for dt seconds.
export function stepCustomRoute(state, r, dt) {
  const rt = r.route;
  if (!rt || rt.block) return;

  // Chip / delayed release: hold near LOS (chipped edge / fake block) before releasing.
  if (rt.delay > 0 && state.t < rt.delay) {
    r.status = "blocking";
    r.faceTarget = { x: r.x, y: state.los + 2 };
    steer(r, r.home.x, Math.min(state.los - 0.1, r.home.y + 0.5), dt, { speedFrac: 0.45, arrive: true });
    return;
  }

  if (r.status === "blocking") r.status = "route";
  if (r.status === "settled") {
    r.faceTarget = { x: state.qb.x, y: state.qb.y };
    brake(r, dt);
    return;
  }

  const wp = rt.pts[Math.min(rt.idx, rt.pts.length - 1)];
  const isLast = rt.idx >= rt.pts.length - 1;
  let tx = wp.x;
  let ty = wp.y;

  // Stem fake: brief lateral head-nod jab just before reaching a stemFake vertex.
  if (wp.stemFake && !rt.stemFakeDone.has(rt.idx)) {
    const dToWp = hypot(wp.x - r.x, wp.y - r.y);
    if (dToWp < 2.2) {
      rt.stemFakeTimer += dt;
      const side = r.x < state.ballX ? -1 : 1;
      tx = clamp(wp.x + side * 1.15, 1.5, FIELD_WIDTH - 1.5);
      ty = wp.y - 0.25;
      if (rt.stemFakeTimer >= 0.22) {
        rt.stemFakeDone.add(rt.idx);
        rt.stemFakeTimer = 0;
      }
    }
  }

  if (wp.settleVsZone && isLast) {
    if (!rt.sitSpot) rt.sitSpot = settlePoint(state, wp, r);
    tx = rt.sitSpot.x;
    ty = rt.sitSpot.y;
  }

  const dist = hypot(tx - r.x, ty - r.y);
  const arriveRadius = wp.cut ? 0.65 : wp.stop ? 0.55 : 0.85;
  r.faceTarget = null;
  steer(r, tx, ty, dt, { speedFrac: wp.pace || 1.0, arrive: wp.stop && isLast });

  if (dist < arriveRadius) {
    if (!isLast) {
      rt.idx += 1;
    } else if (wp.stop) {
      r.status = "settled";
      rt.finished = true;
    } else {
      // Continue along the final segment heading smoothly toward open grass / end line.
      rt.finished = true;
      const prev = rt.pts.length >= 2 ? rt.pts[rt.pts.length - 2] : r.home;
      const vx = wp.x - prev.x;
      const vy = wp.y - prev.y;
      const L = hypot(vx, vy) || 1;
      const extX = clamp(r.x + (vx / L) * 8, 1.5, FIELD_WIDTH - 1.5);
      const extY = clamp(r.y + (vy / L) * 8, state.los + 1, END_LINE_OPP - 1.2);
      steer(r, extX, extY, dt, { speedFrac: wp.pace || 1.0, arrive: false });
    }
  }
}

// Predict where a custom route receiver will be `T` seconds from now (used by
// passer AI to lead throws accurately around sharp breaks and sit-down spots).
export function predictCustomRoute(r, T, state) {
  const rt = r.route;
  if (!rt || rt.block || r.status === "settled") return { x: r.x, y: r.y };
  let x = r.x;
  let y = r.y;
  let rem = Math.max(0, T);
  if (rt.delay > 0 && state && state.t < rt.delay) {
    rem = Math.max(0, rem - (rt.delay - state.t));
  }
  const speed = r.attrs.speed * 0.92;
  let idx = rt.idx;
  while (rem > 1e-4 && idx < rt.pts.length) {
    const wp = rt.pts[idx];
    const tx = wp.settleVsZone && idx === rt.pts.length - 1 && rt.sitSpot ? rt.sitSpot.x : wp.x;
    const ty = wp.settleVsZone && idx === rt.pts.length - 1 && rt.sitSpot ? rt.sitSpot.y : wp.y;
    const d = hypot(tx - x, ty - y);
    const v = speed * (wp.pace || 1.0);
    const stepD = v * rem;
    if (d <= stepD) {
      x = tx;
      y = ty;
      rem -= d / Math.max(0.1, v);
      if (idx === rt.pts.length - 1) {
        if (wp.stop) return { x, y };
        const prev = rt.pts.length >= 2 ? rt.pts[rt.pts.length - 2] : r.home;
        const ux = (wp.x - prev.x) / (hypot(wp.x - prev.x, wp.y - prev.y) || 1);
        const uy = (wp.y - prev.y) / (hypot(wp.x - prev.x, wp.y - prev.y) || 1);
        return {
          x: clamp(x + ux * v * rem, 1.4, FIELD_WIDTH - 1.4),
          y: clamp(y + uy * v * rem, 1, END_LINE_OPP - 1.2),
        };
      }
      idx += 1;
    } else {
      return {
        x: clamp(x + ((tx - x) / d) * stepD, 1.4, FIELD_WIDTH - 1.4),
        y: clamp(y + ((ty - y) / d) * stepD, 1, END_LINE_OPP - 1.2),
      };
    }
  }
  return { x, y };
}
