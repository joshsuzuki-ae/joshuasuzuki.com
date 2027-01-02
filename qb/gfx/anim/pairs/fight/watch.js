// Decides which blockers with nobody on them are drawn in their set
// (set.js), and hands them in and out of it. The director drives this
// once a tick and records what it shows, so replays match.
//
// host: {
//   scale, build(p), seed(), own(id, o), busy(id), shown, before, edits,
//   take(id), let(id), keep(id, P, kept, meta, share, mix, under), pre(id, P)
// }
// look(id): what the game draws of a man, or null when he is not drawn:
//   { x, y, vx, vy, yaw, set, down } in world yards. `look.veiled` is true
//   while some defenders are hidden from the viewer.
import { Pose } from "../rig.js";
import { createInertia } from "../inertia.js";
import { spanOf, spotSpan } from "../space.js";
import { applyEdit } from "../overlay.js";
import { hash, ramp, smooth } from "../math.js";
import { createSet } from "./set.js";
import { movedBy } from "./rep/way.js";
import { createWork, works, EARLY } from "./double/work.js";
import { keepUp, stepOut } from "../../layers/rush/feet.js";
import { beat, beatenBy, wonAt, setOf, outOf, releasedAt, isDropback, shaped, doublesAt, hipAt, threatAt, throughMesh, throughFake } from "../../layers/rush/read.js";
import { hypot2 } from "../../../../js/gameday/hypot.js";

const DT = 1 / 60;
// The get-off belongs to whoever draws stances.
const AFTER = 0.8;
// Yards a second at which he may settle into his set, and must leave it.
// Sliding back into a deep set, or chasing a man who beat him, he keeps
// it a little faster.
const ENTER = 4.4, LEAVE = 5.4, DEEP = 0.8;
// A beaten blocker chasing the man who beat him stays in it at a run.
const CHASE = 3.4;
// Seconds after a loss that he still counts as beaten.
const MINDS = 2.5;
// Ticks he must be free to settle, and may stop being free before he leaves.
const SETTLE = 6, GRACE = 8;
const IN = { stiff: 5, ends: true, maxLin: 4, maxV: 8, steady: {}, swing: 0.05, knees: true };
const OUT = { stiff: 4, ends: true, maxLin: 4.5, maxV: 8, steady: {}, swing: 0.06, knees: true };
// After the whistle the pose underneath may turn about sharply to get clear of a fall.
const DONE = { ...OUT, steady: { most: 1, turn: 2 } };
// Seconds he takes to step out of his set.
const STEP = 0.6;
// Taken up early to join a double team, he is in it sooner.
const JOIN = { ...IN, stiff: 7 };

export function createWatch(host) {
  const { scale, shown, before } = host;
  const sets = new Map(), rested = new Map(), spans = new Map(), ready = new Map(), lost = new Map();
  const work = createWork(host, new Map());
  let s = null, look = null, tick = 0, dealt = 0, salt = 0, seeded = false, showing = null;

  const span = (id, P) => { let S = spans.get(id); if (!S) spans.set(id, (S = spanOf(P))); return S; };
  // The same pose a step earlier, had it only travelled as he does.
  const behind = (P, L) => P.clone().shift([(-L.vx / scale) * DT, (-L.vy / scale) * DT, 0]);
  const input = (L) => ({ x: L.x / scale, y: L.y / scale, vx: L.vx / scale, vy: L.vy / scale, yaw: L.yaw });

  // When he may first settle: after the get-off, later for a late starter.
  const after = (p) => AFTER + (Number.isFinite(p.startAt) && p.startAt > 0.15 ? Math.min(0.4, p.startAt - 0.15) : 0);

  function eligible(p, L, most) {
    if (!L || !L.set || s.phase !== "live" || s.run || p === s.qb || p.id === s.carrier) return false;
    if (p.block && p.block.engaged) return false;
    if (p.screenBlock && releasedAt(s, p)) return false;
    if (s.mesh && throughMesh(s, p)) return false;
    if (s.playAction && throughFake(s, p)) return false;
    const v = hypot2(L.vx, L.vy) / scale;
    if (v < most) return true;
    if (v >= most + CHASE) return false;
    const w = loser(p);
    if (w) {
      const D = look(w.id), dx = D.x - L.x, dy = D.y - L.y, d = hypot2(dx, dy) || 1;
      // In the shaped pocket he only runs off to trail the play.
      if (v < most + DEEP || shaped(s) || (dx * L.vx + dy * L.vy) / (d * v * scale) > 0.3) return true;
    } else if (v < most + DEEP && shaped(s) && p.block && p.block.help && !p.block.rusherId && chips(L, v)) return true;
    return v < most + DEEP && p.pos === "OL" && L.vy / scale < -0.6 * v;
  }

  // Whether a spare blocker is on his way across to chip a free rusher.
  function chips(L, v) {
    for (const d of s.defense) {
      if (!d.rush || d.rush.phase !== "free" || d.down > 0) continue;
      const D = look(d.id);
      if (!D) continue;
      const dx = D.x - L.x, dy = D.y - L.y, g = hypot2(dx, dy) || 1;
      if (g / scale < 4 && (dx * L.vx + dy * L.vy) / (g * v * scale) > 0.5) return true;
    }
    return false;
  }

  // Notes that the rusher of pair `o` has beaten its blocker.
  function note(o) {
    if (o.prox || o.noted) return;
    o.noted = true;
    if (!beat(s, o.a, o.b, o.c.outcome)) return;
    const at = wonAt(s, o.b);
    lost.set(o.a.id, { id: o.b.id, t: at >= 0 && s.t - at < 2 ? at : s.t, shown: false });
  }
  // Who beat him lately, from what was seen, from the snap's records or
  // from the rusher he is still assigned to.
  const when = { t: 0 };
  function loser(p) {
    let w = lost.get(p.id);
    if (w && s.t - w.t >= MINDS) {
      // Beaten again since, by a man he was never drawn locked up with.
      const d = s.blocks ? beatenBy(s, p, MINDS, s.t, when) : null;
      if (!d || when.t <= w.t + 0.1) return null;
      lost.delete(p.id); w = null;
    }
    if (!w) {
      const d = beatenBy(s, p, MINDS, s.t, when);
      if (d && look(d.id) && beat(s, p, d, null)) lost.set(p.id, (w = { id: d.id, t: when.t, shown: false }));
      else if (!s.blocks && p.block && p.block.rusherId && s.byId) {
        // Older snaps keep no time of it: he is found just beaten.
        const e = s.byId[p.block.rusherId];
        if (e && p.down > 0 && look(e.id) && beat(s, p, e, null)) lost.set(p.id, (w = { id: e.id, t: s.t, shown: false }));
      }
    }
    return w && s.t - w.t < MINDS && look(w.id) ? w : null;
  }

  // Everyone he may watch or must keep clear of. Defenders the game does
  // not draw are left out altogether.
  function gather(p, I, skip) {
    const foes = [], around = [], mine = p.block && p.block.rusherId, gone = lost.get(p.id), two = doublesAt(s, p);
    I.shaped = shaped(s);
    for (const d of s.defense) {
      const L = look(d.id);
      if (!L) continue;
      // The man who beat him is still followed while he stumbles.
      const down = !!L.down || d.down > 0;
      if (down && !(gone && gone.id === d.id)) continue;
      const P = shown.get(d.id);
      let x = L.x / scale, y = L.y / scale;
      if (P) {
        x = (P.p[1][0] + P.p[4][0]) / 2; y = (P.p[1][1] + P.p[4][1]) / 2;
        // A rusher stepping off a passing man's path is not followed across
        // it. Hands and spacing still go by his body.
        const by = movedBy(d);
        if (by) { x -= by[0]; y -= by[1]; }
      }
      const g = hypot2(x - I.x, y - I.y);
      if (g > 10) continue;
      const r = d.rush && d.rush.phase !== "dropped" ? d.rush : null;
      const held = !!r && r.phase === "engaged";
      // A rusher he is still assigned to after being beaten is no longer his to meet.
      const own = !!r && d.id === mine && r.phase !== "free" && d.id !== skip && !(gone && gone.id === d.id);
      const kind = held ? "held" : own ? "own" : r ? "free" : "near";
      // The man who has just beaten him is let go by.
      const f = { id: d.id, x, y, vx: L.vx / scale, vy: L.vy / scale, kind, P: P || null, pass: d.id === skip };
      if (down) f.down = true;
      // The man he has joined a teammate on.
      if (two === d.id && held) { f.two = true; f.hip = hipAt(s, d); }
      if (held && r.threat > 0) f.threat = threatAt(s, d);
      foes.push(f);
      if (g < (I.job ? 3.6 : 2.4) && !down) around.push(P ? { id: d.id, span: span(d.id, P), feet: [P.p[14], P.p[24]], gain: 1.1 } : { id: d.id, span: spotSpan(x, y, 0.33), gain: 1 });
    }
    for (const o of s.offense) {
      if (o === p) continue;
      const L = look(o.id);
      // The quarterback seen from inside is not drawn, and is kept clear of all the same.
      if (!L && o !== s.qb) continue;
      const x = (L ? L.x : o.x) / scale, y = (L ? L.y : o.y) / scale;
      const rim = I.job ? 3.8 : 2.6;
      if (Math.abs(x - I.x) > rim || Math.abs(y - I.y) > rim) continue;
      const P = shown.get(o.id);
      if (P) around.push({ id: o.id, P, span: span(o.id, P), feet: [P.p[14], P.p[24]], gain: sets.has(o.id) ? (sets.get(o.id).c.double && sets.get(o.id).c.double.going !== null ? 1.3 : 0.6) : 1 });
      else if (!(o.down > 0)) around.push({ id: o.id, span: spotSpan(x, y, o === s.qb ? 0.45 : 0.28), gain: o === s.qb ? 1.2 : 0.8 });
    }
    I.foes = foes; I.around = around;
    if (Number.isFinite(s.los) && isDropback(s)) I.deep = s.los / scale - I.y;
    if (look.veiled) I.yaw = facing(p, I);
    return I;
  }

  // Which way he squares up, from the men in sight alone: the way the game
  // turns him may follow one who is hidden.
  function facing(p, I) {
    let best = null, near = 2.5;
    for (const f of I.foes) {
      const d = hypot2(f.x - I.x, f.y - I.y);
      if (f.kind === "own" && d < 7 && f.y > I.y - 1.5) return Math.atan2(f.y - I.y, f.x - I.x);
      if (f.kind === "free" && f.pass && lost.has(p.id)) return Math.atan2(f.y - I.y, f.x - I.x);
      if (f.kind === "free" && d < near && (f.pass || (p.block && p.block.help && !p.block.rusherId))) { best = f; near = d; }
    }
    return best ? Math.atan2(best.y - I.y, best.x - I.x) : Math.PI / 2;
  }

  function make(p, enter, from, skip = null, was = null) {
    if (!seeded) { salt = hash(host.seed()) & 0xffff; seeded = true; }
    const E = enter || from, w = loser(p), won = w && (!skip || w.id === skip) ? w : null, held = !!skip;
    if (won) skip = won.id;
    // His recovery plays from when he is first seen out of the block.
    const fresh = !!won && !won.shown && (held || s.t - won.t < 1.6);
    if (won) won.shown = true;
    const c = createSet({ build: (E && E.build) || host.build(p), seed: hash(`${host.seed()}|${p.id}|${tick}`), enter, from, was, deal: { n: dealt++, o: salt },
      role: setOf(p, s), out: outOf(p, s), beaten: won ? won.id : null, ago: won ? Math.min(fresh ? 0.25 : 2, Math.max(0, s.t - won.t)) : 0, works: works(s) && !won });
    return { p, c, skip, n: 0, ease: null, out: false, off: 0, rise: 0, P: null, was: null, meta: { key: `set@${tick}`, kind: "set", role: "blocker", partner: null, clip: null }, I: null };
  }

  // Where W has its man. Another showing of the same aftermath may take
  // over from live play, or from an earlier showing, with him elsewhere on
  // his way. W goes on from where it last had him.
  function follow(W, id) {
    const L = look && look(id);
    if (!L) return L;
    if (W.seen && W.showing !== showing) W.by = [W.seen[0] - L.x, W.seen[1] - L.y];
    const M = W.by ? { ...L, x: L.x + W.by[0], y: L.y + W.by[1] } : L;
    W.showing = showing; W.seen = [M.x, M.y];
    return M;
  }

  function advance(W, L, under = 0) {
    const I = L ? input(L) : { ...W.I, vx: 0, vy: 0 };
    I.under = under;
    W.I = I; W.n++;
    if (W.c.double && L && look) I.job = W.home || W.p.down > 0 ? null : work.find(s, W.p, L, look);
    return W.c.step(look ? gather(W.p, I, W.skip) : Object.assign(I, { foes: [], around: [] }));
  }

  function adopt(W, P, was) {
    const id = W.p.id;
    host.take(id);
    sets.set(id, W);
    W.P = P; W.was = was; W.keep = P.clone();
    shown.set(id, P);
    if (was) before.set(id, was);
  }

  // Takes him over from `from`, which was on screen a step ago when `late`.
  function enter(p, L, from, was, late, skip, early = false) {
    const W = make(p, from, from, skip, was);
    // Two steps along his way, so that the handover knows how fast he goes.
    const back = (n) => ({ ...L, x: L.x - L.vx * DT * n, y: L.y - L.vy * DT * n });
    const A = advance(W, back(late ? 1 : 0)).clone(), B = advance(W, back(late ? 0 : -1));
    W.ease = early ? createInertia(0.3, JOIN) : createInertia(0.4, IN);
    W.ease.start(from, A, { fromV: was ? [was, from] : null, toV: [A, B], ahead: late });
    W.queue = late ? [B.clone()] : [A, B.clone()];
    adopt(W, from, was);
    W.fresh = late; W.rise = skip ? 0 : 1;
    return W;
  }

  function drop(id) {
    work.drop(id);
    sets.delete(id); rested.set(id, tick);
    host.let(id);
  }

  function stepOne(id, W) {
    const L = follow(W, id);
    if (!L) {
      // Nobody to hand back to: the recording eases him away.
      drop(id); return;
    }
    const D = W.c.double;
    if (D && !W.out) {
      // A second blocker stays on through the throw, then steps back over
      // his own ground before he is handed back.
      const ok = eligible(W.p, L, LEAVE);
      const stays = !ok && !L.down && !(W.p.block && W.p.block.engaged) && !s.run && (s.phase === "air" || s.phase === "yac" || s.phase === "live") && D.busy;
      if (stays) {
        W.stay = (W.stay || 0) + DT;
        if (s.phase === "live" || W.stay > 1.5) W.home = true;
      } else if (ok) { W.stay = 0; W.home = false; }
      W.off = ok || (stays && W.stay < 2.4) ? 0 : W.off + 1;
    } else if (!W.out) W.off = eligible(W.p, L, LEAVE) ? 0 : W.off + 1;
    if (!W.out && W.off && (W.off > GRACE || s.phase !== "live" || L.down || (W.p.block && W.p.block.engaged))) {
      W.out = true;
      if (D) work.drop(id);
      const B0 = host.own(id);
      if (!B0) { drop(id); return; }
      // He was last shown a step ago, unless a block has just shown him.
      // Nobody keeps his own pose from then while he is in his set, so it
      // is taken to have travelled as he does.
      const B1 = host.own(id, { ago: true }) || behind(B0, L), fromV = [W.was || behind(W.keep, L), W.keep];
      // Standing about as the ball goes, he steps back under himself.
      W.steps = (s.phase === "air" || s.phase === "yac") && !L.down && !W.by && hypot2(L.vx, L.vy) / scale < 1.5 ? stepOut(W.keep, B0, STEP) : null;
      W.ease = createInertia(L.down ? 0.3 : W.steps ? STEP : 0.5, s.phase === "dead" && !L.down ? DONE : OUT);
      W.ease.start(W.keep, W.current ? B0 : B1, { fromV, toV: [B1, B0], ahead: !W.current });
      W.left = { P: W.keep, x: L.x, y: L.y };
    }
    // Recorded on the way out as the last pose of his set, travelling with him.
    let P = W.out ? W.left.P.clone().shift([(L.x - W.left.x) / scale, (L.y - W.left.y) / scale, 0]) : W.queue && W.queue.length ? W.queue.shift() : advance(W, L);
    let share = 1, kept = P, under = null, mix = 1;
    if (W.out) {
      under = host.own(id);
      if (!under || !W.ease.on) { drop(id); return; }
      P = W.ease.apply(new Pose(P.build), under);
      share = mix = W.ease.left;
      // Those steps are recorded as shown, and let go of once both feet are down.
      if (W.steps) {
        W.steps(P, under, !!L.down || hypot2(L.vx, L.vy) / scale > 2.5);
        // Taken up by another showing of the aftermath, it goes on from where it was.
        kept = W.by ? P.clone().shift([W.by[0] / scale, W.by[1] / scale, 0]) : P;
        share = smooth(mix / 0.35);
      }
    } else if (W.ease) {
      if (W.ease.on) { P = kept = keepUp(W.ease.apply(new Pose(P.build), P), P); if (W.rise) mix = Math.max(0.02, smooth(1 - W.ease.left)); }
      else W.ease = null;
    }
    const first = W.fresh;
    // His set writes over the same pose each step, so a copy is kept.
    W.was = W.current ? W.was : W.keep; W.keep = P.clone(); W.P = P; W.fresh = W.current = false;
    shown.set(id, P); before.set(id, W.was);
    if (D && !W.out) D.publish(W.keep);
    host.keep(id, P, kept, W.meta, share, mix, under);
    if (first && W.was) host.pre(id, W.was);
  }

  return {
    sets,
    has: (id) => sets.has(id),
    // Whether he is on his way out of his set.
    leaving(id) { const W = sets.get(id); return !!W && W.out; },
    // Whether he is in his set or about to be, so that nothing else reaches for him.
    covers(p) {
      if (sets.has(p.id)) return true;
      return !!look && s.t >= (works(s) ? EARLY : AFTER - 0.4) && !s.run && eligible(p, look(p.id), LEAVE);
    },
    // `of` names the showing `l` comes from; left out, it stays the same.
    begin(state, l, t, of = showing) { s = state; look = l; tick = t; showing = of; spans.clear(); },
    // Forgets him without a trace, as a block takes him.
    forget(id) { work.drop(id); sets.delete(id); lost.delete(id); },

    // The pose a blocker leaving pair `o` is handed to, or null to leave
    // him to his own.
    exitFor(o) {
      note(o);
      const L = look && !o.prox && s.t >= AFTER ? look(o.a.id) : null;
      if (!o.set) {
        if (o.set === null || !eligible(o.a, L, ENTER)) { if (o.c.leaving) o.set = null; return null; }
        o.set = make(o.a, null, o.c.poses[0].clone(), o.b.id);
      } else if (!o.c.leaving && !eligible(o.a, L, LEAVE)) {
        // Still held in the block, and no longer one to settle.
        const w = lost.get(o.a.id);
        if (w) w.shown = false;
        o.set = undefined; return null;
      }
      o.set.at = tick;
      return advance(o.set, follow(o.set, o.a.id), o.c.share ?? 0);
    },
    // Pair `o` is over. True when his set carries on from it. `P` is where
    // it left him, on this tick when `current` and a tick ago otherwise.
    after(o, P, eased, current) {
      note(o);
      const id = o.a.id, L = o.set && eased ? follow(o.set, id) : look && look(id);
      if (o.set && eased && L) {
        // The step the pair took on this tick is his first here.
        if (o.set.at === tick) o.set.queue = [P];
        adopt(o.set, P, behind(P, L)); o.set.fresh = o.set.current = true; o.set.off = GRACE; o.set = null;
        return true;
      }
      const w = o.set && lost.get(id);
      if (w) w.shown = false;
      if (!o.prox && s.t >= AFTER && eligible(o.a, L, ENTER)) { const W = enter(o.a, L, P, behind(P, L), !current, o.b.id); W.fresh = true; W.current = current; return true; }
      return false;
    },

    step() {
      for (const [id, W] of sets) stepOne(id, W);
      const soon = works(s);
      if (!look || s.phase !== "live" || s.t < (soon ? EARLY : AFTER - (SETTLE - 1) * DT - 1e-6) || s.run) return;
      for (const p of s.offense) {
        if (sets.has(p.id) || p === s.qb || (p.block && p.block.engaged)) continue;
        if (!p.block && p.pos !== "OL" && p.status !== "blocking") continue;
        if (tick - (rested.get(p.id) ?? -99) < 20) continue;
        const early = s.t < after(p) - (SETTLE - 1) * DT - 1e-6;
        if (early && !(soon && p.block && p.block.dbl)) continue;
        const L = look(p.id);
        if (early && !(L && work.wants(s, p, L, look))) continue;
        if (!eligible(p, L, ENTER) || host.busy(p.id)) { ready.delete(p.id); continue; }
        const n = (ready.get(p.id) || 0) + 1;
        ready.set(p.id, n);
        if (n < (early ? 2 : SETTLE)) continue;
        const e = host.edits.get(p.id);
        if (e && !/^(help|chip|space)$/.test(e.meta.kind)) continue;
        let now = host.own(p.id);
        if (!now) continue;
        let was = host.own(p.id, { ago: true });
        if (e && e.now) { now = applyEdit(new Pose(now.build), now, e.now); if (was) was = applyEdit(new Pose(was.build), was, e.now); }
        ready.delete(p.id);
        stepOne(p.id, enter(p, L, now, was, false, null, early));
      }
    },

    // The side of pair `o` a man in his set is helping from, or 0.
    helps(o) {
      for (const W of sets.values()) {
        if (W.out || W.c.hitting !== o.b.id) continue;
        if (W.c.double && W.c.double.id === o.b.id && W.c.double.side) return W.c.double.side;
        const A = o.c.poses[0].p[1], D = o.c.poses[1].p[1], H = W.P.p[1];
        return (D[0] - A[0]) * (H[1] - A[1]) - (D[1] - A[1]) * (H[0] - A[0]) > 0 ? 1 : -1;
      }
      return 0;
    },
    gain: (id) => { const W = sets.get(id); return W && !W.out ? 0.8 * ramp(W.n, 0, 20) : 0.8; },
    reset() { work.reset(); sets.clear(); lost.clear(); rested.clear(); ready.clear(); spans.clear(); dealt = 0; seeded = false; look = null; },
  };
}
