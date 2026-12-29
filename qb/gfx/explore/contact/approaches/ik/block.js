// An engaged block: a shared struggle drives two trunks, hands work on the
// other man's chest and arms, and feet step to keep driving.
import { SIDES, tipped, handFrame, finish } from "../../rig.js";
import { GIRTH, capsules, pushOut } from "../../body.js";
import { setTrunk, setLeg, setArm, lookFrame } from "../../poser.js";
import { add, sub, mul, madd, dot, mix, norm, clamp, lerp, smooth, ramp, wrap, lerpA, dir, rng, reject, sat, clampLen } from "../../math.js";
import { DT, UP, osc, drive, oscV, driveV, axes, comb, onTrunk, separate, clearLimb, limbR, createFeet, reachDrop, isCore, mixHand } from "./common.js";

export function blockPair(spec, poses) {
  const R = rng(spec.seed ^ 0x51ab);
  const lead = R() < 0.5 ? 1 : -1;
  const mass = [poses[0].mass, poses[1].mass], share = mass[1] / (mass[0] + mass[1]);
  const big = (GIRTH[poses[0].build].front * poses[0].k + GIRTH[poses[1].build].front * poses[1].k);

  const men = poses.map((P, k) => ({
    P, k, feet: createFeet(P, { width: P.build === "lineman" ? 0.29 : 0.26, stagger: 0.14, back: 0.14, lead, dur: 0.22, lift: 0.115, thresh: 0.14 }),
    pitch: osc(0.7), roll: osc(), twist: osc(), rise: osc(), drop: osc(),
    hands: [0, 1].map(() => ({ h: osc(1.5), a: osc(0.6), flare: osc(0.4), away: osc(0.0), up: osc(0), goal: { h: 0, a: 0, out: 0 }, move: null })),
    yaw: osc(), next: 0.25 + 0.2 * k, r: limbR(P, SIDES[0]), aside: oscV(),
  }));
  // Shared momentum: along the axis (+ toward B), across it, and twist of the pair.
  const surge = osc(), sway = osc(), torque = osc();
  const intent = { surge: 0, sway: 0, torque: 0, next: 0.3 };
  const axis = osc(), mid = oscV(), gapS = osc(), along = osc();
  let t = 0, out = null, ot = 0, shedSide = 1, first = true;
  const evel = oscV();
  const entry = spec.enter ? spec.enter.map((p) => p.root.slice()) : null;

  // A's left hand meets B's right hand.
  const lane = (k, i) => (k === 0 ? i : 1 - i);
  const lanes = [R() < 0.5 ? 0 : 1, 0];
  lanes[1] = R() < 0.6 ? 1 - lanes[0] : lanes[0];
  const arrange = (ln) => {
    for (const m of men) {
      const g = m.hands[lane(m.k, ln)].goal;
      g.out = m.k === lanes[ln] ? 0 : 1; g.h = (R() - 0.5) * 0.06; g.a = (R() - 0.5) * 0.06;
    }
  };
  arrange(0); arrange(1);
  for (const m of men) for (const h of m.hands) { h.h.x = h.goal.h; h.a.x = h.goal.a; h.flare.x = h.goal.out; h.away.x = 0.12; }
  surge.x = -0.06; surge.v = 1.3;

  function think() {
    if (t >= intent.next) {
      intent.next = t + 0.35 + R() * 0.55;
      // Who wins this beat leans on the travel the simulation shows.
      const winner = R() < clamp(0.5 + along.x * 0.35, 0.15, 0.85) ? 0 : 1, s = winner === 0 ? 1 : -1;
      const big1 = 0.09 + R() * 0.1;
      intent.surge = s * big1; intent.sway = (R() - 0.5) * 0.26; intent.torque = (R() - 0.5) * 0.6;
      surge.v += s * (0.5 + R() * 0.6);
      const w = men[winner], l = men[1 - winner];
      w.rise.v -= 0.5; l.rise.v += 0.8; l.pitch.v -= 3.5; w.pitch.v += 2;
      w.twist.v += (R() - 0.5) * 5; l.twist.v += (R() - 0.5) * 4;
      // One hand strikes again with the surge.
      const j = R() < 0.5 ? 0 : 1;
      if (!w.hands[0].move && !w.hands[1].move) w.hands[j].move = { type: "punch", t: 0, d: 0.28 };
    }
    for (const m of men) if (t >= m.next) {
      m.next = t + 0.3 + R() * 0.3;
      const i = R() < 0.5 ? 0 : 1, h = m.hands[i], ln = lane(m.k, i), r = R();
      if (h.move || m.hands[1 - i].move) continue;
      const type = r < 0.45 ? "punch" : lanes[ln] === m.k ? (r < 0.75 ? "punch" : "chop") : (r < 0.8 ? "swim" : "club");
      h.move = { type, t: 0, d: type === "punch" ? 0.28 : 0.45, ln, swaps: type !== "punch", was: lanes[ln] !== m.k };
      const o = men[1 - m.k].hands[1 - i];
      if (type !== "punch" && !o.move) o.move = { type: "slip", t: 0, d: 0.45, was: lanes[ln] === m.k };
      else if (type !== "punch") h.move = { type: "punch", t: 0, d: 0.28 };
      m.twist.v += -SIDES[i].sg * 3.5;
    }
  }

  const api = {
    poses, holdOut: 0.3, holdFor: { shed: 0.75 }, blendOut: 0.4, blendIn: 0.3, enterAt: entry,
    step(A, Bm, outcome) {
      if (outcome && !out) {
        out = outcome;
        const L = dir(axis.x + Math.PI / 2), sd = Bm.vx * L[0] + Bm.vy * L[1];
        shedSide = Math.abs(sd) > 0.2 ? Math.sign(sd) : -lead;
        if (out === "shed") { const w = men[1]; w.twist.v += shedSide * 2; men[0].pitch.v += 3; }
      }
      const dx = Bm.x - A.x, dy = Bm.y - A.y, gap = Math.hypot(dx, dy);
      const rawAxis = gap > 0.3 ? Math.atan2(dy, dx) : axis.x;
      const vel = [(A.vx + Bm.vx) / 2, (A.vy + Bm.vy) / 2, 0];
      const M = [(A.x + Bm.x) / 2, (A.y + Bm.y) / 2, 0];
      // Spacing the two bodies need so arms have room to work.
      const want = clamp(big + 0.32, 0.78, 1.0);
      if (first) { axis.x = gap > 0.3 ? rawAxis : A.yaw; mid.x = M.slice(); mid.v = vel.slice(); gapS.x = want; gapS.v = -1.4; }
      if (!out) {
        axis.x = rawAxis + wrap(axis.x - rawAxis); drive(axis, rawAxis, 14);
        // Soften hops in the simulation's path.
        const w = lerp(10, 25, ramp(t, 0, 0.4));
        mid.x = madd(M, clampLen(sub(driveV(mid, madd(M, vel, 2 / w), w), M), 0.3), 1);
      } else { mid.v = mul(mid.v, 0.92); mid.x = madd(mid.x, mid.v, DT); }
      driveV(evel, vel, 10);
      if (entry && !first) api.enterAt = api.enterAt.map((e) => madd(e, mid.v, DT));
      const F = dir(axis.x), L = dir(axis.x + Math.PI / 2);
      if (!out) { drive(along, clamp(vel[0] * F[0] + vel[1] * F[1], -2.5, 2.5), 6); think(); }
      else { ot += DT; intent.surge *= 0.9; intent.sway *= 0.9; intent.torque *= 0.9; }
      drive(surge, intent.surge, 9, 0.55); drive(sway, intent.sway, 8, 0.6); drive(torque, intent.torque, 8, 0.6);
      drive(gapS, want + (out ? 0 : -0.03 * Math.abs(intent.surge) * 8), 11, 0.6);

      const C = madd(madd(mid.x, F, surge.x), L, sway.x);
      const ax = axis.x + torque.x * 0.35, F2 = dir(ax);
      const inp = [A, Bm], exit = out ? smooth(ot / 0.45) : 0, follow = out ? smooth(ot / (out === "shed" ? 0.35 : 0.6)) : 0;
      const figs = men.map((m, k) => {
        const s = k ? -1 : 1, P = m.P, yaw0 = ax + (k ? Math.PI : 0);
        // Positive `go` = this man is moving forward.
        const go = along.x * s, push = clamp(surge.x * s * 8, -1, 1), adv = clamp(go * 0.7 + push * 0.6, -1.2, 1.2);
        let base = madd(C, F2, -s * gapS.x * 0.5);
        if (out) base = mix(base, [inp[k].x, inp[k].y, 0], follow);
        let yawG = yaw0;
        if (out) {
          if (out === "shed") yawG = k ? lerpA(yaw0, Bm.yaw, 0.6 * exit) : yaw0 - shedSide * 1.3 * ramp(ot, 0.1, 0.7);
        } else m.yaw.x = yaw0;
        if (out) { const g2 = m.yaw.x + clamp(wrap(yawG - m.yaw.x), -0.9, 0.9); drive(m.yaw, g2, 9); }
        const yaw = m.yaw.x, f = dir(yaw), l = dir(yaw + Math.PI / 2);
        let pitchG = (m.k ? 0.76 : 0.7) + 0.18 * adv + 0.08 * s * Math.sin(t * 5.5 + lead), riseG = -0.03 * Math.max(0, adv) + 0.03 * Math.max(0, -adv);
        let twG = torque.x * s * 0.4 + torque.x * 0.6 + 0.1 * Math.sin(t * 5 + k * 2);
        if (out) {
          if (out === "shed") { if (k) { pitchG = 0.5; twG = -shedSide * 0.7 * (1 - ramp(ot, 0.4, 0.8)); riseG = -0.04; } else { pitchG = 0.95 - 0.4 * ramp(ot, 0.2, 0.6); twG = -shedSide * 0.4; riseG = -0.06; } }
          else { pitchG = 0.3; twG = 0; riseG = 0.08; }
        }
        const side = sway.x * s * 1.2 + clamp(-(evel.x[0] * l[0] + evel.x[1] * l[1]) * 0.1, -0.15, 0.15);
        const pitch = drive(m.pitch, pitchG, 12, 0.7), rise = drive(m.rise, riseG, 12, 0.6), tw = drive(m.twist, twG, 12, 0.8), roll = drive(m.roll, side - lead * 0.06, 10, 0.8);
        const bob = 0.02 * Math.sin(t * 13 + k * 1.7) * clamp(Math.abs(go) + 0.3, 0, 1.5);
        const hz = ((P.build === "lineman" ? 0.84 : 0.83) + rise + bob) * P.k;
        // The contact point stays put: leaning further pulls the hips back.
        let pelvis = madd([base[0], base[1], hz], f, -Math.sin(pitch) * 0.52 * P.k + 0.1);
        pelvis = madd(pelvis, l, lead * 0.09 * (1 - exit)); // heads pass on one side
        pelvis = add(pelvis, m.aside.x);
        const v2 = out ? clampLen([inp[k].vx, inp[k].vy, 0], 4) : mid.v.slice();
        if (first) m.feet.init(spec.enter && spec.enter[k], pelvis, yaw);
        const feet = m.feet.update(pelvis, v2, yaw, { cfg: { back: 0.12 + 0.16 * Math.max(0, adv), stagger: 0.16, heel: 0.15 * Math.max(0, adv), dur: adv > 0 ? 0.19 : 0.21, drag: 0.85, chop: out ? 0 : 0.42 }, urgency: 0.75 });
        for (const [i, ft] of feet.entries()) { ft.pole = norm(add(add(f, mul(l, 0.45 * SIDES[i].sg)), [0, 0, 0.1])); ft.soft = 0.06; }
        const lookAt = [inp[1 - k].x - pelvis[0], inp[1 - k].y - pelvis[1], 0.35];
        const hip = tipped(yaw, pitch * 0.55, roll * 0.5, -lead * 0.12 + tw * 0.4), chest = tipped(yaw, pitch, roll + lead * 0.05, tw);
        const near = madd(norm(add(norm(lookAt), f)), l, lead * 0.35), away = add(f, [0, 0, -0.1]);
        const head = lookFrame(chest, mix(near, away, out === "shed" ? ramp(ot, 0, 0.2) : 0), 1.0, mix(axes(chest).U, UP, 0.6));
        return { pos: pelvis, hip, chest, head, feet, yaw, hands: null, f, l, reach: 0.4 };
      });

      // Trunks, kept apart.
      men.forEach((m, k) => {
        const fig = figs[k];
        fig.hands = m.prevHands || null;
        setTrunk(m.P, fig);
        const dr = drive(m.drop, Math.min(0.2, reachDrop(m.P, fig)), 20);
        fig.pos = madd(fig.pos, UP, -Math.max(0, dr));
        setTrunk(m.P, fig);
      });
      if (out === "shed") {
        // The simulation may run the rusher straight through the blocker:
        // lead both of them round each other.
        const d = [figs[1].pos[0] - figs[0].pos[0] - men[1].aside.x[0] + men[0].aside.x[0], figs[1].pos[1] - figs[0].pos[1] - men[1].aside.x[1] + men[0].aside.x[1], 0];
        const rv = [(Bm.vx - A.vx) * 0.15, (Bm.vy - A.vy) * 0.15, 0];
        const a0 = dot(d, F), a1 = a0 + dot(rv, F), lt = dot(d, L) * shedSide;
        const al = a0 * a1 <= 0 ? 0 : Math.min(Math.abs(a0), Math.abs(a1));
        const need = (big + 0.5) * (1 - ramp(al, 0.6, 1.25)) - Math.max(0, lt);
        for (const m of men) {
          const g = mul(L, shedSide * (m.k ? 0.6 : -0.4) * Math.max(0, need));
          const was = m.aside.x.slice();
          const now = driveV(m.aside, g, 14);
          figs[m.k].pos = add(figs[m.k].pos, sub(now, was));
          setTrunk(m.P, figs[m.k]);
        }
      }
      if (out !== "shed") separate(figs[0], figs[1], poses[0], poses[1], share, 0.02);

      // Hands.
      const hands = men.map((m, k) => SIDES.map((S, i) => hand(m, men[1 - k], S, i, figs[k], exit)));
      men.forEach((m, k) => { figs[k].hands = hands[k]; m.prevHands = hands[k]; setTrunk(m.P, figs[k]); for (const S of SIDES) setLeg(m.P, S, figs[k].feet[S.i]); });
      const caps = men.map((m) => capsules(m.P));
      men.forEach((m, k) => {
        const other = caps[1 - k].filter(isCore);
        const arms = k ? capsules(poses[0]).filter((c) => c.group === "arm") : [];
        const all = [...other, ...arms];
        for (const S of SIDES) {
          const h = hands[k][S.i], st = m.hands[S.i];
          let push = sub(pushOut(h.at, 0.035, other), h.at);
          push = clampLen(mul(push, 1 - ramp(ot, 0, 0.2) * (out === "shed")), 0.2);
          st.push = driveV(st.pv || (st.pv = oscV(push)), push, 25);
          const at = add(h.at, st.push);
          const pole = clearLimb(m.P, S.arm, m.P.p[S.arm.a], m.r.uarm, m.r.farm, at, h.pole, all, st.mem || (st.mem = {}), { floor: false, far: 0.85, span: 1.1, rate: 0.08 });
          setArm(m.P, S, { ...h, at, pole });
          m.P.curl[S.i] = h.curl; m.P.grip[S.i] = h.at; m.P.planted[S.i] = figs[k].feet[S.i].planted;
        }
        finish(m.P);
      });
      first = false; t += DT;
    },
  };

  function hand(m, o, S, i, fig, exit) {
    const h = m.hands[i], oS = SIDES[1 - i], thick = (m.r.farm + o.r.farm) * 1.05;
    // Lateral direction of this lane, the same for both men.
    const lat = mul(dir(axis.x + Math.PI / 2), m.k ? -S.sg : S.sg), fwd = fig.f;
    let away = 0, lift = 0, wide = 0;
    if (h.move) {
      const mv = h.move; mv.t += DT;
      const u = clamp(mv.t / mv.d, 0, 1), bell = Math.sin(Math.PI * u) ** 2;
      const was = mv.was ?? (mv.was = lanes[lane(m.k, i)] !== m.k);
      if (mv.type === "punch") { away = (was ? 0.18 : 0.24) * bell; lift = (was ? 0.06 : -0.06) * bell; wide = (was ? 0.06 : 0) * bell; if (u >= 1) o.pitch.v -= 1.2; }
      else if (mv.type === "slip") { wide = (was ? 0.06 : -0.04) * bell; lift = (was ? -0.04 : -0.13) * bell; away = 0.06 * bell; }
      else if (mv.swaps) {
        if (!mv.swapped && u > 0.3) { mv.swapped = true; lanes[mv.ln] = mv.type === "chop" ? 1 - m.k : m.k; arrange(mv.ln); }
        // Whoever goes outside swings wide and high; whoever goes inside ducks under.
        const goingOut = !was;
        wide = (goingOut ? 0.18 : 0.06) * bell; lift = (goingOut ? 0.12 : -0.04) * bell; away = 0.1 * bell;
      }
      if (u >= 1) h.move = null;
    }
    const hh = drive(h.h, h.goal.h, 12), aa = drive(h.a, h.goal.a, 12), fl = drive(h.flare, h.goal.out, 11);
    const aw = Math.max(0, drive(h.away, away, 34)), w = drive(h.w || (h.w = osc()), wide, 15), l = drive(h.up, lift, 15);
    // Inside: low on his chest. Outside: over his shoulder.
    const chest = onTrunk(o.P, 1.44 + hh, -S.sg * (0.45 + aa * 3), 0.035);
    const R0 = o.r.uarm * o.P.k;
    const over = madd(madd(madd(o.P.p[oS.arm.a], lat, R0 * 0.9 + aa * 0.5), UP, R0 * 1.1 + thick * 0.4 + hh * 0.5), fwd, 0.02);
    // Grips wander between strikes.
    const ph = t * 4.2 + i * 2.7 + m.k * 1.3;
    let at = madd(madd(mix(chest.p, over, fl), UP, 0.055 * Math.sin(ph * 1.3)), lat, 0.04 * Math.sin(ph + 1));
    at = madd(madd(madd(at, lat, w + 0.14 * Math.sin(Math.PI * sat(fl))), UP, l), fwd, -aw);
    if (!out) h.lastAt = sub(at, m.P.p[4]);
    else if (h.lastAt) at = mix(at, add(m.P.p[4], h.lastAt), ramp(ot, 0, 0.12) * 0.7);
    const A = axes(fig.chest);
    const nIn = norm(mix(mul(chest.n, -1), fwd, 0.4)), nOut = norm(madd(madd(mul(UP, -0.7), lat, -0.7), fwd, 0.2));
    const n = norm(mix(nIn, nOut, fl));
    const fd = norm(reject(mix(madd(UP, fwd, 0.5), madd(fwd, lat, -0.5), fl), n), fwd);
    const pole = norm(madd(madd(mul(lat, lerp(-0.1, 1.2, fl)), UP, lerp(-1.1, 0.45, fl)), fwd, -0.3));
    const q = handFrame(S, fd, n);
    let res = { at, q, pole, curl: lerp(0.45, 0.15, clamp(aw * 8, 0, 1)) };
    if (exit > 0) {
      const tgt = m.P.at(4, [0.32 * S.sg, -0.05, 0.42]);
      const free = { at: tgt, q: handFrame(S, comb(A, 0, 0.3, 1), comb(A, -S.sg, -0.3, 0)), pole: norm(comb(A, 0.6 * S.sg, -1, -0.4)), curl: 0.4 };
      // The beaten blocker's hands hang on a moment longer.
      const e = out === "shed" && m.k === 0 ? smooth((ot - 0.05) / 0.38) : exit;
      res = mixHand(res, free, e);
    }
    return res;
  }
  return api;
}
