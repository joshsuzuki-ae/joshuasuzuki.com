// Mirrors three.js textures into Babylon raw textures, with the same
// orientation, wrapping, filtering and sRGB decoding.
import { RawTexture } from "./vendor/babylon.js";
import { THREE } from "../../../render/shared.js";

const WRAP = { [THREE.ClampToEdgeWrapping]: 0, [THREE.RepeatWrapping]: 1, [THREE.MirroredRepeatWrapping]: 2 };

function pixels(t) {
  const img = t.image, w = img.width, h = img.height;
  if (img.data) {
    const d = img.data;
    if (d.length === w * h * 4) return d instanceof Uint8Array ? d : new Uint8Array(d.buffer, d.byteOffset, d.length);
    const ch = d.length / (w * h), out = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) { out[i * 4] = d[i * ch]; out[i * 4 + 1] = ch > 1 ? d[i * ch + 1] : 0; out[i * 4 + 2] = ch > 2 ? d[i * ch + 2] : 0; out[i * 4 + 3] = 255; }
    return out;
  }
  let c = img;
  if (!c.getContext) { c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0); }
  const d = c.getContext("2d").getImageData(0, 0, w, h).data;
  return new Uint8Array(d.buffer);
}

export function createTextures(scene) {
  const held = new Map();
  const maxA = scene.getEngine().getCaps().maxAnisotropy;
  function get(t) {
    let r = held.get(t);
    if (!r) {
      const { width, height } = t.image;
      const mips = t.generateMipmaps && t.minFilter !== THREE.LinearFilter && t.minFilter !== THREE.NearestFilter;
      const mode = t.magFilter === THREE.NearestFilter ? 1 : mips ? 3 : 2;
      const bt = new RawTexture(pixels(t), width, height, 5, scene, mips, !!t.flipY, mode, 0, 0, t.colorSpace === THREE.SRGBColorSpace);
      bt.wrapU = WRAP[t.wrapS]; bt.wrapV = WRAP[t.wrapT];
      bt.anisotropicFilteringLevel = Math.min(maxA, t.anisotropy || 1);
      bt.gammaSpace = false; bt.hasAlpha = true;
      bt.name = t.name || `tex${t.id}`;
      held.set(t, (r = { t, bt, v: t.version }));
    }
    return r.bt;
  }
  return {
    get,
    // Repainted sheets (numbers are painted as players appear).
    sync() { for (const r of held.values()) if (r.v !== r.t.version) { r.v = r.t.version; r.bt.update(pixels(r.t)); } },
  };
}
