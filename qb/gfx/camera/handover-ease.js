// Carries bodies across the handover from the tape into the broadcast
// ending or the All-22 aftermath. The ending is drawn as live play on a copy of the state, and
// some of what poses the players starts over there: a man knocked down
// just before the whistle begins his fall again from standing, and a
// teammate steered round the quarterback loses that detour at once.
// Whoever jumps in the first moments of the ending keeps, for that frame,
// the body he was drawn with, and eases out of it from there.
import { NB, makeFK, newPose, copy, blend, fkOf, rebase, toWorld, toLocal, P, at } from "../anim/skeleton.js";
import { qm, qi, qa, qs, get3, get4, put3, put4, ID, UP } from "../anim/vec.js";

const WATCH = 0.35; // seconds into the ending in which a jump is caught
const EARLY = 0.06; // the handover itself, when smaller jumps count
const JUMP = 0.2, LATE = 0.4; // yards beyond his own run, early and later
const FAR = 3; // further than this is no jump to ease
const EASE = 0.35; // seconds a pose takes to come round
const LOW = 0.3; // yards a faller would be lifted to count as already down
const RISE = 0.12; // yards such a faller may be lifted on the way
const SETTLE = [0.5, 0.9]; // when he is let go regardless
const PACE = 2.6; // most of the way out of the held pose a second
const BACK = 0.8; // yards a second a bystander drifts back

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// One per animation core. Returns (men, F, dt), to run on the finished
// poses of each frame that asks for it.
export function createHandover() {
  const fk = makeFK(), fk2 = makeFK();
  let of = null, men = new Map();

  const marks = (m, pose, f, k = fk) => {
    fkOf(m.sk, pose, k);
    return { head: toWorld(f, at(k, 6, m.sk.head.top)), hips: toWorld(f, P(k, 1)) };
  };

  // How far `b` is from `a` beyond the step (sx, sy) he was taking.
  function beyond(a, b, sx, sy) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], s2 = sx * sx + sy * sy;
    const u = s2 > 1e-10 ? Math.min(1.25, Math.max(0, (dx * sx + dy * sy) / s2)) : 0;
    return Math.hypot(dx - sx * u, dy - sy * u, dz);
  }

  function catchUp(e, m, was, now, sx, sy, falls, scale) {
    // Where he would be drawn had nothing jumped.
    const from = { ...m.before, x: m.before.x + sx, y: m.before.y + sy };
    const old = rebase(copy(e.old || (e.old = newPose(m.sk)), m.prev), from, m.frame);
    const lift = now.head[2] - was.head[2];
    e.age = 0;
    if (falls && (e.held || lift > LOW * scale)) {
      e.held = true; e.w = 0; e.at = { ...m.frame }; e.z = was.head[2]; e.hips = now.hips;
      e.dq = null; e.keep = [0, 0];
      return;
    }
    e.held = false;
    const yaw = qa(UP, m.frame.face);
    e.dq ||= new Float32Array(NB * 4);
    for (let i = 1; i < NB; i++) {
      let a = get4(old.q, i * 4), b = get4(m.pose.q, i * 4);
      if (i === 1) { a = qm(yaw, a); b = qm(yaw, b); }
      put4(e.dq, i * 4, qm(a, qi(b)));
    }
    const o = toWorld(m.frame, get3(old.p, 0)), n = toWorld(m.frame, get3(m.pose.p, 0));
    const dx = o[0] - n[0], dy = o[1] - n[1];
    if (falls) { e.d = [dx, dy, o[2] - n[2]]; e.keep = [0, 0]; }
    else { e.d = [0, 0, o[2] - n[2]]; e.keep = [dx, dy]; }
    e.c = [old.c[0] - m.pose.c[0], old.c[1] - m.pose.c[1]];
  }

  function apply(e, m, now, dt, scale) {
    const f = m.frame, pose = m.pose;
    if (e.held) {
      // Stays as low as he was until his fall comes down to him.
      const rise = now.head[2] - e.z;
      const free = rise > RISE * scale ? (RISE * scale) / rise : 1;
      const want = Math.min(smooth(0, 0.4, e.age), Math.max(free, smooth(SETTLE[0], SETTLE[1], e.age)));
      e.w = Math.max(e.w, Math.min(want, e.w + PACE * dt));
      if (e.w >= 1) { e.held = false; return; }
      const from = { ...e.at, x: e.at.x + now.hips[0] - e.hips[0], y: e.at.y + now.hips[1] - e.hips[1] };
      const tmp = rebase(copy(e.tmp || (e.tmp = newPose(m.sk)), e.old), from, f);
      blend(pose, tmp, pose, smooth(0, 1, e.w));
      fkOf(m.sk, pose, m.fk);
      return;
    }
    const k = e.dq ? 1 - smooth(0, EASE, e.age) : 0;
    if (!k) e.dq = null;
    const far = Math.hypot(e.keep[0], e.keep[1]);
    if (far > 0) { const r = Math.max(0, 1 - (BACK * scale * dt) / far); e.keep = [e.keep[0] * r, e.keep[1] * r]; }
    if (!k && !far) return;
    let dx = e.keep[0], dy = e.keep[1], dz = 0;
    if (k) {
      const yaw = qa(UP, f.face), back = qi(yaw);
      for (let i = 1; i < NB; i++) {
        const d = qs(ID, get4(e.dq, i * 4), k), q = get4(pose.q, i * 4);
        put4(pose.q, i * 4, i === 1 ? qm(back, qm(d, qm(yaw, q))) : qm(d, q));
      }
      dx += e.d[0] * k; dy += e.d[1] * k; dz = e.d[2] * k;
      pose.c[0] += e.c[0] * k; pose.c[1] += e.c[1] * k;
    }
    const w = toWorld(f, get3(pose.p, 0));
    put3(pose.p, 0, toLocal(f, [w[0] + dx, w[1] + dy, Math.max(Math.min(w[2], 0.1 * scale), w[2] + dz)]));
    fkOf(m.sk, pose, m.fk);
  }

  return function handover(list, F, dt) {
    const f = F.frame, t = f.deadFor || 0, scale = F.scale || 1;
    if (of !== f.state) { of = f.state; men = new Map(); }
    if (F.cut) { men.clear(); return; }
    const watching = t <= WATCH;
    if (!watching && !men.size) return;
    for (const m of list) {
      if (m.cut || m.eyes) { men.delete(m.id); continue; }
      let e = men.get(m.id);
      if (!e && !watching) continue;
      const now = { head: toWorld(m.frame, at(m.fk, 6, m.sk.head.top)), hips: toWorld(m.frame, P(m.fk, 1)) };
      let caught = false;
      if (watching) {
        const first = !e;
        if (first) men.set(m.id, (e = { was: marks(m, m.prev, m.before, fk2), age: 0, held: false, dq: null, keep: [0, 0] }));
        const p = m.it.p, I = m.intent, step = first ? Math.max(dt, 1 / 60) : dt;
        const vx = first ? p.vx || 0 : I.vx, vy = first ? p.vy || 0 : I.vy;
        const sx = vx * step, sy = vy * step;
        const jump = Math.max(beyond(e.was.head, now.head, sx, sy), beyond(e.was.hips, now.hips, sx, sy));
        const limit = (t <= EARLY ? JUMP : LATE) * scale * Math.max(1, dt * 40);
        if (jump > limit && jump < FAR * scale) {
          const falls = !!(F.ctx.fallers && F.ctx.fallers.has(m.id));
          const was = first ? e.was : marks(m, m.prev, m.before, fk2);
          catchUp(e, m, was, now, falls ? 0 : sx, falls ? 0 : sy, falls, scale);
          caught = true;
        }
      }
      e.was = now;
      if (!caught) e.age += dt;
      if (e.held || e.dq || e.keep[0] || e.keep[1]) apply(e, m, now, caught ? 0 : dt, scale);
      else if (!watching) men.delete(m.id);
    }
  };
}
