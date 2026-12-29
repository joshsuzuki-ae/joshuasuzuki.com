// The contact slot. A system that owns two-player contact plugs in as
// createCore({ contact }) or core.setContact(system), where system is
//
//   update(view) -> Map id -> { pose, frame?, w?, mask?, keepBall? } | null
//   reset?()
//
// view:  { state, ctx, holder, dt, cut, scale, list, get(id) }
//        `dt` is play time, 0 on a held frame. After `cut` nothing carries
//        over. Each man in `list` has id, build, it (the game's item),
//        intent, frame { x, y, face, k }, sk, base (the pose he would have)
//        and fk of that base, and prev with `before`: last frame's pose and
//        frame. get(id) is null for a man who is hidden or seen from inside.
// pose:  { q, p, c, s? } in the shared 28-bone order. `q` holds local
//        rotations, `p` the pelvis, `s` the ball socket from hand_r.
// frame: root the pose stands in, if not the man's own.
// w:     0..1, default 1. mask: share per bone (see MASKS).
// keepBall: leave socket and grip as the pose has them. Otherwise the ball
//        stays at the pose's socket and the hands close on it.
//
// A man left out at once, while still weighted, eases out over 0.25 s.
import { BONES, NB, newPose, P, toWorld } from "./skeleton.js";
import { readGlb } from "./gltf.js";

const maskOf = (f) => Float32Array.from(BONES, (n, i) => (i ? f(n) : 0));
export const MASKS = {
  all: maskOf(() => 1),
  upper: maskOf((n) => (n === "spine_01" ? 0.5 : n === "spine_02" ? 0.8 : /pelvis|thigh|calf|foot|^ball/.test(n) ? 0 : 1)),
  arms: maskOf((n) => (/clavicle|arm|hand|fingers|pad|socket/.test(n) ? 1 : 0)),
  lower: maskOf((n) => (/pelvis|thigh|calf|foot|^ball/.test(n) ? 1 : 0)),
};
export const worldOf = (man, bone) => toWorld(man.frame, P(man.fk, bone));

// Fills the slot with the director of the contact exploration. `mods` holds
// { createDirector, Pose, toLocal, fromLocal }, `approach` one of
// its approaches and `clips` its loaded clips.
export function adoptDirector(mods, approach, clips, { stay = Infinity, tackles = true } = {}) {
  const { createDirector, Pose, toLocal, fromLocal } = mods;
  const mine = new Map(), out = new Map();
  let dir = null, stream = null, size = 0, downFor = 0;
  const slotOf = (m) => {
    let o = mine.get(m.id);
    if (!o) mine.set(m.id, (o = { pose: newPose(m.sk), frame: { x: 0, y: 0, face: 0, k: 1 }, w: 1, L: undefined, P: new Pose(m.build) }));
    return o;
  };
  const read = (m, pose, f) => {
    const o = slotOf(m);
    o.P.k = f.k;
    return fromLocal(o.P, { rot: pose.q, pelvis: Array.from(pose.p), socket: Array.from(pose.s) }, [f.x, f.y, 0], f.face);
  };
  const reset = () => { if (dir) dir.reset(); dir = null; stream = null; out.clear(); downFor = 0; };
  return {
    get pairs() { return dir ? dir.pairs : new Map(); },
    reset,
    update(v) {
      const s = v.state;
      out.clear();
      // Replay tapes carry no block or tackle details.
      if (s.phase === "presnap" || s.tape || v.ctx.replay) { if (dir) reset(); return out; }
      if (v.cut || !dir || s.offense !== stream || v.scale !== size) {
        reset();
        // Joining after the whistle there is no tackle left to start.
        if (s.phase === "dead") return out;
        dir = createDirector(approach, { clips, scale: v.scale });
        stream = s.offense; size = v.scale;
      }
      const poses = dir.update(v.dt, s, (id, { prior } = {}) => {
        const m = v.get(id);
        if (!m) return null;
        return prior ? read(m, m.prev, m.before) : read(m, m.base, m.frame);
      });
      if (s.phase === "dead") downFor += v.dt;
      for (const [k, o] of dir.pairs) {
        const a = v.get(o.a.id), b = v.get(o.b.id);
        let drop = !a || !b;
        // Hand both back once the game has them getting up.
        if (!drop && o.kind !== "block") drop = !tackles || downFor > stay || (downFor > 1.2 && (!a.intent.down || !b.intent.down || a.intent.key === "up" || b.intent.key === "up"));
        if (drop) {
          o.c.dispose(); dir.pairs.delete(k);
          poses.delete(o.a.id); poses.delete(o.b.id);
        }
      }
      for (const [id, X] of poses) {
        const m = v.get(id);
        if (!m) continue;
        const o = slotOf(m), L = (o.L = toLocal(X, o.L));
        o.pose.q.set(L.rot.subarray(0, NB * 4)); o.pose.p.set(L.pelvis); o.pose.s.set(L.socket);
        Object.assign(o.frame, { x: L.x, y: L.y, face: L.yaw, k: X.k });
        out.set(id, o);
      }
      return out;
    },
  };
}

// Loads that exploration from the folder it is served from.
export async function loadDirector(base, { approach = null, ...opts } = {}) {
  // The module lives outside this folder and may not be deployed with it.
  const at = (f) => import(new URL(f, base).href);
  const [d, rig, ap, loco, glb] = await Promise.all([at("director.js"), at("rig.js"), at("approaches/index.js"), at("loco.js"), readGlb(new URL("../render/assets/characters/animations.glb", import.meta.url).href)]);
  const clips = loco.loadClips(glb.clips), mods = { ...rig, createDirector: d.createDirector };
  return () => adoptDirector(mods, ap.APPROACHES[approach || ap.DEFAULT], clips, opts);
}
