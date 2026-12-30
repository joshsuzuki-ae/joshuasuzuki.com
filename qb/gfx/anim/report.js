// What core.js tells the rest of the game about each posed player, and a
// few other steps core.js takes every frame, made without working arrays
// of their own. Results are the same to the last bit.
import { damp, qnlerp } from "./locomotion/math.js";
import { rebase } from "./skeleton.js";
import { UP, LEFT, FWD } from "./vec.js";
import { v3, v4, set3, madTo, pTo, qTo, qvTo, qaTo, qmTo, get4To, normTo } from "./scratch.js";

const t = v3(), u = v3(), q = v4(), r = v4(), DOWN = [0, -1, 0];
let fx = 0.5, fy = 0.5, fk = 0.5, c = 0.5, s = 0.5, c1 = 0.5, s1 = 0.5;

const world = (v) => [fx + v[2] * c - v[0] * s, fy + v[2] * s + v[0] * c, v[1] * fk];
const way = (v) => [v[2] * c1 - v[0] * s1, v[2] * s1 + v[0] * c1, v[1]];
function at(F, i, off) {
  const g = F.gp, o = i * 3;
  qvTo(t, qTo(q, F, i), off);
  t[0] = g[o] + t[0]; t[1] = g[o + 1] + t[1]; t[2] = g[o + 2] + t[2];
  return t;
}
const hand = (F, S) => world(madTo(t, pTo(u, F, S.hand), qvTo(t, qTo(q, F, S.hand), S.fwd), S.palmLen));

export function report(m, size) {
  const sk = m.sk, F = m.fk, f = m.frame, old = m.old, held = m.grip.on > 0;
  fx = f.x; fy = f.y; fk = f.k; c1 = Math.cos(f.face); s1 = Math.sin(f.face); c = c1 * fk; s = s1 * fk;
  const hands = [hand(F, sk.sides[0]), hand(F, sk.sides[1])], h = hands[1];
  return {
    head: old ? old.head : world(at(F, 6, sk.head.top)), eye: old ? old.eye : world(at(F, 6, sk.head.eye)),
    look: way(qvTo(t, qTo(q, F, 6), FWD)),
    chest: world(at(F, 4, set3(t, 0, (sk.shoulder[1] - sk.chestAt[1]) * 0.93, 0.02))),
    hands, ball: held ? world(pTo(t, F, 27)) : [h[0], h[1], h[2]],
    // Attitude and drawn length of a held ball, in the football's terms.
    ballPose: held ? { nose: way(qvTo(t, qTo(q, F, 27), FWD)), lace: way(qvTo(t, q, DOWN)) } : null,
    ballSize: size, kind: m.it.pose.kind,
    // Ground spot under the hips, and how much the contact slot owns him.
    root: world(set3(t, F.gp[3], 0, F.gp[5])), owned: m.owned > 0 ? m.mix : 0,
    // What holds him: { kind, role, partner, clip, body }, or null.
    contact: m.owned > 0 && m.mix > 0 ? m.took : null,
  };
}

// What holds him, the same object for as long as it says the same.
export function tookOf(was, c) {
  if (!(c.kind || c.role || c.partner || c.body)) return null;
  const kind = c.kind ?? null, role = c.role ?? null, partner = c.partner ?? null, clip = c.clip ?? null, body = c.body ?? null;
  if (was && was.kind === kind && was.role === role && was.partner === partner && was.clip === clip && was.body === body) return was;
  return { kind, role, partner, clip, body };
}

// rebase() from a frame given in parts.
const from = { x: 0.5, y: 0.5, face: 0.5, k: 0.5 };
export function rebaseFrom(pose, x, y, face, k, to) {
  from.x = x; from.y = y; from.face = face; from.k = k;
  return rebase(pose, from, to);
}
export function copyFrame(o, f) { o.x = f.x; o.y = f.y; o.face = f.face; o.k = f.k; }

// Turns bone b of the pose array Q by `ang` about +Z.
export function splay(Q, b, ang) {
  const o = b * 4;
  qmTo(q, qaTo(q, FWD, ang), get4To(r, Q, o));
  Q[o] = q[0]; Q[o + 1] = q[1]; Q[o + 2] = q[2]; Q[o + 3] = q[3];
}
export const leftOf = (F, b) => normTo(t, qvTo(t, qTo(q, F, b), LEFT), UP);

// Eases the bridge's memo M toward what the hands are for.
export function easeHands(M, H, now, dt) {
  if (now) { M.pin = H.pin; M.world = H.world; M.meet = H.meet; M.press = H.press; M.open = H.open; M.reach = H.reach; return; }
  const a = damp(0.03, dt), b = damp(0.06, dt);
  M.pin = M.pin + (H.pin - M.pin) * a; M.world = M.world + (H.world - M.world) * a;
  M.meet = M.meet + (H.meet - M.meet) * b; M.press = M.press + (H.press - M.press) * b;
  M.open = M.open + (H.open - M.open) * b; M.reach = M.reach + (H.reach - M.reach) * b;
}

// What bridge() is told about a player seen from outside.
const told = { about: [0.5, 0.5], down: 0.5, leanOnly: true, eyes: null };
export function toldOf(x, y, down, leanOnly) {
  told.about[0] = x; told.about[1] = y; told.down = down; told.leanOnly = leanOnly;
  return told;
}

// Keeps an arm's turns while it is solved, then mixes the two.
const kept = new Float32Array(20), ids = [0, 0, 0, 0, 0];
export function keepArm(Q, S) {
  ids[0] = S.arm.a; ids[1] = S.arm.b; ids[2] = S.hand; ids[3] = S.fingers; ids[4] = S.pad;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) kept[i * 4 + j] = Q[ids[i] * 4 + j];
}
export function mixArm(Q, w) {
  for (let i = 0; i < 5; i++) qnlerp(Q, ids[i] * 4, kept, i * 4, Q, ids[i] * 4, i === 3 ? 0 : w);
}
