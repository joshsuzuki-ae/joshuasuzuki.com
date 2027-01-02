// Room between the helmet camera and the running back on a shotgun
// handoff, an RPO, a shovel, a zone read and a running back screen.
// The simulation meets the back well under a yard from the quarterback,
// and the camera sits a little ahead of him, so drawn there the back fills
// the picture and seems to leap away once he has the ball. Here he is
// drawn further out: he bends away from the camera as he sets off, takes
// the ball where his belly shows above the lower edge of the picture, and
// finds his own path again before he reaches the bodies ahead (home.js). On a screen he goes
// round the camera on the side the screen is thrown to.
// Only the live helmet view of First Person moves him. Replays keep him
// where they always had him.
import { aheadX, aheadY } from "../../../js/gameday/motion.js";
import { snapDuration, SNAP_TIME } from "../../../js/gameday/ball.js";
import { clamp, smooth, damp } from "../locomotion/math.js";
import { meshOf, tackleAt } from "../sim-read.js";
import { drivesAcross } from "../solid-read.js";
import { HOME, createHome, timeToBody, shareClear, startHome, stepHome } from "./home.js";
import { hasExchange, mateOf, planFor, givenAt, keptAt } from "../layers/handoff/plan.js";

// Yards from the camera to his middle through the exchange (`meet`), as
// he goes by once it is pulled (`by`) or on a screen (`pass`), the furthest he is moved, and how fast.
export const MESH_ROOM = Object.freeze({
  meet: 1.18, by: 1.3, pass: 1.6, most: 1.05, passMost: 1.5,
  lag: 0.4, // furthest a crossing back is held short of the middle for the exchange
  short: 0.25, // how far short of the middle he takes it
  lead: 0.2, // how far on along his way one beside the quarterback takes it
  aside: 0.9, // how far he carries on across once the ball is pulled on a shovel
  out: 3.2, home: 1.1, hurry: 3.5, grip: 16,
  hold: 0.25, leave: 1.3, // seconds the room is kept and let go over where home.js does not take him back
});

const num = Number.isFinite;

// Whether this frame is First Person's live helmet view.
export function liveEyes(f, s) {
  return !!f && !!f.steadyEye && !!s && !!s.qb && f.eyes === s.qb.id && !f.replay && !f.tape && !s.tape && !f.coach && !f.huddle && !f.vision && !f.contactReplay && !f.handover;
}

// Whether this snap holds an exchange out of the gun.
export function gunExchange(s) {
  const d = s && s.drop;
  if (!d || !(d.mesh > 0) || !(d.run || d.rpo || d.option || d.shovel) || !hasExchange(s)) return false;
  const M = meshOf(s);
  if (M && M.kind === "fake") return false;
  if (s.clock && s.clock.kind ? s.clock.kind === "center" : snapDuration(s) <= SNAP_TIME.center) return false;
  return !!mateOf(s);
}

// The back a running back screen goes to, or null.
export function screenBack(s) {
  const S = s && s.screen, d = s && s.drop;
  if (!S || !d || d.mesh || d.fake || S.option || !s.byId) return null;
  const p = s.byId[(S.rules && S.rules.id) || S.targetId];
  if (!p || (p.pos !== "RB" && p.pos !== "FB")) return null;
  return S.kind === "rb" || (!S.kind && /screen/i.test(p.routeKey || "")) ? p : null;
}

// How far along (nx, ny) a point (x, y) from the camera must go to be `r` off it.
export function clearBy(x, y, nx, ny, r) {
  const d2 = x * x + y * y;
  if (d2 >= r * r) return 0;
  const b = x * nx + y * ny;
  return Math.max(0, -b + Math.sqrt(Math.max(0, b * b + r * r - d2)));
}

// The way a back is moved off the camera for the exchange X plans, and
// how far. `cx`, `cy`: where the camera sits from the quarterback.
export function layRoom(X, cx = 0, cy = 0.15, k = 1, o = {}) {
  const R = MESH_ROOM, r = R.meet * k;
  let hx = X.dx, hy = X.dy;
  const hl = Math.hypot(hx, hy) || 1; hx /= hl; hy /= hl;
  // Held a little short of the middle, he meets the ball with his chest
  // still open to the camera.
  const along = (X.mx - cx) * hx + (X.my - cy) * hy;
  // One who takes it beside the quarterback meets it a step further on.
  const lag = X.style === "cross" ? clamp(along + R.short * k, 0, R.lag * k) : -R.lead * k;
  const x = X.mx - cx - hx * lag, y = X.my - cy - hy * lag;
  // Square to his way, on the side he passes.
  const c = x * -hy + y * hx;
  let nx = -hy * Math.sign(c || 1), ny = hx * Math.sign(c || 1);
  if (Math.abs(c) < 0.15) { nx = X.style === "cross" ? 0 : X.from; ny = X.style === "cross" ? 1 : 0.3; }
  // Upfield more than aside, so the exchange stays in the picture.
  const up = X.style === "cross" ? 1.2 : 1.8;
  nx = nx * 0.8; ny = Math.max(ny, 0) * 0.8 + up;
  const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
  // Enough for the exchange and for the stretch of his way either side.
  let far = 0;
  for (let i = -2; i <= 3; i++) {
    const u = (i * 0.1 * X.v) * (X.style === "cross" ? 1 : 0.7);
    far = Math.max(far, clearBy(x + hx * u, y + hy * u, nx, ny, r));
  }
  o.nx = nx; o.ny = ny; o.far = Math.min(far, R.most * k); o.lx = -hx * lag; o.ly = -hy * lag;
  return o;
}

// Moves `o` (x, y, vx, vy) toward (gx, gy) without jerks.
function follow(o, gx, gy, most, grip, dt) {
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / n;
  for (let i = 0; i < n; i++) {
    const dx = gx - o.x, dy = gy - o.y, d = Math.hypot(dx, dy);
    const w = d > 1e-6 ? Math.min(most, Math.sqrt(1.6 * grip * d), d * 9) / d : 0;
    let ex = dx * w - o.vx, ey = dy * w - o.vy;
    const e = Math.hypot(ex, ey), cap = grip * 1.3 * h;
    if (e > cap) { ex *= cap / e; ey *= cap / e; }
    o.vx += ex; o.vy += ey; o.x += o.vx * h; o.y += o.vy * h;
  }
}

const itemOf = (list, id) => { for (let i = 0; i < list.length; i++) if (list[i].p.id === id) return list[i]; return null; };

// Wraps the lanes of anim/lanes.js.
export function withMeshRoom(lanes) {
  const o = { x: 0, y: 0, vx: 0, vy: 0 }, cam = [0, 0], L = { nx: 0, ny: 1, far: 0, lx: 0, ly: 0 }, mem = { kept: -1, old: false, due: 0 };
  const F = { ctx: { replay: false }, tape: null, windup: null };
  let of = null, id = null, X = null, kind = "", side = 0, fresh = true, took = false, top = 0, gone = -1, quit = false, lastT = 0, away = 0, across = false;

  const reset = () => {
    o.x = o.y = o.vx = o.vy = 0; cam[0] = cam[1] = 0;
    H.on = H.cut = false; of = id = X = null; kind = ""; side = 0; fresh = true; took = false; top = 0; gone = -1; quit = false; away = 0; mem.kept = -1;
  };

  function begin(s) {
    reset(); of = s.offense;
    if (gunExchange(s)) {
      X = planFor(s, F);
      if (X && X.kind !== "fake" && !X.under && X.style !== "open") { kind = "mesh"; id = X.id; }
      else X = null;
    } else {
      const p = screenBack(s);
      if (p) {
        kind = "screen"; id = p.id;
        const S = s.screen, pts = (p.route && p.route.pts) || [], end = pts[pts.length - 1], from = s.qbStart || s.qb;
        const home = p.home || p, off = home.x - from.x;
        side = Math.sign(S.side || 0) || (end ? Math.sign(end.x - from.x) : 0) || Math.sign(off) || 1;
        // Lined up on the far side, he goes round in front.
        across = off * side < -0.5;
      }
    }
  }

  function meshGoal(s, it, t, k, rx, ry, rvx, rvy, G) {
    const R = MESH_ROOM, p = it.p;
    const given = givenAt(s), kept = given >= 0 ? -1 : keptAt(X, s, F, mem);
    const D = given >= 0 ? given : kept >= 0 ? kept : X.T;
    if ((given >= 0 || kept >= 0) && gone < 0) gone = Math.max(D, fresh ? D : t);
    // Kept early, he goes by behind. Drawn through the camera he would be worse off.
    if (kept >= 0 && kept < X.T - 0.2 && (ry < 0 || X.kind === "read")) quit = true;
    if (!quit && (s.qbRunner || (s.scramble && t >= (s.scramble.t0 || 0))) && gone < 0) quit = true;
    const go = clamp(num(X.leaves) ? X.leaves : 0.1, 0.05, Math.max(0.05, X.T - 0.5));
    const come = smooth(go, Math.max(go + 0.3, X.T - 0.22), t);
    const left = gone < 0 ? 1 : 1 - smooth(gone + R.hold, gone + R.hold + R.leave, t);
    const ti = s.throwInfo, aimed = !!ti && ti.targetId === id && s.phase !== "live";
    const pose = it.pose || {};
    const busy = pose.kind === "down" || pose.kind === "catch" || !!it.v || (given >= 0 && !!tackleAt(s, t + 0.3)) || (given < 0 && (!!pose.engaged || !!(p.block && p.block.engaged)));
    G.hurry = aimed || busy || quit;
    if (G.hurry) { G.x = G.y = 0; return; }
    // What the camera's own place asks for, now and a moment on.
    let need = 0;
    // With the ball he is carried further off only to stay clear.
    if (t > go && (gone < 0 || t < gone + 0.6)) {
      const r = (gone < 0 ? R.meet : given >= 0 ? R.meet - 0.05 : R.by) * k, w = smooth(go, Math.max(go + 0.3, X.T - 0.25), t);
      for (let i = 0; i <= (gone < 0 ? 1 : 3); i++) {
        const u = i * 0.1;
        need = Math.max(need, clearBy(rx + L.lx * come + rvx * u, ry + L.ly * come + rvy * u, L.nx, L.ny, r));
      }
      need = Math.min(need * w, R.most * k);
    }
    top = Math.max(top, need);
    const far = Math.max(L.far * come, top) * left;
    G.x = L.nx * far + L.lx * come * left; G.y = L.ny * far + L.ly * come * left;
    // The ball pulled for a shovel, he carries on across and leaves the
    // man it is flipped to in sight. Where the simulation already takes
    // him across, he needs no more.
    if (X.kind === "shovel" && kept >= 0 && X.flipSide && !drivesAcross(s)) {
      away = smooth(gone - 0.05, gone + 0.4, t) * (1 - smooth(gone + 1.0, gone + 2.4, t));
      G.x -= X.flipSide * R.aside * k * away;
    }
  }

  function screenGoal(s, it, t, k, rx, ry, rvx, rvy, G) {
    const R = MESH_ROOM, r = R.pass * k, p = it.p, pose = it.pose || {};
    const ti = s.throwInfo, aimed = !!ti && ti.targetId === id && s.phase !== "live";
    const runs = !!s.qbRunner || !!s.scramble;
    G.hurry = aimed || runs || s.carrier === id || pose.kind === "down" || pose.kind === "catch" || !!it.v;
    G.x = G.y = 0;
    if (G.hurry || s.phase !== "live" || t > (s.drop.setTime || 2) + 1) return;
    const going = smooth(0.3, 1.5, Math.hypot(p.vx || 0, p.vy || 0));
    if (across) {
      let far = 0;
      for (let i = 0; i <= 5; i++) far = Math.max(far, clearBy(rx + rvx * i * 0.1, ry + rvy * i * 0.1, 0, 1, r));
      G.y = Math.min(far, 0.8 * k) * (took ? 1 : going);
      return;
    }
    // Where he comes by, looked for well ahead.
    const l = rx * side, closing = rvy;
    let meet = l, soon = ry;
    if (ry < 0 && closing > 0.5) { const u = Math.min(0.8, -ry / closing); meet = l + rvx * side * u; soon = ry + closing * u; }
    if (Math.abs(soon) > 6 || meet > r + 1) return;
    // Beside the camera the whole room; past it he drifts home.
    const near = ry < 0 ? 1 - smooth(1.2, 5.5, -ry / k) : 1 - smooth(1.5, 5.5, ry / k);
    const want = clamp(r - Math.min(l, meet), 0, R.passMost * k) * near * smooth(0, 0.3, t) * (took ? 1 : going) * (1 - smooth(1.2, 2.2, -l / k));
    let far = want;
    if (ry > 1.5 * k && !fresh) far = Math.min(far, Math.max(0, o.x * side));
    if (p.block && p.block.engaged) far = 0;
    G.x = side * far;
  }

  const G = { x: 0, y: 0, hurry: false }, H = createHome();

  function goHome(list, it, q, t, k, dt, rx, ry, rvx, rvy) {
    if (H.cut) { G.x = G.y = 0; return false; }
    const rpo = X.kind === "rpo", hx = H.on ? H.x : o.x, hy = H.on ? H.y : o.y;
    let floor = 0;
    if (t < gone + 0.6 && (hx || hy)) for (let i = 0; i <= 3; i++) {
      const u = (i / 3) * HOME.look;
      floor = Math.max(floor, shareClear(rx + rvx * u, ry + rvy * u, hx, hy, HOME.clear * k) * (1 - i / 6));
    }
    // Still coming across the camera, he is carried on out first.
    if (!H.on && !rpo && floor > 0.8) return false;
    if (!H.on) startHome(H, o.x, o.y, t, rpo ? HOME.most : HOME.other);
    if (dt <= 0) return true;
    const eta = H.u > 0 ? timeToBody(list, it, q, H.x, H.y, (rpo ? HOME.reach : HOME.near) * k, HOME.ahead) : 0;
    const u = stepHome(H, t, eta, floor, k, dt);
    o.vx = (H.x * u - o.x) / dt; o.vy = (H.y * u - o.y) / dt;
    o.x = H.x * u; o.y = H.y * u;
    return true;
  }

  function update(list, s, opt) {
    const f = opt.frame;
    if (!liveEyes(f, s) || s.phase === "presnap") { if (of) reset(); return; }
    const lead = opt.lead || 0, t = (s.t || 0) + lead;
    if (opt.cut || of !== s.offense || t < lastT - 0.1) begin(s);
    lastT = t;
    if (!kind) return;
    const it = itemOf(list, id);
    if (!it || it.fixed) { o.x = o.y = o.vx = o.vy = 0; fresh = true; return; }
    const k = 1 + ((opt.scale || 1) - 1) * 0.8, dt = clamp(opt.dt || 0, 0, 0.1), q = s.qb, p = it.p;
    const qx = aheadX(q, lead), qy = aheadY(q, lead), lens = opt.lens;
    let lx = lens ? lens.x - qx : 0, ly = lens ? lens.y - qy : 0.15;
    if (!(Math.hypot(lx, ly) < 2.5 * k)) { lx = 0; ly = 0.15; }
    const e = fresh ? 1 : damp(0.1, dt);
    cam[0] += (lx - cam[0]) * e; cam[1] += (ly - cam[1]) * e;
    const rx = it.x - qx - cam[0], ry = it.y - qy - cam[1];
    const pvx = p.vx || 0, pvy = p.vy || 0, rvx = pvx - (q.vx || 0), rvy = pvy - (q.vy || 0);
    if (kind === "mesh") {
      // Laid out again until he is under way, as the camera settles.
      if (fresh || t < 0.4) layRoom(X, cam[0], cam[1], k, L);
      meshGoal(s, it, t, k, rx, ry, rvx, rvy, G);
    } else screenGoal(s, it, t, k, rx, ry, rvx, rvy, G);
    if (s.phase === "dead") { G.x = G.y = 0; }
    // Once the exchange is settled he heads home in time for the bodies ahead.
    // On a shovel that is thrown he carries on across as before, unless the
    // simulation takes him across itself.
    const settled = kind === "mesh" && gone >= 0 && !fresh && !(X.kind === "shovel" && givenAt(s) < 0 && !drivesAcross(s));
    const homing = settled && !G.hurry && s.phase !== "dead" && goHome(list, it, q, t, k, dt, rx, ry, rvx, rvy);
    if (settled && !homing && (G.hurry || s.phase === "dead")) H.on = H.cut = true;
    if (fresh) { o.x = G.x; o.y = G.y; o.vx = o.vy = 0; }
    else if (dt > 0 && !homing) {
      const R = MESH_ROOM, now = Math.hypot(o.x, o.y), out = Math.hypot(G.x, G.y) > now;
      let most = G.hurry ? R.hurry : out ? (kind === "screen" ? 4 : R.out) : kind === "screen" ? 1.8 : R.home;
      if (G.hurry && s.throwInfo && s.throwInfo.targetId === id && s.ball && s.ball.T > 0) most = Math.max(most, Math.min(8, now / Math.max(0.08, s.throwInfo.t + s.ball.T * 0.7 - t)));
      follow(o, G.x, G.y, most * k, (G.hurry ? 45 : kind === "screen" ? 24 : R.grip) * k, dt);
      if (!G.x && !G.y && Math.hypot(o.x, o.y) < 2e-3 && Math.hypot(o.vx, o.vy) < 0.05) o.x = o.y = o.vx = o.vy = 0;
    }
    fresh = false;
    if (o.x || o.y) took = true;
    if (!took) return;
    it.x += o.x; it.y += o.y;
    // His legs run the way he is drawn going.
    if (s.phase === "dead" || it.v || (H.on && !o.x && !o.y && !o.vx && !o.vy)) return;
    const v = it.joltV;
    it.joltV = [(v ? v[0] : pvx) + o.vx, (v ? v[1] : pvy) + o.vy];
  }

  return {
    ...lanes,
    reset() { lanes.reset(); reset(); },
    get(i) { return i === id && (o.x || o.y) ? [o.x, o.y] : lanes.get(i); },
    update(list, s, opt) { lanes.update(list, s, opt); update(list, s, opt); },
  };
}
