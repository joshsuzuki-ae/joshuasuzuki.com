// Plays the shared clips on one player.
//   locomotion: one stride phase drives a blend space over speed and heading
//   actions:    one-shot clips or held stances
//   blending:   inertialization, so any switch keeps position and velocity
//   feet:       planted feet are held in the world and reached with two-bone IK
//   turning:    facing turns on a critically damped spring with a capped rate
import * as THREE from "../../js/gameday/vendor/three.module.min.js";

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (x) => ((x = clamp(x)), x * x * (3 - 2 * x));
const LN2 = Math.LN2;

// Sets of clips by what the hands are doing.
export const GAITS = {
  free: { stand: "idle", ahead: ["walk", "jog", "run", "sprint"], back: "backpedal", left: "strafe_left", right: "strafe_right" },
  carry: { stand: "idle_carry", ahead: ["jog_carry", "run_carry", "sprint_carry"], back: "backpedal", left: "strafe_left", right: "strafe_right" },
  protect: { stand: "ready", ahead: ["line_charge"], back: "kick_slide", left: "strafe_left", right: "strafe_right" },
  hold: { stand: "qb_set", ahead: ["jog_hold"], back: "backpedal_hold", left: "strafe_left_hold", right: "strafe_right_hold" },
};

const UPPER = /^(spine_0[23]|neck|head|clavicle|upperarm|lowerarm|hand|fingers|pad|socket)/;

export class Animator {
  constructor(lib, player, { gait = "free" } = {}) {
    this.lib = lib.rig;
    this.p = player;
    const n = (this.n = lib.rig.bones.length);
    this.gait = GAITS[gait];
    this.phase = 0;
    this.clock = 0;
    this.action = null;
    this.layer = null;
    this.speed = 0;
    this.heading = 0; // travel direction relative to facing, + to the left
    this.moving = 0;
    this.facing = 0;
    this.turnRate = 0;
    this.maxTurn = 7; // rad/s, about 400 deg/s
    this.x = this.y = 0;
    this.lockFeet = true;
    this.splayK = 1;
    this.twist = this.twistNow = 0; // extra chest turn toward the left, radians
    const pose = () => ({ q: new Float32Array(n * 4), t: new Float32Array(6) });
    this.cur = pose();
    this.out = pose();
    this.prev = pose();
    this.offQ = new Float32Array(n * 3);
    this.offV = new Float32Array(n * 3);
    this.offT = new Float32Array(6);
    this.offTV = new Float32Array(6);
    this.half = 0.1;
    this.pending = 0;
    this.fresh = true;
    this.upper = lib.rig.bones.map((b) => (UPPER.test(b) ? 1 : 0));
    this.feet = ["l", "r"].map((s) => ({
      s,
      chain: ["thigh", "calf", "foot"].map((b) => player.bones[lib.rig.index[`${b}_${s}`]]),
      toe: player.bones[lib.rig.index[`ball_${s}`]],
      held: false, wait: false, at: new THREE.Vector3(), off: new THREE.Vector3(),
    }));
    const len = (b) => b.position.length();
    for (const f of this.feet) f.len = [len(f.chain[1]), len(f.chain[2])];
  }

  place(x, y, facing) {
    Object.assign(this, { x, y, facing, turnRate: 0, speed: 0, fresh: true });
    for (const f of this.feet) {
      f.held = f.wait = false;
      f.off.set(0, 0, 0);
    }
    return this;
  }

  clip(name) {
    const c = this.lib.clips[name];
    if (!c) throw new Error(`no clip ${name}`);
    return c;
  }

  // Switch to a clip. Loops hold until released; one-shots end in locomotion.
  play(name, { blend = 0.1, from = 0, rate = 1, rootMotion = true } = {}) {
    this.action = { c: this.clip(name), t: from, rate, rootMotion };
    this.transition(blend);
  }

  // Switches to another loop of the same length without losing the beat,
  // for the variants of a paired hand fight.
  follow(name, blend = 0.15) {
    if (this.action?.c.name === name) return;
    const from = this.action?.c.pair ? this.action.t : 0;
    this.play(name, { blend, from });
  }

  release(blend = 0.12) {
    if (!this.action) return;
    this.action = null;
    this.transition(blend);
  }

  setGait(name, blend = 0.12) {
    this.gait = GAITS[name];
    this.transition(blend);
  }

  overlay(name, rate = 1) {
    this.layer = name ? { c: this.clip(name), t: 0, rate } : null;
  }

  transition(half) {
    this.pending = half;
  }

  // Turns toward `target` and returns the new facing.
  turn(target, dt, half = 0.1) {
    const d = (2 * LN2) / half;
    const err = -wrap(target - this.facing);
    const j1 = this.turnRate + err * d;
    const e = Math.exp(-d * dt);
    let rate = e * (this.turnRate - j1 * d * dt);
    rate = clamp(rate, -this.maxTurn, this.maxTurn);
    // limit how quickly the turn can start
    const acc = 60 * dt;
    this.turnRate += clamp(rate - this.turnRate, -acc, acc);
    this.facing = wrap(this.facing + this.turnRate * dt);
    return this.facing;
  }

  // Moves over the ground by (vx, vy) yd/s while facing `facing`.
  drive(vx, vy, facing, dt) {
    this.turn(facing, dt);
    this.x += vx * dt;
    this.y += vy * dt;
    const v = Math.hypot(vx, vy);
    this.speed = v;
    if (v > 0.3) {
      const h = wrap(Math.atan2(vy, vx) - this.facing);
      const gap = wrap(h - this.heading);
      if (this.moving < 0.05) this.heading = h;
      else if (Math.abs(gap) > 1.6) {
        this.heading = h;
        this.transition(0.12);
      }
      else this.heading = wrap(this.heading + gap * (1 - Math.exp(-12 * dt)));
    }
  }

  // Weight of each locomotion clip for the current speed and heading.
  blendSpace() {
    const g = this.gait;
    const v = this.speed / this.p.scale;
    const ahead = g.ahead.map((n) => this.clip(n));
    const mix = [];
    let i = 0;
    while (i < ahead.length - 1 && v > ahead[i + 1].speed) i++;
    const a = ahead[i];
    const b = ahead[Math.min(i + 1, ahead.length - 1)];
    const w = a === b ? 0 : clamp((v - a.speed) / (b.speed - a.speed));
    // four directions; the forward cone is the widest
    const h = this.heading;
    const side = this.clip(h > 0 ? g.left : g.right);
    const abs = Math.abs(h);
    const fwd = 1 - smooth((abs - 0.6) / 0.7);
    const back = smooth((abs - 1.85) / 0.7);
    if (fwd > 0) mix.push([a, fwd * (1 - w)], [b, fwd * w]);
    if (back > 0) mix.push([this.clip(g.back), back]);
    const sw = 1 - fwd - back;
    if (sw > 0) mix.push([side, sw]);
    return mix.filter((m) => m[1] > 1e-3);
  }

  // Adds clip c at normalized or absolute time into `pose` with weight w.
  add(pose, c, t, w, mask) {
    const f = clamp(t, 0, c.duration) * c.fps;
    const i0 = Math.min(c.n - 1, Math.floor(f));
    const i1 = Math.min(c.n - 1, i0 + 1);
    const u = f - i0;
    const acc = pose.acc;
    const first = acc === 0;
    const k = w / (acc + w);
    pose.acc = acc + w;
    const S = this.n * 4;
    for (let b = 0; b < this.n; b++) {
      const kk = mask ? w * mask[b] : k;
      if (kk <= 0) continue;
      const o = b * 4;
      let x = c.rot[i0 * S + o] + (c.rot[i1 * S + o] - c.rot[i0 * S + o]) * u;
      let y = c.rot[i0 * S + o + 1] + (c.rot[i1 * S + o + 1] - c.rot[i0 * S + o + 1]) * u;
      let z = c.rot[i0 * S + o + 2] + (c.rot[i1 * S + o + 2] - c.rot[i0 * S + o + 2]) * u;
      let q = c.rot[i0 * S + o + 3] + (c.rot[i1 * S + o + 3] - c.rot[i0 * S + o + 3]) * u;
      if (!first || mask) {
        const Q = pose.q;
        const sg = Q[o] * x + Q[o + 1] * y + Q[o + 2] * z + Q[o + 3] * q < 0 ? -1 : 1;
        x = Q[o] + (x * sg - Q[o]) * kk;
        y = Q[o + 1] + (y * sg - Q[o + 1]) * kk;
        z = Q[o + 2] + (z * sg - Q[o + 2]) * kk;
        q = Q[o + 3] + (q * sg - Q[o + 3]) * kk;
      }
      const l = Math.hypot(x, y, z, q);
      pose.q[o] = x / l;
      pose.q[o + 1] = y / l;
      pose.q[o + 2] = z / l;
      pose.q[o + 3] = q / l;
    }
    const kt = mask ? w : k;
    const from = mask ? 3 : 0;
    for (let j = from; j < 6; j++) {
      const v = c.pos[i0 * 6 + j] + (c.pos[i1 * 6 + j] - c.pos[i0 * 6 + j]) * u;
      pose.t[j] += (v - pose.t[j]) * kt;
    }
  }

  evaluate(dt) {
    const P = this.cur;
    P.acc = 0;
    this.clock += dt;
    const contact = [0, 0];
    if (this.action) {
      const A = this.action;
      const before = A.t;
      A.t += dt * A.rate;
      if (A.c.loop) A.t %= A.c.duration;
      else A.t = Math.min(A.t, A.c.duration);
      if (A.c.root_motion && A.rootMotion && !A.c.loop) {
        const [x0, z0] = rootAt(A.c, before);
        const [x1, z1] = rootAt(A.c, A.t);
        this.shift((x1 - x0) * this.p.scale, (z1 - z0) * this.p.scale);
      }
      this.add(P, A.c, A.t, 1);
      if (A.c.contact) this.contacts(A.c, A.t / A.c.duration, 1, contact);
    } else {
      const target = smooth((this.speed - 0.15) / 0.9);
      this.moving = this.fresh ? target : this.moving + (target - this.moving) * (1 - Math.exp(-10 * dt));
      if (this.moving > 0.002) {
        const mix = this.blendSpace();
        let stride = 0;
        for (const [c, w] of mix) stride += c.speed * c.duration * w;
        // playback follows the distance covered
        this.phase = (this.phase + (this.speed / this.p.scale / Math.max(stride, 0.3)) * dt) % 1;
        for (const [c, w] of mix) {
          this.add(P, c, this.phase * c.duration, w * this.moving);
          this.contacts(c, this.phase, w * this.moving, contact);
        }
      }
      if (this.moving < 0.998) {
        const s = this.clip(this.gait.stand);
        this.add(P, s, this.clock % s.duration, 1 - this.moving);
      }
    }
    if (this.layer) {
      const L = this.layer;
      L.t += dt * L.rate;
      if (L.t >= L.c.duration) this.layer = null;
      else this.add(P, L.c, L.t, smooth(L.t / 0.15) * smooth((L.c.duration - L.t) / 0.25), this.upper);
    }
    this.twistNow = this.fresh ? this.twist : this.twistNow + (this.twist - this.twistNow) * (1 - Math.exp(-7 * dt));
    if (Math.abs(this.twistNow) > 1e-3) {
      for (const [b, share] of [["spine_02", 0.3], ["spine_03", 0.35], ["neck_01", 0.2], ["head", 0.15]]) {
        this.rotate(b, UP, this.twistNow * share);
      }
    }
    // Paired clips and planted hands need their hands where they were posed.
    const open = this.action?.c.pair || this.action?.c.fitted ? 0 : 1;
    this.splayK = this.fresh ? open : this.splayK + (open - this.splayK) * (1 - Math.exp(-8 * dt));
    if (this.p.splay) {
      // broader builds carry arms and legs a little wider
      const s = this.p.splay * this.splayK;
      for (const [b, k] of [["upperarm_l", 1], ["upperarm_r", -1], ["thigh_l", 0.45], ["foot_l", -0.45], ["thigh_r", -0.45], ["foot_r", 0.45]]) this.rotate(b, FWD, s * k);
    }
    this.contact = contact;
  }

  rotate(bone, axis, angle) {
    const o = this.lib.index[bone] * 4;
    q2.fromArray(this.cur.q, o).premultiply(q1.setFromAxisAngle(axis, angle)).toArray(this.cur.q, o);
  }

  apply(pose) {
    const B = this.p.bones;
    for (let b = 0; b < this.n; b++) B[b]?.quaternion.fromArray(pose.q, b * 4);
    B[this.lib.index.pelvis].position.fromArray(pose.t, 0);
    this.p.socket.position.fromArray(pose.t, 3);
    this.p.root.position.set(this.x, this.y, 0);
    this.p.root.rotation.z = this.facing;
    this.p.root.updateMatrixWorld(true);
  }

  // Moves the player in model space (left, forward).
  shift(left, fwd) {
    const c = Math.cos(this.facing);
    const s = Math.sin(this.facing);
    this.x += fwd * c - left * s;
    this.y += fwd * s + left * c;
  }

  contacts(c, ph, w, out) {
    if (!c.contact) return;
    ph = (ph * (c.strides || 1)) % 1;
    ["l", "r"].forEach((s, i) => {
      const [a, b] = c.contact[s];
      const span = b - a >= 1 ? 2 : (b - a + 1) % 1;
      if (((ph - a + 1) % 1) < span) out[i] += w;
    });
  }

  // Carries the difference between the last output and the new pose, and
  // lets it die away on a critically damped spring.
  inertialize(dt) {
    const { cur, out, prev, offQ, offV, offT, offTV } = this;
    if (this.fresh) {
      offQ.fill(0); offV.fill(0); offT.fill(0); offTV.fill(0);
      out.q.set(cur.q); out.t.set(cur.t);
      prev.q.set(cur.q); prev.t.set(cur.t);
      this.pending = 0;
      this.fresh = false;
      return;
    }
    const inv = 1 / Math.max(dt, 1e-3);
    if (this.pending) {
      this.half = this.pending;
      this.pending = 0;
      for (let b = 0; b < this.n; b++) {
        diff(cur.q, out.q, b * 4, offQ, b * 3, 1);
        diff(prev.q, out.q, b * 4, offV, b * 3, inv);
        limit(offV, b * 3, 12);
      }
      for (let j = 0; j < 6; j++) {
        offT[j] = out.t[j] - cur.t[j];
        offTV[j] = clamp((out.t[j] - prev.t[j]) * inv, -6, 6);
      }
      // The offset's velocity should be relative to the incoming motion;
      // half of the outgoing velocity stands in for it.
      for (let j = 0; j < offV.length; j++) offV[j] *= 0.5;
      for (let j = 0; j < 6; j++) offTV[j] *= 0.5;
    }
    prev.q.set(out.q);
    prev.t.set(out.t);
    const d = (2 * LN2) / this.half;
    const e = Math.exp(-d * dt);
    const decay = (X, V) => {
      for (let j = 0; j < X.length; j++) {
        const j1 = V[j] + X[j] * d;
        X[j] = e * (X[j] + j1 * dt);
        V[j] = e * (V[j] - j1 * d * dt);
      }
    };
    decay(offQ, offV);
    decay(offT, offTV);
    for (let b = 0; b < this.n; b++) {
      const o = b * 4;
      const x = offQ[b * 3], y = offQ[b * 3 + 1], z = offQ[b * 3 + 2];
      const ang = Math.hypot(x, y, z);
      const s = ang > 1e-7 ? Math.sin(ang / 2) / ang : 0;
      const ax = x * s, ay = y * s, az = z * s, aw = Math.cos(ang / 2);
      const bx = cur.q[o], by = cur.q[o + 1], bz = cur.q[o + 2], bw = cur.q[o + 3];
      out.q[o] = aw * bx + ax * bw + ay * bz - az * by;
      out.q[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
      out.q[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
      out.q[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
    }
    for (let j = 0; j < 6; j++) out.t[j] = cur.t[j] + offT[j];
  }

  // Lets go of the overlay at once, easing into whatever is under it.
  drop(blend = 0.12) {
    this.layer = null;
    this.transition(blend);
  }

  update(dt) {
    dt = clamp(dt, 1e-4, 0.05);
    if (this.action && !this.action.c.loop && this.action.t >= this.action.c.duration) this.release(0.14);
    this.evaluate(dt);
    this.inertialize(dt);
    this.apply(this.out);
    if (this.lockFeet) this.plant(dt);
  }

  plant(dt) {
    this.feet.forEach((f, i) => {
      const [thigh, calf, foot] = f.chain;
      f.toe.getWorldPosition(vA); // the ball of the foot stays put as the heel rises
      const down = this.contact[i] > 0.6;
      if (!down) f.wait = false;
      if (down && !f.held && !f.wait) {
        f.held = true;
        f.at.copy(vA).add(f.off);
      }
      if (f.held && (!down || Math.hypot(f.at.x - vA.x, f.at.y - vA.y) > 0.25)) {
        f.held = false;
        f.wait = down; // stretched too far: replant on the next step
      }
      if (f.held) f.off.set(f.at.x - vA.x, f.at.y - vA.y, 0);
      else f.off.multiplyScalar(Math.exp(-LN2 * dt / 0.05));
      if (f.off.lengthSq() < 1e-8) return;
      foot.getWorldPosition(vT).add(f.off);
      reach(thigh, calf, foot, vT, f.len[0] * this.p.scale, f.len[1] * this.p.scale);
    });
  }
}

function rootAt(c, t) {
  const R = c.travel;
  const f = (t / c.duration) * (c.n - 1);
  const i = Math.min(c.n - 2, Math.floor(f)) * 2;
  const u = f - i / 2;
  return [R[i] + (R[i + 2] - R[i]) * u, R[i + 1] + (R[i + 3] - R[i + 1]) * u];
}

// Rotation vector taking A to B.
function diff(A, B, o, out, k, scale) {
  const ax = -A[o], ay = -A[o + 1], az = -A[o + 2], aw = A[o + 3];
  const bx = B[o], by = B[o + 1], bz = B[o + 2], bw = B[o + 3];
  let x = bw * ax + bx * aw + by * az - bz * ay;
  let y = bw * ay - bx * az + by * aw + bz * ax;
  let z = bw * az + bx * ay - by * ax + bz * aw;
  let w = bw * aw - bx * ax - by * ay - bz * az;
  if (w < 0) (x = -x), (y = -y), (z = -z), (w = -w);
  const s = Math.hypot(x, y, z);
  const m = s > 1e-8 ? ((2 * Math.atan2(s, w)) / s) * scale : 0;
  out[k] = x * m;
  out[k + 1] = y * m;
  out[k + 2] = z * m;
}

function limit(V, k, max) {
  const l = Math.hypot(V[k], V[k + 1], V[k + 2]);
  if (l > max) for (let j = 0; j < 3; j++) V[k + j] *= max / l;
}

const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1);
const vA = new THREE.Vector3(), vT = new THREE.Vector3(), H = new THREE.Vector3(), K = new THREE.Vector3(), F = new THREE.Vector3();
const D = new THREE.Vector3(), N = new THREE.Vector3(), K2 = new THREE.Vector3(), E1 = new THREE.Vector3(), E2 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), qF = new THREE.Quaternion();

function swing(bone, from, to) {
  q1.setFromUnitVectors(from.normalize(), to.normalize());
  bone.getWorldQuaternion(q2);
  bone.parent.getWorldQuaternion(q3);
  bone.quaternion.copy(q3.invert().multiply(q1.multiply(q2)));
  bone.updateMatrixWorld(true);
}

// Two-bone IK in world space; the foot keeps its world orientation.
function reach(thigh, calf, foot, target, l1, l2) {
  thigh.getWorldPosition(H);
  calf.getWorldPosition(K);
  foot.getWorldPosition(F);
  foot.getWorldQuaternion(qF);
  D.subVectors(target, H);
  const d = clamp(D.length(), 0.2, (l1 + l2) * 0.999);
  D.normalize();
  N.subVectors(K, H);
  N.addScaledVector(D, -N.dot(D)).normalize();
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  K2.copy(H).addScaledVector(D, a).addScaledVector(N, Math.sqrt(Math.max(0, l1 * l1 - a * a)));
  E1.subVectors(K, H);
  E2.subVectors(K2, H);
  swing(thigh, E1, E2);
  calf.getWorldPosition(K);
  foot.getWorldPosition(F);
  E1.subVectors(F, K);
  E2.copy(H).addScaledVector(D, d).sub(K);
  swing(calf, E1, E2);
  calf.getWorldQuaternion(q3);
  foot.quaternion.copy(q3.invert().multiply(qF));
  foot.updateMatrixWorld(true);
}
