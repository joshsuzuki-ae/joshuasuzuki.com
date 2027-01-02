// The push and give inside a held block, as the picture shows it. The
// simulation keeps it on the fight's record (fightSway in
// sim/solid-read.js); every view adds it to where the man stands, at the
// moment shown, live or on a tape.
import { fightSways } from "../sim/solid-read.js";

export function createSwayed() {
  const at = new Map();
  let live = false;
  return {
    // Once a frame, before anyone is placed. `t`: the moment drawn.
    frame(play, t) {
      fightSways(play, t, at);
      live = play.phase !== "dead";
    },
    get: (id) => at.get(id) || null,
    // Moves a drawn man there, and gives his legs that pace.
    add(it) {
      const o = at.size ? at.get(it.p.id) : null;
      if (!o) return;
      it.x += o.x;
      it.y += o.y;
      if (live) it.swayV = [o.vx, o.vy];
    },
    // Where `p` is drawn, for what is drawn under him.
    x: (p, x) => (at.size && at.has(p.id) ? x + at.get(p.id).x : x),
    y: (p, y) => (at.size && at.has(p.id) ? y + at.get(p.id).y : y),
    // `spaced` with what is left of it at the whistle, so that a man
    // walking off (createAfter) starts from where he was drawn.
    with(spaced) {
      return {
        get(id) {
          const a = spaced.get(id), o = at.size ? at.get(id) : null;
          return o ? [(a ? a[0] : 0) + o.x, (a ? a[1] : 0) + o.y] : a;
        },
        gliding: (id) => spaced.gliding(id),
      };
    },
  };
}
