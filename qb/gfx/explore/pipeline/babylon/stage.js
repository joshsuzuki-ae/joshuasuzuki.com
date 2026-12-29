// Scene plumbing: a camera driven by a three.js camera, offscreen passes,
// the stadium's baked shadow and the captured environment light.
import { TargetCamera, Vector3, Matrix, RenderTargetTexture, ThinTexture, RawCubeTexture, HDRFiltering, SphericalHarmonics, SphericalPolynomial, Color3, PBRMaterial, Constants } from "./vendor/babylon.js";
import { THREE, CENTER_X, MID_Y } from "../../../render/shared.js";
import { BAKED } from "./mirror.js";
import { until } from "./engine.js";

export function makeCamera(scene, name) {
  const cam = new TargetCamera(name, Vector3.Zero(), scene);
  cam._getViewMatrix = function () { return this.view || this._viewMatrix; };
  cam.view = new Matrix();
  cam.place = (c) => {
    const e = c.matrixWorld.elements;
    Matrix.FromArrayToRef(c.matrixWorldInverse.elements, 0, cam.view);
    cam.position.set(e[12], e[13], e[14]);
    cam.upVector.set(e[4], e[5], e[6]);
    cam.minZ = c.near; cam.maxZ = c.far;
    if (c.isOrthographicCamera) { cam.mode = 1; cam.orthoLeft = c.left; cam.orthoRight = c.right; cam.orthoTop = c.top; cam.orthoBottom = c.bottom; }
    else cam.fov = (c.fov * Math.PI) / 180;
    cam.getViewMatrix(true);
    cam.getProjectionMatrix(true);
    return cam;
  };
  cam.view.copyFromFloats(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  return cam;
}

// Renders `meshes` from `camera` into `rt` once every shader is ready.
export async function pass(env, rt, cam, meshes, material) {
  rt.activeCamera = cam; rt.renderList = meshes; rt.ignoreCameraViewport = true;
  if (material) rt.setMaterialForRendering(meshes, material);
  env.next();
  await until(() => env.frame(() => rt.isReadyForRendering()), rt.name);
  env.next();
  env.frame(() => rt.render(false));
}

export async function bakeShadow(env, scene, items, light, size = 4096) {
  const rt = new RenderTargetTexture("baked", size, scene, { type: 0, format: 5, generateDepthBuffer: false, noColorAttachment: env.engine.isWebGPU });
  rt.createDepthStencilTexture(513, true, false, 1);
  const c = new THREE.OrthographicCamera(-150, 150, 150, -150, 50, 650), mid = new THREE.Vector3(CENTER_X, MID_Y, 0);
  c.position.copy(mid).addScaledVector(light.toSun, 350); c.lookAt(mid); c.updateMatrixWorld(true);
  const cam = makeCamera(scene, "bake").place(c);
  const mat = new PBRMaterial("bake", scene, true);
  mat.unlit = true; mat.backFaceCulling = false;
  const meshes = [...items].filter((i) => i.mask & BAKED && i.mesh.isVisible).map((i) => i.mesh);
  // light.U.uBakedM already maps to 0..1 depth, as both backends store it.
  await pass(env, rt, cam, meshes, mat);
  cam.dispose();
  return new ThinTexture(rt.depthStencilTexture);
}

// [forward, right in memory, down in memory] for the six cube faces.
const FACES = [[[1, 0, 0], [0, 0, -1], [0, -1, 0]], [[-1, 0, 0], [0, 0, 1], [0, -1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, -1]], [[0, 0, 1], [1, 0, 0], [0, -1, 0]], [[0, 0, -1], [-1, 0, 0], [0, -1, 0]]];

// Captures the surroundings at `at` as an environment map with irradiance.
export async function capture(env, scene, meshes, at, before, size = 256) {
  const rt = new RenderTargetTexture("capture", size, scene, { type: 1, generateDepthBuffer: true, samplingMode: 2 });
  const cam = makeCamera(scene, "capture"), c = new THREE.PerspectiveCamera(90, 1, 0.5, 900);
  const faces = [], sh = new SphericalHarmonics(), d = new Vector3(), col = new Color3(), P = new THREE.Vector3(...at);
  for (const [F, R, D] of FACES) {
    // Right-handed: R x D = -F, so storing D as the camera's up lays rows out in cube order.
    const up = new THREE.Vector3(...D), f = new THREE.Vector3(...F);
    c.matrixWorld.makeBasis(new THREE.Vector3(...R), up, f.clone().negate()).setPosition(P);
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    cam.place(c);
    before(c);
    await pass(env, rt, cam, meshes);
    let px = await rt.readPixels();
    if (env.engine.isWebGPU) { // read back top row first
      const o = new Float32Array(px.length), w = size * 4;
      for (let y = 0; y < size; y++) o.set(px.subarray(y * w, y * w + w), (size - 1 - y) * w);
      px = o;
    }
    faces.push(px);
    const step = Math.max(1, size >> 5);
    for (let y = 0; y < size; y += step) for (let x = 0; x < size; x += step) {
      const u = ((x + step / 2) / size) * 2 - 1, v = ((y + step / 2) / size) * 2 - 1, l = Math.hypot(u, v, 1), i = (Math.min(size - 1, y + (step >> 1)) * size + Math.min(size - 1, x + (step >> 1))) * 4;
      d.set((F[0] + R[0] * u + D[0] * v) / l, (F[1] + R[1] * u + D[1] * v) / l, (F[2] + R[2] * u + D[2] * v) / l);
      col.set(px[i], px[i + 1], px[i + 2]);
      sh.addLight(d, col, ((2 * step) / size) ** 2 / (l * l * l));
    }
  }
  rt.dispose(); cam.dispose();
  sh.convertIncidentRadianceToIrradiance();
  sh.convertIrradianceToLambertianRadiance();
  // Half floats filter everywhere, including WebGPU without float32-filterable.
  const half = faces.map((f) => { const o = new Uint16Array(f.length); for (let i = 0; i < f.length; i++) o[i] = THREE.DataUtils.toHalfFloat(Math.min(f[i], 1000)); return o; });
  const cube = new RawCubeTexture(scene, half, size, 5, 2, true, false, 3);
  // Right-handed scenes mirror cube lookups in z unless told otherwise.
  cube.invertZ = scene.useRightHandedSystem;
  cube.gammaSpace = false;
  cube.coordinatesMode = Constants.TEXTURE_CUBIC_MODE;
  await new HDRFiltering(env.engine, { quality: 64 }).prefilter(cube);
  cube.sphericalPolynomial = SphericalPolynomial.FromHarmonics(sh);
  return cube;
}
