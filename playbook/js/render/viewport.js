// The top-down view: which yards of the field are on screen and where. `cam` is
// how many yards the view has moved downfield to keep up with the ball.
import { FIELD_WIDTH } from "../../../qb/js/sim/field.js";

const YARDS_BACK = 11;
const YARDS_AHEAD = 31;
const END_LINE = 110;
const NEAR_GOAL = 78; // from here on the end of the field is in view
const LEAST_AHEAD = 20;
const LEAST_BACK = 8;
const ROOM = 2.5; // yards kept beyond the furthest point of a play

export function createViewport(los) {
  return { los, yMin: los - YARDS_BACK, yMax: los + YARDS_AHEAD, W: 1, H: 1, scale: 1, ox: 0, oy: 0, cam: 0 };
}

// How far downfield and how far back a play's men and paths go, in yards from the line.
export function extentOf(spec) {
  let ahead = 0;
  let back = 0;
  const take = (pt) => {
    if (pt.dy > ahead) ahead = pt.dy;
    if (-pt.dy > back) back = -pt.dy;
  };
  for (const p of spec.players) {
    take(p.align);
    const a = spec.assignments[p.id];
    const pts = a?.role === "route" ? a.route?.pts : a?.role === "runner" ? a.run?.pts : null;
    if (pts) for (const pt of pts) take(pt);
  }
  for (const s of spec.presnap || []) for (const pt of s.path || []) take(pt);
  return { ahead, back };
}

// `extent` ({ ahead, back }) fits the view to one play. Without it the view is
// the usual 42 yards. `wide` asks for that usual depth whatever the play.
export function fitViewport(vp, W, H, los, extent = null) {
  const margin = W < 600 ? 0.6 : 2;
  const nearGoal = los > NEAR_GOAL;
  let ahead = nearGoal ? Math.max(11.5, END_LINE + 0.5 - los) : YARDS_AHEAD;
  let behind = YARDS_BACK;
  let maxTop = nearGoal ? END_LINE + 0.5 : 109;
  if (extent) {
    const need = Math.min(60, extent.ahead) + ROOM;
    // A point drawn past the end line has to stay where it can be grabbed.
    if (nearGoal) {
      ahead = Math.max(ahead, need);
      maxTop = Math.max(maxTop, los + ahead);
    } else {
      ahead = extent.wide ? Math.max(YARDS_AHEAD, need) : Math.max(LEAST_AHEAD, need);
      maxTop = Math.max(maxTop, los + ahead);
    }
    behind = extent.wide ? Math.max(YARDS_BACK, extent.back + 2) : Math.max(LEAST_BACK, extent.back + 2);
  }
  const span = behind + ahead;
  vp.W = Math.max(1, W);
  vp.H = Math.max(1, H);
  vp.los = los;
  vp.scale = Math.min(vp.W / (FIELD_WIDTH + margin), vp.H / span);
  // A tall screen shows more grass instead of empty bands above and below.
  const extra = Math.max(0, vp.H / vp.scale - span);
  let back = nearGoal ? Math.min(extra, Math.max(3, extra * 0.85)) : Math.min(extent ? 4 : 3, extra * 0.3);
  if (extent && los + ahead + extra - back > maxTop) back = Math.min(extra, Math.max(back, los + ahead + extra - maxTop));
  vp.yMin = Math.max(-10, los - behind - back);
  vp.yMax = Math.min(maxTop, los + ahead + extra - back);
  vp.ox = (vp.W - FIELD_WIDTH * vp.scale) * 0.5;
  vp.oy = (vp.H - (vp.yMax - vp.yMin) * vp.scale) * 0.5;
  return vp;
}

export const MOST_ZOOM = 3;

// Closes in on a fitted view: `zoom` times larger, around the field point (x, y),
// without leaving the field.
export function zoomViewport(vp, zoom, x, y) {
  if (zoom <= 1.01) return vp;
  const lo = vp.yMin;
  const hi = vp.yMax;
  vp.scale *= Math.min(MOST_ZOOM, zoom);
  const span = vp.H / vp.scale;
  const mid = span >= hi - lo ? (lo + hi) / 2 : Math.max(lo + span / 2, Math.min(hi - span / 2, y));
  vp.yMin = mid - span / 2;
  vp.yMax = mid + span / 2;
  vp.oy = 0;
  const full = FIELD_WIDTH * vp.scale;
  vp.ox = full <= vp.W ? (vp.W - full) / 2 : Math.max(vp.W - full, Math.min(0, vp.W / 2 - x * vp.scale));
  return vp;
}

export const screenX = (vp, x) => vp.ox + x * vp.scale;
export const screenY = (vp, y) => vp.oy + (vp.yMax + vp.cam - y) * vp.scale;
export const fieldX = (vp, sx) => (sx - vp.ox) / vp.scale;
export const fieldY = (vp, sy) => vp.yMax + vp.cam - (sy - vp.oy) / vp.scale;

const FIELD_TOP = 111;
const FIELD_BOTTOM = -11;
const LEAD = 9;
const TRAIL = 5;

// Depends on the ball alone, so scrubbing back and forth shows the same view.
export function cameraFor(vp, ballY) {
  const lead = Math.min(LEAD, (vp.yMax - vp.yMin) * 0.3);
  const trail = Math.min(TRAIL, Math.max(2, vp.los - vp.yMin - 6));
  if (ballY > vp.yMax - lead) return Math.max(0, Math.min(ballY - vp.yMax + lead, FIELD_TOP - vp.yMax));
  if (ballY < vp.yMin + trail) return Math.min(0, Math.max(ballY - vp.yMin - trail, FIELD_BOTTOM - vp.yMin));
  return 0;
}
