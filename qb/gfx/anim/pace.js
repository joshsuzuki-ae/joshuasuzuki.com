// How often each player is posed. A core given one of these (`core.pace`)
// leaves out work nobody sees and, with `lean`, poses distant, peripheral
// and nearly still players at a reduced rate. A core without one poses
// everyone in full on every frame.
//
// Left out either way, with the same poses to the last bit:
//   - the bridge under a stance that covers all of him
// Left out with `lean`:
//   - most steps of locomotion kept warm under a stance, or hidden under a
//     standing huddle pose
//   - most steps of the body under a block that contact owns outright; it
//     is posed at once when contact asks for it or lets go
//   - some steps of the source figure where nothing drawn reads it
//
// With `lean`, players off screen, far off, at the edge of the picture or
// standing still are posed about 30 times a second. Between poses their
// root moves on with them. Near players, the quarterback, the ball carrier,
// the target of a pass and anyone in contact keep every frame. Frames
// longer than 1/40 s are never thinned, so a 30 fps picture poses everyone.
import { copy, newPose } from "./skeleton.js";
import { readIntent, FREE } from "./intent.js";
import { bridge, createBridgeMemo } from "./bridge.js";
import { soften } from "./soften.js";
import { flightSeen } from "./layers/catch/flight.js";

const STEP = 0.05; // longest step a thinned visible player takes
const HALF = 1 / 30; // seconds between poses of a thinned player
const HIDDEN = 0.1; // longest a hidden body goes unposed
const NEAR = 6; // yards from the camera inside which everyone keeps every frame
const FAR = 12; // apparent yards beyond which a runner is thinned
const EDGE = 8; // ... and at the edge of the picture
const STILL = 6; // ... and standing nearly still
const REF = Math.tan((35 * Math.PI) / 180); // apparent yards are at a 70 degree view
const WARM = 0.5; // seconds locomotion settles under a stance before it is thinned

const REST = 1, HIDE = 2;

function stateOf(m) {
  return m.pace || (m.pace = {
    mode: 0, owed: 0, dt: 0, plan: 0, at: -1, slot: m.seed,
    sx: 0, sy: 0, fx: 0, fy: 0, face: 0, kind: "", rising: 0, floored: false,
    veil: false, veiled: false, kept: null, nKept: 0,
    J: null, jx: 0, jy: 0, jowed: 0, jwall: 0, jkind: "", jheld: false, arms: new Float64Array(12),
    warm: 0, warmOwed: 0, wx: 0, wy: 0, wf: 0, locoOwed: 0, hidden: 0, calm: 0, still: 0, wary: 0,
    info: null, ix: 0, iy: 0,
  });
}

function mv(v, dx, dy) { v[0] += dx; v[1] += dy; }
function shift(J, dx, dy) {
  mv(J.pelvis, dx, dy); mv(J.chest, dx, dy); mv(J.neck, dx, dy); mv(J.head, dx, dy);
  for (let i = 0; i < 2; i++) {
    const L = J.legs[i], A = J.arms[i];
    mv(L.hip, dx, dy); mv(L.knee, dx, dy); mv(L.ankle, dx, dy); mv(L.toe, dx, dy);
    mv(A.sh, dx, dy); mv(A.elbow, dx, dy); mv(A.hand, dx, dy);
  }
}
const put = (o, v) => { o[0] = v[0]; o[1] = v[1]; o[2] = v[2]; return o; };
const v3 = () => [0, 0, 0];
function cloneJ(o, J) {
  o ||= { pelvis: v3(), chest: v3(), neck: v3(), head: v3(), headUp: v3(), headFwd: v3(), spine: v3(), right: v3(), hipRight: v3(),
    legs: [0, 1].map(() => ({ hip: v3(), knee: v3(), ankle: v3(), toe: v3() })), arms: [0, 1].map(() => ({ sh: v3(), elbow: v3(), hand: v3() })), k: 1 };
  put(o.pelvis, J.pelvis); put(o.chest, J.chest); put(o.neck, J.neck); put(o.head, J.head);
  put(o.headUp, J.headUp); put(o.headFwd, J.headFwd); put(o.spine, J.spine); put(o.right, J.right); put(o.hipRight, J.hipRight);
  for (let i = 0; i < 2; i++) {
    const L = o.legs[i], A = o.arms[i], l = J.legs[i], a = J.arms[i];
    put(L.hip, l.hip); put(L.knee, l.knee); put(L.ankle, l.ankle); put(L.toe, l.toe);
    put(A.sh, a.sh); put(A.elbow, a.elbow); put(A.hand, a.hand);
  }
  o.k = J.k;
  return o;
}
function keepArms(S) {
  for (let i = 0; i < 2; i++) for (let c = 0; c < 3; c++) { const A = S.J.arms[i]; S.arms[i * 6 + c] = A.elbow[c] - A.sh[c]; S.arms[i * 6 + 3 + c] = A.hand[c] - A.sh[c]; }
}
function putArms(S) {
  for (let i = 0; i < 2; i++) for (let c = 0; c < 3; c++) { const A = S.J.arms[i]; A.elbow[c] = A.sh[c] + S.arms[i * 6 + c]; A.hand[c] = A.sh[c] + S.arms[i * 6 + 3 + c]; }
}

const huddler = (m) => { const A = m.react; return A && A.mode === "huddle" && A.h ? A.h : null; };
const faceOf = (it) => (Number.isFinite(it.pose.face) ? it.pose.face : Number.isFinite(it.p.facing) ? it.p.facing : 0) + (it.bend || 0);
const owns = (m) => m.owned >= 1 && m.mix >= 0.999 && !m.over && !m.mask && !m.keeps && !!m.took && m.took.kind === "block";

// Whether anything ties him to another body or to the ball.
function busy(m, it) {
  const I = m.intent, q = it.pose;
  if (m.owned > 0 || m.leaving > 0 || m.grip.on > 0 || I.ball.on || I.down || I.rising > 0 || I.partner || q.handTarget || q.engaged) return true;
  if (q.kind === "down" || q.kind === "catch" || q.kind === "block" || q.fall > 0.05 || q.fall < -0.05 || (m.qb && m.qb.on) || (m.pass && m.pass.on)) return true;
  const C = m.catcher, R = m.reach, V = m.coverage;
  if ((C && C.mode) || (R && (R.on || R.w > 0 || R.took >= 0)) || (V && V.on > 0 && V.hand > 0.02)) return true;
  return !!(m.runner && m.runner.on) || !!m.offX || !!m.offZ;
}

const record = () => ({ J: null, f: { x: 0, y: 0, face: 0, k: 1 }, memo: createBridgeMemo(), ctx: { about: [0, 0], down: 0, leanOnly: true, eyes: null }, dt: 0 });

export function createPace(core, { lean = false } = {}) {
  const counts = { men: 0, rest: 0, hide: 0, flush: 0, joints: 0, kept: 0, veil: 0, warm: 0, loco: 0 };
  const V = { on: false, x: 0, y: 0, z: 0, fx: 0, fy: 1, fz: 0, rx: 1, ry: 0, ux: 0, uy: 0, uz: 1, tv: 0.7, th: 1, k: 1 };
  let n = 0, go = false, ctx = null, play = null, dt = 0, wall = 0, scale = 1, holder = null, phase = "", huddle = false, replay = false, now = 0;
  let eyeX = 0, eyeY = 0, eyed = false, target = null, target2 = null, bx = 0, by = 0, ax = 0, ay = 0, air = false, hx = 0, hy = 0, chased = false;
  let kit = null, F = null, spare = null, flight = null;
  const ghost = { sk: null, base: null, fk: null, frame: null, before: null, cut: false, intent: { vx: 0, vy: 0 }, it: { J: {} } };

  function aim(l) {
    V.on = !!(l && l.fwd && l.fov > 0 && l.aspect > 0);
    if (!V.on) return;
    const f = l.fwd, fl = Math.hypot(f[0], f[1], f[2]) || 1;
    V.x = l.x; V.y = l.y; V.z = l.z; V.fx = f[0] / fl; V.fy = f[1] / fl; V.fz = f[2] / fl;
    const rl = Math.hypot(V.fx, V.fy);
    if (rl < 0.05) { V.on = false; return; } // looking straight down
    V.rx = V.fy / rl; V.ry = -V.fx / rl;
    V.ux = V.ry * V.fz; V.uy = -V.rx * V.fz; V.uz = V.rx * V.fy - V.ry * V.fx;
    V.tv = Math.tan((l.fov * Math.PI) / 360); V.th = V.tv * l.aspect; V.k = V.tv / REF;
  }

  const srcX = (m, it) => { const c = huddle && huddler(m); return c ? c.gx : it.x; };
  const srcY = (m, it) => { const c = huddle && huddler(m); return c ? c.gy : it.y; };
  const mine = (m, it) => it.headless || m.eyes || it.p === play.qb || it.p.pos === "QB" || (holder && holder.id === it.p.id);
  const nearEye = (x, y, r) => eyed && Math.hypot(x - eyeX, y - eyeY) < r * Math.max(1, scale);
  // Near where a pass comes down, or under its flight.
  function nearPass(x, y) {
    if (!air) return false;
    const k = Math.max(1, scale);
    if (Math.abs(x - bx) < 9.5 * k && Math.abs(y - by) < 9.5 * k) return true;
    const ux = bx - ax, uy = by - ay, l = ux * ux + uy * uy || 1, t = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / l));
    return Math.hypot(x - ax - ux * t, y - ay - uy * t) < 4 * k;
  }

  // Seconds between poses for a free player; 0 for every frame.
  function every(m, it, S) {
    if (!pace.lean || !V.on || wall * 2 > STEP + 1e-6) return 0;
    const id = it.p.id;
    if (id === target || id === target2 || (flight && flight.on && (id === flight.id || id === flight.other || id === flight.taker)) || S.calm < 0.1 || (it.pose.kind || "stand") !== S.kind || busy(m, it)) return 0;
    if (!huddle && it.v && phase !== "dead") return 0;
    if (huddle && !huddler(m)) return 0;
    const x = srcX(m, it) + (S.fx - S.sx), y = srcY(m, it) + (S.fy - S.sy), k = Math.max(1, scale);
    if (nearEye(x, y, NEAR) || nearPass(x, y)) return 0;
    if (chased && Math.hypot(x - hx, y - hy) < 5 * k) return 0;
    const dx = x - V.x, dy = y - V.y, dz = k - V.z, d = Math.hypot(dx, dy, dz);
    if (d < NEAR * k) return 0;
    const z = dx * V.fx + dy * V.fy + dz * V.fz, r = Math.abs(dx * V.rx + dy * V.ry), u = Math.abs(dx * V.ux + dy * V.uy + dz * V.uz);
    const room = 2.5 * k;
    if (z < -room || r - z * V.th > room * 1.3 || u - z * V.tv > room * 1.2) return HALF;
    const app = (d * V.k) / k;
    if (app >= FAR) return HALF;
    if (app >= EDGE && r > 0.8 * z * V.th) return HALF;
    if (app >= STILL && S.still > 0.3) return HALF;
    return 0;
  }

  // Whether this frame may pass without posing him. Players take turns.
  function may(S, gap, most) {
    if (S.owed + 2 * dt > most + 1e-4) return false;
    const per = Math.max(2, Math.round(gap / wall));
    return (n + S.slot) % per !== 0;
  }

  function plan(m, it, S) {
    if (!pace.lean || !go || m.fresh || m.cut || S.wary > 0 || mine(m, it)) return 0;
    if (Math.hypot(it.x - m.it.x, it.y - m.it.y) > 0.6 * Math.max(1, scale)) return 0;
    if (owns(m)) {
      if (S.hidden < 0.05 || m.grip.on > 0 || m.intent.down || it.pose.kind === "down" || (m.catcher && m.catcher.mode) || it.p.id === target || (m.qb && m.qb.on) || m.offX || m.offZ) return 0;
      return may(S, HIDDEN, HIDDEN) ? HIDE : 0;
    }
    const gap = every(m, it, S);
    return gap > 0 && may(S, gap, STEP) ? REST : 0;
  }

  // Whether the source figure may wait a frame though he is posed.
  function spareJ(m, it, S) {
    if (m.fresh || m.cut || mine(m, it)) return false;
    const q = it.pose, kind = q.kind || "stand";
    if (kind !== S.jkind || q.handTarget || q.engaged || it.v || it.glide || q.beaten || q.freed || q.free) return false;
    if (huddle) return !!m.react && m.react.mode === "huddle" && m.legs === 1 && (n + S.slot) % 4 !== 0;
    if (S.veiled && phase === "presnap") return (n + S.slot) % 4 !== 0;
    // On locomotion's legs alone, only the key of the figure is read.
    if (!FREE.has(kind) || kind === "rush" || kind === "carry" || q.reach > 0.03 || q.rise < 1 || it.joltV) return false;
    if (!(m.intent.key.startsWith("free") || m.intent.key.startsWith("still")) || m.intent.key.endsWith(":catch")) return false;
    if (m.legs !== 1 || m.top !== 1 || m.arm !== 0 || m.owned || m.leaving || S.calm < 0.2 || it.p.id === target || (m.catcher && m.catcher.mode) || nearPass(it.x, it.y)) return false;
    return (n + S.slot) % 3 !== 0;
  }

  function figure(it, S) {
    const cap = core.driver.captured, was = ctx.playDt;
    if (S.jowed > 0) ctx.playDt = was + S.jowed;
    S.J = cap.joints(it, ctx, now, scale);
    ctx.playDt = was;
    S.jowed = S.jwall = 0; S.jx = it.x; S.jy = it.y; S.jkind = it.pose.kind || "stand"; S.jheld = false;
    keepArms(S);
    counts.joints++;
    return S.J;
  }

  function pose(m, it, step, cut, old) {
    const S = stateOf(m), t = cut || m.fresh ? step : S.owed + step;
    S.owed = 0; S.mode = 0; S.dt = t; S.veil = false; S.info = null;
    if (cut || m.fresh) { S.locoOwed = 0; S.nKept = 0; S.hidden = 0; }
    kit.step(m, it, t, cut, old);
    m.dt = step;
    S.sx = srcX(m, it); S.sy = srcY(m, it); S.fx = m.frame.x; S.fy = m.frame.y; S.face = faceOf(it);
    const kind = it.pose.kind || "stand";
    const settled = !m.cut && (huddle || kind === S.kind) && (m.legs === 0 || m.legs === 1) && (m.top === 0 || m.top === 1) && (m.arm === 0 || m.arm === 1) && !m.soft.live;
    S.calm = settled ? S.calm + t : 0;
    S.still = !m.cut && m.intent.speed < 0.4 * Math.max(1, scale) ? S.still + t : 0;
    S.kind = kind; S.veiled = S.veil;
  }

  function flush(m) {
    const S = m.pace;
    if (!S || !S.mode) return m;
    const it = m.it, f = m.frame, b = m.before;
    // Back to how the frame found him.
    f.x = b.x; f.y = b.y; f.face = b.face;
    if (S.mode === HIDE) { m.intent.rising = S.rising; m.intent.floored = S.floored; }
    if (S.jheld) it.J = figure(it, S);
    S.mode = 0; S.owed -= dt; S.wary = 0.3;
    counts.flush++;
    pose(m, it, dt, false, null);
    return m;
  }

  // Brings soften's memory up to date with the figures left unbridged.
  function catchUp(m, S) {
    if (!S.nKept) return;
    const soft = m.soft;
    if (S.nKept > 2) soft.seen = 0;
    if (!spare || ghost.sk !== m.sk) spare = newPose(m.sk);
    for (let i = Math.min(2, S.nKept) - 1; i >= 0; i--) {
      const R = S.kept[i];
      ghost.sk = m.sk; ghost.base = spare; ghost.fk = bridge(m.sk, spare, R.J, R.f, R.memo, R.ctx).fk; ghost.frame = ghost.before = R.f;
      soften(soft, ghost, false, 0, R.dt);
    }
    S.nKept = 0;
  }

  const pace = {
    lean: !!lean, counts,
    // `k`: { F, step(m, it, dt, cut, old), tick() }.
    bind(k) { kit = k; F = k.F; },

    // ---- In the driver, before the source figures are made.
    begin(f, c, list, lens, d, w, cut, t, k, h) {
      n++; ctx = c; play = c.state; dt = d; wall = w; now = t; scale = k; holder = h;
      const same = play.phase === phase && !!c.huddle === huddle && !!c.replay === replay;
      phase = play.phase; huddle = !!c.huddle; replay = !!c.replay;
      go = same && !cut && d > 0 && w > 0 && !f.handover && !f.seek && !(f.tape && f.tape.paused);
      aim(lens);
      eyed = false;
      const e = f.eyes;
      if (e !== undefined && e !== null) {
        const p = play.byId && play.byId[e];
        if (p) { eyed = true; eyeX = p.x; eyeY = p.y; }
        for (let i = 0; i < list.length; i++) if (list[i].p.id === e) { eyed = true; eyeX = list[i].x; eyeY = list[i].y; break; }
      }
      const ti = play.throwInfo, b = play.ball;
      air = phase === "air" && !!b && !!b.target;
      target = (play.throwQueue && play.throwQueue.id) || (f.windup && f.windup.id) || (ti && (phase === "air" || phase === "dead") ? ti.targetId : null) || null;
      target2 = (air && b.targetId) || (play.catchFrom && play.catchFrom.id) || null;
      if (air) { bx = b.target.x; by = b.target.y; ax = b.from ? b.from.x : bx; ay = b.from ? b.from.y : by; }
      chased = !!h && (phase === "yac" || (phase === "live" && (!!play.qbRunner || play.tucked > 0)));
      if (chased) { hx = h.x; hy = h.y; }
    },
    joints(it) {
      const cap = core.driver.captured, m = core.men.get(it.p.id);
      if (!m) return cap.joints(it, ctx, now, scale);
      const S = stateOf(m);
      S.plan = m.tick === kit.tick() ? plan(m, it, S) : 0;
      S.at = n;
      if (pace.lean && go && S.J && !S.J.release && it.pose.kind !== "down" && S.jowed + 2 * (ctx.playDt || 0) <= HIDDEN + 1e-4 && S.jwall + 2 * wall <= HIDDEN + 1e-4 &&
        Math.hypot(it.x - S.jx, it.y - S.jy) < 0.8 && !nearEye(it.x, it.y, 5) && (S.plan ? (it.pose.kind || "stand") === S.jkind : spareJ(m, it, S)) && !cap.down(it.p.id)) {
        const dx = it.x - S.jx, dy = it.y - S.jy;
        if (dx || dy) { shift(S.J, dx, dy); S.jx = it.x; S.jy = it.y; }
        putArms(S);
        S.jowed += ctx.playDt || 0; S.jwall += wall; S.jheld = true;
        counts.kept++;
        return S.J;
      }
      if (ctx.snap) S.jowed = 0;
      return figure(it, S);
    },

    // ---- In the core, once the layers have seen the frame.
    framed() { flight = pace.lean ? flightSeen(F) : null; },
    // In place of step().
    step(m, it, d, cut, old) {
      const S = stateOf(m);
      counts.men++;
      S.hidden = owns(m) ? S.hidden + d : 0;
      if (S.wary > 0) S.wary -= d;
      let mode = S.at === n && !cut && !m.fresh && !old ? S.plan : 0;
      if (mode === REST && flight && flight.on && (m.id === flight.other || m.id === flight.taker)) mode = 0;
      S.plan = 0;
      if (!mode) { pose(m, it, d, cut, old); return; }
      const f = m.frame, b = m.before, I = m.intent;
      b.x = f.x; b.y = f.y; b.face = f.face; b.k = f.k;
      copy(m.prev, m.pose);
      m.it = it; m.cut = false; m.dt = d;
      f.x = S.fx + (srcX(m, it) - S.sx); f.y = S.fy + (srcY(m, it) - S.sy);
      if (mode === HIDE) {
        S.rising = I.rising; S.floored = I.floored;
        const legs = I.legs, why = I.why, over = I.over, src = I.source, turn = I.face - S.face;
        readIntent(I, it, F);
        I.legs = legs; I.why = why; I.over = over; I.source = src;
        I.x = f.x; I.y = f.y; f.face = I.face += turn;
        counts.hide++;
      } else counts.rest++;
      S.mode = mode; S.owed += d; S.dt = d;
      m.tick = kit.tick();
    },
    // Contact wants his own pose.
    need: (m) => (m && m.pace && m.pace.mode ? flush(m) : m),
    // Contact has answered for him.
    settle(m, c) {
      const S = m.pace;
      if (!S || !S.mode) return;
      if (S.mode === HIDE ? c && (c.w ?? 1) >= 1 && (c.mix ?? 1) >= 0.999 && !c.mask && !c.over && !c.keepBall && c.kind === "block" : !c) return;
      flush(m);
    },

    // ---- Inside step().
    // Whether the bridge is left out under a full stance. What it would
    // have been given is kept for soften's memory.
    veils(m, wL, cut, t, soft) {
      const S = m.pace;
      if (!S.veil || wL > 0 || cut || m.soft.live || !(t > 0) || t > 0.06 || (m.reach && m.reach.turned) || (m.qb && m.qb.on) || (m.pass && m.pass.on) || m.it.J.release) {
        S.veil = false;
        if (S.nKept) { if (cut || !(t > 0) || t > 0.06) S.nKept = 0; else catchUp(m, S); }
        return false;
      }
      counts.veil++;
      if (soft) {
        S.kept ||= [record(), record()];
        const R = S.kept[1], I = m.intent, f = m.frame;
        S.kept[1] = S.kept[0]; S.kept[0] = R;
        R.J = cloneJ(R.J, m.it.J);
        R.f.x = f.x; R.f.y = f.y; R.f.face = f.face; R.f.k = f.k;
        Object.assign(R.memo, m.memo);
        R.ctx.about[0] = I.x + m.about[0]; R.ctx.about[1] = I.y + m.about[1]; R.ctx.down = m.low;
        R.dt = t;
        S.nKept++;
      }
      return true;
    },
    // Seconds to step locomotion kept warm under a stance, or -1 to wait.
    warm(m, d, x, y, face) {
      const S = m.pace;
      if (!pace.lean) return d;
      if (!m.warm || !m.anim.started || Math.abs(x - S.wx) + Math.abs(y - S.wy) > 0.2 || Math.abs(face - S.wf) > 0.05) {
        S.warm = 0; S.warmOwed = 0; S.wx = x; S.wy = y; S.wf = face;
        return d;
      }
      S.warm += d;
      if (S.warm < WARM) return d;
      S.warmOwed += d;
      if (S.warmOwed < 0.25 && (n + S.slot) % 12 !== 0) { counts.warm++; return -1; }
      const t = Math.min(S.warmOwed, Math.max(d, STEP));
      m.anim.time += S.warmOwed - t;
      S.warmOwed = 0;
      return t;
    },
    // Seconds to step locomotion, or -1 to wait under a pose hiding all of it.
    loco(m, d, cut) {
      const S = m.pace, A = m.react, a = m.anim, t = S.locoOwed + d;
      if (pace.lean && A && A.mode === "huddle" && F.ctx.huddle && !cut && a.started && m.dressed && m.legs === 1 && m.top === 1 && A.w >= 1 && A.stand >= 1 && A.still && A.arms >= 1 && !A.snap && !A.ball &&
        A.B.live && A.B.planted && !A.B.keepFeet && A.B.arms[0].w >= 0.999 && A.B.arms[1].w >= 0.999 && m.intent.speed < 0.05 && !A.B.jump && !m.soft.live && !(m.trench && m.trench.w > 0) &&
        Math.abs(m.intent.x - a.x) + Math.abs(m.intent.y - a.y) < 0.05 && Math.cos(m.intent.face - a.heading) > 0.998 && t < 0.25 && (n + S.slot) % 10 !== 0) {
        S.locoOwed = t; counts.loco++;
        return -1;
      }
      if (!S.locoOwed) return d;
      S.locoOwed = 0;
      const u = Math.min(t, Math.max(d, STEP));
      a.time += t - u;
      return u;
    },
    // The report of a resting player, moved along with him.
    report(m, make) {
      const S = m.pace;
      if (S && S.mode === REST && S.info && !m.offX && !m.offZ) {
        const o = S.info, dx = m.frame.x - S.ix, dy = m.frame.y - S.iy;
        const at = (v) => [v[0] + dx, v[1] + dy, v[2]];
        const hands = [at(o.hands[0]), at(o.hands[1])];
        return { head: at(o.head), eye: at(o.eye), look: [o.look[0], o.look[1], o.look[2]], chest: at(o.chest), hands, ball: at(o.hands[1]), ballPose: null, ballSize: o.ballSize, kind: m.it.pose.kind, root: at(o.root), owned: 0, contact: null };
      }
      const o = make(m, m.size);
      if (S && !S.mode && pace.lean && !o.ballPose && !m.owned && !m.leaving && !m.offX && !m.offZ) { S.info = o; S.ix = m.frame.x; S.iy = m.frame.y; }
      return o;
    },
  };
  return pace;
}
