// Defenders in coverage, from the snap until the catch. Each plays his
// technique (cover/read.js): square in press, pedaling from off, waiting
// in catch, side-on in a bail. While he waits, pedals, shuffles, turns his
// hips or comes out of a plant he moves on his own feet (cover/steps.js);
// once he is running, locomotion has him. Running with a receiver at his
// side, he puts his near hand on him and keeps his eyes between that man
// and the quarterback. Hands and eyes are laid over the pose under
// reactions, catches and contact.
// See index.js for the hooks a layer may have.
import { scrambling, freeRunner } from "../../../js/gameday/free-animation.js";
import { clamp, wrap, smooth, damp, spring } from "../locomotion/math.js";
import { q4, v3, yawOf, vnorm, vset, getG, fk1 } from "./react/kin.js";
import { mixOver } from "./stance/body.js";
import { createRead, resetRead, readCover } from "./cover/read.js";
import { createSteps, seedSteps, stepSteps, drawSteps, ask } from "./cover/steps.js";
import { createJam, resetJam, judgeJam, aimJam, turnOf } from "./cover/jam.js";
import { lower, bendTrunk, bendHead, refresh, seat, carryArm, createArm } from "./cover/pose.js";

const S = () => ({ x: 0, v: 0 });
const toward = (v, goal, up, down, dt) => clamp(goal, v - dt / down, v + dt / up);
const ease = (t) => t * t * (3 - 2 * t);
// A weight that eases into and out of every change, turning back too.
const glide = (C, s, goal, half, dt) => { const x = go(C, s, goal, half, dt); if (goal <= 0 && x < 0.01) { s.x = s.v = 0; return 0; } return clamp(x, 0, 1); };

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
    man: "", arm: -1, hand: 0, eyes: 0, side: 0, held: false, at: v3(), into: v3(), arms: [createArm(), createArm()], jam: createJam(), bow: S(), bowX: 0, bowZ: 1,
    deep: 0.012 * h(1), wide: 0.06 * h(2), high: 0.05 * h(3), ph: 3 * h(4),
    read: createRead(), steps: null, own: 0, owns: false, was: false, snap: true, ran: 9, held2: { on: false, d: 0 }, tech: "", gait: "",
  };
}
function reset(C) {
  C.fresh = true; C.on = C.ready = C.hand = C.eyes = C.side = 0; C.man = ""; C.arm = -1; C.held = false; resetJam(C.jam); C.arms[0].on = C.arms[1].on = false;
  for (const k of SPRINGS) { C[k].x = 0; C[k].v = 0; }
}
const SPRINGS = ["hs", "rs", "drop", "lean", "twist", "tip", "look", "nod", "bow"];
function go(C, s, goal, half, dt) { if (C.fresh) { s.x = goal; s.v = 0; return goal; } return spring(s, goal, half, dt); }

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
      const C = m.coverage;
      if (cut && C) { reset(C); resetRead(C.read); C.own = 0; C.owns = false; C.snap = true; C.tech = ""; C.ran = 9; C.held2.on = false; if (C.steps) C.steps.live = false; }
      // Set in his fit on a fake he is no idle onlooker, so claim him early.
      else if (C && live && C.own > 0.5 && (C.read.bites || C.read.fit > 0.1) && !m.it.p.rush && (!m.layer || m.layer === "loco")) m.layer = "cover";
    },
    loco(m, inp, F, dt) {
      const T = inp.steer;
      if (!T) return;
      let C = m.coverage;
      const p = m.it.p;
      if (!live || !T.on || !T.cover || m.intent.eyes || !covers(p)) {
        if (C && T.tech === C.read.K) { T.tech = null; C.read.K.on = false; C.read.fresh = true; }
        return;
      }
      if (!C) { C = m.coverage = create(m); C.snap = !!m.cut || F.play.t < 0.4; }
      const R = readCover(C.read, m, F, T, men, qb, dt);
      T.tech = R.K; C.tech = R.tech;
      // Out of the stance his hips are his own at once, however the frames
      // fell about the snap.
      if (F.play.t < 0.5 && !T.close && m.intent.legs && !m.intent.over && !m.it.v && !m.intent.ball.on && !(m.owned > 0 && !m.over) && !(m.leaving > 0)) T.give = 0;
      // Coming out of a plant or closing on the ball, he drives hard.
      const urge = R.drive * (1 - T.give);
      if (urge > 0.05) {
        T.threat = Math.max(T.threat || 0, 0.8 * urge);
        if (inp.gait && typeof inp.gait.push === "number") inp.gait.push = Math.max(inp.gait.push, 0.7 * urge);
      }
    },
    run(m, F, dt) {
      const C = m.coverage;
      if (!C) return;
      const a = m.anim, S = a.steer, R = C.read, I = m.intent;
      const mine = live && S.tech && S.live && R.K.on && !I.eyes;
      if (!mine && C.snap && C.own <= 0 && live && R.K.on && !S.live) return; // still in the stance underneath
      let want = 0;
      if (mine) {
        const v = I.speed, st = a.sel && a.sel.st;
        if (!S.opened) { C.owns = true; C.ran = 0; }
        else if (S.bail > 0.05) { C.owns = true; C.ran = 0; }
        else {
          C.ran = C.snap && S.flip ? S.flipT : C.ran + dt;
          const off = Math.abs(wrap(S.dir - a.heading));
          // Through the turn and the first full stride out of it, then locomotion runs.
          const turning = C.owns && (S.flip ? C.ran < 0.5 : C.ran < (v > 7.5 ? 0.12 : S.from !== 0 && S.flipT < 0.7 ? 0.55 : S.from === 0 || R.drive > 0.4 ? 0.35 : 0.2));
          // Slow, or caught going across his hips, he stays on his own feet.
          const slow = C.owns ? v < 2.8 : v < 2.0;
          const across = R.coming || (C.owns ? off > 0.9 && v < 5 && C.ran < 1 : off > 1.3 && v < 4);
          // Gathering to break and driving out of it are his own.
          const brk = v < 6.5 && (R.bites || R.brkT < 0.75 || R.gather > (C.owns ? 0.25 : 0.5) || R.soon > (C.owns ? 0 : 0.5));
          C.owns = C.snap ? v < 2.2 || (S.flip !== 0 && v < 7.5) : !!(turning || slow || across || brk);
          if (C.owns && !brk && st && st.mode === "cut" && C.ran > 0.15 && v > 3) C.owns = false;
          // Half way through handing over, he sees it through unless he must turn.
          if (C.owns && !C.was && C.own > 0 && C.own < 1 && !S.flip && R.brkT > 0.3) C.owns = false;
        }
        // Whatever else takes his legs has them from locomotion.
        // Out of the stance he is on his own feet underneath at once.
        const out = F.play.t < 0.5 && !(m.owned > 0 && !m.over) && !(m.leaving > 0);
        const free = !I.legs || I.over || I.ball.on || m.it.v || (m.owned > 0 && !m.over && m.mix > 0.5) ? 0 : out ? 1 : 1 - smooth(0.3, 0.8, m.inp.steer ? m.inp.steer.give : 0);
        want = C.owns ? free : 0;
      } else C.owns = false;
      C.was = C.owns;
      C.own = C.snap ? want : toward(C.own, want, 0.25, mine ? 0.28 : 0.25, dt);
      const first = C.snap;
      C.snap = false;
      C.gait = !mine ? "" : C.own < 0.5 ? "run" : S.bail > 0.5 ? "bail" : S.flip ? "turn" : S.opened ? "drive" : S.way === 3 ? "pedal" : S.way > 0 ? "shuffle" : S.way === 0 ? "creep" : "set";
      if (C.own <= 0) { if (C.steps) C.steps.live = false; C.held2.on = false; return; }
      const G = C.steps || (C.steps = createSteps(m.sk, m.seed));
      const st = a.sel && a.sel.st, cyc = !!st && st.mode === "loco" && Number.isFinite(st.phase);
      // Out of a stance his feet start where the stance had them.
      if (!G.live) seedSteps(G, a, m.cut ? null : first ? m.fk : m.runFk, m.cut ? null : first ? m.before : m.frame, cyc ? st.phase : NaN);
      fill(C, m, G, cyc ? st : null);
      stepSteps(G, a, dt);
      // Hidden underneath, locomotion keeps step with him for the handover.
      if (cyc && G.going && C.own >= 1 && want >= 1) st.phase = G.phase;
      drawSteps(G, m.frame, dt);
      const w = ease(C.own);
      mixOver(G.B, m.run, m.runFk, G.out, G.fk, w, w, w, null, C.held2);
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
      if (C.own > 0.5 && (!m.layer || m.layer === "loco")) m.layer = "cover";
      if (want <= 0 && C.on <= 0) { if (!C.fresh) reset(C); return; }
      // Only a cut shows it at once. Coming back mid-play, as when a
      // scrambling quarterback throws, he eases in.
      C.on = C.fresh && m.cut ? want : toward(C.on, want, 0.3, 0.25, dt);
      const on = ease(C.on);
      if (on <= 1e-3 && want <= 0) { reset(C); return; }
      if (C.on <= 0) return;
      pose(C, m, F, dt, on, want > 0, s.t);
      C.fresh = false;
      if (on > 0.3 && (C.ready > 0.3 || C.hand > 0.3 || C.eyes > 0.3) && (!m.layer || m.layer === "loco")) m.layer = "cover";
    },
  };

  function fill(C, m, G, st) {
    const a = m.anim, S = a.steer, R = C.read, A = ask, h = a.heading, tech = R.tech;
    const press = tech === "press", ketch = tech === "catch" && R.kind !== 2, man = press || ketch || (tech === "off" && R.kind !== 2);
    A.kind = R.kind; A.press = press && !R.opened ? 1 : press ? 1 - smooth(0, 0.3, S.openT) : 0;
    A.jam = R.jam; A.wait = R.wait; A.fit = S.tech ? R.fit : 0;
    A.bailT = R.K.bail > 0 ? (R.K.since < 9 ? R.K.since : S.openT) : 9;
    A.brkT = S.tech ? R.brkT : 9; A.brkWay = R.brkWay; A.gather = S.tech ? R.gather : 0; A.round = S.tech ? R.round : 0;
    // Letting go, he keeps the carriage he had.
    if (S.tech) { A.bail = S.bail; A.open = S.opened; } else { A.bail = G.keep; A.open = G.wasOpen; }
    A.flip = S.flip; A.flipT = S.flipT; A.goal = S.goal;
    A.drive = R.drive; A.stag = R.kind === 0 ? 1 : 0.4;
    const work = a.gait && a.gait.on && Number.isFinite(a.gait.work) ? a.gait.work : 0;
    if (S.opened && !S.bail) A.drive = Math.max(A.drive, 0.6 * work, 0.8 * (1 - smooth(0.3, 0.8, S.openT)) * smooth(0.5, 2, m.intent.speed));
    const hard = smooth(0.4, 0.95, R.kin.brake) * smooth(1.2, 3, G.top);
    A.brake = S.opened && !S.flip ? 0.5 * hard : hard;
    A.sync = st ? st.phase : NaN; A.pull = C.own < 1 && !C.owns ? 1 : 0;

    // Eyes: on his man in man coverage, inside to the quarterback otherwise.
    const qbAt = R.hasQb ? R.toQb : R.watch;
    let look = qbAt;
    if (air) look = R.watch;
    else if (S.bail > 0.5) look = qbAt;
    else if (R.has && (man || R.far < 4)) {
      look = R.toMan;
      if (!press && !ketch && R.hasQb) { const d = wrap(qbAt - look); if (Math.abs(d) < 1.6) look += d * 0.3; }
      if (!man) { const d = wrap(look - qbAt); look = qbAt + (Math.abs(d) < 1.8 ? d * 0.5 : 0); }
    } else if (!R.hasQb) look = R.watch;
    if (S.opened && S.bail < 0.5) {
      // Out of the turn he looks where he goes, or at the man he goes with.
      // The head goes round with the hips, a little ahead of them.
      look = S.flip ? h + S.flip * Math.min(0.45, S.flipT * 6, Math.abs(wrap(S.goal - h))) : S.goal;
      if (R.has && R.far < 6 && !air && Math.abs(wrap(R.toMan - S.goal)) < 2.2 && m.intent.vy > 0 && (press || !S.flip || Math.abs(wrap(R.toMan - h)) < 1.2)) look = R.toMan;
    }
    // Fooled by a fake, his eyes stay on the mesh.
    if (R.bite > 0.01 && !S.flip) look += clamp(wrap(R.toFake - look), -1.6, 1.6) * R.bite;
    A.look = look;
    let chest = clamp(wrap(look - h), -1.5, 1.5) * 0.35;
    if (S.bail > 0.05) chest = R.K.inside * 0.6 * S.bail + chest * (1 - S.bail);
    else if (press) chest *= 0.5;
    A.chest = chest;
  }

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

  function pose(C, m, F, dt, on, free, t) {
    const sk = m.sk, P = m.base, fk = m.fk, g = fk.gp, a = m.anim, I = m.intent, f = m.frame, k = f.k;
    const leg = sk.rig.legs[0], tall = leg.reach + leg.ankleH, A0 = sk.sides[0].arm, reach = A0.lu + A0.ll;
    const v = I.speed, mode = a.sel.st.mode, way = a.steer.live && !a.steer.given ? a.steer.way : -1;

    // ---- Settled and ready.
    let ready = 1 - smooth(2.6, 5.2, v);
    if (way > 0) ready = Math.max(ready, 1 - smooth(4.2, 5.5, v));
    else ready *= 1 - 0.6 * (a.gait && a.gait.on && Number.isFinite(a.gait.work) ? a.gait.work : smooth(3, 8, a.surge)) * smooth(1.5, 3, v);
    if (mode === "start" || mode === "cut") ready *= 0.4;
    if (a.steer.live && a.steer.flip) ready *= 0.3;
    if (free) C.ready = glide(C, C.rs, ready, 0.09, dt);
    // On his own feet the body underneath already sits and carries itself.
    const rd = C.ready * on * (1 - ease(C.own));

    // ---- The man beside him.
    let who = free ? pick(C, m) : null;
    if (who && C.man && who.p.id !== C.man && (C.hand > 0 || C.eyes > 0)) who = null; // let go of the last one first
    if (who && who.p.id !== C.man) { C.man = who.p.id; C.side = 0; C.held = false; }
    const o = C.man ? F.man(C.man) || F.last(C.man) : null;
    let chest = -Math.atan2(g[26] - g[56], g[24] - g[54]);
    const mx = (g[24] + g[54]) / 2, my = (g[25] + g[55]) / 2, mz = (g[26] + g[56]) / 2;

    let hand = 0, eyes = 0, twist = 0, tip = 0, look = 0, nod = 0, rel = 0, far = 9, bow = 0;
    const J = C.jam, St = a.steer;
    // In press, from the release through the first strides out of the turn.
    const jams = C.tech === "press" && !air && St.tech && St.live && t < 2.6 && (!St.opened || St.openT < (J.live ? 0.75 : 0.45));
    if (J.on && C.hand <= 0 && !J.live) J.on = false;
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
        // In press he gets a hand on as his man comes into him.
        const pace = 1 - smooth(4, 7.5, rv), late = C.tech === "press" ? smooth(0.15, 0.4, t) : smooth(0.3, 0.7, t), off = Math.abs(rel);
        const span = reach + sk.shoulder[0] + o.sk.chest.half;
        // Where the two will be a moment on, so he lets go in time.
        const c = Math.cos(f.face), sn = Math.sin(f.face), ahead = 0.1 / k;
        const ax = dx - (-rx * sn + ry * c) * ahead, az = dz - (rx * c + ry * sn) * ahead;
        const far2 = Math.sqrt(ax * ax + az * az), rel2 = wrap(Math.atan2(ax, az) - chest);
        if (J.on || (jams && C.hand <= 0)) {
          // One hand to his chest, the one that can stay on through the turn.
          const soon = !St.opened || St.flip !== 0, turn = turnOf(J, m, C.read.K);
          const arm = judgeJam(J, m, o, chest, reach, jams && t > 0.6 && busy > 0.5 && rv < 9, soon, turn, (ax - dx) * 0.8, (az - dz) * 0.8, dt);
          if (arm >= 0) { C.arm = arm; hand = J.live ? 1 : 0; }
        } else {
          J.rest -= dt;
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
        }
        if (!air) {
          eyes = (1 - smooth(2.0, 3.2, far * Math.min(k, 1.3))) * (1 - smooth(2.3, 2.9, off)) * (1 - smooth(5, 9, rv)) * late * busy;
          // Running with him counts for more than drifting past him.
          eyes *= 0.6 + 0.4 * smooth(1.5, 4, v);
          if (St.tech) eyes *= 1 - C.read.bite;
        }
        twist = clamp(rel * 0.35, -0.35, 0.35) * Math.max(hand, eyes * 0.6);
        tip = Math.sign(rel) * 0.07 * hand * smooth(span * 0.8, span * 1.15, far) * smooth(0.5, 1.3, off);
        if (J.live) {
          // The shoulder behind the hand comes round to him, and he leans in.
          twist = J.twist; tip = 0; bow = J.lean;
          const h = J.way + f.face; C.bowX = Math.cos(h); C.bowZ = Math.sin(h);
        }
      }
    }
    if (J.live && !who) { J.live = false; J.rest = 0.3; }
    C.hand = glide(C, C.hs, smooth(0.05, 0.7, hand), J.on ? (J.live ? 0.045 : 0.085) : 0.07, dt);
    C.eyes = C.fresh ? eyes : toward(C.eyes, eyes, 0.3, 0.3, dt);
    const hw = C.hand * on, ew = ease(C.eyes) * on;

    // ---- Hips and trunk.
    const sink = clamp(g[4] - (0.74 + C.deep) * tall, 0, 0.12 * tall);
    const fx = Math.sin(chest), fz = Math.cos(chest);
    const now = Math.atan2((mx - g[3]) * fx + (mz - g[5]) * fz, my - g[4]);
    const lean = clamp(0.68 - now, 0, 0.4);
    const drop = go(C, C.drop, sink, 0.1, dt) * rd;
    const pitch = go(C, C.lean, lean, 0.1, dt) * rd;
    const tw = go(C, C.twist, twist, J.on ? 0.06 : 0.1, dt) * on;
    const tp = go(C, C.tip, tip, 0.1, dt) * on;
    const bw = go(C, C.bow, bow, 0.07, dt) * on;
    if (drop + pitch + Math.abs(tw) + Math.abs(tp) + Math.abs(bw) + hw + ew < 2e-3 && rd < 2e-3) { C.look.x = C.look.v = C.nod.x = C.nod.v = 0; C.arms[0].on = C.arms[1].on = false; return; }
    lower(sk, P, fk, drop);
    // Tipping forward turns about his left; tipping left about his back.
    const lx = fz, lz = -fx;
    // Leaning in toward the man he jams turns about the axis across that way.
    const bh = Math.atan2(C.bowZ, C.bowX) - f.face, bx = Math.cos(bh) * bw, bz = -Math.sin(bh) * bw;
    bendTrunk(sk, P, fk, lx * pitch - fx * tp + bx, tw, lz * pitch - fz * tp + bz);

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
    const ly = go(C, C.look, look, 0.1, dt) * ew, ln = go(C, C.nod, nod, 0.1, dt) * ew - pitch * 0.8;
    bendHead(sk, P, fk, lx * ln + fx * tp * 0.5 - bx * 0.5, ly, lz * ln + fz * tp * 0.5 - bz * 0.5);
    if (drop >= 1e-4 || pitch + Math.abs(tw) + Math.abs(tp) + Math.abs(bw) > 0) refresh(sk, P, fk);

    // ---- Arms.
    const cx = Math.cos(chest), cz = Math.sin(chest); // left = (cx, -cz), forward = (cz, cx)
    if (hw <= 0) C.held = false;
    else if (J.on) {
      aimJam(J, m, o && o !== m ? o : null, chest, reach, dt);
      vset(C.at, J.at[0], J.at[1], J.at[2]); vset(C.into, J.into[0], J.into[1], J.into[2]);
      C.held = true;
    } else if (o && o !== m) spot(C, m, o, dt, cx, cz, reach, smooth(0.02, 0.3, hand));
    // Wrists turn once the hands are out of the stance.
    const wrist = C.tech === "press" ? smooth(0.12, 0.35, t) : smooth(0.25, 0.5, t);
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
        let back = Sd.palmLen;
        if (J.on) {
          // Fingers up and on along the arm, palm driven into him.
          const ux = C.at[0] * cx + C.at[2] * cz, uz = -C.at[0] * cz + C.at[2] * cx, ul = Math.sqrt(ux * ux + uz * uz) || 1;
          vnorm(vset(f2, (ux / ul) * 0.85, 0.5, (uz / ul) * 0.85), 0, 1, 0);
          vnorm(vset(p2, nx * 0.4 + (ux / ul) * 0.8, -0.3, nz * 0.4 + (uz / ul) * 0.8), 0, 0, 1);
          back *= 0.7;
        } else {
          // Fingers up and forward across him, palm flat on him.
          vnorm(vset(f2, cz * 0.7 - nx * 0.7 * (cz * nx + cx * nz), 0.7, cx * 0.7 - nz * 0.7 * (cz * nx + cx * nz)), 0, 1, 0);
          vset(p2, nx, -0.1, nz);
        }
        const to = (C.at[0] * sg - (f2[0] * cx - f2[2] * cz) * sg * back) / reach, tu = (C.at[1] - f2[1] * back) / reach, tf = (C.at[2] - (f2[0] * cz + f2[2] * cx) * back) / reach;
        if (J.on) {
          const hz = Math.sqrt(to * to + tf * tf) || 1e-3, q = hz < 0.5 ? 0.5 / hz : 1;
          vset(B, to * q, tu, tf * q);
        } else within(to, tu, tf);
        if (r > 1e-3) {
          u = h / Math.max(h, r);
          out += (B[0] - out) * u; up += (B[1] - up) * u; fw += (B[2] - fw) * u;
          for (let c = 0; c < 3; c++) { fing[c] += (f2[c] - fing[c]) * u; palm[c] += (p2[c] - palm[c]) * u; }
        } else { u = 1; out = B[0]; up = B[1]; fw = B[2]; vset(fing, f2[0], f2[1], f2[2]); vset(palm, p2[0], p2[1], p2[2]); }
        elbow(out, up, fw);
        vset(e2, cx * B[0] * sg + cz * B[2], B[1], -cz * B[0] * sg + cx * B[2]);
        if (u < 1) { vnorm(pole); for (let c = 0; c < 3; c++) pole[c] += (e2[c] - pole[c]) * u; }
        else vset(pole, e2[0], e2[1], e2[2]);
      }
      const x = g[sh] + (cx * out * sg + cz * fw) * reach, y = g[sh + 1] + up * reach, z = g[sh + 2] + (-cz * out * sg + cx * fw) * reach;
      vset(guide, cx * 0.75 * sg + cz * 0.25, -0.6, -cz * 0.75 * sg + cx * 0.25);
      carryArm(sk, P, fk, i, x, y, z, pole, fing, palm, 0.35 - 0.25 * u, Math.max(h, r), mem, guide, dt, wrist);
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
