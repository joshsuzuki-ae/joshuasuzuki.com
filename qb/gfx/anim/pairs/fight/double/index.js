// The second blocker of a double team in pass protection. He steps round
// onto the rusher's open side, hip to hip with his teammate and turned
// across the quarterback's view, hits with a jolt and goes on shoving,
// driving and wrenching for as long as the block lasts. With no double
// team he meets a loose rusher instead.
//
// set.js drives this and lays what it gives over the plain set.
import { SIDES } from "../../rig.js";
import { GIRTH } from "../../body.js";
import { clamp, lerp, sat, ramp, wrap, rng, hash } from "../../math.js";
import { shove } from "../../space.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";
import { createRhythm } from "./rhythm.js";
import { driveRhythm, helpWay } from "../../drive/double.js";
import { createGrip, openGrip, regrip, placeGrip } from "./hands.js";
import { crowding } from "./room.js";

const DT = 1 / 60;
// view: radians off the quarterback's line of sight he works from.
// lo, hi: radians round the rusher from his teammate, `least` when the
//   rusher is already well round toward him.
// gap: yards between the chests. tuck: radians his hips swing back toward
//   his teammate. hips: least yards between their hips.
// room, head, mate: yards left between trunks and about helmets.
// go, acc: how fast he closes. lens: yards kept from the quarterback.
// chip: seconds he holds a loose rusher. third: room kept from others.
export const TUNE = { view: 1.05, lo: 0.85, least: 0.7, hi: 1.4, gap: 0.58, tuck: 0.25, hips: 0.82, room: 0.0, head: 0.05, mate: 0.0, lean: 0.66, hip: 0.87, go: 3.2, acc: 16, lens: 1.7, chip: 0.6, third: 0.25 };

const fol = (x = 0) => ({ x, v: 0 });
function to(o, g, w, z = 1) {
  for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * z * w * o.v) * (DT / 2); o.x += o.v * (DT / 2); }
  return o.x;
}
const CHEST = [0, 0.2, 0.06];
const ready0 = (job) => job.held;
const num = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);

export function createDouble(P, seed) {
  const R = rng(hash(`double|${seed}`)), k = P.k;
  const beat = driveRhythm(createRhythm, R, () => J), grips = SIDES.map(createGrip);
  const C = { O: null, cx: 0, cy: 0, cz: 0, hx: 1, hy: 0, ex: 0, ey: -1, arm: 0 };
  const F = { w: fol(), hold: fol(), ang: fol(), D: fol(0.65), ox: fol(), oy: fol(), into: fol(), round: fol(), pitch: fol(), rise: fol(), roll: fol(), twist: fol(), lift: fol(), brace: fol(), slip: fol(), wx: fol(), wy: fol(), go: fol(), tall: fol(), turn: fol(), run: fol(), close: fol(), nod: fol(), lean: fol(), cant: fol(), lead: fol() };
  const o = {
    w: 0, hold: 0, turn: 0, going: null, back: 0, x: 0, y: 0, vx: 0, vy: 0, yaw: 0, look: 0, pitch: TUNE.lean, hip: TUNE.hip, roll: 0, twist: 0, nod: -0.05,
    id: null, grips, kick: 0, run: 0, busy: false, live: 0, side: 0, near: 0, step,
    fit, publish, hands,
  };
  const c0 = [0, 0, 0], c1 = [0, 0, 0];
  let id = null, mode = "", side = 0, on = false, age = 0, axis = 0, cvx = 0, cvy = 0, px = 0, py = 0, gx = 0, gy = 0, gvx = 0, gvy = 0, had = false, started = false;
  let J = null, lurch = 0, lurchX = 0, lurchY = 0, short = 0, trying = 0, jam = 0, tuck = TUNE.tuck, waySide = 0, wayId = null, met = 0, size = 1, ex = 0, ey = -1;

  function chestOf(Q, out, x, y) {
    if (Q) return Q.atTo(out, 4, CHEST);
    out[0] = x; out[1] = y; out[2] = 1.3 * k; return out;
  }

  // Moves hips at (x, y) out beside teammate A, on the helper's side.
  const B2 = [0, 0];
  function beside(A, x, y, k2 = 1) {
    const ax = A.p[1][0], ay = A.p[1][1], sx = c1[0] - ax, sy = c1[1] - ay, l2 = sx * sx + sy * sy || 1;
    const u = clamp(((x - ax) * sx + (y - ay) * sy) / l2, 0, 1), qx = ax + sx * u, qy = ay + sy * u;
    // Across the pair toward his side.
    const nx = Math.sin(axis) * side, ny = -Math.cos(axis) * side;
    const dx = x - qx, dy = y - qy, room = TUNE.hips * size * k2;
    const ac = dx * nx + dy * ny, al = -dx * ny + dy * nx;
    B2[0] = x; B2[1] = y;
    if (Math.abs(al) >= room) return;
    const need = Math.sqrt(room * room - al * al) - ac;
    if (need > 0) { B2[0] += nx * need; B2[1] += ny * need; }
  }

  function arrive() {
    on = true; age = 0;
    beat.start();
    for (const g of grips) { openGrip(g, g.S.i === o.near); g.set = false; }
    o.kick = 3;
  }
  function leave(why) {
    if (on && (why === "shed" || why === "by")) {
      // Beaten past, he stumbles on after him.
      lurch = 1; lurchX = -C.hx; lurchY = -C.hy;
      F.pitch.v += 1.8; F.rise.v -= 0.4;
    } else if (on) { F.pitch.v -= 0.8; }
    on = false; beat.stop(); id = null;
  }

  // Off the path of a teammate running by.
  function makeWay(list, x, y) {
    let wx = 0, wy = 0, most = 0, who = null;
    if (list) for (const p of list) {
      const rx = p.vx - cvx, ry = p.vy - cvy, v = hypot2(rx, ry);
      if (v < 2.5) continue;
      let ux = rx / v, uy = ry / v;
      if (p.track) {
        const tx = p.track[10] - p.track[0] - cvx * 0.5, ty = p.track[11] - p.track[1] - cvy * 0.5, tl = hypot2(tx, ty);
        if (tl > 0.5) { ux = tx / tl; uy = ty / tl; }
      }
      const dx = x - p.x, dy = y - p.y, al = dx * ux + dy * uy, ac = -dx * uy + dy * ux, t = al / v;
      if (t > 0.8 || al < -0.8) continue;
      const room = 0.75, need = room - Math.abs(ac);
      if (need <= 0 && wayId !== p.id) continue;
      const sd = wayId === p.id && waySide ? waySide : ac >= 0 ? 1 : -1;
      const amt = clamp(room - ac * sd, 0, 0.8) * (1 - ramp(t, 0.25, 0.8)) * ramp(al, -0.8, -0.2);
      if (amt > most) { most = amt; wx = -uy * sd * amt; wy = ux * sd * amt; who = p.id; waySide = sd; }
    }
    wayId = who;
    to(F.wx, wx, 12); to(F.wy, wy, 12);
  }

  // I: his spot. (x, y): where his hips are now. Returns o.
  function step(job, I, x, y, vx, vy, face) {
    J = job; o.kick = 0;
    if (!started) { started = true; px = x; py = y; o.vx = vx; o.vy = vy; o.yaw = face; }
    const has = !!job && job.id !== null;
    if (id !== null && (!has || job.id !== id || job.mode !== mode)) leave(job ? job.why || "swap" : "over");
    o.live = to(F.go, job && job.spare && !has ? 1 : 0, 6);

    let tx = x, ty = y, tvx = I.vx, tvy = I.vy, want = 0, holdG = 0;
    if (has) {
      const O = job.P, A = job.A;
      chestOf(O, c0, job.x, job.y);
      const fresh = id === null;
      if (fresh) {
        id = job.id; mode = job.mode; had = false; met = 0; trying = 0; jam = 0; F.D.x = TUNE.gap; F.D.v = 0; F.ox.x = F.oy.x = F.ox.v = F.oy.v = 0;
        cvx = job.vx; cvy = job.vy; side = 0; wayId = null;
        if (o.w < 0.05) { px = x; py = y; o.vx = vx; o.vy = vy; }
      }
      // How the drawn body travels.
      if (had) {
        let mx = (c0[0] - C.cx) / DT, my = (c0[1] - C.cy) / DT;
        const m = hypot2(mx, my); if (m > 8) { mx *= 8 / m; my *= 8 / m; }
        cvx += (mx - cvx) * 0.15; cvy += (my - cvy) * 0.15;
      }
      had = true;
      C.O = O; C.cx = c0[0]; C.cy = c0[1]; C.cz = c0[2];
      size = O ? (k + O.k) / 2.1 + (GIRTH[P.build].front * k + GIRTH[O.build].front * O.k - 0.67) * 0.35 : 1;
      let qx = job.qx - C.cx, qy = job.qy - C.cy;
      const qd = hypot2(qx, qy) || 1; qx /= qd; qy /= qd;
      if (fresh) { ex = qx; ey = qy; } else { ex += (qx - ex) * 0.1; ey += (qy - ey) * 0.1; const l = hypot2(ex, ey) || 1; ex /= l; ey /= l; }
      C.ex = ex; C.ey = ey;

      let dirA;
      if (mode === "help") {
        chestOf(A, c1, job.ax, job.ay);
        // From the rusher back to his teammate.
        // Judged over the whole of both bodies, which is steadier than the chests.
        const rx = O ? (c0[0] + O.p[1][0]) / 2 : c0[0], ry = O ? (c0[1] + O.p[1][1]) / 2 : c0[1];
        const mx = A ? (c1[0] + A.p[1][0]) / 2 : c1[0], my = A ? (c1[1] + A.p[1][1]) / 2 : c1[1];
        const raw = Math.atan2(my - ry, mx - rx);
        axis = fresh ? raw : axis + clamp(wrap(raw - axis) * 0.2, -0.06, 0.06);
        const bx = Math.cos(axis), by = Math.sin(axis);
        // side is the blocker's side: his left is clockwise round the rusher.
        const cr = bx * (I.y - C.cy) - by * (I.x - C.cx);
        if (!side) side = job.side ? (-by * job.side < 0 ? 1 : -1) : cr < 0 ? 1 : -1;
        else if (!on && !job.side && cr * side > 0.5) { side = -side; F.ang.x = TUNE.lo; }
        // Where that puts him off the line of sight.
        const off = -side * wrap(axis - Math.atan2(ey, ex));
        // With the rusher swung away from him he keeps his hips out from behind his teammate.
        const away = sat(-off / 0.5);
        let th = clamp(TUNE.view - off, off > 0.6 ? TUNE.least : TUNE.lo, TUNE.hi);
        tuck = TUNE.tuck * (1 - 0.7 * away);
        th += 0.1 * F.round.x / 0.16;
        if (fresh) { F.ang.x = th; F.ang.v = 0; } else to(F.ang, th, 7);
        dirA = axis - side * F.ang.x;
      } else {
        // Between the loose man and the quarterback, a little to his own side.
        const qa = Math.atan2(ey, ex);
        const mine = wrap(Math.atan2(py - C.cy, px - C.cx) - qa);
        if (!side) side = mine < 0 ? 1 : -1;
        const th = clamp(mine, -0.9, 0.9);
        if (fresh) { F.ang.x = th; F.ang.v = 0; } else to(F.ang, th, 6);
        dirA = qa + F.ang.x;
      }
      o.side = side;
      const hx = Math.cos(dirA), hy = Math.sin(dirA);
      // The hand nearer the quarterback: the one toward his teammate.
      const lx = hy, ly = -hx;
      if (fresh || !on) o.near = mode === "help" ? (side > 0 ? 1 : 0) : lx * ex + ly * ey > 0 ? 0 : 1;
      if (O) {
        const a = O.p[8], b = O.p[18];
        const da = (a[0] - C.cx) * hx + (a[1] - C.cy) * hy, db = (b[0] - C.cx) * hx + (b[1] - C.cy) * hy;
        if (fresh || Math.abs(da - db) > 0.12) C.arm = da > db ? 0 : 1;
      }

      // The fight.
      const M = job.mate;
      const push = M ? num(M.push) : 0, brace = sat(to(F.brace, M ? num(M.on) : 0, 10));
      const slip = sat(to(F.slip, mode === "help" ? ramp(job.hip, 0.35, 0.95) : 0, 10));
      const calm = (1 - 0.5 * ramp(job.over, 0.1, 0.6)) * (1 - 0.6 * slip);
      // Unable to get to him, he gives it up.
      if (ready0(job) && !on) trying += DT; else if (on) trying = 0;
      if (mode === "help" && (trying > 1.1 || jam > 0.5)) job.quit = true;
      if (on) {
        age += DT;
        beat.step(push, calm);
        if (beat.landed) o.kick = Math.max(o.kick, beat.kind === "drive" ? 3 : 2);
        if (beat.began && beat.M.grip && calm > 0.5) regrip(grips[beat.hand ? o.near ^ 1 : o.near], !beat.hand, 0.17);
      }
      const z = on ? 1 : 0;
      to(F.into, z * beat.into, 30); to(F.round, z * beat.round, 20);
      to(F.pitch, z * beat.pitch - 0.04 * brace + 0.12 * slip, 30, 0.7);
      to(F.rise, z * beat.rise - 0.02 * brace, 28, 0.7);
      to(F.roll, z * beat.roll, 26, 0.75); to(F.twist, z * beat.twist, 26, 0.75); to(F.lift, z * beat.lift, 26);

      // Before his teammate has him he gathers a step short.
      const ready = mode === "help" ? job.held : true;
      const D = (O ? F.D.x : 0.75 * size) - F.into.x * 0.35 + (ready ? 0 : 0.2) + 0.15 * slip;
      const pitch = TUNE.lean + F.pitch.x;
      const hang = Math.sin(pitch) * 0.47 * k - 0.2 * F.pitch.x;
      const cx = C.cx + hx * D, cy = C.cy + hy * D;
      // Hips tucked in toward his teammate's.
      const ha = mode === "help" ? dirA + side * tuck : dirA;
      tx = cx + Math.cos(ha) * hang + F.ox.x; ty = cy + Math.sin(ha) * hang + F.oy.x;
      if (A && mode === "help") { beside(A, tx, ty); tx = B2[0]; ty = B2[1]; }
      tvx = cvx; tvy = cvy;
      if (mode === "meet") {
        tx += cvx * 0.12; ty += cvy * 0.12;
        // Chipped and by, he is let go.
        if (met >= TUNE.chip) { tx = lerp(tx, I.x, 0.7); ty = lerp(ty, I.y, 0.7); tvx = I.vx; tvy = I.vy; }
      }
      makeWay(job.passers, tx, ty);
      tx += F.wx.x * helpWay(job); ty += F.wy.x * helpWay(job);
      // No further from his own ground than he can get back from.
      let dx = tx - I.x, dy = ty - I.y;
      const far = hypot2(dx, dy), most = job.far;
      short = Math.max(0, far - most);
      if (far > most) {
        tx = I.x + (dx / far) * most; ty = I.y + (dy / far) * most;
        if (A && mode === "help") { beside(A, tx, ty); tx = B2[0]; ty = B2[1]; }
      }
      // Nor into the quarterback's face.
      dx = tx - job.qx; dy = ty - job.qy;
      const lq = hypot2(dx, dy) || 1, lens = Math.min(TUNE.lens, hypot2(I.x - job.qx, I.y - job.qy));
      if (lq < lens) { tx = job.qx + (dx / lq) * lens; ty = job.qy + (dy / lq) * lens; }
      gx = tx; gy = ty; gvx = tvx; gvy = tvy;

      // Round his teammate, not through him.
      if (A && !on) {
        const ax = (A.p[1][0] + c1[0]) / 2, ay = (A.p[1][1] + c1[1]) / 2, sx = tx - px, sy = ty - py, l2 = sx * sx + sy * sy;
        if (l2 > 0.3) {
          const u = clamp(((ax - px) * sx + (ay - py) * sy) / l2, 0, 1), nx = px + sx * u - ax, ny = py + sy * u - ay, nd = hypot2(nx, ny);
          if (u > 0.05 && u < 0.95 && nd < 0.8) {
            // By the side away from the rusher.
            const ox = nd > 0.1 ? nx / nd : Math.cos(axis), oy = nd > 0.1 ? ny / nd : Math.sin(axis);
            tx += ox * (0.8 - nd) * 1.5; ty += oy * (0.8 - nd) * 1.5;
          }
        }
      }
      want = 1;
    } else {
      to(F.into, 0, 12); to(F.round, 0, 10); to(F.pitch, 0.12 * lurch, 10, 0.8); to(F.rise, 0, 12, 0.7); to(F.roll, 0, 12); to(F.twist, 0, 12); to(F.lift, 0, 12);
      to(F.brace, 0, 8); to(F.slip, 0, 8); to(F.wx, 0, 8); to(F.wy, 0, 8);
      // He steps back over his own ground.
      tx = x + lurchX * 0.3 * lurch; ty = y + lurchY * 0.3 * lurch;
      gvx *= 0.9; gvy *= 0.9;
    }
    lurch = Math.max(0, lurch - DT / 0.5);

    if (has || o.w > 0.001) {
      // Carried with his man, closing what is left no faster than legs go.
      const exx = tx - px, eyy = ty - py, e = hypot2(exx, eyy);
      const top = has ? (on && age > 0.3 ? 3 : TUNE.go) : 3.2;
      const sp = Math.min(top, e * (on ? 16 : 7), Math.sqrt(2 * (on ? 24 : 12) * e) + 0.2);
      let wx = tvx + (e > 1e-4 ? (exx / e) * sp : 0), wy = tvy + (e > 1e-4 ? (eyy / e) * sp : 0);
      const all = hypot2(wx, wy); if (all > 6.5) { wx *= 6.5 / all; wy *= 6.5 / all; }
      let ax = wx - o.vx, ay = wy - o.vy;
      const a = hypot2(ax, ay), lim = (on ? 36 : has ? TUNE.acc : 12) * DT;
      if (a > lim) { ax *= lim / a; ay *= lim / a; }
      o.vx += ax; o.vy += ay;
      px += o.vx * DT; py += o.vy * DT;
      if (has && job.A && mode === "help") {
        // Eased out of his teammate should that one swing into him.
        beside(job.A, px, py, 0.85);
        let ex2 = B2[0] - px, ey2 = B2[1] - py;
        const e2 = hypot2(ex2, ey2), cap = 2.5 * DT;
        if (e2 > cap) { ex2 *= cap / e2; ey2 *= cap / e2; }
        px += ex2; py += ey2;
      }
      if (has && C.O) {
        // Nor into the rusher, wherever his own ground holds him.
        let rx = px - C.cx, ry = py - C.cy;
        const rl = hypot2(rx, ry) || 1, least = (0.55 + Math.sin(TUNE.lean) * 0.47 * k) * size;
        if (rl < least) { const push = Math.min(least - rl, 3.5 * DT); rx /= rl; ry /= rl; px += rx * push; py += ry * push; }
        // Come round behind him, his hips stay off the rusher's.
        let hx2 = px - C.O.p[1][0], hy2 = py - C.O.p[1][1];
        const hl2 = hypot2(hx2, hy2) || 1, apart = 0.8 * size;
        if (hl2 < apart) { const push = Math.min(apart - hl2, 3 * DT); px += (hx2 / hl2) * push; py += (hy2 / hl2) * push; }
      }
      if (has) {
        const lx = px - I.x, ly = py - I.y, ll = hypot2(lx, ly), over = ll - job.far - 0.15;
        if (over > 0) { const pull = Math.min(over, 2 * DT) / ll; px -= lx * pull; py -= ly * pull; }
      }
      if (!has && e < 0.12) want = 0; else if (!has) want = 1;
      if (!has && (o.back += DT) > 0.9) want = 0;
      if (has) o.back = 0;
    } else { px = x; py = y; o.vx = vx; o.vy = vy; }
    o.w = sat(to(F.w, want, want ? 16 : 10));
    if (!want && o.w < 0.01) { o.w = 0; F.w.x = F.w.v = 0; }

    if (has) {
      const left = hypot2(gx - px, gy - py);
      const hx = px - C.cx, hy = py - C.cy, hl = hypot2(hx, hy) || 1;
      C.hx = hx / hl; C.hy = hy / hl;
      const gap = hl - Math.sin(TUNE.lean) * 0.47 * k;
      // Only a man in front of him is taken hold of.
      const off = Math.abs(wrap(Math.atan2(-C.hy, -C.hx) - face));
      const can = (mode === "help" ? job.held && !!C.O : gap < 1.0 && met < TUNE.chip) && off < (on ? 1.3 : 0.8);
      if (!on && can && short < 0.3 && !(job.over > 0) && (left < 0.6 || gap < 1.0) && gap < 1.25) arrive();
      else if (on && (gap > 1.5 || short > 0.7 || off > 1.3 || (mode === "help" ? !job.held : met >= TUNE.chip))) { on = false; beat.stop(); }
      if (mode === "meet" && (on || met > 0)) met += DT;
      holdG = on ? 1 : can && short < 0.3 && !(job.over > 0) && gap < 1.4 ? 0.5 * ramp(-gap, -1.4, -0.9) : 0;
      // Square to him, the inside shoulder a touch ahead.
      o.yaw = Math.atan2(-C.hy, -C.hx) - (mode === "help" ? side * tuck * 0.5 : 0);
      const rvx = o.vx - gvx, rvy = o.vy - gvy, rv = hypot2(rvx, rvy);
      const lead = to(F.lead, !on && rv > 1 ? clamp(wrap(Math.atan2(rvy, rvx) - o.yaw), -0.8, 0.8) * 0.6 * ramp(left, 0.5, 1.5) : 0, 8);
      o.yaw += lead;
      if (mode === "meet" && met >= TUNE.chip) o.yaw = face + clamp(wrap(o.yaw - face), -0.5, 0.5);
    }
    o.turn = sat(to(F.turn, has ? 1 : 0, has ? 14 : 5));
    o.hold = sat(to(F.hold, holdG, holdG > F.hold.x ? 30 : 11));
    if (o.hold < 0.01 && !on) for (const g of grips) g.set = false;

    const closing = to(F.close, has && !on ? hypot2(o.vx - gvx, o.vy - gvy) : 0, 12);
    o.run = to(F.run, sat((closing - 1.6) / 1.4) * 0.6, 8);
    // Taller or lower with the man he holds.
    const tall = has && C.O ? clamp((C.cz - 1.27 * k) * 0.6, -0.06, 0.06) : 0;
    to(F.tall, tall, 6);
    const inner = to(F.lean, o.near ? -1 : 1, 10), cant = to(F.cant, mode === "help" ? side * tuck * 0.5 : 0, 10);
    o.x = px; o.y = py;
    o.pitch = clamp(TUNE.lean + F.pitch.x + 0.04 * sat(closing / 3), 0.35, 0.92);
    o.hip = TUNE.hip + F.rise.x + F.tall.x;
    // His helmet goes by on the outside.
    o.roll = clamp(F.roll.x - inner * 0.08, -0.35, 0.35);
    o.twist = clamp(F.twist.x * 0.7 + cant, -0.5, 0.5);
    o.look = -inner * 0.2;
    o.nod = -0.08 + 0.1 * to(F.nod, on ? beat.back : 0, 20);
    o.id = on ? id : null; o.busy = has || o.w > 0.05;
    o.going = has ? id : null;
    return o;
  }

  // Once his trunk is posed: keeps it off the rusher and his teammate.
  function fit(around, span) {
    if (id === null) {
      // On his way back he goes round whoever is in it.
      if (span && o.w > 0.05) for (const q of around) {
        const v = shove(span, q.span, 0, 0, 0.05);
        if (!v) continue;
        const l = hypot2(v[0], v[1]), cap = Math.min(1, (2.2 * DT) / (l || 1));
        px += v[0] * cap; py += v[1] * cap;
      }
      return;
    }
    if (!J || J.id === null) return;
    const O = C.O;
    if (O && (on || o.hold > 0.2)) {
      const need = clamp(crowding(O, P, C.hx, C.hy, TUNE.room - 0.05 * beat.beat, TUNE.head), -0.4, 0.4);
      const now = F.D.x;
      const base = TUNE.gap * size;
      const goal = clamp(Math.max(now + need, base), 0.4, 1.0);
      to(F.D, goal, goal > now ? 22 : 9);
    } else to(F.D, TUNE.gap * size, 8);
    let ox = 0, oy = 0;
    const A = J.A;
    if (A) {
      let dx = P.p[1][0] - F.ox.x - A.p[1][0], dy = P.p[1][1] - F.oy.x - A.p[1][1];
      const l = hypot2(dx, dy) || 1; dx /= l; dy /= l;
      // Measured where he would stand unmoved.
      const need = crowding(A, P, dx, dy, TUNE.mate, TUNE.head) + F.ox.x * dx + F.oy.x * dy;
      const give = need;
      if (give > 0) { ox += dx * Math.min(give, 0.5); oy += dy * Math.min(give, 0.5); }
    }
    let deep = 0;
    if (span) for (const q of around) {
      if (q.id === id || (q.P && q.P === A)) continue;
      const v = shove(span, q.span, -F.ox.x, -F.oy.x, TUNE.third);
      if (!v) continue;
      ox += v[0] * 1.2; oy += v[1] * 1.2;
      // Anybody else in his way stops him.
      const w = shove(span, q.span, 0, 0, TUNE.third * 0.6);
      if (w) {
        deep = Math.max(deep, w[2]);
        const l = hypot2(w[0], w[1]), cap = Math.min(1, (3 * DT) / (l || 1));
        px += w[0] * cap; py += w[1] * cap;
      }
    }
    jam = deep > 0.12 ? jam + DT : Math.max(0, jam - DT);
    const l = hypot2(ox, oy); if (l > 0.8) { ox *= 0.8 / l; oy *= 0.8 / l; }
    to(F.ox, ox, l > hypot2(F.ox.x, F.oy.x) ? 22 : 8); to(F.oy, oy, l > hypot2(F.ox.x, F.oy.x) ? 22 : 8);
  }

  function hands() {
    if (!C.O || o.hold < 0.005 || id === null) return false;
    for (const g of grips) {
      const near = g.S.i === o.near;
      placeGrip(g, P, C, near, near ? F.lift.x : -F.lift.x * 0.7, F.twist.x * 0.5, F.brace.x, 0.6 * beat.load + 0.4 * beat.back);
    }
    return true;
  }

  // Tells the rep. `shown` is the pose drawn.
  function publish(shown) {
    const M = J && J.id !== null && J.mate;
    if (!M) return;
    M.P = shown; M.side = side; M.w = on ? o.hold : 0;
    M.beat = on ? beat.beat : 0; M.n = on ? beat.n : 0; M.kind = on ? beat.kind : "";
    M.next = on ? beat.next : 0; M.hand = o.near;
    if (!M.dir) M.dir = [0, 1];
    M.dir[0] = -C.hx; M.dir[1] = -C.hy;
  }
  return o;
}
