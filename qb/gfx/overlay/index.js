// Game information on the turf, drawn after grading.
//
// createOverlay({ renderer }) returns
//   update(frame, players, { look, camera, parts, out })
//                 once a frame. `frame` is what world.draw() got, and
//                 frame.art holds QB1's view fields. `players` is the
//                 animation core's output: { play, ctx, list, lead, info, cut }.
//                 `parts` is the built world and `out` what its players
//                 returned.
//   draw(renderer, camera, { depth, width, height })
//                 onto the canvas (render target null), with autoClear off.
//                 `depth` is the scene's depth texture.
//   ownsLines     true when this pass draws the scrimmage and first-down
//                 lines and the turf should not
//   dispose()
// `draw` is called on its own, so it must not rely on `this`.
export function createOverlay() {
  return { ownsLines: false, update() {}, draw() {}, dispose() {} };
}
