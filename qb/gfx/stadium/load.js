// What the stadium loads ahead of a build. Its scanned surfaces come with
// the renderer's shared assets; sources and licenses in CREDITS.md.
import { THREE } from "../render/shared.js";
import { progressed } from "../render/progress.js";
import { forgetStadium } from "./build.js";

export const LAYERS = 8;

export function layerTexture(data, n, count, aniso = 4) {
  const t = new THREE.DataArrayTexture(data, n, n, count);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = Math.min(aniso, 4);
  t.needsUpdate = true;
  return t;
}
// Flat stand-in for when nothing was loaded.
export const blankLayers = () => layerTexture(new Uint8Array(LAYERS * 4).fill(128), 1, LAYERS, 1);

function fonts() {
  if (typeof FontFace !== "function" || !document.fonts) return null;
  const faces = [
    [new URL("../../fonts/barlow-condensed-latin-600-normal.woff2", import.meta.url).href, { weight: "600" }],
    [new URL("../../fonts/barlow-condensed-latin-700-italic.woff2", import.meta.url).href, { weight: "700", style: "italic" }],
    [new URL("../../fonts/barlow-condensed-latin-800-normal.woff2", import.meta.url).href, { weight: "800" }],
  ];
  return Promise.all(faces.map(([href, o]) => new FontFace("Gfx Stadium", `url(${href})`, o).load().then((f) => { document.fonts.add(f); progressed(); }, () => null)));
}

export async function loadStadium(aniso = 4) {
  await fonts();
  return { aniso, onWorldGone: forgetStadium };
}
