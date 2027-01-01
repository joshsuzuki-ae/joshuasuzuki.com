// The quarterback brought down on a scramble, seen from his own helmet.
// Contact leaves the man we look out of alone, so his eye and the body
// under it are taken down here on the tackle's clock. Past the whistle
// they stay down until the game's own fall has caught up, and are then
// handed back to it.
import { newPose, copy, fkOf, toLocal } from "../../skeleton.js";
import { GROW } from "../eyes/poses.js";
import { EYE, sat, ease, lerp, eyeFrom, eyeFall, fromHelmet } from "./helmet.js";

export function createEyeFall() {
  let S = null, under = null, moved = null, now = null;

  // The body seen from inside hangs under the eye and goes with it whole.
  // Hands laid out against the camera (layers/eyes.js) come down by
  // themselves, so only what is left of the motion underneath is moved.
  function lower(m, F, N) {
    const g = m.grip && m.grip.eyes, L = F.lens, k = Math.max(1, F.scale || 1);
    const share = !g ? 1 : g.locked ? 0 : 1 - sat((g.grow - 1) / (GROW - 1));
    if (share <= 0) return;
    let { dx, dy, dz } = N;
    // The camera is carried along over the ground and keeps the height it
    // was aimed at for this frame.
    if (L && L.fwd && Math.hypot(L.x - N.was[0], L.y - N.was[1]) < 1.5 * k) dz = lerp(dz, L.z - Math.min(0.25, Math.max(0, F.ctx.eyesUp || 0)) - N.was[2], N.hold);
    if (!under || under.q.length !== m.pose.q.length) under = newPose(m.sk);
    copy(under, m.pose);
    moved = m;
    const { sk, pose, fk, frame } = m, o = toLocal({ x: 0, y: 0, face: frame.face, k: frame.k }, [dx * share, dy * share, dz * share]);
    pose.p[0] += o[0]; pose.p[1] += o[1]; pose.p[2] += o[2];
    fkOf(sk, pose, fk);
  }

  return {
    // Before anyone is posed, so that the hands follow the eye. Contact
    // tells of the tackle a frame late, before anything has moved.
    frame(F) {
      now = null;
      const s = F.play, f = F.frame, eye = F.eye;
      if (!eye || !s || !s.tackle || F.tape || F.ctx.replay || !fromHelmet(f, s)) { S = null; return; }
      const bodies = F.contact && F.contact.bodies, b = bodies && bodies.get ? bodies.get(f.eyes) : null;
      const D = b && b.role === "carrier" ? b.takedown : null;
      if (!D || !D.inside || D.t0 !== s.tackle.t0 || F.cut) { S = null; return; }
      const dead = s.phase === "dead", k = F.scale || 1;
      const since = dead ? F.ctx.deadFor || 0 : 0, lead = dead ? 0 : Math.min(0.05, F.ctx.lead || 0);
      const t = dead ? Math.max(s.t, D.t1) + since : s.t + lead;
      const p = s.qb, px = p.x + (p.vx || 0) * lead, py = p.y + (p.vy || 0) * lead;
      if (!S || S.of !== s.offense || S.t0 !== D.t0) S = { of: s.offense, t0: D.t0, up: Math.max(eye[2], (EYE.stand + EYE.sink) * k), x: eye[0] - px, y: eye[1] - py, t };
      const back = ease((since - EYE.back[0]) / (EYE.back[1] - EYE.back[0]));
      if (back >= 1) return;

      const fall = eyeFall(D, t), from = eyeFrom(D);
      const hold = ease((t - S.t) / 0.2);
      const give = ease((t - S.t) / Math.max(0.15, from - S.t)) * (D.kind === "drag" || D.kind === "dive" ? 1.3 : 1);
      const g = sat((t - D.t1) / 0.3), bounce = g > 0 && g < 1 ? 0.025 * k * Math.sin(Math.PI * g) ** 2 : 0;
      // The sway of his stride dies out once he is held.
      const stand = Math.max(lerp(eye[2], S.up, hold) - EYE.sink * k * give, Math.min(eye[2], EYE.stand * k));
      const z = lerp(stand, EYE.low * k, fall) + bounce;
      const go = EYE.travel * k * ease(fall);
      const x = lerp(eye[0], px + S.x, hold) + Math.cos(D.way) * go, y = lerp(eye[1], py + S.y, hold) + Math.sin(D.way) * go;
      const w = 1 - back, dx = (x - eye[0]) * w, dy = (y - eye[1]) * w, dz = (z - eye[2]) * w;
      now = { was: [eye[0], eye[1], eye[2]], dx, dy, dz, hold };
      eye[0] += dx; eye[1] += dy; eye[2] += dz;
    },
    // What carries over to the next frame is the body as it stood.
    intent(m) {
      if (m !== moved) return;
      moved = null;
      copy(m.prev, under);
    },
    all(F) {
      moved = null;
      if (!now) return;
      const m = F.man(F.frame.eyes), { dx, dy, dz } = now;
      if (m && m.old && m.old.eye === F.eye) {
        for (const q of [m.old.head, m.old.hc]) { q[0] += dx; q[1] += dy; q[2] += dz; }
        lower(m, F, now);
      }
    },
  };
}
