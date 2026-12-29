// The contact slot. A system that owns two-player contact plugs in as
// createCore({ contact }) or core.setContact(system), where system is
//
//   update(view) -> Map id -> { pose | local, frame?, w?, mask?, keepBall? } | null
//   reset?()
//
// It runs once per drawn frame, after every body is posed and before the
// hands close on the ball.
//
// view:
//   state    the moment being drawn (during a replay, rebuilt from it)
//   live     the simulation state as given; frame: the caller's frame, where
//            a game may pass along what it recorded for replays
//   ctx      the game's motion context; holder: who has the ball
//   dt       seconds of play time. Frozen frames are not sent.
//   cut      true on a break in time: a restart, a seek, a skip to the end.
//            Never true merely because play went on past the whistle.
//   rewound  the break was a seek within the same play
//   replay   whether this is a replay; tape: the caller's tape, or null
//   deadFor  seconds since the whistle; scale: the frame's figure scale
//   list     the men drawn; get(id) is one of them, or null for a man who
//            is hidden or seen from inside
// A man offers id, build, it (the game's item), intent, sk, frame
// { x, y, face, k }, `cut`, `base` (the pose he would have) with its `fk`, `prev`
// and `before` (last frame's drawn pose and frame), and `sim` and
// `simBefore` (his simulated [x, y] now and a frame ago).
//
// Each result is one of:
//   pose     { q, p, c, s? } in the shared 28-bone order. `q` holds local
//            rotations, `p` the pelvis, `c` foot contact, `s` the ball
//            socket from hand_r. `frame` is the root it stands in, if not
//            the man's own.
//   local    { rot, pelvis, socket, x, y, yaw, k? }: what toLocal() of the
//            contact module returns.
// w: 0..1, default 1. mask: share per bone (see MASKS). keepBall: leave the
// socket and grip as given. Otherwise the ball stays at the given socket
// and the hands close on it.
//
// Also read when present, as the contact module's slot gives them:
//   mix      how much of him contact owns (0..1) when the pose comes mixed
//            with w at 1. Only reported; w alone sets the blend.
//   kind, role, partner, clip, body   reported with him. "anticipate",
//            "help" and "chip" give way while he catches, throws or falls
//            (`over` may say so outright), and a man whose partner is the
//            one seen from inside is left alone.
//   system.bodies  Map id -> { pelvis, head, feet, hands?, down } in world
//            yards, or system.lying(list) -> flat [head, hips, feet x, y...]
// `view.replay` is also true after the whistle when the frame has
// `contactReplay: true`, or shows a copy of the live state straight after
// a replay. A system that throws is dropped and the men go on without it.
//
// A man left out at once, while still weighted, eases out over 0.25 s.
import { BONES, P, toWorld } from "./skeleton.js";
import { readGlb } from "./gltf.js";

const maskOf = (f) => Float32Array.from(BONES, (n, i) => (i ? f(n) : 0));
export const MASKS = {
  all: maskOf(() => 1),
  upper: maskOf((n) => (n === "spine_01" ? 0.5 : n === "spine_02" ? 0.8 : /pelvis|thigh|calf|foot|^ball/.test(n) ? 0 : 1)),
  arms: maskOf((n) => (/clavicle|arm|hand|fingers|pad|socket/.test(n) ? 1 : 0)),
  lower: maskOf((n) => (/pelvis|thigh|calf|foot|^ball/.test(n) ? 1 : 0)),
};
export const worldOf = (man, bone) => toWorld(man.frame, P(man.fk, bone));

// The form bind.js `readPose` hands to `fromLocal`.
export const localOf = (pose, f, k = f.k) => ({ rot: pose.q, pelvis: Array.from(pose.p), socket: Array.from(pose.s), x: f.x, y: f.y, yaw: f.face, k });

// Fills the slot with the contact module's director.
//   mods: { createDirector, Pose, toLocal, fromLocal }
//   make(view): builds the director, in place of
//     createDirector(approach, { clips, scale }).
//   replays: also run during replays. The director is then made anew on
//     every cut, so `make` can start it at that moment. Without it replays
//     stay on this layer's own poses.
//   step(dir, view, poseOf): runs a frame, in place of
//     dir.update(view.dt, view.state, poseOf). Returns Map id -> Pose.
export function adoptDirector(mods, approach, clips, { replays = false, make = null, step = null } = {}) {
  const { createDirector, Pose, toLocal, fromLocal } = mods;
  const mine = new Map(), out = new Map();
  let dir = null, stream = null, size = 0, wasReplay = false;
  const slotOf = (m) => {
    let o = mine.get(m.id);
    if (!o || o.build !== m.build) mine.set(m.id, (o = { build: m.build, local: undefined, P: new Pose(m.build) }));
    return o;
  };
  const read = (m, pose, f, at) => {
    const o = slotOf(m), L = localOf(pose, f);
    o.P.k = f.k;
    fromLocal(o.P, L, [f.x, f.y, 0], f.face);
    // The director carries an entry pose along from the simulated spot,
    // which can differ from where the body is drawn.
    o.P.root = [at[0], at[1], 0];
    return o.P;
  };
  const reset = () => { if (dir && dir.reset) dir.reset(); dir = null; stream = null; out.clear(); };
  return {
    get pairs() { return (dir && dir.pairs) || new Map(); },
    reset,
    update(v) {
      const s = v.state, replay = v.replay || !!s.tape;
      out.clear();
      if (s.phase === "presnap" || (replay && !replays)) { if (dir) reset(); return out; }
      if (v.cut || !dir || s.offense !== stream || v.scale !== size || replay !== wasReplay) {
        reset();
        // A plain director joining after the whistle has no tackle to start.
        if (!make && s.phase === "dead") return out;
        dir = make ? make(v) : createDirector(approach, { clips, scale: v.scale });
        if (!dir) return out;
        stream = s.offense; size = v.scale; wasReplay = replay;
      }
      const poseOf = (id, { prior } = {}) => {
        const m = v.get(id);
        if (!m) return null;
        return prior && !m.cut ? read(m, m.prev, m.before, m.simBefore) : read(m, m.base, m.frame, m.sim);
      };
      const poses = step ? step(dir, v, poseOf) : dir.update(v.dt, s, poseOf);
      if (poses) for (const [id, X] of poses) {
        const m = v.get(id);
        if (!m) continue;
        const o = slotOf(m);
        o.local = toLocal(X, o.local);
        o.local.k = X.k;
        out.set(id, o);
      }
      return out;
    },
  };
}

// Loads the contact module from the folder it is served from.
export async function loadDirector(base, { approach = null, ...opts } = {}) {
  // The module lives outside this folder and may not be deployed with it.
  const at = (f) => import(new URL(f, base).href);
  const [d, rig, ap] = await Promise.all([at("director.js"), at("rig.js"), at("approaches/index.js")]);
  if (ap.init) await ap.init();
  const name = approach || ap.DEFAULT;
  let clips = null;
  if (name !== "keyed") {
    const [loco, glb] = await Promise.all([at("loco.js"), readGlb(new URL("../render/assets/characters/animations.glb", import.meta.url).href)]);
    clips = loco.loadClips(glb.clips);
  }
  const mods = { ...rig, createDirector: d.createDirector };
  return () => adoptDirector(mods, ap.APPROACHES[name], clips, opts);
}
