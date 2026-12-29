// The scanned textures and the sky the prototype loads. Sources and
// licenses are in CREDITS.md.
import { THREE, dice } from "./shared.js";
import { tileNoise } from "../../js/gameday/field-paint.js";

// What packing measured. Sky: upper half of an equirectangular HDRI, the
// sun cut out, scaled so its light on level ground is 1, stored as
// pow(v / range, 1 / gamma).
export const SKY = { range: 5, gamma: 2.4, sunU: 0.595, sunElev: 47.9, avg: [0.271, 0.317, 0.467] };
export const GRASS = { mean: [0.127, 0.161, 0.034], worn: [0.082, 0.049, 0.009], height: 0.638, shade: 0.54 };

const url = (name) => new URL(`./assets/${name}`, import.meta.url).href;

function load(name, { srgb = false, repeat = false, aniso = 4 } = {}) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      url(name),
      (t) => {
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = aniso;
        resolve(t);
      },
      undefined,
      () => reject(new Error(`could not load ${name}`))
    );
  });
}

// Three independent tiling noises and one of fine grain.
function noiseTexture() {
  const n = 512;
  const a = tileNoise(n, 4, 6, 3);
  const b = tileNoise(n, 8, 5, 11);
  const c = tileNoise(n, 32, 4, 29);
  const r = dice(5);
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    data[i * 4] = a[i] * 255;
    data[i * 4 + 1] = b[i] * 255;
    data[i * 4 + 2] = c[i] * 255;
    data[i * 4 + 3] = r() * 255;
  }
  const t = new THREE.DataTexture(data, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// Stacked square layers of one image, as an array.
function layers(tex) {
  const { image } = tex, n = image.width;
  const cv = document.createElement("canvas");
  cv.width = n; cv.height = image.height;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const t = new THREE.DataArrayTexture(new Uint8Array(g.getImageData(0, 0, n, image.height).data.buffer), n, n, image.height / n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export async function loadAssets(aniso = 8) {
  const font = typeof FontFace === "function" ? new FontFace("Gfx Field", `url(${new URL("../../fonts/barlow-condensed-latin-800-normal.woff2", import.meta.url).href})`, { weight: "800" }) : null;
  const fontReady = font
    ? font.load().then((f) => document.fonts.add(f), () => null)
    : null;
  const [sky, grass, worn, canopy, macro, field, concrete, crowd, surfaces, stadiumAo] = await Promise.all([
    load("sky.jpg"),
    load("grass-color.jpg", { srgb: true, repeat: true, aniso }),
    load("grass-worn.jpg", { srgb: true, repeat: true, aniso }),
    load("turf-canopy.jpg", { repeat: true, aniso }),
    load("turf-macro.jpg", { repeat: true, aniso }),
    load("turf-field.jpg"),
    load("concrete.jpg", { repeat: true, aniso: 4 }),
    load("crowd.webp", { aniso: 2 }),
    load("surfaces.jpg").then(layers),
    fetch(url("stadium-ao.bin")).then((r) => (r.ok ? r.arrayBuffer() : new ArrayBuffer(0))).then((b) => new Uint8Array(b)),
    fontReady,
  ]);
  sky.wrapS = THREE.RepeatWrapping;
  sky.wrapT = THREE.ClampToEdgeWrapping;
  // (Mip levels would draw a seam where the sky wraps.)
  sky.minFilter = THREE.LinearFilter;
  sky.generateMipmaps = false;
  crowd.flipY = false;
  return { sky, grass, worn, canopy, macro, field, concrete, crowd, surfaces, stadiumAo, noise: noiseTexture() };
}
