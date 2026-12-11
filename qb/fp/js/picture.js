// Mounts the shared Gameday 3D world (qb/js/gameday/world.js: field,
// stadium, players, ball, light, weather) and puts first person's camera in
// it. Nothing is drawn here: this file aims the camera and places labels.
import { createWorld, THREE } from "../../js/gameday/world.js";
import { isSoftwareRenderer } from "../../js/gameday/policy.js";

// Quality steps, best first: the world's rung, then a lower pixel ratio on
// top of its lowest rung for machines that still can't keep up.
export const LEVELS = [
  { rung: 0, ratio: 1 },
  { rung: 1, ratio: 1 },
  { rung: 2, ratio: 1 },
  { rung: 3, ratio: 1 },
  { rung: 3, ratio: 0.7 },
  { rung: 3, ratio: 0.5 },
  { rung: 3, ratio: 0.35 },
];

const DOWN = new THREE.Vector3();

export function createPicture(canvas, { antialias = true } = {}) {
  let world;
  try {
    world = createWorld(canvas, { antialias });
  } catch {
    return null;
  }
  const camera = world.camera({ fov: 64, near: 0.06 });
  const gpu = String(world.gpu() || "");
  let size = { w: 1, h: 1, ratio: 1 };
  return {
    gpu,
    software: isSoftwareRenderer(gpu),
    stats: () => world.stats(),
    onLost: (fn) => world.onLost(fn),
    get size() {
      return size;
    },
    // CSS size, device pixel ratio and the quality level in effect.
    resize(w, h, dpr, level) {
      const L = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level))];
      world.setQuality(L.rung);
      size = { w, h, ratio: dpr * L.ratio };
      world.resize(w, h, size.ratio);
    },
    // Point the camera: position, then yaw (the sim's angle: PI / 2 is
    // downfield), pitch (up is positive) and roll.
    aim(c) {
      const cp = Math.cos(c.pitch);
      camera.position.set(c.x, c.y, c.z);
      DOWN.set(c.x + Math.cos(c.yaw) * cp, c.y + Math.sin(c.yaw) * cp, c.z + Math.sin(c.pitch));
      camera.up.set(0, 0, 1);
      camera.lookAt(DOWN);
      if (c.roll) camera.rotateZ(c.roll);
      if (camera.fov !== c.fov) {
        camera.fov = c.fov;
        camera.updateProjectionMatrix();
      }
    },
    // Draws a frame (see world.js for its fields) and returns where the
    // players and the ball ended up.
    draw(frame) {
      return world.draw(frame, camera);
    },
    // A world point in CSS pixels, or null behind the camera.
    screen(x, y, z) {
      return world.screen(camera, x, y, z);
    },
  };
}
