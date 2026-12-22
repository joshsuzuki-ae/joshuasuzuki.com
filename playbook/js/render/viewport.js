// The top-down view: which yards of the field are on screen and where. `cam` is
// how many yards the view has moved downfield to keep up with the ball.
import { FIELD_WIDTH } from "../../../qb/js/sim/field.js";

const YARDS_BACK = 11;
const YARDS_AHEAD = 31;

export function createViewport(los) {
  return { los, yMin: los - YARDS_BACK, yMax: los + YARDS_AHEAD, W: 1, H: 1, scale: 1, ox: 0, oy: 0, cam: 0 };
}

export function fitViewport(vp, W, H, los) {
  const margin = W < 600 ? 0.6 : 3.2;
  const ahead = los + YARDS_AHEAD > 109 ? Math.max(11.5, 110.5 - los) : YARDS_AHEAD;
  const span = YARDS_BACK + ahead;
  vp.W = Math.max(1, W);
  vp.H = Math.max(1, H);
  vp.los = los;
  vp.scale = Math.min(vp.W / (FIELD_WIDTH + margin), vp.H / span);
  // A tall screen shows more grass instead of empty bands above and below.
  const extra = Math.max(0, vp.H / vp.scale - span);
  const maxTop = los + YARDS_AHEAD > 109 ? 110.5 : 109;
  const back = los + YARDS_AHEAD > 109 ? Math.min(extra, Math.max(3, extra * 0.85)) : Math.min(3, extra * 0.3);
  vp.yMin = Math.max(-10, los - YARDS_BACK - back);
  vp.yMax = Math.min(maxTop, los + ahead + extra - back);
  vp.ox = (vp.W - FIELD_WIDTH * vp.scale) * 0.5;
  vp.oy = (vp.H - (vp.yMax - vp.yMin) * vp.scale) * 0.5;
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
  if (ballY > vp.yMax - LEAD) return Math.max(0, Math.min(ballY - vp.yMax + LEAD, FIELD_TOP - vp.yMax));
  if (ballY < vp.yMin + TRAIL) return Math.min(0, Math.max(ballY - vp.yMin - TRAIL, FIELD_BOTTOM - vp.yMin));
  return 0;
}
