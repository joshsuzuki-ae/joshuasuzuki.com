// The helmet replay camera. Where he looks is baked from the whole tape:
// he takes the snap looking downfield, works through his reads, settles in
// one look on where he throws, and follows the ball and whoever has it.
// Sacks turn toward the rusher, scrambles look where he runs.
//
// Once the ball is gone the view stays about where he stood. Where men
// stand in the way it rises a little or takes a small step, and men left
// in the line of sight are eased aside (helmet-sight.js). The lens closes
// only as far as still feels like eyes. Every move comes to rest as the
// tape ends.
//
// The camera stands over his body at a steady height and his own body is
// left out, so the picture at a moment never depends on how the animation
// got there. Men who would come onto the lens are eased off it.
import { snapDuration, SNAP_TIME, UC_FRAMING, clearNearLens, restoreNearLens, uprightness } from "../view.js";
import { DOWNFIELD, SLOTS, HZ, clamp, lerp, smooth, smoother, tanHalf, fovOf, wrap, openArea, blur, rest, envelope, sampleAt, grid } from "./replay-tape.js";
import { chooseStand, clearSight, SIGHT } from "./helmet-sight.js";

export const HELMET_CAM = Object.freeze({
  eye: 1.8,
  read: 64, // lens while reading
  tight: 46, // closest lens on a far catch
  wide: 62,
  half: 8, // half height of view wanted at the subject, yards
  across: 54, // least width seen on an upright screen, degrees
  most: 96,
  turn: 0.85, // furthest he turns off downfield while reading
  lift: 1.0, // most the view rises to see over men once the ball is gone
  aside: 1.2, // most it steps aside for the same
  chase: 0, // it follows none of a run
  lead: 0.85, // how far from the receiver toward the landing he looks at the release
  leadMost: 0.55, // furthest off the receiver that may take his eyes, as a share of the half width seen
  settle: 0.7, // seconds over which every move comes to rest at the end
  hide: 1.5, // bodies nearer than this are left out once the ball is gone
  berth: 1.0, // and no body comes nearer than this at any time
  hitBerth: 1.7, // the man who brings him down stops where his face is seen
});

// The lens for a picture of this shape: an upright one is widened.
function lensScale(aspect) {
  if (aspect >= 1.3) return 1;
  return Math.max(1, tanHalf(HELMET_CAM.across) / (tanHalf(HELMET_CAM.read) * aspect));
}

export function bakeHelmet(play, shape) {
  const C = HELMET_CAM;
  const aspect = shape.aspect > 0 ? shape.aspect : 16 / 9;
  const calm = !!shape.calm;
  const area = openArea(shape);
  const scale = lensScale(aspect);
  const cap = Math.log(tanHalf(C.most));
  const lens = (deg) => Math.min(cap, Math.log(tanHalf(deg) * scale));
  const G = grid(play.len, 30);
  const N = G.n;
  const s = play.s;
  const P = {};
  const Q = {};
  const B = {};

  // ---- Where his eyes are.
  const X = G.make();
  const Y = G.make();
  const Z = G.make().fill(C.eye);
  const under = snapDuration(s) <= SNAP_TIME.center;
  // The moment the ball leaves him.
  const gone = play.thrown ? play.release : play.handed ? play.handoff : Infinity;
  const runs = play.takeoff >= 0 ? play.takeoff : Infinity;
  const leaves = Math.min(runs, play.left >= 0 ? play.left : Infinity);
  // Under center the view waits a step behind the line until the drop passes it.
  const held = G.make();
  if (under) {
    const floorY = play.los - UC_FRAMING.back;
    for (let i = 0; i < N; i++) {
      const t = G.t(i);
      if (t >= Math.min(gone, leaves, 1.4)) break;
      play.at(play.qb, t, P);
      if (P.y <= floorY) break;
      held[i] = P.y - floorY;
    }
  }
  const back = under ? blur(held, 0.08 * G.hz) : held;
  for (let i = 0; i < N; i++) {
    play.at(play.qb, G.t(i), P);
    X[i] = P.x;
    Y[i] = P.y - back[i];
  }
  const bearing = (i, x, y) => wrap(Math.atan2(y - Y[i], x - X[i]) - DOWNFIELD);
  const far = (i, x, y) => Math.hypot(x - X[i], y - Y[i]);
  const idx = (t) => clamp(Math.round(t * G.hz), 0, N - 1);

  // ---- Once the ball is gone: find a clear look at the man it went to.
  const sub = play.subject;
  // A shovel to a man beside him is watched as a handoff is.
  const shovel = play.thrown && !play.away && (play.flight < 4 || play.land.y < play.from.y - 0.5);
  const toss = play.thrown && !play.away && !shovel;
  const watches = (toss || shovel || play.handed) && sub !== play.qb;
  if (watches) {
    const eye = (t, out) => {
      const g = G.at(t);
      out.x = sampleAt(X, g);
      out.y = sampleAt(Y, g);
      out.z = C.eye;
      return out;
    };
    const stand = chooseStand(play, { gone, toss, eye, lift: calm ? C.lift * 0.6 : C.lift, aside: calm ? 0 : C.aside });
    for (let i = 0; i < N; i++) {
      const w = stand.w(G.t(i));
      X[i] += stand.x * w;
      Y[i] += stand.y * w;
      Z[i] = C.eye + stand.up * w;
    }
  }
  // The hit on a sack or a scramble is laid on later, so its height waits.
  const hitEnd = !calm && (play.kind === "sack" || (play.kind === "scramble" && play.tackler >= 0)) && play.other >= 0 && !watches && !toss && !play.away;
  // Carrying the ball himself, he stops shorter so the view stays with him.
  const halt = watches || play.away ? C.settle : 0.3;
  X.set(rest(X, G.hz, halt));
  Y.set(rest(Y, G.hz, halt));
  if (!hitEnd) Z.set(rest(Z, G.hz, C.settle));

  // ---- The read.
  const yaw = G.make();
  const pit = G.make();
  const fov = G.make();
  const roll = G.make();
  const readEnd = Math.min(gone, runs, play.kind === "sack" ? Math.max(0.3, play.end - 1.0) : Infinity, play.len);
  const share = calm ? 0.4 : lerp(0.6, 0.85, uprightness(aspect));
  const readYaw = (j, t) => {
    play.at(j, t, Q);
    const i = idx(t);
    // A man beside or behind him is read by the side he is on.
    const b = wrap(Math.atan2(Math.max(Q.y - Y[i], 5), Q.x - X[i]) - DOWNFIELD);
    return clamp(b * share, -C.turn, C.turn);
  };
  const goal = toss ? (play.target >= 0 ? play.target : sub) : -1;
  const aimYaw = (i, x, y) => clamp(bearing(i, x, y), -1.6, 1.6);
  const landYaw = play.thrown ? aimYaw(idx(play.release), play.land.x, play.land.y) : 0;
  // He looks where he throws. The receiver may sit off to one side of that
  // look, as far as keeps him well inside the picture.
  const halfW = Math.atan(Math.exp(lens(C.read - 3)) * aspect * (area.right - area.left));
  const reach = C.leadMost * halfW;
  let manYaw = landYaw;
  let castYaw = landYaw;
  if (toss) {
    play.at(goal, play.release, Q);
    manYaw = aimYaw(idx(play.release), Q.x, Q.y);
    castYaw = manYaw + clamp((landYaw - manYaw) * C.lead, -reach, reach);
  }
  // Which receivers he checks before the throw.
  const looks = [];
  const dwell = calm ? 1.5 : 1.0;
  const reads = play.thrown && !toss ? false : !play.handed;
  let settle = readEnd;
  if (play.thrown && !shovel) settle = Math.max(0, play.release - clamp(0.7 + Math.abs(castYaw) * 0.6, 0.7, 1.3));
  const room = settle - 0.25;
  const count = reads ? clamp(Math.floor(room / dwell), 0, 3) : 0;
  if (count > 0) {
    const order = [...play.reads, ...play.routes.filter((j) => !play.reads.includes(j))];
    const before = goal >= 0 && order.indexOf(goal) > 0 ? order.slice(0, order.indexOf(goal)) : [];
    const rest = order.filter((j) => j !== goal && !before.includes(j));
    const chosen = [];
    let prev = null;
    for (const j of [...before, ...rest]) {
      play.at(j, Math.min(play.len, 1.3), Q);
      if (Q.y < play.los + 1.5) continue;
      const b = readYaw(j, Math.min(settle, 1.3));
      // Skip a read that sits where the one before it, or the target, does.
      if (prev !== null && Math.abs(b - prev) < 0.2) continue;
      if (toss && Math.abs(b - castYaw) < 0.18 && chosen.length >= count - 1) continue;
      chosen.push(j);
      prev = b;
      if (chosen.length >= count) break;
    }
    const each = room / Math.max(1, chosen.length);
    chosen.forEach((j, n) => looks.push({ j, t0: 0.25 + n * each, t1: 0.25 + (n + 1) * each }));
  }
  // The last turn onto the target starts early enough to be unhurried.
  if (toss && looks.length) {
    const L = looks[looks.length - 1];
    const swing = Math.abs(castYaw - readYaw(L.j, L.t1));
    settle = Math.max(Math.min(settle, L.t0 + 0.5), play.release - clamp(0.7 + swing * 0.7, 0.7, 1.5));
  }

  const lookPitch = (i, x, y, z) => Math.atan2(z - Z[i], Math.max(4, far(i, x, y)));
  const fit = (d, half = C.half) => {
    const want = Math.log(half / Math.max(3, d));
    const lo = Math.log(tanHalf(calm ? Math.max(54, C.tight) : C.tight));
    const hi = Math.log(tanHalf(C.wide));
    const mid = (lo + hi) / 2;
    const span = (hi - lo) / 2;
    return Math.min(cap, mid + span * Math.tanh((want - mid) / span) + Math.log(scale));
  };
  // Heading of a runner, from where he will be shortly.
  const heading = (t) => {
    play.at(play.qb, t - 0.3, P);
    play.at(play.qb, t + 0.7, Q);
    const dx = Q.x - P.x;
    const dy = Q.y - P.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.8) return null;
    return clamp(wrap(Math.atan2(Math.max(dy, d * 0.4), dx) - DOWNFIELD) * 0.8, -0.9, 0.9);
  };

  // Where he looks while reading, before the turn onto the throw.
  const reading = (t) => {
    let y = 0;
    for (const L of looks) {
      const w = smoother((t - L.t0 + 0.15) / 0.75);
      if (w > 0) y = lerp(y, readYaw(L.j, Math.min(t, L.t1 + 0.6)), w);
    }
    if (play.left >= 0 && t > play.left && s.scramble && s.scramble.dir) {
      // Rolling out, he looks to that side.
      y = lerp(y, -Math.sign(s.scramble.dir) * 0.4, smoother((t - play.left) / 0.8) * 0.7);
    }
    return y;
  };
  // One settled look: the turn stops between the receiver and the landing
  // as near the landing as it can, and never past where he was looking.
  let fromYaw = 0;
  let endYaw = landYaw;
  let catchYaw = landYaw;
  if (toss) {
    fromYaw = reading(settle);
    const lo = Math.min(manYaw, landYaw);
    const hi = Math.max(manYaw, landYaw);
    const near = clamp(fromYaw, lo, hi);
    // Coming from the landing's side he stops at the landing; coming from
    // the receiver's side he goes most of the way.
    const beyond = (fromYaw - landYaw) * (landYaw - manYaw) >= 0;
    const aim = beyond ? landYaw : Math.abs(fromYaw - landYaw) < Math.abs(castYaw - landYaw) ? near : castYaw;
    // Stopping short of the receiver's side would only turn him back, so
    // there the receiver may sit a little further out.
    const most = beyond ? (aspect < 1 || area.right < 1 ? 0.6 : 0.72) * halfW : reach;
    castYaw = manYaw + clamp(aim - manYaw, -most, most);
    // What is left between that look and the landing is closed only as far
    // as the lens at the catch needs.
    play.at(sub, play.arrive, Q);
    const ia = idx(play.arrive);
    Q.x = lerp(Q.x, play.land.x, 0.5);
    Q.y = lerp(Q.y, play.land.y, 0.5);
    catchYaw = endYaw = aimYaw(ia, Q.x, Q.y);
    const turnsBack = (endYaw - castYaw) * (castYaw - fromYaw) < 0;
    const slack = (turnsBack ? 0.3 : 0.12) * Math.atan(Math.exp(fit(far(ia, Q.x, Q.y))) * aspect * (area.right - area.left));
    endYaw += clamp(castYaw - endYaw, -slack, slack);
  }

  const hitter = play.other;
  // Where the rusher comes from, judged once so the turn is one move.
  let hitYaw = 0;
  if (hitter >= 0) {
    const th = Math.max(0, play.end - 0.6);
    play.at(hitter, th, Q);
    hitYaw = bearing(idx(th), Q.x, Q.y);
  }
  // A handoff or shovel: he turns early to the side the back comes out on.
  let giveYaw = 0;
  if (watches && !toss) {
    const tg = Math.min(play.len, gone + 0.9);
    play.at(sub, tg, Q);
    const ig = idx(tg);
    giveYaw = clamp(wrap(Math.atan2(Math.max(Q.y - Y[ig], 3), Q.x - X[ig]) - DOWNFIELD), -0.9, 0.9) * (calm ? 0.5 : 0.8);
  }
  const base = -0.05 - 0.06 * uprightness(aspect);
  let lastYaw = 0;
  let lastHead = 0;
  let readHold = 0;
  for (let i = 0; i < N; i++) {
    const t = G.t(i);
    let y = 0;
    let p = base;
    let l = lens(C.read);
    if (under) {
      const keep = 1 - smooth(t / 0.5);
      l = lerp(l, lens(74), keep);
      p = lerp(p, base - 0.06, keep);
    }
    if (t <= gone) readHold = y = reading(t);
    else y = readHold;
    if (toss || play.away) {
      const T = Math.max(0.15, play.arrive - play.release);
      if (t < play.release) {
        const on = smoother((t - settle) / Math.max(0.25, play.release - settle + 0.1));
        y = lerp(toss ? lerp(y, fromYaw, smooth((t - settle) / 0.3)) : y, castYaw, on);
        l = lerp(l, lens(C.read - 3), on);
      } else if (play.away) {
        const u = clamp((t - play.release) / T, 0, 1);
        y = clamp(landYaw, -1.3, 1.3) * lerp(1, 0.85, smooth(u));
        p = lerp(base, 0.03, Math.sin(Math.PI * u));
        l = lens(C.read);
      } else if (t < play.arrive) {
        play.ball(t, B);
        play.at(sub, t, P);
        const u = (t - play.release) / T;
        // On from where he threw it to where it comes down.
        y = lerp(castYaw, endYaw, smooth(u / 0.85));
        const d = far(i, play.land.x, play.land.y);
        const low = lookPitch(i, play.land.x, play.land.y, 1.3);
        // Tip up part of the way after a high ball.
        const high = Math.atan2(B.z - Z[i], Math.max(8, far(i, B.x, B.y)));
        const room = 0.75 * Math.exp(lerp(lens(C.read - 3), fit(d), smooth((u - 0.15) / 0.85)));
        const need = Math.atan2(B.z - Z[i], Math.max(4, far(i, B.x, B.y))) - low - Math.atan(room * (area.bottom - area.top));
        p = lerp(base, low, smooth(u / 0.6)) + clamp(Math.max((high - low) * 0.6, need), 0, calm ? 0.22 : 0.34) * smooth(u / 0.15);
        l = lerp(lens(C.read - 3), fit(d), smooth((u - 0.15) / 0.85));
      } else {
        play.at(sub, t, P);
        let ax = P.x;
        let ay = P.y;
        if (!play.caught) {
          play.ball(t, B);
          const bd = Math.hypot(B.x - play.land.x, B.y - play.land.y);
          const kb = bd > 6 ? 6 / bd : 1;
          ax = lerp(P.x, lerp(play.land.x, B.x, 0.6 * kb), 0.5);
          ay = lerp(P.y, lerp(play.land.y, B.y, 0.6 * kb), 0.5);
        } else {
          const w = smooth((t - play.arrive) / 0.5);
          ax = lerp(lerp(P.x, play.land.x, 0.5), P.x, w);
          ay = lerp(lerp(P.y, play.land.y, 0.5), P.y, w);
        }
        const d = far(i, ax, ay);
        y = d > 2.5 ? bearing(i, ax, ay) + (endYaw - catchYaw) * (1 - smooth((t - play.arrive) / 1.2)) : lastYaw;
        p = lookPitch(i, ax, ay, play.caught ? 1.2 : 0.9);
        l = fit(d);
      }
    } else if (watches) {
      play.at(sub, t, P);
      const d = far(i, P.x, P.y);
      // He watches the back go once the back is out in front.
      const ready = smoother((t - gone + 0.6) / 0.9);
      const w = smooth((t - gone) / 0.6) * smooth((P.y - Y[i] + 0.5) / 3);
      const ahead = clamp(wrap(Math.atan2(Math.max(P.y - Y[i], 2.5), P.x - X[i]) - DOWNFIELD), -1.1, 1.1);
      y = lerp(lerp(y, giveYaw, ready), lerp(ahead, clamp(bearing(i, P.x, P.y), -1.1, 1.1), smooth((d - 5) / 5)), w);
      p = lerp(lerp(p, base - (calm ? 0.06 : 0.12), ready), lookPitch(i, P.x, P.y, 1.1), w);
      l = lerp(lerp(l, lens(calm ? 66 : 70), ready), fit(d, C.half * 1.25), w * smooth((t - gone - 0.6) / 1));
    } else {
      if (t >= runs - 0.3) {
        const hd = heading(Math.max(t, runs));
        if (hd !== null) lastHead = hd;
        const w = smoother((t - runs + 0.3) / 0.8);
        y = lerp(y, lastHead, w);
        p = lerp(p, base - 0.04, w);
        l = lerp(l, lens(66), w);
      }
      if (play.kind === "sack" && hitter >= 0) {
        // Turn to meet the rusher, as far round as a head goes. A blind-side
        // hit is only half met.
        const w = smoother((t - (play.end - 1.3)) / 1.1);
        const reach = clamp(hitYaw, -1.0, 1.0) * (Math.abs(hitYaw) > 2 ? 0.5 : 0.8);
        y = lerp(y, reach, w);
        p = lerp(p, base - 0.03, w);
        l = lerp(l, lens(70), w);
      }
      if (!calm && (play.kind === "sack" || (play.kind === "scramble" && play.tackler >= 0)) && hitter >= 0) {
        // The hit: a short dip and lean away from it.
        const hit = smooth((t - (Math.min(play.end, play.len - 0.15) - 0.3)) / 0.3);
        if (hit > 0) {
          Z[i] -= 0.2 * hit;
          roll[i] = 0.08 * (hitYaw > 0 ? -1 : 1) * hit;
          p += 0.05 * hit;
        }
      }
    }
    yaw[i] = lastYaw = i ? lastYaw + wrap(y - lastYaw) : y;
    pit[i] = clamp(p, -0.5, 0.36);
    fov[i] = l;
  }

  const sy = rest(blur(yaw, (calm ? 0.35 : 0.18) * G.hz), G.hz, C.settle);
  const sp = rest(blur(pit, (calm ? 0.4 : 0.22) * G.hz), G.hz, C.settle);
  const sf = blur(fov, (calm ? 0.6 : 0.35) * G.hz);
  const sz = rest(blur(Z, 0.06 * G.hz), G.hz, 0.15);
  const sr = rest(blur(roll, 0.06 * G.hz), G.hz, 0.15);

  // Keep a flying ball inside the picture.
  const openH = area.bottom - area.top;
  if (toss) {
    const more = G.make();
    for (let i = 0; i < N; i++) {
      const t = G.t(i);
      if (t < play.release + 0.2 || t > play.arrive) continue;
      play.ball(t, B);
      const bd = far(i, B.x, B.y);
      if (bd < 7) continue;
      const up = Math.atan2(B.z - sz[i], bd) - sp[i];
      const off = Math.abs(wrap(DOWNFIELD + sy[i] - Math.atan2(B.y - Y[i], B.x - X[i])));
      const need = Math.max(Math.tan(clamp(up, 0, 1)) / (openH * 0.8), Math.tan(clamp(off, 0, 1)) / (aspect * (area.right - area.left) * 0.8));
      more[i] = Math.max(0, Math.min(lens(70), Math.log(Math.max(1e-3, need))) - sf[i]);
    }
    const add = envelope(more, 0.3 * G.hz);
    for (let i = 0; i < N; i++) sf[i] = Math.min(cap, sf[i] + add[i]);
  }
  sf.set(rest(sf, G.hz, C.settle));

  // Seat what he watches in the middle of the open part of the picture.
  const lift = area.top + area.bottom - 1; // negative: above the middle
  const lean = area.left + area.right - 1; // negative: left of the middle
  const seat = rest(G.make().map((_, i) => (watches ? lerp(0.75, 1, smooth((G.t(i) - gone) / 0.6)) : 0.75)), G.hz, C.settle);
  for (let i = 0; i < N; i++) {
    const tv = Math.exp(sf[i]);
    sp[i] -= Math.atan(-lift * tv) * seat[i];
    sy[i] += Math.atan(lean * tv * aspect);
  }

  // ---- Bodies left out near the lens, as spans of time.
  const spans = [];
  if (watches || play.away) {
    const i0 = Math.round(gone * HZ);
    for (let j = 0; j < play.n; j++) {
      if (j === play.qb || j === play.carrier || j === sub) continue;
      let open = -1;
      let shut = -1;
      const close = () => {
        if (open >= 0) spans.push({ id: play.all[j].id, t0: open / HZ, t1: shut / HZ });
        open = -1;
      };
      for (let i = i0; i <= play.last; i++) {
        const g = idx(i / HZ);
        const d = Math.hypot(play.px(j, i) - X[g], play.py(j, i) - Y[g], Math.max(0, sz[g] - 2.2));
        if (d < C.hide) {
          if (open >= 0 && i - shut > 30) close();
          if (open < 0) open = Math.max(i0, i - 6);
          shut = Math.min(play.last + 1, i + 12);
        }
      }
      close();
    }
  }
  const hiddenAt = (id, t) => spans.some((h) => h.id === id && t >= h.t0 && t <= h.t1);

  // ---- A back crossing his hip on a play-action fake is eased aside, and
  // anyone else who reaches him is kept off the lens.
  const camAt = (t) => ({ x: sampleAt(X, G.at(t)), y: sampleAt(Y, G.at(t)) });
  const shifts = under && s.drop && s.drop.fake > 0 && !play.handed ? bakeShifts(play, camAt, Math.min(gone, leaves)) : [];
  if (watches) {
    clearSight(play, shifts, {
      gone,
      toss,
      pace: calm ? SIGHT.pace * 0.7 : SIGHT.pace,
      cam: (t, out) => {
        const g = G.at(t);
        out.x = sampleAt(X, g);
        out.y = sampleAt(Y, g);
        out.z = sampleAt(sz, g);
        return out;
      },
    });
  }
  keepOff(play, shifts, (t) => {
    const g = G.at(t);
    return { x: sampleAt(X, g), y: sampleAt(Y, g), z: sampleAt(sz, g), yaw: DOWNFIELD + sampleAt(sy, g) };
  }, hiddenAt);

  return {
    at(t, out = {}) {
      const g = G.at(t);
      out.x = sampleAt(X, g);
      out.y = sampleAt(Y, g);
      out.z = sampleAt(sz, g);
      out.yaw = DOWNFIELD + sampleAt(sy, g);
      out.pitch = sampleAt(sp, g);
      out.roll = sampleAt(sr, g);
      out.fov = fovOf(Math.exp(sampleAt(sf, g)));
      return out;
    },
    hide(t, into) {
      into.add(s.qb.id);
      for (const h of spans) if (t >= h.t0 && t <= h.t1) into.add(h.id);
      return into;
    },
    // Moves men aside for one draw; restoreShifts() puts them back.
    shift(t, state) {
      let out = null;
      for (const sh of shifts) {
        const f = clamp(t * HZ, 0, play.last);
        const i = Math.floor(f);
        const j = Math.min(play.last, i + 1);
        const x = lerp(sh.x[i], sh.x[j], f - i);
        const y = lerp(sh.y[i], sh.y[j], f - i);
        if (Math.abs(x) + Math.abs(y) < 1e-3) continue;
        const p = state.byId && state.byId[sh.id];
        if (!p) continue;
        (out ||= []).push([p, p.x, p.y]);
        p.x += x;
        p.y += y;
      }
      return out;
    },
  };
}

export function restoreShifts(shifts) {
  if (!shifts) return;
  for (const [p, x, y] of shifts) {
    p.x = x;
    p.y = y;
  }
}

const track = (play, id) => ({ id, x: new Float64Array(play.last + 1), y: new Float64Array(play.last + 1) });

// Pushes each man who comes within `berth` of the lens straight out from it.
function keepOff(play, shifts, camAt, hiddenAt) {
  const n = play.last + 1;
  const cams = [];
  for (let i = 0; i < n; i++) cams.push(camAt(i / HZ));
  for (let j = 0; j < play.n; j++) {
    if (j === play.qb) continue;
    const id = play.all[j].id;
    const R = j >= play.nO && !play.thrown && !play.handed ? HELMET_CAM.hitBerth : HELMET_CAM.berth;
    let sh = shifts.find((q) => q.id === id);
    let near = false;
    for (let i = 0; i < n && !near; i++) {
      const c = cams[i];
      if (c.z < 2.8 && Math.abs(play.px(j, i) - c.x) < R + 1 && Math.abs(play.py(j, i) - c.y) < R + 1) near = true;
    }
    if (!near) continue;
    const px = new Float64Array(n);
    const py = new Float64Array(n);
    let dx = 0;
    let dy = 1;
    let known = false;
    let any = false;
    for (let i = 0; i < n; i++) {
      const c = cams[i];
      const ox = play.px(j, i) + (sh ? sh.x[i] : 0) - c.x;
      const oy = play.py(j, i) + (sh ? sh.y[i] : 0) - c.y;
      const d = Math.hypot(ox, oy);
      const r = R * (1 - smooth((c.z - 2.2) / 0.6));
      if (d >= r + 0.6) {
        known = false;
        continue;
      }
      if (d > 0.45 * R || !known) {
        if (d > 0.05) {
          dx = ox / d;
          dy = oy / d;
        } else {
          dx = Math.cos(c.yaw);
          dy = Math.sin(c.yaw);
        }
        known = true;
      }
      if (d >= r || hiddenAt(id, i / HZ)) continue;
      // Out along the way he came from, to the edge of the berth.
      const along = ox * dx + oy * dy;
      const across = ox * ox + oy * oy - along * along;
      const push = Math.max(0, Math.sqrt(Math.max(0, r * r - across)) - along);
      px[i] = dx * push;
      py[i] = dy * push;
      any = true;
    }
    if (!any) continue;
    // Eased in ahead of time and out after, never short of what is needed.
    const mag = px.map((v, i) => Math.hypot(v, py[i]));
    const env = envelope(mag, 6);
    const ux = blur(px, 6);
    const uy = blur(py, 6);
    if (!sh) shifts.push((sh = track(play, id)));
    for (let i = 0; i < n; i++) {
      const u = Math.hypot(ux[i], uy[i]);
      if (u < 1e-4) {
        sh.x[i] += px[i];
        sh.y[i] += py[i];
        continue;
      }
      const m = Math.max(env[i], mag[i]);
      sh.x[i] += (ux[i] / u) * m;
      sh.y[i] += (uy[i] / u) * m;
    }
  }
}

// Runs view.js's clearNearLens over the tape once, so the shift at any
// moment is the same however that moment was reached.
function bakeShifts(play, camAt, until) {
  const s = play.s;
  const end = Math.min(play.last, Math.floor(Math.min(until, play.len) * HZ));
  if (end < 2) return [];
  const copies = play.all.map((p) => ({ ...p }));
  const byId = Object.fromEntries(copies.map((p) => [p.id, p]));
  const st = { ...s, offense: copies.slice(0, play.nO), defense: copies.slice(play.nO), byId, qb: copies[play.qb], rushers: (s.rushers || []).map((r) => byId[r.id]).filter(Boolean), phase: "live", carrier: null, t: 0 };
  const mem = new Map();
  const tracks = new Map();
  for (let i = 0; i <= end; i++) {
    const f = play.frames[i];
    copies.forEach((p, j) => {
      const c = j * SLOTS;
      p.x = f[c];
      p.y = f[c + 1];
      p.vx = f[c + 3];
      p.vy = f[c + 4];
    });
    st.t = (i + 1) / HZ;
    const got = clearNearLens(st, camAt(i / HZ), mem, 0, 1 / HZ);
    if (!got) continue;
    for (const [p, was] of got) {
      if (!tracks.has(p.id)) tracks.set(p.id, track(play, p.id));
      tracks.get(p.id).x[i] = p.x - was;
    }
    restoreNearLens(got);
  }
  const out = [];
  for (const sh of tracks.values()) {
    // Ease out before the ball goes.
    for (let i = Math.max(0, end - 15); i <= end; i++) sh.x[i] *= (end - i) / 15;
    out.push(sh);
  }
  return out;
}
