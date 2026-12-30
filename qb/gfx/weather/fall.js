// Falling rain and snow, blended over the picture after the grass.
import { createRain } from "./fall-rain.js";
import { createSnow } from "./fall-snow.js";
import { attach } from "./fall-splash.js";

export function createFall(L, noise = null) {
  const fall = L.snow ? createSnow(L, noise) : createRain(L, noise);
  const more = attach(fall.mesh, L, fall.uniforms, noise);
  return {
    mesh: fall.mesh, uniforms: fall.uniforms,
    move(now, wind) { fall.move(now, wind); more.move(now, wind); },
    quality(level) { fall.quality(level); more.quality(level); },
    dispose() { more.dispose(); fall.dispose(); fall.mesh.removeFromParent(); },
  };
}
