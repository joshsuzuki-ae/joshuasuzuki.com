// The huddle and the break to the line. The game draws the offense on its
// huddle spots and slides each man to his place (placeHuddle in either
// main.js). This stands them round the caller, sends them off with a clap
// and has them wait on their feet at the line until the stance takes over.
import { clamp, ramp, damp, wrap, dice } from "./kin.js";
import { MOVES } from "./moves.js";
import { SETS, choose, isBig, idSeed } from "./cast.js";
import { ledBy, flanks, settleOf, leadHuddle, ledFace } from "./huddle-led.js";
import { actorOf, clearActor, begin, roll, steerTo, toward, hipsOf, draw } from "./actor.js";

const UP = Math.PI / 2;
// How the games time the break: each man covers his way in this share of it.
const SPAN = 0.72, JOG = 1.6;
const OVER = 2.25; // times his true speed that they report
const ROOM = 1.75; // yards a man keeps from the quarterback's eye on the way
const STRAY = 1.35; // furthest drawn from where the game has him; core cuts at 1.5
const TOP = 10; // yards a second the legs run at most
const SET = 0.4; // seconds into the stance
const NOT = { not: null };

export function createHuddle() {
  return { on: false, of: null, by: new Map(), all: [], off: [], qb: null, seed: 0, T: 0, broke: false, since: 0, k: 0, jog: JOG, known: false, planned: false, next: 0,
    out: -1, cx: 0, cy: 0, qx: 0, qy: 0, scale: 1, eyes: false, fwd: 0, gap: 0, seek: { at: -1, fast: 0, room: 0, lim: 0, best: 0, d2: 0, span: 0, bx: 0, by: 0, hold: 0 } };
}

const sm = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
const unsm = (e) => 0.5 - Math.sin(Math.asin(1 - 2 * clamp(e, 0, 1)) / 3);
const seedFor = (s) => (Math.imul(((s.setup && s.setup.seed) || 0) | 0, 31) ^ Math.imul(Math.round((s.los || 0) * 10), 104729) ^ Math.imul((s.down || 1) * 7 + Math.round(s.togo || 10), 7919)) | 0;

function member(H, it) {
  const p = it.p, h = p.home;
  const c = { id: p.id, side: p.side, pos: p.pos, big: isBig(p.pos), qb: false, seed: (H.seed ^ Math.imul(idSeed(p.id), 2654435761)) | 0,
    x: p.x, y: p.y, x0: p.x, y0: p.y, x1: p.x, y1: p.y, D: 0, dir: UP, face: Number.isFinite(p.facing) ? p.facing : UP, end: p.side === "O" ? UP : -UP,
    ox: 0, oy: 0, shed: 1, ex: 0, ey: 0, bx: 0, by: 0, delay: 0, d2: 0, span: SPAN, hold: 0, mid: 0.5, t0: 0, tT: 0.3, swing: 0, u: 0, u2: 0, moved: false, there: false, lost: false,
    gx: p.x, gy: p.y, vx: 0, vy: 0, depth: 0, lat: 0, nl: 0, nd: 0, back: false, move: null, turn: 1, way: UP, step: false, wait: 0 };
  if (p.side === "O" && h && Number.isFinite(h.x) && Number.isFinite(h.y)) {
    c.x1 = h.x; c.y1 = h.y; c.D = Math.hypot(c.x1 - c.x0, c.y1 - c.y0);
    if (c.D > 1e-3) c.dir = Math.atan2(c.y1 - c.y0, c.x1 - c.x0);
  }
  H.by.set(c.id, c); H.all.push(c);
  return c;
}

// ---- Laying out the huddle.
function gather(H, F) {
  const s = F.play, items = F.items;
  H.by.clear(); H.all.length = 0; H.off.length = 0; H.qb = null;
  H.on = true; H.of = s.offense; H.seed = seedFor(s); H.T = H.since = H.k = 0; H.jog = JOG; H.broke = H.known = H.planned = false; H.out = -1; H.next = 0; H.seek.at = -1; H.fwd = H.gap = 0;
  H.scale = F.scale || 1; H.eyes = !!F.eye; H.led = ledBy(F);
  let going = false, n = 0;
  H.cx = H.cy = 0;
  for (const it of items) {
    const c = member(H, it);
    if (c.side !== "O") continue;
    if ((it.p.vx || it.p.vy) && !H.led) going = true;
    if (s.qb && c.id === s.qb.id) { c.qb = true; H.qb = c; } else { H.off.push(c); H.cx += c.x; H.cy += c.y; n++; }
  }
  if (n) { H.cx /= n; H.cy /= n; } else { H.cx = s.ballX || 26; H.cy = (s.los || 50) - 8; }
  const Q = H.qb;
  H.qx = Q ? Q.x : H.cx; H.qy = Q ? Q.y : H.cy;
  // First seen on the way to the line: where each began is unknown.
  if (going) {
    H.broke = true; H.since = 1;
    for (const c of H.all) if (c.side === "O") { c.lost = true; c.moved = true; }
  } else if (H.led && H.led.t >= 0) {
    H.broke = true; H.since = 1;
  } else if (Q && n) {
    // How far ahead of him the eye sits.
    if (F.eye) H.fwd = clamp(Math.hypot(F.eye[0] - Q.x, F.eye[1] - Q.y), 0, 0.6);
    lay(H, s);
  }

  for (const c of H.all) {
    if (c.side === "O") continue;
    const to = Math.atan2(H.cy - c.y, H.cx - c.x), u = dice(c.seed, 1);
    c.end = c.face;
    c.face = wrap(c.end + clamp(wrap(to - c.end), -0.5, 0.5) * 0.6 + (u - 0.5) * 0.9);
    c.move = choose(c.big ? SETS.waitBig : SETS.wait, dice(c.seed, 2), c, H.all);
    c.wait = 0.15 + 0.6 * dice(c.seed, 3);
  }
}

function lay(H, s) {
  const Q = H.qb, off = H.off, k = H.scale;
  let ux = H.cx - Q.x, uy = H.cy - Q.y;
  const far = Math.hypot(ux, uy);
  if (far < 0.3) return;
  ux /= far; uy /= far;
  // Lateral runs to the caller's right.
  const rx = uy, ry = -ux;
  let spread = 0;
  for (const c of off) {
    const dx = c.x - Q.x, dy = c.y - Q.y;
    c.depth = dx * ux + dy * uy; c.lat = dx * rx + dy * ry;
    spread = Math.max(spread, Math.hypot(c.x - H.cx, c.y - H.cy));
  }
  const tight = spread < 4.5;
  // Which of the games' timetables this is.
  const list = s.offense || [];
  const front = off.filter((c) => c.big), rear = off.filter((c) => !c.big && !(H.led && flanks(H.led, c)));
  const mean = (a) => a.reduce((t, c) => t + c.depth, 0) / (a.length || 1);
  const rows = tight && front.length > 1 && rear.length > 0 && Math.abs(mean(front) - mean(rear)) > 0.5;
  if (rows && list.length) {
    const fp = mean(front) < mean(rear);
    H.known = true;
    for (let i = 0; i < list.length; i++) {
      const c = H.by.get(list[i].id);
      if (!c) continue;
      c.delay = c.d2 = c.pos === "OL" ? 0 : fp && c.pos === "QB" ? 0.28 : 0.08 + (i % 5) * 0.04;
    }
  }

  // Bigger bodies need more room, as far as they may stray.
  const grow = clamp(1 + (k - 1) * 0.7, 1, 1.5), most = 1.1 * Math.max(1, k);
  const put = (c, lat, depth) => {
    let ox = Q.x + ux * depth + rx * lat - c.x0, oy = Q.y + uy * depth + ry * lat - c.y0;
    const l = Math.hypot(ox, oy);
    if (l > most) { ox *= most / l; oy *= most / l; }
    c.ox = ox; c.oy = oy; c.x = c.x0 + ox; c.y = c.y0 + oy;
    const dx = c.x - Q.x, dy = c.y - Q.y;
    c.nd = dx * ux + dy * uy; c.nl = dx * rx + dy * ry;
  };
  const side = (c) => (c.x1 - c.x0) * rx + (c.y1 - c.y0) * ry, ahead = (c) => (c.x1 - c.x0) * ux + (c.y1 - c.y0) * uy;

  let frontSet = SETS.front, A = null, low1 = null;
  if (rows) {
    const fp = mean(front) < mean(rear);
    A = fp ? front : rear;
    const B = fp ? rear : front;
    A.sort((a, b) => a.lat - b.lat); B.sort((a, b) => a.lat - b.lat);
    const half = Math.max(1, (A[A.length - 1].lat - A[0].lat) / 2), near = mean(A), deep = mean(B);
    const push = (grow - 1) * 1.1;
    if (fp) {
      // Those behind stand in the gaps, as the caller's eye sees them.
      frontSet = SETS.frontLow;
      const eye = H.eyes ? H.fwd : 0.2, ang = (c) => c.nl / (c.nd - eye);
      const row = (shift) => {
        for (const c of A) {
          const e = c.lat / half;
          put(c, c.lat * grow + shift + (dice(c.seed, 4) - 0.5) * 0.06, near + push + (c.depth - near) * grow - 0.2 * e * e + (dice(c.seed, 5) - 0.5) * 0.16);
        }
        const n = A.length - 1, step = (ang(A[n]) - ang(A[0])) / n, slots = [];
        for (let i = -1; i <= n; i++) {
          const edge = i < 0 || i === n;
          const a = i < 0 ? ang(A[0]) - step * 0.6 : i === n ? ang(A[n]) + step * 0.6 : (ang(A[i]) + ang(A[i + 1])) / 2;
          // One over stands off the end of the front row.
          let d = edge ? A[i < 0 ? 0 : n].nd + 1.0 * grow : near + push + (deep - near) * grow + 0.1;
          if (!edge) d -= 0.1 * Math.abs(a * (d - eye));
          slots.push({ lat: a * (d - eye), d, edge });
        }
        return slots;
      };
      // The run of slots that moves them least and sends fewest across
      // the caller's way. The front row gives a little the other way.
      let best = null, low = Infinity;
      const fits = A.length + 1 >= B.length, shift = fits && B.length === A.length ? 0.25 : 0;
      for (let i = 0; fits && i + B.length <= A.length + 1; i++) {
        const sh = (i + B.length / 2 < (A.length + 1) / 2 - 0.1 ? 1 : i + B.length / 2 > (A.length + 1) / 2 + 0.1 ? -1 : 0) * shift;
        const slots = row(sh).slice(i, i + B.length);
        let cost = 0;
        for (let j = 0; j < B.length; j++) {
          const c = B[j], o = slots[j], to = c.lat + side(c);
          cost += Math.abs(o.lat - c.lat) + (o.edge ? 0.3 : 0);
          if (ahead(c) < 1.5 && (Math.abs(to) < 1.5 || to * o.lat < 0)) cost += 1.5 + 2 * Math.max(0, Math.abs(o.lat) - Math.abs(c.lat));
        }
        if (cost < low) { low = cost; best = { sh, slots, end: slots[0].edge ? A[0] : slots[slots.length - 1].edge ? A[A.length - 1] : null }; }
      }
      row(best ? best.sh : 0);
      if (best) low1 = best.end;
      if (best) B.forEach((c, j) => { const o = best.slots[j]; put(c, o.lat + (dice(c.seed, 4) - 0.5) * 0.05, o.d + (dice(c.seed, 5) - 0.5) * 0.16); });
      else for (const c of B) put(c, c.lat * grow, near + push + (c.depth - near) * grow);
    } else {
      // Seen from outside the ends come round beside the caller.
      for (const c of A) {
        const e = c.lat / half;
        put(c, c.lat * 1.06 * grow + (dice(c.seed, 4) - 0.5) * 0.1, near + push + (c.depth - near) * grow - 0.3 * grow * e * e + (dice(c.seed, 5) - 0.5) * 0.14);
      }
      // An even arc behind, its ends drawn in round the front row.
      const wide = Math.max(1, (B[B.length - 1].lat - B[0].lat) / 2);
      for (const c of B) {
        const e = c.lat / wide;
        put(c, c.lat * 1.08 * grow + (dice(c.seed, 4) - 0.5) * 0.1, near + push + (c.depth - near) * grow * 1.05 - 0.35 * grow * e * e + (dice(c.seed, 5) - 0.5) * 0.14);
      }
    }
    for (const c of B) c.back = true;
  } else if (tight) for (const c of off) put(c, c.lat * grow, far + (c.depth - far) * grow + (grow - 1) * 0.8);

  for (const c of off) {
    const to = Math.atan2(Q.y - c.y, Q.x - c.x);
    c.face = tight ? wrap(to + (dice(c.seed, 6) - 0.5) * 0.2) : c.face;
    // With his back to where he goes, he turns round the outside way.
    c.turn = c.lat > 0.2 ? 1 : c.lat < -0.2 ? -1 : dice(c.seed, 7) < 0.5 ? 1 : -1;
    plan(H, c);
  }
  Q.face = tight ? Math.atan2(uy, ux) : Q.face;
  Q.turn = dice(Q.seed, 7) < 0.5 ? 1 : -1;
  Q.move = tight ? MOVES.huddleCall : MOVES.loose;
  plan(H, Q);
  for (const c of off) {
    const set = !tight ? SETS.easeUp : c.back ? (c.big ? SETS.rearBig : SETS.rear) : frontSet;
    c.move = choose(set, dice(c.seed, 2), c, off);
  }
  // The man on the end stays lowest for whoever looks past him.
  if (low1) low1.move = MOVES.huddleLean;
  // Neighbours in front differ.
  if (A) for (let i = 1; i < A.length; i++) if (A[i].move === A[i - 1].move) {
    if (A[i] === low1) { A[i - 1].move = MOVES.huddleOne; if (i > 1 && A[i - 2].move === A[i - 1].move) A[i - 1].move = MOVES.huddleLow; continue; }
    let n = (frontSet.indexOf(A[i].move) + 1 + (i % 2)) % frontSet.length;
    if (i + 1 < A.length && frontSet[n] === A[i + 1].move) n = (n + 1) % frontSet.length;
    if (frontSet[n] === A[i - 1].move) n = (n + 1) % frontSet.length;
    A[i].move = frontSet[n];
  }
}

// How he covers the way to his spot.
function plan(H, c) {
  const d = c.D / H.scale, off = wrap(c.dir - c.end);
  // A few steps sideways or back are taken facing the line.
  c.step = d < 1.2 || (d < 3.6 && Math.abs(off) > 1.3);
  c.way = c.step ? wrap(c.end + clamp(off, -0.7, 0.7) * (d < 1.2 ? 0.3 : 0.8)) : c.dir;
  c.wait = 0.03 * dice(c.seed, 9);
  // On a long run he makes up what he stood off his spot early on.
  c.shed = clamp(9 / Math.max(1, c.D / Math.max(1, H.scale)), 0.45, 1);
  // Whoever has his back to the way holds a beat to come round, and makes
  // it up over the first strides.
  const about = Math.abs(wrap(c.way - c.face));
  if (H.known && about > 1.2 && c.D > 0.3 && !(c.qb && H.eyes)) {
    const most = Math.min(0.13, Math.max(0, 0.16 - c.delay * JOG) / (SPAN * JOG)) * ramp(1.2, 2.4, about);
    c.hold = Math.min(most, (0.5 * Math.max(1, H.scale)) / (0.75 * c.D));
  }
}

// When and how far round he turns to set off.
function swingOf(H, c) {
  let e = wrap(c.way - c.face);
  if (Math.abs(e) > 2.7 && e * c.turn < 0) e += c.turn * 2 * Math.PI;
  c.swing = e;
  const go = (c.d2 + c.hold * c.span) * H.jog, hurry = 1 - ramp(0.1, 0.35, go);
  c.tT = clamp((0.14 + 0.06 * Math.abs(e)) * (1 - 0.15 * hurry), 0.14, 0.36);
  // Those with time to spare clap first.
  const first = (0.02 + c.wait) * (1 - hurry);
  c.t0 = Math.max(first, go - 0.65 * c.tT);
}
function faceAt(H, c, k) {
  const t = k * H.jog, u = clamp((k - c.d2) / c.span, 0, 1);
  const w = clamp((t - c.t0) / c.tT, 0, 1);
  return c.face + c.swing * (0.7 * sm(w) + 0.3 * (1 - (1 - w) * (1 - w))) + wrap(wayAt(c, u) - c.way);
}

// Share of his way covered at `u` of his time.
function gone(c, u) {
  if (c.hold <= 0) return sm(u);
  if (u <= c.hold) return 0;
  const x = (u - c.hold) / (1 - c.hold);
  return sm(x + (u - x) * sm(x));
}
// Where he is drawn at `k` of the break.
const P2 = new Float64Array(2), P3 = new Float64Array(2);
function pathAt(c, k, o) {
  const u = clamp((k - c.d2) / c.span, 0, 1), e = gone(c, u);
  let b = 0;
  if (c.bx || c.by) { const w = u < c.mid ? (0.5 * u) / c.mid : 0.5 + (0.5 * (u - c.mid)) / (1 - c.mid); b = sm(w < 0.5 ? 2 * w : 2 - 2 * w); }
  const keep = c.shed < 1 ? 1 - sm(u / c.shed) : 1 - e;
  o[0] = c.x0 + (c.x1 - c.x0) * e + c.ox * keep + c.bx * b;
  o[1] = c.y0 + (c.y1 - c.y0) * e + c.oy * keep + c.by * b;
  return o;
}

// Sends round the quarterback whoever would cross in front of his eye, or
// run through him when he is seen from outside.
const N = 24, QP = new Float64Array((N + 1) * 2), GP = new Float64Array((N + 1) * 2);
const SPANS = [SPAN, 0.58, 0.46];
const NB = 10, BOW = Float64Array.from({ length: NB * 2 }, (_, i) => (i & 1 ? Math.sin : Math.cos)((i >> 1) * ((2 * Math.PI) / NB)));
const len = (x, y) => Math.sqrt(x * x + y * y);
const TRIES = 8 * SPANS.length;
// Scores his way: higher the more room he leaves.
let nearest = 0, meet = 0;
function nearness(H, c, lim, floor, fast, room) {
  const Q = H.qb, end = Math.hypot(c.x1 - Q.x1, c.y1 - Q.y1), spare = Math.max(0, room - end), dt = H.jog / N, far = STRAY * Math.max(1, H.scale), f = Math.min(1, 0.04 / dt);
  let low = Infinity, top = 0, px = 0, py = 0;
  for (let i = 0; i <= N; i++) {
    const k = i / N;
    pathAt(c, k, P2);
    const x = P2[0], y = P2[1];
    if (lim > 0) {
      // Core cuts at 1.5 yards from where he was drawn a frame ago.
      const j = (i < N ? i + 1 : N) * 2;
      const gx = GP[i * 2] + (GP[j] - GP[i * 2]) * f, gy = GP[i * 2 + 1] + (GP[j + 1] - GP[i * 2 + 1]) * f;
      if (len(x - gx, y - gy) > lim || len(x - GP[i * 2], y - GP[i * 2 + 1]) > far) return -Infinity;
    }
    let d = len(x - QP[i * 2], y - QP[i * 2 + 1]);
    // His own spot may be nearer than that.
    if (spare > 0 && k > 0.5) d += spare * (1 - ramp(0, 1.5, len(x - c.x1, y - c.y1))) * ramp(0.5, 0.9, k);
    if (d < low) { low = d; meet = k; if (Math.min(low, room) * 4 < floor) return -Infinity; }
    if (i) top = Math.max(top, len(x - px, y - py) / dt);
    px = x; py = y;
  }
  nearest = low;
  return Math.min(low, room) * 4 - Math.max(0, top - fast) * 0.25;
}
// Plans the ways, `most` tries at a time. Done a little each frame while
// they listen, so that the break costs no more than any other frame.
function clearWay(H, most) {
  if (H.planned || !H.known) return;
  const Q = H.qb, W = H.seek;
  if (Q && H.next < H.off.length) {
    const fx = Math.cos(Q.face) * H.fwd, fy = Math.sin(Q.face) * H.fwd;
    for (let i = 0; i <= N; i++) { pathAt(Q, i / N, P2); QP[i * 2] = P2[0] + fx; QP[i * 2 + 1] = P2[1] + fy; }
    while (H.next < H.off.length) {
      const c = H.off[H.next];
      if (W.at < 0 && !seek(H, c)) { H.next++; continue; }
      for (let i = 0; i <= N; i++) {
        const e = sm(clamp((i / N - c.delay) / SPAN, 0, 1));
        GP[i * 2] = c.x0 + (c.x1 - c.x0) * e; GP[i * 2 + 1] = c.y0 + (c.y1 - c.y0) * e;
      }
      const all = H.eyes ? TRIES : 1;
      c.hold = 0;
      while (W.at < all && most > 0 && W.best < W.room * 4 - 0.3) most -= tryWay(H, c, W.at++);
      c.d2 = W.d2; c.span = W.span; c.bx = W.bx; c.by = W.by; c.hold = W.hold;
      if (W.at < all && W.best < W.room * 4 - 0.3) return;
      W.at = -1; H.next++;
      if (most <= 0 && H.next < H.off.length) return;
    }
  }
  H.planned = true;
  for (const c of H.all) if (c.side === "O") swingOf(H, c);
}
function seek(H, c) {
  if (c.D < 0.3) return false;
  const W = H.seek, big = Math.max(1, H.scale);
  W.fast = Math.max(5, (1.6 * c.D) / (SPAN * H.jog)); W.room = H.eyes ? ROOM : 1.15 * big; W.lim = 1.38 * big;
  W.best = nearness(H, c, 0, -Infinity, W.fast, W.room);
  if (nearest > W.room * 0.92) return false;
  W.d2 = c.d2; W.span = c.span; W.bx = W.by = 0; W.hold = c.hold; W.at = 0;
  c.mid = clamp((meet - c.delay) / SPAN, 0.3, 0.7);
  return true;
}
// Every bow for one timing. Returns the work done.
function tryWay(H, c, n) {
  const W = H.seek, i = Math.floor(n / SPANS.length), j = n % SPANS.length;
  const d2 = c.delay + i * 0.07, span = Math.min(1 - d2, SPANS[j]);
  if (span < 0.4 || (j > 0 && span >= Math.min(1 - d2, SPANS[j - 1]))) return 0;
  c.d2 = d2; c.span = span;
  for (let a = -1; a < NB; a++) for (let r = 1; r <= (a < 0 ? 1 : 3); r++) {
    const l = 0.42 * r;
    c.bx = a < 0 ? 0 : BOW[a * 2] * l; c.by = a < 0 ? 0 : BOW[a * 2 + 1] * l;
    const cost = 0.02 * i + (a < 0 ? 0 : 0.08 * r) + 0.1 * j;
    const sc = nearness(H, c, W.lim, W.best + 0.03 + cost, W.fast, W.room) - cost;
    if (sc > W.best + 0.03) { W.best = sc; W.d2 = d2; W.span = span; W.bx = c.bx; W.by = c.by; W.hold = 0; }
  }
  return 1;
}

// ---- Each frame. Returns whether anyone is still this layer's.
export function stepHuddle(H, F, dt, cut) {
  const s = F.play;
  if (!F.ctx.huddle) {
    if (!H.on) return false;
    if (cut || H.of !== s.offense) { H.on = false; return false; }
    H.out = H.out < 0 ? 0 : H.out + dt;
    if (H.out > SET + (H.led ? 0.7 : 0.3)) { H.on = false; return false; }
    return true;
  }
  if (s.phase !== "presnap") { H.on = false; return false; }
  if (!H.on || H.of !== s.offense || H.out >= 0 || (cut && (H.broke || Math.abs((F.scale || 1) - H.scale) > 1e-3))) gather(H, F);
  H.T += dt;
  H.gap = Math.max(dt, H.gap - 0.1 * dt);
  const items = F.items;
  const led = ledBy(F);
  if (led) return leadHuddle(H, led, items, dt);

  // How far along each man is.
  let k = -1, any = false;
  const knew = H.known;
  for (let i = 0; i < items.length; i++) {
    const it = items[i], p = it.p;
    if (p.side !== "O") continue;
    const c = H.by.get(p.id);
    if (!c) continue;
    const sp = Math.hypot(p.vx || 0, p.vy || 0);
    if (sp > 0) any = true;
    if (!c.lost && c.D > 0.05) {
      const dx = c.x1 - c.x0, dy = c.y1 - c.y0, e = ((p.x - c.x0) * dx + (p.y - c.y0) * dy) / (c.D * c.D);
      const offLine = Math.abs((p.x - c.x0) * dy - (p.y - c.y0) * dx) / c.D;
      if (offLine > 0.15 || e < -0.02 || e > 1.02) { c.lost = true; H.known = false; }
      else {
        const u = unsm(e);
        c.u = Math.max(c.u, u);
        if (u > 0.999 || (sp === 0 && u > 0.98)) c.u = 1;
        if (sp > 0 && u > 0.08 && u < 0.92) {
          const jog = ((c.D / SPAN) * 1.5 * 6 * u * (1 - u)) / sp;
          if (Math.abs(jog - JOG) < 0.05) H.jog = JOG; else if (jog > 0.5 && jog < 6) H.jog = jog; else H.known = false;
        }
        if (H.known && sp > 0 && c.u > 0.005 && c.u < 0.995 && c.D > 1) {
          const kk = c.delay + c.u * SPAN;
          if (k < 0) k = kk; else if (Math.abs(k - kk) > 0.03) H.known = false;
        }
      }
    }
  }
  if (any && !H.broke) { H.broke = true; H.since = 0; }
  if (H.broke) {
    H.since += dt;
    if (H.known) {
      if (k >= 0) H.k = Math.max(H.k, k); else H.k = Math.min(1, H.k + dt / H.jog);
      if (!H.planned) clearWay(H, 1e9);
    }
  } else if (H.T > 0.1) clearWay(H, 3);

  for (let i = 0; i < items.length; i++) {
    const it = items[i], p = it.p, c = H.by.get(p.id);
    if (!c) continue;
    if (c.side !== "O") { c.x = c.gx = it.x; c.y = c.gy = it.y; continue; }
    if (c.qb) { H.qx = p.x; H.qy = p.y; }
    if (!H.broke) { c.gx = c.x0 + c.ox; c.gy = c.y0 + c.oy; c.vx = c.vy = 0; continue; }
    const wasX = c.gx, wasY = c.gy, wasVx = c.vx, wasVy = c.vy;
    place(H, c, p);
    // Off the timetable after all: what he was drawn off it eases out.
    if (knew && !H.known && H.since > dt) { c.ex = wasX + wasVx * dt - c.gx; c.ey = wasY + wasVy * dt - c.gy; }
    if (c.ex || c.ey) {
      const e = 1 - damp(0.12, dt);
      c.ex *= e; c.ey *= e;
      if (Math.abs(c.ex) + Math.abs(c.ey) < 1e-3) c.ex = c.ey = 0;
      c.gx += c.ex; c.gy += c.ey;
    }
    // Core takes him for cut off when the game has him 1.5 yards from
    // where he was drawn the frame before. At low frame rates a long run
    // covers most of that by itself.
    // The game draws him up to a step ahead of that, at its reported speed.
    const ox = c.gx - it.x, oy = c.gy - it.y;
    if ((ox || oy) && !c.lost) {
      const lim = 1.4 * Math.max(1, H.scale), T = SPAN * H.jog, u = c.u + (Math.max(H.gap, 1 / 60) * 1.25) / T;
      const v = u < 1 ? (6 * u * (1 - u) * OVER) / (60 * T) : 0, e = sm(u) + v;
      const mx = c.x0 + (c.x1 - c.x0) * e - it.x, my = c.y0 + (c.y1 - c.y0) * e - it.y;
      if (len(ox - mx, oy - my) > lim) {
        // Back along his offset until he is inside.
        const o2 = ox * ox + oy * oy, b = ox * mx + oy * my, q = b * b - o2 * (mx * mx + my * my - lim * lim);
        const r = q > 0 ? clamp((b + Math.sqrt(q)) / o2, 0, 1) : 0;
        c.gx = it.x + ox * r; c.gy = it.y + oy * r;
      }
    }
  }
  return true;
}
function place(H, c, p) {
  if (c.lost || c.D <= 0.05) {
    // Followed as the game moves him.
    const f = c.lost ? 1 / OVER : 1;
    c.u2 = c.u;
    const keep = c.lost ? 0 : 1 - ramp(0, 1, H.since);
    c.gx = p.x + c.ox * keep; c.gy = p.y + c.oy * keep;
    c.vx = (p.vx || 0) * f; c.vy = (p.vy || 0) * f;
    const sp = Math.hypot(c.vx, c.vy);
    if (c.lost) {
      if (sp > 0.3) { c.dir = c.way = Math.atan2(c.vy, c.vx); c.moved = true; c.there = false; }
      else if (H.since > 0.2) c.there = true;
      const left = Math.hypot(c.x1 - p.x, c.y1 - p.y);
      c.u2 = c.there ? 1 : clamp(1 - left / 8, 0.3, 0.95);
    } else { c.moved = true; c.there = H.since > 0.4; c.u2 = c.there ? 1 : 0.5; }
    return;
  }
  let u;
  if (H.known) { u = clamp((H.k - c.d2) / c.span, 0, 1); pathAt(c, H.k, P2); }
  else { c.d2 = c.delay; c.span = SPAN; c.bx = c.by = c.hold = 0; u = c.u; pathAt(c, c.delay + u * SPAN, P2); }
  c.u2 = u;
  c.gx = P2[0]; c.gy = P2[1];
  if (u > c.hold && u < 1) {
    const h = 0.01, k0 = c.d2 + Math.max(c.hold, u - h) * c.span, k1 = c.d2 + Math.min(1, u + h) * c.span, T = (k1 - k0) * H.jog;
    pathAt(c, k0, P2); pathAt(c, k1, P3);
    c.vx = (P3[0] - P2[0]) / T; c.vy = (P3[1] - P2[1]) / T;
    c.moved = true;
  } else { c.vx = c.vy = 0; if (u >= 1) c.moved = c.there = true; }
}

function toLegs(I, sp) {
  I.why = ""; I.over = ""; I.legs = true; I.source = "locomotion"; I.stance = ""; I.partner = null;
  I.kind = sp > 0.6 ? "run" : "stand";
  I.bow = I.look = I.chest = 0;
  const h = I.hands; h.pin = h.world = h.meet = h.press = h.open = h.reach = 0;
}

function enter(H, m, c, cut) {
  const A = actorOf(m);
  clearActor(A);
  A.mode = "huddle"; A.h = c; A.seed = c.seed; A.part = c; A.on = true;
  A.snap = cut; A.w = cut ? 1 : 0; A.stand = 1;
  A.face = A.goal = c.face;
  if (c.side === "O") {
    if (H.broke && c.moved) { begin(A, MOVES.jog); A.face = A.goal = c.there ? c.end : c.way; A.still = c.there; A.stand = c.there ? 1 : 0; A.walked = true; }
    else begin(A, c.move || MOVES.loose, 0, 0.3, 8 * roll(A, 30));
  } else {
    if (!c.move) { c.end = c.face; c.move = choose(c.big ? SETS.waitBig : SETS.wait, roll(A, 31), c, H.all); c.wait = 0.3; }
    begin(A, c.move, 0, 0.3, 0.5 + 2 * roll(A, 30));
    A.dur = 3 + 5 * roll(A, 32);
  }
  if (!cut) A.face = hipsOf(m);
  return A;
}

// The heading he wants on his way.
function wayAt(c, u) {
  if (c.step) return c.way + wrap(c.end - c.way) * ramp(0.5, 0.95, u);
  return c.way + wrap(c.end - c.way) * ramp(0.62, 0.95, u);
}

export function intentHuddle(H, m, F, dt, cut) {
  const I = m.intent;
  let A = m.react, c = H.by.get(m.id);
  if (H.out >= 0) {
    if (!A || A.mode !== "huddle" || cut) { if (A) clearActor(A); return; }
    c = A.h;
    // Into the stance. Whoever runs a motion off at once is let go sooner.
    const quick = F.play.phase !== "presnap" || I.speed > 0.6;
    const set = settleOf(A) || SET;
    if (!I.fade && !quick) I.fade = set;
    A.back = Math.min(A.back || set, quick ? 0.15 : c.qb ? 0.28 : set);
    steerTo(A, I.face, dt, 8, 60);
    if (Math.abs(wrap(I.face - A.face)) > 0.02) I.face = A.face;
    if (A.w > 0.5 && !m.layer) m.layer = "react";
    return;
  }
  if (!c) {
    if (m.it.p.side === "O") return;
    c = member(H, m.it);
    c.end = c.face; c.wait = 0.3;
  }
  if (I.down || (m.layer && m.layer !== "loco") || (c.side !== "O" && I.speed > 0.6)) { if (A && A.mode) clearActor(A); return; }
  if (!A || A.mode !== "huddle" || A.h !== c) A = enter(H, m, c, cut);
  const sp = Math.hypot(c.vx, c.vy);

  if (c.side === "O") {
    I.x = c.gx; I.y = c.gy; I.vx = c.vx; I.vy = c.vy; I.speed = sp;
    if (H.broke) {
      if (H.led && c.led) A.face = A.goal = ledFace(H.led, c);
      else if (H.known && !c.lost) {
        // Carried round on the timetable; what is left over from before eases out.
        const want = faceAt(H, c, H.k);
        if (!A.turned) { A.turned = true; A.goal = wrap(A.face - want); }
        A.goal *= 1 - damp(0.08, dt);
        A.face = wrap(want + A.goal);
      } else if (c.there) steerTo(A, c.end, dt, 8, 60);
      else if (c.moved) steerTo(A, wayAt(c, c.u2), dt, 11, 120);
    } else steerTo(A, c.face, dt, 4, 20);
  } else {
    if (H.broke && H.since > c.wait) steerTo(A, c.end, dt, 3.5, 20);
    else steerTo(A, c.face, dt, 3, 15);
  }
  toLegs(I, sp);
  I.face = A.face;
  m.layer = "react";
}

export function locoHuddle(H, m, inp, dt) {
  const A = m.react;
  if (!A || A.mode !== "huddle") return;
  const c = A.h;
  if (H.out >= 0) return;
  inp.route = null;
  if (c.side !== "O" || !H.broke) return;
  // Locomotion's own turning is too slow for a huddle breaking.
  const a = m.anim;
  if (a.started && a.face) { a.face.x += wrap(A.face - a.face.x); a.face.v = 0; a.faceGoal = A.face; a.goalRate = 0; }
  let sp = Math.hypot(inp.vx, inp.vy);
  if (a.started && sp > 0) {
    // The game slides wide receivers across faster than anyone runs. The
    // legs keep to a sprint, and leave the start's clip before it lags.
    const sc = a.scale || 1, v = sp / sc, o = TOP * 0.7;
    if (a.state === "start" && a.speed > 4) a.surge = -40;
    if (v > o && dt > 0 && dt <= 0.05) {
      const r = (o + (TOP - o) * (1 - Math.exp(-(v - o) / (TOP - o)))) / v;
      inp.vx *= r; inp.vy *= r; sp *= r;
      // Locomotion eases its speed toward a mix of this and the measured
      // motion; set it so that it lands where the capped speed leads.
      const dx = (inp.x - a.x) / dt, dy = (inp.y - a.y) / dt, mix = Math.hypot(dx - inp.vx, dy - inp.vy) < 6 ? 0.5 : 0;
      const e = damp(0.02, dt), g = e / (1 - e);
      a.vx = (a.vx + (inp.vx - a.vx) * e) / (1 - e) - (inp.vx + mix * (dx - inp.vx)) * g;
      a.vy = (a.vy + (inp.vy - a.vy) * e) / (1 - e) - (inp.vy + mix * (dy - inp.vy)) * g;
    }
  }
  // And the first strides go the way he is turning, not backward.
  if (!c.step && c.u2 < 0.4 && (c.vx || c.vy)) {
    const off = wrap(Math.atan2(c.vy, c.vx) - A.face);
    if (Math.abs(off) > 0.4) {
      const d = A.face + clamp(off, -0.4, 0.4);
      inp.vx = Math.cos(d) * sp; inp.vy = Math.sin(d) * sp;
    }
  }
}

export function poseHuddle(H, m, F, dt, pose) {
  const A = m.react;
  if (!A || A.mode !== "huddle") return;
  const c = A.h, k = H.scale;
  A.t += dt;
  if (H.out >= 0) {
    A.snap = false;
    A.w = toward(A.w, 0, 1, A.back || SET, dt);
    draw(A, m, pose, dt);
    if (A.w <= 0.001) clearActor(A);
    return;
  }
  A.w = toward(A.w, 1, 0.3, 0.3, dt);
  const sp = (A.sp = Math.hypot(c.vx, c.vy) / k);
  let arms = 1;
  if (c.side === "O") {
    const toQ = Math.atan2(H.qy - c.gy, H.qx - c.gx);
    if (!H.broke) {
      A.look = toQ; A.lookW = c.qb ? 0 : 1; A.down = c.back ? 0.04 : -0.08;
    } else {
      if (!A.walked && H.since >= c.wait) {
        A.walked = true;
        // Most clap; one or two just go.
        if (c.qb || roll(A, 33) < 0.85) { begin(A, MOVES.breakClap, 0, 0.12); A.rate = 1; }
        else begin(A, MOVES.jog, 0, 0.3);
      }
      if (A.move === MOVES.breakClap && (A.t > 0.45 || (A.t > 0.2 && sp > 3))) begin(A, MOVES.jog, 0, 0.2);
      if (c.there && !A.resting && A.move !== MOVES.breakClap) {
        A.resting = true;
        begin(A, c.qb ? MOVES.loose : MOVES.atSpot, 0, 0.35);
      }
      const timed = H.known && !c.lost, t = timed ? H.k * H.jog : H.since, L = H.led && c.led;
      const going = c.moved || (timed && t >= c.t0) || (!!L && L.going);
      if (A.still && !c.there && c.u2 < 0.7 && (sp > 0.5 || (timed && going && Math.abs(c.swing) > 1 && c.D > 0.3) || (!!L && going && Math.abs(L.swing) > 1))) A.still = false;
      else if (!A.still && (c.there || (c.u2 > 0.7 && sp < 0.8))) A.still = true;
      A.stand = A.snap ? (A.still ? 1 : 0) : toward(A.stand, A.still ? 1 : 0, 0.3, 0.2, dt);
      if (c.there) { A.look = c.end; A.lookW = 0.6; A.down = 0; }
      else if (!going) A.lookW = c.qb ? 0 : 1;
      else {
        // The head leads the way round.
        A.look = L ? ledFace(H.led, c, 0.15) : timed ? faceAt(H, c, H.k + 0.12 / H.jog) : wayAt(c, Math.min(1, c.u2 + 0.15)); A.lookW = 0.8; A.down = 0;
      }
      A.B.amp = 1 - 0.5 * ramp(3, 7, sp);
    }
    if (F.eye) {
      const d = Math.hypot(F.eye[0] - c.gx, F.eye[1] - c.gy) / k;
      arms = ramp(1.1, 2, d);
      // Beside him, eyes front.
      if (H.broke && d < 2.5) A.lookW *= ramp(1.2, 2.5, d);
    }
  } else {
    if (H.broke && !A.resting && H.since > c.wait) {
      A.resting = true;
      const r = roll(A, 34);
      if (!c.big && r < 0.18 && (c.pos === "LB" || c.pos === "S")) {
        A.aim = Math.atan2(H.cy - c.y, H.cx - c.x) + (roll(A, 35) - 0.5) * 0.8; A.aimUp = 0.1;
        begin(A, MOVES.pointOut, wrap(A.aim - A.face) >= 0 ? 1 : -1, 0.4);
      } else if (r < 0.8) begin(A, MOVES.readyUp, 0, 0.5);
    } else if (!H.broke && A.t > A.dur) {
      NOT.not = A.move;
      c.move = choose(c.big ? SETS.waitBig : SETS.wait, roll(A, 300 + A.n), c, H.all, NOT);
      begin(A, c.move, 0, 0.7);
      A.dur = 4 + 5 * roll(A, 400 + A.n);
    }
    A.look = Math.atan2(H.cy - c.y, H.cx - c.x); A.lookW = H.broke ? 0.9 : 0.5; A.down = 0;
  }
  A.arms = A.snap ? arms : toward(A.arms, arms, 0.3, 0.2, dt);
  draw(A, m, pose, dt);
  A.snap = false;
}
