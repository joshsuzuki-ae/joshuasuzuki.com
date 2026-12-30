// The sideline view in each of the new renderer's stadiums. sideline.js
// asks here where to stand, how wide to open the lens and how to drift
// when the built stadium names its venue (`world.parts.stadium.venue`).
// A stadium that names none gets nothing from here.
//
// The camera stands a few yards inside its own sideline, a little above
// head height, where no one on the sideline walks and the yard lines run
// off toward the far screen. The lens opens far enough to hold what crowns
// the screen in that venue, and on an upright phone what flanks it.
// No DOM or WebGL here.

const DEG = Math.PI / 180;
const FIELD_W = 160 / 3;
const CENTER_X = FIELD_W / 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const tanOf = (fov) => Math.tan((fov * DEG) / 2);
const fovOf = (t) => (2 * Math.atan(t)) / DEG;

// For each venue, in yards:
//   crown   how far over the screen's top what crowns it reaches
//   flank   half the width of the screen with what stands beside it
//   inset   how far inside the sideline the camera stands
//   along   the stretch of the field it stands on, from and to
//   up      its height
//   least   the least share of the picture's height the screen keeps
//   move    the drift: `slide` across, `push` in, `lift` up, `zoom` closed
export const VENUE_VIEWS = Object.freeze({
  // A steep closed bowl under curved canopies: the tightest of the six.
  cauldron: { crown: 22, flank: 35, inset: 7, along: [30, 42], up: 4.5, least: 0.172, move: { slide: 4.2, push: 2.4, lift: 0.8, zoom: 0.02 } },
  // An open park, the screen hung between masts.
  mast: { crown: 24, flank: 36, inset: 6, along: [30, 45], up: 4, least: 0.175, move: { slide: 4.6, push: 1.6, lift: 1, zoom: 0.02 } },
  // Arches the length of the field: further back, so they meet overhead.
  span: { crown: 34, flank: 38, inset: 7, along: [22, 35], up: 4.2, least: 0.15, move: { slide: 3.6, push: 3, lift: 1.2, zoom: 0.015 } },
  // A ring of light around the screen under a ring roof.
  halo: { crown: 32, flank: 40, inset: 7, along: [25, 40], up: 4.2, least: 0.15, move: { slide: 4.4, push: 2, lift: 1, zoom: 0.02 } },
  // The far end opens on a city or on mountains: back and in, so the view
  // out stands larger beside the screen.
  open: { crown: 22, flank: 42, inset: 13, along: [20, 32], up: 5, least: 0.172, move: { slide: 5, push: 1.2, lift: 1.2, zoom: 0.015 } },
  // A classical front with a pediment between towers.
  heritage: { crown: 30, flank: 38, inset: 6, along: [25, 40], up: 4.2, least: 0.15, move: { slide: 3.8, push: 2.6, lift: 0.8, zoom: 0.02 } },
});

// Any venue built later.
export const ANY_VENUE = Object.freeze({ crown: 24, flank: 37, inset: 6, along: [28, 42], up: 4, least: 0.165, move: { slide: 4, push: 2.2, lift: 0.9, zoom: 0.02 } });

// Shares of the picture. The crown comes no higher than `head` (nor than
// `headPx` pixels). The screen takes at most `most` of the height, and
// between `narrow` and `across` of the width. `grow` is the most the drift
// may enlarge it. `room` and `ahead` are the yards kept from anything
// standing beside the camera and in front of it.
export const FIT = Object.freeze({ head: 0.04, headPx: 24, most: 0.2, narrow: 0.5, across: 0.57, tight: 40, wide: 62, widest: 80, grow: 0.05, room: 3, ahead: 12 });

// The venue a world was built as, or null.
export function venueIn(world) {
  const parts = world && world.parts;
  const st = parts && parts.stadium;
  if (!st || typeof st.venue !== "string" || !st.venue) return null;
  const own = Object.prototype.hasOwnProperty.call(VENUE_VIEWS, st.venue) ? VENUE_VIEWS[st.venue] : ANY_VENUE;
  const top = st.bowl && Number.isFinite(st.bowl.top) ? st.bowl.top : null;
  const banks = Array.isArray(st.banks) ? st.banks.filter((b) => b && Array.isArray(b.at) && b.at.length >= 3 && b.at.every(Number.isFinite)) : [];
  return { kind: st.venue, view: own, top, banks };
}

// How high over the screen's top to frame. A venue this file doesn't know
// is framed by its rim and its light banks.
export function crownOf(venue, board) {
  const over = board.at[2] + board.h / 2;
  if (venue.view !== ANY_VENUE) return venue.view.crown;
  let z = venue.top === null ? over + ANY_VENUE.crown : venue.top + 12;
  for (const b of venue.banks) if (b.at[1] > 50) z = Math.max(z, Math.min(b.at[2], over + 30));
  return clamp(z - over, 12, 34);
}

// The half-height tangent of a lens that shows elevation `lo` at share
// `foot` of the height and elevation `hi` at share `head`.
export function lensFor(lo, hi, foot, head) {
  const a = 1 - 2 * foot;
  const b = 1 - 2 * head;
  const k = Math.tan(clamp(hi - lo, 1e-4, 1.4));
  const q = (b - a) ** 2 - 4 * a * b * k * k;
  if (q <= 0) return Infinity;
  return (2 * k) / (b - a + Math.sqrt(q));
}

// How much room a spot has: yards to the nearest thing, things in front
// counting for nearer.
function roomAt(things, x, y, yaw) {
  const fx = Math.cos(yaw);
  const fy = Math.sin(yaw);
  let r = 99;
  for (const o of things) {
    const dx = o.x - x;
    const dy = o.y - y;
    if (Math.abs(dx) > 30 || Math.abs(dy) > 30) continue;
    const far = Math.hypot(dx, dy);
    const d = far - (o.r || 0);
    const front = (dx * fx + dy * fy) / Math.max(far, 1e-3) > 0.6;
    r = Math.min(r, front ? (d * FIT.room) / FIT.ahead : d);
  }
  return r;
}

// Whether an upright of the far goal post crosses the screen from there.
export function postCrosses(x, y, z, board) {
  const [bx, by, bz] = board.at;
  const k = (110 - y) / (by - y);
  if (!(k > 0 && k < 1)) return false;
  for (const side of [-1, 1]) {
    const px = x + (CENTER_X + side * 3.08 - x) / k;
    const pz = z + (15 - z) / k;
    if (Math.abs(px - bx) < board.w / 2 && pz > bz - board.h / 2) return true;
  }
  return false;
}

// Where to stand in `venue`, given the spot `cam` the page offered. The
// same offer gives the same spot.
export function standIn(venue, cam, board, things = []) {
  const V = venue.view;
  const [bx, by] = board.at;
  const road = cam.x > CENTER_X;
  const [y0, y1] = V.along;
  const want = y0 + (y1 - y0) * clamp((cam.y - 20) / 48, 0, 1);
  let best = null;
  let score = -Infinity;
  for (const i of [0, 2, 4, 7]) {
    for (const j of [0, -4, 4, -8, 8]) {
      const inset = V.inset + i;
      const x = road ? FIELD_W - inset : inset;
      const y = want + j;
      const room = Math.min(roomAt(things, x, y, Math.atan2(by - y, bx - x)), FIT.room);
      const sc = room - 0.03 * i - 0.015 * Math.abs(j) - (postCrosses(x, y, V.up, board) ? 0.5 : 0);
      if (sc > score + 1e-9) {
        score = sc;
        best = { x, y, z: V.up };
      }
    }
  }
  return best;
}

// Seats the screen from where `cam` stands. `kit` lends sideline.js's
// `boardBox` and `SEAT`.
export function frameVenue(venue, cam, board, aspect, height, { boardBox, SEAT }) {
  const V = venue.view;
  const [bx, by, bz] = board.at;
  const d = Math.hypot(bx - cam.x, by - cam.y);
  const px = aspect * height <= 480 ? SEAT.narrowPx : SEAT.topPx;
  const top = Math.max(SEAT.top, Math.min(0.22, px / Math.max(1, height)));
  const foot = SEAT.bottom;
  const head = Math.max(FIT.head, Math.min(0.1, FIT.headPx / Math.max(1, height)));
  cam.roll = 0;
  cam.yaw = Math.atan2(by - cam.y, bx - cam.x);
  const hi = Math.atan2(bz + board.h / 2 - cam.z, d);
  const lo = Math.atan2(bz - board.h / 2 - cam.z, d);
  const crown = Math.atan2(bz + board.h / 2 + crownOf(venue, board) - cam.z, d);
  const halfW = ((board.w / 2) * Math.abs(Math.sin(cam.yaw))) / d;

  const sized = (share) => lensFor(lo, hi, foot, foot - share);
  let t = clamp(lensFor(lo, crown, foot, head), sized(FIT.most), sized(V.least));
  t = clamp(t, tanOf(FIT.tight), tanOf(FIT.wide));
  // What flanks the screen, as far as the screen stays readable.
  const across = clamp((board.w / 2 / V.flank) * 0.96, FIT.narrow, FIT.across);
  t = Math.max(t, halfW / across / aspect);
  t = Math.max(t, sized(foot - top - 0.01));
  t = Math.min(t, tanOf(FIT.widest));
  cam.fov = fovOf(t);

  // The middle of the screen over the middle of the banner.
  cam.pitch = lo - Math.atan((1 - 2 * foot) * t);
  const box = {};
  const seat = () => {
    for (let i = 0; i < 4; i++) {
      boardBox(cam, aspect, board, box);
      const c = (box.left + box.right) / 2;
      cam.yaw -= Math.atan((2 * c - 1) * t * aspect);
      const want = Math.max(foot - box.bottom, top - box.top);
      cam.pitch += Math.atan((1 - 2 * box.bottom) * t) - Math.atan((1 - 2 * (box.bottom + want)) * t);
    }
    boardBox(cam, aspect, board, box);
  };
  seat();
  // Seen at a slant the screen stands taller than its middle does.
  const over = (box.bottom - box.top) / V.least;
  if (over > 1.01 && t < tanOf(FIT.wide)) {
    t = Math.min(tanOf(FIT.wide), t * over);
    cam.fov = fovOf(t);
    seat();
  }
  return cam;
}

// Whether a move from `cam` by (mx, my) stays on the field and clear.
export function moveClear(things, cam, mx, my) {
  const x1 = cam.x + mx;
  if (x1 < 2 || x1 > FIELD_W - 2) return false;
  const fx = Math.cos(cam.yaw);
  const fy = Math.sin(cam.yaw);
  for (const o of things) {
    const was = Math.hypot(o.x - cam.x, o.y - cam.y) - (o.r || 0);
    if (was > FIT.ahead + 10) continue;
    for (let i = 1; i <= 6; i++) {
      const dx = o.x - (cam.x + (mx * i) / 6);
      const dy = o.y - (cam.y + (my * i) / 6);
      const far = Math.hypot(dx, dy);
      const d = far - (o.r || 0);
      if (d >= was) continue;
      if (d < FIT.room) return false;
      if (d < FIT.ahead && (dx * fx + dy * fy) / Math.max(far, 1e-3) > 0.5) return false;
    }
  }
  return true;
}

const MOVES = [[1, 1], [1.1, 0.4], [1, 0], [0.9, -0.6], [0.6, 0.5], [0.6, 0], [0.3, 0]];

// The drift from `cam` in `venue`: { mx, my, lift, zoom }.
export function moveIn(venue, cam, board, things = []) {
  const M = venue.view.move;
  const fx = Math.cos(cam.yaw);
  const fy = Math.sin(cam.yaw);
  const inward = cam.x < CENTER_X ? 1 : -1;
  const d = Math.hypot(board.at[0] - cam.x, board.at[1] - cam.y);
  for (const [slide, push] of MOVES) {
    const mx = fy * inward * M.slide * slide + fx * M.push * push;
    const my = -fx * inward * M.slide * slide + fy * M.push * push;
    if (!moveClear(things, cam, mx, my)) continue;
    const nearer = 1 - Math.hypot(board.at[0] - cam.x - mx, board.at[1] - cam.y - my) / d;
    return { mx, my, lift: M.lift, zoom: clamp(Math.min(M.zoom, FIT.grow - nearer), 0, 1) };
  }
  return { mx: 0, my: 0, lift: M.lift * 0.5, zoom: M.zoom };
}
