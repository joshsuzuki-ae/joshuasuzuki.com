// A blocker in pass protection with nobody on him: sat down in his set,
// hands up and ready, eyes and feet on whoever might come. He mirrors the
// man in front of him, reaches to meet one who closes, and puts a hand
// into one who passes within reach.
//
//   const S = createSet({ build, seed, enter, deal });
//   S.step({ x, y, vx, vy, yaw, foes, around });   // one 1/60 s step
//
// foes: [{ id, x, y, vx, vy, kind, P }] with kind "own" (the man coming at
//   him), "free" (a loose rusher), "held" (one a teammate has) or "near"
//   (any other defender). P is his drawn body where contact has it; with
//   `pass` he has just got by and is watched without being hit.
// around: [{ span, feet, gain }] bodies he keeps out of.
import { Pose, SIDES, tipped, handFrame, finish, upOf } from "../rig.js";
import { GIRTH } from "../body.js";
import { setTrunk, setLeg, setArm, lookFrame } from "../poser.js";
import { add, sub, mul, madd, len, mix, norm, clamp, lerp, sat, smooth, wrap, dir, rng, hash, reject, clampLen, slerp } from "../math.js";
import { DT, UP, osc as fol, drive as to, onTrunk, trunkAngle } from "../approaches/ik/common.js";
import { spanOf, shove } from "../space.js";
import { createSteps } from "./steps.js";
import { BLOCK } from "./styles.js";
import { hypot2 } from "../../../../js/gameday/hypot.js";

const folV = (p = [0, 0, 0]) => p.map(fol);
const toV = (o, g, w) => [to(o[0], g[0], w), to(o[1], g[1], w), to(o[2], g[2], w)];
const setV = (o, g) => { for (let i = 0; i < 3; i++) { o[i].x = g[i]; o[i].v = 0; } };
const left = (yaw) => dir(yaw + Math.PI / 2);

const WEIGHT = { own: 3, free: 2.4, held: 1, near: 0.7 };
const RANGE = { own: 10, free: 7, held: 4, near: 6 };
// How he waits. out, up, wide: where his palms ride from between his
// shoulders. scan: seconds on one man. jab: how often he feints a punch.
const SETS = [
  { name: "patient", out: 0.36, up: -0.1, wide: 0.17, hip: 0, lean: 0, scan: 1.0, jab: 0.3, bounce: 0.008 },
  { name: "eager", out: 0.42, up: -0.05, wide: 0.15, hip: 0.01, lean: 0.05, scan: 0.7, jab: 0.7, bounce: 0.014 },
  { name: "low", out: 0.35, up: -0.13, wide: 0.2, hip: -0.04, lean: 0.06, scan: 0.9, jab: 0.4, bounce: 0.008 },
  { name: "busy", out: 0.38, up: -0.08, wide: 0.19, hip: 0.02, lean: -0.03, scan: 0.55, jab: 0.6, bounce: 0.016 },
];
const STYLES = Object.values(BLOCK);

// A slow wander in -1..1.
function wander(R, hz) {
  const a = hz * (0.8 + R() * 0.4) * 6.28, b = a * 1.73, p = R() * 6.28, q = R() * 6.28;
  return (t) => 0.65 * Math.sin(t * a + p) + 0.35 * Math.sin(t * b + q);
}

export function createSet({ build = "lineman", seed = 1, enter = null, deal = null, from = null } = {}) {
  const R = rng(hash(`set|${seed}`)), rr = (a, b) => a + (b - a) * R();
  const P = new Pose(build), k = P.k, G = GIRTH[P.build];
  const n = deal ? deal.n + deal.o : Math.floor(R() * 16);
  const H = SETS[n % SETS.length], st = STYLES[(n * 3 + (n >> 2)) % STYLES.length];
  const steps = createSteps(P, R, { width: 0.24 + st.wide * 0.5 + rr(-0.01, 0.02), stagger: 0.07 + rr(0, 0.06), lead: R() < 0.5 ? 1 : -1, dur: 0.24, lift: 0.065, crisp: true, rest: 0.7, splay: 0.2 + rr(0, 0.1), roam: true });
  const W = { sway: wander(R, 0.5), bob: wander(R, 0.7), turn: wander(R, 0.4), nod: wander(R, 0.6) };
  const hz = rr(2.2, 3) * 6.28, ph = rr(0, 6.28), asym = rr(-0.04, 0.04), first0 = R() < 0.5 ? 1 : -1;
  const C = { x: fol(), y: fol(), vx: fol(), vy: fol(), yaw: fol(), twist: fol(), look: fol(), nod: fol(), lf: fol(), ll: fol(), hip: fol(), lean: fol(), ready: fol(), meet: fol(), hit: fol(), one: fol(), aim: fol(), load: fol(), drop: fol(), bob: fol(), wide: fol(1), pace: fol(), jam: fol() };
  const hands = SIDES.map(() => ({ at: folV(), jab: -1, next: rr(0.2, 1.4), use: fol(), a: wander(R, 1.1), b: wander(R, 0.9), pole: null, q: null, goal: [0, 0, 0], n: [1, 0, 0] }));
  const shade = fol();
  let t = 0, first = true, foe = null, foeFor = 0, scan = 0, scanT = rr(0.1, 0.6), scans = 0, span = null;
  let hit = null, cool = rr(0.1, 0.3), lastHit = null;

  function score(o, I, f) {
    const dx = o.x - I.x, dy = o.y - I.y, d = hypot2(dx, dy) || 1e-3, range = RANGE[o.kind];
    if (d > range) return 0;
    const front = (dx * f[0] + dy * f[1]) / d;
    if (front < -0.4 && o.kind !== "free" && o.kind !== "own") return 0;
    const closing = -((o.vx - I.vx) * dx + (o.vy - I.vy) * dy) / d;
    // One standing about out there is less pressing.
    const idle = o.kind === "free" && d > 3 ? lerp(0.45, 1, sat(hypot2(o.vx, o.vy) / 2.5)) : 1;
    return idle * WEIGHT[o.kind] * (1.2 - d / range) * (0.5 + 0.5 * sat(front + 0.5)) * (1 + 0.1 * clamp(closing, -2, 5));
  }
  function choose(I) {
    foeFor += DT;
    const f = dir(I.yaw);
    let best = null, bs = 0, cur = null, cs = 0, alt = null, as = 0;
    for (const o of I.foes) {
      const s = score(o, I, f);
      if (s <= 0) continue;
      if (s > bs) { bs = s; best = o; }
      if (o.id === foe) { cur = o; cs = s; } else if (s > as) { as = s; alt = o; }
    }
    let pick = best;
    // He stays on one man a while, then checks on another.
    if (cur) {
      const urgent = best !== cur && (best.kind === "own" || best.kind === "free") && bs > cs * 1.2;
      if (!urgent && (foeFor < H.scan || bs < cs * 1.4)) pick = cur;
      if (!urgent && alt && foeFor > H.scan * 1.8 && cur.kind !== "own" && (cur.kind !== "free" || hypot2(cur.x - I.x, cur.y - I.y) > 3.5)) pick = alt;
    }
    if (hit && hit.t < hit.len) pick = I.foes.find((o) => o.id === hit.id) || pick;
    const id = pick ? pick.id : null;
    if (id !== foe) { foe = id; foeFor = 0; if (pick && (pick.kind === "own" || pick.kind === "free")) steps.kick(2); }
    return pick;
  }

  // The spot he is given may jump or be held for a few steps; he follows
  // it no more abruptly than a body can.
  const G0 = { x: 0, y: 0, vx: 0, vy: 0 };
  function follow(I) {
    if (first) { G0.x = I.x; G0.y = I.y; G0.vx = I.vx; G0.vy = I.vy; return; }
    const ex = I.x - (G0.x + G0.vx * DT), ey = I.y - (G0.y + G0.vy * DT), e = hypot2(ex, ey);
    const pull = clampLen([ex * 9, ey * 9, 0], 3 + e * 4);
    const dv = clampLen([I.vx + pull[0] - G0.vx, I.vy + pull[1] - G0.vy, 0], 0.55 + 6 * sat((e - 0.3) / 0.5));
    G0.vx += dv[0]; G0.vy += dv[1];
    G0.x += G0.vx * DT; G0.y += G0.vy * DT;
  }

  function step(given) {
    follow(given);
    const I = { x: G0.x, y: G0.y, vx: G0.vx, vy: G0.vy, yaw: given.yaw, foes: given.foes, around: given.around };
    if (first) { C.vx.x = I.vx; C.vy.x = I.vy; }
    const vx = to(C.vx, I.vx, 14), vy = to(C.vy, I.vy, 14), sp = hypot2(vx, vy);
    const o = choose(I);
    let yaw = I.yaw, d = 99, closing = 0, across = 0;
    if (o) {
      const dx = o.x - I.x, dy = o.y - I.y;
      d = hypot2(dx, dy) || 1e-3;
      closing = -((o.vx - vx) * dx + (o.vy - vy) * dy) / d;
      const l0 = left(I.yaw);
      across = (o.vx - vx) * l0[0] + (o.vy - vy) * l0[1];
      const b = wrap(Math.atan2(dy, dx) - I.yaw), big = o.kind === "own" || o.kind === "free";
      // Square to a loose man beside him; half turned to one further off.
      const close = big ? sat((2.6 - d) / 1.2) : 0, most = big ? 0.8 + 0.3 * close : 0.5;
      yaw += clamp(b * (big ? 0.7 + 0.2 * close : 0.45) * sat((6 - d) / 3), -most, most);
    }
    if (first) C.yaw.x = from ? yaw + clamp(wrap(from.yaw - yaw), -1.2, 1.2) : yaw;
    C.yaw.x = yaw + wrap(C.yaw.x - yaw);
    to(C.yaw, yaw, 9);
    C.yaw.v = clamp(C.yaw.v, -5, 5);
    const face = C.yaw.x, f = dir(face), l = left(face);
    const rel = o ? wrap(Math.atan2(o.y - I.y, o.x - I.x) - face) : 0;
    const threat = !o ? 0 : o.kind === "own" || o.kind === "free" ? 1 : o.kind === "held" ? 0.6 : 0.45;
    const near = o ? sat((5.5 - d) / 3.5) * threat : 0;
    const soon = d - Math.max(0, closing) * 0.3;
    const meetG = o && o.kind !== "held" ? sat((2.8 - soon) / 1.4) * (o.kind === "near" ? 0.5 : 0.45 + 0.55 * sat(closing / 2.5)) * sat(1.6 - Math.abs(rel)) : 0;
    if (first) { C.ready.x = near; C.meet.x = meetG; }
    const meet = sat(to(C.meet, meetG, 14)), ready = sat(to(C.ready, near, 10));

    // A man who comes within reach gets hit.
    cool -= DT;
    let tgt = hit ? I.foes.find((q) => q.id === hit.id) : null;
    if (!hit && cool <= 0) {
      let bd = 1.5;
      for (const q of I.foes) {
        if (q.kind === "near" || (q.pass && t < 1)) continue;
        const dx = q.x - I.x, dy = q.y - I.y, e = hypot2(dx, dy), b = wrap(Math.atan2(dy, dx) - face);
        // A man somebody else has is helped on from close by and in front.
        const held = q.kind === "held", far = held ? e + 0.15 : e;
        if (far < bd && Math.abs(b) < (held ? 1.3 : 1.6)) { bd = far; tgt = q; }
      }
      if (tgt) {
        const b = wrap(Math.atan2(tgt.y - I.y, tgt.x - I.x) - face);
        hit = { id: tgt.id, t: 0, len: tgt.kind === "held" ? rr(0.6, 1.1) : rr(0.8, 1.4), side: Math.abs(b) < 0.75 ? 0 : Math.sign(b), rel: b, x: 0, y: 0 };
        C.lean.v += 1.2; C.bob.v -= 0.3; steps.kick(2, tgt.id !== lastHit); lastHit = tgt.id;
      }
    }
    let on = false;
    if (hit) {
      hit.t += DT;
      if (tgt && hit.t < hit.len) {
        const dx = tgt.x - I.x, dy = tgt.y - I.y, e = hypot2(dx, dy) || 1e-3, b = wrap(Math.atan2(dy, dx) - face);
        if (e < (tgt.kind === "held" ? 1.6 : 1.75) && (Math.abs(b) < 1.9 || (e < 0.5 && hit.t > DT))) {
          on = true;
          // He stays on a loose man for as long as that one stays close.
          if (tgt.kind !== "held" && e < 1.4 && hit.t > hit.len - 0.1 && hit.t < 3) hit.len = hit.t + 0.4;
          // Bodies this close give no steady bearing.
          const aimAt = face + b;
          hit.way = hit.way === undefined ? aimAt : hit.way + clamp(wrap(aimAt - hit.way), -0.06, 0.06) * sat((e - 0.3) / 0.4);
          hit.rel = wrap(hit.way - face);
          const w = dir(hit.way); hit.x = w[0]; hit.y = w[1];
        } else hit.len = hit.t;
      } else if (!tgt) hit.len = Math.min(hit.len, hit.t);
      if (hit.t > hit.len + 0.3) { cool = tgt && tgt.kind !== "held" ? rr(0.15, 0.35) : rr(0.35, 0.9); hit = null; }
    }
    const hw = sat(to(C.hit, on ? 1 : 0, on ? 22 : 10)), one = to(C.one, hit ? hit.side : 0, 14);
    // How little room is left between him and the man he hits.
    const gapTo = on ? hypot2(tgt.x - I.x, tgt.y - I.y) : 9, jam = sat(to(C.jam, sat((1.25 - gapTo) / 0.5), 10));

    // Where he stands: out of other bodies, shading toward his man.
    let px = 0, py = 0;
    if (span) for (const q of I.around) {
      const v = shove(span, q.span, -C.x.x, -C.y.x, 0.06);
      if (v) { px += v[0] * q.gain; py += v[1] * q.gain; }
    }
    const give = clampLen([px, py, 0], 0.45);
    const sh = to(shade, (o ? clamp((Math.sin(rel) * Math.min(d, 3) * 0.08 + across * 0.06) * (0.4 + threat), -0.14, 0.14) : 0) + W.sway(t) * 0.07 * st.shift, 7);
    let want = madd(mul(l, sh), f, 0.04 * meet + W.bob(t) * 0.025);
    if (hit) {
      // He steps in to reach a man, and holds off one who is already on him.
      const into = (on ? clamp(gapTo - 1.0, -0.15, 0.12) : 0) * hw;
      want = [want[0] + hit.x * into, want[1] + hit.y * into, 0];
    }
    want = add(want, give);
    if (first && from) {
      const back = Math.sin(0.46) * 0.12 * k, g = clampLen([from.p[1][0] + f[0] * back - I.x, from.p[1][1] + f[1] * back - I.y, 0], 0.5);
      C.x.x = g[0]; C.y.x = g[1];
    }
    // He shifts his weight about his spot no faster than his feet can follow.
    const x0 = C.x.x, y0 = C.y.x;
    to(C.x, want[0], 10); to(C.y, want[1], 10);
    const mv = clampLen([C.x.x - x0, C.y.x - y0, 0], 2.2 * DT);
    C.x.x = x0 + mv[0]; C.y.x = y0 + mv[1]; C.x.v = mv[0] / DT; C.y.v = mv[1] / DT;
    const x = I.x + C.x.x, y = I.y + C.y.x;

    // Trunk.
    const vf = vx * f[0] + vy * f[1], vl = vx * l[0] + vy * l[1];
    const lf = to(C.lf, clamp(vf * 0.04, -0.1, 0.12), 8), ll = to(C.ll, clamp(vl * 0.04, -0.13, 0.13), 8);
    const pace = to(C.pace, sat((sp - 2.5) / 2.5), 6);
    scanT -= DT;
    if (scanT <= 0) {
      scans++; scanT = H.scan * rr(0.6, 1.3);
      scan = (scans % 2 ? 1 : -1) * first0 * rr(0.5, 1.0) * (scans % 4 === 0 ? 0.15 : 1);
    }
    const lookG = o ? clamp(rel, -1.2, 1.2) : scan;
    if (first) { C.look.x = lookG; C.aim.x = lookG; C.twist.x = lookG * 0.4; }
    const look = to(C.look, lookG + W.turn(t) * 0.06, 16);
    const aim = to(C.aim, clamp(rel, -1, 1), 10);
    const twist = to(C.twist, clamp(look * 0.4 + (hit ? clamp(hit.rel, -1, 1) * 0.3 * hw : 0) + one * 0.2 * hw, -0.65, 0.65), 10);
    const load = to(C.load, steps.load, 14);
    const bounce = Math.sin(t * hz + ph) * H.bounce * (1 - sat(sp / 2));
    to(C.bob, 0, 16, 0.6);
    const leanG = 0.44 + H.lean + st.lean * 0.5 + lf + 0.03 * ready + 0.05 * hw - 0.16 * jam + W.bob(t + 3) * 0.03;
    const hipG = 0.86 + H.hip + st.hip * 0.6 - 0.03 * ready + 0.03 * jam + 0.04 * pace;
    if (first) { C.lean.x = leanG; C.hip.x = hipG; }
    const pitch = clamp(to(C.lean, leanG, 12, 0.8), 0.25, 0.65);
    const roll = clamp(ll + sh * 0.6 + load * 0.05 + one * 0.08 * hw, -0.2, 0.2);
    const hz0 = (to(C.hip, hipG, 10) + bounce + C.bob.x) * k;
    const pos = [x + l[0] * load * 0.02 - f[0] * Math.sin(pitch) * 0.12 * k, y + l[1] * load * 0.02 - f[1] * Math.sin(pitch) * 0.12 * k, hz0];
    const hip = tipped(face, pitch * 1.05, roll * 0.4, twist * 0.35), chest = tipped(face, pitch * 0.8, roll, twist);
    const nod = to(C.nod, -0.06 - 0.05 * ready + 0.06 * jam + W.nod(t) * 0.04, 10);
    const head = lookFrame(chest, dir(face + look, nod), 1.1, mix(upOf(chest), UP, 0.7));
    const cf = dir(face + twist), cl = left(face + twist);
    const g = { pos, hip, chest, head, yaw: face, reach: 0.5, shrug: 0.1, hands: SIDES.map((S) => ({ at: madd(madd(madd(pos, cf, 0.7), cl, 0.2 * S.sg), UP, 0.45) })) };
    setTrunk(P, g);
    span = spanOf(P);

    // Feet.
    if (first) steps.init(from || enter, pos, face);
    const others = [];
    for (const q of I.around) if (q.feet && Math.abs(q.span.a[0] - x) < 2 && Math.abs(q.span.a[1] - y) < 2) for (const p of q.feet) others.push([p[0], p[1], 0.32]);
    const vel = clampLen([I.vx + C.x.v, I.vy + C.y.v, 0], 7);
    const wide = to(C.wide, lerp(1.05, 0.85, sat(sp / 4)), 6);
    g.feet = steps.update(pos, vel, face, { back: 0.04 + 0.05 * sat(vf * 0.4), wide, heel: 0.04, others, free: sp > 1.5, drag: 0.85, tempo: st.tempo * (1 - 0.1 * ready) });
    if (steps.landed >= 0) C.bob.v = Math.max(-0.6, C.bob.v - 0.3);
    let drop = 0;
    for (const S of SIDES) {
      const ft = g.feet[S.i], h = P.p[S.leg.a];
      const out = clamp(((ft.at[0] - h[0]) * l[0] + (ft.at[1] - h[1]) * l[1]) * S.sg, -0.1, 0.5);
      ft.pole = norm(add(madd(f, l, (0.3 + out * 0.8) * S.sg), [0, 0, 0.15]));
      const max = (S.leg.lu + S.leg.ll) * k * 0.95, hd = Math.min(max * 0.97, hypot2(ft.at[0] - h[0], ft.at[1] - h[1]));
      drop = Math.max(drop, h[2] - ft.at[2] - Math.sqrt(max * max - hd * hd));
    }
    g.pos = [pos[0], pos[1], pos[2] - Math.max(0, to(C.drop, Math.min(drop, 0.1), 20))];
    setTrunk(P, g);
    for (const S of SIDES) { setLeg(P, S, g.feet[S.i]); P.planted[S.i] = g.feet[S.i].planted; }

    // Hands.
    const A = P.p[SIDES[0].arm.a], B = P.p[SIDES[1].arm.a], mid = mix(A, B, 0.5);
    const af = dir(face + lerp(twist, aim, 0.6)), al = [-af[1], af[0], 0];
    for (const S of SIDES) {
      const h = hands[S.i], sg = S.sg, so = P.p[S.arm.a], lat = mul(cl, sg);
      const reach = (S.arm.lu + S.arm.ll) * k * 0.96 + 0.05;
      h.next -= DT;
      if (h.jab < 0 && h.next <= 0) {
        h.next = rr(0.6, 1.8) / (0.6 + H.jab);
        if (!hit && R() < H.jab + 0.3 * ready) { h.jab = 0; C.twist.v -= sg * 1.5; if (R() < 0.3 && hands[S.i ^ 1].jab < 0) hands[S.i ^ 1].jab = 0; }
      }
      let jab = 0;
      if (h.jab >= 0) {
        h.jab += DT / 0.45;
        jab = h.jab < 0.3 ? smooth(h.jab / 0.3) : 1 - smooth((h.jab - 0.3) / 0.7);
        if (h.jab >= 1) h.jab = -1;
      }
      const na = h.a(t), nb = h.b(t);
      const out = (H.out - 0.03 + 0.05 * ready + 0.16 * jab + na * 0.03 + sg * asym - 0.04 * pace) * k + (G.front - 0.3) * 0.5;
      const up = (H.up - 0.03 + 0.04 * ready + 0.03 * jab + nb * 0.025 - bounce - 0.06 * pace) * k;
      const wd = (H.wide + 0.015 * ready - 0.02 * jab + na * 0.012) * k;
      let at = [mid[0] + cf[0] * out + lat[0] * wd, mid[1] + cf[1] * out + lat[1] * wd, mid[2] + up];
      let fw = cf;
      if (meet > 0.005) {
        const r = 0.56 * k, w2 = 0.14 * k * sg;
        at = mix(at, [mid[0] + af[0] * r + al[0] * w2, mid[1] + af[1] * r + al[1] * w2, mid[2] - 0.04 * k], meet * 0.8);
        fw = norm(mix(cf, af, meet * 0.8), cf);
      }
      const using = on && (hit.side === 0 || hit.side === sg);
      if (using) {
        const pump = Math.max(0, Math.sin(hit.t * 9 + S.i * 2)) * 0.07 * k * sat((hit.t - 0.3) / 0.2);
        let goal, nn;
        const toward = [hit.x, hit.y, 0];
        if (tgt.P) {
          const ang = trunkAngle(tgt.P, [-hit.x, -hit.y, 0]);
          const e = onTrunk(tgt.P, 1.6, ang - sg * 0.35, 0.03);
          goal = e.p; nn = e.n;
        } else {
          goal = [tgt.x - hit.x * 0.25 - hit.y * 0.12 * sg, tgt.y - hit.y * 0.25 + hit.x * 0.12 * sg, 1.36 * k]; nn = mul(toward, -1);
        }
        // Kept in front of the shoulder and on its own side.
        const r = sub(madd(goal, toward, -pump), so);
        const rf = Math.max(0.22 * k, r[0] * cf[0] + r[1] * cf[1]), rl = clamp(r[0] * lat[0] + r[1] * lat[1], -0.3 * k, 0.4 * k), ru = clamp(r[2], -0.15 * k, 0.2 * k);
        goal = sub(add(so, clampLen([cf[0] * rf + lat[0] * rl, cf[1] * rf + lat[1] * rl, ru], reach)), mid);
        h.goal = h.use.x > 0.02 ? add(h.goal, clampLen(sub(goal, h.goal), 0.08)) : goal; h.n = nn;
      }
      const use = sat(to(h.use, using ? 1 : 0, using ? 24 : 12));
      let nrm = norm(madd(fw, lat, -0.25)), fd = norm(madd(madd(UP, fw, 0.5), lat, -0.2));
      const pole = norm(madd(madd([0, 0, -1], lat, 0.35 + st.flare * 0.5), fw, -0.3));
      if (use > 0.005) {
        at = mix(at, add(mid, h.goal), use);
        nrm = norm(mix(nrm, norm(madd(mul(h.n, -1), fw, 0.3)), use), nrm);
      }
      fd = norm(reject(fd, nrm), UP);
      // Carried with his shoulders, so that moving does not drag them.
      const dx = at[0] - mid[0], dy = at[1] - mid[1], loc = [dx * f[0] + dy * f[1], dx * l[0] + dy * l[1], at[2] - mid[2]];
      if (first) setV(h.at, loc);
      const c0 = [h.at[0].x, h.at[1].x, h.at[2].x], v0 = [h.at[0].v, h.at[1].v, h.at[2].v];
      let c = toV(h.at, loc, 30);
      // No faster, and no more abruptly, than a hand goes.
      const hv = add(v0, clampLen(sub(clampLen(mul(sub(c, c0), 60), 6), v0), 1.6));
      c = madd(c0, hv, DT);
      for (let i = 0; i < 3; i++) { h.at[i].x = c[i]; h.at[i].v = hv[i]; }
      at = [mid[0] + f[0] * c[0] + l[0] * c[1], mid[1] + f[1] * c[0] + l[1] * c[1], mid[2] + c[2]];
      let arm = sub(at, so);
      const ln = len(arm);
      if (ln > reach) arm = mul(arm, reach / ln);
      else if (ln < 0.3 * k) arm = mul(norm(madd(arm, cf, (0.3 * k - ln) * 1.5 + 0.02), cf), 0.3 * k);
      at = add(so, arm);
      const ax = norm(arm);
      let pl = norm(reject(pole, ax), lat);
      if (h.pole) { const was = norm(reject(h.pole, ax), pl); pl = norm(add(was, clampLen(sub(pl, was), 0.12)), pl); }
      h.pole = pl;
      const q = handFrame(S, fd, nrm);
      h.q = h.q ? slerp(h.q, q, 0.35) : q;
      setArm(P, S, { at, q: h.q, pole: pl, soft: 0.05 });
      P.curl[S.i] = 0.25 + 0.25 * use;
    }
    finish(P);
    first = false; t += DT;
    return P;
  }
  return { step, pose: P, style: H.name, get span() { return span; }, get foe() { return foe; }, get hitting() { return hit && hit.t < hit.len ? hit.id : null; }, feet: () => steps.spots() };
}
