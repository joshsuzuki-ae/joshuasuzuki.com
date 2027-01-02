// Ties the fingers of hands.js to one man on the field: reads what the
// animation asks of his hands and where the ball is drawn.
import { fkOf, makeFK, P, Q, toLocal } from "../anim/skeleton.js";
import { qv, sub, norm } from "../anim/vec.js";
import { handRig, createPair, stepPair } from "./hands.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Builds the tables ahead of the first frame.
export function readyGrips(head) { for (const G of Object.values(head.grips || {})) handRig(G); }

// The fingers of a man wearing `pieces`, or null when they have none.
export function gripsOf(head, pieces) {
  const kinds = ["hand", "hand"];
  let G = null;
  for (const k of pieces) {
    const m = /^(.+)\/(hand|glove)_([lr])$/.exec(k);
    if (m && head.grips && head.grips[m[1]]) { G = head.grips[m[1]]; kinds[m[3] === "r" ? 1 : 0] = m[2]; }
  }
  return G ? { pair: createPair(handRig(G), kinds), free: [[0, 0], [0, 0]], man: null, dt: 0, snap: true, due: false, set: false } : null;
}

// What hand `i` (0 left) does away from the ball: [open, fist]. Seen from
// his own eyes a hand stays half open unless a fist is authored.
export function handShape(man, i, out = [0, 0]) {
  const I = man.intent, H = I.hands || {}, S = man.sk.sides[i], q = man.pose.q, o = S.fingers * 4;
  const curl = 2 * Math.asin(clamp((q[o] * S.curl[0] + q[o + 1] * S.curl[1] + q[o + 2] * S.curl[2]) * (q[o + 3] < 0 ? -1 : 1), -1, 1));
  let open = Math.max(H.open || 0, (H.press || 0) * 0.6, (H.reach || 0) * 0.7, I.stance === "three" ? 0.5 : 0, I.eyes ? 0.5 * smooth(0.7, 0.4, curl) : 0, smooth(-0.02, -0.3, curl) * 0.9);
  if (I.kind === "qbUnder" || I.kind === "clap") open = Math.max(open, 0.8);
  const fist = (1 - open) * Math.max(smooth(0.3, 0.85, curl) * 0.85, smooth(2.5, 6, I.speed || 0) * 0.65) * (I.down ? 0.3 : 1);
  out[0] = open; out[1] = fist;
  return out;
}

// The ball drawn beside the squad's group, if there is one.
export function findBall(group) {
  const top = group.parent;
  if (!top) return null;
  for (const c of top.children) {
    if (c === group) continue;
    const m = c.getObjectByName("football");
    if (m && m.isMesh) return m;
  }
  return null;
}

const LOOSE = /^(fly|air|fall|loose|rest|spike|spot|set)$/;
const fk = makeFK(), ball = { c: [0, 0, 0], n: [0, 0, 1], L: 0.3, hold: [0, 0], eyes: false, fit: null }, at = [null, null], turn = [null, null];

// Notes this frame's pose. Returns whether the fingers should move.
export function noteGrip(g, man, dt, snap, near) {
  if (!near && !g.pair.fresh) return false;
  g.man = man; g.dt += dt; g.snap ||= snap || !g.near; g.near = near; g.due = true;
  return true;
}
// The center over the ball before the snap.
const atSnap = (man) => man.id === "o_C" && !!man.intent.stance;
// Whether the drawn ball matters to him this frame.
export const holds = (g) => g.man.grip.on > 0.01 || g.pair.hands[0].on > 0 || g.pair.hands[1].on > 0 || atSnap(g.man);

// Moves the fingers on and writes them. mesh: the drawn ball, or null to
// take the ball at the socket. seat: six floats, how far each hand moves.
export function stepGrip(g, mesh, out, o, seat) {
  const man = g.man, { sk, pose, grip, frame } = man;
  g.due = false;
  handShape(man, 0, g.free[0]); handShape(man, 1, g.free[1]);
  // Let go of a throw, the throwing hand loosens at once.
  g.free[1][3] = man.intent.eyes && man.layer === "eyes" && grip.eyes && grip.eyes.loose ? 1 : 0;
  g.free[0][2] = g.free[1][2] = (man.intent.eyes && man.layer === "eyes" && grip.eyes && grip.eyes.wait) || 0;
  let b = null;
  const stage = (mesh && mesh.parent && mesh.parent.userData.stage) || "";
  // Before the snap the center holds the ball set on the ground, and he
  // lets go of it quickly as he comes out of his stance.
  const set = (stage === "set" || (g.set && stage === "snap")) && atSnap(man);
  if (g.set && !set) for (const h of g.pair.hands) h.quick = true;
  g.set = set;
  if (grip.on > 0.01 || set) {
    fkOf(sk, pose, fk);
    for (let i = 0; i < 2; i++) { at[i] = P(fk, sk.sides[i].hand); turn[i] = Q(fk, sk.sides[i].hand); }
    let on = set ? 1 : grip.on;
    if (mesh) {
      if (!mesh.visible || (mesh.parent && !mesh.parent.visible) || (!set && LOOSE.test(stage)) || (stage.startsWith("hold:") && stage !== `hold:${man.id}`)) on = 0;
      const w = mesh.position.toArray(), n = qv(mesh.quaternion.toArray(), [0, 1, 0]);
      ball.c = toLocal(frame, w);
      ball.n = norm(sub(toLocal(frame, [w[0] + n[0], w[1] + n[1], w[2] + n[2]]), ball.c));
      ball.L = mesh.scale.y / frame.k;
    } else {
      ball.c = P(fk, 27); ball.n = qv(Q(fk, 27), [0, 0, 1]); ball.L = (man.size || 0.31 * frame.k) / frame.k;
    }
    // Either hand closes on a ball that lies in it.
    ball.hold[0] = ball.hold[1] = on;
    ball.eyes = !!man.intent.eyes;
    // Seen from his own eyes the grip is authored hand by hand.
    const own = ball.eyes && man.layer === "eyes" && grip.eyes ? grip.eyes : null;
    ball.fit = own ? own.fit : null;
    if (own && !mesh) ball.L *= own.grow;
    if (ball.fit) for (let i = 0; i < 2; i++) if (own.fit[i]) ball.hold[i] = on * own.on[i];
    if (on > 0 && ball.L > 0.05) b = ball;
  }
  const wrote = stepPair(g.pair, at, turn, g.free, b, g.dt, g.snap, out, o);
  g.dt = 0; g.snap = false;
  for (let i = 0; i < 2; i++) for (let c = 0; c < 3; c++) seat[i * 3 + c] = g.pair.seat[i][c];
  return wrote;
}
