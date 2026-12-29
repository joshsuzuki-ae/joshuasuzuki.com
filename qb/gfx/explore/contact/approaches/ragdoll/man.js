// One simulated man: maps between the 28-bone pose and 17 point masses.
import { B, BONES, SIDES, Pose, setLimb, upright, bodyFrame, handFrame, finish, leftOf, upOf, fwdOf, clipPose } from "../../rig.js";
import { SHAPES, GIRTH } from "../../body.js";
import { add, sub, mul, madd, dot, cross, len, norm, mix, clamp, lerp, qm, qi, qa, qrot, qbetween, qrv, rv, slerp, reject, clampLen } from "../../math.js";
import { PEL, HL, HR, GUT, CH, SL, SR, ST, HEAD, EL, WL, KL, KR, AL, AR, NP, LOWER, UPPER, PARENT, TRUNK } from "./solver.js";

export const get = (X, i) => [X[i * 3], X[i * 3 + 1], X[i * 3 + 2]];
export const put = (X, i, v) => { X[i * 3] = v[0]; X[i * 3 + 1] = v[1]; X[i * 3 + 2] = v[2]; };

const SPINE = add(add(BONES[2].at, BONES[3].at), BONES[4].at);
const SH = add(BONES[7].at, BONES[8].at), NECK = add(BONES[5].at, BONES[6].at), HIP = BONES[12].at;
const mirror = (v) => [-v[0], v[1], v[2]];
// Local offsets (glTF axes, unscaled) of the trunk particles.
const LOW_AT = [[0, 0, 0], HIP, mirror(HIP), [0, 0, 0.25]];
const UP_AT = [[0, 0, 0], SH, mirror(SH), [0, SH[1] * 0.5, 0.3]];
const RIDE = { hips: [HL, HR, 0.5], belly: [PEL, CH, 0.5], chest: [CH, SL, 0.25], pads: [SL, SR, 0.5], head: [HEAD, HEAD, 0] };
const MASS = [0.1, 0.07, 0.07, 0.04, 0.12, 0.08, 0.08, 0.05, 0.06, 0.018, 0.018, 0.014, 0.014, 0.07, 0.07, 0.035, 0.035];
// The shoulders sit slightly ahead of the chest base. UNTILT undoes that.
const UNTILT = qa([1, 0, 0], -Math.atan2(SH[2], SH[1])), LOOSE = qa([1, 0, 0], 0.55);

// Analytic two-bone solve: writes mid and end into X.
export function limb(X, iM, iE, o, target, pole, A, C, soft = 0.02) {
  const d = sub(target, o); let r = len(d);
  const n = r > 1e-6 ? mul(d, 1 / r) : [0, 0, -1], max = (A + C) * 0.995;
  if (r > max - soft) r = max - soft + soft * (1 - Math.exp(-(r - (max - soft)) / soft));
  r = Math.max(r, (A + C) * 0.4);
  let pv = reject(pole, n);
  if (len(pv) < 1e-3) pv = cross(n, [0.3, 0.5, 0.8]);
  pv = norm(pv);
  const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
  put(X, iM, madd(madd(o, n, x), pv, h)); put(X, iE, madd(o, n, r));
}

export const entryPose = (spec, k, own) => {
  if (!own && spec.enter && spec.enter[k]) return spec.enter[k];
  const m = k ? spec.b : spec.a, sp = Math.hypot(m.vx, m.vy), c = spec.clips || {};
  let name = sp < 0.5 ? "ready" : sp > 4.6 ? "run" : sp > 2.1 ? "jog" : "walk";
  if (!k && spec.kind === "sack") name = sp < 0.5 ? "qb_set" : "jog_hold";
  else if (!k && spec.kind === "tackle" && sp >= 0.5) name = name === "walk" ? "jog_carry" : name + "_carry";
  const clip = [c[name], c.ready, c.idle].find((x) => x && x.rot) || { rot: [], mov: [], duration: 1 };
  return clipPose(new Pose(spec.builds[k]), clip, 0.1 * k, [m.x, m.y, 0], m.yaw);
};

export class Man {
  constructor(world, k, build) {
    this.W = world; this.k = k; this.o = k * NP;
    const P = (this.pose = new Pose(build));
    this.s = P.k; this.mass = P.mass; this.build = P.build;
    this.g = GIRTH[P.build];
    const sc = (v) => mul(v, P.k);
    this.low = LOW_AT.map(sc); this.up = UP_AT.map(sc); this.spine = len(SPINE) * P.k; this.neck = sc(NECK);
    this.ua = SIDES[0].arm.lu * P.k; this.fa = SIDES[0].arm.ll * P.k; this.th = SIDES[0].leg.lu * P.k; this.sh = SIDES[0].leg.ll * P.k;
    this.shape = SHAPES[P.build];
    this.radius = (n) => this.shape.find((c) => c.name === n).r * P.k;
    const o = this.o, s = P.k;
    for (let i = 0; i < NP; i++) world.mass(o + i, MASS[i] * P.mass);
    this.mTot = TRUNK.reduce((a, i) => a + world.m[o + i], 0);
    const at = (i) => (i < 4 ? this.low[i] : add(this.up[i - 4], sc(SPINE)));
    for (const C of [LOWER, UPPER]) for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) world.link(o + C[i], o + C[j], len(sub(at(C[i]), at(C[j]))));
    // Spine: fixed length, loose range around it.
    world.link(o + PEL, o + CH, this.spine);
    world.cluster(o + PEL, this.low); world.cluster(o + CH, this.up.map((p) => qrot(UNTILT, p)));
    for (const [a, b, lo, hi] of [[HL, CH, 0.85, 1.1], [HR, CH, 0.85, 1.1], [GUT, CH, 0.75, 1.12], [HL, SL, 0.82, 1.08], [HR, SR, 0.82, 1.08], [HL, SR, 0.85, 1.08], [HR, SL, 0.85, 1.08], [GUT, ST, 0.55, 1.35], [HL, ST, 0.7, 1.25], [HR, ST, 0.7, 1.25]]) {
      const L = len(sub(at(a), at(b)));
      world.link(o + a, o + b, L * lo, 1); world.link(o + a, o + b, L * hi, 2);
    }
    // The neck pivots between the shoulders.
    world.link(o + CH, o + HEAD, len(this.neck) * 0.97, 1); world.link(o + CH, o + HEAD, len(this.neck) * 1.01, 2);
    const sh = len(sub(this.neck, this.up[1])), st = len(sub(this.neck, this.up[3]));
    for (const a of [SL, SR]) { world.link(o + a, o + HEAD, sh * 0.86, 1); world.link(o + a, o + HEAD, sh * 1.14, 2); }
    world.link(o + ST, o + HEAD, st * 0.88, 1); world.link(o + ST, o + HEAD, st * 1.08, 2);
    for (let i = 0; i < 2; i++) {
      world.link(o + SL + i, o + EL + i, this.ua); world.link(o + EL + i, o + WL + i, this.fa);
      world.link(o + HL + i, o + KL + i, this.th); world.link(o + KL + i, o + AL + i, this.sh);
      world.link(o + SL + i, o + WL + i, (this.ua + this.fa) * 0.38, 1); world.link(o + SL + i, o + WL + i, (this.ua + this.fa) * 0.995, 2);
      world.link(o + HL + i, o + AL + i, (this.th + this.sh) * 0.4, 1); world.link(o + HL + i, o + AL + i, (this.th + this.sh) * 0.995, 2);
      // Hip range: the knee stays out of the chest and off the far side.
      world.link(o + HR - i, o + KL + i, len(sub([HIP[0], -0.5, 0], [-HIP[0], 0, 0])) * s * 0.78, 1);
      world.link(o + (i ? SL : SR), o + KL + i, 0.6 * s, 1);
      world.link(o + SL + i, o + KL + i, 0.5 * s, 1);
    }
    world.link(o + KL, o + KR, this.radius("thigh_l") * 1.9, 1);
    world.link(o + AL, o + AR, this.radius("shin_l") * 2, 1);

    // Ground clearance.
    const hr = this.radius("hips"), cr = this.radius("chest"), pr = this.radius("pads"), br = this.radius("belly");
    const gr = { [PEL]: hr + 0.02 * s, [HL]: hr + 0.02 * s, [HR]: hr + 0.02 * s, [CH]: Math.max(br, cr) + 0.06 * s, [SL]: pr + 0.05 * s, [SR]: pr + 0.05 * s, [HEAD]: 0.135 * s + 0.08 * s };
    for (let i = 0; i < 2; i++) { gr[EL + i] = this.radius("uarm_l") + 0.015; gr[WL + i] = this.radius("farm_l") + 0.03; gr[KL + i] = this.radius("thigh_l") + 0.01; gr[AL + i] = this.radius("shin_l") + 0.02 * s; }
    this.gr0 = []; this.need = new Float64Array(9);
    for (let i = 0; i < NP; i++) { this.gr0[i] = gr[i] || 0; world.gr[o + i] = this.gr0[i]; world.fric[o + i] = 0.8; }

    // Colliders.
    this.caps = [];
    for (const c of this.shape) {
      if (c.group === "hand") continue;
      let C;
      if (c.group === "core" || c.group === "head") {
        const [a, b, t] = RIDE[c.name], e = [o + a, o + b, t];
        C = world.cap(k, e, e, c.r * s);
        C.rigid = true; C.mTot = this.mTot;
      } else if (c.seg) {
        const map = { [SIDES[c.side].arm.a]: SL + c.side, [SIDES[c.side].arm.b]: EL + c.side, [SIDES[c.side].arm.c]: WL + c.side, [SIDES[c.side].leg.a]: HL + c.side, [SIDES[c.side].leg.b]: KL + c.side, [SIDES[c.side].leg.c]: AL + c.side };
        const a = o + map[c.bone], b = o + map[c.bone2];
        C = world.cap(k, [a, b, c.u], [a, b, c.v], c.r * s); C.rep = b;
      } else {
        const a = o + AL + c.side;
        C = world.cap(k, [a, a, 0], [a, a, 0], c.r * s);
      }
      C.src = c; this.caps.push(C);
    }
    // Output-only dressing.
    this.hands = [0, 1].map(() => ({ f: null, n: null, mix: 0, q: null }));
    this.feet = [0, 1].map(() => ({ yaw: 0, pitch: 0, flat: 1 }));
    this.headLook = null; this.headMix = 0; this.relHead = [0, 0, 0, 1];
    this.pole = [null, null, null, null];
    this.socket = null; this.yaw = 0;
  }

  // ---- targets
  trunk(X, pos, hip, chest) {
    const o = this.o;
    for (let i = 0; i < 4; i++) put(X, o + i, add(pos, qrot(hip, this.low[i])));
    const ch = add(pos, qrot(slerp(hip, chest, 0.45), mul(SPINE, this.s)));
    for (let i = 0; i < 4; i++) put(X, o + 4 + i, add(ch, qrot(chest, this.up[i])));
    put(X, o + HEAD, add(ch, qrot(chest, this.neck)));
    return ch;
  }
  arm(X, i, at, pole) { limb(X, this.o + EL + i, this.o + WL + i, get(X, this.o + SL + i), at, pole, this.ua, this.fa); }
  leg(X, i, at, pole, soft) { limb(X, this.o + KL + i, this.o + AL + i, get(X, this.o + HL + i), at, pole, this.th, this.sh, soft); }
  at(i) { return get(this.W.x, this.o + i); }
  vel(i) { return get(this.W.v, this.o + i); }

  read(P) {
    const X = this.W.x, o = this.o;
    for (let i = 0; i < 4; i++) put(X, o + i, add(P.p[1], qrot(P.q[1], this.low[i])));
    const ch = madd(P.p[1], norm(sub(P.p[4], P.p[1])), this.spine);
    for (let i = 0; i < 4; i++) put(X, o + 4 + i, add(ch, qrot(P.q[4], this.up[i])));
    put(X, o + HEAD, madd(ch, norm(sub(P.p[6], ch)), len(this.neck)));
    for (const S of SIDES) {
      const bend = (L) => madd(sub(P.p[L.b], mix(P.p[L.a], P.p[L.c], 0.5)), qrot(P.q[L.a], cross(L.U, L.H)), 0.02);
      this.arm(X, S.i, P.p[S.hand], bend(S.arm));
      this.leg(X, S.i, P.p[S.foot], bend(S.leg), 0.004);
    }
    this.relHead = qm(qi(P.q[4]), P.q[6]);
    this.yaw = P.yaw;
    this.feet.forEach((f, i) => { f.yaw = P.yaw; });
    this.socket = { p: mul(qrot(qi(P.q[B.hand_r]), sub(P.p[B.socket_ball], P.p[B.hand_r])), 1 / P.k), q: qm(qi(P.q[B.hand_r]), P.q[B.socket_ball]) };
    this.enterRel = SIDES.map((S) => qm(qi(P.q[S.arm.b]), P.q[S.hand]));
    this.enterFoot = SIDES.map((S) => qm(qi(P.q[S.leg.b]), P.q[S.foot]));
  }

  // ---- state
  hipQ() { const l = norm(sub(this.at(HL), this.at(HR))), f = norm(reject(sub(this.at(GUT), this.at(PEL)), l)); return bodyFrame(cross(f, l), l); }
  chestQ() {
    const a = this.at(SL), b = this.at(SR), l = norm(sub(a, b)), u = norm(reject(sub(mix(a, b, 0.5), this.at(CH)), l));
    return qm(bodyFrame(u, l), UNTILT);
  }
  drive(i, om, omz = om, max = 0, anti = om > 0 ? 1 : 0) { const j = this.o + i, W = this.W; W.om[j] = om; W.omZ[j] = omz; W.maxA[j] = max; W.anti[j] = anti; }
  muscle(i, om) { this.W.mus[this.o + i] = PARENT[i] < 0 ? 0 : om; }
  push(i, a) { const j = (this.o + i) * 3, F = this.W.force; F[j] += a[0]; F[j + 1] += a[1]; F[j + 2] += a[2]; }

  // Refit rigid colliders to the current pose. With `turf`, the trunk's
  // ground clearance follows the way the body is turned.
  refit(turf) {
    const X = this.W.x, P = this.pose, o = this.o, need = this.need;
    if (turf) need.fill(0);
    for (let c = 0; c < this.caps.length; c++) {
      const C = this.caps[c];
      if (C.src.seg) continue;
      const e = C.ea, b0 = mix(get(X, e[0]), get(X, e[1]), e[2]);
      C.offA = sub(P.at(C.src.bone, C.src.a), b0); C.offB = sub(P.at(C.src.bone, C.src.b), b0);
      if (!turf || c > 4) continue;
      // Capsule ends run from the right side to the left.
      for (let end = 0; end < 2; end++) {
        const low = b0[2] + (end ? C.offB : C.offA)[2] - C.r, r = 1 - end;
        const put1 = (i, slack) => { need[i] = Math.max(need[i], X[(o + i) * 3 + 2] - low + 0.01 - slack); };
        if (c === 0) { put1(HL + r, 0); put1(PEL, 0.02); }
        else if (c === 1) { put1(HL + r, 0.05); put1(CH, 0.03); }
        else if (c === 2) { put1(CH, 0.02); put1(SL + r, 0.03); }
        else if (c === 3) put1(SL + r, 0);
        else put1(HEAD, 0);
      }
    }
    if (turf) for (let i = 0; i <= HEAD; i++) if (this.gr0[i]) this.W.gr[o + i] = clamp(need[i], this.gr0[i] * 0.85, this.gr0[i] + 0.15);
  }

  write() {
    const P = this.pose, hip = this.hipQ(), chest = this.chestQ();
    this.hip = hip; this.chest = chest;
    P.p[1] = this.at(PEL); P.q[1] = hip;
    P.yaw = this.yaw; P.root = [P.p[1][0], P.p[1][1], 0]; P.p[0] = P.root.slice(); P.q[0] = upright(P.yaw);
    // Bones 2 and 3 bend so bone 4 lands on the simulated chest base.
    const q2 = slerp(hip, chest, 0.35), q3 = slerp(hip, chest, 0.7);
    const chain = add(qrot(hip, P.off(2)), add(qrot(q2, P.off(3)), qrot(q3, P.off(4))));
    const span = sub(this.at(CH), P.p[1]), fix = qbetween(norm(chain), norm(span));
    P.q[1] = qm(fix, hip); P.q[2] = qm(fix, q2); P.q[3] = qm(fix, q3); P.q[4] = chest;
    P.p[1] = madd(this.at(CH), norm(span), -len(chain));
    P.place(2); P.place(3); P.place(4);
    // Neck aims at the head particle.
    P.place(5);
    const nd = norm(sub(this.at(HEAD), P.p[5])), rest = qrot(chest, norm(BONES[6].at));
    P.q[5] = qm(qrv(clampLen(rv(qbetween(rest, nd)), 0.9)), chest); P.place(6);
    let head = qm(chest, this.relHead);
    if (this.headLook && this.headMix > 0) head = slerp(head, this.headLook, this.headMix);
    P.q[6] = qm(qrv(clampLen(rv(qm(head, qi(chest))), 1.1)), chest);
    for (const S of SIDES) {
      P.q[S.clav] = chest; P.place(S.clav); P.place(S.arm.a); P.place(S.leg.a);
      this.dress(S, S.leg, KL + S.i, AL + S.i, this.th, this.sh, 2 + S.i, add(fwdOf(hip), mul(leftOf(hip), 0.3 * S.sg)));
      this.dress(S, S.arm, EL + S.i, WL + S.i, this.ua, this.fa, S.i, add(mul(leftOf(chest), 0.7 * S.sg), mul(upOf(chest), -0.7)));
      this.hand(S); this.foot(S);
    }
    finish(P);
    if (this.socket) { P.p[B.socket_ball] = P.at(B.hand_r, this.socket.p); P.q[B.socket_ball] = qm(P.q[B.hand_r], this.socket.q); }
    return P;
  }

  dress(S, L, iM, iE, A, C, slot, fb) {
    const P = this.pose, o = P.p[L.a], mid = this.at(iM), end = this.at(iE);
    const d = sub(end, o), r0 = len(d), n = mul(d, 1 / (r0 || 1)), r = clamp(r0, (A + C) * 0.3, (A + C) * 0.998);
    const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(1e-6, A * A - x * x));
    // Bend direction from the simulated joint, steadied when nearly straight.
    const off = reject(sub(mid, o), n), prev = this.pole[slot] ? norm(reject(this.pole[slot], n), norm(reject(fb, n))) : norm(reject(fb, n));
    const pv = norm(add(off, mul(prev, 0.04 * this.s)));
    this.pole[slot] = pv;
    setLimb(P, L, madd(madd(o, n, x), pv, h), madd(o, n, r), cross(pv, n));
  }

  hand(S) {
    const P = this.pose, H = this.hands[S.i], fore = P.q[S.arm.b];
    const keep = 1 - (this.settled ?? 1);
    let q = keep > 0 ? qm(fore, slerp([0, 0, 0, 1], this.enterRel[S.i], keep)) : fore;
    if (H.q && H.mix > 0) q = slerp(q, H.q, H.mix);
    else if (H.f && H.mix > 0) q = slerp(q, handFrame(S, H.f, H.n), H.mix);
    const lim = H.exact ? lerp(1.2, 2.2, H.mix) : 1.2;
    const Ld = qrot(fore, S.arm.L), fd = qrot(q, S.handDir), bend = Math.acos(clamp(dot(fd, Ld), -1, 1));
    if (bend > lim) q = qm(qa(norm(cross(Ld, fd), qrot(fore, S.arm.H)), lim - bend), q);
    // Fingers stay out of the turf.
    const wr = P.p[S.hand], tip = qrot(q, S.handDir), low = 0.045 - wr[2] - tip[2] * 0.14 * P.k;
    if (low > 0) q = slerp(q, qm(qbetween(tip, norm([tip[0], tip[1], Math.max(tip[2], 0)])), q), clamp(low / 0.08, 0, 1));
    const a = reject(qrot(fore, S.palm), Ld), b = reject(qrot(q, S.palm), Ld);
    if (len(a) > 0.3 && len(b) > 0.3) {
      const tw = clamp(Math.atan2(dot(cross(a, b), Ld), dot(a, b)), -2, 2);
      const prev = H.tw ?? tw; H.tw = prev + clamp(tw - prev, -0.15, 0.15);
      P.q[S.arm.b] = qm(qa(Ld, H.tw * 0.5), fore);
    }
    P.q[S.hand] = q;
  }

  foot(S) {
    const P = this.pose, F = this.feet[S.i], shin = P.q[S.leg.b], keep = 1 - (this.settled ?? 1);
    let q = F.flat < 1 ? qm(shin, slerp(LOOSE, this.enterFoot[S.i], keep)) : null;
    if (F.flat > 0) { const g = qm(upright(F.yaw), qa([1, 0, 0], F.pitch)); q = q ? slerp(q, g, F.flat) : g; }
    const r = rv(qm(qi(shin), q));
    if (len(r) > 1.2) q = qm(shin, qrv(clampLen(r, 1.2)));
    P.q[S.foot] = q;
    P.q[S.ball] = F.flat > 0 && F.pitch > 0 ? qm(q, qa([1, 0, 0], -F.pitch * 0.8 * F.flat)) : q;
  }
}
