// Tells the new renderer's players where the replay after the whistle
// stands, so that a sack or a tackle can play out there. `core.aftermath`
// on the renderer's side takes it (qb/gfx/anim/aftermath.js).
export function createAftermath(game) {
  return {
    // Once a frame, before the picture is drawn. `game` is { app, view,
    // picture(), carryOn, calm() }; `s` the snap's own state, `tape` what
    // the replay shows or null, `dt` seconds since the last frame.
    frame(s, tape, dt) {},
  };
}
