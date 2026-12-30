// Game information on the turf, drawn after grading.
//
// createOverlay({ renderer }) returns
//   update(frame, players, { look, camera, parts, out })
//                 once a frame. `frame` is what world.draw() got, and
//                 frame.art holds QB1's view fields. `players` is the
//                 animation core's output: { play, ctx, list, lead, info, cut }.
//                 `parts` is the built world and `out` what its players
//                 returned.
//   draw(renderer, camera, { depth, width, height, color, exposure })
//                 onto the canvas (render target null), with autoClear off.
//                 `depth` is the scene's depth texture. `color`, the scene's
//                 linear HDR texture, and `exposure` are optional: with them
//                 the turf's own light and shade show through the paint.
//   compile(renderer, camera)
//                 optional, ahead of the first frame: starts building the
//                 one program every look shares, for drawing to the canvas.
//                 Returns a promise, or null when there is nothing to wait
//                 for. Both arguments default to the given renderer and a
//                 plain camera.
//   ownsLines     true when this pass draws the scrimmage and first-down
//                 lines and the turf should not
//   dispose()
//   count         how many shapes there are to draw
// `draw` is called on its own, so it must not rely on `this`.
//
// All of it is one instanced draw, and none when there is nothing to show.
// look.overlay may hold { snow, night, glow }: heavier dark keylines, 0..1
// night, and a scale of the glow.
import { THREE } from "../render/shared.js";
import { VERT, FRAG } from "./glsl.js";
import { createWedgeTurn, readFrame, linesFor, drawnSpots, drawArt } from "./plan.js";
import { STRIDE, createShapes } from "./shapes.js";
import { createStyler, drawLines, moodOf } from "./style.js";
import { drawFlag } from "./screen-picture.js";

const stylers = new WeakMap();
let motion = null;
const calm = () => {
  if (!motion && typeof matchMedia === "function") motion = matchMedia("(prefers-reduced-motion: reduce)");
  return !!(motion && motion.matches);
};

// Lays down one frame: the field's lines, then the art over them.
export function layDown(shapes, frame, core = null, look = null, turn = null) {
  shapes.begin();
  const F = readFrame(frame, look);
  drawLines(shapes, linesFor(frame), F.snow);
  let art = stylers.get(shapes);
  const still = calm();
  if (!art || art.calm !== still) stylers.set(shapes, (art = createStyler(shapes, { calm: still })));
  art.begin(F);
  drawArt(art, F, { spot: drawnSpots(core), turn, cut: F.cut || !!(core && core.cut) });
  art.end();
  drawFlag(shapes, frame, { snow: F.snow, calm: still });
  return F;
}

const lum = (v) => (v ? 0.2126 * v.x + 0.7152 * v.y + 0.0722 * v.z : 0);
const lum3 = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const onField = (k) => { const v = typeof k === "number" ? k : k && k.field; return Number.isFinite(v) ? v : 1; };
// Light one floodlight bank lays on level ground at midfield.
function bankOn(b) {
  if (!b || !b.color || b.key) return 0;
  let up = b.dir ? b.dir[2] : 0.7;
  if (!b.dir && b.at) { const x = b.at[0] - 26.7, y = b.at[1] - 50, z = b.at[2]; up = z / (Math.hypot(x, y, z) || 1); }
  const e = (lum3(b.color) * Math.max(up, 0)) / Math.PI;
  return Number.isFinite(e) ? e : 0;
}

// How the scene's light bears on the paint: a faint cast of the key
// light's color, and the brightness open turf is expected to have.
export function lightOn(parts, mood) {
  const L = parts && parts.light && parts.light.U;
  const sun = L && L.uSunCol && L.uSunCol.value, dir = L && L.uSunDir && L.uSunDir.value, sky = L && L.uSkyAvg && L.uSkyAvg.value;
  const out = { tint: [1, 1, 1], turf: 0 };
  if (!sun || !dir || !sky) return out;
  const top = Math.max(sun.x, sun.y, sun.z);
  if (top > 1e-4) out.tint = [sun.x, sun.y, sun.z].map((c) => 1 - 0.12 * (1 - c / top));
  const light = parts.light, rig = light.rig || null, wx = light.look && light.look.weather;
  const direct = ((lum(sun) * Math.max(dir.z, 0)) / Math.PI) * onField(rig && rig.key);
  const own = rig && rig.banks && rig.banks.length ? rig.banks : null;
  const banks = own || (wx && wx.lit && wx.banks) || [];
  let more = 0;
  for (const b of banks) more += bankOn(b);
  if (own) more *= onField(rig.floods && rig.floods.field);
  if (!more && mood.night > 0.5) more = direct * 0.8;
  const t = (mood.snow ? 0.5 : 0.13) * (direct + more + lum(sky) * onField(rig && rig.ambient));
  out.turf = Number.isFinite(t) && t > 1e-4 ? t : 0;
  return out;
}

// A texture the pass can read the scene's light from.
const readable = (t) => !!t && t.isTexture === true && !t.isDepthTexture && !t.isCubeTexture && !t.isData3DTexture && !t.isDataArrayTexture && !t.isCompressedArrayTexture;

export function createOverlay({ renderer: gpu = null } = {}) {
  const shapes = createShapes(256), turn = createWedgeTurn();
  const U = {
    tDepth: { value: null }, uZ: { value: new THREE.Vector2() }, uView: { value: new THREE.Vector2(1, 1) },
    uO: { value: new THREE.Vector3() }, uX: { value: new THREE.Vector3() }, uY: { value: new THREE.Vector3() },
    uEye: { value: 1 }, uAng: { value: 0.001 },
    uVis: { value: new THREE.Vector4() }, uVisCone: { value: new THREE.Vector4(0.4, 1.2, 0.9, 0.5) }, uVisTint: { value: new THREE.Vector3(0.007, 0.01, 0.02) },
    uPx: { value: 1 }, uLook: { value: new THREE.Vector4(0, 0, 1, 0.1) }, uTint: { value: new THREE.Vector3(1, 1, 1) },
    tColor: { value: null }, uKey: { value: new THREE.Vector2() },
  };
  let turf = 0, mood = moodOf(null), litFor = null, litSum = NaN, compiling = null;
  const mat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: U,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    // Over the picture, leaving the canvas opaque.
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const scene = new THREE.Scene(), mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  let buf = null, gen = -1, fresh = false, warm = false, seenAny = false;

  function bind() {
    mesh.geometry.dispose();
    const g = (mesh.geometry = new THREE.InstancedBufferGeometry());
    g.setAttribute("corner", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    buf = new THREE.InstancedInterleavedBuffer(shapes.data, STRIDE, 1).setUsage(THREE.DynamicDrawUsage);
    ["iA", "iB", "iC", "iD", "iE", "iF", "iG"].forEach((a, i) => g.setAttribute(a, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
    gen = shapes.generation;
  }

  // The cone the turf shows, and how strongly this look greys outside it.
  function cone(vis, look, parts) {
    const c = vis && vis.v;
    if (!c) return void (U.uVis.value.w = 0);
    const L = parts && parts.light && parts.light.U, k = (look && look.vision) || {};
    if (L && L.uVis && L.uVis.value.w > 0.5) U.uVis.value.copy(L.uVis.value);
    else U.uVis.value.set(c.x, c.y, c.angle, 1);
    U.uVisCone.value.set(c.sharp, c.periph, k.grey ?? 0.9, k.amount ?? 0.5);
    U.uVisTint.value.fromArray(k.tint || [0.007, 0.01, 0.02]);
  }

  return {
    ownsLines: true,
    get count() { return shapes.count; },
    update(frame, core, { look = null, parts = null } = {}) {
      if (!frame || !frame.state) return void shapes.begin();
      const F = layDown(shapes, frame, core, look, turn);
      cone(F.vis, look, parts);
      const L = parts && parts.light && parts.light.U;
      const sum = L ? lum(L.uSunCol && L.uSunCol.value) + lum(L.uSkyAvg && L.uSkyAvg.value) + ((L.uSunDir && L.uSunDir.value && L.uSunDir.value.z) || 0) : 0;
      if (litFor === null || litFor.look !== look || litFor.parts !== parts || sum !== litSum) {
        litFor = { look, parts }; litSum = sum;
        mood = moodOf(look, parts);
        const on = lightOn(parts, mood);
        turf = on.turf;
        const dim = 1 - 0.06 * mood.night;
        U.uTint.value.set(on.tint[0] * dim, on.tint[1] * dim, on.tint[2] * dim);
        U.uLook.value.set(mood.snow ? 1 : 0, mood.night, mood.glow * (1 + 0.35 * mood.night), mood.snow ? 0.05 : 0.1);
      }
      fresh = seenAny = true;
    },
    compile(renderer = gpu, camera = null) {
      if (!renderer || typeof renderer.compileAsync !== "function" || typeof renderer.setRenderTarget !== "function") return null;
      if (compiling) return compiling;
      if (warm) return null;
      if (gen !== shapes.generation) bind();
      const was = renderer.getRenderTarget(), face = renderer.getActiveCubeFace ? renderer.getActiveCubeFace() : 0, mip = renderer.getActiveMipmapLevel ? renderer.getActiveMipmapLevel() : 0;
      try {
        renderer.setRenderTarget(null);
        const eye = camera || new THREE.PerspectiveCamera();
        // Where programs cannot build alongside, build it here and now.
        const later = !renderer.extensions || renderer.extensions.has("KHR_parallel_shader_compile");
        const job = later ? renderer.compileAsync(scene, eye) : (renderer.compile(scene, eye), null);
        warm = true;
        if (job && typeof job.then === "function") compiling = Promise.resolve(job).then(() => { compiling = null; }, () => { compiling = null; });
        return compiling;
      } catch (e) {
        return null; // the first draw tries again
      } finally {
        renderer.setRenderTarget(was, face, mip);
      }
    },
    draw(renderer, camera, { depth, width, height, color = null, exposure = 1 }) {
      if (!shapes.count || !depth) {
        // The world's unseen first frame comes before any update; build
        // the program there, off the first frame that shows.
        if (!warm && !seenAny && renderer.getRenderTarget() === null) { warm = true; if (!buf) bind(); renderer.compile(scene, camera); }
        return;
      }
      warm = true;
      if (gen !== shapes.generation) bind();
      else if (fresh) {
        buf.clearUpdateRanges();
        buf.addUpdateRange(0, shapes.count * STRIDE);
        buf.needsUpdate = true;
      }
      fresh = false;
      mesh.geometry.instanceCount = shapes.count;
      aim(U, camera, depth, width, height);
      U.uPx.value = Math.min(2, Math.max(0.8, height / 900));
      const keyed = readable(color);
      U.tColor.value = keyed ? color : null;
      if (keyed) {
        // Mostly from the light expected on the turf, steadied by exposure,
        // so neither alone can throw it far off.
        const shown = (mood.snow ? 0.6 : 0.22) / (Number.isFinite(exposure) && exposure > 0 ? exposure : 1);
        const expect = turf > 0 ? Math.sqrt(turf * Math.min(turf * 2, Math.max(turf / 2, shown))) : shown;
        U.uKey.value.set(1 / expect, mood.snow ? 0.6 : 1);
      } else U.uKey.value.set(0, 0);
      renderer.render(scene, camera);
    },
    dispose() {
      shapes.begin();
      mesh.geometry.dispose();
      mat.dispose();
      U.tDepth.value = null;
      U.tColor.value = null;
      litFor = null; compiling = null; warm = false;
      buf = null; gen = -1;
    },
  };
}

// Sets the uniforms that turn a depth texel back into a height over the turf.
export function aim(U, camera, depth, W, H) {
  const e = camera.projectionMatrix.elements, m = camera.matrixWorld.elements;
  const img = depth.image, w = (img && img.width) || W, h = (img && img.height) || H;
  U.tDepth.value = depth;
  U.uView.value.set(W, H);
  // Window depth z = (1 - e[10] + e[14] / d) / 2.
  U.uZ.value.set(e[14] / 2, (e[10] - 1) / 2);
  // Rays one unit of view depth long, in the world.
  const sx = 2 / (w * e[0]), sy = 2 / (h * e[5]);
  const x = (1 / w - 1 + e[8]) / e[0], y = (1 / h - 1 + e[9]) / e[5];
  U.uO.value.set(m[0] * x + m[4] * y - m[8], m[1] * x + m[5] * y - m[9], m[2] * x + m[6] * y - m[10]);
  U.uX.value.set(m[0] * sx, m[1] * sx, m[2] * sx);
  U.uY.value.set(m[4] * sy, m[5] * sy, m[6] * sy);
  U.uEye.value = m[14];
  U.uAng.value = 2 / (h * e[5]);
}
