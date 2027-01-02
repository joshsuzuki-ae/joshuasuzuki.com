// Bodies that collide in the simulation react to it.
// See index.js for the hooks a layer may have.
import { clamp, lerp, smooth } from "../locomotion/math.js";
import { isSolid, bumpAt, swerveAt, reachAt, touchAt, fightAt, fightHelpAt, afootSince } from "../solid-read.js";
import { tackleAt, meshOf, blockAt } from "../sim-read.js";
import { inTackle } from "./pursuit/read.js";
import { BUMP, kindOf, driven, createHit, beginHit, followHit, endOf, createAsk, clearAsk, askHit, createSwerve, resetSwerve, stepSwerve, askSwerve, createEase, resetEase, easeAsk } from "./bump/shape.js";
import { createRoom, resetRoom, keepRoom } from "./bump/room.js";
import { pileCovers } from "../pairs/drive/pile.js";
import { createFeet, resetFeet, stepFeet, layBody, headingOf, createReach, resetReach } from "./bump/body.js";

const LONGEST = 4; // seconds back a record may still matter
const LOOSE = new Set(["anticipate", "space", "set", "clear", "second"]);
const HANDS = new Set(["help", "chip"]);
const BUSY = new Set(["catch", "mesh", "ride", "flip", "load", "throw", "fall", "down", "rising", "eyes", "clap", "huddle", "huddleQb"]);

const create = (m) => ({
  m, hits: [createHit(), createHit()], A: createAsk(), E: createEase(), S: createFeet(), mem: createReach(), room: createRoom(),
  free: [1, 1], w: 1, tied: 0, on: false, kind: "", seenRec: null, live: false, swerve: createSwerve(),
});
function reset(B) {
  for (const H of B.hits) { H.on = false; H.rec = null; }
  resetFeet(B.S); resetEase(B.E); resetSwerve(B.swerve); resetReach(B.mem); resetRoom(B.room);
  B.w = 1; B.tied = 0; B.on = B.live = false; B.kind = ""; B.seenRec = null;
  B.free[0] = B.free[1] = 1;
}

const itemOf = (F, id) => { const L = F.items; for (let i = 0; i < L.length; i++) if (L[i].p.id === id) return L[i]; return null; };

// How much of him contact has outright, and whether that is a block.
function ownedBy(m) {
  if (!(m.owned > 0)) return 0;
  const k = m.took && m.took.kind;
  if (LOOSE.has(k) || HANDS.has(k) || m.over) return 0;
  return clamp(m.mix ?? m.owned, 0, 1);
}

// 0..1 how free his body is of tackles, catches, throws and the exchange.
function freeOf(m, F, s, t, T, pile) {
  const I = m.intent, id = m.id;
  if (I.eyes || I.down || I.rising > 0 || !m.anim) return 0;
  if (T && (T.carrier === id || inTackle(T, id, t))) return 0;
  if (BUSY.has(I.why) || BUSY.has(I.kind)) return 0;
  if (m.layer === "stance" && t < 0.35) return 0;
  // The simulation lets others close in on a man it has down.
  if (m.it.p.down > 0 && m.it.p.side === "D") return 0;
  let w = 1;
  const C = m.catcher;
  if (C && C.mode) {
    const live = C.live ?? 1;
    if (C.duel && C.duel.on) return 0;
    if (C.mode === "go" || (C.dive && C.dive.on)) w = Math.min(w, 1 - smooth(0.05, 0.4, Math.max(C.w || 0, C.body || 0) * live));
    else w = Math.min(w, 1 - smooth(0.15, 0.5, (C.body || 0) * live));
    if (C.mode === "held") w = Math.min(w, smooth(0.15, 0.4, C.t || 0));
  }
  if (m.reach && m.reach.w > 0) w = Math.min(w, 1 - smooth(0.1, 0.5, m.reach.w));
  if (reachAt(s, id, t, 0.3)) return 0;
  const K = touchAt(s, t);
  if (K && (K.by === id || K.with === id) && t < K.t + 0.6) return 0;
  // The exchange.
  const M = meshOf(s);
  if (M) {
    const end = Number.isFinite(M.t1) ? M.t1 : M.t, from = (Number.isFinite(M.t0) ? M.t0 : M.t) - 0.4;
    // Kept or faked, both sell it a while longer.
    const kept = M.given !== true && M.kind !== "handoff" && s.carrier !== M.rb;
    if (M.rb === id && t > from) w = Math.min(w, kept ? smooth(end + 0.4, end + 0.6, t) : smooth(end, end + 0.12, t));
    if (s.qb && s.qb.id === id && t > from - 0.3) w = Math.min(w, kept ? smooth(end + 0.4, end + 0.6, t) : smooth(end + 0.2, end + 0.4, t));
  }
  if (m.layer === "handoff" && !(M && M.rb === id && s.carrier === id)) w = 0;
  if (m.exch && m.exch.on) w = Math.min(w, 1 - smooth(0.1, 0.5, m.exch.w || 0));
  // The quarterback's own motion, unless he is out on his feet with it.
  const Q = m.qb && m.qb.on ? m.qb : null;
  if (Q || (m.pass && m.pass.on)) {
    const afoot = afootSince(s, t) !== null;
    if (Q) {
      const th = Q.th && !Q.th.done && !Q.th.quit;
      const runs = afoot && s.phase === "live" && Q.mode === "pocket" && !th && !F.windup && !s.throwQueue;
      w = Math.min(w, runs ? BUMP.passer : afoot && !Q.want && Q.mode === "pocket" ? lerp(1, BUMP.passer, Q.w) : 0);
    } else w = Math.min(w, afoot || s.carrier === id || s.qbRunner ? BUMP.passer : 0);
  }
  if (m.pursuit && m.pursuit.miss && m.pursuit.miss.on) return 0;
  const G = m.runner && m.runner.run;
  if (G && G.seen && G.act) w = Math.min(w, G.act === "spin" ? 0 : pile ? 1 : G.act === "cut" ? 0.8 : BUMP.escape);
  return w;
}

function armsFree(m, B, s, t, dt, snap) {
  const I = m.intent, g = m.grip;
  let l = 1, r = 1;
  if (g.on > 0 || I.ball.on > 0) {
    r = 0;
    l = 1 - smooth(0.1, 0.5, Math.max(g.tuck || 0, I.ball.both || 0));
    const R = m.runner;
    if (R && R.on) l *= 1 - smooth(0.1, 0.5, Math.max(R.stiff || 0, (R.cover || 0) * 0.6, R.run && R.run.seen ? R.run.hug || 0 : 0));
  }
  if (I.over === "right") r = 0;
  if ((m.qb && m.qb.on) || (m.pass && m.pass.on)) l = r = 0;
  const M = meshOf(s);
  if (M && M.rb === m.id) {
    const end = Number.isFinite(M.t1) ? M.t1 : M.t;
    if (t > end - 0.6) { const k = smooth(end + 0.2, end + 0.45, t); l *= k; r *= k; }
  }
  const C = m.catcher;
  if (C && C.mode) { const k = 1 - smooth(0.05, 0.4, (C.hands || 0) * (C.live ?? 1)); l *= k; r *= k; }
  const V = m.coverage;
  if (V && V.hand > 0 && V.arm >= 0) { const k = 1 - smooth(0.05, 0.5, V.hand); if (V.arm) r *= k; else l *= k; }
  const kind = m.owned > 0 && m.took ? m.took.kind : "";
  if (HANDS.has(kind) || I.hands.press > 0) l = r = 0;
  const Q = m.pursuit && m.pursuit.on && m.pursuit.o;
  if (Q) { const k = 1 - smooth(0.2, 0.6, Math.max(Q.reach || 0, Q.hit || 0, Q.wrap || 0)); l *= k; r *= k; }
  const e = dt / 0.18;
  B.free[0] = snap ? l : B.free[0] + clamp(l - B.free[0], -e * 1.3, e);
  B.free[1] = snap ? r : B.free[1] + clamp(r - B.free[1], -e * 1.3, e);
}

const same = (H, r) => H.rec === r || (H.t0 === r.t0 && H.rec && H.rec.a === r.a && H.rec.b === r.b);
const inFight = (s, id, t) => { const f = fightAt(s, id, t); return !!f && (f.by === id || f.on === id || fightHelpAt(f, t) === id); };
const piling = (B) => (B.hits[0].on && B.hits[0].kind === "pile") || (B.hits[1].on && B.hits[1].kind === "pile");

export default function createLayer() {
  const men = new Map(), now = new Set();
  let any = false, t = 0, after = 0, T = null, of = null, active = 0;

  function take(B, m, F, s, r, snap) {
    for (const H of B.hits) if (H.rec && same(H, r)) { H.rec = r; return; }
    const age = t - r.t0;
    if (age > BUMP.after + 0.5 || age < -1e-6) return;
    // The other man must be one we draw.
    const other = r.a === m.id ? r.b : r.a, it = itemOf(F, other);
    if (!it) return;
    const I = m.intent, p = m.it.p;
    const running = !!(s.run || s.rpoGave) || afootSince(s, r.t0) !== null;
    const kind = running && kindOf(r) === "jam" ? (r.force > 0.6 ? "hit" : "bump") : kindOf(r);
    // The same two touching again at once is one collision.
    let share = 1;
    for (const O of B.hits) {
      if (!O.on || O.who !== other || r.t0 - O.t0 > 0.6) continue;
      if (kind === O.base || kind === "brush" || O.base === "pile" || O.base === "hit") return;
      share = 0.7;
    }
    // A second man at the same moment adds only a little to the first.
    for (const O of B.hits) {
      if (!O.on || O.who === other || r.t0 - O.t0 > 0.4) continue;
      const fresh = 1 - smooth(0.1, 0.4, r.t0 - O.t0);
      share = Math.min(share, lerp(1, O.base === "brush" ? 0.8 : kind === "pile" ? 0.7 : 0.35, fresh));
    }
    let H = !B.hits[0].on ? B.hits[0] : !B.hits[1].on ? B.hits[1] : null;
    if (!H) {
      // Both taken: the older gives way only once it has mostly played.
      const old = B.hits[0].t0 <= B.hits[1].t0 ? B.hits[0] : B.hits[1];
      if (t - old.t0 < endOf(old) * 0.7 || kind === "brush") return;
      H = old;
    }
    let head = headingOf(m);
    // A carrier piles in along the way he was running.
    const carrier = kind === "pile" && r.a === m.id;
    const drive = driven(r, s);
    if (carrier) {
      // A back's change of velocity is still to come as they meet.
      const d = (drive ? null : r.da) || {}, ux = drive && age > 0.1 ? 0 : I.vx - (d.vx || 0), uy = drive && age > 0.1 ? 0 : I.vy - (d.vy || 0);
      if (Math.hypot(ux, uy) > 1.5 && ux * r.nx + uy * r.ny > 0) head = Math.atan2(uy, ux);
      else head = Math.atan2(r.ny, r.nx);
    }
    beginHit(H, r, m.id, head, (m.seed & 1) ? 1 : -1, p.side === "D", running, drive);
    H.share = share; H.k = H.goal = H.goal * share;
    // Met part way through, it eases in.
    if (!snap && age > 0.08) H.late = age;
    followHit(H, t, 0, true);
    if (age > endOf(H)) H.on = false;
    else if (freeOf(m, F, s, t, T, carrier) < 0.2 && !(carrier && age < 0.1)) H.on = false;
    else if (H.kind !== "shoved" && ownedBy(m) > 0.5) H.on = false;
    // A run block jolts the man struck in it itself.
    else if (H.kind === "shoved" && ownedBy(m) > 0 && pileCovers(s, r, m.took)) H.on = false;
  }

  return {
    frame(F, dt, cut) {
      const s = F.play;
      now.clear();
      if (cut || (s && s.offense !== of)) { for (const B of men.values()) reset(B); active = 0; after = 0; }
      of = s && s.offense;
      any = false;
      if (!BUMP.on || !isSolid(s) || s.phase === "presnap") { if (active) { for (const B of men.values()) reset(B); active = 0; } return; }
      if (s.phase === "dead") after = cut ? (F.ctx && F.ctx.deadFor) || 0 : after + dt; else after = 0;
      t = s.t + after;
      const L = s.bumps;
      if (L) for (let i = L.length - 1; i >= 0; i--) {
        const r = L[i];
        if (!r || r.t0 > t) continue;
        if (r.t0 < t - LONGEST) break;
        if (t - r.t0 > BUMP.after + 0.5) continue;
        now.add(r.a); now.add(r.b);
      }
      const W = s.swerves;
      if (W && BUMP.swerve > 0) for (let i = W.length - 1; i >= 0; i--) {
        const r = W[i];
        if (!r || r.t0 > t) continue;
        if (r.t0 < t - LONGEST) break;
        if (t - r.t0 < 1.5 && (r.t1 == null || t - r.t1 < 0.3)) now.add(r.id);
      }
      any = now.size > 0 || active > 0;
      T = any ? tackleAt(s, s.t) : null;
    },

    post(m, F, dt) {
      if (!any) return;
      let B = men.get(m.id);
      const asked = now.has(m.id);
      if (!asked && !(B && B.live)) return;
      if (!B || B.m !== m) { if (B && B.live) active--; B = create(m); men.set(m.id, B); m.bump = B; }
      const s = F.play, snap = m.cut || F.cut;
      if (snap && B.live) { reset(B); active--; }
      const was = B.live;
      let w = null;
      if (asked) {
        const r = bumpAt(s, m.id, t, BUMP.after);
        if (r && r !== B.seenRec) {
          // Earlier ones of his may have come in the same frame, or still
          // be playing when a replay cuts in.
          const L = s.bumps, i = L.indexOf(r);
          let from = i;
          for (let j = i - 1; j >= 0; j--) {
            const q = L[j];
            if (q === B.seenRec || q.t0 < t - 1.2) break;
            from = j;
          }
          for (let j = from; j < i; j++) { const q = L[j]; if (q.a === m.id || q.b === m.id) take(B, m, F, s, q, snap); }
          B.seenRec = r;
          take(B, m, F, s, r, snap);
        }
        if (BUMP.swerve > 0) w = swerveAt(s, m.id, t, 0.3);
      }
      const A = clearAsk(B.A), ball = m.grip.on > 0.5;
      let kind = "", shoved = false, top = -1, drive = false, half = BUMP.ease;
      for (const H of B.hits) {
        if (!H.on) continue;
        followHit(H, t, dt, snap);
        if (t - H.t0 > endOf(H) || t < H.t0 - 1e-6) { H.on = false; continue; }
        askHit(A, H, t, ball);
        if (H.kind === "shoved") shoved = true;
        if (H.drive) { drive = true; half = lerp(BUMP.sharp, BUMP.ease, smooth(0.3, 0.6, t - H.t0)); }
        if (H.k > top) { top = H.k; kind = H.kind; }
      }
      const v = stepSwerve(B.swerve, w, t, dt, snap), sw = B.swerve.on;
      if (sw) {
        const I = m.intent;
        askSwerve(A, v * (1 - 0.5 * clamp(A.w, 0, 1)), I.speed > 1 ? Math.atan2(I.vy, I.vx) : m.frame.face, I.speed);
      }
      const reaching = B.mem.a[0].w > 0 || B.mem.a[1].w > 0;
      if (!kind && !sw && !B.S.busy && !reaching && !B.E.busy) {
        if (was) { B.live = B.on = false; B.kind = ""; active--; }
        return;
      }
      const first = snap || !was;
      if (!was) { B.live = true; active++; }

      // Who else has him.
      const own = ownedBy(m), took = own > 0 && m.took ? m.took.kind : "", block = took === "block";
      // Let out of a block, a shoved man eases out of it with the block.
      const freed = shoved && took === "release";
      let want = freeOf(m, F, s, t, T, piling(B));
      const tied = block || freed ? own : 0;
      if (own > 0 && !block && !freed) want *= 1 - own;
      if (tied > 0) want *= lerp(1, shoved ? (drive ? BUMP.struck : BUMP.tied) : 0, own);
      if (!block && !shoved && m.owned <= 0 && (m.intent.why === "contact" || m.intent.why === "block") && (blockAt(s, m.id, s.t) || inFight(s, m.id, s.t))) want = 0;
      if (first) { B.w = want; B.tied = tied; resetReach(B.mem); resetEase(B.E); B.S.low = 0; }
      else {
        B.w += clamp(want - B.w, -dt / 0.15, dt / 0.2);
        // A takedown that comes in whole carries on from the pose he was
        // drawn in, this included.
        const clip = own >= 0.5 && !block && !freed && m.took ? m.took.clip : null;
        if (typeof clip === "string" && clip.startsWith("takedown")) { B.w = Math.min(B.w, 1 - own); resetEase(B.E); resetFeet(B.S); resetReach(B.mem); }
        else if (own > 0 && !block && !freed) B.w = Math.min(B.w, Math.max(1 - own, B.w - dt / 0.1));
        B.tied += clamp(tied - B.tied, -dt / 0.2, dt / 0.15);
      }
      armsFree(m, B, s, t, dt, first);
      const H0 = B.hits[0], H1 = B.hits[1], one = H0.on ? H0.who : null, two = H1.on ? H1.who : null;
      keepRoom(B.room, A, m, F, one, two, H0.on && H0.kind === "pile" ? one : H1.on && H1.kind === "pile" ? two : null, dt, first, drive);
      const G = m.runner && m.runner.run, steps = !(G && G.seen && G.act) && !(m.qb && m.qb.on);
      stepFeet(B.S, m, A, B.w * (1 - B.tied) * (steps ? 1 : 0), dt, B.tied < 0.1 && B.w > 0.5 && steps);
      A.reach[0] *= B.w; A.reach[1] *= B.w;
      easeAsk(B.E, A, B.w, dt, first, half);
      B.kind = kind || (sw ? "swerve" : "");
      B.on = B.w > 1e-3;
      if (!B.on && !B.S.busy && !reaching && !B.E.busy) return;
      if (m.pace && kind) m.pace.wary = 0.3;
      B.mem.dt = snap ? 1 : dt;
      const o = A.who != null && B.tied < 0.5 ? F.man(A.who) || F.last(A.who) : null;
      B.mem.drive = drive ? 1 : Math.max(0, B.mem.drive - dt / 0.3);
      layBody(m, A, B.S, 1, B.tied, B.free, o && !o.intent.eyes ? o : null, B.mem);
      if (kind && A.w * B.w > 0.3 && B.tied < 0.5 && (!m.layer || m.layer === "loco" || m.layer === "cover" || m.layer === "trench" || m.layer === "pursuit")) m.layer = "bump";
    },
  };
}
