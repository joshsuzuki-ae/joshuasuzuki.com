// Lays contact over the renderer prototype's players. In its characters.js:
//
//   const contact = createContactLayer(data.clips);
//   ...at the end of update(), before `return info`:
//   contact.update({ state: s, dt, scale, deadFor }, men, info);
//
// `men` maps player ids to { name, root, bones }; `info` holds the points
// players.js uses to place the ball. Replays are left to the renderer,
// because its replay state carries no block or tackle details.
import { createDirector } from "./director.js";
import { apply, readPose } from "./bind.js";
import { loadClips } from "./loco.js";
import { B, SIDES, fwdOf, fromLocal } from "./rig.js";
import { APPROACHES, DEFAULT, init } from "./approaches/index.js";

export function createContactLayer(glbClips, approach = APPROACHES[DEFAULT]) {
  const clips = loadClips(glbClips), before = new Map();
  if (approach === APPROACHES.keyed) init(); // before play, so the first block does not hitch
  let dir = null, state = null, size = 0, at = 0;
  const ballCarrier = (s) => (s.phase === "yac" ? s.carrier : s.phase === "live" ? s.qb.id : null);
  return {
    get pairs() { return dir ? dir.pairs : new Map(); },
    update({ state: s, dt, scale = 1, deadFor = 0 }, men, info) {
      // Replays restart contact; the renderer's own `cut` cannot decide
      // this, since players.js raises it on every frame after the whistle.
      if (s.tape) { state = null; return; }
      const now = s.t + deadFor;
      if (s.offense !== state || scale !== size || now < at - 0.05) {
        if (dir) dir.reset();
        before.clear(); dir = createDirector(approach, { clips, scale }); state = s.offense; size = scale;
        // Arriving well after the whistle, show the men already down.
        for (let k = 0.1; k < Math.min(deadFor, 2.5); k += 0.1) dir.update(0.1, s, null);
      }
      at = now;
      if (s.phase === "presnap") return;
      const seen = (id) => men.has(id) && men.get(id).root.visible;
      const poseOf = (id, { prior } = {}) => {
        const me = men.get(id);
        if (!me) return null;
        const P = readPose(me), b = prior && before.get(id);
        return b ? fromLocal(P, b, b.root, b.yaw) : P;
      };
      for (const [id, P] of dir.update(dt, s, poseOf)) {
        if (!seen(id)) continue;
        // Keep the culling sphere around the body however far it fell.
        apply(men.get(id), P, true);
        const it = info.get(id);
        if (it) Object.assign(it, { head: P.at(B.head, [0, 0.2, 0.02]), eye: P.at(B.head, [0, 0.05, 0.1]), look: fwdOf(P.q[B.head]), chest: P.at(B.spine_03, [0, 0.2, 0]), hands: [P.p[SIDES[1].hand], P.p[SIDES[0].hand]], ball: P.p[B.socket_ball] });
      }
      if (s.phase === "dead") return;
      // Remember who might go down next frame.
      const holder = ballCarrier(s), c = holder ? s.byId[holder] : null;
      before.clear();
      if (c) for (const p of [c, ...s.defense]) {
        const me = men.get(p.id);
        if (!me || (p !== c && Math.hypot(p.x - c.x, p.y - c.y) > 4)) continue;
        before.set(p.id, { rot: me.bones.map((b) => b.quaternion.toArray()), pelvis: me.bones[1].position.toArray(), socket: me.bones[B.socket_ball].position.toArray(), root: me.root.position.toArray(), yaw: me.root.rotation.z - Math.PI / 2 });
      }
    },
  };
}
