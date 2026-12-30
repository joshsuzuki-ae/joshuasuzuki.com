// The view from the sideline between possessions, as the page draws it.
// sidelineCamera() in view.js (and picture-next.js in the new stadium) says
// where to stand. From there this seats the far end-zone screen in the upper
// part of the picture, between the score bug and the banner, with the field
// along the bottom, and lets the camera drift slowly while it waits.
//
// The drift is mostly a glide sideways and in toward the screen, with the
// aim held on the screen: the near turf slides past and the screen itself
// moves by a percent or two of the picture, so a banner placed under it
// once stays under it. In a stadium that names its venue, sideline-venue.js
// picks the spot, the lens and the move. No DOM or WebGL here.

import { chainSpots, CHAINS } from "../../../js/gameday/sideline.js";
import { venueIn, standIn, frameVenue, moveIn } from "./sideline-venue.js";

const DEG = Math.PI / 180;
const CENTER_X = 160 / 6;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const tanOf = (fov) => Math.tan((fov * DEG) / 2);
const fovOf = (t) => (2 * Math.atan(t)) / DEG;

// The standard stadium's far screen (addVideoboard in gameday/stadium.js).
export const STANDARD_BOARD = Object.freeze({ at: Object.freeze([CENTER_X, 173.8, 50.3]), w: 46, h: 14.2 });

// Shares of the picture's height, from the top: the screen's top edge no
// higher than `top` (nor than `topPx` pixels, under the score bug, or
// `narrowPx` on a phone held upright, where the banner sits over it), its
// bottom edge no lower than `bottom`. `fill` is the share of the height the
// screen would take, `across` the most of the width. `field` is how much of
// the height the turf is given where there is room for it.
export const SEAT = Object.freeze({ top: 0.12, topPx: 64, narrowPx: 150, bottom: 0.385, fill: 0.17, across: 0.62, field: 0.2, tight: 44, wide: 64, widest: 84 });

// The drift: `slide` yards across the line of sight, `push` yards toward the
// screen and `lift` yards up over `time` seconds, the lens closing by `zoom`.
// After that it sways by `sway` of that over `period` seconds. `slip` is how
// far the screen itself may wander, as a share of the picture's height.
// The camera keeps `room` yards from anything standing and comes no nearer
// than `ahead` yards to what stands in front of it.
export const DRIFT = Object.freeze({ slide: 2.6, push: 3.2, lift: 0.3, zoom: 0.05, time: 9, sway: 0.3, period: 26, slip: 0.012, room: 1.6, ahead: 11 });

// Where a world point falls in the picture, as shares from the left and top.
export function seatOf(cam, aspect, x, y, z, out = {}) {
  const dx = x - cam.x;
  const dy = y - cam.y;
  const dz = z - cam.z;
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const ahead = dx * cy + dy * sy;
  const f = Math.max(1e-3, ahead * cp + dz * sp);
  const t = tanOf(cam.fov);
  out.x = 0.5 + (dx * sy - dy * cy) / f / (t * aspect) / 2;
  out.y = 0.5 - (-ahead * sp + dz * cp) / f / t / 2;
  return out;
}

const P = { x: 0, y: 0 };
// The screen's box in the picture.
export function boardBox(cam, aspect, board, out = {}) {
  const [bx, by, bz] = board.at;
  out.left = out.top = Infinity;
  out.right = out.bottom = -Infinity;
  for (let i = 0; i < 4; i++) {
    seatOf(cam, aspect, bx + (i & 1 ? 0.5 : -0.5) * board.w, by, bz + (i & 2 ? 0.5 : -0.5) * board.h, P);
    out.left = Math.min(out.left, P.x);
    out.right = Math.max(out.right, P.x);
    out.top = Math.min(out.top, P.y);
    out.bottom = Math.max(out.bottom, P.y);
  }
  return out;
}

// The pitch that puts elevation `el` at `share` of the height from the top.
const pitchFor = (el, share, t) => el - Math.atan((1 - 2 * share) * t);

// The resting lens and pitch from where `cam` stands. `keep` leaves a lens
// and pitch that already seat the screen well as they are.
export function frameBoard(cam, board, aspect, height = 720, keep = false) {
  const [bx, by, bz] = board.at;
  const d = Math.hypot(bx - cam.x, by - cam.y);
  cam.roll = 0;
  const px = aspect * height <= 480 ? SEAT.narrowPx : SEAT.topPx;
  const top = Math.max(SEAT.top, Math.min(0.22, px / Math.max(1, height)));
  const bottom = SEAT.bottom;
  const box = {};
  if (keep) {
    boardBox(cam, aspect, board, box);
    if (box.top >= top - 0.02 && box.bottom <= bottom + 0.02 && box.left > 0.06 && box.right < 0.94) return cam;
  }
  cam.yaw = Math.atan2(by - cam.y, bx - cam.x);
  const hi = Math.atan2(bz + board.h / 2 - cam.z, d);
  const lo = Math.atan2(bz - board.h / 2 - cam.z, d);
  // The far end line, where the turf ends.
  const turf = Math.atan2(-cam.z, Math.max(20, d * clamp((110 - cam.y) / (by - cam.y), 0.2, 1)));
  const tall = Math.tan((hi - lo) / 2);
  let t = keep ? tanOf(cam.fov) : clamp(tall / SEAT.fill, tanOf(SEAT.tight), tanOf(SEAT.wide));
  // Enough turf under it, and the whole screen inside its band and the width.
  if (!keep) t = Math.max(t, Math.min(tanOf(SEAT.wide), Math.tan((hi - turf) / 2) / (1 - SEAT.field - top)));
  t = Math.max(t, tall / (bottom - top - 0.02));
  const halfW = (board.w / 2) * Math.abs(Math.sin(cam.yaw));
  t = Math.max(t, halfW / d / SEAT.across / aspect);
  t = Math.min(t, tanOf(SEAT.widest));
  cam.fov = fovOf(t);
  // Its bottom edge on the band's, or its top on the band's top when it is too tall for both.
  cam.pitch = pitchFor(lo, bottom, t);
  for (let i = 0; i < 3; i++) {
    boardBox(cam, aspect, board, box);
    const want = Math.max(bottom - box.bottom, top - box.top);
    cam.pitch += Math.atan((1 - 2 * box.bottom) * t) - Math.atan((1 - 2 * (box.bottom + want)) * t);
  }
  return cam;
}

// How far along the drift the camera is after `t` seconds: out to 1, then
// slowly part of the way back and forth.
export function driftAt(t) {
  if (!(t > 0)) return 0;
  // Gathers speed gently and gives it up over a long while.
  const u = (2.6 * t) / DRIFT.time;
  const go = 1 - Math.exp(-u) * (1 + u);
  const back = (DRIFT.sway * (1 - Math.cos((2 * Math.PI * Math.max(0, t - DRIFT.time * 0.6)) / DRIFT.period))) / 2;
  return go - back;
}

// The chain crew and the down markers of the standard stadium.
function crewOf(spot) {
  if (!spot || !Number.isFinite(spot.los)) return [];
  const at = chainSpots(spot);
  const out = [[at.x, at.back], [at.x, at.front], [at.boxX, at.box], [-CHAINS.off, at.front], [-(CHAINS.off - CHAINS.nearer), at.box]];
  return out.map(([x, y]) => ({ x, y, r: 0.5 }));
}

// Whether a move from `cam` by (mx, my) stays clear of what stands there.
function isClear(things, cam, mx, my) {
  const fx = Math.cos(cam.yaw);
  const fy = Math.sin(cam.yaw);
  for (const o of things) {
    const was = Math.hypot(o.x - cam.x, o.y - cam.y) - (o.r || 0);
    if (was > DRIFT.ahead + 8) continue;
    for (let i = 1; i <= 4; i++) {
      const dx = o.x - (cam.x + (mx * i) / 4);
      const dy = o.y - (cam.y + (my * i) / 4);
      const far = Math.hypot(dx, dy);
      const d = far - (o.r || 0);
      if (d >= was) continue;
      if (d < DRIFT.room) return false;
      if (d < DRIFT.ahead && (dx * fx + dy * fy) / Math.max(far, 1e-3) > 0.5) return false;
    }
  }
  return true;
}

// The new renderer's world while `picture` (picture.js or picture-next.js) draws with it.
export const drawnWorld = (picture) => (picture && picture.isNew && picture.world && picture.world.world) || null;

// Whether a world's screens hold steady while the camera moves. The first
// new stadium drew its screens a hair in front of their housings, and they
// flickered in motion; the stadiums since give the screen a board of its
// own or say which way it faces.
export function steadyScreens(world) {
  if (!world) return true;
  const stadium = world.parts && world.parts.stadium;
  return !!((world.board && world.board.facing) || (stadium && stadium.board));
}

// Shares of the slide and the push to try, the fullest first.
const MOVES = [[1, 1], [1, 0.5], [1.3, 0], [1.2, -0.6], [0.8, 0], [0.5, 0.5], [0.5, 0], [0.25, 0]];

const KIT = { boardBox, SEAT };

// One sideline camera for the page. `aim(cam, key, dt, opts)` adjusts `cam`
// in place. `key` names the view being shown (app.sideline). `opts`: the
// picture's `aspect` and `height`, `now` in seconds, `calm` to hold still,
// `world`, the new renderer's, or null, and `spot` ({ los, togo }) of the ball.
export function createSidelineDrift() {
  const rest = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60 };
  const st = { key: null, t: 0, at: "", spot: "", mx: 0, my: 0, lift: DRIFT.lift, zoom: DRIFT.zoom, seat: { x: 0.5, y: 0.3 }, seen: -Infinity };
  const now = { x: 0, y: 0 };

  function plan(cam, board, world, aspect, height, spot) {
    Object.assign(rest, { x: cam.x, y: cam.y, z: cam.z, yaw: cam.yaw, pitch: cam.pitch, roll: 0, fov: cam.fov });
    const venue = world && venueIn(world);
    if (venue) {
      const clear = world.staging && world.staging.clear;
      const things = (clear && clear.things) || [];
      Object.assign(rest, standIn(venue, cam, board, things));
      frameVenue(venue, rest, board, aspect, height, KIT);
      seatOf(rest, aspect, board.at[0], board.at[1], board.at[2] - board.h / 2, st.seat);
      Object.assign(st, moveIn(venue, rest, board, things));
      return;
    }
    st.lift = DRIFT.lift;
    st.zoom = DRIFT.zoom;
    frameBoard(rest, board, aspect, height, !world);
    seatOf(rest, aspect, board.at[0], board.at[1], board.at[2] - board.h / 2, st.seat);
    // In toward the middle of the field, where nothing stands.
    const fx = Math.cos(rest.yaw);
    const fy = Math.sin(rest.yaw);
    const inward = rest.x < CENTER_X ? 1 : -1;
    // (Right of the line of sight is (fy, -fx).)
    const clear = world && world.staging && world.staging.clear;
    const things = world ? (clear && clear.things) || [] : crewOf(spot);
    st.mx = st.my = 0;
    // With the crew in front, slide across or back off in place of closing in.
    for (const [slide, push] of MOVES) {
      const mx = fy * inward * DRIFT.slide * slide + fx * DRIFT.push * push;
      const my = -fx * inward * DRIFT.slide * slide + fy * DRIFT.push * push;
      if (isClear(things, rest, mx, my)) {
        st.mx = mx;
        st.my = my;
        break;
      }
    }
  }

  const drift = {
    get time() {
      return st.t;
    },
    // The same, for the page's picture at `now` milliseconds.
    frame(cam, key, dt, now, picture, calm, spot) {
      const { w, h } = picture.size;
      return drift.aim(cam, key, dt, { aspect: w / h, height: h, now: now / 1000, calm, world: drawnWorld(picture), spot });
    },
    aim(cam, key, dt, { aspect = 16 / 9, height = 720, now: clock = 0, calm = false, world = null, spot: ball = null } = {}) {
      if (!(aspect > 0)) aspect = 16 / 9;
      if (world && !world.board) world = null;
      const board = world ? world.board : STANDARD_BOARD;
      const [bx, by, bz] = board.at;
      const spot = `${cam.x.toFixed(2)}|${cam.y.toFixed(2)}|${cam.z}|${world ? 1 : 0}|${bx}|${by}|${bz}|${board.w}|${board.h}${(world && world.parts && world.parts.stadium && world.parts.stadium.venue) || ""}`;
      const at = `${spot}|${aspect.toFixed(3)}|${Math.round(height)}`;
      // The next card from the same spot carries the move on.
      if (spot !== st.spot || (key !== st.key && !(clock - st.seen < 0.5 && clock >= st.seen))) {
        st.t = 0;
        st.at = "";
      }
      st.key = key;
      st.seen = clock;
      if (at !== st.at) {
        plan(cam, board, world, aspect, height, ball);
        st.at = at;
        st.spot = spot;
      }
      if (dt > 0) st.t += Math.min(dt, 0.1);

      const k = calm || !steadyScreens(world) ? 0 : driftAt(st.t);
      cam.x = rest.x + st.mx * k;
      cam.y = rest.y + st.my * k;
      cam.z = rest.z + st.lift * k;
      cam.roll = 0;
      cam.yaw = rest.yaw;
      cam.pitch = rest.pitch;
      if (!k) {
        cam.fov = rest.fov;
        return cam;
      }
      const t = tanOf(rest.fov) * (1 - st.zoom * k);
      cam.fov = fovOf(t);
      // Hold the screen's lower edge where it sat, give or take a little.
      const inward = rest.x < CENTER_X ? 1 : -1;
      const wantX = st.seat.x - (inward * DRIFT.slip * k) / aspect;
      const wantY = st.seat.y - DRIFT.slip * 0.5 * k;
      for (let i = 0; i < 2; i++) {
        seatOf(cam, aspect, bx, by, bz - board.h / 2, now);
        cam.yaw += Math.atan((2 * wantX - 1) * t * aspect) - Math.atan((2 * now.x - 1) * t * aspect);
        cam.pitch -= Math.atan((1 - 2 * wantY) * t) - Math.atan((1 - 2 * now.y) * t);
      }
      return cam;
    },
  };
  return drift;
}
