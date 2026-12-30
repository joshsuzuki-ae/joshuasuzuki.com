// Kicks in Situations, watched from the sideline. First Person reaches
// this through `world.parts.ball.userData.kicks`, so only the new renderer
// has it. `c` and what a stage returns are described in stage.js.

export function createKicks() {
  return {
    // Called once, just before the sideline view opens and right after the
    // kick sound has played. Read only, except where noted.
    // e: { kind: "fg" | "pat" | "punt" | "kickoff" | "onside",
    //      good, dist,            field goal and extra point (dist: fg only)
    //      los, ballX,            where the ball was before the kick
    //      over,                  the finished series' `over` (kind, oppSpot, touchback, ...)
    //      kickoff, step,         kickoff result; the possession step (punt, kickoffs)
    //      game, state,           the page's game and last snap state
    //      road, calm, world,     away side; reduced motion; the renderer's world
    //      banner, card,          result banner and sideline card elements (filled just after this call)
    //      shown(),               the sideline view now up, or null
    //      sfx(name, o), later(fn, ms), cancel(timer) }
    // Returns { react } (ms before the crowd answers; default 1000, 700 on
    // an extra point, 600 on an onside kick) to draw this kick, or null.
    start() { return null; },

    // Every sideline frame after a kick was started, once the camera is
    // placed. v: { view (the sideline view; a new object each time one
    // opens), cam, dt, now (s), w, h, world, state, extra }.
    // Fields put on `extra` join the drawn frame (focus, cheer, cut,
    // board...). Moving `cam` ({ x, y, z, yaw, pitch, roll, fov }) needs
    // extra.aimed = true. Returns what `step` gets as c.f.kick, or null.
    frame() { return null; },

    // Draws the kick while c.f.kick is set. Returns a stage, "hide" or null.
    step() { return null; },
  };
}
