// Camera director for QB1.
//
// Gameplay:   const pose = director.update(state, frame, { dt, aspect, safe });
// Replay:     const replay = createReplay(state, frames, { aspect });
// Either:     applyPose(camera, pose); world.draw({ ..., focus: pose.focus, cut: pose.cut }, camera);
//
export { createInterpolator } from "./interpolate.js";
export { createClearance } from "./clearance.js";
export { createDirector, defaultSafe, eligible } from "./director.js";
export { createReplay, analyze, readTape, SHOTS } from "./replay.js";
export { applyPose, basis, project } from "./geom.js";
export { PRESETS } from "./presets.js";
