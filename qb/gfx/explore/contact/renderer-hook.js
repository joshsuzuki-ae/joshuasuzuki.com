// Lays contact over the renderer prototype's players. In its characters.js:
//
//   const contact = createContactLayer(data.clips);
//   ...at the end of update(), before `return info`:
//   contact.update({ state: s, dt, scale, deadFor, lead }, men, info);
//
// `men` maps player ids to { name, root, bones }; `info` holds the points
// players.js uses to place the ball. Frames of a replay are drawn from
// what the live play recorded. `contact.bodies` says where bodies are.
import { createSession } from "./director.js";
import { apply, readPose } from "./bind.js";
import { loadClips } from "./loco.js";
import { B, SIDES, fwdOf } from "./rig.js";
import { APPROACHES, DEFAULT, init } from "./approaches/index.js";

export function createContactLayer(glbClips, approach = APPROACHES[DEFAULT], opts = {}) {
  if (approach === APPROACHES.keyed) init(); // before play, so the first tackle does not hitch
  const session = createSession(approach, { clips: loadClips(glbClips), ...opts });
  return {
    get pairs() { return session.pairs; },
    get slots() { return session.slots; },
    get bodies() { return session.bodies; },
    get recording() { return session.recording; },
    reset: session.reset,
    update(f, men, info) {
      for (const [id, { shown: P }] of session.update(f, (id) => (men.has(id) ? readPose(men.get(id)) : null))) {
        const me = men.get(id);
        if (!me || !me.root.visible) continue;
        // Keep the culling sphere around the body however far it fell.
        apply(me, P, true);
        const it = info.get(id);
        if (it) Object.assign(it, { head: P.at(B.head, [0, 0.2, 0.02]), eye: P.at(B.head, [0, 0.05, 0.1]), look: fwdOf(P.q[B.head]), chest: P.at(B.spine_03, [0, 0.2, 0]), hands: [P.p[SIDES[1].hand], P.p[SIDES[0].hand]], ball: P.p[B.socket_ball] });
      }
    },
  };
}
