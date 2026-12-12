import { FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, NUMBERS_LEFT, NUMBERS_RIGHT, CENTER_X } from "./field.js";
import { clamp } from "./geom.js";

// Route waypoints are written from the receiver's point of view:
//   o: lateral offset from his alignment, positive = toward his own sideline
//   d: depth relative to the line of scrimmage (not his alignment)
//   x: a field landmark instead of o (numbers, hash, oppHash, oppNumbers, middle, sideline)
//   stop: settle there facing the QB (hitch, curl, sit)
//   settleVsZone: sit down in the window if the coverage is zone, keep running vs man
//   window: with settleVsZone, against zone he works to the open side of the hook defender sitting on it
// readyAt: a short route with a real break is thrown from that point on (the
// index of the point he is running to), not from the snap
// A route keeps running in its last direction unless it stops.
export const ROUTES = {
  go: { name: "Go", pts: [{ o: 0.8, d: 6 }, { o: 1.2, d: 70 }], depth: "deep" },
  fade: { name: "Fade", pts: [{ o: 1.8, d: 5 }, { x: "fadeLane", d: 70 }], depth: "deep" },
  seam: { name: "Seam", pts: [{ o: -0.3, d: 7 }, { o: -0.6, d: 70 }], depth: "deep" },
  bendSeam: { name: "Seam", pts: [{ o: -0.3, d: 9 }, { x: "middleish", d: 30 }, { x: "middleish", d: 70 }], depth: "deep" },
  slant: { name: "Slant", pts: [{ o: 0.3, d: 1.8 }, { o: -4.5, d: 5.5 }, { o: -14, d: 11 }], depth: "short", quick: true },
  quickOut: { name: "Quick out", pts: [{ o: 0, d: 5 }, { o: 3, d: 4.6 }, { o: 12, d: 4.4 }], depth: "short", quick: true },
  out: { name: "Out", pts: [{ o: -0.6, d: 10 }, { o: 2.5, d: 9.6 }, { o: 14, d: 9.4 }], depth: "mid" },
  sail: { name: "Sail", pts: [{ o: -0.6, d: 11 }, { o: 3.5, d: 14 }, { x: "sideline", d: 17 }], depth: "mid" },
  hitch: { name: "Hitch", pts: [{ o: 0, d: 6 }, { o: -0.5, d: 5, stop: true }], depth: "short", quick: true },
  curl: { name: "Curl", pts: [{ o: 0, d: 12 }, { o: -1.6, d: 10.5, stop: true }], depth: "mid" },
  comeback: { name: "Comeback", pts: [{ o: -0.3, d: 15 }, { o: 3.2, d: 12.5, stop: true }], depth: "mid" },
  dig: { name: "Dig", pts: [{ o: 0, d: 12 }, { o: -2.5, d: 12.4 }, { o: -30, d: 13 }], depth: "mid", settleVsZone: true },
  daggerDig: { name: "Dig", pts: [{ o: 0, d: 16 }, { o: -2.5, d: 16.4 }, { o: -30, d: 17 }], depth: "mid" },
  shallow: { name: "Shallow", pts: [{ o: -1.5, d: 2.5 }, { x: "oppHash", d: 5, settleVsZone: true }, { x: "oppNumbers", d: 5.5 }], depth: "short", pace: 0.85 },
  meshHigh: { name: "Mesh", pts: [{ o: -1.5, d: 3.5 }, { x: "middle", d: 6.5, settleVsZone: true }, { x: "oppNumbers", d: 6.5 }], depth: "short", pace: 0.85 },
  meshLow: { name: "Mesh", pts: [{ o: -1.5, d: 3 }, { x: "middle", d: 5.5, settleVsZone: true }, { x: "oppNumbers", d: 5.5 }], depth: "short", pace: 0.85 },
  post: { name: "Post", pts: [{ o: 0, d: 12 }, { o: -1, d: 13.5 }, { o: -9, d: 22 }, { o: -16, d: 45 }], depth: "deep" },
  corner: { name: "Corner", pts: [{ o: -0.5, d: 11 }, { o: 0.5, d: 12.5 }, { o: 9, d: 21 }, { x: "sideline", d: 27 }], depth: "deep" },
  flat: { name: "Flat", pts: [{ o: 1.5, d: 0.8 }, { o: 6, d: 2.2 }, { o: 16, d: 3 }], depth: "short", quick: true },
  arrow: { name: "Arrow", pts: [{ o: 2.5, d: 2 }, { o: 7, d: 4.5 }, { o: 16, d: 6 }], depth: "short", quick: true },
  stick: { name: "Stick", pts: [{ o: 0, d: 6 }, { o: -0.4, d: 5.6, stop: true }], depth: "short", quick: true, vsMan: "stickOut" },
  stickOut: { name: "Stick (out)", pts: [{ o: 0, d: 6 }, { o: 3, d: 5.6 }, { o: 12, d: 5.4 }], depth: "short" },
  snag: { name: "Snag", pts: [{ o: -1, d: 5 }, { o: -2.2, d: 6, stop: true }], depth: "short" },
  wheel: { name: "Wheel", pts: [{ o: 4, d: 0.5 }, { o: 8, d: 3 }, { o: 9, d: 10 }, { o: 9.5, d: 60 }], depth: "deep" },
  swing: { name: "Swing", pts: [{ o: 2.5, d: -1.6 }, { o: 7, d: -0.8 }, { o: 13, d: 1 }], depth: "short", quick: true },
  // He leaks out through the line, inside the edge rush, and keeps drifting
  // across the middle so he catches it on the move.
  checkdown: { name: "Checkdown", delay: 0.9, pts: [{ o: -0.5, d: 0.5 }, { o: -1.5, d: 4 }, { o: -6, d: 5 }], depth: "short", check: true, pace: 0.6 },
  // Shovel: across the formation just behind the line, under the mesh, and up past the ball.
  shovel: { name: "Shovel", delay: 0.1, pts: [{ o: -3, d: -0.5 }, { o: -6, d: 0.3 }, { o: -9, d: 2.5 }, { o: -11, d: 6 }], depth: "short", quick: true },
  // Angle: out, up the stem, and back inside under the linebacker. Against
  // zone he sits in the window he breaks into; against man he keeps going away.
  // It's thrown as he turns in, not on his way out.
  angle: { name: "Angle", delay: 0.2, pts: [{ o: 3, d: 1.5 }, { o: 1, d: 4.5 }, { o: -3, d: 5.5, settleVsZone: true, window: true }, { o: -10, d: 6 }], depth: "short", readyAt: 2 },
  deepCross: { name: "Deep cross", pts: [{ o: -1.5, d: 7 }, { x: "oppHash", d: 16 }, { x: "oppNumbers", d: 19 }, { x: "oppSideline", d: 21 }], depth: "mid" },
  basic: { name: "Basic", pts: [{ o: -0.5, d: 11 }, { o: -3, d: 12.5 }, { o: -30, d: 13.5 }], depth: "mid", settleVsZone: true },
  outUp: { name: "Out & up", pts: [{ o: 0, d: 5 }, { o: 2.2, d: 4.7 }, { o: 2.6, d: 7 }, { o: 2.8, d: 70 }], depth: "deep" },
  sluggo: { name: "Slant-go", pts: [{ o: 0.3, d: 1.8 }, { o: -2.5, d: 4 }, { o: -2.2, d: 8 }, { o: -1.8, d: 70 }], depth: "deep" },
  speedOut: { name: "Speed out", pts: [{ o: 0, d: 6 }, { o: 2, d: 6 }, { o: 12, d: 6 }], depth: "short", quick: true },
  whip: { name: "Whip", pts: [{ o: -0.6, d: 4.5 }, { o: -2.6, d: 5 }, { o: 0.4, d: 5 }, { o: 10, d: 4.8 }], depth: "short" },
  glance: { name: "Glance", pts: [{ o: 0.2, d: 4 }, { o: -3.5, d: 11 }, { o: -8, d: 24 }], depth: "mid", quick: true },
  // Bubble: two or three steps back and out, then straight upfield behind the stalk blocks.
  // Without the ball he gets no farther than just past the line.
  bubble: { name: "Bubble", pts: [{ o: 1.5, d: -1.2 }, { o: 3, d: -1 }, { o: 4.5, d: 0.5 }, { o: 5.2, d: 2.5, stop: true }], depth: "short", quick: true },
  // RB screen: he sells the pass block, lets the rush go by, and slips out
  // behind the releasing line.
  screen: { name: "Screen", delay: 0.6, pts: [{ o: 2.5, d: -1.8 }, { o: 6, d: -1.0, stop: true }], depth: "short", quick: true },
  stalk: { name: "Stalk block", pts: [{ o: 0, d: 3.5, stop: true }], depth: "block", stalk: true },
  mesh: { name: "Zone mesh", pts: [], depth: "block", block: true, mesh: true },
  block: { name: "Pass pro", pts: [], depth: "block", block: true },
};

export const HOT_ROUTE_OPTIONS = ["slant", "quickOut", "fade", "hitch"];

export function resolveLandmark(key, side, alignX) {
  const sgn = side; // -1 left, +1 right
  switch (key) {
    case "numbers":
      return sgn < 0 ? NUMBERS_LEFT : NUMBERS_RIGHT;
    case "oppNumbers":
      return sgn < 0 ? NUMBERS_RIGHT : NUMBERS_LEFT;
    case "hash":
      return sgn < 0 ? HASH_LEFT : HASH_RIGHT;
    case "oppHash":
      return sgn < 0 ? HASH_RIGHT : HASH_LEFT;
    case "middle":
      return CENTER_X;
    case "middleish":
      return clamp(alignX - sgn * 4, HASH_LEFT - 2, HASH_RIGHT + 2);
    case "sideline":
      return sgn < 0 ? 3.5 : FIELD_WIDTH - 3.5;
    case "oppSideline":
      return sgn < 0 ? FIELD_WIDTH - 4 : 4;
    case "fadeLane":
      return sgn < 0 ? Math.max(4.5, Math.min(alignX - 1.5, 8)) : Math.min(FIELD_WIDTH - 4.5, Math.max(alignX + 1.5, FIELD_WIDTH - 8));
    default:
      return alignX;
  }
}

// Turn a route definition into absolute field points for a receiver aligned at
// (alignX, alignY) on `side` (-1 left of the ball, +1 right), with the LOS at `los`.
export function buildRoutePath(routeKey, side, alignX, los) {
  const def = ROUTES[routeKey] || ROUTES.go;
  const pts = def.pts.map((pt) => {
    let x = pt.x ? resolveLandmark(pt.x, side, alignX) : alignX + side * pt.o;
    x = clamp(x, 1.2, FIELD_WIDTH - 1.2);
    return { x, y: Math.min(los + pt.d, 108.2), stop: !!pt.stop, window: !!pt.window, settleVsZone: !!(pt.settleVsZone || (def.settleVsZone && pt === def.pts[def.pts.length - 1])) };
  });
  return { key: routeKey, name: def.name, pts, delay: def.delay || 0, depth: def.depth, block: !!def.block, vsMan: def.vsMan || null, check: !!def.check, stalk: !!def.stalk, pace: def.pace || 1, readyAt: def.readyAt || 0 };
}

// Scramble-drill conversion, per common coaching rules: short routes turn up,
// deep routes come back toward the QB, everyone works toward the scramble side
// and into the QB's vision.
export function scrambleTarget(rec, qb, los, scrambleDir) {
  const depth = rec.y - los;
  const towardX = clamp(qb.x + scrambleDir * 8, 3, FIELD_WIDTH - 3);
  if (depth < 7) {
    return { x: clamp(rec.x + scrambleDir * 3, 3, FIELD_WIDTH - 3), y: los + 22 };
  }
  if (depth > 18) {
    return { x: clamp((rec.x + towardX) / 2, 3, FIELD_WIDTH - 3), y: los + 14 };
  }
  return { x: towardX, y: los + clamp(depth, 8, 14) };
}

export function routeLabel(routeKey) {
  return (ROUTES[routeKey] || ROUTES.go).name;
}
