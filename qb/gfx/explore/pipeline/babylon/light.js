// Stands in for the prototype's lighting: the same uniforms and the same
// shade() hook, with every call recorded so Babylon can rebuild the material.
import { THREE } from "../../../render/shared.js";
import { createLighting } from "../../../render/lighting.js";

// The uniforms, the sky shader and the shadow framing live inside
// createLighting(); a renderer and generator that do nothing hand them over.
function harvest(assets, look) {
  const P = THREE.PMREMGenerator.prototype, from = P.fromScene;
  P.fromScene = (s) => { plain ||= s; return { texture: new THREE.Texture(), dispose() {} }; };
  let plain = null;
  const scratch = new THREE.Scene();
  let light;
  try {
    light = createLighting({ shadowMap: {}, extensions: { has: () => true }, capabilities: { maxTextureSize: 4096, isWebGL2: true } }, scratch, assets, look);
    light.capture([], [0, 0]);
  } finally { P.fromScene = from; }
  return { light, plainSky: plain.children[0].material };
}

export function createStubLight(assets, look) {
  const { light, plainSky } = harvest(assets, look);
  const shaded = new Map();
  const shade = (material, o = {}) => {
    shaded.set(material, o);
    return light.shade(material, o);
  };
  return {
    U: light.U, sun: light.sun, sky: light.sky, plainSky, shaded,
    shade, std: (params, o) => shade(new THREE.MeshStandardMaterial(params), o),
    follow: light.follow, vision: light.vision, quality: light.quality,
    toSun: light.U.uSunDir.value,
  };
}
