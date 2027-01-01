// Linemen, rushers and blockers moving free of contact.
// See index.js for the hooks a layer may have.
//
// The men layers/loco.js passes over get a heavy stride of their own and
// carry themselves like linemen on top of locomotion's pose: pads low,
// hands ready as a blocker nears his man, a rusher bent into his rush.
// It is laid under the stance layer's handover and under contact, so
// both ease across it by themselves.
import { clamp, lerp, smooth, wrap, spring } from "../locomotion/math.js";
import { createSteerInput } from "../locomotion/steer.js";
import { keepStyle } from "./loco.js";
import { jit } from "./stance/roles.js";
import { bodyOf } from "./stance/body.js";
import { OPEN } from "./stance/getoff.js";
import { createShape, shape, chestYaw, leanOf, tiltOf, strideOf } from "./trench/shape.js";
import { spreadSteps } from "./rush/steps.js";
import { throughMesh, throughFake } from "./rush/read.js";
import { createRecover, trackRecover, chaseOf, steerRecover } from "./rush/recover.js";
import { createField, readField, seeQb, createRush, trackRush, keepsLegs, steerRush, carryRush, tackling, anticipates } from "./rush/carry.js";

const NONE = 0, BLOCK = 1, RUSH = 2;
const HEAVY = { OL: 1, DL: 1, EDGE: 0.9, TE: 0.9, FB: 0.9, LB: 0.75, RB: 0.6, S: 0.45, WR: 0.4, CB: 0.4 };
const SLOT = { LT: 0, LG: 1, C: 2, RG: 3, RT: 4, LE: 5, LDT: 6, RDT: 7, RE: 8, NT: 9, Y: 10, F: 11, RB: 12, X: 3, Z: 6, H: 9, MIKE: 1, WILL: 4, SAM: 7 };
// The least gap kept between his chest and that of the man ahead, as on
// the get-off, and between their heads; how far his hips sit back per
// radian of lean; how near another body has to be before his hips give
// way, and the furthest they do.
const GAP = 0.64, HEADS = 0.5, BACK = 0.28, CLOSE = 1, GIVE = 0.12;
const ease = (t) => t * t * (3 - 2 * t);
const toward = (v, goal, up, down) => clamp(goal, v - down, v + up);
const S = () => ({ x: 0, v: 0 });

// Whether the ball is being run with, after which chasing defenders are
// another layer's.
function carried(s) {
  if (s.phase === "yac" || s.carrier) return true;
  if (!s.tape) return !!s.qbRunner;
  // A tape takes any fast move of a quarterback who later ran for a run.
  if (s.optionKeep) return !!s.scramble && s.t >= (s.scramble.t0 || 0);
  if (s.crossedAt !== undefined) return s.t >= s.crossedAt;
  return !!s.qbRunner && !!s.qb && s.qb.y > s.los;
}

// A back coming for a handoff, or riding the mesh.
function meshing(p, s) {
  const d = s.drop;
  if (s.mesh && throughMesh(s, p)) return true;
  if (s.playAction && throughFake(s, p)) return true;
  if (!d || p.routeKey !== "mesh") return false;
  if (d.run) return true;
  return !!(d.rpo || d.option || d.shovel) && s.phase === "live" && s.t < (d.shovel || d.mesh || 0) + 0.35;
}

// A back who blocks after his fake runs the fake on locomotion's legs.
function sellsFake(m) {
  const I = m.intent, q = m.it.pose;
  if (I.kind !== "block" || I.why !== "block" || !m.anim || I.eyes || q.engaged || I.partner || m.it.v || q.rise < 0.5) return;
  I.why = ""; I.over = ""; I.legs = true; I.source = "locomotion";
  const H = I.hands; H.pin = H.world = H.meet = H.press = H.open = H.reach = 0;
  I.kind = I.speed > 0.6 ? "run" : "stand"; I.fade = 0.3;
}

// What this layer makes of him now.
export function roleOf(m, s) {
  const p = m.it.p, I = m.intent;
  if (!m.anim || I.eyes || p === s.qb || p.pos === "QB") return NONE;
  if (p.side === "D") {
    if (carried(s)) return NONE;
    return (p.rush && p.rush.phase !== "dropped") || I.kind === "rush" ? RUSH : NONE;
  }
  if (s.carrier === p.id) return NONE;
  if (p.pos === "OL") return BLOCK;
  const r = p.route;
  if (!(p.block || p.screenBlock || (r && (r.block || r.stalk)) || p.status === "blocking")) return NONE;
  return meshing(p, s) ? NONE : BLOCK;
}

// The most lean that may be added to a trunk leaning `have` radians, a
// point `torso` up it now `reach` ahead of his spot, with the nearest man
// in his way `room` ahead: that point stays in his own half of the gap.
export function leanRoom(add, have, reach, room, torso, u, gap = GAP) {
  if (add <= 0 || room >= OPEN) return add;
  const spare = (room - gap * u) / 2 - reach;
  if (spare <= 0) return 0;
  // How far each radian added carries the chest forward.
  const per = Math.max(0.1 * u, torso * Math.cos(clamp(have + add / 2, 0, 1.2)) - BACK * u);
  return Math.min(add, spare / per);
}

export default function create() {
  const men = new WeakMap(), W = createField();
  let live = false, t = 0, runs = false, given = false, turned = false, qx = 0, qy = 0, qbSeen = false, cx = 0, cy = 0, cSeen = false, qvx = 0, qvy = 0;

  function of(m) {
    let o = men.get(m);
    if (o) return o;
    const p = m.it.p, seed = (m.seed * 131 + (p.num | 0) * 7919) | 0 || 1;
    const T = createSteerInput();
    // He goes the way the game turns him; only the effort is his own.
    T.cover = false; T.give = 1; T.close = true; T.style = seed;
    T.heavy = Math.max(0.6, HEAVY[p.pos] ?? 0.6); T.slot = SLOT[p.label] ?? (m.seed % 13);
    o = { T, C: createShape(), role: NONE, w: 0, arms: 1, fresh: true, set: false, on: false, heavy: HEAVY[p.pos] ?? 0.6,
      j0: jit(seed, 1), j1: jit(seed, 2), j2: jit(seed, 3), j3: jit(seed, 4),
      lean: S(), sink: S(), guard: S(), punch: S(), bank: S(), aim: S(), look: S(), add: S(), beat: S(), room: S(), high: S(), under: S(), sit: S(), tilt: S(), held: S(), gx: S(), gy: S(),
      B: bodyOf(m.sk), u: bodyOf(m.sk).u, stand: bodyOf(m.sk).stand, ahead: OPEN, R: null, rush: false, V: null, chase: 0 };
    m.trench = o;
    men.set(m, o);
    return o;
  }

  function frame(F) {
    const s = F.play, ctx = F.ctx;
    live = !!s && !ctx.huddle && (s.phase === "live" || s.phase === "air" || s.phase === "yac");
    if (!live) return;
    t = (s.t || 0) + (ctx.lead > 0 ? ctx.lead : 0);
    const d = s.drop;
    const mesh = s.mesh && s.mesh.kind;
    runs = !!(d && (d.run || d.option || d.shovel)) || mesh === "handoff" || mesh === "option" || (!F.tape && !!s.runBlocking);
    given = s.physics === 2 && !!s.runFit && s.runFit.t0 > 0 && s.t >= s.runFit.t0 - 1e-6;
    turned = qbSeen = cSeen = false; qvx = qvy = 0;
    const items = F.items;
    for (let i = 0; i < items.length; i++) {
      const it = items[i], q = it.p;
      if (q.pos === "QB" && q.side === "O") { qx = it.x; qy = it.y; qbSeen = true; qvx = q.vx || 0; qvy = q.vy || 0; }
      if (s.carrier && q.id === s.carrier) { cx = it.x; cy = it.y; cSeen = true; turned = q.side === "D"; }
    }
    // The quarterback looked out of may be left out of the list.
    if (!qbSeen && F.eye) {
      qx = F.eye[0]; qy = F.eye[1]; qbSeen = true;
      if (s.qb) { qvx = s.qb.vx || 0; qvy = s.qb.vy || 0; }
    }
    readField(W, s, t);
    if (qbSeen) seeQb(W, qx, qy, qvx, qvy);
  }

  function intent(m, F, dt, cut) {
    const role = live ? roleOf(m, F.play) : NONE;
    let o = men.get(m);
    if (!role) {
      if (live && F.play.playAction && F.play.phase === "live" && throughFake(F.play, m.it.p)) sellsFake(m);
      if (!o) return;
      if (cut) { o.w = 0; o.fresh = true; o.role = NONE; }
      o.on = false;
      if (o.R) { o.R.steps.rate = 1; o.R.steps.hold = false; }
      return;
    }
    // A receiver who turns to block in mid-stride (screenBlock.from) eases
    // into this carriage, as he does when this layer has had him before.
    const sb = m.it.p.screenBlock, mesh = F.play.mesh;
    // So does a back out of the mesh he ran through or out of a fake, and
    // one whom a handoff at the mesh makes a blocker (s.runFit.t0).
    const fake = F.play.playAction;
    const joined = (!!sb && sb.from !== undefined) || (!!fake && fake.rb === m.it.p.id && Number.isFinite(fake.out)) || (!!mesh && mesh.rb === m.it.p.id && m.it.p.routeKey !== "mesh" && Number.isFinite(mesh.at) && (mesh.kind === "rpo" || mesh.kind === "option"));
    if (!cut && !(o && o.on) && (joined || (given && m.it.p.pos !== "OL")) && m.anim.started) {
      o ||= of(m);
      if (o.fresh) { o.fresh = false; o.w = 0; o.joins = true; }
    }
    o ||= of(m);
    // (And keeps his own way of running, which can't be swapped at once.)
    const r = m.it.p.route;
    o.keeps = joined && !(r && (r.block || r.stalk));
    if (cut) { o.fresh = true; o.joins = false; }
    o.on = !(role === BLOCK && turned);
    o.role = role;
    // A rusher gathering himself keeps locomotion's legs, so that slowing
    // under 2 yd/s doesn't drop him onto the old figure.
    const I = m.intent, q = m.it.pose;
    o.rush = role === RUSH && !runs;
    if (o.rush) {
      // On a pass he keeps them coming free of a block and closing to hit.
      const R = o.R || (o.R = createRush(m.it.p, F.play));
      trackRush(R, m, F.play, W, dt, cut, F.ctx);
      if (keepsLegs(m, W)) { I.legs = true; I.source = "locomotion"; I.over = I.hands.reach > 0 ? "right" : ""; }
      return;
    }
    if (role === BLOCK && !runs && I.legs && m.it.p.block) trackRecover(o.V || (o.V = createRecover()), m, F.play, F.items, t, cut);
    else if (o.V) o.V.seen = false;
    if (I.why === "rush" && !I.legs && !I.partner && !q.engaged && !((q.freed && q.freed.by) || q.beaten) && !m.it.v && !(q.rise < 0.5) && I.key.startsWith("held")) {
      I.legs = true; I.source = "locomotion"; I.over = I.hands.reach > 0 ? "right" : "";
    }
  }

  // How free he is of whoever else has a claim on him.
  function share(m, F) {
    const I = m.intent, s = F.play, p = m.it.p;
    let w = 1;
    const C = m.catcher, R = m.reach;
    if (C && C.mode) w *= C.mode === "held" ? 0 : C.mode === "go" && !C.lane && C.left >= 0 ? smooth(0.5, 0.9, C.left) : 1 - smooth(0, 0.4, Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1));
    if (R && (R.on || R.took >= 0)) w = 0; else if (R && R.w > 0) w *= 1 - smooth(0, 0.3, R.w);
    const ti = s.throwInfo;
    if (p.side === "O" && s.phase === "air" && ti && ti.targetId === p.id && !ti.throwaway) w = 0;
    if (I.ball.on || (F.holder && F.holder.id === p.id)) w = 0;
    const A = m.react;
    if (A && A.mode && A.w > 0) w *= 1 - smooth(0, 0.8, A.w);
    return w;
  }

  function loco(m, inp, F, dt) {
    const o = men.get(m);
    if (!o) return;
    const T = o.T, I = m.intent, a = m.anim;
    // Locomotion starting over, as out of a block, starts in this carriage.
    if (!a.started) { o.fresh = true; o.joins = false; }
    const fresh = o.fresh;
    // Whoever else has claimed him this frame has him.
    let want = o.on && (!m.layer || m.layer === "stance" || m.layer === "loco") ? share(m, F) : 0;
    // Under a tackle that has taken him whole, his gather stays a moment
    // so that the way in starts from it.
    if (want > 0 && o.rush && W.hit && tackling(W, m.id) && !(!fresh && m.owned > 0 && !m.over && m.took && (m.took.kind === "sack" || m.took.kind === "tackle") && t - W.hit.t0 < 0.4)) want = 0;
    // A takedown that claims him over this pose.
    if (want > 0 && o.rush && m.takedown && m.takedown.w > 0) want *= 1 - clamp(m.takedown.w, 0, 1);
    if (want > 0) want *= smooth(0, 0.15, t);
    if (fresh) o.w = o.on ? want : 0;
    else if (!I.legs) { /* leaving for the bridge: the core's own fade carries it off */ }
    else o.w = toward(o.w, want, dt / 0.3, dt / (live ? 0.3 : 0.45));
    if (o.R) { o.R.steps.rate = 1; o.R.steps.hold = false; }
    if (o.w <= 0 && !o.on) { T.on = false; o.fresh = true; return; }

    // Another layer may have taken his steering already.
    const theirs = inp.steer && inp.steer !== T && inp.steer.on;
    if (!theirs) {
      const H = I.hands, free = !I.over && !(H.meet > 0 || H.world > 0 || H.pin > 0);
      T.on = true; T.watch = inp.face;
      // Pressed close to someone, the stride is the plain one.
      T.effort = o.on ? ease(want) * (fresh ? 1 : 1 - clamp(o.room.x, 0, 1)) : 0;
      if (o.keeps) keepStyle(T, m.it.p);
      else { T.heavy = Math.max(0.6, o.heavy); T.slot = SLOT[m.it.p.label] ?? (m.seed % 13); }
      if (o.joins) { if (o.w >= want) o.joins = false; else T.effort *= ease(o.w); }
      T.arms = free ? 1 - 0.7 * clamp(o.guard.x, 0, 1) : 0;
      T.threat = o.role === RUSH ? 0.8 : 0.5 * clamp(o.punch.x, 0, 1);
      if (o.rush && o.R) steerRush(o.R, m, inp, T, W, F.play, dt, fresh, o.on && I.legs ? ease(want) : 0);
      else if (o.V && o.role === BLOCK && !runs) {
        o.chase = chaseOf(o.V, m, t, dt, fresh);
        T.lead = steerRecover(o.V, m, inp.face, dt, fresh, o.on && I.legs ? ease(want) : 0);
      } else { T.lead = 0; o.chase = 0; }
      inp.steer = T;
      inp.route = null;
    } else { T.on = false; o.chase = 0; }
  }

  function go(sp, goal, half, dt, fresh) {
    if (fresh) { sp.x = goal; sp.v = 0; return goal; }
    return spring(sp, goal, half, dt);
  }

  function run(m, F, dt) {
    const o = men.get(m);
    if (!o) return;
    if (o.w <= 0) { o.fresh = o.set = false; return; }
    const I = m.intent, p = m.it.p, s = F.play, a = m.anim, sk = m.sk, fk = m.runFk, C = o.C, k = m.frame.k;
    const fresh = o.fresh || !o.set; o.fresh = false; o.set = true;
    const w = ease(o.w);
    const yaw = chestYaw(fk), head = m.frame.face + yaw, hc = Math.cos(head), hs = Math.sin(head);
    const v = I.speed / k, along = v > 0.05 ? (I.vx * hc + I.vy * hs) / I.speed : 0;
    const move = smooth(0.4, 2, v), fast = smooth(3, 7, v), fwd = smooth(-0.1, 0.7, along) * move;
    const role = o.role, hv = o.heavy, x = m.frame.x, y = m.frame.y;
    const R = o.rush ? o.R : null;
    if (R) { R.foe = false; R.fd = 9; R.fhit = 0; R.bd = 9; }

    // Who is in front of him.
    let near = 0, hit = 0, room = OPEN, toX = 0, toY = 0, best = 0, crowd = 0, gx = 0, gy = 0;
    // His chest from his spot, on the field.
    const g0 = fk.gp, fc = Math.cos(m.frame.face), fs = Math.sin(m.frame.face), mx = (g0[24] + g0[54]) / 2, mz = (g0[26] + g0[56]) / 2;
    const bx = mz * fc - mx * fs, by = mz * fs + mx * fc;
    if (o.on || !fresh) {
      const items = F.items, far = role === BLOCK ? 5 : 3.2, look = 0.25;
      for (let i = 0; i < items.length; i++) {
        const it = items[i], q = it.p;
        if (q === p || q.id === m.id) continue;
        const dx = (it.x - x) / k, dy = (it.y - y) / k;
        if (dx > 6 || dx < -6 || dy > 6 || dy < -6) continue;
        const f = dx * hc + dy * hs, l = Math.abs(-dx * hs + dy * hc);
        // Anyone close in front leaves less room to lean into. A man off
        // to one side, or already alongside, leaves him room.
        if (f > -0.2 && f < OPEN && l < 1.2) {
          const closing = Math.max(0, ((I.vx - (q.vx || 0)) * hc + (I.vy - (q.vy || 0)) * hs) / k);
          let ahead = Math.max(0, f - Math.min(0.5, closing * 0.16));
          // Seen from outside he may lean into the man he is about to hit.
          if (R && !F.eye && q.pos === "QB" && s.phase === "live") ahead = f + 0.7;
          let aside = Math.max(smooth(0.5, 1.2, l), 1 - smooth(-0.1, 0.35, f));
          // A rusher running free slips past a man off his shoulder.
          if (R && (R.loose || R.won >= 0) && q.pos !== "QB") aside = Math.max(aside, smooth(0.35, 0.85, l));
          room = Math.min(room, ahead + (OPEN - ahead) * aside);
        }
        if (q.side !== p.side && f < 2 && f > -2 && l < 2 && it.pose.kind !== "down") {
          const ex = dx - bx, ey = dy - by, d = Math.sqrt(ex * ex + ey * ey);
          crowd = Math.max(crowd, 1 - smooth(0.8, 1.4, Math.min(d, Math.sqrt(f * f + l * l))));
          if (d < CLOSE * o.u && d > 1e-3) {
            // Straight through him there is no telling which way.
            const give = (Math.min(GIVE * o.u, (CLOSE * o.u - d) * 0.4) * smooth(0.05, 0.25, d)) / d;
            gx -= ex * give; gy -= ey * give;
          }
        }
        if (!o.on || q.side === p.side || it.pose.kind === "down") continue;
        const isQb = q.pos === "QB";
        if (isQb && (R || role !== RUSH || s.phase !== "live")) continue;
        if (R && q.id === R.beat) {
          R.bx = dx; R.by = dy; R.bd = Math.sqrt(dx * dx + dy * dy);
          // Nor while that man trails him.
          if (W.t - R.shown < 1.5 || f < 0.6) continue;
        }
        // Judged a moment ahead, so the hands come up in time.
        const rx = dx + ((q.vx || 0) - I.vx) * look / k, ry = dy + ((q.vy || 0) - I.vy) * look / k;
        const pf = rx * hc + ry * hs, pl = Math.abs(-rx * hs + ry * hc);
        const d = Math.min(Math.sqrt(f * f + l * l), Math.sqrt(pf * pf + pl * pl));
        const front = role === BLOCK ? smooth(-0.3, 0.6, Math.max(f, pf) / Math.max(0.5, d)) : smooth(0.3, 0.8, Math.max(f, pf) / Math.max(0.5, d));
        const n = (1 - smooth(far * 0.45, far, d)) * front;
        if (n > best) { best = n; toX = dx; toY = dy; }
        near = Math.max(near, n);
        const h = (1 - smooth(1.3, role === BLOCK ? 2.8 : 2.5, d)) * front;
        hit = Math.max(hit, h);
        if (R) {
          R.fhit = Math.max(R.fhit, h);
          if (d < R.fd && pf > 0 && pl < (R.loose ? 0.9 + pf * 0.35 : 1 + pf * 0.8)) { R.foe = true; R.fd = d; R.fx = dx; R.fy = dy; }
        }
      }
      if (o.on && role === RUSH && s.phase === "live" && qbSeen) {
        const dx = (qx - x) / k, dy = (qy - y) / k, d = Math.sqrt(dx * dx + dy * dy), f = dx * hc + dy * hs;
        const front = smooth(0, 0.6, f / Math.max(0.5, d));
        // He may be the one looked out of, left out of the list.
        if (f > 0 && f < OPEN) {
          const aside = Math.max(smooth(0.5, 1.2, Math.abs(-dx * hs + dy * hc)), 1 - smooth(-0.1, 0.35, f));
          const into = R && !F.eye ? f + 0.7 : f;
          room = Math.min(room, into + (OPEN - into) * aside);
        }
        hit = Math.max(hit, (1 - smooth(1.6, 3.4, d)) * front);
        if (best < 0.3 && front > 0) { toX = dx; toY = dy; best = 0.3 * front; }
      }
      o.ahead = room;
    } else o.ahead = OPEN;
    // Stay out of the first-person eye.
    let clear = 1;
    if (F.eye) clear = smooth(1.2, 2.6, Math.hypot(F.eye[0] - x, F.eye[1] - y) / k);
    if (m.it.lane) clear *= 1 - 0.6 * smooth(0, 0.3, Math.hypot(m.it.lane[0], m.it.lane[1]));

    // Contact's reach-in edits tip him and lower him over this pose.
    const K = m.took && m.took.kind, edit = !m.cut && m.owned > 0 && (m.over || (R && anticipates(m, W))) && K !== "space" && K !== "set" ? m.mix : 0;
    const under = go(o.under, edit, 0.05, dt, fresh);

    if (o.on || fresh) {
      const big = lerp(0.7, 1, hv);
      let lean, sink, guard, punch = hit, high, bank = 0;
      const bend = clamp((a.turnRate || 0) * v * 0.02, -0.22, 0.22) * fwd;
      if (role === BLOCK) {
        // Out in space with nobody near he runs; closing, he gathers.
        const open = smooth(4.5, 8, v) * (1 - near) * (1 - 0.6 * hv);
        lean = (runs ? 0.6 : 0.55) * big + 0.06 * fwd + 0.06 * hit + 0.05 * o.j0;
        lean = lerp(lean, 0.42, open * 0.6);
        sink = (0.1 - 0.035 * fast + 0.025 * hit) * big + 0.01 * o.j1;
        sink *= 1 - 0.5 * open;
        guard = Math.max(near, lerp(0.85, 0.2, smooth(3.5, 6.5, v)) * (runs ? 1 : lerp(1, 0.8, 1 - hv)));
        guard = Math.max(guard, (1 - fwd) * 0.9 * move);
        high = (runs ? -0.24 : -0.18) + 0.05 * o.j2;
        bank = bend * 0.6;
        // Chasing the man who beat him, he runs.
        const ch = runs ? 0 : o.chase;
        if (ch > 0) {
          lean = lerp(lean, 0.5, ch); sink *= 1 - 0.4 * ch; guard *= 1 - ch; punch *= 1 - ch;
        }
        // Well behind a play that has gone on, he eases up.
        if (cSeen && !runs) {
          const gone = smooth(8, 16, Math.hypot(cx - x, cy - y));
          lean -= 0.12 * gone; sink -= 0.03 * gone; guard *= 1 - 0.6 * gone;
        }
      } else if (R) {
        carryRush(R, m, o, W, s, head, v, move, fwd, clamp(under, 0, 1), dt, fresh);
        lean = R.lean; sink = R.sink; guard = R.guard; punch = R.punch; high = R.high; bank = R.bank;
      } else {
        const spent = s.phase === "air" ? 1 : 0;
        lean = (0.7 - 0.1 * spent) * lerp(0.8, 1, hv) + 0.05 * o.j0;
        lean = lerp(0.52, lean, 0.35 + 0.65 * fwd);
        sink = 0.085 - 0.03 * fast + 0.02 * hit;
        guard = Math.max(hit, (1 - smooth(0.8, 2.6, v)) * 0.85);
        punch = hit * (1 - 0.6 * spent);
        high = -0.24 + 0.04 * o.j2;
        bank = bend * 1.3;
      }
      // Seen from the quarterback's eyes his hands still come up to wrap,
      // held wide of the eye.
      const hands = R ? Math.max(clear, 0.75 * R.hug * (m.it.lane ? 0.6 : 1)) : clear;
      lean *= lerp(R ? 0.55 : 0.4, 1, clear);
      bank *= smooth(1, 2, room);
      guard *= hands;
      let off = best > 0 ? wrap(Math.atan2(toY, toX) - head) : 0;
      off *= smooth(0.05, 0.5, best) * (1 - smooth(1.3, 2, Math.abs(off)));
      // The game's own look already turns him.
      const own = 1 - smooth(0.2, 0.6, Math.abs(I.look) + Math.abs(I.chest));
      const quick = R && R.gather.x > 0.1 ? 0.06 : 0.1;
      go(o.lean, lean, quick, dt, fresh);
      go(o.sink, sink, quick, dt, fresh);
      go(o.guard, guard, guard > o.guard.x ? 0.06 : 0.12, dt, fresh);
      go(o.punch, punch * hands, punch > o.punch.x ? 0.05 : 0.12, dt, fresh);
      go(o.high, high, 0.1, dt, fresh);
      go(o.bank, bank * clear, 0.12, dt, fresh);
      if (R) {
        // Whatever the stride already leans into the turn counts toward his.
        const has = tiltOf(fk, yaw) * Math.sign(R.tilt);
        const tilt = R.tilt * (1 - 0.8 * clamp(has / (Math.abs(R.tilt) + 0.1), 0, 1));
        go(o.tilt, tilt * clear * (0.85 + 0.15 * smooth(0.3, 1.3, room)), 0.08, dt, fresh);
        go(o.aim, R.aim * own, 0.1, dt, fresh);
        go(o.look, R.look * own, 0.08, dt, fresh);
      } else {
        go(o.aim, clamp(off * 0.3, -0.25, 0.25) * own, 0.12, dt, fresh);
        go(o.look, clamp(off * 0.45, -0.5, 0.5) * own, 0.1, dt, fresh);
      }
    }

    const tight = clamp(go(o.room, crowd, 0.08, dt, fresh), 0, 1);
    const gl = Math.sqrt(gx * gx + gy * gy), gk = (gl > GIVE * o.u ? (GIVE * o.u) / gl : 1) * clear;
    const wx = go(o.gx, gx * gk, 0.08, dt, fresh), wy = go(o.gy, gy * gk, 0.08, dt, fresh);

    // Whatever lean the stride already has counts toward his.
    const have = leanOf(sk, fk, yaw);
    let more = clamp((o.lean.x - have - 0.25 * under) * 1.15, R ? -0.2 * (1 - R.keep) : 0, R ? 0.7 : 0.55), lost = 0;
    if (more > 0 && o.ahead < OPEN) {
      const g = fk.gp, B = o.B, sx = Math.sin(yaw), sz = Math.cos(yaw), tilt = have + B.rest;
      const reach = ((g[24] + g[54]) / 2) * sx + ((g[26] + g[56]) / 2) * sz;
      let fits = leanRoom(more, tilt, reach, o.ahead, B.torso, B.u);
      fits = leanRoom(fits, tilt, g[18] * sx + g[20] * sz, o.ahead, B.torso + (sk.headAt[1] - sk.shoulder[1]), B.u, HEADS);
      lost = more - fits; more = fits;
    }
    // A rusher in traffic keeps some of that lean by sitting his hips
    // further back, so his chest comes no further forward.
    const held = R ? go(o.held, Math.min(0.18, lost * 0.6) * clear, 0.08, dt, fresh) : 0;
    const add = go(o.add, more, more < o.add.x ? 0.05 : R ? 0.07 : 0.1, dt, fresh);
    // What he can't lean he takes in the knees.
    const sit = go(o.sit, Math.min(0.04, lost * 0.1), 0.1, dt, fresh);
    const beat = go(o.beat, clamp(strideOf(fk, yaw) / (0.7 * o.u), -1, 1) * fwd, 0.03, dt, fresh);

    // Hands another pose has are left to it.
    const H = I.hands;
    const arms = I.over || H.meet > 0 || H.world > 0 || H.pin > 0 ? 0 : 1;
    o.arms = fresh ? arms : !I.legs ? o.arms : toward(o.arms, arms, dt / 0.25, dt / 0.15);

    C.w = w; C.add = R ? add + held : Math.max(0, add); C.back = BACK * C.add + (R ? 0.4 * held : 0);
    C.gx = -wx * fs + wy * fc; C.gz = wx * fc + wy * fs;
    // Hips a clip has already dropped go down less, as do his in a crowd.
    C.sink = R
      ? Math.max(0, (o.sink.x + sit) * (1 - 0.25 * tight) - 0.06 * under) * (0.45 + 0.55 * smooth(0.7, 0.88, fk.gp[4] / o.stand))
      : Math.max(0, (o.sink.x + sit) * (1 - 0.3 * tight) - 0.08 * under) * (0.25 + 0.75 * smooth(0.72, 0.9, fk.gp[4] / o.stand));
    const calm = 1 - 0.8 * tight;
    C.bank = o.bank.x * calm; C.beat = beat;
    C.rock = (0.035 + 0.03 * hv) * (1 + 0.3 * o.j3) * calm; C.twist = (0.05 + 0.05 * hv) * calm;
    C.aim = o.aim.x * (1 - under) * (R ? 1 - 0.5 * tight : calm); C.look = o.look.x * (1 - under);
    C.pump = (role === RUSH ? 0.22 : 0.12 + 0.25 * o.chase) * smooth(1.5, 4, v) * (1 - 0.5 * smooth(7, 10, v));
    C.wide = 0.06 + 0.08 * hv;
    C.guard = clamp(o.guard.x, 0, 1) * ease(o.arms); C.punch = o.punch.x; C.high = o.high.x; C.tuck = tight;
    if (R) {
      C.tilt = o.tilt.x * (1 - 0.15 * tight); C.wrap = R.hug;
      spreadSteps(R.steps, a, m.frame, -hs, hc, o.on ? R.spread * o.u * (1 - 0.5 * tight) : 0, dt, fresh, C.spread);
      C.rock *= R.rock; C.twist *= R.twist; C.pump = R.pump; C.wide = R.wide;
      C.sink *= 1 + 0.3 * R.hug * tight;
      const one = ease(o.arms) * clear;
      for (let i = 0; i < 8; i += 4) { C.arm[i] = R.arm[i] * one; C.arm[i + 1] = R.arm[i + 1]; C.arm[i + 2] = R.arm[i + 2]; C.arm[i + 3] = R.arm[i + 3]; }
    } else { C.tilt = C.wrap = 0; C.arm[0] = C.arm[4] = 0; C.spread.fill(0); }
    shape(sk, m.run, fk, C);

    if (o.on && w > 0.5 && I.legs && !m.layer && !(!m.cut && m.owned > 0 && m.mix > 0.5 && K !== "space")) m.layer = "trench";
  }

  return { frame, intent, loco, run };
}
