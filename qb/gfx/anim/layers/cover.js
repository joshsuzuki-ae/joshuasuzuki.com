// Defenders in coverage, from the snap until the catch. Settled, drifting,
// shuffling or pedaling, a defender stays down in his hips with his hands
// up in front of him. Running with a receiver at his side, he puts his near
// hand on him and keeps his eyes between that man and the quarterback.
// All of it follows from where the players are and how they move, so it
// tells nothing of the call. It is laid over locomotion's pose once the
// stance has handed him over, so his feet stay put, and under reactions,
// catches and contact.
// See index.js for the hooks a layer may have.
import { scrambling, freeRunner } from "../../../js/gameday/free-animation.js";
import { clamp, wrap, smooth, damp, spring, springIn, aimSpring, springNow } from "../locomotion/math.js";
import { q4, v3, yawOf, vnorm, vset, getG, fk1, vcopy } from "./react/kin.js";
import { lower, bendTrunk, bendHead, refresh, seat, carryArm, createArm, bendIn, lowerNow, bendTrunkNow, bendHeadNow, armIn, carryArmNow } from "./cover/pose.js";

const S = () => ({ x: 0, v: 0 });
const toward = (v, goal, up, down, dt) => clamp(goal, v - dt / down, v + dt / up);
const ease = (t) => t * t * (3 - 2 * t);
// A weight that eases into and out of every change, turning back too.
// Both take their goal as aimSpring() lays it and leave what they give in went[0].
const went = new Float64Array(1);
function glide(C, s) { go(C, s); const x = s.x; if (springIn[0] <= 0 && x < 0.01) { s.x = s.v = 0; went[0] = 0; } else went[0] = clamp(x, 0, 1); }

// Whether the ball is still to be caught and the quarterback is passing.
// On a tape the finished play's marks may lie ahead of the moment shown.
const past = (s, at) => !!at && (!s.tape || typeof at !== "number" || s.t >= at);
export function covering(s) {
  if (!s) return false;
  if (s.phase === "air") return true;
  if (s.phase !== "live" || s.carrier) return false;
  // Scrambling freely he may still throw until he tucks it or crosses.
  if (s.free && scrambling(s) && freeRunner(s)) return false;
  if (s.free && scrambling(s)) return !((s.run || s.rpoGave) && (!s.tape || s.t >= (Number.isFinite(s.handoffT) ? s.handoffT : 0.4)));
  if (s.scramble && past(s, s.scramble.t0 ?? true)) return false;
  if (past(s, s.tucked)) return false;
  if (s.tape ? s.qbRunner && !s.tucked && !s.scramble && s.qb && s.qb.y > s.los : s.qbRunner) return false;
  if ((s.run || s.rpoGave) && (!s.tape || s.t >= (Number.isFinite(s.handoffT) ? s.handoffT : 0.4))) return false;
  return true;
}

const covers = (p) => p.side === "D" && p.pos !== "DL" && p.pos !== "EDGE" && !(p.rush && p.rush.phase !== "dropped");
const blocks = (q) => !!q.block || !!q.screenBlock || !!(q.route && (q.route.block || q.route.stalk)) || q.status === "blocking";

function create(m) {
  const h = (k) => { const x = Math.sin(m.seed * 12.9898 + k * 78.233) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
  return {
    fresh: true, on: 0, ready: 0, drop: S(), lean: S(), hs: S(), rs: S(), twist: S(), tip: S(), look: S(), nod: S(),
    man: "", arm: -1, hand: 0, eyes: 0, side: 0, held: false, at: v3(), into: v3(), arms: [createArm(), createArm()],
    deep: 0.012 * h(1), wide: 0.06 * h(2), high: 0.05 * h(3), ph: 3 * h(4),
  };
}
function reset(C) {
  C.fresh = true; C.on = C.ready = C.hand = C.eyes = C.side = 0; C.man = ""; C.arm = -1; C.held = false; C.arms[0].on = C.arms[1].on = false;
  for (const k of SPRINGS) { C[k].x = 0; C[k].v = 0; }
}
const SPRINGS = ["hs", "rs", "drop", "lean", "twist", "tip", "look", "nod"];
function go(C, s) { if (C.fresh) { s.x = springIn[0]; s.v = 0; } else springNow(s); }

// How free he is of whatever else may have him.
function freedom(m) {
  const I = m.intent, H = I.hands;
  if (!I.legs || I.over || I.ball.on || m.it.v || H.meet > 0 || H.world > 0 || H.pin > 0) return 0;
  if ((m.owned > 0 && !m.over) || m.leaving > 0) return 0;
  let w = 1;
  if (m.owned > 0 && m.took && m.took.kind !== "space" && m.took.kind !== "clear") w = 1 - smooth(0.1, 0.6, m.mix);
  const K = m.catcher, R = m.reach;
  if (K && K.mode) {
    if (K.mode === "held") return 0;
    w *= 1 - smooth(0, 0.35, Math.max(K.body || 0, K.hands || 0, (K.eyes || 0) * 0.6) * (K.live ?? 1));
    if (K.mode === "go" && !K.lane && K.left >= 0) w *= smooth(0.5, 0.8, K.left);
  }
  if (R && (R.on || R.took >= 0 || R.w > 0)) w *= R.on || R.took >= 0 ? 0 : 1 - smooth(0, 0.3, R.w);
  const A = m.react;
  if (A && A.mode && A.on) w *= 1 - smooth(0, 0.8, A.w);
  return w;
}

const poseIn = new Float64Array(3); // dt, on, t of pose()
const G = q4(), T = v3(), O = v3(), pole = v3(), fing = v3(), palm = v3(), f2 = v3(), p2 = v3(), e2 = v3(), guide = v3();

// A point of another player's pose in this one's rig space.
function from(o, f, fk, b, to) {
  const g = fk.gp, x = g[b * 3], z = g[b * 3 + 2], c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  const dx = (f.x + z * c - x * s - to.x) / to.k, dy = (f.y + z * s + x * c - to.y) / to.k, c2 = Math.cos(to.face), s2 = Math.sin(to.face);
  return vset(o, -dx * s2 + dy * c2, (g[b * 3 + 1] * f.k) / to.k, dx * c2 + dy * s2);
}

export default function make() {
  let live = false, air = false, qb = null;
  const men = [];
  return {
    frame(F) {
      const s = F.play;
      live = covering(s); air = live && s.phase === "air";
      men.length = 0; qb = null;
      if (!live) return;
      const items = F.items, id = s.qb ? s.qb.id : null;
      for (let i = 0; i < items.length; i++) {
        const it = items[i], q = it.p;
        if (q.side !== "O" || q.pos === "OL") continue;
        if (q.id === id || q.pos === "QB") { qb = it; continue; }
        if (!it.headless && !blocks(q)) men.push(it);
      }
    },
    intent(m, F, dt, cut) {
      if (cut && m.coverage) reset(m.coverage);
    },
    base(m, F, dt) {
      let C = m.coverage;
      if (!C) {
        if (!live || !m.anim || !covers(m.it.p)) return;
        C = m.coverage = create(m);
      }
      const I = m.intent, s = F.play, p = m.it.p;
      if (I.eyes) return;
      // The stance has him for the first instant.
      const want = live && covers(p) && m.anim.started ? freedom(m) * smooth(0.08, 0.36, s.t) : 0;
      if (want <= 0 && C.on <= 0) { if (!C.fresh) reset(C); return; }
      // Only a cut shows it at once. Coming back mid-play, as when a
      // scrambling quarterback throws, he eases in.
      C.on = C.fresh && m.cut ? want : toward(C.on, want, 0.3, 0.25, dt);
      const on = ease(C.on);
      if (on <= 1e-3 && want <= 0) { reset(C); return; }
      if (C.on <= 0) return;
      poseIn[0] = dt; poseIn[1] = on; poseIn[2] = s.t; pose(C, m, F, want > 0);
      C.fresh = false;
      if (on > 0.3 && (C.ready > 0.3 || C.hand > 0.3 || C.eyes > 0.3) && (!m.layer || m.layer === "loco")) m.layer = "cover";
    },
  };

  // The receiver he plays: the nearest one.
  function pick(C, m) {
    const I = m.intent, k = Math.max(1, m.frame.k);
    let best = 3.2 * k, who = null;
    for (let i = 0; i < men.length; i++) {
      const it = men[i], dx = it.x - I.x, dy = it.y - I.y;
      if (dx > 4 * k || dx < -4 * k || dy > 4 * k || dy < -4 * k) continue;
      const d = Math.sqrt(dx * dx + dy * dy) - (it.p.id === C.man ? 0.5 * k : 0);
      if (d < best) { best = d; who = it; }
    }
    return who;
  }

  function pose(C, m, F, free) {
    const dt = poseIn[0], on = poseIn[1], t = poseIn[2];
    springIn[2] = dt;
    const sk = m.sk, P = m.base, fk = m.fk, g = fk.gp, a = m.anim, I = m.intent, f = m.frame, k = f.k;
    const leg = sk.rig.legs[0], tall = leg.reach + leg.ankleH, A0 = sk.sides[0].arm, reach = A0.lu + A0.ll;
    const v = I.speed, mode = a.sel.st.mode, way = a.steer.live && !a.steer.given ? a.steer.way : -1;

    // ---- Settled and ready.
    let ready = 1 - smooth(2.6, 5.2, v);
    if (way > 0) ready = Math.max(ready, 1 - smooth(4.2, 5.5, v));
    else ready *= 1 - 0.6 * smooth(3, 8, a.surge) * smooth(1.5, 3, v);
    if (mode === "start" || mode === "cut") ready *= 0.4;
    if (a.steer.live && a.steer.flip) ready *= 0.3;
    if (free) { aimSpring(ready, 0.09); glide(C, C.rs); C.ready = went[0]; }
    const rd = C.ready * on;

    // ---- The man beside him.
    let who = free ? pick(C, m) : null;
    if (who && C.man && who.p.id !== C.man && (C.hand > 0 || C.eyes > 0)) who = null; // let go of the last one first
    if (who && who.p.id !== C.man) { C.man = who.p.id; C.side = 0; C.held = false; }
    const o = C.man ? F.man(C.man) || F.last(C.man) : null;
    let chest = -Math.atan2(g[26] - g[56], g[24] - g[54]);
    const mx = (g[24] + g[54]) / 2, my = (g[25] + g[55]) / 2, mz = (g[26] + g[56]) / 2;

    let hand = 0, eyes = 0, twist = 0, tip = 0, look = 0, nod = 0, rel = 0, far = 9;
    if (o && o !== m) {
      // Where he is from this chest, and how the two move together.
      from(O, o.frame, o.fk, 3, f);
      const dx = O[0] - mx, dz = O[2] - mz;
      far = Math.sqrt(dx * dx + dz * dz);
      rel = wrap(Math.atan2(dx, dz) - chest);
      if (who) {
        const q = who.p, rx = I.vx - (q.vx || 0), ry = I.vy - (q.vy || 0), rv = Math.sqrt(rx * rx + ry * ry);
        const K = o.catcher, busy = o.intent.down || (o.owned > 0 && !o.over && o.mix > 0.5) ? 0 : K && K.mode ? 1 - smooth(0.4, 0.9, (K.hands || 0) * (K.live ?? 1)) : 1;
        // He feels for a man crossing him too, but not one flying past.
        const pace = 1 - smooth(4, 7.5, rv), late = smooth(0.3, 0.7, t), off = Math.abs(rel);
        const span = reach + sk.shoulder[0] + o.sk.chest.half;
        // Where the two will be a moment on, so he lets go in time.
        const c = Math.cos(f.face), sn = Math.sin(f.face), ahead = 0.1 / k;
        const ax = dx - (-rx * sn + ry * c) * ahead, az = dz - (rx * c + ry * sn) * ahead;
        const far2 = Math.sqrt(ax * ax + az * az), rel2 = wrap(Math.atan2(ax, az) - chest);
        hand = Math.min(room(far, off, span), room(far2, Math.abs(rel2), span)) * pace * late * busy * (1 - smooth(6, 11, Math.abs(a.face.v)));
        // Which hand: the near one, kept while he stays roughly ahead.
        const near = rel >= 0 ? 0 : 1;
        if (C.hand <= 0 || C.arm < 0) C.arm = near;
        const sg = C.arm ? -1 : 1;
        hand *= smooth(-0.7, -0.3, Math.min(rel * sg, rel2 * sg));
        // Only where the hand can land on him. Once on, it holds a little further.
        if (hand > 0) {
          const slack = C.hand > 0.5 ? 0.1 : 0;
          hand *= 1 - smooth(1.1 + slack, 1.3 + slack, stretch(C, m, o, reach, ax - dx, az - dz));
        }
        if (!air) {
          eyes = (1 - smooth(2.0, 3.2, far * Math.min(k, 1.3))) * (1 - smooth(2.3, 2.9, off)) * (1 - smooth(5, 9, rv)) * late * busy;
          // Running with him counts for more than drifting past him.
          eyes *= 0.6 + 0.4 * smooth(1.5, 4, v);
        }
        twist = clamp(rel * 0.35, -0.35, 0.35) * Math.max(hand, eyes * 0.6);
        tip = Math.sign(rel) * 0.07 * hand * smooth(span * 0.8, span * 1.15, far) * smooth(0.5, 1.3, off);
      }
    }
    aimSpring(smooth(0.05, 0.7, hand), 0.07); glide(C, C.hs); C.hand = went[0];
    C.eyes = C.fresh ? eyes : toward(C.eyes, eyes, 0.3, 0.3, dt);
    const hw = C.hand * on, ew = ease(C.eyes) * on;

    // ---- Hips and trunk.
    const sink = clamp(g[4] - (0.74 + C.deep) * tall, 0, 0.12 * tall);
    const fx = Math.sin(chest), fz = Math.cos(chest);
    const now = Math.atan2((mx - g[3]) * fx + (mz - g[5]) * fz, my - g[4]);
    const lean = clamp(0.68 - now, 0, 0.4);
    aimSpring(sink, 0.1); go(C, C.drop); const drop = C.drop.x * rd;
    aimSpring(lean, 0.1); go(C, C.lean); const pitch = C.lean.x * rd;
    aimSpring(twist, 0.1); go(C, C.twist); const tw = C.twist.x * on;
    aimSpring(tip, 0.1); go(C, C.tip); const tp = C.tip.x * on;
    if (drop + pitch + Math.abs(tw) + Math.abs(tp) + hw + ew < 2e-3 && rd < 2e-3) { C.look.x = C.look.v = C.nod.x = C.nod.v = 0; C.arms[0].on = C.arms[1].on = false; return; }
    bendIn[0] = drop; lowerNow(sk, P, fk);
    // Tipping forward turns about his left; tipping left about his back.
    const lx = fz, lz = -fx;
    bendIn[0] = lx * pitch - fx * tp; bendIn[1] = tw; bendIn[2] = lz * pitch - fz * tp; bendTrunkNow(sk, P, fk);

    // ---- Eyes.
    fk1(sk, P, fk, 5); fk1(sk, P, fk, 6);
    chest += tw;
    if (ew > 0 || C.look.x) {
      if (o && o !== m && who) {
        const have = wrap(yawOf(getG(G, fk, 6)) - chest);
        let to = wrap(rel - tw);
        if (C.side && to * C.side < -2.4) to += C.side * 2 * Math.PI;
        else if (Math.abs(to) > 0.3) C.side = Math.sign(to);
        // Between the man and the quarterback, where both can be seen.
        let aim = to * 0.8;
        if (qb) {
          const qy = wrap(Math.atan2(qb.y - f.y, qb.x - f.x) - f.face - chest);
          const gap = wrap(qy - to);
          if (Math.abs(qy) < 1.8 && Math.abs(gap) < 2.2) aim = to * 0.85 + gap * 0.35;
        }
        aim = clamp(aim, -1.1, 1.1);
        // Eyes already on him stay there.
        const share = smooth(0.15, 0.6, Math.abs(have - to));
        look = clamp(aim - have, -1.2, 1.2) * share;
        nod = -0.1 * Math.abs(look); // chin up as he looks round
      } else { look = C.look.x; nod = C.nod.x; }
    }
    aimSpring(look, 0.1); go(C, C.look); aimSpring(nod, 0.1); go(C, C.nod);
    const ly = C.look.x * ew, ln = C.nod.x * ew - pitch * 0.8;
    bendIn[0] = lx * ln + fx * tp * 0.5; bendIn[1] = ly; bendIn[2] = lz * ln + fz * tp * 0.5; bendHeadNow(sk, P, fk);
    if (drop >= 1e-4 || pitch + Math.abs(tw) + Math.abs(tp) > 0) refresh(sk, P, fk);

    // ---- Arms.
    const cx = Math.cos(chest), cz = Math.sin(chest); // left = (cx, -cz), forward = (cz, cx)
    if (hw <= 0) C.held = false;
    else if (o && o !== m) spot(C, m, o, dt, cx, cz, reach, smooth(0.02, 0.3, hand));
    // Wrists turn once the hands are out of the stance.
    const wrist = smooth(0.25, 0.5, t);
    for (let i = 0; i < 2; i++) {
      const r = rd * 0.9, h = i === C.arm && C.held ? hw : 0;
      const mem = C.arms[i];
      if (r <= 1e-3 && h <= 1e-3) { mem.on = false; continue; }
      const Sd = sk.sides[i], sg = Sd.sg, sh = Sd.arm.a * 3, wr = Sd.hand * 3;
      // The wrist from the shoulder: out, up and forward, in arm lengths.
      let out = 0, up = 0, fw = 0, u = 0;
      if (r > 1e-3) {
        // A little of the stride stays in the hands.
        const sw = clamp(((g[wr] - g[sh]) * cz + (g[wr + 2] - g[sh + 2]) * cx) / reach, -0.8, 0.8) * smooth(0.5, 2.5, v);
        const bob = 0.025 * Math.sin(t * 7 + C.ph + i * 1.3);
        out = 0.22 + C.wide; up = -0.3 + C.high + bob + 0.1 * sw; fw = 0.55 + 0.15 * sw;
        vset(pole, cx * 0.6 * sg - cz * 0.4, -0.8, -cz * 0.6 * sg - cx * 0.4);
        vset(fing, -cx * 0.25 * sg + cz * 0.8, 0.55, cz * 0.25 * sg + cx * 0.8);
        vset(palm, -cx * 0.75 * sg + cz * 0.6, -0.2, cz * 0.75 * sg + cx * 0.6);
      }
      if (h > 1e-3) {
        const nx = C.into[0] * cx + C.into[2] * cz, nz = -C.into[0] * cz + C.into[2] * cx;
        // Fingers up and forward across him, palm flat on him.
        vnorm(vset(f2, cz * 0.7 - nx * 0.7 * (cz * nx + cx * nz), 0.7, cx * 0.7 - nz * 0.7 * (cz * nx + cx * nz)), 0, 1, 0);
        vset(p2, nx, -0.1, nz);
        const back = Sd.palmLen;
        const to = (C.at[0] * sg - (f2[0] * cx - f2[2] * cz) * sg * back) / reach, tu = (C.at[1] - f2[1] * back) / reach, tf = (C.at[2] - (f2[0] * cz + f2[2] * cx) * back) / reach;
        within(to, tu, tf);
        if (r > 1e-3) {
          u = h / Math.max(h, r);
          out += (B[0] - out) * u; up += (B[1] - up) * u; fw += (B[2] - fw) * u;
          for (let c = 0; c < 3; c++) { fing[c] += (f2[c] - fing[c]) * u; palm[c] += (p2[c] - palm[c]) * u; }
        } else { u = 1; out = B[0]; up = B[1]; fw = B[2]; vcopy(fing, f2); vcopy(palm, p2); }
        elbow(out, up, fw);
        vset(e2, cx * B[0] * sg + cz * B[2], B[1], -cz * B[0] * sg + cx * B[2]);
        if (u < 1) { vnorm(pole); for (let c = 0; c < 3; c++) pole[c] += (e2[c] - pole[c]) * u; }
        else vcopy(pole, e2);
      }
      armIn[0] = g[sh] + (cx * out * sg + cz * fw) * reach; armIn[1] = g[sh + 1] + up * reach; armIn[2] = g[sh + 2] + (-cz * out * sg + cx * fw) * reach;
      armIn[3] = 0.35 - 0.25 * u; armIn[4] = Math.max(h, r); armIn[5] = dt; armIn[6] = wrist;
      vset(guide, cx * 0.75 * sg + cz * 0.25, -0.6, -cz * 0.75 * sg + cx * 0.25);
      carryArmNow(sk, P, fk, i, pole, fing, palm, mem, guide);
    }
    seat(sk, P, fk);
  }
}

const B = v3();
// Keeps a wrist where the arm holds it easily: out to the side or ahead,
// clear of the shoulder and not straight under it. Leaves it in B.
function within(o, u, f) {
  let az = Math.atan2(o, f), hz = Math.sqrt(o * o + f * f);
  if (az < -2) az += 2 * Math.PI; // round behind him counts as behind
  az = clamp(az, -0.5, 2.2);
  hz = Math.max(hz, 0.4);
  u = clamp(u, -1.15 * hz, 0.2 * hz);
  const r = Math.sqrt(hz * hz + u * u), k = r < 0.5 ? 0.5 / r : 1;
  B[0] = Math.sin(az) * hz * k; B[1] = u * k; B[2] = Math.cos(az) * hz * k;
}
// Where the elbow goes for a wrist at (o, u, f): hanging under the arm and
// a little out, turning back as the hand drops beside him. It is worked
// out from the way the arm reaches, so it always lies across that way.
function elbow(o, u, f) {
  const r = Math.sqrt(o * o + u * u + f * f) || 1, hz = Math.sqrt(o * o + f * f) || 1e-3;
  const ho = o / hz, hf = f / hz, nu = u / r, nh = hz / r;
  const a = 0.6 + 0.9 * smooth(0.45, 0.9, -nu) * (1 - smooth(0.2, 0.9, hf)), ca = Math.cos(a), sa = Math.sin(a);
  B[0] = ho * nu * ca + hf * sa; B[1] = -nh * ca; B[2] = hf * nu * ca - ho * sa;
}

// How well a man `far` off and `off` radians round from his chest can be
// reached: not so near that the arm folds up, nor behind him.
const room = (far, off, span) => smooth(span * 0.3, span * 0.48, far) * (1 - smooth(span * 1.15, span * 1.45, far)) * (1 - smooth(1.9, 2.35, off));

// How far, in arm lengths, the other man's near side is from the shoulder
// of the arm reaching, now or a moment on.
function stretch(C, m, o, reach, ax, az) {
  const g = m.fk.gp, sh = m.sk.sides[C.arm].arm.a * 3, ok = o.sk, sc = o.frame.k / m.frame.k;
  from(T, o.frame, o.fk, 4, m.frame);
  const x = T[0] - g[sh], z = T[2] - g[sh + 2], y = clamp(T[1] - g[sh + 1], -0.5 * reach, 0.1 * reach);
  const d = Math.sqrt(x * x + z * z) || 1e-3, nx = x / d, nz = z / d;
  const oy = -Math.atan2(o.fk.gp[26] - o.fk.gp[56], o.fk.gp[24] - o.fk.gp[54]) + o.frame.face - m.frame.face;
  const ofx = Math.sin(oy), ofz = Math.cos(oy), deep = (ok.chest.front + ok.chest.back) / 2;
  const ea = (nx * ofx + nz * ofz) / deep, ec = (nx * ofz - nz * ofx) / ok.chest.half, rad = sc / Math.sqrt(ea * ea + ec * ec);
  const h0 = Math.max(0, d - rad), h1 = Math.max(0, Math.sqrt((x + ax) * (x + ax) + (z + az) * (z + az)) - rad), h = Math.max(h0, h1);
  return Math.sqrt(h * h + y * y) / reach;
}

// The spot on the other man's side that faces this shoulder, kept as an
// offset from the shoulder (left, up, forward of his chest) and inside
// what the arm reaches easily. Letting go, the hand comes round with his
// chest. (cx, -cz) is his left.
function spot(C, m, o, dt, cx, cz, reach, follow) {
  if (follow <= 0 && C.held) return;
  const Sd = m.sk.sides[C.arm], g = m.fk.gp, sh = Sd.arm.a * 3, ok = o.sk, sc = o.frame.k / m.frame.k;
  from(T, o.frame, o.fk, 4, m.frame);
  // On his ribs.
  const bx = T[0], by = T[1], bz = T[2];
  let nx = bx - g[sh], nz = bz - g[sh + 2];
  const d = Math.sqrt(nx * nx + nz * nz) || 1e-3;
  nx /= d; nz /= d;
  // How thick he is that way.
  const oy = -Math.atan2(o.fk.gp[26] - o.fk.gp[56], o.fk.gp[24] - o.fk.gp[54]) + o.frame.face - m.frame.face;
  const ofx = Math.sin(oy), ofz = Math.cos(oy), along = -(nx * ofx + nz * ofz), across = nx * ofz - nz * ofx;
  const mid = (ok.chest.front - ok.chest.back) / 2, deep = (ok.chest.front + ok.chest.back) / 2, wide = ok.chest.half;
  const ea = along / deep, ec = across / wide, rad = (1 / Math.sqrt(ea * ea + ec * ec) + 0.02) * sc;
  const x = bx + ofx * mid * sc - nx * rad - g[sh], z = bz + ofz * mid * sc - nz * rad - g[sh + 2];
  let y = clamp(by - g[sh + 1], -0.5 * reach, 0.1 * reach);
  // Out to his side and forward, in arm lengths.
  const sg = Sd.sg;
  let out = (x * cx - z * cz) * sg, fw = x * cz + z * cx;
  // Round his side, never across his chest nor far behind him, and not so
  // near that the arm folds against the shoulder.
  const hz0 = Math.sqrt(out * out + fw * fw), lean = Math.max(0, 0.6 * reach - hz0) + 0.05 * reach;
  let az = Math.atan2(out + (nx * cx - nz * cz) * sg * lean, fw + (nx * cz + nz * cx) * lean), hz = hz0;
  if (az < -2) az += 2 * Math.PI;
  az = clamp(az, -0.4, 2.15);
  hz = Math.max(hz, 0.45 * reach);
  out = Math.sin(az) * hz; fw = Math.cos(az) * hz;
  const r = Math.sqrt(hz * hz + y * y), hi = 1.15 * reach;
  if (r > hi) { out *= hi / r; y *= hi / r; fw *= hi / r; }
  let no = (nx * cx - nz * cz) * sg, nf = nx * cz + nz * cx;
  no = Math.max(no, -0.2); nf = Math.max(nf, -0.3);
  const nl = Math.sqrt(no * no + nf * nf) || 1;
  no *= sg / nl; nf /= nl; out *= sg;
  const e = C.held && !C.fresh ? damp(0.04, dt) * follow : 1;
  C.at[0] += (out - C.at[0]) * e; C.at[1] += (y - C.at[1]) * e; C.at[2] += (fw - C.at[2]) * e;
  C.into[0] += (no - C.into[0]) * e; C.into[2] += (nf - C.into[2]) * e;
  const l = Math.sqrt(C.into[0] * C.into[0] + C.into[2] * C.into[2]) || 1;
  C.into[0] /= l; C.into[2] /= l;
  C.held = true;
}
