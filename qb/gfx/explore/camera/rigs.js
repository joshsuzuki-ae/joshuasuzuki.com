// Every gameplay camera under comparison behind one call:
// makeRig(name)(state, frame, { dt, aspect, safe, cut }) -> pose.
import { cameraGoal, easePose } from "../../../js/gameday/rigs.js";
import { createDirector, defaultSafe } from "./director.js";
import { createProtoCamera } from "./baseline-proto.js";
import { PRESETS } from "./presets.js";

export const RIG_NAMES = ["current", "prototype", ...Object.keys(PRESETS)];
export const rigLabel = (n) => (n === "current" ? "QB1 today" : n === "prototype" ? "Render prototype" : (PRESETS[n] || {}).label || n);

export function makeRig(name, { scale = 1 } = {}) {
  if (name === "current") {
    const cam = { focus: [0, 0] };
    return (s, fr, o) => {
      easePose(cam, cameraGoal("broadcast", s, { aspect: o.aspect, huddle: false, replay: false, routes: null, safe: { ...(o.safe || defaultSafe(o.aspect)) }, figScale: o.scale || scale }), o.dt, o.cut);
      cam.focus[0] = cam.lx; cam.focus[1] = cam.ly;
      return cam;
    };
  }
  if (name === "prototype") { const c = createProtoCamera(); return (s, fr, o) => c(s, o); }
  const d = createDirector({ preset: name, scale });
  return (s, fr, o) => d.update(s, fr, o);
}
