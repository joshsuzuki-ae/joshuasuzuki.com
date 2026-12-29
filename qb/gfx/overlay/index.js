// Game information on the turf, drawn after grading.
//
// createOverlay({ renderer }) returns
//   update(frame, players, { look, camera, parts, out })
//                 once a frame. `frame` is what world.draw() got, and
//                 frame.art holds QB1's view fields. `players` is the
//                 animation core's output: { play, ctx, list, lead, info, cut }.
//                 `parts` is the built world and `out` what its players
//                 returned.
//   draw(renderer, camera, { depth, width, height })
//                 onto the canvas (render target null), with autoClear off.
//                 `depth` is the scene's depth texture.
//   ownsLines     true when this pass draws the scrimmage and first-down
//                 lines and the turf should not
//   dispose()
//   count         how many shapes there are to draw
// `draw` is called on its own, so it must not rely on `this`.
//
// All of it is one instanced draw, and none when there is nothing to show.
import { FIELD_WIDTH } from "../../js/sim/field.js";
import { THREE } from "../render/shared.js";
import { VERT, FRAG } from "./glsl.js";
import { LINES, createWedgeTurn, readFrame, linesFor, drawnSpots, drawArt } from "./plan.js";
import { FLAG, STRIDE, createShapes } from "./shapes.js";

// Fewest pixels across the field's lines, so they hold far down the field.
const LINE_PX = 1.25;

// Lays down one frame: the field's lines, then the art over them.
export function layDown(shapes, frame, core = null, look = null, turn = null) {
  shapes.begin();
  const F = readFrame(frame, look);
  for (const l of linesFor(frame)) {
    if (F.snow && l.gain) { shapes.style(); shapes.edging(0, FIELD_WIDTH, l.y, "#101418", 0.85, 0.1, 0.16, 0.5); }
    shapes.style(FLAG.FOG, LINE_PX);
    shapes.line([{ x: 0, y: l.y }, { x: FIELD_WIDTH, y: l.y }], l.color, LINES.width, l.alpha);
  }
  shapes.style();
  drawArt(shapes, F, { spot: drawnSpots(core), turn, cut: F.cut || !!(core && core.cut) });
  shapes.end();
  return F;
}

export function createOverlay() {
  const shapes = createShapes(256), turn = createWedgeTurn();
  const U = {
    tDepth: { value: null }, uZ: { value: new THREE.Vector2() }, uView: { value: new THREE.Vector2(1, 1) },
    uO: { value: new THREE.Vector3() }, uX: { value: new THREE.Vector3() }, uY: { value: new THREE.Vector3() },
    uEye: { value: 1 }, uAng: { value: 0.001 },
    uVis: { value: new THREE.Vector4() }, uVisCone: { value: new THREE.Vector4(0.4, 1.2, 0.9, 0.5) }, uVisTint: { value: new THREE.Vector3(0.007, 0.01, 0.02) },
  };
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
    ["iA", "iB", "iC", "iD", "iE"].forEach((a, i) => g.setAttribute(a, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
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
      fresh = seenAny = true;
    },
    draw(renderer, camera, { depth, width, height }) {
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
      renderer.render(scene, camera);
    },
    dispose() {
      shapes.begin();
      mesh.geometry.dispose();
      mat.dispose();
      U.tDepth.value = null;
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
