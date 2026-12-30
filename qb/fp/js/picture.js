// Mounts the shared Gameday 3D world (qb/js/gameday/world.js: field,
// stadium, players, ball, light, weather) and puts first person's camera in
// it. Nothing is drawn here: this file aims the camera and places labels.
import { createWorld, THREE, CREDITS } from "../../js/gameday/world.js";
import { isSoftwareRenderer, BOTTOM } from "../../js/gameday/policy.js";

// Quality steps, best first: the world's rungs (the last one, BOTTOM, draws
// the players in code instead of the modeled character), then a lower pixel
// ratio on top of that rung for machines that still can't keep up.
export const LEVELS = [
  { rung: 0, ratio: 1 },
  { rung: 1, ratio: 1 },
  { rung: 2, ratio: 1 },
  { rung: 3, ratio: 1 },
  { rung: BOTTOM, ratio: 1 },
  { rung: BOTTOM, ratio: 0.82 },
  { rung: BOTTOM, ratio: 0.68 },
  { rung: BOTTOM, ratio: 0.58 },
];

// The credit lines the players' model and motion ask for (shown on the menu).
export { CREDITS };

const DOWN = new THREE.Vector3();

// Point the camera: position, then yaw (the sim's angle: PI / 2 is
// downfield), pitch (up is positive) and roll. The top of the picture
// is worked out from the same two angles, not taken as straight up, so
// a view tipped to the sky or past it (a man on his back) is still a
// steady one.
function point(camera, c) {
  const cp = Math.cos(c.pitch);
  const sp = Math.sin(c.pitch);
  const cy = Math.cos(c.yaw);
  const sy = Math.sin(c.yaw);
  camera.position.set(c.x, c.y, c.z);
  DOWN.set(c.x + cy * cp, c.y + sy * cp, c.z + sp);
  camera.up.set(-cy * sp, -sy * sp, cp);
  camera.lookAt(DOWN);
  if (c.roll) camera.rotateZ(c.roll);
  if (camera.fov !== c.fov) {
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
  }
}

// players: "drawn" and motion: "eased" hold the players the world falls back
// to (drawn in code, moved by eased poses), to compare them with. `world`
// is given only by picture-next.js.
export function createPicture(canvas, { antialias = true, small = false, sidelines = true, players, motion, calmCrowd = true, vibrant = true, cheerCrowd = false, world = null, weight = null } = {}) {
  try {
    world ||= createWorld(canvas, { antialias, small, sidelines, players, motion, calmCrowd, vibrant, cheerCrowd, finePoles: !antialias, ...(weight ? { weight } : {}) });
  } catch {
    return null;
  }
  const camera = world.camera({ fov: 64, near: 0.06 });
  const gpu = String(world.gpu() || "");
  let size = { w: 1, h: 1, ratio: 1 };
  let spare = null;
  const other = {
    screen: (x, y, z) => world.screen(spare, x, y, z),
    ground: (sx, sy) => world.ground(spare, sx, sy),
  };
  return {
    gpu,
    software: isSoftwareRenderer(gpu),
    stats: () => world.stats(),
    retryPlayers: () => world.retryPlayers(),
    onLost: (fn) => world.onLost(fn),
    dispose: () => world.dispose(),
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
    // Point the camera (see point).
    aim(c) {
      point(camera, c);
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
    // The point on the turf under a CSS pixel, or null above the horizon.
    ground(sx, sy) {
      return world.ground(camera, sx, sy);
    },
    // screen() and ground() as they would answer had the last frame been
    // aimed from `c` in place of `was`. The world carries a camera in a
    // player's head along with him as it draws; this one goes as far. The
    // drawn camera is left alone.
    instead(c, was) {
      spare ||= new THREE.PerspectiveCamera(camera.fov, camera.aspect, camera.near, camera.far);
      point(spare, c);
      spare.position.x += camera.position.x - was.x;
      spare.position.y += camera.position.y - was.y;
      if (spare.aspect !== camera.aspect) {
        spare.aspect = camera.aspect;
        spare.updateProjectionMatrix();
      }
      spare.updateMatrixWorld(true);
      return other;
    },
  };
}
