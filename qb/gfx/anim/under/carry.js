// What the carry tells the drawn fingers and ball beyond its pose: a
// larger ball, fingers laid out hand by hand, laces that must stay under
// them. It is read off the grip (`grip.eyes`, layers/eyes.js) and eased
// in with the hand-over.
import { EYES } from "../core.js";
import createEyes from "../layers/eyes.js";
import { CARRY, THROWS } from "../layers/eyes/poses.js";
import { createGrip } from "../grip.js";
import { createIntent } from "../intent.js";
import { newPose, makeFK, fkOf } from "../skeleton.js";
import { clamp } from "../locomotion/math.js";

const sane = (x) => (Number.isFinite(x) && x > 0.5 && x < 2 ? x : 1);
const told = (m) => (m && m.layer === "eyes" && m.grip && m.grip.eyes) || null;

// Where in the picture the carry cocks the ball for a throw.
export const COCKED = THROWS.bullet.cock.at;

// How much larger than the core's own ball the carry draws it.
export const growOf = (m) => (told(m) ? sane(told(m).grow) : 1);
// Whether the carry keeps one end of the ball leading, whatever came before.
export const lockedOf = (m) => !!(told(m) && told(m).locked);
// Radians the carry rolls the drawn ball off its socket.
export const showOf = (m) => (lockedOf(m) && Number.isFinite(told(m).show) ? told(m).show : 0);

// The growth the carry will ask for, found by posing a body of its own
// with a separate copy of the eyes layer. 1 when that cannot be told.
export function foreseen({ builds, theme, opts, man, f, d, size }) {
  try {
    const L = createEyes({ builds, theme, eyes: { ...EYES, ...opts.eyes } });
    if (!L || !L.hold) return 1;
    const s = d.play, qb = s.qb, eye = [qb.x, qb.y, 1.75 * (f.scale || 1)], dt = 1 / 60;
    const intent = createIntent();
    Object.assign(intent, { eyes: true, kind: "pocket", why: "eyes", x: qb.x, y: qb.y, face: Math.PI / 2 });
    intent.ball.held = true; intent.ball.on = 1; intent.ball.style = "eyes"; intent.ball.both = 1;
    const m = { id: qb.id, build: man.build, sk: man.sk, splay: man.splay, it: { ...man.it }, intent, seed: 0, frame: { x: qb.x, y: qb.y, face: Math.PI / 2, k: man.frame.k },
      pose: newPose(man.sk), fk: makeFK(), grip: createGrip(), tick: 0, cut: true, dt, size, layer: "", eyes: true };
    fkOf(m.sk, m.pose, m.fk);
    const F = { play: s, ctx: d.ctx, holder: d.holder, dt, cut: true, scale: f.scale || 1, ballK: f.ballScale || f.scale || 1, frame: f, tape: null, rewound: false, shift: 0,
      items: d.list, eye, lens: null, windup: null, contact: null, loose: d.loose };
    if (L.frame) L.frame(F, dt, true);
    if (L.intent) L.intent(m, F, dt, true);
    if (!L.hold(m, F, dt, size / m.frame.k, () => {})) return 1;
    m.size = size;
    if (L.all) L.all([m], F, dt);
    return sane((m.size / size) * growOf(m));
  } catch {
    return 1;
  }
}

// The carry's own fingers, closed on the ball from the snap on, so that
// nothing switches on the way over. The ball's size is already grown.
export const fingers = () => ({ on: [1, 1], fit: [CARRY.l.fit, CARRY.r.fit], grow: 1, show: 0, locked: true });

// Gives the stand-in's grip what the carry tells, `g` of the way in. A
// hand the carry lets go of keeps holding with fingers of its own until
// halfway. The roll off the socket is already in the stand-in's pose.
export function pass(grip, real, g, holding) {
  const E = told(real);
  if (!E) return;
  const keep = holding ? 1 - g : 0, on = E.on || [1, 1];
  const fit = Array.isArray(E.fit) && g < 0.5 ? E.fit.map((x, i) => (on[i] < 0.5 ? null : x)) : E.fit;
  grip.eyes = { ...E, on: on.map((x) => clamp(Math.max(x, keep), 0, 1)), fit, show: 0, wait: 0 };
}
