// Runs the planned drop (plan.js) and the footwork in the pocket inside
// the quarterback's own motion (../../qb.js). While he keeps to his drop
// this has his feet and steers his body; steered away, or throwing on the
// move, it hands both back to the usual stepper.
import { clamp, lerp, smooth, wrap, damp } from "../../locomotion/math.js";
import { replayed, tackleAt } from "../../sim-read.js";
import { readDrop, plannable, pullOf, readPull, fakeOf, pathAt, speedAt, hitchesOf, hitchEnd, moveBefore, movedBy, chance, vary } from "./read.js";
import { planDrop, planPull, bodyAt, swingAt, setSpot, BASE } from "./plan.js";

const DOWNFIELD = Math.PI / 2, hyp = Math.hypot;
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// Plans are kept per snap, so a scrub finds the same one.
const plans = [];
const AFTER_FAKE = 0.12;
function planFor(s, k, size, tape) {
  const key = s.offense || s.qb, from = fakeOf(s) ? fakeOf(s) + AFTER_FAKE : 0;
  let r = plans.find((p) => p.of === key);
  if (r && r.k === k && r.drop === s.drop && r.start === s.qbStart && r.clock === s.clock && r.path === s.dropPath && !(tape && !r.tape && r.G && r.G.P.guess)) return r.G;
  const R = readDrop(s, from, tape);
  const G = R && (!from || R.end - from > 0.7) ? planDrop(R, k, size) : null;
  if (G) G.tape = tape;
  if (!r) { plans.unshift((r = { of: key })); if (plans.length > 4) plans.pop(); }
  Object.assign(r, { k, drop: s.drop, start: s.qbStart, clock: s.clock, path: s.dropPath, tape, G });
  return G;
}

// Once a frame, before C.met and C.fakeDone are worked out again. Whoever
// plays the fake over him (layers/handoff.js) holds C.met out to when the
// ball is pulled and sets C.fakeDone then.
export function fakeHeld(C, m) {
  const X = m.exch, over = !!X && X.on && X.w > 0.5;
  const held = !C.fresh && Number.isFinite(C.met) && Number.isFinite(C.metWas) && C.met > C.metWas + 1e-6;
  C.held = C.fresh || C.fakeDone ? 0 : held ? C.met : over ? Infinity : 0;
}

// Whether the fake is over and the drop may take him up.
function fakeOver(C, G, t) {
  if (C.held > 0) return t > Math.min(C.held + 0.1, Math.max(G.R.from, C.met || 0) + 1);
  return C.fakeDone || t > Math.max(G.R.from, C.met || 0) + 0.2;
}

// Takes up the rest of a drop from wherever the fake left his feet.
function joinAt(D, C, s, t, dt) {
  const G0 = D.G0, [L, R] = C.feet, R0 = G0.R;
  let lead;
  // Out of a fake in the gun he sets off with the back foot, as from a stand.
  if (R0.laid && !R0.under && !(L.sw && !L.sw.loose && L.sw.u < 0.4) && (R.sw || (L.x - R.x) * G0.P.ux + (L.y - R.y) * G0.P.uy > -0.35 * G0.u)) lead = 1;
  else if (L.sw && !R.sw) lead = L.sw.u < 0.55 ? 0 : 1;
  else if (R.sw && !L.sw) lead = R.sw.u < 0.55 ? 1 : 0;
  else if (L.sw && R.sw) lead = L.sw.u < R.sw.u ? 0 : 1;
  else {
    const P = G0.P, al = (L.x - R.x) * P.ux + (L.y - R.y) * P.uy;
    lead = Math.abs(al) > 0.15 * G0.u ? (al < 0 ? 0 : 1) : C.lastLift >= 0 ? 1 - C.lastLift : 1;
  }
  const up = C.feet[lead].sw, o = C.feet[1 - lead], os = o.sw;
  const rem = os ? clamp((1 - os.u) * (os.dur || 0.2), 0.08, 0.16) : 0;
  const at = [null, null];
  at[lead] = [C.feet[lead].x - D.ex, C.feet[lead].y - D.ey];
  at[1 - lead] = os ? [os.tx + C.vx * rem * 0.5 - D.ex, os.ty + C.vy * rem * 0.5 - D.ey] : [o.x - D.ex, o.y - D.ey];
  const wait = clamp(Math.max(rem + 0.1, up ? (1 - up.u) * (up.dur || 0.25) : 0.24), 0.2, 0.3);
  const Rd = readDrop(s, t, G0.tape);
  if (!Rd || Rd.end - t < 0.6) return false;
  const G = planDrop(Rd, G0.k, G0.size, { lead, at, wait, rem });
  if (!sound(G)) return false;
  D.G = G;
  D.join = { lead, rem };
  // A foot in the air goes on moving in this very step.
  D.G.steps[0].t0 = Math.min(D.G.steps[0].t0, up ? t - dt : t);
  return true;
}

const sound = (G) => Number.isFinite(G.sit) && G.steps.every((st) => Number.isFinite(st.to[0] + st.to[1] + st.to[2] + st.t0 + st.t1 + st.h));

function create(G) {
  return {
    G, G0: G, join: null, on: false, w: 0, stage: "wait", why: "", next: 0, fresh: false, calm: 0,
    at: { x: 0, y: 0, a: 0, v: 0 }, mv: { x: 0, y: 0 }, b: {}, o: { x: 0, y: 0, yaw: 0, lift: 0, heel: 0 },
    ex: 0, ey: 0, rx: 0, ry: 0, dvx: 0, dvy: 0, hip: DOWNFIELD, chest: DOWNFIELD, h: 0.95, ox: 0, oy: 0, lx: 0, ly: 0, twist: 0, go: 0, pulse: 0, give: 0,
    // The pocket.
    ax: 0, ay: 0, line: DOWNFIELD, gx: 0, gy: 0, queue: [], move: null, seen: -1, beats: 0, rest: 0, spot: [0, 0, 0],
    since: 0, slack: 0, square: 0, push: 0, px: 0, py: 0, dip: 0, still: 0, gH: undefined, gC: undefined,
  };
}

// ---- Once a step, before his body is steered. Returns the state while it
// has any say, else null.
export function stepDrop(C, m, F, dt, init, line) {
  const s = F.play, t = C.t, mode = C.mode;
  if (init) C.drop = null;
  if (mode === "stance") { C.drop = null; return null; }
  let D = C.drop;
  if (!D && s.rpoRun) {
    const h = pullOf(s);
    // A throw on its way has his feet from the start.
    const tape = replayed(s, F.ctx), soon = tape ? !!s.throwInfo && s.throwInfo.t < t + 0.6 : !!s.throwQueue;
    if (!h || mode !== "pocket" || C.th || C.free || soon || t < h.t0 - 1e-6) { C.drop = false; return null; }
    if (meshHolds(m, h, t)) { C.drop = false; return null; }
    D = C.drop = create(planPull(readPull(s, h), C.k, m.sk.sides[0].leg.reach / 1.03));
    D.fresh = init && !C.seedFrom;
    D.enter = !D.fresh;
  } else if (D === undefined || D === null) {
    if (mode === "after" || !plannable(s)) { C.drop = false; return null; }
    const G = planFor(s, C.k, m.sk.sides[0].leg.reach / 1.03, replayed(s, F.ctx));
    if (!G) { C.drop = false; return null; }
    D = C.drop = create(G);
    D.fresh = init && !C.seedFrom;
    D.enter = !D.fresh;
  }
  if (!D) return null;
  let G = D.G;
  const u = G.u, th = C.th, tape = replayed(s, F.ctx);
  D.s = s;
  const first = D.fresh; D.fresh = false; D.lay = first; D.snap = false;

  // Where he is against the plan.
  pathAt(G.P, t, D.at);
  movedBy(s, t, D.mv);
  const ex = C.X - D.at.x - D.mv.x, ey = C.Y - D.at.y - D.mv.y, err = hyp(ex, ey);
  const riding = !!s.free && t >= (s.free.since ?? 0) - 1e-6;
  const most = (riding ? 1.35 : G.P.guess ? 1.0 : 0.55) * Math.max(1, u * 0.8) + (G.R.from ? 0.3 : 0);
  const speed = hyp(C.vx, C.vy);
  D.riding = riding;
  // How fast he is being taken off the plan.
  if (riding || G.P.guess) {
    const q = pathAt(G.P, t + 0.05, D.at2 || (D.at2 = {})), vx = C.vx - (q.x - D.at.x) / 0.05, vy = C.vy - (q.y - D.at.y) / 0.05;
    const kk = first ? 1 : damp(0.03, dt);
    D.dvx += (vx - D.dvx) * kk; D.dvy += (vy - D.dvy) * kk;
  } else D.dvx = D.dvy = 0;
  D.rx = ex; D.ry = ey;
  const gone = !!C.free || mode === "after" || !!tackleAt(s, t) || (!!s.scramble && t >= (s.scramble.t0 ?? 0));
  const quick = !!th && !th.full && !th.done;

  if (D.stage === "wait") {
    if (gone) leave(D, C, "gone", first);
    else if (G.R.pull) {
      if (speed / u > 1.5) leave(D, C, "fast", first);
      else { take(D, C, first, dt); D.ex = ex; D.ey = ey; settleIn(D, C, s, t, line, true); D.back = true; D.pulled = true; }
    } else if (!first && G.R.laid && C.fakeDone && throwSoon(C, m, s, t, tape)) leave(D, C, "throw");
    else if ((t >= G.R.from && (!G.R.from || first || fakeOver(C, G, t))) || (!first && G.R.laid && C.fakeDone && hidden(m) && t > G.R.from - 0.3)) {
      if (t >= G.done - 0.05 || (t > G.last && moveBefore(s, t))) {
        if (first && G.adjust && t < G.adjust.t1 && !moveBefore(s, t) && err < most) {
          // Cut into the stop: the feet as the drop left them.
          take(D, C, first, dt); D.ex = ex; D.ey = ey; D.next = G.steps.length; layAt(D, C, t);
          settleIn(D, C, s, t, line, false);
          const A = G.adjust, ft = C.feet[0];
          if (t > A.t0) { D.queue.length = 0; begin(D, C, ft, A, D.ex, D.ey); pose(D, ft, t); }
          D.lay = false;
        } else if (speed / u < 1.5 || moveBefore(s, t)) { take(D, C, first, dt); settleIn(D, C, s, t, line, true); }
        else leave(D, C, "fast", first);
      } else if (err > most || (!tape && s.qbSet && t < G.R.end - 0.15)) leave(D, C, "off", first);
      else if (!first && (G.R.from || (D.enter && t > G.t0 + 0.3))) {
        // In mid stride: lay the rest from where his feet are.
        D.ex = ex; D.ey = ey;
        if (joinAt(D, C, s, t, dt)) {
          G = D.G;
          D.on = true; D.stage = "drop"; D.why = ""; D.calm = 0; D.back = false; D.gH = D.gC = undefined; D.next = 0; D.joined = true;
          // Wholly hidden beneath whoever played the fake, he stands turned
          // as the drop has him at once, so that the way out is chosen by it.
          D.snap = !!G.R.laid && hidden(m);
          // Opened well to his left, he spins on through to the drop.
          const B = C.laid;
          if (B && !D.snap && B.S.through && !B.left && C.hip.x - DOWNFIELD > 1.2) {
            for (const S of [C.hip, C.chest, C.head]) S.x -= 2 * Math.PI;
            B.wound = true;
            for (const st of G.steps) if (st.t0 < t + 0.6) st.round = 1;
          }
          const o = C.feet[1 - D.join.lead], S = o.sw, rem = D.join.rem;
          if (S) begin(D, C, o, { f: o.i, t0: t - dt, t1: t + rem, to: [S.tx + C.vx * rem * 0.5, S.ty + C.vy * rem * 0.5, S.tyaw ?? o.yaw], h: 0.02, kind: "settle", bx: 0, by: 0 }, 0, 0, true);
        } else leave(D, C, "late", first);
      } else {
        take(D, C, first, dt);
        D.stage = "drop"; D.ex = ex; D.ey = ey;
        D.next = 0;
        while (D.next < G.steps.length && G.steps[D.next].t0 < t - 1e-6) D.next++;
        if (first) layAt(D, C, t);
      }
    }
  } else if (D.on) {
    if (gone) leave(D, C, "gone");
    else if (quick) leave(D, C, "throw");
    else if (th && th.full && !th.quit && !th.done && !th.G && leavesToGait(th, C, D)) leave(D, C, "throw");
    else if (D.stage === "drop") {
      if (err > most) leave(D, C, "off");
      else if (riding && stranded(D, C, t)) leave(D, C, "off");
      else if (!tape && s.qbSet && t < G.R.end - 0.15) leave(D, C, "cut short");
      else if (t > G.last - 0.1 && t < G.done + 0.1 && moveBefore(s, t) && moveBefore(s, t).t0 > G.last - 0.3) settleIn(D, C, s, t, line, false);
    } else if (D.stage === "pocket") {
      const H = D.move, busy = H && t < H.t1 + 0.3;
      const lim = (busy ? (H.est ? 5 : Math.max(3.6, (hyp(H.dx, H.dy) / (H.t1 - H.t0)) * 2.2)) : 2.6) * Math.max(1, u * 0.85);
      // Planted before the top, he may still be braking hard along his own path.
      let drift = 0;
      if (!D.back && t < D.since + 0.4) {
        const along = Math.max(0, C.vx * G.P.ux + C.vy * G.P.uy);
        drift = Math.min(along, Math.max(0, speedAt(G.P, t - 0.08)));
      }
      if (speed > lim + drift) leave(D, C, "fast");
    }
  } else if (D.stage === "off" && D.why !== "gone" && !gone && !th && t > G.last + 0.3 && mode === "pocket") {
    // Come to rest again in the pocket, he sets his feet as before.
    D.calm = speed / u < 0.5 && !C.feet[0].sw && !C.feet[1].sw ? D.calm + dt : 0;
    if (D.calm > 0.15) { take(D, C, false, dt); settleIn(D, C, s, t, line, true); D.back = true; }
  }
  if (quick && D.on) leave(D, C, "throw", first);

  // How much of his body follows.
  const want = D.on ? 1 : 0;
  if (first || D.snap) D.w = want;
  else D.w = clamp(D.w + (want ? dt / (D.pulled ? 0.42 : D.back ? 0.4 : G.R.from ? (C.laid && C.laid.wound ? 0.55 : 0.45) : 0.2) : -dt / (C.free ? 0.25 : 0.35)), 0, 1);
  if (!D.on && D.w <= 0) return null;

  if (D.on) {
    const kk = first ? 1 : damp(0.06, dt);
    D.ex += (ex - D.ex) * kk; D.ey += (ey - D.ey) * kk;
    steer(D, C, s, t, dt, line, first);
  }
  return D;
}

const hidden = (m) => !!m.exch && !!m.exch.on && m.exch.w >= 1;
// A throw right out of the fake leaves no time to drop.
function throwSoon(C, m, s, t, tape) {
  const th = C.th;
  if (th && !th.done && !th.quit) return !th.full || th.t > -0.5;
  const K = m.exch && m.exch.on && m.exch.clock;
  if (K && (K.hurry > 0 || K.rel < t + 0.6)) return true;
  const due = tape ? s.throwInfo && s.throwInfo.t : s.throwQueue && s.throwQueue.releaseT;
  return Number.isFinite(due) && due < t + 0.6;
}

// Whoever plays the mesh over him (layers/handoff.js) keeps his feet
// until just before it hands him back.
function meshHolds(m, h, t) {
  const X = m.exch;
  if (!X || !X.on || !(X.w >= 1) || t > h.t0 + 0.8) return false;
  const e0 = X.clock && X.clock.e0;
  return !(Number.isFinite(e0) && t >= e0 - 0.04);
}

// A throw made on the move leaves the feet to his gait in time for the
// front foot to come down before release.
function leavesToGait(th, C, D) {
  if (th.freed || (th.P && th.P.ground < 0)) return th.t > -0.4;
  // Timed live and still moving too fast for the throw to set its feet.
  if (th.K && !th.P && D.stage === "drop") return (th.S && th.S.how === "run") || (th.t > -0.36 && C.v >= 2.2 && !(th.S && th.S.how === "drift"));
  return false;
}

function take(D, C, first, dt = 0) {
  D.on = true; D.stage = "drop"; D.why = ""; D.calm = 0; D.back = false; D.pulled = false; D.gH = D.gC = undefined;
  if (first) return;
  // Feet in the air come down where they were going.
  for (const ft of C.feet) {
    const S = ft.sw;
    if (!S || S.drop) continue;
    const rem = clamp((1 - S.u) * (S.dur || 0.2), 0.1, 0.22);
    begin(D, C, ft, { f: ft.i, t0: C.t - dt, t1: C.t + rem, to: [S.tx + C.vx * rem * 0.5, S.ty + C.vy * rem * 0.5, S.tyaw ?? ft.yaw], h: 0.02, kind: "settle", bx: 0, by: 0 }, 0, 0, true);
  }
}

function leave(D, C, why, first = false) {
  const was = D.on;
  D.on = false; D.stage = "off"; D.why = why; D.calm = 0; D.queue.length = 0; D.move = null;
  if (first) { D.w = 0; return; }
  if (!was) return;
  handBack(C);
}

// Steered across his drop so far that a planted foot cannot hold until
// its turn comes.
function stranded(D, C, t) {
  const G = D.G, u = G.u, off = hyp(D.dvx, D.dvy);
  if (off <= 0.8) return false;
  for (const ft of C.feet) {
    if (ft.sw) continue;
    let up = Infinity;
    for (let j = D.next; j < G.steps.length; j++) if (G.steps[j].f === ft.i) { up = G.steps[j].t0; break; }
    if (up - t <= 0.05) continue;
    // Where he will be over it by then, or soon.
    const a = Math.min(up - t, 0.12), x = ft.x - C.X - C.ox.x, y = ft.y - C.Y - C.oy.x;
    if (hyp(x, y) / u > 0.68 || hyp(x - D.dvx * a, y - D.dvy * a) / u > 0.72) return true;
  }
  return false;
}

// Gives the feet to the usual stepper as they are. A foot in the air
// keeps its pace and comes down where that stepper would put it.
function handBack(C) {
  const A = C.feet, k = C.k, moving = C.v > 0.6;
  for (const ft of A) {
    const S = ft.sw;
    if (!S || !S.drop) continue;
    const o = A[1 - ft.i], later = !!o.sw && (o.sw.drop ? o.sw.t1 > S.t1 : (1 - o.sw.u) * o.sw.dur > (1 - S.u) * S.dur);
    // Nearly down as he breaks out, it finishes its own step.
    const down = !!C.free && S.u > 0.75 && later;
    const rem = down ? clamp((1 - S.u) * S.dur, 0.06, 0.14) : clamp((1 - S.u) * S.dur, moving ? 0.14 : 0.12, moving ? (later || C.free ? 0.2 : 0.26) : 0.22), far = hyp(S.tx - ft.x, S.ty - ft.y) / k;
    let tx = S.tx, ty = S.ty;
    const nx = C.X + C.ox.x + C.vx * rem, ny = C.Y + C.oy.x + C.vy * rem, d = hyp(tx - nx, ty - ny) / (0.46 * k);
    if (d > 1) { tx = nx + (tx - nx) / d; ty = ny + (ty - ny) / d; }
    const sp = hyp(ft.vx || 0, ft.vy || 0), q = sp > 12 * k ? (12 * k) / sp : 1;
    ft.sw = { x: ft.x, y: ft.y, yaw: ft.yaw, l: ft.lift, heel: ft.heel, u: 0, dur: rem, h: Math.min(0.08, 0.02 + far * 0.08), to: null, tx, ty, tyaw: S.tyaw, set: true, by: [0, 0], g: 0,
      cv: [(ft.vx || 0) * q * rem, (ft.vy || 0) * q * rem] };
    if (!later) { C.lastLift = ft.i; C.sinceLift = Math.max(0, 0.3 - rem); }
  }
  // Setting off from a stand, the first step leaves at once.
  C.gait = moving && (A[0].sw || A[1].sw || C.v > 3) ? 1 : 0; C.rest = 0; C.fixing = false; C.chop = 0.5;
  C.n = Math.max(C.n, 1);
}

// Where a foot handed back in the air is at `u` of what was left of its
// step: on with the pace it had, then down onto its mark.
export function handedAt(S, ft, u) {
  const u2 = u * u, u3 = u2 * u, a = u3 - 2 * u2 + u, b = 3 * u2 - 2 * u3;
  ft.x = S.x + S.cv[0] * a + (S.tx - S.x) * b; ft.y = S.y + S.cv[1] * a + (S.ty - S.y) * b;
}

// ---- Body.
function steer(D, C, s, t, dt, line, first) {
  const G = D.G, P = G.P, u = G.u, b = bodyAt(G, t, D.b);
  const rel = clamp(wrap(line - DOWNFIELD), -0.65, 0.65);
  // Turned toward where he looks, a little in the drop and more once set.
  const set = smooth(G.last - 0.25, G.last + 0.5, t);
  const open = smooth(G.t0, G.first + 0.1, t);
  // In the drop his eyes turn him only a little.
  const lean2 = rel * lerp(rel < 0 ? 0.25 : 0.2, 0.8, set);
  let hip = DOWNFIELD - b.hip + lean2 * lerp(0.25, 0.7, set) * open + G.skew * 0.5 * b.go;
  let chest = DOWNFIELD - b.chest + lean2 * lerp(0.4, 0.85, set) * open;
  // Chest square to the snap until it is caught.
  const sq = G.R.from ? 0 : 1 - smooth(G.R.snap - 0.08, G.R.snap + 0.1, t);
  chest = lerp(chest, DOWNFIELD, sq);

  // Pocket moves square him up.
  const H = D.move;
  let square = 0, push = 0, dip = 0;
  if (H) {
    const x = (t - H.t0) / (H.t1 - H.t0);
    const env = smooth(-0.05, 0.3, x) * (1 - smooth(0.75, 1.6, x));
    square = H.kind === "pull" ? 0 : env * (H.kind === "climb" ? 0.45 : H.kind === "slide" ? 0.2 : 0.18);
    push = Math.sin(Math.PI * clamp(x, 0, 1));
    dip = Math.sin(Math.PI * clamp(x * 1.6, 0, 1)) * (1 - smooth(0.5, 0.7, x));
  }
  const kk = first ? 1 : damp(0.08, dt);
  D.square += (square - D.square) * kk; D.push += (push - D.push) * kk; D.dip += (dip - D.dip) * kk;
  hip += D.square; chest += D.square * 0.8;
  // No further round than lets his head stay downfield.
  if (chest < DOWNFIELD - 1.52) chest = lerp(chest, Math.max(chest, DOWNFIELD - 1.52), 1 - set);
  chest = hip + clamp(chest - hip, -0.2, 0.8);
  D.hip = hip; D.chest = chest; D.twist = b.twist; D.go = b.go;
  // In a shuffle the front knee stays over that foot, toward the line.
  D.knee = G.style === "shuffle" && !G.crossedEnd ? 0.35 * open * (1 - smooth(G.last + 0.2, G.last + 0.8, t)) : 0;

  // Weight alive in the pocket: a slow shift between the feet and a soft
  // give in the knees.
  const ph = chance(G.R.seed, 90) * 6.28, alive = smooth(G.last + 0.2, G.last + 0.9, t);
  const shift = Math.sin(t * 2.3 + ph) * 0.7 + Math.sin(t * 3.7 + ph * 2) * 0.3;
  const give = 0.5 + 0.5 * Math.sin(t * 8.2 + ph + 0.6 * Math.sin(t * 1.9));
  D.give = give * alive;

  // A move out of the stop lifts him off the back leg.
  const lift = D.moved && G.adjust ? smooth(D.moved, D.moved + 0.3, t) : 0;
  D.h = lerp(b.h, 0.955, lift * b.sink) - 0.008 * give * alive - 0.014 * D.dip + 0.006 * D.push;
  D.pulse = D.push;

  // Offset of the hips.
  // The hips follow through a spring, so the planned shift is asked early.
  let back = b.back + (first ? 0 : G.shift(t + 0.07) - G.shift(t)) + 0.035 * shift * alive;
  let ox = (P.ux * back + G.cx * b.side) * u, oy = (P.uy * back + G.cy * b.side) * u;
  if (D.stage === "pocket") {
    // Over the middle of his feet, and carried into a move.
    const [L, R] = C.feet, lx = L.sw ? L.sw.tx : L.x, ly = L.sw ? L.sw.ty : L.y, rx = R.sw ? R.sw.tx : R.x, ry = R.sw ? R.sw.ty : R.y;
    const cx = (lx + rx) / 2 - C.X, cy = (ly + ry) / 2 - C.Y, n = hyp(cx, cy), q = (n > 0.2 * u ? (0.2 * u) / n : 1) * 0.6;
    const c = Math.cos(D.line), sn = Math.sin(D.line), f = -(back - G.rest) * u - 0.01 * u;
    const tx = cx * q + c * f + D.px * 0.05 * u * D.push, ty = cy * q + sn * f + D.py * 0.05 * u * D.push;
    // Held on the back leg through the stop, unless a move takes him on.
    let from = G.adjust ? G.adjust.t0 : Math.min(G.done, D.since);
    if (D.moved) from = Math.min(from, D.moved);
    if (D.kept) from += 0.5;
    const mix = D.back ? 1 : smooth(from, from + 0.4, t);
    ox = lerp(ox, tx, mix); oy = lerp(oy, ty, mix);
  }
  D.ox = ox; D.oy = oy;

  // Lean: a few degrees toward the line, a little over his toes.
  const fc = Math.cos(chest), fs = Math.sin(chest), lc = Math.cos(DOWNFIELD + rel * 0.5), ls = Math.sin(DOWNFIELD + rel * 0.5);
  const lean = b.lean - 0.1 * b.sink * lift + 0.04 * alive;
  D.lx = lc * lean * 0.8 + fc * 0.04 + D.px * 0.08 * D.push;
  D.ly = ls * lean * 0.8 + fs * 0.04 + D.py * 0.08 * D.push;
}

// Follows a planned turn closely, closing whatever gap there was.
export function trackTurn(D, S, g, key, dt) {
  if (D.snap) { S.x = g; S.v = 0; D[key] = g; return g; }
  if (dt <= 0) return S.x;
  const prev = D[key], ff = prev === undefined ? 0 : clamp(wrap(g - prev) / dt, -12, 12);
  D[key] = g;
  const e = wrap(g - S.x) - ff * dt;
  // Out of a mesh he comes round over the two steps.
  const most = D.pulled ? 6.5 : 10;
  const want = clamp(ff + clamp(e * 9, -7, 7), -most, most);
  S.v += clamp(want - S.v, -160 * dt, 160 * dt);
  S.x += S.v * dt;
  return S.x;
}

// ---- Feet.
function begin(D, C, ft, st, ox, oy, quiet = false) {
  const tx = st.to[0] + ox, ty = st.to[1] + oy, dur = Math.max(0.05, st.t1 - st.t0);
  // Taken over in the air, it keeps the pace it had.
  let cv = null;
  if (ft.sw && !ft.sw.drop) {
    const vx = ft.vx || 0, vy = ft.vy || 0, sp = hyp(vx, vy), most = 12 * C.k, q = (sp > most ? most / sp : 1) * dur;
    cv = [vx * q, vy * q];
  }
  ft.sw = { cv, drop: st, A: [ft.x, ft.y, ft.yaw, ft.lift, ft.heel], x: ft.x, y: ft.y, yaw: ft.yaw, l: ft.lift, heel: ft.heel, u: 0, dur, h: st.h,
    to: null, tx, ty, tyaw: st.to[2], set: true, ox, oy, t0: st.t0, t1: st.t1 };
  if (!quiet) { C.lastLift = ft.i; C.sinceLift = 0; C.rest = 0; C.n++; }
}

// Heel of a planted foot at t in the drop.
function heelAt(G, i, t) {
  const L = G.steps;
  let up = Infinity, down = -Infinity;
  for (let j = 0; j < L.length; j++) {
    if (L[j].f !== i) continue;
    if (L[j].t0 > t) { up = L[j].t0; break; }
    down = L[j].t1;
  }
  if (!i && up === Infinity && G.adjust && G.adjust.t0 > t) up = G.adjust.t0;
  const rest = lerp(0, 0.08, smooth(0, 0.3, t));
  // Pushes off before it leaves.
  const push = up < Infinity ? smooth(0.16, 0, up - t) * (down > -Infinity ? 0.32 : 0.26) : 0;
  // The front heel stays light while the weight is back.
  const off = G.adjust ? G.adjust.t0 : G.last + 0.3;
  const light = i ? 0 : 0.32 * smooth(G.last - 0.05, G.last + 0.15, t) * (1 - smooth(off, off + (G.adjust ? 0.2 : 0.5), t));
  return rest + Math.max(push, light);
}

// Lays the feet where the plan has them at t.
function layAt(D, C, t) {
  const G = D.G;
  for (const ft of C.feet) {
    let p = G.from[ft.i], cur = null, down = 1;
    for (const st of G.steps) {
      if (st.f !== ft.i || st.t0 >= t) continue;
      if (st.t1 > t) { cur = st; break; }
      p = st.to; down = t - st.t1;
    }
    ft.x = p[0] + D.ex; ft.y = p[1] + D.ey; ft.yaw = p[2]; ft.lift = 0; ft.sw = null; ft.down = down; ft.vx = ft.vy = 0;
    ft.heel = heelAt(G, ft.i, cur ? cur.t0 : t);
    if (cur) { begin(D, C, ft, cur, D.ex, D.ey); pose(D, ft, t); }
  }
  C.n = D.next; C.lastLift = D.next ? G.steps[D.next - 1].f : -1; C.sinceLift = D.next ? t - G.steps[D.next - 1].t0 : 9;
}

function pose(D, ft, t) {
  const S = ft.sw, x = clamp((t - S.t0) / (S.t1 - S.t0), 0, 1), o = swingAt(S.drop, S.A, S.tx, S.ty, x, D.o, S.cv);
  S.u = x; ft.x = o.x; ft.y = o.y; ft.yaw = o.yaw; ft.lift = o.lift; ft.heel = o.heel;
  if (x >= 1) { ft.x = S.tx; ft.y = S.ty; ft.lift = 0; ft.sw = null; ft.down = 0; }
}

// The throw has taken his feet.
export function dropTaken(C) {
  const D = C.drop;
  if (D && D.on) { D.on = false; D.stage = "off"; D.why = "throw"; D.queue.length = 0; D.move = null; D.calm = 0; }
}

// Steps his feet. Returns true while this has them.
export function dropFeet(C, m, dt, init) {
  const D = C.drop;
  if (!D || !D.on) return false;
  const G = D.G, t = C.t, A = C.feet, u = G.u;
  for (const ft of A) { ft.px = ft.x; ft.py = ft.y; }
  C.sinceLift += dt; C.rest += dt;

  if (D.stage === "drop") {
    while (D.next < G.steps.length && G.steps[D.next].t0 <= t) {
      const st = G.steps[D.next++], ft = A[st.f];
      // Where he will be off the plan by the time it lands.
      let ox = D.ex, oy = D.ey;
      if (G.P.guess || D.riding) {
        const rem = st.t1 - t, lim = (D.riding ? 0.6 : 0.3) * u;
        ox = D.rx + clamp(D.dvx * rem, -lim, lim); oy = D.ry + clamp(D.dvy * rem, -lim, lim);
      }
      if (t - st.t0 > 0.06) begin(D, C, ft, { ...st, t0: t, t1: Math.max(st.t1, t + 0.16) }, ox, oy);
      else begin(D, C, ft, st, ox, oy);
    }
    C.gait = t < G.last ? 1 : 0;
  } else pocket(D, C, D.s, t, dt);

  let sw = 0, bob = 0;
  for (const ft of A) {
    const S = ft.sw;
    if (S && S.drop) {
      // A landing follows him a little if he strays from the plan.
      if (D.stage === "drop" && (D.riding || G.P.guess) && S.drop.i !== undefined && S.u < 0.9) {
        const rem = Math.max(0, S.t1 - t), lim = (D.riding ? 0.6 : 0.3) * u;
        let mx = (D.rx + clamp(D.dvx * rem, -lim, lim) - S.ox), my = (D.ry + clamp(D.dvy * rem, -lim, lim) - S.oy);
        const kk = damp(0.04, dt) * (1 - smooth(0.7, 0.9, S.u));
        mx *= kk; my *= kk;
        const n = hyp(mx, my), most = (6 * u * dt) / Math.max(0.3, ease(S.u));
        if (n > most) { mx *= most / n; my *= most / n; }
        S.ox += mx; S.oy += my;
        S.tx = S.drop.to[0] + S.ox; S.ty = S.drop.to[1] + S.oy;
      } else if (D.stage === "drop" && S.u < 0.6 && !G.P.guess && !D.riding) {
        const kk = damp(0.08, dt) * (1 - smooth(0.3, 0.6, S.u));
        S.ox += (D.ex - S.ox) * kk; S.oy += (D.ey - S.oy) * kk;
        S.tx = S.drop.to[0] + S.ox; S.ty = S.drop.to[1] + S.oy;
      }
      pose(D, ft, t);
      const arc = Math.sin(Math.PI * S.u);
      sw += ft.sg * (2 * S.u - 1) * arc; bob += arc * arc;
      continue;
    }
    ft.sw = null;
    ft.down += dt;
    let heel;
    if (D.stage === "drop") heel = heelAt(G, ft.i, t);
    else {
      heel = 0.08 + 0.06 * D.give;
      for (const q of D.queue) if (q.f === ft.i) { heel = Math.max(heel, 0.08 + 0.3 * smooth(0.14, 0, q.t0 - t)); break; }
      if (!ft.i && !D.moved && !D.back) heel = Math.max(heel, heelAt(G, 0, t));
    }
    ft.heel = init ? heel : ft.heel + (heel - ft.heel) * damp(0.035, dt);
    // Pivots on the ball of the foot when the hips have turned past it.
    const d = wrap(ft.yaw - C.hip.x), lim = 1.0;
    if (Math.abs(d) > lim) {
      const toe = m.sk.sides[ft.i].toeOff[2] * C.k, ax = Math.cos(ft.yaw) * toe, ay = Math.sin(ft.yaw) * toe;
      ft.yaw -= clamp(d - Math.sign(d) * lim, -7 * dt, 7 * dt);
      ft.x += ax - Math.cos(ft.yaw) * toe; ft.y += ay - Math.sin(ft.yaw) * toe;
    }
  }
  if (D.stage === "drop" && D.next >= G.steps.length && !A[0].sw && !A[1].sw && t >= G.done) settleIn(D, C, D.s, t, C.line.x, false);
  if (dt > 0) for (const ft of A) { ft.vx = (ft.x - ft.px) / dt; ft.vy = (ft.y - ft.py) / dt; }
  C.swing += (clamp(sw * 1.5, -1, 1) - C.swing) * damp(0.05, dt);
  C.bob += (Math.min(bob, 1) - 0.5 - C.bob) * damp(0.04, dt);
  return true;
}

// ---- The pocket.
const lineOf = (line) => DOWNFIELD + clamp(wrap(line - DOWNFIELD), -0.65, 0.65) * 0.7;

// `placed`: lay the feet about where he is, rather than keep the drop's.
function settleIn(D, C, s, t, line, placed) {
  const G = D.G, u = G.u;
  D.stage = "pocket"; D.since = t; D.queue.length = 0; D.move = null; D.still = 0; C.gait = 0; D.moved = 0; D.kept = false;
  D.line = placed ? lineOf(line) : DOWNFIELD;
  D.gx = D.gy = 0;
  // Moves already over are behind him.
  const h = moveBefore(s, t);
  D.seen = h && (t > hitchEnd(h) - 0.1 || h.t0 < G.last - 0.3) ? h.t0 : -1;
  if (!hitchesOf(s)) {
    // The rhythm he would have kept.
    const B = rhythm(D, s);
    D.beats = 0;
    while (D.beats < B.length && B[D.beats] < t - 0.1) { if (placed) D.gy += B.gain * u; D.beats++; }
  }
  D.ax = C.X + D.gx; D.ay = C.Y + D.gy;
  // The drop's feet stand about where it ends, though he is still drifting there.
  if (!placed) { D.ax = G.end[0] + D.ex; D.ay = G.end[1] + D.ey; D.rest = t + 0.6; }
  else D.rest = 0;
  D.slack = placed ? 0 : 0.15;
  // Out of the long stop the front foot comes in to the set.
  if (!placed && G.adjust) {
    const A = G.adjust, t0 = Math.max(A.t0, t);
    D.queue.push({ ...A, t0, t1: t0 + (A.t1 - A.t0), to: [A.to[0] + D.ex, A.to[1] + D.ey, A.to[2]], share: 1 });
  }
  // Taken up late, the step back is still played.
  if (h && h.kind === "pull" && t < hitchEnd(h) + 0.3 && !D.lay) D.seen = -1;
  if (h && D.seen < 0) {
    const x = ease((t - h.t0) / (hitchEnd(h) - h.t0));
    D.ax = C.X - h.dx * x; D.ay = C.Y - h.dy * x; D.rest = 0;
  }
  if (placed && D.lay) {
    for (const ft of C.feet) { const g = setSpot(ft.i, D.ax, D.ay, D.line, u, D.spot); ft.x = g[0]; ft.y = g[1]; ft.yaw = g[2]; ft.lift = 0; ft.heel = 0.08; ft.sw = null; ft.down = 1; ft.vx = ft.vy = 0; }
  }
  D.lay = false;
}

// Without recorded moves he hitches up a little on the beats of his read.
function rhythm(D, s) {
  const G = D.G;
  if (G.rhythm) return G.rhythm;
  const B = [], src = Array.isArray(s.beats) ? s.beats : [];
  let last = Math.max(G.done + 0.1, G.last + 0.3, G.adjust ? G.adjust.t1 : 0);
  for (let i = 1; i < src.length && B.length < 2; i++) {
    const at = Math.max(src[i] - 0.2 + vary(G.R.seed, 100 + i, 0.04), last + (B.length ? 0.6 : 0.1));
    if (!Number.isFinite(at)) continue;
    B.push(at); last = at;
  }
  B.gain = 0.09;
  return (G.rhythm = B);
}

function queue(D, f, t0, dur, x, y, line, wide, h, kind = "gather", share = 1) {
  const g = setSpot(f, x, y, line, D.G.u, [0, 0, 0], wide);
  D.queue.push({ f, t0, t1: t0 + dur, to: g, h: h * D.G.size, kind, bx: 0, by: 0, share });
}

// A foot in the air goes on to another mark, keeping the pace it had and
// clearing the ground by as much as the way there asks.
function carryOn(D, C, ft, to, t, dur) {
  const vx = ft.vx || 0, vy = ft.vy || 0, sp = hyp(vx, vy), most = 8 * C.k, q = (sp > most ? most / sp : 1) * dur;
  const h = Math.min(0.065, 0.02 + (0.15 * hyp(to[0] - ft.x, to[1] - ft.y)) / D.G.u) * D.G.size;
  begin(D, C, ft, { f: ft.i, t0: t, t1: t + dur, to, h, kind: "settle", bx: 0, by: 0, onward: true }, 0, 0, true);
  ft.sw.cv = [vx * q, vy * q];
}

// Lays out the steps of one move from where he is to (x, y).
function startMove(D, C, h, t) {
  const u = D.G.u, T = clamp(hitchEnd(h) - h.t0, 0.36, 1.2), n = hyp(h.dx, h.dy), len = n / u;
  const kind = h.kind === "climb" || h.kind === "slide" || h.kind === "hitch" || h.kind === "pull" ? h.kind : len > 0.75 ? "climb" : "hitch";
  const c = Math.cos(D.line), sn = Math.sin(D.line);
  D.px = n > 1e-3 ? h.dx / n : c; D.py = n > 1e-3 ? h.dy / n : sn;
  const x0 = D.ax, y0 = D.ay, x1 = x0 + h.dx, y1 = y0 + h.dy;
  D.move = { t0: h.t0, t1: h.kind === "pull" ? Math.max(h.t0 + T, t + 0.5) : h.t0 + T, dx: h.dx, dy: h.dy, kind, est: !!h.est, ghost: !!h.ghost, x0, y0, x1, y1 };
  // A front foot still out from the stop, or on its way in, is gathered
  // in this move.
  const out = D.queue.length > 0 && !!D.queue[0].adjust, L = C.feet[0];
  const coming = !!L.sw && !!L.sw.drop && !!L.sw.drop.adjust && L.sw.u < 0.8;
  if (!D.moved) D.moved = t;
  D.queue.length = 0;
  const t0 = Math.max(h.t0, t), left = Math.max(0.3, h.t0 + T - t0);
  const fwd = D.px * c + D.py * sn;
  const at = (f) => [lerp(x0, x1, f), lerp(y0, y1, f)];
  const lift = clamp(0.05 + len * 0.05, 0.055, 0.1);
  if (kind === "pull") {
    // Out of the mesh: the back foot reaches back and plants, then the
    // front foot gathers into the set. A front foot in the air leads.
    const T2 = clamp(left, 0.46, 0.54), A = C.feet;
    const f = A[0].sw && !A[1].sw && A[0].sw.u < 0.6 ? 0 : 1;
    let at0 = t0;
    for (const i of [f, 1 - f]) {
      const ft = A[i], g = setSpot(i, x1, y1, D.line, u, [0, 0, 0]), far = hyp(g[0] - ft.x, g[1] - ft.y) / u;
      const dur = clamp(T2 * 0.54 + Math.max(0, far - 0.45) * 0.2, 0.25, 0.36);
      if (ft.sw) carryOn(D, C, ft, g, t, dur);
      else queue(D, i, at0, dur, x1, y1, D.line, 1, clamp(0.05 + far * 0.06, 0.06, 0.1), i ? "plant" : "gather");
      // Turned well away from the set, the other foot cannot wait as long.
      const twist = Math.abs(wrap(A[1 - i].yaw - (D.line - BASE.hip)));
      at0 += dur * lerp(0.75, 0.5, smooth(1.2, 2, twist));
    }
  } else if (kind === "hitch" && len < 0.9) {
    // Off the back foot, which comes under him; then the front foot resets.
    const T2 = clamp(left * 0.85, 0.36, 0.5), d = T2 * 0.52;
    const home = setSpot(0, x1, y1, D.line, u, [0, 0, 0]);
    if (coming) {
      carryOn(D, C, L, home, t, Math.max(0.18, d));
      queue(D, 1, t0 + 0.1, d * 1.1, x1, y1, D.line, 1, lift);
    } else if (out && hyp(home[0] - L.x, home[1] - L.y) / u < 0.1) {
      // The front foot already stands where this move would put it.
      queue(D, 1, t0, d * 1.2, x1, y1, D.line, 1, lift);
    } else if (out && D.G.crossedEnd) {
      // Opens the front foot to its own side first.
      queue(D, 0, t0, d, x1, y1, D.line, 1, lift);
      queue(D, 1, t0 + T2 * 0.46, T2 * 0.54, x1, y1, D.line, 1, lift);
    } else {
      queue(D, 1, t0, d, x1, y1, D.line, 0.75, lift);
      queue(D, 0, t0 + T2 * 0.46, T2 * 0.54, x1, y1, D.line, 1, lift);
    }
  } else if (kind === "climb" && fwd > 0.5 && len > 0.55 && len < 1.4) {
    // Up into the pocket in three quick steps: the front foot leads, the
    // back foot comes through under him, the front foot sets.
    const T3 = clamp(left, 0.5, 0.8), d = T3 * 0.34, share = out ? 0.75 : 0.6;
    const [xa, ya] = at(share);
    if (coming) carryOn(D, C, L, setSpot(0, xa, ya, D.line, u, [0, 0, 0]), t, Math.max(0.18, d));
    else queue(D, 0, t0, d, xa, ya, D.line, 1, lift, "gather", share);
    queue(D, 1, t0 + T3 * 0.2, T3 * 0.42, x1, y1, D.line, 0.8, lift);
    queue(D, 0, t0 + T3 * 0.6, d, x1, y1, D.line, 1, lift * 0.85);
  } else if (len < 0.6) {
    // A short slide: the near foot opens and the far one follows.
    const side = -D.px * sn + D.py * c, f = out && D.G.crossedEnd ? 0 : fwd < -0.5 ? 1 : fwd > 0.5 ? 0 : side > 0 ? 0 : 1;
    const T2 = clamp(left * 0.85, 0.36, 0.5), d = T2 * 0.52;
    if (coming) {
      carryOn(D, C, L, setSpot(0, x1, y1, D.line, u, [0, 0, 0]), t, Math.max(0.18, d));
      queue(D, 1, t0 + 0.1, d * 1.1, x1, y1, D.line, 1, lift);
    } else {
      queue(D, f, t0, d, x1, y1, D.line, 1, lift);
      queue(D, 1 - f, t0 + T2 * 0.46, T2 * 0.54, x1, y1, D.line, 1, lift);
    }
  } else {
    const count = clamp(Math.round(Math.max(len / 0.45, left / 0.27)), 2, 5);
    // The foot on the side he goes to leads; going forward the back foot pushes first.
    const side = -D.px * sn + D.py * c; // toward his left
    let f = fwd > 0.5 ? (len > 0.8 ? 0 : 1) : fwd < -0.5 ? 1 : side > 0 ? 0 : 1;
    if (kind === "climb" && fwd > 0.5) f = count % 2 ? 0 : 1;
    const gapT = left / (count + 0.25), d = Math.min(0.3, gapT * 1.2);
    if (coming) f = 1;
    for (let i = 0; i < count; i++) {
      const lastTwo = i >= count - 2, share = lastTwo ? 1 : Math.min(1, (i + 1.3) / count);
      const [x, y] = at(share);
      queue(D, f, t0 + i * gapT, d, x, y, D.line, lastTwo ? 1 : 0.8, lift, "gather", share);
      f = 1 - f;
    }
  }
  D.ax = x1; D.ay = y1; D.rest = 0; D.slack = 0;
}

function pocket(D, C, s, t, dt) {
  const G = D.G, u = G.u, A = C.feet;
  const th = C.th && !C.th.done && !C.th.quit ? C.th : null;
  let H = D.move;

  const h = moveBefore(s, t);
  if (h && h.t0 > D.seen) {
    D.seen = h.t0;
    const pull = h.kind === "pull";
    if (t < hitchEnd(h) + (pull ? 0.3 : -0.1)) {
      if (H && !H.ghost) { D.ax = C.X; D.ay = C.Y; }
      else { D.ax = C.X + D.gx; D.ay = C.Y + D.gy; }
      const x = ease((t - h.t0) / (hitchEnd(h) - h.t0));
      if (!h.est) { D.ax -= h.dx * x; D.ay -= h.dy * x; }
      // Drawn aside for the mesh, he comes back over his own spot.
      if (pull && hyp(D.ax - G.end[0], D.ay - G.end[1]) < 0.6 * Math.max(1, u)) { D.ax = G.end[0]; D.ay = G.end[1]; }
      startMove(D, C, h, t);
    }
  } else if (!hitchesOf(s) && !th && (!H || t > H.t1 + 0.1)) {
    const B = rhythm(D, s);
    if (D.beats < B.length && t >= B[D.beats]) {
      const late = t - B[D.beats]; D.beats++;
      if (late < 0.15) {
        const g = B.gain * u, dx = Math.cos(D.line) * g, dy = Math.sin(D.line) * g;
        D.gx += dx; D.gy += dy;
        startMove(D, C, { t0: t, t1: t + 0.45, dx, dy, kind: "hitch", ghost: true }, t);
      }
    }
  }
  H = D.move;
  const busy = !!H && (t < H.t1 || D.queue.length > 0);

  // An estimated move ends where he really stops.
  if (H && H.est && t > H.t0 + 0.1) {
    const rem = Math.max(0, H.t1 - t), sp = hyp(C.vx, C.vy), dec = (s.qb && s.qb.attrs && s.qb.attrs.decel) || 12;
    const run = Math.min(sp * rem * 0.6, (sp * sp) / (2 * dec));
    const ex = C.X + D.gx + (sp > 0.05 ? (C.vx / sp) * run : 0), ey = C.Y + D.gy + (sp > 0.05 ? (C.vy / sp) * run : 0);
    const mx = ex - D.ax, my = ey - D.ay;
    for (const q of D.queue) { q.to[0] += mx * q.share; q.to[1] += my * q.share; }
    D.ax = ex; D.ay = ey;
  }

  // Due steps.
  while (D.queue.length && D.queue[0].t0 <= t) {
    const q = D.queue[0], ft = A[q.f];
    if (ft.sw) break;
    // A throw about to take his feet strides from the base he has.
    if (q.adjust && th && (!th.P || !(th.P.ground >= 0) || th.P.ground < q.t1)) { D.queue.shift(); D.kept = true; D.rest = t + 0.5; continue; }
    D.queue.shift();
    const far = hyp(q.to[0] - ft.x, q.to[1] - ft.y) / u;
    if (!q.adjust && far < (q.kind === "settle" ? 0.08 : 0.04) && Math.abs(wrap(q.to[2] - ft.yaw)) < (q.kind === "settle" ? 0.45 : 0.3)) continue;
    if (t - q.t0 > 0.04) { const d = q.t1 - q.t0; q.t0 = t; q.t1 = t + Math.max(0.16, d - 0.04); }
    begin(D, C, ft, q, 0, 0);
  }
  if (H && !busy && t > H.t1 + 0.6) D.move = null;
  if (busy || A[0].sw || A[1].sw || th) { D.still = 0; return; }
  D.still += dt;

  // Drifted off his spot, or turned to another read: reset the feet.
  if (t < D.rest) return;
  const sp = hyp(C.vx, C.vy), dec = (s.qb && s.qb.attrs && s.qb.attrs.decel) || 12;
  const ahead = Math.min(0.25, sp / (2 * dec) + 0.08);
  const tx = C.X + D.gx + C.vx * ahead, ty = C.Y + D.gy + C.vy * ahead;
  const off = hyp(tx - D.ax, ty - D.ay) / u, want = lineOf(C.line.x), turned = Math.abs(wrap(want - D.line));
  let worst = 0, wi = 0;
  for (const ft of A) {
    const g = setSpot(ft.i, tx, ty, D.line, u, D.spot), e = hyp(g[0] - ft.x, g[1] - ft.y) / u;
    if (e > worst) { worst = e; wi = ft.i; }
  }
  const moving = sp / u > 0.6;
  if ((off > 0.2 && (moving || D.still > 0.05)) || (turned > 0.36 && D.still > 0.25) || (worst > 0.3 + D.slack && D.still > 0.15)) {
    const dx = tx - D.ax, dy = ty - D.ay, n = hyp(dx, dy) || 1;
    D.line = want;
    if (off > 0.2) {
      startMove(D, C, { t0: t, t1: t + 0.42, dx, dy, kind: Math.abs(dy / n) > 0.7 && dy > 0 ? "hitch" : "slide", est: moving }, t);
    } else {
      D.ax = tx; D.ay = ty; D.px = D.py = 0; D.slack = 0;
      const d = 0.24;
      queue(D, wi, t, d, tx, ty, D.line, 1, 0.055, "settle");
      queue(D, 1 - wi, t + d * 0.9, d, tx, ty, D.line, 1, 0.055, "settle");
    }
  }
}
