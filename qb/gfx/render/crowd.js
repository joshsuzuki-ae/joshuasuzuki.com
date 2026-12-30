// The crowd: spectators baked from real bodies and drawn on sheets that
// take the body's depth near the camera. The work is in ../stadium/crowd/.
import { THREE } from "./shared.js";
import { progressed, readBody } from "./progress.js";
import { packable } from "../textures/marks.js";
import { readOnce } from "../textures/once.js";
import { prepare } from "../stadium/crowd/atlas.js";
import { buildCrowd } from "../stadium/crowd/build.js";

const FILES = {
  atlas: new URL("./assets/crowd/atlas.webp", import.meta.url).href,
  masks: new URL("./assets/crowd/masks.webp", import.meta.url).href,
  normals: new URL("./assets/crowd/normals.webp", import.meta.url).href,
  relief: new URL("./assets/crowd/relief.bin", import.meta.url).href,
  meta: new URL("./assets/crowd/atlas.json", import.meta.url).href,
};

const image = (name) => new THREE.ImageLoader().loadAsync(FILES[name]).catch(() => {
  throw new Error(`could not load crowd ${name}`);
}).then((img) => { progressed(); return img; });
const kept = (t) => { t.userData.freeAfterUpload = true; t.needsUpdate = true; return t; };
const texture = (name) => image(name).then((img) => {
  const t = new THREE.Texture(img);
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  return kept(t);
}, () => image(name));
// Two channels of an image, at half the memory.
const pair = (name) => readOnce(FILES[name], (img) => {
  const { width: w, height: h } = img, cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h * 2);
  for (let i = 0, o = 0; i < px.length; i += 4, o += 2) { out[o] = px[i]; out[o + 1] = px[i + 1]; }
  cv.width = cv.height = 0;
  const t = new THREE.DataTexture(out, w, h, THREE.RGFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  return kept(t);
}, () => image(name));
const bytes = (name) => fetch(FILES[name]).then((r) => {
  if (!r.ok) throw new Error(`could not load crowd ${name}: ${r.status}`);
  return readBody(r);
});

// Everything here is shared by every crowd built from it.
export async function loadCrowdAssets() {
  const built = Promise.all([bytes("meta"), bytes("relief")]).then(([m, r]) => {
    const meta = JSON.parse(new TextDecoder().decode(m));
    return { meta, shared: prepare(meta, new Uint8Array(r)) };
  });
  const [atlas, masks, normals, { meta, shared }] = await Promise.all([texture("atlas"), pair("masks"), pair("normals"), built]);
  packable(atlas, "crowd"); packable(masks, "crowdMasks"); packable(normals, "crowdNormals");
  return { atlas, masks, normals, meta, shared };
}

export function createCrowd({ light, seats, theme, density = 0.93, data }) {
  if (data) return buildCrowd(light, seats, theme, density, data);
  // Not wired to a preloaded `data`: fill in once it arrives.
  const mesh = new THREE.Group();
  let inner = null, gone = false, level = 0;
  loadCrowdAssets().then((d) => {
    if (gone) return;
    inner = buildCrowd(light, seats, theme, density, d);
    inner.quality(level);
    mesh.add(inner.mesh);
  }, (e) => console.error(e));
  return {
    mesh,
    get count() { return inner ? inner.count : 0; },
    watch(L) { if (inner) inner.watch(L); },
    update(now, cheer) { if (inner) inner.update(now, cheer); },
    quality(l) { level = l; if (inner) inner.quality(l); },
    dispose() { gone = true; if (inner) inner.dispose(); mesh.removeFromParent(); },
  };
}
