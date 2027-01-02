// Stances before the snap and the first steps out of them.
// See index.js for the hooks a layer may have.
//
// Everyone but the quarterback takes a stance of his own once set
// (stance/roles.js), leaves it with steps planted on the turf
// (stance/getoff.js) and is handed to locomotion, the bridge or contact
// within the first second.
import { clamp, smooth, wrap, damp } from "../locomotion/math.js";
import { FLAG } from "../locomotion/animator.js";
import { makeFK, newPose, copy } from "../skeleton.js";
import { BALL } from "../grip.js";
import { snapDuration, SNAP_TIME } from "../../../js/gameday/ball.js";
import { bodyOf, mixOver, YAW } from "./stance/body.js";
import { classify, inlineTight, build, playSeed, jit } from "./stance/roles.js";
import { settleOf } from "./react/huddle-led.js";
import { createBody, settle, wait, launch, plan, switchTo, drive, draw, sepOf, phaseOf, follow, OPEN } from "./stance/getoff.js";
import { matchStart, keepStep, phaseUnder, beatUnder, breaksUnder, createCarry, carryFrom, carryOn } from "./stance/handover.js";
import { timed, startOf, patience, pushOf, runsOff, meshAt, downhillAt, meshGo, opensAt, jabOf, blockKind, showsPass, stepOf, runSide, stretches, markOf, opened, bails, brakeAt, slotIn, taped, releaseOf, routes, screenPart, screenLetGo, optionOf, optionPart, fakes, leftFake } from "./stance/read.js";
import { WITHIN, createRelease, createShown, createLog, beginRelease, endRelease, stepRelease, logRelease, relive, drawRelease } from "./stance/release.js";

const OFF = 0, PRE = 1, GO = 2, DONE = 3;
const END = 1.3; // nobody is still getting off after this
const LAST = 1.15; // and every handover has begun by now
const STRIDES = 0.62; // seconds a receiver drives out on his own steps
const LONGER = 0.14; // and on through his third step, once he is striding
const STRIDES_OLD = 0.36; // and on the quicker old legs
const IN = 0.35, OUT = 0.25; // settling into a stance and leaving it before the snap
const REC = 8, RECS = 100; // t, x, y, vx, vy, face, strike, room
// The sway the game lays over set defenders (motion.js createBefore).
const SWAY = { far: 0.12, pace: 1.7, comes: 0.5, goes: 0.3 };
const ease = (t) => t * t * (3 - 2 * t);

// What keeps a man on the bridge that this layer may cover.
const MINE = new Set(["", "rise", "rush", "block", "contact", "three", "two", "wr", "rb", "lb", "db"]);
const CARRY = 0.3; // seconds the feet take to join locomotion's stride

export default function create() {
  const men = new Map();
  const plays = new WeakMap();
  let mem = null, of = null, clock = 0, t = 0, end = END, pre = false, live = false, swayIn = 0, seed = 0, scrub = false;
  const at = { qbUnder: false, teL: false, teR: false };
  const spot = [0, 0], was = new Float64Array(5), was2 = new Float64Array(5);
  let tapeNow = null;

  function memory(s) {
    const key = s.offense || s;
    let M = plays.get(key);
    if (!M) plays.set(key, (M = { men: new Map(), at: null, clock: 0, seen: false, run: null }));
    return M;
  }

  // Where p stood at the snap, as far as can be told afterwards.
  function snapSpot(p, s, out) {
    const R = mem.men.get(p.id);
    if (R && R.known) { out[0] = R.sx; out[1] = R.sy; return out; }
    if (tapeNow) { const o = slotIn(tapeNow, s, p.id); if (o >= 0) { taped(tapeNow, o, 0, was); out[0] = was[0]; out[1] = was[1]; return out; } }
    const tr = p.trail && p.trail[0];
    if (tr && tr.t < 0.05) { out[0] = tr.x; out[1] = tr.y; return out; }
    const h = p.side === "O" ? p.home : p.show;
    if (h && Number.isFinite(h.x)) { out[0] = h.x; out[1] = h.y; return out; }
    out[0] = p.x; out[1] = p.y;
    return out;
  }

  function frame(F, dt, cut) {
    const s = F.play, ctx = F.ctx;
    const key = s.offense || s;
    const tape = (tapeNow = F.tape || null);
    // A short seek or a dragged tape is no cut, but held turns end there.
    scrub = key !== of || !!F.rewound || !!(F.frame && F.frame.seek) || !!(tape && F.shift && (tape.paused || F.shift < 0 || !F.dt));
    if (key !== of) { of = key; mem = memory(s); clock = 0; swayIn = s.atLine ? 1 : 0; }
    else if (cut && s.phase === "presnap") swayIn = s.atLine ? 1 : 0;
    seed = playSeed(s);
    pre = s.phase === "presnap";
    t = pre ? 0 : (s.t || 0) + (s.phase !== "dead" && ctx.lead > 0 ? ctx.lead : 0);
    end = !pre && timed(s) ? END + 0.7 : END;
    live = !pre && !ctx.huddle && (s.phase === "live" || s.phase === "air" || s.phase === "yac") && !(ctx.replay && !F.tape);
    if (pre) {
      clock += dt;
      swayIn = s.atLine ? Math.min(1, swayIn + dt / SWAY.comes) : 0;
      const qb = s.qb;
      at.qbUnder = !!(qb && qb.y > s.los - 2.2); at.teL = at.teR = false;
      for (const p of s.offense || []) if (inlineTight(p, s, p.x, p.y)) { if (p.x < s.ballX) at.teL = true; else at.teR = true; }
      if (!ctx.huddle) { mem.at = mem.at || { qbUnder: false, teL: false, teR: false }; Object.assign(mem.at, at); mem.clock = clock; mem.seen = true; }
    } else if (live && t < end) {
      if (mem.at) Object.assign(at, mem.at);
      else {
        const qy = s.qbStart ? s.qbStart.y : s.qb ? snapSpot(s.qb, s, spot)[1] : -1e9;
        at.qbUnder = qy > s.los - 2.2; at.teL = at.teR = false;
        for (const p of s.offense || []) { if (p.pos !== "TE") continue; snapSpot(p, s, spot); if (inlineTight(p, s, spot[0], spot[1])) { if (spot[0] < s.ballX) at.teL = true; else at.teR = true; } }
      }
      if (!F.tape && mem.run === null) mem.run = !!s.runBlocking;
    }
  }

  function rec(id) {
    let R = mem.men.get(id);
    if (!R) mem.men.set(id, (R = { known: false, moving: false, sx: 0, sy: 0, x: 0, y: 0, face: 0, mode: "", role: "", kind: "", inside: 1, n: 0, path: new Float32Array(REC * RECS), gone: -1, left: -1, over: 0, log: null }));
    return R;
  }

  function man(m) {
    let P = men.get(m.id);
    if (!P || P.m !== m) {
      const B = bodyOf(m.sk);
      P = { m, B, G: createBody(B, m.frame.k), state: OFF, w: 0, wl: 0, wa: 0, inn: 0, out: 0, rate: 0, leaving: false, fresh: true,
        S: null, key: "", R: null, forced: false, under: false, sway: 0, sway0: 0, hold: 0, fade: 0.25, swapped: false,
        carry: createCarry(), pocket: 0, lagX: 0, lagY: 0, laneX: 0, laneY: 0, rides: false, lo: 0, lr: 0, foe: "", synced: false, brake: -1, opens: -1, after: 0, mark: "",
        ghost: null, ghostFk: null, g: 0, still: 0, legsLead: 0, C: null, cx: 0, cy: 0, kx: 0, ky: 0, kat: 0, ox: 0, oy: 0, held: { on: false, d: 0 }, rel: null, log: null };
      men.set(m.id, P);
    }
    return P;
  }

  function stanceFor(P, m, F, C, x, y, face) {
    const s = F.play, k = m.frame.k;
    const key = `${C.role}|${C.inside}|${seed}|${F.ballK}|${Math.abs(x - s.ballX) > 4}|${Math.abs(x - s.ballX) > 0.6}`;
    if (P.key === key && P.S && (C.role !== "center" || (Math.abs(P.cx - x) < 0.02 && Math.abs(P.cy - y) < 0.02))) return P.S;
    const env = { far: Math.abs(x - s.ballX), nth: -1, deal: seed };
    // His place among the men of his side who stand as he does.
    const side = C.offense ? s.offense : s.defense;
    if (side && (C.kind === "wr" || C.kind === "db")) {
      env.nth = 0;
      for (let i = 0; i < side.length; i++) {
        const q = side[i];
        if (q.id === m.id) break;
        if (C.offense ? q.pos === "WR" || q.pos === "TE" : q.pos === "CB" || q.role === "DIME") env.nth++;
      }
    }
    if (C.role === "center") {
      // The spot a replay starts the snap from.
      let bx = s.ballX, by = s.los - 0.055;
      if (Math.hypot(bx - x, by - y) > 0.9 * Math.max(1, k)) { bx = x + Math.cos(face) * 0.33 * k; by = y + Math.sin(face) * 0.33 * k; }
      const dx = bx - x, dy = by - y, c = Math.cos(face), n = Math.sin(face);
      env.ball = [(-dx * n + dy * c) / k, 0.15 / k, (dx * c + dy * n) / k, (BALL * (F.ballK || 1)) / k];
      P.cx = x; P.cy = y;
    }
    P.key = key;
    P.S = build(P.B, C, (Math.imul(m.seed, 2654435761) ^ seed) | 0, env);
    return P.S;
  }

  // ---- What he does at the snap.
  function modeFor(p, s, S, I, tape) {
    const d = s.drop || {};
    if (p.side === "D") {
      const rushes = !!p.rush || I.kind === "rush";
      if (rushes) return "rush";
      if (S.low && (p.pos === "DL" || p.pos === "EDGE") && !tape && s.run) return "rush";
      return "cover";
    }
    const said = runsOff(s), kind = blockKind(s, p.id, 0, 2);
    // An option play says it outright. Its line goes back as in pass
    // protection unless the play is a zone read.
    const runs = optionOf(s) ? said : kind === "run" || kind === "double" || kind === "pull" || kind === "climb" ? true
      : mem.run !== null ? mem.run : said !== null ? said : !!(d.run || d.option || d.shovel || (!tape && s.runBlocking));
    // On a draw the line shows pass off the snap.
    const sells = (runs && !showsPass(s)) || !!d.fake || !!d.boot;
    if (p.pos === "OL") return sells ? "fire" : "set";
    if (p.routeKey === "mesh" && (d.run || d.mesh)) return "burst";
    // Kept in to block, a back comes through an option's mesh all the same.
    if (optionOf(s) && downhillAt(s, p, 0, 0) > 0) return "burst";
    // So does one selling a fake, whether he blocks or runs on after it.
    if (fakes(s, p)) return "burst";
    const r = p.route;
    // On the measured legs a screen man shows his block while he waits.
    const part = screenPart(s, p);
    if (part) return part === "screen" && startOf(p, s) > 0.3 ? "set" : "burst";
    if (p.routeKey === "screen" && r && (r.delay || 0) + (p.releaseDelay || 0) > 0.1) return "set";
    // A back the scheme sends ahead of the carrier runs there.
    if (leads(p, s)) return "burst";
    const blocks = I.kind === "block" || (!tape && p.status === "blocking") || !!(r && r.block) || (kind === "pass" && (p.pos === "RB" || p.pos === "FB" || p.pos === "TE"));
    if (blocks) {
      // A back coming downhill to lead runs there.
      if ((p.pos === "RB" || p.pos === "FB") && runs && S.kind !== "two") return "burst";
      if (S.kind === "wr") return "burst";
      return sells ? "fire" : "set";
    }
    if (p.pos === "RB" || p.pos === "FB") return (r && r.check) || (!tape && p.status === "check") ? "cover" : "burst";
    return "burst";
  }

  function leads(p, s) {
    const h = p.home && Number.isFinite(p.home.y) ? p.home.y : p.y;
    return stepOf(s, p.id, h < s.los - 2.6) === "lead";
  }

  function begin(P, m, F, mode) {
    const G = P.G, S = P.S, p = m.it.p, s = F.play;
    const j = jit(S.seed, 90) * 0.5 + 0.5;
    let delay = 0, snap = 0, under = false;
    if (S.role === "center") { const T = snapDuration(s); under = T <= SNAP_TIME.center; snap = under ? 0.1 : 0.12; delay = 0.03; }
    else if (p.side === "O") delay = 0.01 + j * 0.035;
    else delay = (mode === "rush" ? 0.03 : 0.06) + j * 0.05;
    // A snap that times its own start: he holds the stance until he goes.
    const opt = p.side === "O" ? optionPart(s, p) : "", part = p.side === "O" ? opt || screenPart(s, p) : "", sells = part === "screen" && mode === "set";
    const go = sells ? -1 : startOf(p, s), clocked = timed(s) || go >= 0, line = mode === "set" || mode === "fire" || mode === "rush";
    const back = S.kind === "rb" && !S.low && (mode === "cover" || mode === "burst");
    // A back coming for a handoff is his own until he opens for it.
    const faking = mode === "burst" && fakes(s, p);
    const takes = faking || (clocked && back && mode === "burst") ? downhillAt(s, p, G.x0, G.y0) : -1;
    P.opens = takes > 0 ? Math.max(0.22, opensAt(s, takes)) : -1; P.after = 0;
    const jab = P.opens > 0 && go < 0 ? jabOf(s) : null;
    let waits = -1;
    if (clocked) {
      const most = patience(s), late = back ? 1.15 : 1.0;
      if (go >= 0 && !faking) { delay = Math.max(delay, Math.min(go, late)); waits = Math.min(delay + 0.3, late + 0.05); }
      else if (P.opens > 0) {
        const leaves = meshGo(s);
        waits = clamp(leaves >= 0 ? leaves + 0.3 : P.opens - 0.1, most, 1.1);
        if (jab) { P.after = Math.max(leaves, jab.t1); delay = Math.max(delay, jab.t0); }
      } else waits = line ? Math.min(most, mode === "rush" ? 0.45 : 0.35) : most;
      if (S.role === "center") waits = Math.min(waits, 0.3);
    }
    launch(G, mode, delay, snap, under);
    // Wings drive out the same way on a timed start. Tight ends on the
    // line pick their way through traffic.
    const slips = mode === "burst" && (part === "screen" || part === "bubble" || part === "shovel");
    const strides = mode === "burst" && p.routeKey !== "mesh" && !slips && (S.kind === "wr" || (go >= 0 && go < 0.7 && S.role === "wing"));
    P.foe = ""; P.synced = false; P.brake = strides ? brakeAt(p, t) : -1;
    if (strides && !part && runsOff(s) !== true) P.foe = presserOf(p, F, G.x0, G.y0);
    else if (mode === "cover" && S.role === "press") P.foe = pressedOf(F, G.x0, G.y0);
    if (clocked || strides) plan(G, clocked, waits, strides, pushOf(p) / G.k, strides && !!P.foe);
    if (G.pressed) {
      // Facing upfield his left is -x. A small move is still shown.
      const off = releaseOf(p);
      G.relTo = Math.abs(off) > 0.07 ? -Math.sign(off) * clamp(0.35 + Math.abs(off) * 0.8, 0, 1) : 0;
    }
    if (slips) G.slips = true;
    else if (go > 0.6 && !faking && back && p.routeKey !== "mesh") G.checks = true;
    else if (P.opens > 0) { G.loads = true; G.laid = meshGo(s) >= 0; }
    if (jab) { G.jabX = jab.dx; G.jabY = jab.dy; G.jab0 = jab.t0; G.jab1 = jab.t1; }
    P.mark = "";
    if (mode === "burst" && p.routeKey !== "mesh" && leads(p, s)) G.leads = true;
    if (mode === "fire") {
      G.kind = blockKind(s, p.id, t);
      G.job = stepOf(s, p.id, false);
      if (G.job) {
        // Facing upfield his left is -x.
        G.play = -runSide(s); G.wide = stretches(s) ? 1 : 0; P.mark = markOf(s, p.id);
        if (G.job === "pull" && G.play) { G.way = "pull"; G.flow = G.play; }
        else if (G.job === "zone" && G.play) { G.way = "zone"; G.flow = G.play; }
        else if (G.job === "down" && G.play) { G.way = "down"; G.flow = -G.play; }
        else if (G.job === "climb") { G.way = "climb"; G.flow = 0; }
      }
    }
    P.state = GO; P.out = 0; P.leaving = false; P.rate = 0; P.swapped = false; P.still = 0; P.forced = false;
    P.carry.on = P.held.on = false; P.lagX = P.lagY = P.laneX = P.laneY = 0; P.rides = false; P.lo = 0; P.lr = 0;
    P.hold = G.M.hold + (j - 0.5) * 0.06; P.fade = G.M.fade;
    if (mode === "burst" && (S.low || S.kind === "two")) { P.hold = 0.16; P.fade = 0.3; }
    if (G.leads) { P.hold = 0.36 + (j - 0.5) * 0.06; P.fade = 0.3; }
    if (mode === "rush" && !G.big) { P.hold = 0.3; P.fade = 0.26; }
    if (mode === "cover" && p.side === "O") { P.hold = 0.25; P.fade = 0.3; }
    if (mode === "cover" && S.role === "press") P.hold = 0.16;
    P.under = mode === "burst" || mode === "cover" || mode === "rush";
    P.legsLead = mode === "burst" || mode === "cover" ? 0.4 : 0.2;
    if (G.strides) { P.hold = (clocked ? STRIDES : STRIDES_OLD) + (j - 0.5) * 0.06; P.fade = clocked ? 0.36 : 0.3; P.legsLead = 0.3; }
    // Going out to block on a run he drives less hard and is let go
    // sooner, and sooner still on a screen, where he eases off early.
    if (G.strides && clocked && (part === "stalk" || runsOff(s) === true)) { G.stalks = true; G.hard = G.shove = Math.min(G.hard, 0.6); P.hold -= part && !opt ? 0.3 : 0.14; }
    if (clocked) {
      // Counted from his first move. Deeper sets take a step or two more.
      if (mode === "set" && G.edge && p.pos === "OL") P.hold += 0.15;
      if (mode === "cover" && S.role === "press") { P.hold = 0.3; P.fade = 0.3; }
      else if (mode === "cover" && p.side === "D") P.hold = 0.1;
      if (mode === "cover" && p.side === "O") P.hold = 0.15;
      // Downhill he drives through his first steps before he is let go.
      if (P.opens > 0) { P.hold = 0.34 + (j - 0.5) * 0.06; P.fade = G.laid ? 0.25 : 0.3; }
      if (slips) { P.hold = 0.26 + (j - 0.5) * 0.04; P.fade = 0.28; }
      // The block he sells lasts until he slips out of it.
      if (sells) { P.hold = Math.max(0.2, startOf(p, s) - 0.06 - Math.max(delay, 0.05)); P.fade = 0.3; }
      // The line of a screen is out of its set before it lets go.
      const lets = mode === "set" && p.pos === "OL" ? screenLetGo(s) : -1;
      if (lets > 0) P.hold = Math.max(0.3, Math.min(P.hold, lets - P.fade - Math.max(delay, 0.08)));
    }
  }

  // ---- Who meets whom at the line.
  function itemOf(F, id) {
    const items = F.items;
    for (let i = 0; i < items.length; i++) if (items[i].p.id === id) return items[i];
    return null;
  }
  // The corner lined up in press over a receiver at (x, y), or "".
  function presserOf(p, F, x, y) {
    const s = F.play, items = F.items;
    let best = "", bd = 2.6;
    for (let i = 0; i < items.length; i++) {
      const q = items[i].p;
      if (q.side === p.side || q.pos === "DL" || q.pos === "EDGE" || q.pos === "LB" || (q.pos === "S" && q.role !== "DIME")) continue;
      snapSpot(q, s, spot);
      const dx = Math.abs(spot[0] - x), dy = spot[1] - s.los;
      if (dy < 2.8 && dy > -0.5 && dx < bd) { bd = dx; best = q.id; }
    }
    return best;
  }
  // The receiver a press corner at (x, y) stands over, or "".
  function pressedOf(F, x, y) {
    const s = F.play, items = F.items;
    let best = "", bd = 2.6;
    for (let i = 0; i < items.length; i++) {
      const q = items[i].p;
      if (q.side !== "O" || (q.pos !== "WR" && q.pos !== "TE" && q.pos !== "RB")) continue;
      snapSpot(q, s, spot);
      const dx = Math.abs(spot[0] - x);
      if (dx < bd && y - spot[1] < 5) { bd = dx; best = q.id; }
    }
    return best;
  }
  // How much the man across from him still matters, read off where the
  // two are and how they move.
  function contest(P, F, x, y, vy) {
    const G = P.G, o = itemOf(F, P.foe);
    if (!o) { G.metTo = 0; return; }
    const dx = o.x - x, dy = o.y - y, l = -dx * Math.sin(G.h) + dy * Math.cos(G.h);
    if (!G.side) G.side = l > 0 ? 1 : -1;
    if (!G.pressed) return;
    // Contested while the corner stays in front and lets him close.
    const soon = dy - Math.max(0, vy - (o.p.vy || 0)) * 0.35;
    // Before he has closed the gap, a corner who holds his ground counts.
    const holds = G.timed ? (1 - smooth(1.0, 2.5, o.p.vy || 0)) * smooth(0.1, 0.3, t) * (1 - smooth(3.4, 4.2, dy)) : 0;
    G.metTo = Math.max(1 - smooth(2.0, 3.2, soon), holds) * (1 - smooth(1.6, 2.6, Math.abs(dx))) * smooth(-1.2, -0.4, dy);
  }

  // ---- The hands in a contested release, which outlast the get-off.
  // Starts watching the corner over him, when there is one.
  function watch(P, m, F, again) {
    const p = m.it.p, s = F.play, I = m.intent;
    if (P.rel) endRelease(P.rel, m.release);
    if (!live || p.side !== "O" || !m.anim || !routes(s, p)) return;
    const go = startOf(p, s), from = go >= 0 ? go : 0.03;
    if (t > from + WITHIN) return;
    const R = rec(p.id);
    if (R.moving || (R.mode && R.mode !== "burst") || (!R.mode && (I.kind === "block" || (!F.tape && p.status === "blocking")))) return;
    snapSpot(p, s, spot);
    const x = spot[0], y = spot[1];
    if (y < s.los - 3) return;
    const foe = presserOf(p, F, x, y);
    if (!foe) return;
    const E = P.rel || (P.rel = createRelease());
    if (!m.release) m.release = createShown();
    beginRelease(E, foe, from, P.G.k, (Math.imul(m.seed, 2654435761) ^ seed) | 0, releaseOf(p), brakeAt(p, from), go < 0 && !timed(s));
    P.log = null;
    if (!F.tape) {
      if (!R.log) R.log = createLog();
      if (!again || t < 0.06) R.log.n = 0;
      P.log = R.log;
    }
    if (!again || t <= from + 0.02) return;
    // After a cut: play the contest again up to now.
    const h = 1 / 60, o = itemOf(F, foe);
    if (!o) { endRelease(E, m.release); return; }
    const a = F.tape ? slotIn(F.tape, s, p.id) : -1, b = a >= 0 ? slotIn(F.tape, s, foe) : -1;
    if (b >= 0) {
      for (let u = from + h; u < t - 1e-4 && !E.done; u += h) {
        taped(F.tape, a, u, was); taped(F.tape, b, u, was2);
        stepRelease(E, was2[0] - was[0], was2[1] - was[1], was[3], was[4], was2[3], was2[4], u, h);
      }
    } else if (!(R.log && relive(E, R.log, t))) {
      snapSpot(o.p, s, spot);
      const fx = spot[0], fy = spot[1], span = Math.max(0.05, t - from), ox = o.p.vx || 0, oy = o.p.vy || 0;
      for (let u = from + h; u < t - 1e-4 && !E.done; u += h) {
        const q = (u - from) / span, w = q * q;
        stepRelease(E, fx + (o.x - fx) * w - (x + (I.x - x) * w), fy + (o.y - fy) * w - (y + (I.y - y) * w), I.vx * q, I.vy * q, ox * q, oy * q, u, h);
      }
    }
  }
  function contestOn(P, m, F, dt) {
    const E = P.rel, I = m.intent, o = itemOf(F, E.foe);
    if (o) {
      const dx = o.x - I.x, dy = o.y - I.y, ox = o.p.vx || 0, oy = o.p.vy || 0;
      if (P.log) logRelease(P.log, t, dx, dy, I.vx, I.vy, ox, oy);
      stepRelease(E, dx, dy, I.vx, I.vy, ox, oy, t, dt);
    } else stepRelease(E, 0, 9, I.vx, I.vy, 0, 0, t, dt); // out of sight
    if (E.done && E.w <= 1e-3 && !E.fresh && Math.abs(E.rise.x) + Math.abs(E.tip.x) + Math.abs(E.twist.x) < 4e-3) endRelease(E, m.release);
    else if (E.done && E.fresh) endRelease(E, m.release);
  }

  // How near the closest man across from him is, as a wish to strike.
  function strikeOf(m, F, G) {
    const I = m.intent, p = m.it.p, q = m.it.pose;
    if (I.partner || q.engaged) return 1;
    if (G.mode === "burst" || (G.mode === "cover" && G.S.role !== "press")) return 0;
    // Pulling or climbing past the front, only his own man counts.
    const own = G.job === "pull" || G.job === "climb";
    if (own && !G.mark) return 0;
    const c = Math.cos(G.h), n = Math.sin(G.h), k = G.k;
    let best = 0;
    const items = F.items, set = G.mode === "set";
    for (let i = 0; i < items.length; i++) {
      const o = items[i];
      if (o.p.side === p.side || o.p.pos === "QB" || (own && o.p.id !== G.mark)) continue;
      const dx = (o.x - G.x) / k, dy = (o.y - G.y) / k, f = dx * c + dy * n;
      if (f < 0.1 || f > 2.4) continue;
      const l = Math.abs(-dx * n + dy * c);
      if (l > 1.3) continue;
      const d = f + l * 0.6, near = set ? 1 - smooth(1.3, 2.0, d) : 1 - smooth(1.4, 2.3, d);
      // Eased off at the edges, for a man he goes past.
      best = Math.max(best, near * smooth(0.1, 0.5, f) * (1 - smooth(0.9, 1.3, l)));
    }
    return best;
  }

  // How far ahead the nearest man in his way stands, a moment from now.
  function roomOf(m, F, G, x, y) {
    const p = m.it.p, c = Math.cos(G.h), n = Math.sin(G.h), k = G.k, items = F.items;
    let room = OPEN;
    for (let i = 0; i < items.length; i++) {
      const o = items[i];
      if (o.p.side === p.side || (G.job === "pull" && o.p.id !== G.mark)) continue;
      const dx = (o.x - x) / k, dy = (o.y - y) / k, f = dx * c + dy * n;
      if (f < -0.2 || f > OPEN) continue;
      const l = Math.abs(-dx * n + dy * c);
      if (l > 1.1) continue;
      const closing = Math.max(0, ((G.vx - (o.p.vx || 0)) * c + (G.vy - (o.p.vy || 0)) * n) / k);
      const ahead = Math.max(0, f - Math.min(0.5, closing * 0.16));
      // A man off to one side, or already alongside, leaves him room.
      const aside = Math.max(smooth(0.45, 1.1, l), 1 - smooth(0, 0.4, f));
      room = Math.min(room, ahead + (OPEN - ahead) * aside);
    }
    return room;
  }

  function record(R, G) {
    if (R.n >= RECS || (R.n && t - R.path[(R.n - 1) * REC] < 0.015)) return;
    const o = R.n++ * REC, a = R.path;
    a[o] = t; a[o + 1] = G.x; a[o + 2] = G.y; a[o + 3] = G.vx; a[o + 4] = G.vy; a[o + 5] = G.aim; a[o + 6] = G.strikeTo; a[o + 7] = G.room;
  }

  // Plays the get-off again from the snap up to now, after a cut.
  function replay(P, m, F, R, x, y) {
    const G = P.G, I = m.intent, p = m.it.p, h = 1 / 60;
    const a = R.path, have = R.n > 1 && a[(R.n - 1) * REC] >= t - 0.05;
    const slot = !have && F.tape ? slotIn(F.tape, F.play, p.id) : -1;
    const tr = !have && slot < 0 && p.trail && p.trail[0] && p.trail[0].t < 0.05 ? p.trail : null;
    let i = 0;
    const face0 = G.h0 - P.S.plan[YAW];
    // Whatever the path misses by is spread over the way.
    let ex = 0, ey = 0;
    if (have) { let j = 0; while (j < R.n - 1 && a[j * REC] < t) j++; ex = x - a[j * REC + 1]; ey = y - a[j * REC + 2]; }
    else if (slot >= 0) { taped(F.tape, slot, t, was); ex = x - was[0]; ey = y - was[1]; }
    else if (tr) { let j = 0; while (j < tr.length - 1 && tr[j].t < t) j++; ex = x - tr[j].x; ey = y - tr[j].y; }
    const room = have ? OPEN : roomOf(m, F, G, x, y);
    const from = G.timed ? Math.min(G.delay, t * 0.8) : 0;
    if (P.foe) { contest(P, F, x, y, I.vy); G.met = G.pressed ? G.metTo : 0; }
    for (let u = h; u < t - 1e-4; u += h) {
      const k = u / t;
      let px, py, vx, vy, face;
      if (have) {
        while (i < R.n - 2 && a[(i + 1) * REC] < u) i++;
        const o = i * REC, b = o + REC, f = clamp((u - a[o]) / Math.max(1e-4, a[b] - a[o]), 0, 1);
        px = a[o + 1] + (a[b + 1] - a[o + 1]) * f + ex * k; py = a[o + 2] + (a[b + 2] - a[o + 2]) * f + ey * k;
        vx = a[o + 3] + (a[b + 3] - a[o + 3]) * f; vy = a[o + 4] + (a[b + 4] - a[o + 4]) * f;
        face = a[o + 5] + wrap(a[b + 5] - a[o + 5]) * f; G.strikeTo = a[o + 6]; G.room = a[o + 7] + (a[b + 7] - a[o + 7]) * f;
      } else {
        face = face0 + wrap(I.face - face0) * smooth(0, 0.6, k);
        G.room = Math.min(OPEN, room + (1 - k) * 1.2);
        if (slot >= 0) {
          taped(F.tape, slot, u, was);
          px = was[0] + ex * k; py = was[1] + ey * k; vx = was[3]; vy = was[4];
        } else if (tr) {
          while (i < tr.length - 1 && tr[i + 1].t < u) i++;
          const A = tr[i], C = tr[Math.min(i + 1, tr.length - 1)], f = C.t > A.t ? clamp((u - A.t) / (C.t - A.t), 0, 1) : 0;
          px = A.x + (C.x - A.x) * f + ex * k; py = A.y + (C.y - A.y) * f + ey * k; vx = A.vx + (C.vx - A.vx) * f; vy = A.vy + (C.vy - A.vy) * f;
        } else {
          // Gathering speed from a standstill.
          const q = from > 0 ? clamp((u - from) / Math.max(0.05, t - from), 0, 1) : k;
          px = G.x0 + (x - G.x0) * q * q; py = G.y0 + (y - G.y0) * q * q; vx = I.vx * q; vy = I.vy * q;
        }
      }
      drive(G, px, py, vx, vy, face, u, h);
    }
  }

  // From when on he is let go early, or 0.
  function released(G, I, p, t) {
    const line = G.mode === "set" || G.mode === "fire";
    if (G.timed && line) {
      // Deeper sets and pulls cover more ground before he is let go.
      const tt = t - G.delay;
      if (tt < 0.3) return 0;
      if (G.way === "pull" || G.way === "climb") return tt > 0.45 ? t : 0;
      // On a planned track he keeps his own steps up to the block.
      if (G.job) return I.speed / G.k > 5.5 ? t : 0;
      if (I.legs && !I.stance && (p.pos !== "OL" || I.speed / G.k > 4.5 || Math.abs(G.turned) > 1.6)) return t;
      if (p.pos !== "OL" && I.speed / G.k > 4.2) return t;
      return 0;
    }
    if (G.timed && G.mode === "rush") return I.kind !== "rush" && !I.stance && t - G.delay > 0.2 ? t : 0;
    // A lineman turned more than a quarter turn away goes too.
    if (line && I.legs && !I.stance && (p.pos !== "OL" || I.speed > 2.5 || Math.abs(G.turned) > 1.6)) return 0.12;
    if (line && p.pos !== "OL" && I.speed / G.k > 4.2) return 0.12;
    if (G.mode === "rush" && I.kind !== "rush" && !I.stance && t > 0.2) return 0.2;
    return 0;
  }

  // When the handover is due.
  function dueOf(P) {
    const G = P.G;
    if (G.strides) return Math.min(G.timed ? end - 0.5 : LAST, (G.waitsTo >= 0 ? t : G.delay) + P.hold);
    if (P.opens > 0) return Math.min(LAST, Math.max(G.delay + 0.1, Math.min(P.opens - 0.12, Math.max(P.after, G.waitsTo >= 0 ? t : G.delay) + P.hold)));
    if (G.timed) return Math.min(G.checks ? LAST + 0.05 : LAST, (G.waitsTo >= 0 ? t : Math.max(0, G.delay - 0.03)) + P.hold);
    return P.hold;
  }

  // When a back going to the handoff is let go.
  function meshFrom(G, s, P) {
    if (!G.timed) return 0.1;
    if (P.opens > 0) return P.opens - 0.12;
    const at = meshAt(s), from = Math.min(G.delay, 0.12);
    return at >= 0 ? Math.max(0.1, Math.min(from, at - 0.45)) : from;
  }

  function leave(P, over) {
    const r = 1 / Math.max(0.05, over);
    if (!P.leaving) { P.leaving = true; P.rate = r; } else if (r > P.rate) P.rate = r;
  }

  function swayOf(m, F) {
    const p = m.it.p;
    if (p.side !== "D" || F.tape) return 0;
    const now = (F.frame && F.frame.now) || 0;
    return Math.sin(now * SWAY.pace + String(p.id).length) * SWAY.far;
  }

  // A back coming for the handoff runs on locomotion's legs under the
  // pocket of arms the game gives him, his hands held where it has them.
  function pocket(P, I, mesh, dt, cut) {
    if (mesh) {
      I.legs = true; I.over = "upper";
      P.pocket = cut ? 1 : Math.min(1, P.pocket + dt / 0.25);
    } else P.pocket = cut || pre || I.down ? 0 : Math.max(0, P.pocket - dt / 0.25);
    I.hands.pin = Math.max(I.hands.pin, 0.85 * ease(P.pocket));
  }

  function intent(m, F, dt, cut) {
    const p = m.it.p;
    if (p.side !== "O" || p.pos === "OL" || p.pos === "QB" || m.intent.eyes) { stance(m, F, dt, cut); return; }
    const P0 = men.get(m.id), before = P0 && P0.m === m ? P0.state : OFF;
    stance(m, F, dt, cut);
    let P = men.get(m.id);
    if (pre) { if (P && P.rel && P.rel.on) endRelease(P.rel, m.release); return; }
    if (cut || scrub) {
      if (t < WITHIN + 1.5 && live) { P = man(m); watch(P, m, F, true); }
      else if (P && P.rel && P.rel.on) endRelease(P.rel, m.release);
      return;
    }
    if (!P || P.m !== m) return;
    if (before === PRE && P.state === GO) watch(P, m, F, false);
    if (P.rel && P.rel.on) contestOn(P, m, F, dt);
  }

  function stance(m, F, dt, cut) {
    const I = m.intent, p = m.it.p, s = F.play;
    if (p === s.qb || p.pos === "QB" || I.eyes) return;
    let P = men.get(m.id);
    const mesh = I.why === "mesh" && live && !!m.anim && !I.partner && !m.it.pose.engaged && !m.it.v;
    if (mesh) P = man(m);
    if (P && P.m === m && (mesh || P.pocket > 0)) pocket(P, I, mesh, dt, cut);
    if (!pre && (!live || t > end)) {
      if (!P || P.m !== m) return;
      if (P.state === OFF || P.state === DONE || cut) { P.state = DONE; return; }
    }
    P = man(m);
    const G = P.G;
    if (cut || scrub) { P.held.on = false; G.turned = 0; }

    if (pre) {
      const set = !!I.stance && !F.ctx.huddle && !I.down && I.speed < 0.6;
      if (cut || P.state === GO || P.state === DONE) { P.state = OFF; P.w = P.inn = 0; P.g = 0; }
      const R = rec(p.id);
      if (set) {
        // The body keeps only a little of the game's sway.
        const sw = p.side === "D" ? swayOf(m, F) * ease(swayIn) * (1 - ease(clamp((I.speed - 0.5), 0, 1))) : 0;
        const kat = (at.qbUnder ? 1 : 0) + (at.teL ? 2 : 0) + (at.teR ? 4 : 0);
        if (P.state !== PRE || kat !== P.kat || Math.abs(p.x - P.kx) + Math.abs(p.y - P.ky) > 0.05) { P.C = classify(p, s, p.x, p.y, at); P.kx = p.x; P.ky = p.y; P.kat = kat; }
        const C = P.C, keep = C.kind === "three" ? 0.12 : 0.25;
        P.sway = sw * (1 - keep);
        const x = I.x - P.sway, y = I.y;
        if (P.state !== PRE) {
          settle(G, stanceFor(P, m, F, C, x, y, I.face), x, y, I.face);
          P.state = PRE; P.inn = cut ? 1 : 0; P.fresh = true; P.g = 0; P.leaving = false; P.ox = P.oy = 0;
        } else if (C.role !== P.S.role || C.inside !== P.S.inside) {
          // Realigning into another stance: ease across.
          if (!P.ghost) { P.ghost = newPose(m.sk); P.ghostFk = makeFK(); }
          copy(P.ghost, G.out); P.ghostFk.gq.set(G.fk.gq); P.ghostFk.gp.set(G.fk.gp); P.g = 1;
          settle(G, stanceFor(P, m, F, C, x, y, I.face), x, y, I.face); P.fresh = true;
        }
        P.leaving = false;
        P.inn = Math.min(1, P.inn + dt / (settleOf(m.react) || IN));
        // Where a step the game is drawing him through ends.
        let gx = x, gy = y;
        if (p.side === "D" && !F.tape) {
          const ox = p.x - (I.x - sw), oy = p.y - I.y;
          if (m.it.pose.steps) { gx = x + ox - P.ox; gy = y + oy - P.oy; } else { P.ox = ox; P.oy = oy; }
        }
        wait(G, x, y, I.face, clock, P.fresh ? 0 : dt, gx, gy);
        R.known = true; R.moving = false; R.sx = p.x; R.sy = p.y; R.x = x; R.y = y; R.face = I.face; R.mode = ""; R.n = 0; R.gone = R.left = -1;
        R.role = C.role; R.kind = C.kind; R.inside = C.inside;
      } else {
        R.known = false; R.moving = !F.ctx.huddle; R.mode = ""; R.n = 0;
        if (P.state === PRE) {
          P.inn = Math.max(0, P.inn - dt / OUT); P.leaving = true;
          if (P.inn <= 0) P.state = OFF;
          else carry(G, I.x - P.sway, I.y);
        }
      }
      P.w = P.wl = P.wa = P.state === PRE ? ease(P.inn) : 0;
      if (P.w > 0.5) m.layer = "stance";
      if (m.pace) m.pace.veil = P.w >= 1 && !P.leaving;
      return;
    }

    // ---- After the snap.
    if (cut) {
      P.state = DONE; P.w = 0; P.g = 0; P.forced = false;
      if (!live || t > end - 0.3) return;
      const R = rec(p.id);
      if (R.moving || p.jetSnap || I.down || !(mesh || MINE.has(I.why))) return;
      if (R.gone >= 0 && t >= R.gone) return;
      snapSpot(p, s, spot);
      let sx = spot[0], sy = spot[1];
      if (!R.known) {
        const tr = p.trail && p.trail[0];
        if (tr && tr.t < 0.05 && Math.hypot(tr.vx, tr.vy) > 0.8) return;
        if (t < 0.06 && I.speed > 1.2) return;
        // Right at the snap he stood where he is drawn; remember it.
        if (t < 0.06) { sx = I.x - I.vx * t * 0.5; sy = I.y - I.vy * t * 0.5; }
      }
      const C = R.known ? { role: R.role, kind: R.kind, inside: R.inside, offense: p.side === "O" } : classify(p, s, sx, sy, at);
      const face = R.known ? R.face : p.side === "O" ? Math.PI / 2 : -Math.PI / 2;
      let x = R.known ? R.x : sx, y = R.known ? R.y : sy;
      if (!R.known && t < 0.06) { R.known = true; R.sx = R.x = sx; R.sy = R.y = sy; R.face = face; R.role = C.role; R.kind = C.kind; R.inside = C.inside; }
      if (t < 0.06) {
        if (Math.hypot(I.x - x, I.y - y) < 1) { x = I.x - I.vx * t * 0.5; y = I.y - I.vy * t * 0.5; }
      } else if (Math.hypot(I.x - x, I.y - y) > 1 + 8 * t) return;
      const S = stanceFor(P, m, F, C, x, y, face);
      settle(G, S, x, y, face);
      wait(G, x, y, face, mem.seen ? mem.clock : 0, 0);
      const mode = R.mode || modeFor(p, s, S, I, !!F.tape);
      begin(P, m, F, mode);
      P.R = R; P.sway0 = 0; P.fresh = true; P.inn = 1;
      if (t > 0.02) replay(P, m, F, R, I.x, I.y);
      let from = dueOf(P), over = P.fade;
      if (R.left >= 0) { from = R.left; over = R.over; }
      else {
        // Nobody saw him go: guess when he would have been let go.
        const soon = released(G, I, p, G.timed ? t : 1);
        if (soon && G.timed) { from = Math.min(from, G.delay + 0.4); over = 0.25; }
        else if (soon && t > soon + 0.2) { from = Math.min(from, soon + 0.2); over = 0.25; }
        if (P.opens > 0 && fakes(s, p)) { const off = leftFake(s, t); if (off >= 0 && off < from) { from = off; over = 0.25; } }
        if (mesh) { const at = meshFrom(G, s, P); if (t > at) { from = Math.min(from, at); over = 0.25; } }
        if (G.strides && P.brake >= 0) from = Math.min(from, Math.max(G.delay + 0.15, P.brake - 0.15));
      }
      if (t > from) { leave(P, over); P.out = (t - from) / over; }
      if (P.out >= 1) { P.state = DONE; return; }
      step(P, m, F, Math.min(dt || 1 / 60, 1 / 60), true);
    } else if (P.state === PRE) {
      if (!live || t > 0.3 || P.inn < 0.5) {
        // Caught halfway into the stance, or the play never started.
        if (P.inn <= 0) { P.state = DONE; return; }
        P.state = GO; P.out = 1 - P.inn; P.leaving = true; P.rate = 1 / OUT; P.under = false; P.forced = false; P.legsLead = 0; P.R = null;
        launch(G, "cover", 0, 0, false); P.sway0 = P.sway; P.hold = 0; P.fade = OUT; P.carry.on = false; P.lagX = P.lagY = P.laneX = P.laneY = 0; P.rides = false; P.lo = 0; P.lr = 0; P.foe = ""; P.synced = false; P.opens = -1; P.after = 0;
      } else {
        const R = (P.R = rec(p.id));
        R.mode = modeFor(p, s, P.S, I, !!F.tape); R.n = 0; R.gone = R.left = -1;
        begin(P, m, F, R.mode);
        P.sway0 = P.sway; P.inn = 1;
      }
      step(P, m, F, dt, false);
    } else if (P.state === GO) step(P, m, F, dt, false);
    else { P.state = DONE; return; }

    if (P.state !== GO) return;
    // Legs go over a little ahead of the trunk.
    const o = P.out, l = P.legsLead;
    P.w = 1 - ease(clamp((o - l * 0.5) / (1 - l * 0.5), 0, 1));
    P.wa = P.w;
    P.wl = P.lr > 0 ? 1 - ease(clamp(P.lo, 0, 1)) : 1 - ease(clamp(o / (1 - l * 0.5), 0, 1));
    if (P.w > 0.5) m.layer = "stance";
    steer(P, m, F, cut);
  }

  // Leaving a stance before the snap, or moved aside after it: the whole
  // body goes with him.
  function carry(G, x, y) {
    const dx = x - G.x, dy = y - G.y;
    G.x = x; G.y = y; G.x0 += dx; G.y0 += dy;
    for (let i = 0; i < 2; i++) {
      const f = G.feet[i];
      f.x += dx; f.y += dy; f.fx += dx; f.fy += dy; f.tx += dx; f.ty += dy;
      G.pinW[i * 3] += dx; G.pinW[i * 3 + 1] += dy; G.pin0[i * 3] += dx; G.pin0[i * 3 + 1] += dy;
    }
  }

  function step(P, m, F, dt, cut) {
    const G = P.G, I = m.intent, p = m.it.p, s = F.play, q = m.it.pose;
    const stays = 1 - ease(clamp(t / SWAY.goes, 0, 1));
    let x = I.x - P.sway0 * stays, y = I.y, vx = I.vx, vy = I.vy;
    // A detour round the eye camera carries him whole, stride and all.
    // One gone all at once was handed on to whatever moves him next.
    const lane = m.it.lane, lx = lane ? lane[0] : 0, ly = lane ? lane[1] : 0;
    if (lx !== P.laneX || ly !== P.laneY) {
      if (!cut && lane) {
        const dx = lx - P.laneX, dy = ly - P.laneY;
        carry(G, G.x + dx, G.y + dy);
        for (let i = 0; i < 4; i += 2) { P.carry.at[i] += dx; P.carry.at[i + 1] += dy; }
      }
      P.laneX = lx; P.laneY = ly;
    }
    if (!cut) {
      // The game shifts some men without giving them any speed, as when
      // it draws a back in to the quarterback or keeps blockers apart. The
      // body eases after that and the feet step there.
      // A lineman a block is taking over may be yanked toward his man.
      // The body picks that up the same way.
      if (G.timed && !P.under && m.owned > 0 && dt > 0) {
        const ax = vx - G.vx, ay = vy - G.vy, a = Math.hypot(ax, ay), most = 25 * G.k * dt;
        if (a > most) { vx = G.vx + (ax * most) / a; vy = G.vy + (ay * most) / a; }
      }
      const ex = x - (G.x + P.lagX) - vx * dt, ey = y - (G.y + P.lagY) - vy * dt;
      if (Math.hypot(ex, ey) < 0.3 * G.k) { P.lagX += ex; P.lagY += ey; }
      const l = Math.hypot(P.lagX, P.lagY), most = 0.25 * G.k;
      if (l > most) { P.lagX *= most / l; P.lagY *= most / l; }
      const f = damp(0.05, dt), mx = P.lagX * f, my = P.lagY * f;
      P.lagX -= mx; P.lagY -= my;
      if (dt > 0) { vx += mx / dt; vy += my / dt; }
    }
    x -= P.lagX; y -= P.lagY;
    G.strikeTo = strikeOf(m, F, G);
    G.room = roomOf(m, F, G, x, y);
    G.lookTo = clamp(I.look, -1, 1); G.twistTo = clamp(I.chest, -0.6, 0.6) * 0.6;
    G.aim = I.face;
    if (P.foe) contest(P, F, x, y, vy);
    if (G.mode === "fire" && !G.kind && !G.way && s.blocks && !s.runFit) G.kind = blockKind(s, p.id, t);
    G.mark = P.mark; G.led = !!(m.runblock && m.runblock.on);

    if (!cut) {
      const owned = m.owned > 0 && !m.over && m.took ? m.mix : 0;
      if (owned > 0.97 && !m.mask) {
        // Contact has all of him.
        P.state = DONE; P.w = 0;
        if (P.R && !F.tape && P.R.gone < 0) P.R.gone = t;
        return;
      }
      if (owned > 0.5) leave(P, 0.4);
      if (!live) leave(P, 0.25);
      else if (I.down || I.why === "fall" || I.why === "down") leave(P, 0.15);
      else if (I.why === "catch" || I.why === "ball" || I.ball.on) leave(P, 0.18);
      else if (I.why === "mesh" && I.legs) { if (t >= Math.min(dueOf(P), meshFrom(G, s, P))) leave(P, 0.25); }
      else if (!MINE.has(I.why)) leave(P, 0.22);
      else if (m.reach && m.reach.w > 0.05) leave(P, 0.2);
      if (!P.leaving && t > 0.12) {
        const soon = released(G, I, p, t), faking = P.opens > 0 && fakes(s, p);
        if (soon || (faking && leftFake(s, t) >= 0)) leave(P, 0.25);
        else if ((G.mode === "burst" || G.mode === "cover") && I.kind === "block" && !G.leads && !faking && !(G.laid && P.opens > 0 && optionOf(s)) && !(G.strides && G.stalks) && !G.slips && t - (G.timed ? G.delay : 0) < 0.4) {
          switchTo(G, "set"); P.under = false; P.hold = Math.max(P.hold, 0.5); P.legsLead = 0.1;
        }
      }
      if (!P.leaving && G.strides && G.steps > 0) {
        // Breaking, slowing or turning hard, he is locomotion's at once.
        const tt = t - G.delay, off = G.v > 0.5 ? Math.abs(wrap(Math.atan2(G.vy, G.vx) - G.h0)) : 0;
        if (tt > 0.15 && (breaksUnder(m) || (P.brake >= 0 && t > P.brake - 0.15) || (tt > 0.25 && G.acc < -1.5) || (off > 1.1 && G.met < 0.5) || off > 1.5)) leave(P, 0.25);
      }
      // A defender who opens at once, or whom coverage has on its own
      // feet, is handed over as he goes.
      if (!P.leaving && G.timed && G.mode === "cover" && p.side === "D" && G.waitsTo < 0 && t - G.delay > 0.05 && (opened(p, t) || bails(p, t) || (m.coverage && m.coverage.own > 0.5 && t - G.delay > 0.1))) leave(P, P.fade);
      // A runner who hasn't gone yet waits in his stance a moment longer.
      let hold = dueOf(P);
      if (!G.timed) {
        if (G.mode === "burst" && G.v < 0.4 && t < 0.4) { P.still = t; }
        if (G.mode === "burst" && P.still > 0) hold = G.strides ? Math.max(hold, Math.min(0.6, P.still + 0.3)) : Math.max(hold, P.still + 0.08);
      } else if (G.waitsTo >= 0) hold = G.strides ? end - 0.5 : P.opens > 0 ? Math.min(LAST, P.opens - 0.12) : G.checks ? LAST + 0.05 : LAST;
      // Out of his own strides the legs go over in the third step, with
      // the stride underneath long since in time.
      if (G.strides && G.timed && G.waitsTo < 0 && G.steps > 0) hold += LONGER;
      if (!P.leaving && t >= hold) leave(P, P.fade);
      // Through the handover his steps keep time with the stride underneath.
      if (P.leaving && P.synced && G.strides) follow(G, phaseUnder(m), beatUnder(m), dt);
      // Joining a stride from a standstill: carry the feet over onto it.
      // Out of a stride already under way the two are blended.
      if (P.leaving && !P.lr && P.under && P.out === 0 && G.M.arms === "pump" && (P.rides || P.synced || G.steps === 0) && m.wL >= 1 && (I.legs || P.forced) && m.anim && m.anim.started) P.lr = 1 / Math.max(CARRY, 0.8 / P.rate);
      if (P.leaving) {
        if (P.R && !F.tape && P.out === 0) { P.R.left = t; P.R.over = 1 / P.rate; }
        P.out += dt * P.rate;
      }
      // A runner holds his first step a moment for locomotion to set off.
      G.waits = !G.strides && !G.slips && G.mode === "burst" && P.S.kind === "wr" && !P.swapped && !P.leaving && P.under && t - G.delay < 0.16 && (I.legs || I.why === "rise" || !!I.stance);
      if (P.lr > 0) P.lo += dt * Math.max(P.lr, P.rate * 0.8);
    }
    if (P.out >= 1 && (!P.lr || P.lo >= 1)) { P.state = DONE; P.w = P.wl = P.wa = 0; return; }
    if (P.out > 1) P.out = 1;
    // Underneath, locomotion's heading is the one to meet.
    let face = I.face;
    if (P.under && m.anim && m.anim.started && m.legs > 0 && !cut) face = m.anim.heading;
    if (G.strides || G.job || G.laid || G.slips) G.gone = smooth(0, G.strides ? 0.45 : 0.8, P.out);
    // (drive() takes a step of no time as a fresh start and jumps to its
    // goals. A get-off already under way holds where it is.)
    if (dt > 0 || cut || scrub || P.fresh || s.physics !== 2 || t !== G.t) drive(G, x, y, vx, vy, face, t, dt);
    if (P.R && !F.tape && !cut) record(P.R, G);
  }

  // Gets locomotion going under the get-off, so the handover meets a
  // stride already under way.
  function steer(P, m, F, cut) {
    const I = m.intent, q = m.it.pose;
    if (!P.under || !m.anim) return;
    const free = !I.partner && !q.engaged;
    const can = free && (I.why === "rise" || I.why === "rush" || !!I.stance);
    if (I.legs) { if (!P.leaving && !cut) I.fade = 0.01; P.forced = false; return; }
    if (can && (!P.leaving || P.forced)) {
      I.legs = true; I.source = "locomotion"; I.over = "";
      if (!P.leaving) I.fade = 0.01;
      P.forced = true;
    } else P.forced = false;
  }

  function loco(m, inp, F, dt) {
    const P = men.get(m.id);
    if (P && P.rel && P.rel.on && P.rel.w > 0 && inp.gait) inp.gait.arms = Math.min(inp.gait.arms, 1 - P.rel.w);
    if (P && P.pocket > 0 && P.m === m) {
      // His hips open the way he goes ahead of his chest, so he runs to
      // the ball and doesn't shuffle there.
      const v = Math.hypot(inp.vx, inp.vy) / P.G.k;
      if (v > 0.05) inp.face += clamp(wrap(Math.atan2(inp.vy, inp.vx) - inp.face), -0.9, 0.9) * smooth(0.05, 0.5, v) * (m.intent.why === "mesh" ? 1 : ease(P.pocket));
    }
    if (!P || P.state !== GO || P.m !== m || !P.under) return;
    const a = m.anim, G = P.G, S = P.S;
    // Out of a cut at the snap, start from a stance too.
    if (!a.started && Math.hypot(inp.vx, inp.vy) / G.k < 0.5) inp.flags |= S.low ? FLAG.STANCE_LOW : FLAG.STANCE_WR;
    // While he waits to go, the stance underneath waits too.
    else if (G.strides && G.waitsTo >= 0 && a.state === "idle") inp.flags |= FLAG.STANCE_WR;
    if (G.mode === "rush") inp.sink = Math.max(inp.sink, 0.08 * (1 - smooth(0.5, 1, t)));
  }

  function run(m, F, dt) {
    const P = men.get(m.id);
    if (!P || P.state !== GO || P.m !== m || !P.under) return;
    const G = P.G;
    if (G.strides) {
      // The stride underneath is brought into step with his own.
      if (!P.leaving && G.steps > 0 && t > dueOf(P) - 0.2) P.synced = keepStep(m, phaseOf(G), t > dueOf(P) - 0.1, G.timed && !P.synced ? G.v : 0) || P.synced;
      return;
    }
    if (P.swapped || P.leaving || G.M.arms !== "pump") return;
    // Lead with the same foot as the stance.
    const lead = sepOf(G), first = G.first >= 0 ? G.first : Math.abs(lead) > 0.08 * P.B.u ? (lead < 0 ? 0 : 1) : -1;
    const ride = G.mode === "burst" && G.steps === 0 && t < 0.3 && P.S.kind === "wr" && !G.slips;
    const k = matchStart(m, lead, first, ride);
    if (!k) return;
    P.swapped = true;
    if (k === true) return;
    if (G.steps === 0 && k.first >= 0) G.want = k.first;
    // A runner bursting out rides the start locomotion has for it, when
    // that start leads with the same foot.
    if (ride && (Math.abs(lead) < 0.15 * P.B.u || lead * k.lead > 0)) { P.rides = true; leave(P, Math.max(P.fade, 0.34)); P.legsLead = 0.3; }
  }

  function base(m, F, dt) {
    const P = men.get(m.id);
    if (!P || P.m !== m) return;
    const own = (P.state === PRE || P.state === GO) && P.w + P.wl > 0;
    if (own) lay(P, m, dt);
    if (P.rel && P.rel.on) drawRelease(P.rel, m, F, t, dt, own && P.G.pressed ? P.w : 0, m.release);
  }
  function lay(P, m, dt) {
    const G = P.G;
    draw(G, m.frame, dt, P.fresh);
    P.fresh = false;
    if (P.g > 0) {
      mixOver(P.B, G.out, G.fk, P.ghost, P.ghostFk, ease(P.g));
      P.g = Math.max(0, P.g - dt / 0.3);
    }
    let carry = null;
    if (P.state === GO && P.lr > 0) {
      const C = P.carry;
      if (!C.on) carryFrom(C, m.sk, G.fk, m.fk, m.frame, G.out.c[0], G.out.c[1], P.synced && G.strides);
      C.floor = G.timed;
      carry = carryOn(C, m.sk, m.fk, m.base, m.frame, 1 - clamp(P.lo, 0, 1), dt, P.B.u, G.fk, 1 / Math.max(P.lr, P.rate * 0.8), (P.w + P.wl) / 2);
    }
    mixOver(P.B, m.base, m.fk, G.out, G.fk, P.w, P.wl, P.wa, carry, P.state === GO ? P.held : null);
  }

  return { frame, intent, loco, run, base };
}
