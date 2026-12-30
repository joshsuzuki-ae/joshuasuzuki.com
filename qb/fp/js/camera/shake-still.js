// Keeps the shake (shake.js) out of what the page decides from the camera:
// whom to hide near the lens and where his eyes are taken to be. Once the
// picture has been aimed, `hold` puts the camera as it would be with the
// shake off in place of the drawn one, and `release` puts that back.
import { cameraOf, shaking } from "../view.js";

const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];

export function createStill() {
  const drawn = {};
  let held = null;
  return {
    hold(view, cam, aspect) {
      held = null;
      if (!shaking(view)) return false;
      for (const k of KEYS) drawn[k] = cam[k];
      cameraOf(view, 0, cam, aspect, true);
      held = cam;
      return true;
    },
    release() {
      if (held) for (const k of KEYS) held[k] = drawn[k];
      held = null;
    },
  };
}
