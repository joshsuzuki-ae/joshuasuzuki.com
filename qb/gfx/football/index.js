// A self-contained football for any three.js renderer, in yards with z up.
// The spiral, handover and model take another `up`; `ballistic` is z-up only.
//
//   import { createFootball, ballistic, drawnPath, spiralPose, SPIRALS } from "./index.js";
//   const ball = createFootball(THREE);
//   scene.add(ball.group);
//   const path = drawnPath(ballistic({ from, to, T, vz0 }), { offset });
//   // each frame, t seconds after release:
//   ball.show({ at: path.at(t), pose: spiralPose(SPIRALS.touch, path.vel(t), t, T) });
export * from "./shape.js";
export * from "./flight.js";
export { makeSkin, LEATHER, LACE_COLOR } from "./skin.js";
export { createHandover } from "./handover.js";
export { createFootball, forgetSkins, createTrail, footballGeometry, FOOTBALL_LENGTH } from "./model.js";
