import * as THREE from "./vendor/three.module.min.js";
import { FIELD_WIDTH, CENTER_X } from "../sim/field.js";
import { DT, predictRoute } from "../sim/engine.js";
import { seen, memoryFade } from "../sim/vision.js";
import { READ_COLORS } from "../render/renderer.js";
import { TEX, PALETTES, paintField, paintNumberSheet, paintNumber } from "./field-paint.js";
import { createBodies } from "./bodies.js";
import { loadModel, createSkinned, SHADOW_LAYER } from "./skinned.js";
import { loadClips, createCaptured, createEyeGuard } from "./captured.js";
import { createMotion, createCatchEase, createMeshEase, createApart, createAfter, createBefore, tackleEase, shoveEase, whoFalls, wonBy, momentOf, ballHolder, aheadX, aheadY } from "./motion.js";
import { createBall } from "./ball.js";
import { createTurfArt, clipDepth } from "./turf-art.js";
import { createStadium } from "./stadium.js";
import { atmosphereFor } from "./atmosphere.js";

// The Gameday scene: the field, the stadium, the 22, the ball and the art on
// the turf, lit for the kickoff and the weather. It knows nothing about where
// the camera is; rigs.js aims a camera and index.js draws the scene through
// it. A first-person camera would be one more rig.

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

// A helmet's shell: a painted, polished plastic. It takes a broad soft
// highlight from the sky and the lights and shows its own colour. (At
// roughness 0.16 with the stadium mirrored in it at 1.3 it was a mirror
// ball in a light colour and a hole in a dark one.)
const HELMET = { roughness: 0.34, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.8 };
// From this much of the light banks' share of the light (atmosphere.js:
// none by day, a third at dusk, all of it at night) a player's body takes
// no cast shadows. What throws a man's shadow is the far copy of him, a
// quarter of the triangles, into squares a thirtieth to a fifteenth of a
// yard across; from two banks low on either side, parts of him shadow
// each other all over his back, and at that size it is dots. Taking his
// shadows from a little off his surface did nothing; from far off, they
// fell in the wrong places; throwing them from his lit side, nothing.
const UNDER_LIGHTS = 1;
// Whether the players' bodies take cast shadows in this light (atm: one of
// atmosphere.js's, or none yet).
export const bodiesTakeShadows = (atm) => !(atm && atm.banks >= UNDER_LIGHTS);
// ?bodyshadows=on in the address brings the cast shadows back onto the
// bodies at night, on any page that draws this world: to compare the two
// on one night snap, on a real graphics card. (Read here and not handed
// in, so that it works on every page without each having to pass it on.)
export const bodyShadowsAsked = (search) => new URLSearchParams(search || "").get("bodyshadows") === "on";
const GHOST_UNI = { jersey: "#9fb0c8", pants: "#9fb0c8", socks: "#9fb0c8", helmet: "#9fb0c8", stripe: "#9fb0c8", mask: "#9fb0c8", skin: "#9fb0c8", shoe: "#9fb0c8", glove: "#9fb0c8" };
export const readColor = (n) => READ_COLORS[(n - 1) % READ_COLORS.length] || "#888";

// Quality rungs, best first: share of the device's pixels each way, shadow
// map size (0 = flat discs under the players instead), the second shadow at
// night, the sidelines (the people on them, the benches and the chains),
// and how the players are drawn: "skinned" is the modeled character, with
// his whole body for anyone large on the screen and his far copy for the
// rest; "far" is his far copy for everyone; "drawn" is the bodies swept in
// code, the cheapest. The last rung is the same picture
// as the one above it with the players drawn in code: what is left to try
// before a device that still can't keep up is given the 2D look.
export const RUNGS = [
  { scale: 1, shadow: 2048, second: true, sidelines: true, players: "skinned" },
  { scale: 0.8, shadow: 2048, second: true, sidelines: true, players: "skinned" },
  { scale: 0.66, shadow: 1024, second: false, sidelines: true, players: "skinned" },
  { scale: 0.5, shadow: 0, second: false, sidelines: false, players: "far" },
  { scale: 0.5, shadow: 0, second: false, sidelines: false, players: "drawn" },
];

// A player this many pixels tall on the screen gets his whole body; he goes
// back to the far copy once he is a little smaller than that, so a player
// near the line between the two doesn't flick from one to the other.
const NEAR_PX = 300;
const FAR_AGAIN = 0.85;

// Outside the quarterback's eyes everything loses its color and light. The
// same term goes into every material that fogs (turf, players, ball), along
// with the pool of light a night game is played in.
function visionUniforms() {
  return {
    uVis: { value: new THREE.Vector4(0, 0, 0, 0) },
    uVisCone: { value: new THREE.Vector2(0.3, 0.8) },
    uVisTint: { value: new THREE.Color(0.02, 0.03, 0.05) },
    uVisAmt: { value: new THREE.Vector2(0.5, 0.9) },
    uPool: { value: new THREE.Vector4(0, 0, 60, 0) },
  };
}

// Blades of grass, for the turf within a few yards of the camera, where the
// field's own painting (about an inch to a texel) runs out. Grey: it scales
// the turf's color.
function grassDetail() {
  const S = 256;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const g = c.getContext("2d");
  g.fillStyle = "#808080";
  g.fillRect(0, 0, S, S);
  let seed = 31;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  g.lineCap = "round";
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const a = rnd() * Math.PI * 2;
    const len = 3 + rnd() * 6;
    const v = Math.round(70 + rnd() * 130);
    g.strokeStyle = `rgba(${v},${v},${v},0.55)`;
    g.lineWidth = 0.8 + rnd() * 0.9;
    for (const ox of [-S, 0, S])
      for (const oy of [-S, 0, S]) {
        if (x + ox < -12 || x + ox > S + 12 || y + oy < -12 || y + oy > S + 12) continue;
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len);
        g.stroke();
      }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// SCRATCH: grain, a grey value a texel.
function grainTile() {
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
  for (let i = 0; i < S * S; i++) {
    const v = Math.round(rnd() * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// detail: a tiling grey texture that textures the surface near the camera.
function patchVision(material, U, detail = null) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U);
    if (detail) shader.uniforms.uDetail = { value: detail };
    if (detail) {
      // SCRATCH: ?turfx=mode,k,lo,gain,from,to   mode 1: the grain's size follows the size of a pixel on the turf
      const x = (new URLSearchParams(globalThis.location ? globalThis.location.search : "").get("turfx") || "").split(",").map(Number);
      const v = (i, d) => (Number.isFinite(x[i]) && x[i] !== 0 ? x[i] : d);
      shader.uniforms.uTx = { value: new THREE.Vector4(v(0, 0), v(1, 1), v(2, 0.62), v(3, 0.76)) };
      shader.uniforms.uTy = { value: new THREE.Vector4(v(4, 5), v(5, 34), v(6, 0), v(7, 0)) };
      shader.uniforms.uGrain = { value: grainTile() };
    }
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vQbW;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec4 qbW = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          qbW = instanceMatrix * qbW;
        #endif
        vQbW = ( modelMatrix * qbW ).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vQbW;
        uniform vec4 uVis;
        uniform vec2 uVisCone;
        uniform vec3 uVisTint;
        uniform vec2 uVisAmt;
        uniform vec4 uPool;
        ${
          detail
            ? `uniform sampler2D uDetail; uniform sampler2D uGrain; uniform vec4 uTx; uniform vec4 uTy;
        // SCRATCH: the grain read with a smooth step between its texels, at the size its own coordinates ask for.
        // One size of it (level L: a texel is 2^L / 256 yd) at a point of the turf. Each level is one
        // pattern wherever it is asked for, so two neighbouring levels can be mixed without a seam
        // where the mix passes from one pair to the next; gx, gy: how the point changes a pixel across
        // and a pixel down (handed in, since the level steps from pixel to pixel at such a seam).
        float qbLevel( float L, vec2 at, vec2 gx, vec2 gy ) {
          float odd = mod( L, 2.0 );
          float s = exp2( -L );
          vec2 uv = mix( at.xy, at.yx, odd ) * s + 0.31 * odd;
          vec2 p = uv * 256.0 - 0.5;
          vec2 i = floor( p );
          vec2 w = p - i;
          w = w * w * ( 3.0 - 2.0 * w );
          // SCRATCH mode 5: the same, read at a level worked out from the pixel's size instead of from gradients.
          if ( uTx.x > 4.5 ) return textureLod( uGrain, ( i + w + 0.5 ) / 256.0, max( 0.0, log2( sqrt( length( gx ) * length( gy ) ) * 256.0 * s ) ) ).r;
          return textureGrad( uGrain, ( i + w + 0.5 ) / 256.0, mix( gx.xy, gx.yx, odd ) * s, mix( gy.xy, gy.yx, odd ) * s ).r;
        }`
            : ""
        }`
      )
      .replace(
        "#include <map_fragment>",
        detail
          ? `#include <map_fragment>
        {
          // Two sizes of the same blades, so the pattern doesn't repeat in step.
          if ( uTx.x < 0.5 ) {
            float near = 1.0 - smoothstep( 5.0, 34.0, distance( cameraPosition, vQbW ) );
            float d = texture2D( uDetail, vQbW.xy * 1.9 ).r * 0.6 + texture2D( uDetail, vQbW.yx * 0.47 + 0.31 ).r * 0.4;
            diffuseColor.rgb *= mix( 1.0, 0.62 + d * 0.76, near );
          } else {
            // The grain at the size of a pixel on the turf here, whatever the
            // camera: two sizes a factor of two apart, mixed by how far
            // between them the pixel's size falls.
            float foot = sqrt( length( dFdx( vQbW.xy ) ) * length( dFdy( vQbW.xy ) ) );
            float lod = log2( max( foot * 256.0 / uTx.y, 1e-6 ) );
            if ( uTx.x > 1.5 && uTx.z > 0.0 ) lod = min( lod, uTx.z );
            float o = floor( lod );
            float s = exp2( -o );
            float f = lod - o;
            if ( uTx.x > 3.5 ) {
              // SCRATCH mode 4: features of about uTx.y pixels, no coarser than the painting's texel, smooth between texels,
              // and uTy.x of its strength near the camera.
              lod = min( log2( max( foot * 256.0 * uTx.y, 1e-6 ) ), uTx.z );
              o = floor( lod );
              s = exp2( -o );
              f = lod - o;
              vec2 gx = dFdx( vQbW.xy );
              vec2 gy = dFdy( vQbW.xy );
              float g = mix( qbLevel( o, vQbW.xy, gx, gy ), qbLevel( o + 1.0, vQbW.xy, gx, gy ), f ) - 0.5;
              g /= sqrt( f * f + ( 1.0 - f ) * ( 1.0 - f ) );
              float k = mix( uTy.x, 1.0, smoothstep( 4.0, 14.0, distance( cameraPosition, vQbW ) ) );
              diffuseColor.rgb *= 1.0 + uTy.z + g * uTx.w * k;
            } else if ( uTx.x < 1.5 ) {
              float d = mix( texture2D( uDetail, vQbW.xy * s ).r, texture2D( uDetail, vQbW.yx * s * 0.5 + 0.31 ).r, f );
              float near = 1.0 - smoothstep( uTy.x, uTy.y, distance( cameraPosition, vQbW ) );
              diffuseColor.rgb *= mix( 1.0, uTx.z + d * uTx.w, near );
            } else {
              float g = mix( texture2D( uGrain, vQbW.xy * s ).r, texture2D( uGrain, vQbW.yx * s * 0.5 + 0.31 ).r, f ) - 0.5;
              g /= sqrt( f * f + ( 1.0 - f ) * ( 1.0 - f ) );
              diffuseColor.rgb *= 1.0 + uTy.z + g * uTx.w;
              if ( uTx.x > 2.5 ) {
                // and the blades as they are
                float near = 1.0 - smoothstep( 5.0, 34.0, distance( cameraPosition, vQbW ) );
                float d = texture2D( uDetail, vQbW.xy * 1.9 ).r * 0.6 + texture2D( uDetail, vQbW.yx * 0.47 + 0.31 ).r * 0.4;
                diffuseColor.rgb *= mix( 1.0, 0.62 + d * 0.76, near );
              }
            }
          }
        }`
          : "#include <map_fragment>"
      )
      .replace(
        "#include <tonemapping_fragment>",
        `{
          float pool = 1.0 - uPool.w * smoothstep( uPool.z * 0.5, uPool.z, length( ( vQbW.xy - uPool.xy ) * vec2( 1.0, vQbW.y > uPool.y ? 0.95 : 0.7 ) ) );
          gl_FragColor.rgb *= pool;
          if ( uVis.w > 0.5 ) {
            vec2 d = vQbW.xy - uVis.xy;
            float feel = 1.0 - smoothstep( 4.5, 6.5, length( d ) );
            float a = abs( atan( d.y, d.x ) - uVis.z );
            a = min( a, 6.2831853 - a );
            float s = max( feel, 1.0 - smoothstep( uVisCone.x, uVisCone.y, a ) );
            float g = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
            vec3 fogged = mix( mix( gl_FragColor.rgb, vec3( g ), uVisAmt.y ), uVisTint, uVisAmt.x );
            gl_FragColor.rgb = mix( fogged, gl_FragColor.rgb, s );
          }
        }
        #include <tonemapping_fragment>`
      );
  };
  material.customProgramCacheKey = () => (detail ? "qbvis-detail" : "qbvis");
  return material;
}

// opts: { canvas, antialias, small, strict, players, motion }. players:
// "skinned" (the modeled character, the default) or "drawn" (the bodies
// swept in code, always). motion: "captured" (recorded strides, throw and
// catch, the default) or "eased" (poses eased together, always). Both
// defaults load a file each (assets/); until it arrives, and if it can't be
// had, the players are drawn in code and move by eased poses.
export function createScene({ canvas, antialias = true, small = false, strict = false, players = "skinned", motion: moves = "captured" }) {
  const bodyShadowsOn = bodyShadowsAsked(globalThis.location ? globalThis.location.search : "");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, alpha: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: strict });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const U = visionUniforms();
  const std = (o) => patchVision(new THREE.MeshStandardMaterial(o), U);

  // The field.
  const fieldCanvas = document.createElement("canvas");
  const texH = small ? 3072 : 4096;
  fieldCanvas.height = texH;
  fieldCanvas.width = Math.round((texH * (TEX.x1 - TEX.x0)) / (TEX.y1 - TEX.y0) / 64) * 64;
  const fieldTex = new THREE.CanvasTexture(fieldCanvas);
  fieldTex.colorSpace = THREE.SRGBColorSpace;
  fieldTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const fieldMat = patchVision(new THREE.MeshStandardMaterial({ map: fieldTex, roughness: 0.94, metalness: 0 }), U, grassDetail());
  const field = new THREE.Mesh(new THREE.PlaneGeometry(TEX.x1 - TEX.x0, TEX.y1 - TEX.y0), fieldMat);
  field.position.set((TEX.x0 + TEX.x1) / 2, (TEX.y0 + TEX.y1) / 2, 0);
  field.receiveShadow = true;
  scene.add(field);
  let fieldKey = "";

  // Scrimmage and the line to gain, laid on the turf like the TV lines.
  const lineGeo = new THREE.PlaneGeometry(1, 1);
  const mkLine = (color, opacity) => {
    const m = new THREE.Mesh(lineGeo, patchVision(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), U));
    m.renderOrder = 2;
    scene.add(m);
    return m;
  };
  const losLine = mkLine("#2f6fe0", 0.8);
  const gainLine = mkLine("#ffd400", 0.85);

  // The players.
  const numCanvas = document.createElement("canvas");
  numCanvas.width = 1280;
  numCanvas.height = 640;
  const numTex = new THREE.CanvasTexture(numCanvas);
  numTex.colorSpace = THREE.SRGBColorSpace;
  numTex.anisotropy = 4;
  let numKey = "";
  const numberMat = std({ map: numTex, transparent: true, alphaTest: 0.35, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 });
  // The modeled players' numbers. From arm's length a number fills a few
  // hundred pixels, and the sheet above gives each 64. So only the numbers
  // on the field are painted, twice that size: each takes the next free cell
  // the first time it is asked for, and all are painted again when the
  // colors change.
  const PLATE = { cell: 128, across: 8, down: 4 };
  const plateCanvas = document.createElement("canvas");
  plateCanvas.width = PLATE.cell * PLATE.across;
  plateCanvas.height = PLATE.cell * PLATE.down;
  const plateTex = new THREE.CanvasTexture(plateCanvas);
  plateTex.colorSpace = THREE.SRGBColorSpace;
  plateTex.anisotropy = 4;
  const plateMat = std({ map: plateTex, transparent: true, alphaTest: 0.35, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 });
  const plateFill = { O: "#ffffff", D: "#ffffff" };
  const plates = {
    material: plateMat,
    // Changes when every number has to be asked for again.
    version: 0,
    taken: new Map(),
    // Where a number is on the sheet: [u, v, width, height] of its cell.
    cell(side, num) {
      const key = `${side}${num}`;
      let at = this.taken.get(key);
      if (at === undefined) {
        // (More numbers than cells can't happen with 22 on the field; if
        // it did, the last cell would be shared.)
        at = Math.min(this.taken.size, PLATE.across * PLATE.down - 1);
        this.taken.set(key, at);
        const g = plateCanvas.getContext("2d");
        const x = (at % PLATE.across) * PLATE.cell;
        const y = Math.floor(at / PLATE.across) * PLATE.cell;
        g.clearRect(x, y, PLATE.cell, PLATE.cell);
        paintNumber(g, num, x, y, PLATE.cell, plateFill[side] || plateFill.O, null);
        plateTex.needsUpdate = true;
      }
      return [(at % PLATE.across) / PLATE.across, 1 - (Math.floor(at / PLATE.across) + 1) / PLATE.down, 1 / PLATE.across, 1 / PLATE.down];
    },
  };
  const bodies = createBodies({
    capacity: 22,
    numbers: true,
    shadows: true,
    materials: {
      body: std({ vertexColors: true, roughness: 0.78, metalness: 0 }),
      helmet: std(HELMET),
      stripe: std({ roughness: 0.3, metalness: 0 }),
      mask: std({ roughness: 0.45, metalness: 0.3 }),
      skin: std({ roughness: 0.6, metalness: 0 }),
      shoe: std({ roughness: 0.5, metalness: 0 }),
      number: numberMat,
    },
  });
  scene.add(bodies.group);
  const ghostHelmet = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.3, side: THREE.DoubleSide });
  const ghosts = createBodies({ capacity: 11, ghost: true, shadows: false, materials: { body: new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: true }), helmet: ghostHelmet, skin: ghostHelmet, shoe: ghostHelmet } });
  ghosts.group.renderOrder = 4;
  scene.add(ghosts.group);
  const motion = createMotion();
  const catchEase = createCatchEase();
  const meshEase = createMeshEase();
  const apart = createApart();
  const eyeGuard = createEyeGuard();
  const after = createAfter();
  const before = createBefore();
  const spots = new Map();
  const lying = [];
  let drawnAt = null;
  let wasDead = false;
  let wasLoose = false;

  // The modeled character and the recorded motion, each used once its file
  // has arrived.
  let skinned = null;
  let captured = null;
  const loading = { ready: false, bytes: 0, loadMs: 0, error: "" };
  {
    const t0 = performance.now();
    const jobs = [];
    if (moves === "captured")
      jobs.push(
        loadClips(new URL("./assets/mocap.bin", import.meta.url).href).then((lib) => {
          captured = createCaptured(lib);
          loading.bytes += lib.bytes;
        })
      );
    if (players === "skinned")
      jobs.push(
        loadModel(new URL("./assets/player.bin", import.meta.url).href).then((model) => {
          skinned = createSkinned({
            model,
            capacity: 22,
            shadows: true,
            materials: {
              body: std({ vertexColors: true, roughness: 0.82, metalness: 0 }),
              helmet: std(HELMET),
              stripe: std({ roughness: 0.3, metalness: 0 }),
              mask: std({ roughness: 0.45, metalness: 0.3 }),
            },
            numbers: plates,
          });
          scene.add(skinned.group);
          loading.bytes += model.bytes;
        })
      );
    Promise.all(jobs)
      .catch((e) => {
        loading.error = String(e.message || e);
        console.warn("The players' model or motion could not load; drawing them in code.", e);
      })
      .finally(() => {
        loading.ready = true;
        loading.loadMs = performance.now() - t0;
      });
  }
  // Who was drawn from his whole body last frame, and how the players were
  // drawn.
  const wasNear = new Set();
  let drawnAs = "drawn";
  let playersMs = 0;

  const ball = createBall(std);
  scene.add(ball.group);
  const art = createTurfArt();
  scene.add(art.mesh);

  // Light: the sun or the first bank (with shadows), a second bank and a rim
  // for night games, and the sky.
  const mkLight = () => {
    const l = new THREE.DirectionalLight(0xffffff, 0);
    l.shadow.camera.near = 10;
    l.shadow.camera.far = 260;
    Object.assign(l.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34 });
    l.shadow.bias = -0.0006;
    l.shadow.normalBias = 0.03;
    l.shadow.radius = 3;
    // Shadows are also cast by what sits on the shadow layer alone: the far
    // copy of a player whose whole body is in the picture (skinned.js).
    l.shadow.camera.layers.enable(SHADOW_LAYER);
    scene.add(l, l.target);
    return l;
  };
  const key = mkLight();
  const second = mkLight();
  const rim = mkLight();
  const hemi = new THREE.HemisphereLight(0xffffff, 0x446644, 1);
  scene.add(hemi);
  const dirs = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1)];
  scene.fog = new THREE.Fog(0xffffff, 170, 900);

  const stadium = createStadium({ scene, renderer, small });
  let atm = null;
  let rung = RUNGS[0];
  let rungIndex = -1;
  let W = 1;
  let H = 1;
  let dpr = 1;
  const falls = new WeakMap();

  function applyLights() {
    if (!atm) return;
    const shadows = rung.shadow > 0;
    if (renderer.shadowMap.enabled !== shadows) {
      renderer.shadowMap.enabled = shadows;
      scene.traverse((o) => {
        if (o.material) o.material.needsUpdate = true;
      });
    }
    const set = (l, cfg, cast) => {
      l.visible = !!cfg;
      if (!cfg) return;
      l.color.set(cfg.color);
      l.intensity = cfg.intensity;
      if (l.castShadow !== cast) l.castShadow = cast;
      if (cast && l.shadow.mapSize.x !== rung.shadow) {
        l.shadow.mapSize.set(rung.shadow, rung.shadow);
        if (l.shadow.map) {
          l.shadow.map.dispose();
          l.shadow.map = null;
        }
      }
    };
    set(key, atm.sun, shadows);
    set(second, atm.second, shadows && rung.second && !!atm.second);
    set(rim, atm.rim, false);
    dirs[0].set(...atm.sun.dir).normalize();
    if (atm.second) dirs[1].set(...atm.second.dir).normalize();
    if (atm.rim) dirs[2].set(...atm.rim.dir).normalize();
  }

  function setTheme(theme) {
    const next = atmosphereFor(theme);
    if (!atm || next.key !== atm.key) {
      atm = next;
      hemi.color.set(atm.hemi.sky);
      hemi.groundColor.set(atm.hemi.ground);
      hemi.intensity = atm.hemi.intensity;
      scene.fog.color.set(atm.fog.color);
      scene.fog.near = atm.fog.near;
      scene.fog.far = atm.fog.far;
      renderer.toneMappingExposure = atm.exposure;
      fieldMat.roughness = atm.turfRoughness;
      U.uVisTint.value.set(atm.time === "night" ? "#020308" : "#141a26");
      U.uVisAmt.value.set(atm.time === "night" ? 0.66 : 0.5, 0.9);
      applyLights();
    }
    stadium.setTheme(theme, atm);
    const fk = `${theme.home.abbr}|${atm.palette}|${atm.snow}`;
    if (fk !== fieldKey) {
      fieldKey = fk;
      paintField(fieldCanvas, { palette: PALETTES[atm.palette], home: { primary: theme.home.primary, secondary: theme.home.secondary, label: theme.home.label }, snow: atm.snow });
      fieldTex.needsUpdate = true;
    }
    const nk = `${theme.offense.number}|${theme.offense.outline}|${theme.defense.number}|${theme.defense.outline}`;
    if (nk !== numKey) {
      numKey = nk;
      const sheet = document.createElement("canvas");
      sheet.width = 640;
      sheet.height = 640;
      const g = numCanvas.getContext("2d");
      g.clearRect(0, 0, 1280, 640);
      paintNumberSheet(sheet, theme.offense.number, null);
      g.drawImage(sheet, 0, 0);
      paintNumberSheet(sheet, theme.defense.number, null);
      g.drawImage(sheet, 640, 0);
      numTex.needsUpdate = true;
      plateFill.O = theme.offense.number;
      plateFill.D = theme.defense.number;
      plates.taken.clear();
      plates.version++;
    }
  }

  function applySize() {
    renderer.setPixelRatio(dpr * rung.scale);
    renderer.setSize(W, H, false);
  }

  // frame: { state, view, now, figScale, focus: [x, y] the camera's ground
  // target, camera }, and optionally: ballScale (the ball beyond true size,
  // so it reads from a far camera), lead (seconds past the simulation's
  // last tick to draw the players and ball at), eyes (the id of the player
  // the camera sits in: drawn without his helmet), hide (ids not drawn),
  // fallers and deadFor (who goes down at the whistle and how long ago it
  // blew, when the caller keeps those itself), lines (false: no scrimmage
  // and first-down lines). Returns where each drawn player's head, eyes and
  // hands are, and the ball.
  function update(frame) {
    const { state: s, view, now, figScale, camera } = frame;
    // The teach tape: `s` is the finished play with the players put back
    // where they were at one recorded step. `play` is that moment as the
    // poses should read it, and the tape's place between two steps is the
    // lead. The art on the turf and the labels still read `s`, as they do in
    // the 2D look.
    const tape = view.tape || null;
    const play = tape ? momentOf(s, tape) : s;
    const lead = Math.min(Math.max(tape ? tape.fraction * DT : frame.lead || 0, 0), 0.05);
    const hide = frame.hide || null;
    const theme = view.theme;
    setTheme(theme);
    const vis = view.vision;
    const presnap = s.phase === "presnap";
    const aids = view.aids || {};

    // Lines.
    losLine.scale.set(FIELD_WIDTH, 0.22, 1);
    losLine.position.set(FIELD_WIDTH / 2, s.los, 0.012);
    gainLine.scale.set(FIELD_WIDTH, 0.22, 1);
    gainLine.position.set(FIELD_WIDTH / 2, s.los + s.togo, 0.014);
    gainLine.visible = frame.lines !== false && s.los + s.togo < 100;
    losLine.visible = frame.lines !== false;

    if (vis) {
      U.uVis.value.set(vis.v.x, vis.v.y, vis.v.angle, 1);
      U.uVisCone.value.set(vis.v.sharp, vis.v.periph);
    } else U.uVis.value.w = 0;

    // Who goes to the ground at the whistle.
    let fl = falls.get(s);
    if (!fl) {
      fl = { deadAt: null, set: null };
      falls.set(s, fl);
    }
    if (s.phase === "dead" && !view.replay) {
      if (fl.deadAt === null) {
        fl.deadAt = now;
        fl.set = whoFalls(s);
      }
    } else if (s.phase !== "dead") {
      fl.deadAt = null;
      fl.set = null;
    }
    const t0 = performance.now();
    // On the teach tape the play is running again: nobody is on the ground
    // for the whistle that ended it (a man knocked down during the play is,
    // when the tape says so).
    // (eyes: the player the camera sits in, who carries the ball where he
    // can see it. alone: nobody was near him on the last frame; down, he
    // gets up then.)
    const ctx = { state: play, lead, huddle: !!view.huddle, fallers: view.replay ? null : fl.set, deadFor: fl.deadAt === null ? 0 : now - fl.deadAt, replay: !!view.replay, snap: !!frame.cut, eyes: frame.eyes, alone: eyeGuard.alone() };
    if (frame.fallers !== undefined) {
      ctx.fallers = frame.fallers;
      ctx.deadFor = frame.deadFor || 0;
    }
    // After the whistle everyone eases out of the play and heads back
    // toward the next snap, and when it is set near by each man comes in
    // from where he was (motion.js, createAfter). That cut is not a cut for
    // the players: they are carried over it. (A next snap far up or down
    // the field is a cut for them too.)
    if (frame.cut && wasDead && play.phase === "presnap" && !ctx.replay && spots.size && after.carry(play, spots, frame.eyes)) {
      ctx.snap = false;
      ctx.carry = true;
      ctx.from = spots;
    }
    wasDead = play.phase === "dead" && !ctx.replay ? true : ctx.replay ? wasDead : false;
    // Seconds since the players were last drawn.
    const first = drawnAt === null;
    const dt = first ? 0 : Math.min(0.1, Math.max(0, now - drawnAt));
    drawnAt = now;

    const list = [];
    const ghostList = [];
    // A receiver the simulation has just put on the ball is drawn easing
    // onto it.
    // (A tape that doesn't say what it is showing is timed from the frame the
    // ball is first drawn caught.)
    const eased = catchEase.update(play, { now, lead, replay: ctx.replay && !tape, deadFor: tape ? 0 : ctx.deadFor });
    // And a back in the mesh is drawn stepping in to the ball.
    const meshed = meshEase.update(play, now);
    // And a man who made the tackle from a step off, diving the rest.
    const lunged = tackleEase(play, ctx.fallers, ctx.deadFor);
    // Or the man run out of bounds going over the sideline.
    const out = shoveEase(play, ctx.replay ? 0 : ctx.deadFor) || [];
    after.update(play, { deadFor: ctx.deadFor, dt, replay: ctx.replay, fallers: ctx.fallers, down: captured ? captured.down : null, bodies: lying, apart, scale: figScale, shoved: out, huddle: ctx.huddle, eyes: frame.eyes, home: theme && theme.road ? "D" : "O" });
    // Before the snap a defender walks the steps the simulation gives him,
    // and the defense at the line sways (motion.js, createBefore).
    before.update(play, { now, cut: ctx.snap, scale: figScale });
    // (After the whistle the men keep off each other themselves.)
    const loose = play.phase === "dead" && !ctx.replay;
    const moved = [eased, meshed, lunged, ...out];
    const item = (p, uni) => {
      // (A man run out of bounds runs on in the picture: his legs, his
      // facing and his speed are those of the man drawn. So does everyone
      // after the whistle, and a man coming in to the next snap.)
      const run = out.find((e) => e.id === p.id) || null;
      const on = ctx.replay ? run : after.get(p.id) || run;
      // (A defender before the snap, on a step or swaying: createBefore.)
      const led = before.get(p.id);
      const it = { p, uni, pose: motion.pose(p, ctx, now, on, led), x: aheadX(p, lead), y: aheadY(p, lead), v: on ? [on.vx, on.vy] : null };
      if (on && on !== run) {
        it.x += on.dx;
        it.y += on.dy;
      }
      if (led) {
        it.x += led.dx;
        it.y += led.dy;
      }
      for (const e of moved) {
        if (!e || p.id !== e.id || (e !== on && out.includes(e))) continue;
        it.x += e.dx;
        it.y += e.dy;
      }
      // (The player the camera sits in is where the simulation has him:
      // the picture never moves him out of another man's way.)
      if (p.id === frame.eyes) it.headless = it.fixed = true;
      return it;
    };
    for (const p of s.offense) if (!hide || !hide.has(p.id)) list.push(item(p, theme.offense));
    for (const p of s.defense) {
      if (hide && hide.has(p.id)) continue;
      if (vis) {
        const sv = seen(vis.v, p.x, p.y);
        if (sv < 0.2) {
          const m = vis.mem.get(p.id);
          const f = m ? memoryFade(vis.v, m, vis.now) : 0;
          if (f > 0.02) {
            const g = { ...p, x: m.x, y: m.y, facing: m.facing, vx: 0, vy: 0 };
            ghostList.push({ p: g, uni: GHOST_UNI, alpha: f * 0.42, pose: motion.pose(g, ctx, now) });
          }
          continue;
        }
      }
      list.push(item(p, theme.defense));
    }
    // (After the whistle the men keep off each other themselves, each from
    // where he was drawn eased to: createAfter.)
    if (!loose) apart.update(list, figScale, dt, ctx.snap || first || wasLoose, !presnap);
    wasLoose = loose;
    lying.length = 0;
    if (captured)
      for (const it of list) {
        const J = (it.J = captured.joints(it, ctx, now, figScale));
        // (A man who has just got up stands a step from where he went
        // down: he is kept there.)
        if (J.release) after.place(it.p.id, J.release[0], J.release[1]);
        // (Where a man on the ground lies, for the others to walk round:
        // one who went down at the whistle, until he is on his feet, and
        // one knocked down in the play, on his hands and knees until he
        // gets up.)
        if (captured.down(it.p.id) || it.pose.kind === "down") lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
      }
    // Where each man is drawn while the play is dead, for the next snap to
    // bring him in from.
    if (ctx.carry || (play.phase !== "dead" && !ctx.replay)) spots.clear();
    if (play.phase === "dead" && !ctx.replay) for (const it of list) spots.set(it.p.id, [it.x, it.y, it.pose.face ?? it.p.facing, it.v ? it.v[0] : 0, it.v ? it.v[1] : 0]);
    let info;
    drawnAs = skinned ? rung.players : "drawn";
    if (drawnAs === "drawn") {
      if (skinned) skinned.update([], figScale);
      wasNear.clear();
      info = bodies.update(list, figScale);
    } else {
      bodies.update([], figScale);
      // How tall a player stands on the screen, in the pixels drawn.
      const perYard = (H * dpr * rung.scale) / (2 * Math.tan((camera.fov * Math.PI) / 360));
      for (const it of list) {
        const tall = (2 * figScale * perYard) / Math.max(0.5, Math.hypot(it.x - camera.position.x, it.y - camera.position.y, 1 - camera.position.z));
        it.near = drawnAs === "skinned" && tall > (wasNear.has(it.p.id) ? NEAR_PX * FAR_AGAIN : NEAR_PX);
      }
      wasNear.clear();
      for (const it of list) if (it.near) wasNear.add(it.p.id);
      info = skinned.update(list, figScale);
    }
    // Under the lights the players' bodies take no cast shadows: their
    // own shading, and their shadows on the turf, are as they were. The
    // night's two banks light a man's back from either side, and the
    // shadow one part of him threw on another came out as a pattern of
    // dots and blotches down the backs of his legs (see UNDER_LIGHTS).
    const takes = bodyShadowsOn || bodiesTakeShadows(atm);
    for (const g of [bodies.group, skinned && skinned.group]) if (g) for (const o of g.children) if (o.isMesh && !o.isInstancedMesh && o.material && o.material.vertexColors && o.receiveShadow !== takes) o.receiveShadow = takes;
    // From a camera in a player's eyes nobody else is on the lens: now his
    // eye is known, whoever would be is moved off it and drawn again.
    const me = captured && frame.eyes !== undefined ? info.get(frame.eyes) : null;
    if (eyeGuard.clear(list, me ? frame.eyes : undefined, now, me ? me.eye : null)) info = drawnAs === "drawn" ? bodies.update(list, figScale) : skinned.update(list, figScale);
    playersMs += (performance.now() - t0 - playersMs) * 0.1;
    ghosts.update(ghostList, figScale);

    // The ball.
    const holder = ballHolder(play);
    const hi = holder && info.get(holder.id);
    // While he is still easing onto it, the ball stays where it was caught
    // and his hands come to it.
    const held = hi && eased && holder.id === eased.id ? [hi.ball[0] - eased.dx, hi.ball[1] - eased.dy, hi.ball[2]] : hi ? hi.ball : null;
    // Thrown, it leaves his hand a moment after the simulation lets it go.
    const passer = play.ball.state === "air" && play.throwInfo ? info.get(play.qb.id) : null;
    const ballAt = ball.update(play, held, frame.ballScale || 1, camera, holder ? holder.facing : undefined, lead, ctx.replay ? 0 : ctx.deadFor, passer ? passer.ball : null);

    // Art on the turf.
    art.begin();
    if (!rung.shadow) for (const it of list) art.disc(it.x + 0.1, it.y + 0.12, 0.5 * figScale, "#000000", 0.26, 14, 0.42 * figScale);
    if (presnap && view.routes && !view.huddle) {
      // Every route of the called play: the reads in their badge colors, the
      // rest in white and a little thinner; the one in focus stands out.
      for (const rt of view.routes) {
        if (rt.block) continue;
        const pts = clipDepth([{ x: rt.x, y: rt.y + 0.4 }, ...rt.pts], s.los + 21);
        const read = !!rt.readNum;
        const focus = view.focusId === rt.id;
        const w = (read ? 0.36 : 0.25) * (focus ? 1.3 : 1);
        const a = view.focusId && !focus ? 0.6 : 1;
        const dash = rt.check ? [0.7, 0.5] : null;
        art.line(pts, "#101418", w + 0.16, 0.36 * a, dash, read ? 1.25 : 1.0);
        art.line(pts, read ? readColor(rt.readNum) : "#f4f6fa", w, (read ? 0.95 : 0.82) * a, dash, read ? 1.1 : 0.85);
      }
    }
    if ((s.phase === "live" || s.phase === "air") && view.knownRoutes) {
      // He still knows where his routes go when he isn't looking at them
      // (all of them, faintly, when the vision fog is off).
      for (const rt of view.knownRoutes) {
        if (rt.block || !rt.readNum) continue;
        const r = s.byId[rt.id];
        if (!r || r.status === "blocking" || (vis && seen(vis.v, r.x, r.y) >= 1)) continue;
        art.line([{ x: rt.x, y: rt.y }, ...rt.pts], readColor(rt.readNum), 0.2, 0.42, [0.5, 0.5]);
      }
    }
    if (s.phase === "live" && aids.ghost > 0) {
      for (const r of s.receivers) {
        if (r.status === "blocking" || !r.readNum || (vis && seen(vis.v, r.x, r.y) < 1)) continue;
        const pts = [];
        for (let k = 0; k <= 6; k++) pts.push(predictRoute(r, (k / 6) * aids.ghost, s));
        art.line(pts, readColor(r.readNum), 0.22, 0.6, [0.4, 0.35]);
      }
    }
    // His eyes, when the fog is off.
    if (s.qbEyes && s.phase !== "dead" && !s.blind && !view.huddle && !vis && !/* SCRATCH */ new URLSearchParams(globalThis.location ? globalThis.location.search : "").has("nowedge")) art.wedge(s.qb.x, s.qb.y, s.qbEyes.angle, 0.16, 16, "#ffffff", 0.1 + Math.min(s.qbEyes.stare || 0, 1.2) * 0.1);
    // The pocket clock under the quarterback: how long until he is hit
    // (full at the line, before anyone is coming).
    if ((s.phase === "live" || presnap) && s.ball.state === "held" && !view.huddle && (presnap || s.pressure)) {
      const frac = presnap ? 1 : Math.max(0, Math.min(1, s.pressure.ttc / 2.6));
      const col = frac > 0.55 ? "#3ddc84" : frac > 0.3 ? "#ffd23f" : "#ff4d4d";
      art.ring(aheadX(s.qb, lead), aheadY(s.qb, lead), 1.35, 0.1, "#ffffff", 0.2);
      art.ring(aheadX(s.qb, lead), aheadY(s.qb, lead), 1.35, 0.17, col, 0.95, 40, 1.35, frac);
    }
    if (view.keyDefender && s.byId[view.keyDefender]) {
      const d = s.byId[view.keyDefender];
      art.ring(aheadX(d, lead), aheadY(d, lead), 1.4, 0.12, "#ffd600", 0.9);
    }
    if (view.hoverId && s.byId[view.hoverId]) {
      const h = s.byId[view.hoverId];
      art.ring(aheadX(h, lead), aheadY(h, lead), 0.95 * figScale, 0.1, "#ffffff", 0.9);
    }
    if (s.phase === "air" && !s.ball.throwaway && s.ball.target) art.ring(s.ball.target.x, s.ball.target.y, 0.85, 0.14, "#ffffff", 0.75);
    if (view.reveal && s.phase === "dead") {
      for (const d of s.defense) {
        const a = d.ai && d.ai.assign;
        if (!a) continue;
        if (a.t === "zone") {
          const z = s.zones && s.zones[a.zone];
          if (!z) continue;
          const deep = z.kind === "deep";
          const col = deep ? "#5aa0ff" : "#ffbe3c";
          art.disc(z.lx, s.los + z.ld, deep ? 6 : 3.6, col, 0.13, 28, deep ? 4 : 2.6);
          art.ring(z.lx, s.los + z.ld, deep ? 6 : 3.6, 0.12, col, 0.75, 40, deep ? 4 : 2.6);
        } else if (a.t === "man" && a.targetId) {
          const r = s.byId[a.targetId];
          if (r) art.line([{ x: d.x, y: d.y }, { x: r.x, y: r.y }], "#ff5a5a", 0.14, 0.85, [0.6, 0.45]);
        } else if (d.rush) art.disc(d.x, d.y, 0.9, "#ff3c3c", 0.35);
      }
    }
    if (view.tele) for (const m of view.tele) {
      if (m.fill) art.disc(m.x, m.y, m.r || 1.6, m.color || "#ffd84a", 0.18);
      art.ring(m.x, m.y, m.r || 1.6, 0.16, m.color || "#ffd84a", 0.95);
    }
    art.end();

    // Keep the shadow maps and the night's pool of light on the play, moving
    // in whole texels so shadow edges don't crawl.
    const fx = frame.focus[0];
    const fy = frame.focus[1];
    const lights = [key, second, rim];
    for (let i = 0; i < 3; i++) {
      const l = lights[i];
      if (!l.visible) continue;
      const step = l.castShadow ? 68 / l.shadow.mapSize.x : 0.01;
      const tx = Math.round(fx / step) * step;
      const ty = Math.round((fy + 3) / step) * step;
      l.target.position.set(tx, ty, 0);
      l.position.set(tx + dirs[i].x * 120, ty + dirs[i].y * 120, dirs[i].z * 120);
      l.target.updateMatrixWorld();
    }
    if (atm.pool) U.uPool.value.set(CENTER_X + (fx - CENTER_X) * 0.6, fy + 2, atm.pool.radius, atm.pool.amount);
    else U.uPool.value.w = 0;
    stadium.setSnap(s);
    // (The sideline of the side that has just scored, or taken the ball
    // away, is on its feet: the home team's is at x = 0.)
    const won = play.phase === "dead" && !ctx.replay ? wonBy(play) : null;
    stadium.react(won ? ((won === "O") === !(theme && theme.road) ? -1 : 1) : 0, ctx.deadFor);
    stadium.update(camera.position.y, frame.cheer || 0, now, s.weather ? s.weather.wind : null);
    return { info, ballAt };
  }

  return {
    update,
    render(camera) {
      renderer.render(scene, camera);
    },
    resize(w, h, r) {
      W = w;
      H = h;
      dpr = r;
      applySize();
    },
    setQuality(i) {
      const k = Math.max(0, Math.min(RUNGS.length - 1, i | 0));
      if (k === rungIndex) return;
      rungIndex = k;
      rung = RUNGS[k];
      applySize();
      applyLights();
      stadium.setDetail(rung.sidelines);
    },
    get atmosphere() {
      return atm;
    },
    stats() {
      const i = renderer.info;
      // playersMs: script time a frame to pose and build the players (a
      // running average). players: how they were drawn last frame ("skinned",
      // "far" or "drawn"), how many from the whole body, how they move, and
      // how the two files' loading went (ready is true once it is over).
      return {
        calls: i.render.calls,
        triangles: i.render.triangles,
        rung: rungIndex,
        scale: rung.scale,
        shadow: rung.shadow,
        playersMs,
        players: { as: drawnAs, near: drawnAs === "drawn" ? 0 : skinned.drawn.near, motion: captured ? "captured" : "eased", ...loading },
      };
    },
    gpu() {
      const gl = renderer.getContext();
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "";
    },
    dispose() {
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
