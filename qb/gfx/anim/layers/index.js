// Motion layers that core.js runs over its own sources. Each module's
// default export makes one layer for one core:
//
//   export default function create({ builds, theme, eyes }) { return { ...hooks }; }
//
// Every hook is optional. They run in the order listed in LAYERS, and only
// on frames that move: a held frame never reaches them. `dt` is seconds of
// the play's own clock, so slow motion slows it. `cut` is true when nothing
// may carry over from before (a cut, a scrub, a player back in view).
//
//   frame(F, dt, cut)               once a frame, before any player
//   intent(m, F, dt, cut)           after readIntent(); may change m.intent
//                                   (x, y, vx, vy, face, legs, over, why,
//                                   look, chest, bow, hands, ball, fade)
//   loco(m, inp, F, dt)             before locomotion steps; may change inp
//   run(m, F, dt)                   m.run and m.runFk, locomotion's pose
//   src(m, F, dt, B0)               m.src and m.srcFk, the bridge's pose;
//                                   B0.targets and B0.poles are its hands
//   base(m, F, dt)                  m.base and m.fk, before contact
//   hold(m, F, dt, size, below)     after contact: m.pose and m.fk. Return
//                                   true to take the ball over (the last
//                                   layer is asked first); call below()
//                                   for the usual hold. Otherwise core
//                                   closes the hands afterwards.
//   post(m, F, dt)                  m.pose and m.fk, after the hold
//   all(list, F, dt)                every posed player, before the eye guard
//
// Whoever changes a pose leaves its FK fresh (fkOf). `m.layer` names the
// layer that has him, for measuring.
//
// F: { play, ctx, holder, dt, cut, scale, ballK, loose, made, down,
//      frame (the caller's frame), tape, rewound, shift, items (driver
//      items of everyone drawn), eye, lens, windup, contact, man(id),
//      last(id) }. `eye` is the first-person eye in world yards, or null.
//      man(id) is a player already posed this frame; last(id) also finds
//      one posed the frame before. `m.lib` is his fitted clip library.
// `lens` is the camera this frame is drawn from, or null:
//   { x, y, z, fwd: [x, y, z], fov (degrees), aspect }.
// `windup` is { id, lob } while the player holds a throw down, or null.
// Read other players from F.items, F.man() or F.last(), never from F.play.defense:
// defenders the quarterback cannot see are left out of those.
import bump from "./bump.js";
import deflect from "./deflect.js";
import stance from "./stance.js";
import loco from "./loco.js";
import line from "./line.js";
import react from "./react.js";
import reach from "./catch.js";
import passer from "./passer.js";
import eyes from "./eyes.js";
import cover from "./cover.js";
import trench from "./trench.js";
import celebrate from "./celebrate.js";
import carry from "./carry.js";
import pursuit from "./pursuit.js";
import handoff from "./handoff.js";
import freeAnimation from "./free-animation.js";
import routes from "./routes.js";
import rush from "./rush.js";
import runblock from "./runblock.js";
import takedown from "./takedown.js";
import drop from "./drop.js";
import meshBack from "../mesh/back.js";

export const LAYERS = { stance, loco, routes, cover, trench, rush, runblock, line, react, celebrate, catch: reach, carry, pursuit, takedown, freeAnimation, bump, deflect, handoff, meshBack, drop, passer, eyes };
const HOOKS = ["frame", "intent", "loco", "run", "src", "base", "hold", "post", "all"];

// which: true for all, false for none, or a list of names.
export function createLayers(which, env) {
  const on = {}, errors = [];
  for (const h of HOOKS) on[h] = [];
  function make(name, create) {
    let L;
    try { L = create(env); } catch (err) { drop(name, err); return; }
    if (L) for (const h of HOOKS) if (typeof L[h] === "function") on[h].push({ name, fn: L[h].bind(L) });
  }
  // A layer that throws is dropped for good, and play goes on without it.
  function drop(name, err) {
    console.warn(`[anim] layer ${name} failed and is off:`, err);
    errors.push({ name, err });
    for (const h of HOOKS) on[h] = on[h].filter((e) => e.name !== name);
  }
  if (which) for (const name of Object.keys(LAYERS)) if (which === true || which.includes(name)) make(name, LAYERS[name]);
  return {
    on, errors, drop,
    call(h, a, b, c, d) {
      const L = on[h];
      for (let i = 0; i < L.length; i++) {
        try { L[i].fn(a, b, c, d); } catch (err) { drop(L[i].name, err); }
      }
    },
    hold(m, F, dt, size, below) {
      const L = on.hold;
      for (let i = L.length - 1; i >= 0; i--) {
        try { if (L[i].fn(m, F, dt, size, below)) return true; } catch (err) { drop(L[i].name, err); }
      }
      return false;
    },
  };
}
