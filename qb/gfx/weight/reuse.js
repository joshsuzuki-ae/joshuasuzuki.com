// Calls this module takes in a world's life (perf/hooks.js lists them).
// world.weight.lean says whether the lighter picture is asked for.
//
// Less work for three.js on each player, with the same picture: one
// setup serves a run of players (direct-players.js). First Person only.
import { FULL } from "../../js/gameday/weight.js";
import { createDirectPlayers } from "./direct-players.js";

export function hooks(world) {
  const weight = world && world.weight, renderer = world && world.renderer;
  if (!weight || weight === FULL || !renderer || !renderer.isWebGLRenderer) return {};
  let players = null, of = null;
  const drop = (b) => {
    if (!players || (b && b !== of)) return;
    const was = players;
    players = of = null;
    was.dispose();
  };
  return {
    get players() { return players; },
    ready(b, job) {
      drop();
      const squad = b.players && b.players.squad, P = job.data && job.data.players && job.data.players.anim;
      // Only the packed players (players/squad.js).
      if (!squad || !squad.men || !P || !P.data || !P.data.pack) return;
      try { players = createDirectPlayers({ renderer, scene: world.scene, squad }); of = b; } catch (e) {
        console.warn("[gfx] direct: three.js draws every player:", e);
        drop();
      }
    },
    graded(b) { if (players && b === of) players.forget(); },
    failed: (b) => drop(b),
    freeing: (b) => drop(b),
    dispose: () => drop(),
  };
}
