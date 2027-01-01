// Receiver tags while the head turns on a play fake (head-turn.js).
//
// From the first live frame of a snap that turns, a second board
// (hud/tags-model.js) is laid out unseen from the camera as it would be
// drawn without the turn, shake and all. The controls read that board, so
// the same inputs pick the same man and turn the eyes the same way. When
// the turn is over the page's own board takes its state, and the rest of
// the play is laid out as if the head had never turned.
//
// What is drawn meanwhile is worked out here. The turn is run ahead once
// on a model of its own, so it is known which way the head comes home and
// when. A man the way home will bring into view has his cue on the side
// he will come in from, in a row kept for him through the turn, and leaves
// that edge as soon as he is back in view. Tags in view keep the
// arrangement the unseen board gives them, and over the last stretch home
// everything settles onto that board. A man that board is about to let in
// stays drawn in view, for a moment past the end if need be, rather than
// blink to an edge and back. Presses are in head-turn-input.js.
import { angleDiff, cameraOf, turnHost } from "../view.js";
import { chipClass, chipWidth, createBoard } from "../hud/tags-model.js";
import { besideTag, createTagLayout, layoutTags, EDGE, LAYOUT } from "../hud/tags-layout.js";
import { DEG, clamp, ease, lerp, smooth, tanOf, wrap } from "./track.js";
import { createModel } from "./head-turn-model.js";
import { manAhead, dropPathAt } from "./measured.js";
import { bodyOf, createTurnInput } from "./head-turn-input.js";

export const TURN_TAGS = Object.freeze({
  leave: 1.5 * DEG, // the head has left
  settle: 40 * DEG, // from here home the layout eases onto the unseen board
  agree: 12 * DEG, // from here a man near an edge takes the unseen board's side
  lock: 3 * DEG, // from here every man does
  take: 12 * DEG, // from here presses go to the drawn tags
  takeSlow: 120 * DEG, // if the head turns slower than this (radians a second)
  takeSure: 5 * DEG, // or from here at any speed
  small: 50 * DEG, // a turn no further than this, in the gun or Reduced, clicks on drawn tags alone
  thumbLeave: 4 * DEG, // until here a thumb's tap still counts
  thumbTake: 30 * DEG, // from here home, the field in view again, taps go to the drawn tags
  thumbShare: 0.6, // or from this share of a smaller turn
  glance: 20 * DEG, // a turn no further than this leaves thumbs alone
  round: 60 * DEG, // on a full turn round, cues face the way on from here
  enter: 24, // pixels inside the edge at which a man is back in view
  pass: 0.16, // share of the width inside before a man only passing through shows
  passFor: 0.3, // and the seconds he must have left in view
  again: 0.2, // seconds before a man who just left comes back near the edge
  cross: 0.1, // seconds before a cue crosses to the other edge
  grace: 0.25, // seconds past the end within which the board must be due to let in a man kept in view
  calm: 170 * DEG, // radians a second from which tags quiet down
  fast: 340 * DEG, // and at which they are quietest
  quiet: 0.5, // opacity of a tag in view at its quietest
  quietCue: 0.75, // of an edge cue
  quietLit: 0.85, // of the lit tag
});
const K = TURN_TAGS;
const TAU = Math.PI * 2;
const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];
const STEP = 1 / 30;
const sideOf = (a) => (a > 0 ? -1 : 1);

// The whole of a turn, run ahead on a model of its own with the look held
// where it was at the snap. Null when the model won't say.
//   left[i]  how far off home the head is i/30 s after the snap
//   T        seconds until it is over
//   end      where it ends: 0, or a whole turn
//   peak     the furthest it goes, and `peakAt` when
//   backAt   when it starts home for good
export function foresee(play, make = createModel, byHand = true, more = null) {
  try {
    const model = make();
    if (!model || model.begin({ ...play }) === false) return null;
    const look = play.look || 0, s = play.s, rb = play.rb, q = s && (s.qbStart || s.qb);
    const back = rb && q ? { yaw: wrap(Math.atan2(rb.y - q.y, rb.x - q.x) - Math.PI / 2), far: Math.hypot(rb.x - q.x, rb.y - q.y) } : null;
    const i = { ...more, t: 0, dt: STEP, look, lookRate: 0, byHand, back, s };
    const o = {};
    const off = [0];
    let end = 0, done = false;
    for (let n = 1; n <= 150; n++) {
      o.yaw = o.home = o.on = o.pitch = o.roll = o.fov = 0; o.look = 1; o.done = false;
      i.t = n * STEP;
      model.step(i, o);
      if (o.done) { done = true; break; }
      const on = clamp(o.on || 0, 0, 1), share = Number.isFinite(o.look) ? clamp(o.look, 0, 1) : 1;
      const v = (o.yaw || 0) - on * (1 - share) * look;
      if (!Number.isFinite(v)) return null;
      end = Math.round((o.home || 0) / TAU) * TAU;
      off.push(v);
    }
    if (!done) return null;
    off.push(end);
    const left = off.map((v) => v - end);
    let top = 0;
    for (let n = 1; n < off.length; n++) if (Math.abs(off[n]) > Math.abs(off[top])) top = n;
    const peak = Math.abs(off[top]);
    // Home for good once a tenth of the way back is covered.
    let b = 0;
    if (end) while (b < left.length - 1 && Math.abs(left[b]) > Math.abs(end) / 2) b++;
    else for (b = top; b < left.length - 1 && Math.abs(left[b]) > peak * 0.9; b++);
    return { left, T: (left.length - 1) * STEP, end, peak, peakAt: top * STEP, backAt: b * STEP };
  } catch {
    return null;
  }
}
const leftAt = (F, t) => F.left[clamp(Math.round(t / STEP), 0, F.left.length - 1)];

// Where a man is likely to be `T` seconds on, as a bearing off the yaw of
// camera `cam`. He follows his route while the quarterback drops back.
const AHEAD = { x: 0, y: 0 }, HERE = { x: 0, y: 0 }, THERE = { x: 0, y: 0 };
export function foreseeMan(s, p, at, cam, T) {
  const now = angleDiff(cam.yaw, Math.atan2(at.head[1] - cam.y, at.head[0] - cam.x));
  if (!s || !s.qb || !p || !(T > 0.02)) return now;
  const t = s.t || 0;
  let x = p.x, y = p.y;
  const r = p.route, pts = (r && r.pts) || [];
  const v0 = Math.hypot(p.vx || 0, p.vy || 0);
  if (s.physics === 2 && !s.scramble && manAhead(s, p, T, AHEAD)) { x = AHEAD.x; y = AHEAD.y; }
  else if (pts.length && !p.block && p.status !== "blocking") {
    const run = T - clamp((r.delay || 0) + (p.releaseDelay || 0) - t, 0, T);
    const top = Math.max(v0, 8.5 * (r.pace || 1)), up = Math.min((top - v0) / 7, run);
    let far = v0 * up + 3.5 * up * up + top * (run - up);
    for (let k = r.idx || 0; k < pts.length && far > 0; k++) {
      const d = Math.hypot(pts[k].x - x, pts[k].y - y);
      if (d >= far) { x += ((pts[k].x - x) * far) / d; y += ((pts[k].y - y) * far) / d; break; }
      far -= d; x = pts[k].x; y = pts[k].y;
      if (pts[k].stop) break;
    }
  } else { x += (p.vx || 0) * T; y += (p.vy || 0) * T; }
  // He holds his ground through the fake and drops back after it.
  const to = s.dropTarget || s.qb, drop = s.drop || {};
  const t0 = Math.max(t, drop.fake || 0), going = Math.max(0, t + T - t0);
  let dx = to.x - s.qb.x, dy = to.y - s.qb.y;
  const d = Math.hypot(dx, dy);
  let u = d > 0.01 ? Math.min(clamp(going / Math.max(0.2, (drop.setTime || 2) - t0), 0, 1), (5 * going) / d) : 0;
  if (s.physics === 2 && !s.free && !s.scramble && dropPathAt(s, t, HERE)) {
    dropPathAt(s, t + T, THERE);
    dx = THERE.x - HERE.x; dy = THERE.y - HERE.y; u = 1;
  }
  const gx = at.head[0] + x - p.x - (cam.x + dx * u), gy = at.head[1] + y - p.y - (cam.y + dy * u);
  const goal = angleDiff(cam.yaw, Math.atan2(gy, gx));
  // Brushing past him, nobody can say which side he comes out on.
  return Number.isFinite(goal) && Math.hypot(gx, gy) > 3 ? goal : now;
}

// Where the turn stands. `left` is how far the head still is from where
// the turn ends, unwrapped and + to the left.
export function createPhase(plan = null) {
  return { plan, t: 0, left: 0, far: 0, gone: 0, tilt: 0, peak: plan ? plan.peak : 0, low: 0, away: false, back: false, round: false, locked: false, took: false, taps: false, settle: 1, speed: 0, hush: 0, due: Infinity, eta: 1, tight: 0, size: 1, cut: false };
}

export function stepPhase(P, h, dt) {
  const F = h.home ? null : P.plan;
  const end = h.home ? h.home.to : F ? F.end : h.end;
  P.t = h.t;
  P.cut = !!h.home;
  P.left = h.off - end;
  P.far = Math.abs(P.left);
  P.gone = Math.max(P.gone, Math.abs(h.off));
  P.tilt = Math.max(Math.abs(h.pitch), Math.abs(h.roll), Math.abs(h.fov) * 0.5);
  P.due = h.home ? Math.max(0, h.home.T - h.home.t) : Infinity;
  if (dt > 0) P.speed += (Math.abs(h.speed) - P.speed) * ease(dt, 18);
  const fake = h.play ? h.play.fake : 0.75;
  if (!P.away && (P.gone > K.leave || P.tilt > K.leave)) P.away = true;
  if (!P.away) { P.settle = 1; P.hush = 0; return P; }
  P.round = !h.home && end !== 0;
  P.peak = Math.max(P.peak, P.gone);
  // A small turn settles over a smaller share.
  P.size = P.round ? 1 : clamp(P.peak / (80 * DEG), 0.4, 1);
  if (h.home) P.back = true;
  else if (F) P.back = P.back || h.t >= F.backAt;
  else if (P.round) P.back = P.far < Math.abs(end) * 0.5;
  else if (!P.back) {
    // A model may give a little back while it lingers.
    if ((P.peak > 6 * DEG && P.far < P.peak - clamp(P.peak * 0.14, 4 * DEG, 20 * DEG)) || (h.t > fake + 0.4 && P.far < 8 * DEG)) { P.back = true; P.low = P.far; }
  } else {
    P.low = Math.min(P.low, P.far);
    if (P.far > P.low + 12 * DEG) P.back = P.locked = P.took = P.taps = false;
  }
  P.eta = h.home ? P.due : F ? Math.max(0, F.T - h.t) : P.back ? clamp(P.far / Math.max(P.speed, 2) + 0.15, 0, 1.2) : clamp(fake + 0.8 - h.t, 0.4, 1.6);
  const off = Math.max(P.far, P.tilt * 2);
  const lock = K.lock * Math.max(0.6, P.size);
  // The end of a turn cut short, or foreseen, is known. A head still away
  // as the foreseen end comes (the look moved) is given longer.
  let due = h.home ? P.due : F ? P.eta : Infinity;
  if (F && due < 0.3 && P.far - Math.abs(leftAt(F, h.t)) > 1.5 * DEG) due = Math.max(due, Math.min(0.5, P.far / Math.max(P.speed, 0.5) + 0.05));
  P.due = due;
  const timed = h.home && due < 0.3 ? smooth(1 - (due - 0.08) / 0.22) : F && due < 0.2 ? smooth(1 - (due - 0.06) / 0.14) : 0;
  if (P.back) {
    P.settle = Math.max(smooth((K.settle * P.size - off) / (K.settle * P.size - lock * 2)), timed);
    if (off < lock || due < 0.07) P.locked = true;
  } else P.settle = 1 - smooth(off / (K.settle * 0.6));
  if (P.locked) P.settle = 1;
  // A model may end sooner than foreseen once the head is home.
  if (P.locked && P.far < 1.2 * DEG) P.tight = Math.min(1, P.tight + dt / 0.1);
  const hush = smooth((P.speed - K.calm) / (K.fast - K.calm)) * (P.back ? 1 - P.settle : 1);
  P.hush += (hush - P.hush) * ease(dt, hush > P.hush ? 25 : 12);
  if (P.hush < 0.01 && hush === 0) P.hush = 0;
  return P;
}

// The edge a cue waits at. `home` is the man's bearing off the view the
// turn ends on and `left` how far the head is from there, both + to the
// left. `ends` is the edge he is expected past at home, or 0. If the way
// home brings him across the middle of the view, the cue is on the side he
// will come in from. Otherwise it is where he ends up.
export function cueSide(home, left, ends = 0) {
  const way = left > 0 ? 1 : -1; // the edge the head turns toward
  if (Math.abs(left) > 1e-6) {
    // How far along the way home he first crosses the middle.
    let to = way * (left - home);
    to -= Math.floor(to / TAU) * TAU;
    if (to > 0 && to < Math.abs(left)) return way;
  }
  return ends || sideOf(wrap(home));
}

// How far off home the head will be `u` of the way through what is left.
function leftThen(P, u) {
  const F = P.plan;
  if (!F || P.cut) return P.left * (1 - u);
  return leftAt(F, P.t + u * P.eta) + (P.left - leftAt(F, P.t)) * (1 - u);
}
// Seconds a man at bearing `home`, moving to `goal`, stays within `half`
// of the middle from now on. Infinity when he is still there at the end.
function stays(P, home, goal, half) {
  const drift = wrap(goal - home), T = Math.max(P.eta, 0.05);
  const n = Math.min(24, Math.ceil(T / 0.05));
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    if (Math.abs(wrap(home + drift * u - leftThen(P, u))) > half) return u * T;
  }
  return Infinity;
}
// Seconds he will spend well inside the view on the way home.
function passing(P, home, goal, half) {
  const drift = wrap(goal - home), T = Math.max(P.eta, 0.05);
  const n = Math.min(30, Math.ceil(T / 0.05));
  let sum = 0;
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    if (P.plan && !P.cut && P.t + u * T < P.plan.backAt) continue;
    if (Math.abs(wrap(home + drift * u - leftThen(P, u))) < half * 0.7) sum += T / n;
  }
  return sum;
}

// About how many seconds until board `B` lets in man `m`, whom it holds at
// an edge. `a` is his bearing off the middle, `rate` how fast that closes
// (radians a second) and `focal` the lens in pixels.
export function letsIn(B, m, a, rate, yards, focal) {
  const f = B.f, inset = f.touch ? Math.max(0, (f.clear ? f.clear.left : 0) - 6) + 15 : 0;
  if (yards < EDGE.close) return Infinity;
  const to = (depth) => {
    const lim = Math.min(Math.atan(Math.max(0, f.w / 2 - inset - depth) / focal), f.touch ? Math.PI / 2 : EDGE.coneBack);
    return a <= lim ? 0 : rate > 0.05 ? (a - lim) / rate : Infinity;
  };
  const t = Math.min(Math.max(to(EDGE.back), EDGE.rest - m.held), to(EDGE.sure));
  if (f.touch || yards >= EDGE.near) return t;
  return Math.min(t + Math.max(0, EDGE.enter - m.enter), Math.max(t, to(EDGE.deep * B.k)));
}

// `page`: { view, tags, frame, still, app, input, els, root, canvas, thumbs, chips, holding }.
// `make` builds the model the turn is foreseen with.
export function createTurnTags(page) {
  const { view, tags, frame, still } = page;
  const drawnCam = {}, cam = {};
  let host = null, of = null, B = null, U = null, lens = null, pic = null, held = null, plain = null;
  let P = createPhase();
  let after = null; // { t, men }: tags kept in view a moment past the end
  const men = new Map();
  const out = [];
  const cols = [new Map(), new Map()]; // id -> row kept for him on that side
  const scratch = createTagLayout();
  const slots = [];
  let promptWas = -1;
  const touched = new Set();
  const T = {
    on: false, after: false, k: 1, touch: false, unseen: [], drawn: out, marks: [], trail: [], clicks: "unseen", thumbs: "unseen", prompt: null,
    itemOf: (id, drawn) => (drawn ? out : T.unseen).find((t) => t.id === id) || null,
    lit: new Map(),
    light(id, on) {
      T.lit.set(id, on);
      const d = men.get(id);
      if (!d || !out.includes(d)) return;
      d.on = on;
      dress(d);
      if (d.rec) d.rec.e.classList.toggle("on", on);
    },
  };
  const I = createTurnInput(page, T);
  const screen = (x, y, z) => lens.screen(x, y, z);
  const seen = (x, y, z) => pic.screen(x, y, z);

  function begin(h) {
    done();
    host = h;
    of = h.play;
    B = tags.board;
    U = Object.assign(createBoard(), B);
    tags.board = U;
    P = createPhase(foresee(h.play, page.make || createModel, !!(h.i && h.i.byHand), h.i));
    men.clear();
    cols[0].clear(); cols[1].clear();
    out.length = 0;
    T.unseen = []; T.marks = []; T.trail = []; T.prompt = null;
    T.clicks = T.thumbs = "unseen";
    promptWas = -1;
    I.reset();
    T.on = true;
    frame.turn = api;
  }

  function end(keep = false) {
    done();
    if (!T.on) return;
    const kept = keep === true && P.locked ? out.filter((d) => d.mode === "own" && !d.side && d.kind === "chip" && !d.hold && d.frame === U.frame && (d.m.side || (d.ahead && Math.hypot(d.cx - d.m.cx, d.cy - d.m.cy) > 1.5))) : [];
    release();
    T.on = false;
    Object.assign(B, U);
    tags.board = B;
    frame.turn = null;
    for (const r of touched) {
      const s = r.e.style;
      s.opacity = s.transition = s.pointerEvents = "";
      if (r.line) r.line.style.opacity = "";
      r.dim = "";
      r.inert = false;
      const m = B.men.get(r.turnId);
      if (m) r.hop = m.hop || 0;
    }
    touched.clear();
    host = of = lens = null;
    if (kept.length) {
      after = { t: 0, men: new Map(kept.map((d) => [d.id, d])), of: B.of, key: B.key };
      T.after = true;
      T.clicks = T.thumbs = "drawn";
      T.lit.clear();
      frame.turn = api;
    }
  }

  function done() {
    if (!after) return;
    after = null;
    T.after = false;
    frame.turn = null;
    for (const r of touched) {
      r.e.style.pointerEvents = ""; r.inert = false;
      const m = B.men.get(r.turnId);
      if (m) r.hop = m.hop || 0;
    }
    touched.clear();
  }

  function release() {
    if (!held) return;
    for (const k of KEYS) held[k] = drawnCam[k];
    frame.screen = plain;
    held = null;
  }

  // ------------------------------------------------------------ drawn tags

  function manOf(m) {
    let d = men.get(m.id);
    if (!d) {
      d = { ...m, dim: null, m, known: false, since: 9, crossT: 0, ox: 0, oy: 0, push: 0, hop: m.hop || 0, uhop: m.hop || 0, home: 0, goal: 0, ends: m.side, off: 0, rate: 0, early: false, ahead: false, judged: false, led: false, rec: null, pinned: false, mode: "" };
      men.set(m.id, d);
    }
    d.m = m;
    return d;
  }

  function dress(d) {
    const m = d.m;
    if (m.kind === "chip") {
      d.w = chipWidth(U.z, m.label, m.readTag, !!d.side) * U.k;
      d.cls = chipClass(d);
      // The lit man stays lit at an edge too, unless he waits there at home.
      d.cue = !!d.side && !T.touch && !(d.on && P.away && !P.locked && !m.side);
    } else if (m.kind === "thrown") {
      d.cls = m.cls.replace(/ edge (left|right)/, "") + (d.side ? (d.side < 0 ? " edge left" : " edge right") : "");
    }
  }

  function mirror(d) {
    const m = d.m;
    d.side = m.side; d.x = m.x; d.y = m.y; d.cx = m.cx; d.cy = m.cy; d.gx = m.gx; d.gy = m.gy;
    d.w = m.w; d.cls = m.cls; d.cue = m.cue; d.far = m.far; d.pt = m.pt;
    d.push = d.aside = 0;
    const L = U.L.tags.get(m.id);
    d.ox = L && !m.side ? m.cx - L.hx : 0;
    d.oy = L && !m.side ? m.cy - L.hy : 0;
    d.mode = "mirror";
  }

  function copy(d) {
    const m = d.m;
    d.kind = m.kind; d.label = m.label; d.readTag = m.readTag; d.color = m.color; d.text = m.text; d.word = m.word;
    d.h = m.h; d.w = m.w; d.lift = m.lift; d.hold = m.hold; d.lob = m.lob; d.on = m.on; d.far = m.far;
    d.tucked = m.tucked; d.sky = false; d.cls = m.cls; d.cue = m.cue; d.glide = m.glide;
  }

  // Radians a second he is coming toward the middle at home.
  function closes(d, dt) {
    const a = Math.abs(d.home);
    if (!d.known) d.rate = 0;
    else if (dt > 0) d.rate += ((d.off - a) / dt - d.rate) * ease(dt, 10);
    d.off = a;
  }

  // Which edge a drawn man is past, or 0.
  function sideFor(d, at, pt, half, halfHome, dt) {
    const m = d.m, f = U.f;
    const prev = d.known ? d.side : m.side;
    const inset = f.touch ? Math.max(0, (f.clear ? f.clear.left : 0) - 6) + 15 : 0;
    const depthOf = (q) => (q ? Math.min(q.x - inset, f.w - inset - q.x) : -1e9);
    const depth = depthOf(pt);
    const tall = pt ? Math.min(pt.y, f.h - pt.y) : -1e9;
    const rel = wrap(d.home - P.left), a = Math.abs(rel);
    const cone = f.touch ? Math.PI / 2 : EDGE.cone;
    const yards = Math.hypot(at.head[0] - drawnCam.x, at.head[1] - drawnCam.y);
    // One the unseen board lets in about when the head stops stays in view.
    const early = d.early;
    d.early = false;
    if (!prev && m.side && m.kind === "chip" && !m.hold && P.back && P.eta < 0.6 && depth > -f.w * 0.3 && tall >= -0.1 * f.h) {
      const wait = letsIn(U, m, Math.abs(d.home), d.rate, yards, (f.h / 2) / tanOf(cam.fov));
      if (wait < P.eta + K.grace * (early ? 1.8 : 1)) { d.early = d.ahead = true; return 0; }
    }
    if (P.locked) return m.side;
    const inNow = depth >= EDGE.out && tall >= -EDGE.over * f.h && a <= cone + 0.04;

    // Where he is expected to be as the head gets home.
    const lim = halfHome * (f.touch ? 0.86 : 0.94);
    const g = Math.abs(d.goal);
    const pad = !d.judged ? 0 : d.ends ? -0.08 * halfHome : 0.1 * halfHome;
    d.judged = true;
    d.ends = g < lim + pad ? 0 : g > EDGE.behind && m.side ? m.side : sideOf(d.goal);
    const near = P.back && (P.far < K.settle * P.size || P.eta < 0.3);
    // Whether the unseen board holds him at an edge only for a moment.
    const soon = !!m.side && ((!d.ends && P.eta > 0.05) || (depthOf(m.pt) >= EDGE.back * 0.6 && Math.abs(d.home) <= cone - 0.04 && yards >= EDGE.close));
    const ends = near ? (soon && !d.ends ? 0 : m.side) : d.ends;

    if (P.back && P.far < K.agree * P.size) {
      if (!m.side) return !prev || (depth >= EDGE.out && tall >= 0) || P.far < K.lock * 2 ? 0 : prev;
      if (!prev && inNow && soon) return 0;
      if (prev && prev !== m.side && inNow && depth > K.enter) return 0;
      return m.side;
    }
    // Just off home the unseen board's own judgment holds.
    if (!P.back && P.gone < 8 * DEG) {
      if (!m.side || Math.abs(Math.abs(d.home) - half) < 10 * DEG) return m.side || inNow ? m.side : sideOf(rel);
      return inNow && !prev ? 0 : m.side;
    }

    const way = P.left > 0 ? 1 : -1;
    // On the way out, judge from the furthest the head goes.
    const from = !P.back && !P.round && P.plan ? leftAt(P.plan, P.plan.peakAt) : P.left;
    let want = cueSide(d.goal, from, ends);
    if (!ends && Math.abs(P.left) > 1e-6) want = way;
    // On a small turn a man expected only just inside keeps his own side.
    const own = m.side || sideOf(d.home);
    if (!ends && !P.round && P.peak < 60 * DEG && own !== way && g > halfHome * (d.led ? 0.9 : 0.75)) want = own;
    if (!P.round && g > 2 && ends) want = ends; // well behind him at home
    // How far the head has yet to turn home before he is in the middle.
    const ahead = P.round ? -way * (d.home - P.left) : -way * rel;
    if (ends && ends !== way) {
      if (d.led) want = P.back && ahead < half * 0.5 ? ends : way;
      // Worth crossing over for only if he will be seen on the way by.
      else if (want === way && (P.cut || (P.back && ahead < half) || passing(P, d.home, d.goal, half) < K.passFor)) want = ends;
    }
    if (P.round && P.gone < K.round) want = prev || sideOf(rel);

    // On the way out, one the head is about to reach waits where he is.
    const meets = () => {
      if (P.back || !P.plan || P.cut || sideOf(rel) !== prev) return false;
      for (let u = 0.05; u <= 0.4; u += 0.05) {
        const then = wrap(d.home + wrap(d.goal - d.home) * (u / Math.max(P.eta, 0.4)) - leftAt(P.plan, P.t + u));
        if (Math.abs(then) < half * 0.6) return true;
      }
      return false;
    };
    const steady = (side) => {
      if (prev && side && side !== prev && meets()) { d.crossT = 0; return prev; }
      if (prev && side && side !== prev) {
        d.crossT += dt;
        if (d.crossT < (P.cut ? 0 : K.cross)) return prev;
      }
      d.crossT = 0;
      if (side === way && ends !== way && !(P.round && P.gone < K.round)) d.led = true;
      return side;
    };

    let show;
    if (!prev) {
      show = inNow;
      // One who ends past the edge goes there a little early.
      if (show && P.back && ends && ends !== way && a > half * 0.85 && ahead < 0 && d.since > K.again) show = false;
    } else if (yards < EDGE.close || tall < 0) show = false;
    else {
      const secs = stays(P, d.home, d.goal, half);
      if (secs === Infinity && !ends) show = depth >= Math.min(d.since < K.again ? 70 : K.enter, f.w * (d.since < K.again ? 0.15 : 0.08)) && a <= cone - 0.03;
      else {
        // Only passing through: shown when there is time to read him.
        const need = P.back || P.round ? K.passFor : K.passFor * 1.3;
        show = depth >= Math.max(K.enter, f.w * K.pass) && tall >= 16 && a <= cone - 0.1 && secs > need && d.since >= K.again && !(P.cut && ends);
      }
    }
    return steady(show ? 0 : want);
  }

  const hits = (x, y, w, h, u, g) => Math.abs(x - u.cx) < (w + u.w) / 2 + g && Math.abs(y - u.cy) < (h + u.h) / 2 + g;
  const underHud = (x, y, w, h) => {
    const L = U.L;
    for (let i = 0; i < L.hud; i++) {
      const q = L.taken[i];
      if (x + w / 2 > q.l && x - w / 2 < q.r && y + h / 2 > q.t && y - h / 2 < q.b) return true;
    }
    return false;
  };
  const slot = (d, side, row) => ({ id: d.id, x: 0, y: 0, w: d.kind === "chip" ? chipWidth(U.z, d.label, d.readTag, true) * U.k : d.w, h: d.h, lift: d.lift, side, row, near: row, hold: false, glide: false, cx: 0, cy: 0 });
  // Those the way home brings in first wait lowest.
  const along = (d, side) => { const to = -side * (d.goal - P.left); return to - Math.floor(to / TAU) * TAU; };

  // Each man's row in a column of cues, kept through the turn.
  function rowsFor(side, list) {
    const c = side < 0 ? 0 : 1, col = cols[c], rows = U.rows[c];
    const taken = new Set(rows.values());
    for (const [id, r] of rows) col.set(id, r);
    for (const [id, r] of col) if (!rows.has(id)) { if (taken.has(r)) col.delete(id); else taken.add(r); }
    const fresh = list.filter((d) => !col.has(d.id)).sort((p, q) => along(p, side) - along(q, side));
    for (const d of fresh) {
      let r = 0;
      while (taken.has(r)) r++;
      col.set(d.id, r); taken.add(r);
    }
    return col;
  }

  // Places for the men drawn past an edge.
  function columns() {
    const f = U.f;
    const list = out.filter((d) => d.kind === "chip" || d.kind === "thrown");
    const at = list.filter((d) => d.side && d.mode === "own");
    if (!at.length) return;
    slots.length = 0;
    if (!f.touch) {
      let n = Math.max(5, U.opts.rows || 0);
      for (const side of [-1, 1]) {
        if (!at.some((d) => d.side === side)) continue;
        const col = rowsFor(side, list);
        for (const d of at) if (d.side === side) { slots.push(slot(d, side, col.get(d.id))); n = Math.max(n, col.get(d.id) + 1); }
      }
      layoutTags(scratch, slots, U.box, f.avoid, Infinity, { ...U.opts, rows: n });
      for (const it of slots) {
        const d = men.get(it.id), m = d.m;
        const home = m.side === d.side && n === U.opts.rows;
        d.tx = home ? m.cx : it.cx; d.ty = home ? m.cy : it.cy;
      }
      return;
    }
    // Under a thumb a column closes up as men leave it. Here each keeps
    // the place he came to, and all move to their places at home at once.
    const pitch = (U.z.h + Math.max(U.z.gap, U.z.edgeGap)) * U.k;
    for (const side of [-1, 1]) {
      const here = list.filter((d) => d.side === side);
      if (!here.length) continue;
      const probe = list.map((d, i) => slot(d, side, i));
      layoutTags(scratch, probe, U.box, f.avoid, Infinity, U.opts);
      const ys = probe.map((it) => it.cy);
      const xOf = (d) => (side < 0 ? U.box.left + d.w / 2 : U.box.right - d.w / 2);
      const used = [];
      const free = (y) => used.every((v) => Math.abs(v - y) > pitch - 1);
      const all = here.every((d) => d.m.side === side) && list.every((d) => d.m.side !== side || d.side === side);
      const home = P.locked || (all && P.back && P.settle > 0.35);
      const todo = [];
      for (const d of here) {
        if (d.mode !== "own") { used.push(d.cy); continue; }
        d.tx = xOf(d);
        if (home) { d.tx = d.m.cx; d.ty = d.m.cy; continue; }
        const kept = d.known && d.was.side === side ? (d.was.mode === "own" ? d.ty : d.m.gy) : null;
        if (kept !== null && free(kept) && !underHud(d.tx, kept, d.w, d.h)) { d.ty = kept; used.push(kept); } else todo.push(d);
      }
      todo.sort((p, q) => (q.m.side === side) - (p.m.side === side) || along(p, side) - along(q, side));
      // Newcomers line up with those already there, however the column's
      // level has drifted since.
      const fits = (c, d) => c > U.box.top + d.h / 2 && c < U.box.bottom - d.h / 2;
      const lined = (d, ok) => {
        const tries = [];
        for (const v of used) for (const c of [v - pitch, v + pitch]) if (fits(c, d) && free(c) && ok(c)) tries.push(c);
        const off = (c) => Math.min(...ys.map((y) => Math.abs(y - c)));
        return tries.sort((p, q) => off(p) - off(q))[0];
      };
      let full = false;
      for (const d of todo) {
        const clear = (c) => !underHud(d.tx, c, d.w, d.h);
        let y = d.m.side === side && free(d.m.gy) ? d.m.gy : used.length ? lined(d, clear) : undefined;
        if (y === undefined) y = ys.find(free);
        if (y === undefined) y = lined(d, () => true);
        if (y === undefined) { full = true; break; }
        d.ty = y; used.push(y);
      }
      // No room left between them: the column is stacked afresh.
      if (full) {
        const rank = (d) => (todo.includes(d) ? 1e9 : d.ty);
        const order = here.filter((d) => d.mode === "own").sort((p, q) => rank(p) - rank(q));
        const at = [...ys].sort((p, q) => p - q);
        order.forEach((d, i) => { d.ty = at[i]; });
      }
    }
  }

  // Just past the end: the board as it is, but for the men kept in view.
  function carry(items, each) {
    U = B;
    const f = B.f, dt = B.dt, box = B.box, k = B.k, row = (B.z.h + B.z.gap) * k;
    // (tags.js still has this hook for the rest of the frame, so the marks
    // are handed on here even on the frame it lets go.)
    for (const m of items) if (m.kind === "chip" && !m.cue && !m.tucked) each(m, page.els.get(m.id) || I.elFor(m.id, false));
    T.prompt = B.prompt;
    if (!(dt <= LAYOUT.cut) || B.of !== after.of || B.key !== after.key || f.sky) { done(); return items; }
    after.t += dt;
    const placed = items.filter((m) => !after.men.has(m.id));
    for (const [id, d] of after.men) {
      const m = items.find((t) => t.id === id);
      const drop = () => { after.men.delete(id); if (m) placed.push(m); };
      if (!m || m.kind !== "chip" || !m.at || !m.at.head || !m.pt || m.tucked || (m.hold && !I.onDrawnHold(f.hold))) { drop(); continue; }
      d.m = m;
      d.known = true;
      copy(d);
      d.at = m.at; d.pt = m.pt; d.x = m.x; d.y = m.y;
      d.home = angleDiff(f.cam.yaw, Math.atan2(m.at.head[1] - f.cam.y, m.at.head[0] - f.cam.x));
      closes(d, dt);
      d.side = 0; d.far = !m.side && m.far;
      dress(d);
      const hw = d.w / 2, hh = d.h / 2;
      const cx = (v) => clamp(v, box.left + hw, Math.max(box.left + hw, box.right - hw));
      const cy = (v) => clamp(v, box.top + hh, Math.max(box.top + hh, box.bottom - hh));
      const hx = cx(m.x), hy = cy(m.y - d.lift - hh);
      let ox = d.aside || 0, oy = d.push;
      if (m.side) {
        const wait = letsIn(B, m, d.off, d.rate, Math.hypot(m.at.head[0] - f.cam.x, m.at.head[1] - f.cam.y), (f.h / 2) / tanOf(f.cam.fov));
        // He isn't coming after all.
        if (!m.hold && (after.t > K.grace * 2 || after.t + wait > K.grace * 2.4)) { drop(); continue; }
        const blocked = (p, q) => placed.some((u) => !u.tucked && hits(cx(hx + q), cy(hy + p), d.w, d.h, u, 0));
        if (!m.hold && blocked(oy, ox)) {
          const p = [0, -1, 1, -2, 2, -3].map((n) => n * row).find((p) => !blocked(p, 0));
          if (p === undefined) { drop(); continue; }
          d.ox = d.aside = ox = 0; d.oy = d.push = oy = p;
          if (T.touch) d.hop++;
        }
      } else {
        ox = m.cx - hx; oy = m.cy - hy;
        const dist = Math.hypot(ox - d.ox, oy - d.oy);
        if (dist < 1.5 || after.t > K.grace * 4) { drop(); continue; }
        if (T.touch && dist > 110 * k && !m.hold) { d.ox = ox; d.oy = oy; d.hop++; }
      }
      const ex = ox - d.ox, ey = oy - d.oy, dist = Math.hypot(ex, ey);
      if (dist > 0) {
        const by = Math.min(dist, Math.max(dist * ease(dt, 14), 120 * k * dt));
        d.ox += (ex / dist) * by; d.oy += (ey / dist) * by;
      }
      d.cx = cx(hx + d.ox); d.cy = cy(hy + d.oy);
      d.gx = hx + ox; d.gy = hy + oy;
      placed.push(d);
    }
    if (!after.men.size) { done(); return items; }
    out.length = 0;
    T.marks = [];
    for (const m of items) {
      const d = after.men.get(m.id) || m;
      out.push(d);
      if (d.kind === "chip" && !d.cue && !d.tucked) T.marks.push({ id: d.id, label: d.label, x: d.cx, y: d.cy, el: I.elFor(d.id, true), body: !d.side && d.at ? bodyOf(d.at, f.screen) : null });
    }
    T.trail.push({ at: f.now, marks: T.marks.map((t) => ({ id: t.id, x: t.x, y: t.y })) });
    while (T.trail.length > 1 && T.trail[1].at < f.now - 400) T.trail.shift();
    return out;
  }

  function draw(board, items, each) {
    if (after) return carry(items, each);
    for (const m of items) if (m.kind === "chip" && !m.cue && !m.tucked) each(m, I.elFor(m.id, false));
    T.unseen = items;
    T.lit.clear();
    T.k = U.k;
    const f = U.f;
    T.touch = !!f.touch;
    const dt = U.dt > LAYOUT.cut ? 0 : U.dt;
    const fresh = !(U.dt <= LAYOUT.cut);
    stepPhase(P, host, dt);
    const box = U.box, k = U.k;
    const half = Math.min(Math.atan(tanOf(drawnCam.fov) * (f.w / f.h)), f.touch ? 9 : EDGE.cone);
    const halfHome = Math.min(Math.atan(tanOf(cam.fov) * (f.w / f.h)), f.touch ? 9 : EDGE.cone);
    out.length = 0;
    for (const m of items) {
      const d = manOf(m);
      d.was = { side: d.side, cx: d.cx, cy: d.cy, kind: d.kind, mode: d.mode };
      d.known = d.frame === U.frame - 1 && !fresh;
      d.frame = U.frame;
      copy(d);
      const hopped = (m.hop || 0) > d.uhop;
      d.uhop = m.hop || 0;
      d.uhopped = hopped;
      out.push(d);
      const at = (m.kind === "chip" || m.kind === "thrown") && f.players ? f.players.get(m.id) : null;
      d.at = at || null;
      d.pinned = !!m.hold && !I.onDrawnHold(f.hold);
      if (!at || !at.head || !P.away || d.pinned) {
        mirror(d);
        if (hopped) d.hop++;
        continue;
      }
      d.home = angleDiff(cam.yaw, Math.atan2(at.head[1] - cam.y, at.head[0] - cam.x));
      closes(d, dt);
      d.goal = foreseeMan(f.s, f.s && f.s.byId ? f.s.byId[m.id] : null, at, cam, P.eta);
      d.since += dt;
      d.pt = seen(at.head[0], at.head[1], at.head[2]);
      let side = sideFor(d, at, d.pt, half, halfHome, dt);
      if (!side && !d.pt) side = m.side || sideOf(wrap(d.home - P.left));
      if (side !== d.was.side) d.since = 0;
      if (side || m.hold) d.ahead = false;
      d.side = side;
      d.far = !side && !m.side && m.far;
      d.x = d.pt ? d.pt.x : 0;
      d.y = d.pt ? d.pt.y : 0;
      d.mode = "own";
      dress(d);
    }

    columns();
    const placed = [];
    for (const d of out) {
      if (d.mode !== "own") { placed.push(d); continue; }
      if (!d.side) continue;
      d.push = d.aside = 0;
      move(d, d.tx, d.ty, 0, 0, dt);
      placed.push(d);
    }
    // In view, in the order the unseen board gives way.
    const seq = (d) => { const L = U.L.tags.get(d.id); return (d.m.side ? 1e6 : 0) + (L ? L.seq || 0 : 0); };
    const free = out.filter((d) => d.mode === "own" && !d.side).sort((p, q) => seq(p) - seq(q));
    const gap = U.z.gap * k;
    for (const d of free) {
      const m = d.m, L = U.L.tags.get(d.id);
      const hw = d.w / 2, hh = d.h / 2;
      const cx = (v) => clamp(v, box.left + hw, Math.max(box.left + hw, box.right - hw));
      const cy = (v) => clamp(v, box.top + hh, Math.max(box.top + hh, box.bottom - hh));
      const hx = cx(d.x), hy = cy(d.y - d.lift - hh);
      const loose = 1 - P.settle;
      let ox = 0, oy = 0;
      if (!m.side && L) {
        ox = m.cx - L.hx; oy = m.cy - L.hy;
        // Far from home a tag pushed well aside at home keeps nearer its man.
        ox = lerp(ox, clamp(ox, -d.w, d.w), loose);
        oy = lerp(oy, clamp(oy, -3 * (d.h + gap), d.h), loose);
      }
      let push = 0, aside = 0;
      const gives = !P.locked || !!m.side; // (one let in early still gives way)
      if (gives) {
        const g = gap * 0.5;
        const blocked = (p, q = 0, hud = loose > 0.5) => {
          const x = cx(hx + ox + q), y = cy(hy + oy + p);
          return placed.some((u) => !u.tucked && hits(x, y, d.w, d.h, u, g)) || (hud && underHud(x, y, d.w, d.h));
        };
        const row = d.h + gap;
        const was = d.known && !d.was.side;
        const keep = was ? d.push : 0, kept = was ? d.aside || 0 : 0;
        if ((keep || kept) && !blocked(keep, kept) && blocked(keep * 0.4, kept * 0.4)) { push = keep; aside = kept; }
        else if (blocked(0)) {
          const y0 = hy + oy, x0 = hx + ox;
          // The nearest clear place above or below, up preferred.
          const find = (hud) => {
            const tries = [];
            for (const u of placed) if (!u.tucked) tries.push(u.cy - u.h / 2 - hh - gap - y0, u.cy + u.h / 2 + hh + gap - y0);
            for (const n of [-1, -2, -3, 1, -4, 2]) tries.push(n * row);
            const cost = (p) => (p < 0 ? -p : p * 1.6);
            tries.sort((p, q) => cost(p) - cost(q));
            return tries.find((p) => y0 + p >= box.top + hh - 1 && y0 + p <= box.bottom - hh + 1 && !blocked(p, 0, hud));
          };
          let p = find(loose > 0.5);
          if (p === undefined && blocked(0, 0, false)) {
            p = find(false);
            if (p === undefined) {
              // No room in that column: beside it.
              const tries = [];
              for (const u of placed) if (!u.tucked) tries.push(u.cx - u.w / 2 - hw - gap - x0, u.cx + u.w / 2 + hw + gap - x0);
              tries.sort((m1, m2) => Math.abs(m1) - Math.abs(m2));
              aside = tries.find((q) => x0 + q >= box.left + hw - 1 && x0 + q <= box.right - hw + 1 && !blocked(0, q, false)) || 0;
            }
          }
          push = p || 0;
        }
      }
      d.push = push;
      d.aside = aside;
      move(d, hx, hy, ox + aside, oy + push, dt, cx, cy);
      // No two tags are drawn over each other while one gives way.
      if (gives && !d.hold && (f.touch || push || aside) && placed.some((u) => !u.tucked && hits(d.cx, d.cy, d.w, d.h, u, f.touch ? 0 : -6))) {
        d.ox = ox + aside; d.oy = oy + push;
        d.cx = cx(hx + d.ox); d.cy = cy(hy + d.oy);
        if (d.known && f.touch) d.hop++;
      }
      placed.push(d);
    }

    // Who has presses now.
    if (P.back && !P.took) {
      const agree = out.every((d) => d.side === d.m.side);
      if (P.locked || (agree && (P.far < K.takeSure || (P.far < K.take * Math.max(0.6, P.size) && P.speed < K.takeSlow)))) P.took = true;
    }
    const small = of.stance === "gun" || of.level === "reduced" || (!!P.plan && !P.plan.end && P.peak <= K.small);
    T.clicks = P.took || (small && P.away) ? "drawn" : P.away ? "first" : "unseen";
    const glance = !!P.plan && !P.plan.end && P.peak <= K.glance;
    // A tap ignored is a throw lost, so thumbs have the drawn tags back as
    // soon as the field is in view again.
    const reach = P.round ? K.thumbTake : Math.min(K.thumbTake, P.peak * K.thumbShare);
    if (P.back && P.far < reach) P.taps = true;
    T.thumbs = P.took || P.taps || (glance && P.away) ? "drawn" : !P.back && P.gone < K.thumbLeave && P.tilt < K.thumbLeave ? "unseen" : "none";
    T.marks = [];
    if (T.thumbs === "drawn" || (!T.touch && T.clicks !== "unseen") || f.hold || (T.touch && P.back && P.far < reach * 1.5)) {
      for (const d of out) {
        if (d.kind !== "chip" || d.cue || d.tucked || (d.side && !T.touch && T.clicks === "first")) continue;
        T.marks.push({ id: d.id, label: d.label, x: d.cx, y: d.cy, el: I.elFor(d.id, true), body: !d.side && d.at ? bodyOf(d.at, seen) : null });
      }
      // (Where they were just before counts too, as it does for any moving tag.)
      if (T.touch || f.hold) T.trail.push({ at: f.now, marks: T.marks.map((t) => ({ id: t.id, x: t.x, y: t.y })) });
      while (T.trail.length > 1 && T.trail[1].at < f.now - 400) T.trail.shift();
    }

    T.prompt = U.prompt;
    const h = U.prompt && out.find((d) => d.hold && d.mode === "own");
    if (h) {
      const p = U.prompt;
      const spot = besideTag(U.L, { ...h, gx: h.m.gx, gy: h.m.gy }, p.w, p.h, box, (U.z.gap + 2) * k, promptWas < 0 ? U.promptWas : promptWas);
      promptWas = spot.i;
      T.prompt = P.locked ? p : { ...p, cx: spot.x, cy: spot.y };
    }
    return out;
  }

  // Puts a tag at anchor + offset, easing the offset.
  function move(d, ax, ay, ox, oy, dt, cx = (v) => v, cy = (v) => v) {
    const w = d.was, m = d.m, k = U.k;
    const same = d.known && w.side === d.side;
    const glides = d.kind === "thrown" || T.touch;
    if (!d.known) { d.ox = ox; d.oy = oy; }
    else if (!same || w.mode !== "own" || w.kind !== d.kind || d.side) {
      const fx = w.cx - ax, fy = w.cy - ay;
      const dist = Math.hypot(fx - ox, fy - oy);
      if (same || (glides && dist < (T.touch ? 48 : 600) && !(w.side && d.side))) { d.ox = fx; d.oy = fy; }
      else { d.ox = ox; d.oy = oy; if (T.touch) d.hop++; }
    } else if (d.uhopped && P.settle > 0.5) { d.ox = ox; d.oy = oy; d.hop++; }
    // Once locked, whatever the unseen board moves its tag by is followed
    // at once, and only what was left over eases away.
    // (One let in early eases onto the place the board gives him.)
    const tight = P.locked && !d.ahead;
    if (tight && same && w.mode === "own" && d.gx0 !== undefined) { d.ox += ox - d.gx0; d.oy += oy - d.gy0; }
    d.gx0 = ox; d.gy0 = oy;
    const ex = ox - d.ox, ey = oy - d.oy;
    const dist = Math.hypot(ex, ey);
    if (d.ahead && !m.side && dist < 1) d.ahead = false;
    if (dist > 0) {
      if (T.touch && dist > (d.side ? 30 : 110) * k && !d.hold) { d.ox = ox; d.oy = oy; d.hop++; }
      else {
        const rate = tight ? 30 : d.side ? 14 : 18;
        let by = Math.min(dist, Math.max(dist * ease(dt, rate), 80 * k * dt));
        if (!tight) by = Math.min(by, 1000 * k * dt);
        // Whatever is left goes before the head stops.
        else by = P.due <= 0.04 || P.tight >= 1 || (!P.plan && P.far < 0.4 * DEG) ? dist : Math.max(by, dist * clamp(dt / Math.max(dt, Math.min(P.due - 0.02, 0.08, 0.1 * (1 - P.tight) + dt)), 0, 1));
        d.ox += (ex / dist) * by; d.oy += (ey / dist) * by;
      }
    }
    d.cx = cx(ax + d.ox); d.cy = cy(ay + d.oy);
    if (tight && d.side === m.side && Math.abs(d.ox - ox) + Math.abs(d.oy - oy) < 0.01 && (d.side || Math.hypot(d.cx - m.cx, d.cy - m.cy) < 3)) { d.cx = m.cx; d.cy = m.cy; }
    d.gx = ax + ox; d.gy = ay + oy;
  }

  // After tags.js has drawn one.
  function drew(d, r) {
    if (!T.on) {
      // The pointer passes through a tag the board hasn't let in yet.
      const inert = !!d.m && !!d.m.side && !d.hold && !T.touch;
      if (d.m) { r.turnId = d.id; touched.add(r); }
      if (inert !== !!r.inert) { r.inert = inert; r.e.style.pointerEvents = inert ? "none" : ""; }
      return;
    }
    d.rec = r;
    r.turnId = d.id;
    const low = d.hold ? 1 : d.on ? K.quietLit : d.side ? K.quietCue : K.quiet;
    const o = d.tucked || !P.hush || low === 1 ? "" : (Math.round((d.far ? 0.6 : 1) * lerp(1, low, P.hush) * 50) / 50).toString();
    touched.add(r);
    // A chip that takes no press of its own shows no hover.
    const inert = !d.cue && !d.hold && (T.touch ? T.thumbs : T.clicks) !== "drawn";
    if (inert !== !!r.inert) { r.inert = inert; r.e.style.pointerEvents = inert ? "none" : ""; }
    if (o === (r.dim || "") && (!o || r.dimLine === r.line)) return;
    r.dim = o;
    r.dimLine = r.line;
    r.e.style.transition = o ? "none" : "";
    r.e.style.opacity = o;
    if (r.line) r.line.style.opacity = o ? String(o * (d.on ? 1 : d.far ? 0.75 : 0.8)) : "";
  }

  const api = {
    get on() { return T.on; },
    // Whether presses come through here: through the turn and just past it.
    get takes() { return T.on || T.after; },
    get phase() { return P; },
    get state() { return T; },
    get prompt() { return T.prompt; },
    // Before the marks are placed: `c` becomes the camera without the turn.
    hold(c, picture, live) {
      const h = live ? turnHost(view) : null;
      if (!h && !T.on) { if (after && (!live || view.mode === "sky")) done(); return; }
      if (T.on && (!h || h.play !== of)) end(!h && live && view.mode !== "sky");
      if (!h) return;
      if (!T.on) begin(h);
      pic = picture;
      for (const k of KEYS) drawnCam[k] = c[k];
      cameraOf(view, 0, cam, picture.size.w / picture.size.h, "unturned");
      lens = picture.instead(cam, drawnCam);
      still.laidFrom(cam);
      for (const k of KEYS) c[k] = cam[k];
      held = c;
      // (Still its own when placing the last frame's marks threw.)
      if (frame.screen !== screen) plain = frame.screen;
      frame.screen = screen;
    },
    release,
    end,
    draw,
    drew,
    under: I.under,
    held: I.held,
    press: I.press,
  };
  return api;
}
